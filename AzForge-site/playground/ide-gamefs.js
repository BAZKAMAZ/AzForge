/* AzForge Studio — Live Game Resources (MEMFS) Inspector & Real-Time I/O Monitor */
(function () {
  "use strict";

  var $ = function (s, c) { return (c || document).querySelector(s); };
  var T = function (ru, en) { return (window.AF && window.AF.t) ? window.AF.t(ru, en) : en; };

  var MAX_IO_EVENTS = 600;
  var COALESCE_MS = 260;
  var FRESH_MS = 2400;
  var FLUSH_INTERVAL_MS = 180;
  var HEX_PREVIEW_BYTES = 512;
  var MAX_SEARCH_RESULTS = 160;
  var MAX_TEXT_BYTES = 2 * 1024 * 1024;
  var MAX_UPLOAD_BYTES = 32 * 1024 * 1024;

  /* ---------- Path Normalization & Internal Exclusions ---------- */
  function normAbs(raw, cwd) {
    if (typeof raw !== "string") return "";
    var s = raw.replace(/\\/g, "/");
    if (!s) return "";
    if (s.charAt(0) !== "/") {
      var base = (typeof cwd === "string" && cwd) ? cwd.replace(/\\/g, "/") : "/";
      if (base.charAt(base.length - 1) !== "/") base += "/";
      s = base + s;
    }
    var parts = s.split("/");
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p || p === ".") continue;
      if (p === "..") {
        if (out.length) out.pop();
      } else {
        out.push(p);
      }
    }
    return "/" + out.join("/");
  }

  function relOf(absPath) {
    var n = normAbs(absPath, "/");
    return n.charAt(0) === "/" ? n.slice(1) : n;
  }

  function isHiddenSystemPath(absPath) {
    if (!absPath || absPath === "/") return true;
    var low = absPath.toLowerCase();
    if (low === "/dev" || low.indexOf("/dev/") === 0) return true;
    if (low === "/proc" || low.indexOf("/proc/") === 0) return true;
    if (low === "/home" || low.indexOf("/home/") === 0) return true;
    if (low === "/__recomp__" || low.indexOf("/__recomp__/") === 0) return true;
    if (low === "/tmp" || low.indexOf("/tmp/") === 0) return true;
    if (/^\/mod_\d+\.wasm$/.test(low)) return true;
    return false;
  }

  function isModOverlayPath(absPath) {
    var low = absPath.toLowerCase();
    return low === "/mod_files" || low.indexOf("/mod_files/") === 0;
  }

  function modOverlayTargetRel(absPath) {
    var low = absPath.toLowerCase();
    if (low.indexOf("/mod_files/") !== 0) return "";
    return absPath.slice(11);
  }

  function extOf(p) {
    var base = String(p || "").split("/").pop() || "";
    var d = base.lastIndexOf(".");
    return d > 0 ? base.slice(d).toLowerCase() : "";
  }

  function baseName(p) {
    var parts = String(p || "").split("/");
    return parts[parts.length - 1] || p;
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatBytes(n) {
    n = Math.max(0, Number(n) || 0);
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(2) + " MB";
  }

  function formatTime(d) {
    var hh = String(d.getHours()).padStart(2, "0");
    var mm = String(d.getMinutes()).padStart(2, "0");
    var ss = String(d.getSeconds()).padStart(2, "0");
    return hh + ":" + mm + ":" + ss;
  }

  /* ---------- UTF-8 / Windows-1251 Lossless Text Helpers ---------- */
  var utf8Dec = null;
  var cp1251Dec = null;
  var utf8Enc = (typeof TextEncoder !== "undefined") ? new TextEncoder() : null;
  var cp1251Rev = null;

  function buildCp1251Rev() {
    if (cp1251Rev) return cp1251Rev;
    cp1251Rev = {};
    try {
      var dec = new TextDecoder("windows-1251");
      var buf = new Uint8Array(128);
      for (var i = 0; i < 128; i++) buf[i] = 128 + i;
      var s = dec.decode(buf);
      for (var j = 0; j < s.length; j++) {
        var code = s.charCodeAt(j);
        if (code !== 0xFFFD && cp1251Rev[code] === undefined) {
          cp1251Rev[code] = 128 + j;
        }
      }
    } catch (_) {}
    return cp1251Rev;
  }

  function isLikelyBinary(relPath, u8) {
    var ext = extOf(relPath);
    if (ext === ".sav" || ext === ".dat" || ext === ".mmd" || ext === ".azm" || ext === ".room" ||
        ext === ".bmp" || ext === ".png" || ext === ".jpg" || ext === ".jpeg" || ext === ".gif" ||
        ext === ".webp" || ext === ".tga" || ext === ".dds" || ext === ".ico" ||
        ext === ".wav" || ext === ".ogg" || ext === ".mp3" || ext === ".flac" ||
        ext === ".wasm" || ext === ".exe" || ext === ".dll" || ext === ".pack" || ext === ".zip") {
      return true;
    }
    if (u8.byteLength > MAX_TEXT_BYTES) return true;
    if (ext === ".txt" || ext === ".cfg" || ext === ".log" || ext === ".ini" || ext === ".mis" ||
        ext === ".json" || ext === ".xml" || ext === ".h" || ext === ".hpp" ||
        ext === ".c" || ext === ".cpp" || ext === ".ps" || ext === ".vs" || ext === ".lepka") {
      // Still guard against embedded NUL bytes
      var lim = Math.min(u8.length, 4096);
      for (var k = 0; k < lim; k++) {
        if (u8[k] === 0) return true;
      }
      return false;
    }
    var probe = Math.min(u8.length, 4096);
    var ctrl = 0;
    for (var i = 0; i < probe; i++) {
      var b = u8[i];
      if (b === 0) return true;
      if (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 12) ctrl++;
    }
    return probe > 0 && (ctrl / probe) > 0.12;
  }

  function decodeBytesToText(u8) {
    var hasHi = false;
    for (var i = 0; i < u8.length; i++) {
      if (u8[i] >= 0x80) { hasHi = true; break; }
    }
    if (!hasHi) {
      if (!utf8Dec && typeof TextDecoder !== "undefined") utf8Dec = new TextDecoder("utf-8", { fatal: true });
      return { text: utf8Dec ? utf8Dec.decode(u8) : String.fromCharCode.apply(null, u8), encoding: "utf-8" };
    }
    try {
      if (!utf8Dec) utf8Dec = new TextDecoder("utf-8", { fatal: true });
      return { text: utf8Dec.decode(u8), encoding: "utf-8" };
    } catch (_) {}
    try {
      if (!cp1251Dec) cp1251Dec = new TextDecoder("windows-1251");
      return { text: cp1251Dec.decode(u8), encoding: "windows-1251" };
    } catch (_) {}
    var s = "";
    for (var j = 0; j < u8.length; j++) s += String.fromCharCode(u8[j]);
    return { text: s, encoding: "latin1" };
  }

  function encodeTextToBytes(text, encoding) {
    text = String(text == null ? "" : text);
    if (encoding === "windows-1251") {
      var rev = buildCp1251Rev();
      var out = new Uint8Array(text.length);
      for (var i = 0; i < text.length; i++) {
        var cp = text.charCodeAt(i);
        if (cp < 0x80) out[i] = cp;
        else if (rev[cp] !== undefined) out[i] = rev[cp];
        else out[i] = 0x3F; // '?'
      }
      return out;
    }
    if (encoding === "latin1") {
      var outL = new Uint8Array(text.length);
      for (var j = 0; j < text.length; j++) outL[j] = text.charCodeAt(j) & 0xFF;
      return outL;
    }
    return utf8Enc ? utf8Enc.encode(text) : new Uint8Array(0);
  }

  function detectMagicLabel(u8, ext) {
    if (!u8 || u8.length < 2) return ext ? ext.slice(1).toUpperCase() : "BIN";
    var a = u8[0], b = u8[1], c = u8[2] || 0, d = u8[3] || 0;
    if (a === 0x42 && b === 0x4D) return "BMP";
    if (a === 0x89 && b === 0x50 && c === 0x4E && d === 0x47) return "PNG";
    if (a === 0xFF && b === 0xD8 && c === 0xFF) return "JPEG";
    if (a === 0x52 && b === 0x49 && c === 0x46 && d === 0x46) return "RIFF";
    if (a === 0x4F && b === 0x67 && c === 0x67 && d === 0x53) return "OggS";
    if (a === 0x49 && b === 0x44 && c === 0x33) return "ID3/MP3";
    if (a === 0x50 && b === 0x4B && c === 0x03 && d === 0x04) return "PKZIP";
    if (u8.length >= 12 && u8[4] === 0x41 && u8[5] === 0x53 && u8[6] === 0x54 && u8[7] === 0x00) return "AST";
    if (a === 0x50 && b === 0x53 && c === 0x46 && d === 0x00) return "PSF";
    if (u8.length >= 0x770 && a === 0x41 && b === 0x53 && c === 0x46) return "ASF";
    if (u8.length >= 4 && a >= 32 && a < 127 && b >= 32 && b < 127 && c >= 32 && c < 127 && d >= 32 && d < 127) {
      return String.fromCharCode(a, b, c, d).trim() || (ext ? ext.slice(1).toUpperCase() : "BIN");
    }
    return ext ? ext.slice(1).toUpperCase() : "BIN";
  }

  function buildHexDumpHtml(u8, limit) {
    var n = Math.min(u8.length, limit || HEX_PREVIEW_BYTES);
    if (n === 0) return '<div class="gfs-hex-empty">' + escHtml(T("Пустой файл (0 байт)", "Empty file (0 bytes)")) + "</div>";
    var lines = [];
    for (var off = 0; off < n; off += 16) {
      var addr = off.toString(16).toUpperCase().padStart(4, "0");
      var hex = "";
      var ascii = "";
      for (var i = 0; i < 16; i++) {
        if (i === 8) hex += " ";
        if (off + i < n) {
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

  /* ---------- Module State ---------- */
  var state = {
    FS: null,
    attached: false,
    mutedDepth: 0,
    paused: false,
    events: [],
    nextEvId: 1,
    totalEvents: 0,
    writeRev: 0,
    stats: {},          // relLower -> { rel, lastKind, lastAt, reads, writes, creates, deletes, mods, misses, bytesRead, bytesWritten }
    dirActivity: {},    // dirLower -> { lastKind, lastAt, count }
    originals: {},      // rel -> Uint8Array | null (null means created by user in inspector)
    edited: {},         // rel -> true
    protectedOnQuit: {},// relLow -> { rel, bytes } (preserves saves edited while game is running)
    encodings: {},      // rel -> "utf-8" | "windows-1251" | "latin1"
    modOverrides: {},   // relLower -> true (live /mod_files/ contents)
    files: [],          // [{ rel, relLow, size }]
    dirs: {},           // dirRel -> true
    expandedDirs: {},   // dirRel -> true (start collapsed for 1500+ files speed)
    selectedRel: "",
    filter: "all",      // "all" | "active" | "edited" | "mod"
    search: "",
    ioKindFilter: "ALL",// "ALL" | "READ" | "WRITE" | "CREATE" | "DEL" | "MOD" | "MISS"
    ioSearch: "",
    inlineNewOpen: false,
    treeDirty: true,
    treeUiDirty: false,
    ioUiDirty: false,
    flushTimer: null,
    fadeTimer: null,
    onOpenFile: null,
    onFileChanged: null,
    onCopyToResmod: null,
    onNotify: null,
    isTreeVisible: null,
    isIoVisible: null
  };

  function runMuted(fn) {
    state.mutedDepth++;
    try {
      return fn();
    } finally {
      state.mutedDepth--;
    }
  }

  function isMuted() {
    return state.mutedDepth > 0;
  }

  function notify(title, msg, kind) {
    if (typeof state.onNotify === "function") state.onNotify(title, msg, kind);
  }

  function fsStatSafe(path) {
    if (!state.FS) return null;
    return runMuted(function () {
      try { return state.FS.stat(path); } catch (_) { return null; }
    });
  }

  function resolveCwd() {
    try { return (state.FS && typeof state.FS.cwd === "function") ? state.FS.cwd() : "/"; } catch (_) { return "/"; }
  }

  function findCanonicalRel(rel) {
    var low = String(rel || "").toLowerCase();
    for (var i = 0; i < state.files.length; i++) {
      if (state.files[i].relLow === low) return state.files[i].rel;
    }
    return rel;
  }

  /* ---------- Record & Coalesce Live I/O Events ---------- */
  function bubbleDirActivity(rel, kind, now) {
    var slash = rel.lastIndexOf("/");
    while (slash > 0) {
      var dir = rel.slice(0, slash).toLowerCase();
      var slot = state.dirActivity[dir] || (state.dirActivity[dir] = { lastKind: kind, lastAt: 0, count: 0 });
      slot.lastKind = kind;
      slot.lastAt = now;
      slot.count++;
      slash = rel.lastIndexOf("/", slash - 1);
    }
  }

  function recordEvent(kind, rel, bytes) {
    if (isMuted() || !rel) return;
    bytes = Math.max(0, bytes | 0);
    var now = Date.now();
    var low = rel.toLowerCase();

    var st = state.stats[low];
    if (!st) {
      st = {
        rel: findCanonicalRel(rel),
        lastKind: kind,
        lastAt: now,
        reads: 0,
        writes: 0,
        creates: 0,
        deletes: 0,
        mods: 0,
        misses: 0,
        bytesRead: 0,
        bytesWritten: 0
      };
      state.stats[low] = st;
    } else if (kind !== "MISS") {
      st.rel = rel;
    }
    st.lastKind = kind;
    st.lastAt = now;
    if (kind === "READ") { st.reads++; st.bytesRead += bytes; }
    else if (kind === "WRITE") { st.writes++; st.bytesWritten += bytes; }
    else if (kind === "CREATE") { st.creates++; }
    else if (kind === "DEL") { st.deletes++; }
    else if (kind === "MOD") { st.mods++; st.bytesRead += bytes; }
    else if (kind === "MISS") { st.misses++; }

    if (kind !== "MISS") {
      bubbleDirActivity(st.rel, kind, now);
    }

    if (!state.paused) {
      // Coalesce bursty reads/writes on the same file within COALESCE_MS
      var coalesced = false;
      for (var i = state.events.length - 1; i >= 0 && i >= state.events.length - 6; i--) {
        var prev = state.events[i];
        if (prev.kind === kind && prev.relLow === low && (now - prev.ts) <= COALESCE_MS) {
          prev.bytes += bytes;
          prev.count += 1;
          prev.ts = now;
          coalesced = true;
          break;
        }
      }
      if (!coalesced) {
        state.events.push({
          id: state.nextEvId++,
          ts: now,
          timeStr: formatTime(new Date(now)),
          kind: kind,
          rel: st.rel,
          relLow: low,
          bytes: bytes,
          count: 1
        });
        if (state.events.length > MAX_IO_EVENTS) {
          state.events.splice(0, state.events.length - MAX_IO_EVENTS);
        }
        state.totalEvents++;
      }
    }

    if (kind === "CREATE" || kind === "DEL" || kind === "WRITE") {
      state.treeDirty = true;
    }
    state.treeUiDirty = true;
    state.ioUiDirty = true;
    scheduleFadeRefresh();
  }

  function scheduleFadeRefresh() {
    if (state.fadeTimer) clearTimeout(state.fadeTimer);
    state.fadeTimer = setTimeout(function () {
      state.fadeTimer = null;
      state.treeUiDirty = true;
      flushUi();
    }, FRESH_MS + 120);
  }

  /* ---------- Monkey-Patch Emscripten Module.FS ---------- */
  function parseOpenIsCreate(flags) {
    if (typeof flags === "string") {
      return flags.indexOf("w") !== -1 || flags.indexOf("a") !== -1;
    }
    var f = Number(flags) || 0;
    return (f & 64) !== 0; // O_CREAT = 0o100 = 64 in Emscripten
  }

  function parseOpenIsTruncWrite(flags) {
    if (typeof flags === "string") return flags.indexOf("w") !== -1;
    var f = Number(flags) || 0;
    return (f & 512) !== 0; // O_TRUNC = 0o1000 = 512
  }

  function attach(FS) {
    if (!FS || state.attached) return;
    state.FS = FS;
    state.attached = true;

    var origOpen = FS.open;
    var origRead = FS.read;
    var origWrite = FS.write;
    var origUnlink = FS.unlink;
    var origRmdir = FS.rmdir;
    var origRename = FS.rename;
    var origMkdir = FS.mkdir;

    if (typeof origOpen === "function") {
      FS.open = function (path, flags, mode) {
        if (isMuted() || typeof path !== "string") {
          return origOpen.apply(this, arguments);
        }
        var abs = normAbs(path, resolveCwd());
        var hidden = isHiddenSystemPath(abs);
        var isMod = !hidden && isModOverlayPath(abs);
        var existed = true;
        if (!hidden && !isMod && parseOpenIsCreate(flags)) {
          existed = !!fsStatSafe(abs);
        }
        try {
          var stream = origOpen.apply(this, arguments);
          if (stream && !hidden) {
            var sp = stream.path ? normAbs(stream.path, "/") : abs;
            if (!isHiddenSystemPath(sp)) {
              stream._azAbs = sp;
              stream._azIsMod = isModOverlayPath(sp);
              stream._azRel = stream._azIsMod ? modOverlayTargetRel(sp) : relOf(sp);
              if (stream._azIsMod && stream._azRel) {
                stream._azModLogged = false;
              } else if (!existed && stream._azRel) {
                recordEvent("CREATE", stream._azRel, 0);
              } else if (parseOpenIsTruncWrite(flags) && stream._azRel) {
                recordEvent("WRITE", stream._azRel, 0);
              }
            }
          }
          return stream;
        } catch (err) {
          // Probe misses inside /mod_files/ are normal (PackageHook checks overrides first)
          if (!hidden && !isMod && err && err.name === "ErrnoError" && err.errno === 44) {
            var r = relOf(abs);
            if (r) recordEvent("MISS", r, 0);
          }
          throw err;
        }
      };
    }

    if (typeof origRead === "function") {
      FS.read = function (stream, buffer, offset, length, position) {
        var n = origRead.apply(this, arguments);
        if (!isMuted() && n > 0 && stream && stream._azRel) {
          if (stream._azIsMod) {
            recordEvent("MOD", stream._azRel, n);
            stream._azModLogged = true;
          } else {
            recordEvent("READ", stream._azRel, n);
          }
        }
        return n;
      };
    }

    if (typeof origWrite === "function") {
      FS.write = function (stream, buffer, offset, length, position, canOwn) {
        var n = origWrite.apply(this, arguments);
        if (!isMuted() && n > 0 && stream && stream._azRel && !stream._azIsMod) {
          recordEvent("WRITE", stream._azRel, n);
        }
        return n;
      };
    }

    if (typeof origUnlink === "function") {
      FS.unlink = function (path) {
        var abs = (!isMuted() && typeof path === "string") ? normAbs(path, resolveCwd()) : "";
        var res = origUnlink.apply(this, arguments);
        if (abs && !isHiddenSystemPath(abs) && !isModOverlayPath(abs)) {
          recordEvent("DEL", relOf(abs), 0);
        }
        return res;
      };
    }

    if (typeof origRmdir === "function") {
      FS.rmdir = function (path) {
        var abs = (!isMuted() && typeof path === "string") ? normAbs(path, resolveCwd()) : "";
        var res = origRmdir.apply(this, arguments);
        if (abs && !isHiddenSystemPath(abs) && !isModOverlayPath(abs)) {
          state.treeDirty = true;
          state.treeUiDirty = true;
        }
        return res;
      };
    }

    if (typeof origRename === "function") {
      FS.rename = function (oldPath, newPath) {
        var oAbs = (!isMuted() && typeof oldPath === "string") ? normAbs(oldPath, resolveCwd()) : "";
        var nAbs = (!isMuted() && typeof newPath === "string") ? normAbs(newPath, resolveCwd()) : "";
        var res = origRename.apply(this, arguments);
        if (oAbs && !isHiddenSystemPath(oAbs) && !isModOverlayPath(oAbs)) {
          recordEvent("DEL", relOf(oAbs), 0);
        }
        if (nAbs && !isHiddenSystemPath(nAbs) && !isModOverlayPath(nAbs)) {
          recordEvent("CREATE", relOf(nAbs), 0);
        }
        return res;
      };
    }

    if (typeof origMkdir === "function") {
      FS.mkdir = function (path, mode) {
        var res = origMkdir.apply(this, arguments);
        if (!isMuted()) {
          state.treeDirty = true;
          state.treeUiDirty = true;
        }
        return res;
      };
    }

    if (!state.flushTimer) {
      state.flushTimer = setInterval(flushUi, FLUSH_INTERVAL_MS);
    }
    state.treeDirty = true;
    state.treeUiDirty = true;
    flushUi();
  }

  /* ---------- Scan Live MEMFS Directory Tree ---------- */
  function scanMemfs() {
    if (!state.FS) return;
    var files = [];
    var dirs = {};
    var modOv = {};

    runMuted(function () {
      function walkMod(absDir, relPrefix) {
        var entries;
        try { entries = state.FS.readdir(absDir); } catch (_) { return; }
        for (var i = 0; i < entries.length; i++) {
          var name = entries[i];
          if (name === "." || name === "..") continue;
          var childAbs = absDir === "/" ? ("/" + name) : (absDir + "/" + name);
          var childRel = relPrefix ? (relPrefix + "/" + name) : name;
          var st;
          try { st = state.FS.stat(childAbs); } catch (_) { continue; }
          if (state.FS.isDir(st.mode)) {
            walkMod(childAbs, childRel);
          } else if (state.FS.isFile(st.mode)) {
            modOv[childRel.toLowerCase()] = true;
          }
        }
      }
      walkMod("/mod_files", "");

      function walk(absDir, relPrefix) {
        var entries;
        try { entries = state.FS.readdir(absDir); } catch (_) { return; }
        for (var i = 0; i < entries.length; i++) {
          var name = entries[i];
          if (name === "." || name === "..") continue;
          var childAbs = absDir === "/" ? ("/" + name) : (absDir + "/" + name);
          if (isHiddenSystemPath(childAbs) || isModOverlayPath(childAbs)) continue;
          var childRel = relPrefix ? (relPrefix + "/" + name) : name;
          var st;
          try { st = state.FS.stat(childAbs); } catch (_) { continue; }
          if (state.FS.isDir(st.mode)) {
            dirs[childRel] = true;
            walk(childAbs, childRel);
          } else if (state.FS.isFile(st.mode)) {
            files.push({
              rel: childRel,
              relLow: childRel.toLowerCase(),
              size: st.size || 0
            });
          }
        }
      }
      walk("/", "");
    });

    // Ensure files that exist ONLY in /mod_files/ (new mod-provided assets) also appear
    var seen = {};
    for (var i = 0; i < files.length; i++) seen[files[i].relLow] = true;
    Object.keys(modOv).forEach(function (low) {
      if (!seen[low]) {
        var st = fsStatSafe("/mod_files/" + low);
        files.push({
          rel: low,
          relLow: low,
          size: st ? (st.size || 0) : 0,
          modOnly: true
        });
        var sl = low.lastIndexOf("/");
        while (sl > 0) {
          dirs[low.slice(0, sl)] = true;
          sl = low.lastIndexOf("/", sl - 1);
        }
      }
    });

    state.files = files;
    state.dirs = dirs;
    state.modOverrides = modOv;
    state.scriptRefCache = null;
    state.treeDirty = false;
  }

  function refreshTree() {
    state.treeDirty = true;
    state.treeUiDirty = true;
    flushUi();
  }

  /* ---------- Read / Write / Snapshot / Revert / Delete ---------- */
  function readFileBytes(rel) {
    if (!state.FS || !rel) return null;
    var clean = relOf("/" + rel);
    return runMuted(function () {
      try {
        var u8 = state.FS.readFile("/" + clean);
        return new Uint8Array(u8);
      } catch (_) {
        try {
          var u8m = state.FS.readFile("/mod_files/" + clean.toLowerCase());
          return new Uint8Array(u8m);
        } catch (_2) {
          return null;
        }
      }
    });
  }

  function readFile(rel) {
    var clean = relOf("/" + rel);
    var u8 = readFileBytes(clean);
    if (!u8) return null;
    var isModOnly = !fsStatSafe("/" + clean) && !!fsStatSafe("/mod_files/" + clean.toLowerCase());
    var isMod = !!state.modOverrides[clean.toLowerCase()] || isModOnly;
    var bin = isLikelyBinary(clean, u8);
    if (bin) {
      return {
        rel: clean,
        kind: "binary",
        bytes: u8,
        size: u8.byteLength,
        edited: !!state.edited[clean],
        isMod: isMod,
        modOnly: isModOnly,
        hasOriginal: Object.prototype.hasOwnProperty.call(state.originals, clean)
      };
    }
    var dec = decodeBytesToText(u8);
    state.encodings[clean] = dec.encoding;
    return {
      rel: clean,
      kind: "text",
      text: dec.text,
      encoding: dec.encoding,
      size: u8.byteLength,
      edited: !!state.edited[clean],
      isMod: isMod,
      modOnly: isModOnly,
      hasOriginal: Object.prototype.hasOwnProperty.call(state.originals, clean)
    };
  }

  function snapshotOriginal(clean) {
    if (Object.prototype.hasOwnProperty.call(state.originals, clean)) return;
    runMuted(function () {
      try {
        var u8 = state.FS.readFile("/" + clean);
        state.originals[clean] = new Uint8Array(u8);
      } catch (_) {
        state.originals[clean] = null;
      }
    });
  }

  function ensureParentDirs(absPath) {
    var sl = absPath.lastIndexOf("/");
    if (sl > 0) {
      try { state.FS.mkdirTree(absPath.slice(0, sl)); } catch (_) {}
    }
  }

  function writeText(rel, text) {
    if (!state.FS || !rel) return false;
    var clean = relOf("/" + rel);
    snapshotOriginal(clean);
    var enc = state.encodings[clean] || "utf-8";
    var bytes = encodeTextToBytes(text, enc);
    return writeBytesInternal(clean, bytes);
  }

  function scanQuotedPaths(text, outSet) {
    if (!text) return;
    var rx = /"([^"\r\n]{2,220})"/g;
    var m;
    while ((m = rx.exec(text)) !== null) {
      var raw = m[1].trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
      if (!raw || raw.indexOf("/") === -1 || raw.indexOf("..") !== -1 || /[\x00-\x1f:*?<>|]/.test(raw)) continue;
      if (!/\.[a-z0-9]{1,8}$/i.test(raw)) continue;
      outSet[raw.toLowerCase()] = raw;
    }
  }

  function getScriptRefPaths() {
    if (state.scriptRefCache) return state.scriptRefCache;
    var map = {};
    if (state.FS && state.files && state.files.length) {
      runMuted(function () {
        for (var i = 0; i < state.files.length; i++) {
          var f = state.files[i];
          if (!f || !f.relLow.endsWith(".txt")) continue;
          if (f.relLow.indexOf("scripts/") !== 0 && f.relLow.indexOf("/scripts/") === -1 && f.relLow.indexOf(".mis") === -1) continue;
          if (f.size > 512 * 1024) continue;
          try {
            var abs = f.modOnly ? ("/mod_files/" + f.relLow) : ("/" + f.rel);
            var u8 = state.FS.readFile(abs);
            scanQuotedPaths(decodeBytesToText(u8).text, map);
          } catch (_) {}
        }
      });
    }
    state.scriptRefCache = Object.keys(map).map(function (k) { return map[k]; });
    return state.scriptRefCache;
  }

  function resolvePathsByName(fileName, extraScriptTexts) {
    if (state.FS && (!state.files.length || state.treeDirty)) {
      scanMemfs();
    }
    var base = String(fileName || "").replace(/\\/g, "/").split("/").pop();
    var target = base ? base.toLowerCase() : "";
    if (!target) return [];
    var seen = {};
    var out = [];
    function pushPath(p) {
      var clean = relOf("/" + p);
      if (!clean) return;
      var low = clean.toLowerCase();
      var b = low.split("/").pop();
      if (b !== target || seen[low]) return;
      seen[low] = true;
      out.push(clean);
    }
    // 1. Live scripts from active mod project (highest priority for newly remapped paths)
    if (Array.isArray(extraScriptTexts) && extraScriptTexts.length) {
      var extraMap = {};
      for (var e = 0; e < extraScriptTexts.length; e++) {
        scanQuotedPaths(extraScriptTexts[e], extraMap);
      }
      Object.keys(extraMap).forEach(function (k) { pushPath(extraMap[k]); });
    }
    // 2. Live MEMFS files and /mod_files/ overrides
    for (var i = 0; i < state.files.length; i++) {
      pushPath(state.files[i].rel);
    }
    // 3. Paths referenced dynamically inside MEMFS scripts/
    var refs = getScriptRefPaths();
    for (var r = 0; r < refs.length; r++) {
      pushPath(refs[r]);
    }
    return out;
  }

  function isProtectedSaveRel(clean) {
    var low = String(clean || "").toLowerCase();
    return low === "scores.dat" || low === "packs.sav";
  }

  function protectAfterQuit(rel, bytes) {
    if (!rel || !bytes) return;
    var clean = relOf("/" + rel);
    if (!clean) return;
    var copy = bytes instanceof Uint8Array ? new Uint8Array(bytes) : new Uint8Array(bytes);
    state.protectedOnQuit[clean.toLowerCase()] = { rel: clean, bytes: copy };
  }

  function restoreProtectedAfterQuit() {
    var keys = Object.keys(state.protectedOnQuit);
    if (!keys.length || !state.FS) return [];
    var restored = [];
    for (var i = 0; i < keys.length; i++) {
      var entry = state.protectedOnQuit[keys[i]];
      if (!entry || !entry.rel || !entry.bytes) continue;
      if (writeBytesInternal(entry.rel, entry.bytes)) {
        restored.push(entry.rel);
      }
    }
    state.protectedOnQuit = {};
    return restored;
  }

  function clearProtectedAfterQuit() {
    state.protectedOnQuit = {};
  }

  function hasProtectedAfterQuit(rel) {
    if (!rel) return Object.keys(state.protectedOnQuit).length > 0;
    return !!state.protectedOnQuit[relOf("/" + rel).toLowerCase()];
  }

  function writeBytes(rel, u8) {
    if (!state.FS || !rel) return false;
    var clean = relOf("/" + rel);
    snapshotOriginal(clean);
    var arr = u8 instanceof Uint8Array ? u8 : new Uint8Array(u8);
    var ok = writeBytesInternal(clean, arr);
    if (ok && isProtectedSaveRel(clean) &&
        window.AzPlaygroundRuntime && typeof window.AzPlaygroundRuntime.isGameRunning === "function" &&
        window.AzPlaygroundRuntime.isGameRunning()) {
      protectAfterQuit(clean, arr);
    }
    return ok;
  }

  function writeBytesInternal(clean, bytes) {
    if (!state.FS) return false;
    var ok = runMuted(function () {
      try {
        var abs = "/" + clean;
        ensureParentDirs(abs);
        state.FS.writeFile(abs, bytes);
        return true;
      } catch (_) {
        return false;
      }
    });
    if (ok) {
      var orig = state.originals[clean];
      var sameAsOrig = false;
      if (orig instanceof Uint8Array && orig.length === bytes.length) {
        sameAsOrig = true;
        for (var i = 0; i < orig.length; i++) {
          if (orig[i] !== bytes[i]) { sameAsOrig = false; break; }
        }
      }
      if (sameAsOrig) {
        delete state.edited[clean];
        delete state.originals[clean];
      } else {
        state.edited[clean] = true;
      }
      state.writeRev++;
      state.treeDirty = true;
      state.treeUiDirty = true;
      flushUi();
    }
    return ok;
  }

  function createNewFile(rel, initialText) {
    if (!state.FS) return { ok: false, error: "MEMFS not ready" };
    var clean = relOf("/" + String(rel || "").trim());
    if (!clean || isHiddenSystemPath("/" + clean) || isModOverlayPath("/" + clean)) {
      return { ok: false, error: T("Недопустимый путь", "Invalid path") };
    }
    if (fsStatSafe("/" + clean)) {
      return { ok: false, error: T("Файл уже существует", "File already exists") };
    }
    state.originals[clean] = null;
    var ok = writeBytesInternal(clean, encodeTextToBytes(initialText || "", "utf-8"));
    return ok ? { ok: true, rel: clean } : { ok: false, error: T("Не удалось создать", "Create failed") };
  }

  function revertFile(rel) {
    if (!state.FS || !rel) return { ok: false };
    var clean = relOf("/" + rel);
    if (!Object.prototype.hasOwnProperty.call(state.originals, clean)) return { ok: false };
    var orig = state.originals[clean];
    var deleted = false;
    var ok = runMuted(function () {
      try {
        if (orig === null) {
          state.FS.unlink("/" + clean);
          deleted = true;
        } else {
          ensureParentDirs("/" + clean);
          state.FS.writeFile("/" + clean, orig);
        }
        return true;
      } catch (_) {
        return false;
      }
    });
    if (ok) {
      delete state.originals[clean];
      delete state.edited[clean];
      if (isProtectedSaveRel(clean)) {
        if (!deleted && orig instanceof Uint8Array &&
            window.AzPlaygroundRuntime && typeof window.AzPlaygroundRuntime.isGameRunning === "function" &&
            window.AzPlaygroundRuntime.isGameRunning()) {
          protectAfterQuit(clean, orig);
        } else {
          delete state.protectedOnQuit[clean.toLowerCase()];
        }
      }
      state.writeRev++;
      state.treeDirty = true;
      state.treeUiDirty = true;
      flushUi();
      if (typeof state.onFileChanged === "function") state.onFileChanged(clean, deleted ? "deleted" : "reverted");
    }
    return { ok: ok, deleted: deleted };
  }

  function deleteFile(rel) {
    if (!state.FS || !rel) return false;
    var clean = relOf("/" + rel);
    snapshotOriginal(clean);
    var ok = runMuted(function () {
      try { state.FS.unlink("/" + clean); return true; } catch (_) { return false; }
    });
    if (ok) {
      if (state.originals[clean] === null) {
        delete state.originals[clean];
        delete state.edited[clean];
      } else {
        state.edited[clean] = true;
      }
      state.writeRev++;
      state.treeDirty = true;
      state.treeUiDirty = true;
      flushUi();
      if (typeof state.onFileChanged === "function") state.onFileChanged(clean, "deleted");
    }
    return ok;
  }

  function downloadFile(rel) {
    var clean = relOf("/" + rel);
    var u8 = readFileBytes(clean);
    if (!u8) return false;
    var blob = new Blob([u8], { type: "application/octet-stream" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = baseName(clean) || "file.bin";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { try { URL.revokeObjectURL(url); } catch (_) {} }, 1500);
    return true;
  }

  function isEdited(rel) {
    return !!state.edited[relOf("/" + rel)];
  }

  function isModOverridden(rel) {
    return !!state.modOverrides[relOf("/" + rel).toLowerCase()];
  }

  function getStatsFor(rel) {
    return state.stats[relOf("/" + rel).toLowerCase()] || null;
  }

  function exists(rel) {
    var clean = relOf("/" + rel);
    return !!(fsStatSafe("/" + clean) || fsStatSafe("/mod_files/" + clean.toLowerCase()));
  }

  function clearIoLog() {
    state.events = [];
    state.totalEvents = 0;
    state.ioUiDirty = true;
    renderIoPanel();
    updateIoBadge();
  }

  /* ---------- Sidebar Tree Rendering ---------- */
  function badgeLabel(kind) {
    if (kind === "READ") return "R";
    if (kind === "WRITE") return "W";
    if (kind === "CREATE") return "NEW";
    if (kind === "DEL") return "DEL";
    if (kind === "MOD") return "MOD";
    if (kind === "MISS") return "MISS";
    return "";
  }

  function badgeClass(kind) {
    return "is-" + String(kind || "").toLowerCase();
  }

  function iconTagFor(rel) {
    var ext = extOf(rel);
    if (ext === ".sav" || ext === ".dat") return { cls: "ic-dat", txt: ext.slice(1).toUpperCase() };
    if (ext === ".mmd" || ext === ".azm") return { cls: "ic-mod", txt: ext.slice(1).toUpperCase() };
    if (ext === ".room") return { cls: "ic-rm", txt: "RM" };
    if (ext === ".bmp" || ext === ".png" || ext === ".jpg" || ext === ".jpeg" || ext === ".tga" || ext === ".webp") return { cls: "ic-img", txt: "IMG" };
    if (ext === ".wav" || ext === ".ogg" || ext === ".mp3") return { cls: "ic-snd", txt: "SND" };
    if (ext === ".cfg" || ext === ".ini") return { cls: "ic-cfg", txt: "CFG" };
    if (ext === ".mis") return { cls: "ic-cfg", txt: "MIS" };
    if (ext === ".log") return { cls: "ic-log", txt: "LOG" };
    if (ext === ".txt") return { cls: "ic-scr", txt: "TXT" };
    return { cls: "ic-txt", txt: ext ? ext.slice(1, 4).toUpperCase() : "BIN" };
  }

  function fileTooltip(f, st, isEd, isMod) {
    var parts = ["/" + f.rel + " (" + formatBytes(f.size) + ")"];
    if (isMod) parts.push(T("Переопределён из resmod/ (/mod_files/)", "Overridden by resmod/ (/mod_files/)"));
    if (isEd) parts.push(T("Изменён в MEMFS", "Edited in MEMFS"));
    if (st) {
      if (st.reads) parts.push("READ ×" + st.reads + " (" + formatBytes(st.bytesRead) + ")");
      if (st.writes) parts.push("WRITE ×" + st.writes + " (" + formatBytes(st.bytesWritten) + ")");
      if (st.mods) parts.push("MOD ×" + st.mods);
      if (st.creates) parts.push("CREATE ×" + st.creates);
      if (st.deletes) parts.push("DEL ×" + st.deletes);
    }
    return parts.join("\n");
  }

  function renderGameTree() {
    var treeEl = $("#gfsTree");
    if (!treeEl) return;

    if (!state.FS) {
      treeEl.innerHTML = '<div class="gfs-empty">' + escHtml(T("Загрузка MEMFS...", "Waiting for MEMFS...")) + "</div>";
      updateMetaFooter();
      return;
    }

    if (state.treeDirty) scanMemfs();

    var now = Date.now();
    var q = state.search.trim().toLowerCase();
    var flt = state.filter;
    var flatMode = !!q || flt !== "all";

    treeEl.innerHTML = "";

    // Inline New File form
    if (state.inlineNewOpen) {
      var fm = document.createElement("form");
      fm.className = "ide-inline-form";
      fm.innerHTML =
        '<label class="ide-inline-lbl">' + escHtml(T("Новый файл в MEMFS", "New file in MEMFS")) + "</label>" +
        '<input type="text" id="gfsNewInput" class="ide-inline-inp" placeholder="scripts/test.txt" autocomplete="off" spellcheck="false">';
      var inp = $("#gfsNewInput", fm);
      fm.addEventListener("submit", function (e) {
        e.preventDefault();
        var r = createNewFile(inp.value, "");
        if (!r.ok) {
          notify(T("Ошибка создания", "Create failed"), r.error, "err");
          return;
        }
        state.inlineNewOpen = false;
        var sl = r.rel.lastIndexOf("/");
        while (sl > 0) {
          state.expandedDirs[r.rel.slice(0, sl)] = true;
          sl = r.rel.lastIndexOf("/", sl - 1);
        }
        renderGameTree();
        if (typeof state.onOpenFile === "function") state.onOpenFile(r.rel);
        notify(T("Файл создан в MEMFS", "Created in MEMFS"), r.rel, "ok");
      });
      inp.addEventListener("keydown", function (e) {
        if (e.key === "Escape") {
          state.inlineNewOpen = false;
          renderGameTree();
        }
      });
      treeEl.appendChild(fm);
      setTimeout(function () { try { inp.focus(); } catch (_) {} }, 10);
    }

    var frag = document.createDocumentFragment();

    function makeFileRow(f, depth, showFullPath) {
      var st = state.stats[f.relLow];
      var isEd = !!state.edited[f.rel];
      var isMod = !!state.modOverrides[f.relLow] || !!f.modOnly;
      var fresh = st && (now - st.lastAt) <= FRESH_MS;
      var ic = iconTagFor(f.rel);
      var row = document.createElement("div");
      row.className = "ide-tree-row ide-tree-file gfs-row" +
        (state.selectedRel === f.rel ? " active" : "") +
        (fresh ? (" is-fresh " + badgeClass(st.lastKind)) : "");
      row.style.paddingLeft = (showFullPath ? 8 : (18 + depth * 12)) + "px";
      row.title = fileTooltip(f, st, isEd, isMod);
      row.setAttribute("data-gfs-rel", f.rel);

      var badges = "";
      if (isEd) badges += '<span class="gfs-badge is-edit">ED</span>';
      if (isMod) {
        badges += '<span class="gfs-badge is-mod' + (fresh && st && st.lastKind === "MOD" ? " is-pop" : "") + '">MOD</span>';
      } else if (st && st.lastKind && st.lastKind !== "MISS") {
        var cnt = (st.reads + st.writes + st.creates + st.deletes + st.mods);
        badges += '<span class="gfs-badge ' + badgeClass(st.lastKind) + (fresh ? " is-pop" : "") + '">' +
          badgeLabel(st.lastKind) + (cnt > 1 ? ("×" + (cnt > 99 ? "99+" : cnt)) : "") + "</span>";
      }

      var labelHtml = showFullPath
        ? ('<span class="ide-tree-name gfs-flat-name">' + escHtml(f.rel) + "</span>")
        : ('<span class="ide-tree-name">' + escHtml(baseName(f.rel)) + "</span>");

      row.innerHTML =
        '<span class="ide-tab-ic ' + ic.cls + '">' + ic.txt + "</span>" +
        labelHtml +
        '<span class="gfs-badges">' + badges + "</span>";

      row.addEventListener("click", function () {
        state.selectedRel = f.rel;
        if (typeof state.onOpenFile === "function") state.onOpenFile(f.rel);
        renderGameTree();
      });
      return row;
    }

    if (flatMode) {
      var list = [];
      for (var i = 0; i < state.files.length; i++) {
        var f = state.files[i];
        if (q && f.relLow.indexOf(q) === -1) continue;
        var st = state.stats[f.relLow];
        if (flt === "active" && (!st || (st.reads + st.writes + st.creates + st.deletes + st.mods) === 0)) continue;
        if (flt === "edited" && !state.edited[f.rel]) continue;
        if (flt === "mod" && !state.modOverrides[f.relLow] && !f.modOnly) continue;
        list.push(f);
      }
      if (flt === "active") {
        list.sort(function (a, b) {
          var sa = state.stats[a.relLow], sb = state.stats[b.relLow];
          return ((sb && sb.lastAt) || 0) - ((sa && sa.lastAt) || 0);
        });
      } else {
        list.sort(function (a, b) { return a.relLow.localeCompare(b.relLow); });
      }
      if (!list.length) {
        var emptyMsg = flt === "active"
          ? T("Пока нет активных обращений. Запусти игру (PLAY).", "No file activity yet. Launch the game (PLAY).")
          : flt === "edited"
            ? T("Нет изменённых файлов в MEMFS.", "No edited files in MEMFS.")
            : flt === "mod"
              ? T("Нет подменённых файлов (resmod/).", "No resmod/ overrides mounted.")
              : T("Ничего не найдено.", "No matching files.");
        var em = document.createElement("div");
        em.className = "gfs-empty";
        em.textContent = emptyMsg;
        frag.appendChild(em);
      } else {
        var cap = Math.min(list.length, MAX_SEARCH_RESULTS);
        for (var j = 0; j < cap; j++) {
          frag.appendChild(makeFileRow(list[j], 0, true));
        }
        if (list.length > cap) {
          var more = document.createElement("div");
          more.className = "gfs-empty";
          more.textContent = T("Показано " + cap + " из " + list.length + " — уточни поиск", "Showing " + cap + " of " + list.length + " — refine search");
          frag.appendChild(more);
        }
      }
    } else {
      // Build hierarchical tree on demand (only expanded folders render DOM rows)
      var root = { dirs: {}, files: [], count: 0 };
      function ensureDir(dirPath) {
        if (!dirPath) return root;
        var segs = dirPath.split("/");
        var cur = root, acc = "";
        for (var s = 0; s < segs.length; s++) {
          acc = acc ? (acc + "/" + segs[s]) : segs[s];
          if (!cur.dirs[segs[s]]) cur.dirs[segs[s]] = { name: segs[s], path: acc, dirs: {}, files: [], count: 0 };
          cur = cur.dirs[segs[s]];
        }
        return cur;
      }
      Object.keys(state.dirs).forEach(ensureDir);
      for (var k = 0; k < state.files.length; k++) {
        var ff = state.files[k];
        var sl = ff.rel.lastIndexOf("/");
        var dp = sl > 0 ? ff.rel.slice(0, sl) : "";
        var node = ensureDir(dp);
        node.files.push(ff);
      }
      function countSubtree(n) {
        var c = n.files.length;
        var keys = Object.keys(n.dirs);
        for (var x = 0; x < keys.length; x++) c += countSubtree(n.dirs[keys[x]]);
        n.count = c;
        return c;
      }
      countSubtree(root);

      function appendNode(n, depth) {
        var dNames = Object.keys(n.dirs).sort(function (a, b) {
          return a.toLowerCase().localeCompare(b.toLowerCase());
        });
        for (var di = 0; di < dNames.length; di++) {
          (function (child) {
            var expanded = !!state.expandedDirs[child.path];
            var da = state.dirActivity[child.path.toLowerCase()];
            var freshD = da && (now - da.lastAt) <= FRESH_MS;
            var dRow = document.createElement("div");
            dRow.className = "ide-tree-row ide-tree-dir gfs-dir" + (freshD ? (" is-fresh " + badgeClass(da.lastKind)) : "");
            dRow.style.paddingLeft = (6 + depth * 12) + "px";
            dRow.title = "/" + child.path + "/ (" + child.count + ")";
            var dBadge = "";
            if (freshD) {
              dBadge = '<span class="gfs-badge ' + badgeClass(da.lastKind) + ' is-pop">' + badgeLabel(da.lastKind) + "</span>";
            } else {
              dBadge = '<span class="ide-tree-tag">' + child.count + "</span>";
            }
            dRow.innerHTML =
              '<span class="ide-chev">' + (expanded ? "▾" : "▸") + "</span>" +
              '<span class="ide-tree-name">' + escHtml(child.name) + "</span>" +
              '<span class="gfs-badges">' + dBadge + "</span>";
            dRow.addEventListener("click", function () {
              if (expanded) delete state.expandedDirs[child.path];
              else state.expandedDirs[child.path] = true;
              renderGameTree();
            });
            frag.appendChild(dRow);
            if (expanded) appendNode(child, depth + 1);
          })(n.dirs[dNames[di]]);
        }

        n.files.sort(function (a, b) {
          return baseName(a.rel).toLowerCase().localeCompare(baseName(b.rel).toLowerCase());
        });
        for (var fi = 0; fi < n.files.length; fi++) {
          frag.appendChild(makeFileRow(n.files[fi], depth, false));
        }
      }
      appendNode(root, 0);
    }

    treeEl.appendChild(frag);
    updateMetaFooter();
    state.treeUiDirty = false;
  }

  function updateMetaFooter() {
    var cntEl = $("#gfsFileCount");
    if (cntEl) cntEl.textContent = String(state.files.length);
    var foot = $("#lblGfsFoot");
    if (foot) {
      var edCnt = Object.keys(state.edited).length;
      var modCnt = Object.keys(state.modOverrides).length;
      var txt = "MEMFS: " + state.files.length + " · I/O: " + state.totalEvents;
      if (edCnt) txt += T(" · изм.: ", " · ed: ") + edCnt;
      if (modCnt) txt += " · MOD: " + modCnt;
      foot.textContent = txt;
      foot.title = txt;
    }
  }

  function updateIoBadge() {
    var el = $("#ioCount");
    if (el) el.textContent = String(state.events.length);
  }

  /* ---------- Bottom Console I/O Monitor Tab ---------- */
  function renderIoPanel() {
    updateIoBadge();
    var listEl = $("#ioLogList");
    if (!listEl) return;

    var kindF = state.ioKindFilter;
    var q = state.ioSearch.trim().toLowerCase();
    var filtered = [];
    for (var i = state.events.length - 1; i >= 0; i--) {
      var ev = state.events[i];
      if (kindF !== "ALL" && ev.kind !== kindF) continue;
      if (q && ev.relLow.indexOf(q) === -1) continue;
      filtered.push(ev);
      if (filtered.length >= 250) break;
    }

    if (!filtered.length) {
      listEl.innerHTML = '<div class="pg-problems-empty">' +
        escHtml(state.events.length
          ? T("Нет событий по текущему фильтру.", "No I/O events match current filter.")
          : T("Событий чтения/записи пока нет. Запусти игру или мод.", "No file I/O events yet. Launch the game or a mod.")) +
        "</div>";
      state.ioUiDirty = false;
      return;
    }

    var frag = document.createDocumentFragment();
    for (var j = 0; j < filtered.length; j++) {
      (function (ev) {
        var clickable = ev.kind !== "DEL" && ev.kind !== "MISS";
        var row = document.createElement("button");
        row.type = "button";
        row.className = "gfs-io-row" + (clickable ? " is-link" : " is-dim");
        var meta = "";
        if (ev.bytes > 0) meta += formatBytes(ev.bytes);
        if (ev.count > 1) meta += (meta ? " · " : "") + "×" + ev.count;
        if (ev.kind === "MISS") meta = "ENOENT";
        row.title = clickable
          ? T("Открыть /" + ev.rel + " в редакторе", "Open /" + ev.rel + " in editor")
          : ("/" + ev.rel + (ev.kind === "MISS" ? " (not found / ENOENT)" : " (deleted)"));
        row.innerHTML =
          '<span class="gfs-io-ts">[' + ev.timeStr + "]</span>" +
          '<span class="gfs-badge gfs-io-kind ' + badgeClass(ev.kind) + '">' + ev.kind + "</span>" +
          '<span class="gfs-io-path">' + escHtml(ev.rel) + "</span>" +
          '<span class="gfs-io-meta">' + escHtml(meta) + "</span>";
        if (clickable) {
          row.addEventListener("click", function () {
            revealAndOpen(ev.rel);
          });
        }
        frag.appendChild(row);
      })(filtered[j]);
    }
    listEl.innerHTML = "";
    listEl.appendChild(frag);
    state.ioUiDirty = false;
  }

  function revealAndOpen(rel) {
    var clean = findCanonicalRel(relOf("/" + rel));
    state.selectedRel = clean;
    var sl = clean.lastIndexOf("/");
    while (sl > 0) {
      state.expandedDirs[clean.slice(0, sl)] = true;
      sl = clean.lastIndexOf("/", sl - 1);
    }
    if (typeof state.onOpenFile === "function") state.onOpenFile(clean, { showGameFsSidebar: true });
    renderGameTree();
  }

  function flushUi() {
    updateIoBadge();
    var treeVis = (typeof state.isTreeVisible === "function") ? state.isTreeVisible() : false;
    var ioVis = (typeof state.isIoVisible === "function") ? state.isIoVisible() : false;
    if (treeVis && state.treeUiDirty) {
      renderGameTree();
    } else if (state.treeDirty && treeVis) {
      renderGameTree();
    } else if (state.treeUiDirty) {
      updateMetaFooter();
    }
    if (ioVis && state.ioUiDirty) {
      renderIoPanel();
    }
  }

  /* ---------- Binary / Hex Preview Renderer (used by ide-editor.js) ---------- */
  function renderBinaryInspector(box, rec, opts) {
    opts = opts || {};
    var rel = rec.rel;
    var ext = extOf(rel);
    var u8 = rec.bytes || new Uint8Array(0);
    var st = getStatsFor(rel);

    if (window.AzCustomEditors) {
      var pickReplace = function () {
        var inp = document.createElement("input");
        inp.type = "file";
        inp.addEventListener("change", function () {
          var f = inp.files && inp.files[0];
          if (!f) return;
          if (f.size > MAX_UPLOAD_BYTES) {
            notify(T("Файл слишком большой", "File too large"), formatBytes(f.size), "err");
            return;
          }
          f.arrayBuffer().then(function (ab) {
            writeBytes(rel, new Uint8Array(ab));
            notify(T("Заменено в MEMFS", "Replaced in MEMFS"), rel + " (" + formatBytes(ab.byteLength) + ")", "ok");
            if (opts.onReload) opts.onReload();
          });
        });
        inp.click();
      };
      var customCtx = {
        source: "memfs",
        path: rel,
        ext: ext,
        bytes: u8,
        edited: !!rec.edited,
        isMod: !!rec.isMod,
        hasOriginal: !!rec.hasOriginal,
        hasProject: !!opts.hasProject,
        ioStats: st,
        onSaveBytes: function (nextBytes) {
          writeBytes(rel, nextBytes);
          if (opts.onSaved) opts.onSaved();
        },
        onReload: function () { if (opts.onReload) opts.onReload(); },
        onCopyToResmod: function () { if (typeof state.onCopyToResmod === "function") state.onCopyToResmod(rel); },
        onReplace: pickReplace,
        onRevert: function () {
          var r = revertFile(rel);
          if (r.ok) {
            notify(T("Файл откачен", "File reverted"), rel, "info");
            if (!r.deleted && opts.onReload) opts.onReload();
          }
        },
        onDownload: function (outBytes, filename) {
          if (outBytes instanceof Uint8Array) {
            var url = URL.createObjectURL(new Blob([outBytes], { type: "application/octet-stream" }));
            var a = document.createElement("a");
            a.href = url;
            a.download = filename || (rel.split("/").pop() || "file.bin");
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(function () { try { URL.revokeObjectURL(url); } catch (_) {} }, 1500);
          } else {
            downloadFile(rel);
          }
        },
        onDirtyChange: opts.onDirtyChange || null,
        notify: notify,
        buildHexDumpHtml: buildHexDumpHtml,
        formatBytes: formatBytes
      };
      if (window.AzCustomEditors.mount(box, customCtx)) {
        return "";
      }
    }

    var magic = detectMagicLabel(u8, ext);
    var blobUrl = "";
    var mediaHtml = "";

    if (ext === ".png" || ext === ".jpg" || ext === ".jpeg" || ext === ".bmp" || ext === ".webp" || ext === ".gif" || ext === ".ico") {
      var mime = (ext === ".jpg" || ext === ".jpeg") ? "image/jpeg"
        : ext === ".ico" ? "image/x-icon"
        : ("image/" + ext.slice(1));
      blobUrl = URL.createObjectURL(new Blob([u8], { type: mime }));
      mediaHtml = '<div class="ide-bin-media"><img src="' + blobUrl + '" alt="' + escHtml(rel) + '"></div>';
    } else if (ext === ".ogg" || ext === ".wav" || ext === ".mp3") {
      var amime = ext === ".ogg" ? "audio/ogg" : (ext === ".wav" ? "audio/wav" : "audio/mpeg");
      blobUrl = URL.createObjectURL(new Blob([u8], { type: amime }));
      mediaHtml = '<div class="ide-bin-media"><audio controls src="' + blobUrl + '"></audio></div>';
    }

    var flagsHtml = '<span class="gfs-pill is-memfs">MEMFS</span>' +
      '<span class="gfs-pill">' + escHtml(magic) + "</span>" +
      (rec.edited ? '<span class="gfs-pill is-edit">' + escHtml(T("ИЗМЕНЁН", "EDITED")) + "</span>" : "") +
      (rec.isMod ? '<span class="gfs-pill is-mod">MOD (/mod_files/)</span>' : "");

    var ioSummary = "";
    if (st && (st.reads || st.writes || st.mods)) {
      var chunks = [];
      if (st.reads) chunks.push("READ ×" + st.reads + " (" + formatBytes(st.bytesRead) + ")");
      if (st.writes) chunks.push("WRITE ×" + st.writes + " (" + formatBytes(st.bytesWritten) + ")");
      if (st.mods) chunks.push("MOD ×" + st.mods);
      ioSummary = '<div class="gfs-bin-io">' + escHtml(chunks.join("  ·  ")) + "</div>";
    }

    var hexSection =
      '<div class="gfs-hex-wrap">' +
        '<div class="gfs-hex-head">' +
          '<span>' + escHtml(T("Hex-превью (первые " + Math.min(u8.length, HEX_PREVIEW_BYTES) + " из " + u8.length + " Б)",
                              "Hex preview (first " + Math.min(u8.length, HEX_PREVIEW_BYTES) + " of " + u8.length + " B)")) + "</span>" +
        "</div>" +
        '<div class="gfs-hex-body">' + buildHexDumpHtml(u8, HEX_PREVIEW_BYTES) + "</div>" +
      "</div>";

    box.innerHTML =
      '<div class="ide-bin-card gfs-bin-card">' +
        '<div class="gfs-bin-flags">' + flagsHtml + "</div>" +
        '<div class="ide-bin-name">/' + escHtml(rel) + "</div>" +
        '<div class="ide-bin-meta">' + escHtml(formatBytes(u8.byteLength)) + "</div>" +
        ioSummary +
        mediaHtml +
        '<div class="ide-bin-actions">' +
          '<button type="button" class="pg-chip-btn" id="btnGfsBinReload" title="' + escHtml(T("Перечитать из MEMFS", "Reload from MEMFS")) + '">↻ ' + escHtml(T("Обновить", "Reload")) + "</button>" +
          '<button type="button" class="pg-chip-btn pg-chip-accent" id="btnGfsBinResmod"' + (opts.hasProject ? "" : " disabled") + '>→ resmod/</button>' +
          '<button type="button" class="pg-chip-btn" id="btnGfsBinReplace">' + escHtml(T("Заменить...", "Replace...")) + "</button>" +
          '<button type="button" class="pg-chip-btn" id="btnGfsBinRevert"' + (rec.hasOriginal ? "" : " disabled") + '>↩ ' + escHtml(T("Откатить", "Revert")) + "</button>" +
          '<button type="button" class="pg-chip-btn" id="btnGfsBinDownload">↓ ' + escHtml(T("Скачать", "Download")) + "</button>" +
        "</div>" +
        '<input type="file" id="gfsBinReplaceInput" hidden>' +
        hexSection +
      "</div>";

    var bRel = $("#btnGfsBinReload", box);
    if (bRel) bRel.addEventListener("click", function () { if (opts.onReload) opts.onReload(); });
    var bRes = $("#btnGfsBinResmod", box);
    if (bRes) bRes.addEventListener("click", function () { if (typeof state.onCopyToResmod === "function") state.onCopyToResmod(rel); });
    var bRep = $("#btnGfsBinReplace", box);
    var repInp = $("#gfsBinReplaceInput", box);
    if (bRep && repInp) {
      bRep.addEventListener("click", function () { repInp.value = ""; repInp.click(); });
      repInp.addEventListener("change", function () {
        var f = repInp.files && repInp.files[0];
        if (!f) return;
        if (f.size > MAX_UPLOAD_BYTES) {
          notify(T("Файл слишком большой", "File too large"), formatBytes(f.size), "err");
          return;
        }
        f.arrayBuffer().then(function (ab) {
          writeBytes(rel, new Uint8Array(ab));
          notify(T("Заменено в MEMFS", "Replaced in MEMFS"), rel + " (" + formatBytes(ab.byteLength) + ")", "ok");
          if (opts.onReload) opts.onReload();
        });
      });
    }
    var bRev = $("#btnGfsBinRevert", box);
    if (bRev) bRev.addEventListener("click", function () {
      var r = revertFile(rel);
      if (r.ok) {
        notify(T("Файл откачен", "File reverted"), rel, "info");
        if (!r.deleted && opts.onReload) opts.onReload();
      }
    });
    var bDl = $("#btnGfsBinDownload", box);
    if (bDl) bDl.addEventListener("click", function () { downloadFile(rel); });

    return blobUrl;
  }

  /* ---------- UI Wiring & i18n ---------- */
  function applyI18n() {
    var head = $("#lblGfsHead");
    if (head) head.textContent = T("РЕСУРСЫ ИГРЫ", "GAME FILES");
    var search = $("#gfsSearch");
    if (search) search.placeholder = T("Поиск файла (levels, cfg, sav...)", "Filter files (levels, cfg, sav...)");
    var fAll = $("#gfsFltAll"); if (fAll) fAll.textContent = T("Все", "All");
    var fAct = $("#gfsFltActive"); if (fAct) fAct.textContent = T("Актив", "Active");
    var fEd = $("#gfsFltEdited"); if (fEd) fEd.textContent = T("Изм.", "Edited");
    var fMod = $("#gfsFltMod"); if (fMod) fMod.textContent = "MOD";

    var bRef = $("#btnGfsRefresh"); if (bRef) bRef.title = T("Обновить дерево MEMFS", "Refresh MEMFS tree");
    var bNew = $("#btnGfsNewFile"); if (bNew) bNew.title = T("Новый файл в MEMFS", "New file in MEMFS");
    var bUp = $("#btnGfsUpload"); if (bUp) bUp.title = T("Загрузить файл в MEMFS", "Upload file to MEMFS");
    var bCol = $("#btnGfsCollapse"); if (bCol) bCol.title = T("Свернуть все папки", "Collapse all folders");

    var ioSearch = $("#ioFilterInput");
    if (ioSearch) ioSearch.placeholder = T("Фильтр по пути...", "Filter path...");
    var pBtn = $("#btnIoPause");
    if (pBtn) {
      pBtn.textContent = state.paused ? T("Продолж.", "Resume") : T("Пауза", "Pause");
      pBtn.classList.toggle("is-paused", state.paused);
    }

    var lblIo = $("#lblLogIo"); if (lblIo) lblIo.textContent = "I/O";
    var actGfs = $("#actGameFs");
    if (actGfs) actGfs.title = T("Ресурсы игры (MEMFS) и I/O", "Game Resources (MEMFS) & I/O");

    var barReload = $("#btnGfsBarReload"); if (barReload) barReload.title = T("Перечитать из MEMFS", "Reload from MEMFS");
    var barResmod = $("#btnGfsBarResmod"); if (barResmod) barResmod.title = T("Скопировать в resmod/ активного проекта", "Copy to active project resmod/");
    var barRev = $("#btnGfsBarRevert");
    if (barRev) {
      barRev.title = T("Откатить к оригиналу", "Revert to original");
      barRev.textContent = T("↩ Откат", "↩ Revert");
    }
    var barDl = $("#btnGfsBarDownload"); if (barDl) barDl.title = T("Скачать файл", "Download file");

    if (typeof state.isTreeVisible === "function" && state.isTreeVisible()) renderGameTree();
    if (typeof state.isIoVisible === "function" && state.isIoVisible()) renderIoPanel();
  }

  function initUi(opts) {
    opts = opts || {};
    state.onOpenFile = opts.onOpenFile || null;
    state.onFileChanged = opts.onFileChanged || null;
    state.onCopyToResmod = opts.onCopyToResmod || null;
    state.onNotify = opts.onNotify || null;
    state.isTreeVisible = opts.isTreeVisible || null;
    state.isIoVisible = opts.isIoVisible || null;

    var searchInp = $("#gfsSearch");
    var searchTimer = null;
    if (searchInp) {
      searchInp.addEventListener("input", function () {
        state.search = searchInp.value || "";
        if (searchTimer) clearTimeout(searchTimer);
        searchTimer = setTimeout(function () { renderGameTree(); }, 90);
      });
    }

    var fltMap = [
      ["#gfsFltAll", "all"],
      ["#gfsFltActive", "active"],
      ["#gfsFltEdited", "edited"],
      ["#gfsFltMod", "mod"]
    ];
    fltMap.forEach(function (pair) {
      var btn = $(pair[0]);
      if (!btn) return;
      btn.addEventListener("click", function () {
        state.filter = pair[1];
        fltMap.forEach(function (p2) {
          var b2 = $(p2[0]);
          if (b2) b2.classList.toggle("active", p2[1] === state.filter);
        });
        renderGameTree();
      });
    });

    var bRef = $("#btnGfsRefresh");
    if (bRef) bRef.addEventListener("click", function () { refreshTree(); });
    var bNew = $("#btnGfsNewFile");
    if (bNew) bNew.addEventListener("click", function () {
      state.inlineNewOpen = !state.inlineNewOpen;
      renderGameTree();
    });
    var bCol = $("#btnGfsCollapse");
    if (bCol) bCol.addEventListener("click", function () {
      state.expandedDirs = {};
      renderGameTree();
    });

    var bUp = $("#btnGfsUpload");
    var upInp = $("#gfsFileUpload");
    if (bUp && upInp) {
      bUp.addEventListener("click", function () { upInp.value = ""; upInp.click(); });
      upInp.addEventListener("change", function () {
        var list = upInp.files;
        if (!list || !list.length || !state.FS) return;
        var arr = Array.prototype.slice.call(list);
        var lastRel = "";
        var chain = Promise.resolve();
        arr.forEach(function (f) {
          chain = chain.then(function () {
            if (f.size > MAX_UPLOAD_BYTES) return;
            var rawRel = f.webkitRelativePath ? f.webkitRelativePath.replace(/\\/g, "/") : "";
            var rel = "";
            if (rawRel && rawRel.indexOf("/") !== -1) {
              rel = relOf("/" + rawRel);
            } else {
              var hits = resolvePathsByName(f.name || "file.bin");
              if (hits.length === 1) {
                rel = hits[0];
              } else if (state.selectedRel && state.selectedRel.indexOf("/") !== -1) {
                var selDir = state.selectedRel.slice(0, state.selectedRel.lastIndexOf("/"));
                rel = relOf("/" + selDir + "/" + (f.name || "file.bin"));
              } else {
                rel = relOf("/" + (f.name || "file.bin"));
              }
            }
            return f.arrayBuffer().then(function (ab) {
              if (writeBytes(rel, new Uint8Array(ab))) lastRel = rel;
            });
          });
        });
        chain.then(function () {
          refreshTree();
          if (lastRel) {
            notify(T("Загружено в MEMFS", "Uploaded to MEMFS"), lastRel, "ok");
            if (typeof state.onOpenFile === "function") state.onOpenFile(lastRel);
          }
        });
      });
    }

    // Bottom I/O tab controls
    var ioChips = document.querySelectorAll("[data-io-kind]");
    for (var i = 0; i < ioChips.length; i++) {
      (function (btn) {
        btn.addEventListener("click", function () {
          state.ioKindFilter = btn.getAttribute("data-io-kind") || "ALL";
          for (var j = 0; j < ioChips.length; j++) {
            ioChips[j].classList.toggle("active", ioChips[j] === btn);
          }
          renderIoPanel();
        });
      })(ioChips[i]);
    }
    var ioSearch = $("#ioFilterInput");
    if (ioSearch) {
      ioSearch.addEventListener("input", function () {
        state.ioSearch = ioSearch.value || "";
        renderIoPanel();
      });
    }
    var btnPause = $("#btnIoPause");
    if (btnPause) {
      btnPause.addEventListener("click", function () {
        state.paused = !state.paused;
        applyI18n();
      });
    }

    applyI18n();
  }

  window.AzGameFs = {
    attach: attach,
    initUi: initUi,
    applyI18n: applyI18n,
    runMuted: runMuted,
    refreshTree: refreshTree,
    renderTree: renderGameTree,
    renderIo: renderIoPanel,
    clearIoLog: clearIoLog,
    readFile: readFile,
    readFileBytes: readFileBytes,
    writeText: writeText,
    writeBytes: writeBytes,
    protectAfterQuit: protectAfterQuit,
    restoreProtectedAfterQuit: restoreProtectedAfterQuit,
    clearProtectedAfterQuit: clearProtectedAfterQuit,
    hasProtectedAfterQuit: hasProtectedAfterQuit,
    createNewFile: createNewFile,
    revertFile: revertFile,
    deleteFile: deleteFile,
    downloadFile: downloadFile,
    exists: exists,
    isEdited: isEdited,
    isModOverridden: isModOverridden,
    getStatsFor: getStatsFor,
    setSelected: function (rel) { state.selectedRel = rel ? relOf("/" + rel) : ""; },
    getSelected: function () { return state.selectedRel || ""; },
    resolvePathsByName: resolvePathsByName,
    revealAndOpen: revealAndOpen,
    renderBinaryInspector: renderBinaryInspector,
    getEventCount: function () { return state.events.length; },
    getRevision: function () { return state.writeRev; },
    getFileCount: function () { return state.files.length; },
    listFiles: function () {
      if (state.FS && (!state.files.length || state.treeDirty)) scanMemfs();
      return state.files.slice();
    },
    formatBytes: formatBytes,
    _internal: {
      normAbs: normAbs,
      isHiddenSystemPath: isHiddenSystemPath,
      decodeBytesToText: decodeBytesToText,
      encodeTextToBytes: encodeTextToBytes,
      detectMagicLabel: detectMagicLabel,
      buildHexDumpHtml: buildHexDumpHtml,
      isLikelyBinary: isLikelyBinary
    }
  };
})();
