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

  function collectAssetLists(assetStore) {
    var textures = Object.create(null);
    var models = Object.create(null);
    var levels = Object.create(null);
    var audio = Object.create(null);

    function addPath(raw) {
      var p = P().normRel(raw);
      if (!p) return;
      var low = p.toLowerCase();
      if (/\.(tga|png|jpg|jpeg|bmp|webp)$/.test(low)) textures[p] = true;
      else if (/\.mmd$/.test(low)) models[p] = true;
      else if (/^levels\/[^/]+\.txt$/.test(low)) levels[p] = true;
      else if (/\.(ogg|wav|mp3)$/.test(low)) audio[p] = true;
    }

    if (win.AzGameFs && typeof win.AzGameFs.listFiles === "function") {
      var gf = win.AzGameFs.listFiles();
      for (var i = 0; i < gf.length; i++) {
        var g = gf[i];
        addPath(typeof g === "string" ? g : (g && (g.rel || g.path)));
      }
    }
    if (win.AzIdeFs && typeof win.AzIdeFs.listFiles === "function" &&
        win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
      var pf = win.AzIdeFs.listFiles();
      for (var j = 0; j < pf.length; j++) {
        var f = pf[j];
        if (!f || !f.path) continue;
        var clean = P().normRel(f.path).replace(/^resmod\//i, "");
        addPath(clean);
      }
    }

    var menuIds = [];
    if (assetStore && typeof assetStore.listMenuScriptFiles === "function") {
      var files = assetStore.listMenuScriptFiles(false);
      var gr = P().buildMenuMapGraph(files);
      menuIds = Object.keys(gr.byMenuId || {}).sort();
    }

    return {
      textures: Object.keys(textures).sort(),
      models: Object.keys(models).sort(),
      levels: Object.keys(levels).sort(),
      audio: Object.keys(audio).sort(),
      menuIds: menuIds
    };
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
      var cat = getCatalog(assetStore, false);
      function mk(id, list) {
        var h = '<datalist id="' + dlPrefix + id + '">';
        var max = Math.min(list.length, 400);
        for (var i = 0; i < max; i++) h += '<option value="' + esc(list[i]) + '">';
        return h + "</datalist>";
      }
      return mk("tex", cat.textures) + mk("mmd", cat.models) + mk("lvl", cat.levels) + mk("aud", cat.audio) + mk("mid", cat.menuIds);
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
        var inner;
        if (opts.multiline) {
          var rows = Math.max(2, Math.min(8, val.split("\n").length + 1));
          inner = '<textarea class="azmn-inp azmn-ta" rows="' + rows + '" data-insp-str="' + esc(keyPath) + '"' + disAttr + '>' + esc(val) + "</textarea>";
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
        var h = '<div class="azmn-asset-row">' +
          '<input type="text" class="azmn-inp" value="' + esc(val) + '" data-insp-str="' + esc(keyPath) + '" list="' + dlPrefix + 'tex"' + disAttr + ' spellcheck="false">' +
          (clean ? '<button type="button" class="azmn-icon-btn" data-open-asset="' + esc(clean) + '" title="' + esc(T("Открыть текстуру", "Open texture")) + '">↗</button>' : "") +
        "</div>";
        if (clean) {
          h += '<div class="azmn-tex-prev"><canvas class="azmn-tex-thumb" width="64" height="44" data-insp-tex="' + esc(clean) + '"></canvas>' +
            '<span class="azmn-mini-dim">' + esc(P().baseName(clean)) + "</span></div>";
        }
        return rowWrap(label, keyPath, h);
      }

      function assetLinkField(label, keyPath, listId, tag) {
        var p = propOf(keyPath);
        var val = p.found ? p.value : "";
        var clean = P().normRel(val);
        var h = '<div class="azmn-asset-row">' +
          '<input type="text" class="azmn-inp" value="' + esc(val) + '" data-insp-str="' + esc(keyPath) + '" list="' + dlPrefix + listId + '"' + disAttr + ' spellcheck="false">' +
          (clean ? '<button type="button" class="azmn-icon-btn" data-open-asset="' + esc(clean) + '" title="' + esc(T("Открыть файл", "Open file")) + '">↗</button>' : "") +
        "</div>";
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
        html += strField(T("Подсказка по умолч.", "Empty help"), "$help_empty");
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
        if (!b.isImageButton) html += strField(T("Текст", "Text"), "$text");
        if (b.isHotkeyButton || propOf("$caption").found) html += strField(T("Подпись", "Caption"), "$caption/$text");
        html += strField(T("Подсказка", "Help"), "$help");
        html += strField(T("Предупрежд.", "Warning"), "$warning");
        if (b.isHotkeyButton || propOf("$lock").found) html += strField("$lock", "$lock");
        if (b.isHotkeyButton) html += strField("$help_key", "$help_key");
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
        html += strField(T("Содержимое", "Content"), "$text", { multiline: true });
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
        html += strField(T("Подпись", "Caption"), "$caption/$text");
        html += strField(T("Подсказка", "Help"), "$help");
        html += strField(T("Предупрежд.", "Warning"), "$warning");
        if (propOf("$lock").found) html += strField("$lock", "$lock");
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
        html += strField(T("Подпись", "Caption"), "$caption/$text");
        html += strField(T("Подсказка", "Help"), "$help");
        html += strField(T("Предупрежд.", "Warning"), "$warning");
        html += boolField("$unreg_enabled", "$unreg_enabled", true);
        html += numVecField(T("Диапазон", "Range"), "$range", 2, 0.05, [0, 1], [item.rangeMin, item.rangeMax], 3);
        html += groupEnd();
      } else if (sel.type === "model") {
        html += groupStart("geometry", T("3D Трансформация", "3D Transform"));
        html += numVecField(T("Позиция", "Position"), "$pos", 3, 0.1, [0, 0, -10], [item.posX, item.posY, item.posZ], 3);
        html += numVecField(T("Ориентация", "Orient"), "$orient", 3, 0.05, [0, 0, 0], [item.orientX, item.orientY, item.orientZ], 3);
        html += numVecField(T("Вращение", "Rotate"), "$rotate", 3, 0.05, [0, 0, 0], [item.rotateX, item.rotateY, item.rotateZ], 3);
        html += groupEnd();

        html += groupStart("behavior", T("Анимация", "Animation"));
        html += numVecField("$anim_range", "$anim_range", 2, 1, [0, 0], item.hasAnimRange ? [item.animRangeStart, item.animRangeEnd] : null, 0);
        html += numVecField("$anim_fps", "$anim_fps", 1, 0.5, [10], [item.animFps], 2);
        html += intField("$frame", "$frame", item.frame || 0, 0);
        html += numVecField(T("Ось качания", "Swing axis"), "$axis", 3, 0.05, [0, 1, 0], item.hasAxis ? [item.axisX, item.axisY, item.axisZ] : null, 3);
        html += numVecField("$aspeed", "$aspeed", 1, 0.05, [1], [item.aspeed], 3);
        html += numVecField("$aamp", "$aamp", 1, 0.05, [0.5], [item.aamp], 3);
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
        html += strField("$help", "$help");
        html += strField("$help_demo", "$help_demo");
        html += strField("$start_play", "$start_play");
        html += strField("$start_demo", "$start_demo");
        html += strField("$warning", "$warning");
        html += strField("$lock", "$lock");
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
        html += strField(T("Тропа текст", "Road text"), "$text_castle/$text", { multiline: true });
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
      if (!assetStore) return;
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
        commit([[vk, E().joinFloats(vals, vc, vd)]]);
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

  win.AzMenuInspector = {
    createInspector: createInspector
  };
})(window);
