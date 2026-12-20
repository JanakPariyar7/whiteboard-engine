import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseBatchSpreadsheet } from './batch_excel.js';
import {
  getChannelsRoot,
  loadChannelHistory,
  type ApiFeedSource,
  type ChannelConfig,
} from './channels_store.js';

export interface IngestedTopicCandidate {
  dedupeKey: string;
  sourceKind: 'api' | 'rss' | 'queue';
  sourceName: string;
  sourceUrl?: string;
  title: string;
  summary: string;
  /** 'topic' | 'script' | 'youtube' */
  inputMode: 'topic' | 'script' | 'youtube';
  topicPrompt: string;
  userScript?: string;
  youtubeUrl?: string;
  publishedAt?: string;
}

function makeDedupeKey(url?: string, title?: string): string {
  const normUrl = (url || '').trim().toLowerCase().replace(/#.*$/, '').replace(/\/+$/, '');
  if (normUrl && /^https?:\/\//.test(normUrl)) {
    return `url:${createHash('sha1').update(normUrl).digest('hex').slice(0, 14)}`;
  }
  const normTitle = (title || '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ');
  return `title:${createHash('sha1').update(normTitle).digest('hex').slice(0, 14)}`;
}

function getByDotPath(obj: unknown, dotPath: string): unknown {
  if (!dotPath.trim()) return obj;
  let cur: unknown = obj;
  for (const part of dotPath.split('.')) {
    if (cur && typeof cur === 'object' && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function pickStringField(
  item: Record<string, unknown>,
  preferred: string,
  fallbacks: readonly string[],
): string {
  for (const key of [preferred, ...fallbacks]) {
    if (!key) continue;
    const val = getByDotPath(item, key);
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function isYouTubeUrl(url: string): boolean {
  return /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)/i.test(url);
}

/**
 * Fetches topic/news candidates from a custom GET/POST JSON API endpoint
 * (designed for Hugging Face Space News GET APIs, custom REST APIs, Reddit JSON, etc.).
 */
export async function fetchApiEndpointCandidates(
  source: ApiFeedSource,
  limit = 10,
): Promise<IngestedTopicCandidate[]> {
  if (!source.enabled || !source.url || source.url.includes('YOUR-SPACE-NAME')) {
    return [];
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'whiteboard-engine-feed-ingestor/1.0',
  };
  if (source.authHeaderEnv?.trim()) {
    const tok = process.env[source.authHeaderEnv.trim()]?.trim();
    if (tok) {
      headers.Authorization = tok.startsWith('Bearer ') ? tok : `Bearer ${tok}`;
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(source.url, {
      method: source.method || 'GET',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const payload = (await res.json()) as unknown;

    // Extract list of items flexibly (explicit path -> common wrapper keys -> root array -> single object)
    let rawItems: unknown = source.itemsPath?.trim()
      ? getByDotPath(payload, source.itemsPath.trim())
      : payload;

    if (!Array.isArray(rawItems) && rawItems && typeof rawItems === 'object') {
      const obj = rawItems as Record<string, unknown>;
      for (const k of ['articles', 'news', 'items', 'data', 'results', 'posts', 'entries', 'stories']) {
        const candidate = obj[k];
        if (Array.isArray(candidate)) {
          rawItems = candidate;
          break;
        }
        if (candidate && typeof candidate === 'object' && Array.isArray((candidate as Record<string, unknown>).children)) {
          // Reddit JSON shape: data.children[].data
          rawItems = ((candidate as Record<string, unknown>).children as Array<Record<string, unknown>>).map(
            (c) => c.data ?? c,
          );
          break;
        }
      }
      if (!Array.isArray(rawItems)) {
        rawItems = [rawItems];
      }
    }

    if (!Array.isArray(rawItems)) return [];

    const out: IngestedTopicCandidate[] = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const rec = raw as Record<string, unknown>;
      const title = stripHtmlTags(
        pickStringField(rec, source.titleField, ['title', 'headline', 'name', 'topic']),
      );
      const summary = stripHtmlTags(
        pickStringField(rec, source.summaryField, ['summary', 'description', 'excerpt', 'snippet', 'abstract']),
      );
      const body = stripHtmlTags(
        pickStringField(rec, source.bodyField, ['content', 'body', 'text', 'script', 'article']),
      );
      const link = pickStringField(rec, source.urlField, ['url', 'link', 'href', 'source_url', 'youtube_url']);
      const publishedAt = pickStringField(rec, 'publishedAt', ['published_at', 'pubDate', 'date', 'created_at']);

      if (!title && !summary && !body && !link) continue;

      const ytDetected = source.ingestAs === 'youtube' || (link && isYouTubeUrl(link));
      const inputMode: IngestedTopicCandidate['inputMode'] = ytDetected
        ? 'youtube'
        : source.ingestAs === 'script' && (body || summary)
          ? 'script'
          : 'topic';

      const prefix = source.promptPrefix?.trim() ? `${source.promptPrefix.trim()}\n` : '';
      const contextSnippet = [summary, body && body !== summary ? body.slice(0, 700) : '']
        .filter(Boolean)
        .join('\n');
      const topicPrompt = `${prefix}${title}${contextSnippet ? `\n\nSource Context:\n${contextSnippet}` : ''}`.trim();

      out.push({
        dedupeKey: makeDedupeKey(link, title || topicPrompt.slice(0, 80)),
        sourceKind: 'api',
        sourceName: source.name,
        sourceUrl: link || undefined,
        title: title || summary.slice(0, 80) || 'News Update',
        summary: (summary || body).slice(0, 320),
        inputMode,
        topicPrompt,
        userScript: inputMode === 'script' ? body || summary : undefined,
        youtubeUrl: inputMode === 'youtube' ? link : undefined,
        publishedAt: publishedAt || undefined,
      });
      if (out.length >= limit) break;
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = re.exec(block);
  return m ? stripHtmlTags(m[1]) : '';
}

function extractAtomHref(block: string): string {
  const m = /<link\b[^>]*href=["']([^"']+)["'][^>]*>/i.exec(block);
  return m ? m[1].trim() : '';
}

/**
 * Fetches candidates from any RSS 2.0, Atom, or YouTube Channel XML feed (zero extra deps).
 */
export async function fetchRssFeedCandidates(
  feedUrl: string,
  limit = 10,
): Promise<IngestedTopicCandidate[]> {
  if (!feedUrl?.trim()) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(feedUrl, {
      headers: {
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
        'User-Agent': 'whiteboard-engine-rss-ingestor/1.0',
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const isAtom = /<entry\b/i.test(xml);
    const matches = xml.match(isAtom ? /<entry\b[\s\S]*?<\/entry>/gi : /<item\b[\s\S]*?<\/item>/gi) ?? [];

    const hostName = (() => {
      try {
        return new URL(feedUrl).hostname.replace(/^www\./, '');
      } catch {
        return 'RSS Feed';
      }
    })();

    const out: IngestedTopicCandidate[] = [];
    for (const block of matches) {
      const title = extractXmlTag(block, 'title');
      const ytId = extractXmlTag(block, 'yt:videoId');
      const link =
        (ytId ? `https://www.youtube.com/watch?v=${ytId}` : '') ||
        extractXmlTag(block, 'link') ||
        extractAtomHref(block);
      const desc =
        extractXmlTag(block, 'media:description') ||
        extractXmlTag(block, 'description') ||
        extractXmlTag(block, 'summary') ||
        extractXmlTag(block, 'content');
      const pub = extractXmlTag(block, 'pubDate') || extractXmlTag(block, 'published') || extractXmlTag(block, 'updated');

      if (!title && !link) continue;
      const isYt = Boolean(ytId) || (link && isYouTubeUrl(link));
      out.push({
        dedupeKey: makeDedupeKey(link, title),
        sourceKind: 'rss',
        sourceName: hostName,
        sourceUrl: link || undefined,
        title: title || link,
        summary: desc.slice(0, 320),
        inputMode: isYt ? 'youtube' : 'topic',
        topicPrompt: `${title}${desc ? `\n\nContext: ${desc.slice(0, 480)}` : ''}`.trim(),
        youtubeUrl: isYt ? link : undefined,
        publishedAt: pub || undefined,
      });
      if (out.length >= limit) break;
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reads planned rows from a channel's local queue.csv / queue.xlsx (supports Topic, Script, and YouTube rows!).
 */
export function fetchQueueCandidates(
  channel: ChannelConfig,
  workspaceRoot = process.cwd(),
): IngestedTopicCandidate[] {
  const rel = channel.sources.queueFile?.trim();
  if (!rel) return [];
  const queuePath = path.join(getChannelsRoot(workspaceRoot), channel.id, rel);
  if (!existsSync(queuePath)) return [];

  try {
    const buf = readFileSync(queuePath);
    const parsed = parseBatchSpreadsheet(buf, path.basename(queuePath));
    return parsed.rows
      .filter((r) => !r.error)
      .map((r) => {
        const inputMode: IngestedTopicCandidate['inputMode'] =
          r.sourceMode === 'youtube' ? 'youtube' : r.sourceMode === 'script' ? 'script' : 'topic';
        const title = r.displayTitle || r.topic || r.youtubeUrl || `Queue Row ${r.rowNumber}`;
        return {
          dedupeKey: makeDedupeKey(r.youtubeUrl, r.userScript?.slice(0, 120) || title),
          sourceKind: 'queue' as const,
          sourceName: path.basename(queuePath),
          sourceUrl: r.youtubeUrl,
          title,
          summary: (r.userScript || r.topic || r.youtubeFocus || '').slice(0, 240),
          inputMode,
          topicPrompt: r.topic || title,
          userScript: r.userScript,
          youtubeUrl: r.youtubeUrl,
        };
      });
  } catch (err) {
    console.warn(`[feed-ingestor] Could not parse queue file for ${channel.id}:`, (err as Error).message);
    return [];
  }
}

/**
 * Fetches ALL fresh (unseen) candidates for a channel across its Queue, Hugging Face/REST APIs, and RSS feeds.
 */
export async function fetchChannelCandidates(
  channel: ChannelConfig,
  options?: { workspaceRoot?: string; includeSeen?: boolean; limitPerSource?: number },
): Promise<{ candidates: IngestedTopicCandidate[]; errors: string[] }> {
  const workspaceRoot = options?.workspaceRoot ?? process.cwd();
  const limit = options?.limitPerSource ?? 8;
  const history = loadChannelHistory(channel.id, workspaceRoot);
  const seen = new Set(history.seenKeys);
  const errors: string[] = [];
  const all: IngestedTopicCandidate[] = [];

  // 1. Curated local queue.csv / .xlsx first (highest editorial priority)
  all.push(...fetchQueueCandidates(channel, workspaceRoot));

  // 2. Configured GET/POST JSON APIs (e.g., Hugging Face News API)
  for (const apiSrc of channel.sources.apiEndpoints ?? []) {
    if (!apiSrc.enabled) continue;
    try {
      const items = await fetchApiEndpointCandidates(apiSrc, limit);
      all.push(...items);
    } catch (err) {
      errors.push(`API "${apiSrc.name}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 3. Configured RSS / Atom / YouTube Channel XML feeds
  for (const feedUrl of channel.sources.rssFeeds ?? []) {
    try {
      const items = await fetchRssFeedCandidates(feedUrl, limit);
      all.push(...items);
    } catch (err) {
      errors.push(`RSS "${feedUrl}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Deduplicate within batch and against history.json
  const batchSeen = new Set<string>();
  const filtered: IngestedTopicCandidate[] = [];
  for (const c of all) {
    if (batchSeen.has(c.dedupeKey)) continue;
    if (!options?.includeSeen && seen.has(c.dedupeKey)) continue;
    batchSeen.add(c.dedupeKey);
    filtered.push(c);
  }

  return { candidates: filtered, errors };
}
