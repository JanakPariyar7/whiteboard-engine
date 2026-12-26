import 'dotenv/config';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fetchYouTubeContext } from './0_youtube_ingestor.js';
import { planStoryboard } from './1_script_planner.js';
import { discoverChannelAppMedia } from './app_ingestor.js';
import {
  alignVoiceover,
  CHATTERBOX_TURBO_VOICE_IDS,
  GEMINI_TTS_VOICE_IDS,
  LOCAL_NEPALI_VOICE_IDS,
} from './2_tts_aligner.js';
import { TONE_PRESETS, type TonePresetId } from './prompt_config.js';
import {
  PRESENTATION_STYLES,
  VIDEO_FORMATS,
  VIDEO_LANGUAGES,
  VIDEO_TYPES,
  type PresentationStyle,
  type TtsProviderChoice,
  type VideoFormat,
  type VideoLanguage,
  type VideoType,
} from './types.js';
import { buildExcalimateProject } from './3_scene_builder.js';
import { renderProjectFrames } from './4_headless_renderer.js';
import { renderKineticInfoFrames } from './4b_kinetic_renderer.js';
import { muxVideoAndAudio } from './5_video_muxer.js';
import {
  countPostsPublishedToday,
  findChannelByTelegramTopic,
  getChannel,
  listChannels,
  loadChannelBrandKit,
  loadChannelHistory,
  recordChannelJob,
  resolveChannelSecrets,
  saveChannel,
  type AutonomyMode,
  type ChannelConfig,
  type ChannelJobRecord,
  type ChannelPlatform,
} from './channels_store.js';
import { fetchChannelCandidates, type IngestedTopicCandidate } from './feed_ingestor.js';
import {
  deleteStagedGitHubAsset,
  downloadStagedVideo,
  stageVideoForPublicPull,
} from './media_hosting.js';
import { generateSocialCaption } from './publish_captions.js';
import { publishChannelVideoToTargets } from './publish_connectors.js';
import {
  sendTelegramApprovalVideo,
  sendTelegramMessage,
  sendTelegramPublishReceipt,
} from './telegram_bot.js';
import { slugifyTopic } from './utils/slug.js';

const OUTPUT_ROOT = path.resolve(process.cwd(), 'output');

function makeShortJobId(): string {
  return `j${Date.now().toString(36).slice(-7)}${Math.random().toString(36).slice(2, 5)}`;
}

function resolveTargetSubset(
  channelPlatforms: ChannelPlatform[],
  subset: string | undefined,
): ChannelPlatform[] {
  const s = (subset || 'all').toLowerCase();
  if (s === 'facebook' || s === 'fb') {
    return ['facebook'];
  }
  if (s === 'meta') {
    const filtered = channelPlatforms.filter((p) => p === 'facebook' || p === 'instagram');
    return filtered.length > 0 ? filtered : ['facebook'];
  }
  if (s === 'tiktok' || s === 'tiktok_draft') {
    return ['tiktok_draft'];
  }
  if (s === 'youtube' || s === 'yt') {
    return ['youtube'];
  }
  return channelPlatforms;
}

export interface RunChannelResult {
  channelId: string;
  jobId: string;
  title: string;
  videoPath: string;
  status: ChannelJobRecord['status'];
  stagedVideoUrl?: string;
  platformResults: ChannelJobRecord['platformResults'];
}

/**
 * Runs the full end-to-end autonomous pipeline for ONE channel:
 *   Ingest Topic (manual / Telegram / Hugging Face API / RSS / Queue)
 *   -> Plan Storyboard (Gemini -> Groq -> OpenRouter fallback)
 *   -> Free Voiceover (Piper Kala Nepali / Edge Neural)
 *   -> Render (Kinetic Info w/ Open Media + ECharts OR Whiteboard Excalimate)
 *   -> FFmpeg Mux -> Stage Public URL -> Autopilot Publish OR 1-Tap Telegram Approval!
 */
export interface ChannelRunOverrides {
  videoType?: VideoType;
  videoFormat?: VideoFormat;
  targetDurationSec?: number;
  fps?: number;
  language?: VideoLanguage;
  presentationStyle?: PresentationStyle | 'auto';
  ttsVoice?: string;
  ttsProvider?: TtsProviderChoice;
  tonePreset?: TonePresetId;
  /** Per-topic one-off prompt instructions (used ONLY for this single video, never saved to channel.json) */
  customPrompt?: string;
  allowOpenMedia?: boolean;
}

function inferProviderForVoice(voice: string, fallback: TtsProviderChoice): TtsProviderChoice {
  const clean = voice.replace(/^(local-ne:|gemini:|chatterbox-turbo:|turbo:)/i, '').trim();
  if (!clean) return fallback;
  if (CHATTERBOX_TURBO_VOICE_IDS.has(clean)) return 'chatterbox-turbo';
  if (LOCAL_NEPALI_VOICE_IDS.has(clean)) return 'local-nepali';
  if (GEMINI_TTS_VOICE_IDS.has(clean)) return 'gemini';
  if (/Neural$/i.test(clean)) return 'edge';
  return fallback;
}

class NoNewTopicsError extends Error {
  constructor(channelId: string) {
    super(
      `No new unseen topics available for channel "${channelId}". Add an API/RSS feed, queue.csv row, or send a topic via Telegram.`,
    );
    this.name = 'NoNewTopicsError';
  }
}

export async function runAutonomousChannel(options: {
  channel: ChannelConfig;
  manualTopic?: string;
  manualScript?: string;
  manualYouTubeUrl?: string;
  sourceKind?: ChannelJobRecord['sourceKind'];
  forceAutopilot?: boolean;
  skipPublish?: boolean;
  overrides?: ChannelRunOverrides;
}): Promise<RunChannelResult> {
  const ov = options.overrides ?? {};
  const effectiveVoice = ov.ttsVoice?.trim() || options.channel.video.ttsVoice;
  const effectiveTtsProvider =
    ov.ttsProvider ||
    (ov.ttsVoice?.trim()
      ? inferProviderForVoice(ov.ttsVoice, options.channel.video.ttsProvider)
      : options.channel.video.ttsProvider);

  const channel: ChannelConfig = {
    ...options.channel,
    video: {
      ...options.channel.video,
      videoType: ov.videoType ?? options.channel.video.videoType,
      videoFormat: ov.videoFormat ?? options.channel.video.videoFormat,
      targetDurationSec: ov.targetDurationSec ?? options.channel.video.targetDurationSec,
      fps: ov.fps ?? options.channel.video.fps,
      language: ov.language ?? options.channel.video.language,
      presentationStyle:
        ov.presentationStyle && ov.presentationStyle !== 'auto'
          ? ov.presentationStyle
          : options.channel.video.presentationStyle,
      ttsProvider: effectiveTtsProvider,
      ttsVoice: effectiveVoice,
    },
  };
  const jobId = makeShortJobId();

  let candidate: IngestedTopicCandidate | null = null;
  let effectiveTopic = options.manualTopic?.trim() || '';
  let userScript = options.manualScript?.trim() || undefined;
  let youtubeUrl = options.manualYouTubeUrl?.trim() || undefined;
  let sourceKind: ChannelJobRecord['sourceKind'] = options.sourceKind ?? 'manual';
  let sourceRef: string | undefined;
  let dedupeKey: string | undefined;

  if (!effectiveTopic && !userScript && !youtubeUrl) {
    console.log(`[Auto:${channel.id}] Fetching fresh unseen topics from API / RSS / Queue...`);
    const { candidates, errors } = await fetchChannelCandidates(channel);
    if (errors.length > 0) {
      console.warn(`[Auto:${channel.id}] Feed warnings:\n  - ${errors.join('\n  - ')}`);
    }
    if (candidates.length === 0) {
      throw new NoNewTopicsError(channel.id);
    }
    candidate = candidates[0];
    sourceKind = candidate.sourceKind;
    sourceRef = candidate.sourceUrl || candidate.sourceName;
    dedupeKey = candidate.dedupeKey;
    effectiveTopic = candidate.topicPrompt;
    userScript = candidate.userScript;
    youtubeUrl = candidate.youtubeUrl;
    console.log(
      `[Auto:${channel.id}] Picked [${candidate.sourceKind}:${candidate.sourceName}] "${candidate.title}"`,
    );
  }

  let youtubeContext = undefined;
  if (youtubeUrl) {
    console.log(`[Auto:${channel.id}] Ingesting YouTube video: ${youtubeUrl}`);
    youtubeContext = await fetchYouTubeContext(youtubeUrl);
    if (!effectiveTopic) {
      effectiveTopic = youtubeContext.title;
    }
  }

  if (!effectiveTopic && userScript) {
    effectiveTopic = userScript.split(/[.!?\n।]/)[0]?.trim().slice(0, 90) || `${channel.name} Explainer`;
  }

  const slug = `${channel.id}-${slugifyTopic(effectiveTopic).slice(0, 42)}-${jobId}`;
  const outputDir = path.join(OUTPUT_ROOT, slug);
  mkdirSync(outputDir, { recursive: true });

  // 1. Plan Storyboard (uses channel Brand Kit, Language, Format, Video Type, LLM Fallback Cascade!)
  console.log(
    `[Auto:${channel.id}] Module 1: Planning ${channel.video.videoType} (${channel.video.videoFormat}, ${channel.video.language}, ${channel.video.targetDurationSec}s)...`,
  );
  const combinedCustomInstructions = [
    channel.promptTuning?.customInstructions?.trim(),
    ov.customPrompt?.trim() ? `[THIS VIDEO ONLY]: ${ov.customPrompt.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n\n') || undefined;

  const storyboard = await planStoryboard(effectiveTopic, outputDir, {
    userScript,
    preserveScript: Boolean(userScript),
    youtubeContext,
    presentationStyle: ov.presentationStyle ?? channel.video.presentationStyle,
    videoType: channel.video.videoType,
    videoFormat: channel.video.videoFormat,
    language: channel.video.language,
    targetDurationSec: channel.video.targetDurationSec,
    tonePreset: ov.tonePreset ?? channel.promptTuning?.tonePreset,
    customInstructions: combinedCustomInstructions,
    enableCriticPass: channel.promptTuning?.enableCriticPass,
    allowOpenMedia: ov.allowOpenMedia ?? channel.video.allowOpenMedia,
    useDynamicAssets: channel.video.useDynamicAssets,
    brandKit: channel.video.useBrandKit ? loadChannelBrandKit(channel) : undefined,
  });

  // Attach Play Store App Marketing config (dedicated phone mockups + outro OR cross-promo outro on content channels)
  if (channel.appMarketing?.enabled) {
    const chDir = path.join(process.cwd(), 'channels', channel.id);
    const localMedia = discoverChannelAppMedia(chDir);
    storyboard.appPromo = {
      ...channel.appMarketing,
      screenshotPaths: Array.from(
        new Set([...(channel.appMarketing.screenshotPaths ?? []), ...localMedia.screenshotPaths]),
      ),
      demoVideoPaths: Array.from(
        new Set([...(channel.appMarketing.demoVideoPaths ?? []), ...localMedia.demoVideoPaths]),
      ),
    };
  }
  writeFileSync(path.join(outputDir, 'storyboard.json'), JSON.stringify(storyboard, null, 2), 'utf8');

  // 2. Synthesize Narration (Chatterbox-Turbo EN / Local Nepali Piper-Kala / Edge Neural — $0 TTS!)
  const channelVoiceRef = path.join(process.cwd(), 'channels', channel.id, 'voice_ref.wav');
  const refWavPath = existsSync(channelVoiceRef) ? channelVoiceRef : undefined;
  console.log(
    `[Auto:${channel.id}] Module 2: Synthesizing narration (${channel.video.ttsProvider}:${channel.video.ttsVoice || 'default'}${refWavPath ? ' • cloned channel voice_ref.wav' : ''})...`,
  );
  const timedStoryboard = await alignVoiceover(storyboard, outputDir, {
    ttsProvider: channel.video.ttsProvider,
    ttsVoice: channel.video.ttsVoice || undefined,
    language: channel.video.language,
    refWavPath,
  });
  writeFileSync(
    path.join(outputDir, 'storyboard.json'),
    JSON.stringify(timedStoryboard, null, 2),
    'utf8',
  );

  // 3 & 4. Render Frames (Type 2 Kinetic Info OR Type 1 Excalimate Whiteboard)
  let framesDir: string;
  if (timedStoryboard.videoType === 'kinetic-info') {
    console.log(`[Auto:${channel.id}] Module 4B: Rendering Kinetic Info frames at ${channel.video.fps} fps...`);
    const renderRes = await renderKineticInfoFrames(timedStoryboard, outputDir, {
      fps: channel.video.fps,
      videoFormat: channel.video.videoFormat,
    });
    framesDir = renderRes.framesDir;
  } else {
    console.log(`[Auto:${channel.id}] Module 3 & 4: Compiling Excalimate & rendering Whiteboard frames...`);
    const projectDoc = buildExcalimateProject(timedStoryboard, outputDir, {
      fps: channel.video.fps,
      enableCursor: channel.video.enableCursor,
    });
    const renderRes = await renderProjectFrames(projectDoc, outputDir, channel.video.fps, {
      videoFormat: channel.video.videoFormat,
    });
    framesDir = renderRes.framesDir;
  }

  // 5. Mux Final Video
  const muxRes = await muxVideoAndAudio(framesDir, path.join(outputDir, 'voiceover.mp3'), outputDir, {
    fps: channel.video.fps,
    keepFrames: false,
  });
  const finalVideoPath = muxRes.videoPath;

  // 6. Generate Social Captions & Hashtags
  const captions = await generateSocialCaption(timedStoryboard, channel.platforms);
  const captionText = captions.caption || timedStoryboard.summary || timedStoryboard.title;
  const hashtags = captions.hashtags || [];

  // 7. Stage Public Video URL on GitHub Releases ($0/month) if in GitHub Actions or PUBLIC_BASE_URL set
  let staged: Awaited<ReturnType<typeof stageVideoForPublicPull>> = null;
  try {
    staged = await stageVideoForPublicPull(finalVideoPath, {
      channelId: channel.id,
      jobId,
      slug,
    });
    if (staged) {
      console.log(`[Auto:${channel.id}] Staged public MP4 via ${staged.provider}: ${staged.publicUrl}`);
    }
  } catch (err) {
    console.warn(`[Auto:${channel.id}] Video staging warning: ${(err as Error).message}`);
  }

  const effectiveMode: AutonomyMode = options.forceAutopilot ? 'autopilot' : channel.autonomyMode;
  let status: ChannelJobRecord['status'] = 'pending_approval';
  let platformResults: ChannelJobRecord['platformResults'] = [];
  let telegramMessageId: number | undefined;
  let publishedAt: string | undefined;

  if (options.skipPublish) {
    status = 'pending_approval';
  } else if (effectiveMode === 'autopilot') {
    console.log(`[Auto:${channel.id}] Autopilot ON -> Publishing to [${channel.platforms.join(', ')}]...`);
    const secrets = resolveChannelSecrets(channel.id);
    platformResults = await publishChannelVideoToTargets({
      channelId: channel.id,
      slug,
      title: captions.title || timedStoryboard.title,
      caption: captionText,
      hashtags,
      videoPath: finalVideoPath,
      publicVideoUrl: staged?.publicUrl,
      videoFormat: channel.video.videoFormat,
      platforms: channel.platforms,
      secrets,
    });
    const anyOk = platformResults.some((r) => r.ok);
    status = anyOk ? 'published' : 'failed';
    publishedAt = anyOk ? new Date().toISOString() : undefined;

    // Send video + live links receipt to Telegram Forum Topic
    telegramMessageId = await sendTelegramApprovalVideo({
      channel,
      jobId,
      title: captions.title || timedStoryboard.title,
      caption: captionText,
      hashtags,
      videoPath: finalVideoPath,
      includeButtons: false,
      stagedVideoUrl: staged?.publicUrl,
    });
    await sendTelegramPublishReceipt({
      channel,
      title: captions.title || timedStoryboard.title,
      jobId,
      results: platformResults,
    });

    // Clean up temporary staged GitHub Release asset once published
    if (staged?.assetId) {
      await deleteStagedGitHubAsset(staged.assetId).catch(() => {});
    }
  } else {
    // Approval mode: send MP4 + inline [✅ Publish All] [📘 FB+IG] [🎵 TikTok Draft] [🗑️ Discard] buttons to Telegram!
    console.log(`[Auto:${channel.id}] Approval Mode -> Sending video preview & approval buttons to Telegram...`);
    telegramMessageId = await sendTelegramApprovalVideo({
      channel,
      jobId,
      title: captions.title || timedStoryboard.title,
      caption: captionText,
      hashtags,
      videoPath: finalVideoPath,
      includeButtons: true,
      stagedVideoUrl: staged?.publicUrl,
    });
    status = 'pending_approval';
  }

  const record: ChannelJobRecord = {
    jobId,
    channelId: channel.id,
    slug,
    title: captions.title || timedStoryboard.title,
    topic: candidate?.title || effectiveTopic.slice(0, 140),
    sourceKind,
    sourceRef,
    dedupeKey,
    status,
    stagedVideoUrl: status === 'pending_approval' ? staged?.publicUrl : undefined,
    stagedAssetId: status === 'pending_approval' ? staged?.assetId : undefined,
    caption: captionText,
    hashtags,
    platforms: channel.platforms,
    platformResults,
    telegramMessageId,
    createdAt: new Date().toISOString(),
    publishedAt,
  };
  recordChannelJob(channel.id, record);

  return {
    channelId: channel.id,
    jobId,
    title: record.title,
    videoPath: finalVideoPath,
    status,
    stagedVideoUrl: staged?.publicUrl,
    platformResults,
  };
}

/**
 * Executes a 1-tap Telegram approval (`[✅ Publish All]`, `[📘 FB + IG]`, `[🎵 TikTok Draft]`).
 */
export async function approvePendingChannelJob(
  channelId: string,
  jobId: string,
  targetSubset = 'all',
): Promise<void> {
  const channel = getChannel(channelId);
  if (!channel) throw new Error(`Channel "${channelId}" not found`);
  const history = loadChannelHistory(channel.id);
  const job = history.jobs.find((j) => j.jobId === jobId || j.jobId.startsWith(jobId));
  if (!job) throw new Error(`Job "${jobId}" not found in channel "${channel.id}" history`);

  const localCandidate = path.join(OUTPUT_ROOT, job.slug, 'final_video.mp4');
  let videoPath = localCandidate;
  let downloadedTmp = false;

  if (!existsSync(videoPath)) {
    if (!job.stagedVideoUrl) {
      throw new Error(`No local or staged MP4 URL found for job ${job.jobId}`);
    }
    videoPath = path.join(OUTPUT_ROOT, '_staged_downloads', `${channel.id}_${job.jobId}.mp4`);
    await downloadStagedVideo(job.stagedVideoUrl, videoPath);
    downloadedTmp = true;
  }

  try {
    const targets = resolveTargetSubset(channel.platforms, targetSubset);
    const secrets = resolveChannelSecrets(channel.id);
    const results = await publishChannelVideoToTargets({
      channelId: channel.id,
      slug: job.slug,
      title: job.title,
      caption: job.caption,
      hashtags: job.hashtags,
      videoPath,
      publicVideoUrl: job.stagedVideoUrl,
      videoFormat: channel.video.videoFormat,
      platforms: targets,
      secrets,
    });

    const anyOk = results.some((r) => r.ok);
    const updated: ChannelJobRecord = {
      ...job,
      status: anyOk ? 'published' : 'failed',
      platformResults: [...job.platformResults, ...results],
      publishedAt: anyOk ? new Date().toISOString() : job.publishedAt,
    };

    if (anyOk && job.stagedAssetId && targetSubset === 'all') {
      await deleteStagedGitHubAsset(job.stagedAssetId).catch(() => {});
      updated.stagedAssetId = undefined;
      updated.stagedVideoUrl = undefined;
    }

    recordChannelJob(channel.id, updated);
    await sendTelegramPublishReceipt({
      channel,
      title: job.title,
      jobId: job.jobId,
      results,
    });
  } finally {
    if (downloadedTmp && existsSync(videoPath)) {
      rmSync(videoPath, { force: true });
    }
  }
}

export async function discardPendingChannelJob(channelId: string, jobId: string): Promise<void> {
  const channel = getChannel(channelId);
  if (!channel) throw new Error(`Channel "${channelId}" not found`);
  const history = loadChannelHistory(channel.id);
  const job = history.jobs.find((j) => j.jobId === jobId || j.jobId.startsWith(jobId));
  if (!job) throw new Error(`Job "${jobId}" not found in channel "${channel.id}"`);

  if (job.stagedAssetId) {
    await deleteStagedGitHubAsset(job.stagedAssetId).catch(() => {});
  }
  recordChannelJob(channel.id, {
    ...job,
    status: 'discarded',
    stagedAssetId: undefined,
    stagedVideoUrl: undefined,
  });
  await sendTelegramMessage({
    topicId: channel.telegramTopicId,
    text: `🗑️ Discarded staged video <b>${job.title}</b> (<code>${job.jobId}</code>) for <b>${channel.name}</b>.`,
  });
}

function parseCliArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      out[key] = true;
    } else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));

  if (args.list) {
    const channels = listChannels();
    console.log(`\nConfigured Channels (${channels.length}):`);
    for (const c of channels) {
      const hist = loadChannelHistory(c.id);
      console.log(
        `  - @${c.id} | ${c.name} | enabled=${c.enabled} | mode=${c.autonomyMode} | topicId=${c.telegramTopicId ?? 'none'} | ${c.video.videoType} ${c.video.videoFormat} (${c.video.language}) | platforms=[${c.platforms.join(',')}] | today=${countPostsPublishedToday(hist)}/${c.schedule.postsPerDay}`,
      );
    }
    return;
  }

  if (typeof args['update-settings-env'] === 'string') {
    const rawJson = process.env[args['update-settings-env']]?.trim() || '';
    if (!rawJson) throw new Error(`Missing env payload in ${args['update-settings-env']}`);
    const p = JSON.parse(rawJson) as {
      channelId?: string;
      telegramTopicId?: number | string;
      patch?: {
        enabled?: boolean;
        autonomyMode?: AutonomyMode;
        platforms?: ChannelPlatform[];
        video?: Partial<ChannelConfig['video']>;
        schedule?: Partial<ChannelConfig['schedule']>;
        promptTuning?: Partial<ChannelConfig['promptTuning']>;
        appPromoEnabled?: boolean;
      };
    };
    let ch: ChannelConfig | null = null;
    if (p.channelId && String(p.channelId).trim()) {
      ch = getChannel(String(p.channelId).trim());
    } else if (p.telegramTopicId) {
      ch = findChannelByTelegramTopic(Number.parseInt(String(p.telegramTopicId), 10));
    }
    if (!ch) {
      throw new Error('Channel not found for --update-settings-env');
    }
    const patch = p.patch || {};
    const merged: ChannelConfig = {
      ...ch,
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : ch.enabled,
      autonomyMode:
        patch.autonomyMode === 'autopilot' || patch.autonomyMode === 'approval'
          ? patch.autonomyMode
          : ch.autonomyMode,
      platforms:
        Array.isArray(patch.platforms) && patch.platforms.length > 0 ? patch.platforms : ch.platforms,
      video: {
        ...ch.video,
        ...(patch.video || {}),
      },
      schedule: {
        ...ch.schedule,
        ...(patch.schedule || {}),
      },
      promptTuning: {
        ...ch.promptTuning,
        ...(patch.promptTuning || {}),
      },
      ...(ch.appMarketing && typeof patch.appPromoEnabled === 'boolean'
        ? {
            appMarketing: {
              ...ch.appMarketing,
              enabled: patch.appPromoEnabled,
            },
          }
        : {}),
    };
    const saved = saveChannel(merged);
    console.log(`✓ Saved updated permanent settings for @${saved.id}`);
    await sendTelegramMessage({
      topicId: saved.telegramTopicId,
      text: [
        `✅ <b>Channel Settings Saved — ${saved.name}</b> (<code>@${saved.id}</code>)`,
        `• <b>Status:</b> ${saved.enabled ? '🟢 Active' : '🔴 Paused'} • <b>${saved.autonomyMode.toUpperCase()}</b>`,
        `• <b>Video:</b> <code>${saved.video.videoType}</code> (${saved.video.presentationStyle}) • <code>${saved.video.videoFormat}</code> • ${saved.video.targetDurationSec}s • ${saved.video.fps}fps`,
        `• <b>Voice:</b> <code>${saved.video.language.toUpperCase()}</code> • <code>${saved.video.ttsProvider}</code> / <code>${saved.video.ttsVoice}</code>`,
        `• <b>Schedule:</b> ${saved.schedule.enabled ? 'ON' : 'OFF'} • ${saved.schedule.postsPerDay}/day @ UTC <code>[${saved.schedule.utcHours.join(', ')}]</code>`,
        `• <b>Platforms:</b> <code>${saved.platforms.join(', ')}</code>`,
      ].join('\n'),
    });
    return;
  }

  if (typeof args['set-prompt-env'] === 'string') {
    const rawJson = process.env[args['set-prompt-env']]?.trim() || '';
    if (!rawJson) throw new Error(`Missing env payload in ${args['set-prompt-env']}`);
    const p = JSON.parse(rawJson) as {
      channelId?: string;
      telegramTopicId?: number | string;
      customInstructions?: string;
    };
    let ch: ChannelConfig | null = null;
    if (p.channelId && String(p.channelId).trim()) {
      ch = getChannel(String(p.channelId).trim());
    } else if (p.telegramTopicId) {
      ch = findChannelByTelegramTopic(Number.parseInt(String(p.telegramTopicId), 10));
    }
    if (!ch) {
      throw new Error('Channel not found for --set-prompt-env (pass channelId or telegramTopicId)');
    }
    const nextPrompt = String(p.customInstructions ?? '').trim();
    const saved = saveChannel({
      ...ch,
      promptTuning: {
        tonePreset: ch.promptTuning?.tonePreset || 'youtube-storyteller',
        enableCriticPass: ch.promptTuning?.enableCriticPass ?? true,
        customInstructions: nextPrompt,
      },
    });
    console.log(`✓ Channel @${saved.id} permanent promptTuning.customInstructions updated (${nextPrompt.length} chars)`);
    await sendTelegramMessage({
      topicId: saved.telegramTopicId,
      text: nextPrompt
        ? `✅ <b>Permanent Channel Prompt Saved — ${saved.name}</b>\n\n<code>${nextPrompt.slice(0, 1200)}</code>\n\n<i>All future videos (both /start and scheduled runs) on this channel will automatically follow these rules alongside the core design prompt!</i>`
        : `🧹 <b>Permanent Channel Prompt Cleared — ${saved.name}</b>\n<i>Channel now uses the default core design &amp; storytelling prompt.</i>`,
    });
    return;
  }

  if (args['toggle-mode']) {
    const rawMode = String(args.mode || 'approval').toLowerCase();
    let ch: ChannelConfig | null = null;
    if (typeof args.channel === 'string' && args.channel.trim()) {
      ch = getChannel(args.channel);
    } else if (typeof args['toggle-mode'] === 'string' && args['toggle-mode'].trim()) {
      ch = getChannel(args['toggle-mode']);
    } else if (typeof args['telegram-topic'] === 'string' && args['telegram-topic'].trim()) {
      ch = findChannelByTelegramTopic(Number.parseInt(args['telegram-topic'], 10));
    }
    if (!ch) throw new Error('Channel not found for --toggle-mode (pass --channel <id> or --telegram-topic <id>)');
    const nextMode: AutonomyMode = rawMode === 'autopilot' || rawMode === 'on' ? 'autopilot' : 'approval';
    const saved = saveChannel({ ...ch, autonomyMode: nextMode });
    console.log(`✓ Channel @${saved.id} autonomyMode set to "${saved.autonomyMode}"`);
    await sendTelegramMessage({
      topicId: saved.telegramTopicId,
      text: `⚙️ <b>${saved.name}</b> autonomy mode switched to <b>${saved.autonomyMode.toUpperCase()}</b>.`,
    });
    return;
  }

  if (args.approve) {
    const chId = String(args.channel || '');
    const jobId = String(args.job || args.approve);
    const targets = typeof args.targets === 'string' ? args.targets : 'all';
    await approvePendingChannelJob(chId, jobId, targets);
    console.log(`✓ Approved & published job ${jobId} for @${chId} (targets=${targets})`);
    return;
  }

  if (args.discard) {
    const chId = String(args.channel || '');
    const jobId = String(args.job || args.discard);
    await discardPendingChannelJob(chId, jobId);
    console.log(`✓ Discarded job ${jobId} for @${chId}`);
    return;
  }

  if (args.cron) {
    const nowUtcHour = new Date().getUTCHours();
    const force = Boolean(args.force);
    const channels = listChannels().filter((c) => c.enabled && c.schedule.enabled);
    console.log(`[Cron] UTC hour=${nowUtcHour} | Checking ${channels.length} enabled scheduled channels (Smart Catch-Up ON)...`);
    let ran = 0;

    for (const ch of channels) {
      const hist = loadChannelHistory(ch.id);
      const todayCount = countPostsPublishedToday(hist);
      if (!force && todayCount >= ch.schedule.postsPerDay) {
        console.log(`[Cron] Skipping @${ch.id}: already reached ${todayCount}/${ch.schedule.postsPerDay} posts today.`);
        continue;
      }
      const elapsedSlots = ch.schedule.utcHours.filter((h) => h <= nowUtcHour).length;
      if (!force && todayCount >= elapsedSlots) {
        console.log(
          `[Cron] Skipping @${ch.id}: on track (${todayCount}/${elapsedSlots} elapsed slots at UTC ${nowUtcHour}:xx; schedule=[${ch.schedule.utcHours.join(', ')}]).`,
        );
        continue;
      }
      const lastJob = hist.jobs[hist.jobs.length - 1];
      if (!force && lastJob?.createdAt) {
        const ageMin = (Date.now() - Date.parse(lastJob.createdAt)) / 60_000;
        if (Number.isFinite(ageMin) && ageMin < 45) {
          console.log(`[Cron] Skipping @${ch.id}: cooldown active (${Math.round(ageMin)}m < 45m).`);
          continue;
        }
      }
      try {
        await runAutonomousChannel({ channel: ch });
        ran += 1;
      } catch (err) {
        if (err instanceof NoNewTopicsError) {
          console.log(`[Cron] Skipping @${ch.id}: no fresh unseen news/topics yet (silent check).`);
          continue;
        }
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[Cron] Failed @${ch.id}: ${msg}`);
        await sendTelegramMessage({
          topicId: ch.telegramTopicId,
          text: `⚠️ Autonomous run failed for <b>${ch.name}</b> (<code>@${ch.id}</code>):\n<code>${msg.slice(0, 400)}</code>`,
        });
      }
    }
    console.log(`[Cron] Done. Processed ${ran} channel(s).`);
    return;
  }

  if (typeof args['telegram-payload-env'] === 'string') {
    const rawJson = process.env[args['telegram-payload-env']]?.trim() || '';
    if (!rawJson) throw new Error(`Missing env payload in ${args['telegram-payload-env']}`);
    const p = JSON.parse(rawJson) as {
      channelId?: string;
      telegramTopicId?: number | string;
      topic?: string;
      script?: string;
      youtube?: string;
      input?: { mode?: string; text?: string };
      options?: {
        videoType?: string;
        videoFormat?: string;
        targetDurationSec?: number | string;
        fps?: number | string;
        language?: string;
        ttsProvider?: string;
        ttsVoice?: string;
        presentationStyle?: string;
        tonePreset?: string;
        customPrompt?: string;
        allowOpenMedia?: boolean | string;
      };
    };

    if (p.channelId) args.channel = String(p.channelId);
    if (p.telegramTopicId) args['telegram-topic'] = String(p.telegramTopicId);

    const inputText = (p.input?.text || '').trim();
    const inputMode = (p.input?.mode || '').toLowerCase();
    if (p.topic) args.topic = p.topic;
    else if (p.script) args.script = p.script;
    else if (p.youtube) args.youtube = p.youtube;
    else if (inputText) {
      if (inputMode === 'youtube') args.youtube = inputText;
      else if (inputMode === 'script') args.script = inputText;
      else args.topic = inputText;
    }

    const opt = p.options ?? {};
    if (opt.videoType) args['video-type'] = String(opt.videoType);
    if (opt.videoFormat) args.format = String(opt.videoFormat);
    if (opt.targetDurationSec !== undefined) args.duration = String(opt.targetDurationSec);
    if (opt.fps !== undefined) args.fps = String(opt.fps);
    if (opt.language) args.language = String(opt.language);
    if (opt.ttsProvider) args['tts-provider'] = String(opt.ttsProvider);
    if (opt.ttsVoice) args.voice = String(opt.ttsVoice);
    if (opt.presentationStyle) args.style = String(opt.presentationStyle);
    if (opt.tonePreset) args.tone = String(opt.tonePreset);
    if (opt.customPrompt) args['custom-prompt'] = String(opt.customPrompt);
    if (opt.allowOpenMedia !== undefined) args['open-media'] = String(opt.allowOpenMedia);
  }

  // On-demand single channel run (by --channel <id> OR --telegram-topic <threadId>)
  let channel: ChannelConfig | null = null;
  if (typeof args.channel === 'string') {
    channel = getChannel(args.channel);
  } else if (typeof args['telegram-topic'] === 'string') {
    channel = findChannelByTelegramTopic(Number.parseInt(args['telegram-topic'], 10));
  }
  if (!channel) {
    const all = listChannels();
    const avail = all.map((c) => `<code>@${c.id}</code>`).join(', ') || 'none';
    if (typeof args['telegram-topic'] === 'string') {
      const tid = Number.parseInt(args['telegram-topic'], 10);
      await sendTelegramMessage({
        topicId: Number.isFinite(tid) ? tid : undefined,
        text: `⚠️ Forum Topic <b>#${tid}</b> isn't linked to a channel yet.\n\nSet <code>"telegramTopicId": ${tid}</code> in <b>Studio UI → 📡 Channels</b> (and push to GitHub), OR run:\n<code>/make @nepal-news-pulse Your topic here</code>\n\nAvailable channels: ${avail}`,
      });
    }
    throw new Error(
      `Specify --channel <id> (available: ${all.map((c) => c.id).join(', ') || 'none'}) or --cron / --list`,
    );
  }

  // Parse optional per-run creative overrides (from Telegram Control Card or CLI flags)
  const overrides: ChannelRunOverrides = {};
  if (typeof args['video-type'] === 'string' && (VIDEO_TYPES as readonly string[]).includes(args['video-type'])) {
    overrides.videoType = args['video-type'] as VideoType;
  }
  if (typeof args.format === 'string' && (VIDEO_FORMATS as readonly string[]).includes(args.format)) {
    overrides.videoFormat = args.format as VideoFormat;
  }
  if (typeof args.duration === 'string') {
    const dur = Number.parseInt(args.duration, 10);
    if (Number.isFinite(dur) && dur >= 20 && dur <= 180) overrides.targetDurationSec = dur;
  }
  if (typeof args.fps === 'string') {
    const fps = Number.parseInt(args.fps, 10);
    if (Number.isFinite(fps) && fps >= 15 && fps <= 60) overrides.fps = fps;
  }
  if (typeof args['tts-provider'] === 'string' && args['tts-provider'].trim()) {
    const p = args['tts-provider'].trim().toLowerCase();
    if (['auto', 'chatterbox-turbo', 'local-nepali', 'edge', 'gemini', 'openai', 'elevenlabs', 'local'].includes(p)) {
      overrides.ttsProvider = p as TtsProviderChoice;
    }
  }
  if (typeof args['custom-prompt'] === 'string' && args['custom-prompt'].trim()) {
    overrides.customPrompt = args['custom-prompt'].trim();
  }
  if (typeof args.language === 'string' && (VIDEO_LANGUAGES as readonly string[]).includes(args.language)) {
    overrides.language = args.language as VideoLanguage;
  }
  if (typeof args.style === 'string') {
    if (args.style === 'auto' || (PRESENTATION_STYLES as readonly string[]).includes(args.style)) {
      overrides.presentationStyle = args.style as PresentationStyle | 'auto';
    }
  }
  if (typeof args.voice === 'string' && args.voice.trim()) {
    overrides.ttsVoice = args.voice.trim();
  }
  if (typeof args.tone === 'string' && args.tone in TONE_PRESETS) {
    overrides.tonePreset = args.tone as TonePresetId;
  }
  if (typeof args['open-media'] === 'string') {
    overrides.allowOpenMedia = args['open-media'].toLowerCase() !== 'false' && args['open-media'] !== '0';
  }

  const res = await runAutonomousChannel({
    channel,
    manualTopic: typeof args.topic === 'string' ? args.topic : undefined,
    manualScript: typeof args.script === 'string' ? args.script : undefined,
    manualYouTubeUrl: typeof args.youtube === 'string' ? args.youtube : undefined,
    sourceKind: args['telegram-source'] ? 'telegram' : 'manual',
    forceAutopilot: Boolean(args['force-autopilot']),
    skipPublish: Boolean(args['skip-publish']),
    overrides,
  });
  console.log(`\n✓ Finished @${res.channelId} | jobId=${res.jobId} | status=${res.status} | video=${res.videoPath}`);
}

// Run only when invoked directly via CLI
if (process.argv[1] && path.resolve(process.argv[1]).endsWith('autonomous_runner.ts')) {
  main().catch((err) => {
    console.error('[autonomous_runner] FATAL:', err);
    process.exit(1);
  });
}
