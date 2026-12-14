/* ==========================================================================
 * AzForge Studio — Interactive Menu Map Graph Controller
 * (custom/menu/menu-map.js)
 *
 * Scans scripts/ for menu files ($menu_id), extracts all transitions
 * ($sub_menu, $box_menu, ID_ -> IDM_, $reg_menu, $unable_menu, $page),
 * renders a pan/zoom layered Bezier node graph with live mini-preview
 * (optional parent screen underneath) and incoming/outgoing navigation.
 * ========================================================================== */
(function (win) {
  "use strict";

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

  function P() { return win.AzMenuParser; }
  function R() { return win.AzMenuRender; }

  function createMenuMapView(container, opts) {
    opts = opts || {};
    var assetStore = opts.assetStore;
    var currentPath = P() ? P().normRel(opts.currentPath || "").toLowerCase() : "";
    var onOpenFile = typeof opts.onOpenFile === "function" ? opts.onOpenFile : function () {};

    var graph = null;
    var selectedIdx = -1;
    var parentIdx = -1;
    var hoveredIdx = -1;
    var showParent = true;
    var filterQuery = "";
    var zoom = 0.85;
    var offX = 32;
    var offY = 32;
    var fitPending = true;
    var drag = null;
    var dirty = true;
    var disposed = false;

    var previewSession = null;
    var previewLoadedPath = "";
    var parentSession = null;
    var parentLoadedPath = "";
    var menuTextByPath = Object.create(null);

    container.innerHTML =
      '<div class="azmn-map-root">' +
        '<div class="azmn-map-bar">' +
          '<button type="button" class="azce-btn" data-map="refresh" title="' + esc(T("Пересканировать меню", "Rescan menu scripts")) + '">↻ ' + esc(T("Обновить", "Refresh")) + "</button>" +
          '<button type="button" class="azce-btn" data-map="fit" title="' + esc(T("Вписать граф", "Fit graph to view")) + '">' + esc(T("Вписать", "Fit")) + "</button>" +
          '<span class="azmn-sep"></span>' +
          '<div class="azmn-seg" role="group">' +
            '<button type="button" class="azmn-seg-btn active" data-map="parent-on">' + esc(T("С родителем", "With parent")) + "</button>" +
            '<button type="button" class="azmn-seg-btn" data-map="parent-off">' + esc(T("Только экран", "Screen only")) + "</button>" +
          "</div>" +
          '<div class="azmn-map-crumbs" data-map="crumbs"></div>' +
          '<input type="search" class="azmn-map-search" data-map="search" placeholder="' + esc(T("Поиск экрана...", "Filter screen...")) + '" autocomplete="off" spellcheck="false">' +
        "</div>" +
        '<div class="azmn-map-body">' +
          '<div class="azmn-map-main">' +
            '<div class="azmn-map-graph-wrap">' +
              '<canvas class="azmn-map-canvas" data-map="canvas"></canvas>' +
            "</div>" +
            '<div class="azmn-map-prev-wrap">' +
              '<div class="azmn-map-prev-cap" data-map="prev-cap"></div>' +
              '<canvas class="azmn-map-prev-canvas" data-map="prev-canvas"></canvas>' +
            "</div>" +
          "</div>" +
          '<aside class="azmn-map-side" data-map="details"></aside>' +
        "</div>" +
        '<div class="azmn-map-foot" data-map="foot"></div>' +
      "</div>";

    var elCrumbs = container.querySelector('[data-map="crumbs"]');
    var elSearch = container.querySelector('[data-map="search"]');
    var elCanvas = container.querySelector('[data-map="canvas"]');
    var elPrevCap = container.querySelector('[data-map="prev-cap"]');
    var elPrevCanvas = container.querySelector('[data-map="prev-canvas"]');
    var elDetails = container.querySelector('[data-map="details"]');
    var elFoot = container.querySelector('[data-map="foot"]');
    var btnParentOn = container.querySelector('[data-map="parent-on"]');
    var btnParentOff = container.querySelector('[data-map="parent-off"]');

    function rebuild(forceScan) {
      if (!assetStore || !P()) return;
      var files = assetStore.listMenuScriptFiles(!!forceScan);
      menuTextByPath = Object.create(null);
      for (var i = 0; i < files.length; i++) {
        menuTextByPath[P().normRel(files[i].path).toLowerCase()] = files[i].text;
      }
      graph = P().buildMenuMapGraph(files);
      fitPending = "focus";
      hoveredIdx = -1;

      var initIdx = -1;
      if (currentPath && graph.byPath[currentPath] !== undefined) {
        initIdx = graph.byPath[currentPath];
      } else if (graph.byMenuId && graph.byMenuId.IDM_MAIN_MENU !== undefined) {
        initIdx = graph.byMenuId.IDM_MAIN_MENU;
      } else if (graph.nodes.length > 0) {
        initIdx = 0;
      }
      selectNode(initIdx);
      dirty = true;
    }

    function selectNode(idx) {
      selectedIdx = (graph && idx >= 0 && idx < graph.nodes.length) ? idx : -1;
      parentIdx = -1;
      if (selectedIdx >= 0 && graph) {
        if (graph.treeParent[selectedIdx] >= 0) {
          parentIdx = graph.treeParent[selectedIdx];
        } else {
          for (var i = 0; i < graph.edges.length; i++) {
            var e = graph.edges[i];
            if (e.to === selectedIdx && e.from !== selectedIdx) {
              parentIdx = e.from;
              break;
            }
          }
        }
      }
      renderDetails();
      renderCrumbs();
      renderFooter();
      dirty = true;
    }

    function renderCrumbs() {
      if (!elCrumbs || !graph || selectedIdx < 0) {
        if (elCrumbs) elCrumbs.innerHTML = "";
        return;
      }
      var chain = [];
      var cur = selectedIdx;
      var guard = 0;
      while (cur >= 0 && guard++ < 16) {
        chain.push(cur);
        cur = graph.treeParent[cur];
      }
      chain.reverse();
      var html = "";
      for (var i = 0; i < chain.length; i++) {
        var ni = chain[i];
        if (i > 0) html += '<span class="azmn-crumb-sep">›</span>';
        html += '<button type="button" class="azmn-crumb-btn' + (ni === selectedIdx ? " is-cur" : "") + '" data-crumb="' + ni + '">' + esc(graph.nodes[ni].name) + "</button>";
      }
      elCrumbs.innerHTML = html;
    }

    function renderFooter() {
      if (!elFoot || !graph) return;
      var st = graph.stats;
      var brokenHtml = st.broken
        ? '<span class="azmn-map-bad">⚠ ' + st.broken + " " + esc(T("битых ссылок", "broken links")) + "</span>"
        : '<span>' + esc(T("Ошибок связей нет", "No broken links")) + "</span>";
      elFoot.innerHTML =
        "<span>" + esc(T("Экранов:", "Screens:")) + " <b>" + st.screens + "</b></span>" +
        "<span>" + esc(T("Переходов:", "Transitions:")) + " <b>" + st.transitions + "</b></span>" +
        brokenHtml +
        '<span class="azmn-map-zoom">' + Math.round(zoom * 100) + "%</span>";
    }

    function renderDetails() {
      if (!elDetails) return;
      if (!graph || selectedIdx < 0 || !graph.nodes[selectedIdx]) {
        elDetails.innerHTML = '<div class="azmn-empty">' + esc(T("Выбери экран на карте", "Select a screen on the map")) + "</div>";
        return;
      }
      var node = graph.nodes[selectedIdx];
      var kinds = P().EDGE_KINDS;
      var counts = [];
      if (node.buttons) counts.push(node.buttons + " " + T("кн.", "btn"));
      if (node.castles) counts.push(node.castles + " " + T("замк.", "castles"));
      if (node.lists) counts.push(node.lists + " " + T("списк.", "lists"));
      if (node.sliders) counts.push(node.sliders + " " + T("полз.", "sliders"));
      if (node.models) counts.push(node.models + " 3D");

      var html = '<div class="azmn-det-head">' +
        '<div class="azmn-det-title' + (node.ghost ? " is-bad" : "") + '">' + esc(node.name) + "</div>" +
        (node.ghost
          ? '<div class="azmn-det-sub is-bad">' + esc(T("Файл не найден (битая ссылка)", "Target screen not found")) + "</div>"
          : '<div class="azmn-det-sub">' + esc(node.menuId) + (counts.length ? (" · " + esc(counts.join(" · "))) : "") + "</div>" +
            '<div class="azmn-det-acts">' +
              '<button type="button" class="azce-btn is-primary" data-open-node="' + selectedIdx + '">' + esc(T("Открыть экран", "Open Screen")) + "</button>" +
            "</div>") +
      "</div>";

      // Incoming transitions
      var inRows = [];
      var outRows = [];
      for (var i = 0; i < graph.edges.length; i++) {
        var e = graph.edges[i];
        if (e.to === selectedIdx) inRows.push(e);
        if (e.from === selectedIdx) outRows.push(e);
      }

      html += '<div class="azmn-det-sec"><div class="azmn-det-sec-h">' + esc(T("Входящие", "Incoming")) + " (" + inRows.length + ")</div>";
      if (!inRows.length) {
        html += '<div class="azmn-det-none">' + esc(T("Нет", "None")) + "</div>";
      } else {
        for (var j = 0; j < inRows.length; j++) {
          var ie = inRows[j];
          var srcNode = graph.nodes[ie.from];
          var kMeta = kinds[ie.kind] || kinds[0];
          var isPar = ie.from === parentIdx;
          var srcTxt = ie.sources.length ? (ie.sources.slice(0, 3).join(", ") + (ie.sources.length > 3 ? " +" + (ie.sources.length - 3) : "") + " · ") : "";
          html +=
            '<div class="azmn-edge-row' + (isPar ? " is-parent" : "") + '">' +
              '<button type="button" class="azmn-edge-main" data-set-parent="' + ie.from + '" title="' + esc(T("Показать как фон родителя", "Show as background parent")) + '">' +
                '<span class="azmn-edge-name' + (srcNode.ghost ? " is-bad" : "") + '">' + (isPar ? "◫ " : "") + esc(srcNode.name) + "</span>" +
                '<span class="azmn-edge-note" style="color:' + kMeta.color + '">' + esc(srcTxt + kMeta.key) + "</span>" +
              "</button>" +
              '<button type="button" class="azmn-edge-go" data-jump-node="' + ie.from + '" title="' + esc(T("Перейти к экрану", "Select screen")) + '">→</button>' +
            "</div>";
        }
      }
      html += "</div>";

      html += '<div class="azmn-det-sec"><div class="azmn-det-sec-h">' + esc(T("Исходящие", "Outgoing")) + " (" + outRows.length + ")</div>";
      if (!outRows.length) {
        html += '<div class="azmn-det-none">' + esc(T("Нет", "None")) + "</div>";
      } else {
        for (var k = 0; k < outRows.length; k++) {
          var oe = outRows[k];
          var dstNode = graph.nodes[oe.to];
          var okMeta = kinds[oe.kind] || kinds[0];
          var oSrcTxt = oe.sources.length ? (oe.sources.slice(0, 3).join(", ") + (oe.sources.length > 3 ? " +" + (oe.sources.length - 3) : "") + " · ") : "";
          html +=
            '<div class="azmn-edge-row">' +
              '<button type="button" class="azmn-edge-main" data-jump-node="' + oe.to + '">' +
                '<span class="azmn-edge-name' + (dstNode.ghost ? " is-bad" : "") + '">' + esc(dstNode.name) + "</span>" +
                '<span class="azmn-edge-note" style="color:' + okMeta.color + '">' + esc(oSrcTxt + okMeta.key) + "</span>" +
              "</button>" +
            "</div>";
        }
      }
      html += "</div>";
      elDetails.innerHTML = html;
    }

    function centerOnNode(idx, cssW, cssH, targetZoom) {
      if (!graph || idx < 0 || idx >= graph.nodes.length || cssW < 20 || cssH < 20) return false;
      var nd = graph.nodes[idx];
      zoom = targetZoom || 0.78;
      offX = cssW * 0.5 - (nd.x + graph.nodeW * 0.5) * zoom;
      offY = cssH * 0.5 - (nd.y + graph.nodeH * 0.5) * zoom;
      fitPending = false;
      renderFooter();
      return true;
    }

    function fitGraph(cssW, cssH) {
      if (!graph || !graph.nodes.length || cssW < 20 || cssH < 20) return;
      var mnX = Infinity, mnY = Infinity, mxX = -Infinity, mxY = -Infinity;
      for (var i = 0; i < graph.nodes.length; i++) {
        var n = graph.nodes[i];
        if (n.x < mnX) mnX = n.x;
        if (n.y < mnY) mnY = n.y;
        if (n.x + graph.nodeW > mxX) mxX = n.x + graph.nodeW;
        if (n.y + graph.nodeH > mxY) mxY = n.y + graph.nodeH;
      }
      var pad = 36;
      var availH = Math.max(40, cssH - 28);
      var zx = cssW / (mxX - mnX + pad * 2);
      var zy = availH / (mxY - mnY + pad * 2);
      zoom = Math.max(0.2, Math.min(1.15, Math.min(zx, zy)));
      offX = (cssW - (mxX - mnX) * zoom) * 0.5 - mnX * zoom;
      offY = Math.max(pad * zoom, (availH - (mxY - mnY) * zoom) * 0.5) - mnY * zoom;
      fitPending = false;
      renderFooter();
    }

    function syncDpr(canvas) {
      var rect = canvas.getBoundingClientRect();
      var cw = Math.max(1, Math.round(rect.width));
      var ch = Math.max(1, Math.round(rect.height));
      var dpr = Math.min(2, win.devicePixelRatio || 1);
      var pw = Math.round(cw * dpr), ph = Math.round(ch * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      return { cw: cw, ch: ch, dpr: dpr };
    }

    function drawArrowBezier(ctx, p0x, p0y, p1x, p1y, p2x, p2y, p3x, p3y, color, alpha, width, dash) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash || []);
      ctx.beginPath();
      ctx.moveTo(p0x, p0y);
      ctx.bezierCurveTo(p1x, p1y, p2x, p2y, p3x, p3y);
      ctx.stroke();

      ctx.setLineDash([]);
      var dx = p3x - p2x, dy = p3y - p2y;
      var len = Math.max(0.001, Math.hypot(dx, dy));
      var ux = dx / len, uy = dy / len;
      var nx = -uy, ny = ux;
      var s = 4.5 + width;
      ctx.beginPath();
      ctx.moveTo(p3x, p3y);
      ctx.lineTo(p3x - ux * s * 1.55 + nx * s * 0.75, p3y - uy * s * 1.55 + ny * s * 0.75);
      ctx.lineTo(p3x - ux * s * 1.55 - nx * s * 0.75, p3y - uy * s * 1.55 - ny * s * 0.75);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    function drawGraphCanvas() {
      if (!elCanvas || !graph) return;
      var dim = syncDpr(elCanvas);
      if (fitPending === "focus") {
        if (!centerOnNode(selectedIdx, dim.cw, dim.ch, 0.78)) fitGraph(dim.cw, dim.ch);
      } else if (fitPending) {
        fitGraph(dim.cw, dim.ch);
      }

      var ctx = elCanvas.getContext("2d");
      ctx.save();
      ctx.scale(dim.dpr, dim.dpr);
      ctx.fillStyle = "#0b101b";
      ctx.fillRect(0, 0, dim.cw, dim.ch);

      // Dotted background grid
      var dotStep = 24 * zoom;
      if (dotStep >= 8) {
        ctx.fillStyle = "rgba(255,255,255,0.06)";
        var sx0 = ((offX % dotStep) + dotStep) % dotStep;
        var sy0 = ((offY % dotStep) + dotStep) % dotStep;
        for (var gy = sy0; gy < dim.ch; gy += dotStep) {
          for (var gx = sx0; gx < dim.cw; gx += dotStep) {
            ctx.fillRect(gx, gy, 1.2, 1.2);
          }
        }
      }

      var nw = graph.nodeW * zoom;
      var nh = graph.nodeH * zoom;
      var toX = function (x) { return offX + x * zoom; };
      var toY = function (y) { return offY + y * zoom; };

      if (graph.isolatedTop > 0 && zoom > 0.25) {
        ctx.fillStyle = "rgba(148,163,184,0.65)";
        ctx.font = "600 " + Math.max(9, Math.round(11 * Math.min(1.2, zoom))) + "px Inter, sans-serif";
        ctx.fillText(T("Без переходов", "No transitions"), toX(0), toY(graph.isolatedTop - 14));
      }

      var focus = hoveredIdx >= 0 ? hoveredIdx : selectedIdx;
      var kinds = P().EDGE_KINDS;
      var bend = 58 * zoom;

      // Edges
      for (var ei = 0; ei < graph.edges.length; ei++) {
        var e = graph.edges[ei];
        var a = graph.nodes[e.from];
        var b = graph.nodes[e.to];
        var rel = focus >= 0 && (e.from === focus || e.to === focus);
        var alpha = (focus < 0 || rel) ? 0.92 : 0.22;
        var thick = rel ? 2.2 : 1.25;
        var km = kinds[e.kind] || kinds[0];

        if (e.from === e.to) {
          var s0x = toX(a.x) + nw, s0y = toY(a.y) + nh * 0.3;
          var s3x = toX(a.x) + nw, s3y = toY(a.y) + nh * 0.7;
          drawArrowBezier(ctx, s0x, s0y, s0x + bend, s0y - bend * 0.55, s3x + bend, s3y + bend * 0.55, s3x, s3y, km.color, alpha, thick, km.dash);
        } else if (b.x > a.x + 1) {
          var p0x = toX(a.x) + nw, p0y = toY(a.y) + nh * 0.5;
          var p3x = toX(b.x), p3y = toY(b.y) + nh * 0.5;
          var dx = Math.max(bend, (p3x - p0x) * 0.48);
          drawArrowBezier(ctx, p0x, p0y, p0x + dx, p0y, p3x - dx, p3y, p3x, p3y, km.color, alpha, thick, km.dash);
        } else {
          var b0x = toX(a.x) + nw, b0y = toY(a.y) + nh * 0.5;
          var b3x = toX(b.x) + nw, b3y = toY(b.y) + nh * 0.5;
          var bdx = bend + Math.abs(b3y - b0y) * 0.14 + Math.max(0, b0x - b3x);
          drawArrowBezier(ctx, b0x, b0y, b0x + bdx, b0y, b3x + bdx, b3y, b3x, b3y, km.color, alpha, thick, km.dash);
        }
      }

      // Nodes
      var qLow = filterQuery.trim().toLowerCase();
      var titlePx = Math.max(8, Math.round(12 * Math.max(0.55, Math.min(1.25, zoom))));
      var notePx = Math.max(7, Math.round(titlePx * 0.82));

      for (var ni = 0; ni < graph.nodes.length; ni++) {
        var nd = graph.nodes[ni];
        var nx = toX(nd.x);
        var ny = toY(nd.y);
        if (nx + nw < 0 || nx > dim.cw || ny + nh < 0 || ny > dim.ch) continue;

        var isCur = !nd.ghost && currentPath && nd.path.toLowerCase() === currentPath;
        var isSel = ni === selectedIdx;
        var isHov = ni === hoveredIdx;
        var matchesQ = !qLow || nd.name.toLowerCase().indexOf(qLow) !== -1 || nd.menuId.toLowerCase().indexOf(qLow) !== -1;

        ctx.save();
        if (!matchesQ) ctx.globalAlpha = 0.28;
        ctx.fillStyle = isSel ? "#253052" : (isHov ? "#1e2740" : "#151c2e");
        ctx.strokeStyle = nd.ghost ? "#ef4444" : (isCur ? "#38bdf8" : (isSel ? "#818cf8" : "rgba(100,116,139,0.5)"));
        ctx.lineWidth = (isCur || isSel) ? 2 : 1;

        var rad = 5 * Math.min(1.2, zoom);
        ctx.beginPath();
        ctx.roundRect(nx, ny, nw, nh, rad);
        ctx.fill();
        ctx.stroke();

        if (titlePx >= 8) {
          ctx.beginPath();
          ctx.rect(nx + 4, ny + 2, Math.max(1, nw - 8), Math.max(1, nh - 4));
          ctx.clip();

          ctx.fillStyle = nd.ghost ? "#f87171" : "#f1f5f9";
          ctx.font = "600 " + titlePx + "px Inter, sans-serif";
          ctx.textBaseline = "top";
          var padY = Math.max(3, (nh - titlePx - notePx - 3) * 0.5);
          ctx.fillText((isCur ? "● " : "") + nd.name, nx + 8 * zoom, ny + padY);

          ctx.fillStyle = nd.ghost ? "#fca5a5" : "#94a3b8";
          ctx.font = "400 " + notePx + "px 'JetBrains Mono', monospace";
          var note = nd.ghost ? T("не найден", "not found") : nd.menuId;
          ctx.fillText(note, nx + 8 * zoom, ny + padY + titlePx + 2);
        }
        ctx.restore();
      }

      // Legend pill in bottom-right corner
      ctx.font = "500 10px 'JetBrains Mono', monospace";
      ctx.textBaseline = "middle";
      var legTotalW = 12;
      for (var kW = 0; kW < kinds.length; kW++) {
        legTotalW += ctx.measureText(kinds[kW].key).width + 36;
      }
      var pillX = Math.max(8, dim.cw - legTotalW - 8);
      var pillY = dim.ch - 25;
      ctx.save();
      ctx.fillStyle = "rgba(8, 12, 22, 0.86)";
      ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, dim.cw - pillX - 6, 20, 5);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      var lx = dim.cw - 14;
      var ly = pillY + 10;
      for (var kIdx = kinds.length - 1; kIdx >= 0; kIdx--) {
        var kk = kinds[kIdx];
        var tw = ctx.measureText(kk.key).width;
        lx -= tw;
        ctx.fillStyle = "rgba(203,213,225,0.92)";
        ctx.fillText(kk.key, lx, ly);
        lx -= 24;
        ctx.save();
        ctx.strokeStyle = kk.color;
        ctx.lineWidth = 2;
        ctx.setLineDash(kk.dash || []);
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(lx + 18, ly);
        ctx.stroke();
        ctx.restore();
        lx -= 12;
      }

      ctx.restore();
    }

    function drawMiniPreview(tSec, dt) {
      if (!elPrevCanvas || !R() || !graph) return;
      var dim = syncDpr(elPrevCanvas);
      var ctx = elPrevCanvas.getContext("2d");
      ctx.save();
      ctx.scale(dim.dpr, dim.dpr);
      ctx.fillStyle = "#080c15";
      ctx.fillRect(0, 0, dim.cw, dim.ch);

      var node = (selectedIdx >= 0 && selectedIdx < graph.nodes.length) ? graph.nodes[selectedIdx] : null;
      if (!node || node.ghost) {
        if (elPrevCap) elPrevCap.textContent = node ? (node.name + " · " + T("файл отсутствует", "missing")) : "";
        ctx.restore();
        return;
      }

      var nodeKey = node.path.toLowerCase();
      if (!previewSession) previewSession = R().createMenuPreviewSession(assetStore);
      if (previewLoadedPath !== nodeKey) {
        previewSession.load(menuTextByPath[nodeKey] || "", node.path, { skipPageHost: false });
        previewLoadedPath = nodeKey;
      }

      var withParent = showParent && parentIdx >= 0 && parentIdx !== selectedIdx && graph.nodes[parentIdx] && !graph.nodes[parentIdx].ghost;
      if (withParent) {
        var pNode = graph.nodes[parentIdx];
        var pKey = pNode.path.toLowerCase();
        if (!parentSession) parentSession = R().createMenuPreviewSession(assetStore);
        if (parentLoadedPath !== pKey) {
          parentSession.load(menuTextByPath[pKey] || "", pNode.path, { skipPageHost: true });
          parentLoadedPath = pKey;
        }
        var pRes = parentSession.render(ctx, dim.cw, dim.ch, tSec, dt, {
          offscreen: true,
          forcedState: "passive",
          skipPageHost: true
        });
        if (pRes) {
          ctx.fillStyle = "rgba(10,12,20,0.58)";
          ctx.fillRect(pRes.areaX, pRes.areaY, pRes.areaW, pRes.areaH);
        }
      }

      previewSession.render(ctx, dim.cw, dim.ch, tSec, dt, {
        offscreen: true,
        forcedState: "passive",
        transparentBg: withParent,
        skipPageHost: withParent
      });

      if (elPrevCap) {
        elPrevCap.textContent = node.name + (withParent ? ("  " + T("поверх", "over") + " " + graph.nodes[parentIdx].name) : "");
      }
      ctx.restore();
    }

    function hitNodeAt(cssX, cssY) {
      if (!graph) return -1;
      var nw = graph.nodeW * zoom, nh = graph.nodeH * zoom;
      for (var i = graph.nodes.length - 1; i >= 0; i--) {
        var nx = offX + graph.nodes[i].x * zoom;
        var ny = offY + graph.nodes[i].y * zoom;
        if (cssX >= nx && cssX <= nx + nw && cssY >= ny && cssY <= ny + nh) return i;
      }
      return -1;
    }

    /* ---------- Pointer & UI Events ---------- */
    elCanvas.addEventListener("pointerdown", function (ev) {
      if (ev.button !== 0 && ev.button !== 1) return;
      var r = elCanvas.getBoundingClientRect();
      var lx = ev.clientX - r.left, ly = ev.clientY - r.top;
      drag = { sx: lx, sy: ly, ox: offX, oy: offY, moved: false };
      elCanvas.setPointerCapture(ev.pointerId);
    });

    elCanvas.addEventListener("pointermove", function (ev) {
      var r = elCanvas.getBoundingClientRect();
      var lx = ev.clientX - r.left, ly = ev.clientY - r.top;
      if (drag) {
        var dx = lx - drag.sx, dy = ly - drag.sy;
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
        if (drag.moved) {
          offX = drag.ox + dx;
          offY = drag.oy + dy;
          dirty = true;
        }
        return;
      }
      var h = hitNodeAt(lx, ly);
      if (h !== hoveredIdx) {
        hoveredIdx = h;
        elCanvas.style.cursor = h >= 0 ? "pointer" : "grab";
        dirty = true;
      }
    });

    elCanvas.addEventListener("pointerup", function (ev) {
      if (!drag) return;
      var wasMoved = drag.moved;
      drag = null;
      if (!wasMoved) {
        var r = elCanvas.getBoundingClientRect();
        var h = hitNodeAt(ev.clientX - r.left, ev.clientY - r.top);
        if (h >= 0) selectNode(h);
      }
    });

    elCanvas.addEventListener("dblclick", function (ev) {
      var r = elCanvas.getBoundingClientRect();
      var h = hitNodeAt(ev.clientX - r.left, ev.clientY - r.top);
      if (h >= 0 && graph && graph.nodes[h] && !graph.nodes[h].ghost) {
        onOpenFile(graph.nodes[h].path);
      }
    });

    elCanvas.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      var r = elCanvas.getBoundingClientRect();
      var lx = ev.clientX - r.left, ly = ev.clientY - r.top;
      var factor = ev.deltaY < 0 ? 1.14 : (1 / 1.14);
      var nextZ = Math.max(0.15, Math.min(2.8, zoom * factor));
      offX = lx - (lx - offX) * (nextZ / zoom);
      offY = ly - (ly - offY) * (nextZ / zoom);
      zoom = nextZ;
      renderFooter();
      dirty = true;
    }, { passive: false });

    container.addEventListener("click", function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest("button") : null;
      if (!btn) return;
      var act = btn.getAttribute("data-map");
      if (act === "refresh") { rebuild(true); return; }
      if (act === "fit") { fitPending = true; dirty = true; return; }
      if (act === "parent-on") {
        showParent = true;
        btnParentOn.classList.add("active");
        btnParentOff.classList.remove("active");
        dirty = true;
        return;
      }
      if (act === "parent-off") {
        showParent = false;
        btnParentOff.classList.add("active");
        btnParentOn.classList.remove("active");
        dirty = true;
        return;
      }
      var crumb = btn.getAttribute("data-crumb");
      if (crumb != null) { selectNode(parseInt(crumb, 10)); return; }
      var jump = btn.getAttribute("data-jump-node");
      if (jump != null) { selectNode(parseInt(jump, 10)); return; }
      var setPar = btn.getAttribute("data-set-parent");
      if (setPar != null) { parentIdx = parseInt(setPar, 10); renderDetails(); dirty = true; return; }
      var openNode = btn.getAttribute("data-open-node");
      if (openNode != null && graph) {
        var n = graph.nodes[parseInt(openNode, 10)];
        if (n && !n.ghost) onOpenFile(n.path);
      }
    });

    if (elSearch) {
      elSearch.addEventListener("input", function () {
        filterQuery = elSearch.value || "";
        var q = filterQuery.trim().toLowerCase();
        if (q && graph) {
          for (var i = 0; i < graph.nodes.length; i++) {
            var n = graph.nodes[i];
            if (n.name.toLowerCase().indexOf(q) !== -1 || n.menuId.toLowerCase().indexOf(q) !== -1) {
              selectNode(i);
              break;
            }
          }
        }
        dirty = true;
      });
    }

    rebuild(false);

    return {
      tick: function (tSec, dt) {
        if (disposed) return;
        if (dirty) {
          dirty = false;
          drawGraphCanvas();
        }
        drawMiniPreview(tSec, dt);
      },
      markDirty: function () { dirty = true; },
      refresh: function () { rebuild(true); },
      setCurrentPath: function (p) {
        currentPath = P() ? P().normRel(p || "").toLowerCase() : "";
        dirty = true;
      },
      dispose: function () { disposed = true; }
    };
  }

  win.AzMenuMap = {
    createMenuMapView: createMenuMapView
  };
})(window);
