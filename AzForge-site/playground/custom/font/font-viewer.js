/* ==========================================================================
 * AzForge Studio — Bitmap Font Workshop (custom/font/font-viewer.js)
 *
 * Text-based custom editor for Azangara font scripts ($textures/$chars_data).
 * Features:
 *   - Engine-exact Y-up bottom-baseline preview (fixes inverted offs.y & space)
 *   - Interactive Texture Atlas editor (move, 8-handle resize, Shift+drag box)
 *   - Split / Preview / Atlas view modes + seamless Visual <-> Code switching
 *   - Full 256-glyph CP1251 table, Alpha Auto-Trim, Uniform Grid generator
 *   - Zero-hardcode texture resolution from resmod/ -> MEMFS (.tga/.png/.jpg)
 *   - 40-step Undo/Redo, comment-preserving serialization, Ctrl+S manual save
 * ========================================================================== */
(function (win) {
  "use strict";

  var MAX_UNDO = 40;

  function T(ru, en) {
    return (win.AF && typeof win.AF.t === "function") ? win.AF.t(ru, en) : en;
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function normRel(p) {
    return String(p || "").replace(/\\/g, "/").replace(/^\/+/, "").trim();
  }

  function baseName(p) {
    var s = normRel(p);
    var idx = s.lastIndexOf("/");
    return idx === -1 ? s : s.slice(idx + 1);
  }

  function extOf(p) {
    var b = baseName(p).toLowerCase();
    var d = b.lastIndexOf(".");
    return d === -1 ? "" : b.slice(d);
  }

  /* ---------- Crisp SVG Icons ---------- */
  var ICONS = {
    undo:     '<path d="M4.5 7.5H10a3.5 3.5 0 1 1 0 7H7"/><polyline points="7 4.5 4 7.5 7 10.5"/>',
    redo:     '<path d="M11.5 7.5H6a3.5 3.5 0 1 0 0 7h3"/><polyline points="9 4.5 12 7.5 9 10.5"/>',
    zoomIn:   '<circle cx="7.2" cy="7.2" r="4.6"/><line x1="10.7" y1="10.7" x2="14" y2="14"/><line x1="7.2" y1="5.2" x2="7.2" y2="9.2"/><line x1="5.2" y1="7.2" x2="9.2" y2="7.2"/>',
    zoomOut:  '<circle cx="7.2" cy="7.2" r="4.6"/><line x1="10.7" y1="10.7" x2="14" y2="14"/><line x1="5.2" y1="7.2" x2="9.2" y2="7.2"/>',
    fit:      '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>',
    baseline: '<line x1="2" y1="12" x2="14" y2="12" stroke-dasharray="2.2 1.8"/><path d="M4.5 9.5L8 3l3.5 6.5M5.8 7.5h4.4"/>',
    boxes:    '<rect x="2.5" y="3" width="4.5" height="10" rx="0.8"/><rect x="9" y="5" width="4.5" height="8" rx="0.8"/>',
    shadow:   '<rect x="5" y="5" width="8" height="8" rx="1.2" opacity="0.4"/><rect x="2.5" y="2.5" width="8" height="8" rx="1.2"/>',
    move:     '<path d="M8 2v12M2 8h12M6 4l2-2 2 2M6 12l2 2 2-2M4 6L2 8l2 2M12 6l2 2-2 2"/>',
    code:     '<polyline points="5.5 4.5 2 8 5.5 11.5"/><polyline points="10.5 4.5 14 8 10.5 11.5"/><line x1="9" y1="3" x2="7" y2="13"/>',
    trim:     '<path d="M4.5 2v9.5H14M2 4.5h9.5V14"/>',
    focus:    '<circle cx="8" cy="8" r="3"/><path d="M8 1.8v2.4M8 11.8v2.4M1.8 8h2.4M11.8 8h2.4"/>',
    railL:    '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><line x1="6" y1="2.5" x2="6" y2="13.5"/>',
    railR:    '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><line x1="10" y1="2.5" x2="10" y2="13.5"/>',
    ext:      '<path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5M12 9v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h4"/>'
  };

  function fvIcon(name, sz) {
    var d = ICONS[name] || "";
    var s = sz || 14;
    return '<svg class="azce-svg" width="' + s + '" height="' + s + '" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
  }

  /* ---------- Zero-Hardcode Texture Resolver & Decoder ---------- */
  function readAssetBytes(relPath) {
    var clean = normRel(relPath);
    if (!clean) return null;
    var low = clean.toLowerCase();
    var bn = baseName(clean).toLowerCase();

    // 1. Active project files (resmod/ first, then any matching suffix)
    if (win.AzIdeFs && typeof win.AzIdeFs.listFiles === "function" && win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
      var pFiles = win.AzIdeFs.listFiles();
      var stemHit = null;
      for (var i = 0; i < pFiles.length; i++) {
        var f = pFiles[i];
        if (!f || f.kind !== "binary") continue;
        var fp = normRel(f.path);
        var fpLow = fp.toLowerCase();
        if (fpLow === low || fpLow.endsWith("/" + low)) {
          var rec = win.AzIdeFs.getFile(f.path);
          if (rec && rec.content) {
            return { bytes: new Uint8Array(rec.content), source: "resmod", resolvedPath: fp };
          }
        } else if (!stemHit && baseName(fpLow) === bn) {
          stemHit = f;
        }
      }
      if (stemHit) {
        var sRec = win.AzIdeFs.getFile(stemHit.path);
        if (sRec && sRec.content) {
          return { bytes: new Uint8Array(sRec.content), source: "resmod", resolvedPath: normRel(stemHit.path) };
        }
      }
    }

    // 2. Live Game MEMFS
    if (win.AzGameFs) {
      if (typeof win.AzGameFs.exists === "function" && win.AzGameFs.exists(clean)) {
        var gRec = win.AzGameFs.readFile(clean);
        if (gRec && gRec.bytes) return { bytes: gRec.bytes, source: "memfs", resolvedPath: gRec.rel || clean };
      }
      if (typeof win.AzGameFs.exists === "function" && win.AzGameFs.exists(low)) {
        var gRecL = win.AzGameFs.readFile(low);
        if (gRecL && gRecL.bytes) return { bytes: gRecL.bytes, source: "memfs", resolvedPath: gRecL.rel || low };
      }
      if (typeof win.AzGameFs.listFiles === "function") {
        var gFiles = win.AzGameFs.listFiles();
        var gStem = null;
        for (var j = 0; j < gFiles.length; j++) {
          var gf = normRel(gFiles[j]);
          var gfLow = gf.toLowerCase();
          if (gfLow === low || gfLow.endsWith("/" + low)) {
            var gr = win.AzGameFs.readFile(gf);
            if (gr && gr.bytes) return { bytes: gr.bytes, source: "memfs", resolvedPath: gr.rel || gf };
          } else if (!gStem && baseName(gfLow) === bn) {
            gStem = gf;
          }
        }
        if (gStem) {
          var gr2 = win.AzGameFs.readFile(gStem);
          if (gr2 && gr2.bytes) return { bytes: gr2.bytes, source: "memfs", resolvedPath: gr2.rel || gStem };
        }
      }
    }

    return null;
  }

  function decodeTextureBytes(u8, path) {
    var ext = extOf(path);
    if (ext === ".tga" && win.AzTextureCodec && typeof win.AzTextureCodec.decodeTga === "function") {
      try {
        var tga = win.AzTextureCodec.decodeTga(u8);
        var pix = tga && (tga.rgba || tga.pixels);
        if (tga && pix && tga.width > 0 && tga.height > 0) {
          var c = document.createElement("canvas");
          c.width = tga.width;
          c.height = tga.height;
          var ctx = c.getContext("2d");
          var imgData = ctx.createImageData(tga.width, tga.height);
          imgData.data.set(pix);
          ctx.putImageData(imgData, 0, 0);
          return Promise.resolve({
            canvas: c,
            rgba: new Uint8ClampedArray(imgData.data),
            width: tga.width,
            height: tga.height
          });
        }
      } catch (_) {}
      return Promise.resolve(null);
    }

    return new Promise(function (resolve) {
      var mime = ext === ".png" ? "image/png"
        : (ext === ".jpg" || ext === ".jpeg") ? "image/jpeg"
        : ext === ".bmp" ? "image/bmp"
        : ext === ".webp" ? "image/webp"
        : "application/octet-stream";
      var url = URL.createObjectURL(new Blob([u8], { type: mime }));
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth || img.width || 0;
        var h = img.naturalHeight || img.height || 0;
        URL.revokeObjectURL(url);
        if (w <= 0 || h <= 0) { resolve(null); return; }
        var c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        var ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0);
        var rgba = null;
        try { rgba = ctx.getImageData(0, 0, w, h).data; } catch (_) {}
        resolve({ canvas: c, rgba: rgba, width: w, height: h });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    });
  }

  /* ---------- Register Font Workshop Custom Editor ---------- */
  function registerEditor() {
    if (!win.AzCustomEditors || !win.AzFontCodec || !win.AzFontCanvas) return;
    var codec = win.AzFontCodec;
    var canvasLib = win.AzFontCanvas;

    win.AzCustomEditors.register({
      id: "font-viewer",
      kind: "text",
      priority: 70,
      fullWidth: true,
      labelRu: "Редактор шрифта",
      labelEn: "Font Workshop",
      match: function (ctx) {
        if (!ctx || ctx.kind !== "text") return false;
        if (ctx.textKind && ctx.textKind.kind === "font") return true;
        if (typeof ctx.text === "string" && win.AzCustomEditors.detectTextKind) {
          return win.AzCustomEditors.detectTextKind(ctx.path || "", ctx.text).kind === "font";
        }
        return false;
      },
      render: function (box, ctx) {
        var disposed = false;
        var baseOriginalText = String(ctx.text || "");
        var font = codec.parseFontScript(baseOriginalText);

        var st = {
          viewMode: "split", // "preview" | "atlas" | "split"
          charset: "cp1251", // "cp1251" | "cp1252"
          selectedCode: pickInitialCode(font),
          glyphFilter: "active", // "active" | "all" | "cyr" | "empty"
          glyphSearch: "",
          previewText: codec.suggestPreviewText(font),
          scale: 1.0,
          color: "#ffffff",
          align: "left",
          fixedWidth: 0,
          parseDollarSpacers: true,
          dirty: !!ctx.dirty,
          leftOpen: true,
          rightOpen: true,
          isWide: true,
          pages: [], // parallel to font.textures: { path, resolvedPath, source, width, height, canvas, rgba, status }
          loadSeq: 0,
          undoStack: [],
          redoStack: [],
          gridCols: 16,
          gridRows: 16,
          gridStart: 0,
          gridOpen: false,
          addCharOpen: false,
          lastLayout: null,
          hoverPixelText: "",
          didAutoFitW: 0
        };

        function pickInitialCode(f) {
          var pref = [65, 81, 48, 97, 192, 33];
          for (var i = 0; i < pref.length; i++) {
            var g = f.glyphs[pref[i]];
            if (g && !codec.isPlaceholderGlyph(g)) return pref[i];
          }
          if (f.stats && f.stats.activeCodes.length) return f.stats.activeCodes[0];
          return 65;
        }

        function snapshotFontState() {
          var gs = new Array(256);
          for (var c = 0; c < 256; c++) {
            gs[c] = font.glyphs[c] ? codec.cloneGlyph(font.glyphs[c]) : null;
          }
          var ts = font.textures.map(function (t) { return { index: t.index, path: t.path, line: t.line, span: t.span }; });
          return { glyphs: gs, textures: ts, selectedCode: st.selectedCode };
        }

        function restoreFontState(snap) {
          if (!snap) return;
          var texChanged = snap.textures.length !== font.textures.length ||
            snap.textures.some(function (t, idx) { return !font.textures[idx] || font.textures[idx].path !== t.path; });
          font.glyphs = snap.glyphs.map(function (g) { return g ? codec.cloneGlyph(g) : null; });
          font.textures = snap.textures.map(function (t) { return { index: t.index, path: t.path, line: t.line, span: t.span }; });
          codec.recomputeStats(font);
          if (snap.selectedCode != null) st.selectedCode = snap.selectedCode;
          pushTextToHost();
          if (texChanged) loadAllTextures();
          refreshAllUi();
        }

        function pushUndo() {
          st.undoStack.push(snapshotFontState());
          if (st.undoStack.length > MAX_UNDO) st.undoStack.shift();
          st.redoStack = [];
          syncUndoButtons();
        }

        function doUndo() {
          if (!st.undoStack.length) return;
          st.redoStack.push(snapshotFontState());
          restoreFontState(st.undoStack.pop());
          syncUndoButtons();
        }

        function doRedo() {
          if (!st.redoStack.length) return;
          st.undoStack.push(snapshotFontState());
          restoreFontState(st.redoStack.pop());
          syncUndoButtons();
        }

        function pushTextToHost() {
          var nextText = codec.serializeFontScript(font, baseOriginalText, st.charset);
          if (typeof ctx.setText === "function") ctx.setText(nextText);
          updateHeaderStats();
        }

        function doSave() {
          if (typeof ctx.saveText !== "function") return;
          Promise.resolve(ctx.saveText()).then(function (ok) {
            if (ok && !disposed && typeof ctx.getText === "function") {
              baseOriginalText = String(ctx.getText() || "");
            }
          });
        }

        function createOrActivateChar(code, opts) {
          opts = opts || {};
          code = Math.max(0, Math.min(255, code | 0));
          var existing = font.glyphs[code];
          var wasExisting = !!existing;
          var wasPlaceholder = !existing || codec.isPlaceholderGlyph(existing);
          var defSz = codec.defaultNewGlyphSize(font);
          var tid = opts.texId != null ? Math.max(0, Math.min(Math.max(0, font.textures.length - 1), opts.texId | 0))
            : (atlasCtrl ? atlasCtrl.view.activeTexId : 0);
          var pg = st.pages[tid];
          var maxW = (pg && pg.width) || 256;
          var maxH = (pg && pg.height) || 256;
          var w = Math.max(1, Math.min(maxW, opts.w > 0 ? opts.w : defSz.w));
          var h = Math.max(1, Math.min(maxH, opts.h > 0 ? opts.h : defSz.h));

          if (wasExisting && !wasPlaceholder && !opts.forceOverwrite) {
            selectCode(code, true);
            if (atlasCtrl) {
              atlasCtrl.focusGlyph(existing);
              renderAtlasPageTabs();
              syncZoomReadout();
              scheduleDraw();
            }
            if (ctx.onNotify) {
              ctx.onNotify(
                T("Символ уже есть", "Glyph already active"),
                "$code " + code + " (" + codec.codeLabel(code, st.charset) + ")",
                "info"
              );
            }
            return;
          }

          pushUndo();
          var g = existing ? codec.cloneGlyph(existing) : codec.createEmptyGlyph(code);
          g.code = code;
          g.texId = tid;
          g.x = opts.x != null ? opts.x : 0;
          g.y = opts.y != null ? opts.y : 0;
          g.w = w;
          g.h = h;
          g.offsX = opts.offsX != null ? opts.offsX : (code === 32 ? 16 : 0);
          g.offsY = opts.offsY != null ? opts.offsY : 0;
          font.glyphs[code] = g;
          codec.recomputeStats(font);
          pushTextToHost();

          st.selectedCode = code;
          if (st.glyphFilter === "empty") st.glyphFilter = "active";
          if (atlasCtrl) {
            atlasCtrl.view.activeTexId = tid;
            atlasCtrl.focusGlyph(g);
            renderAtlasPageTabs();
            syncZoomReadout();
          }
          renderGlyphGrid();
          renderGlyphCard();
          scheduleDraw();

          if (ctx.onNotify) {
            ctx.onNotify(
              wasExisting ? T("Активирован $char", "Activated $char") : T("Добавлен $char", "Added $char"),
              "$code " + code + " (" + codec.codeLabel(code, st.charset) + ") · " + codec.fmtNum(w) + "×" + codec.fmtNum(h),
              "ok"
            );
          }
        }

        function deleteCharBlock(code) {
          code = Math.max(0, Math.min(255, code | 0));
          if (!font.glyphs[code]) return;
          pushUndo();
          font.glyphs[code] = null;
          codec.recomputeStats(font);
          pushTextToHost();
          renderGlyphGrid();
          renderGlyphCard();
          scheduleDraw();
          if (ctx.onNotify) {
            ctx.onNotify(T("Удалён блок $char", "Removed $char block"), "$code " + code, "info");
          }
        }

        var root = document.createElement("div");
        root.className = "azce-root azfv-root";
        box.innerHTML = "";
        box.appendChild(root);

        var previewCtrl = null;
        var atlasCtrl = null;
        var rafId = 0;
        var resizeObs = null;

        function scheduleDraw() {
          if (disposed || rafId) return;
          rafId = win.requestAnimationFrame(function () {
            rafId = 0;
            if (disposed) return;
            drawAllCanvases();
          });
        }

        function currentLayoutOpts() {
          return {
            scale: st.scale,
            align: st.align,
            fixedWidth: st.fixedWidth,
            charset: st.charset,
            parseDollarSpacers: st.parseDollarSpacers
          };
        }

        function drawAllCanvases() {
          if (previewCtrl && st.viewMode !== "atlas") {
            st.lastLayout = previewCtrl.render(font, st.pages, st.previewText, currentLayoutOpts(), st.selectedCode);
            updatePreviewDiagnostics();
          }
          if (atlasCtrl && st.viewMode !== "preview") {
            atlasCtrl.render(font, st.pages, st.selectedCode, st.charset);
          }
          drawMiniGlyph();
        }

        function drawMiniGlyph() {
          var mc = root.querySelector("#azfvMiniCanvas");
          if (!mc) return;
          var g = font.glyphs[st.selectedCode];
          var pg = g ? st.pages[g.texId] : null;
          canvasLib.renderGlyphMiniCanvas(mc, pg, g, st.color);
        }

        function loadAllTextures() {
          var seq = ++st.loadSeq;
          var count = font.textures.length;
          st.pages = new Array(count);
          for (var i = 0; i < count; i++) {
            st.pages[i] = {
              index: i,
              path: font.textures[i].path,
              resolvedPath: "",
              source: "",
              width: 256,
              height: 256,
              canvas: null,
              rgba: null,
              status: "loading"
            };
          }
          renderAtlasPageTabs();
          renderTexturesCard();

          var jobs = font.textures.map(function (t, idx) {
            var found = readAssetBytes(t.path);
            if (!found) {
              st.pages[idx].status = "missing";
              return Promise.resolve();
            }
            st.pages[idx].source = found.source;
            st.pages[idx].resolvedPath = found.resolvedPath;
            return decodeTextureBytes(found.bytes, found.resolvedPath || t.path).then(function (dec) {
              if (disposed || seq !== st.loadSeq) return;
              if (!dec) {
                st.pages[idx].status = "error";
                return;
              }
              st.pages[idx].canvas = dec.canvas;
              st.pages[idx].rgba = dec.rgba;
              st.pages[idx].width = dec.width;
              st.pages[idx].height = dec.height;
              st.pages[idx].status = "ok";
            });
          });

          Promise.all(jobs).then(function () {
            if (disposed || seq !== st.loadSeq) return;
            renderAtlasPageTabs();
            renderTexturesCard();
            renderGlyphGrid();
            if (atlasCtrl) atlasCtrl.fitToView(st.pages);
            if (previewCtrl) previewCtrl.fitToView(font, st.previewText, currentLayoutOpts());
            syncZoomReadout();
            scheduleDraw();
          });
        }

        /* ---------- Build Shell DOM ---------- */
        function buildShell() {
          if (previewCtrl) { previewCtrl.dispose(); previewCtrl = null; }
          if (atlasCtrl) { atlasCtrl.dispose(); atlasCtrl = null; }

          var isMemfs = ctx.source === "memfs";
          var dispPath = isMemfs ? ("/" + normRel(ctx.path)) : normRel(ctx.path);
          var pillSrc = isMemfs
            ? '<span class="azce-pill is-memfs">MEMFS</span>'
            : '<span class="azce-pill is-proj">' + esc(T("Проект", "Project")) + "</span>";

          root.innerHTML =
            '<div class="azce-head">' +
              '<div class="azce-head-meta">' +
                pillSrc +
                '<span class="azce-pill is-fmt">FONT</span>' +
                '<span class="azce-path" title="' + esc(dispPath) + '">' + esc(dispPath) + "</span>" +
                '<span class="azfv-head-sep" aria-hidden="true">·</span>' +
                '<span class="azce-sub" id="azfvHeadStats"></span>' +
              "</div>" +
              '<div class="azce-head-actions">' +
                '<div class="azce-tabs azfv-code-switch" role="tablist">' +
                  '<button type="button" class="azce-tab is-active" data-fv-view="visual">' + esc(T("Визуал", "Visual")) + "</button>" +
                  '<button type="button" class="azce-tab" id="azfvBtnCode" data-fv-view="code">' + fvIcon("code", 13) + "<span>" + esc(T("Код", "Code")) + "</span></button>" +
                "</div>" +
                '<button type="button" class="azce-btn is-primary" id="azfvBtnSave" disabled>' + esc(T("Сохранить", "Save")) + "</button>" +
                (ctx.onReload ? '<button type="button" class="azce-btn is-icon" id="azfvBtnReload" title="' + esc(T("Перечитать", "Reload")) + '">↻</button>' : "") +
                (ctx.onCopyToResmod ? '<button type="button" class="azce-btn" id="azfvBtnResmod"' + (ctx.hasProject ? "" : " disabled") + ' title="' + esc(T("Копировать в resmod/ проекта", "Copy to project resmod/")) + '">→ resmod/</button>' : "") +
                (ctx.onRevert ? '<button type="button" class="azce-btn" id="azfvBtnRevert"' + (ctx.hasOriginal ? "" : " disabled") + ' title="' + esc(T("Откатить к оригиналу", "Revert to original")) + '">↩ ' + esc(T("Откат", "Revert")) + "</button>" : "") +
                (ctx.onDownload ? '<button type="button" class="azce-btn is-icon" id="azfvBtnDownload" title="' + esc(T("Скачать", "Download")) + '">↓</button>' : "") +
              "</div>" +
            "</div>" +

            '<div class="azce-toolbar azfv-toolbar">' +
              '<button type="button" class="azce-btn is-icon azfv-rail-tog" id="azfvTogLeft" title="' + esc(T("Таблица символов", "Glyph table")) + '">' + fvIcon("railL", 14) + "</button>" +
              '<div class="azce-tabs" role="tablist">' +
                '<button type="button" class="azce-tab" data-fmode="preview">' + esc(T("Превью", "Preview")) + "</button>" +
                '<button type="button" class="azce-tab" data-fmode="atlas">' + esc(T("Атлас", "Atlas")) + "</button>" +
                '<button type="button" class="azce-tab" data-fmode="split">' + esc(T("Сплит", "Split")) + "</button>" +
              "</div>" +
              '<span class="azce-sep"></span>' +
              '<button type="button" class="azce-btn is-icon" id="azfvBtnUndo" disabled title="' + esc(T("Отменить (Ctrl+Z)", "Undo (Ctrl+Z)")) + '">' + fvIcon("undo", 14) + "</button>" +
              '<button type="button" class="azce-btn is-icon" id="azfvBtnRedo" disabled title="' + esc(T("Повторить (Ctrl+Y)", "Redo (Ctrl+Y)")) + '">' + fvIcon("redo", 14) + "</button>" +
              '<span class="azce-sep"></span>' +
              '<button type="button" class="azce-btn is-icon" id="azfvZoomOut" title="' + esc(T("Отдалить", "Zoom out")) + '">' + fvIcon("zoomOut", 14) + "</button>" +
              '<span class="azfv-zoom-lbl" id="azfvZoomLbl">150%</span>' +
              '<button type="button" class="azce-btn is-icon" id="azfvZoomIn" title="' + esc(T("Приблизить", "Zoom in")) + '">' + fvIcon("zoomIn", 14) + "</button>" +
              '<button type="button" class="azce-btn is-icon" id="azfvZoomFit" title="' + esc(T("Вписать (0)", "Fit view (0)")) + '">' + fvIcon("fit", 14) + "</button>" +
              '<span class="azce-sep"></span>' +
              '<div class="azfv-bg-group" role="group" aria-label="Background">' +
                '<button type="button" class="azfv-bg-dot is-dark" data-fbg="dark" title="' + esc(T("Тёмный фон", "Dark background")) + '"></button>' +
                '<button type="button" class="azfv-bg-dot is-checker" data-fbg="checker" title="' + esc(T("Шахматный фон", "Checkerboard")) + '"></button>' +
                '<button type="button" class="azfv-bg-dot is-game" data-fbg="game" title="' + esc(T("Фон меню игры", "Game menu backdrop")) + '"></button>' +
                '<button type="button" class="azfv-bg-dot is-light" data-fbg="light" title="' + esc(T("Светлый фон", "Light background")) + '"></button>' +
              "</div>" +
              '<span class="azce-sep"></span>' +
              '<button type="button" class="azce-btn" id="azfvTogFilter" title="' + esc(T("Фильтрация текстуры (Linear / Pixel)", "Texture filtering (Linear / Pixel)")) + '">Linear</button>' +
              '<button type="button" class="azce-btn is-icon" id="azfvTogBaseline" title="' + esc(T("Базовая линия Y=0", "Baseline guide Y=0")) + '">' + fvIcon("baseline", 14) + "</button>" +
              '<button type="button" class="azce-btn is-icon" id="azfvTogBoxes" title="' + esc(T("Рамки глифов", "Glyph bounding boxes")) + '">' + fvIcon("boxes", 14) + "</button>" +
              '<button type="button" class="azce-btn is-icon" id="azfvTogShadow" title="' + esc(T("Тень текста", "Text drop shadow")) + '">' + fvIcon("shadow", 14) + "</button>" +
              '<button type="button" class="azce-btn is-icon" id="azfvTogOffsDrag" title="' + esc(T("Перетаскивание $offs прямо в превью (или Alt+тянуть)", "Drag $offs directly in preview (or Alt+Drag)")) + '">' + fvIcon("move", 14) + "</button>" +
              '<span class="azce-spacer"></span>' +
              '<button type="button" class="azce-btn is-icon azfv-rail-tog" id="azfvTogRight" title="' + esc(T("Инспектор глифа", "Glyph inspector")) + '">' + fvIcon("railR", 14) + "</button>" +
            "</div>" +

            '<div class="azfv-body">' +
              /* Left Rail: CP1251/CP1252 Glyph Table */
              '<aside class="azfv-rail is-left" id="azfvLeftRail">' +
                '<div class="azfv-rail-head">' +
                  '<div class="azfv-search-row">' +
                    '<input type="search" id="azfvSearch" class="azce-input azfv-search" placeholder="' + esc(T("Поиск: A, Я, 65…", "Search: A, 65…")) + '" autocomplete="off" spellcheck="false">' +
                    '<button type="button" class="azce-btn is-primary azfv-add-btn" id="azfvBtnAddChar" title="' + esc(T("Добавить или активировать $char по символу или коду 0–255", "Add or activate a $char by character or code 0–255")) + '">+ $char</button>' +
                  "</div>" +
                  '<div class="azfv-add-box hidden" id="azfvAddBox">' +
                    '<div class="azfv-add-row">' +
                      '<input type="text" id="azfvAddInput" class="azce-input azfv-add-inp" placeholder="' + esc(T("Символ, 65 или 0x41", "Char, 65 or 0x41")) + '" autocomplete="off" spellcheck="false">' +
                    "</div>" +
                    '<div class="azfv-add-meta" id="azfvAddPreview"></div>' +
                    '<div class="azfv-add-dims">' +
                      '<label><span>W</span><input type="number" id="azfvAddW" min="1" max="512" step="1" value="16"></label>' +
                      '<label><span>H</span><input type="number" id="azfvAddH" min="1" max="512" step="1" value="16"></label>' +
                      '<button type="button" class="azce-btn is-primary" id="azfvAddConfirm" disabled>' + esc(T("Создать", "Add")) + "</button>" +
                    "</div>" +
                  "</div>" +
                  '<div class="azfv-flt-row">' +
                    '<button type="button" class="azfv-flt" data-gflt="active">' + esc(T("Актив.", "Active")) + "</button>" +
                    '<button type="button" class="azfv-flt" data-gflt="all">' + esc(T("Все", "All")) + "</button>" +
                    '<button type="button" class="azfv-flt" data-gflt="cyr">' + esc(T("Кир.", "Cyr")) + "</button>" +
                    '<button type="button" class="azfv-flt" data-gflt="empty">' + esc(T("Пуст.", "Empty")) + "</button>" +
                  "</div>" +
                "</div>" +
                '<div class="azfv-glyph-grid" id="azfvGlyphGrid"></div>' +
                '<div class="azfv-rail-foot" id="azfvGlyphFoot"></div>' +
              "</aside>" +

              /* Center Stage: Preview + Atlas */
              '<section class="azfv-center" id="azfvCenter">' +
                '<div class="azfv-preview-pane" id="azfvPreviewPane">' +
                  '<div class="azfv-canvas-wrap">' +
                    '<canvas id="azfvPreviewCanvas" class="azfv-canvas"></canvas>' +
                    '<div class="azfv-hud-diag" id="azfvPreviewDiag"></div>' +
                  "</div>" +
                  '<div class="azfv-preview-bar">' +
                    '<textarea id="azfvText" class="azfv-text-input" rows="2" spellcheck="false" placeholder="' + esc(T("Текст для проверки шрифта (поддерживается несколько строк и $N-отступы)…", "Preview text (supports multi-line and $N spacers)…")) + '"></textarea>' +
                    '<div class="azfv-preview-controls">' +
                      '<select id="azfvPreset" class="azce-select azfv-preset" title="' + esc(T("Быстрый образец текста", "Sample text preset")) + '">' +
                        '<option value="">' + esc(T("Пресет…", "Preset…")) + "</option>" +
                        '<option value="smart">' + esc(T("Авто-образец шрифта", "Smart font sample")) + "</option>" +
                        '<option value="baseline">' + esc(T("Базовая линия: \"Azangara\" g,p,q,y,Q", "Baseline: \"Azangara\" g,p,q,y,Q")) + "</option>" +
                        '<option value="upper">' + esc(T("Заглавные A–Z + 0–9", "Uppercase A–Z + 0–9")) + "</option>" +
                        '<option value="cyr">' + esc(T("Кириллица А–Я а–я", "Cyrillic А–Я а–я")) + "</option>" +
                        '<option value="digits">' + esc(T("Цифры и время 0123456789 12:45", "Digits & clock 0123456789 12:45")) + "</option>" +
                        '<option value="spacers">' + esc(T("Отступы $N: SCORE$2412500", "Spacers $N: SCORE$2412500")) + "</option>" +
                        '<option value="all">' + esc(T("Все активные глифы", "All active glyphs")) + "</option>" +
                      "</select>" +
                      '<label class="azfv-ctl"><span>' + esc(T("Масш.", "Scale")) + '</span><input type="range" id="azfvScale" min="0.25" max="3" step="0.05" value="1"><strong id="azfvScaleVal">1.0×</strong></label>' +
                      '<label class="azfv-ctl"><span>' + esc(T("Цвет", "Color")) + '</span><input type="color" id="azfvColor" value="#ffffff"></label>' +
                      '<div class="azfv-align-grp" role="group">' +
                        '<button type="button" class="azce-btn" data-falign="left" title="Left">L</button>' +
                        '<button type="button" class="azce-btn" data-falign="center" title="Center">C</button>' +
                        '<button type="button" class="azce-btn" data-falign="right" title="Right">R</button>' +
                      "</div>" +
                      '<label class="azfv-ctl" title="' + esc(T("Моноширинный шаг (0 = пропорциональный)", "Fixed tabular width (0 = proportional)")) + '"><span>FixW</span><input type="number" id="azfvFixW" class="azfv-num-sm" min="0" max="256" step="1" value="0"></label>' +
                      '<label class="azfv-chk" title="' + esc(T("Разбирать $N / $NNN как горизонтальные отступы меню", "Parse $N / $NNN as menu horizontal spacers")) + '"><input type="checkbox" id="azfvChkSpacers" checked><span>$N</span></label>' +
                    "</div>" +
                  "</div>" +
                "</div>" +

                '<div class="azfv-atlas-pane" id="azfvAtlasPane">' +
                  '<div class="azfv-atlas-bar">' +
                    '<div class="azfv-page-tabs" id="azfvPageTabs"></div>' +
                    '<div class="azfv-atlas-acts">' +
                      '<button type="button" class="azce-btn is-icon" id="azfvFocusGlyph" title="' + esc(T("Сфокусировать выбранный глиф на атласе", "Focus selected glyph on atlas")) + '">' + fvIcon("focus", 13) + "</button>" +
                      '<label class="azfv-chk"><input type="checkbox" id="azfvChkAllBoxes" checked><span>' + esc(T("Все рамки", "All boxes")) + "</span></label>" +
                      '<label class="azfv-chk"><input type="checkbox" id="azfvChkLabels" checked><span>' + esc(T("Метки", "Labels")) + "</span></label>" +
                      '<button type="button" class="azce-btn" id="azfvOpenTex" title="' + esc(T("Открыть лист атласа в редакторе текстур", "Open atlas texture in Texture Viewer")) + '">' + fvIcon("ext", 12) + "<span>" + esc(T("Текстура", "Texture")) + "</span></button>" +
                    "</div>" +
                  "</div>" +
                  '<div class="azfv-canvas-wrap">' +
                    '<canvas id="azfvAtlasCanvas" class="azfv-canvas"></canvas>' +
                    '<div class="azfv-hud-tip" id="azfvAtlasTip"></div>' +
                  "</div>" +
                "</div>" +
              "</section>" +

              /* Right Rail: Glyph Inspector + Textures + Tools */
              '<aside class="azfv-rail is-right" id="azfvRightRail">' +
                '<div class="azfv-card" id="azfvGlyphCard"></div>' +
                '<div class="azfv-card" id="azfvTexCard"></div>' +
                '<div class="azfv-card" id="azfvToolsCard"></div>' +
              "</aside>" +
            "</div>";

          // Initialize canvas controllers
          var prevCanvas = root.querySelector("#azfvPreviewCanvas");
          var atlCanvas = root.querySelector("#azfvAtlasCanvas");

          previewCtrl = canvasLib.createPreviewController(prevCanvas, {
            onSelectCode: function (code) { selectCode(code, false); },
            onJumpToCode: function (code) { jumpToCodeLine(code); },
            onBeginEdit: function () { pushUndo(); },
            onOffsetDrag: function (code, nx, ny) {
              var g = font.glyphs[code];
              if (!g) return;
              g.offsX = nx;
              g.offsY = ny;
              codec.recomputeStats(font);
              syncInspectorInputs();
              scheduleDraw();
            },
            onCommitEdit: function () {
              pushTextToHost();
              renderGlyphCard();
            },
            onViewChange: function () { syncZoomReadout(); },
            onNeedRedraw: function () { scheduleDraw(); }
          });

          atlasCtrl = canvasLib.createAtlasController(atlCanvas, {
            onSelectCode: function (code) { selectCode(code, false); },
            onBeginEdit: function () { pushUndo(); },
            onBoxEdit: function (code, texId, nx, ny, nw, nh) {
              var g = font.glyphs[code];
              if (!g) {
                g = codec.createEmptyGlyph(code);
                font.glyphs[code] = g;
              }
              g.texId = texId;
              g.x = nx;
              g.y = ny;
              g.w = nw;
              g.h = nh;
              codec.recomputeStats(font);
              syncInspectorInputs();
              scheduleDraw();
            },
            onCommitEdit: function () {
              pushTextToHost();
              renderGlyphGrid();
              renderGlyphCard();
              scheduleDraw();
            },
            onHoverPixel: function (px, py, rgba) {
              var tip = root.querySelector("#azfvAtlasTip");
              if (!tip) return;
              var baseHint = T("Тянуть рамку: сдвиг · Углы: размер · Shift+тянуть: новая рамка", "Drag box: move · Handles: resize · Shift+drag: new box");
              if (rgba) {
                tip.textContent = "px (" + px + ", " + py + ") · RGBA(" + rgba.join(",") + ")  ·  " + baseHint;
              } else {
                tip.textContent = baseHint;
              }
            },
            onViewChange: function () { syncZoomReadout(); },
            onNeedRedraw: function () { scheduleDraw(); }
          });

          wireShellEvents();
          applyViewMode();
          refreshAllUi();
          syncDirtyUi();
        }

        function wireShellEvents() {
          // Header actions
          var btnCode = root.querySelector("#azfvBtnCode");
          if (btnCode) btnCode.addEventListener("click", function () {
            if (typeof ctx.onSwitchToCode === "function") ctx.onSwitchToCode();
          });
          var btnSave = root.querySelector("#azfvBtnSave");
          if (btnSave) btnSave.addEventListener("click", doSave);
          var btnRel = root.querySelector("#azfvBtnReload");
          if (btnRel && ctx.onReload) btnRel.addEventListener("click", ctx.onReload);
          var btnRes = root.querySelector("#azfvBtnResmod");
          if (btnRes && ctx.onCopyToResmod) btnRes.addEventListener("click", ctx.onCopyToResmod);
          var btnRev = root.querySelector("#azfvBtnRevert");
          if (btnRev && ctx.onRevert) btnRev.addEventListener("click", ctx.onRevert);
          var btnDl = root.querySelector("#azfvBtnDownload");
          if (btnDl && ctx.onDownload) btnDl.addEventListener("click", ctx.onDownload);

          // View mode tabs
          root.querySelectorAll("[data-fmode]").forEach(function (b) {
            b.addEventListener("click", function () {
              st.viewMode = b.getAttribute("data-fmode") || "split";
              applyViewMode();
              scheduleDraw();
            });
          });

          // Rail toggles
          var togL = root.querySelector("#azfvTogLeft");
          if (togL) togL.addEventListener("click", function () {
            st.leftOpen = !st.leftOpen;
            syncRailVisibility();
            scheduleDraw();
          });
          var togR = root.querySelector("#azfvTogRight");
          if (togR) togR.addEventListener("click", function () {
            st.rightOpen = !st.rightOpen;
            syncRailVisibility();
            scheduleDraw();
          });

          // Undo / Redo
          var bUndo = root.querySelector("#azfvBtnUndo");
          if (bUndo) bUndo.addEventListener("click", doUndo);
          var bRedo = root.querySelector("#azfvBtnRedo");
          if (bRedo) bRedo.addEventListener("click", doRedo);

          // Zoom controls
          function activeZoomCtrl() { return st.viewMode === "atlas" ? atlasCtrl : previewCtrl; }
          var zIn = root.querySelector("#azfvZoomIn");
          if (zIn) zIn.addEventListener("click", function () {
            var c = activeZoomCtrl();
            if (!c) return;
            c.view.zoom = Math.min(16, Math.round(c.view.zoom * 1.25 * 20) / 20);
            syncZoomReadout();
            scheduleDraw();
          });
          var zOut = root.querySelector("#azfvZoomOut");
          if (zOut) zOut.addEventListener("click", function () {
            var c = activeZoomCtrl();
            if (!c) return;
            c.view.zoom = Math.max(0.25, Math.round((c.view.zoom / 1.25) * 20) / 20);
            syncZoomReadout();
            scheduleDraw();
          });
          var zFit = root.querySelector("#azfvZoomFit");
          if (zFit) zFit.addEventListener("click", function () {
            if (previewCtrl && st.viewMode !== "atlas") previewCtrl.fitToView(font, st.previewText, currentLayoutOpts());
            if (atlasCtrl && st.viewMode !== "preview") atlasCtrl.fitToView(st.pages);
            syncZoomReadout();
            scheduleDraw();
          });

          // Background swatches
          root.querySelectorAll("[data-fbg]").forEach(function (b) {
            b.addEventListener("click", function () {
              var bg = b.getAttribute("data-fbg");
              if (previewCtrl) previewCtrl.view.bg = bg;
              if (atlasCtrl) atlasCtrl.view.bg = bg === "game" ? "dark" : bg;
              syncToolbarToggles();
              scheduleDraw();
            });
          });

          // Filtering & overlays
          var bFilt = root.querySelector("#azfvTogFilter");
          if (bFilt) bFilt.addEventListener("click", function () {
            if (previewCtrl) previewCtrl.view.linear = !previewCtrl.view.linear;
            syncToolbarToggles();
            scheduleDraw();
          });
          var bBase = root.querySelector("#azfvTogBaseline");
          if (bBase) bBase.addEventListener("click", function () {
            if (previewCtrl) previewCtrl.view.showBaseline = !previewCtrl.view.showBaseline;
            syncToolbarToggles();
            scheduleDraw();
          });
          var bBox = root.querySelector("#azfvTogBoxes");
          if (bBox) bBox.addEventListener("click", function () {
            if (previewCtrl) previewCtrl.view.showBoxes = !previewCtrl.view.showBoxes;
            syncToolbarToggles();
            scheduleDraw();
          });
          var bSh = root.querySelector("#azfvTogShadow");
          if (bSh) bSh.addEventListener("click", function () {
            if (previewCtrl) previewCtrl.view.showShadow = !previewCtrl.view.showShadow;
            syncToolbarToggles();
            scheduleDraw();
          });
          var bOffs = root.querySelector("#azfvTogOffsDrag");
          if (bOffs) bOffs.addEventListener("click", function () {
            if (previewCtrl) previewCtrl.view.dragOffsetMode = !previewCtrl.view.dragOffsetMode;
            syncToolbarToggles();
          });

          // Left rail filter, search & inline "+ $char" drawer
          var srch = root.querySelector("#azfvSearch");
          if (srch) srch.addEventListener("input", function () {
            st.glyphSearch = srch.value || "";
            renderGlyphGrid();
          });

          function updateAddCharPreview() {
            var inp = root.querySelector("#azfvAddInput");
            var prevEl = root.querySelector("#azfvAddPreview");
            var okBtn = root.querySelector("#azfvAddConfirm");
            if (!inp || !prevEl || !okBtn) return;
            var spec = codec.parseCharSpec(inp.value, st.charset);
            if (!spec) {
              okBtn.disabled = true;
              okBtn.textContent = T("Создать", "Add");
              prevEl.className = "azfv-add-meta";
              prevEl.textContent = inp.value
                ? T("Введи 1 символ, число 0–255 или 0x00–0xFF", "Enter 1 char, 0–255, or 0x00–0xFF")
                : T("Например: X, Ж, 88 или 0x58", "Example: X, 88, or 0x58");
              return;
            }
            var g = font.glyphs[spec.code];
            okBtn.disabled = false;
            var hdr = "'" + spec.label + "' · #" + spec.code + " (0x" + spec.hex + ")";
            if (!g) {
              okBtn.textContent = T("Создать", "Add");
              prevEl.className = "azfv-add-meta is-ok";
              prevEl.textContent = hdr + " · " + T("новый $char", "new $char");
            } else if (codec.isPlaceholderGlyph(g)) {
              okBtn.textContent = T("Активир.", "Activate");
              prevEl.className = "azfv-add-meta is-ok";
              prevEl.textContent = hdr + " · " + T("заглушка 1×1 → активировать", "1×1 placeholder → activate");
            } else {
              okBtn.textContent = T("Перейти", "Select");
              prevEl.className = "azfv-add-meta is-warn";
              prevEl.textContent = hdr + " · " + T("уже активен", "already active");
            }
          }

          function toggleAddCharBox(open) {
            st.addCharOpen = typeof open === "boolean" ? open : !st.addCharOpen;
            var boxEl = root.querySelector("#azfvAddBox");
            var btnEl = root.querySelector("#azfvBtnAddChar");
            if (boxEl) boxEl.classList.toggle("hidden", !st.addCharOpen);
            if (btnEl) btnEl.classList.toggle("is-active", st.addCharOpen);
            if (st.addCharOpen) {
              var defSz = codec.defaultNewGlyphSize(font);
              var wIn = root.querySelector("#azfvAddW");
              var hIn = root.querySelector("#azfvAddH");
              if (wIn) wIn.value = String(defSz.w);
              if (hIn) hIn.value = String(defSz.h);
              var inp = root.querySelector("#azfvAddInput");
              if (inp) {
                inp.value = "";
                updateAddCharPreview();
                inp.focus();
              }
            }
          }

          function submitAddChar() {
            var inp = root.querySelector("#azfvAddInput");
            if (!inp) return;
            var spec = codec.parseCharSpec(inp.value, st.charset);
            if (!spec) return;
            var wVal = parseFloat((root.querySelector("#azfvAddW") || {}).value) || 0;
            var hVal = parseFloat((root.querySelector("#azfvAddH") || {}).value) || 0;
            toggleAddCharBox(false);
            createOrActivateChar(spec.code, { w: wVal, h: hVal });
          }

          var bAddCh = root.querySelector("#azfvBtnAddChar");
          if (bAddCh) bAddCh.addEventListener("click", function () { toggleAddCharBox(); });
          var addInp = root.querySelector("#azfvAddInput");
          if (addInp) {
            addInp.addEventListener("input", updateAddCharPreview);
            addInp.addEventListener("keydown", function (ev) {
              if (ev.key === "Enter") { ev.preventDefault(); submitAddChar(); }
              else if (ev.key === "Escape") { ev.preventDefault(); toggleAddCharBox(false); }
            });
          }
          var addOk = root.querySelector("#azfvAddConfirm");
          if (addOk) addOk.addEventListener("click", submitAddChar);

          root.querySelectorAll("[data-gflt]").forEach(function (b) {
            b.addEventListener("click", function () {
              st.glyphFilter = b.getAttribute("data-gflt") || "active";
              renderGlyphGrid();
            });
          });

          // Preview controls
          var txtInp = root.querySelector("#azfvText");
          if (txtInp) {
            txtInp.value = st.previewText;
            txtInp.addEventListener("input", function () {
              st.previewText = txtInp.value;
              scheduleDraw();
            });
          }
          var preSel = root.querySelector("#azfvPreset");
          if (preSel) preSel.addEventListener("change", function () {
            var v = preSel.value;
            preSel.value = "";
            if (!v) return;
            if (v === "smart") st.previewText = codec.suggestPreviewText(font);
            else if (v === "baseline") st.previewText = 'Azangara "Quest" — g, p, q, y, Q!\n\'Test.\' -123; 456:789';
            else if (v === "upper") st.previewText = "ABCDEFGHIJKLMNOPQRSTUVWXYZ\n0123456789";
            else if (v === "cyr") st.previewText = "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ\nабвгдеёжзийклмнопрстуфхцчшщъыьэюя";
            else if (v === "digits") st.previewText = "0123456789  12:45";
            else if (v === "spacers") st.previewText = "SCORE$2412500\nLEVEL$1604";
            else if (v === "all") {
              var all = "";
              var ac = font.stats.activeCodes;
              for (var i = 0; i < ac.length; i++) {
                var ch = codec.cp1251ToChar(ac[i]);
                if (ch) {
                  all += ch;
                  if ((i + 1) % 24 === 0) all += "\n";
                }
              }
              st.previewText = all || codec.suggestPreviewText(font);
            }
            if (txtInp) txtInp.value = st.previewText;
            if (previewCtrl) previewCtrl.fitToView(font, st.previewText, currentLayoutOpts());
            syncZoomReadout();
            scheduleDraw();
          });

          var scInp = root.querySelector("#azfvScale");
          if (scInp) scInp.addEventListener("input", function () {
            st.scale = Math.max(0.25, Math.min(4, parseFloat(scInp.value) || 1));
            var vEl = root.querySelector("#azfvScaleVal");
            if (vEl) vEl.textContent = st.scale.toFixed(2).replace(/0$/, "") + "×";
            scheduleDraw();
          });
          var colInp = root.querySelector("#azfvColor");
          if (colInp) colInp.addEventListener("input", function () {
            st.color = colInp.value || "#ffffff";
            if (previewCtrl) previewCtrl.view.color = st.color;
            scheduleDraw();
          });
          root.querySelectorAll("[data-falign]").forEach(function (b) {
            b.addEventListener("click", function () {
              st.align = b.getAttribute("data-falign") || "left";
              syncToolbarToggles();
              scheduleDraw();
            });
          });
          var fwInp = root.querySelector("#azfvFixW");
          if (fwInp) fwInp.addEventListener("input", function () {
            st.fixedWidth = Math.max(0, parseFloat(fwInp.value) || 0);
            scheduleDraw();
          });
          var spChk = root.querySelector("#azfvChkSpacers");
          if (spChk) spChk.addEventListener("change", function () {
            st.parseDollarSpacers = !!spChk.checked;
            scheduleDraw();
          });

          // Atlas toolbar controls
          var bFoc = root.querySelector("#azfvFocusGlyph");
          if (bFoc) bFoc.addEventListener("click", function () {
            var g = font.glyphs[st.selectedCode];
            if (g && atlasCtrl) {
              atlasCtrl.focusGlyph(g);
              renderAtlasPageTabs();
              syncZoomReadout();
              scheduleDraw();
            }
          });
          var chkAll = root.querySelector("#azfvChkAllBoxes");
          if (chkAll) chkAll.addEventListener("change", function () {
            if (atlasCtrl) atlasCtrl.view.showAllBoxes = !!chkAll.checked;
            scheduleDraw();
          });
          var chkLbl = root.querySelector("#azfvChkLabels");
          if (chkLbl) chkLbl.addEventListener("change", function () {
            if (atlasCtrl) atlasCtrl.view.showLabels = !!chkLbl.checked;
            scheduleDraw();
          });
          var bOpenTex = root.querySelector("#azfvOpenTex");
          if (bOpenTex) bOpenTex.addEventListener("click", function () {
            var tid = atlasCtrl ? atlasCtrl.view.activeTexId : 0;
            var pg = st.pages[tid];
            var target = (pg && (pg.resolvedPath || pg.path)) || (font.textures[tid] && font.textures[tid].path);
            if (target && typeof ctx.onOpenAsset === "function") ctx.onOpenAsset(target);
          });
        }

        function syncSplitOrientation() {
          var center = root.querySelector("#azfvCenter");
          if (!center) return;
          var cw = center.clientWidth || 0;
          center.classList.toggle("is-split-col", st.viewMode === "split" && cw > 0 && cw < 560);
        }

        function applyViewMode() {
          var prevPane = root.querySelector("#azfvPreviewPane");
          var atlPane = root.querySelector("#azfvAtlasPane");
          var center = root.querySelector("#azfvCenter");
          if (prevPane) prevPane.classList.toggle("hidden", st.viewMode === "atlas");
          if (atlPane) atlPane.classList.toggle("hidden", st.viewMode === "preview");
          if (center) {
            center.classList.toggle("is-split", st.viewMode === "split");
          }
          syncSplitOrientation();
          root.querySelectorAll("[data-fmode]").forEach(function (b) {
            b.classList.toggle("is-active", b.getAttribute("data-fmode") === st.viewMode);
          });
          syncZoomReadout();
        }

        function syncRailVisibility() {
          var lr = root.querySelector("#azfvLeftRail");
          var rr = root.querySelector("#azfvRightRail");
          if (lr) lr.classList.toggle("hidden", !st.leftOpen);
          if (rr) rr.classList.toggle("hidden", !st.rightOpen);
          var tl = root.querySelector("#azfvTogLeft");
          var tr = root.querySelector("#azfvTogRight");
          if (tl) tl.classList.toggle("is-primary", st.leftOpen);
          if (tr) tr.classList.toggle("is-primary", st.rightOpen);
        }

        function syncToolbarToggles() {
          if (previewCtrl) {
            var pv = previewCtrl.view;
            var bf = root.querySelector("#azfvTogFilter");
            if (bf) {
              bf.textContent = pv.linear ? "Linear" : "Pixel";
              bf.classList.toggle("is-primary", !pv.linear);
            }
            var bb = root.querySelector("#azfvTogBaseline");
            if (bb) bb.classList.toggle("is-primary", pv.showBaseline);
            var bx = root.querySelector("#azfvTogBoxes");
            if (bx) bx.classList.toggle("is-primary", pv.showBoxes);
            var bs = root.querySelector("#azfvTogShadow");
            if (bs) bs.classList.toggle("is-primary", pv.showShadow);
            var bo = root.querySelector("#azfvTogOffsDrag");
            if (bo) bo.classList.toggle("is-primary", pv.dragOffsetMode);
            root.querySelectorAll("[data-fbg]").forEach(function (b) {
              b.classList.toggle("is-active", b.getAttribute("data-fbg") === pv.bg);
            });
          }
          root.querySelectorAll("[data-falign]").forEach(function (b) {
            b.classList.toggle("is-primary", b.getAttribute("data-falign") === st.align);
          });
        }

        function syncZoomReadout() {
          var lbl = root.querySelector("#azfvZoomLbl");
          if (!lbl) return;
          var z = (st.viewMode === "atlas" && atlasCtrl) ? atlasCtrl.view.zoom : (previewCtrl ? previewCtrl.view.zoom : 1);
          lbl.textContent = Math.round(z * 100) + "%";
        }

        function syncUndoButtons() {
          var u = root.querySelector("#azfvBtnUndo");
          var r = root.querySelector("#azfvBtnRedo");
          if (u) u.disabled = !st.undoStack.length;
          if (r) r.disabled = !st.redoStack.length;
        }

        function syncDirtyUi() {
          var btn = root.querySelector("#azfvBtnSave");
          if (!btn) return;
          btn.disabled = !st.dirty;
          btn.textContent = st.dirty ? T("Сохранить *", "Save *") : T("Сохранить", "Save");
        }

        function updateHeaderStats() {
          var el = root.querySelector("#azfvHeadStats");
          if (!el) return;
          var s = font.stats || codec.recomputeStats(font);
          el.textContent =
            s.activeCount + " " + T("актив.", "active") +
            " / " + s.totalDefined +
            " · " + s.pageCount + " " + T("стр.", "pg") +
            " · " + T("пробел", "space") + " " + codec.fmtNum(s.spaceAdvance) + "px";
        }

        function updatePreviewDiagnostics() {
          var el = root.querySelector("#azfvPreviewDiag");
          if (!el || !st.lastLayout) return;
          var lay = st.lastLayout;
          var parts = [];
          parts.push(
            '<span class="azfv-diag-chip">' +
            T("Ширина", "Adv") + " " + codec.fmtNum(lay.advanceWidth) +
            " × " + codec.fmtNum(lay.visualHeight) + " px</span>"
          );
          if (lay.placeholderChars.length || lay.missingChars.length) {
            var bad = lay.placeholderChars.concat(lay.missingChars);
            var sample = bad.slice(0, 6).map(function (b) { return b.ch || ("#" + b.code); }).join(" ");
            parts.push(
              '<button type="button" class="azfv-diag-chip is-warn" id="azfvDiagBad" title="' +
              esc(T("Эти символы в шрифте пустые (1×1 заглушка) — кликни, чтобы перейти к первому", "These characters are 1×1 placeholders in this font — click to inspect first")) + '">' +
              T("Пустые: ", "Empty: ") + esc(sample) + (bad.length > 6 ? " +" + (bad.length - 6) : "") +
              "</button>"
            );
          }
          el.innerHTML = parts.join("");
          var badBtn = el.querySelector("#azfvDiagBad");
          if (badBtn) {
            badBtn.addEventListener("click", function () {
              var first = lay.placeholderChars[0] || lay.missingChars[0];
              if (first) selectCode(first.code, true);
            });
          }
        }

        /* ---------- Left Rail: CP1251 Glyph Grid ---------- */
        function renderGlyphGrid() {
          var grid = root.querySelector("#azfvGlyphGrid");
          var foot = root.querySelector("#azfvGlyphFoot");
          if (!grid) return;

          root.querySelectorAll("[data-gflt]").forEach(function (b) {
            b.classList.toggle("is-active", b.getAttribute("data-gflt") === st.glyphFilter);
          });

          var q = st.glyphSearch.trim();
          var qLow = q.toLowerCase();
          var qHex = qLow.startsWith("0x") ? parseInt(qLow.slice(2), 16) : NaN;
          var qDec = /^\d+$/.test(q) ? parseInt(q, 10) : NaN;
          var qCharCode = q.length === 1 ? codec.unicodeToCode(q, st.charset) : -1;

          var items = [];
          for (var c = 0; c < 256; c++) {
            var g = font.glyphs[c];
            var active = !!(g && !codec.isPlaceholderGlyph(g));
            var isSpace = c === 32;

            if (q) {
              var ch = codec.codeToChar(c, st.charset);
              var hx = codec.hexByte(c).toLowerCase();
              var match =
                c === qDec ||
                c === qHex ||
                c === qCharCode ||
                (ch && ch.toLowerCase() === qLow) ||
                String(c).indexOf(qLow) !== -1 ||
                hx === qLow;
              if (!match) continue;
            } else {
              if (st.glyphFilter === "active" && !active && !isSpace) continue;
              if (st.glyphFilter === "empty" && active) continue;
              if (st.glyphFilter === "cyr" && !(c >= 192 || c === 168 || c === 184)) continue;
            }
            items.push({ code: c, glyph: g, active: active, isSpace: isSpace });
          }

          var html = "";
          for (var i = 0; i < items.length; i++) {
            var it = items[i];
            var cls = "azfv-gtile" +
              (it.code === st.selectedCode ? " is-sel" : "") +
              (it.active ? " is-active" : (it.isSpace ? " is-space" : (it.glyph ? " is-empty" : " is-missing")));
            var lbl = codec.codeLabel(it.code, st.charset);
            html +=
              '<button type="button" class="' + cls + '" data-gcode="' + it.code + '" title="$code ' + it.code + ' (0x' + codec.hexByte(it.code) + ')' + (it.glyph ? "" : (" — " + T("нет $char", "no $char"))) + '">' +
                '<span class="azfv-gtile-ch">' + esc(lbl || "·") + "</span>" +
                '<span class="azfv-gtile-cd">' + it.code + "</span>" +
              "</button>";
          }
          grid.innerHTML = html || '<div class="azfv-empty-msg">' + esc(T("Нет совпадений", "No matching glyphs")) + "</div>";

          grid.querySelectorAll("[data-gcode]").forEach(function (btn) {
            btn.addEventListener("click", function () {
              selectCode(parseInt(btn.getAttribute("data-gcode"), 10), true);
            });
          });

          if (foot) {
            var csLbl = st.charset === "cp1252" ? "CP1252" : "CP1251";
            foot.innerHTML =
              "<span>" + esc(T("Показано: ", "Shown: ")) + items.length + " / 256</span>" +
              '<button type="button" class="azfv-cs-btn" id="azfvBtnCharset" title="' +
              esc(T("Переключить таблицу 128–255: CP1251 (Кириллица) / CP1252 (Latin-1)", "Toggle 128–255 charset: CP1251 (Cyrillic) / CP1252 (Latin-1)")) +
              '">' + csLbl + "</button>";
            var csBtn = foot.querySelector("#azfvBtnCharset");
            if (csBtn) csBtn.addEventListener("click", function () {
              st.charset = st.charset === "cp1251" ? "cp1252" : "cp1251";
              renderGlyphGrid();
              renderGlyphCard();
              scheduleDraw();
            });
          }
        }

        function selectCode(code, switchAtlasPage) {
          code = Math.max(0, Math.min(255, code | 0));
          st.selectedCode = code;
          var g = font.glyphs[code];
          if (switchAtlasPage && g && atlasCtrl && g.texId < font.textures.length && g.texId !== atlasCtrl.view.activeTexId) {
            atlasCtrl.view.activeTexId = g.texId;
            renderAtlasPageTabs();
          }
          var grid = root.querySelector("#azfvGlyphGrid");
          if (grid) {
            grid.querySelectorAll(".azfv-gtile.is-sel").forEach(function (el) { el.classList.remove("is-sel"); });
            var cur = grid.querySelector('[data-gcode="' + code + '"]');
            if (cur) cur.classList.add("is-sel");
          }
          renderGlyphCard();
          scheduleDraw();
        }

        function jumpToCodeLine(code) {
          if (typeof ctx.onSwitchToCode !== "function") return;
          // Re-parse current live text so line number is exact even after edits
          var live = typeof ctx.getText === "function" ? ctx.getText() : codec.serializeFontScript(font, baseOriginalText);
          var parsed = codec.parseFontScript(live);
          var g = parsed.glyphs[code];
          ctx.onSwitchToCode(g && g.line ? g.line : 1);
        }

        /* ---------- Atlas Page Tabs ---------- */
        function renderAtlasPageTabs() {
          var wrap = root.querySelector("#azfvPageTabs");
          if (!wrap) return;
          var curTid = atlasCtrl ? atlasCtrl.view.activeTexId : 0;
          var html = "";
          for (var i = 0; i < font.textures.length; i++) {
            var pg = st.pages[i];
            var bn = baseName(font.textures[i].path);
            var dim = (pg && pg.status === "ok") ? (" " + pg.width + "×" + pg.height) : (pg && pg.status === "missing" ? " !" : "");
            html +=
              '<button type="button" class="azfv-ptab' + (i === curTid ? " is-active" : "") + (pg && pg.status === "missing" ? " is-miss" : "") +
              '" data-ptex="' + i + '" title="' + esc(font.textures[i].path) + '">#' + i + " " + esc(bn) +
              '<span class="azfv-ptab-dim">' + esc(dim) + "</span></button>";
          }
          wrap.innerHTML = html;
          wrap.querySelectorAll("[data-ptex]").forEach(function (b) {
            b.addEventListener("click", function () {
              var tid = parseInt(b.getAttribute("data-ptex"), 10) || 0;
              if (atlasCtrl) {
                atlasCtrl.view.activeTexId = tid;
                atlasCtrl.fitToView(st.pages);
              }
              renderAtlasPageTabs();
              syncZoomReadout();
              scheduleDraw();
            });
          });
        }

        /* ---------- Right Rail: Glyph Inspector Card ---------- */
        function renderGlyphCard() {
          var card = root.querySelector("#azfvGlyphCard");
          if (!card) return;
          var code = st.selectedCode;
          var g = font.glyphs[code];
          var chLbl = codec.codeLabel(code, st.charset);
          var isMissing = !g;
          var isPh = !g || codec.isPlaceholderGlyph(g);
          var statusBadge = isMissing
            ? '<span class="azfv-badge is-miss">' + esc(T("Нет $char", "No $char")) + "</span>"
            : (code === 32
              ? '<span class="azfv-badge is-sp">' + esc(T("Пробел", "Space")) + "</span>"
              : (isPh
                ? '<span class="azfv-badge is-ph">' + esc(T("Заглушка", "Placeholder")) + "</span>"
                : '<span class="azfv-badge is-ok">' + esc(T("Активный", "Active")) + "</span>"));

          if (isMissing) {
            var defSz = codec.defaultNewGlyphSize(font);
            card.innerHTML =
              '<div class="azfv-card-head">' +
                '<span class="azfv-card-title">' + esc(chLbl || "?") + ' <small>$code ' + code + " · 0x" + codec.hexByte(code) + "</small></span>" +
                statusBadge +
              "</div>" +
              '<div class="azfv-miss-box">' +
                '<p class="azfv-miss-note">' + esc(T("Блок $char для этого кода отсутствует в файле. Создай его кнопкой ниже или выдели область на атласе через Shift+тянуть.", "No $char block exists for this code yet. Create it below or Shift+drag on the atlas.")) + "</p>" +
                '<button type="button" class="azce-btn is-primary azfv-full-btn" id="azfvBtnCreateChar">+ ' + esc(T("Создать $char", "Create $char")) + " (" + defSz.w + "×" + defSz.h + ")</button>" +
              "</div>";
            var bCreate = card.querySelector("#azfvBtnCreateChar");
            if (bCreate) bCreate.addEventListener("click", function () {
              createOrActivateChar(code, { w: defSz.w, h: defSz.h });
            });
            return;
          }

          var texOpts = "";
          for (var ti = 0; ti < Math.max(1, font.textures.length); ti++) {
            var tp = font.textures[ti] ? baseName(font.textures[ti].path) : ("#" + ti);
            var sel = g && g.texId === ti ? " selected" : "";
            texOpts += '<option value="' + ti + '"' + sel + ">#" + ti + " · " + esc(tp) + "</option>";
          }

          var adv = g ? (g.w + g.offsX) : 0;
          var yTop = g ? (g.offsY + g.h) : 0;

          card.innerHTML =
            '<div class="azfv-card-head">' +
              '<span class="azfv-card-title">' + esc(chLbl || "?") + ' <small>$code ' + code + " · 0x" + codec.hexByte(code) + "</small></span>" +
              statusBadge +
            "</div>" +
            '<div class="azfv-mini-wrap"><canvas id="azfvMiniCanvas" class="azfv-mini-canvas"></canvas></div>' +
            '<div class="azfv-form">' +
              '<label class="azfv-row"><span>$tex_id</span><select id="azfvInTex" class="azce-select">' + texOpts + "</select></label>" +
              '<div class="azfv-pair">' +
                '<label><span>$coord X</span><input type="number" id="azfvInX" step="1" value="' + (g ? codec.fmtNum(g.x) : 0) + '"></label>' +
                '<label><span>Y</span><input type="number" id="azfvInY" step="1" value="' + (g ? codec.fmtNum(g.y) : 0) + '"></label>' +
              "</div>" +
              '<div class="azfv-pair">' +
                '<label><span>$size W</span><input type="number" id="azfvInW" step="1" min="0" value="' + (g ? codec.fmtNum(g.w) : 1) + '"></label>' +
                '<label><span>H</span><input type="number" id="azfvInH" step="1" min="0" value="' + (g ? codec.fmtNum(g.h) : 1) + '"></label>' +
              "</div>" +
              '<div class="azfv-pair">' +
                '<label><span>$offs X</span><input type="number" id="azfvInOx" step="1" value="' + (g ? codec.fmtNum(g.offsX) : 0) + '"></label>' +
                '<label><span>Y (↑)</span><input type="number" id="azfvInOy" step="1" value="' + (g ? codec.fmtNum(g.offsY) : 0) + '"></label>' +
              "</div>" +
              '<div class="azfv-metrics-line" id="azfvGlyphMetrics">' +
                '<span>Adv: <strong>' + codec.fmtNum(adv) + "px</strong></span>" +
                '<span>Y↑: <strong>[' + codec.fmtNum(g ? g.offsY : 0) + ".." + codec.fmtNum(yTop) + "]</strong></span>" +
              "</div>" +
              '<div class="azfv-btn-grid">' +
                '<button type="button" class="azce-btn" id="azfvBtnTrim" title="' + esc(T("Подогнать рамку по альфа-каналу текстуры", "Tighten box to non-transparent pixels")) + '">' + fvIcon("trim", 12) + "<span>" + esc(T("Авто-обрезка", "Auto-trim")) + "</span></button>" +
                '<button type="button" class="azce-btn" id="azfvBtnJump" title="' + esc(T("Открыть $char в коде (или двойной клик по глифу)", "Jump to $char block in Code view")) + '">' + fvIcon("code", 12) + "<span>" + esc(T("В код", "To code")) + "</span></button>" +
                '<button type="button" class="azce-btn" id="azfvBtnFindAtl">' + fvIcon("focus", 12) + "<span>" + esc(T("На атласе", "On atlas")) + "</span></button>" +
                '<button type="button" class="azce-btn" id="azfvBtnClear">' + esc(T("В пустой", "Reset 1×1")) + "</button>" +
              "</div>" +
              '<button type="button" class="azce-btn azfv-full-btn azfv-btn-danger" id="azfvBtnDeleteChar" title="' + esc(T("Удалить блок $char из скрипта (можно отменить Ctrl+Z)", "Remove $char block from script (Ctrl+Z to undo)")) + '">' + esc(T("Удалить блок $char", "Delete $char block")) + "</button>" +
            "</div>";

          function applyNumericEdit(field, val) {
            if (!isFinite(val)) return;
            pushUndo();
            var cur = font.glyphs[st.selectedCode];
            if (!cur) {
              cur = codec.createEmptyGlyph(st.selectedCode);
              font.glyphs[st.selectedCode] = cur;
            }
            cur[field] = val;
            codec.recomputeStats(font);
            pushTextToHost();
            syncInspectorMetrics();
            if (field === "texId" && atlasCtrl) {
              atlasCtrl.view.activeTexId = cur.texId;
              renderAtlasPageTabs();
            }
            renderGlyphGrid();
            scheduleDraw();
          }

          var inTex = card.querySelector("#azfvInTex");
          if (inTex) inTex.addEventListener("change", function () { applyNumericEdit("texId", parseInt(inTex.value, 10) || 0); });
          [
            ["#azfvInX", "x"], ["#azfvInY", "y"],
            ["#azfvInW", "w"], ["#azfvInH", "h"],
            ["#azfvInOx", "offsX"], ["#azfvInOy", "offsY"]
          ].forEach(function (pair) {
            var inp = card.querySelector(pair[0]);
            if (!inp) return;
            inp.addEventListener("change", function () {
              var v = parseFloat(inp.value);
              if (pair[1] === "w" || pair[1] === "h") v = Math.max(0, v);
              applyNumericEdit(pair[1], v);
            });
          });

          var bTrim = card.querySelector("#azfvBtnTrim");
          if (bTrim) bTrim.addEventListener("click", function () {
            var cur = font.glyphs[st.selectedCode];
            var pg = cur ? st.pages[cur.texId] : null;
            if (!cur || !pg || !pg.rgba) {
              if (ctx.onNotify) ctx.onNotify(T("Нет данных альфа-канала", "No texture RGBA available"), "", "warn");
              return;
            }
            var trimmed = codec.autoTrimGlyphRgba(pg.rgba, pg.width, pg.height, cur.x, cur.y, cur.w, cur.h, 8);
            if (!trimmed) {
              if (ctx.onNotify) ctx.onNotify(T("Область полностью прозрачная", "Region is fully transparent"), "", "info");
              return;
            }
            pushUndo();
            cur.x = trimmed.x; cur.y = trimmed.y; cur.w = trimmed.w; cur.h = trimmed.h;
            codec.recomputeStats(font);
            pushTextToHost();
            renderGlyphCard();
            renderGlyphGrid();
            scheduleDraw();
          });

          var bJump = card.querySelector("#azfvBtnJump");
          if (bJump) bJump.addEventListener("click", function () { jumpToCodeLine(st.selectedCode); });

          var bFind = card.querySelector("#azfvBtnFindAtl");
          if (bFind) bFind.addEventListener("click", function () {
            var cur = font.glyphs[st.selectedCode];
            if (!cur) return;
            if (st.viewMode === "preview") {
              st.viewMode = "split";
              applyViewMode();
            }
            if (atlasCtrl) {
              atlasCtrl.focusGlyph(cur);
              renderAtlasPageTabs();
              syncZoomReadout();
              scheduleDraw();
            }
          });

          var bClr = card.querySelector("#azfvBtnClear");
          if (bClr) bClr.addEventListener("click", function () {
            pushUndo();
            var cur = font.glyphs[st.selectedCode] || codec.createEmptyGlyph(st.selectedCode);
            cur.x = 0; cur.y = 0; cur.w = 1; cur.h = 1; cur.offsX = 0; cur.offsY = 0;
            font.glyphs[st.selectedCode] = cur;
            codec.recomputeStats(font);
            pushTextToHost();
            renderGlyphCard();
            renderGlyphGrid();
            scheduleDraw();
          });

          var bDel = card.querySelector("#azfvBtnDeleteChar");
          if (bDel) bDel.addEventListener("click", function () {
            deleteCharBlock(st.selectedCode);
          });

          drawMiniGlyph();
        }

        function syncInspectorInputs() {
          var g = font.glyphs[st.selectedCode];
          if (!g) return;
          var set = function (sel, val) {
            var el = root.querySelector(sel);
            if (el) el.value = codec.fmtNum(val);
          };
          set("#azfvInX", g.x);
          set("#azfvInY", g.y);
          set("#azfvInW", g.w);
          set("#azfvInH", g.h);
          set("#azfvInOx", g.offsX);
          set("#azfvInOy", g.offsY);
          syncInspectorMetrics();
        }

        function syncInspectorMetrics() {
          var g = font.glyphs[st.selectedCode];
          var el = root.querySelector("#azfvGlyphMetrics");
          if (!el || !g) return;
          el.innerHTML =
            '<span>Adv: <strong>' + codec.fmtNum(g.w + g.offsX) + "px</strong></span>" +
            '<span>Y↑: <strong>[' + codec.fmtNum(g.offsY) + ".." + codec.fmtNum(g.offsY + g.h) + "]</strong></span>";
        }

        /* ---------- Right Rail: Textures Card ---------- */
        function renderTexturesCard() {
          var card = root.querySelector("#azfvTexCard");
          if (!card) return;
          var rows = "";
          for (var i = 0; i < font.textures.length; i++) {
            var t = font.textures[i];
            var pg = st.pages[i];
            var stTxt = !pg ? "…"
              : pg.status === "ok" ? (pg.width + "×" + pg.height + " · " + (pg.source === "resmod" ? "resmod" : "MEMFS"))
              : pg.status === "missing" ? T("Не найдена", "Missing")
              : T("Ошибка", "Error");
            var cls = pg && pg.status === "ok" ? "is-ok" : "is-miss";
            rows +=
              '<div class="azfv-tex-item">' +
                '<div class="azfv-tex-top">' +
                  '<button type="button" class="azfv-tex-id" data-ftex-focus="' + i + '">#' + i + "</button>" +
                  '<span class="azfv-tex-st ' + cls + '">' + esc(stTxt) + "</span>" +
                  '<button type="button" class="azce-btn is-icon azfv-tex-open" data-ftex-open="' + i + '" title="' + esc(T("Открыть текстуру", "Open texture")) + '">' + fvIcon("ext", 12) + "</button>" +
                "</div>" +
                '<input type="text" class="azce-input azfv-tex-path" data-ftex-path="' + i + '" value="' + esc(t.path) + '" spellcheck="false">' +
              "</div>";
          }

          card.innerHTML =
            '<div class="azfv-card-head">' +
              '<span class="azfv-card-title">' + esc(T("Текстуры ($textures)", "Textures ($textures)")) + "</span>" +
              '<button type="button" class="azce-btn" id="azfvAddTex">+ ' + esc(T("Лист", "Page")) + "</button>" +
            "</div>" +
            '<div class="azfv-tex-list">' + rows + "</div>";

          card.querySelectorAll("[data-ftex-focus]").forEach(function (b) {
            b.addEventListener("click", function () {
              var idx = parseInt(b.getAttribute("data-ftex-focus"), 10) || 0;
              if (st.viewMode === "preview") { st.viewMode = "split"; applyViewMode(); }
              if (atlasCtrl) {
                atlasCtrl.view.activeTexId = idx;
                atlasCtrl.fitToView(st.pages);
              }
              renderAtlasPageTabs();
              syncZoomReadout();
              scheduleDraw();
            });
          });
          card.querySelectorAll("[data-ftex-open]").forEach(function (b) {
            b.addEventListener("click", function () {
              var idx = parseInt(b.getAttribute("data-ftex-open"), 10) || 0;
              var pg = st.pages[idx];
              var target = (pg && (pg.resolvedPath || pg.path)) || (font.textures[idx] && font.textures[idx].path);
              if (target && typeof ctx.onOpenAsset === "function") ctx.onOpenAsset(target);
            });
          });
          card.querySelectorAll("[data-ftex-path]").forEach(function (inp) {
            inp.addEventListener("change", function () {
              var idx = parseInt(inp.getAttribute("data-ftex-path"), 10);
              var nv = normRel(inp.value);
              if (!nv || !font.textures[idx] || font.textures[idx].path === nv) return;
              pushUndo();
              font.textures[idx].path = nv;
              pushTextToHost();
              loadAllTextures();
            });
          });
          var bAdd = card.querySelector("#azfvAddTex");
          if (bAdd) bAdd.addEventListener("click", function () {
            pushUndo();
            var defPath = font.textures.length ? font.textures[font.textures.length - 1].path : "textures/sysfont.tga";
            font.textures.push({ index: font.textures.length, path: defPath, line: 0, span: null });
            codec.recomputeStats(font);
            pushTextToHost();
            loadAllTextures();
            renderGlyphCard();
          });
        }

        /* ---------- Right Rail: Tools Card (Space Width + Grid Generator) ---------- */
        function renderToolsCard() {
          var card = root.querySelector("#azfvToolsCard");
          if (!card) return;
          var sp = font.glyphs[32];
          var spAdv = sp ? (sp.w + sp.offsX) : font.stats.spaceAdvance;

          card.innerHTML =
            '<div class="azfv-card-head">' +
              '<span class="azfv-card-title">' + esc(T("Инструменты", "Tools")) + "</span>" +
            "</div>" +
            '<div class="azfv-form">' +
              '<label class="azfv-row" title="' + esc(T("Ширина пробела ($code 32): size.x + offs.x", "Space advance ($code 32): size.x + offs.x")) + '">' +
                "<span>" + esc(T("Пробел (#32)", "Space (#32)")) + "</span>" +
                '<input type="number" id="azfvSpaceAdv" class="azfv-num-md" step="1" min="1" max="200" value="' + codec.fmtNum(spAdv) + '">' +
              "</label>" +
              '<div class="azfv-grid-box">' +
                '<div class="azfv-grid-title">' + esc(T("Разметка сеткой (моноширинный)", "Uniform grid generator")) + "</div>" +
                '<div class="azfv-pair">' +
                  '<label><span>' + esc(T("Кол.", "Cols")) + '</span><input type="number" id="azfvGridCols" min="1" max="32" value="' + st.gridCols + '"></label>' +
                  '<label><span>' + esc(T("Строк", "Rows")) + '</span><input type="number" id="azfvGridRows" min="1" max="32" value="' + st.gridRows + '"></label>' +
                "</div>" +
                '<label class="azfv-row"><span>' + esc(T("Старт $code", "Start $code")) + '</span><input type="number" id="azfvGridStart" class="azfv-num-md" min="0" max="255" value="' + st.gridStart + '"></label>' +
                '<button type="button" class="azce-btn azfv-full-btn" id="azfvApplyGrid">' + esc(T("Применить сетку к листу", "Apply grid to active page")) + "</button>" +
              "</div>" +
            "</div>";

          var spInp = card.querySelector("#azfvSpaceAdv");
          if (spInp) spInp.addEventListener("change", function () {
            var want = parseFloat(spInp.value);
            if (!isFinite(want) || want < 0) return;
            pushUndo();
            var g32 = font.glyphs[32] || codec.createEmptyGlyph(32);
            g32.offsX = Math.round((want - g32.w) * 1000) / 1000;
            font.glyphs[32] = g32;
            codec.recomputeStats(font);
            pushTextToHost();
            if (st.selectedCode === 32) renderGlyphCard();
            scheduleDraw();
          });

          var bGrid = card.querySelector("#azfvApplyGrid");
          if (bGrid) bGrid.addEventListener("click", function () {
            var cols = parseInt((card.querySelector("#azfvGridCols") || {}).value, 10) || 16;
            var rows = parseInt((card.querySelector("#azfvGridRows") || {}).value, 10) || 16;
            var startC = parseInt((card.querySelector("#azfvGridStart") || {}).value, 10) || 0;
            st.gridCols = cols; st.gridRows = rows; st.gridStart = startC;
            var tid = atlasCtrl ? atlasCtrl.view.activeTexId : 0;
            var pg = st.pages[tid];
            var tw = (pg && pg.width) || 256;
            var th = (pg && pg.height) || 256;
            pushUndo();
            var n = codec.applyUniformGrid(font, tw, th, cols, rows, startC, tid);
            pushTextToHost();
            refreshAllUi();
            if (ctx.onNotify) ctx.onNotify(T("Сетка применена", "Grid applied"), n + " " + T("симв.", "glyphs") + " (" + cols + "×" + rows + ")", "ok");
          });
        }

        function refreshAllUi() {
          updateHeaderStats();
          syncToolbarToggles();
          syncRailVisibility();
          syncUndoButtons();
          syncDirtyUi();
          renderAtlasPageTabs();
          renderGlyphGrid();
          renderGlyphCard();
          renderTexturesCard();
          renderToolsCard();
          scheduleDraw();
        }

        /* ---------- Keyboard Shortcuts (scoped via isActiveBox) ---------- */
        function isTypingTarget(el) {
          if (!el) return false;
          var tag = (el.tagName || "").toUpperCase();
          if (tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable) return true;
          if (tag === "INPUT") {
            var tp = String(el.type || "text").toLowerCase();
            return tp !== "range" && tp !== "checkbox" && tp !== "radio" && tp !== "button" && tp !== "color";
          }
          return false;
        }

        function onKeyDown(ev) {
          if (disposed) return;
          if (!win.AzCustomEditors || !win.AzCustomEditors.isActiveBox(box)) return;
          var mod = (ev.ctrlKey || ev.metaKey) && !ev.altKey;
          var code = ev.code || "";

          if (mod && code === "KeyS") {
            ev.preventDefault();
            ev.stopPropagation();
            doSave();
            return;
          }
          if (isTypingTarget(ev.target)) return;

          if (mod && code === "KeyZ") {
            ev.preventDefault();
            ev.stopPropagation();
            if (ev.shiftKey) doRedo(); else doUndo();
            return;
          }
          if (mod && code === "KeyY") {
            ev.preventDefault();
            ev.stopPropagation();
            doRedo();
            return;
          }
          if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && code === "Digit0") {
            ev.preventDefault();
            if (previewCtrl && st.viewMode !== "atlas") previewCtrl.fitToView(font, st.previewText, currentLayoutOpts());
            if (atlasCtrl && st.viewMode !== "preview") atlasCtrl.fitToView(st.pages);
            syncZoomReadout();
            scheduleDraw();
          }
        }
        win.addEventListener("keydown", onKeyDown, true);

        if (typeof ResizeObserver !== "undefined") {
          resizeObs = new ResizeObserver(function () {
            if (disposed) return;
            var w = root.clientWidth || box.clientWidth || 0;
            if (w <= 0) return;
            var nextWide = w >= 860;
            if (nextWide !== st.isWide) {
              st.isWide = nextWide;
              st.leftOpen = nextWide;
              st.rightOpen = nextWide;
              syncRailVisibility();
            }
            syncSplitOrientation();
            // Re-fit once after the pane settles at its expanded width
            if (Math.abs(w - st.didAutoFitW) > 120) {
              st.didAutoFitW = w;
              if (previewCtrl && st.viewMode !== "atlas") previewCtrl.fitToView(font, st.previewText, currentLayoutOpts());
              if (atlasCtrl && st.viewMode !== "preview") atlasCtrl.fitToView(st.pages);
              syncZoomReadout();
            }
            scheduleDraw();
          });
          resizeObs.observe(root);
        }

        buildShell();
        loadAllTextures();

        return {
          onI18n: function () {
            buildShell();
            scheduleDraw();
          },
          onActivate: function () {
            var w = root.clientWidth || box.clientWidth || 0;
            if (w > 0) {
              var nextWide = w >= 860;
              if (nextWide !== st.isWide) {
                st.isWide = nextWide;
                syncRailVisibility();
              }
            }
            scheduleDraw();
          },
          onDeactivate: function () {},
          onDirtyChange: function (dirty) {
            st.dirty = !!dirty;
            syncDirtyUi();
          },
          onTextUpdate: function (newText) {
            baseOriginalText = String(newText || "");
            var oldTexKey = font.textures.map(function (t) { return t.path; }).join("|");
            font = codec.parseFontScript(baseOriginalText);
            var newTexKey = font.textures.map(function (t) { return t.path; }).join("|");
            st.undoStack = [];
            st.redoStack = [];
            if (oldTexKey !== newTexKey) loadAllTextures();
            refreshAllUi();
          },
          dispose: function () {
            disposed = true;
            if (rafId) { try { win.cancelAnimationFrame(rafId); } catch (_) {} rafId = 0; }
            if (resizeObs) { try { resizeObs.disconnect(); } catch (_) {} resizeObs = null; }
            win.removeEventListener("keydown", onKeyDown, true);
            if (previewCtrl) { previewCtrl.dispose(); previewCtrl = null; }
            if (atlasCtrl) { atlasCtrl.dispose(); atlasCtrl = null; }
          }
        };
      }
    });
  }

  registerEditor();
})(typeof window !== "undefined" ? window : globalThis);
