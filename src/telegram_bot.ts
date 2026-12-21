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

  const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as { ok?: boolean; result?: { message_id?: number }; description?: string };
  if (!res.ok || !data.ok) {
    console.warn(`[Telegram] sendMessage failed: ${data.description || res.statusText}`);
    return undefined;
  }
  return data.result?.message_id;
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
    const videoBuf = readFileSync(uploadPath);
    form.append('video', new Blob([videoBuf], { type: 'video/mp4' }), `${params.channel.id}_${params.jobId}.mp4`);

    const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendVideo`, {
      method: 'POST',
      body: form,
    });
    const data = (await res.json()) as { ok?: boolean; result?: { message_id?: number }; description?: string };
    if (!res.ok || !data.ok) {
      console.warn(`[Telegram] sendVideo failed (${data.description || res.statusText}); falling back to text link.`);
      return sendTelegramMessage({
        text: `${captionHtml}${params.stagedVideoUrl ? `\n\n🔗 Video: ${params.stagedVideoUrl}` : ''}`,
        topicId: params.channel.telegramTopicId,
        replyMarkup,
      });
    }
    return data.result?.message_id;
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
