/* ==========================================================================
 * AzForge Studio — Azangara Bitmap Font Codec & Engine-Accurate Layout Engine
 *
 * Parses and edits Azangara font scripts ($textures / $chars_data / $char),
 * converts UTF-8 <-> Windows-1251 byte codes (0..255), and reproduces the
 * exact layout and baseline math of Azangara's nsFont (Font_DrawText /
 * Font_Measure / Render_DrawQuad):
 *   - Y-up bottom-baseline coordinates:
 *       bottom = baselineY - offs.y * scaleY
 *       top    = baselineY - (offs.y + size.y) * scaleY
 *   - Space (0x20) advance comes from glyph[32]: (size.x + offs.x) * scaleX
 *   - Proportional advance: (size.x + offs.x) * scaleX; left = penX + offs.x * scaleX
 *   - Tabular fixedWidth mode: centers glyph inside fixedWidth cell
 *   - Comment-preserving in-place serialization back to .txt
 * ========================================================================== */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.AzFontCodec = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  /* ---------- Full Windows-1251 <-> Unicode Mapping ---------- */
  // High bytes 0x80..0xFF -> Unicode codepoint
  var CP1251_HIGH = [
    0x0402, 0x0403, 0x201A, 0x0453, 0x201E, 0x2026, 0x2020, 0x2021,
    0x20AC, 0x2030, 0x0409, 0x2039, 0x040A, 0x040C, 0x040B, 0x040F,
    0x0452, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014,
    0x0098, 0x2122, 0x0459, 0x203A, 0x045A, 0x045C, 0x045B, 0x045F,
    0x00A0, 0x040E, 0x045E, 0x0408, 0x00A4, 0x0490, 0x00A6, 0x00A7,
    0x0401, 0x00A9, 0x0404, 0x00AB, 0x00AC, 0x00AD, 0x00AE, 0x0407,
    0x00B0, 0x00B1, 0x0406, 0x0456, 0x0491, 0x00B5, 0x00B6, 0x00B7,
    0x0451, 0x2116, 0x0454, 0x00BB, 0x0458, 0x0405, 0x0455, 0x0457,
    0x0410, 0x0411, 0x0412, 0x0413, 0x0414, 0x0415, 0x0416, 0x0417,
    0x0418, 0x0419, 0x041A, 0x041B, 0x041C, 0x041D, 0x041E, 0x041F,
    0x0420, 0x0421, 0x0422, 0x0423, 0x0424, 0x0425, 0x0426, 0x0427,
    0x0428, 0x0429, 0x042A, 0x042B, 0x042C, 0x042D, 0x042E, 0x042F,
    0x0430, 0x0431, 0x0432, 0x0433, 0x0434, 0x0435, 0x0436, 0x0437,
    0x0438, 0x0439, 0x043A, 0x043B, 0x043C, 0x043D, 0x043E, 0x043F,
    0x0440, 0x0441, 0x0442, 0x0443, 0x0444, 0x0445, 0x0446, 0x0447,
    0x0448, 0x0449, 0x044A, 0x044B, 0x044C, 0x044D, 0x044E, 0x044F
  ];

  // Windows-1252 high bytes 0x80..0x9F (0xA0..0xFF match Unicode U+00A0..U+00FF)
  var CP1252_80_9F = [
    0x20AC, 0x0081, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021,
    0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008D, 0x017D, 0x008F,
    0x0090, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014,
    0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x009D, 0x017E, 0x0178
  ];

  var UNICODE_TO_CP1251 = Object.create(null);
  var UNICODE_TO_CP1252 = Object.create(null);
  for (var ci = 0; ci < 128; ci++) {
    UNICODE_TO_CP1251[ci] = ci;
    UNICODE_TO_CP1252[ci] = ci;
  }
  for (var hi = 0; hi < 128; hi++) {
    UNICODE_TO_CP1251[CP1251_HIGH[hi]] = 128 + hi;
    var u52 = hi < 32 ? CP1252_80_9F[hi] : (128 + hi);
    UNICODE_TO_CP1252[u52] = 128 + hi;
  }

  function codeToChar(code, charset) {
    var c = code & 0xFF;
    if (c < 0x20 || c === 0x7F) return "";
    if (c < 0x80) return String.fromCharCode(c);
    if (charset === "cp1252") {
      var u2 = c < 0xA0 ? CP1252_80_9F[c - 0x80] : c;
      return u2 ? String.fromCharCode(u2) : "";
    }
    var u = CP1251_HIGH[c - 0x80];
    return u ? String.fromCharCode(u) : "";
  }

  function cp1251ToChar(code) { return codeToChar(code, "cp1251"); }

  function codeLabel(code, charset) {
    var c = code & 0xFF;
    if (c === 0x20) return "SPC";
    if (c === 0x09) return "TAB";
    if (c === 0x0A) return "LF";
    if (c === 0x0D) return "CR";
    if (c === 0xA0) return "NBSP";
    if (c < 0x20 || c === 0x7F) return "0x" + (c < 16 ? "0" : "") + c.toString(16).toUpperCase();
    return codeToChar(c, charset);
  }

  function cp1251Label(code) { return codeLabel(code, "cp1251"); }

  function unicodeToCode(ch, charset) {
    if (ch == null || ch === "") return -1;
    var u = typeof ch === "number" ? ch : ch.charCodeAt(0);
    var map = charset === "cp1252" ? UNICODE_TO_CP1252 : UNICODE_TO_CP1251;
    var mapped = map[u];
    return mapped !== undefined ? mapped : -1;
  }

  function unicodeToCp1251(ch) { return unicodeToCode(ch, "cp1251"); }

  function stringToBytes(str, charset) {
    var s = String(str == null ? "" : str);
    var map = charset === "cp1252" ? UNICODE_TO_CP1252 : UNICODE_TO_CP1251;
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) {
      var u = s.charCodeAt(i);
      var b = map[u];
      out[i] = b !== undefined ? b : 0x3F;
    }
    return out;
  }

  function stringToCp1251Bytes(str) { return stringToBytes(str, "cp1251"); }

  /* ---------- Number Formatting ---------- */
  function fmtNum(v) {
    var n = Number(v);
    if (!isFinite(n)) return "0";
    if (Math.abs(n) < 1e-6) return "0";
    var r = Math.round(n * 1000) / 1000;
    if (Math.abs(r - Math.round(r)) < 1e-6) return String(Math.round(r));
    return String(r);
  }

  function hexByte(code) {
    var c = code & 0xFF;
    return (c < 16 ? "0" : "") + c.toString(16).toUpperCase();
  }

  /* ---------- Tokenizer with Comment Skipping & Exact Source Spans ---------- */
  function buildLineIndex(src) {
    var starts = [0];
    for (var i = 0; i < src.length; i++) {
      if (src.charCodeAt(i) === 10) starts.push(i + 1);
    }
    return starts;
  }

  function offsetToLine(lineStarts, off) {
    var lo = 0, hi = lineStarts.length - 1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= off) lo = mid + 1;
      else hi = mid - 1;
    }
    return Math.max(1, hi + 1);
  }

  function tokenizeFontScript(src) {
    var tokens = [];
    var n = src.length;
    var i = 0;
    while (i < n) {
      var c = src.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) { i++; continue; }
      // // line comment
      if (c === 47 && i + 1 < n && src.charCodeAt(i + 1) === 47) {
        i += 2;
        while (i < n && src.charCodeAt(i) !== 10) i++;
        continue;
      }
      // /* block comment */
      if (c === 47 && i + 1 < n && src.charCodeAt(i + 1) === 42) {
        i += 2;
        while (i < n && !(src.charCodeAt(i) === 42 && i + 1 < n && src.charCodeAt(i + 1) === 47)) i++;
        if (i < n) i += 2;
        continue;
      }
      // Braces
      if (c === 123 || c === 125) {
        tokens.push({ type: c === 123 ? "{" : "}", val: src[i], start: i, end: i + 1 });
        i++;
        continue;
      }
      // Quoted string
      if (c === 34) {
        var s0 = i++;
        var val = "";
        while (i < n) {
          var sc = src.charCodeAt(i);
          if (sc === 92 && i + 1 < n) {
            val += src[i + 1];
            i += 2;
            continue;
          }
          if (sc === 34) { i++; break; }
          if (sc === 10 || sc === 13) break;
          val += src[i++];
        }
        tokens.push({ type: "str", val: val, start: s0, end: i });
        continue;
      }
      // Word / $keyword / number
      var w0 = i;
      while (i < n) {
        var wc = src.charCodeAt(i);
        if (wc === 32 || wc === 9 || wc === 10 || wc === 13 || wc === 123 || wc === 125 || wc === 34) break;
        if (wc === 47 && i + 1 < n && (src.charCodeAt(i + 1) === 47 || src.charCodeAt(i + 1) === 42)) break;
        i++;
      }
      var raw = src.slice(w0, i);
      if (raw.charCodeAt(0) === 36) {
        tokens.push({ type: "key", val: raw.toLowerCase(), raw: raw, start: w0, end: i });
      } else {
        var num = Number(raw);
        if (raw !== "" && !isNaN(num)) {
          tokens.push({ type: "num", val: num, raw: raw, start: w0, end: i });
        } else {
          tokens.push({ type: "word", val: raw, start: w0, end: i });
        }
      }
    }
    return tokens;
  }

  /* ---------- Glyph Classification & Font Parsing ---------- */
  function isPlaceholderGlyph(g) {
    if (!g) return true;
    // Game scripts fill unused slots with $size 1 1 or $size 0.9 0.9 at $coord 0 0
    return g.w <= 1.5 && g.h <= 1.5;
  }

  function parseCharSpec(input, charset) {
    var raw = String(input == null ? "" : input);
    if (raw === " ") {
      return { code: 32, ch: " ", label: codeLabel(32, charset), hex: hexByte(32) };
    }
    var s = raw.trim();
    if (!s) return null;
    var code = -1;
    if (/^0x[0-9a-f]{1,2}$/i.test(s)) {
      code = parseInt(s.slice(2), 16);
    } else if (/^\d{1,3}$/.test(s)) {
      code = parseInt(s, 10);
    } else if (s.length === 1) {
      code = unicodeToCode(s, charset);
    } else if (/^'(.)'$/.test(s)) {
      code = unicodeToCode(s.charAt(1), charset);
    }
    if (code < 0 || code > 255 || isNaN(code)) return null;
    return {
      code: code,
      ch: codeToChar(code, charset),
      label: codeLabel(code, charset),
      hex: hexByte(code)
    };
  }

  function defaultNewGlyphSize(font) {
    var ws = [], hs = [];
    if (font && font.glyphs) {
      for (var c = 0; c < 256; c++) {
        var g = font.glyphs[c];
        if (!g || isPlaceholderGlyph(g)) continue;
        if (g.w > 1.5 && g.h > 1.5) { ws.push(g.w); hs.push(g.h); }
      }
    }
    if (!ws.length) return { w: 16, h: 16 };
    ws.sort(function (a, b) { return a - b; });
    hs.sort(function (a, b) { return a - b; });
    return {
      w: Math.max(4, Math.round(ws[ws.length >> 1])),
      h: Math.max(4, Math.round(hs[hs.length >> 1]))
    };
  }

  function createEmptyGlyph(code) {
    return {
      code: code & 0xFF,
      texId: 0,
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      offsX: 0,
      offsY: 0,
      span: null,
      line: 0
    };
  }

  function cloneGlyph(g) {
    return {
      code: g.code,
      texId: g.texId,
      x: g.x,
      y: g.y,
      w: g.w,
      h: g.h,
      offsX: g.offsX,
      offsY: g.offsY,
      span: g.span ? { start: g.span.start, end: g.span.end } : null,
      line: g.line || 0
    };
  }

  function parseFontScript(text) {
    var src = String(text == null ? "" : text);
    var lineStarts = buildLineIndex(src);
    var tokens = tokenizeFontScript(src);
    var textures = [];
    var glyphs = new Array(256);
    var glyphList = [];
    var texturesSpan = null;
    var charsDataSpan = null;
    var warnings = [];

    var i = 0;
    function skipBalancedBlock() {
      if (i >= tokens.length || tokens[i].type !== "{") return;
      var depth = 0;
      while (i < tokens.length) {
        if (tokens[i].type === "{") depth++;
        else if (tokens[i].type === "}") {
          depth--;
          i++;
          if (depth <= 0) break;
          continue;
        }
        i++;
      }
    }

    while (i < tokens.length) {
      var tk = tokens[i];
      if (tk.type === "key" && tk.val === "$textures" && i + 1 < tokens.length && tokens[i + 1].type === "{") {
        var tStart = tk.start;
        i += 2; // skip $textures {
        while (i < tokens.length && tokens[i].type !== "}") {
          if (tokens[i].type === "key" && tokens[i].val === "$tex") {
            var texStart = tokens[i].start;
            i++;
            if (i < tokens.length && (tokens[i].type === "str" || tokens[i].type === "word")) {
              textures.push({
                index: textures.length,
                path: tokens[i].val,
                line: offsetToLine(lineStarts, texStart),
                span: { start: texStart, end: tokens[i].end }
              });
              i++;
            }
          } else {
            i++;
          }
        }
        var tEnd = i < tokens.length ? tokens[i].end : src.length;
        texturesSpan = { start: tStart, end: tEnd };
        if (i < tokens.length && tokens[i].type === "}") i++;
        continue;
      }

      if (tk.type === "key" && tk.val === "$chars_data" && i + 1 < tokens.length && tokens[i + 1].type === "{") {
        var cStart = tk.start;
        var closeBraceIdx = -1;
        i += 2; // skip $chars_data {
        while (i < tokens.length && tokens[i].type !== "}") {
          if (tokens[i].type === "key" && tokens[i].val === "$char" && i + 1 < tokens.length && tokens[i + 1].type === "{") {
            var chStart = tokens[i].start;
            i += 2; // skip $char {
            var g = {
              code: -1,
              texId: 0,
              x: 0,
              y: 0,
              w: 0,
              h: 0,
              offsX: 0,
              offsY: 0,
              span: null,
              line: offsetToLine(lineStarts, chStart)
            };
            while (i < tokens.length && tokens[i].type !== "}") {
              if (tokens[i].type === "key") {
                var k = tokens[i].val;
                i++;
                if (k === "$code" && i < tokens.length && tokens[i].type === "num") {
                  g.code = Math.trunc(tokens[i].val);
                  i++;
                } else if (k === "$tex_id" && i < tokens.length && tokens[i].type === "num") {
                  g.texId = Math.max(0, Math.trunc(tokens[i].val));
                  i++;
                } else if (k === "$coord" && i + 1 < tokens.length && tokens[i].type === "num" && tokens[i + 1].type === "num") {
                  g.x = tokens[i].val;
                  g.y = tokens[i + 1].val;
                  i += 2;
                } else if (k === "$size" && i + 1 < tokens.length && tokens[i].type === "num" && tokens[i + 1].type === "num") {
                  g.w = tokens[i].val;
                  g.h = tokens[i + 1].val;
                  i += 2;
                } else if (k === "$offs" && i + 1 < tokens.length && tokens[i].type === "num" && tokens[i + 1].type === "num") {
                  g.offsX = tokens[i].val;
                  g.offsY = tokens[i + 1].val;
                  i += 2;
                }
              } else {
                i++;
              }
            }
            var chEnd = i < tokens.length ? tokens[i].end : src.length;
            g.span = { start: chStart, end: chEnd };
            if (i < tokens.length && tokens[i].type === "}") i++;
            if (g.code >= 0 && g.code < 256) {
              glyphs[g.code] = g;
              glyphList.push(g);
            } else {
              warnings.push("Invalid $code " + g.code + " at line " + g.line);
            }
          } else if (tokens[i].type === "{") {
            skipBalancedBlock();
          } else {
            i++;
          }
        }
        closeBraceIdx = i < tokens.length ? tokens[i].start : src.length;
        var cEnd = i < tokens.length ? tokens[i].end : src.length;
        charsDataSpan = { start: cStart, end: cEnd, closeBrace: closeBraceIdx };
        if (i < tokens.length && tokens[i].type === "}") i++;
        continue;
      }

      i++;
    }

    var font = {
      textures: textures,
      glyphs: glyphs,
      glyphList: glyphList,
      texturesSpan: texturesSpan,
      charsDataSpan: charsDataSpan,
      warnings: warnings,
      stats: null
    };
    recomputeStats(font);
    return font;
  }

  function recomputeStats(font) {
    var totalDefined = 0;
    var activeCount = 0;
    var placeholderCount = 0;
    var maxH = 0;
    var minBot = Infinity;
    var maxTop = -Infinity;
    var hasUpper = false, hasLower = false, hasDigits = false, hasCyrUpper = false, hasCyrLower = false, hasPunct = false;
    var activeCodes = [];

    for (var c = 0; c < 256; c++) {
      var g = font.glyphs[c];
      if (!g) continue;
      totalDefined++;
      if (isPlaceholderGlyph(g)) {
        placeholderCount++;
      } else {
        activeCount++;
        activeCodes.push(c);
        if (g.h > maxH) maxH = g.h;
        if (g.offsY < minBot) minBot = g.offsY;
        if (g.offsY + g.h > maxTop) maxTop = g.offsY + g.h;
        if (c >= 65 && c <= 90) hasUpper = true;
        else if (c >= 97 && c <= 122) hasLower = true;
        else if (c >= 48 && c <= 57) hasDigits = true;
        else if (c >= 192 && c <= 223) hasCyrUpper = true;
        else if (c >= 224 && c <= 255) hasCyrLower = true;
        else if (c >= 33 && c <= 47 || c >= 58 && c <= 64) hasPunct = true;
      }
    }

    var sp = font.glyphs[32];
    var spaceAdvance = sp ? (sp.w + sp.offsX) : (activeCount > 0 ? Math.max(8, Math.round(maxH * 0.45)) : 16);
    var lineHeight = maxH > 0 ? maxH : 16;
    if (isFinite(minBot) && isFinite(maxTop) && (maxTop - minBot) > lineHeight && (maxTop - minBot) < lineHeight * 2.5) {
      // Keep natural ascender+descender span for normal text fonts (ignore way.txt map offsets)
      lineHeight = maxTop - minBot;
    }

    // Detect if this is a special map/sprite font like way.txt (huge vertical offsY spread)
    var isSpriteOffsetMap = isFinite(minBot) && isFinite(maxTop) && (maxTop - minBot) > Math.max(120, maxH * 4);

    font.stats = {
      totalDefined: totalDefined,
      activeCount: activeCount,
      placeholderCount: placeholderCount,
      pageCount: font.textures.length,
      tallestGlyph: maxH,
      lineHeight: lineHeight,
      spaceAdvance: spaceAdvance,
      minBot: isFinite(minBot) ? minBot : 0,
      maxTop: isFinite(maxTop) ? maxTop : maxH,
      hasUpper: hasUpper,
      hasLower: hasLower,
      hasDigits: hasDigits,
      hasCyrUpper: hasCyrUpper,
      hasCyrLower: hasCyrLower,
      hasPunct: hasPunct,
      isSpriteOffsetMap: isSpriteOffsetMap,
      activeCodes: activeCodes
    };
    return font.stats;
  }

  function suggestPreviewText(font) {
    var st = (font && font.stats) || recomputeStats(font);
    if (st.isSpriteOffsetMap) {
      // e.g. way.txt: pick first few active printable symbols
      var s = "";
      for (var i = 0; i < st.activeCodes.length && s.length < 16; i++) {
        var ch = cp1251ToChar(st.activeCodes[i]);
        if (ch && ch !== " ") s += ch;
      }
      return s || "0123456789";
    }
    if (st.hasLower && st.hasUpper && st.hasCyrLower && st.hasDigits) {
      var cyrWord = (font.glyphs[240] && !isPlaceholderGlyph(font.glyphs[240])) ? "Азангара" : "АБВГД абвгд";
      return 'Azangara "Quest" — g, p, q, y, Q!\n' + cyrWord + ": 0123456789";
    }
    if (st.hasLower && st.hasUpper && st.hasPunct) {
      return "Azangara \"Quest\" — g, p, q, y, Q!\n0123456789";
    }
    if (st.hasUpper && st.hasDigits) {
      return "AZANGARA QUEST\n0123456789";
    }
    if (st.hasUpper) {
      return "AZANGARA QUEST\nPLAY OPTIONS";
    }
    if (st.hasDigits) {
      var hasColon = font.glyphs[58] && !isPlaceholderGlyph(font.glyphs[58]);
      return hasColon ? "0123456789  12:45" : "0123456789";
    }
    if (st.hasCyrUpper) {
      return "АЗАНГАРА";
    }
    var fallback = "";
    for (var k = 0; k < st.activeCodes.length && fallback.length < 24; k++) {
      var c2 = cp1251ToChar(st.activeCodes[k]);
      if (c2) fallback += c2;
    }
    return fallback || "AZANGARA 0123456789";
  }

  /* ---------- Engine-Accurate Text Layout & Measurement ---------- */
  // Matches Azangara's Font_DrawText (0x004253F0), Font_Measure (0x00425760),
  // and Render_DrawQuad (0x00479730) in Y-down screen coordinates:
  //   screenY = baselineY - worldY_above_baseline
  //   bottom  = baselineY - offs.y * scaleY
  //   top     = baselineY - (offs.y + size.y) * scaleY
  function layoutText(font, text, opts) {
    opts = opts || {};
    var scaleX = Number(opts.scaleX != null ? opts.scaleX : (opts.scale != null ? opts.scale : 1));
    var scaleY = Number(opts.scaleY != null ? opts.scaleY : (opts.scale != null ? opts.scale : 1));
    if (!isFinite(scaleX) || scaleX <= 0) scaleX = 1;
    if (!isFinite(scaleY) || scaleY <= 0) scaleY = 1;

    var fixedWidth = Number(opts.fixedWidth) || 0;
    var charset = opts.charset === "cp1252" ? "cp1252" : "cp1251";
    var parseDollarSpacers = opts.parseDollarSpacers !== false;
    var align = opts.align || "left"; // "left" | "center" | "right"
    var st = (font && font.stats) || recomputeStats(font);
    var naturalLineH = st.isSpriteOffsetMap
      ? (st.tallestGlyph || 16)
      : Math.max(st.tallestGlyph || 16, st.lineHeight || 16);
    var baseLineStep = Number(opts.lineHeight) > 0
      ? Number(opts.lineHeight)
      : Math.max(14, Math.round(naturalLineH * 1.32));
    var lineStepY = baseLineStep * scaleY;

    var rawLines = String(text == null ? "" : text).replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    var lines = [];
    var allGlyphs = [];
    var missingChars = [];
    var placeholderChars = [];
    var missingSeen = Object.create(null);
    var phSeen = Object.create(null);

    var spaceGlyph = font.glyphs[32];
    var spaceAdvUnscaled = spaceGlyph ? (spaceGlyph.w + spaceGlyph.offsX) : st.spaceAdvance;

    var maxLineAdvance = 0;

    for (var li = 0; li < rawLines.length; li++) {
      var lineStr = rawLines[li];
      var bytes = stringToBytes(lineStr, charset);
      var penX = 0;
      var baselineY = li * lineStepY;
      var lineGlyphs = [];

      for (var bi = 0; bi < bytes.length; bi++) {
        var code = bytes[bi];
        var ch = lineStr[bi] || codeToChar(code, charset);

        // Optional Azangara menu $N / $NNN horizontal spacer token (2px per unit)
        if (parseDollarSpacers && code === 0x24 && bi + 1 < bytes.length && bytes[bi + 1] >= 0x30 && bytes[bi + 1] <= 0x39) {
          var amount = 0;
          if (bi + 3 < bytes.length &&
              bytes[bi + 2] >= 0x30 && bytes[bi + 2] <= 0x39 &&
              bytes[bi + 3] >= 0x30 && bytes[bi + 3] <= 0x39) {
            amount = (bytes[bi + 1] - 0x30) * 100 + (bytes[bi + 2] - 0x30) * 10 + (bytes[bi + 3] - 0x30);
            bi += 3;
          } else {
            amount = (bytes[bi + 1] - 0x30);
            bi += 1;
          }
          var spW = amount * 2.0 * scaleX;
          lineGlyphs.push({
            index: allGlyphs.length,
            line: li,
            code: -2,
            ch: "$" + amount,
            isSpacer: true,
            spacerAmount: amount,
            penX: penX,
            advance: spW,
            left: penX,
            right: penX + spW,
            top: baselineY - (st.tallestGlyph || 16) * scaleY,
            bottom: baselineY
          });
          penX += spW;
          continue;
        }

        // Space (0x20): engine skips drawing quad, advances by (glyph[32].w + glyph[32].offsX) * scaleX (or fixedWidth * scaleX)
        if (code === 0x20) {
          var advSpace = (fixedWidth > 0 ? fixedWidth : spaceAdvUnscaled) * scaleX;
          lineGlyphs.push({
            index: allGlyphs.length,
            line: li,
            code: 32,
            ch: " ",
            texId: spaceGlyph ? spaceGlyph.texId : 0,
            coord: spaceGlyph ? { x: spaceGlyph.x, y: spaceGlyph.y } : { x: 0, y: 0 },
            size: spaceGlyph ? { w: spaceGlyph.w, h: spaceGlyph.h } : { w: 0, h: 0 },
            offs: spaceGlyph ? { x: spaceGlyph.offsX, y: spaceGlyph.offsY } : { x: spaceAdvUnscaled, y: 0 },
            isSpace: true,
            isPlaceholder: false,
            isMissing: !spaceGlyph,
            penX: penX,
            advance: advSpace,
            left: penX,
            right: penX + advSpace,
            top: baselineY - (st.tallestGlyph || 16) * scaleY,
            bottom: baselineY
          });
          penX += advSpace;
          continue;
        }

        var g = font.glyphs[code];
        if (!g) {
          if (!missingSeen[code]) { missingSeen[code] = true; missingChars.push({ code: code, ch: ch }); }
          continue;
        }

        var isPh = isPlaceholderGlyph(g);
        if (isPh && !phSeen[code]) {
          phSeen[code] = true;
          placeholderChars.push({ code: code, ch: ch });
        }

        var gw = g.w * scaleX;
        var gh = g.h * scaleY;
        var drawX = penX;
        var adv = 0;
        if (fixedWidth > 0) {
          drawX = penX + (fixedWidth - g.w) * 0.5 * scaleX;
          adv = fixedWidth * scaleX;
        } else {
          adv = (g.w + g.offsX) * scaleX;
        }

        var left = drawX + g.offsX * scaleX;
        var right = left + gw;
        // Authentic Azangara Render_DrawQuad (Y-up bottom-baseline -> screen Y-down):
        var bottom = baselineY - g.offsY * scaleY;
        var top = bottom - gh;

        lineGlyphs.push({
          index: allGlyphs.length,
          line: li,
          code: code,
          ch: ch,
          texId: g.texId,
          coord: { x: g.x, y: g.y },
          size: { w: g.w, h: g.h },
          offs: { x: g.offsX, y: g.offsY },
          isSpace: false,
          isSpacer: false,
          isPlaceholder: isPh,
          isMissing: false,
          penX: penX,
          advance: adv,
          left: left,
          top: top,
          right: right,
          bottom: bottom,
          baselineY: baselineY
        });
        penX += adv;
      }

      if (penX > maxLineAdvance) maxLineAdvance = penX;
      lines.push({
        index: li,
        text: lineStr,
        baselineY: baselineY,
        advanceWidth: penX,
        shiftX: 0,
        glyphs: lineGlyphs
      });
    }

    // Apply horizontal alignment across multi-line block
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    var hasVisual = false;
    var idxCounter = 0;

    for (var l = 0; l < lines.length; l++) {
      var ln = lines[l];
      var shift = 0;
      if (align === "center") shift = (maxLineAdvance - ln.advanceWidth) * 0.5;
      else if (align === "right") shift = maxLineAdvance - ln.advanceWidth;
      ln.shiftX = shift;

      for (var j = 0; j < ln.glyphs.length; j++) {
        var gl = ln.glyphs[j];
        gl.index = idxCounter++;
        gl.left += shift;
        gl.right += shift;
        gl.penX += shift;
        allGlyphs.push(gl);
        if (!gl.isSpace && !gl.isSpacer) {
          if (gl.left < minX) minX = gl.left;
          if (gl.top < minY) minY = gl.top;
          if (gl.right > maxX) maxX = gl.right;
          if (gl.bottom > maxY) maxY = gl.bottom;
          hasVisual = true;
        }
      }
    }

    if (!hasVisual) {
      minX = 0;
      maxX = maxLineAdvance;
      minY = -(st.tallestGlyph || 16) * scaleY;
      maxY = (Math.max(1, lines.length) - 1) * lineStepY;
    }

    return {
      lines: lines,
      glyphs: allGlyphs,
      advanceWidth: maxLineAdvance,
      minX: minX,
      minY: minY,
      maxX: maxX,
      maxY: maxY,
      visualWidth: Math.max(0, maxX - minX),
      visualHeight: Math.max(0, maxY - minY),
      lineStepY: lineStepY,
      scaleX: scaleX,
      scaleY: scaleY,
      missingChars: missingChars,
      placeholderChars: placeholderChars
    };
  }

  /* ---------- Comment-Preserving Script Serializer ---------- */
  function formatCharBlock(g, indent, innerIndent, eol) {
    return (
      indent + "$char" + eol +
      indent + "{" + eol +
      innerIndent + "$code " + (g.code & 0xFF) + eol +
      innerIndent + "$tex_id " + Math.max(0, g.texId | 0) + eol +
      innerIndent + "$coord " + fmtNum(g.x) + " " + fmtNum(g.y) + eol +
      innerIndent + "$size " + fmtNum(g.w) + " " + fmtNum(g.h) + eol +
      innerIndent + "$offs " + fmtNum(g.offsX) + " " + fmtNum(g.offsY) + eol +
      indent + "}"
    );
  }

  function patchCharBlockInPlace(blockText, g) {
    var out = blockText;
    function replaceOrInsert(key, valueStr) {
      var re = new RegExp("(\\" + key + "[ \\t]+)([^\\r\\n/}]+)");
      if (re.test(out)) {
        out = out.replace(re, function (_, prefix, oldVal) {
          var trail = oldVal.match(/[ \t]+$/);
          return prefix + valueStr + (trail ? trail[0] : "");
        });
      } else {
        var closeIdx = out.lastIndexOf("}");
        if (closeIdx !== -1) {
          var eol = out.indexOf("\r\n") !== -1 ? "\r\n" : "\n";
          out = out.slice(0, closeIdx) + "\t\t" + key + " " + valueStr + eol + out.slice(closeIdx);
        }
      }
    }
    replaceOrInsert("$code", String(g.code & 0xFF));
    replaceOrInsert("$tex_id", String(Math.max(0, g.texId | 0)));
    replaceOrInsert("$coord", fmtNum(g.x) + " " + fmtNum(g.y));
    replaceOrInsert("$size", fmtNum(g.w) + " " + fmtNum(g.h));
    replaceOrInsert("$offs", fmtNum(g.offsX) + " " + fmtNum(g.offsY));
    return out;
  }

  function expandRemovalSpan(src, start, end) {
    var s = start;
    var e = end;
    // Include leading horizontal indent on $char's own line
    var lineStart = s;
    while (lineStart > 0 && (src[lineStart - 1] === " " || src[lineStart - 1] === "\t")) lineStart--;
    if (lineStart === 0 || src[lineStart - 1] === "\n" || src[lineStart - 1] === "\r") {
      s = lineStart;
      // Also remove an immediately preceding /*;char:...*/ comment line if present
      var prevEnd = s;
      if (prevEnd >= 2 && src[prevEnd - 2] === "\r" && src[prevEnd - 1] === "\n") prevEnd -= 2;
      else if (prevEnd >= 1 && (src[prevEnd - 1] === "\n" || src[prevEnd - 1] === "\r")) prevEnd -= 1;
      var prevLineStart = prevEnd;
      while (prevLineStart > 0 && src[prevLineStart - 1] !== "\n" && src[prevLineStart - 1] !== "\r") prevLineStart--;
      var prevLine = src.slice(prevLineStart, prevEnd).trim();
      if (/^\/\*;char:.*\*\/$/.test(prevLine)) {
        s = prevLineStart;
      }
    }
    // Consume trailing horizontal whitespace and one newline after }
    while (e < src.length && (src[e] === " " || src[e] === "\t")) e++;
    if (e < src.length && src[e] === "\r") e++;
    if (e < src.length && src[e] === "\n") e++;
    return { start: s, end: e };
  }

  function serializeFontScript(font, originalText, charset) {
    var src = typeof originalText === "string" ? originalText : "";
    var eol = src.indexOf("\r\n") !== -1 ? "\r\n" : "\n";
    var cs = charset === "cp1252" ? "cp1252" : "cp1251";

    // Full fresh generation when no original script is available
    if (!src || !font.charsDataSpan) {
      var lines = [];
      lines.push("$textures");
      lines.push("{");
      for (var ti = 0; ti < font.textures.length; ti++) {
        lines.push('\t$tex "' + font.textures[ti].path + '"');
      }
      lines.push("}");
      lines.push("$chars_data");
      lines.push("{");
      for (var c = 0; c < 256; c++) {
        var gf = font.glyphs[c];
        if (!gf) continue;
        var chLbl = codeToChar(c, cs) || " ";
        lines.push("/*;char:  " + chLbl + "  (" + hexByte(c) + ")*/");
        lines.push(formatCharBlock(gf, "\t", "\t\t", eol));
      }
      lines.push("}");
      return lines.join(eol) + eol;
    }

    // Re-parse original spans so repeated edits always stay aligned with originalText
    var orig = parseFontScript(src);
    var edits = [];

    // 1. Check $textures edits
    var texChanged = orig.textures.length !== font.textures.length;
    if (!texChanged) {
      for (var t = 0; t < font.textures.length; t++) {
        if (orig.textures[t].path !== font.textures[t].path) { texChanged = true; break; }
      }
    }
    if (texChanged && orig.texturesSpan) {
      var tBlock = ["$textures", "{"];
      for (var t2 = 0; t2 < font.textures.length; t2++) {
        tBlock.push('\t$tex "' + font.textures[t2].path + '"');
      }
      tBlock.push("}");
      edits.push({ start: orig.texturesSpan.start, end: orig.texturesSpan.end, text: tBlock.join(eol) });
    }

    // 2. Patch changed $char blocks in place, collect new ones to append, cleanly remove deleted ones
    var newGlyphs = [];
    for (var code = 0; code < 256; code++) {
      var cur = font.glyphs[code];
      var prev = orig.glyphs[code];
      if (cur && prev && prev.span) {
        if (cur.texId !== prev.texId ||
            Math.abs(cur.x - prev.x) > 1e-6 ||
            Math.abs(cur.y - prev.y) > 1e-6 ||
            Math.abs(cur.w - prev.w) > 1e-6 ||
            Math.abs(cur.h - prev.h) > 1e-6 ||
            Math.abs(cur.offsX - prev.offsX) > 1e-6 ||
            Math.abs(cur.offsY - prev.offsY) > 1e-6) {
          var rawBlock = src.slice(prev.span.start, prev.span.end);
          edits.push({
            start: prev.span.start,
            end: prev.span.end,
            text: patchCharBlockInPlace(rawBlock, cur)
          });
        }
      } else if (cur && !prev) {
        newGlyphs.push(cur);
      } else if (!cur && prev && prev.span) {
        var rem = expandRemovalSpan(src, prev.span.start, prev.span.end);
        edits.push({ start: rem.start, end: rem.end, text: "" });
      }
    }

    if (newGlyphs.length && orig.charsDataSpan) {
      var insPos = orig.charsDataSpan.closeBrace;
      var needsLeadingEol = insPos > 0 && src[insPos - 1] !== "\n" && src[insPos - 1] !== "\r";
      var appendParts = [];
      for (var ni = 0; ni < newGlyphs.length; ni++) {
        var ng = newGlyphs[ni];
        var lbl = codeToChar(ng.code, cs) || " ";
        appendParts.push("/*;char:  " + lbl + "  (" + hexByte(ng.code) + ")*/" + eol + formatCharBlock(ng, "\t", "\t\t", eol));
      }
      edits.push({
        start: insPos,
        end: insPos,
        text: (needsLeadingEol ? eol : "") + appendParts.join(eol) + eol
      });
    }

    if (!edits.length) return src;

    // Apply edits from end to start so offsets stay exact
    edits.sort(function (a, b) { return b.start - a.start; });
    var result = src;
    for (var ei = 0; ei < edits.length; ei++) {
      var ed = edits[ei];
      result = result.slice(0, ed.start) + ed.text + result.slice(ed.end);
    }
    return result;
  }

  /* ---------- Auto-Trim Alpha & Grid Helpers ---------- */
  function autoTrimGlyphRgba(rgba, texW, texH, rx, ry, rw, rh, alphaThreshold) {
    if (!rgba || texW <= 0 || texH <= 0) return null;
    var thr = alphaThreshold != null ? alphaThreshold : 8;
    var x0 = Math.max(0, Math.floor(rx));
    var y0 = Math.max(0, Math.floor(ry));
    var x1 = Math.min(texW, Math.ceil(rx + rw));
    var y1 = Math.min(texH, Math.ceil(ry + rh));
    if (x1 <= x0 || y1 <= y0) return null;

    var minX = x1, minY = y1, maxX = -1, maxY = -1;
    for (var y = y0; y < y1; y++) {
      var rowOff = y * texW * 4;
      for (var x = x0; x < x1; x++) {
        var a = rgba[rowOff + x * 4 + 3];
        if (a > thr) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return null;
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  }

  function applyUniformGrid(font, texW, texH, cols, rows, startCode, texId, count) {
    cols = Math.max(1, Math.min(64, cols | 0));
    rows = Math.max(1, Math.min(64, rows | 0));
    startCode = Math.max(0, Math.min(255, startCode | 0));
    texId = Math.max(0, texId | 0);
    var cellW = texW / cols;
    var cellH = texH / rows;
    var total = Math.min(256 - startCode, count != null ? (count | 0) : (cols * rows));
    var updated = 0;

    for (var i = 0; i < total; i++) {
      var code = startCode + i;
      var col = i % cols;
      var row = Math.floor(i / cols);
      if (row >= rows) break;
      var g = font.glyphs[code] || createEmptyGlyph(code);
      g.code = code;
      g.texId = texId;
      g.x = Math.round(col * cellW * 100) / 100;
      g.y = Math.round(row * cellH * 100) / 100;
      g.w = Math.round(cellW * 100) / 100;
      g.h = Math.round(cellH * 100) / 100;
      g.offsX = 0;
      g.offsY = 0;
      font.glyphs[code] = g;
      updated++;
    }
    recomputeStats(font);
    return updated;
  }

  return {
    CP1251_HIGH: CP1251_HIGH,
    codeToChar: codeToChar,
    codeLabel: codeLabel,
    unicodeToCode: unicodeToCode,
    stringToBytes: stringToBytes,
    cp1251ToChar: cp1251ToChar,
    cp1251Label: cp1251Label,
    unicodeToCp1251: unicodeToCp1251,
    stringToCp1251Bytes: stringToCp1251Bytes,
    fmtNum: fmtNum,
    hexByte: hexByte,
    isPlaceholderGlyph: isPlaceholderGlyph,
    parseCharSpec: parseCharSpec,
    defaultNewGlyphSize: defaultNewGlyphSize,
    createEmptyGlyph: createEmptyGlyph,
    cloneGlyph: cloneGlyph,
    parseFontScript: parseFontScript,
    recomputeStats: recomputeStats,
    suggestPreviewText: suggestPreviewText,
    layoutText: layoutText,
    serializeFontScript: serializeFontScript,
    autoTrimGlyphRgba: autoTrimGlyphRgba,
    applyUniformGrid: applyUniformGrid
  };
});
