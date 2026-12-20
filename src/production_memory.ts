import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  LAYOUT_MODES,
  PRESENTATION_STYLES,
  type LayoutMode,
  type PresentationStyle,
} from './types.js';

export interface StyleSpec {
  id: PresentationStyle;
  label: string;
  description: string;
  isDark: boolean;
  canvasBackground: string;
  inkColor: string;
  palette: {
    primary: string;
    accent: string;
    secondary: string;
    success: string;
    warning: string;
    highlight: string;
  };
  darkFills?: {
    primary: string;
    accent: string;
    secondary: string;
    success: string;
    warning: string;
    highlight: string;
  };
  roughness: number;
  strokeWidth: number;
  badgeStyle: 'numeral' | 'act-stamp' | 'ribbon' | 'square-bracket' | 'chalk-circle' | 'diamond';
  pillStyle: 'underline' | 'comic-box' | 'clean-card' | 'sharp-tech' | 'chalk-outline' | 'sticky-note';
  bannerStyle: 'hand-underline' | 'comic-banner' | 'editorial-bar' | 'blueprint-box' | 'chalk-header' | 'cloud-title';
  preferredScenes: string[];
}

export const PRESENTATION_STYLE_SPECS: Record<PresentationStyle, StyleSpec> = {
  'editorial-sketch': {
    id: 'editorial-sketch',
    label: 'Editorial Sketch (RSA Animate)',
    description: 'Open warm-paper freehand drawing with underline callouts, big quotes & minimal boxes',
    isDark: false,
    canvasBackground: '#fdfaf4',
    inkColor: '#24201c',
    palette: {
      primary: '#24201c',
      accent: '#b45309',
      secondary: '#0f766e',
      success: '#15803d',
      warning: '#b91c1c',
      highlight: '#d97706',
    },
    roughness: 1.2,
    strokeWidth: 2.1,
    badgeStyle: 'numeral',
    pillStyle: 'underline',
    bannerStyle: 'hand-underline',
    preferredScenes: ['quote-spotlight', 'illustrate-flow', 'radial-cluster', 'step-ladder', 'before-after', 'hero-showcase'],
  },
  'comic-storyboard': {
    id: 'comic-storyboard',
    label: 'Comic Storyboard Panels',
    description: 'Bold graphic novel panels, ACT stamps, speech bubbles & dramatic VS showdowns',
    isDark: false,
    canvasBackground: '#fffdf7',
    inkColor: '#18181b',
    palette: {
      primary: '#18181b',
      accent: '#e11d48',
      secondary: '#2563eb',
      success: '#16a34a',
      warning: '#dc2626',
      highlight: '#eab308',
    },
    roughness: 1.0,
    strokeWidth: 2.8,
    badgeStyle: 'act-stamp',
    pillStyle: 'comic-box',
    bannerStyle: 'comic-banner',
    preferredScenes: ['comic-panel', 'vs-battle', 'quote-spotlight', 'big-stat', 'before-after', 'decision-branch'],
  },
  'infographic-magazine': {
    id: 'infographic-magazine',
    label: 'Vox Data Infographic',
    description: 'Clean editorial magazine boards with giant hero stats, crisp charts & ribbon headers',
    isDark: false,
    canvasBackground: '#ffffff',
    inkColor: '#0f172a',
    palette: {
      primary: '#0f172a',
      accent: '#1971c2',
      secondary: '#7048e8',
      success: '#2f9e44',
      warning: '#e03131',
      highlight: '#f08c00',
    },
    roughness: 0.7,
    strokeWidth: 2.2,
    badgeStyle: 'ribbon',
    pillStyle: 'clean-card',
    bannerStyle: 'editorial-bar',
    preferredScenes: ['big-stat', 'bar-chart', 'comparison-table', 'funnel-diagram', 'pyramid-layers', 'step-ladder'],
  },
  'blueprint-architect': {
    id: 'blueprint-architect',
    label: 'Tech Blueprint Schematic',
    description: 'Precision engineering schematics with [01] brackets, clean modules & technical flows',
    isDark: false,
    canvasBackground: '#f4f8fc',
    inkColor: '#1e293b',
    palette: {
      primary: '#1e293b',
      accent: '#0284c7',
      secondary: '#4f46e5',
      success: '#059669',
      warning: '#dc2626',
      highlight: '#ea580c',
    },
    roughness: 0.45,
    strokeWidth: 2.0,
    badgeStyle: 'square-bracket',
    pillStyle: 'sharp-tech',
    bannerStyle: 'blueprint-box',
    preferredScenes: ['illustrate-flow', 'decision-branch', 'ingredients-merge', 'pyramid-layers', 'vs-battle', 'spotlight-card'],
  },
  'chalkboard-lecture': {
    id: 'chalkboard-lecture',
    label: 'Dark Chalkboard Studio',
    description: 'Deep slate studio board with glowing chalk-white, cyan, yellow & mint illustrations',
    isDark: true,
    canvasBackground: '#16202a',
    inkColor: '#f8fafc',
    palette: {
      primary: '#f8fafc',
      accent: '#38bdf8',
      secondary: '#c084fc',
      success: '#4ade80',
      warning: '#fb7185',
      highlight: '#facc15',
    },
    darkFills: {
      primary: '#1f2d3d',
      accent: '#16354d',
      secondary: '#2d1f44',
      success: '#143528',
      warning: '#3f1d28',
      highlight: '#3b3117',
    },
    roughness: 1.15,
    strokeWidth: 2.3,
    badgeStyle: 'chalk-circle',
    pillStyle: 'chalk-outline',
    bannerStyle: 'chalk-header',
    preferredScenes: ['big-stat', 'illustrate-flow', 'radial-cluster', 'step-ladder', 'before-after', 'bar-chart'],
  },
  'mindmap-organic': {
    id: 'mindmap-organic',
    label: 'Organic Sticky-Note Canvas',
    description: 'Playful studio board with tilted pastel sticky notes, orbiting bubbles & organic paths',
    isDark: false,
    canvasBackground: '#fafaf9',
    inkColor: '#292524',
    palette: {
      primary: '#292524',
      accent: '#7c3aed',
      secondary: '#0d9488',
      success: '#16a34a',
      warning: '#e11d48',
      highlight: '#f59e0b',
    },
    roughness: 1.25,
    strokeWidth: 2.1,
    badgeStyle: 'diamond',
    pillStyle: 'sticky-note',
    bannerStyle: 'cloud-title',
    preferredScenes: ['radial-cluster', 'hero-showcase', 'quote-spotlight', 'vs-battle', 'ingredients-merge', 'step-ladder'],
  },
};

export interface RecentProductionRecord {
  slug: string;
  topic: string;
  presentationStyle: PresentationStyle;
  layoutMode: LayoutMode;
  beatCount: number;
  createdAt: string;
}

function getMemoryPath(outputRoot: string): string {
  return path.join(outputRoot, '_recent_styles.json');
}

export function loadRecentProductions(outputRoot: string): RecentProductionRecord[] {
  const filePath = getMemoryPath(outputRoot);
  if (!existsSync(filePath)) return [];
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, 10) as RecentProductionRecord[];
  } catch {
    return [];
  }
}

export function recordProductionStyle(
  outputRoot: string,
  record: RecentProductionRecord,
): void {
  try {
    mkdirSync(outputRoot, { recursive: true });
    const existing = loadRecentProductions(outputRoot).filter((r) => r.slug !== record.slug);
    const next = [record, ...existing].slice(0, 10);
    writeFileSync(getMemoryPath(outputRoot), JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // non-fatal
  }
}

function hashTopic(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Resolves final presentationStyle and layoutMode:
 * - Respects an explicit user override first.
 * - Respects a valid, intentional choice from the AI Director (reuse is acceptable when it genuinely fits).
 * - Only falls back to anti-repetition rotation when the Director omitted or returned an invalid value.
 */
export function resolveUniqueProductionDirection(opts: {
  topic: string;
  requestedStyle?: PresentationStyle | 'auto';
  llmSuggestedStyle?: string;
  llmSuggestedLayout?: string;
  recent: readonly RecentProductionRecord[];
}): {
  presentationStyle: PresentationStyle;
  layoutMode: LayoutMode;
} {
  const recentStyles = opts.recent.slice(0, 3).map((r) => r.presentationStyle);
  const recentLayouts = opts.recent.slice(0, 2).map((r) => r.layoutMode);
  const seed = hashTopic(`${opts.topic}:${Date.now()}:${opts.recent.length}`);

  // 1. Presentation Style
  let presentationStyle: PresentationStyle;
  if (
    opts.requestedStyle &&
    opts.requestedStyle !== 'auto' &&
    (PRESENTATION_STYLES as readonly string[]).includes(opts.requestedStyle)
  ) {
    presentationStyle = opts.requestedStyle;
  } else if (
    opts.llmSuggestedStyle &&
    (PRESENTATION_STYLES as readonly string[]).includes(opts.llmSuggestedStyle)
  ) {
    presentationStyle = opts.llmSuggestedStyle as PresentationStyle;
  } else {
    const freshStyles = PRESENTATION_STYLES.filter((s) => !recentStyles.includes(s));
    const pool = freshStyles.length > 0 ? freshStyles : [...PRESENTATION_STYLES];
    presentationStyle = pool[seed % pool.length];
  }

  // 2. Layout Mode
  let layoutMode: LayoutMode;
  if (
    opts.llmSuggestedLayout &&
    (LAYOUT_MODES as readonly string[]).includes(opts.llmSuggestedLayout)
  ) {
    layoutMode = opts.llmSuggestedLayout as LayoutMode;
  } else {
    const freshLayouts = LAYOUT_MODES.filter((m) => !recentLayouts.includes(m));
    const pool = freshLayouts.length > 0 ? freshLayouts : [...LAYOUT_MODES];
    layoutMode = pool[(seed >>> 3) % pool.length];
  }

  return { presentationStyle, layoutMode };
}
