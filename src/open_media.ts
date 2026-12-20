import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { OpenMediaAsset } from './types.js';
import { resolveMediaBinaries } from './utils/binaries.js';

const execFileAsync = promisify(execFile);

const USER_AGENT = 'whiteboard-engine/1.0 (https://github.com/local/whiteboard-engine; open-media-fetcher)';

export interface OpenMediaSearchOptions {
  query: string;
  kind?: 'image' | 'video' | 'undraw' | 'all';
  limit?: number;
  outputRoot?: string;
}

/** Curated offline-safe fallback index of real slugs from balazser/undraw-svg-collection */
const CURATED_UNDRAW_SLUGS = [
  'ai-code-generation', 'analytics', 'artificial-intelligence', 'brainstorming', 'business-analytics',
  'business-deal', 'business-plan', 'charts', 'chatting', 'city-life', 'cloud-hosting', 'coding',
  'coffee-break', 'collecting', 'community', 'content-creator', 'cooking', 'creative-thinking',
  'crypto-portfolio', 'data', 'data-processing', 'data-reports', 'data-trends', 'design-thinking',
  'developer-activity', 'digital-currency', 'doctor', 'education', 'environment', 'finance',
  'financial-data', 'fitness-stats', 'focus', 'freelancer', 'future-design', 'goals', 'growth-analytics',
  'growth-curve', 'hacking', 'healthy-habit', 'ideas', 'investing', 'journey', 'knowledge',
  'launching', 'learning', 'lightbulb-moment', 'marketing', 'meditation', 'mindfulness', 'mobile-apps',
  'money-income', 'nature', 'online-learning', 'online-payments', 'personal-finance', 'personal-goals',
  'podcast', 'presentation', 'productivity', 'programming', 'progress-data', 'reading-time', 'remote-work',
  'researching', 'revenue', 'robotics', 'savings', 'science', 'searching', 'security', 'server-cluster',
  'smart-home', 'social-media', 'startup-life', 'statistics', 'success-factors', 'target', 'team-work',
  'time-management', 'travel-mode', 'trends', 'video-streaming', 'visionary-technology', 'wallet',
  'winners', 'working-late', 'world',
];

function mediaCacheRoot(outputRoot = path.join(process.cwd(), 'output')): string {
  const dir = path.join(outputRoot, '_media_cache');
  mkdirSync(dir, { recursive: true });
  return dir;
}

function stableId(prefix: string, seed: string): string {
  const hash = createHash('sha1').update(seed).digest('hex').slice(0, 12);
  return `${prefix}_${hash}`;
}

function cleanQuery(query: string): string {
  return query
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

async function fetchJsonWithTimeout<T>(
  url: string,
  headers?: Record<string, string>,
  timeoutMs = 9000,
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, ...(headers ?? {}) },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadBinary(url: string, destPath: string, timeoutMs = 25000): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT },
    });
    if (!res.ok) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 300) return false;
    mkdirSync(path.dirname(destPath), { recursive: true });
    writeFileSync(destPath, buf);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 1. Openverse API (100% Free CC0/CC-BY photos — zero API key required)
 */
export async function searchOpenverseImages(query: string, limit = 6): Promise<OpenMediaAsset[]> {
  const q = cleanQuery(query);
  if (!q) return [];
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=${Math.min(12, Math.max(2, limit))}&mature=false`;
  const data = await fetchJsonWithTimeout<{
    results?: Array<{
      id?: string;
      title?: string;
      url?: string;
      thumbnail?: string;
      width?: number;
      height?: number;
      creator?: string;
      license?: string;
      source?: string;
    }>;
  }>(url);

  const items: OpenMediaAsset[] = [];
  for (const r of data?.results ?? []) {
    const imgUrl = r.thumbnail || r.url;
    if (!imgUrl || !imgUrl.startsWith('http')) continue;
    items.push({
      id: stableId('ov', r.id || imgUrl),
      kind: 'image',
      provider: 'openverse',
      title: (r.title || q).slice(0, 100),
      query: q,
      sourceUrl: r.url || imgUrl,
      previewUrl: r.thumbnail || imgUrl,
      width: r.width && r.width > 0 ? Math.round(r.width) : undefined,
      height: r.height && r.height > 0 ? Math.round(r.height) : undefined,
      attribution: r.creator ? `${r.creator} (${r.source || 'Openverse'})` : r.source || 'Openverse CC',
      license: r.license ? `CC ${r.license.toUpperCase()}` : 'CC',
    });
    if (items.length >= limit) break;
  }
  return items;
}

/**
 * 2. Wikimedia Commons Images (100% Free — zero API key required)
 */
export async function searchWikimediaImages(query: string, limit = 6): Promise<OpenMediaAsset[]> {
  const q = cleanQuery(query);
  if (!q) return [];
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6` +
    `&gsrsearch=${encodeURIComponent(`filetype:bitmap ${q}`)}&gsrlimit=${Math.min(12, limit + 4)}` +
    `&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1280&format=json`;
  const data = await fetchJsonWithTimeout<{
    query?: {
      pages?: Record<
        string,
        {
          pageid?: number;
          title?: string;
          imageinfo?: Array<{
            url?: string;
            thumburl?: string;
            mime?: string;
            width?: number;
            height?: number;
            size?: number;
            extmetadata?: {
              LicenseShortName?: { value?: string };
              Artist?: { value?: string };
            };
          }>;
        }
      >;
    };
  }>(url);

  const items: OpenMediaAsset[] = [];
  const pages = Object.values(data?.query?.pages ?? {});
  for (const p of pages) {
    const info = p.imageinfo?.[0];
    if (!info) continue;
    const mime = (info.mime || '').toLowerCase();
    if (!mime.startsWith('image/') || mime.includes('tiff') || mime.includes('gif')) continue;
    const downloadUrl = info.thumburl || info.url;
    if (!downloadUrl) continue;
    const rawArtist = info.extmetadata?.Artist?.value || '';
    const artist = rawArtist.replace(/<[^>]+>/g, '').trim().slice(0, 60);
    items.push({
      id: stableId('wmimg', String(p.pageid || downloadUrl)),
      kind: 'image',
      provider: 'wikimedia',
      title: (p.title || q).replace(/^File:/i, '').replace(/\.[^.]+$/, '').slice(0, 100),
      query: q,
      sourceUrl: downloadUrl,
      previewUrl: info.thumburl || info.url,
      width: info.width && info.width > 0 ? info.width : undefined,
      height: info.height && info.height > 0 ? info.height : undefined,
      attribution: artist ? `${artist} (Wikimedia)` : 'Wikimedia Commons',
      license: info.extmetadata?.LicenseShortName?.value || 'CC / Public Domain',
    });
    if (items.length >= limit) break;
  }
  return items;
}

/**
 * 3. Wikimedia Commons Short Videos (100% Free WebM B-roll — zero API key required)
 */
export async function searchWikimediaVideos(query: string, limit = 5): Promise<OpenMediaAsset[]> {
  const q = cleanQuery(query);
  if (!q) return [];
  const words = q.split(/\s+/).filter((w) => w.length >= 2);
  const attempts = [q];
  if (words.length > 2) attempts.push(words.slice(0, 2).join(' '));
  if (words.length > 1) attempts.push(words[0]);

  const items: OpenMediaAsset[] = [];
  const seen = new Set<string>();

  for (const term of attempts) {
    if (items.length >= limit) break;
    const url =
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6` +
      `&gsrsearch=${encodeURIComponent(`filemime:video/webm ${term}`)}&gsrlimit=${Math.min(12, limit + 6)}` +
      `&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=720&format=json`;
    const data = await fetchJsonWithTimeout<{
      query?: {
        pages?: Record<
          string,
          {
            pageid?: number;
            title?: string;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              mime?: string;
              width?: number;
              height?: number;
              size?: number;
              extmetadata?: {
                LicenseShortName?: { value?: string };
                Artist?: { value?: string };
              };
            }>;
          }
        >;
      };
    }>(url);

    const pages = Object.values(data?.query?.pages ?? {});
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (!info || !info.url || seen.has(info.url)) continue;
      const mime = (info.mime || '').toLowerCase();
      if (!mime.startsWith('video/') && !/\.(webm|mp4|ogv)$/i.test(info.url)) continue;
      // Skip massive >35MB video files so downloads stay fast
      if (info.size && info.size > 35 * 1024 * 1024) continue;
      seen.add(info.url);
      const rawArtist = info.extmetadata?.Artist?.value || '';
      const artist = rawArtist.replace(/<[^>]+>/g, '').trim().slice(0, 60);
      items.push({
        id: stableId('wmvid', String(p.pageid || info.url)),
        kind: 'video',
        provider: 'wikimedia',
        title: (p.title || q).replace(/^File:/i, '').replace(/\.[^.]+$/, '').slice(0, 100),
        query: q,
        sourceUrl: info.url,
        previewUrl: info.thumburl || undefined,
        width: info.width && info.width > 0 ? info.width : undefined,
        height: info.height && info.height > 0 ? info.height : undefined,
        attribution: artist ? `${artist} (Wikimedia)` : 'Wikimedia Commons',
        license: info.extmetadata?.LicenseShortName?.value || 'CC / Public Domain',
      });
      if (items.length >= limit) break;
    }
  }
  return items;
}

/**
 * 4. Optional Pexels Free API (HD Photos + Short Videos when PEXELS_API_KEY is set)
 */
export async function searchPexelsMedia(
  query: string,
  kind: 'image' | 'video',
  limit = 6,
): Promise<OpenMediaAsset[]> {
  const apiKey = process.env.PEXELS_API_KEY?.trim();
  const q = cleanQuery(query);
  if (!apiKey || !q) return [];

  if (kind === 'image') {
    const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&per_page=${Math.min(12, limit)}`;
    const data = await fetchJsonWithTimeout<{
      photos?: Array<{
        id: number;
        alt?: string;
        photographer?: string;
        width?: number;
        height?: number;
        src?: { large2x?: string; large?: string; medium?: string };
      }>;
    }>(url, { Authorization: apiKey });
    return (data?.photos ?? []).slice(0, limit).map((p) => ({
      id: stableId('pximg', String(p.id)),
      kind: 'image' as const,
      provider: 'pexels' as const,
      title: (p.alt || q).slice(0, 100),
      query: q,
      sourceUrl: p.src?.large2x || p.src?.large || p.src?.medium || '',
      previewUrl: p.src?.medium || p.src?.large || '',
      width: p.width,
      height: p.height,
      attribution: p.photographer ? `${p.photographer} (Pexels)` : 'Pexels',
      license: 'Pexels Free License',
    })).filter((x) => Boolean(x.sourceUrl));
  }

  const url = `https://api.pexels.com/videos/search?query=${encodeURIComponent(q)}&per_page=${Math.min(10, limit)}`;
  const data = await fetchJsonWithTimeout<{
    videos?: Array<{
      id: number;
      image?: string;
      width?: number;
      height?: number;
      user?: { name?: string };
      video_files?: Array<{ link?: string; width?: number; height?: number; file_type?: string }>;
    }>;
  }>(url, { Authorization: apiKey });

  const items: OpenMediaAsset[] = [];
  for (const v of data?.videos ?? []) {
    const mp4s = (v.video_files ?? [])
      .filter((f) => f.link && (f.file_type || '').includes('mp4'))
      .sort((a, b) => Math.abs((a.width || 0) - 1280) - Math.abs((b.width || 0) - 1280));
    const best = mp4s[0];
    if (!best?.link) continue;
    items.push({
      id: stableId('pxvid', String(v.id)),
      kind: 'video',
      provider: 'pexels',
      title: `${q} clip #${v.id}`,
      query: q,
      sourceUrl: best.link,
      previewUrl: v.image,
      width: best.width || v.width,
      height: best.height || v.height,
      attribution: v.user?.name ? `${v.user.name} (Pexels)` : 'Pexels Video',
      license: 'Pexels Free License',
    });
    if (items.length >= limit) break;
  }
  return items;
}

/**
 * 5. Optional Pixabay Free API (Photos + Short Videos when PIXABAY_API_KEY is set)
 */
export async function searchPixabayMedia(
  query: string,
  kind: 'image' | 'video',
  limit = 6,
): Promise<OpenMediaAsset[]> {
  const apiKey = process.env.PIXABAY_API_KEY?.trim();
  const q = cleanQuery(query);
  if (!apiKey || !q) return [];

  if (kind === 'image') {
    const url = `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(q)}&per_page=${Math.min(12, limit)}&safesearch=true&image_type=photo`;
    const data = await fetchJsonWithTimeout<{
      hits?: Array<{
        id: number;
        tags?: string;
        user?: string;
        webformatURL?: string;
        largeImageURL?: string;
        imageWidth?: number;
        imageHeight?: number;
      }>;
    }>(url);
    return (data?.hits ?? []).slice(0, limit).map((h) => ({
      id: stableId('pbimg', String(h.id)),
      kind: 'image' as const,
      provider: 'pixabay' as const,
      title: (h.tags || q).slice(0, 100),
      query: q,
      sourceUrl: h.largeImageURL || h.webformatURL || '',
      previewUrl: h.webformatURL || h.largeImageURL || '',
      width: h.imageWidth,
      height: h.imageHeight,
      attribution: h.user ? `${h.user} (Pixabay)` : 'Pixabay',
      license: 'Pixabay Content License',
    })).filter((x) => Boolean(x.sourceUrl));
  }

  const url = `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(q)}&per_page=${Math.min(10, limit)}&safesearch=true`;
  const data = await fetchJsonWithTimeout<{
    hits?: Array<{
      id: number;
      tags?: string;
      user?: string;
      videos?: {
        medium?: { url?: string; width?: number; height?: number; thumbnail?: string };
        small?: { url?: string; width?: number; height?: number; thumbnail?: string };
      };
    }>;
  }>(url);

  const items: OpenMediaAsset[] = [];
  for (const h of data?.hits ?? []) {
    const v = h.videos?.medium?.url ? h.videos.medium : h.videos?.small;
    if (!v?.url) continue;
    items.push({
      id: stableId('pbvid', String(h.id)),
      kind: 'video',
      provider: 'pixabay',
      title: (h.tags || q).slice(0, 100),
      query: q,
      sourceUrl: v.url,
      previewUrl: v.thumbnail,
      width: v.width,
      height: v.height,
      attribution: h.user ? `${h.user} (Pixabay)` : 'Pixabay Video',
      license: 'Pixabay Content License',
    });
    if (items.length >= limit) break;
  }
  return items;
}

/**
 * 6. GitHub unDraw SVG Illustration Collection (balazser/undraw-svg-collection — 1,000+ free editorial SVGs!)
 */
async function loadUndrawSlugIndex(outputRoot?: string): Promise<string[]> {
  const indexPath = path.join(mediaCacheRoot(outputRoot), 'undraw_index.json');
  if (existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(readFileSync(indexPath, 'utf8')) as { slugs?: string[] };
      if (Array.isArray(parsed.slugs) && parsed.slugs.length > 50) {
        return parsed.slugs;
      }
    } catch {
      // ignore corrupted cache
    }
  }

  const data = await fetchJsonWithTimeout<Array<{ name?: string }>>(
    'https://api.github.com/repos/balazser/undraw-svg-collection/contents/svgs',
    undefined,
    9000,
  );
  if (Array.isArray(data) && data.length > 50) {
    const slugs = data
      .map((f) => (f.name || '').replace(/\.svg$/i, '').trim())
      .filter(Boolean);
    try {
      writeFileSync(indexPath, JSON.stringify({ updatedAt: new Date().toISOString(), slugs }), 'utf8');
    } catch {
      // ignore write error
    }
    return slugs;
  }
  return CURATED_UNDRAW_SLUGS;
}

export async function searchGitHubUndraw(
  query: string,
  limit = 6,
  outputRoot?: string,
): Promise<OpenMediaAsset[]> {
  const slugs = await loadUndrawSlugIndex(outputRoot);
  const tokens = cleanQuery(query)
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  const scored = slugs
    .map((slug) => {
      const parts = slug.toLowerCase().split(/[-_]+/);
      let score = 0;
      for (const tok of tokens) {
        if (slug === tok) score += 12;
        else if (parts.includes(tok)) score += 7;
        else if (parts.some((p) => p.startsWith(tok) || tok.startsWith(p))) score += 4;
        else if (slug.includes(tok)) score += 2;
      }
      return { slug, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  const picked =
    scored.length > 0
      ? scored.map((s) => s.slug)
      : CURATED_UNDRAW_SLUGS.slice(0, Math.min(limit, 6));

  return picked.map((slug) => {
    const rawUrl = `https://raw.githubusercontent.com/balazser/undraw-svg-collection/main/svgs/${encodeURIComponent(slug)}.svg`;
    return {
      id: stableId('undraw', slug),
      kind: 'undraw' as const,
      provider: 'github-undraw' as const,
      title: slug.replace(/[-_]+/g, ' '),
      query: cleanQuery(query),
      sourceUrl: rawUrl,
      previewUrl: rawUrl,
      attribution: 'unDraw (GitHub open SVG)',
      license: 'Open Source / Free Commercial',
    };
  });
}

/**
 * Recolors a GitHub unDraw SVG's signature purple (#6c63ff) to match the video's Brand Kit / accent palette.
 */
export function recolorUndrawSvg(svg: string, accentHex: string, isDark = false): string {
  let out = svg
    .replace(/#6c63ff/gi, accentHex)
    .replace(/#575a89/gi, isDark ? '#94a3b8' : '#475569');
  if (isDark) {
    out = out
      .replace(/#2f2e41/gi, '#e2e8f0')
      .replace(/#3f3d56/gi, '#cbd5e1')
      .replace(/#e6e6e6/gi, '#334155')
      .replace(/#f2f2f2/gi, '#1e293b');
  }
  return out;
}

/**
 * Unified Open Media Search across all free open-source providers (and optional Pexels/Pixabay keys).
 */
export async function searchOpenMedia(options: OpenMediaSearchOptions): Promise<OpenMediaAsset[]> {
  const kind = options.kind ?? 'all';
  const limit = Math.min(18, Math.max(2, options.limit ?? 8));
  const q = cleanQuery(options.query);
  if (!q) return [];

  const tasks: Array<Promise<OpenMediaAsset[]>> = [];

  if (kind === 'image' || kind === 'all') {
    const per = kind === 'all' ? Math.ceil(limit / 2) : limit;
    tasks.push(searchPexelsMedia(q, 'image', per));
    tasks.push(searchPixabayMedia(q, 'image', per));
    tasks.push(searchOpenverseImages(q, per));
    tasks.push(searchWikimediaImages(q, per));
  }
  if (kind === 'video' || kind === 'all') {
    const per = kind === 'all' ? Math.ceil(limit / 2) : limit;
    tasks.push(searchPexelsMedia(q, 'video', per));
    tasks.push(searchPixabayMedia(q, 'video', per));
    tasks.push(searchWikimediaVideos(q, per));
  }
  if (kind === 'undraw' || kind === 'all') {
    const per = kind === 'all' ? Math.ceil(limit / 2) : limit;
    tasks.push(searchGitHubUndraw(q, per, options.outputRoot));
  }

  const settled = await Promise.all(tasks);
  const merged: OpenMediaAsset[] = [];
  const seen = new Set<string>();
  for (const list of settled) {
    for (const item of list) {
      if (seen.has(item.id) || seen.has(item.sourceUrl)) continue;
      seen.add(item.id);
      seen.add(item.sourceUrl);
      merged.push(item);
    }
  }
  return merged.slice(0, limit);
}

/**
 * Downloads and caches an open-source photo, unDraw SVG, or short stock video locally under
 * output/_media_cache/. For short videos, also uses ffmpeg to produce a clean 6s silent loop MP4
 * and 12fps deterministic JPEG frame sequence for rock-solid frame-by-frame Playwright rendering!
 */
export async function cacheOpenMediaAsset(
  asset: OpenMediaAsset,
  outputRoot = path.join(process.cwd(), 'output'),
): Promise<OpenMediaAsset | null> {
  const root = mediaCacheRoot(outputRoot);

  if (asset.kind === 'undraw') {
    const dir = path.join(root, 'undraw');
    mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `${asset.id}.svg`);
    if (!existsSync(filePath)) {
      const ok = await downloadBinary(asset.sourceUrl, filePath, 15000);
      if (!ok) return null;
      const content = readFileSync(filePath, 'utf8');
      if (!content.includes('<svg')) return null;
    }
    return { ...asset, localPath: filePath };
  }

  if (asset.kind === 'image') {
    const dir = path.join(root, 'images');
    mkdirSync(dir, { recursive: true });
    const extMatch = /\.(png|webp|jpg|jpeg|svg)(?:\?|$)/i.exec(asset.sourceUrl);
    const ext = (extMatch?.[1] || 'jpg').toLowerCase().replace('jpeg', 'jpg');
    const filePath = path.join(dir, `${asset.id}.${ext}`);
    if (!existsSync(filePath)) {
      let ok = await downloadBinary(asset.sourceUrl, filePath, 18000);
      if (!ok && asset.previewUrl && asset.previewUrl !== asset.sourceUrl) {
        ok = await downloadBinary(asset.previewUrl, filePath, 15000);
      }
      if (!ok) return null;
    }
    return { ...asset, localPath: filePath };
  }

  // Short Video B-roll: download raw clip -> normalize to clean 6s silent MP4 + 12fps JPEG frames
  const vidDir = path.join(root, 'videos', asset.id);
  const clipMp4 = path.join(vidDir, 'clip.mp4');
  const framesDir = path.join(vidDir, 'frames');
  const fps = 12;

  if (existsSync(clipMp4) && existsSync(framesDir)) {
    const existingFrames = readdirSync(framesDir).filter((f) => f.endsWith('.jpg'));
    if (existingFrames.length >= 6) {
      return {
        ...asset,
        localPath: clipMp4,
        framesDir,
        frameCount: existingFrames.length,
        fps,
      };
    }
  }

  mkdirSync(vidDir, { recursive: true });
  const rawPath = path.join(vidDir, 'raw_source.bin');
  const ok = await downloadBinary(asset.sourceUrl, rawPath, 35000);
  if (!ok) return null;

  try {
    const { ffmpeg } = resolveMediaBinaries();
    // 1. Create clean silent loopable MP4 (max 6s, max 960px wide, yuv420p) for Studio UI preview
    await execFileAsync(
      ffmpeg,
      [
        '-y',
        '-i', rawPath,
        '-t', '6',
        '-an',
        '-vf', 'scale=min(960\\,iw):-2',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '24',
        '-pix_fmt', 'yuv420p',
        clipMp4,
      ],
      { timeout: 35000 },
    );

    // 2. Extract lightweight 12fps JPEG frames for 100% deterministic zero-flicker Playwright rendering
    mkdirSync(framesDir, { recursive: true });
    await execFileAsync(
      ffmpeg,
      [
        '-y',
        '-i', clipMp4,
        '-vf', `fps=${fps},scale=min(840\\,iw):-2`,
        '-q:v', '4',
        path.join(framesDir, 'f_%04d.jpg'),
      ],
      { timeout: 25000 },
    );

    const extracted = readdirSync(framesDir).filter((f) => f.endsWith('.jpg')).sort();
    if (extracted.length < 2) return null;

    return {
      ...asset,
      localPath: clipMp4,
      framesDir,
      frameCount: extracted.length,
      fps,
    };
  } catch (err) {
    console.warn(`[open-media] Video transcode skipped for ${asset.id}:`, (err as Error).message);
    return null;
  }
}

/**
 * Convenience resolver used by the Visual Director to fetch + cache the best matching
 * free open-source image, short video, or GitHub unDraw SVG for a beat.
 */
export async function resolveOpenMediaForBeat(
  kind: 'image' | 'video' | 'undraw',
  query: string,
  outputRoot = path.join(process.cwd(), 'output'),
): Promise<OpenMediaAsset | null> {
  const candidates = await searchOpenMedia({ query, kind, limit: 5, outputRoot });
  for (const item of candidates) {
    const cached = await cacheOpenMediaAsset(item, outputRoot);
    if (cached) return cached;
  }
  return null;
}

/**
 * Reads a locally cached image/SVG file into a browser-ready data: URI.
 */
export function readCachedMediaDataUrl(localPath: string): { dataUrl: string; mimeType: string } | null {
  if (!localPath || !existsSync(localPath)) return null;
  const ext = path.extname(localPath).toLowerCase();
  const mimeType =
    ext === '.png'
      ? 'image/png'
      : ext === '.webp'
        ? 'image/webp'
        : ext === '.svg'
          ? 'image/svg+xml'
          : 'image/jpeg';
  const buf = readFileSync(localPath);
  if (buf.length < 100) return null;
  return {
    mimeType,
    dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
  };
}

/**
 * Loads all extracted JPEG frames of a cached short video as lightweight data URIs
 * (capped cleanly so Playwright renders deterministic B-roll loops at <1ms per frame).
 */
export function loadCachedVideoFrameDataUrls(framesDir: string, maxFrames = 72): string[] {
  if (!framesDir || !existsSync(framesDir)) return [];
  const files = readdirSync(framesDir)
    .filter((f) => f.endsWith('.jpg'))
    .sort()
    .slice(0, maxFrames);
  const urls: string[] = [];
  for (const f of files) {
    const buf = readFileSync(path.join(framesDir, f));
    urls.push(`data:image/jpeg;base64,${buf.toString('base64')}`);
  }
  return urls;
}

export function getOpenMediaStatus(): {
  freeProviders: string[];
  optionalKeys: { pexels: boolean; pixabay: boolean };
} {
  return {
    freeProviders: [
      'Openverse CC Photos (No Key)',
      'Wikimedia Commons Photos & Short Videos (No Key)',
      'GitHub unDraw 1,000+ SVG Illustrations (No Key)',
      'Apache ECharts & Rough.js Interactive Graphs (Local)',
    ],
    optionalKeys: {
      pexels: Boolean(process.env.PEXELS_API_KEY?.trim()),
      pixabay: Boolean(process.env.PIXABAY_API_KEY?.trim()),
    },
  };
}
