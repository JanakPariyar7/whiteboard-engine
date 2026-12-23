import * as XLSX from 'xlsx';
import {
  CHATTERBOX_TURBO_VOICE_IDS,
  GEMINI_TTS_VOICE_IDS,
  LOCAL_NEPALI_VOICE_IDS,
} from './2_tts_aligner.js';
import {
  PRESENTATION_STYLES,
  TTS_PROVIDERS,
  VIDEO_FORMATS,
  VIDEO_LANGUAGES,
  VIDEO_TYPES,
  type PresentationStyle,
  type TtsProviderChoice,
  type VideoFormat,
  type VideoLanguage,
  type VideoType,
} from './types.js';
import { slugifyTopic } from './utils/slug.js';

export type BatchSourceMode = 'topic' | 'script' | 'youtube';

export interface ParsedBatchRow {
  rowNumber: number;
  sourceMode: BatchSourceMode;
  topic: string;
  userScript?: string;
  preserveScript: boolean;
  youtubeUrl?: string;
  youtubeFocus?: string;
  manualTranscript?: string;
  videoType: VideoType;
  videoFormat: VideoFormat;
  language: VideoLanguage;
  targetDurationSec: number;
  presentationStyle: PresentationStyle | 'auto';
  ttsProvider?: TtsProviderChoice;
  ttsVoice?: string;
  fps: number;
  useBrandKit: boolean;
  useDynamicAssets: boolean;
  enableCursor: boolean;
  keepFrames: boolean;
  planOnly: boolean;
  slug: string;
  displayTitle: string;
  warnings: string[];
  error?: string;
}

export interface BatchParseResult {
  fileName: string;
  sheetName: string;
  totalRows: number;
  validCount: number;
  invalidCount: number;
  rows: ParsedBatchRow[];
}

export const BATCH_TEMPLATE_COLUMNS = [
  'mode',
  'topic',
  'script',
  'preserve_script',
  'youtube_url',
  'youtube_focus',
  'manual_transcript',
  'video_type',
  'format',
  'language',
  'duration_sec',
  'presentation_style',
  'voice',
  'tts_provider',
  'fps',
  'use_brand_kit',
  'use_dynamic_assets',
  'enable_cursor',
  'plan_only',
  'output_slug',
] as const;

const HEADER_ALIASES: Record<string, (typeof BATCH_TEMPLATE_COLUMNS)[number]> = {
  mode: 'mode',
  sourcemode: 'mode',
  type: 'mode',
  inputmode: 'mode',

  topic: 'topic',
  title: 'topic',
  prompt: 'topic',
  subject: 'topic',
  videotitle: 'topic',

  script: 'script',
  userscript: 'script',
  narration: 'script',
  voiceover: 'script',
  text: 'script',

  preservescript: 'preserve_script',
  exactscript: 'preserve_script',
  verbatim: 'preserve_script',

  youtubeurl: 'youtube_url',
  youtube: 'youtube_url',
  yturl: 'youtube_url',
  ytlink: 'youtube_url',
  youtubelink: 'youtube_url',
  videourl: 'youtube_url',
  link: 'youtube_url',
  url: 'youtube_url',

  youtubefocus: 'youtube_focus',
  focus: 'youtube_focus',
  angle: 'youtube_focus',
  ytfocus: 'youtube_focus',

  manualtranscript: 'manual_transcript',
  transcript: 'manual_transcript',

  videotype: 'video_type',
  generationtype: 'video_type',
  rendertype: 'video_type',
  enginetype: 'video_type',
  kind: 'video_type',

  format: 'format',
  videoformat: 'format',
  aspectratio: 'format',
  ratio: 'format',
  size: 'format',

  language: 'language',
  lang: 'language',

  durationsec: 'duration_sec',
  duration: 'duration_sec',
  targetduration: 'duration_sec',
  targetdurationsec: 'duration_sec',
  length: 'duration_sec',
  seconds: 'duration_sec',

  presentationstyle: 'presentation_style',
  style: 'presentation_style',
  visualstyle: 'presentation_style',
  theme: 'presentation_style',

  voice: 'voice',
  ttsvoice: 'voice',
  narrator: 'voice',
  narratorvoice: 'voice',

  ttsprovider: 'tts_provider',
  tts: 'tts_provider',
  audiomodel: 'tts_provider',

  fps: 'fps',
  framerate: 'fps',

  usebrandkit: 'use_brand_kit',
  brandkit: 'use_brand_kit',
  applybrandkit: 'use_brand_kit',

  usedynamicassets: 'use_dynamic_assets',
  dynamicassets: 'use_dynamic_assets',
  svgassets: 'use_dynamic_assets',
  assets: 'use_dynamic_assets',

  enablecursor: 'enable_cursor',
  cursor: 'enable_cursor',
  pencursor: 'enable_cursor',

  planonly: 'plan_only',
  draftonly: 'plan_only',
  storyboardonly: 'plan_only',

  outputslug: 'output_slug',
  slug: 'output_slug',
  folder: 'output_slug',
};

function normalizeHeaderKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function parseBool(val: unknown, defaultValue: boolean): boolean {
  const s = cellToString(val).toLowerCase();
  if (!s) return defaultValue;
  if (['true', 'yes', 'y', '1', 'on', 'exact'].includes(s)) return true;
  if (['false', 'no', 'n', '0', 'off', 'polish'].includes(s)) return false;
  return defaultValue;
}

function looksLikeYouTubeUrl(value: string): boolean {
  return /(?:youtube\.com\/(?:watch|shorts|live|embed)|youtu\.be\/)/i.test(value);
}

function extractYouTubeIdHint(url: string): string {
  const m = /(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([a-zA-Z0-9_-]{6,15})/.exec(url);
  return m ? m[1] : '';
}

function parseVideoType(raw: string, warnings: string[]): VideoType {
  if (!raw) return 'whiteboard';
  const cleaned = raw.trim().toLowerCase().replace(/[\s_]+/g, '-');
  if ((VIDEO_TYPES as readonly string[]).includes(cleaned)) return cleaned as VideoType;
  if (['kinetic', 'info', 'big-text', 'subtitle', 'subtitles', 'typography', 'motion'].some((k) => cleaned.includes(k))) {
    return 'kinetic-info';
  }
  if (['whiteboard', 'sketch', 'excalidraw', 'draw'].some((k) => cleaned.includes(k))) {
    return 'whiteboard';
  }
  warnings.push(`Unknown video_type "${raw}" -> defaulted to whiteboard`);
  return 'whiteboard';
}

function parseVideoFormat(raw: string, warnings: string[]): VideoFormat {
  if (!raw) return '16:9';
  const cleaned = raw.trim().toLowerCase();
  if ((VIDEO_FORMATS as readonly string[]).includes(cleaned)) {
    return cleaned as VideoFormat;
  }
  if (['shorts', 'reels', 'tiktok', 'vertical', 'portrait'].includes(cleaned)) return '9:16';
  if (['landscape', 'youtube', 'wide', 'widescreen'].includes(cleaned)) return '16:9';
  if (['square', 'feed'].includes(cleaned)) return '1:1';
  if (['instagram', 'linkedin'].includes(cleaned)) return '4:5';
  warnings.push(`Unknown format "${raw}" -> defaulted to 16:9`);
  return '16:9';
}

function parseLanguage(raw: string, warnings: string[]): VideoLanguage {
  if (!raw) return 'en';
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'en' || cleaned.startsWith('eng')) return 'en';
  if (cleaned === 'ne' || cleaned.startsWith('nep') || cleaned.includes('नेपाली')) return 'ne';
  warnings.push(`Unknown language "${raw}" -> defaulted to en`);
  return 'en';
}

function parsePresentationStyle(raw: string, warnings: string[]): PresentationStyle | 'auto' {
  if (!raw) return 'auto';
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, '-');
  if (cleaned === 'auto' || cleaned === 'unique') return 'auto';
  if ((PRESENTATION_STYLES as readonly string[]).includes(cleaned)) {
    return cleaned as PresentationStyle;
  }
  // Friendly partial matching
  const match = PRESENTATION_STYLES.find((s) => s.includes(cleaned) || cleaned.includes(s.split('-')[0]));
  if (match) return match;
  warnings.push(`Unknown style "${raw}" -> defaulted to auto`);
  return 'auto';
}

function parseTtsProvider(raw: string): TtsProviderChoice | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().toLowerCase();
  if ((TTS_PROVIDERS as readonly string[]).includes(cleaned)) {
    return cleaned as TtsProviderChoice;
  }
  return undefined;
}

function parseDurationSec(raw: string, warnings: string[]): number {
  if (!raw) return 90;
  // Support "60", "60s", "1.5m", "2 min"
  const lower = raw.trim().toLowerCase();
  let sec = Number.NaN;
  if (lower.endsWith('m') || lower.includes('min')) {
    const mins = Number.parseFloat(lower);
    if (Number.isFinite(mins)) sec = Math.round(mins * 60);
  } else {
    sec = Number.parseInt(lower.replace(/[^\d.]/g, ''), 10);
  }
  if (!Number.isFinite(sec) || sec <= 0) {
    warnings.push(`Invalid duration "${raw}" -> defaulted to 90s`);
    return 90;
  }
  return Math.max(20, Math.min(240, sec));
}

function parseFps(raw: string): number {
  if (!raw) return 30;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return 30;
  return Math.max(10, Math.min(60, n));
}

/**
 * Parses an uploaded Excel (.xlsx, .xls) or .csv buffer into normalized,
 * validated batch video rows supporting Topic-only, Script-only, YouTube-only,
 * or mixed rows in the same spreadsheet.
 */
export function parseBatchSpreadsheet(
  buffer: Buffer,
  fileName: string,
): BatchParseResult {
  const workbook = /\.csv$/i.test(fileName)
    ? XLSX.read(buffer.toString('utf8').replace(/^\uFEFF/, ''), { type: 'string' })
    : XLSX.read(buffer, { type: 'buffer' });
  const sheetName =
    workbook.SheetNames.find((n) => n.toLowerCase() === 'videos') ||
    workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('Spreadsheet has no sheets.');
  }

  const sheet = workbook.Sheets[sheetName];
  const rawObjects = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: false,
  });

  if (rawObjects.length === 0) {
    throw new Error(`Sheet "${sheetName}" contains no data rows.`);
  }

  const usedSlugs = new Set<string>();
  const rows: ParsedBatchRow[] = [];

  for (let i = 0; i < rawObjects.length; i += 1) {
    const rawRow = rawObjects[i];
    const rowNumber = i + 2; // 1-based header + data row offset

    // Map flexible headers onto canonical field names
    const mapped: Partial<Record<(typeof BATCH_TEMPLATE_COLUMNS)[number], string>> = {};
    for (const [k, v] of Object.entries(rawRow)) {
      const canonical = HEADER_ALIASES[normalizeHeaderKey(k)];
      if (canonical && !mapped[canonical]) {
        const str = cellToString(v);
        if (str) mapped[canonical] = str;
      }
    }

    // Skip completely blank trailing rows
    if (Object.values(mapped).every((v) => !v)) {
      continue;
    }

    const warnings: string[] = [];
    let topic = mapped.topic || '';
    const userScript = mapped.script || undefined;
    let youtubeUrl = mapped.youtube_url || undefined;
    const rawMode = (mapped.mode || '').toLowerCase();

    // Helpful smart guard: if user pasted a YouTube URL into the `topic` column alone
    if (!youtubeUrl && looksLikeYouTubeUrl(topic)) {
      youtubeUrl = topic;
      topic = '';
    }

    let sourceMode: BatchSourceMode;
    if (rawMode === 'youtube' || rawMode === 'yt') {
      sourceMode = 'youtube';
    } else if (rawMode === 'script') {
      sourceMode = 'script';
    } else if (rawMode === 'topic') {
      sourceMode = 'topic';
    } else if (youtubeUrl) {
      sourceMode = 'youtube';
    } else if (userScript) {
      sourceMode = 'script';
    } else {
      sourceMode = 'topic';
    }

    let error: string | undefined;
    if (sourceMode === 'youtube' && !youtubeUrl) {
      error = 'Mode is "youtube" but youtube_url is empty.';
    } else if (sourceMode === 'script' && !userScript) {
      error = 'Mode is "script" but script column is empty.';
    } else if (sourceMode === 'topic' && !topic) {
      error = 'Row needs at least one of: topic, script, or youtube_url.';
    }

    const videoType = parseVideoType(mapped.video_type || '', warnings);
    const videoFormat = parseVideoFormat(mapped.format || '', warnings);
    const language = parseLanguage(mapped.language || '', warnings);
    const targetDurationSec = parseDurationSec(mapped.duration_sec || '', warnings);
    const presentationStyle = parsePresentationStyle(mapped.presentation_style || '', warnings);
    const ttsVoice = mapped.voice || undefined;
    const isTurboVoice =
      Boolean(ttsVoice) &&
      (ttsVoice!.toLowerCase().startsWith('chatterbox-turbo:') ||
        ttsVoice!.toLowerCase().startsWith('turbo:') ||
        CHATTERBOX_TURBO_VOICE_IDS.has(ttsVoice!));
    const isLocalNepaliVoice =
      Boolean(ttsVoice) &&
      (ttsVoice!.toLowerCase().startsWith('local-ne:') || LOCAL_NEPALI_VOICE_IDS.has(ttsVoice!));
    const isGeminiVoice =
      Boolean(ttsVoice) &&
      (ttsVoice!.toLowerCase().startsWith('gemini:') || GEMINI_TTS_VOICE_IDS.has(ttsVoice!));
    const ttsProvider =
      parseTtsProvider(mapped.tts_provider || '') ??
      (isTurboVoice
        ? 'chatterbox-turbo'
        : isLocalNepaliVoice
          ? 'local-nepali'
          : isGeminiVoice
            ? 'gemini'
            : ttsVoice
              ? 'edge'
              : undefined);
    const fps = parseFps(mapped.fps || '');
    const preserveScript = parseBool(mapped.preserve_script, true);
    const useBrandKit = parseBool(mapped.use_brand_kit, true);
    const useDynamicAssets = parseBool(mapped.use_dynamic_assets, true);
    const enableCursor = parseBool(mapped.enable_cursor, true);
    const planOnly = parseBool(mapped.plan_only, false);

    // Derive clean display title & unique folder slug
    let displayTitle = topic;
    if (!displayTitle && sourceMode === 'script' && userScript) {
      displayTitle = userScript.split(/[.!?।\n]/)[0].trim().slice(0, 64) || `Script Video ${rowNumber}`;
    } else if (!displayTitle && sourceMode === 'youtube' && youtubeUrl) {
      const ytId = extractYouTubeIdHint(youtubeUrl);
      displayTitle = ytId ? `YouTube Breakdown (${ytId})` : `YouTube Video ${rowNumber}`;
    }
    if (!displayTitle) {
      displayTitle = `Batch Video Row ${rowNumber}`;
    }

    const baseSlug = mapped.output_slug
      ? slugifyTopic(mapped.output_slug)
      : sourceMode === 'youtube' && !topic && youtubeUrl
        ? slugifyTopic(`yt-${extractYouTubeIdHint(youtubeUrl) || `row-${rowNumber}`}`)
        : slugifyTopic(displayTitle);

    let slug = baseSlug;
    let dupCounter = 2;
    while (usedSlugs.has(slug)) {
      slug = `${baseSlug}-${dupCounter++}`;
    }
    usedSlugs.add(slug);

    rows.push({
      rowNumber,
      sourceMode,
      topic: topic || (sourceMode === 'script' ? displayTitle : ''),
      userScript,
      preserveScript,
      youtubeUrl,
      youtubeFocus: mapped.youtube_focus || undefined,
      manualTranscript: mapped.manual_transcript || undefined,
      videoType,
      videoFormat,
      language,
      targetDurationSec,
      presentationStyle,
      ttsProvider,
      ttsVoice,
      fps,
      useBrandKit,
      useDynamicAssets,
      enableCursor,
      keepFrames: false,
      planOnly,
      slug,
      displayTitle,
      warnings,
      error,
    });
  }

  if (rows.length === 0) {
    throw new Error(`No non-empty rows found in "${sheetName}".`);
  }

  const validCount = rows.filter((r) => !r.error).length;
  return {
    fileName,
    sheetName,
    totalRows: rows.length,
    validCount,
    invalidCount: rows.length - validCount,
    rows,
  };
}

/**
 * Generates a ready-to-fill multi-sheet Excel template (.xlsx) containing:
 *  - Sheet 1 ("Videos"): All quality columns + 3 clear examples (Topic, Script, YouTube)
 *  - Sheet 2 ("Column_Guide"): Allowed values & tips for every column
 */
export function buildBatchExcelTemplateBuffer(): Buffer {
  const wb = XLSX.utils.book_new();

  const sampleRows = [
    {
      mode: 'topic',
      topic: 'How Solar Microgrids Power Himalayan Villages',
      script: '',
      preserve_script: 'true',
      youtube_url: '',
      youtube_focus: '',
      manual_transcript: '',
      video_type: 'whiteboard',
      format: '16:9',
      language: 'en',
      duration_sec: 90,
      presentation_style: 'auto',
      voice: 'en-US-AndrewNeural',
      tts_provider: 'auto',
      fps: 30,
      use_brand_kit: 'true',
      use_dynamic_assets: 'true',
      enable_cursor: 'true',
      plan_only: 'false',
      output_slug: '',
    },
    {
      mode: 'script',
      topic: 'नेपाली चिया बनाउने सही तरिका',
      script:
        'बिहानको ताजा सुरुवात एक कप तातो मसला चियाबाट हुन्छ। पहिले सफा पानीमा अदुवा, सुकमेल र ल्वाङ हालेर राम्रोसँग उमाल्नुहोस्। त्यसपछि चियापत्ती र चिनी मिसाएर बाक्लो दूध थप्नुहोस् र सानो आँचमा तीन मिनेट पकाउनुहोस्। अब छान्नुहोस् र सुगन्धित नेपाली चियाको आनन्द लिनुहोस्।',
      preserve_script: 'true',
      youtube_url: '',
      youtube_focus: '',
      manual_transcript: '',
      video_type: 'kinetic-info',
      format: '9:16',
      language: 'ne',
      duration_sec: 45,
      presentation_style: 'chalkboard-lecture',
      voice: 'piper-kala',
      tts_provider: 'local-nepali',
      fps: 30,
      use_brand_kit: 'true',
      use_dynamic_assets: 'true',
      enable_cursor: 'true',
      plan_only: 'false',
      output_slug: '',
    },
    {
      mode: 'youtube',
      topic: '',
      script: '',
      preserve_script: 'true',
      youtube_url: 'https://www.youtube.com/watch?v=aircAruvnKk',
      youtube_focus: 'Explain the core intuition in 5 clear steps for beginners',
      manual_transcript: '',
      video_type: 'kinetic-info',
      format: '9:16',
      language: 'en',
      duration_sec: 60,
      presentation_style: 'auto',
      voice: 'en-US-AriaNeural',
      tts_provider: 'auto',
      fps: 30,
      use_brand_kit: 'true',
      use_dynamic_assets: 'true',
      enable_cursor: 'true',
      plan_only: 'false',
      output_slug: '',
    },
  ];

  const videosSheet = XLSX.utils.json_to_sheet(sampleRows, {
    header: [...BATCH_TEMPLATE_COLUMNS],
  });
  videosSheet['!cols'] = [
    { wch: 10 }, // mode
    { wch: 36 }, // topic
    { wch: 48 }, // script
    { wch: 15 }, // preserve_script
    { wch: 38 }, // youtube_url
    { wch: 36 }, // youtube_focus
    { wch: 24 }, // manual_transcript
    { wch: 15 }, // video_type
    { wch: 10 }, // format
    { wch: 10 }, // language
    { wch: 13 }, // duration_sec
    { wch: 22 }, // presentation_style
    { wch: 22 }, // voice
    { wch: 13 }, // tts_provider
    { wch: 8 },  // fps
    { wch: 14 }, // use_brand_kit
    { wch: 18 }, // use_dynamic_assets
    { wch: 14 }, // enable_cursor
    { wch: 11 }, // plan_only
    { wch: 22 }, // output_slug
  ];
  XLSX.utils.book_append_sheet(wb, videosSheet, 'Videos');

  const guideRows = [
    {
      Column: 'mode',
      Required: 'Optional (Auto-detected)',
      Default: 'auto',
      Allowed_Values_And_Notes:
        'topic | script | youtube. Leave blank and the engine auto-detects from whichever of topic, script, or youtube_url you filled!',
    },
    {
      Column: 'topic',
      Required: 'Required for topic mode',
      Default: '',
      Allowed_Values_And_Notes:
        'Topic prompt for AI script generation, OR optional custom title when using script or youtube mode. Minimal Excel works with ONLY this column!',
    },
    {
      Column: 'script',
      Required: 'Required for script mode',
      Default: '',
      Allowed_Values_And_Notes:
        'Paste your own complete narration script. Minimal Excel works with ONLY this column!',
    },
    {
      Column: 'preserve_script',
      Required: 'Optional',
      Default: 'true',
      Allowed_Values_And_Notes: 'true = keep your exact wording verbatim | false = allow light spoken-flow polish.',
    },
    {
      Column: 'youtube_url',
      Required: 'Required for youtube mode',
      Default: '',
      Allowed_Values_And_Notes:
        'Full YouTube video or Shorts URL to summarize & animate. Minimal Excel works with ONLY this column!',
    },
    {
      Column: 'youtube_focus',
      Required: 'Optional',
      Default: '',
      Allowed_Values_And_Notes: 'Specific angle or takeaways to emphasize when breaking down a YouTube video.',
    },
    {
      Column: 'manual_transcript',
      Required: 'Optional',
      Default: '',
      Allowed_Values_And_Notes: 'Optional pasted transcript fallback if a YouTube video has captions disabled.',
    },
    {
      Column: 'video_type',
      Required: 'Optional',
      Default: 'whiteboard',
      Allowed_Values_And_Notes:
        'whiteboard (Excalidraw/Excalimate hand-drawn sketch) | kinetic-info (Big-Text Information + Highlighted Word-by-Word Subtitles + Free GitHub Icons).',
    },
    {
      Column: 'format',
      Required: 'Optional',
      Default: '16:9',
      Allowed_Values_And_Notes: '16:9 (YouTube) | 9:16 (Shorts/Reels/TikTok) | 1:1 (Square) | 4:5 (Portrait) | 4:3 (Classic).',
    },
    {
      Column: 'language',
      Required: 'Optional',
      Default: 'en',
      Allowed_Values_And_Notes: 'en (English) | ne (Nepali / नेपाली with Devanagari Neural TTS & Noto Sans Devanagari).',
    },
    {
      Column: 'duration_sec',
      Required: 'Optional',
      Default: '90',
      Allowed_Values_And_Notes: 'Target video duration in seconds (20–240, e.g., 30, 60, 90, 120, 180). Controls beat density.',
    },
    {
      Column: 'presentation_style',
      Required: 'Optional',
      Default: 'auto',
      Allowed_Values_And_Notes:
        'auto (unique per video!) | editorial-sketch | comic-storyboard | infographic-magazine | blueprint-architect | chalkboard-lecture | mindmap-organic.',
    },
    {
      Column: 'voice',
      Required: 'Optional',
      Default: 'auto',
      Allowed_Values_And_Notes:
        'Edge Neural voices: en-US-AndrewNeural, en-US-AriaNeural, en-GB-SoniaNeural, ne-NP-SagarNeural, ne-NP-HemkalaNeural (or OpenAI voices: onyx, nova).',
    },
    {
      Column: 'tts_provider',
      Required: 'Optional',
      Default: 'auto',
      Allowed_Values_And_Notes: 'auto | edge | openai | elevenlabs | local.',
    },
    {
      Column: 'fps',
      Required: 'Optional',
      Default: '30',
      Allowed_Values_And_Notes: '15 (fast) | 24 (cinema) | 30 (standard) | 60 (smooth).',
    },
    {
      Column: 'use_brand_kit',
      Required: 'Optional',
      Default: 'true',
      Allowed_Values_And_Notes: 'true = apply your saved Brand Kit palette, logo & promo assets | false = default theme.',
    },
    {
      Column: 'use_dynamic_assets',
      Required: 'Optional',
      Default: 'true',
      Allowed_Values_And_Notes: 'true = auto-draw & reuse bespoke hand-drawn SVGs & 3-frame animated stickers from script.',
    },
    {
      Column: 'enable_cursor',
      Required: 'Optional',
      Default: 'true',
      Allowed_Values_And_Notes: 'true = show simulated pen & grab-hand cursor overlay | false = clean canvas only.',
    },
    {
      Column: 'plan_only',
      Required: 'Optional',
      Default: 'false',
      Allowed_Values_And_Notes: 'false = full MP4 render | true = fast storyboard draft only (review before rendering!).',
    },
    {
      Column: 'output_slug',
      Required: 'Optional',
      Default: 'auto',
      Allowed_Values_And_Notes: 'Optional custom output folder name under output/<slug>/.',
    },
  ];
  const guideSheet = XLSX.utils.json_to_sheet(guideRows);
  guideSheet['!cols'] = [{ wch: 20 }, { wch: 24 }, { wch: 12 }, { wch: 92 }];
  XLSX.utils.book_append_sheet(wb, guideSheet, 'Column_Guide');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
