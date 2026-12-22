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

      if (cmd === 'help') {
        await reply(
          [
            `<b>🎬 Whiteboard Engine Video Bot</b>`,
            ``,
            `1. Send <code>/start</code> (or <code>/start @channel</code> in DM)`,
            `2. Reply with your <b>Topic / Title</b>, <b>YouTube URL</b>, or <b>Script</b>`,
            `3. Tap any setting button to see all choices at once &amp; pick with 1 tap`,
            `4. Send <code>/make</code> (or tap 🚀 Generate) — then <code>/start</code> for your next video!`,
            ``,
            `<b>Commands:</b> <code>/channels</code> • <code>/topicid</code> • <code>/showprompt</code> • <code>/setprompt ...</code> • <code>/prompt ...</code> • <code>/fast ...</code> • <code>/run</code> • <code>/auto on|off</code> • <code>/cancel</code>`,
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

      // Plain text replies during `/start` conversation
      if (!cmd) {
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
