(function () {
  "use strict";

  var editors = [];
  var mounted = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  var fallbackBox = null;
  var fallbackHandle = null;

  function getHandle(box) {
    if (!box) return null;
    if (mounted) return mounted.get(box) || null;
    return box === fallbackBox ? fallbackHandle : null;
  }

  function setHandle(box, handle) {
    if (!box) return;
    if (mounted) {
      if (handle) mounted.set(box, handle);
      else mounted.delete(box);
      return;
    }
    if (handle) {
      fallbackBox = box;
      fallbackHandle = handle;
    } else if (box === fallbackBox) {
      fallbackBox = null;
      fallbackHandle = null;
    }
  }

  function register(editor) {
    if (!editor || !editor.id || typeof editor.match !== "function" || typeof editor.render !== "function") {
      return;
    }
    editors = editors.filter(function (e) { return e.id !== editor.id; });
    editors.push({
      id: String(editor.id),
      priority: Number(editor.priority) || 0,
      match: editor.match,
      render: editor.render
    });
    editors.sort(function (a, b) { return b.priority - a.priority; });
  }

  function find(ctx) {
    for (var i = 0; i < editors.length; i++) {
      try {
        if (editors[i].match(ctx)) return editors[i];
      } catch (_) {}
    }
    return null;
  }

  function unmount(box) {
    if (!box) return;
    var h = getHandle(box);
    if (h && typeof h.dispose === "function") {
      try { h.dispose(); } catch (_) {}
    }
    setHandle(box, null);
    box.classList.remove("is-custom-editor");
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
      var t = ev.target;
      if (t && /^(INPUT|TEXTAREA|SELECT|OPTION|BUTTON|LABEL|A)$/.test((t.tagName || "").toUpperCase())) return;
      if (t && t.closest && t.closest("input, textarea, select, button, label, a")) return;
      try { box.focus({ preventScroll: true }); } catch (_) {}
    }, true);
  }

  function isActiveBox(box) {
    if (!box || !getHandle(box)) return false;
    if (box.classList.contains("hidden")) return false;
    if (window._azGameHasFocus) return false;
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
    setHandle(box, handle && typeof handle === "object" ? handle : {});
    return true;
  }

  function applyI18n(box) {
    var h = getHandle(box);
    if (h && typeof h.onI18n === "function") {
      try { h.onI18n(); } catch (_) {}
    }
  }

  function isMounted(box) {
    return !!getHandle(box);
  }

  window.AzCustomEditors = {
    register: register,
    find: find,
    mount: mount,
    unmount: unmount,
    applyI18n: applyI18n,
    isMounted: isMounted,
    isActiveBox: isActiveBox,
    list: function () { return editors.map(function (e) { return e.id; }); }
  };
})();
