import 'dotenv/config';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchYouTubeContext, type YouTubeVideoContext } from './0_youtube_ingestor.js';
import {
  attachCrossPromoToChannels,
  onboardPlayStoreAppChannel,
} from './app_ingestor.js';
import {
  detectLlmProvider,
  MissingLlmConfigError,
  planStoryboard,
  rebuildStoryboardFromEdits,
  type EditableStoryboardInput,
} from './1_script_planner.js';
import {
  alignVoiceover,
  CHATTERBOX_TURBO_VOICES,
  EDGE_NEURAL_VOICES,
  GEMINI_TTS_VOICES,
  getLocalNepaliTtsStatus,
  isLocalNepaliVenvReady,
  LOCAL_NEPALI_VOICES,
  resolveEffectiveTtsConfig,
  synthesizeVoicePreviewBuffer,
} from './2_tts_aligner.js';
import { buildExcalimateProject } from './3_scene_builder.js';
import { renderProjectFrames, type RenderProgress } from './4_headless_renderer.js';
import { renderKineticInfoFrames } from './4b_kinetic_renderer.js';
import { muxVideoAndAudio } from './5_video_muxer.js';
import { resolveVisualForContext } from './github_icons.js';
import {
  DEFAULT_DARK_GRAPH_THEME,
  DEFAULT_LIGHT_GRAPH_THEME,
  renderGraphToSvg,
} from './graph_engine.js';
import {
  cacheOpenMediaAsset,
  getOpenMediaStatus,
  searchOpenMedia,
} from './open_media.js';
import {
  countPostsPublishedToday,
  deleteChannel,
  getChannel,
  getChannelsRoot,
  listChannels,
  loadChannelHistory,
  saveChannel,
  saveChannelLogo,
  type AutonomyMode,
  type ChannelConfig,
} from './channels_store.js';
import { fetchChannelCandidates } from './feed_ingestor.js';
import { resolveLlmFallbackChain } from './llm_client.js';
import { runAutonomousChannel } from './autonomous_runner.js';
import { getTelegramConfig } from './telegram_bot.js';
import { ChartSpecSchema, OpenMediaAssetSchema } from './types.js';
import {
  applyThemeToSvg,
  deleteLibraryAsset,
  generateDynamicAsset,
  getLibraryAssetByIdOrSlug,
  loadAssetLibrary,
  readAssetFrameSvg,
  synthesizeAssetsForScript,
} from './asset_engine.js';
import {
  buildBatchExcelTemplateBuffer,
  parseBatchSpreadsheet,
  type ParsedBatchRow,
} from './batch_excel.js';
import {
  computeBatchAggregateStatus,
  createBatchRun,
  deleteBatchRun,
  getBatchRunById,
  loadBatchRuns,
  updateBatchItem,
  updateBatchRun,
  type BatchItem,
} from './batch_store.js';
import {
  BRAND_THEME_PRESETS,
  deleteBrandAsset,
  getBrandAssetFile,
  isCustomBrandKitActive,
  loadBrandKit,
  resolveBrandKitForRun,
  saveBrandTheme,
  saveUploadedBrandAsset,
} from './brand_kit.js';
import { ILLUSTRATION_TYPES } from './illustrations.js';
import {
  AUDIENCE_PRESETS,
  buildDirectorJsonContract,
  buildDirectorSystemPrompt,
  CRITIC_SYSTEM_PROMPT,
  loadPromptConfig,
  PACING_PRESETS,
  savePromptConfig,
  TONE_PRESETS,
  type PromptConfig,
} from './prompt_config.js';
import { generateSocialCaption } from './publish_captions.js';
import {
  buildYouTubeAuthUrl,
  exchangeYouTubeAuthCode,
  testPublishWebhook,
} from './publish_connectors.js';
import {
  canCloudScheduleImmediately,
  executeScheduledPost,
  startPublishScheduler,
} from './publish_scheduler.js';
import {
  createScheduledPost,
  deleteScheduledPost,
  getPublishConnectionStatus,
  loadPublishQueue,
  PUBLISH_PLATFORMS,
  updateScheduledPost,
  type PublishPlatform,
} from './publish_store.js';
import {
  VISUAL_SOURCES,
  type AssetMotionPreset,
  type BrandTheme,
  type PresentationStyle,
  type Storyboard,
  type TtsProviderChoice,
  type VideoFormat,
  type VideoLanguage,
  type VideoType,
  type VisualSource,
} from './types.js';
import { resolveMediaBinaries } from './utils/binaries.js';
import { slugifyTopic } from './utils/slug.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const OUTPUT_ROOT = path.join(PROJECT_ROOT, 'output');
const UI_ASSETS_DIR = path.join(__dirname, 'ui');
const ENV_FILE_PATH = path.join(PROJECT_ROOT, '.env');
const VIRGIL_FONT_PATH = path.join(
  PROJECT_ROOT,
  'vendor',
  'excalimate',
  'node_modules',
  '@excalidraw',
  'excalidraw',
  'dist',
  'prod',
  'fonts',
  'Virgil',
  'Virgil-Regular.woff2',
);

const ALLOWED_MEDIA_FILES = new Set([
  'final_video.mp4',
  'voiceover.mp3',
  'storyboard.json',
  'project.excalimate.json',
]);

type JobStage = 'queued' | 'planning' | 'tts' | 'scene' | 'rendering' | 'muxing' | 'done' | 'error' | 'cancelled';

interface JobLogEntry {
  ts: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

interface PipelineJob {
  id: string;
  slug: string;
  topic: string;
  mode: 'full' | 'render-existing' | 'plan-only';
  batchId?: string;
  batchItemId?: string;
  sourceMode?: 'topic' | 'script' | 'youtube';
  userScript?: string;
  preserveScript?: boolean;
  youtubeUrl?: string;
  youtubeFocus?: string;
  manualTranscript?: string;
  youtubeContext?: YouTubeVideoContext;
  useBrandKit?: boolean;
  useDynamicAssets?: boolean;
  presentationStyle?: PresentationStyle | 'auto';
  videoType?: VideoType;
  videoFormat?: VideoFormat;
  language?: VideoLanguage;
  targetDurationSec?: number;
  stage: JobStage;
  stageIndex: number; // 0..5
  percent: number; // 0..100
  statusText: string;
  renderProgress?: RenderProgress;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  fps: number;
  enableCursor: boolean;
  keepFrames: boolean;
  ttsProvider?: TtsProviderChoice;
  ttsVoice?: string;
  logs: JobLogEntry[];
  abortController: AbortController;
  subscribers: Set<ServerResponse>;
}

const jobs = new Map<string, PipelineJob>();
let activeJobId: string | null = null;
let jobCounter = 1;
let activeBatchId: string | null = null;
const cancelledBatchIds = new Set<string>();

function serializeJob(job: PipelineJob) {
  return {
    id: job.id,
    slug: job.slug,
    topic: job.topic,
    mode: job.mode,
    batchId: job.batchId ?? null,
    batchItemId: job.batchItemId ?? null,
    stage: job.stage,
    stageIndex: job.stageIndex,
    percent: job.percent,
    statusText: job.statusText,
    renderProgress: job.renderProgress ?? null,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt ?? null,
    error: job.error ?? null,
    fps: job.fps,
    enableCursor: job.enableCursor,
    keepFrames: job.keepFrames,
    logs: job.logs.slice(-150),
  };
}

function broadcastJob(job: PipelineJob, eventName = 'update'): void {
  if (job.batchId && job.batchItemId) {
    updateBatchItem(OUTPUT_ROOT, job.batchId, job.batchItemId, (it) => ({
      ...it,
      percent: job.percent,
      stage: job.stage,
      statusText: job.statusText,
    }));
  }
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(serializeJob(job))}\n\n`;
  for (const res of job.subscribers) {
    try {
      res.write(payload);
    } catch {
      job.subscribers.delete(res);
    }
  }
}

function appendJobLog(job: PipelineJob, message: string, level: JobLogEntry['level'] = 'info'): void {
  job.logs.push({
    ts: new Date().toISOString(),
    level,
    message,
  });
  if (job.logs.length > 400) {
    job.logs.splice(0, job.logs.length - 400);
  }
  broadcastJob(job, 'update');
}

function isSafeSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,80}$/.test(slug);
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody<T>(req: IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({} as T);
        return;
      }
      try {
        resolve(JSON.parse(raw) as T);
      } catch {
        reject(new Error('Invalid JSON request body'));
      }
    });
    req.on('error', reject);
  });
}

function maskSecret(val?: string): { configured: boolean; preview: string } {
  const trimmed = val?.trim() ?? '';
  if (!trimmed) return { configured: false, preview: '' };
  if (trimmed.length <= 8) return { configured: true, preview: '••••' };
  return {
    configured: true,
    preview: `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`,
  };
}

async function getProviderStatus() {
  const openAi = maskSecret(process.env.OPENAI_API_KEY);
  const gemini = maskSecret(process.env.GEMINI_API_KEY);
  const eleven = maskSecret(process.env.ELEVENLABS_API_KEY);

  let ffmpegPath = 'unavailable';
  try {
    ffmpegPath = resolveMediaBinaries().ffmpeg;
  } catch {
    // ignore
  }

  const llm = await detectLlmProvider();
  const effectiveTts = resolveEffectiveTtsConfig();
  const activeTts =
    effectiveTts.provider === 'chatterbox-turbo'
      ? `Chatterbox-Turbo (${effectiveTts.voice})`
      : effectiveTts.provider === 'local-nepali'
        ? `Local Nepali (${effectiveTts.voice})`
        : effectiveTts.provider === 'gemini'
          ? `Gemini Native TTS (${effectiveTts.voice})`
          : effectiveTts.provider === 'openai'
            ? `OpenAI (${process.env.OPENAI_TTS_MODEL || 'tts-1-hd'} • ${effectiveTts.voice})`
            : effectiveTts.provider === 'elevenlabs'
              ? `ElevenLabs (${process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2'})`
              : effectiveTts.provider === 'edge'
                ? `Edge Neural (${effectiveTts.voice})`
                : 'Local System TTS';

  return {
    llmConfigured: llm.configured,
    llmKind: llm.kind,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    localNepaliReady: isLocalNepaliVenvReady(),
    activeLlm: llm.label,
    activeTts,
    ffmpegPath,
    activeJobId,
    chatterboxTurboVoices: CHATTERBOX_TURBO_VOICES,
    edgeVoices: EDGE_NEURAL_VOICES,
    geminiVoices: GEMINI_TTS_VOICES,
    localNepaliVoices: LOCAL_NEPALI_VOICES,
    openMediaStatus: getOpenMediaStatus(),
    llmFallbackChain: resolveLlmFallbackChain().map((c) => c.label),
    telegramConfigured: Boolean(getTelegramConfig()),
    settings: {
      TTS_PROVIDER: process.env.TTS_PROVIDER || 'auto',
      CHATTERBOX_TURBO_VOICE: process.env.CHATTERBOX_TURBO_VOICE || 'turbo-male',
      CHATTERBOX_REF_WAV: process.env.CHATTERBOX_REF_WAV || '',
      EDGE_TTS_VOICE: process.env.EDGE_TTS_VOICE || 'en-US-AndrewNeural',
      LOCAL_NEPALI_VOICE: process.env.LOCAL_NEPALI_VOICE || 'piper-kala',
      NEPALI_CLONE_REF_WAV: process.env.NEPALI_CLONE_REF_WAV || '',
      NEPALI_CLONE_REF_TEXT: process.env.NEPALI_CLONE_REF_TEXT || '',
      GEMINI_TTS_VOICE: process.env.GEMINI_TTS_VOICE || 'Puck',
      GEMINI_TTS_MODEL: process.env.GEMINI_TTS_MODEL || 'gemini-3.1-flash-tts-preview',
      OPENAI_API_KEY: openAi,
      OPENAI_BASE_URL: process.env.OPENAI_BASE_URL || '',
      OPENAI_MODEL: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      OPENAI_TTS_MODEL: process.env.OPENAI_TTS_MODEL || 'tts-1-hd',
      OPENAI_TTS_VOICE: process.env.OPENAI_TTS_VOICE || 'onyx',
      GEMINI_API_KEY: gemini,
      GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
      GROQ_API_KEY: maskSecret(process.env.GROQ_API_KEY),
      GROQ_MODEL: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
      OPENROUTER_API_KEY: maskSecret(process.env.OPENROUTER_API_KEY),
      OPENROUTER_MODEL: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free',
      OLLAMA_HOST: process.env.OLLAMA_HOST || 'http://127.0.0.1:11434',
      OLLAMA_MODEL: process.env.OLLAMA_MODEL || '',
      ELEVENLABS_API_KEY: eleven,
      ELEVENLABS_VOICE_ID: process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM',
      ELEVENLABS_MODEL_ID: process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2',
      PEXELS_API_KEY: maskSecret(process.env.PEXELS_API_KEY),
      PIXABAY_API_KEY: maskSecret(process.env.PIXABAY_API_KEY),
      TELEGRAM_BOT_TOKEN: maskSecret(process.env.TELEGRAM_BOT_TOKEN),
      TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID || '',
      HF_NEWS_API_TOKEN: maskSecret(process.env.HF_NEWS_API_TOKEN),
      TIKTOK_CLIENT_KEY: maskSecret(process.env.TIKTOK_CLIENT_KEY),
      TIKTOK_CLIENT_SECRET: maskSecret(process.env.TIKTOK_CLIENT_SECRET),
      TIKTOK_REFRESH_TOKEN: maskSecret(process.env.TIKTOK_REFRESH_TOKEN),
    },
  };
}

function updateEnvSettings(updates: Record<string, string | null>): void {
  const allowedKeys = new Set([
    'TTS_PROVIDER',
    'CHATTERBOX_TURBO_VOICE',
    'CHATTERBOX_REF_WAV',
    'EDGE_TTS_VOICE',
    'LOCAL_NEPALI_VOICE',
    'NEPALI_CLONE_REF_WAV',
    'NEPALI_CLONE_REF_TEXT',
    'GEMINI_TTS_VOICE',
    'GEMINI_TTS_MODEL',
    'OPENAI_API_KEY',
    'OPENAI_BASE_URL',
    'OPENAI_MODEL',
    'OPENAI_TTS_MODEL',
    'OPENAI_TTS_VOICE',
    'GEMINI_API_KEY',
    'GEMINI_MODEL',
    'GROQ_API_KEY',
    'GROQ_MODEL',
    'OPENROUTER_API_KEY',
    'OPENROUTER_MODEL',
    'OLLAMA_HOST',
    'OLLAMA_MODEL',
    'ELEVENLABS_API_KEY',
    'ELEVENLABS_VOICE_ID',
    'ELEVENLABS_MODEL_ID',
    // Optional Free Stock Media & Feed Keys
    'PEXELS_API_KEY',
    'PIXABAY_API_KEY',
    'HF_NEWS_API_TOKEN',
    // Autonomous Telegram & Multi-Channel Keys
    'TELEGRAM_BOT_TOKEN',
    'TELEGRAM_CHAT_ID',
    'TIKTOK_CLIENT_KEY',
    'TIKTOK_CLIENT_SECRET',
    'TIKTOK_REFRESH_TOKEN',
    'TIKTOK_ACCESS_TOKEN',
    'CHANNELS_SECRETS_JSON',
    // Hybrid Social Publishing Connectors
    'YOUTUBE_CLIENT_ID',
    'YOUTUBE_CLIENT_SECRET',
    'YOUTUBE_REFRESH_TOKEN',
    'YOUTUBE_CHANNEL_NAME',
    'META_ACCESS_TOKEN',
    'META_FB_PAGE_ID',
    'META_IG_USER_ID',
    'PUBLIC_BASE_URL',
    'AYRSHARE_API_KEY',
    'PUBLISH_WEBHOOK_URL',
    'PUBLISH_WEBHOOK_SECRET',
  ]);

  const existingLines = existsSync(ENV_FILE_PATH)
    ? readFileSync(ENV_FILE_PATH, 'utf8').split(/\r?\n/)
    : [];

  const updatedKeys = new Set<string>();
  const nextLines = existingLines.map((line) => {
    const match = /^\s*([A-Z0-9_]+)\s*=/.exec(line);
    if (!match) return line;
    const key = match[1];
    if (!allowedKeys.has(key) || !Object.hasOwn(updates, key)) {
      return line;
    }
    updatedKeys.add(key);
    const val = updates[key];
    if (val === null || val === '') {
      delete process.env[key];
      return `${key}=`;
    }
    const cleanVal = val.replace(/[\r\n]/g, '').trim();
    process.env[key] = cleanVal;
    return `${key}=${cleanVal}`;
  });

  for (const [key, val] of Object.entries(updates)) {
    if (!allowedKeys.has(key) || updatedKeys.has(key)) continue;
    if (val === null || val === '') {
      delete process.env[key];
      continue;
    }
    const cleanVal = val.replace(/[\r\n]/g, '').trim();
    process.env[key] = cleanVal;
    nextLines.push(`${key}=${cleanVal}`);
  }

  writeFileSync(ENV_FILE_PATH, `${nextLines.join('\n').replace(/\n+$/, '')}\n`, 'utf8');
}

interface ProjectSummary {
  slug: string;
  title: string;
  topic: string;
  summary: string;
  beatCount: number;
  wordCount: number;
  durationSec: number | null;
  provider: string;
  ttsProvider: string | null;
  hasStoryboard: boolean;
  hasVoiceover: boolean;
  hasProject: boolean;
  hasVideo: boolean;
  videoSizeBytes: number;
  updatedAt: string;
}

function readProjectSummary(slug: string): ProjectSummary | null {
  const dir = path.join(OUTPUT_ROOT, slug);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return null;

  const sbPath = path.join(dir, 'storyboard.json');
  const voPath = path.join(dir, 'voiceover.mp3');
  const projPath = path.join(dir, 'project.excalimate.json');
  const vidPath = path.join(dir, 'final_video.mp4');

  const hasStoryboard = existsSync(sbPath);
  const hasVoiceover = existsSync(voPath);
  const hasProject = existsSync(projPath);
  const hasVideo = existsSync(vidPath);

  if (!hasStoryboard && !hasVideo && !hasProject) return null;

  let sb: Storyboard | null = null;
  if (hasStoryboard) {
    try {
      sb = JSON.parse(readFileSync(sbPath, 'utf8')) as Storyboard;
    } catch {
      sb = null;
    }
  }

  const mtimes = [sbPath, voPath, projPath, vidPath]
    .filter((p) => existsSync(p))
    .map((p) => statSync(p).mtimeMs);
  const latestMtime = mtimes.length > 0 ? Math.max(...mtimes) : statSync(dir).mtimeMs;

  return {
    slug,
    title: sb?.title || slug,
    topic: sb?.topic || slug,
    summary: sb?.summary || '',
    beatCount: sb?.beats?.length ?? 0,
    wordCount: sb?.wordCount ?? 0,
    durationSec: sb?.totalDurationMs ? Number((sb.totalDurationMs / 1000).toFixed(2)) : null,
    provider: sb?.provider || 'unknown',
    ttsProvider: sb?.ttsProvider ?? null,
    hasStoryboard,
    hasVoiceover,
    hasProject,
    hasVideo,
    videoSizeBytes: hasVideo ? statSync(vidPath).size : 0,
    updatedAt: new Date(latestMtime).toISOString(),
  };
}

function listProjects(): ProjectSummary[] {
  if (!existsSync(OUTPUT_ROOT)) return [];
  const entries = readdirSync(OUTPUT_ROOT, { withFileTypes: true });
  const results: ProjectSummary[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
    const summary = readProjectSummary(entry.name);
    if (summary) results.push(summary);
  }

  return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function serveStaticFile(res: ServerResponse, filePath: string, contentType: string): void {
  if (!existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const content = readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': content.length,
    'Cache-Control': 'no-cache',
  });
  res.end(content);
}

function serveMediaFile(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  fileName: string,
  forceDownload: boolean,
): void {
  if (!existsSync(filePath)) {
    sendJson(res, 404, { error: `File not found: ${fileName}` });
    return;
  }

  const stat = statSync(filePath);
  const fileSize = stat.size;
  const contentType = fileName.endsWith('.mp4')
    ? 'video/mp4'
    : fileName.endsWith('.mp3')
      ? 'audio/mpeg'
      : 'application/json; charset=utf-8';

  const baseHeaders: Record<string, string | number> = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
  };
  if (forceDownload) {
    baseHeaders['Content-Disposition'] = `attachment; filename="${fileName}"`;
  }

  const rangeHeader = req.headers.range;
  if (rangeHeader && !forceDownload) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
      res.end();
      return;
    }
    const start = match[1] ? Number.parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(fileSize - 1, Number.parseInt(match[2], 10)) : fileSize - 1;
    if (start >= fileSize || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
      res.end();
      return;
    }

    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Content-Length': end - start + 1,
    });
    createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': fileSize,
  });
  createReadStream(filePath).pipe(res);
}

async function executeJob(job: PipelineJob): Promise<void> {
  const outputDir = path.join(OUTPUT_ROOT, job.slug);
  const { signal } = job.abortController;

  const checkCancelled = () => {
    if (signal.aborted) {
      throw new Error('Job cancelled by user');
    }
  };

  try {
    mkdirSync(outputDir, { recursive: true });
    let storyboard: Storyboard;

    if (job.mode === 'full' || job.mode === 'plan-only') {
      job.stage = 'planning';
      job.stageIndex = 1;
      job.percent = 5;
      job.statusText =
        job.sourceMode === 'youtube'
          ? 'Module 1: Summarizing YouTube video & designing storyboard...'
          : job.sourceMode === 'script'
            ? 'Module 1: Designing visuals around your supplied script...'
            : 'Module 1: Planning storyboard & spatial layout...';
      appendJobLog(
        job,
        job.sourceMode === 'youtube'
          ? `[Module 1] Breaking down YouTube video "${job.topic}"...`
          : job.sourceMode === 'script'
            ? `[Module 1] Building storyboard around supplied script ("${job.topic}")...`
            : `[Module 1] Planning storyboard for "${job.topic}"...`,
      );

      const resolvedBrand = job.useBrandKit !== false ? resolveBrandKitForRun(OUTPUT_ROOT) : undefined;
      const brandKit = resolvedBrand && isCustomBrandKitActive(resolvedBrand) ? resolvedBrand : undefined;

      storyboard = await planStoryboard(job.topic, outputDir, {
        userScript: job.userScript,
        preserveScript: job.preserveScript,
        youtubeUrl: job.youtubeUrl,
        youtubeFocus: job.youtubeFocus,
        manualTranscript: job.manualTranscript,
        youtubeContext: job.youtubeContext,
        brandKit,
        presentationStyle: job.presentationStyle,
        videoType: job.videoType,
        videoFormat: job.videoFormat,
        language: job.language,
        targetDurationSec: job.targetDurationSec,
        useDynamicAssets: job.useDynamicAssets,
      });
      checkCancelled();

      job.percent = job.mode === 'plan-only' ? 100 : 15;
      appendJobLog(
        job,
        `[Module 1] Storyboard ready: ${storyboard.beats.length} beats, ${storyboard.wordCount} words (${storyboard.provider})`,
      );

      if (job.mode === 'plan-only') {
        job.stage = 'done';
        job.stageIndex = 1;
        job.finishedAt = new Date().toISOString();
        job.statusText = `Storyboard draft ready (${storyboard.beats.length} beats, ${storyboard.wordCount} words)`;
        broadcastJob(job, 'done');
        return;
      }
    } else {
      const sbPath = path.join(outputDir, 'storyboard.json');
      if (!existsSync(sbPath)) {
        throw new Error(`No storyboard.json found for project "${job.slug}"`);
      }
      storyboard = JSON.parse(readFileSync(sbPath, 'utf8')) as Storyboard;
      job.topic = storyboard.topic;
      job.percent = 12;
      appendJobLog(
        job,
        `[Module 1] Loaded existing storyboard (${storyboard.beats.length} beats, ${storyboard.wordCount} words)`,
      );
    }

    // Module 2: TTS & timestamp alignment
    checkCancelled();
    job.stage = 'tts';
    job.stageIndex = 2;
    job.percent = 18;
    job.statusText = 'Module 2: Synthesizing narration & aligning beat timestamps...';
    appendJobLog(job, '[Module 2] Generating voiceover and measuring exact beat durations...');

    const timedStoryboard = await alignVoiceover(storyboard, outputDir, {
      ttsProvider: job.ttsProvider,
      ttsVoice: job.ttsVoice,
      language: storyboard.language || job.language,
    });
    checkCancelled();

    job.percent = 28;
    appendJobLog(
      job,
      `[Module 2] Voiceover aligned (${(timedStoryboard.totalDurationMs / 1000).toFixed(2)}s via ${timedStoryboard.ttsProvider})`,
    );

    // Module 3 & 4: Branch by videoType (whiteboard Excalimate vs kinetic-info Big-Text + GitHub Icons)
    const activeVideoType: VideoType = timedStoryboard.videoType || job.videoType || 'whiteboard';
    const progressHandler = (() => {
      let lastLoggedBucket = -1;
      return (progress: RenderProgress) => {
        job.renderProgress = progress;
        job.percent = Math.min(90, 40 + Math.round(progress.percent * 0.5));
        job.statusText = `Module 4: Rendering frames ${progress.currentFrame}/${progress.totalFrames} (${progress.percent}% • ${progress.renderFps} fps • ETA ${progress.etaSec}s)`;
        broadcastJob(job, 'update');

        const bucket = Math.floor(progress.percent / 10);
        if (bucket > lastLoggedBucket && progress.percent > 0) {
          lastLoggedBucket = bucket;
          appendJobLog(
            job,
            `[Module 4] Captured ${progress.currentFrame}/${progress.totalFrames} frames (${progress.percent}%, ${progress.renderFps} fps)`,
          );
        }
      };
    })();

    let renderResult;
    if (activeVideoType === 'kinetic-info') {
      checkCancelled();
      job.stage = 'scene';
      job.stageIndex = 3;
      job.percent = 34;
      job.statusText = 'Module 3: Preparing Kinetic Big-Text Info slides & fetching free GitHub SVG icons...';
      appendJobLog(
        job,
        '[Module 3] Kinetic Info Mode: syncing word-by-word highlighted subtitles & GitHub open-source icons (Lucide / Tabler / Heroicons)...',
      );
      job.percent = 38;
      broadcastJob(job, 'update');

      checkCancelled();
      job.stage = 'rendering';
      job.stageIndex = 4;
      job.percent = 40;
      job.statusText = 'Module 4: Rendering Kinetic Info big-text & highlighted subtitle frames...';
      appendJobLog(
        job,
        `[Module 4B] Launching Kinetic Info Chromium renderer (${timedStoryboard.videoFormat} at ${job.fps} fps)...`,
      );
      renderResult = await renderKineticInfoFrames(timedStoryboard, outputDir, {
        fps: job.fps,
        videoFormat: timedStoryboard.videoFormat,
        signal,
        onProgress: progressHandler,
      });
    } else {
      checkCancelled();
      job.stage = 'scene';
      job.stageIndex = 3;
      job.percent = 32;
      job.statusText = 'Module 3: Compiling Excalidraw scene & Excalimate V2 tracks...';
      appendJobLog(job, '[Module 3] Compiling deterministic Excalidraw elements & animation timeline...');

      const project = buildExcalimateProject(timedStoryboard, outputDir, {
        fps: job.fps,
        enableCursor: job.enableCursor,
      });
      checkCancelled();

      job.percent = 38;
      appendJobLog(
        job,
        `[Module 3] Validated Excalimate V2 project (${project.scene.elements.length} elements, ${project.timeline.tracks.length} tracks)`,
      );

      checkCancelled();
      job.stage = 'rendering';
      job.stageIndex = 4;
      job.percent = 40;
      job.statusText = 'Module 4: Starting local Excalimate server & headless Chromium...';
      appendJobLog(
        job,
        `[Module 4] Launching Excalimate Playwright renderer (${timedStoryboard.videoFormat} at ${job.fps} fps)...`,
      );

      renderResult = await renderProjectFrames(project, outputDir, job.fps, {
        videoFormat: timedStoryboard.videoFormat,
        signal,
        onProgress: progressHandler,
      });
    }
    checkCancelled();

    // Module 5: FFmpeg video muxer
    job.stage = 'muxing';
    job.stageIndex = 5;
    job.percent = 92;
    job.statusText = 'Module 5: Encoding H.264 MP4 & muxing AAC voiceover...';
    appendJobLog(job, '[Module 5] Encoding lossless PNG sequence with libx264 + AAC audio...');

    const voiceoverPath = path.join(outputDir, 'voiceover.mp3');
    const muxResult = await muxVideoAndAudio(renderResult.framesDir, voiceoverPath, outputDir, {
      fps: job.fps,
      keepFrames: job.keepFrames,
    });

    job.stage = 'done';
    job.stageIndex = 5;
    job.percent = 100;
    job.finishedAt = new Date().toISOString();
    job.statusText = `Complete! Video ready (${muxResult.durationSeconds.toFixed(2)}s, ${(muxResult.sizeBytes / (1024 * 1024)).toFixed(2)} MB)`;
    appendJobLog(
      job,
      `[Module 5] Final video verified (${muxResult.durationSeconds.toFixed(2)}s, ${(muxResult.sizeBytes / (1024 * 1024)).toFixed(2)} MB)`,
    );
    broadcastJob(job, 'done');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    job.finishedAt = new Date().toISOString();
    if (signal.aborted) {
      job.stage = 'cancelled';
      job.statusText = 'Cancelled by user';
      job.error = 'Cancelled by user';
      appendJobLog(job, 'Job cancelled by user.', 'warn');
    } else {
      job.stage = 'error';
      job.statusText = `Failed: ${message}`;
      job.error = message;
      appendJobLog(job, `Pipeline failed: ${message}`, 'error');
    }
    broadcastJob(job, 'done');
  } finally {
    if (activeJobId === job.id) {
      activeJobId = null;
    }
  }
}

async function runBatchProcessor(batchId: string): Promise<void> {
  activeBatchId = batchId;
  cancelledBatchIds.delete(batchId);

  updateBatchRun(OUTPUT_ROOT, batchId, (run) => ({
    ...run,
    status: 'running',
    startedAt: run.startedAt || new Date().toISOString(),
    finishedAt: null,
  }));

  try {
    while (true) {
      const currentRun = getBatchRunById(OUTPUT_ROOT, batchId);
      if (!currentRun) break;

      if (cancelledBatchIds.has(batchId)) {
        updateBatchRun(OUTPUT_ROOT, batchId, (run) => {
          const items = run.items.map((it) =>
            it.status === 'queued'
              ? {
                  ...it,
                  status: 'cancelled' as const,
                  stage: 'cancelled',
                  statusText: 'Cancelled by user',
                  finishedAt: new Date().toISOString(),
                }
              : it,
          );
          return {
            ...run,
            items,
            status: computeBatchAggregateStatus(items),
            finishedAt: new Date().toISOString(),
          };
        });
        break;
      }

      const nextItem: BatchItem | undefined = currentRun.items.find((it) => it.status === 'queued');
      if (!nextItem) break;

      const itemStartedAt = new Date().toISOString();
      let slug = nextItem.slug;
      let topic = nextItem.topic;
      let displayTitle = nextItem.displayTitle;
      let youtubeContext: YouTubeVideoContext | undefined;

      updateBatchItem(OUTPUT_ROOT, batchId, nextItem.id, (it) => ({
        ...it,
        status: 'running',
        stage: 'queued',
        percent: 2,
        statusText:
          it.sourceMode === 'youtube'
            ? 'Fetching YouTube video metadata & transcript...'
            : 'Preparing pipeline job...',
        error: null,
        startedAt: itemStartedAt,
        finishedAt: null,
      }));

      try {
        if (nextItem.sourceMode === 'youtube' && nextItem.youtubeUrl) {
          youtubeContext = await fetchYouTubeContext(nextItem.youtubeUrl, {
            manualTranscript: nextItem.manualTranscript,
          });
          topic = topic || `Breakdown: ${youtubeContext.title}`;
          displayTitle = nextItem.topic || youtubeContext.title;
          if (slug.startsWith('yt-') && !nextItem.topic) {
            const candidate = slugifyTopic(`yt-${youtubeContext.title}`);
            if (isSafeSlug(candidate)) slug = candidate;
          }
        } else if (nextItem.sourceMode === 'script' && !topic) {
          topic = displayTitle;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        updateBatchItem(OUTPUT_ROOT, batchId, nextItem.id, (it) => ({
          ...it,
          status: 'failed',
          stage: 'error',
          percent: 0,
          statusText: `Failed: ${msg}`,
          error: msg,
          finishedAt: new Date().toISOString(),
        }));
        continue;
      }

      const jobId = `job_${Date.now()}_${jobCounter++}`;
      const job: PipelineJob = {
        id: jobId,
        slug,
        topic: topic || displayTitle,
        mode: nextItem.planOnly ? 'plan-only' : 'full',
        batchId,
        batchItemId: nextItem.id,
        sourceMode: nextItem.sourceMode,
        userScript: nextItem.userScript,
        preserveScript: nextItem.preserveScript,
        youtubeUrl: nextItem.youtubeUrl,
        youtubeFocus: nextItem.youtubeFocus,
        manualTranscript: nextItem.manualTranscript,
        youtubeContext,
        useBrandKit: nextItem.useBrandKit,
        useDynamicAssets: nextItem.useDynamicAssets,
        presentationStyle: nextItem.presentationStyle,
        videoType: nextItem.videoType,
        videoFormat: nextItem.videoFormat,
        language: nextItem.language,
        targetDurationSec: nextItem.targetDurationSec,
        stage: 'queued',
        stageIndex: 0,
        percent: 2,
        statusText: `Batch Row ${nextItem.rowNumber}: Starting pipeline...`,
        startedAt: itemStartedAt,
        fps: nextItem.fps,
        enableCursor: nextItem.enableCursor,
        keepFrames: nextItem.keepFrames,
        ttsProvider: nextItem.ttsProvider,
        ttsVoice: nextItem.ttsVoice,
        logs: [],
        abortController: new AbortController(),
        subscribers: new Set(),
      };

      jobs.set(jobId, job);
      activeJobId = jobId;

      updateBatchItem(OUTPUT_ROOT, batchId, nextItem.id, (it) => ({
        ...it,
        slug,
        displayTitle,
        jobId,
        status: 'running',
        statusText: job.statusText,
      }));

      await executeJob(job);

      const summary = readProjectSummary(slug);
      const finalItemStatus =
        job.stage === 'done'
          ? 'done'
          : job.stage === 'cancelled'
            ? 'cancelled'
            : 'failed';

      updateBatchItem(OUTPUT_ROOT, batchId, nextItem.id, (it) => ({
        ...it,
        slug,
        displayTitle: summary?.title || displayTitle,
        status: finalItemStatus,
        stage: job.stage,
        percent: job.stage === 'done' ? 100 : job.percent,
        statusText: job.statusText,
        error: job.error ?? null,
        hasVideo: Boolean(summary?.hasVideo),
        durationSec: summary?.durationSec ?? null,
        finishedAt: job.finishedAt || new Date().toISOString(),
      }));
    }

    updateBatchRun(OUTPUT_ROOT, batchId, (run) => ({
      ...run,
      status: computeBatchAggregateStatus(run.items),
      finishedAt: new Date().toISOString(),
    }));
  } finally {
    if (activeBatchId === batchId) {
      activeBatchId = null;
    }
    cancelledBatchIds.delete(batchId);
  }
}

export function createUiServer() {
  const scheduler = startPublishScheduler(OUTPUT_ROOT, 15_000);
  const server = http.createServer(async (req, res) => {
    try {
      const method = req.method || 'GET';
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = parsedUrl.pathname;

      // ── Static Frontend & Font ──────────────────────────────────
      if (method === 'GET' && pathname === '/') {
        serveStaticFile(res, path.join(UI_ASSETS_DIR, 'index.html'), 'text/html; charset=utf-8');
        return;
      }
      if (method === 'GET' && pathname === '/assets/styles.css') {
        serveStaticFile(res, path.join(UI_ASSETS_DIR, 'styles.css'), 'text/css; charset=utf-8');
        return;
      }
      if (method === 'GET' && pathname === '/assets/app.js') {
        serveStaticFile(
          res,
          path.join(UI_ASSETS_DIR, 'app.js'),
          'application/javascript; charset=utf-8',
        );
        return;
      }
      if (method === 'GET' && pathname === '/assets/Virgil-Regular.woff2') {
        serveStaticFile(res, VIRGIL_FONT_PATH, 'font/woff2');
        return;
      }

      // ── Status & Settings ───────────────────────────────────────
      if (method === 'GET' && pathname === '/api/status') {
        sendJson(res, 200, await getProviderStatus());
        return;
      }

      if (method === 'POST' && pathname === '/api/settings') {
        const body = await readJsonBody<Record<string, string | null>>(req);
        updateEnvSettings(body);
        sendJson(res, 200, { ok: true, status: await getProviderStatus() });
        return;
      }

      if (method === 'GET' && pathname === '/api/local-nepali-tts/status') {
        sendJson(res, 200, await getLocalNepaliTtsStatus());
        return;
      }

      // ── Open-Source Free Stock Media (Openverse / Wikimedia Photos & Short Videos / GitHub unDraw / Optional Pexels & Pixabay) ──
      if (method === 'GET' && pathname === '/api/open-media/search') {
        const q = parsedUrl.searchParams.get('q')?.trim() || '';
        const kindParam = (parsedUrl.searchParams.get('kind') || 'all').toLowerCase();
        const kind =
          kindParam === 'image' || kindParam === 'video' || kindParam === 'undraw'
            ? kindParam
            : 'all';
        const limit = Number.parseInt(parsedUrl.searchParams.get('limit') || '12', 10) || 12;
        if (!q) {
          sendJson(res, 200, { query: '', items: [], status: getOpenMediaStatus() });
          return;
        }
        const items = await searchOpenMedia({ query: q, kind, limit, outputRoot: OUTPUT_ROOT });
        sendJson(res, 200, { query: q, kind, items, status: getOpenMediaStatus() });
        return;
      }

      if (method === 'POST' && pathname === '/api/open-media/cache') {
        const body = await readJsonBody<{ asset?: unknown }>(req);
        const parsed = OpenMediaAssetSchema.safeParse(body.asset);
        if (!parsed.success) {
          sendJson(res, 400, { error: 'Invalid open media asset payload' });
          return;
        }
        const cached = await cacheOpenMediaAsset(parsed.data, OUTPUT_ROOT);
        if (!cached || !cached.localPath) {
          sendJson(res, 502, { error: 'Could not download or cache selected open media item' });
          return;
        }
        const cacheRoot = path.join(OUTPUT_ROOT, '_media_cache');
        const relPath = path.relative(cacheRoot, cached.localPath).replaceAll('\\', '/');
        sendJson(res, 200, {
          ok: true,
          asset: cached,
          localUrl: `/api/open-media/file/${relPath.split('/').map(encodeURIComponent).join('/')}`,
        });
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/open-media/file/')) {
        const rel = decodeURIComponent(pathname.slice('/api/open-media/file/'.length));
        const cacheRoot = path.resolve(OUTPUT_ROOT, '_media_cache');
        const abs = path.resolve(cacheRoot, rel);
        if (!abs.startsWith(cacheRoot) || !existsSync(abs)) {
          sendJson(res, 404, { error: 'Cached media file not found' });
          return;
        }
        const ext = path.extname(abs).toLowerCase();
        const mime =
          ext === '.mp4'
            ? 'video/mp4'
            : ext === '.svg'
              ? 'image/svg+xml'
              : ext === '.png'
                ? 'image/png'
                : ext === '.webp'
                  ? 'image/webp'
                  : 'image/jpeg';
        const stat = statSync(abs);
        res.writeHead(200, { 'Content-Type': mime, 'Content-Length': stat.size });
        createReadStream(abs).pipe(res);
        return;
      }

      // ── Live Apache ECharts / Rough.js Graph SVG Preview ──
      if (method === 'POST' && pathname === '/api/graph/preview') {
        const body = await readJsonBody<{
          chartSpec?: unknown;
          dark?: boolean;
          accent?: string;
          width?: number;
          height?: number;
        }>(req);
        const parsed = ChartSpecSchema.safeParse(body.chartSpec);
        if (!parsed.success) {
          sendJson(res, 400, { error: 'Invalid chartSpec payload' });
          return;
        }
        const base = body.dark === false ? DEFAULT_LIGHT_GRAPH_THEME : DEFAULT_DARK_GRAPH_THEME;
        const svg = renderGraphToSvg(
          parsed.data,
          { ...base, accent: body.accent || base.accent },
          Math.min(1000, Math.max(360, body.width || 680)),
          Math.min(640, Math.max(240, body.height || 380)),
          1,
        );
        sendJson(res, 200, { ok: true, svg, chartType: parsed.data.chartType });
        return;
      }

      // ── Multi-Channel Autonomous Network API ─────────────────────
      if (method === 'GET' && pathname === '/api/channels') {
        const channels = listChannels().map((ch) => {
          const hist = loadChannelHistory(ch.id);
          return {
            ...ch,
            stats: {
              postsToday: countPostsPublishedToday(hist),
              pendingApprovals: hist.jobs.filter((j) => j.status === 'pending_approval').length,
              totalPublished: hist.jobs.filter((j) => j.status === 'published').length,
              seenCount: hist.seenKeys.length,
              recentJobs: hist.jobs.slice(-5).reverse(),
            },
          };
        });
        sendJson(res, 200, {
          channels,
          llmFallbackChain: resolveLlmFallbackChain().map((c) => c.label),
          telegramConfigured: Boolean(getTelegramConfig()),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/channels') {
        const body = await readJsonBody<Partial<ChannelConfig> & { id?: string; name?: string }>(req);
        if (!body.id?.trim() || !body.name?.trim()) {
          sendJson(res, 400, { error: 'Channel id and name are required' });
          return;
        }
        const saved = saveChannel({ ...body, id: body.id.trim(), name: body.name.trim() });
        sendJson(res, 200, { ok: true, channel: saved });
        return;
      }

      if (method === 'POST' && pathname === '/api/channels/import-app') {
        const body = await readJsonBody<{
          playStoreUrl?: string;
          channelId?: string;
          language?: 'en' | 'ne';
          telegramTopicId?: number;
          durationSec?: number;
        }>(req);
        if (!body.playStoreUrl?.trim()) {
          sendJson(res, 400, { error: 'playStoreUrl or packageId is required' });
          return;
        }
        const imported = await onboardPlayStoreAppChannel({
          playStoreUrlOrId: body.playStoreUrl.trim(),
          channelId: body.channelId?.trim() || undefined,
          language: body.language === 'ne' ? 'ne' : 'en',
          telegramTopicId: body.telegramTopicId ? Number(body.telegramTopicId) : undefined,
          durationSec: body.durationSec ? Number(body.durationSec) : 45,
        });
        sendJson(res, 200, { ok: true, ...imported });
        return;
      }

      if (method === 'POST' && pathname === '/api/channels/attach-promo') {
        const body = await readJsonBody<{ appChannelId?: string; targetChannelIds?: string[]; ctaText?: string }>(req);
        if (!body.appChannelId?.trim() || !Array.isArray(body.targetChannelIds) || body.targetChannelIds.length === 0) {
          sendJson(res, 400, { error: 'appChannelId and targetChannelIds[] are required' });
          return;
        }
        const updated = attachCrossPromoToChannels(body.appChannelId.trim(), body.targetChannelIds, {
          ctaText: body.ctaText?.trim() || undefined,
        });
        sendJson(res, 200, { ok: true, updatedCount: updated.length, channels: updated });
        return;
      }

      const chMatch = /^\/api\/channels\/([^/]+)(?:\/(toggle-mode|test-feeds|run|logo))?$/.exec(pathname);
      if (chMatch) {
        const chId = decodeURIComponent(chMatch[1]);
        const action = chMatch[2];

        if (method === 'DELETE' && !action) {
          const deleted = deleteChannel(chId);
          sendJson(res, deleted ? 200 : 404, deleted ? { ok: true } : { error: 'Channel not found' });
          return;
        }

        if ((method === 'GET' || method === 'HEAD') && action === 'logo') {
          const ch = getChannel(chId);
          const chDir = path.join(getChannelsRoot(), chId);
          const logoFile = ch?.brand?.logoFile || 'logo.png';
          const abs = path.join(chDir, logoFile);
          if (!existsSync(abs)) {
            sendJson(res, 404, { error: 'Channel logo not found' });
            return;
          }
          const ext = path.extname(abs).toLowerCase();
          const mime =
            ext === '.jpg' || ext === '.jpeg'
              ? 'image/jpeg'
              : ext === '.webp'
                ? 'image/webp'
                : ext === '.svg'
                  ? 'image/svg+xml'
                  : 'image/png';
          const stat = statSync(abs);
          res.writeHead(200, { 'Content-Type': mime, 'Content-Length': stat.size });
          if (method === 'HEAD') {
            res.end();
            return;
          }
          createReadStream(abs).pipe(res);
          return;
        }

        if (method === 'POST' && action === 'logo') {
          const body = await readJsonBody<{ dataUrl?: string }>(req);
          if (!body.dataUrl) {
            sendJson(res, 400, { error: 'Missing dataUrl' });
            return;
          }
          const saved = saveChannelLogo(chId, body.dataUrl);
          sendJson(res, 200, { ok: true, ...saved, logoUrl: `/api/channels/${encodeURIComponent(chId)}/logo?t=${Date.now()}` });
          return;
        }

        const ch = getChannel(chId);
        if (!ch) {
          sendJson(res, 404, { error: `Channel "${chId}" not found` });
          return;
        }

        if (method === 'POST' && action === 'toggle-mode') {
          const body = await readJsonBody<{ mode?: AutonomyMode }>(req);
          const nextMode: AutonomyMode =
            body.mode === 'autopilot' || body.mode === 'approval'
              ? body.mode
              : ch.autonomyMode === 'autopilot'
                ? 'approval'
                : 'autopilot';
          const saved = saveChannel({ ...ch, autonomyMode: nextMode });
          sendJson(res, 200, { ok: true, channel: saved });
          return;
        }

        if (method === 'POST' && action === 'test-feeds') {
          const result = await fetchChannelCandidates(ch, { includeSeen: true, limitPerSource: 6 });
          sendJson(res, 200, { ok: true, channelId: ch.id, ...result });
          return;
        }

        if (method === 'POST' && action === 'run') {
          const body = await readJsonBody<{
            topic?: string;
            script?: string;
            youtubeUrl?: string;
            skipPublish?: boolean;
          }>(req);
          void runAutonomousChannel({
            channel: ch,
            manualTopic: body.topic,
            manualScript: body.script,
            manualYouTubeUrl: body.youtubeUrl,
            sourceKind: body.topic || body.script || body.youtubeUrl ? 'manual' : undefined,
            skipPublish: body.skipPublish,
          })
            .then((r) => {
              console.log(`[UI Channel Run] Completed @${r.channelId} (${r.jobId}) -> ${r.status}`);
            })
            .catch((err) => {
              console.error(`[UI Channel Run] Failed @${ch.id}:`, (err as Error).message);
            });
          sendJson(res, 202, {
            ok: true,
            message: `Started autonomous run for @${ch.id} in background. Refresh Projects / Channels shortly!`,
          });
          return;
        }
      }

      if (method === 'POST' && pathname === '/api/voice-preview') {
        const body = await readJsonBody<{
          text?: string;
          ttsProvider?: TtsProviderChoice;
          ttsVoice?: string;
          language?: VideoLanguage;
        }>(req);
        const defaultSample =
          body.language === 'ne' || body.ttsVoice?.startsWith('ne-')
            ? 'नमस्ते! ह्वाइटबोर्ड इन्जिनमा स्वागत छ। हरेक दृश्य तपाईंको आवाजसँगै कोरिन्छ।'
            : 'Welcome to Whiteboard Engine. Every visual draws on screen in sync with this narration.';
        const sample = body.text?.trim().slice(0, 220) || defaultSample;
        const { buffer, provider } = await synthesizeVoicePreviewBuffer(sample, {
          ttsProvider: body.ttsProvider,
          ttsVoice: body.ttsVoice,
          language: body.language,
        });
        res.writeHead(200, {
          'Content-Type': 'audio/mpeg',
          'Content-Length': buffer.length,
          'X-TTS-Provider': provider,
          'Cache-Control': 'no-store',
        });
        res.end(buffer);
        return;
      }

      // ── Free GitHub Open-Source Multi-Repo SVG Visual Proxy & Cache ──
      const ghIconMatch = /^\/api\/github-icons\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && ghIconMatch) {
        const iconKey = decodeURIComponent(ghIconMatch[1]);
        const hint = parsedUrl.searchParams.get('hint') || '';
        const rawSource = parsedUrl.searchParams.get('source') || 'github-icon';
        const source: VisualSource = (VISUAL_SOURCES as readonly string[]).includes(rawSource)
          ? (rawSource as VisualSource)
          : 'github-icon';
        const resolved = await resolveVisualForContext(OUTPUT_ROOT, {
          source,
          slug: iconKey,
          fallbackText: hint,
        });
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'X-Visual-Source': resolved.source,
          'X-Icon-Repo': resolved.repoSlug,
          'X-Icon-Slug': resolved.slug,
          'X-Full-Color': String(resolved.isFullColor),
          'Cache-Control': 'public, max-age=86400',
        });
        res.end(resolved.svg);
        return;
      }

      // ── Excel Batch Video Processing API ────────────────────────
      if (method === 'GET' && pathname === '/api/batch/template') {
        const buf = buildBatchExcelTemplateBuffer();
        res.writeHead(200, {
          'Content-Type':
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="whiteboard_batch_template.xlsx"',
          'Content-Length': buf.length,
          'Cache-Control': 'no-store',
        });
        res.end(buf);
        return;
      }

      if (method === 'POST' && pathname === '/api/batch/parse') {
        const body = await readJsonBody<{ fileName?: string; fileBase64?: string }>(req, 15 * 1024 * 1024);
        const fileName = body.fileName?.trim() || 'batch.xlsx';
        const rawB64 = body.fileBase64?.trim() || '';
        if (!rawB64) {
          sendJson(res, 400, { error: 'No spreadsheet file uploaded.' });
          return;
        }
        const cleanB64 = rawB64.includes(',') ? rawB64.split(',').pop() || '' : rawB64;
        const buffer = Buffer.from(cleanB64, 'base64');
        if (buffer.length === 0) {
          sendJson(res, 400, { error: 'Uploaded spreadsheet file is empty.' });
          return;
        }
        const parsed = parseBatchSpreadsheet(buffer, fileName);
        sendJson(res, 200, parsed);
        return;
      }

      if (method === 'GET' && pathname === '/api/batch/runs') {
        sendJson(res, 200, {
          activeBatchId,
          activeJobId,
          runs: loadBatchRuns(OUTPUT_ROOT),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/batch/start') {
        if (activeBatchId || activeJobId) {
          sendJson(res, 409, {
            error:
              'A pipeline job or batch is currently running. Wait for it to finish or cancel it before starting a new batch.',
            activeBatchId,
            activeJobId,
          });
          return;
        }
        const body = await readJsonBody<{
          name?: string;
          sourceFileName?: string;
          rows?: ParsedBatchRow[];
        }>(req, 15 * 1024 * 1024);
        const validRows = (body.rows ?? []).filter((r) => r && !r.error);
        if (validRows.length === 0) {
          sendJson(res, 400, { error: 'Select at least one valid row to start batch processing.' });
          return;
        }

        const run = createBatchRun(OUTPUT_ROOT, {
          name: body.name,
          sourceFileName: body.sourceFileName,
          rows: validRows,
        });
        void runBatchProcessor(run.id);
        sendJson(res, 202, { ok: true, run });
        return;
      }

      const batchCancelMatch = /^\/api\/batch\/runs\/([^/]+)\/cancel$/.exec(pathname);
      if (method === 'POST' && batchCancelMatch) {
        const batchId = decodeURIComponent(batchCancelMatch[1]);
        const run = getBatchRunById(OUTPUT_ROOT, batchId);
        if (!run) {
          sendJson(res, 404, { error: 'Batch run not found' });
          return;
        }
        cancelledBatchIds.add(batchId);
        // Abort currently executing job belonging to this batch
        if (activeJobId) {
          const runningJob = jobs.get(activeJobId);
          if (runningJob && runningJob.batchId === batchId) {
            runningJob.abortController.abort();
          }
        }
        // If batch wasn't actively spinning, cancel queued items directly
        if (activeBatchId !== batchId) {
          updateBatchRun(OUTPUT_ROOT, batchId, (r) => {
            const items = r.items.map((it) =>
              it.status === 'queued'
                ? { ...it, status: 'cancelled' as const, stage: 'cancelled', statusText: 'Cancelled by user' }
                : it,
            );
            return { ...r, items, status: computeBatchAggregateStatus(items) };
          });
        }
        sendJson(res, 200, { ok: true, run: getBatchRunById(OUTPUT_ROOT, batchId) });
        return;
      }

      const batchRetryMatch = /^\/api\/batch\/runs\/([^/]+)\/retry$/.exec(pathname);
      if (method === 'POST' && batchRetryMatch) {
        if (activeBatchId || activeJobId) {
          sendJson(res, 409, { error: 'Another job or batch is currently running.' });
          return;
        }
        const batchId = decodeURIComponent(batchRetryMatch[1]);
        const body = await readJsonBody<{ itemId?: string }>(req).catch(() => ({} as { itemId?: string }));
        const existing = getBatchRunById(OUTPUT_ROOT, batchId);
        if (!existing) {
          sendJson(res, 404, { error: 'Batch run not found' });
          return;
        }
        let resetCount = 0;
        const updated = updateBatchRun(OUTPUT_ROOT, batchId, (r) => ({
          ...r,
          status: 'queued',
          finishedAt: null,
          items: r.items.map((it) => {
            const shouldRetry = body.itemId
              ? it.id === body.itemId
              : it.status === 'failed' || it.status === 'cancelled';
            if (!shouldRetry) return it;
            resetCount += 1;
            return {
              ...it,
              status: 'queued' as const,
              stage: 'queued',
              percent: 0,
              statusText: 'Re-queued for retry…',
              error: null,
              finishedAt: null,
            };
          }),
        }));
        if (resetCount === 0) {
          sendJson(res, 400, { error: 'No failed or cancelled rows to retry.' });
          return;
        }
        void runBatchProcessor(batchId);
        sendJson(res, 202, { ok: true, run: updated });
        return;
      }

      const batchDeleteMatch = /^\/api\/batch\/runs\/([^/]+)$/.exec(pathname);
      if (method === 'DELETE' && batchDeleteMatch) {
        const batchId = decodeURIComponent(batchDeleteMatch[1]);
        if (activeBatchId === batchId) {
          sendJson(res, 409, { error: 'Cancel the running batch before deleting it.' });
          return;
        }
        const removed = deleteBatchRun(OUTPUT_ROOT, batchId);
        if (!removed) {
          sendJson(res, 404, { error: 'Batch run not found' });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // ── Dynamic Vector & Animated Asset Sub-Engine (Asset Lab) ──
      if (method === 'GET' && pathname === '/api/assets/library') {
        const assets = loadAssetLibrary(OUTPUT_ROOT);
        const categories = Array.from(new Set(assets.map((a) => a.category))).sort();
        const totalUsage = assets.reduce((sum, a) => sum + a.usageCount, 0);
        sendJson(res, 200, {
          assets,
          categories,
          totalUsage,
          builtInIcons: ILLUSTRATION_TYPES,
        });
        return;
      }

      const assetSvgMatch = /^\/api\/assets\/library\/([^/]+)\/svg\/(\d+)$/.exec(pathname);
      if (method === 'GET' && assetSvgMatch) {
        const assetId = decodeURIComponent(assetSvgMatch[1]);
        const frameIdx = Number.parseInt(assetSvgMatch[2], 10) || 0;
        const asset = getLibraryAssetByIdOrSlug(OUTPUT_ROOT, assetId);
        if (!asset) {
          sendJson(res, 404, { error: 'Library asset not found' });
          return;
        }
        const rawSvg = readAssetFrameSvg(OUTPUT_ROOT, asset, frameIdx);
        if (!rawSvg) {
          sendJson(res, 404, { error: 'SVG frame file missing' });
          return;
        }
        const stroke = parsedUrl.searchParams.get('stroke') || '#1971c2';
        const fill = parsedUrl.searchParams.get('fill') || '#e7f5ff';
        const ink = parsedUrl.searchParams.get('ink') || '#1e1e1e';
        const themed = applyThemeToSvg(rawSvg, { stroke, fill, ink, accent: stroke });
        const headers: Record<string, string> = {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'no-cache',
        };
        if (parsedUrl.searchParams.get('download') === '1') {
          headers['Content-Disposition'] = `attachment; filename="${asset.slug}_f${frameIdx}.svg"`;
        }
        res.writeHead(200, headers);
        res.end(themed);
        return;
      }

      if (method === 'POST' && pathname === '/api/assets/generate') {
        const body = await readJsonBody<{
          concept?: string;
          context?: string;
          animated?: boolean;
          motionPreset?: AssetMotionPreset;
          category?: string;
          forceNew?: boolean;
        }>(req);
        const concept = body.concept?.trim() || '';
        if (!concept) {
          sendJson(res, 400, { error: 'Enter an asset concept to draw (e.g., "Steaming Nepali Chiya").' });
          return;
        }
        const result = await generateDynamicAsset(OUTPUT_ROOT, {
          concept,
          context: body.context?.trim(),
          animated: Boolean(body.animated),
          motionPreset: body.motionPreset,
          category: body.category,
          sourceTopic: concept,
          forceNew: Boolean(body.forceNew),
        });
        sendJson(res, 200, {
          ok: true,
          asset: result.asset,
          reused: result.reused,
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/assets/generate-from-script') {
        const body = await readJsonBody<{
          slug?: string;
          topic?: string;
          rawScript?: string;
          maxAssets?: number;
          applyToProject?: boolean;
        }>(req);

        let topic = body.topic?.trim() || '';
        let rawScript = body.rawScript?.trim() || '';
        let beats: Array<{ beatId: string; title: string; narration: string; sceneType?: string; primaryIcon?: string; secondaryIcon?: string }> | undefined;
        let projectSb: Storyboard | null = null;
        const slug = body.slug?.trim() || '';

        if (slug && isSafeSlug(slug)) {
          const sbPath = path.join(OUTPUT_ROOT, slug, 'storyboard.json');
          if (!existsSync(sbPath)) {
            sendJson(res, 404, { error: `Storyboard not found for "${slug}"` });
            return;
          }
          projectSb = JSON.parse(readFileSync(sbPath, 'utf8')) as Storyboard;
          topic = topic || projectSb.title || projectSb.topic;
          beats = projectSb.beats.map((b) => ({
            beatId: b.beatId,
            title: b.title,
            narration: b.narration,
            sceneType: b.sceneType,
            primaryIcon: b.primaryIcon,
            secondaryIcon: b.secondaryIcon,
          }));
        }

        if (!beats && !rawScript && !topic) {
          sendJson(res, 400, { error: 'Paste a video script or select an existing project.' });
          return;
        }

        const resSynth = await synthesizeAssetsForScript(OUTPUT_ROOT, {
          topic: topic || rawScript.slice(0, 80),
          beats,
          rawScript: rawScript || undefined,
          maxAssets: Math.max(1, Math.min(6, Number(body.maxAssets) || 4)),
        });

        let updatedStoryboard: Storyboard | null = null;
        if (body.applyToProject && projectSb && slug && Object.keys(resSynth.beatAssignments).length > 0) {
          const resolvedBrand = resolveBrandKitForRun(OUTPUT_ROOT);
          const brandKit = isCustomBrandKitActive(resolvedBrand) ? resolvedBrand : undefined;
          updatedStoryboard = rebuildStoryboardFromEdits(
            {
              topic: projectSb.topic,
              title: projectSb.title,
              summary: projectSb.summary,
              layoutMode: projectSb.layoutMode,
              presentationStyle: projectSb.presentationStyle,
              videoFormat: projectSb.videoFormat,
              language: projectSb.language,
              targetDurationSec: projectSb.targetDurationSec,
              provider: projectSb.provider,
              sourceVideo: projectSb.sourceVideo,
              beats: projectSb.beats.map((b) => {
                const assign = resSynth.beatAssignments[b.beatId];
                return {
                  beatId: b.beatId,
                  title: b.title,
                  narration: b.narration,
                  sceneType: b.sceneType,
                  primaryIcon: assign?.primaryAssetSlug || b.primaryIcon,
                  secondaryIcon: assign?.secondaryAssetSlug || b.secondaryIcon,
                  actionLabel: b.actionLabel,
                  assetId: b.assetId,
                  heroStat: b.heroStat,
                  quoteText: b.quoteText,
                  speaker: b.speaker,
                  diagramItems: b.diagramItems,
                  nodeShape: b.nodeShape,
                  nodeSize: b.nodeSize,
                  accentColor: b.accentColor,
                  keyPoints: b.keyPoints ?? [],
                  calloutNote: b.calloutNote,
                  connectorLabel: b.connectorArrow?.label,
                };
              }),
            },
            path.join(OUTPUT_ROOT, slug),
            brandKit,
          );
        }

        sendJson(res, 200, {
          ok: true,
          ...resSynth,
          appliedToProject: Boolean(updatedStoryboard),
          storyboard: updatedStoryboard,
        });
        return;
      }

      const assetDeleteMatch = /^\/api\/assets\/library\/([^/]+)$/.exec(pathname);
      if (method === 'DELETE' && assetDeleteMatch) {
        const assetId = decodeURIComponent(assetDeleteMatch[1]);
        const removed = deleteLibraryAsset(OUTPUT_ROOT, assetId);
        if (!removed) {
          sendJson(res, 404, { error: 'Library asset not found' });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // ── Hybrid Social Publishing & Scheduler API ────────────────
      if (method === 'GET' && pathname === '/api/publish/status') {
        const connections = getPublishConnectionStatus();
        const queue = loadPublishQueue(OUTPUT_ROOT);
        sendJson(res, 200, {
          connections,
          queueCounts: {
            total: queue.length,
            scheduled: queue.filter((p) => p.status === 'scheduled').length,
            published: queue.filter((p) => p.status === 'published').length,
            failed: queue.filter((p) => p.status === 'failed' || p.status === 'partial').length,
          },
          settings: {
            YOUTUBE_CLIENT_ID: process.env.YOUTUBE_CLIENT_ID || '',
            YOUTUBE_CLIENT_SECRET: maskSecret(process.env.YOUTUBE_CLIENT_SECRET),
            YOUTUBE_REFRESH_TOKEN: maskSecret(process.env.YOUTUBE_REFRESH_TOKEN),
            YOUTUBE_CHANNEL_NAME: process.env.YOUTUBE_CHANNEL_NAME || '',
            META_ACCESS_TOKEN: maskSecret(process.env.META_ACCESS_TOKEN),
            META_FB_PAGE_ID: process.env.META_FB_PAGE_ID || '',
            META_IG_USER_ID: process.env.META_IG_USER_ID || '',
            PUBLIC_BASE_URL: process.env.PUBLIC_BASE_URL || '',
            AYRSHARE_API_KEY: maskSecret(process.env.AYRSHARE_API_KEY),
            PUBLISH_WEBHOOK_URL: process.env.PUBLISH_WEBHOOK_URL || '',
            PUBLISH_WEBHOOK_SECRET: maskSecret(process.env.PUBLISH_WEBHOOK_SECRET),
          },
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/publish/connections') {
        const body = await readJsonBody<Record<string, string | null>>(req);
        updateEnvSettings(body);
        sendJson(res, 200, {
          ok: true,
          connections: getPublishConnectionStatus(),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/publish/youtube/auth-url') {
        const hostHeader = req.headers.host || '127.0.0.1:3456';
        const redirectUri = `http://${hostHeader}/api/publish/youtube/callback`;
        const authUrl = buildYouTubeAuthUrl(redirectUri);
        sendJson(res, 200, { authUrl, redirectUri });
        return;
      }

      if (method === 'GET' && pathname === '/api/publish/youtube/callback') {
        const code = parsedUrl.searchParams.get('code');
        const oauthError = parsedUrl.searchParams.get('error');
        if (oauthError || !code) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            `<html><body style="font-family:sans-serif;padding:32px"><h2>YouTube Authorization Failed</h2><p>${oauthError || 'No authorization code returned.'}</p></body></html>`,
          );
          return;
        }
        const hostHeader = req.headers.host || '127.0.0.1:3456';
        const redirectUri = `http://${hostHeader}/api/publish/youtube/callback`;
        const { refreshToken, channelName } = await exchangeYouTubeAuthCode(code, redirectUri);
        updateEnvSettings({
          YOUTUBE_REFRESH_TOKEN: refreshToken,
          YOUTUBE_CHANNEL_NAME: channelName,
        });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><body style="font-family:sans-serif;padding:32px;text-align:center">
          <h2 style="color:#2f9e44">✓ YouTube Connected!</h2>
          <p>Channel: <strong>${channelName.replace(/</g, '&lt;')}</strong></p>
          <p>You can close this window and return to whiteboard-engine Studio.</p>
          <script>if(window.opener){window.opener.postMessage({type:'youtube-connected',channel:${JSON.stringify(channelName)}},'*');} setTimeout(()=>window.close(),1800);</script>
        </body></html>`);
        return;
      }

      if (method === 'POST' && pathname === '/api/publish/webhook/test') {
        const result = await testPublishWebhook();
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/publish/generate-caption') {
        const body = await readJsonBody<{ slug?: string; platforms?: string[] }>(req);
        const slug = body.slug?.trim() || '';
        if (!slug || !isSafeSlug(slug)) {
          sendJson(res, 400, { error: 'Invalid project slug' });
          return;
        }
        const sbPath = path.join(OUTPUT_ROOT, slug, 'storyboard.json');
        if (!existsSync(sbPath)) {
          sendJson(res, 404, { error: 'Storyboard not found for this project' });
          return;
        }
        const storyboard = JSON.parse(readFileSync(sbPath, 'utf8')) as Storyboard;
        const copy = await generateSocialCaption(storyboard, body.platforms ?? ['youtube', 'instagram']);
        sendJson(res, 200, copy);
        return;
      }

      if (method === 'GET' && pathname === '/api/publish/queue') {
        sendJson(res, 200, { posts: loadPublishQueue(OUTPUT_ROOT) });
        return;
      }

      if (method === 'POST' && pathname === '/api/publish/posts') {
        const body = await readJsonBody<{
          slug?: string;
          platforms?: string[];
          title?: string;
          caption?: string;
          description?: string;
          hashtags?: string[] | string;
          visibility?: 'public' | 'unlisted' | 'private';
          scheduleMode?: 'now' | 'scheduled';
          scheduledAtIso?: string | null;
        }>(req);

        const slug = body.slug?.trim() || '';
        if (!slug || !isSafeSlug(slug)) {
          sendJson(res, 400, { error: 'Invalid project slug' });
          return;
        }
        const summary = readProjectSummary(slug);
        if (!summary?.hasVideo) {
          sendJson(res, 400, {
            error: 'Please render final_video.mp4 for this project before publishing or scheduling.',
          });
          return;
        }

        const platforms = (body.platforms ?? []).filter((p): p is PublishPlatform =>
          (PUBLISH_PLATFORMS as readonly string[]).includes(p),
        );
        if (platforms.length === 0) {
          sendJson(res, 400, { error: 'Select at least one platform to publish to.' });
          return;
        }

        const scheduleMode = body.scheduleMode === 'scheduled' ? 'scheduled' : 'now';
        let scheduledAtIso: string | null = null;
        if (scheduleMode === 'scheduled') {
          if (!body.scheduledAtIso || !Number.isFinite(Date.parse(body.scheduledAtIso))) {
            sendJson(res, 400, { error: 'Please pick a valid scheduled date and time.' });
            return;
          }
          scheduledAtIso = new Date(body.scheduledAtIso).toISOString();
        }

        const sbPath = path.join(OUTPUT_ROOT, slug, 'storyboard.json');
        let videoFormat = '16:9';
        let language = 'en';
        if (existsSync(sbPath)) {
          try {
            const sb = JSON.parse(readFileSync(sbPath, 'utf8')) as Storyboard;
            videoFormat = sb.videoFormat || '16:9';
            language = sb.language || 'en';
          } catch {
            // ignore
          }
        }

        const hashtags = Array.isArray(body.hashtags)
          ? body.hashtags
          : typeof body.hashtags === 'string'
            ? body.hashtags.split(/[\s,]+/).filter(Boolean)
            : [];

        const post = createScheduledPost(OUTPUT_ROOT, {
          slug,
          projectTitle: summary.title,
          videoFormat,
          language,
          platforms,
          title: body.title?.trim() || summary.title,
          caption: body.caption?.trim() || '',
          description: body.description?.trim() || body.caption?.trim() || '',
          hashtags,
          visibility: body.visibility || 'public',
          scheduleMode,
          scheduledAtIso,
        });

        const dispatchImmediately =
          scheduleMode === 'now' ||
          canCloudScheduleImmediately(post) ||
          (scheduledAtIso !== null && Date.parse(scheduledAtIso) <= Date.now());

        if (dispatchImmediately) {
          void executeScheduledPost(OUTPUT_ROOT, post.id);
        }

        sendJson(res, 202, {
          ok: true,
          post,
          dispatchedImmediately: dispatchImmediately,
        });
        return;
      }

      const postRetryMatch = /^\/api\/publish\/posts\/([^/]+)\/retry$/.exec(pathname);
      if (method === 'POST' && postRetryMatch) {
        const postId = decodeURIComponent(postRetryMatch[1]);
        const updated = updateScheduledPost(OUTPUT_ROOT, postId, (p) => ({
          ...p,
          status: 'publishing',
          error: null,
        }));
        if (!updated) {
          sendJson(res, 404, { error: 'Post not found' });
          return;
        }
        void executeScheduledPost(OUTPUT_ROOT, postId);
        sendJson(res, 202, { ok: true, post: updated });
        return;
      }

      const postCancelMatch = /^\/api\/publish\/posts\/([^/]+)\/cancel$/.exec(pathname);
      if (method === 'POST' && postCancelMatch) {
        const postId = decodeURIComponent(postCancelMatch[1]);
        const updated = updateScheduledPost(OUTPUT_ROOT, postId, (p) => ({
          ...p,
          status: 'cancelled',
        }));
        if (!updated) {
          sendJson(res, 404, { error: 'Post not found' });
          return;
        }
        sendJson(res, 200, { ok: true, post: updated });
        return;
      }

      const postDeleteMatch = /^\/api\/publish\/posts\/([^/]+)$/.exec(pathname);
      if (method === 'DELETE' && postDeleteMatch) {
        const postId = decodeURIComponent(postDeleteMatch[1]);
        const removed = deleteScheduledPost(OUTPUT_ROOT, postId);
        if (!removed) {
          sendJson(res, 404, { error: 'Post not found' });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // ── Prompt & Model Fine-Tuning Config ───────────────────────
      if (method === 'GET' && pathname === '/api/prompt-config') {
        const config = loadPromptConfig(OUTPUT_ROOT);
        sendJson(res, 200, {
          config,
          liveSystemPrompt: buildDirectorSystemPrompt(config),
          liveJsonContract: buildDirectorJsonContract(config),
          criticSystemPrompt: CRITIC_SYSTEM_PROMPT,
          presets: {
            tones: Object.entries(TONE_PRESETS).map(([id, v]) => ({ id, label: v.label })),
            pacings: Object.entries(PACING_PRESETS).map(([id, v]) => ({ id, label: v.label })),
            audiences: Object.entries(AUDIENCE_PRESETS).map(([id, desc]) => ({ id, label: desc })),
          },
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/prompt-config') {
        const body = await readJsonBody<Partial<PromptConfig>>(req);
        const config = savePromptConfig(OUTPUT_ROOT, body);
        sendJson(res, 200, {
          ok: true,
          config,
          liveSystemPrompt: buildDirectorSystemPrompt(config),
          liveJsonContract: buildDirectorJsonContract(config),
          criticSystemPrompt: CRITIC_SYSTEM_PROMPT,
        });
        return;
      }

      // ── Brand Kit & Custom Assets ──────────────────────────────
      if (method === 'GET' && pathname === '/api/brand-kit') {
        const kit = loadBrandKit(OUTPUT_ROOT);
        sendJson(res, 200, {
          theme: kit.theme,
          assets: kit.assets.map((a) => ({
            ...a,
            url: `/api/brand-kit/assets/${encodeURIComponent(a.id)}`,
          })),
          presets: BRAND_THEME_PRESETS,
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/brand-kit') {
        const body = await readJsonBody<Partial<BrandTheme>>(req);
        const kit = saveBrandTheme(OUTPUT_ROOT, body);
        sendJson(res, 200, {
          ok: true,
          theme: kit.theme,
          assets: kit.assets.map((a) => ({
            ...a,
            url: `/api/brand-kit/assets/${encodeURIComponent(a.id)}`,
          })),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/brand-kit/assets') {
        const body = await readJsonBody<{
          name?: string;
          role?: 'logo' | 'promo' | 'visual';
          dataUrl?: string;
          width?: number;
          height?: number;
        }>(req, 10 * 1024 * 1024);

        if (!body.dataUrl) {
          sendJson(res, 400, { error: 'Missing image dataUrl' });
          return;
        }
        const role =
          body.role === 'logo' || body.role === 'promo' || body.role === 'visual'
            ? body.role
            : 'visual';
        const { kit, asset } = saveUploadedBrandAsset(OUTPUT_ROOT, {
          name: body.name || 'Brand Asset',
          role,
          dataUrl: body.dataUrl,
          width: body.width,
          height: body.height,
        });
        sendJson(res, 200, {
          ok: true,
          asset: { ...asset, url: `/api/brand-kit/assets/${encodeURIComponent(asset.id)}` },
          theme: kit.theme,
          assets: kit.assets.map((a) => ({
            ...a,
            url: `/api/brand-kit/assets/${encodeURIComponent(a.id)}`,
          })),
        });
        return;
      }

      const brandAssetMatch = /^\/api\/brand-kit\/assets\/([^/]+)$/.exec(pathname);
      if (brandAssetMatch) {
        const assetId = decodeURIComponent(brandAssetMatch[1]);
        if (!/^[a-zA-Z0-9_-]{4,64}$/.test(assetId)) {
          sendJson(res, 400, { error: 'Invalid asset ID' });
          return;
        }
        if (method === 'GET') {
          const found = getBrandAssetFile(OUTPUT_ROOT, assetId);
          if (!found) {
            sendJson(res, 404, { error: 'Asset not found' });
            return;
          }
          serveStaticFile(res, found.filePath, found.mimeType);
          return;
        }
        if (method === 'DELETE') {
          const kit = deleteBrandAsset(OUTPUT_ROOT, assetId);
          sendJson(res, 200, {
            ok: true,
            theme: kit.theme,
            assets: kit.assets.map((a) => ({
              ...a,
              url: `/api/brand-kit/assets/${encodeURIComponent(a.id)}`,
            })),
          });
          return;
        }
      }

      // ── YouTube Video Preview & Transcript Fetch ───────────────
      if (method === 'POST' && pathname === '/api/youtube/preview') {
        const body = await readJsonBody<{ url?: string; manualTranscript?: string }>(req);
        const url = body.url?.trim();
        if (!url) {
          sendJson(res, 400, { error: 'Please paste a YouTube video URL' });
          return;
        }
        const ctx = await fetchYouTubeContext(url, { manualTranscript: body.manualTranscript });
        sendJson(res, 200, {
          videoId: ctx.videoId,
          url: ctx.url,
          title: ctx.title,
          channel: ctx.channel,
          thumbnailUrl: ctx.thumbnailUrl,
          durationSec: ctx.durationSec ?? null,
          transcriptSource: ctx.transcriptSource,
          transcriptLanguage: ctx.transcriptLanguage ?? null,
          wordCount: ctx.wordCount,
          transcriptPreview: ctx.transcript.slice(0, 320),
        });
        return;
      }

      // ── Projects Library ────────────────────────────────────────
      if (method === 'GET' && pathname === '/api/projects') {
        sendJson(res, 200, { projects: listProjects() });
        return;
      }

      // Fast Step-1-only storyboard planning (Topic Prompt, User Script, OR YouTube Breakdown)
      if (method === 'POST' && pathname === '/api/plan') {
        const body = await readJsonBody<{
          sourceMode?: 'topic' | 'script' | 'youtube';
          topic?: string;
          userScript?: string;
          preserveScript?: boolean;
          youtubeUrl?: string;
          youtubeFocus?: string;
          manualTranscript?: string;
          useBrandKit?: boolean;
          useDynamicAssets?: boolean;
          presentationStyle?: PresentationStyle | 'auto';
          videoType?: VideoType;
          videoFormat?: VideoFormat;
          language?: VideoLanguage;
          targetDurationSec?: number;
        }>(req);

        const isScript = body.sourceMode === 'script' || Boolean(body.userScript?.trim());
        const isYouTube = !isScript && (body.sourceMode === 'youtube' || Boolean(body.youtubeUrl?.trim()));
        const resolvedBrand =
          body.useBrandKit !== false ? resolveBrandKitForRun(OUTPUT_ROOT) : undefined;
        const brandKit =
          resolvedBrand && isCustomBrandKitActive(resolvedBrand) ? resolvedBrand : undefined;

        let youtubeContext: YouTubeVideoContext | undefined;
        let topic = body.topic?.trim() ?? '';
        const userScript = body.userScript?.trim() || undefined;

        if (isScript) {
          if (!userScript) {
            sendJson(res, 400, { error: 'Please paste your narration script' });
            return;
          }
          topic = topic || userScript.split(/[.!?\n]/)[0].trim().slice(0, 64) || 'Custom Script Video';
        } else if (isYouTube) {
          const ytUrl = body.youtubeUrl?.trim();
          if (!ytUrl) {
            sendJson(res, 400, { error: 'Please paste a YouTube video URL' });
            return;
          }
          youtubeContext = await fetchYouTubeContext(ytUrl, {
            manualTranscript: body.manualTranscript,
          });
          topic = topic || `Breakdown: ${youtubeContext.title}`;
        } else if (!topic) {
          sendJson(res, 400, { error: 'Please enter a topic' });
          return;
        }

        const slug = slugifyTopic(youtubeContext ? `yt-${youtubeContext.title}` : topic);
        const outputDir = path.join(OUTPUT_ROOT, slug);
        try {
          const storyboard = await planStoryboard(topic, outputDir, {
            userScript,
            preserveScript: body.preserveScript !== false,
            youtubeContext,
            youtubeFocus: body.youtubeFocus,
            brandKit,
            presentationStyle: body.presentationStyle,
            videoType: body.videoType,
            videoFormat: body.videoFormat,
            language: body.language,
            targetDurationSec: body.targetDurationSec,
            useDynamicAssets: body.useDynamicAssets,
          });
          sendJson(res, 200, {
            slug,
            storyboard,
            summary: readProjectSummary(slug),
          });
        } catch (err) {
          if (err instanceof MissingLlmConfigError) {
            sendJson(res, 428, { code: 'LLM_NOT_CONFIGURED', error: err.message });
            return;
          }
          throw err;
        }
        return;
      }

      // Start full or render-existing pipeline job
      if (method === 'POST' && pathname === '/api/generate') {
        if (activeJobId) {
          const running = jobs.get(activeJobId);
          sendJson(res, 409, {
            error: `Another job (${running?.topic ?? activeJobId}) is currently running. Cancel it or wait for completion.`,
            activeJobId,
          });
          return;
        }

        const body = await readJsonBody<{
          sourceMode?: 'topic' | 'script' | 'youtube';
          topic?: string;
          userScript?: string;
          preserveScript?: boolean;
          youtubeUrl?: string;
          youtubeFocus?: string;
          manualTranscript?: string;
          useBrandKit?: boolean;
          useDynamicAssets?: boolean;
          presentationStyle?: PresentationStyle | 'auto';
          videoType?: VideoType;
          videoFormat?: VideoFormat;
          language?: VideoLanguage;
          targetDurationSec?: number;
          slug?: string;
          mode?: 'full' | 'render-existing';
          fps?: number;
          enableCursor?: boolean;
          keepFrames?: boolean;
          ttsProvider?: TtsProviderChoice;
          ttsVoice?: string;
        }>(req);

        const mode = body.mode === 'render-existing' ? 'render-existing' : 'full';
        const isScript = body.sourceMode === 'script' || Boolean(body.userScript?.trim());
        const sourceMode: 'topic' | 'script' | 'youtube' = isScript
          ? 'script'
          : body.sourceMode === 'youtube' || Boolean(body.youtubeUrl?.trim())
            ? 'youtube'
            : 'topic';
        let slug = body.slug?.trim() ?? '';
        let topic = body.topic?.trim() ?? '';
        const userScript = body.userScript?.trim() || undefined;
        let youtubeContext: YouTubeVideoContext | undefined;

        if (mode === 'full') {
          if (sourceMode === 'script') {
            if (!userScript) {
              sendJson(res, 400, { error: 'Please paste your narration script' });
              return;
            }
            const llm = await detectLlmProvider();
            if (!llm.configured) {
              sendJson(res, 428, {
                code: 'LLM_NOT_CONFIGURED',
                error:
                  'Custom Script Mode requires a configured AI LLM to design visuals around your script. Click ⚙ API Keys & Settings to configure one.',
              });
              return;
            }
            topic = topic || userScript.split(/[.!?\n]/)[0].trim().slice(0, 64) || 'Custom Script Video';
            slug = slug || slugifyTopic(topic);
          } else if (sourceMode === 'youtube') {
            const ytUrl = body.youtubeUrl?.trim();
            if (!ytUrl) {
              sendJson(res, 400, { error: 'Please paste a YouTube video URL' });
              return;
            }
            const llm = await detectLlmProvider();
            if (!llm.configured) {
              sendJson(res, 428, {
                code: 'LLM_NOT_CONFIGURED',
                error:
                  'YouTube Video Breakdown requires a configured AI LLM. Click ⚙ API Keys & Settings to add Gemini, OpenAI, Groq, OpenRouter, or Ollama.',
              });
              return;
            }
            youtubeContext = await fetchYouTubeContext(ytUrl, {
              manualTranscript: body.manualTranscript,
            });
            topic = topic || `Breakdown: ${youtubeContext.title}`;
            slug = slug || slugifyTopic(`yt-${youtubeContext.title}`);
          } else {
            if (!topic) {
              sendJson(res, 400, { error: 'Please provide a topic' });
              return;
            }
            const llm = await detectLlmProvider();
            const isOfflineDemo =
              topic.toLowerCase().includes('spam') && topic.toLowerCase().includes('email');
            if (!llm.configured && !isOfflineDemo) {
              sendJson(res, 428, {
                code: 'LLM_NOT_CONFIGURED',
                error: `Cannot generate a custom script & whiteboard design for "${topic}" without an AI LLM configured. Click ⚙ API Keys & Settings to add a Gemini, OpenAI, Groq, OpenRouter key, or start Ollama locally.`,
              });
              return;
            }
            slug = slug || slugifyTopic(topic);
          }
        } else {
          if (!slug || !isSafeSlug(slug)) {
            sendJson(res, 400, { error: 'Invalid project slug' });
            return;
          }
          const summary = readProjectSummary(slug);
          if (!summary?.hasStoryboard) {
            sendJson(res, 404, { error: `Storyboard not found for "${slug}"` });
            return;
          }
          topic = summary.topic;
        }

        if (!isSafeSlug(slug)) {
          sendJson(res, 400, { error: 'Invalid project slug' });
          return;
        }

        const fps = Math.max(1, Math.min(60, Number(body.fps) || 30));
        const enableCursor = body.enableCursor !== false;
        const keepFrames = body.keepFrames === true;

        const jobId = `job_${Date.now()}_${jobCounter++}`;
        const job: PipelineJob = {
          id: jobId,
          slug,
          topic,
          mode,
          sourceMode,
          userScript,
          preserveScript: body.preserveScript !== false,
          youtubeUrl: body.youtubeUrl?.trim() || undefined,
          youtubeFocus: body.youtubeFocus?.trim() || undefined,
          manualTranscript: body.manualTranscript?.trim() || undefined,
          youtubeContext,
          useBrandKit: body.useBrandKit !== false,
          useDynamicAssets: body.useDynamicAssets !== false,
          presentationStyle: body.presentationStyle,
          videoType: body.videoType,
          videoFormat: body.videoFormat,
          language: body.language,
          targetDurationSec: body.targetDurationSec,
          stage: 'queued',
          stageIndex: 0,
          percent: 0,
          statusText: 'Starting pipeline...',
          startedAt: new Date().toISOString(),
          fps,
          enableCursor,
          keepFrames,
          ttsProvider: body.ttsProvider,
          ttsVoice: body.ttsVoice,
          logs: [],
          abortController: new AbortController(),
          subscribers: new Set(),
        };

        jobs.set(jobId, job);
        activeJobId = jobId;
        void executeJob(job);

        sendJson(res, 202, { job: serializeJob(job) });
        return;
      }

      // ── Jobs & SSE Stream ───────────────────────────────────────
      if (method === 'GET' && pathname === '/api/jobs') {
        const list = [...jobs.values()]
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
          .slice(0, 20)
          .map(serializeJob);
        sendJson(res, 200, { activeJobId, jobs: list });
        return;
      }

      const jobEventsMatch = /^\/api\/jobs\/([^/]+)\/events$/.exec(pathname);
      if (method === 'GET' && jobEventsMatch) {
        const job = jobs.get(jobEventsMatch[1]);
        if (!job) {
          sendJson(res, 404, { error: 'Job not found' });
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(`event: update\ndata: ${JSON.stringify(serializeJob(job))}\n\n`);
        if (job.stage === 'done' || job.stage === 'error' || job.stage === 'cancelled') {
          res.write(`event: done\ndata: ${JSON.stringify(serializeJob(job))}\n\n`);
          res.end();
          return;
        }
        job.subscribers.add(res);
        req.on('close', () => {
          job.subscribers.delete(res);
        });
        return;
      }

      const jobCancelMatch = /^\/api\/jobs\/([^/]+)\/cancel$/.exec(pathname);
      if (method === 'POST' && jobCancelMatch) {
        const job = jobs.get(jobCancelMatch[1]);
        if (!job) {
          sendJson(res, 404, { error: 'Job not found' });
          return;
        }
        job.abortController.abort();
        sendJson(res, 200, { ok: true, job: serializeJob(job) });
        return;
      }

      // ── Project Detail / Storyboard Edit / Delete ───────────────
      const projectDetailMatch = /^\/api\/projects\/([^/]+)$/.exec(pathname);
      if (projectDetailMatch) {
        const slug = decodeURIComponent(projectDetailMatch[1]);
        if (!isSafeSlug(slug)) {
          sendJson(res, 400, { error: 'Invalid project slug' });
          return;
        }

        if (method === 'GET') {
          const summary = readProjectSummary(slug);
          if (!summary) {
            sendJson(res, 404, { error: 'Project not found' });
            return;
          }
          const dir = path.join(OUTPUT_ROOT, slug);
          const sbPath = path.join(dir, 'storyboard.json');
          const storyboard = existsSync(sbPath)
            ? (JSON.parse(readFileSync(sbPath, 'utf8')) as Storyboard)
            : null;
          sendJson(res, 200, {
            summary,
            storyboard,
            urls: {
              video: summary.hasVideo ? `/media/${slug}/final_video.mp4` : null,
              voiceover: summary.hasVoiceover ? `/media/${slug}/voiceover.mp3` : null,
              storyboard: summary.hasStoryboard ? `/media/${slug}/storyboard.json` : null,
              project: summary.hasProject ? `/media/${slug}/project.excalimate.json` : null,
            },
          });
          return;
        }

        if (method === 'DELETE') {
          if (activeJobId && jobs.get(activeJobId)?.slug === slug) {
            sendJson(res, 409, { error: 'Cannot delete a project while it is rendering' });
            return;
          }
          const dir = path.join(OUTPUT_ROOT, slug);
          if (existsSync(dir)) {
            rmSync(dir, { recursive: true, force: true });
          }
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      const compileProjectMatch = /^\/api\/projects\/([^/]+)\/compile$/.exec(pathname);
      if (method === 'POST' && compileProjectMatch) {
        const slug = decodeURIComponent(compileProjectMatch[1]);
        if (!isSafeSlug(slug)) {
          sendJson(res, 400, { error: 'Invalid project slug' });
          return;
        }
        const outputDir = path.join(OUTPUT_ROOT, slug);
        const sbPath = path.join(outputDir, 'storyboard.json');
        if (!existsSync(sbPath)) {
          sendJson(res, 404, { error: `Storyboard not found for "${slug}"` });
          return;
        }
        const body = await readJsonBody<{
          fps?: number;
          enableCursor?: boolean;
          ttsProvider?: TtsProviderChoice;
          ttsVoice?: string;
        }>(req);

        const storyboard = JSON.parse(readFileSync(sbPath, 'utf8')) as Storyboard;
        const timed = await alignVoiceover(storyboard, outputDir, {
          ttsProvider: body.ttsProvider,
          ttsVoice: body.ttsVoice,
        });
        const project = buildExcalimateProject(timed, outputDir, {
          fps: Math.max(1, Math.min(60, Number(body.fps) || 30)),
          enableCursor: body.enableCursor !== false,
        });

        sendJson(res, 200, {
          ok: true,
          slug,
          storyboard: timed,
          summary: readProjectSummary(slug),
          elementCount: project.scene.elements.length,
          trackCount: project.timeline.tracks.length,
          hasEmbeddedAudio: Boolean(project.audio),
          projectUrl: `/media/${slug}/project.excalimate.json`,
          voiceoverUrl: `/media/${slug}/voiceover.mp3`,
        });
        return;
      }

      const storyboardUpdateMatch = /^\/api\/projects\/([^/]+)\/storyboard$/.exec(pathname);
      if (method === 'PUT' && storyboardUpdateMatch) {
        const slug = decodeURIComponent(storyboardUpdateMatch[1]);
        if (!isSafeSlug(slug)) {
          sendJson(res, 400, { error: 'Invalid project slug' });
          return;
        }
        const body = await readJsonBody<EditableStoryboardInput>(req);
        if (!Array.isArray(body.beats) || body.beats.length === 0) {
          sendJson(res, 400, { error: 'Storyboard must have at least 1 beat' });
          return;
        }
        const outputDir = path.join(OUTPUT_ROOT, slug);
        const resolvedBrand = resolveBrandKitForRun(OUTPUT_ROOT);
        const brandKit = isCustomBrandKitActive(resolvedBrand) ? resolvedBrand : undefined;
        const storyboard = rebuildStoryboardFromEdits(body, outputDir, brandKit);
        sendJson(res, 200, {
          slug,
          storyboard,
          summary: readProjectSummary(slug),
        });
        return;
      }

      // ── Media & Artifact Downloads ──────────────────────────────
      const mediaMatch = /^\/media\/([^/]+)\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && mediaMatch) {
        const slug = decodeURIComponent(mediaMatch[1]);
        const fileName = decodeURIComponent(mediaMatch[2]);
        if (!isSafeSlug(slug) || !ALLOWED_MEDIA_FILES.has(fileName)) {
          sendJson(res, 400, { error: 'Invalid media request' });
          return;
        }
        const filePath = path.join(OUTPUT_ROOT, slug, fileName);
        const forceDownload = parsedUrl.searchParams.get('download') === '1';
        serveMediaFile(req, res, filePath, fileName, forceDownload);
        return;
      }

      sendJson(res, 404, { error: `Unknown endpoint: ${method} ${pathname}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: message });
      }
    }
  });
  server.on('close', () => scheduler.stop());
  return server;
}

// Run standalone when invoked directly
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  const port = Number.parseInt(process.env.PORT || '3456', 10);
  const host = process.env.HOST || '127.0.0.1';
  const server = createUiServer();
  server.listen(port, host, () => {
    console.log('============================================================');
    console.log('whiteboard-engine Studio UI');
    console.log(`URL:      http://${host}:${port}`);
    console.log(`Outputs:  ${OUTPUT_ROOT}`);
    console.log('Press Ctrl+C to stop');
    console.log('============================================================');
  });
}
