import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  PRESENTATION_STYLES,
  TTS_PROVIDERS,
  VIDEO_FORMATS,
  VIDEO_LANGUAGES,
  VIDEO_TYPES,
  type BrandTheme,
} from './types.js';

export const AUTONOMY_MODES = ['approval', 'autopilot'] as const;
export type AutonomyMode = (typeof AUTONOMY_MODES)[number];

export const CHANNEL_PLATFORMS = ['facebook', 'instagram', 'tiktok_draft', 'youtube'] as const;
export type ChannelPlatform = (typeof CHANNEL_PLATFORMS)[number];

export const ApiFeedSourceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  /** GET/POST URL (e.g., Hugging Face Space GET News API, custom JSON endpoint, Reddit JSON) */
  url: z.string().url(),
  method: z.enum(['GET', 'POST']).default('GET'),
  /** Optional env var name holding a Bearer token (never store raw tokens in channel.json!) */
  authHeaderEnv: z.string().optional(),
  /** Optional dot-path into JSON response where array lives (e.g. "articles", "data.items", or "" for root array) */
  itemsPath: z.string().default(''),
  /** Optional dot-path field names inside each item */
  titleField: z.string().default('title'),
  summaryField: z.string().default('summary'),
  bodyField: z.string().default('content'),
  urlField: z.string().default('url'),
  /** How to feed the fetched article into whiteboard-engine */
  ingestAs: z.enum(['topic', 'script', 'youtube']).default('topic'),
  /** Optional prompt framing prepended when generating a video from this news/API item */
  promptPrefix: z.string().default(''),
  enabled: z.boolean().default(true),
});
export type ApiFeedSource = z.infer<typeof ApiFeedSourceSchema>;

export const ChannelConfigSchema = z.object({
  id: z
    .string()
    .min(2)
    .max(48)
    .regex(/^[a-z0-9-]+$/, 'Channel ID must be lowercase kebab-case (a-z, 0-9, -)'),
  name: z.string().min(1),
  niche: z.string().default('General Explainer'),
  description: z.string().default(''),
  enabled: z.boolean().default(true),
  /** Toggleable per channel: "approval" sends MP4 to Telegram w/ buttons; "autopilot" publishes directly */
  autonomyMode: z.enum(AUTONOMY_MODES).default('approval'),
  /** Optional Telegram Forum Topic thread ID (message_thread_id) inside your private Telegram Supergroup */
  telegramTopicId: z.number().int().positive().optional(),
  video: z
    .object({
      videoType: z.enum(VIDEO_TYPES).default('kinetic-info'),
      videoFormat: z.enum(VIDEO_FORMATS).default('9:16'),
      language: z.enum(VIDEO_LANGUAGES).default('en'),
      targetDurationSec: z.number().finite().min(20).max(180).default(60),
      presentationStyle: z.enum(PRESENTATION_STYLES).default('chalkboard-lecture'),
      fps: z.number().int().min(15).max(60).default(24),
      ttsProvider: z.enum(TTS_PROVIDERS).default('auto'),
      ttsVoice: z.string().default(''),
      enableCursor: z.boolean().default(true),
      useDynamicAssets: z.boolean().default(true),
      useBrandKit: z.boolean().default(true),
    })
    .default({
      videoType: 'kinetic-info',
      videoFormat: '9:16',
      language: 'en',
      targetDurationSec: 60,
      presentationStyle: 'chalkboard-lecture',
      fps: 24,
      ttsProvider: 'auto',
      ttsVoice: '',
      enableCursor: true,
      useDynamicAssets: true,
      useBrandKit: true,
    }),
  brand: z
    .object({
      brandName: z.string().default(''),
      tagline: z.string().default(''),
      primaryColor: z.string().default('#1e293b'),
      accentColor: z.string().default('#38bdf8'),
      secondaryColor: z.string().default('#a78bfa'),
      successColor: z.string().default('#34d399'),
      highlightColor: z.string().default('#fbbf24'),
      backgroundColor: z.string().default('#ffffff'),
      includePromoOutro: z.boolean().default(false),
    })
    .default({
      brandName: '',
      tagline: '',
      primaryColor: '#1e293b',
      accentColor: '#38bdf8',
      secondaryColor: '#a78bfa',
      successColor: '#34d399',
      highlightColor: '#fbbf24',
      backgroundColor: '#ffffff',
      includePromoOutro: false,
    }),
  sources: z
    .object({
      apiEndpoints: z.array(ApiFeedSourceSchema).default([]),
      rssFeeds: z.array(z.string().url()).default([]),
      queueFile: z.string().default('queue.csv'),
      telegramEnabled: z.boolean().default(true),
    })
    .default({
      apiEndpoints: [],
      rssFeeds: [],
      queueFile: 'queue.csv',
      telegramEnabled: true,
    }),
  schedule: z
    .object({
      enabled: z.boolean().default(true),
      postsPerDay: z.number().int().min(1).max(6).default(1),
      /** Staggered UTC hours when GitHub Actions cron should run this channel (e.g. [4, 12]) */
      utcHours: z.array(z.number().int().min(0).max(23)).default([6]),
      timezone: z.string().default('Asia/Kathmandu'),
    })
    .default({
      enabled: true,
      postsPerDay: 1,
      utcHours: [6],
      timezone: 'Asia/Kathmandu',
    }),
  platforms: z.array(z.enum(CHANNEL_PLATFORMS)).default(['facebook', 'instagram', 'tiktok_draft']),
  createdAt: z.string().default(() => new Date().toISOString()),
  updatedAt: z.string().default(() => new Date().toISOString()),
});

export type ChannelConfig = z.infer<typeof ChannelConfigSchema>;

export const ChannelJobRecordSchema = z.object({
  jobId: z.string().min(1),
  channelId: z.string().min(1),
  slug: z.string().min(1),
  title: z.string().min(1),
  topic: z.string().min(1),
  sourceKind: z.enum(['api', 'rss', 'queue', 'telegram', 'manual']),
  sourceRef: z.string().optional(),
  dedupeKey: z.string().optional(),
  status: z.enum(['pending_approval', 'published', 'discarded', 'failed']),
  stagedVideoUrl: z.string().optional(),
  stagedAssetId: z.number().int().optional(),
  caption: z.string().default(''),
  hashtags: z.array(z.string()).default([]),
  platforms: z.array(z.enum(CHANNEL_PLATFORMS)).default([]),
  platformResults: z
    .array(
      z.object({
        platform: z.string(),
        ok: z.boolean(),
        status: z.string().optional(),
        remoteId: z.string().optional(),
        remoteUrl: z.string().optional(),
        message: z.string(),
      }),
    )
    .default([]),
  telegramMessageId: z.number().int().optional(),
  createdAt: z.string(),
  publishedAt: z.string().optional(),
});
export type ChannelJobRecord = z.infer<typeof ChannelJobRecordSchema>;

export const ChannelHistorySchema = z.object({
  channelId: z.string(),
  seenKeys: z.array(z.string()).default([]),
  jobs: z.array(ChannelJobRecordSchema).default([]),
});
export type ChannelHistory = z.infer<typeof ChannelHistorySchema>;

export interface ChannelSecrets {
  META_ACCESS_TOKEN?: string;
  META_FB_PAGE_ID?: string;
  META_IG_USER_ID?: string;
  TIKTOK_CLIENT_KEY?: string;
  TIKTOK_CLIENT_SECRET?: string;
  TIKTOK_ACCESS_TOKEN?: string;
  TIKTOK_REFRESH_TOKEN?: string;
  YOUTUBE_CLIENT_ID?: string;
  YOUTUBE_CLIENT_SECRET?: string;
  YOUTUBE_REFRESH_TOKEN?: string;
  PUBLISH_WEBHOOK_URL?: string;
  PUBLISH_WEBHOOK_SECRET?: string;
  AYRSHARE_API_KEY?: string;
}

export function getChannelsRoot(workspaceRoot = process.cwd()): string {
  const dir = path.resolve(workspaceRoot, 'channels');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function normalizeChannelId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function listChannels(workspaceRoot = process.cwd()): ChannelConfig[] {
  const root = getChannelsRoot(workspaceRoot);
  if (!existsSync(root)) return [];
  const entries = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  const out: ChannelConfig[] = [];
  for (const d of entries) {
    const cfgPath = path.join(root, d.name, 'channel.json');
    if (!existsSync(cfgPath)) continue;
    try {
      const parsed = ChannelConfigSchema.parse(JSON.parse(readFileSync(cfgPath, 'utf8')));
      out.push(parsed);
    } catch (err) {
      console.warn(`[channels] Skipping invalid channel.json in ${d.name}:`, (err as Error).message);
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export function getChannel(channelId: string, workspaceRoot = process.cwd()): ChannelConfig | null {
  const id = normalizeChannelId(channelId);
  if (!id) return null;
  const cfgPath = path.join(getChannelsRoot(workspaceRoot), id, 'channel.json');
  if (!existsSync(cfgPath)) return null;
  try {
    return ChannelConfigSchema.parse(JSON.parse(readFileSync(cfgPath, 'utf8')));
  } catch {
    return null;
  }
}

export function findChannelByTelegramTopic(
  topicId: number,
  workspaceRoot = process.cwd(),
): ChannelConfig | null {
  if (!Number.isFinite(topicId) || topicId <= 0) return null;
  return listChannels(workspaceRoot).find((c) => c.telegramTopicId === topicId) ?? null;
}

export function saveChannel(
  input: Partial<ChannelConfig> & { id: string; name: string },
  workspaceRoot = process.cwd(),
): ChannelConfig {
  const id = normalizeChannelId(input.id);
  const existing = getChannel(id, workspaceRoot);
  const now = new Date().toISOString();
  const merged = ChannelConfigSchema.parse({
    ...(existing ?? {}),
    ...input,
    id,
    video: { ...(existing?.video ?? {}), ...(input.video ?? {}) },
    brand: { ...(existing?.brand ?? {}), ...(input.brand ?? {}) },
    sources: { ...(existing?.sources ?? {}), ...(input.sources ?? {}) },
    schedule: { ...(existing?.schedule ?? {}), ...(input.schedule ?? {}) },
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  });

  const chDir = path.join(getChannelsRoot(workspaceRoot), id);
  mkdirSync(chDir, { recursive: true });
  writeFileSync(path.join(chDir, 'channel.json'), JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

export function deleteChannel(channelId: string, workspaceRoot = process.cwd()): boolean {
  const id = normalizeChannelId(channelId);
  const chDir = path.join(getChannelsRoot(workspaceRoot), id);
  if (!existsSync(chDir)) return false;
  rmSync(chDir, { recursive: true, force: true });
  return true;
}

export function loadChannelHistory(channelId: string, workspaceRoot = process.cwd()): ChannelHistory {
  const id = normalizeChannelId(channelId);
  const histPath = path.join(getChannelsRoot(workspaceRoot), id, 'history.json');
  if (!existsSync(histPath)) {
    return { channelId: id, seenKeys: [], jobs: [] };
  }
  try {
    return ChannelHistorySchema.parse(JSON.parse(readFileSync(histPath, 'utf8')));
  } catch {
    return { channelId: id, seenKeys: [], jobs: [] };
  }
}

export function saveChannelHistory(
  history: ChannelHistory,
  workspaceRoot = process.cwd(),
): void {
  const chDir = path.join(getChannelsRoot(workspaceRoot), history.channelId);
  mkdirSync(chDir, { recursive: true });
  const trimmed: ChannelHistory = {
    channelId: history.channelId,
    seenKeys: history.seenKeys.slice(-500),
    jobs: history.jobs.slice(-150),
  };
  writeFileSync(path.join(chDir, 'history.json'), JSON.stringify(trimmed, null, 2), 'utf8');
}

export function recordChannelJob(
  channelId: string,
  job: ChannelJobRecord,
  workspaceRoot = process.cwd(),
): ChannelHistory {
  const hist = loadChannelHistory(channelId, workspaceRoot);
  const nextSeen = new Set(hist.seenKeys);
  if (job.dedupeKey) nextSeen.add(job.dedupeKey);
  const idx = hist.jobs.findIndex((j) => j.jobId === job.jobId);
  if (idx >= 0) hist.jobs[idx] = job;
  else hist.jobs.push(job);
  hist.seenKeys = Array.from(nextSeen);
  saveChannelHistory(hist, workspaceRoot);
  return hist;
}

export function countPostsPublishedToday(history: ChannelHistory): number {
  const todayUtc = new Date().toISOString().slice(0, 10);
  return history.jobs.filter(
    (j) =>
      (j.status === 'published' || j.status === 'pending_approval') &&
      j.createdAt.slice(0, 10) === todayUtc,
  ).length;
}

/**
 * Resolves social posting credentials for a specific channel WITHOUT storing any secrets in channel.json!
 * Lookup priority:
 *   1. CHANNELS_SECRETS_JSON[channelId] (single GitHub Actions Secret JSON map — zero YAML edits per channel!)
 *   2. Env prefix CH_<UPPER_SNAKE_ID>_<KEY>
 *   3. Global env fallback (<KEY>)
 */
export function resolveChannelSecrets(channelId: string): ChannelSecrets {
  const id = normalizeChannelId(channelId);
  const envPrefix = `CH_${id.toUpperCase().replace(/-/g, '_')}_`;

  let jsonBundle: Record<string, Record<string, string>> = {};
  const rawBundle = process.env.CHANNELS_SECRETS_JSON?.trim();
  if (rawBundle) {
    try {
      jsonBundle = JSON.parse(rawBundle) as Record<string, Record<string, string>>;
    } catch {
      console.warn('[channels] CHANNELS_SECRETS_JSON is not valid JSON; falling back to env vars.');
    }
  }
  const perChJson = jsonBundle[id] ?? {};

  const pick = (key: keyof ChannelSecrets): string | undefined => {
    const v =
      perChJson[key]?.trim() ||
      process.env[`${envPrefix}${key}`]?.trim() ||
      process.env[key]?.trim();
    return v || undefined;
  };

  return {
    META_ACCESS_TOKEN: pick('META_ACCESS_TOKEN'),
    META_FB_PAGE_ID: pick('META_FB_PAGE_ID'),
    META_IG_USER_ID: pick('META_IG_USER_ID'),
    TIKTOK_CLIENT_KEY: pick('TIKTOK_CLIENT_KEY'),
    TIKTOK_CLIENT_SECRET: pick('TIKTOK_CLIENT_SECRET'),
    TIKTOK_ACCESS_TOKEN: pick('TIKTOK_ACCESS_TOKEN'),
    TIKTOK_REFRESH_TOKEN: pick('TIKTOK_REFRESH_TOKEN'),
    YOUTUBE_CLIENT_ID: pick('YOUTUBE_CLIENT_ID'),
    YOUTUBE_CLIENT_SECRET: pick('YOUTUBE_CLIENT_SECRET'),
    YOUTUBE_REFRESH_TOKEN: pick('YOUTUBE_REFRESH_TOKEN'),
    PUBLISH_WEBHOOK_URL: pick('PUBLISH_WEBHOOK_URL'),
    PUBLISH_WEBHOOK_SECRET: pick('PUBLISH_WEBHOOK_SECRET'),
    AYRSHARE_API_KEY: pick('AYRSHARE_API_KEY'),
  };
}

/**
 * Converts a ChannelConfig's brand settings into a BrandTheme compatible with Module 1 & Module 4B.
 */
export function channelToBrandTheme(channel: ChannelConfig): BrandTheme {
  return {
    presetId: `channel-${channel.id}`,
    primaryColor: channel.brand.primaryColor,
    accentColor: channel.brand.accentColor,
    secondaryColor: channel.brand.secondaryColor,
    successColor: channel.brand.successColor,
    warningColor: '#e03131',
    highlightColor: channel.brand.highlightColor,
    backgroundColor: channel.brand.backgroundColor,
    brandName: channel.brand.brandName || channel.name,
    tagline: channel.brand.tagline || channel.niche,
    includePromoOutro: channel.brand.includePromoOutro,
    logoAssetId: null,
    activeAssetIds: [],
  };
}
