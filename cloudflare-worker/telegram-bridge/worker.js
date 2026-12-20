/**
 * Zero-Cost Cloudflare Worker: Conversational Telegram Video Studio -> GitHub Actions Bridge
 *
 * Interactive Conversational Flow (powered by free Cloudflare KV `WIZARD_KV`):
 *   1. User sends `/start` (or `/start @channel-id` in DM)
 *   2. Bot asks for the Topic / Title (or YouTube link / Exact Script)
 *   3. User replies with plain text -> Bot shows all 8 interactive controls + Per-Topic Prompt:
 *        1. Style (Whiteboard vs Big Text + Theme)
 *        2. Source Mode (AI Writing / Exact Script / YouTube Video)
 *        3. Language (Nepali vs English)
 *        4. Video Format (9:16 / 16:9 / 1:1 / 4:5 / 4:3)
 *        5. Length (30s / 60s / 90s / 120s / 180s)
 *        6. Quality (15fps Fast / 24fps Cinema / 30fps HD)
 *        7. Voice Model (Local Nepali Free / Edge Neural / Gemini TTS / OpenAI TTS)
 *        8. Narrator Voice (auto-matched to Voice Model & Language!)
 *        + Per-Topic Prompt (`📝 Set Topic Prompt` or `/prompt ...` — used for THIS video ONLY!)
 *   4. User sends `/make` (or taps `🚀 Generate (/make)`) -> fires GitHub Actions & clears session!
 *   5. For the next video, send `/start` again!
 */

const TYPE_CYCLE = ['kinetic-info', 'whiteboard'];
const SOURCE_MODE_CYCLE = ['ai', 'script', 'youtube'];
const LANG_CYCLE = ['ne', 'en'];
const FORMAT_CYCLE = ['9:16', '16:9', '1:1', '4:5', '4:3'];
const DURATION_CYCLE = [30, 60, 90, 120, 180];
const FPS_CYCLE = [15, 24, 30];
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

const PROVIDER_CYCLE_BY_LANG = {
  ne: ['local-nepali', 'edge', 'gemini', 'openai'],
  en: ['edge', 'gemini', 'openai'],
};

const VOICES_BY_PROVIDER_AND_LANG = {
  'local-nepali': {
    ne: ['piper-kala', 'piper-kala-barsha', 'piper-chitwan', 'piper-seto-bagh', 'piper-google-0', 'piper-google-1'],
    en: ['piper-kala', 'piper-chitwan'],
  },
  edge: {
    ne: ['ne-NP-SagarNeural', 'ne-NP-HemkalaNeural'],
    en: [
      'en-US-AndrewNeural',
      'en-US-AriaNeural',
      'en-US-BrianNeural',
      'en-US-EmmaNeural',
      'en-GB-RyanNeural',
      'en-AU-NatashaNeural',
    ],
  },
  gemini: {
    ne: ['Puck', 'Kore', 'Charon', 'Orus', 'Aoede', 'Fenrir', 'Zephyr', 'Sulafat'],
    en: ['Puck', 'Kore', 'Charon', 'Orus', 'Aoede', 'Fenrir', 'Zephyr', 'Sulafat'],
  },
  openai: {
    ne: ['onyx', 'nova', 'alloy', 'echo', 'fable', 'shimmer'],
    en: ['onyx', 'nova', 'alloy', 'echo', 'fable', 'shimmer'],
  },
};

const SOURCE_LABELS = {
  ai: '🤖 AI Writing',
  script: '📜 Exact Script',
  youtube: '▶️ YouTube Video',
};

const PROVIDER_LABELS = {
  'local-nepali': 'Local NE (Free)',
  edge: 'Edge Neural (Free)',
  gemini: 'Gemini TTS',
  openai: 'OpenAI TTS',
};

const QUALITY_LABELS = {
  15: '15fps (Fast)',
  24: '24fps (Cinema)',
  30: '30fps (HD)',
};

const SHORT_STYLE_LABELS = {
  auto: 'Auto',
  'chalkboard-lecture': 'Midnight',
  'infographic-magazine': 'Magazine',
  'editorial-sketch': 'Sketch',
  'blueprint-architect': 'Blueprint',
  'comic-storyboard': 'Comic',
  'mindmap-organic': 'Emerald',
};

const SHORT_VOICE_LABELS = {
  'piper-kala': 'Kala 🇳🇵',
  'piper-kala-barsha': 'Barsha 🇳🇵',
  'piper-chitwan': 'Chitwan 🇳🇵',
  'piper-seto-bagh': 'SetoBagh 🇳🇵',
  'piper-google-0': 'Google-0 🇳🇵',
  'piper-google-1': 'Google-1 🇳🇵',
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

function getVoicePool(provider, language) {
  const lang = language === 'en' ? 'en' : 'ne';
  const byProv = VOICES_BY_PROVIDER_AND_LANG[provider] || VOICES_BY_PROVIDER_AND_LANG.edge;
  return byProv[lang] || byProv.en || ['en-US-AndrewNeural'];
}

function isYouTubeUrl(text) {
  return /https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)[^\s]+/i.test(text || '');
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
      'User-Agent': 'whiteboard-engine-tg-bridge/2.0',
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

// ── Session Storage (Free Cloudflare KV `WIZARD_KV`) ────────────────
function sessionKey(chatId, threadId) {
  return `wiz:${chatId}:${threadId || 0}`;
}

async function loadSession(env, chatId, threadId) {
  if (!env.WIZARD_KV) return null;
  const raw = await env.WIZARD_KV.get(sessionKey(chatId, threadId));
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function saveSession(env, chatId, threadId, session) {
  if (!env.WIZARD_KV) return false;
  await env.WIZARD_KV.put(sessionKey(chatId, threadId), JSON.stringify(session), {
    expirationTtl: 60 * 60 * 24, // auto-expire unused drafts after 24h
  });
  return true;
}

async function clearSession(env, chatId, threadId) {
  if (!env.WIZARD_KV) return;
  await env.WIZARD_KV.delete(sessionKey(chatId, threadId));
}

/**
 * Loads the channel's defaults from GitHub channels/<id>/channel.json.
 */
async function fetchChannelDefaults(env, channelId, threadId) {
  const fallback = {
    channelId: channelId || '',
    videoType: 'kinetic-info',
    sourceMode: 'ai',
    language: 'ne',
    videoFormat: '9:16',
    duration: 60,
    fps: 24,
    ttsProvider: 'local-nepali',
    voice: 'piper-kala',
    style: 'chalkboard-lecture',
    tone: 'youtube-storyteller',
    media: 'on',
    customPrompt: '',
  };

  const repo = cleanRepoSlug(env.GITHUB_REPO);
  if (!repo) return fallback;

  const ghHeaders = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'whiteboard-engine-tg-bridge/2.0',
    ...(env.GITHUB_PAT ? { Authorization: `Bearer ${env.GITHUB_PAT}` } : {}),
  };

  const loadOne = async (id) => {
    const res = await fetch(
      `https://raw.githubusercontent.com/${repo}/main/channels/${encodeURIComponent(id)}/channel.json`,
      { headers: { 'User-Agent': 'whiteboard-engine-tg-bridge/2.0' } },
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
    const allowedProvs = PROVIDER_CYCLE_BY_LANG[lang];
    let prov = cfg.video?.ttsProvider || (lang === 'ne' ? 'local-nepali' : 'edge');
    if (!allowedProvs.includes(prov)) prov = allowedProvs[0];
    const pool = getVoicePool(prov, lang);
    const voice = cfg.video?.ttsVoice && pool.includes(cfg.video.ttsVoice) ? cfg.video.ttsVoice : pool[0];
    const fps = FPS_CYCLE.includes(Number(cfg.video?.fps)) ? Number(cfg.video.fps) : 24;

    return {
      channelId: cfg.id || channelId || '',
      videoType: TYPE_CYCLE.includes(cfg.video?.videoType) ? cfg.video.videoType : 'kinetic-info',
      sourceMode: 'ai',
      language: lang,
      videoFormat: FORMAT_CYCLE.includes(cfg.video?.videoFormat) ? cfg.video.videoFormat : '9:16',
      duration: Number(cfg.video?.targetDurationSec) || 60,
      fps,
      ttsProvider: prov,
      voice,
      style: STYLE_CYCLE.includes(cfg.video?.presentationStyle) ? cfg.video.presentationStyle : 'auto',
      tone: TONE_CYCLE.includes(cfg.promptTuning?.tonePreset)
        ? cfg.promptTuning.tonePreset
        : 'youtube-storyteller',
      media: cfg.video?.allowOpenMedia === false ? 'off' : 'on',
      customPrompt: '',
    };
  } catch {
    return fallback;
  }
}

export function renderWizardCard(s) {
  const chDisplay = s.channelId ? `@${s.channelId}` : `topic:${s.threadId}`;
  const typeDisplay = s.videoType === 'whiteboard' ? 'Whiteboard Sketch' : 'Big Text (Kinetic Info)';
  const srcDisplay = SOURCE_LABELS[s.sourceMode] || s.sourceMode;
  const provDisplay = PROVIDER_LABELS[s.ttsProvider] || s.ttsProvider;
  const qualDisplay = QUALITY_LABELS[s.fps] || `${s.fps}fps`;
  const styleDisplay = SHORT_STYLE_LABELS[s.style] || s.style;
  const voiceDisplay = SHORT_VOICE_LABELS[s.voice] || s.voice;

  const lines = [
    `<b>🎬 Video Studio Setup</b> (<code>${escapeHtml(chDisplay)}</code>)`,
    ``,
    `<b>1. Style:</b> <code>${escapeHtml(typeDisplay)}</code> • Theme: <code>${escapeHtml(styleDisplay)}</code>`,
    `<b>2. Input Mode:</b> <code>${escapeHtml(srcDisplay)}</code>`,
    `<b>3. Language:</b> <code>${escapeHtml(s.language === 'ne' ? 'नेपाली (NE)' : 'English (EN)')}</code>`,
    `<b>4. Format:</b> <code>${escapeHtml(s.videoFormat)}</code> | <b>5. Length:</b> <code>${s.duration}s</code>`,
    `<b>6. Quality:</b> <code>${escapeHtml(qualDisplay)}</code>`,
    `<b>7. Voice Model:</b> <code>${escapeHtml(provDisplay)}</code>`,
    `<b>8. Narrator Voice:</b> <code>${escapeHtml(voiceDisplay)}</code>`,
    `<b>📝 Topic Prompt (this video only):</b> ${s.customPrompt ? `<code>${escapeHtml(s.customPrompt.slice(0, 260))}</code>` : '<i>None (tap button or send /prompt …)</i>'}`,
    ``,
    `<b>📌 Topic / Input:</b>`,
    escapeHtml((s.content || '').slice(0, 1200)),
    ``,
    `<i>Tap any button to adjust, then send <b>/make</b> (or tap 🚀 Generate) to create!</i>`,
  ];

  const replyMarkup = {
    inline_keyboard: [
      [
        { text: `1. ${s.videoType === 'whiteboard' ? '✏️ Whiteboard' : '⚡ Big Text'} ↻`, callback_data: 'wiz:vtype' },
        { text: `🎨 ${styleDisplay} ↻`, callback_data: 'wiz:style' },
      ],
      [
        { text: `2. ${srcDisplay} ↻`, callback_data: 'wiz:src' },
        { text: `3. ${s.language === 'ne' ? '🇳🇵 Nepali' : '🇺🇸 English'} ↻`, callback_data: 'wiz:lang' },
      ],
      [
        { text: `4. 📐 ${s.videoFormat} ↻`, callback_data: 'wiz:fmt' },
        { text: `5. ⏱ ${s.duration}s ↻`, callback_data: 'wiz:dur' },
      ],
      [
        { text: `6. 🎞 ${s.fps}fps ↻`, callback_data: 'wiz:fps' },
        { text: `7. 🔊 ${provDisplay} ↻`, callback_data: 'wiz:provider' },
      ],
      [
        { text: `8. 🎙 ${voiceDisplay} ↻`, callback_data: 'wiz:voice' },
        { text: `🌐 Media: ${s.media.toUpperCase()} ↻`, callback_data: 'wiz:media' },
      ],
      [
        { text: s.customPrompt ? '📝 Edit Topic Prompt' : '📝 Set Topic Prompt', callback_data: 'wiz:prompt' },
        { text: '✏️ Change Topic', callback_data: 'wiz:input' },
      ],
      [
        { text: '🚀 Generate (/make)', callback_data: 'wiz:go' },
        { text: '✕ Cancel', callback_data: 'wiz:cancel' },
      ],
    ],
  };

  return { html: lines.join('\n'), replyMarkup };
}

export function applyWizardCycle(session, action) {
  const next = { ...session };
  if (action === 'vtype') {
    next.videoType = nextInCycle(TYPE_CYCLE, session.videoType);
  } else if (action === 'style') {
    next.style = nextInCycle(STYLE_CYCLE, session.style);
  } else if (action === 'src') {
    next.sourceMode = nextInCycle(SOURCE_MODE_CYCLE, session.sourceMode);
  } else if (action === 'lang') {
    next.language = nextInCycle(LANG_CYCLE, session.language);
    const provs = PROVIDER_CYCLE_BY_LANG[next.language];
    next.ttsProvider = provs[0];
    next.voice = getVoicePool(next.ttsProvider, next.language)[0];
  } else if (action === 'fmt') {
    next.videoFormat = nextInCycle(FORMAT_CYCLE, session.videoFormat);
  } else if (action === 'dur') {
    next.duration = nextInCycle(DURATION_CYCLE, session.duration);
  } else if (action === 'fps') {
    next.fps = nextInCycle(FPS_CYCLE, Number(session.fps) || 24);
  } else if (action === 'provider') {
    const provs = PROVIDER_CYCLE_BY_LANG[session.language] || PROVIDER_CYCLE_BY_LANG.en;
    next.ttsProvider = nextInCycle(provs, session.ttsProvider);
    next.voice = getVoicePool(next.ttsProvider, session.language)[0];
  } else if (action === 'voice') {
    const pool = getVoicePool(session.ttsProvider, session.language);
    next.voice = nextInCycle(pool, session.voice);
  } else if (action === 'media') {
    next.media = session.media === 'on' ? 'off' : 'on';
  }
  return next;
}

export function buildGitHubPayloadFromSession(s) {
  const content = (s.content || '').trim();
  const isYt = s.sourceMode === 'youtube' || (s.sourceMode === 'ai' && isYouTubeUrl(content));
  const isScript = s.sourceMode === 'script';
  return {
    channelId: s.channelId || '',
    telegramTopicId: s.threadId || undefined,
    topic: !isYt && !isScript ? content : undefined,
    script: isScript ? content : undefined,
    youtube: isYt ? content : undefined,
    videoType: s.videoType,
    videoFormat: s.videoFormat,
    targetDurationSec: String(s.duration),
    fps: String(s.fps || 24),
    language: s.language,
    ttsProvider: s.ttsProvider,
    ttsVoice: s.voice,
    presentationStyle: s.style,
    tonePreset: s.tone || 'youtube-storyteller',
    customPrompt: s.customPrompt || undefined,
    allowOpenMedia: s.media === 'off' ? 'false' : 'true',
  };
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

async function launchWizardGeneration(env, chatId, threadId, session) {
  if (!session || !session.content?.trim()) {
    throw new Error('No topic/script set yet. Send /start first and enter your topic!');
  }
  const payload = buildGitHubPayloadFromSession(session);
  await dispatchGitHub(env, 'telegram_generate', payload);

  const summaryHtml = [
    `<b>⏳ Generating Your Video on GitHub Actions…</b>`,
    `<b>Channel:</b> <code>${escapeHtml(session.channelId ? '@' + session.channelId : 'topic #' + (session.threadId || threadId))}</code>`,
    `<b>1–6:</b> <code>${escapeHtml(session.videoType)}</code> • <code>${escapeHtml(session.sourceMode)}</code> • <code>${escapeHtml(session.language.toUpperCase())}</code> • <code>${escapeHtml(session.videoFormat)}</code> • <code>${session.duration}s</code> • <code>${session.fps}fps</code>`,
    `<b>7–8:</b> <code>${escapeHtml(session.ttsProvider)}</code> / <code>${escapeHtml(session.voice)}</code> • Theme: <code>${escapeHtml(session.style)}</code>`,
    session.customPrompt
      ? `<b>📝 Topic Prompt:</b> <code>${escapeHtml(session.customPrompt.slice(0, 200))}</code>`
      : '',
    `<b>Input:</b> ${escapeHtml(session.content.slice(0, 260))}`,
    ``,
    `<i>Your finished MP4 + publish buttons will arrive here in ~2–3 minutes. Send <b>/start</b> anytime to begin your next video!</i>`,
  ]
    .filter(Boolean)
    .join('\n');

  if (session.cardMessageId) {
    await tgApi(env, 'editMessageText', {
      chat_id: chatId,
      message_id: session.cardMessageId,
      text: summaryHtml,
      parse_mode: 'HTML',
    });
  } else {
    await tgApi(env, 'sendMessage', {
      chat_id: chatId,
      ...(threadId ? { message_thread_id: threadId } : {}),
      text: summaryHtml,
      parse_mode: 'HTML',
    });
  }

  await clearSession(env, chatId, threadId);
}

export default {
  async fetch(request, env) {
    const reqUrl = new URL(request.url);

    // 1-click webhook registration via Cloudflare Edge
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
      return new Response(
        `whiteboard-engine Telegram Bridge v2 OK (KV=${env.WIZARD_KV ? 'connected' : 'unbound'})`,
        { status: 200 },
      );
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

    // ── 1. Inline Button Callbacks (Wizard Controls + Publish Approvals) ──
    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message?.chat?.id;
      const messageId = cq.message?.message_id;
      const threadId = cq.message?.message_thread_id || 0;
      if (!isAllowedChat(env, chatId)) return new Response('Forbidden', { status: 200 });

      const data = String(cq.data || '');
      const parts = data.split(':');

      try {
        // 1A. Conversational Wizard Controls
        if (parts[0] === 'wiz' && parts.length >= 2) {
          const action = parts[1];
          const session = await loadSession(env, chatId, threadId);

          if (action === 'cancel') {
            await clearSession(env, chatId, threadId);
            await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Cancelled' });
            await tgApi(env, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: '✕ <i>Video session cancelled. Send <b>/start</b> when ready for a new video.</i>',
              parse_mode: 'HTML',
            });
            return new Response('OK', { status: 200 });
          }

          if (!session) {
            await tgApi(env, 'answerCallbackQuery', {
              callback_query_id: cq.id,
              text: 'Session expired — send /start to begin a new video!',
              show_alert: true,
            });
            return new Response('OK', { status: 200 });
          }

          if (action === 'go') {
            await tgApi(env, 'answerCallbackQuery', {
              callback_query_id: cq.id,
              text: '🚀 Launching GitHub Actions render…',
            });
            session.cardMessageId = messageId;
            await launchWizardGeneration(env, chatId, threadId, session);
            return new Response('OK', { status: 200 });
          }

          if (action === 'prompt') {
            session.step = 'awaiting_prompt';
            session.cardMessageId = messageId;
            await saveSession(env, chatId, threadId, session);
            await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id });
            await tgApi(env, 'sendMessage', {
              chat_id: chatId,
              ...(threadId ? { message_thread_id: threadId } : {}),
              text: `📝 <b>Send your custom prompt for THIS video only</b>\n<i>(Example: "Focus on youth job impact, use a sharp news hook, include a comparison chart")</i>\n\nSend <code>/clearprompt</code> to remove it.`,
              parse_mode: 'HTML',
            });
            return new Response('OK', { status: 200 });
          }

          if (action === 'input') {
            session.step = 'awaiting_input';
            session.cardMessageId = messageId;
            await saveSession(env, chatId, threadId, session);
            await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id });
            await tgApi(env, 'sendMessage', {
              chat_id: chatId,
              ...(threadId ? { message_thread_id: threadId } : {}),
              text: `✏️ <b>Send your updated Topic / Title, YouTube link, or Full Script now:</b>`,
              parse_mode: 'HTML',
            });
            return new Response('OK', { status: 200 });
          }

          // Cycle one of the 8 controls & update card in place
          const updated = applyWizardCycle(session, action);
          updated.cardMessageId = messageId;
          await saveSession(env, chatId, threadId, updated);
          const { html, replyMarkup } = renderWizardCard(updated);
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

        // 1B. Post-Generation Publish Approval Buttons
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

    // ── 2. Text Messages (Conversational Wizard + Direct Commands) ──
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

    if (!isAllowedChat(env, chatId)) return new Response('OK', { status: 200 });

    const reply = (html, replyMarkup) =>
      tgApi(env, 'sendMessage', {
        chat_id: chatId,
        ...(threadId ? { message_thread_id: threadId } : {}),
        text: html,
        parse_mode: 'HTML',
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });

    const cmdMatch = /^\/([a-z]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i.exec(text);
    const cmd = cmdMatch ? cmdMatch[1].toLowerCase() : '';
    const rawArgs = cmdMatch ? (cmdMatch[2] || '').trim() : '';

    try {
      // 2A. /help
      if (cmd === 'help') {
        await reply(
          [
            `<b>🎬 Whiteboard Engine Video Bot</b>`,
            ``,
            `<b>Guided Flow (Recommended):</b>`,
            `1. Send <code>/start</code> (or <code>/start @channel</code> in DM)`,
            `2. Reply with your <b>Topic / Title</b>, <b>YouTube URL</b>, or <b>Script</b>`,
            `3. Tap the 8 option buttons (Style, Source, Lang, Format, Length, Quality, Voice Model, Narrator Voice) &amp; optional <b>📝 Topic Prompt</b>`,
            `4. Send <code>/make</code> (or tap 🚀 Generate) — then <code>/start</code> for your next video!`,
            ``,
            `<b>Quick Shortcuts:</b>`,
            `• <code>/prompt Your one-off prompt</code> — Set prompt for active video only`,
            `• <code>/fast Your topic</code> — Render immediately using channel defaults`,
            `• <code>/run</code> — Pull next fresh story from channel API/RSS feed`,
            `• <code>/auto on|off</code> — Toggle Autopilot vs 1-Tap Approval`,
            `• <code>/cancel</code> — Cancel current draft`,
          ].join('\n'),
        );
        return new Response('OK', { status: 200 });
      }

      // 2B. /start -> Begin a fresh interactive video builder conversation!
      if (cmd === 'start') {
        if (!env.WIZARD_KV) {
          await reply(
            `⚠️ Conversational <code>/start</code> requires binding free Cloudflare KV <code>WIZARD_KV</code> in <code>wrangler.toml</code> (takes 10s, $0 forever).\nRun: <code>npx wrangler kv namespace create WIZARD_KV</code>, paste the ID into <code>wrangler.toml</code>, and run <code>npx wrangler deploy</code>!`,
          );
          return new Response('OK', { status: 200 });
        }
        const { channelId, rest } = parseChannelAndRest(rawArgs);
        if (!channelId && !threadId) {
          await reply('Please send <code>/start @channel-id</code> (or send <code>/start</code> inside a channel Forum Topic).');
          return new Response('OK', { status: 200 });
        }

        const defaults = await fetchChannelDefaults(env, channelId, threadId);
        const session = {
          ...defaults,
          channelId: defaults.channelId || channelId,
          threadId,
          step: rest ? 'configuring' : 'awaiting_input',
          content: rest || '',
          cardMessageId: null,
        };

        if (rest) {
          if (isYouTubeUrl(rest)) session.sourceMode = 'youtube';
          else if (rest.length > 280) session.sourceMode = 'script';
          const { html, replyMarkup } = renderWizardCard(session);
          const sent = await reply(html, replyMarkup);
          session.cardMessageId = sent?.result?.message_id || null;
          await saveSession(env, chatId, threadId, session);
        } else {
          await saveSession(env, chatId, threadId, session);
          await reply(
            [
              `<b>🎬 New Video Session</b> (<code>${escapeHtml(session.channelId ? '@' + session.channelId : 'topic #' + threadId)}</code>)`,
              ``,
              `<b>Send your Topic / Title</b> (or paste a <b>YouTube URL</b> or <b>Full Script</b>) right now!`,
              `<i>After that, I’ll show all 8 style, format, quality, voice &amp; per-topic prompt controls before you run <code>/make</code>.</i>`,
            ].join('\n'),
          );
        }
        return new Response('OK', { status: 200 });
      }

      // 2C. /cancel
      if (cmd === 'cancel') {
        await clearSession(env, chatId, threadId);
        await reply('✕ Active video draft cleared. Send <code>/start</code> anytime to begin a new one.');
        return new Response('OK', { status: 200 });
      }

      // 2D. /prompt & /clearprompt -> set per-topic custom prompt for THIS video only
      if (cmd === 'prompt' || cmd === 'clearprompt') {
        const session = await loadSession(env, chatId, threadId);
        if (!session) {
          await reply('No active draft yet — send <code>/start</code> first!');
          return new Response('OK', { status: 200 });
        }
        session.customPrompt = cmd === 'clearprompt' ? '' : rawArgs;
        session.step = 'configuring';
        await saveSession(env, chatId, threadId, session);
        const { html, replyMarkup } = renderWizardCard(session);
        if (session.cardMessageId) {
          await tgApi(env, 'editMessageText', {
            chat_id: chatId,
            message_id: session.cardMessageId,
            text: html,
            parse_mode: 'HTML',
            reply_markup: replyMarkup,
          });
          await reply(
            cmd === 'clearprompt'
              ? '🧹 Cleared per-topic prompt. Send <code>/make</code> when ready!'
              : '✅ Saved per-topic prompt for <b>this video only</b>! Send <code>/make</code> (or tap 🚀) to generate.',
          );
        } else {
          const sent = await reply(html, replyMarkup);
          session.cardMessageId = sent?.result?.message_id || null;
          await saveSession(env, chatId, threadId, session);
        }
        return new Response('OK', { status: 200 });
      }

      // 2E. /make -> If active wizard draft exists (no args), launch it! If args given, start card or launch.
      if (cmd === 'make') {
        if (!rawArgs) {
          const session = await loadSession(env, chatId, threadId);
          if (!session || !session.content?.trim()) {
            await reply('Send <code>/start</code> first to enter your topic & choose all 8 options, then send <code>/make</code>!');
            return new Response('OK', { status: 200 });
          }
          await launchWizardGeneration(env, chatId, threadId, session);
          return new Response('OK', { status: 200 });
        }

        // Backwards-compatible `/make [@channel] <topic>` -> opens the 8-option wizard card directly!
        const { channelId, rest } = parseChannelAndRest(rawArgs);
        if (!channelId && !threadId) {
          await reply('Please specify <code>@channel-id</code> or run inside a channel Forum Topic.');
          return new Response('OK', { status: 200 });
        }
        const defaults = await fetchChannelDefaults(env, channelId, threadId);
        const session = {
          ...defaults,
          channelId: defaults.channelId || channelId,
          threadId,
          step: 'configuring',
          content: rest,
          sourceMode: isYouTubeUrl(rest) ? 'youtube' : rest.length > 280 ? 'script' : 'ai',
          cardMessageId: null,
        };
        const { html, replyMarkup } = renderWizardCard(session);
        const sent = await reply(html, replyMarkup);
        session.cardMessageId = sent?.result?.message_id || null;
        await saveSession(env, chatId, threadId, session);
        return new Response('OK', { status: 200 });
      }

      // 2F. /fast & /run -> Instant zero-tap channel defaults bypass
      if (cmd === 'fast' || cmd === 'run') {
        const { channelId, rest } = parseChannelAndRest(rawArgs);
        if (!channelId && !threadId) {
          await reply('Please specify <code>@channel-id</code> (or send inside a configured Forum Topic).');
          return new Response('OK', { status: 200 });
        }
        if (cmd === 'fast' && !rest) {
          await reply('Usage: <code>/fast [@channel] Your topic here</code>');
          return new Response('OK', { status: 200 });
        }
        await dispatchGitHub(env, 'telegram_generate', {
          channelId,
          telegramTopicId: threadId || undefined,
          topic: cmd === 'fast' && !isYouTubeUrl(rest) ? rest : undefined,
          youtube: cmd === 'fast' && isYouTubeUrl(rest) ? rest : undefined,
        });
        await reply(
          `⏳ Queued instant <b>/${cmd}</b> for <code>${channelId ? '@' + channelId : 'topic #' + threadId}</code> using channel defaults. Your rendered MP4 will arrive in ~2–3 minutes!`,
        );
        return new Response('OK', { status: 200 });
      }

      // 2G. /auto on|off
      if (cmd === 'auto') {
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
        return new Response('OK', { status: 200 });
      }

      // 2H. Plain text message (no leading `/`) -> Handle active `/start` conversation steps!
      if (!cmd) {
        const session = await loadSession(env, chatId, threadId);
        if (!session) return new Response('OK', { status: 200 });

        if (session.step === 'awaiting_input') {
          session.content = text;
          if (isYouTubeUrl(text)) session.sourceMode = 'youtube';
          else if (text.length > 280) session.sourceMode = 'script';
          else session.sourceMode = 'ai';
          session.step = 'configuring';

          const { html, replyMarkup } = renderWizardCard(session);
          const sent = await reply(html, replyMarkup);
          session.cardMessageId = sent?.result?.message_id || null;
          await saveSession(env, chatId, threadId, session);
          return new Response('OK', { status: 200 });
        }

        if (session.step === 'awaiting_prompt') {
          session.customPrompt = text;
          session.step = 'configuring';
          await saveSession(env, chatId, threadId, session);

          const { html, replyMarkup } = renderWizardCard(session);
          if (session.cardMessageId) {
            await tgApi(env, 'editMessageText', {
              chat_id: chatId,
              message_id: session.cardMessageId,
              text: html,
              parse_mode: 'HTML',
              reply_markup: replyMarkup,
            });
            await reply('✅ Saved per-topic prompt for <b>this video only</b>! Adjust any buttons above or send <code>/make</code> to generate.');
          } else {
            const sent = await reply(html, replyMarkup);
            session.cardMessageId = sent?.result?.message_id || null;
            await saveSession(env, chatId, threadId, session);
          }
          return new Response('OK', { status: 200 });
        }
      }
    } catch (err) {
      await reply(`⚠️ Error: <code>${escapeHtml(err.message)}</code>`);
    }

    return new Response('OK', { status: 200 });
  },
};
