import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  applyThemeToSvg,
  getLibraryAssetByIdOrSlug,
  readAssetFrameSvg,
  type AssetThemePalette,
} from './asset_engine.js';
import {
  DEFAULT_DARK_GRAPH_THEME,
  DEFAULT_LIGHT_GRAPH_THEME,
  renderGraphToSvg,
} from './graph_engine.js';
import {
  cacheOpenMediaAsset,
  loadCachedVideoFrameDataUrls,
  readCachedMediaDataUrl,
  recolorUndrawSvg,
  resolveOpenMediaForBeat,
} from './open_media.js';
import type { ChartSpec, OpenMediaAsset, VisualSource } from './types.js';

export interface GitHubIconRepo {
  id: 'lucide' | 'tabler' | 'heroicons' | 'bootstrap';
  label: string;
  repoSlug: string;
  buildUrl: (iconName: string) => string;
}

/**
 * Free, open-source GitHub icon repositories fetched directly via raw.githubusercontent.com
 * (zero API key required) and cached locally under output/_github_icons/.
 */
export const GITHUB_ICON_REPOS: readonly GitHubIconRepo[] = [
  {
    id: 'lucide',
    label: 'Lucide Icons (GitHub)',
    repoSlug: 'lucide-icons/lucide',
    buildUrl: (name) =>
      `https://raw.githubusercontent.com/lucide-icons/lucide/main/icons/${encodeURIComponent(name)}.svg`,
  },
  {
    id: 'tabler',
    label: 'Tabler Icons (GitHub)',
    repoSlug: 'tabler/tabler-icons',
    buildUrl: (name) =>
      `https://raw.githubusercontent.com/tabler/tabler-icons/main/icons/outline/${encodeURIComponent(name)}.svg`,
  },
  {
    id: 'heroicons',
    label: 'Heroicons (GitHub)',
    repoSlug: 'tailwindlabs/heroicons',
    buildUrl: (name) =>
      `https://raw.githubusercontent.com/tailwindlabs/heroicons/master/src/24/outline/${encodeURIComponent(name)}.svg`,
  },
  {
    id: 'bootstrap',
    label: 'Bootstrap Icons (GitHub)',
    repoSlug: 'twbs/icons',
    buildUrl: (name) =>
      `https://raw.githubusercontent.com/twbs/icons/main/icons/${encodeURIComponent(name)}.svg`,
  },
];

export interface ResolvedGitHubIcon {
  slug: string;
  repo: GitHubIconRepo['id'] | 'fallback';
  repoSlug: string;
  svg: string;
  cached: boolean;
}

/**
 * Curated high-hit mapping from internal icon keys & common topics to exact
 * Lucide / Tabler kebab-case SVG filenames on GitHub.
 */
const ICON_ALIAS_MAP: Record<string, string[]> = {
  // Built-in whiteboard icon keys -> GitHub Lucide/Tabler names
  bowl: ['soup', 'utensils', 'chef-hat'],
  dumpling: ['utensils', 'chef-hat', 'cooking-pot'],
  steamer: ['flame', 'cooking-pot', 'soup'],
  rolling_pin: ['utensils', 'chef-hat', 'layers'],
  plate: ['utensils-crossed', 'utensils', 'circle-dot'],
  ingredients: ['salad', 'carrot', 'leaf', 'sparkles'],
  flame: ['flame', 'zap', 'sun'],
  clock: ['clock', 'timer', 'hourglass'],
  search_bar: ['search', 'globe', 'compass'],
  webpage: ['layout-template', 'globe', 'monitor'],
  map_pin: ['map-pin', 'navigation', 'compass'],
  megaphone: ['megaphone', 'radio', 'volume-2'],
  magnet: ['magnet', 'sparkles', 'target'],
  mobile_phone: ['smartphone', 'tablet', 'phone'],
  link_chain: ['link-2', 'link', 'share-2'],
  target_bullseye: ['target', 'crosshair', 'award'],
  flywheel: ['refresh-cw', 'orbit', 'cog'],
  money_stack: ['banknote', 'wallet', 'coins', 'dollar-sign'],
  growth_stairs: ['trending-up', 'bar-chart-3', 'line-chart'],
  handshake: ['handshake', 'users', 'heart-handshake'],
  vault: ['vault', 'lock', 'shield-check'],
  compass: ['compass', 'map', 'navigation'],
  envelope: ['mail', 'inbox', 'send'],
  server: ['server', 'cpu', 'hard-drive'],
  shield: ['shield-check', 'shield', 'lock'],
  brain_ai: ['brain-circuit', 'brain', 'cpu', 'sparkles'],
  magnifying_glass: ['search', 'scan-search', 'eye'],
  gear: ['settings', 'cog', 'wrench'],
  database: ['database', 'server', 'layers'],
  cloud: ['cloud', 'cloud-lightning', 'globe'],
  lock: ['lock', 'key-round', 'shield'],
  branch_tree: ['git-branch', 'workflow', 'network'],
  atom: ['atom', 'flask-conical', 'orbit'],
  flask: ['flask-conical', 'test-tube', 'beaker'],
  globe: ['globe', 'earth', 'map'],
  heart_pulse: ['heart-pulse', 'activity', 'heart'],
  tree_growth: ['sprout', 'trees', 'leaf'],
  person: ['user', 'users', 'user-check'],
  lightbulb: ['lightbulb', 'sparkles', 'zap'],
  gauge: ['gauge', 'activity', 'zap'],
  chart: ['bar-chart-3', 'trending-up', 'pie-chart'],
  checklist: ['list-checks', 'check-circle-2', 'clipboard-check'],
  cycle: ['refresh-cw', 'repeat', 'infinity'],
  book: ['book-open', 'graduation-cap', 'library'],
  rocket: ['rocket', 'zap', 'trending-up'],
  trophy: ['trophy', 'award', 'crown'],
  // Extra topical aliases
  ai: ['brain-circuit', 'cpu', 'bot', 'sparkles'],
  money: ['banknote', 'coins', 'wallet', 'trending-up'],
  finance: ['landmark', 'wallet', 'trending-up', 'banknote'],
  crypto: ['coins', 'cpu', 'shield', 'network'],
  security: ['shield-alert', 'shield-check', 'lock'],
  warning: ['alert-triangle', 'shield-alert', 'flame'],
  error: ['x-circle', 'alert-octagon', 'ban'],
  success: ['check-circle-2', 'badge-check', 'trophy'],
  speed: ['zap', 'gauge', 'rocket'],
  time: ['clock', 'timer', 'calendar'],
  calendar: ['calendar-days', 'calendar', 'clock'],
  energy: ['zap', 'battery-charging', 'sun', 'wind'],
  solar: ['sun', 'zap', 'battery-charging'],
  water: ['droplets', 'waves', 'cloud-rain'],
  mountain: ['mountain', 'compass', 'map-pin'],
  video: ['video', 'play-circle', 'clapperboard'],
  audio: ['mic', 'headphones', 'volume-2'],
  code: ['code-2', 'terminal', 'cpu'],
  camera: ['camera', 'aperture', 'eye'],
  star: ['star', 'sparkles', 'award'],
  idea: ['lightbulb', 'sparkles', 'brain'],
  team: ['users', 'handshake', 'network'],
  health: ['heart-pulse', 'activity', 'apple'],
  sleep: ['moon', 'bed', 'clock'],
  food: ['utensils', 'chef-hat', 'coffee'],
  tea: ['coffee', 'cup-soda', 'flame'],
  phone: ['smartphone', 'bell', 'message-circle'],
  social: ['share-2', 'megaphone', 'heart', 'users'],
  email: ['mail', 'inbox', 'send'],
  spam: ['shield-alert', 'mail-warning', 'trash-2'],
};

function getCacheDir(outputRoot: string): string {
  return path.join(outputRoot, '_github_icons');
}

export function normalizeGitHubIconSlug(raw?: string): string {
  if (!raw) return 'sparkles';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^dyn_/, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/_/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || 'sparkles';
}

/**
 * Infers candidate GitHub icon names from an explicit slug, built-in icon key,
 * or beat title/narration keywords.
 */
export function resolveCandidateGitHubIconSlugs(
  explicitIcon?: string,
  fallbackText?: string,
): string[] {
  const candidates: string[] = [];
  const add = (slug: string) => {
    const clean = normalizeGitHubIconSlug(slug);
    if (clean && !candidates.includes(clean)) candidates.push(clean);
  };

  if (explicitIcon?.trim()) {
    const rawKey = explicitIcon.trim().toLowerCase().replace(/^dyn_/, '');
    const kebab = normalizeGitHubIconSlug(rawKey);
    const underscore = kebab.replace(/-/g, '_');
    if (ICON_ALIAS_MAP[underscore]) {
      for (const a of ICON_ALIAS_MAP[underscore]) add(a);
    } else if (ICON_ALIAS_MAP[kebab]) {
      for (const a of ICON_ALIAS_MAP[kebab]) add(a);
    } else {
      add(kebab);
    }
  }

  if (fallbackText) {
    const tokens = fallbackText
      .toLowerCase()
      .replace(/[^a-z0-9\s]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    for (const tok of tokens) {
      if (ICON_ALIAS_MAP[tok]) {
        for (const a of ICON_ALIAS_MAP[tok]) add(a);
        break;
      }
    }
  }

  // Universal clean fallbacks guaranteed to exist on Lucide GitHub
  add('sparkles');
  add('layers');
  return candidates.slice(0, 6);
}

/**
 * Cleans a fetched open-source GitHub SVG so it inherits `currentColor`, scales
 * crisply inside any kinetic slide container, and supports CSS stroke-draw animations.
 */
export function sanitizeGitHubIconSvg(rawSvg: string): string | null {
  if (!rawSvg || !rawSvg.includes('<svg')) return null;
  const start = rawSvg.indexOf('<svg');
  const end = rawSvg.lastIndexOf('</svg>');
  if (start < 0 || end <= start) return null;

  let svg = rawSvg.slice(start, end + 6).trim();
  svg = svg
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '');

  const openMatch = /^<svg\b([^>]*)>/i.exec(svg);
  if (!openMatch) return null;
  const attrs = openMatch[1];
  const vbMatch = /viewBox\s*=\s*["']([^"']+)["']/i.exec(attrs);
  const viewBox = vbMatch ? vbMatch[1].trim() : '0 0 24 24';

  // Detect whether this is a fill-based icon (Bootstrap) vs stroke-based icon (Lucide/Tabler/Heroicons)
  const isFillBased =
    /fill\s*=\s*["']currentColor["']/i.test(attrs) && !/stroke\s*=\s*["']currentColor["']/i.test(attrs);

  const normalizedOpen = isFillBased
    ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" fill="currentColor" stroke="none" class="gh-icon-svg gh-icon-fill">`
    : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" class="gh-icon-svg gh-icon-stroke">`;

  svg = svg.replace(/^<svg\b[^>]*>/i, normalizedOpen);
  return svg;
}

function buildLocalFallbackIconSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" class="gh-icon-svg gh-icon-stroke">
    <path d="M12 3l2.6 5.6L20.5 11l-5.9 2.4L12 19l-2.6-5.6L3.5 11l5.9-2.4L12 3z"/>
    <circle cx="19" cy="5" r="1.2"/>
    <circle cx="5" cy="19" r="1.2"/>
  </svg>`;
}

const memoryIconCache = new Map<string, ResolvedGitHubIcon>();

/**
 * Fetches an open-source vector SVG icon from free GitHub repos (Lucide -> Tabler -> Heroicons -> Bootstrap),
 * caching permanently under output/_github_icons/ for instant offline reuse.
 */
export async function fetchGitHubIcon(
  outputRoot: string,
  explicitIcon?: string,
  fallbackText?: string,
): Promise<ResolvedGitHubIcon> {
  const candidates = resolveCandidateGitHubIconSlugs(explicitIcon, fallbackText);
  const cacheDir = getCacheDir(outputRoot);
  mkdirSync(cacheDir, { recursive: true });

  // 1. Check in-memory & disk cache across all candidate slugs first (zero network latency!)
  for (const slug of candidates) {
    if (memoryIconCache.has(slug)) {
      return memoryIconCache.get(slug)!;
    }
    for (const repo of GITHUB_ICON_REPOS) {
      const cacheFile = path.join(cacheDir, `${repo.id}__${slug}.svg`);
      if (existsSync(cacheFile)) {
        const cachedSvg = readFileSync(cacheFile, 'utf8');
        const resolved: ResolvedGitHubIcon = {
          slug,
          repo: repo.id,
          repoSlug: repo.repoSlug,
          svg: cachedSvg,
          cached: true,
        };
        memoryIconCache.set(slug, resolved);
        return resolved;
      }
    }
  }

  // 2. Fetch live from free GitHub raw repositories (Lucide first, then Tabler, Heroicons, Bootstrap)
  for (const slug of candidates) {
    for (const repo of GITHUB_ICON_REPOS) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch(repo.buildUrl(slug), {
          signal: controller.signal,
          headers: { 'User-Agent': 'whiteboard-engine-icon-fetcher/1.0' },
        });
        clearTimeout(timer);
        if (!res.ok) continue;
        const raw = await res.text();
        const clean = sanitizeGitHubIconSvg(raw);
        if (!clean) continue;

        const cacheFile = path.join(cacheDir, `${repo.id}__${slug}.svg`);
        writeFileSync(cacheFile, clean, 'utf8');
        const resolved: ResolvedGitHubIcon = {
          slug,
          repo: repo.id,
          repoSlug: repo.repoSlug,
          svg: clean,
          cached: false,
        };
        memoryIconCache.set(slug, resolved);
        return resolved;
      } catch {
        // Try next repo / candidate gracefully
      }
    }
  }

  return {
    slug: candidates[0] || 'sparkles',
    repo: 'fallback',
    repoSlug: 'local-fallback',
    svg: buildLocalFallbackIconSvg(),
    cached: false,
  };
}

/**
 * Batch-resolves all unique GitHub icons needed for a storyboard in parallel.
 */
export async function resolveIconsForBeats(
  outputRoot: string,
  beats: ReadonlyArray<{
    beatId: string;
    title: string;
    narration: string;
    githubIcon?: string;
    secondaryGithubIcon?: string;
    primaryIcon?: string;
    secondaryIcon?: string;
  }>,
): Promise<Map<string, { primary: ResolvedGitHubIcon; secondary?: ResolvedGitHubIcon }>> {
  const result = new Map<string, { primary: ResolvedGitHubIcon; secondary?: ResolvedGitHubIcon }>();
  const concurrency = 6;
  for (let i = 0; i < beats.length; i += concurrency) {
    const slice = beats.slice(i, i + concurrency);
    await Promise.all(
      slice.map(async (b) => {
        const primary = await fetchGitHubIcon(
          outputRoot,
          b.githubIcon || b.primaryIcon,
          `${b.title} ${b.narration}`,
        );
        const secKey = b.secondaryGithubIcon || b.secondaryIcon;
        const secondary =
          secKey && secKey !== (b.githubIcon || b.primaryIcon)
            ? await fetchGitHubIcon(outputRoot, secKey, b.title)
            : undefined;
        result.set(b.beatId, { primary, secondary });
      }),
    );
  }
  return result;
}

// ── Multi-Repo GitHub Visual Expansion (Simple Icons, OpenMoji, Phosphor Duotone) ──

export interface ResolvedContextVisual {
  source: VisualSource;
  slug: string;
  repoSlug: string;
  svg: string;
  /** Non-empty when backed by a multi-frame animated SVG flipbook from Asset Lab */
  framesSvg?: string[];
  frameIntervalMs?: number;
  /** Populated for open-image (free CC photo) */
  imageDataUrl?: string;
  /** Populated for open-video (deterministic extracted 12fps B-roll frames) */
  videoFrameDataUrls?: string[];
  videoFps?: number;
  /** Attribution & license chip for open-source stock media */
  attribution?: string;
  /** Populated for echarts-graph (live deterministic Apache ECharts / Rough.js visualization) */
  chartSpec?: ChartSpec;
  isFullColor: boolean;
  cached: boolean;
}

/** Brand keyword -> exact simple-icons/simple-icons filename on GitHub */
const BRAND_SLUG_MAP: Record<string, string> = {
  youtube: 'youtube',
  'you tube': 'youtube',
  instagram: 'instagram',
  tiktok: 'tiktok',
  facebook: 'facebook',
  meta: 'meta',
  openai: 'openai',
  chatgpt: 'openai',
  google: 'google',
  gemini: 'googlegemini',
  apple: 'apple',
  iphone: 'apple',
  microsoft: 'microsoft',
  netflix: 'netflix',
  spotify: 'spotify',
  amazon: 'amazon',
  tesla: 'tesla',
  nvidia: 'nvidia',
  bitcoin: 'bitcoin',
  btc: 'bitcoin',
  ethereum: 'ethereum',
  python: 'python',
  javascript: 'javascript',
  typescript: 'typescript',
  react: 'react',
  github: 'github',
  docker: 'docker',
  linux: 'linux',
  whatsapp: 'whatsapp',
  telegram: 'telegram',
  discord: 'discord',
  reddit: 'reddit',
  linkedin: 'linkedin',
  stripe: 'stripe',
  shopify: 'shopify',
  notion: 'notion',
  figma: 'figma',
  slack: 'slack',
  zoom: 'zoom',
  uber: 'uber',
  airbnb: 'airbnb',
  claude: 'anthropic',
  anthropic: 'anthropic',
  perplexity: 'perplexity',
};

/** Concept keyword -> exact hfg-gmuend/openmoji color SVG hex codepoint on GitHub */
const OPENMOJI_CONCEPT_MAP: Record<string, string> = {
  rocket: '1F680',
  launch: '1F680',
  growth: '1F4C8',
  chart: '1F4C8',
  trending: '1F4C8',
  brain: '1F9E0',
  mind: '1F9E0',
  focus: '1F3AF',
  target: '1F3AF',
  fire: '1F525',
  flame: '1F525',
  viral: '1F525',
  hot: '1F525',
  lightning: '26A1',
  zap: '26A1',
  speed: '26A1',
  energy: '26A1',
  money: '1F4B0',
  wealth: '1F4B0',
  cash: '1F4B5',
  coin: '1FA99',
  bank: '1F3E6',
  trophy: '1F3C6',
  win: '1F3C6',
  crown: '1F451',
  lightbulb: '1F4A1',
  idea: '1F4A1',
  clock: '23F1',
  time: '23F1',
  hourglass: '23F3',
  calendar: '1F4C5',
  shield: '1F6E1',
  lock: '1F512',
  key: '1F511',
  warning: '26A0',
  alert: '1F6A8',
  stop: '1F6D1',
  shock: '1F92F',
  mindblown: '1F92F',
  heart: '2764',
  health: '1F49A',
  sleep: '1F634',
  moon: '1F319',
  sun: '2600',
  solar: '2600',
  mountain: '1F3D4',
  himalaya: '1F3D4',
  water: '1F4A7',
  earth: '1F30D',
  globe: '1F30D',
  laptop: '1F4BB',
  code: '1F4BB',
  phone: '1F4F1',
  smartphone: '1F4F1',
  robot: '1F916',
  ai: '1F916',
  server: '1F5A5',
  satellite: '1F6F0',
  book: '1F4DA',
  learn: '1F393',
  school: '1F393',
  science: '1F9EA',
  atom: '269B',
  magnet: '1F9F2',
  megaphone: '1F4E3',
  email: '1F4E7',
  mail: '1F4E7',
  search: '1F50D',
  lens: '1F50D',
  gear: '2699',
  tools: '1F6E0',
  puzzle: '1F9E9',
  compass: '1F9ED',
  map: '1F5FA',
  camera: '1F4F7',
  video: '1F3AC',
  mic: '1F3A4',
  tea: '2615',
  coffee: '2615',
  chiya: '2615',
  dumpling: '1F95F',
  momo: '1F95F',
  food: '1F372',
  plant: '1F331',
  tree: '1F333',
  handshake: '1F91D',
  team: '1F465',
  muscle: '1F4AA',
  star: '2B50',
  sparkles: '2728',
  diamond: '1F48E',
  bomb: '1F4A3',
  pill: '1F48A',
  dna: '1F9EC',
  car: '1F697',
  plane: '2708',
  house: '1F3E0',
  battery: '1F50B',
};

export function detectBrandSlugInText(text: string): string | null {
  const lower = ` ${text.toLowerCase()} `;
  for (const [kw, slug] of Object.entries(BRAND_SLUG_MAP)) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`[^a-z0-9]${escaped}[^a-z0-9]`, 'i').test(lower)) {
      return slug;
    }
  }
  return null;
}

export function resolveOpenMojiHex(concept?: string, fallbackText?: string): { slug: string; hex: string } | null {
  const probe = (str?: string) => {
    if (!str) return null;
    const raw = str.trim().toLowerCase();
    if (/^[0-9a-f]{4,5}(-[0-9a-f]{4,5})*$/.test(raw)) {
      return { slug: raw.toUpperCase(), hex: raw.toUpperCase() };
    }
    const tokens = raw.replace(/[^a-z0-9\s]+/g, ' ').split(/\s+/).filter(Boolean);
    for (const t of tokens) {
      if (OPENMOJI_CONCEPT_MAP[t]) {
        return { slug: t, hex: OPENMOJI_CONCEPT_MAP[t] };
      }
      // simple stem check
      for (const [k, hex] of Object.entries(OPENMOJI_CONCEPT_MAP)) {
        if (k.length >= 4 && (t.startsWith(k) || k.startsWith(t))) {
          return { slug: k, hex };
        }
      }
    }
    return null;
  };
  return probe(concept) || probe(fallbackText);
}

function sanitizeColorSvg(rawSvg: string): string | null {
  if (!rawSvg || !rawSvg.includes('<svg')) return null;
  const start = rawSvg.indexOf('<svg');
  const end = rawSvg.lastIndexOf('</svg>');
  if (start < 0 || end <= start) return null;
  let svg = rawSvg.slice(start, end + 6).trim();
  svg = svg
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '');
  const openMatch = /^<svg\b([^>]*)>/i.exec(svg);
  if (!openMatch) return null;
  const vbMatch = /viewBox\s*=\s*["']([^"']+)["']/i.exec(openMatch[1]);
  const viewBox = vbMatch ? vbMatch[1].trim() : '0 0 72 72';
  return svg.replace(
    /^<svg\b[^>]*>/i,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" class="gh-icon-svg gh-icon-color">`,
  );
}

function sanitizeBrandSvg(rawSvg: string): string | null {
  if (!rawSvg || !rawSvg.includes('<svg')) return null;
  const start = rawSvg.indexOf('<svg');
  const end = rawSvg.lastIndexOf('</svg>');
  if (start < 0 || end <= start) return null;
  let svg = rawSvg.slice(start, end + 6).trim();
  svg = svg
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<title[\s\S]*?<\/title>/gi, '');
  const openMatch = /^<svg\b([^>]*)>/i.exec(svg);
  if (!openMatch) return null;
  const vbMatch = /viewBox\s*=\s*["']([^"']+)["']/i.exec(openMatch[1]);
  const viewBox = vbMatch ? vbMatch[1].trim() : '0 0 24 24';
  return svg.replace(
    /^<svg\b[^>]*>/i,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" fill="currentColor" stroke="none" class="gh-icon-svg gh-icon-fill">`,
  );
}

function sanitizePhosphorDuotoneSvg(rawSvg: string): string | null {
  if (!rawSvg || !rawSvg.includes('<svg')) return null;
  const start = rawSvg.indexOf('<svg');
  const end = rawSvg.lastIndexOf('</svg>');
  if (start < 0 || end <= start) return null;
  let svg = rawSvg.slice(start, end + 6).trim();
  svg = svg
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '');
  const openMatch = /^<svg\b([^>]*)>/i.exec(svg);
  if (!openMatch) return null;
  const vbMatch = /viewBox\s*=\s*["']([^"']+)["']/i.exec(openMatch[1]);
  const viewBox = vbMatch ? vbMatch[1].trim() : '0 0 256 256';
  return svg.replace(
    /^<svg\b[^>]*>/i,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" fill="currentColor" class="gh-icon-svg gh-icon-duotone">`,
  );
}

async function fetchRawGitHubText(url: string): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'whiteboard-engine-visual-fetcher/1.0' },
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

export async function fetchGitHubBrandLogo(
  outputRoot: string,
  rawBrand: string,
): Promise<ResolvedContextVisual | null> {
  const key = rawBrand.trim().toLowerCase();
  const slug = BRAND_SLUG_MAP[key] || normalizeGitHubIconSlug(key).replace(/-/g, '');
  if (!slug) return null;
  const cacheDir = getCacheDir(outputRoot);
  mkdirSync(cacheDir, { recursive: true });
  const cacheFile = path.join(cacheDir, `simpleicons__${slug}.svg`);
  if (existsSync(cacheFile)) {
    return {
      source: 'github-brand',
      slug,
      repoSlug: 'simple-icons/simple-icons',
      svg: readFileSync(cacheFile, 'utf8'),
      isFullColor: false,
      cached: true,
    };
  }
  const raw = await fetchRawGitHubText(
    `https://raw.githubusercontent.com/simple-icons/simple-icons/develop/icons/${encodeURIComponent(slug)}.svg`,
  );
  const clean = raw ? sanitizeBrandSvg(raw) : null;
  if (!clean) return null;
  writeFileSync(cacheFile, clean, 'utf8');
  return {
    source: 'github-brand',
    slug,
    repoSlug: 'simple-icons/simple-icons',
    svg: clean,
    isFullColor: false,
    cached: false,
  };
}

export async function fetchGitHubIllustration(
  outputRoot: string,
  concept?: string,
  fallbackText?: string,
): Promise<ResolvedContextVisual | null> {
  const match = resolveOpenMojiHex(concept, fallbackText);
  if (!match) return null;
  const cacheDir = getCacheDir(outputRoot);
  mkdirSync(cacheDir, { recursive: true });
  const cacheFile = path.join(cacheDir, `openmoji__${match.hex}.svg`);
  if (existsSync(cacheFile)) {
    return {
      source: 'github-illustration',
      slug: match.slug,
      repoSlug: 'hfg-gmuend/openmoji',
      svg: readFileSync(cacheFile, 'utf8'),
      isFullColor: true,
      cached: true,
    };
  }
  const raw = await fetchRawGitHubText(
    `https://raw.githubusercontent.com/hfg-gmuend/openmoji/master/color/svg/${encodeURIComponent(match.hex)}.svg`,
  );
  const clean = raw ? sanitizeColorSvg(raw) : null;
  if (!clean) return null;
  writeFileSync(cacheFile, clean, 'utf8');
  return {
    source: 'github-illustration',
    slug: match.slug,
    repoSlug: 'hfg-gmuend/openmoji',
    svg: clean,
    isFullColor: true,
    cached: false,
  };
}

export async function fetchPhosphorDuotoneIcon(
  outputRoot: string,
  rawSlug: string,
): Promise<ResolvedContextVisual | null> {
  const slug = normalizeGitHubIconSlug(rawSlug).replace(/-duotone$/, '');
  if (!slug) return null;
  const cacheDir = getCacheDir(outputRoot);
  mkdirSync(cacheDir, { recursive: true });
  const cacheFile = path.join(cacheDir, `phosphor__${slug}.svg`);
  if (existsSync(cacheFile)) {
    return {
      source: 'github-duotone',
      slug,
      repoSlug: 'phosphor-icons/core',
      svg: readFileSync(cacheFile, 'utf8'),
      isFullColor: false,
      cached: true,
    };
  }
  const raw = await fetchRawGitHubText(
    `https://raw.githubusercontent.com/phosphor-icons/core/main/assets/duotone/${encodeURIComponent(slug)}-duotone.svg`,
  );
  const clean = raw ? sanitizePhosphorDuotoneSvg(raw) : null;
  if (!clean) return null;
  writeFileSync(cacheFile, clean, 'utf8');
  return {
    source: 'github-duotone',
    slug,
    repoSlug: 'phosphor-icons/core',
    svg: clean,
    isFullColor: false,
    cached: false,
  };
}

/**
 * Unified Context-Aware Visual Resolver:
 * Bridges ALL 5 free GitHub open-source visual repos (Simple Icons brands,
 * OpenMoji color illustrations, Phosphor Duotone editorial icons, Lucide/Tabler/Heroicons/Bootstrap)
 * AND our persistent custom Dynamic SVG / 3-Frame Animated Flipbook Asset Library!
 */
export async function resolveVisualForContext(
  outputRoot: string,
  request: {
    source: VisualSource;
    slug: string;
    fallbackText?: string;
    palette?: AssetThemePalette;
    isDark?: boolean;
    mediaQuery?: string;
    mediaAsset?: OpenMediaAsset;
    chartSpec?: ChartSpec;
  },
): Promise<ResolvedContextVisual> {
  const palette: AssetThemePalette = request.palette ?? {
    stroke: '#38bdf8',
    fill: '#1e293b',
    ink: '#f8fafc',
    accent: '#fbbf24',
  };

  if (request.source === 'echarts-graph' && request.chartSpec && request.chartSpec.items.length > 0) {
    const theme = request.isDark === false ? DEFAULT_LIGHT_GRAPH_THEME : DEFAULT_DARK_GRAPH_THEME;
    const svg = renderGraphToSvg(
      request.chartSpec,
      { ...theme, accent: palette.accent || theme.accent },
      680,
      400,
      1,
    );
    return {
      source: 'echarts-graph',
      slug: request.chartSpec.chartType,
      repoSlug: request.chartSpec.chartType === 'rough-bar' ? 'rough-stuff/rough' : 'apache/echarts',
      svg,
      chartSpec: request.chartSpec,
      isFullColor: true,
      cached: true,
    };
  }

  if (request.source === 'open-video') {
    let media = request.mediaAsset;
    if (!media?.framesDir && media?.sourceUrl) {
      media = (await cacheOpenMediaAsset(media, outputRoot)) ?? undefined;
    }
    if (!media?.framesDir) {
      media =
        (await resolveOpenMediaForBeat('video', request.mediaQuery || request.slug || request.fallbackText || 'nature', outputRoot)) ??
        undefined;
    }
    if (media?.framesDir) {
      const frameUrls = loadCachedVideoFrameDataUrls(media.framesDir, 72);
      if (frameUrls.length >= 2) {
        return {
          source: 'open-video',
          slug: media.id,
          repoSlug: `${media.provider}-video`,
          svg: '',
          videoFrameDataUrls: frameUrls,
          videoFps: media.fps || 12,
          imageDataUrl: frameUrls[0],
          attribution: media.attribution || media.provider,
          isFullColor: true,
          cached: true,
        };
      }
    }
  }

  if (request.source === 'open-image') {
    let media = request.mediaAsset;
    if (!media?.localPath && media?.sourceUrl) {
      media = (await cacheOpenMediaAsset(media, outputRoot)) ?? undefined;
    }
    if (!media?.localPath) {
      media =
        (await resolveOpenMediaForBeat('image', request.mediaQuery || request.slug || request.fallbackText || 'technology', outputRoot)) ??
        undefined;
    }
    if (media?.localPath) {
      const encoded = readCachedMediaDataUrl(media.localPath);
      if (encoded) {
        return {
          source: 'open-image',
          slug: media.id,
          repoSlug: `${media.provider}-image`,
          svg: '',
          imageDataUrl: encoded.dataUrl,
          attribution: media.attribution || media.provider,
          isFullColor: true,
          cached: true,
        };
      }
    }
  }

  if (request.source === 'github-undraw') {
    let media = request.mediaAsset;
    if (!media?.localPath && media?.sourceUrl) {
      media = (await cacheOpenMediaAsset(media, outputRoot)) ?? undefined;
    }
    if (!media?.localPath) {
      media =
        (await resolveOpenMediaForBeat('undraw', request.mediaQuery || request.slug || request.fallbackText || 'analytics', outputRoot)) ??
        undefined;
    }
    if (media?.localPath && existsSync(media.localPath)) {
      const rawSvg = readFileSync(media.localPath, 'utf8');
      const colored = sanitizeColorSvg(
        recolorUndrawSvg(rawSvg, palette.accent || palette.stroke || '#38bdf8', Boolean(request.isDark)),
      );
      if (colored) {
        return {
          source: 'github-undraw',
          slug: media.title || request.slug,
          repoSlug: 'balazser/undraw-svg-collection',
          svg: colored,
          attribution: 'unDraw (GitHub)',
          isFullColor: true,
          cached: true,
        };
      }
    }
  }

  if (request.source === 'custom-svg') {
    const asset = getLibraryAssetByIdOrSlug(outputRoot, request.slug);
    if (asset) {
      const frames: string[] = [];
      for (let i = 0; i < asset.frameFiles.length; i += 1) {
        const raw = readAssetFrameSvg(outputRoot, asset, i);
        if (raw) {
          frames.push(applyThemeToSvg(raw, palette));
        }
      }
      if (frames.length > 0) {
        return {
          source: 'custom-svg',
          slug: asset.slug,
          repoSlug: 'local-asset-lab',
          svg: frames[0],
          framesSvg: frames.length > 1 ? frames : undefined,
          frameIntervalMs: asset.frameIntervalMs || 280,
          isFullColor: true,
          cached: true,
        };
      }
    }
  }

  if (request.source === 'github-brand') {
    const brand = await fetchGitHubBrandLogo(outputRoot, request.slug);
    if (brand) return brand;
  }

  if (request.source === 'github-illustration') {
    const ill = await fetchGitHubIllustration(outputRoot, request.slug, request.fallbackText);
    if (ill) return ill;
  }

  if (request.source === 'github-duotone') {
    const duo = await fetchPhosphorDuotoneIcon(outputRoot, request.slug);
    if (duo) return duo;
  }

  // Graceful fallback to Lucide -> Tabler -> Heroicons -> Bootstrap
  const icon = await fetchGitHubIcon(outputRoot, request.slug, request.fallbackText);
  return {
    source: 'github-icon',
    slug: icon.slug,
    repoSlug: icon.repoSlug,
    svg: icon.svg,
    isFullColor: false,
    cached: icon.cached,
  };
}
