import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import OpenAI from 'openai';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  ASSET_MOTION_PRESETS,
  type AssetMotionPreset,
  type ElementSkeleton,
} from './types.js';

export const ASSET_KINDS = ['svg-icon', 'svg-illustration', 'animated-svg'] as const;
export type DynamicAssetKind = (typeof ASSET_KINDS)[number];

export const LibraryAssetSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(ASSET_KINDS).default('svg-illustration'),
  category: z.string().min(1).default('general'),
  tags: z.array(z.string()).default([]),
  description: z.string().default(''),
  motionPreset: z.enum(ASSET_MOTION_PRESETS).default('float'),
  frameFiles: z.array(z.string().min(1)).min(1),
  frameIntervalMs: z.number().int().min(100).max(2000).default(280),
  sourceTopic: z.string().default(''),
  provider: z.string().default('llm'),
  usageCount: z.number().int().nonnegative().default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type LibraryAsset = z.infer<typeof LibraryAssetSchema>;

export interface AssetThemePalette {
  stroke: string;
  fill: string;
  ink: string;
  accent?: string;
}

export interface ScriptBeatInput {
  beatId: string;
  title: string;
  narration: string;
  sceneType?: string;
  primaryIcon?: string;
  secondaryIcon?: string;
}

export interface ScriptAssetSynthesisResult {
  created: LibraryAsset[];
  reused: LibraryAsset[];
  /** Maps beatId -> assigned library asset slugs (primary / secondary) */
  beatAssignments: Record<string, { primaryAssetSlug?: string; secondaryAssetSlug?: string }>;
  provider: string;
}

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'your',
  'about',
  'over',
  'under',
  'how',
  'why',
  'what',
  'when',
  'where',
  'make',
  'using',
  'video',
  'beat',
  'scene',
  'step',
  'icon',
  'drawing',
  'sketch',
  'illustration',
  'animated',
  'svg',
  'gif',
  'sticker',
  'style',
  'whiteboard',
]);

function getLibraryDir(outputRoot: string): string {
  return path.join(outputRoot, '_asset_library');
}

function getLibraryIndexPath(outputRoot: string): string {
  return path.join(getLibraryDir(outputRoot), 'index.json');
}

function getLibraryFilesDir(outputRoot: string): string {
  return path.join(getLibraryDir(outputRoot), 'files');
}

function slugifyAsset(text: string): string {
  const clean = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return clean ? `dyn_${clean}` : `dyn_asset_${Date.now().toString(36)}`;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

export function loadAssetLibrary(outputRoot: string): LibraryAsset[] {
  const indexPath = getLibraryIndexPath(outputRoot);
  if (!existsSync(indexPath)) return [];
  try {
    const raw = JSON.parse(readFileSync(indexPath, 'utf8'));
    if (!Array.isArray(raw)) return [];
    const valid: LibraryAsset[] = [];
    for (const item of raw) {
      const parsed = LibraryAssetSchema.safeParse(item);
      if (parsed.success) {
        const filesDir = getLibraryFilesDir(outputRoot);
        const existingFrames = parsed.data.frameFiles.filter((f) =>
          existsSync(path.join(filesDir, f)),
        );
        if (existingFrames.length > 0) {
          valid.push({ ...parsed.data, frameFiles: existingFrames });
        }
      }
    }
    return valid.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

export function saveAssetLibrary(outputRoot: string, assets: readonly LibraryAsset[]): void {
  mkdirSync(getLibraryFilesDir(outputRoot), { recursive: true });
  writeFileSync(getLibraryIndexPath(outputRoot), JSON.stringify(assets, null, 2), 'utf8');
}

export function getLibraryAssetByIdOrSlug(
  outputRoot: string,
  idOrSlug: string,
): LibraryAsset | null {
  if (!idOrSlug) return null;
  const key = idOrSlug.trim().toLowerCase();
  const lib = loadAssetLibrary(outputRoot);
  return (
    lib.find((a) => a.slug.toLowerCase() === key || a.id.toLowerCase() === key) ?? null
  );
}

export function incrementAssetUsage(outputRoot: string, idOrSlug: string): void {
  const lib = loadAssetLibrary(outputRoot);
  const key = idOrSlug.trim().toLowerCase();
  let changed = false;
  const next = lib.map((a) => {
    if (a.slug.toLowerCase() === key || a.id.toLowerCase() === key) {
      changed = true;
      return {
        ...a,
        usageCount: a.usageCount + 1,
        updatedAt: new Date().toISOString(),
      };
    }
    return a;
  });
  if (changed) saveAssetLibrary(outputRoot, next);
}

export function deleteLibraryAsset(outputRoot: string, idOrSlug: string): boolean {
  const lib = loadAssetLibrary(outputRoot);
  const key = idOrSlug.trim().toLowerCase();
  const target = lib.find((a) => a.id.toLowerCase() === key || a.slug.toLowerCase() === key);
  if (!target) return false;
  const filesDir = getLibraryFilesDir(outputRoot);
  for (const fileName of target.frameFiles) {
    const fp = path.join(filesDir, fileName);
    if (existsSync(fp)) {
      try {
        unlinkSync(fp);
      } catch {
        // ignore unlink errors
      }
    }
  }
  saveAssetLibrary(
    outputRoot,
    lib.filter((a) => a.id !== target.id),
  );
  return true;
}

export function readAssetFrameSvg(
  outputRoot: string,
  asset: LibraryAsset,
  frameIndex = 0,
): string | null {
  const safeIdx = Math.max(0, Math.min(asset.frameFiles.length - 1, frameIndex));
  const filePath = path.join(getLibraryFilesDir(outputRoot), asset.frameFiles[safeIdx]);
  if (!existsSync(filePath)) return null;
  return readFileSync(filePath, 'utf8');
}

/**
 * Resolves semantic theme tokens ({{INK}}, {{STROKE}}, {{FILL}}, {{ACCENT}})
 * so any stored vector asset automatically matches whiteboards, blueprints,
 * dark chalkboards, or custom Brand Kits.
 */
export function applyThemeToSvg(rawSvg: string, palette: AssetThemePalette): string {
  const accent = palette.accent || palette.stroke;
  return rawSvg
    .replaceAll('{{INK}}', palette.ink)
    .replaceAll('{{STROKE}}', palette.stroke)
    .replaceAll('{{FILL}}', palette.fill)
    .replaceAll('{{ACCENT}}', accent);
}

export function renderAssetFrameDataUrl(
  outputRoot: string,
  asset: LibraryAsset,
  frameIndex: number,
  palette: AssetThemePalette,
): string | null {
  const raw = readAssetFrameSvg(outputRoot, asset, frameIndex);
  if (!raw) return null;
  const themed = applyThemeToSvg(raw, palette);
  return `data:image/svg+xml;base64,${Buffer.from(themed, 'utf8').toString('base64')}`;
}

/**
 * Strictly sanitizes and normalizes an LLM-generated SVG into a clean,
 * self-contained 200x200 hand-drawn whiteboard vector SVG.
 */
export function sanitizeWhiteboardSvg(input: string): string | null {
  if (!input || typeof input !== 'string') return null;
  const start = input.indexOf('<svg');
  const end = input.lastIndexOf('</svg>');
  if (start < 0 || end <= start) return null;

  let svg = input.slice(start, end + 6).trim();

  // Strip dangerous / external / non-vector tags
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<image\b[^>]*\/?>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/https?:\/\/[^"'\s)]+/gi, '');

  // Ensure real drawable geometry exists
  const shapeMatches = svg.match(/<(path|circle|ellipse|rect|polygon|polyline|line)\b/gi);
  if (!shapeMatches || shapeMatches.length < 2) return null;

  // Extract viewBox if provided, else default 0 0 200 200
  const openTagMatch = /^<svg\b([^>]*)>/i.exec(svg);
  if (!openTagMatch) return null;
  const attrs = openTagMatch[1];
  const vbMatch = /viewBox\s*=\s*["']([^"']+)["']/i.exec(attrs);
  const viewBox = vbMatch ? vbMatch[1].trim() : '0 0 200 200';

  const normalizedOpen = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="${viewBox}" fill="none" stroke-linecap="round" stroke-linejoin="round">`;
  svg = svg.replace(/^<svg\b[^>]*>/i, normalizedOpen);

  // Normalize standard dark ink hexes into {{INK}} so chalkboard & blueprint modes re-theme cleanly
  svg = svg
    .replace(/stroke="#(1e1e1e|000000|000|111111|222222|1a1a1a|212529)"/gi, 'stroke="{{INK}}"')
    .replace(/fill="#(1e1e1e|000000|000|111111|222222)"/gi, 'fill="{{INK}}"');

  return svg;
}

/**
 * Semantic search over the persistent system Asset Library so future videos
 * automatically reuse previously crafted drawings instead of duplicating them.
 */
export function findReusableAsset(
  outputRoot: string,
  query: string,
  opts?: { preferAnimated?: boolean; minScore?: number },
): { asset: LibraryAsset; score: number } | null {
  const lib = loadAssetLibrary(outputRoot);
  if (lib.length === 0) return null;

  const trimmed = query.trim().toLowerCase();
  const exact = lib.find(
    (a) => a.slug.toLowerCase() === trimmed || a.name.toLowerCase() === trimmed,
  );
  if (exact) return { asset: exact, score: 1.0 };

  const qTokens = new Set(tokenize(query));
  if (qTokens.size === 0) return null;

  let best: { asset: LibraryAsset; score: number } | null = null;
  for (const asset of lib) {
    const slugTokens = new Set(tokenize(asset.slug.replace(/^dyn_/, '').replaceAll('_', ' ')));
    const nameTokens = new Set(tokenize(asset.name));
    const tagTokens = new Set(asset.tags.flatMap((t) => tokenize(t)));
    const descTokens = new Set(tokenize(`${asset.category} ${asset.description}`));

    let matchedWeight = 0;
    for (const qt of qTokens) {
      if (slugTokens.has(qt) || nameTokens.has(qt)) {
        matchedWeight += 1.0;
      } else if (tagTokens.has(qt)) {
        matchedWeight += 0.85;
      } else if (descTokens.has(qt)) {
        matchedWeight += 0.45;
      } else {
        // Prefix stem match (e.g. "server" vs "servers", "steam" vs "steaming")
        for (const candidate of [...nameTokens, ...tagTokens]) {
          if (
            candidate.length >= 4 &&
            qt.length >= 4 &&
            (candidate.startsWith(qt) || qt.startsWith(candidate))
          ) {
            matchedWeight += 0.7;
            break;
          }
        }
      }
    }

    let score = matchedWeight / Math.max(1, qTokens.size);
    if (opts?.preferAnimated && asset.frameFiles.length > 1) {
      score += 0.08;
    }

    if (!best || score > best.score) {
      best = { asset, score };
    }
  }

  const threshold = opts?.minScore ?? 0.58;
  return best && best.score >= threshold ? best : null;
}

/**
 * Compiles a stored LibraryAsset into Excalidraw ElementSkeleton(s) ready to
 * drop directly into any storyboard beat!
 * - Static SVGs emit 1 crisp vector image element with optional motionPreset.
 * - Multi-frame animated SVGs emit N stacked frame elements with deterministic
 *   flipbook metadata so Excalimate renders GIF-like frame-by-frame animation!
 */
export function buildDynamicAssetElements(
  outputRoot: string,
  asset: LibraryAsset,
  opts: {
    idPrefix: string;
    x: number;
    y: number;
    w: number;
    h: number;
    palette: AssetThemePalette;
    cueStage: number;
  },
): ElementSkeleton[] {
  const frameCount = Math.max(1, asset.frameFiles.length);
  const out: ElementSkeleton[] = [];

  for (let i = 0; i < frameCount; i += 1) {
    const dataUrl = renderAssetFrameDataUrl(outputRoot, asset, i, opts.palette);
    if (!dataUrl) continue;

    out.push({
      id: frameCount > 1 ? `${opts.idPrefix}_f${i}` : `${opts.idPrefix}_svg`,
      type: 'image',
      x: Math.round(opts.x),
      y: Math.round(opts.y),
      width: Math.max(36, Math.round(opts.w)),
      height: Math.max(36, Math.round(opts.h)),
      angle: 0,
      strokeColor: opts.palette.stroke,
      backgroundColor: 'transparent',
      fillStyle: 'solid',
      strokeWidth: 2,
      strokeStyle: 'solid',
      roughness: 1,
      fontFamily: 1,
      imageAssetId: `${asset.id}_f${i}_${opts.palette.stroke.replace('#', '')}_${opts.palette.ink.replace('#', '')}`,
      imageDataUrl: dataUrl,
      imageMimeType: 'image/svg+xml',
      role: 'illustration',
      cueStage: opts.cueStage,
      animEffect: 'pop',
      motionPreset: asset.motionPreset,
      ...(frameCount > 1
        ? {
            flipbookFrameIndex: i,
            flipbookFrameCount: frameCount,
            flipbookIntervalMs: asset.frameIntervalMs || 280,
          }
        : {}),
    });
  }

  return out;
}

// ── LLM Provider Resolution (Self-Contained, Zero Circular Imports) ──
interface AssetLlmConfig {
  configured: boolean;
  kind: 'gemini' | 'openai' | 'none';
  label: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}

function resolveAssetLlmConfig(): AssetLlmConfig {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  const openaiBase = process.env.OPENAI_BASE_URL?.trim();

  if (openaiKey || openaiBase) {
    const model = process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
    return {
      configured: true,
      kind: 'openai',
      label: openaiBase ? `OpenAI-Compat (${model})` : `OpenAI (${model})`,
      apiKey: openaiKey || 'ollama',
      baseUrl: openaiBase || undefined,
      model,
    };
  }
  if (geminiKey) {
    const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite';
    return {
      configured: true,
      kind: 'gemini',
      label: `Gemini (${model})`,
      apiKey: geminiKey,
      model,
    };
  }
  return { configured: false, kind: 'none', label: 'Procedural Local SVG' };
}

async function callAssetLlmJson<T>(
  llm: AssetLlmConfig,
  systemPrompt: string,
  userPrompt: string,
  temperature = 0.72,
): Promise<T | null> {
  if (!llm.configured) return null;
  try {
    let rawText = '';
    if (llm.kind === 'gemini' && llm.apiKey) {
      const ai = new GoogleGenAI({ apiKey: llm.apiKey });
      const res = await ai.models.generateContent({
        model: llm.model || 'gemini-3.1-flash-lite',
        contents: userPrompt,
        config: {
          systemInstruction: systemPrompt,
          temperature,
          responseMimeType: 'application/json',
          httpOptions: { timeout: 45_000 },
        },
      });
      rawText = res.text || '';
    } else if (llm.kind === 'openai' && llm.model) {
      const client = new OpenAI({
        apiKey: llm.apiKey || 'ollama',
        ...(llm.baseUrl ? { baseURL: llm.baseUrl } : {}),
      });
      const res = await client.chat.completions.create({
        model: llm.model,
        temperature,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        response_format: { type: 'json_object' },
      });
      rawText = res.choices[0]?.message?.content || '';
    }

    const start = rawText.indexOf('{');
    const end = rawText.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    return JSON.parse(rawText.slice(start, end + 1)) as T;
  } catch (err) {
    console.warn(
      `[Asset Engine] LLM JSON call failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

function buildFallbackProceduralFrames(
  concept: string,
  animated: boolean,
): string[] {
  const hash = [...concept].reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 997, 7);
  const variant = hash % 3;
  const frameOffsets = animated ? [0, -6, 4] : [0];

  return frameOffsets.map((dy, idx) => {
    const sparkScale = idx === 1 ? 1.15 : idx === 2 ? 0.9 : 1.0;
    const sparkDy = dy;
    if (variant === 0) {
      // Hand-drawn badge / emblem with dynamic motion sparks
      return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200" fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path d="M44 66 C42 44, 62 34, 100 36 C138 34, 158 46, 156 68 L154 134 C154 156, 134 166, 100 164 C66 166, 46 154, 46 132 Z" fill="{{FILL}}" stroke="{{INK}}" stroke-width="3.4"/>
        <path d="M58 64 C84 58, 116 58, 142 64" stroke="{{STROKE}}" stroke-width="2.6"/>
        <circle cx="100" cy="${102 + Math.round(dy * 0.4)}" r="${Math.round(24 * sparkScale)}" fill="{{ACCENT}}" fill-opacity="0.22" stroke="{{STROKE}}" stroke-width="3.2"/>
        <path d="M90 ${102 + Math.round(dy * 0.4)} L97 ${110 + Math.round(dy * 0.4)} L112 ${93 + Math.round(dy * 0.4)}" stroke="{{INK}}" stroke-width="3.4"/>
        <path d="M30 ${46 + sparkDy} L38 ${52 + sparkDy} M170 ${48 - sparkDy} L162 ${54 - sparkDy} M100 ${20 + sparkDy} L100 ${28 + sparkDy}" stroke="{{STROKE}}" stroke-width="2.6"/>
      </svg>`;
    }
    if (variant === 1) {
      // Hand-drawn stylized card + rising energy wave
      return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200" fill="none" stroke-linecap="round" stroke-linejoin="round">
        <rect x="34" y="46" width="132" height="110" rx="18" fill="{{FILL}}" stroke="{{INK}}" stroke-width="3.4"/>
        <path d="M52 126 C70 ${112 + dy}, 84 ${84 - dy}, 102 ${94 + dy} C118 ${104 + dy}, 130 ${68 - dy}, 150 ${72 + dy}" stroke="{{STROKE}}" stroke-width="3.8"/>
        <circle cx="150" cy="${72 + dy}" r="7" fill="{{ACCENT}}" stroke="{{INK}}" stroke-width="2.6"/>
        <path d="M52 138 L148 138" stroke="{{INK}}" stroke-width="2.4" stroke-dasharray="6 6"/>
      </svg>`;
    }
    // Hand-drawn orbiting concept node
    return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <ellipse cx="100" cy="100" rx="66" ry="34" transform="rotate(${-18 + idx * 8} 100 100)" stroke="{{STROKE}}" stroke-width="2.8" stroke-dasharray="8 6"/>
      <circle cx="100" cy="100" r="32" fill="{{FILL}}" stroke="{{INK}}" stroke-width="3.4"/>
      <path d="M88 94 C94 84, 108 84, 112 94 C116 106, 100 116, 100 116 C100 116, 84 106, 88 94 Z" fill="{{ACCENT}}" fill-opacity="0.28" stroke="{{STROKE}}" stroke-width="2.8"/>
      <circle cx="${154 - idx * 8}" cy="${82 + dy}" r="9" fill="{{ACCENT}}" stroke="{{INK}}" stroke-width="2.6"/>
    </svg>`;
  });
}

const SINGLE_ASSET_SYSTEM_PROMPT = `You are a master whiteboard illustrator crafting bespoke hand-drawn Excalidraw-style vector SVG icons, illustrations, and animated multi-frame flipbook stickers.

CRITICAL SVG RULES:
1. Output strictly valid SVG on viewBox="0 0 200 200" with width="200" height="200" and xmlns="http://www.w3.org/2000/svg".
2. Fill 70%–85% of the canvas cleanly inside x=[22..178], y=[22..178] — draw BOLD, full-bodied illustrations, NEVER tiny sparse stick figures floating in empty space.
3. Match a crisp, charming hand-drawn whiteboard sketchbook aesthetic:
   - Use layered silhouettes (body + base/shadow/grounding line + internal details + 3–5 subtle sketchy accent/motion marks like steam curls, splashes, sparkle ticks, or LED indicator dots).
   - Use smooth organic cubic/quadratic Bezier paths (C, Q), rounded rects, circles, ellipses, and sketchy accent lines.
   - Use stroke-width between 2.8 and 4.2, stroke-linecap="round", stroke-linejoin="round".
   - Use ONLY these dynamic theme color tokens so the asset automatically adapts to white paper, blueprint, chalkboard, and brand palettes:
     * {{INK}} for primary dark outlines and core structure lines
     * {{STROKE}} for expressive colored accent lines, highlights, and motion lines
     * {{FILL}} for soft background body fills (with fill-opacity="0.85" or full fill)
     * {{ACCENT}} for energetic highlights/sparks (often with fill-opacity="0.3" or solid dots)
   - NEVER include <script>, <image>, <foreignObject>, text labels, or external URLs.
   - Aim for 14–28 clean vector primitives per frame so the object looks richly illustrated and unmistakable!
4. If animated=true, return 3 frames ("frames": [svg0, svg1, svg2]) that form a lively, seamless hand-drawn flipbook GIF loop (e.g., rising steam waves, spinning blades/gears, pulsing signal arcs, flickering flames, bobbing waves, bouncing stars, blinking indicator, flapping wing). Keep the main object anchored while animating the dynamic parts clearly across the 3 frames!
5. Return ONLY valid JSON:
{
  "name": "Short human title (2-4 words)",
  "category": "tech|food|finance|science|nature|culture|business|health|education|general",
  "tags": ["keyword1", "keyword2", "keyword3", "keyword4", "keyword5"],
  "description": "1 short sentence describing the visual drawing",
  "motionPreset": "none|float|pulse|wiggle|bounce|spin",
  "frames": ["<svg ...>...</svg>"]
}`;

export interface GenerateAssetOptions {
  concept: string;
  context?: string;
  animated?: boolean;
  motionPreset?: AssetMotionPreset;
  category?: string;
  sourceTopic?: string;
  forceNew?: boolean;
}

/**
 * Generates (or reuses, unless forceNew=true) a single bespoke hand-drawn SVG
 * or multi-frame animated flipbook SVG and persists it into output/_asset_library/.
 */
export async function generateDynamicAsset(
  outputRoot: string,
  options: GenerateAssetOptions,
): Promise<{ asset: LibraryAsset; reused: boolean }> {
  const concept = options.concept.trim();
  if (!concept) {
    throw new Error('Asset concept cannot be empty');
  }

  if (!options.forceNew) {
    const existing = findReusableAsset(outputRoot, concept, {
      preferAnimated: options.animated,
      minScore: 0.72,
    });
    if (existing) {
      incrementAssetUsage(outputRoot, existing.asset.id);
      return {
        asset: { ...existing.asset, usageCount: existing.asset.usageCount + 1 },
        reused: true,
      };
    }
  }

  const llm = resolveAssetLlmConfig();
  const wantAnimated = Boolean(options.animated);

  const userPrompt = `Create a bespoke hand-drawn whiteboard vector asset for:
Concept: "${concept}"
${options.context ? `Video/Script context: ${options.context.slice(0, 320)}` : ''}
Mode: ${wantAnimated ? 'ANIMATED 3-FRAME FLIPBOOK SVG (GIF-like seamless loop with visible motion across frames 0, 1, 2!)' : 'STATIC SINGLE-FRAME HAND-DRAWN SVG ILLUSTRATION'}
Preferred motionPreset: ${options.motionPreset || (wantAnimated ? 'float' : 'pulse')}
Draw an unmistakable, charming, concrete visual of "${concept}" using {{INK}}, {{STROKE}}, {{FILL}}, {{ACCENT}}.`;

  const parsed = await callAssetLlmJson<{
    name?: string;
    category?: string;
    tags?: string[];
    description?: string;
    motionPreset?: string;
    frames?: string[];
    svg?: string;
  }>(llm, SINGLE_ASSET_SYSTEM_PROMPT, userPrompt, 0.72);

  const rawFrames: string[] = [];
  if (parsed?.frames && Array.isArray(parsed.frames)) {
    for (const f of parsed.frames.slice(0, 4)) {
      const clean = sanitizeWhiteboardSvg(f);
      if (clean) rawFrames.push(clean);
    }
  } else if (parsed?.svg) {
    const clean = sanitizeWhiteboardSvg(parsed.svg);
    if (clean) rawFrames.push(clean);
  }

  const usedFallback = rawFrames.length === 0;
  const finalFrames =
    rawFrames.length > 0 ? rawFrames : buildFallbackProceduralFrames(concept, wantAnimated);

  const name = parsed?.name?.trim().slice(0, 48) || concept.slice(0, 48);
  const lib = loadAssetLibrary(outputRoot);
  let baseSlug = slugifyAsset(name);
  let slug = baseSlug;
  let suffix = 2;
  while (lib.some((a) => a.slug === slug)) {
    slug = `${baseSlug}_${suffix++}`;
  }

  const id = `${slug}_${Date.now().toString(36).slice(-4)}`;
  const filesDir = getLibraryFilesDir(outputRoot);
  mkdirSync(filesDir, { recursive: true });

  const frameFiles: string[] = [];
  finalFrames.forEach((svgCode, idx) => {
    const fileName = `${id}_f${idx}.svg`;
    writeFileSync(path.join(filesDir, fileName), svgCode, 'utf8');
    frameFiles.push(fileName);
  });

  const validMotion = (ASSET_MOTION_PRESETS as readonly string[]).includes(
    options.motionPreset || parsed?.motionPreset || '',
  )
    ? ((options.motionPreset || parsed?.motionPreset) as AssetMotionPreset)
    : frameFiles.length > 1
      ? 'float'
      : 'pulse';

  const now = new Date().toISOString();
  const asset: LibraryAsset = LibraryAssetSchema.parse({
    id,
    slug,
    name,
    kind: frameFiles.length > 1 ? 'animated-svg' : 'svg-illustration',
    category: (options.category || parsed?.category || 'general').toLowerCase().slice(0, 24),
    tags: Array.from(
      new Set([
        ...tokenize(concept),
        ...tokenize(name),
        ...(Array.isArray(parsed?.tags) ? parsed.tags.map((t) => String(t).toLowerCase().trim()) : []),
      ]),
    )
      .filter(Boolean)
      .slice(0, 10),
    description: parsed?.description?.trim() || `Hand-drawn whiteboard SVG of ${name}`,
    motionPreset: validMotion,
    frameFiles,
    frameIntervalMs: frameFiles.length > 1 ? 280 : 300,
    sourceTopic: options.sourceTopic || concept,
    provider: usedFallback ? 'procedural-svg-fallback' : llm.label,
    usageCount: 1,
    createdAt: now,
    updatedAt: now,
  });

  saveAssetLibrary(outputRoot, [asset, ...lib]);
  return { asset, reused: false };
}

const SCRIPT_EXTRACTOR_SYSTEM_PROMPT = `You are a visual asset director for a whiteboard explainer animation engine.
Given a video's topic and beats (title + narration), identify 3 to 5 distinctive, concrete, subject-specific visual objects or animated motifs that will make this video look custom-illustrated (instead of generic stock boxes).

Rules:
- Choose CONCRETE drawable objects/scenes directly mentioned in the script (e.g., "steaming momo dumpling", "Himalayan hydro server rack", "Bikram Sambat Nepali calendar page", "spam email envelope caught in net", "spinning compound interest flywheel", "DNA double helix").
- Avoid abstract words like "strategy", "success", "process", "overview".
- Mark 1 or 2 lively subjects (steam, flame, gears, waves, pulsing heart, spinning globe, bouncing coin, flowing river) as "animated": true so they are generated as 3-frame animated flipbook SVGs!
- For each asset, list which beatIds should feature it.
- Return ONLY valid JSON:
{
  "assets": [
    {
      "concept": "concise concrete visual subject (2-5 words)",
      "context": "short 1-line visual cue from the narration",
      "category": "tech|food|finance|science|nature|culture|business|health|education|general",
      "animated": true,
      "motionPreset": "float|pulse|wiggle|bounce|spin|none",
      "beatIds": ["beat_01", "beat_04"]
    }
  ]
}`;

/**
 * Script-Driven Dynamic Asset Synthesizer:
 * 1. Inspects a video's topic + beats (or raw script text).
 * 2. Extracts the most distinctive concrete visual subjects for this video.
 * 3. Reuses matching stored assets from output/_asset_library/ first.
 * 4. Dynamically generates bespoke hand-drawn SVGs & 3-frame animated flipbook SVGs
 *    for new subjects and saves them permanently for future videos.
 * 5. Returns exact beatId -> asset slug assignments for the main Scene Compiler.
 */
export async function synthesizeAssetsForScript(
  outputRoot: string,
  input: {
    topic: string;
    beats?: ScriptBeatInput[];
    rawScript?: string;
    maxAssets?: number;
  },
): Promise<ScriptAssetSynthesisResult> {
  const maxAssets = Math.max(1, Math.min(6, input.maxAssets ?? 4));
  const llm = resolveAssetLlmConfig();

  const beats: ScriptBeatInput[] =
    input.beats && input.beats.length > 0
      ? input.beats
      : (input.rawScript || input.topic)
          .split(/(?<=[.!?।])\s+|\n+/)
          .map((s) => s.trim())
          .filter((s) => s.length > 8)
          .slice(0, 12)
          .map((narration, idx) => ({
            beatId: `beat_${String(idx + 1).padStart(2, '0')}`,
            title: narration.split(/\s+/).slice(0, 5).join(' '),
            narration,
          }));

  const existingLibrary = loadAssetLibrary(outputRoot);
  const existingCatalogSummary =
    existingLibrary.length > 0
      ? `\nExisting Reusable Library Assets (prefer matching concepts if relevant):\n${existingLibrary
          .slice(0, 30)
          .map((a) => `- ${a.name} [tags: ${a.tags.slice(0, 5).join(', ')}]`)
          .join('\n')}`
      : '';

  const beatLines = beats
    .map((b) => `- ${b.beatId} | "${b.title}": ${b.narration.slice(0, 220)}`)
    .join('\n');

  interface PlannedAssetSpec {
    concept: string;
    context?: string;
    category?: string;
    animated?: boolean;
    motionPreset?: AssetMotionPreset;
    beatIds?: string[];
  }

  let plannedSpecs: PlannedAssetSpec[] = [];

  if (llm.configured) {
    const extraction = await callAssetLlmJson<{ assets?: PlannedAssetSpec[] }>(
      llm,
      SCRIPT_EXTRACTOR_SYSTEM_PROMPT,
      `Video Topic: ${input.topic}\nTarget count: ${maxAssets} distinctive visual assets (1-2 animated flipbooks).\nBeats:\n${beatLines}${existingCatalogSummary}`,
      0.55,
    );
    if (Array.isArray(extraction?.assets)) {
      plannedSpecs = extraction.assets
        .filter((a) => a && typeof a.concept === 'string' && a.concept.trim().length >= 2)
        .slice(0, maxAssets);
    }
  }

  // Deterministic fallback extraction if offline or LLM returned empty
  if (plannedSpecs.length === 0) {
    const step = Math.max(1, Math.floor(beats.length / maxAssets));
    for (let i = 0; i < beats.length && plannedSpecs.length < maxAssets; i += step) {
      const b = beats[i];
      plannedSpecs.push({
        concept: b.title || input.topic,
        context: b.narration,
        category: 'general',
        animated: plannedSpecs.length === 0,
        motionPreset: plannedSpecs.length === 0 ? 'float' : 'pulse',
        beatIds: [b.beatId],
      });
    }
  }

  const created: LibraryAsset[] = [];
  const reused: LibraryAsset[] = [];
  const beatAssignments: Record<string, { primaryAssetSlug?: string; secondaryAssetSlug?: string }> =
    {};

  // Generate/reuse assets in parallel batches of 2 to stay fast yet friendly to rate limits
  const resolvedList: Array<{ spec: PlannedAssetSpec; asset: LibraryAsset; wasReused: boolean }> = [];
  for (let i = 0; i < plannedSpecs.length; i += 2) {
    const batch = plannedSpecs.slice(i, i + 2);
    const batchRes = await Promise.all(
      batch.map(async (spec) => {
        // First check reusable library
        const match = findReusableAsset(outputRoot, spec.concept, {
          preferAnimated: spec.animated,
          minScore: 0.65,
        });
        if (match) {
          incrementAssetUsage(outputRoot, match.asset.id);
          return {
            spec,
            asset: { ...match.asset, usageCount: match.asset.usageCount + 1 },
            wasReused: true,
          };
        }
        const gen = await generateDynamicAsset(outputRoot, {
          concept: spec.concept,
          context: spec.context,
          animated: Boolean(spec.animated),
          motionPreset: spec.motionPreset,
          category: spec.category,
          sourceTopic: input.topic,
          forceNew: true,
        });
        return { spec, asset: gen.asset, wasReused: gen.reused };
      }),
    );
    resolvedList.push(...batchRes);
  }

  for (const item of resolvedList) {
    if (item.wasReused) {
      if (!reused.some((r) => r.id === item.asset.id)) reused.push(item.asset);
    } else {
      created.push(item.asset);
    }

    const targetBeatIds =
      item.spec.beatIds && item.spec.beatIds.length > 0
        ? item.spec.beatIds
        : beats[0]
          ? [beats[0].beatId]
          : [];

    for (const beatId of targetBeatIds) {
      const slot = beatAssignments[beatId] ?? {};
      if (!slot.primaryAssetSlug) {
        slot.primaryAssetSlug = item.asset.slug;
      } else if (!slot.secondaryAssetSlug && slot.primaryAssetSlug !== item.asset.slug) {
        slot.secondaryAssetSlug = item.asset.slug;
      }
      beatAssignments[beatId] = slot;
    }
  }

  return {
    created,
    reused,
    beatAssignments,
    provider: llm.label,
  };
}
