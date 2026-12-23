import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { extractAppDemoVideoFrames } from './app_ingestor.js';
import {
  resolveVisualForContext,
  type ResolvedContextVisual,
} from './github_icons.js';
import { renderGraphToSvg, type GraphThemePalette } from './graph_engine.js';
import type { RenderProgress, RenderResult } from './4_headless_renderer.js';
import {
  getVideoFormatSpec,
  type PresentationStyle,
  type TimedStoryboard,
  type TimedStoryboardBeat,
  type VideoFormat,
  type VisualAnimation,
  type VisualSource,
  type WordTiming,
} from './types.js';

export interface KineticRenderOptions {
  fps: number;
  videoFormat?: VideoFormat;
  signal?: AbortSignal;
  onProgress?: (progress: RenderProgress) => void;
}

interface KineticTheme {
  id: string;
  isDark: boolean;
  bg: string;
  bgGradient: string;
  surface: string;
  surfaceBorder: string;
  ink: string;
  muted: string;
  accent: string;
  secondary: string;
  success: string;
  danger: string;
  highlight: string;
  subtitleBg: string;
  subtitleText: string;
  subtitleActiveBg: string;
  subtitleActiveText: string;
  gridColor: string;
}

const KINETIC_THEMES: Record<PresentationStyle, KineticTheme> = {
  'chalkboard-lecture': {
    id: 'midnight-editorial',
    isDark: true,
    bg: '#0b1120',
    bgGradient: 'radial-gradient(circle at 18% 18%, rgba(56,189,248,0.18), transparent 46%), radial-gradient(circle at 82% 76%, rgba(168,85,247,0.16), transparent 50%), linear-gradient(155deg, #0b1120 0%, #111827 55%, #0f172a 100%)',
    surface: 'rgba(30, 41, 59, 0.78)',
    surfaceBorder: 'rgba(148, 163, 184, 0.24)',
    ink: '#f8fafc',
    muted: '#94a3b8',
    accent: '#38bdf8',
    secondary: '#a78bfa',
    success: '#34d399',
    danger: '#fb7185',
    highlight: '#fbbf24',
    subtitleBg: 'rgba(15, 23, 42, 0.88)',
    subtitleText: '#f1f5f9',
    subtitleActiveBg: '#fbbf24',
    subtitleActiveText: '#0f172a',
    gridColor: 'rgba(148, 163, 184, 0.08)',
  },
  'blueprint-architect': {
    id: 'cyber-blueprint',
    isDark: true,
    bg: '#071426',
    bgGradient: 'radial-gradient(circle at 75% 20%, rgba(14,165,233,0.22), transparent 45%), linear-gradient(160deg, #06101f 0%, #0b223d 100%)',
    surface: 'rgba(12, 34, 62, 0.82)',
    surfaceBorder: 'rgba(56, 189, 248, 0.34)',
    ink: '#f0f9ff',
    muted: '#7dd3fc',
    accent: '#38bdf8',
    secondary: '#818cf8',
    success: '#2dd4bf',
    danger: '#f43f5e',
    highlight: '#facc15',
    subtitleBg: 'rgba(6, 16, 31, 0.90)',
    subtitleText: '#e0f2fe',
    subtitleActiveBg: '#38bdf8',
    subtitleActiveText: '#041224',
    gridColor: 'rgba(56, 189, 248, 0.11)',
  },
  'editorial-sketch': {
    id: 'warm-editorial',
    isDark: false,
    bg: '#faf8f4',
    bgGradient: 'radial-gradient(circle at 15% 15%, rgba(37,99,235,0.09), transparent 44%), radial-gradient(circle at 86% 80%, rgba(245,158,11,0.10), transparent 46%), linear-gradient(160deg, #faf8f4 0%, #f1efe9 100%)',
    surface: 'rgba(255, 255, 255, 0.92)',
    surfaceBorder: 'rgba(15, 23, 42, 0.12)',
    ink: '#0f172a',
    muted: '#475569',
    accent: '#2563eb',
    secondary: '#7c3aed',
    success: '#059669',
    danger: '#dc2626',
    highlight: '#f59e0b',
    subtitleBg: 'rgba(15, 23, 42, 0.92)',
    subtitleText: '#f8fafc',
    subtitleActiveBg: '#facc15',
    subtitleActiveText: '#0f172a',
    gridColor: 'rgba(15, 23, 42, 0.055)',
  },
  'infographic-magazine': {
    id: 'vox-magazine',
    isDark: false,
    bg: '#ffffff',
    bgGradient: 'radial-gradient(circle at 85% 16%, rgba(16,185,129,0.09), transparent 42%), linear-gradient(180deg, #ffffff 0%, #f8fafc 100%)',
    surface: '#ffffff',
    surfaceBorder: 'rgba(15, 23, 42, 0.11)',
    ink: '#0f172a',
    muted: '#475569',
    accent: '#1d4ed8',
    secondary: '#7c3aed',
    success: '#16a34a',
    danger: '#e11d48',
    highlight: '#ea580c',
    subtitleBg: 'rgba(15, 23, 42, 0.93)',
    subtitleText: '#ffffff',
    subtitleActiveBg: '#38bdf8',
    subtitleActiveText: '#0f172a',
    gridColor: 'rgba(15, 23, 42, 0.05)',
  },
  'comic-storyboard': {
    id: 'bold-pop-creator',
    isDark: false,
    bg: '#fffbeb',
    bgGradient: 'radial-gradient(circle at 20% 20%, rgba(251,191,36,0.22), transparent 46%), linear-gradient(155deg, #fffbeb 0%, #fef3c7 100%)',
    surface: '#ffffff',
    surfaceBorder: '#111827',
    ink: '#111827',
    muted: '#374151',
    accent: '#dc2626',
    secondary: '#2563eb',
    success: '#16a34a',
    danger: '#dc2626',
    highlight: '#f59e0b',
    subtitleBg: '#111827',
    subtitleText: '#ffffff',
    subtitleActiveBg: '#facc15',
    subtitleActiveText: '#111827',
    gridColor: 'rgba(17, 24, 39, 0.06)',
  },
  'mindmap-organic': {
    id: 'emerald-studio',
    isDark: true,
    bg: '#0c1916',
    bgGradient: 'radial-gradient(circle at 22% 20%, rgba(52,211,153,0.18), transparent 46%), radial-gradient(circle at 80% 78%, rgba(251,191,36,0.14), transparent 48%), linear-gradient(160deg, #0a1613 0%, #10241f 100%)',
    surface: 'rgba(19, 44, 38, 0.84)',
    surfaceBorder: 'rgba(52, 211, 153, 0.28)',
    ink: '#ecfdf5',
    muted: '#a7f3d0',
    accent: '#34d399',
    secondary: '#38bdf8',
    success: '#4ade80',
    danger: '#fb7185',
    highlight: '#fbbf24',
    subtitleBg: 'rgba(6, 20, 16, 0.90)',
    subtitleText: '#ecfdf5',
    subtitleActiveBg: '#34d399',
    subtitleActiveText: '#052e16',
    gridColor: 'rgba(52, 211, 153, 0.08)',
  },
};

function isHexDark(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum < 128;
}

function resolveKineticTheme(storyboard: TimedStoryboard): KineticTheme {
  const base = KINETIC_THEMES[storyboard.presentationStyle] || KINETIC_THEMES['chalkboard-lecture'];
  const bt = storyboard.brandTheme;
  if (!bt) return base;

  const customBg = bt.backgroundColor && bt.backgroundColor.toLowerCase() !== '#ffffff';
  const isDark = customBg ? isHexDark(bt.backgroundColor) : base.isDark;

  return {
    ...base,
    isDark,
    bg: customBg ? bt.backgroundColor : base.bg,
    bgGradient: customBg
      ? `radial-gradient(circle at 18% 18%, ${bt.accentColor}26, transparent 48%), radial-gradient(circle at 82% 80%, ${bt.secondaryColor}20, transparent 50%), ${bt.backgroundColor}`
      : base.bgGradient,
    accent: bt.accentColor || base.accent,
    secondary: bt.secondaryColor || base.secondary,
    success: bt.successColor || base.success,
    danger: bt.warningColor || base.danger,
    highlight: bt.highlightColor || base.highlight,
    subtitleActiveBg: bt.highlightColor || bt.accentColor || base.subtitleActiveBg,
    subtitleActiveText: isHexDark(bt.highlightColor || bt.accentColor || '#fbbf24') ? '#ffffff' : '#0f172a',
  };
}

/**
 * Ensures every beat has dense millisecond-accurate wordTimings for word-by-word
 * highlighted subtitles (using real Edge TTS WordBoundary timings when present,
 * or character-weighted fallback timings for OpenAI/ElevenLabs/local TTS).
 */
function ensureBeatWordTimings(beat: TimedStoryboardBeat): WordTiming[] {
  const cleanTag = (s: string) =>
    s.replace(/\s*\[(?:laugh|chuckle|sigh|gasp|cough|clear\s+throat|shush|groan|snort|sniff)\]\s*/gi, ' ').trim();
  if (Array.isArray(beat.wordTimings) && beat.wordTimings.length >= 2) {
    return beat.wordTimings
      .map((w) => ({ ...w, text: cleanTag(w.text) }))
      .filter((w) => w.text.length > 0);
  }
  const tokens = cleanTag(beat.narration)
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return [];

  const dur = Math.max(800, beat.audioDurationMs || beat.endTimeMs - beat.startTimeMs);
  const weights = tokens.map((tok) => {
    const baseLen = Math.max(2, tok.replace(/[^\p{L}\p{N}]/gu, '').length);
    const pauseBonus = /[.!?।]$/.test(tok) ? 5 : /[,;:—]$/.test(tok) ? 2.5 : 0;
    return baseLen + pauseBonus;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;
  return tokens.map((text, idx) => {
    const sliceMs = Math.max(90, Math.round((weights[idx] / totalWeight) * dur));
    const offsetMs = Math.min(dur - 60, Math.round(cursor));
    cursor += sliceMs;
    return {
      text,
      offsetMs,
      durationMs: Math.max(80, Math.min(dur - offsetMs, sliceMs)),
    };
  });
}

type KineticLayoutKind =
  | 'kinetic-headline'
  | 'big-number-impact'
  | 'split-compare'
  | 'step-cards'
  | 'data-bars'
  | 'quote-callout'
  | 'bullet-checklist'
  | 'media-showcase'
  | 'echarts-viz'
  | 'undraw-editorial'
  | 'phone-showcase';

function mapSceneTypeToKineticLayout(
  beat: TimedStoryboardBeat,
  idx: number,
  resolvedPrimary?: ResolvedContextVisual,
): KineticLayoutKind {
  if (resolvedPrimary?.source === 'echarts-graph' && resolvedPrimary.chartSpec) {
    return 'echarts-viz';
  }
  if (
    (resolvedPrimary?.source === 'open-video' && (resolvedPrimary.videoFrameDataUrls?.length ?? 0) >= 2) ||
    (resolvedPrimary?.source === 'open-image' && Boolean(resolvedPrimary.imageDataUrl))
  ) {
    return 'media-showcase';
  }
  if (resolvedPrimary?.source === 'github-undraw' && resolvedPrimary.svg) {
    return 'undraw-editorial';
  }

  const st = beat.sceneType || '';
  if (st === 'big-stat' || beat.heroStat?.trim()) return 'big-number-impact';
  if (st === 'vs-battle' || st === 'before-after' || st === 'comparison-table') return 'split-compare';
  if (st === 'bar-chart' || st === 'funnel-diagram' || st === 'pyramid-layers') {
    if (beat.diagramItems && beat.diagramItems.length >= 2) return 'data-bars';
  }
  if (st === 'quote-spotlight' || st === 'comic-panel') return 'quote-callout';
  if (st === 'step-ladder' || st === 'illustrate-flow' || st === 'ingredients-merge') return 'step-cards';
  if (st === 'radial-cluster' || st === 'decision-branch') return 'bullet-checklist';

  // Rotate dynamically across rich info layouts so consecutive beats stay visually alive
  const cycle: KineticLayoutKind[] = [
    'kinetic-headline',
    'step-cards',
    'bullet-checklist',
    'quote-callout',
  ];
  return idx === 0 ? 'kinetic-headline' : cycle[idx % cycle.length];
}

interface KineticBeatPayload {
  index: number;
  beatId: string;
  title: string;
  narration: string;
  layout: KineticLayoutKind;
  accentColor: string;
  highlightPhrase: string;
  keyPoints: string[];
  calloutNote: string;
  actionLabel: string;
  heroStat: string;
  quoteText: string;
  speaker: string;
  diagramItems: Array<{ label: string; value?: number }>;
  startTimeMs: number;
  endTimeMs: number;
  clauseCuesMs: number[];
  wordTimings: WordTiming[];
  primaryIconSvg: string;
  primaryIconFrames?: string[];
  primaryIconFrameIntervalMs?: number;
  primaryIconFullColor: boolean;
  primaryIconSource: VisualSource;
  primaryIconSlug: string;
  primaryIconRepo: string;
  mediaImageUrl?: string;
  videoFrames?: string[];
  videoFps?: number;
  mediaAttribution?: string;
  chartFramesSvg?: string[];
  chartType?: string;
  secondaryIconSvg: string | null;
  animation: VisualAnimation;
  viralTag: string;
  /** Optional Play Store App screenshot or screen-recording frames for phone-showcase beats */
  phoneScreenUrl?: string;
  phoneDemoFrames?: string[];
  phoneDemoFps?: number;
  phoneAppBadge?: string;
}

interface KineticAppOutroPayload {
  enabled: boolean;
  mode: 'dedicated-app' | 'cross-promo-outro';
  appName: string;
  tagline: string;
  ratingText: string;
  ctaText: string;
  iconDataUrl?: string;
  screenDataUrl?: string;
  startTimeMs: number;
  durationMs: number;
}

interface KineticRenderPayload {
  title: string;
  summary: string;
  language: string;
  width: number;
  height: number;
  isPortrait: boolean;
  totalDurationMs: number;
  brandName: string;
  tagline: string;
  theme: KineticTheme;
  beats: KineticBeatPayload[];
  appOutro?: KineticAppOutroPayload;
}

function buildKineticHtml(payload: KineticRenderPayload): string {
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const { width, height, isPortrait, theme } = payload;

  return `<!doctype html>
<html lang="${payload.language === 'ne' ? 'ne' : 'en'}">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: ${theme.bg};
    color: ${theme.ink};
    font-family: "Noto Sans", "Noto Sans Devanagari", "Liberation Sans", "DejaVu Sans", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
    text-rendering: geometricPrecision;
  }

  #stage {
    position: relative;
    width: ${width}px;
    height: ${height}px;
    background: ${theme.bgGradient};
    overflow: hidden;
  }

  /* Animated Subtle Technical Grid */
  #bg-grid {
    position: absolute;
    inset: -80px;
    background-image:
      linear-gradient(to right, ${theme.gridColor} 1px, transparent 1px),
      linear-gradient(to bottom, ${theme.gridColor} 1px, transparent 1px);
    background-size: ${isPortrait ? 54 : 64}px ${isPortrait ? 54 : 64}px;
    will-change: transform;
  }

  /* Ambient glowing orbs using pure radial-gradient falloff (zero expensive CPU Gaussian blur!) */
  .bg-orb {
    position: absolute;
    border-radius: 50%;
    pointer-events: none;
    opacity: ${theme.isDark ? 0.34 : 0.20};
  }

  /* Top HUD Bar */
  #top-hud {
    position: absolute;
    top: ${isPortrait ? 64 : 36}px;
    left: ${isPortrait ? 56 : 64}px;
    right: ${isPortrait ? 56 : 64}px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    z-index: 20;
  }

  .hud-pill {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: ${isPortrait ? '12px 22px' : '10px 20px'};
    border-radius: 999px;
    background: ${theme.surface};
    border: 1.5px solid ${theme.surfaceBorder};
    font-size: ${isPortrait ? 24 : 20}px;
    font-weight: 700;
    letter-spacing: 0.02em;
    color: ${theme.ink};
    box-shadow: 0 8px 24px rgba(0,0,0,${theme.isDark ? 0.28 : 0.08});
  }

  .hud-dot {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: ${theme.accent};
  }

  /* Main Dynamic Visual Stage */
  #visual-stage {
    position: absolute;
    top: ${isPortrait ? 165 : 112}px;
    left: ${isPortrait ? 56 : 84}px;
    right: ${isPortrait ? 56 : 84}px;
    bottom: ${isPortrait ? 430 : 246}px;
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 10;
  }

  .beat-scene {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: ${isPortrait ? 34 : 26}px;
  }

  /* GitHub Open-Source SVG Icon Container */
  .icon-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 28px;
    background: ${theme.surface};
    border: 2.5px solid var(--beat-accent);
    box-shadow: 0 18px 46px rgba(0,0,0,${theme.isDark ? 0.35 : 0.12}), 0 0 0 8px color-mix(in srgb, var(--beat-accent) 14%, transparent);
    color: var(--beat-accent);
    flex-shrink: 0;
  }
  .icon-badge-lg {
    width: ${isPortrait ? 168 : 148}px;
    height: ${isPortrait ? 168 : 148}px;
  }
  .icon-badge-md {
    width: ${isPortrait ? 120 : 104}px;
    height: ${isPortrait ? 120 : 104}px;
    border-radius: 22px;
  }
  .icon-badge-sm {
    width: ${isPortrait ? 78 : 68}px;
    height: ${isPortrait ? 78 : 68}px;
    border-radius: 18px;
  }
  .icon-badge svg {
    width: 60%;
    height: 60%;
    display: block;
  }
  .icon-badge.full-color svg {
    width: 76%;
    height: 76%;
  }

  .viral-kicker {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: ${isPortrait ? '9px 22px' : '7px 18px'};
    border-radius: 999px;
    background: var(--beat-accent);
    color: #ffffff;
    font-size: ${isPortrait ? 24 : 20}px;
    font-weight: 900;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    box-shadow: 0 8px 24px color-mix(in srgb, var(--beat-accent) 42%, transparent);
  }

  /* Massive Editorial Typography */
  .big-headline {
    font-size: ${isPortrait ? 76 : 74}px;
    font-weight: 900;
    line-height: 1.12;
    letter-spacing: -0.025em;
    text-align: center;
    max-width: ${isPortrait ? 940 : 1480}px;
    color: ${theme.ink};
  }

  .highlight-sweep {
    position: relative;
    display: inline-block;
    padding: 4px 18px 8px;
    border-radius: 14px;
    z-index: 1;
  }
  .highlight-sweep-bg {
    position: absolute;
    left: 0;
    top: 4px;
    bottom: 4px;
    border-radius: 14px;
    background: var(--beat-accent);
    opacity: ${theme.isDark ? 0.32 : 0.20};
    z-index: -1;
  }

  .accent-rule {
    height: 7px;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--beat-accent), ${theme.highlight});
  }

  /* Synced Keypoint Info Pills */
  .kp-row {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: ${isPortrait ? 20 : 22}px;
    width: 100%;
    max-width: ${isPortrait ? 960 : 1520}px;
  }

  .info-card {
    background: ${theme.surface};
    border: 2px solid ${theme.surfaceBorder};
    border-radius: 22px;
    padding: ${isPortrait ? '24px 28px' : '22px 28px'};
    box-shadow: 0 14px 36px rgba(0,0,0,${theme.isDark ? 0.30 : 0.08});
    display: flex;
    align-items: center;
    gap: 18px;
  }
  .info-card.active-cue {
    border-color: var(--beat-accent);
    box-shadow: 0 18px 42px rgba(0,0,0,${theme.isDark ? 0.38 : 0.13}), 0 0 0 4px color-mix(in srgb, var(--beat-accent) 22%, transparent);
  }

  .kp-num {
    width: ${isPortrait ? 54 : 48}px;
    height: ${isPortrait ? 54 : 48}px;
    border-radius: 14px;
    background: var(--beat-accent);
    color: #ffffff;
    font-size: ${isPortrait ? 26 : 22}px;
    font-weight: 900;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .kp-text {
    font-size: ${isPortrait ? 34 : 30}px;
    font-weight: 800;
    line-height: 1.24;
    color: ${theme.ink};
  }

  .callout-pill {
    display: inline-flex;
    align-items: center;
    gap: 12px;
    padding: ${isPortrait ? '16px 30px' : '14px 28px'};
    border-radius: 999px;
    background: color-mix(in srgb, var(--beat-accent) ${theme.isDark ? '24%' : '14%'}, ${theme.surface});
    border: 2px solid var(--beat-accent);
    color: ${theme.isDark ? '#ffffff' : theme.ink};
    font-size: ${isPortrait ? 30 : 26}px;
    font-weight: 800;
    box-shadow: 0 10px 28px rgba(0,0,0,${theme.isDark ? 0.3 : 0.09});
  }

  /* Big Number Impact Layout */
  .stat-hero-wrap {
    display: flex;
    flex-direction: ${isPortrait ? 'column' : 'row'};
    align-items: center;
    justify-content: center;
    gap: ${isPortrait ? 36 : 64}px;
    width: 100%;
  }
  .stat-mega {
    font-size: ${isPortrait ? 164 : 172}px;
    font-weight: 900;
    line-height: 0.96;
    letter-spacing: -0.04em;
    color: var(--beat-accent);
    text-shadow: 0 12px 38px color-mix(in srgb, var(--beat-accent) 34%, transparent);
  }
  .stat-bar-track {
    width: ${isPortrait ? 640 : 540}px;
    height: 22px;
    border-radius: 999px;
    background: ${theme.surfaceBorder};
    overflow: hidden;
  }
  .stat-bar-fill {
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--beat-accent), ${theme.highlight});
  }

  /* Split Compare Layout */
  .split-grid {
    display: grid;
    grid-template-columns: ${isPortrait ? '1fr' : '1fr auto 1fr'};
    gap: ${isPortrait ? 24 : 32}px;
    align-items: center;
    width: 100%;
    max-width: ${isPortrait ? 940 : 1560}px;
  }
  .compare-panel {
    background: ${theme.surface};
    border-radius: 26px;
    padding: ${isPortrait ? '30px 32px' : '36px 38px'};
    border: 3px solid ${theme.surfaceBorder};
    display: flex;
    flex-direction: column;
    gap: 18px;
    box-shadow: 0 18px 44px rgba(0,0,0,${theme.isDark ? 0.32 : 0.09});
  }
  .compare-panel.left { border-color: ${theme.danger}; }
  .compare-panel.right { border-color: ${theme.success}; }
  .vs-orb {
    width: ${isPortrait ? 86 : 92}px;
    height: ${isPortrait ? 86 : 92}px;
    margin: 0 auto;
    border-radius: 50%;
    background: ${theme.ink};
    color: ${theme.bg};
    font-size: 32px;
    font-weight: 900;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 12px 32px rgba(0,0,0,0.28);
  }

  /* Data Bars Layout */
  .bars-stack {
    display: flex;
    flex-direction: column;
    gap: ${isPortrait ? 22 : 20}px;
    width: 100%;
    max-width: ${isPortrait ? 900 : 1280}px;
  }
  .bar-row {
    background: ${theme.surface};
    border: 2px solid ${theme.surfaceBorder};
    border-radius: 18px;
    padding: 18px 24px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .bar-row-head {
    display: flex;
    justify-content: space-between;
    font-size: ${isPortrait ? 30 : 27}px;
    font-weight: 800;
  }
  .bar-track {
    width: 100%;
    height: 20px;
    border-radius: 999px;
    background: ${theme.surfaceBorder};
    overflow: hidden;
  }
  .bar-fill {
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--beat-accent), ${theme.secondary});
  }

  /* Quote Callout Layout */
  .quote-box {
    position: relative;
    background: ${theme.surface};
    border: 2.5px solid ${theme.surfaceBorder};
    border-left: 12px solid var(--beat-accent);
    border-radius: 26px;
    padding: ${isPortrait ? '44px 40px' : '46px 56px'};
    max-width: ${isPortrait ? 940 : 1420}px;
    width: 100%;
    box-shadow: 0 22px 54px rgba(0,0,0,${theme.isDark ? 0.34 : 0.1});
    display: flex;
    flex-direction: column;
    gap: 24px;
  }
  .quote-text {
    font-size: ${isPortrait ? 52 : 52}px;
    font-weight: 850;
    line-height: 1.24;
    color: ${theme.ink};
  }

  /* Open-Source Stock Photo & Looping Video B-Roll Card */
  .media-layout {
    display: flex;
    flex-direction: ${isPortrait ? 'column' : 'row'};
    align-items: center;
    justify-content: center;
    gap: ${isPortrait ? 28 : 44}px;
    width: 100%;
    max-width: ${isPortrait ? 960 : 1620}px;
  }
  .media-frame-card {
    position: relative;
    width: ${isPortrait ? 860 : 760}px;
    height: ${isPortrait ? 540 : 460}px;
    border-radius: 28px;
    overflow: hidden;
    border: 3px solid color-mix(in srgb, var(--beat-accent) 65%, ${theme.surfaceBorder});
    box-shadow: 0 24px 64px rgba(0,0,0,${theme.isDark ? 0.52 : 0.18}), 0 0 0 6px color-mix(in srgb, var(--beat-accent) 16%, transparent);
    background: ${theme.isDark ? '#020617' : '#e2e8f0'};
    flex-shrink: 0;
  }
  .media-frame-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    transform-origin: center center;
  }
  .media-frame-scrim {
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg, rgba(0,0,0,0.06) 0%, rgba(0,0,0,0.0) 58%, rgba(0,0,0,0.52) 100%);
    pointer-events: none;
  }
  .media-broll-badge {
    position: absolute;
    top: 18px;
    left: 18px;
    padding: 8px 16px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.82);
    border: 1.5px solid rgba(255,255,255,0.22);
    color: #f8fafc;
    font-size: 16px;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .media-credit-chip {
    position: absolute;
    bottom: 14px;
    right: 16px;
    padding: 5px 12px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.72);
    color: rgba(248, 250, 252, 0.88);
    font-size: 13px;
    font-weight: 600;
    max-width: 70%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .media-text-col {
    display: flex;
    flex-direction: column;
    align-items: ${isPortrait ? 'center' : 'flex-start'};
    gap: 20px;
    flex: 1;
    min-width: 0;
  }

  /* Apache ECharts / Rough.js Animated Graph Card */
  .echarts-stage-card {
    width: ${isPortrait ? 900 : 1080}px;
    background: ${theme.surface};
    border: 2.5px solid color-mix(in srgb, var(--beat-accent) 45%, ${theme.surfaceBorder});
    border-radius: 28px;
    padding: ${isPortrait ? '24px 20px' : '22px 28px'};
    box-shadow: 0 22px 58px rgba(0,0,0,${theme.isDark ? 0.40 : 0.11});
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }
  .echarts-svg-wrap {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .echarts-svg-wrap svg {
    width: 100%;
    height: auto;
    max-height: ${isPortrait ? 520 : 440}px;
    display: block;
  }

  /* GitHub unDraw Editorial Scene Container */
  .undraw-hero-box {
    width: ${isPortrait ? 560 : 540}px;
    height: ${isPortrait ? 390 : 370}px;
    background: ${theme.surface};
    border: 2.5px solid color-mix(in srgb, var(--beat-accent) 40%, ${theme.surfaceBorder});
    border-radius: 28px;
    padding: 24px;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 20px 52px rgba(0,0,0,${theme.isDark ? 0.36 : 0.09});
    flex-shrink: 0;
  }
  .undraw-hero-box svg {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  /* Animated Smartphone Mockup Scene (Play Store App Marketing) */
  .phone-showcase-wrap {
    width: 100%;
    display: flex;
    flex-direction: ${isPortrait ? 'column' : 'row'};
    align-items: center;
    justify-content: center;
    gap: ${isPortrait ? 26 : 54}px;
  }
  .phone-device-bezel {
    position: relative;
    width: ${isPortrait ? 390 : 300}px;
    height: ${isPortrait ? 760 : 590}px;
    border-radius: ${isPortrait ? 48 : 38}px;
    padding: ${isPortrait ? 13 : 10}px;
    background: linear-gradient(145deg, #273244 0%, #0b0f19 52%, #1e293b 100%);
    box-shadow:
      0 30px 75px rgba(0, 0, 0, 0.58),
      0 0 0 2.5px rgba(255, 255, 255, 0.16),
      0 0 65px color-mix(in srgb, var(--beat-accent) 34%, transparent);
    flex-shrink: 0;
  }
  .phone-screen-viewport {
    position: relative;
    width: 100%;
    height: 100%;
    border-radius: ${isPortrait ? 37 : 29}px;
    overflow: hidden;
    background: #020617;
  }
  .phone-screen-viewport img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .phone-notch {
    position: absolute;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    width: ${isPortrait ? 110 : 86}px;
    height: ${isPortrait ? 24 : 20}px;
    border-radius: 999px;
    background: #020617;
    z-index: 6;
    box-shadow: 0 2px 8px rgba(0,0,0,0.45);
  }
  .phone-glass-glare {
    position: absolute;
    inset: 0;
    background: linear-gradient(125deg, rgba(255,255,255,0.14) 0%, transparent 38%, transparent 100%);
    pointer-events: none;
    z-index: 5;
  }
  .phone-tap-ring {
    position: absolute;
    width: 58px;
    height: 58px;
    border-radius: 999px;
    border: 4px solid var(--beat-accent);
    background: color-mix(in srgb, var(--beat-accent) 26%, transparent);
    box-shadow: 0 0 26px color-mix(in srgb, var(--beat-accent) 70%, transparent);
    pointer-events: none;
    z-index: 7;
  }
  .phone-text-col {
    display: flex;
    flex-direction: column;
    align-items: ${isPortrait ? 'center' : 'flex-start'};
    gap: ${isPortrait ? 16 : 22}px;
    flex: 1;
    min-width: 0;
    max-width: ${isPortrait ? 920 : 620}px;
  }

  /* Play Store Cross-Promo & App Download Outro Overlay */
  #app-outro-overlay {
    position: absolute;
    inset: 0;
    z-index: 35;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: ${isPortrait ? '130px 56px 120px' : '70px 100px'};
    background: radial-gradient(circle at 22% 18%, color-mix(in srgb, ${theme.accent} 26%, transparent), transparent 52%),
      radial-gradient(circle at 80% 82%, color-mix(in srgb, ${theme.highlight} 20%, transparent), transparent 54%),
      rgba(9, 13, 24, 0.95);
    opacity: 0;
    pointer-events: none;
  }
  .outro-card {
    width: 100%;
    max-width: ${isPortrait ? 940 : 1240}px;
    display: flex;
    flex-direction: ${isPortrait ? 'column' : 'row'};
    align-items: center;
    justify-content: center;
    gap: ${isPortrait ? 38 : 64}px;
  }
  .outro-phone {
    position: relative;
    width: ${isPortrait ? 320 : 270}px;
    height: ${isPortrait ? 620 : 530}px;
    border-radius: 40px;
    padding: 11px;
    background: linear-gradient(145deg, #334155 0%, #090d18 55%, #1e293b 100%);
    box-shadow:
      0 32px 80px rgba(0,0,0,0.65),
      0 0 0 2.5px rgba(255,255,255,0.18),
      0 0 70px color-mix(in srgb, ${theme.accent} 38%, transparent);
    flex-shrink: 0;
  }
  .outro-info-col {
    display: flex;
    flex-direction: column;
    align-items: ${isPortrait ? 'center' : 'flex-start'};
    text-align: ${isPortrait ? 'center' : 'left'};
    gap: 20px;
    color: #f8fafc;
  }
  .outro-app-header {
    display: flex;
    align-items: center;
    gap: 22px;
  }
  .outro-app-icon {
    width: ${isPortrait ? 114 : 104}px;
    height: ${isPortrait ? 114 : 104}px;
    border-radius: 26px;
    object-fit: cover;
    box-shadow: 0 14px 36px rgba(0,0,0,0.5), 0 0 0 2px rgba(255,255,255,0.2);
    background: #1e293b;
  }
  .outro-rating-pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 8px 18px;
    border-radius: 999px;
    background: rgba(250, 204, 21, 0.16);
    border: 1.5px solid rgba(250, 204, 21, 0.5);
    color: #fde047;
    font-size: ${isPortrait ? 22 : 20}px;
    font-weight: 800;
  }
  .outro-app-title {
    font-size: ${isPortrait ? 64 : 58}px;
    font-weight: 900;
    line-height: 1.08;
    letter-spacing: -0.02em;
    color: #ffffff;
  }
  .outro-app-tagline {
    font-size: ${isPortrait ? 30 : 26}px;
    font-weight: 600;
    line-height: 1.35;
    color: #cbd5e1;
    max-width: ${isPortrait ? 820 : 620}px;
  }
  .gplay-badge {
    display: inline-flex;
    align-items: center;
    gap: 18px;
    padding: 18px 34px;
    border-radius: 22px;
    background: #000000;
    border: 2.5px solid rgba(255,255,255,0.38);
    box-shadow: 0 18px 44px rgba(0,0,0,0.55), 0 0 38px color-mix(in srgb, ${theme.accent} 38%, transparent);
    color: #ffffff;
  }
  .gplay-cta-sub {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 12px 26px;
    border-radius: 999px;
    background: linear-gradient(90deg, ${theme.accent}, ${theme.highlight});
    color: #090d18;
    font-size: ${isPortrait ? 25 : 22}px;
    font-weight: 900;
    box-shadow: 0 12px 32px color-mix(in srgb, ${theme.accent} 45%, transparent);
  }

  /* Word-by-Word Highlighted Subtitle Dock */
  #subtitle-dock {
    position: absolute;
    left: ${isPortrait ? 44 : 110}px;
    right: ${isPortrait ? 44 : 110}px;
    bottom: ${isPortrait ? 132 : 56}px;
    display: flex;
    justify-content: center;
    z-index: 30;
  }

  #subtitle-box {
    background: ${theme.subtitleBg};
    border: 2px solid rgba(255,255,255,0.14);
    border-radius: 24px;
    padding: ${isPortrait ? '22px 30px' : '18px 34px'};
    box-shadow: 0 20px 54px rgba(0,0,0,0.42);
    max-width: 100%;
    text-align: center;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: ${isPortrait ? '10px 12px' : '8px 12px'};
  }

  .sub-word {
    display: inline-block;
    font-size: ${isPortrait ? 44 : 38}px;
    font-weight: 900;
    line-height: 1.2;
    padding: ${isPortrait ? '5px 12px' : '4px 11px'};
    border-radius: 12px;
    color: ${theme.subtitleText};
    letter-spacing: -0.01em;
    transform-origin: center center;
  }

  .sub-word.spoken {
    opacity: 0.96;
  }
  .sub-word.upcoming {
    opacity: 0.42;
  }
  .sub-word.active {
    background: ${theme.subtitleActiveBg};
    color: ${theme.subtitleActiveText};
    opacity: 1;
    box-shadow: 0 6px 22px color-mix(in srgb, ${theme.subtitleActiveBg} 55%, transparent);
  }

  /* Bottom Timeline Progress Bar */
  #timeline-bar {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: ${isPortrait ? 10 : 8}px;
    background: rgba(148, 163, 184, 0.22);
    z-index: 40;
  }
  #timeline-fill {
    height: 100%;
    width: 0%;
    background: linear-gradient(90deg, ${theme.accent}, ${theme.highlight});
  }
</style>
</head>
<body>
  <div id="stage">
    <div id="bg-grid"></div>
    <div id="orb-a" class="bg-orb" style="width:${isPortrait ? 680 : 780}px;height:${isPortrait ? 680 : 780}px;background:radial-gradient(circle, ${theme.accent} 0%, transparent 68%);left:-180px;top:-160px;"></div>
    <div id="orb-b" class="bg-orb" style="width:${isPortrait ? 620 : 720}px;height:${isPortrait ? 620 : 720}px;background:radial-gradient(circle, ${theme.secondary} 0%, transparent 68%);right:-180px;bottom:100px;"></div>

    <div id="top-hud">
      <div class="hud-pill">
        <span class="hud-dot" id="hud-dot"></span>
        <span id="hud-brand">${payload.brandName ? escapeHtmlInline(payload.brandName) : escapeHtmlInline(payload.title.slice(0, 34))}</span>
      </div>
      <div class="hud-pill" id="hud-step">01 / ${String(payload.beats.length).padStart(2, '0')}</div>
    </div>

    <div id="visual-stage"></div>

    <div id="app-outro-overlay"></div>

    <div id="subtitle-dock">
      <div id="subtitle-box"></div>
    </div>

    <div id="timeline-bar"><div id="timeline-fill"></div></div>
  </div>

<script>
(function() {
  const DATA = ${safeJson};
  const visualStage = document.getElementById('visual-stage');
  const appOutroOverlay = document.getElementById('app-outro-overlay');
  const subtitleDock = document.getElementById('subtitle-dock');
  const subtitleBox = document.getElementById('subtitle-box');
  const hudStep = document.getElementById('hud-step');
  const hudDot = document.getElementById('hud-dot');
  const timelineFill = document.getElementById('timeline-fill');
  const bgGrid = document.getElementById('bg-grid');
  const orbA = document.getElementById('orb-a');
  const orbB = document.getElementById('orb-b');

  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
  function easeOutCubic(t) { return 1 - Math.pow(1 - clamp(t, 0, 1), 3); }
  function easeOutBack(t) {
    const x = clamp(t, 0, 1);
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  }
  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Group word timings into crisp readable subtitle chunks (4 words on portrait, 7 on landscape)
  const CHUNK_SIZE = DATA.isPortrait ? 4 : 7;
  const beatChunks = DATA.beats.map((b) => {
    const chunks = [];
    const words = b.wordTimings || [];
    for (let i = 0; i < words.length; i += CHUNK_SIZE) {
      const slice = words.slice(i, i + CHUNK_SIZE);
      if (slice.length === 0) continue;
      const startMs = b.startTimeMs + slice[0].offsetMs;
      const last = slice[slice.length - 1];
      const nextChunkStart = words[i + CHUNK_SIZE] ? b.startTimeMs + words[i + CHUNK_SIZE].offsetMs : b.endTimeMs + 220;
      const endMs = Math.max(b.startTimeMs + last.offsetMs + last.durationMs + 80, nextChunkStart);
      chunks.push({ startMs, endMs, words: slice });
    }
    return chunks;
  });

  function parseHeroNumber(raw) {
    const m = /(-?\\d+(?:\\.\\d+)?)/.exec(String(raw || ''));
    if (!m) return null;
    const num = parseFloat(m[1]);
    const idx = m.index;
    return {
      prefix: raw.slice(0, idx),
      num,
      decimals: m[1].includes('.') ? m[1].split('.')[1].length : 0,
      suffix: raw.slice(idx + m[1].length),
    };
  }

  function renderHeadlineWithHighlight(title, phrase, sweepPct) {
    const cleanTitle = String(title || '');
    const cleanPhrase = String(phrase || '').trim();
    if (cleanPhrase && cleanTitle.toLowerCase().includes(cleanPhrase.toLowerCase())) {
      const idx = cleanTitle.toLowerCase().indexOf(cleanPhrase.toLowerCase());
      const before = esc(cleanTitle.slice(0, idx));
      const mid = esc(cleanTitle.slice(idx, idx + cleanPhrase.length));
      const after = esc(cleanTitle.slice(idx + cleanPhrase.length));
      return before + '<span class="highlight-sweep"><span class="highlight-sweep-bg" style="width:' + sweepPct.toFixed(1) + '%"></span>' + mid + '</span>' + after;
    }
    // Highlight the final 1-2 punch words automatically
    const parts = cleanTitle.split(/\\s+/);
    if (parts.length >= 3) {
      const cut = parts.length - (parts.length >= 5 ? 2 : 1);
      const before = esc(parts.slice(0, cut).join(' ')) + ' ';
      const mid = esc(parts.slice(cut).join(' '));
      return before + '<span class="highlight-sweep"><span class="highlight-sweep-bg" style="width:' + sweepPct.toFixed(1) + '%"></span>' + mid + '</span>';
    }
    return '<span class="highlight-sweep"><span class="highlight-sweep-bg" style="width:' + sweepPct.toFixed(1) + '%"></span>' + esc(cleanTitle) + '</span>';
  }

  function applyIconDrawAnimation(container, drawProgress) {
    const paths = container.querySelectorAll('.gh-icon-stroke path, .gh-icon-stroke circle, .gh-icon-stroke rect, .gh-icon-stroke line, .gh-icon-stroke polyline, .gh-icon-stroke polygon');
    paths.forEach((el) => {
      try {
        const len = typeof el.getTotalLength === 'function' ? el.getTotalLength() : 60;
        if (len > 0 && Number.isFinite(len)) {
          el.style.strokeDasharray = String(len);
          el.style.strokeDashoffset = String(len * (1 - clamp(drawProgress, 0, 1)));
        }
      } catch {}
    });
  }

  function resolveActiveBeatIndex(tMs) {
    for (let i = 0; i < DATA.beats.length; i += 1) {
      const b = DATA.beats[i];
      const nextStart = i + 1 < DATA.beats.length ? DATA.beats[i + 1].startTimeMs : DATA.totalDurationMs + 1000;
      if (tMs >= b.startTimeMs - 120 && tMs < nextStart - 120) {
        return i;
      }
    }
    return tMs < (DATA.beats[0]?.startTimeMs ?? 0) ? 0 : DATA.beats.length - 1;
  }

  function renderBeatVisual(beat, localMs, beatDurMs) {
    const cues = beat.clauseCuesMs && beat.clauseCuesMs.length >= 4
      ? beat.clauseCuesMs
      : [0, beatDurMs * 0.28, beatDurMs * 0.56, beatDurMs * 0.78];

    const enterP = easeOutCubic(localMs / 380);
    const exitFade = beatDurMs - localMs < 180 ? clamp((beatDurMs - localMs) / 180, 0.15, 1) : 1;
    const sceneOp = clamp(enterP * exitFade, 0, 1);
    const sceneY = (1 - enterP) * 28;
    const iconDrawP = easeOutCubic((localMs - 60) / 560);
    const sweepPct = easeOutCubic((localMs - 220) / 480) * 100;

    // Context-matched animation transform driven purely by deterministic f(localMs)!
    const anim = beat.animation || 'stroke-draw';
    let iconTx = 0;
    let iconTy = Math.sin(localMs / 480) * 6;
    let iconScale = easeOutBack(localMs / 440);
    let iconRot = 0;

    if (anim === 'shake-pop') {
      iconScale = easeOutBack(localMs / 300);
      const decay = Math.exp(-localMs / 240);
      iconRot = Math.sin(localMs * 0.048) * 11 * decay;
      iconTy = Math.sin(localMs / 380) * 4;
    } else if (anim === 'zoom-reveal') {
      iconScale = 0.42 + 0.58 * easeOutBack(localMs / 520);
      iconTy = (1 - easeOutCubic(localMs / 420)) * 22 + Math.sin(localMs / 540) * 4;
    } else if (anim === 'rise-bounce') {
      const lift = 1 - easeOutBack(localMs / 480);
      iconTy = lift * 48 + Math.sin(localMs / 420) * -7;
      iconScale = 0.72 + 0.28 * easeOutCubic(localMs / 360);
    } else if (anim === 'orbit-float') {
      iconTx = Math.sin(localMs / 680) * 8;
      iconTy = Math.cos(localMs / 540) * 8;
      iconRot = Math.sin(localMs / 750) * 5;
    } else if (anim === 'counter-surge') {
      iconScale = 0.8 + 0.2 * easeOutBack(localMs / 400) + Math.sin(localMs / 320) * 0.03;
    }

    const iconTransformStr = 'translate(' + iconTx.toFixed(1) + 'px,' + iconTy.toFixed(1) + 'px) scale(' + clamp(iconScale, 0.25, 1.25).toFixed(3) + ') rotate(' + iconRot.toFixed(1) + 'deg)';
    const iconColorCls = beat.primaryIconFullColor ? ' full-color' : '';

    // Support deterministic multi-frame custom SVG flipbooks (GIF-like animation)!
    let activePrimarySvg = beat.primaryIconSvg;
    if (Array.isArray(beat.primaryIconFrames) && beat.primaryIconFrames.length > 1) {
      const interval = Math.max(120, beat.primaryIconFrameIntervalMs || 280);
      const fIdx = Math.floor(localMs / interval) % beat.primaryIconFrames.length;
      activePrimarySvg = beat.primaryIconFrames[fIdx];
    }

    const kickerP = beat.viralTag ? easeOutBack((localMs - 40) / 340) : 0;
    const kickerHtml = beat.viralTag
      ? '<div class="viral-kicker" style="opacity:' + clamp(kickerP, 0, 1).toFixed(3) + ';transform:scale(' + clamp(kickerP, 0.7, 1.05).toFixed(3) + ')">⚡ ' + esc(beat.viralTag) + '</div>'
      : '';

    // Determine which cue stage (0..3) is currently active in the spoken subtitle
    let activeCue = 0;
    if (localMs >= cues[3]) activeCue = 3;
    else if (localMs >= cues[2]) activeCue = 2;
    else if (localMs >= cues[1]) activeCue = 1;

    const kps = (beat.keyPoints || []).slice(0, 3);
    const cueStartFor = (idx) => {
      if (idx === 0) return cues[1] ?? beatDurMs * 0.24;
      if (idx === 1) return cues[2] ?? beatDurMs * 0.52;
      return cues[3] ?? beatDurMs * 0.72;
    };

    const accent = beat.accentColor || DATA.theme.accent;
    hudDot.style.background = accent;
    hudStep.textContent = String(beat.index + 1).padStart(2, '0') + ' / ' + String(DATA.beats.length).padStart(2, '0');

    let html = '';

    if (beat.layout === 'phone-showcase' && (beat.phoneScreenUrl || (Array.isArray(beat.phoneDemoFrames) && beat.phoneDemoFrames.length > 0))) {
      const phoneP = easeOutBack((localMs - 80) / 480);
      const floatY = Math.sin(localMs / 580) * 7;
      const tiltDeg = Math.sin(localMs / 820) * 1.6 - 1.2;
      const kbScale = 1.0 + 0.06 * clamp(localMs / Math.max(1000, beatDurMs), 0, 1);
      let screenSrc = beat.phoneScreenUrl || '';
      if (Array.isArray(beat.phoneDemoFrames) && beat.phoneDemoFrames.length >= 2) {
        const demoFps = beat.phoneDemoFps || 12;
        const fIdx = Math.floor((localMs / 1000) * demoFps) % beat.phoneDemoFrames.length;
        screenSrc = beat.phoneDemoFrames[fIdx];
      }
      // Pulsing tap-ripple pointer on the phone screen
      const tapCycle = ((localMs + 400) % 1600) / 1600;
      const tapScale = 0.45 + tapCycle * 1.15;
      const tapOp = tapCycle < 0.2 ? tapCycle * 4.5 : Math.max(0, 1 - (tapCycle - 0.2) / 0.8);
      const kpHtml = kps.slice(0, 2).map((kp, i) => {
        const p = easeOutCubic((localMs - cueStartFor(i)) / 360);
        const isAct = activeCue === i + 1;
        return '<div class="info-card' + (isAct ? ' active-cue' : '') + '" style="width:100%;opacity:' + p.toFixed(3) + ';transform:translateY(' + ((1 - p) * 20).toFixed(1) + 'px)"><div class="kp-num">' + (i + 1) + '</div><div class="kp-text">' + esc(kp) + '</div></div>';
      }).join('');

      html = '<div class="beat-scene" style="--beat-accent:' + accent + ';opacity:' + sceneOp.toFixed(3) + ';transform:translateY(' + sceneY.toFixed(1) + 'px)">' +
        kickerHtml +
        '<div class="phone-showcase-wrap">' +
          '<div class="phone-device-bezel" style="opacity:' + clamp(phoneP, 0, 1).toFixed(3) + ';transform:translateY(' + (floatY + (1 - clamp(phoneP, 0, 1)) * 45).toFixed(1) + 'px) rotate(' + tiltDeg.toFixed(2) + 'deg) scale(' + (0.86 + 0.14 * clamp(phoneP, 0, 1)).toFixed(3) + ')">' +
            '<div class="phone-screen-viewport">' +
              '<div class="phone-notch"></div>' +
              '<img src="' + screenSrc + '" style="transform:scale(' + kbScale.toFixed(3) + ')" />' +
              '<div class="phone-glass-glare"></div>' +
              '<div class="phone-tap-ring" style="left:58%;top:54%;opacity:' + (tapOp * 0.9).toFixed(3) + ';transform:translate(-50%,-50%) scale(' + tapScale.toFixed(3) + ')"></div>' +
            '</div>' +
          '</div>' +
          '<div class="phone-text-col">' +
            '<div class="big-headline" style="font-size:' + (DATA.isPortrait ? 52 : 54) + 'px;text-align:' + (DATA.isPortrait ? 'center' : 'left') + '">' + renderHeadlineWithHighlight(beat.title, beat.highlightPhrase, sweepPct) + '</div>' +
            (kpHtml ? '<div class="kp-row" style="justify-content:' + (DATA.isPortrait ? 'center' : 'flex-start') + '">' + kpHtml + '</div>' : '') +
            (beat.calloutNote ? '<div class="callout-pill">✦ ' + esc(beat.calloutNote) + '</div>' : '') +
          '</div>' +
        '</div>' +
      '</div>';
    } else if (beat.layout === 'echarts-viz' && Array.isArray(beat.chartFramesSvg) && beat.chartFramesSvg.length > 0) {
      const chartP = easeOutCubic((localMs - 80) / 1050);
      const frameIdx = Math.min(
        beat.chartFramesSvg.length - 1,
        Math.max(0, Math.floor(chartP * beat.chartFramesSvg.length)),
      );
      const cardP = easeOutCubic((localMs - 60) / 400);
      const callP = beat.calloutNote ? easeOutBack((localMs - cues[3]) / 360) : 0;
      const kpHtml = kps.slice(0, 2).map((kp, i) => {
        const p = easeOutCubic((localMs - cueStartFor(i)) / 360);
        const isAct = activeCue === i + 1;
        return '<div class="info-card' + (isAct ? ' active-cue' : '') + '" style="opacity:' + p.toFixed(3) + ';transform:translateY(' + ((1 - p) * 20).toFixed(1) + 'px)"><div class="kp-num">' + (i + 1) + '</div><div class="kp-text" style="font-size:' + (DATA.isPortrait ? 28 : 24) + 'px">' + esc(kp) + '</div></div>';
      }).join('');

      html = '<div class="beat-scene" style="--beat-accent:' + accent + ';opacity:' + sceneOp.toFixed(3) + ';transform:translateY(' + sceneY.toFixed(1) + 'px)">' +
        kickerHtml +
        '<div class="big-headline" style="font-size:' + (DATA.isPortrait ? 54 : 52) + 'px">' + renderHeadlineWithHighlight(beat.title, beat.highlightPhrase, sweepPct) + '</div>' +
        '<div class="echarts-stage-card" style="opacity:' + cardP.toFixed(3) + ';transform:scale(' + (0.94 + 0.06 * cardP).toFixed(3) + ')">' +
          '<div class="echarts-svg-wrap">' + beat.chartFramesSvg[frameIdx] + '</div>' +
        '</div>' +
        (kpHtml ? '<div class="kp-row">' + kpHtml + '</div>' : '') +
        (beat.calloutNote ? '<div class="callout-pill" style="opacity:' + clamp(callP, 0, 1).toFixed(3) + '">📊 ' + esc(beat.calloutNote) + '</div>' : '') +
      '</div>';
    } else if (beat.layout === 'media-showcase' && (beat.mediaImageUrl || (beat.videoFrames && beat.videoFrames.length > 0))) {
      const isVideo = Array.isArray(beat.videoFrames) && beat.videoFrames.length >= 2;
      let activeSrc = beat.mediaImageUrl || '';
      if (isVideo) {
        const vFps = beat.videoFps || 12;
        const vIdx = Math.floor((localMs / 1000) * vFps) % beat.videoFrames.length;
        activeSrc = beat.videoFrames[vIdx];
      }
      const kbProgress = clamp(localMs / Math.max(1200, beatDurMs), 0, 1);
      const kbScale = isVideo ? (1.01 + 0.04 * kbProgress) : (1.02 + 0.10 * kbProgress);
      const kbTx = isVideo ? 0 : ((beat.index % 2 === 0 ? 1 : -1) * 14 * (kbProgress - 0.5));
      const cardP = easeOutCubic((localMs - 80) / 420);
      const kpHtml = kps.slice(0, 3).map((kp, i) => {
        const p = easeOutCubic((localMs - cueStartFor(i)) / 360);
        const isAct = activeCue === i + 1;
        return '<div class="info-card' + (isAct ? ' active-cue' : '') + '" style="width:100%;opacity:' + p.toFixed(3) + ';transform:translateY(' + ((1 - p) * 20).toFixed(1) + 'px)"><div class="kp-num">' + (i + 1) + '</div><div class="kp-text" style="font-size:' + (DATA.isPortrait ? 30 : 26) + 'px">' + esc(kp) + '</div></div>';
      }).join('');
      const callP = beat.calloutNote ? easeOutBack((localMs - cues[3]) / 360) : 0;

      html = '<div class="beat-scene" style="--beat-accent:' + accent + ';opacity:' + sceneOp.toFixed(3) + ';transform:translateY(' + sceneY.toFixed(1) + 'px)">' +
        kickerHtml +
        '<div class="media-layout">' +
          '<div class="media-frame-card" style="opacity:' + cardP.toFixed(3) + ';transform:scale(' + (0.92 + 0.08 * cardP).toFixed(3) + ')">' +
            '<img class="media-frame-img" src="' + activeSrc + '" style="transform:scale(' + kbScale.toFixed(3) + ') translateX(' + kbTx.toFixed(1) + 'px)" />' +
            '<div class="media-frame-scrim"></div>' +
            (isVideo ? '<div class="media-broll-badge">▶ OPEN B-ROLL</div>' : '') +
            (beat.mediaAttribution ? '<div class="media-credit-chip">' + esc(beat.mediaAttribution) + '</div>' : '') +
          '</div>' +
          '<div class="media-text-col">' +
            '<div class="big-headline" style="font-size:' + (DATA.isPortrait ? 56 : 56) + 'px;text-align:' + (DATA.isPortrait ? 'center' : 'left') + '">' + renderHeadlineWithHighlight(beat.title, beat.highlightPhrase, sweepPct) + '</div>' +
            kpHtml +
            (beat.calloutNote ? '<div class="callout-pill" style="opacity:' + clamp(callP, 0, 1).toFixed(3) + '">✦ ' + esc(beat.calloutNote) + '</div>' : '') +
          '</div>' +
        '</div>' +
      '</div>';
    } else if (beat.layout === 'undraw-editorial' && activePrimarySvg) {
      const cardP = easeOutCubic((localMs - 80) / 420);
      const kpHtml = kps.slice(0, 3).map((kp, i) => {
        const p = easeOutCubic((localMs - cueStartFor(i)) / 360);
        const isAct = activeCue === i + 1;
        return '<div class="info-card' + (isAct ? ' active-cue' : '') + '" style="width:100%;opacity:' + p.toFixed(3) + ';transform:translateY(' + ((1 - p) * 20).toFixed(1) + 'px)"><div class="kp-num">' + (i + 1) + '</div><div class="kp-text" style="font-size:' + (DATA.isPortrait ? 30 : 26) + 'px">' + esc(kp) + '</div></div>';
      }).join('');
      const callP = beat.calloutNote ? easeOutBack((localMs - cues[3]) / 360) : 0;

      html = '<div class="beat-scene" style="--beat-accent:' + accent + ';opacity:' + sceneOp.toFixed(3) + ';transform:translateY(' + sceneY.toFixed(1) + 'px)">' +
        kickerHtml +
        '<div class="media-layout">' +
          '<div class="undraw-hero-box" style="opacity:' + cardP.toFixed(3) + ';transform:' + iconTransformStr + '">' + activePrimarySvg + '</div>' +
          '<div class="media-text-col">' +
            '<div class="big-headline" style="font-size:' + (DATA.isPortrait ? 56 : 56) + 'px;text-align:' + (DATA.isPortrait ? 'center' : 'left') + '">' + renderHeadlineWithHighlight(beat.title, beat.highlightPhrase, sweepPct) + '</div>' +
            kpHtml +
            (beat.calloutNote ? '<div class="callout-pill" style="opacity:' + clamp(callP, 0, 1).toFixed(3) + '">✦ ' + esc(beat.calloutNote) + '</div>' : '') +
          '</div>' +
        '</div>' +
      '</div>';
    } else if (beat.layout === 'big-number-impact') {
      const heroRaw = beat.heroStat || kps[0] || '100%';
      const parsedNum = parseHeroNumber(heroRaw);
      const countP = easeOutCubic((localMs - 120) / 850);
      let displayStat = esc(heroRaw);
      let barPct = countP * 84;
      if (parsedNum) {
        const curVal = parsedNum.num * countP;
        const formatted = parsedNum.decimals > 0 ? curVal.toFixed(parsedNum.decimals) : String(Math.round(curVal));
        displayStat = esc(parsedNum.prefix + formatted + parsedNum.suffix);
        if (parsedNum.suffix.includes('%')) barPct = clamp(parsedNum.num, 8, 100) * countP;
      }

      const cardsHtml = kps.slice(0, 2).map((kp, i) => {
        const p = easeOutCubic((localMs - cueStartFor(i)) / 360);
        const isAct = activeCue === i + 1;
        return '<div class="info-card' + (isAct ? ' active-cue' : '') + '" style="opacity:' + p.toFixed(3) + ';transform:translateY(' + ((1 - p) * 26).toFixed(1) + 'px)"><div class="kp-num">' + (i + 1) + '</div><div class="kp-text">' + esc(kp) + '</div></div>';
      }).join('');

      html = '<div class="beat-scene" style="--beat-accent:' + accent + ';opacity:' + sceneOp.toFixed(3) + ';transform:translateY(' + sceneY.toFixed(1) + 'px)">' +
        kickerHtml +
        '<div class="stat-hero-wrap">' +
          '<div class="icon-badge icon-badge-lg' + iconColorCls + '" style="transform:' + iconTransformStr + '">' + activePrimarySvg + '</div>' +
          '<div style="display:flex;flex-direction:column;align-items:' + (DATA.isPortrait ? 'center' : 'flex-start') + ';gap:18px">' +
            '<div class="stat-mega">' + displayStat + '</div>' +
            '<div class="big-headline" style="font-size:' + (DATA.isPortrait ? 50 : 52) + 'px;text-align:' + (DATA.isPortrait ? 'center' : 'left') + '">' + esc(beat.title) + '</div>' +
            '<div class="stat-bar-track"><div class="stat-bar-fill" style="width:' + barPct.toFixed(1) + '%"></div></div>' +
          '</div>' +
        '</div>' +
        (cardsHtml ? '<div class="kp-row">' + cardsHtml + '</div>' : '') +
      '</div>';
    } else if (beat.layout === 'split-compare') {
      const items = beat.diagramItems || [];
      const leftHead = items[0]?.label || kps[0] || 'Old Approach';
      const rightHead = items[1]?.label || kps[1] || 'Better Way';
      const leftBody = items[2]?.label || beat.actionLabel || 'Slow & fragile';
      const rightBody = items[3]?.label || beat.calloutNote || 'Fast & reliable';

      const leftP = easeOutCubic((localMs - 140) / 400);
      const vsP = easeOutBack((localMs - (cues[1] || 500) + 180) / 380);
      const rightP = easeOutCubic((localMs - (cues[2] || beatDurMs * 0.48)) / 400);

      html = '<div class="beat-scene" style="--beat-accent:' + accent + ';opacity:' + sceneOp.toFixed(3) + ';transform:translateY(' + sceneY.toFixed(1) + 'px)">' +
        kickerHtml +
        '<div class="big-headline" style="font-size:' + (DATA.isPortrait ? 58 : 58) + 'px">' + renderHeadlineWithHighlight(beat.title, beat.highlightPhrase, sweepPct) + '</div>' +
        '<div class="split-grid">' +
          '<div class="compare-panel left" style="opacity:' + leftP.toFixed(3) + ';transform:translateX(' + ((1 - leftP) * -42).toFixed(1) + 'px)">' +
            '<div style="display:flex;align-items:center;gap:16px">' +
              '<div class="icon-badge icon-badge-sm' + iconColorCls + '" style="--beat-accent:' + DATA.theme.danger + '">' + activePrimarySvg + '</div>' +
              '<div style="font-size:' + (DATA.isPortrait ? 38 : 34) + 'px;font-weight:900;color:' + DATA.theme.danger + '">✕ ' + esc(leftHead) + '</div>' +
            '</div>' +
            '<div class="kp-text" style="font-weight:700;opacity:0.9">' + esc(leftBody) + '</div>' +
          '</div>' +
          '<div class="vs-orb" style="opacity:' + clamp(vsP, 0, 1).toFixed(3) + ';transform:scale(' + clamp(vsP, 0.2, 1.15).toFixed(3) + ')">VS</div>' +
          '<div class="compare-panel right" style="opacity:' + rightP.toFixed(3) + ';transform:translateX(' + ((1 - rightP) * 42).toFixed(1) + 'px)">' +
            '<div style="display:flex;align-items:center;gap:16px">' +
              '<div class="icon-badge icon-badge-sm" style="--beat-accent:' + DATA.theme.success + '">' + (beat.secondaryIconSvg || beat.primaryIconSvg) + '</div>' +
              '<div style="font-size:' + (DATA.isPortrait ? 38 : 34) + 'px;font-weight:900;color:' + DATA.theme.success + '">✓ ' + esc(rightHead) + '</div>' +
            '</div>' +
            '<div class="kp-text" style="font-weight:700;opacity:0.9">' + esc(rightBody) + '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
    } else if (beat.layout === 'data-bars' && beat.diagramItems && beat.diagramItems.length >= 2) {
      const items = beat.diagramItems.slice(0, 4);
      const maxVal = Math.max(100, ...items.map((d) => typeof d.value === 'number' ? d.value : 0));
      const barsHtml = items.map((d, idx) => {
        const start = (cues[Math.min(idx, 3)] || idx * 420);
        const p = easeOutCubic((localMs - start) / 480);
        const pct = typeof d.value === 'number' ? clamp((d.value / maxVal) * 100, 14, 100) : (92 - idx * 18);
        const valText = typeof d.value === 'number' ? String(d.value) + (maxVal <= 100 ? '%' : '') : 'Step ' + (idx + 1);
        return '<div class="bar-row" style="opacity:' + clamp(p * 1.4, 0, 1).toFixed(3) + ';transform:translateY(' + ((1 - p) * 20).toFixed(1) + 'px)">' +
          '<div class="bar-row-head"><span>' + esc(d.label) + '</span><span style="color:var(--beat-accent)">' + esc(valText) + '</span></div>' +
          '<div class="bar-track"><div class="bar-fill" style="width:' + (pct * p).toFixed(1) + '%"></div></div>' +
        '</div>';
      }).join('');

      html = '<div class="beat-scene" style="--beat-accent:' + accent + ';opacity:' + sceneOp.toFixed(3) + ';transform:translateY(' + sceneY.toFixed(1) + 'px)">' +
        kickerHtml +
        '<div style="display:flex;align-items:center;gap:22px">' +
          '<div class="icon-badge icon-badge-sm' + iconColorCls + '" style="transform:' + iconTransformStr + '">' + activePrimarySvg + '</div>' +
          '<div class="big-headline" style="font-size:' + (DATA.isPortrait ? 54 : 56) + 'px;text-align:left">' + esc(beat.title) + '</div>' +
        '</div>' +
        '<div class="bars-stack">' + barsHtml + '</div>' +
      '</div>';
    } else if (beat.layout === 'quote-callout') {
      const qText = beat.quoteText || beat.calloutNote || kps.join(' — ') || beat.title;
      const boxP = easeOutCubic((localMs - 140) / 440);
      html = '<div class="beat-scene" style="--beat-accent:' + accent + ';opacity:' + sceneOp.toFixed(3) + ';transform:translateY(' + sceneY.toFixed(1) + 'px)">' +
        kickerHtml +
        '<div style="display:flex;align-items:center;gap:20px">' +
          '<div class="icon-badge icon-badge-md' + iconColorCls + '" style="transform:' + iconTransformStr + '">' + activePrimarySvg + '</div>' +
          '<div class="big-headline" style="font-size:' + (DATA.isPortrait ? 52 : 54) + 'px;text-align:left">' + esc(beat.title) + '</div>' +
        '</div>' +
        '<div class="quote-box" style="opacity:' + boxP.toFixed(3) + ';transform:translateY(' + ((1 - boxP) * 28).toFixed(1) + 'px)">' +
          '<div class="quote-text">“' + esc(qText) + '”</div>' +
          (beat.speaker ? '<div style="font-size:28px;font-weight:800;color:var(--beat-accent)">— ' + esc(beat.speaker) + '</div>' : '') +
        '</div>' +
      '</div>';
    } else if (beat.layout === 'step-cards' || beat.layout === 'bullet-checklist') {
      const steps = (beat.diagramItems && beat.diagramItems.length >= 2)
        ? beat.diagramItems.slice(0, 3).map((d) => d.label)
        : (kps.length > 0 ? kps : [beat.title]);

      const cardsHtml = steps.map((txt, idx) => {
        const start = idx === 0 ? Math.max(180, cues[0] + 180) : cueStartFor(idx - 1);
        const p = easeOutCubic((localMs - start) / 360);
        const isAct = activeCue === idx + 1 || (idx === 0 && activeCue === 0);
        const badgeTxt = beat.layout === 'bullet-checklist' ? '✓' : String(idx + 1).padStart(2, '0');
        return '<div class="info-card' + (isAct ? ' active-cue' : '') + '" style="flex:1 1 ' + (DATA.isPortrait ? '100%' : '380px') + ';opacity:' + p.toFixed(3) + ';transform:translateY(' + ((1 - p) * 26).toFixed(1) + 'px) scale(' + (isAct ? 1.02 : 1).toFixed(3) + ')">' +
          '<div class="kp-num">' + badgeTxt + '</div>' +
          '<div class="kp-text">' + esc(txt) + '</div>' +
        '</div>';
      }).join('');

      const callP = beat.calloutNote ? easeOutBack((localMs - cues[3]) / 380) : 0;

      html = '<div class="beat-scene" style="--beat-accent:' + accent + ';opacity:' + sceneOp.toFixed(3) + ';transform:translateY(' + sceneY.toFixed(1) + 'px)">' +
        kickerHtml +
        '<div style="display:flex;align-items:center;gap:24px;justify-content:center;flex-wrap:wrap">' +
          '<div class="icon-badge icon-badge-md' + iconColorCls + '" style="transform:' + iconTransformStr + '">' + activePrimarySvg + '</div>' +
          '<div class="big-headline" style="font-size:' + (DATA.isPortrait ? 62 : 64) + 'px">' + renderHeadlineWithHighlight(beat.title, beat.highlightPhrase, sweepPct) + '</div>' +
        '</div>' +
        '<div class="kp-row">' + cardsHtml + '</div>' +
        (beat.calloutNote ? '<div class="callout-pill" style="opacity:' + clamp(callP, 0, 1).toFixed(3) + ';transform:scale(' + clamp(callP, 0.7, 1.05).toFixed(3) + ')">★ ' + esc(beat.calloutNote) + '</div>' : '') +
      '</div>';
    } else {
      // 'kinetic-headline': Bold icon + massive highlighted headline + synced key point pills
      const ruleW = easeOutCubic((localMs - 140) / 420) * (DATA.isPortrait ? 280 : 340);
      const kpHtml = kps.slice(0, 3).map((kp, i) => {
        const p = easeOutCubic((localMs - cueStartFor(i)) / 360);
        const isAct = activeCue === i + 1;
        return '<div class="info-card' + (isAct ? ' active-cue' : '') + '" style="opacity:' + p.toFixed(3) + ';transform:translateY(' + ((1 - p) * 24).toFixed(1) + 'px)"><div class="kp-num">' + (i + 1) + '</div><div class="kp-text">' + esc(kp) + '</div></div>';
      }).join('');
      const callP = beat.calloutNote ? easeOutBack((localMs - cues[3]) / 360) : 0;

      html = '<div class="beat-scene" style="--beat-accent:' + accent + ';opacity:' + sceneOp.toFixed(3) + ';transform:translateY(' + sceneY.toFixed(1) + 'px)">' +
        kickerHtml +
        '<div class="icon-badge icon-badge-lg' + iconColorCls + '" style="transform:' + iconTransformStr + '">' + activePrimarySvg + '</div>' +
        '<div class="big-headline">' + renderHeadlineWithHighlight(beat.title, beat.highlightPhrase, sweepPct) + '</div>' +
        '<div class="accent-rule" style="width:' + ruleW.toFixed(1) + 'px"></div>' +
        (kpHtml ? '<div class="kp-row">' + kpHtml + '</div>' : '') +
        (beat.calloutNote ? '<div class="callout-pill" style="opacity:' + clamp(callP, 0, 1).toFixed(3) + ';transform:scale(' + clamp(callP, 0.75, 1.04).toFixed(3) + ')">✦ ' + esc(beat.calloutNote) + '</div>' : '') +
      '</div>';
    }

    visualStage.innerHTML = html;
    applyIconDrawAnimation(visualStage, iconDrawP);
  }

  function renderSubtitles(beatIdx, tMs) {
    const beat = DATA.beats[beatIdx];
    const chunks = beatChunks[beatIdx] || [];
    if (!beat || chunks.length === 0) {
      subtitleDock.style.opacity = '0';
      return;
    }

    let activeChunk = chunks.find((c) => tMs >= c.startMs - 80 && tMs <= c.endMs);
    if (!activeChunk) {
      if (tMs < chunks[0].startMs) activeChunk = chunks[0];
      else activeChunk = chunks[chunks.length - 1];
    }

    const withinBeat = tMs >= beat.startTimeMs - 160 && tMs <= beat.endTimeMs + 360;
    subtitleDock.style.opacity = withinBeat ? '1' : '0';

    const wordsHtml = activeChunk.words.map((w, idx) => {
      const wStart = beat.startTimeMs + w.offsetMs;
      const nextWord = activeChunk.words[idx + 1];
      const wEnd = nextWord
        ? Math.min(beat.startTimeMs + nextWord.offsetMs, wStart + Math.max(w.durationMs, 160) + 120)
        : wStart + Math.max(w.durationMs, 220) + 160;

      let cls = 'sub-word upcoming';
      let scale = 1;
      if (tMs >= wStart - 25 && tMs <= wEnd) {
        cls = 'sub-word active';
        const popP = easeOutBack((tMs - wStart) / 140);
        scale = 1 + 0.09 * clamp(popP, 0, 1.12);
      } else if (tMs > wEnd) {
        cls = 'sub-word spoken';
      }
      return '<span class="' + cls + '" style="transform:scale(' + scale.toFixed(3) + ')">' + esc(w.text) + '</span>';
    }).join('');

    subtitleBox.innerHTML = wordsHtml;
  }

  const GPLAY_TRIANGLE_SVG = '<svg width="42" height="46" viewBox="0 0 40 44" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M2.1 1.4C1.4 2.1 1 3.2 1 4.6V39.4C1 40.8 1.4 41.9 2.1 42.6L2.4 42.9L22.1 23.2V22.5V21.8L2.4 2.1L2.1 1.4Z" fill="#00D2FF"/><path d="M28.6 29.7L22.1 23.2V22.5V21.8L28.6 15.3L28.9 15.5L36.7 19.9C38.9 21.2 38.9 23.3 36.7 24.5L28.9 28.9L28.6 29.7Z" fill="#FFCE00"/><path d="M28.9 28.9L22.1 22.1L2.1 42.1C2.9 42.9 4.1 43 5.5 42.2L28.9 28.9Z" fill="#FF3A44"/><path d="M28.9 15.5L5.5 2.2C4.1 1.4 2.9 1.5 2.1 2.3L22.1 22.3L28.9 15.5Z" fill="#00F076"/></svg>';

  function renderAppOutro(tMs) {
    const o = DATA.appOutro;
    if (!o || !o.enabled || tMs < o.startTimeMs) {
      appOutroOverlay.style.opacity = '0';
      return false;
    }
    const localMs = Math.max(0, tMs - o.startTimeMs);
    const enterP = easeOutCubic(localMs / 480);
    const cardP = easeOutBack((localMs - 100) / 520);
    const ctaPulse = 1 + 0.035 * Math.sin(localMs / 240);
    const phoneFloat = Math.sin(localMs / 520) * 6;

    appOutroOverlay.style.opacity = enterP.toFixed(3);
    subtitleDock.style.opacity = String(Math.max(0, 1 - enterP * 2.4).toFixed(3));

    const phoneHtml = o.screenDataUrl
      ? '<div class="outro-phone" style="transform:translateY(' + (phoneFloat + (1 - clamp(cardP, 0, 1)) * 40).toFixed(1) + 'px) rotate(-2.2deg)"><div class="phone-screen-viewport"><div class="phone-notch"></div><img src="' + o.screenDataUrl + '" /><div class="phone-glass-glare"></div></div></div>'
      : '';
    const iconHtml = o.iconDataUrl
      ? '<img class="outro-app-icon" src="' + o.iconDataUrl + '" />'
      : '';

    appOutroOverlay.innerHTML =
      '<div class="outro-card" style="transform:translateY(' + ((1 - enterP) * 36).toFixed(1) + 'px)">' +
        phoneHtml +
        '<div class="outro-info-col">' +
          '<div class="outro-app-header">' +
            iconHtml +
            '<div style="display:flex;flex-direction:column;gap:10px;align-items:flex-start">' +
              (o.ratingText ? '<div class="outro-rating-pill">' + esc(o.ratingText) + '</div>' : '') +
              '<div class="outro-app-title">' + esc(o.appName) + '</div>' +
            '</div>' +
          '</div>' +
          (o.tagline ? '<div class="outro-app-tagline">' + esc(o.tagline) + '</div>' : '') +
          '<div class="gplay-badge" style="transform:scale(' + (0.9 + 0.1 * clamp(cardP, 0, 1)).toFixed(3) + ')">' +
            GPLAY_TRIANGLE_SVG +
            '<div style="display:flex;flex-direction:column;text-align:left;line-height:1.15">' +
              '<span style="font-size:16px;font-weight:700;letter-spacing:0.12em;opacity:0.85">GET IT ON</span>' +
              '<span style="font-size:34px;font-weight:900;letter-spacing:-0.01em">Google Play</span>' +
            '</div>' +
          '</div>' +
          '<div class="gplay-cta-sub" style="transform:scale(' + ctaPulse.toFixed(3) + ')">🔍 ' + esc(o.ctaText || ('Search "' + o.appName + '"')) + '</div>' +
        '</div>' +
      '</div>';
    return true;
  }

  window.__renderKineticFrame = function(tMs) {
    // 1. Timeline progress fill (static cached background gradient keeps Chromium Skia rasterization ultra-fast!)
    const pct = clamp((tMs / Math.max(1, DATA.totalDurationMs)) * 100, 0, 100);
    timelineFill.style.width = pct.toFixed(2) + '%';

    // 2. Active beat & strictly synced visual + word-by-word subtitle rendering
    const beatIdx = resolveActiveBeatIndex(tMs);
    const beat = DATA.beats[beatIdx];
    if (beat) {
      const localMs = Math.max(0, tMs - beat.startTimeMs);
      const beatDurMs = Math.max(1000, beat.endTimeMs - beat.startTimeMs);
      renderBeatVisual(beat, localMs, beatDurMs);
      renderSubtitles(beatIdx, tMs);
    }

    // 3. Optional Play Store App Download / Cross-Promo Outro Card
    renderAppOutro(tMs);
  };

  window.__renderKineticFrame(0);
})();
</script>
</body>
</html>`;
}

function escapeHtmlInline(str: string): string {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Deterministic 30fps Playwright Renderer for Type 2 ("kinetic-info"):
 *  - Fetches crisp free open-source SVG icons from GitHub (Lucide/Tabler/Heroicons/Bootstrap)
 *  - Renders bold dynamic information slides + word-by-word highlighted subtitles synced to audio
 *  - Outputs lossless PNG sequence (frame_00001.png...) ready for Module 5 (FFmpeg Muxer)
 */
export async function renderKineticInfoFrames(
  storyboard: TimedStoryboard,
  outputDir: string,
  options: KineticRenderOptions,
): Promise<RenderResult> {
  const fps = Math.max(1, Math.round(options.fps));
  const formatSpec = getVideoFormatSpec(options.videoFormat || storyboard.videoFormat);
  const width = formatSpec.width;
  const height = formatSpec.height;
  const isPortrait = height > width;
  const outputRoot = path.dirname(outputDir);

  const framesDir = path.join(outputDir, 'frames');
  if (existsSync(framesDir)) {
    rmSync(framesDir, { recursive: true, force: true });
  }
  mkdirSync(framesDir, { recursive: true });

  const theme = resolveKineticTheme(storyboard);
  console.log(
    `[Module 4B] Resolving context-matched GitHub visuals (Lucide / Tabler / Phosphor / SimpleIcons / OpenMoji / Asset Lab) for ${storyboard.beats.length} info scenes...`,
  );

  const resolvedMap = new Map<
    string,
    { primary: ResolvedContextVisual; secondary?: ResolvedContextVisual }
  >();
  await Promise.all(
    storyboard.beats.map(async (b) => {
      const dir = b.visualDirective;
      const palette = {
        stroke: b.accentColor || theme.accent,
        fill: theme.isDark ? '#1e293b' : '#e7f5ff',
        ink: theme.ink,
        accent: theme.highlight,
      };
      const primary = await resolveVisualForContext(outputRoot, {
        source: dir?.source ?? 'github-icon',
        slug: dir?.slug || b.githubIcon || b.primaryIcon || 'sparkles',
        fallbackText: `${b.title} ${b.narration}`,
        palette,
        isDark: theme.isDark,
        mediaQuery: dir?.mediaQuery,
        mediaAsset: dir?.mediaAsset,
        chartSpec: dir?.chartSpec,
      });
      const secSlug = dir?.secondarySlug || b.secondaryGithubIcon || b.secondaryIcon;
      const secondary =
        secSlug && secSlug !== primary.slug
          ? await resolveVisualForContext(outputRoot, {
              source: dir?.secondarySource ?? 'github-icon',
              slug: secSlug,
              fallbackText: b.title,
              palette,
            })
          : undefined;
      resolvedMap.set(b.beatId, { primary, secondary });
    }),
  );

  // Load Play Store App Marketing screenshots, optional demo video frames, and icon data URL
  const toDataUrl = (fileRelOrAbs?: string): string | undefined => {
    if (!fileRelOrAbs) return undefined;
    const abs = path.isAbsolute(fileRelOrAbs)
      ? fileRelOrAbs
      : path.resolve(process.cwd(), fileRelOrAbs);
    if (!existsSync(abs)) return undefined;
    const ext = path.extname(abs).toLowerCase();
    const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
    return `data:${mime};base64,${readFileSync(abs).toString('base64')}`;
  };

  const appPromo = storyboard.appPromo?.enabled ? storyboard.appPromo : undefined;
  const appScreenDataUrls: string[] = [];
  const appDemoFrameSets: Array<{ frames: string[]; fps: number }> = [];
  let appOutroPayload: KineticAppOutroPayload | undefined;

  if (appPromo) {
    for (const sp of appPromo.screenshotPaths ?? []) {
      const du = toDataUrl(sp);
      if (du) appScreenDataUrls.push(du);
    }
    if (appPromo.mode === 'dedicated-app') {
      for (const vp of (appPromo.demoVideoPaths ?? []).slice(0, 3)) {
        const absVid = path.isAbsolute(vp) ? vp : path.resolve(process.cwd(), vp);
        const extracted = await extractAppDemoVideoFrames(absVid);
        if (extracted && extracted.frameCount >= 4) {
          const frameFiles = readdirSync(extracted.framesDir)
            .filter((f) => /^frame_\d+\.jpg$/i.test(f))
            .sort();
          const frames = frameFiles.map(
            (f) => `data:image/jpeg;base64,${readFileSync(path.join(extracted.framesDir, f)).toString('base64')}`,
          );
          appDemoFrameSets.push({ frames, fps: extracted.fps });
        }
      }
    }
    const lastBeatEnd = storyboard.beats[storyboard.beats.length - 1]?.endTimeMs ?? storyboard.totalDurationMs;
    const outroDur = Math.max(2000, appPromo.outroDurationMs || 3600);
    const outroStart = Math.max(lastBeatEnd - 150, storyboard.totalDurationMs - outroDur);
    appOutroPayload = {
      enabled: true,
      mode: appPromo.mode,
      appName: appPromo.appName,
      tagline: appPromo.tagline,
      ratingText: appPromo.ratingText,
      ctaText: appPromo.ctaText,
      iconDataUrl: toDataUrl(appPromo.iconPath),
      screenDataUrl: appScreenDataUrls[0],
      startTimeMs: outroStart,
      durationMs: Math.max(1800, storyboard.totalDurationMs - outroStart),
    };
  }

  let phoneBeatCursor = 0;
  const beatsPayload: KineticBeatPayload[] = storyboard.beats.map((b, idx) => {
    const ic = resolvedMap.get(b.beatId);
    const primary: ResolvedContextVisual = ic?.primary ?? {
      source: 'github-icon',
      slug: 'sparkles',
      repoSlug: 'local-fallback',
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/></svg>',
      isFullColor: false,
      cached: true,
    };
    // Pre-render 18 smooth deterministic SVG animation frames in Node for Apache ECharts / Rough.js beats
    let chartFramesSvg: string[] | undefined;
    if (primary.source === 'echarts-graph' && primary.chartSpec) {
      const graphTheme: GraphThemePalette = {
        isDark: theme.isDark,
        bg: 'transparent',
        ink: theme.ink,
        muted: theme.muted,
        accent: b.accentColor || theme.accent,
        secondary: theme.secondary,
        success: theme.success,
        danger: theme.danger,
        highlight: theme.highlight,
        gridColor: theme.gridColor,
      };
      const chartW = isPortrait ? 820 : 960;
      const chartH = isPortrait ? 470 : 420;
      const steps = 18;
      chartFramesSvg = [];
      for (let s = 1; s <= steps; s += 1) {
        chartFramesSvg.push(renderGraphToSvg(primary.chartSpec, graphTheme, chartW, chartH, s / steps));
      }
    }

    // For dedicated Play Store app channels: keep opening hook beats pure UGC (0, 1),
    // then showcase real app screenshots / demo screen recordings inside the animated smartphone bezel!
    const hasAppMedia = appScreenDataUrls.length > 0 || appDemoFrameSets.length > 0;
    const isPhoneRevealBeat =
      Boolean(appPromo && appPromo.mode === 'dedicated-app' && hasAppMedia) &&
      (idx >= 2 && (idx === storyboard.beats.length - 1 || idx % 2 === 0));

    let layout = mapSceneTypeToKineticLayout(b, idx, primary);
    let phoneScreenUrl: string | undefined;
    let phoneDemoFrames: string[] | undefined;
    let phoneDemoFps: number | undefined;

    if (isPhoneRevealBeat) {
      layout = 'phone-showcase';
      if (appDemoFrameSets.length > 0 && phoneBeatCursor < appDemoFrameSets.length) {
        phoneDemoFrames = appDemoFrameSets[phoneBeatCursor].frames;
        phoneDemoFps = appDemoFrameSets[phoneBeatCursor].fps;
      }
      if (appScreenDataUrls.length > 0) {
        phoneScreenUrl = appScreenDataUrls[phoneBeatCursor % appScreenDataUrls.length];
      }
      phoneBeatCursor += 1;
    }

    return {
      index: idx,
      beatId: b.beatId,
      title: b.title,
      narration: b.narration,
      layout,
      accentColor: b.accentColor || theme.accent,
      highlightPhrase: b.highlightPhrase || '',
      keyPoints: b.keyPoints ?? [],
      calloutNote: b.calloutNote || '',
      actionLabel: b.actionLabel || '',
      heroStat: b.heroStat || '',
      quoteText: b.quoteText || '',
      speaker: b.speaker || '',
      diagramItems: b.diagramItems ?? [],
      startTimeMs: b.startTimeMs,
      endTimeMs: b.endTimeMs,
      clauseCuesMs: b.clauseCuesMs ?? [],
      wordTimings: ensureBeatWordTimings(b),
      primaryIconSvg: primary.svg,
      primaryIconFrames: primary.framesSvg,
      primaryIconFrameIntervalMs: primary.frameIntervalMs,
      primaryIconFullColor: primary.isFullColor,
      primaryIconSource: primary.source,
      primaryIconSlug: primary.slug,
      primaryIconRepo: primary.repoSlug,
      mediaImageUrl: primary.imageDataUrl,
      videoFrames: primary.videoFrameDataUrls,
      videoFps: primary.videoFps,
      mediaAttribution: primary.attribution,
      chartFramesSvg,
      chartType: primary.chartSpec?.chartType,
      secondaryIconSvg: ic?.secondary?.svg ?? null,
      animation: b.visualDirective?.animation ?? 'stroke-draw',
      viralTag: b.visualDirective?.viralTag ?? '',
      phoneScreenUrl,
      phoneDemoFrames,
      phoneDemoFps,
      phoneAppBadge: appPromo?.appName,
    };
  });

  // Save a transparent manifest of resolved GitHub visuals, animations & viral tags
  writeFileSync(
    path.join(outputDir, 'kinetic_plan.json'),
    JSON.stringify(
      {
        videoType: 'kinetic-info',
        theme: theme.id,
        format: formatSpec.format,
        width,
        height,
        fps,
        totalDurationMs: storyboard.totalDurationMs,
        viralBrief: storyboard.viralBrief ?? null,
        beats: beatsPayload.map((b) => ({
          beatId: b.beatId,
          title: b.title,
          layout: b.layout,
          visualSource: b.primaryIconSource,
          githubVisual: `${b.primaryIconRepo}:${b.primaryIconSlug}`,
          animation: b.animation,
          viralTag: b.viralTag || null,
          startTimeMs: b.startTimeMs,
          endTimeMs: b.endTimeMs,
          wordCount: b.wordTimings.length,
        })),
      },
      null,
      2,
    ),
    'utf8',
  );

  const html = buildKineticHtml({
    title: storyboard.title,
    summary: storyboard.summary,
    language: storyboard.language || 'en',
    width,
    height,
    isPortrait,
    totalDurationMs: storyboard.totalDurationMs,
    brandName: storyboard.brandTheme?.brandName || '',
    tagline: storyboard.brandTheme?.tagline || '',
    theme,
    beats: beatsPayload,
    appOutro: appOutroPayload,
  });

  const totalFrames = Math.max(1, Math.ceil((storyboard.totalDurationMs / 1000) * fps));
  const frameStepMs = 1000 / fps;
  const workerCount = Math.max(1, Math.min(4, os.cpus().length || 2, Math.ceil(totalFrames / 20)));
  console.log(
    `[Module 4B] Launching ${workerCount} parallel headless Chromium workers (${width}x${height} ${formatSpec.format}) for ${totalFrames} kinetic-info frames at ${fps} fps...`,
  );

  const renderStart = Date.now();
  let completedFrames = 0;
  let lastLogTime = Date.now();
  const chunkSize = Math.ceil(totalFrames / workerCount);

  const runWorker = async (workerIdx: number) => {
    const startFrame = workerIdx * chunkSize;
    const endFrame = Math.min(totalFrames, startFrame + chunkSize);
    if (startFrame >= endFrame) return;

    const workerBrowser = await chromium.launch({
      headless: true,
      args: ['--disable-dev-shm-usage', '--no-sandbox'],
    });
    const pendingWrites = new Set<Promise<void>>();
    try {
      const context = await workerBrowser.newContext({
        viewport: { width, height },
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      const cdp = await context.newCDPSession(page);

      for (let frameIdx = startFrame; frameIdx < endFrame; frameIdx += 1) {
        if (options.signal?.aborted) {
          throw new Error('Render cancelled by user');
        }

        const tMs = Math.min(storyboard.totalDurationMs, frameIdx * frameStepMs);
        await page.evaluate((ms: number) => {
          (window as unknown as { __renderKineticFrame: (t: number) => void }).__renderKineticFrame(ms);
        }, tMs);

        const { data } = await cdp.send('Page.captureScreenshot', {
          format: 'png',
          fromSurface: true,
        });
        const frameName = `frame_${String(frameIdx + 1).padStart(5, '0')}.png`;
        const framePath = path.join(framesDir, frameName);
        const wp = writeFile(framePath, Buffer.from(data, 'base64')).finally(() => {
          pendingWrites.delete(wp);
        });
        pendingWrites.add(wp);
        if (pendingWrites.size >= 8) {
          await Promise.race(pendingWrites);
        }

        completedFrames += 1;
        const now = Date.now();
        if (
          completedFrames === 1 ||
          completedFrames === totalFrames ||
          completedFrames % 16 === 0 ||
          now - lastLogTime >= 1500
        ) {
          const elapsedSec = Math.max(0.1, (now - renderStart) / 1000);
          const renderFps = Number((completedFrames / elapsedSec).toFixed(1));
          const pct = Number(((completedFrames / totalFrames) * 100).toFixed(1));
          const remainingFrames = totalFrames - completedFrames;
          const etaSec = renderFps > 0 ? Math.max(0, Math.round(remainingFrames / renderFps)) : 0;

          options.onProgress?.({
            currentFrame: completedFrames,
            totalFrames,
            percent: pct,
            renderFps,
            etaSec,
          });

          if (completedFrames === 1 || completedFrames === totalFrames || now - lastLogTime >= 3000) {
            console.log(
              `[Module 4B] Frame ${completedFrames}/${totalFrames} (${pct.toFixed(1)}%) | ${renderFps} fps | ETA ${etaSec}s`,
            );
            lastLogTime = now;
          }
        }
      }
      await Promise.all(pendingWrites);
    } finally {
      await workerBrowser.close();
    }
  };

  await Promise.all(Array.from({ length: workerCount }, (_, idx) => runWorker(idx)));

  const renderElapsedMs = Date.now() - renderStart;
  console.log(
    `[Module 4B] Rendered ${totalFrames} kinetic-info PNG frames in ${(renderElapsedMs / 1000).toFixed(1)}s (${(totalFrames / Math.max(0.1, renderElapsedMs / 1000)).toFixed(1)} fps) -> ${framesDir}`,
  );

  return {
    framesDir,
    frameCount: totalFrames,
    fps,
    width,
    height,
    renderElapsedMs,
  };
}
