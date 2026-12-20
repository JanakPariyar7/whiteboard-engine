/**
 * Zero-Cost Cloudflare Worker: Telegram Bot -> GitHub Actions Bridge
 *
 * Supports:
 *  1) Private Telegram Supergroup with Forum Topics (1 topic thread = 1 niche channel!)
 *  2) Single Telegram DM chat fallback using @channelId prefix
 *  3) 1-tap inline approval buttons ([✅ Publish All] [📘 FB+IG] [🎵 TikTok Draft] [🗑️ Discard])
 *
 * Required Cloudflare Worker Secrets (set via `wrangler secret put <NAME>`):
 *  - TELEGRAM_BOT_TOKEN        (from @BotFather)
 *  - TELEGRAM_WEBHOOK_SECRET   (random string passed to setWebhook secret_token)
 *  - ALLOWED_CHAT_IDS          (comma-separated allowed chat IDs, e.g. "-1001234567890,987654321")
 *  - GITHUB_PAT                (GitHub fine-grained token with Contents:Read + Actions:Write)
 *  - GITHUB_REPO               ("owner/repo", e.g. "yourname/whiteboard-engine")
 */

async function tgApi(env, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

async function dispatchGitHub(env, eventType, clientPayload) {
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_PAT}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'whiteboard-engine-tg-bridge/1.0',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      event_type: eventType,
      client_payload: clientPayload,
    }),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`GitHub dispatch failed (${res.status}): ${txt.slice(0, 180)}`);
  }
}

function parseChannelAndRest(rawArgs) {
  const trimmed = (rawArgs || '').trim();
  const match = /^@([a-z0-9-]+)(?:\s+([\s\S]*))?$/i.exec(trimmed);
  if (match) {
    return { channelId: match[1].toLowerCase(), rest: (match[2] || '').trim() };
  }
  return { channelId: '', rest: trimmed };
}

function isAllowedChat(env, chatId) {
  const allowed = (env.ALLOWED_CHAT_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowed.length === 0) return false;
  return allowed.includes(String(chatId));
}

export default {
  async fetch(request, env) {
    const reqUrl = new URL(request.url);

    // 1-click webhook registration via Cloudflare Edge (works even if api.telegram.org is ISP-blocked locally!)
    if (request.method === 'GET' && reqUrl.pathname === '/setup-webhook') {
      const expectedSecret = (env.TELEGRAM_WEBHOOK_SECRET || '').trim();
      const gotSecret = (reqUrl.searchParams.get('secret') || '').trim();
      if (!expectedSecret || gotSecret !== expectedSecret) {
        return new Response('Unauthorized: pass ?secret=<TELEGRAM_WEBHOOK_SECRET>', { status: 401 });
      }
      const webhookUrl = reqUrl.origin;
      const result = await tgApi(env, 'setWebhook', {
        url: webhookUrl,
        secret_token: expectedSecret,
      });
      return new Response(JSON.stringify({ webhookUrl, telegramResponse: result }, null, 2), {
        status: result?.ok ? 200 : 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (request.method === 'GET') {
      return new Response('whiteboard-engine Telegram Bridge OK', { status: 200 });
    }
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405 });
    }

    // Verify Telegram secret header
    const expectedSecret = (env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    const gotSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
    if (expectedSecret && gotSecret !== expectedSecret) {
      return new Response('Unauthorized', { status: 401 });
    }

    const update = await request.json().catch(() => null);
    if (!update) return new Response('Bad Request', { status: 400 });

    // ── 1. Inline Approval Button Clicks ───────────────────────────
    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message?.chat?.id;
      const threadId = cq.message?.message_thread_id;
      if (!isAllowedChat(env, chatId)) {
        return new Response('Forbidden', { status: 200 });
      }
      const data = String(cq.data || '');
      const parts = data.split(':');
      try {
        if (parts[0] === 'pub' && parts.length >= 4) {
          const [, channelId, jobId, targets] = parts;
          await tgApi(env, 'answerCallbackQuery', {
            callback_query_id: cq.id,
            text: `🚀 Publishing ${jobId} (${targets}) via GitHub Actions…`,
          });
          await dispatchGitHub(env, 'telegram_approve', { channelId, jobId, targets });
          await tgApi(env, 'sendMessage', {
            chat_id: chatId,
            ...(threadId ? { message_thread_id: threadId } : {}),
            text: `🚀 Triggered publish for <b>@${channelId}</b> (<code>${jobId}</code> → <b>${targets}</b>). Receipt will arrive in ~30s.`,
            parse_mode: 'HTML',
          });
        } else if (parts[0] === 'dis' && parts.length >= 3) {
          const [, channelId, jobId] = parts;
          await tgApi(env, 'answerCallbackQuery', {
            callback_query_id: cq.id,
            text: `🗑️ Discarding ${jobId}…`,
          });
          await dispatchGitHub(env, 'telegram_discard', { channelId, jobId });
        }
      } catch (err) {
        await tgApi(env, 'sendMessage', {
          chat_id: chatId,
          ...(threadId ? { message_thread_id: threadId } : {}),
          text: `⚠️ Action failed: ${err.message}`,
        });
      }
      return new Response('OK', { status: 200 });
    }

    // ── 2. Text Commands (Forum Topic OR Single DM) ────────────────
    const msg = update.message;
    if (!msg || !msg.text) return new Response('OK', { status: 200 });

    const chatId = msg.chat?.id;
    const threadId = msg.message_thread_id || 0;
    const text = msg.text.trim();

    // Always allow /chatid so the owner can discover chat_id & Forum Topic thread ID during setup!
    if (text === '/chatid' || text === '/topicid') {
      await tgApi(env, 'sendMessage', {
        chat_id: chatId,
        ...(threadId ? { message_thread_id: threadId } : {}),
        text: `<b>Telegram Routing IDs</b>\n• <code>TELEGRAM_CHAT_ID</code> = <code>${chatId}</code>\n• <code>telegramTopicId</code> = <code>${threadId || 'none (main chat)'}</code>`,
        parse_mode: 'HTML',
      });
      return new Response('OK', { status: 200 });
    }

    if (!isAllowedChat(env, chatId)) {
      return new Response('OK', { status: 200 });
    }

    const reply = (html) =>
      tgApi(env, 'sendMessage', {
        chat_id: chatId,
        ...(threadId ? { message_thread_id: threadId } : {}),
        text: html,
        parse_mode: 'HTML',
      });

    if (text === '/help' || text === '/start') {
      await reply(
        [
          `<b>🎬 Whiteboard Engine Autonomous Bot</b>`,
          ``,
          `<b>Commands (inside a Forum Topic, @channel is automatic!):</b>`,
          `• <code>/make [@channel] Your topic here</code> — Generate video from topic`,
          `• <code>/yt [@channel] https://youtube.com/...</code> — Breakdown YouTube video`,
          `• <code>/script [@channel] Full spoken script...</code> — Exact user script video`,
          `• <code>/run [@channel]</code> — Pull next fresh story from channel API/RSS feed`,
          `• <code>/auto [@channel] on|off</code> — Toggle Autopilot vs 1-Tap Approval`,
          `• <code>/topicid</code> — Print Chat ID &amp; Forum Topic ID`,
        ].join('\n'),
      );
      return new Response('OK', { status: 200 });
    }

    const cmdMatch = /^\/([a-z]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i.exec(text);
    const cmd = cmdMatch ? cmdMatch[1].toLowerCase() : '';
    const rawArgs = cmdMatch ? (cmdMatch[2] || '').trim() : '';

    try {
      if (cmd === 'make' || cmd === 'yt' || cmd === 'script' || cmd === 'run') {
        const { channelId, rest } = parseChannelAndRest(rawArgs);
        if (!channelId && !threadId) {
          await reply('Please specify <code>@channel-id</code> (or send inside a configured Forum Topic).');
          return new Response('OK', { status: 200 });
        }

        const payload = {
          channelId,
          telegramTopicId: threadId || undefined,
          topic: cmd === 'make' ? rest : undefined,
          youtube: cmd === 'yt' ? rest : undefined,
          script: cmd === 'script' ? rest : undefined,
        };
        await dispatchGitHub(env, 'telegram_generate', payload);
        await reply(
          `⏳ Queued <b>/${cmd}</b> for <code>${channelId ? '@' + channelId : 'topic #' + threadId}</code> on GitHub Actions. Your rendered MP4 will arrive here in ~2–4 minutes!`,
        );
      } else if (cmd === 'auto') {
        const { channelId, rest } = parseChannelAndRest(rawArgs);
        const mode = /^(on|autopilot|true)$/i.test(rest) ? 'autopilot' : 'approval';
        if (!channelId && !threadId) {
          await reply('Usage: <code>/auto @channel-id on</code> or <code>/auto @channel-id off</code>');
          return new Response('OK', { status: 200 });
        }
        await dispatchGitHub(env, 'telegram_toggle_mode', {
          channelId,
          telegramTopicId: threadId || undefined,
          mode,
        });
        await reply(`⚙️ Switching <code>${channelId ? '@' + channelId : 'topic #' + threadId}</code> to <b>${mode.toUpperCase()}</b>…`);
      }
    } catch (err) {
      await reply(`⚠️ Error dispatching job: <code>${err.message}</code>`);
    }

    return new Response('OK', { status: 200 });
  },
};
