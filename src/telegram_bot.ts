import { execFile } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ChannelConfig, ChannelPlatform } from './channels_store.js';
import { resolveMediaBinaries } from './utils/binaries.js';

const execFileAsync = promisify(execFile);

export interface TelegramConfig {
  botToken: string;
  chatId: string;
}

export function getTelegramConfig(): TelegramConfig | null {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!botToken || !chatId) return null;
  return { botToken, chatId };
}

function escapeTelegramHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function sendTelegramMessage(options: {
  text: string;
  topicId?: number;
  replyMarkup?: Record<string, unknown>;
  parseMode?: 'HTML' | 'Markdown';
}): Promise<number | undefined> {
  const cfg = getTelegramConfig();
  if (!cfg) {
    console.log('[Telegram] Not configured (set TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID) — skipping notification.');
    return undefined;
  }

  const body: Record<string, unknown> = {
    chat_id: cfg.chatId,
    text: options.text.slice(0, 4000),
    parse_mode: options.parseMode ?? 'HTML',
    disable_web_page_preview: true,
  };
  if (options.topicId && options.topicId > 0) {
    body.message_thread_id = options.topicId;
  }
  if (options.replyMarkup) {
    body.reply_markup = options.replyMarkup;
  }

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        result?: { message_id?: number };
        description?: string;
      };
      if (res.ok && data.ok) {
        return data.result?.message_id;
      }
      console.warn(`[Telegram] sendMessage attempt ${attempt}/2 failed: ${data.description || res.statusText}`);
    } catch (err) {
      console.warn(`[Telegram] sendMessage attempt ${attempt}/2 error: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  return undefined;
}

async function ensureTelegramSizedVideo(videoPath: string): Promise<{ path: string; cleanup: boolean }> {
  const sizeMb = statSync(videoPath).size / (1024 * 1024);
  if (sizeMb <= 45) return { path: videoPath, cleanup: false };

  // Telegram Bot API caps direct video upload at 50MB; create a compressed preview copy if needed
  const tmpPath = path.join(path.dirname(videoPath), 'telegram_preview.mp4');
  const { ffmpeg } = resolveMediaBinaries();
  await execFileAsync(ffmpeg, [
    '-y',
    '-i',
    videoPath,
    '-vf',
    'scale=min(720\\,iw):-2',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '28',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    tmpPath,
  ]);
  return { path: tmpPath, cleanup: true };
}

/**
 * Sends the rendered MP4 video + generated caption into the channel's Telegram Forum Topic
 * (or main chat) with 1-tap inline approval buttons (Publish All / FB+IG / TikTok Draft / Discard).
 */
export async function sendTelegramApprovalVideo(params: {
  channel: ChannelConfig;
  jobId: string;
  title: string;
  caption: string;
  hashtags: string[];
  videoPath: string;
  includeButtons: boolean;
  stagedVideoUrl?: string;
}): Promise<number | undefined> {
  const cfg = getTelegramConfig();
  if (!cfg || !existsSync(params.videoPath)) return undefined;

  const { path: uploadPath, cleanup } = await ensureTelegramSizedVideo(params.videoPath);
  try {
    const modeLabel = params.channel.autonomyMode === 'autopilot' ? 'AUTOPILOT' : 'APPROVAL NEEDED';
    const tagsStr = params.hashtags.slice(0, 8).join(' ');
    const captionHtml = [
      `<b>🎬 ${escapeTelegramHtml(params.channel.name)}</b> (<code>@${escapeTelegramHtml(params.channel.id)}</code>)`,
      `<b>Mode:</b> ${modeLabel} • <b>Targets:</b> ${params.channel.platforms.join(', ')}`,
      ``,
      `<b>${escapeTelegramHtml(params.title)}</b>`,
      escapeTelegramHtml(params.caption.slice(0, 450)),
      tagsStr ? `\n<i>${escapeTelegramHtml(tagsStr)}</i>` : '',
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, 1000);

    // Keep callback_data strictly under Telegram's 64-byte limit!
    const shortCh = params.channel.id.slice(0, 24);
    const shortJob = params.jobId.slice(0, 18);
    const replyMarkup = params.includeButtons
      ? {
          inline_keyboard: [
            [
              { text: '✅ Publish All', callback_data: `pub:${shortCh}:${shortJob}:all` },
              { text: '📘 Facebook', callback_data: `pub:${shortCh}:${shortJob}:facebook` },
            ],
            [
              { text: '🎵 TikTok Draft', callback_data: `pub:${shortCh}:${shortJob}:tiktok` },
              { text: '▶️ YouTube', callback_data: `pub:${shortCh}:${shortJob}:youtube` },
            ],
            [{ text: '🗑️ Discard', callback_data: `dis:${shortCh}:${shortJob}` }],
          ],
        }
      : undefined;

    // Tier 1: If we already staged a public MP4 URL (e.g. GitHub Release), ask Telegram
    // to pull it directly via JSON (~2s, avoids slow multipart upload timeouts on GH Actions!).
    if (params.stagedVideoUrl && /^https:\/\//i.test(params.stagedVideoUrl)) {
      try {
        const urlBody: Record<string, unknown> = {
          chat_id: cfg.chatId,
          video: params.stagedVideoUrl,
          caption: captionHtml,
          parse_mode: 'HTML',
          supports_streaming: true,
        };
        if (params.channel.telegramTopicId && params.channel.telegramTopicId > 0) {
          urlBody.message_thread_id = params.channel.telegramTopicId;
        }
        if (replyMarkup) {
          urlBody.reply_markup = replyMarkup;
        }
        const urlRes = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendVideo`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(urlBody),
          signal: AbortSignal.timeout(45_000),
        });
        const urlData = (await urlRes.json().catch(() => ({}))) as {
          ok?: boolean;
          result?: { message_id?: number };
          description?: string;
        };
        if (urlRes.ok && urlData.ok) {
          return urlData.result?.message_id;
        }
        console.warn(
          `[Telegram] sendVideo via URL returned "${urlData.description || urlRes.statusText}"; trying direct upload...`,
        );
      } catch (err) {
        console.warn(
          `[Telegram] sendVideo via URL timed out/failed (${err instanceof Error ? err.message : String(err)}); trying direct upload...`,
        );
      }
    }

    // Tier 2: Direct multipart MP4 upload with 2 attempts + 90s per-attempt timeout
    const videoBuf = readFileSync(uploadPath);
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const form = new FormData();
        form.append('chat_id', cfg.chatId);
        if (params.channel.telegramTopicId && params.channel.telegramTopicId > 0) {
          form.append('message_thread_id', String(params.channel.telegramTopicId));
        }
        form.append('caption', captionHtml);
        form.append('parse_mode', 'HTML');
        form.append('supports_streaming', 'true');
        if (replyMarkup) {
          form.append('reply_markup', JSON.stringify(replyMarkup));
        }
        form.append(
          'video',
          new Blob([videoBuf], { type: 'video/mp4' }),
          `${params.channel.id}_${params.jobId}.mp4`,
        );

        const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendVideo`, {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(90_000),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          result?: { message_id?: number };
          description?: string;
        };
        if (res.ok && data.ok) {
          return data.result?.message_id;
        }
        console.warn(
          `[Telegram] Direct sendVideo attempt ${attempt}/2 failed (${data.description || res.statusText}).`,
        );
      } catch (err) {
        console.warn(
          `[Telegram] Direct sendVideo attempt ${attempt}/2 error: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 2000));
      }
    }

    // Tier 3: Never lose a rendered video — send clickable MP4 link + all Publish buttons!
    console.warn('[Telegram] Falling back to text preview link with approval buttons.');
    return sendTelegramMessage({
      text: `${captionHtml}${params.stagedVideoUrl ? `\n\n🎬 Watch / Download MP4: ${params.stagedVideoUrl}` : ''}`,
      topicId: params.channel.telegramTopicId,
      replyMarkup,
    });
  } finally {
    if (cleanup && existsSync(uploadPath)) {
      try {
        rmSync(uploadPath, { force: true });
      } catch {
        // ignore cleanup error
      }
    }
  }
}

export async function sendTelegramPublishReceipt(params: {
  channel: ChannelConfig;
  title: string;
  jobId: string;
  results: Array<{
    platform: ChannelPlatform | string;
    ok: boolean;
    remoteUrl?: string;
    message: string;
  }>;
}): Promise<void> {
  const lines = params.results.map((r) => {
    const icon = r.ok ? '✅' : '⚠️';
    const link = r.remoteUrl ? ` — ${r.remoteUrl}` : '';
    return `${icon} <b>${escapeTelegramHtml(r.platform)}</b>: ${escapeTelegramHtml(r.message)}${escapeTelegramHtml(link)}`;
  });

  await sendTelegramMessage({
    topicId: params.channel.telegramTopicId,
    text: [
      `<b>🚀 Publish Report — ${escapeTelegramHtml(params.channel.name)}</b>`,
      `<b>Video:</b> ${escapeTelegramHtml(params.title)} (<code>${escapeTelegramHtml(params.jobId)}</code>)`,
      ``,
      ...lines,
    ].join('\n'),
  });
}
