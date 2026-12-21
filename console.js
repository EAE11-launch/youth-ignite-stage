/* ==========================================================================
   YOUTH IGNITE 2026 — MEDIA BOOTH CONTROL CONSOLE ENGINE
   Drives both the Live 16:9 Preview Iframe and External Fullscreen Stage Window
   ========================================================================== */

'use strict';

(function () {
  const CFG = window.YI_STAGE_CONFIG;
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel(CFG.channelName) : null;
  let stagePopup = null;
  let activeSlateFilter = 'all';
  let lastNonBlackoutMode = 'hero';

  const DEFAULT_STATE = {
    mode: 'hero',
    accent: 'dual',
    showQR: true,
    noticeVisible: false,
    noticeText: '',
    countdown: {
      heading: 'SESSION STARTING SOON',
      upNext: 'OPENING SESSION — UNSTOPPABLE GOD',
      sub: 'Please find your seats and prepare your hearts',
      durationSec: 300,
      remainingSec: 300,
      running: false,
      endAtMs: null,
    },
    slate: CFG.slates[1],
    questionIndex: 0,
    deck: {
      slotId: null,
      slideIndex: 0,
      label: '',
      revision: 0,
    },
    updatedAt: Date.now(),
  };

  let state = loadState();
  let deckSummaries = new Map();
  let activeLoadedDeck = null;
  let pendingUploadSlotId = null;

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
      };
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  const els = {
    previewIframe: document.getElementById('stage-preview'),
    btnLaunch: document.getElementById('btn-launch-stage'),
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
    slideJumpInput: document.getElementById('slide-jump-input'),
    slideTotalLabel: document.getElementById('slide-total-label'),
    thumbStrip: document.getElementById('thumb-strip'),
  };

  /* ========================================================================
     BROADCAST STATE TO STAGE DISPLAY & LIVE PREVIEW
     ======================================================================== */

  function publishState() {
    state.updatedAt = Date.now();
    try {
      localStorage.setItem(CFG.storageKey, JSON.stringify(state));
    } catch {
      // Ignore storage quota issues
    }
    const packet = { type: 'STAGE_STATE', payload: state };
    if (channel) channel.postMessage(packet);
    if (els.previewIframe && els.previewIframe.contentWindow) {
      els.previewIframe.contentWindow.postMessage(packet, '*');
    }
    if (stagePopup && !stagePopup.closed) {
      stagePopup.postMessage(packet, '*');
    }
    syncConsoleUI();
  }

  function setMode(mode, accent = null) {
    if (mode !== 'blackout') {
      lastNonBlackoutMode = mode;
    }
    state.mode = mode;
    if (accent) state.accent = accent;
    publishState();
  }

  /* ========================================================================
     RENDER DYNAMIC CONSOLE DECKS
     ======================================================================== */

  function renderSlates() {
    const filtered =
      activeSlateFilter === 'all'
        ? CFG.slates
        : CFG.slates.filter((s) => s.day === activeSlateFilter || s.day === 'All Days');

    els.slatesGrid.innerHTML = filtered
      .map((s) => {
        const isLive = state.mode === 'slate' && state.slate && state.slate.id === s.id;
        return `
          <button type="button" class="slate-btn ${isLive ? 'is-live' : ''}" data-slate-id="${s.id}" data-accent="${s.accent}">
            <span class="sb-meta"><span>${s.day}</span><span>${s.time}</span></span>
            <strong class="sb-title">${s.title}</strong>
            <span class="sb-speaker">${s.speaker}</span>
          </button>
        `;
      })
      .join('');

    els.slatesGrid.querySelectorAll('.slate-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slate = CFG.slates.find((s) => s.id === btn.dataset.slateId);
        if (!slate) return;
        state.slate = slate;
        state.accent = slate.accent || 'dual';
        setMode('slate', state.accent);
      });
    });
  }

  function renderQuestions() {
    els.questionsGrid.innerHTML = CFG.conversationsQuestions
      .map((q, idx) => {
        const isLive = state.mode === 'question' && state.questionIndex === idx;
        return `
          <button type="button" class="q-cue-btn ${isLive ? 'is-live' : ''}" data-q-idx="${idx}">
            <span class="q-cue-num">${q.num}</span>
            <span>
              <span class="q-cue-tag">QUESTION 0${q.num} · ${q.tag}</span>
              <span class="q-cue-text">${q.text}</span>
            </span>
          </button>
        `;
      })
      .join('');

    els.questionsGrid.querySelectorAll('.q-cue-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.questionIndex = Number(btn.dataset.qIdx);
        setMode('question', 'dual');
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

    els.quickNotices.innerHTML = CFG.quickNotices
      .map(
        (txt) => `<button type="button" class="qn-btn">${txt}</button>`
      )
      .join('');

    els.quickNotices.querySelectorAll('.qn-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        els.noticeInput.value = btn.textContent;
        state.noticeText = btn.textContent;
        state.noticeVisible = true;
        publishState();
      });
    });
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
    const packet = { type: 'DECK_PAYLOAD', payload: { slotId, deck, revision } };
    if (channel) channel.postMessage(packet);
    if (els.previewIframe && els.previewIframe.contentWindow) {
      els.previewIframe.contentWindow.postMessage(packet, '*');
    }
    if (stagePopup && !stagePopup.closed) {
      stagePopup.postMessage(packet, '*');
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
  }

  async function selectSlotForPresenter(slotId, goLive = false) {
    if (!window.YI_DECKS) return;
    const deck = await window.YI_DECKS.getDeck(slotId);
    if (!deck) return;
    const slotMeta = CFG.messageSlots.find((s) => s.id === slotId);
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
    const slotMeta = CFG.messageSlots.find((s) => s.id === deck.slotId);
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
            <img class="thumb-img" src="${src}" alt="Slide ${i + 1}" loading="lazy" />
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

  function renderMessageSlots() {
    if (!els.msgSlotsGrid) return;
    els.msgSlotsGrid.innerHTML = CFG.messageSlots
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
                <span class="ms-day">${slot.day}</span>
                <span class="ms-pill ${sum ? 'is-ready' : ''}">${badgeText}</span>
              </div>
              <div class="ms-session">${slot.session}</div>
              <div class="ms-speaker">${slot.speaker}</div>
              ${sum ? `<div class="ms-file" title="${sum.fileName}">📄 ${sum.fileName}</div>` : ''}
            </div>
            <div class="ms-actions">
              ${
                sum
                  ? `<button type="button" class="btn-go" data-present-slot="${slot.id}">Present</button>
                     <button type="button" class="btn-soft" data-upload-slot="${slot.id}">Replace</button>
                     <button type="button" class="btn-soft" data-delete-slot="${slot.id}">Clear</button>`
                  : `<button type="button" class="btn-soft" data-upload-slot="${slot.id}">Upload PDF / PPT / Slides</button>`
              }
            </div>
          </div>
        `;
      })
      .join('');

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
      btn.addEventListener('click', async () => {
        const sid = btn.dataset.deleteSlot;
        await window.YI_DECKS.deleteDeck(sid);
        if (activeLoadedDeck && activeLoadedDeck.slotId === sid) {
          activeLoadedDeck = null;
          renderPresenterBar();
        }
        if (state.mode === 'deck' && state.deck.slotId === sid) {
          setMode('hero', 'dual');
        }
        await refreshDeckSummaries();
        showMsgStatus('Slot cleared.', false);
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
     SYNC CONSOLE UI HIGHLIGHTS
     ======================================================================== */

  function syncConsoleUI() {
    const isBlackout = state.mode === 'blackout';
    els.btnBlackout.classList.toggle('is-on', isBlackout);
    els.btnBlackout.setAttribute('aria-pressed', String(isBlackout));

    els.btnToggleQr.classList.toggle('is-on', Boolean(state.showQR));
    els.btnToggleQr.setAttribute('aria-pressed', String(Boolean(state.showQR)));

    els.onAirBadge.classList.toggle('is-blackout', isBlackout);
    els.onAirText.textContent = isBlackout ? 'BLACKOUT ACTIVE' : 'LIVE ON LED WALL';

    const modeLabels = {
      hero: 'UNSTOPPABLE HERO',
      countdown: 'COUNTDOWN TIMER',
      slate: `SLATE: ${(state.slate && state.slate.title) || ''}`,
      question: `CONVERSATIONS Q${(state.questionIndex || 0) + 1}`,
      scripture: 'MATTHEW 28:19–20',
      schedule: 'LIVE SCHEDULE RADAR',
      ambient: state.accent === 'soaking' ? 'SOAKING MOTION' : 'WORSHIP MOTION',
      deck: `SLIDES: ${(state.deck && state.deck.label) || 'PRESENTATION'} (#${(state.deck ? state.deck.slideIndex : 0) + 1})`,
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
    // Launch clean external LED Wall window
    els.btnLaunch.addEventListener('click', () => {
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

    // Ensure preview iframe receives fresh state once loaded
    els.previewIframe.addEventListener('load', () => {
      publishState();
    });

    // Respond immediately when stage popup or preview iframe reports ready (guarantees file:// offline sync)
    window.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'STAGE_READY') {
        if (activeLoadedDeck && state.deck && state.deck.slotId === activeLoadedDeck.slotId) {
          broadcastDeckPayload(state.deck.slotId, activeLoadedDeck, state.deck.revision);
        }
        publishState();
      }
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

    els.slideJumpInput.addEventListener('change', () => {
      const page = Number(els.slideJumpInput.value);
      if (Number.isFinite(page) && page >= 1) {
        goToSlide(page - 1, true);
      }
    });

    // Register offline Service Worker when served over HTTPS/HTTP
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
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
      const convSlate = CFG.slates.find((s) => s.id === 'd3-conv');
      if (convSlate) {
        state.slate = convSlate;
        setMode('slate', 'dual');
      }
    });

    els.btnQPrev.addEventListener('click', () => {
      const len = CFG.conversationsQuestions.length;
      state.questionIndex = (state.questionIndex - 1 + len) % len;
      setMode('question', 'dual');
    });

    els.btnQNext.addEventListener('click', () => {
      const len = CFG.conversationsQuestions.length;
      state.questionIndex = (state.questionIndex + 1) % len;
      setMode('question', 'dual');
    });

    // Backdrops
    els.backdropBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.backdrop;
        if (k === 'hero') setMode('hero', 'dual');
        else if (k === 'schedule') setMode('schedule', 'dual');
        else if (k === 'scripture') setMode('scripture', 'dual');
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

    // Keyboard Shortcuts (ignored while typing inside inputs)
    window.addEventListener('keydown', (e) => {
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
      if (key === 'l') {
        setMode('hero', 'dual');
      } else if (key === 'b') {
        els.btnBlackout.click();
      } else if (key === 'q') {
        els.btnToggleQr.click();
      } else if (key >= '1' && key <= '6') {
        state.questionIndex = Number(key) - 1;
        setMode('question', 'dual');
      }
    });
  }

  /* ========================================================================
     INIT
     ======================================================================== */

  els.cdHeading.value = state.countdown.heading;
  els.cdUpNext.value = state.countdown.upNext;
  els.cdSub.value = state.countdown.sub;
  els.noticeInput.value = state.noticeText;

  renderSlates();
  renderQuestions();
  renderPresets();
  bindEvents();
  refreshDeckSummaries().then(() => {
    if (state.deck && state.deck.slotId && deckSummaries.has(state.deck.slotId)) {
      selectSlotForPresenter(state.deck.slotId, false);
    }
  });
  publishState();

  setInterval(updateConsoleTimerReadout, 250);
})();
