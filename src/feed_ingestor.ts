import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseBatchSpreadsheet } from './batch_excel.js';
import { syncPlayStoreAppLive } from './app_ingestor.js';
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
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/g, '&')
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
  seenKeys?: ReadonlySet<string>,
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

    const allowedCats = new Set((source.categories ?? []).map((c) => c.trim().toLowerCase()).filter(Boolean));
    const allowedLangs = new Set((source.languages ?? []).map((l) => l.trim().toLowerCase()).filter(Boolean));
    const digestCount = Math.max(1, Math.min(6, source.digestCount ?? 1));

    const out: IngestedTopicCandidate[] = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const rec = raw as Record<string, unknown>;

      // Optional category & language filtering (e.g. HF Nepali News Dataset: category=sports/business, language=np/en)
      const itemCategory = pickStringField(rec, source.categoryField || 'category', ['category', 'section', 'cat']);
      if (allowedCats.size > 0 && !allowedCats.has(itemCategory.toLowerCase())) {
        continue;
      }
      const itemLang = pickStringField(rec, source.languageField || 'language', ['language', 'lang']);
      if (allowedLangs.size > 0 && !allowedLangs.has(itemLang.toLowerCase())) {
        continue;
      }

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
      const itemSource = pickStringField(rec, 'source', ['source', 'publisher', 'site']);

      if (!title && !summary && !body && !link) continue;

      const ytDetected = source.ingestAs === 'youtube' || (link && isYouTubeUrl(link));
      const inputMode: IngestedTopicCandidate['inputMode'] = ytDetected
        ? 'youtube'
        : source.ingestAs === 'script' && (body || summary)
          ? 'script'
          : 'topic';

      const prefix = source.promptPrefix?.trim() ? `${source.promptPrefix.trim()}\n` : '';
      const metaTag = [itemCategory ? `Category: ${itemCategory}` : '', itemSource ? `Source: ${itemSource}` : '']
        .filter(Boolean)
        .join(' | ');
      const contextSnippet = [summary, body && body !== summary ? body.slice(0, 700) : '']
        .filter(Boolean)
        .join('\n');
      const topicPrompt = `${prefix}${metaTag ? `[${metaTag}]\n` : ''}${title}${contextSnippet ? `\n\nSource Context:\n${contextSnippet}` : ''}`.trim();

      out.push({
        dedupeKey: makeDedupeKey(link, title || topicPrompt.slice(0, 80)),
        sourceKind: 'api',
        sourceName: itemCategory ? `${source.name} (${itemCategory})` : source.name,
        sourceUrl: link || undefined,
        title: title || summary.slice(0, 80) || 'News Update',
        summary: (summary || body).slice(0, 320),
        inputMode,
        topicPrompt,
        userScript: inputMode === 'script' ? body || summary : undefined,
        youtubeUrl: inputMode === 'youtube' ? link : undefined,
        publishedAt: publishedAt || undefined,
      });
      if (out.length >= Math.max(limit, digestCount * 3)) break;
    }

    // Optional Roundup / Highlights Digest Mode (e.g. Top 3 Sports or Business Highlights in ONE video!)
    if (digestCount > 1 && out.length > 0) {
      const freshItems = seenKeys ? out.filter((i) => !seenKeys.has(i.dedupeKey)) : out;
      const picked = (freshItems.length >= 2 ? freshItems : out).slice(0, digestCount);
      const catLabel =
        source.categories && source.categories.length > 0
          ? source.categories.join(' & ').toUpperCase()
          : 'TOP';
      const todayIso = new Date().toISOString().slice(0, 10);
      const digestTitle = `${source.name}: Top ${picked.length} ${catLabel} Highlights (${todayIso})`;
      const prefix = source.promptPrefix?.trim()
        ? `${source.promptPrefix.trim()}\n\n`
        : `Create a fast-paced 60-second news highlights roundup covering these ${picked.length} verified top stories cleanly (give each story 2-3 punchy beats with clear facts and zero fabrication):\n\n`;
      const numberedStories = picked
        .map(
          (item, idx) =>
            `Story ${idx + 1}: ${item.title}\nDetails: ${item.summary}`,
        )
        .join('\n\n');
      const digestKey = makeDedupeKey(
        undefined,
        `digest:${source.id}:${todayIso}:${picked.map((p) => p.dedupeKey).join(',')}`,
      );
      return [
        {
          dedupeKey: digestKey,
          sourceKind: 'api',
          sourceName: `${source.name} (${catLabel} Digest)`,
          sourceUrl: picked[0].sourceUrl,
          title: digestTitle,
          summary: picked.map((p, i) => `${i + 1}. ${p.title}`).join(' • ').slice(0, 320),
          inputMode: 'topic',
          topicPrompt: `${prefix}${numberedStories}`,
          publishedAt: todayIso,
        },
      ];
    }

    return out.slice(0, limit);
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
        const rawTitle = r.displayTitle || r.topic || r.youtubeUrl || `Queue Row ${r.rowNumber}`;
        const title = rawTitle.split(' — ')[0].trim().slice(0, 96);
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
    const msg = (err as Error).message || '';
    if (!/contains no data rows/i.test(msg)) {
      console.warn(`[feed-ingestor] Could not parse queue file for ${channel.id}:`, msg);
    }
    return [];
  }
}

const CURATED_LEETCODE_SLUGS = [
  'two-sum',
  'best-time-to-buy-and-sell-stock',
  'valid-parentheses',
  'maximum-subarray',
  'climbing-stairs',
  'valid-anagram',
  'contains-duplicate',
  'product-of-array-except-self',
  'container-with-most-water',
  'longest-substring-without-repeating-characters',
  'merge-intervals',
  'group-anagrams',
  'top-k-frequent-elements',
  'binary-search',
  'reverse-linked-list',
  'linked-list-cycle',
  'merge-two-sorted-lists',
  'invert-binary-tree',
  'number-of-islands',
  'coin-change',
  'house-robber',
  'lru-cache',
  'trapping-rain-water',
  '3sum',
  'longest-consecutive-sequence',
  'min-stack',
  'daily-temperatures',
  'koko-eating-bananas',
  'search-in-rotated-sorted-array',
  'course-schedule',
  'validate-binary-search-tree',
  'kth-smallest-element-in-a-bst',
  'word-break',
  'longest-increasing-subsequence',
  'unique-paths',
  'jump-game',
  'rotting-oranges',
  'pacific-atlantic-water-flow',
  'edit-distance',
  'median-of-two-sorted-arrays',
] as const;

interface NepalIpoRow {
  ipoId?: number;
  companyName?: string;
  stockSymbol?: string;
  shareRegistrar?: string;
  sectorName?: string;
  shareType?: string;
  pricePerUnit?: string;
  rating?: string;
  units?: string;
  minUnits?: string;
  maxUnits?: string;
  totalAmount?: string;
  openingDateAD?: string;
  openingDateBS?: string;
  closingDateAD?: string;
  closingDateBS?: string;
  closingDateClosingTime?: string;
  extendedDateBS?: string;
  status?: string;
}

/**
 * Fetches live structured Nepal NEPSE/SEBON IPOs (Open / Nearing) from NepaliPaisa's public JSON API.
 * Includes verified B.S. & A.D. dates, kitta/units, price per unit, credit rating, and issue manager.
 */
export async function fetchNepalIpoCandidates(
  cfg: NonNullable<ChannelConfig['sources']['nepalIpo']>,
  limit = 6,
): Promise<IngestedTopicCandidate[]> {
  if (!cfg.enabled) return [];
  const url = 'https://www.nepalipaisa.com/api/GetIpos?stockSymbol=&pageNo=1&itemsPerPage=15&pagePerDisplay=5';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/125.0 Safari/537.36',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { result?: { data?: NepalIpoRow[] } };
    const rows = data.result?.data ?? [];
    const allowedStatuses = new Set((cfg.statuses ?? ['Open', 'Nearing']).map((s) => s.toLowerCase()));

    const out: IngestedTopicCandidate[] = [];
    for (const row of rows) {
      const status = String(row.status || '').trim();
      if (allowedStatuses.size > 0 && !allowedStatuses.has(status.toLowerCase())) continue;
      if (!cfg.includeMutualFunds && /mutual\s*fund|debenture/i.test(`${row.sectorName || ''} ${row.companyName || ''}`)) {
        continue;
      }
      const name = String(row.companyName || '').trim();
      if (!name) continue;

      const symbol = String(row.stockSymbol || '').trim();
      const statusNe =
        status.toLowerCase() === 'open'
          ? 'अहिले खुला छ (Open Now)'
          : status.toLowerCase() === 'nearing'
            ? 'छिट्टै खुल्दैछ (Opening Soon)'
            : status;

      const facts = [
        `Company: ${name}${symbol ? ` (${symbol})` : ''}`,
        `Status: ${status} — ${statusNe}`,
        row.sectorName ? `Sector: ${row.sectorName}` : '',
        row.shareType ? `Share Type: ${row.shareType}` : '',
        row.pricePerUnit ? `Price Per Unit: Rs. ${row.pricePerUnit}` : '',
        row.units ? `Total Units (Kitta): ${Number(row.units).toLocaleString('en-US')} kitta` : '',
        row.totalAmount ? `Total Issue Amount: Rs. ${Number(row.totalAmount).toLocaleString('en-US')}` : '',
        row.minUnits || row.maxUnits
          ? `Application Range: Min ${row.minUnits || '10'} kitta to Max ${row.maxUnits || '10000'} kitta`
          : '',
        row.openingDateBS || row.openingDateAD
          ? `Opening Date: ${row.openingDateBS || ''} BS (${row.openingDateAD || ''} AD)`
          : '',
        row.closingDateBS || row.closingDateAD
          ? `Closing Date: ${row.closingDateBS || ''} BS (${row.closingDateAD || ''} AD) ${row.closingDateClosingTime || ''}`.trim()
          : '',
        row.rating ? `Credit Rating: ${row.rating}` : '',
        row.shareRegistrar ? `Issue Manager / Registrar: ${row.shareRegistrar}` : '',
      ].filter(Boolean);

      const title = `${name}${symbol ? ` (${symbol})` : ''} IPO — ${status}`;
      const topicPrompt = [
        `Create an accurate, crisp 60-second Nepali IPO news alert for retail NEPSE investors using ONLY these verified IPO details (do NOT invent any numbers, dates, or guaranteed listing profits):`,
        '',
        ...facts.map((f) => `- ${f}`),
      ].join('\n');

      // Dedupe includes status so "Nearing" and "Open" can each alert investors once!
      const dedupeKey = `nepal-ipo:${row.ipoId ?? makeDedupeKey(undefined, name)}:${status.toLowerCase()}`;
      out.push({
        dedupeKey,
        sourceKind: 'api',
        sourceName: 'NepaliPaisa IPO Live API',
        sourceUrl: 'https://www.nepalipaisa.com/ipo',
        title,
        summary: facts.slice(0, 5).join(' • ').slice(0, 320),
        inputMode: 'topic',
        topicPrompt,
        publishedAt: row.openingDateAD || undefined,
      });
      if (out.length >= limit) break;
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

interface LeetCodeQuestionPayload {
  questionFrontendId?: string;
  title?: string;
  titleSlug?: string;
  difficulty?: string;
  content?: string;
  exampleTestcases?: string;
  hints?: string[];
  topicTags?: Array<{ name?: string }>;
}

async function queryLeetCodeGraphql(query: string, variables?: Record<string, unknown>): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch('https://leetcode.com/graphql', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0',
        Referer: 'https://leetcode.com/problemset/',
      },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`LeetCode GraphQL HTTP ${res.status}`);
    return res.json();
  } finally {
    clearTimeout(timer);
  }
}

function buildLeetCodeCandidate(q: LeetCodeQuestionPayload, sourceLabel: string): IngestedTopicCandidate | null {
  const slug = String(q.titleSlug || '').trim();
  const title = String(q.title || '').trim();
  if (!slug || !title) return null;

  const num = q.questionFrontendId ? `#${q.questionFrontendId}` : '';
  const diff = q.difficulty || 'Medium';
  const tags = (q.topicTags ?? []).map((t) => t.name).filter(Boolean).join(', ');
  const statement = stripHtmlTags(q.content || '').slice(0, 1200);
  const hints = (q.hints ?? []).map((h) => stripHtmlTags(h)).filter(Boolean).slice(0, 2);
  const fullTitle = `LeetCode ${num}: ${title} (${diff})`.replace(/\s+/g, ' ').trim();

  const topicPrompt = [
    `Explain how to solve ${fullTitle} in a super-clear, visual whiteboard algorithm breakdown!`,
    tags ? `Algorithm Pattern / Tags: ${tags}` : '',
    '',
    'Verified Problem Statement:',
    statement || `Solve LeetCode ${num} ${title}.`,
    q.exampleTestcases ? `\nSample Input Cases:\n${String(q.exampleTestcases).slice(0, 240)}` : '',
    hints.length > 0 ? `\nKey Hints:\n- ${hints.join('\n- ')}` : '',
    '',
    'Structure the explanation cleanly: (1) Hook with the problem using a tiny concrete example, (2) Why the naive brute-force approach is too slow, (3) The core visual intuition & data structure trick, (4) Step-by-step dry run on the tiny example, (5) Final optimal Time & Space Big-O complexity.',
  ]
    .filter((line) => line !== '')
    .join('\n');

  return {
    dedupeKey: `leetcode:${slug}`,
    sourceKind: 'api',
    sourceName: sourceLabel,
    sourceUrl: `https://leetcode.com/problems/${slug}/`,
    title: fullTitle,
    summary: `${diff} • ${tags || 'Algorithms'} — ${statement.slice(0, 200)}`.slice(0, 320),
    inputMode: 'topic',
    topicPrompt,
  };
}

/**
 * Fetches today's official LeetCode Daily Coding Challenge via free public GraphQL API,
 * plus curated Blind 75 / Top Interview classics whenever today's daily is already covered!
 */
export async function fetchLeetCodeCandidates(
  cfg: NonNullable<ChannelConfig['sources']['leetcode']>,
  seenKeys: ReadonlySet<string>,
  limit = 4,
): Promise<IngestedTopicCandidate[]> {
  if (!cfg.enabled) return [];
  const allowedDiffs = new Set((cfg.difficulties ?? ['Easy', 'Medium', 'Hard']).map((d) => d.toLowerCase()));
  const out: IngestedTopicCandidate[] = [];

  if (cfg.includeDailyChallenge !== false) {
    const dailyQuery = `
      query questionOfToday {
        activeDailyCodingChallengeQuestion {
          date
          question {
            questionFrontendId
            title
            titleSlug
            difficulty
            content
            exampleTestcases
            hints
            topicTags { name }
          }
        }
      }
    `;
    const dailyData = await queryLeetCodeGraphql(dailyQuery);
    const q = dailyData?.data?.activeDailyCodingChallengeQuestion?.question as LeetCodeQuestionPayload | undefined;
    if (q && (!q.difficulty || allowedDiffs.has(q.difficulty.toLowerCase()))) {
      const cand = buildLeetCodeCandidate(q, 'LeetCode Daily Challenge');
      if (cand) out.push(cand);
    }
  }

  if (cfg.includeCuratedFallback !== false && out.filter((c) => !seenKeys.has(c.dedupeKey)).length < limit) {
    const singleQuery = `
      query questionData($titleSlug: String!) {
        question(titleSlug: $titleSlug) {
          questionFrontendId
          title
          titleSlug
          difficulty
          content
          exampleTestcases
          hints
          topicTags { name }
        }
      }
    `;
    let fetched = 0;
    for (const slug of CURATED_LEETCODE_SLUGS) {
      if (seenKeys.has(`leetcode:${slug}`)) continue;
      if (out.some((c) => c.dedupeKey === `leetcode:${slug}`)) continue;
      try {
        const res = await queryLeetCodeGraphql(singleQuery, { titleSlug: slug });
        const q = res?.data?.question as LeetCodeQuestionPayload | undefined;
        if (!q) continue;
        if (q.difficulty && !allowedDiffs.has(q.difficulty.toLowerCase())) continue;
        const cand = buildLeetCodeCandidate(q, 'LeetCode Top Interview Classics');
        if (cand) {
          out.push(cand);
          fetched += 1;
        }
      } catch {
        // continue to next curated slug
      }
      if (fetched >= Math.max(2, limit - 1)) break;
    }
  }

  return out;
}

function passesKeywordAndAgeFilters(
  c: IngestedTopicCandidate,
  channel: ChannelConfig,
): boolean {
  const include = (channel.sources.includeKeywords ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean);
  const exclude = (channel.sources.excludeKeywords ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean);
  const maxAgeHours = channel.sources.maxAgeHours;

  const haystack = `${c.title} ${c.summary}`.toLowerCase();
  if (include.length > 0 && !include.some((kw) => haystack.includes(kw))) {
    return false;
  }
  if (exclude.length > 0 && exclude.some((kw) => haystack.includes(kw))) {
    return false;
  }
  if (maxAgeHours && c.publishedAt) {
    const ts = Date.parse(c.publishedAt);
    if (Number.isFinite(ts)) {
      const ageHours = (Date.now() - ts) / 3_600_000;
      if (ageHours > maxAgeHours) return false;
    }
  }
  return true;
}

/**
 * Fetches ALL fresh (unseen) candidates for a channel across its Queue, specialized native feeds
 * (Nepal IPO Live API / LeetCode GraphQL), custom REST APIs (Hugging Face News), and RSS feeds.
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

  // 0. Live Google Play Auto-Sync for Dedicated App Channels (new "What's New" updates, new 5-star reviews & fresh rating/screens!)
  if (channel.appMarketing?.enabled && channel.appMarketing.mode === 'dedicated-app' && channel.appMarketing.packageId) {
    try {
      const liveAppItems = await syncPlayStoreAppLive(channel, workspaceRoot);
      all.push(...liveAppItems);
    } catch (err) {
      errors.push(`Play Store Sync: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 1. Curated local queue.csv / .xlsx first (highest editorial priority)
  all.push(...fetchQueueCandidates(channel, workspaceRoot));

  // 2. Specialized native feeds (Nepal IPO Live API / Official LeetCode GraphQL)
  if (channel.sources.nepalIpo?.enabled) {
    try {
      const ipos = await fetchNepalIpoCandidates(channel.sources.nepalIpo, limit);
      all.push(...ipos);
    } catch (err) {
      errors.push(`Nepal IPO API: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (channel.sources.leetcode?.enabled) {
    try {
      const problems = await fetchLeetCodeCandidates(channel.sources.leetcode, seen, limit);
      all.push(...problems);
    } catch (err) {
      errors.push(`LeetCode GraphQL: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 3. Configured GET/POST JSON APIs (e.g., Hugging Face Nepali News Dataset with category & digest support)
  for (const apiSrc of channel.sources.apiEndpoints ?? []) {
    if (!apiSrc.enabled) continue;
    try {
      const items = await fetchApiEndpointCandidates(apiSrc, limit, seen);
      all.push(...items.filter((c) => passesKeywordAndAgeFilters(c, channel)));
    } catch (err) {
      errors.push(`API "${apiSrc.name}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 4. Configured RSS / Atom / YouTube Channel XML feeds
  for (const feedUrl of channel.sources.rssFeeds ?? []) {
    try {
      const items = await fetchRssFeedCandidates(feedUrl, limit);
      all.push(...items.filter((c) => passesKeywordAndAgeFilters(c, channel)));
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
