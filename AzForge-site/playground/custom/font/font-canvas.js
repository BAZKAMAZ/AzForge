/* ==========================================================================
 * AzForge Studio — Font Workshop Canvas Renderers (Preview + Atlas + Mini)
 *
 * 1. Preview Canvas: D3D8-accurate Y-up bottom-baseline text rendering,
 *    per-channel RGBA multiply tinting, optional drop shadow, baseline/box
 *    overlays, glyph click/double-click, and Alt+Drag / mode offset nudging.
 * 2. Atlas Canvas: Interactive texture sheet viewer with all glyph boxes,
 *    pixel grid, drag-to-move, 8-handle resize, and Shift+Drag box creation.
 * 3. Mini Glyph Preview: Single-glyph zoomed readout with baseline & advance.
 * ========================================================================== */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.AzFontCanvas = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function (win) {
  "use strict";

  function codec() { return win.AzFontCodec; }

  /* ---------- Color & Tinted Texture Cache (D3D8 RGBA Modulate) ---------- */
  function parseHexRgb(hex) {
    var s = String(hex || "#ffffff").trim().replace(/^#/, "");
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    if (s.length !== 6) return [255, 255, 255];
    var n = parseInt(s, 16);
    if (isNaN(n)) return [255, 255, 255];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function getTintedCanvas(page, colorHex) {
    if (!page || !page.canvas) return null;
    var norm = String(colorHex || "#ffffff").toLowerCase();
    if (norm === "#ffffff" || norm === "#fff") return page.canvas;
    if (page._tintKey === norm && page._tintCanvas) return page._tintCanvas;

    var rgb = parseHexRgb(norm);
    var w = page.width, h = page.height;
    var c = page._tintCanvas || document.createElement("canvas");
    c.width = w;
    c.height = h;
    var ctx = c.getContext("2d");
    var src = page.rgba;
    if (!src) {
      var sctx = page.canvas.getContext("2d");
      src = sctx.getImageData(0, 0, w, h).data;
    }
    var out = ctx.createImageData(w, h);
    var d = out.data;
    var tr = rgb[0], tg = rgb[1], tb = rgb[2];
    for (var i = 0; i < d.length; i += 4) {
      var a = src[i + 3];
      if (a === 0) {
        d[i] = 0; d[i + 1] = 0; d[i + 2] = 0; d[i + 3] = 0;
      } else {
        d[i]     = (src[i]     * tr + 127) / 255 | 0;
        d[i + 1] = (src[i + 1] * tg + 127) / 255 | 0;
        d[i + 2] = (src[i + 2] * tb + 127) / 255 | 0;
        d[i + 3] = a;
      }
    }
    ctx.putImageData(out, 0, 0);
    page._tintKey = norm;
    page._tintCanvas = c;
    return c;
  }

  function getShadowCanvas(page) {
    if (!page || !page.canvas) return null;
    if (page._shadowCanvas) return page._shadowCanvas;
    var w = page.width, h = page.height;
    var c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    var ctx = c.getContext("2d");
    var src = page.rgba;
    if (!src) {
      src = page.canvas.getContext("2d").getImageData(0, 0, w, h).data;
    }
    var out = ctx.createImageData(w, h);
    var d = out.data;
    for (var i = 0; i < d.length; i += 4) {
      d[i] = 0; d[i + 1] = 0; d[i + 2] = 0; d[i + 3] = src[i + 3];
    }
    ctx.putImageData(out, 0, 0);
    page._shadowCanvas = c;
    return c;
  }

  /* ---------- Background Drawing Helper ---------- */
  function drawStageBackground(ctx, w, h, bgMode) {
    if (bgMode === "light") {
      ctx.fillStyle = "#eef2f8";
      ctx.fillRect(0, 0, w, h);
      return;
    }
    if (bgMode === "game") {
      var grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, "#0b1930");
      grad.addColorStop(1, "#060e1d");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      // Subtle classic menu frame lines
      ctx.strokeStyle = "rgba(120, 175, 255, 0.08)";
      ctx.lineWidth = 1;
      ctx.strokeRect(12.5, 12.5, Math.max(0, w - 25), Math.max(0, h - 25));
      return;
    }
    if (bgMode === "checker") {
      var sz = 12;
      ctx.fillStyle = "#161b26";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#202736";
      for (var y = 0; y < h; y += sz) {
        var rowShift = ((y / sz) | 0) & 1;
        for (var x = rowShift * sz; x < w; x += sz * 2) {
          ctx.fillRect(x, y, sz, sz);
        }
      }
      return;
    }
    // default "dark"
    ctx.fillStyle = "#0b101b";
    ctx.fillRect(0, 0, w, h);
  }

  function syncCanvasDpr(canvas) {
    var rect = canvas.getBoundingClientRect();
    var cssW = Math.max(1, Math.round(rect.width));
    var cssH = Math.max(1, Math.round(rect.height));
    var dpr = Math.min(2, win.devicePixelRatio || 1);
    var pw = Math.round(cssW * dpr);
    var ph = Math.round(cssH * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    return { cssW: cssW, cssH: cssH, dpr: dpr };
  }

  function safeDrawGlyphFromPage(ctx, img, page, coordX, coordY, sizeW, sizeH, dx, dy, dw, dh) {
    if (!img || !page || sizeW <= 0 || sizeH <= 0 || dw <= 0 || dh <= 0) return;
    var sx = Math.max(0, coordX);
    var sy = Math.max(0, coordY);
    var ex = Math.min(page.width, coordX + sizeW);
    var ey = Math.min(page.height, coordY + sizeH);
    var sw = ex - sx;
    var sh = ey - sy;
    if (sw <= 0.01 || sh <= 0.01) return;

    // Adjust destination rect proportionally if source was clipped at texture edge
    var rx0 = (sx - coordX) / sizeW;
    var ry0 = (sy - coordY) / sizeH;
    var rw = sw / sizeW;
    var rh = sh / sizeH;
    ctx.drawImage(img, sx, sy, sw, sh, dx + dw * rx0, dy + dh * ry0, dw * rw, dh * rh);
  }

  /* ---------- 1. Live Text Preview Canvas Controller ---------- */
  function createPreviewController(canvas, callbacks) {
    callbacks = callbacks || {};
    var view = {
      zoom: 1.5,
      panX: 0,
      panY: 0,
      bg: "dark",
      linear: true,
      showBaseline: true,
      showBoxes: true,
      showShadow: false,
      color: "#ffffff",
      dragOffsetMode: false
    };

    var lastLayout = null;
    var lastOrigin = { x: 0, y: 0 };
    var lastFont = null;
    var lastPages = [];
    var lastText = "";
    var lastLayoutOpts = {};
    var selectedCode = -1;
    var hoveredIdx = -1;
    var drag = null; // { mode: "pan"|"offs", startX, startY, startPanX, startPanY, code, startOx, startOy, scaleX, scaleY, edited }
    var disposed = false;

    function computeOrigin(cssW, cssH, lay) {
      var cx = (lay.minX + lay.maxX) * 0.5;
      var cy = (lay.minY + lay.maxY) * 0.5;
      return {
        x: cssW * 0.5 - cx * view.zoom + view.panX,
        y: cssH * 0.5 - cy * view.zoom + view.panY
      };
    }

    function hitTestGlyph(cssX, cssY) {
      if (!lastLayout) return null;
      var ox = lastOrigin.x, oy = lastOrigin.y, z = view.zoom;
      var gs = lastLayout.glyphs;
      for (var i = gs.length - 1; i >= 0; i--) {
        var g = gs[i];
        if (g.isSpacer) continue;
        var l = ox + g.left * z;
        var t = oy + g.top * z;
        var r = ox + g.right * z;
        var b = oy + g.bottom * z;
        var pad = Math.max(2, Math.min(6, (16 - (r - l)) * 0.5));
        var padY = Math.max(2, Math.min(6, (16 - (b - t)) * 0.5));
        if (cssX >= l - pad && cssX <= r + pad && cssY >= t - padY && cssY <= b + padY) {
          return g;
        }
      }
      return null;
    }

    function render(font, pages, text, layoutOpts, selCode) {
      if (disposed || !canvas || !font || !codec()) return null;
      lastFont = font;
      lastPages = pages || [];
      lastText = text;
      lastLayoutOpts = layoutOpts || {};
      selectedCode = selCode != null ? selCode : -1;

      var dim = syncCanvasDpr(canvas);
      var ctx = canvas.getContext("2d");
      ctx.save();
      ctx.scale(dim.dpr, dim.dpr);
      drawStageBackground(ctx, dim.cssW, dim.cssH, view.bg);

      var lay = codec().layoutText(font, text, lastLayoutOpts);
      lastLayout = lay;
      var origin = computeOrigin(dim.cssW, dim.cssH, lay);
      lastOrigin = origin;
      var ox = origin.x, oy = origin.y, z = view.zoom;

      // Baseline & metric guide lines per line
      if (view.showBaseline) {
        ctx.save();
        var lightBg = view.bg === "light";
        var xStart = Math.max(8, ox + Math.min(0, lay.minX) * z - 28);
        var xEnd = Math.min(dim.cssW - 8, ox + Math.max(lay.advanceWidth, lay.maxX) * z + 28);

        for (var li = 0; li < lay.lines.length; li++) {
          var ln = lay.lines[li];
          var by = Math.round(oy + ln.baselineY * z) + 0.5;
          // Baseline (y = 0 in Y-up)
          ctx.strokeStyle = lightBg ? "rgba(2, 132, 199, 0.55)" : "rgba(56, 189, 248, 0.55)";
          ctx.lineWidth = 1;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(xStart, by);
          ctx.lineTo(xEnd, by);
          ctx.stroke();

          // Pen origin vertical tick
          var px0 = Math.round(ox + ln.shiftX * z) + 0.5;
          ctx.strokeStyle = lightBg ? "rgba(15, 23, 42, 0.3)" : "rgba(148, 163, 184, 0.35)";
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(px0, by - 14);
          ctx.lineTo(px0, by + 8);
          ctx.stroke();

          if (li === 0) {
            ctx.fillStyle = lightBg ? "rgba(2, 132, 199, 0.78)" : "rgba(56, 189, 248, 0.78)";
            ctx.font = "9.5px 'JetBrains Mono', monospace";
            ctx.fillText("y=0", Math.max(8, Math.min(xStart + 2, dim.cssW - 28)), by + 10);
          }
        }
        ctx.restore();
      }

      // Render glyphs
      var gs = lay.glyphs;
      ctx.imageSmoothingEnabled = !!view.linear;
      ctx.imageSmoothingQuality = "high";

      for (var i = 0; i < gs.length; i++) {
        var g = gs[i];
        if (g.isSpace || g.isSpacer) continue;

        var page = lastPages[g.texId];
        var dx = ox + g.left * z;
        var dy = oy + g.top * z;
        var dw = g.size.w * lay.scaleX * z;
        var dh = g.size.h * lay.scaleY * z;

        if (page && page.canvas) {
          if (view.showShadow) {
            var shImg = getShadowCanvas(page);
            if (shImg) {
              ctx.save();
              ctx.globalAlpha = 0.58;
              var shOff = Math.max(1, 2 * z * Math.min(lay.scaleX, lay.scaleY));
              safeDrawGlyphFromPage(ctx, shImg, page, g.coord.x, g.coord.y, g.size.w, g.size.h, dx + shOff, dy + shOff, dw, dh);
              ctx.restore();
            }
          }
          var img = getTintedCanvas(page, view.color);
          safeDrawGlyphFromPage(ctx, img, page, g.coord.x, g.coord.y, g.size.w, g.size.h, dx, dy, dw, dh);
        } else {
          // Missing texture page indicator
          ctx.save();
          ctx.fillStyle = "rgba(239, 68, 68, 0.16)";
          ctx.strokeStyle = "rgba(239, 68, 68, 0.72)";
          ctx.lineWidth = 1;
          ctx.fillRect(dx, dy, Math.max(6, dw), Math.max(6, dh));
          ctx.strokeRect(dx + 0.5, dy + 0.5, Math.max(5, dw - 1), Math.max(5, dh - 1));
          ctx.restore();
        }
      }

      // Debug boxes / spacers / hovered & selected glyph highlights
      var lightMode = view.bg === "light";
      for (var j = 0; j < gs.length; j++) {
        var gl = gs[j];
        var x0 = ox + gl.left * z;
        var y0 = oy + gl.top * z;
        var bw = (gl.right - gl.left) * z;
        var bh = (gl.bottom - gl.top) * z;

        if (gl.isSpacer) {
          if (view.showBoxes) {
            ctx.save();
            ctx.fillStyle = "rgba(251, 191, 36, 0.10)";
            ctx.strokeStyle = "rgba(251, 191, 36, 0.55)";
            ctx.setLineDash([3, 3]);
            ctx.fillRect(x0, y0, bw, bh);
            ctx.strokeRect(x0 + 0.5, y0 + 0.5, Math.max(1, bw - 1), Math.max(1, bh - 1));
            ctx.fillStyle = "rgba(251, 191, 36, 0.9)";
            ctx.font = "10px 'JetBrains Mono', monospace";
            ctx.fillText(gl.ch, x0 + 3, y0 + 11);
            ctx.restore();
          }
          continue;
        }

        var isSel = gl.code === selectedCode;
        var isHov = gl.index === hoveredIdx;

        if (gl.isSpace) {
          if (view.showBoxes || isSel || isHov) {
            ctx.save();
            ctx.strokeStyle = isSel ? "#34d399" : (isHov ? "#38bdf8" : (lightMode ? "rgba(15,23,42,0.22)" : "rgba(148,163,184,0.28)"));
            ctx.lineWidth = isSel ? 1.5 : 1;
            ctx.setLineDash([2, 3]);
            var spY = oy + (gl.bottom) * z;
            ctx.beginPath();
            ctx.moveTo(x0, spY - 6);
            ctx.lineTo(x0, spY);
            ctx.lineTo(x0 + bw, spY);
            ctx.lineTo(x0 + bw, spY - 6);
            ctx.stroke();
            ctx.restore();
          }
          continue;
        }

        if (view.showBoxes || isSel || isHov) {
          ctx.save();
          if (isSel) {
            ctx.strokeStyle = "#34d399";
            ctx.lineWidth = 2;
            ctx.strokeRect(x0 + 0.5, y0 + 0.5, Math.max(2, bw - 1), Math.max(2, bh - 1));
            // Draw advance bracket under baseline
            var penScreen = ox + gl.penX * z;
            var advEnd = ox + (gl.penX + gl.advance) * z;
            var baseScreen = oy + gl.baselineY * z;
            ctx.strokeStyle = "rgba(52, 211, 153, 0.85)";
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(penScreen, baseScreen + 4);
            ctx.lineTo(advEnd, baseScreen + 4);
            ctx.moveTo(penScreen, baseScreen + 1);
            ctx.lineTo(penScreen, baseScreen + 7);
            ctx.moveTo(advEnd, baseScreen + 1);
            ctx.lineTo(advEnd, baseScreen + 7);
            ctx.stroke();
          } else if (isHov) {
            ctx.strokeStyle = "#38bdf8";
            ctx.lineWidth = 1.5;
            ctx.strokeRect(x0 + 0.5, y0 + 0.5, Math.max(2, bw - 1), Math.max(2, bh - 1));
          } else if (gl.isPlaceholder) {
            ctx.strokeStyle = "rgba(251, 191, 36, 0.85)";
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 2]);
            ctx.strokeRect(x0 - 2.5, y0 - 2.5, Math.max(6, bw + 5), Math.max(6, bh + 5));
          } else {
            ctx.strokeStyle = lightMode ? "rgba(15, 23, 42, 0.22)" : "rgba(148, 163, 184, 0.28)";
            ctx.lineWidth = 1;
            ctx.strokeRect(x0 + 0.5, y0 + 0.5, Math.max(1, bw - 1), Math.max(1, bh - 1));
          }
          ctx.restore();
        }
      }

      // Floating hovered glyph tooltip
      if (hoveredIdx >= 0 && hoveredIdx < gs.length && !drag) {
        var hg = gs[hoveredIdx];
        if (hg && !hg.isSpacer) {
          var txt = (hg.isSpace ? "SPC" : "'" + hg.ch + "'") +
            " #" + hg.code + " (0x" + codec().hexByte(hg.code) + ")" +
            " · " + codec().fmtNum(hg.size.w) + "×" + codec().fmtNum(hg.size.h) +
            " · offs " + codec().fmtNum(hg.offs.x) + "," + codec().fmtNum(hg.offs.y);
          ctx.save();
          ctx.font = "11px 'JetBrains Mono', monospace";
          var tw = ctx.measureText(txt).width + 14;
          var tx = Math.min(dim.cssW - tw - 8, Math.max(8, ox + hg.left * z));
          var ty = Math.max(8, oy + hg.top * z - 26);
          ctx.fillStyle = "rgba(9, 14, 24, 0.92)";
          ctx.strokeStyle = "rgba(56, 189, 248, 0.5)";
          ctx.lineWidth = 1;
          ctx.fillRect(tx, ty, tw, 20);
          ctx.strokeRect(tx + 0.5, ty + 0.5, tw - 1, 19);
          ctx.fillStyle = "#e2e8f0";
          ctx.fillText(txt, tx + 7, ty + 14);
          ctx.restore();
        }
      }

      ctx.restore();
      return lay;
    }

    function fitToView(font, text, layoutOpts) {
      if (!canvas || !font || !codec()) return;
      var rect = canvas.getBoundingClientRect();
      var cw = rect.width || 0;
      var ch = rect.height || 0;
      if (cw < 40 || ch < 40) return;
      var lay = codec().layoutText(font, text, layoutOpts || lastLayoutOpts);
      var vw = Math.max(24, lay.visualWidth, lay.advanceWidth);
      var vh = Math.max(20, lay.visualHeight);
      var fitZ = Math.min((cw - 56) / vw, (ch - 52) / vh);
      view.zoom = Math.max(0.45, Math.min(2.5, Math.round(fitZ * 20) / 20));
      view.panX = 0;
      view.panY = 0;
      if (callbacks.onViewChange) callbacks.onViewChange(view);
    }

    function onWheel(ev) {
      ev.preventDefault();
      var rect = canvas.getBoundingClientRect();
      var mx = ev.clientX - rect.left;
      var my = ev.clientY - rect.top;
      var oldZ = view.zoom;
      var factor = Math.pow(1.0018, -ev.deltaY);
      var nextZ = Math.max(0.25, Math.min(12.0, oldZ * factor));
      if (Math.abs(nextZ - oldZ) < 1e-5) return;
      var ratio = nextZ / oldZ;
      var cx = rect.width * 0.5;
      var cy = rect.height * 0.5;
      view.panX = (mx - cx) - (mx - cx - view.panX) * ratio;
      view.panY = (my - cy) - (my - cy - view.panY) * ratio;
      view.zoom = nextZ;
      if (callbacks.onViewChange) callbacks.onViewChange(view);
      if (callbacks.onNeedRedraw) callbacks.onNeedRedraw();
    }

    function onPointerDown(ev) {
      var rect = canvas.getBoundingClientRect();
      var mx = ev.clientX - rect.left;
      var my = ev.clientY - rect.top;
      try { canvas.setPointerCapture(ev.pointerId); } catch (_) {}

      if (ev.button === 1 || ev.button === 2) {
        drag = { mode: "pan", startX: mx, startY: my, startPanX: view.panX, startPanY: view.panY };
        canvas.style.cursor = "grabbing";
        return;
      }

      var hit = hitTestGlyph(mx, my);
      if (hit) {
        if (callbacks.onSelectCode) callbacks.onSelectCode(hit.code, hit.index);
        if ((ev.altKey || view.dragOffsetMode) && lastFont && lastFont.glyphs[hit.code]) {
          var fg = lastFont.glyphs[hit.code];
          drag = {
            mode: "offs",
            startX: mx,
            startY: my,
            code: hit.code,
            startOx: fg.offsX,
            startOy: fg.offsY,
            scaleX: (lastLayout && lastLayout.scaleX) || 1,
            scaleY: (lastLayout && lastLayout.scaleY) || 1,
            edited: false
          };
          canvas.style.cursor = "move";
          return;
        }
        // Regular click selects; dragging starts panning if user moves mouse
        drag = { mode: "pan", startX: mx, startY: my, startPanX: view.panX, startPanY: view.panY };
      } else {
        drag = { mode: "pan", startX: mx, startY: my, startPanX: view.panX, startPanY: view.panY };
        canvas.style.cursor = "grabbing";
      }
    }

    function onPointerMove(ev) {
      var rect = canvas.getBoundingClientRect();
      var mx = ev.clientX - rect.left;
      var my = ev.clientY - rect.top;

      if (drag) {
        var dx = mx - drag.startX;
        var dy = my - drag.startY;
        if (drag.mode === "pan") {
          view.panX = drag.startPanX + dx;
          view.panY = drag.startPanY + dy;
          if (callbacks.onNeedRedraw) callbacks.onNeedRedraw();
        } else if (drag.mode === "offs") {
          if (!drag.edited && (Math.abs(dx) > 1 || Math.abs(dy) > 1)) {
            drag.edited = true;
            if (callbacks.onBeginEdit) callbacks.onBeginEdit();
          }
          if (drag.edited) {
            var dOx = dx / (view.zoom * drag.scaleX);
            // Y-up: dragging UP (negative screen dy) increases offsY
            var dOy = -dy / (view.zoom * drag.scaleY);
            var step = ev.shiftKey ? 0.5 : 1;
            var newOx = Math.round((drag.startOx + dOx) / step) * step;
            var newOy = Math.round((drag.startOy + dOy) / step) * step;
            if (callbacks.onOffsetDrag) callbacks.onOffsetDrag(drag.code, newOx, newOy);
          }
        }
        return;
      }

      var hit = hitTestGlyph(mx, my);
      var nextHov = hit ? hit.index : -1;
      canvas.style.cursor = hit ? ((ev.altKey || view.dragOffsetMode) ? "move" : "pointer") : "grab";
      if (nextHov !== hoveredIdx) {
        hoveredIdx = nextHov;
        if (callbacks.onNeedRedraw) callbacks.onNeedRedraw();
      }
    }

    function onPointerUp(ev) {
      if (drag) {
        var wasOffsEdited = drag.mode === "offs" && drag.edited;
        drag = null;
        canvas.style.cursor = "grab";
        try { canvas.releasePointerCapture(ev.pointerId); } catch (_) {}
        if (wasOffsEdited && callbacks.onCommitEdit) callbacks.onCommitEdit();
      }
    }

    function onDblClick(ev) {
      var rect = canvas.getBoundingClientRect();
      var hit = hitTestGlyph(ev.clientX - rect.left, ev.clientY - rect.top);
      if (hit && callbacks.onJumpToCode) {
        callbacks.onJumpToCode(hit.code);
      }
    }

    function onContextMenu(ev) { ev.preventDefault(); }
    function onPointerLeave() {
      if (!drag && hoveredIdx !== -1) {
        hoveredIdx = -1;
        if (callbacks.onNeedRedraw) callbacks.onNeedRedraw();
      }
    }

    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("pointerleave", onPointerLeave);
    canvas.addEventListener("dblclick", onDblClick);
    canvas.addEventListener("contextmenu", onContextMenu);

    return {
      view: view,
      render: render,
      fitToView: fitToView,
      dispose: function () {
        disposed = true;
        canvas.removeEventListener("wheel", onWheel);
        canvas.removeEventListener("pointerdown", onPointerDown);
        canvas.removeEventListener("pointermove", onPointerMove);
        canvas.removeEventListener("pointerup", onPointerUp);
        canvas.removeEventListener("pointercancel", onPointerUp);
        canvas.removeEventListener("pointerleave", onPointerLeave);
        canvas.removeEventListener("dblclick", onDblClick);
        canvas.removeEventListener("contextmenu", onContextMenu);
      }
    };
  }

  /* ---------- 2. Interactive Texture Atlas Canvas Controller ---------- */
  var HANDLE_CURSORS = {
    nw: "nwse-resize", se: "nwse-resize",
    ne: "nesw-resize", sw: "nesw-resize",
    n: "ns-resize", s: "ns-resize",
    e: "ew-resize", w: "ew-resize"
  };

  function createAtlasController(canvas, callbacks) {
    callbacks = callbacks || {};
    var view = {
      zoom: 2.0,
      panX: 0,
      panY: 0,
      bg: "checker",
      linear: false,
      showAllBoxes: true,
      showLabels: true,
      showPixelGrid: true,
      activeTexId: 0
    };

    var lastFont = null;
    var lastPages = [];
    var selectedCode = -1;
    var hoveredCode = -1;
    var lastOrigin = { x: 0, y: 0, tw: 256, th: 256 };
    var drag = null;
    var disposed = false;

    function pageSize() {
      var p = lastPages[view.activeTexId];
      return { w: (p && p.width) || 256, h: (p && p.height) || 256 };
    }

    function toTexCoords(cssX, cssY) {
      return {
        x: (cssX - lastOrigin.x) / view.zoom,
        y: (cssY - lastOrigin.y) / view.zoom
      };
    }

    function toCssCoords(tx, ty) {
      return {
        x: lastOrigin.x + tx * view.zoom,
        y: lastOrigin.y + ty * view.zoom
      };
    }

    function getHandlesForGlyph(g) {
      var p0 = toCssCoords(g.x, g.y);
      var p1 = toCssCoords(g.x + g.w, g.y + g.h);
      var mx = (p0.x + p1.x) * 0.5;
      var my = (p0.y + p1.y) * 0.5;
      return [
        { id: "nw", x: p0.x, y: p0.y },
        { id: "n",  x: mx,   y: p0.y },
        { id: "ne", x: p1.x, y: p0.y },
        { id: "e",  x: p1.x, y: my   },
        { id: "se", x: p1.x, y: p1.y },
        { id: "s",  x: mx,   y: p1.y },
        { id: "sw", x: p0.x, y: p1.y },
        { id: "w",  x: p0.x, y: my   }
      ];
    }

    function hitHandle(cssX, cssY, g) {
      if (!g || g.texId !== view.activeTexId) return null;
      var hs = getHandlesForGlyph(g);
      for (var i = 0; i < hs.length; i++) {
        if (Math.abs(cssX - hs[i].x) <= 6 && Math.abs(cssY - hs[i].y) <= 6) {
          return hs[i].id;
        }
      }
      return null;
    }

    function hitGlyphOnAtlas(tx, ty) {
      if (!lastFont || !codec()) return null;
      // Prefer currently selected glyph first if pointer is inside it
      if (selectedCode >= 0 && lastFont.glyphs[selectedCode]) {
        var sg = lastFont.glyphs[selectedCode];
        if (sg.texId === view.activeTexId && !codec().isPlaceholderGlyph(sg) &&
            tx >= sg.x && tx <= sg.x + sg.w && ty >= sg.y && ty <= sg.y + sg.h) {
          return sg;
        }
      }
      var best = null;
      var bestArea = Infinity;
      for (var c = 0; c < 256; c++) {
        var g = lastFont.glyphs[c];
        if (!g || g.texId !== view.activeTexId || codec().isPlaceholderGlyph(g)) continue;
        if (tx >= g.x && tx <= g.x + g.w && ty >= g.y && ty <= g.y + g.h) {
          var area = g.w * g.h;
          if (area < bestArea) { bestArea = area; best = g; }
        }
      }
      return best;
    }

    function render(font, pages, selCode, charset) {
      if (disposed || !canvas || !font || !codec()) return;
      lastFont = font;
      lastPages = pages || [];
      selectedCode = selCode != null ? selCode : -1;
      var cs = charset === "cp1252" ? "cp1252" : "cp1251";

      var dim = syncCanvasDpr(canvas);
      var ctx = canvas.getContext("2d");
      ctx.save();
      ctx.scale(dim.dpr, dim.dpr);
      drawStageBackground(ctx, dim.cssW, dim.cssH, view.bg);

      var page = lastPages[view.activeTexId];
      var tw = (page && page.width) || 256;
      var th = (page && page.height) || 256;
      var z = view.zoom;
      var ox = Math.round(dim.cssW * 0.5 - tw * 0.5 * z + view.panX);
      var oy = Math.round(dim.cssH * 0.5 - th * 0.5 * z + view.panY);
      lastOrigin = { x: ox, y: oy, tw: tw, th: th };

      // Texture sheet backdrop + image
      var dw = tw * z, dh = th * z;
      if (page && page.canvas) {
        ctx.imageSmoothingEnabled = !!view.linear;
        ctx.drawImage(page.canvas, ox, oy, dw, dh);
      } else {
        ctx.fillStyle = "rgba(239, 68, 68, 0.12)";
        ctx.fillRect(ox, oy, dw, dh);
        ctx.fillStyle = "#f87171";
        ctx.font = "12px 'JetBrains Mono', monospace";
        ctx.fillText("Missing texture page #" + view.activeTexId, ox + 12, oy + 24);
      }

      // Sheet outer frame
      ctx.strokeStyle = view.bg === "light" ? "rgba(15, 23, 42, 0.35)" : "rgba(148, 163, 184, 0.35)";
      ctx.lineWidth = 1;
      ctx.strokeRect(ox - 0.5, oy - 0.5, dw + 1, dh + 1);

      // Crisp 1px pixel grid when zoomed in >= 6x
      if (view.showPixelGrid && z >= 6) {
        ctx.save();
        ctx.strokeStyle = view.bg === "light" ? "rgba(15, 23, 42, 0.10)" : "rgba(255, 255, 255, 0.08)";
        ctx.lineWidth = 1;
        var xStart = Math.max(0, Math.floor(-ox / z));
        var xEnd = Math.min(tw, Math.ceil((dim.cssW - ox) / z));
        var yStart = Math.max(0, Math.floor(-oy / z));
        var yEnd = Math.min(th, Math.ceil((dim.cssH - oy) / z));
        ctx.beginPath();
        for (var gx = xStart; gx <= xEnd; gx++) {
          var sx = Math.round(ox + gx * z) + 0.5;
          ctx.moveTo(sx, oy + yStart * z);
          ctx.lineTo(sx, oy + yEnd * z);
        }
        for (var gy = yStart; gy <= yEnd; gy++) {
          var sy = Math.round(oy + gy * z) + 0.5;
          ctx.moveTo(ox + xStart * z, sy);
          ctx.lineTo(ox + xEnd * z, sy);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Draw all glyph boxes on active page
      if (view.showAllBoxes) {
        for (var c = 0; c < 256; c++) {
          var g = font.glyphs[c];
          if (!g || g.texId !== view.activeTexId || c === selectedCode) continue;
          if (codec().isPlaceholderGlyph(g)) continue;
          var rx = ox + g.x * z;
          var ry = oy + g.y * z;
          var rw = g.w * z;
          var rh = g.h * z;
          var outOfBounds = g.x < 0 || g.y < 0 || g.x + g.w > tw + 0.01 || g.y + g.h > th + 0.01;
          var isHov = c === hoveredCode;

          ctx.strokeStyle = outOfBounds
            ? "rgba(248, 113, 113, 0.85)"
            : (isHov ? "#38bdf8" : "rgba(56, 189, 248, 0.36)");
          ctx.lineWidth = isHov ? 1.5 : 1;
          ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1));

          if (view.showLabels && rw >= 16 && rh >= 14) {
            var lbl = codec().codeLabel(c, cs);
            ctx.fillStyle = isHov ? "rgba(56, 189, 248, 0.92)" : "rgba(9, 14, 24, 0.72)";
            ctx.fillRect(rx + 1, ry + 1, Math.min(rw - 2, Math.max(14, lbl.length * 7 + 6)), 13);
            ctx.fillStyle = isHov ? "#04121f" : "#cbd5e1";
            ctx.font = "10px 'JetBrains Mono', monospace";
            ctx.fillText(lbl, rx + 4, ry + 11);
          }
        }
      }

      // Draw selected glyph box + 8 resize handles
      if (selectedCode >= 0 && font.glyphs[selectedCode]) {
        var sg = font.glyphs[selectedCode];
        if (sg.texId === view.activeTexId) {
          var srx = ox + sg.x * z;
          var sry = oy + sg.y * z;
          var srw = sg.w * z;
          var srh = sg.h * z;

          ctx.save();
          ctx.fillStyle = "rgba(52, 211, 153, 0.12)";
          ctx.fillRect(srx, sry, srw, srh);
          ctx.strokeStyle = "#34d399";
          ctx.lineWidth = 2;
          ctx.strokeRect(srx + 0.5, sry + 0.5, Math.max(2, srw - 1), Math.max(2, srh - 1));

          var hs = getHandlesForGlyph(sg);
          for (var hi = 0; hi < hs.length; hi++) {
            ctx.fillStyle = "#34d399";
            ctx.strokeStyle = "#06141e";
            ctx.lineWidth = 1.25;
            ctx.fillRect(hs[hi].x - 3.5, hs[hi].y - 3.5, 7, 7);
            ctx.strokeRect(hs[hi].x - 3.5, hs[hi].y - 3.5, 7, 7);
          }

          // Coordinate tag above box
          var tag = codec().codeLabel(sg.code, cs) + " #" + sg.code + " · " +
            codec().fmtNum(sg.x) + "," + codec().fmtNum(sg.y) + " (" +
            codec().fmtNum(sg.w) + "×" + codec().fmtNum(sg.h) + ")";
          ctx.font = "11px 'JetBrains Mono', monospace";
          var tagW = ctx.measureText(tag).width + 12;
          var tagX = Math.max(4, Math.min(dim.cssW - tagW - 4, srx));
          var tagY = sry >= 26 ? (sry - 23) : (sry + srh + 6);
          ctx.fillStyle = "rgba(6, 20, 26, 0.92)";
          ctx.strokeStyle = "#34d399";
          ctx.lineWidth = 1;
          ctx.fillRect(tagX, tagY, tagW, 19);
          ctx.strokeRect(tagX + 0.5, tagY + 0.5, tagW - 1, 18);
          ctx.fillStyle = "#a7f3d0";
          ctx.fillText(tag, tagX + 6, tagY + 13);
          ctx.restore();
        }
      }

      // Live Shift+Drag box creation marquee
      if (drag && drag.mode === "create") {
        var cx0 = ox + drag.curX * z;
        var cy0 = oy + drag.curY * z;
        var cw0 = drag.curW * z;
        var ch0 = drag.curH * z;
        ctx.save();
        ctx.fillStyle = "rgba(56, 189, 248, 0.16)";
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.fillRect(cx0, cy0, cw0, ch0);
        ctx.strokeRect(cx0 + 0.5, cy0 + 0.5, Math.max(1, cw0 - 1), Math.max(1, ch0 - 1));
        ctx.restore();
      }

      ctx.restore();
    }

    function fitToView(pages) {
      if (pages) lastPages = pages;
      if (!canvas) return;
      var rect = canvas.getBoundingClientRect();
      var cw = rect.width || 0;
      var ch = rect.height || 0;
      if (cw < 40 || ch < 40) return;
      var sz = pageSize();
      var fitZ = Math.min((cw - 36) / sz.w, (ch - 36) / sz.h);
      view.zoom = Math.max(0.5, Math.min(8.0, Math.round(fitZ * 20) / 20));
      view.panX = 0;
      view.panY = 0;
      if (callbacks.onViewChange) callbacks.onViewChange(view);
    }

    function focusGlyph(g) {
      if (!g || !canvas) return;
      var sz = pageSize();
      if (g.texId !== view.activeTexId) {
        view.activeTexId = g.texId;
      }
      var rect = canvas.getBoundingClientRect();
      var cw = Math.max(120, rect.width || 500);
      var ch = Math.max(120, rect.height || 360);
      var gw = Math.max(12, g.w);
      var gh = Math.max(12, g.h);
      var targetZ = Math.min((cw * 0.45) / gw, (ch * 0.45) / gh);
      view.zoom = Math.max(1.5, Math.min(10.0, Math.round(targetZ * 4) / 4));
      var gcx = g.x + g.w * 0.5;
      var gcy = g.y + g.h * 0.5;
      view.panX = (sz.w * 0.5 - gcx) * view.zoom;
      view.panY = (sz.h * 0.5 - gcy) * view.zoom;
      if (callbacks.onViewChange) callbacks.onViewChange(view);
    }

    function onWheel(ev) {
      ev.preventDefault();
      var rect = canvas.getBoundingClientRect();
      var mx = ev.clientX - rect.left;
      var my = ev.clientY - rect.top;
      var oldZ = view.zoom;
      var factor = Math.pow(1.0018, -ev.deltaY);
      var nextZ = Math.max(0.5, Math.min(24.0, oldZ * factor));
      if (Math.abs(nextZ - oldZ) < 1e-5) return;
      var ratio = nextZ / oldZ;
      var cx = rect.width * 0.5;
      var cy = rect.height * 0.5;
      view.panX = (mx - cx) - (mx - cx - view.panX) * ratio;
      view.panY = (my - cy) - (my - cy - view.panY) * ratio;
      view.zoom = nextZ;
      if (callbacks.onViewChange) callbacks.onViewChange(view);
      if (callbacks.onNeedRedraw) callbacks.onNeedRedraw();
    }

    function onPointerDown(ev) {
      var rect = canvas.getBoundingClientRect();
      var mx = ev.clientX - rect.left;
      var my = ev.clientY - rect.top;
      try { canvas.setPointerCapture(ev.pointerId); } catch (_) {}

      if (ev.button === 1 || ev.button === 2) {
        drag = { mode: "pan", startX: mx, startY: my, startPanX: view.panX, startPanY: view.panY };
        canvas.style.cursor = "grabbing";
        return;
      }

      var tc = toTexCoords(mx, my);
      var sg = (selectedCode >= 0 && lastFont && lastFont.glyphs[selectedCode]) ? lastFont.glyphs[selectedCode] : null;

      // 1. Shift+Drag creates/redraws box for selected code
      if (ev.shiftKey && selectedCode >= 0) {
        var sx0 = Math.max(0, Math.min(lastOrigin.tw, Math.round(tc.x)));
        var sy0 = Math.max(0, Math.min(lastOrigin.th, Math.round(tc.y)));
        drag = { mode: "create", anchorX: sx0, anchorY: sy0, curX: sx0, curY: sy0, curW: 1, curH: 1, edited: false };
        canvas.style.cursor = "crosshair";
        return;
      }

      // 2. Resize handles on selected glyph
      if (sg) {
        var hId = hitHandle(mx, my, sg);
        if (hId) {
          drag = {
            mode: "resize",
            handle: hId,
            code: sg.code,
            startTexX: tc.x,
            startTexY: tc.y,
            origX: sg.x, origY: sg.y, origW: sg.w, origH: sg.h,
            edited: false
          };
          canvas.style.cursor = HANDLE_CURSORS[hId] || "move";
          return;
        }
      }

      // 3. Click / drag glyph box
      var hit = hitGlyphOnAtlas(tc.x, tc.y);
      if (hit) {
        if (callbacks.onSelectCode) callbacks.onSelectCode(hit.code);
        drag = {
          mode: "move",
          code: hit.code,
          startTexX: tc.x,
          startTexY: tc.y,
          origX: hit.x, origY: hit.y, origW: hit.w, origH: hit.h,
          edited: false
        };
        canvas.style.cursor = "move";
        return;
      }

      // 4. Empty area -> pan
      drag = { mode: "pan", startX: mx, startY: my, startPanX: view.panX, startPanY: view.panY };
      canvas.style.cursor = "grabbing";
    }

    function onPointerMove(ev) {
      var rect = canvas.getBoundingClientRect();
      var mx = ev.clientX - rect.left;
      var my = ev.clientY - rect.top;
      var tc = toTexCoords(mx, my);

      // Report pixel coordinate under cursor
      if (callbacks.onHoverPixel) {
        var px = Math.floor(tc.x), py = Math.floor(tc.y);
        var pg = lastPages[view.activeTexId];
        var rgba = null;
        if (pg && pg.rgba && px >= 0 && py >= 0 && px < pg.width && py < pg.height) {
          var off = (py * pg.width + px) * 4;
          rgba = [pg.rgba[off], pg.rgba[off + 1], pg.rgba[off + 2], pg.rgba[off + 3]];
        }
        callbacks.onHoverPixel(px, py, rgba);
      }

      if (drag) {
        var step = ev.altKey ? 0.5 : 1;
        if (drag.mode === "pan") {
          view.panX = drag.startPanX + (mx - drag.startX);
          view.panY = drag.startPanY + (my - drag.startY);
          if (callbacks.onNeedRedraw) callbacks.onNeedRedraw();
          return;
        }
        if (drag.mode === "create") {
          var x2 = Math.max(0, Math.min(lastOrigin.tw, Math.round(tc.x)));
          var y2 = Math.max(0, Math.min(lastOrigin.th, Math.round(tc.y)));
          drag.curX = Math.min(drag.anchorX, x2);
          drag.curY = Math.min(drag.anchorY, y2);
          drag.curW = Math.max(1, Math.abs(x2 - drag.anchorX));
          drag.curH = Math.max(1, Math.abs(y2 - drag.anchorY));
          drag.edited = drag.curW >= 2 || drag.curH >= 2;
          if (callbacks.onNeedRedraw) callbacks.onNeedRedraw();
          return;
        }
        var dtx = tc.x - drag.startTexX;
        var dty = tc.y - drag.startTexY;
        if (!drag.edited && (Math.abs(dtx) * view.zoom > 2 || Math.abs(dty) * view.zoom > 2)) {
          drag.edited = true;
          if (callbacks.onBeginEdit) callbacks.onBeginEdit();
        }
        if (!drag.edited) return;

        if (drag.mode === "move") {
          var nx = Math.round((drag.origX + dtx) / step) * step;
          var ny = Math.round((drag.origY + dty) / step) * step;
          nx = Math.max(0, Math.min(lastOrigin.tw - drag.origW, nx));
          ny = Math.max(0, Math.min(lastOrigin.th - drag.origH, ny));
          if (callbacks.onBoxEdit) callbacks.onBoxEdit(drag.code, view.activeTexId, nx, ny, drag.origW, drag.origH);
          return;
        }

        if (drag.mode === "resize") {
          var l = drag.origX, t = drag.origY, r = drag.origX + drag.origW, b = drag.origY + drag.origH;
          var h = drag.handle;
          if (h.indexOf("w") !== -1) l = Math.min(r - 1, Math.max(0, Math.round((drag.origX + dtx) / step) * step));
          if (h.indexOf("e") !== -1) r = Math.max(l + 1, Math.min(lastOrigin.tw, Math.round((drag.origX + drag.origW + dtx) / step) * step));
          if (h.indexOf("n") !== -1) t = Math.min(b - 1, Math.max(0, Math.round((drag.origY + dty) / step) * step));
          if (h.indexOf("s") !== -1) b = Math.max(t + 1, Math.min(lastOrigin.th, Math.round((drag.origY + drag.origH + dty) / step) * step));
          if (callbacks.onBoxEdit) callbacks.onBoxEdit(drag.code, view.activeTexId, l, t, r - l, b - t);
          return;
        }
        return;
      }

      // Idle hover cursor & highlight
      if (ev.shiftKey && selectedCode >= 0) {
        canvas.style.cursor = "crosshair";
        return;
      }
      var sg = (selectedCode >= 0 && lastFont && lastFont.glyphs[selectedCode]) ? lastFont.glyphs[selectedCode] : null;
      var hh = sg ? hitHandle(mx, my, sg) : null;
      if (hh) {
        canvas.style.cursor = HANDLE_CURSORS[hh] || "move";
        return;
      }
      var hit = hitGlyphOnAtlas(tc.x, tc.y);
      canvas.style.cursor = hit ? (hit.code === selectedCode ? "move" : "pointer") : "grab";
      var nextHov = hit ? hit.code : -1;
      if (nextHov !== hoveredCode) {
        hoveredCode = nextHov;
        if (callbacks.onNeedRedraw) callbacks.onNeedRedraw();
      }
    }

    function onPointerUp(ev) {
      if (!drag) return;
      var finished = drag;
      drag = null;
      canvas.style.cursor = "grab";
      try { canvas.releasePointerCapture(ev.pointerId); } catch (_) {}

      if (finished.mode === "create" && finished.edited && selectedCode >= 0) {
        if (callbacks.onBeginEdit) callbacks.onBeginEdit();
        if (callbacks.onBoxEdit) callbacks.onBoxEdit(selectedCode, view.activeTexId, finished.curX, finished.curY, finished.curW, finished.curH);
        if (callbacks.onCommitEdit) callbacks.onCommitEdit();
      } else if ((finished.mode === "move" || finished.mode === "resize") && finished.edited) {
        if (callbacks.onCommitEdit) callbacks.onCommitEdit();
      } else if (finished.mode === "create") {
        if (callbacks.onNeedRedraw) callbacks.onNeedRedraw();
      }
    }

    function onContextMenu(ev) { ev.preventDefault(); }
    function onPointerLeave() {
      if (!drag && hoveredCode !== -1) {
        hoveredCode = -1;
        if (callbacks.onNeedRedraw) callbacks.onNeedRedraw();
      }
    }

    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("pointerleave", onPointerLeave);
    canvas.addEventListener("contextmenu", onContextMenu);

    return {
      view: view,
      render: render,
      fitToView: fitToView,
      focusGlyph: focusGlyph,
      dispose: function () {
        disposed = true;
        canvas.removeEventListener("wheel", onWheel);
        canvas.removeEventListener("pointerdown", onPointerDown);
        canvas.removeEventListener("pointermove", onPointerMove);
        canvas.removeEventListener("pointerup", onPointerUp);
        canvas.removeEventListener("pointercancel", onPointerUp);
        canvas.removeEventListener("pointerleave", onPointerLeave);
        canvas.removeEventListener("contextmenu", onContextMenu);
      }
    };
  }

  /* ---------- 3. Single-Glyph Mini Inspector Preview ---------- */
  function renderGlyphMiniCanvas(canvas, page, g, colorHex) {
    if (!canvas) return;
    var dim = syncCanvasDpr(canvas);
    var ctx = canvas.getContext("2d");
    ctx.save();
    ctx.scale(dim.dpr, dim.dpr);
    drawStageBackground(ctx, dim.cssW, dim.cssH, "checker");

    if (!g) {
      ctx.restore();
      return;
    }

    var gw = Math.max(1, g.w);
    var gh = Math.max(1, g.h);
    var pad = 16;
    var z = Math.min((dim.cssW - pad * 2) / Math.max(gw, Math.abs(g.w + g.offsX), 12), (dim.cssH - pad * 2) / Math.max(gh, 12));
    z = Math.max(0.5, Math.min(4.0, z));

    var dx = Math.round((dim.cssW - gw * z) * 0.5);
    var dy = Math.round((dim.cssH - gh * z) * 0.5);
    // Baseline position in mini-canvas: bottom = baseY - offsY*z => baseY = dy + gh*z + offsY*z
    var baseY = Math.round(dy + gh * z + g.offsY * z) + 0.5;
    // Pen origin: left = penX + offsX*z => penX = dx - offsX*z
    var penX = Math.round(dx - g.offsX * z) + 0.5;
    var advX = Math.round(penX + (g.w + g.offsX) * z) + 0.5;

    // Baseline guide
    if (baseY >= 2 && baseY <= dim.cssH - 2) {
      ctx.strokeStyle = "rgba(56, 189, 248, 0.65)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(4, baseY); ctx.lineTo(dim.cssW - 4, baseY); ctx.stroke();
      ctx.setLineDash([]);
    }
    // Pen X & Advance vertical guides
    ctx.strokeStyle = "rgba(148, 163, 184, 0.45)";
    ctx.beginPath(); ctx.moveTo(penX, 4); ctx.lineTo(penX, dim.cssH - 4); ctx.stroke();
    ctx.strokeStyle = "rgba(52, 211, 153, 0.55)";
    ctx.beginPath(); ctx.moveTo(advX, 4); ctx.lineTo(advX, dim.cssH - 4); ctx.stroke();

    if (page && page.canvas && !(codec() && codec().isPlaceholderGlyph(g))) {
      ctx.imageSmoothingEnabled = false;
      var img = getTintedCanvas(page, colorHex || "#ffffff");
      safeDrawGlyphFromPage(ctx, img, page, g.x, g.y, g.w, g.h, dx, dy, gw * z, gh * z);
    }

    ctx.strokeStyle = "#34d399";
    ctx.lineWidth = 1;
    ctx.strokeRect(dx + 0.5, dy + 0.5, Math.max(1, gw * z - 1), Math.max(1, gh * z - 1));
    ctx.restore();
  }

  return {
    getTintedCanvas: getTintedCanvas,
    createPreviewController: createPreviewController,
    createAtlasController: createAtlasController,
    renderGlyphMiniCanvas: renderGlyphMiniCanvas
  };
});
