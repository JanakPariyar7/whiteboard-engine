import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import OpenAI from 'openai';
import { GoogleGenAI } from '@google/genai';
import {
  condenseTranscriptForPrompt,
  fetchYouTubeContext,
  type YouTubeVideoContext,
} from './0_youtube_ingestor.js';
import {
  buildDynamicAssetElements,
  loadAssetLibrary,
  synthesizeAssetsForScript,
  type LibraryAsset,
} from './asset_engine.js';
import {
  mixHexWithWhite,
  type ResolvedBrandAsset,
  type ResolvedBrandKit,
} from './brand_kit.js';
import {
  buildDataDiagram,
  buildIllustration,
  ILLUSTRATION_TYPES,
  sanitizeIllustrationType,
  type IllustrationType,
} from './illustrations.js';
import {
  loadRecentProductions,
  PRESENTATION_STYLE_SPECS,
  recordProductionStyle,
  resolveUniqueProductionDirection,
  type RecentProductionRecord,
  type StyleSpec,
} from './production_memory.js';
import {
  buildDirectorJsonContract,
  buildDirectorSystemPrompt,
  CRITIC_SYSTEM_PROMPT,
  loadPromptConfig,
  type PromptConfig,
  type TonePresetId,
} from './prompt_config.js';
import {
  ALLOWED_STROKE_COLORS,
  getVideoFormatSpec,
  LAYOUT_MODES,
  NODE_SIZES,
  PRESENTATION_STYLES,
  StoryboardSchema,
  type ConnectorArrow,
  type ElementSkeleton,
  type FocusShot,
  type LayoutMode,
  type NodeSize,
  type PresentationStyle,
  type SourceVideo,
  type Storyboard,
  type StoryboardBeat,
  type VideoFormat,
  type VideoFormatSpec,
  type VideoLanguage,
  type VideoType,
  type ViralContentBrief,
  type VisualDirective,
  type VisualStyle,
} from './types.js';
import { analyzeViralContentBrief, formatViralBriefForPrompt } from './viral_analyzer.js';
import { chooseVisualsAndAnimations } from './visual_director.js';
import { callLlmJsonWithFallback, resolveLlmFallbackChain } from './llm_client.js';

type AccentColor = string;
type NodeShape = 'rectangle' | 'ellipse' | 'diamond';

const SCENE_TYPES = [
  'illustrate-flow',
  'hero-showcase',
  'ingredients-merge',
  'before-after',
  'decision-branch',
  'spotlight-card',
  'bar-chart',
  'funnel-diagram',
  'comparison-table',
  'pyramid-layers',
  'asset-showcase',
  'big-stat',
  'quote-spotlight',
  'comic-panel',
  'radial-cluster',
  'step-ladder',
  'vs-battle',
] as const;
type SceneType = (typeof SCENE_TYPES)[number];

interface DiagramItem {
  label: string;
  value?: number;
}

interface RawBeatDraft {
  beatId: string;
  title: string;
  narration: string;
  sceneType?: SceneType;
  primaryIcon?: string;
  secondaryIcon?: string;
  githubIcon?: string;
  secondaryGithubIcon?: string;
  highlightPhrase?: string;
  visualDirective?: VisualDirective;
  actionLabel?: string;
  assetId?: string;
  heroStat?: string;
  quoteText?: string;
  speaker?: string;
  diagramItems?: DiagramItem[];
  nodeShape?: NodeShape;
  nodeSize?: NodeSize;
  visualStyle?: VisualStyle;
  accentColor: AccentColor;
  keyPoints: string[];
  calloutNote?: string;
  connectorLabel?: string;
}

interface RawStoryboardDraft {
  title: string;
  summary: string;
  layoutMode?: LayoutMode;
  presentationStyle?: PresentationStyle;
  beats: RawBeatDraft[];
}

export interface DetectedLlmProvider {
  configured: boolean;
  kind: 'openai' | 'openai-compatible' | 'gemini' | 'ollama' | 'none';
  label: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
}

export class MissingLlmConfigError extends Error {
  constructor(message?: string) {
    super(
      message ||
        'No AI script/design model is configured. Add GEMINI_API_KEY, OPENAI_API_KEY, OPENAI_BASE_URL (Groq/OpenRouter/LM Studio), or run Ollama locally — then try again.',
    );
    this.name = 'MissingLlmConfigError';
  }
}

const SCENE_W = 560;
const SCENE_H = 330;
const BASE_CAMERA_WIDTH = 1280;
const BASE_CAMERA_HEIGHT = 720;

const TINT_BY_ACCENT: Record<string, string> = {
  '#1e1e1e': '#f8f9fa',
  '#1971c2': '#e7f5ff',
  '#e03131': '#fff5f5',
  '#2f9e44': '#ebfbee',
  '#f08c00': '#fff9db',
  '#7048e8': '#f3f0ff',
};

const SUB_TINT_BY_ACCENT: Record<string, string> = {
  '#1e1e1e': '#ffffff',
  '#1971c2': '#f3f9ff',
  '#e03131': '#fff9f9',
  '#2f9e44': '#f4fcf5',
  '#f08c00': '#fffbeb',
  '#7048e8': '#f8f5ff',
};

function getTintForColor(hex: string): string {
  return TINT_BY_ACCENT[hex.toLowerCase()] ?? mixHexWithWhite(hex, 0.87);
}

function getSubTintForColor(hex: string): string {
  return SUB_TINT_BY_ACCENT[hex.toLowerCase()] ?? mixHexWithWhite(hex, 0.94);
}

function sanitizeStrokeColor(color?: string, brandKit?: ResolvedBrandKit): AccentColor {
  const raw = color?.trim().toLowerCase() ?? '';
  if (brandKit) {
    const t = brandKit.theme;
    // Remap canonical semantic marker colors onto the active Brand Kit palette
    if (raw === '#1e1e1e') return t.primaryColor;
    if (raw === '#1971c2') return t.accentColor;
    if (raw === '#7048e8') return t.secondaryColor;
    if (raw === '#2f9e44') return t.successColor;
    if (raw === '#e03131') return t.warningColor;
    if (raw === '#f08c00') return t.highlightColor;
    if (/^#[0-9a-f]{6}$/.test(raw)) return raw;
    return t.accentColor;
  }
  if (raw && (ALLOWED_STROKE_COLORS as readonly string[]).includes(raw)) {
    return raw;
  }
  if (/^#[0-9a-f]{6}$/.test(raw)) {
    return raw;
  }
  return '#1e1e1e';
}

function buildFittedImageElement(
  id: string,
  asset: ResolvedBrandAsset,
  slotX: number,
  slotY: number,
  maxW: number,
  maxH: number,
  role: 'brand_logo' | 'brand_asset',
  cueStage: number,
): ElementSkeleton {
  const natW = asset.width && asset.width > 0 ? asset.width : maxW;
  const natH = asset.height && asset.height > 0 ? asset.height : maxH;
  const scale = Math.min(maxW / natW, maxH / natH);
  const w = Math.max(28, Math.round(natW * scale));
  const h = Math.max(28, Math.round(natH * scale));
  const x = Math.round(slotX + (maxW - w) / 2);
  const y = Math.round(slotY + (maxH - h) / 2);

  return {
    id,
    type: 'image',
    x,
    y,
    width: w,
    height: h,
    angle: 0,
    strokeColor: 'transparent',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roughness: 0,
    fontFamily: 1,
    imageAssetId: asset.id,
    imageDataUrl: asset.dataUrl,
    imageMimeType: asset.mimeType,
    role,
    cueStage,
    animEffect: 'pop',
  };
}

function sanitizeNodeShape(shape?: string): NodeShape {
  if (shape === 'ellipse' || shape === 'diamond' || shape === 'rectangle') {
    return shape;
  }
  return 'rectangle';
}

function sanitizeNodeSize(size: string | undefined, fallbackIndex: number): NodeSize {
  if (size && (NODE_SIZES as readonly string[]).includes(size)) {
    return size as NodeSize;
  }
  const pattern: NodeSize[] = ['large', 'medium', 'wide', 'large', 'medium', 'compact', 'wide', 'large'];
  return pattern[fallbackIndex % pattern.length];
}

function sanitizeLayoutMode(mode?: string): LayoutMode {
  if (mode && (LAYOUT_MODES as readonly string[]).includes(mode)) {
    return mode as LayoutMode;
  }
  return 'journey';
}

function sanitizeSceneType(sceneType: string | undefined, index: number): SceneType {
  if (sceneType && (SCENE_TYPES as readonly string[]).includes(sceneType)) {
    return sceneType as SceneType;
  }
  const cycle: SceneType[] = [
    'ingredients-merge',
    'hero-showcase',
    'before-after',
    'illustrate-flow',
    'spotlight-card',
    'decision-branch',
    'illustrate-flow',
    'hero-showcase',
  ];
  return cycle[index % cycle.length];
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));
}

function wrapText(text: string, maxCharsPerLine: number, maxLines: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (lines.length >= maxLines) {
        current = '';
        break;
      }
      current = word;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines.join('\n');
}

function estimateTextBox(text: string, fontSize: number): { width: number; height: number } {
  const lines = text.split('\n');
  const maxLen = Math.max(1, ...lines.map((line) => line.length));
  const width = Math.ceil(maxLen * fontSize * 0.61 + 16);
  const height = Math.ceil(lines.length * fontSize * 1.26);
  return { width, height };
}

function countWords(beats: readonly { narration: string }[]): number {
  return beats
    .map((beat) => beat.narration.trim().split(/\s+/).filter(Boolean).length)
    .reduce((sum, n) => sum + n, 0);
}

interface ScenePlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  connectFromIndex: number;
}

function computeDynamicScenePlacements(
  count: number,
  layoutMode: LayoutMode,
): {
  placements: ScenePlacement[];
  bannerX: number;
  bannerY: number;
  cycleCenter?: { x: number; y: number };
} {
  const placements: ScenePlacement[] = [];

  if (layoutMode === 'cycle-loop' && count >= 4 && count <= 12) {
    const centerX = 1650;
    const centerY = 1220;
    const radiusX = Math.max(980, count * 155);
    const radiusY = Math.max(700, count * 108);

    for (let i = 0; i < count; i += 1) {
      // Beat 1 sits cleanly at 12 o'clock and steps clockwise around the flywheel ring
      const angle = -Math.PI / 2 + (i / count) * Math.PI * 2;
      const cx = Math.round(centerX + Math.cos(angle) * radiusX);
      const cy = Math.round(centerY + Math.sin(angle) * radiusY);
      placements.push({
        x: Math.round(cx - SCENE_W / 2),
        y: Math.round(cy - SCENE_H / 2),
        width: SCENE_W,
        height: SCENE_H,
        centerX: cx,
        centerY: cy,
        connectFromIndex: i - 1,
      });
    }

    return {
      placements,
      bannerX: Math.round(centerX - 380),
      bannerY: Math.round(centerY - radiusY - SCENE_H / 2 - 205),
      cycleCenter: { x: centerX, y: centerY },
    };
  }

  if (layoutMode === 'hub-spoke' && count >= 4 && count <= 12) {
    const centerX = 1600;
    const centerY = 1220;
    placements.push({
      x: Math.round(centerX - SCENE_W / 2),
      y: Math.round(centerY - SCENE_H / 2),
      width: SCENE_W,
      height: SCENE_H,
      centerX,
      centerY,
      connectFromIndex: -1,
    });

    const spokes = count - 1;
    const radiusX = Math.max(1060, spokes * 155);
    const radiusY = Math.max(760, spokes * 112);

    for (let i = 1; i < count; i += 1) {
      const angle = (-145 * Math.PI) / 180 + ((i - 1) / spokes) * Math.PI * 2;
      const cx = Math.round(centerX + Math.cos(angle) * radiusX);
      const cy = Math.round(centerY + Math.sin(angle) * radiusY);
      placements.push({
        x: Math.round(cx - SCENE_W / 2),
        y: Math.round(cy - SCENE_H / 2),
        width: SCENE_W,
        height: SCENE_H,
        centerX: cx,
        centerY: cy,
        connectFromIndex: 0,
      });
    }

    return {
      placements,
      bannerX: Math.round(centerX - 380),
      bannerY: Math.round(centerY - radiusY - SCENE_H / 2 - 195),
    };
  }

  if (layoutMode === 'vertical-cascade') {
    const strideY = 540;
    for (let i = 0; i < count; i += 1) {
      const isRight = i % 2 === 1;
      const x = isRight ? 960 : 180;
      const y = 260 + i * strideY;
      placements.push({
        x,
        y,
        width: SCENE_W,
        height: SCENE_H,
        centerX: Math.round(x + SCENE_W / 2),
        centerY: Math.round(y + SCENE_H / 2),
        connectFromIndex: i - 1,
      });
    }
    return { placements, bannerX: 460, bannerY: 36 };
  }

  if (layoutMode === 'diagonal-climb') {
    const strideX = 760;
    const strideY = 360;
    for (let i = 0; i < count; i += 1) {
      const x = 140 + i * strideX;
      const y = 260 + (count - 1 - i) * strideY + (i % 2 === 0 ? 18 : -18);
      placements.push({
        x,
        y,
        width: SCENE_W,
        height: SCENE_H,
        centerX: Math.round(x + SCENE_W / 2),
        centerY: Math.round(y + SCENE_H / 2),
        connectFromIndex: i - 1,
      });
    }
    return { placements, bannerX: 140, bannerY: 40 };
  }

  if (layoutMode === 'bento-mosaic') {
    // Editorial asymmetric magazine layout: alternating offset 2-up rows with dramatic breathing room
    const strideY = 580;
    for (let i = 0; i < count; i += 1) {
      const row = Math.floor(i / 2);
      const col = i % 2;
      const rowShift = row % 2 === 0 ? 0 : 210;
      const x = 140 + rowShift + col * 860;
      const y = 260 + row * strideY + (col === 1 ? 45 : 0);
      placements.push({
        x,
        y,
        width: SCENE_W,
        height: SCENE_H,
        centerX: Math.round(x + SCENE_W / 2),
        centerY: Math.round(y + SCENE_H / 2),
        connectFromIndex: i - 1,
      });
    }
    return { placements, bannerX: 140, bannerY: 36 };
  }

  if (layoutMode === 'timeline') {
    const strideX = 860;
    const baseY = 340;
    for (let i = 0; i < count; i += 1) {
      const waveY = i % 2 === 0 ? -70 : 95;
      const x = 140 + i * strideX;
      const y = baseY + waveY;
      placements.push({
        x,
        y,
        width: SCENE_W,
        height: SCENE_H,
        centerX: Math.round(x + SCENE_W / 2),
        centerY: Math.round(y + SCENE_H / 2),
        connectFromIndex: i - 1,
      });
    }
    return { placements, bannerX: 140, bannerY: 40 };
  }

  if (layoutMode === 'arc') {
    const cols = Math.ceil(count / 2);
    const strideX = 860;
    for (let i = 0; i < count; i += 1) {
      const band = i < cols ? 0 : 1;
      const pos = band === 0 ? i : count - 1 - i;
      const t = cols > 1 ? pos / (cols - 1) : 0.5;
      const arcLift = Math.round(Math.sin(t * Math.PI) * -130);
      const x = 140 + pos * strideX;
      const y = (band === 0 ? 320 : 920) + arcLift;
      placements.push({
        x,
        y,
        width: SCENE_W,
        height: SCENE_H,
        centerX: Math.round(x + SCENE_W / 2),
        centerY: Math.round(y + SCENE_H / 2),
        connectFromIndex: i - 1,
      });
    }
    return { placements, bannerX: 140, bannerY: 36 };
  }

  // 'journey': organic staggered winding story path (scales smoothly from 5 up to 34 continuous beats)
  const cols = count <= 6 ? 3 : count <= 12 ? 4 : 5;
  const strideX = 860;
  const strideY = 620;

  for (let i = 0; i < count; i += 1) {
    const row = Math.floor(i / cols);
    const posInRow = i % cols;
    const col = row % 2 === 0 ? posInRow : cols - 1 - posInRow;
    const waveY = (col % 2 === 0 ? -45 : 55) + (row % 2 === 1 ? 15 : 0);

    const x = 140 + col * strideX;
    const y = 260 + row * strideY + waveY;

    placements.push({
      x,
      y,
      width: SCENE_W,
      height: SCENE_H,
      centerX: Math.round(x + SCENE_W / 2),
      centerY: Math.round(y + SCENE_H / 2),
      connectFromIndex: i - 1,
    });
  }

  return { placements, bannerX: 140, bannerY: 36 };
}

function buildSweepingConnector(
  from: ScenePlacement,
  to: ScenePlacement,
  fromBeatId: string,
  beatIndex: number,
  accentColor: AccentColor,
  connectorLabel?: string,
): { arrow: ConnectorArrow; labelElement?: ElementSkeleton } {
  const vx = to.centerX - from.centerX;
  const vy = to.centerY - from.centerY;
  const horizontal = Math.abs(vx) >= Math.abs(vy);
  const pad = 28;

  let startX = from.centerX;
  let startY = from.centerY;
  let endX = to.centerX;
  let endY = to.centerY;

  if (horizontal) {
    if (vx >= 0) {
      startX = from.x + from.width + pad;
      endX = to.x - pad;
    } else {
      startX = from.x - pad;
      endX = to.x + to.width + pad;
    }
    startY = from.centerY;
    endY = to.centerY;
  } else {
    if (vy >= 0) {
      startY = from.y + from.height + pad;
      endY = to.y - 62;
    } else {
      startY = from.y - 62;
      endY = to.y + to.height + pad;
    }
    startX = from.centerX;
    endX = to.centerX;
  }

  const dx = Math.round(endX - startX);
  const dy = Math.round(endY - startY);

  const curveSign = beatIndex % 2 === 0 ? -1 : 1;
  const midX = Math.round(dx * 0.5 + (horizontal ? 0 : curveSign * 26));
  const midY = Math.round(dy * 0.5 + (horizontal ? curveSign * 24 : 0));

  const strokeColor =
    accentColor === '#e03131' || accentColor === '#2f9e44' || accentColor === '#f08c00'
      ? accentColor
      : '#1e1e1e';

  const allX = [0, midX, dx];
  const allY = [0, midY, dy];
  const arrow: ConnectorArrow = {
    id: `beat_${String(beatIndex + 1).padStart(2, '0')}_connector`,
    fromBeatId,
    x: Math.round(startX),
    y: Math.round(startY),
    width: Math.max(1, Math.max(...allX) - Math.min(...allX)),
    height: Math.max(1, Math.max(...allY) - Math.min(...allY)),
    points: [
      [0, 0],
      [midX, midY],
      [dx, dy],
    ],
    strokeColor,
    strokeStyle: 'solid',
    roughness: 1,
    label: connectorLabel,
  };

  let labelElement: ElementSkeleton | undefined;
  if (connectorLabel && connectorLabel.trim().length > 0) {
    const wrapped = wrapText(connectorLabel.trim(), 20, 2);
    const fontSize = 16;
    const box = estimateTextBox(wrapped, fontSize);
    const len = Math.max(1, Math.hypot(dx, dy));
    // Perpendicular unit normal so label floats cleanly beside diagonal, horizontal, and vertical arrows
    const nx = (-dy / len) * curveSign;
    const ny = (dx / len) * curveSign;
    const offsetDist = 30 + (Math.abs(nx) * box.width * 0.35 + Math.abs(ny) * box.height * 0.45);
    const labelX = Math.round(startX + midX + nx * offsetDist - box.width / 2);
    const labelY = Math.round(startY + midY + ny * offsetDist - box.height / 2);

    labelElement = {
      id: `beat_${String(beatIndex + 1).padStart(2, '0')}_conn_label`,
      type: 'text',
      x: labelX,
      y: labelY,
      width: box.width,
      height: box.height,
      angle: 0,
      strokeColor,
      backgroundColor: 'transparent',
      fillStyle: 'hachure',
      strokeWidth: 2,
      strokeStyle: 'solid',
      roughness: 1,
      fontFamily: 1,
      fontSize,
      text: wrapped,
      textAlign: 'center',
      role: 'label',
      cueStage: 0,
      animEffect: 'fade',
    };
  }

  return { arrow, labelElement };
}

let currentCompileStyleSpec: StyleSpec = PRESENTATION_STYLE_SPECS['editorial-sketch'];

function makePill(
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  text: string,
  strokeColor: string,
  bgColor: string,
  cueStage: number,
  opts?: { dashed?: boolean; angle?: number; fontSize?: number; animEffect?: ElementSkeleton['animEffect'] },
): ElementSkeleton[] {
  const cleanText = text.trim();
  const baseSize = opts?.fontSize ?? (cleanText.length > 26 ? 13 : 15);
  const charsPerLine = Math.max(12, Math.floor((w - 18) / (baseSize * 0.57)));
  const wrapped = wrapText(cleanText, charsPerLine, 2);
  const box = estimateTextBox(wrapped, baseSize);
  const pillStyle = currentCompileStyleSpec.pillStyle;

  // 'underline' (Editorial Sketch): frameless crisp hand-drawn typography + highlighter underline (NO box!)
  if (pillStyle === 'underline' && !opts?.dashed) {
    const textX = Math.round(x + (w - box.width) / 2);
    const textY = Math.round(y + (h - box.height) / 2);
    const lineW = Math.min(w - 12, Math.max(84, box.width + 14));
    const lineX = Math.round(x + (w - lineW) / 2);
    const lineY = textY + box.height + 4;
    return [
      {
        id: `${id}_txt`,
        type: 'text',
        x: textX,
        y: textY,
        width: box.width,
        height: box.height,
        angle: 0,
        strokeColor: cueStage === 3 ? strokeColor : currentCompileStyleSpec.inkColor,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 2,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        fontSize: baseSize + 1,
        text: wrapped,
        textAlign: 'center',
        role: 'subtext',
        cueStage,
        animEffect: 'slideUp',
      },
      {
        id: `${id}_uline`,
        type: 'line',
        x: lineX,
        y: lineY,
        width: lineW,
        height: 4,
        angle: 0,
        points: [
          [0, 1],
          [Math.round(lineW * 0.5), -2],
          [lineW, 1],
        ],
        strokeColor,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 2.6,
        strokeStyle: 'solid',
        roughness: 1.2,
        fontFamily: 1,
        role: cueStage === 3 ? 'callout' : 'accent',
        cueStage,
        animEffect: 'draw',
      },
    ];
  }

  const stickyTilt =
    pillStyle === 'sticky-note'
      ? (cueStage % 2 === 0 ? -0.04 : 0.04)
      : pillStyle === 'comic-box'
        ? (cueStage % 2 === 0 ? -0.02 : 0.02)
        : 0;
  const angle = opts?.angle ?? stickyTilt;
  const boxStrokeW = pillStyle === 'comic-box' ? 2.7 : pillStyle === 'sharp-tech' ? 1.8 : 2.0;
  const boxFillStyle: ElementSkeleton['fillStyle'] =
    pillStyle === 'clean-card' || pillStyle === 'sticky-note' ? 'solid' : 'hachure';

  return [
    {
      id: `${id}_box`,
      type: 'rectangle',
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(w),
      height: Math.round(h),
      angle,
      strokeColor,
      backgroundColor: bgColor,
      fillStyle: boxFillStyle,
      strokeWidth: boxStrokeW,
      strokeStyle: opts?.dashed ? 'dashed' : 'solid',
      roughness: currentCompileStyleSpec.roughness,
      fontFamily: 1,
      role: cueStage === 3 ? 'callout' : 'subcard',
      cueStage,
      animEffect: opts?.animEffect ?? (cueStage === 3 ? 'pop' : 'draw'),
    },
    {
      id: `${id}_txt`,
      type: 'text',
      x: Math.round(x + (w - box.width) / 2),
      y: Math.round(y + (h - box.height) / 2) + 1,
      width: box.width,
      height: box.height,
      angle,
      strokeColor: cueStage === 3 ? strokeColor : currentCompileStyleSpec.inkColor,
      backgroundColor: 'transparent',
      fillStyle: 'hachure',
      strokeWidth: 2,
      strokeStyle: 'solid',
      roughness: 1,
      fontFamily: 1,
      fontSize: baseSize,
      text: wrapped,
      textAlign: 'center',
      role: 'subtext',
      cueStage,
      animEffect: 'fade',
    },
  ];
}

function makeCurvedArrow(
  id: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  curveY: number,
  strokeColor: string,
  cueStage: number,
  dashed = false,
): ElementSkeleton {
  const dx = Math.round(x2 - x1);
  const dy = Math.round(y2 - y1);
  const midX = Math.round(dx * 0.5);
  const midY = Math.round(dy * 0.5 + curveY);
  const xs = [0, midX, dx];
  const ys = [0, midY, dy];
  return {
    id,
    type: 'arrow',
    x: Math.round(x1),
    y: Math.round(y1),
    width: Math.max(2, Math.max(...xs) - Math.min(...xs)),
    height: Math.max(2, Math.max(...ys) - Math.min(...ys)),
    angle: 0,
    points: [
      [0, 0],
      [midX, midY],
      [dx, dy],
    ],
    strokeColor,
    backgroundColor: 'transparent',
    fillStyle: 'hachure',
    strokeWidth: 2.2,
    strokeStyle: dashed ? 'dashed' : 'solid',
    roughness: 1,
    fontFamily: 1,
    role: 'illustration',
    cueStage,
    animEffect: 'draw',
  };
}

function makeCaption(
  id: string,
  centerX: number,
  y: number,
  text: string,
  color: string,
  cueStage: number,
  fontSize = 16,
): ElementSkeleton {
  const wrapped = wrapText(text, 22, 2);
  const box = estimateTextBox(wrapped, fontSize);
  return {
    id,
    type: 'text',
    x: Math.round(centerX - box.width / 2),
    y: Math.round(y),
    width: box.width,
    height: box.height,
    angle: 0,
    strokeColor: color,
    backgroundColor: 'transparent',
    fillStyle: 'hachure',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    fontFamily: 1,
    fontSize,
    text: wrapped,
    textAlign: 'center',
    role: 'subtext',
    cueStage,
    animEffect: 'slideUp',
  };
}

let activeAssetOutputRoot = path.resolve(process.cwd(), 'output');
let activeDynamicAssetMap = new Map<string, LibraryAsset>();

function refreshActiveDynamicAssets(outputRoot?: string): void {
  activeAssetOutputRoot = outputRoot || path.resolve(process.cwd(), 'output');
  activeDynamicAssetMap = new Map<string, LibraryAsset>();
  for (const a of loadAssetLibrary(activeAssetOutputRoot)) {
    activeDynamicAssetMap.set(a.slug.toLowerCase(), a);
    activeDynamicAssetMap.set(a.id.toLowerCase(), a);
  }
}

function preserveOrSanitizeIcon(rawIcon?: string): string {
  const trimmed = rawIcon?.trim() || '';
  if (trimmed && activeDynamicAssetMap.has(trimmed.toLowerCase())) {
    return activeDynamicAssetMap.get(trimmed.toLowerCase())!.slug;
  }
  if (trimmed.startsWith('dyn_')) {
    return trimmed;
  }
  return sanitizeIllustrationType(trimmed);
}

function buildBeatVisual(
  iconKey: string,
  opts: {
    idPrefix: string;
    x: number;
    y: number;
    w: number;
    h: number;
    stroke: string;
    fill: string;
    cueStage: number;
  },
): ElementSkeleton[] {
  const dynAsset = activeDynamicAssetMap.get(iconKey.trim().toLowerCase());
  if (dynAsset) {
    const els = buildDynamicAssetElements(activeAssetOutputRoot, dynAsset, {
      idPrefix: opts.idPrefix,
      x: opts.x,
      y: opts.y,
      w: opts.w,
      h: opts.h,
      palette: {
        stroke: opts.stroke,
        fill: opts.fill,
        ink: currentCompileStyleSpec.inkColor,
        accent: opts.stroke,
      },
      cueStage: opts.cueStage,
    });
    if (els.length > 0) return els;
  }
  return buildIllustration(sanitizeIllustrationType(iconKey), opts);
}

/**
 * Composes one of 17 distinct, zero-overlap hand-drawn illustrated whiteboard scenes
 * inside the beat's 560x330 canvas (supporting both built-in geometry and dynamic SVG/animated assets)!
 */
function composeIllustratedScene(
  raw: RawBeatDraft,
  scene: ScenePlacement,
  prefix: string,
  accent: AccentColor,
  sceneType: SceneType,
  beatAsset?: ResolvedBrandAsset,
): ElementSkeleton[] {
  const out: ElementSkeleton[] = [];
  const primaryIcon = preserveOrSanitizeIcon(raw.primaryIcon);
  const secondaryIcon = preserveOrSanitizeIcon(raw.secondaryIcon || raw.primaryIcon);
  const kp1 = raw.keyPoints[0]?.trim() || raw.title;
  const kp2 = raw.keyPoints[1]?.trim() || '';
  const kp3 = raw.keyPoints[2]?.trim() || '';
  const actionLabel = raw.actionLabel?.trim() || '';
  const calloutNote = raw.calloutNote?.trim() || '';
  const fill = getTintForColor(accent);
  const subFill = getSubTintForColor(accent);

  // Subtle light hand-drawn divider underline under the scene header
  out.push({
    id: `${prefix}_hdr_rule`,
    type: 'line',
    x: scene.x + 8,
    y: scene.y - 4,
    width: 240,
    height: 4,
    angle: 0,
    points: [
      [0, 1],
      [120, -2],
      [240, 1],
    ],
    strokeColor: accent,
    backgroundColor: 'transparent',
    fillStyle: 'hachure',
    strokeWidth: 1.6,
    strokeStyle: 'solid',
    roughness: 1,
    fontFamily: 1,
    role: 'header',
    cueStage: 0,
    animEffect: 'draw',
  });

  // 'asset-showcase': Framed user-uploaded brand/promo visual on left + crisp animated takeaways on right
  if (beatAsset && (sceneType === 'asset-showcase' || raw.assetId === beatAsset.id)) {
    const frameX = scene.x + 10;
    const frameY = scene.y + 22;
    const frameW = 248;
    const frameH = 212;

    out.push({
      id: `${prefix}_asset_frame`,
      type: 'rectangle',
      x: frameX,
      y: frameY,
      width: frameW,
      height: frameH,
      angle: 0,
      strokeColor: accent,
      backgroundColor: '#ffffff',
      fillStyle: 'solid',
      strokeWidth: 2.2,
      strokeStyle: 'solid',
      roughness: 1,
      fontFamily: 1,
      role: 'node',
      cueStage: 0,
      animEffect: 'draw',
    });

    out.push(
      buildFittedImageElement(
        `${prefix}_asset_img`,
        beatAsset,
        frameX + 12,
        frameY + 12,
        frameW - 24,
        frameH - 42,
        'brand_asset',
        0,
      ),
    );

    out.push(
      makeCaption(
        `${prefix}_asset_cap`,
        frameX + frameW / 2,
        frameY + frameH - 26,
        beatAsset.name,
        accent,
        0,
        14,
      ),
    );

    const rightX = scene.x + 280;
    const rightW = 268;
    if (kp1) {
      out.push(...makePill(`${prefix}_apt1`, rightX, scene.y + 38, rightW, 60, kp1, accent, subFill, 1));
    }
    if (kp2) {
      out.push(...makePill(`${prefix}_apt2`, rightX, scene.y + 122, rightW, 60, kp2, '#1e1e1e', '#ffffff', 2));
    }
    if (calloutNote) {
      out.push(
        ...makePill(
          `${prefix}_callout`,
          scene.centerX - 135,
          scene.y + 252,
          270,
          44,
          calloutNote,
          accent,
          fill,
          3,
          { dashed: true, angle: -0.015, animEffect: 'pop' },
        ),
      );
    }
    return out;
  }

  // ── 6 BRAND-NEW EXPRESSIVE NON-BOXY SCENE COMPOSITIONS ──────────
  if (sceneType === 'big-stat') {
    // Giant bold hand-drawn hero metric/stat on left + crisp accent underline + icon & takeaways on right
    const statRaw = (raw.heroStat?.trim() || kp1 || '100%').slice(0, 12);
    const statSize = statRaw.length <= 4 ? 76 : statRaw.length <= 7 ? 58 : 44;
    const statBox = estimateTextBox(statRaw, statSize);
    const statCenterX = scene.x + 150;
    const statY = scene.y + 48;

    out.push(
      {
        id: `${prefix}_stat_num`,
        type: 'text',
        x: Math.round(statCenterX - statBox.width / 2),
        y: statY,
        width: statBox.width,
        height: statBox.height,
        angle: -0.02,
        strokeColor: accent,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 2,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        fontSize: statSize,
        text: statRaw,
        textAlign: 'center',
        role: 'header',
        cueStage: 0,
        animEffect: 'pop',
      },
      {
        id: `${prefix}_stat_uline`,
        type: 'line',
        x: scene.x + 34,
        y: statY + statBox.height + 8,
        width: 232,
        height: 8,
        angle: 0,
        points: [
          [0, 3],
          [116, -4],
          [232, 2],
        ],
        strokeColor: accent,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 3.6,
        strokeStyle: 'solid',
        roughness: 1.1,
        fontFamily: 1,
        role: 'accent',
        cueStage: 0,
        animEffect: 'draw',
      },
      ...buildBeatVisual(primaryIcon, {
        idPrefix: `${prefix}_stat_ico`,
        x: scene.x + 92,
        y: statY + statBox.height + 24,
        w: 112,
        h: 96,
        stroke: accent,
        fill,
        cueStage: 0,
      }),
    );

    if (kp1) {
      out.push(...makePill(`${prefix}_sp1`, scene.x + 300, scene.y + 42, 246, 62, kp1, accent, subFill, 1));
    }
    if (kp2) {
      out.push(...makePill(`${prefix}_sp2`, scene.x + 300, scene.y + 132, 246, 62, kp2, currentCompileStyleSpec.inkColor, '#ffffff', 2));
    }
    if (calloutNote) {
      out.push(makeCaption(`${prefix}_stat_note`, scene.x + 423, scene.y + 224, `★ ${calloutNote}`, accent, 3, 17));
    }
    return out;
  }

  if (sceneType === 'quote-spotlight') {
    // Expressive narrative quote spotlight: oversized quotes + bold hand-drawn statement + companion illustration
    const quoteBody = wrapText(raw.quoteText?.trim() || `${kp1}${kp2 ? ' — ' + kp2 : ''}`, 24, 3);
    const quoteBox = estimateTextBox(quoteBody, 22);
    const quoteX = scene.x + 196;
    const quoteY = scene.y + 52;

    out.push(
      ...buildBeatVisual(primaryIcon, {
        idPrefix: `${prefix}_q_art`,
        x: scene.x + 14,
        y: scene.y + 48,
        w: 152,
        h: 146,
        stroke: accent,
        fill,
        cueStage: 0,
      }),
      {
        id: `${prefix}_q_open`,
        type: 'text',
        x: quoteX - 18,
        y: quoteY - 36,
        width: 56,
        height: 60,
        angle: 0,
        strokeColor: accent,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 2,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        fontSize: 56,
        text: '“',
        textAlign: 'left',
        role: 'accent',
        cueStage: 0,
        animEffect: 'pop',
      },
      {
        id: `${prefix}_q_bar`,
        type: 'line',
        x: quoteX - 12,
        y: quoteY + 8,
        width: 4,
        height: Math.max(84, quoteBox.height + 16),
        angle: 0,
        points: [
          [0, 0],
          [0, Math.max(84, quoteBox.height + 16)],
        ],
        strokeColor: accent,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 4,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        role: 'accent',
        cueStage: 1,
        animEffect: 'draw',
      },
      {
        id: `${prefix}_q_txt`,
        type: 'text',
        x: quoteX + 6,
        y: quoteY + 6,
        width: Math.min(340, quoteBox.width),
        height: quoteBox.height,
        angle: 0,
        strokeColor: currentCompileStyleSpec.inkColor,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 2,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        fontSize: 22,
        text: quoteBody,
        textAlign: 'left',
        role: 'subtext',
        cueStage: 1,
        animEffect: 'slideUp',
      },
    );

    const attrText = raw.speaker?.trim() || actionLabel || calloutNote || kp2;
    if (attrText) {
      out.push(
        makeCaption(
          `${prefix}_q_speaker`,
          quoteX + 145,
          quoteY + Math.max(100, quoteBox.height + 28),
          `— ${attrText}`,
          accent,
          2,
          17,
        ),
      );
    }
    if (calloutNote && calloutNote !== attrText) {
      out.push(
        ...makePill(`${prefix}_q_note`, scene.centerX - 135, scene.y + 248, 270, 44, calloutNote, accent, fill, 3, {
          dashed: true,
          animEffect: 'pop',
        }),
      );
    }
    return out;
  }

  if (sceneType === 'comic-panel') {
    // Graphic-novel comic frame with illustration on left + elliptical speech bubble on right + bottom caption ribbon
    const panelX = scene.x + 6;
    const panelY = scene.y + 14;
    const panelW = scene.width - 12;
    const panelH = 224;

    out.push(
      {
        id: `${prefix}_panel_frame`,
        type: 'rectangle',
        x: panelX,
        y: panelY,
        width: panelW,
        height: panelH,
        angle: 0,
        strokeColor: currentCompileStyleSpec.inkColor,
        backgroundColor: subFill,
        fillStyle: 'solid',
        strokeWidth: 3.0,
        strokeStyle: 'solid',
        roughness: 1.0,
        fontFamily: 1,
        role: 'node',
        cueStage: 0,
        animEffect: 'draw',
      },
      ...buildBeatVisual(primaryIcon, {
        idPrefix: `${prefix}_comic_char`,
        x: panelX + 20,
        y: panelY + 28,
        w: 174,
        h: 168,
        stroke: accent,
        fill,
        cueStage: 0,
      }),
    );

    // Speech bubble (ellipse + pointer tail)
    const bubX = panelX + 224;
    const bubY = panelY + 26;
    const bubW = 302;
    const bubH = 128;
    const speechText = wrapText(raw.quoteText?.trim() || kp1, 22, 3);
    const speechBox = estimateTextBox(speechText, 17);

    out.push(
      {
        id: `${prefix}_speech_oval`,
        type: 'ellipse',
        x: bubX,
        y: bubY,
        width: bubW,
        height: bubH,
        angle: 0,
        strokeColor: accent,
        backgroundColor: '#ffffff',
        fillStyle: 'solid',
        strokeWidth: 2.5,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        role: 'subcard',
        cueStage: 1,
        animEffect: 'pop',
      },
      {
        id: `${prefix}_speech_tail`,
        type: 'line',
        x: bubX + 18,
        y: bubY + bubH - 22,
        width: 34,
        height: 26,
        angle: 0,
        points: [
          [14, 0],
          [-20, 22],
          [32, 12],
        ],
        strokeColor: accent,
        backgroundColor: '#ffffff',
        fillStyle: 'solid',
        strokeWidth: 2.4,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        role: 'accent',
        cueStage: 1,
        animEffect: 'draw',
      },
      {
        id: `${prefix}_speech_txt`,
        type: 'text',
        x: Math.round(bubX + (bubW - speechBox.width) / 2),
        y: Math.round(bubY + (bubH - speechBox.height) / 2),
        width: speechBox.width,
        height: speechBox.height,
        angle: 0,
        strokeColor: currentCompileStyleSpec.inkColor,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 2,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        fontSize: 17,
        text: speechText,
        textAlign: 'center',
        role: 'subtext',
        cueStage: 1,
        animEffect: 'fade',
      },
    );

    if (kp2) {
      out.push(makeCaption(`${prefix}_comic_sub`, bubX + bubW / 2, bubY + bubH + 14, kp2, accent, 2, 16));
    }

    const ribbonText = calloutNote || actionLabel || raw.title;
    out.push(
      ...makePill(`${prefix}_comic_cap`, scene.centerX - 150, scene.y + 252, 300, 44, ribbonText, accent, fill, 3, {
        angle: -0.02,
        animEffect: 'pop',
      }),
    );
    return out;
  }

  if (sceneType === 'radial-cluster') {
    // ZERO rectangles! Central icon inside dashed orbit + 3 floating elliptical bubbles connected by dotted spokes
    const cx = scene.x + 152;
    const cy = scene.y + 146;
    const ringR = 88;
    out.push(
      {
        id: `${prefix}_orb_ring`,
        type: 'ellipse',
        x: cx - ringR,
        y: cy - ringR,
        width: ringR * 2,
        height: ringR * 2,
        angle: 0,
        strokeColor: accent,
        backgroundColor: fill,
        fillStyle: 'hachure',
        strokeWidth: 2.2,
        strokeStyle: 'dashed',
        roughness: 1.1,
        fontFamily: 1,
        role: 'node',
        cueStage: 0,
        animEffect: 'draw',
      },
      ...buildBeatVisual(primaryIcon, {
        idPrefix: `${prefix}_orb_icon`,
        x: cx - 56,
        y: cy - 52,
        w: 112,
        h: 104,
        stroke: accent,
        fill: '#ffffff',
        cueStage: 0,
      }),
    );

    const nodes = [
      { text: kp1, x: scene.x + 332, y: scene.y + 24, stage: 1, color: accent },
      { text: kp2 || actionLabel || 'Core Factor', x: scene.x + 356, y: scene.y + 124, stage: 2, color: currentCompileStyleSpec.palette.secondary },
      { text: calloutNote || 'Key Result', x: scene.x + 314, y: scene.y + 224, stage: 3, color: currentCompileStyleSpec.palette.success },
    ].filter((n) => n.text && n.text.trim().length > 0);

    nodes.forEach((node, idx) => {
      const bw = 196;
      const bh = 62;
      const wrapped = wrapText(node.text, 18, 2);
      const tbox = estimateTextBox(wrapped, 14);
      out.push(
        makeCurvedArrow(
          `${prefix}_spoke_${idx}`,
          cx + ringR - 6,
          cy + (idx - 1) * 34,
          node.x - 6,
          node.y + bh / 2,
          (idx - 1) * 14,
          node.color,
          node.stage,
          true,
        ),
        {
          id: `${prefix}_bub_${idx}`,
          type: 'ellipse',
          x: node.x,
          y: node.y,
          width: bw,
          height: bh,
          angle: 0,
          strokeColor: node.color,
          backgroundColor: getSubTintForColor(node.color),
          fillStyle: 'solid',
          strokeWidth: 2.1,
          strokeStyle: 'solid',
          roughness: 1.1,
          fontFamily: 1,
          role: 'subcard',
          cueStage: node.stage,
          animEffect: 'pop',
        },
        {
          id: `${prefix}_bub_t_${idx}`,
          type: 'text',
          x: Math.round(node.x + (bw - tbox.width) / 2),
          y: Math.round(node.y + (bh - tbox.height) / 2),
          width: tbox.width,
          height: tbox.height,
          angle: 0,
          strokeColor: currentCompileStyleSpec.inkColor,
          backgroundColor: 'transparent',
          fillStyle: 'hachure',
          strokeWidth: 2,
          strokeStyle: 'solid',
          roughness: 1,
          fontFamily: 1,
          fontSize: 14,
          text: wrapped,
          textAlign: 'center',
          role: 'subtext',
          cueStage: node.stage,
          animEffect: 'fade',
        },
      );
    });
    return out;
  }

  if (sceneType === 'step-ladder') {
    // 3 ascending visual stair steps climbing left-to-right crowned with an icon at the summit
    const items = (raw.diagramItems ?? []).map((d) => d.label).filter(Boolean);
    const s1 = items[0] || kp1 || 'Foundation';
    const s2 = items[1] || kp2 || actionLabel || 'Momentum';
    const s3 = items[2] || calloutNote || 'Breakthrough';
    const steps = [
      { label: s1, x: scene.x + 18, y: scene.y + 188, color: currentCompileStyleSpec.palette.accent, stage: 0 },
      { label: s2, x: scene.x + 184, y: scene.y + 122, color: currentCompileStyleSpec.palette.secondary, stage: 1 },
      { label: s3, x: scene.x + 350, y: scene.y + 56, color: currentCompileStyleSpec.palette.success, stage: 2 },
    ];

    // Climbing stair polyline spine
    out.push({
      id: `${prefix}_stair_spine`,
      type: 'line',
      x: scene.x + 18,
      y: scene.y + 114,
      width: 510,
      height: 142,
      angle: 0,
      points: [
        [0, 142],
        [166, 142],
        [166, 76],
        [332, 76],
        [332, 10],
        [510, 10],
      ],
      strokeColor: accent,
      backgroundColor: 'transparent',
      fillStyle: 'hachure',
      strokeWidth: 3.0,
      strokeStyle: 'solid',
      roughness: 1,
      fontFamily: 1,
      role: 'node',
      cueStage: 0,
      animEffect: 'draw',
    });

    steps.forEach((st, idx) => {
      out.push(
        ...makePill(`${prefix}_rung_${idx}`, st.x + 6, st.y, 162, 54, `${idx + 1}. ${st.label}`, st.color, getSubTintForColor(st.color), st.stage, {
          fontSize: 14,
        }),
      );
    });

    // Summit icon perched above step 1-2 space cleanly at top-left
    out.push(
      ...buildBeatVisual(primaryIcon, {
        idPrefix: `${prefix}_summit_ico`,
        x: scene.x + 42,
        y: scene.y + 16,
        w: 118,
        h: 108,
        stroke: accent,
        fill,
        cueStage: 3,
      }),
    );
    return out;
  }

  if (sceneType === 'vs-battle') {
    // Dramatic split-screen clash with rotated VS diamond in center + illustrated sides
    const objW = 166;
    const objH = 148;
    const leftX = scene.x + 12;
    const rightX = scene.x + scene.width - objW - 12;
    const topY = scene.y + 38;
    const warnCol = currentCompileStyleSpec.palette.warning;
    const winCol = currentCompileStyleSpec.palette.success;

    out.push(
      ...buildBeatVisual(primaryIcon, {
        idPrefix: `${prefix}_vs_l`,
        x: leftX,
        y: topY,
        w: objW,
        h: objH,
        stroke: warnCol,
        fill: getTintForColor(warnCol),
        cueStage: 0,
      }),
      makeCaption(`${prefix}_vs_lc`, leftX + objW / 2, topY + objH + 10, kp1, warnCol, 1, 16),
      // Central VS diamond emblem
      {
        id: `${prefix}_vs_diam`,
        type: 'diamond',
        x: scene.centerX - 38,
        y: topY + 34,
        width: 76,
        height: 76,
        angle: 0,
        strokeColor: accent,
        backgroundColor: fill,
        fillStyle: 'solid',
        strokeWidth: 2.8,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        role: 'badge',
        cueStage: 1,
        animEffect: 'pop',
      },
      {
        id: `${prefix}_vs_txt`,
        type: 'text',
        x: scene.centerX - 24,
        y: topY + 58,
        width: 48,
        height: 28,
        angle: 0,
        strokeColor: accent,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 2,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        fontSize: 22,
        text: 'VS',
        textAlign: 'center',
        role: 'label',
        cueStage: 1,
        animEffect: 'fade',
      },
      ...buildBeatVisual(secondaryIcon, {
        idPrefix: `${prefix}_vs_r`,
        x: rightX,
        y: topY,
        w: objW,
        h: objH,
        stroke: winCol,
        fill: getTintForColor(winCol),
        cueStage: 2,
      }),
      makeCaption(`${prefix}_vs_rc`, rightX + objW / 2, topY + objH + 10, kp2 || actionLabel || 'Winner', winCol, 2, 16),
    );

    if (calloutNote) {
      out.push(
        ...makePill(`${prefix}_vs_verdict`, scene.centerX - 140, scene.y + 252, 280, 44, calloutNote, accent, fill, 3, {
          dashed: true,
          animEffect: 'pop',
        }),
      );
    }
    return out;
  }

  if (
    sceneType === 'bar-chart' ||
    sceneType === 'funnel-diagram' ||
    sceneType === 'comparison-table' ||
    sceneType === 'pyramid-layers'
  ) {
    const rawItems = (raw.diagramItems ?? []).filter((it) => it && typeof it.label === 'string' && it.label.trim().length > 0);
    const fallbackItems: DiagramItem[] =
      rawItems.length >= 2
        ? rawItems
        : sceneType === 'comparison-table'
          ? [
              { label: actionLabel || 'Without Strategy' },
              { label: raw.title },
              { label: kp1 || 'Slow linear effort' },
              { label: kp2 || calloutNote || 'Compounding results' },
            ]
          : [
              { label: kp1 || raw.title, value: 35 },
              { label: kp2 || actionLabel || 'Key Driver', value: 68 },
              { label: calloutNote || 'Outcome', value: 94 },
            ];

    out.push(
      ...buildDataDiagram(sceneType, {
        idPrefix: `${prefix}_diag`,
        x: scene.x + 10,
        y: scene.y + 14,
        w: scene.width - 20,
        h: calloutNote ? 228 : 278,
        accent,
        items: fallbackItems,
      }),
    );

    if (calloutNote) {
      out.push(
        ...makePill(
          `${prefix}_callout`,
          scene.centerX - 135,
          scene.y + 252,
          270,
          44,
          calloutNote,
          accent,
          fill,
          3,
          { dashed: true, angle: -0.015, animEffect: 'pop' },
        ),
      );
    }
    return out;
  }

  if (sceneType === 'hero-showcase') {
    // Large centered hero illustration + radial annotated callout pills left & right
    const heroW = 196;
    const heroH = 176;
    const heroX = Math.round(scene.centerX - heroW / 2);
    const heroY = scene.y + 42;

    out.push(
      ...buildBeatVisual(primaryIcon, {
        idPrefix: `${prefix}_hero`,
        x: heroX,
        y: heroY,
        w: heroW,
        h: heroH,
        stroke: accent,
        fill,
        cueStage: 0,
      }),
    );

    // Left radial annotation (cueStage 1)
    if (kp1) {
      out.push(
        ...makePill(`${prefix}_left_note`, scene.x + 6, scene.y + 84, 152, 54, kp1, accent, subFill, 1),
      );
      out.push(
        makeCurvedArrow(
          `${prefix}_arr_l`,
          scene.x + 162,
          scene.y + 112,
          heroX - 6,
          heroY + 78,
          -14,
          accent,
          1,
          true,
        ),
      );
    }

    // Right radial annotation (cueStage 2)
    if (kp2) {
      out.push(
        ...makePill(
          `${prefix}_right_note`,
          scene.x + scene.width - 158,
          scene.y + 104,
          152,
          54,
          kp2,
          accent,
          subFill,
          2,
        ),
      );
      out.push(
        makeCurvedArrow(
          `${prefix}_arr_r`,
          scene.x + scene.width - 162,
          scene.y + 130,
          heroX + heroW + 6,
          heroY + 96,
          14,
          accent,
          2,
          true,
        ),
      );
    }

    // Optional 3rd keyPoint tucked neatly at top-left/bottom-left for richer visual density
    if (kp3) {
      out.push(
        ...makePill(`${prefix}_extra_note`, scene.x + 6, scene.y + 162, 152, 48, kp3, currentCompileStyleSpec.palette.secondary, getSubTintForColor(currentCompileStyleSpec.palette.secondary), 2, {
          fontSize: 13.5,
        }),
      );
    }

    // Bottom highlight sticker (cueStage 3)
    if (calloutNote) {
      out.push(
        ...makePill(
          `${prefix}_callout`,
          scene.centerX - 125,
          scene.y + 248,
          250,
          44,
          calloutNote,
          accent,
          fill,
          3,
          { dashed: true, angle: -0.02, animEffect: 'pop' },
        ),
      );
    }
    return out;
  }

  if (sceneType === 'ingredients-merge') {
    // Two stacked labeled inputs on left merging via curved arrows into big illustration on right
    const resW = 190;
    const resH = 172;
    const resX = scene.x + scene.width - resW - 18;
    const resY = scene.y + 52;

    // Right target illustration starts establishing (cueStage 0)
    out.push(
      ...buildBeatVisual(primaryIcon, {
        idPrefix: `${prefix}_target`,
        x: resX,
        y: resY,
        w: resW,
        h: resH,
        stroke: accent,
        fill,
        cueStage: 0,
      }),
    );

    // Top-left input + converging arrow (cueStage 1)
    if (kp1) {
      out.push(
        ...makePill(`${prefix}_in1`, scene.x + 12, scene.y + 42, 186, 56, kp1, accent, subFill, 1),
      );
      out.push(
        makeCurvedArrow(
          `${prefix}_merge1`,
          scene.x + 206,
          scene.y + 72,
          resX - 12,
          resY + 58,
          -18,
          accent,
          1,
        ),
      );
    }

    // Bottom-left input + converging arrow (cueStage 2)
    if (kp2) {
      out.push(
        ...makePill(`${prefix}_in2`, scene.x + 12, scene.y + 122, 186, 52, kp2, '#1e1e1e', '#ffffff', 2),
      );
      out.push(
        makeCurvedArrow(
          `${prefix}_merge2`,
          scene.x + 206,
          scene.y + 148,
          resX - 12,
          resY + 106,
          10,
          '#1e1e1e',
          2,
        ),
      );
    }

    // Optional 3rd converging input for richer visual density (cueStage 2)
    if (kp3) {
      out.push(
        ...makePill(`${prefix}_in3`, scene.x + 12, scene.y + 196, 186, 50, kp3, currentCompileStyleSpec.palette.secondary, getSubTintForColor(currentCompileStyleSpec.palette.secondary), 2, {
          fontSize: 13.5,
        }),
      );
      out.push(
        makeCurvedArrow(
          `${prefix}_merge3`,
          scene.x + 206,
          scene.y + 220,
          resX - 12,
          resY + 142,
          20,
          currentCompileStyleSpec.palette.secondary,
          2,
        ),
      );
    }

    // Closing callout pill below result (cueStage 3)
    const footerText = calloutNote || actionLabel || raw.title;
    out.push(
      ...makePill(
        `${prefix}_callout`,
        resX - 24,
        resY + resH + 22,
        234,
        42,
        footerText,
        accent,
        fill,
        3,
        { dashed: true, angle: 0.02, animEffect: 'pop' },
      ),
    );
    return out;
  }

  if (sceneType === 'before-after' || sceneType === 'illustrate-flow') {
    // Left illustrated object -> curved transformation arrow -> Right illustrated object
    const objW = 166;
    const objH = 152;
    const leftX = scene.x + 14;
    const leftY = scene.y + 42;
    const rightX = scene.x + scene.width - objW - 14;
    const rightY = scene.y + 42;

    // Optional soft dashed frame around "before" object in before-after mode
    if (sceneType === 'before-after') {
      out.push({
        id: `${prefix}_before_frame`,
        type: 'rectangle',
        x: leftX - 8,
        y: leftY - 8,
        width: objW + 16,
        height: objH + 54,
        angle: 0,
        strokeColor: '#1e1e1e',
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 1.5,
        strokeStyle: 'dashed',
        roughness: 1,
        fontFamily: 1,
        role: 'node',
        cueStage: 0,
        animEffect: 'draw',
      });
    }

    // Left illustration (cueStage 0)
    out.push(
      ...buildBeatVisual(primaryIcon, {
        idPrefix: `${prefix}_left`,
        x: leftX,
        y: leftY,
        w: objW,
        h: objH,
        stroke: accent,
        fill,
        cueStage: 0,
      }),
    );
    if (kp1) {
      out.push(makeCaption(`${prefix}_cap1`, leftX + objW / 2, leftY + objH + 10, kp1, '#1e1e1e', 1, 16));
    }

    // Center curved action arrow + action label (cueStage 1)
    out.push(
      makeCurvedArrow(
        `${prefix}_mid_arr`,
        leftX + objW + 18,
        leftY + objH / 2,
        rightX - 18,
        rightY + objH / 2,
        -22,
        accent,
        1,
      ),
    );
    if (actionLabel) {
      out.push(
        makeCaption(
          `${prefix}_act_lbl`,
          scene.centerX,
          leftY + objH / 2 - 46,
          actionLabel,
          accent,
          1,
          15,
        ),
      );
    }

    // Right transformed illustration (cueStage 2)
    out.push(
      ...buildBeatVisual(secondaryIcon, {
        idPrefix: `${prefix}_right`,
        x: rightX,
        y: rightY,
        w: objW,
        h: objH,
        stroke: accent === '#e03131' ? '#e03131' : '#2f9e44',
        fill: accent === '#e03131' ? '#fff5f5' : '#ebfbee',
        cueStage: 2,
      }),
    );
    if (kp2) {
      out.push(
        makeCaption(`${prefix}_cap2`, rightX + objW / 2, rightY + objH + 10, kp2, '#1e1e1e', 2, 16),
      );
    }

    // Bottom highlight tip pill (cueStage 3)
    if (calloutNote) {
      out.push(
        ...makePill(
          `${prefix}_callout`,
          scene.centerX - 135,
          scene.y + 256,
          270,
          44,
          calloutNote,
          accent,
          fill,
          3,
          { dashed: true, angle: -0.02, animEffect: 'pop' },
        ),
      );
    }
    return out;
  }

  if (sceneType === 'decision-branch') {
    // Left illustrated gate/icon branching into two colored outcome cards on right
    const iconW = 166;
    const iconH = 156;
    const ix = scene.x + 16;
    const iy = scene.y + 62;

    out.push(
      ...buildBeatVisual(primaryIcon, {
        idPrefix: `${prefix}_gate`,
        x: ix,
        y: iy,
        w: iconW,
        h: iconH,
        stroke: accent,
        fill,
        cueStage: 0,
      }),
    );

    const cardX = scene.x + 296;
    const cardW = 248;

    if (kp1) {
      out.push(makeCurvedArrow(`${prefix}_br1`, ix + iconW + 14, iy + 56, cardX - 12, scene.y + 68, -16, '#2f9e44', 1));
      out.push(...makePill(`${prefix}_opt1`, cardX, scene.y + 38, cardW, 64, `✓ ${kp1}`, '#2f9e44', '#ebfbee', 1));
    }
    if (kp2) {
      out.push(makeCurvedArrow(`${prefix}_br2`, ix + iconW + 14, iy + 106, cardX - 12, scene.y + 178, 16, '#e03131', 2));
      out.push(...makePill(`${prefix}_opt2`, cardX, scene.y + 148, cardW, 64, `→ ${kp2}`, accent, subFill, 2));
    }
    if (calloutNote) {
      out.push(
        ...makePill(
          `${prefix}_callout`,
          scene.centerX - 130,
          scene.y + 248,
          260,
          44,
          calloutNote,
          accent,
          fill,
          3,
          { dashed: true, animEffect: 'pop' },
        ),
      );
    }
    return out;
  }

  // 'spotlight-card': Rich drawn illustration on left + crisp editorial whiteboard note card on right
  const artW = 186;
  const artH = 172;
  const artX = scene.x + 12;
  const artY = scene.y + 52;

  out.push(
    ...buildBeatVisual(primaryIcon, {
      idPrefix: `${prefix}_art`,
      x: artX,
      y: artY,
      w: artW,
      h: artH,
      stroke: accent,
      fill,
      cueStage: 0,
    }),
  );

  const cardX = scene.x + 224;
  const cardY = scene.y + 32;
  const cardW = 324;
  const cardH = 198;

  out.push({
    id: `${prefix}_card_bg`,
    type: 'rectangle',
    x: cardX,
    y: cardY,
    width: cardW,
    height: cardH,
    angle: 0,
    strokeColor: accent,
    backgroundColor: subFill,
    fillStyle: 'hachure',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    fontFamily: 1,
    role: 'node',
    cueStage: 0,
    animEffect: 'draw',
  });

  if (kp3) {
    // 3 crisp stacked takeaways inside the card
    if (kp1) {
      out.push(...makePill(`${prefix}_pt1`, cardX + 16, cardY + 16, cardW - 32, 48, kp1, accent, '#ffffff', 1, { fontSize: 14 }));
    }
    if (kp2) {
      out.push(...makePill(`${prefix}_pt2`, cardX + 16, cardY + 74, cardW - 32, 48, kp2, '#1e1e1e', '#ffffff', 2, { fontSize: 14 }));
    }
    out.push(...makePill(`${prefix}_pt3`, cardX + 16, cardY + 132, cardW - 32, 48, kp3, currentCompileStyleSpec.palette.secondary, '#ffffff', 2, { fontSize: 14 }));
  } else {
    if (kp1) {
      out.push(
        ...makePill(`${prefix}_pt1`, cardX + 18, cardY + 26, cardW - 36, 56, kp1, accent, '#ffffff', 1),
      );
    }
    if (kp2) {
      out.push(
        ...makePill(`${prefix}_pt2`, cardX + 18, cardY + 104, cardW - 36, 56, kp2, '#1e1e1e', '#ffffff', 2),
      );
    }
  }
  if (calloutNote) {
    out.push(
      ...makePill(
        `${prefix}_callout`,
        scene.centerX - 128,
        scene.y + 252,
        256,
        44,
        calloutNote,
        accent,
        fill,
        3,
        { dashed: true, angle: -0.02, animEffect: 'pop' },
      ),
    );
  }

  return out;
}

function getElementBounds(el: ElementSkeleton): { minX: number; minY: number; maxX: number; maxY: number } {
  if ((el.type === 'line' || el.type === 'arrow') && el.points && el.points.length >= 2) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [px, py] of el.points) {
      minX = Math.min(minX, el.x + px);
      minY = Math.min(minY, el.y + py);
      maxX = Math.max(maxX, el.x + px);
      maxY = Math.max(maxY, el.y + py);
    }
    return { minX, minY, maxX, maxY };
  }
  return {
    minX: el.x,
    minY: el.y,
    maxX: el.x + el.width,
    maxY: el.y + el.height,
  };
}

function computeBeatFocusShots(
  elements: readonly ElementSkeleton[],
  scene: ScenePlacement,
  isFirstBeat: boolean,
  formatSpec: VideoFormatSpec,
): FocusShot[] {
  const shots: FocusShot[] = [];
  const artElements = elements.filter(
    (el) =>
      !el.id?.includes('_banner_') &&
      !el.id?.includes('_cycle_center_') &&
      !el.id?.endsWith('_conn_label') &&
      el.role !== 'connector',
  );
  const camW = formatSpec.cameraWidth;
  const camH = formatSpec.cameraHeight;
  const isPortrait = camH > camW;

  const computeShotFor = (
    subset: readonly ElementSkeleton[],
    cueStage: number,
    maxZoom: number,
    minZoom: number,
  ): FocusShot | null => {
    if (subset.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const el of subset) {
      const b = getElementBounds(el);
      minX = Math.min(minX, b.minX);
      minY = Math.min(minY, b.minY);
      maxX = Math.max(maxX, b.maxX);
      maxY = Math.max(maxY, b.maxY);
    }
    if (!Number.isFinite(minX)) return null;

    const padX = isPortrait ? 90 : 150;
    const padY = isPortrait ? 180 : 120;
    const boxW = maxX - minX + padX * 2;
    const boxH = maxY - minY + padY * 2;
    const fitZoom = Math.min(camW / boxW, camH / boxH);
    const zoom = Number(clamp(fitZoom, minZoom, maxZoom).toFixed(3));

    return {
      cueStage,
      centerX: Math.round((minX + maxX) / 2),
      centerY: Math.round((minY + maxY) / 2),
      zoom,
    };
  };

  const fullMinZoom = isPortrait ? 0.88 : 1.02;
  const fullMaxZoom = isPortrait ? 1.08 : 1.22;
  const closeMinZoom = isPortrait ? 0.96 : 1.26;
  const closeMaxZoom = isPortrait ? 1.32 : 1.62;

  // Stage 0: Establishing frame
  const stage0Els = artElements.filter((e) => (e.cueStage ?? 0) === 0);
  const establishShot = isFirstBeat
    ? {
        cueStage: 0,
        centerX: Math.round(scene.centerX + (isPortrait ? 0 : 85)),
        centerY: Math.round(scene.centerY - (isPortrait ? 35 : 50)),
        zoom: isPortrait ? 0.95 : 1.06,
      }
    : computeShotFor(stage0Els.length > 0 ? stage0Els : artElements, 0, isPortrait ? 1.12 : 1.32, isPortrait ? 0.92 : 1.08);
  if (establishShot) shots.push(establishShot);

  // Stage 1: Close-up zoom onto first spoken illustration/callout
  const stage1Els = artElements.filter((e) => e.cueStage === 1);
  const shot1 = computeShotFor(stage1Els, 1, closeMaxZoom, closeMinZoom);
  if (shot1) shots.push(shot1);

  // Stage 2: Smooth glide & close-up onto second spoken illustration/callout
  const stage2Els = artElements.filter((e) => e.cueStage === 2);
  const shot2 = computeShotFor(stage2Els, 2, closeMaxZoom, closeMinZoom);
  if (shot2) shots.push(shot2);

  // Stage 3: Pull back to frame the full completed illustrated scene
  const shot3 = computeShotFor(artElements, 3, fullMaxZoom, fullMinZoom);
  if (shot3) shots.push(shot3);

  return shots;
}

function remapColorForDarkChalkboard(color: string, isFill: boolean, styleSpec: StyleSpec): string {
  const c = color.trim().toLowerCase();
  if (!c || c === 'transparent') return 'transparent';
  const df = styleSpec.darkFills;
  const pal = styleSpec.palette;
  if (isFill && df) {
    if (['#ffffff', '#f8f9fa', '#fafaf9'].includes(c)) return df.primary;
    if (['#e7f5ff', '#f3f9ff', '#d0ebff'].includes(c)) return df.accent;
    if (['#f3f0ff', '#f8f5ff'].includes(c)) return df.secondary;
    if (['#ebfbee', '#f4fcf5', '#d3f9d8'].includes(c)) return df.success;
    if (['#fff5f5', '#fff9f9', '#ffe3e3'].includes(c)) return df.warning;
    if (['#fff9db', '#fffbeb', '#ffe8cc'].includes(c)) return df.highlight;
    // Any other very light pastel fill -> deep dark slate tint
    const m = /^#([0-9a-f]{6})$/.exec(c);
    if (m) {
      const num = Number.parseInt(m[1], 16);
      const lum = ((num >> 16) & 255) * 0.3 + ((num >> 8) & 255) * 0.59 + (num & 255) * 0.11;
      if (lum > 165) return df.primary;
    }
    return color;
  }
  // Stroke / Text remapping onto bright chalk palette
  if (['#1e1e1e', '#0f172a', '#24201c', '#18181b', '#292524', '#1e293b'].includes(c)) return pal.primary;
  if (c === '#1971c2') return pal.accent;
  if (c === '#7048e8') return pal.secondary;
  if (c === '#2f9e44') return pal.success;
  if (c === '#e03131') return pal.warning;
  if (c === '#f08c00') return pal.highlight;
  return color;
}

function applyPresentationStylePass(
  elements: ElementSkeleton[],
  styleSpec: StyleSpec,
): ElementSkeleton[] {
  return elements.map((el) => {
    if (el.type === 'image') return el;
    const strokeColor = styleSpec.isDark
      ? remapColorForDarkChalkboard(el.strokeColor, false, styleSpec)
      : el.strokeColor;
    const backgroundColor = styleSpec.isDark
      ? remapColorForDarkChalkboard(el.backgroundColor, true, styleSpec)
      : el.backgroundColor;
    const strokeWidth =
      el.type === 'text'
        ? el.strokeWidth
        : Number(
            Math.max(
              1.4,
              (el.strokeWidth ?? 2) * (styleSpec.id === 'comic-storyboard' ? 1.18 : 1.0),
            ).toFixed(2),
          );
    return {
      ...el,
      strokeColor,
      backgroundColor,
      strokeWidth,
      roughness: el.type === 'text' ? el.roughness : styleSpec.roughness,
    };
  });
}

function buildStyledBeatHeader(
  prefix: string,
  beatNum: number,
  rawTitle: string,
  scene: ScenePlacement,
  accent: AccentColor,
  styleSpec: StyleSpec,
): ElementSkeleton[] {
  const out: ElementSkeleton[] = [];
  const stepTitle = wrapText(rawTitle, 30, 1);
  const stepTitleBox = estimateTextBox(stepTitle, 23);
  const badgeX = scene.x + 8;
  const badgeY = scene.y - 50;
  let titleOffsetX = 48;

  if (styleSpec.badgeStyle === 'numeral') {
    // Editorial Sketch: bold clean handwritten "01." numeral — NO circle box!
    const numStr = `${String(beatNum).padStart(2, '0')}.`;
    const numBox = estimateTextBox(numStr, 26);
    out.push({
      id: `${prefix}_badge_text`,
      type: 'text',
      x: badgeX,
      y: badgeY + 1,
      width: numBox.width,
      height: numBox.height,
      angle: 0,
      strokeColor: accent,
      backgroundColor: 'transparent',
      fillStyle: 'hachure',
      strokeWidth: 2,
      strokeStyle: 'solid',
      roughness: 1,
      fontFamily: 1,
      fontSize: 26,
      text: numStr,
      textAlign: 'left',
      role: 'badge',
      cueStage: 0,
      animEffect: 'pop',
    });
    titleOffsetX = numBox.width + 8;
  } else if (styleSpec.badgeStyle === 'act-stamp') {
    // Comic Storyboard: bold tilted "ACT 1" stamp plaque
    const stampW = 74;
    const stampH = 34;
    const label = `ACT ${beatNum}`;
    const lb = estimateTextBox(label, 15);
    out.push(
      {
        id: `${prefix}_badge_shape`,
        type: 'rectangle',
        x: badgeX,
        y: badgeY + 1,
        width: stampW,
        height: stampH,
        angle: -0.04,
        strokeColor: styleSpec.inkColor,
        backgroundColor: getTintForColor(accent),
        fillStyle: 'solid',
        strokeWidth: 2.8,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        role: 'badge',
        cueStage: 0,
        animEffect: 'pop',
      },
      {
        id: `${prefix}_badge_text`,
        type: 'text',
        x: Math.round(badgeX + (stampW - lb.width) / 2),
        y: Math.round(badgeY + 1 + (stampH - lb.height) / 2),
        width: lb.width,
        height: lb.height,
        angle: -0.04,
        strokeColor: accent,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 2,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        fontSize: 15,
        text: label,
        textAlign: 'center',
        role: 'label',
        cueStage: 0,
        animEffect: 'fade',
      },
    );
    titleOffsetX = stampW + 14;
  } else if (styleSpec.badgeStyle === 'square-bracket') {
    // Blueprint Tech: sharp square module "[01]"
    const sqW = 46;
    const sqH = 34;
    const label = String(beatNum).padStart(2, '0');
    const lb = estimateTextBox(label, 16);
    out.push(
      {
        id: `${prefix}_badge_shape`,
        type: 'rectangle',
        x: badgeX,
        y: badgeY + 1,
        width: sqW,
        height: sqH,
        angle: 0,
        strokeColor: accent,
        backgroundColor: getTintForColor(accent),
        fillStyle: 'cross-hatch',
        strokeWidth: 2.0,
        strokeStyle: 'dashed',
        roughness: 0.45,
        fontFamily: 1,
        role: 'badge',
        cueStage: 0,
        animEffect: 'pop',
      },
      {
        id: `${prefix}_badge_text`,
        type: 'text',
        x: Math.round(badgeX + (sqW - lb.width) / 2),
        y: Math.round(badgeY + 1 + (sqH - lb.height) / 2),
        width: lb.width,
        height: lb.height,
        angle: 0,
        strokeColor: accent,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 2,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        fontSize: 16,
        text: label,
        textAlign: 'center',
        role: 'label',
        cueStage: 0,
        animEffect: 'fade',
      },
    );
    titleOffsetX = sqW + 14;
  } else if (styleSpec.badgeStyle === 'diamond') {
    // Organic Mindmap: rotated diamond milestone badge
    const dSize = 38;
    const label = String(beatNum);
    const lb = estimateTextBox(label, 16);
    out.push(
      {
        id: `${prefix}_badge_shape`,
        type: 'diamond',
        x: badgeX,
        y: badgeY,
        width: dSize,
        height: dSize,
        angle: 0,
        strokeColor: accent,
        backgroundColor: getTintForColor(accent),
        fillStyle: 'solid',
        strokeWidth: 2.1,
        strokeStyle: 'solid',
        roughness: 1.2,
        fontFamily: 1,
        role: 'badge',
        cueStage: 0,
        animEffect: 'pop',
      },
      {
        id: `${prefix}_badge_text`,
        type: 'text',
        x: Math.round(badgeX + (dSize - lb.width) / 2),
        y: Math.round(badgeY + (dSize - lb.height) / 2) + 1,
        width: lb.width,
        height: lb.height,
        angle: 0,
        strokeColor: accent,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 2,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        fontSize: 16,
        text: label,
        textAlign: 'center',
        role: 'label',
        cueStage: 0,
        animEffect: 'fade',
      },
    );
    titleOffsetX = dSize + 12;
  } else if (styleSpec.badgeStyle === 'ribbon') {
    // Infographic Magazine: solid bold ribbon pill + title
    const ribW = 42;
    const ribH = 34;
    const label = `#${beatNum}`;
    const lb = estimateTextBox(label, 16);
    out.push(
      {
        id: `${prefix}_badge_shape`,
        type: 'rectangle',
        x: badgeX,
        y: badgeY + 1,
        width: ribW,
        height: ribH,
        angle: 0,
        strokeColor: accent,
        backgroundColor: getTintForColor(accent),
        fillStyle: 'solid',
        strokeWidth: 2.2,
        strokeStyle: 'solid',
        roughness: 0.7,
        fontFamily: 1,
        role: 'badge',
        cueStage: 0,
        animEffect: 'pop',
      },
      {
        id: `${prefix}_badge_text`,
        type: 'text',
        x: Math.round(badgeX + (ribW - lb.width) / 2),
        y: Math.round(badgeY + 1 + (ribH - lb.height) / 2),
        width: lb.width,
        height: lb.height,
        angle: 0,
        strokeColor: accent,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 2,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        fontSize: 16,
        text: label,
        textAlign: 'center',
        role: 'label',
        cueStage: 0,
        animEffect: 'fade',
      },
    );
    titleOffsetX = ribW + 12;
  } else {
    // Chalk Circle (chalkboard-lecture)
    const badgeSize = 36;
    const badgeText = String(beatNum);
    const badgeTextBox = estimateTextBox(badgeText, 17);
    out.push(
      {
        id: `${prefix}_badge_shape`,
        type: 'ellipse',
        x: badgeX,
        y: badgeY,
        width: badgeSize,
        height: badgeSize,
        angle: 0,
        strokeColor: accent,
        backgroundColor: getTintForColor(accent),
        fillStyle: 'hachure',
        strokeWidth: 2.2,
        strokeStyle: 'solid',
        roughness: 1.1,
        fontFamily: 1,
        role: 'badge',
        cueStage: 0,
        animEffect: 'pop',
      },
      {
        id: `${prefix}_badge_text`,
        type: 'text',
        x: Math.round(badgeX + (badgeSize - badgeTextBox.width) / 2),
        y: Math.round(badgeY + (badgeSize - badgeTextBox.height) / 2) + 1,
        width: badgeTextBox.width,
        height: badgeTextBox.height,
        angle: 0,
        strokeColor: accent,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 2,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        fontSize: 17,
        text: badgeText,
        textAlign: 'center',
        role: 'label',
        cueStage: 0,
        animEffect: 'fade',
      },
    );
    titleOffsetX = badgeSize + 12;
  }

  out.push({
    id: `${prefix}_scene_heading`,
    type: 'text',
    x: badgeX + titleOffsetX,
    y: badgeY + 4,
    width: stepTitleBox.width,
    height: stepTitleBox.height,
    angle: 0,
    strokeColor: accent,
    backgroundColor: 'transparent',
    fillStyle: 'hachure',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    fontFamily: 1,
    fontSize: 23,
    text: stepTitle,
    textAlign: 'left',
    role: 'label',
    cueStage: 0,
    animEffect: 'slideUp',
  });

  return out;
}

function compileStoryboardFromDraft(
  topic: string,
  provider: string,
  draft: RawStoryboardDraft,
  extras?: {
    outputRoot?: string;
    brandKit?: ResolvedBrandKit;
    sourceVideo?: SourceVideo;
    viralBrief?: ViralContentBrief;
    presentationStyle?: PresentationStyle;
    layoutModeOverride?: LayoutMode;
    videoType?: VideoType;
    videoFormat?: VideoFormat;
    language?: VideoLanguage;
    targetDurationSec?: number;
  },
): Storyboard {
  refreshActiveDynamicAssets(extras?.outputRoot);
  const brandKit = extras?.brandKit;
  const videoType: VideoType = extras?.videoType || 'whiteboard';
  const formatSpec = getVideoFormatSpec(extras?.videoFormat);
  const language: VideoLanguage = extras?.language || 'en';
  const targetDurationSec = extras?.targetDurationSec || 90;
  const presentationStyle: PresentationStyle =
    extras?.presentationStyle && (PRESENTATION_STYLES as readonly string[]).includes(extras.presentationStyle)
      ? extras.presentationStyle
      : draft.presentationStyle && (PRESENTATION_STYLES as readonly string[]).includes(draft.presentationStyle)
        ? draft.presentationStyle
        : 'editorial-sketch';

  const styleSpec = PRESENTATION_STYLE_SPECS[presentationStyle];
  currentCompileStyleSpec = styleSpec;

  const hasCustomBrandBg =
    Boolean(brandKit) && brandKit!.theme.backgroundColor.toLowerCase() !== '#ffffff';
  const canvasBackground = hasCustomBrandBg
    ? brandKit!.theme.backgroundColor
    : styleSpec.canvasBackground;
  const effectiveStyleSpec: StyleSpec = hasCustomBrandBg
    ? { ...styleSpec, isDark: false, canvasBackground }
    : styleSpec;
  currentCompileStyleSpec = effectiveStyleSpec;

  const brandAccent = brandKit?.theme.accentColor || effectiveStyleSpec.palette.accent;
  const brandSuccess = brandKit?.theme.successColor || effectiveStyleSpec.palette.success;
  const layoutMode = extras?.layoutModeOverride ?? sanitizeLayoutMode(draft.layoutMode);
  const { placements, bannerX, bannerY, cycleCenter } = computeDynamicScenePlacements(
    draft.beats.length,
    layoutMode,
  );

  // Resolve uploaded custom assets onto beats (respecting AI choices + auto-placing unassigned active assets)
  const assetById = new Map<string, ResolvedBrandAsset>();
  for (const a of brandKit?.activeAssets ?? []) {
    assetById.set(a.id, a);
  }
  const beatAssetByIndex = new Map<number, ResolvedBrandAsset>();
  const assignedAssetIds = new Set<string>();

  draft.beats.forEach((b, idx) => {
    if (b.assetId && assetById.has(b.assetId)) {
      beatAssetByIndex.set(idx, assetById.get(b.assetId)!);
      assignedAssetIds.add(b.assetId);
    }
  });

  // Auto-weave up to 2 unassigned active assets so uploaded visual/promo assets reliably appear
  const unassigned = (brandKit?.activeAssets ?? []).filter((a) => !assignedAssetIds.has(a.id));
  for (const asset of unassigned.slice(0, 2)) {
    const preferredIndices =
      asset.role === 'promo'
        ? [draft.beats.length - 1, Math.max(0, draft.beats.length - 2), 1]
        : [Math.floor(draft.beats.length / 2), Math.max(1, draft.beats.length - 2), 1];
    const targetIdx = preferredIndices.find(
      (idx) => idx >= 0 && idx < draft.beats.length && !beatAssetByIndex.has(idx),
    );
    if (targetIdx !== undefined) {
      beatAssetByIndex.set(targetIdx, asset);
      assignedAssetIds.add(asset.id);
    }
  }

  const beats: StoryboardBeat[] = draft.beats.map((raw, index) => {
    const scene = placements[index];
    const beatNum = index + 1;
    const prefix = `beat_${String(beatNum).padStart(2, '0')}`;
    const accent = sanitizeStrokeColor(raw.accentColor, brandKit);
    const styledAccent = effectiveStyleSpec.isDark
      ? remapColorForDarkChalkboard(accent, false, effectiveStyleSpec)
      : brandKit
        ? accent
        : (() => {
            const c = accent.toLowerCase();
            if (c === '#1e1e1e') return effectiveStyleSpec.palette.primary;
            if (c === '#1971c2') return effectiveStyleSpec.palette.accent;
            if (c === '#7048e8') return effectiveStyleSpec.palette.secondary;
            if (c === '#2f9e44') return effectiveStyleSpec.palette.success;
            if (c === '#e03131') return effectiveStyleSpec.palette.warning;
            if (c === '#f08c00') return effectiveStyleSpec.palette.highlight;
            return accent;
          })();
    const shape = sanitizeNodeShape(raw.nodeShape);
    const size = sanitizeNodeSize(raw.nodeSize, index);
    const beatAsset = beatAssetByIndex.get(index);
    const sceneType = beatAsset ? 'asset-showcase' : sanitizeSceneType(raw.sceneType, index);
    const elements: ElementSkeleton[] = [];

    // Beat 1 opening whiteboard banner (+ optional Brand Logo & Source Video attribution)
    if (index === 0) {
      const titleText = wrapText(draft.title, 42, 2);
      const titleSize = 40;
      const titleBox = estimateTextBox(titleText, titleSize);

      let titleStartX = bannerX;
      if (brandKit?.logo) {
        const logoEl = buildFittedImageElement(
          `${prefix}_banner_logo`,
          brandKit.logo,
          bannerX,
          bannerY - 6,
          84,
          64,
          'brand_logo',
          0,
        );
        elements.push(logoEl);
        titleStartX = bannerX + logoEl.width + 18;
      }

      elements.push({
        id: `${prefix}_banner_title`,
        type: 'text',
        x: titleStartX,
        y: bannerY,
        width: titleBox.width,
        height: titleBox.height,
        angle: 0,
        strokeColor: brandAccent,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 2,
        strokeStyle: 'solid',
        roughness: 1,
        fontFamily: 1,
        fontSize: titleSize,
        text: titleText,
        textAlign: 'left',
        role: 'header',
        cueStage: 0,
        animEffect: 'fade',
      });

      const subtitleParts: string[] = [];
      if (brandKit?.theme.brandName.trim()) {
        subtitleParts.push(brandKit.theme.brandName.trim());
      }
      if (extras?.sourceVideo?.channel) {
        subtitleParts.push(`Breakdown of ${extras.sourceVideo.channel}`);
      }

      const underlineY = bannerY + titleBox.height + 10;
      const totalBannerW = titleStartX - bannerX + titleBox.width;
      const underlineW = Math.min(940, Math.max(400, totalBannerW + 30));

      if (effectiveStyleSpec.bannerStyle === 'comic-banner') {
        elements.unshift({
          id: `${prefix}_banner_plaque`,
          type: 'rectangle',
          x: bannerX - 18,
          y: bannerY - 14,
          width: underlineW + 24,
          height: titleBox.height + 28,
          angle: -0.01,
          strokeColor: effectiveStyleSpec.inkColor,
          backgroundColor: getTintForColor(brandAccent),
          fillStyle: 'solid',
          strokeWidth: 3.2,
          strokeStyle: 'solid',
          roughness: 1,
          fontFamily: 1,
          role: 'header',
          cueStage: 0,
          animEffect: 'draw',
        });
      } else if (effectiveStyleSpec.bannerStyle === 'blueprint-box') {
        elements.unshift({
          id: `${prefix}_banner_plaque`,
          type: 'rectangle',
          x: bannerX - 16,
          y: bannerY - 12,
          width: underlineW + 20,
          height: titleBox.height + 26,
          angle: 0,
          strokeColor: brandAccent,
          backgroundColor: getSubTintForColor(brandAccent),
          fillStyle: 'cross-hatch',
          strokeWidth: 2,
          strokeStyle: 'dashed',
          roughness: 0.45,
          fontFamily: 1,
          role: 'header',
          cueStage: 0,
          animEffect: 'draw',
        });
      } else if (effectiveStyleSpec.bannerStyle === 'editorial-bar') {
        elements.push({
          id: `${prefix}_banner_bar`,
          type: 'rectangle',
          x: bannerX - 16,
          y: bannerY + 2,
          width: 8,
          height: titleBox.height + 4,
          angle: 0,
          strokeColor: brandAccent,
          backgroundColor: brandAccent,
          fillStyle: 'solid',
          strokeWidth: 2,
          strokeStyle: 'solid',
          roughness: 0.6,
          fontFamily: 1,
          role: 'header',
          cueStage: 0,
          animEffect: 'pop',
        });
      } else {
        elements.push({
          id: `${prefix}_banner_underline`,
          type: 'line',
          x: bannerX,
          y: underlineY,
          width: underlineW,
          height: 8,
          angle: 0,
          points: [
            [0, 2],
            [Math.round(underlineW * 0.5), -3],
            [underlineW, 2],
          ],
          strokeColor: brandAccent,
          backgroundColor: 'transparent',
          fillStyle: 'hachure',
          strokeWidth: 3,
          strokeStyle: 'solid',
          roughness: 1,
          fontFamily: 1,
          role: 'header',
          cueStage: 0,
          animEffect: 'draw',
        });
      }

      if (subtitleParts.length > 0) {
        const subText = subtitleParts.join('  •  ').slice(0, 68);
        const subBox = estimateTextBox(subText, 16);
        elements.push({
          id: `${prefix}_banner_subtitle`,
          type: 'text',
          x: titleStartX,
          y: underlineY + 12,
          width: subBox.width,
          height: subBox.height,
          angle: 0,
          strokeColor: brandKit?.theme.primaryColor || '#1e1e1e',
          backgroundColor: 'transparent',
          fillStyle: 'hachure',
          strokeWidth: 2,
          strokeStyle: 'solid',
          roughness: 1,
          fontFamily: 1,
          fontSize: 16,
          text: subText,
          textAlign: 'left',
          role: 'header',
          cueStage: 0,
          animEffect: 'fade',
        });
      }

      // Central flywheel hub emblem for cycle-loop boards
      if (cycleCenter) {
        const hubR = 165;
        const hubLabel = wrapText(draft.title, 20, 2);
        const hubBox = estimateTextBox(hubLabel, 22);
        elements.push(
          {
            id: `${prefix}_cycle_center_ring`,
            type: 'ellipse',
            x: cycleCenter.x - hubR,
            y: cycleCenter.y - hubR,
            width: hubR * 2,
            height: hubR * 2,
            angle: 0,
            strokeColor: brandAccent,
            backgroundColor: getTintForColor(brandAccent),
            fillStyle: 'hachure',
            strokeWidth: 2.4,
            strokeStyle: 'dashed',
            roughness: 1,
            fontFamily: 1,
            role: 'accent',
            cueStage: 0,
            animEffect: 'draw',
          },
          ...(brandKit?.logo
            ? [
                buildFittedImageElement(
                  `${prefix}_cycle_center_logo`,
                  brandKit.logo,
                  cycleCenter.x - 56,
                  cycleCenter.y - 118,
                  112,
                  96,
                  'brand_logo',
                  0,
                ),
              ]
            : buildIllustration('flywheel', {
                idPrefix: `${prefix}_cycle_center_icon`,
                x: cycleCenter.x - 56,
                y: cycleCenter.y - 118,
                w: 112,
                h: 102,
                stroke: brandAccent,
                fill: '#ffffff',
                cueStage: 0,
              })),
          {
            id: `${prefix}_cycle_center_title`,
            type: 'text',
            x: Math.round(cycleCenter.x - hubBox.width / 2),
            y: cycleCenter.y + 4,
            width: hubBox.width,
            height: hubBox.height,
            angle: 0,
            strokeColor: brandAccent,
            backgroundColor: 'transparent',
            fillStyle: 'hachure',
            strokeWidth: 2,
            strokeStyle: 'solid',
            roughness: 1,
            fontFamily: 1,
            fontSize: 22,
            text: hubLabel,
            textAlign: 'center',
            role: 'header',
            cueStage: 0,
            animEffect: 'fade',
          },
        );
      }
    }

    // Style-specific chapter header (numeral, comic ACT stamp, blueprint bracket, ribbon, diamond, or chalk circle)
    elements.push(...buildStyledBeatHeader(prefix, beatNum, raw.title, scene, styledAccent, effectiveStyleSpec));

    // Compose rich multi-stroke illustrated scene (or framed Brand Kit asset showcase)
    elements.push(...composeIllustratedScene(raw, scene, prefix, styledAccent, sceneType, beatAsset));

    // Optional branded promo strip on final beat when Brand Kit promo outro is active
    if (
      index === draft.beats.length - 1 &&
      brandKit?.theme.includePromoOutro &&
      (brandKit.theme.brandName.trim() || brandKit.theme.tagline.trim())
    ) {
      const promoText = [brandKit.theme.brandName.trim(), brandKit.theme.tagline.trim()]
        .filter(Boolean)
        .join(' — ');
      const promoY = scene.y + 308;
      elements.push(
        ...makePill(
          `${prefix}_brand_promo`,
          scene.centerX - 185,
          promoY,
          370,
          44,
          promoText,
          brandAccent,
          getTintForColor(brandAccent),
          3,
          { fontSize: 15, animEffect: 'pop' },
        ),
      );
      if (brandKit.logo) {
        elements.push(
          buildFittedImageElement(
            `${prefix}_brand_promo_logo`,
            brandKit.logo,
            scene.centerX - 242,
            promoY - 2,
            48,
            48,
            'brand_logo',
            3,
          ),
        );
      }
    }

    // Sweeping hand-drawn curved connector arrow from previous scene
    let connectorArrow: ConnectorArrow | null = null;
    if (scene.connectFromIndex >= 0) {
      const built = buildSweepingConnector(
        placements[scene.connectFromIndex],
        scene,
        draft.beats[scene.connectFromIndex].beatId,
        index,
        styledAccent,
        raw.connectorLabel,
      );
      connectorArrow = {
        ...built.arrow,
        strokeColor: effectiveStyleSpec.isDark
          ? remapColorForDarkChalkboard(built.arrow.strokeColor, false, effectiveStyleSpec)
          : built.arrow.strokeColor,
        roughness: effectiveStyleSpec.roughness,
      };
      if (built.labelElement) {
        elements.push(built.labelElement);
      }
    }

    // For cycle-loop boards, draw a bold closing return arrow from final beat -> Beat 1
    if (layoutMode === 'cycle-loop' && index === draft.beats.length - 1 && draft.beats.length >= 4) {
      const closing = buildSweepingConnector(
        scene,
        placements[0],
        raw.beatId || prefix,
        index + 1,
        brandSuccess,
        raw.actionLabel || 'Repeats & Compounds ↻',
      );
      elements.push({
        id: `${prefix}_cycle_close_arrow`,
        type: 'arrow',
        x: closing.arrow.x,
        y: closing.arrow.y,
        width: closing.arrow.width,
        height: closing.arrow.height,
        angle: 0,
        points: closing.arrow.points,
        strokeColor: brandSuccess,
        backgroundColor: 'transparent',
        fillStyle: 'hachure',
        strokeWidth: 2.8,
        strokeStyle: 'dashed',
        roughness: 1,
        fontFamily: 1,
        role: 'connector',
        cueStage: 3,
        animEffect: 'draw',
      });
      if (closing.labelElement) {
        elements.push({
          ...closing.labelElement,
          id: `${prefix}_cycle_close_label`,
          role: 'connector',
          cueStage: 3,
        });
      }
    }

    const styledElements = applyPresentationStylePass(elements, effectiveStyleSpec);
    const focusShots = computeBeatFocusShots(styledElements, scene, index === 0, formatSpec);
    const primaryShot = focusShots[0] ?? {
      centerX: scene.centerX,
      centerY: scene.centerY,
      zoom: 1.15,
    };

    return {
      beatId: raw.beatId || `beat_${String(beatNum).padStart(2, '0')}`,
      title: raw.title,
      narration: raw.narration.trim(),
      accentColor: styledAccent,
      nodeShape: shape,
      nodeSize: size,
      visualStyle: 'illustrated' as VisualStyle,
      sceneType,
      primaryIcon: preserveOrSanitizeIcon(raw.primaryIcon),
      secondaryIcon: raw.secondaryIcon ? preserveOrSanitizeIcon(raw.secondaryIcon) : undefined,
      githubIcon: raw.githubIcon?.trim() || undefined,
      secondaryGithubIcon: raw.secondaryGithubIcon?.trim() || undefined,
      highlightPhrase: raw.highlightPhrase?.trim() || undefined,
      visualDirective: raw.visualDirective,
      actionLabel: raw.actionLabel?.trim() || undefined,
      assetId: beatAsset?.id,
      heroStat: raw.heroStat?.trim() || undefined,
      quoteText: raw.quoteText?.trim() || undefined,
      speaker: raw.speaker?.trim() || undefined,
      diagramItems: sanitizeDiagramItems(raw.diagramItems),
      keyPoints: (raw.keyPoints ?? []).map((k) => k.trim()).filter(Boolean).slice(0, 3),
      calloutNote: raw.calloutNote?.trim() || undefined,
      elements: styledElements,
      connectorArrow,
      cameraTarget: {
        centerX: primaryShot.centerX,
        centerY: primaryShot.centerY,
        zoom: primaryShot.zoom,
      },
      focusShots,
    };
  });

  const storyboard: Storyboard = {
    topic,
    title: draft.title,
    summary: draft.summary,
    layoutMode,
    presentationStyle,
    videoType,
    canvasBackground,
    videoFormat: formatSpec.format,
    language,
    targetDurationSec,
    provider,
    wordCount: countWords(beats),
    beats,
    ...(brandKit ? { brandTheme: brandKit.theme } : {}),
    ...(extras?.sourceVideo ? { sourceVideo: extras.sourceVideo } : {}),
    ...(extras?.viralBrief ? { viralBrief: extras.viralBrief } : {}),
  };

  return StoryboardSchema.parse(storyboard);
}

const ICON_LIST_STR = ILLUSTRATION_TYPES.join(', ');

const SYSTEM_PROMPT = `You are an elite Whiteboard Explainer Creative Director & Art Director.
Your #1 job is to ensure EVERY SINGLE VIDEO has its OWN UNIQUE VISUAL IDENTITY, ART DIRECTION, BOARD TOPOLOGY, AND STORYTELLING FORMAT — NEVER repeating the same formula across different videos!

CRITICAL CRAFT RULES:
1. CHOOSE A DISTINCT presentationStyle (Art Direction System):
   - "editorial-sketch": Open warm-paper RSA Animate freehand drawing with underline callouts (NO heavy boxes!), handwritten 01. numerals, big quotes & organic sketches. Best for essays, storytelling, culture, history, biographies.
   - "comic-storyboard": Bold graphic novel panels with ACT stamps, thick ink borders, speech bubbles ("comic-panel") & dramatic "vs-battle" showdowns. Best for Shark Tank pitches, debates, dramatic YouTube stories, rivalries, case studies.
   - "infographic-magazine": Vox-style editorial magazine with giant hero numbers ("big-stat"), crisp charts, ribbon headers & comparison T-charts. Best for business, SEO, economics, finance, marketing research.
   - "blueprint-architect": Precision engineering schematics on cool blueprint paper with [01] brackets, technical modules & clean system flows. Best for software, AI, infrastructure, cybersecurity, engineering.
   - "chalkboard-lecture": Dark slate studio chalkboard with glowing chalk-white, cyan, yellow & mint visuals. Best for science, math, deep learning, physics, coding lessons.
   - "mindmap-organic": Playful organic studio board with tilted pastel sticky notes, orbiting bubbles ("radial-cluster") & diamond milestones. Best for mindset, frameworks, ecosystems, brainstorming, productivity.

2. CHOOSE A DISTINCT layoutMode (8 Board Topologies — MATCH THE TOPIC'S MENTAL MODEL!):
   - "cycle-loop": Circular flywheel ring with central hub & closing loop-back arrow (flywheels, compounding, feedback loops).
   - "hub-spoke": Central anchor with radial branches ("Why X Matters", pillars, anatomy).
   - "vertical-cascade": Alternating left/right dramatic vertical spine (pitches, documentaries, chronological story breakdowns).
   - "diagonal-climb": Ascending momentum staircase bottom-left -> top-right summit (growth, mastery, startup journeys).
   - "bento-mosaic": Asymmetric editorial magazine rows (frameworks, multi-angle analyses, case studies).
   - "timeline": Sweeping horizontal chronological strip (histories, roadmaps, evolution).
   - "journey": Winding organic path (recipes, step-by-step tutorials, technical pipelines).
   - "arc": Rising & falling narrative curve (Problem -> Turning Point -> Resolution).

3. MATCH SCENE COMPOSITIONS TO THE GENRE (DO NOT FORCE DATA CHARTS INTO STORIES!):
   - NEVER use the same sceneType on consecutive beats, and vary beat count naturally (7 to 10 beats depending on the topic!).
   - Narrative & Concept Compositions (use heavily for stories, interviews, pitches, concepts, tutorials!):
     * "comic-panel": Graphic panel + character/object illustration + speech bubble (fill "quoteText"!).
     * "quote-spotlight": Oversized quotation marks + bold key insight (fill "quoteText" & "speaker"!).
     * "vs-battle": Dramatic split-screen clash with central VS diamond (primaryIcon vs secondaryIcon).
     * "big-stat": Giant bold hand-drawn hero number/metric (fill "heroStat", e.g., "$2.5M", "75%", "10x") + underline + 2 takeaways!
     * "radial-cluster": ZERO rectangles — central dashed orbit + 3 floating elliptical concept bubbles!
     * "step-ladder": 3 ascending visual stair rungs climbing left-to-right (fill "diagramItems" with 3 short step labels).
     * "hero-showcase": Large central illustration + left & right radial annotations.
     * "illustrate-flow": Left object -> curved action arrow -> right object.
     * "before-after": Dashed starting state -> transformation arrow -> upgraded result.
     * "ingredients-merge": 2 left inputs converging into a drawn outcome on right.
     * "decision-branch": Left gate/icon branching into two colored paths.
     * "spotlight-card": Left illustration + crisp editorial takeaway card on right.
   - Data Diagrams (ONLY use when the topic genuinely has numbers, conversions, rankings, or hierarchies — skip them on pure stories/cooking!):
     * "bar-chart": 3-4 vertical bars with labels & numeric percentages (diagramItems with label + value 20..100).
     * "funnel-diagram": 3-tier top-to-bottom conversion/filtering funnel (3 diagramItems).
     * "comparison-table": Red ✗ (BAD/OLD) vs Green ✓ (GOOD/BETTER) 2-column chart — ALWAYS 4 diagramItems in order: [badHeader, goodHeader, badConsequence, goodBenefit].
     * "pyramid-layers": 3-tier hierarchy pyramid (3 diagramItems, top to bottom).

4. HIGH-CRAFT STORYTELLING & VOICE SYNC:
   - Beat 1 MUST open with a scroll-stopping hook (vivid contrast, dramatic moment, or surprising fact). NEVER write "In this video we will discuss...".
   - Every beat has 2 punchy spoken sentences (~22-28 words) packed with specific real details.
   - Every keyPoint, calloutNote, actionLabel, connectorLabel, and diagramItems[].label MUST be ultra-crisp micro-copy (2-4 short words, MAX 22 characters).
   - Words in keyPoints MUST appear in that beat's narration so WordBoundary timestamps trigger dynamic mid-beat camera zooms right when spoken!

5. DOMAIN-SPECIFIC ILLUSTRATIONS:
   Allowed library: [${ICON_LIST_STR}]
   Pick real objects matching the exact scene and vary accentColor semantically ("#1e1e1e", "#1971c2", "#e03131", "#2f9e44", "#f08c00", "#7048e8").`;

const JSON_CONTRACT = `Return ONLY valid JSON:
{
  "title": "Punchy Title (3-6 words)",
  "summary": "1 crisp sentence summary",
  "presentationStyle": "editorial-sketch" | "comic-storyboard" | "infographic-magazine" | "blueprint-architect" | "chalkboard-lecture" | "mindmap-organic",
  "layoutMode": "cycle-loop" | "hub-spoke" | "vertical-cascade" | "diagonal-climb" | "bento-mosaic" | "timeline" | "journey" | "arc",
  "beats": [
    {
      "beatId": "beat_01",
      "title": "2-4 word scene title",
      "narration": "2 vivid, concrete spoken sentences (~24 words)",
      "sceneType": "comic-panel" | "quote-spotlight" | "vs-battle" | "big-stat" | "radial-cluster" | "step-ladder" | "hero-showcase" | "illustrate-flow" | "before-after" | "ingredients-merge" | "decision-branch" | "spotlight-card" | "bar-chart" | "funnel-diagram" | "comparison-table" | "pyramid-layers" | "asset-showcase",
      "primaryIcon": "icon from allowed library",
      "secondaryIcon": "optional second icon for illustrate-flow, before-after, or vs-battle",
      "actionLabel": "1-3 word label",
      "heroStat": "optional short big stat for big-stat scene (e.g. $500K, 75%, 3.5x)",
      "quoteText": "optional punchy 4-9 word quote or dialogue for quote-spotlight or comic-panel",
      "speaker": "optional attribution for quote-spotlight",
      "diagramItems": [
        { "label": "Short 2-3 word label", "value": 85 }
      ],
      "accentColor": "#1e1e1e" | "#1971c2" | "#e03131" | "#2f9e44" | "#f08c00" | "#7048e8",
      "keyPoints": ["2-3 word spoken phrase", "2-3 word spoken phrase"],
      "calloutNote": "2-4 word takeaway badge",
      "connectorLabel": "1-3 word arrow label (empty on beat_01)"
    }
  ]
}
Include 7 to 10 beats tailored naturally to the story. Provide heroStat for big-stat, quoteText for quote-spotlight/comic-panel, and diagramItems for bar-chart/funnel-diagram/comparison-table/pyramid-layers/step-ladder.`;

async function detectOllamaModel(): Promise<{ baseUrl: string; model: string } | null> {
  const ollamaHost = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const res = await fetch(`${ollamaHost}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as { models?: Array<{ name?: string }> };
    const preferred = process.env.OLLAMA_MODEL?.trim();
    const available = (data.models ?? []).map((m) => m.name).filter((n): n is string => Boolean(n));
    if (available.length === 0) return null;
    const chosen = preferred && available.includes(preferred) ? preferred : available[0];
    return { baseUrl: `${ollamaHost}/v1`, model: chosen };
  } catch {
    return null;
  }
}

export async function detectLlmProvider(): Promise<DetectedLlmProvider> {
  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  const openAiBaseUrl = process.env.OPENAI_BASE_URL?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();

  if (openAiBaseUrl) {
    const model = process.env.OPENAI_MODEL || 'llama-3.3-70b-versatile';
    return {
      configured: true,
      kind: 'openai-compatible',
      label: `Custom API (${model})`,
      model,
      baseUrl: openAiBaseUrl,
      apiKey: openAiKey || 'ollama',
    };
  }
  if (openAiKey) {
    const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
    return {
      configured: true,
      kind: 'openai',
      label: `OpenAI (${model})`,
      model,
      apiKey: openAiKey,
    };
  }
  if (geminiKey) {
    const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
    return {
      configured: true,
      kind: 'gemini',
      label: `Gemini (${model})`,
      model,
      apiKey: geminiKey,
    };
  }

  const groqKey = process.env.GROQ_API_KEY?.trim();
  if (groqKey) {
    const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
    return {
      configured: true,
      kind: 'openai-compatible',
      label: `Groq (${model})`,
      model,
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: groqKey,
    };
  }

  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (openRouterKey) {
    const model = process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free';
    return {
      configured: true,
      kind: 'openai-compatible',
      label: `OpenRouter (${model})`,
      model,
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: openRouterKey,
    };
  }

  const ollama = await detectOllamaModel();
  if (ollama) {
    return {
      configured: true,
      kind: 'ollama',
      label: `Ollama Local (${ollama.model})`,
      model: ollama.model,
      baseUrl: ollama.baseUrl,
      apiKey: 'ollama',
    };
  }

  return {
    configured: false,
    kind: 'none',
    label: 'Not Configured',
  };
}

function parseJsonFromModelText(raw: string): RawStoryboardDraft {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const startIdx = candidate.indexOf('{');
  const endIdx = candidate.lastIndexOf('}');
  const jsonSlice = startIdx >= 0 && endIdx > startIdx ? candidate.slice(startIdx, endIdx + 1) : candidate;
  const parsed = JSON.parse(jsonSlice) as RawStoryboardDraft;
  if (!parsed || !Array.isArray(parsed.beats) || parsed.beats.length === 0) {
    throw new Error('Model returned JSON without a valid beats array');
  }
  return parsed;
}

/**
 * Factual-care & readability safety pass:
 * - Never fabricates numbers for big-stat or bar-chart: if required data is missing, gracefully switches to a clean visual composition.
 * - Preserves intentional 2-beat visual motifs and relevant icons; only breaks accidental 3+ consecutive identical sceneTypes.
 */
function coerceOptionalDiagramValue(val: unknown): number | undefined {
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
}

function sanitizeDiagramItems(rawItems: unknown): DiagramItem[] | undefined {
  if (!Array.isArray(rawItems)) return undefined;
  const cleaned: DiagramItem[] = [];
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { label?: unknown; value?: unknown };
    const label = typeof rec.label === 'string' ? rec.label.trim() : String(rec.label ?? '').trim();
    if (!label) continue;
    const value = coerceOptionalDiagramValue(rec.value);
    cleaned.push(value !== undefined ? { label, value } : { label });
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

function auditAndHealDraft(draft: RawStoryboardDraft, styleSpec: StyleSpec): RawStoryboardDraft {
  const preferredPool = styleSpec.preferredScenes.filter(
    (s): s is SceneType =>
      (SCENE_TYPES as readonly string[]).includes(s) &&
      !['big-stat', 'bar-chart', 'funnel-diagram', 'comparison-table', 'pyramid-layers'].includes(s),
  );

  let lastScene: SceneType | null = null;
  let consecutiveRun = 0;

  const healedBeats = draft.beats.map((b, idx) => {
    let sceneType = sanitizeSceneType(b.sceneType, idx);
    const items = sanitizeDiagramItems(b.diagramItems) ?? [];

    // Factual care: never fabricate figures if a data/stat scene lacks its required data
    if (sceneType === 'big-stat' && !b.heroStat?.trim()) {
      sceneType = 'spotlight-card';
    } else if (sceneType === 'bar-chart' && items.length < 2) {
      sceneType = 'spotlight-card';
    } else if ((sceneType === 'funnel-diagram' || sceneType === 'pyramid-layers') && items.length < 3) {
      sceneType = 'hero-showcase';
    } else if (sceneType === 'comparison-table' && items.length < 2) {
      sceneType = 'vs-battle';
    } else if ((sceneType === 'quote-spotlight' || sceneType === 'comic-panel') && !b.quoteText?.trim()) {
      sceneType = 'hero-showcase';
    }

    // Allow intentional 2-beat motifs; only break accidental 3+ consecutive identical sceneTypes
    if (sceneType === lastScene) {
      consecutiveRun += 1;
      if (consecutiveRun >= 3 && !b.assetId) {
        sceneType = preferredPool.find((s) => s !== lastScene) || 'illustrate-flow';
        consecutiveRun = 1;
      }
    } else {
      consecutiveRun = 1;
    }
    lastScene = sceneType;

    const primaryIcon = sanitizeIllustrationType(b.primaryIcon);
    const keyPoints = (b.keyPoints ?? [])
      .map((k) => k.trim())
      .filter(Boolean)
      .slice(0, 3);

    return {
      ...b,
      sceneType,
      primaryIcon,
      diagramItems: items.length > 0 ? items : undefined,
      keyPoints: keyPoints.length > 0 ? keyPoints : [b.title.slice(0, 24)],
      heroStat: sceneType === 'big-stat' ? b.heroStat?.trim().slice(0, 12) : b.heroStat,
      quoteText:
        sceneType === 'comic-panel' || sceneType === 'quote-spotlight'
          ? b.quoteText?.trim().slice(0, 84)
          : b.quoteText,
    };
  });

  return { ...draft, beats: healedBeats };
}

function buildUserPrompt(
  topic: string,
  options?: {
    userScript?: string;
    preserveScript?: boolean;
    youtubeContext?: YouTubeVideoContext;
    youtubeFocus?: string;
    brandKit?: ResolvedBrandKit;
    requestedStyle?: PresentationStyle | 'auto';
    recentProductions?: readonly RecentProductionRecord[];
    promptConfig?: PromptConfig;
    language?: VideoLanguage;
    targetDurationSec?: number;
    videoFormat?: VideoFormat;
    viralBrief?: ViralContentBrief;
  },
): string {
  const sections: string[] = [];
  const suppliedScript = options?.userScript?.trim();
  const hasSuppliedScript = Boolean(suppliedScript);

  if (suppliedScript) {
    const preserveExact = options?.preserveScript !== false;
    sections.push(
      `MODE: USER-SUPPLIED NARRATION SCRIPT\n` +
        (topic.trim() ? `- Working Title / Subject: ${topic.trim()}\n` : '') +
        `- Script Fidelity Rule: ${
          preserveExact
            ? 'PRESERVE EXACT WORDING. Segment this supplied script into natural visual beats while keeping the author’s exact wording, claims, sequence, and tone intact. Do NOT rewrite, summarize away, or replace the supplied lines.'
            : 'LIGHT POLISH PERMITTED. Keep the author’s meaning, claims, sequence, and voice while making minor spoken-flow refinements if needed.'
        }\n\n` +
        `<SUPPLIED_SCRIPT>\n${suppliedScript}\n</SUPPLIED_SCRIPT>\n\n` +
        `Build clear, accurate Excalidraw/Excalimate visuals and beat boundaries directly around this script.`,
    );
  } else if (options?.youtubeContext) {
    const yt = options.youtubeContext;
    const durStr = yt.durationSec
      ? `${Math.floor(yt.durationSec / 60)}m ${yt.durationSec % 60}s`
      : 'unknown duration';
    const transcriptSnippet = yt.transcript
      ? condenseTranscriptForPrompt(yt.transcript, 13_000)
      : '';
    const descSnippet = yt.description.trim().slice(0, 1400);

    sections.push(
      `MODE: YOUTUBE SOURCE VIDEO BREAKDOWN\n` +
        `Create a clear, accurate animated whiteboard breakdown based on the following YouTube video source.\n` +
        `- Video Title: ${yt.title}\n` +
        `- Channel: ${yt.channel}\n` +
        `- Duration: ${durStr}\n` +
        `- URL: ${yt.url}\n` +
        (options.youtubeFocus?.trim()
          ? `- User Focus / Angle: ${options.youtubeFocus.trim()}\n`
          : '') +
        (descSnippet ? `- Video Description:\n${descSnippet}\n` : '') +
        (transcriptSnippet
          ? `\n- Source Transcript (${yt.wordCount} words):\n${transcriptSnippet}\n`
          : `\n(Note: Captions were unavailable; ground the breakdown carefully in the title, channel, and description without inventing unsupported details.)\n`) +
        `\nSOURCE CARE:\n` +
        `- Preserve facts, names, dates, quotes, and numbers accurately from the source.\n` +
        `- Distinguish what the source claims from your own explanation.\n` +
        `- Choose visuals that clarify the real ideas in the video rather than forcing charts where no data exists.`,
    );
  } else {
    sections.push(
      `MODE: TOPIC EXPLAINER\nCreate a deliberate, accurate, engaging animated whiteboard explainer for:\n"${topic}"`,
    );
  }

  if (options?.viralBrief) {
    sections.push(formatViralBriefForPrompt(options.viralBrief));
  }

  // Soft editorial awareness of recent productions (variety without forced mismatch)
  const directionLines: string[] = [];
  if (options?.requestedStyle && options.requestedStyle !== 'auto') {
    const spec = PRESENTATION_STYLE_SPECS[options.requestedStyle];
    directionLines.push(
      `- Requested Presentation Style: "${spec.id}" (${spec.label} — ${spec.description}).`,
    );
  } else if (options?.recentProductions && options.recentProductions.length > 0) {
    const recentStyles = [...new Set(options.recentProductions.slice(0, 3).map((r) => r.presentationStyle))];
    const recentLayouts = [...new Set(options.recentProductions.slice(0, 2).map((r) => r.layoutMode))];
    directionLines.push(
      `- Recent Videos Context: Recent productions used presentationStyles [${recentStyles.join(', ')}] and layoutModes [${recentLayouts.join(', ')}].`,
      `- Prefer a fresh presentationStyle and layoutMode when another option fits this subject equally well; reuse is fine if one of them is genuinely the best fit for this topic.`,
    );
  }
  if (directionLines.length > 0) {
    sections.push(`VISUAL DIRECTION CONTEXT:\n${directionLines.join('\n')}`);
  }

  if (options?.brandKit) {
    const t = options.brandKit.theme;
    const brandLines: string[] = [];
    if (t.brandName.trim()) brandLines.push(`- Brand / Channel Name: ${t.brandName.trim()}`);
    if (t.tagline.trim()) brandLines.push(`- Promo / CTA Tagline: ${t.tagline.trim()}`);
    if ((t.brandName.trim() || t.tagline.trim()) && !hasSuppliedScript) {
      brandLines.push(
        `- Brand Note: Mention ${t.brandName.trim() || 'the brand'} naturally in the closing takeaway only if it fits cleanly without empty promotional hype.`,
      );
    }
    if (options.brandKit.activeAssets.length > 0) {
      const assetList = options.brandKit.activeAssets
        .map((a) => `  * assetId="${a.id}" | name="${a.name}" | role="${a.role}"`)
        .join('\n');
      brandLines.push(
        `- SUPPLIED VISUAL ASSETS (place on the most relevant beat(s) using "sceneType": "asset-showcase" and "assetId": "<id>"):\n${assetList}`,
      );
    }
    if (brandLines.length > 0) {
      sections.push(`BRAND KIT & SUPPLIED ASSETS:\n${brandLines.join('\n')}`);
    }
  }

  sections.push(
    options?.promptConfig
      ? buildDirectorJsonContract(options.promptConfig, hasSuppliedScript, {
          language: options.language,
          targetDurationSec: options.targetDurationSec,
          videoFormat: options.videoFormat,
        })
      : JSON_CONTRACT,
  );
  return sections.join('\n\n');
}

async function planWithOpenAICompatible(
  userPrompt: string,
  config: {
    apiKey: string;
    model: string;
    baseUrl?: string;
    systemPrompt?: string;
    temperature?: number;
  },
): Promise<RawStoryboardDraft> {
  const client = new OpenAI({
    apiKey: config.apiKey,
    ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
  });

  const response = await client.chat.completions.create({
    model: config.model,
    temperature: config.temperature ?? 0.85,
    messages: [
      { role: 'system', content: config.systemPrompt ?? SYSTEM_PROMPT },
      {
        role: 'user',
        content: userPrompt,
      },
    ],
    response_format: { type: 'json_object' },
  });

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error('LLM returned an empty storyboard response');
  }
  return parseJsonFromModelText(content);
}

async function planWithGemini(
  userPrompt: string,
  apiKey: string,
  model: string,
  opts?: { systemPrompt?: string; temperature?: number },
): Promise<{ draft: RawStoryboardDraft; usedModel: string }> {
  const ai = new GoogleGenAI({ apiKey });

  const callModel = async (targetModel: string) => {
    const response = await ai.models.generateContent({
      model: targetModel,
      contents: userPrompt,
      config: {
        systemInstruction: opts?.systemPrompt ?? SYSTEM_PROMPT,
        temperature: opts?.temperature ?? 0.85,
        responseMimeType: 'application/json',
        httpOptions: { timeout: 60_000 },
      },
    });
    const content = response.text;
    if (!content) {
      throw new Error(`Gemini (${targetModel}) returned an empty storyboard response`);
    }
    return parseJsonFromModelText(content);
  };

  const candidates = [
    ...new Set([
      model,
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-flash-lite-latest',
      'gemini-flash-latest',
    ]),
  ];

  let lastErr: unknown = null;
  for (const candidate of candidates) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const draft = await callModel(candidate);
        return { draft, usedModel: candidate };
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isNotFound = /404|NOT_FOUND|no longer available|not found/i.test(msg);
        const isTransient = /503|504|429|UNAVAILABLE|DEADLINE_EXCEEDED|RESOURCE_EXHAUSTED|high demand|timeout|aborted|fetch failed/i.test(msg);

        if (isNotFound) {
          console.warn(`[Module 1] Gemini model "${candidate}" unavailable (404); trying next model...`);
          break;
        }
        if (isTransient && attempt === 1) {
          console.warn(`[Module 1] Gemini model "${candidate}" busy/timed out; retrying in 1.5s...`);
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        if (isTransient) {
          console.warn(`[Module 1] Gemini model "${candidate}" still unavailable; trying next fallback model...`);
          break;
        }
        throw err;
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function buildOfflineDemoDraft(topic: string): RawStoryboardDraft | null {
  const lower = topic.toLowerCase();
  if (!(lower.includes('spam') && lower.includes('email'))) return null;

  return {
    title: 'How an Email Spam Filter Works',
    summary:
      'An illustrated whiteboard journey showing how email servers inspect, authenticate, analyze, score, and route incoming messages.',
    layoutMode: 'journey',
    beats: [
      {
        beatId: 'beat_01',
        title: 'Incoming Mail Arrives',
        narration:
          'Every second, billions of emails race across the internet toward mail servers. Before a message reaches your inbox, its headers and payload enter a multi-stage filtering pipeline.',
        sceneType: 'illustrate-flow',
        primaryIcon: 'envelope',
        secondaryIcon: 'server',
        actionLabel: 'SMTP Relay',
        accentColor: '#1971c2',
        keyPoints: ['SMTP mail arrives', 'Headers & payload'],
        calloutNote: 'Checked in milliseconds',
      },
      {
        beatId: 'beat_02',
        title: 'Sender Reputation',
        narration:
          'First, the server inspects the sender IP address and domain history. Known botnets and global blocklists flag bad relays before the body is even opened.',
        sceneType: 'hero-showcase',
        primaryIcon: 'magnifying_glass',
        accentColor: '#1e1e1e',
        keyPoints: ['IP & domain history', 'Global blocklists'],
        calloutNote: 'Blocks bad relays early',
        connectorLabel: 'Inspect IP',
      },
      {
        beatId: 'beat_03',
        title: 'Cryptographic Auth',
        narration:
          'Next, cryptographic checks verify SPF and DKIM signatures to confirm the sender identity. DMARC policies then enforce what happens if an address was forged.',
        sceneType: 'decision-branch',
        primaryIcon: 'shield',
        accentColor: '#1971c2',
        keyPoints: ['SPF & DKIM verified', 'DMARC blocks forgeries'],
        calloutNote: 'Proves real sender',
        connectorLabel: 'Verify ID',
      },
      {
        beatId: 'beat_04',
        title: 'Dissecting Content',
        narration:
          'Once past network checks, the parser extracts visible text, hidden HTML links, and attached files. It strips obfuscated tricks spammers use to hide keywords.',
        sceneType: 'spotlight-card',
        primaryIcon: 'book',
        accentColor: '#f08c00',
        keyPoints: ['Extract text & URLs', 'Scan attachments'],
        calloutNote: 'Strips hidden tricks',
        connectorLabel: 'Unpack body',
      },
      {
        beatId: 'beat_05',
        title: 'Phishing Red Flags',
        narration:
          'A fast rule engine hunts for classic phishing patterns and suspicious redirect links. Every red flag adds penalty weight toward the message risk score.',
        sceneType: 'ingredients-merge',
        primaryIcon: 'flame',
        accentColor: '#e03131',
        keyPoints: ['Phishing patterns', 'Suspicious redirects'],
        calloutNote: '+ Penalty weight',
        connectorLabel: 'Run rules',
      },
      {
        beatId: 'beat_06',
        title: 'AI Neural Classifier',
        narration:
          'Machine learning models weigh word probabilities and full sentence context trained on millions of messages. Neural classifiers spot brand-new scams static rules miss.',
        sceneType: 'hero-showcase',
        primaryIcon: 'brain_ai',
        accentColor: '#7048e8',
        keyPoints: ['Word probabilities', 'Neural classifier'],
        calloutNote: 'Catches brand-new scams',
        connectorLabel: 'ML score',
      },
      {
        beatId: 'beat_07',
        title: 'Risk Meter & Gate',
        narration:
          'All signals combine into a weighted risk score from zero to one hundred. The decision gate routes high-risk messages to quarantine and safe mail to your inbox.',
        sceneType: 'decision-branch',
        primaryIcon: 'gauge',
        accentColor: '#f08c00',
        keyPoints: ['Low score → Inbox', 'High score → Spam'],
        calloutNote: 'Threshold check',
        connectorLabel: 'Total score',
      },
      {
        beatId: 'beat_08',
        title: 'Clean Inbox & Feedback',
        narration:
          'Safe mail lands in your primary inbox immediately, while every spam report feeds back into the model so the filter grows sharper every day.',
        sceneType: 'illustrate-flow',
        primaryIcon: 'trophy',
        secondaryIcon: 'cycle',
        actionLabel: 'Retrain AI',
        accentColor: '#2f9e44',
        keyPoints: ['Verified safe inbox', 'Continuous retraining'],
        calloutNote: 'Smarter every day',
        connectorLabel: 'Deliver & learn',
      },
    ],
  };
}

export interface EditableBeatInput {
  beatId?: string;
  title: string;
  narration: string;
  sceneType?: string;
  primaryIcon?: string;
  secondaryIcon?: string;
  githubIcon?: string;
  secondaryGithubIcon?: string;
  highlightPhrase?: string;
  visualDirective?: VisualDirective;
  actionLabel?: string;
  assetId?: string;
  heroStat?: string;
  quoteText?: string;
  speaker?: string;
  diagramItems?: DiagramItem[];
  nodeShape?: string;
  nodeSize?: string;
  visualStyle?: string;
  accentColor?: string;
  keyPoints?: string[];
  calloutNote?: string;
  connectorLabel?: string;
}

export interface EditableStoryboardInput {
  topic: string;
  title: string;
  summary?: string;
  layoutMode?: string;
  presentationStyle?: string;
  videoType?: VideoType;
  videoFormat?: VideoFormat;
  language?: VideoLanguage;
  targetDurationSec?: number;
  provider?: string;
  sourceVideo?: SourceVideo;
  viralBrief?: ViralContentBrief;
  beats: EditableBeatInput[];
}

export function rebuildStoryboardFromEdits(
  input: EditableStoryboardInput,
  outputDir: string,
  brandKit?: ResolvedBrandKit,
): Storyboard {
  mkdirSync(outputDir, { recursive: true });
  const outputRoot = path.dirname(outputDir);
  refreshActiveDynamicAssets(outputRoot);
  const presentationStyle: PresentationStyle =
    input.presentationStyle && (PRESENTATION_STYLES as readonly string[]).includes(input.presentationStyle)
      ? (input.presentationStyle as PresentationStyle)
      : 'editorial-sketch';

  const normalizedBeats: RawBeatDraft[] = input.beats.map((b, idx) => ({
    beatId: b.beatId?.trim() || `beat_${String(idx + 1).padStart(2, '0')}`,
    title: b.title.trim() || `Step ${idx + 1}`,
    narration: b.narration.trim() || b.title.trim() || `Step ${idx + 1}.`,
    sceneType: sanitizeSceneType(b.sceneType, idx),
    primaryIcon: preserveOrSanitizeIcon(b.primaryIcon),
    secondaryIcon: b.secondaryIcon ? preserveOrSanitizeIcon(b.secondaryIcon) : undefined,
    githubIcon: b.githubIcon?.trim() || undefined,
    secondaryGithubIcon: b.secondaryGithubIcon?.trim() || undefined,
    highlightPhrase: b.highlightPhrase?.trim() || undefined,
    visualDirective: b.visualDirective,
    actionLabel: b.actionLabel?.trim() || undefined,
    assetId: b.assetId?.trim() || undefined,
    heroStat: b.heroStat?.trim() || undefined,
    quoteText: b.quoteText?.trim() || undefined,
    speaker: b.speaker?.trim() || undefined,
    diagramItems: sanitizeDiagramItems(b.diagramItems),
    nodeShape: sanitizeNodeShape(b.nodeShape),
    nodeSize: sanitizeNodeSize(b.nodeSize, idx),
    accentColor: sanitizeStrokeColor(b.accentColor, brandKit),
    keyPoints: (b.keyPoints ?? [])
      .map((k) => k.trim())
      .filter(Boolean)
      .slice(0, 3),
    calloutNote: b.calloutNote?.trim() || undefined,
    connectorLabel: idx > 0 ? b.connectorLabel?.trim() || undefined : undefined,
  }));

  const storyboard = compileStoryboardFromDraft(
    input.topic.trim() || input.title.trim(),
    input.provider || 'edited-in-ui',
    {
      title: input.title.trim() || input.topic.trim(),
      summary: input.summary?.trim() || `Whiteboard explainer for ${input.title || input.topic}`,
      layoutMode: sanitizeLayoutMode(input.layoutMode),
      presentationStyle,
      beats: normalizedBeats,
    },
    {
      outputRoot,
      brandKit,
      sourceVideo: input.sourceVideo,
      viralBrief: input.viralBrief,
      presentationStyle,
      videoType: input.videoType,
      videoFormat: input.videoFormat,
      language: input.language,
      targetDurationSec: input.targetDurationSec,
    },
  );

  const storyboardPath = path.join(outputDir, 'storyboard.json');
  writeFileSync(storyboardPath, JSON.stringify(storyboard, null, 2), 'utf8');
  return storyboard;
}

export interface PlanStoryboardOptions {
  allowFallback?: boolean;
  userScript?: string;
  preserveScript?: boolean;
  youtubeUrl?: string;
  youtubeFocus?: string;
  manualTranscript?: string;
  youtubeContext?: YouTubeVideoContext;
  brandKit?: ResolvedBrandKit;
  presentationStyle?: PresentationStyle | 'auto';
  videoType?: VideoType;
  videoFormat?: VideoFormat;
  language?: VideoLanguage;
  targetDurationSec?: number;
  /** Optional per-run / per-channel Tone preset override */
  tonePreset?: TonePresetId;
  /** Optional per-channel custom writing / director instructions */
  customInstructions?: string;
  /** Optional per-channel override for Pass-2 Editorial Critic review */
  enableCriticPass?: boolean;
  /** Enable Openverse/Wikimedia free stock photos, short B-roll videos & unDraw (defaults to true) */
  allowOpenMedia?: boolean;
  /** Enable the Dynamic SVG & Animated Asset Sub-Engine (defaults to true) */
  useDynamicAssets?: boolean;
}

export async function planStoryboard(
  topic: string,
  outputDir: string,
  options?: PlanStoryboardOptions,
): Promise<Storyboard> {
  mkdirSync(outputDir, { recursive: true });
  const outputRoot = path.dirname(outputDir);
  const recentProductions = loadRecentProductions(outputRoot);
  const loadedPromptConfig = loadPromptConfig(outputRoot);
  const promptConfig: PromptConfig = {
    ...loadedPromptConfig,
    ...(options?.tonePreset ? { tonePreset: options.tonePreset } : {}),
    ...(options?.customInstructions !== undefined
      ? { customInstructions: options.customInstructions }
      : {}),
    ...(options?.enableCriticPass !== undefined
      ? { enableCriticPass: options.enableCriticPass }
      : {}),
  };
  const language: VideoLanguage = options?.language || 'en';
  const videoType: VideoType = options?.videoType || 'whiteboard';
  const videoFormat: VideoFormat = options?.videoFormat || '16:9';
  const targetDurationSec = options?.targetDurationSec || 90;
  const systemPrompt = buildDirectorSystemPrompt(promptConfig, {
    language,
    targetDurationSec,
    videoFormat,
    videoType,
  });

  let youtubeContext = options?.youtubeContext;
  if (!youtubeContext && options?.youtubeUrl?.trim()) {
    console.log(`[Module 1] Fetching YouTube video metadata & transcript for ${options.youtubeUrl}...`);
    youtubeContext = await fetchYouTubeContext(options.youtubeUrl, {
      manualTranscript: options.manualTranscript,
    });
    console.log(
      `[Module 1] YouTube source ready: "${youtubeContext.title}" by ${youtubeContext.channel} (${youtubeContext.wordCount} words via ${youtubeContext.transcriptSource})`,
    );
  }

  const effectiveTopic =
    topic.trim() ||
    (youtubeContext ? `Breakdown: ${youtubeContext.title}` : 'Whiteboard Explainer');

  const sourceVideo: SourceVideo | undefined = youtubeContext
    ? {
        platform: 'youtube',
        videoId: youtubeContext.videoId,
        url: youtubeContext.url,
        title: youtubeContext.title,
        channel: youtubeContext.channel,
        durationSec: youtubeContext.durationSec,
        transcriptSource: youtubeContext.transcriptSource,
        transcriptWordCount: youtubeContext.wordCount,
      }
    : undefined;

  const llm = await detectLlmProvider();

  // Pass 0: Thoughtful Viral Content & Major-Takeaway Analyzer (never miss key takeaways!)
  let viralBrief: ViralContentBrief | undefined;
  if (llm.configured) {
    console.log(
      `[Module 1] Pass 0: Analyzing content for major takeaways, viral hook & visual metaphors...`,
    );
    viralBrief = await analyzeViralContentBrief({
      topic: effectiveTopic,
      userScript: options?.userScript,
      youtubeContext,
      youtubeFocus: options?.youtubeFocus,
      language,
      targetDurationSec,
      videoType,
    });
    writeFileSync(path.join(outputDir, 'viral_brief.json'), JSON.stringify(viralBrief, null, 2), 'utf8');
    console.log(
      `[Module 1] Pass 0 Brief ready (${viralBrief.hookFormula}, ${viralBrief.majorTakeaways.length} major takeaways via ${viralBrief.provider}).`,
    );
  }

  const userPrompt = buildUserPrompt(effectiveTopic, {
    userScript: options?.userScript,
    preserveScript: options?.preserveScript,
    youtubeContext,
    youtubeFocus: options?.youtubeFocus,
    brandKit: options?.brandKit,
    requestedStyle: options?.presentationStyle,
    recentProductions,
    promptConfig,
    language,
    targetDurationSec,
    videoFormat,
    viralBrief,
  });
  let draft: RawStoryboardDraft;
  let provider: string;
  let activeGeminiModel: string | null = null;

  if (llm.configured && llm.kind === 'openai' && llm.apiKey && llm.model) {
    console.log(
      `[Module 1] Pass 1: Directing storyboard via OpenAI (${llm.model}, tone=${promptConfig.tonePreset}, temp=${promptConfig.temperature})...`,
    );
    draft = await planWithOpenAICompatible(userPrompt, {
      apiKey: llm.apiKey,
      model: llm.model,
      systemPrompt,
      temperature: promptConfig.temperature,
    });
    provider = `openai:${llm.model}`;
  } else if (llm.configured && llm.kind === 'gemini' && llm.apiKey && llm.model) {
    console.log(
      `[Module 1] Pass 1: Directing storyboard via Gemini (${llm.model}, tone=${promptConfig.tonePreset}, temp=${promptConfig.temperature})...`,
    );
    try {
      const res = await planWithGemini(userPrompt, llm.apiKey, llm.model, {
        systemPrompt,
        temperature: promptConfig.temperature,
      });
      draft = res.draft;
      activeGeminiModel = res.usedModel;
      provider = `gemini:${res.usedModel}`;
    } catch (geminiErr) {
      const fallbacks = resolveLlmFallbackChain().filter((c) => c.id !== 'gemini');
      if (fallbacks.length === 0) throw geminiErr;
      console.warn(
        `[Module 1] Gemini failed (${geminiErr instanceof Error ? geminiErr.message.slice(0, 110) : String(geminiErr)}) -> cascading to Groq/OpenRouter fallback...`,
      );
      const fb = await callLlmJsonWithFallback({
        systemPrompt,
        userPrompt,
        temperature: promptConfig.temperature,
        timeoutMs: 60_000,
      });
      draft = parseJsonFromModelText(fb.jsonText);
      provider = `fallback:${fb.providerLabel}`;
    }
  } else if (
    llm.configured &&
    (llm.kind === 'openai-compatible' || llm.kind === 'ollama') &&
    llm.baseUrl &&
    llm.model
  ) {
    console.log(
      `[Module 1] Pass 1: Directing storyboard via ${llm.label} (${llm.baseUrl})...`,
    );
    draft = await planWithOpenAICompatible(userPrompt, {
      apiKey: llm.apiKey || 'ollama',
      model: llm.model,
      baseUrl: llm.baseUrl,
      systemPrompt,
      temperature: promptConfig.temperature,
    });
    provider = `${llm.kind}:${llm.model}`;
  } else {
    const demo = !youtubeContext ? buildOfflineDemoDraft(effectiveTopic) : null;
    if (demo) {
      console.log(
        '[Module 1] No LLM configured — using built-in illustrated offline demo for Email Spam Filter.',
      );
      draft = demo;
      provider = 'offline-demo';
    } else {
      throw new MissingLlmConfigError(
        `Cannot generate a custom script & whiteboard design for "${effectiveTopic}" without an AI LLM configured. Open ⚙ API Keys & Settings in the Studio UI (or add GEMINI_API_KEY / OPENAI_API_KEY / OPENAI_BASE_URL to .env, or start Ollama locally).`,
      );
    }
  }

  // Pass 2: Accuracy & Visual Alignment Reviewer (respects <SUPPLIED_SCRIPT> fidelity!)
  if (promptConfig.enableCriticPass && llm.configured && provider !== 'offline-demo') {
    try {
      console.log('[Module 1] Pass 2: Running AI Editorial & Factual Critic review...');
      const scriptBlock = options?.userScript?.trim()
        ? `\n<SUPPLIED_SCRIPT>\n${options.userScript.trim()}\n</SUPPLIED_SCRIPT>\nPreserve the user's exact narration wording above!\n`
        : '';
      const langNote =
        language === 'ne'
          ? '\nCRITICAL: Preserve ALL viewer-facing text in fluent Nepali (नेपाली / Devanagari script) — do NOT translate to English!\n'
          : '';
      const criticInput = `Topic: "${effectiveTopic}"${langNote}${scriptBlock}\nReview and refine this storyboard JSON draft:\n\n${JSON.stringify(draft)}`;
      let refined: RawStoryboardDraft | null = null;
      if (llm.kind === 'gemini' && llm.apiKey) {
        const res = await planWithGemini(criticInput, llm.apiKey, activeGeminiModel || llm.model || 'gemini-3.1-flash-lite', {
          systemPrompt: CRITIC_SYSTEM_PROMPT,
          temperature: 0.45,
        });
        refined = res.draft;
      } else if (llm.model) {
        refined = await planWithOpenAICompatible(criticInput, {
          apiKey: llm.apiKey || 'ollama',
          model: llm.model,
          baseUrl: llm.baseUrl,
          systemPrompt: CRITIC_SYSTEM_PROMPT,
          temperature: 0.45,
        });
      }
      if (refined && Array.isArray(refined.beats) && refined.beats.length >= 4) {
        draft = refined;
        console.log('[Module 1] Pass 2 Critic polish applied successfully.');
      }
    } catch (err) {
      console.warn(
        `[Module 1] Pass 2 Critic skipped (${err instanceof Error ? err.message : String(err)}); keeping Pass 1 draft.`,
      );
    }
  }

  // Guarantee consecutive productions NEVER repeat the same visual style or board topology
  const uniqueDir = resolveUniqueProductionDirection({
    topic: effectiveTopic,
    requestedStyle: options?.presentationStyle,
    llmSuggestedStyle: draft.presentationStyle,
    llmSuggestedLayout: draft.layoutMode,
    recent: recentProductions,
  });

  // Deterministic quality audit & auto-heal (zero consecutive scene repeats, zero overused icons, populated scene fields)
  let healedDraft = auditAndHealDraft(draft, PRESENTATION_STYLE_SPECS[uniqueDir.presentationStyle]);

  // Dynamic Vector & Animated Asset Sub-Engine (used for Whiteboard Sketch mode; Kinetic Info uses free GitHub SVG icons)
  if (videoType === 'whiteboard' && options?.useDynamicAssets !== false && provider !== 'offline-demo') {
    try {
      const targetAssetCount = Math.min(5, Math.max(3, Math.round(healedDraft.beats.length / 2.5)));
      console.log(
        `[Asset Sub-Engine] Analyzing script (${healedDraft.beats.length} beats) to craft/reuse up to ${targetAssetCount} bespoke SVG & animated assets...`,
      );
      const assetRes = await synthesizeAssetsForScript(outputRoot, {
        topic: effectiveTopic,
        beats: healedDraft.beats.map((b, idx) => ({
          beatId: b.beatId || `beat_${String(idx + 1).padStart(2, '0')}`,
          title: b.title,
          narration: b.narration,
          sceneType: b.sceneType,
          primaryIcon: b.primaryIcon,
          secondaryIcon: b.secondaryIcon,
        })),
        maxAssets: targetAssetCount,
      });

      const animNewCount = assetRes.created.filter((a) => a.frameFiles.length > 1).length;
      console.log(
        `[Asset Sub-Engine] Ready via ${assetRes.provider}: created ${assetRes.created.length} new (${animNewCount} animated), reused ${assetRes.reused.length} from system library.`,
      );

      if (Object.keys(assetRes.beatAssignments).length > 0) {
        healedDraft = {
          ...healedDraft,
          beats: healedDraft.beats.map((b, idx) => {
            const bid = b.beatId || `beat_${String(idx + 1).padStart(2, '0')}`;
            const assign = assetRes.beatAssignments[bid];
            if (!assign) return b;
            return {
              ...b,
              primaryIcon: assign.primaryAssetSlug || b.primaryIcon,
              secondaryIcon: assign.secondaryAssetSlug || b.secondaryIcon,
            };
          }),
        };
      }
    } catch (err) {
      console.warn(
        `[Asset Sub-Engine] Skipped dynamic synthesis (${err instanceof Error ? err.message : String(err)}); using built-in illustrations.`,
      );
    }
  }

  // Context-Aware Visual & Animation Chooser / Creator Engine (Multi-Repo GitHub + Custom SVG Creator)
  if (provider !== 'offline-demo') {
    try {
      console.log(
        `[Visual Director] Choosing context-matched visuals (Openverse/Wikimedia Photos & Short Videos, GitHub unDraw/Icons, Apache ECharts/Rough.js Graphs) for ${healedDraft.beats.length} beats...`,
      );
      const visChoice = await chooseVisualsAndAnimations(outputRoot, {
        topic: effectiveTopic,
        beats: healedDraft.beats.map((b, idx) => ({
          beatId: b.beatId || `beat_${String(idx + 1).padStart(2, '0')}`,
          title: b.title,
          narration: b.narration,
          sceneType: b.sceneType,
          primaryIcon: b.primaryIcon,
          secondaryIcon: b.secondaryIcon,
          githubIcon: b.githubIcon,
          secondaryGithubIcon: b.secondaryGithubIcon,
          highlightPhrase: b.highlightPhrase,
          heroStat: b.heroStat,
          diagramItems: b.diagramItems,
          keyPoints: b.keyPoints,
          calloutNote: b.calloutNote,
        })),
        viralBrief,
        language,
        videoType,
        allowCustomCreator: options?.useDynamicAssets !== false,
        allowOpenMedia: options?.allowOpenMedia !== false,
      });

      healedDraft = {
        ...healedDraft,
        beats: healedDraft.beats.map((b, idx) => {
          const bid = b.beatId || `beat_${String(idx + 1).padStart(2, '0')}`;
          const dir = visChoice.directives[bid];
          const hl = visChoice.highlightPhrases[bid];
          if (!dir) return b;
          return {
            ...b,
            visualDirective: dir,
            githubIcon: dir.slug || b.githubIcon,
            secondaryGithubIcon: dir.secondarySlug || b.secondaryGithubIcon,
            highlightPhrase: hl || b.highlightPhrase,
            ...(dir.source === 'custom-svg' && videoType === 'whiteboard'
              ? { primaryIcon: dir.slug }
              : {}),
          };
        }),
      };
      console.log(
        `[Visual Director] Context plan ready via ${visChoice.provider} (custom created=${visChoice.customCreatedCount}, reused=${visChoice.customReusedCount}).`,
      );
    } catch (err) {
      console.warn(
        `[Visual Director] Skipped (${err instanceof Error ? err.message : String(err)}).`,
      );
    }
  }

  const storyboard = compileStoryboardFromDraft(effectiveTopic, provider, healedDraft, {
    outputRoot,
    brandKit: options?.brandKit,
    sourceVideo,
    viralBrief,
    presentationStyle: uniqueDir.presentationStyle,
    layoutModeOverride: uniqueDir.layoutMode,
    videoType,
    videoFormat,
    language,
    targetDurationSec,
  });
  const storyboardPath = path.join(outputDir, 'storyboard.json');
  writeFileSync(storyboardPath, JSON.stringify(storyboard, null, 2), 'utf8');

  recordProductionStyle(outputRoot, {
    slug: path.basename(outputDir),
    topic: effectiveTopic,
    presentationStyle: storyboard.presentationStyle,
    layoutMode: storyboard.layoutMode,
    beatCount: storyboard.beats.length,
    createdAt: new Date().toISOString(),
  });

  console.log(
    `[Module 1] Unique storyboard saved (style=${storyboard.presentationStyle}, layout=${storyboard.layoutMode}, ${storyboard.beats.length} scenes, ${storyboard.wordCount} words via ${provider}) -> ${storyboardPath}`,
  );
  return storyboard;
}
