import { z } from 'zod';

export const ALLOWED_STROKE_COLORS = [
  '#1e1e1e', // primary ink
  '#e03131', // warnings / heat / crimson
  '#2f9e44', // success / fresh / emerald
  '#1971c2', // highlights / cobalt blue
  '#f08c00', // warm amber / gold / emphasis
  '#7048e8', // creative / violet accent
] as const;

export const ALLOWED_FILL_COLORS = [
  'transparent',
  '#ffffff',
  '#f8f9fa',
  '#e7f5ff',
  '#fff5f5',
  '#ebfbee',
  '#fff9db',
  '#f3f0ff',
  '#ffe8cc',
  '#ffe3e3',
  '#d3f9d8',
  '#d0ebff',
] as const;

export const LAYOUT_MODES = [
  'journey',
  'hub-spoke',
  'cycle-loop',
  'timeline',
  'arc',
  'bento-mosaic',
  'vertical-cascade',
  'diagonal-climb',
] as const;
export type LayoutMode = (typeof LAYOUT_MODES)[number];

export const PRESENTATION_STYLES = [
  'editorial-sketch',
  'comic-storyboard',
  'infographic-magazine',
  'blueprint-architect',
  'chalkboard-lecture',
  'mindmap-organic',
] as const;
export type PresentationStyle = (typeof PRESENTATION_STYLES)[number];

export const NODE_SIZES = ['compact', 'medium', 'large', 'wide'] as const;
export type NodeSize = (typeof NODE_SIZES)[number];

export const VISUAL_STYLES = [
  'illustrated',
  'hero',
  'card',
  'chips',
  'decision',
  'warning',
  'callout',
] as const;
export type VisualStyle = (typeof VISUAL_STYLES)[number];

export const ANIM_EFFECTS = ['draw', 'fade', 'pop', 'slideUp'] as const;
export type AnimEffect = (typeof ANIM_EFFECTS)[number];

export const ASSET_MOTION_PRESETS = ['none', 'float', 'pulse', 'wiggle', 'bounce', 'spin'] as const;
export type AssetMotionPreset = (typeof ASSET_MOTION_PRESETS)[number];

export const VISUAL_SOURCES = [
  'github-icon',
  'github-duotone',
  'github-brand',
  'github-illustration',
  'github-undraw',
  'open-image',
  'open-video',
  'echarts-graph',
  'custom-svg',
] as const;
export type VisualSource = (typeof VISUAL_SOURCES)[number];

export const CHART_TYPES = [
  'bar',
  'horizontal-bar',
  'line',
  'area',
  'donut',
  'radar',
  'gauge',
  'funnel',
  'rough-bar',
] as const;
export type ChartType = (typeof CHART_TYPES)[number];

export const ChartDataItemSchema = z.object({
  label: z.string().min(1),
  value: z.preprocess((val) => {
    if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
    if (typeof val === 'string') {
      const ascii = val.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
      const match = /-?\d+(?:,\d+)*(?:\.\d+)?/.exec(ascii);
      return match ? Number.parseFloat(match[0].replace(/,/g, '')) : 0;
    }
    return 0;
  }, z.number().finite()),
  color: z.string().optional(),
});
export type ChartDataItem = z.infer<typeof ChartDataItemSchema>;

export const ChartSpecSchema = z.object({
  chartType: z.enum(CHART_TYPES).default('bar'),
  title: z.string().optional(),
  unit: z.string().optional(),
  handDrawn: z.boolean().optional(),
  items: z.array(ChartDataItemSchema).min(1).max(10),
});
export type ChartSpec = z.infer<typeof ChartSpecSchema>;

export const OpenMediaAssetSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['image', 'video', 'undraw']),
  provider: z.enum(['openverse', 'wikimedia', 'pexels', 'pixabay', 'github-undraw']),
  title: z.string().default(''),
  query: z.string().optional(),
  sourceUrl: z.string().min(1),
  previewUrl: z.string().optional(),
  localPath: z.string().optional(),
  framesDir: z.string().optional(),
  frameCount: z.number().int().nonnegative().optional(),
  fps: z.number().positive().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  attribution: z.string().optional(),
  license: z.string().optional(),
});
export type OpenMediaAsset = z.infer<typeof OpenMediaAssetSchema>;

export const VISUAL_ANIMATIONS = [
  'stroke-draw',
  'shake-pop',
  'zoom-reveal',
  'rise-bounce',
  'split-slam',
  'counter-surge',
  'flipbook-loop',
  'orbit-float',
] as const;
export type VisualAnimation = (typeof VISUAL_ANIMATIONS)[number];

export const VisualDirectiveSchema = z.object({
  source: z.enum(VISUAL_SOURCES).default('github-icon'),
  slug: z.string().min(1),
  secondarySource: z.enum(VISUAL_SOURCES).optional(),
  secondarySlug: z.string().optional(),
  animation: z.enum(VISUAL_ANIMATIONS).default('stroke-draw'),
  emotionalTrigger: z
    .enum(['curiosity', 'shock', 'clarity', 'contrast', 'proof', 'urgency', 'triumph'])
    .default('clarity'),
  viralTag: z.string().optional(),
  reason: z.string().optional(),
  /** Search phrase for open-image / open-video / github-undraw fetching */
  mediaQuery: z.string().optional(),
  /** Resolved & locally cached free open-source image / short video / unDraw asset */
  mediaAsset: OpenMediaAssetSchema.optional(),
  /** Structured Apache ECharts / Rough.js visualization spec when source === 'echarts-graph' */
  chartSpec: ChartSpecSchema.optional(),
});
export type VisualDirective = z.infer<typeof VisualDirectiveSchema>;

export const ViralTakeawaySchema = z.object({
  claim: z.string().min(1),
  punchWords: z.string().default(''),
  emotionalTrigger: z
    .enum(['curiosity', 'shock', 'clarity', 'contrast', 'proof', 'urgency', 'triumph'])
    .default('clarity'),
  visualMetaphor: z.string().default(''),
});
export type ViralTakeaway = z.infer<typeof ViralTakeawaySchema>;

export const ViralContentBriefSchema = z.object({
  coreThesis: z.string().min(1),
  hookFormula: z
    .enum(['pattern-interrupt', 'curiosity-gap', 'myth-buster', 'high-stakes-stat', 'relatable-pain'])
    .default('curiosity-gap'),
  openingHook: z.string().min(1),
  majorTakeaways: z.array(ViralTakeawaySchema).min(1).max(7),
  retentionPacingNotes: z.string().default(''),
  shareableTakeaway: z.string().default(''),
  provider: z.string().default('llm'),
});
export type ViralContentBrief = z.infer<typeof ViralContentBriefSchema>;

export const VIDEO_TYPES = ['whiteboard', 'kinetic-info'] as const;
export type VideoType = (typeof VIDEO_TYPES)[number];

export const VIDEO_FORMATS = ['16:9', '9:16', '1:1', '4:5', '4:3'] as const;
export type VideoFormat = (typeof VIDEO_FORMATS)[number];

export interface VideoFormatSpec {
  format: VideoFormat;
  label: string;
  width: number;
  height: number;
  cameraWidth: number;
  cameraHeight: number;
  excalimateAspectRatio: '16:9' | '4:3' | '1:1' | '3:2';
}

export const VIDEO_FORMAT_SPECS: Record<VideoFormat, VideoFormatSpec> = {
  '16:9': {
    format: '16:9',
    label: '16:9 Landscape (YouTube • 1920×1080)',
    width: 1920,
    height: 1080,
    cameraWidth: 1280,
    cameraHeight: 720,
    excalimateAspectRatio: '16:9',
  },
  '9:16': {
    format: '9:16',
    label: '9:16 Vertical (Shorts / Reels / TikTok • 1080×1920)',
    width: 1080,
    height: 1920,
    cameraWidth: 720,
    cameraHeight: 1280,
    excalimateAspectRatio: '1:1',
  },
  '1:1': {
    format: '1:1',
    label: '1:1 Square (Feed Post • 1080×1080)',
    width: 1080,
    height: 1080,
    cameraWidth: 960,
    cameraHeight: 960,
    excalimateAspectRatio: '1:1',
  },
  '4:5': {
    format: '4:5',
    label: '4:5 Portrait (Instagram / LinkedIn • 1080×1350)',
    width: 1080,
    height: 1350,
    cameraWidth: 820,
    cameraHeight: 1025,
    excalimateAspectRatio: '1:1',
  },
  '4:3': {
    format: '4:3',
    label: '4:3 Classic (Presentation • 1440×1080)',
    width: 1440,
    height: 1080,
    cameraWidth: 1120,
    cameraHeight: 840,
    excalimateAspectRatio: '4:3',
  },
};

export function getVideoFormatSpec(format?: string): VideoFormatSpec {
  if (format && (VIDEO_FORMATS as readonly string[]).includes(format)) {
    return VIDEO_FORMAT_SPECS[format as VideoFormat];
  }
  return VIDEO_FORMAT_SPECS['16:9'];
}

export const VIDEO_LANGUAGES = ['en', 'ne'] as const;
export type VideoLanguage = (typeof VIDEO_LANGUAGES)[number];

export interface DurationTargets {
  targetDurationSec: number;
  minBeats: number;
  maxBeats: number;
  targetWords: number;
  wordsPerBeat: number;
}

/**
 * Maps explicit user target duration (seconds) + language into continuous high-density beat & word targets
 * (~5.2–6.0 seconds per beat so drawings and camera pans flow continuously with zero dead air).
 */
export function computeDurationTargets(
  targetDurationSec: number,
  language: VideoLanguage = 'en',
): DurationTargets {
  const clampedSec = Math.max(20, Math.min(240, Math.round(targetDurationSec || 90)));
  // Subtract ~2.2s lead-in/outro + 0.35s pauses between beats
  const rawBeats = Math.max(5, Math.min(34, Math.round(clampedSec / 5.7)));
  const minBeats = Math.max(4, rawBeats - 1);
  const maxBeats = Math.min(36, rawBeats + 1);
  const pauseBudgetSec = Math.max(0, rawBeats - 1) * 0.32 + 2.2;
  const speakingSec = Math.max(15, clampedSec - pauseBudgetSec);
  const wordsPerSec = language === 'ne' ? 1.55 : 2.25;
  const targetWords = Math.round(speakingSec * wordsPerSec);
  const wordsPerBeat = Math.max(9, Math.min(24, Math.round(targetWords / rawBeats)));
  return {
    targetDurationSec: clampedSec,
    minBeats,
    maxBeats,
    targetWords,
    wordsPerBeat,
  };
}

export const TTS_PROVIDERS = [
  'auto',
  'chatterbox-turbo',
  'local-nepali',
  'gemini',
  'edge',
  'openai',
  'elevenlabs',
  'local',
] as const;
export type TtsProviderChoice = (typeof TTS_PROVIDERS)[number];

export const WordTimingSchema = z.object({
  text: z.string(),
  offsetMs: z.number().finite().nonnegative(),
  durationMs: z.number().finite().nonnegative(),
});

export type WordTiming = z.infer<typeof WordTimingSchema>;

export const ElementSkeletonSchema = z.object({
  id: z.string().min(1).optional(),
  type: z.enum(['rectangle', 'ellipse', 'diamond', 'text', 'arrow', 'line', 'image']),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
  angle: z.number().finite().default(0),
  strokeColor: z.string().default('#1e1e1e'),
  backgroundColor: z.string().default('transparent'),
  fillStyle: z.enum(['hachure', 'cross-hatch', 'solid']).default('hachure'),
  strokeWidth: z.number().finite().positive().default(2),
  strokeStyle: z.enum(['solid', 'dashed', 'dotted']).default('solid'),
  roughness: z.number().finite().min(0).max(2).default(1),
  fontFamily: z.number().int().default(1),
  fontSize: z.number().finite().positive().optional(),
  text: z.string().optional(),
  textAlign: z.enum(['left', 'center', 'right']).optional(),
  points: z.array(z.tuple([z.number().finite(), z.number().finite()])).optional(),
  /** For type === 'image': Brand Kit / uploaded visual asset reference */
  imageAssetId: z.string().optional(),
  imageDataUrl: z.string().optional(),
  imageMimeType: z.string().optional(),
  role: z
    .enum([
      'header',
      'node',
      'illustration',
      'accent',
      'badge',
      'label',
      'subcard',
      'subtext',
      'callout',
      'detail',
      'connector',
      'brand_logo',
      'brand_asset',
    ])
    .optional(),
  /** Progressive narration cue group: 0 = establishing hero, 1 = first spoken object/detail, 2 = second spoken object/detail, 3 = emphasis/callout */
  cueStage: z.number().int().min(0).max(4).optional(),
  /** Optional expressive micro-animation effect */
  animEffect: z.enum(ANIM_EFFECTS).optional(),
  /** Optional continuous motion preset for dynamic vector/sticker assets */
  motionPreset: z.enum(ASSET_MOTION_PRESETS).optional(),
  /** Optional deterministic multi-frame animated SVG flipbook metadata (GIF-like animation) */
  flipbookFrameIndex: z.number().int().min(0).optional(),
  flipbookFrameCount: z.number().int().min(1).optional(),
  flipbookIntervalMs: z.number().int().positive().optional(),
});

export type ElementSkeleton = z.infer<typeof ElementSkeletonSchema>;

export const ConnectorArrowSchema = z.object({
  id: z.string().min(1).optional(),
  fromBeatId: z.string().min(1),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
  points: z.array(z.tuple([z.number().finite(), z.number().finite()])).min(2),
  strokeColor: z.string().default('#1e1e1e'),
  strokeStyle: z.enum(['solid', 'dashed', 'dotted']).default('solid'),
  roughness: z.number().finite().min(0).max(2).default(1),
  label: z.string().optional(),
});

export type ConnectorArrow = z.infer<typeof ConnectorArrowSchema>;

export const CameraTargetSchema = z.object({
  centerX: z.number().finite(),
  centerY: z.number().finite(),
  zoom: z.number().finite().positive().min(0.25).max(3.0),
});

export type CameraTarget = z.infer<typeof CameraTargetSchema>;

export const FocusShotSchema = z.object({
  cueStage: z.number().int().min(0).max(4),
  centerX: z.number().finite(),
  centerY: z.number().finite(),
  zoom: z.number().finite().positive().min(0.4).max(2.6),
});

export type FocusShot = z.infer<typeof FocusShotSchema>;

export const BrandAssetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: z.enum(['logo', 'promo', 'visual']).default('visual'),
  mimeType: z.string().min(1),
  fileName: z.string().min(1),
  width: z.number().finite().positive().optional(),
  height: z.number().finite().positive().optional(),
  createdAt: z.string(),
});

export type BrandAsset = z.infer<typeof BrandAssetSchema>;

export const BrandThemeSchema = z.object({
  presetId: z.string().default('classic'),
  brandName: z.string().default(''),
  tagline: z.string().default(''),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#1e1e1e'),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#1971c2'),
  secondaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#7048e8'),
  successColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#2f9e44'),
  warningColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#e03131'),
  highlightColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#f08c00'),
  backgroundColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#ffffff'),
  logoAssetId: z.string().nullable().default(null),
  activeAssetIds: z.array(z.string()).default([]),
  includePromoOutro: z.boolean().default(true),
});

export type BrandTheme = z.infer<typeof BrandThemeSchema>;

export const AppPromoConfigSchema = z.object({
  enabled: z.boolean().default(true),
  /** 'dedicated-app' renders animated phone mockup beats + outro; 'cross-promo-outro' appends a 3.6s Play Store card at video end */
  mode: z.enum(['dedicated-app', 'cross-promo-outro']).default('dedicated-app'),
  appName: z.string().min(1),
  tagline: z.string().default(''),
  packageId: z.string().default(''),
  playStoreUrl: z.string().default(''),
  ratingText: z.string().default(''),
  ctaText: z.string().default('Free on Google Play'),
  /** Path relative to repo root or absolute path to app icon PNG */
  iconPath: z.string().optional(),
  /** Local Play Store screenshot PNG/JPG paths (relative to repo root or absolute) */
  screenshotPaths: z.array(z.string()).default([]),
  /** Optional local phone screen-recording MP4 paths for moving UI inside the phone bezel */
  demoVideoPaths: z.array(z.string()).default([]),
  /** Outro card hold duration in ms (default 3600ms) */
  outroDurationMs: z.number().int().min(1800).max(8000).default(3600),
});
export type AppPromoConfig = z.infer<typeof AppPromoConfigSchema>;

export const SourceVideoSchema = z.object({
  platform: z.literal('youtube'),
  videoId: z.string().min(1),
  url: z.string().min(1),
  title: z.string().min(1),
  channel: z.string().default(''),
  durationSec: z.number().finite().nonnegative().optional(),
  transcriptSource: z.string().optional(),
  transcriptWordCount: z.number().int().nonnegative().optional(),
});

export type SourceVideo = z.infer<typeof SourceVideoSchema>;

export const StoryboardBeatSchema = z.object({
  beatId: z.string().min(1),
  title: z.string().min(1),
  narration: z.string().min(1),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#1e1e1e'),
  nodeShape: z.enum(['rectangle', 'ellipse', 'diamond']).default('rectangle'),
  nodeSize: z.enum(NODE_SIZES).default('medium'),
  visualStyle: z.enum(VISUAL_STYLES).default('illustrated'),
  sceneType: z.string().optional(),
  primaryIcon: z.string().optional(),
  secondaryIcon: z.string().optional(),
  /** Free GitHub open-source icon slug (Lucide / Tabler / Heroicons / Bootstrap) for kinetic-info videos */
  githubIcon: z.string().optional(),
  secondaryGithubIcon: z.string().optional(),
  /** Highlighted big-text punch phrase for kinetic-info videos */
  highlightPhrase: z.string().optional(),
  /** Context-aware Visual & Animation Chooser/Creator directive */
  visualDirective: VisualDirectiveSchema.optional(),
  actionLabel: z.string().optional(),
  assetId: z.string().optional(),
  heroStat: z.string().optional(),
  quoteText: z.string().optional(),
  speaker: z.string().optional(),
  diagramItems: z
    .array(
      z.object({
        label: z.string(),
        value: z.preprocess((val) => {
          if (val === null || val === undefined || val === '') return undefined;
          if (typeof val === 'number') return Number.isFinite(val) ? val : undefined;
          if (typeof val === 'string') {
            const ascii = val.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
            const match = /-?\d+(?:,\d+)*(?:\.\d+)?/.exec(ascii);
            if (!match) return undefined;
            const parsed = Number.parseFloat(match[0].replace(/,/g, ''));
            return Number.isFinite(parsed) ? parsed : undefined;
          }
          return undefined;
        }, z.number().finite().optional()),
      }),
    )
    .optional(),
  keyPoints: z.array(z.string()).optional(),
  calloutNote: z.string().optional(),
  elements: z.array(ElementSkeletonSchema).min(1),
  connectorArrow: ConnectorArrowSchema.nullable().optional(),
  cameraTarget: CameraTargetSchema,
  /** Dynamic mid-beat focus shots computed per spoken cueStage for lively zooming */
  focusShots: z.array(FocusShotSchema).optional(),
  // Populated by Module 2 (TTS Aligner)
  startTimeMs: z.number().finite().nonnegative().optional(),
  endTimeMs: z.number().finite().nonnegative().optional(),
  audioDurationMs: z.number().finite().nonnegative().optional(),
  wordTimings: z.array(WordTimingSchema).optional(),
  clauseCuesMs: z.array(z.number().finite().nonnegative()).optional(),
});

export type StoryboardBeat = z.infer<typeof StoryboardBeatSchema>;

export const StoryboardSchema = z.object({
  topic: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().min(1),
  layoutMode: z.enum(LAYOUT_MODES).default('journey'),
  presentationStyle: z.enum(PRESENTATION_STYLES).default('editorial-sketch'),
  videoType: z.enum(VIDEO_TYPES).default('whiteboard'),
  canvasBackground: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#ffffff'),
  videoFormat: z.enum(VIDEO_FORMATS).default('16:9'),
  language: z.enum(VIDEO_LANGUAGES).default('en'),
  targetDurationSec: z.number().finite().positive().default(90),
  provider: z.string().min(1),
  wordCount: z.number().int().nonnegative(),
  beats: z.array(StoryboardBeatSchema).min(1).max(40),
  brandTheme: BrandThemeSchema.optional(),
  /** Optional Play Store App Marketing / Animated Phone Mockup & Download Outro config */
  appPromo: AppPromoConfigSchema.optional(),
  sourceVideo: SourceVideoSchema.optional(),
  /** Pass-0 Viral Content & Major-Takeaway Analysis Brief */
  viralBrief: ViralContentBriefSchema.optional(),
  // Populated by Module 2 (TTS Aligner)
  totalDurationMs: z.number().finite().positive().optional(),
  pauseBetweenBeatsMs: z.number().finite().nonnegative().optional(),
  leadInMs: z.number().finite().nonnegative().optional(),
  outroMs: z.number().finite().nonnegative().optional(),
  ttsProvider: z.string().optional(),
});

export type Storyboard = z.infer<typeof StoryboardSchema>;

export interface TimedStoryboardBeat extends StoryboardBeat {
  startTimeMs: number;
  endTimeMs: number;
  audioDurationMs: number;
  wordTimings: WordTiming[];
  clauseCuesMs: number[];
}

export interface TimedStoryboard extends Storyboard {
  beats: TimedStoryboardBeat[];
  totalDurationMs: number;
  pauseBetweenBeatsMs: number;
  leadInMs: number;
  outroMs: number;
  ttsProvider: string;
}

export interface PipelineOptions {
  topic: string;
  outputRoot: string;
  fps: number;
  enableCursor: boolean;
  keepFrames: boolean;
  ttsProvider?: TtsProviderChoice;
  ttsVoice?: string;
  videoType?: VideoType;
  videoFormat?: VideoFormat;
  language?: VideoLanguage;
  targetDurationSec?: number;
  allowFallback?: boolean;
}
