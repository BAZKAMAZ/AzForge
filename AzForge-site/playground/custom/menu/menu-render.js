/* ==========================================================================
 * AzForge Studio — Azangara Menu & Resource Visual Renderer
 * (custom/menu/menu-render.js)
 *
 * Renders:
 *   - Interactive 640x480 Azangara menus (all 12 engine layers + page host)
 *   - Shared offscreen WebGL 3D renderer for $models, 3D cursor diamond,
 *     bonus_res.txt, and monster_res.txt (with Canvas2D fallback)
 *   - Live Resource Previews: Bonuses (glow FX + 3D + icon), Monsters
 *     (3D + animation clips + Easy/Hard skins + BBoxes + Die burst),
 *     Castles (640x480 layered art + levels)
 * ========================================================================== */
(function (win) {
  "use strict";

  var GAME_W = 640;
  var GAME_H = 480;
  var MENU_FOCAL = 240 * Math.sqrt(3); // 60 deg vertical FOV
  var MENU_NEAR_Z = 0.1;
  var MENU_FAR_Z = 100.0;
  var ANIM_SEL_GROW_DUR = 0.35;
  var ANIM_HOVER_SCALE_DUR = 0.30;
  var ANIM_HOVER_SCALE_MAX = 1.06;
  var ANIM_HELP_PULSE_DUR = 1.20;
  var DEFAULT_MODES = ["640x480", "800x600", "1024x768", "1280x720", "1280x960", "1600x1200", "1920x1080"];

  function P() { return win.AzMenuParser; }
  function FC() { return win.AzFontCodec; }
  function MC() { return win.AzMmdCodec; }

  /* ---------- Math Helpers (DirectXMath row-vector compatible) ---------- */
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function moveToward(cur, target, step) {
    if (cur < target) return Math.min(cur + step, target);
    if (cur > target) return Math.max(cur - step, target);
    return cur;
  }
  function easeOutCubic(t) {
    t = clamp(t, 0, 1);
    var u = 1 - t;
    return 1 - u * u * u;
  }
  function easeInOutQuad(t) {
    t = clamp(t, 0, 1);
    return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
  }

  function matRowIdentity() {
    return new Float32Array([
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1
    ]);
  }

  // Row-vector multiply: v' = (v * a) * b = v * (a * b)
  function matRowMul(a, b) {
    var r = new Float32Array(16);
    for (var i = 0; i < 4; i++) {
      var i4 = i * 4;
      var a0 = a[i4], a1 = a[i4 + 1], a2 = a[i4 + 2], a3 = a[i4 + 3];
      for (var j = 0; j < 4; j++) {
        r[i4 + j] = a0 * b[j] + a1 * b[4 + j] + a2 * b[8 + j] + a3 * b[12 + j];
      }
    }
    return r;
  }

  // Column-major multiply (for WebGL MVP = P_col * M_col)
  function matColMul(a, b) {
    var r = new Float32Array(16);
    for (var c = 0; c < 4; c++) {
      var c4 = c * 4;
      var b0 = b[c4], b1 = b[c4 + 1], b2 = b[c4 + 2], b3 = b[c4 + 3];
      r[c4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
      r[c4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
      r[c4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      r[c4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return r;
  }

  function matScaling(s) {
    return new Float32Array([
      s, 0, 0, 0,
      0, s, 0, 0,
      0, 0, s, 0,
      0, 0, 0, 1
    ]);
  }

  function matTranslation(x, y, z) {
    return new Float32Array([
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      x, y, z, 1
    ]);
  }

  // DirectXMath XMMatrixRotationRollPitchYaw: Rz(roll) * Rx(pitch) * Ry(yaw)
  function matRotationRPY(pitch, yaw, roll) {
    var cp = Math.cos(pitch), sp = Math.sin(pitch);
    var cy = Math.cos(yaw), sy = Math.sin(yaw);
    var cr = Math.cos(roll), sr = Math.sin(roll);
    var rz = new Float32Array([cr, sr, 0, 0,  -sr, cr, 0, 0,  0, 0, 1, 0,  0, 0, 0, 1]);
    var rx = new Float32Array([1, 0, 0, 0,  0, cp, sp, 0,  0, -sp, cp, 0,  0, 0, 0, 1]);
    var ry = new Float32Array([cy, 0, -sy, 0,  0, 1, 0, 0,  sy, 0, cy, 0,  0, 0, 0, 1]);
    return matRowMul(matRowMul(rz, rx), ry);
  }

  // Scene_DrawModels order: Rz multiplied first, then Ry, then Rx (v' = v * Rx * Ry * Rz)
  function matRotationModelXYZ(ax, ay, az) {
    var cx = Math.cos(ax), sx = Math.sin(ax);
    var cy = Math.cos(ay), sy = Math.sin(ay);
    var cz = Math.cos(az), sz = Math.sin(az);
    var rx = new Float32Array([1, 0, 0, 0,  0, cx, sx, 0,  0, -sx, cx, 0,  0, 0, 0, 1]);
    var ry = new Float32Array([cy, 0, -sy, 0,  0, 1, 0, 0,  sy, 0, cy, 0,  0, 0, 0, 1]);
    var rz = new Float32Array([cz, sz, 0, 0,  -sz, cz, 0, 0,  0, 0, 1, 0,  0, 0, 0, 1]);
    return matRowMul(matRowMul(rx, ry), rz);
  }

  function matRotationAxis(ax, ay, az, angle) {
    var len = Math.sqrt(ax * ax + ay * ay + az * az);
    if (len < 1e-6) return matRowIdentity();
    var x = ax / len, y = ay / len, z = az / len;
    var c = Math.cos(angle), s = Math.sin(angle), k = 1 - c;
    return new Float32Array([
      c + x * x * k,     x * y * k + z * s, x * z * k - y * s, 0,
      x * y * k - z * s, c + y * y * k,     y * z * k + x * s, 0,
      x * z * k + y * s, y * z * k - x * s, c + z * z * k,     0,
      0, 0, 0, 1
    ]);
  }

  function matPerspectiveRH(fovYRad, aspect, nearZ, farZ) {
    var f = 1.0 / Math.tan(fovYRad * 0.5);
    var nf = 1.0 / (nearZ - farZ);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (farZ + nearZ) * nf, -1,
      0, 0, 2 * farZ * nearZ * nf, 0
    ]);
  }

  function matOrthoRH(halfW, halfH, nearZ, farZ) {
    var nf = 1.0 / (nearZ - farZ);
    return new Float32Array([
      1 / halfW, 0, 0, 0,
      0, 1 / halfH, 0, 0,
      0, 0, 2 * nf, 0,
      0, 0, (farZ + nearZ) * nf, 1
    ]);
  }

  function normRel(p) { return P() ? P().normRel(p) : String(p || "").replace(/\\/g, "/").replace(/^\/+/, "").trim(); }
  function baseName(p) { return P() ? P().baseName(p) : normRel(p).split("/").pop(); }
  function stemOf(p) { return P() ? P().stemOf(p) : baseName(p).replace(/\.[^.]+$/, ""); }
  function extOf(p) {
    var b = baseName(p).toLowerCase();
    var d = b.lastIndexOf(".");
    return d === -1 ? "" : b.slice(d);
  }

  /* ---------- Asset Store (resmod/ -> MEMFS + Texture/Font/Model Caches) ---------- */
  function createAssetStore(onDirty) {
    var notifyDirty = typeof onDirty === "function" ? onDirty : function () {};
    var texCache = Object.create(null);
    var fontCache = Object.create(null);
    var modelCache = Object.create(null);
    var animCache = Object.create(null);
    var menuCfg = null;
    var keyBinds = null;
    var resIndex = null;
    var menuFilesCache = null;

    function stripResmodPath(p) {
      return normRel(p).replace(/^(?:.*\/)?resmod\//i, "");
    }

    function isMemfsEdited(rel) {
      return !!(win.AzGameFs && typeof win.AzGameFs.isEdited === "function" && win.AzGameFs.isEdited(rel));
    }

    function readRaw(relPath, wantText) {
      var clean = normRel(relPath);
      if (!clean) return null;
      var low = clean.toLowerCase();
      var bn = baseName(clean).toLowerCase();
      var wantStem = stemOf(clean).toLowerCase();

      // 1. Exact path match in active project (resmod/ priority)
      var resmodBnHit = null;
      if (win.AzIdeFs && typeof win.AzIdeFs.listFiles === "function" &&
          win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
        var pFiles = win.AzIdeFs.listFiles();
        for (var i = 0; i < pFiles.length; i++) {
          var f = pFiles[i];
          if (!f) continue;
          var fp = normRel(f.path);
          var fpLow = fp.toLowerCase();
          var strippedLow = stripResmodPath(fp).toLowerCase();
          if (fpLow === low || strippedLow === low || fpLow.endsWith("/" + low)) {
            var rec = win.AzIdeFs.getFile(f.path);
            if (rec) {
              if (wantText && typeof rec.content === "string") return { text: rec.content, path: fp, source: "resmod", edited: true };
              if (!wantText && rec.content) {
                var u8 = (rec.content instanceof Uint8Array) ? rec.content : new Uint8Array(rec.content);
                return { bytes: u8, path: fp, source: "resmod", edited: true };
              }
            }
          } else if (!resmodBnHit && baseName(fpLow) === bn) {
            resmodBnHit = f;
          }
        }
      }

      // 2. Exact path match in Live Game MEMFS (before falling back to basename in resmod)
      var gBn = null;
      var gStem = null;
      if (win.AzGameFs) {
        var tryPaths = [clean, low];
        for (var ti = 0; ti < tryPaths.length; ti++) {
          if (typeof win.AzGameFs.exists === "function" && win.AzGameFs.exists(tryPaths[ti])) {
            var gRec = win.AzGameFs.readFile(tryPaths[ti]);
            if (gRec) {
              var rp = gRec.rel || tryPaths[ti];
              var ed = isMemfsEdited(rp);
              if (wantText) {
                var txt = typeof gRec.text === "string" ? gRec.text : decodeBytesCp1251(gRec.bytes);
                return { text: txt, path: rp, source: "memfs", edited: ed };
              }
              if (gRec.bytes) return { bytes: gRec.bytes, path: rp, source: "memfs", edited: ed };
            }
          }
        }
        if (typeof win.AzGameFs.listFiles === "function") {
          var gFiles = win.AzGameFs.listFiles();
          var wantExt = extOf(clean);
          for (var j = 0; j < gFiles.length; j++) {
            var rawEntry = gFiles[j];
            var rawStr = typeof rawEntry === "string" ? rawEntry : (rawEntry && (rawEntry.rel || rawEntry.path));
            if (!rawStr) continue;
            var gf = normRel(rawStr);
            var gfLow = gf.toLowerCase();
            if (gfLow === low || gfLow.endsWith("/" + low)) {
              var gr = win.AzGameFs.readFile(gf);
              if (gr) {
                var rp2 = gr.rel || gf;
                var ed2 = isMemfsEdited(rp2);
                if (wantText) return { text: typeof gr.text === "string" ? gr.text : decodeBytesCp1251(gr.bytes), path: rp2, source: "memfs", edited: ed2 };
                if (gr.bytes) return { bytes: gr.bytes, path: rp2, source: "memfs", edited: ed2 };
              }
            } else if (!gBn && baseName(gfLow) === bn) {
              gBn = gf;
            } else if (!gStem && wantExt && stemOf(gfLow) === wantStem && isSameAssetCategory(wantExt, extOf(gfLow))) {
              gStem = gf;
            }
          }
        }
      }

      // 3. Basename fallback: resmod/ first, then MEMFS basename / stem
      if (resmodBnHit && win.AzIdeFs && typeof win.AzIdeFs.getFile === "function") {
        var rec2 = win.AzIdeFs.getFile(resmodBnHit.path);
        if (rec2) {
          if (wantText && typeof rec2.content === "string") return { text: rec2.content, path: normRel(resmodBnHit.path), source: "resmod", edited: true };
          if (!wantText && rec2.content) {
            var u8b = (rec2.content instanceof Uint8Array) ? rec2.content : new Uint8Array(rec2.content);
            return { bytes: u8b, path: normRel(resmodBnHit.path), source: "resmod", edited: true };
          }
        }
      }
      var pick = gBn || gStem;
      if (pick && win.AzGameFs && typeof win.AzGameFs.readFile === "function") {
        var gr2 = win.AzGameFs.readFile(pick);
        if (gr2) {
          var rp3 = gr2.rel || pick;
          var ed3 = isMemfsEdited(rp3);
          if (wantText) return { text: typeof gr2.text === "string" ? gr2.text : decodeBytesCp1251(gr2.bytes), path: rp3, source: "memfs", edited: ed3 };
          if (gr2.bytes) return { bytes: gr2.bytes, path: rp3, source: "memfs", edited: ed3 };
        }
      }
      return null;
    }

    function resolveAssetMeta(relPath) {
      var clean = normRel(relPath);
      var meta = {
        clean: clean,
        activeSource: "",
        inResmod: false,
        resmodPath: "",
        inMemfs: false,
        memfsPath: "",
        memfsEdited: false
      };
      if (!clean) return meta;
      var low = clean.toLowerCase();
      var bn = baseName(clean).toLowerCase();
      var resmodExact = false;
      var resmodBn = "";
      var memfsExact = false;
      var memfsBn = "";

      if (win.AzIdeFs && typeof win.AzIdeFs.listFiles === "function" &&
          win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
        var pFiles = win.AzIdeFs.listFiles();
        for (var i = 0; i < pFiles.length; i++) {
          var f = pFiles[i];
          if (!f || !f.path) continue;
          var fp = normRel(f.path);
          var fpLow = fp.toLowerCase();
          var strippedLow = stripResmodPath(fp).toLowerCase();
          if (fpLow === low || strippedLow === low || fpLow.endsWith("/" + low)) {
            resmodExact = true;
            meta.inResmod = true;
            meta.resmodPath = fp;
            break;
          } else if (!resmodBn && baseName(fpLow) === bn) {
            resmodBn = fp;
          }
        }
      }

      if (win.AzGameFs) {
        if (typeof win.AzGameFs.exists === "function" && win.AzGameFs.exists(clean)) {
          memfsExact = true;
          meta.inMemfs = true;
          meta.memfsPath = clean;
          meta.memfsEdited = isMemfsEdited(clean);
        } else if (typeof win.AzGameFs.exists === "function" && win.AzGameFs.exists(low)) {
          memfsExact = true;
          meta.inMemfs = true;
          meta.memfsPath = low;
          meta.memfsEdited = isMemfsEdited(low);
        } else if (typeof win.AzGameFs.listFiles === "function") {
          var gFiles = win.AzGameFs.listFiles();
          for (var j = 0; j < gFiles.length; j++) {
            var ge = gFiles[j];
            var gs = typeof ge === "string" ? ge : (ge && (ge.rel || ge.path));
            if (!gs) continue;
            var gf = normRel(gs);
            var gfLow = gf.toLowerCase();
            if (gfLow === low || gfLow.endsWith("/" + low)) {
              memfsExact = true;
              meta.inMemfs = true;
              meta.memfsPath = gf;
              meta.memfsEdited = isMemfsEdited(gf);
              break;
            } else if (!memfsBn && baseName(gfLow) === bn) {
              memfsBn = gf;
            }
          }
        }
      }

      if (!resmodExact && !memfsExact) {
        if (resmodBn) { meta.inResmod = true; meta.resmodPath = resmodBn; }
        if (memfsBn) { meta.inMemfs = true; meta.memfsPath = memfsBn; meta.memfsEdited = isMemfsEdited(memfsBn); }
      }

      if (meta.inResmod) meta.activeSource = "resmod";
      else if (meta.inMemfs) meta.activeSource = "memfs";
      return meta;
    }

    function getFsSignature() {
      var parts = [];
      if (win.AzIdeFs && typeof win.AzIdeFs.listFiles === "function" &&
          win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
        var ap = win.AzIdeFs.getActiveProject();
        var pf = win.AzIdeFs.listFiles();
        var pSum = 0;
        for (var i = 0; i < pf.length; i++) {
          var f = pf[i];
          if (!f) continue;
          pSum += (f.size || 0) + (f.updatedAt || 0);
        }
        parts.push("P:" + (ap.id || "") + ":" + (ap.updatedAt || 0) + ":" + pf.length + ":" + pSum);
      } else {
        parts.push("P:0");
      }
      if (win.AzGameFs && typeof win.AzGameFs.listFiles === "function") {
        var gf = win.AzGameFs.listFiles();
        var rev = typeof win.AzGameFs.getRevision === "function" ? win.AzGameFs.getRevision() : 0;
        parts.push("G:" + gf.length + ":" + rev);
      } else {
        parts.push("G:0");
      }
      return parts.join("|");
    }

    function isSameAssetCategory(extA, extB) {
      var imgs = { ".tga": 1, ".png": 1, ".jpg": 1, ".jpeg": 1, ".bmp": 1 };
      if (imgs[extA] && imgs[extB]) return true;
      return extA === extB;
    }

    function decodeBytesCp1251(bytes) {
      if (!bytes) return "";
      if (typeof TextDecoder !== "undefined") {
        try { return new TextDecoder("windows-1251").decode(bytes); } catch (_) {}
      }
      var s = "";
      for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return s;
    }

    function readText(relPath) {
      var r = readRaw(relPath, true);
      return r ? r.text : "";
    }

    function readBytes(relPath) {
      var r = readRaw(relPath, false);
      return r ? r : null;
    }

    function buildLumaAlphaCanvas(srcCanvas) {
      var w = srcCanvas.width, h = srcCanvas.height;
      if (w <= 0 || h <= 0) return srcCanvas;
      var c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      var ctx = c.getContext("2d");
      ctx.drawImage(srcCanvas, 0, 0);
      var id = ctx.getImageData(0, 0, w, h);
      var d = id.data;
      for (var i = 0; i < d.length; i += 4) {
        var m = d[i] > d[i + 1] ? d[i] : d[i + 1];
        if (d[i + 2] > m) m = d[i + 2];
        d[i + 3] = m;
      }
      ctx.putImageData(id, 0, 0);
      return c;
    }

    function getTexture(relPath) {
      var clean = normRel(relPath);
      if (!clean) return null;
      var key = clean.toLowerCase();
      if (texCache[key]) return texCache[key];

      var entry = {
        path: clean,
        resolvedPath: clean,
        source: "",
        edited: false,
        ready: false,
        failed: false,
        width: 0,
        height: 0,
        canvas: null,
        rgba: null,
        lumaCanvas: null,
        tintCache: Object.create(null),
        ext: extOf(clean)
      };
      texCache[key] = entry;

      var rec = readBytes(clean);
      if (!rec || !rec.bytes) {
        entry.failed = true;
        return entry;
      }
      entry.source = rec.source || "";
      entry.resolvedPath = rec.path || clean;
      entry.edited = !!rec.edited;
      entry.ext = extOf(rec.path || clean);

      if (entry.ext === ".tga" && win.AzTextureCodec && typeof win.AzTextureCodec.decodeTga === "function") {
        try {
          var tga = win.AzTextureCodec.decodeTga(rec.bytes);
          var pix = tga && (tga.rgba || tga.pixels);
          if (tga && pix && tga.width > 0 && tga.height > 0) {
            var c = document.createElement("canvas");
            c.width = tga.width;
            c.height = tga.height;
            var ctx = c.getContext("2d");
            var imgData = ctx.createImageData(tga.width, tga.height);
            imgData.data.set(pix);
            ctx.putImageData(imgData, 0, 0);
            entry.width = tga.width;
            entry.height = tga.height;
            entry.canvas = c;
            entry.rgba = new Uint8ClampedArray(pix);
            entry.ready = true;
            return entry;
          }
        } catch (_) {}
        entry.failed = true;
        return entry;
      }

      var mime = entry.ext === ".png" ? "image/png"
               : entry.ext === ".bmp" ? "image/bmp"
               : "image/jpeg";
      var blob = new Blob([rec.bytes], { type: mime });
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var w = img.naturalWidth || img.width;
        var h = img.naturalHeight || img.height;
        if (w > 0 && h > 0) {
          var c2 = document.createElement("canvas");
          c2.width = w;
          c2.height = h;
          var ctx2 = c2.getContext("2d");
          ctx2.drawImage(img, 0, 0);
          entry.width = w;
          entry.height = h;
          entry.canvas = c2;
          try { entry.rgba = ctx2.getImageData(0, 0, w, h).data; } catch (_) {}
          entry.ready = true;
        } else {
          entry.failed = true;
        }
        notifyDirty();
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        entry.failed = true;
        notifyDirty();
      };
      img.src = url;
      return entry;
    }

    function getTextureCanvas(entry, opts) {
      if (!entry || !entry.ready || !entry.canvas) return null;
      opts = opts || {};
      var base = entry.canvas;
      if (opts.lumaAlpha && (entry.ext === ".bmp" || entry.ext === ".jpg" || entry.ext === ".jpeg")) {
        if (!entry.lumaCanvas) entry.lumaCanvas = buildLumaAlphaCanvas(entry.canvas);
        base = entry.lumaCanvas;
      }
      var r = opts.r != null ? clamp(opts.r, 0, 1) : 1;
      var g = opts.g != null ? clamp(opts.g, 0, 1) : 1;
      var b = opts.b != null ? clamp(opts.b, 0, 1) : 1;
      if (r > 0.985 && g > 0.985 && b > 0.985) return base;

      // Quantize to 24 steps per channel so fade animations reuse cached canvases
      var qr = Math.round(r * 24);
      var qg = Math.round(g * 24);
      var qb = Math.round(b * 24);
      var key = (opts.lumaAlpha ? "L:" : "N:") + qr + "," + qg + "," + qb;
      if (entry.tintCache[key]) return entry.tintCache[key];

      // Cap tint cache size per texture
      var keys = Object.keys(entry.tintCache);
      if (keys.length > 24) entry.tintCache = Object.create(null);

      var w = base.width, h = base.height;
      var c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      var ctx = c.getContext("2d");
      var src = (base === entry.canvas && entry.rgba)
        ? entry.rgba
        : base.getContext("2d").getImageData(0, 0, w, h).data;
      var out = ctx.createImageData(w, h);
      var d = out.data;
      var fr = qr / 24, fg = qg / 24, fb = qb / 24;
      for (var i = 0; i < d.length; i += 4) {
        var a = src[i + 3];
        if (a === 0) {
          d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0;
        } else {
          d[i]     = (src[i]     * fr) | 0;
          d[i + 1] = (src[i + 1] * fg) | 0;
          d[i + 2] = (src[i + 2] * fb) | 0;
          d[i + 3] = a;
        }
      }
      ctx.putImageData(out, 0, 0);
      entry.tintCache[key] = c;
      return c;
    }

    function getMenuCfg() {
      if (menuCfg) return menuCfg;
      var txt = readText("scripts/menu_cfg.txt");
      menuCfg = P() ? P().parseMenuCfg(txt) : null;
      return menuCfg;
    }

    function getKeyBinds() {
      if (keyBinds) return keyBinds;
      var txt = readText("Azangara.cfg") || readText("scripts/default.cfg");
      keyBinds = P() ? P().parseKeyBinds(txt) : Object.create(null);
      return keyBinds;
    }

    function getGameResourceIndex() {
      if (resIndex) return resIndex;
      resIndex = P() ? P().buildGameResourceIndex({
        player: readText("scripts/player.txt"),
        monsters: readText("scripts/monster_res.txt"),
        bonuses: readText("scripts/bonus_res.txt"),
        menuCfg: readText("scripts/menu_cfg.txt")
      }) : null;
      return resIndex;
    }

    function getFont(fontId) {
      var cfg = getMenuCfg();
      var wanted = String(fontId || "default").trim() || "default";
      if (fontCache[wanted]) return fontCache[wanted];

      var fontFile = "";
      if (cfg && cfg.fonts) {
        for (var i = 0; i < cfg.fonts.length; i++) {
          if (cfg.fonts[i].id === wanted) { fontFile = cfg.fonts[i].fontfile; break; }
        }
        if (!fontFile && wanted !== "default") {
          for (var j = 0; j < cfg.fonts.length; j++) {
            if (cfg.fonts[j].id === "default") { fontFile = cfg.fonts[j].fontfile; break; }
          }
        }
      }
      if (!fontFile) {
        if (wanted === "menuitems") fontFile = "scripts/fnt_zgn2.txt";
        else if (wanted === "bigitems") fontFile = "scripts/big_font_en_3.txt";
        else if (wanted === "way_ng") fontFile = "scripts/way.txt";
        else fontFile = "scripts/multy_e.txt";
      }

      var raw = readText(fontFile);
      if (!raw || !FC()) {
        fontCache[wanted] = null;
        return null;
      }
      var parsed = FC().parseFontScript(raw);
      var pages = [];
      for (var ti = 0; ti < parsed.textures.length; ti++) {
        pages.push(getTexture(parsed.textures[ti].path));
      }
      var bundle = { id: wanted, file: fontFile, font: parsed, pages: pages };
      fontCache[wanted] = bundle;
      return bundle;
    }

    function getModel(relPath) {
      var clean = normRel(relPath);
      if (!clean || !MC()) return null;
      var key = clean.toLowerCase();
      if (modelCache[key] !== undefined) return modelCache[key];

      var rec = readBytes(clean);
      if (!rec || !rec.bytes) {
        modelCache[key] = null;
        return null;
      }
      try {
        var parsed = MC().parseModel(rec.bytes, rec.path || clean);
        modelCache[key] = parsed;
        return parsed;
      } catch (_) {
        modelCache[key] = null;
        return null;
      }
    }

    function getAnimClips(relPath) {
      var clean = normRel(relPath);
      if (!clean || !MC() || typeof MC().parseAnimScript !== "function") return [];
      var key = clean.toLowerCase();
      if (animCache[key]) return animCache[key];
      var txt = readText(clean);
      var clips = [];
      if (txt) {
        try {
          var parsed = MC().parseAnimScript(txt);
          if (parsed && Array.isArray(parsed.clips)) clips = parsed.clips;
          else if (Array.isArray(parsed)) clips = parsed;
        } catch (_) {}
      }
      animCache[key] = clips;
      return clips;
    }

    function listMenuScriptFiles(forceRefresh) {
      if (menuFilesCache && !forceRefresh) return menuFilesCache;
      var byRel = Object.create(null);

      // Base MEMFS scripts
      if (win.AzGameFs && typeof win.AzGameFs.listFiles === "function") {
        var gf = win.AzGameFs.listFiles();
        for (var i = 0; i < gf.length; i++) {
          var gItem = gf[i];
          var gRel = typeof gItem === "string" ? gItem : (gItem && (gItem.rel || gItem.path));
          if (!gRel) continue;
          var rel = normRel(gRel);
          var low = rel.toLowerCase();
          if (low.indexOf("scripts/") !== 0 || !low.endsWith(".txt")) continue;
          if (low.indexOf("scripts/local/") === 0) continue;
          var rec = win.AzGameFs.readFile(rel);
          if (rec) {
            var txt = typeof rec.text === "string" ? rec.text : decodeBytesCp1251(rec.bytes);
            byRel[low] = { path: rel, text: txt, source: "memfs" };
          }
        }
      }

      // Project resmod/ overrides
      if (win.AzIdeFs && typeof win.AzIdeFs.listFiles === "function" &&
          win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
        var pf = win.AzIdeFs.listFiles();
        for (var j = 0; j < pf.length; j++) {
          var f = pf[j];
          if (!f || f.kind !== "text") continue;
          var fp = normRel(f.path);
          var fpLow = fp.toLowerCase();
          var m = /(?:^|\/)(scripts\/[^/]+\.txt)$/i.exec(fpLow);
          if (!m) continue;
          var rec2 = win.AzIdeFs.getFile(f.path);
          if (rec2 && typeof rec2.content === "string") {
            byRel[m[1]] = { path: fp, text: rec2.content, source: "resmod" };
          }
        }
      }

      var list = [];
      var keys = Object.keys(byRel).sort();
      for (var k = 0; k < keys.length; k++) list.push(byRel[keys[k]]);
      menuFilesCache = list;
      return list;
    }

    function invalidateCaches() {
      menuCfg = null;
      keyBinds = null;
      resIndex = null;
      menuFilesCache = null;
      texCache = Object.create(null);
      modelCache = Object.create(null);
      fontCache = Object.create(null);
      animCache = Object.create(null);
    }

    return {
      readText: readText,
      readBytes: readBytes,
      resolveAssetMeta: resolveAssetMeta,
      getFsSignature: getFsSignature,
      getTexture: getTexture,
      getTextureCanvas: getTextureCanvas,
      getMenuCfg: getMenuCfg,
      getKeyBinds: getKeyBinds,
      getGameResourceIndex: getGameResourceIndex,
      getFont: getFont,
      getModel: getModel,
      getAnimClips: getAnimClips,
      listMenuScriptFiles: listMenuScriptFiles,
      invalidateCaches: invalidateCaches
    };
  }

  /* ---------- Bitmap Font Helper on Canvas2D ---------- */
  function measureFontLine(bundle, text, sx, sy) {
    if (!bundle || !bundle.font || !FC() || !text) {
      return { glyphs: [], minX: 0, maxX: 0, minY: 0, maxY: 0, visualWidth: 0, visualHeight: 0, width: 0, height: 0, advanceWidth: 0 };
    }
    return FC().layoutText(bundle.font, text, {
      scaleX: sx,
      scaleY: sy,
      charset: "cp1251",
      parseDollarSpacers: true
    });
  }

  function drawFontLayout(ctx, bundle, lay, originX, originY, rgba, assetStore) {
    if (!bundle || !lay || !lay.glyphs || !lay.glyphs.length) return;
    var r = rgba ? clamp(rgba[0], 0, 1) : 1;
    var g = rgba ? clamp(rgba[1], 0, 1) : 1;
    var b = rgba ? clamp(rgba[2], 0, 1) : 1;
    var a = rgba ? clamp(rgba[3], 0, 1) : 1;
    if (a <= 0.005) return;

    ctx.save();
    ctx.globalAlpha *= a;
    var gs = lay.glyphs;
    for (var i = 0; i < gs.length; i++) {
      var gl = gs[i];
      if (gl.isSpacer || gl.isSpace || gl.isMissing || gl.isPlaceholder) continue;
      var page = bundle.pages[gl.texId] || bundle.pages[0];
      if (!page || !page.ready) continue;
      var img = assetStore.getTextureCanvas(page, { r: r, g: g, b: b });
      if (!img) continue;
      var sx = Math.max(0, gl.coord.x);
      var sy = Math.max(0, gl.coord.y);
      var ex = Math.min(page.width, gl.coord.x + gl.size.w);
      var ey = Math.min(page.height, gl.coord.y + gl.size.h);
      var sw = ex - sx;
      var sh = ey - sy;
      if (sw <= 0.05 || sh <= 0.05) continue;
      var dw = gl.right - gl.left;
      var dh = gl.bottom - gl.top;
      if (dw <= 0.05 || dh <= 0.05) continue;
      var rx0 = (sx - gl.coord.x) / gl.size.w;
      var ry0 = (sy - gl.coord.y) / gl.size.h;
      ctx.drawImage(
        img,
        sx, sy, sw, sh,
        originX + gl.left + dw * rx0,
        originY + gl.top + dh * ry0,
        dw * (sw / gl.size.w),
        dh * (sh / gl.size.h)
      );
    }
    ctx.restore();
  }

  /* ---------- Shared Offscreen WebGL 3D Model Renderer ---------- */
  var sharedGl = null;

  function getSharedGl() {
    if (sharedGl) return sharedGl;
    var canvas = document.createElement("canvas");
    canvas.width = GAME_W;
    canvas.height = GAME_H;
    var gl = null;
    try {
      gl = canvas.getContext("webgl", {
        alpha: true,
        premultipliedAlpha: true,
        depth: true,
        antialias: true,
        preserveDrawingBuffer: true
      });
    } catch (_) { gl = null; }
    if (!gl) {
      sharedGl = { available: false, canvas: canvas };
      return sharedGl;
    }

    function compile(type, src) {
      var sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    }

    function link(vsSrc, fsSrc) {
      var vs = compile(gl.VERTEX_SHADER, vsSrc);
      var fs = compile(gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return null;
      var prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        gl.deleteProgram(prog);
        return null;
      }
      return prog;
    }

    var meshProg = link(
      "attribute vec3 aPosA;\n" +
      "attribute vec3 aNrmA;\n" +
      "attribute vec2 aUvA;\n" +
      "attribute vec3 aPosB;\n" +
      "attribute vec3 aNrmB;\n" +
      "uniform mat4 uMvp;\n" +
      "uniform mat4 uModelView;\n" +
      "uniform float uLerp;\n" +
      "varying vec3 vNrm;\n" +
      "varying vec2 vUv;\n" +
      "void main() {\n" +
      "  vec3 p = mix(aPosA, aPosB, uLerp);\n" +
      "  vec3 n = mix(aNrmA, aNrmB, uLerp);\n" +
      "  gl_Position = uMvp * vec4(p, 1.0);\n" +
      "  vNrm = (uModelView * vec4(n, 0.0)).xyz;\n" +
      "  vUv = aUvA;\n" +
      "}\n",
      "precision mediump float;\n" +
      "varying vec3 vNrm;\n" +
      "varying vec2 vUv;\n" +
      "uniform sampler2D uTex;\n" +
      "uniform float uHasTex;\n" +
      "uniform vec4 uTint;\n" +
      "uniform float uBright;\n" +
      "void main() {\n" +
      "  vec3 nv = vNrm;\n" +
      "  float nl = length(nv);\n" +
      "  nv = nl > 1e-4 ? (nv / nl) : vec3(0.0, 0.0, 1.0);\n" +
      "  if (!gl_FrontFacing) nv = -nv;\n" +
      "  float ndl = max(dot(nv, normalize(vec3(0.35, 0.55, 0.75))), 0.0);\n" +
      "  float hemi = 0.5 + 0.5 * nv.y;\n" +
      "  float light = mix(0.68 + 0.32 * hemi, 0.52 + 0.56 * ndl + 0.16 * hemi, 0.72) * uBright;\n" +
      "  vec4 texCol = uHasTex > 0.5 ? texture2D(uTex, vUv) : vec4(0.78, 0.86, 0.96, 1.0);\n" +
      "  vec4 col = vec4(texCol.rgb * uTint.rgb * min(light, 1.35), texCol.a * uTint.a);\n" +
      "  gl_FragColor = vec4(col.rgb * col.a, col.a);\n" +
      "}\n"
    );

    var lineProg = link(
      "attribute vec3 aPos;\n" +
      "uniform mat4 uMvp;\n" +
      "void main() { gl_Position = uMvp * vec4(aPos, 1.0); }\n",
      "precision mediump float;\n" +
      "uniform vec4 uCol;\n" +
      "void main() { gl_FragColor = vec4(uCol.rgb * uCol.a, uCol.a); }\n"
    );

    if (!meshProg || !lineProg) {
      sharedGl = { available: false, canvas: canvas };
      return sharedGl;
    }

    var meshLoc = {
      aPosA: gl.getAttribLocation(meshProg, "aPosA"),
      aNrmA: gl.getAttribLocation(meshProg, "aNrmA"),
      aUvA:  gl.getAttribLocation(meshProg, "aUvA"),
      aPosB: gl.getAttribLocation(meshProg, "aPosB"),
      aNrmB: gl.getAttribLocation(meshProg, "aNrmB"),
      uMvp:  gl.getUniformLocation(meshProg, "uMvp"),
      uModelView: gl.getUniformLocation(meshProg, "uModelView"),
      uLerp: gl.getUniformLocation(meshProg, "uLerp"),
      uTex:  gl.getUniformLocation(meshProg, "uTex"),
      uHasTex: gl.getUniformLocation(meshProg, "uHasTex"),
      uTint: gl.getUniformLocation(meshProg, "uTint"),
      uBright: gl.getUniformLocation(meshProg, "uBright")
    };
    var lineLoc = {
      aPos: gl.getAttribLocation(lineProg, "aPos"),
      uMvp: gl.getUniformLocation(lineProg, "uMvp"),
      uCol: gl.getUniformLocation(lineProg, "uCol")
    };

    var glTexCache = new WeakMap();
    var glMeshCache = new WeakMap();
    var lineBuf = gl.createBuffer();

    function ensureGlTex(texEntry) {
      if (!texEntry || !texEntry.ready || !texEntry.canvas) return null;
      var existing = glTexCache.get(texEntry.canvas);
      if (existing) return existing;
      var w = texEntry.width || texEntry.canvas.width || 0;
      var h = texEntry.height || texEntry.canvas.height || 0;
      var isPot = w > 0 && h > 0 && (w & (w - 1)) === 0 && (h & (h - 1)) === 0;
      var wrap = isPot ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      var t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texEntry.canvas);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      glTexCache.set(texEntry.canvas, t);
      return t;
    }

    function ensureGlMesh(model) {
      var cached = glMeshCache.get(model);
      if (cached) return cached;
      var frames = [];
      for (var fi = 0; fi < model.frames.length; fi++) {
        var f = model.frames[fi];
        var vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, f.verts, gl.STATIC_DRAW);
        var ibo = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, f.indices, gl.STATIC_DRAW);
        frames.push({ vbo: vbo, ibo: ibo, indexCount: f.indices.length });
      }
      cached = { frames: frames };
      glMeshCache.set(model, cached);
      return cached;
    }

    function beginPass(w, h) {
      w = Math.max(16, Math.min(1280, Math.round(w)));
      h = Math.max(16, Math.min(960, Math.round(h)));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }

    function drawModel(model, projCol, worldRow, texEntry, tintRgba, frameLo, frameHi, frameLerp, bright) {
      if (!model || !model.frames || !model.frames.length) return;
      var gm = ensureGlMesh(model);
      var nf = gm.frames.length;
      var idxA = frameLo >= 0 ? (((frameLo % nf) + nf) % nf) : 0;
      var idxB = frameHi >= 0 ? (((frameHi % nf) + nf) % nf) : idxA;
      var fA = gm.frames[idxA];
      var fB = gm.frames[idxB];
      if (!fA || !fA.indexCount) return;

      var mvp = matColMul(projCol, worldRow);
      var tex = ensureGlTex(texEntry);

      gl.useProgram(meshProg);
      gl.uniformMatrix4fv(meshLoc.uMvp, false, mvp);
      gl.uniformMatrix4fv(meshLoc.uModelView, false, worldRow);
      gl.uniform1f(meshLoc.uLerp, clamp(frameLerp || 0, 0, 1));
      gl.uniform1f(meshLoc.uHasTex, tex ? 1.0 : 0.0);
      gl.uniform4f(
        meshLoc.uTint,
        tintRgba ? tintRgba[0] : 1,
        tintRgba ? tintRgba[1] : 1,
        tintRgba ? tintRgba[2] : 1,
        tintRgba ? tintRgba[3] : 1
      );
      gl.uniform1f(meshLoc.uBright, bright != null ? bright : 1.0);

      if (tex) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1i(meshLoc.uTex, 0);
      }

      gl.bindBuffer(gl.ARRAY_BUFFER, fA.vbo);
      gl.enableVertexAttribArray(meshLoc.aPosA);
      gl.vertexAttribPointer(meshLoc.aPosA, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(meshLoc.aNrmA);
      gl.vertexAttribPointer(meshLoc.aNrmA, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(meshLoc.aUvA);
      gl.vertexAttribPointer(meshLoc.aUvA, 2, gl.FLOAT, false, 32, 24);

      gl.bindBuffer(gl.ARRAY_BUFFER, fB.vbo);
      gl.enableVertexAttribArray(meshLoc.aPosB);
      gl.vertexAttribPointer(meshLoc.aPosB, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(meshLoc.aNrmB);
      gl.vertexAttribPointer(meshLoc.aNrmB, 3, gl.FLOAT, false, 32, 12);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, fA.ibo);
      gl.drawElements(gl.TRIANGLES, fA.indexCount, gl.UNSIGNED_SHORT, 0);
    }

    function drawBoxWireframe(projCol, worldRow, mn, mx, rgba) {
      var x0 = mn[0], y0 = mn[1], z0 = mn[2];
      var x1 = mx[0], y1 = mx[1], z1 = mx[2];
      var pts = new Float32Array([
        x0,y0,z0, x1,y0,z0,  x1,y0,z0, x1,y1,z0,  x1,y1,z0, x0,y1,z0,  x0,y1,z0, x0,y0,z0,
        x0,y0,z1, x1,y0,z1,  x1,y0,z1, x1,y1,z1,  x1,y1,z1, x0,y1,z1,  x0,y1,z1, x0,y0,z1,
        x0,y0,z0, x0,y0,z1,  x1,y0,z0, x1,y0,z1,  x1,y1,z0, x1,y1,z1,  x0,y1,z0, x0,y1,z1
      ]);
      var mvp = matColMul(projCol, worldRow);
      gl.useProgram(lineProg);
      gl.uniformMatrix4fv(lineLoc.uMvp, false, mvp);
      gl.uniform4f(lineLoc.uCol, rgba[0], rgba[1], rgba[2], rgba[3]);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
      gl.bufferData(gl.ARRAY_BUFFER, pts, gl.DYNAMIC_DRAW);
      gl.disableVertexAttribArray(meshLoc.aNrmA);
      gl.disableVertexAttribArray(meshLoc.aUvA);
      gl.disableVertexAttribArray(meshLoc.aPosB);
      gl.disableVertexAttribArray(meshLoc.aNrmB);
      gl.enableVertexAttribArray(lineLoc.aPos);
      gl.vertexAttribPointer(lineLoc.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.LINES, 0, 24);
    }

    sharedGl = {
      available: true,
      canvas: canvas,
      beginPass: beginPass,
      drawModel: drawModel,
      drawBoxWireframe: drawBoxWireframe
    };
    return sharedGl;
  }

  /* ---------- Grid & Canvas Helpers ---------- */
  function drawGameAreaBackground(ctx, x, y, w, h) {
    ctx.fillStyle = "#0f141e";
    ctx.fillRect(x, y, w, h);
  }

  function drawGameAreaGrid(ctx, areaX, areaY, scale, step) {
    var w = GAME_W * scale;
    var h = GAME_H * scale;
    var maxX = areaX + w;
    var maxY = areaY + h;

    if (step > 0) {
      var drawMinor = step < 100 && step * scale >= 9;
      ctx.save();
      ctx.font = "10px 'JetBrains Mono', monospace";
      ctx.textBaseline = "top";

      for (var gx = 0; gx <= GAME_W; gx += (drawMinor ? step : 100)) {
        var majorX = (gx % 100) === 0;
        if (!drawMinor && !majorX) continue;
        var sx = Math.round(areaX + gx * scale) + 0.5;
        ctx.strokeStyle = majorX ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.045)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(sx, areaY);
        ctx.lineTo(sx, maxY);
        ctx.stroke();
        if (majorX && gx > 0 && gx < GAME_W) {
          ctx.fillStyle = "rgba(200,210,230,0.58)";
          ctx.fillText(String(gx), sx + 3, areaY + 3);
        }
      }
      for (var gy = 0; gy <= GAME_H; gy += (drawMinor ? step : 100)) {
        var majorY = (gy % 100) === 0;
        if (!drawMinor && !majorY) continue;
        var sy = Math.round(maxY - gy * scale) + 0.5;
        ctx.strokeStyle = majorY ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.045)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(areaX, sy);
        ctx.lineTo(maxX, sy);
        ctx.stroke();
        if (majorY && gy > 0 && gy < GAME_H) {
          ctx.fillStyle = "rgba(200,210,230,0.58)";
          ctx.fillText(String(gy), areaX + 4, sy + 2);
        }
      }
      ctx.restore();
    }

    ctx.save();
    ctx.strokeStyle = "rgba(100,126,166,0.75)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(areaX + 0.5, areaY + 0.5, w - 1, h - 1);
    ctx.restore();
  }

  function drawTileRow(ctx, img, x, y, w, h, tileW) {
    if (!img || w <= 0 || h <= 0 || tileW <= 0) return;
    var count = Math.ceil(w / tileW);
    var y0 = Math.round(y);
    var yh = Math.max(1, Math.round(y + h) - y0);
    for (var i = 0; i < count; i++) {
      var x0 = Math.round(x + i * tileW);
      var x1 = (i === count - 1) ? Math.round(x + w) : Math.round(x + (i + 1) * tileW);
      if (x1 > x0) ctx.drawImage(img, x0, y0, x1 - x0, yh);
    }
  }

  function drawImageFlipped(ctx, img, x, y, w, h, flipH, flipV) {
    if (!img || w <= 0 || h <= 0) return;
    if (!flipH && !flipV) {
      ctx.drawImage(img, x, y, w, h);
      return;
    }
    ctx.save();
    ctx.translate(flipH ? (x + w) : x, flipV ? (y + h) : y);
    ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    ctx.drawImage(img, 0, 0, w, h);
    ctx.restore();
  }

  function drawImageRotated(ctx, img, cx, cy, halfW, halfH, angRad, alpha) {
    if (!img || halfW <= 0.5 || halfH <= 0.5) return;
    ctx.save();
    ctx.globalAlpha *= clamp(alpha != null ? alpha : 1, 0, 1);
    ctx.translate(cx, cy);
    ctx.rotate(angRad);
    ctx.drawImage(img, -halfW, -halfH, halfW * 2, halfH * 2);
    ctx.restore();
  }

  function drawDesignPlaceholder(ctx, x, y, w, h, label, color) {
    var cw = Math.max(8, w);
    var ch = Math.max(8, h);
    ctx.save();
    ctx.fillStyle = "rgba(15, 23, 42, 0.58)";
    ctx.fillRect(x, y, cw, ch);
    ctx.strokeStyle = color || "rgba(56, 189, 248, 0.72)";
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(x + 0.5, y + 0.5, Math.max(2, cw - 1), Math.max(2, ch - 1));
    ctx.setLineDash([]);
    if (label && cw >= 24 && ch >= 14) {
      ctx.fillStyle = color || "#7dd3fc";
      ctx.font = "600 10px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label.slice(0, 18), x + cw * 0.5, y + ch * 0.5);
    }
    ctx.restore();
  }

  function getHandlePoints(hb) {
    var x0 = hb.x, y0 = hb.y, x1 = hb.x + hb.w, y1 = hb.y + hb.h;
    var mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5;
    return [
      { dir: "TL", cursor: "nwse-resize", x: x0, y: y0 },
      { dir: "T",  cursor: "ns-resize",   x: mx, y: y0 },
      { dir: "TR", cursor: "nesw-resize", x: x1, y: y0 },
      { dir: "R",  cursor: "ew-resize",   x: x1, y: my },
      { dir: "BR", cursor: "nwse-resize", x: x1, y: y1 },
      { dir: "B",  cursor: "ns-resize",   x: mx, y: y1 },
      { dir: "BL", cursor: "nesw-resize", x: x0, y: y1 },
      { dir: "L",  cursor: "ew-resize",   x: x0, y: my }
    ];
  }

  /* ---------- Interactive 640x480 Menu Preview Session ---------- */
  function createMenuPreviewSession(assetStore) {
    var doc = null;
    var scriptPath = "";
    var pageHostSession = null;
    var pageHostPath = "";
    var isPageHost = false;

    var state = {
      selKind: "",      // "" | "button" | "list" | "slider"
      selIndex: -1,
      selShowBg: false,
      selGrow: 0,
      selGrowElapsed: 0,
      selRect: { x: 0, y: 0, w: 0, h: 0 },
      helpText: "",
      helpIsWarning: false,
      helpPulseTime: 0,
      buttonFade: [],
      listHover: [],
      listIndex: [],
      listLeftFade: [],
      listRightFade: [],
      sliderHover: [],
      sliderValue: [],
      sliderKnobFade: [],
      activeSlider: -1,
      castleFade: [],
      castlePartTime: [],
      castlePartAlpha: [],
      modelAngles: [],
      modelAxisPhase: [],
      lockedCastle: -1,
      hidden: Object.create(null)
    };

    var lastLayout = {
      areaX: 0, areaY: 0, scale: 1,
      hitBoxes: [] // { type, index, x, y, w, h, label, item }
    };

    function resetInteraction() {
      state.selKind = "";
      state.selIndex = -1;
      state.selShowBg = false;
      state.selGrow = 0;
      state.selGrowElapsed = 0;
      state.helpText = doc ? doc.header.helpEmpty : "";
      state.helpIsWarning = false;
      state.helpPulseTime = 0;
      state.activeSlider = -1;
      state.lockedCastle = -1;
      syncArrays(true);
    }

    function syncArrays(resetVals) {
      if (!doc) return;
      var nb = doc.buttons.length;
      var nl = doc.lists.length;
      var ns = doc.sliders.length;
      var nc = doc.castleButtons.length;
      var nm = doc.models.length;
      if (resetVals || state.buttonFade.length !== nb) state.buttonFade = new Array(nb).fill(0);
      if (resetVals || state.listHover.length !== nl) {
        state.listHover = [];
        for (var i = 0; i < nl; i++) state.listHover.push({ value: 1, from: 1, to: 1, elapsed: 1, prev: false });
        state.listIndex = new Array(nl).fill(0);
        state.listLeftFade = new Array(nl).fill(0);
        state.listRightFade = new Array(nl).fill(0);
      }
      if (resetVals || state.sliderHover.length !== ns) {
        state.sliderHover = [];
        state.sliderValue = [];
        for (var j = 0; j < ns; j++) {
          state.sliderHover.push({ value: 1, from: 1, to: 1, elapsed: 1, prev: false });
          state.sliderValue.push(0.5 * (doc.sliders[j].rangeMin + doc.sliders[j].rangeMax));
        }
        state.sliderKnobFade = new Array(ns).fill(0);
      }
      if (resetVals || state.castleFade.length !== nc) {
        state.castleFade = new Array(nc).fill(0);
        state.castlePartTime = new Array(nc).fill(0);
        state.castlePartAlpha = new Array(nc).fill(0);
      }
      if (resetVals) {
        state.modelAngles = [];
        state.modelAxisPhase = [];
        for (var mi0 = 0; mi0 < nm; mi0++) {
          state.modelAngles.push([0, 0, 0]);
          state.modelAxisPhase.push(0);
        }
      } else {
        while (state.modelAngles.length < nm) state.modelAngles.push([0, 0, 0]);
        if (state.modelAngles.length > nm) state.modelAngles.length = nm;
        while (state.modelAxisPhase.length < nm) state.modelAxisPhase.push(0);
        if (state.modelAxisPhase.length > nm) state.modelAxisPhase.length = nm;
      }
    }

    function load(text, relPath, opts) {
      opts = opts || {};
      var prevMenuId = doc && doc.header ? doc.header.menuId : "";
      scriptPath = normRel(relPath || "");
      isPageHost = !!opts.isPageHost;
      doc = P() ? P().parseMenuScript(text || "") : null;

      if (doc) {
        // Fill dynamic hotkey labels from default.cfg / Azangara.cfg
        var binds = assetStore.getKeyBinds();
        for (var bi = 0; bi < doc.buttons.length; bi++) {
          var b = doc.buttons[bi];
          if (b.isHotkeyButton) {
            var lbl = P().resolveHotkeyLabel(b.id, binds);
            if (lbl) b.text = lbl;
            else if (!b.text) b.text = b.id.replace(/^ID_/, "");
          }
        }
        // Fill ID_MODE_LIST resolutions if empty
        for (var li = 0; li < doc.lists.length; li++) {
          if (doc.lists[li].id === "ID_MODE_LIST" && doc.lists[li].items.length === 0) {
            doc.lists[li].items = DEFAULT_MODES.slice();
          }
        }
      }

      var menuChanged = !doc || doc.header.menuId !== prevMenuId;
      if (menuChanged) resetInteraction();
      else syncArrays(false);

      // Resolve page host for help_page*.txt (unless already a page host or disabled)
      pageHostSession = null;
      pageHostPath = "";
      if (!isPageHost && !opts.skipPageHost && scriptPath) {
        var allMenus = assetStore.listMenuScriptFiles(false);
        var host = P().findPageHostInFiles(scriptPath, allMenus);
        if (host) {
          pageHostPath = host.path;
          pageHostSession = createMenuPreviewSession(assetStore);
          pageHostSession.load(host.text, host.path, { isPageHost: true, skipPageHost: true });
        }
      }
      return doc;
    }

    function isHidden(type, index) {
      return !!state.hidden[type + ":" + index];
    }

    function setHidden(type, index, hidden) {
      var k = type + ":" + index;
      if (hidden) state.hidden[k] = true;
      else delete state.hidden[k];
    }

    function controlFade(autoFade, forcedState) {
      if (forcedState === "active") return 1;
      if (forcedState === "passive" || forcedState === "disabled") return 0;
      return autoFade;
    }

    function itemAnimStyle(anim, fade, renderScale, forcedState) {
      var a = anim || P().defaultMenuCfg().ctrlAnim.anim;
      var sx, sy, c;
      if (forcedState === "disabled") {
        sx = renderScale * a.scaleDisabled[0];
        sy = renderScale * a.scaleDisabled[1];
        c = a.colorDisabled;
      } else {
        sx = renderScale * lerp(a.scalePassive[0], a.scaleActive[0], fade);
        sy = renderScale * lerp(a.scalePassive[1], a.scaleActive[1], fade);
        c = [
          lerp(a.colorPassive[0], a.colorActive[0], fade),
          lerp(a.colorPassive[1], a.colorActive[1], fade),
          lerp(a.colorPassive[2], a.colorActive[2], fade),
          lerp(a.colorPassive[3], a.colorActive[3], fade)
        ];
      }
      return { sx: sx, sy: sy, rgba: c };
    }

    function computeButtonRect(b, areaX, areaY, scale) {
      var w = b.width * scale;
      var h = b.height * scale;
      var nx = areaX + b.x * scale;
      var ny = areaY + (GAME_H - b.y) * scale;
      var x = nx - w * 0.5;
      if (b.hAlign === "left") x = nx;
      else if (b.hAlign === "right") x = nx - w;
      var y = ny - h * 0.5;
      if (b.vAlign === "top") y = ny;
      else if (b.vAlign === "bottom") y = ny - h;
      return { x: x, y: y, w: w, h: h, nx: nx, ny: ny };
    }

    function computeListGeom(l, cfg, areaX, areaY, scale) {
      var arrowW = Math.max(1, cfg.list.arrSizeX * scale);
      var arrowH = Math.max(1, cfg.list.arrSizeY * scale);
      var totalW = l.width * scale;
      var totalH = l.height * scale;
      var totalX = areaX + l.x * scale;
      var totalY = areaY + (GAME_H - l.y) * scale - 17 * scale;
      var arrowYT = totalY + (totalH - arrowH) * 0.5;
      var capLen = l.captionRectLength > 0 ? l.captionRectLength * scale : 0;
      return { arrowW: arrowW, arrowH: arrowH, totalW: totalW, totalH: totalH, totalX: totalX, totalY: totalY, arrowYT: arrowYT, capLen: capLen };
    }

    function computeSliderGeom(s, areaX, areaY, scale) {
      var hAlign = s.hAlign;
      var vAlign = s.vAlign;
      if (hAlign === "center" && vAlign === "center") { hAlign = "left"; vAlign = "bottom"; }
      var totalW = s.width * scale;
      var totalH = s.height * scale;
      var totalX = areaX + s.x * scale;
      if (hAlign === "center") totalX -= totalW * 0.5;
      else if (hAlign === "right") totalX -= totalW;
      var totalY = areaY + (GAME_H - s.y) * scale - totalH;
      if (vAlign === "center") totalY += totalH * 0.5;
      else if (vAlign === "top") totalY += totalH;
      var barX0 = totalX + s.marginLeft * scale;
      var barX1 = Math.max(barX0, totalX + totalW - s.marginRight * scale);
      var barY = totalY + totalH * 0.6;
      var capLen = s.captionRectLength > 0 ? s.captionRectLength * scale : 0;
      return { totalW: totalW, totalH: totalH, totalX: totalX, totalY: totalY, barX0: barX0, barX1: barX1, barY: barY, capLen: capLen };
    }

    function computeCastleRect(cb, areaX, areaY, scale) {
      var w = cb.rectSize[0] * scale;
      var h = cb.rectSize[1] * scale;
      var nx = areaX + cb.pos[0] * scale;
      var ny = areaY + (GAME_H - cb.pos[1]) * scale;
      var x = nx - w * 0.5;
      if (cb.hAlign === "left") x = nx;
      else if (cb.hAlign === "right") x = nx - w;
      var y = ny - h * 0.5;
      if (cb.vAlign === "top") y = ny;
      else if (cb.vAlign === "bottom") y = ny - h;
      return { x: x, y: y, w: w, h: h };
    }

    function castleEnabled(cb) {
      if (!doc || !doc.header || !doc.header.enabledCastles) return false;
      return doc.header.enabledCastles.indexOf(cb.id) !== -1;
    }

    function updateHoverTween(tw, focused, dt) {
      if (focused !== tw.prev) {
        tw.from = tw.value;
        tw.to = focused ? ANIM_HOVER_SCALE_MAX : 1.0;
        tw.elapsed = 0;
        tw.prev = focused;
      }
      tw.elapsed += dt;
      tw.value = lerp(tw.from, tw.to, easeOutCubic(tw.elapsed / ANIM_HOVER_SCALE_DUR));
    }

    function updateInteraction(dt, input, areaX, areaY, scale, cfg, forcedState, designMode, selected) {
      if (!doc) return null;
      syncArrays(false);
      var lockToSelection = !!(designMode && selected && selected.type !== "header");
      var mx = (!lockToSelection && input && input.hover) ? input.x : -1e7;
      var my = (!lockToSelection && input && input.hover) ? input.y : -1e7;
      var clicked = !designMode && !!(input && input.clicked);
      var mouseDown = !designMode && !!(input && input.mouseDown);
      var clickedTarget = null;

      function inRect(x, y, w, h) {
        return mx >= x && mx <= x + w && my >= y && my <= y + h;
      }

      function isSelObj(t, idx) {
        return !!(selected && selected.type === t && selected.index === idx);
      }

      function clearSelBg() {
        state.selKind = "";
        state.selIndex = -1;
        state.selShowBg = false;
        state.selGrow = 0;
        state.selGrowElapsed = 0;
      }

      function computeLiveFocusInfo(kName, kIdx) {
        if (!kName || kIdx < 0) return null;
        if (kName === "button") {
          var bb = doc.buttons[kIdx];
          if (!bb || bb.isImageButton || isHidden("button", kIdx)) return null;
          var br = computeButtonRect(bb, areaX, areaY, scale);
          if (br.w <= 0 || br.h <= 0) return null;
          var capLen = (bb.isHotkeyButton && bb.captionRectLength > 0) ? bb.captionRectLength * scale : 0;
          return {
            rect: { x: br.x - capLen, y: br.y, w: br.w + capLen, h: br.h },
            showBg: !!(bb.isTextButton || bb.isHotkeyButton)
          };
        }
        if (kName === "list") {
          var ll = doc.lists[kIdx];
          if (!ll || isHidden("list", kIdx) || ll.width <= 0 || ll.height <= 0) return null;
          var lg = computeListGeom(ll, cfg, areaX, areaY, scale);
          return {
            rect: { x: lg.totalX - lg.capLen, y: lg.totalY, w: lg.totalW + lg.capLen, h: lg.totalH },
            showBg: true
          };
        }
        if (kName === "slider") {
          var ss = doc.sliders[kIdx];
          if (!ss || isHidden("slider", kIdx) || ss.width <= 0 || ss.height <= 0) return null;
          var sg = computeSliderGeom(ss, areaX, areaY, scale);
          return {
            rect: { x: sg.totalX - sg.capLen, y: sg.totalY, w: sg.totalW + sg.capLen, h: sg.totalH },
            showBg: true
          };
        }
        return null;
      }

      state.helpText = doc.header.helpEmpty || "";
      state.helpIsWarning = false;
      function pickHelp(help, warn, disabled) {
        if (disabled && warn) { state.helpText = warn; state.helpIsWarning = true; return; }
        if (!disabled && help) state.helpText = help;
      }

      var kind = "", kindIdx = -1, kindRect = null, kindShowBg = false;
      var hoveredImgBtnIdx = -1;

      // Buttons
      for (var i = 0; i < doc.buttons.length; i++) {
        var b = doc.buttons[i];
        var r = computeButtonRect(b, areaX, areaY, scale);
        var hovered = !lockToSelection && !isHidden("button", i) && r.w > 0 && r.h > 0 && inRect(r.x, r.y, r.w, r.h);
        var focused = lockToSelection
          ? (!isHidden("button", i) && isSelObj("button", i))
          : (designMode ? hovered : (hovered || (state.selKind === "button" && state.selIndex === i)));
        state.buttonFade[i] = moveToward(state.buttonFade[i], controlFade(focused ? 1 : 0, forcedState), dt * 6);
        if (hovered) {
          if (!b.isImageButton) {
            var capLen = (b.isHotkeyButton && b.captionRectLength > 0) ? b.captionRectLength * scale : 0;
            kind = "button";
            kindIdx = i;
            kindRect = { x: r.x - capLen, y: r.y, w: r.w + capLen, h: r.h };
            kindShowBg = b.isTextButton || b.isHotkeyButton;
          } else {
            hoveredImgBtnIdx = i;
          }
        }
        if (hovered && clicked) {
          clickedTarget = { type: "button", index: i, item: b };
        }
      }

      // Lists
      for (var li = 0; li < doc.lists.length; li++) {
        var l = doc.lists[li];
        if (!l.items.length || isHidden("list", li)) continue;
        var g = computeListGeom(l, cfg, areaX, areaY, scale);
        var lHov = !lockToSelection && inRect(g.totalX, g.arrowYT, g.arrowW, g.arrowH);
        var rHov = !lockToSelection && inRect(g.totalX + g.totalW - g.arrowW, g.arrowYT, g.arrowW, g.arrowH);
        var rowHov = !lockToSelection && inRect(g.totalX - g.capLen, g.totalY, g.totalW + g.capLen, g.totalH);
        var listFocused = lockToSelection
          ? isSelObj("list", li)
          : (designMode ? rowHov : (rowHov || (state.selKind === "list" && state.selIndex === li)));
        updateHoverTween(state.listHover[li], controlFade(listFocused ? 1 : 0, forcedState) > 0.5, dt);
        state.listLeftFade[li] = moveToward(state.listLeftFade[li], lHov ? 1 : 0, dt * 4);
        state.listRightFade[li] = moveToward(state.listRightFade[li], rHov ? 1 : 0, dt * 4);
        var n = l.items.length;
        if (clicked && lHov) state.listIndex[li] = (state.listIndex[li] - 1 + n) % n;
        if (clicked && rHov) state.listIndex[li] = (state.listIndex[li] + 1) % n;
        if (rowHov) {
          kind = "list";
          kindIdx = li;
          kindRect = { x: g.totalX - g.capLen, y: g.totalY, w: g.totalW + g.capLen, h: g.totalH };
          kindShowBg = true;
        }
      }

      // Sliders
      for (var si = 0; si < doc.sliders.length; si++) {
        var s = doc.sliders[si];
        if (s.width <= 0 || s.height <= 0 || isHidden("slider", si)) continue;
        var sg = computeSliderGeom(s, areaX, areaY, scale);
        var sHov = !lockToSelection && inRect(sg.totalX - sg.capLen, sg.totalY, sg.totalW + sg.capLen, sg.totalH);
        var sliderFocused = lockToSelection
          ? isSelObj("slider", si)
          : (designMode ? sHov : (sHov || (state.selKind === "slider" && state.selIndex === si)));
        updateHoverTween(state.sliderHover[si], controlFade(sliderFocused ? 1 : 0, forcedState) > 0.5, dt);
        if (sHov && clicked) state.activeSlider = si;
        if (state.activeSlider === si) {
          if (mouseDown) {
            var t = sg.barX1 > sg.barX0 ? clamp((mx - sg.barX0) / (sg.barX1 - sg.barX0), 0, 1) : 0;
            state.sliderValue[si] = s.rangeMin + t * (s.rangeMax - s.rangeMin);
          } else {
            state.activeSlider = -1;
          }
        }
        state.sliderKnobFade[si] = moveToward(state.sliderKnobFade[si], (lockToSelection ? sliderFocused : (sHov || state.activeSlider === si)) ? 1 : 0, dt * 8);
        if (sHov) {
          kind = "slider";
          kindIdx = si;
          kindRect = { x: sg.totalX - sg.capLen, y: sg.totalY, w: sg.totalW + sg.capLen, h: sg.totalH };
          kindShowBg = true;
        }
      }

      if (lockToSelection) {
        // While an element is selected in Constructor, lock focus strictly to it and sync bounds live
        var selInfo = computeLiveFocusInfo(selected.type, selected.index);
        if (selInfo) {
          if (selected.type !== state.selKind || selected.index !== state.selIndex) {
            state.selKind = selected.type;
            state.selIndex = selected.index;
            state.selShowBg = selInfo.showBg;
            state.selGrowElapsed = 0;
            state.selGrow = 0;
          } else {
            state.selShowBg = selInfo.showBg;
          }
          state.selRect = selInfo.rect;
        } else {
          clearSelBg();
        }
      } else if (kind) {
        if (kind !== state.selKind || kindIdx !== state.selIndex) {
          state.selKind = kind;
          state.selIndex = kindIdx;
          state.selShowBg = kindShowBg;
          state.selGrowElapsed = 0;
          state.selGrow = 0;
        } else {
          state.selShowBg = kindShowBg;
        }
        state.selRect = kindRect;
      } else if (designMode) {
        clearSelBg();
      } else if (state.selKind) {
        // Re-validate and re-sync active focus rect every frame so resize/delete never leaves stale backdrop
        var liveInfo = computeLiveFocusInfo(state.selKind, state.selIndex);
        if (liveInfo) {
          state.selRect = liveInfo.rect;
          state.selShowBg = liveInfo.showBg;
        } else {
          clearSelBg();
        }
      }

      if (state.selShowBg) {
        state.selGrowElapsed += dt;
        state.selGrow = easeOutCubic(state.selGrowElapsed / ANIM_SEL_GROW_DUR);
      }

      if (state.selKind === "button" && doc.buttons[state.selIndex]) {
        var sb = doc.buttons[state.selIndex];
        pickHelp(sb.helpText, sb.warningText, forcedState === "disabled");
      } else if (state.selKind === "list" && doc.lists[state.selIndex]) {
        var sl = doc.lists[state.selIndex];
        pickHelp(sl.helpText, sl.warningText, forcedState === "disabled");
      } else if (state.selKind === "slider" && doc.sliders[state.selIndex]) {
        var ss = doc.sliders[state.selIndex];
        pickHelp(ss.helpText, ss.warningText, forcedState === "disabled");
      } else if (lockToSelection && selected && selected.type === "button" && doc.buttons[selected.index]) {
        var sb2 = doc.buttons[selected.index];
        pickHelp(sb2.helpText, sb2.warningText, forcedState === "disabled");
      } else if (!lockToSelection && hoveredImgBtnIdx >= 0 && doc.buttons[hoveredImgBtnIdx]) {
        var sb3 = doc.buttons[hoveredImgBtnIdx];
        pickHelp(sb3.helpText, sb3.warningText, forcedState === "disabled");
      }

      // Castles
      var actSpeed = cfg.ctrlCastleAnim.loaded ? cfg.ctrlCastleAnim.activateSpeed : 3;
      var partSpeed = cfg.ctrlCastleAnim.loaded ? cfg.ctrlCastleAnim.partSpeed : 3;
      for (var ci = 0; ci < doc.castleButtons.length; ci++) {
        var cb = doc.castleButtons[ci];
        var cr = computeCastleRect(cb, areaX, areaY, scale);
        var cHov = !lockToSelection && !isHidden("castle", ci) && inRect(cr.x, cr.y, cr.w, cr.h);
        var cSel = !isHidden("castle", ci) && isSelObj("castle", ci);
        var en = forcedState === "disabled" ? false : castleEnabled(cb);
        if (clicked && cHov) {
          if (en) state.lockedCastle = ci;
          clickedTarget = { type: "castle", index: ci, item: cb };
        }
        var active = lockToSelection ? cSel : (cHov || (en && state.lockedCastle === ci));
        var k = 1 - Math.exp(-actSpeed * 3 * dt);
        state.castleFade[ci] = clamp(state.castleFade[ci] + (controlFade(active ? 1 : 0, forcedState) - state.castleFade[ci]) * k, 0, 1);
        state.castlePartTime[ci] += dt * partSpeed * (0.2 + 0.8 * state.castlePartAlpha[ci]);
        var showParts = lockToSelection
          ? (en && (cSel || forcedState === "active"))
          : (en && (state.lockedCastle === ci || forcedState === "active"));
        state.castlePartAlpha[ci] = moveToward(state.castlePartAlpha[ci], showParts ? 1 : 0, dt * (showParts ? (1 / 0.45) : (1 / 0.25)));
        if (lockToSelection ? cSel : cHov) pickHelp(cb.help, cb.warning, !en);
      }

      state.helpPulseTime += dt;
      return clickedTarget;
    }

    function measureStaticMetrics(st, posX, posY, fontScaleX, fontScaleY, areaX, areaY, scale) {
      if (!st) return null;
      var sFont = assetStore.getFont(st.fontId || "default");
      var aX = areaX + posX * scale;
      var baseY = areaY + (GAME_H - posY) * scale;
      if (!sFont || !st.text) {
        var fw = 64 * scale, fh = 18 * scale;
        var fx = aX;
        if (st.align === "center") fx = aX - fw * 0.5;
        else if (st.align === "right") fx = aX - fw;
        return { font: sFont, lines: [], minX: fx, minY: baseY - fh, maxX: fx + fw, maxY: baseY, placeholder: true };
      }
      var rSX = scale * fontScaleX;
      var rSY = scale * fontScaleY;
      var lineStep = (-st.lineHeight > 0 ? -st.lineHeight : 16) * scale;
      var rawLines = st.text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
      var bMinX = Infinity, bMinY = Infinity, bMaxX = -Infinity, bMaxY = -Infinity;
      var laid = [];
      for (var lni = 0; lni < rawLines.length; lni++) {
        var lineStr = rawLines[lni];
        if (!lineStr) continue;
        var lay = measureFontLine(sFont, lineStr, rSX, rSY);
        var lx = aX;
        if (st.align === "center") lx = aX - lay.advanceWidth * 0.5;
        else if (st.align === "right") lx = aX - lay.advanceWidth;
        var ly = baseY + lni * lineStep;
        laid.push({ lay: lay, lx: lx, ly: ly });
        var vw = lay.visualWidth != null ? lay.visualWidth : (lay.maxX - lay.minX);
        var vh = lay.visualHeight != null ? lay.visualHeight : (lay.maxY - lay.minY);
        if (vw > 0 || vh > 0) {
          bMinX = Math.min(bMinX, lx + lay.minX);
          bMinY = Math.min(bMinY, ly + lay.minY);
          bMaxX = Math.max(bMaxX, lx + lay.maxX);
          bMaxY = Math.max(bMaxY, ly + lay.maxY);
        }
      }
      if (!(bMinX < bMaxX && bMinY < bMaxY)) {
        var pw = 64 * scale, ph = 18 * scale;
        var px = aX;
        if (st.align === "center") px = aX - pw * 0.5;
        else if (st.align === "right") px = aX - pw;
        return { font: sFont, lines: laid, minX: px, minY: baseY - ph, maxX: px + pw, maxY: baseY, placeholder: true };
      }
      return { font: sFont, lines: laid, minX: bMinX, minY: bMinY, maxX: bMaxX, maxY: bMaxY, placeholder: false };
    }

    function render(ctx, viewW, viewH, tSec, dt, opts) {
      opts = opts || {};
      if (!doc) return null;
      var cfg = assetStore.getMenuCfg() || P().defaultMenuCfg();
      var forcedState = opts.forcedState || "auto";
      var showUnreg = !!opts.showUnregOnly;
      var designMode = !!opts.designMode;
      var zoom = opts.zoom != null ? opts.zoom : 1;
      var panX = opts.panX || 0;
      var panY = opts.panY || 0;
      var gridStep = opts.gridStep || 0;
      var showBounds = !!opts.showBounds;
      var selected = opts.selected || null;
      var selection = Array.isArray(opts.selection) ? opts.selection : (selected ? [selected] : []);
      var lockToSelection = !!(designMode && selected && selected.type !== "header");
      var transparentBg = !!opts.transparentBg;

      var fitScale = Math.min(viewW / GAME_W, viewH / GAME_H);
      var scale = fitScale * zoom;
      var areaW = GAME_W * scale;
      var areaH = GAME_H * scale;
      var areaX = Math.floor((viewW - areaW) * 0.5 + panX);
      var areaY = Math.floor((viewH - areaH) * 0.5 + panY);

      function toSX(gx) { return areaX + gx * scale; }
      function toSY(gy) { return areaY + (GAME_H - gy) * scale; }

      var clickedTarget = null;
      if (!opts.offscreen) {
        clickedTarget = updateInteraction(dt, opts.input, areaX, areaY, scale, cfg, forcedState, designMode, selected);
      } else {
        syncArrays(false);
      }

      var hitBoxes = [];
      function pushHit(type, index, x, y, w, h, label, item) {
        hitBoxes.push({ type: type, index: index, x: x, y: y, w: w, h: h, label: label, item: item });
      }

      // Page host (for help_page*.txt) renders underneath
      var hosted = false;
      if (pageHostSession && !opts.skipPageHost) {
        pageHostSession.render(ctx, viewW, viewH, tSec, dt, {
          zoom: zoom,
          panX: panX,
          panY: panY,
          gridStep: 0,
          showBounds: false,
          showUnregOnly: showUnreg,
          forcedState: "passive",
          offscreen: true,
          transparentBg: transparentBg,
          skipPageHost: true
        });
        hosted = true;
      }

      if (!transparentBg && !hosted) {
        drawGameAreaBackground(ctx, areaX, areaY, areaW, areaH);
      }

      ctx.save();
      ctx.beginPath();
      ctx.rect(areaX, areaY, areaW, areaH);
      ctx.clip();

      // Layer 1: $images (edge-snapped integer bounds prevent 1px seams between adjacent slices)
      for (var ii = 0; ii < doc.images.length; ii++) {
        if (isHidden("image", ii)) continue;
        var imgItem = doc.images[ii];
        if (imgItem.unregOnly && !showUnreg) continue;
        var hr = Math.max(1, imgItem.horzRept);
        var vr = Math.max(1, imgItem.vertRept);
        var sx0 = toSX(imgItem.x);
        var sy0 = toSY(imgItem.y);
        var ix0 = Math.round(sx0);
        var iy0 = Math.round(sy0);
        var ix1 = Math.round(sx0 + imgItem.width * hr * scale);
        var iy1 = Math.round(sy0 + imgItem.height * vr * scale);
        var iw = ix1 - ix0;
        var ih = iy1 - iy0;
        var tex = imgItem.texturePath ? assetStore.getTexture(imgItem.texturePath) : null;
        if (tex && tex.ready && tex.canvas && iw > 0 && ih > 0) {
          if (imgItem.horzFlip || imgItem.vertFlip) {
            drawImageFlipped(ctx, tex.canvas, ix0, iy0, iw, ih, imgItem.horzFlip, imgItem.vertFlip);
          } else if (hr > 1 || vr > 1) {
            var tw = imgItem.width * scale;
            var th = imgItem.height * scale;
            for (var ry = 0; ry < vr; ry++) {
              var ty0 = Math.round(sy0 + ry * th);
              var ty1 = Math.round(sy0 + (ry + 1) * th);
              for (var rx = 0; rx < hr; rx++) {
                var tx0 = Math.round(sx0 + rx * tw);
                var tx1 = Math.round(sx0 + (rx + 1) * tw);
                if (tx1 > tx0 && ty1 > ty0) {
                  ctx.drawImage(tex.canvas, tx0, ty0, tx1 - tx0, ty1 - ty0);
                }
              }
            }
          } else {
            ctx.drawImage(tex.canvas, ix0, iy0, iw, ih);
          }
        } else if (designMode) {
          drawDesignPlaceholder(ctx, ix0, iy0, Math.max(24 * scale, iw), Math.max(24 * scale, ih), baseName(imgItem.texturePath) || "IMAGE", "#f59e0b");
        }
        pushHit("image", ii, ix0, iy0, Math.max(8, iw), Math.max(8, ih), baseName(imgItem.texturePath) || "image", imgItem);
      }

      // Layer 2: $images_anim
      for (var ai = 0; ai < doc.animatedImages.length; ai++) {
        if (isHidden("anim", ai)) continue;
        var anim = doc.animatedImages[ai];
        if (anim.unregOnly && !showUnreg) continue;
        if (!designMode && (!anim.texturePaths.length || anim.width <= 0 || anim.height <= 0)) continue;
        var ax0 = Math.floor(toSX(anim.x));
        var ay0 = Math.floor(toSY(anim.y));
        var aw = Math.max(designMode ? 24 * scale : 0, anim.width * scale);
        var ah = Math.max(designMode ? 24 * scale : 0, anim.height * scale);
        var drewAnim = false;
        if (anim.texturePaths.length > 0 && anim.width > 0 && anim.height > 0) {
          var frIdx = Math.floor(tSec * Math.max(1, anim.fps)) % anim.texturePaths.length;
          var atex = assetStore.getTexture(anim.texturePaths[frIdx]);
          if (atex && atex.ready && atex.canvas) {
            ctx.drawImage(atex.canvas, ax0, ay0, aw, ah);
            drewAnim = true;
          }
        }
        if (!drewAnim && designMode) {
          drawDesignPlaceholder(ctx, ax0, ay0, aw, ah, anim.id || "ANIM", "#a78bfa");
        }
        pushHit("anim", ai, ax0, ay0, Math.max(8, aw), Math.max(8, ah), anim.id, anim);
      }

      // Layer 3: Selection highlight rect ($item_rect / $cursor_ctrl)
      if (state.selKind && state.selShowBg && state.selGrow > 0.001) {
        var hlPath = cfg.itemRect || cfg.cursorCtrl;
        var hlTex = hlPath ? assetStore.getTexture(hlPath) : null;
        if (hlTex && hlTex.ready && hlTex.canvas) {
          var hcx = state.selRect.x + state.selRect.w * 0.5;
          var hcy = state.selRect.y + state.selRect.h * 0.5;
          var hdw = state.selRect.w * state.selGrow;
          var hdh = state.selRect.h * state.selGrow;
          ctx.drawImage(hlTex.canvas, hcx - hdw * 0.5, hcy - hdh * 0.5, hdw, hdh);
        }
      }

      // Layer 4: $static_text
      for (var sti = 0; sti < doc.statics.length; sti++) {
        if (isHidden("static", sti)) continue;
        var st = doc.statics[sti];
        if (st.unregOnly && !showUnreg) continue;
        var sm = measureStaticMetrics(st, st.x, st.y, st.fontScaleX, st.fontScaleY, areaX, areaY, scale);
        if (!sm) continue;
        var rgba = [st.colorR, st.colorG, st.colorB, st.colorA];
        if (sm.font && sm.lines.length) {
          for (var lni = 0; lni < sm.lines.length; lni++) {
            var sln = sm.lines[lni];
            drawFontLayout(ctx, sm.font, sln.lay, Math.floor(sln.lx), Math.floor(sln.ly), rgba, assetStore);
          }
        } else if (designMode) {
          drawDesignPlaceholder(ctx, sm.minX, sm.minY, sm.maxX - sm.minX, sm.maxY - sm.minY, "TEXT", "#38bdf8");
        }
        if (sm.maxX > sm.minX && sm.maxY > sm.minY) {
          var stLbl = (st.text || "").trim().split("\n")[0].slice(0, 28) || "static";
          pushHit("static", sti, sm.minX, sm.minY, sm.maxX - sm.minX, sm.maxY - sm.minY, stLbl, st);
        }
      }

      // Layer 5: $tables (e.g. menu_scores.txt visual preview)
      for (var tbi = 0; tbi < doc.tables.length; tbi++) {
        if (isHidden("table", tbi)) continue;
        var tbl = doc.tables[tbi];
        var tx0 = toSX(tbl.x);
        var ty0 = toSY(tbl.y);
        var tW = 0;
        for (var tci = 0; tci < tbl.cols.length; tci++) tW += tbl.cols[tci].width * scale;
        if (tW <= 0) tW = 360 * scale;
        var tH = Math.max(1, tbl.rows) * Math.max(12, tbl.rowHeight) * scale;
        ctx.save();
        ctx.strokeStyle = "rgba(125,211,252,0.38)";
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(tx0, ty0, tW, tH);
        ctx.restore();
        pushHit("table", tbi, tx0, ty0, tW, tH, tbl.id, tbl);
      }

      // Layer 6: $castle_buttons
      var partTexEntry = cfg.ctrlCastleAnim.partTex ? assetStore.getTexture(cfg.ctrlCastleAnim.partTex) : null;
      var pw = (cfg.ctrlCastleAnim.loaded ? cfg.ctrlCastleAnim.partSizeX : 20) * scale * 0.35;
      var ph = (cfg.ctrlCastleAnim.loaded ? cfg.ctrlCastleAnim.partSizeY : 20) * scale * 0.35;
      var mxIn = (!lockToSelection && opts.input && opts.input.hover) ? opts.input.x : -1e7;
      var myIn = (!lockToSelection && opts.input && opts.input.hover) ? opts.input.y : -1e7;

      for (var cbi = 0; cbi < doc.castleButtons.length; cbi++) {
        if (isHidden("castle", cbi)) continue;
        var cb = doc.castleButtons[cbi];
        var cr = computeCastleRect(cb, areaX, areaY, scale);
        var ccx = cr.x + cr.w * 0.5;
        var ccy = cr.y + cr.h * 0.5;
        var enabled = forcedState === "disabled" ? false : castleEnabled(cb);
        var isSelCastle = !!(selected && selected.type === "castle" && selected.index === cbi);
        var actFade = state.castleFade[cbi] || 0;
        var partAlpha = state.castlePartAlpha[cbi] || 0;
        var partTime = state.castlePartTime[cbi] || 0;
        var hovered = lockToSelection
          ? isSelCastle
          : (mxIn >= cr.x && mxIn <= cr.x + cr.w && myIn >= cr.y && myIn <= cr.y + cr.h);
        var partCount = clamp(cb.partCount || 0, 0, 1000);

        // Road trail ($text_castle via way_ng)
        var activeCastle = lockToSelection ? isSelCastle : ((enabled && state.lockedCastle === cbi) || isSelCastle);
        if (activeCastle && cb.textCastle && cb.textCastle.text && cb.textCastle.text !== "-") {
          var roadFont = assetStore.getFont(cb.textCastle.fontId || "way_ng");
          if (roadFont) {
            var roadScale = scale * (cb.textCastle.fontScale[1] || 1);
            var rx0 = toSX(cb.textCastle.pos[0]);
            var ry0 = toSY(cb.textCastle.pos[1]);
            var rStep = (cb.textCastle.lineHeight || 0) * scale;
            var roadLines = cb.textCastle.text.replace(/\r\n/g, "\n").split("\n");
            for (var rli = 0; rli < roadLines.length; rli++) {
              if (!roadLines[rli]) continue;
              var rLay = measureFontLine(roadFont, roadLines[rli], roadScale, roadScale);
              drawFontLayout(ctx, roadFont, rLay, rx0, ry0 - rli * rStep, cb.textCastle.fontColor, assetStore);
            }
          }
        }

        function drawCastleParts(front) {
          if (!partTexEntry || !partTexEntry.ready || partCount <= 0 || partAlpha <= 0.01) return;
          var pImg = assetStore.getTextureCanvas(partTexEntry, { lumaAlpha: true });
          if (!pImg) return;
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = partAlpha;
          for (var p = 0; p < partCount; p++) {
            var baseAng = (p / partCount) * Math.PI * 2;
            var ang = baseAng - partTime * ((p % 4 === 0) ? 1.15 : 0.6);
            if (front !== (Math.sin(ang) >= 0)) continue;
            var disp = cb.partDisp * scale * Math.sin(baseAng * 12.345);
            var px = ccx + Math.cos(ang) * (cb.partRadius[0] * scale + disp);
            var py = ccy + cb.imgSize[1] * scale * 0.08 + Math.sin(ang) * (cb.partRadius[1] * scale + disp);
            ctx.drawImage(pImg, px - pw, py - ph, pw * 2, ph * 2);
          }
          ctx.restore();
        }

        drawCastleParts(false);

        var closed = !enabled;
        var sOr1 = function (v) { return v > 0.1 ? v : 1; };
        var scTo = closed ? cb.scaleDisabled : cb.scaleActive;
        var scX = lerp(sOr1(cb.scalePassive[0]), sOr1(scTo[0]), actFade);
        var scY = lerp(sOr1(cb.scalePassive[1]), sOr1(scTo[1]), actFade);
        var cTex = cb.imgEnabled ? assetStore.getTexture(cb.imgEnabled) : null;
        if (cTex && cTex.ready) {
          var cp = cfg.ctrlCastleAnim.colorPassive;
          var ct = closed ? cfg.ctrlCastleAnim.colorDisabled : cfg.ctrlCastleAnim.colorActive;
          var cImg = assetStore.getTextureCanvas(cTex, {
            r: lerp(cp[0], ct[0], actFade),
            g: lerp(cp[1], ct[1], actFade),
            b: lerp(cp[2], ct[2], actFade)
          });
          var dw = cb.imgSize[0] * scale * scX;
          var dh = cb.imgSize[1] * scale * scY;
          ctx.save();
          ctx.globalAlpha *= lerp(cp[3], ct[3], actFade);
          ctx.drawImage(cImg, ccx - dw * 0.5, ccy - dh * 0.5, dw, dh);
          ctx.restore();
        } else if (designMode) {
          drawDesignPlaceholder(ctx, cr.x, cr.y, Math.max(24 * scale, cr.w), Math.max(24 * scale, cr.h), cb.id || "CASTLE", "#f59e0b");
        }

        if (closed && cb.imgDisabled && cb.doorSize[0] > 0 && cb.doorSize[1] > 0) {
          var dTex = assetStore.getTexture(cb.imgDisabled);
          if (dTex && dTex.ready && dTex.canvas) {
            var pulseSpeed = cfg.ctrlCastleAnim.loaded ? cfg.ctrlCastleAnim.doorPulse : 6;
            var dsX = lerp(cb.inactiveDoorScale[0], cb.activeDoorScale[0], actFade);
            var dsY = lerp(cb.inactiveDoorScale[1], cb.activeDoorScale[1], actFade);
            if (hovered) {
              var pulse = 1 + 0.14 * Math.sin(tSec * pulseSpeed);
              dsX = cb.inactiveDoorScale[0] * pulse;
              dsY = cb.inactiveDoorScale[1] * pulse;
            }
            var ddw = cb.doorSize[0] * scale * dsX;
            var ddh = cb.doorSize[1] * scale * dsY;
            var dcx = ccx + cb.doorOffs[0] * scale * scX;
            var dcy = ccy - cb.doorOffs[1] * scale * scY;
            ctx.drawImage(dTex.canvas, dcx - ddw * 0.5, dcy - ddh * 0.5, ddw, ddh);
          }
        }

        drawCastleParts(true);
        pushHit("castle", cbi, cr.x, cr.y, cr.w, cr.h, cb.id, cb);
      }

      // Layer 7: $models (WebGL 3D pass with 60 deg FOV perspective)
      if (doc.models.length > 0) {
        var TWO_PI = Math.PI * 2;
        function wrap2Pi(a) {
          a = a % TWO_PI;
          return a < 0 ? a + TWO_PI : a;
        }
        for (var mu = 0; mu < doc.models.length; mu++) {
          var mUp = doc.models[mu];
          if (mUp.hasAxis) {
            state.modelAxisPhase[mu] = wrap2Pi((state.modelAxisPhase[mu] || 0) + (mUp.aspeed || 0) * dt);
          } else {
            var maUp = state.modelAngles[mu];
            if (!maUp) maUp = state.modelAngles[mu] = [0, 0, 0];
            maUp[0] = Math.abs(mUp.rotateX || 0) > 1e-6 ? wrap2Pi(maUp[0] + mUp.rotateX * dt) : 0;
            maUp[1] = Math.abs(mUp.rotateY || 0) > 1e-6 ? wrap2Pi(maUp[1] + mUp.rotateY * dt) : 0;
            maUp[2] = Math.abs(mUp.rotateZ || 0) > 1e-6 ? wrap2Pi(maUp[2] + mUp.rotateZ * dt) : 0;
          }
        }
        var visibleModels = [];
        for (var mi = 0; mi < doc.models.length; mi++) {
          if (!isHidden("model", mi)) visibleModels.push(mi);
        }
        if (visibleModels.length > 0) {
          var glR = getSharedGl();
          var proj = matPerspectiveRH(Math.PI / 3, GAME_W / GAME_H, MENU_NEAR_Z, MENU_FAR_Z);
          var resIdx = assetStore.getGameResourceIndex();
          var glW = Math.max(128, Math.min(1024, Math.round(areaW)));
          var glH = Math.max(96, Math.min(768, Math.round(areaH)));
          if (glR.available) glR.beginPass(glW, glH);

          visibleModels.sort(function (a, b) { return doc.models[a].posZ - doc.models[b].posZ; });
          for (var vi = 0; vi < visibleModels.length; vi++) {
            var idx = visibleModels[vi];
            var mItem = doc.models[idx];
            var mdl = mItem.modelPath ? assetStore.getModel(mItem.modelPath) : null;
            var rot;
            if (mItem.hasAxis) {
              rot = matRotationAxis(mItem.axisX, mItem.axisY, mItem.axisZ, Math.sin(state.modelAxisPhase[idx] || 0) * mItem.aamp);
            } else {
              var ma = state.modelAngles[idx] || [0, 0, 0];
              rot = matRotationModelXYZ(ma[0], ma[1], ma[2]);
            }
            var world = matRowMul(rot, matTranslation(mItem.posX, mItem.posY, mItem.posZ));

            // Exact game.exe ui_ModelParse + Scene_DrawModels frame behavior:
            // anim_range only plays when anim_fps != 0; otherwise model stays on $frame (default 0).
            var curFrame = mItem.hasFrame ? mItem.frame : 0;
            var fpsAbs = Math.abs(mItem.animFps || 0);
            if (mItem.hasAnimRange && fpsAbs > 1e-6) {
              var r0 = Math.abs(mItem.animRangeStart || 0);
              var r1 = Math.abs(mItem.animRangeEnd || 0);
              var rLo = Math.min(r0, r1);
              var rHi = Math.max(r0, r1);
              var span = rHi - rLo;
              if (span > 1e-6) {
                var speed = r1 < r0 ? -fpsAbs : fpsAbs;
                var phase = (tSec * speed) % span;
                if (phase < 0) phase += span;
                curFrame = rLo + phase;
              } else {
                curFrame = rLo;
              }
            }
            var fLo = -1, fHi = -1, fLerp = 0;
            if (curFrame !== 0) {
              var fi0 = Math.floor(curFrame);
              fLerp = curFrame - fi0;
              fLo = fi0;
              fHi = fi0 + 1;
            }

            // Exact game.exe behavior: omitting $tex renders the model untextured
            var texRel = mItem.texPath || "";
            var mTex = texRel ? assetStore.getTexture(texRel) : null;
            if (glR.available && mdl) {
              glR.drawModel(mdl, proj, world, mTex, [1, 1, 1, 1], fLo, fHi, fLerp, 1.05);
            }

            // Projected screen hit box for outliner / bounds / design handles
            var depth = Math.max(MENU_NEAR_Z, -mItem.posZ);
            var pxPerUnit = (MENU_FOCAL * scale) / depth;
            var mcx = areaX + GAME_W * 0.5 * scale + (mItem.posX / depth) * MENU_FOCAL * scale;
            var mcy = areaY + GAME_H * 0.5 * scale - (mItem.posY / depth) * MENU_FOCAL * scale;
            var rad = (mdl && mdl.bounds && mdl.bounds.valid) ? mdl.bounds.radius : 0.35;
            var halfPx = Math.max(20 * scale, rad * pxPerUnit);
            if (!mdl && designMode) {
              drawDesignPlaceholder(ctx, mcx - halfPx, mcy - halfPx, halfPx * 2, halfPx * 2, baseName(mItem.modelPath) || "3D MODEL", "#34d399");
            }
            pushHit("model", idx, mcx - halfPx, mcy - halfPx, halfPx * 2, halfPx * 2, baseName(mItem.modelPath) || "model", mItem);
          }

          if (glR.available) {
            ctx.drawImage(glR.canvas, areaX, areaY, areaW, areaH);
          }
        }
      }

      // Layer 8: $lists
      var lfL = cfg.list.tLeft ? assetStore.getTexture(cfg.list.tLeft) : null;
      var lfT = cfg.list.tTile ? assetStore.getTexture(cfg.list.tTile) : null;
      var lfR = cfg.list.tRight ? assetStore.getTexture(cfg.list.tRight) : null;
      var arL = cfg.list.leftIdle ? assetStore.getTexture(cfg.list.leftIdle) : null;
      var arR = cfg.list.rightIdle ? assetStore.getTexture(cfg.list.rightIdle) : null;
      var arLA = cfg.list.leftAct ? assetStore.getTexture(cfg.list.leftAct) : null;
      var arRA = cfg.list.rightAct ? assetStore.getTexture(cfg.list.rightAct) : null;
      var defFont = assetStore.getFont("default");

      for (var li2 = 0; li2 < doc.lists.length; li2++) {
        if (isHidden("list", li2)) continue;
        var lst = doc.lists[li2];
        if (lst.width <= 0 || lst.height <= 0) continue;
        var lg = computeListGeom(lst, cfg, areaX, areaY, scale);
        var fX0 = lg.totalX + lg.arrowW;
        var fX1 = lg.totalX + lg.totalW - lg.arrowW;
        if (lfL && lfL.ready && lfT && lfT.ready && lfR && lfR.ready && fX1 > fX0) {
          var edge = Math.min(cfg.list.tSizeX * scale, (fX1 - fX0) * 0.45);
          ctx.drawImage(lfL.canvas, fX0, lg.totalY, edge, lg.totalH);
          if (fX1 - edge > fX0 + edge) drawTileRow(ctx, lfT.canvas, fX0 + edge, lg.totalY, (fX1 - edge) - (fX0 + edge), lg.totalH, edge);
          ctx.drawImage(lfR.canvas, fX1 - edge, lg.totalY, edge, lg.totalH);
        }
        var hs = state.listHover[li2] ? state.listHover[li2].value : 1;
        var aW = lg.arrowW * hs, aH = lg.arrowH * hs;
        var lcx = lg.totalX + lg.arrowW * 0.5;
        var rcx = lg.totalX + lg.totalW - lg.arrowW * 0.5;
        var acy = lg.arrowYT + lg.arrowH * 0.5;
        if (arL && arL.ready) ctx.drawImage(arL.canvas, lcx - aW * 0.5, acy - aH * 0.5, aW, aH);
        if (arR && arR.ready) ctx.drawImage(arR.canvas, rcx - aW * 0.5, acy - aH * 0.5, aW, aH);
        var lFade = state.listLeftFade[li2] || 0;
        var rFade = state.listRightFade[li2] || 0;
        if (arLA && arLA.ready && lFade > 0.005) {
          ctx.save(); ctx.globalAlpha *= lFade;
          ctx.drawImage(arLA.canvas, lcx - aW * 0.5, acy - aH * 0.5, aW, aH);
          ctx.restore();
        }
        if (arRA && arRA.ready && rFade > 0.005) {
          ctx.save(); ctx.globalAlpha *= rFade;
          ctx.drawImage(arRA.canvas, rcx - aW * 0.5, acy - aH * 0.5, aW, aH);
          ctx.restore();
        }
        if (defFont) {
          if (lst.caption) {
            var cs = itemAnimStyle(cfg.ctrlAnim.anim, controlFade(hs > 1.005 ? 1 : 0, forcedState), scale, forcedState);
            var cLay = measureFontLine(defFont, lst.caption, cs.sx, cs.sy);
            var capX = lg.totalX - cLay.advanceWidth - 10 * scale + lst.captionOffsetX * scale;
            var capY = lg.totalY + lg.totalH * 0.5 - (cLay.minY + cLay.maxY) * 0.5 + lst.captionOffsetY * scale;
            drawFontLayout(ctx, defFont, cLay, capX, capY, cs.rgba, assetStore);
          }
          if (lst.items.length > 0) {
            var rHov2 = lockToSelection
              ? !!(selected && selected.type === "list" && selected.index === li2)
              : (mxIn >= lg.totalX - lg.capLen && mxIn <= lg.totalX + lg.totalW && myIn >= lg.totalY && myIn <= lg.totalY + lg.totalH);
            var isty = itemAnimStyle(cfg.ctrlAnim.anim, controlFade(rHov2 ? 1 : 0, forcedState), scale, forcedState);
            var cur = ((state.listIndex[li2] || 0) % lst.items.length + lst.items.length) % lst.items.length;
            var iLay = measureFontLine(defFont, lst.items[cur], isty.sx, isty.sy);
            var ix = lg.totalX + lg.totalW * 0.5 - (iLay.minX + iLay.maxX) * 0.5;
            var iy = lg.totalY + lg.totalH * 0.5 - (iLay.minY + iLay.maxY) * 0.5;
            drawFontLayout(ctx, defFont, iLay, ix, iy, isty.rgba, assetStore);
          }
        }
        pushHit("list", li2, lg.totalX - lg.capLen, lg.totalY, lg.totalW + lg.capLen, lg.totalH, lst.id, lst);
      }

      // Layer 9: $sliders
      var slL = cfg.slider.lLeft ? assetStore.getTexture(cfg.slider.lLeft) : null;
      var slT = cfg.slider.lTile ? assetStore.getTexture(cfg.slider.lTile) : null;
      var slR = cfg.slider.lRight ? assetStore.getTexture(cfg.slider.lRight) : null;
      var skN = cfg.slider.sw ? assetStore.getTexture(cfg.slider.sw) : null;
      var skA = cfg.slider.swActive ? assetStore.getTexture(cfg.slider.swActive) : null;

      for (var si2 = 0; si2 < doc.sliders.length; si2++) {
        if (isHidden("slider", si2)) continue;
        var sl = doc.sliders[si2];
        if (sl.width <= 0 || sl.height <= 0) continue;
        var sg2 = computeSliderGeom(sl, areaX, areaY, scale);
        var val = state.sliderValue[si2] != null ? state.sliderValue[si2] : 0.5 * (sl.rangeMin + sl.rangeMax);
        var tNorm = sl.rangeMax > sl.rangeMin ? clamp((val - sl.rangeMin) / (sl.rangeMax - sl.rangeMin), 0, 1) : 0;

        var trL = sg2.totalX + 12 * scale;
        var trR = sg2.totalX + sg2.totalW - 12 * scale;
        var lnH = cfg.slider.lSizeY > 0 ? cfg.slider.lSizeY * scale : sg2.totalH * 0.48;
        var edW = cfg.slider.lSizeX > 0 ? cfg.slider.lSizeX * scale : lnH;
        var edR = Math.min(trR, trL + edW);
        var edL = Math.max(trL, trR - edW);
        var lnTop = sg2.barY - lnH * 0.5;
        if (slL && slL.ready) ctx.drawImage(slL.canvas, trL, lnTop, edR - trL, lnH);
        if (slT && slT.ready && edL > edR) drawTileRow(ctx, slT.canvas, edR, lnTop, edL - edR, lnH, 16 * scale);
        if (slR && slR.ready) ctx.drawImage(slR.canvas, edL, lnTop, trR - edL, lnH);

        var shs = state.sliderHover[si2] ? state.sliderHover[si2].value : 1;
        var kw = (cfg.slider.swSizeX > 0 ? cfg.slider.swSizeX * scale : sg2.totalH * 1.25) * shs;
        var kh = (cfg.slider.swSizeY > 0 ? cfg.slider.swSizeY * scale : sg2.totalH * 1.25) * shs;
        var kx = sg2.barX0 + tNorm * (sg2.barX1 - sg2.barX0) - kw * 0.5;
        var ky = sg2.barY - kh * 0.5;
        if (skN && skN.ready) ctx.drawImage(skN.canvas, kx, ky, kw, kh);
        var kFade = state.sliderKnobFade[si2] || 0;
        if (skA && skA.ready && kFade > 0.005) {
          ctx.save(); ctx.globalAlpha *= kFade;
          ctx.drawImage(skA.canvas, kx, ky, kw, kh);
          ctx.restore();
        }
        if (defFont && sl.caption) {
          var sHov2 = lockToSelection
            ? !!(selected && selected.type === "slider" && selected.index === si2)
            : (mxIn >= sg2.totalX - sg2.capLen && mxIn <= sg2.totalX + sg2.totalW && myIn >= sg2.totalY && myIn <= sg2.totalY + sg2.totalH);
          var sSty = itemAnimStyle(cfg.ctrlAnim.anim, controlFade(sHov2 ? 1 : 0, forcedState), scale, forcedState);
          var sLay = measureFontLine(defFont, sl.caption, sSty.sx, sSty.sy);
          var scx = sg2.totalX - sLay.advanceWidth - 10 * scale + sl.captionOffsetX * scale;
          var scy = sg2.totalY + sg2.totalH * 0.5 - (sLay.minY + sLay.maxY) * 0.5 + sl.captionOffsetY * scale;
          drawFontLayout(ctx, defFont, sLay, scx, scy, sSty.rgba, assetStore);
        }
        pushHit("slider", si2, sg2.totalX - sg2.capLen, sg2.totalY, sg2.totalW + sg2.capLen, sg2.totalH, sl.id, sl);
      }

      // Layer 10: $buttons ($img_buttons, $hotkey_buttons, $text_buttons, $menu_items)
      var plL = cfg.itemPlank.texLeft ? assetStore.getTexture(cfg.itemPlank.texLeft) : null;
      var plT = cfg.itemPlank.texTile ? assetStore.getTexture(cfg.itemPlank.texTile) : null;
      var plR = cfg.itemPlank.texRight ? assetStore.getTexture(cfg.itemPlank.texRight) : null;
      var menuFont = assetStore.getFont("menuitems");

      for (var bi = 0; bi < doc.buttons.length; bi++) {
        if (isHidden("button", bi)) continue;
        var btn = doc.buttons[bi];
        var br = computeButtonRect(btn, areaX, areaY, scale);
        var fade = state.buttonFade[bi] || 0;
        var hx = br.x, hy = br.y, hw = br.w, hh = br.h;

        if (btn.isImageButton) {
          var bTexPath = (forcedState === "disabled" && btn.imgDisabled) ? btn.imgDisabled : btn.imgEnabled;
          var bTex = bTexPath ? assetStore.getTexture(bTexPath) : null;
          if (bTex && bTex.ready) {
            var iscX = 1, iscY = 1, iRgba = [1, 1, 1, 1];
            if (btn.hasItemAnim && scale > 0) {
              var ia = itemAnimStyle(btn.itemAnim, fade, scale, forcedState);
              iscX = ia.sx / scale;
              iscY = ia.sy / scale;
              iRgba = ia.rgba;
            }
            var bcx = br.x + br.w * 0.5;
            var bcy = br.y + br.h * 0.5;
            var bdw = br.w * iscX;
            var bdh = br.h * iscY;
            var bImg = assetStore.getTextureCanvas(bTex, { r: iRgba[0], g: iRgba[1], b: iRgba[2] });
            ctx.save();
            ctx.globalAlpha *= iRgba[3];
            drawImageFlipped(ctx, bImg, bcx - bdw * 0.5, bcy - bdh * 0.5, bdw, bdh, btn.imgHorzFlip, false);
            ctx.restore();
          } else if (designMode) {
            drawDesignPlaceholder(ctx, br.x, br.y, Math.max(24 * scale, br.w), Math.max(24 * scale, br.h), btn.id || "IMG BTN", "#60a5fa");
          }
        } else if (btn.isHotkeyButton) {
          if (lfL && lfL.ready && lfT && lfT.ready && lfR && lfR.ready && br.w > 0 && br.h > 0) {
            var hEdge = Math.min(Math.max(1, cfg.list.tSizeX * 0.5 * scale), br.w * 0.45);
            var eR = br.x + hEdge, eL = br.x + br.w - hEdge;
            ctx.drawImage(lfL.canvas, br.x, br.y, hEdge, br.h);
            if (eL > eR) drawTileRow(ctx, lfT.canvas, eR, br.y, eL - eR, br.h, hEdge);
            ctx.drawImage(lfR.canvas, eL, br.y, hEdge, br.h);
          }
          if (defFont && btn.text) {
            var hkSty = itemAnimStyle(cfg.ctrlAnim.anim, fade, scale, forcedState);
            var hkLay = measureFontLine(defFont, btn.text, hkSty.sx, hkSty.sy);
            var hkx = br.x + br.w * 0.5 - (hkLay.minX + hkLay.maxX) * 0.5;
            var hky = br.y + br.h * 0.5 - (hkLay.minY + hkLay.maxY) * 0.5;
            drawFontLayout(ctx, defFont, hkLay, hkx, hky, hkSty.rgba, assetStore);
          }
          if (defFont && btn.caption) {
            var hcSty = itemAnimStyle(cfg.ctrlAnim.anim, fade, scale, forcedState);
            var hcLay = measureFontLine(defFont, btn.caption, hcSty.sx, hcSty.sy);
            var hcx2 = br.x - hcLay.advanceWidth - 10 * scale + btn.captionOffsetX * scale;
            var hcy2 = br.y + br.h * 0.5 - (hcLay.minY + hcLay.maxY) * 0.5 + btn.captionOffsetY * scale;
            drawFontLayout(ctx, defFont, hcLay, hcx2, hcy2, hcSty.rgba, assetStore);
          }
        } else {
          // $menu_items plank
          if (!btn.isTextButton && plL && plL.ready && plT && plT.ready && plR && plR.ready) {
            var pSty = itemAnimStyle(cfg.itemPlank.anim, fade, scale, forcedState);
            var tileW = cfg.itemPlank.tileSizeX * pSty.sx;
            var tileH = cfg.itemPlank.tileSizeY * pSty.sy;
            var cnt = Math.max(3, Math.round(btn.plankWidth || 0));
            var totW = tileW * cnt;
            var px = br.nx - totW * 0.5;
            if (btn.hAlign === "left") px = br.nx;
            else if (btn.hAlign === "right") px = br.nx - totW;
            px += cfg.itemPlank.offsX * scale;
            var py = br.ny - tileH * 0.5 + cfg.itemPlank.offsY * scale;

            var tLeftImg = assetStore.getTextureCanvas(plL, { r: pSty.rgba[0], g: pSty.rgba[1], b: pSty.rgba[2] });
            var tMidImg  = assetStore.getTextureCanvas(plT, { r: pSty.rgba[0], g: pSty.rgba[1], b: pSty.rgba[2] });
            var tRightImg = assetStore.getTextureCanvas(plR, { r: pSty.rgba[0], g: pSty.rgba[1], b: pSty.rgba[2] });
            ctx.save();
            ctx.globalAlpha *= pSty.rgba[3];
            var py0 = Math.round(py);
            var pyH = Math.max(1, Math.round(py + tileH) - py0);
            for (var pi = 0; pi < cnt; pi++) {
              var pImg2 = (pi === 0) ? tLeftImg : (pi === cnt - 1 ? tRightImg : tMidImg);
              var px0 = Math.round(px + tileW * pi);
              var px1 = Math.round(px + tileW * (pi + 1));
              if (px1 > px0) ctx.drawImage(pImg2, px0, py0, px1 - px0, pyH);
            }
            ctx.restore();
          }

          var bFont = btn.isTextButton ? defFont : menuFont;
          if (bFont && btn.text) {
            var btSty = itemAnimStyle(btn.isTextButton ? cfg.ctrlAnim.anim : cfg.itemAnim.anim, fade, scale, forcedState);
            var btLay = measureFontLine(bFont, btn.text, btSty.sx, btSty.sy);
            var btx = br.nx - (btLay.minX + btLay.maxX) * 0.5;
            var bty = br.ny - (btLay.minY + btLay.maxY) * 0.5;
            drawFontLayout(ctx, bFont, btLay, btx, bty, btSty.rgba, assetStore);
            if (hw <= 0 || hh <= 0) {
              hx = btx + btLay.minX;
              hy = bty + btLay.minY;
              hw = btLay.visualWidth != null ? btLay.visualWidth : (btLay.maxX - btLay.minX);
              hh = btLay.visualHeight != null ? btLay.visualHeight : (btLay.maxY - btLay.minY);
            }
          }
        }
        pushHit("button", bi, hx, hy, hw, hh, btn.id || btn.text, btn);
      }

      // Layer 11: RenderCursor3D (3 spinning diamond copies spaced 120 deg)
      var cm = cfg.itemAnim.cursorModel;
      var resIdx2 = assetStore.getGameResourceIndex();
      var curModelPath = cm.model || (resIdx2 ? resIdx2.cursorModel : "");
      var curTexPath = cm.texture || (resIdx2 ? resIdx2.cursorTex : "");
      if (curModelPath) {
        var activeCursors = [];
        for (var ci2 = 0; ci2 < doc.buttons.length; ci2++) {
          var cb2 = doc.buttons[ci2];
          var isMenuItem = !cb2.isTextButton && !cb2.isImageButton && !cb2.isHotkeyButton;
          if (!isMenuItem || !cb2.cursor3d || !cb2.cursor3d.enabled || isHidden("button", ci2)) continue;
          var pinned = !!(selected && selected.type === "button" && selected.index === ci2);
          if (lockToSelection ? pinned : ((state.buttonFade[ci2] || 0) >= 0.5 || pinned)) activeCursors.push(cb2.cursor3d);
        }
        if (activeCursors.length > 0) {
          var curMdl = assetStore.getModel(curModelPath);
          var glC = getSharedGl();
          if (curMdl && glC.available) {
            var curTex = curTexPath ? assetStore.getTexture(curTexPath) : null;
            var curW = Math.max(128, Math.min(1024, Math.round(areaW)));
            var curH = Math.max(96, Math.min(768, Math.round(areaH)));
            var curProj = matPerspectiveRH(Math.PI / 3, GAME_W / GAME_H, MENU_NEAR_Z, MENU_FAR_Z);
            glC.beginPass(curW, curH);
            var spin = tSec * 5.0;
            var bob = Math.sin(tSec * 5.0) * 0.05 - 0.05;
            var sc = cm.activeScale > 0.1 ? cm.activeScale : 5.0;
            var scaleM = matScaling(sc);
            for (var aci = 0; aci < activeCursors.length; aci++) {
              var cd = activeCursors[aci];
              var trans = matTranslation(cd.posX, cd.posY, cd.posZ + bob);
              for (var k3 = 0; k3 < 3; k3++) {
                var angOff = spin + k3 * 2.0943952;
                var worldC = matRowMul(matRowMul(scaleM, matRotationRPY(cd.orientX + angOff, cd.orientY, -cd.orientZ)), trans);
                glC.drawModel(curMdl, curProj, worldC, curTex, [0.7, 0.86, 1.0, 1.0], -1, -1, 0, 1.15);
              }
            }
            ctx.drawImage(glC.canvas, areaX, areaY, areaW, areaH);
          }
        }
      }

      // Layer 12: Pulsing Help / Warning text overlay
      if (state.helpText && defFont) {
        var hFontScale = (cfg.helpString.loaded ? cfg.helpString.fontScaleX : 0.75) * scale;
        var hLay = measureFontLine(defFont, state.helpText, hFontScale, hFontScale);
        var vertPos = (doc.header.hasHelpPos ? doc.header.helpPosY : (cfg.helpString.loaded ? cfg.helpString.vertPos : 24)) * scale;
        var hXCenter = doc.header.hasHelpPos ? toSX(doc.header.helpPosX) : (areaX + areaW * 0.5);
        var hX = hXCenter - (hLay.minX + hLay.maxX) * 0.5;
        var hY = areaY + areaH - vertPos - (hLay.minY + hLay.maxY) * 0.5;

        var hc = doc.header.helpColors;
        var style = state.helpIsWarning ? cfg.warningString : cfg.helpString;
        var cStart = hc && hc.valid
          ? (state.helpIsWarning ? hc.warnStart : hc.helpStart)
          : (style.loaded ? style.colorStart : [1, state.helpIsWarning ? 0.1 : 1, state.helpIsWarning ? 0.1 : 0.5, 1]);
        var cEnd = hc && hc.valid
          ? (state.helpIsWarning ? hc.warnEnd : hc.helpEnd)
          : [1, 1, 1, cStart[3]];

        var phaseP = (state.helpPulseTime % (2 * ANIM_HELP_PULSE_DUR)) / ANIM_HELP_PULSE_DUR;
        var pulseP = easeInOutQuad(phaseP <= 1 ? phaseP : 2 - phaseP);
        var hRgba = [
          lerp(cStart[0], cEnd[0], pulseP),
          lerp(cStart[1], cEnd[1], pulseP),
          lerp(cStart[2], cEnd[2], pulseP),
          lerp(cStart[3], cEnd[3], pulseP)
        ];
        drawFontLayout(ctx, defFont, hLay, hX, hY, hRgba, assetStore);
      }

      ctx.restore(); // pop clip

      if (gridStep > 0 || !transparentBg) {
        drawGameAreaGrid(ctx, areaX, areaY, scale, gridStep);
      }

      // Smart alignment guides (Design Mode)
      if (designMode && opts.guides && opts.guides.length) {
        ctx.save();
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.font = "600 9.5px 'JetBrains Mono', monospace";
        for (var gi = 0; gi < opts.guides.length; gi++) {
          var gd = opts.guides[gi];
          ctx.strokeStyle = gd.center ? "rgba(244, 114, 182, 0.85)" : "rgba(56, 189, 248, 0.8)";
          if (gd.axis === "x") {
            var gxS = Math.round(toSX(gd.pos)) + 0.5;
            ctx.beginPath(); ctx.moveTo(gxS, areaY); ctx.lineTo(gxS, areaY + areaH); ctx.stroke();
          } else {
            var gyS = Math.round(toSY(gd.pos)) + 0.5;
            ctx.beginPath(); ctx.moveTo(areaX, gyS); ctx.lineTo(areaX + areaW, gyS); ctx.stroke();
          }
        }
        ctx.restore();
      }

      // Bounds, multi-selection, and 8-point resize handles (drawn outside clip so edge handles stay visible)
      var selLookup = Object.create(null);
      for (var si3 = 0; si3 < selection.length; si3++) {
        var sRef = selection[si3];
        if (sRef) selLookup[sRef.type + ":" + sRef.index] = true;
      }
      var activeHandles = null;
      var activeHandleBox = null;
      var resizeInfo = null;
      if (designMode && selection.length > 0 && win.AzMenuEdit && typeof win.AzMenuEdit.analyzeSelectionResize === "function") {
        resizeInfo = win.AzMenuEdit.analyzeSelectionResize(doc, selection, hitBoxes);
      }
      if (showBounds || selection.length > 0) {
        ctx.save();
        for (var hi = 0; hi < hitBoxes.length; hi++) {
          var hb = hitBoxes[hi];
          var isSelectedAny = !!selLookup[hb.type + ":" + hb.index];
          var isPrimary = !!(selected && selected.type === hb.type && selected.index === hb.index);
          if (!showBounds && !isSelectedAny) continue;

          if (isPrimary) {
            ctx.strokeStyle = "#38bdf8";
            ctx.lineWidth = 2;
            ctx.setLineDash([]);
          } else if (isSelectedAny) {
            ctx.strokeStyle = "#22c55e";
            ctx.lineWidth = 1.6;
            ctx.setLineDash([]);
          } else {
            ctx.strokeStyle = "rgba(148,163,184,0.38)";
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
          }
          ctx.strokeRect(hb.x + 0.5, hb.y + 0.5, Math.max(2, hb.w - 1), Math.max(2, hb.h - 1));

          if (isSelectedAny) {
            ctx.fillStyle = isPrimary ? "rgba(56,189,248,0.10)" : "rgba(34,197,94,0.09)";
            ctx.fillRect(hb.x, hb.y, hb.w, hb.h);
          }

          if (isPrimary) {
            var tag = hb.type.toUpperCase() + (hb.label ? (": " + hb.label) : "");
            if (selection.length > 1) tag += "  (+" + (selection.length - 1) + ")";
            ctx.font = "600 10px 'JetBrains Mono', monospace";
            var tw = ctx.measureText(tag).width + 10;
            var ty = Math.max(4, hb.y - 20);
            ctx.fillStyle = "rgba(10,18,34,0.92)";
            ctx.fillRect(hb.x, ty, tw, 16);
            ctx.strokeStyle = "rgba(56,189,248,0.55)";
            ctx.lineWidth = 1;
            ctx.setLineDash([]);
            ctx.strokeRect(hb.x + 0.5, ty + 0.5, tw - 1, 15);
            ctx.fillStyle = "#7dd3fc";
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillText(tag, hb.x + 5, ty + 8);
          }
        }

        // Draw 8-point resize handles on single or homogeneous multi-selection union box
        if (designMode && resizeInfo && resizeInfo.canResize && resizeInfo.unionBox) {
          var ub = resizeInfo.unionBox;
          activeHandleBox = ub;
          if (resizeInfo.items.length > 1) {
            ctx.strokeStyle = "rgba(56,189,248,0.9)";
            ctx.lineWidth = 1.5;
            ctx.setLineDash([5, 3]);
            ctx.strokeRect(ub.x + 0.5, ub.y + 0.5, Math.max(2, ub.w - 1), Math.max(2, ub.h - 1));
            ctx.setLineDash([]);
          }
          activeHandles = getHandlePoints(ub);
          for (var hpi = 0; hpi < activeHandles.length; hpi++) {
            var hp = activeHandles[hpi];
            ctx.beginPath();
            ctx.arc(hp.x, hp.y, 4.2, 0, Math.PI * 2);
            ctx.fillStyle = "#f8fafc";
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = "#0284c7";
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // Marquee selection rectangle
      if (designMode && opts.marquee) {
        var mq = opts.marquee;
        var mx0 = Math.min(mq.x0, mq.x1), my0 = Math.min(mq.y0, mq.y1);
        var mw = Math.abs(mq.x1 - mq.x0), mh = Math.abs(mq.y1 - mq.y0);
        ctx.save();
        ctx.fillStyle = "rgba(56, 189, 248, 0.14)";
        ctx.strokeStyle = "rgba(56, 189, 248, 0.85)";
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 3]);
        ctx.fillRect(mx0, my0, mw, mh);
        ctx.strokeRect(mx0 + 0.5, my0 + 0.5, Math.max(1, mw - 1), Math.max(1, mh - 1));
        ctx.restore();
      }

      // Floating drag / resize HUD pill
      if (designMode && opts.hudText) {
        ctx.save();
        ctx.font = "600 10.5px 'JetBrains Mono', monospace";
        var htw = ctx.measureText(opts.hudText).width + 14;
        var hxP = clamp((opts.hudX || 0) + 14, 6, Math.max(6, viewW - htw - 6));
        var hyP = clamp((opts.hudY || 0) + 14, 6, Math.max(6, viewH - 26));
        ctx.fillStyle = "rgba(10, 18, 34, 0.94)";
        ctx.strokeStyle = "rgba(56, 189, 248, 0.65)";
        ctx.lineWidth = 1;
        ctx.fillRect(hxP, hyP, htw, 20);
        ctx.strokeRect(hxP + 0.5, hyP + 0.5, htw - 1, 19);
        ctx.fillStyle = "#e0f2fe";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(opts.hudText, hxP + 7, hyP + 10);
        ctx.restore();
      }

      lastLayout.areaX = areaX;
      lastLayout.areaY = areaY;
      lastLayout.areaW = areaW;
      lastLayout.areaH = areaH;
      lastLayout.scale = scale;
      lastLayout.hitBoxes = hitBoxes;
      lastLayout.activeHandles = activeHandles;
      lastLayout.activeHandleBox = activeHandleBox;
      lastLayout.resizeInfo = resizeInfo;

      return {
        areaX: areaX,
        areaY: areaY,
        areaW: areaW,
        areaH: areaH,
        scale: scale,
        clickedTarget: clickedTarget
      };
    }

    function hitTest(cssX, cssY) {
      var list = lastLayout.hitBoxes;
      for (var i = list.length - 1; i >= 0; i--) {
        var h = list[i];
        if (cssX >= h.x && cssX <= h.x + h.w && cssY >= h.y && cssY <= h.y + h.h) {
          return h;
        }
      }
      return null;
    }

    function hitTestAll(cssX, cssY) {
      var list = lastLayout.hitBoxes;
      var out = [];
      for (var i = list.length - 1; i >= 0; i--) {
        var h = list[i];
        if (cssX >= h.x && cssX <= h.x + h.w && cssY >= h.y && cssY <= h.y + h.h) {
          out.push(h);
        }
      }
      return out;
    }

    function hitTestRect(x0, y0, x1, y1) {
      var rx0 = Math.min(x0, x1), ry0 = Math.min(y0, y1);
      var rx1 = Math.max(x0, x1), ry1 = Math.max(y0, y1);
      var list = lastLayout.hitBoxes;
      var out = [];
      for (var i = 0; i < list.length; i++) {
        var h = list[i];
        if (h.x + h.w >= rx0 && h.x <= rx1 && h.y + h.h >= ry0 && h.y <= ry1) {
          out.push({ type: h.type, index: h.index, hit: h });
        }
      }
      return out;
    }

    function hitTestHandle(cssX, cssY) {
      var hs = lastLayout.activeHandles;
      if (!hs) return null;
      var r = 9;
      for (var i = 0; i < hs.length; i++) {
        if (Math.abs(cssX - hs[i].x) <= r && Math.abs(cssY - hs[i].y) <= r) {
          return hs[i];
        }
      }
      return null;
    }

    function getHitBox(type, index) {
      var list = lastLayout.hitBoxes;
      for (var i = 0; i < list.length; i++) {
        if (list[i].type === type && list[i].index === index) return list[i];
      }
      return null;
    }

    function projectModelPoint(x, y, z) {
      var depth = Math.max(MENU_NEAR_Z, -z);
      var s = lastLayout.scale || 1;
      return {
        x: lastLayout.areaX + GAME_W * 0.5 * s + (x / depth) * MENU_FOCAL * s,
        y: lastLayout.areaY + GAME_H * 0.5 * s - (y / depth) * MENU_FOCAL * s,
        depth: depth
      };
    }

    function measureStaticBox(index, posX, posY, sx, sy) {
      if (!doc || !doc.statics[index]) return null;
      return measureStaticMetrics(doc.statics[index], posX, posY, sx, sy, lastLayout.areaX, lastLayout.areaY, lastLayout.scale || 1);
    }

    function screenToGame(cssX, cssY) {
      if (lastLayout.scale <= 0) return { x: 0, y: 0, inside: false };
      var gx = (cssX - lastLayout.areaX) / lastLayout.scale;
      var gy = GAME_H - (cssY - lastLayout.areaY) / lastLayout.scale;
      return {
        x: Math.round(gx),
        y: Math.round(gy),
        inside: gx >= 0 && gx <= GAME_W && gy >= 0 && gy <= GAME_H
      };
    }

    return {
      load: load,
      render: render,
      hitTest: hitTest,
      hitTestAll: hitTestAll,
      hitTestRect: hitTestRect,
      hitTestHandle: hitTestHandle,
      getHitBox: getHitBox,
      getLayout: function () { return lastLayout; },
      projectModelPoint: projectModelPoint,
      measureStaticBox: measureStaticBox,
      screenToGame: screenToGame,
      isHidden: isHidden,
      setHidden: setHidden,
      resetInteraction: resetInteraction,
      getDoc: function () { return doc; },
      getPageHostPath: function () { return pageHostPath; },
      getState: function () { return state; }
    };
  }

  /* ---------- Orbit 3D Helper (Bonus & Monster Resource Previews) ---------- */
  function renderOrbitModelToCtx(ctx, rect, model, texEntry, yaw, pitch, zoom, frameLo, frameHi, frameLerp, bboxes) {
    var glR = getSharedGl();
    if (!glR.available || !model || !model.frames || !model.frames.length) return;
    var w = Math.max(64, Math.round(rect.w));
    var h = Math.max(64, Math.round(rect.h));
    var bounds = model.bounds && model.bounds.valid ? model.bounds : { center: [0, 0, 0], radius: 0.35 };
    var rad = Math.max(0.05, bounds.radius);
    var halfH = (rad * 1.38) / Math.max(0.15, zoom);
    var halfW = halfH * (w / h);
    var proj = matOrthoRH(halfW, halfH, -rad * 10 - 2, rad * 10 + 2);

    var centerOff = matTranslation(-bounds.center[0], -bounds.center[1], -bounds.center[2]);
    var rotY = matRotationRPY(0, yaw, 0);
    var rotX = matRotationRPY(pitch, 0, 0);
    var world = matRowMul(matRowMul(centerOff, rotY), rotX);

    glR.beginPass(w, h);
    glR.drawModel(model, proj, world, texEntry, [1, 1, 1, 1], frameLo, frameHi, frameLerp, 1.08);

    if (bboxes && bboxes.length) {
      for (var i = 0; i < bboxes.length; i++) {
        var bb = bboxes[i];
        glR.drawBoxWireframe(proj, world, bb.min, bb.max, bb.color);
      }
    }

    ctx.drawImage(glR.canvas, rect.x, rect.y, rect.w, rect.h);
  }

  /* ---------- Studio 3D Backdrop (Bonus & Monster Previews) ---------- */
  function drawStudio3DBackdrop(ctx, cssW, cssH, cx, cy) {
    ctx.fillStyle = "#0b101b";
    ctx.fillRect(0, 0, cssW, cssH);
    var rad = Math.max(120, Math.min(cssW, cssH) * 0.55);
    var grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, rad);
    grad.addColorStop(0, "rgba(56, 130, 210, 0.14)");
    grad.addColorStop(0.6, "rgba(20, 32, 56, 0.08)");
    grad.addColorStop(1, "rgba(8, 12, 21, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.save();
    ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
    ctx.lineWidth = 1;
    var step = 32;
    for (var x = (cx % step); x < cssW; x += step) {
      var sx = Math.round(x) + 0.5;
      ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, cssH); ctx.stroke();
    }
    for (var y = (cy % step); y < cssH; y += step) {
      var sy = Math.round(y) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(cssW, sy); ctx.stroke();
    }
    ctx.restore();
  }

  /* ---------- Resource Preview 1: bonus_res.txt ---------- */
  function renderBonusPreview(ctx, cssW, cssH, entry, bonusFx, state, tSec, assetStore) {
    var iconPaneW = Math.min(168, Math.max(108, Math.round(cssW * 0.26)));
    var modelPane = { x: 16, y: 20, w: Math.max(120, cssW - iconPaneW - 44), h: Math.max(120, cssH - 40) };
    var iconPane = { x: modelPane.x + modelPane.w + 14, y: 20, w: iconPaneW, h: modelPane.h };
    var cx = modelPane.x + modelPane.w * 0.5;
    var cy = modelPane.y + modelPane.h * 0.5;
    drawStudio3DBackdrop(ctx, cssW, cssH, cx, cy);
    if (!entry) return;
    var kUni = Math.min(modelPane.w, modelPane.h) * 0.44 * (state.zoom || 1);

    // Glow FX behind model
    if (bonusFx && bonusFx.loaded) {
      var g1 = bonusFx.glowTex ? assetStore.getTexture(bonusFx.glowTex) : null;
      var g2 = bonusFx.glowTex2 ? assetStore.getTexture(bonusFx.glowTex2) : null;
      var gc = entry.hasGlow ? entry.glow : [1, 1, 1, 0.86];
      var ang = tSec * (bonusFx.rotSpeed || 1);
      if (g1 && g1.ready) {
        var gh = (bonusFx.size || 0.34) * kUni * 2.1;
        var gw = gh * (g1.width / Math.max(1, g1.height));
        var g1Img = assetStore.getTextureCanvas(g1, { r: gc[0], g: gc[1], b: gc[2], lumaAlpha: true });
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        drawImageRotated(ctx, g1Img, cx, cy, gw * 0.5, gh * 0.5, ang, gc[3]);
        if (g2 && g2.ready) {
          var gc2 = entry.hasGlow2 ? entry.glow2 : [gc[0] * 0.72, gc[1] * 0.72, gc[2] * 0.72, gc[3] * 0.55];
          var g2Img = assetStore.getTextureCanvas(g2, { r: gc2[0], g: gc2[1], b: gc2[2], lumaAlpha: true });
          drawImageRotated(ctx, g2Img, cx, cy, gw * 0.52, gh * 0.52, ang + 0.14, gc2[3] != null ? gc2[3] * 0.7 : 0.55);
        }
        ctx.restore();
      }
    }

    // 3D Bonus Model + optional $bbox
    if (entry.modelRel) {
      var mdl = assetStore.getModel(entry.modelRel);
      var mTex = entry.textureRel ? assetStore.getTexture(entry.textureRel) : null;
      var boxes = (state.showBbox && entry.hasBbox)
        ? [{ min: entry.bboxMin, max: entry.bboxMax, color: [0.05, 0.9, 0.25, 1] }]
        : null;
      var autoYaw = state.autoSpin ? (state.yaw + tSec * 0.9) : state.yaw;
      renderOrbitModelToCtx(ctx, modelPane, mdl, mTex, autoYaw, state.pitch, state.zoom, -1, -1, 0, boxes);
    } else {
      ctx.save();
      ctx.strokeStyle = "rgba(148, 163, 184, 0.3)";
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(cx - 64, cy - 42, 128, 84);
      ctx.fillStyle = "#64748b";
      ctx.font = "600 11px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("No $model", cx, cy);
      ctx.restore();
    }

    // Right-side $icon card
    ctx.save();
    ctx.fillStyle = "rgba(15,23,42,0.72)";
    ctx.strokeStyle = "rgba(148,163,184,0.22)";
    ctx.lineWidth = 1;
    ctx.fillRect(iconPane.x, iconPane.y, iconPane.w, iconPane.h);
    ctx.strokeRect(iconPane.x + 0.5, iconPane.y + 0.5, iconPane.w - 1, iconPane.h - 1);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "600 10px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillText("$icon", iconPane.x + iconPane.w * 0.5, iconPane.y + 18);
    if (entry.iconRel) {
      var icTex = assetStore.getTexture(entry.iconRel);
      if (icTex && icTex.ready && icTex.canvas) {
        var maxW = iconPane.w - 24;
        var maxH = iconPane.h - 48;
        var sc = Math.min(1, maxW / icTex.width, maxH / icTex.height);
        var dw = icTex.width * sc;
        var dh = icTex.height * sc;
        var ix = iconPane.x + (iconPane.w - dw) * 0.5;
        var iy = iconPane.y + 28 + (maxH - dh) * 0.5;
        ctx.drawImage(icTex.canvas, ix, iy, dw, dh);
      }
    }
    ctx.restore();
  }

  /* ---------- Resource Preview 2: monster_res.txt ---------- */
  function monsterFrontYaw(entry) {
    if (!entry) return Math.PI;
    var modelStem = entry.modelRel ? stemOf(entry.modelRel).toLowerCase() : "";
    var name = String(entry.name || "").toLowerCase();
    if (modelStem === "cherv" || modelStem === "mummy" || modelStem === "mummy2" ||
        name === "skull" || name === "mummy" || name === "mummy2") {
      return -Math.PI * 0.5;
    }
    return Math.PI;
  }

  function renderMonsterPreview(ctx, cssW, cssH, entry, state, tSec, dt, assetStore) {
    var pane = { x: 18, y: 20, w: Math.max(120, cssW - 36), h: Math.max(120, cssH - 40) };
    var cx = pane.x + pane.w * 0.5;
    var cy = pane.y + pane.h * 0.5;
    drawStudio3DBackdrop(ctx, cssW, cssH, cx, cy);
    if (!entry) return;
    var kUni = Math.min(pane.w, pane.h) * 0.42 * (state.zoom || 1);

    // Advance animation clip if playing (supports AzMmdCodec rangeStart/rangeEnd, forward or reverse)
    var frameLo = -1, frameHi = -1, frameLerp = 0;
    if (state.activeClip && state.activeClip.hasRange !== false) {
      var clip = state.activeClip;
      var rA = clip.rangeStart != null ? clip.rangeStart : (clip.start || 0);
      var rB = clip.rangeEnd != null ? clip.rangeEnd : (clip.end || rA);
      var rev = rB < rA;
      var lo = Math.min(rA, rB);
      var hi = Math.max(rA, rB);
      var span = Math.max(1, hi - lo + 1);
      var fps = Math.max(1, clip.fps || 10) * (entry.animSpeedScale || 1);
      state.animTime = (state.animTime || 0) + dt;
      var phase = (state.animTime * fps) % span;
      var step0 = Math.floor(phase);
      frameLerp = phase - step0;
      var step1 = (step0 + 1) % span;
      var f0 = rev ? (hi - step0) : (lo + step0);
      var f1 = rev ? (hi - step1) : (lo + step1);
      frameLo = Math.max(0, f0 - 1);
      frameHi = Math.max(0, f1 - 1);
    }

    // Die blast burst physics
    if (state.dieBurstPending) {
      state.dieBurstPending = false;
      var db = entry.dieBlast || {};
      var cnt = db.loaded ? Math.max(1, db.count) : 20;
      var spd = (db.loaded ? db.speed : 0.5) * kUni * 1.1;
      var life = clamp(2.4 / Math.max(0.08, db.loaded ? db.disappSpeed : 2.0), 0.2, 4.0);
      var drawHalfBase = Math.max(4, (db.loaded ? db.size : 0.4) * kUni * 0.25);
      state.particles = [];
      state.dieClock = 0;
      state.dieMaxLife = life;
      for (var pi = 0; pi < cnt; pi++) {
        var ang = (Math.PI * 2 * pi) / cnt + tSec * 0.65;
        var rnd = 0.45 + 0.55 * ((Math.sin(pi * 12.9898 + tSec) * 43758.5453) % 1 + 1) * 0.5;
        state.particles.push({
          x: cx, y: cy,
          vx: Math.cos(ang) * spd * rnd,
          vy: Math.sin(ang) * spd * rnd,
          age: 0, life: life,
          half: drawHalfBase * (0.72 + 0.28 * (pi % 5) / 5),
          useTex2: (pi % 2) === 0
        });
      }
      state.dieActive = true;
    }

    if (state.dieActive) {
      state.dieClock += dt;
      for (var p2 = 0; p2 < state.particles.length; p2++) {
        var pt = state.particles[p2];
        pt.age += dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
      }
      if (state.dieClock > state.dieMaxLife + 0.25) {
        state.dieActive = false;
        state.particles = [];
      }
    }

    if (!state.dieActive && entry.modelRel) {
      var mdl = assetStore.getModel(entry.modelRel);
      var texPath = state.hardTex ? (entry.texHard || entry.texEasy) : (entry.texEasy || entry.texHard);
      var mTex = texPath ? assetStore.getTexture(texPath) : null;
      var boxes = [];
      if (state.showBbox && entry.hasBbox) boxes.push({ min: entry.bboxMin, max: entry.bboxMax, color: [0.05, 0.88, 0.22, 1] });
      if (state.showBbox2 && entry.hasBbox2) boxes.push({ min: entry.bbox2Min, max: entry.bbox2Max, color: [0.32, 0.62, 1.0, 1] });
      if (state.showObjBbox && entry.hasObjBbox) boxes.push({ min: entry.objBboxMin, max: entry.objBboxMax, color: [0.78, 0.36, 1.0, 1] });
      var totalYaw = monsterFrontYaw(entry) + (state.yaw || 0);
      renderOrbitModelToCtx(ctx, pane, mdl, mTex, totalYaw, state.pitch, state.zoom, frameLo, frameHi, frameLerp, boxes);
    } else if (!state.dieActive) {
      ctx.save();
      ctx.strokeStyle = "rgba(148, 163, 184, 0.3)";
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(cx - 64, cy - 42, 128, 84);
      ctx.fillStyle = "#64748b";
      ctx.font = "600 11px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("No $model", cx, cy);
      ctx.restore();
    }

    if (state.dieActive && state.particles.length) {
      var db2 = entry.dieBlast || {};
      var t1 = db2.texture ? assetStore.getTexture(db2.texture) : null;
      var t2 = db2.texture2 ? assetStore.getTexture(db2.texture2) : null;
      var pCol = (state.hardTex && entry.hasPartColorHard) ? entry.partColorHard : entry.partColor;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (var p3 = 0; p3 < state.particles.length; p3++) {
        var q = state.particles[p3];
        var u = clamp(q.age / Math.max(0.01, q.life), 0, 1);
        var half = q.half * (1 + 0.25 * (1 - u));
        var texPick = (q.useTex2 && t2 && t2.ready) ? t2 : t1;
        ctx.globalAlpha = 1 - u;
        if (texPick && texPick.ready) {
          var pImg = assetStore.getTextureCanvas(texPick, { r: pCol[0], g: pCol[1], b: pCol[2], lumaAlpha: true });
          ctx.drawImage(pImg, q.x - half, q.y - half, half * 2, half * 2);
        } else {
          ctx.fillStyle = "rgb(" + Math.round(pCol[0] * 255) + "," + Math.round(pCol[1] * 255) + "," + Math.round(pCol[2] * 255) + ")";
          ctx.fillRect(q.x - half, q.y - half, half * 2, half * 2);
        }
      }
      ctx.restore();
    }
  }

  /* ---------- Resource Preview 3: castles_list.txt ---------- */
  function renderCastleResPreview(ctx, cssW, cssH, entry, assetStore, opts) {
    opts = opts || {};
    ctx.fillStyle = "#0b101b";
    ctx.fillRect(0, 0, cssW, cssH);
    var scale = Math.min(cssW / GAME_W, cssH / GAME_H);
    var areaW = GAME_W * scale;
    var areaH = GAME_H * scale;
    var areaX = Math.floor((cssW - areaW) * 0.5);
    var areaY = Math.floor((cssH - areaH) * 0.5);
    drawGameAreaBackground(ctx, areaX, areaY, areaW, areaH);
    var hitBoxes = [];
    var activeHandles = [];
    if (!entry) return { areaX: areaX, areaY: areaY, areaW: areaW, areaH: areaH, scale: scale, hitBoxes: hitBoxes, activeHandles: activeHandles };

    ctx.save();
    ctx.beginPath();
    ctx.rect(areaX, areaY, areaW, areaH);
    ctx.clip();

    // Subtle tinted aura using castle $color
    var col = entry.color || [1, 1, 1, 1];
    var grad = ctx.createRadialGradient(
      areaX + areaW * 0.5, areaY + areaH * 0.35, 10,
      areaX + areaW * 0.5, areaY + areaH * 0.35, areaW * 0.55
    );
    grad.addColorStop(0, "rgba(" + Math.round(col[0] * 255) + "," + Math.round(col[1] * 255) + "," + Math.round(col[2] * 255) + ",0.16)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(areaX, areaY, areaW, areaH);

    for (var i = 0; i < entry.images.length; i++) {
      var img = entry.images[i];
      var tex = img.textureRel ? assetStore.getTexture(img.textureRel) : null;
      var sx = Math.floor(areaX + img.pos[0] * scale);
      var sy = Math.floor(areaY + (GAME_H - img.pos[1]) * scale);
      var sw = Math.max(16 * scale, img.size[0] * scale);
      var sh = Math.max(16 * scale, img.size[1] * scale);
      if (tex && tex.ready && tex.canvas && sw > 0 && sh > 0) {
        drawImageFlipped(ctx, tex.canvas, sx, sy, sw, sh, img.horzFlip, img.vertFlip);
      } else {
        drawDesignPlaceholder(ctx, sx, sy, sw, sh, img.textureRel ? baseName(img.textureRel) : ("$image #" + i));
      }
      hitBoxes.push({
        index: i,
        x: sx, y: sy, w: sw, h: sh,
        label: img.textureRel ? baseName(img.textureRel) : ("image #" + i)
      });
    }
    ctx.restore();

    drawGameAreaGrid(ctx, areaX, areaY, scale, opts.showGrid ? (opts.gridStep || 50) : 0);

    // Optional all-bounds outlines
    if (opts.showBounds) {
      ctx.save();
      ctx.strokeStyle = "rgba(148, 163, 184, 0.45)";
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1;
      for (var bi = 0; bi < hitBoxes.length; bi++) {
        var b = hitBoxes[bi];
        ctx.strokeRect(b.x + 0.5, b.y + 0.5, Math.max(1, b.w - 1), Math.max(1, b.h - 1));
      }
      ctx.restore();
    }

    // Active castle image selection outline + 8 resize handles
    var selIdx = opts.selectedImgIdx != null ? opts.selectedImgIdx : -1;
    if (selIdx >= 0 && selIdx < hitBoxes.length) {
      var sb = hitBoxes[selIdx];
      ctx.save();
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sb.x + 0.5, sb.y + 0.5, Math.max(1, sb.w - 1), Math.max(1, sb.h - 1));
      var lbl = "IMG #" + selIdx + ": " + sb.label;
      ctx.font = "600 10px 'JetBrains Mono', monospace";
      var tw = ctx.measureText(lbl).width + 10;
      var ly = sb.y - 17 >= 4 ? (sb.y - 17) : (sb.y + 3);
      ctx.fillStyle = "rgba(8, 17, 32, 0.9)";
      ctx.fillRect(sb.x, ly, tw, 15);
      ctx.fillStyle = "#bae6fd";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(lbl, sb.x + 5, ly + 8);

      var pts = getHandlePoints(sb);
      for (var hi = 0; hi < pts.length; hi++) {
        var pt = pts[hi];
        activeHandles.push(pt);
        ctx.fillStyle = "#f0f9ff";
        ctx.strokeStyle = "#0284c7";
        ctx.lineWidth = 1.5;
        ctx.fillRect(pt.x - 4, pt.y - 4, 8, 8);
        ctx.strokeRect(pt.x - 4, pt.y - 4, 8, 8);
      }
      ctx.restore();
    }

    if (opts.hudText) {
      ctx.save();
      ctx.font = "600 10.5px 'JetBrains Mono', monospace";
      var htw = ctx.measureText(opts.hudText).width + 14;
      var hxP = clamp((opts.hudX || 0) + 14, 6, Math.max(6, cssW - htw - 6));
      var hyP = clamp((opts.hudY || 0) + 14, 6, Math.max(6, cssH - 26));
      ctx.fillStyle = "rgba(10, 18, 34, 0.94)";
      ctx.strokeStyle = "rgba(56, 189, 248, 0.65)";
      ctx.lineWidth = 1;
      ctx.fillRect(hxP, hyP, htw, 20);
      ctx.strokeRect(hxP + 0.5, hyP + 0.5, htw - 1, 19);
      ctx.fillStyle = "#e0f2fe";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(opts.hudText, hxP + 7, hyP + 10);
      ctx.restore();
    }

    return { areaX: areaX, areaY: areaY, areaW: areaW, areaH: areaH, scale: scale, hitBoxes: hitBoxes, activeHandles: activeHandles };
  }

  /* ---------- Mini Thumbnails for Resource Lists (3D Models & Castles) ---------- */
  function renderEntryThumbnail(canvas, kind, entry, opts, assetStore) {
    if (!canvas || !entry || !assetStore) return true;
    opts = opts || {};
    var w = canvas.width || 60;
    var h = canvas.height || 60;
    var ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);

    // Subtle dark radial vignette
    var grad = ctx.createRadialGradient(w * 0.5, h * 0.5, 2, w * 0.5, h * 0.5, Math.max(w, h) * 0.65);
    grad.addColorStop(0, "#17233a");
    grad.addColorStop(1, "#090e18");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    if (kind === "bonuses" || kind === "monsters") {
      var texPath = kind === "monsters"
        ? (opts.hardTex ? (entry.texHard || entry.texEasy) : (entry.texEasy || entry.texHard))
        : (entry.textureRel || "");
      var tex = texPath ? assetStore.getTexture(texPath) : null;
      var mdl = entry.modelRel ? assetStore.getModel(entry.modelRel) : null;

      // Subtle glow tint behind bonus thumbnail
      if (kind === "bonuses" && entry.hasGlow) {
        var gc = entry.glow;
        var g2 = ctx.createRadialGradient(w * 0.5, h * 0.5, 1, w * 0.5, h * 0.5, w * 0.46);
        g2.addColorStop(0, "rgba(" + Math.round(gc[0] * 255) + "," + Math.round(gc[1] * 255) + "," + Math.round(gc[2] * 255) + ",0.35)");
        g2.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g2;
        ctx.fillRect(0, 0, w, h);
      }

      if (mdl) {
        var yaw = kind === "monsters" ? (monsterFrontYaw(entry) + 0.28) : 0.55;
        var pitch = kind === "monsters" ? 0.20 : 0.28;
        renderOrbitModelToCtx(ctx, { x: 0, y: 0, w: w, h: h }, mdl, tex, yaw, pitch, 1.08, -1, -1, 0, null);
        return !tex || tex.ready || tex.failed;
      }

      // Fallback to $icon if bonus has no 3D model
      if (kind === "bonuses" && entry.iconRel) {
        var ic = assetStore.getTexture(entry.iconRel);
        if (ic && ic.ready && ic.canvas) {
          var sc = Math.min((w - 8) / ic.width, (h - 8) / ic.height);
          var dw = ic.width * sc, dh = ic.height * sc;
          ctx.drawImage(ic.canvas, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
          return true;
        }
        return !ic || ic.failed;
      }
      return true;
    }

    if (kind === "castles") {
      var imgs = entry.images || [];
      if (!imgs.length) return true;
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (var i = 0; i < imgs.length; i++) {
        var im = imgs[i];
        var sx = im.pos[0];
        var sy = GAME_H - im.pos[1];
        var ex = sx + im.size[0];
        var ey = sy + im.size[1];
        if (sx < minX) minX = sx;
        if (sy < minY) minY = sy;
        if (ex > maxX) maxX = ex;
        if (ey > maxY) maxY = ey;
      }
      var bw = Math.max(1, maxX - minX);
      var bh = Math.max(1, maxY - minY);
      var pad = 4;
      var scale = Math.min((w - pad * 2) / bw, (h - pad * 2) / bh);
      var ox = (w - bw * scale) * 0.5 - minX * scale;
      var oy = (h - bh * scale) * 0.5 - minY * scale;

      // Subtle castle color glow
      if (entry.color) {
        var cc = entry.color;
        var cg = ctx.createRadialGradient(w * 0.5, h * 0.5, 2, w * 0.5, h * 0.5, Math.max(w, h) * 0.55);
        cg.addColorStop(0, "rgba(" + Math.round(cc[0] * 255) + "," + Math.round(cc[1] * 255) + "," + Math.round(cc[2] * 255) + ",0.28)");
        cg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = cg;
        ctx.fillRect(0, 0, w, h);
      }

      var allReady = true;
      for (var j = 0; j < imgs.length; j++) {
        var im2 = imgs[j];
        var t2 = assetStore.getTexture(im2.textureRel);
        if (t2 && t2.ready && t2.canvas) {
          var dx = ox + im2.pos[0] * scale;
          var dy = oy + (GAME_H - im2.pos[1]) * scale;
          drawImageFlipped(ctx, t2.canvas, dx, dy, im2.size[0] * scale, im2.size[1] * scale, im2.horzFlip, im2.vertFlip);
        } else if (t2 && !t2.failed) {
          allReady = false;
        }
      }
      return allReady;
    }

    return true;
  }

  win.AzMenuRender = {
    GAME_W: GAME_W,
    GAME_H: GAME_H,
    MENU_FOCAL: MENU_FOCAL,
    MENU_NEAR_Z: MENU_NEAR_Z,
    createAssetStore: createAssetStore,
    createMenuPreviewSession: createMenuPreviewSession,
    renderBonusPreview: renderBonusPreview,
    renderMonsterPreview: renderMonsterPreview,
    renderCastleResPreview: renderCastleResPreview,
    renderEntryThumbnail: renderEntryThumbnail,
    monsterFrontYaw: monsterFrontYaw
  };
})(window);
