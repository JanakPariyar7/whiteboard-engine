import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  getChannel,
  getChannelsRoot,
  saveChannel,
  type ChannelConfig,
} from './channels_store.js';
import { callLlmJsonWithFallback } from './llm_client.js';
import type { AppPromoConfig, VideoLanguage } from './types.js';
import { resolveMediaBinaries } from './utils/binaries.js';
import { slugifyTopic } from './utils/slug.js';

const execFileAsync = promisify(execFile);

export interface ScrapedPlayStoreApp {
  packageId: string;
  playStoreUrl: string;
  appName: string;
  developer: string;
  category: string;
  shortDescription: string;
  fullDescription: string;
  ratingValue: string;
  ratingCount: string;
  ratingText: string;
  iconUrl: string;
  screenshotUrls: string[];
  positiveReviews: string[];
  whatsNew: string;
  updatedOn: string;
  scrapedAt: string;
}

export interface ImportedAppProfile extends ScrapedPlayStoreApp {
  channelId: string;
  iconPath?: string;
  screenshotPaths: string[];
  demoVideoPaths: string[];
}

export interface OnboardAppOptions {
  playStoreUrlOrId: string;
  channelId?: string;
  language?: VideoLanguage;
  telegramTopicId?: number;
  videoFormat?: '9:16' | '16:9' | '1:1' | '4:5' | '4:3';
  durationSec?: number;
  postsPerDay?: number;
  utcHours?: number[];
  generateQueueCount?: number;
  workspaceRoot?: string;
}

function decodeHtmlEntities(s: string): string {
  return (s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parsePlayStorePackageId(urlOrId: string): string {
  const raw = (urlOrId || '').trim();
  if (!raw) throw new Error('Provide a Google Play Store URL or package ID (e.g. com.example.app).');
  const idMatch = /[?&]id=([a-zA-Z0-9._-]+)/.exec(raw);
  if (idMatch?.[1]) return idMatch[1];
  if (/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(raw)) {
    return raw;
  }
  throw new Error(`Could not extract Play Store package ID from "${raw}".`);
}

function formatCompactCount(rawCount: string | number | undefined): string {
  const n = Number(rawCount);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M+`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K+`;
  return String(Math.round(n));
}

/**
 * Scrapes public metadata, HD screenshots, icon URL, and positive user reviews
 * directly from a Google Play Store listing (zero API keys or third-party deps).
 */
export async function scrapePlayStoreApp(urlOrId: string): Promise<ScrapedPlayStoreApp> {
  const packageId = parsePlayStorePackageId(urlOrId);
  const playStoreUrl = `https://play.google.com/store/apps/details?id=${encodeURIComponent(packageId)}&hl=en&gl=US`;

  const res = await fetch(playStoreUrl, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    throw new Error(`Google Play fetch failed (${res.status}) for package "${packageId}"`);
  }
  const html = await res.text();

  // 1. Parse JSON-LD SoftwareApplication schema
  let ld: Record<string, any> = {};
  for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(m[1]);
      if (parsed && (parsed['@type'] === 'SoftwareApplication' || parsed.name)) {
        ld = parsed;
        break;
      }
    } catch {
      // ignore malformed ld+json blocks
    }
  }

  const appName = decodeHtmlEntities(String(ld.name || '')) || packageId.split('.').pop() || packageId;
  const developer = decodeHtmlEntities(String(ld.author?.name || ''));
  const category = decodeHtmlEntities(String(ld.applicationCategory || 'APPS')).replace(/_/g, ' ');
  const shortDescription = decodeHtmlEntities(String(ld.description || ''));
  const iconUrl = typeof ld.image === 'string' ? ld.image.replace(/=w\d+.*$/, '') + '=w512' : '';

  const rawRatingVal = Number(ld.aggregateRating?.ratingValue);
  const ratingValue = Number.isFinite(rawRatingVal) && rawRatingVal > 0 ? rawRatingVal.toFixed(1) : '';
  const ratingCount = formatCompactCount(ld.aggregateRating?.ratingCount);
  const ratingText = ratingValue
    ? `★ ${ratingValue}${ratingCount ? ` (${ratingCount})` : ''} • FREE`
    : 'FREE on Google Play';

  // 2. Full description
  const descMatch = /data-g-id="description"[^>]*>([\s\S]*?)<\/div>/i.exec(html);
  const fullDescription = descMatch?.[1]
    ? decodeHtmlEntities(descMatch[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '))
    : shortDescription;

  // 3. Official Play Store screenshots (upgrade to crisp 1080p HD!)
  const rawScreens: string[] = [];
  const screenPatterns = [
    /<img[^>]+alt="Screenshot image"[^>]+src="(https:\/\/play-lh\.googleusercontent\.com\/[^"]+)"/gi,
    /<img[^>]+src="(https:\/\/play-lh\.googleusercontent\.com\/[^"]+)"[^>]+alt="Screenshot/gi,
    /data-screenshot-index="\d+"[^>]*>[\s\S]{0,400}?src="(https:\/\/play-lh\.googleusercontent\.com\/[^"]+)"/gi,
  ];
  for (const pat of screenPatterns) {
    for (const m of html.matchAll(pat)) {
      if (m[1]) rawScreens.push(m[1]);
    }
  }

  const seenBase = new Set<string>();
  const screenshotUrls: string[] = [];
  for (const rawUrl of rawScreens) {
    const base = rawUrl.replace(/=[a-zA-Z0-9_-]+$/, '');
    if (seenBase.has(base)) continue;
    seenBase.add(base);
    screenshotUrls.push(`${base}=w1080`);
    if (screenshotUrls.length >= 8) break;
  }

  // 4. What's New release notes & Updated On date
  const wnMatch = /What(?:&#39;|'|’)?s new[\s\S]{0,600}?itemprop="description"[^>]*>([\s\S]*?)<\/div>/i.exec(html);
  const whatsNew = wnMatch?.[1]
    ? decodeHtmlEntities(wnMatch[1].replace(/<br\s*\/?>/gi, ' • ').replace(/<[^>]+>/g, ' '))
    : '';
  const updMatch = /Updated on[\s\S]{0,200}?<div[^>]*>([^<]+)<\/div>/i.exec(html);
  const updatedOn = updMatch?.[1] ? decodeHtmlEntities(updMatch[1]) : '';

  // 5. Positive 4-5 star user reviews (skip 1-3 star bug reports!)
  const positiveReviews: string[] = [];
  const reviewBlocks = html.split(/class="EGFGHd"/);
  for (const block of reviewBlocks.slice(1, 20)) {
    const starMatch = /aria-label="Rated (\d) stars/i.exec(block);
    const stars = starMatch ? Number.parseInt(starMatch[1], 10) : 0;
    if (stars < 4) continue;
    const textMatch = /class="h3YV2d">([\s\S]*?)<\/div>/i.exec(block);
    if (!textMatch?.[1]) continue;
    const cleaned = decodeHtmlEntities(textMatch[1].replace(/<[^>]+>/g, ' '));
    if (cleaned.length >= 20 && cleaned.length <= 280) {
      positiveReviews.push(cleaned);
    }
    if (positiveReviews.length >= 5) break;
  }

  return {
    packageId,
    playStoreUrl: `https://play.google.com/store/apps/details?id=${encodeURIComponent(packageId)}`,
    appName,
    developer,
    category,
    shortDescription,
    fullDescription,
    ratingValue,
    ratingCount,
    ratingText,
    iconUrl,
    screenshotUrls,
    positiveReviews,
    whatsNew,
    updatedOn,
    scrapedAt: new Date().toISOString(),
  };
}

async function downloadImageAsPng(url: string, outPngPath: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1500) return false;

    const ct = (res.headers.get('content-type') || '').toLowerCase();
    mkdirSync(path.dirname(outPngPath), { recursive: true });
    if (ct.includes('png')) {
      writeFileSync(outPngPath, buf);
      return true;
    }

    // Convert WebP/JPEG to clean PNG via FFmpeg so Chromium/Excalidraw/BrandKit render crisply
    const tmpRaw = `${outPngPath}.tmp`;
    writeFileSync(tmpRaw, buf);
    try {
      const { ffmpeg } = resolveMediaBinaries();
      await execFileAsync(ffmpeg, ['-y', '-i', tmpRaw, outPngPath]);
      return existsSync(outPngPath);
    } finally {
      if (existsSync(tmpRaw)) {
        const { rmSync } = await import('node:fs');
        rmSync(tmpRaw, { force: true });
      }
    }
  } catch {
    return false;
  }
}

/**
 * Extracts deterministic 12fps JPEG frames from a local app screen-recording MP4
 * so the animated smartphone mockup plays real moving app UI!
 */
export async function extractAppDemoVideoFrames(
  videoAbsPath: string,
  cacheRoot = path.resolve(process.cwd(), 'output', '_app_demo_frames'),
  maxSeconds = 8,
  fps = 12,
): Promise<{ framesDir: string; frameCount: number; fps: number } | null> {
  if (!existsSync(videoAbsPath)) return null;
  const hash = createHash('sha1').update(videoAbsPath).digest('hex').slice(0, 12);
  const framesDir = path.join(cacheRoot, `demo_${hash}`);
  if (existsSync(framesDir)) {
    const existing = readdirSync(framesDir).filter((f) => /^frame_\d+\.jpg$/i.test(f));
    if (existing.length >= 6) {
      return { framesDir, frameCount: existing.length, fps };
    }
  }
  mkdirSync(framesDir, { recursive: true });
  try {
    const { ffmpeg } = resolveMediaBinaries();
    await execFileAsync(ffmpeg, [
      '-y',
      '-i',
      videoAbsPath,
      '-t',
      String(maxSeconds),
      '-vf',
      `fps=${fps},scale=540:-2:flags=lanczos`,
      '-q:v',
      '4',
      path.join(framesDir, 'frame_%05d.jpg'),
    ]);
    const files = readdirSync(framesDir).filter((f) => /^frame_\d+\.jpg$/i.test(f));
    if (files.length === 0) return null;
    return { framesDir, frameCount: files.length, fps };
  } catch (err) {
    console.warn(`[app-ingestor] Could not extract frames from demo video ${videoAbsPath}:`, (err as Error).message);
    return null;
  }
}

/**
 * Scans a channel folder for local app screenshots (`screens/*.png|jpg`) and optional
 * phone screen recordings (`demos/*.mp4|mov|webm`).
 */
export function discoverChannelAppMedia(channelDir: string, workspaceRoot = process.cwd()): {
  screenshotPaths: string[];
  demoVideoPaths: string[];
} {
  const rel = (p: string) => path.relative(workspaceRoot, p).replace(/\\/g, '/');
  const screensDir = path.join(channelDir, 'screens');
  const demosDir = path.join(channelDir, 'demos');

  const screenshotPaths = existsSync(screensDir)
    ? readdirSync(screensDir)
        .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
        .sort()
        .map((f) => rel(path.join(screensDir, f)))
    : [];

  const demoVideoPaths = existsSync(demosDir)
    ? readdirSync(demosDir)
        .filter((f) => /\.(mp4|mov|webm)$/i.test(f))
        .sort()
        .map((f) => rel(path.join(demosDir, f)))
    : [];

  return { screenshotPaths, demoVideoPaths };
}

function escapeCsvCell(val: string): string {
  const s = String(val || '').replace(/\r?\n/g, ' ').trim();
  if (/[",]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Generates a 30-video 5-Pillar organic short-form app marketing plan (queue.csv)
 * rotating across: Pain-Point -> Before/After -> Feature Spotlight -> Social Proof -> Niche Value.
 */
export async function generateAppMarketingQueue(
  app: ScrapedPlayStoreApp,
  language: VideoLanguage,
  count = 30,
): Promise<Array<{ pillar: string; title: string; prompt: string }>> {
  const langRule =
    language === 'ne'
      ? 'Write EVERY title and topic angle in natural, engaging Nepali (Devanagari) mixed with familiar English app/tech terms.'
      : 'Write EVERY title and topic angle in crisp, conversational, high-retention English.';

  const systemPrompt = [
    'You are a world-class mobile app organic growth marketer specializing in viral 45-60s TikTok, Reels & YouTube Shorts.',
    'NEVER write boring direct ads ("Download our app today!"). Every video must follow the 80% relatable value/tension + 20% natural app solution rule.',
    'Rotate evenly across 5 proven pillars: pain-point, before-after, feature-spotlight, social-proof, niche-value.',
    langRule,
    'Return ONLY a valid JSON object: {"videos":[{"pillar":"pain-point","title":"...","prompt":"..."}]}',
  ].join('\n');

  const userPrompt = [
    `Generate exactly ${count} unique, non-repetitive short-form video ideas to organically grow this Google Play Store app:`,
    `App Name: ${app.appName}`,
    `Category: ${app.category}`,
    `Rating: ${app.ratingText}`,
    `Short Description: ${app.shortDescription}`,
    `Full Description:\n${app.fullDescription.slice(0, 1800)}`,
    app.positiveReviews.length > 0
      ? `Real 5-Star User Reviews:\n- ${app.positiveReviews.join('\n- ')}`
      : '',
    '',
    'For each item inside "videos":',
    '- "pillar": one of "pain-point" | "before-after" | "feature-spotlight" | "social-proof" | "niche-value"',
    '- "title": catchy 5-9 word scroll-stopping hook title',
    '- "prompt": 2-3 sentence specific creative brief telling the video director the exact hook, relatable example, which real app capability solves it, and the soft Play Store CTA.',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const res = await callLlmJsonWithFallback({
      systemPrompt,
      userPrompt,
      temperature: 0.85,
    });
    const parsed = JSON.parse(res.jsonText) as
      | { videos?: Array<{ pillar?: string; title?: string; prompt?: string }> }
      | Array<{ pillar?: string; title?: string; prompt?: string }>;
    const list = Array.isArray(parsed) ? parsed : parsed?.videos;
    if (Array.isArray(list) && list.length >= 5) {
      return list
        .filter((r) => r && r.title && r.prompt)
        .slice(0, count)
        .map((r) => ({
          pillar: String(r.pillar || 'pain-point'),
          title: String(r.title).trim(),
          prompt: String(r.prompt).trim(),
        }));
    }
  } catch (err) {
    console.warn(`[app-ingestor] LLM queue generation fell back to deterministic plan: ${(err as Error).message}`);
  }

  // Deterministic 15-video 5-pillar fallback (always works offline!)
  const baseTopics =
    language === 'ne'
      ? [
          ['pain-point', `${app.appName}: दैनिक झन्झट १ ट्यापमा समाधान`, `${app.shortDescription || app.appName} ले दैनिक काम कसरी छिटो र सजिलो बनाउँछ भन्ने समस्या-समाधान शैलीमा देखाउनुहोस्।`],
          ['before-after', `पहिले ३ वटा एप चाहिन्थ्यो, अब ${app.appName} मात्र काफी`, `पुरानो झन्झटिलो तरिका र ${app.appName} प्रयोग गर्दाको फरक तुलना गरेर देखाउनुहोस्।`],
          ['feature-spotlight', `${app.appName} को सबैभन्दा उपयोगी फिचर`, `${app.fullDescription.slice(0, 260)} मा आधारित मुख्य फिचरको चरणबद्ध व्याख्या गर्नुहोस्।`],
          ['social-proof', `प्रयोगकर्ताहरूले किन ${app.appName} यति मन पराए?`, `${app.ratingText} मूल्याङ्कन र प्रयोगकर्ताको अनुभवका आधारमा ${app.appName} को विश्वासिलो पक्ष देखाउनुहोस्।`],
          ['niche-value', `समय बचाउने ३ स्मार्ट मोबाइल टिप्स (${app.appName})`, `पहिले २ उपयोगी टिप्स दिनुहोस् र तेस्रो समाधानको रूपमा ${app.appName} को स्क्रिन देखाउनुहोस्।`],
        ]
      : [
          ['pain-point', `Stop Doing This The Slow Way (${app.appName})`, `Open with the everyday frustration solved by ${app.appName} (${app.shortDescription}), explain why manual steps waste time, and reveal ${app.appName} fixing it in one tap.`],
          ['before-after', `Old Messy Workflow vs 1 Tap in ${app.appName}`, `Show a crisp Before vs After comparison between juggling multiple tools vs handling everything smoothly inside ${app.appName}.`],
          ['feature-spotlight', `The Hidden Feature Inside ${app.appName}`, `Spotlight one standout capability from ${app.appName}: ${app.fullDescription.slice(0, 260)}. End with a clean Google Play CTA.`],
          ['social-proof', `Why Users Rate ${app.appName} ${app.ratingValue || 'Top'} Stars`, `Highlight real user value (${app.positiveReviews[0] || app.shortDescription}) and demonstrate the exact workflow inside ${app.appName}.`],
          ['niche-value', `3 Smart Daily Hacks + Free Tool (${app.appName})`, `Teach 2 genuinely useful niche tips first, then reveal ${app.appName} as the effortless free companion app on Google Play.`],
        ];
  return baseTopics.map(([pillar, title, prompt]) => ({ pillar, title, prompt }));
}

/**
 * End-to-end Play Store App Onboarding:
 *   Scrape Play Store -> Download Icon + HD Screenshots -> Generate 30-video 5-pillar queue.csv
 *   -> Create channels/<id>/channel.json ready for autonomous Reels/Shorts/TikTok!
 */
export async function onboardPlayStoreAppChannel(options: OnboardAppOptions): Promise<{
  channel: ChannelConfig;
  profile: ImportedAppProfile;
  queueCount: number;
}> {
  const workspaceRoot = options.workspaceRoot ?? process.cwd();
  console.log(`[app-ingestor] Scraping Google Play listing: ${options.playStoreUrlOrId}...`);
  const scraped = await scrapePlayStoreApp(options.playStoreUrlOrId);

  const channelId = slugifyTopic(options.channelId || `${scraped.appName}-app`).slice(0, 42);
  const channelDir = path.join(getChannelsRoot(workspaceRoot), channelId);
  const screensDir = path.join(channelDir, 'screens');
  const demosDir = path.join(channelDir, 'demos');
  mkdirSync(screensDir, { recursive: true });
  mkdirSync(demosDir, { recursive: true });

  // Download app icon as logo.png
  let iconRelPath: string | undefined;
  if (scraped.iconUrl) {
    const logoAbs = path.join(channelDir, 'logo.png');
    if (await downloadImageAsPng(scraped.iconUrl, logoAbs)) {
      iconRelPath = path.relative(workspaceRoot, logoAbs).replace(/\\/g, '/');
    }
  }

  // Download official Play Store HD screenshots
  const downloadedScreens: string[] = [];
  for (let i = 0; i < scraped.screenshotUrls.length; i += 1) {
    const screenAbs = path.join(screensDir, `screen_${String(i + 1).padStart(2, '0')}.png`);
    const ok = await downloadImageAsPng(scraped.screenshotUrls[i], screenAbs);
    if (ok) {
      downloadedScreens.push(path.relative(workspaceRoot, screenAbs).replace(/\\/g, '/'));
    }
  }
  const discovered = discoverChannelAppMedia(channelDir, workspaceRoot);
  const screenshotPaths = Array.from(new Set([...downloadedScreens, ...discovered.screenshotPaths]));

  const profile: ImportedAppProfile = {
    ...scraped,
    channelId,
    iconPath: iconRelPath,
    screenshotPaths,
    demoVideoPaths: discovered.demoVideoPaths,
  };
  writeFileSync(path.join(channelDir, 'app_profile.json'), JSON.stringify(profile, null, 2), 'utf8');

  const lang: VideoLanguage = options.language || 'en';
  const queueItems = await generateAppMarketingQueue(
    scraped,
    lang,
    options.generateQueueCount ?? 30,
  );
  const csvLines = [
    'mode,topic',
    ...queueItems.map(
      (q) =>
        `topic,${escapeCsvCell(
          `[${q.pillar}] ${q.title} — Creative Direction: ${q.prompt} | Verified App Facts (${scraped.appName}): ${scraped.shortDescription} (${scraped.ratingText})`,
        )}`,
    ),
  ];
  writeFileSync(path.join(channelDir, 'queue.csv'), '\uFEFF' + csvLines.join('\n') + '\n', 'utf8');

  const appMarketing: AppPromoConfig = {
    enabled: true,
    mode: 'dedicated-app',
    appName: scraped.appName,
    tagline: scraped.shortDescription.slice(0, 72) || `${scraped.category} App`,
    packageId: scraped.packageId,
    playStoreUrl: scraped.playStoreUrl,
    ratingText: scraped.ratingText,
    ctaText: lang === 'ne' ? `Google Play मा "${scraped.appName}" खोज्नुहोस्` : `Free on Google Play • Search "${scraped.appName}"`,
    iconPath: iconRelPath,
    screenshotPaths,
    demoVideoPaths: discovered.demoVideoPaths,
    outroDurationMs: 3600,
  };

  const existing = getChannel(channelId, workspaceRoot);
  const saved = saveChannel(
    {
      ...(existing || {}),
      id: channelId,
      name: `${scraped.appName} Official`,
      niche: `${scraped.appName} — Organic App Growth, Pain-Point Fixes & Feature Demos`,
      description: `Automated Play Store app marketing channel for ${scraped.appName} (${scraped.packageId}) with animated phone mockups, ${screenshotPaths.length} real screenshots, and a ${queueItems.length}-video 5-pillar content queue.`,
      enabled: true,
      autonomyMode: existing?.autonomyMode ?? 'approval',
      telegramTopicId: options.telegramTopicId ?? existing?.telegramTopicId,
      video: {
        videoType: 'kinetic-info',
        videoFormat: options.videoFormat ?? '9:16',
        language: lang,
        targetDurationSec: options.durationSec ?? 45,
        presentationStyle: 'chalkboard-lecture',
        fps: 24,
        ttsProvider: lang === 'ne' ? 'local-nepali' : 'chatterbox-turbo',
        ttsVoice: lang === 'ne' ? 'piper-kala' : 'turbo-male',
        enableCursor: false,
        useDynamicAssets: true,
        allowOpenMedia: true,
        useBrandKit: true,
      },
      promptTuning: {
        tonePreset: 'high-energy-breakdown',
        customInstructions: [
          `You are creating a high-retention 45-second organic short-form video promoting "${scraped.appName}" (${scraped.shortDescription}).`,
          'FOLLOW THE 80/20 UGC RULE: Spend the first 60-70% hooking a real relatable pain point or teaching a genuinely useful tip — NEVER open with "Download our app!"',
          `Then naturally reveal "${scraped.appName}" as the effortless 1-tap fix using ONLY verified features from the app description (never invent features or fake download counts).`,
          `Close with a warm, non-pushy call to search "${scraped.appName}" free on Google Play.`,
        ].join(' '),
        enableCriticPass: true,
      },
      brand: {
        brandName: scraped.appName,
        tagline: scraped.shortDescription.slice(0, 60) || scraped.ratingText,
        primaryColor: '#0f172a',
        accentColor: '#38bdf8',
        secondaryColor: '#a78bfa',
        successColor: '#34d399',
        highlightColor: '#fbbf24',
        backgroundColor: '#0b1120',
        includePromoOutro: true,
        logoFile: iconRelPath ? 'logo.png' : undefined,
      },
      appMarketing,
      sources: {
        apiEndpoints: [],
        rssFeeds: [],
        includeKeywords: [],
        excludeKeywords: [],
        queueFile: 'queue.csv',
        telegramEnabled: true,
      },
      schedule: {
        enabled: true,
        postsPerDay: options.postsPerDay ?? 1,
        utcHours: options.utcHours ?? [9],
        timezone: 'Asia/Kathmandu',
      },
      platforms: existing?.platforms ?? ['facebook', 'youtube'],
    },
    workspaceRoot,
  );

  console.log(
    `[app-ingestor] Onboarded @${saved.id} (${scraped.appName}): ${screenshotPaths.length} HD screens, logo=${Boolean(iconRelPath)}, ${queueItems.length} queue videos!`,
  );
  return { channel: saved, profile, queueCount: queueItems.length };
}

/**
 * Links an imported Play Store app as a sleek 3.6-second Cross-Promo Outro Card
 * on one or more existing content channels (News, IPO, Books, LeetCode, etc.)!
 */
export function attachCrossPromoToChannels(
  appChannelIdOrPlayUrl: string,
  targetChannelIds: string[],
  options?: { workspaceRoot?: string; ctaText?: string },
): ChannelConfig[] {
  const workspaceRoot = options?.workspaceRoot ?? process.cwd();
  const srcChannel = getChannel(appChannelIdOrPlayUrl, workspaceRoot);
  if (!srcChannel?.appMarketing) {
    throw new Error(
      `Source app channel "${appChannelIdOrPlayUrl}" not found or has no appMarketing config. Run "npm run app:import -- <play-store-url>" first!`,
    );
  }

  const promoBlock: AppPromoConfig = {
    ...srcChannel.appMarketing,
    enabled: true,
    mode: 'cross-promo-outro',
    ctaText: options?.ctaText || srcChannel.appMarketing.ctaText,
    outroDurationMs: 3600,
  };

  const updated: ChannelConfig[] = [];
  for (const targetId of targetChannelIds) {
    const ch = getChannel(targetId.trim(), workspaceRoot);
    if (!ch) {
      console.warn(`[app-promo] Target channel "${targetId}" not found — skipping.`);
      continue;
    }
    const saved = saveChannel(
      {
        ...ch,
        appMarketing: promoBlock,
      },
      workspaceRoot,
    );
    updated.push(saved);
  }
  return updated;
}

export interface PlayStoreSyncCandidate {
  dedupeKey: string;
  sourceKind: 'api';
  sourceName: string;
  sourceUrl: string;
  title: string;
  summary: string;
  inputMode: 'topic';
  topicPrompt: string;
  publishedAt?: string;
}

/**
 * Live Google Play Auto-Sync (called automatically by feed_ingestor before queue.csv!):
 *  1. Detects new "What's New" app updates -> generates a breaking "New Update!" video candidate
 *  2. Detects new 4-5 star user reviews -> generates a "User Review Spotlight" video candidate
 *  3. Auto-refreshes changed ratingText, tagline, icon & HD screenshots on the app channel
 *     AND propagates fresh ratingText/tagline to all cross-promo channels sharing the same packageId!
 */
export async function syncPlayStoreAppLive(
  channel: ChannelConfig,
  workspaceRoot = process.cwd(),
): Promise<PlayStoreSyncCandidate[]> {
  const pkg = channel.appMarketing?.packageId?.trim();
  if (!pkg) return [];

  const chDir = path.join(getChannelsRoot(workspaceRoot), channel.id);
  const profilePath = path.join(chDir, 'app_profile.json');
  let prev: Partial<ImportedAppProfile> | null = null;
  if (existsSync(profilePath)) {
    try {
      prev = JSON.parse(readFileSync(profilePath, 'utf8')) as Partial<ImportedAppProfile>;
    } catch {
      prev = null;
    }
  }

  const live = await scrapePlayStoreApp(pkg);
  const out: PlayStoreSyncCandidate[] = [];
  const isNe = channel.video.language === 'ne';

  // 1. Auto-refresh icon/screenshots if Play Store image URLs changed!
  let refreshedScreens = prev?.screenshotPaths ?? channel.appMarketing?.screenshotPaths ?? [];
  let refreshedIcon = prev?.iconPath ?? channel.appMarketing?.iconPath;
  const prevScreenKey = (prev?.screenshotUrls ?? []).join('|');
  const liveScreenKey = live.screenshotUrls.join('|');
  if (live.screenshotUrls.length > 0 && liveScreenKey !== prevScreenKey) {
    const screensDir = path.join(chDir, 'screens');
    mkdirSync(screensDir, { recursive: true });
    const downloaded: string[] = [];
    for (let i = 0; i < live.screenshotUrls.length; i += 1) {
      const screenAbs = path.join(screensDir, `screen_${String(i + 1).padStart(2, '0')}.png`);
      if (await downloadImageAsPng(live.screenshotUrls[i], screenAbs)) {
        downloaded.push(path.relative(workspaceRoot, screenAbs).replace(/\\/g, '/'));
      }
    }
    if (downloaded.length > 0) {
      refreshedScreens = downloaded;
      console.log(`[app-sync:${channel.id}] Refreshed ${downloaded.length} updated Play Store screenshots!`);
    }
  }
  if (live.iconUrl && live.iconUrl !== prev?.iconUrl) {
    const logoAbs = path.join(chDir, 'logo.png');
    if (await downloadImageAsPng(live.iconUrl, logoAbs)) {
      refreshedIcon = path.relative(workspaceRoot, logoAbs).replace(/\\/g, '/');
      console.log(`[app-sync:${channel.id}] Refreshed updated Play Store icon!`);
    }
  }

  // 2. Sync updated ratingText / tagline / screens back into channel.json AND cross-promo channels
  const ratingChanged = live.ratingText && live.ratingText !== channel.appMarketing?.ratingText;
  const taglineChanged = live.shortDescription && live.shortDescription.slice(0, 72) !== channel.appMarketing?.tagline;
  const screensChanged = refreshedScreens.join('|') !== (channel.appMarketing?.screenshotPaths ?? []).join('|');
  if (ratingChanged || taglineChanged || screensChanged) {
    const { listChannels } = await import('./channels_store.js');
    for (const ch of listChannels(workspaceRoot)) {
      if (ch.appMarketing?.packageId !== pkg) continue;
      saveChannel(
        {
          ...ch,
          appMarketing: {
            ...ch.appMarketing,
            ratingText: live.ratingText || ch.appMarketing.ratingText,
            tagline: live.shortDescription.slice(0, 72) || ch.appMarketing.tagline,
            iconPath: refreshedIcon || ch.appMarketing.iconPath,
            screenshotPaths: refreshedScreens.length ? refreshedScreens : ch.appMarketing.screenshotPaths,
          },
        },
        workspaceRoot,
      );
    }
    console.log(`[app-sync:${channel.id}] Synced latest Play Store metadata (${live.ratingText}) across all linked channels!`);
  }

  // Save fresh app_profile.json snapshot
  const discovered = discoverChannelAppMedia(chDir, workspaceRoot);
  const nextProfile: ImportedAppProfile = {
    ...live,
    channelId: channel.id,
    iconPath: refreshedIcon,
    screenshotPaths: Array.from(new Set([...refreshedScreens, ...discovered.screenshotPaths])),
    demoVideoPaths: discovered.demoVideoPaths,
  };
  mkdirSync(chDir, { recursive: true });
  writeFileSync(profilePath, JSON.stringify(nextProfile, null, 2), 'utf8');

  // 3. If a new "What's New" changelog exists, emit a HIGH-PRIORITY Update Announcement candidate!
  if (live.whatsNew && live.whatsNew.length >= 18) {
    const wnHash = createHash('sha1').update(`${pkg}:${live.whatsNew}`).digest('hex').slice(0, 14);
    out.push({
      dedupeKey: `play-whatsnew:${wnHash}`,
      sourceKind: 'api',
      sourceName: 'Google Play What’s New',
      sourceUrl: live.playStoreUrl,
      title: isNe
        ? `${live.appName} नयाँ अपडेट आयो! (${live.updatedOn || 'New Version'})`
        : `${live.appName} Just Dropped a New Update! (${live.updatedOn || 'New'})`,
      summary: live.whatsNew.slice(0, 280),
      inputMode: 'topic',
      topicPrompt: [
        `Create an exciting 45-second ${isNe ? 'Nepali' : 'English'} app update announcement spotlighting what just shipped in "${live.appName}"!`,
        live.updatedOn ? `Update Date: ${live.updatedOn}` : '',
        `Official Google Play Release Notes ("What's New"):\n${live.whatsNew}`,
        `Verified App Info: ${live.shortDescription} (${live.ratingText})`,
        `Show how this update helps everyday users immediately, and invite viewers to update or download "${live.appName}" free on Google Play.`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      publishedAt: live.updatedOn || live.scrapedAt,
    });
  }

  // 4. Emit Social-Proof Review Spotlight candidates for every 4-5 star review!
  for (const rev of live.positiveReviews.slice(0, 3)) {
    const revHash = createHash('sha1').update(`${pkg}:${rev}`).digest('hex').slice(0, 14);
    out.push({
      dedupeKey: `play-review:${revHash}`,
      sourceKind: 'api',
      sourceName: 'Google Play 5-Star Review',
      sourceUrl: live.playStoreUrl,
      title: isNe
        ? `प्रयोगकर्ताले ${live.appName} बारे के भने? ★`
        : `Real User Review on ${live.appName} ★`,
      summary: rev.slice(0, 280),
      inputMode: 'topic',
      topicPrompt: [
        `Create an authentic 45-second ${isNe ? 'Nepali' : 'English'} social-proof video opening with this REAL verified Google Play user review of "${live.appName}":`,
        `Verified Review Quote: "${rev}"`,
        `Verified App Info: ${live.shortDescription} (${live.ratingText})`,
        `Open with a quote-spotlight beat showing what the user praised, demonstrate that exact capability clearly, and end with a warm Google Play CTA.`,
      ].join('\n\n'),
      publishedAt: live.scrapedAt,
    });
  }

  return out;
}
