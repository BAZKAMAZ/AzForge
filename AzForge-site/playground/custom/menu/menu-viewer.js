/* ==========================================================================
 * AzForge Studio — Menu Viewer & Resource Script Previewer
 * (custom/menu/menu-viewer.js)
 *
 * Registers two full-width text custom editors in AzCustomEditors:
 *   - "menu-viewer"     : menu_*.txt, help_page*.txt, nag_*.txt, unable_*.txt,
 *                         statistic_*.txt, bonus_stat_*.txt
 *                         (Live 640x480 Preview + Interactive Menu Map)
 *   - "menu-res-viewer" : bonus_res.txt, monster_res.txt, castles_list.txt
 *                         (Interactive 3D/2D Resource Previews)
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

  function fmt(v, dec) {
    var n = Number(v);
    if (!isFinite(n)) return "0";
    var d = dec != null ? dec : 2;
    var p = Math.pow(10, d);
    var r = Math.round(n * p) / p;
    return String(Object.is(r, -0) ? 0 : r);
  }

  function rgbaCss(arr) {
    if (!arr || arr.length < 3) return "rgba(255,255,255,1)";
    var r = Math.max(0, Math.min(255, Math.round((arr[0] || 0) * 255)));
    var g = Math.max(0, Math.min(255, Math.round((arr[1] || 0) * 255)));
    var b = Math.max(0, Math.min(255, Math.round((arr[2] || 0) * 255)));
    var a = arr.length >= 4 ? Math.max(0, Math.min(1, Number(arr[3]))) : 1;
    return "rgba(" + r + "," + g + "," + b + "," + fmt(a, 2) + ")";
  }

  function P() { return win.AzMenuParser; }
  function R() { return win.AzMenuRender; }
  function M() { return win.AzMenuMap; }

  /* ---------- Crisp Inline SVG Icons ---------- */
  var ICONS = {
    preview: '<rect x="2" y="2.5" width="12" height="9" rx="1.4"/><line x1="5.5" y1="14" x2="10.5" y2="14"/><line x1="8" y1="11.5" x2="8" y2="14"/>',
    map:     '<rect x="1.8" y="2.5" width="4.4" height="3.2" rx="0.8"/><rect x="9.8" y="2.5" width="4.4" height="3.2" rx="0.8"/><rect x="9.8" y="10.3" width="4.4" height="3.2" rx="0.8"/><path d="M6.2 4.1h3.6M6.2 4.1c1.8 0 1.8 7.8 3.6 7.8"/>',
    play:    '<polygon points="4.5 3 13 8 4.5 13 4.5 3" fill="currentColor" stroke="none"/>',
    code:    '<polyline points="5.5 4.5 2 8 5.5 11.5"/><polyline points="10.5 4.5 14 8 10.5 11.5"/><line x1="9" y1="3" x2="7" y2="13"/>',
    fit:     '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>',
    grid:    '<rect x="2.2" y="2.2" width="11.6" height="11.6" rx="1"/><line x1="6.1" y1="2.2" x2="6.1" y2="13.8"/><line x1="9.9" y1="2.2" x2="9.9" y2="13.8"/><line x1="2.2" y1="6.1" x2="13.8" y2="6.1"/><line x1="2.2" y1="9.9" x2="13.8" y2="9.9"/>',
    bounds:  '<rect x="2.5" y="2.5" width="11" height="11" stroke-dasharray="2.4 1.8"/>',
    link:    '<path d="M6.5 9.5l3-3"/><path d="M9 5l1.5-1.5a2.1 2.1 0 0 1 3 3L12 8"/><path d="M7 11l-1.5 1.5a2.1 2.1 0 0 1-3-3L4 8"/>',
    railL:   '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><line x1="6" y1="2.5" x2="6" y2="13.5"/>',
    railR:   '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><line x1="10" y1="2.5" x2="10" y2="13.5"/>',
    eye:     '<path d="M1.8 8s2.3-4 6.2-4 6.2 4 6.2 4-2.3 4-6.2 4-6.2-4-6.2-4z"/><circle cx="8" cy="8" r="1.7"/>',
    eyeOff:  '<path d="M2 2l12 12"/><path d="M4.2 5.2C2.7 6.3 1.8 8 1.8 8s2.3 4 6.2 4c1.2 0 2.3-.3 3.2-.8M11.8 10.8C13.3 9.7 14.2 8 14.2 8s-2.3-4-6.2-4c-.7 0-1.4.1-2 .3"/>',
    burst:   '<path d="M8 1.8v2.6M8 11.6v2.6M1.8 8h2.6M11.6 8h2.6M3.5 3.5l1.9 1.9M10.6 10.6l1.9 1.9M12.5 3.5l-1.9 1.9M5.4 10.6l-1.9 1.9"/>'
  };

  function iconSvg(name, sz) {
    var d = ICONS[name] || "";
    var s = sz || 13;
    return '<svg class="azce-svg" width="' + s + '" height="' + s + '" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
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

  function buildPropRows(rows) {
    var html = '<div class="azmn-props">';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r || (r.val === "" || r.val == null) && !r.html) continue;
      html +=
        '<div class="azmn-prop">' +
          '<span class="azmn-prop-k">' + esc(r.k) + "</span>" +
          '<span class="azmn-prop-v">' + (r.html != null ? r.html : esc(r.val)) + "</span>" +
        "</div>";
    }
    html += "</div>";
    return html;
  }

  function assetChipHtml(relPath, kind) {
    if (!relPath) return "";
    return '<button type="button" class="azmn-chip-link" data-open-asset="' + esc(relPath) + '" title="' + esc(relPath) + '">' +
      (kind ? '<span class="azmn-chip-tag">' + esc(kind) + "</span>" : "") +
      '<span>' + esc(P().baseName(relPath)) + "</span>" +
    "</button>";
  }

  function menuIdChipHtml(menuId) {
    if (!menuId) return "";
    return '<button type="button" class="azmn-chip-link is-menu" data-open-menuid="' + esc(menuId) + '" title="' + esc(menuId) + '">' +
      '<span class="azmn-chip-tag">MENU</span>' +
      '<span>' + esc(menuId) + "</span>" +
    "</button>";
  }

  function colorSwatchHtml(arr) {
    if (!arr || arr.length < 3) return "";
    var css = rgbaCss(arr);
    var txt = arr.map(function (n) { return fmt(n, 2); }).join(" ");
    return '<span class="azmn-swatch-wrap"><span class="azmn-swatch" style="background:' + css + '"></span><code>' + esc(txt) + "</code></span>";
  }

  /* ========================================================================
   * 1. MENU VIEWER (scripts/menu_*.txt, help_page*.txt, nag_*.txt, ...)
   * ======================================================================== */
  function renderMenuViewer(box, ctx) {
    if (!P() || !R()) return false;

    var disposed = false;
    var active = true;
    var rafId = 0;
    var lastTs = 0;
    var elapsedSec = 0;

    var mode = "preview"; // "preview" | "map"
    var showLeft = true;
    var showRight = true;
    var view = {
      zoom: 1.0,
      panX: 0,
      panY: 0,
      gridStep: 0,      // 0 | 100 | 20
      showBounds: false,
      showUnregOnly: false,
      followLinks: false,
      forcedState: "auto" // "auto" | "passive" | "active" | "disabled"
    };
    var selected = null; // { type, index }
    var outlinerQuery = "";
    var collapsedGroups = Object.create(null);

    var mouseState = { x: -1e7, y: -1e7, hover: false, mouseDown: false, clicked: false };
    var panDrag = null;
    var spaceDown = false;
    var hoveredInfo = null;
    var mapCtrl = null;
    var menuIdToPath = null;

    var assetStore = R().createAssetStore(function () {
      if (mapCtrl) mapCtrl.markDirty();
    });
    var session = R().createMenuPreviewSession(assetStore);

    function rebuildMenuIdIndex() {
      var files = assetStore.listMenuScriptFiles(false);
      var g = P().buildMenuMapGraph(files);
      var map = Object.create(null);
      for (var id in g.byMenuId) {
        var ni = g.byMenuId[id];
        if (g.nodes[ni] && !g.nodes[ni].ghost) map[id] = g.nodes[ni].path;
      }
      menuIdToPath = map;
      return map;
    }

    function openByMenuId(menuId) {
      if (!menuId) return;
      var map = menuIdToPath || rebuildMenuIdIndex();
      var target = map[menuId];
      if (target && typeof ctx.onOpenAsset === "function") {
        ctx.onOpenAsset(target);
      } else if (typeof ctx.onNotify === "function") {
        ctx.onNotify(T("Меню не найдено", "Menu not found"), menuId, "warn");
      }
    }

    function followControlLink(item) {
      if (!item) return false;
      if (item.subMenu) { openByMenuId(item.subMenu); return true; }
      if (item.boxMenu) { openByMenuId(item.boxMenu); return true; }
      if (item.regMenu && typeof ctx.onOpenAsset === "function") { ctx.onOpenAsset(item.regMenu); return true; }
      if (item.unableMenu && typeof ctx.onOpenAsset === "function") { ctx.onOpenAsset(item.unableMenu); return true; }
      if (item.id && item.id.indexOf("ID_") === 0) {
        var imp = "IDM_" + item.id.slice(3);
        var map = menuIdToPath || rebuildMenuIdIndex();
        if (map[imp]) { openByMenuId(imp); return true; }
      }
      return false;
    }

    function runInGame() {
      var doc = session.getDoc();
      var targetId = doc && doc.header ? doc.header.menuId : "";
      var hostPath = session.getPageHostPath();
      if (hostPath) {
        var hostTxt = assetStore.readText(hostPath);
        if (hostTxt) {
          var hostDoc = P().parseMenuScript(hostTxt);
          if (hostDoc && hostDoc.header && hostDoc.header.menuId) targetId = hostDoc.header.menuId;
        }
      }
      if (!targetId) {
        if (ctx.onNotify) ctx.onNotify(T("Нет $menu_id", "No $menu_id"), T("У этого скрипта не задан $menu_id", "This script has no $menu_id"), "warn");
        return;
      }
      if (typeof win.AzExecConsole !== "function") {
        if (ctx.onNotify) ctx.onNotify(T("Движок не готов", "Engine unavailable"), T("Сначала дождись загрузки WASM-игры", "Wait for the WASM game engine to boot"), "warn");
        return;
      }
      var cmd = "m_show " + targetId;
      var ok = win.AzExecConsole(cmd);
      if (ctx.onNotify) {
        ctx.onNotify(
          ok ? T("Меню открыто в игре", "Menu opened in game") : T("Игра ещё не запущена", "Game not running"),
          ok ? cmd : T("Нажми Play в окне игры или дождись загрузки", "Start the game first"),
          ok ? "ok" : "warn"
        );
      }
    }

    /* ---------- Root DOM Shell ---------- */
    box.innerHTML =
      '<div class="azce-root azmn-root">' +
        '<div class="azce-head">' +
          '<div class="azce-head-left">' +
            '<div class="azce-title-row">' +
              '<span class="azmn-badge">MENU</span>' +
              '<span class="azce-path" data-mv="path"></span>' +
              '<span class="azmn-id-pill" data-mv="menuid"></span>' +
              '<button type="button" class="azmn-host-pill hidden" data-mv="host" title="' + esc(T("Открыть родительское меню", "Open host menu")) + '"></button>' +
            "</div>" +
            '<div class="azce-meta-row" data-mv="meta"></div>' +
          "</div>" +
          '<div class="azce-head-actions">' +
            '<div class="azmn-seg" role="tablist">' +
              '<button type="button" class="azmn-seg-btn active" data-mv-mode="preview">' + iconSvg("preview", 12) + "<span>" + esc(T("Превью", "Preview")) + "</span></button>" +
              '<button type="button" class="azmn-seg-btn" data-mv-mode="map">' + iconSvg("map", 12) + "<span>" + esc(T("Карта", "Map")) + "</span></button>" +
            "</div>" +
            '<button type="button" class="azce-btn is-primary" data-mv-act="run" title="' + esc(T("Показать меню в запущенной игре (m_show)", "Show menu in live game (m_show)")) + '">' + iconSvg("play", 12) + "<span>" + esc(T("В игре", "Run")) + "</span></button>" +
            '<button type="button" class="azce-btn" data-mv-act="reload" title="' + esc(T("Перечитать файл", "Reload file")) + '">↻</button>' +
            (ctx.onCopyToResmod ? '<button type="button" class="azce-btn" data-mv-act="resmod" title="' + esc(T("Копировать в resmod/", "Copy to resmod/")) + '">→ resmod/</button>' : "") +
            '<button type="button" class="azce-btn" data-mv-act="download" title="' + esc(T("Скачать", "Download")) + '">↓</button>' +
            '<button type="button" class="azce-btn" data-mv-act="code" title="' + esc(T("Открыть исходный код", "Switch to Code")) + '">' + iconSvg("code", 12) + "<span>" + esc(T("Код", "Code")) + "</span></button>" +
          "</div>" +
        "</div>" +

        '<div class="azmn-toolbar" data-mv="toolbar">' +
          '<button type="button" class="azce-btn is-active" data-mv-act="toggle-l" title="' + esc(T("Список элементов", "Toggle outliner")) + '">' + iconSvg("railL", 13) + "</button>" +
          '<button type="button" class="azce-btn is-active" data-mv-act="toggle-r" title="' + esc(T("Свойства элемента", "Toggle inspector")) + '">' + iconSvg("railR", 13) + "</button>" +
          '<span class="azmn-sep"></span>' +
          '<button type="button" class="azce-btn" data-mv-act="zoom-out" title="' + esc(T("Уменьшить", "Zoom out")) + '">−</button>' +
          '<button type="button" class="azce-btn azmn-zoom-val" data-mv-act="zoom-100" data-mv="zoom" title="' + esc(T("Сбросить масштаб 100%", "Reset 100%")) + '">100%</button>' +
          '<button type="button" class="azce-btn" data-mv-act="zoom-in" title="' + esc(T("Увеличить", "Zoom in")) + '">+</button>' +
          '<button type="button" class="azce-btn" data-mv-act="fit" title="' + esc(T("Вписать 640×480", "Fit 640x480")) + '">' + iconSvg("fit", 12) + "</button>" +
          '<span class="azmn-sep"></span>' +
          '<div class="azmn-seg" role="group" title="' + esc(T("Состояние контролов", "Control preview state")) + '">' +
            '<button type="button" class="azmn-seg-btn active" data-mv-state="auto">' + esc(T("Авто", "Auto")) + "</button>" +
            '<button type="button" class="azmn-seg-btn" data-mv-state="passive">' + esc(T("Покой", "Idle")) + "</button>" +
            '<button type="button" class="azmn-seg-btn" data-mv-state="active">' + esc(T("Актив", "Active")) + "</button>" +
            '<button type="button" class="azmn-seg-btn" data-mv-state="disabled">' + esc(T("Выкл", "Dis")) + "</button>" +
          "</div>" +
          '<span class="azmn-sep"></span>' +
          '<button type="button" class="azce-btn" data-mv-act="grid" data-mv="grid-btn" title="' + esc(T("Сетка координат (выкл / 100 / 20)", "Coordinate grid (off / 100 / 20)")) + '">' + iconSvg("grid", 12) + '<span data-mv="grid-lbl">' + esc(T("Сетка", "Grid")) + "</span></button>" +
          '<button type="button" class="azce-btn" data-mv-act="bounds" title="' + esc(T("Показать рамки всех элементов", "Show all element bounds")) + '">' + iconSvg("bounds", 12) + "<span>" + esc(T("Рамки", "Bounds")) + "</span></button>" +
          '<button type="button" class="azce-btn" data-mv-act="unreg" title="' + esc(T("Показать элементы $unreg_only 1", "Show $unreg_only 1 elements")) + '">$unreg</button>' +
          '<button type="button" class="azce-btn" data-mv-act="links" title="' + esc(T("Переходить по ссылкам кнопок при клике (или Ctrl+Клик)", "Follow menu links on click (or Ctrl+Click)")) + '">' + iconSvg("link", 12) + "<span>" + esc(T("Переходы", "Links")) + "</span></button>" +
        "</div>" +

        '<div class="azmn-body" data-mv="preview-body">' +
          '<aside class="azmn-rail azmn-rail-l" data-mv="rail-l">' +
            '<div class="azmn-rail-head">' +
              '<input type="search" class="azmn-search" data-mv="out-search" placeholder="' + esc(T("Фильтр элементов...", "Filter elements...")) + '" autocomplete="off" spellcheck="false">' +
            "</div>" +
            '<div class="azmn-outliner" data-mv="outliner"></div>' +
          "</aside>" +
          '<div class="azmn-stage" data-mv="stage">' +
            '<canvas class="azmn-canvas" data-mv="canvas"></canvas>' +
          "</div>" +
          '<aside class="azmn-rail azmn-rail-r" data-mv="rail-r">' +
            '<div class="azmn-inspector" data-mv="inspector"></div>' +
          "</aside>" +
        "</div>" +

        '<div class="azmn-map-host hidden" data-mv="map-host"></div>' +

        '<div class="azmn-status" data-mv="status">' +
          '<span data-mv="st-coords">X: — · Y: —</span>' +
          '<span class="azmn-st-sep">·</span>' +
          '<span data-mv="st-sel">' + esc(T("Кликни элемент для инспекции, двойной клик — к коду", "Click element to inspect, double-click to open code")) + "</span>" +
          '<span class="azmn-st-spacer"></span>' +
          '<span data-mv="st-dim">640×480</span>' +
        "</div>" +
      "</div>";

    var elPath = box.querySelector('[data-mv="path"]');
    var elMenuId = box.querySelector('[data-mv="menuid"]');
    var elHost = box.querySelector('[data-mv="host"]');
    var elMeta = box.querySelector('[data-mv="meta"]');
    var elToolbar = box.querySelector('[data-mv="toolbar"]');
    var elZoom = box.querySelector('[data-mv="zoom"]');
    var elGridBtn = box.querySelector('[data-mv="grid-btn"]');
    var elGridLbl = box.querySelector('[data-mv="grid-lbl"]');
    var elPrevBody = box.querySelector('[data-mv="preview-body"]');
    var elMapHost = box.querySelector('[data-mv="map-host"]');
    var elRailL = box.querySelector('[data-mv="rail-l"]');
    var elRailR = box.querySelector('[data-mv="rail-r"]');
    var elOutSearch = box.querySelector('[data-mv="out-search"]');
    var elOutliner = box.querySelector('[data-mv="outliner"]');
    var elCanvas = box.querySelector('[data-mv="canvas"]');
    var elInspector = box.querySelector('[data-mv="inspector"]');
    var elStatus = box.querySelector('[data-mv="status"]');
    var elStCoords = box.querySelector('[data-mv="st-coords"]');
    var elStSel = box.querySelector('[data-mv="st-sel"]');

    elPath.textContent = ctx.path || ctx.name || "menu.txt";

    function syncHeader() {
      var doc = session.getDoc();
      if (!doc) return;
      elMenuId.textContent = doc.header.menuId || T("без ID", "no ID");
      elMenuId.classList.toggle("is-empty", !doc.header.menuId);

      var hostPath = session.getPageHostPath();
      if (hostPath) {
        elHost.textContent = T("Фон: ", "Host: ") + P().baseName(hostPath);
        elHost.dataset.openAsset = hostPath;
        elHost.classList.remove("hidden");
      } else {
        elHost.classList.add("hidden");
      }

      var parts = [];
      if (doc.images.length) parts.push(doc.images.length + " " + T("карт.", "img"));
      if (doc.animatedImages.length) parts.push(doc.animatedImages.length + " " + T("аним.", "anim"));
      if (doc.statics.length) parts.push(doc.statics.length + " " + T("текст.", "text"));
      if (doc.buttons.length) parts.push(doc.buttons.length + " " + T("кноп.", "btn"));
      if (doc.castleButtons.length) parts.push(doc.castleButtons.length + " " + T("замк.", "castles"));
      if (doc.lists.length) parts.push(doc.lists.length + " " + T("списк.", "lists"));
      if (doc.sliders.length) parts.push(doc.sliders.length + " " + T("полз.", "sliders"));
      if (doc.models.length) parts.push(doc.models.length + " 3D");
      if (doc.tables.length) parts.push(doc.tables.length + " " + T("табл.", "tables"));
      elMeta.textContent = parts.length ? parts.join(" · ") : T("Пустой скрипт меню", "Empty menu script");
    }

    function itemDisplayLabel(type, item, idx) {
      if (type === "button") return item.id || item.text || ("button #" + idx);
      if (type === "castle") return item.id || ("castle #" + idx);
      if (type === "list") return item.id || item.caption || ("list #" + idx);
      if (type === "slider") return item.id || item.caption || ("slider #" + idx);
      if (type === "static") {
        var first = String(item.text || "").trim().split("\n")[0] || "";
        return (first.length > 26 ? first.slice(0, 25) + "…" : first) || ("static #" + idx);
      }
      if (type === "model") return P().baseName(item.modelPath) || ("model #" + idx);
      if (type === "anim") return item.id + " (" + item.texturePaths.length + "f)";
      if (type === "image") return P().baseName(item.texturePath) || ("image #" + idx);
      if (type === "table") return item.id || ("table #" + idx);
      return type + " #" + idx;
    }

    function getItemByRef(ref) {
      var doc = session.getDoc();
      if (!doc || !ref) return null;
      if (ref.type === "header") return doc.header;
      var map = {
        button: doc.buttons,
        castle: doc.castleButtons,
        list: doc.lists,
        slider: doc.sliders,
        static: doc.statics,
        model: doc.models,
        anim: doc.animatedImages,
        image: doc.images,
        table: doc.tables
      };
      var arr = map[ref.type];
      return (arr && arr[ref.index]) ? arr[ref.index] : null;
    }

    function renderOutliner() {
      var doc = session.getDoc();
      if (!doc || !elOutliner) return;
      var q = outlinerQuery.trim().toLowerCase();

      var groups = [
        { key: "button", title: T("Кнопки", "Buttons"), list: doc.buttons },
        { key: "castle", title: T("Замки", "Castle Buttons"), list: doc.castleButtons },
        { key: "list",   title: T("Списки", "Lists"), list: doc.lists },
        { key: "slider", title: T("Ползунки", "Sliders"), list: doc.sliders },
        { key: "static", title: T("Текст", "Static Text"), list: doc.statics },
        { key: "model",  title: T("3D Модели", "3D Models"), list: doc.models },
        { key: "anim",   title: T("Аним. картинки", "Anim Images"), list: doc.animatedImages },
        { key: "image",  title: T("Картинки", "Images"), list: doc.images },
        { key: "table",  title: T("Таблицы", "Tables"), list: doc.tables }
      ];

      var hdrSel = !selected || selected.type === "header";
      var html =
        '<button type="button" class="azmn-out-row is-header' + (hdrSel ? " is-sel" : "") + '" data-sel-type="header" data-sel-idx="0">' +
          '<span class="azmn-out-tag">HDR</span>' +
          '<span class="azmn-out-lbl">$header' + (doc.header.menuId ? (" · " + esc(doc.header.menuId)) : "") + "</span>" +
        "</button>";

      for (var gi = 0; gi < groups.length; gi++) {
        var grp = groups[gi];
        if (!grp.list.length) continue;
        var matched = [];
        for (var ii = 0; ii < grp.list.length; ii++) {
          var lbl = itemDisplayLabel(grp.key, grp.list[ii], ii);
          if (!q || lbl.toLowerCase().indexOf(q) !== -1 || grp.key.indexOf(q) !== -1) {
            matched.push({ idx: ii, lbl: lbl, item: grp.list[ii] });
          }
        }
        if (!matched.length) continue;
        var collapsed = !!collapsedGroups[grp.key] && !q;
        html +=
          '<div class="azmn-out-grp">' +
            '<button type="button" class="azmn-out-grp-h" data-grp-toggle="' + grp.key + '">' +
              '<span class="azmn-out-caret">' + (collapsed ? "▸" : "▾") + "</span>" +
              '<span>' + esc(grp.title) + "</span>" +
              '<span class="azmn-out-cnt">' + matched.length + "</span>" +
            "</button>";
        if (!collapsed) {
          for (var mi = 0; mi < matched.length; mi++) {
            var m = matched[mi];
            var isSel = !!(selected && selected.type === grp.key && selected.index === m.idx);
            var hidden = session.isHidden(grp.key, m.idx);
            html +=
              '<div class="azmn-out-item' + (isSel ? " is-sel" : "") + (hidden ? " is-hidden" : "") + '">' +
                '<button type="button" class="azmn-out-row" data-sel-type="' + grp.key + '" data-sel-idx="' + m.idx + '" title="' + esc(m.lbl) + '">' +
                  '<span class="azmn-out-idx">#' + m.idx + "</span>" +
                  '<span class="azmn-out-lbl">' + esc(m.lbl) + "</span>" +
                "</button>" +
                '<button type="button" class="azmn-eye" data-eye-type="' + grp.key + '" data-eye-idx="' + m.idx + '" title="' + esc(hidden ? T("Показать", "Show") : T("Скрыть", "Hide")) + '">' +
                  iconSvg(hidden ? "eyeOff" : "eye", 12) +
                "</button>" +
              "</div>";
          }
        }
        html += "</div>";
      }
      elOutliner.innerHTML = html;
    }

    function renderInspector() {
      var doc = session.getDoc();
      if (!doc || !elInspector) return;
      var ref = selected || { type: "header", index: 0 };
      var item = getItemByRef(ref);
      if (!item) { ref = { type: "header", index: 0 }; item = doc.header; }

      var lineNum = item && item.src ? item.src.line : 1;
      var titleMap = {
        header: "$header",
        button: item.isImageButton ? "$img_buttons" : (item.isHotkeyButton ? "$hotkey_buttons" : (item.isTextButton ? "$text_buttons" : "$menu_items")),
        castle: "$castle_buttons",
        list: "$lists",
        slider: "$sliders",
        static: "$static_text",
        model: "$models",
        anim: "$images_anim",
        image: "$images",
        table: "$tables"
      };

      var html =
        '<div class="azmn-insp-head">' +
          '<div>' +
            '<div class="azmn-insp-type">' + esc(titleMap[ref.type] || ref.type) + (ref.type !== "header" ? (" #" + ref.index) : "") + "</div>" +
            '<div class="azmn-insp-name">' + esc(ref.type === "header" ? (item.menuId || "Header") : itemDisplayLabel(ref.type, item, ref.index)) + "</div>" +
          "</div>" +
          '<button type="button" class="azce-btn" data-jump-line="' + lineNum + '" title="' + esc(T("Перейти к строке в коде", "Jump to code line")) + '">' +
            iconSvg("code", 11) + "<span>L" + lineNum + "</span>" +
          "</button>" +
        "</div>";

      var rows = [];
      if (ref.type === "header") {
        rows.push({ k: "$menu_id", val: item.menuId || "—" });
        if (item.musicPath) rows.push({ k: "$music", html: assetChipHtml(item.musicPath, "OGG") });
        if (item.hasHelpPos) rows.push({ k: "$help_pos", val: fmt(item.helpPosX) + " " + fmt(item.helpPosY) });
        if (item.helpEmpty) rows.push({ k: "$help_empty", val: item.helpEmpty });
        if (item.delimiter) rows.push({ k: "$delimiter", val: item.delimiter });
        if (item.helpColors && item.helpColors.valid) {
          rows.push({ k: "$help_start", html: colorSwatchHtml(item.helpColors.helpStart) });
          rows.push({ k: "$warn_start", html: colorSwatchHtml(item.helpColors.warnStart) });
        }
        if (item.enabledCastles && item.enabledCastles.length) {
          rows.push({ k: "$enabled_castles", val: item.enabledCastles.join(", ") });
        }
        if (item.helpPages && item.helpPages.length) {
          var pgHtml = item.helpPages.map(function (p) { return assetChipHtml(p, "PAGE"); }).join(" ");
          rows.push({ k: "$pages", html: pgHtml });
        }
      } else if (ref.type === "image") {
        rows.push({ k: "$texture", html: assetChipHtml(item.texturePath, "TEX") });
        rows.push({ k: "$pos", val: fmt(item.x) + " " + fmt(item.y) + (item.hasOffs ? (" ($offs " + fmt(item.offsX) + " " + fmt(item.offsY) + ")") : "") });
        rows.push({ k: "$size", val: fmt(item.width) + " × " + fmt(item.height) });
        if (item.horzFlip || item.vertFlip) rows.push({ k: "Flip", val: [item.horzFlip ? "H" : "", item.vertFlip ? "V" : ""].filter(Boolean).join(" + ") });
        if (item.horzRept > 1 || item.vertRept > 1) rows.push({ k: "Repeat", val: item.horzRept + " × " + item.vertRept });
        if (item.unregOnly) rows.push({ k: "$unreg_only", val: "1" });
      } else if (ref.type === "anim") {
        rows.push({ k: "$pos", val: fmt(item.x) + " " + fmt(item.y) });
        rows.push({ k: "$size", val: fmt(item.width) + " × " + fmt(item.height) });
        rows.push({ k: "$fps", val: fmt(item.fps) });
        rows.push({ k: "Frames", html: item.texturePaths.map(function (p) { return assetChipHtml(p, "F"); }).join(" ") });
      } else if (ref.type === "static") {
        rows.push({ k: "$font_id", val: item.fontId || "default" });
        rows.push({ k: "$pos", val: fmt(item.x) + " " + fmt(item.y) });
        rows.push({ k: "$font_scale", val: fmt(item.fontScaleX) + " " + fmt(item.fontScaleY) });
        rows.push({ k: "$font_color", html: colorSwatchHtml([item.colorR, item.colorG, item.colorB, item.colorA]) });
        rows.push({ k: "$align", val: item.align || "left" });
        if (item.lineHeight) rows.push({ k: "$line_height", val: fmt(item.lineHeight) });
        if (item.unregOnly) rows.push({ k: "$unreg_only", val: "1" });
        rows.push({ k: "$text", val: item.text });
      } else if (ref.type === "button") {
        rows.push({ k: "$id", val: item.id });
        if (item.text) rows.push({ k: "$text", val: item.text });
        rows.push({ k: "$pos", val: fmt(item.x) + " " + fmt(item.y) });
        if (item.width || item.height) rows.push({ k: "$rect_size", val: fmt(item.width) + " × " + fmt(item.height) });
        if (item.plankWidth) rows.push({ k: "$plank_width", val: fmt(item.plankWidth) });
        rows.push({ k: "Align", val: item.hAlign + " / " + item.vAlign });
        if (item.imgEnabled) rows.push({ k: "$img_enabled", html: assetChipHtml(item.imgEnabled, "TEX") });
        if (item.imgDisabled) rows.push({ k: "$img_disabled", html: assetChipHtml(item.imgDisabled, "TEX") });
        if (item.subMenu) rows.push({ k: "$sub_menu", html: menuIdChipHtml(item.subMenu) });
        if (item.boxMenu) rows.push({ k: "$box_menu", html: menuIdChipHtml(item.boxMenu) });
        if (item.regMenu) rows.push({ k: "$reg_menu", html: assetChipHtml(item.regMenu, "MENU") });
        if (item.cursor3d && item.cursor3d.enabled) {
          rows.push({ k: "$cursor3d", val: fmt(item.cursor3d.posX) + " " + fmt(item.cursor3d.posY) + " " + fmt(item.cursor3d.posZ) });
        }
        if (item.caption) rows.push({ k: "$caption", val: item.caption });
        if (item.helpText) rows.push({ k: "$help", val: item.helpText });
        if (item.warningText) rows.push({ k: "$warning", val: item.warningText });
        if (item.lockText) rows.push({ k: "$lock", val: item.lockText });
      } else if (ref.type === "list") {
        rows.push({ k: "$id", val: item.id });
        rows.push({ k: "$pos", val: fmt(item.x) + " " + fmt(item.y) });
        rows.push({ k: "$rect_size", val: fmt(item.width) + " × " + fmt(item.height) });
        if (item.caption) rows.push({ k: "$caption", val: item.caption });
        rows.push({ k: "$items", val: item.items.join(" | ") || "—" });
        if (item.helpText) rows.push({ k: "$help", val: item.helpText });
      } else if (ref.type === "slider") {
        rows.push({ k: "$id", val: item.id });
        rows.push({ k: "$pos", val: fmt(item.x) + " " + fmt(item.y) });
        rows.push({ k: "$rect_size", val: fmt(item.width) + " × " + fmt(item.height) });
        rows.push({ k: "$range", val: fmt(item.rangeMin) + " .. " + fmt(item.rangeMax) });
        rows.push({ k: "$margin", val: fmt(item.marginLeft) + " / " + fmt(item.marginRight) });
        if (item.caption) rows.push({ k: "$caption", val: item.caption });
        if (item.helpText) rows.push({ k: "$help", val: item.helpText });
      } else if (ref.type === "model") {
        rows.push({ k: "$model", html: assetChipHtml(item.modelPath, "MMD") });
        if (item.texPath) rows.push({ k: "$tex", html: assetChipHtml(item.texPath, "TEX") });
        rows.push({ k: "$pos", val: fmt(item.posX) + " " + fmt(item.posY) + " " + fmt(item.posZ) });
        if (item.hasOrient) rows.push({ k: "$orient", val: fmt(item.orientX) + " " + fmt(item.orientY) + " " + fmt(item.orientZ) });
        if (item.hasRotate) rows.push({ k: "$rotate", val: fmt(item.rotateX) + " " + fmt(item.rotateY) + " " + fmt(item.rotateZ) });
        if (item.hasAxis) rows.push({ k: "$axis", val: fmt(item.axisX) + " " + fmt(item.axisY) + " " + fmt(item.axisZ) + " (spd " + fmt(item.aspeed) + ", amp " + fmt(item.aamp) + ")" });
        if (item.hasAnimRange) rows.push({ k: "$anim_range", val: item.animRangeStart + " .. " + item.animRangeEnd + " @ " + fmt(item.animFps) + " fps" });
        else if (item.hasFrame) rows.push({ k: "$frame", val: String(item.frame) });
      } else if (ref.type === "castle") {
        rows.push({ k: "$id", val: item.id });
        rows.push({ k: "$pos", val: fmt(item.pos[0]) + " " + fmt(item.pos[1]) });
        rows.push({ k: "$img_size", val: fmt(item.imgSize[0]) + " × " + fmt(item.imgSize[1]) });
        rows.push({ k: "$rect_size", val: fmt(item.rectSize[0]) + " × " + fmt(item.rectSize[1]) });
        if (item.imgEnabled) rows.push({ k: "$img_enabled", html: assetChipHtml(item.imgEnabled, "TEX") });
        if (item.imgDisabled) rows.push({ k: "$img_disabled", html: assetChipHtml(item.imgDisabled, "DOOR") });
        if (item.startLevel) rows.push({ k: "$start_level", html: assetChipHtml(item.startLevel, "LVL") });
        if (item.demoLevel) rows.push({ k: "$demo_level", html: assetChipHtml(item.demoLevel, "DEMO") });
        if (item.unableMenu) rows.push({ k: "$unable_menu", html: assetChipHtml(item.unableMenu, "MENU") });
        if (item.regMenu) rows.push({ k: "$reg_menu", html: assetChipHtml(item.regMenu, "MENU") });
        if (item.partCount) rows.push({ k: "Particles", val: item.partCount + " (r " + fmt(item.partRadius[0]) + "×" + fmt(item.partRadius[1]) + ")" });
        if (item.help) rows.push({ k: "$help", val: item.help });
        if (item.warning) rows.push({ k: "$warning", val: item.warning });
      } else if (ref.type === "table") {
        rows.push({ k: "$id", val: item.id });
        rows.push({ k: "$pos", val: fmt(item.x) + " " + fmt(item.y) });
        rows.push({ k: "$rows", val: String(item.rows) + " × " + fmt(item.rowHeight) + "px" });
        rows.push({ k: "Columns", val: item.cols.map(function (c) { return c.title || (c.width + "px"); }).join(" | ") });
      }

      html += buildPropRows(rows);
      elInspector.innerHTML = html;
    }

    function setSelected(ref) {
      selected = ref;
      renderOutliner();
      renderInspector();
      if (elStSel) {
        if (ref && ref.type !== "header") {
          var item = getItemByRef(ref);
          var ln = item && item.src ? (" · L" + item.src.line) : "";
          elStSel.textContent = ref.type + " #" + ref.index + " — " + itemDisplayLabel(ref.type, item, ref.index) + ln;
        } else {
          elStSel.textContent = T("Кликни элемент для инспекции, двойной клик — к коду", "Click element to inspect, double-click to open code");
        }
      }
    }

    function syncZoomLabel() {
      if (elZoom) elZoom.textContent = Math.round(view.zoom * 100) + "%";
    }

    function setMode(nextMode) {
      mode = nextMode === "map" ? "map" : "preview";
      var btns = box.querySelectorAll("[data-mv-mode]");
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle("active", btns[i].getAttribute("data-mv-mode") === mode);
      }
      elToolbar.classList.toggle("hidden", mode !== "preview");
      elPrevBody.classList.toggle("hidden", mode !== "preview");
      elStatus.classList.toggle("hidden", mode !== "preview");
      elMapHost.classList.toggle("hidden", mode !== "map");

      if (mode === "map") {
        if (!mapCtrl && M()) {
          mapCtrl = M().createMenuMapView(elMapHost, {
            assetStore: assetStore,
            currentPath: ctx.path || "",
            onOpenFile: function (rel) {
              if (typeof ctx.onOpenAsset === "function") ctx.onOpenAsset(rel);
            }
          });
        } else if (mapCtrl) {
          mapCtrl.markDirty();
        }
      }
    }

    function loadScriptText(text) {
      session.load(text, ctx.path || "", {});
      syncHeader();
      renderOutliner();
      renderInspector();
    }

    /* ---------- Pointer & Keyboard Interaction on Preview Canvas ---------- */
    elCanvas.addEventListener("contextmenu", function (ev) { ev.preventDefault(); });

    elCanvas.addEventListener("pointerdown", function (ev) {
      var r = elCanvas.getBoundingClientRect();
      var lx = ev.clientX - r.left, ly = ev.clientY - r.top;
      if (ev.button === 1 || ev.button === 2 || (ev.button === 0 && spaceDown)) {
        ev.preventDefault();
        panDrag = { sx: lx, sy: ly, px: view.panX, py: view.panY };
        elCanvas.setPointerCapture(ev.pointerId);
        return;
      }
      if (ev.button !== 0) return;
      mouseState.x = lx;
      mouseState.y = ly;
      mouseState.hover = true;
      mouseState.mouseDown = true;
      mouseState.clicked = true;

      var hit = session.hitTest(lx, ly);
      if (hit) {
        if ((view.followLinks || ev.ctrlKey) && (hit.type === "button" || hit.type === "castle")) {
          if (followControlLink(hit.item)) return;
        }
        setSelected({ type: hit.type, index: hit.index });
      } else {
        setSelected(null);
      }
    });

    elCanvas.addEventListener("pointermove", function (ev) {
      var r = elCanvas.getBoundingClientRect();
      var lx = ev.clientX - r.left, ly = ev.clientY - r.top;
      if (panDrag) {
        view.panX = panDrag.px + (lx - panDrag.sx);
        view.panY = panDrag.py + (ly - panDrag.sy);
        return;
      }
      mouseState.x = lx;
      mouseState.y = ly;
      mouseState.hover = true;

      var gp = session.screenToGame(lx, ly);
      if (elStCoords) {
        elStCoords.textContent = gp.inside ? ("X: " + gp.x + " · Y: " + gp.y) : "X: — · Y: —";
      }
      hoveredInfo = session.hitTest(lx, ly);
      var isInteractive = hoveredInfo && (hoveredInfo.type === "button" || hoveredInfo.type === "list" || hoveredInfo.type === "slider" || hoveredInfo.type === "castle");
      elCanvas.style.cursor = spaceDown ? "grab" : (isInteractive ? "pointer" : "default");
    });

    elCanvas.addEventListener("pointerup", function () {
      panDrag = null;
      mouseState.mouseDown = false;
    });

    elCanvas.addEventListener("pointerleave", function () {
      mouseState.hover = false;
      mouseState.mouseDown = false;
      if (elStCoords) elStCoords.textContent = "X: — · Y: —";
    });

    elCanvas.addEventListener("dblclick", function (ev) {
      var r = elCanvas.getBoundingClientRect();
      var hit = session.hitTest(ev.clientX - r.left, ev.clientY - r.top);
      if (hit && hit.item && hit.item.src && typeof ctx.onSwitchToCode === "function") {
        ctx.onSwitchToCode(hit.item.src.line);
      }
    });

    elCanvas.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      var factor = ev.deltaY < 0 ? 1.12 : (1 / 1.12);
      view.zoom = Math.max(0.25, Math.min(6, view.zoom * factor));
      syncZoomLabel();
    }, { passive: false });

    function onKeyDown(ev) {
      if (ev.code === "Space" && win.AzCustomEditors && win.AzCustomEditors.isActiveBox(box)) {
        var tag = ev.target && ev.target.tagName ? ev.target.tagName.toUpperCase() : "";
        if (tag !== "INPUT" && tag !== "TEXTAREA") spaceDown = true;
      }
    }
    function onKeyUp(ev) {
      if (ev.code === "Space") spaceDown = false;
    }
    win.addEventListener("keydown", onKeyDown);
    win.addEventListener("keyup", onKeyUp);

    /* ---------- UI Click Delegation ---------- */
    box.addEventListener("click", function (ev) {
      var target = ev.target && ev.target.closest ? ev.target.closest("button") : null;
      if (!target) return;

      var mMode = target.getAttribute("data-mv-mode");
      if (mMode) { setMode(mMode); return; }

      var stMode = target.getAttribute("data-mv-state");
      if (stMode) {
        view.forcedState = stMode;
        var stBtns = box.querySelectorAll("[data-mv-state]");
        for (var i = 0; i < stBtns.length; i++) {
          stBtns[i].classList.toggle("active", stBtns[i].getAttribute("data-mv-state") === stMode);
        }
        return;
      }

      var act = target.getAttribute("data-mv-act");
      if (act === "run") { runInGame(); return; }
      if (act === "reload") {
        assetStore.invalidateCaches();
        menuIdToPath = null;
        if (ctx.onReload) ctx.onReload();
        return;
      }
      if (act === "resmod") { if (ctx.onCopyToResmod) ctx.onCopyToResmod(); return; }
      if (act === "download") { if (ctx.onDownload) ctx.onDownload(); return; }
      if (act === "code") { if (ctx.onSwitchToCode) ctx.onSwitchToCode(); return; }
      if (act === "toggle-l") {
        showLeft = !showLeft;
        elRailL.classList.toggle("hidden", !showLeft);
        target.classList.toggle("is-active", showLeft);
        return;
      }
      if (act === "toggle-r") {
        showRight = !showRight;
        elRailR.classList.toggle("hidden", !showRight);
        target.classList.toggle("is-active", showRight);
        return;
      }
      if (act === "zoom-in") { view.zoom = Math.min(6, view.zoom * 1.2); syncZoomLabel(); return; }
      if (act === "zoom-out") { view.zoom = Math.max(0.25, view.zoom / 1.2); syncZoomLabel(); return; }
      if (act === "zoom-100" || act === "fit") { view.zoom = 1; view.panX = 0; view.panY = 0; syncZoomLabel(); return; }
      if (act === "grid") {
        view.gridStep = view.gridStep === 0 ? 100 : (view.gridStep === 100 ? 20 : 0);
        elGridBtn.classList.toggle("is-active", view.gridStep > 0);
        elGridLbl.textContent = view.gridStep > 0 ? (T("Сетка", "Grid") + " " + view.gridStep) : T("Сетка", "Grid");
        return;
      }
      if (act === "bounds") {
        view.showBounds = !view.showBounds;
        target.classList.toggle("is-active", view.showBounds);
        return;
      }
      if (act === "unreg") {
        view.showUnregOnly = !view.showUnregOnly;
        target.classList.toggle("is-active", view.showUnregOnly);
        return;
      }
      if (act === "links") {
        view.followLinks = !view.followLinks;
        target.classList.toggle("is-active", view.followLinks);
        return;
      }

      var grpKey = target.getAttribute("data-grp-toggle");
      if (grpKey) {
        collapsedGroups[grpKey] = !collapsedGroups[grpKey];
        renderOutliner();
        return;
      }

      var eyeType = target.getAttribute("data-eye-type");
      if (eyeType) {
        var eIdx = parseInt(target.getAttribute("data-eye-idx"), 10);
        session.setHidden(eyeType, eIdx, !session.isHidden(eyeType, eIdx));
        renderOutliner();
        return;
      }

      var selType = target.getAttribute("data-sel-type");
      if (selType) {
        var sIdx = parseInt(target.getAttribute("data-sel-idx"), 10);
        setSelected(selType === "header" ? null : { type: selType, index: sIdx });
        return;
      }

      var jumpLine = target.getAttribute("data-jump-line");
      if (jumpLine && typeof ctx.onSwitchToCode === "function") {
        ctx.onSwitchToCode(parseInt(jumpLine, 10));
        return;
      }

      var openAsset = target.getAttribute("data-open-asset");
      if (openAsset && typeof ctx.onOpenAsset === "function") {
        ctx.onOpenAsset(openAsset);
        return;
      }

      var openMenuId = target.getAttribute("data-open-menuid");
      if (openMenuId) {
        openByMenuId(openMenuId);
        return;
      }
    });

    if (elOutSearch) {
      elOutSearch.addEventListener("input", function () {
        outlinerQuery = elOutSearch.value || "";
        renderOutliner();
      });
    }

    /* ---------- Animation Loop (60 FPS when visible, pauses when hidden) ---------- */
    function tick(ts) {
      if (disposed || !active) { rafId = 0; return; }
      var dt = lastTs ? Math.min(0.05, Math.max(0.001, (ts - lastTs) * 0.001)) : (1 / 60);
      lastTs = ts;
      elapsedSec += dt;

      if (mode === "preview") {
        var dim = syncCanvasDpr(elCanvas);
        var c2d = elCanvas.getContext("2d");
        c2d.save();
        c2d.scale(dim.dpr, dim.dpr);
        c2d.fillStyle = "#080c15";
        c2d.fillRect(0, 0, dim.cssW, dim.cssH);

        session.render(c2d, dim.cssW, dim.cssH, elapsedSec, dt, {
          zoom: view.zoom,
          panX: view.panX,
          panY: view.panY,
          gridStep: view.gridStep,
          showBounds: view.showBounds,
          showUnregOnly: view.showUnregOnly,
          forcedState: view.forcedState,
          selected: selected,
          input: mouseState
        });
        c2d.restore();
        mouseState.clicked = false;
      } else if (mapCtrl) {
        mapCtrl.tick(elapsedSec, dt);
      }

      rafId = win.requestAnimationFrame(tick);
    }

    function startLoop() {
      if (!rafId && !disposed && active) {
        lastTs = 0;
        rafId = win.requestAnimationFrame(tick);
      }
    }

    function stopLoop() {
      if (rafId) {
        win.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    loadScriptText(ctx.text || (ctx.getText ? ctx.getText() : ""));
    startLoop();

    return {
      onActivate: function () {
        active = true;
        if (mapCtrl) mapCtrl.markDirty();
        startLoop();
      },
      onDeactivate: function () {
        active = false;
        stopLoop();
      },
      onTextUpdate: function (nextTxt) {
        loadScriptText(nextTxt);
      },
      dispose: function () {
        disposed = true;
        active = false;
        stopLoop();
        win.removeEventListener("keydown", onKeyDown);
        win.removeEventListener("keyup", onKeyUp);
        if (mapCtrl) mapCtrl.dispose();
      }
    };
  }

  /* ========================================================================
   * 2. RESOURCE PREVIEW VIEWER (bonus_res.txt / monster_res.txt / castles_list.txt)
   * ======================================================================== */
  function renderResourceViewer(box, ctx) {
    if (!P() || !R()) return false;
    var kind = ctx.textKind ? ctx.textKind.kind : "";
    if (kind !== "bonuses" && kind !== "monsters" && kind !== "castles") return false;

    var disposed = false;
    var active = true;
    var rafId = 0;
    var lastTs = 0;
    var elapsedSec = 0;

    var thumbsDirty = true;
    var assetStore = R().createAssetStore(function () {
      thumbsDirty = true;
    });
    var parsed = null;
    var activeIdx = 0;
    var listFilter = "";

    var defaultYaw = kind === "monsters" ? 0.28 : 0.4;
    var defaultPitch = kind === "monsters" ? 0.20 : 0.28;
    var resState = {
      yaw: defaultYaw,
      pitch: defaultPitch,
      zoom: 1.0,
      autoSpin: kind === "bonuses",
      showBbox: false,
      showBbox2: false,
      showObjBbox: false,
      hardTex: false,
      activeClip: null,
      animTime: 0,
      dieBurstPending: false,
      dieActive: false,
      dieClock: 0,
      dieMaxLife: 1,
      particles: []
    };
    var drag = null;

    var badgeMap = { bonuses: "BONUS", monsters: "MOB", castles: "CASTLE" };

    box.innerHTML =
      '<div class="azce-root azmn-root">' +
        '<div class="azce-head">' +
          '<div class="azce-head-left">' +
            '<div class="azce-title-row">' +
              '<span class="azmn-badge">' + badgeMap[kind] + "</span>" +
              '<span class="azce-path">' + esc(ctx.path || ctx.name || "") + "</span>" +
            "</div>" +
            '<div class="azce-meta-row" data-rv="meta"></div>' +
          "</div>" +
          '<div class="azce-head-actions">' +
            '<button type="button" class="azce-btn" data-rv-act="reload" title="' + esc(T("Перечитать", "Reload")) + '">↻</button>' +
            (ctx.onCopyToResmod ? '<button type="button" class="azce-btn" data-rv-act="resmod">→ resmod/</button>' : "") +
            '<button type="button" class="azce-btn" data-rv-act="download">↓</button>' +
            '<button type="button" class="azce-btn" data-rv-act="code">' + iconSvg("code", 12) + "<span>" + esc(T("Код", "Code")) + "</span></button>" +
          "</div>" +
        "</div>" +
        '<div class="azmn-toolbar" data-rv="toolbar"></div>' +
        '<div class="azmn-body">' +
          '<aside class="azmn-rail azmn-rail-l">' +
            '<div class="azmn-rail-head">' +
              '<input type="search" class="azmn-search" data-rv="search" placeholder="' + esc(T("Поиск...", "Filter...")) + '" autocomplete="off" spellcheck="false">' +
            "</div>" +
            '<div class="azmn-outliner" data-rv="list"></div>' +
          "</aside>" +
          '<div class="azmn-stage">' +
            '<canvas class="azmn-canvas" data-rv="canvas"></canvas>' +
          "</div>" +
          '<aside class="azmn-rail azmn-rail-r">' +
            '<div class="azmn-inspector" data-rv="inspector"></div>' +
          "</aside>" +
        "</div>" +
      "</div>";

    var elMeta = box.querySelector('[data-rv="meta"]');
    var elBar = box.querySelector('[data-rv="toolbar"]');
    var elSearch = box.querySelector('[data-rv="search"]');
    var elList = box.querySelector('[data-rv="list"]');
    var elCanvas = box.querySelector('[data-rv="canvas"]');
    var elInspector = box.querySelector('[data-rv="inspector"]');

    function getEntries() { return parsed ? parsed.entries : []; }
    function getActiveEntry() {
      var list = getEntries();
      if (!list.length) return null;
      if (activeIdx < 0 || activeIdx >= list.length) activeIdx = 0;
      return list[activeIdx];
    }

    function renderToolbar() {
      var e = getActiveEntry();
      if (kind === "bonuses") {
        elBar.innerHTML =
          '<button type="button" class="azce-btn' + (resState.autoSpin ? " is-active" : "") + '" data-rv-opt="spin">' + esc(T("Вращение", "Auto Spin")) + "</button>" +
          '<button type="button" class="azce-btn' + (resState.showBbox ? " is-active" : "") + '" data-rv-opt="bbox">bbox</button>' +
          '<button type="button" class="azce-btn" data-rv-opt="reset">' + iconSvg("fit", 12) + "<span>" + esc(T("Сброс камеры", "Reset View")) + "</span></button>" +
          '<span class="azmn-hint">' + esc(T("ЛКМ — вращать · Колесо — зум", "Drag to orbit · Scroll to zoom")) + "</span>";
      } else if (kind === "monsters") {
        var clips = (e && e.animRel) ? assetStore.getAnimClips(e.animRel) : [];
        var clipBtns = '<button type="button" class="azmn-seg-btn' + (!resState.activeClip ? " active" : "") + '" data-rv-clip="-1">' + esc(T("Поза", "Idle")) + "</button>";
        for (var ci = 0; ci < clips.length && ci < 6; ci++) {
          var isCur = !!(resState.activeClip && resState.activeClip.name === clips[ci].name);
          clipBtns += '<button type="button" class="azmn-seg-btn' + (isCur ? " active" : "") + '" data-rv-clip="' + ci + '">' + esc(clips[ci].name) + "</button>";
        }
        elBar.innerHTML =
          '<button type="button" class="azce-btn' + (resState.showBbox ? " is-active" : "") + '" data-rv-opt="bbox">bbox</button>' +
          '<button type="button" class="azce-btn' + (resState.showBbox2 ? " is-active" : "") + '" data-rv-opt="bbox2">bbox2</button>' +
          '<button type="button" class="azce-btn' + (resState.showObjBbox ? " is-active" : "") + '" data-rv-opt="obj_bbox">obj_bbox</button>' +
          '<span class="azmn-sep"></span>' +
          '<button type="button" class="azce-btn' + (resState.hardTex ? " is-active" : "") + '" data-rv-opt="hard">' + esc(T("Hard скин", "Hard tex")) + "</button>" +
          '<button type="button" class="azce-btn is-primary" data-rv-opt="die">' + iconSvg("burst", 12) + "<span>Die FX</span></button>" +
          '<span class="azmn-sep"></span>' +
          '<div class="azmn-seg">' + clipBtns + "</div>" +
          '<button type="button" class="azce-btn" data-rv-opt="reset">' + iconSvg("fit", 12) + "</button>";
      } else {
        var lvls = (e && e.levels) ? e.levels : [];
        var chips = lvls.map(function (l) { return assetChipHtml(l, "LVL"); }).join(" ");
        elBar.innerHTML =
          '<span class="azmn-hint">' + esc(T("Уровни замка:", "Castle levels:")) + "</span> " +
          (chips || '<span class="azmn-hint">—</span>');
      }
    }

    function renderEntryList() {
      var list = getEntries();
      var q = listFilter.trim().toLowerCase();
      var isCastle = kind === "castles";
      var tw = isCastle ? 76 : 60;
      var th = isCastle ? 56 : 60;
      var html = "";
      for (var i = 0; i < list.length; i++) {
        var e = list[i];
        var lbl = e.name || ("#" + i);
        if (q && lbl.toLowerCase().indexOf(q) === -1) continue;
        html +=
          '<button type="button" class="azmn-out-row is-thumb-row' + (i === activeIdx ? " is-sel" : "") + '" data-rv-pick="' + i + '">' +
            '<canvas class="azmn-thumb' + (isCastle ? " is-castle" : "") + '" width="' + tw + '" height="' + th + '" data-rv-thumb="' + i + '"></canvas>' +
            '<span class="azmn-out-lbl">' + esc(lbl) + "</span>" +
            (e.src ? '<span class="azmn-out-idx">L' + e.src.line + "</span>" : "") +
          "</button>";
      }
      elList.innerHTML = html || '<div class="azmn-empty">' + esc(T("Ничего не найдено", "No entries")) + "</div>";
      thumbsDirty = true;
    }

    function updateEntryThumbnails() {
      if (!thumbsDirty || !elList) return;
      var list = getEntries();
      var canvases = elList.querySelectorAll("canvas[data-rv-thumb]");
      var wantKey = kind + ":" + (resState.hardTex ? "H" : "E");
      var budget = 6;
      var anyPending = false;
      for (var i = 0; i < canvases.length; i++) {
        var cv = canvases[i];
        if (cv.dataset.thumbDone === wantKey) continue;
        if (budget <= 0) { anyPending = true; break; }
        var idx = parseInt(cv.getAttribute("data-rv-thumb"), 10);
        var entry = list[idx];
        if (!entry) { cv.dataset.thumbDone = wantKey; continue; }
        budget--;
        var done = R().renderEntryThumbnail(cv, kind, entry, { hardTex: resState.hardTex }, assetStore);
        if (done) cv.dataset.thumbDone = wantKey;
        else anyPending = true;
      }
      if (!anyPending) thumbsDirty = false;
    }

    function renderInspector() {
      var e = getActiveEntry();
      if (!e) { elInspector.innerHTML = ""; return; }
      var ln = e.src ? e.src.line : 1;
      var html =
        '<div class="azmn-insp-head">' +
          '<div>' +
            '<div class="azmn-insp-type">' + badgeMap[kind] + " #" + activeIdx + "</div>" +
            '<div class="azmn-insp-name">' + esc(e.name) + "</div>" +
          "</div>" +
          '<button type="button" class="azce-btn" data-jump-line="' + ln + '">' + iconSvg("code", 11) + "<span>L" + ln + "</span></button>" +
        "</div>";

      var rows = [];
      if (kind === "bonuses") {
        if (e.modelRel) rows.push({ k: "$model", html: assetChipHtml(e.modelRel, "MMD") });
        if (e.textureRel) rows.push({ k: "$texture", html: assetChipHtml(e.textureRel, "TEX") });
        if (e.iconRel) rows.push({ k: "$icon", html: assetChipHtml(e.iconRel, "ICON") });
        if (e.soundRel) rows.push({ k: "$sound", html: assetChipHtml(e.soundRel, "WAV") });
        if (e.cost) rows.push({ k: "$cost", val: fmt(e.cost, 0) });
        if (e.hasGlow) rows.push({ k: "$glow_color", html: colorSwatchHtml(e.glow) });
        if (e.hasBbox) rows.push({ k: "$bbox", val: e.bboxMin.map(fmt).join(" ") + " → " + e.bboxMax.map(fmt).join(" ") });
        if (parsed.bonusFx && parsed.bonusFx.loaded) {
          rows.push({ k: "FX Glow", html: assetChipHtml(parsed.bonusFx.glowTex, "FX") });
          rows.push({ k: "FX Size / Rot", val: fmt(parsed.bonusFx.size) + " / " + fmt(parsed.bonusFx.rotSpeed) });
        }
      } else if (kind === "monsters") {
        if (e.modelRel) rows.push({ k: "$model", html: assetChipHtml(e.modelRel, "MMD") });
        if (e.texEasy) rows.push({ k: "$tex_easy", html: assetChipHtml(e.texEasy, "TEX") });
        if (e.texHard) rows.push({ k: "$tex_hard", html: assetChipHtml(e.texHard, "HARD") });
        if (e.animRel) rows.push({ k: "$animation", html: assetChipHtml(e.animRel, "ANIM") });
        rows.push({ k: "$speed / up / vert", val: fmt(e.speed) + " / " + fmt(e.speedUp) + " / " + fmt(e.vertSpeed) });
        if (e.hasPartColor) rows.push({ k: "$part_color", html: colorSwatchHtml(e.partColor) });
        if (e.hasPartColorHard) rows.push({ k: "$part_color_hard", html: colorSwatchHtml(e.partColorHard) });
        if (e.hasBbox) rows.push({ k: "$bbox", val: e.bboxMin.map(fmt).join(" ") + " → " + e.bboxMax.map(fmt).join(" ") });
        if (e.hasBbox2) rows.push({ k: "$bbox2", val: e.bbox2Min.map(fmt).join(" ") + " → " + e.bbox2Max.map(fmt).join(" ") });
        if (e.hasObjBbox) rows.push({ k: "$obj_bbox", val: e.objBboxMin.map(fmt).join(" ") + " → " + e.objBboxMax.map(fmt).join(" ") });
        if (e.dieBlast && e.dieBlast.loaded) {
          rows.push({ k: "$die_blast", val: e.dieBlast.count + " parts · spd " + fmt(e.dieBlast.speed) });
          if (e.dieBlast.texture) rows.push({ k: "Blast Tex 1", html: assetChipHtml(e.dieBlast.texture, "FX") });
          if (e.dieBlast.texture2) rows.push({ k: "Blast Tex 2", html: assetChipHtml(e.dieBlast.texture2, "FX") });
        }
      } else {
        rows.push({ k: "$color", html: colorSwatchHtml(e.color) });
        rows.push({ k: "$levels", html: e.levels.map(function (l) { return assetChipHtml(l, "LVL"); }).join(" ") });
        rows.push({ k: "$images", val: String(e.images.length) });
        for (var ii = 0; ii < e.images.length; ii++) {
          var im = e.images[ii];
          rows.push({
            k: "Img #" + ii,
            html: assetChipHtml(im.textureRel, "TEX") + ' <span class="azmn-mini-dim">' + fmt(im.pos[0], 0) + "," + fmt(im.pos[1], 0) + " " + fmt(im.size[0], 0) + "×" + fmt(im.size[1], 0) + "</span>"
          });
        }
      }

      html += buildPropRows(rows);
      elInspector.innerHTML = html;
    }

    function loadData(text) {
      if (kind === "bonuses") parsed = P().parseBonusRes(text);
      else if (kind === "monsters") parsed = P().parseMonsterRes(text);
      else parsed = P().parseCastles(text);

      var cnt = getEntries().length;
      elMeta.textContent = cnt + " " + (kind === "bonuses" ? T("бонусов", "bonuses") : (kind === "monsters" ? T("монстров", "monsters") : T("замков", "castles")));
      resState.activeClip = null;
      renderEntryList();
      renderToolbar();
      renderInspector();
    }

    elCanvas.addEventListener("pointerdown", function (ev) {
      if (kind === "castles" || ev.button !== 0) return;
      drag = { sx: ev.clientX, sy: ev.clientY, yaw: resState.yaw, pitch: resState.pitch };
      elCanvas.setPointerCapture(ev.pointerId);
    });
    elCanvas.addEventListener("pointermove", function (ev) {
      if (!drag) return;
      resState.yaw = drag.yaw + (ev.clientX - drag.sx) * 0.012;
      resState.pitch = Math.max(-1.45, Math.min(1.45, drag.pitch + (ev.clientY - drag.sy) * 0.012));
    });
    elCanvas.addEventListener("pointerup", function () { drag = null; });
    elCanvas.addEventListener("wheel", function (ev) {
      if (kind === "castles") return;
      ev.preventDefault();
      var f = ev.deltaY < 0 ? 1.12 : (1 / 1.12);
      resState.zoom = Math.max(0.25, Math.min(4.5, resState.zoom * f));
    }, { passive: false });

    box.addEventListener("click", function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest("button") : null;
      if (!btn) return;
      var act = btn.getAttribute("data-rv-act");
      if (act === "reload") { assetStore.invalidateCaches(); if (ctx.onReload) ctx.onReload(); return; }
      if (act === "resmod") { if (ctx.onCopyToResmod) ctx.onCopyToResmod(); return; }
      if (act === "download") { if (ctx.onDownload) ctx.onDownload(); return; }
      if (act === "code") { if (ctx.onSwitchToCode) ctx.onSwitchToCode(); return; }

      var pick = btn.getAttribute("data-rv-pick");
      if (pick != null) {
        activeIdx = parseInt(pick, 10);
        resState.activeClip = null;
        resState.dieActive = false;
        var rows = elList.querySelectorAll("[data-rv-pick]");
        for (var ri = 0; ri < rows.length; ri++) {
          rows[ri].classList.toggle("is-sel", parseInt(rows[ri].getAttribute("data-rv-pick"), 10) === activeIdx);
        }
        renderToolbar();
        renderInspector();
        return;
      }

      var opt = btn.getAttribute("data-rv-opt");
      if (opt) {
        if (opt === "spin") resState.autoSpin = !resState.autoSpin;
        else if (opt === "bbox") resState.showBbox = !resState.showBbox;
        else if (opt === "bbox2") resState.showBbox2 = !resState.showBbox2;
        else if (opt === "obj_bbox") resState.showObjBbox = !resState.showObjBbox;
        else if (opt === "hard") { resState.hardTex = !resState.hardTex; thumbsDirty = true; }
        else if (opt === "die") resState.dieBurstPending = true;
        else if (opt === "reset") { resState.yaw = defaultYaw; resState.pitch = defaultPitch; resState.zoom = 1; }
        renderToolbar();
        return;
      }

      var clipIdx = btn.getAttribute("data-rv-clip");
      if (clipIdx != null) {
        var ci = parseInt(clipIdx, 10);
        var e = getActiveEntry();
        var clips = (e && e.animRel) ? assetStore.getAnimClips(e.animRel) : [];
        resState.activeClip = (ci >= 0 && clips[ci]) ? clips[ci] : null;
        resState.animTime = 0;
        renderToolbar();
        return;
      }

      var jumpLine = btn.getAttribute("data-jump-line");
      if (jumpLine && typeof ctx.onSwitchToCode === "function") {
        ctx.onSwitchToCode(parseInt(jumpLine, 10));
        return;
      }

      var openAsset = btn.getAttribute("data-open-asset");
      if (openAsset && typeof ctx.onOpenAsset === "function") {
        ctx.onOpenAsset(openAsset);
      }
    });

    if (elSearch) {
      elSearch.addEventListener("input", function () {
        listFilter = elSearch.value || "";
        renderEntryList();
      });
    }

    function tick(ts) {
      if (disposed || !active) { rafId = 0; return; }
      var dt = lastTs ? Math.min(0.05, Math.max(0.001, (ts - lastTs) * 0.001)) : (1 / 60);
      lastTs = ts;
      elapsedSec += dt;

      var dim = syncCanvasDpr(elCanvas);
      var c2d = elCanvas.getContext("2d");
      c2d.save();
      c2d.scale(dim.dpr, dim.dpr);
      var e = getActiveEntry();
      if (kind === "bonuses") {
        R().renderBonusPreview(c2d, dim.cssW, dim.cssH, e, parsed ? parsed.bonusFx : null, resState, elapsedSec, assetStore);
      } else if (kind === "monsters") {
        R().renderMonsterPreview(c2d, dim.cssW, dim.cssH, e, resState, elapsedSec, dt, assetStore);
      } else {
        R().renderCastleResPreview(c2d, dim.cssW, dim.cssH, e, assetStore);
      }
      c2d.restore();
      if (thumbsDirty) updateEntryThumbnails();
      rafId = win.requestAnimationFrame(tick);
    }

    function startLoop() {
      if (!rafId && !disposed && active) {
        lastTs = 0;
        rafId = win.requestAnimationFrame(tick);
      }
    }
    function stopLoop() {
      if (rafId) { win.cancelAnimationFrame(rafId); rafId = 0; }
    }

    loadData(ctx.text || (ctx.getText ? ctx.getText() : ""));
    startLoop();

    return {
      onActivate: function () { active = true; startLoop(); },
      onDeactivate: function () { active = false; stopLoop(); },
      onTextUpdate: function (nextTxt) { loadData(nextTxt); },
      dispose: function () { disposed = true; active = false; stopLoop(); }
    };
  }

  /* ---------- Registration in AzCustomEditors ---------- */
  if (win.AzCustomEditors && typeof win.AzCustomEditors.register === "function") {
    win.AzCustomEditors.register({
      id: "menu-viewer",
      kind: "text",
      priority: 85,
      fullWidth: true,
      labelRu: "Просмотр меню",
      labelEn: "Menu Viewer",
      match: function (ctx) {
        return !!(ctx && ctx.textKind && ctx.textKind.kind === "menu");
      },
      render: renderMenuViewer
    });

    win.AzCustomEditors.register({
      id: "menu-res-viewer",
      kind: "text",
      priority: 85,
      fullWidth: true,
      labelRu: "Просмотр ресурсов",
      labelEn: "Resource Preview",
      match: function (ctx) {
        var k = ctx && ctx.textKind && ctx.textKind.kind;
        return k === "bonuses" || k === "monsters" || k === "castles";
      },
      render: renderResourceViewer
    });
  }

  win.AzMenuViewer = {
    renderMenuViewer: renderMenuViewer,
    renderResourceViewer: renderResourceViewer
  };
})(window);
