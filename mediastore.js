/* ==========================================================================
   YOUTH IGNITE 2026 — OFFLINE VIDEO & IMAGE MEDIA STORE (IndexedDB)
   Stores HD MP4/WEBM/MOV videos and PNG/JPG/GIF/WEBP images locally offline
   ========================================================================== */

'use strict';

(function (global) {
  const DB_NAME = 'yi2026_media_library_v1';
  const STORE_NAME = 'media';

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function isDesktop() {
    return Boolean(global.YI_DESKTOP && (await global.YI_DESKTOP.isDesktopMode()));
  }

  async function saveMediaItem(item) {
    if (await isDesktop()) {
      const safeId = encodeURIComponent(item.id);
      const mime = item.mimeType || (item.kind === 'video' ? 'video/mp4' : 'image/png');
      const uploadedAt = item.uploadedAt || Date.now();

      const blobRes = await fetch(`/api/media/blob/${safeId}?mime=${encodeURIComponent(mime)}`, {
        method: 'POST',
        headers: { 'Content-Type': mime },
        body: item.blob,
      });
      if (!blobRes.ok) throw new Error('Could not save media file to disk.');

      const mediaUrl = `/api/media/blob/${safeId}?mime=${encodeURIComponent(mime)}&rev=${uploadedAt}`;
      const meta = {
        id: item.id,
        name: item.name,
        subtitle: item.subtitle || '',
        kind: item.kind,
        fileName: item.fileName,
        mimeType: mime,
        size: item.size || 0,
        duration: item.duration || 0,
        thumbUrl: item.thumbUrl || null,
        isSlot: Boolean(item.isSlot),
        uploadedAt,
        mediaUrl,
      };
      const metaRes = await fetch(`/api/media/meta/${safeId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(meta),
      });
      if (!metaRes.ok) throw new Error('Could not save media metadata to disk.');
      return meta;
    }

    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = () => resolve(item);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getMediaItem(id) {
    if (await isDesktop()) {
      const safeId = encodeURIComponent(id);
      const res = await fetch(`/api/media/meta/${safeId}`, { cache: 'no-store' });
      if (!res.ok) return null;
      const meta = await res.json();
      if (!meta) return null;
      const mime = meta.mimeType || (meta.kind === 'video' ? 'video/mp4' : 'image/png');
      meta.mediaUrl = `/api/media/blob/${safeId}?mime=${encodeURIComponent(mime)}&rev=${meta.uploadedAt || 0}`;
      return meta;
    }

    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function getAllMediaSummaries() {
    if (await isDesktop()) {
      const res = await fetch('/api/media', { cache: 'no-store' });
      if (!res.ok) return [];
      const arr = await res.json();
      return (Array.isArray(arr) ? arr : []).map((m) => ({
        id: m.id,
        name: m.name,
        subtitle: m.subtitle || '',
        kind: m.kind,
        fileName: m.fileName,
        mimeType: m.mimeType,
        size: m.size || 0,
        duration: m.duration || 0,
        thumbUrl: m.thumbUrl || null,
        isSlot: Boolean(m.isSlot),
        uploadedAt: m.uploadedAt || 0,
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
          const m = cursor.value;
          if (m) {
            list.push({
              id: m.id,
              name: m.name,
              subtitle: m.subtitle || '',
              kind: m.kind, // 'video' | 'image'
              fileName: m.fileName,
              mimeType: m.mimeType,
              size: m.size || 0,
              duration: m.duration || 0,
              thumbUrl: m.thumbUrl || null,
              isSlot: Boolean(m.isSlot),
              uploadedAt: m.uploadedAt || 0,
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

  async function removeMediaItem(id) {
    if (await isDesktop()) {
      const res = await fetch(`/api/media/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not delete media file from disk.');
      return;
    }

    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function formatBytes(bytes) {
    if (!bytes) return '';
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function extractVideoMetaAndThumb(file) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const vid = document.createElement('video');
      vid.muted = true;
      vid.preload = 'metadata';
      vid.src = url;

      let settled = false;
      const done = (duration, thumbUrl) => {
        if (settled) return;
        settled = true;
        try {
          vid.pause();
          vid.removeAttribute('src');
          vid.load();
        } catch {}
        URL.revokeObjectURL(url);
        resolve({ duration: Number.isFinite(duration) ? duration : 0, thumbUrl });
      };

      const timeout = setTimeout(() => done(vid.duration || 0, null), 4500);

      vid.onloadedmetadata = () => {
        const seekTo = vid.duration > 1.5 ? Math.min(1.5, vid.duration * 0.15) : 0;
        try {
          vid.currentTime = seekTo;
        } catch {
          clearTimeout(timeout);
          done(vid.duration || 0, null);
        }
      };

      vid.onseeked = () => {
        clearTimeout(timeout);
        try {
          const w = 320;
          const h = vid.videoWidth ? Math.round((vid.videoHeight / vid.videoWidth) * w) : 180;
          const c = document.createElement('canvas');
          c.width = w;
          c.height = Math.max(90, h);
          c.getContext('2d').drawImage(vid, 0, 0, c.width, c.height);
          done(vid.duration || 0, c.toDataURL('image/jpeg', 0.72));
        } catch {
          done(vid.duration || 0, null);
        }
      };

      vid.onerror = () => {
        clearTimeout(timeout);
        done(0, null);
      };
    });
  }

  function createImageThumb(file) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const w = 320;
          const h = img.width ? Math.round((img.height / img.width) * w) : 180;
          const c = document.createElement('canvas');
          c.width = w;
          c.height = Math.max(90, Math.min(260, h));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          URL.revokeObjectURL(url);
          resolve(c.toDataURL('image/jpeg', 0.78));
        } catch {
          URL.revokeObjectURL(url);
          resolve(null);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    });
  }

  const MAX_VIDEO_BYTES = 1024 * 1024 * 1024; // 1 GB
  const MAX_IMAGE_BYTES = 50 * 1024 * 1024; // 50 MB

  function detectMediaKind(file) {
    const type = (file.type || '').toLowerCase();
    const name = (file.name || '').toLowerCase();
    if (type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv|ogg)$/i.test(name)) {
      return 'video';
    }
    // Block SVG uploads to prevent embedded script injection
    if (type === 'image/svg+xml' || /\.svg$/i.test(name)) {
      return null;
    }
    if (type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(name)) {
      return 'image';
    }
    return null;
  }

  async function ingestMediaFile(file, opts = {}) {
    const kind = detectMediaKind(file);
    if (!kind) {
      throw new Error(`Unsupported file "${file.name}". Please upload MP4/WEBM/MOV videos or PNG/JPG/GIF/WEBP images.`);
    }
    if (kind === 'video' && file.size > MAX_VIDEO_BYTES) {
      throw new Error(`Video "${file.name}" exceeds the 1 GB limit.`);
    }
    if (kind === 'image' && file.size > MAX_IMAGE_BYTES) {
      throw new Error(`Image "${file.name}" exceeds the 50 MB limit.`);
    }

    let duration = 0;
    let thumbUrl = null;
    if (kind === 'video') {
      const meta = await extractVideoMetaAndThumb(file);
      duration = meta.duration;
      thumbUrl = meta.thumbUrl;
    } else {
      thumbUrl = await createImageThumb(file);
    }

    const baseName = file.name.replace(/\.[^.]+$/, '');
    const item = {
      id: opts.id || 'media-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
      name: opts.name || baseName,
      subtitle: opts.subtitle || '',
      kind,
      fileName: file.name,
      mimeType: file.type || (kind === 'video' ? 'video/mp4' : 'image/png'),
      size: file.size || 0,
      duration,
      thumbUrl,
      blob: file,
      isSlot: Boolean(opts.isSlot),
      uploadedAt: Date.now(),
    };

    const saved = await saveMediaItem(item);
    // In desktop .exe mode, return lightweight disk metadata (mediaUrl) without keeping multi-hundred-MB blob in RAM
    return saved || item;
  }

  global.YI_MEDIA = {
    saveMediaItem,
    getMediaItem,
    getAllMediaSummaries,
    deleteMediaItem: removeMediaItem,
    ingestMediaFile,
    formatBytes,
  };
})(window);
