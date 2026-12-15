(function (root, factory) {
  var api = factory(root);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.AzCustomEditors = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function (win) {
  "use strict";

  var hasDom = typeof document !== "undefined";
  var T = function (ru, en) {
    return (win && win.AF && typeof win.AF.t === "function") ? win.AF.t(ru, en) : en;
  };

  /* ---------- Azangara Text Script Pattern Detector ---------- */
  function stripAzComments(text) {
    var s = String(text == null ? "" : text);
    var n = s.length;
    var out = new Array(n);
    var inStr = false;
    for (var i = 0; i < n; i++) {
      var ch = s.charCodeAt(i);
      if (inStr) {
        out[i] = s[i];
        if (ch === 92 && i + 1 < n) { // backslash
          out[i + 1] = s[i + 1];
          i++;
        } else if (ch === 34) { // '"'
          inStr = false;
        }
        continue;
      }
      if (ch === 34) {
        inStr = true;
        out[i] = '"';
        continue;
      }
      if (ch === 59) { // ';'
        out[i] = " ";
        i++;
        while (i < n && s.charCodeAt(i) !== 10 && s.charCodeAt(i) !== 13) {
          out[i] = " ";
          i++;
        }
        if (i < n) out[i] = s[i];
        continue;
      }
      if (ch === 47 && i + 1 < n && s.charCodeAt(i + 1) === 47) { // //
        out[i] = " ";
        out[i + 1] = " ";
        i += 2;
        while (i < n && s.charCodeAt(i) !== 10 && s.charCodeAt(i) !== 13) {
          out[i] = " ";
          i++;
        }
        if (i < n) out[i] = s[i];
        continue;
      }
      if (ch === 47 && i + 1 < n && s.charCodeAt(i + 1) === 42) { // /* */
        out[i] = " ";
        out[i + 1] = " ";
        i += 2;
        while (i < n) {
          var c2 = s.charCodeAt(i);
          if (c2 === 42 && i + 1 < n && s.charCodeAt(i + 1) === 47) {
            out[i] = " ";
            out[i + 1] = " ";
            i++;
            break;
          }
          out[i] = (c2 === 10 || c2 === 13) ? s[i] : " ";
          i++;
        }
        continue;
      }
      out[i] = s[i];
    }
    return out.join("");
  }

  var TEXT_KIND_META = {
    animation: { ru: "AzScript · Анимация", en: "AzScript · Anim", badge: "ANIM" },
    font:      { ru: "AzScript · Шрифт",    en: "AzScript · Font", badge: "FONT" },
    menu_cfg:  { ru: "AzScript · Конфиг меню", en: "AzScript · Menu CFG", badge: "MCFG" },
    menu:      { ru: "AzScript · Меню",     en: "AzScript · Menu", badge: "MENU" },
    castles:   { ru: "AzScript · Замки",    en: "AzScript · Castles", badge: "CASTLE" },
    particles: { ru: "AzScript · Частицы",  en: "AzScript · Particles", badge: "FX" },
    monsters:  { ru: "AzScript · Монстры",  en: "AzScript · Monsters", badge: "MOB" },
    bonuses:   { ru: "AzScript · Бонусы",   en: "AzScript · Bonuses", badge: "BONUS" },
    player:    { ru: "AzScript · Игрок",    en: "AzScript · Player", badge: "PLAYER" },
    camera:    { ru: "AzScript · Камера",   en: "AzScript · Camera", badge: "CAM" },
    scores:    { ru: "AzScript · Рекорды",  en: "AzScript · Scores", badge: "SCORE" },
    dialog:    { ru: "AzScript · Диалог",   en: "AzScript · Dialog", badge: "DLG" },
    level:       { ru: "AzScript · Уровень",  en: "AzScript · Level", badge: "LEVEL" },
    room_source: { ru: "AzScript · Комната",  en: "AzScript · Room",  badge: "ROOM" },
    pack:        { ru: "AzScript · Пак карт", en: "AzScript · Map Pack", badge: "PACK" },
    script:      { ru: "AzScript",            en: "AzScript", badge: "SCRIPT" },
    plain:     { ru: "Текст",               en: "Text", badge: "TXT" }
  };

  function makeKindResult(kind, tokens) {
    var m = TEXT_KIND_META[kind] || TEXT_KIND_META.plain;
    return {
      kind: kind,
      isGameScript: kind !== "plain",
      labelRu: m.ru,
      labelEn: m.en,
      badge: m.badge,
      tokens: tokens
    };
  }

  function detectTextKind(path, text) {
    var raw = String(text == null ? "" : text);
    var isMisPath = /\.mis$/i.test(String(path || ""));
    if (!raw || raw.indexOf("$") === -1) {
      return makeKindResult(isMisPath ? "pack" : "plain", []);
    }
    var sample = raw.length > 262144 ? raw.slice(0, 262144) : raw;
    var clean = stripAzComments(sample);

    // Strip single-line quoted strings so "$menu {" inside prose cannot false-trigger,
    // while orphan quotes from commented-out multiline strings (e.g. level_1.txt) never swallow blocks.
    var noStr = clean.replace(/"(?:\\.|[^"\\\r\n])*"/g, '""');

    var blockSet = Object.create(null);
    var tokens = [];
    var reBlock = /(?:^|[\s{}])\$([a-zA-Z_][a-zA-Z0-9_]*)\s*\{/g;
    var m;
    while ((m = reBlock.exec(noStr)) !== null) {
      var tok = m[1].toLowerCase();
      if (!blockSet[tok]) {
        blockSet[tok] = true;
        tokens.push("$" + tok);
        if (tokens.length >= 64) break;
      }
    }

    function has(k) { return !!blockSet[k]; }
    function hasAny(list) {
      for (var i = 0; i < list.length; i++) {
        if (blockSet[list[i]]) return true;
      }
      return false;
    }

    if (has("animation") && hasAny(["frameset", "anim_bbox", "anim_bbox_entity"])) {
      return makeKindResult("animation", tokens);
    }
    if (has("chars_data") && hasAny(["char", "textures"])) {
      return makeKindResult("font", tokens);
    }
    if (has("menu_fonts") || (has("input_field") && has("cursor_arrow"))) {
      return makeKindResult("menu_cfg", tokens);
    }
    if (has("header") && hasAny([
      "images", "images_anim", "menu_items", "static_text",
      "text_buttons", "img_buttons", "hotkey_buttons",
      "castle_buttons", "lists", "sliders",
      "tables", "pages", "percent_str", "time_str", "total_str",
      "reg_url", "models", "help_colors", "enabled_castles"
    ])) {
      return makeKindResult("menu", tokens);
    }
    if (has("particle_system")) return makeKindResult("particles", tokens);
    if (has("castle")) return makeKindResult("castles", tokens);
    if (has("monsters") && has("monster")) return makeKindResult("monsters", tokens);
    if (has("bonus_fx")) return makeKindResult("bonuses", tokens);
    if (has("player")) return makeKindResult("player", tokens);
    if (has("camera")) return makeKindResult("camera", tokens);
    if (has("score")) return makeKindResult("scores", tokens);
    if (hasAny(["d3d_dialog", "dlg_start", "dlg_reg"])) return makeKindResult("dialog", tokens);
    if (has("rooms") && (has("maze") || has("room"))) return makeKindResult("level", tokens);
    if (has("geometry") && (has("statics") || /^\s*\$row\s+"/m.test(clean))) return makeKindResult("room_source", tokens);
    if (tokens.length > 0) return makeKindResult("script", tokens);

    var isMisPath = /\.mis$/i.test(String(path || ""));
    if (isMisPath || (/^\s*\$new_menu\s+"/m.test(clean) && (/^\s*\$name\s+"/m.test(clean) || /^\s*\$id\s+\d+/m.test(clean) || /^\s*\$preview\s+"/m.test(clean)))) {
      return makeKindResult("pack", []);
    }

    // Flat AzScript directives without braces (require >= 2 lines starting with "$ident ")
    var dirMatches = noStr.match(/^\s*\$[a-zA-Z_][a-zA-Z0-9_]*[ \t]+[^\r\n]+$/gm);
    if (dirMatches && dirMatches.length >= 2) {
      return makeKindResult("script", []);
    }

    return makeKindResult("plain", []);
  }

  /* ---------- Custom Editor Registry & Shell Chrome ---------- */
  var editors = [];
  var entries = []; // { host, editor, handle, observer, injecting }
  var hostControls = null;

  var ICON_GAME_SPLIT =
    '<svg class="azce-chrome-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="1.75" y="2.5" width="12.5" height="11" rx="1.6"/>' +
      '<line x1="9.25" y1="2.5" x2="9.25" y2="13.5"/>' +
      '<polygon points="11.2,6.1 13.1,8 11.2,9.9" fill="currentColor" stroke="none"/>' +
    '</svg>';

  var ICON_FULL_WIDTH =
    '<svg class="azce-chrome-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M5.5 2.5H2.5v3M10.5 2.5h3v3M13.5 10.5v3h-3M2.5 10.5v3h3"/>' +
    '</svg>';

  function findEntry(box) {
    if (!box) return null;
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].host === box) return entries[i];
    }
    return null;
  }

  function syncEntryChrome(entry) {
    if (!hasDom || !entry || !entry.host || !hostControls) return;
    if (!entry.editor || !entry.editor.fullWidth) return;
    var root = entry.host.querySelector(".azce-root");
    if (!root) return;
    var head = root.querySelector(":scope > .azce-head") || root.querySelector(".azce-head");
    if (!head) return;
    var actions = head.querySelector(".azce-head-actions");
    if (!actions) return;

    var canSplit = !hostControls.canToggleGame || !!hostControls.canToggleGame();
    var gameShown = !!(hostControls.isGameVisible && hostControls.isGameVisible());
    var label = gameShown ? T("Шире", "Wide") : T("Игра", "Game");
    var tip = gameShown
      ? T("Скрыть игру и раскрыть редактор на всю ширину", "Hide game and expand editor full width")
      : T("Показать игру рядом с редактором", "Show game viewport side-by-side");

    entry.injecting = true;
    try {
      var btn = actions.querySelector(".azce-shell-game");
      if (!btn) {
        btn = document.createElement("button");
        btn.type = "button";
        btn.className = "azce-btn azce-shell-game";
        btn.addEventListener("click", function (ev) {
          ev.stopPropagation();
          if (hostControls && typeof hostControls.toggleGame === "function") {
            hostControls.toggleGame();
          }
        });
        actions.appendChild(btn);
      } else if (actions.lastElementChild !== btn) {
        actions.appendChild(btn);
      }
      btn.style.display = canSplit ? "" : "none";
      btn.title = tip;
      btn.setAttribute("aria-label", tip);
      btn.classList.toggle("is-active", gameShown);
      var key = (gameShown ? "w:" : "g:") + label;
      if (btn.dataset.stateKey !== key) {
        btn.innerHTML = (gameShown ? ICON_FULL_WIDTH : ICON_GAME_SPLIT) + "<span>" + label + "</span>";
        btn.dataset.stateKey = key;
      }
    } finally {
      entry.injecting = false;
    }
  }

  function syncChrome() {
    for (var i = 0; i < entries.length; i++) {
      syncEntryChrome(entries[i]);
    }
  }

  function setHostControls(api) {
    hostControls = api || null;
    syncChrome();
  }

  var focusWired = typeof WeakSet !== "undefined" ? new WeakSet() : null;

  function ensureBoxFocusBehavior(box) {
    if (!box) return;
    if (!box.hasAttribute("tabindex")) box.setAttribute("tabindex", "-1");
    if (focusWired) {
      if (focusWired.has(box)) return;
      focusWired.add(box);
    } else if (box._azceFocusWired) {
      return;
    } else {
      box._azceFocusWired = true;
    }
    box.addEventListener("pointerdown", function (ev) {
      if (win && typeof win.AzSetGameFocus === "function") win.AzSetGameFocus(false);
      var t = ev.target;
      if (t && /^(INPUT|TEXTAREA|SELECT|OPTION|BUTTON|LABEL|A)$/.test((t.tagName || "").toUpperCase())) return;
      if (t && t.closest && t.closest("input, textarea, select, button, label, a")) return;
      try { box.focus({ preventScroll: true }); } catch (_) {}
    }, true);
  }

  function register(editor) {
    if (!editor || !editor.id || typeof editor.match !== "function" || typeof editor.render !== "function") {
      return;
    }
    editors = editors.filter(function (e) { return e.id !== editor.id; });
    editors.push({
      id: String(editor.id),
      priority: Number(editor.priority) || 0,
      kind: editor.kind || "binary",
      fullWidth: !!editor.fullWidth,
      labelRu: editor.labelRu || "",
      labelEn: editor.labelEn || "",
      match: editor.match,
      render: editor.render
    });
    editors.sort(function (a, b) { return b.priority - a.priority; });
  }

  function find(ctx) {
    var wantKind = (ctx && ctx.kind) ? ctx.kind : "binary";
    for (var i = 0; i < editors.length; i++) {
      var ed = editors[i];
      if (ed.kind !== "any" && ed.kind !== wantKind) continue;
      try {
        if (ed.match(ctx)) return ed;
      } catch (_) {}
    }
    return null;
  }

  function unmount(box) {
    var entry = findEntry(box);
    if (!entry) {
      if (box && box.classList) box.classList.remove("is-custom-editor");
      return;
    }
    if (entry.observer) {
      try { entry.observer.disconnect(); } catch (_) {}
      entry.observer = null;
    }
    if (entry.handle && typeof entry.handle.dispose === "function") {
      try { entry.handle.dispose(); } catch (_) {}
    }
    entries = entries.filter(function (e) { return e !== entry; });
    if (entry.host && entry.host.classList) {
      entry.host.classList.remove("is-custom-editor");
    }
  }

  function isActiveBox(box) {
    if (!hasDom || !box || !findEntry(box)) return false;
    if (!box.isConnected || box.classList.contains("hidden")) return false;
    if (box.parentElement && box.parentElement.classList.contains("hidden")) return false;
    if (win && win._azGameHasFocus) return false;
    var ae = document.activeElement;
    if (!ae || ae === document.body || ae === document.documentElement) return true;
    if (box.contains(ae)) return true;
    var wb = document.getElementById("ideWorkbench");
    if (wb && wb.contains(ae)) return true;
    return false;
  }

  function mount(box, ctx) {
    if (!box || !ctx) return false;
    var ed = find(ctx);
    if (!ed) {
      unmount(box);
      return false;
    }
    unmount(box);
    ensureBoxFocusBehavior(box);
    box.classList.add("is-custom-editor");
    var handle = ed.render(box, ctx);
    if (handle === false) {
      box.classList.remove("is-custom-editor");
      return false;
    }
    var entry = {
      host: box,
      editor: ed,
      handle: (handle && typeof handle === "object") ? handle : {},
      observer: null,
      injecting: false
    };
    entries.push(entry);
    syncEntryChrome(entry);
    if (typeof MutationObserver !== "undefined") {
      entry.observer = new MutationObserver(function () {
        if (entry.injecting) return;
        syncEntryChrome(entry);
      });
      entry.observer.observe(box, { childList: true, subtree: true });
    }
    return true;
  }

  function applyI18n(box) {
    var entry = findEntry(box);
    if (!entry) return;
    if (entry.handle && typeof entry.handle.onI18n === "function") {
      try { entry.handle.onI18n(); } catch (_) {}
    }
    syncEntryChrome(entry);
  }

  function applyI18nAll() {
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      if (entry.handle && typeof entry.handle.onI18n === "function") {
        try { entry.handle.onI18n(); } catch (_) {}
      }
      syncEntryChrome(entry);
    }
  }

  function notifyVisibility(box, active) {
    var entry = findEntry(box);
    if (!entry) return;
    if (active) {
      syncEntryChrome(entry);
      if (entry.handle && typeof entry.handle.onActivate === "function") {
        try { entry.handle.onActivate(); } catch (_) {}
      }
    } else if (entry.handle && typeof entry.handle.onDeactivate === "function") {
      try { entry.handle.onDeactivate(); } catch (_) {}
    }
  }

  function notifyTextUpdate(box, text) {
    var entry = findEntry(box);
    if (entry && entry.handle && typeof entry.handle.onTextUpdate === "function") {
      try { entry.handle.onTextUpdate(text); } catch (_) {}
    }
  }

  function notifyDirtyChange(box, dirty) {
    var entry = findEntry(box);
    if (entry && entry.handle && typeof entry.handle.onDirtyChange === "function") {
      try { entry.handle.onDirtyChange(!!dirty); } catch (_) {}
    }
  }

  function isMounted(box) {
    return !!findEntry(box);
  }

  function getActiveMeta(box) {
    var entry = findEntry(box);
    if (!entry || !entry.editor) return null;
    return {
      id: entry.editor.id,
      fullWidth: !!entry.editor.fullWidth,
      labelRu: entry.editor.labelRu,
      labelEn: entry.editor.labelEn
    };
  }

  function wantsFullWidth(box) {
    var entry = findEntry(box);
    return !!(entry && entry.editor && entry.editor.fullWidth);
  }

  return {
    register: register,
    find: find,
    mount: mount,
    unmount: unmount,
    applyI18n: applyI18n,
    applyI18nAll: applyI18nAll,
    notifyVisibility: notifyVisibility,
    notifyTextUpdate: notifyTextUpdate,
    notifyDirtyChange: notifyDirtyChange,
    isMounted: isMounted,
    isActiveBox: isActiveBox,
    getActiveMeta: getActiveMeta,
    wantsFullWidth: wantsFullWidth,
    setHostControls: setHostControls,
    syncChrome: syncChrome,
    stripAzComments: stripAzComments,
    detectTextKind: detectTextKind,
    list: function () { return editors.map(function (e) { return e.id; }); }
  };
});
