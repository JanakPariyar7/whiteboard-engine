import crypto from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type {
  PlatformPublishResult,
  PublishPlatform,
  ScheduledPost,
} from './publish_store.js';
import type { ChannelPlatform, ChannelSecrets } from './channels_store.js';

function combineCaptionAndTags(caption: string, hashtags: readonly string[]): string {
  const cleanCaption = caption.trim();
  const tagLine = hashtags.filter(Boolean).join(' ').trim();
  if (!tagLine) return cleanCaption;
  if (!cleanCaption) return tagLine;
  return `${cleanCaption}\n\n${tagLine}`;
}

// ── 1. YouTube Direct OAuth 2.0 + Resumable Upload ──────────────────

export function buildYouTubeAuthUrl(redirectUri: string): string {
  const clientId = process.env.YOUTUBE_CLIENT_ID?.trim();
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error(
      'Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET first in Connect Accounts before authorizing YouTube.',
    );
  }
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    scope: [
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.readonly',
    ].join(' '),
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeYouTubeAuthCode(
  code: string,
  redirectUri: string,
): Promise<{ refreshToken: string; accessToken: string; channelName: string }> {
  const clientId = process.env.YOUTUBE_CLIENT_ID?.trim();
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('Missing YOUTUBE_CLIENT_ID or YOUTUBE_CLIENT_SECRET');
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(
      `YouTube OAuth failed: ${tokenData.error_description || tokenData.error || tokenRes.status}`,
    );
  }

  const refreshToken = tokenData.refresh_token || process.env.YOUTUBE_REFRESH_TOKEN?.trim() || '';
  if (!refreshToken) {
    throw new Error(
      'Google did not return a refresh token. Revoke app access in your Google Account security page and click Connect YouTube again.',
    );
  }

  let channelName = 'Connected YouTube Channel';
  try {
    const chRes = await fetch(
      'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
      { headers: { Authorization: `Bearer ${tokenData.access_token}` } },
    );
    if (chRes.ok) {
      const chJson = (await chRes.json()) as {
        items?: Array<{ snippet?: { title?: string } }>;
      };
      channelName = chJson.items?.[0]?.snippet?.title || channelName;
    }
  } catch {
    // non-fatal
  }

  return { refreshToken, accessToken: tokenData.access_token, channelName };
}

async function refreshYouTubeAccessToken(): Promise<string> {
  const clientId = process.env.YOUTUBE_CLIENT_ID?.trim();
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim();
  const refreshToken = process.env.YOUTUBE_REFRESH_TOKEN?.trim();
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('YouTube Direct OAuth is not configured');
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = (await res.json()) as { access_token?: string; error_description?: string };
  if (!res.ok || !data.access_token) {
    throw new Error(`YouTube token refresh failed: ${data.error_description || res.status}`);
  }
  return data.access_token;
}

export async function publishToYouTubeDirect(
  post: ScheduledPost,
  videoPath: string,
): Promise<PlatformPublishResult> {
  const accessToken = await refreshYouTubeAccessToken();
  const videoBytes = readFileSync(videoPath);
  const fileSize = videoBytes.byteLength;

  const isFutureSchedule =
    post.scheduleMode === 'scheduled' &&
    post.scheduledAtIso &&
    Date.parse(post.scheduledAtIso) > Date.now() + 60_000;

  const fullDescription = combineCaptionAndTags(
    post.description || post.caption,
    post.hashtags,
  ).slice(0, 4900);

  const metadata = {
    snippet: {
      title: post.title.slice(0, 100),
      description: fullDescription,
      tags: post.hashtags.map((h) => h.replace(/^#/, '')).slice(0, 15),
      categoryId: '27', // Education
      defaultLanguage: post.language === 'ne' ? 'ne' : 'en',
    },
    status: {
      // YouTube requires privacyStatus='private' when setting publishAt for native cloud scheduling
      privacyStatus: isFutureSchedule ? 'private' : post.visibility,
      ...(isFutureSchedule && post.scheduledAtIso ? { publishAt: post.scheduledAtIso } : {}),
      selfDeclaredMadeForKids: false,
    },
  };

  // Step 1: Initiate resumable upload session
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(fileSize),
        'X-Upload-Content-Type': 'video/mp4',
      },
      body: JSON.stringify(metadata),
    },
  );

  if (!initRes.ok) {
    const errText = await initRes.text().catch(() => '');
    throw new Error(`YouTube upload init failed (${initRes.status}): ${errText.slice(0, 260)}`);
  }

  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) {
    throw new Error('YouTube did not return a resumable upload URL');
  }

  // Step 2: Upload MP4 bytes
  const uploadRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'video/mp4',
      'Content-Length': String(fileSize),
    },
    body: videoBytes,
  });

  const uploaded = (await uploadRes.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string };
  };
  if (!uploadRes.ok || !uploaded.id) {
    throw new Error(
      `YouTube binary upload failed (${uploadRes.status}): ${uploaded.error?.message || 'unknown error'}`,
    );
  }

  const postUrl =
    post.videoFormat === '9:16'
      ? `https://youtube.com/shorts/${uploaded.id}`
      : `https://youtu.be/${uploaded.id}`;

  return {
    ok: true,
    via: 'youtube-direct',
    status: isFutureSchedule ? 'scheduled_remote' : 'published',
    remoteId: uploaded.id,
    postUrl,
    timestamp: new Date().toISOString(),
  };
}

// ── 2. Meta Direct (Facebook Page Direct Binary + Instagram Reels) ──

/**
 * Publishes a vertical (9:16) Facebook Page Reel using Meta's official 3-step Reels Publishing API
 * (`/{pageId}/video_reels` -> `rupload.facebook.com` binary -> `upload_phase=finish`),
 * preserving 100% original embedded voiceover audio cleanly without legacy `/videos` auto-conversion glitches!
 */
async function publishToFacebookReelsDirect(
  post: ScheduledPost,
  videoPath: string,
  pageId: string,
  token: string,
): Promise<PlatformPublishResult> {
  const videoBytes = readFileSync(videoPath);
  const description = combineCaptionAndTags(post.caption || post.description, post.hashtags).slice(0, 2200);

  // Step 1: Start Reels upload session
  const startRes = await fetch(
    `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/video_reels`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        upload_phase: 'start',
        access_token: token,
      }).toString(),
    },
  );
  const startData = (await startRes.json().catch(() => ({}))) as {
    video_id?: string;
    upload_url?: string;
    error?: { message?: string };
  };
  if (!startRes.ok || !startData.video_id || !startData.upload_url) {
    throw new Error(
      `Facebook Reels start failed (${startRes.status}): ${startData.error?.message || 'unknown error'}`,
    );
  }

  // Step 2: Upload raw MP4 binary directly to rupload.facebook.com
  const uploadRes = await fetch(startData.upload_url, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${token}`,
      offset: '0',
      file_size: String(videoBytes.byteLength),
      'Content-Type': 'application/octet-stream',
    },
    body: videoBytes,
  });
  const uploadData = (await uploadRes.json().catch(() => ({}))) as {
    success?: boolean;
    error?: { message?: string };
  };
  if (!uploadRes.ok || uploadData.success === false) {
    throw new Error(
      `Facebook Reels binary upload failed (${uploadRes.status}): ${uploadData.error?.message || uploadRes.statusText}`,
    );
  }

  // Step 3: Publish Reel with original audio
  const finishRes = await fetch(
    `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/video_reels`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        upload_phase: 'finish',
        video_id: startData.video_id,
        video_state: 'PUBLISHED',
        description,
        title: post.title.slice(0, 200),
        access_token: token,
      }).toString(),
    },
  );
  const finishData = (await finishRes.json().catch(() => ({}))) as {
    success?: boolean;
    post_id?: string;
    error?: { message?: string };
  };
  if (!finishRes.ok || finishData.success === false) {
    throw new Error(
      `Facebook Reels finish failed (${finishRes.status}): ${finishData.error?.message || finishRes.statusText}`,
    );
  }

  return {
    ok: true,
    via: 'facebook-reels-direct',
    status: 'published',
    remoteId: startData.video_id,
    postUrl: `https://www.facebook.com/reel/${startData.video_id}`,
    timestamp: new Date().toISOString(),
  };
}

export async function publishToFacebookDirect(
  post: ScheduledPost,
  videoPath: string,
): Promise<PlatformPublishResult> {
  const token = process.env.META_ACCESS_TOKEN?.trim();
  const pageId = process.env.META_FB_PAGE_ID?.trim();
  if (!token || !pageId) {
    throw new Error('Set META_ACCESS_TOKEN and META_FB_PAGE_ID to publish directly to Facebook');
  }

  // Facebook native cloud scheduling requires timestamp >= 10 minutes in the future
  const schedMs = post.scheduledAtIso ? Date.parse(post.scheduledAtIso) : 0;
  const isRemoteScheduled =
    post.scheduleMode === 'scheduled' && schedMs > Date.now() + 10 * 60_000;

  // Use official Facebook Page Reels API for vertical 9:16 Reels (instant publish)
  if (!isRemoteScheduled && post.videoFormat === '9:16') {
    try {
      return await publishToFacebookReelsDirect(post, videoPath, pageId, token);
    } catch (reelErr) {
      console.warn(
        `[Facebook] Official /video_reels API failed (${reelErr instanceof Error ? reelErr.message : String(reelErr)}); falling back to /videos...`,
      );
    }
  }

  const videoBytes = readFileSync(videoPath);
  const form = new FormData();
  form.append('access_token', token);
  form.append('title', post.title.slice(0, 200));
  form.append('description', combineCaptionAndTags(post.caption || post.description, post.hashtags));
  form.append('source', new Blob([videoBytes], { type: 'video/mp4' }), path.basename(videoPath));

  if (isRemoteScheduled) {
    form.append('published', 'false');
    form.append('scheduled_publish_time', String(Math.floor(schedMs / 1000)));
  }

  const res = await fetch(`https://graph-video.facebook.com/v21.0/${encodeURIComponent(pageId)}/videos`, {
    method: 'POST',
    body: form,
  });
  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string };
  };
  if (!res.ok || !data.id) {
    throw new Error(`Facebook upload failed (${res.status}): ${data.error?.message || 'unknown error'}`);
  }

  return {
    ok: true,
    via: 'facebook-graph-direct',
    status: isRemoteScheduled ? 'scheduled_remote' : 'published',
    remoteId: data.id,
    postUrl: `https://www.facebook.com/${pageId}/videos/${data.id}`,
    timestamp: new Date().toISOString(),
  };
}

export async function publishToInstagramDirect(
  post: ScheduledPost,
): Promise<PlatformPublishResult> {
  const token = process.env.META_ACCESS_TOKEN?.trim();
  const igUserId = process.env.META_IG_USER_ID?.trim();
  const publicBase = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  if (!token || !igUserId || !publicBase) {
    throw new Error(
      'Instagram Direct requires META_ACCESS_TOKEN, META_IG_USER_ID, and PUBLIC_BASE_URL (or use Webhook/Ayrshare).',
    );
  }

  const videoUrl = `${publicBase}/media/${encodeURIComponent(post.slug)}/final_video.mp4`;
  const caption = combineCaptionAndTags(post.caption || post.description, post.hashtags).slice(0, 2150);

  // Step 1: Create REELS media container
  const createRes = await fetch(
    `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        media_type: 'REELS',
        video_url: videoUrl,
        caption,
        access_token: token,
      }),
    },
  );
  const created = (await createRes.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string };
  };
  if (!createRes.ok || !created.id) {
    throw new Error(
      `Instagram container creation failed (${createRes.status}): ${created.error?.message || 'unknown error'}`,
    );
  }

  // Step 2: Poll processing status (up to ~60s)
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await new Promise((r) => setTimeout(r, 3000));
    const stRes = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(created.id)}?fields=status_code&access_token=${encodeURIComponent(token)}`,
    );
    const stJson = (await stRes.json().catch(() => ({}))) as { status_code?: string };
    if (stJson.status_code === 'FINISHED') break;
    if (stJson.status_code === 'ERROR') {
      throw new Error('Instagram video processing returned ERROR (check video format & public HTTPS URL)');
    }
  }

  // Step 3: Publish container
  const pubRes = await fetch(
    `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media_publish`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        creation_id: created.id,
        access_token: token,
      }),
    },
  );
  const pubData = (await pubRes.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string };
  };
  if (!pubRes.ok || !pubData.id) {
    throw new Error(
      `Instagram publish failed (${pubRes.status}): ${pubData.error?.message || 'unknown error'}`,
    );
  }

  return {
    ok: true,
    via: 'instagram-graph-direct',
    status: 'published',
    remoteId: pubData.id,
    postUrl: `https://www.instagram.com/reel/${pubData.id}/`,
    timestamp: new Date().toISOString(),
  };
}

// ── 3. Universal Webhook (n8n / Make.com / Zapier / Custom) & Ayrshare ──

export async function testPublishWebhook(): Promise<{ ok: boolean; status: number; bodyPreview: string }> {
  const url = process.env.PUBLISH_WEBHOOK_URL?.trim();
  if (!url) {
    throw new Error('PUBLISH_WEBHOOK_URL is not configured.');
  }
  const secret = process.env.PUBLISH_WEBHOOK_SECRET?.trim() || '';
  const payload = JSON.stringify({
    event: 'webhook.test',
    source: 'whiteboard-engine',
    timestamp: new Date().toISOString(),
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'whiteboard-engine/1.0',
  };
  if (secret) {
    headers['X-Webhook-Secret'] = secret;
    headers['X-Signature-SHA256'] = crypto
      .createHmac('sha256', secret)
      .update(payload)
      .digest('hex');
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: payload,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text().catch(() => '');
  return {
    ok: res.ok,
    status: res.status,
    bodyPreview: text.slice(0, 240),
  };
}

export async function publishViaWebhook(
  post: ScheduledPost,
  videoPath: string,
  targetPlatforms: readonly PublishPlatform[],
): Promise<Record<string, PlatformPublishResult>> {
  const url = process.env.PUBLISH_WEBHOOK_URL?.trim();
  if (!url) {
    throw new Error('PUBLISH_WEBHOOK_URL is not configured');
  }
  const secret = process.env.PUBLISH_WEBHOOK_SECRET?.trim() || '';
  const videoBytes = readFileSync(videoPath);
  const fullCaption = combineCaptionAndTags(post.caption || post.description, post.hashtags);

  const metaObj = {
    event: 'video.publish',
    postId: post.id,
    slug: post.slug,
    projectTitle: post.projectTitle,
    platforms: targetPlatforms,
    title: post.title,
    caption: fullCaption,
    rawCaption: post.caption,
    description: post.description,
    hashtags: post.hashtags,
    visibility: post.visibility,
    videoFormat: post.videoFormat,
    language: post.language,
    scheduleMode: post.scheduleMode,
    scheduledAtIso: post.scheduledAtIso,
    fileName: `${post.slug}.mp4`,
    fileSizeBytes: statSync(videoPath).size,
    sentAt: new Date().toISOString(),
  };

  const metaStr = JSON.stringify(metaObj);
  const form = new FormData();
  form.append('metadata', metaStr);
  form.append('title', post.title);
  form.append('caption', fullCaption);
  form.append('platforms', JSON.stringify(targetPlatforms));
  form.append('video', new Blob([videoBytes], { type: 'video/mp4' }), `${post.slug}.mp4`);

  const headers: Record<string, string> = {
    'User-Agent': 'whiteboard-engine/1.0',
  };
  if (secret) {
    headers['X-Webhook-Secret'] = secret;
    headers['X-Signature-SHA256'] = crypto
      .createHmac('sha256', secret)
      .update(metaStr)
      .digest('hex');
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  const bodyText = await res.text().catch(() => '');
  if (!res.ok) {
    throw new Error(`Webhook returned HTTP ${res.status}: ${bodyText.slice(0, 240)}`);
  }

  let parsedBody: { id?: string; postUrl?: string; url?: string; urls?: Record<string, string> } = {};
  try {
    parsedBody = JSON.parse(bodyText) as typeof parsedBody;
  } catch {
    // plain-text 200 OK from n8n/Make is fine
  }

  const now = new Date().toISOString();
  const isRemoteScheduled =
    post.scheduleMode === 'scheduled' &&
    post.scheduledAtIso &&
    Date.parse(post.scheduledAtIso) > Date.now() + 60_000;

  const out: Record<string, PlatformPublishResult> = {};
  for (const plat of targetPlatforms) {
    out[plat] = {
      ok: true,
      via: 'webhook',
      status: isRemoteScheduled ? 'scheduled_remote' : 'published',
      remoteId: parsedBody.id || post.id,
      postUrl: parsedBody.urls?.[plat] || parsedBody.postUrl || parsedBody.url,
      timestamp: now,
    };
  }
  return out;
}

export async function publishViaAyrshare(
  post: ScheduledPost,
  videoPath: string,
  targetPlatforms: readonly PublishPlatform[],
): Promise<Record<string, PlatformPublishResult>> {
  const apiKey = process.env.AYRSHARE_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('AYRSHARE_API_KEY is not configured');
  }

  // Step 1: Resolve public video URL (either PUBLIC_BASE_URL or Ayrshare's media upload endpoint)
  const publicBase = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  let mediaUrl = publicBase
    ? `${publicBase}/media/${encodeURIComponent(post.slug)}/final_video.mp4`
    : '';

  if (!mediaUrl) {
    const videoBytes = readFileSync(videoPath);
    const upForm = new FormData();
    upForm.append('file', new Blob([videoBytes], { type: 'video/mp4' }), `${post.slug}.mp4`);
    const upRes = await fetch('https://app.ayrshare.com/api/media/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: upForm,
    });
    const upJson = (await upRes.json().catch(() => ({}))) as { url?: string; message?: string };
    if (!upRes.ok || !upJson.url) {
      throw new Error(
        `Ayrshare media upload failed (${upRes.status}): ${upJson.message || 'Set PUBLIC_BASE_URL or check Ayrshare plan'}`,
      );
    }
    mediaUrl = upJson.url;
  }

  const ayrPlatforms = targetPlatforms
    .filter((p) => p !== 'webhook')
    .map((p) => (p === 'x' ? 'twitter' : p));

  const isFutureSchedule =
    post.scheduleMode === 'scheduled' &&
    post.scheduledAtIso &&
    Date.parse(post.scheduledAtIso) > Date.now() + 60_000;

  const payload: Record<string, unknown> = {
    post: combineCaptionAndTags(post.caption || post.description, post.hashtags),
    platforms: ayrPlatforms,
    mediaUrls: [mediaUrl],
    isVideo: true,
    youTubeOptions: {
      title: post.title.slice(0, 100),
      visibility: post.visibility,
      shorts: post.videoFormat === '9:16',
    },
    instagramOptions: { reels: true, shareReelsFeed: true },
    ...(isFutureSchedule && post.scheduledAtIso ? { scheduleDate: post.scheduledAtIso } : {}),
  };

  const res = await fetch('https://app.ayrshare.com/api/post', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    postIds?: Array<{ platform?: string; id?: string; postUrl?: string }>;
    message?: string;
  };
  if (!res.ok) {
    throw new Error(`Ayrshare post failed (${res.status}): ${data.message || JSON.stringify(data).slice(0, 220)}`);
  }

  const now = new Date().toISOString();
  const out: Record<string, PlatformPublishResult> = {};
  for (const plat of targetPlatforms) {
    const ayrName = plat === 'x' ? 'twitter' : plat;
    const match = (data.postIds ?? []).find((item) => item.platform?.toLowerCase() === ayrName);
    out[plat] = {
      ok: true,
      via: 'ayrshare',
      status: isFutureSchedule ? 'scheduled_remote' : 'published',
      remoteId: match?.id || data.id,
      postUrl: match?.postUrl,
      timestamp: now,
    };
  }
  return out;
}

// ── 4. Hybrid Master Dispatcher ─────────────────────────────────────

export async function dispatchPostToPlatforms(
  post: ScheduledPost,
  videoPath: string,
): Promise<Record<string, PlatformPublishResult>> {
  if (!existsSync(videoPath)) {
    throw new Error(`Rendered video not found at ${videoPath}. Render the video before publishing.`);
  }

  const ytDirectReady = Boolean(
    process.env.YOUTUBE_CLIENT_ID?.trim() &&
      process.env.YOUTUBE_CLIENT_SECRET?.trim() &&
      process.env.YOUTUBE_REFRESH_TOKEN?.trim(),
  );
  const fbDirectReady = Boolean(
    process.env.META_ACCESS_TOKEN?.trim() && process.env.META_FB_PAGE_ID?.trim(),
  );
  const igDirectReady = Boolean(
    process.env.META_ACCESS_TOKEN?.trim() &&
      process.env.META_IG_USER_ID?.trim() &&
      process.env.PUBLIC_BASE_URL?.trim(),
  );
  const ayrshareReady = Boolean(process.env.AYRSHARE_API_KEY?.trim());
  const webhookReady = Boolean(process.env.PUBLISH_WEBHOOK_URL?.trim());

  const results: Record<string, PlatformPublishResult> = { ...post.results };
  const ayrshareBatch: PublishPlatform[] = [];
  const webhookBatch: PublishPlatform[] = [];

  const failResult = (via: string, err: unknown): PlatformPublishResult => ({
    ok: false,
    via,
    status: 'failed',
    error: err instanceof Error ? err.message : String(err),
    timestamp: new Date().toISOString(),
  });

  for (const plat of post.platforms) {
    // Skip platforms that already succeeded on an earlier attempt
    if (results[plat]?.ok) continue;

    if (plat === 'youtube' && ytDirectReady) {
      try {
        results.youtube = await publishToYouTubeDirect(post, videoPath);
      } catch (err) {
        results.youtube = failResult('youtube-direct', err);
      }
      continue;
    }

    if (plat === 'facebook' && fbDirectReady) {
      try {
        results.facebook = await publishToFacebookDirect(post, videoPath);
      } catch (err) {
        results.facebook = failResult('facebook-graph-direct', err);
      }
      continue;
    }

    if (plat === 'instagram' && igDirectReady) {
      try {
        results.instagram = await publishToInstagramDirect(post);
      } catch (err) {
        results.instagram = failResult('instagram-graph-direct', err);
      }
      continue;
    }

    if (plat === 'webhook') {
      if (webhookReady) webhookBatch.push(plat);
      else results.webhook = failResult('webhook', 'PUBLISH_WEBHOOK_URL is not configured');
      continue;
    }

    if (ayrshareReady) {
      ayrshareBatch.push(plat);
    } else if (webhookReady) {
      webhookBatch.push(plat);
    } else {
      results[plat] = failResult(
        'unconfigured',
        `No connector configured for "${plat}". Open Connect Accounts to link YouTube OAuth, Meta, Ayrshare, or a Webhook (n8n/Make).`,
      );
    }
  }

  if (ayrshareBatch.length > 0) {
    try {
      const batchRes = await publishViaAyrshare(post, videoPath, ayrshareBatch);
      Object.assign(results, batchRes);
    } catch (err) {
      for (const plat of ayrshareBatch) {
        results[plat] = failResult('ayrshare', err);
      }
    }
  }

  if (webhookBatch.length > 0) {
    try {
      const batchRes = await publishViaWebhook(post, videoPath, webhookBatch);
      Object.assign(results, batchRes);
    } catch (err) {
      for (const plat of webhookBatch) {
        results[plat] = failResult('webhook', err);
      }
    }
  }

  return results;
}

// ── 5. TikTok Creator Inbox Drafts (Works Immediately Without Public Audit!) ──

async function resolveTikTokAccessToken(secrets: ChannelSecrets): Promise<string> {
  const clientKey = secrets.TIKTOK_CLIENT_KEY?.trim();
  const clientSecret = secrets.TIKTOK_CLIENT_SECRET?.trim();
  const refreshToken = secrets.TIKTOK_REFRESH_TOKEN?.trim();

  // Prefer refreshing via refresh_token because TikTok access tokens expire every 24 hours
  if (clientKey && clientSecret && refreshToken) {
    const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: clientKey,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }).toString(),
    });
    const data = (await res.json()) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };
    if (res.ok && data.access_token) {
      return data.access_token;
    }
    if (!secrets.TIKTOK_ACCESS_TOKEN?.trim()) {
      throw new Error(
        `TikTok token refresh failed: ${data.error_description || data.error || res.statusText}`,
      );
    }
  }

  const direct = secrets.TIKTOK_ACCESS_TOKEN?.trim();
  if (!direct) {
    throw new Error(
      'TikTok credentials not configured. Set TIKTOK_REFRESH_TOKEN (+ TIKTOK_CLIENT_KEY & TIKTOK_CLIENT_SECRET) or TIKTOK_ACCESS_TOKEN.',
    );
  }
  return direct;
}

/**
 * Uploads an MP4 straight to the account's TikTok Creator Inbox Drafts via FILE_UPLOAD.
 * Works immediately on an unaudited TikTok Developer app (no public-posting review required!).
 */
export async function publishToTikTokInboxDraft(
  videoPath: string,
  secrets: ChannelSecrets,
): Promise<PlatformPublishResult> {
  if (!existsSync(videoPath)) {
    throw new Error(`Video not found at ${videoPath}`);
  }
  const accessToken = await resolveTikTokAccessToken(secrets);
  const videoBuf = readFileSync(videoPath);
  const videoSize = videoBuf.length;
  // TikTok allows single-chunk upload up to 64 MB; chunk at 10 MB for larger videos
  const maxSingleChunk = 60 * 1024 * 1024;
  const chunkSize = videoSize <= maxSingleChunk ? videoSize : 10 * 1024 * 1024;
  const totalChunkCount = Math.ceil(videoSize / chunkSize);

  const initRes = await fetch(
    'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: videoSize,
          chunk_size: chunkSize,
          total_chunk_count: totalChunkCount,
        },
      }),
    },
  );
  const initData = (await initRes.json()) as {
    data?: { publish_id?: string; upload_url?: string };
    error?: { code?: string; message?: string };
  };
  if (!initRes.ok || !initData.data?.upload_url) {
    throw new Error(
      `TikTok Inbox Draft init failed: ${initData.error?.message || initData.error?.code || initRes.statusText}`,
    );
  }

  const uploadUrl = initData.data.upload_url;
  for (let i = 0; i < totalChunkCount; i += 1) {
    const start = i * chunkSize;
    const end = Math.min(videoSize, start + chunkSize);
    const slice = videoBuf.subarray(start, end);
    const putRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(slice.length),
        'Content-Range': `bytes ${start}-${end - 1}/${videoSize}`,
      },
      body: slice,
    });
    if (!putRes.ok && putRes.status !== 201 && putRes.status !== 206) {
      const errText = await putRes.text();
      throw new Error(`TikTok chunk ${i + 1}/${totalChunkCount} upload failed: HTTP ${putRes.status} ${errText.slice(0, 180)}`);
    }
  }

  return {
    ok: true,
    via: 'tiktok-inbox-draft',
    status: 'published',
    remoteId: initData.data.publish_id,
    postUrl: 'https://www.tiktok.com/tiktokstudio',
    timestamp: new Date().toISOString(),
  };
}

/**
 * Publishes an Instagram Reel directly from any public HTTPS video URL
 * (such as our $0 GitHub Releases media-staging asset!).
 */
async function publishToInstagramReelsWithUrl(
  caption: string,
  publicVideoUrl: string,
  accessToken: string,
  igUserId: string,
): Promise<PlatformPublishResult> {
  const createRes = await fetch(`https://graph.facebook.com/v21.0/${igUserId}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      media_type: 'REELS',
      video_url: publicVideoUrl,
      caption,
      share_to_feed: 'true',
      access_token: accessToken,
    }).toString(),
  });
  const created = (await createRes.json()) as { id?: string; error?: { message?: string } };
  if (!createRes.ok || !created.id) {
    throw new Error(
      `Instagram container creation failed: ${created.error?.message || createRes.statusText}`,
    );
  }

  // Wait up to 90s for Meta's servers to finish ingesting the Reel
  for (let i = 0; i < 18; i += 1) {
    await new Promise((r) => setTimeout(r, 5000));
    const stRes = await fetch(
      `https://graph.facebook.com/v21.0/${created.id}?fields=status_code&access_token=${encodeURIComponent(accessToken)}`,
    );
    const st = (await stRes.json()) as { status_code?: string };
    if (st.status_code === 'FINISHED') break;
    if (st.status_code === 'ERROR') {
      throw new Error('Instagram media container failed processing (status_code=ERROR)');
    }
  }

  const pubRes = await fetch(`https://graph.facebook.com/v21.0/${igUserId}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      creation_id: created.id,
      access_token: accessToken,
    }).toString(),
  });
  const published = (await pubRes.json()) as { id?: string; error?: { message?: string } };
  if (!pubRes.ok || !published.id) {
    throw new Error(
      `Instagram Reel publish failed: ${published.error?.message || pubRes.statusText}`,
    );
  }

  return {
    ok: true,
    via: 'instagram-graph-direct',
    status: 'published',
    remoteId: published.id,
    postUrl: `https://www.instagram.com/reel/`,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Multi-Channel Autonomous Publisher:
 * Uses isolated per-channel secrets (from CHANNELS_SECRETS_JSON or CH_<ID>_*) to publish
 * a rendered video to Facebook Page, Instagram Reels, TikTok Inbox Drafts, and/or YouTube Shorts.
 */
export async function publishChannelVideoToTargets(params: {
  channelId: string;
  slug: string;
  title: string;
  caption: string;
  hashtags: string[];
  videoPath: string;
  publicVideoUrl?: string;
  videoFormat?: ScheduledPost['videoFormat'];
  platforms: ChannelPlatform[];
  secrets: ChannelSecrets;
}): Promise<
  Array<{
    platform: ChannelPlatform;
    ok: boolean;
    status: string;
    remoteId?: string;
    remoteUrl?: string;
    message: string;
  }>
> {
  const fullCaption = combineCaptionAndTags(params.caption, params.hashtags);
  const fakePost: ScheduledPost = {
    id: `${params.channelId}_${Date.now()}`,
    slug: params.slug,
    projectTitle: params.title,
    videoFormat: params.videoFormat || '9:16',
    language: 'en',
    platforms: ['facebook'],
    title: params.title,
    caption: params.caption,
    description: params.caption,
    hashtags: params.hashtags,
    visibility: 'public',
    scheduleMode: 'now',
    scheduledAtIso: null,
    status: 'publishing',
    results: {},
    error: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  // Temporarily scope env vars for existing direct connectors (YouTube / Facebook) cleanly
  const envBackup: Record<string, string | undefined> = {};
  const setScoped = (k: keyof ChannelSecrets) => {
    envBackup[k] = process.env[k];
    if (params.secrets[k]) process.env[k] = params.secrets[k];
  };
  const restoreScoped = () => {
    for (const [k, v] of Object.entries(envBackup)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };

  (
    [
      'META_ACCESS_TOKEN',
      'META_FB_PAGE_ID',
      'META_IG_USER_ID',
      'YOUTUBE_CLIENT_ID',
      'YOUTUBE_CLIENT_SECRET',
      'YOUTUBE_REFRESH_TOKEN',
      'PUBLISH_WEBHOOK_URL',
      'PUBLISH_WEBHOOK_SECRET',
      'AYRSHARE_API_KEY',
    ] as const
  ).forEach(setScoped);

  const out: Array<{
    platform: ChannelPlatform;
    ok: boolean;
    status: string;
    remoteId?: string;
    remoteUrl?: string;
    message: string;
  }> = [];

  try {
    for (const plat of params.platforms) {
      try {
        if (plat === 'facebook') {
          if (!params.secrets.META_ACCESS_TOKEN || !params.secrets.META_FB_PAGE_ID) {
            out.push({
              platform: plat,
              ok: false,
              status: 'skipped',
              message: 'META_ACCESS_TOKEN / META_FB_PAGE_ID not configured for this channel',
            });
            continue;
          }
          const res = await publishToFacebookDirect(fakePost, params.videoPath);
          out.push({
            platform: plat,
            ok: res.ok,
            status: res.status,
            remoteId: res.remoteId,
            remoteUrl: res.postUrl,
            message: res.ok ? 'Published to Facebook Page' : res.error || 'Facebook publish failed',
          });
        } else if (plat === 'instagram') {
          if (!params.secrets.META_ACCESS_TOKEN || !params.secrets.META_IG_USER_ID) {
            out.push({
              platform: plat,
              ok: false,
              status: 'skipped',
              message: 'META_ACCESS_TOKEN / META_IG_USER_ID not configured for this channel',
            });
            continue;
          }
          if (!params.publicVideoUrl) {
            out.push({
              platform: plat,
              ok: false,
              status: 'skipped',
              message:
                'Instagram Reels requires a public HTTPS video URL (run in public GitHub Actions or set PUBLIC_BASE_URL)',
            });
            continue;
          }
          const res = await publishToInstagramReelsWithUrl(
            fullCaption,
            params.publicVideoUrl,
            params.secrets.META_ACCESS_TOKEN,
            params.secrets.META_IG_USER_ID,
          );
          out.push({
            platform: plat,
            ok: res.ok,
            status: res.status,
            remoteId: res.remoteId,
            remoteUrl: res.postUrl,
            message: res.ok ? 'Published to Instagram Reels' : res.error || 'Instagram publish failed',
          });
        } else if (plat === 'tiktok_draft') {
          if (!params.secrets.TIKTOK_REFRESH_TOKEN && !params.secrets.TIKTOK_ACCESS_TOKEN) {
            out.push({
              platform: plat,
              ok: false,
              status: 'skipped',
              message: 'TIKTOK_REFRESH_TOKEN / TIKTOK_ACCESS_TOKEN not configured for this channel',
            });
            continue;
          }
          const res = await publishToTikTokInboxDraft(params.videoPath, params.secrets);
          out.push({
            platform: plat,
            ok: res.ok,
            status: res.status,
            remoteId: res.remoteId,
            remoteUrl: res.postUrl,
            message: res.ok
              ? 'Uploaded to TikTok Creator Inbox Drafts (open TikTok app to add sound & post!)'
              : res.error || 'TikTok draft upload failed',
          });
        } else if (plat === 'youtube') {
          if (
            !params.secrets.YOUTUBE_CLIENT_ID ||
            !params.secrets.YOUTUBE_CLIENT_SECRET ||
            !params.secrets.YOUTUBE_REFRESH_TOKEN
          ) {
            out.push({
              platform: plat,
              ok: false,
              status: 'skipped',
              message: 'YouTube OAuth credentials not configured for this channel',
            });
            continue;
          }
          const res = await publishToYouTubeDirect(fakePost, params.videoPath);
          out.push({
            platform: plat,
            ok: res.ok,
            status: res.status,
            remoteId: res.remoteId,
            remoteUrl: res.postUrl,
            message: res.ok ? `Published to YouTube (${res.postUrl || res.remoteId})` : res.error || 'YouTube upload failed',
          });
        }
      } catch (err) {
        out.push({
          platform: plat,
          ok: false,
          status: 'failed',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  } finally {
    restoreScoped();
  }

  return out;
}
