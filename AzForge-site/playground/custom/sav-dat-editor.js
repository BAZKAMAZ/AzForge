/* ==========================================================================
   Structured viewer & editor for Azangara .sav and .dat binary files:
     - scores.dat       (AST\0, v2, 12 B header + N * 0x8C entries)
     - packs.sav        (PSF\0, v1, 16 B header + N * 0x100 castle IDs)
     - saves/save*.sav  (ASF,   v1, 0x770 header + opaque body + optional AMODSAVE trailer)
   ========================================================================== */
(function (root, factory) {
  var codec = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = codec;
  }
  if (root) {
    root.AzSavDatCodec = codec;
    if (root.AzCustomEditors && typeof document !== "undefined") {
      codec._registerEditor(root);
    }
  }
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this), function () {
  "use strict";

  var SCORE_HEADER_SIZE = 12;
  var SCORE_ENTRY_SIZE = 0x8C; // 140
  var SCORE_TEXT_SIZE = 0x40;  // 64

  var PACKS_HEADER_SIZE = 16;
  var PACKS_ENTRY_SIZE = 0x100; // 256

  var SAVE_HEADER_SIZE = 0x770; // 1904
  var SAVE_CAPTION_OFF = 0x03;
  var SAVE_CAPTION_SIZE = 65;
  var SAVE_VERSION_OFF = 0x44;
  var SAVE_LEVEL_OFF = 0x48;
  var SAVE_LEVEL_SIZE = 0x100;
  var SAVE_CURSOR_SIZE = 8;

  var MOD_MAGIC = [0x41, 0x4D, 0x4F, 0x44, 0x53, 0x41, 0x56, 0x45]; // "AMODSAVE"
  var MOD_ID_SIZE = 64;
  var LEVEL_CHANGES_ID = "azforge.levelchanges";

  var STANDARD_PACK_LEVELS = [
    "ID_LEVEL_TUTORIAL",
    "ID_LEVEL_TRAINING",
    "ID_CTRLY_GREEN",
    "ID_CTRLY_ORANGE",
    "ID_CTRLY_BLUE",
    "ID_CTRLY_WHITE",
    "ID_CTRLY_YELLOW",
    "ID_CTRLY_MAGENTA"
  ];

  var SUGGESTED_PACK_LEVELS = STANDARD_PACK_LEVELS.concat(["ID_CASTLE_HIDDEN"]);

  var STANDARD_SCORE_LEVELS = [
    "levels/level_t.txt",
    "levels/level_0.txt",
    "levels/level_1.txt",
    "levels/level_orange.txt",
    "levels/level_2_1.txt",
    "levels/level_3_1.txt",
    "levels/level_3_2.txt",
    "levels/new_level_006.txt"
  ];

  var HEX_PAGE_SIZE = 2048;
  var MAX_UNDO_STEPS = 80;

  /* ---------- Lossless CP1251 / Fixed-String Helpers ---------- */
  var cp1251Dec = null;
  var cp1251Rev = null;
  var utf8Dec = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;
  var utf8Enc = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;

  function getCp1251Decoder() {
    if (cp1251Dec !== null) return cp1251Dec;
    try {
      cp1251Dec = typeof TextDecoder !== "undefined" ? new TextDecoder("windows-1251") : false;
    } catch (_) {
      cp1251Dec = false;
    }
    return cp1251Dec;
  }

  function getCp1251Rev() {
    if (cp1251Rev) return cp1251Rev;
    cp1251Rev = {};
    var dec = getCp1251Decoder();
    if (dec) {
      var probe = new Uint8Array(128);
      for (var i = 0; i < 128; i++) probe[i] = 128 + i;
      var s = dec.decode(probe);
      for (var j = 0; j < s.length; j++) {
        var cp = s.charCodeAt(j);
        if (cp !== 0xFFFD && cp1251Rev[cp] === undefined) cp1251Rev[cp] = 128 + j;
      }
    } else {
      for (var k = 0; k < 64; k++) cp1251Rev[0x0410 + k] = 0xC0 + k;
      cp1251Rev[0x0401] = 0xA8;
      cp1251Rev[0x0451] = 0xB8;
    }
    return cp1251Rev;
  }

  function decodeCp1251(u8) {
    if (!u8 || u8.length === 0) return "";
    var dec = getCp1251Decoder();
    if (dec) return dec.decode(u8);
    var out = "";
    for (var i = 0; i < u8.length; i++) {
      var b = u8[i];
      if (b < 0x80) out += String.fromCharCode(b);
      else if (b >= 0xC0) out += String.fromCharCode(0x0410 + (b - 0xC0));
      else if (b === 0xA8) out += "\u0401";
      else if (b === 0xB8) out += "\u0451";
      else out += String.fromCharCode(b);
    }
    return out;
  }

  function encodeCp1251(str, maxBytes) {
    str = String(str == null ? "" : str);
    var rev = getCp1251Rev();
    var lim = maxBytes != null ? Math.min(str.length, maxBytes) : str.length;
    var out = new Uint8Array(lim);
    for (var i = 0; i < lim; i++) {
      var cp = str.charCodeAt(i);
      if (cp < 0x80) out[i] = cp;
      else if (rev[cp] !== undefined) out[i] = rev[cp];
      else out[i] = 0x3F;
    }
    return out;
  }

  function readFixedString(u8, off, size) {
    var end = off;
    var max = Math.min(u8.length, off + size);
    while (end < max && u8[end] !== 0) end++;
    return decodeCp1251(u8.subarray(off, end));
  }

  function writeFixedString(dst, off, size, str) {
    dst.fill(0, off, off + size);
    var encoded = encodeCp1251(str, Math.max(0, size - 1));
    dst.set(encoded, off);
  }

  function toU8(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    return new Uint8Array(0);
  }

  function cloneSlice(u8, start, end) {
    var s = u8.subarray(start, end);
    var copy = new Uint8Array(s.length);
    copy.set(s);
    return copy;
  }

  function bytesEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function matchBytes(u8, off, seq) {
    if (off < 0 || off + seq.length > u8.length) return false;
    for (var i = 0; i < seq.length; i++) {
      if (u8[off + i] !== seq[i]) return false;
    }
    return true;
  }

  function formatDuration(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "";
    var total = Math.round(sec * 10) / 10;
    var hrs = Math.floor(total / 3600);
    var mins = Math.floor((total % 3600) / 60);
    var rem = total - hrs * 3600 - mins * 60;
    var remStr = (rem < 10 ? "0" : "") + (Math.abs(rem - Math.round(rem)) < 0.05 ? String(Math.round(rem)) : rem.toFixed(1));
    if (hrs > 0) return hrs + ":" + String(mins).padStart(2, "0") + ":" + remStr;
    return mins + ":" + remStr;
  }

  /* ---------- Format Detection ---------- */
  function detectFormat(input) {
    var u8 = toU8(input);
    if (u8.length === 0) return "empty";
    if (u8.length >= SCORE_HEADER_SIZE &&
        u8[4] === 0x41 && u8[5] === 0x53 && u8[6] === 0x54 && u8[7] === 0x00) {
      var dvS = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      var cntS = dvS.getUint32(8, true);
      if (cntS <= 0x100000 && SCORE_HEADER_SIZE + cntS * SCORE_ENTRY_SIZE <= u8.length) {
        return "scores";
      }
    }
    if (u8.length >= PACKS_HEADER_SIZE &&
        u8[0] === 0x50 && u8[1] === 0x53 && u8[2] === 0x46 && u8[3] === 0x00) {
      var dvP = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      var cntP = dvP.getUint32(12, true);
      if (cntP <= 0x10000 && PACKS_HEADER_SIZE + cntP * PACKS_ENTRY_SIZE <= u8.length) {
        return "packs";
      }
    }
    if (u8.length >= SAVE_HEADER_SIZE &&
        u8[0] === 0x41 && u8[1] === 0x53 && u8[2] === 0x46) {
      return "save";
    }
    return "unknown";
  }

  /* ---------- 1. scores.dat (AST\0) ---------- */
  function parseScores(input) {
    var u8 = toU8(input);
    if (detectFormat(u8) !== "scores") {
      throw new Error("Invalid scores.dat (expected AST\\0 header)");
    }
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var version = dv.getUint32(0, true);
    var count = dv.getUint32(8, true);
    var entries = [];
    for (var i = 0; i < count; i++) {
      var off = SCORE_HEADER_SIZE + i * SCORE_ENTRY_SIZE;
      entries.push({
        name: readFixedString(u8, off, SCORE_TEXT_SIZE),
        level: readFixedString(u8, off + SCORE_TEXT_SIZE, SCORE_TEXT_SIZE),
        time: dv.getFloat32(off + 0x80, true),
        score: dv.getInt32(off + 0x84, true),
        filled: u8[off + 0x88] !== 0,
        _rawName: cloneSlice(u8, off, off + SCORE_TEXT_SIZE),
        _rawLevel: cloneSlice(u8, off + SCORE_TEXT_SIZE, off + 2 * SCORE_TEXT_SIZE),
        _rawTail: cloneSlice(u8, off + 0x80, off + SCORE_ENTRY_SIZE),
        _nameDirty: false,
        _levelDirty: false,
        _timeDirty: false,
        _scoreDirty: false,
        _filledDirty: false
      });
    }
    var endOff = SCORE_HEADER_SIZE + count * SCORE_ENTRY_SIZE;
    return {
      format: "scores",
      version: version,
      entries: entries,
      trailing: endOff < u8.length ? cloneSlice(u8, endOff, u8.length) : new Uint8Array(0)
    };
  }

  function serializeScores(doc) {
    var entries = doc.entries || [];
    var trailing = doc.trailing && doc.trailing.length ? doc.trailing : new Uint8Array(0);
    var out = new Uint8Array(SCORE_HEADER_SIZE + entries.length * SCORE_ENTRY_SIZE + trailing.length);
    var dv = new DataView(out.buffer);
    dv.setUint32(0, doc.version != null ? (doc.version >>> 0) : 2, true);
    out[4] = 0x41; out[5] = 0x53; out[6] = 0x54; out[7] = 0x00; // "AST\0"
    dv.setUint32(8, entries.length >>> 0, true);

    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      var off = SCORE_HEADER_SIZE + i * SCORE_ENTRY_SIZE;
      if (e._rawName && e._rawName.length === SCORE_TEXT_SIZE && !e._nameDirty) {
        out.set(e._rawName, off);
      } else {
        writeFixedString(out, off, SCORE_TEXT_SIZE, e.name || "");
      }
      if (e._rawLevel && e._rawLevel.length === SCORE_TEXT_SIZE && !e._levelDirty) {
        out.set(e._rawLevel, off + SCORE_TEXT_SIZE);
      } else {
        writeFixedString(out, off + SCORE_TEXT_SIZE, SCORE_TEXT_SIZE, e.level || "");
      }
      if (e._rawTail && e._rawTail.length === 12) {
        out.set(e._rawTail, off + 0x80);
      }
      if (!e._rawTail || e._timeDirty) {
        var t = Number(e.time);
        dv.setFloat32(off + 0x80, Number.isFinite(t) ? t : 0, true);
      }
      if (!e._rawTail || e._scoreDirty) {
        var sc = Number(e.score);
        dv.setInt32(off + 0x84, Number.isFinite(sc) ? (sc | 0) : 0, true);
      }
      if (!e._rawTail || e._filledDirty) {
        out[off + 0x88] = e.filled ? 1 : 0;
      }
    }
    if (trailing.length) {
      out.set(trailing, SCORE_HEADER_SIZE + entries.length * SCORE_ENTRY_SIZE);
    }
    return out;
  }

  function createEmptyScores() {
    return {
      format: "scores",
      version: 2,
      entries: [],
      trailing: new Uint8Array(0)
    };
  }

  /* ---------- 2. packs.sav (PSF\0) ---------- */
  function parsePacks(input) {
    var u8 = toU8(input);
    if (detectFormat(u8) !== "packs") {
      throw new Error("Invalid packs.sav (expected PSF\\0 header)");
    }
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var version = dv.getUint32(4, true);
    var currentPack = dv.getUint32(8, true);
    var count = dv.getUint32(12, true);
    var levels = [];
    for (var i = 0; i < count; i++) {
      var off = PACKS_HEADER_SIZE + i * PACKS_ENTRY_SIZE;
      levels.push({
        id: readFixedString(u8, off, PACKS_ENTRY_SIZE),
        _raw: cloneSlice(u8, off, off + PACKS_ENTRY_SIZE),
        _dirty: false
      });
    }
    var endOff = PACKS_HEADER_SIZE + count * PACKS_ENTRY_SIZE;
    return {
      format: "packs",
      version: version,
      currentPack: currentPack,
      levels: levels,
      trailing: endOff < u8.length ? cloneSlice(u8, endOff, u8.length) : new Uint8Array(0)
    };
  }

  function serializePacks(doc) {
    var levels = doc.levels || [];
    var trailing = doc.trailing && doc.trailing.length ? doc.trailing : new Uint8Array(0);
    var out = new Uint8Array(PACKS_HEADER_SIZE + levels.length * PACKS_ENTRY_SIZE + trailing.length);
    var dv = new DataView(out.buffer);
    out[0] = 0x50; out[1] = 0x53; out[2] = 0x46; out[3] = 0x00; // "PSF\0"
    dv.setUint32(4, doc.version != null ? (doc.version >>> 0) : 1, true);
    dv.setUint32(8, Math.max(0, Number(doc.currentPack) || 0) >>> 0, true);
    dv.setUint32(12, levels.length >>> 0, true);

    for (var i = 0; i < levels.length; i++) {
      var item = levels[i];
      var off = PACKS_HEADER_SIZE + i * PACKS_ENTRY_SIZE;
      if (item._raw && item._raw.length === PACKS_ENTRY_SIZE && !item._dirty) {
        out.set(item._raw, off);
      } else {
        writeFixedString(out, off, PACKS_ENTRY_SIZE, item.id || "");
      }
    }
    if (trailing.length) {
      out.set(trailing, PACKS_HEADER_SIZE + levels.length * PACKS_ENTRY_SIZE);
    }
    return out;
  }

  function createEmptyPacks() {
    return {
      format: "packs",
      version: 1,
      currentPack: 0,
      levels: STANDARD_PACK_LEVELS.map(function (id) {
        return { id: id, _raw: null, _dirty: true };
      }),
      trailing: new Uint8Array(0)
    };
  }

  /* ---------- 3. saves/saveNNN.sav (ASF + AMODSAVE trailer) ---------- */
  function unpackLevelChanges(bytes) {
    var text = utf8Dec ? utf8Dec.decode(bytes) : decodeCp1251(bytes);
    var rows = [];
    var lines = text.split("\n");
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!line) continue;
      if (line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
      var p1 = line.indexOf("\t");
      if (p1 < 0) continue;
      var p2 = line.indexOf("\t", p1 + 1);
      if (p2 < 0) continue;
      var p3 = line.indexOf("\t", p2 + 1);
      if (p3 < 0) continue;
      var val = parseInt(line.slice(p3 + 1), 10);
      rows.push({
        owner: line.slice(0, p1),
        level: line.slice(p1 + 1, p2),
        name: line.slice(p2 + 1, p3),
        value: Number.isFinite(val) ? (val | 0) : 0
      });
    }
    return rows;
  }

  function packLevelChanges(rows) {
    var out = "";
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var owner = String(r.owner || "").replace(/[\t\r\n]/g, " ");
      var level = String(r.level || "").replace(/[\t\r\n]/g, " ");
      var name = String(r.name || "").replace(/[\t\r\n]/g, " ");
      var val = (Number(r.value) || 0) | 0;
      out += owner + "\t" + level + "\t" + name + "\t" + val + "\n";
    }
    return utf8Enc ? utf8Enc.encode(out) : encodeCp1251(out);
  }

  function findModTrailer(u8) {
    if (u8.length < SAVE_HEADER_SIZE + MOD_MAGIC.length + 4) return null;
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    for (var back = u8.length; back >= SAVE_HEADER_SIZE + MOD_MAGIC.length + 4; back--) {
      var start = back - MOD_MAGIC.length - 4;
      if (!matchBytes(u8, start, MOD_MAGIC)) continue;
      var count = dv.getUint32(start + MOD_MAGIC.length, true);
      if (count > 4096) continue;
      var walk = start + MOD_MAGIC.length + 4;
      var sections = [];
      var ok = true;
      for (var i = 0; i < count; i++) {
        if (walk + MOD_ID_SIZE + 4 > u8.length) { ok = false; break; }
        var id = readFixedString(u8, walk, MOD_ID_SIZE);
        var sz = dv.getUint32(walk + MOD_ID_SIZE, true);
        var bodyOff = walk + MOD_ID_SIZE + 4;
        if (bodyOff + sz > u8.length) { ok = false; break; }
        sections.push({
          id: id,
          data: cloneSlice(u8, bodyOff, bodyOff + sz),
          _rawId: cloneSlice(u8, walk, walk + MOD_ID_SIZE),
          _idDirty: false
        });
        walk = bodyOff + sz;
      }
      if (ok && walk === u8.length) {
        return {
          offset: start,
          sections: sections
        };
      }
    }
    return null;
  }

  function extractAsciiStrings(u8, baseOff, minLen, maxCount) {
    var res = [];
    var cur = "";
    var start = 0;
    minLen = minLen || 4;
    maxCount = maxCount || 24;
    for (var i = 0; i <= u8.length; i++) {
      var b = i < u8.length ? u8[i] : 0;
      if (b >= 32 && b <= 126) {
        if (!cur.length) start = i;
        cur += String.fromCharCode(b);
      } else {
        if (cur.length >= minLen) {
          res.push({ offset: baseOff + start, text: cur.slice(0, 64) });
          if (res.length >= maxCount) break;
        }
        cur = "";
      }
    }
    return res;
  }

  function parseSaveSlot(input) {
    var u8 = toU8(input);
    if (detectFormat(u8) !== "save") {
      throw new Error("Invalid save slot (expected ASF header >= 0x770 bytes)");
    }
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var headerRaw = cloneSlice(u8, 0, SAVE_HEADER_SIZE);
    var trailer = findModTrailer(u8);
    var bodyEnd = trailer ? trailer.offset : u8.length;
    var bodyRaw = cloneSlice(u8, SAVE_HEADER_SIZE, bodyEnd);

    var hasBodyLevel = bodyRaw.length >= SAVE_LEVEL_SIZE;
    var hasCursor = bodyRaw.length >= SAVE_LEVEL_SIZE + SAVE_CURSOR_SIZE;
    var bodyDv = hasCursor ? new DataView(bodyRaw.buffer, bodyRaw.byteOffset, bodyRaw.byteLength) : null;

    var levelChanges = [];
    var hasLevelChangesSection = false;
    var modSections = [];
    var trailerRaw = trailer ? cloneSlice(u8, trailer.offset, u8.length) : null;

    if (trailer) {
      for (var i = 0; i < trailer.sections.length; i++) {
        var sec = trailer.sections[i];
        if (sec.id === LEVEL_CHANGES_ID && !hasLevelChangesSection) {
          hasLevelChangesSection = true;
          levelChanges = unpackLevelChanges(sec.data);
        } else {
          modSections.push(sec);
        }
      }
    }

    return {
      format: "save",
      caption: readFixedString(headerRaw, SAVE_CAPTION_OFF, SAVE_CAPTION_SIZE),
      version: dv.getUint32(SAVE_VERSION_OFF, true),
      headerLevel: readFixedString(headerRaw, SAVE_LEVEL_OFF, SAVE_LEVEL_SIZE),
      headerRaw: headerRaw,
      _captionDirty: false,
      _versionDirty: false,
      _headerLevelDirty: false,
      bodyRaw: bodyRaw,
      hasBodyLevel: hasBodyLevel,
      bodyLevel: hasBodyLevel ? readFixedString(bodyRaw, 0, SAVE_LEVEL_SIZE) : "",
      _bodyLevelDirty: false,
      hasCursor: hasCursor,
      cursorX: hasCursor ? bodyDv.getInt32(SAVE_LEVEL_SIZE, true) : 0,
      cursorY: hasCursor ? bodyDv.getInt32(SAVE_LEVEL_SIZE + 4, true) : 0,
      _cursorDirty: false,
      hasModTrailer: !!trailer,
      trailerOffset: trailer ? trailer.offset : bodyEnd,
      _trailerRaw: trailerRaw,
      _trailerDirty: false,
      hasLevelChangesSection: hasLevelChangesSection,
      levelChanges: levelChanges,
      modSections: modSections,
      headerStrings: extractAsciiStrings(headerRaw.subarray(SAVE_LEVEL_OFF + SAVE_LEVEL_SIZE), SAVE_LEVEL_OFF + SAVE_LEVEL_SIZE, 4, 20)
    };
  }

  function serializeSaveSlot(doc) {
    var hdr = cloneSlice(doc.headerRaw, 0, SAVE_HEADER_SIZE);
    var hdv = new DataView(hdr.buffer);
    if (doc._captionDirty) {
      writeFixedString(hdr, SAVE_CAPTION_OFF, SAVE_CAPTION_SIZE, doc.caption || "");
    }
    if (doc._versionDirty) {
      hdv.setUint32(SAVE_VERSION_OFF, doc.version != null ? (doc.version >>> 0) : 1, true);
    }
    if (doc._headerLevelDirty) {
      writeFixedString(hdr, SAVE_LEVEL_OFF, SAVE_LEVEL_SIZE, doc.headerLevel || "");
    }

    var body = cloneSlice(doc.bodyRaw, 0, doc.bodyRaw.length);
    if (doc._bodyLevelDirty && body.length >= SAVE_LEVEL_SIZE) {
      writeFixedString(body, 0, SAVE_LEVEL_SIZE, doc.bodyLevel || "");
    }
    if (doc._cursorDirty && body.length >= SAVE_LEVEL_SIZE + SAVE_CURSOR_SIZE) {
      var bdv = new DataView(body.buffer);
      bdv.setInt32(SAVE_LEVEL_SIZE, (Number(doc.cursorX) || 0) | 0, true);
      bdv.setInt32(SAVE_LEVEL_SIZE + 4, (Number(doc.cursorY) || 0) | 0, true);
    }

    var trailerBytes;
    if (!doc._trailerDirty) {
      trailerBytes = doc._trailerRaw ? doc._trailerRaw : new Uint8Array(0);
    } else {
      var list = [];
      var mods = doc.modSections || [];
      for (var i = 0; i < mods.length; i++) {
        var m = mods[i];
        list.push({
          id: m.id || "mod",
          data: toU8(m.data),
          _rawId: m._rawId,
          _idDirty: m._idDirty
        });
      }
      if (doc.levelChanges && doc.levelChanges.length > 0) {
        list.push({
          id: LEVEL_CHANGES_ID,
          data: packLevelChanges(doc.levelChanges),
          _rawId: null,
          _idDirty: true
        });
      }
      if (list.length === 0) {
        trailerBytes = new Uint8Array(0);
      } else {
        var total = MOD_MAGIC.length + 4;
        for (var j = 0; j < list.length; j++) {
          total += MOD_ID_SIZE + 4 + list[j].data.length;
        }
        trailerBytes = new Uint8Array(total);
        var tdv = new DataView(trailerBytes.buffer);
        for (var k = 0; k < MOD_MAGIC.length; k++) trailerBytes[k] = MOD_MAGIC[k];
        tdv.setUint32(MOD_MAGIC.length, list.length >>> 0, true);
        var at = MOD_MAGIC.length + 4;
        for (var s = 0; s < list.length; s++) {
          var sec = list[s];
          if (sec._rawId && sec._rawId.length === MOD_ID_SIZE && !sec._idDirty) {
            trailerBytes.set(sec._rawId, at);
          } else {
            writeFixedString(trailerBytes, at, MOD_ID_SIZE, sec.id);
          }
          tdv.setUint32(at + MOD_ID_SIZE, sec.data.length >>> 0, true);
          trailerBytes.set(sec.data, at + MOD_ID_SIZE + 4);
          at += MOD_ID_SIZE + 4 + sec.data.length;
        }
      }
    }

    var out = new Uint8Array(hdr.length + body.length + trailerBytes.length);
    out.set(hdr, 0);
    out.set(body, hdr.length);
    if (trailerBytes.length) out.set(trailerBytes, hdr.length + body.length);
    return out;
  }

  function parseAny(input) {
    var u8 = toU8(input);
    var fmt = detectFormat(u8);
    if (fmt === "scores") return parseScores(u8);
    if (fmt === "packs") return parsePacks(u8);
    if (fmt === "save") return parseSaveSlot(u8);
    return { format: fmt, raw: cloneSlice(u8, 0, u8.length) };
  }

  function serializeAny(doc) {
    if (!doc) return new Uint8Array(0);
    if (doc.format === "scores") return serializeScores(doc);
    if (doc.format === "packs") return serializePacks(doc);
    if (doc.format === "save") return serializeSaveSlot(doc);
    return doc.raw ? cloneSlice(doc.raw, 0, doc.raw.length) : new Uint8Array(0);
  }

  /* ---------- UI Renderer ---------- */
  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatHexPage(u8, offset, limit) {
    var start = Math.max(0, Math.min(u8.length, offset & ~0xF));
    var end = Math.min(u8.length, start + limit);
    if (u8.length === 0) return '<div class="gfs-hex-empty">0 B</div>';
    var padW = Math.max(4, (u8.length - 1).toString(16).length);
    var lines = [];
    for (var off = start; off < end; off += 16) {
      var addr = off.toString(16).toUpperCase().padStart(padW, "0");
      var hex = "";
      var ascii = "";
      for (var i = 0; i < 16; i++) {
        if (i === 8) hex += " ";
        if (off + i < end) {
          var v = u8[off + i];
          hex += v.toString(16).toUpperCase().padStart(2, "0") + " ";
          ascii += (v >= 32 && v <= 126) ? escHtml(String.fromCharCode(v)) : ".";
        } else {
          hex += "   ";
          ascii += " ";
        }
      }
      lines.push(
        '<div class="gfs-hex-row">' +
          '<span class="gfs-hex-off">' + addr + "</span>" +
          '<span class="gfs-hex-bytes">' + hex + "</span>" +
          '<span class="gfs-hex-asc">' + ascii + "</span>" +
        "</div>"
      );
    }
    return lines.join("");
  }

  function formatBytesFallback(n) {
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(2) + " MB";
  }

  function isRu(win) {
    if (win.AF && typeof win.AF.getLang === "function") {
      return win.AF.getLang() === "ru";
    }
    if (win.AzI18n && typeof win.AzI18n.getLang === "function") {
      return win.AzI18n.getLang() === "ru";
    }
    return (document.documentElement.lang || "").toLowerCase().indexOf("ru") === 0;
  }

  function registerEditor(win) {
    function T(ru, en) { return isRu(win) ? ru : en; }

    win.AzCustomEditors.register({
      id: "sav-dat-editor",
      priority: 20,
      fullWidth: true,
      labelRu: "Сохранение / Данные",
      labelEn: "Save / Data",
      match: function (ctx) {
        if (!ctx) return false;
        var ext = (ctx.ext || "").toLowerCase();
        if (ext === ".sav" || ext === ".dat") return true;
        var fmt = detectFormat(ctx.bytes);
        return fmt === "scores" || fmt === "packs" || fmt === "save";
      },
      render: function (box, ctx) {
        var fmtBytes = ctx.formatBytes || formatBytesFallback;
        var initialBytes = cloneSlice(toU8(ctx.bytes), 0, toU8(ctx.bytes).length);
        var savedBytes = initialBytes;
        var doc = parseAny(initialBytes);
        var undoStack = [];
        var redoStack = [];
        var lastCoalesceKey = "";
        var lastCoalesceAt = 0;

        var ui = {
          tab: (doc.format === "unknown") ? "hex" : "editor",
          dirty: false,
          saving: false,
          scoreCastle: "__all__",
          customCastles: [],
          scoreQuery: "",
          scoreFilledOnly: false,
          activeScoreIdx: -1,
          packQuery: "",
          packNewId: "",
          packShowAll: false,
          packCreateOpen: false,
          packNewFile: "",
          packNewNumId: 2,
          packNewName: "",
          packNewMenu: "",
          packNewPreview: "textures/menu/newgame.jpg",
          packNewCreateMenu: true,
          activePackIdx: -1,
          syncSaveLevel: true,
          hexOffset: 0,
          expandedModIdx: -1
        };

        var root = document.createElement("div");
        root.className = "azce-root";
        box.innerHTML = "";
        box.appendChild(root);

        /* ----- Floating Combobox Popover (shared by scores LEVEL/filter & packs ID) ----- */
        var popEl = null;
        var popState = null; // { anchor, items, activeIdx, onSelect }

        function closeComboPop() {
          if (popEl && popEl.parentNode) popEl.parentNode.removeChild(popEl);
          popEl = null;
          popState = null;
        }

        function positionComboPop(anchor) {
          if (!popEl || !anchor) return;
          var r = anchor.getBoundingClientRect();
          var vw = window.innerWidth || 1024;
          var vh = window.innerHeight || 768;
          var minW = Math.max(190, Math.round(r.width));
          var maxW = Math.min(360, vw - 16);
          popEl.style.minWidth = minW + "px";
          popEl.style.maxWidth = maxW + "px";
          var popH = Math.min(260, popEl.scrollHeight || 220);
          var spaceBelow = vh - r.bottom - 10;
          var spaceAbove = r.top - 10;
          var top = (spaceBelow >= Math.min(popH, 160) || spaceBelow >= spaceAbove)
            ? (r.bottom + 3)
            : Math.max(8, r.top - popH - 3);
          var left = Math.min(Math.max(8, r.left), Math.max(8, vw - Math.min(maxW, Math.max(minW, popEl.offsetWidth || minW)) - 8));
          popEl.style.left = Math.round(left) + "px";
          popEl.style.top = Math.round(top) + "px";
          popEl.style.maxHeight = Math.max(110, Math.min(260, (top > r.top ? spaceBelow : spaceAbove) - 4)) + "px";
        }

        function openComboPop(anchor, items, currentValue, onSelect) {
          closeComboPop();
          if (!items || !items.length || !anchor) return;
          popEl = document.createElement("div");
          popEl.className = "azce-combo-pop";
          var activeIdx = -1;
          var curLow = String(currentValue == null ? "" : currentValue).toLowerCase();
          for (var i = 0; i < items.length; i++) {
            var it = items[i];
            var isCur = String(it.value).toLowerCase() === curLow;
            if (isCur && activeIdx === -1) activeIdx = i;
            var btn = document.createElement("button");
            btn.type = "button";
            btn.className = "azce-combo-opt" + (isCur ? " is-selected" : "") + (it.isAction ? " is-action" : "");
            btn.setAttribute("data-pop-idx", String(i));
            var swatch = it.color ? ('<span class="azce-combo-dot" style="background:' + escHtml(it.color) + '"></span>') : "";
            var sub = it.meta ? ('<span class="azce-combo-meta">' + escHtml(it.meta) + "</span>") : "";
            var chk = isCur ? '<span class="azce-combo-chk">✓</span>' : "";
            btn.innerHTML =
              swatch +
              '<span class="azce-combo-main">' + escHtml(it.display != null ? it.display : it.value) + "</span>" +
              sub + chk;
            (function (item) {
              btn.addEventListener("mousedown", function (ev) {
                ev.preventDefault(); // prevent input blur before selection
                closeComboPop();
                onSelect(item);
              });
            })(it);
            popEl.appendChild(btn);
          }
          document.body.appendChild(popEl);
          popState = { anchor: anchor, items: items, activeIdx: activeIdx, onSelect: onSelect };
          positionComboPop(anchor);
          if (activeIdx >= 0) {
            var selNode = popEl.querySelector('[data-pop-idx="' + activeIdx + '"]');
            if (selNode && selNode.scrollIntoView) {
              try { selNode.scrollIntoView({ block: "nearest" }); } catch (_) {}
            }
          }
        }

        function handleComboNavKey(ev) {
          if (!popEl || !popState || !popState.items.length) return false;
          if (ev.key === "Escape") {
            ev.preventDefault();
            closeComboPop();
            return true;
          }
          if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
            ev.preventDefault();
            var dir = ev.key === "ArrowDown" ? 1 : -1;
            var n = popState.items.length;
            var next = popState.activeIdx < 0 ? (dir > 0 ? 0 : n - 1) : ((popState.activeIdx + dir + n) % n);
            popState.activeIdx = next;
            var opts = popEl.querySelectorAll(".azce-combo-opt");
            for (var i = 0; i < opts.length; i++) {
              opts[i].classList.toggle("is-hi", i === next);
            }
            if (opts[next] && opts[next].scrollIntoView) {
              try { opts[next].scrollIntoView({ block: "nearest" }); } catch (_) {}
            }
            return true;
          }
          if (ev.key === "Enter" && popState.activeIdx >= 0 && popState.items[popState.activeIdx]) {
            ev.preventDefault();
            var chosen = popState.items[popState.activeIdx];
            var cb = popState.onSelect;
            closeComboPop();
            cb(chosen);
            return true;
          }
          return false;
        }

        function onDocPointerDown(ev) {
          if (!popEl) return;
          if (popEl.contains(ev.target)) return;
          if (popState && popState.anchor && popState.anchor.contains(ev.target)) return;
          closeComboPop();
        }
        document.addEventListener("mousedown", onDocPointerDown, true);

        function currentBytes() {
          return serializeAny(doc);
        }

        function getScrollContainer() {
          return root.querySelector("#azceScoreTableWrap") ||
                 root.querySelector("#azcePackTableWrap") ||
                 root.querySelector("#azceBody");
        }

        function syncUndoButtons() {
          var bU = root.querySelector("#azceBtnUndo");
          if (bU) bU.disabled = !undoStack.length;
          var bR = root.querySelector("#azceBtnRedo");
          if (bR) bR.disabled = !redoStack.length;
        }

        function pushUndo(coalesceKey) {
          var now = Date.now();
          if (coalesceKey && coalesceKey === lastCoalesceKey && (now - lastCoalesceAt) < 650) {
            lastCoalesceAt = now;
            return;
          }
          undoStack.push({
            bytes: currentBytes(),
            scoreCastle: ui.scoreCastle,
            packShowAll: ui.packShowAll
          });
          if (undoStack.length > MAX_UNDO_STEPS) undoStack.shift();
          redoStack.length = 0;
          lastCoalesceKey = coalesceKey || "";
          lastCoalesceAt = now;
          syncUndoButtons();
        }

        function flushUndoCoalesce() {
          lastCoalesceKey = "";
        }

        function applySnapshot(snap) {
          closeComboPop();
          var prevSc = getScrollContainer();
          var oldScrollTop = prevSc ? prevSc.scrollTop : 0;
          doc = parseAny(snap.bytes);
          ui.dirty = !bytesEqual(snap.bytes, savedBytes);
          if (typeof ctx.onDirtyChange === "function") ctx.onDirtyChange(ui.dirty);
          lastCoalesceKey = "";
          renderAll();
          var nextSc = getScrollContainer();
          if (nextSc) nextSc.scrollTop = oldScrollTop;
        }

        function doUndo() {
          if (!undoStack.length) return;
          redoStack.push({
            bytes: currentBytes(),
            scoreCastle: ui.scoreCastle,
            packShowAll: ui.packShowAll
          });
          applySnapshot(undoStack.pop());
        }

        function doRedo() {
          if (!redoStack.length) return;
          undoStack.push({
            bytes: currentBytes(),
            scoreCastle: ui.scoreCastle,
            packShowAll: ui.packShowAll
          });
          applySnapshot(redoStack.pop());
        }

        function setDirty(flag) {
          ui.dirty = !!flag;
          if (typeof ctx.onDirtyChange === "function") ctx.onDirtyChange(ui.dirty);
          var btn = root.querySelector("#azceBtnSave");
          if (btn) {
            btn.classList.toggle("is-dirty", ui.dirty);
            btn.classList.toggle("is-primary", !ui.dirty);
            btn.disabled = ui.saving || !ui.dirty;
            btn.textContent = ui.dirty
              ? T("Сохранить *", "Save *")
              : T("Сохранить", "Save");
          }
          var szEl = root.querySelector("#azceSizeLabel");
          if (szEl) {
            var b = currentBytes();
            szEl.textContent = fmtBytes(b.length) + " (" + b.length + " " + T("Б", "B") + ")";
          }
          syncUndoButtons();
        }

        function doSave() {
          if (ui.saving || !ctx.onSaveBytes) return Promise.resolve(false);
          ui.saving = true;
          setDirty(ui.dirty);
          var outBytes = currentBytes();
          return Promise.resolve(ctx.onSaveBytes(outBytes)).then(function () {
            ui.saving = false;
            doc = parseAny(outBytes);
            savedBytes = cloneSlice(outBytes, 0, outBytes.length);
            ctx.bytes = outBytes;
            if (ctx.source === "memfs") {
              ctx.edited = true;
              ctx.hasOriginal = true;
            }
            ui.dirty = false;
            flushUndoCoalesce();
            if (typeof ctx.onDirtyChange === "function") ctx.onDirtyChange(false);
            if (typeof ctx.notify === "function") {
              var extra = isGameRunning() && (doc.format === "scores" || doc.format === "packs")
                ? T(" · перезапусти игру для применения", " · restart game to apply")
                : "";
              ctx.notify(
                ctx.source === "memfs" ? T("Записано в MEMFS", "Saved to MEMFS") : T("Файл сохранён", "File saved"),
                ctx.path + " (" + fmtBytes(outBytes.length) + ")" + extra,
                "ok"
              );
            }
            var prevSc = getScrollContainer();
            var keepScroll = prevSc ? prevSc.scrollTop : 0;
            renderAll();
            var nextSc = getScrollContainer();
            if (nextSc) nextSc.scrollTop = keepScroll;
            return true;
          }, function (err) {
            ui.saving = false;
            setDirty(ui.dirty);
            if (typeof ctx.notify === "function") {
              ctx.notify(T("Ошибка сохранения", "Save failed"), String((err && err.message) || err), "err");
            }
            return false;
          });
        }

        function isGameRunning() {
          return !!(win.AzPlaygroundRuntime && typeof win.AzPlaygroundRuntime.isGameRunning === "function" && win.AzPlaygroundRuntime.isGameRunning());
        }

        function syncRuntimeNotice() {
          var bar = root.querySelector("#azceRuntimeNotice");
          if (!bar) return;
          var show = isGameRunning() && (doc.format === "scores" || doc.format === "packs");
          bar.classList.toggle("hidden", !show);
        }

        function onRuntimeState() {
          syncRuntimeNotice();
        }
        win.addEventListener("az-runtime-state", onRuntimeState);

        function isSearchOrAuxInput(el) {
          if (!el || !el.id) return false;
          return el.id === "azceScoreSearch" ||
                 el.id === "azcePackSearch" ||
                 el.id === "azcePackNewId" ||
                 el.id === "azceScoreCastleInput" ||
                 el.id === "azceHexGoto" ||
                 (el.closest && !!el.closest("#azcePackCreateForm"));
        }

        function onKeyDown(ev) {
          if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
          if (win.AzCustomEditors && win.AzCustomEditors.isActiveBox) {
            if (!win.AzCustomEditors.isActiveBox(box)) return;
          } else if (!box.contains(document.activeElement) && document.activeElement !== document.body) {
            return;
          }
          if (ev.code === "KeyS" || ev.key === "s" || ev.key === "S") {
            ev.preventDefault();
            if (ui.dirty) doSave();
            return;
          }
          if (isSearchOrAuxInput(document.activeElement)) return;
          if (ev.code === "KeyZ" && !ev.shiftKey) {
            if (undoStack.length) {
              ev.preventDefault();
              doUndo();
            }
          } else if (ev.code === "KeyY" || (ev.code === "KeyZ" && ev.shiftKey)) {
            if (redoStack.length) {
              ev.preventDefault();
              doRedo();
            }
          }
        }
        document.addEventListener("keydown", onKeyDown);

        function jumpToHex(off) {
          closeComboPop();
          ui.tab = "hex";
          ui.hexOffset = Math.max(0, off & ~0xF);
          renderAll();
        }

        function formatBadgeLabel() {
          if (doc.format === "scores") return "AST\\0 · v" + doc.version;
          if (doc.format === "packs") return "PSF\\0 · v" + doc.version;
          if (doc.format === "save") return "ASF · v" + doc.version;
          if (doc.format === "empty") return T("ПУСТОЙ", "EMPTY");
          return (ctx.ext ? ctx.ext.slice(1).toUpperCase() : "BIN");
        }

        function ioSummaryHtml() {
          var st = ctx.ioStats;
          if (!st || (!st.reads && !st.writes && !st.mods)) return "";
          var parts = [];
          if (st.reads) parts.push("READ ×" + st.reads + " (" + fmtBytes(st.bytesRead) + ")");
          if (st.writes) parts.push("WRITE ×" + st.writes + " (" + fmtBytes(st.bytesWritten) + ")");
          if (st.mods) parts.push("MOD ×" + st.mods);
          return '<span class="azce-io-chip">' + escHtml(parts.join(" · ")) + "</span>";
        }

        function discoverPacksList() {
          if (win.AzPackCodec && typeof win.AzPackCodec.discoverPacks === "function") {
            return win.AzPackCodec.discoverPacks(win);
          }
          return [];
        }

        function statsHtml() {
          if (doc.format === "scores") {
            var filled = 0;
            var castles = {};
            for (var i = 0; i < doc.entries.length; i++) {
              if (doc.entries[i].filled) filled++;
              castles[doc.entries[i].level || ""] = true;
            }
            return (
              "<span>" + escHtml(T("Записей:", "Entries:")) + " <strong>" + doc.entries.length + "</strong></span>" +
              "<span>" + escHtml(T("Активных:", "Filled:")) + " <strong>" + filled + "</strong></span>" +
              "<span>" + escHtml(T("Замков:", "Castles:")) + " <strong>" + Object.keys(castles).length + "</strong></span>"
            );
          }
          if (doc.format === "packs") {
            var packs = discoverPacksList();
            var curPk = packs[doc.currentPack];
            var pkLabel = curPk ? ("#" + doc.currentPack + " " + curPk.name) : ("#" + doc.currentPack);
            return (
              "<span>" + escHtml(T("Пак:", "Pack:")) + " <strong>" + escHtml(pkLabel) + "</strong></span>" +
              "<span>" + escHtml(T("Всего ID:", "Total IDs:")) + " <strong>" + doc.levels.length + "</strong></span>"
            );
          }
          if (doc.format === "save") {
            var modCnt = doc.modSections.length + (doc.levelChanges.length ? 1 : 0);
            return (
              "<span>" + escHtml(T("Заголовок:", "Header:")) + " <strong>0x770</strong></span>" +
              "<span>" + escHtml(T("Тело:", "Body:")) + " <strong>" + escHtml(fmtBytes(doc.bodyRaw.length)) + "</strong></span>" +
              "<span>AMODSAVE: <strong>" + modCnt + "</strong></span>"
            );
          }
          return "";
        }

        function updateHeaderStats() {
          var statsEl = root.querySelector(".azce-stats");
          if (statsEl) statsEl.innerHTML = statsHtml();
        }

        function renderHeaderHtml(byteLen) {
          var isMem = ctx.source === "memfs";
          var pills =
            '<span class="azce-pill ' + (isMem ? "is-memfs" : "is-proj") + '">' +
              (isMem ? "MEMFS" : escHtml(T("ПРОЕКТ", "PROJECT"))) +
            "</span>" +
            '<span class="azce-pill is-fmt">' + escHtml(formatBadgeLabel()) + "</span>" +
            (ctx.edited ? '<span class="azce-pill is-edit">' + escHtml(T("ИЗМЕНЁН", "EDITED")) + "</span>" : "") +
            (ctx.isMod ? '<span class="azce-pill is-mod">MOD (/mod_files/)</span>' : "");

          var actions = "";
          if (doc.format === "scores" || doc.format === "packs" || doc.format === "save") {
            actions +=
              '<button type="button" class="azce-btn ' + (ui.dirty ? "is-dirty" : "is-primary") + '" id="azceBtnSave"' +
                (ui.dirty && !ui.saving ? "" : " disabled") + ' title="Ctrl+S">' +
                escHtml(ui.dirty ? T("Сохранить *", "Save *") : T("Сохранить", "Save")) +
              "</button>" +
              '<button type="button" class="azce-btn azce-btn-icon" id="azceBtnUndo"' + (undoStack.length ? "" : " disabled") + ' title="' + escHtml(T("Отменить (Ctrl+Z)", "Undo (Ctrl+Z)")) + '">↶</button>' +
              '<button type="button" class="azce-btn azce-btn-icon" id="azceBtnRedo"' + (redoStack.length ? "" : " disabled") + ' title="' + escHtml(T("Повторить (Ctrl+Y)", "Redo (Ctrl+Y)")) + '">↷</button>';
          }
          if (ctx.onReload) {
            actions +=
              '<button type="button" class="azce-btn" id="azceBtnReload" title="' +
                escHtml(isMem ? T("Перечитать из MEMFS", "Reload from MEMFS") : T("Перечитать файл", "Reload file")) +
              '">↻</button>';
          }
          if (isMem && ctx.onCopyToResmod) {
            actions +=
              '<button type="button" class="azce-btn" id="azceBtnResmod"' + (ctx.hasProject ? "" : " disabled") +
                ' title="' + escHtml(T("Скопировать в resmod/ активного проекта", "Copy to active project resmod/")) +
              '">→ resmod/</button>';
          }
          if (ctx.onReplace) {
            actions +=
              '<button type="button" class="azce-btn" id="azceBtnReplace">' +
                escHtml(T("Заменить...", "Replace...")) +
              "</button>";
          }
          if (isMem && ctx.onRevert) {
            actions +=
              '<button type="button" class="azce-btn" id="azceBtnRevert"' + (ctx.hasOriginal ? "" : " disabled") + '>' +
                "↩ " + escHtml(T("Откат", "Revert")) +
              "</button>";
          }
          actions +=
            '<button type="button" class="azce-btn" id="azceBtnDownload" title="' +
              escHtml(T("Скачать (с текущими правками)", "Download (with current edits)")) +
            '">↓</button>';
          if (!isMem && ctx.onDelete) {
            actions +=
              '<button type="button" class="azce-btn is-danger" id="azceBtnDelete">' +
                escHtml(T("Удалить", "Delete")) +
              "</button>";
          }

          var metaExtra = (!isMem && ctx.mountPath)
            ? ("<span>·</span><span>" + escHtml(ctx.mountPath) + "</span>")
            : "";

          var runtimeNoticeHtml = "";
          if (doc.format === "scores" || doc.format === "packs") {
            var fileLabel = doc.format === "scores" ? "scores.dat" : "packs.sav";
            runtimeNoticeHtml =
              '<div class="azce-runtime-bar' + (isGameRunning() ? "" : " hidden") + '" id="azceRuntimeNotice">' +
                "<span>" + escHtml(T(
                  "Игра загружает " + fileLabel + " один раз при запуске. Сохранённые правки защищены от перезаписи при выходе — нажми «Перезапустить игру», чтобы применить их сейчас.",
                  "The game loads " + fileLabel + " once at startup. Saved edits are protected from overwrite on quit — click Restart game to apply them now."
                )) + "</span>" +
                '<button type="button" class="azce-btn is-primary" id="azceBtnRestartGame">↻ ' + escHtml(T("Перезапустить игру", "Restart game")) + "</button>" +
              "</div>";
          }

          return (
            '<div class="azce-head">' +
              '<div class="azce-head-left">' +
                '<div class="azce-title-row">' +
                  pills +
                  '<span class="azce-path" title="' + escHtml((isMem ? "/" : "") + ctx.path) + '">' +
                    escHtml((isMem ? "/" : "") + ctx.path) +
                  "</span>" +
                "</div>" +
                '<div class="azce-meta-row">' +
                  '<span id="azceSizeLabel">' + escHtml(fmtBytes(byteLen) + " (" + byteLen + " " + T("Б", "B") + ")") + "</span>" +
                  metaExtra +
                  ioSummaryHtml() +
                "</div>" +
              "</div>" +
              '<div class="azce-head-actions">' + actions + "</div>" +
            "</div>" +
            '<div class="azce-subbar">' +
              '<div class="azce-tabs">' +
                (doc.format !== "unknown"
                  ? ('<button type="button" class="azce-tab' + (ui.tab === "editor" ? " is-active" : "") + '" data-azce-tab="editor">' +
                      escHtml(T("Редактор", "Editor")) + "</button>")
                  : "") +
                '<button type="button" class="azce-tab' + (ui.tab === "hex" ? " is-active" : "") + '" data-azce-tab="hex">Raw Hex</button>' +
              "</div>" +
              '<div class="azce-stats">' + statsHtml() + "</div>" +
            "</div>" +
            runtimeNoticeHtml
          );
        }

        function wireHeader() {
          var bSave = root.querySelector("#azceBtnSave");
          if (bSave) bSave.addEventListener("click", doSave);
          var bUndo = root.querySelector("#azceBtnUndo");
          if (bUndo) bUndo.addEventListener("click", doUndo);
          var bRedo = root.querySelector("#azceBtnRedo");
          if (bRedo) bRedo.addEventListener("click", doRedo);
          var bRestart = root.querySelector("#azceBtnRestartGame");
          if (bRestart) bRestart.addEventListener("click", function () {
            var prep = ui.dirty ? doSave() : Promise.resolve(true);
            prep.then(function () {
              if (win.AzPlaygroundRuntime && typeof win.AzPlaygroundRuntime.restartGame === "function") {
                win.AzPlaygroundRuntime.restartGame(true);
              }
            });
          });
          var bRel = root.querySelector("#azceBtnReload");
          if (bRel) bRel.addEventListener("click", function () { if (ctx.onReload) ctx.onReload(); });
          var bRes = root.querySelector("#azceBtnResmod");
          if (bRes) bRes.addEventListener("click", function () {
            if (ui.dirty && ctx.onSaveBytes) {
              doSave().then(function () { ctx.onCopyToResmod(); });
            } else {
              ctx.onCopyToResmod();
            }
          });
          var bRep = root.querySelector("#azceBtnReplace");
          if (bRep) bRep.addEventListener("click", function () { if (ctx.onReplace) ctx.onReplace(); });
          var bRev = root.querySelector("#azceBtnRevert");
          if (bRev) bRev.addEventListener("click", function () { if (ctx.onRevert) ctx.onRevert(); });
          var bDl = root.querySelector("#azceBtnDownload");
          if (bDl) bDl.addEventListener("click", function () {
            var name = ctx.path.split("/").pop() || "file.bin";
            if (ctx.onDownload) ctx.onDownload(currentBytes(), name);
          });
          var bDel = root.querySelector("#azceBtnDelete");
          if (bDel) bDel.addEventListener("click", function () { if (ctx.onDelete) ctx.onDelete(); });
          var tabBtns = root.querySelectorAll("[data-azce-tab]");
          for (var i = 0; i < tabBtns.length; i++) {
            tabBtns[i].addEventListener("click", function () {
              var next = this.getAttribute("data-azce-tab");
              if (next !== ui.tab) {
                closeComboPop();
                ui.tab = next;
                renderAll();
              }
            });
          }
        }

        /* ----- Hex View ----- */
        function renderHexPane(bodyEl, bytes) {
          var total = bytes.length;
          if (ui.hexOffset >= total) ui.hexOffset = 0;
          var start = ui.hexOffset & ~0xF;
          var end = Math.min(total, start + HEX_PAGE_SIZE);
          var jumpHtml = '<button type="button" class="azce-btn" data-hex-jump="0">0x0000</button>';
          if (doc.format === "save" && total > SAVE_HEADER_SIZE) {
            jumpHtml += '<button type="button" class="azce-btn" data-hex-jump="' + SAVE_HEADER_SIZE + '">0x0770 ' + escHtml(T("уровень", "level")) + "</button>";
            var tr = findModTrailer(bytes);
            if (tr) {
              jumpHtml += '<button type="button" class="azce-btn" data-hex-jump="' + tr.offset + '">AMODSAVE (0x' + tr.offset.toString(16).toUpperCase() + ")</button>";
            }
          }
          bodyEl.innerHTML =
            '<div class="azce-hex-pane">' +
              '<div class="azce-hex-bar">' +
                '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                  "<span>" + escHtml(total ? ("0x" + start.toString(16).toUpperCase() + " – 0x" + (end - 1).toString(16).toUpperCase() + " / " + total + " B") : "0 B") + "</span>" +
                  jumpHtml +
                "</div>" +
                '<div style="display:flex;align-items:center;gap:4px">' +
                  '<input type="text" class="azce-input is-mono" id="azceHexGoto" style="width:82px" placeholder="0x0" title="' + escHtml(T("Перейти к смещению (hex/dec)", "Jump to offset (hex/dec)")) + '">' +
                  '<button type="button" class="azce-btn" id="azceHexPrev"' + (start <= 0 ? " disabled" : "") + ">‹</button>" +
                  '<button type="button" class="azce-btn" id="azceHexNext"' + (end >= total ? " disabled" : "") + ">›</button>" +
                "</div>" +
              "</div>" +
              '<div class="azce-hex-content">' + formatHexPage(bytes, start, HEX_PAGE_SIZE) + "</div>" +
            "</div>";

          var jBtns = bodyEl.querySelectorAll("[data-hex-jump]");
          for (var i = 0; i < jBtns.length; i++) {
            jBtns[i].addEventListener("click", function () {
              ui.hexOffset = parseInt(this.getAttribute("data-hex-jump"), 10) || 0;
              renderHexPane(bodyEl, currentBytes());
            });
          }
          var pBtn = bodyEl.querySelector("#azceHexPrev");
          if (pBtn) pBtn.addEventListener("click", function () {
            ui.hexOffset = Math.max(0, start - HEX_PAGE_SIZE);
            renderHexPane(bodyEl, currentBytes());
          });
          var nBtn = bodyEl.querySelector("#azceHexNext");
          if (nBtn) nBtn.addEventListener("click", function () {
            ui.hexOffset = Math.min(Math.max(0, total - 1), start + HEX_PAGE_SIZE);
            renderHexPane(bodyEl, currentBytes());
          });
          var gotoInp = bodyEl.querySelector("#azceHexGoto");
          if (gotoInp) gotoInp.addEventListener("keydown", function (ev) {
            if (ev.key !== "Enter") return;
            var raw = this.value.trim();
            var parsed = /^0x/i.test(raw) ? parseInt(raw, 16) : parseInt(raw, 10);
            if (Number.isFinite(parsed) && parsed >= 0) {
              ui.hexOffset = Math.min(Math.max(0, total - 1), parsed & ~0xF);
              renderHexPane(bodyEl, currentBytes());
            }
          });
        }

        /* ----- Empty File Picker ----- */
        function renderEmptyPane(bodyEl) {
          bodyEl.innerHTML =
            '<div class="azce-empty">' +
              '<div class="azce-empty-title">' + escHtml(T("Пустой файл (0 Б)", "Empty file (0 B)")) + "</div>" +
              "<div>" + escHtml(T("Можно инициализировать структуру таблицы рекордов или прогресса паков.", "Initialize a new high-score table or pack progress structure.")) + "</div>" +
              '<div class="azce-empty-actions">' +
                '<button type="button" class="azce-btn is-primary" id="azceInitScores">' + escHtml(T("Создать scores.dat (AST)", "Create scores.dat (AST)")) + "</button>" +
                '<button type="button" class="azce-btn is-primary" id="azceInitPacks">' + escHtml(T("Создать packs.sav (PSF)", "Create packs.sav (PSF)")) + "</button>" +
              "</div>" +
            "</div>";
          var bS = bodyEl.querySelector("#azceInitScores");
          if (bS) bS.addEventListener("click", function () {
            doc = createEmptyScores();
            doc.entries.push({
              name: "Player",
              level: STANDARD_SCORE_LEVELS[0],
              time: 60,
              score: 1000,
              filled: true,
              _nameDirty: true, _levelDirty: true, _timeDirty: true, _scoreDirty: true, _filledDirty: true
            });
            ui.dirty = true;
            renderAll();
          });
          var bP = bodyEl.querySelector("#azceInitPacks");
          if (bP) bP.addEventListener("click", function () {
            doc = createEmptyPacks();
            ui.dirty = true;
            renderAll();
          });
        }

        /* ----- 1. scores.dat Editor ----- */
        function getAllScoreCastles() {
          if (win.AzPackCodec && typeof win.AzPackCodec.collectAvailableScoreLevels === "function") {
            return win.AzPackCodec.collectAvailableScoreLevels(win, doc.entries, ui.customCastles);
          }
          var seen = {};
          var counts = {};
          for (var i = 0; i < doc.entries.length; i++) {
            var lv = doc.entries[i].level || "";
            counts[lv.toLowerCase()] = (counts[lv.toLowerCase()] || 0) + 1;
          }
          var list = [];
          STANDARD_SCORE_LEVELS.concat(doc.entries.map(function (e) { return e.level; }), ui.customCastles).forEach(function (l) {
            if (!l) return;
            var low = l.toLowerCase();
            if (seen[low]) return;
            seen[low] = true;
            list.push({ level: l, label: "", color: "", count: counts[low] || 0 });
          });
          return list;
        }

        function rememberCustomCastle(levelPath) {
          var clean = String(levelPath || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
          if (!clean) return "";
          var low = clean.toLowerCase();
          for (var i = 0; i < ui.customCastles.length; i++) {
            if (ui.customCastles[i].toLowerCase() === low) return clean;
          }
          ui.customCastles.push(clean);
          return clean;
        }

        function renderScoresPane(bodyEl) {
          bodyEl.innerHTML =
            '<div class="azce-toolbar">' +
              '<div class="azce-castle-picker" id="azceScoreCastleWrap">' +
                '<input type="text" class="azce-input is-mono azce-castle-inp" id="azceScoreCastleInput" autocomplete="off" spellcheck="false" placeholder="' +
                  escHtml(T("Все замки или свой путь...", "All castles or type custom...")) + '">' +
                '<button type="button" class="azce-combo-btn" id="azceScoreCastleClear" title="' + escHtml(T("Показать все замки", "Show all castles")) + '">×</button>' +
                '<button type="button" class="azce-combo-btn" id="azceScoreCastleDrop" title="' + escHtml(T("Выбрать замок", "Choose castle")) + '">▾</button>' +
              "</div>" +
              '<input type="search" class="azce-input" id="azceScoreSearch" style="width:155px" value="' + escHtml(ui.scoreQuery) + '" placeholder="' + escHtml(T("Имя или уровень...", "Name or level...")) + '">' +
              '<label class="azce-check-label"><input type="checkbox" id="azceScoreFilledOnly"' + (ui.scoreFilledOnly ? " checked" : "") + "> " + escHtml(T("Только активные", "Filled only")) + "</label>" +
              '<button type="button" class="azce-btn is-primary" id="azceScoreAdd">+ ' + escHtml(T("Запись", "Add row")) + "</button>" +
            "</div>" +
            '<div class="azce-scroll" id="azceScoreTableWrap"></div>';

          var wrap = bodyEl.querySelector("#azceScoreTableWrap");
          var castleInp = bodyEl.querySelector("#azceScoreCastleInput");
          var castleClear = bodyEl.querySelector("#azceScoreCastleClear");
          var castleDrop = bodyEl.querySelector("#azceScoreCastleDrop");
          var castleWrap = bodyEl.querySelector("#azceScoreCastleWrap");
          var visibleIndices = [];

          function syncCastlePickerDisplay() {
            if (ui.scoreCastle === "__all__") {
              castleInp.value = "";
              castleInp.placeholder = T("Все замки", "All castles") + " (" + doc.entries.length + ")";
              castleClear.classList.add("hidden");
            } else {
              castleInp.value = ui.scoreCastle;
              castleClear.classList.remove("hidden");
            }
          }

          function openCastleFilterDropdown(filterTyped) {
            var allCastles = getAllScoreCastles();
            var typed = filterTyped ? castleInp.value.trim() : "";
            var typedLow = typed.toLowerCase();
            var items = [];
            if (!typedLow || T("все замки", "all castles").indexOf(typedLow) !== -1) {
              items.push({
                value: "__all__",
                display: T("Все замки", "All castles"),
                meta: "(" + doc.entries.length + ")"
              });
            }
            var exactHit = false;
            for (var i = 0; i < allCastles.length; i++) {
              var c = allCastles[i];
              if (c.level.toLowerCase() === typedLow) exactHit = true;
              if (typedLow && c.level.toLowerCase().indexOf(typedLow) === -1 && (c.label || "").toLowerCase().indexOf(typedLow) === -1) {
                continue;
              }
              items.push({
                value: c.level,
                display: c.level,
                color: c.color,
                meta: (c.label ? (c.label + " · ") : "") + "(" + c.count + ")"
              });
            }
            if (typed && !exactHit) {
              items.push({
                value: typed,
                display: T("+ Использовать свой замок: ", "+ Use custom castle: ") + typed,
                isAction: true,
                isCustom: true
              });
            }
            openComboPop(castleWrap, items, ui.scoreCastle, function (chosen) {
              if (chosen.value === "__all__") {
                ui.scoreCastle = "__all__";
              } else {
                ui.scoreCastle = rememberCustomCastle(chosen.value);
              }
              syncCastlePickerDisplay();
              renderScoreRows();
            });
          }

          function openRowLevelDropdown(inputEl, rowIdx, filterTyped) {
            var allCastles = getAllScoreCastles();
            var typed = filterTyped ? inputEl.value.trim() : "";
            var typedLow = typed.toLowerCase();
            var items = [];
            var exactHit = false;
            for (var i = 0; i < allCastles.length; i++) {
              var c = allCastles[i];
              if (c.level.toLowerCase() === typedLow) exactHit = true;
              if (typedLow && c.level.toLowerCase().indexOf(typedLow) === -1 && (c.label || "").toLowerCase().indexOf(typedLow) === -1) {
                continue;
              }
              items.push({
                value: c.level,
                display: c.level,
                color: c.color,
                meta: c.label || ""
              });
            }
            if (typed && !exactHit) {
              items.push({
                value: typed,
                display: T("+ Использовать «", "+ Use \"") + typed + (isRu(win) ? "»" : "\""),
                isAction: true
              });
            }
            var cellWrap = inputEl.closest(".azce-combo-cell") || inputEl;
            openComboPop(cellWrap, items, inputEl.value, function (chosen) {
              var e = doc.entries[rowIdx];
              if (!e) return;
              if (e.level !== chosen.value) {
                flushUndoCoalesce();
                pushUndo("");
                e.level = rememberCustomCastle(chosen.value);
                e._levelDirty = true;
                inputEl.value = e.level;
                setDirty(true);
                updateHeaderStats();
                // Keep row visible cleanly if not filtering, or refresh ranks
                var oldScroll = wrap.scrollTop;
                renderScoreRows();
                wrap.scrollTop = oldScroll;
              }
            });
          }

          function renderScoreRows(flashIdx, flashClass) {
            var q = ui.scoreQuery.trim().toLowerCase();
            var rankByCastle = {};
            var vis = [];
            for (var i = 0; i < doc.entries.length; i++) {
              var e = doc.entries[i];
              var lvKey = e.level || "";
              rankByCastle[lvKey] = (rankByCastle[lvKey] || 0) + 1;
              if (ui.scoreCastle !== "__all__" && lvKey.toLowerCase() !== ui.scoreCastle.toLowerCase()) continue;
              if (ui.scoreFilledOnly && !e.filled) continue;
              if (q && (e.name || "").toLowerCase().indexOf(q) === -1 && lvKey.toLowerCase().indexOf(q) === -1) continue;
              vis.push({ idx: i, rank: rankByCastle[lvKey], entry: e });
            }
            visibleIndices = vis.map(function (v) { return v.idx; });

            if (!vis.length) {
              wrap.innerHTML =
                '<div class="azce-empty">' +
                  "<span>" + escHtml(T("Нет подходящих записей", "No matching entries")) + "</span>" +
                  (ui.scoreCastle !== "__all__"
                    ? ('<span style="opacity:0.75">' + escHtml(T("Нажми «+ Запись», чтобы добавить рекорд для ", "Click + Add row to add a record for ")) + "<code>" + escHtml(ui.scoreCastle) + "</code></span>")
                    : "") +
                "</div>";
              return;
            }

            var rowsHtml = [];
            for (var v = 0; v < vis.length; v++) {
              var idx = vis[v].idx;
              var rank = vis[v].rank;
              var ent = vis[v].entry;
              var timeVal = Number.isFinite(ent.time) ? String(Math.round(ent.time * 1000) / 1000) : "0";
              var durHint = formatDuration(ent.time);
              var rowCls = [];
              if (!ent.filled) rowCls.push("is-unfilled");
              if (ui.activeScoreIdx === idx) rowCls.push("is-active-row");
              if (flashIdx === idx && flashClass) rowCls.push(flashClass);
              rowsHtml.push(
                '<tr data-idx="' + idx + '" data-vpos="' + v + '"' + (rowCls.length ? (' class="' + rowCls.join(" ") + '"') : "") + ">" +
                  '<td class="azce-cell-idx">' + idx + "</td>" +
                  '<td class="azce-cell-idx">#' + rank + "</td>" +
                  '<td style="min-width:120px"><input type="text" class="azce-cell-input" data-f="name" maxlength="63" value="' + escHtml(ent.name) + '"></td>' +
                  '<td style="min-width:175px">' +
                    '<div class="azce-combo-cell">' +
                      '<input type="text" class="azce-cell-input" data-f="level" maxlength="63" autocomplete="off" spellcheck="false" value="' + escHtml(ent.level) + '">' +
                      '<button type="button" class="azce-combo-btn" data-level-drop="1" tabindex="-1" title="' + escHtml(T("Все замки", "All castles")) + '">▾</button>' +
                    "</div>" +
                  "</td>" +
                  '<td style="width:94px"><input type="number" step="any" class="azce-cell-input is-num" data-f="time" value="' + escHtml(timeVal) + '" title="' + escHtml(durHint) + '"></td>' +
                  '<td class="azce-cell-hint" data-dur="' + idx + '">' + escHtml(durHint) + "</td>" +
                  '<td style="width:92px"><input type="number" step="1" class="azce-cell-input is-num" data-f="score" value="' + escHtml(ent.score) + '"></td>' +
                  '<td style="text-align:center;width:36px"><input type="checkbox" data-f="filled"' + (ent.filled ? " checked" : "") + ' style="accent-color:#38bdf8;cursor:pointer"></td>' +
                  '<td style="width:82px"><div class="azce-row-ops">' +
                    '<button type="button" class="azce-btn azce-btn-icon" data-op="up" title="' + escHtml(T("Вверх (Alt+↑)", "Move up (Alt+↑)")) + '"' + (v === 0 ? " disabled" : "") + ">↑</button>" +
                    '<button type="button" class="azce-btn azce-btn-icon" data-op="dn" title="' + escHtml(T("Вниз (Alt+↓)", "Move down (Alt+↓)")) + '"' + (v === vis.length - 1 ? " disabled" : "") + ">↓</button>" +
                    '<button type="button" class="azce-btn azce-btn-icon is-danger" data-op="del" title="' + escHtml(T("Удалить (Ctrl+Z — вернуть)", "Delete (Ctrl+Z to undo)")) + '">✕</button>' +
                  "</div></td>" +
                "</tr>"
              );
            }

            wrap.innerHTML =
              '<table class="azce-table">' +
                "<thead><tr>" +
                  '<th style="text-align:right;width:34px">#</th>' +
                  '<th style="text-align:right;width:38px">' + escHtml(T("Поз", "Pos")) + "</th>" +
                  "<th>" + escHtml(T("Имя (CP1251)", "Name (CP1251)")) + "</th>" +
                  "<th>" + escHtml(T("Уровень", "Level")) + "</th>" +
                  '<th style="text-align:right">' + escHtml(T("Время (с)", "Time (s)")) + "</th>" +
                  "<th></th>" +
                  '<th style="text-align:right">' + escHtml(T("Очки", "Score")) + "</th>" +
                  '<th style="text-align:center" title="filled (byte +0x88)">' + escHtml(T("Акт", "On")) + "</th>" +
                  "<th></th>" +
                "</tr></thead>" +
                "<tbody>" + rowsHtml.join("") + "</tbody>" +
              "</table>";
          }

          function moveScoreRow(vpos, op, sourceBtn) {
            var targetPos = op === "up" ? (vpos - 1) : (vpos + 1);
            if (targetPos < 0 || targetPos >= visibleIndices.length) return;
            var fromIdx = visibleIndices[vpos];
            var toIdx = visibleIndices[targetPos];
            var oldBtnRect = sourceBtn ? sourceBtn.getBoundingClientRect() : null;
            var oldScrollTop = wrap.scrollTop;

            flushUndoCoalesce();
            pushUndo("");
            var tmp = doc.entries[toIdx];
            doc.entries[toIdx] = doc.entries[fromIdx];
            doc.entries[fromIdx] = tmp;
            ui.activeScoreIdx = toIdx;

            setDirty(true);
            renderScoreRows(toIdx, "is-moved");
            wrap.scrollTop = oldScrollTop;

            var newRow = wrap.querySelector('tr[data-idx="' + toIdx + '"]');
            if (newRow) {
              var newBtn = newRow.querySelector('button[data-op="' + op + '"]');
              if (oldBtnRect && newBtn) {
                var newRect = newBtn.getBoundingClientRect();
                var deltaY = newRect.top - oldBtnRect.top;
                if (Math.abs(deltaY) > 0.5) {
                  wrap.scrollTop = oldScrollTop + deltaY;
                }
              }
              var wrapRect = wrap.getBoundingClientRect();
              var rowRect = newRow.getBoundingClientRect();
              if (rowRect.top < wrapRect.top + 28 || rowRect.bottom > wrapRect.bottom - 4) {
                try { newRow.scrollIntoView({ block: "nearest" }); } catch (_) {}
              }
              var focusBtn = (newBtn && !newBtn.disabled)
                ? newBtn
                : newRow.querySelector('button[data-op="' + (op === "up" ? "dn" : "up") + '"]');
              if (focusBtn && !focusBtn.disabled) {
                try { focusBtn.focus({ preventScroll: true }); } catch (_) {}
              }
            }
          }

          syncCastlePickerDisplay();
          renderScoreRows();

          castleInp.addEventListener("focus", function () {
            if (ui.scoreCastle !== "__all__") {
              try { castleInp.select(); } catch (_) {}
            }
            openCastleFilterDropdown(false);
          });
          castleInp.addEventListener("click", function () {
            openCastleFilterDropdown(false);
          });
          castleInp.addEventListener("input", function () {
            openCastleFilterDropdown(true);
          });
          castleInp.addEventListener("keydown", function (ev) {
            if (handleComboNavKey(ev)) return;
            if (ev.key === "Enter") {
              ev.preventDefault();
              var val = castleInp.value.trim();
              ui.scoreCastle = val ? rememberCustomCastle(val) : "__all__";
              closeComboPop();
              syncCastlePickerDisplay();
              renderScoreRows();
            } else if (ev.key === "Escape") {
              closeComboPop();
              syncCastlePickerDisplay();
              castleInp.blur();
            }
          });
          castleInp.addEventListener("blur", function () {
            setTimeout(function () {
              if (!popEl) syncCastlePickerDisplay();
            }, 120);
          });
          castleDrop.addEventListener("mousedown", function (ev) {
            ev.preventDefault();
            if (popEl && popState && popState.anchor === castleWrap) {
              closeComboPop();
            } else {
              castleInp.focus();
              openCastleFilterDropdown(false);
            }
          });
          castleClear.addEventListener("click", function () {
            ui.scoreCastle = "__all__";
            closeComboPop();
            syncCastlePickerDisplay();
            renderScoreRows();
          });

          wrap.addEventListener("scroll", function () {
            if (popEl && popState && popState.anchor !== castleWrap) closeComboPop();
          }, { passive: true });

          wrap.addEventListener("input", function (ev) {
            var el = ev.target;
            var field = el.getAttribute("data-f");
            if (!field) return;
            var tr = el.closest("tr[data-idx]");
            if (!tr) return;
            var idx = parseInt(tr.getAttribute("data-idx"), 10);
            var e = doc.entries[idx];
            if (!e) return;
            pushUndo("score:" + idx + ":" + field);
            if (field === "name") { e.name = el.value; e._nameDirty = true; }
            else if (field === "level") {
              e.level = el.value;
              e._levelDirty = true;
              openRowLevelDropdown(el, idx, true);
              updateHeaderStats();
            } else if (field === "time") {
              var tv = parseFloat(el.value);
              e.time = Number.isFinite(tv) ? tv : 0;
              e._timeDirty = true;
              var hintEl = tr.querySelector("[data-dur]");
              var dh = formatDuration(e.time);
              if (hintEl) hintEl.textContent = dh;
              el.title = dh;
            } else if (field === "score") {
              var sv = parseInt(el.value, 10);
              e.score = Number.isFinite(sv) ? (sv | 0) : 0;
              e._scoreDirty = true;
            }
            setDirty(true);
          });

          wrap.addEventListener("focusin", function (ev) {
            var el = ev.target;
            var tr = el && el.closest ? el.closest("tr[data-idx]") : null;
            if (tr) {
              ui.activeScoreIdx = parseInt(tr.getAttribute("data-idx"), 10);
            }
            if (el && el.getAttribute && el.getAttribute("data-f") === "level" && tr) {
              openRowLevelDropdown(el, parseInt(tr.getAttribute("data-idx"), 10), false);
            }
          });

          wrap.addEventListener("focusout", function () {
            flushUndoCoalesce();
          });

          wrap.addEventListener("keydown", function (ev) {
            if (handleComboNavKey(ev)) return;
            if (ev.altKey && (ev.key === "ArrowUp" || ev.key === "ArrowDown")) {
              var tr = ev.target && ev.target.closest ? ev.target.closest("tr[data-vpos]") : null;
              if (!tr) return;
              ev.preventDefault();
              var vpos = parseInt(tr.getAttribute("data-vpos"), 10);
              var op = ev.key === "ArrowUp" ? "up" : "dn";
              moveScoreRow(vpos, op, tr.querySelector('button[data-op="' + op + '"]'));
            }
          });

          wrap.addEventListener("change", function (ev) {
            var el = ev.target;
            if (el.getAttribute("data-f") === "filled") {
              var tr = el.closest("tr[data-idx]");
              if (!tr) return;
              var idx = parseInt(tr.getAttribute("data-idx"), 10);
              var e = doc.entries[idx];
              if (!e) return;
              flushUndoCoalesce();
              pushUndo("");
              e.filled = !!el.checked;
              e._filledDirty = true;
              tr.classList.toggle("is-unfilled", !e.filled);
              setDirty(true);
              updateHeaderStats();
            }
          });

          wrap.addEventListener("click", function (ev) {
            var lvDrop = ev.target.closest("button[data-level-drop]");
            if (lvDrop) {
              ev.preventDefault();
              var cell = lvDrop.closest(".azce-combo-cell");
              var inp = cell && cell.querySelector('input[data-f="level"]');
              var trL = lvDrop.closest("tr[data-idx]");
              if (inp && trL) {
                if (popEl && popState && popState.anchor === cell) {
                  closeComboPop();
                } else {
                  inp.focus();
                  openRowLevelDropdown(inp, parseInt(trL.getAttribute("data-idx"), 10), false);
                }
              }
              return;
            }
            var lvInp = ev.target.closest('input[data-f="level"]');
            if (lvInp) {
              var trLi = lvInp.closest("tr[data-idx]");
              if (trLi) openRowLevelDropdown(lvInp, parseInt(trLi.getAttribute("data-idx"), 10), false);
              return;
            }
            var btn = ev.target.closest("button[data-op]");
            if (!btn) return;
            var tr = btn.closest("tr[data-idx]");
            if (!tr) return;
            var idx = parseInt(tr.getAttribute("data-idx"), 10);
            var vpos = parseInt(tr.getAttribute("data-vpos"), 10);
            var op = btn.getAttribute("data-op");
            if (op === "del") {
              var oldScroll = wrap.scrollTop;
              flushUndoCoalesce();
              pushUndo("");
              doc.entries.splice(idx, 1);
              if (ui.activeScoreIdx === idx) ui.activeScoreIdx = -1;
              setDirty(true);
              updateHeaderStats();
              syncCastlePickerDisplay();
              renderScoreRows();
              wrap.scrollTop = oldScroll;
              try { box.focus({ preventScroll: true }); } catch (_) {}
            } else if (op === "up" || op === "dn") {
              moveScoreRow(vpos, op, btn);
            }
          });

          bodyEl.querySelector("#azceScoreSearch").addEventListener("input", function () {
            ui.scoreQuery = this.value;
            renderScoreRows();
          });
          bodyEl.querySelector("#azceScoreFilledOnly").addEventListener("change", function () {
            ui.scoreFilledOnly = !!this.checked;
            renderScoreRows();
          });
          bodyEl.querySelector("#azceScoreAdd").addEventListener("click", function () {
            flushUndoCoalesce();
            pushUndo("");
            var targetLvl = ui.scoreCastle !== "__all__"
              ? ui.scoreCastle
              : (doc.entries.length ? doc.entries[doc.entries.length - 1].level : STANDARD_SCORE_LEVELS[0]);
            var row = {
              name: "Player",
              level: targetLvl,
              time: 60,
              score: 1000,
              filled: true,
              _nameDirty: true, _levelDirty: true, _timeDirty: true, _scoreDirty: true, _filledDirty: true
            };
            var insertAt = doc.entries.length;
            if (ui.scoreCastle !== "__all__") {
              for (var k = doc.entries.length - 1; k >= 0; k--) {
                if ((doc.entries[k].level || "").toLowerCase() === ui.scoreCastle.toLowerCase()) {
                  insertAt = k + 1;
                  break;
                }
              }
            }
            doc.entries.splice(insertAt, 0, row);
            ui.activeScoreIdx = insertAt;
            setDirty(true);
            updateHeaderStats();
            syncCastlePickerDisplay();
            renderScoreRows(insertAt, "is-added");

            var newTr = wrap.querySelector('tr[data-idx="' + insertAt + '"]');
            if (newTr) {
              if (insertAt === doc.entries.length - 1) {
                wrap.scrollTop = wrap.scrollHeight;
              }
              try { newTr.scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch (_) {
                try { newTr.scrollIntoView(false); } catch (_2) {}
              }
              var nameInp = newTr.querySelector('input[data-f="name"]');
              if (nameInp) {
                try { nameInp.focus({ preventScroll: true }); nameInp.select(); } catch (_) {}
              }
            }
          });
        }

        /* ----- 2. packs.sav Editor ----- */
        function renderPacksPane(bodyEl) {
          var packs = discoverPacksList();

          function findOwnerPackIndices(castleId) {
            var owners = [];
            for (var p = 0; p < packs.length; p++) {
              if (packs[p].castleIdSet[castleId] || packs[p].enabledIdSet[castleId]) {
                owners.push(p);
              }
            }
            return owners;
          }

          function buildPackSelectOptionsHtml() {
            var opts = [];
            for (var i = 0; i < packs.length; i++) {
              var pk = packs[i];
              opts.push(
                '<option value="' + i + '"' + (doc.currentPack === i ? " selected" : "") + ">" +
                  escHtml("#" + i + " · " + (pk.name || pk.file) + " (" + pk.file + ")") +
                "</option>"
              );
            }
            if (!packs.length || doc.currentPack >= packs.length) {
              opts.push(
                '<option value="' + doc.currentPack + '" selected>' +
                  escHtml("#" + doc.currentPack + " · " + T("(пак не найден)", "(pack not found)")) +
                "</option>"
              );
            }
            return opts.join("");
          }

          function buildCastleIdSuggestions(filterText) {
            var qLow = String(filterText || "").trim().toLowerCase();
            var seen = {};
            var out = [];
            function addId(id, meta) {
              if (!id || seen[id]) return;
              if (qLow && id.toLowerCase().indexOf(qLow) === -1 && String(meta || "").toLowerCase().indexOf(qLow) === -1) return;
              seen[id] = true;
              out.push({ value: id, display: id, meta: meta || "" });
            }
            var curPk = packs[doc.currentPack];
            if (curPk && curPk.castles) {
              for (var a = 0; a < curPk.castles.length; a++) {
                addId(curPk.castles[a].id, curPk.name || curPk.file);
              }
            }
            for (var p = 0; p < packs.length; p++) {
              if (p === doc.currentPack) continue;
              for (var b = 0; b < packs[p].castles.length; b++) {
                addId(packs[p].castles[b].id, "#" + p + " " + (packs[p].name || packs[p].file));
              }
            }
            for (var s = 0; s < SUGGESTED_PACK_LEVELS.length; s++) {
              addId(SUGGESTED_PACK_LEVELS[s], "");
            }
            for (var d = 0; d < doc.levels.length; d++) {
              addId(doc.levels[d].id, "");
            }
            return out;
          }

          var curPackObj = packs[doc.currentPack] || null;
          var createPackHtml = "";
          if (ui.packCreateOpen) {
            createPackHtml =
              '<form class="azpk-inline-create" id="azcePackCreateForm">' +
                '<input type="text" class="azce-input is-mono" id="azcePkFile" style="width:128px" value="' + escHtml(ui.packNewFile) + '" placeholder="pack_001.mis" required>' +
                '<input type="number" step="1" class="azce-input is-mono" id="azcePkId" style="width:56px" value="' + escHtml(ui.packNewNumId) + '" title="$id">' +
                '<input type="text" class="azce-input" id="azcePkName" style="width:130px" maxlength="63" value="' + escHtml(ui.packNewName) + '" placeholder="' + escHtml(T("Название пака", "Pack name")) + '">' +
                '<input type="text" class="azce-input is-mono" id="azcePkMenu" style="width:185px" maxlength="255" value="' + escHtml(ui.packNewMenu) + '" placeholder="scripts/menu_pack_001.txt" required>' +
                '<label class="azce-check-label" title="' + escHtml(T("Автоматически создать шаблон меню", "Auto-create empty pack menu script")) + '">' +
                  '<input type="checkbox" id="azcePkMakeMenu"' + (ui.packNewCreateMenu ? " checked" : "") + "> " + escHtml(T("Меню", "Menu")) +
                "</label>" +
                '<button type="submit" class="azce-btn is-primary">' + escHtml(T("Создать", "Create")) + "</button>" +
                '<button type="button" class="azce-btn" id="azcePkCancel">' + escHtml(T("Отмена", "Cancel")) + "</button>" +
              "</form>";
          }

          bodyEl.innerHTML =
            '<div class="azce-toolbar">' +
              '<label class="azce-check-label">' + escHtml(T("Текущий пак:", "Current pack:")) +
                ' <select class="azce-select is-mono" id="azcePackCurrent" style="max-width:255px">' + buildPackSelectOptionsHtml() + "</select>" +
              "</label>" +
              (curPackObj
                ? ('<button type="button" class="azce-btn" id="azcePackEditMis" title="' + escHtml(T("Открыть файл пака в редакторе", "Open pack file in editor")) + '">✎ ' + escHtml(curPackObj.file) + "</button>")
                : "") +
              '<button type="button" class="azce-btn" id="azcePackCreateBtn" title="' + escHtml(T("Создать новый pack_NNN.mis", "Create a new pack_NNN.mis")) + '">+ ' + escHtml(T("Пак", "Pack")) + "</button>" +
              '<label class="azce-check-label" title="' + escHtml(T("Показать замки из всех паков", "Show castles from all packs")) + '">' +
                '<input type="checkbox" id="azcePackShowAll"' + (ui.packShowAll ? " checked" : "") + "> " + escHtml(T("Все паки", "All packs")) +
              "</label>" +
              '<input type="search" class="azce-input is-mono" id="azcePackSearch" style="width:140px" value="' + escHtml(ui.packQuery) + '" placeholder="' + escHtml(T("Фильтр ID...", "Filter ID...")) + '">' +
              '<div class="azce-combo-cell" id="azcePackNewWrap" style="width:175px">' +
                '<input type="text" class="azce-input is-mono" id="azcePackNewId" autocomplete="off" spellcheck="false" style="width:100%" value="' + escHtml(ui.packNewId) + '" placeholder="ID Castle">' +
                '<button type="button" class="azce-combo-btn" id="azcePackNewDrop" tabindex="-1" title="' + escHtml(T("Список замков", "Castle list")) + '">▾</button>' +
              "</div>" +
              '<button type="button" class="azce-btn is-primary" id="azcePackAdd">+ ' + escHtml(T("Добавить", "Add")) + "</button>" +
            "</div>" +
            createPackHtml +
            '<div class="azce-scroll" id="azcePackTableWrap"></div>';

          var wrap = bodyEl.querySelector("#azcePackTableWrap");
          var visiblePackIndices = [];

          function renderPackRows(flashIdx, flashClass) {
            packs = discoverPacksList();
            var q = ui.packQuery.trim().toLowerCase();
            var freq = {};
            for (var i = 0; i < doc.levels.length; i++) {
              var k = doc.levels[i].id || "";
              freq[k] = (freq[k] || 0) + 1;
            }

            var vis = [];
            var hiddenOtherCount = 0;
            for (var idx = 0; idx < doc.levels.length; idx++) {
              var item = doc.levels[idx];
              var idStr = item.id || "";
              if (q && idStr.toLowerCase().indexOf(q) === -1) continue;
              var owners = findOwnerPackIndices(idStr);
              var inSelectedPack = owners.indexOf(doc.currentPack) !== -1;
              var unassigned = owners.length === 0;
              if (!ui.packShowAll && packs.length > 0 && !inSelectedPack && !unassigned) {
                hiddenOtherCount++;
                continue;
              }
              vis.push({ idx: idx, item: item, owners: owners });
            }
            visiblePackIndices = vis.map(function (v) { return v.idx; });

            if (!vis.length) {
              var emptyText = hiddenOtherCount > 0
                ? T("В этом паке нет открытых замков (скрыто из других паков: " + hiddenOtherCount + ")", "No unlocked castles in this pack (" + hiddenOtherCount + " in other packs)")
                : T("Список открытых замков пуст", "Unlocked castle list is empty");
              wrap.innerHTML =
                '<div class="azce-empty">' +
                  "<span>" + escHtml(emptyText) + "</span>" +
                  (hiddenOtherCount > 0
                    ? ('<button type="button" class="azce-btn" id="azcePackShowAllQuick">' + escHtml(T("Показать все паки", "Show all packs")) + "</button>")
                    : "") +
                "</div>";
              var quickAll = wrap.querySelector("#azcePackShowAllQuick");
              if (quickAll) quickAll.addEventListener("click", function () {
                ui.packShowAll = true;
                var cb = bodyEl.querySelector("#azcePackShowAll");
                if (cb) cb.checked = true;
                renderPackRows();
              });
              return;
            }

            var rows = [];
            for (var v = 0; v < vis.length; v++) {
              var rowIdx = vis[v].idx;
              var ent = vis[v].item;
              var ownersList = vis[v].owners;
              var primaryOwner = ownersList.indexOf(doc.currentPack) !== -1
                ? doc.currentPack
                : (ownersList.length ? ownersList[0] : -1);
              var isDup = ent.id && freq[ent.id] > 1;
              var bLen = encodeCp1251(ent.id || "").length;

              var packOpts = "";
              if (primaryOwner === -1) {
                packOpts += '<option value="-1" selected>' + escHtml(T("— не в паке", "— unassigned")) + "</option>";
              }
              for (var p = 0; p < packs.length; p++) {
                packOpts += '<option value="' + p + '"' + (primaryOwner === p ? " selected" : "") + ">" +
                  escHtml("#" + p + " · " + (packs[p].name || packs[p].file)) +
                "</option>";
              }

              var cls = [];
              if (isDup) cls.push("is-dup");
              if (ui.activePackIdx === rowIdx) cls.push("is-active-row");
              if (flashIdx === rowIdx && flashClass) cls.push(flashClass);

              rows.push(
                '<tr data-idx="' + rowIdx + '" data-vpos="' + v + '"' + (cls.length ? (' class="' + cls.join(" ") + '"') : "") + ">" +
                  '<td class="azce-cell-idx">' + rowIdx + "</td>" +
                  "<td>" +
                    '<div class="azce-combo-cell">' +
                      '<input type="text" class="azce-cell-input" maxlength="255" autocomplete="off" spellcheck="false" data-pack-id="1" value="' + escHtml(ent.id) + '" placeholder="ID Castle">' +
                      '<button type="button" class="azce-combo-btn" data-packid-drop="1" tabindex="-1" title="' + escHtml(T("Выбрать ID замка", "Choose castle ID")) + '">▾</button>' +
                    "</div>" +
                  "</td>" +
                  '<td style="width:195px">' +
                    '<select class="azce-cell-select is-mono" data-pack-move="1" data-prev-pack="' + primaryOwner + '" title="' +
                      escHtml(T("Пак (из pack_*.mis → $new_menu). Выбор переносит замок в другой пак.", "Pack (from pack_*.mis → $new_menu). Changing moves the castle to another pack.")) + '">' +
                      packOpts +
                    "</select>" +
                  "</td>" +
                  '<td class="azce-cell-hint" style="width:86px">' +
                    '<span data-blen="1">' + bLen + "/255</span>" +
                    (isDup ? ' <span class="azce-pill is-edit">DUP</span>' : "") +
                  "</td>" +
                  '<td style="width:82px"><div class="azce-row-ops">' +
                    '<button type="button" class="azce-btn azce-btn-icon" data-op="up" title="' + escHtml(T("Вверх", "Move up")) + '"' + (v === 0 ? " disabled" : "") + ">↑</button>" +
                    '<button type="button" class="azce-btn azce-btn-icon" data-op="dn" title="' + escHtml(T("Вниз", "Move down")) + '"' + (v === vis.length - 1 ? " disabled" : "") + ">↓</button>" +
                    '<button type="button" class="azce-btn azce-btn-icon is-danger" data-op="del" title="' + escHtml(T("Удалить (Ctrl+Z — вернуть)", "Delete (Ctrl+Z to undo)")) + '">✕</button>' +
                  "</div></td>" +
                "</tr>"
              );
            }

            wrap.innerHTML =
              '<table class="azce-table">' +
                "<thead><tr>" +
                  '<th style="text-align:right;width:36px">#</th>' +
                  "<th>ID Castles</th>" +
                  "<th>" + escHtml(T("Пак (.mis)", "Pack (.mis)")) + "</th>" +
                  "<th>" + escHtml(T("Длина", "Bytes")) + "</th>" +
                  "<th></th>" +
                "</tr></thead>" +
                "<tbody>" + rows.join("") + "</tbody>" +
              "</table>";
          }

          function movePackRow(vpos, op, sourceBtn) {
            var targetPos = op === "up" ? (vpos - 1) : (vpos + 1);
            if (targetPos < 0 || targetPos >= visiblePackIndices.length) return;
            var fromIdx = visiblePackIndices[vpos];
            var toIdx = visiblePackIndices[targetPos];
            var oldBtnRect = sourceBtn ? sourceBtn.getBoundingClientRect() : null;
            var oldScrollTop = wrap.scrollTop;

            flushUndoCoalesce();
            pushUndo("");
            var tmp = doc.levels[toIdx];
            doc.levels[toIdx] = doc.levels[fromIdx];
            doc.levels[fromIdx] = tmp;
            ui.activePackIdx = toIdx;

            setDirty(true);
            renderPackRows(toIdx, "is-moved");
            wrap.scrollTop = oldScrollTop;

            var newRow = wrap.querySelector('tr[data-idx="' + toIdx + '"]');
            if (newRow) {
              var newBtn = newRow.querySelector('button[data-op="' + op + '"]');
              if (oldBtnRect && newBtn) {
                var deltaY = newBtn.getBoundingClientRect().top - oldBtnRect.top;
                if (Math.abs(deltaY) > 0.5) wrap.scrollTop = oldScrollTop + deltaY;
              }
              var focusBtn = (newBtn && !newBtn.disabled)
                ? newBtn
                : newRow.querySelector('button[data-op="' + (op === "up" ? "dn" : "up") + '"]');
              if (focusBtn && !focusBtn.disabled) {
                try { focusBtn.focus({ preventScroll: true }); } catch (_) {}
              }
            }
          }

          renderPackRows();

          var curSel = bodyEl.querySelector("#azcePackCurrent");
          if (curSel) {
            curSel.addEventListener("change", function () {
              var v = parseInt(this.value, 10);
              var nextPack = Number.isFinite(v) && v >= 0 ? (v >>> 0) : 0;
              if (nextPack === doc.currentPack) return;
              flushUndoCoalesce();
              pushUndo("");
              doc.currentPack = nextPack;
              setDirty(true);
              renderAll();
            });
          }

          var bEditMis = bodyEl.querySelector("#azcePackEditMis");
          if (bEditMis && curPackObj) {
            bEditMis.addEventListener("click", function () {
              if (curPackObj.source === "project" && curPackObj.projectPath && win.AzIde && typeof win.AzIde.openFile === "function") {
                win.AzIde.openFile(curPackObj.projectPath);
              } else if (win.AzIde && typeof win.AzIde.openGameFile === "function") {
                win.AzIde.openGameFile(curPackObj.file);
              }
            });
          }

          var bCreatePack = bodyEl.querySelector("#azcePackCreateBtn");
          if (bCreatePack) {
            bCreatePack.addEventListener("click", function () {
              ui.packCreateOpen = !ui.packCreateOpen;
              if (ui.packCreateOpen && win.AzPackCodec && typeof win.AzPackCodec.nextPackSuggestion === "function") {
                var sug = win.AzPackCodec.nextPackSuggestion(discoverPacksList());
                ui.packNewFile = sug.file;
                ui.packNewNumId = sug.id;
                ui.packNewName = sug.name;
                ui.packNewMenu = sug.new_menu;
                ui.packNewPreview = sug.preview;
                ui.packNewCreateMenu = true;
              }
              renderAll();
              var nInp = root.querySelector("#azcePkName");
              if (nInp) { nInp.focus(); nInp.select(); }
            });
          }

          var pkForm = bodyEl.querySelector("#azcePackCreateForm");
          if (pkForm) {
            var pkCan = bodyEl.querySelector("#azcePkCancel");
            if (pkCan) pkCan.addEventListener("click", function () { ui.packCreateOpen = false; renderAll(); });
            pkForm.addEventListener("submit", function (ev) {
              ev.preventDefault();
              if (!win.AzPackCodec || typeof win.AzPackCodec.createNewPack !== "function") return;
              var res = win.AzPackCodec.createNewPack(win, {
                file: (bodyEl.querySelector("#azcePkFile").value || "").trim(),
                id: parseInt(bodyEl.querySelector("#azcePkId").value, 10) || 1,
                name: (bodyEl.querySelector("#azcePkName").value || "").trim(),
                new_menu: (bodyEl.querySelector("#azcePkMenu").value || "").trim(),
                preview: ui.packNewPreview || "textures/menu/newgame.jpg",
                createMenu: !!bodyEl.querySelector("#azcePkMakeMenu").checked,
                source: ctx.source
              });
              if (!res.ok) {
                if (typeof ctx.notify === "function") ctx.notify(T("Ошибка создания пака", "Failed to create pack"), res.error, "err");
                return;
              }
              ui.packCreateOpen = false;
              if (typeof ctx.notify === "function") {
                ctx.notify(T("Пак создан", "Pack created"), res.file + (res.menuCreated ? (" + " + res.menuFile) : ""), "ok");
              }
              var done = function () { renderAll(); };
              if (res.promise) res.promise.then(done);
              else done();
            });
          }

          var cbAll = bodyEl.querySelector("#azcePackShowAll");
          if (cbAll) cbAll.addEventListener("change", function () {
            ui.packShowAll = !!this.checked;
            renderPackRows();
          });

          bodyEl.querySelector("#azcePackSearch").addEventListener("input", function () {
            ui.packQuery = this.value;
            renderPackRows();
          });

          var newInp = bodyEl.querySelector("#azcePackNewId");
          var newWrap = bodyEl.querySelector("#azcePackNewWrap");
          var newDrop = bodyEl.querySelector("#azcePackNewDrop");

          function addPackEntry() {
            var val = newInp.value.trim();
            if (!val) val = "ID_CASTLE_NEW";
            flushUndoCoalesce();
            pushUndo("");
            doc.levels.push({ id: val, _raw: null, _dirty: true });
            var newIdx = doc.levels.length - 1;
            ui.packNewId = "";
            ui.activePackIdx = newIdx;
            newInp.value = "";
            closeComboPop();
            setDirty(true);
            updateHeaderStats();
            renderPackRows(newIdx, "is-added");
            var newTr = wrap.querySelector('tr[data-idx="' + newIdx + '"]');
            if (newTr) {
              wrap.scrollTop = wrap.scrollHeight;
              try { newTr.scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch (_) {}
            }
          }

          function openNewIdPop(filterTyped) {
            var items = buildCastleIdSuggestions(filterTyped ? newInp.value : "");
            openComboPop(newWrap, items, newInp.value, function (chosen) {
              newInp.value = chosen.value;
              ui.packNewId = chosen.value;
            });
          }

          newInp.addEventListener("input", function () {
            ui.packNewId = this.value;
            openNewIdPop(true);
          });
          newInp.addEventListener("focus", function () { openNewIdPop(false); });
          newInp.addEventListener("keydown", function (ev) {
            if (handleComboNavKey(ev)) return;
            if (ev.key === "Enter") { ev.preventDefault(); addPackEntry(); }
          });
          if (newDrop) newDrop.addEventListener("mousedown", function (ev) {
            ev.preventDefault();
            if (popEl && popState && popState.anchor === newWrap) closeComboPop();
            else { newInp.focus(); openNewIdPop(false); }
          });
          bodyEl.querySelector("#azcePackAdd").addEventListener("click", addPackEntry);

          wrap.addEventListener("scroll", function () {
            if (popEl && popState && popState.anchor !== newWrap) closeComboPop();
          }, { passive: true });

          wrap.addEventListener("input", function (ev) {
            var el = ev.target;
            if (!el.getAttribute("data-pack-id")) return;
            var tr = el.closest("tr[data-idx]");
            if (!tr) return;
            var idx = parseInt(tr.getAttribute("data-idx"), 10);
            var item = doc.levels[idx];
            if (!item) return;
            pushUndo("pack:" + idx);
            item.id = el.value;
            item._dirty = true;
            var bEl = tr.querySelector("[data-blen]");
            if (bEl) bEl.textContent = encodeCp1251(item.id).length + "/255";
            var cell = el.closest(".azce-combo-cell") || el;
            openComboPop(cell, buildCastleIdSuggestions(el.value), el.value, function (chosen) {
              flushUndoCoalesce();
              pushUndo("");
              item.id = chosen.value;
              item._dirty = true;
              el.value = chosen.value;
              if (bEl) bEl.textContent = encodeCp1251(item.id).length + "/255";
              setDirty(true);
              renderPackRows();
            });
            setDirty(true);
          });

          wrap.addEventListener("focusout", function () { flushUndoCoalesce(); });

          wrap.addEventListener("keydown", function (ev) {
            if (handleComboNavKey(ev)) return;
          });

          wrap.addEventListener("change", function (ev) {
            var sel = ev.target;
            if (!sel || !sel.getAttribute("data-pack-move")) return;
            var tr = sel.closest("tr[data-idx]");
            if (!tr) return;
            var idx = parseInt(tr.getAttribute("data-idx"), 10);
            var item = doc.levels[idx];
            if (!item) return;
            var prevPack = parseInt(sel.getAttribute("data-prev-pack"), 10);
            var nextPack = parseInt(sel.value, 10);
            if (!Number.isFinite(nextPack) || nextPack < 0 || nextPack === prevPack) return;
            if (!win.AzPackCodec || typeof win.AzPackCodec.moveCastleBetweenPacks !== "function") return;
            var res = win.AzPackCodec.moveCastleBetweenPacks(win, item.id, prevPack, nextPack);
            if (!res.ok) {
              sel.value = String(prevPack);
              if (typeof ctx.notify === "function") {
                ctx.notify(
                  T("Не удалось перенести замок", "Failed to move castle"),
                  res.sameMenu
                    ? T("Оба пака используют один и тот же $new_menu (" + res.error.replace(/^.*\(([^)]+)\).*$/, "$1") + "). Задай отдельный файл меню в редакторе пака.", res.error)
                    : res.error,
                  "warn"
                );
              }
              return;
            }
            var oldScroll = wrap.scrollTop;
            if (typeof ctx.notify === "function") {
              var route = res.fromFile ? (res.fromFile + " → " + res.toFile) : ("→ " + res.toFile);
              ctx.notify(T("Замок перенесён в пак", "Castle moved to pack"), item.id + " (" + route + ")", "ok");
            }
            renderPackRows();
            updateHeaderStats();
            wrap.scrollTop = oldScroll;
          });

          wrap.addEventListener("click", function (ev) {
            var dropBtn = ev.target.closest("button[data-packid-drop]");
            if (dropBtn) {
              ev.preventDefault();
              var cell = dropBtn.closest(".azce-combo-cell");
              var inp = cell && cell.querySelector("input[data-pack-id]");
              var trD = dropBtn.closest("tr[data-idx]");
              if (inp && trD) {
                if (popEl && popState && popState.anchor === cell) {
                  closeComboPop();
                } else {
                  var rIdx = parseInt(trD.getAttribute("data-idx"), 10);
                  inp.focus();
                  openComboPop(cell, buildCastleIdSuggestions(""), inp.value, function (chosen) {
                    var it = doc.levels[rIdx];
                    if (!it) return;
                    flushUndoCoalesce();
                    pushUndo("");
                    it.id = chosen.value;
                    it._dirty = true;
                    setDirty(true);
                    renderPackRows();
                  });
                }
              }
              return;
            }
            var btn = ev.target.closest("button[data-op]");
            if (!btn) return;
            var tr = btn.closest("tr[data-idx]");
            if (!tr) return;
            var idx = parseInt(tr.getAttribute("data-idx"), 10);
            var vpos = parseInt(tr.getAttribute("data-vpos"), 10);
            var op = btn.getAttribute("data-op");
            if (op === "del") {
              var oldScroll = wrap.scrollTop;
              flushUndoCoalesce();
              pushUndo("");
              doc.levels.splice(idx, 1);
              if (ui.activePackIdx === idx) ui.activePackIdx = -1;
              setDirty(true);
              updateHeaderStats();
              renderPackRows();
              wrap.scrollTop = oldScroll;
              try { box.focus({ preventScroll: true }); } catch (_) {}
            } else if (op === "up" || op === "dn") {
              movePackRow(vpos, op, btn);
            }
          });
        }

        /* ----- 3. saves/saveNNN.sav Editor ----- */
        function renderSavePane(bodyEl) {
          var isHeaderOnly = doc.bodyRaw.length === 0;
          var capLen = encodeCp1251(doc.caption || "").length;
          var lvlLen = encodeCp1251(doc.headerLevel || "").length;

          var hdrStringsHtml = "";
          if (doc.headerStrings && doc.headerStrings.length) {
            hdrStringsHtml =
              '<div style="margin-top:8px">' +
                '<div class="azce-label" style="margin-bottom:3px">' + escHtml(T("Найденные строки в хвосте заголовка", "Detected strings in header tail")) + " <span>0x0148..0x076F</span></div>" +
                '<div class="azce-strings-list">' +
                  doc.headerStrings.map(function (st) {
                    return '<button type="button" class="azce-str-tag" data-jump-hex="' + st.offset + '">' +
                      '<span class="azce-str-off">0x' + st.offset.toString(16).toUpperCase() + "</span>" +
                      escHtml(st.text) +
                    "</button>";
                  }).join("") +
                "</div>" +
              "</div>";
          }

          var bodyBlockHtml;
          if (isHeaderOnly) {
            bodyBlockHtml =
              '<div class="azce-notice is-warn">' +
                "<span>" + escHtml(T("Незавершённое сохранение: в файле есть только заголовок 0x770 байт, тело уровня отсутствует.", "Incomplete save: file holds only the 0x770 header with no level body.")) + "</span>" +
              "</div>";
          } else {
            var opaqueBytes = Math.max(0, doc.bodyRaw.length - (doc.hasCursor ? (SAVE_LEVEL_SIZE + SAVE_CURSOR_SIZE) : (doc.hasBodyLevel ? SAVE_LEVEL_SIZE : 0)));
            bodyBlockHtml =
              '<div class="azce-form-grid">' +
                (doc.hasBodyLevel
                  ? ('<div class="azce-field is-wide">' +
                      '<label class="azce-label">' + escHtml(T("Скрипт уровня (секция уровня)", "Level script (level section)")) + ' <code>0x0770 · char[256]</code></label>' +
                      '<input type="text" class="azce-input is-mono" id="azceSaveBodyLevel" maxlength="255" value="' + escHtml(doc.bodyLevel) + '">' +
                    "</div>")
                  : "") +
                (doc.hasCursor
                  ? ('<div class="azce-field">' +
                      '<label class="azce-label">' + escHtml(T("Курсор лабиринта X", "Maze cursor X")) + ' <code>0x0870 · int32</code></label>' +
                      '<input type="number" step="1" class="azce-input is-mono" id="azceSaveCurX" value="' + escHtml(doc.cursorX) + '">' +
                    "</div>" +
                    '<div class="azce-field">' +
                      '<label class="azce-label">' + escHtml(T("Курсор лабиринта Y", "Maze cursor Y")) + ' <code>0x0874 · int32</code></label>' +
                      '<input type="number" step="1" class="azce-input is-mono" id="azceSaveCurY" value="' + escHtml(doc.cursorY) + '">' +
                    "</div>")
                  : "") +
              "</div>" +
              '<div class="azce-kv-grid">' +
                '<div class="azce-kv"><span class="azce-kv-k">' + escHtml(T("Размер тела", "Body size")) + '</span><span class="azce-kv-v">' + escHtml(fmtBytes(doc.bodyRaw.length)) + "</span></div>" +
                '<div class="azce-kv"><span class="azce-kv-k">' + escHtml(T("Комнаты / игрок / стат.", "Rooms / player / stats")) + '</span><span class="azce-kv-v">' + escHtml(fmtBytes(opaqueBytes)) + "</span></div>" +
              "</div>" +
              '<div class="azce-notice" style="margin-top:8px">' +
                "<span>" + escHtml(T("Секции комнат, состояние игрока и статистика (0x58 Б) зависят от загруженного уровня и при сохранении остаются побайтово нетронутыми.", "Room records, player state, and level statistics (0x58 B) depend on the live level layout and are preserved byte-for-byte on save.")) + "</span>" +
                '<button type="button" class="azce-btn" data-jump-hex="' + SAVE_HEADER_SIZE + '">Hex 0x0770</button>' +
              "</div>";
          }

          var lcRowsHtml = doc.levelChanges.map(function (r, idx) {
            return (
              '<tr data-lc="' + idx + '">' +
                '<td class="azce-cell-idx">' + idx + "</td>" +
                '<td><input type="text" class="azce-cell-input" data-lcf="owner" value="' + escHtml(r.owner) + '" placeholder="mod.id"></td>' +
                '<td><input type="text" class="azce-cell-input" data-lcf="level" value="' + escHtml(r.level) + '" placeholder="levels/..."></td>' +
                '<td><input type="text" class="azce-cell-input" data-lcf="name" value="' + escHtml(r.name) + '" placeholder="flag"></td>' +
                '<td style="width:92px"><input type="number" step="1" class="azce-cell-input is-num" data-lcf="value" value="' + escHtml(r.value) + '"></td>' +
                '<td style="width:32px"><button type="button" class="azce-btn azce-btn-icon is-danger" data-lcdel="' + idx + '">✕</button></td>' +
              "</tr>"
            );
          }).join("");

          var lcBodyHtml = doc.levelChanges.length
            ? ('<table class="azce-table">' +
                "<thead><tr>" +
                  '<th style="width:32px;text-align:right">#</th>' +
                  "<th>Mod ID</th>" +
                  "<th>" + escHtml(T("Уровень", "Level")) + "</th>" +
                  "<th>" + escHtml(T("Ключ", "Key")) + "</th>" +
                  '<th style="text-align:right">' + escHtml(T("Значение", "Value")) + "</th>" +
                  "<th></th>" +
                "</tr></thead>" +
                "<tbody>" + lcRowsHtml + "</tbody>" +
              "</table>")
            : ('<div class="azce-notice"><span>' + escHtml(T("Записей azforge.levelchanges нет.", "No azforge.levelchanges entries.")) + "</span></div>");

          var modSecHtml = doc.modSections.length
            ? ('<div class="azce-mod-list">' + doc.modSections.map(function (sec, idx) {
                var open = ui.expandedModIdx === idx;
                return (
                  '<div class="azce-mod-row" data-ms="' + idx + '">' +
                    '<div class="azce-mod-row-top">' +
                      '<div style="display:flex;align-items:center;gap:6px;flex:1 1 180px;min-width:0">' +
                        '<input type="text" class="azce-input is-mono" data-msid="' + idx + '" maxlength="63" style="flex:1;min-width:120px" value="' + escHtml(sec.id) + '">' +
                        '<span class="azce-pill">' + escHtml(fmtBytes(sec.data.length)) + "</span>" +
                      "</div>" +
                      '<div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">' +
                        '<button type="button" class="azce-btn" data-msop="hex" data-msidx="' + idx + '">' + (open ? "▾ Hex" : "▸ Hex") + "</button>" +
                        '<button type="button" class="azce-btn" data-msop="exp" data-msidx="' + idx + '">↓ .bin</button>' +
                        '<button type="button" class="azce-btn" data-msop="rep" data-msidx="' + idx + '">' + escHtml(T("Заменить...", "Replace...")) + "</button>" +
                        '<button type="button" class="azce-btn azce-btn-icon is-danger" data-msop="del" data-msidx="' + idx + '">✕</button>' +
                      "</div>" +
                    "</div>" +
                    (open ? ('<div class="azce-mod-hex">' + formatHexPage(sec.data, 0, Math.min(sec.data.length, 512)) + "</div>") : "") +
                  "</div>"
                );
              }).join("") + "</div>")
            : ('<div class="azce-notice"><span>' + escHtml(T("Дополнительных бинарных секций модов нет.", "No extra mod binary sections.")) + "</span></div>");

          bodyEl.innerHTML =
            '<div class="azce-scroll">' +
              '<div class="azce-section">' +
                '<div class="azce-section-head">' +
                  '<span class="azce-section-title">' + escHtml(T("Заголовок слота (ASF · 0x770 байт)", "Save slot header (ASF · 0x770 bytes)")) + "</span>" +
                  '<button type="button" class="azce-btn" data-jump-hex="0">Hex 0x0000</button>' +
                "</div>" +
                '<div class="azce-form-grid">' +
                  '<div class="azce-field">' +
                    '<label class="azce-label">' + escHtml(T("Подпись (CP1251)", "Caption (CP1251)")) + ' <code id="azceCapLen">0x03 · ' + capLen + '/64</code></label>' +
                    '<input type="text" class="azce-input" id="azceSaveCaption" maxlength="64" value="' + escHtml(doc.caption) + '">' +
                  "</div>" +
                  '<div class="azce-field">' +
                    '<label class="azce-label">' + escHtml(T("Версия формата", "Format version")) + " <code>0x44 · uint32</code></label>" +
                    '<input type="number" min="0" step="1" class="azce-input is-mono" id="azceSaveVersion" value="' + escHtml(doc.version) + '">' +
                  "</div>" +
                  '<div class="azce-field is-wide">' +
                    '<label class="azce-label">' +
                      "<span>" + escHtml(T("Скрипт уровня (заголовок)", "Level script (header)")) + "</span>" +
                      '<span style="display:inline-flex;align-items:center;gap:8px">' +
                        (doc.hasBodyLevel
                          ? ('<label class="azce-check-label"><input type="checkbox" id="azceSaveSyncLvl"' + (ui.syncSaveLevel ? " checked" : "") + "> " + escHtml(T("Синхр. с 0x0770", "Sync with 0x0770")) + "</label>")
                          : "") +
                        '<code id="azceLvlLen">0x48 · ' + lvlLen + "/255</code>" +
                      "</span>" +
                    "</label>" +
                    '<input type="text" class="azce-input is-mono" id="azceSaveHdrLevel" maxlength="255" value="' + escHtml(doc.headerLevel) + '">' +
                  "</div>" +
                "</div>" +
                hdrStringsHtml +
              "</div>" +
              '<div class="azce-section">' +
                '<div class="azce-section-head">' +
                  '<span class="azce-section-title">' + escHtml(T("Тело уровня", "Level body")) + "</span>" +
                "</div>" +
                bodyBlockHtml +
              "</div>" +
              '<div class="azce-section">' +
                '<div class="azce-section-head">' +
                  '<span class="azce-section-title">AMODSAVE · azforge.levelchanges</span>' +
                  '<button type="button" class="azce-btn is-primary" id="azceLcAdd">+ ' + escHtml(T("Флаг", "Add flag")) + "</button>" +
                "</div>" +
                lcBodyHtml +
              "</div>" +
              '<div class="azce-section">' +
                '<div class="azce-section-head">' +
                  '<span class="azce-section-title">' + escHtml(T("AMODSAVE · Бинарные секции модов", "AMODSAVE · Mod binary sections")) + "</span>" +
                  '<button type="button" class="azce-btn" id="azceMsAdd">+ ' + escHtml(T("Загрузить .bin...", "Import .bin...")) + "</button>" +
                "</div>" +
                modSecHtml +
                '<input type="file" id="azceMsFileInp" hidden>' +
              "</div>" +
            "</div>";

          var capInp = bodyEl.querySelector("#azceSaveCaption");
          if (capInp) capInp.addEventListener("input", function () {
            pushUndo("save:cap");
            doc.caption = this.value;
            doc._captionDirty = true;
            var cl = bodyEl.querySelector("#azceCapLen");
            if (cl) cl.textContent = "0x03 · " + encodeCp1251(doc.caption).length + "/64";
            setDirty(true);
          });
          var verInp = bodyEl.querySelector("#azceSaveVersion");
          if (verInp) verInp.addEventListener("input", function () {
            pushUndo("save:ver");
            var v = parseInt(this.value, 10);
            doc.version = Number.isFinite(v) && v >= 0 ? (v >>> 0) : 1;
            doc._versionDirty = true;
            setDirty(true);
          });
          var syncCb = bodyEl.querySelector("#azceSaveSyncLvl");
          if (syncCb) syncCb.addEventListener("change", function () { ui.syncSaveLevel = !!this.checked; });
          var hLvl = bodyEl.querySelector("#azceSaveHdrLevel");
          var bLvl = bodyEl.querySelector("#azceSaveBodyLevel");
          if (hLvl) hLvl.addEventListener("input", function () {
            pushUndo("save:hlvl");
            doc.headerLevel = this.value;
            doc._headerLevelDirty = true;
            var ll = bodyEl.querySelector("#azceLvlLen");
            if (ll) ll.textContent = "0x48 · " + encodeCp1251(doc.headerLevel).length + "/255";
            if (ui.syncSaveLevel && doc.hasBodyLevel) {
              doc.bodyLevel = this.value;
              doc._bodyLevelDirty = true;
              if (bLvl) bLvl.value = this.value;
            }
            setDirty(true);
          });
          if (bLvl) bLvl.addEventListener("input", function () {
            pushUndo("save:blvl");
            doc.bodyLevel = this.value;
            doc._bodyLevelDirty = true;
            setDirty(true);
          });
          var cx = bodyEl.querySelector("#azceSaveCurX");
          var cy = bodyEl.querySelector("#azceSaveCurY");
          if (cx) cx.addEventListener("input", function () {
            pushUndo("save:cx");
            var v = parseInt(this.value, 10);
            doc.cursorX = Number.isFinite(v) ? (v | 0) : 0;
            doc._cursorDirty = true;
            setDirty(true);
          });
          if (cy) cy.addEventListener("input", function () {
            pushUndo("save:cy");
            var v = parseInt(this.value, 10);
            doc.cursorY = Number.isFinite(v) ? (v | 0) : 0;
            doc._cursorDirty = true;
            setDirty(true);
          });

          var lcAdd = bodyEl.querySelector("#azceLcAdd");
          if (lcAdd) lcAdd.addEventListener("click", function () {
            flushUndoCoalesce();
            pushUndo("");
            doc.levelChanges.push({
              owner: "my.mod",
              level: doc.headerLevel || STANDARD_SCORE_LEVELS[0],
              name: "flag",
              value: 1
            });
            doc._trailerDirty = true;
            ui.dirty = true;
            renderAll();
          });

          var lcInputs = bodyEl.querySelectorAll("[data-lcf]");
          for (var i = 0; i < lcInputs.length; i++) {
            lcInputs[i].addEventListener("input", function () {
              var tr = this.closest("tr[data-lc]");
              if (!tr) return;
              var idx = parseInt(tr.getAttribute("data-lc"), 10);
              var row = doc.levelChanges[idx];
              if (!row) return;
              var f = this.getAttribute("data-lcf");
              pushUndo("lc:" + idx + ":" + f);
              if (f === "value") {
                var n = parseInt(this.value, 10);
                row.value = Number.isFinite(n) ? (n | 0) : 0;
              } else {
                row[f] = this.value;
              }
              doc._trailerDirty = true;
              setDirty(true);
            });
          }
          var lcDels = bodyEl.querySelectorAll("[data-lcdel]");
          for (var d = 0; d < lcDels.length; d++) {
            lcDels[d].addEventListener("click", function () {
              flushUndoCoalesce();
              pushUndo("");
              var idx = parseInt(this.getAttribute("data-lcdel"), 10);
              doc.levelChanges.splice(idx, 1);
              doc._trailerDirty = true;
              ui.dirty = true;
              renderAll();
            });
          }

          var fileInp = bodyEl.querySelector("#azceMsFileInp");
          var pendingMsTarget = -1;
          if (fileInp) {
            fileInp.addEventListener("change", function () {
              var f = fileInp.files && fileInp.files[0];
              if (!f) return;
              if (f.size > 0x100000) {
                if (ctx.notify) ctx.notify(T("Секция больше 1 MB", "Section exceeds 1 MB"), fmtBytes(f.size), "err");
                return;
              }
              f.arrayBuffer().then(function (ab) {
                flushUndoCoalesce();
                pushUndo("");
                var u8 = new Uint8Array(ab);
                if (pendingMsTarget >= 0 && doc.modSections[pendingMsTarget]) {
                  doc.modSections[pendingMsTarget].data = u8;
                } else {
                  var baseId = f.name.replace(/\.[^.]+$/, "").slice(0, 63) || "custom.mod";
                  doc.modSections.push({ id: baseId, data: u8, _rawId: null, _idDirty: true });
                }
                doc._trailerDirty = true;
                ui.dirty = true;
                renderAll();
              });
            });
          }

          var msAdd = bodyEl.querySelector("#azceMsAdd");
          if (msAdd && fileInp) msAdd.addEventListener("click", function () {
            pendingMsTarget = -1;
            fileInp.value = "";
            fileInp.click();
          });

          var msIdInputs = bodyEl.querySelectorAll("[data-msid]");
          for (var m = 0; m < msIdInputs.length; m++) {
            msIdInputs[m].addEventListener("input", function () {
              var idx = parseInt(this.getAttribute("data-msid"), 10);
              var sec = doc.modSections[idx];
              if (!sec) return;
              pushUndo("ms:" + idx);
              sec.id = this.value;
              sec._idDirty = true;
              doc._trailerDirty = true;
              setDirty(true);
            });
          }

          var msOps = bodyEl.querySelectorAll("[data-msop]");
          for (var o = 0; o < msOps.length; o++) {
            msOps[o].addEventListener("click", function () {
              var idx = parseInt(this.getAttribute("data-msidx"), 10);
              var op = this.getAttribute("data-msop");
              var sec = doc.modSections[idx];
              if (!sec) return;
              if (op === "hex") {
                ui.expandedModIdx = ui.expandedModIdx === idx ? -1 : idx;
                renderAll();
              } else if (op === "exp") {
                var fname = (sec.id || "section").replace(/[^a-zA-Z0-9._-]+/g, "_") + ".bin";
                if (ctx.onDownload) ctx.onDownload(sec.data, fname);
              } else if (op === "rep" && fileInp) {
                pendingMsTarget = idx;
                fileInp.value = "";
                fileInp.click();
              } else if (op === "del") {
                flushUndoCoalesce();
                pushUndo("");
                doc.modSections.splice(idx, 1);
                if (ui.expandedModIdx === idx) ui.expandedModIdx = -1;
                doc._trailerDirty = true;
                ui.dirty = true;
                renderAll();
              }
            });
          }

          var jHex = bodyEl.querySelectorAll("[data-jump-hex]");
          for (var j = 0; j < jHex.length; j++) {
            jHex[j].addEventListener("click", function () {
              jumpToHex(parseInt(this.getAttribute("data-jump-hex"), 10) || 0);
            });
          }
        }

        function renderAll() {
          closeComboPop();
          var bytes = currentBytes();
          root.innerHTML =
            renderHeaderHtml(bytes.length) +
            '<div class="azce-scroll" id="azceBody" style="display:flex;flex-direction:column;overflow:hidden"></div>';
          wireHeader();
          var bodyEl = root.querySelector("#azceBody");
          if (ui.tab === "hex") {
            renderHexPane(bodyEl, bytes);
          } else if (doc.format === "scores") {
            renderScoresPane(bodyEl);
          } else if (doc.format === "packs") {
            renderPacksPane(bodyEl);
          } else if (doc.format === "save") {
            renderSavePane(bodyEl);
          } else if (doc.format === "empty") {
            renderEmptyPane(bodyEl);
          } else {
            renderHexPane(bodyEl, bytes);
          }
        }

        renderAll();

        return {
          onActivate: function () {
            syncRuntimeNotice();
            if (doc.format === "packs" && ui.tab === "editor" && !ui.packCreateOpen) {
              var prevSc = getScrollContainer();
              var keepScroll = prevSc ? prevSc.scrollTop : 0;
              renderAll();
              var nextSc = getScrollContainer();
              if (nextSc) nextSc.scrollTop = keepScroll;
            }
          },
          onDeactivate: function () {
            closeComboPop();
          },
          onI18n: function () { renderAll(); },
          dispose: function () {
            closeComboPop();
            document.removeEventListener("keydown", onKeyDown);
            document.removeEventListener("mousedown", onDocPointerDown, true);
            win.removeEventListener("az-runtime-state", onRuntimeState);
            if (typeof ctx.onDirtyChange === "function") ctx.onDirtyChange(false);
          }
        };
      }
    });
  }

  return {
    SCORE_HEADER_SIZE: SCORE_HEADER_SIZE,
    SCORE_ENTRY_SIZE: SCORE_ENTRY_SIZE,
    PACKS_HEADER_SIZE: PACKS_HEADER_SIZE,
    PACKS_ENTRY_SIZE: PACKS_ENTRY_SIZE,
    SAVE_HEADER_SIZE: SAVE_HEADER_SIZE,
    STANDARD_PACK_LEVELS: STANDARD_PACK_LEVELS,
    STANDARD_SCORE_LEVELS: STANDARD_SCORE_LEVELS,
    LEVEL_CHANGES_ID: LEVEL_CHANGES_ID,
    decodeCp1251: decodeCp1251,
    encodeCp1251: encodeCp1251,
    formatDuration: formatDuration,
    detectFormat: detectFormat,
    parseScores: parseScores,
    serializeScores: serializeScores,
    createEmptyScores: createEmptyScores,
    parsePacks: parsePacks,
    serializePacks: serializePacks,
    createEmptyPacks: createEmptyPacks,
    parseSaveSlot: parseSaveSlot,
    serializeSaveSlot: serializeSaveSlot,
    unpackLevelChanges: unpackLevelChanges,
    packLevelChanges: packLevelChanges,
    findModTrailer: findModTrailer,
    parseAny: parseAny,
    serializeAny: serializeAny,
    _registerEditor: registerEditor
  };
});
