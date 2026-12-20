import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

export const PUBLISH_PLATFORMS = [
  'youtube',
  'instagram',
  'tiktok',
  'facebook',
  'linkedin',
  'x',
  'webhook',
] as const;

export type PublishPlatform = (typeof PUBLISH_PLATFORMS)[number];

export const PlatformPublishResultSchema = z.object({
  ok: z.boolean(),
  via: z.string(),
  status: z.enum(['published', 'scheduled_remote', 'failed']),
  remoteId: z.string().optional(),
  postUrl: z.string().optional(),
  error: z.string().optional(),
  timestamp: z.string(),
});

export type PlatformPublishResult = z.infer<typeof PlatformPublishResultSchema>;

export const ScheduledPostSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  projectTitle: z.string().min(1),
  videoFormat: z.string().default('16:9'),
  language: z.string().default('en'),
  platforms: z.array(z.enum(PUBLISH_PLATFORMS)).min(1),
  title: z.string().min(1),
  caption: z.string().default(''),
  description: z.string().default(''),
  hashtags: z.array(z.string()).default([]),
  visibility: z.enum(['public', 'unlisted', 'private']).default('public'),
  scheduleMode: z.enum(['now', 'scheduled']).default('now'),
  scheduledAtIso: z.string().nullable().default(null),
  status: z
    .enum(['scheduled', 'publishing', 'published', 'partial', 'failed', 'cancelled'])
    .default('scheduled'),
  results: z.record(z.string(), PlatformPublishResultSchema).default({}),
  error: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type ScheduledPost = z.infer<typeof ScheduledPostSchema>;

function getPublishDir(outputRoot: string): string {
  return path.join(outputRoot, '_publishing');
}

function getQueuePath(outputRoot: string): string {
  return path.join(getPublishDir(outputRoot), 'queue.json');
}

export function loadPublishQueue(outputRoot: string): ScheduledPost[] {
  const filePath = getQueuePath(outputRoot);
  if (!existsSync(filePath)) return [];
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!Array.isArray(raw)) return [];
    const valid: ScheduledPost[] = [];
    for (const item of raw) {
      const parsed = ScheduledPostSchema.safeParse(item);
      if (parsed.success) valid.push(parsed.data);
    }
    return valid.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

export function savePublishQueue(outputRoot: string, posts: readonly ScheduledPost[]): void {
  mkdirSync(getPublishDir(outputRoot), { recursive: true });
  writeFileSync(getQueuePath(outputRoot), JSON.stringify(posts, null, 2), 'utf8');
}

export function createScheduledPost(
  outputRoot: string,
  input: {
    slug: string;
    projectTitle: string;
    videoFormat?: string;
    language?: string;
    platforms: PublishPlatform[];
    title: string;
    caption: string;
    description: string;
    hashtags: string[];
    visibility?: 'public' | 'unlisted' | 'private';
    scheduleMode: 'now' | 'scheduled';
    scheduledAtIso?: string | null;
  },
): ScheduledPost {
  const now = new Date().toISOString();
  const post: ScheduledPost = ScheduledPostSchema.parse({
    id: `post_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    slug: input.slug,
    projectTitle: input.projectTitle,
    videoFormat: input.videoFormat || '16:9',
    language: input.language || 'en',
    platforms: [...new Set(input.platforms)],
    title: input.title.trim() || input.projectTitle,
    caption: input.caption.trim(),
    description: input.description.trim() || input.caption.trim(),
    hashtags: input.hashtags
      .map((h) => h.trim())
      .filter(Boolean)
      .map((h) => (h.startsWith('#') ? h : `#${h.replace(/\s+/g, '')}`))
      .slice(0, 15),
    visibility: input.visibility || 'public',
    scheduleMode: input.scheduleMode,
    scheduledAtIso: input.scheduleMode === 'scheduled' ? input.scheduledAtIso ?? null : null,
    status: input.scheduleMode === 'scheduled' ? 'scheduled' : 'publishing',
    results: {},
    error: null,
    createdAt: now,
    updatedAt: now,
  });

  const queue = loadPublishQueue(outputRoot);
  queue.unshift(post);
  savePublishQueue(outputRoot, queue);
  return post;
}

export function updateScheduledPost(
  outputRoot: string,
  postId: string,
  updater: (post: ScheduledPost) => ScheduledPost,
): ScheduledPost | null {
  const queue = loadPublishQueue(outputRoot);
  const idx = queue.findIndex((p) => p.id === postId);
  if (idx < 0) return null;
  const updated = ScheduledPostSchema.parse({
    ...updater(queue[idx]),
    updatedAt: new Date().toISOString(),
  });
  queue[idx] = updated;
  savePublishQueue(outputRoot, queue);
  return updated;
}

export function deleteScheduledPost(outputRoot: string, postId: string): boolean {
  const queue = loadPublishQueue(outputRoot);
  const next = queue.filter((p) => p.id !== postId);
  if (next.length === queue.length) return false;
  savePublishQueue(outputRoot, next);
  return true;
}

export interface PublishConnectionStatus {
  youtubeDirect: {
    configured: boolean;
    hasClientCreds: boolean;
    channelName: string;
  };
  metaDirect: {
    facebookConfigured: boolean;
    instagramConfigured: boolean;
    hasPublicBaseUrl: boolean;
  };
  ayrshare: {
    configured: boolean;
  };
  webhook: {
    configured: boolean;
    urlPreview: string;
    hasSecret: boolean;
  };
  platformAvailability: Record<PublishPlatform, { ready: boolean; via: string }>;
}

export function getPublishConnectionStatus(): PublishConnectionStatus {
  const ytClientId = process.env.YOUTUBE_CLIENT_ID?.trim() || '';
  const ytClientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim() || '';
  const ytRefreshToken = process.env.YOUTUBE_REFRESH_TOKEN?.trim() || '';
  const ytChannel = process.env.YOUTUBE_CHANNEL_NAME?.trim() || '';
  const ytConfigured = Boolean(ytClientId && ytClientSecret && ytRefreshToken);

  const metaToken = process.env.META_ACCESS_TOKEN?.trim() || '';
  const metaFbPageId = process.env.META_FB_PAGE_ID?.trim() || '';
  const metaIgUserId = process.env.META_IG_USER_ID?.trim() || '';
  const publicBaseUrl = process.env.PUBLIC_BASE_URL?.trim() || '';
  const fbDirect = Boolean(metaToken && metaFbPageId);
  const igDirect = Boolean(metaToken && metaIgUserId && publicBaseUrl);

  const ayrshareConfigured = Boolean(process.env.AYRSHARE_API_KEY?.trim());
  const webhookUrl = process.env.PUBLISH_WEBHOOK_URL?.trim() || '';
  const webhookConfigured = Boolean(webhookUrl);

  const fallbackVia = ayrshareConfigured
    ? 'Ayrshare API'
    : webhookConfigured
      ? 'Webhook (n8n / Make)'
      : 'Not connected';

  return {
    youtubeDirect: {
      configured: ytConfigured,
      hasClientCreds: Boolean(ytClientId && ytClientSecret),
      channelName: ytChannel,
    },
    metaDirect: {
      facebookConfigured: fbDirect,
      instagramConfigured: igDirect,
      hasPublicBaseUrl: Boolean(publicBaseUrl),
    },
    ayrshare: {
      configured: ayrshareConfigured,
    },
    webhook: {
      configured: webhookConfigured,
      urlPreview: webhookUrl ? webhookUrl.slice(0, 48) + (webhookUrl.length > 48 ? '…' : '') : '',
      hasSecret: Boolean(process.env.PUBLISH_WEBHOOK_SECRET?.trim()),
    },
    platformAvailability: {
      youtube: ytConfigured
        ? { ready: true, via: ytChannel ? `YouTube Direct (${ytChannel})` : 'YouTube Direct OAuth' }
        : ayrshareConfigured || webhookConfigured
          ? { ready: true, via: fallbackVia }
          : { ready: false, via: 'Connect YouTube OAuth or Webhook' },
      facebook: fbDirect
        ? { ready: true, via: 'Facebook Graph API' }
        : ayrshareConfigured || webhookConfigured
          ? { ready: true, via: fallbackVia }
          : { ready: false, via: 'Connect Meta or Webhook' },
      instagram: igDirect
        ? { ready: true, via: 'Instagram Graph API' }
        : ayrshareConfigured || webhookConfigured
          ? { ready: true, via: fallbackVia }
          : { ready: false, via: 'Connect Meta+PublicURL or Webhook' },
      tiktok: ayrshareConfigured || webhookConfigured
        ? { ready: true, via: fallbackVia }
        : { ready: false, via: 'Connect Webhook / Ayrshare' },
      linkedin: ayrshareConfigured || webhookConfigured
        ? { ready: true, via: fallbackVia }
        : { ready: false, via: 'Connect Webhook / Ayrshare' },
      x: ayrshareConfigured || webhookConfigured
        ? { ready: true, via: fallbackVia }
        : { ready: false, via: 'Connect Webhook / Ayrshare' },
      webhook: webhookConfigured
        ? { ready: true, via: 'Custom Webhook' }
        : { ready: false, via: 'Add PUBLISH_WEBHOOK_URL' },
    },
  };
}
