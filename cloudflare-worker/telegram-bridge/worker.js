/**
 * Zero-Cost Cloudflare Worker: Friendly 2-Level Menu Telegram Video Studio -> GitHub Actions Bridge
 *
 * Interactive Phone-Friendly Flow (powered by free Cloudflare KV `WIZARD_KV`):
 *   1. Send `/start` -> Bot asks for Topic / Title (or YouTube URL / Full Script)
 *   2. Reply with plain text -> Bot shows clean summary card with category buttons
 *   3. Tap ANY setting -> Opens a clean sub-menu showing ALL choices at once with ✓ checkmark!
 *        - 🎨 Style & Theme (Big Text / Whiteboard + 7 Themes + Open Media)
 *        - 📥 Input Mode (AI Writing / Exact Script / YouTube Video)
 *        - 🌐 Language (Nepali / English)
 *        - 📐 Video Format (9:16 / 16:9 / 1:1 / 4:5 / 4:3)
 *        - ⏱ Length (30s / 60s / 90s / 120s / 180s)
 *        - 🎞 Quality (15fps Fast / 24fps Cinema / 30fps HD)
 *        - 🎙 Voice Model + Narrator Voice (all models + matching voices shown together!)
 *        - 📝 Per-Topic Prompt (applies ONLY to this single video!)
 *   4. Send `/make` (or tap `🚀 Generate (/make)`) -> Dispatches compact 4-key payload to GitHub Actions!
 *   5. Next video? Send `/start` again!
 */

const TYPE_OPTIONS = [
  { id: 'kinetic-info', label: '⚡ Big Text' },
  { id: 'whiteboard', label: '✏️ Whiteboard' },
];

const SOURCE_OPTIONS = [
  { id: 'ai', label: '🤖 AI Writing' },
  { id: 'script', label: '📜 Exact Script' },
  { id: 'youtube', label: '▶️ YouTube Video' },
];

const LANG_OPTIONS = [
  { id: 'ne', label: '🇳🇵 नेपाली (Nepali)' },
  { id: 'en', label: '🇺🇸 English' },
];

const FORMAT_OPTIONS = [
  { id: '9:16', label: '9:16 Reels/Shorts' },
  { id: '16:9', label: '16:9 YouTube' },
  { id: '1:1', label: '1:1 Square' },
  { id: '4:5', label: '4:5 Portrait' },
  { id: '4:3', label: '4:3 Classic' },
];

const DURATION_OPTIONS = [
  { id: 30, label: '30s Short' },
  { id: 60, label: '60s Reels' },
  { id: 90, label: '90s Standard' },
  { id: 120, label: '120s (2 Min)' },
  { id: 180, label: '180s (3 Min)' },
];

const FPS_OPTIONS = [
  { id: 15, label: '15fps Fast' },
  { id: 24, label: '24fps Cinema' },
  { id: 30, label: '30fps HD' },
];

const STYLE_OPTIONS = [
  { id: 'auto', label: '✨ Auto' },
  { id: 'chalkboard-lecture', label: '🌙 Midnight' },
  { id: 'infographic-magazine', label: '📰 Magazine' },
  { id: 'editorial-sketch', label: '✏️ Sketch' },
  { id: 'blueprint-architect', label: '📐 Blueprint' },
  { id: 'comic-storyboard', label: '💥 Comic' },
  { id: 'mindmap-organic', label: '🌿 Emerald' },
];

const PROVIDER_OPTIONS_BY_LANG = {
  ne: [
    { id: 'local-nepali', label: 'Local NE (Free)' },
    { id: 'edge', label: 'Edge Neural (Free)' },
    { id: 'gemini', label: 'Gemini TTS' },
    { id: 'openai', label: 'OpenAI TTS' },
  ],
  en: [
    { id: 'chatterbox-turbo', label: 'Chatterbox Turbo (Free)' },
    { id: 'edge', label: 'Edge Neural (Free)' },
    { id: 'gemini', label: 'Gemini TTS' },
    { id: 'openai', label: 'OpenAI TTS' },
  ],
};

const VOICES_BY_PROVIDER_AND_LANG = {
  'chatterbox-turbo': {
    en: [
      { id: 'turbo-male', label: 'Turbo Male 🎙' },
      { id: 'turbo-female', label: 'Turbo Female 🎙' },
      { id: 'turbo-clone', label: 'Cloned Voice 🧬' },
    ],
    ne: [
      { id: 'turbo-male', label: 'Turbo Male 🎙' },
    ],
  },
  'local-nepali': {
    ne: [
      { id: 'piper-kala', label: 'Kala 🇳🇵' },
      { id: 'piper-kala-barsha', label: 'Barsha 🇳🇵' },
      { id: 'piper-chitwan', label: 'Chitwan 🇳🇵' },
      { id: 'piper-seto-bagh', label: 'SetoBagh 🇳🇵' },
      { id: 'piper-google-0', label: 'Google-0 🇳🇵' },
      { id: 'piper-google-1', label: 'Google-1 🇳🇵' },
    ],
    en: [{ id: 'piper-kala', label: 'Kala 🇳🇵' }],
  },
  edge: {
    ne: [
      { id: 'ne-NP-SagarNeural', label: 'Sagar 🇳🇵' },
      { id: 'ne-NP-HemkalaNeural', label: 'Hemkala 🇳🇵' },
    ],
    en: [
      { id: 'en-US-AndrewNeural', label: 'Andrew 🇺🇸' },
      { id: 'en-US-AriaNeural', label: 'Aria 🇺🇸' },
      { id: 'en-US-BrianNeural', label: 'Brian 🇺🇸' },
      { id: 'en-US-EmmaNeural', label: 'Emma 🇺🇸' },
      { id: 'en-GB-RyanNeural', label: 'Ryan 🇬🇧' },
      { id: 'en-AU-NatashaNeural', label: 'Natasha 🇦🇺' },
    ],
  },
  gemini: {
    ne: [
      { id: 'Puck', label: 'Puck (M)' },
      { id: 'Kore', label: 'Kore (F)' },
      { id: 'Charon', label: 'Charon (M)' },
      { id: 'Orus', label: 'Orus (M)' },
      { id: 'Aoede', label: 'Aoede (F)' },
      { id: 'Fenrir', label: 'Fenrir (M)' },
    ],
    en: [
      { id: 'Puck', label: 'Puck (M)' },
      { id: 'Kore', label: 'Kore (F)' },
      { id: 'Charon', label: 'Charon (M)' },
      { id: 'Orus', label: 'Orus (M)' },
      { id: 'Aoede', label: 'Aoede (F)' },
      { id: 'Fenrir', label: 'Fenrir (M)' },
    ],
  },
  openai: {
    ne: [
      { id: 'onyx', label: 'Onyx' },
      { id: 'nova', label: 'Nova' },
      { id: 'alloy', label: 'Alloy' },
      { id: 'echo', label: 'Echo' },
      { id: 'fable', label: 'Fable' },
      { id: 'shimmer', label: 'Shimmer' },
    ],
    en: [
      { id: 'onyx', label: 'Onyx' },
      { id: 'nova', label: 'Nova' },
      { id: 'alloy', label: 'Alloy' },
      { id: 'echo', label: 'Echo' },
      { id: 'fable', label: 'Fable' },
      { id: 'shimmer', label: 'Shimmer' },
    ],
  },
};

function labelOf(list, id, fallback) {
  return list.find((x) => String(x.id) === String(id))?.label || fallback || String(id);
}

function getVoiceOptions(provider, language) {
  const lang = language === 'en' ? 'en' : 'ne';
  const byProv = VOICES_BY_PROVIDER_AND_LANG[provider] || VOICES_BY_PROVIDER_AND_LANG.edge;
  return byProv[lang] || byProv.en;
}

function chunkButtons(buttons, perRow = 2) {
  const rows = [];
  for (let i = 0; i < buttons.length; i += perRow) {
    rows.push(buttons.slice(i, i + perRow));
  }
  return rows;
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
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
      'User-Agent': 'whiteboard-engine-tg-bridge/2.1',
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
    expirationTtl: 60 * 60 * 24,
  });
  return true;
}

async function clearSession(env, chatId, threadId) {
  if (!env.WIZARD_KV) return;
  await env.WIZARD_KV.delete(sessionKey(chatId, threadId));
}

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
    channelPrompt: '',
    channelName: '',
  };

  const repo = cleanRepoSlug(env.GITHUB_REPO);
  if (!repo) return fallback;

  const ghHeaders = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'whiteboard-engine-tg-bridge/2.1',
    ...(env.GITHUB_PAT ? { Authorization: `Bearer ${env.GITHUB_PAT}` } : {}),
  };

  const loadOne = async (id) => {
    const res = await fetch(
      `https://raw.githubusercontent.com/${repo}/main/channels/${encodeURIComponent(id)}/channel.json`,
      { headers: { 'User-Agent': 'whiteboard-engine-tg-bridge/2.1' } },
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
    const provList = PROVIDER_OPTIONS_BY_LANG[lang];
    let prov = cfg.video?.ttsProvider || provList[0].id;
    if (!provList.some((p) => p.id === prov)) prov = provList[0].id;
    const vList = getVoiceOptions(prov, lang);
    const voice = cfg.video?.ttsVoice && vList.some((v) => v.id === cfg.video.ttsVoice)
      ? cfg.video.ttsVoice
      : vList[0].id;
    const fps = FPS_OPTIONS.some((f) => f.id === Number(cfg.video?.fps)) ? Number(cfg.video.fps) : 24;

    return {
      channelId: cfg.id || channelId || '',
      videoType: TYPE_OPTIONS.some((t) => t.id === cfg.video?.videoType) ? cfg.video.videoType : 'kinetic-info',
      sourceMode: 'ai',
      language: lang,
      videoFormat: FORMAT_OPTIONS.some((f) => f.id === cfg.video?.videoFormat) ? cfg.video.videoFormat : '9:16',
      duration: Number(cfg.video?.targetDurationSec) || 60,
      fps,
      ttsProvider: prov,
      voice,
      style: STYLE_OPTIONS.some((s) => s.id === cfg.video?.presentationStyle) ? cfg.video.presentationStyle : 'auto',
      tone: cfg.promptTuning?.tonePreset || 'youtube-storyteller',
      media: cfg.video?.allowOpenMedia === false ? 'off' : 'on',
      customPrompt: '',
      channelPrompt: cfg.promptTuning?.customInstructions || '',
      channelName: cfg.name || cfg.id || '',
    };
  } catch {
    return fallback;
  }
}

/**
 * Renders either the clean Main Studio Dashboard OR a focused 1-tap Sub-Menu Picker
 * where EVERY option is visible at once with a ✓ checkmark on the active selection!
 */
export function renderWizardView(s, view = 'main') {
  const chDisplay = s.channelId ? `@${s.channelId}` : `topic:${s.threadId}`;
  const typeLabel = labelOf(TYPE_OPTIONS, s.videoType);
  const styleLabel = labelOf(STYLE_OPTIONS, s.style);
  const srcLabel = labelOf(SOURCE_OPTIONS, s.sourceMode);
  const langLabel = s.language === 'ne' ? '🇳🇵 Nepali' : '🇺🇸 English';
  const provList = PROVIDER_OPTIONS_BY_LANG[s.language === 'en' ? 'en' : 'ne'];
  const provLabel = labelOf(provList, s.ttsProvider);
  const voiceList = getVoiceOptions(s.ttsProvider, s.language);
  const voiceLabel = labelOf(voiceList, s.voice);
  const fpsLabel = labelOf(FPS_OPTIONS, s.fps, `${s.fps}fps`);

  const mark = (isSelected, text) => (isSelected ? `✓ ${text}` : text);

  if (view === 'style') {
    const typeRow = TYPE_OPTIONS.map((o) => ({
      text: mark(s.videoType === o.id, o.label),
      callback_data: `set:vtype:${o.id}`,
    }));
    const themeRows = chunkButtons(
      STYLE_OPTIONS.map((o) => ({
        text: mark(s.style === o.id, o.label),
        callback_data: `set:style:${o.id}`,
      })),
      3,
    );
    return {
      html: `<b>🎨 Choose Style &amp; Visual Theme</b> (<code>${escapeHtml(chDisplay)}</code>)\n\nCurrent: <b>${escapeHtml(typeLabel)}</b> • <b>${escapeHtml(styleLabel)}</b> • Open Media: <b>${s.media.toUpperCase()}</b>`,
      replyMarkup: {
        inline_keyboard: [
          typeRow,
          ...themeRows,
          [
            {
              text: `🌐 Open Photos & Graphs: ${s.media === 'on' ? 'ON ✓' : 'OFF'}`,
              callback_data: `set:media:${s.media === 'on' ? 'off' : 'on'}`,
            },
          ],
          [{ text: '⬅ Done — Back to Summary', callback_data: 'menu:main' }],
        ],
      },
    };
  }

  if (view === 'src') {
    return {
      html: `<b>📥 Choose Input Mode</b>\n\n• <b>AI Writing:</b> AI researches &amp; writes script from your topic\n• <b>Exact Script:</b> Keeps your exact spoken words verbatim\n• <b>YouTube Video:</b> Summarizes &amp; animates the YouTube link`,
      replyMarkup: {
        inline_keyboard: [
          ...SOURCE_OPTIONS.map((o) => [
            { text: mark(s.sourceMode === o.id, o.label), callback_data: `set:src:${o.id}` },
          ]),
          [{ text: '⬅ Back', callback_data: 'menu:main' }],
        ],
      },
    };
  }

  if (view === 'lang') {
    return {
      html: `<b>🌐 Choose Video Language</b>\n<i>Voice Model &amp; Narrator automatically match your language!</i>`,
      replyMarkup: {
        inline_keyboard: [
          LANG_OPTIONS.map((o) => ({
            text: mark(s.language === o.id, o.label),
            callback_data: `set:lang:${o.id}`,
          })),
          [{ text: '⬅ Back', callback_data: 'menu:main' }],
        ],
      },
    };
  }

  if (view === 'fmt') {
    return {
      html: `<b>📐 Choose Video Format</b>`,
      replyMarkup: {
        inline_keyboard: [
          ...chunkButtons(
            FORMAT_OPTIONS.map((o) => ({
              text: mark(s.videoFormat === o.id, o.label),
              callback_data: `set:fmt:${o.id}`,
            })),
            2,
          ),
          [{ text: '⬅ Back', callback_data: 'menu:main' }],
        ],
      },
    };
  }

  if (view === 'dur') {
    return {
      html: `<b>⏱ Choose Target Video Length</b>`,
      replyMarkup: {
        inline_keyboard: [
          ...chunkButtons(
            DURATION_OPTIONS.map((o) => ({
              text: mark(Number(s.duration) === o.id, o.label),
              callback_data: `set:dur:${o.id}`,
            })),
            3,
          ),
          [{ text: '⬅ Back', callback_data: 'menu:main' }],
        ],
      },
    };
  }

  if (view === 'fps') {
    return {
      html: `<b>🎞 Choose Video Quality (FPS)</b>\n<i>Higher FPS is smoother; 24fps is the best balance of speed &amp; cinema feel.</i>`,
      replyMarkup: {
        inline_keyboard: [
          FPS_OPTIONS.map((o) => ({
            text: mark(Number(s.fps) === o.id, o.label),
            callback_data: `set:fps:${o.id}`,
          })),
          [{ text: '⬅ Back', callback_data: 'menu:main' }],
        ],
      },
    };
  }

  if (view === 'voice') {
    const provRows = chunkButtons(
      provList.map((o) => ({
        text: mark(s.ttsProvider === o.id, o.label),
        callback_data: `set:provider:${o.id}`,
      })),
      2,
    );
    const voiceRows = chunkButtons(
      voiceList.map((o) => ({
        text: mark(s.voice === o.id, o.label),
        callback_data: `set:voice:${o.id}`,
      })),
      3,
    );
    return {
      html: `<b>🎙 Choose Voice Model &amp; Narrator</b> (${escapeHtml(langLabel)})\n\n<b>Model:</b> <code>${escapeHtml(provLabel)}</code>\n<b>Narrator:</b> <code>${escapeHtml(voiceLabel)}</code>\n\n<i>Tap a Voice Model on top, then pick your Narrator below:</i>`,
      replyMarkup: {
        inline_keyboard: [
          ...provRows,
          ...voiceRows,
          [{ text: '⬅ Done — Back to Summary', callback_data: 'menu:main' }],
        ],
      },
    };
  }

  if (view === 'prompt') {
    return {
      html: [
        `<b>📝 Per-Topic Custom Prompt (This Video ONLY)</b>`,
        ``,
        s.customPrompt
          ? `<b>Current:</b>\n<code>${escapeHtml(s.customPrompt.slice(0, 600))}</code>`
          : `<i>No custom prompt set yet. This will apply ONLY to this single video without changing your channel defaults.</i>`,
      ].join('\n'),
      replyMarkup: {
        inline_keyboard: [
          [{ text: s.customPrompt ? '✏️ Replace Topic Prompt' : '✏️ Type Topic Prompt', callback_data: 'wiz:prompt' }],
          ...(s.customPrompt ? [[{ text: '🧹 Clear Topic Prompt', callback_data: 'set:prompt:clear' }]] : []),
          [{ text: '⬅ Back to Summary', callback_data: 'menu:main' }],
        ],
      },
    };
  }

  // Main Studio Dashboard
  const lines = [
    `<b>🎬 Video Studio</b> (<code>${escapeHtml(chDisplay)}</code>)`,
    ``,
    `<b>📌 Topic / Input:</b> ${escapeHtml((s.content || '').slice(0, 900))}`,
    ``,
    `• <b>Style:</b> ${escapeHtml(typeLabel)} (${escapeHtml(styleLabel)})`,
    `• <b>Input Mode:</b> ${escapeHtml(srcLabel)} | <b>Lang:</b> ${escapeHtml(langLabel)}`,
    `• <b>Format:</b> <code>${escapeHtml(s.videoFormat)}</code> | <b>Length:</b> <code>${s.duration}s</code> | <b>Quality:</b> <code>${escapeHtml(fpsLabel)}</code>`,
    `• <b>Voice:</b> ${escapeHtml(provLabel)} → <b>${escapeHtml(voiceLabel)}</b>`,
    `• <b>📝 Topic Prompt:</b> ${s.customPrompt ? `<code>${escapeHtml(s.customPrompt.slice(0, 180))}</code>` : '<i>None</i>'}`,
    ``,
    `<i>Tap any setting below to pick from all options, then send <b>/make</b> or tap 🚀 Generate!</i>`,
  ];

  return {
    html: lines.join('\n'),
    replyMarkup: {
      inline_keyboard: [
        [{ text: `🎨 Style: ${typeLabel} • ${styleLabel}`, callback_data: 'menu:style' }],
        [
          { text: `📥 ${srcLabel}`, callback_data: 'menu:src' },
          { text: `🌐 ${langLabel}`, callback_data: 'menu:lang' },
        ],
        [
          { text: `📐 Format: ${s.videoFormat}`, callback_data: 'menu:fmt' },
          { text: `⏱ Length: ${s.duration}s`, callback_data: 'menu:dur' },
        ],
        [
          { text: `🎞 ${fpsLabel}`, callback_data: 'menu:fps' },
          { text: `🎙 Voice: ${voiceLabel}`, callback_data: 'menu:voice' },
        ],
        [
          { text: s.customPrompt ? '📝 Topic Prompt ✓' : '📝 Topic Prompt', callback_data: 'menu:prompt' },
          { text: '✏️ Change Topic', callback_data: 'wiz:input' },
        ],
        [
          { text: '🚀 Generate (/make)', callback_data: 'wiz:go' },
          { text: '✕ Cancel', callback_data: 'wiz:cancel' },
        ],
      ],
    },
  };
}

/**
 * Applies a direct 1-tap selection from any sub-menu and returns `{ session, nextView }`.
 */
export function applyDirectSetting(session, field, value) {
  const next = { ...session };
  let nextView = 'main';

  if (field === 'vtype') {
    next.videoType = value;
    nextView = 'style'; // let user also pick theme if desired
  } else if (field === 'style') {
    next.style = value;
    nextView = 'style';
  } else if (field === 'media') {
    next.media = value === 'off' ? 'off' : 'on';
    nextView = 'style';
  } else if (field === 'src') {
    next.sourceMode = value;
    nextView = 'main';
  } else if (field === 'lang') {
    next.language = value === 'en' ? 'en' : 'ne';
    const provs = PROVIDER_OPTIONS_BY_LANG[next.language];
    next.ttsProvider = provs[0].id;
    next.voice = getVoiceOptions(next.ttsProvider, next.language)[0].id;
    nextView = 'main';
  } else if (field === 'fmt') {
    next.videoFormat = value;
    nextView = 'main';
  } else if (field === 'dur') {
    next.duration = Number.parseInt(value, 10) || 60;
    nextView = 'main';
  } else if (field === 'fps') {
    next.fps = Number.parseInt(value, 10) || 24;
    nextView = 'main';
  } else if (field === 'provider') {
    next.ttsProvider = value;
    next.voice = getVoiceOptions(next.ttsProvider, next.language)[0].id;
    nextView = 'voice'; // stay on voice menu so user can pick narrator right below!
  } else if (field === 'voice') {
    next.voice = value;
    nextView = 'main';
  } else if (field === 'prompt' && value === 'clear') {
    next.customPrompt = '';
    nextView = 'main';
  }

  return { session: next, nextView };
}

/**
 * Compact 4-top-level-key payload (strictly under GitHub repository_dispatch's 10-property limit!).
 */
export function buildGitHubPayloadFromSession(s) {
  const content = (s.content || '').trim();
  const mode =
    s.sourceMode === 'youtube' || (s.sourceMode === 'ai' && isYouTubeUrl(content))
      ? 'youtube'
      : s.sourceMode === 'script'
        ? 'script'
        : 'ai';

  return {
    channelId: s.channelId || '',
    telegramTopicId: s.threadId || 0,
    input: {
      mode,
      text: content,
    },
    options: {
      videoType: s.videoType,
      videoFormat: s.videoFormat,
      targetDurationSec: Number(s.duration) || 60,
      fps: Number(s.fps) || 24,
      language: s.language,
      ttsProvider: s.ttsProvider,
      ttsVoice: s.voice,
      presentationStyle: s.style,
      tonePreset: s.tone || 'youtube-storyteller',
      customPrompt: s.customPrompt || '',
      allowOpenMedia: s.media !== 'off',
    },
  };
}

const TONE_OPTIONS = [
  { id: 'youtube-storyteller', label: '🎙 Storyteller' },
  { id: 'high-energy-breakdown', label: '⚡ Sharp News' },
  { id: 'deep-educator', label: '🧠 Deep Educator' },
  { id: 'executive-brief', label: '💼 Executive' },
  { id: 'witty-sketch', label: '😄 Witty' },
];

const SCHEDULE_PRESETS = [
  { id: '2,7,13', label: '📰 3× News (7:45a/12:45p/7p NPT)' },
  { id: '6,15', label: '💻 2× Daily (11:45a/8:45p NPT)' },
  { id: '3,5,8,11,14', label: '📈 5× Market Watch (NEPSE)' },
  { id: '1,10', label: '📚 2× Books (6:45a/3:45p NPT)' },
  { id: '2', label: '☀️ 1× Morning (7:45a NPT)' },
  { id: '13', label: '🌙 1× Evening (~7:00p NPT)' },
];

const CFG_DURATION_OPTIONS = [
  { id: 30, label: '30s' },
  { id: 60, label: '60s' },
  { id: 75, label: '75s' },
  { id: 90, label: '90s' },
  { id: 120, label: '120s' },
  { id: 180, label: '180s' },
];

const PLATFORM_OPTIONS = [
  { id: 'facebook', label: '📘 Facebook' },
  { id: 'tiktok_draft', label: '🎵 TikTok Draft' },
  { id: 'youtube', label: '▶️ YouTube' },
];

function cfgSessionKey(chatId, threadId) {
  return `cfg:${chatId}:${threadId || 0}`;
}

async function loadCfgSession(env, chatId, threadId) {
  if (!env.WIZARD_KV) return null;
  const raw = await env.WIZARD_KV.get(cfgSessionKey(chatId, threadId));
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function saveCfgSession(env, chatId, threadId, cfgState) {
  if (!env.WIZARD_KV) return;
  await env.WIZARD_KV.put(cfgSessionKey(chatId, threadId), JSON.stringify(cfgState), {
    expirationTtl: 1800,
  });
}

async function clearCfgSession(env, chatId, threadId) {
  if (!env.WIZARD_KV) return;
  await env.WIZARD_KV.delete(cfgSessionKey(chatId, threadId));
}

async function fetchRawChannelConfig(env, channelId, threadId) {
  const repo = cleanRepoSlug(env.GITHUB_REPO);
  if (!repo) return null;
  const ghHeaders = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'whiteboard-engine-tg-bridge/2.2',
    ...(env.GITHUB_PAT ? { Authorization: `Bearer ${env.GITHUB_PAT}` } : {}),
  };
  const loadOne = async (id) => {
    const res = await fetch(
      `https://raw.githubusercontent.com/${repo}/main/channels/${encodeURIComponent(id)}/channel.json?t=${Date.now()}`,
      { headers: { 'User-Agent': 'whiteboard-engine-tg-bridge/2.2' } },
    );
    if (!res.ok) return null;
    return res.json().catch(() => null);
  };
  if (channelId) return loadOne(channelId);
  if (threadId > 0) {
    const listRes = await fetch(`https://api.github.com/repos/${repo}/contents/channels`, {
      headers: ghHeaders,
    });
    if (!listRes.ok) return null;
    const dirs = (await listRes.json()).filter((d) => d.type === 'dir');
    const configs = await Promise.all(dirs.map((d) => loadOne(d.name)));
    return configs.find((c) => c && Number(c.telegramTopicId) === Number(threadId)) || null;
  }
  return null;
}

function buildCfgDraftFromChannel(raw, threadId) {
  const lang = raw.video?.language === 'en' ? 'en' : 'ne';
  const provList = PROVIDER_OPTIONS_BY_LANG[lang];
  let ttsProvider = raw.video?.ttsProvider || provList[0].id;
  if (!provList.some((p) => p.id === ttsProvider)) ttsProvider = provList[0].id;
  const vList = getVoiceOptions(ttsProvider, lang);
  const ttsVoice =
    raw.video?.ttsVoice && vList.some((v) => v.id === raw.video.ttsVoice)
      ? raw.video.ttsVoice
      : vList[0].id;

  const sourcesSummary = [];
  if (raw.sources?.nepalIpo?.enabled) sourcesSummary.push('Nepal IPO Live API');
  if (raw.sources?.leetcode?.enabled) sourcesSummary.push('LeetCode GraphQL');
  const enabledApis = (raw.sources?.apiEndpoints || []).filter((a) => a.enabled);
  if (enabledApis.length) sourcesSummary.push(`${enabledApis.length} JSON API(s)`);
  const rssCount = (raw.sources?.rssFeeds || []).length;
  if (rssCount) sourcesSummary.push(`${rssCount} RSS Feed(s)`);

  return {
    channelId: raw.id,
    channelName: raw.name || raw.id,
    threadId: raw.telegramTopicId || threadId || 0,
    enabled: raw.enabled !== false,
    autonomyMode: raw.autonomyMode === 'autopilot' ? 'autopilot' : 'approval',
    platforms:
      Array.isArray(raw.platforms) && raw.platforms.length
        ? raw.platforms
        : ['facebook', 'tiktok_draft', 'youtube'],
    video: {
      videoType: raw.video?.videoType === 'whiteboard' ? 'whiteboard' : 'kinetic-info',
      videoFormat: FORMAT_OPTIONS.some((f) => f.id === raw.video?.videoFormat) ? raw.video.videoFormat : '9:16',
      language: lang,
      targetDurationSec: Number(raw.video?.targetDurationSec) || 60,
      presentationStyle: STYLE_OPTIONS.some((s) => s.id === raw.video?.presentationStyle)
        ? raw.video.presentationStyle
        : 'chalkboard-lecture',
      fps: FPS_OPTIONS.some((f) => f.id === Number(raw.video?.fps)) ? Number(raw.video.fps) : 24,
      ttsProvider,
      ttsVoice,
      enableCursor: Boolean(raw.video?.enableCursor),
      allowOpenMedia: raw.video?.allowOpenMedia !== false,
    },
    schedule: {
      enabled: raw.schedule?.enabled !== false,
      postsPerDay: Number(raw.schedule?.postsPerDay) || 2,
      utcHours:
        Array.isArray(raw.schedule?.utcHours) && raw.schedule.utcHours.length ? raw.schedule.utcHours : [2, 11],
    },
    promptTuning: {
      tonePreset: TONE_OPTIONS.some((t) => t.id === raw.promptTuning?.tonePreset)
        ? raw.promptTuning.tonePreset
        : 'youtube-storyteller',
      enableCriticPass: raw.promptTuning?.enableCriticPass !== false,
      customInstructions: String(raw.promptTuning?.customInstructions || ''),
    },
    sourcesSummary: sourcesSummary.join(' • ') || 'Telegram /start & queue.csv',
    appPromoName: raw.appMarketing?.appName || '',
    appPromoMode: raw.appMarketing?.mode || '',
    appPromoEnabled: Boolean(raw.appMarketing?.enabled),
    dirty: false,
    step: 'browsing',
    cardMessageId: null,
  };
}

function formatUtcToNptLabel(utcHours) {
  return (utcHours || [])
    .map((h) => {
      const totalMin = (((Number(h) * 60 + 345) % 1440) + 1440) % 1440;
      const nh = Math.floor(totalMin / 60);
      const nm = totalMin % 60;
      const ampm = nh >= 12 ? 'PM' : 'AM';
      const h12 = nh % 12 || 12;
      return `${h12}:${String(nm).padStart(2, '0')}${ampm}`;
    })
    .join(', ');
}

function renderSettingsView(c, view = 'main') {
  const v = c.video;
  const sc = c.schedule;
  const pt = c.promptTuning;
  const provList = PROVIDER_OPTIONS_BY_LANG[v.language] || PROVIDER_OPTIONS_BY_LANG.ne;
  const voiceList = getVoiceOptions(v.ttsProvider, v.language);
  const mark = (isSelected, text) => (isSelected ? `✓ ${text}` : text);

  const statusLine = `${c.enabled ? '🟢 Active' : '🔴 Paused'} • ${c.autonomyMode === 'autopilot' ? '🚀 Autopilot' : '✋ Approval'}`;
  const header = [
    `<b>⚙️ Channel Settings — ${escapeHtml(c.channelName)}</b> (<code>@${escapeHtml(c.channelId)}</code>)`,
    c.dirty
      ? `<i>● Unsaved changes — tap 💾 Save to GitHub when done</i>`
      : `<i>Permanent config saved in channels/${escapeHtml(c.channelId)}/channel.json</i>`,
    ``,
  ];

  if (view === 'mode') {
    const html = [
      ...header,
      `<b>🚦 Status, Autonomy &amp; Publish Targets</b>`,
      `Status: <b>${statusLine}</b>`,
      `Platforms: <code>${escapeHtml(c.platforms.join(', ') || 'none')}</code>`,
      c.appPromoName
        ? `📱 Play Store Promo: <b>${c.appPromoEnabled ? 'ON' : 'OFF'}</b> (${escapeHtml(c.appPromoName)} • ${escapeHtml(c.appPromoMode)})`
        : '',
      `Auto Feeds: <code>${escapeHtml(c.sourcesSummary)}</code>`,
    ].filter(Boolean).join('\n');
    const rows = [
      [
        { text: mark(c.enabled, '🟢 Enabled'), callback_data: 'cfg:set:enabled:true' },
        { text: mark(!c.enabled, '🔴 Paused'), callback_data: 'cfg:set:enabled:false' },
      ],
      [
        { text: mark(c.autonomyMode === 'approval', '✋ Approval Mode'), callback_data: 'cfg:set:autonomyMode:approval' },
        { text: mark(c.autonomyMode === 'autopilot', '🚀 Autopilot'), callback_data: 'cfg:set:autonomyMode:autopilot' },
      ],
      PLATFORM_OPTIONS.map((p) => ({
        text: mark(c.platforms.includes(p.id), p.label),
        callback_data: `cfg:plat:${p.id}`,
      })),
      ...(c.appPromoName
        ? [
            [
              { text: mark(c.appPromoEnabled, '📱 App Promo ON'), callback_data: 'cfg:set:appPromoEnabled:true' },
              { text: mark(!c.appPromoEnabled, '📱 App Promo OFF'), callback_data: 'cfg:set:appPromoEnabled:false' },
            ],
          ]
        : []),
      [{ text: '⬅️ Back to Channel Settings', callback_data: 'cfg:nav:main' }],
    ];
    return { html, replyMarkup: { inline_keyboard: rows } };
  }

  if (view === 'style') {
    const html = [
      ...header,
      `<b>🎨 Default Style &amp; Visual Theme</b>`,
      `Type: <b>${escapeHtml(labelOf(TYPE_OPTIONS, v.videoType))}</b> • Theme: <b>${escapeHtml(labelOf(STYLE_OPTIONS, v.presentationStyle))}</b>`,
      `Open Media: <b>${v.allowOpenMedia ? 'ON' : 'OFF'}</b> • Pen Cursor: <b>${v.enableCursor ? 'ON' : 'OFF'}</b>`,
    ].join('\n');
    const rows = [
      TYPE_OPTIONS.map((o) => ({ text: mark(v.videoType === o.id, o.label), callback_data: `cfg:set:videoType:${o.id}` })),
      ...chunkButtons(
        STYLE_OPTIONS.filter((s) => s.id !== 'auto').map((o) => ({
          text: mark(v.presentationStyle === o.id, o.label),
          callback_data: `cfg:set:presentationStyle:${o.id}`,
        })),
        3,
      ),
      [
        { text: mark(v.allowOpenMedia, '🌐 Open Media ON'), callback_data: 'cfg:set:allowOpenMedia:true' },
        { text: mark(!v.allowOpenMedia, '🚫 Open Media OFF'), callback_data: 'cfg:set:allowOpenMedia:false' },
      ],
      [
        { text: mark(v.enableCursor, '✏️ Cursor ON'), callback_data: 'cfg:set:enableCursor:true' },
        { text: mark(!v.enableCursor, 'Cursor OFF'), callback_data: 'cfg:set:enableCursor:false' },
      ],
      [{ text: '⬅️ Back to Channel Settings', callback_data: 'cfg:nav:main' }],
    ];
    return { html, replyMarkup: { inline_keyboard: rows } };
  }

  if (view === 'voice') {
    const html = [
      ...header,
      `<b>🎙 Language, Voice Model &amp; Narrator</b>`,
      `Language: <b>${escapeHtml(labelOf(LANG_OPTIONS, v.language))}</b>`,
      `Model: <b>${escapeHtml(labelOf(provList, v.ttsProvider))}</b> • Voice: <b>${escapeHtml(labelOf(voiceList, v.ttsVoice))}</b>`,
    ].join('\n');
    const rows = [
      LANG_OPTIONS.map((o) => ({ text: mark(v.language === o.id, o.label), callback_data: `cfg:set:language:${o.id}` })),
      ...chunkButtons(
        provList.map((o) => ({ text: mark(v.ttsProvider === o.id, o.label), callback_data: `cfg:set:ttsProvider:${o.id}` })),
        2,
      ),
      ...chunkButtons(
        voiceList.map((o) => ({ text: mark(v.ttsVoice === o.id, o.label), callback_data: `cfg:set:ttsVoice:${o.id}` })),
        3,
      ),
      [{ text: '⬅️ Back to Channel Settings', callback_data: 'cfg:nav:main' }],
    ];
    return { html, replyMarkup: { inline_keyboard: rows } };
  }

  if (view === 'format') {
    const html = [
      ...header,
      `<b>📐 Format, Length &amp; Quality</b>`,
      `Format: <b>${escapeHtml(v.videoFormat)}</b> • Length: <b>${v.targetDurationSec}s</b> • Quality: <b>${v.fps}fps</b>`,
    ].join('\n');
    const rows = [
      ...chunkButtons(
        FORMAT_OPTIONS.map((o) => ({ text: mark(v.videoFormat === o.id, o.label), callback_data: `cfg:set:videoFormat:${o.id}` })),
        2,
      ),
      ...chunkButtons(
        CFG_DURATION_OPTIONS.map((o) => ({ text: mark(v.targetDurationSec === o.id, o.label), callback_data: `cfg:set:targetDurationSec:${o.id}` })),
        3,
      ),
      FPS_OPTIONS.map((o) => ({ text: mark(v.fps === o.id, o.label), callback_data: `cfg:set:fps:${o.id}` })),
      [{ text: '⬅️ Back to Channel Settings', callback_data: 'cfg:nav:main' }],
    ];
    return { html, replyMarkup: { inline_keyboard: rows } };
  }

  if (view === 'schedule') {
    const hoursKey = sc.utcHours.join(',');
    const html = [
      ...header,
      `<b>⏰ Auto-Schedule &amp; Daily Limit</b>`,
      `Cron Schedule: <b>${sc.enabled ? '🟢 ON' : '🔴 OFF'}</b> • Max Posts/Day: <b>${sc.postsPerDay}</b>`,
      `UTC Hours: <code>[${escapeHtml(hoursKey)}]</code>`,
      `Nepal Time: <b>${escapeHtml(formatUtcToNptLabel(sc.utcHours))}</b>`,
    ].join('\n');
    const rows = [
      [
        { text: mark(sc.enabled, '⏰ Schedule ON'), callback_data: 'cfg:set:schedEnabled:true' },
        { text: mark(!sc.enabled, '⏸ Schedule OFF'), callback_data: 'cfg:set:schedEnabled:false' },
      ],
      [1, 2, 3, 4, 5, 6].map((n) => ({
        text: mark(sc.postsPerDay === n, `${n}/day`),
        callback_data: `cfg:set:postsPerDay:${n}`,
      })),
      ...chunkButtons(
        SCHEDULE_PRESETS.map((p) => ({ text: mark(hoursKey === p.id, p.label), callback_data: `cfg:set:utcHours:${p.id}` })),
        1,
      ),
      [{ text: '⌨️ Type Custom UTC Hours (e.g. 2,7,13)', callback_data: 'cfg:ask:hours' }],
      [{ text: '⬅️ Back to Channel Settings', callback_data: 'cfg:nav:main' }],
    ];
    return { html, replyMarkup: { inline_keyboard: rows } };
  }

  if (view === 'prompt') {
    const html = [
      ...header,
      `<b>📝 Permanent Channel Prompt &amp; Tone</b>`,
      `Tone: <b>${escapeHtml(labelOf(TONE_OPTIONS, pt.tonePreset))}</b> • AI Critic Pass: <b>${pt.enableCriticPass ? 'ON' : 'OFF'}</b>`,
      ``,
      pt.customInstructions
        ? `<code>${escapeHtml(pt.customInstructions.slice(0, 700))}</code>`
        : `<i>(No custom channel prompt set — using core design &amp; storytelling prompt.)</i>`,
    ].join('\n');
    const rows = [
      ...chunkButtons(
        TONE_OPTIONS.map((o) => ({ text: mark(pt.tonePreset === o.id, o.label), callback_data: `cfg:set:tonePreset:${o.id}` })),
        2,
      ),
      [
        { text: mark(pt.enableCriticPass, '🛡 Critic Pass ON'), callback_data: 'cfg:set:enableCriticPass:true' },
        { text: mark(!pt.enableCriticPass, '⚡ Fast (No Critic)'), callback_data: 'cfg:set:enableCriticPass:false' },
      ],
      [
        { text: '✏️ Edit Permanent Prompt', callback_data: 'cfg:ask:prompt' },
        { text: '🧹 Clear Prompt', callback_data: 'cfg:set:clearPrompt:1' },
      ],
      [{ text: '⬅️ Back to Channel Settings', callback_data: 'cfg:nav:main' }],
    ];
    return { html, replyMarkup: { inline_keyboard: rows } };
  }

  // Main Channel Settings Overview Card
  const promptPreview = pt.customInstructions
    ? pt.customInstructions.slice(0, 120) + (pt.customInstructions.length > 120 ? '…' : '')
    : '(Default core prompt)';
  const html = [
    ...header,
    `• <b>Status:</b> ${statusLine}`,
    `• <b>Platforms:</b> <code>${escapeHtml(c.platforms.join(', '))}</code>`,
    `• <b>Style:</b> ${escapeHtml(labelOf(TYPE_OPTIONS, v.videoType))} • ${escapeHtml(labelOf(STYLE_OPTIONS, v.presentationStyle))} • Media ${v.allowOpenMedia ? 'ON' : 'OFF'}`,
    `• <b>Voice:</b> ${escapeHtml(labelOf(LANG_OPTIONS, v.language))} • ${escapeHtml(labelOf(provList, v.ttsProvider))} • <b>${escapeHtml(labelOf(voiceList, v.ttsVoice))}</b>`,
    `• <b>Format:</b> ${escapeHtml(v.videoFormat)} • ${v.targetDurationSec}s • ${v.fps}fps`,
    `• <b>Schedule:</b> ${sc.enabled ? 'ON' : 'OFF'} • <b>${sc.postsPerDay}/day</b> at <b>${escapeHtml(formatUtcToNptLabel(sc.utcHours))}</b> NPT`,
    `• <b>Auto Feeds:</b> <code>${escapeHtml(c.sourcesSummary)}</code>`,
    `• <b>Prompt:</b> <i>${escapeHtml(promptPreview)}</i>`,
  ].join('\n');

  const rows = [
    [
      { text: '🚦 Status & Platforms', callback_data: 'cfg:nav:mode' },
      { text: '⏰ Schedule & Cap', callback_data: 'cfg:nav:schedule' },
    ],
    [
      { text: '🎨 Style & Theme', callback_data: 'cfg:nav:style' },
      { text: '📐 Format & FPS', callback_data: 'cfg:nav:format' },
    ],
    [
      { text: '🎙 Language & Voice', callback_data: 'cfg:nav:voice' },
      { text: '📝 Prompt & Tone', callback_data: 'cfg:nav:prompt' },
    ],
    [
      { text: c.dirty ? '💾 Save Changes to GitHub' : '💾 Save to GitHub', callback_data: 'cfg:save' },
      { text: '✕ Close', callback_data: 'cfg:close' },
    ],
  ];
  return { html, replyMarkup: { inline_keyboard: rows } };
}

function applyCfgSetting(c, field, value) {
  const next = JSON.parse(JSON.stringify(c));
  next.dirty = true;
  let nextView = 'main';

  if (field === 'enabled') {
    next.enabled = value === 'true';
    nextView = 'mode';
  } else if (field === 'autonomyMode') {
    next.autonomyMode = value === 'autopilot' ? 'autopilot' : 'approval';
    nextView = 'mode';
  } else if (field === 'appPromoEnabled') {
    next.appPromoEnabled = value === 'true';
    nextView = 'mode';
  } else if (field === 'videoType') {
    next.video.videoType = value === 'whiteboard' ? 'whiteboard' : 'kinetic-info';
    nextView = 'style';
  } else if (field === 'presentationStyle') {
    next.video.presentationStyle = value;
    nextView = 'style';
  } else if (field === 'allowOpenMedia') {
    next.video.allowOpenMedia = value === 'true';
    nextView = 'style';
  } else if (field === 'enableCursor') {
    next.video.enableCursor = value === 'true';
    nextView = 'style';
  } else if (field === 'language') {
    next.video.language = value === 'en' ? 'en' : 'ne';
    const provs = PROVIDER_OPTIONS_BY_LANG[next.video.language];
    next.video.ttsProvider = provs[0].id;
    next.video.ttsVoice = getVoiceOptions(next.video.ttsProvider, next.video.language)[0].id;
    nextView = 'voice';
  } else if (field === 'ttsProvider') {
    next.video.ttsProvider = value;
    next.video.ttsVoice = getVoiceOptions(next.video.ttsProvider, next.video.language)[0].id;
    nextView = 'voice';
  } else if (field === 'ttsVoice') {
    next.video.ttsVoice = value;
    nextView = 'voice';
  } else if (field === 'videoFormat') {
    next.video.videoFormat = value;
    nextView = 'format';
  } else if (field === 'targetDurationSec') {
    next.video.targetDurationSec = Number(value) || 60;
    nextView = 'format';
  } else if (field === 'fps') {
    next.video.fps = Number(value) || 24;
    nextView = 'format';
  } else if (field === 'schedEnabled') {
    next.schedule.enabled = value === 'true';
    nextView = 'schedule';
  } else if (field === 'postsPerDay') {
    next.schedule.postsPerDay = Math.max(1, Math.min(6, Number(value) || 2));
    nextView = 'schedule';
  } else if (field === 'utcHours') {
    const parsed = value
      .split(',')
      .map((x) => Number.parseInt(x.trim(), 10))
      .filter((n) => Number.isFinite(n) && n >= 0 && n <= 23);
    if (parsed.length > 0) next.schedule.utcHours = Array.from(new Set(parsed)).sort((a, b) => a - b);
    nextView = 'schedule';
  } else if (field === 'tonePreset') {
    next.promptTuning.tonePreset = value;
    nextView = 'prompt';
  } else if (field === 'enableCriticPass') {
    next.promptTuning.enableCriticPass = value === 'true';
    nextView = 'prompt';
  } else if (field === 'clearPrompt') {
    next.promptTuning.customInstructions = '';
    nextView = 'prompt';
  }
  return { cfg: next, nextView };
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
    `<b>Settings:</b> <code>${escapeHtml(session.videoType)}</code> (${escapeHtml(session.style)}) • <code>${escapeHtml(session.sourceMode)}</code> • <code>${escapeHtml(session.language.toUpperCase())}</code> • <code>${escapeHtml(session.videoFormat)}</code> • <code>${session.duration}s</code> • <code>${session.fps}fps</code>`,
    `<b>Voice:</b> <code>${escapeHtml(session.ttsProvider)}</code> / <code>${escapeHtml(session.voice)}</code>`,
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

    if (request.method === 'GET' && reqUrl.pathname === '/tiktok6ECKPsq7fvn216BMSJJ4GUV4s2Qi2vDg.txt') {
      return new Response('tiktok-developers-site-verification=6ECKPsq7fvn216BMSJJ4GUV4s2Qi2vDg', {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    if (request.method === 'GET' && reqUrl.pathname === '/terms') {
      return new Response(
        `<!doctype html><html><head><meta charset="utf-8"><title>Terms of Service - TungdungStudio</title></head><body style="font-family:system-ui;max-width:720px;margin:40px auto;line-height:1.6;padding:0 20px"><h1>Terms of Service</h1><p><strong>TungdungStudio</strong> is a private creator automation tool used exclusively by its owner to prepare and upload original video drafts to authorized social media accounts.</p><p>By authorizing an account, you confirm you own or have permission to publish content to that account and agree to comply with TikTok's Community Guidelines and Terms of Service. No third-party users are onboarded or charged.</p><p>Contact: owner@tungdung-studio.local</p></body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      );
    }

    if (request.method === 'GET' && reqUrl.pathname === '/privacy') {
      return new Response(
        `<!doctype html><html><head><meta charset="utf-8"><title>Privacy Policy - TungdungStudio</title></head><body style="font-family:system-ui;max-width:720px;margin:40px auto;line-height:1.6;padding:0 20px"><h1>Privacy Policy</h1><p><strong>TungdungStudio</strong> is a private single-owner creator tool. We only store OAuth tokens strictly necessary to upload original video drafts to the owner's own authorized TikTok account(s).</p><p>We do not sell, share, or distribute user data to third parties. Tokens are stored securely in encrypted repository secrets and can be revoked at any time from TikTok Account Settings.</p><p>Contact: owner@tungdung-studio.local</p></body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      );
    }

    if (request.method === 'GET' && reqUrl.pathname === '/tiktok-start') {
      const clientKey = (reqUrl.searchParams.get('client_key') || '').trim();
      if (!clientKey) {
        return new Response('Pass ?client_key=sbaw...', { status: 400 });
      }
      const trailing = reqUrl.searchParams.get('slash') === '1' ? '/' : '';
      const redirectUri = `${reqUrl.origin}/tiktok-callback${trailing}`;
      const authUrl = new URL('https://www.tiktok.com/v2/auth/authorize/');
      authUrl.searchParams.set('client_key', clientKey);
      authUrl.searchParams.set('scope', 'user.info.basic,video.upload');
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('state', 'studio1');
      return Response.redirect(authUrl.toString(), 302);
    }

    if (request.method === 'GET' && (reqUrl.pathname === '/tiktok-callback' || reqUrl.pathname === '/tiktok-callback/')) {
      const code = reqUrl.searchParams.get('code') || '';
      const err = reqUrl.searchParams.get('error_description') || reqUrl.searchParams.get('error') || '';
      const body = code
        ? `<h2>✅ TikTok Authorization Code Received</h2><p>Copy this code and run the token exchange command:</p><textarea rows="4" cols="72" readonly onclick="this.select()">${escapeHtml(code)}</textarea>`
        : `<h2>⚠️ TikTok Authorization Error</h2><p>${escapeHtml(err || 'No code returned')}</p>`;
      return new Response(`<!doctype html><html><body style="font-family:system-ui;padding:32px;max-width:720px">${body}</body></html>`, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    if (request.method === 'GET') {
      return new Response(
        `whiteboard-engine Telegram Bridge v2.1 OK (KV=${env.WIZARD_KV ? 'connected' : 'unbound'})`,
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

    // ── 1. Inline Button Callbacks ─────────────────────────────────
    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message?.chat?.id;
      const messageId = cq.message?.message_id;
      const threadId = cq.message?.message_thread_id || 0;
      if (!isAllowedChat(env, chatId)) return new Response('Forbidden', { status: 200 });

      const data = String(cq.data || '');
      const parts = data.split(':');

      try {
        // 1Z. Permanent Channel Settings Menus (`cfg:...`)
        if (parts[0] === 'cfg' && parts.length >= 2) {
          const action = parts[1];
          const cfgState = await loadCfgSession(env, chatId, threadId);

          if (action === 'close') {
            await clearCfgSession(env, chatId, threadId);
            await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Closed' });
            await tgApi(env, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: '⚙️ Channel settings closed. Send <code>/setting</code> anytime to open again.',
              parse_mode: 'HTML',
            });
            return new Response('OK', { status: 200 });
          }

          if (!cfgState) {
            await tgApi(env, 'answerCallbackQuery', {
              callback_query_id: cq.id,
              text: 'Settings session expired — send /setting again!',
              show_alert: true,
            });
            return new Response('OK', { status: 200 });
          }

          if (action === 'nav' && parts[2]) {
            const { html, replyMarkup } = renderSettingsView(cfgState, parts[2]);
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

          if (action === 'set' && parts.length >= 4) {
            const field = parts[2];
            const val = parts.slice(3).join(':');
            const { cfg: updated, nextView } = applyCfgSetting(cfgState, field, val);
            updated.cardMessageId = messageId;
            await saveCfgSession(env, chatId, threadId, updated);
            const { html, replyMarkup } = renderSettingsView(updated, nextView);
            await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: '✓ Updated (tap Save)' });
            await tgApi(env, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: html,
              parse_mode: 'HTML',
              reply_markup: replyMarkup,
            });
            return new Response('OK', { status: 200 });
          }

          if (action === 'plat' && parts[2]) {
            const plat = parts[2];
            const set = new Set(cfgState.platforms || []);
            if (set.has(plat)) {
              if (set.size > 1) set.delete(plat);
            } else {
              set.add(plat);
            }
            cfgState.platforms = Array.from(set);
            cfgState.dirty = true;
            cfgState.cardMessageId = messageId;
            await saveCfgSession(env, chatId, threadId, cfgState);
            const { html, replyMarkup } = renderSettingsView(cfgState, 'mode');
            await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: '✓ Platform toggled' });
            await tgApi(env, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: html,
              parse_mode: 'HTML',
              reply_markup: replyMarkup,
            });
            return new Response('OK', { status: 200 });
          }

          if (action === 'ask' && parts[2]) {
            cfgState.step = parts[2] === 'hours' ? 'awaiting_hours' : 'awaiting_prompt';
            cfgState.cardMessageId = messageId;
            await saveCfgSession(env, chatId, threadId, cfgState);
            await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id });
            await tgApi(env, 'sendMessage', {
              chat_id: chatId,
              ...(threadId > 0 ? { message_thread_id: threadId } : {}),
              text:
                parts[2] === 'hours'
                  ? `⏰ <b>Reply with comma-separated UTC hours (0–23)</b> for <code>@${escapeHtml(cfgState.channelId)}</code>:\n<i>Example:</i> <code>2,7,13</code> (= 7:45 AM, 12:45 PM, 6:45 PM NPT)`
                  : `📝 <b>Reply with the new Permanent Channel Prompt</b> for <code>@${escapeHtml(cfgState.channelId)}</code>:\n<i>(Applies to all future videos alongside the core design prompt!)</i>`,
              parse_mode: 'HTML',
            });
            return new Response('OK', { status: 200 });
          }

          if (action === 'save') {
            await dispatchGitHub(env, 'telegram_update_settings', {
              channelId: cfgState.channelId,
              telegramTopicId: cfgState.threadId || threadId || 0,
              patch: {
                enabled: cfgState.enabled,
                autonomyMode: cfgState.autonomyMode,
                platforms: cfgState.platforms,
                video: cfgState.video,
                schedule: cfgState.schedule,
                promptTuning: cfgState.promptTuning,
                ...(cfgState.appPromoName ? { appPromoEnabled: cfgState.appPromoEnabled } : {}),
              },
            });
            await clearCfgSession(env, chatId, threadId);
            await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Saving to GitHub…' });
            await tgApi(env, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: `⏳ <b>Saving permanent settings for ${escapeHtml(cfgState.channelName)}</b> (<code>@${escapeHtml(cfgState.channelId)}</code>) into GitHub (~15s)…`,
              parse_mode: 'HTML',
            });
            return new Response('OK', { status: 200 });
          }
        }

        // 1A. Sub-Menu Navigation (`menu:<view>`)
        if (parts[0] === 'menu' && parts.length >= 2) {
          const session = await loadSession(env, chatId, threadId);
          if (!session) {
            await tgApi(env, 'answerCallbackQuery', {
              callback_query_id: cq.id,
              text: 'Session expired — send /start to start a new video!',
              show_alert: true,
            });
            return new Response('OK', { status: 200 });
          }
          const { html, replyMarkup } = renderWizardView(session, parts[1]);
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

        // 1B. Direct 1-Tap Setting Selection (`set:<field>:<value>`)
        if (parts[0] === 'set' && parts.length >= 3) {
          const session = await loadSession(env, chatId, threadId);
          if (!session) {
            await tgApi(env, 'answerCallbackQuery', {
              callback_query_id: cq.id,
              text: 'Session expired — send /start to start a new video!',
              show_alert: true,
            });
            return new Response('OK', { status: 200 });
          }
          const field = parts[1];
          const value = parts.slice(2).join(':'); // preserves values like "9:16", "16:9"!
          const { session: updated, nextView } = applyDirectSetting(session, field, value);
          updated.cardMessageId = messageId;
          await saveSession(env, chatId, threadId, updated);
          const { html, replyMarkup } = renderWizardView(updated, nextView);
          await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: '✓ Updated' });
          await tgApi(env, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: html,
            parse_mode: 'HTML',
            reply_markup: replyMarkup,
          });
          return new Response('OK', { status: 200 });
        }

        // 1C. Wizard Actions (`wiz:go | cancel | prompt | input`)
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
              text: `📝 <b>Type your custom prompt for THIS video only:</b>\n<i>(Example: "Focus on youth job impact, use a sharp news hook, include a chart")</i>`,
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
              text: `✏️ <b>Send your new Topic / Title, YouTube URL, or Full Script:</b>`,
              parse_mode: 'HTML',
            });
            return new Response('OK', { status: 200 });
          }
        }

        // 1D. Post-Generation Publish Approval Buttons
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

    // ── 2. Text Messages ───────────────────────────────────────────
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
      if (cmd === 'channels') {
        const repo = cleanRepoSlug(env.GITHUB_REPO);
        const ghHeaders = {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'whiteboard-engine-tg-bridge/2.1',
          ...(env.GITHUB_PAT ? { Authorization: `Bearer ${env.GITHUB_PAT}` } : {}),
        };
        const listRes = await fetch(`https://api.github.com/repos/${repo}/contents/channels`, {
          headers: ghHeaders,
        });
        if (!listRes.ok) {
          await reply('⚠️ Could not load channels from GitHub.');
          return new Response('OK', { status: 200 });
        }
        const dirs = (await listRes.json()).filter((d) => d.type === 'dir');
        const configs = (
          await Promise.all(
            dirs.map(async (d) => {
              const r = await fetch(
                `https://raw.githubusercontent.com/${repo}/main/channels/${encodeURIComponent(d.name)}/channel.json`,
                { headers: { 'User-Agent': 'whiteboard-engine-tg-bridge/2.1' } },
              );
              return r.ok ? r.json().catch(() => null) : null;
            }),
          )
        ).filter(Boolean);

        if (configs.length === 0) {
          await reply('No channels found in <code>channels/</code> yet.');
          return new Response('OK', { status: 200 });
        }
        const rows = configs.map((c, idx) => {
          const topicTag = c.telegramTopicId ? `Topic #${c.telegramTopicId}` : 'Unlinked';
          const statusIcon = c.enabled ? '🟢' : '⏸️';
          const modeIcon = c.autonomyMode === 'autopilot' ? '🤖 Autopilot' : '✋ Approval';
          const hrs = (c.schedule?.utcHours || []).map((h) => `${h}:00Z`).join(', ') || 'manual';
          return `${idx + 1}. ${statusIcon} <b>${escapeHtml(c.name)}</b> (<code>@${escapeHtml(c.id)}</code>)\n   • ${topicTag} • ${modeIcon} • ${escapeHtml((c.video?.language || 'en').toUpperCase())} ${escapeHtml(c.video?.videoFormat || '9:16')} (${escapeHtml(c.video?.ttsVoice || 'auto')})\n   • Platforms: <code>${escapeHtml((c.platforms || []).join(', '))}</code> | Cron: <code>${escapeHtml(hrs)}</code>`;
        });
        await reply(`<b>📡 Multi-Channel Network (${configs.length} Channels)</b>\n\n${rows.join('\n\n')}`);
        return new Response('OK', { status: 200 });
      }

      if (cmd === 'commands' || cmd === 'menu') {
        await reply(
          [
            `<b>📋 Studio Bot Commands Cheat Sheet</b>`,
            ``,
            `<b>🎬 Create Videos (in any Channel Topic)</b>`,
            `• <code>/start</code> — Interactive 8-option wizard (Topic, YouTube URL, or Script)`,
            `• <code>/make</code> — Generate active draft (or <code>/make Your topic</code>)`,
            `• <code>/run</code> — Auto-pull next item from News / IPO / LeetCode / Play Store / queue.csv`,
            `• <code>/fast &lt;topic&gt;</code> — Instant video using channel defaults`,
            `• <code>/prompt &lt;rule&gt;</code> — One-video-only prompt tweak (<code>/clearprompt</code> to clear)`,
            `• <code>/cancel</code> — Cancel active <code>/start</code> draft`,
            ``,
            `<b>⚙️ Channel Configuration (Saved to GitHub)</b>`,
            `• <code>/setting</code> — Full interactive panel (Status, Platforms, 📱 App Promo, Schedule, Style, Voice, Prompt)`,
            `• <code>/showprompt</code> — View this channel’s permanent prompt`,
            `• <code>/setprompt &lt;rules&gt;</code> — Save permanent channel prompt (<code>/setprompt clear</code> to reset)`,
            `• <code>/auto on</code> | <code>/auto off</code> — Toggle Autopilot vs 1-Tap Approval`,
            ``,
            `<b>🌐 General Topic &amp; Overview</b>`,
            `• <code>/channels</code> — List all channels, topic IDs, modes &amp; schedules`,
            `• <code>/topicid</code> — Get this topic’s ID when adding a new channel`,
            `• <code>/commands</code> — Show this cheat sheet anytime`,
            ``,
            `<i>💡 In General topic or DM, target any channel with <code>@channel-id</code> (e.g. <code>/setting @ek-patro-promo</code> or <code>/run @nepal-ipo-news</code>).</i>`,
          ].join('\n'),
        );
        return new Response('OK', { status: 200 });
      }

      if (cmd === 'help') {
        await reply(
          [
            `<b>🎬 Whiteboard Engine Video Bot</b>`,
            ``,
            `1. Send <code>/start</code> (or <code>/start @channel</code> in General/DM)`,
            `2. Reply with your <b>Topic / Title</b>, <b>YouTube URL</b>, or <b>Script</b>`,
            `3. Tap any setting button to see all choices at once &amp; pick with 1 tap`,
            `4. Send <code>/make</code> (or tap 🚀 Generate) — then <code>/start</code> for your next video!`,
            ``,
            `<b>Full Cheat Sheet:</b> Send <code>/commands</code> anytime!`,
          ].join('\n'),
        );
        return new Response('OK', { status: 200 });
      }

      if (cmd === 'start') {
        if (!env.WIZARD_KV) {
          await reply(
            `⚠️ Bind free Cloudflare KV <code>WIZARD_KV</code> in <code>wrangler.toml</code> first (<code>npx wrangler kv namespace create WIZARD_KV</code> + <code>npx wrangler deploy</code>).`,
          );
          return new Response('OK', { status: 200 });
        }
        const { channelId, rest } = parseChannelAndRest(rawArgs);
        if (!channelId && !threadId) {
          await reply('Send <code>/start @channel-id</code> (or send <code>/start</code> inside a channel Forum Topic).');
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
          const { html, replyMarkup } = renderWizardView(session, 'main');
          const sent = await reply(html, replyMarkup);
          session.cardMessageId = sent?.result?.message_id || null;
          await saveSession(env, chatId, threadId, session);
        } else {
          await saveSession(env, chatId, threadId, session);
          await reply(
            `<b>🎬 New Video Session</b> (<code>${escapeHtml(session.channelId ? '@' + session.channelId : 'topic #' + threadId)}</code>)\n\n<b>Send your Topic / Title</b> (or paste a <b>YouTube link</b> or <b>Full Script</b>) right now!`,
          );
        }
        return new Response('OK', { status: 200 });
      }

      if (cmd === 'cancel') {
        await clearSession(env, chatId, threadId);
        await reply('✕ Active video draft cleared. Send <code>/start</code> anytime for a new video.');
        return new Response('OK', { status: 200 });
      }

      if (cmd === 'setting' || cmd === 'settings') {
        if (!env.WIZARD_KV) {
          await reply('⚠️ Bind Cloudflare KV <code>WIZARD_KV</code> first to use interactive /setting.');
          return new Response('OK', { status: 200 });
        }
        const { channelId } = parseChannelAndRest(rawArgs);
        if (!channelId && !threadId) {
          await reply('Send <code>/setting @channel-id</code> in DM, or send <code>/setting</code> inside any channel Forum Topic!');
          return new Response('OK', { status: 200 });
        }
        const raw = await fetchRawChannelConfig(env, channelId, threadId);
        if (!raw) {
          await reply(
            `⚠️ No channel config found for <code>${escapeHtml(channelId || 'topic #' + threadId)}</code>.\nSend <code>/channels</code> to see configured channels &amp; topic IDs.`,
          );
          return new Response('OK', { status: 200 });
        }
        const cfgDraft = buildCfgDraftFromChannel(raw, threadId);
        const { html, replyMarkup } = renderSettingsView(cfgDraft, 'main');
        const sent = await reply(html, replyMarkup);
        cfgDraft.cardMessageId = sent?.result?.message_id || null;
        await saveCfgSession(env, chatId, threadId, cfgDraft);
        return new Response('OK', { status: 200 });
      }

      if (cmd === 'showprompt') {
        const { channelId } = parseChannelAndRest(rawArgs);
        if (!channelId && !threadId) {
          await reply('Send <code>/showprompt @channel-id</code> (or run <code>/showprompt</code> inside a channel Forum Topic).');
          return new Response('OK', { status: 200 });
        }
        const defaults = await fetchChannelDefaults(env, channelId, threadId);
        if (!defaults.channelId) {
          await reply(`⚠️ No channel found for <code>${escapeHtml(channelId || 'topic #' + threadId)}</code>.`);
          return new Response('OK', { status: 200 });
        }
        const current = defaults.channelPrompt?.trim();
        await reply(
          [
            `<b>📝 Permanent Channel Prompt — ${escapeHtml(defaults.channelName || defaults.channelId)}</b> (<code>@${escapeHtml(defaults.channelId)}</code>)`,
            `<b>Tone Preset:</b> <code>${escapeHtml(defaults.tone)}</code>`,
            ``,
            current
              ? `<code>${escapeHtml(current.slice(0, 3200))}</code>`
              : `<i>(None set yet — using the default director &amp; design prompt only.)</i>`,
            ``,
            `<i>Update permanently anytime:</i> <code>/setprompt Your custom channel rules...</code>\n<i>Clear:</i> <code>/setprompt clear</code>`,
          ].join('\n'),
        );
        return new Response('OK', { status: 200 });
      }

      if (cmd === 'setprompt') {
        const { channelId, rest } = parseChannelAndRest(rawArgs);
        if (!channelId && !threadId) {
          await reply('Usage: <code>/setprompt [@channel-id] Your permanent channel instructions...</code> (or run inside a channel Forum Topic).');
          return new Response('OK', { status: 200 });
        }
        if (!rest) {
          await reply(
            `Usage inside a channel topic:\n<code>/setprompt Open with a hook, name the book &amp; author, give 3 crisp Nepali lessons, end with 1 habit.</code>\n\nTo clear: <code>/setprompt clear</code>\nTo view current: <code>/showprompt</code>`,
          );
          return new Response('OK', { status: 200 });
        }
        const isClear = /^clear$/i.test(rest.trim());
        await dispatchGitHub(env, 'telegram_set_prompt', {
          channelId,
          telegramTopicId: threadId || 0,
          customInstructions: isClear ? '' : rest.trim(),
        });
        await reply(
          isClear
            ? `⏳ Clearing permanent prompt for <code>${escapeHtml(channelId ? '@' + channelId : 'topic #' + threadId)}</code> (~15s)…`
            : `⏳ Saving permanent channel prompt for <code>${escapeHtml(channelId ? '@' + channelId : 'topic #' + threadId)}</code> into GitHub (~15s)…`,
        );
        return new Response('OK', { status: 200 });
      }

      if (cmd === 'prompt' || cmd === 'clearprompt') {
        const session = await loadSession(env, chatId, threadId);
        if (!session) {
          await reply('No active draft yet — send <code>/start</code> first!');
          return new Response('OK', { status: 200 });
        }
        session.customPrompt = cmd === 'clearprompt' ? '' : rawArgs;
        session.step = 'configuring';
        await saveSession(env, chatId, threadId, session);
        const { html, replyMarkup } = renderWizardView(session, 'main');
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

      if (cmd === 'make') {
        if (!rawArgs) {
          const session = await loadSession(env, chatId, threadId);
          if (!session || !session.content?.trim()) {
            await reply('Send <code>/start</code> first to enter your topic &amp; pick options, then send <code>/make</code>!');
            return new Response('OK', { status: 200 });
          }
          await launchWizardGeneration(env, chatId, threadId, session);
          return new Response('OK', { status: 200 });
        }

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
        const { html, replyMarkup } = renderWizardView(session, 'main');
        const sent = await reply(html, replyMarkup);
        session.cardMessageId = sent?.result?.message_id || null;
        await saveSession(env, chatId, threadId, session);
        return new Response('OK', { status: 200 });
      }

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
          telegramTopicId: threadId || 0,
          input: rest ? { mode: isYouTubeUrl(rest) ? 'youtube' : 'ai', text: rest } : undefined,
        });
        await reply(
          `⏳ Queued instant <b>/${cmd}</b> for <code>${channelId ? '@' + channelId : 'topic #' + threadId}</code> using channel defaults. Your rendered MP4 will arrive in ~2–3 minutes!`,
        );
        return new Response('OK', { status: 200 });
      }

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

      // Plain text replies during `/setting` or `/start` conversation
      if (!cmd) {
        const cfgState = await loadCfgSession(env, chatId, threadId);
        if (cfgState && (cfgState.step === 'awaiting_prompt' || cfgState.step === 'awaiting_hours')) {
          if (cfgState.step === 'awaiting_hours') {
            const parsed = text
              .split(/[,\s]+/)
              .map((x) => Number.parseInt(x.trim(), 10))
              .filter((n) => Number.isFinite(n) && n >= 0 && n <= 23);
            if (parsed.length === 0) {
              await reply('⚠️ Please reply with numbers 0–23 separated by commas, e.g. <code>2,7,13</code>.');
              return new Response('OK', { status: 200 });
            }
            cfgState.schedule.utcHours = Array.from(new Set(parsed)).sort((a, b) => a - b);
            cfgState.dirty = true;
            cfgState.step = 'browsing';
            await saveCfgSession(env, chatId, threadId, cfgState);
            const { html, replyMarkup } = renderSettingsView(cfgState, 'schedule');
            if (cfgState.cardMessageId) {
              await tgApi(env, 'editMessageText', {
                chat_id: chatId,
                message_id: cfgState.cardMessageId,
                text: html,
                parse_mode: 'HTML',
                reply_markup: replyMarkup,
              });
            }
            await reply(
              `✅ Schedule hours updated to UTC <code>[${cfgState.schedule.utcHours.join(', ')}]</code> (<b>${escapeHtml(formatUtcToNptLabel(cfgState.schedule.utcHours))}</b> NPT). Tap <b>💾 Save Changes to GitHub</b> on the card above!`,
            );
            return new Response('OK', { status: 200 });
          }

          cfgState.promptTuning.customInstructions = text.trim();
          cfgState.dirty = true;
          cfgState.step = 'browsing';
          await saveCfgSession(env, chatId, threadId, cfgState);
          const { html, replyMarkup } = renderSettingsView(cfgState, 'prompt');
          if (cfgState.cardMessageId) {
            await tgApi(env, 'editMessageText', {
              chat_id: chatId,
              message_id: cfgState.cardMessageId,
              text: html,
              parse_mode: 'HTML',
              reply_markup: replyMarkup,
            });
          }
          await reply('✅ Updated permanent channel prompt draft! Tap <b>⬅️ Back</b> → <b>💾 Save Changes to GitHub</b> to commit it.');
          return new Response('OK', { status: 200 });
        }

        const session = await loadSession(env, chatId, threadId);
        if (!session) return new Response('OK', { status: 200 });

        if (session.step === 'awaiting_input') {
          session.content = text;
          if (isYouTubeUrl(text)) session.sourceMode = 'youtube';
          else if (text.length > 280) session.sourceMode = 'script';
          else session.sourceMode = 'ai';
          session.step = 'configuring';

          const { html, replyMarkup } = renderWizardView(session, 'main');
          const sent = await reply(html, replyMarkup);
          session.cardMessageId = sent?.result?.message_id || null;
          await saveSession(env, chatId, threadId, session);
          return new Response('OK', { status: 200 });
        }

        if (session.step === 'awaiting_prompt') {
          session.customPrompt = text;
          session.step = 'configuring';
          await saveSession(env, chatId, threadId, session);

          const { html, replyMarkup } = renderWizardView(session, 'main');
          if (session.cardMessageId) {
            await tgApi(env, 'editMessageText', {
              chat_id: chatId,
              message_id: session.cardMessageId,
              text: html,
              parse_mode: 'HTML',
              reply_markup: replyMarkup,
            });
            await reply('✅ Saved per-topic prompt for <b>this video only</b>! Send <code>/make</code> (or tap 🚀) to generate.');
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
