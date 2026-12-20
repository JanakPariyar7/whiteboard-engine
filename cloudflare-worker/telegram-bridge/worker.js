/**
 * Zero-Cost Cloudflare Worker: Telegram Bot -> GitHub Actions Bridge
 *
 * Features:
 *  1) Interactive 1-Card Cycling Control Panel on /make, /yt, /script (zero KV needed!)
 *     - Pre-fills channel defaults automatically from GitHub channels/<id>/channel.json
 *     - Tap to cycle Type, Ratio, Length, Language, Voice, Style, Tone, Open Media -> 🚀 Generate Now
 *  2) Instant Zero-Tap Bypass: /fast [@channel] <topic> & /run [@channel]
 *  3) 1-Tap Publish Approval Buttons: [✅ Publish All] [📘 FB + IG] [🎵 TikTok Draft] [🗑️ Discard]
 *  4) Built-in /setup-webhook?secret=... endpoint (works even when api.telegram.org is ISP-blocked locally!)
 */

const TYPE_CYCLE = ['kinetic-info', 'whiteboard'];
const FORMAT_CYCLE = ['9:16', '16:9', '1:1', '4:5'];
const DURATION_CYCLE = [30, 60, 90, 120, 180];
const LANG_CYCLE = ['ne', 'en'];
const VOICE_CYCLE_BY_LANG = {
  ne: [
    'piper-kala',
    'piper-kala-barsha',
    'piper-chitwan',
    'piper-seto-bagh',
    'ne-NP-SagarNeural',
    'ne-NP-HemkalaNeural',
  ],
  en: [
    'en-US-AndrewNeural',
    'en-US-AriaNeural',
    'en-US-BrianNeural',
    'en-US-EmmaNeural',
    'en-GB-RyanNeural',
    'en-AU-NatashaNeural',
  ],
};
const STYLE_CYCLE = [
  'auto',
  'chalkboard-lecture',
  'infographic-magazine',
  'editorial-sketch',
  'blueprint-architect',
  'comic-storyboard',
  'mindmap-organic',
];
const TONE_CYCLE = [
  'youtube-storyteller',
  'high-energy-breakdown',
  'deep-educator',
  'executive-brief',
  'witty-sketch',
];

const SHORT_STYLE_LABELS = {
  auto: 'Auto',
  'chalkboard-lecture': 'Midnight',
  'infographic-magazine': 'Magazine',
  'editorial-sketch': 'Sketch',
  'blueprint-architect': 'Blueprint',
  'comic-storyboard': 'Comic',
  'mindmap-organic': 'Emerald',
};

const SHORT_TONE_LABELS = {
  'youtube-storyteller': 'Explainer',
  'high-energy-breakdown': 'Viral Punch',
  'deep-educator': 'Educator',
  'executive-brief': 'Executive',
  'witty-sketch': 'Witty',
};

const SHORT_VOICE_LABELS = {
  'piper-kala': 'Kala 🇳🇵',
  'piper-kala-barsha': 'Barsha 🇳🇵',
  'piper-chitwan': 'Chitwan 🇳🇵',
  'piper-seto-bagh': 'SetoBagh 🇳🇵',
  'ne-NP-SagarNeural': 'Sagar 🇳🇵',
  'ne-NP-HemkalaNeural': 'Hemkala 🇳🇵',
  'en-US-AndrewNeural': 'Andrew 🇺🇸',
  'en-US-AriaNeural': 'Aria 🇺🇸',
  'en-US-BrianNeural': 'Brian 🇺🇸',
  'en-US-EmmaNeural': 'Emma 🇺🇸',
  'en-GB-RyanNeural': 'Ryan 🇬🇧',
  'en-AU-NatashaNeural': 'Natasha 🇦🇺',
};

function nextInCycle(arr, current) {
  const idx = arr.indexOf(current);
  return arr[(idx + 1) % arr.length];
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function tgApi(env, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

function cleanRepoSlug(raw) {
  return String(raw || '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
}

async function dispatchGitHub(env, eventType, clientPayload) {
  const repo = cleanRepoSlug(env.GITHUB_REPO);
  const res = await fetch(`https://api.github.com/repos/${repo}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_PAT}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'whiteboard-engine-tg-bridge/1.1',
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

/**
 * Loads the target channel's saved defaults from GitHub channels/<id>/channel.json
 * (also resolves channel by telegramTopicId if @channel wasn't explicitly typed!).
 */
async function fetchChannelDefaults(env, channelId, threadId) {
  const fallback = {
    channelId: channelId || '',
    videoType: 'kinetic-info',
    videoFormat: '9:16',
    duration: 60,
    language: 'ne',
    voice: 'piper-kala',
    style: 'chalkboard-lecture',
    tone: 'youtube-storyteller',
    media: 'on',
  };

  const repo = cleanRepoSlug(env.GITHUB_REPO);
  if (!repo) return fallback;

  const ghHeaders = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'whiteboard-engine-tg-bridge/1.1',
    ...(env.GITHUB_PAT ? { Authorization: `Bearer ${env.GITHUB_PAT}` } : {}),
  };

  const loadOne = async (id) => {
    const res = await fetch(
      `https://raw.githubusercontent.com/${repo}/main/channels/${encodeURIComponent(id)}/channel.json`,
      { headers: { 'User-Agent': 'whiteboard-engine-tg-bridge/1.1' } },
    );
    if (!res.ok) return null;
    return res.json().catch(() => null);
  };

  try {
    let cfg = null;
    if (channelId) {
      cfg = await loadOne(channelId);
    } else if (threadId > 0) {
      const listRes = await fetch(`https://api.github.com/repos/${repo}/contents/channels`, {
        headers: ghHeaders,
      });
      if (listRes.ok) {
        const dirs = (await listRes.json()).filter((d) => d.type === 'dir');
        const configs = await Promise.all(dirs.map((d) => loadOne(d.name)));
        cfg = configs.find((c) => c && Number(c.telegramTopicId) === Number(threadId)) || null;
      }
    }

    if (!cfg) return fallback;
    const lang = cfg.video?.language === 'en' ? 'en' : 'ne';
    const voiceDefault = lang === 'ne' ? 'piper-kala' : 'en-US-AndrewNeural';
    return {
      channelId: cfg.id || channelId || '',
      videoType: TYPE_CYCLE.includes(cfg.video?.videoType) ? cfg.video.videoType : 'kinetic-info',
      videoFormat: FORMAT_CYCLE.includes(cfg.video?.videoFormat) ? cfg.video.videoFormat : '9:16',
      duration: Number(cfg.video?.targetDurationSec) || 60,
      language: lang,
      voice: cfg.video?.ttsVoice || voiceDefault,
      style: STYLE_CYCLE.includes(cfg.video?.presentationStyle) ? cfg.video.presentationStyle : 'auto',
      tone: TONE_CYCLE.includes(cfg.promptTuning?.tonePreset)
        ? cfg.promptTuning.tonePreset
        : 'youtube-storyteller',
      media: cfg.video?.allowOpenMedia === false ? 'off' : 'on',
    };
  } catch {
    return fallback;
  }
}

export function renderControlCard(state) {
  const chDisplay = state.channelId ? `@${state.channelId}` : `topic:${state.threadId}`;
  const html = [
    `<b>🎛️ Video Controls</b>`,
    `<b>Channel:</b> <code>${escapeHtml(chDisplay)}</code> | <b>Mode:</b> <code>${escapeHtml(state.cmd)}</code>`,
    `<b>Type:</b> <code>${escapeHtml(state.videoType)}</code> | <b>Ratio:</b> <code>${escapeHtml(state.videoFormat)}</code> | <b>Length:</b> <code>${state.duration}s</code>`,
    `<b>Lang:</b> <code>${escapeHtml(state.language)}</code> | <b>Voice:</b> <code>${escapeHtml(state.voice)}</code>`,
    `<b>Style:</b> <code>${escapeHtml(state.style)}</code> | <b>Tone:</b> <code>${escapeHtml(state.tone)}</code>`,
    `<b>Open Media:</b> <code>${escapeHtml(state.media)}</code>`,
    `<b>Input:</b>`,
    escapeHtml(state.content.slice(0, 3200)),
  ].join('\n');

  const typeLabel = state.videoType === 'whiteboard' ? '✏️ Whiteboard' : '⚡ Kinetic';
  const voiceLabel = SHORT_VOICE_LABELS[state.voice] || state.voice.slice(0, 12);
  const styleLabel = SHORT_STYLE_LABELS[state.style] || state.style;
  const toneLabel = SHORT_TONE_LABELS[state.tone] || state.tone;

  const replyMarkup = {
    inline_keyboard: [
      [
        { text: `${typeLabel} ↻`, callback_data: 'ctrl:type' },
        { text: `📐 ${state.videoFormat} ↻`, callback_data: 'ctrl:fmt' },
      ],
      [
        { text: `⏱ ${state.duration}s ↻`, callback_data: 'ctrl:dur' },
        { text: `🌐 ${state.language.toUpperCase()} ↻`, callback_data: 'ctrl:lang' },
      ],
      [
        { text: `🎙 ${voiceLabel} ↻`, callback_data: 'ctrl:voice' },
        { text: `🎨 ${styleLabel} ↻`, callback_data: 'ctrl:style' },
      ],
      [
        { text: `🎭 ${toneLabel} ↻`, callback_data: 'ctrl:tone' },
        { text: `🌐 Media: ${state.media.toUpperCase()} ↻`, callback_data: 'ctrl:media' },
      ],
      [
        { text: '🚀 Generate Now', callback_data: 'ctrl:go' },
        { text: '✕ Cancel', callback_data: 'ctrl:cancel' },
      ],
    ],
  };

  return { html, replyMarkup };
}

export function parseControlCard(plainText, fallbackThreadId = 0) {
  const txt = String(plainText || '');
  const pick = (re, def = '') => {
    const m = re.exec(txt);
    return m ? m[1].trim() : def;
  };
  const chRaw = pick(/Channel:\s*([^\s|]+)/i, '');
  let channelId = '';
  let threadId = fallbackThreadId;
  if (chRaw.startsWith('@')) channelId = chRaw.slice(1).toLowerCase();
  else if (chRaw.startsWith('topic:')) threadId = Number.parseInt(chRaw.slice(6), 10) || fallbackThreadId;

  const inputIdx = txt.indexOf('Input:\n');
  const content = inputIdx >= 0 ? txt.slice(inputIdx + 'Input:\n'.length).trim() : '';

  return {
    channelId,
    threadId,
    cmd: pick(/Mode:\s*([a-z]+)/i, 'make').toLowerCase(),
    videoType: pick(/Type:\s*([a-z-]+)/i, 'kinetic-info'),
    videoFormat: pick(/Ratio:\s*([0-9:]+)/i, '9:16'),
    duration: Number.parseInt(pick(/Length:\s*(\d+)s/i, '60'), 10) || 60,
    language: pick(/Lang:\s*([a-z]+)/i, 'ne').toLowerCase(),
    voice: pick(/Voice:\s*([^\s|]+)/i, 'piper-kala'),
    style: pick(/Style:\s*([a-z-]+)/i, 'auto'),
    tone: pick(/Tone:\s*([a-z-]+)/i, 'youtube-storyteller'),
    media: pick(/Open Media:\s*(on|off)/i, 'on').toLowerCase(),
    content,
  };
}

export function applyControlCycle(state, action) {
  const next = { ...state };
  if (action === 'type') {
    next.videoType = nextInCycle(TYPE_CYCLE, state.videoType);
  } else if (action === 'fmt') {
    next.videoFormat = nextInCycle(FORMAT_CYCLE, state.videoFormat);
  } else if (action === 'dur') {
    next.duration = nextInCycle(DURATION_CYCLE, state.duration);
  } else if (action === 'lang') {
    next.language = nextInCycle(LANG_CYCLE, state.language);
    // Keep voice aligned with the newly toggled language
    const pool = VOICE_CYCLE_BY_LANG[next.language] || VOICE_CYCLE_BY_LANG.en;
    next.voice = pool[0];
  } else if (action === 'voice') {
    const pool = VOICE_CYCLE_BY_LANG[state.language] || VOICE_CYCLE_BY_LANG.en;
    next.voice = nextInCycle(pool, state.voice);
  } else if (action === 'style') {
    next.style = nextInCycle(STYLE_CYCLE, state.style);
  } else if (action === 'tone') {
    next.tone = nextInCycle(TONE_CYCLE, state.tone);
  } else if (action === 'media') {
    next.media = state.media === 'on' ? 'off' : 'on';
  }
  return next;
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

    const expectedSecret = (env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    const gotSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
    if (expectedSecret && gotSecret !== expectedSecret) {
      return new Response('Unauthorized', { status: 401 });
    }

    const update = await request.json().catch(() => null);
    if (!update) return new Response('Bad Request', { status: 400 });

    // ── 1. Inline Button Callbacks (Control Card + Publish Approval) ──
    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message?.chat?.id;
      const messageId = cq.message?.message_id;
      const threadId = cq.message?.message_thread_id || 0;
      if (!isAllowedChat(env, chatId)) {
        return new Response('Forbidden', { status: 200 });
      }
      const data = String(cq.data || '');
      const parts = data.split(':');

      try {
        // 1A. Pre-Generation Interactive Control Card buttons
        if (parts[0] === 'ctrl' && parts.length >= 2) {
          const action = parts[1];
          const current = parseControlCard(cq.message?.text || '', threadId);

          if (action === 'cancel') {
            await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Cancelled' });
            await tgApi(env, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: '✕ <i>Video generation cancelled.</i>',
              parse_mode: 'HTML',
            });
            return new Response('OK', { status: 200 });
          }

          if (action === 'go') {
            await tgApi(env, 'answerCallbackQuery', {
              callback_query_id: cq.id,
              text: '🚀 Launching GitHub Actions render…',
            });
            const payload = {
              channelId: current.channelId,
              telegramTopicId: current.threadId || threadId || undefined,
              topic: current.cmd === 'make' ? current.content : undefined,
              youtube: current.cmd === 'yt' ? current.content : undefined,
              script: current.cmd === 'script' ? current.content : undefined,
              videoType: current.videoType,
              videoFormat: current.videoFormat,
              targetDurationSec: String(current.duration),
              language: current.language,
              ttsVoice: current.voice,
              presentationStyle: current.style,
              tonePreset: current.tone,
              allowOpenMedia: current.media === 'on' ? 'true' : 'false',
            };
            await dispatchGitHub(env, 'telegram_generate', payload);
            await tgApi(env, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: [
                `<b>⏳ Generating Video on GitHub Actions…</b>`,
                `<b>Channel:</b> <code>${escapeHtml(current.channelId ? '@' + current.channelId : 'topic #' + (current.threadId || threadId))}</code>`,
                `<b>Settings:</b> <code>${escapeHtml(current.videoType)}</code> • <code>${escapeHtml(current.videoFormat)}</code> • <code>${current.duration}s</code> • <code>${escapeHtml(current.language.toUpperCase())}</code> • <code>${escapeHtml(current.voice)}</code> • <code>${escapeHtml(current.style)}</code> • <code>${escapeHtml(current.tone)}</code>`,
                `<b>Input:</b> ${escapeHtml(current.content.slice(0, 260))}`,
                ``,
                `<i>Your rendered MP4 + publish buttons will arrive here in ~2–3 minutes.</i>`,
              ].join('\n'),
              parse_mode: 'HTML',
            });
            return new Response('OK', { status: 200 });
          }

          // Toggle / cycle one setting in place (<200ms!)
          const updated = applyControlCycle(current, action);
          const { html, replyMarkup } = renderControlCard(updated);
          await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id });
          await tgApi(env, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: html,
            parse_mode: 'HTML',
            reply_markup: replyMarkup,
          });
          return new Response('OK', { status: 200 });
        }

        // 1B. Post-Generation Publish Approval buttons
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

    const reply = (html, replyMarkup) =>
      tgApi(env, 'sendMessage', {
        chat_id: chatId,
        ...(threadId ? { message_thread_id: threadId } : {}),
        text: html,
        parse_mode: 'HTML',
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });

    if (text === '/help' || text === '/start') {
      await reply(
        [
          `<b>🎬 Whiteboard Engine Autonomous Bot</b>`,
          ``,
          `<b>Interactive Controls (opens 1-card Style &amp; Settings picker before rendering):</b>`,
          `• <code>/make [@channel] Your topic here</code>`,
          `• <code>/yt [@channel] https://youtube.com/...</code>`,
          `• <code>/script [@channel] Full spoken script...</code>`,
          ``,
          `<b>Instant Zero-Tap Shortcuts (uses channel defaults immediately):</b>`,
          `• <code>/fast [@channel] Your topic here</code>`,
          `• <code>/run [@channel]</code> — Pull next fresh story from API/RSS feed`,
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
      // Interactive 1-Card Cycling Control Panel for /make, /yt, /script
      if (cmd === 'make' || cmd === 'yt' || cmd === 'script') {
        const { channelId, rest } = parseChannelAndRest(rawArgs);
        if (!channelId && !threadId) {
          await reply('Please specify <code>@channel-id</code> (or send inside a configured Forum Topic).');
          return new Response('OK', { status: 200 });
        }
        if (!rest) {
          await reply(`Please include a ${cmd === 'yt' ? 'YouTube URL' : cmd === 'script' ? 'script' : 'topic'} after <code>/${cmd}</code>.`);
          return new Response('OK', { status: 200 });
        }

        const defaults = await fetchChannelDefaults(env, channelId, threadId);
        const cardState = {
          ...defaults,
          channelId: defaults.channelId || channelId,
          threadId,
          cmd,
          content: rest,
        };
        const { html, replyMarkup } = renderControlCard(cardState);
        await reply(html, replyMarkup);
      } else if (cmd === 'fast' || cmd === 'run') {
        // Instant zero-tap bypass using channel defaults
        const { channelId, rest } = parseChannelAndRest(rawArgs);
        if (!channelId && !threadId) {
          await reply('Please specify <code>@channel-id</code> (or send inside a configured Forum Topic).');
          return new Response('OK', { status: 200 });
        }
        if (cmd === 'fast' && !rest) {
          await reply('Usage: <code>/fast [@channel] Your topic here</code>');
          return new Response('OK', { status: 200 });
        }

        const payload = {
          channelId,
          telegramTopicId: threadId || undefined,
          topic: cmd === 'fast' ? rest : undefined,
        };
        await dispatchGitHub(env, 'telegram_generate', payload);
        await reply(
          `⏳ Queued instant <b>/${cmd}</b> for <code>${channelId ? '@' + channelId : 'topic #' + threadId}</code> using channel defaults. Your rendered MP4 will arrive in ~2–3 minutes!`,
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
