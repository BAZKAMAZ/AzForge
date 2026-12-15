/* ==========================================================================
 * AzForge Studio — Editable Menu Constructor Inspector
 * (custom/menu/menu-inspector.js)
 *
 * Renders grouped editable property controls for all Azangara menu script
 * elements ($header, $menu_items, $text_buttons, $img_buttons,
 * $hotkey_buttons, $images, $images_anim, $static_text, $lists, $sliders,
 * $models, $castle_buttons, $tables) plus inline syntax-highlighted script
 * preview and live asset datalists.
 * ========================================================================== */
(function (win) {
  "use strict";

  function T(ru, en) {
    return (win.AF && typeof win.AF.t === "function") ? win.AF.t(ru, en) : en;
  }

  function P() { return win.AzMenuParser; }
  function E() { return win.AzMenuEdit; }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmt(v, dec) {
    return E() ? E().fmtNum(v, dec != null ? dec : 3) : String(v);
  }

  function clamp01(v) {
    var n = Number(v);
    if (!isFinite(n)) return 0;
    return n < 0 ? 0 : (n > 1 ? 1 : n);
  }

  function rgbaToHex(rgba) {
    var r = Math.round(clamp01(rgba[0]) * 255).toString(16).padStart(2, "0");
    var g = Math.round(clamp01(rgba[1]) * 255).toString(16).padStart(2, "0");
    var b = Math.round(clamp01(rgba[2]) * 255).toString(16).padStart(2, "0");
    return "#" + r + g + b;
  }

  function hexToRgb01(hex) {
    var s = String(hex || "#ffffff").replace(/^#/, "");
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    var r = parseInt(s.slice(0, 2), 16);
    var g = parseInt(s.slice(2, 4), 16);
    var b = parseInt(s.slice(4, 6), 16);
    return [
      isFinite(r) ? r / 255 : 1,
      isFinite(g) ? g / 255 : 1,
      isFinite(b) ? b / 255 : 1
    ];
  }

  function parseFloatsFromRaw(raw, count, fallback) {
    var out = [];
    for (var i = 0; i < count; i++) out.push(fallback && fallback[i] != null ? fallback[i] : 0);
    if (!raw) return out;
    var parts = String(raw).trim().split(/[\s,]+/);
    for (var j = 0; j < count && j < parts.length; j++) {
      var v = parseFloat(parts[j]);
      if (isFinite(v)) out[j] = v;
    }
    return out;
  }

  function highlightScriptLine(line) {
    var out = "";
    var i = 0;
    var n = line.length;
    while (i < n) {
      if (line.charCodeAt(i) === 47 && i + 1 < n && line.charCodeAt(i + 1) === 47) {
        out += '<span class="azmn-sc-com">' + esc(line.slice(i)) + "</span>";
        break;
      }
      if (line.charCodeAt(i) === 34) {
        var q = line.indexOf('"', i + 1);
        var e = q === -1 ? n : (q + 1);
        out += '<span class="azmn-sc-str">' + esc(line.slice(i, e)) + "</span>";
        i = e;
        continue;
      }
      if (line.charCodeAt(i) === 36) {
        var ke = i + 1;
        while (ke < n && /[A-Za-z0-9_]/.test(line.charAt(ke))) ke++;
        out += '<span class="azmn-sc-key">' + esc(line.slice(i, ke)) + "</span>";
        i = ke;
        continue;
      }
      var ne = i;
      while (ne < n && line.charCodeAt(ne) !== 34 && line.charCodeAt(ne) !== 36 &&
             !(line.charCodeAt(ne) === 47 && ne + 1 < n && line.charCodeAt(ne + 1) === 47)) {
        ne++;
      }
      out += esc(line.slice(i, ne));
      i = ne;
    }
    return out || " ";
  }

  function stripResmodPrefix(p) {
    return P().normRel(p).replace(/^(?:.*\/)?resmod\//i, "");
  }

  function collectAssetLists(assetStore) {
    var maps = {
      textures: Object.create(null),
      models: Object.create(null),
      levels: Object.create(null),
      audio: Object.create(null),
      anims: Object.create(null)
    };

    function classify(low) {
      if (/\.(tga|png|jpg|jpeg|bmp|webp)$/.test(low)) return "textures";
      if (/\.mmd$/.test(low)) return "models";
      if (/^levels\/[^/]+\.txt$/.test(low)) return "levels";
      if (/\.(ogg|wav|mp3)$/.test(low)) return "audio";
      if (/^scripts\/(?:anim_.*|player_anim)\.txt$/.test(low)) return "anims";
      return "";
    }

    function addEntry(cleanRaw, info) {
      var p = P().normRel(cleanRaw);
      if (!p) return;
      var low = p.toLowerCase();
      var bucket = classify(low);
      if (!bucket) return;
      var map = maps[bucket];
      var rec = map[low];
      if (!rec) {
        rec = {
          path: p,
          inResmod: false,
          resmodPath: "",
          inMemfs: false,
          memfsPath: "",
          memfsEdited: false
        };
        map[low] = rec;
      }
      if (info.source === "resmod") {
        rec.inResmod = true;
        rec.resmodPath = info.fullPath || p;
        rec.path = p;
      } else if (info.source === "memfs") {
        rec.inMemfs = true;
        rec.memfsPath = info.fullPath || p;
        if (info.edited) rec.memfsEdited = true;
      }
    }

    if (win.AzGameFs && typeof win.AzGameFs.listFiles === "function") {
      var gf = win.AzGameFs.listFiles();
      for (var i = 0; i < gf.length; i++) {
        var g = gf[i];
        var rel = typeof g === "string" ? g : (g && (g.rel || g.path));
        if (!rel) continue;
        var cleanG = P().normRel(rel);
        var ed = !!(
          (g && g.edited) ||
          (typeof win.AzGameFs.isEdited === "function" && win.AzGameFs.isEdited(cleanG))
        );
        addEntry(cleanG, { source: "memfs", fullPath: cleanG, edited: ed });
      }
    }

    if (win.AzIdeFs && typeof win.AzIdeFs.listFiles === "function" &&
        win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
      var pf = win.AzIdeFs.listFiles();
      for (var j = 0; j < pf.length; j++) {
        var f = pf[j];
        if (!f || !f.path) continue;
        var fullP = P().normRel(f.path);
        var cleanP = stripResmodPrefix(fullP);
        addEntry(cleanP, { source: "resmod", fullPath: fullP, edited: true });
      }
    }

    function toSortedList(map) {
      var arr = Object.keys(map).map(function (k) { return map[k]; });
      arr.sort(function (a, b) {
        var aPri = a.inResmod ? 0 : (a.memfsEdited ? 1 : 2);
        var bPri = b.inResmod ? 0 : (b.memfsEdited ? 1 : 2);
        if (aPri !== bPri) return aPri - bPri;
        return a.path.localeCompare(b.path);
      });
      return arr;
    }

    var rich = {
      tex: toSortedList(maps.textures),
      mmd: toSortedList(maps.models),
      lvl: toSortedList(maps.levels),
      aud: toSortedList(maps.audio),
      anim: toSortedList(maps.anims)
    };

    var menuIds = [];
    if (assetStore && typeof assetStore.listMenuScriptFiles === "function") {
      var files = assetStore.listMenuScriptFiles(false);
      var gr = P().buildMenuMapGraph(files);
      menuIds = Object.keys(gr.byMenuId || {}).sort();
    }

    return {
      textures: rich.tex.map(function (x) { return x.path; }),
      models: rich.mmd.map(function (x) { return x.path; }),
      levels: rich.lvl.map(function (x) { return x.path; }),
      audio: rich.aud.map(function (x) { return x.path; }),
      anims: rich.anim.map(function (x) { return x.path; }),
      rich: rich,
      menuIds: menuIds
    };
  }

  function formatAssetOptionLabel(item) {
    if (!item || typeof item === "string") return "";
    if (item.inResmod && item.inMemfs) {
      return "[resmod · override] " + item.resmodPath + (item.memfsEdited ? " + MEMFS (edited)" : " + MEMFS");
    }
    if (item.inResmod) return "[resmod] " + item.resmodPath;
    if (item.memfsEdited) return "[MEMFS · edited] " + item.path;
    return "[MEMFS] " + item.path;
  }

  function renderDatalistsHtml(dlPrefix, cat) {
    function mkRich(id, list) {
      var h = '<datalist id="' + dlPrefix + id + '">';
      var arr = list || [];
      for (var i = 0; i < arr.length; i++) {
        var it = arr[i];
        var lbl = formatAssetOptionLabel(it);
        h += '<option value="' + esc(it.path) + '"' + (lbl ? (' label="' + esc(lbl) + '"') : "") + ">";
      }
      return h + "</datalist>";
    }
    function mkPlain(id, list) {
      var h = '<datalist id="' + dlPrefix + id + '">';
      var arr = list || [];
      for (var i = 0; i < arr.length; i++) h += '<option value="' + esc(arr[i]) + '">';
      return h + "</datalist>";
    }
    var r = cat.rich || {};
    return mkRich("tex", r.tex) + mkRich("mmd", r.mmd) + mkRich("lvl", r.lvl) +
           mkRich("aud", r.aud) + mkRich("anim", r.anim) + mkPlain("mid", cat.menuIds);
  }

  function renderSourceBadgesHtml(meta) {
    if (!meta || !meta.clean) return "";
    var out = '<span class="azmn-src-badges">';
    if (meta.inResmod) {
      out += '<span class="azmn-src-pill is-resmod" title="' + esc(meta.resmodPath || ("resmod/" + meta.clean)) + '">resmod</span>';
    }
    if (meta.inMemfs) {
      if (meta.memfsEdited) {
        out += '<span class="azmn-src-pill is-edited" title="' + esc(T("Изменено в MEMFS: ", "Edited in MEMFS: ") + (meta.memfsPath || meta.clean)) + '">' + esc(T("MEMFS · изм.", "MEMFS · ed")) + "</span>";
      } else {
        out += '<span class="azmn-src-pill is-memfs" title="' + esc("MEMFS: " + (meta.memfsPath || meta.clean)) + '">MEMFS</span>';
      }
    }
    if (!meta.inResmod && !meta.inMemfs) {
      out += '<span class="azmn-src-pill is-missing" title="' + esc(T("Файл не найден ни в resmod, ни в MEMFS", "Not found in resmod or MEMFS")) + '">' + esc(T("нет файла", "missing")) + "</span>";
    }
    return out + "</span>";
  }

  /* ---------- Modal: Long-Text Editor (Save / Cancel) ---------- */
  function openTextEditorModal(opts) {
    opts = opts || {};
    var prev = document.querySelector(".azmn-modal-backdrop");
    if (prev && prev.parentNode) prev.parentNode.removeChild(prev);

    var backdrop = document.createElement("div");
    backdrop.className = "azmn-modal-backdrop";
    var initial = String(opts.value == null ? "" : opts.value);

    backdrop.innerHTML =
      '<div class="azmn-modal azmn-modal-text" role="dialog" aria-modal="true">' +
        '<div class="azmn-modal-h">' +
          '<div class="azmn-modal-title">' +
            '<span>' + esc(opts.title || T("Редактор текста", "Text Editor")) + "</span>" +
            (opts.keyPath ? ('<code class="azmn-modal-key">' + esc(opts.keyPath) + "</code>") : "") +
          "</div>" +
          '<button type="button" class="azmn-icon-btn" data-m-act="cancel" title="Esc">×</button>' +
        "</div>" +
        '<div class="azmn-modal-body">' +
          '<textarea class="azmn-modal-ta" spellcheck="false">' + esc(initial) + "</textarea>" +
          '<div class="azmn-modal-meta">' +
            '<span class="azmn-modal-stats"></span>' +
            '<span class="azmn-mini-dim">' + esc(T("Ctrl+Enter — сохранить · Esc — отменить", "Ctrl+Enter to save · Esc to cancel")) + "</span>" +
          "</div>" +
        "</div>" +
        '<div class="azmn-modal-f">' +
          '<button type="button" class="azce-btn" data-m-act="cancel">' + esc(T("Отменить", "Cancel")) + "</button>" +
          '<button type="button" class="azce-btn is-primary" data-m-act="save">' + esc(T("Сохранить", "Save")) + "</button>" +
        "</div>" +
      "</div>";

    document.body.appendChild(backdrop);
    var ta = backdrop.querySelector(".azmn-modal-ta");
    var stats = backdrop.querySelector(".azmn-modal-stats");

    function updateStats() {
      if (!stats || !ta) return;
      var v = ta.value || "";
      var lines = v ? v.split(/\r?\n/).length : 0;
      stats.textContent = lines + " " + T("стр.", "ln") + " · " + v.length + " " + T("симв.", "ch");
    }

    function close() {
      document.removeEventListener("keydown", onKey, true);
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    }

    function save() {
      var nextVal = ta ? ta.value : initial;
      close();
      if (typeof opts.onSave === "function") opts.onSave(nextVal);
    }

    function onKey(ev) {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        close();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
        ev.preventDefault();
        ev.stopPropagation();
        save();
      }
    }

    backdrop.addEventListener("click", function (ev) {
      if (ev.target === backdrop) { close(); return; }
      var btn = ev.target && ev.target.closest ? ev.target.closest("[data-m-act]") : null;
      if (!btn) return;
      var act = btn.getAttribute("data-m-act");
      if (act === "save") save();
      else close();
    });
    if (ta) {
      ta.addEventListener("input", updateStats);
      updateStats();
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
    document.addEventListener("keydown", onKey, true);
  }

  /* ---------- Modal: Asset Search Picker (MEMFS + resmod/) ---------- */
  function openAssetPickerModal(opts) {
    opts = opts || {};
    var prev = document.querySelector(".azmn-modal-backdrop");
    if (prev && prev.parentNode) prev.parentNode.removeChild(prev);

    var cat = collectAssetLists(opts.assetStore);
    var kind = opts.kind || "tex";
    var allItems = (cat.rich && cat.rich[kind]) ? cat.rich[kind] : [];
    var isTex = kind === "tex";
    var curNorm = P().normRel(opts.currentValue || "").toLowerCase();

    var counts = { all: allItems.length, resmod: 0, memfs: 0, edited: 0 };
    for (var ci = 0; ci < allItems.length; ci++) {
      if (allItems[ci].inResmod) counts.resmod++;
      if (allItems[ci].inMemfs) counts.memfs++;
      if (allItems[ci].inResmod || allItems[ci].memfsEdited) counts.edited++;
    }

    var filterTab = "all";
    var query = "";

    var backdrop = document.createElement("div");
    backdrop.className = "azmn-modal-backdrop";
    backdrop.innerHTML =
      '<div class="azmn-modal azmn-modal-picker" role="dialog" aria-modal="true">' +
        '<div class="azmn-modal-h">' +
          '<div class="azmn-modal-title">' +
            '<span>' + esc(opts.title || T("Выбор файла", "Select Asset")) + "</span>" +
            '<span class="azmn-mini-dim">' + esc(T("Поиск в MEMFS и resmod/", "Search MEMFS & resmod/")) + "</span>" +
          "</div>" +
          '<button type="button" class="azmn-icon-btn" data-p-close="1" title="Esc">×</button>' +
        "</div>" +
        '<div class="azmn-picker-bar">' +
          '<input type="search" class="azmn-inp azmn-picker-q" placeholder="' + esc(T("Поиск по имени или пути...", "Filter by name or path...")) + '" spellcheck="false">' +
          '<div class="azmn-picker-tabs">' +
            '<button type="button" class="azmn-seg-btn active" data-p-tab="all">' + esc(T("Все", "All")) + " (" + counts.all + ")</button>" +
            '<button type="button" class="azmn-seg-btn" data-p-tab="resmod">resmod (' + counts.resmod + ")</button>" +
            '<button type="button" class="azmn-seg-btn" data-p-tab="memfs">MEMFS (' + counts.memfs + ")</button>" +
            '<button type="button" class="azmn-seg-btn" data-p-tab="edited">' + esc(T("Изм.", "Mod")) + " (" + counts.edited + ")</button>" +
          "</div>" +
        "</div>" +
        '<div class="azmn-picker-list"></div>' +
        '<div class="azmn-modal-f">' +
          '<span class="azmn-mini-dim azmn-picker-cnt"></span>' +
          '<button type="button" class="azce-btn" data-p-close="1">' + esc(T("Отменить", "Cancel")) + "</button>" +
        "</div>" +
      "</div>";

    document.body.appendChild(backdrop);
    var qInp = backdrop.querySelector(".azmn-picker-q");
    var elList = backdrop.querySelector(".azmn-picker-list");
    var elCnt = backdrop.querySelector(".azmn-picker-cnt");

    function close() {
      document.removeEventListener("keydown", onKey, true);
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    }

    function onKey(ev) {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        close();
      }
    }

    function renderList() {
      var q = query.trim().toLowerCase();
      var matched = [];
      for (var i = 0; i < allItems.length; i++) {
        var it = allItems[i];
        if (filterTab === "resmod" && !it.inResmod) continue;
        if (filterTab === "memfs" && !it.inMemfs) continue;
        if (filterTab === "edited" && !it.inResmod && !it.memfsEdited) continue;
        if (q) {
          var hay = (it.path + " " + (it.resmodPath || "") + " " + (it.memfsPath || "")).toLowerCase();
          if (hay.indexOf(q) === -1) continue;
        }
        matched.push(it);
      }

      if (elCnt) elCnt.textContent = T("Найдено: ", "Found: ") + matched.length;
      if (!matched.length) {
        elList.innerHTML = '<div class="azmn-empty">' + esc(T("Файлы не найдены", "No matching files")) + "</div>";
        return;
      }

      var maxShow = Math.min(matched.length, 300);
      var html = "";
      for (var j = 0; j < maxShow; j++) {
        var m = matched[j];
        var isCur = curNorm && m.path.toLowerCase() === curNorm;
        var sub = m.inResmod ? m.resmodPath : (m.memfsPath || m.path);
        html +=
          '<button type="button" class="azmn-picker-row' + (isCur ? " is-sel" : "") + '" data-p-pick="' + esc(m.path) + '">' +
            (isTex ? ('<canvas class="azmn-picker-thumb" width="38" height="28" data-insp-tex="' + esc(m.path) + '"></canvas>') : "") +
            '<div class="azmn-picker-info">' +
              '<div class="azmn-picker-name">' + esc(m.path) + "</div>" +
              (sub !== m.path ? ('<div class="azmn-picker-sub">' + esc(sub) + "</div>") : "") +
            "</div>" +
            renderSourceBadgesHtml({
              clean: m.path,
              inResmod: m.inResmod,
              resmodPath: m.resmodPath,
              inMemfs: m.inMemfs,
              memfsPath: m.memfsPath,
              memfsEdited: m.memfsEdited
            }) +
          "</button>";
      }
      if (matched.length > maxShow) {
        html += '<div class="azmn-mini-dim" style="padding:6px 8px">' + esc(T("Уточни запрос — показано " + maxShow + " из " + matched.length, "Refine search — showing " + maxShow + " of " + matched.length)) + "</div>";
      }
      elList.innerHTML = html;
      if (isTex && opts.assetStore) {
        drawTextureThumbsFor(elList, opts.assetStore);
      }
    }

    backdrop.addEventListener("click", function (ev) {
      if (ev.target === backdrop) { close(); return; }
      var t = ev.target;
      if (!t || !t.closest) return;
      if (t.closest("[data-p-close]")) { close(); return; }
      var tabBtn = t.closest("[data-p-tab]");
      if (tabBtn) {
        filterTab = tabBtn.getAttribute("data-p-tab") || "all";
        var tabs = backdrop.querySelectorAll("[data-p-tab]");
        for (var i = 0; i < tabs.length; i++) {
          tabs[i].classList.toggle("active", tabs[i].getAttribute("data-p-tab") === filterTab);
        }
        renderList();
        return;
      }
      var pickBtn = t.closest("[data-p-pick]");
      if (pickBtn) {
        var val = pickBtn.getAttribute("data-p-pick");
        close();
        if (typeof opts.onPick === "function") opts.onPick(val);
      }
    });

    if (qInp) {
      qInp.addEventListener("input", function () {
        query = qInp.value || "";
        renderList();
      });
      qInp.focus();
    }
    renderList();
    document.addEventListener("keydown", onKey, true);
  }

  function drawTextureThumbsFor(elContainer, assetStore) {
    if (!assetStore || !elContainer) return;
    var canvases = elContainer.querySelectorAll("canvas[data-insp-tex]");
    for (var i = 0; i < canvases.length; i++) {
      var cv = canvases[i];
      var rel = cv.getAttribute("data-insp-tex");
      var tex = assetStore.getTexture(rel);
      var c2d = cv.getContext("2d");
      c2d.clearRect(0, 0, cv.width, cv.height);
      c2d.fillStyle = "#0a0f1c";
      c2d.fillRect(0, 0, cv.width, cv.height);
      if (tex && tex.ready && tex.canvas) {
        var sc = Math.min((cv.width - 4) / Math.max(1, tex.width), (cv.height - 4) / Math.max(1, tex.height));
        var dw = tex.width * sc, dh = tex.height * sc;
        c2d.drawImage(tex.canvas, (cv.width - dw) * 0.5, (cv.height - dh) * 0.5, dw, dh);
      }
    }
  }

  var ANIM_STATES = [
    { key: "passive",  ru: "Покой",   en: "Passive" },
    { key: "active",   ru: "Актив",   en: "Active" },
    { key: "disabled", ru: "Выкл",    en: "Disabled" },
    { key: "blocked",  ru: "Блок",    en: "Blocked" }
  ];

  var NEUTRAL_ANIM = {
    colorPassive: [1, 1, 1, 1], colorActive: [1, 1, 1, 1], colorDisabled: [1, 1, 1, 1], colorBlocked: [1, 1, 1, 1],
    scalePassive: [1, 1], scaleActive: [1, 1], scaleDisabled: [1, 1], scaleBlocked: [1, 1]
  };

  function animColorOf(anim, idx) {
    if (!anim) return [1, 1, 1, 1];
    return idx === 0 ? anim.colorPassive : idx === 1 ? anim.colorActive : idx === 2 ? anim.colorDisabled : anim.colorBlocked;
  }

  function animScaleOf(anim, idx) {
    if (!anim) return [1, 1];
    return idx === 0 ? anim.scalePassive : idx === 1 ? anim.scaleActive : idx === 2 ? anim.scaleDisabled : anim.scaleBlocked;
  }

  function createInspector(elContainer, callbacks) {
    callbacks = callbacks || {};
    var groupOpen = {
      geometry: true,
      behavior: true,
      style: true,
      script: false
    };
    var catalogCache = null;
    var dlPrefix = "azmn-dl-" + Math.random().toString(36).slice(2, 8) + "-";
    var currentCtx = null;

    function getCatalog(assetStore, force) {
      if (!catalogCache || force) catalogCache = collectAssetLists(assetStore);
      return catalogCache;
    }

    function ensureDatalists(assetStore) {
      return renderDatalistsHtml(dlPrefix, getCatalog(assetStore, false));
    }

    function getBlockSlice(doc, span) {
      if (!doc || !doc.rawText || !span) return "";
      if (span.innerBegin == null || span.innerEnd == null) return "";
      return doc.rawText.slice(span.innerBegin, span.innerEnd);
    }

    function render(state) {
      currentCtx = state;
      var doc = state.doc;
      var sel = state.selected;
      var selCount = state.selectionCount || 0;
      var editable = !!state.editable;
      var assetStore = state.assetStore;
      var cfg = (assetStore && assetStore.getMenuCfg()) || P().defaultMenuCfg();

      if (!doc) {
        elContainer.innerHTML = '<div class="azmn-empty">' + esc(T("Скрипт не загружен", "No script loaded")) + "</div>";
        return;
      }

      var scrollTop = elContainer.scrollTop;

      var isHeader = !sel || sel.type === "header";
      var item = isHeader ? doc.header : E().getItemByRef(doc, sel);
      if (!item) {
        isHeader = true;
        item = doc.header;
      }

      var span = item && item.src ? item.src : null;
      var blockTxt = getBlockSlice(doc, span);
      var disAttr = editable && span ? "" : " disabled";

      function propOf(keyPath) {
        return E().findBlockProp(blockTxt, keyPath);
      }

      function groupStart(id, title) {
        var open = groupOpen[id] !== false;
        return '<div class="azmn-ig" data-ig="' + id + '">' +
          '<button type="button" class="azmn-ig-h" data-insp-grp="' + id + '">' +
            '<span class="azmn-ig-caret">' + (open ? "▾" : "▸") + "</span>" +
            '<span>' + esc(title) + "</span>" +
          "</button>" +
          '<div class="azmn-ig-body' + (open ? "" : " hidden") + '">';
      }
      function groupEnd() { return "</div></div>"; }

      function rowWrap(label, keyPath, bodyHtml, extraCls) {
        var present = keyPath ? propOf(keyPath).found : false;
        var canRemove = editable && span && keyPath && present;
        return '<div class="azmn-ir' + (extraCls ? (" " + extraCls) : "") + '">' +
          '<div class="azmn-ir-k' + (present || !keyPath ? " is-set" : "") + '" title="' + esc(keyPath || label) + '">' +
            '<span>' + esc(label) + "</span>" +
            (canRemove ? '<button type="button" class="azmn-ir-rm" data-insp-rm="' + esc(keyPath) + '" title="' + esc(T("Удалить ключ из блока", "Remove key from block")) + '">×</button>' : "") +
          "</div>" +
          '<div class="azmn-ir-v">' + bodyHtml + "</div>" +
        "</div>";
      }

      function strField(label, keyPath, opts) {
        opts = opts || {};
        var p = propOf(keyPath);
        var val = p.found ? p.value : (opts.def || "");
        var listAttr = opts.list ? (' list="' + dlPrefix + opts.list + '"') : "";
        var popBtn = (opts.textModal && editable && span)
          ? '<button type="button" class="azmn-icon-btn" data-insp-txtedit="' + esc(keyPath) + '" data-insp-txtlbl="' + esc(label) + '" title="' + esc(T("Открыть окно редактора текста", "Open text editor window")) + '">✎</button>'
          : "";
        var inner;
        if (opts.multiline) {
          var rows = Math.max(2, Math.min(8, val.split("\n").length + 1));
          inner = '<div class="azmn-str-row is-ta">' +
            '<textarea class="azmn-inp azmn-ta" rows="' + rows + '" data-insp-str="' + esc(keyPath) + '"' + disAttr + '>' + esc(val) + "</textarea>" +
            popBtn +
          "</div>";
        } else if (popBtn) {
          inner = '<div class="azmn-asset-row">' +
            '<input type="text" class="azmn-inp" value="' + esc(val) + '" data-insp-str="' + esc(keyPath) + '"' + listAttr + disAttr + ' spellcheck="false">' +
            popBtn +
          "</div>";
        } else {
          inner = '<input type="text" class="azmn-inp" value="' + esc(val) + '" data-insp-str="' + esc(keyPath) + '"' + listAttr + disAttr + ' spellcheck="false">';
        }
        return rowWrap(label, keyPath, inner);
      }

      function numVecField(label, keyPath, count, step, defaults, liveVals, decimals) {
        var p = propOf(keyPath);
        var vals = liveVals ? liveVals.slice(0, count) : parseFloatsFromRaw(p.found ? p.value : "", count, defaults);
        var dec = decimals != null ? decimals : (step >= 1 ? 0 : 3);
        var cells = '<div class="azmn-vec azmn-vec-' + count + '">';
        var tags = count === 2 ? ["X", "Y"] : (count === 3 ? ["X", "Y", "Z"] : []);
        for (var i = 0; i < count; i++) {
          cells += '<label class="azmn-num-cell">' +
            (tags[i] ? '<span class="azmn-num-tag">' + tags[i] + "</span>" : "") +
            '<input type="number" class="azmn-inp azmn-num" step="' + step + '" value="' + esc(fmt(vals[i], dec)) + '"' +
              ' data-insp-vec="' + esc(keyPath) + '" data-insp-vi="' + i + '" data-insp-vc="' + count + '" data-insp-vd="' + dec + '"' + disAttr + ">" +
          "</label>";
        }
        cells += "</div>";
        return rowWrap(label, keyPath, cells);
      }

      function posField(type, idx, x, y) {
        var isOffs = (type === "image" && item && item.hasOffs);
        var key = isOffs ? "$offs" : "$pos";
        var vals = isOffs ? [item.offsX, item.offsY] : [x, y];
        var cells = '<div class="azmn-vec azmn-vec-2">' +
          '<label class="azmn-num-cell"><span class="azmn-num-tag">X</span>' +
            '<input type="number" class="azmn-inp azmn-num" step="1" value="' + esc(fmt(vals[0], 1)) + '" data-insp-pos="0" data-insp-pos-key="' + key + '"' + disAttr + "></label>" +
          '<label class="azmn-num-cell"><span class="azmn-num-tag">Y</span>' +
            '<input type="number" class="azmn-inp azmn-num" step="1" value="' + esc(fmt(vals[1], 1)) + '" data-insp-pos="1" data-insp-pos-key="' + key + '"' + disAttr + "></label>" +
        "</div>";
        if (type === "image" && editable && span) {
          if (isOffs) {
            cells += '<div class="azmn-sub-row"><span class="azmn-mini-dim">abs ' + fmt(x, 0) + ", " + fmt(y, 0) + '</span>' +
              '<button type="button" class="azmn-mini-btn" data-insp-act="offs-to-pos">' + esc(T("→ $pos", "→ $pos")) + "</button></div>";
          } else if (idx > 0) {
            cells += '<div class="azmn-sub-row"><button type="button" class="azmn-mini-btn" data-insp-act="pos-to-offs">' + esc(T("→ $offs от пред.", "→ $offs rel")) + "</button></div>";
          }
        }
        return rowWrap(isOffs ? T("Смещ. ($offs)", "Offset ($offs)") : T("Позиция", "Position"), key, cells);
      }

      function intField(label, keyPath, def, minVal) {
        var p = propOf(keyPath);
        var v = p.found && p.value !== "" ? parseInt(p.value, 10) : def;
        if (!isFinite(v)) v = def;
        var minAttr = minVal != null ? (' min="' + minVal + '"') : "";
        return rowWrap(label, keyPath,
          '<input type="number" class="azmn-inp azmn-num" step="1"' + minAttr + ' value="' + v + '" data-insp-int="' + esc(keyPath) + '" data-insp-min="' + (minVal != null ? minVal : "") + '"' + disAttr + ">");
      }

      function boolField(label, keyPath, def) {
        var p = propOf(keyPath);
        var checked = def;
        if (p.found) {
          if (!p.value) checked = true;
          else {
            var n = parseFloat(p.value);
            checked = isFinite(n) ? (n !== 0) : (p.value.charAt(0).toLowerCase() === "t");
          }
        }
        return rowWrap(label, keyPath,
          '<label class="azmn-chk-wrap"><input type="checkbox" data-insp-bool="' + esc(keyPath) + '"' + (checked ? " checked" : "") + disAttr + '><span>' + (checked ? "1" : "0") + "</span></label>");
      }

      function choiceField(label, keyPath, opts, defVal) {
        var p = propOf(keyPath);
        var cur = p.found ? p.value : defVal;
        var h = '<div class="azmn-choice">';
        for (var i = 0; i < opts.length; i++) {
          var o = opts[i];
          var act = cur === o.val;
          h += '<button type="button" class="azmn-choice-btn' + (act ? " active" : "") + '"' +
            ' data-insp-choice="' + esc(keyPath) + '" data-insp-val="' + esc(o.val) + '"' + disAttr + '>' + esc(o.lbl) + "</button>";
        }
        h += "</div>";
        return rowWrap(label, keyPath, h);
      }

      function colorField(label, keyPath, defRgba) {
        var p = propOf(keyPath);
        var rgba = parseFloatsFromRaw(p.found ? p.value : "", 4, defRgba || [1, 1, 1, 1]);
        var hex = rgbaToHex(rgba);
        var h = '<div class="azmn-col-row">' +
          '<input type="color" class="azmn-col-pick" value="' + hex + '" data-insp-col="' + esc(keyPath) + '"' + disAttr + ">" +
          '<label class="azmn-num-cell azmn-col-a"><span class="azmn-num-tag">A</span>' +
            '<input type="number" class="azmn-inp azmn-num" min="0" max="1" step="0.05" value="' + esc(fmt(rgba[3], 2)) + '" data-insp-cola="' + esc(keyPath) + '"' + disAttr + "></label>" +
          '<span class="azmn-mini-dim">' + rgba.map(function (c) { return fmt(c, 2); }).join(" ") + "</span>" +
        "</div>";
        return rowWrap(label, keyPath, h);
      }

      function fontField(label, keyPath) {
        var p = propOf(keyPath);
        var cur = p.found && p.value ? p.value : "default";
        var fonts = (cfg && cfg.fonts) ? cfg.fonts : [];
        var foundInCfg = false;
        var h = '<select class="azmn-inp azmn-sel" data-insp-select="' + esc(keyPath) + '"' + disAttr + ">";
        for (var i = 0; i < fonts.length; i++) {
          var f = fonts[i];
          if (f.id === cur) foundInCfg = true;
          h += '<option value="' + esc(f.id) + '"' + (f.id === cur ? " selected" : "") + ">" + esc(f.id + " (" + P().baseName(f.fontfile) + ")") + "</option>";
        }
        if (!foundInCfg) {
          h += '<option value="' + esc(cur) + '" selected>' + esc(cur) + "</option>";
        }
        h += "</select>";
        return rowWrap(label, keyPath, h);
      }

      function textureField(label, keyPath) {
        var p = propOf(keyPath);
        var val = p.found ? p.value : "";
        var clean = P().normRel(val);
        var meta = (clean && assetStore && typeof assetStore.resolveAssetMeta === "function")
          ? assetStore.resolveAssetMeta(clean)
          : null;
        var h = '<div class="azmn-asset-row">' +
          '<input type="text" class="azmn-inp" value="' + esc(val) + '" data-insp-str="' + esc(keyPath) + '" list="' + dlPrefix + 'tex"' + disAttr + ' spellcheck="false">' +
          (editable && span ? '<button type="button" class="azmn-icon-btn" data-insp-pick="' + esc(keyPath) + '" data-pick-kind="tex" data-pick-lbl="' + esc(label) + '" title="' + esc(T("Поиск в MEMFS и resmod/", "Browse MEMFS & resmod/")) + '">⌕</button>' : "") +
          (clean ? '<button type="button" class="azmn-icon-btn" data-open-asset="' + esc(clean) + '" title="' + esc(T("Открыть текстуру", "Open texture")) + '">↗</button>' : "") +
        "</div>";
        if (clean) {
          h += '<div class="azmn-tex-prev"><canvas class="azmn-tex-thumb" width="64" height="44" data-insp-tex="' + esc(clean) + '"></canvas>' +
            '<div class="azmn-tex-meta">' +
              '<span class="azmn-mini-dim" title="' + esc(clean) + '">' + esc(P().baseName(clean)) + "</span>" +
              renderSourceBadgesHtml(meta) +
            "</div></div>";
        }
        return rowWrap(label, keyPath, h);
      }

      function assetLinkField(label, keyPath, listId, tag) {
        var p = propOf(keyPath);
        var val = p.found ? p.value : "";
        var clean = P().normRel(val);
        var meta = (clean && assetStore && typeof assetStore.resolveAssetMeta === "function")
          ? assetStore.resolveAssetMeta(clean)
          : null;
        var h = '<div class="azmn-asset-row">' +
          '<input type="text" class="azmn-inp" value="' + esc(val) + '" data-insp-str="' + esc(keyPath) + '" list="' + dlPrefix + listId + '"' + disAttr + ' spellcheck="false">' +
          (editable && span && listId ? '<button type="button" class="azmn-icon-btn" data-insp-pick="' + esc(keyPath) + '" data-pick-kind="' + esc(listId) + '" data-pick-lbl="' + esc(label) + '" title="' + esc(T("Поиск в MEMFS и resmod/", "Browse MEMFS & resmod/")) + '">⌕</button>' : "") +
          (clean ? '<button type="button" class="azmn-icon-btn" data-open-asset="' + esc(clean) + '" title="' + esc(T("Открыть файл", "Open file")) + '">↗</button>' : "") +
        "</div>";
        if (clean && meta) {
          h += '<div class="azmn-sub-row">' + renderSourceBadgesHtml(meta) + "</div>";
        }
        return rowWrap(label, keyPath, h);
      }

      function menuLinkField(label, keyPath) {
        var p = propOf(keyPath);
        var val = p.found ? p.value : "";
        var h = '<div class="azmn-asset-row">' +
          '<input type="text" class="azmn-inp" value="' + esc(val) + '" data-insp-str="' + esc(keyPath) + '" list="' + dlPrefix + 'mid"' + disAttr + ' spellcheck="false">' +
          (val ? '<button type="button" class="azmn-icon-btn" data-open-menuid="' + esc(val) + '" title="' + esc(T("Перейти в меню", "Open target menu")) + '">→</button>' : "") +
        "</div>";
        return rowWrap(label, keyPath, h);
      }

      function stringListField(label, blockKey, itemKey, keepKey, listId) {
        var p = propOf(blockKey);
        var inner = p.found ? p.value : "";
        var entries = [];
        if (inner) {
          var rest = inner;
          var guard = 0;
          while (rest.length && guard++ < 200) {
            var it = E().findBlockProp(rest, itemKey);
            if (!it.found) break;
            entries.push(it.value);
            rest = rest.slice(it.end);
          }
        }
        var kept = keepKey ? E().findBlockProp(inner, keepKey) : { found: false };
        var keepVal = kept.found ? kept.value : "";
        var listAttr = listId ? (' list="' + dlPrefix + listId + '"') : "";

        var h = '<div class="azmn-slist" data-slist-block="' + esc(blockKey) + '" data-slist-item="' + esc(itemKey) + '" data-slist-keep="' + esc(keepKey || "") + '" data-slist-keepv="' + esc(keepVal) + '">';
        for (var i = 0; i < entries.length; i++) {
          h += '<div class="azmn-slist-row">' +
            '<input type="text" class="azmn-inp" value="' + esc(entries[i]) + '" data-slist-idx="' + i + '"' + listAttr + disAttr + ' spellcheck="false">' +
            (editable && span ? '<button type="button" class="azmn-icon-btn" data-slist-del="' + i + '" title="' + esc(T("Удалить", "Remove")) + '">×</button>' : "") +
          "</div>";
        }
        if (!entries.length) h += '<span class="azmn-mini-dim">' + esc(T("Пусто", "Empty")) + "</span>";
        if (editable && span) {
          h += '<button type="button" class="azmn-mini-btn" data-slist-add="1">+ ' + esc(T("Добавить", "Add")) + "</button>";
        }
        h += "</div>";
        return rowWrap(label, blockKey, h);
      }

      function animStyleBlock(title, blockKey, src) {
        var ownable = !!(src.colorsOwn || src.scalesOwn);
        var present = propOf(blockKey).found;
        var headHtml = '<div class="azmn-sub-row">';
        if (ownable && present) {
          headHtml += '<span class="azmn-tag-own">' + esc(T("Свой", "Own")) + "</span>";
          if (editable && span) {
            headHtml += '<button type="button" class="azmn-mini-btn" data-insp-rm="' + esc(blockKey) + '">' + esc(T("Сбросить", "Reset")) + "</button>";
          }
        } else {
          headHtml += '<span class="azmn-tag-inh">' + esc(T("Наследуется", "Inherited")) + "</span>";
          if (ownable && editable && span) {
            headHtml += '<button type="button" class="azmn-mini-btn" data-insp-override="' + esc(blockKey) + '"' +
              ' data-ov-col="' + (src.colorsOwn ? "1" : "0") + '" data-ov-scl="' + (src.scalesOwn ? "1" : "0") + '">' +
              esc(T("Переопределить", "Override")) + "</button>";
          }
        }
        headHtml += "</div>";
        if (src.from) headHtml += '<div class="azmn-mini-dim">' + esc(src.from) + "</div>";

        var out = rowWrap(title, null, headHtml);
        for (var s = 0; s < 4; s++) {
          var stMeta = ANIM_STATES[s];
          var cells = '<div class="azmn-anim-row">';
          if (src.colors) {
            var ck = blockKey + "/$color_" + stMeta.key;
            var cp = propOf(ck);
            var defC = animColorOf(src.colors, s);
            var rgba = (src.colorsOwn && cp.found) ? parseFloatsFromRaw(cp.value, 4, defC) : defC;
            var cDis = (editable && span && src.colorsOwn) ? "" : " disabled";
            cells += '<input type="color" class="azmn-col-pick" value="' + rgbaToHex(rgba) + '" data-insp-col="' + esc(ck) + '"' + cDis + ">";
            cells += '<input type="number" class="azmn-inp azmn-num azmn-col-a2" min="0" max="1" step="0.05" value="' + esc(fmt(rgba[3], 2)) + '" data-insp-cola="' + esc(ck) + '"' + cDis + ">";
          }
          if (src.scales) {
            var sk = blockKey + "/$scale_" + stMeta.key;
            var sp = propOf(sk);
            var defS = animScaleOf(src.scales, s);
            var scl = (src.scalesOwn && sp.found) ? parseFloatsFromRaw(sp.value, 2, defS) : defS;
            var sDis = (editable && span && src.scalesOwn) ? "" : " disabled";
            cells += '<input type="number" class="azmn-inp azmn-num" step="0.02" value="' + esc(fmt(scl[0], 3)) + '" data-insp-vec="' + esc(sk) + '" data-insp-vi="0" data-insp-vc="2" data-insp-vd="3"' + sDis + ">";
            cells += '<input type="number" class="azmn-inp azmn-num" step="0.02" value="' + esc(fmt(scl[1], 3)) + '" data-insp-vec="' + esc(sk) + '" data-insp-vi="1" data-insp-vc="2" data-insp-vd="3"' + sDis + ">";
          }
          cells += "</div>";
          out += rowWrap(T(stMeta.ru, stMeta.en), null, cells, "is-compact");
        }
        return out;
      }

      var H_ALIGN = [{ val: "left", lbl: "L" }, { val: "center", lbl: "C" }, { val: "right", lbl: "R" }];
      var V_ALIGN = [{ val: "top", lbl: "T" }, { val: "center", lbl: "C" }, { val: "bottom", lbl: "B" }];

      var html = ensureDatalists(assetStore);

      // Header bar of Inspector
      var ln = span ? span.line : 1;
      var typeBadge = isHeader ? "HEADER" : (sel.type.toUpperCase() + " #" + sel.index);
      var titleText = isHeader
        ? (doc.header.menuId || T("Заголовок меню", "Menu Header"))
        : (item.text ? item.text.split("\n")[0].slice(0, 32) : (item.id || P().baseName(item.texturePath || item.modelPath || "") || typeBadge));

      html +=
        '<div class="azmn-insp-head">' +
          '<div class="azmn-insp-htxt">' +
            '<div class="azmn-insp-type">' + esc(typeBadge) + (selCount > 1 ? (' · <span class="azmn-multi-tag">' + selCount + " " + esc(T("выбр.", "sel")) + "</span>") : "") + "</div>" +
            '<div class="azmn-insp-name">' + esc(titleText) + "</div>" +
          "</div>" +
          '<button type="button" class="azce-btn" data-jump-line="' + ln + '" title="' + esc(T("Перейти к строке в коде", "Jump to script line")) + '">L' + ln + "</button>" +
        "</div>";

      if (editable && !isHeader && span) {
        html +=
          '<div class="azmn-insp-acts">' +
            '<button type="button" class="azmn-mini-btn" data-insp-act="dup" title="' + esc(T("Дублировать (Ctrl+D)", "Duplicate (Ctrl+D)")) + '">' + esc(T("Дубль", "Dup")) + "</button>" +
            '<button type="button" class="azmn-mini-btn" data-insp-act="z-up" title="' + esc(T("Переместить выше в секции", "Move earlier in section")) + '">↑</button>' +
            '<button type="button" class="azmn-mini-btn" data-insp-act="z-down" title="' + esc(T("Переместить ниже в секции", "Move later in section")) + '">↓</button>' +
            '<button type="button" class="azmn-mini-btn is-danger" data-insp-act="del" title="' + esc(T("Удалить объект (Del)", "Delete object (Del)")) + '">' + esc(T("Удалить", "Delete")) + "</button>" +
          "</div>";
      }

      if (isHeader) {
        html += groupStart("behavior", T("Заголовок ($header)", "Header ($header)"));
        html += strField("$menu_id", "$menu_id", { def: doc.header.menuId });
        html += assetLinkField(T("Музыка", "Music"), "$music", "aud");
        html += strField(T("Подсказка по умолч.", "Empty help"), "$help_empty", { textModal: true });
        html += numVecField(T("Поз. подсказки", "Help pos"), "$help_pos", 2, 1, [320, 20], doc.header.hasHelpPos ? [doc.header.helpPosX, doc.header.helpPosY] : null, 1);
        html += strField("$delimiter", "$delimiter");
        html += stringListField(T("Открытые замки", "Enabled castles"), "$enabled_castles", "$item");
        html += stringListField(T("Страницы ($pages)", "Pages ($pages)"), "$pages", "$page");
        html += groupEnd();

        html += groupStart("style", T("Цвета подсказок ($help_colors)", "Help Colors"));
        html += colorField("help_start", "$help_colors/$help_start", doc.header.helpColors.helpStart);
        html += colorField("help_end", "$help_colors/$help_end", doc.header.helpColors.helpEnd);
        html += colorField("warn_start", "$help_colors/$warn_start", doc.header.helpColors.warnStart);
        html += colorField("warn_end", "$help_colors/$warn_end", doc.header.helpColors.warnEnd);
        html += groupEnd();
      } else if (sel.type === "button") {
        var b = item;
        var isMenuItem = !b.isTextButton && !b.isImageButton && !b.isHotkeyButton;

        html += groupStart("geometry", T("Геометрия", "Geometry"));
        html += posField("button", sel.index, b.x, b.y);
        html += numVecField(T("Размер", "Size"), "$rect_size", 2, 1, [0, 0], [b.width, b.height], 1);
        html += choiceField(T("Выравн. X", "H Align"), "$h_align", H_ALIGN, "center");
        html += choiceField(T("Выравн. Y", "V Align"), "$v_align", V_ALIGN, "center");
        if (isMenuItem) html += intField(T("Плитки доски", "Plank tiles"), "$plank_width", 3, 0);
        if (b.isImageButton) html += boolField(T("Отразить X", "Flip X"), "$horz_flip", false);
        if (b.isHotkeyButton || propOf("$caption").found) {
          html += numVecField(T("Смещ. подписи", "Caption offs"), "$caption/$offs", 2, 1, [0, 0], [b.captionOffsetX, b.captionOffsetY], 1);
          html += numVecField(T("Длина подписи", "Caption len"), "$caption/$rect_len", 1, 1, [0], [b.captionRectLength], 1);
        }
        if (isMenuItem) {
          html += numVecField(T("3D курсор поз.", "3D cursor pos"), "$cursor3d/$pos", 3, 0.05, [0, 0, -5], b.cursor3d.enabled ? [b.cursor3d.posX, b.cursor3d.posY, b.cursor3d.posZ] : null, 3);
          html += numVecField(T("3D курсор угол", "3D cursor rot"), "$cursor3d/$orient", 3, 0.02, [0, 0, 0], b.cursor3d.enabled ? [b.cursor3d.orientX, b.cursor3d.orientY, b.cursor3d.orientZ] : null, 3);
        }
        html += groupEnd();

        html += groupStart("behavior", T("Поведение", "Behavior"));
        html += strField("ID", "$id");
        if (!b.isImageButton) html += strField(T("Текст", "Text"), "$text", { textModal: true });
        if (b.isHotkeyButton || propOf("$caption").found) html += strField(T("Подпись", "Caption"), "$caption/$text", { textModal: true });
        html += strField(T("Подсказка", "Help"), "$help", { textModal: true });
        html += strField(T("Предупрежд.", "Warning"), "$warning", { textModal: true });
        if (b.isHotkeyButton || propOf("$lock").found) html += strField("$lock", "$lock", { textModal: true });
        if (b.isHotkeyButton) html += strField("$help_key", "$help_key", { textModal: true });
        if (isMenuItem || propOf("$sub_menu").found) html += menuLinkField("$sub_menu", "$sub_menu");
        if (b.isTextButton || propOf("$box_menu").found) html += menuLinkField("$box_menu", "$box_menu");
        if (propOf("$reg_menu").found) html += menuLinkField("$reg_menu", "$reg_menu");
        html += boolField("$unreg_enabled", "$unreg_enabled", true);
        if (!isMenuItem) html += boolField("$keyctrl_button", "$keyctrl_button", false);
        html += groupEnd();

        html += groupStart("style", T("Стиль", "Style"));
        if (b.isImageButton) {
          html += textureField(T("Картинка", "Enabled img"), "$img_enabled");
          html += textureField(T("Выкл. карт.", "Disabled img"), "$img_disabled");
          html += animStyleBlock(T("Анимация", "Animation"), "$item_anim", {
            colors: NEUTRAL_ANIM, scales: NEUTRAL_ANIM, colorsOwn: true, scalesOwn: true,
            from: T("По умолч. без анимации", "Default neutral")
          });
        } else {
          html += animStyleBlock(T("Анимация", "Animation"), "$item_anim", {
            colors: isMenuItem ? cfg.itemAnim.anim : cfg.ctrlAnim.anim,
            scales: isMenuItem ? cfg.itemAnim.anim : cfg.ctrlAnim.anim,
            colorsOwn: false, scalesOwn: false,
            from: isMenuItem ? "menu_cfg > $item_anim" : "menu_cfg > $ctrl_anim"
          });
        }
        html += groupEnd();
      } else if (sel.type === "image") {
        html += groupStart("geometry", T("Геометрия", "Geometry"));
        html += posField("image", sel.index, item.x, item.y);
        html += numVecField(T("Размер", "Size"), "$size", 2, 1, [0, 0], [item.width, item.height], 1);
        html += intField(T("Повтор X", "Repeat X"), "$horz_rept", 1, 1);
        html += intField(T("Повтор Y", "Repeat Y"), "$vert_rept", 1, 1);
        html += boolField(T("Отразить X", "Flip X"), "$horz_flip", false);
        html += boolField(T("Отразить Y", "Flip Y"), "$vert_flip", false);
        html += groupEnd();

        html += groupStart("behavior", T("Поведение", "Behavior"));
        html += boolField("$unreg_only", "$unreg_only", false);
        html += groupEnd();

        html += groupStart("style", T("Стиль", "Style"));
        html += textureField(T("Текстура", "Texture"), "$texture");
        html += groupEnd();
      } else if (sel.type === "anim") {
        html += groupStart("geometry", T("Геометрия", "Geometry"));
        html += posField("anim", sel.index, item.x, item.y);
        html += numVecField(T("Размер", "Size"), "$size", 2, 1, [0, 0], [item.width, item.height], 1);
        html += groupEnd();

        html += groupStart("behavior", T("Поведение", "Behavior"));
        html += numVecField("FPS", "$frames/$fps", 1, 0.5, [10], [item.fps], 2);
        html += boolField("$unreg_only", "$unreg_only", false);
        html += groupEnd();

        html += groupStart("style", T("Кадры ($frames)", "Frames ($frames)"));
        html += stringListField(T("Текстуры", "Textures"), "$frames", "$texture", "$fps", "tex");
        html += groupEnd();
      } else if (sel.type === "static") {
        html += groupStart("geometry", T("Геометрия", "Geometry"));
        html += posField("static", sel.index, item.x, item.y);
        html += numVecField(T("Масштаб", "Scale"), "$font_scale", 2, 0.02, [1, 1], [item.fontScaleX, item.fontScaleY], 3);
        html += choiceField(T("Выравн.", "Align"), "$align", H_ALIGN, "left");
        html += numVecField(T("Межстроч.", "Line step"), "$line_height", 1, 1, [-16], [item.lineHeight], 1);
        html += groupEnd();

        html += groupStart("behavior", T("Текст", "Text"));
        html += strField(T("Содержимое", "Content"), "$text", { multiline: true, textModal: true });
        html += boolField("$unreg_only", "$unreg_only", false);
        html += groupEnd();

        html += groupStart("style", T("Стиль", "Style"));
        html += fontField(T("Шрифт", "Font"), "$font_id");
        html += colorField(T("Цвет", "Color"), "$font_color", [item.colorR, item.colorG, item.colorB, item.colorA]);
        html += groupEnd();
      } else if (sel.type === "list") {
        html += groupStart("geometry", T("Геометрия", "Geometry"));
        html += posField("list", sel.index, item.x, item.y);
        html += numVecField(T("Размер", "Size"), "$rect_size", 2, 1, [160, 32], [item.width, item.height], 1);
        html += choiceField(T("Выравн. X", "H Align"), "$h_align", H_ALIGN, "center");
        html += choiceField(T("Выравн. Y", "V Align"), "$v_align", V_ALIGN, "center");
        html += numVecField(T("Смещ. подписи", "Caption offs"), "$caption/$offs", 2, 1, [0, 0], [item.captionOffsetX, item.captionOffsetY], 1);
        html += numVecField(T("Длина подписи", "Caption len"), "$caption/$rect_len", 1, 1, [0], [item.captionRectLength], 1);
        html += groupEnd();

        html += groupStart("behavior", T("Поведение", "Behavior"));
        html += strField("ID", "$id");
        html += strField(T("Подпись", "Caption"), "$caption/$text", { textModal: true });
        html += strField(T("Подсказка", "Help"), "$help", { textModal: true });
        html += strField(T("Предупрежд.", "Warning"), "$warning", { textModal: true });
        if (propOf("$lock").found) html += strField("$lock", "$lock", { textModal: true });
        html += boolField("$unreg_enabled", "$unreg_enabled", true);
        if (item.id !== "ID_MODE_LIST") {
          html += stringListField(T("Пункты ($items)", "Items ($items)"), "$items", "$text");
        }
        html += groupEnd();
      } else if (sel.type === "slider") {
        html += groupStart("geometry", T("Геометрия", "Geometry"));
        html += posField("slider", sel.index, item.x, item.y);
        html += numVecField(T("Размер", "Size"), "$rect_size", 2, 1, [160, 32], [item.width, item.height], 1);
        html += choiceField(T("Выравн. X", "H Align"), "$h_align", H_ALIGN, "center");
        html += choiceField(T("Выравн. Y", "V Align"), "$v_align", V_ALIGN, "center");
        html += numVecField(T("Отступы", "Margin"), "$margin", 2, 1, [0, 0], [item.marginLeft, item.marginRight], 1);
        html += numVecField(T("Смещ. подписи", "Caption offs"), "$caption/$offs", 2, 1, [0, 0], [item.captionOffsetX, item.captionOffsetY], 1);
        html += numVecField(T("Длина подписи", "Caption len"), "$caption/$rect_len", 1, 1, [0], [item.captionRectLength], 1);
        html += groupEnd();

        html += groupStart("behavior", T("Поведение", "Behavior"));
        html += strField("ID", "$id");
        html += strField(T("Подпись", "Caption"), "$caption/$text", { textModal: true });
        html += strField(T("Подсказка", "Help"), "$help", { textModal: true });
        html += strField(T("Предупрежд.", "Warning"), "$warning", { textModal: true });
        html += boolField("$unreg_enabled", "$unreg_enabled", true);
        html += numVecField(T("Диапазон", "Range"), "$range", 2, 0.05, [0, 1], [item.rangeMin, item.rangeMax], 3);
        html += groupEnd();
      } else if (sel.type === "model") {
        html += groupStart("geometry", T("3D Трансформация", "3D Transform"));
        html += numVecField(T("Позиция", "Position"), "$pos", 3, 0.1, [0, 0, -10], [item.posX, item.posY, item.posZ], 3);
        html += numVecField(T("Вращение", "Rotate"), "$rotate", 3, 0.05, [0, 0, 0], [item.rotateX, item.rotateY, item.rotateZ], 3);
        html += groupEnd();

        html += groupStart("behavior", T("Анимация", "Animation"));
        html += numVecField("$anim_range", "$anim_range", 2, 1, [0, 0], item.hasAnimRange ? [item.animRangeStart, item.animRangeEnd] : null, 0);
        html += numVecField("$anim_fps", "$anim_fps", 1, 0.5, [0], [item.animFps], 2);
        if (item.hasAnimRange && Math.abs(item.animFps || 0) <= 1e-6) {
          html += '<div class="azmn-warn-note">' + esc(T("В игре анимация не запустится при $anim_fps = 0", "In game, animation stays frozen when $anim_fps = 0")) + "</div>";
        }
        html += numVecField("$frame", "$frame", 1, 1, [0], [item.frame || 0], 2);
        html += numVecField(T("Ось качания", "Swing axis"), "$axis", 3, 0.05, [0, 1, 0], item.hasAxis ? [item.axisX, item.axisY, item.axisZ] : null, 3);
        html += numVecField("$aspeed", "$aspeed", 1, 0.05, [1], [item.aspeed], 3);
        html += numVecField("$aamp", "$aamp", 1, 0.05, [1], [item.aamp], 3);
        html += groupEnd();

        html += groupStart("style", T("Ресурсы", "Assets"));
        html += assetLinkField(T("Модель", "Model"), "$model", "mmd");
        html += textureField(T("Текстура", "Texture"), "$tex");
        html += groupEnd();
      } else if (sel.type === "castle") {
        var cb = item;
        html += groupStart("geometry", T("Геометрия", "Geometry"));
        html += posField("castle", sel.index, cb.pos[0], cb.pos[1]);
        html += numVecField(T("Размер карт.", "Img size"), "$img_size", 2, 1, [128, 128], cb.imgSize, 1);
        html += numVecField(T("Область", "Hit rect"), "$rect_size", 2, 1, [100, 100], cb.rectSize, 1);
        html += choiceField(T("Выравн. X", "H Align"), "$h_align", H_ALIGN, "center");
        html += choiceField(T("Выравн. Y", "V Align"), "$v_align", V_ALIGN, "center");
        html += numVecField("$door_offs", "$door_offs", 2, 1, [0, 0], cb.doorOffs, 1);
        html += numVecField("$door_size", "$door_size", 2, 1, [0, 0], cb.doorSize, 1);
        html += numVecField("$active_door_scale", "$active_door_scale", 2, 0.02, [1, 1], cb.activeDoorScale, 3);
        html += numVecField("$inactive_door_scale", "$inactive_door_scale", 2, 0.02, [1, 1], cb.inactiveDoorScale, 3);
        html += numVecField("$blocked_offs", "$blocked_offs", 2, 1, [0, 0], cb.blockedOffs, 1);
        html += groupEnd();

        html += groupStart("behavior", T("Поведение", "Behavior"));
        html += strField("ID", "$id");
        html += strField("$group", "$group");
        html += assetLinkField("$start_level", "$start_level", "lvl");
        html += assetLinkField("$demo_level", "$demo_level", "lvl");
        html += menuLinkField("$unable_menu", "$unable_menu");
        html += menuLinkField("$reg_menu", "$reg_menu");
        html += strField("$help", "$help", { textModal: true });
        html += strField("$help_demo", "$help_demo", { textModal: true });
        html += strField("$start_play", "$start_play", { textModal: true });
        html += strField("$start_demo", "$start_demo", { textModal: true });
        html += strField("$warning", "$warning", { textModal: true });
        html += strField("$lock", "$lock", { textModal: true });
        html += boolField("$unreg_enabled", "$unreg_enabled", false);
        html += groupEnd();

        html += groupStart("style", T("Стиль и тропа", "Style & Road"));
        html += textureField("$img_enabled", "$img_enabled");
        html += textureField("$img_disabled", "$img_disabled");
        html += textureField("$img_blocked", "$img_blocked");
        html += animStyleBlock(T("Масштаб замка", "Castle scale"), "$item_anim", {
          colors: {
            colorPassive: cfg.ctrlCastleAnim.colorPassive,
            colorActive: cfg.ctrlCastleAnim.colorActive,
            colorDisabled: cfg.ctrlCastleAnim.colorDisabled,
            colorBlocked: cfg.ctrlCastleAnim.colorBlocked
          },
          scales: NEUTRAL_ANIM,
          colorsOwn: false,
          scalesOwn: true,
          from: "menu_cfg > $ctrl_castle_anim"
        });
        html += intField("$part_count", "$part_count", cb.partCount, 0);
        html += numVecField("$part_radius", "$part_radius", 2, 1, [40, 15], cb.partRadius, 1);
        html += numVecField("$part_disp", "$part_disp", 1, 0.5, [0], [cb.partDisp], 2);
        html += strField(T("Тропа текст", "Road text"), "$text_castle/$text", { multiline: true, textModal: true });
        html += fontField(T("Шрифт тропы", "Road font"), "$text_castle/$font_id");
        html += numVecField(T("Поз. тропы", "Road pos"), "$text_castle/$pos", 2, 1, [0, 0], cb.textCastle.pos, 1);
        html += numVecField(T("Масштаб тропы", "Road scale"), "$text_castle/$font_scale", 2, 0.02, [1, 1], cb.textCastle.fontScale, 3);
        html += colorField(T("Цвет тропы", "Road color"), "$text_castle/$font_color", cb.textCastle.fontColor);
        html += numVecField(T("Шаг тропы", "Road step"), "$text_castle/$line_height", 1, 1, [0], [cb.textCastle.lineHeight], 1);
        html += groupEnd();
      } else if (sel.type === "table") {
        html += groupStart("geometry", T("Таблица", "Table"));
        html += strField("ID", "$id");
        html += posField("table", sel.index, item.x, item.y);
        html += intField("$rows", "$rows", item.rows, 1);
        html += numVecField("$row_height", "$row_height", 1, 1, [24], [item.rowHeight], 1);
        html += groupEnd();
      }

      // Inline script snippet group
      if (span) {
        var snip = E().extractScriptSnippet(doc.rawText, span);
        if (snip && snip.lines.length) {
          html += groupStart("script", T("Скрипт (L" + snip.firstLine + "–L" + snip.lastLine + ")", "Script (L" + snip.firstLine + "–L" + snip.lastLine + ")"));
          html += '<div class="azmn-sc-box">';
          for (var si = 0; si < snip.lines.length; si++) {
            var lineNo = snip.firstLine + si;
            html += '<div class="azmn-sc-line" data-jump-line="' + lineNo + '">' +
              '<span class="azmn-sc-ln">' + lineNo + "</span>" +
              '<code class="azmn-sc-code">' + highlightScriptLine(snip.lines[si]) + "</code>" +
            "</div>";
          }
          html += "</div>";
          html += groupEnd();
        }
      }

      elContainer.innerHTML = html;
      elContainer.scrollTop = scrollTop;
      drawTextureThumbs(assetStore);
    }

    function drawTextureThumbs(assetStore) {
      drawTextureThumbsFor(elContainer, assetStore);
    }

    function activeSpan() {
      if (!currentCtx || !currentCtx.doc) return null;
      var sel = currentCtx.selected;
      if (!sel || sel.type === "header") return currentCtx.doc.header ? currentCtx.doc.header.src : null;
      var it = E().getItemByRef(currentCtx.doc, sel);
      return it ? it.src : null;
    }

    function commit(props) {
      var sp = activeSpan();
      if (!sp || !props || !props.length) return;
      if (typeof callbacks.onCommitProps === "function") {
        callbacks.onCommitProps(sp, props);
      }
    }

    function serializeStringList(wrapEl) {
      var blockKey = wrapEl.getAttribute("data-slist-block");
      var itemKey = wrapEl.getAttribute("data-slist-item");
      var keepKey = wrapEl.getAttribute("data-slist-keep");
      var keepVal = wrapEl.getAttribute("data-slist-keepv");
      var inputs = wrapEl.querySelectorAll("input[data-slist-idx]");
      var body = "{\n";
      for (var i = 0; i < inputs.length; i++) {
        body += itemKey + " " + E().quoteStr(inputs[i].value || "") + "\n";
      }
      if (keepKey && keepVal) {
        body += keepKey + " " + keepVal + "\n";
      }
      body += "}";
      commit([[blockKey, body]]);
    }

    // Event delegation on container
    elContainer.addEventListener("click", function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;

      var grpBtn = t.closest("[data-insp-grp]");
      if (grpBtn) {
        var gid = grpBtn.getAttribute("data-insp-grp");
        groupOpen[gid] = !(groupOpen[gid] !== false);
        var wrap = grpBtn.parentNode;
        var body = wrap ? wrap.querySelector(".azmn-ig-body") : null;
        var caret = grpBtn.querySelector(".azmn-ig-caret");
        if (body) body.classList.toggle("hidden", !groupOpen[gid]);
        if (caret) caret.textContent = groupOpen[gid] ? "▾" : "▸";
        return;
      }

      var rmBtn = t.closest("[data-insp-rm]");
      if (rmBtn) {
        ev.stopPropagation();
        var key = rmBtn.getAttribute("data-insp-rm");
        commit([[key, E().REMOVE]]);
        return;
      }

      var ovBtn = t.closest("[data-insp-override]");
      if (ovBtn) {
        var bKey = ovBtn.getAttribute("data-insp-override");
        var wantCol = ovBtn.getAttribute("data-ov-col") === "1";
        var wantScl = ovBtn.getAttribute("data-ov-scl") === "1";
        var out = "{\n";
        for (var s = 0; s < 4; s++) {
          if (wantCol) out += "$color_" + ANIM_STATES[s].key + " 1 1 1 1\n";
        }
        for (var s2 = 0; s2 < 4; s2++) {
          if (wantScl) out += "$scale_" + ANIM_STATES[s2].key + " 1 1\n";
        }
        out += "}";
        commit([[bKey, out]]);
        return;
      }

      var choiceBtn = t.closest("[data-insp-choice]");
      if (choiceBtn && !choiceBtn.disabled) {
        var ck = choiceBtn.getAttribute("data-insp-choice");
        var cv = choiceBtn.getAttribute("data-insp-val");
        commit([[ck, E().quoteStr(cv)]]);
        return;
      }

      var actBtn = t.closest("[data-insp-act]");
      if (actBtn && typeof callbacks.onAction === "function") {
        callbacks.onAction(actBtn.getAttribute("data-insp-act"));
        return;
      }

      var addBtn = t.closest("[data-slist-add]");
      if (addBtn) {
        var slWrap = addBtn.closest(".azmn-slist");
        if (!slWrap) return;
        var blockKey = slWrap.getAttribute("data-slist-block");
        var itemKey = slWrap.getAttribute("data-slist-item");
        var keepKey = slWrap.getAttribute("data-slist-keep");
        var keepVal = slWrap.getAttribute("data-slist-keepv");
        var inputs = slWrap.querySelectorAll("input[data-slist-idx]");
        var body = "{\n";
        for (var i = 0; i < inputs.length; i++) {
          body += itemKey + " " + E().quoteStr(inputs[i].value || "") + "\n";
        }
        body += itemKey + ' ""\n';
        if (keepKey && keepVal) body += keepKey + " " + keepVal + "\n";
        body += "}";
        commit([[blockKey, body]]);
        return;
      }

      var delBtn = t.closest("[data-slist-del]");
      if (delBtn) {
        var slWrap2 = delBtn.closest(".azmn-slist");
        if (!slWrap2) return;
        var dropIdx = parseInt(delBtn.getAttribute("data-slist-del"), 10);
        var bk2 = slWrap2.getAttribute("data-slist-block");
        var ik2 = slWrap2.getAttribute("data-slist-item");
        var kk2 = slWrap2.getAttribute("data-slist-keep");
        var kv2 = slWrap2.getAttribute("data-slist-keepv");
        var ins2 = slWrap2.querySelectorAll("input[data-slist-idx]");
        var b2 = "{\n";
        for (var j = 0; j < ins2.length; j++) {
          if (j === dropIdx) continue;
          b2 += ik2 + " " + E().quoteStr(ins2[j].value || "") + "\n";
        }
        if (kk2 && kv2) b2 += kk2 + " " + kv2 + "\n";
        b2 += "}";
        commit([[bk2, b2]]);
        return;
      }

      var txtBtn = t.closest("[data-insp-txtedit]");
      if (txtBtn) {
        var tk = txtBtn.getAttribute("data-insp-txtedit");
        var tLbl = txtBtn.getAttribute("data-insp-txtlbl") || tk;
        var spT = activeSpan();
        var blkT = (currentCtx && currentCtx.doc && spT) ? getBlockSlice(currentCtx.doc, spT) : "";
        var curP = E().findBlockProp(blkT, tk);
        openTextEditorModal({
          title: tLbl,
          keyPath: tk,
          value: curP.found ? curP.value : "",
          onSave: function (nextVal) {
            commit([[tk, E().quoteStr(nextVal)]]);
          }
        });
        return;
      }

      var pickBtn = t.closest("[data-insp-pick]");
      if (pickBtn) {
        var pk = pickBtn.getAttribute("data-insp-pick");
        var pKind = pickBtn.getAttribute("data-pick-kind") || "tex";
        var pLbl = pickBtn.getAttribute("data-pick-lbl") || pk;
        var spP = activeSpan();
        var blkP = (currentCtx && currentCtx.doc && spP) ? getBlockSlice(currentCtx.doc, spP) : "";
        var curA = E().findBlockProp(blkP, pk);
        openAssetPickerModal({
          kind: pKind,
          title: pLbl,
          currentValue: curA.found ? curA.value : "",
          assetStore: currentCtx ? currentCtx.assetStore : null,
          onPick: function (relPath) {
            commit([[pk, E().quoteStr(relPath)]]);
          }
        });
        return;
      }

      var lineRow = t.closest(".azmn-sc-line[data-jump-line]");
      if (lineRow && typeof callbacks.onJumpLine === "function") {
        callbacks.onJumpLine(parseInt(lineRow.getAttribute("data-jump-line"), 10));
      }
    });

    elContainer.addEventListener("change", function (ev) {
      var el = ev.target;
      if (!el || el.disabled) return;

      if (el.hasAttribute("data-insp-str")) {
        var key = el.getAttribute("data-insp-str");
        commit([[key, E().quoteStr(el.value)]]);
        return;
      }

      if (el.hasAttribute("data-insp-select")) {
        var sk = el.getAttribute("data-insp-select");
        commit([[sk, E().quoteStr(el.value)]]);
        return;
      }

      if (el.hasAttribute("data-insp-bool")) {
        var bk = el.getAttribute("data-insp-bool");
        commit([[bk, el.checked ? "1" : "0"]]);
        return;
      }

      if (el.hasAttribute("data-insp-int")) {
        var ik = el.getAttribute("data-insp-int");
        var minStr = el.getAttribute("data-insp-min");
        var v = parseInt(el.value, 10);
        if (!isFinite(v)) v = 0;
        if (minStr !== "" && minStr != null) v = Math.max(parseInt(minStr, 10), v);
        commit([[ik, String(v)]]);
        return;
      }

      if (el.hasAttribute("data-insp-pos")) {
        var pKey = el.getAttribute("data-insp-pos-key");
        var pRow = el.closest(".azmn-vec");
        var ins = pRow ? pRow.querySelectorAll("input[data-insp-pos]") : [];
        var px = ins[0] ? parseFloat(ins[0].value) : 0;
        var py = ins[1] ? parseFloat(ins[1].value) : 0;
        if (!isFinite(px)) px = 0;
        if (!isFinite(py)) py = 0;
        commit([[pKey, E().joinFloats([px, py], 2, 2)]]);
        return;
      }

      if (el.hasAttribute("data-insp-vec")) {
        var vk = el.getAttribute("data-insp-vec");
        var vc = parseInt(el.getAttribute("data-insp-vc"), 10) || 2;
        var vd = parseInt(el.getAttribute("data-insp-vd"), 10);
        if (!isFinite(vd)) vd = 3;
        var row = el.closest(".azmn-vec, .azmn-anim-row");
        var vecInputs = row ? row.querySelectorAll('input[data-insp-vec="' + vk + '"]') : [];
        var vals = [];
        for (var i = 0; i < vc; i++) {
          var nv = vecInputs[i] ? parseFloat(vecInputs[i].value) : 0;
          vals.push(isFinite(nv) ? nv : 0);
        }
        var vecEdits = [[vk, E().joinFloats(vals, vc, vd)]];
        // When configuring $anim_range on a 3D model, ensure $anim_fps is also written so game.exe plays it
        if (vk === "$anim_range" && Math.abs(vals[1] - vals[0]) > 1e-6) {
          var spA = activeSpan();
          var blkA = (currentCtx && currentCtx.doc && spA) ? getBlockSlice(currentCtx.doc, spA) : "";
          var fpsP = E().findBlockProp(blkA, "$anim_fps");
          var fpsVal = fpsP.found ? parseFloat(fpsP.value) : 0;
          if (!fpsP.found || !isFinite(fpsVal) || Math.abs(fpsVal) <= 1e-6) {
            vecEdits.push(["$anim_fps", "10"]);
          }
        }
        commit(vecEdits);
        return;
      }

      if (el.hasAttribute("data-insp-col") || el.hasAttribute("data-insp-cola")) {
        var colKey = el.getAttribute("data-insp-col") || el.getAttribute("data-insp-cola");
        var cRow = el.closest(".azmn-col-row, .azmn-anim-row");
        var pick = cRow ? cRow.querySelector('input[data-insp-col="' + colKey + '"]') : null;
        var alpha = cRow ? cRow.querySelector('input[data-insp-cola="' + colKey + '"]') : null;
        var rgb = hexToRgb01(pick ? pick.value : "#ffffff");
        var a = alpha ? clamp01(parseFloat(alpha.value)) : 1;
        commit([[colKey, E().joinFloats([rgb[0], rgb[1], rgb[2], a], 4, 3)]]);
        return;
      }

      if (el.hasAttribute("data-slist-idx")) {
        var slWrap = el.closest(".azmn-slist");
        if (slWrap) serializeStringList(slWrap);
      }
    });

    return {
      render: render,
      refreshThumbs: function (assetStore) { drawTextureThumbs(assetStore); },
      invalidateCatalog: function () { catalogCache = null; }
    };
  }

  /* ========================================================================
   * Shared Editable Resource Inspector (bonus_res / monster_res / castles_list)
   * Reuses AzMenuEdit + external Texture/MMD/Audio/Level editor jump links.
   * ======================================================================== */
  function createResourceInspector(elContainer, callbacks) {
    callbacks = callbacks || {};
    var groupOpen = {
      main: true,
      assets: true,
      fx: true,
      bbox: true,
      layers: true,
      sounds: true,
      messages: false,
      script: false
    };
    var catalogCache = null;
    var dlPrefix = "azres-dl-" + Math.random().toString(36).slice(2, 8) + "-";
    var currentState = null;
    var spanRegistry = [];

    function getCatalog(assetStore, force) {
      if (!catalogCache || force) catalogCache = collectAssetLists(assetStore);
      return catalogCache;
    }

    function registerSpan(sp) {
      var id = spanRegistry.length;
      spanRegistry.push(sp);
      return id;
    }

    function render(state) {
      currentState = state;
      spanRegistry = [];
      var kind = state.kind;
      var parsed = state.parsed;
      var section = state.section || "entry";
      var entryIdx = state.entryIndex || 0;
      var selImgIdx = state.selectedImgIdx != null ? state.selectedImgIdx : -1;
      var editable = state.editable !== false;
      var assetStore = state.assetStore;

      if (!parsed) {
        elContainer.innerHTML = '<div class="azmn-empty">' + esc(T("Скрипт не загружен", "No script loaded")) + "</div>";
        return;
      }

      var rawText = parsed.rawText || "";
      var scrollTop = elContainer.scrollTop;
      var html = renderDatalistsHtml(dlPrefix, getCatalog(assetStore, false));

      function groupStart(id, title) {
        var open = groupOpen[id] !== false;
        return '<div class="azmn-ig" data-ig="' + id + '">' +
          '<button type="button" class="azmn-ig-h" data-rinsp-grp="' + id + '">' +
            '<span class="azmn-ig-caret">' + (open ? "▾" : "▸") + "</span>" +
            '<span>' + esc(title) + "</span>" +
          "</button>" +
          '<div class="azmn-ig-body' + (open ? "" : " hidden") + '">';
      }
      function groupEnd() { return "</div></div>"; }

      function makeScope(span) {
        var spId = span ? registerSpan(span) : -1;
        var spAttr = spId >= 0 ? (' data-sp="' + spId + '"') : "";
        var blockTxt = (span && span.innerBegin != null && span.innerEnd != null)
          ? rawText.slice(span.innerBegin, span.innerEnd)
          : "";
        var disAttr = (editable && span) ? "" : " disabled";

        function propOf(keyPath) {
          return E().findBlockProp(blockTxt, keyPath);
        }

        function rowWrap(label, keyPath, bodyHtml, extraCls) {
          var present = keyPath ? propOf(keyPath).found : false;
          var canRemove = editable && span && keyPath && present;
          return '<div class="azmn-ir' + (extraCls ? (" " + extraCls) : "") + '">' +
            '<div class="azmn-ir-k' + (present || !keyPath ? " is-set" : "") + '" title="' + esc(keyPath || label) + '">' +
              '<span>' + esc(label) + "</span>" +
              (canRemove ? '<button type="button" class="azmn-ir-rm" data-rinsp-rm="' + esc(keyPath) + '"' + spAttr + ' title="' + esc(T("Удалить ключ из блока", "Remove key from block")) + '">×</button>' : "") +
            "</div>" +
            '<div class="azmn-ir-v">' + bodyHtml + "</div>" +
          "</div>";
        }

        function strField(label, keyPath, opts) {
          opts = opts || {};
          var p = propOf(keyPath);
          var val = p.found ? p.value : (opts.def || "");
          var listAttr = opts.list ? (' list="' + dlPrefix + opts.list + '"') : "";
          return rowWrap(label, keyPath,
            '<input type="text" class="azmn-inp" value="' + esc(val) + '" data-rinsp-str="' + esc(keyPath) + '"' + spAttr + listAttr + disAttr + ' spellcheck="false">');
        }

        function numVecField(label, keyPath, count, step, defaults, liveVals, decimals) {
          var p = propOf(keyPath);
          var vals = liveVals ? liveVals.slice(0, count) : parseFloatsFromRaw(p.found ? p.value : "", count, defaults);
          var dec = decimals != null ? decimals : (step >= 1 ? 0 : 3);
          var tags = count === 2 ? ["X", "Y"] : (count === 3 ? ["X", "Y", "Z"] : []);
          var cells = '<div class="azmn-vec azmn-vec-' + count + '">';
          for (var i = 0; i < count; i++) {
            cells += '<label class="azmn-num-cell">' +
              (tags[i] ? '<span class="azmn-num-tag">' + tags[i] + "</span>" : "") +
              '<input type="number" class="azmn-inp azmn-num" step="' + step + '" value="' + esc(fmt(vals[i], dec)) + '"' +
                ' data-rinsp-vec="' + esc(keyPath) + '" data-rinsp-vi="' + i + '" data-rinsp-vc="' + count + '" data-rinsp-vd="' + dec + '"' + spAttr + disAttr + ">" +
            "</label>";
          }
          cells += "</div>";
          return rowWrap(label, keyPath, cells);
        }

        function intField(label, keyPath, def, minVal) {
          var p = propOf(keyPath);
          var v = p.found && p.value !== "" ? parseInt(p.value, 10) : def;
          if (!isFinite(v)) v = def;
          var minAttr = minVal != null ? (' min="' + minVal + '"') : "";
          return rowWrap(label, keyPath,
            '<input type="number" class="azmn-inp azmn-num" step="1"' + minAttr + ' value="' + v + '" data-rinsp-int="' + esc(keyPath) + '" data-rinsp-min="' + (minVal != null ? minVal : "") + '"' + spAttr + disAttr + ">");
        }

        function boolField(label, keyPath, def) {
          var p = propOf(keyPath);
          var checked = def;
          if (p.found) {
            if (!p.value) checked = true;
            else {
              var n = parseFloat(p.value);
              checked = isFinite(n) ? (n !== 0) : (p.value.charAt(0).toLowerCase() === "t");
            }
          }
          return rowWrap(label, keyPath,
            '<label class="azmn-chk-wrap"><input type="checkbox" data-rinsp-bool="' + esc(keyPath) + '"' + spAttr + (checked ? " checked" : "") + disAttr + '><span>' + (checked ? "1" : "0") + "</span></label>");
        }

        function colorField(label, keyPath, defCol, channels) {
          var ch = channels === 3 ? 3 : 4;
          var p = propOf(keyPath);
          var vals = parseFloatsFromRaw(p.found ? p.value : "", ch, defCol || (ch === 3 ? [1, 1, 1] : [1, 1, 1, 1]));
          var hex = rgbaToHex(vals);
          var h = '<div class="azmn-col-row">' +
            '<input type="color" class="azmn-col-pick" value="' + hex + '" data-rinsp-col="' + esc(keyPath) + '" data-rinsp-ch="' + ch + '"' + spAttr + disAttr + ">";
          if (ch === 4) {
            h += '<label class="azmn-num-cell azmn-col-a"><span class="azmn-num-tag">A</span>' +
              '<input type="number" class="azmn-inp azmn-num" min="0" max="1" step="0.05" value="' + esc(fmt(vals[3], 2)) + '" data-rinsp-cola="' + esc(keyPath) + '"' + spAttr + disAttr + "></label>";
          }
          h += '<span class="azmn-mini-dim">' + vals.map(function (c) { return fmt(c, 2); }).join(" ") + "</span></div>";
          return rowWrap(label, keyPath, h);
        }

        function textureField(label, keyPath) {
          var p = propOf(keyPath);
          var val = p.found ? p.value : "";
          var clean = P().normRel(val);
          var meta = (clean && assetStore && typeof assetStore.resolveAssetMeta === "function")
            ? assetStore.resolveAssetMeta(clean)
            : null;
          var h = '<div class="azmn-asset-row">' +
            '<input type="text" class="azmn-inp" value="' + esc(val) + '" data-rinsp-str="' + esc(keyPath) + '"' + spAttr + ' list="' + dlPrefix + 'tex"' + disAttr + ' spellcheck="false">' +
            (editable && span ? '<button type="button" class="azmn-icon-btn" data-rinsp-pick="' + esc(keyPath) + '" data-pick-kind="tex" data-pick-lbl="' + esc(label) + '"' + spAttr + ' title="' + esc(T("Поиск в MEMFS и resmod/", "Browse MEMFS & resmod/")) + '">⌕</button>' : "") +
            (clean ? '<button type="button" class="azmn-icon-btn" data-open-asset="' + esc(clean) + '" title="' + esc(T("Открыть в редакторе текстур", "Open in Texture Viewer")) + '">↗</button>' : "") +
          "</div>";
          if (clean) {
            h += '<div class="azmn-tex-prev"><canvas class="azmn-tex-thumb" width="64" height="44" data-insp-tex="' + esc(clean) + '"></canvas>' +
              '<div class="azmn-tex-meta">' +
                '<span class="azmn-mini-dim" title="' + esc(clean) + '">' + esc(P().baseName(clean)) + "</span>" +
                renderSourceBadgesHtml(meta) +
              "</div></div>";
          }
          return rowWrap(label, keyPath, h);
        }

        function assetField(label, keyPath, listId, tipRu, tipEn) {
          var p = propOf(keyPath);
          var val = p.found ? p.value : "";
          var clean = P().normRel(val);
          var meta = (clean && assetStore && typeof assetStore.resolveAssetMeta === "function")
            ? assetStore.resolveAssetMeta(clean)
            : null;
          var h = '<div class="azmn-asset-row">' +
            '<input type="text" class="azmn-inp" value="' + esc(val) + '" data-rinsp-str="' + esc(keyPath) + '"' + spAttr + ' list="' + dlPrefix + listId + '"' + disAttr + ' spellcheck="false">' +
            (editable && span && listId ? '<button type="button" class="azmn-icon-btn" data-rinsp-pick="' + esc(keyPath) + '" data-pick-kind="' + esc(listId) + '" data-pick-lbl="' + esc(label) + '"' + spAttr + ' title="' + esc(T("Поиск в MEMFS и resmod/", "Browse MEMFS & resmod/")) + '">⌕</button>' : "") +
            (clean ? '<button type="button" class="azmn-icon-btn" data-open-asset="' + esc(clean) + '" title="' + esc(T(tipRu || "Открыть файл", tipEn || "Open file")) + '">↗</button>' : "") +
          "</div>";
          if (clean && meta) {
            h += '<div class="azmn-sub-row">' + renderSourceBadgesHtml(meta) + "</div>";
          }
          return rowWrap(label, keyPath, h);
        }

        return {
          span: span,
          spId: spId,
          spAttr: spAttr,
          propOf: propOf,
          rowWrap: rowWrap,
          strField: strField,
          numVecField: numVecField,
          intField: intField,
          boolField: boolField,
          colorField: colorField,
          textureField: textureField,
          assetField: assetField
        };
      }

      function renderSnippet(span) {
        if (!span) return "";
        var snip = E().extractScriptSnippet(rawText, span);
        if (!snip || !snip.lines.length) return "";
        var out = groupStart("script", T("Скрипт (L" + snip.firstLine + "–L" + snip.lastLine + ")", "Script (L" + snip.firstLine + "–L" + snip.lastLine + ")"));
        out += '<div class="azmn-sc-box">';
        for (var si = 0; si < snip.lines.length; si++) {
          var lineNo = snip.firstLine + si;
          out += '<div class="azmn-sc-line" data-jump-line="' + lineNo + '">' +
            '<span class="azmn-sc-ln">' + lineNo + "</span>" +
            '<code class="azmn-sc-code">' + highlightScriptLine(snip.lines[si]) + "</code>" +
          "</div>";
        }
        return out + "</div>" + groupEnd();
      }

      function renderEntryActions() {
        if (!editable) return "";
        return '<div class="azmn-insp-acts">' +
          '<button type="button" class="azmn-mini-btn" data-res-act="dup" title="' + esc(T("Дублировать (Ctrl+D)", "Duplicate (Ctrl+D)")) + '">' + esc(T("Дубль", "Dup")) + "</button>" +
          '<button type="button" class="azmn-mini-btn" data-res-act="up" title="' + esc(T("Переместить выше", "Move up")) + '">↑</button>' +
          '<button type="button" class="azmn-mini-btn" data-res-act="down" title="' + esc(T("Переместить ниже", "Move down")) + '">↓</button>' +
          '<button type="button" class="azmn-mini-btn is-danger" data-res-act="del" title="' + esc(T("Удалить запись (Del)", "Delete entry (Del)")) + '">' + esc(T("Удалить", "Delete")) + "</button>" +
        "</div>";
      }

      var snippetSpan = null;

      if (kind === "bonuses" && section === "bonus_fx") {
        var fx = parsed.bonusFx;
        snippetSpan = fx && fx.src;
        var scFx = makeScope(snippetSpan);
        html += '<div class="azmn-insp-head"><div class="azmn-insp-htxt"><div class="azmn-insp-type">GLOBAL FX</div><div class="azmn-insp-name">$bonus_fx</div></div>' +
          (snippetSpan ? '<button type="button" class="azce-btn" data-jump-line="' + snippetSpan.line + '">L' + snippetSpan.line + "</button>" : "") + "</div>";
        html += groupStart("fx", T("Свечение (Glow)", "Glow Sprite"));
        html += scFx.textureField(T("Текстура 1", "Glow tex 1"), "$texture");
        html += scFx.textureField(T("Текстура 2", "Glow tex 2"), "$texture2");
        html += scFx.numVecField(T("Размер", "Size"), "$size", 1, 0.02, [0.34], [fx.size], 3);
        html += scFx.numVecField(T("Вращение", "Rot speed"), "$rot_speed", 1, 0.1, [1], [fx.rotSpeed], 3);
        html += groupEnd();
        html += groupStart("main", T("Покачивание", "Bobbing"));
        html += scFx.numVecField(T("Амплитуда", "Amp"), "$amp", 1, 0.05, [0.5], [fx.amp], 3);
        html += scFx.numVecField(T("Скорость", "Speed"), "$speed", 1, 0.1, [4], [fx.speed], 3);
        html += scFx.numVecField(T("Ось", "Axis"), "$axis", 3, 0.1, [1, 1, 0], fx.axis, 3);
        html += groupEnd();
      } else if (kind === "bonuses" && section === "bonus_chain") {
        var ch = parsed.bonusChain;
        snippetSpan = ch && ch.src;
        var scCh = makeScope(snippetSpan);
        html += '<div class="azmn-insp-head"><div class="azmn-insp-htxt"><div class="azmn-insp-type">COMBO</div><div class="azmn-insp-name">$bonus_chain</div></div>' +
          (snippetSpan ? '<button type="button" class="azce-btn" data-jump-line="' + snippetSpan.line + '">L' + snippetSpan.line + "</button>" : "") + "</div>";
        html += groupStart("main", T("Параметры цепочки", "Chain Params"));
        html += scCh.numVecField(T("Окно комбо (с)", "Take window (s)"), "$take_time", 1, 0.05, [0.5], [ch.takeTime], 3);
        html += scCh.numVecField(T("Прибавка (%)", "Percent (%)"), "$percent", 1, 1, [10], [ch.percent], 2);
        html += scCh.numVecField("$text_speed", "$text_speed", 1, 0.1, [1], [ch.textSpeed], 3);
        html += scCh.numVecField("$text_gravity", "$text_gravity", 1, 0.1, [2], [ch.textGravity], 3);
        html += scCh.numVecField("$text_time", "$text_time", 1, 0.1, [3], [ch.textTime], 3);
        html += scCh.numVecField("$text_scale", "$text_scale", 2, 0.001, [0.005, 0.005], ch.textScale, 4);
        html += groupEnd();

        html += groupStart("sounds", T("Звуки цепочки (" + ch.sounds.length + ")", "Chain Sounds (" + ch.sounds.length + ")"));
        for (var si = 0; si < ch.sounds.length; si++) {
          var snd = ch.sounds[si];
          var sSc = makeScope(snd.src);
          html += '<div class="azmn-subcard">' +
            '<div class="azmn-subcard-h"><span>$sound #' + (si + 1) + "</span>" +
              (editable ? '<button type="button" class="azmn-icon-btn" data-del-span="' + sSc.spId + '" title="' + esc(T("Удалить звук", "Remove sound")) + '">×</button>' : "") +
            "</div>" +
            sSc.assetField("$sample", "$sample", "aud", "Открыть в аудиоплеере", "Open in Audio Viewer") +
            sSc.numVecField("$speed", "$speed", 1, 0.05, [1], [snd.speed], 3) +
          "</div>";
        }
        if (editable && snippetSpan) {
          html += '<button type="button" class="azmn-mini-btn" data-res-act="add-chain-sound">+ ' + esc(T("Добавить звук", "Add sound")) + "</button>";
        }
        html += groupEnd();

        html += groupStart("messages", T("Сообщения комбо (" + ch.messages.length + ")", "Combo Messages (" + ch.messages.length + ")"));
        for (var mi = 0; mi < ch.messages.length; mi++) {
          var msg = ch.messages[mi];
          var mSc = makeScope(msg.src);
          html += '<div class="azmn-subcard">' +
            '<div class="azmn-subcard-h"><span>#' + (mi + 1) + " · " + esc(msg.text || ("combo " + msg.num)) + "</span>" +
              (editable ? '<button type="button" class="azmn-icon-btn" data-del-span="' + mSc.spId + '" title="' + esc(T("Удалить сообщение", "Remove message")) + '">×</button>' : "") +
            "</div>" +
            mSc.intField("$num", "$num", msg.num, 1) +
            mSc.strField("$text", "$text") +
            mSc.assetField("$sound", "$sound", "aud", "Открыть в аудиоплеере", "Open in Audio Viewer") +
          "</div>";
        }
        if (editable && snippetSpan) {
          html += '<button type="button" class="azmn-mini-btn" data-res-act="add-chain-msg">+ ' + esc(T("Добавить сообщение", "Add message")) + "</button>";
        }
        html += groupEnd();
      } else if (kind === "monsters" && section === "die_blast") {
        var db = parsed.dieBlast;
        snippetSpan = db && db.src;
        var scDb = makeScope(snippetSpan);
        html += '<div class="azmn-insp-head"><div class="azmn-insp-htxt"><div class="azmn-insp-type">GLOBAL FX</div><div class="azmn-insp-name">$die_blast</div></div>' +
          (snippetSpan ? '<button type="button" class="azce-btn" data-jump-line="' + snippetSpan.line + '">L' + snippetSpan.line + "</button>" : "") + "</div>";
        html += groupStart("assets", T("Ассеты", "Assets"));
        html += scDb.textureField(T("Частица 1", "Particle 1"), "$texture");
        html += scDb.textureField(T("Частица 2", "Particle 2"), "$texture2");
        html += scDb.assetField(T("Звук смерти", "Die sound"), "$sound", "aud", "Открыть в аудиоплеере", "Open in Audio Viewer");
        html += groupEnd();
        html += groupStart("fx", T("Физика взрыва", "Burst Physics"));
        html += scDb.numVecField(T("Скорость", "Speed"), "$speed", 1, 0.05, [0.5], [db.speed], 3);
        html += scDb.numVecField(T("Затухание", "Disappear"), "$disapp_speed", 1, 0.1, [2], [db.disappSpeed], 3);
        html += scDb.numVecField(T("Размер", "Size"), "$size", 1, 0.02, [0.4], [db.size], 3);
        html += scDb.intField(T("Кол-во частиц", "Count"), "$count", db.count, 1);
        html += groupEnd();
      } else {
        var list = parsed.entries || [];
        var e = list[entryIdx];
        if (!e) {
          elContainer.innerHTML = html + '<div class="azmn-empty">' + esc(T("Список пуст — нажми «+ Добавить»", "Empty list — click + Add")) + "</div>";
          return;
        }
        snippetSpan = e.src;
        var sc = makeScope(e.src);
        var badge = kind === "bonuses" ? "BONUS" : (kind === "monsters" ? "MOB" : "CASTLE");
        var headTitle = kind === "bonuses" ? (e.displayName || e.name) : e.name;

        html += '<div class="azmn-insp-head"><div class="azmn-insp-htxt"><div class="azmn-insp-type">' + badge + " #" + entryIdx + '</div><div class="azmn-insp-name">' + esc(headTitle) + "</div></div>" +
          (e.src ? '<button type="button" class="azce-btn" data-jump-line="' + e.src.line + '">L' + e.src.line + "</button>" : "") + "</div>";
        html += renderEntryActions();

        if (kind === "bonuses") {
          html += groupStart("main", T("Параметры бонуса", "Bonus Settings"));
          html += sc.strField("$name", "$name");
          html += sc.strField("$res_id", "$res_id");
          html += sc.intField(T("Очки при взятии", "Take pts"), "$pts_take", e.ptsTake, 0);
          html += sc.intField(T("Очки при трате", "Use pts"), "$pts_out", e.ptsOut, 0);
          html += sc.boolField(T("Шлейф полёта", "Make train"), "$make_train", e.makeTrain);
          html += sc.intField("$train_idx", "$train_idx", e.trainIdx, 0);
          html += groupEnd();

          html += groupStart("assets", T("Модель, текстуры, звуки", "Model, Textures & Audio"));
          html += sc.assetField(T("3D Модель", "3D Model"), "$model", "mmd", "Открыть в MMD-редакторе", "Open in MMD Workshop");
          html += sc.textureField(T("Текстура модели", "Model texture"), "$texture");
          html += sc.textureField(T("Иконка HUD", "HUD icon"), "$icon");
          html += sc.assetField(T("Звук взятия", "Take sound"), "$sound_take", "aud", "Открыть в аудиоплеере", "Open in Audio Viewer");
          html += sc.assetField(T("Звук применения", "Use sound"), "$sound_use", "aud", "Открыть в аудиоплеере", "Open in Audio Viewer");
          html += groupEnd();

          html += groupStart("fx", T("Свечение и свет", "Glow & Lighting"));
          html += sc.colorField("$glow_color", "$glow_color", e.glow, 4);
          html += sc.colorField("$glow_color2", "$glow_color2", e.glow2, 4);
          html += sc.numVecField(T("Время действия", "Duration ($time)"), "$time", 1, 1, [0], [e.time], 2);
          html += sc.colorField("$light_color", "$light_color", e.lightColor, 3);
          html += sc.numVecField("$light_radius", "$light_radius", 1, 0.05, [0], [e.lightRadius], 3);
          html += sc.numVecField("$bonus_light_radius", "$bonus_light_radius", 1, 0.05, [0], [e.bonusLightRadius], 3);
          html += sc.numVecField("$burn_time", "$burn_time", 1, 0.05, [0], [e.burnTime], 3);
          html += groupEnd();

          html += groupStart("bbox", T("Коллизия ($bbox)", "Collision ($bbox)"));
          if (editable && e.modelRel) {
            html += '<div class="azmn-sub-row"><button type="button" class="azmn-mini-btn" data-res-act="auto-bbox">' + esc(T("Авто $bbox из MMD", "Auto $bbox from MMD")) + "</button></div>";
          }
          html += sc.numVecField("$bbox / min", "$bbox/$min", 3, 0.01, [-0.07, -0.07, -0.1], e.bboxMin, 3);
          html += sc.numVecField("$bbox / max", "$bbox/$max", 3, 0.01, [0.07, 0.07, 0.1], e.bboxMax, 3);
          html += groupEnd();
        } else if (kind === "monsters") {
          html += groupStart("assets", T("Модель, скины и анимация", "Model, Skins & Anim"));
          html += sc.strField("$name", "$name");
          html += sc.assetField(T("3D Модель", "3D Model"), "$model", "mmd", "Открыть в MMD-редакторе", "Open in MMD Workshop");
          html += sc.textureField(T("Скин Easy", "Easy texture"), "$tex_easy");
          html += sc.textureField(T("Скин Hard", "Hard texture"), "$tex_hard");
          html += sc.assetField(T("Анимация", "Animation"), "$animation", "anim", "Открыть скрипт анимации", "Open animation script");
          html += groupEnd();

          html += groupStart("fx", T("Движение и частицы", "Movement & Particles"));
          html += sc.numVecField(T("Скорость ($speed)", "Speed"), "$speed", 1, 0.05, [0.5], [e.speed], 3);
          html += sc.numVecField(T("По ступеньке", "Step-up"), "$speed_up", 1, 0.05, [0], [e.speedUp], 3);
          html += sc.numVecField(T("По лестнице/прыж.", "Vert speed"), "$vert_speed", 1, 0.05, [0], [e.vertSpeed], 3);
          html += sc.colorField(T("Частицы Easy", "Part color"), "$part_color", e.partColor, 3);
          html += sc.colorField(T("Частицы Hard", "Part hard"), "$part_color_hard", e.partColorHard, 3);
          html += sc.numVecField("$jump", "$jump", 1, 0.05, [0], [e.jump], 3);
          html += sc.numVecField("$jump_factor", "$jump_factor", 1, 0.05, [1], [e.jumpFactor], 3);
          html += sc.numVecField("$fall", "$fall", 1, 0.05, [1], [e.fall], 3);
          html += groupEnd();

          html += groupStart("bbox", T("Коллизии ($bbox)", "Hitboxes ($bbox)"));
          if (editable && e.modelRel) {
            html += '<div class="azmn-sub-row"><button type="button" class="azmn-mini-btn" data-res-act="auto-bbox">' + esc(T("Авто $bbox из MMD", "Auto $bbox from MMD")) + "</button></div>";
          }
          html += sc.numVecField("$bbox / min", "$bbox/$min", 3, 0.01, [-0.08, 0, -0.1], e.bboxMin, 3);
          html += sc.numVecField("$bbox / max", "$bbox/$max", 3, 0.01, [0.08, 0.2, 0.1], e.bboxMax, 3);
          html += sc.numVecField("$bbox2 / min", "$bbox2/$min", 3, 0.01, [0, 0, 0], e.bbox2Min, 3);
          html += sc.numVecField("$bbox2 / max", "$bbox2/$max", 3, 0.01, [0, 0, 0], e.bbox2Max, 3);
          html += sc.numVecField("$obj_bbox / min", "$obj_bbox/$min", 3, 0.01, [-0.05, 0, -0.05], e.objBboxMin, 3);
          html += sc.numVecField("$obj_bbox / max", "$obj_bbox/$max", 3, 0.01, [0.05, 0.15, 0.05], e.objBboxMax, 3);
          html += groupEnd();
        } else if (kind === "castles") {
          html += groupStart("main", T("Замок и уровни", "Castle & Levels"));
          html += sc.rowWrap(T("Название (// комм.)", "Title (// comment)"), null,
            '<input type="text" class="azmn-inp" value="' + esc(e.name) + '" data-castle-title="1"' + (editable ? "" : " disabled") + ' spellcheck="false">');
          html += sc.colorField(T("Цвет ауры ($color)", "Aura color"), "$color", e.color, 4);

          // Editable $level list with jump-to-Level-Editor buttons
          var lvHtml = '<div class="azmn-slist" data-castle-levels="1">';
          for (var li = 0; li < e.levels.length; li++) {
            var lv = e.levels[li];
            lvHtml += '<div class="azmn-slist-row">' +
              '<input type="text" class="azmn-inp" value="' + esc(lv) + '" data-clvl-idx="' + li + '" list="' + dlPrefix + 'lvl"' + (editable ? "" : " disabled") + ' spellcheck="false">' +
              (lv ? '<button type="button" class="azmn-icon-btn" data-open-asset="' + esc(lv) + '" title="' + esc(T("Открыть в редакторе уровней", "Open in Level Editor")) + '">↗</button>' : "") +
              (editable ? '<button type="button" class="azmn-icon-btn" data-clvl-del="' + li + '" title="' + esc(T("Удалить уровень", "Remove level")) + '">×</button>' : "") +
            "</div>";
          }
          if (!e.levels.length) lvHtml += '<span class="azmn-mini-dim">' + esc(T("Нет уровней", "No levels")) + "</span>";
          if (editable) lvHtml += '<button type="button" class="azmn-mini-btn" data-clvl-add="1">+ ' + esc(T("Уровень", "Level")) + "</button>";
          lvHtml += "</div>";
          html += sc.rowWrap(T("Уровни ($level)", "Levels ($level)"), null, lvHtml);
          html += groupEnd();

          // Castle visual image layers ($images)
          html += groupStart("layers", T("Картинки замка (" + e.images.length + ")", "Castle Images (" + e.images.length + ")"));
          html += '<div class="azmn-layer-list">';
          for (var ii = 0; ii < e.images.length; ii++) {
            var im = e.images[ii];
            var isSel = ii === selImgIdx;
            html += '<div class="azmn-layer-row' + (isSel ? " is-sel" : "") + '">' +
              '<button type="button" class="azmn-layer-pick" data-cimg-pick="' + ii + '">#' + ii + " " + esc(P().baseName(im.textureRel) || T("(без текстуры)", "(no texture)")) + "</button>" +
              (editable ? (
                '<button type="button" class="azmn-icon-btn" data-cimg-act="up" data-cimg-idx="' + ii + '" title="' + esc(T("Ниже (раньше)", "Earlier")) + '">↑</button>' +
                '<button type="button" class="azmn-icon-btn" data-cimg-act="down" data-cimg-idx="' + ii + '" title="' + esc(T("Выше (позже)", "Later")) + '">↓</button>' +
                '<button type="button" class="azmn-icon-btn" data-cimg-act="del" data-cimg-idx="' + ii + '" title="' + esc(T("Удалить слой", "Delete layer")) + '">×</button>'
              ) : "") +
            "</div>";
          }
          html += "</div>";
          if (editable) {
            html += '<div class="azmn-sub-row">' +
              '<button type="button" class="azmn-mini-btn" data-res-act="add-castle-img">+ ' + esc(T("Картинка", "Image")) + "</button>" +
              (selImgIdx >= 0 && e.images[selImgIdx] ? '<button type="button" class="azmn-mini-btn" data-res-act="dup-castle-img">' + esc(T("Дубль слоя", "Dup layer")) + "</button>" : "") +
            "</div>";
          }

          var activeImg = (selImgIdx >= 0 && e.images[selImgIdx]) ? e.images[selImgIdx] : null;
          if (activeImg && activeImg.src) {
            snippetSpan = activeImg.src;
            var imSc = makeScope(activeImg.src);
            html += '<div class="azmn-subcard">' +
              '<div class="azmn-subcard-h"><span>$image #' + selImgIdx + "</span>" +
                '<button type="button" class="azmn-mini-btn" data-jump-line="' + activeImg.src.line + '">L' + activeImg.src.line + "</button>" +
              "</div>" +
              imSc.textureField(T("Текстура", "Texture"), "$texture") +
              imSc.numVecField(T("Позиция", "Position"), "$pos", 2, 1, [256, 470], activeImg.pos, 1) +
              imSc.numVecField(T("Размер", "Size"), "$size", 2, 1, [128, 128], activeImg.size, 1) +
              imSc.boolField(T("Отразить X", "Flip X"), "$horz_flip", activeImg.horzFlip) +
              imSc.boolField(T("Отразить Y", "Flip Y"), "$vert_flip", activeImg.vertFlip) +
              imSc.boolField("$unreg_only", "$unreg_only", activeImg.unregOnly) +
            "</div>";
          }
          html += groupEnd();
        }
      }

      html += renderSnippet(snippetSpan);
      elContainer.innerHTML = html;
      elContainer.scrollTop = scrollTop;
      drawTextureThumbsFor(elContainer, assetStore);
    }

    function resolveSpan(el) {
      var idStr = el ? el.getAttribute("data-sp") : null;
      if (idStr == null) return null;
      var id = parseInt(idStr, 10);
      return spanRegistry[id] || null;
    }

    function commitSpan(sp, props) {
      if (!sp || !props || !props.length) return;
      if (typeof callbacks.onCommitProps === "function") {
        callbacks.onCommitProps(sp, props);
      }
    }

    function collectCastleLevels(wrapEl, dropIdx, addBlank) {
      var inputs = wrapEl.querySelectorAll("input[data-clvl-idx]");
      var out = [];
      for (var i = 0; i < inputs.length; i++) {
        if (i === dropIdx) continue;
        out.push(inputs[i].value || "");
      }
      if (addBlank) out.push("");
      if (typeof callbacks.onSetCastleLevels === "function") {
        callbacks.onSetCastleLevels(out);
      }
    }

    elContainer.addEventListener("click", function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;

      var grpBtn = t.closest("[data-rinsp-grp]");
      if (grpBtn) {
        var gid = grpBtn.getAttribute("data-rinsp-grp");
        groupOpen[gid] = !(groupOpen[gid] !== false);
        var wrap = grpBtn.parentNode;
        var body = wrap ? wrap.querySelector(".azmn-ig-body") : null;
        var caret = grpBtn.querySelector(".azmn-ig-caret");
        if (body) body.classList.toggle("hidden", !groupOpen[gid]);
        if (caret) caret.textContent = groupOpen[gid] ? "▾" : "▸";
        return;
      }

      var rmBtn = t.closest("[data-rinsp-rm]");
      if (rmBtn) {
        ev.stopPropagation();
        commitSpan(resolveSpan(rmBtn), [[rmBtn.getAttribute("data-rinsp-rm"), E().REMOVE]]);
        return;
      }

      var delSp = t.closest("[data-del-span]");
      if (delSp && typeof callbacks.onDeleteSpan === "function") {
        var sp = spanRegistry[parseInt(delSp.getAttribute("data-del-span"), 10)];
        if (sp) callbacks.onDeleteSpan(sp);
        return;
      }

      var actBtn = t.closest("[data-res-act]");
      if (actBtn && typeof callbacks.onAction === "function") {
        callbacks.onAction(actBtn.getAttribute("data-res-act"));
        return;
      }

      var cimgPick = t.closest("[data-cimg-pick]");
      if (cimgPick && typeof callbacks.onSelectCastleImage === "function") {
        callbacks.onSelectCastleImage(parseInt(cimgPick.getAttribute("data-cimg-pick"), 10));
        return;
      }

      var cimgAct = t.closest("[data-cimg-act]");
      if (cimgAct && typeof callbacks.onCastleImageAction === "function") {
        callbacks.onCastleImageAction(cimgAct.getAttribute("data-cimg-act"), parseInt(cimgAct.getAttribute("data-cimg-idx"), 10));
        return;
      }

      var clvlAdd = t.closest("[data-clvl-add]");
      if (clvlAdd) {
        var w1 = clvlAdd.closest("[data-castle-levels]");
        if (w1) collectCastleLevels(w1, -1, true);
        return;
      }

      var clvlDel = t.closest("[data-clvl-del]");
      if (clvlDel) {
        var w2 = clvlDel.closest("[data-castle-levels]");
        if (w2) collectCastleLevels(w2, parseInt(clvlDel.getAttribute("data-clvl-del"), 10), false);
        return;
      }

      var rPickBtn = t.closest("[data-rinsp-pick]");
      if (rPickBtn) {
        var rSp = resolveSpan(rPickBtn);
        var rPk = rPickBtn.getAttribute("data-rinsp-pick");
        var rKind = rPickBtn.getAttribute("data-pick-kind") || "tex";
        var rLbl = rPickBtn.getAttribute("data-pick-lbl") || rPk;
        var rBlk = (rSp && currentState && currentState.parsed && currentState.parsed.rawText)
          ? currentState.parsed.rawText.slice(rSp.innerBegin, rSp.innerEnd)
          : "";
        var curR = E().findBlockProp(rBlk, rPk);
        openAssetPickerModal({
          kind: rKind,
          title: rLbl,
          currentValue: curR.found ? curR.value : "",
          assetStore: currentState ? currentState.assetStore : null,
          onPick: function (relPath) {
            commitSpan(rSp, [[rPk, E().quoteStr(relPath)]]);
          }
        });
        return;
      }

      var lineRow = t.closest(".azmn-sc-line[data-jump-line]");
      if (lineRow && typeof callbacks.onJumpLine === "function") {
        callbacks.onJumpLine(parseInt(lineRow.getAttribute("data-jump-line"), 10));
      }
    });

    elContainer.addEventListener("change", function (ev) {
      var el = ev.target;
      if (!el || el.disabled) return;

      if (el.hasAttribute("data-castle-title")) {
        if (typeof callbacks.onSetCastleTitle === "function") callbacks.onSetCastleTitle(el.value);
        return;
      }

      if (el.hasAttribute("data-clvl-idx")) {
        var w = el.closest("[data-castle-levels]");
        if (w) collectCastleLevels(w, -1, false);
        return;
      }

      var sp = resolveSpan(el);
      if (!sp) return;

      if (el.hasAttribute("data-rinsp-str")) {
        commitSpan(sp, [[el.getAttribute("data-rinsp-str"), E().quoteStr(el.value)]]);
        return;
      }
      if (el.hasAttribute("data-rinsp-bool")) {
        commitSpan(sp, [[el.getAttribute("data-rinsp-bool"), el.checked ? "1" : "0"]]);
        return;
      }
      if (el.hasAttribute("data-rinsp-int")) {
        var minStr = el.getAttribute("data-rinsp-min");
        var v = parseInt(el.value, 10);
        if (!isFinite(v)) v = 0;
        if (minStr !== "" && minStr != null) v = Math.max(parseInt(minStr, 10), v);
        commitSpan(sp, [[el.getAttribute("data-rinsp-int"), String(v)]]);
        return;
      }
      if (el.hasAttribute("data-rinsp-vec")) {
        var vk = el.getAttribute("data-rinsp-vec");
        var vc = parseInt(el.getAttribute("data-rinsp-vc"), 10) || 2;
        var vd = parseInt(el.getAttribute("data-rinsp-vd"), 10);
        if (!isFinite(vd)) vd = 3;
        var row = el.closest(".azmn-vec");
        var vecInputs = row ? row.querySelectorAll('input[data-rinsp-vec="' + vk + '"]') : [];
        var vals = [];
        for (var i = 0; i < vc; i++) {
          var nv = vecInputs[i] ? parseFloat(vecInputs[i].value) : 0;
          vals.push(isFinite(nv) ? nv : 0);
        }
        commitSpan(sp, [[vk, E().joinFloats(vals, vc, vd)]]);
        return;
      }
      if (el.hasAttribute("data-rinsp-col") || el.hasAttribute("data-rinsp-cola")) {
        var ck = el.getAttribute("data-rinsp-col") || el.getAttribute("data-rinsp-cola");
        var cRow = el.closest(".azmn-col-row");
        var pick = cRow ? cRow.querySelector('input[data-rinsp-col="' + ck + '"]') : null;
        var alpha = cRow ? cRow.querySelector('input[data-rinsp-cola="' + ck + '"]') : null;
        var ch = pick ? (parseInt(pick.getAttribute("data-rinsp-ch"), 10) || 4) : 4;
        var rgb = hexToRgb01(pick ? pick.value : "#ffffff");
        if (ch === 3) {
          commitSpan(sp, [[ck, E().joinFloats([rgb[0], rgb[1], rgb[2]], 3, 3)]]);
        } else {
          var a = alpha ? clamp01(parseFloat(alpha.value)) : 1;
          commitSpan(sp, [[ck, E().joinFloats([rgb[0], rgb[1], rgb[2], a], 4, 3)]]);
        }
      }
    });

    return {
      render: render,
      refreshThumbs: function (assetStore) { drawTextureThumbsFor(elContainer, assetStore); },
      invalidateCatalog: function () { catalogCache = null; }
    };
  }

  win.AzMenuInspector = {
    createInspector: createInspector,
    createResourceInspector: createResourceInspector
  };
})(window);
