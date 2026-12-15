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
  function E() { return win.AzMenuEdit; }
  function INS() { return win.AzMenuInspector; }

  /* ---------- Crisp Inline SVG Icons ---------- */
  var ICONS = {
    design:  '<path d="M11.5 2.5l2 2L5.2 12.8 2.5 13.5l.7-2.7L11.5 2.5z"/><line x1="9.6" y1="4.4" x2="11.6" y2="6.4"/>',
    preview: '<rect x="2" y="2.5" width="12" height="9" rx="1.4"/><line x1="5.5" y1="14" x2="10.5" y2="14"/><line x1="8" y1="11.5" x2="8" y2="14"/>',
    map:     '<rect x="1.8" y="2.5" width="4.4" height="3.2" rx="0.8"/><rect x="9.8" y="2.5" width="4.4" height="3.2" rx="0.8"/><rect x="9.8" y="10.3" width="4.4" height="3.2" rx="0.8"/><path d="M6.2 4.1h3.6M6.2 4.1c1.8 0 1.8 7.8 3.6 7.8"/>',
    play:    '<polygon points="4.5 3 13 8 4.5 13 4.5 3" fill="currentColor" stroke="none"/>',
    save:    '<path d="M3 2.5h8.2l2.3 2.3V13.5H3V2.5z"/><rect x="5.2" y="2.5" width="5.2" height="3.5"/><rect x="5" y="9" width="6" height="4.5"/>',
    undo:    '<path d="M4 6.5h6a3.2 3.2 0 1 1 0 6.4H7.5"/><polyline points="6.5 4 4 6.5 6.5 9"/>',
    redo:    '<path d="M12 6.5H6a3.2 3.2 0 1 0 0 6.4h2.5"/><polyline points="9.5 4 12 6.5 9.5 9"/>',
    plus:    '<line x1="8" y1="3" x2="8" y2="13"/><line x1="3" y1="8" x2="13" y2="8"/>',
    dup:     '<rect x="5.5" y="5.5" width="8" height="8" rx="1.2"/><path d="M10.5 5.5V3.7A1.2 1.2 0 0 0 9.3 2.5H3.7A1.2 1.2 0 0 0 2.5 3.7v5.6a1.2 1.2 0 0 0 1.2 1.2h1.8"/>',
    trash:   '<polyline points="2.8 4.5 13.2 4.5"/><path d="M5.8 4.5V3h4.4v1.5"/><path d="M4.2 4.5l.6 8.5a1 1 0 0 0 1 .9h4.4a1 1 0 0 0 1-.9l.6-8.5"/>',
    magnet:  '<path d="M4 3v5a4 4 0 0 0 8 0V3"/><line x1="4" y1="5.5" x2="6.2" y2="5.5"/><line x1="9.8" y1="5.5" x2="12" y2="5.5"/>',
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
   * 1. MENU CONSTRUCTOR & PREVIEW (scripts/menu_*.txt, help_page*.txt, ...)
   * ======================================================================== */
  var ADD_MENU_ITEMS = [
    { groupRu: "Контролы", groupEn: "Controls", items: [
      { kind: "menu_item",     ru: "Пункт меню ($menu_items)",         en: "Menu Item ($menu_items)" },
      { kind: "text_button",   ru: "Текстовая кнопка ($text_buttons)", en: "Text Button ($text_buttons)" },
      { kind: "img_button",    ru: "Кнопка-картинка ($img_buttons)",   en: "Image Button ($img_buttons)" },
      { kind: "hotkey_button", ru: "Клавиша ($hotkey_buttons)",        en: "Hotkey Button ($hotkey_buttons)" },
      { kind: "list",          ru: "Список ($lists)",                  en: "List ($lists)" },
      { kind: "slider",        ru: "Ползунок ($sliders)",              en: "Slider ($sliders)" }
    ]},
    { groupRu: "Визуал и 3D", groupEn: "Visuals & 3D", items: [
      { kind: "static",        ru: "Текст ($static_text)",             en: "Static Text ($static_text)" },
      { kind: "image",         ru: "Картинка ($images)",               en: "Image ($images)" },
      { kind: "anim_image",    ru: "Аним. картинка ($images_anim)",    en: "Anim Image ($images_anim)" },
      { kind: "model",         ru: "3D Модель ($models)",              en: "3D Model ($models)" },
      { kind: "castle",        ru: "Замок ($castle_buttons)",          en: "Castle Button ($castle_buttons)" }
    ]}
  ];

  var GRID_STEPS = [1, 2, 4, 5, 8, 10, 16, 20, 25, 32, 50, 100];

  function renderMenuViewer(box, ctx) {
    if (!P() || !R()) return false;

    var disposed = false;
    var active = true;
    var rafId = 0;
    var lastTs = 0;
    var elapsedSec = 0;

    var mode = "constructor"; // "constructor" | "preview" | "map"
    var showLeft = true;
    var showRight = true;
    var view = {
      zoom: 1.0,
      panX: 0,
      panY: 0,
      showGrid: false,
      snapToGrid: false,
      gridStep: 10,
      showBounds: false,
      showUnregOnly: false,
      followLinks: false,
      forcedState: "auto" // "auto" | "passive" | "active" | "disabled"
    };

    var currentText = "";
    var savedText = "";
    var dirty = !!ctx.dirty;
    var suppressHostTextUpdate = false;
    var undoStack = [];
    var redoStack = [];
    var MAX_UNDO = 100;

    var selected = null;   // primary { type, index }
    var selection = [];    // array of { type, index }
    var outlinerQuery = "";
    var collapsedGroups = Object.create(null);
    var openChains = Object.create(null);

    var mouseState = { x: -1e7, y: -1e7, hover: false, mouseDown: false, clicked: false };
    var panDrag = null;
    var dragOp = null;     // { kind: "move"|"resize"|"marquee", ... }
    var rightClickStart = null;
    var spaceDown = false;
    var activeGuides = null;
    var activeHud = null;
    var mapCtrl = null;
    var menuIdToPath = null;
    var inspectorCtrl = null;

    var assetStore = R().createAssetStore(function () {
      if (mapCtrl) mapCtrl.markDirty();
      if (inspectorCtrl) inspectorCtrl.refreshThumbs(assetStore);
    });
    var lastFsSig = typeof assetStore.getFsSignature === "function" ? assetStore.getFsSignature() : "";
    var session = R().createMenuPreviewSession(assetStore);

    function isDesign() { return mode === "constructor"; }

    function selKey(ref) { return ref ? (ref.type + ":" + ref.index) : ""; }

    function isInSelection(type, index) {
      for (var i = 0; i < selection.length; i++) {
        if (selection[i].type === type && selection[i].index === index) return true;
      }
      return false;
    }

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

    function doSave() {
      if (typeof ctx.saveText !== "function") return Promise.resolve(false);
      return Promise.resolve(ctx.saveText()).then(function (ok) {
        if (ok && !disposed) {
          savedText = currentText;
          dirty = false;
          syncUndoSaveUi();
        }
        return !!ok;
      });
    }

    function runInGame() {
      var doc = session.getDoc();
      var targetId = doc && doc.header ? doc.header.menuId : "";
      var targetScript = ctx.path || ctx.name || "";
      var hostPath = session.getPageHostPath();
      if (hostPath) {
        var hostTxt = assetStore.readText(hostPath);
        if (hostTxt) {
          var hostDoc = P().parseMenuScript(hostTxt);
          if (hostDoc && hostDoc.header && hostDoc.header.menuId) {
            targetId = hostDoc.header.menuId;
            targetScript = hostPath;
          }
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
      var scriptRel = P().normRel(targetScript).replace(/^resmod\//i, "").replace(/^data\//i, "");
      var reloadEdited = false;
      if (dirty || (ctx.source === "project")) {
        reloadEdited = true;
      } else if (scriptRel && assetStore.resolveAssetMeta) {
        var am = assetStore.resolveAssetMeta(scriptRel);
        if (am && (am.inResmod || am.memfsEdited)) reloadEdited = true;
      }
      var exec = function () {
        var cmd = "m_show " + targetId + ((reloadEdited && scriptRel) ? (" " + scriptRel) : "");
        var ok = win.AzExecConsole(cmd);
        if (ctx.onNotify) {
          ctx.onNotify(
            ok ? T("Меню открыто в игре", "Menu opened in game") : T("Игра ещё не запущена", "Game not running"),
            ok ? ("m_show " + targetId) : T("Нажми Play в окне игры или дождись загрузки", "Start the game first"),
            ok ? "ok" : "warn"
          );
        }
      };
      if (dirty && typeof ctx.saveText === "function") {
        doSave().then(exec);
      } else {
        exec();
      }
    }

    /* ---------- Root DOM Shell ---------- */
    var stepOptions = GRID_STEPS.map(function (st) {
      return '<option value="' + st + '"' + (st === view.gridStep ? " selected" : "") + '>' + st + "px</option>";
    }).join("");

    var addMenuHtml = "";
    for (var ag = 0; ag < ADD_MENU_ITEMS.length; ag++) {
      var grp = ADD_MENU_ITEMS[ag];
      addMenuHtml += '<div class="azmn-dd-head">' + esc(T(grp.groupRu, grp.groupEn)) + "</div>";
      for (var ai = 0; ai < grp.items.length; ai++) {
        var it = grp.items[ai];
        addMenuHtml += '<button type="button" class="azmn-dd-item" data-mv-add="' + it.kind + '">' + esc(T(it.ru, it.en)) + "</button>";
      }
    }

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
              '<button type="button" class="azmn-seg-btn active" data-mv-mode="constructor">' + iconSvg("design", 12) + "<span>" + esc(T("Конструктор", "Design")) + "</span></button>" +
              '<button type="button" class="azmn-seg-btn" data-mv-mode="preview">' + iconSvg("preview", 12) + "<span>" + esc(T("Превью", "Preview")) + "</span></button>" +
              '<button type="button" class="azmn-seg-btn" data-mv-mode="map">' + iconSvg("map", 12) + "<span>" + esc(T("Карта", "Map")) + "</span></button>" +
            "</div>" +
            '<button type="button" class="azce-btn" data-mv-act="undo" data-mv="btn-undo" disabled title="' + esc(T("Отменить (Ctrl+Z)", "Undo (Ctrl+Z)")) + '">' + iconSvg("undo", 12) + "</button>" +
            '<button type="button" class="azce-btn" data-mv-act="redo" data-mv="btn-redo" disabled title="' + esc(T("Повторить (Ctrl+Y)", "Redo (Ctrl+Y)")) + '">' + iconSvg("redo", 12) + "</button>" +
            (typeof ctx.saveText === "function" ? '<button type="button" class="azce-btn" data-mv-act="save" data-mv="btn-save" title="' + esc(T("Сохранить (Ctrl+S)", "Save (Ctrl+S)")) + '">' + iconSvg("save", 12) + "<span>" + esc(T("Сохранить", "Save")) + "</span></button>" : "") +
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
          '<div class="azmn-dd-wrap" data-mv="design-add">' +
            '<button type="button" class="azce-btn is-primary" data-mv-act="add-menu" title="' + esc(T("Добавить элемент в меню", "Add menu element")) + '">' + iconSvg("plus", 12) + "<span>" + esc(T("Добавить ▾", "Add ▾")) + "</span></button>" +
            '<div class="azmn-dd hidden" data-mv="add-dd">' + addMenuHtml + "</div>" +
          "</div>" +
          '<button type="button" class="azce-btn" data-mv-act="dup" data-mv="btn-dup" disabled title="' + esc(T("Дублировать (Ctrl+D)", "Duplicate (Ctrl+D)")) + '">' + iconSvg("dup", 12) + "</button>" +
          '<button type="button" class="azce-btn" data-mv-act="del" data-mv="btn-del" disabled title="' + esc(T("Удалить (Del)", "Delete (Del)")) + '">' + iconSvg("trash", 12) + "</button>" +
          '<span class="azmn-sep" data-mv="design-sep"></span>' +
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
          '<button type="button" class="azce-btn" data-mv-act="grid" data-mv="grid-btn" title="' + esc(T("Показать/скрыть сетку", "Toggle grid")) + '">' + iconSvg("grid", 12) + "</button>" +
          '<button type="button" class="azce-btn" data-mv-act="snap" data-mv="snap-btn" title="' + esc(T("Привязка к сетке (Магнит)", "Snap to grid")) + '">' + iconSvg("magnet", 12) + "</button>" +
          '<select class="azmn-step-sel" data-mv="grid-step" title="' + esc(T("Шаг сетки", "Grid step")) + '">' + stepOptions + "</select>" +
          '<button type="button" class="azce-btn" data-mv-act="bounds" title="' + esc(T("Показать рамки всех элементов", "Show all element bounds")) + '">' + iconSvg("bounds", 12) + "<span>" + esc(T("Рамки", "Bounds")) + "</span></button>" +
          '<button type="button" class="azce-btn" data-mv-act="unreg" title="' + esc(T("Показать элементы $unreg_only 1", "Show $unreg_only 1 elements")) + '">$unreg</button>' +
          '<button type="button" class="azce-btn hidden" data-mv-act="links" data-mv="btn-links" title="' + esc(T("Переходить по ссылкам кнопок при клике (или Ctrl+Клик)", "Follow menu links on click (or Ctrl+Click)")) + '">' + iconSvg("link", 12) + "<span>" + esc(T("Переходы", "Links")) + "</span></button>" +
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
            '<div class="azmn-ctx-menu hidden" data-mv="ctx-menu"></div>' +
          "</div>" +
          '<aside class="azmn-rail azmn-rail-r" data-mv="rail-r">' +
            '<div class="azmn-inspector" data-mv="inspector"></div>' +
          "</aside>" +
        "</div>" +

        '<div class="azmn-map-host hidden" data-mv="map-host"></div>' +

        '<div class="azmn-status" data-mv="status">' +
          '<span data-mv="st-coords">X: — · Y: —</span>' +
          '<span class="azmn-st-sep">·</span>' +
          '<span data-mv="st-sel"></span>' +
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
    var elSnapBtn = box.querySelector('[data-mv="snap-btn"]');
    var elGridStep = box.querySelector('[data-mv="grid-step"]');
    var elAddWrap = box.querySelector('[data-mv="design-add"]');
    var elAddDd = box.querySelector('[data-mv="add-dd"]');
    var elDesignSep = box.querySelector('[data-mv="design-sep"]');
    var elBtnUndo = box.querySelector('[data-mv="btn-undo"]');
    var elBtnRedo = box.querySelector('[data-mv="btn-redo"]');
    var elBtnSave = box.querySelector('[data-mv="btn-save"]');
    var elBtnDup = box.querySelector('[data-mv="btn-dup"]');
    var elBtnDel = box.querySelector('[data-mv="btn-del"]');
    var elBtnLinks = box.querySelector('[data-mv="btn-links"]');
    var elPrevBody = box.querySelector('[data-mv="preview-body"]');
    var elMapHost = box.querySelector('[data-mv="map-host"]');
    var elRailL = box.querySelector('[data-mv="rail-l"]');
    var elRailR = box.querySelector('[data-mv="rail-r"]');
    var elOutSearch = box.querySelector('[data-mv="out-search"]');
    var elOutliner = box.querySelector('[data-mv="outliner"]');
    var elStage = box.querySelector('[data-mv="stage"]');
    var elCanvas = box.querySelector('[data-mv="canvas"]');
    var elCtxMenu = box.querySelector('[data-mv="ctx-menu"]');
    var elInspector = box.querySelector('[data-mv="inspector"]');
    var elStatus = box.querySelector('[data-mv="status"]');
    var elStCoords = box.querySelector('[data-mv="st-coords"]');
    var elStSel = box.querySelector('[data-mv="st-sel"]');

    elPath.textContent = ctx.path || ctx.name || "menu.txt";

    function closePopups() {
      if (elAddDd) elAddDd.classList.add("hidden");
      if (elCtxMenu) elCtxMenu.classList.add("hidden");
    }

    function syncUndoSaveUi() {
      if (elBtnUndo) elBtnUndo.disabled = undoStack.length === 0;
      if (elBtnRedo) elBtnRedo.disabled = redoStack.length === 0;
      if (elBtnSave) elBtnSave.classList.toggle("is-dirty", dirty);
      var hasObjSel = isDesign() && selection.length > 0 && !(selection.length === 1 && selection[0].type === "header");
      if (elBtnDup) elBtnDup.disabled = !hasObjSel;
      if (elBtnDel) elBtnDel.disabled = !hasObjSel;
    }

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

    function cleanDisplayText(raw) {
      return String(raw || "").replace(/%\d/g, "").trim();
    }

    function itemDisplayLabel(type, item, idx) {
      if (!item) return type + " #" + idx;
      if (type === "button") return cleanDisplayText(item.text) || item.id || ("button #" + idx);
      if (type === "castle") return item.id || ("castle #" + idx);
      if (type === "list") return item.id || cleanDisplayText(item.caption) || ("list #" + idx);
      if (type === "slider") return item.id || cleanDisplayText(item.caption) || ("slider #" + idx);
      if (type === "static") {
        var first = cleanDisplayText(String(item.text || "").split("\n")[0]);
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
      return E() ? E().getItemByRef(doc, ref) : null;
    }

    function pruneSelectionToDoc() {
      var doc = session.getDoc();
      if (!doc) { selected = null; selection = []; return; }
      var next = [];
      for (var i = 0; i < selection.length; i++) {
        var r = selection[i];
        if (r && (r.type === "header" || getItemByRef(r))) next.push(r);
      }
      selection = next;
      if (selected && selected.type !== "header" && !getItemByRef(selected)) {
        selected = selection.length ? selection[0] : null;
      }
    }

    /* ---------- Script Mutation Pipeline (Undo / Redo / Host Sync) ---------- */
    function pushTextToHost(nextText) {
      currentText = nextText;
      if (typeof ctx.setText === "function") {
        suppressHostTextUpdate = true;
        try { ctx.setText(nextText); } finally { suppressHostTextUpdate = false; }
      }
    }

    function commitScriptText(nextText, opts) {
      opts = opts || {};
      if (nextText == null || nextText === currentText) return false;
      if (!opts.skipUndo) {
        undoStack.push({
          text: currentText,
          selected: selected ? { type: selected.type, index: selected.index } : null,
          selection: selection.map(function (r) { return { type: r.type, index: r.index }; })
        });
        if (undoStack.length > MAX_UNDO) undoStack.shift();
        redoStack.length = 0;
      }
      dirty = (nextText !== savedText);
      pushTextToHost(nextText);
      session.load(nextText, ctx.path || "", {});
      if (opts.selected !== undefined) {
        selected = opts.selected;
        selection = opts.selection != null ? opts.selection : (selected ? [selected] : []);
      }
      pruneSelectionToDoc();
      syncHeader();
      renderOutliner(false);
      renderInspector();
      syncStatusSel();
      syncUndoSaveUi();
      if (mapCtrl) mapCtrl.markDirty();
      return true;
    }

    function doUndo() {
      if (!undoStack.length) return;
      var snap = undoStack.pop();
      redoStack.push({
        text: currentText,
        selected: selected ? { type: selected.type, index: selected.index } : null,
        selection: selection.map(function (r) { return { type: r.type, index: r.index }; })
      });
      commitScriptText(snap.text, { skipUndo: true, selected: snap.selected, selection: snap.selection });
    }

    function doRedo() {
      if (!redoStack.length) return;
      var snap = redoStack.pop();
      undoStack.push({
        text: currentText,
        selected: selected ? { type: selected.type, index: selected.index } : null,
        selection: selection.map(function (r) { return { type: r.type, index: r.index }; })
      });
      commitScriptText(snap.text, { skipUndo: true, selected: snap.selected, selection: snap.selection });
    }

    function addNewElement(kind, gx, gy) {
      if (!E()) return;
      var doc = session.getDoc();
      var res = E().addElement(currentText, kind, { x: gx, y: gy, doc: doc });
      if (!res.changed) return;
      var tmpDoc = P().parseMenuScript(res.text);
      var newIdx = -1;
      if (res.selectType === "button") {
        for (var i = tmpDoc.buttons.length - 1; i >= 0; i--) {
          if (tmpDoc.buttons[i].id === res.createdId) { newIdx = i; break; }
        }
        if (newIdx === -1) newIdx = tmpDoc.buttons.length - 1;
      } else if (res.selectType === "image") newIdx = tmpDoc.images.length - 1;
      else if (res.selectType === "anim") newIdx = tmpDoc.animatedImages.length - 1;
      else if (res.selectType === "static") newIdx = tmpDoc.statics.length - 1;
      else if (res.selectType === "list") newIdx = tmpDoc.lists.length - 1;
      else if (res.selectType === "slider") newIdx = tmpDoc.sliders.length - 1;
      else if (res.selectType === "model") newIdx = tmpDoc.models.length - 1;
      else if (res.selectType === "castle") newIdx = tmpDoc.castleButtons.length - 1;

      var newRef = newIdx >= 0 ? { type: res.selectType, index: newIdx } : null;
      commitScriptText(res.text, { selected: newRef, selection: newRef ? [newRef] : [] });
      if (newRef) revealInOutliner(newRef);
    }

    function deleteSelected() {
      if (!E() || !isDesign() || !selection.length) return;
      var doc = session.getDoc();
      var res = E().deleteElements(currentText, doc, selection);
      if (res.changed) {
        commitScriptText(res.text, { selected: null, selection: [] });
      }
    }

    function duplicateSelected() {
      if (!E() || !isDesign() || !selection.length) return;
      var doc = session.getDoc();
      var step = view.snapToGrid ? view.gridStep : 16;
      var res = E().duplicateElements(currentText, doc, selection, step, -step);
      if (res.changed) {
        var nextSel = [];
        if (res.createdStarts && res.createdStarts.length) {
          var tmpDoc = P().parseMenuScript(res.text);
          var listByType = {
            image: tmpDoc.images,
            anim: tmpDoc.animatedImages,
            static: tmpDoc.statics,
            button: tmpDoc.buttons,
            list: tmpDoc.lists,
            slider: tmpDoc.sliders,
            model: tmpDoc.models,
            castle: tmpDoc.castleButtons,
            table: tmpDoc.tables
          };
          for (var ci = 0; ci < res.createdStarts.length; ci++) {
            var cs = res.createdStarts[ci];
            var arr = listByType[cs.type] || [];
            for (var ai = 0; ai < arr.length; ai++) {
              if (arr[ai] && arr[ai].src && arr[ai].src.start === cs.start) {
                nextSel.push({ type: cs.type, index: ai });
                break;
              }
            }
          }
        }
        var prim = nextSel.length ? nextSel[nextSel.length - 1] : (selected ? { type: selected.type, index: selected.index + 1 } : null);
        if (!nextSel.length && prim) nextSel.push(prim);
        commitScriptText(res.text, { selected: prim, selection: nextSel });
      }
    }

    function reorderSelected(delta) {
      if (!E() || !isDesign() || !selected || selected.type === "header") return;
      var doc = session.getDoc();
      var res = E().reorderElement(currentText, doc, selected.type, selected.index, delta);
      if (res.changed) {
        var nr = { type: selected.type, index: res.nextIndex };
        commitScriptText(res.text, { selected: nr, selection: [nr] });
      }
    }

    function nudgeSelected(dx, dy) {
      if (!E() || !isDesign() || !selection.length) return;
      var doc = session.getDoc();
      if (!doc) return;
      var edits = [];
      var movedImg = Object.create(null);
      for (var i = 0; i < selection.length; i++) {
        var ref = selection[i];
        if (!ref || ref.type === "header") continue;
        var it = getItemByRef(ref);
        if (!it || !it.src) continue;
        if (ref.type === "model") {
          var depth = Math.max(R().MENU_NEAR_Z || 0.1, -it.posZ);
          var focal = R().MENU_FOCAL || (240 * Math.sqrt(3));
          it.posX += (dx * depth) / focal;
          it.posY += (dy * depth) / focal;
          edits.push({ span: it.src, props: [["$pos", E().joinFloats([it.posX, it.posY, it.posZ], 3, 3)]] });
        } else if (ref.type === "castle") {
          it.pos[0] += dx;
          it.pos[1] += dy;
          edits.push({ span: it.src, props: [["$pos", E().joinFloats([Math.round(it.pos[0]), Math.round(it.pos[1])], 2, 2)]] });
        } else if (ref.type === "image") {
          it.x += dx;
          it.y += dy;
          movedImg[ref.index] = true;
          edits.push({ span: it.src, props: [E().posPropFor(doc, "image", ref.index, it.x, it.y)] });
        } else {
          it.x += dx;
          it.y += dy;
          edits.push({ span: it.src, props: [["$pos", E().joinFloats([Math.round(it.x), Math.round(it.y)], 2, 2)]] });
        }
      }
      var extra = E().keepOffsDependentsEdits(doc, movedImg);
      for (var ei = 0; ei < extra.length; ei++) edits.push(extra[ei]);
      var res = E().applyBlockEdits(currentText, edits);
      if (res.changed) commitScriptText(res.text);
    }

    /* ---------- Outliner (with $offs Chains & Multi-Select) ---------- */
    function renderOutliner(reveal) {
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

        var collapsed = !!collapsedGroups[grp.key] && !q;
        var bodyHtml = "";
        var matchCount = 0;

        if (grp.key === "image" && !q && E()) {
          for (var ii = 0; ii < doc.images.length;) {
            var end = E().offsChainEnd(doc, ii);
            matchCount += (end - ii);
            if (end - ii === 1) {
              var lbl1 = itemDisplayLabel("image", doc.images[ii], ii);
              var isSel1 = isInSelection("image", ii);
              var hid1 = session.isHidden("image", ii);
              bodyHtml +=
                '<div class="azmn-out-item' + (isSel1 ? " is-sel" : "") + (hid1 ? " is-hidden" : "") + '">' +
                  '<button type="button" class="azmn-out-row" data-sel-type="image" data-sel-idx="' + ii + '" title="' + esc(lbl1) + '">' +
                    '<span class="azmn-out-idx">#' + ii + "</span>" +
                    '<span class="azmn-out-lbl">' + esc(lbl1) + "</span>" +
                  "</button>" +
                  '<button type="button" class="azmn-eye" data-eye-type="image" data-eye-idx="' + ii + '">' + iconSvg(hid1 ? "eyeOff" : "eye", 12) + "</button>" +
                "</div>";
              ii = end;
              continue;
            }
            var allSel = true, allHid = true, anySel = false;
            for (var k = ii; k < end; k++) {
              if (!isInSelection("image", k)) allSel = false; else anySel = true;
              if (!session.isHidden("image", k)) allHid = false;
            }
            var chainOpen = !!openChains[ii] || (anySel && !allSel);
            var chLbl = itemDisplayLabel("image", doc.images[ii], ii);
            bodyHtml +=
              '<div class="azmn-out-item is-chain' + (allSel ? " is-sel" : "") + (allHid ? " is-hidden" : "") + '">' +
                '<button type="button" class="azmn-chain-tog" data-chain-tog="' + ii + '">' + (chainOpen ? "▾" : "▸") + "</button>" +
                '<button type="button" class="azmn-out-row" data-sel-chain="' + ii + ":" + end + '" title="' + esc(chLbl + " (+" + (end - ii - 1) + " $offs)") + '">' +
                  '<span class="azmn-out-lbl">' + esc(chLbl) + "</span>" +
                  '<span class="azmn-chain-cnt">+' + (end - ii - 1) + "</span>" +
                "</button>" +
                '<button type="button" class="azmn-eye" data-eye-chain="' + ii + ":" + end + '">' + iconSvg(allHid ? "eyeOff" : "eye", 12) + "</button>" +
              "</div>";
            if (chainOpen) {
              for (var ck = ii; ck < end; ck++) {
                var clbl = itemDisplayLabel("image", doc.images[ck], ck);
                var csel = isInSelection("image", ck);
                var chid = session.isHidden("image", ck);
                bodyHtml +=
                  '<div class="azmn-out-item is-sub' + (csel ? " is-sel" : "") + (chid ? " is-hidden" : "") + '">' +
                    '<button type="button" class="azmn-out-row" data-sel-type="image" data-sel-idx="' + ck + '" title="' + esc(clbl) + '">' +
                      '<span class="azmn-out-idx">' + (ck === ii ? "$pos" : "$offs") + "</span>" +
                      '<span class="azmn-out-lbl">' + esc(clbl) + "</span>" +
                    "</button>" +
                    '<button type="button" class="azmn-eye" data-eye-type="image" data-eye-idx="' + ck + '">' + iconSvg(chid ? "eyeOff" : "eye", 12) + "</button>" +
                  "</div>";
              }
            }
            ii = end;
          }
        } else {
          for (var j = 0; j < grp.list.length; j++) {
            var lbl = itemDisplayLabel(grp.key, grp.list[j], j);
            if (q && lbl.toLowerCase().indexOf(q) === -1 && grp.key.indexOf(q) === -1) continue;
            matchCount++;
            if (collapsed) continue;
            var isSel = isInSelection(grp.key, j);
            var hidden = session.isHidden(grp.key, j);
            bodyHtml +=
              '<div class="azmn-out-item' + (isSel ? " is-sel" : "") + (hidden ? " is-hidden" : "") + '">' +
                '<button type="button" class="azmn-out-row" data-sel-type="' + grp.key + '" data-sel-idx="' + j + '" title="' + esc(lbl) + '">' +
                  '<span class="azmn-out-idx">#' + j + "</span>" +
                  '<span class="azmn-out-lbl">' + esc(lbl) + "</span>" +
                "</button>" +
                '<button type="button" class="azmn-eye" data-eye-type="' + grp.key + '" data-eye-idx="' + j + '" title="' + esc(hidden ? T("Показать", "Show") : T("Скрыть", "Hide")) + '">' +
                  iconSvg(hidden ? "eyeOff" : "eye", 12) +
                "</button>" +
              "</div>";
          }
        }

        if (!matchCount) continue;
        html +=
          '<div class="azmn-out-grp">' +
            '<button type="button" class="azmn-out-grp-h" data-grp-toggle="' + grp.key + '">' +
              '<span class="azmn-out-caret">' + (collapsed ? "▸" : "▾") + "</span>" +
              '<span>' + esc(grp.title) + "</span>" +
              '<span class="azmn-out-cnt">' + matchCount + "</span>" +
            "</button>" +
            (collapsed ? "" : bodyHtml) +
          "</div>";
      }
      elOutliner.innerHTML = html;
      if (reveal && selected) revealInOutliner(selected);
    }

    function revealInOutliner(ref) {
      if (!elOutliner || !ref || ref.type === "header") return;
      var btn = elOutliner.querySelector('[data-sel-type="' + ref.type + '"][data-sel-idx="' + ref.index + '"]');
      if (btn && typeof btn.scrollIntoView === "function") {
        btn.scrollIntoView({ block: "nearest" });
      }
    }

    /* ---------- Editable Inspector Setup ---------- */
    inspectorCtrl = INS() ? INS().createInspector(elInspector, {
      onCommitProps: function (span, props) {
        if (!E() || !isDesign()) return;
        var res = E().applyBlockEdits(currentText, [{ span: span, props: props }]);
        if (res.changed) commitScriptText(res.text);
      },
      onAction: function (act) {
        if (act === "dup") duplicateSelected();
        else if (act === "del") deleteSelected();
        else if (act === "z-up") reorderSelected(-1);
        else if (act === "z-down") reorderSelected(1);
        else if (act === "offs-to-pos" && selected && selected.type === "image") {
          var r1 = E().convertImageOffsToPos(currentText, session.getDoc(), selected.index);
          if (r1.changed) commitScriptText(r1.text);
        } else if (act === "pos-to-offs" && selected && selected.type === "image") {
          var r2 = E().convertImagePosToOffs(currentText, session.getDoc(), selected.index);
          if (r2.changed) commitScriptText(r2.text);
        }
      },
      onJumpLine: function (lineNo) {
        if (typeof ctx.onSwitchToCode === "function") ctx.onSwitchToCode(lineNo);
      }
    }) : null;

    function renderInspector() {
      if (!inspectorCtrl) return;
      inspectorCtrl.render({
        doc: session.getDoc(),
        selected: selected,
        selectionCount: selection.length,
        editable: isDesign(),
        assetStore: assetStore
      });
    }

    function syncStatusSel() {
      if (!elStSel) return;
      if (selection.length > 1) {
        elStSel.textContent = T("Выбрано элементов: ", "Selected: ") + selection.length + " · " + T("Стрелки — сдвиг · Ctrl+D — дубль · Del — удалить", "Arrows nudge · Ctrl+D dup · Del delete");
      } else if (selected && selected.type !== "header") {
        var item = getItemByRef(selected);
        var ln = item && item.src ? (" · L" + item.src.line) : "";
        elStSel.textContent = selected.type + " #" + selected.index + " — " + itemDisplayLabel(selected.type, item, selected.index) + ln;
      } else {
        elStSel.textContent = isDesign()
          ? T("ПКМ — добавить объект · Тяни — двигать · Ctrl+Клик — мультивыбор · Alt+Клик — слой ниже", "Right-click add · Drag move · Ctrl+Click multi-select · Alt+Click cycle")
          : T("Режим превью: наведи на контролы, переключись в Конструктор для правки", "Preview mode: interact with controls, switch to Design to edit");
      }
    }

    function setSelection(primary, list, reveal) {
      selected = primary || null;
      selection = Array.isArray(list) ? list : (selected ? [selected] : []);
      if (reveal && selected && selected.type !== "header" && collapsedGroups[selected.type]) {
        collapsedGroups[selected.type] = false;
      }
      renderOutliner(!!reveal);
      renderInspector();
      syncStatusSel();
      syncUndoSaveUi();
    }

    function syncZoomLabel() {
      if (elZoom) elZoom.textContent = Math.round(view.zoom * 100) + "%";
    }

    function setMode(nextMode) {
      mode = (nextMode === "map" || nextMode === "preview") ? nextMode : "constructor";
      closePopups();
      dragOp = null;
      activeGuides = null;
      activeHud = null;

      var btns = box.querySelectorAll("[data-mv-mode]");
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle("active", btns[i].getAttribute("data-mv-mode") === mode);
      }
      var showCanvas = mode !== "map";
      elToolbar.classList.toggle("hidden", !showCanvas);
      elPrevBody.classList.toggle("hidden", !showCanvas);
      elStatus.classList.toggle("hidden", !showCanvas);
      elMapHost.classList.toggle("hidden", showCanvas);

      var design = isDesign();
      if (elAddWrap) elAddWrap.classList.toggle("hidden", !design);
      if (elBtnDup) elBtnDup.classList.toggle("hidden", !design);
      if (elBtnDel) elBtnDel.classList.toggle("hidden", !design);
      if (elDesignSep) elDesignSep.classList.toggle("hidden", !design);
      if (elSnapBtn) elSnapBtn.classList.toggle("hidden", !design);
      if (elGridStep) elGridStep.classList.toggle("hidden", !design);
      if (elBtnLinks) elBtnLinks.classList.toggle("hidden", design);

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
      } else {
        session.resetInteraction();
        renderInspector();
        syncStatusSel();
        syncUndoSaveUi();
      }
    }

    function loadScriptText(text, resetHistory) {
      currentText = String(text || "");
      if (resetHistory) {
        savedText = currentText;
        dirty = !!ctx.dirty;
        undoStack.length = 0;
        redoStack.length = 0;
      } else {
        dirty = (currentText !== savedText);
      }
      session.load(currentText, ctx.path || "", {});
      pruneSelectionToDoc();
      syncHeader();
      renderOutliner(false);
      renderInspector();
      syncStatusSel();
      syncUndoSaveUi();
    }

    /* ---------- Context Menu on Canvas (Right-Click) ---------- */
    function openContextMenu(cssX, cssY, hit, hits) {
      if (!elCtxMenu || !isDesign()) return;
      var gp = session.screenToGame(cssX, cssY);
      var gx = Math.max(0, Math.min(640, gp.x));
      var gy = Math.max(0, Math.min(480, gp.y));

      var html = "";
      if (Array.isArray(hits) && hits.length > 1) {
        html += '<div class="azmn-dd-head">' + esc(T("Слои под курсором (" + hits.length + ")", "Layers here (" + hits.length + ")")) + "</div>";
        for (var li = 0; li < hits.length; li++) {
          var lh = hits[li];
          var isCurL = !!(selected && selected.type === lh.type && selected.index === lh.index);
          html += '<button type="button" class="azmn-dd-item' + (isCurL ? " is-active" : "") + '" data-ctx-pick="' + esc(lh.type) + ":" + lh.index + '">' +
            (isCurL ? "✓ " : "· ") + esc(lh.type.toUpperCase() + " #" + lh.index + (lh.label ? (" · " + lh.label) : "")) +
          "</button>";
        }
        html += '<div class="azmn-dd-sep"></div>';
      }
      if (hit && hit.type !== "header") {
        html += '<div class="azmn-dd-head">' + esc(hit.type.toUpperCase() + ": " + (hit.label || ("#" + hit.index))) + "</div>";
        html += '<button type="button" class="azmn-dd-item" data-ctx-act="dup">' + esc(T("Дублировать (Ctrl+D)", "Duplicate (Ctrl+D)")) + "</button>";
        html += '<button type="button" class="azmn-dd-item" data-ctx-act="z-up">' + esc(T("Выше в секции", "Move Earlier")) + "</button>";
        html += '<button type="button" class="azmn-dd-item" data-ctx-act="z-down">' + esc(T("Ниже в секции", "Move Later")) + "</button>";
        html += '<button type="button" class="azmn-dd-item" data-ctx-act="hide">' + esc(T("Скрыть слой", "Hide Element")) + "</button>";
        if (hit.item && hit.item.src) {
          html += '<button type="button" class="azmn-dd-item" data-ctx-act="code" data-ctx-line="' + hit.item.src.line + '">' + esc(T("К коду (L" + hit.item.src.line + ")", "Jump to Code (L" + hit.item.src.line + ")")) + "</button>";
        }
        html += '<button type="button" class="azmn-dd-item is-danger" data-ctx-act="del">' + esc(T("Удалить (Del)", "Delete (Del)")) + "</button>";
        html += '<div class="azmn-dd-sep"></div>';
      }
      html += '<div class="azmn-dd-head">' + esc(T("Добавить сюда (" + gx + ", " + gy + ")", "Add Here (" + gx + ", " + gy + ")")) + "</div>";
      html += '<div class="azmn-ctx-grid">';
      for (var g = 0; g < ADD_MENU_ITEMS.length; g++) {
        var grp = ADD_MENU_ITEMS[g];
        for (var i = 0; i < grp.items.length; i++) {
          var it = grp.items[i];
          html += '<button type="button" class="azmn-dd-item" data-ctx-add="' + it.kind + '" data-ctx-x="' + gx + '" data-ctx-y="' + gy + '">' + esc(T(it.ru, it.en)) + "</button>";
        }
      }
      html += "</div>";

      elCtxMenu.innerHTML = html;
      elCtxMenu.classList.remove("hidden");
      var stRect = elStage.getBoundingClientRect();
      elCtxMenu.style.maxHeight = Math.max(120, Math.floor(stRect.height - 12)) + "px";
      var menuW = elCtxMenu.offsetWidth || 260;
      var menuH = elCtxMenu.offsetHeight || 220;
      var left = Math.max(4, Math.min(cssX, stRect.width - menuW - 6));
      var top = Math.max(4, Math.min(cssY, stRect.height - menuH - 6));
      elCtxMenu.style.left = left + "px";
      elCtxMenu.style.top = top + "px";
    }

    /* ---------- Smart Alignment Guides Helper ---------- */
    function computeSmartSnap(primaryStart, dxG, dyG, scale, skipSet) {
      var layout = session.getLayout();
      var guides = [];
      var thr = 5 / Math.max(0.25, scale);
      var hb = primaryStart.box;
      if (!hb || layout.scale <= 0) return { dx: dxG, dy: dyG, guides: guides };

      var x0 = (hb.x - layout.areaX) / layout.scale + dxG;
      var wG = hb.w / layout.scale;
      var yTop = 480 - (hb.y - layout.areaY) / layout.scale + dyG;
      var hG = hb.h / layout.scale;
      var cx = x0 + wG * 0.5;
      var cy = yTop - hG * 0.5;
      var x1 = x0 + wG;
      var yBot = yTop - hG;

      var xTargets = [{ pos: 320, center: true }, { pos: 0, center: false }, { pos: 640, center: false }];
      var yTargets = [{ pos: 240, center: true }, { pos: 0, center: false }, { pos: 480, center: false }];

      var allHb = layout.hitBoxes || [];
      for (var i = 0; i < allHb.length; i++) {
        var o = allHb[i];
        if (skipSet[o.type + ":" + o.index]) continue;
        var ox0 = (o.x - layout.areaX) / layout.scale;
        var ow = o.w / layout.scale;
        var oyTop = 480 - (o.y - layout.areaY) / layout.scale;
        var oh = o.h / layout.scale;
        xTargets.push({ pos: ox0, center: false }, { pos: ox0 + ow * 0.5, center: true }, { pos: ox0 + ow, center: false });
        yTargets.push({ pos: oyTop, center: false }, { pos: oyTop - oh * 0.5, center: true }, { pos: oyTop - oh, center: false });
      }

      var bestDx = null, bestAbsX = thr, bestGuideX = null;
      var xPts = [cx, x0, x1];
      for (var xi = 0; xi < xTargets.length; xi++) {
        var xt = xTargets[xi];
        for (var xp = 0; xp < xPts.length; xp++) {
          var diff = xt.pos - xPts[xp];
          var ad = Math.abs(diff);
          if (ad < bestAbsX) {
            bestAbsX = ad;
            bestDx = diff;
            bestGuideX = { axis: "x", pos: xt.pos, center: xt.center };
          }
        }
      }

      var bestDy = null, bestAbsY = thr, bestGuideY = null;
      var yPts = [cy, yTop, yBot];
      for (var yi = 0; yi < yTargets.length; yi++) {
        var yt = yTargets[yi];
        for (var yp = 0; yp < yPts.length; yp++) {
          var diffY = yt.pos - yPts[yp];
          var adY = Math.abs(diffY);
          if (adY < bestAbsY) {
            bestAbsY = adY;
            bestDy = diffY;
            bestGuideY = { axis: "y", pos: yt.pos, center: yt.center };
          }
        }
      }

      if (bestGuideX) { dxG += bestDx; guides.push(bestGuideX); }
      if (bestGuideY) { dyG += bestDy; guides.push(bestGuideY); }
      return { dx: dxG, dy: dyG, guides: guides };
    }

    /* ---------- Pointer & Keyboard Interaction on Canvas ---------- */
    elCanvas.addEventListener("contextmenu", function (ev) { ev.preventDefault(); });

    elCanvas.addEventListener("pointerdown", function (ev) {
      closePopups();
      var r = elCanvas.getBoundingClientRect();
      var lx = ev.clientX - r.left, ly = ev.clientY - r.top;

      if (ev.button === 1 || (ev.button === 0 && spaceDown)) {
        ev.preventDefault();
        panDrag = { sx: lx, sy: ly, px: view.panX, py: view.panY };
        elCanvas.setPointerCapture(ev.pointerId);
        return;
      }

      if (ev.button === 2) {
        ev.preventDefault();
        var rot3d = null;
        if (isDesign() && selection.length > 0) {
          // Check if RMB starts inside a selected 3D-rotatable object ($models or $menu_items with $cursor3d)
          var insideSel3d = false;
          var rTargets = [];
          for (var r3i = 0; r3i < selection.length; r3i++) {
            var r3Ref = selection[r3i];
            if (!r3Ref || r3Ref.type === "header") continue;
            var r3It = getItemByRef(r3Ref);
            var r3Hb = session.getHitBox(r3Ref.type, r3Ref.index);
            if (!r3It || !r3Hb) continue;
            var isModel3d = (typeof r3It.posX === "number" && typeof r3It.posZ === "number");
            var isCursor3d = !!(r3It.cursor3d && r3It.cursor3d.enabled);
            if (!isModel3d && !isCursor3d) continue;
            if (lx >= r3Hb.x && lx <= r3Hb.x + r3Hb.w && ly >= r3Hb.y && ly <= r3Hb.y + r3Hb.h) {
              insideSel3d = true;
            }
            if (isModel3d) {
              rTargets.push({
                kind: r3It.hasAxis ? "model-axis" : "model-rotate",
                ref: { type: r3Ref.type, index: r3Ref.index },
                rx: r3It.rotateX || 0, ry: r3It.rotateY || 0, rz: r3It.rotateZ || 0,
                ax: r3It.axisX || 0, ay: r3It.axisY || 0, az: r3It.axisZ || 0
              });
            } else if (isCursor3d) {
              rTargets.push({
                kind: "cursor3d",
                ref: { type: r3Ref.type, index: r3Ref.index },
                ox: r3It.cursor3d.orientX || 0,
                oy: r3It.cursor3d.orientY || 0,
                oz: r3It.cursor3d.orientZ || 0
              });
            }
          }
          if (insideSel3d && rTargets.length > 0) {
            rot3d = { targets: rTargets };
          }
        }
        rightClickStart = { sx: lx, sy: ly, px: view.panX, py: view.panY, dragged: false, rot3d: rot3d };
        elCanvas.setPointerCapture(ev.pointerId);
        return;
      }

      if (ev.button !== 0) return;
      mouseState.x = lx;
      mouseState.y = ly;
      mouseState.hover = true;
      mouseState.mouseDown = true;
      mouseState.clicked = true;

      if (!isDesign()) {
        var pHit = session.hitTest(lx, ly);
        if (pHit) {
          if ((view.followLinks || ev.ctrlKey) && (pHit.type === "button" || pHit.type === "castle")) {
            if (followControlLink(pHit.item)) return;
          }
          setSelection({ type: pHit.type, index: pHit.index }, [{ type: pHit.type, index: pHit.index }], true);
        } else {
          setSelection(null, [], false);
        }
        return;
      }

      // 1. Check active 8-point resize handle first (single OR homogeneous multi-selection)
      var handle = session.hitTestHandle(lx, ly);
      var rLayout = session.getLayout();
      var rInfo = rLayout ? rLayout.resizeInfo : null;
      if (handle && rInfo && rInfo.canResize && rInfo.items.length > 0) {
        var rItems = [];
        for (var ri = 0; ri < rInfo.items.length; ri++) {
          var entry = rInfo.items[ri];
          var rRef = entry.ref;
          var rItem = entry.item;
          var rHb = entry.box;
          var rKind = entry.resizeKind;
          var hAl = rItem.hAlign || "left";
          var vAl = rItem.vAlign || "top";
          if (rKind.kind === "box2d" && (rItem.texturePath !== undefined || rItem.texturePaths !== undefined || rRef.type === "list")) {
            hAl = "left"; vAl = "top";
          } else if (rRef.type === "slider" && hAl === "center" && vAl === "center") {
            hAl = "left"; vAl = "bottom";
          }
          var anchorSX = hAl === "center" ? (rHb.x + rHb.w * 0.5) : (hAl === "right" ? (rHb.x + rHb.w) : rHb.x);
          var anchorSY = vAl === "center" ? (rHb.y + rHb.h * 0.5) : (vAl === "bottom" ? (rHb.y + rHb.h) : rHb.y);
          rItems.push({
            ref: { type: rRef.type, index: rRef.index },
            resizeKind: rKind,
            startBox: { x: rHb.x, y: rHb.y, w: rHb.w, h: rHb.h },
            hAlign: hAl,
            vAlign: vAl,
            startAnchorSX: anchorSX,
            startAnchorSY: anchorSY,
            startX: rKind.kind === "posRectSize" ? rItem.pos[0] : (rKind.kind === "depth3d" ? rItem.posX : rItem.x),
            startY: rKind.kind === "posRectSize" ? rItem.pos[1] : (rKind.kind === "depth3d" ? rItem.posY : rItem.y),
            startZ: rKind.kind === "depth3d" ? rItem.posZ : 0,
            startW: rKind.kind === "posRectSize" ? rItem.rectSize[0] : (rItem.width || 0),
            startH: rKind.kind === "posRectSize" ? rItem.rectSize[1] : (rItem.height || 0),
            startSX: Math.max(0.05, rItem.fontScaleX || 1),
            startSY: Math.max(0.05, rItem.fontScaleY || 1),
            horzRept: Math.max(1, rItem.horzRept || 1),
            vertRept: Math.max(1, rItem.vertRept || 1)
          });
        }
        if (rItems.length > 0) {
          var ub = rInfo.unionBox;
          dragOp = {
            kind: "resize",
            dir: handle.dir,
            multi: rItems.length > 1,
            resizeKind: rInfo.resizeKind,
            sx: lx, sy: ly,
            moved: false,
            startUnion: { x: ub.x, y: ub.y, w: ub.w, h: ub.h },
            items: rItems
          };
          elCanvas.setPointerCapture(ev.pointerId);
          return;
        }
      }

      // 2. Hit test elements (click-through cycling through overlapping layers + keep dragging selected lower layer)
      var hits = session.hitTestAll(lx, ly);
      var hit = null;
      var cycleNextRef = null;
      if (hits.length) {
        var curSelHitIdx = -1;
        if (selected) {
          for (var hi = 0; hi < hits.length; hi++) {
            if (hits[hi].type === selected.type && hits[hi].index === selected.index) { curSelHitIdx = hi; break; }
          }
        }
        if (ev.altKey && selected) {
          hit = hits[(curSelHitIdx + 1) % hits.length];
        } else if (!ev.ctrlKey && selection.length === 1 && curSelHitIdx >= 0) {
          // Keep dragging the currently selected layer (even if covered by another element);
          // on plain click without drag, cycle to the next overlapping layer underneath.
          hit = hits[curSelHitIdx];
          if (hits.length > 1) {
            var nxt = hits[(curSelHitIdx + 1) % hits.length];
            cycleNextRef = { type: nxt.type, index: nxt.index };
          }
        } else if (!ev.ctrlKey && selection.length > 1) {
          // If clicking inside any already-selected element in multi-selection, drag the whole selection
          var multiHit = null;
          for (var mhi = 0; mhi < hits.length; mhi++) {
            if (isInSelection(hits[mhi].type, hits[mhi].index)) { multiHit = hits[mhi]; break; }
          }
          hit = multiHit || hits[0];
        } else {
          hit = hits[0];
        }
      }

      if (hit) {
        var clickedRef = { type: hit.type, index: hit.index };
        var alreadySel = isInSelection(hit.type, hit.index);
        var collapseOnUp = false;

        if (ev.ctrlKey) {
          if (alreadySel) {
            var nextSel = selection.filter(function (s) { return !(s.type === hit.type && s.index === hit.index); });
            var nextPrim = nextSel.length ? nextSel[nextSel.length - 1] : null;
            setSelection(nextPrim, nextSel, false);
            return;
          } else {
            var added = selection.concat([clickedRef]);
            setSelection(clickedRef, added, true);
          }
        } else if (alreadySel && selection.length > 1) {
          selected = clickedRef;
          collapseOnUp = true;
          renderOutliner(false);
          renderInspector();
        } else if (!alreadySel) {
          setSelection(clickedRef, [clickedRef], true);
        }

        var starts = [];
        var skipSet = Object.create(null);
        for (var si = 0; si < selection.length; si++) {
          var sRef = selection[si];
          if (!sRef || sRef.type === "header") continue;
          var sIt = getItemByRef(sRef);
          if (!sIt) continue;
          skipSet[selKey(sRef)] = true;
          starts.push({
            ref: { type: sRef.type, index: sRef.index },
            x: Array.isArray(sIt.pos) ? sIt.pos[0] : (typeof sIt.posX === "number" ? sIt.posX : sIt.x),
            y: Array.isArray(sIt.pos) ? sIt.pos[1] : (typeof sIt.posY === "number" ? sIt.posY : sIt.y),
            z: typeof sIt.posZ === "number" ? sIt.posZ : 0,
            box: session.getHitBox(sRef.type, sRef.index)
          });
        }
        if (starts.length) {
          var primStart = starts[0];
          for (var pi = 0; pi < starts.length; pi++) {
            if (starts[pi].ref.type === clickedRef.type && starts[pi].ref.index === clickedRef.index) {
              primStart = starts[pi];
              break;
            }
          }
          dragOp = {
            kind: "move",
            sx: lx, sy: ly,
            moved: false,
            collapseOnUp: collapseOnUp,
            cycleNextRef: cycleNextRef,
            clickedRef: clickedRef,
            primary: primStart,
            starts: starts,
            skipSet: skipSet
          };
          elCanvas.setPointerCapture(ev.pointerId);
        }
      } else {
        dragOp = {
          kind: "marquee",
          x0: lx, y0: ly, x1: lx, y1: ly,
          moved: false,
          additive: !!ev.ctrlKey
        };
        elCanvas.setPointerCapture(ev.pointerId);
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

      if (rightClickStart) {
        if (Math.abs(lx - rightClickStart.sx) + Math.abs(ly - rightClickStart.sy) > 3) {
          rightClickStart.dragged = true;
        }
        if (rightClickStart.dragged) {
          if (rightClickStart.rot3d) {
            var rdx = lx - rightClickStart.sx;
            var rdy = ly - rightClickStart.sy;
            var targets = rightClickStart.rot3d.targets;
            var hudLabel = "";
            for (var ti = 0; ti < targets.length; ti++) {
              var tg = targets[ti];
              var tIt = getItemByRef(tg.ref);
              if (!tIt) continue;
              if (tg.kind === "model-axis") {
                var yaw = rdx * 0.005;
                var pit = rdy * 0.005;
                var cy = Math.cos(yaw), sy = Math.sin(yaw);
                var cp = Math.cos(pit), sp = Math.sin(pit);
                var baseAx = tg.ax, baseAy = tg.ay, baseAz = tg.az;
                if (Math.abs(baseAx) < 1e-5 && Math.abs(baseAy) < 1e-5 && Math.abs(baseAz) < 1e-5) {
                  baseAy = 1;
                }
                // Rotate start axis vector around Y then X
                var x1 = baseAx * cy + baseAz * sy;
                var z1 = -baseAx * sy + baseAz * cy;
                var y2 = baseAy * cp - z1 * sp;
                var z2 = baseAy * sp + z1 * cp;
                var len = Math.sqrt(x1 * x1 + y2 * y2 + z2 * z2);
                if (len > 1e-5) { x1 /= len; y2 /= len; z2 /= len; }
                tIt.axisX = x1; tIt.axisY = y2; tIt.axisZ = z2;
                if (ti === 0) hudLabel = "Axis: " + fmt(x1, 2) + " " + fmt(y2, 2) + " " + fmt(z2, 2);
              } else if (tg.kind === "model-rotate") {
                if (ev.shiftKey) {
                  tIt.rotateX = tg.rx;
                  tIt.rotateY = tg.ry;
                  tIt.rotateZ = tg.rz + rdx * 0.004;
                } else {
                  tIt.rotateX = tg.rx + rdy * 0.004;
                  tIt.rotateY = tg.ry + rdx * 0.004;
                  tIt.rotateZ = tg.rz;
                }
                tIt.hasRotate = true;
                if (ti === 0) hudLabel = "Rotate: " + fmt(tIt.rotateX, 2) + " " + fmt(tIt.rotateY, 2) + " " + fmt(tIt.rotateZ, 2) + " rad/s";
              } else if (tg.kind === "cursor3d" && tIt.cursor3d) {
                if (ev.shiftKey) {
                  tIt.cursor3d.orientX = tg.ox;
                  tIt.cursor3d.orientY = tg.oy;
                  tIt.cursor3d.orientZ = tg.oz + rdx * 0.005;
                } else {
                  tIt.cursor3d.orientX = tg.ox + rdy * 0.005;
                  tIt.cursor3d.orientY = tg.oy + rdx * 0.005;
                  tIt.cursor3d.orientZ = tg.oz;
                }
                if (ti === 0) hudLabel = "3D Cursor: " + fmt(tIt.cursor3d.orientX, 2) + " " + fmt(tIt.cursor3d.orientY, 2) + " " + fmt(tIt.cursor3d.orientZ, 2);
              }
            }
            if (hudLabel) {
              activeHud = { text: targets.length > 1 ? (hudLabel + " (" + targets.length + ")") : hudLabel, x: lx, y: ly };
            }
            elCanvas.style.cursor = "grabbing";
          } else {
            view.panX = rightClickStart.px + (lx - rightClickStart.sx);
            view.panY = rightClickStart.py + (ly - rightClickStart.sy);
          }
        }
        return;
      }

      mouseState.x = lx;
      mouseState.y = ly;
      mouseState.hover = true;

      var gp = session.screenToGame(lx, ly);
      if (elStCoords) {
        elStCoords.textContent = gp.inside ? ("X: " + gp.x + " · Y: " + gp.y) : "X: — · Y: —";
      }

      var layout = session.getLayout();
      var scale = layout.scale || 1;

      if (dragOp && isDesign()) {
        if (dragOp.kind === "marquee") {
          dragOp.x1 = lx;
          dragOp.y1 = ly;
          if (Math.abs(lx - dragOp.x0) + Math.abs(ly - dragOp.y0) > 4) dragOp.moved = true;
          return;
        }

        if (dragOp.kind === "move") {
          if (Math.abs(lx - dragOp.sx) + Math.abs(ly - dragOp.sy) > 2) dragOp.moved = true;
          if (!dragOp.moved) return;

          var dxG = (lx - dragOp.sx) / scale;
          var dyG = -(ly - dragOp.sy) / scale;
          activeGuides = null;

          if (dragOp.primary.ref.type !== "model") {
            if (view.snapToGrid && view.gridStep > 0) {
              var stp = view.gridStep;
              var gxSnap = Math.round((dragOp.primary.x + dxG) / stp) * stp;
              var gySnap = Math.round((dragOp.primary.y + dyG) / stp) * stp;
              dxG = gxSnap - dragOp.primary.x;
              dyG = gySnap - dragOp.primary.y;
            } else if (!ev.altKey) {
              var sm = computeSmartSnap(dragOp.primary, dxG, dyG, scale, dragOp.skipSet);
              dxG = sm.dx;
              dyG = sm.dy;
              activeGuides = sm.guides;
            }
          }

          var focal = R().MENU_FOCAL || (240 * Math.sqrt(3));
          for (var mi = 0; mi < dragOp.starts.length; mi++) {
            var st = dragOp.starts[mi];
            var it = getItemByRef(st.ref);
            if (!it) continue;
            if (st.ref.type === "model") {
              var depth = Math.max(R().MENU_NEAR_Z || 0.1, -st.z);
              it.posX = st.x + (dxG * depth) / focal;
              it.posY = st.y + (dyG * depth) / focal;
            } else if (st.ref.type === "castle") {
              it.pos[0] = st.x + dxG;
              it.pos[1] = st.y + dyG;
            } else {
              it.x = st.x + dxG;
              it.y = st.y + dyG;
            }
          }

          var pIt = getItemByRef(dragOp.primary.ref);
          var hudTxt = dragOp.starts.length > 1
            ? ("Δ " + Math.round(dxG) + ", " + Math.round(dyG) + " (" + dragOp.starts.length + ")")
            : (dragOp.primary.ref.type === "model" && pIt
                ? ("3D: " + fmt(pIt.posX, 2) + ", " + fmt(pIt.posY, 2) + ", " + fmt(pIt.posZ, 2))
                : ("X: " + Math.round(dragOp.primary.x + dxG) + " · Y: " + Math.round(dragOp.primary.y + dyG)));
          activeHud = { text: hudTxt, x: lx, y: ly };
          return;
        }

        if (dragOp.kind === "resize") {
          if (Math.abs(lx - dragOp.sx) + Math.abs(ly - dragOp.sy) > 1.5) dragOp.moved = true;
          if (!dragOp.moved) return;

          var dir = dragOp.dir;
          var hasL = dir === "L" || dir === "TL" || dir === "BL";
          var hasR = dir === "R" || dir === "TR" || dir === "BR";
          var hasT = dir === "T" || dir === "TL" || dir === "TR";
          var hasB = dir === "B" || dir === "BL" || dir === "BR";
          var hasX = hasL || hasR;
          var hasY = hasT || hasB;

          if (!dragOp.multi) {
            var s0 = dragOp.items[0];
            var itR = getItemByRef(s0.ref);
            if (!itR) return;
            var rk0 = s0.resizeKind.kind;

            if (rk0 === "fontScale") {
              var mdx = lx - dragOp.sx, mdy = ly - dragOp.sy;
              var sb = s0.startBox;
              var wantW = sb.w + (hasR ? mdx : 0) - (hasL ? mdx : 0);
              var wantH = sb.h + (hasB ? mdy : 0) - (hasT ? mdy : 0);
              var sx0 = s0.startSX, sy0 = s0.startSY;
              var sxN = sx0, syN = sy0;
              var aM = session.measureStaticBox(s0.ref.index, s0.startX, s0.startY, sx0, sy0);
              if (aM) {
                if (hasX) {
                  var bxM = session.measureStaticBox(s0.ref.index, s0.startX, s0.startY, sx0 * 2, sy0);
                  if (bxM) {
                    var slopeX = ((bxM.maxX - bxM.minX) - (aM.maxX - aM.minX)) / sx0;
                    if (slopeX > 1e-4) sxN = Math.max(0.08, sx0 + (wantW - (aM.maxX - aM.minX)) / slopeX);
                  }
                }
                if (hasY) {
                  var byM = session.measureStaticBox(s0.ref.index, s0.startX, s0.startY, sx0, sy0 * 2);
                  if (byM) {
                    var slopeY = ((byM.maxY - byM.minY) - (aM.maxY - aM.minY)) / sy0;
                    if (slopeY > 1e-4) syN = Math.max(0.08, sy0 + (wantH - (aM.maxY - aM.minY)) / slopeY);
                  }
                }
                var nM = session.measureStaticBox(s0.ref.index, s0.startX, s0.startY, sxN, syN);
                if (nM) {
                  itR.fontScaleX = sxN;
                  itR.fontScaleY = syN;
                  var shX = hasL ? ((sb.x + sb.w) - nM.maxX) : (sb.x - nM.minX);
                  var shY = hasT ? ((sb.y + sb.h) - nM.maxY) : (sb.y - nM.minY);
                  itR.x = s0.startX + shX / scale;
                  itR.y = s0.startY - shY / scale;
                }
              }
              activeHud = { text: "Scale: " + fmt(itR.fontScaleX, 2) + " × " + fmt(itR.fontScaleY, 2), x: lx, y: ly };
              return;
            }

            if (rk0 === "depth3d") {
              var cP = session.projectModelPoint(s0.startX, s0.startY, s0.startZ);
              var sbM = s0.startBox;
              var mDx = lx - dragOp.sx, mDy = ly - dragOp.sy;
              var kSum = 0, kCnt = 0;
              var addAx = function (edge, center, dlt) {
                var dd = edge - center;
                if (Math.abs(dd) < 1) return;
                kSum += Math.max(0.08, (dd + dlt) / dd);
                kCnt++;
              };
              if (hasR) addAx(sbM.x + sbM.w, cP.x, mDx);
              if (hasL) addAx(sbM.x, cP.x, mDx);
              if (hasB) addAx(sbM.y + sbM.h, cP.y, mDy);
              if (hasT) addAx(sbM.y, cP.y, mDy);
              if (kCnt > 0) {
                var nearZ = R().MENU_NEAR_Z || 0.1;
                var startAbsZ = Math.max(nearZ, Math.abs(s0.startZ));
                var newAbsZ = Math.max(nearZ, startAbsZ / (kSum / kCnt));
                var ratio = newAbsZ / startAbsZ;
                itR.posX = s0.startX * ratio;
                itR.posY = s0.startY * ratio;
                itR.posZ = s0.startZ < 0 ? -newAbsZ : newAbsZ;
              }
              activeHud = { text: "Z: " + fmt(itR.posZ, 2), x: lx, y: ly };
              return;
            }

            var rdxG = (lx - dragOp.sx) / scale;
            var rdyG = (ly - dragOp.sy) / scale;
            if (view.snapToGrid && view.gridStep > 0) {
              rdxG = Math.round(rdxG / view.gridStep) * view.gridStep;
              rdyG = Math.round(rdyG / view.gridStep) * view.gridStep;
            }
            var hr = s0.horzRept || 1;
            var vr = s0.vertRept || 1;
            var nx = s0.startX, ny = s0.startY;
            var nw = s0.startW, nh = s0.startH;
            if (hasR) {
              nw += rdxG / hr;
              if (s0.hAlign === "center") nx += rdxG * 0.5;
              else if (s0.hAlign === "right") nx += rdxG;
            }
            if (hasL) {
              nw -= rdxG / hr;
              if (s0.hAlign === "left") nx += rdxG;
              else if (s0.hAlign === "center") nx += rdxG * 0.5;
            }
            if (hasB) {
              nh += rdyG / vr;
              if (s0.vAlign === "center") ny -= rdyG * 0.5;
              else if (s0.vAlign === "bottom") ny -= rdyG;
            }
            if (hasT) {
              nh -= rdyG / vr;
              if (s0.vAlign === "top") ny -= rdyG;
              else if (s0.vAlign === "center") ny -= rdyG * 0.5;
            }
            if (nw < 4) nw = 4;
            if (nh < 4) nh = 4;

            if (rk0 === "posRectSize") {
              itR.pos[0] = nx; itR.pos[1] = ny;
              itR.rectSize[0] = nw; itR.rectSize[1] = nh;
            } else {
              itR.x = nx; itR.y = ny;
              itR.width = nw; itR.height = nh;
            }
            activeHud = { text: Math.round(nw) + " × " + Math.round(nh), x: lx, y: ly };
            return;
          }

          // Multi-selection proportional resize across all homogeneous selected items
          var su = dragOp.startUnion;
          var dpx = lx - dragOp.sx;
          var dpy = ly - dragOp.sy;
          if (view.snapToGrid && view.gridStep > 0) {
            var gsPx = view.gridStep * scale;
            dpx = Math.round(dpx / gsPx) * gsPx;
            dpy = Math.round(dpy / gsPx) * gsPx;
          }
          var minU = 8;
          var uL = su.x, uR = su.x + su.w, uT = su.y, uB = su.y + su.h;
          if (hasL) uL = Math.min(uR - minU, su.x + dpx);
          if (hasR) uR = Math.max(uL + minU, su.x + su.w + dpx);
          if (hasT) uT = Math.min(uB - minU, su.y + dpy);
          if (hasB) uB = Math.max(uT + minU, su.y + su.h + dpy);
          var newUW = Math.max(minU, uR - uL);
          var newUH = Math.max(minU, uB - uT);
          var scX = hasX ? (newUW / Math.max(1, su.w)) : 1;
          var scY = hasY ? (newUH / Math.max(1, su.h)) : 1;
          var rkM = dragOp.resizeKind.kind;
          var focalM = R().MENU_FOCAL || (240 * Math.sqrt(3));
          var nearZM = R().MENU_NEAR_Z || 0.1;

          for (var mi2 = 0; mi2 < dragOp.items.length; mi2++) {
            var sm = dragOp.items[mi2];
            var itM = getItemByRef(sm.ref);
            if (!itM) continue;
            var tX = uL + (sm.startBox.x - su.x) * scX;
            var tY = uT + (sm.startBox.y - su.y) * scY;
            var tW = Math.max(4 * scale, sm.startBox.w * scX);
            var tH = Math.max(4 * scale, sm.startBox.h * scY);

            if (rkM === "fontScale") {
              var fsx = Math.max(0.08, sm.startSX * scX);
              var fsy = Math.max(0.08, sm.startSY * scY);
              itM.fontScaleX = fsx;
              itM.fontScaleY = fsy;
              var mBox = session.measureStaticBox(sm.ref.index, sm.startX, sm.startY, fsx, fsy);
              if (mBox) {
                itM.x = sm.startX + (tX - mBox.minX) / scale;
                itM.y = sm.startY - (tY - mBox.minY) / scale;
              }
            } else if (rkM === "depth3d") {
              var k3 = (hasX && hasY) ? (scX + scY) * 0.5 : (hasX ? scX : scY);
              var sAbsZ = Math.max(nearZM, Math.abs(sm.startZ));
              var nAbsZ = Math.max(nearZM, sAbsZ / Math.max(0.08, k3));
              var tCx = tX + tW * 0.5;
              var tCy = tY + tH * 0.5;
              itM.posZ = sm.startZ < 0 ? -nAbsZ : nAbsZ;
              itM.posX = ((tCx - (layout.areaX + 320 * scale)) * nAbsZ) / (focalM * scale);
              itM.posY = -((tCy - (layout.areaY + 240 * scale)) * nAbsZ) / (focalM * scale);
            } else {
              var nwM = Math.max(4, sm.startW * scX);
              var nhM = Math.max(4, sm.startH * scY);
              var nAncX = sm.hAlign === "center" ? (tX + tW * 0.5) : (sm.hAlign === "right" ? (tX + tW) : tX);
              var nAncY = sm.vAlign === "center" ? (tY + tH * 0.5) : (sm.vAlign === "bottom" ? (tY + tH) : tY);
              var nxM = sm.startX + (nAncX - sm.startAnchorSX) / scale;
              var nyM = sm.startY - (nAncY - sm.startAnchorSY) / scale;
              if (rkM === "posRectSize") {
                itM.pos[0] = nxM; itM.pos[1] = nyM;
                itM.rectSize[0] = nwM; itM.rectSize[1] = nhM;
              } else {
                itM.x = nxM; itM.y = nyM;
                itM.width = nwM; itM.height = nhM;
              }
            }
          }
          activeHud = {
            text: Math.round(newUW / scale) + " × " + Math.round(newUH / scale) + " (" + dragOp.items.length + ")",
            x: lx, y: ly
          };
          return;
        }
      }

      if (spaceDown) {
        elCanvas.style.cursor = "grab";
      } else if (isDesign()) {
        var hOver = session.hitTestHandle(lx, ly);
        if (hOver) {
          elCanvas.style.cursor = hOver.cursor;
        } else {
          var ov = session.hitTest(lx, ly);
          elCanvas.style.cursor = ov ? "move" : "default";
        }
      } else {
        var hov = session.hitTest(lx, ly);
        var isInter = hov && (hov.type === "button" || hov.type === "list" || hov.type === "slider" || hov.type === "castle");
        elCanvas.style.cursor = isInter ? "pointer" : "default";
      }
    });

    elCanvas.addEventListener("pointerup", function (ev) {
      var r = elCanvas.getBoundingClientRect();
      var lx = ev.clientX - r.left, ly = ev.clientY - r.top;

      if (panDrag) { panDrag = null; return; }

      if (rightClickStart) {
        var rcs = rightClickStart;
        rightClickStart = null;
        activeHud = null;
        if (rcs.dragged && rcs.rot3d && isDesign() && E()) {
          var rEd = [];
          for (var rti = 0; rti < rcs.rot3d.targets.length; rti++) {
            var tg = rcs.rot3d.targets[rti];
            var tIt = getItemByRef(tg.ref);
            if (!tIt || !tIt.src) continue;
            if (tg.kind === "model-axis") {
              rEd.push({ span: tIt.src, props: [["$axis", E().joinFloats([tIt.axisX, tIt.axisY, tIt.axisZ], 3, 3)]] });
            } else if (tg.kind === "model-rotate") {
              rEd.push({ span: tIt.src, props: [["$rotate", E().joinFloats([tIt.rotateX, tIt.rotateY, tIt.rotateZ], 3, 3)]] });
            } else if (tg.kind === "cursor3d" && tIt.cursor3d) {
              rEd.push({ span: tIt.src, props: [["$cursor3d/$orient", E().joinFloats([tIt.cursor3d.orientX, tIt.cursor3d.orientY, tIt.cursor3d.orientZ], 3, 3)]] });
            }
          }
          var rotRes = E().applyBlockEdits(currentText, rEd);
          if (rotRes.changed) commitScriptText(rotRes.text);
          return;
        }
        if (!rcs.dragged && isDesign()) {
          var hitsR = session.hitTestAll(lx, ly);
          var hitR = hitsR.length ? hitsR[0] : null;
          if (hitR && !isInSelection(hitR.type, hitR.index)) {
            // If an already-selected element is among overlapping hits, keep it active in the menu
            var selInHits = null;
            for (var rh = 0; rh < hitsR.length; rh++) {
              if (isInSelection(hitsR[rh].type, hitsR[rh].index)) { selInHits = hitsR[rh]; break; }
            }
            if (selInHits) {
              hitR = selInHits;
            } else {
              setSelection({ type: hitR.type, index: hitR.index }, [{ type: hitR.type, index: hitR.index }], true);
            }
          }
          openContextMenu(lx, ly, hitR, hitsR);
        }
        return;
      }

      mouseState.mouseDown = false;
      activeGuides = null;
      activeHud = null;

      if (!dragOp) return;
      var op = dragOp;
      dragOp = null;

      if (!isDesign() || !E()) return;

      if (op.kind === "marquee") {
        if (!op.moved) {
          if (!op.additive) setSelection(null, [], false);
        } else {
          var hits = session.hitTestRect(op.x0, op.y0, op.x1, op.y1);
          var list = op.additive ? selection.slice() : [];
          var seen = Object.create(null);
          for (var i = 0; i < list.length; i++) seen[selKey(list[i])] = true;
          for (var j = 0; j < hits.length; j++) {
            var rf = { type: hits[j].type, index: hits[j].index };
            if (!seen[selKey(rf)]) { seen[selKey(rf)] = true; list.push(rf); }
          }
          setSelection(list.length ? list[list.length - 1] : null, list, true);
        }
        return;
      }

      var doc = session.getDoc();
      if (!doc) return;

      if (op.kind === "move") {
        if (!op.moved) {
          if (op.collapseOnUp && op.clickedRef) {
            setSelection(op.clickedRef, [op.clickedRef], false);
          } else if (op.cycleNextRef) {
            setSelection(op.cycleNextRef, [op.cycleNextRef], true);
          }
          return;
        }
        var edits = [];
        var movedImgs = Object.create(null);
        for (var k = 0; k < op.starts.length; k++) {
          var sRef = op.starts[k].ref;
          var it = getItemByRef(sRef);
          if (!it || !it.src) continue;
          if (sRef.type === "model") {
            edits.push({ span: it.src, props: [["$pos", E().joinFloats([it.posX, it.posY, it.posZ], 3, 3)]] });
          } else if (sRef.type === "castle") {
            edits.push({ span: it.src, props: [["$pos", E().joinFloats([Math.round(it.pos[0]), Math.round(it.pos[1])], 2, 2)]] });
          } else if (sRef.type === "image") {
            movedImgs[sRef.index] = true;
            edits.push({ span: it.src, props: [E().posPropFor(doc, "image", sRef.index, it.x, it.y)] });
          } else {
            edits.push({ span: it.src, props: [["$pos", E().joinFloats([Math.round(it.x), Math.round(it.y)], 2, 2)]] });
          }
        }
        var extra = E().keepOffsDependentsEdits(doc, movedImgs);
        for (var ex = 0; ex < extra.length; ex++) edits.push(extra[ex]);
        var resM = E().applyBlockEdits(currentText, edits);
        if (resM.changed) commitScriptText(resM.text);
        return;
      }

      if (op.kind === "resize") {
        if (!op.moved || !op.items || !op.items.length) return;
        var rEdits = [];
        var movedImgsR = Object.create(null);
        for (var rci = 0; rci < op.items.length; rci++) {
          var itemOp = op.items[rci];
          var itR = getItemByRef(itemOp.ref);
          if (!itR || !itR.src) continue;
          var rkk = itemOp.resizeKind.kind;
          var szKey = itemOp.resizeKind.sizeKey || "$rect_size";
          if (rkk === "fontScale") {
            rEdits.push({
              span: itR.src,
              props: [
                ["$pos", E().joinFloats([Math.round(itR.x), Math.round(itR.y)], 2, 2)],
                ["$font_scale", E().joinFloats([itR.fontScaleX, itR.fontScaleY], 2, 3)]
              ]
            });
          } else if (rkk === "depth3d") {
            rEdits.push({
              span: itR.src,
              props: [["$pos", E().joinFloats([itR.posX, itR.posY, itR.posZ], 3, 3)]]
            });
          } else if (rkk === "posRectSize") {
            rEdits.push({
              span: itR.src,
              props: [
                ["$pos", E().joinFloats([Math.round(itR.pos[0]), Math.round(itR.pos[1])], 2, 2)],
                [szKey, E().joinFloats([Math.round(itR.rectSize[0]), Math.round(itR.rectSize[1])], 2, 2)]
              ]
            });
          } else {
            var posProp;
            if (itemOp.ref.type === "image") {
              movedImgsR[itemOp.ref.index] = true;
              posProp = E().posPropFor(doc, "image", itemOp.ref.index, itR.x, itR.y);
            } else {
              posProp = ["$pos", E().joinFloats([Math.round(itR.x), Math.round(itR.y)], 2, 2)];
            }
            rEdits.push({
              span: itR.src,
              props: [
                posProp,
                [szKey, E().joinFloats([Math.round(itR.width), Math.round(itR.height)], 2, 2)]
              ]
            });
          }
        }
        var extraR = E().keepOffsDependentsEdits(doc, movedImgsR);
        for (var er = 0; er < extraR.length; er++) rEdits.push(extraR[er]);
        var resR = E().applyBlockEdits(currentText, rEdits);
        if (resR.changed) commitScriptText(resR.text);
      }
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
      var r = elCanvas.getBoundingClientRect();
      var lx = ev.clientX - r.left, ly = ev.clientY - r.top;
      var oldZoom = view.zoom;
      var factor = ev.deltaY < 0 ? 1.15 : (1 / 1.15);
      var nextZoom = Math.max(0.25, Math.min(8, oldZoom * factor));
      var cw = r.width || 1, ch = r.height || 1;
      var fit = Math.min(cw / 640, ch / 480);
      var oldS = fit * oldZoom, newS = fit * nextZoom;
      var oldAx = (cw - 640 * oldS) * 0.5 + view.panX;
      var oldAy = (ch - 480 * oldS) * 0.5 + view.panY;
      var gx = (lx - oldAx) / oldS;
      var gy = (ly - oldAy) / oldS;
      view.zoom = nextZoom;
      view.panX = lx - gx * newS - (cw - 640 * newS) * 0.5;
      view.panY = ly - gy * newS - (ch - 480 * newS) * 0.5;
      syncZoomLabel();
    }, { passive: false });

    function onKeyDown(ev) {
      if (!active || disposed) return;
      if (win.AzCustomEditors && !win.AzCustomEditors.isActiveBox(box)) return;

      var tag = ev.target && ev.target.tagName ? ev.target.tagName.toUpperCase() : "";
      var inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if (ev.code === "Space" && !inField) {
        spaceDown = true;
        return;
      }

      if ((ev.ctrlKey || ev.metaKey) && ev.code === "KeyS") {
        ev.preventDefault();
        doSave();
        return;
      }

      if (inField || !isDesign() || mode !== "constructor") return;

      if ((ev.ctrlKey || ev.metaKey) && ev.code === "KeyZ") {
        ev.preventDefault();
        if (ev.shiftKey) doRedo(); else doUndo();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.code === "KeyY") {
        ev.preventDefault();
        doRedo();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.code === "KeyD") {
        ev.preventDefault();
        duplicateSelected();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.code === "KeyA") {
        ev.preventDefault();
        var allHb = session.getLayout().hitBoxes || [];
        var allRefs = allHb.map(function (h) { return { type: h.type, index: h.index }; });
        setSelection(allRefs.length ? allRefs[allRefs.length - 1] : null, allRefs, false);
        return;
      }
      if (ev.code === "Delete" || ev.code === "Backspace") {
        if (selection.length) {
          ev.preventDefault();
          deleteSelected();
        }
        return;
      }
      if (ev.code === "Escape") {
        closePopups();
        dragOp = null;
        activeGuides = null;
        activeHud = null;
        setSelection(null, [], false);
        return;
      }
      if (selection.length && (ev.code === "ArrowLeft" || ev.code === "ArrowRight" || ev.code === "ArrowUp" || ev.code === "ArrowDown")) {
        ev.preventDefault();
        var step = ev.shiftKey ? Math.max(10, view.gridStep) : (view.snapToGrid ? view.gridStep : 1);
        var ndx = ev.code === "ArrowLeft" ? -step : (ev.code === "ArrowRight" ? step : 0);
        var ndy = ev.code === "ArrowUp" ? step : (ev.code === "ArrowDown" ? -step : 0);
        nudgeSelected(ndx, ndy);
      }
    }

    function onKeyUp(ev) {
      if (ev.code === "Space") spaceDown = false;
    }
    win.addEventListener("keydown", onKeyDown);
    win.addEventListener("keyup", onKeyUp);

    /* ---------- UI Click & Change Delegation ---------- */
    box.addEventListener("click", function (ev) {
      var target = ev.target && ev.target.closest ? ev.target.closest("button") : null;
      if (!target) {
        if (!ev.target.closest || (!ev.target.closest('[data-mv="add-dd"]') && !ev.target.closest('[data-mv="ctx-menu"]'))) {
          closePopups();
        }
        return;
      }

      var addKind = target.getAttribute("data-mv-add");
      if (addKind) {
        closePopups();
        addNewElement(addKind, 320, 240);
        return;
      }

      var ctxPick = target.getAttribute("data-ctx-pick");
      if (ctxPick) {
        closePopups();
        var cpParts = ctxPick.split(":");
        if (cpParts.length === 2) {
          var pRef = { type: cpParts[0], index: parseInt(cpParts[1], 10) };
          setSelection(pRef, [pRef], true);
        }
        return;
      }

      var ctxAdd = target.getAttribute("data-ctx-add");
      if (ctxAdd) {
        closePopups();
        addNewElement(ctxAdd, parseInt(target.getAttribute("data-ctx-x"), 10), parseInt(target.getAttribute("data-ctx-y"), 10));
        return;
      }

      var ctxAct = target.getAttribute("data-ctx-act");
      if (ctxAct) {
        closePopups();
        if (ctxAct === "dup") duplicateSelected();
        else if (ctxAct === "del") deleteSelected();
        else if (ctxAct === "z-up") reorderSelected(-1);
        else if (ctxAct === "z-down") reorderSelected(1);
        else if (ctxAct === "hide" && selected && selected.type !== "header") {
          session.setHidden(selected.type, selected.index, true);
          setSelection(null, [], false);
        } else if (ctxAct === "code" && typeof ctx.onSwitchToCode === "function") {
          ctx.onSwitchToCode(parseInt(target.getAttribute("data-ctx-line"), 10) || 1);
        }
        return;
      }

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
      if (act === "add-menu") {
        if (elCtxMenu) elCtxMenu.classList.add("hidden");
        if (elAddDd) elAddDd.classList.toggle("hidden");
        return;
      }
      closePopups();
      if (act === "undo") { doUndo(); return; }
      if (act === "redo") { doRedo(); return; }
      if (act === "save") { doSave(); return; }
      if (act === "dup") { duplicateSelected(); return; }
      if (act === "del") { deleteSelected(); return; }
      if (act === "run") { runInGame(); return; }
      if (act === "reload") {
        assetStore.invalidateCaches();
        menuIdToPath = null;
        if (inspectorCtrl) inspectorCtrl.invalidateCatalog();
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
      if (act === "zoom-in") { view.zoom = Math.min(8, view.zoom * 1.25); syncZoomLabel(); return; }
      if (act === "zoom-out") { view.zoom = Math.max(0.25, view.zoom / 1.25); syncZoomLabel(); return; }
      if (act === "zoom-100" || act === "fit") { view.zoom = 1; view.panX = 0; view.panY = 0; syncZoomLabel(); return; }
      if (act === "grid") {
        view.showGrid = !view.showGrid;
        if (elGridBtn) elGridBtn.classList.toggle("is-active", view.showGrid);
        return;
      }
      if (act === "snap") {
        view.snapToGrid = !view.snapToGrid;
        if (elSnapBtn) elSnapBtn.classList.toggle("is-active", view.snapToGrid);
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
        renderOutliner(false);
        return;
      }

      var chTog = target.getAttribute("data-chain-tog");
      if (chTog != null) {
        var ci = parseInt(chTog, 10);
        openChains[ci] = !openChains[ci];
        renderOutliner(false);
        return;
      }

      var chSel = target.getAttribute("data-sel-chain");
      if (chSel) {
        var parts = chSel.split(":");
        var s0 = parseInt(parts[0], 10), s1 = parseInt(parts[1], 10);
        var nextList = ev.ctrlKey ? selection.slice() : [];
        var seenC = Object.create(null);
        for (var sc = 0; sc < nextList.length; sc++) seenC[selKey(nextList[sc])] = true;
        for (var k = s0; k < s1; k++) {
          if (session.isHidden("image", k)) continue;
          var rC = { type: "image", index: k };
          if (!seenC[selKey(rC)]) { seenC[selKey(rC)] = true; nextList.push(rC); }
        }
        setSelection({ type: "image", index: s0 }, nextList, false);
        return;
      }

      var chEye = target.getAttribute("data-eye-chain");
      if (chEye) {
        var ep = chEye.split(":");
        var e0 = parseInt(ep[0], 10), e1 = parseInt(ep[1], 10);
        var allH = true;
        for (var ek = e0; ek < e1; ek++) if (!session.isHidden("image", ek)) allH = false;
        for (var ek2 = e0; ek2 < e1; ek2++) session.setHidden("image", ek2, !allH);
        renderOutliner(false);
        return;
      }

      var eyeType = target.getAttribute("data-eye-type");
      if (eyeType) {
        var eIdx = parseInt(target.getAttribute("data-eye-idx"), 10);
        session.setHidden(eyeType, eIdx, !session.isHidden(eyeType, eIdx));
        renderOutliner(false);
        return;
      }

      var selType = target.getAttribute("data-sel-type");
      if (selType) {
        var sIdx = parseInt(target.getAttribute("data-sel-idx"), 10);
        if (selType === "header") {
          setSelection(null, [], false);
        } else {
          var ref = { type: selType, index: sIdx };
          if (ev.ctrlKey && isDesign()) {
            if (isInSelection(selType, sIdx)) {
              var rem = selection.filter(function (x) { return !(x.type === selType && x.index === sIdx); });
              setSelection(rem.length ? rem[rem.length - 1] : null, rem, false);
            } else {
              setSelection(ref, selection.concat([ref]), false);
            }
          } else {
            setSelection(ref, [ref], false);
          }
        }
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

    if (elGridStep) {
      elGridStep.addEventListener("change", function () {
        var v = parseInt(elGridStep.value, 10);
        if (isFinite(v) && v >= 1) view.gridStep = v;
      });
    }

    if (elOutSearch) {
      elOutSearch.addEventListener("input", function () {
        outlinerQuery = elOutSearch.value || "";
        renderOutliner(false);
      });
    }

    /* ---------- Animation Loop (60 FPS when visible, pauses when hidden) ---------- */
    function tick(ts) {
      if (disposed || !active) { rafId = 0; return; }
      var dt = lastTs ? Math.min(0.05, Math.max(0.001, (ts - lastTs) * 0.001)) : (1 / 60);
      lastTs = ts;
      elapsedSec += dt;

      if (mode !== "map") {
        var dim = syncCanvasDpr(elCanvas);
        var c2d = elCanvas.getContext("2d");
        c2d.save();
        c2d.scale(dim.dpr, dim.dpr);
        c2d.fillStyle = "#080c15";
        c2d.fillRect(0, 0, dim.cssW, dim.cssH);

        session.render(c2d, dim.cssW, dim.cssH, elapsedSec, dt, {
          designMode: isDesign(),
          zoom: view.zoom,
          panX: view.panX,
          panY: view.panY,
          gridStep: view.showGrid ? view.gridStep : 0,
          showBounds: view.showBounds,
          showUnregOnly: view.showUnregOnly,
          forcedState: view.forcedState,
          selected: selected,
          selection: selection,
          guides: activeGuides,
          marquee: (dragOp && dragOp.kind === "marquee" && dragOp.moved) ? dragOp : null,
          hudText: activeHud ? activeHud.text : "",
          hudX: activeHud ? activeHud.x : 0,
          hudY: activeHud ? activeHud.y : 0,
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

    setMode("constructor");
    loadScriptText(ctx.text || (ctx.getText ? ctx.getText() : ""), true);
    startLoop();

    return {
      onActivate: function () {
        active = true;
        var nextSig = typeof assetStore.getFsSignature === "function" ? assetStore.getFsSignature() : "";
        if (nextSig && nextSig !== lastFsSig) {
          lastFsSig = nextSig;
          assetStore.invalidateCaches();
          menuIdToPath = null;
          if (inspectorCtrl) inspectorCtrl.invalidateCatalog();
          renderInspector();
        }
        if (mapCtrl) mapCtrl.markDirty();
        startLoop();
      },
      onDeactivate: function () {
        active = false;
        closePopups();
        stopLoop();
      },
      onTextUpdate: function (nextTxt) {
        if (suppressHostTextUpdate) return;
        loadScriptText(nextTxt, false);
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
   * 2. RESOURCE EDITOR (bonus_res.txt / monster_res.txt / castles_list.txt)
   * Reuses AzMenuEdit + AzMenuInspector + existing Texture/MMD/Audio/Level editors.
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

    var showLeft = true;
    var showRight = true;
    var thumbsDirty = true;
    var thumbCache = Object.create(null);
    var assetStore = R().createAssetStore(function () {
      thumbsDirty = true;
      if (inspectorCtrl) inspectorCtrl.refreshThumbs(assetStore);
    });
    var lastFsSig = typeof assetStore.getFsSignature === "function" ? assetStore.getFsSignature() : "";

    var currentText = "";
    var savedText = "";
    var dirty = !!ctx.dirty;
    var suppressHostTextUpdate = false;
    var undoStack = [];
    var redoStack = [];
    var MAX_UNDO = 100;

    var parsed = null;
    var activeSection = "entry"; // "entry" | "bonus_fx" | "bonus_chain" | "die_blast"
    var activeIdx = 0;
    var selectedImgIdx = -1;     // active $image index inside castle $images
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
      particles: [],
      showGrid: false,
      showBounds: false
    };
    var drag = null;
    var castleLayout = null;
    var castleDrag = null;
    var castleHud = null;
    var inspectorCtrl = null;

    var badgeMap = { bonuses: "BONUS", monsters: "MOB", castles: "CASTLE" };
    var addLabelRu = kind === "bonuses" ? "Бонус" : (kind === "monsters" ? "Монстр" : "Замок");
    var addLabelEn = kind === "bonuses" ? "Bonus" : (kind === "monsters" ? "Monster" : "Castle");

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
            '<button type="button" class="azce-btn" data-rv-act="undo" data-rv="btn-undo" disabled title="' + esc(T("Отменить (Ctrl+Z)", "Undo (Ctrl+Z)")) + '">' + iconSvg("undo", 12) + "</button>" +
            '<button type="button" class="azce-btn" data-rv-act="redo" data-rv="btn-redo" disabled title="' + esc(T("Повторить (Ctrl+Y)", "Redo (Ctrl+Y)")) + '">' + iconSvg("redo", 12) + "</button>" +
            (typeof ctx.saveText === "function" ? '<button type="button" class="azce-btn" data-rv-act="save" data-rv="btn-save" title="' + esc(T("Сохранить (Ctrl+S)", "Save (Ctrl+S)")) + '">' + iconSvg("save", 12) + "<span>" + esc(T("Сохранить", "Save")) + "</span></button>" : "") +
            '<button type="button" class="azce-btn" data-rv-act="reload" title="' + esc(T("Перечитать", "Reload")) + '">↻</button>' +
            (ctx.onCopyToResmod ? '<button type="button" class="azce-btn" data-rv-act="resmod">→ resmod/</button>' : "") +
            '<button type="button" class="azce-btn" data-rv-act="download">↓</button>' +
            '<button type="button" class="azce-btn" data-rv-act="code">' + iconSvg("code", 12) + "<span>" + esc(T("Код", "Code")) + "</span></button>" +
          "</div>" +
        "</div>" +
        '<div class="azmn-toolbar" data-rv="toolbar"></div>' +
        '<div class="azmn-body">' +
          '<aside class="azmn-rail azmn-rail-l" data-rv="rail-l">' +
            '<div class="azmn-rail-head">' +
              '<input type="search" class="azmn-search" data-rv="search" placeholder="' + esc(T("Поиск...", "Filter...")) + '" autocomplete="off" spellcheck="false">' +
            "</div>" +
            '<div class="azmn-outliner" data-rv="list"></div>' +
          "</aside>" +
          '<div class="azmn-stage">' +
            '<canvas class="azmn-canvas" data-rv="canvas"></canvas>' +
          "</div>" +
          '<aside class="azmn-rail azmn-rail-r" data-rv="rail-r">' +
            '<div class="azmn-inspector" data-rv="inspector"></div>' +
          "</aside>" +
        "</div>" +
        '<div class="azmn-status">' +
          '<span data-rv="st-coords">' + (kind === "castles" ? "X: — · Y: —" : "3D Studio") + "</span>" +
          '<span class="azmn-st-sep">·</span>' +
          '<span data-rv="st-sel"></span>' +
          '<span class="azmn-st-spacer"></span>' +
          '<span>' + (kind === "castles" ? "640×480" : "WebGL · MMD") + "</span>" +
        "</div>" +
      "</div>";

    var elMeta = box.querySelector('[data-rv="meta"]');
    var elBar = box.querySelector('[data-rv="toolbar"]');
    var elRailL = box.querySelector('[data-rv="rail-l"]');
    var elRailR = box.querySelector('[data-rv="rail-r"]');
    var elSearch = box.querySelector('[data-rv="search"]');
    var elList = box.querySelector('[data-rv="list"]');
    var elCanvas = box.querySelector('[data-rv="canvas"]');
    var elInspector = box.querySelector('[data-rv="inspector"]');
    var elBtnUndo = box.querySelector('[data-rv="btn-undo"]');
    var elBtnRedo = box.querySelector('[data-rv="btn-redo"]');
    var elBtnSave = box.querySelector('[data-rv="btn-save"]');
    var elStCoords = box.querySelector('[data-rv="st-coords"]');
    var elStSel = box.querySelector('[data-rv="st-sel"]');

    function getEntries() { return parsed ? parsed.entries : []; }
    function getActiveEntry() {
      var list = getEntries();
      if (!list.length) return null;
      if (activeIdx < 0 || activeIdx >= list.length) activeIdx = Math.max(0, list.length - 1);
      return list[activeIdx];
    }

    function syncUndoSaveUi() {
      if (elBtnUndo) elBtnUndo.disabled = undoStack.length === 0;
      if (elBtnRedo) elBtnRedo.disabled = redoStack.length === 0;
      if (elBtnSave) elBtnSave.classList.toggle("is-dirty", dirty);
    }

    function syncStatus() {
      if (!elStSel) return;
      if (activeSection !== "entry") {
        elStSel.textContent = "$" + activeSection;
        return;
      }
      var e = getActiveEntry();
      if (!e) {
        elStSel.textContent = T("Список пуст", "Empty list");
        return;
      }
      var lbl = kind === "bonuses" ? (e.displayName || e.name) : e.name;
      if (kind === "castles" && selectedImgIdx >= 0 && e.images[selectedImgIdx]) {
        var im = e.images[selectedImgIdx];
        elStSel.textContent = lbl + " · $image #" + selectedImgIdx + " (" + (P().baseName(im.textureRel) || "empty") + ") · " + T("Тяни — двигать · Стрелки — сдвиг", "Drag to move · Arrows nudge");
      } else {
        elStSel.textContent = badgeMap[kind] + " #" + activeIdx + " — " + lbl + (e.src ? (" · L" + e.src.line) : "");
      }
    }

    function pushTextToHost(nextText) {
      currentText = nextText;
      if (typeof ctx.setText === "function") {
        suppressHostTextUpdate = true;
        try { ctx.setText(nextText); } finally { suppressHostTextUpdate = false; }
      }
    }

    function doSave() {
      if (typeof ctx.saveText !== "function") return Promise.resolve(false);
      return Promise.resolve(ctx.saveText()).then(function (ok) {
        if (ok && !disposed) {
          savedText = currentText;
          dirty = false;
          syncUndoSaveUi();
        }
        return !!ok;
      });
    }

    function commitText(nextText, opts) {
      opts = opts || {};
      if (nextText == null || nextText === currentText) return false;
      if (!opts.skipUndo) {
        undoStack.push({
          text: currentText,
          section: activeSection,
          index: activeIdx,
          imgIdx: selectedImgIdx
        });
        if (undoStack.length > MAX_UNDO) undoStack.shift();
        redoStack.length = 0;
      }
      dirty = (nextText !== savedText);
      pushTextToHost(nextText);
      if (opts.section !== undefined) activeSection = opts.section;
      if (opts.index !== undefined) activeIdx = opts.index;
      if (opts.imgIdx !== undefined) selectedImgIdx = opts.imgIdx;
      parseAndRefresh(nextText, false);
      return true;
    }

    function doUndo() {
      if (!undoStack.length) return;
      var snap = undoStack.pop();
      redoStack.push({ text: currentText, section: activeSection, index: activeIdx, imgIdx: selectedImgIdx });
      commitText(snap.text, { skipUndo: true, section: snap.section, index: snap.index, imgIdx: snap.imgIdx });
    }

    function doRedo() {
      if (!redoStack.length) return;
      var snap = redoStack.pop();
      undoStack.push({ text: currentText, section: activeSection, index: activeIdx, imgIdx: selectedImgIdx });
      commitText(snap.text, { skipUndo: true, section: snap.section, index: snap.index, imgIdx: snap.imgIdx });
    }

    function addEntry() {
      if (!E()) return;
      var r = E().addResourceEntry(currentText, kind, parsed);
      if (r.changed) {
        commitText(r.text, { section: "entry", index: r.nextIndex, imgIdx: kind === "castles" ? 0 : -1 });
      }
    }

    function duplicateActive() {
      if (!E() || activeSection !== "entry") return;
      if (kind === "castles" && selectedImgIdx >= 0) {
        var c = getActiveEntry();
        var rc = E().duplicateCastleImage(currentText, c, selectedImgIdx, 16, -16);
        if (rc.changed) commitText(rc.text, { imgIdx: rc.imgIndex });
        return;
      }
      var r = E().duplicateResourceEntry(currentText, kind, parsed, activeIdx);
      if (r.changed) commitText(r.text, { section: "entry", index: r.nextIndex, imgIdx: -1 });
    }

    function deleteActive() {
      if (!E() || activeSection !== "entry") return;
      if (kind === "castles" && selectedImgIdx >= 0) {
        var c = getActiveEntry();
        var rc = E().deleteCastleImage(currentText, c, selectedImgIdx);
        if (rc.changed) commitText(rc.text, { imgIdx: rc.imgIndex });
        return;
      }
      var r = E().deleteResourceEntry(currentText, kind, parsed, activeIdx);
      if (r.changed) commitText(r.text, { section: "entry", index: r.nextIndex, imgIdx: -1 });
    }

    function reorderActive(delta) {
      if (!E() || activeSection !== "entry") return;
      var r = E().reorderResourceEntry(currentText, kind, parsed, activeIdx, delta);
      if (r.changed) commitText(r.text, { section: "entry", index: r.nextIndex });
    }

    function applyAutoBbox() {
      if (!E() || activeSection !== "entry") return;
      var e = getActiveEntry();
      if (!e || !e.src || !e.modelRel) return;
      var mdl = assetStore.getModel(e.modelRel);
      if (!mdl || !mdl.bounds || !mdl.bounds.valid) {
        if (typeof ctx.onNotify === "function") {
          ctx.onNotify(T("Модель не загружена", "Model unavailable"), e.modelRel, "warn");
        }
        return;
      }
      var mn = mdl.bounds.min, mx = mdl.bounds.max;
      var res = E().applyBlockEdits(currentText, [{
        span: e.src,
        props: [
          ["$bbox/$min", E().joinFloats([mn[0], mn[1], mn[2]], 3, 3)],
          ["$bbox/$max", E().joinFloats([mx[0], mx[1], mx[2]], 3, 3)]
        ]
      }]);
      if (res.changed) {
        resState.showBbox = true;
        commitText(res.text);
      }
    }

    function renderToolbar() {
      var e = getActiveEntry();
      var hasEntry = activeSection === "entry" && !!e;
      var commonLeft =
        '<button type="button" class="azce-btn' + (showLeft ? " is-active" : "") + '" data-rv-act="toggle-l" title="' + esc(T("Список записей", "Toggle list")) + '">' + iconSvg("railL", 13) + "</button>" +
        '<button type="button" class="azce-btn' + (showRight ? " is-active" : "") + '" data-rv-act="toggle-r" title="' + esc(T("Свойства", "Toggle inspector")) + '">' + iconSvg("railR", 13) + "</button>" +
        '<span class="azmn-sep"></span>' +
        '<button type="button" class="azce-btn is-primary" data-rv-act="add" title="' + esc(T("Добавить новую запись", "Add new entry")) + '">' + iconSvg("plus", 12) + "<span>" + esc(T(addLabelRu, addLabelEn)) + "</span></button>" +
        '<button type="button" class="azce-btn" data-rv-act="dup"' + (hasEntry ? "" : " disabled") + ' title="' + esc(T("Дублировать (Ctrl+D)", "Duplicate (Ctrl+D)")) + '">' + iconSvg("dup", 12) + "</button>" +
        '<button type="button" class="azce-btn" data-rv-act="del"' + (hasEntry ? "" : " disabled") + ' title="' + esc(T("Удалить (Del)", "Delete (Del)")) + '">' + iconSvg("trash", 12) + "</button>" +
        '<span class="azmn-sep"></span>';

      if (kind === "bonuses") {
        elBar.innerHTML = commonLeft +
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
        elBar.innerHTML = commonLeft +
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
        elBar.innerHTML = commonLeft +
          '<button type="button" class="azce-btn" data-rv-act="add-castle-img"' + (hasEntry ? "" : " disabled") + ' title="' + esc(T("Добавить слой $image в замок", "Add $image layer to castle")) + '">' + iconSvg("plus", 11) + "<span>" + esc(T("Картинка", "Image")) + "</span></button>" +
          '<button type="button" class="azce-btn' + (resState.showGrid ? " is-active" : "") + '" data-rv-opt="grid" title="' + esc(T("Сетка", "Grid")) + '">' + iconSvg("grid", 12) + "</button>" +
          '<button type="button" class="azce-btn' + (resState.showBounds ? " is-active" : "") + '" data-rv-opt="bounds">' + iconSvg("bounds", 12) + "<span>" + esc(T("Рамки", "Bounds")) + "</span></button>" +
          '<span class="azmn-sep"></span>' +
          (chips || '<span class="azmn-hint">' + esc(T("Кликни и тяни картинки на холсте", "Click & drag images on canvas")) + "</span>");
      }
    }

    function entryThumbSig(entry) {
      if (!entry) return "";
      if (kind === "bonuses") {
        var g = entry.hasGlow && entry.glow ? entry.glow.map(function (v) { return Math.round(v * 255); }).join(",") : "";
        return "B:" + (entry.modelRel || "") + "|" + (entry.textureRel || "") + "|" + (entry.iconRel || "") + "|" + g;
      }
      if (kind === "monsters") {
        var tPath = resState.hardTex ? (entry.texHard || entry.texEasy) : (entry.texEasy || entry.texHard);
        return "M:" + (resState.hardTex ? "H" : "E") + "|" + (entry.modelRel || "") + "|" + (tPath || "") + "|" + (entry.name || "");
      }
      if (kind === "castles") {
        var c = entry.color ? entry.color.map(function (v) { return Math.round(v * 255); }).join(",") : "";
        var imgs = entry.images || [];
        var imParts = [];
        for (var i = 0; i < imgs.length; i++) {
          var im = imgs[i];
          imParts.push((im.textureRel || "") + "@" + Math.round(im.pos[0]) + "," + Math.round(im.pos[1]) + "," + Math.round(im.size[0]) + "," + Math.round(im.size[1]) + (im.horzFlip ? "H" : "") + (im.vertFlip ? "V" : ""));
        }
        return "C:" + c + "|" + imParts.join(";");
      }
      return "";
    }

    function blitCachedThumb(cv, sig) {
      var cached = sig ? thumbCache[sig] : null;
      if (!cached || !cv) return false;
      var c2d = cv.getContext("2d");
      c2d.clearRect(0, 0, cv.width, cv.height);
      c2d.drawImage(cached, 0, 0, cv.width, cv.height);
      cv.dataset.thumbSig = sig;
      return true;
    }

    function renderEntryList() {
      var list = getEntries();
      var q = listFilter.trim().toLowerCase();
      var isCastle = kind === "castles";
      var tw = isCastle ? 76 : 60;
      var th = isCastle ? 56 : 60;

      // Build expected row descriptors first so we can update in-place without destroying unchanged canvases
      var wantRows = [];
      if (!q && kind === "bonuses" && parsed) {
        if (parsed.bonusFx && parsed.bonusFx.src) wantRows.push({ sec: "bonus_fx", tag: "FX", lbl: "$bonus_fx" });
        if (parsed.bonusChain && parsed.bonusChain.src) wantRows.push({ sec: "bonus_chain", tag: "CMB", lbl: "$bonus_chain" });
      } else if (!q && kind === "monsters" && parsed && parsed.dieBlast && parsed.dieBlast.src) {
        wantRows.push({ sec: "die_blast", tag: "FX", lbl: "$die_blast" });
      }
      for (var i = 0; i < list.length; i++) {
        var e = list[i];
        var lbl = kind === "bonuses" ? (e.displayName || e.name || ("#" + i)) : (e.name || ("#" + i));
        if (q && lbl.toLowerCase().indexOf(q) === -1 && (!e.name || e.name.toLowerCase().indexOf(q) === -1)) continue;
        wantRows.push({ pick: i, lbl: lbl, line: e.src ? ("L" + e.src.line) : "", entry: e });
      }

      // Fast in-place reconciliation: if existing rows match structure, preserve every <canvas> element untouched!
      var curBtns = elList.querySelectorAll(":scope > button.azmn-out-row");
      var canPatchInPlace = wantRows.length > 0 && curBtns.length === wantRows.length;
      if (canPatchInPlace) {
        for (var pi = 0; pi < wantRows.length; pi++) {
          var wr = wantRows[pi];
          var cb = curBtns[pi];
          if (wr.sec != null) {
            if (cb.getAttribute("data-rv-sec") !== wr.sec) { canPatchInPlace = false; break; }
          } else {
            if (cb.getAttribute("data-rv-pick") !== String(wr.pick)) { canPatchInPlace = false; break; }
          }
        }
      }

      if (canPatchInPlace) {
        var needAny = false;
        for (var ui = 0; ui < wantRows.length; ui++) {
          var row = wantRows[ui];
          var btn = curBtns[ui];
          if (row.sec != null) {
            btn.classList.toggle("is-sel", activeSection === row.sec);
          } else {
            btn.classList.toggle("is-sel", activeSection === "entry" && row.pick === activeIdx);
            var lblEl = btn.querySelector(".azmn-out-lbl");
            if (lblEl && lblEl.textContent !== row.lbl) lblEl.textContent = row.lbl;
            var idxEl = btn.querySelector(".azmn-out-idx");
            if (idxEl && idxEl.textContent !== row.line) idxEl.textContent = row.line;
            var cv = btn.querySelector("canvas[data-rv-thumb]");
            if (cv) {
              var sig = entryThumbSig(row.entry);
              if (cv.dataset.thumbSig !== sig) {
                if (!blitCachedThumb(cv, sig)) needAny = true;
              }
            }
          }
        }
        if (needAny) thumbsDirty = true;
        return;
      }

      var prevScroll = elList.scrollTop;
      var html = "";
      for (var ri = 0; ri < wantRows.length; ri++) {
        var r2 = wantRows[ri];
        if (r2.sec != null) {
          html += '<button type="button" class="azmn-out-row is-header' + (activeSection === r2.sec ? " is-sel" : "") + '" data-rv-sec="' + r2.sec + '">' +
            '<span class="azmn-out-tag">' + r2.tag + '</span><span class="azmn-out-lbl">' + esc(r2.lbl) + "</span></button>";
        } else {
          var isSel = activeSection === "entry" && r2.pick === activeIdx;
          html +=
            '<button type="button" class="azmn-out-row is-thumb-row' + (isSel ? " is-sel" : "") + '" data-rv-pick="' + r2.pick + '">' +
              '<canvas class="azmn-thumb' + (isCastle ? " is-castle" : "") + '" width="' + tw + '" height="' + th + '" data-rv-thumb="' + r2.pick + '"></canvas>' +
              '<span class="azmn-out-lbl">' + esc(r2.lbl) + "</span>" +
              (r2.line ? '<span class="azmn-out-idx">' + r2.line + "</span>" : "") +
            "</button>";
        }
      }
      elList.innerHTML = html || '<div class="azmn-empty">' + esc(T("Ничего не найдено", "No entries")) + "</div>";
      elList.scrollTop = prevScroll;

      // Immediately paint cached thumbnails synchronously to avoid any blank flicker frame
      var needRender = false;
      var cvs = elList.querySelectorAll("canvas[data-rv-thumb]");
      for (var ci = 0; ci < cvs.length; ci++) {
        var cv2 = cvs[ci];
        var eIdx = parseInt(cv2.getAttribute("data-rv-thumb"), 10);
        var sig2 = entryThumbSig(list[eIdx]);
        if (!blitCachedThumb(cv2, sig2)) needRender = true;
      }
      if (needRender) thumbsDirty = true;
    }

    function updateEntryThumbnails() {
      if (!thumbsDirty || !elList) return;
      var list = getEntries();
      var canvases = elList.querySelectorAll("canvas[data-rv-thumb]");
      var budget = 6;
      var anyPending = false;
      for (var i = 0; i < canvases.length; i++) {
        var cv = canvases[i];
        var idx = parseInt(cv.getAttribute("data-rv-thumb"), 10);
        var entry = list[idx];
        var sig = entryThumbSig(entry);
        if (cv.dataset.thumbSig === sig) continue;
        if (blitCachedThumb(cv, sig)) continue;
        if (budget <= 0) { anyPending = true; break; }
        if (!entry) { cv.dataset.thumbSig = sig; continue; }
        budget--;
        var done = R().renderEntryThumbnail(cv, kind, entry, { hardTex: resState.hardTex }, assetStore);
        if (done) {
          cv.dataset.thumbSig = sig;
          if (sig) {
            var snap = document.createElement("canvas");
            snap.width = cv.width;
            snap.height = cv.height;
            snap.getContext("2d").drawImage(cv, 0, 0);
            thumbCache[sig] = snap;
          }
        } else {
          anyPending = true;
        }
      }
      if (!anyPending) thumbsDirty = false;
    }

    /* ---------- Shared Editable Resource Inspector ---------- */
    inspectorCtrl = (INS() && typeof INS().createResourceInspector === "function")
      ? INS().createResourceInspector(elInspector, {
          onCommitProps: function (span, props) {
            if (!E()) return;
            var res = E().applyBlockEdits(currentText, [{ span: span, props: props }]);
            if (res.changed) commitText(res.text);
          },
          onDeleteSpan: function (span) {
            if (!E()) return;
            var res = E().deleteSpanBlock(currentText, span);
            if (res.changed) commitText(res.text);
          },
          onAction: function (act) {
            if (act === "dup") duplicateActive();
            else if (act === "del") deleteActive();
            else if (act === "up") reorderActive(-1);
            else if (act === "down") reorderActive(1);
            else if (act === "auto-bbox") applyAutoBbox();
            else if (act === "add-chain-sound" && parsed && parsed.bonusChain) {
              var rs = E().addChainSubBlock(currentText, parsed.bonusChain, "sound");
              if (rs.changed) commitText(rs.text);
            } else if (act === "add-chain-msg" && parsed && parsed.bonusChain) {
              var rm = E().addChainSubBlock(currentText, parsed.bonusChain, "message");
              if (rm.changed) commitText(rm.text);
            } else if (act === "add-castle-img" && kind === "castles") {
              var c1 = getActiveEntry();
              var ra = E().addCastleImage(currentText, c1, { x: 256, y: 470, w: 128, h: 128 });
              if (ra.changed) commitText(ra.text, { imgIdx: ra.imgIndex });
            } else if (act === "dup-castle-img" && kind === "castles" && selectedImgIdx >= 0) {
              var c2 = getActiveEntry();
              var rd = E().duplicateCastleImage(currentText, c2, selectedImgIdx, 16, -16);
              if (rd.changed) commitText(rd.text, { imgIdx: rd.imgIndex });
            }
          },
          onSetCastleTitle: function (nextTitle) {
            if (!E() || kind !== "castles") return;
            var r = E().setCastleTitle(currentText, getActiveEntry(), nextTitle);
            if (r.changed) commitText(r.text);
          },
          onSetCastleLevels: function (levelsArr) {
            if (!E() || kind !== "castles") return;
            var r = E().setCastleLevels(currentText, getActiveEntry(), levelsArr);
            if (r.changed) commitText(r.text);
          },
          onSelectCastleImage: function (imgIdx) {
            selectedImgIdx = imgIdx;
            renderInspector();
            syncStatus();
          },
          onCastleImageAction: function (act, imgIdx) {
            if (!E() || kind !== "castles") return;
            var c = getActiveEntry();
            if (act === "up") {
              var ru = E().reorderCastleImage(currentText, c, imgIdx, -1);
              if (ru.changed) commitText(ru.text, { imgIdx: ru.imgIndex });
            } else if (act === "down") {
              var rd = E().reorderCastleImage(currentText, c, imgIdx, 1);
              if (rd.changed) commitText(rd.text, { imgIdx: rd.imgIndex });
            } else if (act === "del") {
              var rx = E().deleteCastleImage(currentText, c, imgIdx);
              if (rx.changed) commitText(rx.text, { imgIdx: rx.imgIndex });
            }
          },
          onJumpLine: function (lineNo) {
            if (typeof ctx.onSwitchToCode === "function") ctx.onSwitchToCode(lineNo);
          }
        })
      : null;

    function renderInspector() {
      if (!inspectorCtrl) return;
      inspectorCtrl.render({
        kind: kind,
        parsed: parsed,
        section: activeSection,
        entryIndex: activeIdx,
        selectedImgIdx: selectedImgIdx,
        editable: true,
        assetStore: assetStore
      });
    }

    function parseAndRefresh(text, resetHistory) {
      currentText = String(text || "");
      if (resetHistory) {
        savedText = currentText;
        dirty = !!ctx.dirty;
        undoStack.length = 0;
        redoStack.length = 0;
      } else {
        dirty = (currentText !== savedText);
      }

      if (kind === "bonuses") parsed = P().parseBonusRes(currentText);
      else if (kind === "monsters") parsed = P().parseMonsterRes(currentText);
      else parsed = P().parseCastles(currentText);

      var list = getEntries();
      if (activeIdx >= list.length) activeIdx = Math.max(0, list.length - 1);
      if (kind === "castles") {
        var curC = getActiveEntry();
        if (!curC || selectedImgIdx >= curC.images.length) selectedImgIdx = -1;
      } else {
        selectedImgIdx = -1;
      }

      var cnt = list.length;
      elMeta.textContent = cnt + " " + (kind === "bonuses" ? T("бонусов", "bonuses") : (kind === "monsters" ? T("монстров", "monsters") : T("замков", "castles")));
      resState.activeClip = null;
      renderEntryList();
      renderToolbar();
      renderInspector();
      syncStatus();
      syncUndoSaveUi();
    }

    /* ---------- Canvas Interaction (3D Orbit OR Castle Image Drag/Resize) ---------- */
    function hitCastleHandle(lx, ly) {
      if (!castleLayout || !castleLayout.activeHandles) return null;
      for (var i = 0; i < castleLayout.activeHandles.length; i++) {
        var h = castleLayout.activeHandles[i];
        if (Math.abs(lx - h.x) <= 9 && Math.abs(ly - h.y) <= 9) return h;
      }
      return null;
    }

    function hitCastleBox(lx, ly) {
      if (!castleLayout || !castleLayout.hitBoxes) return -1;
      for (var i = castleLayout.hitBoxes.length - 1; i >= 0; i--) {
        var b = castleLayout.hitBoxes[i];
        if (lx >= b.x && lx <= b.x + b.w && ly >= b.y && ly <= b.y + b.h) return b.index;
      }
      return -1;
    }

    elCanvas.addEventListener("pointerdown", function (ev) {
      if (ev.button !== 0) return;
      if (kind !== "castles") {
        drag = { sx: ev.clientX, sy: ev.clientY, yaw: resState.yaw, pitch: resState.pitch };
        elCanvas.setPointerCapture(ev.pointerId);
        return;
      }

      var e = getActiveEntry();
      if (!e || !castleLayout || castleLayout.scale <= 0) return;
      var r = elCanvas.getBoundingClientRect();
      var lx = ev.clientX - r.left, ly = ev.clientY - r.top;

      // 1. Check 8-point resize handle on currently selected castle image
      var h = hitCastleHandle(lx, ly);
      if (h && selectedImgIdx >= 0 && e.images[selectedImgIdx]) {
        var imR = e.images[selectedImgIdx];
        castleDrag = {
          kind: "resize",
          dir: h.dir,
          imgIdx: selectedImgIdx,
          sx: lx, sy: ly,
          moved: false,
          startX: imR.pos[0], startY: imR.pos[1],
          startW: imR.size[0], startH: imR.size[1]
        };
        elCanvas.setPointerCapture(ev.pointerId);
        return;
      }

      // 2. Hit test castle image layers
      var hitIdx = hitCastleBox(lx, ly);
      if (hitIdx >= 0 && e.images[hitIdx]) {
        selectedImgIdx = hitIdx;
        renderInspector();
        syncStatus();
        var imM = e.images[hitIdx];
        castleDrag = {
          kind: "move",
          imgIdx: hitIdx,
          sx: lx, sy: ly,
          moved: false,
          startX: imM.pos[0], startY: imM.pos[1]
        };
        elCanvas.setPointerCapture(ev.pointerId);
      } else {
        selectedImgIdx = -1;
        renderInspector();
        syncStatus();
      }
    });

    elCanvas.addEventListener("pointermove", function (ev) {
      if (kind !== "castles") {
        if (!drag) return;
        resState.yaw = drag.yaw + (ev.clientX - drag.sx) * 0.012;
        resState.pitch = Math.max(-1.45, Math.min(1.45, drag.pitch + (ev.clientY - drag.sy) * 0.012));
        return;
      }

      var r = elCanvas.getBoundingClientRect();
      var lx = ev.clientX - r.left, ly = ev.clientY - r.top;
      if (castleLayout && castleLayout.scale > 0 && elStCoords) {
        var gx = Math.round((lx - castleLayout.areaX) / castleLayout.scale);
        var gy = Math.round(R().GAME_H - (ly - castleLayout.areaY) / castleLayout.scale);
        elStCoords.textContent = "X: " + gx + " · Y: " + gy;
      }

      if (!castleDrag) {
        var hh = hitCastleHandle(lx, ly);
        if (hh) elCanvas.style.cursor = hh.cursor;
        else elCanvas.style.cursor = hitCastleBox(lx, ly) >= 0 ? "move" : "default";
        return;
      }

      var e = getActiveEntry();
      var im = e && e.images[castleDrag.imgIdx];
      if (!im || !castleLayout || castleLayout.scale <= 0) return;

      var dpx = lx - castleDrag.sx;
      var dpy = ly - castleDrag.sy;
      if (!castleDrag.moved && Math.abs(dpx) < 2 && Math.abs(dpy) < 2) return;
      castleDrag.moved = true;

      var dxG = dpx / castleLayout.scale;
      var dyG = -dpy / castleLayout.scale;

      if (castleDrag.kind === "move") {
        im.pos[0] = Math.round(castleDrag.startX + dxG);
        im.pos[1] = Math.round(castleDrag.startY + dyG);
        castleHud = { x: lx, y: ly, text: "X: " + im.pos[0] + "  Y: " + im.pos[1] };
      } else {
        var dir = castleDrag.dir;
        var hasL = dir === "TL" || dir === "L" || dir === "BL";
        var hasR = dir === "TR" || dir === "R" || dir === "BR";
        var hasT = dir === "TL" || dir === "T" || dir === "TR";
        var hasB = dir === "BL" || dir === "B" || dir === "BR";

        var nx = castleDrag.startX;
        var ny = castleDrag.startY;
        var nw = castleDrag.startW;
        var nh = castleDrag.startH;

        if (hasR) nw = Math.max(8, Math.round(castleDrag.startW + dxG));
        if (hasL) {
          nw = Math.max(8, Math.round(castleDrag.startW - dxG));
          nx = Math.round(castleDrag.startX + (castleDrag.startW - nw));
        }
        if (hasB) nh = Math.max(8, Math.round(castleDrag.startH - dyG));
        if (hasT) {
          nh = Math.max(8, Math.round(castleDrag.startH + dyG));
          ny = Math.round(castleDrag.startY + (nh - castleDrag.startH));
        }

        im.pos[0] = nx; im.pos[1] = ny;
        im.size[0] = nw; im.size[1] = nh;
        castleHud = { x: lx, y: ly, text: nw + "×" + nh + "  (" + nx + ", " + ny + ")" };
      }
    });

    elCanvas.addEventListener("pointerup", function () {
      drag = null;
      castleHud = null;
      if (!castleDrag) return;
      var op = castleDrag;
      castleDrag = null;
      if (!op.moved || !E()) return;
      var e = getActiveEntry();
      var im = e && e.images[op.imgIdx];
      if (!im || !im.src) return;
      var props = op.kind === "move"
        ? [["$pos", E().joinFloats([Math.round(im.pos[0]), Math.round(im.pos[1])], 2, 2)]]
        : [
            ["$pos", E().joinFloats([Math.round(im.pos[0]), Math.round(im.pos[1])], 2, 2)],
            ["$size", E().joinFloats([Math.round(im.size[0]), Math.round(im.size[1])], 2, 2)]
          ];
      var res = E().applyBlockEdits(currentText, [{ span: im.src, props: props }]);
      if (res.changed) commitText(res.text);
    });

    elCanvas.addEventListener("dblclick", function (ev) {
      if (kind !== "castles") return;
      var r = elCanvas.getBoundingClientRect();
      var idx = hitCastleBox(ev.clientX - r.left, ev.clientY - r.top);
      var e = getActiveEntry();
      if (idx >= 0 && e && e.images[idx] && e.images[idx].src && typeof ctx.onSwitchToCode === "function") {
        ctx.onSwitchToCode(e.images[idx].src.line);
      }
    });

    elCanvas.addEventListener("wheel", function (ev) {
      if (kind === "castles") return;
      ev.preventDefault();
      var f = ev.deltaY < 0 ? 1.12 : (1 / 1.12);
      resState.zoom = Math.max(0.25, Math.min(4.5, resState.zoom * f));
    }, { passive: false });

    function onKeyDown(ev) {
      if (!active || disposed) return;
      if (win.AzCustomEditors && !win.AzCustomEditors.isActiveBox(box)) return;

      var tag = ev.target && ev.target.tagName ? ev.target.tagName.toUpperCase() : "";
      var inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if ((ev.ctrlKey || ev.metaKey) && ev.code === "KeyS") {
        ev.preventDefault();
        doSave();
        return;
      }
      if (inField) return;

      if ((ev.ctrlKey || ev.metaKey) && ev.code === "KeyZ") {
        ev.preventDefault();
        if (ev.shiftKey) doRedo(); else doUndo();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.code === "KeyY") {
        ev.preventDefault();
        doRedo();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.code === "KeyD") {
        ev.preventDefault();
        duplicateActive();
        return;
      }
      if (ev.code === "Delete" || ev.code === "Backspace") {
        if (activeSection === "entry" && getActiveEntry()) {
          ev.preventDefault();
          deleteActive();
        }
        return;
      }
      if (kind === "castles" && selectedImgIdx >= 0 &&
          (ev.code === "ArrowLeft" || ev.code === "ArrowRight" || ev.code === "ArrowUp" || ev.code === "ArrowDown")) {
        var e = getActiveEntry();
        var im = e && e.images[selectedImgIdx];
        if (!im || !im.src || !E()) return;
        ev.preventDefault();
        var step = ev.shiftKey ? 10 : 1;
        var nx = Math.round(im.pos[0] + (ev.code === "ArrowLeft" ? -step : (ev.code === "ArrowRight" ? step : 0)));
        var ny = Math.round(im.pos[1] + (ev.code === "ArrowUp" ? step : (ev.code === "ArrowDown" ? -step : 0)));
        var rN = E().applyBlockEdits(currentText, [{ span: im.src, props: [["$pos", E().joinFloats([nx, ny], 2, 2)]] }]);
        if (rN.changed) commitText(rN.text);
      }
    }
    win.addEventListener("keydown", onKeyDown);

    box.addEventListener("click", function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest("button") : null;
      if (!btn) return;
      var act = btn.getAttribute("data-rv-act");
      if (act === "undo") { doUndo(); return; }
      if (act === "redo") { doRedo(); return; }
      if (act === "save") { doSave(); return; }
      if (act === "add") { addEntry(); return; }
      if (act === "dup") { duplicateActive(); return; }
      if (act === "del") { deleteActive(); return; }
      if (act === "add-castle-img" && kind === "castles" && E()) {
        var c = getActiveEntry();
        var rci = E().addCastleImage(currentText, c, { x: 256, y: 470, w: 128, h: 128 });
        if (rci.changed) commitText(rci.text, { imgIdx: rci.imgIndex });
        return;
      }
      if (act === "toggle-l") {
        showLeft = !showLeft;
        elRailL.classList.toggle("hidden", !showLeft);
        renderToolbar();
        return;
      }
      if (act === "toggle-r") {
        showRight = !showRight;
        elRailR.classList.toggle("hidden", !showRight);
        renderToolbar();
        return;
      }
      if (act === "reload") {
        thumbCache = Object.create(null);
        thumbsDirty = true;
        assetStore.invalidateCaches();
        if (inspectorCtrl) inspectorCtrl.invalidateCatalog();
        if (ctx.onReload) ctx.onReload();
        return;
      }
      if (act === "resmod") { if (ctx.onCopyToResmod) ctx.onCopyToResmod(); return; }
      if (act === "download") { if (ctx.onDownload) ctx.onDownload(); return; }
      if (act === "code") { if (ctx.onSwitchToCode) ctx.onSwitchToCode(); return; }

      var sec = btn.getAttribute("data-rv-sec");
      if (sec) {
        activeSection = sec;
        selectedImgIdx = -1;
        renderEntryList();
        renderToolbar();
        renderInspector();
        syncStatus();
        return;
      }

      var pick = btn.getAttribute("data-rv-pick");
      if (pick != null) {
        activeSection = "entry";
        activeIdx = parseInt(pick, 10);
        selectedImgIdx = -1;
        resState.activeClip = null;
        resState.dieActive = false;
        var rows = elList.querySelectorAll("[data-rv-pick],[data-rv-sec]");
        for (var ri = 0; ri < rows.length; ri++) {
          var pAttr = rows[ri].getAttribute("data-rv-pick");
          rows[ri].classList.toggle("is-sel", pAttr != null && parseInt(pAttr, 10) === activeIdx);
        }
        renderToolbar();
        renderInspector();
        syncStatus();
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
        else if (opt === "grid") resState.showGrid = !resState.showGrid;
        else if (opt === "bounds") resState.showBounds = !resState.showBounds;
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
        castleLayout = R().renderCastleResPreview(c2d, dim.cssW, dim.cssH, e, assetStore, {
          selectedImgIdx: selectedImgIdx,
          showGrid: resState.showGrid,
          showBounds: resState.showBounds,
          hudText: castleHud ? castleHud.text : "",
          hudX: castleHud ? castleHud.x : 0,
          hudY: castleHud ? castleHud.y : 0
        });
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

    parseAndRefresh(ctx.text || (ctx.getText ? ctx.getText() : ""), true);
    startLoop();

    return {
      onActivate: function () {
        active = true;
        var nextSig = typeof assetStore.getFsSignature === "function" ? assetStore.getFsSignature() : "";
        if (nextSig && nextSig !== lastFsSig) {
          lastFsSig = nextSig;
          thumbCache = Object.create(null);
          thumbsDirty = true;
          assetStore.invalidateCaches();
          if (inspectorCtrl) inspectorCtrl.invalidateCatalog();
          renderInspector();
        }
        startLoop();
      },
      onDeactivate: function () { active = false; stopLoop(); },
      onTextUpdate: function (nextTxt) {
        if (suppressHostTextUpdate) return;
        parseAndRefresh(nextTxt, false);
      },
      dispose: function () {
        disposed = true;
        active = false;
        stopLoop();
        win.removeEventListener("keydown", onKeyDown);
      }
    };
  }

  /* ---------- Registration in AzCustomEditors ---------- */
  if (win.AzCustomEditors && typeof win.AzCustomEditors.register === "function") {
    win.AzCustomEditors.register({
      id: "menu-viewer",
      kind: "text",
      priority: 85,
      fullWidth: true,
      labelRu: "Конструктор меню",
      labelEn: "Menu Constructor",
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
      labelRu: "Редактор ресурсов",
      labelEn: "Resource Editor",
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
