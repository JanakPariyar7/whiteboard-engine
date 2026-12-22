import 'dotenv/config';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fetchYouTubeContext } from './0_youtube_ingestor.js';
import { planStoryboard } from './1_script_planner.js';
import { alignVoiceover } from './2_tts_aligner.js';
import { buildExcalimateProject } from './3_scene_builder.js';
import { renderProjectFrames } from './4_headless_renderer.js';
import { renderKineticInfoFrames } from './4b_kinetic_renderer.js';
import { muxVideoAndAudio } from './5_video_muxer.js';
import { isCustomBrandKitActive, resolveBrandKitForRun } from './brand_kit.js';
import {
  VIDEO_FORMATS,
  VIDEO_LANGUAGES,
  VIDEO_TYPES,
  type PipelineOptions,
  type TtsProviderChoice,
  type VideoFormat,
  type VideoLanguage,
  type VideoType,
} from './types.js';
import { resolveMediaBinaries } from './utils/binaries.js';
import { slugifyTopic } from './utils/slug.js';

interface CliRunOptions extends PipelineOptions {
  userScript?: string;
  preserveScript: boolean;
  youtubeUrl?: string;
  youtubeFocus?: string;
  useBrandKit: boolean;
  useDynamicAssets: boolean;
}

function printUsage(): void {
  console.log(`
whiteboard-engine — Automated Excalidraw/Excalimate Whiteboard Explainer Video Generator

Usage:
  npx tsx src/cli.ts "<topic>" [options]
  npx tsx src/cli.ts --script-file script.txt "<optional title>" [options]
  npx tsx src/cli.ts --youtube "<youtube-url>" [--focus "<angle>"] [options]
  npm run generate -- "<topic>" [options]

Options:
  --script <text>      Supply your own finished narration script (preserved verbatim)
  --script-file <path> Read your finished narration script from a text/markdown file
  --polish-script      Allow light spoken-flow polish on supplied script (default: exact)
  --youtube <url>      Summarize & animate a YouTube video breakdown
  --focus <text>       Optional angle/focus when breaking down a YouTube video
  --type <engine>      Video generation type: whiteboard | kinetic-info (default: whiteboard)
  --format <ratio>     Video format: 16:9 | 9:16 | 1:1 | 4:5 | 4:3 (default: 16:9)
  --lang <code >       Language: en (English) | ne (Nepali) (default: en)
  --duration <sec>     Target video length in seconds, e.g. 30, 60, 90, 120, 180 (default: 90)
  --no-brand-kit       Ignore saved Brand Kit theme, logo, and assets
  --no-dynamic-assets  Skip dynamic SVG/animated asset synthesis sub-engine
  --fps <number>       Output frame rate (default: 30)
  --tts <provider>     Audio model: auto | chatterbox-turbo | local-nepali | gemini | edge | openai | elevenlabs | local (default: auto)
  --voice <name>       Voice ID (e.g., turbo-male, turbo-female, piper-kala, en-US-AndrewNeural)
  --no-cursor          Disable simulated whiteboard pen & grab-hand cursor overlay
  --keep-frames        Keep intermediate PNG frames in output/<slug>/frames/
  --out <dir>          Root output directory (default: ./output)
  -h, --help           Show this help message
`);
}

function parseCliArgs(argv: readonly string[]): CliRunOptions | null {
  let fps = 30;
  let enableCursor = true;
  let keepFrames = false;
  let useBrandKit = true;
  let useDynamicAssets = true;
  let preserveScript = true;
  let outputRoot = path.resolve(process.cwd(), 'output');
  let ttsProvider: TtsProviderChoice | undefined;
  let ttsVoice: string | undefined;
  let userScript: string | undefined;
  let youtubeUrl: string | undefined;
  let youtubeFocus: string | undefined;
  let videoType: VideoType = 'whiteboard';
  let videoFormat: VideoFormat = '16:9';
  let language: VideoLanguage = 'en';
  let targetDurationSec = 90;
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      return null;
    }
    if (arg === '--no-cursor') {
      enableCursor = false;
      continue;
    }
    if (arg === '--cursor') {
      enableCursor = true;
      continue;
    }
    if (arg === '--keep-frames') {
      keepFrames = true;
      continue;
    }
    if (arg === '--no-brand-kit') {
      useBrandKit = false;
      continue;
    }
    if (arg === '--no-dynamic-assets') {
      useDynamicAssets = false;
      continue;
    }
    if (arg === '--polish-script') {
      preserveScript = false;
      continue;
    }
    if (arg === '--script') {
      const next = argv[++i];
      if (!next) throw new Error('Missing text for --script');
      userScript = next;
      continue;
    }
    if (arg === '--script-file') {
      const next = argv[++i];
      if (!next) throw new Error('Missing file path for --script-file');
      userScript = readFileSync(path.resolve(process.cwd(), next), 'utf8').trim();
      continue;
    }
    if (arg === '--youtube' || arg === '--yt') {
      const next = argv[++i];
      if (!next) throw new Error('Missing URL for --youtube');
      youtubeUrl = next;
      continue;
    }
    if (arg === '--focus') {
      const next = argv[++i];
      if (!next) throw new Error('Missing value for --focus');
      youtubeFocus = next;
      continue;
    }
    if (arg === '--format') {
      const next = argv[++i];
      if (!next || !(VIDEO_FORMATS as readonly string[]).includes(next)) {
        throw new Error(`Invalid --format "${next}". Use: ${VIDEO_FORMATS.join(', ')}`);
      }
      videoFormat = next as VideoFormat;
      continue;
    }
    if (arg === '--type' || arg === '--video-type') {
      const next = argv[++i]?.toLowerCase();
      if (!next || !(VIDEO_TYPES as readonly string[]).includes(next)) {
        throw new Error(`Invalid --type "${next}". Use: ${VIDEO_TYPES.join(', ')}`);
      }
      videoType = next as VideoType;
      continue;
    }
    if (arg === '--lang' || arg === '--language') {
      const next = argv[++i]?.toLowerCase();
      if (!next || !(VIDEO_LANGUAGES as readonly string[]).includes(next)) {
        throw new Error(`Invalid --lang "${next}". Use: en or ne`);
      }
      language = next as VideoLanguage;
      continue;
    }
    if (arg === '--duration' || arg === '--time') {
      const next = argv[++i];
      const parsed = Number.parseInt(next ?? '', 10);
      if (!Number.isFinite(parsed) || parsed < 20 || parsed > 240) {
        throw new Error(`Invalid --duration "${next}". Expected seconds between 20 and 240.`);
      }
      targetDurationSec = parsed;
      continue;
    }
    if (arg === '--fps') {
      const next = argv[++i];
      const parsed = Number.parseInt(next ?? '', 10);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 120) {
        throw new Error(`Invalid --fps value "${next}". Expected an integer between 1 and 120.`);
      }
      fps = parsed;
      continue;
    }
    if (arg === '--tts') {
      const next = argv[++i]?.toLowerCase();
      if (!next || !['auto', 'chatterbox-turbo', 'local-nepali', 'gemini', 'edge', 'openai', 'elevenlabs', 'local'].includes(next)) {
        throw new Error(`Invalid --tts value "${next}". Use: auto, chatterbox-turbo, local-nepali, gemini, edge, openai, elevenlabs, or local.`);
      }
      ttsProvider = next as TtsProviderChoice;
      continue;
    }
    if (arg === '--voice') {
      const next = argv[++i];
      if (!next) throw new Error('Missing value for --voice');
      ttsVoice = next;
      continue;
    }
    if (arg === '--out') {
      const next = argv[++i];
      if (!next) {
        throw new Error('Missing value for --out');
      }
      outputRoot = path.resolve(process.cwd(), next);
      continue;
    }
    if (arg.startsWith('-')) {
      throw new Error(`Unknown flag "${arg}"`);
    }
    positional.push(arg);
  }

  const topic = positional.join(' ').trim();
  if (!topic && !youtubeUrl && !userScript) {
    throw new Error(
      'Please provide a topic string, --script-file <path>, or --youtube <url>.',
    );
  }

  return {
    topic,
    userScript,
    preserveScript,
    youtubeUrl,
    youtubeFocus,
    useBrandKit,
    useDynamicAssets,
    outputRoot,
    fps,
    enableCursor,
    keepFrames,
    ttsProvider,
    ttsVoice,
    videoType,
    videoFormat,
    language,
    targetDurationSec,
  };
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  if (!options) {
    printUsage();
    return;
  }

  const startedAt = Date.now();
  const binaries = resolveMediaBinaries();

  const resolvedBrand = options.useBrandKit ? resolveBrandKitForRun(options.outputRoot) : undefined;
  const brandKit = resolvedBrand && isCustomBrandKitActive(resolvedBrand) ? resolvedBrand : undefined;

  let youtubeContext = undefined;
  let effectiveTopic = options.topic;
  if (options.userScript) {
    effectiveTopic =
      options.topic || options.userScript.split(/[.!?\n]/)[0].trim().slice(0, 64) || 'Custom Script Video';
  } else if (options.youtubeUrl) {
    console.log(`[CLI] Fetching YouTube video context: ${options.youtubeUrl}`);
    youtubeContext = await fetchYouTubeContext(options.youtubeUrl);
    effectiveTopic = options.topic || `Breakdown: ${youtubeContext.title}`;
  }

  const slug = slugifyTopic(youtubeContext ? `yt-${youtubeContext.title}` : effectiveTopic);
  const outputDir = path.join(options.outputRoot, slug);

  console.log('============================================================');
  console.log(`whiteboard-engine`);
  console.log(
    `Mode:        ${options.userScript ? `User Script (${options.preserveScript ? 'exact' : 'light polish'})` : youtubeContext ? `YouTube Breakdown (${youtubeContext.videoId})` : 'Topic Prompt'}`,
  );
  console.log(`Topic:       ${effectiveTopic}`);
  console.log(`Brand Kit:   ${brandKit ? `${brandKit.theme.presetId}${brandKit.logo ? ' + logo' : ''}${brandKit.activeAssets.length ? ` + ${brandKit.activeAssets.length} assets` : ''}` : 'default'}`);
  console.log(`Output Dir:  ${outputDir}`);
  console.log(
    `Settings:    ${options.videoFormat} | lang=${options.language} | target=${options.targetDurationSec}s | ${options.fps} fps | cursor=${options.enableCursor ? 'on' : 'off'}`,
  );
  console.log(`FFmpeg:      ${binaries.ffmpeg}`);
  console.log('============================================================');

  // Module 1: Storyboard & Spatial Layout Planner
  const storyboard = await planStoryboard(effectiveTopic, outputDir, {
    userScript: options.userScript,
    preserveScript: options.preserveScript,
    youtubeContext,
    youtubeFocus: options.youtubeFocus,
    brandKit,
    videoType: options.videoType,
    videoFormat: options.videoFormat,
    language: options.language,
    targetDurationSec: options.targetDurationSec,
    useDynamicAssets: options.useDynamicAssets,
  });

  // Module 2: TTS Voiceover & Exact Timestamp Aligner
  const timedStoryboard = await alignVoiceover(storyboard, outputDir, {
    ttsProvider: options.ttsProvider,
    ttsVoice: options.ttsVoice,
    language: options.language,
  });

  // Module 3 & 4: Branch by videoType (Whiteboard Excalimate vs Kinetic Big-Text Info + GitHub Icons)
  let renderResult;
  if (timedStoryboard.videoType === 'kinetic-info') {
    renderResult = await renderKineticInfoFrames(timedStoryboard, outputDir, {
      fps: options.fps,
      videoFormat: options.videoFormat,
    });
  } else {
    const project = buildExcalimateProject(timedStoryboard, outputDir, {
      fps: options.fps,
      enableCursor: options.enableCursor,
    });
    renderResult = await renderProjectFrames(project, outputDir, options.fps, {
      videoFormat: options.videoFormat,
    });
  }

  // Module 5: FFmpeg Audio/Video Muxer
  const voiceoverPath = path.join(outputDir, 'voiceover.mp3');
  const muxResult = await muxVideoAndAudio(renderResult.framesDir, voiceoverPath, outputDir, {
    fps: options.fps,
    keepFrames: options.keepFrames,
  });

  const totalSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log('============================================================');
  console.log(`Pipeline complete in ${totalSec}s!`);
  console.log(`  Storyboard: ${path.join(outputDir, 'storyboard.json')}`);
  console.log(`  Voiceover:  ${voiceoverPath}`);
  console.log(`  Project:    ${path.join(outputDir, 'project.excalimate.json')}`);
  console.log(`  Video:      ${muxResult.videoPath} (${muxResult.durationSeconds.toFixed(2)}s)`);
  console.log('============================================================');
}

main().catch((err) => {
  console.error('\n[whiteboard-engine] Fatal error:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
