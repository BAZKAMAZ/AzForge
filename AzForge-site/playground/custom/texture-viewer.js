/* ==========================================================================
   Texture Viewer & Pixel/Layer Editor for AzForge Playground
   Formats: .png, .jpg/.jpeg, .bmp, .tga (uncompressed & RLE, 8/16/24/32-bit),
            .webp, .gif, .ico
   ========================================================================== */
(function (root, factory) {
  var mod = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = mod;
  }
  if (root) {
    root.AzTextureCodec = mod;
    if (root.AzCustomEditors && typeof document !== "undefined") {
      mod._registerEditor(root);
    }
  }
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this), function () {
  "use strict";

  var IMAGE_EXTS = {
    ".png": true, ".jpg": true, ".jpeg": true, ".bmp": true,
    ".tga": true, ".webp": true, ".gif": true, ".ico": true
  };
  var UNDO_LIMIT = 30;
  var MAX_DIM = 8192;

  function toU8(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    return new Uint8Array(0);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function isPow2(n) {
    return n > 0 && (n & (n - 1)) === 0;
  }

  /* ---------- TGA Decoder (types 1,2,3,9,10,11; 8/15/16/24/32 bpp) ---------- */
  function readTgaSample(src, off, bpp, isGray, cmap, cmOff, cmBpp) {
    if (cmap) {
      var idx = (bpp === 16 ? (src[off] | (src[off + 1] << 8)) : src[off]) - cmOff;
      var step = Math.ceil(cmBpp / 8);
      var co = idx * step;
      if (idx < 0 || co + step > cmap.length) return [0, 0, 0, 255];
      return readTgaSample(cmap, co, cmBpp, false, null, 0, 0);
    }
    if (isGray) {
      var g = src[off];
      var ga = bpp === 16 ? src[off + 1] : 255;
      return [g, g, g, ga];
    }
    if (bpp === 32) {
      return [src[off + 2], src[off + 1], src[off], src[off + 3]];
    }
    if (bpp === 24) {
      return [src[off + 2], src[off + 1], src[off], 255];
    }
    if (bpp === 16 || bpp === 15) {
      var v = src[off] | (src[off + 1] << 8);
      var r5 = (v >> 10) & 0x1F;
      var g5 = (v >> 5) & 0x1F;
      var b5 = v & 0x1F;
      var a1 = bpp === 16 ? ((v & 0x8000) ? 255 : 0) : 255;
      return [(r5 << 3) | (r5 >> 2), (g5 << 3) | (g5 >> 2), (b5 << 3) | (b5 >> 2), a1];
    }
    var mono = src[off];
    return [mono, mono, mono, 255];
  }

  function decodeTga(input) {
    var u8 = toU8(input);
    if (u8.length < 18) throw new Error("TGA header too short");
    var idLen = u8[0];
    var cmType = u8[1];
    var imgType = u8[2];
    var cmFirst = u8[3] | (u8[4] << 8);
    var cmLen = u8[5] | (u8[6] << 8);
    var cmBpp = u8[7];
    var w = u8[12] | (u8[13] << 8);
    var h = u8[14] | (u8[15] << 8);
    var bpp = u8[16];
    var desc = u8[17];

    if (w <= 0 || h <= 0 || w > MAX_DIM || h > MAX_DIM) {
      throw new Error("Invalid TGA dimensions: " + w + "x" + h);
    }
    var isRle = imgType === 9 || imgType === 10 || imgType === 11;
    var baseType = isRle ? (imgType - 8) : imgType;
    if (baseType !== 1 && baseType !== 2 && baseType !== 3) {
      throw new Error("Unsupported TGA image type: " + imgType);
    }
    var bytesPerPx = Math.ceil(bpp / 8);
    if (bytesPerPx < 1 || bytesPerPx > 4) {
      throw new Error("Unsupported TGA bpp: " + bpp);
    }

    var pos = 18 + idLen;
    var cmap = null;
    if (cmType === 1 && cmLen > 0) {
      var cmBytes = cmLen * Math.ceil(cmBpp / 8);
      if (pos + cmBytes > u8.length) throw new Error("Truncated TGA colormap");
      cmap = u8.subarray(pos, pos + cmBytes);
      pos += cmBytes;
    }

    var totalPx = w * h;
    var isGray = baseType === 3;
    var useCmap = baseType === 1 ? cmap : null;
    var flipX = (desc & 0x10) !== 0;
    var topDown = (desc & 0x20) !== 0;
    var rgba = new Uint8Array(totalPx * 4);
    var hasAlpha16 = bpp === 16 && (desc & 0x0F) > 0;

    function putPx(index, sample) {
      var sy = Math.floor(index / w);
      var sx = index - sy * w;
      var dx = flipX ? (w - 1 - sx) : sx;
      var dy = topDown ? sy : (h - 1 - sy);
      var di = (dy * w + dx) * 4;
      rgba[di] = sample[0];
      rgba[di + 1] = sample[1];
      rgba[di + 2] = sample[2];
      rgba[di + 3] = (bpp === 16 && !isGray && !hasAlpha16) ? 255 : sample[3];
    }

    var px = 0;
    if (!isRle) {
      for (; px < totalPx && pos + bytesPerPx <= u8.length; px++) {
        putPx(px, readTgaSample(u8, pos, bpp, isGray, useCmap, cmFirst, cmBpp));
        pos += bytesPerPx;
      }
    } else {
      while (px < totalPx && pos < u8.length) {
        var hdr = u8[pos++];
        var run = (hdr & 0x7F) + 1;
        if (hdr & 0x80) {
          if (pos + bytesPerPx > u8.length) break;
          var s = readTgaSample(u8, pos, bpp, isGray, useCmap, cmFirst, cmBpp);
          pos += bytesPerPx;
          for (var r = 0; r < run && px < totalPx; r++, px++) putPx(px, s);
        } else {
          for (var k = 0; k < run && px < totalPx && pos + bytesPerPx <= u8.length; k++, px++) {
            putPx(px, readTgaSample(u8, pos, bpp, isGray, useCmap, cmFirst, cmBpp));
            pos += bytesPerPx;
          }
        }
      }
    }

    return {
      width: w,
      height: h,
      rgba: rgba,
      bpp: bpp,
      rle: isRle,
      topDown: topDown,
      format: "TGA" + (isRle ? " RLE" : "") + " " + bpp + "bpp"
    };
  }

  function hasTransparency(rgba) {
    for (var i = 3; i < rgba.length; i += 4) {
      if (rgba[i] < 255) return true;
    }
    return false;
  }

  /* ---------- TGA Encoder (24/32-bit uncompressed or RLE) ---------- */
  function encodeTga(width, height, rgba, opts) {
    opts = opts || {};
    var useAlpha = opts.alpha != null ? !!opts.alpha : hasTransparency(rgba);
    var useRle = opts.rle != null ? !!opts.rle : true;
    var bpp = useAlpha ? 32 : 24;
    var step = useAlpha ? 4 : 3;

    var hdr = new Uint8Array(18);
    hdr[2] = useRle ? 10 : 2;
    hdr[12] = width & 0xFF;
    hdr[13] = (width >> 8) & 0xFF;
    hdr[14] = height & 0xFF;
    hdr[15] = (height >> 8) & 0xFF;
    hdr[16] = bpp;
    hdr[17] = useAlpha ? 8 : 0; // bottom-up origin, matches standard game TGAs

    if (!useRle) {
      var out = new Uint8Array(18 + width * height * step);
      out.set(hdr, 0);
      var p = 18;
      for (var y = height - 1; y >= 0; y--) {
        for (var x = 0; x < width; x++) {
          var si = (y * width + x) * 4;
          out[p++] = rgba[si + 2];
          out[p++] = rgba[si + 1];
          out[p++] = rgba[si];
          if (useAlpha) out[p++] = rgba[si + 3];
        }
      }
      return out;
    }

    var chunks = [hdr];
    var totalLen = 18;
    function samePx(rowOff, a, b) {
      var ia = rowOff + a * 4;
      var ib = rowOff + b * 4;
      return rgba[ia] === rgba[ib] && rgba[ia + 1] === rgba[ib + 1] &&
        rgba[ia + 2] === rgba[ib + 2] && (!useAlpha || rgba[ia + 3] === rgba[ib + 3]);
    }
    for (var ry = height - 1; ry >= 0; ry--) {
      var rowOff = ry * width * 4;
      var rx = 0;
      var rowBuf = new Uint8Array(width * (step + 1) + 2);
      var rp = 0;
      while (rx < width) {
        var runStart = rx;
        if (rx + 1 < width && samePx(rowOff, rx, rx + 1)) {
          var rLen = 2;
          while (rx + rLen < width && rLen < 128 && samePx(rowOff, rx, rx + rLen)) rLen++;
          rowBuf[rp++] = 0x80 | (rLen - 1);
          var ri = rowOff + rx * 4;
          rowBuf[rp++] = rgba[ri + 2];
          rowBuf[rp++] = rgba[ri + 1];
          rowBuf[rp++] = rgba[ri];
          if (useAlpha) rowBuf[rp++] = rgba[ri + 3];
          rx += rLen;
        } else {
          var rawLen = 1;
          while (rx + rawLen < width && rawLen < 128) {
            if (rx + rawLen + 1 < width && samePx(rowOff, rx + rawLen, rx + rawLen + 1)) break;
            rawLen++;
          }
          rowBuf[rp++] = rawLen - 1;
          for (var k = 0; k < rawLen; k++) {
            var ki = rowOff + (runStart + k) * 4;
            rowBuf[rp++] = rgba[ki + 2];
            rowBuf[rp++] = rgba[ki + 1];
            rowBuf[rp++] = rgba[ki];
            if (useAlpha) rowBuf[rp++] = rgba[ki + 3];
          }
          rx += rawLen;
        }
      }
      var slice = rowBuf.subarray(0, rp);
      chunks.push(slice);
      totalLen += rp;
    }
    var rleOut = new Uint8Array(totalLen);
    var cur = 0;
    for (var c = 0; c < chunks.length; c++) {
      rleOut.set(chunks[c], cur);
      cur += chunks[c].length;
    }
    return rleOut;
  }

  /* ---------- BMP Encoder (24/32-bit uncompressed BI_RGB) ---------- */
  function encodeBmp(width, height, rgba, forceAlpha) {
    var useAlpha = forceAlpha != null ? !!forceAlpha : hasTransparency(rgba);
    var bpp = useAlpha ? 32 : 24;
    var rowStride = useAlpha ? (width * 4) : ((width * 3 + 3) & ~3);
    var imgBytes = rowStride * height;
    var fileSize = 54 + imgBytes;
    var out = new Uint8Array(fileSize);
    var dv = new DataView(out.buffer);
    out[0] = 0x42; out[1] = 0x4D; // "BM"
    dv.setUint32(2, fileSize, true);
    dv.setUint32(10, 54, true);
    dv.setUint32(14, 40, true);
    dv.setInt32(18, width, true);
    dv.setInt32(22, height, true); // bottom-up
    dv.setUint16(26, 1, true);
    dv.setUint16(28, bpp, true);
    dv.setUint32(30, 0, true); // BI_RGB
    dv.setUint32(34, imgBytes, true);
    dv.setInt32(38, 2835, true);
    dv.setInt32(42, 2835, true);

    for (var y = 0; y < height; y++) {
      var dstRow = 54 + (height - 1 - y) * rowStride;
      var srcRow = y * width * 4;
      for (var x = 0; x < width; x++) {
        var si = srcRow + x * 4;
        var di = dstRow + x * (useAlpha ? 4 : 3);
        out[di] = rgba[si + 2];
        out[di + 1] = rgba[si + 1];
        out[di + 2] = rgba[si];
        if (useAlpha) out[di + 3] = rgba[si + 3];
      }
    }
    return out;
  }

  /* ---------- Pure Pixel / Layer Operations (also unit-testable) ---------- */
  function compositeLayers(layers, w, h, dst) {
    var len = w * h * 4;
    var out = (dst && dst.length === len) ? dst : new Uint8Array(len);
    out.fill(0);
    for (var li = 0; li < layers.length; li++) {
      var layer = layers[li];
      if (!layer || !layer.visible || !layer.pixels || layer.pixels.length !== len) continue;
      var op = clamp(layer.opacity == null ? 1 : layer.opacity, 0, 1);
      if (op <= 0) continue;
      var src = layer.pixels;
      for (var i = 0; i < len; i += 4) {
        var sa = (src[i + 3] / 255) * op;
        if (sa <= 0) continue;
        var da = out[i + 3] / 255;
        if (sa >= 0.9999 || da <= 0) {
          out[i] = src[i];
          out[i + 1] = src[i + 1];
          out[i + 2] = src[i + 2];
          out[i + 3] = Math.round(sa * 255);
        } else {
          var oa = sa + da * (1 - sa);
          out[i] = Math.round((src[i] * sa + out[i] * da * (1 - sa)) / oa);
          out[i + 1] = Math.round((src[i + 1] * sa + out[i + 1] * da * (1 - sa)) / oa);
          out[i + 2] = Math.round((src[i + 2] * sa + out[i + 2] * da * (1 - sa)) / oa);
          out[i + 3] = Math.round(oa * 255);
        }
      }
    }
    return out;
  }

  function floodFillRgba(pixels, w, h, sx, sy, fillRgba, bounds) {
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) return false;
    var bx0 = bounds ? Math.max(0, bounds.x) : 0;
    var by0 = bounds ? Math.max(0, bounds.y) : 0;
    var bx1 = bounds ? Math.min(w, bounds.x + bounds.w) : w;
    var by1 = bounds ? Math.min(h, bounds.y + bounds.h) : h;
    if (sx < bx0 || sy < by0 || sx >= bx1 || sy >= by1) return false;

    var si = (sy * w + sx) * 4;
    var tr = pixels[si], tg = pixels[si + 1], tb = pixels[si + 2], ta = pixels[si + 3];
    var fr = fillRgba[0], fg = fillRgba[1], fb = fillRgba[2], fa = fillRgba[3];
    if (tr === fr && tg === fg && tb === fb && ta === fa) return false;

    var visited = new Uint8Array(w * h);
    var stack = [sx, sy];
    visited[sy * w + sx] = 1;
    while (stack.length) {
      var y = stack.pop();
      var x = stack.pop();
      var i = (y * w + x) * 4;
      pixels[i] = fr; pixels[i + 1] = fg; pixels[i + 2] = fb; pixels[i + 3] = fa;

      if (x - 1 >= bx0 && !visited[y * w + x - 1]) {
        var il = i - 4;
        if (pixels[il] === tr && pixels[il + 1] === tg && pixels[il + 2] === tb && pixels[il + 3] === ta) {
          visited[y * w + x - 1] = 1; stack.push(x - 1, y);
        }
      }
      if (x + 1 < bx1 && !visited[y * w + x + 1]) {
        var ir = i + 4;
        if (pixels[ir] === tr && pixels[ir + 1] === tg && pixels[ir + 2] === tb && pixels[ir + 3] === ta) {
          visited[y * w + x + 1] = 1; stack.push(x + 1, y);
        }
      }
      if (y - 1 >= by0 && !visited[(y - 1) * w + x]) {
        var iu = i - w * 4;
        if (pixels[iu] === tr && pixels[iu + 1] === tg && pixels[iu + 2] === tb && pixels[iu + 3] === ta) {
          visited[(y - 1) * w + x] = 1; stack.push(x, y - 1);
        }
      }
      if (y + 1 < by1 && !visited[(y + 1) * w + x]) {
        var id = i + w * 4;
        if (pixels[id] === tr && pixels[id + 1] === tg && pixels[id + 2] === tb && pixels[id + 3] === ta) {
          visited[(y + 1) * w + x] = 1; stack.push(x, y + 1);
        }
      }
    }
    return true;
  }

  function flipPixelsH(src, w, h) {
    var out = new Uint8Array(src.length);
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var si = (y * w + x) * 4;
        var di = (y * w + (w - 1 - x)) * 4;
        out[di] = src[si]; out[di + 1] = src[si + 1]; out[di + 2] = src[si + 2]; out[di + 3] = src[si + 3];
      }
    }
    return out;
  }

  function flipPixelsV(src, w, h) {
    var out = new Uint8Array(src.length);
    var row = w * 4;
    for (var y = 0; y < h; y++) {
      out.set(src.subarray(y * row, (y + 1) * row), (h - 1 - y) * row);
    }
    return out;
  }

  function rotatePixels90(src, w, h, cw) {
    var nw = h, nh = w;
    var out = new Uint8Array(src.length);
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var dx = cw ? (h - 1 - y) : y;
        var dy = cw ? x : (w - 1 - x);
        var si = (y * w + x) * 4;
        var di = (dy * nw + dx) * 4;
        out[di] = src[si]; out[di + 1] = src[si + 1]; out[di + 2] = src[si + 2]; out[di + 3] = src[si + 3];
      }
    }
    return { width: nw, height: nh, pixels: out };
  }

  function cropPixels(src, w, h, cx, cy, cw, ch) {
    var out = new Uint8Array(cw * ch * 4);
    for (var y = 0; y < ch; y++) {
      var sy = cy + y;
      if (sy < 0 || sy >= h) continue;
      for (var x = 0; x < cw; x++) {
        var sx = cx + x;
        if (sx < 0 || sx >= w) continue;
        var si = (sy * w + sx) * 4;
        var di = (y * cw + x) * 4;
        out[di] = src[si]; out[di + 1] = src[si + 1]; out[di + 2] = src[si + 2]; out[di + 3] = src[si + 3];
      }
    }
    return out;
  }

  function resizePixelsNearest(src, w, h, nw, nh) {
    var out = new Uint8Array(nw * nh * 4);
    for (var y = 0; y < nh; y++) {
      var sy = Math.min(h - 1, Math.floor(y * h / nh));
      for (var x = 0; x < nw; x++) {
        var sx = Math.min(w - 1, Math.floor(x * w / nw));
        var si = (sy * w + sx) * 4;
        var di = (y * nw + x) * 4;
        out[di] = src[si]; out[di + 1] = src[si + 1]; out[di + 2] = src[si + 2]; out[di + 3] = src[si + 3];
      }
    }
    return out;
  }

  function resizePixelsSmooth(src, w, h, nw, nh) {
    if (typeof document === "undefined") return resizePixelsNearest(src, w, h, nw, nh);
    var c1 = document.createElement("canvas");
    c1.width = w; c1.height = h;
    var g1 = c1.getContext("2d");
    var id1 = g1.createImageData(w, h);
    id1.data.set(src);
    g1.putImageData(id1, 0, 0);
    var c2 = document.createElement("canvas");
    c2.width = nw; c2.height = nh;
    var g2 = c2.getContext("2d");
    g2.imageSmoothingEnabled = true;
    g2.imageSmoothingQuality = "high";
    g2.drawImage(c1, 0, 0, nw, nh);
    return new Uint8Array(g2.getImageData(0, 0, nw, nh).data);
  }

  /* ---------- Color Helpers ---------- */
  function rgbToHex(r, g, b) {
    return "#" +
      clamp(r | 0, 0, 255).toString(16).padStart(2, "0") +
      clamp(g | 0, 0, 255).toString(16).padStart(2, "0") +
      clamp(b | 0, 0, 255).toString(16).padStart(2, "0");
  }

  function rgbaToHex(r, g, b, a) {
    return (rgbToHex(r, g, b) + clamp(a | 0, 0, 255).toString(16).padStart(2, "0")).toUpperCase();
  }

  function hexToRgb(hex) {
    var s = String(hex || "").replace(/^#/, "");
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    var n = parseInt(s.slice(0, 6), 16);
    if (!Number.isFinite(n)) return [255, 255, 255];
    return [(n >> 16) & 0xFF, (n >> 8) & 0xFF, n & 0xFF];
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function isRu(win) {
    if (win.AzI18n && typeof win.AzI18n.getLang === "function") return win.AzI18n.getLang() === "ru";
    return (document.documentElement.lang || "").toLowerCase().indexOf("ru") === 0;
  }

  /* ---------- Crisp 16x16 Stroke SVG Icons ---------- */
  var TV_ICONS = {
    hand: '<path d="M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3"/>',
    brush: '<path d="M18.4 3.6a2.1 2.1 0 0 1 3 3L11 17l-4 1 1-4z"/><path d="M15 7l3 3"/>',
    eraser: '<path d="M7 21h13"/><path d="M5.5 13.5l8.8-8.8a2 2 0 0 1 2.8 0l4.2 4.2a2 2 0 0 1 0 2.8L12.5 20.5a2 2 0 0 1-2.8 0l-4.2-4.2a2 2 0 0 1 0-2.8z"/><path d="M10.5 8.5l7 7"/>',
    fill: '<path d="M19 11l-8-8-8.5 8.5a2.1 2.1 0 0 0 0 3l5 5a2.1 2.1 0 0 0 3 0L19 11z"/><path d="M5 2l5 5"/><path d="M2 13h15"/><path d="M22 20a2 2 0 1 1-4 0c0-1.6 2-4 2-4s2 2.4 2 4z" fill="currentColor" stroke="none"/>',
    picker: '<path d="M19.5 4.5a2.1 2.1 0 0 0-3 0l-2.6 2.6-1.4-1.4-1.4 1.4 5.8 5.8 1.4-1.4-1.4-1.4 2.6-2.6a2.1 2.1 0 0 0 0-3z"/><path d="M11.8 9.2L5 16l-1.5 4.5L8 19l6.8-6.8"/>',
    select: '<rect x="4" y="4" width="16" height="16" rx="1" stroke-dasharray="3.5 2.5"/>',
    line: '<line x1="5" y1="19" x2="19" y2="5"/><circle cx="5" cy="19" r="1.6" fill="currentColor"/><circle cx="19" cy="5" r="1.6" fill="currentColor"/>',
    rect: '<rect x="4" y="5" width="16" height="14" rx="1"/>',
    ellipse: '<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/>',
    swap: '<path d="M16 3l4 4-4 4"/><path d="M20 7H8"/><path d="M8 21l-4-4 4-4"/><path d="M4 17h12"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
    fliph: '<line x1="12" y1="3" x2="12" y2="21" stroke-dasharray="2.5 2"/><polygon points="3,18 9,12 3,6"/><polygon points="21,18 15,12 21,6" fill="currentColor" fill-opacity="0.35"/>',
    flipv: '<line x1="3" y1="12" x2="21" y2="12" stroke-dasharray="2.5 2"/><polygon points="6,3 12,9 18,3"/><polygon points="6,21 12,15 18,21" fill="currentColor" fill-opacity="0.35"/>',
    rotccw: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/>',
    rotcw: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><polyline points="21 3 21 8 16 8"/>',
    grid: '<rect x="3" y="3" width="18" height="18" rx="1"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/>',
    checker: '<rect x="3" y="3" width="18" height="18" rx="1"/><rect x="3" y="3" width="9" height="9" fill="currentColor" stroke="none"/><rect x="12" y="12" width="9" height="9" fill="currentColor" stroke="none"/>',
    eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.5"/>',
    eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 10.6a2.5 2.5 0 0 0 3.5 3.5"/><path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.6 4.4"/><path d="M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a10.4 10.4 0 0 0 4.8-1.2"/>'
  };

  function tvIcon(name, size) {
    var s = size || 16;
    return '<svg class="aztv-svg" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (TV_ICONS[name] || "") + "</svg>";
  }

  function formatBytesFallback(n) {
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(2) + " MB";
  }

  function decodeBrowserImage(u8, ext) {
    return new Promise(function (resolve, reject) {
      var mime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg"
        : ext === ".ico" ? "image/x-icon"
        : ext === ".bmp" ? "image/bmp"
        : ("image/" + ext.slice(1));
      var url = URL.createObjectURL(new Blob([u8], { type: mime }));
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          var cv = document.createElement("canvas");
          cv.width = w; cv.height = h;
          var g = cv.getContext("2d");
          g.drawImage(img, 0, 0);
          var rgba = new Uint8Array(g.getImageData(0, 0, w, h).data);
          var fmt = ext.slice(1).toUpperCase();
          if (ext === ".bmp" && u8.length >= 30 && u8[0] === 0x42 && u8[1] === 0x4D) {
            var bpp = u8[28] | (u8[29] << 8);
            fmt = "BMP " + bpp + "bpp";
          }
          URL.revokeObjectURL(url);
          resolve({ width: w, height: h, rgba: rgba, format: fmt });
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("Browser failed to decode " + ext));
      };
      img.src = url;
    });
  }

  function encodeImageFormat(width, height, rgba, fmt, tgaMeta) {
    fmt = String(fmt || "png").toLowerCase().replace(/^\./, "");
    if (fmt === "tga") {
      var rle = tgaMeta && tgaMeta.rle != null ? tgaMeta.rle : true;
      var alpha = (tgaMeta && tgaMeta.bpp === 32) ? true : hasTransparency(rgba);
      return Promise.resolve(encodeTga(width, height, rgba, { rle: rle, alpha: alpha }));
    }
    if (fmt === "bmp") {
      return Promise.resolve(encodeBmp(width, height, rgba));
    }
    var mime = (fmt === "jpg" || fmt === "jpeg") ? "image/jpeg"
      : (fmt === "webp" ? "image/webp" : "image/png");
    var cv = document.createElement("canvas");
    cv.width = width; cv.height = height;
    var g = cv.getContext("2d");
    if (mime === "image/jpeg") {
      g.fillStyle = "#000000";
      g.fillRect(0, 0, width, height);
    }
    var id = g.createImageData(width, height);
    id.data.set(rgba);
    var tmp = document.createElement("canvas");
    tmp.width = width; tmp.height = height;
    tmp.getContext("2d").putImageData(id, 0, 0);
    g.drawImage(tmp, 0, 0);
    return new Promise(function (resolve, reject) {
      cv.toBlob(function (blob) {
        if (!blob) return reject(new Error("Canvas export failed"));
        blob.arrayBuffer().then(function (ab) { resolve(new Uint8Array(ab)); }, reject);
      }, mime, mime === "image/jpeg" ? 0.92 : undefined);
    });
  }

  /* ---------- Editor Registration ---------- */
  function registerEditor(win) {
    function T(ru, en) { return isRu(win) ? ru : en; }

    win.AzCustomEditors.register({
      id: "texture-viewer",
      priority: 18,
      fullWidth: true,
      labelRu: "Текстура",
      labelEn: "Texture",
      match: function (ctx) {
        if (!ctx) return false;
        return !!IMAGE_EXTS[(ctx.ext || "").toLowerCase()];
      },
      render: function (box, ctx) {
        var fmtBytes = ctx.formatBytes || formatBytesFallback;
        var ext = (ctx.ext || ".png").toLowerCase();
        var disposed = false;

        var st = {
          loaded: false,
          empty: ctx.bytes.length === 0,
          error: "",
          formatLabel: ext.slice(1).toUpperCase(),
          tgaMeta: null,
          w: 0,
          h: 0,
          layers: [],
          activeLayer: 0,
          composite: null,
          dirty: false,
          saving: false,
          channel: "RGBA", // RGBA | R | G | B | A
          showGrid: true,
          showChecker: true,
          showTools: (win.innerWidth || 0) > 1120,
          showLayers: (box.clientWidth || win.innerWidth || 0) >= 640 && (win.innerWidth || 0) > 1120,
          layersAutoHidden: false,
          zoom: 1,
          panX: 0,
          panY: 0,
          hoverX: -1,
          hoverY: -1,
          tool: "hand", // hand | brush | eraser | fill | picker | select | line | rect | ellipse
          lastPaintTool: "brush",
          shapeMode: "fill", // outline | fill | both
          brushSize: 1,
          color1: [255, 255, 255, 255],
          color2: [0, 0, 0, 255],
          activeColorSlot: 0,
          sel: null, // { x, y, w, h }
          xform: null, // active floating transform for selection or shape
          clipboard: null, // { w, h, pixels }
          paste: null, // { x, y, w, h, pixels }
          undo: [],
          redo: [],
          modal: null, // null | "resize" | "crop" | "new"
          exportMenuOpen: false
        };

        var ptr = {
          mode: null, // pan | paint | shape | select | paste | xform-move | xform-scale | xform-rot
          startClientX: 0, startClientY: 0,
          startPanX: 0, startPanY: 0,
          moved: false,
          commitOnRelease: false,
          lastPxX: -1, lastPxY: -1,
          shapeX0: 0, shapeY0: 0, shapeX1: 0, shapeY1: 0,
          selX0: 0, selY0: 0,
          pasteOffX: 0, pasteOffY: 0,
          xfDir: "", xfFx: 0, xfFy: 0,
          xfStartCx: 0, xfStartCy: 0, xfStartW: 0, xfStartH: 0,
          xfStartAngle: 0, xfStartPtrAngle: 0,
          xfAnchorWx: 0, xfAnchorWy: 0,
          spaceDown: false
        };

        // Offscreen canvas holding the active display image (composite or grayscale channel)
        var offCanvas = document.createElement("canvas");
        var offCtx = offCanvas.getContext("2d");
        var offDirty = true;
        var pasteCanvas = document.createElement("canvas");
        var pasteCtx = pasteCanvas.getContext("2d");
        var xformCanvas = document.createElement("canvas");
        var xformCtx = xformCanvas.getContext("2d");
        var xformPad = 0;
        var rafId = 0;

        function nextLayerName() {
          var used = Object.create(null);
          for (var i = 0; i < st.layers.length; i++) {
            var m = /^(?:Layer|Слой)\s+(\d+)$/i.exec(String(st.layers[i].name || "").trim());
            if (m) used[parseInt(m[1], 10)] = true;
          }
          var n = 1;
          while (used[n]) n++;
          return T("Слой ", "Layer ") + n;
        }

        function setCanvasSpotlightSuppressed(on) {
          if (on) document.body.classList.add("in-canvas-surface");
          else document.body.classList.remove("in-canvas-surface");
        }

        var root = document.createElement("div");
        root.className = "azce-root aztv-root";
        box.innerHTML = "";
        box.appendChild(root);

        var viewCanvas = null;
        var viewCtx = null;
        var resizeObs = null;

        function activeLayerObj() {
          return st.layers[st.activeLayer] || st.layers[0] || null;
        }

        function activeColor() {
          return st.activeColorSlot === 0 ? st.color1 : st.color2;
        }

        function setDirty(flag) {
          st.dirty = !!flag;
          if (typeof ctx.onDirtyChange === "function") ctx.onDirtyChange(st.dirty);
          var btn = root.querySelector("#aztvBtnSave");
          if (btn) {
            btn.classList.toggle("is-dirty", st.dirty);
            btn.classList.toggle("is-primary", !st.dirty);
            btn.disabled = st.saving || !st.dirty || !st.loaded;
            btn.textContent = st.dirty ? T("Сохранить *", "Save *") : T("Сохранить", "Save");
          }
        }

        function snapshotClone() {
          return {
            w: st.w,
            h: st.h,
            activeLayer: st.activeLayer,
            layers: st.layers.map(function (l) {
              return { name: l.name, visible: l.visible, opacity: l.opacity, pixels: new Uint8Array(l.pixels) };
            })
          };
        }

        function restoreSnapshot(snap) {
          st.w = snap.w;
          st.h = snap.h;
          st.layers = snap.layers.map(function (l) {
            return { name: l.name, visible: l.visible, opacity: l.opacity, pixels: new Uint8Array(l.pixels) };
          });
          st.activeLayer = clamp(snap.activeLayer, 0, Math.max(0, st.layers.length - 1));
          st.paste = null;
          st.xform = null;
          clampSelection();
          rebuildComposite();
          setDirty(true);
          updateUndoButtons();
          updateMetaLabels();
          updateSelectionBar();
          if (st.showLayers) renderLayersList();
        }

        function pushUndo() {
          st.undo.push(snapshotClone());
          if (st.undo.length > UNDO_LIMIT) st.undo.shift();
          st.redo.length = 0;
          updateUndoButtons();
        }

        function doUndo() {
          if (st.xform) { cancelXform(); return; }
          if (!st.undo.length) return;
          st.redo.push(snapshotClone());
          restoreSnapshot(st.undo.pop());
        }

        function doRedo() {
          if (st.xform) commitXform();
          if (!st.redo.length) return;
          st.undo.push(snapshotClone());
          restoreSnapshot(st.redo.pop());
        }

        function updateUndoButtons() {
          var u = root.querySelector("#aztvUndo");
          var r = root.querySelector("#aztvRedo");
          if (u) u.disabled = !st.undo.length;
          if (r) r.disabled = !st.redo.length;
        }

        function clampSelection() {
          if (!st.sel) return;
          var x0 = clamp(st.sel.x, 0, st.w);
          var y0 = clamp(st.sel.y, 0, st.h);
          var x1 = clamp(st.sel.x + st.sel.w, 0, st.w);
          var y1 = clamp(st.sel.y + st.sel.h, 0, st.h);
          if (x1 <= x0 || y1 <= y0) st.sel = null;
          else st.sel = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        }

        function rebuildComposite() {
          if (!st.w || !st.h) return;
          st.composite = compositeLayers(st.layers, st.w, st.h, st.composite);
          offDirty = true;
          scheduleDraw();
        }

        function syncOffscreen() {
          if (!offDirty || !st.composite || !st.w || !st.h) return;
          if (offCanvas.width !== st.w || offCanvas.height !== st.h) {
            offCanvas.width = st.w;
            offCanvas.height = st.h;
          }
          var id = offCtx.createImageData(st.w, st.h);
          var dst = id.data;
          var src = st.composite;
          if (st.channel === "RGBA") {
            dst.set(src);
          } else {
            var ch = st.channel === "R" ? 0 : st.channel === "G" ? 1 : st.channel === "B" ? 2 : 3;
            for (var i = 0; i < src.length; i += 4) {
              var v = src[i + ch];
              dst[i] = v; dst[i + 1] = v; dst[i + 2] = v; dst[i + 3] = 255;
            }
          }
          offCtx.putImageData(id, 0, 0);
          offDirty = false;
        }

        function fitToViewport() {
          if (!viewCanvas || !st.w || !st.h) return;
          var cw = viewCanvas.clientWidth || 320;
          var ch = viewCanvas.clientHeight || 240;
          var pad = 28;
          var z = Math.min((cw - pad) / st.w, (ch - pad) / st.h);
          if (!Number.isFinite(z) || z <= 0) z = 1;
          st.zoom = clamp(z > 1 ? Math.min(z, 8) : z, 0.05, 64);
          st.panX = Math.round((cw - st.w * st.zoom) * 0.5);
          st.panY = Math.round((ch - st.h * st.zoom) * 0.5);
          updateZoomLabel();
          scheduleDraw();
        }

        function setZoomAt(nextZoom, cx, cy) {
          if (!viewCanvas) return;
          var cw = viewCanvas.clientWidth || 1;
          var ch = viewCanvas.clientHeight || 1;
          if (cx == null) cx = cw * 0.5;
          if (cy == null) cy = ch * 0.5;
          var clamped = clamp(nextZoom, 0.05, 64);
          var ix = (cx - st.panX) / st.zoom;
          var iy = (cy - st.panY) / st.zoom;
          st.zoom = clamped;
          st.panX = cx - ix * st.zoom;
          st.panY = cy - iy * st.zoom;
          updateZoomLabel();
          scheduleDraw();
        }

        function clientToPixel(clientX, clientY) {
          var rect = viewCanvas.getBoundingClientRect();
          var x = Math.floor((clientX - rect.left - st.panX) / st.zoom);
          var y = Math.floor((clientY - rect.top - st.panY) / st.zoom);
          return { x: x, y: y, vx: clientX - rect.left, vy: clientY - rect.top };
        }

        /* ----- Rasterization Helpers ----- */
        function inSel(x, y) {
          if (!st.sel) return true;
          return x >= st.sel.x && y >= st.sel.y && x < st.sel.x + st.sel.w && y < st.sel.y + st.sel.h;
        }

        function setLayerPixel(layer, x, y, r, g, b, a, erase) {
          if (x < 0 || y < 0 || x >= st.w || y >= st.h || !inSel(x, y)) return;
          var i = (y * st.w + x) * 4;
          var p = layer.pixels;
          if (erase) {
            p[i] = 0; p[i + 1] = 0; p[i + 2] = 0; p[i + 3] = 0;
            return;
          }
          if (a >= 255) {
            p[i] = r; p[i + 1] = g; p[i + 2] = b; p[i + 3] = 255;
            return;
          }
          var sa = a / 255;
          var da = p[i + 3] / 255;
          var oa = sa + da * (1 - sa);
          if (oa <= 0) { p[i + 3] = 0; return; }
          p[i] = Math.round((r * sa + p[i] * da * (1 - sa)) / oa);
          p[i + 1] = Math.round((g * sa + p[i + 1] * da * (1 - sa)) / oa);
          p[i + 2] = Math.round((b * sa + p[i + 2] * da * (1 - sa)) / oa);
          p[i + 3] = Math.round(oa * 255);
        }

        function stampBrush(layer, cx, cy, col, size, erase) {
          if (size <= 1) {
            setLayerPixel(layer, cx, cy, col[0], col[1], col[2], col[3], erase);
            return;
          }
          var r = (size - 1) * 0.5;
          var r2 = (r + 0.35) * (r + 0.35);
          var x0 = Math.floor(cx - r), x1 = Math.ceil(cx + r);
          var y0 = Math.floor(cy - r), y1 = Math.ceil(cy + r);
          for (var y = y0; y <= y1; y++) {
            for (var x = x0; x <= x1; x++) {
              var dx = x - cx, dy = y - cy;
              if (dx * dx + dy * dy <= r2) {
                setLayerPixel(layer, x, y, col[0], col[1], col[2], col[3], erase);
              }
            }
          }
        }

        function strokeLine(layer, x0, y0, x1, y1, col, size, erase) {
          var dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
          var dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
          var err = dx + dy;
          while (true) {
            stampBrush(layer, x0, y0, col, size, erase);
            if (x0 === x1 && y0 === y1) break;
            var e2 = 2 * err;
            if (e2 >= dy) { err += dy; x0 += sx; }
            if (e2 <= dx) { err += dx; y0 += sy; }
          }
        }

        function rasterRect(layer, x0, y0, x1, y1, fillCol, outCol, mode, size) {
          var lx = Math.min(x0, x1), rx = Math.max(x0, x1);
          var ty = Math.min(y0, y1), by = Math.max(y0, y1);
          if (mode === "fill" || mode === "both") {
            for (var y = ty; y <= by; y++) {
              for (var x = lx; x <= rx; x++) {
                setLayerPixel(layer, x, y, fillCol[0], fillCol[1], fillCol[2], fillCol[3], false);
              }
            }
          }
          if (mode === "outline" || mode === "both") {
            var c = mode === "both" ? outCol : fillCol;
            strokeLine(layer, lx, ty, rx, ty, c, size, false);
            strokeLine(layer, rx, ty, rx, by, c, size, false);
            strokeLine(layer, rx, by, lx, by, c, size, false);
            strokeLine(layer, lx, by, lx, ty, c, size, false);
          }
        }

        function rasterEllipse(layer, x0, y0, x1, y1, fillCol, outCol, mode, size) {
          var lx = Math.min(x0, x1), rx = Math.max(x0, x1);
          var ty = Math.min(y0, y1), by = Math.max(y0, y1);
          var cx = (lx + rx) * 0.5, cy = (ty + by) * 0.5;
          var radX = Math.max(0.5, (rx - lx) * 0.5);
          var radY = Math.max(0.5, (by - ty) * 0.5);
          if (mode === "fill" || mode === "both") {
            for (var y = ty; y <= by; y++) {
              for (var x = lx; x <= rx; x++) {
                var nx = (x - cx) / (radX + 0.25);
                var ny = (y - cy) / (radY + 0.25);
                if (nx * nx + ny * ny <= 1) {
                  setLayerPixel(layer, x, y, fillCol[0], fillCol[1], fillCol[2], fillCol[3], false);
                }
              }
            }
          }
          if (mode === "outline" || mode === "both") {
            var c = mode === "both" ? outCol : fillCol;
            var steps = Math.max(24, Math.ceil(2 * Math.PI * Math.max(radX, radY) * 1.5));
            var prevX = null, prevY = null;
            for (var i = 0; i <= steps; i++) {
              var a = (i / steps) * Math.PI * 2;
              var px = Math.round(cx + Math.cos(a) * radX);
              var py = Math.round(cy + Math.sin(a) * radY);
              if (prevX !== null) strokeLine(layer, prevX, prevY, px, py, c, size, false);
              prevX = px; prevY = py;
            }
          }
        }

        /* ----- Selection / Clipboard / Floating Paste ----- */
        function copySelection() {
          if (st.xform) commitXform();
          var l = activeLayerObj();
          if (!l || !st.sel) return;
          st.clipboard = {
            w: st.sel.w,
            h: st.sel.h,
            pixels: cropPixels(l.pixels, st.w, st.h, st.sel.x, st.sel.y, st.sel.w, st.sel.h)
          };
          if (ctx.notify) ctx.notify(T("Скопировано", "Copied"), st.sel.w + "×" + st.sel.h, "info");
        }

        function deleteSelection() {
          if (st.xform) commitXform();
          var l = activeLayerObj();
          if (!l || !st.sel) return;
          pushUndo();
          for (var y = st.sel.y; y < st.sel.y + st.sel.h; y++) {
            for (var x = st.sel.x; x < st.sel.x + st.sel.w; x++) {
              var i = (y * st.w + x) * 4;
              l.pixels[i] = 0; l.pixels[i + 1] = 0; l.pixels[i + 2] = 0; l.pixels[i + 3] = 0;
            }
          }
          rebuildComposite();
          setDirty(true);
        }

        function cutSelection() {
          if (st.xform) commitXform();
          if (!st.sel) return;
          copySelection();
          deleteSelection();
        }

        function startPaste() {
          if (!st.clipboard || !st.loaded) return;
          if (st.xform) commitXform();
          if (st.paste) commitPaste();
          st.paste = {
            x: st.sel ? st.sel.x : Math.max(0, Math.floor((st.w - st.clipboard.w) * 0.5)),
            y: st.sel ? st.sel.y : Math.max(0, Math.floor((st.h - st.clipboard.h) * 0.5)),
            w: st.clipboard.w,
            h: st.clipboard.h,
            pixels: new Uint8Array(st.clipboard.pixels)
          };
          pasteCanvas.width = st.paste.w;
          pasteCanvas.height = st.paste.h;
          var pid = pasteCtx.createImageData(st.paste.w, st.paste.h);
          pid.data.set(st.paste.pixels);
          pasteCtx.putImageData(pid, 0, 0);
          scheduleDraw();
          updateSelectionBar();
        }

        function commitPaste() {
          var l = activeLayerObj();
          if (!st.paste || !l) return;
          pushUndo();
          var prevSel = st.sel;
          st.sel = null;
          for (var y = 0; y < st.paste.h; y++) {
            for (var x = 0; x < st.paste.w; x++) {
              var si = (y * st.paste.w + x) * 4;
              var a = st.paste.pixels[si + 3];
              if (a === 0) continue;
              setLayerPixel(l, st.paste.x + x, st.paste.y + y,
                st.paste.pixels[si], st.paste.pixels[si + 1], st.paste.pixels[si + 2], a, false);
            }
          }
          st.sel = prevSel ? { x: st.paste.x, y: st.paste.y, w: st.paste.w, h: st.paste.h } : null;
          clampSelection();
          st.paste = null;
          rebuildComposite();
          setDirty(true);
          updateSelectionBar();
        }

        function cancelPaste() {
          st.paste = null;
          scheduleDraw();
          updateSelectionBar();
        }

        /* ----- Interactive 8-Point Transform (Selection & Shapes) ----- */
        var XFORM_HANDLES = [
          { dir: "TL", fx: -1, fy: -1, baseDeg: 135 },
          { dir: "T",  fx:  0, fy: -1, baseDeg: 90 },
          { dir: "TR", fx:  1, fy: -1, baseDeg: 45 },
          { dir: "R",  fx:  1, fy:  0, baseDeg: 0 },
          { dir: "BR", fx:  1, fy:  1, baseDeg: 135 },
          { dir: "B",  fx:  0, fy:  1, baseDeg: 90 },
          { dir: "BL", fx: -1, fy:  1, baseDeg: 45 },
          { dir: "L",  fx: -1, fy:  0, baseDeg: 0 }
        ];

        function activeTransformBox() {
          if (st.xform) {
            return {
              cx: st.xform.cx, cy: st.xform.cy,
              w: st.xform.w, h: st.xform.h,
              angle: st.xform.angle, live: true
            };
          }
          if (st.showTools && st.tool === "hand" && st.sel) {
            return {
              cx: st.sel.x + st.sel.w * 0.5,
              cy: st.sel.y + st.sel.h * 0.5,
              w: st.sel.w, h: st.sel.h,
              angle: 0, live: false
            };
          }
          return null;
        }

        function xformLocalToScreen(tb, lx, ly) {
          var cs = Math.cos(tb.angle), sn = Math.sin(tb.angle);
          var wx = tb.cx + lx * cs - ly * sn;
          var wy = tb.cy + lx * sn + ly * cs;
          return { x: st.panX + wx * st.zoom, y: st.panY + wy * st.zoom, wx: wx, wy: wy };
        }

        function screenToXformLocal(tb, vx, vy) {
          var wx = (vx - st.panX) / st.zoom;
          var wy = (vy - st.panY) / st.zoom;
          var dx = wx - tb.cx, dy = wy - tb.cy;
          var cs = Math.cos(tb.angle), sn = Math.sin(tb.angle);
          return { lx: dx * cs + dy * sn, ly: -dx * sn + dy * cs, wx: wx, wy: wy };
        }

        function getXformHandlePoints(tb) {
          var hw = tb.w * 0.5, hh = tb.h * 0.5;
          var out = [];
          for (var i = 0; i < XFORM_HANDLES.length; i++) {
            var hd = XFORM_HANDLES[i];
            var pt = xformLocalToScreen(tb, hd.fx * hw, hd.fy * hh);
            var deg = ((hd.baseDeg + (tb.angle * 180 / Math.PI)) % 180 + 180) % 180;
            var cur = (deg < 22.5 || deg >= 157.5) ? "ew-resize"
              : (deg < 67.5 ? "nesw-resize" : (deg < 112.5 ? "ns-resize" : "nwse-resize"));
            out.push({ dir: hd.dir, fx: hd.fx, fy: hd.fy, x: pt.x, y: pt.y, cursor: cur });
          }
          return out;
        }

        function hitTestXformHandle(vx, vy) {
          var tb = activeTransformBox();
          if (!tb) return null;
          var pts = getXformHandlePoints(tb);
          for (var i = 0; i < pts.length; i++) {
            if (Math.abs(vx - pts[i].x) <= 9 && Math.abs(vy - pts[i].y) <= 9) return pts[i];
          }
          return null;
        }

        function isInsideXformBox(vx, vy) {
          var tb = activeTransformBox();
          if (!tb) return false;
          var loc = screenToXformLocal(tb, vx, vy);
          var padPx = 6 / Math.max(0.05, st.zoom);
          return Math.abs(loc.lx) <= tb.w * 0.5 + padPx && Math.abs(loc.ly) <= tb.h * 0.5 + padPx;
        }

        function syncXformCanvas() {
          var xf = st.xform;
          if (!xf) return;
          if (xf.kind === "selection") {
            xformPad = 0;
            if (xformCanvas.width !== xf.srcW || xformCanvas.height !== xf.srcH) {
              xformCanvas.width = xf.srcW;
              xformCanvas.height = xf.srcH;
            }
            var id = xformCtx.createImageData(xf.srcW, xf.srcH);
            id.data.set(xf.srcPixels);
            xformCtx.putImageData(id, 0, 0);
            return;
          }
          // Rasterize editable shape crisply at its current width/height using existing rasterizers
          var rw = Math.max(1, Math.round(xf.w));
          var rh = Math.max(1, Math.round(xf.h));
          var pad = Math.ceil(Math.max(1, xf.brushSize) * 0.5) + 1;
          xformPad = pad;
          var tw = rw + pad * 2;
          var th = rh + pad * 2;
          var tmpLayer = { pixels: new Uint8Array(tw * th * 4) };
          var savedW = st.w, savedH = st.h, savedSel = st.sel;
          st.w = tw; st.h = th; st.sel = null;
          try {
            if (xf.shapeTool === "line") {
              if (xf.lineDir >= 0) {
                strokeLine(tmpLayer, pad, pad, pad + rw - 1, pad + rh - 1, xf.fillCol, xf.brushSize, false);
              } else {
                strokeLine(tmpLayer, pad, pad + rh - 1, pad + rw - 1, pad, xf.fillCol, xf.brushSize, false);
              }
            } else if (xf.shapeTool === "rect") {
              rasterRect(tmpLayer, pad, pad, pad + rw - 1, pad + rh - 1, xf.fillCol, xf.outCol, xf.shapeMode, xf.brushSize);
            } else if (xf.shapeTool === "ellipse") {
              rasterEllipse(tmpLayer, pad, pad, pad + rw - 1, pad + rh - 1, xf.fillCol, xf.outCol, xf.shapeMode, xf.brushSize);
            }
          } finally {
            st.w = savedW; st.h = savedH; st.sel = savedSel;
          }
          if (xformCanvas.width !== tw || xformCanvas.height !== th) {
            xformCanvas.width = tw;
            xformCanvas.height = th;
          }
          var id2 = xformCtx.createImageData(tw, th);
          id2.data.set(tmpLayer.pixels);
          xformCtx.putImageData(id2, 0, 0);
        }

        function liftSelectionToXform() {
          if (st.xform) return st.xform;
          var l = activeLayerObj();
          if (!l || !st.sel) return null;
          var s = st.sel;
          var orig = new Uint8Array(l.pixels);
          var cropped = cropPixels(l.pixels, st.w, st.h, s.x, s.y, s.w, s.h);
          for (var y = s.y; y < s.y + s.h; y++) {
            for (var x = s.x; x < s.x + s.w; x++) {
              var i = (y * st.w + x) * 4;
              l.pixels[i] = 0; l.pixels[i + 1] = 0; l.pixels[i + 2] = 0; l.pixels[i + 3] = 0;
            }
          }
          st.xform = {
            kind: "selection",
            cx: s.x + s.w * 0.5,
            cy: s.y + s.h * 0.5,
            w: s.w,
            h: s.h,
            angle: 0,
            srcW: s.w,
            srcH: s.h,
            srcPixels: cropped,
            origLayerPixels: orig
          };
          syncXformCanvas();
          rebuildComposite();
          updateSelectionBar();
          return st.xform;
        }

        function createShapeXform(tool, x0, y0, x1, y1) {
          var lx = Math.min(x0, x1), rx = Math.max(x0, x1);
          var ty = Math.min(y0, y1), by = Math.max(y0, y1);
          var w = rx - lx + 1, h = by - ty + 1;
          var dir = ((x1 - x0) * (y1 - y0) >= 0) ? 1 : -1;
          st.xform = {
            kind: "shape",
            shapeTool: tool,
            lineDir: dir,
            cx: lx + w * 0.5,
            cy: ty + h * 0.5,
            w: w,
            h: h,
            angle: 0,
            fillCol: (tool === "line" ? activeColor() : st.color1).slice(),
            outCol: st.color2.slice(),
            shapeMode: st.shapeMode,
            brushSize: st.brushSize
          };
          syncXformCanvas();
          updateSelectionBar();
          scheduleDraw();
        }

        function commitXform() {
          var xf = st.xform;
          var l = activeLayerObj();
          if (!xf || !l) { st.xform = null; updateSelectionBar(); return; }
          syncXformCanvas();

          var tmp = document.createElement("canvas");
          tmp.width = st.w; tmp.height = st.h;
          var g = tmp.getContext("2d");
          g.save();
          g.translate(xf.cx, xf.cy);
          g.rotate(xf.angle);
          var isRotated = Math.abs(xf.angle) > 0.001;
          var isScaled = xf.kind === "selection" && (Math.abs(xf.w - xf.srcW) > 0.01 || Math.abs(xf.h - xf.srcH) > 0.01);
          g.imageSmoothingEnabled = isRotated || isScaled;
          if (xf.kind === "selection") {
            g.drawImage(xformCanvas, -xf.w * 0.5, -xf.h * 0.5, xf.w, xf.h);
          } else {
            var drawW = Math.max(1, Math.round(xf.w)) + xformPad * 2;
            var drawH = Math.max(1, Math.round(xf.h)) + xformPad * 2;
            g.drawImage(xformCanvas, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
          }
          g.restore();
          var rendered = g.getImageData(0, 0, st.w, st.h).data;

          // Push a single clean Undo state (for selection, restore pre-cut layer first so 1 Undo restores untouched layer!)
          if (xf.kind === "selection" && xf.origLayerPixels) {
            var cutPixels = new Uint8Array(l.pixels);
            l.pixels.set(xf.origLayerPixels);
            pushUndo();
            l.pixels.set(cutPixels);
          } else {
            pushUndo();
          }

          var prevSel = st.sel;
          if (xf.kind === "selection") st.sel = null;
          for (var y = 0; y < st.h; y++) {
            for (var x = 0; x < st.w; x++) {
              var si = (y * st.w + x) * 4;
              var a = rendered[si + 3];
              if (a === 0) continue;
              setLayerPixel(l, x, y, rendered[si], rendered[si + 1], rendered[si + 2], a, false);
            }
          }

          if (xf.kind === "selection") {
            var cs = Math.abs(Math.cos(xf.angle)), sn = Math.abs(Math.sin(xf.angle));
            var bbW = xf.w * cs + xf.h * sn;
            var bbH = xf.w * sn + xf.h * cs;
            st.sel = {
              x: Math.floor(xf.cx - bbW * 0.5),
              y: Math.floor(xf.cy - bbH * 0.5),
              w: Math.max(1, Math.ceil(bbW)),
              h: Math.max(1, Math.ceil(bbH))
            };
            clampSelection();
          } else {
            st.sel = prevSel;
          }

          st.xform = null;
          rebuildComposite();
          setDirty(true);
          updateSelectionBar();
        }

        function cancelXform() {
          var xf = st.xform;
          if (!xf) return;
          var l = activeLayerObj();
          if (xf.kind === "selection" && xf.origLayerPixels && l) {
            l.pixels.set(xf.origLayerPixels);
            rebuildComposite();
          }
          st.xform = null;
          updateSelectionBar();
          scheduleDraw();
        }

        /* ----- Transforms ----- */
        function applyTransformAll(kind) {
          if (!st.loaded) return;
          if (st.xform) commitXform();
          if (st.paste) commitPaste();
          pushUndo();
          if (kind === "fliph") {
            st.layers.forEach(function (l) { l.pixels = flipPixelsH(l.pixels, st.w, st.h); });
          } else if (kind === "flipv") {
            st.layers.forEach(function (l) { l.pixels = flipPixelsV(l.pixels, st.w, st.h); });
          } else if (kind === "rotcw" || kind === "rotccw") {
            var cw = kind === "rotcw";
            var nw = st.h, nh = st.w;
            st.layers.forEach(function (l) { l.pixels = rotatePixels90(l.pixels, st.w, st.h, cw).pixels; });
            st.w = nw; st.h = nh;
            st.sel = null;
            fitToViewport();
          }
          rebuildComposite();
          setDirty(true);
          updateMetaLabels();
        }

        /* ----- Canvas Drawing ----- */
        function scheduleDraw() {
          if (rafId || disposed) return;
          rafId = requestAnimationFrame(function () {
            rafId = 0;
            drawViewport();
          });
        }

        function drawViewport() {
          if (!viewCanvas || !viewCtx || !st.loaded) return;
          var dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
          var cw = viewCanvas.clientWidth;
          var ch = viewCanvas.clientHeight;
          if (cw <= 0 || ch <= 0) return;
          var tw = Math.round(cw * dpr), th = Math.round(ch * dpr);
          if (viewCanvas.width !== tw || viewCanvas.height !== th) {
            viewCanvas.width = tw;
            viewCanvas.height = th;
          }
          var g = viewCtx;
          g.save();
          g.scale(dpr, dpr);

          var isLight = document.body.getAttribute("data-theme") === "light";
          g.fillStyle = isLight ? "#e2e8f0" : "#060b16";
          g.fillRect(0, 0, cw, ch);

          var ix = st.panX;
          var iy = st.panY;
          var iw = st.w * st.zoom;
          var ih = st.h * st.zoom;

          // Checkerboard clipped to image bounds
          var cx0 = Math.max(0, Math.floor(ix));
          var cy0 = Math.max(0, Math.floor(iy));
          var cx1 = Math.min(cw, Math.ceil(ix + iw));
          var cy1 = Math.min(ch, Math.ceil(iy + ih));
          if (cx1 > cx0 && cy1 > cy0) {
            if (st.showChecker) {
              var tile = 10;
              var cA = isLight ? "#ffffff" : "#253047";
              var cB = isLight ? "#cbd5e1" : "#161f33";
              g.save();
              g.beginPath();
              g.rect(ix, iy, iw, ih);
              g.clip();
              g.fillStyle = cA;
              g.fillRect(cx0, cy0, cx1 - cx0, cy1 - cy0);
              g.fillStyle = cB;
              var startCol = Math.floor((cx0 - ix) / tile);
              var endCol = Math.ceil((cx1 - ix) / tile);
              var startRow = Math.floor((cy0 - iy) / tile);
              var endRow = Math.ceil((cy1 - iy) / tile);
              for (var r = startRow; r < endRow; r++) {
                for (var c = startCol; c < endCol; c++) {
                  if ((r + c) & 1) {
                    g.fillRect(ix + c * tile, iy + r * tile, tile, tile);
                  }
                }
              }
              g.restore();
            } else {
              g.fillStyle = "#000000";
              g.fillRect(ix, iy, iw, ih);
            }

            syncOffscreen();
            g.imageSmoothingEnabled = st.zoom < 1;
            g.drawImage(offCanvas, ix, iy, iw, ih);
          }

          // Floating paste preview
          if (st.paste) {
            var px = ix + st.paste.x * st.zoom;
            var py = iy + st.paste.y * st.zoom;
            var pw = st.paste.w * st.zoom;
            var ph = st.paste.h * st.zoom;
            g.imageSmoothingEnabled = false;
            g.drawImage(pasteCanvas, px, py, pw, ph);
            g.strokeStyle = "#4ade80";
            g.lineWidth = 1.5;
            g.setLineDash([5, 3]);
            g.strokeRect(px + 0.5, py + 0.5, pw, ph);
            g.setLineDash([]);
          }

          // Active shape preview
          if (ptr.mode === "shape") {
            var c1 = st.color1, c2 = st.color2;
            var sx0 = ix + (ptr.shapeX0 + 0.5) * st.zoom;
            var sy0 = iy + (ptr.shapeY0 + 0.5) * st.zoom;
            var sx1 = ix + (ptr.shapeX1 + 0.5) * st.zoom;
            var sy1 = iy + (ptr.shapeY1 + 0.5) * st.zoom;
            g.save();
            g.strokeStyle = "rgba(" + (st.shapeMode === "both" ? c2 : c1).slice(0, 3).join(",") + ",0.9)";
            g.fillStyle = "rgba(" + c1.slice(0, 3).join(",") + "," + (c1[3] / 255 * 0.45).toFixed(2) + ")";
            g.lineWidth = Math.max(1, st.brushSize * st.zoom * 0.4);
            if (st.tool === "line") {
              g.strokeStyle = "rgba(" + activeColor().slice(0, 3).join(",") + ",0.9)";
              g.beginPath(); g.moveTo(sx0, sy0); g.lineTo(sx1, sy1); g.stroke();
            } else if (st.tool === "rect") {
              var rx = ix + Math.min(ptr.shapeX0, ptr.shapeX1) * st.zoom;
              var ry = iy + Math.min(ptr.shapeY0, ptr.shapeY1) * st.zoom;
              var rw = (Math.abs(ptr.shapeX1 - ptr.shapeX0) + 1) * st.zoom;
              var rh = (Math.abs(ptr.shapeY1 - ptr.shapeY0) + 1) * st.zoom;
              if (st.shapeMode !== "outline") g.fillRect(rx, ry, rw, rh);
              if (st.shapeMode !== "fill") g.strokeRect(rx, ry, rw, rh);
            } else if (st.tool === "ellipse") {
              var ex = (Math.min(ptr.shapeX0, ptr.shapeX1) + Math.max(ptr.shapeX0, ptr.shapeX1) + 1) * 0.5 * st.zoom + ix;
              var ey = (Math.min(ptr.shapeY0, ptr.shapeY1) + Math.max(ptr.shapeY0, ptr.shapeY1) + 1) * 0.5 * st.zoom + iy;
              var erx = Math.max(0.5, (Math.abs(ptr.shapeX1 - ptr.shapeX0) + 1) * 0.5 * st.zoom);
              var ery = Math.max(0.5, (Math.abs(ptr.shapeY1 - ptr.shapeY0) + 1) * 0.5 * st.zoom);
              g.beginPath(); g.ellipse(ex, ey, erx, ery, 0, 0, Math.PI * 2);
              if (st.shapeMode !== "outline") g.fill();
              if (st.shapeMode !== "fill") g.stroke();
            }
            g.restore();
          }

          // Pixel grid (when zoomed >= 6x)
          if (st.showGrid && st.zoom >= 6) {
            g.strokeStyle = isLight ? "rgba(15,23,42,0.18)" : "rgba(255,255,255,0.13)";
            g.lineWidth = 1;
            g.beginPath();
            var gx0 = Math.max(0, Math.floor((0 - ix) / st.zoom));
            var gx1 = Math.min(st.w, Math.ceil((cw - ix) / st.zoom));
            var gy0 = Math.max(0, Math.floor((0 - iy) / st.zoom));
            var gy1 = Math.min(st.h, Math.ceil((ch - iy) / st.zoom));
            for (var x = gx0; x <= gx1; x++) {
              var lx = Math.round(ix + x * st.zoom) + 0.5;
              g.moveTo(lx, Math.max(0, iy));
              g.lineTo(lx, Math.min(ch, iy + ih));
            }
            for (var y = gy0; y <= gy1; y++) {
              var ly = Math.round(iy + y * st.zoom) + 0.5;
              g.moveTo(Math.max(0, ix), ly);
              g.lineTo(Math.min(cw, ix + iw), ly);
            }
            g.stroke();
          }

          // Image border
          g.strokeStyle = isLight ? "rgba(15,23,42,0.38)" : "rgba(148,163,184,0.45)";
          g.lineWidth = 1;
          g.strokeRect(Math.floor(ix) + 0.5, Math.floor(iy) + 0.5, Math.round(iw), Math.round(ih));

          // Floating transform (selection or editable shape)
          if (st.xform) {
            var xf = st.xform;
            var xcx = ix + xf.cx * st.zoom;
            var xcy = iy + xf.cy * st.zoom;
            g.save();
            g.translate(xcx, xcy);
            g.rotate(xf.angle);
            g.imageSmoothingEnabled = Math.abs(xf.angle) > 0.001;
            if (xf.kind === "selection") {
              g.drawImage(xformCanvas, -xf.w * 0.5 * st.zoom, -xf.h * 0.5 * st.zoom, xf.w * st.zoom, xf.h * st.zoom);
            } else {
              var rwDraw = (Math.max(1, Math.round(xf.w)) + xformPad * 2) * st.zoom;
              var rhDraw = (Math.max(1, Math.round(xf.h)) + xformPad * 2) * st.zoom;
              g.drawImage(xformCanvas, -rwDraw * 0.5, -rhDraw * 0.5, rwDraw, rhDraw);
            }
            g.restore();
          }

          // Selection marquee (when not lifted into active xform)
          if (st.sel && !(st.xform && st.xform.kind === "selection")) {
            var slx = ix + st.sel.x * st.zoom;
            var sly = iy + st.sel.y * st.zoom;
            var slw = st.sel.w * st.zoom;
            var slh = st.sel.h * st.zoom;
            g.lineWidth = 1;
            g.strokeStyle = "#000000";
            g.strokeRect(slx + 0.5, sly + 0.5, slw, slh);
            g.strokeStyle = "#38bdf8";
            g.setLineDash([4, 4]);
            g.strokeRect(slx + 0.5, sly + 0.5, slw, slh);
            g.setLineDash([]);
          }

          // 8-point transform box & handles (selection in Pan/View or live editable shape)
          var tb = activeTransformBox();
          if (tb) {
            var tcx = ix + tb.cx * st.zoom;
            var tcy = iy + tb.cy * st.zoom;
            var twPx = tb.w * st.zoom;
            var thPx = tb.h * st.zoom;
            g.save();
            g.translate(tcx, tcy);
            g.rotate(tb.angle);
            g.strokeStyle = "#38bdf8";
            g.lineWidth = 1.5;
            g.strokeRect(-twPx * 0.5, -thPx * 0.5, twPx, thPx);
            g.restore();

            var hPts = getXformHandlePoints(tb);
            g.save();
            for (var hi = 0; hi < hPts.length; hi++) {
              var hp = hPts[hi];
              g.fillStyle = "#f0f9ff";
              g.strokeStyle = "#0284c7";
              g.lineWidth = 1.5;
              g.fillRect(hp.x - 4, hp.y - 4, 8, 8);
              g.strokeRect(hp.x - 4, hp.y - 4, 8, 8);
            }
            // Live angle / size HUD pill while transforming
            if (ptr.mode === "xform-rot" || ptr.mode === "xform-scale" || ptr.mode === "xform-move") {
              var hudStr = ptr.mode === "xform-rot"
                ? (Math.round(tb.angle * 180 / Math.PI) + "°")
                : (Math.round(tb.w) + "×" + Math.round(tb.h));
              g.font = "600 10.5px 'JetBrains Mono', monospace";
              var htw = g.measureText(hudStr).width + 12;
              var hx = clamp(tcx - htw * 0.5, 6, Math.max(6, cw - htw - 6));
              var hy = clamp(tcy - thPx * 0.5 - 26, 6, Math.max(6, ch - 24));
              g.fillStyle = "rgba(10, 18, 34, 0.92)";
              g.strokeStyle = "rgba(56, 189, 248, 0.7)";
              g.lineWidth = 1;
              g.fillRect(hx, hy, htw, 18);
              g.strokeRect(hx + 0.5, hy + 0.5, htw - 1, 17);
              g.fillStyle = "#e0f2fe";
              g.textAlign = "center";
              g.textBaseline = "middle";
              g.fillText(hudStr, hx + htw * 0.5, hy + 9);
            }
            g.restore();
          }

          // Hover pixel/brush outline
          if (st.showTools && st.hoverX >= 0 && st.hoverY >= 0 && st.hoverX < st.w && st.hoverY < st.h && !ptr.spaceDown && st.tool !== "hand" && !st.xform) {
            g.strokeStyle = "rgba(56,189,248,0.85)";
            g.lineWidth = 1;
            if ((st.tool === "brush" || st.tool === "eraser") && st.brushSize > 1) {
              var br = st.brushSize * 0.5 * st.zoom;
              g.beginPath();
              g.arc(ix + (st.hoverX + 0.5) * st.zoom, iy + (st.hoverY + 0.5) * st.zoom, br, 0, Math.PI * 2);
              g.stroke();
            } else if (st.zoom >= 3) {
              g.strokeRect(ix + st.hoverX * st.zoom + 0.5, iy + st.hoverY * st.zoom + 0.5, st.zoom, st.zoom);
            }
          }

          g.restore();
        }

        function updateZoomLabel() {
          var el = root.querySelector("#aztvZoomVal");
          if (el) el.textContent = Math.round(st.zoom * 100) + "%";
        }

        function updateMetaLabels() {
          var dim = root.querySelector("#aztvDimStat");
          if (dim && st.loaded) {
            var pot = (isPow2(st.w) && isPow2(st.h)) ? " POT" : "";
            dim.innerHTML = "<strong>" + st.w + "×" + st.h + "</strong>" + (pot ? ' <span class="azce-pill is-fmt">POT</span>' : "");
          }
        }

        function updateHoverReadout() {
          var el = root.querySelector("#aztvHoverInfo");
          if (!el) return;
          if (!st.loaded || !st.composite || st.hoverX < 0 || st.hoverY < 0 || st.hoverX >= st.w || st.hoverY >= st.h) {
            el.innerHTML = '<span class="azce-cell-hint">' + (st.sel ? (T("Выд.:", "Sel:") + " " + st.sel.w + "×" + st.sel.h) : "—") + "</span>";
            return;
          }
          var i = (st.hoverY * st.w + st.hoverX) * 4;
          var r = st.composite[i], g = st.composite[i + 1], b = st.composite[i + 2], a = st.composite[i + 3];
          el.innerHTML =
            '<span class="aztv-swatch" style="background:rgba(' + r + "," + g + "," + b + "," + (a / 255).toFixed(2) + ')"></span>' +
            "<span>" + st.hoverX + "," + st.hoverY + "</span>" +
            "<span>rgba(" + r + "," + g + "," + b + "," + a + ")</span>" +
            "<span>" + rgbaToHex(r, g, b, a) + "</span>";
        }

        function updateSelectionBar() {
          var el = root.querySelector("#aztvPasteBar");
          if (el) {
            var active = !!(st.paste || st.xform);
            el.classList.toggle("hidden", !active);
            var lbl = el.querySelector("span");
            if (lbl) {
              if (st.paste) {
                lbl.textContent = T("Перетащи вставку", "Drag paste");
              } else if (st.xform) {
                lbl.textContent = T("ЛКМ — двигать · ПКМ — вращать · 8 точек — размер", "LMB move · RMB rotate · 8 pts resize");
              }
            }
          }
          updateHoverReadout();
        }

        function doSave(afterFn) {
          if (st.saving || !st.loaded || !ctx.onSaveBytes) return;
          if (st.xform) commitXform();
          if (st.paste) commitPaste();
          var targetFmt = (ext === ".gif" || ext === ".ico") ? "png" : ext.slice(1);
          st.saving = true;
          setDirty(st.dirty);
          encodeImageFormat(st.w, st.h, st.composite, targetFmt, st.tgaMeta).then(function (u8) {
            return Promise.resolve(ctx.onSaveBytes(u8)).then(function () {
              st.saving = false;
              ctx.bytes = u8;
              if (ctx.source === "memfs") { ctx.edited = true; ctx.hasOriginal = true; }
              setDirty(false);
              var szEl = root.querySelector("#aztvSizeLabel");
              if (szEl) szEl.textContent = fmtBytes(u8.length) + " (" + u8.length + " " + T("Б", "B") + ")";
              if (ctx.notify) {
                ctx.notify(
                  ctx.source === "memfs" ? T("Сохранено в MEMFS", "Saved to MEMFS") : T("Текстура сохранена", "Texture saved"),
                  ctx.path + " (" + fmtBytes(u8.length) + ")",
                  "ok"
                );
              }
              renderShell();
              if (afterFn) afterFn();
            });
          }).catch(function (err) {
            st.saving = false;
            setDirty(st.dirty);
            if (ctx.notify) ctx.notify(T("Ошибка сохранения", "Save failed"), String((err && err.message) || err), "err");
          });
        }

        function doExport(fmt) {
          if (!st.loaded) return;
          if (st.xform) commitXform();
          if (st.paste) commitPaste();
          var base = (ctx.path.split("/").pop() || "texture").replace(/\.[^.]+$/, "");
          encodeImageFormat(st.w, st.h, st.composite, fmt, fmt === "tga" ? { rle: true, bpp: hasTransparency(st.composite) ? 32 : 24 } : null)
            .then(function (u8) {
              if (ctx.onDownload) ctx.onDownload(u8, base + "." + fmt);
            });
        }

        function createBlank(w, h) {
          w = clamp(w | 0, 1, 4096);
          h = clamp(h | 0, 1, 4096);
          st.w = w; st.h = h;
          st.layers = [{ name: T("Фон", "Background"), visible: true, opacity: 1, pixels: new Uint8Array(w * h * 4) }];
          st.activeLayer = 0;
          st.undo = []; st.redo = []; st.sel = null; st.paste = null; st.xform = null;
          st.loaded = true; st.empty = false; st.error = "";
          st.showTools = true;
          st.tool = "brush";
          rebuildComposite();
          setDirty(true);
          renderShell();
          requestAnimationFrame(fitToViewport);
        }

        function renderLayersList() {
          var host = root.querySelector("#aztvLayersList");
          if (!host) return;
          var html = "";
          for (var i = st.layers.length - 1; i >= 0; i--) {
            var l = st.layers[i];
            html +=
              '<div class="aztv-layer' + (i === st.activeLayer ? " is-active" : "") + '" data-lidx="' + i + '">' +
                '<button type="button" class="azce-btn azce-btn-icon" data-lop="vis" title="' + escHtml(T("Видимость", "Visibility")) + '">' + tvIcon(l.visible ? "eye" : "eyeOff", 13) + "</button>" +
                '<span class="aztv-layer-name" data-lop="sel" title="' + escHtml(T("Двойной клик — переименовать", "Double-click to rename")) + '">' + escHtml(l.name) + "</span>" +
                '<span class="azce-cell-hint">' + Math.round(l.opacity * 100) + "%</span>" +
              "</div>";
          }
          host.innerHTML = html;
          var opInp = root.querySelector("#aztvLayerOp");
          var cur = activeLayerObj();
          if (opInp && cur) opInp.value = String(Math.round(cur.opacity * 100));
        }

        function openModal(kind) {
          st.modal = kind;
          var host = root.querySelector("#aztvModalHost");
          if (!host) return;
          if (!kind) { host.innerHTML = ""; host.classList.add("hidden"); return; }
          host.classList.remove("hidden");
          if (kind === "resize") {
            host.innerHTML =
              '<div class="aztv-modal">' +
                '<div class="azce-section-title" style="margin-bottom:8px">' + escHtml(T("Изменить размер", "Resize texture")) + "</div>" +
                '<div class="azce-form-grid" style="grid-template-columns:1fr 1fr;gap:8px">' +
                  '<label class="azce-field"><span class="azce-label">W</span><input type="number" id="aztvRw" class="azce-input is-mono" min="1" max="4096" value="' + st.w + '"></label>' +
                  '<label class="azce-field"><span class="azce-label">H</span><input type="number" id="aztvRh" class="azce-input is-mono" min="1" max="4096" value="' + st.h + '"></label>' +
                "</div>" +
                '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:8px 0">' +
                  '<label class="azce-check-label"><input type="checkbox" id="aztvRKeep" checked> ' + escHtml(T("Пропорции", "Keep aspect")) + "</label>" +
                  '<select id="aztvRMode" class="azce-select"><option value="nearest">' + escHtml(T("Nearest (пиксели)", "Nearest (pixel)")) + '</option><option value="smooth">' + escHtml(T("Smooth (сглаж.)", "Smooth (bilinear)")) + "</option></select>" +
                "</div>" +
                '<div style="display:flex;justify-content:flex-end;gap:6px">' +
                  '<button type="button" class="azce-btn" id="aztvMCancel">' + escHtml(T("Отмена", "Cancel")) + "</button>" +
                  '<button type="button" class="azce-btn is-primary" id="aztvMOk">' + escHtml(T("Применить", "Apply")) + "</button>" +
                "</div>" +
              "</div>";
            var rw = host.querySelector("#aztvRw"), rh = host.querySelector("#aztvRh"), rk = host.querySelector("#aztvRKeep");
            var ratio = st.w / Math.max(1, st.h);
            rw.addEventListener("input", function () { if (rk.checked) { var v = parseInt(rw.value, 10); if (v > 0) rh.value = String(Math.max(1, Math.round(v / ratio))); } });
            rh.addEventListener("input", function () { if (rk.checked) { var v = parseInt(rh.value, 10); if (v > 0) rw.value = String(Math.max(1, Math.round(v * ratio))); } });
            host.querySelector("#aztvMCancel").addEventListener("click", function () { openModal(null); });
            host.querySelector("#aztvMOk").addEventListener("click", function () {
              var nw = clamp(parseInt(rw.value, 10) || st.w, 1, 4096);
              var nh = clamp(parseInt(rh.value, 10) || st.h, 1, 4096);
              var smooth = host.querySelector("#aztvRMode").value === "smooth";
              if (nw !== st.w || nh !== st.h) {
                if (st.xform) commitXform();
                if (st.paste) commitPaste();
                pushUndo();
                st.layers.forEach(function (l) {
                  l.pixels = smooth ? resizePixelsSmooth(l.pixels, st.w, st.h, nw, nh) : resizePixelsNearest(l.pixels, st.w, st.h, nw, nh);
                });
                st.w = nw; st.h = nh; st.sel = null;
                rebuildComposite(); setDirty(true); updateMetaLabels(); fitToViewport();
              }
              openModal(null);
            });
          } else if (kind === "crop") {
            var sx = st.sel ? st.sel.x : 0, sy = st.sel ? st.sel.y : 0;
            var sw = st.sel ? st.sel.w : st.w, sh = st.sel ? st.sel.h : st.h;
            host.innerHTML =
              '<div class="aztv-modal">' +
                '<div class="azce-section-title" style="margin-bottom:8px">' + escHtml(T("Обрезать (Crop)", "Crop texture")) + "</div>" +
                '<div class="azce-form-grid" style="grid-template-columns:1fr 1fr;gap:8px">' +
                  '<label class="azce-field"><span class="azce-label">X</span><input type="number" id="aztvCx" class="azce-input is-mono" value="' + sx + '"></label>' +
                  '<label class="azce-field"><span class="azce-label">Y</span><input type="number" id="aztvCy" class="azce-input is-mono" value="' + sy + '"></label>' +
                  '<label class="azce-field"><span class="azce-label">W</span><input type="number" id="aztvCw" class="azce-input is-mono" min="1" max="4096" value="' + sw + '"></label>' +
                  '<label class="azce-field"><span class="azce-label">H</span><input type="number" id="aztvCh" class="azce-input is-mono" min="1" max="4096" value="' + sh + '"></label>' +
                "</div>" +
                '<div style="display:flex;justify-content:flex-end;gap:6px;margin-top:10px">' +
                  '<button type="button" class="azce-btn" id="aztvMCancel">' + escHtml(T("Отмена", "Cancel")) + "</button>" +
                  '<button type="button" class="azce-btn is-primary" id="aztvMOk">' + escHtml(T("Обрезать", "Crop")) + "</button>" +
                "</div>" +
              "</div>";
            host.querySelector("#aztvMCancel").addEventListener("click", function () { openModal(null); });
            host.querySelector("#aztvMOk").addEventListener("click", function () {
              var cx = parseInt(host.querySelector("#aztvCx").value, 10) || 0;
              var cy = parseInt(host.querySelector("#aztvCy").value, 10) || 0;
              var cw = clamp(parseInt(host.querySelector("#aztvCw").value, 10) || st.w, 1, 4096);
              var ch = clamp(parseInt(host.querySelector("#aztvCh").value, 10) || st.h, 1, 4096);
              if (st.xform) commitXform();
              if (st.paste) commitPaste();
              pushUndo();
              st.layers.forEach(function (l) { l.pixels = cropPixels(l.pixels, st.w, st.h, cx, cy, cw, ch); });
              st.w = cw; st.h = ch; st.sel = null;
              rebuildComposite(); setDirty(true); updateMetaLabels(); fitToViewport();
              openModal(null);
            });
          }
        }

        function ioSummaryHtml() {
          var io = ctx.ioStats;
          if (!io || (!io.reads && !io.writes && !io.mods)) return "";
          var parts = [];
          if (io.reads) parts.push("READ ×" + io.reads);
          if (io.writes) parts.push("WRITE ×" + io.writes);
          if (io.mods) parts.push("MOD ×" + io.mods);
          return '<span class="azce-io-chip">' + escHtml(parts.join(" · ")) + "</span>";
        }

        function renderShell() {
          if (resizeObs) { try { resizeObs.disconnect(); } catch (_) {} resizeObs = null; }
          var isMem = ctx.source === "memfs";
          var pills =
            '<span class="azce-pill ' + (isMem ? "is-memfs" : "is-proj") + '">' + (isMem ? "MEMFS" : escHtml(T("ПРОЕКТ", "PROJECT"))) + "</span>" +
            '<span class="azce-pill is-fmt">' + escHtml(st.formatLabel) + "</span>" +
            (ctx.edited ? '<span class="azce-pill is-edit">' + escHtml(T("ИЗМЕНЁН", "EDITED")) + "</span>" : "") +
            (ctx.isMod ? '<span class="azce-pill is-mod">MOD</span>' : "");

          var actions =
            '<button type="button" class="azce-btn ' + (st.dirty ? "is-dirty" : "is-primary") + '" id="aztvBtnSave"' + (st.dirty && st.loaded ? "" : " disabled") + ' title="Ctrl+S">' +
              escHtml(st.dirty ? T("Сохранить *", "Save *") : T("Сохранить", "Save")) + "</button>" +
            (ctx.onReload ? '<button type="button" class="azce-btn" id="aztvBtnReload" title="' + escHtml(T("Обновить", "Reload")) + '">↻</button>' : "") +
            (isMem && ctx.onCopyToResmod ? '<button type="button" class="azce-btn" id="aztvBtnResmod"' + (ctx.hasProject ? "" : " disabled") + '>→ resmod/</button>' : "") +
            (ctx.onReplace ? '<button type="button" class="azce-btn" id="aztvBtnReplace">' + escHtml(T("Заменить...", "Replace...")) + "</button>" : "") +
            (isMem && ctx.onRevert ? '<button type="button" class="azce-btn" id="aztvBtnRevert"' + (ctx.hasOriginal ? "" : " disabled") + '>↩ ' + escHtml(T("Откат", "Revert")) + "</button>" : "") +
            '<div class="aztv-menu-wrap">' +
              '<button type="button" class="azce-btn" id="aztvBtnExport" title="' + escHtml(T("Экспорт / Скачать", "Export / Download")) + '">↓ ▾</button>' +
              '<div class="aztv-menu hidden" id="aztvExportMenu">' +
                '<button type="button" data-exp="orig">' + escHtml(T("Оригинал (", "Original (") + ext.slice(1).toUpperCase() + ")") + "</button>" +
                '<button type="button" data-exp="png">PNG (RGBA)</button>' +
                '<button type="button" data-exp="tga">TGA (RLE)</button>' +
                '<button type="button" data-exp="bmp">BMP</button>' +
                '<button type="button" data-exp="jpg">JPEG</button>' +
              "</div>" +
            "</div>" +
            (!isMem && ctx.onDelete ? '<button type="button" class="azce-btn is-danger" id="aztvBtnDelete">' + escHtml(T("Удалить", "Delete")) + "</button>" : "");

          var bodyHtml;
          if (st.empty) {
            bodyHtml =
              '<div class="azce-empty">' +
                '<div class="azce-empty-title">' + escHtml(T("Пустой файл текстуры (0 Б)", "Empty texture file (0 B)")) + "</div>" +
                '<div class="azce-empty-actions">' +
                  '<button type="button" class="azce-btn is-primary" data-new-sz="64">64×64</button>' +
                  '<button type="button" class="azce-btn is-primary" data-new-sz="128">128×128</button>' +
                  '<button type="button" class="azce-btn is-primary" data-new-sz="256">256×256</button>' +
                  '<button type="button" class="azce-btn is-primary" data-new-sz="512">512×512</button>' +
                "</div>" +
              "</div>";
          } else if (st.error) {
            bodyHtml =
              '<div class="azce-empty">' +
                '<div class="azce-empty-title">' + escHtml(T("Не удалось декодировать текстуру", "Failed to decode texture")) + "</div>" +
                '<div class="azce-cell-hint">' + escHtml(st.error) + "</div>" +
              "</div>";
          } else if (!st.loaded) {
            bodyHtml = '<div class="azce-empty"><span>' + escHtml(T("Загрузка...", "Loading...")) + "</span></div>";
          } else {
            var chButtons = ["RGBA", "R", "G", "B", "A"].map(function (c) {
              return '<button type="button" class="azce-tab' + (st.channel === c ? " is-active" : "") + '" data-ch="' + c + '">' + c + "</button>";
            }).join("");

            var toolDefs = [
              ["hand", "hand", T("Панорама (H)", "Pan / View (H)")],
              ["brush", "brush", T("Кисть (B)", "Brush (B)")],
              ["eraser", "eraser", T("Ластик (E)", "Eraser (E)")],
              ["fill", "fill", T("Заливка (F)", "Flood Fill (F)")],
              ["picker", "picker", T("Пипетка (I)", "Eyedropper (I)")],
              ["select", "select", T("Выделение (M)", "Select (M)")],
              ["line", "line", T("Линия (L)", "Line (L)")],
              ["rect", "rect", T("Прямоугольник (R)", "Rectangle (R)")],
              ["ellipse", "ellipse", T("Эллипс (O)", "Ellipse (O)")]
            ];
            var activeToolLabel = "";
            for (var ti = 0; ti < toolDefs.length; ti++) {
              if (toolDefs[ti][0] === st.tool) { activeToolLabel = toolDefs[ti][2]; break; }
            }
            var c1Hex = rgbToHex(st.color1[0], st.color1[1], st.color1[2]);
            var c2Hex = rgbToHex(st.color2[0], st.color2[1], st.color2[2]);
            var curA = activeColor()[3];

            bodyHtml =
              '<div class="azce-subbar">' +
                '<div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">' +
                  '<div class="azce-tabs">' + chButtons + "</div>" +
                  '<button type="button" class="azce-btn aztv-sub-icon' + (st.showGrid ? " is-primary" : "") + '" id="aztvToggleGrid" title="' + escHtml(T("Пиксельная сетка (G)", "Pixel grid (G)")) + '" aria-label="Grid">' + tvIcon("grid", 14) + "</button>" +
                  '<button type="button" class="azce-btn aztv-sub-icon' + (st.showChecker ? " is-primary" : "") + '" id="aztvToggleChk" title="' + escHtml(T("Шахматный фон", "Checkerboard")) + '" aria-label="Checkerboard">' + tvIcon("checker", 14) + "</button>" +
                  '<button type="button" class="azce-btn' + (st.showTools ? " is-primary" : "") + '" id="aztvToggleTools">' + escHtml(T("Редактор", "Paint")) + "</button>" +
                  '<button type="button" class="azce-btn' + (st.showLayers ? " is-primary" : "") + '" id="aztvToggleLayers">' + escHtml(T("Слои", "Layers")) + " (" + st.layers.length + ")</button>" +
                "</div>" +
                '<div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">' +
                  '<button type="button" class="azce-btn azce-btn-icon" id="aztvZoomOut" title="-">−</button>' +
                  '<span class="azce-cell-hint" id="aztvZoomVal" style="min-width:38px;text-align:center">' + Math.round(st.zoom * 100) + "%</span>" +
                  '<button type="button" class="azce-btn azce-btn-icon" id="aztvZoomIn" title="+">+</button>' +
                  '<button type="button" class="azce-btn" id="aztvZoom1" title="100% (1)">1:1</button>' +
                  '<button type="button" class="azce-btn" id="aztvZoomFit" title="' + escHtml(T("Вписать (0)", "Fit (0)")) + '">' + escHtml(T("Вписать", "Fit")) + "</button>" +
                "</div>" +
              "</div>" +
              '<div class="azce-toolbar aztv-toolbar' + (st.showTools ? "" : " hidden") + '" id="aztvToolBar">' +
                '<div class="aztv-tool-group">' +
                  toolDefs.map(function (td) {
                    return '<button type="button" class="azce-btn aztv-tool-btn' + (st.tool === td[0] ? " is-primary" : "") + '" data-tool="' + td[0] + '" title="' + escHtml(td[2]) + '" aria-label="' + escHtml(td[2]) + '">' + tvIcon(td[1], 16) + "</button>";
                  }).join("") +
                "</div>" +
                '<div class="aztv-tool-group">' +
                  '<input type="color" class="aztv-color' + (st.activeColorSlot === 0 ? " is-active" : "") + '" id="aztvCol1" value="' + c1Hex + '" title="' + escHtml(T("Основной цвет", "Primary color")) + '">' +
                  '<input type="color" class="aztv-color' + (st.activeColorSlot === 1 ? " is-active" : "") + '" id="aztvCol2" value="' + c2Hex + '" title="' + escHtml(T("Вторичный цвет (контур)", "Secondary color (outline)")) + '">' +
                  '<button type="button" class="azce-btn aztv-tool-btn" id="aztvSwapCol" title="' + escHtml(T("Поменять цвета (X)", "Swap colors (X)")) + '" aria-label="Swap colors">' + tvIcon("swap", 15) + "</button>" +
                  '<label class="azce-check-label" title="Alpha">A<input type="range" id="aztvAlpha" min="0" max="255" value="' + curA + '" style="width:54px"></label>' +
                  '<label class="azce-check-label" title="' + escHtml(T("Размер кисти", "Brush size")) + '">px<input type="number" id="aztvBrushSz" class="azce-input is-mono" min="1" max="64" value="' + st.brushSize + '" style="width:48px;height:26px"></label>' +
                "</div>" +
                ((st.tool === "rect" || st.tool === "ellipse")
                  ? ('<select id="aztvShapeMode" class="azce-select" style="height:26px">' +
                      '<option value="fill"' + (st.shapeMode === "fill" ? " selected" : "") + '>' + escHtml(T("Заливка", "Fill")) + "</option>" +
                      '<option value="outline"' + (st.shapeMode === "outline" ? " selected" : "") + '>' + escHtml(T("Контур", "Outline")) + "</option>" +
                      '<option value="both"' + (st.shapeMode === "both" ? " selected" : "") + '>' + escHtml(T("Контур + заливка", "Outline + Fill")) + "</option>" +
                    "</select>")
                  : "") +
                '<div class="aztv-tool-group">' +
                  '<button type="button" class="azce-btn aztv-tool-btn" id="aztvUndo" title="' + escHtml(T("Отменить (Ctrl+Z)", "Undo (Ctrl+Z)")) + '" aria-label="Undo"' + (st.undo.length ? "" : " disabled") + ">" + tvIcon("undo", 15) + "</button>" +
                  '<button type="button" class="azce-btn aztv-tool-btn" id="aztvRedo" title="' + escHtml(T("Повторить (Ctrl+Y)", "Redo (Ctrl+Y)")) + '" aria-label="Redo"' + (st.redo.length ? "" : " disabled") + ">" + tvIcon("redo", 15) + "</button>" +
                  '<button type="button" class="azce-btn aztv-tool-btn" data-xf="fliph" title="' + escHtml(T("Отразить по горизонтали", "Flip horizontal")) + '" aria-label="Flip H">' + tvIcon("fliph", 15) + "</button>" +
                  '<button type="button" class="azce-btn aztv-tool-btn" data-xf="flipv" title="' + escHtml(T("Отразить по вертикали", "Flip vertical")) + '" aria-label="Flip V">' + tvIcon("flipv", 15) + "</button>" +
                  '<button type="button" class="azce-btn aztv-tool-btn" data-xf="rotccw" title="' + escHtml(T("Повернуть −90°", "Rotate 90° CCW")) + '" aria-label="Rotate CCW">' + tvIcon("rotccw", 15) + "</button>" +
                  '<button type="button" class="azce-btn aztv-tool-btn" data-xf="rotcw" title="' + escHtml(T("Повернуть +90°", "Rotate 90° CW")) + '" aria-label="Rotate CW">' + tvIcon("rotcw", 15) + "</button>" +
                  '<button type="button" class="azce-btn aztv-action-btn" id="aztvOpenResize">' + escHtml(T("Размер", "Resize")) + "</button>" +
                  '<button type="button" class="azce-btn aztv-action-btn" id="aztvOpenCrop">' + escHtml(T("Обрезать", "Crop")) + "</button>" +
                "</div>" +
                (st.tool === "select"
                  ? ('<div class="aztv-tool-group">' +
                      '<button type="button" class="azce-btn aztv-action-btn" id="aztvCopy" title="Ctrl+C">' + escHtml(T("Копир.", "Copy")) + "</button>" +
                      '<button type="button" class="azce-btn aztv-action-btn" id="aztvCut" title="Ctrl+X">' + escHtml(T("Вырез.", "Cut")) + "</button>" +
                      '<button type="button" class="azce-btn aztv-action-btn" id="aztvPaste" title="Ctrl+V">' + escHtml(T("Встав.", "Paste")) + "</button>" +
                      '<button type="button" class="azce-btn aztv-action-btn is-danger" id="aztvDelSel" title="Del">' + escHtml(T("Очист.", "Clear")) + "</button>" +
                    "</div>")
                  : "") +
              "</div>" +
              '<div class="aztv-stage-wrap">' +
                '<div class="aztv-canvas-host">' +
                  '<canvas class="aztv-canvas" id="aztvCanvas"></canvas>' +
                  '<div class="aztv-paste-bar hidden" id="aztvPasteBar">' +
                    '<span>' + escHtml(T("Перетащи вставку", "Drag paste")) + "</span>" +
                    '<button type="button" class="azce-btn is-primary" id="aztvPasteOk">Enter ✓</button>' +
                    '<button type="button" class="azce-btn" id="aztvPasteCancel">Esc ✕</button>' +
                  "</div>" +
                  '<div class="aztv-modal-host hidden" id="aztvModalHost"></div>' +
                "</div>" +
                '<aside class="aztv-layers' + (st.showLayers ? "" : " hidden") + '" id="aztvLayersPanel">' +
                  '<div class="aztv-layers-head">' +
                    '<span class="azce-section-title">' + escHtml(T("Слои", "Layers")) + "</span>" +
                    '<div style="display:flex;gap:2px">' +
                      '<button type="button" class="azce-btn azce-btn-icon" id="aztvLAdd" title="' + escHtml(T("Добавить слой", "Add layer")) + '">+</button>' +
                      '<button type="button" class="azce-btn azce-btn-icon" id="aztvLDup" title="' + escHtml(T("Дублировать", "Duplicate")) + '">⧉</button>' +
                      '<button type="button" class="azce-btn azce-btn-icon" id="aztvLUp" title="' + escHtml(T("Выше", "Move up")) + '">↑</button>' +
                      '<button type="button" class="azce-btn azce-btn-icon" id="aztvLDn" title="' + escHtml(T("Ниже", "Move down")) + '">↓</button>' +
                      '<button type="button" class="azce-btn azce-btn-icon is-danger" id="aztvLDel" title="' + escHtml(T("Удалить слой", "Delete layer")) + '">✕</button>' +
                    "</div>" +
                  "</div>" +
                  '<div class="aztv-layers-op">' +
                    '<span>' + escHtml(T("Прозр.", "Opacity")) + "</span>" +
                    '<input type="range" id="aztvLayerOp" min="0" max="100" value="' + Math.round((activeLayerObj() ? activeLayerObj().opacity : 1) * 100) + '">' +
                  "</div>" +
                  '<div class="azce-scroll aztv-layers-list" id="aztvLayersList"></div>' +
                  '<div class="aztv-side-props">' +
                    '<div class="azce-section-title">' + escHtml(T("Свойства", "Properties")) + "</div>" +
                    '<div class="aztv-prop-grid">' +
                      '<span class="aztv-prop-k">' + escHtml(T("Формат", "Format")) + '</span><span class="aztv-prop-v">' + escHtml(st.formatLabel) + "</span>" +
                      '<span class="aztv-prop-k">' + escHtml(T("Размер", "Size")) + '</span><span class="aztv-prop-v">' + st.w + "×" + st.h + ((st.w > 0 && (st.w & (st.w - 1)) === 0 && st.h > 0 && (st.h & (st.h - 1)) === 0) ? " · POT" : "") + "</span>" +
                      '<span class="aztv-prop-k">' + escHtml(T("Канал", "Channel")) + '</span><span class="aztv-prop-v">' + escHtml(st.channel) + "</span>" +
                      '<span class="aztv-prop-k">' + escHtml(T("История", "History")) + '</span><span class="aztv-prop-v">' + st.undo.length + " / " + st.redo.length + "</span>" +
                    "</div>" +
                  "</div>" +
                "</aside>" +
              "</div>" +
              '<div class="aztv-info-bar">' +
                '<div style="display:inline-flex;align-items:center;gap:8px;min-width:0">' +
                  '<span id="aztvDimStat"></span>' +
                  (st.showTools && activeToolLabel ? ('<span class="aztv-tool-tag">' + escHtml(activeToolLabel) + "</span>") : "") +
                "</div>" +
                '<div class="aztv-hover" id="aztvHoverInfo"></div>' +
              "</div>";
          }

          root.innerHTML =
            '<div class="azce-head">' +
              '<div class="azce-head-left">' +
                '<div class="azce-title-row">' +
                  pills +
                  '<span class="azce-path" title="' + escHtml((isMem ? "/" : "") + ctx.path) + '">' + escHtml((isMem ? "/" : "") + ctx.path) + "</span>" +
                "</div>" +
                '<div class="azce-meta-row">' +
                  '<span id="aztvSizeLabel">' + escHtml(fmtBytes(ctx.bytes.length) + " (" + ctx.bytes.length + " " + T("Б", "B") + ")") + "</span>" +
                  ioSummaryHtml() +
                "</div>" +
              "</div>" +
              '<div class="azce-head-actions">' + actions + "</div>" +
            "</div>" +
            bodyHtml;

          wireShell();
        }

        function wireShell() {
          var bSave = root.querySelector("#aztvBtnSave");
          if (bSave) bSave.addEventListener("click", function () { doSave(); });
          var bRel = root.querySelector("#aztvBtnReload");
          if (bRel) bRel.addEventListener("click", function () { if (ctx.onReload) ctx.onReload(); });
          var bRes = root.querySelector("#aztvBtnResmod");
          if (bRes) bRes.addEventListener("click", function () {
            if (st.dirty) doSave(function () { ctx.onCopyToResmod(); });
            else ctx.onCopyToResmod();
          });
          var bRep = root.querySelector("#aztvBtnReplace");
          if (bRep) bRep.addEventListener("click", function () { if (ctx.onReplace) ctx.onReplace(); });
          var bRev = root.querySelector("#aztvBtnRevert");
          if (bRev) bRev.addEventListener("click", function () { if (ctx.onRevert) ctx.onRevert(); });
          var bDel = root.querySelector("#aztvBtnDelete");
          if (bDel) bDel.addEventListener("click", function () { if (ctx.onDelete) ctx.onDelete(); });

          var expBtn = root.querySelector("#aztvBtnExport");
          var expMenu = root.querySelector("#aztvExportMenu");
          if (expBtn && expMenu) {
            expBtn.addEventListener("click", function (ev) {
              ev.stopPropagation();
              expMenu.classList.toggle("hidden");
            });
            expMenu.addEventListener("click", function (ev) {
              var b = ev.target.closest("button[data-exp]");
              if (!b) return;
              expMenu.classList.add("hidden");
              var fmt = b.getAttribute("data-exp");
              if (fmt === "orig") {
                if (st.dirty && st.loaded) doExport(ext.slice(1));
                else if (ctx.onDownload) ctx.onDownload(ctx.bytes, ctx.path.split("/").pop() || "texture");
              } else {
                doExport(fmt);
              }
            });
          }

          var newBtns = root.querySelectorAll("[data-new-sz]");
          for (var n = 0; n < newBtns.length; n++) {
            newBtns[n].addEventListener("click", function () {
              var s = parseInt(this.getAttribute("data-new-sz"), 10) || 128;
              createBlank(s, s);
            });
          }

          if (!st.loaded) return;

          updateMetaLabels();
          updateHoverReadout();
          updateSelectionBar();

          var chBtns = root.querySelectorAll("[data-ch]");
          for (var i = 0; i < chBtns.length; i++) {
            chBtns[i].addEventListener("click", function () {
              st.channel = this.getAttribute("data-ch");
              offDirty = true;
              for (var k = 0; k < chBtns.length; k++) chBtns[k].classList.toggle("is-active", chBtns[k] === this);
              scheduleDraw();
            });
          }

          root.querySelector("#aztvToggleGrid").addEventListener("click", function () {
            st.showGrid = !st.showGrid;
            this.classList.toggle("is-primary", st.showGrid);
            scheduleDraw();
          });
          root.querySelector("#aztvToggleChk").addEventListener("click", function () {
            st.showChecker = !st.showChecker;
            this.classList.toggle("is-primary", st.showChecker);
            scheduleDraw();
          });
          function syncLayersDom() {
            var panel = root.querySelector("#aztvLayersPanel");
            var btn = root.querySelector("#aztvToggleLayers");
            if (panel) panel.classList.toggle("hidden", !st.showLayers);
            if (btn) {
              btn.classList.toggle("is-primary", st.showLayers);
              btn.textContent = T("Слои", "Layers") + " (" + st.layers.length + ")";
            }
            if (st.showLayers) renderLayersList();
            scheduleDraw();
          }

          root.querySelector("#aztvToggleTools").addEventListener("click", function () {
            st.showTools = !st.showTools;
            if (!st.showTools) {
              if (st.xform) commitXform();
              if (st.paste) commitPaste();
              if (st.tool !== "hand") st.lastPaintTool = st.tool;
              st.tool = "hand";
            } else {
              if (st.tool === "hand") st.tool = st.lastPaintTool || "brush";
            }
            renderShell();
            scheduleDraw();
          });
          root.querySelector("#aztvToggleLayers").addEventListener("click", function () {
            st.layersAutoHidden = false;
            st.showLayers = !st.showLayers;
            syncLayersDom();
          });
          root.querySelector("#aztvZoomOut").addEventListener("click", function () { setZoomAt(st.zoom / 1.5); });
          root.querySelector("#aztvZoomIn").addEventListener("click", function () { setZoomAt(st.zoom * 1.5); });
          root.querySelector("#aztvZoom1").addEventListener("click", function () { setZoomAt(1); });
          root.querySelector("#aztvZoomFit").addEventListener("click", fitToViewport);

          var tBtns = root.querySelectorAll("[data-tool]");
          for (var t = 0; t < tBtns.length; t++) {
            tBtns[t].addEventListener("click", function () {
              var nextTool = this.getAttribute("data-tool");
              if (st.xform && nextTool !== "hand" && nextTool !== st.xform.shapeTool) {
                commitXform();
              }
              st.tool = nextTool;
              if (nextTool !== "hand") st.lastPaintTool = nextTool;
              renderShell();
              scheduleDraw();
            });
          }

          function syncLiveShapeStyle() {
            if (!st.xform || st.xform.kind !== "shape") return;
            st.xform.fillCol = (st.xform.shapeTool === "line" ? activeColor() : st.color1).slice();
            st.xform.outCol = st.color2.slice();
            st.xform.shapeMode = st.shapeMode;
            st.xform.brushSize = st.brushSize;
            syncXformCanvas();
            scheduleDraw();
          }

          var col1 = root.querySelector("#aztvCol1");
          var col2 = root.querySelector("#aztvCol2");
          var alphaInp = root.querySelector("#aztvAlpha");
          if (col1) {
            col1.addEventListener("focus", function () { st.activeColorSlot = 0; col1.classList.add("is-active"); col2.classList.remove("is-active"); alphaInp.value = String(st.color1[3]); });
            col1.addEventListener("input", function () { var rgb = hexToRgb(col1.value); st.color1[0] = rgb[0]; st.color1[1] = rgb[1]; st.color1[2] = rgb[2]; syncLiveShapeStyle(); });
          }
          if (col2) {
            col2.addEventListener("focus", function () { st.activeColorSlot = 1; col2.classList.add("is-active"); col1.classList.remove("is-active"); alphaInp.value = String(st.color2[3]); });
            col2.addEventListener("input", function () { var rgb = hexToRgb(col2.value); st.color2[0] = rgb[0]; st.color2[1] = rgb[1]; st.color2[2] = rgb[2]; syncLiveShapeStyle(); });
          }
          var swapBtn = root.querySelector("#aztvSwapCol");
          if (swapBtn) swapBtn.addEventListener("click", function () {
            var tmp = st.color1.slice(); st.color1 = st.color2.slice(); st.color2 = tmp;
            col1.value = rgbToHex(st.color1[0], st.color1[1], st.color1[2]);
            col2.value = rgbToHex(st.color2[0], st.color2[1], st.color2[2]);
            alphaInp.value = String(activeColor()[3]);
            syncLiveShapeStyle();
          });
          if (alphaInp) alphaInp.addEventListener("input", function () {
            activeColor()[3] = clamp(parseInt(alphaInp.value, 10) || 0, 0, 255);
            syncLiveShapeStyle();
          });
          var bSz = root.querySelector("#aztvBrushSz");
          if (bSz) bSz.addEventListener("input", function () {
            st.brushSize = clamp(parseInt(bSz.value, 10) || 1, 1, 64);
            syncLiveShapeStyle();
          });
          var sm = root.querySelector("#aztvShapeMode");
          if (sm) sm.addEventListener("change", function () { st.shapeMode = sm.value; syncLiveShapeStyle(); });

          var uBtn = root.querySelector("#aztvUndo"), rBtn = root.querySelector("#aztvRedo");
          if (uBtn) uBtn.addEventListener("click", doUndo);
          if (rBtn) rBtn.addEventListener("click", doRedo);

          var xfBtns = root.querySelectorAll("[data-xf]");
          for (var x = 0; x < xfBtns.length; x++) {
            xfBtns[x].addEventListener("click", function () { applyTransformAll(this.getAttribute("data-xf")); });
          }
          var rsBtn = root.querySelector("#aztvOpenResize");
          if (rsBtn) rsBtn.addEventListener("click", function () { openModal("resize"); });
          var crBtn = root.querySelector("#aztvOpenCrop");
          if (crBtn) crBtn.addEventListener("click", function () { openModal("crop"); });

          var cpB = root.querySelector("#aztvCopy"), ctB = root.querySelector("#aztvCut"), psB = root.querySelector("#aztvPaste"), dlB = root.querySelector("#aztvDelSel");
          if (cpB) cpB.addEventListener("click", copySelection);
          if (ctB) ctB.addEventListener("click", cutSelection);
          if (psB) psB.addEventListener("click", startPaste);
          if (dlB) dlB.addEventListener("click", deleteSelection);

          var pOk = root.querySelector("#aztvPasteOk"), pCn = root.querySelector("#aztvPasteCancel");
          if (pOk) pOk.addEventListener("click", function () { if (st.xform) commitXform(); else commitPaste(); });
          if (pCn) pCn.addEventListener("click", function () { if (st.xform) cancelXform(); else cancelPaste(); });

          // Layers panel (always wired so responsive show/hide needs no shell rebuild)
          if (root.querySelector("#aztvLayersPanel")) {
            renderLayersList();
            root.querySelector("#aztvLAdd").addEventListener("click", function () {
              if (st.xform) commitXform();
              pushUndo();
              st.layers.splice(st.activeLayer + 1, 0, {
                name: nextLayerName(),
                visible: true, opacity: 1, pixels: new Uint8Array(st.w * st.h * 4)
              });
              st.activeLayer++;
              rebuildComposite(); setDirty(true); syncLayersDom();
            });
            root.querySelector("#aztvLDup").addEventListener("click", function () {
              var cur = activeLayerObj(); if (!cur) return;
              if (st.xform) commitXform();
              pushUndo();
              st.layers.splice(st.activeLayer + 1, 0, {
                name: cur.name + " copy", visible: cur.visible, opacity: cur.opacity, pixels: new Uint8Array(cur.pixels)
              });
              st.activeLayer++;
              rebuildComposite(); setDirty(true); syncLayersDom();
            });
            root.querySelector("#aztvLUp").addEventListener("click", function () {
              if (st.activeLayer >= st.layers.length - 1) return;
              if (st.xform) commitXform();
              pushUndo();
              var tmp = st.layers[st.activeLayer];
              st.layers[st.activeLayer] = st.layers[st.activeLayer + 1];
              st.layers[st.activeLayer + 1] = tmp;
              st.activeLayer++;
              rebuildComposite(); setDirty(true); renderLayersList();
            });
            root.querySelector("#aztvLDn").addEventListener("click", function () {
              if (st.activeLayer <= 0) return;
              if (st.xform) commitXform();
              pushUndo();
              var tmp = st.layers[st.activeLayer];
              st.layers[st.activeLayer] = st.layers[st.activeLayer - 1];
              st.layers[st.activeLayer - 1] = tmp;
              st.activeLayer--;
              rebuildComposite(); setDirty(true); renderLayersList();
            });
            root.querySelector("#aztvLDel").addEventListener("click", function () {
              if (st.layers.length <= 1) return;
              if (st.xform) commitXform();
              pushUndo();
              st.layers.splice(st.activeLayer, 1);
              st.activeLayer = clamp(st.activeLayer, 0, st.layers.length - 1);
              rebuildComposite(); setDirty(true); syncLayersDom();
            });
            var lOp = root.querySelector("#aztvLayerOp");
            lOp.addEventListener("input", function () {
              var cur = activeLayerObj(); if (!cur) return;
              cur.opacity = clamp((parseInt(lOp.value, 10) || 0) / 100, 0, 1);
              rebuildComposite(); setDirty(true); renderLayersList();
            });
            var lList = root.querySelector("#aztvLayersList");
            lList.addEventListener("click", function (ev) {
              var row = ev.target.closest(".aztv-layer[data-lidx]");
              if (!row) return;
              var idx = parseInt(row.getAttribute("data-lidx"), 10);
              var opEl = ev.target.closest("[data-lop]");
              var op = opEl ? opEl.getAttribute("data-lop") : "sel";
              if (op === "vis") {
                st.layers[idx].visible = !st.layers[idx].visible;
                rebuildComposite(); setDirty(true); renderLayersList();
              } else {
                if (st.xform && idx !== st.activeLayer) commitXform();
                st.activeLayer = idx;
                renderLayersList();
              }
            });
            lList.addEventListener("dblclick", function (ev) {
              var nameEl = ev.target.closest(".aztv-layer-name");
              if (!nameEl) return;
              var row = nameEl.closest(".aztv-layer[data-lidx]");
              var idx = parseInt(row.getAttribute("data-lidx"), 10);
              var inp = document.createElement("input");
              inp.type = "text"; inp.className = "azce-cell-input"; inp.value = st.layers[idx].name;
              nameEl.replaceWith(inp);
              inp.focus(); inp.select();
              function finish() {
                var v = inp.value.trim();
                if (v) st.layers[idx].name = v.slice(0, 48);
                renderLayersList();
              }
              inp.addEventListener("blur", finish);
              inp.addEventListener("keydown", function (ke) {
                if (ke.key === "Enter") finish();
                else if (ke.key === "Escape") renderLayersList();
              });
            });
          }

          // Interactive canvas
          viewCanvas = root.querySelector("#aztvCanvas");
          viewCtx = viewCanvas.getContext("2d");
          viewCanvas.style.cursor = (!st.showTools || st.tool === "hand") ? "grab" : "crosshair";

          viewCanvas.addEventListener("pointerenter", function () {
            setCanvasSpotlightSuppressed(true);
          });

          viewCanvas.addEventListener("contextmenu", function (ev) {
            if (activeTransformBox()) ev.preventDefault();
          });

          viewCanvas.addEventListener("wheel", function (ev) {
            ev.preventDefault();
            var rect = viewCanvas.getBoundingClientRect();
            var factor = ev.deltaY < 0 ? 1.25 : 0.8;
            setZoomAt(st.zoom * factor, ev.clientX - rect.left, ev.clientY - rect.top);
          }, { passive: false });

          viewCanvas.addEventListener("pointerdown", function (ev) {
            if (expMenu) expMenu.classList.add("hidden");
            viewCanvas.setPointerCapture(ev.pointerId);
            var p = clientToPixel(ev.clientX, ev.clientY);

            // Middle click or Space+LMB always pans
            if (ev.button === 1 || (ev.button === 0 && ptr.spaceDown)) {
              ptr.mode = "pan";
              ptr.moved = false;
              ptr.commitOnRelease = false;
              ptr.startClientX = ev.clientX; ptr.startClientY = ev.clientY;
              ptr.startPanX = st.panX; ptr.startPanY = st.panY;
              viewCanvas.style.cursor = "grabbing";
              return;
            }

            // When Paint toolbar is OFF, never draw/edit — strictly view & pan
            if (!st.showTools) {
              if (ev.button === 0) {
                ptr.mode = "pan";
                ptr.moved = false;
                ptr.commitOnRelease = false;
                ptr.startClientX = ev.clientX; ptr.startClientY = ev.clientY;
                ptr.startPanX = st.panX; ptr.startPanY = st.panY;
                viewCanvas.style.cursor = "grabbing";
              }
              return;
            }

            // Active 8-point transform box (selection in Pan/View mode OR freshly created shape)
            var tb = activeTransformBox();
            if (tb) {
              // 1. RMB inside box -> rotate
              if (ev.button === 2 && isInsideXformBox(p.vx, p.vy)) {
                ev.preventDefault();
                var xfR = st.xform || liftSelectionToXform();
                if (!xfR) return;
                var scCx = st.panX + xfR.cx * st.zoom;
                var scCy = st.panY + xfR.cy * st.zoom;
                ptr.mode = "xform-rot";
                ptr.moved = false;
                ptr.xfStartAngle = xfR.angle;
                ptr.xfStartPtrAngle = Math.atan2(p.vy - scCy, p.vx - scCx);
                viewCanvas.style.cursor = "grabbing";
                scheduleDraw();
                return;
              }
              if (ev.button === 0) {
                // 2. LMB on any of the 8 handles -> scale
                var hHit = hitTestXformHandle(p.vx, p.vy);
                if (hHit) {
                  var xfS = st.xform || liftSelectionToXform();
                  if (!xfS) return;
                  var cs = Math.cos(xfS.angle), sn = Math.sin(xfS.angle);
                  var oppLx = hHit.fx !== 0 ? (-hHit.fx * xfS.w * 0.5) : 0;
                  var oppLy = hHit.fy !== 0 ? (-hHit.fy * xfS.h * 0.5) : 0;
                  ptr.mode = "xform-scale";
                  ptr.moved = false;
                  ptr.xfDir = hHit.dir;
                  ptr.xfFx = hHit.fx;
                  ptr.xfFy = hHit.fy;
                  ptr.xfStartW = xfS.w;
                  ptr.xfStartH = xfS.h;
                  ptr.xfAnchorWx = xfS.cx + oppLx * cs - oppLy * sn;
                  ptr.xfAnchorWy = xfS.cy + oppLx * sn + oppLy * cs;
                  viewCanvas.style.cursor = hHit.cursor;
                  scheduleDraw();
                  return;
                }
                // 3. LMB inside box -> move
                if (isInsideXformBox(p.vx, p.vy)) {
                  var xfM = st.xform || liftSelectionToXform();
                  if (!xfM) return;
                  ptr.mode = "xform-move";
                  ptr.moved = false;
                  ptr.startClientX = ev.clientX;
                  ptr.startClientY = ev.clientY;
                  ptr.xfStartCx = xfM.cx;
                  ptr.xfStartCy = xfM.cy;
                  viewCanvas.style.cursor = "move";
                  scheduleDraw();
                  return;
                }
                // 4. LMB outside box:
                //    - in Pan/View mode: drag pans, plain click commits active xform
                //    - in Shape/other mode: commits current xform and proceeds with tool!
                if (st.tool === "hand") {
                  ptr.mode = "pan";
                  ptr.moved = false;
                  ptr.commitOnRelease = !!st.xform;
                  ptr.startClientX = ev.clientX; ptr.startClientY = ev.clientY;
                  ptr.startPanX = st.panX; ptr.startPanY = st.panY;
                  viewCanvas.style.cursor = "grabbing";
                  return;
                }
                if (st.xform) commitXform();
              }
            }

            if (ev.button === 0 && st.tool === "hand") {
              ptr.mode = "pan";
              ptr.moved = false;
              ptr.commitOnRelease = false;
              ptr.startClientX = ev.clientX; ptr.startClientY = ev.clientY;
              ptr.startPanX = st.panX; ptr.startPanY = st.panY;
              viewCanvas.style.cursor = "grabbing";
              return;
            }
            if (ev.button !== 0) return;

            if (st.paste) {
              if (p.x >= st.paste.x && p.y >= st.paste.y && p.x < st.paste.x + st.paste.w && p.y < st.paste.y + st.paste.h) {
                ptr.mode = "paste";
                ptr.pasteOffX = p.x - st.paste.x;
                ptr.pasteOffY = p.y - st.paste.y;
                return;
              }
              commitPaste();
            }

            var layer = activeLayerObj();
            if (!layer) return;

            if (st.tool === "picker") {
              if (p.x >= 0 && p.y >= 0 && p.x < st.w && p.y < st.h && st.composite) {
                var si = (p.y * st.w + p.x) * 4;
                var slot = activeColor();
                slot[0] = st.composite[si]; slot[1] = st.composite[si + 1];
                slot[2] = st.composite[si + 2]; slot[3] = st.composite[si + 3];
                if (col1) col1.value = rgbToHex(st.color1[0], st.color1[1], st.color1[2]);
                if (col2) col2.value = rgbToHex(st.color2[0], st.color2[1], st.color2[2]);
                if (alphaInp) alphaInp.value = String(slot[3]);
              }
              return;
            }
            if (st.tool === "fill") {
              pushUndo();
              if (floodFillRgba(layer.pixels, st.w, st.h, p.x, p.y, activeColor(), st.sel)) {
                rebuildComposite(); setDirty(true);
              } else {
                st.undo.pop(); updateUndoButtons();
              }
              return;
            }
            if (st.tool === "brush" || st.tool === "eraser") {
              pushUndo();
              ptr.mode = "paint";
              ptr.lastPxX = p.x; ptr.lastPxY = p.y;
              stampBrush(layer, p.x, p.y, activeColor(), st.brushSize, st.tool === "eraser");
              rebuildComposite(); setDirty(true);
              return;
            }
            if (st.tool === "line" || st.tool === "rect" || st.tool === "ellipse") {
              ptr.mode = "shape";
              ptr.shapeX0 = ptr.shapeX1 = p.x;
              ptr.shapeY0 = ptr.shapeY1 = p.y;
              scheduleDraw();
              return;
            }
            if (st.tool === "select") {
              ptr.mode = "select";
              ptr.selX0 = clamp(p.x, 0, st.w);
              ptr.selY0 = clamp(p.y, 0, st.h);
              st.sel = null;
              scheduleDraw();
            }
          });

          viewCanvas.addEventListener("pointermove", function (ev) {
            setCanvasSpotlightSuppressed(true);
            var p = clientToPixel(ev.clientX, ev.clientY);
            var hoverChanged = p.x !== st.hoverX || p.y !== st.hoverY;
            st.hoverX = p.x; st.hoverY = p.y;
            if (hoverChanged) updateHoverReadout();

            if (ptr.mode === "pan") {
              if (!ptr.moved && (Math.abs(ev.clientX - ptr.startClientX) >= 3 || Math.abs(ev.clientY - ptr.startClientY) >= 3)) {
                ptr.moved = true;
              }
              st.panX = ptr.startPanX + (ev.clientX - ptr.startClientX);
              st.panY = ptr.startPanY + (ev.clientY - ptr.startClientY);
              scheduleDraw();
            } else if (ptr.mode === "xform-move" && st.xform) {
              ptr.moved = true;
              var ncx = ptr.xfStartCx + (ev.clientX - ptr.startClientX) / st.zoom;
              var ncy = ptr.xfStartCy + (ev.clientY - ptr.startClientY) / st.zoom;
              if (Math.abs(st.xform.angle) < 0.001) {
                var hw = st.xform.w * 0.5, hh = st.xform.h * 0.5;
                ncx = Math.round(ncx - hw) + hw;
                ncy = Math.round(ncy - hh) + hh;
              }
              st.xform.cx = ncx;
              st.xform.cy = ncy;
              scheduleDraw();
            } else if (ptr.mode === "xform-rot" && st.xform) {
              ptr.moved = true;
              var scCx = st.panX + st.xform.cx * st.zoom;
              var scCy = st.panY + st.xform.cy * st.zoom;
              var ang = Math.atan2(p.vy - scCy, p.vx - scCx);
              var nextA = ptr.xfStartAngle + (ang - ptr.xfStartPtrAngle);
              if (ev.shiftKey) {
                var step15 = Math.PI / 12;
                nextA = Math.round(nextA / step15) * step15;
              }
              st.xform.angle = nextA;
              scheduleDraw();
            } else if (ptr.mode === "xform-scale" && st.xform) {
              ptr.moved = true;
              var xf = st.xform;
              var wx = (p.vx - st.panX) / st.zoom;
              var wy = (p.vy - st.panY) / st.zoom;
              var cs = Math.cos(xf.angle), sn = Math.sin(xf.angle);
              var dx = wx - ptr.xfAnchorWx;
              var dy = wy - ptr.xfAnchorWy;
              var projX = dx * cs + dy * sn;
              var projY = -dx * sn + dy * cs;
              var nw = ptr.xfFx !== 0 ? Math.max(1, projX * ptr.xfFx) : ptr.xfStartW;
              var nh = ptr.xfFy !== 0 ? Math.max(1, projY * ptr.xfFy) : ptr.xfStartH;
              if (ev.shiftKey && ptr.xfFx !== 0 && ptr.xfFy !== 0) {
                var aspect = ptr.xfStartW / Math.max(1, ptr.xfStartH);
                if (nw / Math.max(1, nh) > aspect) nh = Math.max(1, nw / aspect);
                else nw = Math.max(1, nh * aspect);
              }
              if (Math.abs(xf.angle) < 0.001) { nw = Math.max(1, Math.round(nw)); nh = Math.max(1, Math.round(nh)); }
              var offX = ptr.xfFx !== 0 ? (ptr.xfFx * nw * 0.5) : 0;
              var offY = ptr.xfFy !== 0 ? (ptr.xfFy * nh * 0.5) : 0;
              xf.w = nw;
              xf.h = nh;
              xf.cx = ptr.xfAnchorWx + offX * cs - offY * sn;
              xf.cy = ptr.xfAnchorWy + offX * sn + offY * cs;
              if (xf.kind === "shape") syncXformCanvas();
              scheduleDraw();
            } else if (ptr.mode === "paint") {
              var layer = activeLayerObj();
              if (layer && (p.x !== ptr.lastPxX || p.y !== ptr.lastPxY)) {
                strokeLine(layer, ptr.lastPxX, ptr.lastPxY, p.x, p.y, activeColor(), st.brushSize, st.tool === "eraser");
                ptr.lastPxX = p.x; ptr.lastPxY = p.y;
                rebuildComposite();
              }
            } else if (ptr.mode === "shape") {
              ptr.shapeX1 = p.x; ptr.shapeY1 = p.y;
              scheduleDraw();
            } else if (ptr.mode === "select") {
              var cx = clamp(p.x, 0, st.w), cy = clamp(p.y, 0, st.h);
              var x0 = Math.min(ptr.selX0, cx), y0 = Math.min(ptr.selY0, cy);
              var x1 = Math.max(ptr.selX0, cx), y1 = Math.max(ptr.selY0, cy);
              st.sel = (x1 > x0 && y1 > y0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
              updateHoverReadout();
              scheduleDraw();
            } else if (ptr.mode === "paste" && st.paste) {
              st.paste.x = p.x - ptr.pasteOffX;
              st.paste.y = p.y - ptr.pasteOffY;
              scheduleDraw();
            } else {
              // Hover cursor feedback for active 8-point transform box
              var tbH = activeTransformBox();
              if (tbH && !ptr.spaceDown) {
                var hh = hitTestXformHandle(p.vx, p.vy);
                if (hh) viewCanvas.style.cursor = hh.cursor;
                else if (isInsideXformBox(p.vx, p.vy)) viewCanvas.style.cursor = "move";
                else viewCanvas.style.cursor = (!st.showTools || st.tool === "hand") ? "grab" : "crosshair";
              } else {
                viewCanvas.style.cursor = (!st.showTools || st.tool === "hand" || ptr.spaceDown) ? "grab" : "crosshair";
              }
              if (hoverChanged && st.showTools && st.tool !== "hand" && !st.xform) {
                scheduleDraw();
              }
            }
          });

          function endPointer() {
            if (!ptr.mode) return;
            var m = ptr.mode;
            var wasMoved = ptr.moved;
            var shouldCommit = ptr.commitOnRelease;
            ptr.mode = null;
            ptr.moved = false;
            ptr.commitOnRelease = false;
            viewCanvas.style.cursor = (!st.showTools || st.tool === "hand" || ptr.spaceDown) ? "grab" : "crosshair";
            if (m === "pan" && !wasMoved && shouldCommit && st.xform) {
              commitXform();
              return;
            }
            if (m === "xform-move" || m === "xform-scale" || m === "xform-rot") {
              scheduleDraw();
              return;
            }
            if (m === "shape") {
              createShapeXform(st.tool, ptr.shapeX0, ptr.shapeY0, ptr.shapeX1, ptr.shapeY1);
            }
          }
          viewCanvas.addEventListener("pointerup", endPointer);
          viewCanvas.addEventListener("pointercancel", endPointer);
          viewCanvas.addEventListener("pointerleave", function () {
            setCanvasSpotlightSuppressed(false);
            st.hoverX = -1; st.hoverY = -1;
            updateHoverReadout();
            scheduleDraw();
          });

          var lastRootW = 0;
          function syncWideClass() {
            var w = root.clientWidth || box.clientWidth || 0;
            if (w <= 0) return;
            root.classList.toggle("is-wide", w >= 860);
            if (w < 640 && (lastRootW === 0 || lastRootW >= 640 || w < 460)) {
              if (st.showLayers) {
                st.showLayers = false;
                st.layersAutoHidden = true;
                syncLayersDom();
              }
            } else if (w >= 680) {
              if (st.layersAutoHidden && !st.showLayers) {
                st.showLayers = true;
                st.layersAutoHidden = false;
                syncLayersDom();
              }
            }
            lastRootW = w;
          }
          syncWideClass();
          if (typeof ResizeObserver !== "undefined") {
            resizeObs = new ResizeObserver(function () { syncWideClass(); scheduleDraw(); });
            resizeObs.observe(root);
            resizeObs.observe(viewCanvas);
          }
          scheduleDraw();
        }

        function onDocClick() {
          var m = root.querySelector("#aztvExportMenu");
          if (m) m.classList.add("hidden");
        }
        document.addEventListener("click", onDocClick);

        function isTypingTarget(el) {
          if (!el) return false;
          var tag = (el.tagName || "").toUpperCase();
          if (tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable) return true;
          if (tag === "INPUT") {
            var type = String(el.type || "text").toLowerCase();
            return type !== "range" && type !== "color" && type !== "checkbox" && type !== "radio" && type !== "button" && type !== "submit" && type !== "file";
          }
          return false;
        }

        function isEditorActive() {
          if (win.AzCustomEditors && win.AzCustomEditors.isActiveBox) {
            return win.AzCustomEditors.isActiveBox(box);
          }
          return !box.classList.contains("hidden") && !win._azGameHasFocus;
        }

        function onKeyDown(ev) {
          if (!isEditorActive()) return;
          var mod = (ev.ctrlKey || ev.metaKey) && !ev.altKey;
          var code = ev.code || "";
          if (mod && (code === "KeyS" || ev.key === "s" || ev.key === "S")) {
            ev.preventDefault();
            ev.stopPropagation();
            if (st.dirty) doSave();
            return;
          }
          if (isTypingTarget(ev.target)) return;
          if (mod && (code === "KeyZ" || ev.key === "z" || ev.key === "Z")) {
            ev.preventDefault();
            ev.stopPropagation();
            if (ev.shiftKey) doRedo(); else doUndo();
            return;
          }
          if (mod && (code === "KeyY" || ev.key === "y" || ev.key === "Y")) {
            ev.preventDefault();
            ev.stopPropagation();
            doRedo();
            return;
          }
          if (mod && (code === "KeyC" || ev.key === "c" || ev.key === "C") && st.sel) {
            ev.preventDefault(); ev.stopPropagation(); copySelection(); return;
          }
          if (mod && (code === "KeyX" || ev.key === "x" || ev.key === "X") && st.sel) {
            ev.preventDefault(); ev.stopPropagation(); cutSelection(); return;
          }
          if (mod && (code === "KeyV" || ev.key === "v" || ev.key === "V") && st.clipboard) {
            ev.preventDefault(); ev.stopPropagation(); startPaste(); return;
          }
          if ((code === "Delete" || ev.key === "Delete") && (st.xform || st.sel)) {
            ev.preventDefault();
            if (st.xform) {
              if (st.xform.kind === "selection") {
                var origPx = st.xform.origLayerPixels;
                var lDel = activeLayerObj();
                var cutPx = lDel ? new Uint8Array(lDel.pixels) : null;
                st.xform = null;
                if (lDel && origPx && cutPx) {
                  lDel.pixels.set(origPx);
                  pushUndo();
                  lDel.pixels.set(cutPx);
                  rebuildComposite(); setDirty(true);
                }
                updateSelectionBar();
              } else {
                cancelXform();
              }
            } else {
              deleteSelection();
            }
            return;
          }
          if ((code === "Enter" || ev.key === "Enter") && (st.xform || st.paste)) {
            ev.preventDefault();
            if (st.xform) commitXform(); else commitPaste();
            return;
          }
          if (code === "Escape" || ev.key === "Escape") {
            if (st.modal) { openModal(null); return; }
            if (st.xform) { cancelXform(); return; }
            if (st.paste) { cancelPaste(); return; }
            if (st.sel) { st.sel = null; updateHoverReadout(); scheduleDraw(); return; }
          }
          if (code === "Space" && st.loaded) {
            ev.preventDefault();
            ptr.spaceDown = true;
            if (viewCanvas && !ptr.mode) viewCanvas.style.cursor = "grab";
            return;
          }
          if (ev.ctrlKey || ev.metaKey || ev.altKey || !st.loaded) return;
          var codeMap = {
            KeyH: "hand", KeyB: "brush", KeyE: "eraser", KeyF: "fill",
            KeyI: "picker", KeyM: "select", KeyL: "line", KeyR: "rect", KeyO: "ellipse"
          };
          if (codeMap[code]) {
            var nextT = codeMap[code];
            if (st.xform && nextT !== "hand" && nextT !== st.xform.shapeTool) commitXform();
            st.tool = nextT;
            if (st.tool !== "hand") {
              st.lastPaintTool = st.tool;
              st.showTools = true;
            }
            renderShell();
            return;
          }
          if (code === "KeyG") { st.showGrid = !st.showGrid; renderShell(); }
          else if (code === "Digit0" || code === "Numpad0") fitToViewport();
          else if (code === "Digit1" || code === "Numpad1") setZoomAt(1);
          else if (code === "KeyX" && st.showTools) {
            var sw = root.querySelector("#aztvSwapCol");
            if (sw) sw.click();
          }
        }
        function onKeyUp(ev) {
          if (ev.code === "Space") {
            ptr.spaceDown = false;
            if (viewCanvas && !ptr.mode) viewCanvas.style.cursor = st.tool === "hand" ? "grab" : "crosshair";
          }
        }
        document.addEventListener("keydown", onKeyDown);
        document.addEventListener("keyup", onKeyUp);

        renderShell();

        if (!st.empty) {
          var decPromise = ext === ".tga"
            ? new Promise(function (res, rej) { try { res(decodeTga(ctx.bytes)); } catch (e) { rej(e); } })
            : decodeBrowserImage(ctx.bytes, ext);

          decPromise.then(function (decoded) {
            if (disposed) return;
            st.w = decoded.width;
            st.h = decoded.height;
            st.formatLabel = decoded.format || ext.slice(1).toUpperCase();
            st.tgaMeta = ext === ".tga" ? { bpp: decoded.bpp, rle: decoded.rle } : null;
            st.layers = [{ name: T("Слой 1", "Layer 1"), visible: true, opacity: 1, pixels: decoded.rgba }];
            st.activeLayer = 0;
            st.loaded = true;
            rebuildComposite();
            renderShell();
            requestAnimationFrame(fitToViewport);
          }, function (err) {
            if (disposed) return;
            st.error = String((err && err.message) || err);
            renderShell();
          });
        }

        return {
          onI18n: function () { renderShell(); scheduleDraw(); },
          onActivate: function () { syncWideClass(); scheduleDraw(); },
          onDeactivate: function () { setCanvasSpotlightSuppressed(false); },
          dispose: function () {
            disposed = true;
            setCanvasSpotlightSuppressed(false);
            if (rafId) cancelAnimationFrame(rafId);
            if (resizeObs) { try { resizeObs.disconnect(); } catch (_) {} }
            document.removeEventListener("click", onDocClick);
            document.removeEventListener("keydown", onKeyDown);
            document.removeEventListener("keyup", onKeyUp);
            if (typeof ctx.onDirtyChange === "function") ctx.onDirtyChange(false);
          }
        };
      }
    });
  }

  return {
    decodeTga: decodeTga,
    encodeTga: encodeTga,
    encodeBmp: encodeBmp,
    hasTransparency: hasTransparency,
    compositeLayers: compositeLayers,
    floodFillRgba: floodFillRgba,
    flipPixelsH: flipPixelsH,
    flipPixelsV: flipPixelsV,
    rotatePixels90: rotatePixels90,
    cropPixels: cropPixels,
    resizePixelsNearest: resizePixelsNearest,
    _registerEditor: registerEditor
  };
});
