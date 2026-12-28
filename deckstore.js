/* ==========================================================================
   YOUTH IGNITE 2026 — MESSAGE SLIDE DECK STORE (IndexedDB + Pure-JS PPTX)
   Persists PDFs, PNG/JPG slide sets, and PPTX decks offline (100+ MB capacity)
   ========================================================================== */

'use strict';

(function (global) {
  const DB_NAME = 'yi2026_message_decks_v1';
  const STORE_NAME = 'decks';

  /* ========================================================================
     SHARED DESKTOP DISK PERSISTENCE BRIDGE (Used when running offline .exe)
     ======================================================================== */

  let desktopProbePromise = null;

  function checkDesktopMode() {
    if (desktopProbePromise) return desktopProbePromise;
    if (location.hostname !== '127.0.0.1' && location.hostname !== 'localhost') {
      desktopProbePromise = Promise.resolve({ desktop: false, dataDir: '' });
      return desktopProbePromise;
    }
    desktopProbePromise = fetch('/api/health', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => ({
        desktop: Boolean(data && data.ok && data.desktop),
        dataDir: (data && data.dataDir) || '',
      }))
      .catch(() => ({ desktop: false, dataDir: '' }));
    return desktopProbePromise;
  }

  async function isDesktopMode() {
    const info = await checkDesktopMode();
    return info.desktop;
  }

  async function kvGet(key) {
    if (!(await isDesktopMode())) return null;
    try {
      const res = await fetch('/api/kv/' + encodeURIComponent(key), { cache: 'no-store' });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  function utf8ByteLength(str) {
    try {
      return new Blob([str]).size;
    } catch {
      return str.length * 3;
    }
  }

  async function kvSet(key, value, opts = {}) {
    if (!(await isDesktopMode())) return false;
    const bodyStr = JSON.stringify(value);
    const url = '/api/kv/' + encodeURIComponent(key);
    const useKeepalive = Boolean(opts && opts.keepalive) && utf8ByteLength(bodyStr) < 58000;
    const maxAttempts = useKeepalive ? 1 : 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: bodyStr,
          keepalive: useKeepalive,
        });
        if (res.ok) return true;
      } catch {
        // Retry briefly if local disk/antivirus momentarily locks file
      }
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
      }
    }
    return false;
  }

  async function saveAll(bundle) {
    if (!(await isDesktopMode())) return { ok: false, reason: 'not-desktop' };
    const bodyStr = JSON.stringify(bundle);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch('/api/save-all', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: bodyStr,
        });
        if (res.ok) {
          const data = await res.json().catch(() => ({ ok: true }));
          if (data && data.ok) return data;
        }
      } catch {
        // Retry briefly if antivirus/disk momentarily locks target file
      }
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 180 * (attempt + 1)));
      }
    }
    // Fallback: save individual keys if /api/save-all wasn't available
    try {
      const results = await Promise.all([
        bundle.songbook ? kvSet('songbook', bundle.songbook) : Promise.resolve(true),
        bundle.content ? kvSet('content', bundle.content) : Promise.resolve(true),
        bundle.lyrics_prefs ? kvSet('lyrics_prefs', bundle.lyrics_prefs) : Promise.resolve(true),
        bundle.stage_state ? kvSet('stage_state', bundle.stage_state) : Promise.resolve(true),
        bundle.save_meta ? kvSet('save_meta', bundle.save_meta) : Promise.resolve(true),
      ]);
      if (results.every(Boolean)) {
        return { ok: true, savedAt: Date.now(), fallback: true };
      }
    } catch {}
    return { ok: false, reason: 'disk-write-failed' };
  }

  function sendBeaconSaveAll(bundle) {
    try {
      if (location.hostname !== '127.0.0.1' && location.hostname !== 'localhost') return false;
      const bodyStr = JSON.stringify(bundle);
      if (navigator.sendBeacon && utf8ByteLength(bodyStr) < 60000) {
        const blob = new Blob([bodyStr], { type: 'application/json; charset=utf-8' });
        return navigator.sendBeacon('/api/save-all', blob);
      }
    } catch {}
    return false;
  }

  async function requestExit(saveConfirmed = true) {
    if (!(await isDesktopMode())) return false;
    try {
      const res = await fetch('/api/exit-app', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ saveConfirmed: Boolean(saveConfirmed) }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function pollConsoleCommand() {
    if (!(await isDesktopMode())) return null;
    try {
      const res = await fetch('/api/console-cmd', { cache: 'no-store' });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async function ackConsoleCommand(id, ok = true) {
    if (!(await isDesktopMode())) return false;
    try {
      const res = await fetch('/api/console-cmd-ack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ id: String(id || ''), ok: Boolean(ok) }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function listBackups() {
    if (!(await isDesktopMode())) return [];
    try {
      const res = await fetch('/api/backups', { cache: 'no-store' });
      if (!res.ok) return [];
      const arr = await res.json();
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  async function restoreBackup(id) {
    if (!(await isDesktopMode())) return null;
    try {
      const res = await fetch('/api/backups/restore/' + encodeURIComponent(id), {
        method: 'POST',
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async function launchStage() {
    if (!(await isDesktopMode())) return false;
    try {
      const res = await fetch('/api/launch-stage', { method: 'POST' });
      if (!res.ok) return false;
      const data = await res.json();
      return Boolean(data && data.ok);
    } catch {
      return false;
    }
  }

  async function closeStage() {
    if (!(await isDesktopMode())) return false;
    try {
      const res = await fetch('/api/close-stage', { method: 'POST' });
      if (!res.ok) return false;
      const data = await res.json();
      return Boolean(data && data.ok);
    } catch {
      return false;
    }
  }

  global.YI_DESKTOP = {
    checkDesktopMode,
    isDesktopMode,
    kvGet,
    kvSet,
    saveAll,
    sendBeaconSaveAll,
    requestExit,
    pollConsoleCommand,
    ackConsoleCommand,
    listBackups,
    restoreBackup,
    launchStage,
    closeStage,
  };

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'slotId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveDeck(deck) {
    if (await isDesktopMode()) {
      const safeSlot = encodeURIComponent(deck.slotId);
      const uploadedAt = deck.uploadedAt || Date.now();
      if (deck.kind === 'pdf' && deck.pdfBlob) {
        const blobRes = await fetch(`/api/decks/blob/${safeSlot}?mime=application%2Fpdf`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/pdf' },
          body: deck.pdfBlob,
        });
        if (!blobRes.ok) throw new Error('Could not save PDF file to disk.');
        const pdfUrl = `/api/decks/blob/${safeSlot}?mime=application%2Fpdf&rev=${uploadedAt}`;
        const meta = {
          slotId: deck.slotId,
          fileName: deck.fileName,
          kind: 'pdf',
          slideCount: deck.slideCount || 1,
          uploadedAt,
          converter: deck.converter || 'native-pdf',
          hasBlob: true,
          pdfUrl,
        };
        const metaRes = await fetch(`/api/decks/meta/${safeSlot}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify(meta),
        });
        if (!metaRes.ok) throw new Error('Could not save PDF metadata to disk.');
        return meta;
      }

      const slidesPayload = JSON.stringify({ slides: deck.slides || [] });
      const blobRes = await fetch(`/api/decks/blob/${safeSlot}?mime=application%2Fjson`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: slidesPayload,
      });
      if (!blobRes.ok) throw new Error('Could not save slides to disk.');
      const meta = {
        slotId: deck.slotId,
        fileName: deck.fileName,
        kind: deck.kind,
        slideCount: deck.slideCount || (deck.slides ? deck.slides.length : 0),
        uploadedAt,
        converter: deck.converter || null,
        hasSlidesBlob: true,
      };
      const metaRes = await fetch(`/api/decks/meta/${safeSlot}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(meta),
      });
      if (!metaRes.ok) throw new Error('Could not save slide deck metadata to disk.');
      return { ...meta, slides: deck.slides || [] };
    }

    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(deck);
      tx.oncomplete = () => resolve(deck);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getDeck(slotId) {
    if (await isDesktopMode()) {
      const safeSlot = encodeURIComponent(slotId);
      const metaRes = await fetch(`/api/decks/meta/${safeSlot}`, { cache: 'no-store' });
      if (!metaRes.ok) return null;
      const meta = await metaRes.json();
      if (!meta) return null;
      if (meta.kind === 'pdf') {
        meta.pdfUrl = `/api/decks/blob/${safeSlot}?mime=application%2Fpdf&rev=${meta.uploadedAt || 0}`;
        return meta;
      }
      const blobRes = await fetch(`/api/decks/blob/${safeSlot}`, { cache: 'no-store' });
      if (blobRes.ok) {
        const data = await blobRes.json();
        meta.slides = Array.isArray(data && data.slides) ? data.slides : [];
      } else if (!Array.isArray(meta.slides)) {
        meta.slides = [];
      }
      return meta;
    }

    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(slotId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function getAllDeckSummaries() {
    if (await isDesktopMode()) {
      const res = await fetch('/api/decks', { cache: 'no-store' });
      if (!res.ok) return [];
      const arr = await res.json();
      return (Array.isArray(arr) ? arr : []).map((d) => ({
        slotId: d.slotId,
        fileName: d.fileName,
        kind: d.kind,
        slideCount: d.slideCount || (d.slides ? d.slides.length : 0),
        uploadedAt: d.uploadedAt,
        converter: d.converter || null,
      }));
    }

    const db = await openDB();
    return new Promise((resolve, reject) => {
      const list = [];
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).openCursor();
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          const d = cursor.value;
          if (d) {
            list.push({
              slotId: d.slotId,
              fileName: d.fileName,
              kind: d.kind,
              slideCount: d.slideCount || (d.slides ? d.slides.length : 0),
              uploadedAt: d.uploadedAt,
              converter: d.converter || null,
            });
          }
          cursor.continue();
        } else {
          resolve(list);
        }
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function deleteDeck(slotId) {
    if (await isDesktopMode()) {
      const res = await fetch(`/api/decks/${encodeURIComponent(slotId)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not delete presentation file from disk.');
      return;
    }

    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(slotId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /* ========================================================================
     FAST PDF PAGE COUNT ESTIMATOR (Reads /Type /Page tokens from raw PDF bytes)
     ======================================================================== */

  async function estimatePdfPages(file) {
    try {
      const buf = await file.arrayBuffer();
      const text = new TextDecoder('latin1').decode(buf);
      const matches = text.match(/\/Type\s*\/Page\b(?!s)/g);
      return matches && matches.length > 0 ? matches.length : 1;
    } catch {
      return 1;
    }
  }

  /* ========================================================================
     PURE-JS ZERO-DEPENDENCY .PPTX UNZIPPER & SLIDE EXTRACTOR
     (Used as instant fallback when PowerPoint desktop COM isn't available)
     ======================================================================== */

  async function inflateRaw(compressedBytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Browser does not support DecompressionStream');
    }
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(compressedBytes);
    writer.close();
    const out = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(out);
  }

  const MAX_DECK_BYTES = 250 * 1024 * 1024;
  const MAX_ZIP_ENTRIES = 1500;
  const MAX_SLIDES = 200;
  const MAX_ENTRY_BYTES = 12 * 1024 * 1024;

  async function unzipEntries(arrayBuffer) {
    if (arrayBuffer.byteLength > MAX_DECK_BYTES) {
      throw new Error('File is too large (max 250 MB).');
    }
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);

    // Find End of Central Directory (0x06054b50)
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('Invalid PPTX archive');

    const totalEntries = Math.min(view.getUint16(eocd + 10, true), MAX_ZIP_ENTRIES);
    let offset = view.getUint32(eocd + 16, true);
    const entries = new Map();

    for (let i = 0; i < totalEntries; i++) {
      if (offset + 46 > bytes.length) break;
      if (view.getUint32(offset, true) !== 0x02014b50) break;
      const method = view.getUint16(offset + 10, true);
      const compSize = view.getUint32(offset + 20, true);
      const uncompSize = view.getUint32(offset + 24, true);
      const nameLen = view.getUint16(offset + 28, true);
      const extraLen = view.getUint16(offset + 30, true);
      const commentLen = view.getUint16(offset + 32, true);
      const localHeaderOff = view.getUint32(offset + 42, true);

      const name = new TextDecoder('utf-8').decode(
        bytes.subarray(offset + 46, offset + 46 + nameLen)
      );
      if (!name.includes('..') && uncompSize <= MAX_ENTRY_BYTES && compSize <= MAX_ENTRY_BYTES) {
        entries.set(name, { method, compSize, localHeaderOff });
      }
      offset += 46 + nameLen + extraLen + commentLen;
    }

    async function readEntry(name) {
      const meta = entries.get(name);
      if (!meta) return null;
      const lh = meta.localHeaderOff;
      if (lh + 30 > bytes.length) return null;
      const fnLen = view.getUint16(lh + 26, true);
      const exLen = view.getUint16(lh + 28, true);
      const dataStart = lh + 30 + fnLen + exLen;
      if (dataStart + meta.compSize > bytes.length) return null;
      const raw = bytes.subarray(dataStart, dataStart + meta.compSize);
      if (meta.method === 0) return raw;
      if (meta.method === 8) {
        const out = await inflateRaw(raw);
        if (out.byteLength > MAX_ENTRY_BYTES) return null;
        return out;
      }
      return null;
    }

    return { entries, readEntry };
  }

  function guessImageMime(path) {
    const ext = path.split('.').pop().toLowerCase();
    if (ext === 'png') return 'image/png';
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'gif') return 'image/gif';
    if (ext === 'webp') return 'image/webp';
    return null;
  }

  function uint8ToDataUrl(u8, mime) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return `data:${mime};base64,${btoa(bin)}`;
  }

  async function extractPptxInBrowser(file) {
    const buf = await file.arrayBuffer();
    const { entries, readEntry } = await unzipEntries(buf);

    const slideNames = Array.from(entries.keys())
      .filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)[1]);
        const nb = Number(b.match(/slide(\d+)\.xml/i)[1]);
        return na - nb;
      })
      .slice(0, MAX_SLIDES);

    if (!slideNames.length) {
      throw new Error('No slides found inside PPTX file.');
    }

    const parser = new DOMParser();
    const slides = [];

    for (let i = 0; i < slideNames.length; i++) {
      const sName = slideNames[i];
      const xmlBytes = await readEntry(sName);
      const xmlStr = new TextDecoder('utf-8').decode(xmlBytes);
      const doc = parser.parseFromString(xmlStr, 'application/xml');

      // Extract paragraphs preserving line grouping
      const paragraphs = [];
      const pNodes = doc.getElementsByTagNameNS('*', 'p');
      for (const p of pNodes) {
        const tNodes = p.getElementsByTagNameNS('*', 't');
        let line = '';
        for (const t of tNodes) line += t.textContent || '';
        const trimmed = line.trim();
        if (trimmed) paragraphs.push(trimmed);
      }

      // Check slide relationships for embedded images
      let imageDataUrl = null;
      const relPath = sName.replace('ppt/slides/', 'ppt/slides/_rels/') + '.rels';
      const relBytes = await readEntry(relPath);
      if (relBytes) {
        const relStr = new TextDecoder('utf-8').decode(relBytes);
        const relDoc = parser.parseFromString(relStr, 'application/xml');
        const rels = relDoc.getElementsByTagName('Relationship');
        for (const r of rels) {
          const type = r.getAttribute('Type') || '';
          const target = r.getAttribute('Target') || '';
          if (type.includes('/image') && /\.(png|jpe?g|webp|gif)$/i.test(target) && !target.includes('..')) {
            const resolved = target.replace(/^\.\.\//, 'ppt/');
            const mime = guessImageMime(resolved);
            const imgBytes = mime ? await readEntry(resolved) : null;
            if (imgBytes && mime) {
              imageDataUrl = uint8ToDataUrl(imgBytes, mime);
              break;
            }
          }
        }
      }

      const title = paragraphs[0] || `Slide ${i + 1}`;
      const bullets = paragraphs.slice(1);
      slides.push({
        index: i + 1,
        title,
        bullets,
        imageDataUrl,
      });
    }

    return slides;
  }

  /* ========================================================================
     TRY NATIVE WINDOWS .EXE POWERPOINT CONVERTER (1920x1080 EXACT SLIDES)
     ======================================================================== */

  async function tryDesktopPptConvert(file) {
    // Only attempt when running on local 127.0.0.1 (.exe embedded server)
    if (location.hostname !== '127.0.0.1' && location.hostname !== 'localhost') {
      return null;
    }
    try {
      const res = await fetch('/api/convert-ppt?name=' + encodeURIComponent(file.name), {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data && data.ok && Array.isArray(data.slides) && data.slides.length > 0) {
        return data.slides;
      }
      return null;
    } catch {
      return null;
    }
  }

  /* ========================================================================
     UNIFIED UPLOAD PROCESSOR (PDF, PPTX/PPT, OR MULTIPLE SLIDE IMAGES)
     ======================================================================== */

  async function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(file);
    });
  }

  async function processUploadedFiles(slotId, fileList, onStatus) {
    const files = Array.from(fileList || []);
    if (!files.length) throw new Error('No files selected');

    const status = typeof onStatus === 'function' ? onStatus : () => {};

    // Case 1: Image slides (PNG / JPG / WEBP)
    const imageFiles = files.filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f.name));
    if (imageFiles.length === files.length) {
      status(`Importing ${imageFiles.length} slide image(s)...`);
      imageFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      const slides = [];
      for (let i = 0; i < imageFiles.length; i++) {
        slides.push(await readFileAsDataUrl(imageFiles[i]));
      }
      const deck = {
        slotId,
        fileName:
          imageFiles.length === 1
            ? imageFiles[0].name
            : `${imageFiles.length} Slide Images (${imageFiles[0].name} …)`,
        kind: 'images',
        slides,
        slideCount: slides.length,
        uploadedAt: Date.now(),
        converter: 'image-deck',
      };
      await saveDeck(deck);
      return deck;
    }

    const primary = files[0];
    if (primary.size > MAX_DECK_BYTES) {
      throw new Error('Presentation file exceeds the 250 MB safety limit.');
    }
    const lower = primary.name.toLowerCase();

    // Case 2: PDF Deck
    if (lower.endsWith('.pdf')) {
      status('Loading PDF presentation...');
      const pageCount = await estimatePdfPages(primary);
      const deck = {
        slotId,
        fileName: primary.name,
        kind: 'pdf',
        pdfBlob: primary,
        slideCount: pageCount,
        uploadedAt: Date.now(),
        converter: 'native-pdf',
      };
      await saveDeck(deck);
      return deck;
    }

    // Case 3: PowerPoint (.pptx or .ppt)
    if (lower.endsWith('.pptx') || lower.endsWith('.ppt')) {
      status('Checking native PowerPoint 1080p converter...');
      const convertedPngs = await tryDesktopPptConvert(primary);
      if (convertedPngs) {
        const deck = {
          slotId,
          fileName: primary.name,
          kind: 'images',
          slides: convertedPngs,
          slideCount: convertedPngs.length,
          uploadedAt: Date.now(),
          converter: 'powerpoint-1080p',
        };
        await saveDeck(deck);
        return deck;
      }

      if (lower.endsWith('.ppt')) {
        throw new Error(
          'Legacy .ppt files require PowerPoint installed on the offline .exe laptop. Please save the deck as .pptx or PDF in PowerPoint/Canva and upload again!'
        );
      }

      status('Extracting slides from PPTX in-browser...');
      const extracted = await extractPptxInBrowser(primary);
      const deck = {
        slotId,
        fileName: primary.name,
        kind: 'pptx-slides',
        slides: extracted,
        slideCount: extracted.length,
        uploadedAt: Date.now(),
        converter: 'browser-pptx',
      };
      await saveDeck(deck);
      return deck;
    }

    throw new Error('Please upload a PDF (.pdf), PowerPoint (.pptx / .ppt), or slide images (.png, .jpg).');
  }

  global.YI_DECKS = {
    saveDeck,
    getDeck,
    getAllDeckSummaries,
    deleteDeck,
    processUploadedFiles,
  };
})(window);
