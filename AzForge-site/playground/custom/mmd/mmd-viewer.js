/* AzForge Studio — 3D Model Workshop (.mmd / .azm Viewer, Geometry/Animation Editor & Export/Import) */
(function (win) {
  "use strict";

  var TEX_EXTS = { ".tga": 1, ".png": 1, ".jpg": 1, ".jpeg": 1, ".bmp": 1, ".webp": 1 };

  function isRu() {
    if (win.AF && typeof win.AF.lang === "string") return win.AF.lang === "ru";
    if (win.AF && typeof win.AF.t === "function") return win.AF.t("ru", "en") === "ru";
    return false;
  }

  function T(ru, en) {
    return (win.AF && typeof win.AF.t === "function") ? win.AF.t(ru, en) : (isRu() ? ru : en);
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function fmtBytesFallback(n) {
    n = Math.max(0, Number(n) || 0);
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(2) + " MB";
  }

  function baseName(p) {
    var parts = String(p || "").replace(/\\/g, "/").split("/");
    return parts[parts.length - 1] || p || "";
  }

  function stemOf(p) {
    var b = baseName(p);
    var d = b.lastIndexOf(".");
    return d > 0 ? b.slice(0, d) : b;
  }

  function extOf(p) {
    var b = baseName(p);
    var d = b.lastIndexOf(".");
    return d > 0 ? b.slice(d).toLowerCase() : "";
  }

  function normRel(p) {
    return String(p || "").replace(/\\/g, "/").replace(/^\/+/, "");
  }

  function fmtCoord(v) {
    return isFinite(v) ? v.toFixed(3) : "0.000";
  }

  function padFrame(n, total) {
    var digits = Math.max(2, String(total || 1).length);
    return String(Math.max(1, n | 0)).padStart(digits, "0");
  }

  var ICONS = {
    wire: '<polygon points="8 2 14 5.5 14 10.5 8 14 2 10.5 2 5.5"/><line x1="8" y1="2" x2="8" y2="14"/><line x1="2" y1="5.5" x2="14" y2="10.5"/><line x1="14" y1="5.5" x2="2" y2="10.5"/>',
    grid: '<rect x="2" y="2" width="12" height="12" rx="1"/><line x1="6" y1="2" x2="6" y2="14"/><line x1="10" y1="2" x2="10" y2="14"/><line x1="2" y1="6" x2="14" y2="6"/><line x1="2" y1="10" x2="14" y2="10"/>',
    axes: '<line x1="4" y1="12" x2="4" y2="3"/><line x1="4" y1="12" x2="13" y2="12"/><line x1="4" y1="12" x2="9.5" y2="7.5"/><circle cx="4" cy="12" r="1.1" fill="currentColor"/>',
    twoside: '<path d="M5 4L2 8l3 4"/><path d="M11 4l3 4-3 4"/><line x1="8" y1="2.5" x2="8" y2="13.5"/>',
    bbox: '<path d="M4.5 2.5h-2v2M11.5 2.5h2v2M13.5 11.5v2h-2M2.5 11.5v2h2"/><rect x="5" y="5" width="6" height="6" stroke-dasharray="1.8 1.4"/>',
    onion: '<circle cx="5.5" cy="8.5" r="3.4" opacity="0.55"/><circle cx="10.5" cy="8.5" r="3.4" opacity="0.55"/><circle cx="8" cy="7.5" r="3.6"/>',
    spin: '<path d="M13.2 8a5.2 5.2 0 1 1-1.5-3.7"/><polyline points="12.2 1.8 12.2 4.8 9.2 4.8"/>',
    fit: '<path d="M5.5 2.5h-3v3M10.5 2.5h3v3M13.5 10.5v3h-3M2.5 10.5v3h3"/><circle cx="8" cy="8" r="1.6"/>',
    play: '<polygon points="4.5 3 13 8 4.5 13" fill="currentColor" stroke="none"/>',
    pause: '<rect x="3.5" y="3" width="3.2" height="10" rx="0.6" fill="currentColor" stroke="none"/><rect x="9.3" y="3" width="3.2" height="10" rx="0.6" fill="currentColor" stroke="none"/>',
    stop: '<rect x="3.8" y="3.8" width="8.4" height="8.4" rx="1" fill="currentColor" stroke="none"/>',
    prev: '<rect x="2.8" y="3.5" width="1.9" height="9" fill="currentColor" stroke="none"/><polygon points="12.8 3.5 6 8 12.8 12.5" fill="currentColor" stroke="none"/>',
    next: '<rect x="11.3" y="3.5" width="1.9" height="9" fill="currentColor" stroke="none"/><polygon points="3.2 3.5 10 8 3.2 12.5" fill="currentColor" stroke="none"/>',
    sfx: '<polygon points="2.5 6 5.5 6 9 3.2 9 12.8 5.5 10 2.5 10"/><path d="M11.3 5.7a3.2 3.2 0 0 1 0 4.6"/><path d="M13.1 4a5.6 5.6 0 0 1 0 8"/>',
    sfxOff: '<polygon points="2.5 6 5.5 6 9 3.2 9 12.8 5.5 10 2.5 10"/><line x1="11" y1="6" x2="14.5" y2="10"/><line x1="14.5" y1="6" x2="11" y2="10"/>',
    eye: '<path d="M1.6 8s2.4-4 6.4-4 6.4 4 6.4 4-2.4 4-6.4 4-6.4-4-6.4-4z"/><circle cx="8" cy="8" r="1.8"/>',
    eyeOff: '<path d="M2 2l12 12"/><path d="M6.4 4.3A7 7 0 0 1 8 4c4 0 6.4 4 6.4 4a11 11 0 0 1-2.1 2.6"/><path d="M4.3 5.5A10.7 10.7 0 0 0 1.6 8s2.4 4 6.4 4c1 0 1.9-.2 2.7-.6"/>',
    script: '<path d="M9.5 2H4a1.5 1.5 0 0 0-1.5 1.5v9A1.5 1.5 0 0 0 4 14h8a1.5 1.5 0 0 0 1.5-1.5V6L9.5 2z"/><polyline points="9.5 2 9.5 6 13.5 6"/><line x1="5" y1="9" x2="11" y2="9"/><line x1="5" y1="11.5" x2="9" y2="11.5"/>',
    upload: '<path d="M13.5 10.5v2a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2v-2"/><polyline points="11 5.8 8 2.8 5 5.8"/><line x1="8" y1="2.8" x2="8" y2="10.2"/>',
    panelL: '<rect x="1.8" y="2.5" width="12.4" height="11" rx="1.5"/><line x1="6" y1="2.5" x2="6" y2="13.5"/>',
    panelR: '<rect x="1.8" y="2.5" width="12.4" height="11" rx="1.5"/><line x1="10" y1="2.5" x2="10" y2="13.5"/>',
    undo: '<path d="M3.5 6.5h6a3.5 3.5 0 1 1 0 7H7"/><polyline points="6 4 3.5 6.5 6 9"/>',
    redo: '<path d="M12.5 6.5h-6a3.5 3.5 0 1 0 0 7H9"/><polyline points="10 4 12.5 6.5 10 9"/>',
    edit: '<path d="M11.2 2.8l2 2L5.5 12.5 3 13l.5-2.5 7.7-7.7z"/>'
  };

  function mvIcon(name, sz) {
    var s = sz || 15;
    return '<svg class="aztv-svg" width="' + s + '" height="' + s + '" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || "") + "</svg>";
  }

  /* ---------- Cross-FS Asset Discovery (Zero Hardcoded Script Paths) ---------- */
  function collectProjectFiles() {
    var fs = win.AzIdeFs;
    if (!fs || typeof fs.getActiveProject !== "function") return [];
    var proj = fs.getActiveProject();
    if (!proj) return [];
    if (typeof fs.listFiles === "function") return fs.listFiles(proj.id) || [];
    if (Array.isArray(proj.files)) return proj.files;
    return [];
  }

  function collectMemfsFiles() {
    var gfs = win.AzGameFs;
    if (!gfs || typeof gfs.listFiles !== "function") return [];
    try { return gfs.listFiles() || []; } catch (_) { return []; }
  }

  function decodeGameText(u8) {
    var gfs = win.AzGameFs;
    if (gfs && gfs._internal && typeof gfs._internal.decodeBytesToText === "function") {
      try {
        var r = gfs._internal.decodeBytesToText(u8);
        return typeof r === "string" ? r : (r && r.text ? r.text : "");
      } catch (_) {}
    }
    try { return new TextDecoder("windows-1251").decode(u8); } catch (_) {}
    var s = "";
    for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return s;
  }

  function readAssetBytes(relPath) {
    var clean = normRel(relPath);
    if (!clean) return null;
    var low = clean.toLowerCase();

    var fs = win.AzIdeFs;
    var pFiles = collectProjectFiles();
    for (var i = 0; i < pFiles.length; i++) {
      var pf = pFiles[i];
      var pPath = normRel(typeof pf === "string" ? pf : pf.path);
      var pLow = pPath.toLowerCase();
      if (pLow === low || pLow === "resmod/" + low) {
        var rec = fs && typeof fs.getFile === "function" ? fs.getFile(pPath) : pf;
        if (rec) {
          if (rec.content instanceof ArrayBuffer) return { bytes: new Uint8Array(rec.content.slice(0)), source: "project", path: pPath };
          if (rec.content instanceof Uint8Array) return { bytes: new Uint8Array(rec.content), source: "project", path: pPath };
          if (typeof rec.content === "string") return { text: rec.content, bytes: new TextEncoder().encode(rec.content), source: "project", path: pPath };
        }
      }
    }

    var gfs = win.AzGameFs;
    if (gfs && typeof gfs.readFileBytes === "function") {
      var target = low.indexOf("resmod/") === 0 ? clean.slice(7) : clean;
      if (gfs.exists && gfs.exists(target)) {
        var b = gfs.readFileBytes(target);
        if (b) return { bytes: b, source: "memfs", path: target };
      }
      var mFiles = collectMemfsFiles();
      var tLow = target.toLowerCase();
      for (var j = 0; j < mFiles.length; j++) {
        var mr = normRel(typeof mFiles[j] === "string" ? mFiles[j] : mFiles[j].rel);
        if (mr.toLowerCase() === tLow || mr.toLowerCase() === "mod_files/" + tLow) {
          var b2 = gfs.readFileBytes(mr);
          if (b2) return { bytes: b2, source: "memfs", path: mr };
        }
      }
    }
    return null;
  }

  function readAssetText(relPath) {
    var hit = readAssetBytes(relPath);
    if (!hit) return null;
    var text = (typeof hit.text === "string") ? hit.text : decodeGameText(hit.bytes);
    return { text: text, source: hit.source, path: hit.path };
  }

  function writeAssetText(relPath, source, text) {
    if (source === "project" && win.AzIdeFs && typeof win.AzIdeFs.writeFile === "function") {
      var proj = win.AzIdeFs.getActiveProject ? win.AzIdeFs.getActiveProject() : null;
      return win.AzIdeFs.writeFile(relPath, text, "text", proj ? proj.id : null);
    }
    if (win.AzGameFs && typeof win.AzGameFs.writeText === "function") {
      var res = win.AzGameFs.writeText(relPath, text);
      return Promise.resolve(res);
    }
    return Promise.reject(new Error("No writable filesystem available for " + relPath));
  }

  function listAllTextures() {
    var seen = Object.create(null);
    var out = [];

    function add(path, source) {
      var clean = normRel(path);
      if (!TEX_EXTS[extOf(clean)]) return;
      var key = source + ":" + clean.toLowerCase();
      if (seen[key]) return;
      seen[key] = 1;
      out.push({ path: clean, source: source, label: (source === "project" ? "[resmod] " : "") + clean });
    }

    var pFiles = collectProjectFiles();
    for (var i = 0; i < pFiles.length; i++) add(typeof pFiles[i] === "string" ? pFiles[i] : pFiles[i].path, "project");
    var mFiles = collectMemfsFiles();
    for (var j = 0; j < mFiles.length; j++) {
      var mr = normRel(typeof mFiles[j] === "string" ? mFiles[j] : mFiles[j].rel);
      if (mr.toLowerCase().indexOf("mod_files/") === 0) continue;
      add(mr, "memfs");
    }
    out.sort(function (a, b) {
      if (a.source !== b.source) return a.source === "project" ? -1 : 1;
      return a.path.localeCompare(b.path);
    });
    return out;
  }

  function resolveTextureCandidate(rawPath, allTex) {
    var clean = normRel(rawPath);
    if (!clean) return "";
    if (readAssetBytes(clean)) return clean;

    var low = clean.toLowerCase();
    for (var i = 0; i < allTex.length; i++) {
      var tp = allTex[i].path.replace(/^resmod\//i, "").toLowerCase();
      if (tp === low) return allTex[i].path;
    }
    var fname = baseName(clean).toLowerCase();
    if (win.AzGameFs && typeof win.AzGameFs.resolvePathsByName === "function") {
      var res = win.AzGameFs.resolvePathsByName(fname);
      if (res && res.length) {
        for (var r = 0; r < res.length; r++) {
          if (readAssetBytes(res[r])) return res[r];
        }
      }
    }
    for (var j = 0; j < allTex.length; j++) {
      if (baseName(allTex[j].path).toLowerCase() === fname) return allTex[j].path;
    }
    return "";
  }

  function discoverRelatedFromScripts(modelRelPath) {
    var codec = win.AzMmdCodec;
    var cleanModel = normRel(modelRelPath).replace(/^resmod\//i, "").replace(/^mod_files\//i, "");
    var stem = stemOf(cleanModel);
    var stemLow = stem.toLowerCase();
    var allTex = listAllTextures();

    // Gather ALL .txt scripts dynamically from project & MEMFS (zero hardcoded filenames!)
    var scriptEntries = [];
    var seenScr = Object.create(null);
    function enqueue(p, prio) {
      var c = normRel(p);
      if (!c || extOf(c) !== ".txt") return;
      var k = c.toLowerCase();
      if (seenScr[k]) return;
      seenScr[k] = 1;
      scriptEntries.push({ path: c, prio: prio });
    }

    var pFiles = collectProjectFiles();
    for (var pi = 0; pi < pFiles.length; pi++) {
      var pp = normRel(typeof pFiles[pi] === "string" ? pFiles[pi] : pFiles[pi].path);
      if (extOf(pp) === ".txt") enqueue(pp, 0);
    }
    var mFiles = collectMemfsFiles();
    for (var mi = 0; mi < mFiles.length; mi++) {
      var mp = normRel(typeof mFiles[mi] === "string" ? mFiles[mi] : mFiles[mi].rel);
      if (extOf(mp) !== ".txt") continue;
      if (mp.toLowerCase().indexOf("mod_files/") === 0) continue;
      var depth = mp.split("/").length;
      var isScripts = mp.toLowerCase().indexOf("scripts/") === 0;
      enqueue(mp, isScripts ? (10 + depth) : (30 + depth));
    }
    scriptEntries.sort(function (a, b) { return a.prio - b.prio || a.path.localeCompare(b.path); });

    var texMap = Object.create(null);
    var foundAnim = "";
    var refScript = "";

    for (var si = 0; si < scriptEntries.length; si++) {
      var se = scriptEntries[si];
      var sDoc = readAssetText(se.path);
      if (!sDoc || !sDoc.text) continue;
      var refs = codec.extractModelRefsFromScript(sDoc.text, cleanModel);
      if (!refs) continue;
      if (!refScript) refScript = sDoc.path;
      var projBoost = (sDoc.source === "project") ? 8 : 0;
      for (var ti = 0; ti < refs.textures.length; ti++) {
        var item = refs.textures[ti];
        var resolved = resolveTextureCandidate(item.path, allTex);
        if (!resolved) continue;
        var rk = resolved.toLowerCase();
        var sc = item.score + projBoost;
        if (!texMap[rk] || sc > texMap[rk].score) {
          texMap[rk] = { path: resolved, score: sc };
        }
      }
      if (!foundAnim && refs.animations.length) {
        for (var ai = 0; ai < refs.animations.length; ai++) {
          if (readAssetBytes(refs.animations[ai])) {
            foundAnim = refs.animations[ai];
            break;
          }
        }
      }
    }

    var scoredList = Object.keys(texMap).map(function (k) { return texMap[k]; });
    scoredList.sort(function (a, b) { return b.score - a.score; });

    // Exclude negative-scored incidental textures (e.g. $icon, $step_dust) if primary textures exist
    var positive = scoredList.filter(function (x) { return x.score > 0; });
    var foundTextures = (positive.length ? positive : scoredList).map(function (x) { return x.path; });

    // Fallback anim script discovery by stem across all known .txt files (no hardcoded paths)
    if (!foundAnim) {
      for (var fi = 0; fi < scriptEntries.length; fi++) {
        var base = baseName(scriptEntries[fi].path).toLowerCase();
        if (base === stemLow + "_anim.txt" || base === "anim_" + stemLow + ".txt") {
          foundAnim = scriptEntries[fi].path;
          break;
        }
      }
    }

    // Fallback texture discovery by matching stem across project + MEMFS
    if (!foundTextures.length) {
      for (var t2 = 0; t2 < allTex.length; t2++) {
        var ts = stemOf(allTex[t2].path).toLowerCase();
        if (ts === stemLow || ts.indexOf(stemLow + "_") === 0) {
          foundTextures.push(allTex[t2].path);
        }
      }
    }

    return {
      textures: foundTextures,
      animScript: foundAnim,
      refScript: refScript,
      allTextures: allTex
    };
  }

  /* ---------- Image Decoding ---------- */
  function decodeImageToRgba(bytes, filename) {
    var ext = extOf(filename);
    if (ext === ".tga" && win.AzTextureCodec && typeof win.AzTextureCodec.decodeTga === "function") {
      try {
        var tga = win.AzTextureCodec.decodeTga(bytes);
        var pix = tga.rgba || tga.pixels;
        if (!pix) throw new Error("Empty TGA pixel buffer");
        var c = document.createElement("canvas");
        c.width = tga.width; c.height = tga.height;
        var ctx2 = c.getContext("2d");
        var id = ctx2.createImageData(tga.width, tga.height);
        id.data.set(pix);
        ctx2.putImageData(id, 0, 0);
        return Promise.resolve({ width: tga.width, height: tga.height, rgba: pix, thumbUrl: c.toDataURL("image/png"), canvas: c });
      } catch (err) {
        return Promise.reject(err);
      }
    }
    return new Promise(function (resolve, reject) {
      var mime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg"
        : ext === ".bmp" ? "image/bmp"
        : ext === ".webp" ? "image/webp"
        : "image/png";
      var url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          var c = document.createElement("canvas");
          c.width = w; c.height = h;
          var ctx2 = c.getContext("2d");
          ctx2.drawImage(img, 0, 0);
          var rgba = ctx2.getImageData(0, 0, w, h).data;
          URL.revokeObjectURL(url);
          resolve({ width: w, height: h, rgba: new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength), thumbUrl: c.toDataURL("image/png"), canvas: c });
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("Failed to decode image " + baseName(filename)));
      };
      img.src = url;
    });
  }

  function canvasToPngUint8(canvas) {
    if (!canvas) return Promise.resolve(null);
    return new Promise(function (resolve) {
      if (canvas.toBlob) {
        canvas.toBlob(function (blob) {
          if (!blob) { resolve(null); return; }
          blob.arrayBuffer().then(function (ab) { resolve(new Uint8Array(ab)); }, function () { resolve(null); });
        }, "image/png");
      } else {
        try {
          var b64 = canvas.toDataURL("image/png").split(",")[1];
          var bin = atob(b64);
          var u8 = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
          resolve(u8);
        } catch (_) { resolve(null); }
      }
    });
  }

  function registerEditor() {
    if (!win.AzCustomEditors) return;
    win.AzCustomEditors.register({
      id: "mmd-viewer",
      priority: 18,
      fullWidth: true,
      labelRu: "3D-модель",
      labelEn: "3D Model",
      match: function (ctx) {
        if (!ctx) return false;
        var ext = String(ctx.ext || "").toLowerCase();
        if (ext === ".mmd" || ext === ".azm") return true;
        if (ctx.bytes && ctx.bytes.length >= 4) {
          return ctx.bytes[0] === 0x41 && ctx.bytes[1] === 0x5A && ctx.bytes[2] === 0x4D && ctx.bytes[3] === 0x31;
        }
        return false;
      },
      render: function (box, ctx) {
        var codec = win.AzMmdCodec;
        var glMod = win.AzMmdGl;
        var editMod = win.AzMmdEdit;
        var fmtBytes = ctx.formatBytes || fmtBytesFallback;
        var ext = String(ctx.ext || extOf(ctx.path) || ".mmd").toLowerCase();
        var disposed = false;

        var model = null;
        var parseError = "";
        try {
          model = codec.parseModel(ctx.bytes, ext);
        } catch (err) {
          parseError = String((err && err.message) || err);
        }

        var st = {
          workMode: "anim", // anim | model (for .mmd)
          mode: "textured",
          wireframe: false,
          grid: true,
          axes: true,
          twoSided: true,
          flipV: false,
          alphaCut: false,
          nearest: false,
          showBBox: false,
          showAnimBBox: true,
          showColl: true,
          showPoints: true,
          onion: false,
          onionRange: 2,
          turntable: false,
          zUp: !!(model && model.format === "azm" && (model.upAxis === 4 || model.upAxis === 5)),

          isWide: (win.innerWidth || 0) >= 1120,
          showLeftRail: true,
          showRightRail: true,
          leftTab: (model && model.numFrames > 1) ? "clips" : "parts",
          compactDrawer: "",
          clipQuery: "",
          texQuery: "",

          animScriptPath: "",
          animScriptSource: "",
          animScriptOrigText: "",
          clips: [],
          animBBox: { loaded: false, defaultBox: null, frameBoxes: [] },
          activeClip: -1,
          frameFloat: 1,
          playing: false,
          repeat: true,
          lerp: true,
          allFps: 10,
          speed: 1.0,
          sfxEnabled: false,
          lastPlayedIntFrame: -1,

          visibleParts: model ? model.parts.map(function (p) { return !p.hiddenByDefault; }) : [],

          texPath: "",
          texWidth: 0,
          texHeight: 0,
          texThumb: "",
          texCanvas: null,
          texCandidates: [],
          allTextures: [],
          matCanvases: Object.create(null),
          saving: false,
          glError: ""
        };

        var sfxCtx = null;
        var sfxBufCache = Object.create(null);
        var activeSfxNodes = [];
        var duckActive = false;

        function releaseDuckIfIdle() {
          if (activeSfxNodes.length === 0 && duckActive) {
            duckActive = false;
            if (win.AzGameAudioDuck && typeof win.AzGameAudioDuck.release === "function") win.AzGameAudioDuck.release();
          }
        }

        function stopAllSfx() {
          var list = activeSfxNodes.slice();
          activeSfxNodes = [];
          for (var i = 0; i < list.length; i++) {
            try { list[i].stop(); } catch (_) {}
            try { list[i].disconnect(); } catch (_) {}
          }
          releaseDuckIfIdle();
        }

        function playClipSound(relSound) {
          if (!st.sfxEnabled || !relSound || disposed) return;
          var Ctor = win.AudioContext || win.webkitAudioContext;
          if (!Ctor) return;
          if (!sfxCtx) sfxCtx = new Ctor();
          if (sfxCtx.state === "suspended") sfxCtx.resume().catch(function () {});

          var key = normRel(relSound).toLowerCase();
          function playBuf(buf) {
            if (!buf || disposed || !st.sfxEnabled || !sfxCtx) return;
            if (!duckActive && win.AzGameAudioDuck && typeof win.AzGameAudioDuck.acquire === "function") {
              duckActive = true;
              win.AzGameAudioDuck.acquire();
            }
            var src = sfxCtx.createBufferSource();
            var gain = sfxCtx.createGain();
            gain.gain.value = 0.7;
            src.buffer = buf;
            src.connect(gain);
            gain.connect(sfxCtx.destination);
            activeSfxNodes.push(src);
            src.onended = function () {
              activeSfxNodes = activeSfxNodes.filter(function (n) { return n !== src; });
              releaseDuckIfIdle();
            };
            try { src.start(0); } catch (_) {
              activeSfxNodes = activeSfxNodes.filter(function (n) { return n !== src; });
              releaseDuckIfIdle();
            }
          }

          if (sfxBufCache[key]) { playBuf(sfxBufCache[key]); return; }
          var hit = readAssetBytes(relSound);
          if (!hit || !hit.bytes) return;
          var ab = hit.bytes.buffer.slice(hit.bytes.byteOffset, hit.bytes.byteOffset + hit.bytes.byteLength);
          sfxCtx.decodeAudioData(ab).then(function (decoded) {
            if (disposed) return;
            sfxBufCache[key] = decoded;
            playBuf(decoded);
          }).catch(function () {});
        }

        var root = document.createElement("div");
        root.className = "azce-root azmv-root" + (st.isWide ? " is-wide" : "");
        box.innerHTML = "";
        box.appendChild(root);

        var renderer = null;
        var glCanvas = null;
        var tlCanvas = null;
        var tlCtx = null;
        var resizeObs = null;
        var themeObs = null;
        var rafId = 0;
        var lastTickMs = 0;
        var dirtyRender = true;
        var texLoadToken = 0;
        var TL_PAD_X = 10;
        var TL_BAR_TOP = 16;
        var TL_BAR_BOT_PAD = 7;
        var tlUi = {
          ctrlHeld: false,
          hoverClip: -1,
          hoverHandle: "",
          drag: null
        };

        var editCtrl = (editMod && model) ? editMod.createController({
          model: model,
          st: st,
          icon: mvIcon,
          getRenderer: function () { return renderer; },
          pushRendererOptions: function () { pushRendererOptions(); },
          requestDraw: function () { requestDraw(); },
          notify: function (t, m, k) { if (ctx.notify) ctx.notify(t, m, k); },
          onDirtySilent: function () {
            syncDirtyFlags();
            updateHeaderStats();
          },
          onSelectionChanged: function () {
            pushRendererOptions();
            renderEditPanels();
            requestDraw();
          },
          onModelMutated: function (topologyChanged) {
            syncDirtyFlags();
            updateHeaderStats();
            pushRendererOptions();
            renderClipsList();
            renderPartsList();
            renderEditPanels();
            updateDynamicReadouts();
            if (topologyChanged && !root.querySelector("#azmvTlCanvas") && model.numFrames > 1) {
              rebuildPreservingGl();
            }
            requestDraw();
          },
          onAnimMutated: function () {
            syncDirtyFlags();
            renderClipsList();
            renderEditPanels();
            updateDynamicReadouts();
            requestDraw();
          }
        }) : null;

        function isLightTheme() {
          return document.body && document.body.getAttribute("data-theme") === "light";
        }

        function currentClipObj() {
          if (st.activeClip >= 0 && st.activeClip < st.clips.length) {
            var c = st.clips[st.activeClip];
            if (c && c.hasRange) return c;
          }
          return null;
        }

        function clampFrame1(f) {
          var maxF = model ? Math.max(1, model.numFrames) : 1;
          return Math.max(1, Math.min(maxF, f));
        }

        function currentAnimBBox() {
          if (!st.animBBox || !st.animBBox.loaded) return null;
          return codec.getAnimBBoxForFrame(st.animBBox, st.frameFloat);
        }

        function syncDirtyFlags() {
          var mDirty = !!(editCtrl && editCtrl.state.dirtyModel);
          var aDirty = !!(editCtrl && editCtrl.state.dirtyAnim);
          if (typeof ctx.onDirtyChange === "function") ctx.onDirtyChange(mDirty || aDirty);

          var bSave = root.querySelector("#azmvBtnSave");
          if (bSave) {
            bSave.disabled = !mDirty || st.saving;
            bSave.classList.toggle("is-dirty", mDirty);
            bSave.classList.toggle("is-primary", !mDirty);
            bSave.textContent = mDirty ? T("Сохранить *", "Save *") : T("Сохранить", "Save");
          }
          var bUndo = root.querySelector("#azmvBtnUndo");
          var bRedo = root.querySelector("#azmvBtnRedo");
          if (bUndo) bUndo.disabled = !(editCtrl && editCtrl.canUndo());
          if (bRedo) bRedo.disabled = !(editCtrl && editCtrl.canRedo());

          var bSaveScr = root.querySelector("#azmvSaveScript");
          if (bSaveScr) {
            bSaveScr.disabled = !aDirty;
            bSaveScr.classList.toggle("is-dirty", aDirty);
            bSaveScr.textContent = aDirty ? T("Сохранить скрипт *", "Save script *") : T("Сохранить скрипт", "Save script");
          }
        }

        function doSaveModel(afterCb) {
          if (!model || model.format !== "mmd" || !ctx.onSaveBytes || st.saving) return;
          st.saving = true;
          syncDirtyFlags();
          try {
            var outBytes = codec.serializeMmd(model);
            Promise.resolve(ctx.onSaveBytes(outBytes)).then(function () {
              st.saving = false;
              ctx.bytes = outBytes;
              ctx.edited = true;
              if (ctx.source === "memfs") ctx.hasOriginal = true;
              if (editCtrl) editCtrl.state.dirtyModel = false;
              syncDirtyFlags();
              updateHeaderStats();
              var bRev = root.querySelector("#azmvBtnRevert");
              if (bRev) bRev.disabled = !ctx.hasOriginal;
              if (ctx.notify) ctx.notify(T("Модель сохранена", "Model saved"), baseName(ctx.path) + " (" + fmtBytes(outBytes.byteLength) + ")", "ok");
              if (afterCb) afterCb();
            }).catch(function (err) {
              st.saving = false;
              syncDirtyFlags();
              if (ctx.notify) ctx.notify(T("Ошибка сохранения", "Save error"), String((err && err.message) || err), "err");
            });
          } catch (err) {
            st.saving = false;
            syncDirtyFlags();
            if (ctx.notify) ctx.notify(T("Ошибка сериализации", "Serialize error"), String((err && err.message) || err), "err");
          }
        }

        function doSaveAnimScript() {
          if (!editCtrl || !model) return;
          var targetPath = st.animScriptPath;
          var targetSource = st.animScriptSource;
          if (!targetPath) {
            var stem = stemOf(ctx.path) || "model";
            targetPath = (ctx.source === "project" ? "resmod/scripts/" : "scripts/") + stem + "_anim.txt";
            targetSource = ctx.source === "project" ? "project" : "memfs";
          }
          var baseText = st.animScriptOrigText;
          if (!baseText && st.animScriptPath) {
            var fresh = readAssetText(st.animScriptPath);
            baseText = fresh ? fresh.text : "";
          }
          var nextText = codec.applyAnimScriptEdits(baseText, st.clips);
          writeAssetText(targetPath, targetSource, nextText).then(function () {
            st.animScriptPath = targetPath;
            st.animScriptSource = targetSource;
            st.animScriptOrigText = nextText;
            var reparsed = codec.parseAnimScript(nextText);
            st.clips = reparsed.clips;
            if (st.activeClip >= st.clips.length) st.activeClip = st.clips.length - 1;
            editCtrl.state.dirtyAnim = false;
            syncDirtyFlags();
            renderClipsList();
            if (ctx.notify) ctx.notify(T("Скрипт анимации сохранён", "Animation script saved"), targetPath, "ok");
          }).catch(function (err) {
            if (ctx.notify) ctx.notify(T("Ошибка сохранения скрипта", "Script save error"), String((err && err.message) || err), "err");
          });
        }

        function pushRendererOptions() {
          if (!renderer) return;
          var ov = editCtrl ? editCtrl.getOverlayOptions() : {};
          renderer.setOptions({
            mode: st.mode,
            wireframe: st.wireframe,
            grid: st.grid,
            axes: st.axes,
            twoSided: st.twoSided,
            flipV: st.flipV,
            alphaCut: st.alphaCut,
            nearest: st.nearest,
            showBBox: st.showBBox,
            showAnimBBox: st.showAnimBBox,
            showColl: st.showColl,
            showPoints: st.showPoints,
            onion: st.onion,
            onionRange: st.onionRange,
            zUp: st.zUp,
            visibleParts: st.visibleParts,
            animBBox: currentAnimBBox(),
            lightTheme: isLightTheme(),
            editMode: !!ov.editMode,
            selectKind: ov.selectKind || "parts",
            selectedVerts: ov.selectedVerts || null,
            gizmoMode: ov.gizmoMode || "move",
            gizmoCenter: ov.gizmoCenter || null,
            gizmoHoverAxis: ov.gizmoHoverAxis != null ? ov.gizmoHoverAxis : -1,
            gizmoActiveAxis: ov.gizmoActiveAxis != null ? ov.gizmoActiveAxis : -1
          });
        }

        function requestDraw() {
          dirtyRender = true;
          if (!rafId && !disposed) {
            lastTickMs = performance.now();
            rafId = win.requestAnimationFrame(tick);
          }
        }

        function updateHeaderStats() {
          if (!model) return;
          var el = root.querySelector("#azmvMetaLine");
          if (el) {
            var approxBytes = model.format === "mmd"
              ? (20 + model.numFrames * (model.numVerts * 32 + model.numIndices * 2))
              : ctx.bytes.length;
            var s = (model.numFrames > 1 ? (model.numFrames + " " + T("к.", "fr.") + " · ") : "") +
              model.numVerts.toLocaleString() + " v · " +
              model.numTris.toLocaleString() + " △ · " +
              model.parts.length + " " + T("ч.", "p.") + " · " +
              fmtBytes(approxBytes);
            if (model.format === "azm") s += " · Up " + model.upAxisName;
            el.textContent = s;
          }
          var cntClips = root.querySelector("#azmvClipsCnt");
          if (cntClips) cntClips.textContent = String(st.clips.length);
          var cntParts = root.querySelector("#azmvPartsCnt");
          if (cntParts) cntParts.textContent = String(model.parts.length);
          var pillEdit = root.querySelector("#azmvPillEdited");
          if (pillEdit) pillEdit.classList.toggle("hidden", !ctx.edited);
        }

        function updateDynamicReadouts() {
          if (!model) return;
          var frInt = Math.max(1, Math.min(model.numFrames, Math.round(st.frameFloat)));
          var frEl = root.querySelector("#azmvFrameReadout");
          if (frEl) {
            var clip = currentClipObj();
            var extra = clip ? (" · " + clip.name + " [" + clip.rangeStart + ".." + clip.rangeEnd + "]") : "";
            frEl.textContent = padFrame(frInt, model.numFrames) + " / " + model.numFrames + extra;
          }
          var mStep = root.querySelector("#azmvModelFrameNum");
          if (mStep) mStep.textContent = padFrame(frInt, model.numFrames) + " / " + model.numFrames;

          var hudClip = root.querySelector("#azmvHudStatus");
          if (hudClip) {
            var parts = [];
            if (st.workMode === "model") {
              parts.push(T("Режим модели", "Model edit"));
              if (editCtrl && editCtrl.state.selection.length) {
                parts.push(T("выбрано ", "selected ") + editCtrl.state.selection.length + " v");
              }
            }
            if (st.texPath) parts.push(baseName(st.texPath) + (st.texWidth ? (" " + st.texWidth + "×" + st.texHeight) : ""));
            else if (model.format === "mmd") parts.push(T("Без текстуры", "No texture"));
            var cl = currentClipObj();
            if (st.workMode !== "model" && cl) parts.push(cl.name + " (" + cl.fps + " fps)");
            else if (model.numFrames > 1) parts.push(T("Кадр ", "Frame ") + frInt + "/" + model.numFrames);
            hudClip.textContent = parts.join(" · ");
          }
          var bbEl = root.querySelector("#azmvBBoxReadout");
          if (bbEl) {
            var fb = model.frameBounds[frInt - 1] || model.bounds;
            var ab = currentAnimBBox();
            var h = "";
            if (fb && fb.valid) {
              h += '<div class="azmv-bb-row"><span class="azmv-bb-dot is-geo"></span><span>Geo: ' +
                fmtCoord(fb.size[0]) + " × " + fmtCoord(fb.size[1]) + " × " + fmtCoord(fb.size[2]) + "</span></div>";
            }
            if (ab) {
              h += '<div class="azmv-bb-row"><span class="azmv-bb-dot ' + (ab.isOverride ? "is-ovr" : "is-def") + '"></span><span>' +
                (ab.isOverride ? ("$frame_bbox #" + ab.frame) : "$default_bbox") + ": [" +
                fmtCoord(ab.min[0]) + ", " + fmtCoord(ab.min[1]) + ", " + fmtCoord(ab.min[2]) + "] → [" +
                fmtCoord(ab.max[0]) + ", " + fmtCoord(ab.max[1]) + ", " + fmtCoord(ab.max[2]) + "]</span></div>";
            }
            bbEl.innerHTML = h;
          }
          drawTimeline();
        }

        function getTimelineGeom() {
          if (!tlCanvas || !model || model.numFrames <= 1) return null;
          var rect = tlCanvas.getBoundingClientRect();
          if (rect.width <= 1 || rect.height <= 1) return null;
          var cw = rect.width;
          var ch = rect.height;
          var usable = Math.max(1, cw - TL_PAD_X * 2);
          var maxF = Math.max(1, model.numFrames);
          var denom = Math.max(1, maxF - 1);
          var barY = TL_BAR_TOP;
          var barH = Math.max(14, ch - TL_BAR_TOP - TL_BAR_BOT_PAD);
          return {
            rect: rect,
            cw: cw,
            ch: ch,
            usable: usable,
            maxF: maxF,
            denom: denom,
            barY: barY,
            barH: barH,
            fx: function (frame1) { return TL_PAD_X + ((frame1 - 1) / denom) * usable; },
            xToFrame: function (lx, snap) {
              var norm = Math.max(0, Math.min(1, (lx - TL_PAD_X) / usable));
              var f = 1 + norm * Math.max(0, maxF - 1);
              return snap ? Math.round(f) : f;
            }
          };
        }

        function getClipBarRect(c, geom) {
          var lo = clampFrame1(Math.min(c.rangeStart, c.rangeEnd));
          var hi = clampFrame1(Math.max(c.rangeStart, c.rangeEnd));
          var x0 = geom.fx(lo);
          var x1 = Math.max(x0 + 4, geom.fx(hi));
          return { lo: lo, hi: hi, x0: x0, x1: x1, y: geom.barY, h: geom.barH, cy: geom.barY + geom.barH * 0.5 };
        }

        function hitTestTimelineClips(lx, ly, geom) {
          var curClip = currentClipObj();
          var activeHit = false;
          var activeHandle = "";
          if (curClip) {
            var ar = getClipBarRect(curClip, geom);
            if (ly >= ar.y - 4 && ly <= ar.y + ar.h + 4) {
              var dl = Math.abs(lx - ar.x0);
              var dr = Math.abs(lx - ar.x1);
              var hitR = 8;
              if (dl <= hitR && dl <= dr) activeHandle = "left";
              else if (dr <= hitR) activeHandle = "right";
              else if (lx >= ar.x0 && lx <= ar.x1) activeHandle = "move";
            }
            if (ly >= ar.y - 1 && ly <= ar.y + ar.h + 2 && lx >= ar.x0 - 2 && lx <= ar.x1 + 2) {
              activeHit = true;
            }
          }
          var hoveredClips = [];
          var bestInactive = -1;
          var bestInactiveW = Infinity;
          for (var ci = 0; ci < st.clips.length; ci++) {
            var c = st.clips[ci];
            if (!c.hasRange) continue;
            var r = getClipBarRect(c, geom);
            if (lx >= r.x0 - 1 && lx <= r.x1 + 1) {
              hoveredClips.push(ci);
              if (ly >= geom.barY && ci !== st.activeClip) {
                var bw = r.x1 - r.x0;
                if (bw < bestInactiveW) {
                  bestInactiveW = bw;
                  bestInactive = ci;
                }
              }
            }
          }
          return {
            activeHit: activeHit,
            activeHandle: activeHandle,
            hoveredClips: hoveredClips,
            bestInactive: bestInactive
          };
        }

        function drawTimeline() {
          if (!tlCanvas || !tlCtx || !model || model.numFrames <= 1) return;
          var geom = getTimelineGeom();
          if (!geom) return;
          var dpr = Math.min(win.devicePixelRatio || 1, 2);
          var w = Math.max(1, Math.round(geom.cw * dpr));
          var h = Math.max(1, Math.round(geom.ch * dpr));
          if (tlCanvas.width !== w || tlCanvas.height !== h) { tlCanvas.width = w; tlCanvas.height = h; }
          var ctx2 = tlCtx;
          ctx2.save();
          ctx2.scale(dpr, dpr);
          var cw = geom.cw, ch = geom.ch;
          var light = isLightTheme();

          ctx2.fillStyle = light ? "#e6ecf5" : "rgba(7, 11, 22, 0.92)";
          ctx2.fillRect(0, 0, cw, ch);

          var padX = TL_PAD_X;
          var usable = geom.usable;
          var maxF = geom.maxF;
          var fx = geom.fx;

          // Top ruler ticks & frame numbers
          var majorStep = maxF <= 20 ? 5 : (maxF <= 60 ? 10 : (maxF <= 220 ? 20 : 50));
          var minorStep = majorStep >= 20 ? 5 : 1;
          ctx2.font = "9.5px 'JetBrains Mono', monospace";
          ctx2.textAlign = "center";
          ctx2.textBaseline = "top";
          for (var f = 1; f <= maxF; f++) {
            var isMaj = (f === 1 || f === maxF || f % majorStep === 0);
            if (!isMaj && (f % minorStep !== 0 || usable / maxF < 2)) continue;
            var tx = fx(f);
            ctx2.strokeStyle = isMaj
              ? (light ? "rgba(51, 65, 85, 0.45)" : "rgba(148, 163, 184, 0.45)")
              : (light ? "rgba(100, 116, 139, 0.22)" : "rgba(148, 163, 184, 0.16)");
            ctx2.lineWidth = 1;
            ctx2.beginPath();
            ctx2.moveTo(tx + 0.5, isMaj ? 10 : 13);
            ctx2.lineTo(tx + 0.5, geom.barY);
            ctx2.stroke();
            if (isMaj && (f === 1 || f === maxF || (tx > padX + 18 && tx < cw - padX - 18))) {
              ctx2.fillStyle = light ? "#475569" : "#94a3b8";
              ctx2.fillText(String(f), tx, 1);
            }
          }

          var curClip = currentClipObj();
          var rangeEditing = !!(tlUi.drag && tlUi.drag.kind === "range");
          var showHandles = !!(editCtrl && editCtrl.editable && curClip && (tlUi.ctrlHeld || rangeEditing));

          // Collect clip bar rects
          var barItems = [];
          var activeBar = null;
          var hoverBar = null;
          for (var ci = 0; ci < st.clips.length; ci++) {
            var c = st.clips[ci];
            if (!c.hasRange) continue;
            var br = getClipBarRect(c, geom);
            var item = { ci: ci, c: c, r: br };
            barItems.push(item);
            if (ci === st.activeClip) activeBar = item;
            else if (ci === tlUi.hoverClip) hoverBar = item;
          }

          // Draw inactive clip bars first
          for (var bi0 = 0; bi0 < barItems.length; bi0++) {
            var it0 = barItems[bi0];
            if (it0.ci === st.activeClip) continue;
            var r0 = it0.r;
            var isHov = (it0.ci === tlUi.hoverClip);
            ctx2.fillStyle = isHov
              ? (light ? "rgba(2, 132, 199, 0.15)" : "rgba(56, 189, 248, 0.16)")
              : (light ? "rgba(100, 116, 139, 0.14)" : "rgba(148, 163, 184, 0.12)");
            ctx2.fillRect(r0.x0, r0.y, r0.x1 - r0.x0, r0.h);
            ctx2.strokeStyle = isHov
              ? (light ? "rgba(2, 132, 199, 0.58)" : "rgba(56, 189, 248, 0.55)")
              : (light ? "rgba(100, 116, 139, 0.28)" : "rgba(148, 163, 184, 0.24)");
            ctx2.lineWidth = 1;
            ctx2.strokeRect(r0.x0 + 0.5, r0.y + 0.5, Math.max(1, r0.x1 - r0.x0 - 1), Math.max(1, r0.h - 1));
          }

          // Draw active clip bar on top
          if (activeBar) {
            var ar = activeBar.r;
            ctx2.fillStyle = showHandles
              ? (light ? "rgba(2, 132, 199, 0.30)" : "rgba(56, 189, 248, 0.30)")
              : (light ? "rgba(2, 132, 199, 0.24)" : "rgba(56, 189, 248, 0.24)");
            ctx2.fillRect(ar.x0, ar.y, ar.x1 - ar.x0, ar.h);
            ctx2.strokeStyle = showHandles
              ? (light ? "#0369a1" : "#7dd3fc")
              : (light ? "#0284c7" : "#38bdf8");
            ctx2.lineWidth = showHandles ? 1.6 : 1.25;
            ctx2.strokeRect(ar.x0 + 0.5, ar.y + 0.5, Math.max(1, ar.x1 - ar.x0 - 1), Math.max(1, ar.h - 1));
          }

          // Draw animation names inside bars (priority: active -> hovered -> left-to-right, no overlapping text)
          var labelSpans = [];
          function drawBarLabel(it, isAct, isHov) {
            if (!it || !it.c || !it.c.name) return;
            var r = it.r;
            var inset = (isAct && showHandles) ? 8 : 3;
            var avail = (r.x1 - inset) - (r.x0 + inset);
            if (avail < 12) return;
            for (var si = 0; si < labelSpans.length; si++) {
              var sp = labelSpans[si];
              if (Math.min(r.x1, sp[1]) - Math.max(r.x0, sp[0]) > 4) return;
            }
            ctx2.save();
            ctx2.beginPath();
            ctx2.rect(r.x0 + inset, r.y, avail, r.h);
            ctx2.clip();
            ctx2.font = (isAct ? "600 10px" : "500 9.5px") + " 'JetBrains Mono', sans-serif";
            ctx2.textBaseline = "middle";
            ctx2.fillStyle = isAct
              ? (light ? "#075985" : "#e0f2fe")
              : (isHov
                  ? (light ? "#0369a1" : "#bae6fd")
                  : (light ? "rgba(51, 65, 85, 0.86)" : "rgba(203, 213, 225, 0.82)"));
            var txt = it.c.name;
            var tw = ctx2.measureText(txt).width;
            if (tw <= avail) {
              ctx2.textAlign = "center";
              ctx2.fillText(txt, (r.x0 + r.x1) * 0.5, r.cy + 0.5);
            } else {
              var ell = "…";
              var cut = txt;
              while (cut.length > 1 && ctx2.measureText(cut + ell).width > avail) {
                cut = cut.slice(0, -1);
              }
              ctx2.textAlign = "left";
              ctx2.fillText(cut.length ? (cut + ell) : ell, r.x0 + inset, r.cy + 0.5);
            }
            ctx2.restore();
            labelSpans.push([r.x0, r.x1]);
          }

          if (activeBar) drawBarLabel(activeBar, true, false);
          if (hoverBar) drawBarLabel(hoverBar, false, true);
          for (var bi1 = 0; bi1 < barItems.length; bi1++) {
            var it1 = barItems[bi1];
            if (it1 === activeBar || it1 === hoverBar) continue;
            drawBarLabel(it1, false, false);
          }

          if (st.animBBox && st.animBBox.frameBoxes && st.animBBox.frameBoxes.length) {
            ctx2.fillStyle = light ? "#7c3aed" : "#a78bfa";
            for (var bi = 0; bi < st.animBBox.frameBoxes.length; bi++) {
              var bx = fx(clampFrame1(st.animBBox.frameBoxes[bi].frame));
              ctx2.fillRect(bx - 1.5, ch - 5, 3, 4);
            }
          }

          var sClips = curClip ? [curClip] : st.clips;
          ctx2.fillStyle = "#f59e0b";
          for (var sci = 0; sci < sClips.length; sci++) {
            var sc = sClips[sci];
            for (var fsi = 0; fsi < sc.frameSounds.length; fsi++) {
              var sx = fx(clampFrame1(sc.frameSounds[fsi].frame));
              var sy = ch - 5;
              ctx2.beginPath();
              ctx2.moveTo(sx, sy - 3.5); ctx2.lineTo(sx + 3.5, sy);
              ctx2.lineTo(sx, sy + 3.5); ctx2.lineTo(sx - 3.5, sy);
              ctx2.closePath(); ctx2.fill();
            }
          }

          if (st.onion) {
            var curI = Math.round(st.frameFloat);
            var ox0 = fx(clampFrame1(curI - st.onionRange));
            var ox1 = fx(clampFrame1(curI + st.onionRange));
            ctx2.fillStyle = "rgba(56, 189, 248, 0.16)";
            ctx2.fillRect(ox0, geom.barY, fx(curI) - ox0, geom.barH);
            ctx2.fillStyle = "rgba(251, 191, 36, 0.16)";
            ctx2.fillRect(fx(curI), geom.barY, ox1 - fx(curI), geom.barH);
          }

          var px = fx(clampFrame1(st.frameFloat));
          ctx2.strokeStyle = light ? "#0369a1" : "#38bdf8";
          ctx2.lineWidth = 2;
          ctx2.beginPath(); ctx2.moveTo(px, 11); ctx2.lineTo(px, ch); ctx2.stroke();
          ctx2.fillStyle = light ? "#0369a1" : "#38bdf8";
          ctx2.beginPath(); ctx2.moveTo(px - 4.5, 11); ctx2.lineTo(px + 4.5, 11); ctx2.lineTo(px, 17); ctx2.closePath(); ctx2.fill();

          // Ctrl $range resize handles (left & right dots on active clip bar)
          if (showHandles && activeBar) {
            var hr = activeBar.r;
            var activeMode = rangeEditing ? tlUi.drag.mode : tlUi.hoverHandle;
            var dots = [
              { x: hr.x0, y: hr.cy, hot: activeMode === "left" },
              { x: hr.x1, y: hr.cy, hot: activeMode === "right" }
            ];
            for (var di = 0; di < dots.length; di++) {
              var dt0 = dots[di];
              var rad = dt0.hot ? 5.5 : 4.5;
              ctx2.beginPath();
              ctx2.arc(dt0.x, dt0.y, rad, 0, Math.PI * 2);
              ctx2.fillStyle = dt0.hot ? "#38bdf8" : "#f8fafc";
              ctx2.fill();
              ctx2.lineWidth = 1.8;
              ctx2.strokeStyle = light ? "#0369a1" : "#0284c7";
              ctx2.stroke();
            }
          }

          ctx2.restore();
        }

        function tick(nowMs) {
          rafId = 0;
          if (disposed) return;
          var dt = Math.min(0.1, Math.max(0, (nowMs - lastTickMs) / 1000));
          lastTickMs = nowMs;

          var keepGoing = false;
          if (st.playing && st.workMode !== "model" && model && model.numFrames > 1) {
            keepGoing = true;
            var clip = currentClipObj();
            var rStart = clip ? clampFrame1(clip.rangeStart) : 1;
            var rEnd = clip ? clampFrame1(clip.rangeEnd) : model.numFrames;
            var reverse = rEnd < rStart;
            var lo = Math.min(rStart, rEnd);
            var hi = Math.max(rStart, rEnd);
            var fps = clip ? clip.fps : st.allFps;
            var looping = clip ? (clip.loop || st.repeat) : st.repeat;

            var adv = dt * fps * st.speed;
            st.frameFloat += reverse ? -adv : adv;

            if (looping) {
              var span = hi - lo;
              if (span <= 0) st.frameFloat = lo;
              else {
                var rem = (st.frameFloat - lo) % span;
                if (rem < 0) rem += span;
                st.frameFloat = lo + rem;
              }
            } else {
              if (reverse ? (st.frameFloat <= lo) : (st.frameFloat >= hi)) {
                st.frameFloat = reverse ? lo : hi;
                st.playing = false;
                keepGoing = false;
                syncPlayButton();
              }
            }

            var intF = Math.round(st.frameFloat);
            if (intF !== st.lastPlayedIntFrame) {
              st.lastPlayedIntFrame = intF;
              if (clip && st.sfxEnabled && clip.frameSounds.length) {
                for (var fi = 0; fi < clip.frameSounds.length; fi++) {
                  if (clip.frameSounds[fi].frame === intF) playClipSound(clip.frameSounds[fi].sound);
                }
              }
            }

            dirtyRender = true;
            updateDynamicReadouts();
          }

          if (st.turntable && renderer) {
            renderer.camera.yaw += dt * 0.72;
            dirtyRender = true;
            keepGoing = true;
          }

          if (dirtyRender && renderer && model) {
            dirtyRender = false;
            var useLerp = st.workMode !== "model" && st.lerp;
            pushRendererOptions();
            renderer.render(Math.max(0, st.frameFloat - 1), useLerp);
          }

          if (keepGoing && !disposed) rafId = win.requestAnimationFrame(tick);
        }

        function syncPlayButton() {
          var btn = root.querySelector("#azmvBtnPlay");
          if (!btn) return;
          btn.classList.toggle("is-primary", st.playing);
          btn.innerHTML = mvIcon(st.playing ? "pause" : "play", 14);
          var tip = st.playing ? T("Пауза (Space)", "Pause (Space)") : T("Воспроизвести (Space)", "Play (Space)");
          btn.title = tip;
          btn.setAttribute("aria-label", tip);
        }

        function selectClip(idx, autoPlay) {
          stopAllSfx();
          st.activeClip = idx;
          if (idx >= 0 && idx < st.clips.length) {
            var c = st.clips[idx];
            st.lerp = c.lerp;
            if (c.hasRange) st.frameFloat = clampFrame1(c.startframe != null ? c.startframe : c.rangeStart);
            st.lastPlayedIntFrame = Math.round(st.frameFloat);
            if (autoPlay && st.workMode !== "model" && model && model.numFrames > 1) {
              st.playing = true;
              if (c.startSound && c.startSound.sound) playClipSound(c.startSound.sound);
            }
          } else {
            st.frameFloat = 1;
            st.lastPlayedIntFrame = 1;
            if (autoPlay && st.workMode !== "model" && model && model.numFrames > 1) st.playing = true;
          }
          var lerpBtn = root.querySelector("#azmvBtnLerp");
          if (lerpBtn) lerpBtn.classList.toggle("is-primary", st.lerp);
          syncPlayButton();
          renderClipsList();
          renderEditPanels();
          updateDynamicReadouts();
          requestDraw();
        }

        function setFrame(f1, stopPlay) {
          if (editCtrl && editCtrl.finalizeTx) editCtrl.finalizeTx();
          if (stopPlay) {
            st.playing = false;
            stopAllSfx();
            syncPlayButton();
          }
          st.frameFloat = clampFrame1(f1);
          st.lastPlayedIntFrame = Math.round(st.frameFloat);
          renderEditPanels();
          updateDynamicReadouts();
          requestDraw();
        }

        function setWorkMode(nextMode) {
          if (editCtrl && editCtrl.finalizeTx) editCtrl.finalizeTx();
          if (!editCtrl || !editCtrl.editable) nextMode = "anim";
          st.workMode = nextMode === "model" ? "model" : "anim";
          if (st.workMode === "model") {
            st.playing = false;
            stopAllSfx();
            st.frameFloat = Math.round(st.frameFloat);
          }
          syncModeUi();
          renderEditPanels();
          pushRendererOptions();
          updateDynamicReadouts();
          requestDraw();
        }

        function renderEditPanels() {
          if (!editCtrl || !editCtrl.editable) return;
          var ml = root.querySelector("#azmvModelLeftPane");
          var mr = root.querySelector("#azmvModelRightPane");
          var af = root.querySelector("#azmvAnimFrameCard");
          if (st.workMode === "model") {
            if (ml) editCtrl.renderModelLeftPanel(ml);
            if (mr) editCtrl.renderModelRightPanel(mr);
          } else {
            if (af) editCtrl.renderAnimFramePanel(af);
          }
        }

        function loadMainTextureFromPath(relPath) {
          if (!relPath) {
            st.texPath = ""; st.texWidth = 0; st.texHeight = 0; st.texThumb = ""; st.texCanvas = null;
            if (renderer) renderer.setTextureRgba(0, 0, null);
            updateTextureUi();
            updateDynamicReadouts();
            requestDraw();
            return;
          }
          var hit = readAssetBytes(relPath);
          if (!hit || !hit.bytes) return;
          var myTok = ++texLoadToken;
          decodeImageToRgba(hit.bytes, hit.path).then(function (img) {
            if (disposed || myTok !== texLoadToken) return;
            st.texPath = hit.path;
            st.texWidth = img.width;
            st.texHeight = img.height;
            st.texThumb = img.thumbUrl;
            st.texCanvas = img.canvas;
            if (renderer) renderer.setTextureRgba(img.width, img.height, img.rgba);
            updateTextureUi();
            if (st.workMode === "model") renderEditPanels();
            updateDynamicReadouts();
            requestDraw();
          }).catch(function () {});
        }

        function loadMainTextureFromFile(file) {
          if (!file) return;
          var myTok = ++texLoadToken;
          file.arrayBuffer().then(function (ab) {
            return decodeImageToRgba(new Uint8Array(ab), file.name);
          }).then(function (img) {
            if (disposed || myTok !== texLoadToken) return;
            st.texPath = file.name + " (local)";
            st.texWidth = img.width;
            st.texHeight = img.height;
            st.texThumb = img.thumbUrl;
            st.texCanvas = img.canvas;
            if (renderer) renderer.setTextureRgba(img.width, img.height, img.rgba);
            updateTextureUi();
            if (st.workMode === "model") renderEditPanels();
            updateDynamicReadouts();
            requestDraw();
            if (ctx.notify) ctx.notify(T("Текстура загружена", "Texture loaded"), file.name + " (" + img.width + "×" + img.height + ")", "ok");
          }).catch(function (err) {
            if (ctx.notify) ctx.notify(T("Ошибка текстуры", "Texture error"), String((err && err.message) || err), "err");
          });
        }

        function loadAzmMaterialTextures() {
          if (!model || model.format !== "azm" || !model.materials.length) return;
          model.materials.forEach(function (mat, mi) {
            if (!mat.texture) return;
            var hit = readAssetBytes(mat.texture);
            if (!hit && win.AzGameFs && typeof win.AzGameFs.resolvePathsByName === "function") {
              var resolved = win.AzGameFs.resolvePathsByName(baseName(mat.texture));
              if (resolved && resolved.length) hit = readAssetBytes(resolved[0]);
            }
            if (!hit || !hit.bytes) return;
            decodeImageToRgba(hit.bytes, hit.path).then(function (img) {
              if (disposed) return;
              st.matCanvases[mi] = img.canvas;
              if (renderer) renderer.setMaterialTextureRgba(mi, img.width, img.height, img.rgba);
              if (mi === 0 && !st.texPath) {
                st.texPath = hit.path; st.texWidth = img.width; st.texHeight = img.height;
                st.texThumb = img.thumbUrl; st.texCanvas = img.canvas;
                updateTextureUi();
              }
              requestDraw();
            }).catch(function () {});
          });
        }

        function loadAnimScript(relPath) {
          st.animScriptPath = "";
          st.animScriptSource = "";
          st.animScriptOrigText = "";
          st.clips = [];
          st.animBBox = { loaded: false, defaultBox: null, frameBoxes: [] };
          st.activeClip = -1;
          if (!relPath) return;
          var doc = readAssetText(relPath);
          if (!doc || !doc.text) return;
          var parsed = codec.parseAnimScript(doc.text);
          var bbox = codec.parseAnimBBox(doc.text);
          if (parsed.clips.length || bbox.loaded) {
            st.animScriptPath = doc.path;
            st.animScriptSource = doc.source;
            st.animScriptOrigText = doc.text;
            st.clips = parsed.clips;
            st.animBBox = bbox;
            if (st.clips.length) {
              var first = st.clips[0];
              st.activeClip = 0;
              st.lerp = first.lerp;
              if (first.hasRange) st.frameFloat = clampFrame1(first.startframe != null ? first.startframe : first.rangeStart);
            }
          }
        }

        function runAutoDiscovery() {
          if (!model) return;
          var disc = discoverRelatedFromScripts(ctx.path);
          st.texCandidates = disc.textures;
          st.allTextures = disc.allTextures;
          if (model.numFrames > 1 && disc.animScript) loadAnimScript(disc.animScript);
          if (model.format === "azm") loadAzmMaterialTextures();
          if (disc.textures.length) loadMainTextureFromPath(disc.textures[0]);
        }

        function updateTextureUi() {
          var prev = root.querySelector("#azmvTexThumb");
          if (prev) {
            if (st.texThumb) {
              prev.innerHTML = '<img src="' + st.texThumb + '" alt="">';
              prev.classList.remove("is-empty");
            } else {
              prev.innerHTML = '<span>' + escHtml(T("Нет текстуры", "No texture")) + "</span>";
              prev.classList.add("is-empty");
            }
          }
          var nameEl = root.querySelector("#azmvTexName");
          if (nameEl) {
            nameEl.textContent = st.texPath ? baseName(st.texPath) : T("Не выбрана", "None");
            nameEl.title = st.texPath || "";
          }
          var dimsEl = root.querySelector("#azmvTexDims");
          if (dimsEl) {
            dimsEl.textContent = st.texWidth ? (st.texWidth + " × " + st.texHeight) : "";
          }
          var clr = root.querySelector("#azmvTexClear");
          if (clr) clr.disabled = !st.texPath;
          var chips = root.querySelectorAll("[data-tex-chip]");
          for (var i = 0; i < chips.length; i++) {
            chips[i].classList.toggle("is-primary", chips[i].getAttribute("data-tex-chip").toLowerCase() === st.texPath.toLowerCase());
          }
        }

        function renderTexPickerList() {
          var host = root.querySelector("#azmvTexList");
          if (!host) return;
          var q = st.texQuery.trim().toLowerCase();
          var items = q
            ? st.allTextures.filter(function (it) { return it.path.toLowerCase().indexOf(q) !== -1; })
            : st.allTextures.slice(0, 60);
          if (!items.length) {
            host.innerHTML = '<div class="azmv-empty-hint">' + escHtml(T("Ничего не найдено", "No matches")) + "</div>";
            return;
          }
          host.innerHTML = items.slice(0, 80).map(function (it) {
            var active = st.texPath.toLowerCase() === it.path.toLowerCase();
            return '<button type="button" class="azmv-list-item' + (active ? " is-active" : "") + '" data-pick-tex="' + escHtml(it.path) + '" title="' + escHtml(it.path) + '">' +
              '<span class="azmv-item-name">' + escHtml(baseName(it.path)) + "</span>" +
              '<span class="azmv-item-sub">' + escHtml(it.source === "project" ? "resmod" : it.path.split("/").slice(0, -1).join("/")) + "</span>" +
            "</button>";
          }).join("");
        }

        function renderClipsList() {
          var host = root.querySelector("#azmvClipsList");
          if (!host || !model) return;
          var q = st.clipQuery.trim().toLowerCase();
          var html = "";
          if (!q && model.numFrames > 1) {
            html +=
              '<div class="azmv-clip-row' + (st.activeClip === -1 ? " is-active" : "") + '" data-clip="-1">' +
                '<div class="azmv-clip-top"><span class="azmv-clip-name">' + escHtml(T("Весь файл", "Whole file")) + '</span><span class="azmv-clip-range">1..' + model.numFrames + "</span></div>" +
                '<div class="azmv-clip-tags"><span class="azmv-tag">' + st.allFps + " fps</span></div>" +
              "</div>";
          }
          var shown = 0;
          var editIdx = editCtrl ? editCtrl.state.clipEditIndex : -1;
          for (var i = 0; i < st.clips.length; i++) {
            var c = st.clips[i];
            if (q && c.name.toLowerCase().indexOf(q) === -1) continue;
            shown++;
            var tags = '<span class="azmv-tag">' + c.fps + " fps</span>";
            if (c.loop) tags += '<span class="azmv-tag is-loop">loop</span>';
            if (c.lerp) tags += '<span class="azmv-tag is-lerp">lerp</span>';
            if (c.reverse) tags += '<span class="azmv-tag is-rev">rev</span>';
            var sfxCount = (c.startSound ? 1 : 0) + (c.loopSound ? 1 : 0) + c.frameSounds.length;
            if (sfxCount) tags += '<span class="azmv-tag is-sfx">sfx ' + sfxCount + "</span>";
            if (c.follow) tags += '<span class="azmv-tag">→ ' + escHtml(c.follow) + "</span>";
            html +=
              '<div class="azmv-clip-row' + (st.activeClip === i ? " is-active" : "") + '" data-clip="' + i + '">' +
                '<div class="azmv-clip-top">' +
                  '<span class="azmv-clip-name">' + escHtml(c.name) + "</span>" +
                  '<span class="azmv-clip-right">' +
                    '<span class="azmv-clip-range">' + (c.hasRange ? (c.rangeStart + ".." + c.rangeEnd) : "—") + "</span>" +
                    (editCtrl && editCtrl.editable ? ('<button type="button" class="azmv-clip-edit-btn' + (editIdx === i ? " is-active" : "") + '" data-edit-clip="' + i + '" title="' + escHtml(T("Редактировать клип", "Edit clip")) + '">' + mvIcon("edit", 11) + "</button>") : "") +
                  "</span>" +
                "</div>" +
                '<div class="azmv-clip-tags">' + tags + "</div>" +
              "</div>";
            if (editCtrl && editIdx === i) {
              html += editCtrl.renderClipEditorCardHtml(c, i);
            }
          }
          if (!st.clips.length && model.numFrames > 1) {
            html += '<div class="azmv-empty-hint">' + escHtml(T("Файл *_anim.txt не найден — можно создать клип кнопкой «+ Клип».", "No *_anim.txt found — create a clip with \"+ Clip\".")) + "</div>";
          } else if (model.numFrames <= 1) {
            html += '<div class="azmv-empty-hint">' + escHtml(T("Статичная модель (1 кадр). Нажми «+ Анимация», чтобы добавить кадры.", "Static model (1 frame). Click \"+ Animation\" to add frames.")) + "</div>";
          } else if (q && !shown) {
            html += '<div class="azmv-empty-hint">' + escHtml(T("Клипы не найдены.", "No matching clips.")) + "</div>";
          }
          host.innerHTML = html;
          if (editCtrl && editIdx >= 0) editCtrl.wireClipEditorCard(host);
        }

        function renderPartsList() {
          var host = root.querySelector("#azmvPartsList");
          if (!host || !model) return;
          if (!model.parts.length) {
            host.innerHTML = '<div class="azmv-empty-hint">' + escHtml(T("Нет частей.", "No parts.")) + "</div>";
            return;
          }
          var html = model.parts.map(function (pt, idx) {
            var vis = st.visibleParts[idx] !== false;
            var title = (editCtrl && model.format === "mmd") ? editCtrl.smartPartName(pt, idx) : pt.name;
            var sub = pt.triCount + " △" + (pt.vertCount ? (" · " + pt.vertCount + " v") : "");
            if (pt.isCollision) sub += " · COLL";
            return (
              '<div class="azmv-part-row' + (vis ? "" : " is-hidden") + '" data-pidx="' + idx + '">' +
                '<button type="button" class="azmv-part-eye" data-part-toggle="' + idx + '" title="' + escHtml(vis ? T("Скрыть", "Hide") : T("Показать", "Show")) + '">' +
                  mvIcon(vis ? "eye" : "eyeOff", 13) +
                "</button>" +
                '<span class="azmv-part-name" title="' + escHtml(title) + '">' + escHtml(title) + "</span>" +
                '<span class="azmv-part-meta">' + escHtml(sub) + "</span>" +
                '<button type="button" class="azmv-part-solo" data-part-solo="' + idx + '" title="' + escHtml(T("Только эта часть", "Solo part")) + '">S</button>' +
              "</div>"
            );
          }).join("");

          if (model.format === "azm" && model.materials.length) {
            html += '<div class="azmv-subhead">' + escHtml(T("Материалы", "Materials")) + " (" + model.materials.length + ")</div>";
            html += model.materials.map(function (m) {
              var hex = "#" +
                Math.round(m.tintRgba[0] * 255).toString(16).padStart(2, "0") +
                Math.round(m.tintRgba[1] * 255).toString(16).padStart(2, "0") +
                Math.round(m.tintRgba[2] * 255).toString(16).padStart(2, "0");
              var flags = [];
              if (m.blendName !== "NONE") flags.push(m.blendName);
              if (m.twoSided) flags.push("2S");
              if (m.glows) flags.push("GLOW");
              if (m.alpha < 0.999) flags.push("α" + m.alpha.toFixed(2));
              return (
                '<div class="azmv-mat-row">' +
                  '<span class="azmv-mat-swatch" style="background:' + hex + '"></span>' +
                  '<div class="azmv-mat-info">' +
                    '<div class="azmv-mat-name">' + escHtml(m.name) + "</div>" +
                    '<div class="azmv-mat-sub">' + escHtml((m.texture ? baseName(m.texture) : "—") + (flags.length ? (" · " + flags.join(" ")) : "")) + "</div>" +
                  "</div>" +
                "</div>"
              );
            }).join("");
          }
          host.innerHTML = html;
        }

        function doExport(kind) {
          if (!model || !ctx.onDownload) return;
          var base = stemOf(ctx.path) || "model";
          var frIdx = Math.max(0, Math.min(model.numFrames - 1, Math.round(st.frameFloat) - 1));
          if (kind === "orig") {
            var bytes = model.format === "mmd" ? codec.serializeMmd(model) : ctx.bytes;
            ctx.onDownload(bytes, baseName(ctx.path));
            return;
          }
          var sampledVerts = codec.sampleFrame(model, Math.max(0, st.frameFloat - 1), st.lerp);
          if (kind === "obj") {
            var texName = st.texPath ? baseName(st.texPath).replace(/\s+\(local\)$/, "") : "";
            var mtlName = texName ? (base + ".mtl") : "";
            var objText = codec.exportObj(model, frIdx, {
              verts: sampledVerts,
              objectName: base,
              mtlFile: mtlName,
              matName: "mat_" + base,
              flipV: !st.flipV,
              visibleParts: st.visibleParts
            });
            ctx.onDownload(new TextEncoder().encode(objText), base + (model.numFrames > 1 ? ("_f" + (frIdx + 1)) : "") + ".obj");
            if (mtlName) {
              var mtlText = codec.exportMtl(texName, "mat_" + base);
              setTimeout(function () { ctx.onDownload(new TextEncoder().encode(mtlText), mtlName); }, 160);
            }
            if (ctx.notify) ctx.notify("OBJ", base + ".obj", "ok");
            return;
          }
          if (kind === "glb") {
            var promises = [];
            var matPngs = {};
            var mainPng = null;
            if (st.texCanvas) promises.push(canvasToPngUint8(st.texCanvas).then(function (u) { mainPng = u; }));
            Object.keys(st.matCanvases).forEach(function (k) {
              promises.push(canvasToPngUint8(st.matCanvases[k]).then(function (u) { if (u) matPngs[k] = u; }));
            });
            Promise.all(promises).then(function () {
              var glb = codec.exportGlb(model, frIdx, {
                verts: sampledVerts,
                objectName: base,
                flipV: st.flipV,
                twoSided: st.twoSided,
                alphaCut: st.alphaCut,
                nearest: st.nearest,
                visibleParts: st.visibleParts,
                texturePng: mainPng,
                materialPngs: matPngs
              });
              var outName = base + (model.numFrames > 1 ? ("_f" + (frIdx + 1)) : "") + ".glb";
              ctx.onDownload(glb, outName);
              if (ctx.notify) ctx.notify("glTF 2.0", outName + " (" + fmtBytes(glb.byteLength) + ")", "ok");
            }).catch(function (err) {
              if (ctx.notify) ctx.notify(T("Ошибка экспорта", "Export error"), String((err && err.message) || err), "err");
            });
          }
        }

        function syncModeUi() {
          var isModelMode = st.workMode === "model";
          var mTabs = root.querySelectorAll("[data-wmode]");
          for (var i = 0; i < mTabs.length; i++) {
            mTabs[i].classList.toggle("is-active", mTabs[i].getAttribute("data-wmode") === st.workMode);
          }
          var stepWrap = root.querySelector("#azmvModelFrameStep");
          if (stepWrap) stepWrap.classList.toggle("hidden", !isModelMode || !model || model.numFrames <= 1);
          var animLeft = root.querySelector("#azmvAnimLeftWrap");
          var modLeft = root.querySelector("#azmvModelLeftPane");
          if (animLeft) animLeft.classList.toggle("hidden", isModelMode);
          if (modLeft) modLeft.classList.toggle("hidden", !isModelMode);
          var modRight = root.querySelector("#azmvModelRightPane");
          var animFrameCard = root.querySelector("#azmvAnimFrameCard");
          var onionCard = root.querySelector("#azmvOnionCard");
          if (modRight) modRight.classList.toggle("hidden", !isModelMode);
          if (animFrameCard) animFrameCard.classList.toggle("hidden", isModelMode);
          if (onionCard) onionCard.classList.toggle("hidden", isModelMode);
          var tl = root.querySelector("#azmvTimelineWrap");
          if (tl) tl.classList.toggle("hidden", isModelMode || !model || model.numFrames <= 1);
        }

        function syncRailVisibility() {
          var left = root.querySelector("#azmvLeftRail");
          var right = root.querySelector("#azmvRightRail");
          var isW = st.isWide;
          root.classList.toggle("is-wide", isW);
          if (left) {
            var showL = isW ? st.showLeftRail : (st.compactDrawer === "clips" || st.compactDrawer === "parts");
            left.classList.toggle("hidden", !showL);
          }
          if (right) {
            var showR = isW ? st.showRightRail : (st.compactDrawer === "info");
            right.classList.toggle("hidden", !showR);
          }
          var bl = root.querySelector("#azmvToggleLeft");
          var br = root.querySelector("#azmvToggleRight");
          if (bl) bl.classList.toggle("is-primary", st.showLeftRail);
          if (br) br.classList.toggle("is-primary", st.showRightRail);
          var cBtns = root.querySelectorAll("[data-cdraw]");
          for (var i = 0; i < cBtns.length; i++) {
            cBtns[i].classList.toggle("is-primary", cBtns[i].getAttribute("data-cdraw") === st.compactDrawer);
          }
          var tClips = root.querySelector("#azmvLeftTabClips");
          var tParts = root.querySelector("#azmvLeftTabParts");
          var pClips = root.querySelector("#azmvPaneClips");
          var pParts = root.querySelector("#azmvPaneParts");
          if (tClips) tClips.classList.toggle("is-active", st.leftTab === "clips");
          if (tParts) tParts.classList.toggle("is-active", st.leftTab === "parts");
          if (pClips) pClips.classList.toggle("hidden", st.leftTab !== "clips");
          if (pParts) pParts.classList.toggle("hidden", st.leftTab !== "parts");
          requestDraw();
        }

        function rebuildPreservingGl() {
          if (renderer) { renderer.dispose(); renderer = null; }
          buildShell();
          if (st.texPath && st.texCanvas && renderer) {
            var c2 = st.texCanvas.getContext("2d");
            var id = c2.getImageData(0, 0, st.texCanvas.width, st.texCanvas.height);
            renderer.setTextureRgba(id.width, id.height, new Uint8Array(id.data.buffer));
          }
          if (model && model.format === "azm" && renderer) {
            Object.keys(st.matCanvases).forEach(function (k) {
              var mc = st.matCanvases[k];
              var d = mc.getContext("2d").getImageData(0, 0, mc.width, mc.height);
              renderer.setMaterialTextureRgba(Number(k), d.width, d.height, new Uint8Array(d.data.buffer));
            });
          }
          requestDraw();
        }

        function buildShell() {
          var isMem = ctx.source === "memfs";
          var isMmd = !!(model && model.format === "mmd");
          var fmtLabel = model ? (model.format.toUpperCase() + " v" + model.version) : ext.slice(1).toUpperCase();
          var pills =
            '<span class="azce-pill ' + (isMem ? "is-memfs" : "is-proj") + '">' + (isMem ? "MEMFS" : escHtml(T("ПРОЕКТ", "PROJECT"))) + "</span>" +
            '<span class="azce-pill is-fmt">' + escHtml(fmtLabel) + "</span>" +
            (model && model.truncated ? '<span class="azce-pill is-edit">' + escHtml(T("УРЕЗАН", "TRUNCATED")) + "</span>" : "") +
            '<span class="azce-pill is-edit' + (ctx.edited ? "" : " hidden") + '" id="azmvPillEdited">' + escHtml(T("ИЗМЕНЁН", "EDITED")) + "</span>" +
            (ctx.isMod ? '<span class="azce-pill is-mod">MOD</span>' : "");

          var actions =
            (isMmd && ctx.onSaveBytes
              ? ('<button type="button" class="azce-btn is-primary" id="azmvBtnSave" disabled title="Ctrl+S">' + escHtml(T("Сохранить", "Save")) + "</button>")
              : "") +
            (isMmd
              ? ('<button type="button" class="azce-btn" id="azmvBtnImport" title="' + escHtml(T("Импорт OBJ / GLB", "Import OBJ / GLB")) + '">↑ OBJ/GLB</button>')
              : "") +
            (ctx.onReload ? '<button type="button" class="azce-btn" id="azmvBtnReload" title="' + escHtml(T("Обновить", "Reload")) + '">↻</button>' : "") +
            (isMem && ctx.onCopyToResmod ? '<button type="button" class="azce-btn" id="azmvBtnResmod"' + (ctx.hasProject ? "" : " disabled") + '>→ resmod/</button>' : "") +
            (ctx.onReplace ? '<button type="button" class="azce-btn" id="azmvBtnReplace">' + escHtml(T("Заменить...", "Replace...")) + "</button>" : "") +
            (isMem && ctx.onRevert ? '<button type="button" class="azce-btn" id="azmvBtnRevert"' + (ctx.hasOriginal ? "" : " disabled") + '>↩ ' + escHtml(T("Откат", "Revert")) + "</button>" : "") +
            '<div class="aztv-menu-wrap">' +
              '<button type="button" class="azce-btn" id="azmvBtnExport" title="' + escHtml(T("Экспорт / Скачать", "Export / Download")) + '">↓ ▾</button>' +
              '<div class="aztv-menu hidden" id="azmvExportMenu">' +
                '<button type="button" data-mexp="orig">' + escHtml(T("Оригинал (", "Original (") + ext.slice(1).toUpperCase() + ")") + "</button>" +
                (model ? '<button type="button" data-mexp="obj">Wavefront OBJ (.obj + .mtl)</button>' : "") +
                (model ? '<button type="button" data-mexp="glb">glTF 2.0 Binary (.glb)</button>' : "") +
              "</div>" +
            "</div>" +
            (!isMem && ctx.onDelete ? '<button type="button" class="azce-btn is-danger" id="azmvBtnDelete">' + escHtml(T("Удалить", "Delete")) + "</button>" : "");

          var bodyHtml = "";
          if (parseError || !model) {
            bodyHtml =
              '<div class="azce-empty">' +
                '<div class="azce-empty-title">' + escHtml(T("Не удалось разобрать 3D-модель", "Failed to parse 3D model")) + "</div>" +
                '<div class="azce-cell-hint">' + escHtml(parseError || "Unknown error") + "</div>" +
              "</div>";
          } else {
            var modeBtns = [
              ["textured", T("Текстура", "Textured")],
              ["solid", T("Сетка", "Solid")],
              ["normals", T("Нормали", "Normals")],
              ["uv", "UV"]
            ].map(function (md) {
              return '<button type="button" class="azce-tab' + (st.mode === md[0] ? " is-active" : "") + '" data-mmode="' + md[0] + '">' + escHtml(md[1]) + "</button>";
            }).join("");

            var candChips = st.texCandidates.length > 1
              ? ('<div class="azmv-chip-row">' + st.texCandidates.slice(0, 6).map(function (tp) {
                  return '<button type="button" class="azce-btn azmv-mini-chip' + (tp.toLowerCase() === st.texPath.toLowerCase() ? " is-primary" : "") + '" data-tex-chip="' + escHtml(tp) + '" title="' + escHtml(tp) + '">' + escHtml(baseName(tp)) + "</button>";
                }).join("") + "</div>")
              : "";

            var hasAnim = model.numFrames > 1;
            var animBarHtml =
              '<div class="azmv-script-bar">' +
                '<span class="azmv-script-name" title="' + escHtml(st.animScriptPath || T("Нет скрипта анимации", "No animation script")) + '">' + escHtml(st.animScriptPath ? baseName(st.animScriptPath) : T("Без скрипта", "No script")) + "</span>" +
                '<div style="display:flex;gap:3px">' +
                  (st.animScriptPath ? ('<button type="button" class="azce-btn" id="azmvOpenScript" title="' + escHtml(T("Открыть скрипт анимации", "Open animation script")) + '">' + mvIcon("script", 12) + " " + escHtml(T("Открыть", "Open")) + "</button>") : "") +
                "</div>" +
              "</div>";

            var clipCreateBar = isMmd
              ? ('<div class="azme-clip-tools">' +
                  '<button type="button" class="azce-btn" id="azmvBtnNewAnim" title="' + escHtml(T("Добавить кадры в конец и создать клип", "Append frames and create clip")) + '">' + escHtml(T("+ Анимация", "+ Anim")) + "</button>" +
                  '<input type="number" id="azmvNewAnimCnt" class="azce-input is-mono" min="1" max="120" value="' + (editCtrl ? editCtrl.state.newAnimFrames : 8) + '" style="width:44px;height:23px" title="' + escHtml(T("Количество кадров", "Frame count")) + '">' +
                  '<button type="button" class="azce-btn" id="azmvBtnAddClip" title="' + escHtml(T("Добавить клип на текущем кадре", "Add clip at current frame")) + '">' + escHtml(T("+ Клип", "+ Clip")) + "</button>" +
                "</div>")
              : "";

            var clipSaveFoot = isMmd
              ? ('<div class="azme-clip-foot">' +
                  '<button type="button" class="azce-btn azme-full-btn" id="azmvSaveScript" disabled>' + escHtml(T("Сохранить скрипт", "Save script")) + "</button>" +
                "</div>")
              : "";

            var workModeTabs = isMmd
              ? ('<div class="azce-tabs azmv-wmode-tabs">' +
                  '<button type="button" class="azce-tab' + (st.workMode === "anim" ? " is-active" : "") + '" data-wmode="anim">' + escHtml(T("Анимация", "Animation")) + "</button>" +
                  '<button type="button" class="azce-tab' + (st.workMode === "model" ? " is-active" : "") + '" data-wmode="model">' + escHtml(T("Модель", "Model")) + "</button>" +
                "</div>" +
                '<div class="azmv-vsep"></div>' +
                '<button type="button" class="azce-btn aztv-tool-btn" id="azmvBtnUndo" disabled title="' + escHtml(T("Отменить (Ctrl+Z)", "Undo (Ctrl+Z)")) + '">' + mvIcon("undo", 14) + "</button>" +
                '<button type="button" class="azce-btn aztv-tool-btn" id="azmvBtnRedo" disabled title="' + escHtml(T("Повторить (Ctrl+Y)", "Redo (Ctrl+Y)")) + '">' + mvIcon("redo", 14) + "</button>" +
                '<div class="azmv-mstep hidden" id="azmvModelFrameStep">' +
                  '<button type="button" class="azce-btn aztv-sub-icon" id="azmvMPrev" title="←">' + mvIcon("prev", 12) + "</button>" +
                  '<span class="azmv-frame-readout" id="azmvModelFrameNum"></span>' +
                  '<button type="button" class="azce-btn aztv-sub-icon" id="azmvMNext" title="→">' + mvIcon("next", 12) + "</button>" +
                "</div>" +
                '<div class="azmv-vsep"></div>')
              : "";

            var timelineHtml =
              '<div class="azmv-timeline' + (!hasAnim || st.workMode === "model" ? " hidden" : "") + '" id="azmvTimelineWrap">' +
                '<div class="azmv-tl-bar">' +
                  '<div class="azmv-tl-group">' +
                    '<button type="button" class="azce-btn azav-tbtn" id="azmvBtnPrev" title="' + escHtml(T("Предыдущий кадр (←)", "Previous frame (←)")) + '">' + mvIcon("prev", 13) + "</button>" +
                    '<button type="button" class="azce-btn azav-tbtn' + (st.playing ? " is-primary" : "") + '" id="azmvBtnPlay" title="' + escHtml(T("Воспроизвести (Space)", "Play (Space)")) + '">' + mvIcon(st.playing ? "pause" : "play", 14) + "</button>" +
                    '<button type="button" class="azce-btn azav-tbtn" id="azmvBtnStop" title="' + escHtml(T("Стоп", "Stop")) + '">' + mvIcon("stop", 12) + "</button>" +
                    '<button type="button" class="azce-btn azav-tbtn" id="azmvBtnNext" title="' + escHtml(T("Следующий кадр (→)", "Next frame (→)")) + '">' + mvIcon("next", 13) + "</button>" +
                    '<button type="button" class="azce-btn' + (st.repeat ? " is-primary" : "") + '" id="azmvBtnLoop">↻ Loop</button>' +
                    '<button type="button" class="azce-btn azav-tbtn' + (st.sfxEnabled ? " is-primary" : "") + '" id="azmvBtnSfx" title="' + escHtml(T("Звуки анимации", "Animation SFX")) + '">' + mvIcon(st.sfxEnabled ? "sfx" : "sfxOff", 14) + "</button>" +
                    (isMmd ? '<button type="button" class="azce-btn" id="azmvTlAddFrame" title="' + escHtml(T("Вставить копию текущего кадра", "Duplicate current frame")) + '">+ ' + escHtml(T("Кадр", "Frame")) + "</button>" : "") +
                  "</div>" +
                  '<span class="azmv-frame-readout" id="azmvFrameReadout"></span>' +
                  '<div class="azmv-tl-group">' +
                    '<label class="azce-check-label">×<select id="azmvSpeed" class="azce-select azmv-compact-sel">' +
                      [0.25, 0.5, 1, 1.5, 2].map(function (sp) {
                        return '<option value="' + sp + '"' + (st.speed === sp ? " selected" : "") + ">" + sp + "×</option>";
                      }).join("") +
                    "</select></label>" +
                    '<label class="azce-check-label">FPS<input type="number" id="azmvAllFps" class="azce-input is-mono" min="1" max="120" value="' + st.allFps + '" style="width:46px;height:23px"></label>' +
                  "</div>" +
                "</div>" +
                '<div class="azmv-tl-track-wrap">' +
                  '<canvas class="azmv-tl-canvas" id="azmvTlCanvas"></canvas>' +
                  '<div class="azmv-tl-tip hidden" id="azmvTlTip"></div>' +
                "</div>" +
              "</div>";

            bodyHtml =
              '<div class="azce-subbar azmv-bar">' +
                '<div class="azmv-bar-group">' +
                  '<button type="button" class="azce-btn aztv-sub-icon azmv-wide-only' + (st.showLeftRail ? " is-primary" : "") + '" id="azmvToggleLeft" title="' + escHtml(T("Левая панель", "Toggle left panel")) + '">' + mvIcon("panelL", 14) + "</button>" +
                  workModeTabs +
                  '<div class="azce-tabs">' + modeBtns + "</div>" +
                  '<div class="azmv-vsep"></div>' +
                  '<button type="button" class="azce-btn aztv-tool-btn' + (st.wireframe ? " is-primary" : "") + '" id="azmvTogWire" title="' + escHtml(T("Каркас / Wireframe (W)", "Wireframe (W)")) + '">' + mvIcon("wire", 15) + "</button>" +
                  '<button type="button" class="azce-btn aztv-tool-btn' + (st.grid ? " is-primary" : "") + '" id="azmvTogGrid" title="' + escHtml(T("Сетка пола (G)", "Floor grid (G)")) + '">' + mvIcon("grid", 15) + "</button>" +
                  '<button type="button" class="azce-btn aztv-tool-btn' + (st.axes ? " is-primary" : "") + '" id="azmvTogAxes" title="' + escHtml(T("Оси XYZ", "World axes XYZ")) + '">' + mvIcon("axes", 15) + "</button>" +
                  '<button type="button" class="azce-btn aztv-tool-btn' + (st.twoSided ? " is-primary" : "") + '" id="azmvTog2S" title="' + escHtml(T("Двусторонние полигоны", "Two-sided faces")) + '">' + mvIcon("twoside", 15) + "</button>" +
                  '<button type="button" class="azce-btn aztv-tool-btn' + (st.showBBox ? " is-primary" : "") + '" id="azmvTogBBox" title="' + escHtml(T("Габариты AABB / $anim_bbox (B)", "Bounding box / $anim_bbox (B)")) + '">' + mvIcon("bbox", 15) + "</button>" +
                  (hasAnim ? '<button type="button" class="azce-btn aztv-tool-btn' + (st.onion ? " is-primary" : "") + '" id="azmvTogOnion" title="' + escHtml(T("Шлейф кадров / Onion-Skin (O)", "Onion-skin ghost frames (O)")) + '">' + mvIcon("onion", 15) + "</button>" : "") +
                  '<button type="button" class="azce-btn aztv-tool-btn' + (st.turntable ? " is-primary" : "") + '" id="azmvTogSpin" title="' + escHtml(T("Автовращение", "Turntable auto-rotate")) + '">' + mvIcon("spin", 15) + "</button>" +
                  '<button type="button" class="azce-btn aztv-tool-btn" id="azmvBtnFit" title="' + escHtml(T("Вписать камеру (F / 0)", "Reset & fit camera (F / 0)")) + '">' + mvIcon("fit", 15) + "</button>" +
                "</div>" +
                '<div class="azmv-bar-group">' +
                  '<button type="button" class="azce-btn azmv-compact-only" data-cdraw="clips">' + escHtml(T("Клипы", "Clips")) + "</button>" +
                  '<button type="button" class="azce-btn azmv-compact-only" data-cdraw="parts">' + escHtml(T("Части", "Parts")) + "</button>" +
                  '<button type="button" class="azce-btn azmv-compact-only" data-cdraw="info">' + escHtml(T("Инфо", "Info")) + "</button>" +
                  '<button type="button" class="azce-btn aztv-sub-icon azmv-wide-only' + (st.showRightRail ? " is-primary" : "") + '" id="azmvToggleRight" title="' + escHtml(T("Панель инспектора", "Toggle inspector panel")) + '">' + mvIcon("panelR", 14) + "</button>" +
                "</div>" +
              "</div>" +
              '<div class="azmv-workshop">' +
                '<aside class="azmv-rail is-left" id="azmvLeftRail">' +
                  '<div class="azmv-rail-pane" id="azmvAnimLeftWrap">' +
                    '<div class="azmv-rail-tabs">' +
                      (isMmd ? '<button type="button" class="azmv-rail-tab' + (st.leftTab === "clips" ? " is-active" : "") + '" id="azmvLeftTabClips">' + escHtml(T("Клипы", "Clips")) + ' <span class="azmv-cnt" id="azmvClipsCnt">' + st.clips.length + "</span></button>" : "") +
                      '<button type="button" class="azmv-rail-tab' + (st.leftTab === "parts" ? " is-active" : "") + '" id="azmvLeftTabParts">' + escHtml(T("Части", "Parts")) + ' <span class="azmv-cnt" id="azmvPartsCnt">' + model.parts.length + "</span></button>" +
                    "</div>" +
                    '<div class="azmv-rail-pane' + (st.leftTab === "clips" ? "" : " hidden") + '" id="azmvPaneClips">' +
                      animBarHtml +
                      clipCreateBar +
                      '<div class="azmv-search-wrap"><input type="search" id="azmvClipSearch" class="azce-input" placeholder="' + escHtml(T("Фильтр клипов...", "Filter clips...")) + '" value="' + escHtml(st.clipQuery) + '"></div>' +
                      '<div class="azce-scroll azmv-rail-list" id="azmvClipsList"></div>' +
                      clipSaveFoot +
                    "</div>" +
                    '<div class="azmv-rail-pane' + (st.leftTab === "parts" ? "" : " hidden") + '" id="azmvPaneParts">' +
                      '<div class="azmv-parts-acts">' +
                        '<button type="button" class="azce-btn" id="azmvPartsShowAll">' + escHtml(T("Показать все", "Show all")) + "</button>" +
                        '<button type="button" class="azce-btn" id="azmvPartsInvert">' + escHtml(T("Инверт.", "Invert")) + "</button>" +
                      "</div>" +
                      '<div class="azce-scroll azmv-rail-list" id="azmvPartsList"></div>' +
                    "</div>" +
                  "</div>" +
                  '<div class="azmv-rail-pane hidden" id="azmvModelLeftPane"></div>' +
                "</aside>" +
                '<div class="azmv-stage" id="azmvStage">' +
                  '<canvas class="azmv-canvas" id="azmvCanvas"></canvas>' +
                  '<div class="azmv-hud-top">' +
                    '<div class="azmv-cam-pills">' +
                      [["iso","Iso"],["front","F"],["back","B"],["left","L"],["right","R"],["top","T"]].map(function (cp) {
                        return '<button type="button" class="azmv-cam-btn" data-cam="' + cp[0] + '" title="' + escHtml(T("Камера: ", "View: ") + cp[0].toUpperCase()) + '">' + cp[1] + "</button>";
                      }).join("") +
                    "</div>" +
                  "</div>" +
                  '<div class="azmv-hud-bot"><span id="azmvHudStatus"></span></div>' +
                  '<div class="azmv-drop-hint hidden" id="azmvDropHint">' + escHtml(T("Отпусти текстуру (.tga/.png/.jpg) или 3D (.obj/.glb)", "Drop texture (.tga/.png/.jpg) or 3D (.obj/.glb)")) + "</div>" +
                  '<div class="azmv-gl-err hidden" id="azmvGlErr"></div>' +
                "</div>" +
                '<aside class="azmv-rail is-right azce-scroll" id="azmvRightRail">' +
                  '<div class="azme-right-stack hidden" id="azmvModelRightPane"></div>' +
                  '<section class="azmv-card">' +
                    '<div class="azmv-card-head">' +
                      '<span class="azce-section-title">' + escHtml(T("Текстура", "Texture")) + "</span>" +
                      '<div style="display:flex;gap:3px">' +
                        '<button type="button" class="azce-btn aztv-sub-icon" id="azmvTexUpload" title="' + escHtml(T("Загрузить с диска...", "Load texture file...")) + '">' + mvIcon("upload", 12) + "</button>" +
                        '<button type="button" class="azce-btn" id="azmvTexClear"' + (st.texPath ? "" : " disabled") + ' title="' + escHtml(T("Сбросить текстуру", "Clear texture")) + '">✕</button>' +
                      "</div>" +
                    "</div>" +
                    '<div class="azmv-tex-preview">' +
                      '<div class="azmv-tex-thumb is-empty" id="azmvTexThumb"><span>' + escHtml(T("Нет текстуры", "No texture")) + "</span></div>" +
                      '<div class="azmv-tex-meta">' +
                        '<div class="azmv-tex-name" id="azmvTexName"></div>' +
                        '<div class="azmv-tex-dims" id="azmvTexDims"></div>' +
                      "</div>" +
                    "</div>" +
                    candChips +
                    '<div class="azmv-check-grid">' +
                      '<label class="azce-check-label"><input type="checkbox" id="azmvChkFlipV"' + (st.flipV ? " checked" : "") + '>Flip V</label>' +
                      '<label class="azce-check-label"><input type="checkbox" id="azmvChkNearest"' + (st.nearest ? " checked" : "") + '>Nearest</label>' +
                      '<label class="azce-check-label"><input type="checkbox" id="azmvChkAlpha"' + (st.alphaCut ? " checked" : "") + '>Alpha cut</label>' +
                      '<label class="azce-check-label"><input type="checkbox" id="azmvChkZUp"' + (st.zUp ? " checked" : "") + '>Z-Up</label>' +
                    "</div>" +
                    '<input type="search" id="azmvTexSearch" class="azce-input" style="margin-top:6px" placeholder="' + escHtml(T("Выбрать текстуру из игры...", "Pick game texture...")) + '" value="' + escHtml(st.texQuery) + '">' +
                    '<div class="azce-scroll azmv-tex-list" id="azmvTexList"></div>' +
                  "</section>" +
                  (isMmd ? '<div id="azmvAnimFrameCard"></div>' : "") +
                  (hasAnim
                    ? ('<section class="azmv-card" id="azmvOnionCard">' +
                        '<div class="azce-section-title">Onion-Skin</div>' +
                        '<div class="azmv-row-between">' +
                          '<label class="azce-check-label"><input type="checkbox" id="azmvChkOnion"' + (st.onion ? " checked" : "") + '>' + escHtml(T("Включить (O)", "Enable (O)")) + "</label>" +
                          '<label class="azce-check-label">±<input type="range" id="azmvOnionRange" min="1" max="3" step="1" value="' + st.onionRange + '" style="width:58px"><span id="azmvOnionVal">' + st.onionRange + "</span></label>" +
                        "</div>" +
                        '<div class="azmv-legend"><span><i class="is-prev"></i>' + escHtml(T("Пред.", "Prev")) + '</span><span><i class="is-next"></i>' + escHtml(T("След.", "Next")) + "</span></div>" +
                      "</section>")
                    : "") +
                  '<section class="azmv-card">' +
                    '<div class="azce-section-title">' + escHtml(T("Габариты / BBox", "Bounds / BBox")) + "</div>" +
                    '<div class="azmv-check-grid">' +
                      '<label class="azce-check-label"><input type="checkbox" id="azmvChkBBox"' + (st.showBBox ? " checked" : "") + '>AABB</label>' +
                      (st.animBBox.loaded ? '<label class="azce-check-label"><input type="checkbox" id="azmvChkAnimBB"' + (st.showAnimBBox ? " checked" : "") + '>$anim_bbox</label>' : "") +
                      (model.format === "azm" && model.collisions.length ? '<label class="azce-check-label"><input type="checkbox" id="azmvChkColl"' + (st.showColl ? " checked" : "") + '>COLL (' + model.collisions.length + ")</label>" : "") +
                      (model.format === "azm" && model.points.length ? '<label class="azce-check-label"><input type="checkbox" id="azmvChkPoin"' + (st.showPoints ? " checked" : "") + '>POIN (' + model.points.length + ")</label>" : "") +
                    "</div>" +
                    '<div class="azmv-bb-box" id="azmvBBoxReadout"></div>' +
                  "</section>" +
                  '<section class="azmv-card">' +
                    '<div class="azce-section-title">' + escHtml(T("Модель", "Model")) + "</div>" +
                    '<div class="aztv-prop-grid">' +
                      '<span class="aztv-prop-k">' + escHtml(T("Формат", "Format")) + '</span><span class="aztv-prop-v">' + escHtml(fmtLabel) + "</span>" +
                      '<span class="aztv-prop-k">' + escHtml(T("Кадры", "Frames")) + '</span><span class="aztv-prop-v">' + model.numFrames + (model.truncated ? (" / " + model.declaredFrames) : "") + "</span>" +
                      '<span class="aztv-prop-k">' + escHtml(T("Вершины", "Vertices")) + '</span><span class="aztv-prop-v">' + model.numVerts.toLocaleString() + "</span>" +
                      '<span class="aztv-prop-k">' + escHtml(T("Треуг.", "Triangles")) + '</span><span class="aztv-prop-v">' + model.numTris.toLocaleString() + "</span>" +
                      '<span class="aztv-prop-k">' + escHtml(T("Индексы", "Indices")) + '</span><span class="aztv-prop-v">' + model.numIndices.toLocaleString() + "</span>" +
                      (model.format === "mmd" ? ('<span class="aztv-prop-k">Magic</span><span class="aztv-prop-v">0x' + model.magic.toString(16).toUpperCase().padStart(4, "0") + "</span>") : "") +
                      (model.format === "azm" ? ('<span class="aztv-prop-k">' + escHtml(T("Оси", "Axes")) + '</span><span class="aztv-prop-v">Up ' + escHtml(model.upAxisName) + " / Fwd " + escHtml(model.forwardAxisName) + "</span>") : "") +
                      (model.format === "azm" ? ('<span class="aztv-prop-k">Chunks</span><span class="aztv-prop-v">' + escHtml(model.chunks.join(" ")) + "</span>") : "") +
                    "</div>" +
                    '<div class="azmv-help-line">' + escHtml(T("ЛКМ — вращать / выбрать · ПКМ/Shift — сдвиг · Колесо — зум · 2×ЛКМ — сброс", "LMB orbit / pick · RMB/Shift pan · Wheel zoom · DblClick fit")) + "</div>" +
                  "</section>" +
                "</aside>" +
              "</div>" +
              timelineHtml;
          }

          root.innerHTML =
            '<div class="azce-head">' +
              '<div class="azce-head-left">' +
                '<div class="azce-title-row">' +
                  pills +
                  '<span class="azce-path" title="' + escHtml((isMem ? "/" : "") + ctx.path) + '">' + escHtml((isMem ? "/" : "") + ctx.path) + "</span>" +
                "</div>" +
                '<div class="azce-meta-row"><span id="azmvMetaLine"></span></div>' +
              "</div>" +
              '<div class="azce-head-actions">' + actions + "</div>" +
            "</div>" +
            bodyHtml;

          wireEvents();
        }

        function wireEvents() {
          var bSave = root.querySelector("#azmvBtnSave");
          if (bSave) bSave.addEventListener("click", function () { doSaveModel(); });
          var bImp = root.querySelector("#azmvBtnImport");
          if (bImp) bImp.addEventListener("click", function () {
            if (!editCtrl) return;
            var inp = document.createElement("input");
            inp.type = "file";
            inp.accept = ".obj,.glb";
            inp.addEventListener("change", function () {
              if (inp.files && inp.files[0]) editCtrl.import3dFile(inp.files[0]);
            });
            inp.click();
          });
          var bRel = root.querySelector("#azmvBtnReload");
          if (bRel) bRel.addEventListener("click", function () { if (ctx.onReload) ctx.onReload(); });
          var bRes = root.querySelector("#azmvBtnResmod");
          if (bRes) bRes.addEventListener("click", function () {
            if (editCtrl && editCtrl.state.dirtyModel && ctx.onSaveBytes) {
              doSaveModel(function () { if (ctx.onCopyToResmod) ctx.onCopyToResmod(); });
            } else if (ctx.onCopyToResmod) ctx.onCopyToResmod();
          });
          var bRep = root.querySelector("#azmvBtnReplace");
          if (bRep) bRep.addEventListener("click", function () { if (ctx.onReplace) ctx.onReplace(); });
          var bRev = root.querySelector("#azmvBtnRevert");
          if (bRev) bRev.addEventListener("click", function () { if (ctx.onRevert) ctx.onRevert(); });
          var bDel = root.querySelector("#azmvBtnDelete");
          if (bDel) bDel.addEventListener("click", function () { if (ctx.onDelete) ctx.onDelete(); });

          var expBtn = root.querySelector("#azmvBtnExport");
          var expMenu = root.querySelector("#azmvExportMenu");
          if (expBtn && expMenu) {
            expBtn.addEventListener("click", function (ev) {
              ev.stopPropagation();
              expMenu.classList.toggle("hidden");
            });
            expMenu.addEventListener("click", function (ev) {
              var b = ev.target.closest("[data-mexp]");
              if (!b) return;
              expMenu.classList.add("hidden");
              doExport(b.getAttribute("data-mexp"));
            });
          }

          if (!model) return;

          // Work mode tabs & Undo/Redo
          var wmBtns = root.querySelectorAll("[data-wmode]");
          for (var w = 0; w < wmBtns.length; w++) {
            wmBtns[w].addEventListener("click", function () { setWorkMode(this.getAttribute("data-wmode")); });
          }
          var bUndo = root.querySelector("#azmvBtnUndo");
          if (bUndo) bUndo.addEventListener("click", function () { if (editCtrl) editCtrl.undo(); });
          var bRedo = root.querySelector("#azmvBtnRedo");
          if (bRedo) bRedo.addEventListener("click", function () { if (editCtrl) editCtrl.redo(); });
          var bMPrev = root.querySelector("#azmvMPrev");
          if (bMPrev) bMPrev.addEventListener("click", function () { setFrame(Math.round(st.frameFloat) - 1, true); });
          var bMNext = root.querySelector("#azmvMNext");
          if (bMNext) bMNext.addEventListener("click", function () { setFrame(Math.round(st.frameFloat) + 1, true); });

          // Shading tabs
          var mBtns = root.querySelectorAll("[data-mmode]");
          for (var i = 0; i < mBtns.length; i++) {
            mBtns[i].addEventListener("click", function () {
              st.mode = this.getAttribute("data-mmode");
              for (var k = 0; k < mBtns.length; k++) mBtns[k].classList.toggle("is-active", mBtns[k] === this);
              pushRendererOptions();
              requestDraw();
            });
          }

          function bindTog(id, key, mirrorChk) {
            var el = root.querySelector(id);
            if (!el) return;
            el.addEventListener("click", function () {
              st[key] = !st[key];
              el.classList.toggle("is-primary", st[key]);
              if (mirrorChk) { var c = root.querySelector(mirrorChk); if (c) c.checked = st[key]; }
              pushRendererOptions();
              drawTimeline();
              requestDraw();
            });
          }
          bindTog("#azmvTogWire", "wireframe");
          bindTog("#azmvTogGrid", "grid");
          bindTog("#azmvTogAxes", "axes");
          bindTog("#azmvTog2S", "twoSided");
          bindTog("#azmvTogBBox", "showBBox", "#azmvChkBBox");
          bindTog("#azmvTogOnion", "onion", "#azmvChkOnion");
          bindTog("#azmvTogSpin", "turntable");

          var bFit = root.querySelector("#azmvBtnFit");
          if (bFit) bFit.addEventListener("click", function () { if (renderer) renderer.fitCamera("iso"); requestDraw(); });

          var bLeft = root.querySelector("#azmvToggleLeft");
          if (bLeft) bLeft.addEventListener("click", function () { st.showLeftRail = !st.showLeftRail; syncRailVisibility(); });
          var bRight = root.querySelector("#azmvToggleRight");
          if (bRight) bRight.addEventListener("click", function () { st.showRightRail = !st.showRightRail; syncRailVisibility(); });

          var cdBtns = root.querySelectorAll("[data-cdraw]");
          for (var ci = 0; ci < cdBtns.length; ci++) {
            cdBtns[ci].addEventListener("click", function () {
              var next = this.getAttribute("data-cdraw");
              if (st.compactDrawer === next) st.compactDrawer = "";
              else {
                st.compactDrawer = next;
                if (next === "clips" || next === "parts") st.leftTab = next;
              }
              syncRailVisibility();
            });
          }

          var tClips = root.querySelector("#azmvLeftTabClips");
          var tParts = root.querySelector("#azmvLeftTabParts");
          if (tClips) tClips.addEventListener("click", function () { st.leftTab = "clips"; syncRailVisibility(); });
          if (tParts) tParts.addEventListener("click", function () { st.leftTab = "parts"; syncRailVisibility(); });

          var openScr = root.querySelector("#azmvOpenScript");
          if (openScr) openScr.addEventListener("click", function () {
            if (!st.animScriptPath || !win.AzIde) return;
            if (st.animScriptSource === "project" && typeof win.AzIde.openFile === "function") win.AzIde.openFile(st.animScriptPath);
            else if (typeof win.AzIde.openGameFile === "function") win.AzIde.openGameFile(st.animScriptPath);
          });

          var bNewAnim = root.querySelector("#azmvBtnNewAnim");
          var inpNewCnt = root.querySelector("#azmvNewAnimCnt");
          if (bNewAnim) bNewAnim.addEventListener("click", function () {
            if (!editCtrl) return;
            if (inpNewCnt) editCtrl.state.newAnimFrames = Math.max(1, Math.min(120, parseInt(inpNewCnt.value, 10) || 8));
            editCtrl.createNewAnimation();
          });
          var bAddClip = root.querySelector("#azmvBtnAddClip");
          if (bAddClip) bAddClip.addEventListener("click", function () { if (editCtrl) editCtrl.addClip(); });
          var bSaveScr = root.querySelector("#azmvSaveScript");
          if (bSaveScr) bSaveScr.addEventListener("click", function () { doSaveAnimScript(); });

          var clipSearch = root.querySelector("#azmvClipSearch");
          if (clipSearch) clipSearch.addEventListener("input", function () {
            st.clipQuery = clipSearch.value || "";
            renderClipsList();
          });

          var clipsList = root.querySelector("#azmvClipsList");
          if (clipsList) clipsList.addEventListener("click", function (ev) {
            var eBtn = ev.target.closest("[data-edit-clip]");
            if (eBtn && editCtrl) {
              ev.stopPropagation();
              var ei = parseInt(eBtn.getAttribute("data-edit-clip"), 10);
              editCtrl.state.clipEditIndex = (editCtrl.state.clipEditIndex === ei) ? -1 : ei;
              if (editCtrl.state.clipEditIndex >= 0) selectClip(ei, false);
              else renderClipsList();
              return;
            }
            var row = ev.target.closest("[data-clip]");
            if (!row) return;
            selectClip(parseInt(row.getAttribute("data-clip"), 10), true);
          });

          var pShowAll = root.querySelector("#azmvPartsShowAll");
          if (pShowAll) pShowAll.addEventListener("click", function () {
            st.visibleParts = model.parts.map(function () { return true; });
            renderPartsList(); pushRendererOptions(); requestDraw();
          });
          var pInv = root.querySelector("#azmvPartsInvert");
          if (pInv) pInv.addEventListener("click", function () {
            st.visibleParts = st.visibleParts.map(function (v) { return !v; });
            renderPartsList(); pushRendererOptions(); requestDraw();
          });

          var partsList = root.querySelector("#azmvPartsList");
          if (partsList) partsList.addEventListener("click", function (ev) {
            var solo = ev.target.closest("[data-part-solo]");
            if (solo) {
              var si = parseInt(solo.getAttribute("data-part-solo"), 10);
              var alreadySolo = st.visibleParts.every(function (v, k) { return k === si ? v : !v; });
              st.visibleParts = model.parts.map(function (_, k) { return alreadySolo ? true : k === si; });
              renderPartsList(); pushRendererOptions(); requestDraw();
              return;
            }
            var tog = ev.target.closest("[data-part-toggle]") || ev.target.closest(".azmv-part-row[data-pidx]");
            if (tog) {
              var pi = parseInt(tog.getAttribute("data-part-toggle") || tog.getAttribute("data-pidx"), 10);
              st.visibleParts[pi] = st.visibleParts[pi] === false;
              renderPartsList(); pushRendererOptions(); requestDraw();
            }
          });

          var camBtns = root.querySelectorAll("[data-cam]");
          for (var cbi = 0; cbi < camBtns.length; cbi++) {
            camBtns[cbi].addEventListener("click", function () {
              if (renderer) renderer.fitCamera(this.getAttribute("data-cam"));
              requestDraw();
            });
          }

          var bTexUp = root.querySelector("#azmvTexUpload");
          if (bTexUp) bTexUp.addEventListener("click", function () {
            var inp = document.createElement("input");
            inp.type = "file";
            inp.accept = ".tga,.png,.jpg,.jpeg,.bmp,.webp,image/*";
            inp.addEventListener("change", function () { if (inp.files && inp.files[0]) loadMainTextureFromFile(inp.files[0]); });
            inp.click();
          });
          var bTexClr = root.querySelector("#azmvTexClear");
          if (bTexClr) bTexClr.addEventListener("click", function () { loadMainTextureFromPath(""); });

          var tChips = root.querySelectorAll("[data-tex-chip]");
          for (var tci = 0; tci < tChips.length; tci++) {
            tChips[tci].addEventListener("click", function () { loadMainTextureFromPath(this.getAttribute("data-tex-chip")); });
          }

          var tSearch = root.querySelector("#azmvTexSearch");
          if (tSearch) tSearch.addEventListener("input", function () { st.texQuery = tSearch.value || ""; renderTexPickerList(); });
          var tList = root.querySelector("#azmvTexList");
          if (tList) tList.addEventListener("click", function (ev) {
            var it = ev.target.closest("[data-pick-tex]");
            if (!it) return;
            loadMainTextureFromPath(it.getAttribute("data-pick-tex"));
            renderTexPickerList();
          });

          function bindChk(id, key, mirrorBtn) {
            var el = root.querySelector(id);
            if (!el) return;
            el.addEventListener("change", function () {
              st[key] = !!el.checked;
              if (mirrorBtn) { var b = root.querySelector(mirrorBtn); if (b) b.classList.toggle("is-primary", st[key]); }
              pushRendererOptions();
              drawTimeline();
              requestDraw();
            });
          }
          bindChk("#azmvChkFlipV", "flipV");
          bindChk("#azmvChkNearest", "nearest");
          bindChk("#azmvChkAlpha", "alphaCut");
          bindChk("#azmvChkZUp", "zUp");
          bindChk("#azmvChkOnion", "onion", "#azmvTogOnion");
          bindChk("#azmvChkBBox", "showBBox", "#azmvTogBBox");
          bindChk("#azmvChkAnimBB", "showAnimBBox");
          bindChk("#azmvChkColl", "showColl");
          bindChk("#azmvChkPoin", "showPoints");

          var oRng = root.querySelector("#azmvOnionRange");
          if (oRng) oRng.addEventListener("input", function () {
            st.onionRange = Math.max(1, Math.min(3, parseInt(oRng.value, 10) || 1));
            var v = root.querySelector("#azmvOnionVal");
            if (v) v.textContent = String(st.onionRange);
            pushRendererOptions(); drawTimeline(); requestDraw();
          });

          // Timeline controls
          var bPlay = root.querySelector("#azmvBtnPlay");
          if (bPlay) bPlay.addEventListener("click", function () {
            st.playing = !st.playing;
            if (!st.playing) stopAllSfx();
            else {
              var cl = currentClipObj();
              if (cl && cl.startSound && cl.startSound.sound) playClipSound(cl.startSound.sound);
            }
            syncPlayButton(); requestDraw();
          });
          var bStop = root.querySelector("#azmvBtnStop");
          if (bStop) bStop.addEventListener("click", function () {
            var cl = currentClipObj();
            setFrame(cl && cl.hasRange ? cl.rangeStart : 1, true);
          });
          var bPrev = root.querySelector("#azmvBtnPrev");
          if (bPrev) bPrev.addEventListener("click", function () { setFrame(Math.round(st.frameFloat) - 1, true); });
          var bNext = root.querySelector("#azmvBtnNext");
          if (bNext) bNext.addEventListener("click", function () { setFrame(Math.round(st.frameFloat) + 1, true); });
          var bLoop = root.querySelector("#azmvBtnLoop");
          if (bLoop) bLoop.addEventListener("click", function () { st.repeat = !st.repeat; bLoop.classList.toggle("is-primary", st.repeat); });
          var bLerp = root.querySelector("#azmvBtnLerp");
          if (bLerp) bLerp.addEventListener("click", function () { st.lerp = !st.lerp; bLerp.classList.toggle("is-primary", st.lerp); requestDraw(); });
          var bSfx = root.querySelector("#azmvBtnSfx");
          if (bSfx) bSfx.addEventListener("click", function () {
            st.sfxEnabled = !st.sfxEnabled;
            if (!st.sfxEnabled) stopAllSfx();
            bSfx.classList.toggle("is-primary", st.sfxEnabled);
            bSfx.innerHTML = mvIcon(st.sfxEnabled ? "sfx" : "sfxOff", 14);
          });
          var bTlAdd = root.querySelector("#azmvTlAddFrame");
          if (bTlAdd) bTlAdd.addEventListener("click", function () { if (editCtrl) editCtrl.addFrameAfter(true); });
          var selSpd = root.querySelector("#azmvSpeed");
          if (selSpd) selSpd.addEventListener("change", function () { st.speed = parseFloat(selSpd.value) || 1; });
          var inpFps = root.querySelector("#azmvAllFps");
          if (inpFps) inpFps.addEventListener("input", function () { st.allFps = Math.max(1, Math.min(120, parseFloat(inpFps.value) || 10)); });

          tlCanvas = root.querySelector("#azmvTlCanvas");
          tlCtx = tlCanvas ? tlCanvas.getContext("2d") : null;
          var tlTip = root.querySelector("#azmvTlTip");
          if (tlCanvas) {
            tlCanvas.addEventListener("pointerdown", function (ev) {
              if (ev.button !== 0) return;
              var geom = getTimelineGeom();
              if (!geom) return;
              var lx = ev.clientX - geom.rect.left;
              var ly = ev.clientY - geom.rect.top;
              tlUi.ctrlHeld = !!(ev.ctrlKey || ev.metaKey);
              var ht = hitTestTimelineClips(lx, ly, geom);

              // Ctrl+LMB: move or stretch active clip $range via left/right dots or interior
              if (tlUi.ctrlHeld && editCtrl && editCtrl.editable) {
                var targetMode = ht.activeHandle;
                if (!targetMode && ht.bestInactive >= 0) {
                  selectClip(ht.bestInactive, false);
                  var ht2 = hitTestTimelineClips(lx, ly, geom);
                  targetMode = ht2.activeHandle || "move";
                }
                var cEdit = currentClipObj();
                if (targetMode && cEdit) {
                  ev.preventDefault();
                  st.playing = false;
                  stopAllSfx();
                  syncPlayButton();
                  editCtrl.pushUndo();
                  var origLo = clampFrame1(Math.min(cEdit.rangeStart, cEdit.rangeEnd));
                  var origHi = clampFrame1(Math.max(cEdit.rangeStart, cEdit.rangeEnd));
                  tlUi.drag = {
                    kind: "range",
                    mode: targetMode,
                    clipIdx: st.activeClip,
                    origStart: cEdit.rangeStart,
                    origEnd: cEdit.rangeEnd,
                    origLo: origLo,
                    origHi: origHi,
                    origStartFrame: cEdit.startframe,
                    origFrameFloat: st.frameFloat,
                    isRev: cEdit.rangeEnd < cEdit.rangeStart,
                    startFrame: geom.xToFrame(lx, true),
                    changed: false
                  };
                  tlUi.hoverHandle = targetMode;
                  tlCanvas.setPointerCapture(ev.pointerId);
                  tlCanvas.style.cursor = targetMode === "move" ? "grabbing" : "ew-resize";
                  drawTimeline();
                  return;
                }
              }

              // Clicking an inactive animation bar selects & plays it immediately
              if (!ht.activeHit && ht.bestInactive >= 0) {
                selectClip(ht.bestInactive, true);
                return;
              }

              // Clicking inside active clip blue background (or ruler / gap) scrubs frames
              tlUi.drag = { kind: "scrub" };
              tlCanvas.setPointerCapture(ev.pointerId);
              setFrame(geom.xToFrame(lx, !ev.shiftKey), true);
            });

            tlCanvas.addEventListener("pointermove", function (ev) {
              var geom = getTimelineGeom();
              if (!geom) return;
              var lx = ev.clientX - geom.rect.left;
              var ly = ev.clientY - geom.rect.top;
              var prevCtrl = tlUi.ctrlHeld;
              tlUi.ctrlHeld = !!(ev.ctrlKey || ev.metaKey);

              if (tlUi.drag && tlUi.drag.kind === "range") {
                var d = tlUi.drag;
                var c = st.clips[d.clipIdx];
                if (!c) return;
                var curF = geom.xToFrame(lx, true);
                if (d.mode === "move") {
                  var delta = Math.max(1 - d.origLo, Math.min(model.numFrames - d.origHi, curF - d.startFrame));
                  var nLo = d.origLo + delta;
                  var nHi = d.origHi + delta;
                  if (d.isRev) { c.rangeStart = nHi; c.rangeEnd = nLo; }
                  else { c.rangeStart = nLo; c.rangeEnd = nHi; }
                  if (d.origStartFrame != null) {
                    c.startframe = Math.max(nLo, Math.min(nHi, d.origStartFrame + delta));
                  }
                  if (d.origFrameFloat >= d.origLo && d.origFrameFloat <= d.origHi) {
                    st.frameFloat = clampFrame1(d.origFrameFloat + delta);
                  }
                } else if (d.mode === "left") {
                  var nLo2 = Math.max(1, Math.min(d.origHi, curF));
                  if (d.isRev) c.rangeEnd = nLo2;
                  else c.rangeStart = nLo2;
                  if (c.startframe != null && c.startframe < nLo2) c.startframe = nLo2;
                  st.frameFloat = nLo2;
                } else if (d.mode === "right") {
                  var nHi2 = Math.max(d.origLo, Math.min(model.numFrames, curF));
                  if (d.isRev) c.rangeStart = nHi2;
                  else c.rangeEnd = nHi2;
                  if (c.startframe != null && c.startframe > nHi2) c.startframe = nHi2;
                  st.frameFloat = nHi2;
                }
                c.hasRange = true;
                c.reverse = c.rangeEnd < c.rangeStart;
                if (c.rangeStart !== d.origStart || c.rangeEnd !== d.origEnd) d.changed = true;
                if (tlTip) {
                  var lenF = Math.abs(c.rangeEnd - c.rangeStart) + 1;
                  tlTip.textContent = c.name + " [" + c.rangeStart + ".." + c.rangeEnd + "] (" + lenF + " " + T("к.", "fr.") + ")";
                  tlTip.style.left = Math.max(36, Math.min(geom.cw - 36, lx)) + "px";
                  tlTip.classList.remove("hidden");
                }
                tlCanvas.style.cursor = d.mode === "move" ? "grabbing" : "ew-resize";
                updateDynamicReadouts();
                requestDraw();
                return;
              }

              var fHover = geom.xToFrame(lx, true);
              if (tlUi.drag && tlUi.drag.kind === "scrub") {
                setFrame(geom.xToFrame(lx, !ev.shiftKey), true);
              }

              var ht = hitTestTimelineClips(lx, ly, geom);
              var prevHovClip = tlUi.hoverClip;
              var prevHovHdl = tlUi.hoverHandle;
              tlUi.hoverClip = (!tlUi.drag && !tlUi.ctrlHeld && !ht.activeHit) ? ht.bestInactive : -1;
              tlUi.hoverHandle = (tlUi.ctrlHeld && editCtrl && editCtrl.editable) ? ht.activeHandle : "";

              if (tlUi.ctrlHeld && editCtrl && editCtrl.editable) {
                if (tlUi.hoverHandle === "left" || tlUi.hoverHandle === "right") tlCanvas.style.cursor = "ew-resize";
                else if (tlUi.hoverHandle === "move" || ht.bestInactive >= 0) tlCanvas.style.cursor = "grab";
                else tlCanvas.style.cursor = "ew-resize";
              } else if (tlUi.hoverClip >= 0) {
                tlCanvas.style.cursor = "pointer";
              } else {
                tlCanvas.style.cursor = "ew-resize";
              }

              if (tlUi.hoverClip !== prevHovClip || tlUi.hoverHandle !== prevHovHdl || tlUi.ctrlHeld !== prevCtrl) {
                drawTimeline();
              }

              if (tlTip) {
                var tipParts = ["#" + fHover];
                if (ht.hoveredClips.length) {
                  var names = [];
                  for (var hi = 0; hi < ht.hoveredClips.length && names.length < 3; hi++) {
                    var hc = st.clips[ht.hoveredClips[hi]];
                    if (hc && names.indexOf(hc.name) === -1) names.push(hc.name);
                  }
                  if (names.length) {
                    var extraC = ht.hoveredClips.length > names.length ? (" +" + (ht.hoveredClips.length - names.length)) : "";
                    tipParts.push(names.join(" / ") + extraC);
                  }
                }
                var sClips = currentClipObj() ? [currentClipObj()] : st.clips;
                for (var si = 0; si < sClips.length; si++) {
                  var fs = sClips[si].frameSounds;
                  for (var fi = 0; fi < fs.length; fi++) {
                    if (fs[fi].frame === fHover) tipParts.push("♪ " + baseName(fs[fi].sound));
                  }
                }
                tlTip.textContent = tipParts.join(" · ");
                tlTip.style.left = Math.max(24, Math.min(geom.cw - 24, lx)) + "px";
                tlTip.classList.remove("hidden");
              }
            });

            function endTimelineDrag() {
              var d = tlUi.drag;
              tlUi.drag = null;
              if (d && d.kind === "range" && editCtrl) {
                if (d.changed) {
                  editCtrl.markAnimDirty();
                } else {
                  editCtrl.popUnusedUndo();
                  drawTimeline();
                }
              }
            }
            tlCanvas.addEventListener("pointerup", endTimelineDrag);
            tlCanvas.addEventListener("pointercancel", endTimelineDrag);
            tlCanvas.addEventListener("pointerleave", function () {
              if (!tlUi.drag) {
                var changedH = tlUi.hoverClip !== -1 || tlUi.hoverHandle !== "";
                tlUi.hoverClip = -1;
                tlUi.hoverHandle = "";
                if (changedH) drawTimeline();
              }
              if (tlTip) tlTip.classList.add("hidden");
            });
          }

          // WebGL stage init & orbit/pan/zoom/gizmo/pick/drop
          var stage = root.querySelector("#azmvStage");
          glCanvas = root.querySelector("#azmvCanvas");
          var glErr = root.querySelector("#azmvGlErr");
          if (glCanvas && glMod && !renderer) {
            try { renderer = glMod.createRenderer(glCanvas); } catch (e) { st.glError = String((e && e.message) || e); }
            if (!renderer) {
              if (glErr) {
                glErr.textContent = st.glError || T("WebGL недоступен в этом браузере.", "WebGL is unavailable in this browser.");
                glErr.classList.remove("hidden");
              }
            } else {
              renderer.setModel(model);
              pushRendererOptions();
            }
          }

          if (glCanvas) {
            var dragMode = ""; // orbit | pan | gizmo
            var lastX = 0, lastY = 0;
            glCanvas.addEventListener("contextmenu", function (ev) { ev.preventDefault(); });
            glCanvas.addEventListener("pointerdown", function (ev) {
              if (expMenu) expMenu.classList.add("hidden");
              var rect = glCanvas.getBoundingClientRect();
              var lx = ev.clientX - rect.left, ly = ev.clientY - rect.top;

              if (editCtrl && editCtrl.onCanvasPointerDown(ev, lx, ly)) {
                dragMode = "gizmo";
                glCanvas.setPointerCapture(ev.pointerId);
                glCanvas.classList.add("is-dragging");
                ev.preventDefault();
                return;
              }

              if (ev.button === 0 && !ev.shiftKey) dragMode = "orbit";
              else if (ev.button === 1 || ev.button === 2 || (ev.button === 0 && ev.shiftKey)) dragMode = "pan";
              else return;
              lastX = ev.clientX; lastY = ev.clientY;
              glCanvas.setPointerCapture(ev.pointerId);
              glCanvas.classList.add("is-dragging");
              ev.preventDefault();
            });
            glCanvas.addEventListener("pointermove", function (ev) {
              var rect = glCanvas.getBoundingClientRect();
              var lx = ev.clientX - rect.left, ly = ev.clientY - rect.top;
              if (!dragMode) {
                if (editCtrl) {
                  var overGiz = editCtrl.onCanvasHover(lx, ly);
                  glCanvas.style.cursor = overGiz ? "pointer" : "";
                }
                return;
              }
              if (editCtrl && editCtrl.onCanvasPointerMove(ev, lx, ly)) return;
              if (!renderer) return;
              var dx = ev.clientX - lastX, dy = ev.clientY - lastY;
              lastX = ev.clientX; lastY = ev.clientY;
              if (dragMode === "orbit") renderer.orbit(dx, dy);
              else if (dragMode === "pan") renderer.pan(dx, dy);
              requestDraw();
            });
            function endGlDrag(ev) {
              var rect = glCanvas.getBoundingClientRect();
              var lx = ev ? (ev.clientX - rect.left) : 0;
              var ly = ev ? (ev.clientY - rect.top) : 0;
              if (editCtrl) editCtrl.onCanvasPointerUp(ev, lx, ly);
              dragMode = "";
              glCanvas.classList.remove("is-dragging");
            }
            glCanvas.addEventListener("pointerup", endGlDrag);
            glCanvas.addEventListener("pointercancel", endGlDrag);
            glCanvas.addEventListener("wheel", function (ev) {
              if (!renderer) return;
              ev.preventDefault();
              renderer.zoom(ev.deltaY);
              requestDraw();
            }, { passive: false });
            glCanvas.addEventListener("dblclick", function () {
              if (st.workMode === "model") return;
              if (renderer) renderer.fitCamera("iso");
              requestDraw();
            });
          }

          var dropHint = root.querySelector("#azmvDropHint");
          if (stage) {
            stage.addEventListener("dragover", function (ev) {
              if (ev.dataTransfer && ev.dataTransfer.types && ev.dataTransfer.types.indexOf("Files") !== -1) {
                ev.preventDefault();
                if (dropHint) dropHint.classList.remove("hidden");
              }
            });
            stage.addEventListener("dragleave", function (ev) {
              if (!stage.contains(ev.relatedTarget) && dropHint) dropHint.classList.add("hidden");
            });
            stage.addEventListener("drop", function (ev) {
              if (dropHint) dropHint.classList.add("hidden");
              var f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
              if (!f) return;
              var fe = extOf(f.name);
              if (TEX_EXTS[fe]) { ev.preventDefault(); loadMainTextureFromFile(f); }
              else if ((fe === ".obj" || fe === ".glb") && editCtrl && editCtrl.editable) { ev.preventDefault(); editCtrl.import3dFile(f); }
            });
          }

          updateHeaderStats();
          renderClipsList();
          renderPartsList();
          renderTexPickerList();
          updateTextureUi();
          syncModeUi();
          renderEditPanels();
          syncRailVisibility();
          syncDirtyFlags();
          updateDynamicReadouts();
          requestDraw();
        }

        function onDocClick() {
          var m = root.querySelector("#azmvExportMenu");
          if (m) m.classList.add("hidden");
        }
        document.addEventListener("click", onDocClick);

        function isTypingTarget(el) {
          if (!el) return false;
          var tag = (el.tagName || "").toUpperCase();
          if (tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable) return true;
          if (tag === "INPUT") {
            var tp = String(el.type || "text").toLowerCase();
            return tp !== "range" && tp !== "checkbox" && tp !== "radio" && tp !== "button" && tp !== "submit" && tp !== "file";
          }
          return false;
        }

        function onKeyDown(ev) {
          if (!model || disposed) return;
          if (win.AzCustomEditors && typeof win.AzCustomEditors.isActiveBox === "function") {
            if (!win.AzCustomEditors.isActiveBox(box)) return;
          } else if (box.classList.contains("hidden") || win._azGameHasFocus) {
            return;
          }
          if (ev.key === "Control" || ev.key === "Meta") {
            if (!tlUi.ctrlHeld) { tlUi.ctrlHeld = true; drawTimeline(); }
          }
          var mod = (ev.ctrlKey || ev.metaKey) && !ev.altKey;
          var code = ev.code || "";
          if (mod && code === "KeyS") {
            ev.preventDefault(); ev.stopPropagation();
            if (editCtrl && editCtrl.state.dirtyModel) doSaveModel();
            if (editCtrl && editCtrl.state.dirtyAnim) doSaveAnimScript();
            return;
          }
          if (isTypingTarget(ev.target)) return;
          if (mod && code === "KeyZ" && editCtrl) {
            ev.preventDefault(); ev.stopPropagation();
            if (ev.shiftKey) editCtrl.redo(); else editCtrl.undo();
            return;
          }
          if (mod && code === "KeyY" && editCtrl) {
            ev.preventDefault(); ev.stopPropagation();
            editCtrl.redo();
            return;
          }
          if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

          if (st.workMode === "model" && editCtrl) {
            if (code === "Digit1") { editCtrl.state.gizmoMode = "move"; pushRendererOptions(); renderEditPanels(); requestDraw(); return; }
            if (code === "Digit2") { editCtrl.state.gizmoMode = "rotate"; pushRendererOptions(); renderEditPanels(); requestDraw(); return; }
            if (code === "Digit3") { editCtrl.state.gizmoMode = "scale"; pushRendererOptions(); renderEditPanels(); requestDraw(); return; }
            if (code === "Escape" && editCtrl.state.selection.length) { ev.preventDefault(); editCtrl.setSelection([]); return; }
            if (code === "Delete" && editCtrl.state.selection.length) {
              ev.preventDefault();
              editCtrl.pushUndo();
              if (codec.deleteVertices(model, editCtrl.state.selection)) {
                editCtrl.state.selection = [];
                editCtrl.state.dirtyModel = true;
                codec.rebuildModelParts(model);
                st.visibleParts = model.parts.map(function () { return true; });
                if (renderer) renderer.invalidateGeometry(true);
                syncDirtyFlags(); updateHeaderStats(); renderEditPanels(); requestDraw();
              }
              return;
            }
          }

          if (code === "Space" && st.workMode !== "model" && model.numFrames > 1) {
            ev.preventDefault(); ev.stopPropagation();
            st.playing = !st.playing;
            if (!st.playing) stopAllSfx();
            syncPlayButton(); requestDraw();
          } else if (code === "ArrowLeft" && model.numFrames > 1) {
            ev.preventDefault(); ev.stopPropagation();
            setFrame(Math.round(st.frameFloat) - (ev.shiftKey ? 5 : 1), true);
          } else if (code === "ArrowRight" && model.numFrames > 1) {
            ev.preventDefault(); ev.stopPropagation();
            setFrame(Math.round(st.frameFloat) + (ev.shiftKey ? 5 : 1), true);
          } else if (code === "KeyW") {
            st.wireframe = !st.wireframe;
            var bw = root.querySelector("#azmvTogWire"); if (bw) bw.classList.toggle("is-primary", st.wireframe);
            pushRendererOptions(); requestDraw();
          } else if (code === "KeyG") {
            st.grid = !st.grid;
            var bg = root.querySelector("#azmvTogGrid"); if (bg) bg.classList.toggle("is-primary", st.grid);
            pushRendererOptions(); requestDraw();
          } else if (code === "KeyB") {
            st.showBBox = !st.showBBox;
            var bb = root.querySelector("#azmvTogBBox"); if (bb) bb.classList.toggle("is-primary", st.showBBox);
            var cb = root.querySelector("#azmvChkBBox"); if (cb) cb.checked = st.showBBox;
            pushRendererOptions(); requestDraw();
          } else if (code === "KeyO" && model.numFrames > 1) {
            st.onion = !st.onion;
            var bo = root.querySelector("#azmvTogOnion"); if (bo) bo.classList.toggle("is-primary", st.onion);
            var co = root.querySelector("#azmvChkOnion"); if (co) co.checked = st.onion;
            pushRendererOptions(); drawTimeline(); requestDraw();
          } else if (code === "KeyF" || code === "Digit0") {
            if (renderer) renderer.fitCamera("iso");
            requestDraw();
          }
        }
        function onKeyUp(ev) {
          if (disposed) return;
          if (ev.key === "Control" || ev.key === "Meta") {
            var nextC = !!(ev.ctrlKey || ev.metaKey);
            if (tlUi.ctrlHeld !== nextC) { tlUi.ctrlHeld = nextC; drawTimeline(); }
          }
        }
        function onWinBlur() {
          if (disposed) return;
          if (tlUi.ctrlHeld) { tlUi.ctrlHeld = false; drawTimeline(); }
        }
        win.addEventListener("keydown", onKeyDown, true);
        win.addEventListener("keyup", onKeyUp, true);
        win.addEventListener("blur", onWinBlur);

        if (typeof ResizeObserver !== "undefined") {
          resizeObs = new ResizeObserver(function () {
            if (disposed) return;
            var w = root.clientWidth || box.clientWidth || 0;
            if (w <= 0) return;
            var nextWide = w >= 820;
            if (nextWide !== st.isWide) {
              st.isWide = nextWide;
              syncRailVisibility();
            } else {
              drawTimeline();
              requestDraw();
            }
          });
          resizeObs.observe(root);
        }

        if (typeof MutationObserver !== "undefined" && document.body) {
          themeObs = new MutationObserver(function () {
            if (disposed) return;
            pushRendererOptions();
            drawTimeline();
            requestDraw();
          });
          themeObs.observe(document.body, { attributes: true, attributeFilter: ["data-theme"] });
        }

        runAutoDiscovery();
        buildShell();

        return {
          onI18n: function () { rebuildPreservingGl(); },
          onActivate: function () {
            var w = root.clientWidth || box.clientWidth || 0;
            if (w > 0) {
              var nextWide = w >= 820;
              if (nextWide !== st.isWide) { st.isWide = nextWide; syncRailVisibility(); }
            }
            drawTimeline();
            requestDraw();
          },
          onDeactivate: function () {
            if (st.playing) { st.playing = false; syncPlayButton(); }
            stopAllSfx();
          },
          dispose: function () {
            disposed = true;
            if (rafId) { try { win.cancelAnimationFrame(rafId); } catch (_) {} rafId = 0; }
            stopAllSfx();
            if (sfxCtx) { try { sfxCtx.close(); } catch (_) {} sfxCtx = null; }
            if (resizeObs) { try { resizeObs.disconnect(); } catch (_) {} resizeObs = null; }
            if (themeObs) { try { themeObs.disconnect(); } catch (_) {} themeObs = null; }
            document.removeEventListener("click", onDocClick);
            win.removeEventListener("keydown", onKeyDown, true);
            win.removeEventListener("keyup", onKeyUp, true);
            win.removeEventListener("blur", onWinBlur);
            if (renderer) { renderer.dispose(); renderer = null; }
          }
        };
      }
    });
  }

  registerEditor();
})(typeof window !== "undefined" ? window : globalThis);
