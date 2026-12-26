/* ==========================================================================
   MINIMAL ISO/IEC 18004 QR CODE SVG GENERATOR (Byte Mode, Error Level M)
   100% Offline, Zero Dependencies — Renders crisp scannable SVG QR codes
   Supports Versions 1 to 10 (up to 213 UTF-8 bytes for short & long URLs)
   ========================================================================== */

'use strict';

(function (global) {
  // GF(256) exp/log tables with primitive polynomial 0x11d
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeRemainder(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      rem.copyWithin(0, 1);
      rem[ecCount - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecCount; j++) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  // Version specs for Error Correction Level M (ISO/IEC 18004 Table 9):
  // g1/d1 = Group 1 blocks & data bytes/block, g2/d2 = Group 2 blocks & data bytes/block
  const VERSIONS_M = [
    null,
    { v: 1,  size: 21, dataBytes: 16,  ecPerBlock: 10, g1: 1, d1: 16, g2: 0, d2: 0,  align: [] },
    { v: 2,  size: 25, dataBytes: 28,  ecPerBlock: 16, g1: 1, d1: 28, g2: 0, d2: 0,  align: [6, 18] },
    { v: 3,  size: 29, dataBytes: 44,  ecPerBlock: 26, g1: 1, d1: 44, g2: 0, d2: 0,  align: [6, 22] },
    { v: 4,  size: 33, dataBytes: 64,  ecPerBlock: 18, g1: 2, d1: 32, g2: 0, d2: 0,  align: [6, 26] },
    { v: 5,  size: 37, dataBytes: 86,  ecPerBlock: 24, g1: 2, d1: 43, g2: 0, d2: 0,  align: [6, 30] },
    { v: 6,  size: 41, dataBytes: 108, ecPerBlock: 16, g1: 4, d1: 27, g2: 0, d2: 0,  align: [6, 34] },
    { v: 7,  size: 45, dataBytes: 124, ecPerBlock: 18, g1: 4, d1: 31, g2: 0, d2: 0,  align: [6, 22, 38] },
    { v: 8,  size: 49, dataBytes: 154, ecPerBlock: 22, g1: 2, d1: 38, g2: 2, d2: 39, align: [6, 24, 42] },
    { v: 9,  size: 53, dataBytes: 182, ecPerBlock: 22, g1: 3, d1: 36, g2: 2, d2: 37, align: [6, 26, 46] },
    { v: 10, size: 57, dataBytes: 216, ecPerBlock: 26, g1: 4, d1: 43, g2: 1, d2: 44, align: [6, 28, 50] },
  ];

  // Compute exact 18-bit BCH(18,6) version info for versions >= 7
  function versionInfoBits(v) {
    let d = v << 12;
    for (let i = 5; i >= 0; i--) {
      if (d & (1 << (i + 12))) d ^= 0x1f25 << i;
    }
    return (v << 12) | d;
  }

  // Precomputed 15-bit format strings for EC Level M (00) + Masks 0..7
  const FORMAT_M = [
    0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0,
  ];

  function encodeByteData(text) {
    const bytes = new TextEncoder().encode(text);
    let spec = null;
    for (let v = 1; v < VERSIONS_M.length; v++) {
      // Byte mode overhead: 4-bit mode + (8-bit for V1-9, 16-bit for V10+)
      const headerBytes = v >= 10 ? 3 : 2;
      if (bytes.length + headerBytes <= VERSIONS_M[v].dataBytes) {
        spec = VERSIONS_M[v];
        break;
      }
    }
    if (!spec) throw new Error('QR payload exceeds supported length');

    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, spec.v >= 10 ? 16 : 8);
    for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

    const capacityBits = spec.dataBytes * 8;
    const termLen = Math.min(4, capacityBits - bits.length);
    pushBits(0, termLen);
    while (bits.length % 8 !== 0) bits.push(0);

    const data = new Uint8Array(spec.dataBytes);
    let idx = 0;
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      data[idx++] = b;
    }
    const pads = [0xec, 0x11];
    let p = 0;
    while (idx < spec.dataBytes) {
      data[idx++] = pads[p++ & 1];
    }

    // Split into Group 1 and Group 2 RS blocks
    const dataBlocks = [];
    const ecBlocks = [];
    let off = 0;
    for (let b = 0; b < spec.g1; b++) {
      const slice = data.subarray(off, off + spec.d1);
      off += spec.d1;
      dataBlocks.push(slice);
      ecBlocks.push(rsComputeRemainder(slice, spec.ecPerBlock));
    }
    for (let b = 0; b < spec.g2; b++) {
      const slice = data.subarray(off, off + spec.d2);
      off += spec.d2;
      dataBlocks.push(slice);
      ecBlocks.push(rsComputeRemainder(slice, spec.ecPerBlock));
    }

    // Interleave data codewords across variable-length blocks, then EC codewords
    const finalBytes = [];
    const maxDataLen = Math.max(spec.d1, spec.d2);
    for (let i = 0; i < maxDataLen; i++) {
      for (let b = 0; b < dataBlocks.length; b++) {
        if (i < dataBlocks[b].length) finalBytes.push(dataBlocks[b][i]);
      }
    }
    for (let i = 0; i < spec.ecPerBlock; i++) {
      for (let b = 0; b < ecBlocks.length; b++) finalBytes.push(ecBlocks[b][i]);
    }

    return { spec, codewords: finalBytes };
  }

  function buildMatrix(text) {
    const { spec, codewords } = encodeByteData(text);
    const n = spec.size;
    const modules = Array.from({ length: n }, () => new Int8Array(n)); // 0=light, 1=dark
    const isFunc = Array.from({ length: n }, () => new Uint8Array(n));

    const setFunc = (r, c, dark) => {
      if (r >= 0 && r < n && c >= 0 && c < n) {
        modules[r][c] = dark ? 1 : 0;
        isFunc[r][c] = 1;
      }
    };

    // Finder patterns + separators
    const drawFinder = (top, left) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = top + dr;
          const c = left + dc;
          if (r < 0 || r >= n || c < 0 || c >= n) continue;
          const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
          const dark = dist !== 2 && dist !== 4;
          setFunc(r, c, dark);
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, n - 7);
    drawFinder(n - 7, 0);

    // Alignment patterns
    if (spec.align.length) {
      for (const rCenter of spec.align) {
        for (const cCenter of spec.align) {
          if (
            (rCenter === 6 && cCenter === 6) ||
            (rCenter === 6 && cCenter === n - 7) ||
            (rCenter === n - 7 && cCenter === 6)
          ) {
            continue;
          }
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              const dist = Math.max(Math.abs(dr), Math.abs(dc));
              setFunc(rCenter + dr, cCenter + dc, dist !== 1);
            }
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < n - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // Reserve format information areas + dark module
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        isFunc[8][i] = 1;
        isFunc[i][8] = 1;
      }
    }
    for (let i = n - 8; i < n; i++) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
    setFunc(n - 8, 8, true);

    // Version information blocks for Version 7+ (ISO/IEC 18004 Section 7.10)
    if (spec.v >= 7) {
      const vBits = versionInfoBits(spec.v);
      for (let i = 0; i < 18; i++) {
        const dark = ((vBits >>> i) & 1) === 1;
        const r = Math.floor(i / 3);
        const c = n - 11 + (i % 3);
        setFunc(r, c, dark);
        setFunc(c, r, dark);
      }
    }

    // Place data bits in zig-zag columns
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    for (let right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < n; vert++) {
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          const upward = ((right + 1) & 2) === 0;
          const r = upward ? n - 1 - vert : vert;
          if (!isFunc[r][c]) {
            let dark = 0;
            if (bitIdx < totalBits) {
              dark = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            modules[r][c] = dark;
          }
        }
      }
    }

    // Choose best mask (0..7) using penalty score
    const maskFn = [
      (r, c) => (r + c) % 2 === 0,
      (r) => r % 2 === 0,
      (_, c) => c % 3 === 0,
      (r, c) => (r + c) % 3 === 0,
      (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
      (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
      (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
      (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
    ];

    const applyMaskAndFormat = (maskIdx) => {
      const grid = modules.map((row) => Int8Array.from(row));
      const fn = maskFn[maskIdx];
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (!isFunc[r][c] && fn(r, c)) grid[r][c] ^= 1;
        }
      }
      const fmt = FORMAT_M[maskIdx];
      // Place 15 format bits (MSB = bit 14)
      for (let i = 0; i <= 5; i++) grid[8][i] = (fmt >>> (14 - i)) & 1;
      grid[8][7] = (fmt >>> 8) & 1;
      grid[8][8] = (fmt >>> 7) & 1;
      grid[7][8] = (fmt >>> 6) & 1;
      for (let i = 9; i < 15; i++) grid[14 - i][8] = (fmt >>> (14 - i)) & 1;

      for (let i = 0; i < 8; i++) grid[8][n - 1 - i] = (fmt >>> i) & 1;
      for (let i = 8; i < 15; i++) grid[n - 15 + i][8] = (fmt >>> i) & 1;
      return grid;
    };

    const calcPenalty = (grid) => {
      let pen = 0;
      for (let r = 0; r < n; r++) {
        let run = 1;
        for (let c = 1; c < n; c++) {
          if (grid[r][c] === grid[r][c - 1]) {
            run++;
            if (run === 5) pen += 3;
            else if (run > 5) pen += 1;
          } else run = 1;
        }
      }
      for (let c = 0; c < n; c++) {
        let run = 1;
        for (let r = 1; r < n; r++) {
          if (grid[r][c] === grid[r - 1][c]) {
            run++;
            if (run === 5) pen += 3;
            else if (run > 5) pen += 1;
          } else run = 1;
        }
      }
      for (let r = 0; r < n - 1; r++) {
        for (let c = 0; c < n - 1; c++) {
          const sum =
            grid[r][c] + grid[r][c + 1] + grid[r + 1][c] + grid[r + 1][c + 1];
          if (sum === 0 || sum === 4) pen += 3;
        }
      }
      return pen;
    };

    let bestGrid = null;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      const candidate = applyMaskAndFormat(m);
      const score = calcPenalty(candidate);
      if (score < bestScore) {
        bestScore = score;
        bestGrid = candidate;
      }
    }

    return { size: n, grid: bestGrid };
  }

  function escapeXmlAttr(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeHexColor(val, fallback) {
    return /^#[0-9a-fA-F]{3,8}$/.test(String(val || '')) ? val : fallback;
  }

  function renderQRCodeSVG(text, opts = {}) {
    const { size, grid } = buildMatrix(text);
    const border = opts.border ?? 2;
    const fg = safeHexColor(opts.fg, '#05070A');
    const bg = safeHexColor(opts.bg, '#FFFFFF');
    const dim = size + border * 2;
    const parts = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (grid[r][c]) {
          parts.push(`M${c + border},${r + border}h1v1h-1z`);
        }
      }
    }
    return `<svg viewBox="0 0 ${dim} ${dim}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" role="img" aria-label="QR Code for ${escapeXmlAttr(text)}"><rect width="${dim}" height="${dim}" fill="${bg}"/><path d="${parts.join('')}" fill="${fg}"/></svg>`;
  }

  global.YI_QR = { renderSVG: renderQRCodeSVG };
})(window);
