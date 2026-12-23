const ACCENT_COLORS = [
  { hex: '#1e1e1e', label: 'Ink' },
  { hex: '#1971c2', label: 'Blue' },
  { hex: '#e03131', label: 'Crimson' },
  { hex: '#2f9e44', label: 'Emerald' },
  { hex: '#f08c00', label: 'Amber' },
  { hex: '#7048e8', label: 'Violet' },
];

const state = {
  status: null,
  projects: [],
  selectedSlug: null,
  projectDetail: null,
  editableBeats: [],
  selectedBeatIndex: 0,
  dirty: false,
  activeJob: null,
  eventSource: null,
  pendingKeyClears: new Set(),
  videoType: 'whiteboard',
  createMode: 'topic',
  brandKit: null,
  promptConfig: null,
  ytPreview: null,
  publishStatus: null,
  publishQueue: [],
  publishScheduleMode: 'now',
  selectedPublishPlatforms: new Set(['youtube']),
  lastSyncedPublishSlug: null,
  assetLibrary: [],
  assetCategories: [],
  builtInIcons: [],
  assetLabMode: 'script',
  assetPreviewTheme: 'blue',
  assetFlipTick: 0,
  batchPreview: null,
  batchSelectedRowNumbers: new Set(),
  batchRuns: [],
  activeBatchId: null,
};

const $ = (id) => document.getElementById(id);

function showToast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('toast-container').appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.code = data.code;
    throw err;
  }
  return data;
}

function formatTime(ms) {
  const totalSec = Math.max(0, ms) / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = (totalSec - mins * 60).toFixed(1).padStart(4, '0');
  return `${mins}:${secs}`;
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function extractKeyPointsFromBeat(beat) {
  if (Array.isArray(beat.keyPoints) && beat.keyPoints.length > 0) {
    return [beat.keyPoints[0] || '', beat.keyPoints[1] || ''];
  }
  const subTexts = (beat.elements || [])
    .filter((e) => (e.role === 'subtext' || e.role === 'detail') && e.text && !String(e.id || '').includes('callout'))
    .flatMap((e) =>
      e.text
        .split('\n')
        .map((line) => line.replace(/^[•\-*]\s*/, '').trim())
        .filter(Boolean),
    );
  return [subTexts[0] || '', subTexts[1] || ''];
}

function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-pane').forEach((pane) => {
    pane.classList.toggle('active', pane.id === `tab-${tabName}`);
  });
  if (tabName === 'publish') {
    syncPublishComposerToProject();
    void loadPublishStatus();
    void loadPublishQueue();
  } else if (tabName === 'asset-lab') {
    populateAssetLabProjects();
    void loadAssetLibrary();
  } else if (tabName === 'batch') {
    void loadBatchRuns();
  }
}

function populateSidebarVoices() {
  const turboVoices = state.status?.chatterboxTurboVoices || [];
  const edgeVoices = state.status?.edgeVoices || [];
  const geminiVoices = state.status?.geminiVoices || [];
  const localNeVoices = state.status?.localNepaliVoices || [];
  const hasGemini = Boolean(state.status?.geminiConfigured);
  const hasLocalNe = Boolean(state.status?.localNepaliReady);
  const lang = $('opt-language')?.value || 'en';
  const sidebarVoice = $('opt-voice');
  if (!sidebarVoice) return;
  const prevVal = sidebarVoice.value;
  const matchingEdge = edgeVoices.filter((v) => !v.lang || v.lang === lang);
  const otherEdge = edgeVoices.filter((v) => v.lang && v.lang !== lang);

  sidebarVoice.innerHTML =
    lang === 'ne'
      ? hasLocalNe
        ? '<option value="">Auto Nepali (🇳🇵 Local Unlimited — Zero Quota)</option>'
        : hasGemini
          ? '<option value="">Auto Nepali (✨ Gemini Native Puck)</option>'
          : '<option value="">Auto Nepali (Edge Sagar Neural)</option>'
      : hasLocalNe
        ? '<option value="">Auto English (🎙 Chatterbox-Turbo Expressive)</option>'
        : '<option value="">Default (' + escapeHtml(state.status?.activeTts || 'Configured') + ')</option>';

  if (turboVoices.length > 0 && lang === 'en') {
    const grpTurbo = document.createElement('optgroup');
    grpTurbo.label = '🎙 Chatterbox-Turbo (Primary EN — Free Local + [chuckle]/[laugh] + Cloning)';
    for (const v of turboVoices) {
      const opt = document.createElement('option');
      opt.value = `chatterbox-turbo:${v.id}`;
      opt.textContent = `🎙 ${v.label}`;
      grpTurbo.appendChild(opt);
    }
    sidebarVoice.appendChild(grpTurbo);
  }

  if (localNeVoices.length > 0) {
    const grpLocalNe = document.createElement('optgroup');
    grpLocalNe.label = '🇳🇵 Local Nepali Neural (100% Free Unlimited — No Quota!)';
    for (const v of localNeVoices) {
      const opt = document.createElement('option');
      opt.value = `local-ne:${v.id}`;
      opt.textContent = `🇳🇵 ${v.label}`;
      grpLocalNe.appendChild(opt);
    }
    sidebarVoice.appendChild(grpLocalNe);
  }

  if (geminiVoices.length > 0) {
    const grpGem = document.createElement('optgroup');
    grpGem.label = hasGemini
      ? '✨ Gemini Native Expressive (API Quota)'
      : '✨ Gemini Native Expressive (Needs GEMINI_API_KEY)';
    for (const v of geminiVoices) {
      const opt = document.createElement('option');
      opt.value = `gemini:${v.id}`;
      opt.textContent = `✨ ${v.label}`;
      grpGem.appendChild(opt);
    }
    sidebarVoice.appendChild(grpGem);
  }

  const grpEdge = document.createElement('optgroup');
  grpEdge.label = 'Microsoft Edge Neural (Free Unlimited — Fast Cloud)';
  for (const v of [...matchingEdge, ...otherEdge]) {
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = v.label;
    grpEdge.appendChild(opt);
  }
  sidebarVoice.appendChild(grpEdge);

  if (prevVal && [...sidebarVoice.options].some((o) => o.value === prevVal)) {
    sidebarVoice.value = prevVal;
  } else if (lang === 'en' && hasLocalNe && turboVoices.length > 0) {
    sidebarVoice.value = `chatterbox-turbo:${state.status?.settings?.CHATTERBOX_TURBO_VOICE || 'turbo-male'}`;
  } else if (lang === 'ne' && hasLocalNe) {
    sidebarVoice.value = `local-ne:${state.status?.settings?.LOCAL_NEPALI_VOICE || 'piper-kala'}`;
  } else if (lang === 'ne' && hasGemini) {
    sidebarVoice.value = `gemini:${state.status?.settings?.GEMINI_TTS_VOICE || 'Puck'}`;
  } else if (lang === 'ne' && matchingEdge.length > 0) {
    sidebarVoice.value = matchingEdge[0].id;
  }
}

function updateDurationDensityHint() {
  const sec = Number.parseInt($('opt-duration')?.value || '90', 10) || 90;
  const lang = $('opt-language')?.value || 'en';
  const estBeats = Math.max(5, Math.min(34, Math.round(sec / 5.7)));
  const speakingSec = Math.max(15, sec - (estBeats - 1) * 0.32 - 2.2);
  const estWords = Math.round(speakingSec * (lang === 'ne' ? 1.55 : 2.25));
  const el = $('duration-density-hint');
  if (el) {
    el.textContent = `Target: ${sec}s → ~${estBeats} continuous visual beats (~${estWords} ${lang === 'ne' ? 'Nepali ' : ''}words)`;
  }
}

// ── Status & Settings ─────────────────────────────────────────────
async function loadStatus() {
  const status = await api('/api/status');
  state.status = status;

  const llmPill = $('pill-llm');
  llmPill.textContent = `LLM: ${status.activeLlm}`;
  llmPill.classList.toggle('active-cloud', Boolean(status.llmConfigured));
  llmPill.classList.toggle('warn-pill', !status.llmConfigured);

  const banner = $('llm-setup-banner');
  if (banner) {
    banner.classList.toggle('hidden', Boolean(status.llmConfigured));
  }

  const ttsPill = $('pill-tts');
  ttsPill.textContent = `TTS: ${status.activeTts}`;
  ttsPill.classList.toggle('active-cloud', !status.activeTts.startsWith('Local'));

  // Populate Edge Neural voice dropdowns
  populateSidebarVoices();
  updateDurationDensityHint();
  const voices = status.edgeVoices || [];

  const settingsEdgeVoice = $('set-edge-voice');
  settingsEdgeVoice.innerHTML = '';
  for (const v of voices) {
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = v.label;
    settingsEdgeVoice.appendChild(opt);
  }

  const settingsTurboVoice = $('set-turbo-voice');
  if (settingsTurboVoice) {
    settingsTurboVoice.innerHTML = '';
    for (const v of status.chatterboxTurboVoices || []) {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = v.label;
      settingsTurboVoice.appendChild(opt);
    }
  }

  const settingsLocalNeVoice = $('set-local-nepali-voice');
  if (settingsLocalNeVoice) {
    settingsLocalNeVoice.innerHTML = '';
    for (const v of status.localNepaliVoices || []) {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = v.label;
      settingsLocalNeVoice.appendChild(opt);
    }
  }

  const settingsGeminiVoice = $('set-gemini-voice');
  if (settingsGeminiVoice) {
    settingsGeminiVoice.innerHTML = '';
    for (const v of status.geminiVoices || []) {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = v.label;
      settingsGeminiVoice.appendChild(opt);
    }
  }

  if (status.activeJobId && (!state.activeJob || state.activeJob.id !== status.activeJobId)) {
    connectJobStream(status.activeJobId);
  }
}

function openSettingsModal() {
  if (!state.status) return;
  const s = state.status.settings;
  state.pendingKeyClears.clear();

  $('set-openai-key').value = '';
  $('set-gemini-key').value = '';
  $('set-eleven-key').value = '';
  if ($('set-pexels-key')) $('set-pexels-key').value = '';
  if ($('set-pixabay-key')) $('set-pixabay-key').value = '';
  if ($('set-groq-key')) $('set-groq-key').value = '';
  if ($('set-openrouter-key')) $('set-openrouter-key').value = '';
  if ($('set-tg-token')) $('set-tg-token').value = '';
  if ($('set-hf-token')) $('set-hf-token').value = '';
  if ($('set-tt-key')) $('set-tt-key').value = '';
  if ($('set-tt-secret')) $('set-tt-secret').value = '';
  if ($('set-tt-refresh')) $('set-tt-refresh').value = '';

  const showMask = (elId, secretObj, emptyLabel = '(not set)') => {
    const el = $(elId);
    if (!el) return;
    el.textContent = secretObj?.configured ? `(set: ${secretObj.preview})` : emptyLabel;
  };
  showMask('status-groq-key', s.GROQ_API_KEY, '(recommended fallback)');
  showMask('status-openrouter-key', s.OPENROUTER_API_KEY, '(recommended fallback)');
  showMask('status-tg-token', s.TELEGRAM_BOT_TOKEN, '(not set)');
  showMask('status-hf-token', s.HF_NEWS_API_TOKEN, '(optional)');
  showMask('status-tt-key', s.TIKTOK_CLIENT_KEY, '(optional)');
  showMask('status-tt-secret', s.TIKTOK_CLIENT_SECRET, '(optional)');
  showMask('status-tt-refresh', s.TIKTOK_REFRESH_TOKEN, '(optional)');
  if ($('set-groq-model')) $('set-groq-model').value = s.GROQ_MODEL || 'llama-3.3-70b-versatile';
  if ($('set-openrouter-model')) $('set-openrouter-model').value = s.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free';
  if ($('set-tg-chat-id')) $('set-tg-chat-id').value = s.TELEGRAM_CHAT_ID || '';

  $('status-openai-key').textContent = s.OPENAI_API_KEY.configured
    ? `(set: ${s.OPENAI_API_KEY.preview})`
    : '(not set)';
  $('status-gemini-key').textContent = s.GEMINI_API_KEY.configured
    ? `(set: ${s.GEMINI_API_KEY.preview})`
    : '(not set)';
  $('status-eleven-key').textContent = s.ELEVENLABS_API_KEY.configured
    ? `(set: ${s.ELEVENLABS_API_KEY.preview})`
    : '(not set)';
  if ($('status-pexels-key')) {
    $('status-pexels-key').textContent = s.PEXELS_API_KEY?.configured
      ? `(set: ${s.PEXELS_API_KEY.preview})`
      : '(optional)';
  }
  if ($('status-pixabay-key')) {
    $('status-pixabay-key').textContent = s.PIXABAY_API_KEY?.configured
      ? `(set: ${s.PIXABAY_API_KEY.preview})`
      : '(optional)';
  }

  $('set-tts-provider').value = s.TTS_PROVIDER || 'auto';
  if ($('set-turbo-voice')) $('set-turbo-voice').value = s.CHATTERBOX_TURBO_VOICE || 'turbo-male';
  if ($('set-turbo-ref-wav')) $('set-turbo-ref-wav').value = s.CHATTERBOX_REF_WAV || '';
  $('set-edge-voice').value = s.EDGE_TTS_VOICE || 'en-US-AndrewNeural';
  if ($('set-local-nepali-voice')) $('set-local-nepali-voice').value = s.LOCAL_NEPALI_VOICE || 'piper-kala';
  if ($('set-nepali-ref-wav')) $('set-nepali-ref-wav').value = s.NEPALI_CLONE_REF_WAV || '';
  if ($('set-nepali-ref-text')) $('set-nepali-ref-text').value = s.NEPALI_CLONE_REF_TEXT || '';
  if ($('set-gemini-voice')) $('set-gemini-voice').value = s.GEMINI_TTS_VOICE || 'Puck';
  if ($('set-gemini-tts-model')) {
    $('set-gemini-tts-model').value = s.GEMINI_TTS_MODEL || 'gemini-3.1-flash-tts-preview';
  }
  $('set-openai-base-url').value = s.OPENAI_BASE_URL || '';
  $('set-openai-model').value = s.OPENAI_MODEL;
  $('set-openai-tts-model').value = s.OPENAI_TTS_MODEL || 'tts-1-hd';
  $('set-openai-voice').value = s.OPENAI_TTS_VOICE;
  $('set-gemini-model').value = s.GEMINI_MODEL;
  $('set-eleven-voice').value = s.ELEVENLABS_VOICE_ID;
  $('set-eleven-model').value = s.ELEVENLABS_MODEL_ID;

  $('settings-modal').classList.remove('hidden');
}

function closeSettingsModal() {
  $('settings-modal').classList.add('hidden');
}

async function handleSaveSettings(event) {
  event.preventDefault();
  const payload = {
    TTS_PROVIDER: $('set-tts-provider').value,
    CHATTERBOX_TURBO_VOICE: $('set-turbo-voice')?.value || 'turbo-male',
    CHATTERBOX_REF_WAV: $('set-turbo-ref-wav')?.value.trim() || '',
    EDGE_TTS_VOICE: $('set-edge-voice').value,
    LOCAL_NEPALI_VOICE: $('set-local-nepali-voice')?.value || 'piper-kala',
    NEPALI_CLONE_REF_WAV: $('set-nepali-ref-wav')?.value.trim() || '',
    NEPALI_CLONE_REF_TEXT: $('set-nepali-ref-text')?.value.trim() || '',
    GEMINI_TTS_VOICE: $('set-gemini-voice')?.value || 'Puck',
    GEMINI_TTS_MODEL: $('set-gemini-tts-model')?.value.trim() || 'gemini-3.1-flash-tts-preview',
    OPENAI_BASE_URL: $('set-openai-base-url').value.trim(),
    OPENAI_MODEL: $('set-openai-model').value.trim(),
    OPENAI_TTS_MODEL: $('set-openai-tts-model').value,
    OPENAI_TTS_VOICE: $('set-openai-voice').value,
    GEMINI_MODEL: $('set-gemini-model').value.trim(),
    GROQ_MODEL: $('set-groq-model')?.value.trim() || 'llama-3.3-70b-versatile',
    OPENROUTER_MODEL: $('set-openrouter-model')?.value.trim() || 'meta-llama/llama-3.3-70b-instruct:free',
    TELEGRAM_CHAT_ID: $('set-tg-chat-id')?.value.trim() || '',
    ELEVENLABS_VOICE_ID: $('set-eleven-voice').value.trim(),
    ELEVENLABS_MODEL_ID: $('set-eleven-model').value.trim(),
  };

  const openaiKey = $('set-openai-key').value.trim();
  const geminiKey = $('set-gemini-key').value.trim();
  const elevenKey = $('set-eleven-key').value.trim();
  const pexelsKey = $('set-pexels-key')?.value.trim() || '';
  const pixabayKey = $('set-pixabay-key')?.value.trim() || '';

  if (openaiKey) payload.OPENAI_API_KEY = openaiKey;
  else if (state.pendingKeyClears.has('OPENAI_API_KEY')) payload.OPENAI_API_KEY = '';

  if (geminiKey) payload.GEMINI_API_KEY = geminiKey;
  else if (state.pendingKeyClears.has('GEMINI_API_KEY')) payload.GEMINI_API_KEY = '';

  if (elevenKey) payload.ELEVENLABS_API_KEY = elevenKey;
  else if (state.pendingKeyClears.has('ELEVENLABS_API_KEY')) payload.ELEVENLABS_API_KEY = '';

  if (pexelsKey) payload.PEXELS_API_KEY = pexelsKey;
  else if (state.pendingKeyClears.has('PEXELS_API_KEY')) payload.PEXELS_API_KEY = '';

  if (pixabayKey) payload.PIXABAY_API_KEY = pixabayKey;
  else if (state.pendingKeyClears.has('PIXABAY_API_KEY')) payload.PIXABAY_API_KEY = '';

  const secretInputs = [
    ['GROQ_API_KEY', 'set-groq-key'],
    ['OPENROUTER_API_KEY', 'set-openrouter-key'],
    ['TELEGRAM_BOT_TOKEN', 'set-tg-token'],
    ['HF_NEWS_API_TOKEN', 'set-hf-token'],
    ['TIKTOK_CLIENT_KEY', 'set-tt-key'],
    ['TIKTOK_CLIENT_SECRET', 'set-tt-secret'],
    ['TIKTOK_REFRESH_TOKEN', 'set-tt-refresh'],
  ];
  for (const [envKey, elId] of secretInputs) {
    const v = $(elId)?.value.trim() || '';
    if (v) payload[envKey] = v;
    else if (state.pendingKeyClears.has(envKey)) payload[envKey] = '';
  }

  try {
    await api('/api/settings', { method: 'POST', body: JSON.stringify(payload) });
    await loadStatus();
    closeSettingsModal();
    showToast('Settings saved to .env and applied live.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ── Projects Library ──────────────────────────────────────────────
async function loadProjects(selectSlugIfNone = true) {
  const { projects } = await api('/api/projects');
  state.projects = projects;
  renderProjectList();

  if (selectSlugIfNone && !state.selectedSlug && projects.length > 0) {
    await selectProject(projects[0].slug);
  }
}

function renderProjectList() {
  const container = $('project-list');
  if (state.projects.length === 0) {
    container.innerHTML = '<div class="empty-mini">No projects yet. Create one above!</div>';
    return;
  }

  container.innerHTML = '';
  for (const proj of state.projects) {
    const item = document.createElement('div');
    item.className = `project-item${proj.slug === state.selectedSlug ? ' selected' : ''}`;
    item.dataset.slug = proj.slug;

    const top = document.createElement('div');
    top.className = 'project-item-top';

    const title = document.createElement('div');
    title.className = 'project-item-title';
    title.textContent = proj.title;

    const delBtn = document.createElement('button');
    delBtn.className = 'btn-delete-project';
    delBtn.type = 'button';
    delBtn.title = 'Delete project';
    delBtn.textContent = '🗑';
    delBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!window.confirm(`Delete "${proj.title}" and all its files?`)) return;
      try {
        await api(`/api/projects/${encodeURIComponent(proj.slug)}`, { method: 'DELETE' });
        showToast(`Deleted "${proj.title}"`, 'info');
        if (state.selectedSlug === proj.slug) {
          state.selectedSlug = null;
          state.projectDetail = null;
          renderEmptyProjectViews();
        }
        await loadProjects(true);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    top.append(title, delBtn);

    const meta = document.createElement('div');
    meta.className = 'project-item-meta';

    const statusBadge = document.createElement('span');
    statusBadge.className = `badge ${proj.hasVideo ? 'success' : 'info'}`;
    statusBadge.textContent = proj.hasVideo ? 'Video Ready' : 'Draft';
    meta.appendChild(statusBadge);

    if (proj.beatCount > 0) {
      const b = document.createElement('span');
      b.textContent = `${proj.beatCount} beats`;
      meta.appendChild(b);
    }
    if (proj.durationSec) {
      const d = document.createElement('span');
      d.textContent = `${proj.durationSec.toFixed(1)}s`;
      meta.appendChild(d);
    }

    item.append(top, meta);
    item.addEventListener('click', () => selectProject(proj.slug));
    container.appendChild(item);
  }
}

function renderEmptyProjectViews() {
  $('stage-project-title').textContent = 'Select or Create a Project';
  $('stage-project-badges').innerHTML = '';
  $('storyboard-empty').classList.remove('hidden');
  $('storyboard-content').classList.add('hidden');
  $('player-empty').classList.remove('hidden');
  $('player-content').classList.add('hidden');
}

async function selectProject(slug) {
  try {
    const detail = await api(`/api/projects/${encodeURIComponent(slug)}`);
    state.selectedSlug = slug;
    state.projectDetail = detail;
    state.dirty = false;
    state.selectedBeatIndex = 0;

    if (detail.storyboard) {
      state.editableBeats = detail.storyboard.beats.map((b) => {
        const [kp1, kp2] = extractKeyPointsFromBeat(b);
        return {
          beatId: b.beatId,
          title: b.title,
          narration: b.narration,
          sceneType: b.sceneType,
          primaryIcon: b.primaryIcon,
          secondaryIcon: b.secondaryIcon,
          githubIcon: b.githubIcon || '',
          secondaryGithubIcon: b.secondaryGithubIcon || '',
          highlightPhrase: b.highlightPhrase || '',
          visualDirective: b.visualDirective,
          actionLabel: b.actionLabel,
          assetId: b.assetId,
          heroStat: b.heroStat,
          quoteText: b.quoteText,
          speaker: b.speaker,
          diagramItems: b.diagramItems,
          nodeShape: b.nodeShape || 'rectangle',
          nodeSize: b.nodeSize || 'medium',
          visualStyle: b.visualStyle || 'illustrated',
          accentColor: b.accentColor || '#1e1e1e',
          keyPoints: [kp1, kp2],
          calloutNote: b.calloutNote || '',
          connectorLabel: b.connectorArrow?.label || '',
          startTimeMs: b.startTimeMs,
          endTimeMs: b.endTimeMs,
        };
      });
    } else {
      state.editableBeats = [];
    }

    renderProjectList();
    renderStageHeader();
    renderStoryboardView();
    renderPlayerView();
    syncPublishComposerToProject();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderStageHeader() {
  const detail = state.projectDetail;
  if (!detail) {
    renderEmptyProjectViews();
    return;
  }
  const s = detail.summary;
  $('stage-project-title').textContent = s.title;

  const badges = $('stage-project-badges');
  badges.innerHTML = '';

  const addBadge = (text, cls = '') => {
    const el = document.createElement('span');
    el.className = `badge ${cls}`;
    el.textContent = text;
    badges.appendChild(el);
  };

  addBadge(s.hasVideo ? 'Video Ready' : 'Storyboard Draft', s.hasVideo ? 'success' : 'info');
  addBadge(
    detail.storyboard?.videoType === 'kinetic-info' ? '⚡ Big-Text Info + Subtitles' : '✎ Whiteboard Sketch',
    detail.storyboard?.videoType === 'kinetic-info' ? 'info' : '',
  );
  if (detail.storyboard?.sourceVideo?.channel) {
    addBadge(`▶ YouTube: ${detail.storyboard.sourceVideo.channel}`, 'info');
  }
  if (detail.storyboard?.brandTheme?.brandName) {
    addBadge(`🎨 ${detail.storyboard.brandTheme.brandName}`);
  }
  if (detail.storyboard?.videoFormat) {
    addBadge(`Format: ${detail.storyboard.videoFormat}`);
  }
  if (detail.storyboard?.language === 'ne') {
    addBadge('नेपाली (Nepali)', 'info');
  }
  if (detail.storyboard?.presentationStyle) {
    addBadge(`Style: ${detail.storyboard.presentationStyle}`);
  }
  if (detail.storyboard?.layoutMode) addBadge(`Layout: ${detail.storyboard.layoutMode}`);
  if (s.beatCount) addBadge(`${s.beatCount} beats`);
  if (s.wordCount) addBadge(`${s.wordCount} words`);
  if (s.durationSec) addBadge(`${s.durationSec.toFixed(1)}s`);
  if (s.videoSizeBytes) addBadge(formatBytes(s.videoSizeBytes));
}

// ── Storyboard Canvas SVG Preview & Editor ────────────────────────
function renderStoryboardView() {
  const sb = state.projectDetail?.storyboard;
  if (!sb) {
    $('storyboard-empty').classList.remove('hidden');
    $('storyboard-content').classList.add('hidden');
    return;
  }

  $('storyboard-empty').classList.add('hidden');
  $('storyboard-content').classList.remove('hidden');
  $('edit-project-title').value = sb.title;

  updateCanvasStats();
  renderViralBriefCard(sb);
  const isKinetic = sb.videoType === 'kinetic-info';
  $('canvas-toolbar-title').textContent = isKinetic
    ? '⚡ Kinetic Big-Text Info Slides (GitHub Icons + Highlighted Subtitles)'
    : 'Whiteboard Spatial Map';
  $('canvas-toolbar-sub').textContent = isKinetic
    ? 'Click any info slide to edit its text, GitHub icon, or highlight phrase'
    : 'Click any node to jump to its beat editor';
  $('canvas-preview-svg').classList.toggle('hidden', isKinetic);
  $('kinetic-preview-grid').classList.toggle('hidden', !isKinetic);
  $('btn-compile-excalimate')?.classList.toggle('hidden', isKinetic);

  if (isKinetic) {
    renderKineticPreviewDeck(sb);
  } else {
    renderCanvasSvg(sb);
  }
  renderBeatCards();
}

function renderViralBriefCard(storyboard) {
  const card = $('viral-brief-card');
  const body = $('viral-brief-body');
  const badge = $('viral-brief-badge');
  if (!card || !body) return;
  const vb = storyboard?.viralBrief;
  if (!vb) {
    card.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');
  if (badge) badge.textContent = `${vb.hookFormula} • ${(vb.majorTakeaways || []).length} major takeaways`;
  const takeawaysHtml = (vb.majorTakeaways || [])
    .map(
      (t, i) => `
      <div class="viral-takeaway-item">
        <div style="display:flex;justify-content:space-between;gap:6px;align-items:center">
          <strong>#${i + 1} ${escapeHtml(t.punchWords || 'Takeaway')}</strong>
          <span class="badge">${escapeHtml(t.emotionalTrigger || 'clarity')}</span>
        </div>
        <div>${escapeHtml(t.claim)}</div>
        ${t.visualMetaphor ? `<div class="toolbar-sub">Visual: ${escapeHtml(t.visualMetaphor)}</div>` : ''}
      </div>`,
    )
    .join('');

  body.innerHTML = `
    <div><strong>Opening Hook (0–3s):</strong> ${escapeHtml(vb.openingHook)}</div>
    <div class="viral-takeaway-grid">${takeawaysHtml}</div>
    ${vb.shareableTakeaway ? `<div class="toolbar-sub"><strong>Shareable Payoff:</strong> ${escapeHtml(vb.shareableTakeaway)}</div>` : ''}
  `;
}

function renderKineticPreviewDeck(storyboard) {
  const grid = $('kinetic-preview-grid');
  if (!grid) return;
  grid.innerHTML = '';

  const sourceLabels = {
    'open-video': '🎬 Short Video',
    'open-image': '📷 Open Photo',
    'echarts-graph': '📊 ECharts/Rough',
    'github-undraw': '🎨 unDraw GitHub',
    'github-brand': 'SimpleIcons',
    'github-illustration': 'OpenMoji',
    'github-duotone': 'Phosphor',
    'github-icon': 'Lucide',
    'custom-svg': 'Custom SVG',
  };

  (storyboard.beats || []).forEach((beat, idx) => {
    const card = document.createElement('div');
    card.className = `kinetic-slide-card${idx === state.selectedBeatIndex ? ' selected' : ''}`;
    card.addEventListener('click', () => {
      state.selectedBeatIndex = idx;
      renderKineticPreviewDeck(storyboard);
      document.querySelectorAll('.beat-card').forEach((c, cIdx) => {
        c.classList.toggle('selected', cIdx === idx);
        if (cIdx === idx) c.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });

    const dir = beat.visualDirective;
    const visSource = dir?.source || 'github-icon';
    const iconSlug = dir?.slug || beat.githubIcon || beat.primaryIcon || 'sparkles';
    const isColor = visSource === 'github-illustration' || visSource === 'custom-svg';
    const iconUrl = `/api/github-icons/${encodeURIComponent(iconSlug)}?source=${encodeURIComponent(visSource)}&hint=${encodeURIComponent(beat.title || '')}`;
    const words = (beat.narration || '').trim().split(/\s+/).slice(0, 9);
    const activeIdx = Math.min(words.length - 1, 2);
    const subPreview = words
      .map((w, wi) => (wi === activeIdx ? `<mark>${escapeHtml(w)}</mark>` : escapeHtml(w)))
      .join(' ');

    const tagBadge = dir?.viralTag ? `<span class="badge success">${escapeHtml(dir.viralTag)}</span>` : '';

    card.innerHTML = `
      <div class="kinetic-slide-top">
        <div class="kinetic-slide-icon${isColor ? ' is-color' : ''}"><img src="${iconUrl}" alt="${escapeHtml(iconSlug)}" loading="lazy" /></div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">
          ${tagBadge}
          <span class="badge info">${escapeHtml(sourceLabels[visSource] || visSource)} • ${escapeHtml(dir?.animation || 'stroke-draw')}</span>
        </div>
      </div>
      <div class="kinetic-slide-title">${escapeHtml(beat.title)}</div>
      <div class="kinetic-slide-sub">${subPreview}${words.length >= 9 ? '…' : ''}</div>
    `;
    grid.appendChild(card);
  });
}

function updateCanvasStats() {
  const words = state.editableBeats
    .map((b) => (b.narration || '').trim().split(/\s+/).filter(Boolean).length)
    .reduce((a, b) => a + b, 0);
  const estSec = Math.round(words * 0.4 + Math.max(0, state.editableBeats.length - 1) * 0.35 + 2.3);
  const layoutLabel = state.projectDetail?.storyboard?.layoutMode
    ? `Layout: ${state.projectDetail.storyboard.layoutMode} • `
    : '';
  $('canvas-stats').textContent = `${layoutLabel}${state.editableBeats.length} beats • ${words} words • ~${estSec}s est.${
    state.dirty ? ' • Unsaved changes' : ''
  }`;
}

function renderCanvasSvg(storyboard) {
  const svg = $('canvas-preview-svg');
  const wrap = $('canvas-preview-wrap');
  if (wrap) {
    wrap.style.backgroundColor =
      storyboard.canvasBackground || storyboard.brandTheme?.backgroundColor || '#ffffff';
  }
  const ns = 'http://www.w3.org/2000/svg';
  svg.innerHTML = '';

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const track = (x, y, w = 0, h = 0) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  };

  // Defs for arrowheads across all stroke colors used on this board
  const defs = document.createElementNS(ns, 'defs');
  const arrowColors = new Set(['#1e1e1e', '#1971c2', '#e03131', '#2f9e44', '#f08c00', '#7048e8']);
  for (const beat of storyboard.beats) {
    if (beat.connectorArrow?.strokeColor) arrowColors.add(beat.connectorArrow.strokeColor);
    for (const el of beat.elements || []) {
      if (el.type === 'arrow' && el.strokeColor) arrowColors.add(el.strokeColor);
    }
  }
  for (const color of arrowColors) {
    const cleanId = color.replace(/[^a-zA-Z0-9]/g, '');
    const marker = document.createElementNS(ns, 'marker');
    marker.setAttribute('id', `arr-${cleanId}`);
    marker.setAttribute('viewBox', '0 0 10 10');
    marker.setAttribute('refX', '8');
    marker.setAttribute('refY', '5');
    marker.setAttribute('markerWidth', '7');
    marker.setAttribute('markerHeight', '7');
    marker.setAttribute('orient', 'auto-start-reverse');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M 0 1 L 10 5 L 0 9 z');
    path.setAttribute('fill', color);
    marker.appendChild(path);
    defs.appendChild(marker);
  }
  svg.appendChild(defs);

  const buildPolylinePath = (ox, oy, pts) => {
    if (!pts || pts.length < 2) return '';
    if (pts.length === 3) {
      return `M ${ox + pts[0][0]} ${oy + pts[0][1]} Q ${ox + pts[1][0]} ${oy + pts[1][1]} ${ox + pts[2][0]} ${oy + pts[2][1]}`;
    }
    return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${ox + p[0]} ${oy + p[1]}`).join(' ');
  };

  storyboard.beats.forEach((beat, idx) => {
    // Sweeping connector arrow (supports 2 or 3+ curved points)
    if (beat.connectorArrow) {
      const a = beat.connectorArrow;
      const stroke = a.strokeColor || '#1e1e1e';
      const pathEl = document.createElementNS(ns, 'path');
      pathEl.setAttribute('d', buildPolylinePath(a.x, a.y, a.points));
      pathEl.setAttribute('fill', 'none');
      pathEl.setAttribute('stroke', stroke);
      pathEl.setAttribute('stroke-width', '2.6');
      pathEl.setAttribute('stroke-linecap', 'round');
      pathEl.setAttribute('marker-end', `url(#arr-${stroke.slice(1)})`);
      svg.appendChild(pathEl);
      for (const [px, py] of a.points) {
        track(a.x + px, a.y + py, 10, 10);
      }
    }

    const g = document.createElementNS(ns, 'g');
    g.setAttribute('class', `canvas-beat-group${idx === state.selectedBeatIndex ? ' selected' : ''}`);
    g.addEventListener('click', () => {
      state.selectedBeatIndex = idx;
      renderCanvasSvg(storyboard);
      document.querySelectorAll('.beat-card').forEach((card, cIdx) => {
        card.classList.toggle('selected', cIdx === idx);
        if (cIdx === idx) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });

    for (const el of beat.elements) {
      const stroke = el.strokeColor || '#1e1e1e';
      const dash = el.strokeStyle === 'dashed' ? '8 5' : el.strokeStyle === 'dotted' ? '2 5' : '';
      const rotDeg = el.angle ? (el.angle * 180) / Math.PI : 0;

      if (el.type === 'line' || el.type === 'arrow') {
        const pts = el.points && el.points.length >= 2 ? el.points : [[0, 0], [el.width || 60, el.height || 0]];
        for (const [px, py] of pts) track(el.x + px, el.y + py, 4, 4);
        const pathEl = document.createElementNS(ns, 'path');
        pathEl.setAttribute('d', buildPolylinePath(el.x, el.y, pts));
        const isClosed =
          el.type === 'line' &&
          pts.length >= 3 &&
          Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]) < 4;
        pathEl.setAttribute(
          'fill',
          isClosed && el.backgroundColor && el.backgroundColor !== 'transparent' ? el.backgroundColor : 'none',
        );
        pathEl.setAttribute('stroke', stroke);
        pathEl.setAttribute('stroke-width', String(el.strokeWidth || 2.2));
        pathEl.setAttribute('stroke-linecap', 'round');
        pathEl.setAttribute('stroke-linejoin', 'round');
        if (dash) pathEl.setAttribute('stroke-dasharray', dash);
        if (el.type === 'arrow' && el.role !== 'header') {
          pathEl.setAttribute('marker-end', `url(#arr-${stroke.slice(1)})`);
        }
        g.appendChild(pathEl);
        continue;
      }

      track(el.x, el.y, el.width, el.height);
      const cx = el.x + el.width / 2;
      const cy = el.y + el.height / 2;
      const rotAttr = Math.abs(rotDeg) > 0.1 ? `rotate(${rotDeg.toFixed(1)} ${cx} ${cy})` : '';

      if (el.type === 'rectangle') {
        const rect = document.createElementNS(ns, 'rect');
        rect.setAttribute('x', String(el.x));
        rect.setAttribute('y', String(el.y));
        rect.setAttribute('width', String(el.width));
        rect.setAttribute('height', String(el.height));
        rect.setAttribute('rx', '12');
        rect.setAttribute('fill', el.backgroundColor === 'transparent' ? 'none' : el.backgroundColor);
        rect.setAttribute('stroke', stroke);
        rect.setAttribute('stroke-width', String(el.strokeWidth || 2.2));
        if (dash) rect.setAttribute('stroke-dasharray', dash);
        if (rotAttr) rect.setAttribute('transform', rotAttr);
        if (el.role === 'node') rect.setAttribute('class', 'canvas-node-outline');
        g.appendChild(rect);
      } else if (el.type === 'ellipse') {
        const ell = document.createElementNS(ns, 'ellipse');
        ell.setAttribute('cx', String(cx));
        ell.setAttribute('cy', String(cy));
        ell.setAttribute('rx', String(el.width / 2));
        ell.setAttribute('ry', String(el.height / 2));
        ell.setAttribute('fill', el.backgroundColor === 'transparent' ? 'none' : el.backgroundColor);
        ell.setAttribute('stroke', stroke);
        ell.setAttribute('stroke-width', String(el.strokeWidth || 2.2));
        if (dash) ell.setAttribute('stroke-dasharray', dash);
        if (rotAttr) ell.setAttribute('transform', rotAttr);
        if (el.role === 'node') ell.setAttribute('class', 'canvas-node-outline');
        g.appendChild(ell);
      } else if (el.type === 'diamond') {
        const poly = document.createElementNS(ns, 'polygon');
        poly.setAttribute(
          'points',
          `${cx},${el.y} ${el.x + el.width},${cy} ${cx},${el.y + el.height} ${el.x},${cy}`,
        );
        poly.setAttribute('fill', el.backgroundColor === 'transparent' ? 'none' : el.backgroundColor);
        poly.setAttribute('stroke', stroke);
        poly.setAttribute('stroke-width', String(el.strokeWidth || 2.2));
        poly.setAttribute('stroke-linejoin', 'round');
        if (dash) poly.setAttribute('stroke-dasharray', dash);
        if (rotAttr) poly.setAttribute('transform', rotAttr);
        if (el.role === 'node') poly.setAttribute('class', 'canvas-node-outline');
        g.appendChild(poly);
      } else if (el.type === 'image' && el.imageDataUrl) {
        if (typeof el.flipbookFrameIndex === 'number' && el.flipbookFrameIndex > 0) {
          continue;
        }
        const imgEl = document.createElementNS(ns, 'image');
        imgEl.setAttribute('x', String(el.x));
        imgEl.setAttribute('y', String(el.y));
        imgEl.setAttribute('width', String(el.width));
        imgEl.setAttribute('height', String(el.height));
        imgEl.setAttribute('href', el.imageDataUrl);
        imgEl.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        if (rotAttr) imgEl.setAttribute('transform', rotAttr);
        g.appendChild(imgEl);
      } else if (el.type === 'text' && el.text) {
        const lines = el.text.split('\n');
        const fontSize = el.fontSize || 18;
        const align = el.textAlign || 'center';
        const anchor = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle';
        const tx = align === 'left' ? el.x : align === 'right' ? el.x + el.width : cx;

        const textEl = document.createElementNS(ns, 'text');
        textEl.setAttribute('x', String(tx));
        textEl.setAttribute('y', String(el.y + fontSize));
        textEl.setAttribute('fill', stroke);
        textEl.setAttribute('font-size', String(fontSize));
        textEl.setAttribute('font-family', 'Virgil, "Noto Sans Devanagari", cursive, sans-serif');
        textEl.setAttribute('text-anchor', anchor);
        if (rotAttr) textEl.setAttribute('transform', rotAttr);

        lines.forEach((lineText, lineIdx) => {
          const tspan = document.createElementNS(ns, 'tspan');
          tspan.setAttribute('x', String(tx));
          if (lineIdx > 0) tspan.setAttribute('dy', String(Math.round(fontSize * 1.25)));
          tspan.textContent = lineText;
          textEl.appendChild(tspan);
        });
        g.appendChild(textEl);
      }
    }

    svg.appendChild(g);
  });

  if (Number.isFinite(minX)) {
    const pad = 70;
    svg.setAttribute(
      'viewBox',
      `${minX - pad} ${minY - pad} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`,
    );
  }
}

function renderBeatCards() {
  const list = $('beat-editor-list');
  list.innerHTML = '';

  state.editableBeats.forEach((beat, idx) => {
    const card = document.createElement('div');
    card.className = `beat-card${idx === state.selectedBeatIndex ? ' selected' : ''}`;
    card.addEventListener('click', () => {
      if (state.selectedBeatIndex !== idx) {
        state.selectedBeatIndex = idx;
        document.querySelectorAll('.beat-card').forEach((c, i) => c.classList.toggle('selected', i === idx));
        if (state.projectDetail?.storyboard) {
          renderCanvasSvg(state.projectDetail.storyboard);
        }
      }
    });

    // Header
    const header = document.createElement('div');
    header.className = 'beat-card-header';

    const pill = document.createElement('div');
    pill.className = 'beat-num-pill';
    pill.innerHTML = `<span class="beat-color-dot" style="background:${beat.accentColor}"></span> Beat ${idx + 1}`;
    if (beat.startTimeMs != null && beat.endTimeMs != null) {
      const ts = document.createElement('span');
      ts.className = 'chapter-time';
      ts.textContent = `${formatTime(beat.startTimeMs)} – ${formatTime(beat.endTimeMs)}`;
      pill.appendChild(ts);
    }

    const controls = document.createElement('div');
    controls.className = 'beat-card-controls';

    const mkBtn = (label, title, disabled, handler) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn-icon';
      b.textContent = label;
      b.title = title;
      b.disabled = disabled;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        handler();
      });
      return b;
    };

    controls.append(
      mkBtn('↑', 'Move up', idx === 0, () => moveBeat(idx, -1)),
      mkBtn('↓', 'Move down', idx === state.editableBeats.length - 1, () => moveBeat(idx, 1)),
      mkBtn('✕', 'Remove beat', state.editableBeats.length <= 1, () => removeBeat(idx)),
    );
    header.append(pill, controls);

    // Title
    const titleField = document.createElement('label');
    titleField.className = 'field';
    titleField.innerHTML = '<span class="field-label">Node Heading</span>';
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.value = beat.title;
    titleInput.addEventListener('input', () => {
      beat.title = titleInput.value;
      markDirty();
    });
    titleField.appendChild(titleInput);

    // Shape + Size + Visual Style row
    const row3 = document.createElement('div');
    row3.className = 'beat-row-3';

    const makeSelectField = (labelText, entries, currentVal, onChange) => {
      const f = document.createElement('label');
      f.className = 'field';
      f.innerHTML = `<span class="field-label">${labelText}</span>`;
      const sel = document.createElement('select');
      for (const [val, text] of entries) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = text;
        opt.selected = currentVal === val;
        sel.appendChild(opt);
      }
      sel.addEventListener('change', () => {
        onChange(sel.value);
        markDirty();
      });
      f.appendChild(sel);
      return f;
    };

    row3.append(
      makeSelectField(
        'Shape',
        [
          ['rectangle', 'Rectangle'],
          ['ellipse', 'Ellipse'],
          ['diamond', 'Diamond'],
        ],
        beat.nodeShape,
        (v) => {
          beat.nodeShape = v;
        },
      ),
      makeSelectField(
        'Size',
        [
          ['compact', 'Compact'],
          ['medium', 'Medium'],
          ['large', 'Large'],
          ['wide', 'Wide'],
        ],
        beat.nodeSize || 'medium',
        (v) => {
          beat.nodeSize = v;
        },
      ),
      makeSelectField(
        'Scene Composition',
        [
          ['comic-panel', 'Comic Panel + Speech'],
          ['quote-spotlight', 'Quote Spotlight'],
          ['vs-battle', 'VS Split Clash'],
          ['big-stat', 'Big Hero Stat'],
          ['radial-cluster', 'Orbiting Bubbles'],
          ['step-ladder', 'Ascending Steps'],
          ['hero-showcase', 'Hero Showcase'],
          ['illustrate-flow', 'Illustrated Flow'],
          ['before-after', 'Before → After'],
          ['ingredients-merge', 'Inputs Merge'],
          ['decision-branch', 'Decision Branch'],
          ['spotlight-card', 'Spotlight Card'],
          ['bar-chart', 'Bar Chart'],
          ['funnel-diagram', 'Funnel Diagram'],
          ['comparison-table', 'Comparison T-Chart'],
          ['pyramid-layers', 'Layered Pyramid'],
          ['asset-showcase', 'Brand Asset Showcase'],
        ],
        beat.sceneType || 'hero-showcase',
        (v) => {
          beat.sceneType = v;
        },
      ),
    );

    // Accent color + Visual Asset Picker + Connector label
    const styleRow = document.createElement('div');
    styleRow.className = 'beat-row-style';

    const iconField = document.createElement('label');
    iconField.className = 'field';
    iconField.style.flex = '1 1 180px';
    iconField.innerHTML = '<span class="field-label">Visual Asset / SVG Icon</span>';
    const iconSel = document.createElement('select');
    const dynAssets = state.assetLibrary || [];
    if (dynAssets.length > 0) {
      const grpDyn = document.createElement('optgroup');
      grpDyn.label = '✨ Dynamic SVG Asset Library';
      for (const a of dynAssets) {
        const opt = document.createElement('option');
        opt.value = a.slug;
        opt.textContent = `${a.frameFiles.length > 1 ? '🎞 ' : '✨ '}${a.name}`;
        if (a.slug === beat.primaryIcon) opt.selected = true;
        grpDyn.appendChild(opt);
      }
      iconSel.appendChild(grpDyn);
    }
    const grpBuiltIn = document.createElement('optgroup');
    grpBuiltIn.label = 'Built-in Whiteboard Icons';
    const builtIns = state.builtInIcons?.length > 0 ? state.builtInIcons : ['lightbulb', 'rocket', 'gear', 'chart', 'person', 'shield'];
    for (const ic of builtIns) {
      const opt = document.createElement('option');
      opt.value = ic;
      opt.textContent = ic.replaceAll('_', ' ');
      if (ic === beat.primaryIcon) opt.selected = true;
      grpBuiltIn.appendChild(opt);
    }
    iconSel.appendChild(grpBuiltIn);
    if (beat.primaryIcon && ![...iconSel.options].some((o) => o.value === beat.primaryIcon)) {
      const customOpt = document.createElement('option');
      customOpt.value = beat.primaryIcon;
      customOpt.textContent = beat.primaryIcon;
      customOpt.selected = true;
      iconSel.prepend(customOpt);
    }
    iconSel.addEventListener('change', () => {
      beat.primaryIcon = iconSel.value;
      markDirty();
    });
    iconField.appendChild(iconSel);
    styleRow.appendChild(iconField);

    if (state.projectDetail?.storyboard?.videoType === 'kinetic-info') {
      const ghField = document.createElement('label');
      ghField.className = 'field';
      ghField.style.flex = '1 1 150px';
      ghField.innerHTML = '<span class="field-label">GitHub Icon (Lucide/Tabler)</span>';
      const ghInput = document.createElement('input');
      ghInput.type = 'text';
      ghInput.placeholder = 'e.g., brain-circuit, zap, rocket';
      ghInput.value = beat.githubIcon || '';
      ghInput.addEventListener('input', () => {
        beat.githubIcon = ghInput.value.trim();
        markDirty();
      });
      ghField.appendChild(ghInput);

      const hlField = document.createElement('label');
      hlField.className = 'field';
      hlField.style.flex = '1 1 150px';
      hlField.innerHTML = '<span class="field-label">Highlight Sweep Phrase</span>';
      const hlInput = document.createElement('input');
      hlInput.type = 'text';
      hlInput.placeholder = '1-3 punch words';
      hlInput.value = beat.highlightPhrase || '';
      hlInput.addEventListener('input', () => {
        beat.highlightPhrase = hlInput.value;
        markDirty();
      });
      hlField.appendChild(hlInput);
      styleRow.append(ghField, hlField);
    }

    const swatchWrap = document.createElement('div');
    swatchWrap.className = 'swatch-group';
    for (const c of ACCENT_COLORS) {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = `swatch${beat.accentColor === c.hex ? ' active' : ''}`;
      sw.style.background = c.hex;
      sw.title = `${c.label} (${c.hex})`;
      sw.addEventListener('click', (e) => {
        e.stopPropagation();
        beat.accentColor = c.hex;
        markDirty();
        renderBeatCards();
      });
      swatchWrap.appendChild(sw);
    }
    styleRow.appendChild(swatchWrap);

    if (idx > 0) {
      const connField = document.createElement('label');
      connField.className = 'field';
      connField.style.flex = '1 1 160px';
      connField.innerHTML = '<span class="field-label">Incoming Arrow Label</span>';
      const connInput = document.createElement('input');
      connInput.type = 'text';
      connInput.placeholder = 'e.g., Verify ID';
      connInput.value = beat.connectorLabel || '';
      connInput.addEventListener('input', () => {
        beat.connectorLabel = connInput.value;
        markDirty();
      });
      connField.appendChild(connInput);
      styleRow.appendChild(connField);
    }

    // Key points (2 inputs)
    const kpRow = document.createElement('div');
    kpRow.className = 'settings-two-col';
    [0, 1].forEach((kIdx) => {
      const kpField = document.createElement('label');
      kpField.className = 'field';
      kpField.innerHTML = `<span class="field-label">Bullet ${kIdx + 1}</span>`;
      const kpInput = document.createElement('input');
      kpInput.type = 'text';
      kpInput.placeholder = 'Short point';
      kpInput.value = beat.keyPoints[kIdx] || '';
      kpInput.addEventListener('input', () => {
        beat.keyPoints[kIdx] = kpInput.value;
        markDirty();
      });
      kpField.appendChild(kpInput);
      kpRow.appendChild(kpField);
    });

    // Narration
    const narField = document.createElement('label');
    narField.className = 'field';
    const wordMeta = document.createElement('div');
    wordMeta.className = 'beat-word-meta';
    const countSpan = document.createElement('span');
    const updateWordCount = () => {
      const wc = (beat.narration || '').trim().split(/\s+/).filter(Boolean).length;
      countSpan.textContent = `${wc} words (~${(wc * 0.4).toFixed(1)}s)`;
    };
    updateWordCount();
    wordMeta.innerHTML = '<span class="field-label">Spoken Narration</span>';
    wordMeta.appendChild(countSpan);

    const narArea = document.createElement('textarea');
    narArea.rows = 3;
    narArea.value = beat.narration;
    narArea.addEventListener('input', () => {
      beat.narration = narArea.value;
      updateWordCount();
      markDirty();
    });
    narField.append(wordMeta, narArea);

    // Optional Callout Note
    const noteField = document.createElement('label');
    noteField.className = 'field';
    noteField.innerHTML = '<span class="field-label">Closing Callout Note (optional — reveals at end of beat narration)</span>';
    const noteInput = document.createElement('input');
    noteInput.type = 'text';
    noteInput.placeholder = 'e.g., Learns every day';
    noteInput.value = beat.calloutNote || '';
    noteInput.addEventListener('input', () => {
      beat.calloutNote = noteInput.value;
      markDirty();
    });
    noteField.appendChild(noteInput);

    card.append(header, titleField, row3, styleRow, kpRow, noteField, narField);
    list.appendChild(card);
  });
}

function markDirty() {
  state.dirty = true;
  updateCanvasStats();
}

function moveBeat(index, delta) {
  const target = index + delta;
  if (target < 0 || target >= state.editableBeats.length) return;
  const copy = [...state.editableBeats];
  const [moved] = copy.splice(index, 1);
  copy.splice(target, 0, moved);
  state.editableBeats = copy;
  state.selectedBeatIndex = target;
  markDirty();
  renderBeatCards();
}

function removeBeat(index) {
  if (state.editableBeats.length <= 1) return;
  state.editableBeats.splice(index, 1);
  state.selectedBeatIndex = Math.max(0, Math.min(state.selectedBeatIndex, state.editableBeats.length - 1));
  markDirty();
  renderBeatCards();
}

function addBeat() {
  const num = state.editableBeats.length + 1;
  state.editableBeats.push({
    beatId: `beat_${String(num).padStart(2, '0')}`,
    title: `Step ${num}`,
    narration: `Here in step ${num}, the process advances smoothly to the next stage of the workflow.`,
    nodeShape: 'rectangle',
    nodeSize: 'medium',
    visualStyle: 'chips',
    accentColor: '#1971c2',
    keyPoints: ['Key takeaway', 'Core mechanism'],
    calloutNote: '',
    connectorLabel: 'Next',
  });
  state.selectedBeatIndex = state.editableBeats.length - 1;
  markDirty();
  renderBeatCards();
}

async function saveStoryboardEdits(silent = false) {
  if (!state.selectedSlug || !state.projectDetail?.storyboard) return false;
  const sb = state.projectDetail.storyboard;
  const payload = {
    topic: sb.topic,
    title: $('edit-project-title').value.trim() || sb.title,
    summary: sb.summary,
    layoutMode: sb.layoutMode,
    presentationStyle: sb.presentationStyle,
    videoType: sb.videoType || 'whiteboard',
    videoFormat: sb.videoFormat,
    language: sb.language,
    targetDurationSec: sb.targetDurationSec,
    provider: sb.provider,
    sourceVideo: sb.sourceVideo,
    viralBrief: sb.viralBrief,
    beats: state.editableBeats.map((b, idx) => ({
      beatId: `beat_${String(idx + 1).padStart(2, '0')}`,
      title: b.title,
      narration: b.narration,
      sceneType: b.sceneType,
      primaryIcon: b.primaryIcon,
      secondaryIcon: b.secondaryIcon,
      githubIcon: b.githubIcon || undefined,
      secondaryGithubIcon: b.secondaryGithubIcon || undefined,
      highlightPhrase: b.highlightPhrase || undefined,
      visualDirective: b.visualDirective,
      actionLabel: b.actionLabel,
      assetId: b.assetId,
      heroStat: b.heroStat,
      quoteText: b.quoteText,
      speaker: b.speaker,
      diagramItems: b.diagramItems,
      nodeShape: b.nodeShape,
      nodeSize: b.nodeSize,
      visualStyle: b.visualStyle,
      accentColor: b.accentColor,
      keyPoints: b.keyPoints.filter(Boolean),
      calloutNote: b.calloutNote || undefined,
      connectorLabel: idx > 0 ? b.connectorLabel : undefined,
    })),
  };

  try {
    const res = await api(`/api/projects/${encodeURIComponent(state.selectedSlug)}/storyboard`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    state.dirty = false;
    state.projectDetail.storyboard = res.storyboard;
    state.projectDetail.summary = res.summary;
    renderStageHeader();
    if (res.storyboard.videoType === 'kinetic-info') {
      renderKineticPreviewDeck(res.storyboard);
    } else {
      renderCanvasSvg(res.storyboard);
    }
    updateCanvasStats();
    await loadProjects(false);
    if (!silent) showToast('Storyboard saved & spatial layout updated!', 'success');
    return true;
  } catch (err) {
    showToast(err.message, 'error');
    return false;
  }
}

// ── Video & Audio Player ──────────────────────────────────────────
function renderPlayerView() {
  const detail = state.projectDetail;
  if (!detail?.urls?.video) {
    $('player-empty').classList.remove('hidden');
    $('player-content').classList.add('hidden');
    return;
  }

  $('player-empty').classList.add('hidden');
  $('player-content').classList.remove('hidden');

  const cacheBust = `?v=${encodeURIComponent(detail.summary.updatedAt)}`;
  const videoFrame = document.querySelector('.video-frame');
  if (videoFrame && detail.storyboard?.videoFormat) {
    const map = { '16:9': '16 / 9', '9:16': '9 / 16', '1:1': '1 / 1', '4:5': '4 / 5', '4:3': '4 / 3' };
    videoFrame.style.aspectRatio = map[detail.storyboard.videoFormat] || '16 / 9';
    videoFrame.style.maxHeight =
      detail.storyboard.videoFormat === '9:16' || detail.storyboard.videoFormat === '4:5' ? '72vh' : '';
    videoFrame.style.margin =
      detail.storyboard.videoFormat === '9:16' || detail.storyboard.videoFormat === '4:5' ? '0 auto' : '';
  }

  const video = $('video-player');
  video.src = `${detail.urls.video}${cacheBust}`;

  const audio = $('audio-player');
  if (detail.urls.voiceover) {
    audio.src = `${detail.urls.voiceover}${cacheBust}`;
    audio.classList.remove('hidden');
  } else {
    audio.removeAttribute('src');
    audio.classList.add('hidden');
  }

  // Download links
  const dl = $('download-links');
  dl.innerHTML = '';
  const files = [
    ['final_video.mp4', '⬇ Video (MP4)', detail.urls.video],
    ['voiceover.mp3', '⬇ Audio (MP3)', detail.urls.voiceover],
    ['project.excalimate.json', '⬇ Excalimate V2', detail.urls.project],
    ['storyboard.json', '⬇ Storyboard JSON', detail.urls.storyboard],
  ];
  for (const [, label, url] of files) {
    if (!url) continue;
    const a = document.createElement('a');
    a.href = `${url}?download=1`;
    a.className = 'btn btn-ghost';
    a.style.fontSize = '12px';
    a.style.padding = '5px 9px';
    a.textContent = label;
    dl.appendChild(a);
  }

  // Synced beat chapters
  const chapterList = $('chapter-list');
  chapterList.innerHTML = '';
  const beats = detail.storyboard?.beats || [];
  beats.forEach((beat, idx) => {
    const row = document.createElement('div');
    row.className = 'chapter-item';
    row.dataset.index = String(idx);

    const hasTiming = beat.startTimeMs != null && beat.endTimeMs != null;
    const top = document.createElement('div');
    top.className = 'chapter-top';
    top.innerHTML = `<span>${idx + 1}. ${escapeHtml(beat.title)}</span><span class="chapter-time">${
      hasTiming ? formatTime(beat.startTimeMs) : ''
    }</span>`;

    const text = document.createElement('div');
    text.className = 'chapter-text';
    text.textContent = beat.narration;

    row.append(top, text);
    row.addEventListener('click', () => {
      if (beat.startTimeMs != null) {
        video.currentTime = beat.startTimeMs / 1000;
        void video.play().catch(() => {});
      }
    });
    chapterList.appendChild(row);
  });
}

function syncActiveChapter() {
  const beats = state.projectDetail?.storyboard?.beats || [];
  if (beats.length === 0) return;
  const nowMs = $('video-player').currentTime * 1000;
  let activeIdx = -1;
  for (let i = 0; i < beats.length; i += 1) {
    const b = beats[i];
    if (b.startTimeMs != null && nowMs >= b.startTimeMs) {
      activeIdx = i;
    }
  }
  document.querySelectorAll('.chapter-item').forEach((item, idx) => {
    item.classList.toggle('active', idx === activeIdx);
  });
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

// ── Generation & Live Pipeline SSE ────────────────────────────────
function resolveVoiceSelectionPayload() {
  const selectedVoice = $('opt-voice')?.value || '';
  if (!selectedVoice) return {};
  if (selectedVoice.startsWith('chatterbox-turbo:')) {
    return { ttsProvider: 'chatterbox-turbo', ttsVoice: selectedVoice.slice('chatterbox-turbo:'.length) };
  }
  if (selectedVoice.startsWith('local-ne:')) {
    return { ttsProvider: 'local-nepali', ttsVoice: selectedVoice.slice('local-ne:'.length) };
  }
  if (selectedVoice.startsWith('gemini:')) {
    return { ttsProvider: 'gemini', ttsVoice: selectedVoice.slice('gemini:'.length) };
  }
  return { ttsProvider: 'edge', ttsVoice: selectedVoice };
}

function readRenderOptions() {
  return {
    fps: Number.parseInt($('opt-fps').value, 10) || 30,
    enableCursor: $('opt-cursor').checked,
    keepFrames: $('opt-keep-frames').checked,
    ...resolveVoiceSelectionPayload(),
  };
}

let previewAudioEl = null;
async function handleTestVoice() {
  const btn = $('btn-test-voice');
  btn.disabled = true;
  btn.textContent = '…';
  try {
    const lang = $('opt-language')?.value || 'en';
    const res = await fetch('/api/voice-preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language: lang,
        ...resolveVoiceSelectionPayload(),
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Preview failed (${res.status})`);
    }
    const provider = res.headers.get('X-TTS-Provider') || 'TTS';
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    if (previewAudioEl) {
      previewAudioEl.pause();
    }
    previewAudioEl = new Audio(url);
    previewAudioEl.onended = () => URL.revokeObjectURL(url);
    await previewAudioEl.play();
    showToast(`Playing spoken preview via ${provider}`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '🔊 Test';
  }
}

// ── Creation Mode, YouTube Preview & Brand Kit ────────────────────
function switchCreateMode(mode) {
  state.createMode = mode === 'youtube' ? 'youtube' : mode === 'script' ? 'script' : 'topic';
  document.querySelectorAll('.mode-btn[data-create-mode]').forEach((btn) => {
    const active = btn.dataset.createMode === state.createMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  $('mode-topic-fields').classList.toggle('hidden', state.createMode !== 'topic');
  $('mode-script-fields').classList.toggle('hidden', state.createMode !== 'script');
  $('mode-youtube-fields').classList.toggle('hidden', state.createMode !== 'youtube');
}

function switchVideoType(type) {
  state.videoType = type === 'kinetic-info' ? 'kinetic-info' : 'whiteboard';
  document.querySelectorAll('.vtype-card').forEach((card) => {
    const active = card.dataset.videoType === state.videoType;
    card.classList.toggle('active', active);
    card.setAttribute('aria-checked', String(active));
  });
  const isKinetic = state.videoType === 'kinetic-info';
  const dynToggle = $('opt-dynamic-assets')?.closest('.toggle-item');
  const curToggle = $('opt-cursor')?.closest('.toggle-item');
  if (dynToggle) dynToggle.classList.toggle('hidden', isKinetic);
  if (curToggle) curToggle.classList.toggle('hidden', isKinetic);
}

function buildCreatePayload() {
  const useBrandKit = $('opt-use-brand-kit')?.checked !== false;
  const useDynamicAssets = state.videoType === 'whiteboard' && $('opt-dynamic-assets')?.checked !== false;
  const presentationStyle = $('opt-style')?.value || 'auto';
  const videoType = state.videoType || 'whiteboard';
  const videoFormat = $('opt-format')?.value || '16:9';
  const language = $('opt-language')?.value || 'en';
  const targetDurationSec = Number.parseInt($('opt-duration')?.value || '90', 10) || 90;
  const common = {
    useBrandKit,
    useDynamicAssets,
    presentationStyle,
    videoType,
    videoFormat,
    language,
    targetDurationSec,
  };
  if (state.createMode === 'script') {
    const userScript = $('user-script-input').value.trim();
    if (!userScript) {
      showToast('Paste your narration script first.', 'error');
      $('user-script-input').focus();
      return null;
    }
    return {
      sourceMode: 'script',
      topic: $('script-title-input').value.trim() || undefined,
      userScript,
      preserveScript: $('opt-preserve-script')?.checked !== false,
      ...common,
    };
  }
  if (state.createMode === 'youtube') {
    const youtubeUrl = $('yt-url-input').value.trim();
    if (!youtubeUrl) {
      showToast('Paste a YouTube video URL first.', 'error');
      $('yt-url-input').focus();
      return null;
    }
    return {
      sourceMode: 'youtube',
      youtubeUrl,
      youtubeFocus: $('yt-focus-input').value.trim() || undefined,
      manualTranscript: $('yt-manual-transcript').value.trim() || undefined,
      ...common,
    };
  }
  const topic = $('topic-input').value.trim();
  if (!topic) {
    showToast('Enter a topic first.', 'error');
    $('topic-input').focus();
    return null;
  }
  return {
    sourceMode: 'topic',
    topic,
    ...common,
  };
}

async function handleFetchYouTubePreview() {
  const url = $('yt-url-input').value.trim();
  if (!url) {
    showToast('Paste a YouTube URL first.', 'error');
    $('yt-url-input').focus();
    return;
  }
  const btn = $('btn-fetch-yt');
  btn.disabled = true;
  btn.textContent = '…';
  try {
    const preview = await api('/api/youtube/preview', {
      method: 'POST',
      body: JSON.stringify({
        url,
        manualTranscript: $('yt-manual-transcript').value.trim() || undefined,
      }),
    });
    state.ytPreview = preview;
    const card = $('yt-preview-card');
    card.classList.remove('hidden');
    $('yt-preview-thumb').src = preview.thumbnailUrl;
    $('yt-preview-title').textContent = preview.title;
    const durMin = preview.durationSec
      ? ` • ${Math.floor(preview.durationSec / 60)}:${String(preview.durationSec % 60).padStart(2, '0')}`
      : '';
    $('yt-preview-channel').textContent = `${preview.channel}${durMin}`;
    const badge = $('yt-preview-badge');
    if (preview.wordCount > 0) {
      badge.className = 'badge success';
      badge.textContent = `✓ ${preview.wordCount.toLocaleString()} words extracted`;
    } else {
      badge.className = 'badge info';
      badge.textContent = 'Metadata only (optional: paste transcript below)';
    }
    showToast(`Loaded "${preview.title}"`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Fetch';
  }
}

async function loadPromptTuning() {
  try {
    state.promptConfig = await api('/api/prompt-config');
  } catch (err) {
    console.warn('Could not load prompt config:', err);
  }
}

function openPromptTuningModal() {
  const data = state.promptConfig;
  if (!data) return;
  const c = data.config;

  const fillSelect = (id, items, val) => {
    const sel = $(id);
    sel.innerHTML = '';
    for (const item of items) {
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = item.label;
      opt.selected = item.id === val;
      sel.appendChild(opt);
    }
  };

  fillSelect('pt-tone', data.presets.tones, c.tonePreset);
  fillSelect('pt-pacing', data.presets.pacings, c.pacingPreset);
  fillSelect('pt-audience', data.presets.audiences, c.audience);

  $('pt-temp').value = String(c.temperature);
  $('pt-temp-val').textContent = Number(c.temperature).toFixed(2);
  $('pt-critic').checked = c.enableCriticPass !== false;
  $('pt-custom-rules').value = c.customRules || '';
  $('pt-override').value = c.customSystemPromptOverride || '';
  $('pt-live-system').value = data.liveSystemPrompt || '';
  $('pt-live-critic').value = data.criticSystemPrompt || '';

  $('prompt-tuning-modal').classList.remove('hidden');
}

function closePromptTuningModal() {
  $('prompt-tuning-modal').classList.add('hidden');
}

async function handleSavePromptTuning(event) {
  event.preventDefault();
  const payload = {
    tonePreset: $('pt-tone').value,
    pacingPreset: $('pt-pacing').value,
    audience: $('pt-audience').value,
    temperature: Number.parseFloat($('pt-temp').value) || 0.85,
    enableCriticPass: $('pt-critic').checked,
    customRules: $('pt-custom-rules').value.trim(),
    customSystemPromptOverride: $('pt-override').value.trim(),
  };
  try {
    const res = await api('/api/prompt-config', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    state.promptConfig = {
      ...state.promptConfig,
      config: res.config,
      liveSystemPrompt: res.liveSystemPrompt,
      liveJsonContract: res.liveJsonContract,
      criticSystemPrompt: res.criticSystemPrompt,
    };
    $('pt-live-system').value = res.liveSystemPrompt;
    closePromptTuningModal();
    showToast('Prompt & Model Tuning saved!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadBrandKit() {
  try {
    state.brandKit = await api('/api/brand-kit');
    renderBrandStrip();
  } catch (err) {
    console.warn('Could not load Brand Kit:', err);
  }
}

function renderBrandStrip() {
  const kit = state.brandKit;
  if (!kit) return;
  const t = kit.theme;
  const dot = $('brand-kit-dot');
  if (dot) dot.style.background = t.accentColor;

  const swatches = $('brand-strip-swatches');
  if (swatches) {
    swatches.innerHTML = '';
    for (const c of [t.backgroundColor, t.primaryColor, t.accentColor, t.successColor]) {
      const s = document.createElement('span');
      s.className = 'brand-mini-swatch';
      s.style.background = c;
      swatches.appendChild(s);
    }
    const count = (t.logoAssetId ? 1 : 0) + (t.activeAssetIds?.length || 0);
    if (count > 0) {
      const badge = document.createElement('span');
      badge.className = 'badge info';
      badge.style.marginLeft = '4px';
      badge.textContent = `${count} img`;
      swatches.appendChild(badge);
    }
  }
}

function openBrandKitModal() {
  if (!state.brandKit) return;
  renderBrandKitModal();
  $('brand-kit-modal').classList.remove('hidden');
}

function closeBrandKitModal() {
  $('brand-kit-modal').classList.add('hidden');
}

function renderBrandKitModal() {
  const kit = state.brandKit;
  if (!kit) return;
  const t = kit.theme;

  // Presets grid
  const presetGrid = $('brand-presets-grid');
  presetGrid.innerHTML = '';
  for (const preset of kit.presets || []) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `preset-theme-card${t.presetId === preset.id ? ' active' : ''}`;
    card.title = preset.description;
    card.innerHTML = `<div class="preset-theme-name">${escapeHtml(preset.name)}</div>
      <div class="preset-theme-dots">
        <span style="background:${preset.theme.backgroundColor}"></span>
        <span style="background:${preset.theme.primaryColor}"></span>
        <span style="background:${preset.theme.accentColor}"></span>
        <span style="background:${preset.theme.secondaryColor}"></span>
        <span style="background:${preset.theme.successColor}"></span>
      </div>`;
    card.addEventListener('click', () => {
      kit.theme = { ...kit.theme, ...preset.theme };
      renderBrandKitModal();
    });
    presetGrid.appendChild(card);
  }

  $('bk-primary').value = t.primaryColor;
  $('bk-accent').value = t.accentColor;
  $('bk-secondary').value = t.secondaryColor;
  $('bk-success').value = t.successColor;
  $('bk-highlight').value = t.highlightColor;
  $('bk-background').value = t.backgroundColor;
  $('bk-brand-name').value = t.brandName || '';
  $('bk-tagline').value = t.tagline || '';
  $('bk-promo-outro').checked = t.includePromoOutro !== false;

  // Logo preview
  const logoBox = $('bk-logo-preview');
  const logoAsset = (kit.assets || []).find((a) => a.id === t.logoAssetId);
  if (logoAsset) {
    logoBox.innerHTML = `<img src="${logoAsset.url}" alt="Brand Logo" />`;
  } else {
    logoBox.textContent = 'No logo';
  }

  // Custom Assets Grid (non-logo or all reusable assets)
  const assetsGrid = $('bk-assets-grid');
  const visualAssets = (kit.assets || []).filter((a) => a.id !== t.logoAssetId);
  if (visualAssets.length === 0) {
    assetsGrid.innerHTML = '<div class="empty-mini">No custom assets uploaded yet.</div>';
  } else {
    assetsGrid.innerHTML = '';
    const activeSet = new Set(t.activeAssetIds || []);
    for (const asset of visualAssets) {
      const card = document.createElement('div');
      card.className = 'brand-asset-card';

      const img = document.createElement('img');
      img.className = 'brand-asset-thumb';
      img.src = asset.url;
      img.alt = asset.name;

      const meta = document.createElement('div');
      meta.className = 'brand-asset-meta';
      meta.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(asset.name)}</span><span class="badge info">${escapeHtml(asset.role)}</span>`;

      const actions = document.createElement('div');
      actions.className = 'brand-asset-actions';

      const toggleLbl = document.createElement('label');
      toggleLbl.className = 'toggle-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = activeSet.has(asset.id);
      cb.addEventListener('change', () => {
        if (cb.checked) activeSet.add(asset.id);
        else activeSet.delete(asset.id);
        kit.theme.activeAssetIds = [...activeSet];
      });
      toggleLbl.append(cb, document.createTextNode('Use in video'));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-delete-project';
      delBtn.title = 'Delete asset';
      delBtn.textContent = '🗑';
      delBtn.addEventListener('click', async () => {
        try {
          const res = await api(`/api/brand-kit/assets/${encodeURIComponent(asset.id)}`, {
            method: 'DELETE',
          });
          state.brandKit.theme = res.theme;
          state.brandKit.assets = res.assets;
          renderBrandStrip();
          renderBrandKitModal();
          showToast(`Deleted "${asset.name}"`, 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      actions.append(toggleLbl, delBtn);
      card.append(img, meta, actions);
      assetsGrid.appendChild(card);
    }
  }
}

function readImageFileWithDimensions(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onload = () => resolve({ dataUrl, width: img.naturalWidth || 400, height: img.naturalHeight || 300 });
      img.onerror = () => resolve({ dataUrl, width: 400, height: 300 });
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

async function handleUploadBrandFile(file, role, customName) {
  if (!file) return;
  try {
    const { dataUrl, width, height } = await readImageFileWithDimensions(file);
    const res = await api('/api/brand-kit/assets', {
      method: 'POST',
      body: JSON.stringify({
        name: customName || file.name,
        role,
        dataUrl,
        width,
        height,
      }),
    });
    state.brandKit.theme = res.theme;
    state.brandKit.assets = res.assets;
    renderBrandStrip();
    renderBrandKitModal();
    showToast(role === 'logo' ? 'Brand logo uploaded!' : `Uploaded asset "${res.asset.name}"!`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleSaveBrandKit(event) {
  event.preventDefault();
  if (!state.brandKit) return;
  const payload = {
    presetId: state.brandKit.theme.presetId || 'custom',
    primaryColor: $('bk-primary').value,
    accentColor: $('bk-accent').value,
    secondaryColor: $('bk-secondary').value,
    successColor: $('bk-success').value,
    highlightColor: $('bk-highlight').value,
    backgroundColor: $('bk-background').value,
    brandName: $('bk-brand-name').value.trim(),
    tagline: $('bk-tagline').value.trim(),
    includePromoOutro: $('bk-promo-outro').checked,
    logoAssetId: state.brandKit.theme.logoAssetId,
    activeAssetIds: state.brandKit.theme.activeAssetIds,
  };
  try {
    const res = await api('/api/brand-kit', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    state.brandKit.theme = res.theme;
    state.brandKit.assets = res.assets;
    renderBrandStrip();
    closeBrandKitModal();
    showToast('Brand Kit & Theme saved!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handlePlanOnly() {
  const payload = buildCreatePayload();
  if (!payload) return;
  const btn = $('btn-plan-only');
  btn.disabled = true;
  btn.textContent = payload.sourceMode === 'youtube' ? 'Summarizing…' : 'Planning…';
  try {
    const res = await api('/api/plan', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await loadProjects(false);
    await selectProject(res.slug);
    switchTab('storyboard');
    showToast(`Storyboard planned (${res.storyboard.beats.length} beats). Edit or click Render Video!`, 'success');
  } catch (err) {
    if (err.code === 'LLM_NOT_CONFIGURED') {
      openSettingsModal();
    }
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '1. Plan Draft';
  }
}

async function handleCompileExcalimate() {
  if (!state.selectedSlug) return;
  if (state.dirty) {
    const saved = await saveStoryboardEdits(true);
    if (!saved) return;
  }
  const btn = $('btn-compile-excalimate');
  btn.disabled = true;
  btn.textContent = 'Building…';
  try {
    const res = await api(`/api/projects/${encodeURIComponent(state.selectedSlug)}/compile`, {
      method: 'POST',
      body: JSON.stringify(readRenderOptions()),
    });
    await loadProjects(false);
    await selectProject(state.selectedSlug);
    showToast(
      `Built voiceover.mp3 + project.excalimate.json (${res.elementCount} elements, ${res.trackCount} tracks)!`,
      'success',
    );
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '✦ Build Excalimate (.json)';
  }
}

async function startPipelineJob(payload) {
  try {
    const { job } = await api('/api/generate', {
      method: 'POST',
      body: JSON.stringify({ ...readRenderOptions(), ...payload }),
    });
    updateJobUI(job);
    connectJobStream(job.id);
    switchTab('pipeline');
    showToast(`Pipeline started for "${job.topic}"`, 'info');
  } catch (err) {
    if (err.code === 'LLM_NOT_CONFIGURED') {
      openSettingsModal();
    }
    showToast(err.message, 'error');
  }
}

function connectJobStream(jobId) {
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }
  const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
  state.eventSource = es;

  es.addEventListener('update', (event) => {
    const job = JSON.parse(event.data);
    updateJobUI(job);
  });

  es.addEventListener('done', async (event) => {
    const job = JSON.parse(event.data);
    updateJobUI(job);
    es.close();
    if (state.eventSource === es) state.eventSource = null;

    await loadStatus();
    await loadProjects(false);
    if (job.batchId) {
      void loadBatchRuns();
      if (job.stage === 'done') {
        showToast(`Batch item ready: "${job.topic}"!`, 'success');
      } else if (job.stage === 'error') {
        showToast(`Batch item failed ("${job.topic}"): ${job.error}`, 'error');
      }
      return;
    }
    if (job.stage === 'done') {
      await selectProject(job.slug);
      switchTab('player');
      showToast(`Video ready for "${job.topic}"!`, 'success');
    } else if (job.stage === 'error') {
      showToast(`Render failed: ${job.error}`, 'error');
    } else if (job.stage === 'cancelled') {
      showToast('Render job cancelled.', 'info');
    }
  });

  es.onerror = () => {
    es.close();
    if (state.eventSource === es) state.eventSource = null;
  };
}

function updateJobUI(job) {
  state.activeJob = job;
  const isRunning = !['done', 'error', 'cancelled'].includes(job.stage);

  const pill = $('btn-active-job');
  pill.classList.toggle('hidden', !isRunning);
  $('btn-active-job-text').textContent = `${job.percent}% • ${job.topic.slice(0, 26)}`;

  $('job-title').textContent = `${job.topic} (${job.fps} fps)`;
  $('job-subtitle').textContent = job.statusText;
  $('job-percent-badge').textContent = `${job.percent}%`;
  $('job-progress-fill').style.width = `${job.percent}%`;
  $('btn-cancel-job').classList.toggle('hidden', !isRunning);

  const metrics = $('job-render-metrics');
  if (job.renderProgress) {
    const rp = job.renderProgress;
    metrics.textContent = `${rp.currentFrame}/${rp.totalFrames} frames • ${rp.renderFps} fps • ETA ${rp.etaSec}s`;
  } else {
    metrics.textContent = job.stage.toUpperCase();
  }

  document.querySelectorAll('#stages-grid .stage-step').forEach((stepEl) => {
    const num = Number(stepEl.dataset.stage);
    stepEl.classList.remove('active', 'done', 'error');
    if (job.stage === 'done') {
      stepEl.classList.add('done');
    } else if (job.stage === 'error' && num === job.stageIndex) {
      stepEl.classList.add('error');
    } else if (num < job.stageIndex) {
      stepEl.classList.add('done');
    } else if (num === job.stageIndex && isRunning) {
      stepEl.classList.add('active');
    }
  });

  const logEl = $('job-log-output');
  logEl.textContent =
    job.logs.length > 0
      ? job.logs
          .map((entry) => `[${entry.ts.slice(11, 19)}] ${entry.message}`)
          .join('\n')
      : 'Starting pipeline…';
  logEl.scrollTop = logEl.scrollHeight;
}

// ── Excel Batch Video Processing ──────────────────────────────────
function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

async function handleBatchFileUpload(file) {
  if (!file) return;
  try {
    showToast(`Parsing "${file.name}"…`, 'info');
    const fileBase64 = await readFileAsBase64(file);
    const parsed = await api('/api/batch/parse', {
      method: 'POST',
      body: JSON.stringify({ fileName: file.name, fileBase64 }),
    });
    state.batchPreview = parsed;
    state.batchSelectedRowNumbers = new Set(
      (parsed.rows || []).filter((r) => !r.error).map((r) => r.rowNumber),
    );
    if ($('batch-run-name')) {
      $('batch-run-name').value = `${file.name.replace(/\.(xlsx|xls|csv)$/i, '')} (${parsed.validCount} videos)`;
    }
    renderBatchPreview();
    showToast(
      `Loaded ${parsed.validCount} valid video row(s) from "${parsed.sheetName}"${parsed.invalidCount ? ` (${parsed.invalidCount} invalid)` : ''}!`,
      parsed.invalidCount > 0 ? 'info' : 'success',
    );
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function clearBatchPreview() {
  state.batchPreview = null;
  state.batchSelectedRowNumbers.clear();
  $('batch-preview-wrap')?.classList.add('hidden');
  if ($('batch-file-input')) $('batch-file-input').value = '';
}

function renderBatchPreview() {
  const wrap = $('batch-preview-wrap');
  const tbody = $('batch-preview-tbody');
  const preview = state.batchPreview;
  if (!wrap || !tbody) return;

  if (!preview || !Array.isArray(preview.rows) || preview.rows.length === 0) {
    wrap.classList.add('hidden');
    return;
  }

  wrap.classList.remove('hidden');
  $('batch-preview-title').textContent = `${preview.fileName} — Sheet "${preview.sheetName}"`;
  $('batch-preview-counts').textContent = `${preview.validCount} valid • ${preview.invalidCount} invalid`;

  const overridePlanOnly = Boolean($('batch-override-plan-only')?.checked);
  const modeMeta = {
    topic: { label: '✎ Topic', cls: '' },
    script: { label: '📜 Script', cls: 'info' },
    youtube: { label: '▶ YouTube', cls: 'success' },
  };

  tbody.innerHTML = '';
  for (const row of preview.rows) {
    const tr = document.createElement('tr');
    if (row.error) tr.className = 'row-invalid';

    const checked = !row.error && state.batchSelectedRowNumbers.has(row.rowNumber);
    const mm = modeMeta[row.sourceMode] || modeMeta.topic;

    const sourceSnippet =
      row.sourceMode === 'youtube'
        ? row.youtubeUrl || ''
        : row.sourceMode === 'script'
          ? `${(row.userScript || '').slice(0, 95)}${(row.userScript || '').length > 95 ? '…' : ''}`
          : row.topic;

    const settingsParts = [
      row.videoType === 'kinetic-info' ? '⚡Kinetic Info' : '✎Whiteboard',
      row.videoFormat,
      row.language === 'ne' ? 'नेपाली (NE)' : 'EN',
      `${row.targetDurationSec}s`,
      row.presentationStyle,
      `${row.fps}fps`,
    ];
    if (row.ttsVoice) settingsParts.push(row.ttsVoice);
    if (row.useDynamicAssets) settingsParts.push('✨SVG');
    if (row.useBrandKit) settingsParts.push('🎨Brand');

    const willPlanOnly = overridePlanOnly || row.planOnly;

    tr.innerHTML = `
      <td><input type="checkbox" class="batch-row-cb" data-row-num="${row.rowNumber}" ${checked ? 'checked' : ''} ${row.error ? 'disabled' : ''} /></td>
      <td>#${row.rowNumber}</td>
      <td><span class="badge ${mm.cls}">${mm.label}</span></td>
      <td>
        <div style="font-weight:700">${escapeHtml(row.displayTitle)}</div>
        <div class="toolbar-sub" style="word-break:break-word">${escapeHtml(sourceSnippet)}</div>
        ${row.error ? `<div style="color:#e03131;font-size:11.5px;margin-top:3px">✕ ${escapeHtml(row.error)}</div>` : ''}
        ${row.warnings?.length ? `<div style="color:#d97706;font-size:11px;margin-top:2px">⚠ ${escapeHtml(row.warnings.join(' • '))}</div>` : ''}
      </td>
      <td><div class="toolbar-sub">${escapeHtml(settingsParts.join(' • '))}</div></td>
      <td><span class="badge ${willPlanOnly ? 'info' : 'success'}">${willPlanOnly ? 'Draft Only' : 'Full MP4'}</span></td>
    `;
    const cb = tr.querySelector('.batch-row-cb');
    cb?.addEventListener('change', () => {
      if (cb.checked) state.batchSelectedRowNumbers.add(row.rowNumber);
      else state.batchSelectedRowNumbers.delete(row.rowNumber);
      updateBatchStartBtnLabel();
    });
    tbody.appendChild(tr);
  }
  updateBatchStartBtnLabel();
}

function updateBatchStartBtnLabel() {
  const btn = $('btn-batch-start');
  if (!btn) return;
  const count = state.batchSelectedRowNumbers.size;
  btn.disabled = count === 0;
  btn.textContent = `🚀 Start Batch Processing (${count} Video${count === 1 ? '' : 's'})`;
}

async function handleStartBatch() {
  const preview = state.batchPreview;
  if (!preview) return;
  const overridePlanOnly = Boolean($('batch-override-plan-only')?.checked);
  const selectedRows = (preview.rows || [])
    .filter((r) => !r.error && state.batchSelectedRowNumbers.has(r.rowNumber))
    .map((r) => ({ ...r, planOnly: overridePlanOnly || r.planOnly }));

  if (selectedRows.length === 0) {
    showToast('Select at least one valid row to process.', 'error');
    return;
  }

  const btn = $('btn-batch-start');
  btn.disabled = true;
  btn.textContent = 'Starting batch…';
  try {
    const res = await api('/api/batch/start', {
      method: 'POST',
      body: JSON.stringify({
        name: $('batch-run-name')?.value.trim() || undefined,
        sourceFileName: preview.fileName,
        rows: selectedRows,
      }),
    });
    clearBatchPreview();
    showToast(`Batch started with ${selectedRows.length} video(s)!`, 'success');
    await loadBatchRuns();
    // Auto-attach SSE to the active batch job once it spins up
    setTimeout(() => void loadBatchRuns(), 1200);
    return res;
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    updateBatchStartBtnLabel();
  }
}

async function loadBatchRuns() {
  try {
    const data = await api('/api/batch/runs');
    const prevRunning = Boolean(state.activeBatchId);
    state.batchRuns = data.runs || [];
    state.activeBatchId = data.activeBatchId || null;

    const statActive = $('batch-stat-active');
    if (statActive) {
      statActive.textContent = state.activeBatchId ? '● Running Batch' : 'Idle';
      statActive.classList.toggle('active-cloud', Boolean(state.activeBatchId));
    }
    const statTotal = $('batch-stat-total');
    if (statTotal) statTotal.textContent = `${state.batchRuns.length} batch run${state.batchRuns.length === 1 ? '' : 's'}`;

    // Keep top header live job pill & Pipeline & Logs SSE synced to the active batch video!
    if (data.activeJobId && data.activeJobId !== state.activeJob?.id) {
      connectJobStream(data.activeJobId);
    }
    if (prevRunning && !state.activeBatchId) {
      void loadProjects(false);
    }

    renderBatchRuns();
  } catch (err) {
    console.warn('Failed to load batch runs:', err);
  }
}

function renderBatchRuns() {
  const list = $('batch-runs-list');
  if (!list) return;
  const runs = state.batchRuns || [];
  if (runs.length === 0) {
    list.innerHTML =
      '<div class="empty-mini">No batch runs yet. Upload an Excel or CSV file above to process multiple videos automatically.</div>';
    return;
  }

  const runBadgeCls = {
    completed: 'success',
    running: 'info',
    queued: 'info',
    partial: 'warn',
    failed: 'danger',
    cancelled: '',
  };

  list.innerHTML = '';
  for (const run of runs) {
    const items = run.items || [];
    const doneCount = items.filter((i) => i.status === 'done').length;
    const failCount = items.filter((i) => i.status === 'failed').length;
    const runningItem = items.find((i) => i.status === 'running');
    const overallPct =
      items.length > 0
        ? Math.round(
            (items.reduce((acc, it) => acc + (it.status === 'done' ? 100 : it.status === 'running' ? it.percent : 0), 0)) /
              items.length,
          )
        : 0;

    const card = document.createElement('div');
    card.className = 'batch-run-card';

    const head = document.createElement('div');
    head.className = 'batch-run-head';
    head.innerHTML = `
      <div>
        <div style="font-weight:700;font-size:14px">${escapeHtml(run.name)}</div>
        <div class="toolbar-sub">${escapeHtml(run.sourceFileName)} • ${doneCount}/${items.length} completed${failCount ? ` • ${failCount} failed` : ''} • ${overallPct}%</div>
      </div>
    `;

    const actions = document.createElement('div');
    actions.className = 'batch-run-actions';
    const badge = document.createElement('span');
    badge.className = `badge ${runBadgeCls[run.status] || ''}`;
    badge.textContent = run.status.toUpperCase();
    actions.appendChild(badge);

    if (run.status === 'running' || run.status === 'queued') {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-danger';
      cancelBtn.style.fontSize = '11.5px';
      cancelBtn.style.padding = '4px 9px';
      cancelBtn.textContent = '■ Stop Batch';
      cancelBtn.addEventListener('click', async () => {
        try {
          await api(`/api/batch/runs/${encodeURIComponent(run.id)}/cancel`, { method: 'POST' });
          showToast('Stopping batch…', 'info');
          await loadBatchRuns();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      actions.appendChild(cancelBtn);
    } else {
      if (items.some((i) => i.status === 'failed' || i.status === 'cancelled')) {
        const retryAllBtn = document.createElement('button');
        retryAllBtn.type = 'button';
        retryAllBtn.className = 'btn btn-secondary';
        retryAllBtn.style.fontSize = '11.5px';
        retryAllBtn.style.padding = '4px 9px';
        retryAllBtn.textContent = '↻ Retry Failed';
        retryAllBtn.addEventListener('click', async () => {
          try {
            await api(`/api/batch/runs/${encodeURIComponent(run.id)}/retry`, {
              method: 'POST',
              body: JSON.stringify({}),
            });
            showToast('Re-running failed batch items…', 'info');
            await loadBatchRuns();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        actions.appendChild(retryAllBtn);
      }
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-ghost';
      delBtn.style.fontSize = '11.5px';
      delBtn.style.padding = '4px 8px';
      delBtn.textContent = '🗑';
      delBtn.title = 'Delete batch history';
      delBtn.addEventListener('click', async () => {
        try {
          await api(`/api/batch/runs/${encodeURIComponent(run.id)}`, { method: 'DELETE' });
          await loadBatchRuns();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      actions.appendChild(delBtn);
    }
    head.appendChild(actions);

    const progressTrack = document.createElement('div');
    progressTrack.className = 'progress-track';
    progressTrack.style.height = '7px';
    progressTrack.innerHTML = `<div class="progress-fill" style="width:${overallPct}%"></div>`;

    const itemList = document.createElement('div');
    itemList.className = 'batch-item-list';
    for (const item of items) {
      const row = document.createElement('div');
      row.className = `batch-item-row ${item.status}`;

      const itemBadgeCls =
        item.status === 'done'
          ? 'success'
          : item.status === 'running'
            ? 'info'
            : item.status === 'failed'
              ? 'danger'
              : '';

      const modeTag =
        item.sourceMode === 'youtube' ? '▶ YT' : item.sourceMode === 'script' ? '📜 Script' : '✎ Topic';

      const info = document.createElement('div');
      info.innerHTML = `
        <div style="font-weight:700">${escapeHtml(item.displayTitle)}</div>
        <div class="toolbar-sub">${item.videoType === 'kinetic-info' ? '⚡Kinetic' : '✎Whiteboard'} • ${modeTag} • ${escapeHtml(item.videoFormat)} • ${item.language === 'ne' ? 'नेपाली' : 'EN'} • ${item.targetDurationSec}s • ${escapeHtml(item.presentationStyle)}${item.planOnly ? ' • Draft Only' : ''}</div>
      `;

      const statusBox = document.createElement('div');
      statusBox.innerHTML = `
        <span class="badge ${itemBadgeCls}">${item.status === 'running' ? `RUNNING ${item.percent}%` : item.status.toUpperCase()}</span>
        <div class="toolbar-sub" style="margin-top:3px">${escapeHtml(item.error || item.statusText || '')}</div>
      `;

      const rowActions = document.createElement('div');
      rowActions.style.display = 'flex';
      rowActions.style.gap = '6px';
      rowActions.style.flexWrap = 'wrap';

      if (item.jobId) {
        const monBtn = document.createElement('button');
        monBtn.type = 'button';
        monBtn.className = item.status === 'running' ? 'btn btn-primary' : 'btn btn-ghost';
        monBtn.style.fontSize = '11.5px';
        monBtn.style.padding = '4px 8px';
        monBtn.textContent = '📡 Live Logs';
        monBtn.addEventListener('click', () => {
          connectJobStream(item.jobId);
          switchTab('pipeline');
        });
        rowActions.appendChild(monBtn);
      }

      if (item.status === 'done') {
        const sbBtn = document.createElement('button');
        sbBtn.type = 'button';
        sbBtn.className = 'btn btn-secondary';
        sbBtn.style.fontSize = '11.5px';
        sbBtn.style.padding = '4px 8px';
        sbBtn.textContent = '✎ Storyboard';
        sbBtn.addEventListener('click', async () => {
          await loadProjects(false);
          await selectProject(item.slug);
          switchTab('storyboard');
        });
        rowActions.appendChild(sbBtn);

        if (item.hasVideo) {
          const playBtn = document.createElement('button');
          playBtn.type = 'button';
          playBtn.className = 'btn btn-primary';
          playBtn.style.fontSize = '11.5px';
          playBtn.style.padding = '4px 8px';
          playBtn.textContent = '▶ Watch';
          playBtn.addEventListener('click', async () => {
            await loadProjects(false);
            await selectProject(item.slug);
            switchTab('player');
          });
          rowActions.appendChild(playBtn);
        }
      } else if ((item.status === 'failed' || item.status === 'cancelled') && run.status !== 'running') {
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'btn btn-secondary';
        retryBtn.style.fontSize = '11.5px';
        retryBtn.style.padding = '4px 8px';
        retryBtn.textContent = '↻ Retry';
        retryBtn.addEventListener('click', async () => {
          try {
            await api(`/api/batch/runs/${encodeURIComponent(run.id)}/retry`, {
              method: 'POST',
              body: JSON.stringify({ itemId: item.id }),
            });
            showToast(`Retrying row #${item.rowNumber}…`, 'info');
            await loadBatchRuns();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        rowActions.appendChild(retryBtn);
      }

      const numCell = document.createElement('div');
      numCell.style.fontWeight = '700';
      numCell.style.color = 'var(--muted)';
      numCell.textContent = `#${item.rowNumber}`;

      row.append(numCell, info, statusBox, rowActions);
      itemList.appendChild(row);
    }

    card.append(head, progressTrack, itemList);
    list.appendChild(card);

    if (runningItem && runningItem.jobId && state.activeJob?.id !== runningItem.jobId) {
      // Ensure top job pill stays live
      connectJobStream(runningItem.jobId);
    }
  }
}

// ── Dynamic Vector & Animated Asset Lab Sub-Engine ────────────────
const ASSET_PREVIEW_THEMES = {
  blue: { stroke: '#1971c2', fill: '#e7f5ff', ink: '#1e1e1e', dark: false },
  emerald: { stroke: '#2f9e44', fill: '#ebfbee', ink: '#1e1e1e', dark: false },
  crimson: { stroke: '#e03131', fill: '#fff5f5', ink: '#1e1e1e', dark: false },
  amber: { stroke: '#f08c00', fill: '#fff9db', ink: '#1e1e1e', dark: false },
  chalkboard: { stroke: '#74c0fc', fill: '#2b3b34', ink: '#f8f9fa', dark: true },
};

function buildAssetSvgUrl(assetId, frameIdx, download = false) {
  const th = ASSET_PREVIEW_THEMES[state.assetPreviewTheme] || ASSET_PREVIEW_THEMES.blue;
  const params = new URLSearchParams({
    stroke: th.stroke,
    fill: th.fill,
    ink: th.ink,
    ...(download ? { download: '1' } : {}),
  });
  return `/api/assets/library/${encodeURIComponent(assetId)}/svg/${frameIdx}?${params.toString()}`;
}

async function loadAssetLibrary() {
  try {
    const data = await api('/api/assets/library');
    state.assetLibrary = data.assets || [];
    state.assetCategories = data.categories || [];
    if (Array.isArray(data.builtInIcons) && data.builtInIcons.length > 0) {
      state.builtInIcons = data.builtInIcons;
    }

    const countEl = $('al-stat-count');
    if (countEl) countEl.textContent = `${state.assetLibrary.length} stored assets`;
    const usesEl = $('al-stat-reuses');
    if (usesEl) usesEl.textContent = `${data.totalUsage || 0} total uses`;

    const catSel = $('al-category-filter');
    if (catSel) {
      const prev = catSel.value;
      catSel.innerHTML = '<option value="">All categories</option>';
      for (const cat of state.assetCategories) {
        const opt = document.createElement('option');
        opt.value = cat;
        opt.textContent = cat;
        catSel.appendChild(opt);
      }
      if (prev && state.assetCategories.includes(prev)) catSel.value = prev;
    }

    renderAssetLibrary();
    if (state.editableBeats.length > 0) {
      renderBeatCards();
    }
  } catch (err) {
    console.warn('Failed to load asset library:', err);
  }
}

function populateAssetLabProjects() {
  const sel = $('al-project-select');
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = '<option value="">— Paste custom script below —</option>';
  for (const p of state.projects || []) {
    const opt = document.createElement('option');
    opt.value = p.slug;
    opt.textContent = `${p.title} (${p.beatCount || 0} beats)`;
    sel.appendChild(opt);
  }
  if (prev && (state.projects || []).some((p) => p.slug === prev)) {
    sel.value = prev;
  } else if (state.selectedSlug) {
    sel.value = state.selectedSlug;
  }
}

function switchAssetLabMode(mode) {
  state.assetLabMode = mode === 'single' ? 'single' : 'script';
  document.querySelectorAll('.al-mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.alMode === state.assetLabMode);
  });
  $('al-script-form')?.classList.toggle('hidden', state.assetLabMode !== 'script');
  $('al-single-form')?.classList.toggle('hidden', state.assetLabMode !== 'single');
}

function renderAssetLibrary() {
  const grid = $('al-library-grid');
  if (!grid) return;

  const q = ($('al-search')?.value || '').trim().toLowerCase();
  const cat = $('al-category-filter')?.value || '';
  const th = ASSET_PREVIEW_THEMES[state.assetPreviewTheme] || ASSET_PREVIEW_THEMES.blue;

  const filtered = (state.assetLibrary || []).filter((a) => {
    if (cat && a.category !== cat) return false;
    if (!q) return true;
    return (
      a.name.toLowerCase().includes(q) ||
      a.slug.toLowerCase().includes(q) ||
      a.category.toLowerCase().includes(q) ||
      (a.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  });

  if (filtered.length === 0) {
    grid.innerHTML =
      state.assetLibrary.length === 0
        ? '<div class="empty-mini">No custom SVG assets yet. Generate from a video script or draw one on the left!</div>'
        : '<div class="empty-mini">No assets match that search filter.</div>';
    return;
  }

  grid.innerHTML = '';
  for (const asset of filtered) {
    const frameCount = Math.max(1, (asset.frameFiles || []).length);
    const card = document.createElement('div');
    card.className = 'al-asset-card';

    const stage = document.createElement('div');
    stage.className = `al-preview-stage${th.dark ? ' dark-stage' : ''}`;
    const img = document.createElement('img');
    img.src = buildAssetSvgUrl(asset.id, 0);
    img.alt = asset.name;
    img.dataset.alAssetId = asset.id;
    img.dataset.alFrameCount = String(frameCount);
    if (asset.motionPreset && asset.motionPreset !== 'none') {
      img.className = `al-motion-${asset.motionPreset}`;
    }
    stage.appendChild(img);

    const nameEl = document.createElement('div');
    nameEl.className = 'al-asset-name';
    nameEl.title = `${asset.name} (${asset.slug})`;
    nameEl.textContent = asset.name;

    const badges = document.createElement('div');
    badges.className = 'al-asset-badges';
    badges.innerHTML = `
      <span class="badge ${frameCount > 1 ? 'info' : ''}">${frameCount > 1 ? `🎞 Animated ${frameCount}f` : '✎ Sketch SVG'}</span>
      <span class="badge">${escapeHtml(asset.motionPreset || 'none')}</span>
      <span class="badge success">Used ${asset.usageCount || 0}×</span>
    `;

    const tagsEl = document.createElement('div');
    tagsEl.className = 'al-asset-tags';
    tagsEl.textContent = (asset.tags || []).slice(0, 5).map((t) => `#${t}`).join(' ');

    const actions = document.createElement('div');
    actions.className = 'al-asset-actions';

    const dlLink = document.createElement('a');
    dlLink.href = buildAssetSvgUrl(asset.id, 0, true);
    dlLink.className = 'btn btn-ghost';
    dlLink.style.fontSize = '11px';
    dlLink.style.padding = '3px 7px';
    dlLink.textContent = '⬇ SVG';

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-ghost';
    delBtn.style.fontSize = '11px';
    delBtn.style.padding = '3px 7px';
    delBtn.textContent = '🗑';
    delBtn.title = 'Delete from library';
    delBtn.addEventListener('click', async () => {
      try {
        await api(`/api/assets/library/${encodeURIComponent(asset.id)}`, { method: 'DELETE' });
        showToast(`Deleted "${asset.name}"`, 'info');
        await loadAssetLibrary();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    actions.append(dlLink, delBtn);
    card.append(stage, nameEl, badges, tagsEl, actions);
    grid.appendChild(card);
  }
}

async function handleGenerateFromScript(e) {
  e.preventDefault();
  const slug = $('al-project-select')?.value || '';
  const rawScript = $('al-raw-script')?.value.trim() || '';
  const maxAssets = Number.parseInt($('al-max-assets')?.value || '4', 10) || 4;
  const applyToProject = $('al-apply-project')?.checked !== false;

  if (!slug && !rawScript) {
    showToast('Select an existing project or paste a video script first.', 'error');
    return;
  }

  const btn = $('btn-al-gen-script');
  btn.disabled = true;
  btn.textContent = '✨ Drawing bespoke SVGs & animated stickers…';
  try {
    const res = await api('/api/assets/generate-from-script', {
      method: 'POST',
      body: JSON.stringify({
        slug: slug || undefined,
        rawScript: rawScript || undefined,
        maxAssets,
        applyToProject: Boolean(slug && applyToProject),
      }),
    });

    const summary = $('al-last-run-summary');
    if (summary) {
      const createdNames = (res.created || []).map((a) => `${a.name}${a.frameFiles.length > 1 ? ' (Animated)' : ''}`);
      const reusedNames = (res.reused || []).map((a) => a.name);
      summary.innerHTML = `
        <strong>✓ Asset Sub-Engine Complete (${escapeHtml(res.provider || 'AI')}):</strong><br/>
        • Created <strong>${createdNames.length}</strong> new: ${escapeHtml(createdNames.join(', ') || 'none')}<br/>
        • Reused <strong>${reusedNames.length}</strong> from library: ${escapeHtml(reusedNames.join(', ') || 'none')}
        ${res.appliedToProject ? '<br/>• <strong>Applied directly to project storyboard!</strong>' : ''}
      `;
      summary.classList.remove('hidden');
    }

    await loadAssetLibrary();
    if (res.appliedToProject && slug && slug === state.selectedSlug) {
      await selectProject(slug);
    }
    showToast(
      `Created ${res.created?.length || 0} new & reused ${res.reused?.length || 0} library assets!`,
      'success',
    );
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ Extract & Generate Assets from Script';
  }
}

async function handleGenerateSingleAsset(e) {
  e.preventDefault();
  const concept = $('al-concept')?.value.trim() || '';
  if (!concept) {
    showToast('Enter a concept to draw.', 'error');
    $('al-concept')?.focus();
    return;
  }
  const context = $('al-context')?.value.trim() || '';
  const animated = $('al-animated')?.value === 'true';
  const motionPreset = $('al-motion')?.value || 'float';
  const forceNew = $('al-force-new')?.checked !== false;

  const btn = $('btn-al-gen-single');
  btn.disabled = true;
  btn.textContent = animated ? '🎨 Drawing 3-frame animated SVG…' : '🎨 Drawing vector SVG…';
  try {
    const res = await api('/api/assets/generate', {
      method: 'POST',
      body: JSON.stringify({ concept, context, animated, motionPreset, forceNew }),
    });
    const a = res.asset;
    const summary = $('al-last-run-summary');
    if (summary && a) {
      summary.innerHTML = `<strong>${res.reused ? '↺ Reused' : '✓ Created'} "${escapeHtml(a.name)}"</strong> (<code>${escapeHtml(a.slug)}</code> • ${a.frameFiles.length}f • motion: ${escapeHtml(a.motionPreset)})`;
      summary.classList.remove('hidden');
    }
    $('al-concept').value = '';
    $('al-context').value = '';
    await loadAssetLibrary();
    showToast(`${res.reused ? 'Reused' : 'Created'} "${a.name}" in Asset Library!`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '🎨 Draw & Save Vector Asset';
  }
}

// ── Hybrid Publish & Schedule System ──────────────────────────────
const PUBLISH_PLATFORM_META = [
  { id: 'youtube', label: 'YouTube', icon: '▶' },
  { id: 'instagram', label: 'Instagram Reels', icon: '📸' },
  { id: 'tiktok', label: 'TikTok', icon: '🎵' },
  { id: 'facebook', label: 'Facebook Page', icon: '📘' },
  { id: 'linkedin', label: 'LinkedIn', icon: '💼' },
  { id: 'x', label: 'X / Twitter', icon: '𝕏' },
  { id: 'webhook', label: 'Custom Webhook', icon: '🔗' },
];

function formatLocalDateTimeInput(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatDateTimeHuman(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function loadPublishStatus() {
  try {
    const data = await api('/api/publish/status');
    state.publishStatus = data;
    renderPublishConnections();
  } catch (err) {
    console.warn('Failed to load publish status:', err);
  }
}

function renderPublishConnections() {
  const status = state.publishStatus;
  if (!status) return;
  const conn = status.connections;

  const pills = $('publish-conn-pills');
  if (pills) {
    const items = [];
    items.push(
      conn.youtubeDirect.configured
        ? `<span class="status-pill active-cloud">▶ YouTube Direct: ${escapeHtml(conn.youtubeDirect.channelName || 'Connected')}</span>`
        : `<span class="status-pill">▶ YouTube Direct: Not linked</span>`,
    );
    items.push(
      conn.webhook.configured
        ? `<span class="status-pill active-cloud">🔗 Webhook: Connected</span>`
        : `<span class="status-pill">🔗 Webhook: Off</span>`,
    );
    items.push(
      conn.ayrshare.configured
        ? `<span class="status-pill active-cloud">🌐 Ayrshare: Connected</span>`
        : `<span class="status-pill">🌐 Ayrshare: Off</span>`,
    );
    if (conn.metaDirect.facebookConfigured || conn.metaDirect.instagramConfigured) {
      const parts = [];
      if (conn.metaDirect.facebookConfigured) parts.push('FB');
      if (conn.metaDirect.instagramConfigured) parts.push('IG');
      items.push(`<span class="status-pill active-cloud">📘 Meta Direct: ${parts.join(' + ')}</span>`);
    }
    pills.innerHTML = items.join('');
  }

  const grid = $('pub-platform-grid');
  if (grid) {
    grid.innerHTML = '';
    for (const meta of PUBLISH_PLATFORM_META) {
      const avail = conn.platformAvailability?.[meta.id] || { ready: false, via: 'Not connected' };
      const checked = state.selectedPublishPlatforms.has(meta.id);

      const card = document.createElement('label');
      card.className = `pub-plat-item${checked ? ' checked' : ''}`;
      card.innerHTML = `
        <div class="pub-plat-top">
          <input type="checkbox" ${checked ? 'checked' : ''} data-pub-platform="${meta.id}" />
          <span>${meta.icon} ${escapeHtml(meta.label)}</span>
        </div>
        <div class="pub-plat-via" title="${escapeHtml(avail.via)}">${avail.ready ? '✓ ' : '○ '}${escapeHtml(avail.via)}</div>
      `;
      const cb = card.querySelector('input');
      cb.addEventListener('change', () => {
        if (cb.checked) state.selectedPublishPlatforms.add(meta.id);
        else state.selectedPublishPlatforms.delete(meta.id);
        card.classList.toggle('checked', cb.checked);
      });
      grid.appendChild(card);
    }
  }
}

function syncPublishComposerToProject() {
  const label = $('pub-selected-project');
  const submitBtn = $('btn-submit-publish');
  const genBtn = $('btn-gen-caption');
  const detail = state.projectDetail;

  if (!detail?.summary) {
    if (label) label.textContent = 'Select a rendered project on the left to publish.';
    if (submitBtn) submitBtn.disabled = true;
    if (genBtn) genBtn.disabled = true;
    return;
  }

  const s = detail.summary;
  const fmt = detail.storyboard?.videoFormat || '16:9';
  const lang = detail.storyboard?.language === 'ne' ? 'Nepali' : 'English';
  if (label) {
    label.textContent = s.hasVideo
      ? `Ready: "${s.title}" (${fmt} • ${lang} • ${s.durationSec ? `${s.durationSec.toFixed(1)}s` : 'MP4'})`
      : `Draft only: "${s.title}" — render final_video.mp4 before publishing.`;
  }
  if (submitBtn) submitBtn.disabled = !s.hasVideo;
  if (genBtn) genBtn.disabled = false;

  if (state.lastSyncedPublishSlug !== s.slug) {
    state.lastSyncedPublishSlug = s.slug;
    if ($('pub-title')) $('pub-title').value = s.title || '';
    if ($('pub-caption')) $('pub-caption').value = detail.storyboard?.summary || '';
    if ($('pub-description')) $('pub-description').value = '';
    if ($('pub-hashtags')) {
      $('pub-hashtags').value = fmt === '9:16' ? '#Shorts #WhiteboardExplainer #ExplainerVideo' : '#WhiteboardExplainer #ExplainerVideo';
    }
  }
}

function switchPublishMode(mode) {
  state.publishScheduleMode = mode === 'scheduled' ? 'scheduled' : 'now';
  document.querySelectorAll('.pub-mode-btn').forEach((btn) => {
    const active = btn.dataset.pubMode === state.publishScheduleMode;
    btn.classList.toggle('active', active);
  });
  const wrap = $('pub-schedule-picker-wrap');
  if (wrap) wrap.classList.toggle('hidden', state.publishScheduleMode !== 'scheduled');

  const dtInput = $('pub-schedule-datetime');
  if (state.publishScheduleMode === 'scheduled' && dtInput && !dtInput.value) {
    const inOneHour = new Date(Date.now() + 60 * 60 * 1000);
    inOneHour.setSeconds(0, 0);
    dtInput.value = formatLocalDateTimeInput(inOneHour);
  }

  const btn = $('btn-submit-publish');
  if (btn) {
    btn.textContent =
      state.publishScheduleMode === 'scheduled' ? '🗓 Schedule Post' : '🚀 Publish Now';
  }
}

async function handleGenerateCaption() {
  if (!state.selectedSlug) {
    showToast('Select a project first.', 'error');
    return;
  }
  const btn = $('btn-gen-caption');
  btn.disabled = true;
  btn.textContent = '✨ Writing…';
  try {
    const platforms = [...state.selectedPublishPlatforms];
    const copy = await api('/api/publish/generate-caption', {
      method: 'POST',
      body: JSON.stringify({
        slug: state.selectedSlug,
        platforms: platforms.length > 0 ? platforms : ['youtube', 'instagram'],
      }),
    });
    if ($('pub-title')) $('pub-title').value = copy.title || '';
    if ($('pub-caption')) $('pub-caption').value = copy.caption || '';
    if ($('pub-description')) $('pub-description').value = copy.description || '';
    if ($('pub-hashtags')) $('pub-hashtags').value = (copy.hashtags || []).join(' ');
    showToast(`Generated social copy (${copy.provider || 'AI'})!`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ Auto-Generate Caption';
  }
}

async function handleSubmitPublish(e) {
  e.preventDefault();
  if (!state.selectedSlug) {
    showToast('Select a rendered project first.', 'error');
    return;
  }
  const platforms = [...state.selectedPublishPlatforms];
  if (platforms.length === 0) {
    showToast('Select at least one target platform.', 'error');
    return;
  }

  let scheduledAtIso = null;
  if (state.publishScheduleMode === 'scheduled') {
    const rawDt = $('pub-schedule-datetime')?.value || '';
    if (!rawDt) {
      showToast('Pick a schedule date and time.', 'error');
      $('pub-schedule-datetime')?.focus();
      return;
    }
    const parsed = new Date(rawDt);
    if (Number.isNaN(parsed.getTime())) {
      showToast('Invalid date/time selected.', 'error');
      return;
    }
    scheduledAtIso = parsed.toISOString();
  }

  const btn = $('btn-submit-publish');
  btn.disabled = true;
  const origLabel = btn.textContent;
  btn.textContent = state.publishScheduleMode === 'scheduled' ? 'Scheduling…' : 'Publishing…';

  try {
    const res = await api('/api/publish/posts', {
      method: 'POST',
      body: JSON.stringify({
        slug: state.selectedSlug,
        platforms,
        title: $('pub-title')?.value.trim() || '',
        caption: $('pub-caption')?.value.trim() || '',
        description: $('pub-description')?.value.trim() || '',
        hashtags: $('pub-hashtags')?.value.trim() || '',
        visibility: $('pub-visibility')?.value || 'public',
        scheduleMode: state.publishScheduleMode,
        scheduledAtIso,
      }),
    });
    showToast(
      res.dispatchedImmediately
        ? state.publishScheduleMode === 'scheduled'
          ? 'Uploaded to cloud scheduler!'
          : 'Publishing started across selected platforms!'
        : `Scheduled for ${formatDateTimeHuman(scheduledAtIso)}!`,
      'success',
    );
    await loadPublishQueue();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = origLabel;
  }
}

async function loadPublishQueue() {
  try {
    const data = await api('/api/publish/queue');
    state.publishQueue = data.posts || [];
    renderPublishQueue();
  } catch (err) {
    console.warn('Failed to load publish queue:', err);
  }
}

function renderPublishQueue() {
  const list = $('pub-queue-list');
  if (!list) return;
  const posts = state.publishQueue || [];
  if (posts.length === 0) {
    list.innerHTML = '<div class="empty-mini">No scheduled or published posts yet.</div>';
    return;
  }

  list.innerHTML = '';
  const statusBadgeClass = {
    published: 'success',
    scheduled: 'info',
    publishing: 'info',
    partial: 'warn',
    failed: 'danger',
    cancelled: '',
  };

  for (const post of posts) {
    const card = document.createElement('div');
    card.className = 'pub-queue-item';

    const timingLabel =
      post.scheduleMode === 'scheduled' && post.scheduledAtIso
        ? `Scheduled: ${formatDateTimeHuman(post.scheduledAtIso)}`
        : post.publishedAtIso
          ? `Published: ${formatDateTimeHuman(post.publishedAtIso)}`
          : `Created: ${formatDateTimeHuman(post.createdAt)}`;

    const top = document.createElement('div');
    top.className = 'pub-queue-top';
    top.innerHTML = `
      <div>
        <div class="pub-queue-title">${escapeHtml(post.title)}</div>
        <div class="pub-queue-meta">${escapeHtml(post.slug)} • ${escapeHtml(post.videoFormat)} • ${escapeHtml(timingLabel)}</div>
      </div>
      <span class="badge ${statusBadgeClass[post.status] || ''}">${escapeHtml(post.status.toUpperCase())}</span>
    `;

    const resultsRow = document.createElement('div');
    resultsRow.className = 'pub-queue-results';
    const resultEntries = Object.entries(post.results || {});
    if (resultEntries.length > 0) {
      for (const [platform, r] of resultEntries) {
        const isSuccess = r.ok || r.status === 'published' || r.status === 'scheduled_remote';
        const statusText = r.status === 'scheduled_remote' ? 'scheduled' : r.status;
        const tooltip = r.error ? `${r.via}: ${r.error}` : r.via || platform;
        if (r.postUrl) {
          const a = document.createElement('a');
          a.href = r.postUrl;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.className = `badge ${isSuccess ? 'success' : 'danger'}`;
          a.textContent = `${platform}: ${statusText} ↗`;
          a.title = tooltip;
          resultsRow.appendChild(a);
        } else {
          const span = document.createElement('span');
          span.className = `badge ${isSuccess ? 'success' : r.status === 'failed' ? 'danger' : ''}`;
          span.textContent = `${platform}: ${statusText}`;
          span.title = tooltip;
          resultsRow.appendChild(span);
        }
      }
    } else {
      for (const plat of post.platforms || []) {
        const span = document.createElement('span');
        span.className = 'badge';
        span.textContent = plat;
        resultsRow.appendChild(span);
      }
    }

    card.append(top, resultsRow);

    const perPlatformErrors = resultEntries
      .filter(([, r]) => r.error)
      .map(([plat, r]) => `${plat}: ${r.error}`);
    const combinedErr = [post.error, ...perPlatformErrors].filter(Boolean).join(' • ');
    if (combinedErr) {
      const errEl = document.createElement('div');
      errEl.className = 'pub-queue-meta';
      errEl.style.color = 'var(--danger, #e03131)';
      errEl.textContent = combinedErr;
      card.appendChild(errEl);
    }

    const actions = document.createElement('div');
    actions.className = 'pub-queue-actions';
    if (post.status === 'failed' || post.status === 'partial' || post.status === 'cancelled') {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn btn-secondary';
      retryBtn.style.fontSize = '11.5px';
      retryBtn.style.padding = '4px 8px';
      retryBtn.textContent = '↻ Retry Now';
      retryBtn.addEventListener('click', async () => {
        try {
          await api(`/api/publish/posts/${encodeURIComponent(post.id)}/retry`, { method: 'POST' });
          showToast('Retrying publish…', 'info');
          await loadPublishQueue();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      actions.appendChild(retryBtn);
    }
    if (post.status === 'scheduled') {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-ghost';
      cancelBtn.style.fontSize = '11.5px';
      cancelBtn.style.padding = '4px 8px';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', async () => {
        try {
          await api(`/api/publish/posts/${encodeURIComponent(post.id)}/cancel`, { method: 'POST' });
          showToast('Scheduled post cancelled.', 'info');
          await loadPublishQueue();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      actions.appendChild(cancelBtn);
    }
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-ghost';
    delBtn.style.fontSize = '11.5px';
    delBtn.style.padding = '4px 8px';
    delBtn.textContent = '🗑';
    delBtn.title = 'Remove from history';
    delBtn.addEventListener('click', async () => {
      try {
        await api(`/api/publish/posts/${encodeURIComponent(post.id)}`, { method: 'DELETE' });
        await loadPublishQueue();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    actions.appendChild(delBtn);
    card.appendChild(actions);

    list.appendChild(card);
  }
}

async function openSocialConnModal() {
  await loadPublishStatus();
  const s = state.publishStatus?.settings || {};
  const conn = state.publishStatus?.connections;

  $('sc-yt-client-id').value = s.YOUTUBE_CLIENT_ID || '';
  $('sc-yt-client-secret').value = '';
  $('st-yt-secret').textContent = s.YOUTUBE_CLIENT_SECRET ? `(saved: ${s.YOUTUBE_CLIENT_SECRET})` : '(not set)';
  $('st-yt-channel').textContent = conn?.youtubeDirect?.configured
    ? `✓ Connected: ${conn.youtubeDirect.channelName || 'Authorized'}`
    : 'Not authorized yet';

  $('sc-webhook-url').value = s.PUBLISH_WEBHOOK_URL || '';
  $('sc-webhook-secret').value = '';
  $('st-webhook-secret').textContent = s.PUBLISH_WEBHOOK_SECRET ? `(saved: ${s.PUBLISH_WEBHOOK_SECRET})` : '(optional)';

  $('sc-ayrshare-key').value = '';
  $('st-ayrshare-key').textContent = s.AYRSHARE_API_KEY ? `(saved: ${s.AYRSHARE_API_KEY})` : '(not set)';

  $('sc-meta-token').value = '';
  $('st-meta-token').textContent = s.META_ACCESS_TOKEN ? `(saved: ${s.META_ACCESS_TOKEN})` : '(not set)';
  $('sc-public-base-url').value = s.PUBLIC_BASE_URL || '';
  $('sc-meta-fb-id').value = s.META_FB_PAGE_ID || '';
  $('sc-meta-ig-id').value = s.META_IG_USER_ID || '';

  $('social-conn-modal').classList.remove('hidden');
}

function closeSocialConnModal() {
  $('social-conn-modal').classList.add('hidden');
}

function buildSocialConnPayload() {
  const payload = {
    YOUTUBE_CLIENT_ID: $('sc-yt-client-id').value.trim(),
    PUBLISH_WEBHOOK_URL: $('sc-webhook-url').value.trim(),
    PUBLIC_BASE_URL: $('sc-public-base-url').value.trim(),
    META_FB_PAGE_ID: $('sc-meta-fb-id').value.trim(),
    META_IG_USER_ID: $('sc-meta-ig-id').value.trim(),
  };
  const ytSec = $('sc-yt-client-secret').value.trim();
  if (ytSec) payload.YOUTUBE_CLIENT_SECRET = ytSec;
  const whSec = $('sc-webhook-secret').value.trim();
  if (whSec) payload.PUBLISH_WEBHOOK_SECRET = whSec;
  const ayrKey = $('sc-ayrshare-key').value.trim();
  if (ayrKey) payload.AYRSHARE_API_KEY = ayrKey;
  const metaTok = $('sc-meta-token').value.trim();
  if (metaTok) payload.META_ACCESS_TOKEN = metaTok;
  return payload;
}

async function handleSaveSocialConnections(e) {
  e.preventDefault();
  try {
    await api('/api/publish/connections', {
      method: 'POST',
      body: JSON.stringify(buildSocialConnPayload()),
    });
    await loadPublishStatus();
    closeSocialConnModal();
    showToast('Social media connections saved to .env!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleAuthorizeYouTube() {
  try {
    // Save any newly entered client ID / secret before initiating OAuth
    const payload = buildSocialConnPayload();
    if (payload.YOUTUBE_CLIENT_ID || payload.YOUTUBE_CLIENT_SECRET) {
      await api('/api/publish/connections', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    }
    const { authUrl } = await api('/api/publish/youtube/auth-url');
    const popup = window.open(authUrl, 'yt_oauth_popup', 'width=560,height=680');
    if (!popup) {
      window.location.href = authUrl;
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleTestWebhook() {
  const btn = $('btn-test-webhook');
  btn.disabled = true;
  btn.textContent = 'Testing…';
  try {
    const payload = buildSocialConnPayload();
    if (payload.PUBLISH_WEBHOOK_URL) {
      await api('/api/publish/connections', {
        method: 'POST',
        body: JSON.stringify({
          PUBLISH_WEBHOOK_URL: payload.PUBLISH_WEBHOOK_URL,
          ...(payload.PUBLISH_WEBHOOK_SECRET
            ? { PUBLISH_WEBHOOK_SECRET: payload.PUBLISH_WEBHOOK_SECRET }
            : {}),
        }),
      });
    }
    const res = await api('/api/publish/webhook/test', { method: 'POST' });
    if (res.ok) {
      showToast(`Webhook OK (HTTP ${res.status}): ${res.body.slice(0, 80) || 'Accepted'}`, 'success');
    } else {
      showToast(`Webhook returned HTTP ${res.status}: ${res.body.slice(0, 120)}`, 'error');
    }
    await loadPublishStatus();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '⚡ Test Webhook';
  }
}

// ── Event Wiring & Boot ───────────────────────────────────────────
function bindEvents() {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('.chip[data-topic]').forEach((chip) => {
    chip.addEventListener('click', () => {
      $('topic-input').value = chip.dataset.topic;
      $('topic-input').focus();
    });
  });

  document.querySelectorAll('.vtype-card').forEach((card) => {
    card.addEventListener('click', () => switchVideoType(card.dataset.videoType));
  });

  document.querySelectorAll('.mode-btn[data-create-mode]').forEach((btn) => {
    btn.addEventListener('click', () => switchCreateMode(btn.dataset.createMode));
  });

  // Excel Batch Video Processor controls
  const batchDrop = $('batch-dropzone');
  const batchFileInput = $('batch-file-input');
  $('btn-batch-browse')?.addEventListener('click', (e) => {
    e.stopPropagation();
    batchFileInput?.click();
  });
  batchDrop?.addEventListener('click', () => batchFileInput?.click());
  batchDrop?.addEventListener('dragover', (e) => {
    e.preventDefault();
    batchDrop.classList.add('drag-over');
  });
  batchDrop?.addEventListener('dragleave', () => batchDrop.classList.remove('drag-over'));
  batchDrop?.addEventListener('drop', (e) => {
    e.preventDefault();
    batchDrop.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) void handleBatchFileUpload(file);
  });
  batchFileInput?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) void handleBatchFileUpload(file);
  });
  $('batch-select-all')?.addEventListener('change', (e) => {
    const checked = e.target.checked;
    state.batchSelectedRowNumbers.clear();
    if (checked && state.batchPreview?.rows) {
      for (const r of state.batchPreview.rows) {
        if (!r.error) state.batchSelectedRowNumbers.add(r.rowNumber);
      }
    }
    renderBatchPreview();
  });
  $('batch-override-plan-only')?.addEventListener('change', renderBatchPreview);
  $('btn-batch-clear-preview')?.addEventListener('click', clearBatchPreview);
  $('btn-batch-start')?.addEventListener('click', handleStartBatch);
  $('btn-batch-refresh')?.addEventListener('click', loadBatchRuns);

  // Asset Lab Sub-Engine controls
  document.querySelectorAll('.al-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchAssetLabMode(btn.dataset.alMode));
  });
  document.querySelectorAll('.al-theme-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.assetPreviewTheme = btn.dataset.alTheme || 'blue';
      document.querySelectorAll('.al-theme-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderAssetLibrary();
    });
  });
  $('al-script-form').addEventListener('submit', handleGenerateFromScript);
  $('al-single-form').addEventListener('submit', handleGenerateSingleAsset);
  $('btn-al-refresh').addEventListener('click', loadAssetLibrary);
  $('al-search').addEventListener('input', renderAssetLibrary);
  $('al-category-filter').addEventListener('change', renderAssetLibrary);

  // Publish & Schedule controls
  $('btn-jump-publish').addEventListener('click', () => switchTab('publish'));
  document.querySelectorAll('.pub-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchPublishMode(btn.dataset.pubMode));
  });
  $('btn-gen-caption').addEventListener('click', handleGenerateCaption);
  $('publish-form').addEventListener('submit', handleSubmitPublish);
  $('btn-refresh-queue').addEventListener('click', loadPublishQueue);
  $('btn-open-social-conn').addEventListener('click', openSocialConnModal);
  $('btn-close-social-conn').addEventListener('click', closeSocialConnModal);
  $('btn-cancel-social-conn').addEventListener('click', closeSocialConnModal);
  $('social-conn-modal').addEventListener('click', (e) => {
    if (e.target === $('social-conn-modal')) closeSocialConnModal();
  });
  $('social-conn-form').addEventListener('submit', handleSaveSocialConnections);
  $('btn-oauth-youtube').addEventListener('click', handleAuthorizeYouTube);
  $('btn-test-webhook').addEventListener('click', handleTestWebhook);

  window.addEventListener('message', (ev) => {
    if (ev.data?.type === 'youtube-connected') {
      showToast(`YouTube connected: ${ev.data.channel || 'Channel linked'}!`, 'success');
      void loadPublishStatus();
      if (!$('social-conn-modal').classList.contains('hidden')) {
        void openSocialConnModal();
      }
    }
  });

  $('user-script-input').addEventListener('input', () => {
    const wc = $('user-script-input').value.trim().split(/\s+/).filter(Boolean).length;
    $('script-word-count').textContent = `${wc} words (~${Math.round(wc * 0.4)}s)`;
  });

  $('btn-prompt-tuning').addEventListener('click', openPromptTuningModal);
  $('btn-close-prompt-tuning').addEventListener('click', closePromptTuningModal);
  $('btn-cancel-prompt-tuning').addEventListener('click', closePromptTuningModal);
  $('prompt-tuning-modal').addEventListener('click', (e) => {
    if (e.target === $('prompt-tuning-modal')) closePromptTuningModal();
  });
  $('pt-temp').addEventListener('input', () => {
    $('pt-temp-val').textContent = Number($('pt-temp').value).toFixed(2);
  });
  $('prompt-tuning-form').addEventListener('submit', handleSavePromptTuning);

  $('btn-fetch-yt').addEventListener('click', handleFetchYouTubePreview);
  $('btn-brand-kit').addEventListener('click', openBrandKitModal);
  $('btn-open-brand-strip').addEventListener('click', openBrandKitModal);
  $('btn-close-brand-kit').addEventListener('click', closeBrandKitModal);
  $('btn-cancel-brand-kit').addEventListener('click', closeBrandKitModal);
  $('brand-kit-modal').addEventListener('click', (e) => {
    if (e.target === $('brand-kit-modal')) closeBrandKitModal();
  });
  $('brand-kit-form').addEventListener('submit', handleSaveBrandKit);

  $('btn-upload-logo').addEventListener('click', () => $('bk-logo-file').click());
  $('bk-logo-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) await handleUploadBrandFile(file, 'logo', 'Brand Logo');
  });
  $('btn-clear-logo').addEventListener('click', async () => {
    if (!state.brandKit) return;
    state.brandKit.theme.logoAssetId = null;
    renderBrandKitModal();
    renderBrandStrip();
  });

  $('btn-upload-asset').addEventListener('click', () => $('bk-asset-file').click());
  $('bk-asset-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const name = $('bk-asset-name').value.trim() || file.name;
    const role = $('bk-asset-role').value || 'visual';
    $('bk-asset-name').value = '';
    await handleUploadBrandFile(file, role, name);
  });

  $('opt-language').addEventListener('change', () => {
    populateSidebarVoices();
    updateDurationDensityHint();
  });
  $('opt-duration').addEventListener('change', updateDurationDensityHint);

  $('btn-test-voice').addEventListener('click', handleTestVoice);
  $('btn-plan-only').addEventListener('click', handlePlanOnly);
  $('create-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = buildCreatePayload();
    if (!payload) return;
    await startPipelineJob({ mode: 'full', ...payload });
  });

  $('btn-refresh-projects').addEventListener('click', () => loadProjects(false));
  $('btn-add-beat').addEventListener('click', addBeat);
  $('btn-save-storyboard').addEventListener('click', () => saveStoryboardEdits(false));
  $('btn-compile-excalimate').addEventListener('click', handleCompileExcalimate);
  $('btn-banner-settings').addEventListener('click', openSettingsModal);
  document.querySelectorAll('.btn-url-preset').forEach((chip) => {
    chip.addEventListener('click', () => {
      $('set-openai-base-url').value = chip.dataset.url || '';
      $('set-openai-model').value = chip.dataset.model || 'gpt-4o-mini';
    });
  });
  $('btn-render-storyboard').addEventListener('click', async () => {
    if (!state.selectedSlug) return;
    if (state.dirty) {
      const saved = await saveStoryboardEdits(true);
      if (!saved) return;
    }
    await startPipelineJob({ mode: 'render-existing', slug: state.selectedSlug });
  });

  $('edit-project-title').addEventListener('input', markDirty);
  $('video-player').addEventListener('timeupdate', syncActiveChapter);

  $('btn-active-job').addEventListener('click', () => switchTab('pipeline'));
  $('btn-cancel-job').addEventListener('click', async () => {
    if (!state.activeJob) return;
    try {
      await api(`/api/jobs/${encodeURIComponent(state.activeJob.id)}/cancel`, { method: 'POST' });
      showToast('Cancellation requested…', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('btn-settings').addEventListener('click', openSettingsModal);
  $('btn-close-settings').addEventListener('click', closeSettingsModal);
  $('btn-cancel-settings').addEventListener('click', closeSettingsModal);
  $('settings-modal').addEventListener('click', (e) => {
    if (e.target === $('settings-modal')) closeSettingsModal();
  });
  $('settings-form').addEventListener('submit', handleSaveSettings);

  document.querySelectorAll('.btn-clear-key').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.clear;
      state.pendingKeyClears.add(key);
      if (key === 'OPENAI_API_KEY') {
        $('set-openai-key').value = '';
        $('status-openai-key').textContent = '(will clear on save)';
      } else if (key === 'GEMINI_API_KEY') {
        $('set-gemini-key').value = '';
        $('status-gemini-key').textContent = '(will clear on save)';
      } else if (key === 'ELEVENLABS_API_KEY') {
        $('set-eleven-key').value = '';
        $('status-eleven-key').textContent = '(will clear on save)';
      } else if (key === 'PEXELS_API_KEY' && $('set-pexels-key')) {
        $('set-pexels-key').value = '';
        $('status-pexels-key').textContent = '(will clear on save)';
      } else if (key === 'PIXABAY_API_KEY' && $('set-pixabay-key')) {
        $('set-pixabay-key').value = '';
        $('status-pixabay-key').textContent = '(will clear on save)';
      }
    });
  });

  // Free Open-Source Media Finder (Openverse / Wikimedia / GitHub unDraw / Optional Pexels & Pixabay)
  $('om-search-form')?.addEventListener('submit', handleOpenMediaSearch);
  $('graph-preview-form')?.addEventListener('submit', handleRenderGraphPreview);

  // Multi-Channel Autonomous Network
  $('channel-form')?.addEventListener('submit', handleSaveChannel);
  $('btn-ch-refresh')?.addEventListener('click', () => void loadChannelsNetwork());
  $('btn-ch-reset')?.addEventListener('click', resetChannelForm);
  $('btn-app-import')?.addEventListener('click', async () => {
    const urlInput = $('app-import-url')?.value.trim();
    const lang = $('app-import-lang')?.value || 'ne';
    const statusEl = $('app-import-status');
    const btn = $('btn-app-import');
    if (!urlInput) {
      if (statusEl) statusEl.textContent = '⚠️ Paste a Google Play Store URL or package ID first.';
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Importing…';
    }
    if (statusEl) statusEl.textContent = 'Scraping Play Store icon, HD screenshots & building 30-video queue…';
    try {
      const res = await api('/api/channels/import-app', {
        method: 'POST',
        body: JSON.stringify({ playStoreUrl: urlInput, language: lang }),
      });
      if (statusEl) {
        statusEl.textContent = `✅ Imported @${res.channel.id} (${res.profile.appName}): ${res.profile.screenshotPaths.length} HD screens + ${res.queueCount} queued videos!`;
      }
      await loadChannelsTab();
    } catch (err) {
      if (statusEl) statusEl.textContent = `⚠️ Import failed: ${err.message}`;
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '📱 Import App + 30 Videos';
      }
    }
  });
}

let cachedChannels = [];

function resetChannelForm() {
  if (!$('channel-form')) return;
  $('ch-id').value = '';
  $('ch-name').value = '';
  $('ch-niche').value = '';
  $('ch-tg-topic').value = '';
  $('ch-mode').value = 'approval';
  $('ch-vtype').value = 'kinetic-info';
  $('ch-vformat').value = '9:16';
  if ($('ch-style')) $('ch-style').value = 'chalkboard-lecture';
  $('ch-lang').value = 'en';
  $('ch-dur').value = '60';
  if ($('ch-fps')) $('ch-fps').value = '24';
  $('ch-voice').value = '';
  if ($('ch-open-media')) $('ch-open-media').checked = true;
  if ($('ch-dynamic-assets')) $('ch-dynamic-assets').checked = true;
  if ($('ch-cursor')) $('ch-cursor').checked = false;
  if ($('ch-tone')) $('ch-tone').value = 'youtube-storyteller';
  if ($('ch-critic')) $('ch-critic').checked = true;
  if ($('ch-custom-instructions')) $('ch-custom-instructions').value = '';
  if ($('ch-brand-name')) $('ch-brand-name').value = '';
  if ($('ch-logo-file')) $('ch-logo-file').value = '';
  if ($('ch-logo-preview')) {
    $('ch-logo-preview').src = '';
    $('ch-logo-preview').classList.add('hidden');
  }
  $('ch-accent').value = '#38bdf8';
  if ($('ch-primary')) $('ch-primary').value = '#0f172a';
  if ($('ch-highlight')) $('ch-highlight').value = '#fbbf24';
  if ($('ch-bg')) $('ch-bg').value = '#0b1120';
  if ($('ch-promo-outro')) $('ch-promo-outro').checked = true;
  $('ch-api-url').value = '';
  $('ch-api-path').value = '';
  $('ch-api-auth').value = '';
  if ($('ch-api-ingest-as')) $('ch-api-ingest-as').value = 'topic';
  if ($('ch-api-prefix')) $('ch-api-prefix').value = '';
  $('ch-rss').value = '';
  $('ch-hours').value = '6, 14';
  $('ch-ppd').value = '1';
  $('ch-enabled').checked = true;
  document.querySelectorAll('.ch-plat-cb').forEach((cb) => {
    cb.checked = cb.value !== 'youtube';
  });
  $('ch-deploy-reminder')?.classList.add('hidden');
}

function populateChannelForm(ch) {
  $('ch-id').value = ch.id || '';
  $('ch-name').value = ch.name || '';
  $('ch-niche').value = ch.niche || '';
  $('ch-tg-topic').value = ch.telegramTopicId || '';
  $('ch-mode').value = ch.autonomyMode || 'approval';
  $('ch-vtype').value = ch.video?.videoType || 'kinetic-info';
  $('ch-vformat').value = ch.video?.videoFormat || '9:16';
  if ($('ch-style')) $('ch-style').value = ch.video?.presentationStyle || 'chalkboard-lecture';
  $('ch-lang').value = ch.video?.language || 'en';
  $('ch-dur').value = ch.video?.targetDurationSec || 60;
  if ($('ch-fps')) $('ch-fps').value = String(ch.video?.fps || 24);
  $('ch-voice').value = ch.video?.ttsVoice || '';
  if ($('ch-open-media')) $('ch-open-media').checked = ch.video?.allowOpenMedia !== false;
  if ($('ch-dynamic-assets')) $('ch-dynamic-assets').checked = ch.video?.useDynamicAssets !== false;
  if ($('ch-cursor')) $('ch-cursor').checked = Boolean(ch.video?.enableCursor);
  if ($('ch-tone')) $('ch-tone').value = ch.promptTuning?.tonePreset || 'youtube-storyteller';
  if ($('ch-critic')) $('ch-critic').checked = ch.promptTuning?.enableCriticPass !== false;
  if ($('ch-custom-instructions')) $('ch-custom-instructions').value = ch.promptTuning?.customInstructions || '';
  if ($('ch-brand-name')) $('ch-brand-name').value = ch.brand?.brandName || ch.name || '';
  if ($('ch-logo-file')) $('ch-logo-file').value = '';
  if ($('ch-logo-preview')) {
    if (ch.brand?.logoFile) {
      $('ch-logo-preview').src = `/api/channels/${encodeURIComponent(ch.id)}/logo?t=${Date.now()}`;
      $('ch-logo-preview').classList.remove('hidden');
    } else {
      $('ch-logo-preview').classList.add('hidden');
    }
  }
  $('ch-accent').value = ch.brand?.accentColor || '#38bdf8';
  if ($('ch-primary')) $('ch-primary').value = ch.brand?.primaryColor || '#0f172a';
  if ($('ch-highlight')) $('ch-highlight').value = ch.brand?.highlightColor || '#fbbf24';
  if ($('ch-bg')) $('ch-bg').value = ch.brand?.backgroundColor || '#0b1120';
  if ($('ch-promo-outro')) $('ch-promo-outro').checked = Boolean(ch.brand?.includePromoOutro);
  const api0 = ch.sources?.apiEndpoints?.[0];
  $('ch-api-url').value = api0?.url && !api0.url.includes('YOUR-SPACE-NAME') ? api0.url : '';
  $('ch-api-path').value = api0?.itemsPath || '';
  $('ch-api-auth').value = api0?.authHeaderEnv || '';
  if ($('ch-api-ingest-as')) $('ch-api-ingest-as').value = api0?.ingestAs || 'topic';
  if ($('ch-api-prefix')) $('ch-api-prefix').value = api0?.promptPrefix || '';
  $('ch-rss').value = (ch.sources?.rssFeeds || []).join('\n');
  $('ch-hours').value = (ch.schedule?.utcHours || [6]).join(', ');
  $('ch-ppd').value = ch.schedule?.postsPerDay || 1;
  $('ch-enabled').checked = Boolean(ch.enabled);
  const plats = new Set(ch.platforms || []);
  document.querySelectorAll('.ch-plat-cb').forEach((cb) => {
    cb.checked = plats.has(cb.value);
  });
}

async function loadChannelsNetwork() {
  const list = $('channels-list');
  if (!list) return;
  try {
    const data = await api('/api/channels');
    cachedChannels = data.channels || [];

    const llmPill = $('ch-llm-chain-pill');
    if (llmPill) {
      const chain = data.llmFallbackChain || [];
      llmPill.textContent = chain.length > 0 ? `LLM Cascade: ${chain.join(' → ')}` : 'LLM Cascade: Not configured';
      llmPill.className = `status-pill${chain.length > 0 ? ' active-cloud' : ''}`;
    }
    const tgPill = $('ch-tg-pill');
    if (tgPill) {
      tgPill.textContent = data.telegramConfigured ? '✈️ Telegram Bot Ready' : '✈️ Telegram: Managed via GitHub Secrets';
      tgPill.className = `status-pill${data.telegramConfigured ? ' active-cloud' : ''}`;
    }

    if (cachedChannels.length === 0) {
      list.innerHTML = '<div class="empty-mini">No channels configured yet. Create your first niche channel on the left!</div>';
      return;
    }

    list.innerHTML = '';
    cachedChannels.forEach((ch) => {
      const card = document.createElement('div');
      card.className = 'pub-queue-item';
      const isAuto = ch.autonomyMode === 'autopilot';
      const apiCount = (ch.sources?.apiEndpoints || []).filter((a) => a.enabled).length;
      const rssCount = (ch.sources?.rssFeeds || []).length;
      const logoImg = ch.brand?.logoFile
        ? `<img src="/api/channels/${encodeURIComponent(ch.id)}/logo?t=${Date.now()}" alt="" style="width:22px;height:22px;object-fit:contain;border-radius:4px;vertical-align:middle;margin-right:6px;background:#fff" />`
        : '';
      card.innerHTML = `
        <div class="pub-queue-head">
          <div>
            ${logoImg}<strong>${escapeHtml(ch.name)}</strong> <code style="font-size:11px">@${escapeHtml(ch.id)}</code>
            ${ch.enabled ? '<span class="badge success">Active</span>' : '<span class="badge">Paused</span>'}
            <span class="badge ${isAuto ? 'warn' : 'info'}">${isAuto ? '🤖 Autopilot' : '✋ Approval'}</span>
          </div>
          <div style="display:flex;gap:4px;flex-wrap:wrap">
            <button type="button" class="btn btn-ghost btn-sm btn-ch-toggle">${isAuto ? '→ Approval' : '→ Autopilot'}</button>
            <button type="button" class="btn btn-ghost btn-sm btn-ch-secrets" title="Copy JSON block for GitHub Secret CHANNELS_SECRETS_JSON">📋 Secrets</button>
            <button type="button" class="btn btn-ghost btn-sm btn-ch-test">🔍 Feeds</button>
            <button type="button" class="btn btn-secondary btn-sm btn-ch-run">▶ Run</button>
            <button type="button" class="btn btn-ghost btn-sm btn-ch-edit">✏️</button>
            <button type="button" class="btn btn-ghost btn-sm btn-ch-del">🗑</button>
          </div>
        </div>
        <div class="toolbar-sub" style="margin-top:4px">
          ${escapeHtml(ch.video?.videoType)} • ${escapeHtml(ch.video?.videoFormat)} • ${escapeHtml(ch.video?.presentationStyle || 'auto')} • ${escapeHtml((ch.video?.language || 'en').toUpperCase())} • ${ch.video?.targetDurationSec || 60}s • Voice: <code>${escapeHtml(ch.video?.ttsVoice || 'auto')}</code>
        </div>
        <div class="toolbar-sub">
          Tone: <code>${escapeHtml(ch.promptTuning?.tonePreset || 'youtube-storyteller')}</code> • Sources: ${apiCount} API, ${rssCount} RSS, Telegram${ch.telegramTopicId ? ` (Topic #${ch.telegramTopicId})` : ' (unlinked)'} • Today: ${ch.stats?.postsToday || 0}/${ch.schedule?.postsPerDay || 1}
        </div>
      `;

      card.querySelector('.btn-ch-edit')?.addEventListener('click', () => populateChannelForm(ch));
      card.querySelector('.btn-ch-secrets')?.addEventListener('click', async () => {
        const snippet = JSON.stringify(
          {
            [ch.id]: {
              META_ACCESS_TOKEN: 'PASTE_PAGE_NEVER_EXPIRING_TOKEN',
              META_FB_PAGE_ID: 'PASTE_FB_PAGE_ID',
              META_IG_USER_ID: 'PASTE_IG_BUSINESS_ID',
              TIKTOK_CLIENT_KEY: 'PASTE_TIKTOK_CLIENT_KEY',
              TIKTOK_CLIENT_SECRET: 'PASTE_TIKTOK_CLIENT_SECRET',
              TIKTOK_REFRESH_TOKEN: 'PASTE_TIKTOK_REFRESH_TOKEN',
            },
          },
          null,
          2,
        );
        try {
          await navigator.clipboard.writeText(snippet);
          showToast(`Copied GitHub CHANNELS_SECRETS_JSON template for @${ch.id}!`, 'success');
        } catch {
          const box = $('ch-feed-preview');
          if (box) {
            box.classList.remove('hidden');
            box.innerHTML = `<strong>Add this entry inside GitHub Secret <code>CHANNELS_SECRETS_JSON</code>:</strong><pre style="margin-top:6px;font-size:11px;overflow:auto">${escapeHtml(snippet)}</pre>`;
          }
        }
      });
      card.querySelector('.btn-ch-toggle')?.addEventListener('click', async () => {
        try {
          await api(`/api/channels/${encodeURIComponent(ch.id)}/toggle-mode`, { method: 'POST', body: '{}' });
          await loadChannelsNetwork();
          showToast(`Toggled @${ch.id} autonomy mode! Remember to git push so Cloud cron uses it.`, 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      card.querySelector('.btn-ch-test')?.addEventListener('click', async () => {
        const box = $('ch-feed-preview');
        if (box) {
          box.classList.remove('hidden');
          box.innerHTML = `Fetching live API / RSS / queue items for <strong>@${escapeHtml(ch.id)}</strong>…`;
        }
        try {
          const res = await api(`/api/channels/${encodeURIComponent(ch.id)}/test-feeds`, { method: 'POST', body: '{}' });
          const items = res.candidates || [];
          if (box) {
            const rows = items
              .slice(0, 5)
              .map((it) => `<li><strong>[${escapeHtml(it.sourceKind)}:${escapeHtml(it.sourceName)}]</strong> ${escapeHtml(it.title)}</li>`)
              .join('');
            const errs = (res.errors || []).map((e) => `<div style="color:#e03131">⚠ ${escapeHtml(e)}</div>`).join('');
            box.innerHTML = `<strong>Live Feed Preview (@${escapeHtml(ch.id)} — ${items.length} candidates)</strong>${errs}${rows ? `<ul style="margin:6px 0 0 18px;font-size:12px">${rows}</ul>` : '<div class="toolbar-sub">No active API/RSS items returned yet.</div>'}`;
          }
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      card.querySelector('.btn-ch-run')?.addEventListener('click', async () => {
        const manualTopic = window.prompt(`Optional topic or YouTube URL for @${ch.id} (leave blank to auto-pick from API/RSS feed):`, '');
        if (manualTopic === null) return;
        const body = /^https?:\/\/.*(youtube\.com|youtu\.be)/i.test(manualTopic.trim())
          ? { youtubeUrl: manualTopic.trim() }
          : manualTopic.trim()
            ? { topic: manualTopic.trim() }
            : {};
        try {
          const res = await api(`/api/channels/${encodeURIComponent(ch.id)}/run`, {
            method: 'POST',
            body: JSON.stringify(body),
          });
          showToast(res.message || `Started @${ch.id}`, 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      card.querySelector('.btn-ch-del')?.addEventListener('click', async () => {
        if (!window.confirm(`Delete channel @${ch.id}?`)) return;
        try {
          await api(`/api/channels/${encodeURIComponent(ch.id)}`, { method: 'DELETE' });
          await loadChannelsNetwork();
          showToast(`Deleted @${ch.id} locally (push git to remove from Cloud).`, 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      list.appendChild(card);
    });
  } catch (err) {
    list.innerHTML = `<div class="empty-mini">Failed to load channels: ${escapeHtml(err.message)}</div>`;
  }
}

async function handleSaveChannel(event) {
  event.preventDefault();
  const id = $('ch-id').value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  const name = $('ch-name').value.trim();
  if (!id || !name) return;

  const lang = $('ch-lang').value;
  const voice = $('ch-voice').value.trim();
  const ttsProvider =
    voice.startsWith('turbo-')
      ? 'chatterbox-turbo'
      : lang === 'ne' && (!voice || !voice.includes('Neural'))
        ? 'local-nepali'
        : voice
          ? 'edge'
          : 'auto';
  const apiUrl = $('ch-api-url').value.trim();
  const rssFeeds = ($('ch-rss').value || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s));
  const utcHours = ($('ch-hours').value || '6')
    .split(',')
    .map((n) => Number.parseInt(n.trim(), 10))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 23);
  const platforms = Array.from(document.querySelectorAll('.ch-plat-cb'))
    .filter((cb) => cb.checked)
    .map((cb) => cb.value);
  const tgTopicNum = Number.parseInt($('ch-tg-topic').value, 10);

  const payload = {
    id,
    name,
    niche: $('ch-niche').value.trim() || name,
    enabled: $('ch-enabled').checked,
    autonomyMode: $('ch-mode').value,
    telegramTopicId: Number.isFinite(tgTopicNum) && tgTopicNum > 0 ? tgTopicNum : undefined,
    video: {
      videoType: $('ch-vtype').value,
      videoFormat: $('ch-vformat').value,
      presentationStyle: $('ch-style')?.value || 'chalkboard-lecture',
      language: lang,
      targetDurationSec: Number.parseInt($('ch-dur').value, 10) || 60,
      fps: Number.parseInt($('ch-fps')?.value || '24', 10) || 24,
      ttsProvider,
      ttsVoice: voice,
      allowOpenMedia: $('ch-open-media') ? $('ch-open-media').checked : true,
      useDynamicAssets: $('ch-dynamic-assets') ? $('ch-dynamic-assets').checked : true,
      enableCursor: $('ch-cursor') ? $('ch-cursor').checked : false,
      useBrandKit: true,
    },
    promptTuning: {
      tonePreset: $('ch-tone')?.value || 'youtube-storyteller',
      customInstructions: $('ch-custom-instructions')?.value.trim() || '',
      enableCriticPass: $('ch-critic') ? $('ch-critic').checked : true,
    },
    brand: {
      brandName: $('ch-brand-name')?.value.trim() || name,
      tagline: $('ch-niche').value.trim(),
      accentColor: $('ch-accent').value || '#38bdf8',
      primaryColor: $('ch-primary')?.value || '#0f172a',
      highlightColor: $('ch-highlight')?.value || '#fbbf24',
      backgroundColor: $('ch-bg')?.value || '#0b1120',
      includePromoOutro: $('ch-promo-outro') ? $('ch-promo-outro').checked : true,
    },
    sources: {
      apiEndpoints: apiUrl
        ? [
            {
              id: 'primary-api',
              name: 'Primary GET News API',
              url: apiUrl,
              method: 'GET',
              itemsPath: $('ch-api-path').value.trim(),
              authHeaderEnv: $('ch-api-auth').value.trim() || undefined,
              ingestAs: $('ch-api-ingest-as')?.value || 'topic',
              promptPrefix: $('ch-api-prefix')?.value.trim() || '',
              enabled: true,
            },
          ]
        : [],
      rssFeeds,
      queueFile: 'queue.csv',
      telegramEnabled: true,
    },
    schedule: {
      enabled: true,
      postsPerDay: Number.parseInt($('ch-ppd').value, 10) || 1,
      utcHours: utcHours.length > 0 ? utcHours : [6],
      timezone: 'Asia/Kathmandu',
    },
    platforms: platforms.length > 0 ? platforms : ['facebook', 'instagram', 'tiktok_draft'],
  };

  try {
    await api('/api/channels', { method: 'POST', body: JSON.stringify(payload) });

    // Optional dedicated channel logo upload -> channels/<id>/logo.<ext>
    const logoInput = $('ch-logo-file');
    if (logoInput?.files?.[0]) {
      const { dataUrl } = await readImageFileWithDimensions(logoInput.files[0]);
      const upRes = await api(`/api/channels/${encodeURIComponent(id)}/logo`, {
        method: 'POST',
        body: JSON.stringify({ dataUrl }),
      });
      if ($('ch-logo-preview') && upRes.logoUrl) {
        $('ch-logo-preview').src = upRes.logoUrl;
        $('ch-logo-preview').classList.remove('hidden');
      }
      logoInput.value = '';
    }

    await loadChannelsNetwork();
    showToast(`Saved dedicated settings for @${id}!`, 'success');

    const reminder = $('ch-deploy-reminder');
    if (reminder) {
      reminder.classList.remove('hidden');
      reminder.innerHTML = `<strong>✅ Saved to <code>channels/${escapeHtml(id)}/</code>!</strong> To make this live on your 24/7 Cloud Bot (GitHub Actions + Telegram), push it:<br /><code>git pull --rebase origin main &amp;&amp; git add channels/ &amp;&amp; git commit -m "Configure @${escapeHtml(id)}" &amp;&amp; git push</code><br />Then add <code>"${escapeHtml(id)}"</code> page tokens in GitHub Secret <code>CHANNELS_SECRETS_JSON</code> (click <strong>📋 Secrets</strong> on the card).`;
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleOpenMediaSearch(event) {
  event.preventDefault();
  const q = $('om-query')?.value.trim() || '';
  const kind = $('om-kind')?.value || 'all';
  const grid = $('om-results-grid');
  const btn = $('btn-om-search');
  if (!q || !grid) return;

  btn.disabled = true;
  btn.textContent = 'Searching…';
  grid.innerHTML = '<div class="empty-mini">Searching Openverse, Wikimedia Commons &amp; GitHub unDraw…</div>';

  try {
    const res = await api(`/api/open-media/search?q=${encodeURIComponent(q)}&kind=${encodeURIComponent(kind)}&limit=8`);
    const items = res.items || [];
    if (items.length === 0) {
      grid.innerHTML = '<div class="empty-mini">No open media matches found. Try a broader 2–3 word English phrase!</div>';
      return;
    }

    grid.innerHTML = '';
    items.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'open-media-card';
      const thumbUrl = item.previewUrl || item.sourceUrl;
      const kindIcon = item.kind === 'video' ? '🎬' : item.kind === 'undraw' ? '🎨' : '📷';
      card.innerHTML = `
        <div class="open-media-thumb">
          ${thumbUrl ? `<img src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.title)}" loading="lazy" />` : `<div class="empty-mini">${kindIcon} Video Clip</div>`}
          <span class="open-media-badge">${kindIcon} ${escapeHtml(item.provider)}</span>
        </div>
        <div class="open-media-meta">
          <div class="open-media-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title || item.query || 'Asset')}</div>
          <div class="open-media-sub">${escapeHtml(item.license || 'Open License')}</div>
          <button type="button" class="btn btn-ghost btn-sm btn-om-cache">⬇ Cache &amp; Preview</button>
        </div>
      `;
      const cacheBtn = card.querySelector('.btn-om-cache');
      cacheBtn?.addEventListener('click', async () => {
        cacheBtn.disabled = true;
        cacheBtn.textContent = item.kind === 'video' ? 'Transcoding…' : 'Caching…';
        try {
          const cached = await api('/api/open-media/cache', {
            method: 'POST',
            body: JSON.stringify({ asset: item }),
          });
          if (item.kind === 'video' && cached.localUrl) {
            const thumb = card.querySelector('.open-media-thumb');
            if (thumb) {
              thumb.innerHTML = `<video src="${escapeHtml(cached.localUrl)}" autoplay loop muted playsinline style="width:100%;height:100%;object-fit:cover"></video><span class="open-media-badge">✓ ${cached.asset?.frameCount || 0} frames</span>`;
            }
          }
          cacheBtn.textContent = '✓ Cached Locally';
          showToast(`Cached ${item.kind} from ${item.provider} ready for video renders!`, 'success');
        } catch (err) {
          cacheBtn.disabled = false;
          cacheBtn.textContent = '⬇ Retry Cache';
          showToast(err.message, 'error');
        }
      });
      grid.appendChild(card);
    });
  } catch (err) {
    grid.innerHTML = `<div class="empty-mini">Search failed: ${escapeHtml(err.message)}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Search';
  }
}

async function handleRenderGraphPreview(event) {
  event.preventDefault();
  const stage = $('gp-preview-stage');
  const btn = $('btn-gp-render');
  if (!stage) return;

  const chartType = $('gp-type')?.value || 'bar';
  const isDark = ($('gp-theme')?.value || 'dark') === 'dark';
  const unit = $('gp-unit')?.value.trim() || '';
  const title = $('gp-title')?.value.trim() || '';
  const rawLines = ($('gp-data')?.value || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const items = rawLines
    .map((line) => {
      const idx = line.lastIndexOf(':');
      if (idx < 0) return null;
      const label = line.slice(0, idx).trim();
      const val = Number.parseFloat(line.slice(idx + 1).replace(/[^\d.-]/g, ''));
      if (!label || !Number.isFinite(val)) return null;
      return { label, value: val };
    })
    .filter(Boolean);

  if (items.length === 0) {
    showToast('Add at least one "Label: Number" row to preview the graph.', 'error');
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Rendering…';
  try {
    const res = await api('/api/graph/preview', {
      method: 'POST',
      body: JSON.stringify({
        chartSpec: { chartType, title, unit, items },
        dark: isDark,
        width: 660,
        height: 360,
      }),
    });
    stage.classList.toggle('is-dark', isDark);
    stage.innerHTML = res.svg || '<div class="empty-mini">Empty SVG returned</div>';
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '📊 Render Live Graph SVG';
  }
}

async function boot() {
  bindEvents();
  try {
    await Promise.all([
      loadStatus(),
      loadBrandKit(),
      loadPromptTuning(),
      loadAssetLibrary(),
      loadBatchRuns(),
      loadChannelsNetwork(),
      loadProjects(true),
      loadPublishStatus(),
      loadPublishQueue(),
    ]);
    populateAssetLabProjects();
    syncPublishComposerToProject();
    const { jobs } = await api('/api/jobs');
    if (jobs.length > 0 && !state.activeJob) {
      updateJobUI(jobs[0]);
    }
    setInterval(() => {
      if ($('tab-publish')?.classList.contains('active')) {
        void loadPublishQueue();
      }
    }, 10_000);
    // Live batch queue polling while a batch is active or the Batch Excel tab is open
    setInterval(() => {
      if (state.activeBatchId || $('tab-batch')?.classList.contains('active')) {
        void loadBatchRuns();
      }
    }, 2500);
    // Live flipbook preview ticker for 3-frame animated SVG stickers in Asset Lab
    setInterval(() => {
      if (!$('tab-asset-lab')?.classList.contains('active')) return;
      state.assetFlipTick += 1;
      document.querySelectorAll('#al-library-grid img[data-al-asset-id]').forEach((img) => {
        const fc = Number(img.dataset.alFrameCount || '1');
        if (fc > 1) {
          const nextFrame = state.assetFlipTick % fc;
          img.src = buildAssetSvgUrl(img.dataset.alAssetId, nextFrame);
        }
      });
    }, 300);
  } catch (err) {
    showToast(`Failed to connect to UI server: ${err.message}`, 'error');
  }
}

void boot();
