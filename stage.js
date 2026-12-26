/* ==========================================================================
   YOUTH IGNITE 2026 — LED WALL STAGE RENDERER & REAL-TIME SYNC ENGINE
   Syncs live with Control Console via BroadcastChannel + localStorage fallback
   ========================================================================== */

'use strict';

(function () {
  const CFG = window.YI_STAGE_CONFIG;
  const params = new URLSearchParams(window.location.search);
  const isPreview = params.get('preview') === '1';

  if (isPreview) {
    document.body.classList.add('is-preview');
  }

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

  const STAGE_FONT_PRESETS = {
    poster: {
      display: "'Barlow Condensed', 'Bahnschrift Condensed', 'Arial Narrow', 'Impact', sans-serif",
      title: "'Barlow Condensed', 'Bahnschrift SemiCondensed', 'Segoe UI', sans-serif",
      geo: "'Montserrat', 'Segoe UI', system-ui, sans-serif",
      body: "'Inter', 'Segoe UI', system-ui, sans-serif",
    },
    days: {
      display: "'Days', 'Days One', 'Barlow Condensed', 'Segoe UI', sans-serif",
      title: "'Days', 'Days One', 'Barlow Condensed', 'Segoe UI', sans-serif",
      geo: "'Days', 'Days One', 'Montserrat', 'Segoe UI', sans-serif",
      body: "'Days', 'Days One', 'Inter', 'Segoe UI', sans-serif",
    },
    montserrat: {
      display: "'Montserrat', 'Segoe UI', system-ui, sans-serif",
      title: "'Montserrat', 'Segoe UI', system-ui, sans-serif",
      geo: "'Montserrat', 'Segoe UI', system-ui, sans-serif",
      body: "'Montserrat', 'Inter', 'Segoe UI', sans-serif",
    },
    inter: {
      display: "'Inter', 'Segoe UI', system-ui, sans-serif",
      title: "'Inter', 'Segoe UI', system-ui, sans-serif",
      geo: "'Inter', 'Segoe UI', system-ui, sans-serif",
      body: "'Inter', 'Segoe UI', system-ui, sans-serif",
    },
    impact: {
      display: "Impact, 'Arial Black', 'Barlow Condensed', sans-serif",
      title: "Impact, 'Arial Black', 'Barlow Condensed', sans-serif",
      geo: "'Montserrat', 'Segoe UI', system-ui, sans-serif",
      body: "'Inter', 'Segoe UI', system-ui, sans-serif",
    },
    bahnschrift: {
      display: "'Bahnschrift Condensed', 'Bahnschrift', 'Barlow Condensed', 'Arial Narrow', sans-serif",
      title: "'Bahnschrift SemiCondensed', 'Bahnschrift', 'Barlow Condensed', sans-serif",
      geo: "'Bahnschrift', 'Segoe UI', sans-serif",
      body: "'Bahnschrift', 'Segoe UI', sans-serif",
    },
    georgia: {
      display: "Georgia, Cambria, 'Times New Roman', serif",
      title: "Georgia, Cambria, 'Times New Roman', serif",
      geo: "Georgia, Cambria, 'Times New Roman', serif",
      body: "Georgia, Cambria, 'Times New Roman', serif",
    },
    trebuchet: {
      display: "'Trebuchet MS', 'Segoe UI', sans-serif",
      title: "'Trebuchet MS', 'Segoe UI', sans-serif",
      geo: "'Trebuchet MS', 'Segoe UI', sans-serif",
      body: "'Trebuchet MS', 'Segoe UI', sans-serif",
    },
  };

  function sanitizeFontName(raw) {
    return String(raw || '')
      .replace(/["'`;{}\\/<>]/g, '')
      .trim()
      .slice(0, 60);
  }

  function applyStageFont(fontKey, customName) {
    const root = document.documentElement;
    if (fontKey === 'custom') {
      const clean = sanitizeFontName(customName);
      if (clean) {
        const stack = `'${clean}', 'Montserrat', 'Segoe UI', system-ui, sans-serif`;
        root.style.setProperty('--font-display', stack);
        root.style.setProperty('--font-title', stack);
        root.style.setProperty('--font-geo', stack);
        root.style.setProperty('--font-body', stack);
        return;
      }
    }
    const preset = STAGE_FONT_PRESETS[fontKey] || STAGE_FONT_PRESETS.poster;
    root.style.setProperty('--font-display', preset.display);
    root.style.setProperty('--font-title', preset.title);
    root.style.setProperty('--font-geo', preset.geo);
    root.style.setProperty('--font-body', preset.body);
  }

  const DEFAULT_STATE = {
    mode: 'hero', // hero | countdown | slate | question | scripture | schedule | ambient | blackout | deck | lyrics
    accent: 'dual', // dual | orange | cyan | soaking
    aspectRatio: '16:9', // 16:9 | 4:3
    brightness: 1, // 0.25 to 1.0
    textScale: 1, // 0.5 to 1.8 global LED text resize multiplier (100% of all LED text)
    fontFamily: 'poster', // poster | montserrat | inter | impact | bahnschrift | georgia | trebuchet | custom
    customFont: '',
    showQR: true,
    noticeVisible: false,
    noticeText: '',
    branding: DEFAULT_BRANDING,
    scriptureOverride: null, // { badge, quote, ref } for spontaneous verses
    countdown: {
      heading: 'SESSION STARTING SOON',
      upNext: 'OPENING SESSION — UNSTOPPABLE GOD',
      sub: 'Please find your seats and prepare your hearts',
      durationSec: 300,
      remainingSec: 300,
      running: false,
      endAtMs: null,
    },
    slate: CFG.slates[1], // Opening Session: UNSTOPPABLE GOD
    questionIndex: 0,
    questionData: null, // { num, total, tag, text }
    deck: {
      slotId: null,
      slideIndex: 0,
      label: '',
      revision: 0,
    },
    lyrics: {
      songTitle: '',
      songArtist: '',
      section: '',
      text: '',
      cleared: false,
      fontScale: 1,
      position: 'upper', // upper | center | lower
      transition: 'smooth', // instant | smooth | slow
      customBg: false,
      customBgId: null,
      customBgRev: 0,
      bgDim: 0.4,
    },
    media: {
      id: null,
      kind: null, // 'video' | 'image'
      name: '',
      fit: 'contain', // 'contain' | 'cover'
      loop: false,
      volume: 1,
      muted: false,
      audioTarget: 'preview', // 'stage' when external LED wall is open, 'preview' when testing in console alone
      endAction: 'hold', // 'hold' | 'hero' | 'blackout'
      revision: 0,
    },
    updatedAt: Date.now(),
  };

  // Global crash shield so transient browser/media hiccups never freeze the LED Wall
  window.addEventListener('error', (e) => {
    if (e && e.message) console.warn('[Stage Guard]', e.message);
  });
  window.addEventListener('unhandledrejection', (e) => {
    if (e) e.preventDefault();
  });

  const MAX_DECK_CACHE = 2;
  const MAX_MEDIA_CACHE = 4;

  function setBoundedCache(map, key, value, maxEntries) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    while (map.size > maxEntries) {
      const oldestKey = map.keys().next().value;
      map.delete(oldestKey);
    }
  }

  let state = loadState();
  let lastHeroTitleRendered = null;
  let lastQrUrlRendered = null;
  const deckCache = new Map();
  const mediaCache = new Map();
  const LYRICS_BG_ID = 'lyrics_custom_bg';
  function isLyricsBgId(id) {
    return typeof id === 'string' && (id === LYRICS_BG_ID || id.startsWith('lyrics_bg_'));
  }
  let activeMediaUrl = null;
  let activeMediaKey = null;
  let mediaReleaseTimer = null;
  let activeLyricsBgUrl = null;
  let activeLyricsBgKey = null;
  let lyricsBgReleaseTimer = null;
  let lastLyricSwapKey = '';
  let lyricSwapTimer = null;
  let activePdfUrl = null;
  let activePdfSlotRev = null;
  let activePdfRenderedKey = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(CFG.storageKey);
      if (!raw) return structuredClone(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_STATE,
        ...parsed,
        branding: { ...DEFAULT_BRANDING, ...(parsed.branding || {}) },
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

  /* ========================================================================
     DOM REFERENCES & STATIC QR CODE RENDERING
     ======================================================================== */

  const scenes = {
    hero: document.getElementById('scene-hero'),
    countdown: document.getElementById('scene-countdown'),
    slate: document.getElementById('scene-slate'),
    question: document.getElementById('scene-question'),
    scripture: document.getElementById('scene-scripture'),
    schedule: document.getElementById('scene-schedule'),
    ambient: document.getElementById('scene-ambient'),
    deck: document.getElementById('scene-deck'),
    lyrics: document.getElementById('scene-lyrics'),
    media: document.getElementById('scene-media'),
  };

  const els = {
    clock: document.getElementById('stage-clock'),
    dayPill: document.getElementById('stage-day-pill'),
    brand1: document.getElementById('stage-brand-1'),
    brand2: document.getElementById('stage-brand-2'),
    brand3: document.getElementById('stage-brand-3'),
    heroMmntm: document.getElementById('hero-mmntm'),
    heroSub: document.getElementById('hero-sub'),
    heroTitle: document.getElementById('hero-title'),
    heroVerseRef: document.getElementById('hero-verse-ref'),
    heroVenue: document.getElementById('hero-venue'),
    heroLocation: document.getElementById('hero-location'),
    heroDates: document.getElementById('hero-dates'),
    heroDatesSub: document.getElementById('hero-dates-sub'),
    cdKicker: document.getElementById('cd-kicker'),
    cdDigits: document.getElementById('cd-digits'),
    cdFill: document.getElementById('cd-fill'),
    cdUpnext: document.getElementById('cd-upnext'),
    cdSub: document.getElementById('cd-sub'),
    slateDay: document.getElementById('slate-day'),
    slateKicker: document.getElementById('slate-kicker'),
    slateTitle: document.getElementById('slate-title'),
    slateSpeaker: document.getElementById('slate-speaker'),
    slateNote: document.getElementById('slate-note'),
    qBadge: document.getElementById('q-badge'),
    qTopic: document.getElementById('q-topic'),
    qText: document.getElementById('q-text'),
    qSessionLabel: document.getElementById('q-session-label'),
    qPanelists: document.getElementById('q-panelists'),
    scriptureBadgeText: document.getElementById('scripture-badge-text'),
    scriptureQuote: document.getElementById('scripture-quote'),
    scriptureRef: document.getElementById('scripture-ref'),
    radarStatus: document.getElementById('radar-status-label'),
    radarCards: document.getElementById('radar-cards'),
    radarQr: document.getElementById('radar-qr-svg'),
    radarQrTitle: document.getElementById('radar-qr-title'),
    radarQrSub: document.getElementById('radar-qr-sub'),
    cornerQr: document.getElementById('corner-qr-svg'),
    cornerQrTitle: document.getElementById('corner-qr-title'),
    cornerQrSub: document.getElementById('corner-qr-sub'),
    qrCorner: document.getElementById('qr-corner'),
    lowerThird: document.getElementById('lower-third'),
    ltLabelText: document.getElementById('lt-label-text'),
    ltText: document.getElementById('lt-text'),
    fsHint: document.getElementById('fs-hint'),
    deckImgWrap: document.getElementById('deck-img-wrap'),
    deckSlideImg: document.getElementById('deck-slide-img'),
    deckPdfWrap: document.getElementById('deck-pdf-wrap'),
    deckPdfFrame: document.getElementById('deck-pdf-frame'),
    deckPptxWrap: document.getElementById('deck-pptx-wrap'),
    pptxSession: document.getElementById('pptx-session'),
    pptxCounter: document.getElementById('pptx-counter'),
    pptxBody: document.getElementById('pptx-body'),
    pptxTitle: document.getElementById('pptx-title'),
    pptxBullets: document.getElementById('pptx-bullets'),
    pptxMedia: document.getElementById('pptx-media'),
    pptxMediaImg: document.getElementById('pptx-media-img'),
    lyricsCustomBg: document.getElementById('lyrics-custom-bg'),
    lyricsBgVideo: document.getElementById('lyrics-bg-video'),
    lyricsBgImg: document.getElementById('lyrics-bg-img'),
    lyricsBgScrim: document.getElementById('lyrics-bg-scrim'),
    lyricsStage: document.getElementById('lyrics-stage'),
    lyricsSectionTag: document.getElementById('lyrics-section-tag'),
    lyricsText: document.getElementById('lyrics-text'),
    lyricsCredit: document.getElementById('lyrics-credit'),
    lyricsSongTitle: document.getElementById('lyrics-song-title'),
    lyricsSongArtist: document.getElementById('lyrics-song-artist'),
    stageVideo: document.getElementById('stage-video'),
    stageMediaImg: document.getElementById('stage-media-img'),
    dimmerCurtain: document.getElementById('dimmer-curtain'),
  };

  const targetOrigin = window.location.protocol === 'file:' ? '*' : window.location.origin;

  function isTrustedOrigin(origin) {
    if (window.location.protocol === 'file:') return origin === 'null' || origin === 'file://';
    return origin === window.location.origin;
  }

  function escapeHTML(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isSafeDataImage(url) {
    return typeof url === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(url);
  }

  function sanitizeQrUrl(url) {
    let raw = String(url || '').trim();
    if (!raw) return CFG.scheduleUrl;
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
    return CFG.scheduleUrl;
  }

  function renderQrForUrl(url) {
    const cleanUrl = sanitizeQrUrl(url);
    if (cleanUrl === lastQrUrlRendered) return;
    try {
      const qrSvg = window.YI_QR.renderSVG(cleanUrl, { border: 2 });
      els.cornerQr.innerHTML = qrSvg;
      els.radarQr.innerHTML = qrSvg;
      lastQrUrlRendered = cleanUrl;
    } catch {
      // Keep existing QR if URL exceeds max length
    }
  }

  function renderHeroWordmark(titleText) {
    const text = (titleText || 'UNSTOPPABLE').trim();
    if (text === lastHeroTitleRendered) return;
    lastHeroTitleRendered = text;
    els.heroTitle.setAttribute('aria-label', text);
    const chars = Array.from(text)
      .map((ch, i) => {
        const safe = ch === ' ' ? '&nbsp;' : ch.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        return `<span class="h-char" style="--i:${i}">${safe}</span>`;
      })
      .join('');
    els.heroTitle.innerHTML = `<span class="hero-laser" aria-hidden="true"></span>${chars}`;
  }

  renderQrForUrl(CFG.scheduleUrl);

  /* ========================================================================
     TIME & SCHEDULE RADAR (PHILIPPINE TIME UTC+8)
     ======================================================================== */

  function getManilaNow() {
    const now = new Date();
    const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
    return new Date(utcMs + 8 * 3600000);
  }

  function formatDateISO(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function toMinutes(hhmm) {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  }

  function updateClock() {
    const m = getManilaNow();
    let h = m.getHours();
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    const min = String(m.getMinutes()).padStart(2, '0');
    els.clock.textContent = `${h}:${min} ${ampm}`;

    const iso = formatDateISO(m);
    if (iso === '2026-12-28') els.dayPill.textContent = 'DAY 1 · DEC 28';
    else if (iso === '2026-12-29') els.dayPill.textContent = 'DAY 2 · DEC 29';
    else if (iso === '2026-12-30') els.dayPill.textContent = 'DAY 3 · DEC 30';
    else els.dayPill.textContent = (state.branding && state.branding.dates) || 'DEC 28–30, 2026';
  }

  function renderScheduleRadar() {
    const m = getManilaNow();
    const iso = formatDateISO(m);
    const nowMins = m.getHours() * 60 + m.getMinutes();

    const todaySlots = CFG.scheduleSlots.filter((s) => s.date === iso);
    let display = [];

    if (todaySlots.length) {
      const currentIdx = todaySlots.findIndex(
        (s) => nowMins >= toMinutes(s.start) && nowMins < toMinutes(s.end)
      );
      if (currentIdx !== -1) {
        els.radarStatus.textContent = 'LIVE CAMP SCHEDULE · HAPPENING NOW';
        display = todaySlots.slice(currentIdx, currentIdx + 3).map((s, idx) => ({
          ...s,
          badge: idx === 0 ? '● HAPPENING NOW' : idx === 1 ? 'UP NEXT' : 'LATER TODAY',
          isNow: idx === 0,
        }));
      } else {
        const nextIdx = todaySlots.findIndex((s) => toMinutes(s.start) > nowMins);
        els.radarStatus.textContent = 'LIVE CAMP SCHEDULE · COMING UP';
        const slice = nextIdx !== -1 ? todaySlots.slice(nextIdx, nextIdx + 3) : todaySlots.slice(-3);
        display = slice.map((s, idx) => ({
          ...s,
          badge: idx === 0 ? '● UP NEXT' : 'COMING UP',
          isNow: idx === 0,
        }));
      }
    } else {
      els.radarStatus.textContent = 'DAY 1 HIGHLIGHTS · DEC 28, 2026';
      display = [
        { ...CFG.scheduleSlots[1], badge: '● REGISTRATION', isNow: true },
        { ...CFG.scheduleSlots[2], badge: 'OPENING SESSION', isNow: false },
        { ...CFG.scheduleSlots[5], badge: 'AFTERNOON EQUIPPING', isNow: false },
      ];
    }

    els.radarCards.innerHTML = display
      .map(
        (item) => `
        <div class="radar-item ${item.isNow ? 'radar-item--now' : ''}">
          <div class="radar-item-top">
            <span class="radar-tag">${escapeHTML(item.badge)}</span>
            <span class="radar-time">${escapeHTML(item.time)}</span>
          </div>
          <h3 class="radar-title">${escapeHTML(item.title)}</h3>
          <p class="radar-sub">${escapeHTML(item.sub)}</p>
        </div>`
      )
      .join('');
  }

  /* ========================================================================
     COUNTDOWN TICKER
     ======================================================================== */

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

  function updateCountdownDisplay() {
    const cd = state.countdown;
    let remaining = cd.remainingSec;
    if (cd.running && cd.endAtMs) {
      remaining = Math.max(0, (cd.endAtMs - Date.now()) / 1000);
    }

    els.cdDigits.textContent = formatTimer(remaining);
    els.cdDigits.classList.toggle('is-urgent', remaining > 0 && remaining <= 30);

    const pct = cd.durationSec > 0 ? Math.max(0, Math.min(100, (remaining / cd.durationSec) * 100)) : 0;
    els.cdFill.style.width = `${pct}%`;
  }

  /* ========================================================================
     RENDER STAGE STATE
     ======================================================================== */

  async function renderDeckSlide() {
    const ref = state.deck;
    if (!ref || !ref.slotId) return;

    const cacheKey = `${ref.slotId}:${ref.revision || 0}`;
    let deck = deckCache.get(cacheKey);
    if (!deck && window.YI_DECKS) {
      try {
        deck = await window.YI_DECKS.getDeck(ref.slotId);
        if (deck) setBoundedCache(deckCache, cacheKey, deck, MAX_DECK_CACHE);
      } catch {
        deck = null;
      }
    }
    if (!deck) return;

    const idx = Math.max(0, ref.slideIndex || 0);
    els.deckImgWrap.hidden = true;
    els.deckPdfWrap.hidden = true;
    els.deckPptxWrap.hidden = true;

    if (deck.kind === 'images' && Array.isArray(deck.slides) && deck.slides.length) {
      const safeIdx = Math.min(idx, deck.slides.length - 1);
      const slideSrc = deck.slides[safeIdx];
      if (isSafeDataImage(slideSrc)) {
        els.deckSlideImg.src = slideSrc;
        els.deckImgWrap.hidden = false;
      }
      return;
    }

    if (deck.kind === 'pdf' && (deck.pdfUrl || deck.pdfBlob)) {
      const pageNum = idx + 1;
      const renderKey = `${cacheKey}#${pageNum}`;
      if (activePdfSlotRev !== cacheKey) {
        if (activePdfUrl && activePdfUrl.startsWith('blob:')) URL.revokeObjectURL(activePdfUrl);
        activePdfUrl =
          typeof deck.pdfUrl === 'string' && deck.pdfUrl.startsWith('/api/decks/blob/')
            ? deck.pdfUrl
            : URL.createObjectURL(deck.pdfBlob);
        activePdfSlotRev = cacheKey;
      }
      if (activePdfRenderedKey !== renderKey) {
        activePdfRenderedKey = renderKey;
        // Recreate clean iframe src with page anchor so Chrome/Edge jumps immediately to exact page
        const targetSrc = `${activePdfUrl}#page=${pageNum}&toolbar=0&navpanes=0&scrollbar=0&view=Fit`;
        const fresh = document.createElement('iframe');
        fresh.id = 'deck-pdf-frame';
        fresh.title = 'PDF Presentation';
        fresh.src = targetSrc;
        els.deckPdfWrap.replaceChildren(fresh);
        els.deckPdfFrame = fresh;
      }
      els.deckPdfWrap.hidden = false;
      return;
    }

    if (deck.kind === 'pptx-slides' && Array.isArray(deck.slides) && deck.slides.length) {
      const safeIdx = Math.min(idx, deck.slides.length - 1);
      const slide = deck.slides[safeIdx];
      const total = deck.slides.length;
      els.pptxSession.textContent = ref.label || deck.fileName || 'MESSAGE PRESENTATION';
      els.pptxCounter.textContent = `${String(safeIdx + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
      els.pptxTitle.textContent = slide.title || `Slide ${safeIdx + 1}`;
      els.pptxBullets.innerHTML = (slide.bullets || [])
        .map((line) => `<li>${escapeHTML(line)}</li>`)
        .join('');

      if (isSafeDataImage(slide.imageDataUrl)) {
        els.pptxMediaImg.src = slide.imageDataUrl;
        els.pptxMedia.hidden = false;
        els.pptxBody.classList.add('has-media');
      } else {
        els.pptxMedia.hidden = true;
        els.pptxBody.classList.remove('has-media');
      }
      els.deckPptxWrap.hidden = false;
    }
  }

  const syncChannel = 'BroadcastChannel' in window ? new BroadcastChannel(CFG.channelName) : null;

  let lastMediaSync = null;
  let lastExplicitSeekMs = 0;

  function applyPendingSyncToVideo() {
    if (!lastMediaSync || !state.media || lastMediaSync.id !== state.media.id) return;
    const v = els.stageVideo;
    if (v.hidden) return;
    v.muted = true;
    v.loop = Boolean(state.media.loop);

    if (
      typeof lastMediaSync.currentTime === 'number' &&
      Number.isFinite(lastMediaSync.currentTime) &&
      v.readyState >= 1
    ) {
      const targetTime = Math.max(0, lastMediaSync.currentTime);
      const clampedTarget = Number.isFinite(v.duration) ? Math.min(v.duration, targetTime) : targetTime;
      const diff = clampedTarget - (v.currentTime || 0); // positive = video is behind audio
      const absDrift = Math.abs(diff);

      if (lastMediaSync.forceSeek) {
        if (!v.seeking) {
          lastMediaSync.forceSeek = false;
          lastExplicitSeekMs = Date.now();
          v.playbackRate = 1;
          if (absDrift > 0.08) {
            try { v.currentTime = clampedTarget; } catch {}
          }
        }
      } else if (!v.seeking && Date.now() - lastExplicitSeekMs > 1200) {
        if (absDrift > 0.85) {
          lastExplicitSeekMs = Date.now();
          v.playbackRate = 1;
          try { v.currentTime = clampedTarget; } catch {}
        } else if (!lastMediaSync.paused && absDrift > 0.18) {
          // Gentle playbackRate catch-up: zero decoder resets, zero black flashes!
          v.playbackRate = diff > 0 ? 1.05 : 0.95;
        } else if (v.playbackRate !== 1) {
          v.playbackRate = 1;
        }
      }
    }

    if (lastMediaSync.paused) {
      if (v.playbackRate !== 1) v.playbackRate = 1;
      if (!v.paused) v.pause();
    } else if (v.paused) {
      v.play().catch(() => {});
    }
  }

  async function renderLyricsCustomBg() {
    if (!els.lyricsCustomBg) return;
    const lyr = state.lyrics || {};
    const wantCustom = state.mode === 'lyrics' && (Boolean(lyr.customBg) || state.accent === 'custom');
    const dimVal =
      typeof lyr.bgDim === 'number' && Number.isFinite(lyr.bgDim)
        ? Math.max(0, Math.min(0.85, lyr.bgDim))
        : 0.4;
    if (els.lyricsBgScrim) {
      els.lyricsBgScrim.style.setProperty('--lyrics-bg-dim', String(dimVal));
    }

    if (!wantCustom) {
      document.body.removeAttribute('data-custom-bg');
      els.lyricsCustomBg.hidden = true;
      if (els.lyricsBgVideo && !els.lyricsBgVideo.paused) {
        els.lyricsBgVideo.pause();
      }
      // Free hardware video decoder memory if unused for 15s (prevents GPU exhaustion over 3-day camp)
      clearTimeout(lyricsBgReleaseTimer);
      lyricsBgReleaseTimer = setTimeout(() => {
        const stillUnused = !(state.mode === 'lyrics' && (Boolean((state.lyrics || {}).customBg) || state.accent === 'custom'));
        if (stillUnused && els.lyricsBgVideo && activeLyricsBgKey) {
          try {
            els.lyricsBgVideo.pause();
            els.lyricsBgVideo.removeAttribute('src');
            els.lyricsBgVideo.load();
          } catch {}
          if (activeLyricsBgUrl && activeLyricsBgUrl.startsWith('blob:')) {
            URL.revokeObjectURL(activeLyricsBgUrl);
          }
          activeLyricsBgUrl = null;
          activeLyricsBgKey = null;
        }
      }, 15000);
      return;
    }
    clearTimeout(lyricsBgReleaseTimer);

    const bgId = lyr.customBgId || LYRICS_BG_ID;
    const rev = lyr.customBgRev || 0;
    const key = `${bgId}:${rev}`;
    let item = mediaCache.get(key);
    if (!item && window.YI_MEDIA) {
      try {
        item = await window.YI_MEDIA.getMediaItem(bgId);
        if (item) setBoundedCache(mediaCache, key, item, MAX_MEDIA_CACHE);
      } catch {
        item = null;
      }
    }

    if (!item || (!item.mediaUrl && !item.blob)) {
      document.body.removeAttribute('data-custom-bg');
      els.lyricsCustomBg.hidden = true;
      return;
    }

    if (activeLyricsBgKey !== key) {
      if (activeLyricsBgUrl && activeLyricsBgUrl.startsWith('blob:')) {
        URL.revokeObjectURL(activeLyricsBgUrl);
      }
      activeLyricsBgUrl =
        typeof item.mediaUrl === 'string' && item.mediaUrl.startsWith('/api/media/blob/')
          ? item.mediaUrl
          : URL.createObjectURL(item.blob);
      activeLyricsBgKey = key;

      if (item.kind === 'video') {
        els.lyricsBgImg.hidden = true;
        els.lyricsBgImg.removeAttribute('src');
        els.lyricsBgVideo.hidden = false;
        els.lyricsBgVideo.muted = true;
        els.lyricsBgVideo.loop = true;
        els.lyricsBgVideo.src = activeLyricsBgUrl;
        els.lyricsBgVideo.load();
      } else {
        els.lyricsBgVideo.pause();
        els.lyricsBgVideo.removeAttribute('src');
        els.lyricsBgVideo.load();
        els.lyricsBgVideo.hidden = true;
        els.lyricsBgImg.src = activeLyricsBgUrl;
        els.lyricsBgImg.hidden = false;
      }
    }

    els.lyricsCustomBg.hidden = false;
    document.body.dataset.customBg = '1';

    if (item.kind === 'video' && els.lyricsBgVideo.paused) {
      els.lyricsBgVideo.muted = true;
      els.lyricsBgVideo.loop = true;
      els.lyricsBgVideo.play().catch(() => {});
    }
  }

  // Bulletproof auto-play & seamless loop handlers for Worship Lyrics motion video backgrounds
  if (els.lyricsBgVideo) {
    els.lyricsBgVideo.addEventListener('canplay', () => {
      if (state.mode === 'lyrics' && !els.lyricsBgVideo.hidden && els.lyricsBgVideo.paused) {
        els.lyricsBgVideo.muted = true;
        els.lyricsBgVideo.loop = true;
        els.lyricsBgVideo.play().catch(() => {});
      }
    });
    els.lyricsBgVideo.addEventListener('ended', () => {
      if (state.mode === 'lyrics' && !els.lyricsBgVideo.hidden) {
        els.lyricsBgVideo.currentTime = 0;
        els.lyricsBgVideo.muted = true;
        els.lyricsBgVideo.loop = true;
        els.lyricsBgVideo.play().catch(() => {});
      }
    });
    els.lyricsBgVideo.addEventListener('stalled', () => {
      if (state.mode === 'lyrics' && !els.lyricsBgVideo.hidden && els.lyricsBgVideo.paused) {
        els.lyricsBgVideo.play().catch(() => {});
      }
    });
    els.lyricsBgVideo.addEventListener('error', () => {
      // Fall back gracefully to poster motion backdrop if a video file is unreadable
      document.body.removeAttribute('data-custom-bg');
      if (els.lyricsCustomBg) els.lyricsCustomBg.hidden = true;
    });
  }

  async function renderMediaStage(autoPlay = false) {
    const m = state.media;
    if (!m || !m.id) return;

    const key = `${m.id}:${m.revision || 0}`;
    let item = mediaCache.get(key);
    if (!item && window.YI_MEDIA) {
      try {
        item = await window.YI_MEDIA.getMediaItem(m.id);
        if (item) setBoundedCache(mediaCache, key, item, MAX_MEDIA_CACHE);
      } catch {
        item = null;
      }
    }
    if (!item || (!item.mediaUrl && !item.blob)) return;

    const isFill = m.fit === 'cover';
    els.stageVideo.classList.toggle('is-fill', isFill);
    els.stageMediaImg.classList.toggle('is-fill', isFill);

    if (activeMediaKey !== key) {
      if (activeMediaUrl && activeMediaUrl.startsWith('blob:')) URL.revokeObjectURL(activeMediaUrl);
      activeMediaUrl =
        typeof item.mediaUrl === 'string' && item.mediaUrl.startsWith('/api/media/blob/')
          ? item.mediaUrl
          : URL.createObjectURL(item.blob);
      activeMediaKey = key;

      if (item.kind === 'video') {
        els.stageMediaImg.hidden = true;
        els.stageVideo.hidden = false;
        els.stageVideo.muted = true;
        els.stageVideo.src = activeMediaUrl;
        els.stageVideo.load();
      } else {
        els.stageVideo.pause();
        els.stageVideo.removeAttribute('src');
        els.stageVideo.load();
        els.stageVideo.hidden = true;
        els.stageMediaImg.src = activeMediaUrl;
        els.stageMediaImg.hidden = false;
      }
    }

    if (item.kind === 'video') {
      // Master audio runs inside the Control Console so LED Wall visuals NEVER get blocked by browser autoplay rules
      els.stageVideo.muted = true;
      els.stageVideo.loop = Boolean(m.loop);
      if (lastMediaSync && lastMediaSync.id === m.id) {
        applyPendingSyncToVideo();
      } else if (autoPlay) {
        els.stageVideo.play().catch(() => {});
      }
    }
  }

  function handleMediaCommand(cmd) {
    if (!cmd) return;
    const v = els.stageVideo;
    v.muted = true;
    if (cmd.action === 'play') {
      if (state.media && state.media.id) {
        lastMediaSync = {
          id: state.media.id,
          currentTime: typeof cmd.time === 'number' ? cmd.time : v.currentTime || 0,
          paused: false,
          forceSeek: typeof cmd.time === 'number',
        };
      }
      renderMediaStage(true);
    } else if (cmd.action === 'pause') {
      if (state.media && state.media.id) {
        lastMediaSync = { id: state.media.id, currentTime: v.currentTime || 0, paused: true, forceSeek: false };
      }
      v.pause();
    } else if (cmd.action === 'restart') {
      if (state.media && state.media.id) {
        lastMediaSync = { id: state.media.id, currentTime: 0, paused: false, forceSeek: true };
      }
      try { v.currentTime = 0; } catch {}
      renderMediaStage(true);
    } else if (cmd.action === 'seek' && typeof cmd.time === 'number') {
      if (state.media && state.media.id) {
        lastMediaSync = {
          id: state.media.id,
          currentTime: cmd.time,
          paused: lastMediaSync ? lastMediaSync.paused : v.paused,
          forceSeek: true,
        };
      }
      if (Number.isFinite(v.duration) && v.duration > 0) {
        v.currentTime = Math.max(0, Math.min(v.duration, cmd.time));
      }
    }
  }

  els.stageVideo.addEventListener('loadedmetadata', applyPendingSyncToVideo);
  els.stageVideo.addEventListener('canplay', applyPendingSyncToVideo);
  els.stageVideo.addEventListener('seeked', () => {
    if (lastMediaSync && lastMediaSync.forceSeek) {
      applyPendingSyncToVideo();
    }
  });
  els.stageVideo.addEventListener('stalled', () => {
    if (state.mode === 'media' && lastMediaSync && !lastMediaSync.paused && els.stageVideo.paused) {
      els.stageVideo.play().catch(() => {});
    }
  });

  function applyState(nextState) {
    const prevMode = state.mode;
    state = {
      ...DEFAULT_STATE,
      ...nextState,
      branding: { ...DEFAULT_BRANDING, ...(nextState.branding || {}) },
      countdown: { ...DEFAULT_STATE.countdown, ...(nextState.countdown || {}) },
      slate: { ...DEFAULT_STATE.slate, ...(nextState.slate || {}) },
      deck: { ...DEFAULT_STATE.deck, ...(nextState.deck || {}) },
      lyrics: { ...DEFAULT_STATE.lyrics, ...(nextState.lyrics || {}) },
      media: { ...DEFAULT_STATE.media, ...(nextState.media || {}) },
    };

    // Apply all editable branding, Hero, Scripture, Conversations & QR texts
    const b = state.branding;
    els.brand1.textContent = b.brandLine1;
    els.brand2.textContent = b.brandLine2;
    els.brand3.textContent = b.brandLine3;
    els.heroMmntm.textContent = b.themeOverline;
    els.heroSub.textContent = b.themeSub;
    renderHeroWordmark(b.heroTitle);
    els.heroVerseRef.textContent = b.verseRef;
    els.heroVenue.textContent = b.venue;
    els.heroLocation.textContent = b.location;
    els.heroDates.textContent = b.dates;
    els.heroDatesSub.textContent = b.datesSub;
    const sc = state.scriptureOverride && state.scriptureOverride.quote ? state.scriptureOverride : null;
    els.scriptureBadgeText.textContent = sc ? (sc.badge || 'SCRIPTURE READING') : b.scriptureBadge;
    els.scriptureQuote.textContent = sc ? sc.quote : b.scriptureQuote;
    els.scriptureRef.textContent = sc ? (sc.ref || '') : b.scriptureFooter;

    if (els.dimmerCurtain) {
      const br = typeof state.brightness === 'number' && Number.isFinite(state.brightness)
        ? Math.max(0.25, Math.min(1, state.brightness))
        : 1;
      els.dimmerCurtain.style.opacity = String(Math.round((1 - br) * 100) / 100);
    }

    const ts =
      typeof state.textScale === 'number' && Number.isFinite(state.textScale)
        ? Math.max(0.5, Math.min(1.8, state.textScale))
        : 1;
    document.body.style.setProperty('--text-scale', String(ts));
    applyStageFont(state.fontFamily || 'poster', state.customFont || '');
    els.qSessionLabel.textContent = b.convLabel;
    els.qPanelists.textContent = b.convPanelists;
    els.cornerQrTitle.textContent = b.qrTitle;
    els.cornerQrSub.textContent = b.qrSub;
    els.radarQrTitle.textContent = b.radarQrTitle;
    els.radarQrSub.textContent = b.radarQrSub;
    els.ltLabelText.textContent = b.noticeLabel || 'ANNOUNCEMENT';
    renderQrForUrl(b.qrUrl);
    updateClock();

    document.body.dataset.mode = state.mode;
    document.body.dataset.accent = state.accent || 'dual';
    const nextAspect = state.aspectRatio === '4:3' ? '4:3' : '16:9';
    if (document.body.dataset.aspect !== nextAspect) {
      document.body.dataset.aspect = nextAspect;
      requestAnimationFrame(resizeCanvas);
    }

    // Toggle active scene cleanly
    Object.entries(scenes).forEach(([key, el]) => {
      if (!el) return;
      el.classList.toggle('is-active', key === state.mode);
    });

    // Update Countdown copy
    els.cdKicker.textContent = state.countdown.heading || 'SESSION STARTING SOON';
    els.cdUpnext.textContent = state.countdown.upNext || '';
    els.cdUpnext.style.display = state.countdown.upNext ? 'block' : 'none';
    els.cdSub.textContent = state.countdown.sub || '';
    updateCountdownDisplay();

    // Update Session Slate copy
    els.slateDay.textContent = state.slate.day || 'YOUTH IGNITE 2026';
    els.slateKicker.textContent = state.slate.kicker || '';
    els.slateTitle.textContent = state.slate.title || 'UNSTOPPABLE';
    els.slateSpeaker.textContent = state.slate.speaker || '';
    els.slateNote.textContent = state.slate.note || '';

    // Update Conversations Q1–QN (supports custom edited questions!)
    if (state.questionData && state.questionData.text) {
      const qd = state.questionData;
      const numStr = String(qd.num || 1).padStart(2, '0');
      const totStr = String(qd.total || 6).padStart(2, '0');
      els.qBadge.textContent = `QUESTION ${numStr} OF ${totStr}`;
      els.qTopic.textContent = qd.tag || '';
      els.qText.textContent = qd.text;
      els.qText.classList.toggle('is-long', qd.text.length > 125);
    } else {
      const qIdx = Math.max(0, Math.min(CFG.conversationsQuestions.length - 1, state.questionIndex || 0));
      const q = CFG.conversationsQuestions[qIdx];
      els.qBadge.textContent = `QUESTION 0${q.num} OF 0${CFG.conversationsQuestions.length}`;
      els.qTopic.textContent = q.tag;
      els.qText.textContent = q.text;
      els.qText.classList.toggle('is-long', q.text.length > 125);
    }

    // Update Schedule Radar when entering schedule mode
    if (state.mode === 'schedule') {
      renderScheduleRadar();
    }

    // Update Message Presentation Deck when entering deck mode
    if (state.mode === 'deck') {
      renderDeckSlide();
    }

    // Update Worship Lyrics Display (with Instant / Smooth / Slow Fade transitions)
    const lyr = state.lyrics || {};
    const pos = lyr.position || 'upper';
    const trans = ['instant', 'smooth', 'slow'].includes(lyr.transition) ? lyr.transition : 'smooth';
    scenes.lyrics.dataset.pos = pos;
    scenes.lyrics.dataset.trans = trans;
    const hasLyricText = !lyr.cleared && Boolean(lyr.text && lyr.text.trim());
    const scale = typeof lyr.fontScale === 'number' && Number.isFinite(lyr.fontScale) ? lyr.fontScale : 1;
    els.lyricsText.style.setProperty('--lyrics-scale', String(scale));

    const commitLyricDom = () => {
      els.lyricsStage.classList.toggle('is-cleared', !hasLyricText);
      els.lyricsText.textContent = lyr.text || '';
      const lineCount = (lyr.text || '').split('\n').length;
      els.lyricsText.classList.toggle('is-dense', lineCount >= 6 || (lyr.text || '').length > 155);

      // Keep Verse / Chorus / Bridge labels strictly in the booth controller (never shown on LED Wall)
      if (els.lyricsSectionTag) {
        els.lyricsSectionTag.textContent = '';
        els.lyricsSectionTag.hidden = true;
      }

      if (lyr.songTitle && hasLyricText) {
        els.lyricsSongTitle.textContent = lyr.songTitle;
        els.lyricsSongArtist.textContent = lyr.songArtist || '';
        els.lyricsCredit.hidden = false;
      } else {
        els.lyricsCredit.hidden = true;
      }
    };

    const nextSwapKey = `${lyr.text || ''}|${lyr.section || ''}`;
    const shouldAnimateSwap =
      state.mode === 'lyrics' &&
      prevMode === 'lyrics' &&
      hasLyricText &&
      lastLyricSwapKey &&
      lastLyricSwapKey !== nextSwapKey &&
      trans !== 'instant';

    if (lyricSwapTimer) {
      clearTimeout(lyricSwapTimer);
      lyricSwapTimer = null;
    }

    if (shouldAnimateSwap) {
      const halfMs = trans === 'slow' ? 320 : 135;
      els.lyricsStage.classList.add('is-swapping');
      lyricSwapTimer = setTimeout(() => {
        lyricSwapTimer = null;
        commitLyricDom();
        requestAnimationFrame(() => {
          els.lyricsStage.classList.remove('is-swapping');
        });
      }, halfMs);
    } else {
      els.lyricsStage.classList.remove('is-swapping');
      commitLyricDom();
    }
    lastLyricSwapKey = hasLyricText ? nextSwapKey : '';

    // Update Custom Worship Lyrics Video/Image Background
    renderLyricsCustomBg();

    // Update Video / Image Media Stage (pause video cleanly and release GPU decoder when idle)
    if (state.mode === 'media') {
      clearTimeout(mediaReleaseTimer);
      renderMediaStage(false);
    } else {
      if (prevMode === 'media' && !els.stageVideo.paused) {
        els.stageVideo.pause();
      }
      if (activeMediaKey) {
        clearTimeout(mediaReleaseTimer);
        mediaReleaseTimer = setTimeout(() => {
          if (state.mode !== 'media' && activeMediaKey) {
            try {
              els.stageVideo.pause();
              els.stageVideo.removeAttribute('src');
              els.stageVideo.load();
            } catch {}
            if (activeMediaUrl && activeMediaUrl.startsWith('blob:')) {
              URL.revokeObjectURL(activeMediaUrl);
            }
            activeMediaUrl = null;
            activeMediaKey = null;
          }
        }, 15000);
      }
    }

    // Wake particle engine immediately if switching to a motion scene
    if (particleEngineReady) ensureParticleLoopState();

    // Overlays
    els.qrCorner.classList.toggle('is-visible', Boolean(state.showQR));

    const showNotice = Boolean(state.noticeVisible && state.noticeText && state.noticeText.trim());
    els.ltText.textContent = state.noticeText || '';
    els.lowerThird.classList.toggle('is-visible', showNotice);
    document.body.classList.toggle('has-notice', showNotice);
  }

  /* ========================================================================
     SYNC CHANNELS (BroadcastChannel + localStorage + postMessage)
     ======================================================================== */

  function purgeDeletedDeck(slotId) {
    if (!slotId) return;
    for (const k of Array.from(deckCache.keys())) {
      if (k.startsWith(slotId + ':')) deckCache.delete(k);
    }
    if (activePdfSlotRev && activePdfSlotRev.startsWith(slotId + ':')) {
      if (activePdfUrl && activePdfUrl.startsWith('blob:')) URL.revokeObjectURL(activePdfUrl);
      activePdfUrl = null;
      activePdfSlotRev = null;
      activePdfRenderedKey = null;
      els.deckPdfWrap.replaceChildren();
      els.deckPdfWrap.hidden = true;
    }
    if (state.deck && state.deck.slotId === slotId) {
      els.deckSlideImg.removeAttribute('src');
      els.deckImgWrap.hidden = true;
      els.deckPptxWrap.hidden = true;
    }
  }

  function purgeDeletedMedia(id) {
    if (!id) return;
    for (const k of Array.from(mediaCache.keys())) {
      if (k.startsWith(id + ':')) mediaCache.delete(k);
    }
    if (activeMediaKey && activeMediaKey.startsWith(id + ':')) {
      els.stageVideo.pause();
      els.stageVideo.removeAttribute('src');
      els.stageVideo.load();
      els.stageVideo.hidden = true;
      els.stageMediaImg.removeAttribute('src');
      els.stageMediaImg.hidden = true;
      if (activeMediaUrl && activeMediaUrl.startsWith('blob:')) URL.revokeObjectURL(activeMediaUrl);
      activeMediaUrl = null;
      activeMediaKey = null;
    }
    if (isLyricsBgId(id) && activeLyricsBgKey && activeLyricsBgKey.startsWith(id + ':')) {
      document.body.removeAttribute('data-custom-bg');
      if (els.lyricsCustomBg) els.lyricsCustomBg.hidden = true;
      if (els.lyricsBgVideo) {
        els.lyricsBgVideo.pause();
        els.lyricsBgVideo.removeAttribute('src');
        els.lyricsBgVideo.load();
        els.lyricsBgVideo.hidden = true;
      }
      if (els.lyricsBgImg) {
        els.lyricsBgImg.removeAttribute('src');
        els.lyricsBgImg.hidden = true;
      }
      if (activeLyricsBgUrl && activeLyricsBgUrl.startsWith('blob:')) {
        URL.revokeObjectURL(activeLyricsBgUrl);
      }
      activeLyricsBgUrl = null;
      activeLyricsBgKey = null;
    }
  }

  function closeExternalStageWindow() {
    if (isPreview) return;
    try {
      sendStageSignal('STAGE_CLOSED');
    } catch {}
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    } catch {}
    try {
      window.close();
    } catch {}
  }

  if (syncChannel) {
    syncChannel.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'CLOSE_STAGE') {
        closeExternalStageWindow();
      } else if (e.data && e.data.type === 'STAGE_STATE') {
        applyState(e.data.payload);
      } else if (e.data && e.data.type === 'DECK_PAYLOAD' && e.data.payload) {
        const d = e.data.payload;
        if (d.deck) setBoundedCache(deckCache, `${d.slotId}:${d.revision || 0}`, d.deck, MAX_DECK_CACHE);
        if (state.mode === 'deck') renderDeckSlide();
      } else if (e.data && e.data.type === 'DECK_DELETED' && e.data.payload) {
        purgeDeletedDeck(e.data.payload.slotId);
      } else if (e.data && e.data.type === 'MEDIA_PAYLOAD' && e.data.payload) {
        const m = e.data.payload;
        if (m.item) setBoundedCache(mediaCache, `${m.id}:${m.revision || 0}`, m.item, MAX_MEDIA_CACHE);
        if (isLyricsBgId(m.id)) {
          if (state.mode === 'lyrics') renderLyricsCustomBg();
        } else {
          if (typeof m.syncTime === 'number') {
            lastMediaSync = { id: m.id, currentTime: m.syncTime, paused: Boolean(m.syncPaused), forceSeek: true };
          }
          if (state.mode === 'media') renderMediaStage(Boolean(m.autoPlay));
        }
      } else if (e.data && e.data.type === 'MEDIA_SYNC' && e.data.payload) {
        lastMediaSync = { ...e.data.payload, forceSeek: Boolean(e.data.payload.forceSeek) };
        if (state.mode === 'media') {
          if (activeMediaKey !== `${lastMediaSync.id}:${state.media ? state.media.revision || 0 : 0}`) {
            renderMediaStage(!lastMediaSync.paused);
          } else {
            applyPendingSyncToVideo();
          }
        }
      } else if (e.data && e.data.type === 'MEDIA_DELETED' && e.data.payload) {
        purgeDeletedMedia(e.data.payload.id);
      } else if (e.data && e.data.type === 'MEDIA_CMD') {
        handleMediaCommand(e.data.payload);
      }
    });
  }

  window.addEventListener('storage', (e) => {
    if (e.key === 'yi2026_close_stage_ts' && e.newValue) {
      closeExternalStageWindow();
      return;
    }
    if (e.key === CFG.storageKey && e.newValue) {
      try {
        applyState(JSON.parse(e.newValue));
      } catch {
        // Ignore malformed storage payload
      }
    }
  });

  window.addEventListener('message', (e) => {
    if (!isTrustedOrigin(e.origin)) return;
    if (e.data && e.data.type === 'CLOSE_STAGE') {
      closeExternalStageWindow();
    } else if (e.data && e.data.type === 'STAGE_STATE') {
      applyState(e.data.payload);
    } else if (e.data && e.data.type === 'DECK_PAYLOAD' && e.data.payload) {
      const d = e.data.payload;
      if (d.deck) setBoundedCache(deckCache, `${d.slotId}:${d.revision || 0}`, d.deck, MAX_DECK_CACHE);
      if (state.mode === 'deck') renderDeckSlide();
    } else if (e.data && e.data.type === 'DECK_DELETED' && e.data.payload) {
      purgeDeletedDeck(e.data.payload.slotId);
    } else if (e.data && e.data.type === 'MEDIA_PAYLOAD' && e.data.payload) {
      const m = e.data.payload;
      if (m.item) setBoundedCache(mediaCache, `${m.id}:${m.revision || 0}`, m.item, MAX_MEDIA_CACHE);
      if (isLyricsBgId(m.id)) {
        if (state.mode === 'lyrics') renderLyricsCustomBg();
      } else {
        if (typeof m.syncTime === 'number') {
          lastMediaSync = { id: m.id, currentTime: m.syncTime, paused: Boolean(m.syncPaused), forceSeek: true };
        }
        if (state.mode === 'media') renderMediaStage(Boolean(m.autoPlay));
      }
    } else if (e.data && e.data.type === 'MEDIA_SYNC' && e.data.payload) {
      lastMediaSync = { ...e.data.payload, forceSeek: Boolean(e.data.payload.forceSeek) };
      if (state.mode === 'media') {
        if (activeMediaKey !== `${lastMediaSync.id}:${state.media ? state.media.revision || 0 : 0}`) {
          renderMediaStage(!lastMediaSync.paused);
        } else {
          applyPendingSyncToVideo();
        }
      }
    } else if (e.data && e.data.type === 'MEDIA_DELETED' && e.data.payload) {
      purgeDeletedMedia(e.data.payload.id);
    } else if (e.data && e.data.type === 'MEDIA_CMD') {
      handleMediaCommand(e.data.payload);
    }
  });

  // Notify console opener/parent immediately so offline sync & audio routing stay exact
  function sendStageSignal(type) {
    const msg = { type, isPreview };
    if (syncChannel && !isPreview) syncChannel.postMessage(msg);
    try {
      if (window.opener && !window.opener.closed) window.opener.postMessage(msg, targetOrigin);
      if (window.parent && window.parent !== window) window.parent.postMessage(msg, targetOrigin);
    } catch {}
  }

  function cleanupStageResources() {
    clearTimeout(mediaReleaseTimer);
    clearTimeout(lyricsBgReleaseTimer);
    if (activeMediaUrl && activeMediaUrl.startsWith('blob:')) {
      try { URL.revokeObjectURL(activeMediaUrl); } catch {}
    }
    if (activeLyricsBgUrl && activeLyricsBgUrl.startsWith('blob:')) {
      try { URL.revokeObjectURL(activeLyricsBgUrl); } catch {}
    }
    if (activePdfUrl && activePdfUrl.startsWith('blob:')) {
      try { URL.revokeObjectURL(activePdfUrl); } catch {}
    }
  }

  sendStageSignal('STAGE_READY');
  if (!isPreview) {
    setInterval(() => sendStageSignal('STAGE_HEARTBEAT'), 3000);
    window.addEventListener('pagehide', () => {
      cleanupStageResources();
      sendStageSignal('STAGE_CLOSED');
    });
    window.addEventListener('beforeunload', () => {
      cleanupStageResources();
      sendStageSignal('STAGE_CLOSED');
    });
  } else {
    window.addEventListener('pagehide', cleanupStageResources);
  }

  // Hydrate last saved stage state from local offline .exe disk storage if available
  if (window.YI_DESKTOP) {
    window.YI_DESKTOP.kvGet('stage_state').then((diskState) => {
      if (diskState && typeof diskState === 'object') {
        if (!state.updatedAt || (diskState.updatedAt && diskState.updatedAt >= state.updatedAt)) {
          applyState(diskState);
        }
      }
    });
  }

  // Register offline Service Worker only on hosted web (not local .exe server)
  if (
    'serviceWorker' in navigator &&
    location.protocol.startsWith('http') &&
    location.hostname !== '127.0.0.1' &&
    location.hostname !== 'localhost'
  ) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  /* ========================================================================
     ZERO-ALLOCATION 60FPS CINEMATIC DUOTONE PARTICLE ENGINE
     Pre-rendered glow sprites + smart rAF pause/resume for 3-day camp stability
     ======================================================================== */

  const stageCanvas = document.getElementById('stage-canvas');
  const canvas = document.getElementById('particle-canvas');
  const ctx = canvas.getContext('2d', { alpha: true });
  const particles = [];
  const PARTICLE_COUNT = isPreview ? 28 : 64;
  var particleEngineReady = false;
  let stageW = 1280;
  let stageH = 720;
  let particleRafId = 0;
  let lastParticleDrawTs = 0;

  function makeGlowSprite(rgbStr) {
    const s = document.createElement('canvas');
    s.width = 32;
    s.height = 32;
    const sc = s.getContext('2d');
    const g = sc.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, `rgba(${rgbStr}, 1)`);
    g.addColorStop(0.45, `rgba(${rgbStr}, 0.36)`);
    g.addColorStop(1, `rgba(${rgbStr}, 0)`);
    sc.fillStyle = g;
    sc.fillRect(0, 0, 32, 32);
    return s;
  }

  const spriteOrange = makeGlowSprite('255, 118, 36');
  const spriteCyan = makeGlowSprite('16, 206, 240');

  function getStageSize() {
    return {
      w: (stageCanvas && stageCanvas.clientWidth) || window.innerWidth || 1280,
      h: (stageCanvas && stageCanvas.clientHeight) || window.innerHeight || 720,
    };
  }

  function resizeCanvas() {
    const { w, h } = getStageSize();
    stageW = w;
    stageH = h;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function spawnParticle(initial = false) {
    const w = stageW;
    const h = stageH;
    const isOrange = Math.random() < 0.52;
    return {
      x: isOrange ? Math.random() * (w * 0.56) : w * 0.44 + Math.random() * (w * 0.56),
      y: initial ? Math.random() * h : h + 15 + Math.random() * 40,
      r: 0.9 + Math.random() * 2.4,
      vy: -(0.14 + Math.random() * 0.42),
      vx: (Math.random() - 0.5) * 0.22,
      alpha: 0.16 + Math.random() * 0.52,
      phase: Math.random() * Math.PI * 2,
      sprite: isOrange ? spriteOrange : spriteCyan,
    };
  }

  function initParticles() {
    particleEngineReady = true;
    resizeCanvas();
    particles.length = 0;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      particles.push(spawnParticle(true));
    }
    ensureParticleLoopState();
  }

  function shouldRunParticles() {
    if (document.hidden) return false;
    const coveredByCustomWorshipBg = state.mode === 'lyrics' && document.body.dataset.customBg === '1';
    return (
      state.mode !== 'blackout' &&
      state.mode !== 'media' &&
      state.mode !== 'deck' &&
      !coveredByCustomWorshipBg
    );
  }

  function ensureParticleLoopState() {
    if (shouldRunParticles()) {
      if (!particleRafId) {
        lastParticleDrawTs = 0;
        particleRafId = requestAnimationFrame(animateParticles);
      }
    } else if (particleRafId) {
      cancelAnimationFrame(particleRafId);
      particleRafId = 0;
      ctx.clearRect(0, 0, stageW, stageH);
    }
  }

  function animateParticles(ts) {
    if (!shouldRunParticles()) {
      particleRafId = 0;
      ctx.clearRect(0, 0, stageW, stageH);
      return;
    }

    // Throttle small console preview iframe to 30fps to save CPU while keeping external LED wall silky 60fps
    const minDelta = isPreview ? 32 : 14;
    if (!lastParticleDrawTs || ts - lastParticleDrawTs >= minDelta) {
      const dtScale = lastParticleDrawTs ? Math.min(2.5, (ts - lastParticleDrawTs) / 16.67) : 1;
      lastParticleDrawTs = ts;
      const w = stageW;
      const h = stageH;
      ctx.clearRect(0, 0, w, h);
      const speedMul = (state.accent === 'soaking' ? 0.48 : 1) * dtScale;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.y += p.vy * speedMul;
        p.x += (p.vx + Math.sin(ts * 0.0008 + p.phase) * 0.14) * speedMul;

        if (p.y < -20 || p.x < -30 || p.x > w + 30) {
          particles[i] = spawnParticle(false);
          continue;
        }

        const twinkle = 0.65 + 0.35 * Math.sin(ts * 0.002 + p.phase);
        const radius = p.r * 3.4;
        ctx.globalAlpha = p.alpha * twinkle;
        ctx.drawImage(p.sprite, p.x - radius, p.y - radius, radius * 2, radius * 2);
      }
      ctx.globalAlpha = 1;
    }

    particleRafId = requestAnimationFrame(animateParticles);
  }

  let resizeSyncTimer = null;
  window.addEventListener('resize', () => {
    resizeCanvas();
    if (!isPreview) {
      clearTimeout(resizeSyncTimer);
      resizeSyncTimer = setTimeout(() => sendStageSignal('STAGE_READY'), 350);
    }
  });
  document.addEventListener('visibilitychange', () => {
    ensureParticleLoopState();
    if (!document.hidden && !isPreview) {
      sendStageSignal('STAGE_READY');
    }
  });

  /* ========================================================================
     FULLSCREEN & AUTO-HIDE CURSOR (LED WALL POLISH)
     ======================================================================== */

  if (!isPreview) {
    // Keep external LED Wall screen awake continuously across a 3-day camp
    let wakeLockSentinel = null;
    const requestStageWakeLock = async () => {
      try {
        if ('wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLockSentinel) {
          wakeLockSentinel = await navigator.wakeLock.request('screen');
          wakeLockSentinel.addEventListener('release', () => {
            wakeLockSentinel = null;
          });
        }
      } catch {
        wakeLockSentinel = null;
      }
    };
    requestStageWakeLock();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') requestStageWakeLock();
    });
    window.addEventListener('pagehide', () => {
      try { if (wakeLockSentinel) wakeLockSentinel.release(); } catch {}
      wakeLockSentinel = null;
    });

    let cursorTimer = null;
    const showCursorBriefly = () => {
      document.body.classList.remove('hide-cursor');
      clearTimeout(cursorTimer);
      cursorTimer = setTimeout(() => {
        document.body.classList.add('hide-cursor');
      }, 2200);
    };

    window.addEventListener('mousemove', showCursorBriefly);
    showCursorBriefly();

    const toggleFullscreen = () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    };

    els.fsHint.addEventListener('click', toggleFullscreen);
    document.addEventListener('dblclick', toggleFullscreen);

    const isAutoFs = params.get('autofs') === '1';
    const syncFsHintVisibility = () => {
      const isNativeFs =
        Boolean(document.fullscreenElement) ||
        (window.innerHeight >= window.screen.height - 4 && window.innerWidth >= window.screen.width - 4);
      els.fsHint.classList.toggle('is-hidden', isAutoFs || isNativeFs);
    };

    syncFsHintVisibility();
    document.addEventListener('fullscreenchange', syncFsHintVisibility);
    window.addEventListener('resize', syncFsHintVisibility);

    setTimeout(() => {
      els.fsHint.classList.add('is-hidden');
    }, 5500);

    // Wireless Presentation Clicker Forwarding (Logitech / USB clickers when LED window has focus)
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      if (
        k === 'PageDown' ||
        k === 'PageUp' ||
        k === 'ArrowRight' ||
        k === 'ArrowLeft' ||
        k === '.' ||
        k === 'b' ||
        k === 'B'
      ) {
        e.preventDefault();
        const msg = { type: 'REMOTE_KEY', key: k };
        if (syncChannel) syncChannel.postMessage(msg);
        try {
          if (window.opener && !window.opener.closed) window.opener.postMessage(msg, targetOrigin);
        } catch {}
      }
    });
  }

  /* ========================================================================
     START
     ======================================================================== */

  initParticles();
  updateClock();
  renderScheduleRadar();
  applyState(state);

  setInterval(() => {
    updateClock();
    if (state.mode === 'countdown') {
      updateCountdownDisplay();
    }
  }, 250);

  setInterval(() => {
    if (state.mode === 'schedule') {
      renderScheduleRadar();
    }
  }, 30000);
})();
