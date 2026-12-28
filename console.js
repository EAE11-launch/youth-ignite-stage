/* ==========================================================================
   YOUTH IGNITE 2026 — MEDIA BOOTH CONTROL CONSOLE ENGINE
   Drives both the Live 16:9 Preview Iframe and External Fullscreen Stage Window
   ========================================================================== */

'use strict';

(function () {
  // Global crash shield so transient UI or file errors never freeze the Media Booth console
  window.addEventListener('error', (e) => {
    if (e && e.message) console.warn('[Console Guard]', e.message);
  });
  window.addEventListener('unhandledrejection', (e) => {
    if (e) e.preventDefault();
  });

  const CFG = window.YI_STAGE_CONFIG;
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel(CFG.channelName) : null;
  const targetOrigin = window.location.protocol === 'file:' ? '*' : window.location.origin;

  function isTrustedOrigin(origin) {
    if (window.location.protocol === 'file:') return origin === 'null' || origin === 'file://';
    return origin === window.location.origin;
  }

  function sanitizeHttpUrl(url, fallback = CFG.scheduleUrl) {
    let raw = String(url || '').trim();
    if (!raw) return fallback;
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw) && !/^(?:javascript|data|vbscript):/i.test(raw)) {
      if (/^[^\s/]+\.[^\s/]{2,}/.test(raw)) {
        raw = 'https://' + raw;
      }
    }
    try {
      const parsed = new URL(raw);
      if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname.includes('.')) {
        return parsed.href;
      }
    } catch {}
    return fallback;
  }

  function isSafeDataImage(url) {
    return typeof url === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(url);
  }

  function safeStr(val, maxLen = 2000) {
    return typeof val === 'string' ? val.slice(0, maxLen) : '';
  }

  function safeId(val, fallback) {
    const clean = String(val || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    return clean || fallback;
  }
  let stagePopup = null;
  let activeSlateFilter = 'all';
  let lastNonBlackoutMode = 'hero';
  let isFrozen = false;
  let isLiveLocked = false;
  let songSearchQuery = '';
  let desktopInfo = { desktop: false, dataDir: '' };
  let lastExternalStagePing = 0;

  function hasLiveExternalStage() {
    if (stagePopup && !stagePopup.closed) return true;
    return Date.now() - lastExternalStagePing < 7500;
  }

  const QUICK_VERSES = [
    {
      ref: 'MATTHEW 28:19–20 (NIV)',
      quote:
        '“Therefore go and make disciples of all nations, baptizing them in the name of the Father and of the Son and of the Holy Spirit, and teaching them to obey everything I have commanded you. And surely I am with you always, to the very end of the age.”',
    },
    {
      ref: 'JOSHUA 1:9 (NIV)',
      quote:
        '“Have I not commanded you? Be strong and courageous. Do not be afraid; do not be discouraged, for the LORD your God will be with you wherever you go.”',
    },
    {
      ref: 'ROMANS 8:38–39 (NIV)',
      quote:
        '“For I am convinced that neither death nor life, neither angels nor demons, neither the present nor the future, nor any powers, neither height nor depth, nor anything else in all creation, will be able to separate us from the love of God that is in Christ Jesus our Lord.”',
    },
    {
      ref: '2 TIMOTHY 1:7 (NIV)',
      quote:
        '“For the Spirit God gave us does not make us timid, but gives us power, love and self-discipline.”',
    },
    {
      ref: 'JEREMIAH 29:11 (NIV)',
      quote:
        '“For I know the plans I have for you,” declares the LORD, “plans to prosper you and not to harm you, plans to give you hope and a future.”',
    },
    {
      ref: 'PHILIPPIANS 4:13 (NIV)',
      quote: '“I can do all this through him who gives me strength.”',
    },
  ];

  const SONGBOOK_KEY = 'yi2026_songbook_v1';
  const LYRICS_PREFS_KEY = 'yi2026_lyrics_prefs_v1';
  const CONTENT_KEY = 'yi2026_editable_content_v1';
  const SAVE_META_KEY = 'yi2026_save_meta_v1';

  const DEFAULT_BRANDING = {
    brandLine1: 'YOUTH',
    brandLine2: 'IGNITE',
    brandLine3: '2026',
    themeOverline: CFG.eventMeta.themeOverline,
    themeSub: CFG.eventMeta.themeSub,
    heroTitle: CFG.eventMeta.title,
    verseRef: CFG.eventMeta.verseRef,
    venue: CFG.eventMeta.venue,
    location: CFG.eventMeta.location,
    dates: CFG.eventMeta.dates,
    datesSub: 'Youth Ignite 2026',
    scriptureBadge: 'YOUTH IGNITE 2026 THEME VERSE',
    scriptureQuote: CFG.eventMeta.verseText,
    scriptureFooter: CFG.eventMeta.verseFooter,
    convLabel: 'CONVERSATIONS · HONEST QUESTIONS ABOUT CHRISTIANITY',
    convPanelists: 'Bishop Luther · CS Robert · Pastor David · Pastor Cookie',
    qrUrl: CFG.scheduleUrl,
    qrTitle: 'SCAN FOR SCHEDULE',
    qrSub: 'Youth Ignite 2026',
    radarQrTitle: 'SCAN FOR FULL SCHEDULE',
    radarQrSub: '3-Day Program · Setlists · Prayer Room',
    noticeLabel: 'ANNOUNCEMENT',
  };

  function createDefaultContent() {
    return {
      branding: structuredClone(DEFAULT_BRANDING),
      slates: structuredClone(CFG.slates),
      questions: structuredClone(CFG.conversationsQuestions),
      messageSlots: structuredClone(CFG.messageSlots),
      quickNotices: structuredClone(CFG.quickNotices),
      recentVerses: [],
    };
  }

  function migrateLegacyBranding(branding) {
    const merged = { ...branding };
    if (
      typeof merged.qrUrl === 'string' &&
      /^https?:\/\/eae11-launch\.github\.io\/youth-ignite-(?:2026|delegates)\/?$/i.test(merged.qrUrl.trim())
    ) {
      merged.qrUrl = CFG.scheduleUrl;
    }
    return merged;
  }

  function loadEditableContent() {
    const def = createDefaultContent();
    try {
      const raw = localStorage.getItem(CONTENT_KEY);
      if (!raw) return def;
      const p = JSON.parse(raw);
      return {
        branding: migrateLegacyBranding({ ...def.branding, ...(p.branding || {}) }),
        slates: Array.isArray(p.slates) && p.slates.length ? p.slates : def.slates,
        questions: Array.isArray(p.questions) && p.questions.length ? p.questions : def.questions,
        messageSlots: Array.isArray(p.messageSlots) && p.messageSlots.length ? p.messageSlots : def.messageSlots,
        quickNotices: Array.isArray(p.quickNotices) ? p.quickNotices : def.quickNotices,
        recentVerses: Array.isArray(p.recentVerses) ? p.recentVerses.slice(0, 12) : [],
      };
    } catch {
      return def;
    }
  }

  let content = loadEditableContent();
  let editingSlateId = null;
  let editingQuestionIdx = null;
  let editingSlotId = null;

  const pendingKvTimers = new Map();
  const pendingKvPayloads = new Map();
  const preHydrationQueue = new Map();
  let desktopHydrated = false;
  let userModifiedSongs = false;
  let userModifiedContent = false;
  let userModifiedPrefs = false;
  let hasUnsavedChanges = false;
  let lastSavedAt = 0;
  let lastSaveError = '';
  let isSavingAll = false;
  let isExitingIntentionally = false;
  let saveStatusUiHook = null;

  function countSongsWithLyrics(list) {
    if (!Array.isArray(list)) return 0;
    return list.filter((s) => s && typeof s.lyrics === 'string' && s.lyrics.trim().length > 0).length;
  }

  function loadLocalSaveMeta() {
    try {
      const raw = localStorage.getItem(SAVE_META_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return { savedAt: 0, songsWithLyrics: 0 };
  }

  function buildCurrentSaveMeta() {
    return {
      savedAt: Date.now(),
      songsWithLyrics: countSongsWithLyrics(songs),
      songCount: Array.isArray(songs) ? songs.length : 0,
    };
  }

  function writeLocalSaveMeta(meta) {
    try {
      localStorage.setItem(SAVE_META_KEY, JSON.stringify(meta));
    } catch {}
  }

  function markUnsaved(reason = '') {
    hasUnsavedChanges = true;
    if (reason) lastSaveError = '';
    if (typeof saveStatusUiHook === 'function') saveStatusUiHook();
  }

  function markSavedNow(ts = Date.now()) {
    hasUnsavedChanges = false;
    lastSaveError = '';
    lastSavedAt = ts;
    if (typeof saveStatusUiHook === 'function') saveStatusUiHook();
  }

  function persistDesktopKv(key, data, immediate = false) {
    if (!window.YI_DESKTOP) return Promise.resolve(true);
    if (!desktopHydrated) {
      // Queue edits made before startup hydration completes instead of dropping them
      preHydrationQueue.set(key, data);
      return Promise.resolve(false);
    }
    pendingKvPayloads.set(key, data);
    if (pendingKvTimers.has(key)) {
      clearTimeout(pendingKvTimers.get(key));
      pendingKvTimers.delete(key);
    }
    const flush = async () => {
      pendingKvTimers.delete(key);
      const payload = pendingKvPayloads.get(key);
      pendingKvPayloads.delete(key);
      if (payload === undefined) return true;
      const ok = await window.YI_DESKTOP.kvSet(key, payload);
      if (!ok && desktopInfo.desktop) {
        hasUnsavedChanges = true;
        lastSaveError = 'Disk auto-save could not confirm — click Save or Save & Exit.';
        if (typeof saveStatusUiHook === 'function') saveStatusUiHook();
      } else if (ok && desktopInfo.desktop && key !== 'stage_state') {
        lastSaveError = '';
        if (pendingKvTimers.size === 0 && pendingKvPayloads.size === 0) {
          lastSavedAt = Date.now();
          hasUnsavedChanges = false;
        }
        if (typeof saveStatusUiHook === 'function') saveStatusUiHook();
      }
      return ok;
    };
    if (immediate) {
      return flush();
    }
    pendingKvTimers.set(key, setTimeout(() => { flush(); }, 140));
    return Promise.resolve(true);
  }

  function flushAllPendingDesktopKv(useKeepalive = false) {
    if (!window.YI_DESKTOP || !desktopHydrated) return;
    const keysToFlush = new Set([
      ...pendingKvTimers.keys(),
      ...pendingKvPayloads.keys(),
    ]);
    for (const key of keysToFlush) {
      if (pendingKvTimers.has(key)) {
        clearTimeout(pendingKvTimers.get(key));
        pendingKvTimers.delete(key);
      }
      const payload = pendingKvPayloads.get(key);
      pendingKvPayloads.delete(key);
      if (payload !== undefined) {
        window.YI_DESKTOP.kvSet(key, payload, { keepalive: useKeepalive });
      }
    }
  }

  let stateSaveTimer = null;
  function saveStateLocalDebounced(immediate = false) {
    const commit = () => {
      stateSaveTimer = null;
      try {
        localStorage.setItem(CFG.storageKey, JSON.stringify(state));
      } catch {
        // Ignore storage quota issues
      }
    };
    if (immediate) {
      clearTimeout(stateSaveTimer);
      commit();
      return;
    }
    if (stateSaveTimer) clearTimeout(stateSaveTimer);
    stateSaveTimer = setTimeout(commit, 180);
  }

  function syncEmergencyLocalAndBeacon() {
    saveStateLocalDebounced(true);
    try { localStorage.setItem(SONGBOOK_KEY, JSON.stringify(songs)); } catch {}
    try { localStorage.setItem(CONTENT_KEY, JSON.stringify(content)); } catch {}
    try { localStorage.setItem(LYRICS_PREFS_KEY, JSON.stringify(lyricsPrefs)); } catch {}
    const meta = buildCurrentSaveMeta();
    writeLocalSaveMeta(meta);
    if (window.YI_DESKTOP && desktopInfo.desktop && desktopHydrated) {
      const sent = window.YI_DESKTOP.sendBeaconSaveAll({
        songbook: songs,
        content,
        lyrics_prefs: lyricsPrefs,
        stage_state: state,
        save_meta: meta,
      });
      if (!sent) {
        flushAllPendingDesktopKv(true);
      }
    }
  }

  let checkOpenUnsavedEditorHook = () => false;

  window.addEventListener('pagehide', () => {
    if (!isExitingIntentionally) {
      syncEmergencyLocalAndBeacon();
    }
  });
  window.addEventListener('beforeunload', (e) => {
    if (isExitingIntentionally) return;
    syncEmergencyLocalAndBeacon();
    // Guard against losing unsaved lyrics/edits or accidentally closing while LED Wall is live
    if (hasUnsavedChanges || checkOpenUnsavedEditorHook() || hasLiveExternalStage()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  function saveEditableContent(immediate = false) {
    userModifiedContent = true;
    markUnsaved();
    try {
      localStorage.setItem(CONTENT_KEY, JSON.stringify(content));
    } catch {
      // Ignore storage quota error
    }
    const meta = buildCurrentSaveMeta();
    writeLocalSaveMeta(meta);
    if (!desktopInfo.desktop) {
      markSavedNow(meta.savedAt);
    }
    persistDesktopKv('save_meta', meta, immediate);
    return persistDesktopKv('content', content, immediate);
  }

  let songs = loadSongbook();
  let lyricsPrefs = loadLyricsPrefs();
  let songFilter = 'all';
  let selectedSongId = songs[0] ? songs[0].id : null;
  let activeLyricSlideIdx = 0;
  const LYRICS_BG_ID = 'lyrics_custom_bg';
  function isLyricsBgId(id) {
    return typeof id === 'string' && (id === LYRICS_BG_ID || id.startsWith('lyrics_bg_'));
  }
  let activeLyricsBgItem = null;
  let lyricsMood = lyricsPrefs.mood || 'dual';
  let isEditingNewSong = false;

  function normalizeLyricsPrefs(p) {
    const src = p && typeof p === 'object' ? p : {};
    return {
      position: src.position || 'upper',
      linesPerScreen: typeof src.linesPerScreen === 'number' ? src.linesPerScreen : 2,
      mood: src.mood || 'dual',
      fontScale: typeof src.fontScale === 'number' ? Math.max(0.6, Math.min(1.6, src.fontScale)) : 1,
      uiScale: ['compact', 'normal', 'large'].includes(src.uiScale) ? src.uiScale : 'normal',
      transition: ['instant', 'smooth', 'slow'].includes(src.transition) ? src.transition : 'smooth',
      bgDim: typeof src.bgDim === 'number' ? Math.max(0, Math.min(0.8, src.bgDim)) : 0.4,
      customBgId: typeof src.customBgId === 'string' && src.customBgId ? src.customBgId : null,
    };
  }

  function loadLyricsPrefs() {
    try {
      const raw = localStorage.getItem(LYRICS_PREFS_KEY);
      if (raw) {
        return normalizeLyricsPrefs(JSON.parse(raw));
      }
    } catch {
      // Ignore
    }
    return normalizeLyricsPrefs(null);
  }

  function saveLyricsPrefs() {
    userModifiedPrefs = true;
    markUnsaved();
    try {
      localStorage.setItem(LYRICS_PREFS_KEY, JSON.stringify(lyricsPrefs));
    } catch {
      // Ignore
    }
    if (!desktopInfo.desktop) {
      markSavedNow(Date.now());
    }
    return persistDesktopKv('lyrics_prefs', lyricsPrefs, true);
  }

  function loadSongbook() {
    try {
      const raw = localStorage.getItem(SONGBOOK_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch {
      // Fall back to default camp song list
    }
    return structuredClone(CFG.defaultSongs || []);
  }

  function saveSongbook() {
    userModifiedSongs = true;
    markUnsaved();
    try {
      localStorage.setItem(SONGBOOK_KEY, JSON.stringify(songs));
    } catch {
      // Ignore storage error
    }
    const meta = buildCurrentSaveMeta();
    writeLocalSaveMeta(meta);
    if (!desktopInfo.desktop) {
      markSavedNow(meta.savedAt);
    }
    persistDesktopKv('save_meta', meta, true);
    return persistDesktopKv('songbook', songs, true);
  }

  const SECTION_HEADER_RE =
    /^(?:\[([^\]]+)\]|\(((?:pre[-\s]?chorus|post[-\s]?chorus|verse|chorus|bridge|refrain|intro|outro|ending|tag|coda|hook|vamp|turnaround|interlude|instrumental|declaration|opening\s+declaration)(?:\s*[#]?\d*[a-z]?)?)\)|((?:pre[-\s]?chorus|post[-\s]?chorus|verse|chorus|bridge|refrain|intro|outro|ending|tag|coda|hook|vamp|turnaround|interlude|instrumental|declaration|opening\s+declaration)(?:\s*[#]?\d*[a-z]?)?)\s*:?)$/i;

  function detectSectionHeader(line) {
    const trimmed = (line || '').trim();
    if (!trimmed || trimmed.length > 42) return null;
    const m = trimmed.match(SECTION_HEADER_RE);
    if (!m) return null;
    return (m[1] || m[2] || m[3] || '').trim();
  }

  function parseLyricsToSlides(rawLyrics, maxLines = lyricsPrefs.linesPerScreen) {
    const cleaned = (rawLyrics || '')
      .replace(/\r\n|\r|\u2028|\u2029/g, '\n')
      .trim();
    if (!cleaned) return [];

    const limit = Number(maxLines) || 0;
    const rawLines = cleaned.split('\n');

    // When a fixed line limit (2, 3, or 4 lines/screen) is selected:
    // Group all sung lines within the same section (ignoring double-spacing/blank lines),
    // splitting ONLY on section headers, then chunk strictly into exact N-line slides!
    // When Auto (0) is selected: respect manual blank-line stanza breaks.
    const groups = [];
    let currentSection = '';
    let currentLines = [];

    const flushGroup = () => {
      if (currentLines.length) {
        groups.push({ section: currentSection, lines: currentLines });
        currentLines = [];
      }
    };

    for (const rawLine of rawLines) {
      const line = rawLine.trim();
      if (!line) {
        if (limit === 0) flushGroup();
        continue;
      }
      const detected = detectSectionHeader(line);
      if (detected) {
        flushGroup();
        currentSection = detected;
        continue;
      }
      currentLines.push(line);
    }
    flushGroup();

    const slides = [];
    for (const group of groups) {
      const sec = group.section;
      const lowerSec = sec.toLowerCase();
      let kind = 'verse';
      if (lowerSec.includes('pre')) kind = 'pre';
      else if (lowerSec.includes('chorus') || lowerSec.includes('refrain')) kind = 'chorus';
      else if (lowerSec.includes('bridge')) kind = 'bridge';

      if (limit > 0) {
        const totalParts = Math.ceil(group.lines.length / limit);
        for (let i = 0; i < group.lines.length; i += limit) {
          const partNum = Math.floor(i / limit) + 1;
          const chunk = group.lines.slice(i, i + limit);
          slides.push({
            section: sec ? (totalParts > 1 ? `${sec} (${partNum}/${totalParts})` : sec) : '',
            kind,
            text: chunk.join('\n'),
          });
        }
      } else {
        slides.push({
          section: sec,
          kind,
          text: group.lines.join('\n'),
        });
      }
    }
    return slides;
  }

  const DEFAULT_STATE = {
    mode: 'hero',
    accent: 'dual',
    aspectRatio: '16:9',
    brightness: 1,
    textScale: 1,
    fontFamily: 'poster',
    customFont: '',
    showQR: true,
    noticeVisible: false,
    noticeText: '',
    branding: content.branding,
    scriptureOverride: null,
    countdown: {
      heading: 'SESSION STARTING SOON',
      upNext: 'OPENING SESSION — UNSTOPPABLE GOD',
      sub: 'Please find your seats and prepare your hearts',
      durationSec: 300,
      remainingSec: 300,
      running: false,
      endAtMs: null,
    },
    slate: content.slates[1] || content.slates[0],
    questionIndex: 0,
    questionData: null,
    deck: {
      slotId: null,
      slideIndex: 0,
      label: '',
      revision: 0,
    },
    lyrics: {
      songId: null,
      songTitle: '',
      songArtist: '',
      section: '',
      text: '',
      slideIndex: 0,
      cleared: false,
      fontScale: 1,
      position: 'upper',
    },
    media: {
      id: null,
      kind: null,
      name: '',
      fit: 'contain',
      loop: false,
      volume: 1,
      muted: false,
      audioTarget: 'preview',
      endAction: 'hold',
      revision: 0,
    },
    updatedAt: Date.now(),
  };

  let state = loadState();
  let deckSummaries = new Map();
  let activeLoadedDeck = null;
  let pendingUploadSlotId = null;
  let mediaSummaries = new Map();
  let activeLoadedMedia = null;
  let pendingMediaSlotId = null;
  let isSeekingMedia = false;

  function loadState() {
    try {
      const raw = localStorage.getItem(CFG.storageKey);
      if (!raw) return structuredClone(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_STATE,
        ...parsed,
        countdown: { ...DEFAULT_STATE.countdown, ...(parsed.countdown || {}) },
        slate: { ...DEFAULT_STATE.slate, ...(parsed.slate || {}) },
        deck: { ...DEFAULT_STATE.deck, ...(parsed.deck || {}) },
        lyrics: { ...DEFAULT_STATE.lyrics, ...(parsed.lyrics || {}) },
        media: { ...DEFAULT_STATE.media, ...(parsed.media || {}) },
      };
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  const els = {
    previewFrame: document.getElementById('preview-frame'),
    previewIframe: document.getElementById('stage-preview'),
    aspectBtns: Array.from(document.querySelectorAll('[data-aspect-btn]')),
    btnFreeze: document.getElementById('btn-freeze'),
    btnLiveLock: document.getElementById('btn-live-lock'),
    liveLockLabel: document.getElementById('live-lock-label'),
    btnReadiness: document.getElementById('btn-readiness'),
    readinessPillText: document.getElementById('readiness-pill-text'),
    btnHelp: document.getElementById('btn-help'),
    frozenBanner: document.getElementById('frozen-banner'),
    btnUnfreezeNow: document.getElementById('btn-unfreeze-now'),
    ledBrightness: document.getElementById('led-brightness'),
    btnBrightnessReset: document.getElementById('btn-brightness-reset'),
    ledTextScale: document.getElementById('led-text-scale'),
    btnStageFontDec: document.getElementById('btn-stage-font-dec'),
    btnStageFontInc: document.getElementById('btn-stage-font-inc'),
    btnStageFontReset: document.getElementById('btn-stage-font-reset'),
    ledFontFamily: document.getElementById('led-font-family'),
    btnStageFontFamilyReset: document.getElementById('btn-stage-font-family-reset'),
    ledCustomFontRow: document.getElementById('led-custom-font-row'),
    ledCustomFontInput: document.getElementById('led-custom-font-input'),
    uiScaleBtns: Array.from(document.querySelectorAll('[data-ui-scale]')),
    btnLaunch: document.getElementById('btn-launch-stage'),
    btnCloseStage: document.getElementById('btn-close-stage'),
    btnHero: document.getElementById('btn-hero'),
    btnToggleQr: document.getElementById('btn-toggle-qr'),
    btnBlackout: document.getElementById('btn-blackout'),
    onAirBadge: document.getElementById('on-air-badge'),
    onAirText: document.getElementById('on-air-text'),
    modeReadout: document.getElementById('mode-readout'),
    deckTabs: Array.from(document.querySelectorAll('.deck-tab')),
    tabPanels: Array.from(document.querySelectorAll('.tab-panel')),
    slateFilters: Array.from(document.querySelectorAll('[data-day-filter]')),
    slatesGrid: document.getElementById('slates-grid'),
    customKicker: document.getElementById('custom-kicker'),
    customTitle: document.getElementById('custom-title'),
    customSpeaker: document.getElementById('custom-speaker'),
    customNote: document.getElementById('custom-note'),
    customAccent: document.getElementById('custom-accent'),
    btnSendCustom: document.getElementById('btn-send-custom-slate'),
    cdDigits: document.getElementById('console-cd-digits'),
    cdStartPause: document.getElementById('cd-start-pause'),
    cdReset: document.getElementById('cd-reset'),
    cdShowOnly: document.getElementById('cd-show-only'),
    cdPresets: document.getElementById('cd-presets'),
    cdTitlePresets: document.getElementById('cd-title-presets'),
    cdTargetTime: document.getElementById('cd-target-time'),
    cdApplyTarget: document.getElementById('cd-apply-target'),
    cdHeading: document.getElementById('cd-input-heading'),
    cdUpNext: document.getElementById('cd-input-upnext'),
    cdSub: document.getElementById('cd-input-sub'),
    questionsGrid: document.getElementById('questions-grid'),
    btnConvIntro: document.getElementById('btn-conv-intro'),
    btnQPrev: document.getElementById('btn-q-prev'),
    btnQNext: document.getElementById('btn-q-next'),
    backdropBtns: Array.from(document.querySelectorAll('[data-backdrop]')),
    noticeInput: document.getElementById('notice-input'),
    btnShowNotice: document.getElementById('btn-show-notice'),
    btnHideNotice: document.getElementById('btn-hide-notice'),
    noticeStatus: document.getElementById('notice-status'),
    quickNotices: document.getElementById('quick-notices'),
    btnSaveNoticePreset: document.getElementById('btn-save-notice-preset'),
    qrDestLink: document.getElementById('qr-dest-link'),
    btnAddSlate: document.getElementById('btn-add-slate'),
    slateEditor: document.getElementById('slate-editor'),
    slateEditorHeading: document.getElementById('slate-editor-heading'),
    edSlateDay: document.getElementById('ed-slate-day'),
    edSlateTime: document.getElementById('ed-slate-time'),
    edSlateKicker: document.getElementById('ed-slate-kicker'),
    edSlateTitle: document.getElementById('ed-slate-title'),
    edSlateSpeaker: document.getElementById('ed-slate-speaker'),
    edSlateNote: document.getElementById('ed-slate-note'),
    edSlateAccent: document.getElementById('ed-slate-accent'),
    btnSaveSlateLive: document.getElementById('btn-save-slate-live'),
    btnSaveSlate: document.getElementById('btn-save-slate'),
    btnCancelSlate: document.getElementById('btn-cancel-slate'),
    btnDeleteSlate: document.getElementById('btn-delete-slate'),
    slotEditor: document.getElementById('slot-editor'),
    edSlotDay: document.getElementById('ed-slot-day'),
    edSlotSession: document.getElementById('ed-slot-session'),
    edSlotSpeaker: document.getElementById('ed-slot-speaker'),
    btnSaveSlot: document.getElementById('btn-save-slot'),
    btnCancelSlot: document.getElementById('btn-cancel-slot'),
    btnAddQuestion: document.getElementById('btn-add-question'),
    edConvLabel: document.getElementById('ed-conv-label'),
    edConvPanelists: document.getElementById('ed-conv-panelists'),
    questionEditor: document.getElementById('question-editor'),
    questionEditorHeading: document.getElementById('question-editor-heading'),
    edQTag: document.getElementById('ed-q-tag'),
    edQText: document.getElementById('ed-q-text'),
    btnSaveQLive: document.getElementById('btn-save-q-live'),
    btnSaveQ: document.getElementById('btn-save-q'),
    btnCancelQ: document.getElementById('btn-cancel-q'),
    btnDeleteQ: document.getElementById('btn-delete-q'),
    brandInputs: Array.from(document.querySelectorAll('[data-brand-field]')),
    btnPreviewHeroEdit: document.getElementById('btn-preview-hero-edit'),
    btnPreviewScriptureEdit: document.getElementById('btn-preview-scripture-edit'),
    btnPreviewRadarEdit: document.getElementById('btn-preview-radar-edit'),
    btnExportAllText: document.getElementById('btn-export-all-text'),
    btnImportAllText: document.getElementById('btn-import-all-text'),
    importAllTextInput: document.getElementById('import-all-text-input'),
    btnResetAllText: document.getElementById('btn-reset-all-text'),
    msgSlotsGrid: document.getElementById('msg-slots-grid'),
    msgStatusBanner: document.getElementById('msg-status-banner'),
    deckFileInput: document.getElementById('deck-file-input'),
    presenterBar: document.getElementById('presenter-bar'),
    presenterSlotLabel: document.getElementById('presenter-slot-label'),
    presenterFilename: document.getElementById('presenter-filename'),
    presenterHint: document.getElementById('presenter-hint'),
    btnSlidePrev: document.getElementById('btn-slide-prev'),
    btnSlideNext: document.getElementById('btn-slide-next'),
    btnSlideLive: document.getElementById('btn-slide-live'),
    btnSlideDelete: document.getElementById('btn-slide-delete'),
    btnDeleteAllDecks: document.getElementById('btn-delete-all-decks'),
    slideJumpInput: document.getElementById('slide-jump-input'),
    slideTotalLabel: document.getElementById('slide-total-label'),
    thumbStrip: document.getElementById('thumb-strip'),
    songSearch: document.getElementById('song-search'),
    songFilters: Array.from(document.querySelectorAll('[data-song-filter]')),
    songList: document.getElementById('song-list'),
    activeSongMeta: document.getElementById('active-song-meta'),
    activeSongTitle: document.getElementById('active-song-title'),
    btnNewSong: document.getElementById('btn-new-song'),
    btnExportSongs: document.getElementById('btn-export-songs'),
    btnImportSongs: document.getElementById('btn-import-songs'),
    importSongsInput: document.getElementById('import-songs-input'),
    btnEditSong: document.getElementById('btn-edit-song'),
    btnDeleteSongQuick: document.getElementById('btn-delete-song-quick'),
    btnSongPrev: document.getElementById('btn-song-prev'),
    btnLyricsPrev: document.getElementById('btn-lyrics-prev'),
    btnLyricsNext: document.getElementById('btn-lyrics-next'),
    btnSongNext: document.getElementById('btn-song-next'),
    btnLyricsClear: document.getElementById('btn-lyrics-clear'),
    lyricsPosBtns: Array.from(document.querySelectorAll('[data-lyrics-pos]')),
    lyricsLinesBtns: Array.from(document.querySelectorAll('[data-lyrics-lines]')),
    lyricsMoodBtns: Array.from(document.querySelectorAll('[data-lyrics-mood]')),
    lyricsTransBtns: Array.from(document.querySelectorAll('[data-lyrics-trans]')),
    btnLyricsBgCustom: document.getElementById('btn-lyrics-bg-custom'),
    btnUploadLyricsBg: document.getElementById('btn-upload-lyrics-bg'),
    lyricsBgInput: document.getElementById('lyrics-bg-input'),
    lyricsBgStrip: document.getElementById('lyrics-bg-strip'),
    lyricsBgKind: document.getElementById('lyrics-bg-kind'),
    lyricsBgName: document.getElementById('lyrics-bg-name'),
    lyricsBgGallery: document.getElementById('lyrics-bg-gallery'),
    lyricsBgDim: document.getElementById('lyrics-bg-dim'),
    lyricsBgDimVal: document.getElementById('lyrics-bg-dim-val'),
    btnFontDec: document.getElementById('btn-font-dec'),
    btnFontReset: document.getElementById('btn-font-reset'),
    btnFontInc: document.getElementById('btn-font-inc'),
    songEditor: document.getElementById('song-editor'),
    edSongTitle: document.getElementById('ed-song-title'),
    edSongArtist: document.getElementById('ed-song-artist'),
    edSongDay: document.getElementById('ed-song-day'),
    edSongLyrics: document.getElementById('ed-song-lyrics'),
    edSplitPreview: document.getElementById('ed-split-preview'),
    btnSaveSong: document.getElementById('btn-save-song'),
    btnStripChords: document.getElementById('btn-strip-chords'),
    btnCancelSong: document.getElementById('btn-cancel-song'),
    btnDeleteSong: document.getElementById('btn-delete-song'),
    lyricSectionJumps: document.getElementById('lyric-section-jumps'),
    lyricsUpnextBar: document.getElementById('lyrics-upnext-bar'),
    lyricsUpnextText: document.getElementById('lyrics-upnext-text'),
    lyricCuesGrid: document.getElementById('lyric-cues-grid'),
    btnUploadAnyMedia: document.getElementById('btn-upload-any-media'),
    mediaFileInput: document.getElementById('media-file-input'),
    mediaStatusBanner: document.getElementById('media-status-banner'),
    mediaPlayerBar: document.getElementById('media-player-bar'),
    mpKindLabel: document.getElementById('mp-kind-label'),
    mpActiveName: document.getElementById('mp-active-name'),
    mpVideoControls: document.getElementById('mp-video-controls'),
    btnVidPlay: document.getElementById('btn-vid-play'),
    btnVidPause: document.getElementById('btn-vid-pause'),
    btnVidBack10: document.getElementById('btn-vid-back10'),
    btnVidFwd10: document.getElementById('btn-vid-fwd10'),
    btnVidFadeout: document.getElementById('btn-vid-fadeout'),
    btnVidRestart: document.getElementById('btn-vid-restart'),
    btnMediaGoLive: document.getElementById('btn-media-golive'),
    btnMediaDelete: document.getElementById('btn-media-delete'),
    btnDeleteAllExtraMedia: document.getElementById('btn-delete-all-extra-media'),
    mpTimeCur: document.getElementById('mp-time-cur'),
    mpTimeDur: document.getElementById('mp-time-dur'),
    mpSeek: document.getElementById('mp-seek'),
    mpVolume: document.getElementById('mp-volume'),
    btnVidMute: document.getElementById('btn-vid-mute'),
    chkVidLoop: document.getElementById('chk-vid-loop'),
    selVidEnd: document.getElementById('sel-vid-end'),
    mediaFitBtns: Array.from(document.querySelectorAll('[data-media-fit]')),
    mediaDropzone: document.getElementById('media-dropzone'),
    mediaSlotsGrid: document.getElementById('media-slots-grid'),
    mediaLibraryGrid: document.getElementById('media-library-grid'),
    quickVersePresets: document.getElementById('quick-verse-presets'),
    qsRef: document.getElementById('qs-ref'),
    qsText: document.getElementById('qs-text'),
    btnQsLive: document.getElementById('btn-qs-live'),
    btnQsTheme: document.getElementById('btn-qs-theme'),
    recentVersesWrap: document.getElementById('recent-verses-wrap'),
    recentVersesList: document.getElementById('recent-verses-list'),
    btnRefreshBackups: document.getElementById('btn-refresh-backups'),
    backupsStatusNote: document.getElementById('backups-status-note'),
    backupsList: document.getElementById('backups-list'),
    modalReadiness: document.getElementById('modal-readiness'),
    readinessBody: document.getElementById('readiness-body'),
    modalHelp: document.getElementById('modal-help'),
    btnSaveAll: document.getElementById('btn-save-all'),
    saveAllLabel: document.getElementById('save-all-label'),
    btnSaveExit: document.getElementById('btn-save-exit'),
    modalSaveExit: document.getElementById('modal-save-exit'),
    btnSaveExitClose: document.getElementById('btn-save-exit-close'),
    saveExitLead: document.getElementById('save-exit-lead'),
    saveExitDraftAlert: document.getElementById('save-exit-draft-alert'),
    saveExitSummary: document.getElementById('save-exit-summary'),
    chkExitDownloadBackup: document.getElementById('chk-exit-download-backup'),
    saveExitStatus: document.getElementById('save-exit-status'),
    btnConfirmSaveExit: document.getElementById('btn-confirm-save-exit'),
    btnConfirmSaveOnly: document.getElementById('btn-confirm-save-only'),
    btnConfirmExitNoSave: document.getElementById('btn-confirm-exit-nosave'),
    btnConfirmCancelExit: document.getElementById('btn-confirm-cancel-exit'),
    boothAudio: document.getElementById('booth-audio-master'),
  };

  /* ========================================================================
     SAVE ALL & SAVE-ON-EXIT ENGINE (WORSHIP LYRICS, TEXTS, PREFS & STATE)
     ======================================================================== */

  function formatShortTime(ts) {
    if (!ts) return '';
    try {
      return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function hasOpenUnsavedEditor() {
    if (els.songEditor && !els.songEditor.hidden) {
      if (isEditingNewSong) {
        return Boolean(
          (els.edSongTitle && els.edSongTitle.value.trim()) ||
          (els.edSongLyrics && els.edSongLyrics.value.trim())
        );
      }
      const cur = getSelectedSong();
      if (cur) {
        return (
          (els.edSongTitle && els.edSongTitle.value.trim() !== (cur.title || '').trim()) ||
          (els.edSongArtist && els.edSongArtist.value.trim() !== (cur.artist || '').trim()) ||
          (els.edSongDay && els.edSongDay.value !== (cur.day || 'Day 1')) ||
          (els.edSongLyrics && els.edSongLyrics.value !== (cur.lyrics || ''))
        );
      }
    }
    if (els.slateEditor && !els.slateEditor.hidden) return true;
    if (els.slotEditor && !els.slotEditor.hidden) return true;
    if (els.questionEditor && !els.questionEditor.hidden) return true;
    return false;
  }

  checkOpenUnsavedEditorHook = hasOpenUnsavedEditor;

  function updateSaveStatusUI() {
    if (!els.btnSaveAll || !els.saveAllLabel) return;
    const dirty = hasUnsavedChanges || hasOpenUnsavedEditor();
    els.btnSaveAll.classList.toggle('is-error', Boolean(lastSaveError));
    els.btnSaveAll.classList.toggle('is-dirty', !lastSaveError && dirty);
    els.btnSaveAll.classList.toggle('is-saved', !lastSaveError && !dirty && lastSavedAt > 0);

    if (isSavingAll) {
      els.saveAllLabel.textContent = 'Saving...';
      els.btnSaveAll.title = 'Saving all worship lyrics, texts, and settings...';
    } else if (lastSaveError) {
      els.saveAllLabel.textContent = 'Save Needed';
      els.btnSaveAll.title = lastSaveError;
    } else if (dirty) {
      els.saveAllLabel.textContent = 'Unsaved';
      els.btnSaveAll.title = 'You have unsaved changes — click Save (Ctrl+S) or Save & Exit';
    } else if (lastSavedAt > 0) {
      const t = formatShortTime(lastSavedAt);
      els.saveAllLabel.textContent = t ? `Saved ${t}` : 'Saved';
      els.btnSaveAll.title = desktopInfo.desktop
        ? `All lyrics, texts, and settings saved to ${desktopInfo.dataDir || 'YouthIgnite2026-Data'} (Ctrl+S to save again)`
        : 'All lyrics, texts, and settings saved to browser storage (Ctrl+S to save again)';
    } else {
      els.saveAllLabel.textContent = 'Save';
      els.btnSaveAll.title = 'Save all worship lyrics, texts, and settings now (Shortcut: Ctrl+S)';
    }
  }

  saveStatusUiHook = updateSaveStatusUI;

  function commitOpenEditors() {
    let committedAny = false;

    // 1. Commit open Worship Song / Lyrics editor
    if (els.songEditor && !els.songEditor.hidden) {
      const title = els.edSongTitle ? els.edSongTitle.value.trim() : '';
      const artist = els.edSongArtist ? els.edSongArtist.value.trim() : '';
      const day = els.edSongDay ? els.edSongDay.value : 'Custom';
      const lyrics = els.edSongLyrics ? els.edSongLyrics.value : '';
      if (isEditingNewSong) {
        if (title || lyrics.trim()) {
          const newSong = {
            id: 'song-custom-' + Date.now(),
            day,
            title: title || 'Untitled Song',
            artist,
            lyrics,
          };
          songs.unshift(newSong);
          selectedSongId = newSong.id;
          userModifiedSongs = true;
          committedAny = true;
        }
      } else {
        const cur = getSelectedSong();
        if (cur) {
          if (title) cur.title = title;
          cur.artist = artist;
          cur.day = day;
          cur.lyrics = lyrics;
          userModifiedSongs = true;
          committedAny = true;
        }
      }
      isEditingNewSong = false;
      els.songEditor.hidden = true;
      renderSongList();
      renderLyricCues();
    }

    // 2. Commit open Session Slate editor
    if (els.slateEditor && !els.slateEditor.hidden) {
      const title = els.edSlateTitle ? els.edSlateTitle.value.trim() : '';
      if (title) {
        const item = {
          id: editingSlateId || 'slate-custom-' + Date.now(),
          day: (els.edSlateDay && els.edSlateDay.value.trim()) || 'Custom',
          time: (els.edSlateTime && els.edSlateTime.value.trim()) || '',
          kicker: (els.edSlateKicker && els.edSlateKicker.value.trim()) || 'LIVE SESSION',
          title,
          speaker: (els.edSlateSpeaker && els.edSlateSpeaker.value.trim()) || '',
          note: (els.edSlateNote && els.edSlateNote.value.trim()) || '',
          accent: (els.edSlateAccent && els.edSlateAccent.value) || 'dual',
        };
        if (editingSlateId) {
          const idx = content.slates.findIndex((s) => s.id === editingSlateId);
          if (idx >= 0) content.slates[idx] = item;
        } else {
          content.slates.push(item);
        }
        userModifiedContent = true;
        committedAny = true;
      }
      els.slateEditor.hidden = true;
      renderSlates();
    }

    // 3. Commit open Message Slot editor
    if (els.slotEditor && !els.slotEditor.hidden && editingSlotId) {
      const slot = content.messageSlots.find((s) => s.id === editingSlotId);
      if (slot) {
        if (els.edSlotDay && els.edSlotDay.value.trim()) slot.day = els.edSlotDay.value.trim();
        if (els.edSlotSession && els.edSlotSession.value.trim()) slot.session = els.edSlotSession.value.trim();
        if (els.edSlotSpeaker) slot.speaker = els.edSlotSpeaker.value.trim();
        userModifiedContent = true;
        committedAny = true;
      }
      els.slotEditor.hidden = true;
      renderMessageSlots();
    }

    // 4. Commit open Conversations Question editor
    if (els.questionEditor && !els.questionEditor.hidden) {
      const text = els.edQText ? els.edQText.value.trim() : '';
      if (text) {
        const tag = (els.edQTag && els.edQTag.value.trim()) || 'CONVERSATION QUESTION';
        if (editingQuestionIdx === null) {
          content.questions.push({ num: content.questions.length + 1, tag, text });
        } else if (content.questions[editingQuestionIdx]) {
          content.questions[editingQuestionIdx].tag = tag;
          content.questions[editingQuestionIdx].text = text;
        }
        content.questions.forEach((q, idx) => { q.num = idx + 1; });
        userModifiedContent = true;
        committedAny = true;
      }
      els.questionEditor.hidden = true;
      renderQuestions();
    }

    if (committedAny) {
      updateReadinessUI();
      publishState();
    }
    return committedAny;
  }

  function downloadFullBackupJson() {
    const payload = {
      version: '2.7',
      exportedAt: new Date().toISOString(),
      content,
      songs,
      lyricsPrefs,
      stageState: state,
    };
    const stamp = new Date().toISOString().slice(0, 10);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `YouthIgnite2026-FullBackup-${stamp}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function saveEverythingToStorage(opts = {}) {
    const { downloadBackup = false } = opts;
    if (isSavingAll) return { ok: false, busy: true };
    isSavingAll = true;
    lastSaveError = '';
    updateSaveStatusUI();

    try {
      commitOpenEditors();

      // Cancel any pending debounced KV timers so nothing stale races with our atomic save
      for (const timer of pendingKvTimers.values()) clearTimeout(timer);
      pendingKvTimers.clear();
      pendingKvPayloads.clear();
      preHydrationQueue.clear();
      if (stateSaveTimer) {
        clearTimeout(stateSaveTimer);
        stateSaveTimer = null;
      }

      const meta = buildCurrentSaveMeta();
      state.branding = content.branding;
      state.updatedAt = meta.savedAt;

      // 1. Write everything to browser localStorage synchronously
      let localOk = true;
      try {
        localStorage.setItem(SONGBOOK_KEY, JSON.stringify(songs));
        localStorage.setItem(CONTENT_KEY, JSON.stringify(content));
        localStorage.setItem(LYRICS_PREFS_KEY, JSON.stringify(lyricsPrefs));
        localStorage.setItem(CFG.storageKey, JSON.stringify(state));
        writeLocalSaveMeta(meta);
      } catch {
        localOk = false;
      }

      // 2. Write everything atomically to Desktop .EXE disk folder when running offline .exe
      let diskOk = true;
      let isDesktop = Boolean(desktopInfo.desktop);
      if (window.YI_DESKTOP && !isDesktop) {
        try {
          const info = await window.YI_DESKTOP.checkDesktopMode();
          if (info && info.desktop) {
            desktopInfo = info;
            isDesktop = true;
          }
        } catch {}
      }

      if (isDesktop && window.YI_DESKTOP) {
        const res = await window.YI_DESKTOP.saveAll({
          songbook: songs,
          content,
          lyrics_prefs: lyricsPrefs,
          stage_state: state,
          save_meta: meta,
        });
        diskOk = Boolean(res && res.ok);
      }

      if (downloadBackup) {
        downloadFullBackupJson();
      }

      if (isDesktop && !diskOk) {
        lastSaveError = 'Could not confirm disk save — try Save & Exit with backup download enabled.';
        hasUnsavedChanges = true;
        return { ok: false, desktop: true, localOk, diskOk: false, savedAt: meta.savedAt };
      }

      if (!isDesktop && !localOk && !downloadBackup) {
        lastSaveError = 'Browser storage is full — enable backup file download to save safely.';
        hasUnsavedChanges = true;
        return { ok: false, desktop: false, localOk: false, diskOk: false, savedAt: meta.savedAt };
      }

      markSavedNow(meta.savedAt);
      if (isDesktop) {
        setTimeout(renderBackupsList, 250);
      }
      return { ok: true, desktop: isDesktop, localOk, diskOk, savedAt: meta.savedAt };
    } finally {
      isSavingAll = false;
      updateSaveStatusUI();
    }
  }

  function showSaveExitStatus(msg, kind = 'info') {
    if (!els.saveExitStatus) return;
    els.saveExitStatus.textContent = msg;
    els.saveExitStatus.classList.toggle('is-ok', kind === 'ok');
    els.saveExitStatus.classList.toggle('is-error', kind === 'error');
    els.saveExitStatus.hidden = !msg;
  }

  function setSaveExitButtonsDisabled(disabled) {
    [
      els.btnConfirmSaveExit,
      els.btnConfirmSaveOnly,
      els.btnConfirmExitNoSave,
      els.btnConfirmCancelExit,
      els.btnSaveExitClose,
    ].forEach((btn) => {
      if (btn) btn.disabled = Boolean(disabled);
    });
  }

  function openSaveExitModal() {
    if (!els.modalSaveExit) return;

    const totalSongs = songs.length;
    const lyricsCount = countSongsWithLyrics(songs);
    const deckCount = deckSummaries.size;
    const mediaCount = mediaSummaries.size;
    const hasDraft = hasOpenUnsavedEditor();

    if (els.saveExitDraftAlert) {
      els.saveExitDraftAlert.hidden = !hasDraft;
    }

    if (els.saveExitSummary) {
      const destText = desktopInfo.desktop
        ? desktopInfo.dataDir || 'YouthIgnite2026-Data (beside .exe)'
        : 'Browser Local Storage (check box below for a portable .json file)';
      const songDraftNote =
        els.songEditor && !els.songEditor.hidden && els.edSongLyrics && els.edSongLyrics.value.trim()
          ? ' (+ open draft)'
          : '';
      els.saveExitSummary.innerHTML = `
        <div class="save-summary-item">
          <span class="save-summary-label">Worship Lyrics</span>
          <span class="save-summary-val">${lyricsCount} of ${totalSongs} songs have lyrics${songDraftNote}</span>
        </div>
        <div class="save-summary-item">
          <span class="save-summary-label">Stage Texts &amp; Slates</span>
          <span class="save-summary-val">${content.slates.length} slates · ${content.questions.length} Q&amp;A · Branding</span>
        </div>
        <div class="save-summary-item">
          <span class="save-summary-label">Decks &amp; Media</span>
          <span class="save-summary-val">${deckCount} slide deck${deckCount === 1 ? '' : 's'} · ${mediaCount} video/image${mediaCount === 1 ? '' : 's'}</span>
        </div>
        <div class="save-summary-item">
          <span class="save-summary-label">Last Saved</span>
          <span class="save-summary-val">${lastSavedAt ? formatShortTime(lastSavedAt) : 'Not saved yet this session'}</span>
        </div>
        <div class="save-summary-item is-wide">
          <span class="save-summary-label">Save Destination</span>
          <span class="save-summary-val">${escapeText(destText)}</span>
        </div>
      `;
    }

    if (els.chkExitDownloadBackup) {
      els.chkExitDownloadBackup.checked = !desktopInfo.desktop;
    }

    showSaveExitStatus('', 'info');
    setSaveExitButtonsDisabled(false);

    if (typeof els.modalSaveExit.showModal === 'function') {
      if (!els.modalSaveExit.open) els.modalSaveExit.showModal();
    } else {
      els.modalSaveExit.setAttribute('open', '');
    }
  }

  function closeSaveExitModal() {
    if (!els.modalSaveExit) return;
    if (typeof els.modalSaveExit.close === 'function' && els.modalSaveExit.open) {
      els.modalSaveExit.close();
    } else {
      els.modalSaveExit.removeAttribute('open');
    }
  }

  async function performExitAfterSave(saveFirst) {
    setSaveExitButtonsDisabled(true);
    try {
      if (saveFirst) {
        showSaveExitStatus('Saving all worship lyrics, stage texts, and settings...', 'info');
        const downloadBackup = Boolean(els.chkExitDownloadBackup && els.chkExitDownloadBackup.checked);
        const res = await saveEverythingToStorage({ downloadBackup });
        if (!res.ok) {
          showSaveExitStatus(
            'Could not confirm disk save. Enable "Also download a backup file (.json)" and try again so nothing is lost.',
            'error'
          );
          setSaveExitButtonsDisabled(false);
          return;
        }
        showSaveExitStatus('✓ Everything saved safely! Closing LED Wall Controller...', 'ok');
        await new Promise((r) => setTimeout(r, 420));
      } else {
        showSaveExitStatus('Closing without saving pending changes...', 'info');
      }

      isExitingIntentionally = true;

      if (stagePopup && !stagePopup.closed) {
        try { stagePopup.close(); } catch {}
      }

      if (desktopInfo.desktop && window.YI_DESKTOP) {
        await window.YI_DESKTOP.requestExit(saveFirst);
        setTimeout(() => {
          try { window.close(); } catch {}
        }, 250);
      } else {
        try { window.close(); } catch {}
        setTimeout(() => {
          showSaveExitStatus(
            saveFirst
              ? '✓ Everything is saved! You can safely close this browser tab now.'
              : 'Exited without saving. You can close this browser tab now.',
            'ok'
          );
          setSaveExitButtonsDisabled(false);
        }, 350);
      }
    } catch {
      showSaveExitStatus('Unexpected error while saving. Please export a backup JSON before closing.', 'error');
      setSaveExitButtonsDisabled(false);
    }
  }

  let desktopCmdPollerStarted = false;
  function startDesktopCommandPoller() {
    if (desktopCmdPollerStarted || !window.YI_DESKTOP || !desktopInfo.desktop) return;
    desktopCmdPollerStarted = true;
    let handlingCmdId = '';
    setInterval(async () => {
      if (isExitingIntentionally) return;
      const cmd = await window.YI_DESKTOP.pollConsoleCommand();
      if (!cmd || !cmd.id || cmd.id === handlingCmdId) return;
      if (cmd.action === 'save_and_exit') {
        handlingCmdId = cmd.id;
        const res = await saveEverythingToStorage({ downloadBackup: false });
        if (res.ok) {
          isExitingIntentionally = true;
        }
        await window.YI_DESKTOP.ackConsoleCommand(cmd.id, Boolean(res.ok));
      }
    }, 650);
  }

  /* ========================================================================
     BROADCAST STATE TO STAGE DISPLAY & LIVE PREVIEW
     ======================================================================== */

  function publishState() {
    state.branding = content.branding;
    if (state.media) {
      state.media.audioTarget = hasLiveExternalStage() ? 'stage' : 'preview';
    }
    state.updatedAt = Date.now();
    const packet = { type: 'STAGE_STATE', payload: state };
    try {
      if (els.previewIframe && els.previewIframe.contentWindow) {
        els.previewIframe.contentWindow.postMessage(packet, targetOrigin);
      }
    } catch {}
    if (!isFrozen) {
      saveStateLocalDebounced(false);
      persistDesktopKv('stage_state', state, false);
      try {
        if (channel) channel.postMessage(packet);
      } catch {}
      try {
        if (stagePopup && !stagePopup.closed) {
          stagePopup.postMessage(packet, targetOrigin);
        }
      } catch {}
    }
    syncConsoleUI();
  }

  function setFrozen(nextFrozen) {
    isFrozen = Boolean(nextFrozen);
    if (els.btnFreeze) {
      els.btnFreeze.classList.toggle('is-on', isFrozen);
      els.btnFreeze.setAttribute('aria-pressed', String(isFrozen));
    }
    if (els.frozenBanner) {
      els.frozenBanner.hidden = !isFrozen;
    }
    if (!isFrozen) {
      if (activeLoadedDeck && state.deck && state.deck.slotId === activeLoadedDeck.slotId) {
        broadcastDeckPayload(state.deck.slotId, activeLoadedDeck, state.deck.revision);
      }
      if (activeLoadedMedia && state.media && state.media.id === activeLoadedMedia.id) {
        broadcastMediaPayload(state.media.id, activeLoadedMedia, state.media.revision, false);
      }
      publishState();
    } else {
      syncConsoleUI();
    }
  }

  function setLiveLocked(nextLocked) {
    isLiveLocked = Boolean(nextLocked);
    document.body.classList.toggle('is-locked', isLiveLocked);
    if (els.btnLiveLock) {
      els.btnLiveLock.classList.toggle('is-on', isLiveLocked);
      els.btnLiveLock.setAttribute('aria-pressed', String(isLiveLocked));
    }
    if (els.liveLockLabel) {
      els.liveLockLabel.textContent = isLiveLocked ? '🔒 Locked' : '🔓 Unlock';
    }
    if (isLiveLocked) {
      if (els.slateEditor) els.slateEditor.hidden = true;
      if (els.songEditor) els.songEditor.hidden = true;
      if (els.slotEditor) els.slotEditor.hidden = true;
      if (els.questionEditor) els.questionEditor.hidden = true;
    }
  }

  function switchToTab(panelId) {
    const tab = els.deckTabs.find((t) => t.dataset.panel === panelId);
    if (tab) tab.click();
  }

  function setMode(mode, accent = null) {
    if (mode !== 'blackout') {
      lastNonBlackoutMode = mode;
    }
    if (mode !== 'media') {
      pauseBoothAudio();
    }
    state.mode = mode;
    if (accent) state.accent = accent;
    publishState();
  }

  /* ========================================================================
     RENDER DYNAMIC CONSOLE DECKS
     ======================================================================== */

  function openSlateEditor(slateId) {
    editingSlateId = slateId;
    if (!slateId) {
      els.slateEditorHeading.textContent = 'Add New Session Slate';
      els.edSlateDay.value = 'Day 1 · Dec 28';
      els.edSlateTime.value = '';
      els.edSlateKicker.value = 'LIVE SESSION';
      els.edSlateTitle.value = '';
      els.edSlateSpeaker.value = '';
      els.edSlateNote.value = '';
      els.edSlateAccent.value = 'dual';
      els.btnDeleteSlate.style.display = 'none';
    } else {
      const s = content.slates.find((item) => item.id === slateId);
      if (!s) return;
      els.slateEditorHeading.textContent = `Edit Slate — ${s.title}`;
      els.edSlateDay.value = s.day || '';
      els.edSlateTime.value = s.time || '';
      els.edSlateKicker.value = s.kicker || '';
      els.edSlateTitle.value = s.title || '';
      els.edSlateSpeaker.value = s.speaker || '';
      els.edSlateNote.value = s.note || '';
      els.edSlateAccent.value = s.accent || 'dual';
      els.btnDeleteSlate.style.display = 'inline-flex';
    }
    els.slateEditor.hidden = false;
    els.edSlateTitle.focus();
  }

  function renderSlates() {
    const filtered =
      activeSlateFilter === 'all'
        ? content.slates
        : content.slates.filter((s) => s.day === activeSlateFilter || s.day === 'All Days');

    els.slatesGrid.innerHTML = filtered
      .map((s) => {
        const isLive = state.mode === 'slate' && state.slate && state.slate.id === s.id;
        return `
          <div class="slate-card-wrap">
            <button type="button" class="slate-btn ${isLive ? 'is-live' : ''}" data-slate-id="${s.id}" data-accent="${s.accent || 'dual'}">
              <span class="sb-meta"><span>${escapeText(s.day)}</span><span>${escapeText(s.time)}</span></span>
              <strong class="sb-title">${escapeText(s.title)}</strong>
              <span class="sb-speaker">${escapeText(s.speaker)}</span>
            </button>
            <button type="button" class="card-edit-icon" data-edit-slate="${s.id}" title="Edit slate text">✎</button>
          </div>
        `;
      })
      .join('');

    els.slatesGrid.querySelectorAll('.slate-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slate = content.slates.find((s) => s.id === btn.dataset.slateId);
        if (!slate) return;
        state.slate = slate;
        state.accent = slate.accent || 'dual';
        setMode('slate', state.accent);
      });
    });

    els.slatesGrid.querySelectorAll('[data-edit-slate]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openSlateEditor(btn.dataset.editSlate);
      });
    });
  }

  function sendQuestionLive(idx) {
    if (!content.questions.length) return;
    const clamped = Math.max(0, Math.min(content.questions.length - 1, idx));
    const q = content.questions[clamped];
    state.questionIndex = clamped;
    state.questionData = {
      num: clamped + 1,
      total: content.questions.length,
      tag: q.tag || '',
      text: q.text || '',
    };
    setMode('question', 'dual');
  }

  function openQuestionEditor(qIdx) {
    editingQuestionIdx = qIdx;
    if (qIdx === null) {
      els.questionEditorHeading.textContent = 'Add New Question';
      els.edQTag.value = '';
      els.edQText.value = '';
      els.btnDeleteQ.style.display = 'none';
    } else {
      const q = content.questions[qIdx];
      if (!q) return;
      els.questionEditorHeading.textContent = `Edit Question ${qIdx + 1}`;
      els.edQTag.value = q.tag || '';
      els.edQText.value = q.text || '';
      els.btnDeleteQ.style.display = content.questions.length > 1 ? 'inline-flex' : 'none';
    }
    els.questionEditor.hidden = false;
    els.edQText.focus();
  }

  function renderQuestions() {
    els.questionsGrid.innerHTML = content.questions
      .map((q, idx) => {
        const isLive = state.mode === 'question' && state.questionIndex === idx;
        return `
          <div class="q-cue-wrap">
            <button type="button" class="q-cue-btn ${isLive ? 'is-live' : ''}" data-q-idx="${idx}">
              <span class="q-cue-num">${idx + 1}</span>
              <span>
                <span class="q-cue-tag">QUESTION ${String(idx + 1).padStart(2, '0')} · ${escapeText(q.tag)}</span>
                <span class="q-cue-text">${escapeText(q.text)}</span>
              </span>
            </button>
            <button type="button" class="card-edit-icon" data-edit-q="${idx}" title="Edit question text">✎</button>
          </div>
        `;
      })
      .join('');

    els.questionsGrid.querySelectorAll('.q-cue-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        sendQuestionLive(Number(btn.dataset.qIdx));
      });
    });

    els.questionsGrid.querySelectorAll('[data-edit-q]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openQuestionEditor(Number(btn.dataset.editQ));
      });
    });
  }

  function renderQuickNotices() {
    els.quickNotices.innerHTML = content.quickNotices
      .map(
        (txt, idx) => `
          <div class="qn-row">
            <button type="button" class="qn-btn" data-qn-idx="${idx}">${escapeText(txt)}</button>
            <button type="button" class="qn-del" data-qn-del="${idx}" title="Remove quick notice">&times;</button>
          </div>`
      )
      .join('');

    els.quickNotices.querySelectorAll('.qn-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const txt = content.quickNotices[Number(btn.dataset.qnIdx)];
        if (!txt) return;
        els.noticeInput.value = txt;
        state.noticeText = txt;
        state.noticeVisible = true;
        publishState();
      });
    });

    els.quickNotices.querySelectorAll('.qn-del').forEach((btn) => {
      btn.addEventListener('click', () => {
        content.quickNotices.splice(Number(btn.dataset.qnDel), 1);
        saveEditableContent();
        renderQuickNotices();
      });
    });
  }

  function renderPresets() {
    els.cdPresets.innerHTML = CFG.countdownPresets
      .map(
        (p) =>
          `<button type="button" class="preset-btn" data-sec="${p.seconds}">${p.label}</button>`
      )
      .join('');

    els.cdPresets.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sec = Number(btn.dataset.sec);
        state.countdown.durationSec = sec;
        state.countdown.remainingSec = sec;
        state.countdown.running = true;
        state.countdown.endAtMs = Date.now() + sec * 1000;
        setMode('countdown', 'dual');
      });
    });

    els.cdTitlePresets.innerHTML = CFG.countdownTitles
      .map(
        (t, idx) =>
          `<button type="button" class="preset-btn" data-tidx="${idx}">${t.heading}</button>`
      )
      .join('');

    els.cdTitlePresets.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = CFG.countdownTitles[Number(btn.dataset.tidx)];
        els.cdHeading.value = item.heading;
        els.cdSub.value = item.sub;
        state.countdown.heading = item.heading;
        state.countdown.sub = item.sub;
        publishState();
      });
    });

    renderQuickNotices();
  }

  function syncBrandInputsFromContent() {
    els.brandInputs.forEach((el) => {
      const key = el.dataset.brandField;
      el.value = content.branding[key] || '';
    });
    if (els.edConvLabel) els.edConvLabel.value = content.branding.convLabel || '';
    if (els.edConvPanelists) els.edConvPanelists.value = content.branding.convPanelists || '';
    if (els.qrDestLink) {
      const safeUrl = sanitizeHttpUrl(content.branding.qrUrl, CFG.scheduleUrl);
      els.qrDestLink.href = safeUrl;
      els.qrDestLink.textContent = safeUrl;
    }
  }

  /* ========================================================================
     TIMER LOGIC
     ======================================================================== */

  function getCurrentRemaining() {
    const cd = state.countdown;
    if (cd.running && cd.endAtMs) {
      return Math.max(0, (cd.endAtMs - Date.now()) / 1000);
    }
    return Math.max(0, cd.remainingSec);
  }

  function formatTimer(totalSeconds) {
    const sec = Math.max(0, Math.ceil(totalSeconds));
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const rem = sec % 60;
    if (hrs > 0) {
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }

  function updateConsoleTimerReadout() {
    const rem = getCurrentRemaining();
    els.cdDigits.textContent = formatTimer(rem);
    if (state.countdown.running && rem <= 0) {
      state.countdown.running = false;
      state.countdown.remainingSec = 0;
      state.countdown.endAtMs = null;
      publishState();
    }
  }

  function broadcastDeckPayload(slotId, deck, revision) {
    // Never duplicate huge raw PDF blobs across channels when offline disk URL (pdfUrl) exists
    let safeDeck = deck;
    if (deck && deck.pdfUrl && deck.pdfBlob) {
      const { pdfBlob, ...rest } = deck;
      safeDeck = rest;
    } else if (deck && deck.pdfBlob && deck.pdfBlob.size > 20 * 1024 * 1024) {
      safeDeck = null; // Let stage read large web IndexedDB PDF directly without 3x RAM copy
    }
    const packet = { type: 'DECK_PAYLOAD', payload: { slotId, deck: safeDeck, revision } };
    if (els.previewIframe && els.previewIframe.contentWindow) {
      els.previewIframe.contentWindow.postMessage(packet, targetOrigin);
    }
    if (!isFrozen) {
      if (channel) channel.postMessage(packet);
      if (stagePopup && !stagePopup.closed) {
        stagePopup.postMessage(packet, targetOrigin);
      }
    }
  }

  function showMsgStatus(text, isError = false) {
    if (!text) {
      els.msgStatusBanner.hidden = true;
      return;
    }
    els.msgStatusBanner.textContent = text;
    els.msgStatusBanner.classList.toggle('is-error', isError);
    els.msgStatusBanner.hidden = false;
  }

  async function refreshDeckSummaries() {
    if (!window.YI_DECKS) return;
    try {
      const list = await window.YI_DECKS.getAllDeckSummaries();
      deckSummaries = new Map(list.map((d) => [d.slotId, d]));
    } catch {
      deckSummaries = new Map();
    }
    renderMessageSlots();
    updateReadinessUI();
  }

  async function selectSlotForPresenter(slotId, goLive = false) {
    if (!window.YI_DECKS) return;
    const deck = await window.YI_DECKS.getDeck(slotId);
    if (!deck) return;
    const slotMeta = content.messageSlots.find((s) => s.id === slotId);
    activeLoadedDeck = deck;

    const rev = deck.uploadedAt || Date.now();
    state.deck = {
      slotId,
      slideIndex: state.deck.slotId === slotId ? Math.min(state.deck.slideIndex || 0, Math.max(0, (deck.slideCount || 1) - 1)) : 0,
      label: slotMeta ? `${slotMeta.session} — ${slotMeta.speaker}` : deck.fileName,
      revision: rev,
    };

    broadcastDeckPayload(slotId, deck, rev);
    renderPresenterBar();

    if (goLive) {
      setMode('deck', 'dual');
    } else {
      publishState();
    }
  }

  function renderPresenterBar() {
    if (!activeLoadedDeck) {
      els.presenterBar.hidden = true;
      return;
    }

    const deck = activeLoadedDeck;
    const slotMeta = content.messageSlots.find((s) => s.id === deck.slotId);
    const total = Math.max(1, deck.slideCount || (deck.slides ? deck.slides.length : 1));
    const cur = Math.max(0, Math.min(total - 1, state.deck.slideIndex || 0));

    els.presenterBar.hidden = false;
    els.presenterSlotLabel.textContent = slotMeta
      ? `${slotMeta.day} · ${slotMeta.session}`
      : 'MESSAGE DECK';
    els.presenterFilename.textContent = deck.fileName;
    els.slideJumpInput.max = String(total);
    els.slideJumpInput.value = String(cur + 1);
    els.slideTotalLabel.textContent = `/ ${total}`;

    if (deck.kind === 'pdf') {
      els.presenterHint.textContent =
        'PDF Presentation Mode: Use Prev / Next (or ← / → arrow keys) to change pages cleanly on the LED wall.';
      els.thumbStrip.innerHTML = Array.from({ length: Math.min(total, 60) }, (_, i) => {
        const active = i === cur;
        return `<button type="button" class="thumb-item ${active ? 'is-current' : ''}" data-slide-idx="${i}">
          <span class="thumb-label">PAGE ${i + 1}</span>
          <span class="thumb-title">Jump to page ${i + 1}</span>
        </button>`;
      }).join('');
    } else if (deck.kind === 'images') {
      els.presenterHint.textContent =
        deck.converter === 'powerpoint-1080p'
          ? 'PowerPoint 1080p Slides Ready: Click any thumbnail or use ← / → arrow keys.'
          : 'Image Slide Deck Ready: Click any thumbnail or use ← / → arrow keys.';
      els.thumbStrip.innerHTML = (deck.slides || [])
        .map(
          (src, i) => `
          <button type="button" class="thumb-item ${i === cur ? 'is-current' : ''}" data-slide-idx="${i}">
            ${isSafeDataImage(src) ? `<img class="thumb-img" src="${src}" alt="Slide ${i + 1}" loading="lazy" />` : ''}
            <span class="thumb-label">SLIDE ${i + 1}</span>
          </button>`
        )
        .join('');
    } else if (deck.kind === 'pptx-slides') {
      els.presenterHint.textContent =
        'PPTX Extracted in UNSTOPPABLE Theme. (Tip: Export as PDF or PNG slides in PowerPoint/Canva for exact custom slide graphics.)';
      els.thumbStrip.innerHTML = (deck.slides || [])
        .map(
          (s, i) => `
          <button type="button" class="thumb-item ${i === cur ? 'is-current' : ''}" data-slide-idx="${i}">
            <span class="thumb-label">SLIDE ${i + 1}</span>
            <span class="thumb-title">${(s.title || `Slide ${i + 1}`).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>
          </button>`
        )
        .join('');
    }

    els.thumbStrip.querySelectorAll('.thumb-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        goToSlide(Number(btn.dataset.slideIdx), true);
      });
    });
  }

  function goToSlide(nextIdx, forceLive = false) {
    if (!activeLoadedDeck) return;
    const total = Math.max(1, activeLoadedDeck.slideCount || (activeLoadedDeck.slides ? activeLoadedDeck.slides.length : 1));
    const clamped = Math.max(0, Math.min(total - 1, nextIdx));
    state.deck.slideIndex = clamped;
    renderPresenterBar();
    if (forceLive) {
      setMode('deck', 'dual');
    } else {
      publishState();
    }
  }

  async function handleSlotFiles(slotId, fileList) {
    if (!fileList || !fileList.length) return;
    try {
      showMsgStatus('Processing presentation file...', false);
      const deck = await window.YI_DECKS.processUploadedFiles(slotId, fileList, (msg) =>
        showMsgStatus(msg, false)
      );
      await refreshDeckSummaries();
      await selectSlotForPresenter(slotId, true);
      const unit = deck.kind === 'pdf' ? 'page(s)' : 'slide(s)';
      showMsgStatus(`Loaded "${deck.fileName}" (${deck.slideCount} ${unit}) — saved offline & live on LED wall!`, false);
    } catch (err) {
      showMsgStatus(err && err.message ? err.message : 'Could not load presentation file.', true);
    }
  }

  function openSlotEditor(slotId) {
    const slot = content.messageSlots.find((s) => s.id === slotId);
    if (!slot) return;
    editingSlotId = slotId;
    els.edSlotDay.value = slot.day || '';
    els.edSlotSession.value = slot.session || '';
    els.edSlotSpeaker.value = slot.speaker || '';
    els.slotEditor.hidden = false;
    els.edSlotSession.focus();
  }

  function broadcastDeckDeleted(slotId) {
    const packet = { type: 'DECK_DELETED', payload: { slotId } };
    if (channel) channel.postMessage(packet);
    if (els.previewIframe && els.previewIframe.contentWindow) {
      els.previewIframe.contentWindow.postMessage(packet, targetOrigin);
    }
    if (stagePopup && !stagePopup.closed) {
      stagePopup.postMessage(packet, targetOrigin);
    }
  }

  async function removeDeckById(sid, skipConfirm = false) {
    if (!sid || !window.YI_DECKS) return;
    const sum = deckSummaries.get(sid);
    const label = sum ? sum.fileName : 'this presentation file';
    if (!skipConfirm && !window.confirm(`Delete "${label}" permanently?`)) return;
    try {
      broadcastDeckDeleted(sid);
      if (activeLoadedDeck && activeLoadedDeck.slotId === sid) {
        activeLoadedDeck = null;
        renderPresenterBar();
      }
      if (state.deck && state.deck.slotId === sid) {
        state.deck = { slotId: null, slideIndex: 0, label: '', revision: 0 };
        if (state.mode === 'deck') {
          setMode('hero', 'dual');
        } else {
          publishState();
        }
        persistDesktopKv('stage_state', state, true);
      }
      await window.YI_DECKS.deleteDeck(sid);
      await refreshDeckSummaries();
      showMsgStatus(`Deleted "${label}".`, false);
    } catch (err) {
      showMsgStatus(err && err.message ? err.message : 'Could not delete presentation file.', true);
    }
  }

  function renderMessageSlots() {
    if (!els.msgSlotsGrid) return;
    if (els.btnDeleteAllDecks) {
      els.btnDeleteAllDecks.hidden = deckSummaries.size === 0;
    }
    els.msgSlotsGrid.innerHTML = content.messageSlots
      .map((slot) => {
        const sum = deckSummaries.get(slot.id);
        const isLive = state.mode === 'deck' && state.deck && state.deck.slotId === slot.id;
        const unit = sum ? (sum.kind === 'pdf' ? 'pages' : 'slides') : '';
        const badgeText = sum
          ? `${sum.kind === 'pdf' ? 'PDF' : sum.converter === 'powerpoint-1080p' ? 'PPT 1080p' : sum.kind === 'pptx-slides' ? 'PPTX' : 'SLIDES'} · ${sum.slideCount} ${unit}`
          : 'EMPTY SLOT';

        return `
          <div class="msg-slot-card ${sum ? 'is-loaded' : ''} ${isLive ? 'is-live' : ''}" data-slot-card="${slot.id}">
            <div>
              <div class="ms-top">
                <span class="ms-day">${escapeText(slot.day)}</span>
                <div style="display:flex;align-items:center;gap:5px;">
                  <span class="ms-pill ${sum ? 'is-ready' : ''}">${badgeText}</span>
                  <button type="button" class="card-edit-icon" data-edit-slot="${slot.id}" title="Edit slot label">✎</button>
                </div>
              </div>
              <div class="ms-session">${escapeText(slot.session)}</div>
              <div class="ms-speaker">${escapeText(slot.speaker)}</div>
              ${sum ? `<div class="ms-file" title="${escapeText(sum.fileName)}">📄 ${escapeText(sum.fileName)}</div>` : ''}
            </div>
            <div class="ms-actions">
              ${
                sum
                  ? `<button type="button" class="btn-go" data-present-slot="${slot.id}">Present</button>
                     <button type="button" class="btn-soft" data-upload-slot="${slot.id}">Replace</button>
                     <button type="button" class="btn-soft btn-delete" data-delete-slot="${slot.id}">🗑 Delete</button>`
                  : `<button type="button" class="btn-soft" data-upload-slot="${slot.id}">Upload PDF / PPT / Slides</button>`
              }
            </div>
          </div>
        `;
      })
      .join('');

    els.msgSlotsGrid.querySelectorAll('[data-edit-slot]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openSlotEditor(btn.dataset.editSlot);
      });
    });

    els.msgSlotsGrid.querySelectorAll('[data-upload-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pendingUploadSlotId = btn.dataset.uploadSlot;
        els.deckFileInput.value = '';
        els.deckFileInput.click();
      });
    });

    els.msgSlotsGrid.querySelectorAll('[data-present-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectSlotForPresenter(btn.dataset.presentSlot, true);
      });
    });

    els.msgSlotsGrid.querySelectorAll('[data-delete-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        removeDeckById(btn.dataset.deleteSlot);
      });
    });

    // Drag & drop directly onto any speaker slot card
    els.msgSlotsGrid.querySelectorAll('[data-slot-card]').forEach((card) => {
      const sid = card.dataset.slotCard;
      card.addEventListener('dragover', (e) => {
        e.preventDefault();
        card.classList.add('is-dragover');
      });
      card.addEventListener('dragleave', () => card.classList.remove('is-dragover'));
      card.addEventListener('drop', (e) => {
        e.preventDefault();
        card.classList.remove('is-dragover');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
          handleSlotFiles(sid, e.dataTransfer.files);
        }
      });
    });
  }

  /* ========================================================================
     WORSHIP SONG LYRICS LIBRARY & CUE CONTROLLER
     ======================================================================== */

  function getSelectedSong() {
    return songs.find((s) => s.id === selectedSongId) || songs[0] || null;
  }

  function escapeText(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getFilteredSongs() {
    const q = songSearchQuery.trim().toLowerCase();
    return songs.filter((s) => {
      const dayMatch = songFilter === 'all' || (s.day || '').includes(songFilter);
      if (!dayMatch) return false;
      if (!q) return true;
      return (
        (s.title || '').toLowerCase().includes(q) ||
        (s.artist || '').toLowerCase().includes(q) ||
        (s.lyrics || '').toLowerCase().includes(q)
      );
    });
  }

  function getAdjacentSong(delta) {
    const list = getFilteredSongs();
    const pool = list.length ? list : songs;
    if (pool.length <= 1) return null;
    const curIdx = pool.findIndex((s) => s.id === selectedSongId);
    const baseIdx = curIdx >= 0 ? curIdx : 0;
    const nextIdx = (baseIdx + delta + pool.length) % pool.length;
    return pool[nextIdx] || null;
  }

  function jumpRelativeSong(delta, goLive = true) {
    const nextSong = getAdjacentSong(delta);
    if (!nextSong) return;
    selectedSongId = nextSong.id;
    activeLyricSlideIdx = 0;
    isEditingNewSong = false;
    if (els.songEditor) els.songEditor.hidden = true;
    renderSongList();
    renderLyricCues();
    const rowEl = els.songList ? els.songList.querySelector(`[data-song-id="${nextSong.id}"]`) : null;
    if (rowEl) rowEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    const slides = parseLyricsToSlides(nextSong.lyrics);
    if (goLive && slides.length > 0) {
      sendLyricSlideLive(nextSong, 0);
    } else if (goLive && state.mode === 'lyrics') {
      clearLyricsTextOnly();
    }
  }

  function renderSongList() {
    if (!els.songList) return;
    const filtered = getFilteredSongs();

    if (!filtered.length) {
      els.songList.innerHTML =
        '<div class="media-empty-note" style="padding:12px;">No matching songs found.</div>';
      return;
    }

    els.songList.innerHTML = filtered
      .map((s) => {
        const slides = parseLyricsToSlides(s.lyrics);
        const selected = s.id === selectedSongId;
        return `
          <button type="button" class="song-row-btn ${selected ? 'is-selected' : ''}" data-song-id="${s.id}">
            <span class="song-row-top">
              <span class="song-row-day">${escapeText(s.day || 'Camp')}</span>
              <span class="song-row-count ${slides.length ? 'has-lyrics' : ''}">
                ${slides.length ? `${slides.length} slides` : 'Add lyrics'}
              </span>
            </span>
            <strong class="song-row-title">${escapeText(s.title)}</strong>
            <span class="song-row-artist">${escapeText(s.artist || '')}</span>
          </button>
        `;
      })
      .join('');

    els.songList.querySelectorAll('.song-row-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedSongId = btn.dataset.songId;
        isEditingNewSong = false;
        els.songEditor.hidden = true;
        renderSongList();
        renderLyricCues();
      });
    });
  }

  function sendLyricSlideLive(song, slideIdx) {
    const slides = parseLyricsToSlides(song.lyrics);
    if (!slides.length) return;
    const clamped = Math.max(0, Math.min(slides.length - 1, slideIdx));
    activeLyricSlideIdx = clamped;
    const slide = slides[clamped];

    const useCustomBg = lyricsMood === 'custom' && Boolean(activeLyricsBgItem);
    const activeBgId = activeLyricsBgItem ? activeLyricsBgItem.id : null;
    const activeBgRev = activeLyricsBgItem ? activeLyricsBgItem.uploadedAt || 0 : 0;
    const activeTrans = ['instant', 'smooth', 'slow'].includes(lyricsPrefs.transition)
      ? lyricsPrefs.transition
      : 'smooth';
    state.lyrics = {
      songId: song.id,
      songTitle: song.title,
      songArtist: song.artist || '',
      section: slide.section || '',
      text: slide.text,
      slideIndex: clamped,
      cleared: false,
      fontScale: lyricsPrefs.fontScale || 1,
      position: lyricsPrefs.position || 'upper',
      transition: activeTrans,
      customBg: useCustomBg,
      customBgId: activeBgId,
      customBgRev: activeBgRev,
      bgDim: typeof lyricsPrefs.bgDim === 'number' ? lyricsPrefs.bgDim : 0.4,
    };
    if (useCustomBg && activeLyricsBgItem) {
      broadcastMediaPayload(activeBgId, activeLyricsBgItem, activeBgRev, true);
    }
    setMode('lyrics', useCustomBg ? 'custom' : lyricsMood);
    renderLyricCues();
  }

  function clearLyricsTextOnly() {
    const useCustomBg = lyricsMood === 'custom' && Boolean(activeLyricsBgItem);
    const activeBgId = activeLyricsBgItem ? activeLyricsBgItem.id : null;
    const activeBgRev = activeLyricsBgItem ? activeLyricsBgItem.uploadedAt || 0 : 0;
    const activeTrans = ['instant', 'smooth', 'slow'].includes(lyricsPrefs.transition)
      ? lyricsPrefs.transition
      : 'smooth';
    state.lyrics = {
      ...(state.lyrics || {}),
      cleared: true,
      transition: activeTrans,
      customBg: useCustomBg,
      customBgId: activeBgId,
      customBgRev: activeBgRev,
      bgDim: typeof lyricsPrefs.bgDim === 'number' ? lyricsPrefs.bgDim : 0.4,
    };
    setMode('lyrics', useCustomBg ? 'custom' : lyricsMood);
    renderLyricCues();
  }

  const CHORD_TOKEN_RE =
    /^(?:[A-G](?:#|b)?(?:maj|min|m|M|sus|dim|aug|add)?(?:2|4|5|6|7|9|11|13)?(?:\/[A-G](?:#|b)?)?[\*\+]?|N\.?C\.?|\||\/|-|\(x\d+\)|x\d+|\d+x)$/i;

  function isLikelyChordLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return false;
    if (detectSectionHeader(trimmed)) return false;
    const tokens = trimmed.split(/\s+/).filter(Boolean);
    if (!tokens.length) return false;
    // Avoid stripping a single plain word like "A" or "Am" unless it has chord modifiers
    if (tokens.length === 1) {
      const t = tokens[0];
      return /^[A-G](?:#|b)(?:maj|min|m|sus|dim|aug|add)?\d*(?:\/[A-G][#b]?)?$/.test(t) ||
        /^[A-G](?:maj|min|sus|dim|aug|add|m7|7|9|\/[A-G])/.test(t) ||
        /^N\.?C\.?$/i.test(t);
    }
    return tokens.every((tok) => CHORD_TOKEN_RE.test(tok));
  }

  function cleanChordsFromLyrics(raw) {
    const lines = String(raw || '').replace(/\r\n|\r/g, '\n').split('\n');
    const kept = [];
    let removed = 0;
    for (const line of lines) {
      if (isLikelyChordLine(line)) {
        removed++;
        continue;
      }
      const normalized = line.replace(/\t+/g, ' ').replace(/[ ]{2,}/g, ' ').trim();
      if (!normalized && kept.length && kept[kept.length - 1] === '') {
        continue;
      }
      kept.push(normalized);
    }
    return { cleaned: kept.join('\n').trim(), removed };
  }

  function renderLyricCues() {
    const song = getSelectedSong();
    if (!song) {
      els.activeSongMeta.textContent = 'NO SONG SELECTED';
      els.activeSongTitle.textContent = 'Click + Add Song';
      els.lyricCuesGrid.innerHTML = '';
      if (els.lyricSectionJumps) els.lyricSectionJumps.hidden = true;
      if (els.lyricsUpnextBar) els.lyricsUpnextBar.hidden = true;
      return;
    }

    selectedSongId = song.id;
    els.activeSongMeta.textContent = `${song.day || 'WORSHIP'} · ${song.artist || 'YOUTH IGNITE 2026'}`;
    els.activeSongTitle.textContent = song.title;

    const slides = parseLyricsToSlides(song.lyrics);
    if (!slides.length) {
      if (els.lyricSectionJumps) els.lyricSectionJumps.hidden = true;
      if (els.lyricsUpnextBar) els.lyricsUpnextBar.hidden = true;
      els.lyricCuesGrid.innerHTML = `
        <div class="empty-lyrics-card">
          <p>No lyrics added yet for <strong>${escapeText(song.title)}</strong>.</p>
          <button type="button" class="btn-go" id="btn-empty-paste">Paste Lyrics Now</button>
        </div>
      `;
      const pasteBtn = document.getElementById('btn-empty-paste');
      if (pasteBtn) pasteBtn.addEventListener('click', () => openSongEditor(false));
      return;
    }

    // 1-Click Section Jump Pills (Verse 1, Chorus, Bridge, etc.)
    if (els.lyricSectionJumps) {
      const seen = new Map();
      slides.forEach((sl, idx) => {
        const base = (sl.section || '').replace(/\s*\(\d+\/\d+\)\s*$/, '').trim();
        if (base && !seen.has(base)) {
          seen.set(base, { idx, kind: sl.kind });
        }
      });
      if (seen.size >= 2) {
        els.lyricSectionJumps.innerHTML = Array.from(seen.entries())
          .map(
            ([label, info]) =>
              `<button type="button" class="sec-jump-pill" data-kind="${info.kind}" data-jump-idx="${info.idx}">${escapeText(label)}</button>`
          )
          .join('');
        els.lyricSectionJumps.hidden = false;
        els.lyricSectionJumps.querySelectorAll('[data-jump-idx]').forEach((btn) => {
          btn.addEventListener('click', () => {
            sendLyricSlideLive(song, Number(btn.dataset.jumpIdx));
          });
        });
      } else {
        els.lyricSectionJumps.hidden = true;
      }
    }

    // Up Next Lyric Preview Bar
    const isThisSongLive =
      state.mode === 'lyrics' &&
      state.lyrics &&
      !state.lyrics.cleared &&
      state.lyrics.songId === song.id;
    const nextIdx = isThisSongLive ? (state.lyrics.slideIndex || 0) + 1 : 0;
    if (els.lyricsUpnextBar && els.lyricsUpnextText) {
      if (nextIdx < slides.length) {
        const nextSl = slides[nextIdx];
        const secTag = nextSl.section ? `[${nextSl.section}] ` : '';
        els.lyricsUpnextText.textContent = `${secTag}${nextSl.text.replace(/\n+/g, ' / ')}`;
        els.lyricsUpnextBar.dataset.nextIdx = String(nextIdx);
        els.lyricsUpnextBar.hidden = false;
      } else {
        const nextSong = getAdjacentSong(1);
        if (nextSong && nextSong.id !== song.id) {
          const nextHasLyrics = parseLyricsToSlides(nextSong.lyrics).length > 0;
          els.lyricsUpnextText.textContent = nextHasLyrics
            ? `NEXT SONG → ${nextSong.title} (Click to start Slide #1)`
            : `NEXT SONG → ${nextSong.title} (Open song to add lyrics)`;
          els.lyricsUpnextBar.dataset.nextIdx = 'next-song';
        } else {
          els.lyricsUpnextText.textContent = 'END OF SONG · Click to clear text (C)';
          els.lyricsUpnextBar.dataset.nextIdx = 'clear';
        }
        els.lyricsUpnextBar.hidden = false;
      }
    }

    els.lyricCuesGrid.innerHTML = slides
      .map((sl, idx) => {
        const isLive =
          state.mode === 'lyrics' &&
          state.lyrics &&
          !state.lyrics.cleared &&
          state.lyrics.songId === song.id &&
          state.lyrics.slideIndex === idx;

        return `
          <button type="button" class="lyric-cue-card ${isLive ? 'is-live' : ''}" data-kind="${sl.kind}" data-lyric-idx="${idx}">
            <span class="lc-head">
              <span>${escapeText(sl.section || `Slide ${idx + 1}`)}</span>
              <span>#${idx + 1}</span>
            </span>
            <span class="lc-body">${escapeText(sl.text)}</span>
          </button>
        `;
      })
      .join('');

    els.lyricCuesGrid.querySelectorAll('.lyric-cue-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        sendLyricSlideLive(song, Number(btn.dataset.lyricIdx));
      });
    });
  }

  function updateEditorSplitPreview() {
    if (!els.edSplitPreview) return;
    const raw = els.edSongLyrics.value || '';
    const slides = parseLyricsToSlides(raw, lyricsPrefs.linesPerScreen);
    if (!slides.length) {
      els.edSplitPreview.textContent = 'Paste the full song lyrics above — slides will auto-generate here.';
      return;
    }
    const modeDesc =
      lyricsPrefs.linesPerScreen > 0
        ? `${lyricsPrefs.linesPerScreen} lines per screen`
        : 'auto stanza breaks';
    els.edSplitPreview.textContent = `✦ Ready: Will automatically convert into ${slides.length} slide${slides.length === 1 ? '' : 's'} (${modeDesc}).`;
  }

  function openSongEditor(asNew) {
    isEditingNewSong = Boolean(asNew);
    if (isEditingNewSong) {
      els.edSongTitle.value = '';
      els.edSongArtist.value = '';
      els.edSongDay.value = 'Custom';
      els.edSongLyrics.value = '';
      els.btnDeleteSong.style.display = 'none';
    } else {
      const song = getSelectedSong();
      if (!song) return;
      els.edSongTitle.value = song.title || '';
      els.edSongArtist.value = song.artist || '';
      els.edSongDay.value = song.day || 'Day 1';
      els.edSongLyrics.value = song.lyrics || '';
      els.btnDeleteSong.style.display = 'inline-flex';
    }
    els.songEditor.hidden = false;
    updateEditorSplitPreview();
    els.edSongLyrics.focus();
  }

  /* ========================================================================
     VIDEOS & IMAGES MEDIA LIBRARY + LIVE VIDEO TRANSPORT
     ======================================================================== */

  function formatMediaTime(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function showMediaStatus(msg, isError = false) {
    if (!els.mediaStatusBanner) return;
    if (!msg) {
      els.mediaStatusBanner.hidden = true;
      return;
    }
    els.mediaStatusBanner.textContent = msg;
    els.mediaStatusBanner.classList.toggle('is-error', isError);
    els.mediaStatusBanner.hidden = false;
  }

  let activeAudioKey = null;
  let activeAudioUrl = null;
  let boothAudioFadeTimer = null;
  let lastProgrammaticSeekMs = 0;

  function cancelBoothAudioFade() {
    if (boothAudioFadeTimer) {
      clearInterval(boothAudioFadeTimer);
      boothAudioFadeTimer = null;
    }
  }

  function broadcastMediaSync(forceSeek = false, explicitTime = null) {
    if (!els.boothAudio || !activeLoadedMedia || activeLoadedMedia.kind !== 'video') return;
    const t =
      typeof explicitTime === 'number' && Number.isFinite(explicitTime)
        ? Math.max(0, explicitTime)
        : els.boothAudio.currentTime || 0;
    const packet = {
      type: 'MEDIA_SYNC',
      payload: {
        id: activeLoadedMedia.id,
        currentTime: t,
        paused: els.boothAudio.paused,
        forceSeek,
      },
    };
    if (els.previewIframe && els.previewIframe.contentWindow) {
      els.previewIframe.contentWindow.postMessage(packet, targetOrigin);
    }
    if (!isFrozen) {
      if (channel) channel.postMessage(packet);
      if (stagePopup && !stagePopup.closed) {
        stagePopup.postMessage(packet, targetOrigin);
      }
    }
  }

  function seekBoothVideoTo(targetSec) {
    if (!els.boothAudio || !activeLoadedMedia || activeLoadedMedia.kind !== 'video') return;
    const dur = Number.isFinite(els.boothAudio.duration) && els.boothAudio.duration > 0
      ? els.boothAudio.duration
      : activeLoadedMedia.duration || 0;
    const clamped = Math.max(0, dur > 0 ? Math.min(dur, targetSec) : targetSec);
    lastProgrammaticSeekMs = Date.now();
    try {
      els.boothAudio.currentTime = clamped;
    } catch {}
    if (els.mpSeek) els.mpSeek.value = String(clamped);
    if (els.mpTimeCur) els.mpTimeCur.textContent = formatMediaTime(clamped);
    broadcastMediaSync(true, clamped);
  }

  function applyBoothAudioProps() {
    if (!els.boothAudio) return;
    els.boothAudio.loop = Boolean(state.media && state.media.loop);
    els.boothAudio.volume =
      state.media && typeof state.media.volume === 'number'
        ? Math.max(0, Math.min(1, state.media.volume))
        : 1;
    els.boothAudio.muted = Boolean(state.media && state.media.muted);
  }

  function loadBoothAudio(item, autoPlay = false) {
    if (!els.boothAudio) return;
    cancelBoothAudioFade();
    if (!item || item.kind !== 'video') {
      pauseBoothAudio();
      return;
    }
    const rev = item.uploadedAt || 0;
    const key = `${item.id}:${rev}`;
    if (activeAudioKey !== key) {
      if (activeAudioUrl && activeAudioUrl.startsWith('blob:')) {
        URL.revokeObjectURL(activeAudioUrl);
      }
      activeAudioUrl =
        typeof item.mediaUrl === 'string' && item.mediaUrl.startsWith('/api/media/blob/')
          ? item.mediaUrl
          : item.blob
          ? URL.createObjectURL(item.blob)
          : null;
      activeAudioKey = key;
      if (activeAudioUrl) {
        els.boothAudio.src = activeAudioUrl;
        els.boothAudio.load();
      }
    }
    applyBoothAudioProps();
    if (autoPlay) {
      els.boothAudio.play().catch(() => {});
      broadcastMediaSync(false);
    }
  }

  function pauseBoothAudio() {
    cancelBoothAudioFade();
    if (els.boothAudio && !els.boothAudio.paused) {
      els.boothAudio.pause();
    }
  }

  function unloadBoothAudio() {
    cancelBoothAudioFade();
    if (!els.boothAudio) return;
    els.boothAudio.pause();
    els.boothAudio.removeAttribute('src');
    els.boothAudio.load();
    if (activeAudioUrl && activeAudioUrl.startsWith('blob:')) {
      URL.revokeObjectURL(activeAudioUrl);
    }
    activeAudioUrl = null;
    activeAudioKey = null;
  }

  function startBoothAudioFadeOut(durationMs = 2000) {
    if (!els.boothAudio || !activeLoadedMedia || activeLoadedMedia.kind !== 'video') return;
    cancelBoothAudioFade();
    const startVol = els.boothAudio.muted ? 0 : els.boothAudio.volume;
    const steps = Math.max(10, Math.round(durationMs / 50));
    let step = 0;
    boothAudioFadeTimer = setInterval(() => {
      step++;
      const ratio = Math.max(0, 1 - step / steps);
      if (!els.boothAudio.muted) {
        els.boothAudio.volume = Math.max(0, Math.min(1, startVol * ratio));
      }
      if (step >= steps) {
        cancelBoothAudioFade();
        els.boothAudio.pause();
        applyBoothAudioProps();
        broadcastMediaSync(false);
        const endAction = (state.media && state.media.endAction) || 'hero';
        if (endAction === 'hero') setMode('hero', 'dual');
        else if (endAction === 'blackout') setMode('blackout');
      }
    }, 50);
  }

  function broadcastMediaPayload(id, item, revision, autoPlay = false, syncOverride = null) {
    const syncTime =
      syncOverride && typeof syncOverride.currentTime === 'number'
        ? syncOverride.currentTime
        : els.boothAudio && activeAudioKey === `${id}:${revision || 0}`
        ? els.boothAudio.currentTime || 0
        : 0;
    const syncPaused =
      syncOverride && typeof syncOverride.paused === 'boolean'
        ? syncOverride.paused
        : !autoPlay;

    // Zero-RAM-copy broadcast: strip raw blob when disk URL exists, and avoid cloning >20MB web blobs 3x
    let safeItem = item;
    if (item && item.mediaUrl && item.blob) {
      const { blob, ...rest } = item;
      safeItem = rest;
    } else if (item && item.blob && item.blob.size > 20 * 1024 * 1024) {
      safeItem = null; // Stage will load directly from IndexedDB by ID without duplicating RAM
    }

    const packet = {
      type: 'MEDIA_PAYLOAD',
      payload: { id, item: safeItem, revision, autoPlay, syncTime, syncPaused },
    };
    if (els.previewIframe && els.previewIframe.contentWindow) {
      els.previewIframe.contentWindow.postMessage(packet, targetOrigin);
    }
    if (!isFrozen) {
      if (channel) channel.postMessage(packet);
      if (stagePopup && !stagePopup.closed) {
        stagePopup.postMessage(packet, targetOrigin);
      }
    }
  }

  function sendMediaCommand(action, extra = {}) {
    const packet = { type: 'MEDIA_CMD', payload: { action, ...extra } };
    if (els.previewIframe && els.previewIframe.contentWindow) {
      els.previewIframe.contentWindow.postMessage(packet, targetOrigin);
    }
    if (!isFrozen) {
      if (channel) channel.postMessage(packet);
      if (stagePopup && !stagePopup.closed) {
        stagePopup.postMessage(packet, targetOrigin);
      }
    }
  }

  function getSavedLyricsBgList() {
    return Array.from(mediaSummaries.values())
      .filter((m) => isLyricsBgId(m.id))
      .sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0));
  }

  function updateLyricsBgUI() {
    const list = getSavedLyricsBgList();
    const hasBg = list.length > 0;
    const activeId = activeLyricsBgItem ? activeLyricsBgItem.id : (list[0] ? list[0].id : null);

    if (els.btnLyricsBgCustom) {
      els.btnLyricsBgCustom.disabled = !hasBg;
      els.btnLyricsBgCustom.title = hasBg
        ? `Switch to your custom Worship BG library (${list.length} saved)`
        : 'Upload one or more looping videos or images first';
    }
    if (els.lyricsBgStrip) {
      els.lyricsBgStrip.hidden = !hasBg;
    }
    if (hasBg) {
      const activeSummary = list.find((m) => m.id === activeId) || list[0];
      if (els.lyricsBgKind) {
        els.lyricsBgKind.textContent = `WORSHIP BG LIBRARY (${list.length} SAVED · AUTO-LOOP)`;
      }
      if (els.lyricsBgName && activeSummary) {
        const sizeLabel =
          activeSummary.size && window.YI_MEDIA ? ` (${window.YI_MEDIA.formatBytes(activeSummary.size)})` : '';
        els.lyricsBgName.textContent = `Active: ${activeSummary.fileName || activeSummary.name}${sizeLabel}`;
      }
      if (els.lyricsBgGallery) {
        els.lyricsBgGallery.innerHTML = list
          .map((m) => {
            const isSelected = lyricsMood === 'custom' && m.id === activeId;
            const isVid = m.kind === 'video';
            return `
              <div class="lbg-card ${isSelected ? 'is-active' : ''}" data-select-lbg="${escapeText(m.id)}" role="button" tabindex="0" title="Click to switch worship background to ${escapeText(m.fileName || m.name)}">
                <button type="button" class="lbg-card-del" data-del-lbg="${escapeText(m.id)}" title="Delete this worship background">&times;</button>
                <div class="lbg-card-preview">
                  ${m.thumbUrl ? `<img src="${m.thumbUrl}" alt="" />` : `<span>${isVid ? 'VIDEO' : 'IMAGE'}</span>`}
                  <span class="lbg-card-badge ${isVid ? 'lbg-card-badge--video' : ''}">${isVid ? 'LOOP' : 'IMG'}</span>
                </div>
                <span class="lbg-card-name">${escapeText(m.name || m.fileName)}</span>
              </div>
            `;
          })
          .join('');

        els.lyricsBgGallery.querySelectorAll('[data-select-lbg]').forEach((card) => {
          card.addEventListener('click', (e) => {
            if (e.target && e.target.closest('[data-del-lbg]')) return;
            selectLyricsBgById(card.dataset.selectLbg, true);
          });
          card.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              selectLyricsBgById(card.dataset.selectLbg, true);
            }
          });
        });

        els.lyricsBgGallery.querySelectorAll('[data-del-lbg]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            handleLyricsBgDelete(btn.dataset.delLbg);
          });
        });
      }
    } else if (lyricsMood === 'custom') {
      lyricsMood = 'dual';
      lyricsPrefs.mood = 'dual';
      lyricsPrefs.customBgId = null;
      saveLyricsPrefs();
    }
    els.lyricsMoodBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.lyricsMood === lyricsMood));
  }

  async function selectLyricsBgById(bgId, activateCustom = true) {
    if (!window.YI_MEDIA || !bgId) return;
    try {
      const item = await window.YI_MEDIA.getMediaItem(bgId);
      if (!item) return;
      activeLyricsBgItem = item;
      lyricsPrefs.customBgId = item.id;
      if (activateCustom) {
        lyricsMood = 'custom';
        lyricsPrefs.mood = 'custom';
      }
      saveLyricsPrefs();
      updateLyricsBgUI();

      const rev = item.uploadedAt || Date.now();
      broadcastMediaPayload(item.id, item, rev, true);

      if (state.lyrics) {
        state.lyrics.customBg = lyricsMood === 'custom';
        state.lyrics.customBgId = item.id;
        state.lyrics.customBgRev = rev;
        state.lyrics.bgDim = typeof lyricsPrefs.bgDim === 'number' ? lyricsPrefs.bgDim : 0.4;
      }

      if (activateCustom) {
        if (state.mode === 'lyrics') {
          state.accent = 'custom';
          publishState();
        } else {
          const song = getSelectedSong();
          if (song && parseLyricsToSlides(song.lyrics).length > 0) {
            sendLyricSlideLive(song, activeLyricSlideIdx);
          }
        }
      }
    } catch {
      // Ignore missing item
    }
  }

  async function loadLyricsBgItem() {
    if (!window.YI_MEDIA) return;
    const list = getSavedLyricsBgList();
    if (!list.length) {
      activeLyricsBgItem = null;
      updateLyricsBgUI();
      return;
    }
    const preferredId =
      lyricsPrefs.customBgId && list.some((m) => m.id === lyricsPrefs.customBgId)
        ? lyricsPrefs.customBgId
        : list[0].id;
    try {
      activeLyricsBgItem = await window.YI_MEDIA.getMediaItem(preferredId);
    } catch {
      activeLyricsBgItem = null;
    }
    updateLyricsBgUI();
    if (activeLyricsBgItem && lyricsMood === 'custom') {
      const rev = activeLyricsBgItem.uploadedAt || 0;
      broadcastMediaPayload(activeLyricsBgItem.id, activeLyricsBgItem, rev, true);
      if (state.lyrics) {
        state.lyrics.customBg = true;
        state.lyrics.customBgId = activeLyricsBgItem.id;
        state.lyrics.customBgRev = rev;
        state.lyrics.bgDim = typeof lyricsPrefs.bgDim === 'number' ? lyricsPrefs.bgDim : 0.4;
      }
      if (state.mode === 'lyrics') publishState();
    }
  }

  async function handleLyricsBgUpload(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length || !window.YI_MEDIA) return;
    if (els.btnUploadLyricsBg) {
      els.btnUploadLyricsBg.disabled = true;
      els.btnUploadLyricsBg.textContent = `Saving 1/${files.length}...`;
    }
    let lastSavedId = null;
    const errors = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (els.btnUploadLyricsBg) {
          els.btnUploadLyricsBg.textContent = `Saving ${i + 1}/${files.length}...`;
        }
        try {
          const newId = `lyrics_bg_${Date.now()}_${i}`;
          const saved = await window.YI_MEDIA.ingestMediaFile(file, {
            id: newId,
            name: file.name.replace(/\.[^.]+$/, '') || 'Worship Background',
            isSlot: false,
          });
          lastSavedId = saved.id;
        } catch (fileErr) {
          errors.push(`${file.name}: ${fileErr && fileErr.message ? fileErr.message : 'failed'}`);
        }
      }
      await refreshMediaLibrary();
      if (lastSavedId) {
        await selectLyricsBgById(lastSavedId, true);
      }
      if (errors.length) {
        alert(`Some background files were skipped:\n\n${errors.join('\n')}`);
      }
    } finally {
      if (els.btnUploadLyricsBg) {
        els.btnUploadLyricsBg.disabled = false;
        els.btnUploadLyricsBg.textContent = '+ Add Video / Image BG';
      }
      updateLyricsBgUI();
    }
  }

  async function handleLyricsBgDelete(targetId) {
    if (!window.YI_MEDIA || !targetId) return;
    const summary = mediaSummaries.get(targetId);
    const label = summary ? summary.fileName || summary.name : 'this background';
    if (!window.confirm(`Remove "${label}" from your Worship Background Library?`)) return;
    try {
      await window.YI_MEDIA.deleteMediaItem(targetId);
      const packet = { type: 'MEDIA_DELETED', payload: { id: targetId } };
      if (els.previewIframe && els.previewIframe.contentWindow) {
        els.previewIframe.contentWindow.postMessage(packet, targetOrigin);
      }
      if (channel) channel.postMessage(packet);
      if (stagePopup && !stagePopup.closed) stagePopup.postMessage(packet, targetOrigin);

      const wasActive = activeLyricsBgItem && activeLyricsBgItem.id === targetId;
      await refreshMediaLibrary();
      const remaining = getSavedLyricsBgList();

      if (wasActive) {
        if (remaining.length > 0) {
          await selectLyricsBgById(remaining[0].id, lyricsMood === 'custom');
        } else {
          activeLyricsBgItem = null;
          lyricsMood = 'dual';
          lyricsPrefs.mood = 'dual';
          lyricsPrefs.customBgId = null;
          saveLyricsPrefs();
          if (state.lyrics) {
            state.lyrics.customBg = false;
            state.lyrics.customBgId = null;
            state.lyrics.customBgRev = 0;
          }
          updateLyricsBgUI();
          if (state.mode === 'lyrics') {
            state.accent = 'dual';
            publishState();
          }
        }
      }
    } catch {
      alert('Could not remove custom worship background.');
    }
  }

  async function refreshMediaLibrary() {
    if (!window.YI_MEDIA) return;
    try {
      const list = await window.YI_MEDIA.getAllMediaSummaries();
      mediaSummaries = new Map(list.map((m) => [m.id, m]));
    } catch {
      mediaSummaries = new Map();
    }
    renderMediaGrids();
    updateLyricsBgUI();
    updateReadinessUI();
  }

  function renderMediaPlayerBar() {
    if (!activeLoadedMedia) {
      els.mediaPlayerBar.hidden = true;
      return;
    }
    const m = activeLoadedMedia;
    const isVideo = m.kind === 'video';
    els.mediaPlayerBar.hidden = false;
    els.mpKindLabel.textContent = isVideo ? 'VIDEO PLAYER · LIVE LED CONTROL' : 'IMAGE DISPLAY · FULLSCREEN';
    els.mpActiveName.textContent = m.name || m.fileName;
    els.mpVideoControls.hidden = !isVideo;
    els.btnVidPlay.style.display = isVideo ? 'inline-flex' : 'none';
    els.btnVidPause.style.display = isVideo ? 'inline-flex' : 'none';
    if (els.btnVidBack10) els.btnVidBack10.style.display = isVideo ? 'inline-flex' : 'none';
    if (els.btnVidFwd10) els.btnVidFwd10.style.display = isVideo ? 'inline-flex' : 'none';
    if (els.btnVidFadeout) els.btnVidFadeout.style.display = isVideo ? 'inline-flex' : 'none';
    els.btnVidRestart.style.display = isVideo ? 'inline-flex' : 'none';

    if (isVideo) {
      const dur = m.duration || 0;
      els.mpTimeDur.textContent = formatMediaTime(dur);
      els.mpSeek.max = String(dur > 0 ? dur : 100);
      els.mpVolume.value = String(state.media.volume ?? 1);
      els.chkVidLoop.checked = Boolean(state.media.loop);
      els.selVidEnd.value = state.media.endAction || 'hold';
      els.btnVidMute.textContent = state.media.muted ? '🔇 Muted' : '🔊 Sound On';
      els.btnVidMute.classList.toggle('is-active', Boolean(state.media.muted));
    }

    const fit = state.media.fit || 'contain';
    els.mediaFitBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.mediaFit === fit));
  }

  async function playMediaItemLive(mediaId, autoPlay = true) {
    if (!window.YI_MEDIA) return;
    const item = await window.YI_MEDIA.getMediaItem(mediaId);
    if (!item) return;

    activeLoadedMedia = item;
    const rev = item.uploadedAt || Date.now();
    state.media = {
      ...state.media,
      id: item.id,
      kind: item.kind,
      name: item.name || item.fileName,
      revision: rev,
    };

    if (item.kind === 'video') {
      loadBoothAudio(item, autoPlay);
    } else {
      pauseBoothAudio();
    }

    broadcastMediaPayload(item.id, item, rev, autoPlay, { currentTime: 0, paused: !autoPlay });
    renderMediaPlayerBar();
    setMode('media', 'dual');
    if (item.kind === 'video' && autoPlay) {
      setTimeout(() => broadcastMediaSync(true), 140);
    }
    renderMediaGrids();
    updateReadinessUI();
  }

  async function handleMediaUpload(fileList, slotId = null) {
    const files = Array.from(fileList || []);
    if (!files.length || !window.YI_MEDIA) return;

    try {
      const totalBytes = files.reduce((acc, f) => acc + (f.size || 0), 0);
      showMediaStatus(
        `Saving ${files.length} media file(s) (${window.YI_MEDIA.formatBytes(totalBytes)}) to offline storage... please wait`,
        false
      );
      let lastSaved = null;

      if (slotId) {
        const slot = (CFG.mediaSlots || []).find((s) => s.id === slotId);
        lastSaved = await window.YI_MEDIA.ingestMediaFile(files[0], {
          id: slotId,
          name: slot ? slot.title : files[0].name,
          subtitle: slot ? slot.subtitle : '',
          isSlot: true,
        });
      } else {
        for (const f of files) {
          lastSaved = await window.YI_MEDIA.ingestMediaFile(f, { isSlot: false });
        }
      }

      await refreshMediaLibrary();
      if (lastSaved) {
        await playMediaItemLive(lastSaved.id, lastSaved.kind === 'video');
        showMediaStatus(
          `Uploaded "${lastSaved.fileName}" (${window.YI_MEDIA.formatBytes(lastSaved.size)}) — saved offline & ready on LED wall!`,
          false
        );
      }
    } catch (err) {
      showMediaStatus(err && err.message ? err.message : 'Could not upload media file.', true);
    }
  }

  function broadcastMediaDeleted(id) {
    const packet = { type: 'MEDIA_DELETED', payload: { id } };
    if (channel) channel.postMessage(packet);
    if (els.previewIframe && els.previewIframe.contentWindow) {
      els.previewIframe.contentWindow.postMessage(packet, targetOrigin);
    }
    if (stagePopup && !stagePopup.closed) {
      stagePopup.postMessage(packet, targetOrigin);
    }
  }

  async function removeMediaById(id, skipConfirm = false) {
    if (!id || !window.YI_MEDIA) return;
    const sum = mediaSummaries.get(id);
    const label = sum ? (sum.fileName || sum.name) : 'this media file';
    if (!skipConfirm && !window.confirm(`Delete "${label}" permanently?`)) return;
    try {
      broadcastMediaDeleted(id);
      if (activeLoadedMedia && activeLoadedMedia.id === id) {
        unloadBoothAudio();
        activeLoadedMedia = null;
        renderMediaPlayerBar();
      }
      if (state.media && state.media.id === id) {
        state.media = { ...state.media, id: null, kind: null, name: '', revision: 0 };
        if (state.mode === 'media') {
          setMode('hero', 'dual');
        } else {
          publishState();
        }
        persistDesktopKv('stage_state', state, true);
      }
      await window.YI_MEDIA.deleteMediaItem(id);
      await refreshMediaLibrary();
      showMediaStatus(`Deleted "${label}".`, false);
    } catch (err) {
      showMediaStatus(err && err.message ? err.message : 'Could not delete media file.', true);
    }
  }

  function renderMediaGrids() {
    if (!els.mediaSlotsGrid || !els.mediaLibraryGrid) return;

    const slots = CFG.mediaSlots || [];
    const slotIds = new Set(slots.map((s) => s.id));

    els.mediaSlotsGrid.innerHTML = slots
      .map((slot) => {
        const item = mediaSummaries.get(slot.id);
        const isLive = state.mode === 'media' && state.media && state.media.id === slot.id;
        return `
          <div class="media-card ${item ? 'is-loaded' : ''} ${isLive ? 'is-live' : ''}" data-media-slot="${slot.id}">
            <div>
              <div class="media-thumb-box">
                ${
                  item && item.thumbUrl
                    ? `<img src="${item.thumbUrl}" alt="${escapeText(slot.title)}" />`
                    : `<span>Drop ${slot.expected === 'video' ? 'MP4 / Video' : 'Image'} here</span>`
                }
                <span class="media-kind-badge ${(item ? item.kind : slot.expected) === 'video' ? 'media-kind-badge--video' : ''}">
                  ${(item ? item.kind : slot.expected).toUpperCase()}
                </span>
                ${item && item.kind === 'video' && item.duration ? `<span class="media-dur-badge">${formatMediaTime(item.duration)}</span>` : ''}
              </div>
              <div class="ms-day" style="margin-top:8px;">${escapeText(slot.day)}</div>
              <div class="ms-session">${escapeText(slot.title)}</div>
              <div class="ms-speaker">${escapeText(slot.subtitle)}</div>
              ${item ? `<div class="ms-file" title="${escapeText(item.fileName)}">${escapeText(item.fileName)} (${window.YI_MEDIA.formatBytes(item.size)})</div>` : ''}
            </div>
            <div class="ms-actions">
              ${
                item
                  ? `<button type="button" class="btn-go" data-play-media="${slot.id}">${item.kind === 'video' ? '▶ Play Live' : 'Show Live'}</button>
                     <button type="button" class="btn-soft" data-upload-media-slot="${slot.id}">Replace</button>
                     <button type="button" class="btn-soft btn-delete" data-del-media="${slot.id}">🗑 Delete</button>`
                  : `<button type="button" class="btn-soft" data-upload-media-slot="${slot.id}">Upload ${slot.expected === 'video' ? 'Video' : 'Image'}</button>`
              }
            </div>
          </div>
        `;
      })
      .join('');

    const extras = Array.from(mediaSummaries.values())
      .filter((m) => !slotIds.has(m.id) && !isLyricsBgId(m.id))
      .sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0));

    if (els.btnDeleteAllExtraMedia) {
      els.btnDeleteAllExtraMedia.hidden = extras.length === 0;
    }

    if (!extras.length) {
      els.mediaLibraryGrid.innerHTML =
        '<div class="media-empty-note">No extra videos or images uploaded yet. Use <strong>+ Upload Video / Image</strong> above to add unlimited files.</div>';
    } else {
      els.mediaLibraryGrid.innerHTML = extras
        .map((item) => {
          const isLive = state.mode === 'media' && state.media && state.media.id === item.id;
          return `
            <div class="media-card is-loaded ${isLive ? 'is-live' : ''}">
              <div>
                <div class="media-thumb-box">
                  ${item.thumbUrl ? `<img src="${item.thumbUrl}" alt="${escapeText(item.name)}" />` : `<span>${item.kind.toUpperCase()}</span>`}
                  <span class="media-kind-badge ${item.kind === 'video' ? 'media-kind-badge--video' : ''}">${item.kind.toUpperCase()}</span>
                  ${item.kind === 'video' && item.duration ? `<span class="media-dur-badge">${formatMediaTime(item.duration)}</span>` : ''}
                </div>
                <div class="ms-session" style="margin-top:8px;">${escapeText(item.name)}</div>
                <div class="ms-file" title="${escapeText(item.fileName)}">${escapeText(item.fileName)} (${window.YI_MEDIA.formatBytes(item.size)})</div>
              </div>
              <div class="ms-actions">
                <button type="button" class="btn-go" data-play-media="${item.id}">${item.kind === 'video' ? '▶ Play Live' : 'Show Live'}</button>
                <button type="button" class="btn-soft btn-delete" data-del-media="${item.id}">🗑 Delete</button>
              </div>
            </div>
          `;
        })
        .join('');
    }

    document.querySelectorAll('[data-upload-media-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pendingMediaSlotId = btn.dataset.uploadMediaSlot;
        els.mediaFileInput.value = '';
        els.mediaFileInput.click();
      });
    });

    document.querySelectorAll('[data-play-media]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playMediaItemLive(btn.dataset.playMedia, true);
      });
    });

    document.querySelectorAll('[data-del-media]').forEach((btn) => {
      btn.addEventListener('click', () => {
        removeMediaById(btn.dataset.delMedia);
      });
    });

    els.mediaSlotsGrid.querySelectorAll('[data-media-slot]').forEach((card) => {
      const sid = card.dataset.mediaSlot;
      card.addEventListener('dragover', (e) => {
        e.preventDefault();
        card.classList.add('is-dragover');
      });
      card.addEventListener('dragleave', () => card.classList.remove('is-dragover'));
      card.addEventListener('drop', (e) => {
        e.preventDefault();
        card.classList.remove('is-dragover');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
          handleMediaUpload(e.dataTransfer.files, sid);
        }
      });
    });
  }

  /* ========================================================================
     QUICK SCRIPTURE, READINESS CHECKLIST & AUTOMATIC ROLLING BACKUPS (V1.3)
     ======================================================================== */

  function projectQuickVerse(ref, quote, saveRecent = true) {
    const cleanQuote = String(quote || '').trim();
    if (!cleanQuote) return;
    const cleanRef = String(ref || '').trim().toUpperCase();
    state.scriptureOverride = {
      badge: 'SCRIPTURE READING',
      ref: cleanRef,
      quote: cleanQuote,
    };
    if (saveRecent) {
      if (!Array.isArray(content.recentVerses)) content.recentVerses = [];
      content.recentVerses = content.recentVerses.filter((v) => v.ref !== cleanRef || v.quote !== cleanQuote);
      content.recentVerses.unshift({ ref: cleanRef || 'SCRIPTURE', quote: cleanQuote });
      content.recentVerses = content.recentVerses.slice(0, 10);
      saveEditableContent(true);
      renderQuickScriptureUI();
    }
    setMode('scripture', 'dual');
  }

  function renderQuickScriptureUI() {
    if (els.quickVersePresets) {
      els.quickVersePresets.innerHTML = QUICK_VERSES.map(
        (v, idx) =>
          `<button type="button" class="preset-btn" data-qverse-idx="${idx}">${escapeText(v.ref.replace(/\s*\(NIV\)/i, ''))}</button>`
      ).join('');
      els.quickVersePresets.querySelectorAll('[data-qverse-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const v = QUICK_VERSES[Number(btn.dataset.qverseIdx)];
          if (!v) return;
          if (els.qsRef) els.qsRef.value = v.ref;
          if (els.qsText) els.qsText.value = v.quote;
          projectQuickVerse(v.ref, v.quote, false);
        });
      });
    }

    if (els.recentVersesWrap && els.recentVersesList) {
      const rec = Array.isArray(content.recentVerses) ? content.recentVerses : [];
      els.recentVersesWrap.hidden = rec.length === 0;
      els.recentVersesList.innerHTML = rec
        .map(
          (v, idx) =>
            `<button type="button" class="rv-pill" data-rverse-idx="${idx}" title="${escapeText(v.quote)}">${escapeText(v.ref)}</button>`
        )
        .join('');
      els.recentVersesList.querySelectorAll('[data-rverse-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const v = rec[Number(btn.dataset.rverseIdx)];
          if (!v) return;
          if (els.qsRef) els.qsRef.value = v.ref;
          if (els.qsText) els.qsText.value = v.quote;
          projectQuickVerse(v.ref, v.quote, false);
        });
      });
    }
  }

  function updateReadinessUI() {
    const missingSongs = songs.filter((s) => parseLyricsToSlides(s.lyrics).length === 0);
    const loadedSongs = songs.length - missingSongs.length;

    const missingDecks = content.messageSlots.filter((sl) => !deckSummaries.has(sl.id));
    const loadedDecks = content.messageSlots.length - missingDecks.length;

    const campMediaSlots = CFG.mediaSlots || [];
    const missingMedia = campMediaSlots.filter((m) => !mediaSummaries.has(m.id));
    const loadedMedia = campMediaSlots.length - missingMedia.length;

    const totalNeeded = songs.length + content.messageSlots.length + campMediaSlots.length;
    const totalDone = loadedSongs + loadedDecks + loadedMedia;

    if (els.readinessPillText) {
      els.readinessPillText.textContent =
        totalDone === totalNeeded ? '✓ All Ready' : `✓ Ready ${totalDone}/${totalNeeded}`;
    }

    if (!els.readinessBody) return;
    els.readinessBody.innerHTML = `
      <div class="ready-card ${missingSongs.length ? 'is-warn' : ''}">
        <div class="ready-top">
          <strong>Worship Lyrics Songbook</strong>
          <span class="ready-badge">${loadedSongs} / ${songs.length} Ready</span>
        </div>
        ${
          missingSongs.length
            ? `<div class="ready-missing">${missingSongs
                .slice(0, 8)
                .map(
                  (s) =>
                    `<button type="button" class="ready-jump-btn" data-jump-song="${escapeText(s.id)}">Add lyrics: ${escapeText(s.title)}</button>`
                )
                .join('')}</div>`
            : '<div style="font-size:12px;color:#8ee8ff;">All worship songs have lyrics ready!</div>'
        }
      </div>
      <div class="ready-card ${missingDecks.length ? 'is-warn' : ''}">
        <div class="ready-top">
          <strong>Speaker Message Slides (PDF / PPTX)</strong>
          <span class="ready-badge">${loadedDecks} / ${content.messageSlots.length} Loaded</span>
        </div>
        ${
          missingDecks.length
            ? `<div class="ready-missing">${missingDecks
                .map(
                  (sl) =>
                    `<button type="button" class="ready-jump-btn" data-jump-panel="panel-messages">Missing: ${escapeText(sl.session)}</button>`
                )
                .join('')}</div>`
            : '<div style="font-size:12px;color:#8ee8ff;">All speaker presentation slots are loaded!</div>'
        }
      </div>
      <div class="ready-card ${missingMedia.length ? 'is-warn' : ''}">
        <div class="ready-top">
          <strong>Official Camp Videos &amp; Graphics</strong>
          <span class="ready-badge">${loadedMedia} / ${campMediaSlots.length} Loaded</span>
        </div>
        ${
          missingMedia.length
            ? `<div class="ready-missing">${missingMedia
                .map(
                  (m) =>
                    `<button type="button" class="ready-jump-btn" data-jump-panel="panel-media">Missing: ${escapeText(m.title)}</button>`
                )
                .join('')}</div>`
            : '<div style="font-size:12px;color:#8ee8ff;">All camp video &amp; graphic slots are loaded!</div>'
        }
      </div>
      <div class="ready-card">
        <div class="ready-top">
          <strong>Offline Disk Save Engine</strong>
          <span class="ready-badge">${desktopInfo.desktop ? 'DISK SAVE ACTIVE' : 'WEB BROWSER MODE'}</span>
        </div>
        <div style="font-size:12px;color:#cbd6e6;word-break:break-all;">
          ${
            desktopInfo.desktop
              ? `Saving permanently to: <code>${escapeText(desktopInfo.dataDir)}</code>`
              : 'Running in browser mode. Use the Windows .EXE for portable disk saving and rolling backups.'
          }
        </div>
      </div>
    `;

    els.readinessBody.querySelectorAll('[data-jump-song]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (els.modalReadiness) els.modalReadiness.hidden = true;
        selectedSongId = btn.dataset.jumpSong;
        switchToTab('panel-lyrics');
        renderSongList();
        renderLyricCues();
        if (!isLiveLocked) openSongEditor(false);
      });
    });

    els.readinessBody.querySelectorAll('[data-jump-panel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (els.modalReadiness) els.modalReadiness.hidden = true;
        switchToTab(btn.dataset.jumpPanel);
      });
    });
  }

  async function renderBackupsList() {
    if (!els.backupsList) return;
    if (!window.YI_DESKTOP || !desktopInfo.desktop) {
      els.backupsList.innerHTML =
        '<div class="media-empty-note" style="padding:10px;">Automatic rolling backups activate automatically when running the offline Windows .EXE. On web, use Export Backup / Import Backup above.</div>';
      return;
    }
    const list = await window.YI_DESKTOP.listBackups();
    if (!list.length) {
      els.backupsList.innerHTML =
        '<div class="media-empty-note" style="padding:10px;">No automatic backups yet. Snapshots are created automatically whenever you edit songs or texts.</div>';
      return;
    }
    els.backupsList.innerHTML = list
      .map(
        (b) => `
          <div class="backup-row">
            <div class="backup-meta">
              <strong>${escapeText(b.label)}</strong>
              <span>Saved ${escapeText(b.time)} · ${Math.max(1, Math.round((b.size || 0) / 1024))} KB</span>
            </div>
            <button type="button" class="btn-soft btn-sm" data-restore-backup="${escapeText(b.id)}">Restore</button>
          </div>`
      )
      .join('');

    els.backupsList.querySelectorAll('[data-restore-backup]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.restoreBackup;
        if (!window.confirm('Restore this earlier snapshot? Your current version will also be backed up first.')) return;
        const res = await window.YI_DESKTOP.restoreBackup(id);
        if (res && res.ok) {
          if (res.key === 'songbook') {
            const diskSongs = await window.YI_DESKTOP.kvGet('songbook');
            if (Array.isArray(diskSongs) && diskSongs.length) {
              songs = diskSongs;
              selectedSongId = songs[0].id;
              try { localStorage.setItem(SONGBOOK_KEY, JSON.stringify(songs)); } catch {}
              renderSongList();
              renderLyricCues();
            }
          } else if (res.key === 'content') {
            const diskContent = await window.YI_DESKTOP.kvGet('content');
            if (diskContent && typeof diskContent === 'object') {
              const def = createDefaultContent();
              content = {
                branding: migrateLegacyBranding({ ...def.branding, ...(diskContent.branding || {}) }),
                slates: Array.isArray(diskContent.slates) && diskContent.slates.length ? diskContent.slates : def.slates,
                questions: Array.isArray(diskContent.questions) && diskContent.questions.length ? diskContent.questions : def.questions,
                messageSlots: Array.isArray(diskContent.messageSlots) && diskContent.messageSlots.length ? diskContent.messageSlots : def.messageSlots,
                quickNotices: Array.isArray(diskContent.quickNotices) ? diskContent.quickNotices : def.quickNotices,
                recentVerses: Array.isArray(diskContent.recentVerses) ? diskContent.recentVerses : [],
              };
              try { localStorage.setItem(CONTENT_KEY, JSON.stringify(content)); } catch {}
              syncBrandInputsFromContent();
              renderSlates();
              renderQuestions();
              renderQuickNotices();
              renderMessageSlots();
              renderQuickScriptureUI();
              publishState();
            }
          }
          updateReadinessUI();
          renderBackupsList();
        }
      });
    });
  }

  /* ========================================================================
     SYNC CONSOLE UI HIGHLIGHTS
     ======================================================================== */

  function syncConsoleUI() {
    const isBlackout = state.mode === 'blackout';
    els.btnBlackout.classList.toggle('is-on', isBlackout);
    els.btnBlackout.setAttribute('aria-pressed', String(isBlackout));

    els.btnToggleQr.classList.toggle('is-on', Boolean(state.showQR));
    els.btnToggleQr.setAttribute('aria-pressed', String(Boolean(state.showQR)));

    const ar = state.aspectRatio === '4:3' ? '4:3' : '16:9';
    if (els.previewFrame) {
      els.previewFrame.dataset.aspect = ar;
    }
    els.aspectBtns.forEach((b) => {
      b.classList.toggle('is-active', b.dataset.aspectBtn === ar);
    });

    els.onAirBadge.classList.toggle('is-blackout', isBlackout);
    els.onAirText.textContent = isFrozen
      ? `❄ FROZEN (${ar})`
      : isBlackout
      ? 'BLACKOUT ACTIVE'
      : `LIVE ON LED (${ar})`;

    const modeLabels = {
      hero: 'UNSTOPPABLE HERO',
      countdown: 'COUNTDOWN TIMER',
      slate: `SLATE: ${(state.slate && state.slate.title) || ''}`,
      question: `CONVERSATIONS Q${(state.questionIndex || 0) + 1}`,
      scripture: 'MATTHEW 28:19–20',
      schedule: 'LIVE SCHEDULE RADAR',
      ambient: state.accent === 'soaking' ? 'SOAKING MOTION' : 'WORSHIP MOTION',
      deck: `SLIDES: ${(state.deck && state.deck.label) || 'PRESENTATION'} (#${(state.deck ? state.deck.slideIndex : 0) + 1})`,
      lyrics:
        state.lyrics && state.lyrics.cleared
          ? 'LYRICS CLEARED (MOTION)'
          : `LYRICS: ${(state.lyrics && state.lyrics.songTitle) || 'WORSHIP'}`,
      media: `${state.media && state.media.kind === 'video' ? 'VIDEO' : 'IMAGE'}: ${(state.media && state.media.name) || 'MEDIA'}`,
      blackout: 'SCREEN BLACKOUT',
    };
    els.modeReadout.textContent = modeLabels[state.mode] || state.mode.toUpperCase();

    els.cdStartPause.textContent = state.countdown.running ? 'Pause Timer' : 'Start & Go Live';

    els.noticeStatus.textContent = state.noticeVisible ? 'ON AIR' : 'HIDDEN';
    els.noticeStatus.classList.toggle('is-live', Boolean(state.noticeVisible));

    // Highlight active slate / question / backdrop
    els.slatesGrid.querySelectorAll('.slate-btn').forEach((btn) => {
      const active = state.mode === 'slate' && state.slate && state.slate.id === btn.dataset.slateId;
      btn.classList.toggle('is-live', active);
    });

    els.questionsGrid.querySelectorAll('.q-cue-btn').forEach((btn) => {
      const active = state.mode === 'question' && state.questionIndex === Number(btn.dataset.qIdx);
      btn.classList.toggle('is-live', active);
    });

    els.backdropBtns.forEach((btn) => {
      const k = btn.dataset.backdrop;
      const active =
        (k === 'hero' && state.mode === 'hero') ||
        (k === 'schedule' && state.mode === 'schedule') ||
        (k === 'scripture' && state.mode === 'scripture') ||
        (k === 'worship-ambient' && state.mode === 'ambient' && state.accent !== 'soaking') ||
        (k === 'soaking-ambient' && state.mode === 'ambient' && state.accent === 'soaking');
      btn.classList.toggle('is-live', active);
    });

    if (els.msgSlotsGrid) {
      els.msgSlotsGrid.querySelectorAll('[data-slot-card]').forEach((card) => {
        const active = state.mode === 'deck' && state.deck && state.deck.slotId === card.dataset.slotCard;
        card.classList.toggle('is-live', active);
      });
    }
  }

  /* ========================================================================
     EVENT BINDINGS
     ======================================================================== */

  function bindEvents() {
    // Launch clean external LED Wall window (auto borderless fullscreen in offline desktop app)
    els.btnLaunch.addEventListener('click', async () => {
      if (window.YI_DESKTOP && (desktopInfo.desktop || (await window.YI_DESKTOP.isDesktopMode()))) {
        const launched = await window.YI_DESKTOP.launchStage();
        if (launched) {
          setTimeout(() => publishState(), 400);
          setTimeout(() => publishState(), 1200);
          return;
        }
      }
      if (stagePopup && !stagePopup.closed) {
        stagePopup.focus();
      } else {
        stagePopup = window.open(
          'stage.html',
          'YouthIgnite2026LEDWall',
          'width=1280,height=720,menubar=no,toolbar=no,location=no,status=no'
        );
      }
      setTimeout(() => publishState(), 400);
    });

    // Close external LED Wall screen immediately (Desktop .exe Win32 close + Web popup & BroadcastChannel close)
    if (els.btnCloseStage) {
      els.btnCloseStage.addEventListener('click', async () => {
        try {
          if (syncChannel) syncChannel.postMessage({ type: 'CLOSE_STAGE' });
        } catch {}
        try {
          localStorage.setItem('yi2026_close_stage_ts', String(Date.now()));
        } catch {}
        try {
          if (stagePopup && !stagePopup.closed) {
            stagePopup.postMessage({ type: 'CLOSE_STAGE' }, targetOrigin);
            stagePopup.close();
          }
          stagePopup = null;
        } catch {}
        if (window.YI_DESKTOP && (desktopInfo.desktop || (await window.YI_DESKTOP.isDesktopMode()))) {
          await window.YI_DESKTOP.closeStage();
        }
        lastExternalStagePing = 0;
        publishState();
      });
    }

    // Ensure preview iframe receives fresh state once loaded
    els.previewIframe.addEventListener('load', () => {
      publishState();
    });

    // Respond immediately when stage popup or preview iframe reports ready (guarantees offline sync & smart audio routing)
    const handleStageFeedback = (data) => {
      if (!data) return;
      if (data.type === 'STAGE_READY') {
        if (data.isPreview === false) {
          lastExternalStagePing = Date.now();
        }
        if (activeLoadedDeck && state.deck && state.deck.slotId === activeLoadedDeck.slotId) {
          broadcastDeckPayload(state.deck.slotId, activeLoadedDeck, state.deck.revision);
        }
        if (activeLoadedMedia && state.media && state.media.id === activeLoadedMedia.id) {
          const isPlayingNow =
            activeLoadedMedia.kind === 'video' && els.boothAudio && !els.boothAudio.paused;
          const curTime =
            activeLoadedMedia.kind === 'video' && els.boothAudio ? els.boothAudio.currentTime || 0 : 0;
          broadcastMediaPayload(state.media.id, activeLoadedMedia, state.media.revision, isPlayingNow, {
            currentTime: curTime,
            paused: !isPlayingNow,
          });
        }
        if (activeLyricsBgItem) {
          broadcastMediaPayload(activeLyricsBgItem.id, activeLyricsBgItem, activeLyricsBgItem.uploadedAt || 0, true);
        }
        publishState();
      } else if (data.type === 'STAGE_HEARTBEAT' && data.isPreview === false) {
        const wasOpen = hasLiveExternalStage();
        lastExternalStagePing = Date.now();
        if (!wasOpen) publishState();
      } else if (data.type === 'STAGE_CLOSED' && data.isPreview === false) {
        lastExternalStagePing = 0;
        publishState();
      } else if (data.type === 'MEDIA_ENDED_ACTION') {
        if (data.action === 'hero') setMode('hero', 'dual');
        else if (data.action === 'blackout') setMode('blackout');
      } else if (data.type === 'REMOTE_KEY' && data.key) {
        const rk = String(data.key);
        if (rk === 'b' || rk === 'B' || rk === '.') {
          els.btnBlackout.click();
        } else if (state.mode === 'deck' && activeLoadedDeck) {
          if (rk === 'ArrowRight' || rk === 'PageDown') goToSlide((state.deck.slideIndex || 0) + 1, true);
          else if (rk === 'ArrowLeft' || rk === 'PageUp') goToSlide((state.deck.slideIndex || 0) - 1, true);
        } else if (state.mode === 'lyrics') {
          const song = getSelectedSong();
          if (song && (rk === 'ArrowRight' || rk === 'PageDown')) sendLyricSlideLive(song, activeLyricSlideIdx + 1);
          else if (song && (rk === 'ArrowLeft' || rk === 'PageUp')) sendLyricSlideLive(song, activeLyricSlideIdx - 1);
        } else if (state.mode === 'question') {
          const len = content.questions.length;
          if (len && (rk === 'ArrowRight' || rk === 'PageDown')) sendQuestionLive((state.questionIndex + 1) % len);
          else if (len && (rk === 'ArrowLeft' || rk === 'PageUp')) sendQuestionLive((state.questionIndex - 1 + len) % len);
        }
      }
    };

    window.addEventListener('message', (e) => {
      if (!isTrustedOrigin(e.origin)) return;
      handleStageFeedback(e.data);
    });
    if (channel) {
      channel.addEventListener('message', (e) => handleStageFeedback(e.data));
    }

    // Videos & Images Upload + Player Controls
    els.btnUploadAnyMedia.addEventListener('click', () => {
      pendingMediaSlotId = null;
      els.mediaFileInput.value = '';
      els.mediaFileInput.click();
    });

    els.mediaDropzone.addEventListener('click', () => {
      pendingMediaSlotId = null;
      els.mediaFileInput.value = '';
      els.mediaFileInput.click();
    });

    els.mediaDropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      els.mediaDropzone.classList.add('is-dragover');
    });
    els.mediaDropzone.addEventListener('dragleave', () => {
      els.mediaDropzone.classList.remove('is-dragover');
    });
    els.mediaDropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      els.mediaDropzone.classList.remove('is-dragover');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        handleMediaUpload(e.dataTransfer.files, null);
      }
    });

    els.mediaFileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length) {
        handleMediaUpload(e.target.files, pendingMediaSlotId);
      }
    });

    // Master Booth Audio Player Events (Drives seek bar + lip-syncs Preview & External LED Wall)
    if (els.boothAudio) {
      const updateSeekFromBoothAudio = () => {
        const dur = Number.isFinite(els.boothAudio.duration) ? els.boothAudio.duration : 0;
        const cur = els.boothAudio.currentTime || 0;
        if (!isSeekingMedia && els.mpSeek && dur > 0) {
          els.mpSeek.max = String(dur);
          els.mpSeek.value = String(cur);
          els.mpTimeCur.textContent = formatMediaTime(cur);
          els.mpTimeDur.textContent = formatMediaTime(dur);
        }
      };
      els.boothAudio.addEventListener('timeupdate', updateSeekFromBoothAudio);
      els.boothAudio.addEventListener('loadedmetadata', updateSeekFromBoothAudio);
      els.boothAudio.addEventListener('play', () => broadcastMediaSync(false));
      els.boothAudio.addEventListener('pause', () => broadcastMediaSync(false));
      els.boothAudio.addEventListener('seeked', () => {
        // Avoid double-seek echo right after seekBoothVideoTo() already synced the exact target time
        if (Date.now() - lastProgrammaticSeekMs > 500) {
          broadcastMediaSync(true);
        }
      });
      els.boothAudio.addEventListener('ended', () => {
        broadcastMediaSync(false);
        if (state.media && !state.media.loop) {
          if (state.media.endAction === 'hero') setMode('hero', 'dual');
          else if (state.media.endAction === 'blackout') setMode('blackout');
        }
      });
      setInterval(() => {
        if (
          !isSeekingMedia &&
          state.mode === 'media' &&
          activeLoadedMedia &&
          activeLoadedMedia.kind === 'video' &&
          !els.boothAudio.paused
        ) {
          broadcastMediaSync(false);
        }
      }, 1000);
    }

    els.btnVidPlay.addEventListener('click', () => {
      if (!activeLoadedMedia) return;
      setMode('media', 'dual');
      if (activeLoadedMedia.kind === 'video') {
        loadBoothAudio(activeLoadedMedia, true);
        broadcastMediaSync(false);
      }
    });
    els.btnVidPause.addEventListener('click', () => {
      pauseBoothAudio();
      broadcastMediaSync(false);
    });
    if (els.btnVidBack10) {
      els.btnVidBack10.addEventListener('click', () => {
        if (!els.boothAudio || !activeLoadedMedia || activeLoadedMedia.kind !== 'video') return;
        seekBoothVideoTo((els.boothAudio.currentTime || 0) - 10);
      });
    }
    if (els.btnVidFwd10) {
      els.btnVidFwd10.addEventListener('click', () => {
        if (!els.boothAudio || !activeLoadedMedia || activeLoadedMedia.kind !== 'video') return;
        seekBoothVideoTo((els.boothAudio.currentTime || 0) + 10);
      });
    }
    if (els.btnVidFadeout) {
      els.btnVidFadeout.addEventListener('click', () => {
        if (!activeLoadedMedia || activeLoadedMedia.kind !== 'video') return;
        startBoothAudioFadeOut(2000);
        showMediaStatus('Fading video audio out smoothly (2s)...', false);
      });
    }
    els.btnVidRestart.addEventListener('click', () => {
      if (!activeLoadedMedia) return;
      setMode('media', 'dual');
      if (activeLoadedMedia.kind === 'video' && els.boothAudio) {
        loadBoothAudio(activeLoadedMedia, false);
        seekBoothVideoTo(0);
        els.boothAudio.play().catch(() => {});
        broadcastMediaSync(true, 0);
      }
    });
    els.btnMediaGoLive.addEventListener('click', () => {
      if (!activeLoadedMedia) return;
      playMediaItemLive(activeLoadedMedia.id, activeLoadedMedia.kind === 'video');
    });
    if (els.btnMediaDelete) {
      els.btnMediaDelete.addEventListener('click', () => {
        if (!activeLoadedMedia) return;
        removeMediaById(activeLoadedMedia.id);
      });
    }
    if (els.btnDeleteAllExtraMedia) {
      els.btnDeleteAllExtraMedia.addEventListener('click', async () => {
        const slotIds = new Set((CFG.mediaSlots || []).map((s) => s.id));
        const extras = Array.from(mediaSummaries.values()).filter((m) => !slotIds.has(m.id));
        if (!extras.length) return;
        if (!window.confirm(`Delete all ${extras.length} uploaded extra video/image file(s) permanently?`)) return;
        for (const item of extras) {
          await removeMediaById(item.id, true);
        }
        showMediaStatus(`Deleted ${extras.length} uploaded media file(s).`, false);
      });
    }

    els.mpSeek.addEventListener('pointerdown', () => { isSeekingMedia = true; });
    els.mpSeek.addEventListener('pointerup', () => { isSeekingMedia = false; });
    els.mpSeek.addEventListener('pointercancel', () => { isSeekingMedia = false; });
    els.mpSeek.addEventListener('input', () => {
      els.mpTimeCur.textContent = formatMediaTime(Number(els.mpSeek.value));
    });
    els.mpSeek.addEventListener('change', () => {
      isSeekingMedia = false;
      const t = Number(els.mpSeek.value);
      if (Number.isFinite(t)) {
        seekBoothVideoTo(t);
      }
    });

    els.mpVolume.addEventListener('input', () => {
      state.media.volume = Number(els.mpVolume.value);
      if (state.media.volume > 0) state.media.muted = false;
      applyBoothAudioProps();
      renderMediaPlayerBar();
      publishState();
    });

    els.btnVidMute.addEventListener('click', () => {
      state.media.muted = !state.media.muted;
      applyBoothAudioProps();
      renderMediaPlayerBar();
      publishState();
    });

    els.chkVidLoop.addEventListener('change', () => {
      state.media.loop = Boolean(els.chkVidLoop.checked);
      applyBoothAudioProps();
      publishState();
    });

    els.selVidEnd.addEventListener('change', () => {
      state.media.endAction = els.selVidEnd.value;
      publishState();
    });

    els.mediaFitBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.media.fit = btn.dataset.mediaFit;
        renderMediaPlayerBar();
        publishState();
      });
    });

    // Message Slides File Input & Presenter Controls
    els.deckFileInput.addEventListener('change', (e) => {
      if (pendingUploadSlotId && e.target.files && e.target.files.length) {
        handleSlotFiles(pendingUploadSlotId, e.target.files);
      }
    });

    els.btnSlidePrev.addEventListener('click', () => {
      goToSlide((state.deck.slideIndex || 0) - 1, true);
    });

    els.btnSlideNext.addEventListener('click', () => {
      goToSlide((state.deck.slideIndex || 0) + 1, true);
    });

    els.btnSlideLive.addEventListener('click', () => {
      if (activeLoadedDeck) {
        broadcastDeckPayload(state.deck.slotId, activeLoadedDeck, state.deck.revision);
        setMode('deck', 'dual');
      }
    });

    if (els.btnSlideDelete) {
      els.btnSlideDelete.addEventListener('click', () => {
        if (activeLoadedDeck) {
          removeDeckById(activeLoadedDeck.slotId);
        }
      });
    }

    if (els.btnDeleteAllDecks) {
      els.btnDeleteAllDecks.addEventListener('click', async () => {
        const ids = Array.from(deckSummaries.keys());
        if (!ids.length) return;
        if (!window.confirm(`Delete all ${ids.length} uploaded presentation file(s) permanently?`)) return;
        for (const sid of ids) {
          await removeDeckById(sid, true);
        }
        showMsgStatus(`Deleted ${ids.length} presentation deck(s).`, false);
      });
    }

    els.slideJumpInput.addEventListener('change', () => {
      const page = Number(els.slideJumpInput.value);
      if (Number.isFinite(page) && page >= 1) {
        goToSlide(page - 1, true);
      }
    });

    // Worship Lyrics Controls & Editor
    if (els.songSearch) {
      els.songSearch.addEventListener('input', () => {
        songSearchQuery = els.songSearch.value || '';
        renderSongList();
      });
    }

    if (els.btnStripChords) {
      els.btnStripChords.addEventListener('click', () => {
        const { cleaned, removed } = cleanChordsFromLyrics(els.edSongLyrics.value);
        els.edSongLyrics.value = cleaned;
        updateEditorSplitPreview();
        if (els.edSplitPreview) {
          const slides = parseLyricsToSlides(cleaned, lyricsPrefs.linesPerScreen);
          els.edSplitPreview.textContent =
            removed > 0
              ? `✨ Cleaned ${removed} chord/noise line${removed === 1 ? '' : 's'} — Ready: ${slides.length} slide${slides.length === 1 ? '' : 's'}!`
              : `✨ Lyrics already clean — Ready: ${slides.length} slide${slides.length === 1 ? '' : 's'}!`;
        }
      });
    }

    if (els.lyricsUpnextBar) {
      els.lyricsUpnextBar.addEventListener('click', () => {
        const song = getSelectedSong();
        if (!song) return;
        const val = els.lyricsUpnextBar.dataset.nextIdx;
        if (val === 'next-song') {
          jumpRelativeSong(1, true);
        } else if (val === 'clear') {
          clearLyricsTextOnly();
        } else {
          sendLyricSlideLive(song, Number(val));
        }
      });
    }

    els.songFilters.forEach((chip) => {
      chip.addEventListener('click', () => {
        songFilter = chip.dataset.songFilter;
        els.songFilters.forEach((c) => c.classList.toggle('is-active', c === chip));
        renderSongList();
      });
    });

    els.btnNewSong.addEventListener('click', () => {
      openSongEditor(true);
      updateSaveStatusUI();
    });
    els.btnEditSong.addEventListener('click', () => {
      openSongEditor(false);
      updateSaveStatusUI();
    });
    els.edSongLyrics.addEventListener('input', () => {
      updateEditorSplitPreview();
      updateSaveStatusUI();
    });
    [els.edSongTitle, els.edSongArtist, els.edSongDay].forEach((field) => {
      if (!field) return;
      field.addEventListener('input', updateSaveStatusUI);
      field.addEventListener('change', updateSaveStatusUI);
    });
    els.btnCancelSong.addEventListener('click', () => {
      els.songEditor.hidden = true;
      updateSaveStatusUI();
    });

    els.btnSaveSong.addEventListener('click', async () => {
      const title = els.edSongTitle.value.trim();
      if (!title) {
        els.edSongTitle.focus();
        return;
      }
      const artist = els.edSongArtist.value.trim();
      const day = els.edSongDay.value;
      const lyrics = els.edSongLyrics.value;

      if (isEditingNewSong) {
        const newSong = {
          id: 'song-custom-' + Date.now(),
          day,
          title,
          artist,
          lyrics,
        };
        songs.unshift(newSong);
        selectedSongId = newSong.id;
      } else {
        const cur = getSelectedSong();
        if (cur) {
          cur.title = title;
          cur.artist = artist;
          cur.day = day;
          cur.lyrics = lyrics;
        }
      }
      isEditingNewSong = false;
      els.songEditor.hidden = true;
      renderSongList();
      renderLyricCues();
      updateReadinessUI();
      await saveSongbook();
      updateSaveStatusUI();
      setTimeout(renderBackupsList, 400);
      // Immediately send the first auto-split slide live if the song has lyrics
      const saved = getSelectedSong();
      if (saved && parseLyricsToSlides(saved.lyrics).length > 0) {
        sendLyricSlideLive(saved, 0);
      }
    });

    const deleteCurrentSong = () => {
      const cur = getSelectedSong();
      if (!cur) return;
      if (!window.confirm(`Delete song "${cur.title}" permanently?`)) return;
      songs = songs.filter((s) => s.id !== cur.id);
      selectedSongId = songs[0] ? songs[0].id : null;
      saveSongbook();
      els.songEditor.hidden = true;
      renderSongList();
      renderLyricCues();
      updateReadinessUI();
      setTimeout(renderBackupsList, 400);
      const saved = getSelectedSong();
      if (saved && parseLyricsToSlides(saved.lyrics).length > 0 && state.mode === 'lyrics') {
        sendLyricSlideLive(saved, 0);
      }
    };

    els.btnDeleteSong.addEventListener('click', deleteCurrentSong);
    if (els.btnDeleteSongQuick) {
      els.btnDeleteSongQuick.addEventListener('click', deleteCurrentSong);
    }

    if (els.btnSongPrev) {
      els.btnSongPrev.addEventListener('click', () => jumpRelativeSong(-1, true));
    }

    els.btnLyricsPrev.addEventListener('click', () => {
      const song = getSelectedSong();
      if (song) sendLyricSlideLive(song, activeLyricSlideIdx - 1);
    });

    els.btnLyricsNext.addEventListener('click', () => {
      const song = getSelectedSong();
      if (song) sendLyricSlideLive(song, activeLyricSlideIdx + 1);
    });

    if (els.btnSongNext) {
      els.btnSongNext.addEventListener('click', () => jumpRelativeSong(1, true));
    }

    els.btnLyricsClear.addEventListener('click', clearLyricsTextOnly);

    els.lyricsPosBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        lyricsPrefs.position = btn.dataset.lyricsPos;
        saveLyricsPrefs();
        els.lyricsPosBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
        if (state.lyrics) {
          state.lyrics.position = lyricsPrefs.position;
        }
        // If not currently showing lyrics, immediately preview the selected song at the chosen position
        if (state.mode !== 'lyrics') {
          const song = getSelectedSong();
          if (song && parseLyricsToSlides(song.lyrics).length > 0) {
            sendLyricSlideLive(song, activeLyricSlideIdx);
            return;
          }
        }
        publishState();
      });
    });

    els.lyricsLinesBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        lyricsPrefs.linesPerScreen = Number(btn.dataset.lyricsLines);
        saveLyricsPrefs();
        els.lyricsLinesBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
        renderSongList();
        renderLyricCues();
        updateEditorSplitPreview();
        const song = getSelectedSong();
        if (song && parseLyricsToSlides(song.lyrics).length > 0) {
          const nextTotal = parseLyricsToSlides(song.lyrics).length;
          sendLyricSlideLive(song, Math.min(activeLyricSlideIdx, Math.max(0, nextTotal - 1)));
        }
      });
    });

    els.lyricsMoodBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMood = btn.dataset.lyricsMood;
        if (nextMood === 'custom' && !activeLyricsBgItem) {
          const list = getSavedLyricsBgList();
          if (list.length) {
            selectLyricsBgById(list[0].id, true);
          } else if (els.lyricsBgInput) {
            els.lyricsBgInput.click();
          }
          return;
        }
        lyricsMood = nextMood;
        lyricsPrefs.mood = lyricsMood;
        saveLyricsPrefs();
        updateLyricsBgUI();
        const useCustom = lyricsMood === 'custom' && Boolean(activeLyricsBgItem);
        if (state.lyrics) {
          state.lyrics.customBg = useCustom;
          state.lyrics.customBgId = activeLyricsBgItem ? activeLyricsBgItem.id : null;
          state.lyrics.customBgRev = activeLyricsBgItem ? activeLyricsBgItem.uploadedAt || 0 : 0;
          state.lyrics.bgDim = typeof lyricsPrefs.bgDim === 'number' ? lyricsPrefs.bgDim : 0.4;
        }
        if (useCustom && activeLyricsBgItem) {
          broadcastMediaPayload(activeLyricsBgItem.id, activeLyricsBgItem, activeLyricsBgItem.uploadedAt || 0, true);
        }
        if (state.mode === 'lyrics') {
          state.accent = useCustom ? 'custom' : lyricsMood;
          publishState();
        }
      });
    });

    els.lyricsTransBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTrans = ['instant', 'smooth', 'slow'].includes(btn.dataset.lyricsTrans)
          ? btn.dataset.lyricsTrans
          : 'smooth';
        lyricsPrefs.transition = nextTrans;
        saveLyricsPrefs();
        els.lyricsTransBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
        if (state.lyrics) state.lyrics.transition = nextTrans;
        publishState();
      });
    });

    if (els.btnUploadLyricsBg && els.lyricsBgInput) {
      els.btnUploadLyricsBg.addEventListener('click', () => {
        els.lyricsBgInput.value = '';
        els.lyricsBgInput.click();
      });
      els.lyricsBgInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length) handleLyricsBgUpload(e.target.files);
      });
    }

    if (els.lyricsBgDim) {
      const applyBgDim = (pct, saveNow = true) => {
        const clamped = Math.round(Math.max(0, Math.min(80, Number(pct) || 40)) / 5) * 5;
        lyricsPrefs.bgDim = clamped / 100;
        if (els.lyricsBgDim) els.lyricsBgDim.value = String(clamped);
        if (els.lyricsBgDimVal) els.lyricsBgDimVal.textContent = `${clamped}%`;
        if (state.lyrics) state.lyrics.bgDim = lyricsPrefs.bgDim;
        if (saveNow) saveLyricsPrefs();
        if (state.mode === 'lyrics') publishState();
      };
      els.lyricsBgDim.addEventListener('input', () => applyBgDim(els.lyricsBgDim.value, false));
      els.lyricsBgDim.addEventListener('change', () => applyBgDim(els.lyricsBgDim.value, true));
    }

    const applyFontScale = (nextScale) => {
      const clamped = Math.round(Math.max(0.6, Math.min(1.6, nextScale)) * 10) / 10;
      lyricsPrefs.fontScale = clamped;
      saveLyricsPrefs();
      els.btnFontReset.textContent = `${Math.round(clamped * 100)}%`;
      if (state.lyrics) {
        state.lyrics.fontScale = clamped;
      }
      if (state.mode !== 'lyrics') {
        const song = getSelectedSong();
        if (song && parseLyricsToSlides(song.lyrics).length > 0) {
          sendLyricSlideLive(song, activeLyricSlideIdx);
          return;
        }
      }
      publishState();
    };

    els.btnFontDec.addEventListener('click', () => applyFontScale((lyricsPrefs.fontScale || 1) - 0.1));
    els.btnFontInc.addEventListener('click', () => applyFontScale((lyricsPrefs.fontScale || 1) + 0.1));
    els.btnFontReset.addEventListener('click', () => applyFontScale(1));

    els.btnExportSongs.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(songs, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'YouthIgnite2026-Songbook.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    els.btnImportSongs.addEventListener('click', () => {
      els.importSongsInput.value = '';
      els.importSongsInput.click();
    });

    els.importSongsInput.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        if (Array.isArray(parsed) && parsed.length) {
          const cleanSongs = parsed.slice(0, 200).map((s, idx) => ({
            id: safeId(s && s.id, 'song-imp-' + idx),
            day: safeStr(s && s.day, 40) || 'Custom',
            title: safeStr(s && s.title, 140) || 'Untitled Song',
            artist: safeStr(s && s.artist, 140),
            lyrics: safeStr(s && s.lyrics, 20000),
          }));
          if (cleanSongs.length) {
            songs = cleanSongs;
            selectedSongId = songs[0].id;
            saveSongbook();
            renderSongList();
            renderLyricCues();
          }
        }
      } catch {
        // Ignore invalid JSON file
      }
    });

    // Register offline Service Worker only on hosted web (not local .exe server)
    if (
      'serviceWorker' in navigator &&
      location.protocol.startsWith('http') &&
      location.hostname !== '127.0.0.1' &&
      location.hostname !== 'localhost'
    ) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    // Aspect Ratio Toggle (16:9 / 4:3)
    els.aspectBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.aspectRatio = btn.dataset.aspectBtn === '4:3' ? '4:3' : '16:9';
        publishState();
        persistDesktopKv('stage_state', state, true);
      });
    });

    // Freeze Screen, Live Safety Lock, Brightness Dimmer & Modals (V1.3)
    if (els.btnFreeze) {
      els.btnFreeze.addEventListener('click', () => setFrozen(!isFrozen));
    }
    if (els.btnUnfreezeNow) {
      els.btnUnfreezeNow.addEventListener('click', () => setFrozen(false));
    }
    if (els.btnLiveLock) {
      els.btnLiveLock.addEventListener('click', () => setLiveLocked(!isLiveLocked));
    }
    if (els.ledBrightness) {
      els.ledBrightness.addEventListener('input', () => {
        const pct = Math.max(25, Math.min(100, Number(els.ledBrightness.value) || 100));
        state.brightness = pct / 100;
        if (els.btnBrightnessReset) els.btnBrightnessReset.textContent = `${pct}%`;
        publishState();
      });
      els.ledBrightness.addEventListener('change', () => {
        persistDesktopKv('stage_state', state, true);
      });
    }
    if (els.btnBrightnessReset) {
      els.btnBrightnessReset.addEventListener('click', () => {
        state.brightness = 1;
        if (els.ledBrightness) els.ledBrightness.value = '100';
        els.btnBrightnessReset.textContent = '100%';
        publishState();
        persistDesktopKv('stage_state', state, true);
      });
    }

    const applyStageTextScale = (nextPct, saveNow = true) => {
      const clampedPct = Math.round(Math.max(50, Math.min(180, Number(nextPct) || 100)) / 5) * 5;
      state.textScale = Math.round(clampedPct) / 100;
      if (els.ledTextScale) els.ledTextScale.value = String(clampedPct);
      if (els.btnStageFontReset) els.btnStageFontReset.textContent = `${clampedPct}%`;
      publishState();
      if (saveNow) persistDesktopKv('stage_state', state, true);
    };

    if (els.ledTextScale) {
      els.ledTextScale.addEventListener('input', () => applyStageTextScale(els.ledTextScale.value, false));
      els.ledTextScale.addEventListener('change', () => applyStageTextScale(els.ledTextScale.value, true));
    }
    if (els.btnStageFontDec) {
      els.btnStageFontDec.addEventListener('click', () =>
        applyStageTextScale(Math.round((state.textScale || 1) * 100) - 10, true)
      );
    }
    if (els.btnStageFontInc) {
      els.btnStageFontInc.addEventListener('click', () =>
        applyStageTextScale(Math.round((state.textScale || 1) * 100) + 10, true)
      );
    }
    if (els.btnStageFontReset) {
      els.btnStageFontReset.addEventListener('click', () => applyStageTextScale(100, true));
    }

    const applyStageFontChoice = (nextFamily, nextCustom, saveNow = true) => {
      const allowed = ['poster', 'days', 'montserrat', 'inter', 'impact', 'bahnschrift', 'georgia', 'trebuchet', 'custom'];
      const family = allowed.includes(nextFamily) ? nextFamily : 'poster';
      state.fontFamily = family;
      if (typeof nextCustom === 'string') {
        state.customFont = nextCustom.slice(0, 60);
      }
      if (els.ledFontFamily) els.ledFontFamily.value = family;
      if (els.ledCustomFontRow) els.ledCustomFontRow.hidden = family !== 'custom';
      if (els.ledCustomFontInput && typeof nextCustom === 'string' && els.ledCustomFontInput.value !== state.customFont) {
        els.ledCustomFontInput.value = state.customFont;
      }
      publishState();
      if (saveNow) persistDesktopKv('stage_state', state, true);
    };

    if (els.ledFontFamily) {
      els.ledFontFamily.addEventListener('change', () => {
        applyStageFontChoice(els.ledFontFamily.value, state.customFont || '', true);
        if (els.ledFontFamily.value === 'custom' && els.ledCustomFontInput) {
          els.ledCustomFontInput.focus();
        }
      });
    }
    if (els.ledCustomFontInput) {
      els.ledCustomFontInput.addEventListener('input', () =>
        applyStageFontChoice('custom', els.ledCustomFontInput.value, false)
      );
      els.ledCustomFontInput.addEventListener('change', () =>
        applyStageFontChoice('custom', els.ledCustomFontInput.value, true)
      );
    }
    if (els.btnStageFontFamilyReset) {
      els.btnStageFontFamilyReset.addEventListener('click', () =>
        applyStageFontChoice('poster', '', true)
      );
    }

    els.uiScaleBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextUi = ['compact', 'normal', 'large'].includes(btn.dataset.uiScale)
          ? btn.dataset.uiScale
          : 'normal';
        lyricsPrefs.uiScale = nextUi;
        document.documentElement.dataset.uiScale = nextUi;
        els.uiScaleBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.uiScale === nextUi));
        saveLyricsPrefs();
      });
    });

    if (els.btnReadiness && els.modalReadiness) {
      els.btnReadiness.addEventListener('click', () => {
        updateReadinessUI();
        els.modalReadiness.hidden = false;
      });
    }
    if (els.btnHelp && els.modalHelp) {
      els.btnHelp.addEventListener('click', () => {
        els.modalHelp.hidden = false;
      });
    }
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = document.getElementById(btn.dataset.closeModal);
        if (m) m.hidden = true;
      });
    });
    [els.modalReadiness, els.modalHelp].forEach((backdrop) => {
      if (!backdrop) return;
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.hidden = true;
      });
    });

    // Quick Scripture Presenter
    if (els.btnQsLive) {
      els.btnQsLive.addEventListener('click', () => {
        const txt = els.qsText ? els.qsText.value.trim() : '';
        if (!txt) {
          if (els.qsText) els.qsText.focus();
          return;
        }
        projectQuickVerse(els.qsRef ? els.qsRef.value : '', txt, true);
      });
    }
    if (els.btnQsTheme) {
      els.btnQsTheme.addEventListener('click', () => {
        state.scriptureOverride = null;
        setMode('scripture', 'dual');
      });
    }
    if (els.btnRefreshBackups) {
      els.btnRefreshBackups.addEventListener('click', () => renderBackupsList());
    }

    // Master quick buttons
    els.btnHero.addEventListener('click', () => setMode('hero', 'dual'));

    els.btnToggleQr.addEventListener('click', () => {
      state.showQR = !state.showQR;
      publishState();
    });

    els.btnBlackout.addEventListener('click', () => {
      if (state.mode === 'blackout') {
        setMode(lastNonBlackoutMode || 'hero');
      } else {
        setMode('blackout');
      }
    });

    // Deck Tabs
    els.deckTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        els.deckTabs.forEach((t) => {
          const active = t === tab;
          t.classList.toggle('is-active', active);
          t.setAttribute('aria-selected', String(active));
        });
        els.tabPanels.forEach((p) => {
          p.classList.toggle('is-active', p.id === tab.dataset.panel);
        });
      });
    });

    // Slate Day Filters
    els.slateFilters.forEach((chip) => {
      chip.addEventListener('click', () => {
        activeSlateFilter = chip.dataset.dayFilter;
        els.slateFilters.forEach((c) => c.classList.toggle('is-active', c === chip));
        renderSlates();
      });
    });

    // Slate Editor Actions
    els.btnAddSlate.addEventListener('click', () => openSlateEditor(null));
    els.btnCancelSlate.addEventListener('click', () => {
      els.slateEditor.hidden = true;
    });

    const saveSlateFromEditor = (goLive) => {
      const title = els.edSlateTitle.value.trim();
      if (!title) {
        els.edSlateTitle.focus();
        return;
      }
      const nextObj = {
        id: editingSlateId || 'slate-custom-' + Date.now(),
        day: els.edSlateDay.value.trim() || 'Youth Ignite 2026',
        time: els.edSlateTime.value.trim(),
        kicker: els.edSlateKicker.value.trim(),
        title,
        speaker: els.edSlateSpeaker.value.trim(),
        note: els.edSlateNote.value.trim(),
        accent: els.edSlateAccent.value || 'dual',
      };
      if (editingSlateId) {
        const idx = content.slates.findIndex((s) => s.id === editingSlateId);
        if (idx >= 0) content.slates[idx] = nextObj;
      } else {
        content.slates.unshift(nextObj);
      }
      saveEditableContent(true);
      els.slateEditor.hidden = true;
      renderSlates();
      if (goLive || (state.mode === 'slate' && state.slate && state.slate.id === nextObj.id)) {
        state.slate = nextObj;
        setMode('slate', nextObj.accent);
      }
    };

    els.btnSaveSlateLive.addEventListener('click', () => saveSlateFromEditor(true));
    els.btnSaveSlate.addEventListener('click', () => saveSlateFromEditor(false));
    els.btnDeleteSlate.addEventListener('click', () => {
      if (!editingSlateId) return;
      content.slates = content.slates.filter((s) => s.id !== editingSlateId);
      saveEditableContent(true);
      els.slateEditor.hidden = true;
      renderSlates();
    });

    // Message Slot Label Editor Actions
    els.btnCancelSlot.addEventListener('click', () => {
      els.slotEditor.hidden = true;
    });
    els.btnSaveSlot.addEventListener('click', () => {
      const slot = content.messageSlots.find((s) => s.id === editingSlotId);
      if (!slot) return;
      slot.day = els.edSlotDay.value.trim() || slot.day;
      slot.session = els.edSlotSession.value.trim() || slot.session;
      slot.speaker = els.edSlotSpeaker.value.trim();
      saveEditableContent(true);
      els.slotEditor.hidden = true;
      renderMessageSlots();
      renderPresenterBar();
    });

    // Conversations Question & Footer Editors
    els.edConvLabel.addEventListener('input', () => {
      content.branding.convLabel = els.edConvLabel.value;
      saveEditableContent();
      publishState();
    });
    els.edConvPanelists.addEventListener('input', () => {
      content.branding.convPanelists = els.edConvPanelists.value;
      saveEditableContent();
      publishState();
    });

    els.btnAddQuestion.addEventListener('click', () => openQuestionEditor(null));
    els.btnCancelQ.addEventListener('click', () => {
      els.questionEditor.hidden = true;
    });

    const saveQuestionFromEditor = (goLive) => {
      const text = els.edQText.value.trim();
      if (!text) {
        els.edQText.focus();
        return;
      }
      const tag = els.edQTag.value.trim() || 'QUESTION';
      let targetIdx = editingQuestionIdx;
      if (editingQuestionIdx === null) {
        content.questions.push({ num: content.questions.length + 1, tag, text });
        targetIdx = content.questions.length - 1;
      } else {
        content.questions[editingQuestionIdx] = {
          num: editingQuestionIdx + 1,
          tag,
          text,
        };
      }
      saveEditableContent(true);
      els.questionEditor.hidden = true;
      renderQuestions();
      if (goLive || (state.mode === 'question' && state.questionIndex === targetIdx)) {
        sendQuestionLive(targetIdx);
      }
    };

    els.btnSaveQLive.addEventListener('click', () => saveQuestionFromEditor(true));
    els.btnSaveQ.addEventListener('click', () => saveQuestionFromEditor(false));
    els.btnDeleteQ.addEventListener('click', () => {
      if (editingQuestionIdx === null || content.questions.length <= 1) return;
      content.questions.splice(editingQuestionIdx, 1);
      saveEditableContent(true);
      els.questionEditor.hidden = true;
      renderQuestions();
    });

    // Global Edit Texts Live Bindings (Hero, Scripture, QR, Labels)
    els.brandInputs.forEach((input) => {
      input.addEventListener('input', () => {
        const field = input.dataset.brandField;
        content.branding[field] = input.value;
        saveEditableContent();
        if (field === 'qrUrl' && els.qrDestLink) {
          const safeUrl = sanitizeHttpUrl(input.value, CFG.scheduleUrl);
          els.qrDestLink.href = safeUrl;
          els.qrDestLink.textContent = safeUrl;
        }
        publishState();
      });
    });

    els.btnPreviewHeroEdit.addEventListener('click', () => setMode('hero', 'dual'));
    els.btnPreviewScriptureEdit.addEventListener('click', () => setMode('scripture', 'dual'));
    els.btnPreviewRadarEdit.addEventListener('click', () => setMode('schedule', 'dual'));

    els.btnExportAllText.addEventListener('click', () => {
      const payload = { content, songs };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'YouthIgnite2026-StageTexts-Backup.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    els.btnImportAllText.addEventListener('click', () => {
      els.importAllTextInput.value = '';
      els.importAllTextInput.click();
    });

    els.importAllTextInput.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const def = createDefaultContent();
        if (parsed && parsed.content && typeof parsed.content === 'object') {
          const cleanBranding = { ...DEFAULT_BRANDING };
          if (parsed.content.branding && typeof parsed.content.branding === 'object') {
            for (const key of Object.keys(DEFAULT_BRANDING)) {
              if (typeof parsed.content.branding[key] === 'string') {
                cleanBranding[key] =
                  key === 'qrUrl'
                    ? sanitizeHttpUrl(parsed.content.branding[key], CFG.scheduleUrl)
                    : safeStr(parsed.content.branding[key], 1500);
              }
            }
          }
          const cleanSlates = Array.isArray(parsed.content.slates)
            ? parsed.content.slates.slice(0, 100).map((s, idx) => ({
                id: safeId(s && s.id, 'slate-imp-' + idx),
                day: safeStr(s && s.day, 60),
                time: safeStr(s && s.time, 60),
                kicker: safeStr(s && s.kicker, 120),
                title: safeStr(s && s.title, 160),
                speaker: safeStr(s && s.speaker, 160),
                note: safeStr(s && s.note, 260),
                accent: ['dual', 'orange', 'cyan'].includes(s && s.accent) ? s.accent : 'dual',
              }))
            : def.slates;
          const cleanQuestions = Array.isArray(parsed.content.questions)
            ? parsed.content.questions.slice(0, 50).map((q, idx) => ({
                num: idx + 1,
                tag: safeStr(q && q.tag, 80),
                text: safeStr(q && q.text, 600),
              }))
            : def.questions;
          const cleanNotices = Array.isArray(parsed.content.quickNotices)
            ? parsed.content.quickNotices.slice(0, 40).map((n) => safeStr(n, 240)).filter(Boolean)
            : def.quickNotices;

          content = {
            ...def,
            branding: cleanBranding,
            slates: cleanSlates.length ? cleanSlates : def.slates,
            questions: cleanQuestions.length ? cleanQuestions : def.questions,
            quickNotices: cleanNotices,
          };
          saveEditableContent(true);
        }
        if (Array.isArray(parsed && parsed.songs) && parsed.songs.length) {
          songs = parsed.songs.slice(0, 200).map((s, idx) => ({
            id: safeId(s && s.id, 'song-imp-' + idx),
            day: safeStr(s && s.day, 40) || 'Custom',
            title: safeStr(s && s.title, 140) || 'Untitled Song',
            artist: safeStr(s && s.artist, 140),
            lyrics: safeStr(s && s.lyrics, 20000),
          }));
          selectedSongId = songs[0].id;
          saveSongbook();
        }
        if (parsed && parsed.lyricsPrefs && typeof parsed.lyricsPrefs === 'object') {
          lyricsPrefs = normalizeLyricsPrefs(parsed.lyricsPrefs);
          lyricsMood = lyricsPrefs.mood || 'dual';
          saveLyricsPrefs();
          applyPrefsToControls();
        }
        syncBrandInputsFromContent();
        renderSlates();
        renderQuestions();
        renderQuickNotices();
        renderMessageSlots();
        renderSongList();
        renderLyricCues();
        updateReadinessUI();
        publishState();
        await saveEverythingToStorage({ downloadBackup: false });
      } catch {
        // Ignore invalid backup file
      }
    });

    els.btnResetAllText.addEventListener('click', () => {
      content = createDefaultContent();
      saveEditableContent(true);
      syncBrandInputsFromContent();
      renderSlates();
      renderQuestions();
      renderQuickNotices();
      renderMessageSlots();
      publishState();
    });

    // Save custom Flash Announcement to quick presets
    els.btnSaveNoticePreset.addEventListener('click', () => {
      const txt = els.noticeInput.value.trim();
      if (!txt) {
        els.noticeInput.focus();
        return;
      }
      if (!content.quickNotices.includes(txt)) {
        content.quickNotices.unshift(txt);
        saveEditableContent(true);
        renderQuickNotices();
      }
    });

    // Custom Live Slate
    els.btnSendCustom.addEventListener('click', () => {
      const title = els.customTitle.value.trim();
      if (!title) {
        els.customTitle.focus();
        return;
      }
      state.slate = {
        id: 'custom-live',
        day: 'YOUTH IGNITE 2026',
        kicker: els.customKicker.value.trim() || 'LIVE SESSION',
        title,
        speaker: els.customSpeaker.value.trim(),
        note: els.customNote.value.trim(),
        accent: els.customAccent.value,
      };
      setMode('slate', els.customAccent.value);
    });

    // Countdown Transport
    els.cdStartPause.addEventListener('click', () => {
      if (state.countdown.running) {
        state.countdown.remainingSec = getCurrentRemaining();
        state.countdown.running = false;
        state.countdown.endAtMs = null;
        publishState();
      } else {
        const rem = state.countdown.remainingSec > 0 ? state.countdown.remainingSec : state.countdown.durationSec;
        state.countdown.remainingSec = rem;
        state.countdown.running = true;
        state.countdown.endAtMs = Date.now() + rem * 1000;
        setMode('countdown', 'dual');
      }
    });

    els.cdReset.addEventListener('click', () => {
      state.countdown.running = false;
      state.countdown.remainingSec = state.countdown.durationSec;
      state.countdown.endAtMs = null;
      publishState();
    });

    els.cdShowOnly.addEventListener('click', () => setMode('countdown', 'dual'));

    // Live +/- Timer Adjustments
    document.querySelectorAll('[data-adjust]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = Number(btn.dataset.adjust);
        const nextRem = Math.max(0, getCurrentRemaining() + delta);
        state.countdown.remainingSec = nextRem;
        if (nextRem > state.countdown.durationSec) {
          state.countdown.durationSec = nextRem;
        }
        if (state.countdown.running) {
          state.countdown.endAtMs = Date.now() + nextRem * 1000;
        }
        publishState();
      });
    });

    // Count Down to Specific Philippine Clock Time
    els.cdApplyTarget.addEventListener('click', () => {
      const val = els.cdTargetTime.value;
      if (!val) return;
      const [h, m] = val.split(':').map(Number);
      const now = new Date();
      const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0);
      if (target.getTime() <= now.getTime()) {
        target.setDate(target.getDate() + 1);
      }
      const diffSec = Math.max(10, Math.round((target.getTime() - now.getTime()) / 1000));
      state.countdown.durationSec = diffSec;
      state.countdown.remainingSec = diffSec;
      state.countdown.running = true;
      state.countdown.endAtMs = Date.now() + diffSec * 1000;
      setMode('countdown', 'dual');
    });

    // Live Sync Countdown Copy Inputs
    [els.cdHeading, els.cdUpNext, els.cdSub].forEach((input) => {
      input.addEventListener('input', () => {
        state.countdown.heading = els.cdHeading.value;
        state.countdown.upNext = els.cdUpNext.value;
        state.countdown.sub = els.cdSub.value;
        publishState();
      });
    });

    // Conversations Nav
    els.btnConvIntro.addEventListener('click', () => {
      const convSlate = content.slates.find((s) => s.id === 'd3-conv') || CFG.slates.find((s) => s.id === 'd3-conv');
      if (convSlate) {
        state.slate = convSlate;
        setMode('slate', 'dual');
      }
    });

    els.btnQPrev.addEventListener('click', () => {
      const len = content.questions.length;
      if (len) sendQuestionLive((state.questionIndex - 1 + len) % len);
    });

    els.btnQNext.addEventListener('click', () => {
      const len = content.questions.length;
      if (len) sendQuestionLive((state.questionIndex + 1) % len);
    });

    // Backdrops
    els.backdropBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.backdrop;
        if (k === 'hero') setMode('hero', 'dual');
        else if (k === 'schedule') setMode('schedule', 'dual');
        else if (k === 'scripture') {
          state.scriptureOverride = null;
          setMode('scripture', 'dual');
        }
        else if (k === 'worship-ambient') setMode('ambient', 'dual');
        else if (k === 'soaking-ambient') setMode('ambient', 'soaking');
      });
    });

    // Lower-Third Notice
    els.btnShowNotice.addEventListener('click', () => {
      const txt = els.noticeInput.value.trim();
      if (!txt) {
        els.noticeInput.focus();
        return;
      }
      state.noticeText = txt;
      state.noticeVisible = true;
      publishState();
    });

    els.btnHideNotice.addEventListener('click', () => {
      state.noticeVisible = false;
      publishState();
    });

    els.noticeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        els.btnShowNotice.click();
      }
    });

    // Save All & Save-on-Exit Controls
    if (els.btnSaveAll) {
      els.btnSaveAll.addEventListener('click', () => {
        saveEverythingToStorage({ downloadBackup: false });
      });
    }
    if (els.btnSaveExit) {
      els.btnSaveExit.addEventListener('click', openSaveExitModal);
    }
    if (els.btnSaveExitClose) {
      els.btnSaveExitClose.addEventListener('click', closeSaveExitModal);
    }
    if (els.btnConfirmCancelExit) {
      els.btnConfirmCancelExit.addEventListener('click', closeSaveExitModal);
    }
    if (els.btnConfirmSaveExit) {
      els.btnConfirmSaveExit.addEventListener('click', () => performExitAfterSave(true));
    }
    if (els.btnConfirmSaveOnly) {
      els.btnConfirmSaveOnly.addEventListener('click', async () => {
        setSaveExitButtonsDisabled(true);
        showSaveExitStatus('Saving all worship lyrics, stage texts, and settings...', 'info');
        const downloadBackup = Boolean(els.chkExitDownloadBackup && els.chkExitDownloadBackup.checked);
        const res = await saveEverythingToStorage({ downloadBackup });
        if (res.ok) {
          showSaveExitStatus('✓ Everything saved safely!', 'ok');
          setTimeout(() => {
            setSaveExitButtonsDisabled(false);
            closeSaveExitModal();
          }, 550);
        } else {
          showSaveExitStatus(
            'Could not confirm disk save. Enable "Also download a backup file (.json)" and try again.',
            'error'
          );
          setSaveExitButtonsDisabled(false);
        }
      });
    }
    if (els.btnConfirmExitNoSave) {
      els.btnConfirmExitNoSave.addEventListener('click', () => performExitAfterSave(false));
    }
    if (els.modalSaveExit) {
      els.modalSaveExit.addEventListener('close', () => {
        els.modalSaveExit.returnValue = '';
      });
    }

    // Keyboard Shortcuts (Ctrl+S works everywhere, including while typing lyrics)
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveEverythingToStorage({ downloadBackup: false });
        return;
      }

      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const key = e.key.toLowerCase();
      if (state.mode === 'deck' && activeLoadedDeck) {
        if (e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault();
          goToSlide((state.deck.slideIndex || 0) + 1, true);
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          goToSlide((state.deck.slideIndex || 0) - 1, true);
          return;
        }
      }
      if (state.mode === 'lyrics') {
        const song = getSelectedSong();
        if (e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault();
          if (song) sendLyricSlideLive(song, activeLyricSlideIdx + 1);
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          if (song) sendLyricSlideLive(song, activeLyricSlideIdx - 1);
          return;
        }
        if (key === 'c') {
          e.preventDefault();
          clearLyricsTextOnly();
          return;
        }
      }
      if (e.key === 'Escape') {
        if (els.modalReadiness) els.modalReadiness.hidden = true;
        if (els.modalHelp) els.modalHelp.hidden = true;
        return;
      }
      if (key === 'f') {
        e.preventDefault();
        setFrozen(!isFrozen);
      } else if (key === 'l') {
        setMode('hero', 'dual');
      } else if (key === 'b') {
        els.btnBlackout.click();
      } else if (key === 'q') {
        els.btnToggleQr.click();
      } else if (key >= '1' && key <= '9') {
        const qIdx = Number(key) - 1;
        if (qIdx < content.questions.length) {
          sendQuestionLive(qIdx);
        }
      }
    });
  }

  /* ========================================================================
     INIT
     ======================================================================== */

  function applyPrefsToControls() {
    els.cdHeading.value = state.countdown.heading;
    els.cdUpNext.value = state.countdown.upNext;
    els.cdSub.value = state.countdown.sub;
    els.noticeInput.value = state.noticeText;

    // Restore saved Worship Lyrics layout preferences (default: Upper + 2 Lines)
    els.lyricsPosBtns.forEach((b) =>
      b.classList.toggle('is-active', b.dataset.lyricsPos === lyricsPrefs.position)
    );
    els.lyricsLinesBtns.forEach((b) =>
      b.classList.toggle('is-active', Number(b.dataset.lyricsLines) === lyricsPrefs.linesPerScreen)
    );
    els.lyricsMoodBtns.forEach((b) =>
      b.classList.toggle('is-active', b.dataset.lyricsMood === lyricsPrefs.mood)
    );
    els.btnFontReset.textContent = `${Math.round((lyricsPrefs.fontScale || 1) * 100)}%`;
    const brPct = Math.round(
      Math.max(0.25, Math.min(1, typeof state.brightness === 'number' ? state.brightness : 1)) * 100
    );
    if (els.ledBrightness) els.ledBrightness.value = String(brPct);
    if (els.btnBrightnessReset) els.btnBrightnessReset.textContent = `${brPct}%`;
    const tsPct = Math.round(
      Math.max(0.5, Math.min(1.8, typeof state.textScale === 'number' ? state.textScale : 1)) * 100
    );
    if (els.ledTextScale) els.ledTextScale.value = String(tsPct);
    if (els.btnStageFontReset) els.btnStageFontReset.textContent = `${tsPct}%`;
    const activeFont = state.fontFamily || 'poster';
    if (els.ledFontFamily) els.ledFontFamily.value = activeFont;
    if (els.ledCustomFontRow) els.ledCustomFontRow.hidden = activeFont !== 'custom';
    if (els.ledCustomFontInput) els.ledCustomFontInput.value = state.customFont || '';
    const uiScale = ['compact', 'normal', 'large'].includes(lyricsPrefs.uiScale) ? lyricsPrefs.uiScale : 'normal';
    document.documentElement.dataset.uiScale = uiScale;
    els.uiScaleBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.uiScale === uiScale));
    const activeTrans = ['instant', 'smooth', 'slow'].includes(lyricsPrefs.transition)
      ? lyricsPrefs.transition
      : 'smooth';
    els.lyricsTransBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.lyricsTrans === activeTrans));
    const dimPct = Math.round(
      Math.max(0, Math.min(0.8, typeof lyricsPrefs.bgDim === 'number' ? lyricsPrefs.bgDim : 0.4)) * 100
    );
    if (els.lyricsBgDim) els.lyricsBgDim.value = String(dimPct);
    if (els.lyricsBgDimVal) els.lyricsBgDimVal.textContent = `${dimPct}%`;
    if (state.lyrics) {
      state.lyrics.position = lyricsPrefs.position;
      state.lyrics.fontScale = lyricsPrefs.fontScale || 1;
      state.lyrics.transition = activeTrans;
      state.lyrics.bgDim = dimPct / 100;
    }
  }

  async function initApp() {
    applyPrefsToControls();
    syncBrandInputsFromContent();
    renderSlates();
    renderSongList();
    renderLyricCues();
    renderQuestions();
    renderPresets();
    renderQuickScriptureUI();
    bindEvents();

    // Hydrate saved songs, texts, preferences, and state from offline .exe disk folder first
    if (window.YI_DESKTOP) {
      const info = await window.YI_DESKTOP.checkDesktopMode();
      desktopInfo = info || { desktop: false, dataDir: '' };
      if (info.desktop) {
        const [diskSongs, diskContent, diskPrefs, diskState, diskMeta] = await Promise.all([
          window.YI_DESKTOP.kvGet('songbook'),
          window.YI_DESKTOP.kvGet('content'),
          window.YI_DESKTOP.kvGet('lyrics_prefs'),
          window.YI_DESKTOP.kvGet('stage_state'),
          window.YI_DESKTOP.kvGet('save_meta'),
        ]);

        const localMeta = loadLocalSaveMeta();
        const localLyricsCount = countSongsWithLyrics(songs);
        const diskLyricsCount = countSongsWithLyrics(diskSongs);
        const diskSavedAt = diskMeta && typeof diskMeta.savedAt === 'number' ? diskMeta.savedAt : 0;
        const localSavedAt = localMeta && typeof localMeta.savedAt === 'number' ? localMeta.savedAt : 0;

        // Protect newer local lyrics from being wiped by a stale/empty disk songbook
        const localIsNewerAndRicher =
          localLyricsCount > diskLyricsCount &&
          (localSavedAt > diskSavedAt || (!diskSavedAt && diskLyricsCount <= 1));

        let shouldSyncRecoveredSongsToDisk = false;
        if (!userModifiedSongs && Array.isArray(diskSongs) && diskSongs.length && !localIsNewerAndRicher) {
          songs = diskSongs;
          selectedSongId = songs[0].id;
          try { localStorage.setItem(SONGBOOK_KEY, JSON.stringify(songs)); } catch {}
        } else if (localIsNewerAndRicher) {
          shouldSyncRecoveredSongsToDisk = true;
        }

        if (!userModifiedContent && diskContent && typeof diskContent === 'object') {
          const def = createDefaultContent();
          content = {
            branding: migrateLegacyBranding({ ...def.branding, ...(diskContent.branding || {}) }),
            slates: Array.isArray(diskContent.slates) && diskContent.slates.length ? diskContent.slates : def.slates,
            questions: Array.isArray(diskContent.questions) && diskContent.questions.length ? diskContent.questions : def.questions,
            messageSlots: Array.isArray(diskContent.messageSlots) && diskContent.messageSlots.length ? diskContent.messageSlots : def.messageSlots,
            quickNotices: Array.isArray(diskContent.quickNotices) ? diskContent.quickNotices : def.quickNotices,
            recentVerses: Array.isArray(diskContent.recentVerses) ? diskContent.recentVerses.slice(0, 12) : [],
          };
          try { localStorage.setItem(CONTENT_KEY, JSON.stringify(content)); } catch {}
        }

        if (!userModifiedPrefs && diskPrefs && typeof diskPrefs === 'object') {
          lyricsPrefs = normalizeLyricsPrefs(diskPrefs);
          lyricsMood = lyricsPrefs.mood || 'dual';
          try { localStorage.setItem(LYRICS_PREFS_KEY, JSON.stringify(lyricsPrefs)); } catch {}
        }

        if (diskState && typeof diskState === 'object') {
          state = {
            ...DEFAULT_STATE,
            ...diskState,
            branding: content.branding,
            countdown: { ...DEFAULT_STATE.countdown, ...(diskState.countdown || {}) },
            slate: { ...DEFAULT_STATE.slate, ...(diskState.slate || {}) },
            deck: { ...DEFAULT_STATE.deck, ...(diskState.deck || {}) },
            lyrics: { ...DEFAULT_STATE.lyrics, ...(diskState.lyrics || {}) },
            media: { ...DEFAULT_STATE.media, ...(diskState.media || {}) },
          };
          try { localStorage.setItem(CFG.storageKey, JSON.stringify(state)); } catch {}
        }

        if (diskSavedAt > 0 && !userModifiedSongs && !userModifiedContent) {
          lastSavedAt = Math.max(lastSavedAt, diskSavedAt);
        }

        desktopHydrated = true;

        // Flush any edits made during startup before hydration completed
        if (preHydrationQueue.size > 0) {
          for (const [k, v] of preHydrationQueue.entries()) {
            persistDesktopKv(k, v, true);
          }
          preHydrationQueue.clear();
        }

        // First-run seed or recovery sync: write current songbook/content/prefs to disk right away
        if (!Array.isArray(diskSongs) || shouldSyncRecoveredSongsToDisk) {
          persistDesktopKv('songbook', songs, true);
          persistDesktopKv('save_meta', buildCurrentSaveMeta(), true);
        }
        if (!diskContent) persistDesktopKv('content', content, true);
        if (!diskPrefs) persistDesktopKv('lyrics_prefs', lyricsPrefs, true);

        applyPrefsToControls();
        syncBrandInputsFromContent();
        renderSlates();
        renderSongList();
        renderLyricCues();
        renderQuestions();
        renderPresets();
        renderQuickScriptureUI();
        startDesktopCommandPoller();
      } else {
        desktopHydrated = true;
        const localMeta = loadLocalSaveMeta();
        if (localMeta.savedAt) lastSavedAt = localMeta.savedAt;
      }
    } else {
      desktopHydrated = true;
    }

    await refreshDeckSummaries();
    if (state.deck && state.deck.slotId && deckSummaries.has(state.deck.slotId)) {
      await selectSlotForPresenter(state.deck.slotId, false);
    }

    await refreshMediaLibrary();
    await loadLyricsBgItem();
    if (state.media && state.media.id && mediaSummaries.has(state.media.id) && window.YI_MEDIA) {
      activeLoadedMedia = await window.YI_MEDIA.getMediaItem(state.media.id);
      if (activeLoadedMedia && activeLoadedMedia.kind === 'video') {
        loadBoothAudio(activeLoadedMedia, false);
      }
      renderMediaPlayerBar();
    }

    updateReadinessUI();
    renderBackupsList();
    updateSaveStatusUI();
    publishState();
    setInterval(updateConsoleTimerReadout, 250);
  }

  initApp();
})();
