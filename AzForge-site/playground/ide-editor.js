/* AzForge Web IDE — VS Code-style Multi-File Workbench Shell & Monaco Wrapper */
(function () {
  "use strict";

  var $ = function (s, c) { return (c || document).querySelector(s); };
  var T = function (ru, en) { return (window.AF && window.AF.t) ? window.AF.t(ru, en) : en; };

  var SIDEBAR_KEY = "azforge-ide-sidebar";
  var SPLIT_KEY = "azforge-ide-split";
  var LAYOUT_KEY = "azforge-ide-layout-v2";
  var ensureConsoleVisibleFn = null;
  var resetLayoutFn = null;
  var refreshSplitterTitlesFn = null;
  var setAutoFullWidthFn = null;
  var toggleGameSplitFn = null;
  var isGameVisibleFn = null;
  var ensureGameVisibleFn = null;
  var MONACO_VERSION = "0.52.2";
  var MONACO_BASES = [
    "vendor/monaco/vs",
    "https://cdn.jsdelivr.net/npm/monaco-editor@" + MONACO_VERSION + "/min/vs",
    "https://unpkg.com/monaco-editor@" + MONACO_VERSION + "/min/vs"
  ];

  var state = {
    monaco: null,
    editor: null,
    models: {},           // path -> ITextModel
    modelSubs: {},        // path -> IDisposable
    monacoLoading: false,
    monacoFailed: false,
    ready: false,
    activeTab: "welcome", // "welcome" | relative project path | "@game/<rel>"
    openTabs: ["welcome"],
    sidebarOpen: false,
    sidebarMode: "explorer", // "explorer" | "gamefs"
    suppressModelSave: false,
    selectedDir: "",      // target directory for New File / New Folder / Upload
    collapsedDirs: {},    // dirPath -> true
    dirtyFiles: {},       // path -> true
    binPanes: {},         // tabId -> { el, blobUrl, isTextCustom?, syncedVersion? }
    textViewModes: {},    // tabId -> "custom" | "code"
    textVersions: {},     // tabId -> number
    pendingText: {},      // tabId -> string (edited in visual mode before Monaco model exists)
    clangDiags: [],
    manifestDiags: [],
    bottomTab: "console", // "console" | "problems" | "io"
    defaultSource: "",
    onBuild: null,
    onProjectSwitch: null,
    switchChain: Promise.resolve(),
    previewBlobUrl: "",
    inlineForm: null,     // { kind, baseDir, oldPath, value }
    newProjOpen: false,
    deleteProjArmed: false
  };

  function FS() { return window.AzIdeFs; }
  function GFS() { return window.AzGameFs; }
  var GAME_TAB_PREFIX = "@game/";
  function isGameTab(tabId) { return typeof tabId === "string" && tabId.indexOf(GAME_TAB_PREFIX) === 0; }
  function gameRelOf(tabId) { return isGameTab(tabId) ? tabId.slice(GAME_TAB_PREFIX.length) : ""; }
  function gameTabId(rel) { return GAME_TAB_PREFIX + String(rel || "").replace(/^\/+/, ""); }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function currentThemeName() {
    return document.body.getAttribute("data-theme") === "light" ? "azforge-light" : "azforge-dark";
  }

  function langForPath(path) {
    var ext = FS() ? FS().extOf(path) : "";
    if (ext === ".cpp" || ext === ".cc" || ext === ".cxx" || ext === ".c" ||
        ext === ".h" || ext === ".hpp" || ext === ".hh" || ext === ".inl") return "cpp";
    if (ext === ".json") return "azjson";
    if (ext === ".slnx" || ext === ".vcxproj" || ext === ".filters" || ext === ".props" || ext === ".targets" || ext === ".xml") return "azxml";
    if (ext === ".txt" || ext === ".cfg" || ext === ".mis") return "azscript";
    if (ext === ".ini") return "ini";
    return "plaintext";
  }

  function iconForPath(path) {
    if (path === "welcome") return { text: "✦", cls: "ic-welcome" };
    var ext = FS() ? FS().extOf(path) : "";
    if (ext === ".cpp" || ext === ".cc" || ext === ".cxx" || ext === ".c") return { text: "C++", cls: "ic-cpp" };
    if (ext === ".h" || ext === ".hpp" || ext === ".hh" || ext === ".inl") return { text: "H", cls: "ic-hdr" };
    if (ext === ".json") return { text: "{}", cls: "ic-json" };
    if (ext === ".txt" || ext === ".cfg" || ext === ".mis" || ext === ".ini") return { text: "$", cls: "ic-scr" };
    if (ext === ".png" || ext === ".bmp" || ext === ".jpg" || ext === ".jpeg" || ext === ".gif" || ext === ".tga" || ext === ".dds" || ext === ".webp" || ext === ".ico") return { text: "IMG", cls: "ic-img" };
    if (ext === ".ogg" || ext === ".wav" || ext === ".mp3") return { text: "AUD", cls: "ic-aud" };
    if (ext === ".mmd" || ext === ".azm") return { text: "3D", cls: "ic-mdl" };
    if (ext === ".room") return { text: "RM", cls: "ic-mdl" };
    if (ext === ".dat" || ext === ".sav") return { text: "DAT", cls: "ic-json" };
    if (ext === ".ps" || ext === ".vs" || ext === ".hlsl" || ext === ".glsl" || ext === ".shader") return { text: "FX", cls: "ic-hdr" };
    if (ext === ".slnx" || ext === ".sln" || ext === ".vcxproj" || ext === ".filters" || ext === ".props") return { text: "VS", cls: "ic-hdr" };
    if (ext === ".py") return { text: "PY", cls: "ic-scr" };
    if (ext === ".md") return { text: "MD", cls: "ic-txt" };
    var rec = FS() ? FS().getFile(path) : null;
    if (rec && rec.kind === "binary") return { text: "BIN", cls: "ic-bin" };
    return { text: "TXT", cls: "ic-txt" };
  }

  function baseName(path) {
    var i = path.lastIndexOf("/");
    return i >= 0 ? path.slice(i + 1) : path;
  }

  function defineAuroraThemesAndLanguages(monaco) {
    monaco.editor.defineTheme("azforge-dark", {
      base: "vs-dark",
      inherit: true,
      rules: [
        { token: "comment", foreground: "64748b", fontStyle: "italic" },
        { token: "keyword", foreground: "a5b4fc" },
        { token: "keyword.directive", foreground: "c4b5fd" },
        { token: "string", foreground: "6ee7b7" },
        { token: "string.include.identifier", foreground: "67e8f9" },
        { token: "number", foreground: "fcd34d" },
        { token: "type", foreground: "38bdf8" },
        { token: "variable", foreground: "67e8f9" },
        { token: "identifier", foreground: "e2e8f0" },
        { token: "delimiter", foreground: "94a3b8" },
        { token: "operator", foreground: "7dd3fc" }
      ],
      colors: {
        "editor.background": "#070c18",
        "editor.foreground": "#e2e8f0",
        "editor.lineHighlightBackground": "#111b31",
        "editor.lineHighlightBorder": "#1e293b55",
        "editorLineNumber.foreground": "#475569",
        "editorLineNumber.activeForeground": "#38bdf8",
        "editorCursor.foreground": "#22d3ee",
        "editor.selectionBackground": "#0ea5e944",
        "editor.inactiveSelectionBackground": "#0ea5e922",
        "editorIndentGuide.background1": "#1e293b",
        "editorIndentGuide.activeBackground1": "#38bdf855",
        "editorGutter.background": "#050914",
        "editorWidget.background": "#0d1527",
        "editorWidget.border": "#38bdf83d",
        "editorSuggestWidget.background": "#0c1426",
        "editorSuggestWidget.border": "#38bdf840",
        "editorSuggestWidget.selectedBackground": "#164e6388",
        "editorSuggestWidget.highlightForeground": "#67e8f9",
        "editorHoverWidget.background": "#0c1426",
        "editorHoverWidget.border": "#38bdf840",
        "minimap.background": "#060b16",
        "scrollbarSlider.background": "#64748b38",
        "scrollbarSlider.hoverBackground": "#38bdf855",
        "scrollbarSlider.activeBackground": "#38bdf880"
      }
    });

    monaco.editor.defineTheme("azforge-light", {
      base: "vs",
      inherit: true,
      rules: [
        { token: "comment", foreground: "64748b", fontStyle: "italic" },
        { token: "keyword", foreground: "4f46e5" },
        { token: "keyword.directive", foreground: "7c3aed" },
        { token: "string", foreground: "047857" },
        { token: "number", foreground: "b45309" },
        { token: "type", foreground: "0284c7" },
        { token: "variable", foreground: "0369a1" },
        { token: "identifier", foreground: "0f172a" },
        { token: "delimiter", foreground: "475569" }
      ],
      colors: {
        "editor.background": "#f8fafc",
        "editor.foreground": "#0f172a",
        "editor.lineHighlightBackground": "#eef2ff",
        "editorLineNumber.foreground": "#94a3b8",
        "editorLineNumber.activeForeground": "#4f46e5",
        "editorCursor.foreground": "#4f46e5",
        "editor.selectionBackground": "#6366f130",
        "editorGutter.background": "#f1f5f9",
        "editorWidget.background": "#ffffff",
        "editorWidget.border": "#cbd5e1",
        "editorSuggestWidget.background": "#ffffff",
        "editorSuggestWidget.border": "#c7d2fe",
        "editorSuggestWidget.selectedBackground": "#e0e7ff",
        "editorSuggestWidget.highlightForeground": "#4338ca",
        "editorHoverWidget.background": "#ffffff",
        "editorHoverWidget.border": "#c7d2fe",
        "minimap.background": "#f1f5f9"
      }
    });

    var langs = monaco.languages.getLanguages();
    if (!langs.some(function (l) { return l.id === "azjson"; })) {
      monaco.languages.register({ id: "azjson" });
      monaco.languages.setMonarchTokensProvider("azjson", {
        tokenizer: {
          root: [
            [/"([^"\\]|\\.)*"(?=\s*:)/, "type"],
            [/"([^"\\]|\\.)*"/, "string"],
            [/\b(?:true|false|null)\b/, "keyword"],
            [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, "number"],
            [/[{}[\],:]/, "delimiter"]
          ]
        }
      });
    }
    if (!langs.some(function (l) { return l.id === "azscript"; })) {
      monaco.languages.register({ id: "azscript" });
      monaco.languages.setMonarchTokensProvider("azscript", {
        tokenizer: {
          root: [
            [/\/\/.*$/, "comment"],
            [/\/\*/, "comment", "@comment"],
            [/\$[A-Za-z_][A-Za-z0-9_]*/, "keyword"],
            [/"([^"\\]|\\.)*"/, "string"],
            [/-?\d+(?:\.\d+)?/, "number"],
            [/[{}[\]()]/, "delimiter"]
          ],
          comment: [
            [/[^/*]+/, "comment"],
            [/\*\//, "comment", "@pop"],
            [/[/*]/, "comment"]
          ]
        }
      });
    }
    if (!langs.some(function (l) { return l.id === "azxml"; })) {
      monaco.languages.register({ id: "azxml" });
      monaco.languages.setMonarchTokensProvider("azxml", {
        tokenizer: {
          root: [
            [/<!--/, "comment", "@comment"],
            [/<\?[\w:-]+/, "keyword.directive", "@tag"],
            [/<\/?[\w:.-]+/, "type", "@tag"],
            [/\$\([^)]+\)/, "variable"]
          ],
          tag: [
            [/[/?]?>/, "type", "@pop"],
            [/[\w:.-]+(?=\s*=)/, "keyword"],
            [/"[^"]*"/, "string"],
            [/'[^']*'/, "string"],
            [/=/, "delimiter"]
          ],
          comment: [
            [/-->/, "comment", "@pop"],
            [/./, "comment"]
          ]
        }
      });
    }
  }

  /* ---------- VS Code-style in-editor Toast Notifications ---------- */
  function notify(title, detail, kind) {
    var host = $("#ideToasts");
    if (!host) return;
    var el = document.createElement("div");
    el.className = "ide-toast" + (kind ? (" is-" + kind) : "");
    el.setAttribute("role", "status");
    var glyph = kind === "ok" ? "✓" : (kind === "err" ? "!" : "i");
    el.innerHTML =
      '<span class="ide-toast-ic" aria-hidden="true">' + glyph + "</span>" +
      '<div class="ide-toast-body">' +
        '<div class="ide-toast-title">' + escHtml(title) + "</div>" +
        (detail ? ('<div class="ide-toast-sub">' + escHtml(detail) + "</div>") : "") +
      "</div>" +
      '<button type="button" class="ide-toast-close" aria-label="Close">×</button>';

    function dismiss() {
      if (el._gone) return;
      el._gone = true;
      el.classList.add("leaving");
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 180);
    }
    $(".ide-toast-close", el).addEventListener("click", dismiss);
    while (host.childElementCount >= 3) {
      host.removeChild(host.firstElementChild);
    }
    host.appendChild(el);
    setTimeout(dismiss, 4200);
  }

  function notifyConstructorSoon() {
    notify(
      "Coming soon",
      T(
        "Визуальный конструктор модов пока в разработке. Выбери C++, чтобы писать и запускать моды прямо сейчас.",
        "Visual mod constructor is still in development. Pick C++ to write and run mods right now."
      ),
      "info"
    );
  }

  /* ---------- Persistence & Live mod.json Validation ---------- */
  function persistTabState() {
    if (!FS() || !state.ready) return;
    var fileTabs = state.openTabs.filter(function (t) { return t !== "welcome" && !isGameTab(t); });
    FS().updateProjectMeta({
      openTabs: fileTabs,
      activeFile: (state.activeTab === "welcome" || isGameTab(state.activeTab)) ? (fileTabs[0] || "Mod.cpp") : state.activeTab
    });
  }

  function revalidateManifest(text) {
    if (!FS()) return;
    var rec = (typeof text === "string") ? { content: text } : FS().getFile("mod.json");
    state.manifestDiags = (rec && typeof rec.content === "string") ? FS().validateModJson(rec.content) : [];
    applyAllMarkersToMonaco();
    renderProblemsPanel();
    renderTabs();
    renderExplorer();
    updateStatusBar();
  }

  function getSavedTextForTab(path) {
    if (isGameTab(path)) {
      if (!GFS()) return null;
      var gr = GFS().readFile(gameRelOf(path));
      return (gr && gr.kind === "text") ? String(gr.text || "") : null;
    }
    if (!FS()) return null;
    var rec = FS().getFile(path);
    return (rec && rec.kind === "text") ? String(rec.content || "") : null;
  }

  function getLiveTextForTab(tabId) {
    if (!tabId || tabId === "welcome") return null;
    if (state.models[tabId]) return state.models[tabId].getValue();
    if (Object.prototype.hasOwnProperty.call(state.pendingText, tabId)) return state.pendingText[tabId];
    return getSavedTextForTab(tabId);
  }

  function notifyTextPaneDirty(tabId) {
    var pane = state.binPanes[tabId];
    if (pane && pane.isTextCustom && pane.el && window.AzCustomEditors && typeof window.AzCustomEditors.notifyDirtyChange === "function") {
      window.AzCustomEditors.notifyDirtyChange(pane.el, !!state.dirtyFiles[tabId]);
    }
  }

  function setLiveTextForTab(tabId, newText, fromVisual) {
    if (!tabId || tabId === "welcome") return;
    var val = String(newText == null ? "" : newText);
    state.textVersions[tabId] = (state.textVersions[tabId] || 0) + 1;
    if (state.models[tabId]) {
      if (state.models[tabId].getValue() !== val) {
        state.suppressModelSave = true;
        try { state.models[tabId].setValue(val); } finally { state.suppressModelSave = false; }
      }
      delete state.pendingText[tabId];
    } else {
      state.pendingText[tabId] = val;
    }
    var ta = $("#codeEditor");
    if (ta && state.activeTab === tabId) ta.value = val;
    if (fromVisual && state.binPanes[tabId] && state.binPanes[tabId].isTextCustom) {
      state.binPanes[tabId].syncedVersion = state.textVersions[tabId];
    }
    markTextDirty(tabId, val);
    notifyTextPaneDirty(tabId);
  }

  function markTextDirty(path, content) {
    if (!path || path === "welcome") return;
    var saved = getSavedTextForTab(path);
    var changed = (saved === null) ? true : (saved !== content);
    var wasDirty = !!state.dirtyFiles[path];
    if (changed) state.dirtyFiles[path] = true;
    else delete state.dirtyFiles[path];
    if (path === "mod.json") revalidateManifest(content);
    if (wasDirty !== changed) {
      renderTabs();
      updateGameFsBar();
      notifyTextPaneDirty(path);
    }
  }

  function saveTextTab(tabId, showToast) {
    if (!tabId || tabId === "welcome") return Promise.resolve(false);
    var val = null;
    if (state.models[tabId]) {
      val = state.models[tabId].getValue();
    } else if (Object.prototype.hasOwnProperty.call(state.pendingText, tabId)) {
      val = state.pendingText[tabId];
    } else if (state.activeTab === tabId) {
      var ta = $("#codeEditor");
      if (ta && !ta.readOnly) val = ta.value;
    }
    if (val === null) return Promise.resolve(false);

    if (isGameTab(tabId)) {
      if (!GFS()) return Promise.resolve(false);
      var gRel = gameRelOf(tabId);
      GFS().writeText(gRel, val);
      delete state.pendingText[tabId];
      delete state.dirtyFiles[tabId];
      renderTabs();
      updateGameFsBar();
      notifyTextPaneDirty(tabId);
      if (state.sidebarOpen && state.sidebarMode === "gamefs") GFS().renderTree();
      if (showToast) notify(T("Сохранено в MEMFS", "Saved to MEMFS"), "/" + gRel, "ok");
      return Promise.resolve(true);
    }

    if (!FS()) return Promise.resolve(false);
    var apObj = FS().getActiveProject();
    var ownerProjId = apObj ? apObj.id : "";
    return FS().writeFile(tabId, val, "text", ownerProjId).then(function (saved) {
      if (!saved) return false;
      delete state.pendingText[tabId];
      delete state.dirtyFiles[tabId];
      if (tabId === "mod.json") revalidateManifest(val);
      renderTabs();
      renderProjectSelect();
      updateWelcomeInfo();
      notifyTextPaneDirty(tabId);
      if (showToast) notify(T("Сохранено", "Saved"), tabId, "ok");
      return true;
    }).catch(function () { return false; });
  }

  function flushAllPendingSaves(showToast) {
    var dirtyPaths = Object.keys(state.dirtyFiles);
    var targets = [];
    dirtyPaths.forEach(function (p) {
      if (state.models[p] || Object.prototype.hasOwnProperty.call(state.pendingText, p) || (p === state.activeTab && $("#codeEditor") && !$("#codeEditor").readOnly)) {
        targets.push(p);
      }
    });
    if (!targets.length) {
      if (showToast && state.activeTab && state.activeTab !== "welcome") {
        return saveTextTab(state.activeTab, true);
      }
      return Promise.resolve();
    }
    var jobs = targets.map(function (p) { return saveTextTab(p, false); });
    return Promise.all(jobs).then(function (results) {
      var savedCount = results.filter(Boolean).length;
      if (showToast && savedCount > 0) {
        notify(
          T("Сохранено файлов: " + savedCount, "Saved files: " + savedCount),
          targets.length === 1 ? (isGameTab(targets[0]) ? ("/" + gameRelOf(targets[0])) : targets[0]) : "",
          "ok"
        );
      }
    });
  }

  /* ---------- Monaco Multi-File Model Management ---------- */
  function disposeAllModels() {
    Object.keys(state.modelSubs).forEach(function (k) {
      try { state.modelSubs[k].dispose(); } catch (e) {}
    });
    state.modelSubs = {};
    if (state.editor) {
      try { state.editor.setModel(null); } catch (e) {}
    }
    Object.keys(state.models).forEach(function (k) {
      try { state.models[k].dispose(); } catch (e) {}
    });
    state.models = {};
    state.dirtyFiles = {};
    state.pendingText = {};
    state.textVersions = {};
    state.textViewModes = {};
  }

  function disposeModel(path) {
    delete state.dirtyFiles[path];
    delete state.pendingText[path];
    delete state.textVersions[path];
    if (state.modelSubs[path]) {
      try { state.modelSubs[path].dispose(); } catch (e) {}
      delete state.modelSubs[path];
    }
    if (state.models[path]) {
      if (state.editor && state.editor.getModel() === state.models[path]) {
        try { state.editor.setModel(null); } catch (e) {}
      }
      try { state.models[path].dispose(); } catch (e) {}
      delete state.models[path];
    }
  }

  function getOrCreateModel(path) {
    if (!state.monaco) return null;
    if (state.models[path]) return state.models[path];
    var contentStr = "";
    var langPath = path;
    var uriStr = "";
    if (isGameTab(path)) {
      if (!GFS()) return null;
      var gRec = GFS().readFile(gameRelOf(path));
      if (!gRec || gRec.kind !== "text") return null;
      contentStr = String(gRec.text || "");
      langPath = gRec.rel;
      uriStr = "memfs:///" + encodeURI(gRec.rel);
    } else {
      if (!FS()) return null;
      var rec = FS().getFile(path);
      if (!rec || rec.kind !== "text") return null;
      contentStr = String(rec.content || "");
      uriStr = "file:///" + encodeURI(path);
    }
    if (Object.prototype.hasOwnProperty.call(state.pendingText, path)) {
      contentStr = String(state.pendingText[path] || "");
      delete state.pendingText[path];
    }
    var uri = state.monaco.Uri.parse(uriStr);
    var existing = state.monaco.editor.getModel(uri);
    if (existing) {
      try { existing.dispose(); } catch (e) {}
    }
    var model = state.monaco.editor.createModel(contentStr, langForPath(langPath), uri);
    state.models[path] = model;
    state.modelSubs[path] = model.onDidChangeContent(function () {
      if (state.suppressModelSave) return;
      var val = model.getValue();
      state.textVersions[path] = (state.textVersions[path] || 0) + 1;
      var ta = $("#codeEditor");
      if (ta && state.activeTab === path) ta.value = val;
      markTextDirty(path, val);
    });
    return model;
  }

  /* ---------- Fallback <textarea> sync ---------- */
  function syncFallbackTextarea() {
    var ta = $("#codeEditor");
    if (!ta) return;
    if (isGameTab(state.activeTab) && GFS()) {
      var gRec = GFS().readFile(gameRelOf(state.activeTab));
      if (gRec && gRec.kind === "text") {
        ta.readOnly = false;
        if (ta.value !== gRec.text) ta.value = String(gRec.text || "");
        return;
      }
    } else if (FS()) {
      var rec = FS().getFile(state.activeTab);
      if (rec && rec.kind === "text") {
        ta.readOnly = false;
        if (ta.value !== rec.content) ta.value = String(rec.content || "");
        return;
      }
    }
    ta.readOnly = true;
    ta.value = "";
  }

  /* ---------- MEMFS Editor Bar & Copy-to-resmod ---------- */
  function updateGameFsBar() {
    var bar = $("#ideGameFsBar");
    if (!bar) return;
    if (!isGameTab(state.activeTab) || !GFS()) {
      bar.classList.add("hidden");
      return;
    }
    var rel = gameRelOf(state.activeTab);
    var gRec = GFS().readFile(rel);
    if (!gRec || gRec.kind !== "text") {
      bar.classList.add("hidden");
      return;
    }
    bar.classList.remove("hidden");
    var pathEl = $("#gfsBarPath");
    if (pathEl) {
      pathEl.textContent = "/" + gRec.rel + " · " + GFS().formatBytes(gRec.size);
      pathEl.title = "/" + gRec.rel;
    }
    var encEl = $("#gfsBarEnc");
    if (encEl) encEl.textContent = gRec.encoding === "windows-1251" ? "CP1251" : "UTF-8";
    var edEl = $("#gfsBarEdited");
    if (edEl) {
      edEl.textContent = T("ИЗМ.", "EDITED");
      edEl.classList.toggle("hidden", !gRec.edited);
    }
    var modEl = $("#gfsBarMod");
    if (modEl) modEl.classList.toggle("hidden", !gRec.isMod);
    var revBtn = $("#btnGfsBarRevert");
    if (revBtn) revBtn.disabled = !gRec.hasOriginal;
    var saveBtn = $("#btnGfsBarSave");
    if (saveBtn) {
      var isDirty = !!state.dirtyFiles[state.activeTab];
      saveBtn.disabled = !isDirty;
      saveBtn.textContent = isDirty ? T("Сохранить *", "Save *") : T("Сохранить", "Save");
    }
    var resBtn = $("#btnGfsBarResmod");
    if (resBtn) resBtn.disabled = !(FS() && FS().getActiveProject());
  }

  function reloadGameTab(rel) {
    var id = gameTabId(rel);
    if (!GFS()) return;
    delete state.dirtyFiles[id];
    var fresh = GFS().readFile(rel);
    if (!fresh) {
      disposeModel(id);
      disposeBinaryPane(id);
      closeTab(id);
      return;
    }
    if (fresh.kind === "text" && state.models[id]) {
      state.suppressModelSave = true;
      try { state.models[id].setValue(fresh.text); } finally { state.suppressModelSave = false; }
      delete state.pendingText[id];
      state.textVersions[id] = (state.textVersions[id] || 0) + 1;
      var ta = $("#codeEditor");
      if (ta && state.activeTab === id) ta.value = fresh.text;
      var existingPane = state.binPanes[id];
      if (existingPane && existingPane.isTextCustom && existingPane.el && window.AzCustomEditors) {
        window.AzCustomEditors.notifyTextUpdate(existingPane.el, fresh.text);
        existingPane.syncedVersion = state.textVersions[id];
        notifyTextPaneDirty(id);
      }
      updateGameFsBar();
      renderTabs();
      updateStatusBar();
    } else {
      disposeModel(id);
      disposeBinaryPane(id);
      if (state.activeTab === id) activateTab(id, { forceReload: true });
    }
  }

  function activeScopePrefix() {
    if (!FS() || typeof FS().getCompileScope !== "function") return "";
    var refTab = isGameTab(state.activeTab) ? "" : state.activeTab;
    return FS().getCompileScope(refTab).prefix || "";
  }

  function activeResmodPrefix() {
    return activeScopePrefix() + "resmod/";
  }

  function syncResmodToLiveMemfs() {
    if (!FS() || !window.Module || !window.Module.FS) return;
    var pref = activeScopePrefix();
    var fn = function () { FS().mountResmodToMemfs(window.Module.FS, pref); };
    if (GFS()) {
      GFS().runMuted(fn);
      GFS().refreshTree();
    } else {
      fn();
    }
  }

  function expandAncestors(filePath) {
    var parts = String(filePath || "").split("/");
    var acc = "";
    for (var i = 0; i < parts.length - 1; i++) {
      acc = acc ? (acc + "/" + parts[i]) : parts[i];
      delete state.collapsedDirs[acc];
    }
  }

  function collectProjectScriptTexts() {
    var out = [];
    if (!FS()) return out;
    FS().listFiles().forEach(function (f) {
      if (!f || f.kind !== "text") return;
      var low = f.path.toLowerCase();
      if (!low.endsWith(".txt") && !low.endsWith(".mis")) return;
      if (low.indexOf("scripts/") === -1 && !low.endsWith(".mis")) return;
      var rec = FS().getFile(f.path);
      if (rec && typeof rec.content === "string") out.push(rec.content);
    });
    return out;
  }

  function copyGameFileToResmod(rel) {
    if (!GFS() || !FS()) return;
    var ap = FS().getActiveProject();
    if (!ap) {
      notify(T("Нет активного проекта", "No active project"), T("Создай проект (+), чтобы копировать в resmod/.", "Create a project (+) to copy into resmod/."), "info");
      return;
    }
    var id = gameTabId(rel);
    var live = state.models[id] ? state.models[id].getValue()
      : (Object.prototype.hasOwnProperty.call(state.pendingText, id) ? state.pendingText[id] : null);
    if (live !== null) {
      GFS().writeText(rel, live);
      delete state.pendingText[id];
      delete state.dirtyFiles[id];
      notifyTextPaneDirty(id);
    }
    var rec = GFS().readFile(rel);
    if (!rec) {
      notify(T("Файл не найден", "File not found"), rel, "err");
      return;
    }
    var resPrefix = activeResmodPrefix();
    var dstPath = resPrefix + rec.rel;
    var payload = rec.kind === "text" ? rec.text : rec.bytes.slice().buffer;
    FS().writeFile(dstPath, payload, rec.kind, ap.id).then(function (saved) {
      if (!saved) return;
      expandAncestors(dstPath);
      syncResmodToLiveMemfs();
      renderExplorer();
      renderTabs();
      updateGameFsBar();
      if (state.activeTab === id && rec.kind === "binary") activateTab(id);
      notify(T("Скопировано в resmod/", "Copied to resmod/"), dstPath + " → /mod_files/" + rec.rel.toLowerCase(), "ok");
    }).catch(function (err) {
      notify(T("Ошибка копирования", "Copy failed"), err && err.message ? err.message : String(err), "err");
    });
  }

  function openGameFile(rel, opts) {
    opts = opts || {};
    if (!GFS() || !rel) return;
    var clean = String(rel).replace(/^\/+/, "");
    if (!GFS().exists(clean)) {
      notify(T("Файл не найден в MEMFS", "File not found in MEMFS"), "/" + clean, "warn");
      return;
    }
    if (opts.showGameFsSidebar) {
      setSidebarMode("gamefs", true);
    }
    GFS().setSelected(clean);
    var id = gameTabId(clean);
    var alreadyOpen = state.openTabs.indexOf(id) !== -1;
    if (opts.forceReload || !alreadyOpen) {
      disposeModel(id);
      disposeBinaryPane(id);
    }
    activateTab(id, { forceReload: !!opts.forceReload });
  }

  /* ---------- Self-hosted Monaco AMD Loader with CDN & Textarea Fallback ---------- */
  function loadAmdFromBase(baseUrl) {
    return new Promise(function (resolve, reject) {
      if (window.monaco && window.monaco.editor) {
        resolve(window.monaco);
        return;
      }
      var absBase = new URL(baseUrl, window.location.href).href.replace(/\/+$/, "");
      var existing = document.querySelector("script[data-monaco-loader]");
      if (existing) existing.parentNode.removeChild(existing);
      try { delete window.require; delete window.define; } catch (e) { window.require = undefined; }

      var s = document.createElement("script");
      s.src = absBase + "/loader.js";
      s.async = true;
      s.setAttribute("data-monaco-loader", "1");
      var timer = setTimeout(function () { reject(new Error("timeout: " + absBase)); }, 8000);
      s.onload = function () {
        if (typeof window.require !== "function") {
          clearTimeout(timer);
          reject(new Error("AMD require missing"));
          return;
        }
        window.require.config({ paths: { vs: absBase } });
        window.MonacoEnvironment = {
          getWorkerUrl: function () {
            var code = "self.MonacoEnvironment={baseUrl:'" + absBase + "/'};importScripts('" + absBase + "/base/worker/workerMain.js');";
            return "data:text/javascript;charset=utf-8," + encodeURIComponent(code);
          }
        };
        window.require(["vs/editor/editor.main"], function (monaco) {
          clearTimeout(timer);
          resolve(monaco || window.monaco);
        }, function (err) {
          clearTimeout(timer);
          reject(err || new Error("editor.main failed"));
        });
      };
      s.onerror = function () {
        clearTimeout(timer);
        reject(new Error("failed to load " + s.src));
      };
      document.head.appendChild(s);
    });
  }

  function ensureMonaco() {
    if (state.monaco) return Promise.resolve(state.monaco);
    if (state.monacoFailed) return Promise.resolve(null);
    if (state.monacoLoading) return state.monacoLoading;

    var host = $("#monacoHost");
    if (host) host.classList.add("loading");

    var i = 0;
    function tryNext() {
      if (i >= MONACO_BASES.length) {
        state.monacoFailed = true;
        if (host) host.classList.remove("loading");
        var ta = $("#codeEditor");
        if (ta) ta.classList.add("fallback-active");
        syncFallbackTextarea();
        updateStatusBar();
        return Promise.resolve(null);
      }
      var base = MONACO_BASES[i++];
      return loadAmdFromBase(base).then(function (monaco) {
        if (!monaco || !monaco.editor) return tryNext();
        state.monaco = monaco;
        defineAuroraThemesAndLanguages(monaco);
        if (window.AzIdeIntelliSense) window.AzIdeIntelliSense.register(monaco);
        mountMonacoInstance(monaco);
        if (host) host.classList.remove("loading");
        return monaco;
      }).catch(function () {
        return tryNext();
      });
    }

    state.monacoLoading = tryNext();
    return state.monacoLoading;
  }

  function syncMinimapAndLayout() {
    var host = $("#monacoHost");
    if (!state.editor || !host || state.activeTab === "welcome") return;
    state.editor.updateOptions({ minimap: { enabled: host.clientWidth >= 460 } });
    state.editor.layout();
  }

  function mountMonacoInstance(monaco) {
    var host = $("#monacoHost");
    if (!host || state.editor) return;

    var editor = monaco.editor.create(host, {
      model: null,
      theme: currentThemeName(),
      automaticLayout: true,
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      fontSize: 12.5,
      lineHeight: 20,
      tabSize: 4,
      insertSpaces: true,
      detectIndentation: false,
      minimap: { enabled: host.clientWidth >= 460, scale: 1, showSlider: "mouseover" },
      scrollBeyondLastLine: false,
      smoothScrolling: true,
      cursorBlinking: "smooth",
      cursorSmoothCaretAnimation: "on",
      bracketPairColorization: { enabled: true },
      guides: { indentation: true, bracketPairs: "active" },
      renderLineHighlight: "all",
      wordWrap: "off",
      padding: { top: 10, bottom: 14 },
      fixedOverflowWidgets: true,
      quickSuggestions: { other: "on", comments: "off", strings: "on" },
      quickSuggestionsDelay: 30,
      suggestOnTriggerCharacters: true,
      wordBasedSuggestions: "currentDocument",
      suggest: {
        showWords: true,
        snippetsPreventQuickSuggestions: false
      },
      parameterHints: { enabled: true }
    });
    state.editor = editor;

    var ta = $("#codeEditor");
    if (ta) ta.classList.remove("fallback-active");

    editor.onDidChangeCursorPosition(function () {
      updateStatusBar();
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, function () {
      flushAllPendingSaves(false).then(function () {
        if (typeof state.onBuild === "function") state.onBuild();
      });
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, function () {
      saveTextTab(state.activeTab, true);
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyS, function () {
      flushAllPendingSaves(true);
    });

    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(function () {
        if (!state.editor) return;
        state.editor.updateOptions({ minimap: { enabled: host.clientWidth >= 460 } });
      }).observe(host);
    }

    if (state.activeTab !== "welcome") {
      var isGT = isGameTab(state.activeTab);
      var canText = isGT
        ? (GFS() && (GFS().readFile(gameRelOf(state.activeTab)) || {}).kind === "text")
        : (FS() && (FS().getFile(state.activeTab) || {}).kind === "text");
      if (canText) {
        var m = getOrCreateModel(state.activeTab);
        if (m) editor.setModel(m);
        editor.layout();
        editor.focus();
      }
    }
    applyAllMarkersToMonaco();
    updateStatusBar();
  }

  /* ---------- Binary Asset Preview (Per-Tab Live Pane Cache) ---------- */
  function getActiveBinBox() {
    var pane = state.binPanes[state.activeTab];
    return pane ? pane.el : null;
  }

  function disposeBinaryPane(tabId) {
    var pane = state.binPanes[tabId];
    if (!pane) return;
    if (pane.el && window.AzCustomEditors) {
      window.AzCustomEditors.unmount(pane.el);
    }
    if (pane.blobUrl) {
      try { URL.revokeObjectURL(pane.blobUrl); } catch (e) {}
    }
    if (pane.el && pane.el.parentNode) {
      try { pane.el.parentNode.removeChild(pane.el); } catch (e) {}
    }
    delete state.binPanes[tabId];
    if (!pane.isTextCustom) delete state.dirtyFiles[tabId];
  }

  function disposeAllBinaryPanes() {
    Object.keys(state.binPanes).forEach(disposeBinaryPane);
    if (state.previewBlobUrl) {
      try { URL.revokeObjectURL(state.previewBlobUrl); } catch (e) {}
      state.previewBlobUrl = "";
    }
  }

  function hideAllBinaryPanes(activeTabId) {
    Object.keys(state.binPanes).forEach(function (k) {
      var pane = state.binPanes[k];
      if (!pane || !pane.el) return;
      var show = (k === activeTabId);
      var wasHidden = pane.el.classList.contains("hidden");
      pane.el.classList.toggle("hidden", !show);
      if (window.AzCustomEditors && window.AzCustomEditors.isMounted(pane.el)) {
        if (show && wasHidden) window.AzCustomEditors.notifyVisibility(pane.el, true);
        else if (!show && !wasHidden) window.AzCustomEditors.notifyVisibility(pane.el, false);
      }
    });
  }

  function revokePreviewBlob() {
    disposeAllBinaryPanes();
  }

  function setBinaryTabDirty(tabId, dirty) {
    if (dirty) state.dirtyFiles[tabId] = true;
    else delete state.dirtyFiles[tabId];
    renderTabs();
  }

  function downloadUint8(u8, filename) {
    var url = URL.createObjectURL(new Blob([u8], { type: "application/octet-stream" }));
    var a = document.createElement("a");
    a.href = url;
    a.download = filename || "file.bin";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { try { URL.revokeObjectURL(url); } catch (_) {} }, 1500);
  }

  function renderBinaryPreviewInto(box, rec) {
    if (!box || !rec) return "";
    var ext = FS().extOf(rec.path);
    var isResmod = rec.path.toLowerCase().indexOf("resmod/") === 0;
    var mountPath = isResmod ? ("/mod_files/" + rec.path.slice(7).toLowerCase()) : T("не монтируется (помести в resmod/)", "not mounted (place under resmod/)");
    var buf = rec.content instanceof ArrayBuffer ? rec.content : new ArrayBuffer(0);

    if (window.AzCustomEditors) {
      var projId = FS().getActiveProject() ? FS().getActiveProject().id : null;
      var mounted = window.AzCustomEditors.mount(box, {
        source: "project",
        path: rec.path,
        ext: ext,
        bytes: new Uint8Array(buf.slice(0)),
        edited: false,
        isMod: isResmod,
        hasOriginal: false,
        hasProject: true,
        ioStats: null,
        mountPath: mountPath,
        onSaveBytes: function (nextBytes) {
          return FS().writeFile(rec.path, nextBytes, "binary", projId).then(function () {
            if (isResmod) syncResmodToLiveMemfs();
            renderExplorer();
            updateStatusBar();
          });
        },
        onReload: function () { activateTab(rec.path, { forceReload: true }); },
        onReplace: function () {
          var inp = document.createElement("input");
          inp.type = "file";
          inp.addEventListener("change", function () {
            var f = inp.files && inp.files[0];
            if (!f) return;
            f.arrayBuffer().then(function (ab) {
              return FS().writeFile(rec.path, new Uint8Array(ab), "binary", projId).then(function () {
                if (isResmod) syncResmodToLiveMemfs();
                if (window.AzToast) window.AzToast(T("Файл заменён", "File replaced"), rec.path, "ok");
                activateTab(rec.path, { forceReload: true });
              });
            }).catch(function (err) {
              if (window.AzToast) window.AzToast(T("Ошибка", "Error"), String((err && err.message) || err), "err");
            });
          });
          inp.click();
        },
        onDownload: function (u8, filename) {
          downloadUint8(u8 instanceof Uint8Array ? u8 : new Uint8Array(buf), filename || (rec.path.split("/").pop() || "file.bin"));
        },
        onDelete: function () { deleteEntry(rec.path); },
        onDirtyChange: function (dirty) { setBinaryTabDirty(rec.path, dirty); },
        notify: function (title, msg, kind) { if (window.AzToast) window.AzToast(title, msg, kind); },
        formatBytes: function (n) { return FS().formatBytes(n); }
      });
      if (mounted) return "";
    }

    var blobUrl = "";
    var mediaHtml = "";
    if (ext === ".png" || ext === ".jpg" || ext === ".jpeg" || ext === ".bmp" || ext === ".webp" || ext === ".gif") {
      var mime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : ("image/" + ext.slice(1));
      blobUrl = URL.createObjectURL(new Blob([buf], { type: mime }));
      mediaHtml = '<div class="ide-bin-media"><img src="' + blobUrl + '" alt="' + escHtml(rec.path) + '"></div>';
    } else if (ext === ".ogg" || ext === ".wav" || ext === ".mp3") {
      var amime = ext === ".ogg" ? "audio/ogg" : (ext === ".wav" ? "audio/wav" : "audio/mpeg");
      blobUrl = URL.createObjectURL(new Blob([buf], { type: amime }));
      mediaHtml = '<div class="ide-bin-media"><audio controls src="' + blobUrl + '"></audio></div>';
    } else {
      mediaHtml = '<div class="ide-bin-placeholder">' + escHtml(ext ? ext.toUpperCase() : "BINARY") + "</div>";
    }

    box.innerHTML =
      '<div class="ide-bin-card">' +
        mediaHtml +
        '<div class="ide-bin-name">' + escHtml(rec.path) + "</div>" +
        '<div class="ide-bin-meta">' + escHtml(FS().formatBytes(rec.size)) + " · <code>" + escHtml(mountPath) + "</code></div>" +
        '<div class="ide-bin-actions">' +
          '<button type="button" class="pg-chip-btn" id="btnBinDelete">' + escHtml(T("Удалить файл", "Delete file")) + "</button>" +
        "</div>" +
      "</div>";

    var del = $("#btnBinDelete", box);
    if (del) {
      del.addEventListener("click", function () {
        deleteEntry(rec.path);
      });
    }
    return blobUrl;
  }

  /* ---------- Diagnostics (Clang + live mod.json) ---------- */
  function allDiagnostics() {
    return state.clangDiags.concat(state.manifestDiags);
  }

  function diagCountsByFile() {
    var errs = 0, warns = 0, byFile = {};
    allDiagnostics().forEach(function (d) {
      var f = d.file || "Mod.cpp";
      var slot = byFile[f] || (byFile[f] = { errs: 0, warns: 0 });
      if (d.level === "warning") { warns++; slot.warns++; }
      else if (d.level !== "note") { errs++; slot.errs++; }
    });
    return { errs: errs, warns: warns, byFile: byFile };
  }

  function applyAllMarkersToMonaco() {
    if (!state.monaco) return;
    var Sev = state.monaco.MarkerSeverity;
    var grouped = {};
    allDiagnostics().forEach(function (d) {
      var f = d.file || "Mod.cpp";
      (grouped[f] = grouped[f] || []).push(d);
    });
    // Ensure models exist for project files with diagnostics
    Object.keys(grouped).forEach(function (f) {
      if (FS() && FS().getFile(f) && FS().getFile(f).kind === "text") {
        getOrCreateModel(f);
      }
    });
    // Set/clear markers across every open model
    Object.keys(state.models).forEach(function (path) {
      var model = state.models[path];
      if (!model) return;
      var list = grouped[path] || [];
      var maxLine = model.getLineCount();
      var markers = list.map(function (d) {
        var ln = Math.max(1, Math.min(maxLine, parseInt(d.line, 10) || 1));
        var lineLen = model.getLineMaxColumn(ln);
        var col = Math.max(1, Math.min(lineLen, parseInt(d.col, 10) || 1));
        var w = model.getWordAtPosition({ lineNumber: ln, column: col });
        var endCol = w ? Math.max(col + 1, w.endColumn) : Math.min(lineLen, col + 6);
        var sev = d.level === "warning" ? Sev.Warning : (d.level === "note" ? Sev.Info : Sev.Error);
        return {
          severity: sev,
          source: path === "mod.json" ? "manifest" : "clang",
          message: d.message || "Error",
          startLineNumber: ln,
          startColumn: col,
          endLineNumber: ln,
          endColumn: Math.max(col, endCol)
        };
      });
      state.monaco.editor.setModelMarkers(model, "azforge", markers);
    });
  }

  function renderProblemsPanel() {
    var box = $("#problemsOutput");
    var badge = $("#problemsCount");
    var counts = diagCountsByFile();
    var all = allDiagnostics();
    if (badge) {
      badge.textContent = String(counts.errs + counts.warns);
      badge.classList.toggle("has-err", counts.errs > 0);
      badge.classList.toggle("has-warn", counts.errs === 0 && counts.warns > 0);
    }
    if (!box) return;
    box.innerHTML = "";
    if (!all.length) {
      var empty = document.createElement("div");
      empty.className = "pg-problems-empty";
      empty.textContent = T("Ошибок и предупреждений нет.", "No problems detected in workspace.");
      box.appendChild(empty);
      return;
    }
    all.forEach(function (d) {
      var row = document.createElement("button");
      row.type = "button";
      var lvl = d.level === "warning" ? "warn" : (d.level === "note" ? "note" : "err");
      row.className = "pg-problem-row is-" + lvl;
      var glyph = lvl === "warn" ? "▲" : (lvl === "note" ? "i" : "✕");
      var f = d.file || "Mod.cpp";
      row.innerHTML =
        '<span class="pg-prob-ic">' + glyph + "</span>" +
        '<span class="pg-prob-msg">' + escHtml(d.message || "") + "</span>" +
        '<span class="pg-prob-loc">' + escHtml(f + " [" + (d.line || 1) + ", " + (d.col || 1) + "]") + "</span>";
      row.addEventListener("click", function () {
        revealLocation(f, d.line || 1, d.col || 1);
      });
      box.appendChild(row);
    });
  }

  function setBottomTab(tab) {
    state.bottomTab = (tab === "problems" || tab === "io") ? tab : "console";
    var isCon = state.bottomTab === "console";
    var isProb = state.bottomTab === "problems";
    var isIo = state.bottomTab === "io";
    var btnCon = $("#tabLogConsole");
    var btnProb = $("#tabLogProblems");
    var btnIo = $("#tabLogIo");
    var logBody = $("#logOutput");
    var probBody = $("#problemsOutput");
    var ioBody = $("#ioOutput");
    var clearBtn = $("#btnClearLog");
    if (btnCon) btnCon.classList.toggle("active", isCon);
    if (btnProb) btnProb.classList.toggle("active", isProb);
    if (btnIo) btnIo.classList.toggle("active", isIo);
    if (logBody) logBody.classList.toggle("hidden", !isCon);
    if (probBody) probBody.classList.toggle("hidden", !isProb);
    if (ioBody) ioBody.classList.toggle("hidden", !isIo);
    if (clearBtn) clearBtn.classList.toggle("hidden", isProb);
    if (isIo && GFS()) GFS().renderIo();
  }

  function setDiagnostics(diags, opts) {
    opts = opts || {};
    state.clangDiags = Array.isArray(diags) ? diags.slice() : [];
    applyAllMarkersToMonaco();
    renderProblemsPanel();
    renderTabs();
    renderExplorer();
    updateStatusBar();
    var cErrs = state.clangDiags.filter(function (d) { return d.level !== "warning" && d.level !== "note"; }).length;
    if (opts.autoSwitchOnError && cErrs > 0) {
      if (ensureConsoleVisibleFn) ensureConsoleVisibleFn();
      setBottomTab("problems");
    } else if (opts.autoSwitchOnClean && allDiagnostics().length === 0 && state.bottomTab === "problems") {
      setBottomTab("console");
    }
  }

  function revealLocation(file, line, col) {
    if (!FS()) return;
    var target = FS().getFile(file) ? file : (FS().getFile("Mod.cpp") ? "Mod.cpp" : null);
    if (!target) return;
    activateTab(target);
    ensureMonaco().then(function () {
      if (state.editor && state.models[target]) {
        var ln = Math.max(1, parseInt(line, 10) || 1);
        var cl = Math.max(1, parseInt(col, 10) || 1);
        state.editor.revealPositionInCenter({ lineNumber: ln, column: cl });
        state.editor.setPosition({ lineNumber: ln, column: cl });
        state.editor.focus();
      }
    });
  }

  /* ---------- Project Switcher & New Project Mini-Form ---------- */
  function renderProjectSelect() {
    var sel = $("#ideProjectSelect");
    if (!sel || !FS()) return;
    var list = FS().listProjects();
    var active = FS().getActiveProject();
    sel.innerHTML = "";
    if (!list.length) {
      var emptyOpt = document.createElement("option");
      emptyOpt.value = "";
      emptyOpt.textContent = T("Нет проектов", "No projects");
      emptyOpt.disabled = true;
      emptyOpt.selected = true;
      sel.appendChild(emptyOpt);
      sel.disabled = true;
    } else {
      sel.disabled = false;
      list.forEach(function (p) {
        var opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = p.name;
        if (active && p.id === active.id) opt.selected = true;
        sel.appendChild(opt);
      });
    }
    var hasProj = !!active;
    ["#btnRenameProject", "#btnDeleteProject", "#btnNewFile", "#btnNewFolder", "#btnUploadFiles", "#btnExportZip", "#btnShareUrl"].forEach(function (id) {
      var el = $(id);
      if (el) el.disabled = !hasProj;
    });
  }

  function toggleNewProjectForm(show) {
    state.newProjOpen = !!show;
    var panel = $("#ideNewProjForm");
    if (!panel) return;
    panel.classList.toggle("hidden", !state.newProjOpen);
    if (state.newProjOpen) {
      var inp = $("#ideNewProjName");
      if (inp) {
        inp.value = "";
        inp.placeholder = T("Имя проекта...", "Project name...");
        inp.focus();
      }
    }
  }

  function loadProjectIntoUi(openCode) {
    disposeAllModels();
    revokePreviewBlob();
    state.clangDiags = [];
    state.manifestDiags = [];
    state.selectedDir = "";
    state.inlineForm = null;
    state.deleteProjArmed = false;
    state.collapsedDirs = {};
    if (state.monaco && state.monaco.editor) {
      try {
        state.monaco.editor.getModels().forEach(function (m) {
          state.monaco.editor.setModelMarkers(m, "azforge", []);
        });
      } catch (_) {}
    }

    var p = FS().getActiveProject();
    var files = FS().listFiles();
    // Collapse folders by default for large projects (e.g. NFAS 1000+ files) to keep Explorer fast
    if (files.length > 60) {
      FS().listFolders().forEach(function (d) { state.collapsedDirs[d] = true; });
    }
    var validTabs = ((p && p.openTabs) || []).filter(function (t) { return !!FS().getFile(t); });
    if (!validTabs.length && files.length) validTabs.push(FS().getFile("Mod.cpp") ? "Mod.cpp" : files[0].path);

    state.openTabs = ["welcome"].concat(validTabs);
    revalidateManifest();
    renderProjectSelect();
    renderExplorer();
    updateFolderSyncUi();
    updateWelcomeInfo();
    if (typeof state.onProjectSwitch === "function") {
      state.onProjectSwitch(p ? p.id : "");
    }

    if (openCode) {
      var pick = (p && p.activeFile && FS().getFile(p.activeFile)) ? p.activeFile : (validTabs[0] || "welcome");
      activateTab(pick);
    } else {
      activateTab("welcome");
    }
  }

  /* ---------- Hierarchical Explorer Tree + Inline Inputs ---------- */
  function openInlineForm(kind, baseDir, oldPath, initialValue) {
    state.inlineForm = {
      kind: kind, // "new-file" | "new-folder" | "rename" | "rename-project"
      baseDir: baseDir || "",
      oldPath: oldPath || "",
      value: initialValue || ""
    };
    if (!state.sidebarOpen) setSidebarOpen(true);
    renderExplorer();
    var inp = $("#ideInlineInput");
    if (inp) {
      inp.focus();
      var dot = inp.value.lastIndexOf(".");
      var slash = inp.value.lastIndexOf("/");
      if (kind === "rename" && dot > slash + 1) {
        inp.setSelectionRange(slash + 1, dot);
      } else {
        inp.select();
      }
    }
  }

  function submitInlineForm(rawVal) {
    var f = state.inlineForm;
    state.inlineForm = null;
    var val = String(rawVal || "").trim();
    if (!f || !val || !FS()) {
      renderExplorer();
      return;
    }

    if (f.kind === "rename-project") {
      var ap = FS().getActiveProject();
      if (!ap) return;
      FS().renameProject(ap.id, val).then(function () {
        renderProjectSelect();
        renderExplorer();
        updateWelcomeInfo();
      });
      return;
    }

    if (f.kind === "new-file") {
      var target = (f.baseDir && val.indexOf("/") === -1) ? (f.baseDir + "/" + val) : val;
      var norm = FS().normalizePath(target);
      if (!norm) {
        notify(T("Недопустимое имя файла", "Invalid file path"), val, "err");
        renderExplorer();
        return;
      }
      if (FS().getFile(norm)) {
        activateTab(norm);
        renderExplorer();
        return;
      }
      var ext = FS().extOf(norm);
      var stub = "";
      if (ext === ".h" || ext === ".hpp") stub = "#pragma once\n\n";
      else if (ext === ".cpp" || ext === ".cc") stub = "#include <ForgeApi.h>\n\n";
      else if (ext === ".json") stub = "{\n    \n}\n";
      FS().writeFile(norm, stub, "text").then(function () {
        delete state.collapsedDirs[f.baseDir];
        renderExplorer();
        activateTab(norm);
        if (norm === "mod.json") revalidateManifest(stub);
      }).catch(function (err) {
        notify(T("Ошибка создания", "Create failed"), err.message, "err");
        renderExplorer();
      });
      return;
    }

    if (f.kind === "new-folder") {
      var dTarget = (f.baseDir && val.indexOf("/") === -1) ? (f.baseDir + "/" + val) : val;
      FS().createFolder(dTarget).then(function (dir) {
        delete state.collapsedDirs[f.baseDir];
        state.selectedDir = dir;
        renderExplorer();
      }).catch(function (err) {
        notify(T("Ошибка создания папки", "Folder failed"), err.message, "err");
        renderExplorer();
      });
      return;
    }

    if (f.kind === "rename") {
      flushAllPendingSaves(false).then(function () {
        return FS().renamePath(f.oldPath, val);
      }).then(function (res) {
        (res.renamed || []).forEach(function (pair) {
          var op = pair[0], np = pair[1];
          disposeModel(op);
          disposeBinaryPane(op);
          state.openTabs = state.openTabs.map(function (t) { return t === op ? np : t; });
          if (state.activeTab === op) state.activeTab = np;
        });
        if (state.selectedDir === f.oldPath) state.selectedDir = val;
        revalidateManifest();
        renderTabs();
        renderExplorer();
        if (state.activeTab !== "welcome") activateTab(state.activeTab);
      }).catch(function (err) {
        notify(T("Ошибка переименования", "Rename failed"), err.message, "err");
        renderExplorer();
      });
    }
  }

  function deleteEntry(targetPath) {
    if (!FS()) return;
    FS().deletePath(targetPath).then(function (res) {
      var removed = res.removed || [];
      removed.forEach(function (rp) {
        disposeModel(rp);
        disposeBinaryPane(rp);
      });
      state.openTabs = state.openTabs.filter(function (t) { return removed.indexOf(t) === -1; });
      if (!state.openTabs.length) state.openTabs.push("welcome");
      if (state.selectedDir === targetPath) state.selectedDir = "";
      if (removed.indexOf(state.activeTab) !== -1) {
        activateTab(state.openTabs[state.openTabs.length - 1]);
      } else {
        renderTabs();
        renderExplorer();
      }
      revalidateManifest();
      notify(T("Удалено", "Deleted"), targetPath, "info");
    });
  }

  function handleUploadedFiles(fileList, forceResmod) {
    if (!FS() || !fileList || !fileList.length) return;
    var arr = Array.prototype.slice.call(fileList);
    if (arr.length === 1 && /\.zip$/i.test(arr[0].name || "") && window.AzIdeShare) {
      importZipArchive(arr[0]);
      return;
    }
    if (arr.length === 1 && /\.azlink$/i.test(arr[0].name || "") && window.AzIdeShare) {
      importAzlinkArchive(arr[0]);
      return;
    }
    if (!FS().getActiveProject()) {
      notify(T("Нет открытого проекта", "No active project"), T("Сначала создай проект (+) или импортируй .zip / .azlink.", "Create a project (+) or import .zip / .azlink first."), "info");
      return;
    }
    var resPref = activeResmodPrefix();
    var resDirNoSlash = resPref.replace(/\/+$/, "");
    var base = state.selectedDir;
    if (forceResmod && base.toLowerCase().indexOf(resDirNoSlash.toLowerCase()) !== 0) {
      base = resDirNoSlash;
    }
    var count = 0;
    var skippedBin = 0;
    var touchedResmod = false;
    var ambiguousNotes = [];
    var lastOpened = "";
    var dec = new TextDecoder("utf-8", { fatal: false });
    var ownerProjId = FS().getActiveProject() ? FS().getActiveProject().id : "";
    var scriptTexts = null;
    var chain = Promise.resolve();
    arr.forEach(function (entry) {
      chain = chain.then(function () {
        var file = entry && entry._file ? entry._file : entry;
        var rel = (entry && entry._rel)
          ? String(entry._rel).replace(/\\/g, "/").replace(/^\/+/, "")
          : (file.webkitRelativePath ? file.webkitRelativePath.replace(/\\/g, "/") : file.name);
        if (FS().isSkippedBinaryExt && FS().isSkippedBinaryExt(rel)) {
          skippedBin++;
          return;
        }
        var isCode = FS().isCompilePath(rel) || rel.toLowerCase() === "mod.json";
        var targetDir = base;
        var baseLow = (targetDir || "").toLowerCase();
        var atResRoot = !targetDir || baseLow === "resmod" || baseLow === resDirNoSlash.toLowerCase();
        var hasSubdir = rel.indexOf("/") !== -1;

        var dest;
        if (!isCode && !hasSubdir && atResRoot && GFS() && typeof GFS().resolvePathsByName === "function") {
          if (scriptTexts === null) scriptTexts = collectProjectScriptTexts();
          var matches = GFS().resolvePathsByName(rel, scriptTexts);
          if (matches.length === 1) {
            dest = resPref + matches[0];
          } else if (matches.length > 1) {
            var activeGameRel = isGameTab(state.activeTab) ? gameRelOf(state.activeTab).toLowerCase() : (GFS().getSelected() || "").toLowerCase();
            var picked = matches.find(function (m) { return m.toLowerCase() === activeGameRel; });
            if (picked) {
              dest = resPref + picked;
            } else {
              dest = resPref + rel;
              ambiguousNotes.push(file.name + " (" + matches.slice(0, 3).join(", ") + (matches.length > 3 ? ", ..." : "") + ")");
            }
          } else {
            dest = (targetDir || resDirNoSlash) + "/" + rel;
          }
        } else {
          if (!targetDir && !isCode) {
            if (rel.toLowerCase().indexOf("resmod/") === 0) targetDir = activeScopePrefix().replace(/\/+$/, "");
            else targetDir = resDirNoSlash;
          }
          dest = targetDir ? (targetDir + "/" + rel) : rel;
        }
        var norm = FS().normalizePath(dest);
        if (!norm) {
          notify(T("Пропущен файл", "Skipped file"), file.name, "err");
          return;
        }
        return file.arrayBuffer().then(function (ab) {
          var u8 = new Uint8Array(ab);
          var kind = FS().classifyFileBytes ? FS().classifyFileBytes(norm, u8) : (FS().isTextPath(norm) ? "text" : "binary");
          if (kind === "skip") {
            skippedBin++;
            return null;
          }
          var payload = kind === "text" ? dec.decode(u8) : ab;
          return FS().writeFile(norm, payload, kind, ownerProjId).then(function (saved) {
            if (!saved) return;
            count++;
            lastOpened = norm;
            expandAncestors(norm);
            if (norm.toLowerCase().indexOf("resmod/") === 0 || norm.toLowerCase().indexOf("/resmod/") !== -1) {
              touchedResmod = true;
            }
            if (state.models[norm] && kind === "text") {
              state.models[norm].setValue(String(payload || ""));
            }
            if (norm === "mod.json") revalidateManifest();
          });
        }).catch(function (err) {
          notify(file.name, err.message, "err");
        });
      });
    });
    chain.then(function () {
      if (count > 0) {
        if (touchedResmod) syncResmodToLiveMemfs();
        renderExplorer();
        renderProjectSelect();
        updateWelcomeInfo();
        if (lastOpened && count === 1) activateTab(lastOpened);
        var detail = (count === 1 && lastOpened)
          ? lastOpened
          : ((base ? (base + "/") : "") +
              (skippedBin > 0 ? T((base ? " · " : "") + "пропущено бинарников: " + skippedBin, (base ? " · " : "") + "skipped binaries: " + skippedBin) : ""));
        notify(
          T("Файлы добавлены: " + count, "Uploaded " + count + (count === 1 ? " file" : " files")),
          detail,
          "ok"
        );
        if (ambiguousNotes.length) {
          notify(
            T("Несколько совпадений пути в игре", "Multiple matching paths in game"),
            T("Помещено в корень resmod/, выбери папку вручную: ", "Placed in resmod/ root, move to target folder: ") + ambiguousNotes.slice(0, 2).join("; "),
            "info"
          );
        }
      } else if (skippedBin > 0) {
        notify(
          T("Бинарные файлы пропущены: " + skippedBin, "Skipped binary files: " + skippedBin),
          T("Поддерживаются изображения, .mmd, .azm, .room, .dat, .sav, аудио и текст.", "Allowed binaries: images, .mmd, .azm, .room, .dat, .sav, audio; other files open as text."),
          "info"
        );
      }
    });
  }

  function buildTreeData() {
    var root = { path: "", name: "", dirs: {}, files: [] };
    function ensureDir(dirPath) {
      if (!dirPath) return root;
      var parts = dirPath.split("/");
      var cur = root;
      var acc = "";
      for (var i = 0; i < parts.length; i++) {
        acc = acc ? (acc + "/" + parts[i]) : parts[i];
        if (!cur.dirs[parts[i]]) {
          cur.dirs[parts[i]] = { path: acc, name: parts[i], dirs: {}, files: [] };
        }
        cur = cur.dirs[parts[i]];
      }
      return cur;
    }
    FS().listFolders().forEach(ensureDir);
    FS().listFiles().forEach(function (f) {
      var slash = f.path.lastIndexOf("/");
      var dir = slash > 0 ? f.path.slice(0, slash) : "";
      ensureDir(dir).files.push(f);
    });
    return root;
  }

  function syncSidebarUi() {
    var sb = $("#ideSidebar");
    if (sb) sb.classList.toggle("open", !!state.sidebarOpen);
    var expPane = $("#ideExplorerPane");
    var gfsPane = $("#ideGameFsPane");
    var isGfs = state.sidebarMode === "gamefs";
    if (expPane) expPane.classList.toggle("hidden", isGfs);
    if (gfsPane) gfsPane.classList.toggle("hidden", !isGfs);
    var actExp = $("#actExplorer");
    var actGfs = $("#actGameFs");
    var actWel = $("#actWelcome");
    if (actExp) actExp.classList.toggle("active", !!state.sidebarOpen && !isGfs);
    if (actGfs) actGfs.classList.toggle("active", !!state.sidebarOpen && isGfs);
    if (actWel) actWel.classList.toggle("active", state.activeTab === "welcome");
  }

  function renderExplorer() {
    syncSidebarUi();

    var treeEl = $("#ideTree");
    if (!treeEl || !FS() || !state.ready) return;
    treeEl.innerHTML = "";

    // Inline create/rename form right at the top of the tree when active
    if (state.inlineForm) {
      var f = state.inlineForm;
      var form = document.createElement("form");
      form.className = "ide-inline-form";
      var label = f.kind === "new-file"
        ? (T("Новый файл", "New file") + (f.baseDir ? (" (" + f.baseDir + "/)") : ""))
        : f.kind === "new-folder"
          ? (T("Новая папка", "New folder") + (f.baseDir ? (" (" + f.baseDir + "/)") : ""))
          : f.kind === "rename-project"
            ? T("Имя проекта", "Rename project")
            : T("Переименовать", "Rename");
      form.innerHTML =
        '<label class="ide-inline-lbl">' + escHtml(label) + "</label>" +
        '<input type="text" id="ideInlineInput" class="ide-inline-inp" autocomplete="off" spellcheck="false">';
      var inp = $("#ideInlineInput", form);
      inp.value = f.value;
      inp.placeholder = f.kind === "new-file" ? "helper.h" : (f.kind === "new-folder" ? "src" : "");
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        submitInlineForm(inp.value);
      });
      inp.addEventListener("keydown", function (e) {
        if (e.key === "Escape") {
          e.preventDefault();
          state.inlineForm = null;
          renderExplorer();
        }
      });
      treeEl.appendChild(form);
    }

    var activeProj = FS().getActiveProject();
    if (!activeProj) {
      var emptyBox = document.createElement("div");
      emptyBox.className = "ide-tree-empty";
      emptyBox.innerHTML =
        "<div>" + escHtml(T("Нет проектов. Создай новый или импортируй архив.", "No projects. Create a new one or import an archive.")) + "</div>" +
        '<div class="ide-tree-empty-acts">' +
          '<button type="button" class="pg-chip-btn pg-chip-accent" id="btnEmptyNewProj">' + escHtml(T("+ Новый", "+ New")) + "</button>" +
          '<button type="button" class="pg-chip-btn" id="btnEmptyImpZip">.zip</button>' +
          '<button type="button" class="pg-chip-btn" id="btnEmptyImpLink">.azlink</button>' +
        "</div>";
      treeEl.appendChild(emptyBox);
      var bNew = $("#btnEmptyNewProj", emptyBox);
      if (bNew) bNew.addEventListener("click", function () { toggleNewProjectForm(true); });
      var bZip = $("#btnEmptyImpZip", emptyBox);
      if (bZip) bZip.addEventListener("click", function () { var zi = $("#ideZipUpload"); if (zi) { zi.value = ""; zi.click(); } });
      var bLnk = $("#btnEmptyImpLink", emptyBox);
      if (bLnk) bLnk.addEventListener("click", function () { var li = $("#ideAzlinkUpload"); if (li) { li.value = ""; li.click(); } });
      var footEmpty = $("#lblExplorerFoot");
      if (footEmpty) {
        footEmpty.textContent = T("0 проектов · IndexedDB", "0 projects · IndexedDB");
        footEmpty.title = "IndexedDB";
      }
      return;
    }

    var counts = diagCountsByFile().byFile;
    var resmodCount = FS().getResmodFiles().length;
    var root = buildTreeData();

    function renderNode(node, depth) {
      var dirNames = Object.keys(node.dirs).sort(function (a, b) {
        if (a === "resmod" && b !== "resmod") return 1;
        if (b === "resmod" && a !== "resmod") return -1;
        return a.toLowerCase().localeCompare(b.toLowerCase());
      });
      dirNames.forEach(function (dn) {
        var child = node.dirs[dn];
        var collapsed = !!state.collapsedDirs[child.path];
        var row = document.createElement("div");
        row.className = "ide-tree-row ide-tree-dir" + (state.selectedDir === child.path ? " selected" : "");
        row.style.paddingLeft = (6 + depth * 12) + "px";
        var isResRoot = child.path === "resmod";
        row.innerHTML =
          '<span class="ide-chev">' + (collapsed ? "▸" : "▾") + "</span>" +
          '<span class="ide-tree-name' + (isResRoot ? " is-resmod" : "") + '">' + escHtml(child.name) + "</span>" +
          (isResRoot && resmodCount > 0 ? ('<span class="ide-tree-tag is-ov" title="Mounted to /mod_files/">' + resmodCount + "</span>") : "") +
          '<span class="ide-row-acts">' +
            '<button type="button" class="ide-row-act" data-act="add" title="' + escHtml(T("Новый файл здесь", "New file here")) + '">+</button>' +
            '<button type="button" class="ide-row-act" data-act="ren" title="' + escHtml(T("Переименовать", "Rename")) + '">✎</button>' +
            '<button type="button" class="ide-row-act is-del" data-act="del" title="' + escHtml(T("Удалить папку", "Delete folder")) + '">×</button>' +
          "</span>";
        row.addEventListener("click", function (e) {
          var act = e.target.closest(".ide-row-act");
          if (act) {
            e.stopPropagation();
            var k = act.getAttribute("data-act");
            if (k === "add") openInlineForm("new-file", child.path, "", "");
            else if (k === "ren") openInlineForm("rename", "", child.path, child.path);
            else if (k === "del") deleteEntry(child.path);
            return;
          }
          state.selectedDir = child.path;
          state.collapsedDirs[child.path] = !collapsed;
          renderExplorer();
        });
        treeEl.appendChild(row);
        if (!collapsed) renderNode(child, depth + 1);
      });

      node.files.sort(function (a, b) {
        return baseName(a.path).toLowerCase().localeCompare(baseName(b.path).toLowerCase());
      }).forEach(function (f) {
        var ic = iconForPath(f.path);
        var fc = counts[f.path];
        var row = document.createElement("div");
        row.className = "ide-tree-row ide-tree-file" + (state.activeTab === f.path ? " active" : "");
        row.setAttribute("data-file", f.path);
        row.style.paddingLeft = (18 + depth * 12) + "px";
        var badge = "";
        if (fc && fc.errs > 0) badge = '<span class="ide-tab-err">' + fc.errs + "</span>";
        else if (f.kind === "binary") badge = '<span class="ide-tree-tag">' + escHtml(FS().formatBytes(f.size)) + "</span>";
        row.innerHTML =
          '<span class="ide-tab-ic ' + ic.cls + '">' + ic.text + "</span>" +
          '<span class="ide-tree-name" title="' + escHtml(f.path) + '">' + escHtml(baseName(f.path)) + "</span>" +
          badge +
          '<span class="ide-row-acts">' +
            '<button type="button" class="ide-row-act" data-act="ren" title="' + escHtml(T("Переименовать", "Rename")) + '">✎</button>' +
            '<button type="button" class="ide-row-act is-del" data-act="del" title="' + escHtml(T("Удалить", "Delete")) + '">×</button>' +
          "</span>";
        row.addEventListener("click", function (e) {
          var act = e.target.closest(".ide-row-act");
          if (act) {
            e.stopPropagation();
            var k = act.getAttribute("data-act");
            if (k === "ren") openInlineForm("rename", "", f.path, f.path);
            else if (k === "del") deleteEntry(f.path);
            return;
          }
          var sl = f.path.lastIndexOf("/");
          state.selectedDir = sl > 0 ? f.path.slice(0, sl) : "";
          activateTab(f.path);
        });
        treeEl.appendChild(row);
      });
    }

    renderNode(root, 0);

    var foot = $("#lblExplorerFoot");
    if (foot) {
      var cppCnt = FS().getCompileFiles().length;
      var ap = FS().getActiveProject();
      var link = (window.AzIdeShare && ap) ? window.AzIdeShare.getLinkedFolder(ap.id) : null;
      foot.textContent = link
        ? ("C++: " + cppCnt + " · resmod: " + resmodCount + " · 📁 " + link.name)
        : ("C++: " + cppCnt + " · resmod: " + resmodCount + " · IndexedDB");
      foot.title = link
        ? T("Связано с папкой: " + link.name, "Linked to local folder: " + link.name)
        : "IndexedDB";
    }
  }

  /* ---------- ZIP Export/Import, .azlink Share & Local Folder Sync ---------- */
  function updateFolderSyncUi() {
    var share = window.AzIdeShare;
    var canFolder = !!(share && share.supportsLocalFolder && share.supportsLocalFolder());
    var btnOpen = $("#btnOpenFolder");
    var btnSave = $("#btnSaveFolder");
    var btnWelOpen = $("#btnWelcomeOpenFolder");
    var sepWel = $("#sepWelcomeFolder");
    if (btnOpen) btnOpen.classList.toggle("hidden", !canFolder);
    if (btnWelOpen) btnWelOpen.classList.toggle("hidden", !canFolder);
    if (sepWel) sepWel.classList.toggle("hidden", !canFolder);
    if (btnSave) {
      var ap = FS() ? FS().getActiveProject() : null;
      var link = (canFolder && ap) ? share.getLinkedFolder(ap.id) : null;
      btnSave.classList.toggle("hidden", !link);
      if (link) {
        var tip = T("Сохранить в папку «" + link.name + "»", "Save to folder \"" + link.name + "\"");
        btnSave.title = tip;
        btnSave.setAttribute("aria-label", tip);
      }
    }
  }

  function exportProjectZip(includeVs) {
    toggleExportMenu(false);
    if (!window.AzIdeShare || !FS() || !state.ready) return;
    if (!FS().getActiveProject()) {
      notify(T("Нет проекта", "No active project"), "", "info");
      return;
    }
    flushAllPendingSaves(false).then(function () {
      return window.AzIdeShare.exportActiveProjectZip({ includeVs: includeVs !== false });
    }).then(function (info) {
      var extra = (info.addedVs && info.addedVs.length)
        ? (" · +" + info.addedVs.join(", "))
        : "";
      notify(
        T("Архив скачан", "Exported ZIP"),
        info.fileName + " (" + info.fileCount + " · " + FS().formatBytes(info.bytes) + extra + ")",
        "ok"
      );
    }).catch(function (err) {
      notify(T("Ошибка экспорта", "Export failed"), err && err.message ? err.message : String(err), "err");
    });
  }

  function addVsSolutionFiles() {
    toggleExportMenu(false);
    if (!window.AzIdeShare || !FS() || !state.ready) return;
    if (!FS().getActiveProject()) {
      notify(T("Нет проекта", "No active project"), "", "info");
      return;
    }
    flushAllPendingSaves(false).then(function () {
      return window.AzIdeShare.addVsSolutionToActiveProject({ overwrite: false });
    }).then(function (res) {
      if (!res.created.length) {
        if (res.slnxPath && FS().getFile(res.slnxPath)) activateTab(res.slnxPath);
        notify(
          T("Visual Studio уже настроен", "VS files already exist"),
          res.slnxPath || ".slnx",
          "info"
        );
        return;
      }
      renderExplorer();
      renderTabs();
      updateWelcomeInfo();
      if (res.slnxPath && FS().getFile(res.slnxPath)) activateTab(res.slnxPath);
      notify(
        T("Созданы файлы Visual Studio", "Generated Visual Studio files"),
        res.created.join(", "),
        "ok"
      );
    }).catch(function (err) {
      notify(T("Ошибка генерации .slnx", ".slnx generation failed"), err && err.message ? err.message : String(err), "err");
    });
  }

  function toggleExportMenu(show) {
    var menu = $("#ideExportMenu");
    var btn = $("#btnExportZip");
    if (!menu || !btn) return;
    var open = (typeof show === "boolean") ? show : menu.classList.contains("hidden");
    if (open) toggleImportMenu(false);
    menu.classList.toggle("hidden", !open);
    btn.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function importZipArchive(file) {
    if (!window.AzIdeShare || !FS() || !state.ready || !file) return;
    flushAllPendingSaves(false).then(function () {
      return window.AzIdeShare.importZipFile(file);
    }).then(function (res) {
      setSidebarOpen(true);
      loadProjectIntoUi(true);
      var sub = res.project.name + " (" + res.fileCount + T(" ф.)", " files)") +
        (res.skipped > 0 ? T(", пропущено: " + res.skipped, ", skipped: " + res.skipped) : "");
      notify(T("Проект импортирован", "Project imported"), sub, "ok");
    }).catch(function (err) {
      notify(T("Ошибка импорта .zip", "ZIP import failed"), err && err.message ? err.message : String(err), "err");
    });
  }

  function toggleImportMenu(show) {
    var menu = $("#ideImportMenu");
    var btn = $("#btnImportMenu");
    if (!menu || !btn) return;
    var open = (typeof show === "boolean") ? show : menu.classList.contains("hidden");
    if (open) toggleExportMenu(false);
    menu.classList.toggle("hidden", !open);
    btn.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function importAzlinkArchive(file) {
    if (!window.AzIdeShare || !FS() || !state.ready || !file) return;
    flushAllPendingSaves(false).then(function () {
      return window.AzIdeShare.importAzlinkFile(file);
    }).then(function (res) {
      setSidebarOpen(true);
      loadProjectIntoUi(true);
      var sub = res.project.name + " (" + res.fileCount + T(" ф.)", " files)") +
        (res.skipped > 0 ? T(", пропущено: " + res.skipped, ", skipped: " + res.skipped) : "");
      notify(T("Открыт .azlink", "Imported .azlink"), sub, "ok");
    }).catch(function (err) {
      notify(T("Ошибка импорта .azlink", ".azlink import failed"), err && err.message ? err.message : String(err), "err");
    });
  }

  function shareProjectUrl() {
    if (!window.AzIdeShare || !FS() || !state.ready) return;
    if (!FS().getActiveProject()) {
      notify(T("Нет проекта", "No active project"), "", "info");
      return;
    }
    flushAllPendingSaves(false).then(function () {
      return window.AzIdeShare.exportActiveProjectAzlink();
    }).then(function (info) {
      notify(
        T("Ссылка .azlink сохранена", "Saved .azlink share file"),
        info.fileName + " (" + info.fileCount + T(" ф. · ", " files · ") + FS().formatBytes(info.bytes) + ")",
        "ok"
      );
    }).catch(function (err) {
      notify(T("Ошибка создания .azlink", ".azlink export failed"), err && err.message ? err.message : String(err), "err");
    });
  }

  function openLocalFolderProject() {
    if (!window.AzIdeShare || !FS() || !state.ready) return;
    flushAllPendingSaves(false).then(function () {
      return window.AzIdeShare.openLocalFolder();
    }).then(function (res) {
      setSidebarOpen(true);
      loadProjectIntoUi(true);
      var sub = res.folderName + " (" + res.fileCount + T(" ф.)", " files)") +
        (res.skipped > 0 ? T(", пропущено: " + res.skipped, ", skipped: " + res.skipped) : "");
      notify(T("Папка открыта", "Folder opened"), sub, "ok");
    }).catch(function (err) {
      if (err && err.name === "AbortError") return;
      notify(T("Ошибка открытия папки", "Open folder failed"), err && err.message ? err.message : String(err), "err");
    });
  }

  function saveToLinkedFolder() {
    if (!window.AzIdeShare || !FS() || !state.ready) return;
    flushAllPendingSaves(false).then(function () {
      return window.AzIdeShare.saveActiveToLinkedFolder();
    }).then(function (res) {
      notify(
        T("Сохранено в папку", "Saved to folder"),
        res.folderName + " (" + res.written + T(" ф.)", " files)"),
        "ok"
      );
    }).catch(function (err) {
      if (err && err.name === "AbortError") return;
      notify(T("Ошибка сохранения", "Folder save failed"), err && err.message ? err.message : String(err), "err");
    });
  }

  function tryImportSharedHash(fromHashChange) {
    if (!window.AzIdeShare || !FS()) return Promise.resolve(false);
    var h = window.location.hash || "";
    if (h.indexOf(window.AzIdeShare.SHARE_PREFIX) !== 0) return Promise.resolve(false);
    var prep = fromHashChange ? flushAllPendingSaves(false) : Promise.resolve();
    return prep.then(function () {
      return window.AzIdeShare.tryImportFromLocationHash();
    }).then(function (res) {
      if (!res) return false;
      setSidebarOpen(true);
      loadProjectIntoUi(true);
      notify(
        T("Открыт проект по ссылке", "Opened shared project"),
        res.project.name + " (" + res.fileCount + T(" ф.)", " files)"),
        "ok"
      );
      return true;
    }).catch(function (err) {
      notify(T("Некорректная share-ссылка", "Invalid share link"), err && err.message ? err.message : String(err), "err");
      try { window.history.replaceState(null, "", window.location.pathname + window.location.search); } catch (_) {}
      return false;
    });
  }

  /* ---------- Tabs, Welcome & Status Bar ---------- */
  function renderTabs() {
    var bar = $("#ideTabs");
    if (!bar) return;
    var counts = diagCountsByFile().byFile;
    bar.innerHTML = "";
    state.openTabs.forEach(function (tabId) {
      var isGT = isGameTab(tabId);
      var rawPath = isGT ? gameRelOf(tabId) : tabId;
      var ic = iconForPath(rawPath);
      var btn = document.createElement("div");
      btn.className = "ide-tab" + (state.activeTab === tabId ? " active" : "") + (isGT ? " is-gamefs" : "");
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", state.activeTab === tabId ? "true" : "false");
      btn.setAttribute("data-tab", tabId);
      btn.title = tabId === "welcome"
        ? T("Старт", "Welcome")
        : (isGT ? ("MEMFS: /" + rawPath) : tabId);

      var label = tabId === "welcome" ? T("Старт", "Welcome") : baseName(rawPath);
      var fc = isGT ? null : counts[tabId];
      var badge = "";
      if (fc && fc.errs > 0) {
        badge = '<span class="ide-tab-err">' + fc.errs + "</span>";
      } else if (state.dirtyFiles[tabId]) {
        badge = '<span class="ide-tab-dirty" title="' + escHtml(T("Несохранённые изменения (Ctrl+S)", "Unsaved changes (Ctrl+S)")) + '"></span>';
      }
      var closeBtn = state.openTabs.length > 1
        ? '<button type="button" class="ide-tab-x" aria-label="Close">×</button>'
        : "";

      btn.innerHTML =
        '<span class="ide-tab-ic ' + ic.cls + '">' + ic.text + "</span>" +
        '<span class="ide-tab-name">' + escHtml(label) + "</span>" +
        badge + closeBtn;

      btn.addEventListener("click", function (e) {
        if (e.target.closest(".ide-tab-x")) {
          closeTab(tabId);
          return;
        }
        if (state.activeTab === tabId) return;
        activateTab(tabId);
      });
      bar.appendChild(btn);
    });
  }

  function updateWelcomeInfo() {
    var hint = $("#welcomeCppHint");
    var btnLabel = $("#welcomeCppBtnLabel");
    if (!hint || !btnLabel || !FS() || !state.ready) return;
    var ap = FS().getActiveProject();
    if (!ap) {
      hint.textContent = T("Нет проектов — создай пустой C++-мод или выбери шаблон", "No projects — create a new C++ mod or pick a template");
      hint.classList.remove("has-draft");
      btnLabel.textContent = T("Создать на C++", "New C++ mod");
      return;
    }
    var modified = FS().hasUserChanges();
    if (modified && ap) {
      hint.textContent = T(
        "Проект: " + ap.name + " (" + FS().listFiles().length + " ф.)",
        "Project: " + ap.name + " (" + FS().listFiles().length + " files)"
      );
      hint.classList.add("has-draft");
      btnLabel.textContent = T("Продолжить на C++", "Continue in C++");
    } else {
      hint.textContent = T("Полный SDK • 31 подсистема • Clang → WASM", "Full SDK • 31 subsystems • Clang → WASM");
      hint.classList.remove("has-draft");
      btnLabel.textContent = T("Разработка на C++", "Develop in C++");
    }
  }

  function updateStatusBar() {
    var counts = diagCountsByFile();
    var errEl = $("#sbErrors");
    var warnEl = $("#sbWarnings");
    if (errEl) errEl.textContent = String(counts.errs);
    if (warnEl) warnEl.textContent = String(counts.warns);
    var probBtn = $("#sbProblems");
    if (probBtn) probBtn.classList.toggle("has-err", counts.errs > 0);

    var posEl = $("#sbPos");
    var langEl = $("#sbLang");
    if (state.activeTab === "welcome") {
      if (posEl) posEl.textContent = T("Старт", "Start");
      if (langEl) langEl.textContent = "AzForge Studio";
      return;
    }
    var binBox = getActiveBinBox();
    var customMeta = (binBox && !binBox.classList.contains("hidden") && window.AzCustomEditors)
      ? window.AzCustomEditors.getActiveMeta(binBox)
      : null;
    var customLabel = (customMeta && (customMeta.labelRu || customMeta.labelEn))
      ? T(customMeta.labelRu || customMeta.labelEn, customMeta.labelEn || customMeta.labelRu)
      : "";

    if (isGameTab(state.activeTab) && GFS()) {
      var gRec = GFS().readFile(gameRelOf(state.activeTab));
      if (gRec && gRec.kind === "binary") {
        if (posEl) posEl.textContent = GFS().formatBytes(gRec.size);
        if (langEl) langEl.textContent = customLabel ? ("MEMFS · " + customLabel) : "MEMFS Binary";
        return;
      }
      var gl = langForPath(gameRelOf(state.activeTab));
      if (langEl) {
        var gDet = (gl === "azscript" || gl === "plaintext" || gl === "ini") ? detectActiveTextKind(state.activeTab) : null;
        var gLbl = gDet
          ? T(gDet.labelRu, gDet.labelEn)
          : (gl === "azscript" ? "AzScript" : gl === "ini" ? "INI" : gl === "azjson" ? "JSON" : gl === "cpp" ? "C++" : "Text");
        langEl.textContent = "MEMFS · " + gLbl;
      }
      if (posEl) {
        if (state.editor && state.editor.getModel()) {
          var gpos = state.editor.getPosition();
          posEl.textContent = gpos ? ("Ln " + gpos.lineNumber + ", Col " + gpos.column) : "Ln 1, Col 1";
        } else {
          posEl.textContent = "Ln 1, Col 1";
        }
      }
      return;
    }
    var rec = FS() ? FS().getFile(state.activeTab) : null;
    if (rec && rec.kind === "binary") {
      if (posEl) posEl.textContent = FS().formatBytes(rec.size);
      if (langEl) langEl.textContent = customLabel || "Binary";
      return;
    }
    var lang = langForPath(state.activeTab);
    if (langEl) {
      if (customLabel) {
        langEl.textContent = customLabel;
      } else if (lang === "cpp") {
        langEl.textContent = state.monacoFailed ? "C++17 (basic)" : "C++17";
      } else if (lang === "azjson") {
        langEl.textContent = "JSON";
      } else if (lang === "azxml") {
        langEl.textContent = "XML";
      } else if (lang === "azscript" || lang === "plaintext") {
        var det = detectActiveTextKind(state.activeTab);
        langEl.textContent = det ? T(det.labelRu, det.labelEn) : "Text";
      } else {
        langEl.textContent = "Text";
      }
    }
    if (posEl) {
      if (state.editor && state.editor.getModel()) {
        var pos = state.editor.getPosition();
        posEl.textContent = pos ? ("Ln " + pos.lineNumber + ", Col " + pos.column) : "Ln 1, Col 1";
      } else {
        posEl.textContent = "Ln 1, Col 1";
      }
    }
  }

  function detectActiveTextKind(tabId) {
    if (!tabId || tabId === "welcome" || !window.AzCustomEditors || typeof window.AzCustomEditors.detectTextKind !== "function") {
      return null;
    }
    var path = isGameTab(tabId) ? gameRelOf(tabId) : tabId;
    var ext = FS() ? FS().extOf(path) : "";
    if (ext !== ".txt" && ext !== ".cfg" && ext !== ".ini" && ext !== ".scr" && ext !== ".script" && ext !== ".mis") {
      return null;
    }
    var txt = "";
    if (state.models[tabId]) {
      txt = state.models[tabId].getValue();
    } else if (isGameTab(tabId) && GFS()) {
      var gr = GFS().readFile(path);
      if (gr && gr.kind === "text") txt = String(gr.text || gr.content || "");
    } else if (FS()) {
      var pr = FS().getFile(path);
      if (pr && pr.kind === "text") txt = String(pr.content || "");
    }
    return window.AzCustomEditors.detectTextKind(path, txt);
  }

  function findTextCustomEditor(tabId, text) {
    if (!tabId || tabId === "welcome" || !window.AzCustomEditors || typeof window.AzCustomEditors.find !== "function") {
      return null;
    }
    var rawPath = isGameTab(tabId) ? gameRelOf(tabId) : tabId;
    var ext = FS() ? FS().extOf(rawPath) : "";
    if (ext !== ".txt" && ext !== ".cfg" && ext !== ".ini" && ext !== ".scr" && ext !== ".script" && ext !== ".mis") {
      return null;
    }
    var tk = (typeof window.AzCustomEditors.detectTextKind === "function")
      ? window.AzCustomEditors.detectTextKind(rawPath, text)
      : null;
    var ed = window.AzCustomEditors.find({
      kind: "text",
      source: isGameTab(tabId) ? "memfs" : "project",
      path: rawPath,
      rel: rawPath,
      name: baseName(rawPath),
      text: text,
      textKind: tk
    });
    return ed ? { editor: ed, textKind: tk } : null;
  }

  function downloadTextFile(filename, content) {
    var blob = new Blob([String(content == null ? "" : content)], { type: "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = baseName(filename) || "script.txt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { try { URL.revokeObjectURL(url); } catch (_) {} }, 1500);
  }

  function openRelativeAsset(relPath) {
    var clean = String(relPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
    if (!clean) return;
    if (FS() && FS().getActiveProject()) {
      var resPref = activeResmodPrefix();
      var candidates = [resPref + clean, resPref + clean.toLowerCase(), clean];
      for (var i = 0; i < candidates.length; i++) {
        if (FS().getFile(candidates[i])) {
          activateTab(candidates[i]);
          return;
        }
      }
      var files = FS().listFiles();
      var wantLow = clean.toLowerCase();
      for (var j = 0; j < files.length; j++) {
        var fp = String(files[j].path || "");
        var low = fp.toLowerCase();
        if (low === wantLow || low.endsWith("/" + wantLow)) {
          activateTab(fp);
          return;
        }
      }
    }
    if (GFS() && GFS().exists(clean)) {
      openGameFile(clean);
      return;
    }
    if (GFS() && GFS().exists(clean.toLowerCase())) {
      openGameFile(clean.toLowerCase());
      return;
    }
    notify(T("Ресурс не найден", "Asset not found"), clean, "warn");
  }

  function switchTextTabViewMode(tabId, mode, jumpLine) {
    if (!tabId || tabId === "welcome") return;
    state.textViewModes[tabId] = (mode === "code") ? "code" : "custom";
    activateTab(tabId);
    if (mode === "code" && jumpLine > 0) {
      ensureMonaco().then(function () {
        if (state.activeTab !== tabId || !state.editor || !state.models[tabId]) return;
        var ln = Math.max(1, parseInt(jumpLine, 10) || 1);
        requestAnimationFrame(function () {
          if (state.activeTab !== tabId || !state.editor || !state.models[tabId]) return;
          syncMinimapAndLayout();
          state.editor.setPosition({ lineNumber: ln, column: 1 });
          state.editor.revealLineInCenter(ln);
          state.editor.focus();
        });
      });
    }
  }

  function updateTextCustomBar(matchInfo, isCustomActive) {
    var bar = $("#ideTextCustomBar");
    if (!bar) return;
    if (!matchInfo || isCustomActive) {
      bar.classList.add("hidden");
      return;
    }
    bar.classList.remove("hidden");
    var badge = $("#tceBarBadge");
    if (badge) badge.textContent = (matchInfo.textKind && matchInfo.textKind.badge) || "VISUAL";
    var lbl = $("#tceBarLabel");
    if (lbl) {
      var ed = matchInfo.editor;
      var edName = T(ed.labelRu || ed.labelEn || "Визуальный редактор", ed.labelEn || ed.labelRu || "Visual editor");
      lbl.textContent = edName + " · " + T("режим кода", "code mode");
    }
    var btn = $("#btnTceBarVisual");
    if (btn) {
      btn.textContent = T("Визуальный редактор", "Visual editor");
      btn.title = T("Переключиться в визуальный редактор", "Switch to visual editor");
    }
  }

  function activateTab(tabId, opts) {
    opts = opts || {};
    var forceReload = !!opts.forceReload;
    var isGT = isGameTab(tabId);
    if (isGT) {
      if (!GFS() || !GFS().exists(gameRelOf(tabId))) {
        tabId = "welcome";
        isGT = false;
      }
    } else if (tabId !== "welcome" && FS() && !FS().getFile(tabId)) {
      tabId = "welcome";
    }
    if (state.openTabs.indexOf(tabId) === -1) {
      state.openTabs.push(tabId);
    }
    state.activeTab = tabId;
    if (GFS()) GFS().setSelected(isGT ? gameRelOf(tabId) : "");

    var welcomeEl = $("#ideWelcome");
    var codeStage = $("#ideCodeStage");
    var binView = $("#ideBinaryView");
    var isWelcome = tabId === "welcome";
    var gRec = (isGT && GFS()) ? GFS().readFile(gameRelOf(tabId)) : null;
    var rec = (!isWelcome && !isGT && FS()) ? FS().getFile(tabId) : null;
    var isBin = isGT ? !!(gRec && gRec.kind === "binary") : !!(rec && rec.kind === "binary");

    var liveText = (!isWelcome && !isBin) ? (getLiveTextForTab(tabId) || "") : "";
    var textCustomMatch = (!isWelcome && !isBin) ? findTextCustomEditor(tabId, liveText) : null;
    var isTextCustomActive = !!(textCustomMatch && (state.textViewModes[tabId] || "custom") === "custom");
    var showCustomHost = isBin || isTextCustomActive;

    if (welcomeEl) welcomeEl.classList.toggle("hidden", !isWelcome);
    if (codeStage) codeStage.classList.toggle("hidden", isWelcome || showCustomHost);
    if (binView) {
      binView.classList.toggle("hidden", !showCustomHost);
      binView.classList.toggle("has-bin-panes", showCustomHost);
    }

    if (showCustomHost && binView) {
      var existingPane = state.binPanes[tabId];
      if (!existingPane || forceReload || (!!existingPane.isTextCustom !== isTextCustomActive)) {
        disposeBinaryPane(tabId);
        var paneEl = document.createElement("div");
        paneEl.className = "ide-bin-pane";
        paneEl.setAttribute("data-tab-pane", tabId);
        binView.appendChild(paneEl);
        var blobUrl = "";
        if (isTextCustomActive) {
          var rawRel = isGT ? gameRelOf(tabId) : tabId;
          var textMounted = window.AzCustomEditors.mount(paneEl, {
            kind: "text",
            source: isGT ? "memfs" : "project",
            path: rawRel,
            rel: rawRel,
            name: baseName(rawRel),
            text: liveText,
            textKind: textCustomMatch.textKind,
            dirty: !!state.dirtyFiles[tabId],
            hasProject: !!(FS() && FS().getActiveProject()),
            hasOriginal: !!(isGT && gRec && gRec.hasOriginal),
            edited: !!(isGT && gRec && gRec.edited),
            isMod: !!(isGT && gRec && gRec.isMod),
            encoding: isGT && gRec ? gRec.encoding : "utf-8",
            getText: function () { return getLiveTextForTab(tabId) || ""; },
            setText: function (nextTxt) { setLiveTextForTab(tabId, nextTxt, true); },
            saveText: function () { return saveTextTab(tabId, true); },
            onReload: function () {
              if (isGT) {
                reloadGameTab(rawRel);
                notify(T("Перечитано из MEMFS", "Reloaded from MEMFS"), "/" + rawRel, "info");
              } else {
                disposeModel(tabId);
                activateTab(tabId, { forceReload: true });
              }
            },
            onRevert: isGT ? function () {
              if (!GFS()) return;
              var r = GFS().revertFile(rawRel);
              if (r && r.ok) notify(T("Файл откачен", "File reverted"), "/" + rawRel, "info");
            } : null,
            onCopyToResmod: isGT ? function () { copyGameFileToResmod(rawRel); } : null,
            onDownload: function () {
              if (isGT && GFS()) GFS().downloadFile(rawRel);
              else downloadTextFile(rawRel, getLiveTextForTab(tabId) || "");
            },
            onSwitchToCode: function (lineNum) { switchTextTabViewMode(tabId, "code", lineNum); },
            onOpenAsset: openRelativeAsset,
            onNotify: notify
          });
          if (textMounted) {
            state.binPanes[tabId] = {
              el: paneEl,
              blobUrl: "",
              isTextCustom: true,
              syncedVersion: state.textVersions[tabId] || 0
            };
          } else {
            if (paneEl.parentNode) paneEl.parentNode.removeChild(paneEl);
            isTextCustomActive = false;
            showCustomHost = false;
            if (codeStage) codeStage.classList.remove("hidden");
            if (binView) {
              binView.classList.add("hidden");
              binView.classList.remove("has-bin-panes");
            }
          }
        } else if (isGT && gRec) {
          blobUrl = GFS().renderBinaryInspector(paneEl, gRec, {
            hasProject: !!(FS() && FS().getActiveProject()),
            onReload: function () { activateTab(tabId, { forceReload: true }); },
            onSaved: function () {
              renderTabs();
              if (state.sidebarOpen && state.sidebarMode === "gamefs" && GFS()) GFS().renderTree();
              updateStatusBar();
            },
            onDirtyChange: function (dirty) { setBinaryTabDirty(tabId, dirty); }
          }) || "";
          state.binPanes[tabId] = { el: paneEl, blobUrl: blobUrl, isTextCustom: false };
        } else {
          blobUrl = renderBinaryPreviewInto(paneEl, rec) || "";
          state.binPanes[tabId] = { el: paneEl, blobUrl: blobUrl, isTextCustom: false };
        }
      } else if (isTextCustomActive && existingPane) {
        var curVer = state.textVersions[tabId] || 0;
        if (existingPane.syncedVersion !== curVer && window.AzCustomEditors) {
          window.AzCustomEditors.notifyTextUpdate(existingPane.el, liveText);
          existingPane.syncedVersion = curVer;
        }
        notifyTextPaneDirty(tabId);
      }
      if (showCustomHost) hideAllBinaryPanes(tabId);
      else hideAllBinaryPanes(null);
    } else {
      hideAllBinaryPanes(null);
    }

    var activeBin = showCustomHost ? getActiveBinBox() : null;
    var wantsWide = !!(showCustomHost && activeBin && window.AzCustomEditors && window.AzCustomEditors.wantsFullWidth(activeBin));
    var edPaneEl = $(".pg-editor-pane");
    if (edPaneEl) edPaneEl.classList.toggle("is-custom-mode", !!(showCustomHost && activeBin && window.AzCustomEditors && window.AzCustomEditors.isMounted(activeBin)));
    if (setAutoFullWidthFn) setAutoFullWidthFn(wantsWide, tabId);

    updateGameFsBar();
    updateTextCustomBar(textCustomMatch, isTextCustomActive);
    renderTabs();
    renderExplorer();
    if (state.sidebarOpen && state.sidebarMode === "gamefs" && GFS()) GFS().renderTree();
    updateStatusBar();
    persistTabState();

    if (!isWelcome && !showCustomHost) {
      ensureMonaco().then(function (monaco) {
        if (state.activeTab !== tabId) return;
        if (monaco && state.editor) {
          var model = getOrCreateModel(tabId);
          if (model && state.editor.getModel() !== model) {
            state.editor.setModel(model);
          }
          state.editor.updateOptions({ readOnly: false });
          applyAllMarkersToMonaco();
          requestAnimationFrame(syncMinimapAndLayout);
          state.editor.focus();
          updateStatusBar();
        } else {
          syncFallbackTextarea();
        }
      });
    }
  }

  function closeTab(tabId) {
    var idx = state.openTabs.indexOf(tabId);
    if (idx === -1) return;
    disposeModel(tabId);
    disposeBinaryPane(tabId);
    delete state.textViewModes[tabId];
    state.openTabs.splice(idx, 1);
    if (!state.openTabs.length) {
      state.openTabs.push("welcome");
      activateTab("welcome");
      return;
    }
    if (state.activeTab === tabId) {
      activateTab(state.openTabs[Math.max(0, idx - 1)]);
    } else {
      renderTabs();
      persistTabState();
    }
  }

  function setSidebarMode(mode, forceOpen) {
    var nextMode = mode === "gamefs" ? "gamefs" : "explorer";
    if (typeof forceOpen === "boolean") {
      state.sidebarMode = nextMode;
      state.sidebarOpen = forceOpen;
    } else if (state.sidebarOpen && state.sidebarMode === nextMode) {
      state.sidebarOpen = false;
    } else {
      state.sidebarMode = nextMode;
      state.sidebarOpen = true;
    }
    try { localStorage.setItem(SIDEBAR_KEY, state.sidebarOpen ? "1" : "0"); } catch (e) {}
    syncSidebarUi();
    if (state.sidebarOpen) {
      if (state.sidebarMode === "gamefs" && GFS()) GFS().renderTree();
      else renderExplorer();
    }
    if (state.editor && state.activeTab !== "welcome") {
      requestAnimationFrame(syncMinimapAndLayout);
    }
  }

  function setSidebarOpen(open) {
    state.sidebarOpen = !!open;
    if (open) state.sidebarMode = "explorer";
    try { localStorage.setItem(SIDEBAR_KEY, state.sidebarOpen ? "1" : "0"); } catch (e) {}
    renderExplorer();
    if (state.editor && state.activeTab !== "welcome") {
      requestAnimationFrame(syncMinimapAndLayout);
    }
  }

  function openCppMode(templateId) {
    if (!FS() || !state.ready) return Promise.resolve();
    if (!templateId) {
      var p = FS().getActiveProject();
      if (!p) {
        return FS().createProject("My Mod", "minimal").then(function () {
          setSidebarOpen(true);
          loadProjectIntoUi(true);
        });
      }
      var target = (p.activeFile && FS().getFile(p.activeFile))
        ? p.activeFile
        : (FS().getFile("Mod.cpp") ? "Mod.cpp" : ((FS().listFiles()[0] || {}).path || "welcome"));
      if (target !== "welcome" && state.openTabs.indexOf(target) === -1) state.openTabs.push(target);
      activateTab(target);
      return Promise.resolve();
    }
    var labels = {
      showcase: "Showcase Mod",
      minimal: "Minimal Mod",
      menu_override: "Menu Override"
    };
    var pName = labels[templateId] || "New Mod";
    var realTpl = templateId === "__autorun_showcase" ? "showcase" : templateId;
    if (!FS().getActiveProject()) {
      return FS().createProject(pName, realTpl).then(function () {
        if (realTpl === "menu_override") setSidebarOpen(true);
        loadProjectIntoUi(true);
      });
    }
    // Preserve custom user projects: if active project has changes and template differs, create a new project
    if (FS().hasUserChanges() && templateId !== "__autorun_showcase") {
      var n = FS().listProjects().length + 1;
      return FS().createProject(pName + " " + n, templateId).then(function () {
        if (templateId === "menu_override") setSidebarOpen(true);
        loadProjectIntoUi(true);
        notify(T("Создан проект", "Created project"), FS().getActiveProject().name, "ok");
      });
    }
    return FS().resetActiveToTemplate(realTpl).then(function () {
      if (realTpl === "menu_override") setSidebarOpen(true);
      loadProjectIntoUi(true);
    });
  }

  /* ---------- 2-Axis Collapsible Split-Pane Resizer (Editor / Game / Console) ---------- */
  function initResizer() {
    var handleV = $("#pgSplitHandle");
    var handleH = $("#pgSplitHHandle");
    var grid = $(".pg-grid");
    var editorPane = $(".pg-editor-pane");
    var viewportPane = $(".pg-viewport-pane");
    var consolePane = $(".pg-console-pane");
    if (!grid || !editorPane || !viewportPane || !consolePane) return;

    var HANDLE_PX = 12;
    var DEFAULT_EDITOR_PCT = 48;
    var DEFAULT_CONSOLE_H = 220;
    var MIN_EDITOR_PX = 220;
    var COLLAPSE_EDITOR_PX = 140;
    var MIN_VIEWPORT_PX = 220;
    var COLLAPSE_VIEWPORT_PX = 140;
    var RESTORE_X_PX = 52;

    var MIN_TOP_PX = 200;
    var COLLAPSE_TOP_PX = 120;
    var MIN_CONSOLE_PX = 104;
    var COLLAPSE_CONSOLE_PX = 64;
    var RESTORE_Y_PX = 44;

    var layout = {
      editorPct: DEFAULT_EDITOR_PCT,
      consoleH: DEFAULT_CONSOLE_H,
      colCollapsed: "none",   // "none" | "editor" | "viewport"
      rowCollapsed: "none"    // "none" | "console" | "top"
    };

    try {
      var raw = localStorage.getItem(LAYOUT_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          if (typeof parsed.editorPct === "number" && isFinite(parsed.editorPct) && parsed.editorPct >= 15 && parsed.editorPct <= 85) {
            layout.editorPct = parsed.editorPct;
          }
          if (typeof parsed.consoleH === "number" && isFinite(parsed.consoleH) && parsed.consoleH >= MIN_CONSOLE_PX && parsed.consoleH <= 900) {
            layout.consoleH = parsed.consoleH;
          }
          if (parsed.colCollapsed === "editor" || parsed.colCollapsed === "viewport" || parsed.colCollapsed === "none") {
            layout.colCollapsed = parsed.colCollapsed;
          }
          if (parsed.rowCollapsed === "console" || parsed.rowCollapsed === "top" || parsed.rowCollapsed === "none") {
            layout.rowCollapsed = parsed.rowCollapsed;
          }
        }
      } else {
        var oldPct = parseFloat(localStorage.getItem(SPLIT_KEY) || "");
        if (oldPct >= 20 && oldPct <= 80) layout.editorPct = oldPct;
      }
    } catch (_) {}

    function saveLayout() {
      try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch (_) {}
    }

    function updateHandleTitles() {
      if (handleV) {
        if (layout.colCollapsed === "editor") {
          handleV.title = T("Потяни вправо, чтобы вернуть редактор (двойной клик — сброс)", "Drag right to restore Editor (double-click to reset)");
        } else if (layout.colCollapsed === "viewport") {
          handleV.title = T("Потяни влево, чтобы вернуть игру (двойной клик — сброс)", "Drag left to restore Game (double-click to reset)");
        } else {
          handleV.title = T("Потяни для изменения ширины или сверни панель до края (двойной клик — сброс)", "Drag to resize or pull to edge to collapse (double-click to reset)");
        }
      }
      if (handleH) {
        if (layout.rowCollapsed === "console") {
          handleH.title = T("Потяни вверх, чтобы вернуть консоль (двойной клик — сброс)", "Drag up to restore Console (double-click to reset)");
        } else if (layout.rowCollapsed === "top") {
          handleH.title = T("Потяни вниз, чтобы вернуть редактор и игру (двойной клик — сброс)", "Drag down to restore Editor & Game (double-click to reset)");
        } else {
          handleH.title = T("Потяни для изменения высоты или сверни до края (двойной клик — сброс)", "Drag to resize or pull to edge to collapse (double-click to reset)");
        }
      }
    }
    refreshSplitterTitlesFn = updateHandleTitles;

    function computeGridHeight() {
      var top = grid.getBoundingClientRect().top;
      if (!isFinite(top) || top < 0 || top > 320) top = 112;
      return Math.max(460, Math.min(1280, Math.floor(window.innerHeight - top - 14)));
    }

    function notifyChildren() {
      requestAnimationFrame(function () {
        syncMinimapAndLayout();
        if (typeof window.AzFitCanvas === "function") window.AzFitCanvas();
      });
    }

    function applyLayout(preview) {
      preview = preview || {};
      if (window.innerWidth <= 1120) {
        grid.style.height = "";
        grid.style.gridTemplateColumns = "";
        grid.style.gridTemplateRows = "";
        editorPane.classList.remove("is-collapsed", "is-collapsing");
        viewportPane.classList.remove("is-collapsed", "is-collapsing");
        consolePane.classList.remove("is-collapsed", "is-collapsing");
        if (handleV) handleV.classList.remove("is-collapsed", "is-edge-left", "is-edge-right");
        if (handleH) handleH.classList.remove("is-edge-top", "is-edge-bottom");
        notifyChildren();
        return;
      }

      var totalH = computeGridHeight();
      grid.style.height = totalH + "px";

      var totalW = grid.clientWidth || Math.max(800, window.innerWidth - 32);
      var usableW = Math.max(1, totalW - HANDLE_PX);
      var usableH = Math.max(1, totalH - HANDLE_PX);

      // Horizontal (Editor <-> Game)
      var effectiveCol = (autoFullWidth && !manualShowGame) ? "viewport" : layout.colCollapsed;
      var topCollapsed = layout.rowCollapsed === "top";
      var edCollapsed = topCollapsed || effectiveCol === "editor";
      var vpCollapsed = topCollapsed || effectiveCol === "viewport";

      if (effectiveCol === "editor") {
        grid.style.gridTemplateColumns = "0px " + HANDLE_PX + "px minmax(0, 1fr)";
      } else if (effectiveCol === "viewport") {
        grid.style.gridTemplateColumns = "minmax(0, 1fr) " + HANDLE_PX + "px 0px";
      } else if (typeof preview.leftPx === "number") {
        var pLeft = Math.max(0, Math.min(usableW, Math.round(preview.leftPx)));
        grid.style.gridTemplateColumns = pLeft + "px " + HANDLE_PX + "px minmax(0, 1fr)";
      } else {
        var leftPx = Math.round((layout.editorPct / 100) * usableW);
        var minL = Math.min(MIN_EDITOR_PX, Math.floor(usableW * 0.4));
        var maxL = Math.max(minL, usableW - Math.min(MIN_VIEWPORT_PX, Math.floor(usableW * 0.4)));
        leftPx = Math.max(minL, Math.min(maxL, leftPx));
        var effPct = (leftPx / usableW) * 100;
        grid.style.gridTemplateColumns = effPct.toFixed(2) + "% " + HANDLE_PX + "px minmax(0, 1fr)";
      }

      // Vertical (Top row <-> Console)
      var conCollapsed = layout.rowCollapsed === "console";
      if (conCollapsed) {
        grid.style.gridTemplateRows = "minmax(0, 1fr) " + HANDLE_PX + "px 0px";
      } else if (topCollapsed) {
        grid.style.gridTemplateRows = "0px " + HANDLE_PX + "px minmax(0, 1fr)";
      } else if (typeof preview.consolePx === "number") {
        var pCon = Math.max(0, Math.min(usableH, Math.round(preview.consolePx)));
        grid.style.gridTemplateRows = "minmax(0, 1fr) " + HANDLE_PX + "px " + pCon + "px";
      } else {
        var maxCon = Math.max(MIN_CONSOLE_PX, usableH - MIN_TOP_PX);
        var conPx = Math.max(MIN_CONSOLE_PX, Math.min(maxCon, Math.round(layout.consoleH)));
        grid.style.gridTemplateRows = "minmax(0, 1fr) " + HANDLE_PX + "px " + conPx + "px";
      }

      editorPane.classList.toggle("is-collapsed", edCollapsed);
      viewportPane.classList.toggle("is-collapsed", vpCollapsed);
      consolePane.classList.toggle("is-collapsed", conCollapsed);

      editorPane.classList.toggle("is-collapsing", preview.dim === "editor" || preview.dim === "top");
      viewportPane.classList.toggle("is-collapsing", preview.dim === "viewport" || preview.dim === "top");
      consolePane.classList.toggle("is-collapsing", preview.dim === "console");

      if (handleV) {
        handleV.classList.toggle("is-collapsed", topCollapsed);
        handleV.classList.toggle("is-edge-left", !topCollapsed && effectiveCol === "editor");
        handleV.classList.toggle("is-edge-right", !topCollapsed && effectiveCol === "viewport");
      }
      if (handleH) {
        handleH.classList.toggle("is-edge-bottom", conCollapsed);
        handleH.classList.toggle("is-edge-top", topCollapsed);
      }

      updateHandleTitles();
      if (window.AzCustomEditors && typeof window.AzCustomEditors.syncChrome === "function") {
        window.AzCustomEditors.syncChrome();
      }
      notifyChildren();
    }

    var autoFullWidth = false;
    var manualShowGame = false;
    var lastAutoTab = "";

    setAutoFullWidthFn = function (flag, tabId) {
      var next = !!flag;
      var changedTab = tabId !== lastAutoTab;
      lastAutoTab = tabId || "";
      if (changedTab || !next) manualShowGame = false;
      if (next && typeof window.AzSetGameFocus === "function") window.AzSetGameFocus(false);
      autoFullWidth = next;
      applyLayout();
    };

    isGameVisibleFn = function () {
      if (window.innerWidth <= 1120) return true;
      var effectiveCol = (autoFullWidth && !manualShowGame) ? "viewport" : layout.colCollapsed;
      return layout.rowCollapsed !== "top" && effectiveCol !== "viewport";
    };

    toggleGameSplitFn = function () {
      if (window.innerWidth <= 1120) return;
      if (autoFullWidth) {
        manualShowGame = !manualShowGame;
        if (manualShowGame && layout.colCollapsed === "viewport") layout.colCollapsed = "none";
      } else {
        layout.colCollapsed = layout.colCollapsed === "viewport" ? "none" : "viewport";
        saveLayout();
      }
      if (layout.rowCollapsed === "top") layout.rowCollapsed = "none";
      applyLayout();
    };

    ensureGameVisibleFn = function () {
      if (autoFullWidth) manualShowGame = true;
      if (layout.colCollapsed === "viewport") layout.colCollapsed = "none";
      if (layout.rowCollapsed === "top") layout.rowCollapsed = "none";
      applyLayout();
    };

    ensureConsoleVisibleFn = function () {
      if (layout.rowCollapsed === "console") {
        layout.rowCollapsed = "none";
        if (layout.consoleH < MIN_CONSOLE_PX) layout.consoleH = DEFAULT_CONSOLE_H;
        saveLayout();
        applyLayout();
      }
    };

    resetLayoutFn = function () {
      layout.editorPct = DEFAULT_EDITOR_PCT;
      layout.consoleH = DEFAULT_CONSOLE_H;
      layout.colCollapsed = "none";
      layout.rowCollapsed = "none";
      saveLayout();
      applyLayout();
    };

    applyLayout();
    window.addEventListener("resize", function () { applyLayout(); });

    // Vertical splitter drag (Editor <-> Game)
    if (handleV) {
      var dragV = false;
      var startedColState = "none";
      handleV.addEventListener("pointerdown", function (e) {
        if (window.innerWidth <= 1120 || e.button !== 0) return;
        dragV = true;
        startedColState = (autoFullWidth && !manualShowGame) ? "viewport" : layout.colCollapsed;
        handleV.setPointerCapture(e.pointerId);
        handleV.classList.add("dragging");
        document.body.classList.add("pg-resizing-v");
        e.preventDefault();
      });
      handleV.addEventListener("pointermove", function (e) {
        if (!dragV) return;
        var rect = grid.getBoundingClientRect();
        var usableW = Math.max(1, rect.width - HANDLE_PX);
        var rawLeft = e.clientX - rect.left - HANDLE_PX * 0.5;
        var rawRight = usableW - rawLeft;

        if (startedColState === "editor" && layout.colCollapsed === "editor") {
          if (e.clientX - rect.left >= RESTORE_X_PX) {
            layout.colCollapsed = "none";
            startedColState = "none";
            var openL = Math.max(MIN_EDITOR_PX, Math.min(usableW - MIN_VIEWPORT_PX, rawLeft));
            layout.editorPct = (openL / usableW) * 100;
            applyLayout({ leftPx: openL });
          }
          return;
        }
        if (startedColState === "viewport" && layout.colCollapsed === "viewport") {
          if (rect.right - e.clientX >= RESTORE_X_PX) {
            if (autoFullWidth) manualShowGame = true;
            layout.colCollapsed = "none";
            startedColState = "none";
            var openL2 = Math.max(MIN_EDITOR_PX, Math.min(usableW - MIN_VIEWPORT_PX, rawLeft));
            layout.editorPct = (openL2 / usableW) * 100;
            applyLayout({ leftPx: openL2 });
          }
          return;
        }

        if (rawLeft < COLLAPSE_EDITOR_PX) {
          layout.colCollapsed = "editor";
          applyLayout();
        } else if (rawRight < COLLAPSE_VIEWPORT_PX) {
          if (autoFullWidth) manualShowGame = false;
          else layout.colCollapsed = "viewport";
          applyLayout();
        } else {
          if (autoFullWidth) manualShowGame = true;
          layout.colCollapsed = "none";
          var dim = "";
          var clampedL = rawLeft;
          if (rawLeft < MIN_EDITOR_PX) {
            dim = "editor";
          } else if (rawRight < MIN_VIEWPORT_PX) {
            dim = "viewport";
          } else {
            layout.editorPct = (clampedL / usableW) * 100;
          }
          applyLayout({ leftPx: clampedL, dim: dim });
        }
      });
      function stopDragV() {
        if (!dragV) return;
        dragV = false;
        handleV.classList.remove("dragging");
        document.body.classList.remove("pg-resizing-v");
        saveLayout();
        applyLayout();
      }
      handleV.addEventListener("pointerup", stopDragV);
      handleV.addEventListener("pointercancel", stopDragV);
      handleV.addEventListener("dblclick", function () {
        if (window.innerWidth <= 1120) return;
        if (autoFullWidth) {
          manualShowGame = !manualShowGame;
          if (manualShowGame && layout.colCollapsed === "viewport") layout.colCollapsed = "none";
          applyLayout();
          return;
        }
        if (layout.colCollapsed !== "none") {
          layout.colCollapsed = "none";
        } else {
          layout.editorPct = DEFAULT_EDITOR_PCT;
        }
        saveLayout();
        applyLayout();
      });
    }

    // Horizontal splitter drag (Top row <-> Console)
    if (handleH) {
      var dragH = false;
      var startedRowState = "none";
      handleH.addEventListener("pointerdown", function (e) {
        if (window.innerWidth <= 1120 || e.button !== 0) return;
        dragH = true;
        startedRowState = layout.rowCollapsed;
        handleH.setPointerCapture(e.pointerId);
        handleH.classList.add("dragging");
        document.body.classList.add("pg-resizing-h");
        e.preventDefault();
      });
      handleH.addEventListener("pointermove", function (e) {
        if (!dragH) return;
        var rect = grid.getBoundingClientRect();
        var usableH = Math.max(1, rect.height - HANDLE_PX);
        var rawTop = e.clientY - rect.top - HANDLE_PX * 0.5;
        var rawCon = usableH - rawTop;

        if (startedRowState === "console" && layout.rowCollapsed === "console") {
          if (rect.bottom - e.clientY >= RESTORE_Y_PX) {
            layout.rowCollapsed = "none";
            startedRowState = "none";
            var openC = Math.max(MIN_CONSOLE_PX, Math.min(usableH - MIN_TOP_PX, rawCon));
            layout.consoleH = openC;
            applyLayout({ consolePx: openC });
          }
          return;
        }
        if (startedRowState === "top" && layout.rowCollapsed === "top") {
          if (e.clientY - rect.top >= RESTORE_Y_PX) {
            layout.rowCollapsed = "none";
            startedRowState = "none";
            var openC2 = Math.max(MIN_CONSOLE_PX, Math.min(usableH - MIN_TOP_PX, rawCon));
            layout.consoleH = openC2;
            applyLayout({ consolePx: openC2 });
          }
          return;
        }

        if (rawCon < COLLAPSE_CONSOLE_PX) {
          layout.rowCollapsed = "console";
          applyLayout();
        } else if (rawTop < COLLAPSE_TOP_PX) {
          layout.rowCollapsed = "top";
          applyLayout();
        } else {
          layout.rowCollapsed = "none";
          var dimH = "";
          if (rawCon < MIN_CONSOLE_PX) {
            dimH = "console";
          } else if (rawTop < MIN_TOP_PX) {
            dimH = "top";
          } else {
            layout.consoleH = rawCon;
          }
          applyLayout({ consolePx: rawCon, dim: dimH });
        }
      });
      function stopDragH() {
        if (!dragH) return;
        dragH = false;
        handleH.classList.remove("dragging");
        document.body.classList.remove("pg-resizing-h");
        saveLayout();
        applyLayout();
      }
      handleH.addEventListener("pointerup", stopDragH);
      handleH.addEventListener("pointercancel", stopDragH);
      handleH.addEventListener("dblclick", function () {
        if (window.innerWidth <= 1120) return;
        if (layout.rowCollapsed !== "none") {
          layout.rowCollapsed = "none";
        } else {
          layout.consoleH = DEFAULT_CONSOLE_H;
        }
        saveLayout();
        applyLayout();
      });
    }
  }

  /* ---------- Localization ---------- */
  function applyI18n() {
    var pairs = [
      ["#welcomeTitle", "AzForge Studio", "AzForge Studio"],
      ["#welcomeSub", "Выбери режим разработки мода для Azangara", "Choose how you want to build your Azangara mod"],
      ["#welcomeCppDesc", "Редактор Monaco с автодополнением API, мультифайловыми проектами, resmod/ и Clang → WASM.", "Monaco Editor with API IntelliSense, multi-file projects, resmod/, and Clang → WASM."],
      ["#welcomeCtorBtnLabel", "Конструктор", "Constructor"],
      ["#welcomeCtorDesc", "Визуальное создание модов без ручного кода (веб-версия AFModConstructor).", "Visual mod building without boilerplate code (web edition of AFModConstructor)."],
      ["#welcomeTemplatesLbl", "Шаблоны:", "Templates:"],
      ["#btnTplShowcase", "Showcase-мод", "Showcase mod"],
      ["#btnTplMinimal", "Пустой мод", "Minimal mod"],
      ["#btnTplMenu", "Меню + resmod/", "Menu + resmod/"],
      ["#welcomeOpenLbl", "Открыть:", "Open:"],
      ["#btnWelcomeImportZip", "Импорт .zip", "Import .zip"],
      ["#btnWelcomeImportAzlink", ".azlink", ".azlink"],
      ["#btnWelcomeOpenFolder", "Папка с ПК", "Local folder"],
      ["#lblImportMenu", "Импорт", "Import"],
      ["#lblExportOptVsZip", "С Visual Studio (.slnx)", "With VS (.slnx)"],
      ["#lblExportOptRawZip", "Только файлы", "Source only"],
      ["#lblExportOptAddSlnx", "Создать в проекте", "Add to project"],
      ["#lblImportOptZip", "Архив проекта", "Project archive"],
      ["#lblImportOptAzlink", "Файл-ссылка", "Share link file"],
      ["#lblExplorerHead", "ПРОВОДНИК", "EXPLORER"],
      ["#lblLogProblems", "Проблемы", "Problems"],
      ["#btnCreateProjOk", "Создать", "Create"],
      ["#btnCreateProjCancel", "Отмена", "Cancel"]
    ];
    pairs.forEach(function (p) {
      var el = $(p[0]);
      if (el) el.textContent = T(p[1], p[2]);
    });
    var tipPairs = [
      ["#actWelcome", "Выбор режима (Welcome)", "Welcome / Mode"],
      ["#actExplorer", "Проводник файлов", "File Explorer"],
      ["#actConstructor", "Конструктор (Coming soon)", "Constructor (Coming soon)"],
      ["#actDocs", "Документация API", "API Documentation"],
      ["#btnRunMod", "Собрать и запустить (Ctrl+Enter)", "Build & Run Mod (Ctrl+Enter)"],
      ["#btnResetMod", "Сбросить мод и resmod/", "Reset Mod & resmod/"],
      ["#btnNewFile", "Новый файл", "New File"],
      ["#btnNewFolder", "Новая папка", "New Folder"],
      ["#btnUploadFiles", "Загрузить файлы (в resmod/ или папку)", "Upload files (to resmod/ or folder)"],
      ["#btnNewProject", "Новый проект", "New Project"],
      ["#btnRenameProject", "Переименовать проект", "Rename Project"],
      ["#btnDeleteProject", "Удалить проект", "Delete Project"],
      ["#btnExportZip", "Экспорт проекта в .zip", "Export project as .zip"],
      ["#btnImportMenu", "Импорт проекта (.zip или .azlink)", "Import project (.zip or .azlink)"],
      ["#btnShareUrl", "Поделиться — скачать .azlink (без лимита размера)", "Share — download .azlink file (unlimited size)"],
      ["#btnOpenFolder", "Открыть папку с ПК", "Open local folder"]
    ];
    tipPairs.forEach(function (tp) {
      var el = $(tp[0]);
      if (!el) return;
      var txt = T(tp[1], tp[2]);
      el.title = txt;
      el.setAttribute("aria-label", txt);
    });
    var optShow = $('#ideNewProjTpl option[value="showcase"]');
    var optMin = $('#ideNewProjTpl option[value="minimal"]');
    var optMenu = $('#ideNewProjTpl option[value="menu_override"]');
    if (optShow) optShow.textContent = T("Showcase-мод", "Showcase mod");
    if (optMin) optMin.textContent = T("Пустой мод", "Minimal mod");
    if (optMenu) optMenu.textContent = T("Меню + resmod/", "Menu + resmod/");

    updateFolderSyncUi();
    renderProjectSelect();
    updateWelcomeInfo();
    renderTabs();
    renderExplorer();
    renderProblemsPanel();
    updateStatusBar();
    if (refreshSplitterTitlesFn) refreshSplitterTitlesFn();
    if (GFS()) GFS().applyI18n();
    if (window.AzCustomEditors && typeof window.AzCustomEditors.applyI18nAll === "function") {
      window.AzCustomEditors.applyI18nAll();
    }
    updateGameFsBar();
    if (state.activeTab && state.activeTab !== "welcome") {
      var ltI18n = getLiveTextForTab(state.activeTab);
      if (ltI18n !== null) {
        var mI18n = findTextCustomEditor(state.activeTab, ltI18n);
        updateTextCustomBar(mI18n, !!(mI18n && (state.textViewModes[state.activeTab] || "custom") === "custom"));
      }
    }
    if (window.AzRefreshStatusI18n) window.AzRefreshStatusI18n();
  }

  /* ---------- Init ---------- */
  function init(opts) {
    opts = opts || {};
    state.defaultSource = opts.defaultSource || "";
    state.onBuild = opts.onBuild || null;
    state.onProjectSwitch = opts.onProjectSwitch || null;

    try { state.sidebarOpen = localStorage.getItem(SIDEBAR_KEY) === "1"; } catch (e) {}

    // Welcome buttons
    var btnCpp = $("#btnModeCpp");
    if (btnCpp) btnCpp.addEventListener("click", function () { openCppMode(); });
    var btnCtor = $("#btnModeConstructor");
    if (btnCtor) btnCtor.addEventListener("click", notifyConstructorSoon);
    var tplShow = $("#btnTplShowcase");
    if (tplShow) tplShow.addEventListener("click", function () { openCppMode("showcase"); });
    var tplMin = $("#btnTplMinimal");
    if (tplMin) tplMin.addEventListener("click", function () { openCppMode("minimal"); });
    var tplMenu = $("#btnTplMenu");
    if (tplMenu) tplMenu.addEventListener("click", function () { openCppMode("menu_override"); });
    var zipInp = $("#ideZipUpload");
    var azlinkInp = $("#ideAzlinkUpload");
    function triggerZipPick() {
      toggleImportMenu(false);
      if (!zipInp) return;
      zipInp.value = "";
      zipInp.click();
    }
    function triggerAzlinkPick() {
      toggleImportMenu(false);
      if (!azlinkInp) return;
      azlinkInp.value = "";
      azlinkInp.click();
    }
    if (zipInp) {
      zipInp.addEventListener("change", function () {
        if (zipInp.files && zipInp.files[0]) importZipArchive(zipInp.files[0]);
      });
    }
    if (azlinkInp) {
      azlinkInp.addEventListener("change", function () {
        if (azlinkInp.files && azlinkInp.files[0]) importAzlinkArchive(azlinkInp.files[0]);
      });
    }
    var btnWelZip = $("#btnWelcomeImportZip");
    if (btnWelZip) btnWelZip.addEventListener("click", triggerZipPick);
    var btnWelLink = $("#btnWelcomeImportAzlink");
    if (btnWelLink) btnWelLink.addEventListener("click", triggerAzlinkPick);
    var btnWelDir = $("#btnWelcomeOpenFolder");
    if (btnWelDir) btnWelDir.addEventListener("click", openLocalFolderProject);
    var btnExpZip = $("#btnExportZip");
    if (btnExpZip) {
      btnExpZip.addEventListener("click", function (e) {
        e.stopPropagation();
        if (btnExpZip.disabled) return;
        toggleExportMenu();
      });
    }
    var btnExpVs = $("#btnExportOptVsZip");
    if (btnExpVs) btnExpVs.addEventListener("click", function () { exportProjectZip(true); });
    var btnExpRaw = $("#btnExportOptRawZip");
    if (btnExpRaw) btnExpRaw.addEventListener("click", function () { exportProjectZip(false); });
    var btnExpAdd = $("#btnExportOptAddSlnx");
    if (btnExpAdd) btnExpAdd.addEventListener("click", addVsSolutionFiles);
    var btnImpMenu = $("#btnImportMenu");
    if (btnImpMenu) {
      btnImpMenu.addEventListener("click", function (e) {
        e.stopPropagation();
        toggleImportMenu();
      });
    }
    var btnOptZip = $("#btnImportOptZip");
    if (btnOptZip) btnOptZip.addEventListener("click", triggerZipPick);
    var btnOptLink = $("#btnImportOptAzlink");
    if (btnOptLink) btnOptLink.addEventListener("click", triggerAzlinkPick);
    document.addEventListener("click", function (e) {
      var wrap = $("#ideImportWrap");
      if (wrap && !wrap.contains(e.target)) toggleImportMenu(false);
      var ewrap = $("#ideExportWrap");
      if (ewrap && !ewrap.contains(e.target)) toggleExportMenu(false);
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { toggleImportMenu(false); toggleExportMenu(false); }
    });
    var btnShare = $("#btnShareUrl");
    if (btnShare) btnShare.addEventListener("click", shareProjectUrl);
    var btnOpenDir = $("#btnOpenFolder");
    if (btnOpenDir) btnOpenDir.addEventListener("click", openLocalFolderProject);
    var btnSaveDir = $("#btnSaveFolder");
    if (btnSaveDir) btnSaveDir.addEventListener("click", saveToLinkedFolder);

    // Smooth wheel-to-horizontal scrolling on tab bar
    var tabBar = $("#ideTabs");
    if (tabBar) {
      tabBar.addEventListener("wheel", function (e) {
        if (tabBar.scrollWidth > tabBar.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          e.preventDefault();
          tabBar.scrollLeft += e.deltaY;
        }
      }, { passive: false });
    }
    window.addEventListener("hashchange", function () {
      if (state.ready) tryImportSharedHash(true);
    });

    // Activity Bar
    var actWel = $("#actWelcome");
    if (actWel) actWel.addEventListener("click", function () { activateTab("welcome"); });
    var actExp = $("#actExplorer");
    if (actExp) actExp.addEventListener("click", function () { setSidebarMode("explorer"); });
    var actGfs = $("#actGameFs");
    if (actGfs) actGfs.addEventListener("click", function () { setSidebarMode("gamefs"); });
    var actCtor = $("#actConstructor");
    if (actCtor) actCtor.addEventListener("click", notifyConstructorSoon);

    // Explorer toolbar actions
    var btnNF = $("#btnNewFile");
    if (btnNF) btnNF.addEventListener("click", function () { openInlineForm("new-file", state.selectedDir, "", ""); });
    var btnND = $("#btnNewFolder");
    if (btnND) btnND.addEventListener("click", function () { openInlineForm("new-folder", state.selectedDir, "", ""); });
    var uploadInp = $("#ideFileUpload");
    var btnUp = $("#btnUploadFiles");
    if (btnUp && uploadInp) {
      btnUp.addEventListener("click", function () { uploadInp.value = ""; uploadInp.click(); });
      uploadInp.addEventListener("change", function () {
        handleUploadedFiles(uploadInp.files, false);
      });
    }

    // Drag-and-drop onto Explorer sidebar
    var sb = $("#ideSidebar");
    if (sb) {
      sb.addEventListener("dragover", function (e) {
        e.preventDefault();
        sb.classList.add("drag-over");
      });
      sb.addEventListener("dragleave", function (e) {
        if (!sb.contains(e.relatedTarget)) sb.classList.remove("drag-over");
      });
      sb.addEventListener("drop", function (e) {
        e.preventDefault();
        sb.classList.remove("drag-over");
        var dt = e.dataTransfer;
        if (!dt) return;
        var items = dt.items;
        if (items && items.length && typeof items[0].webkitGetAsEntry === "function") {
          var entries = [];
          var hasDir = false;
          for (var i = 0; i < items.length; i++) {
            var ent = items[i].webkitGetAsEntry();
            if (ent) {
              entries.push(ent);
              if (ent.isDirectory) hasDir = true;
            }
          }
          if (hasDir) {
            var collected = [];
            function walkEntry(entry, prefix) {
              return new Promise(function (resolve) {
                if (entry.isFile) {
                  entry.file(function (f) {
                    collected.push({ _file: f, _rel: prefix ? (prefix + "/" + f.name) : f.name });
                    resolve();
                  }, function () { resolve(); });
                } else if (entry.isDirectory) {
                  var reader = entry.createReader();
                  var nextPref = prefix ? (prefix + "/" + entry.name) : entry.name;
                  function readBatch() {
                    reader.readEntries(function (batch) {
                      if (!batch || !batch.length) { resolve(); return; }
                      Promise.all(batch.map(function (ch) { return walkEntry(ch, nextPref); })).then(readBatch);
                    }, function () { resolve(); });
                  }
                  readBatch();
                } else {
                  resolve();
                }
              });
            }
            Promise.all(entries.map(function (en) { return walkEntry(en, ""); })).then(function () {
              if (collected.length) handleUploadedFiles(collected, false);
            });
            return;
          }
        }
        if (dt.files && dt.files.length) {
          handleUploadedFiles(dt.files, false);
        }
      });
    }

    // Project switcher controls (serialized via state.switchChain so builds never race switches)
    var projSel = $("#ideProjectSelect");
    if (projSel) {
      projSel.addEventListener("change", function () {
        var id = projSel.value;
        state.switchChain = state.switchChain.then(function () {
          return flushAllPendingSaves(false);
        }).then(function () {
          return FS().selectProject(id);
        }).then(function () {
          var ap = FS().getActiveProject();
          if (ap && ap.id === id) {
            loadProjectIntoUi(state.activeTab !== "welcome");
          }
        }).catch(function () {});
      });
    }
    var btnNewP = $("#btnNewProject");
    if (btnNewP) btnNewP.addEventListener("click", function () { toggleNewProjectForm(!state.newProjOpen); });
    var btnRenP = $("#btnRenameProject");
    if (btnRenP) btnRenP.addEventListener("click", function () {
      var ap = FS().getActiveProject();
      if (ap) openInlineForm("rename-project", "", "", ap.name);
    });
    var btnDelP = $("#btnDeleteProject");
    if (btnDelP) btnDelP.addEventListener("click", function () {
      var ap = FS().getActiveProject();
      if (!ap) return;
      if (!state.deleteProjArmed) {
        state.deleteProjArmed = true;
        btnDelP.classList.add("armed");
        notify(
          T("Нажми ещё раз для удаления", "Click delete again to confirm"),
          ap.name,
          "info"
        );
        setTimeout(function () {
          state.deleteProjArmed = false;
          btnDelP.classList.remove("armed");
        }, 3500);
        return;
      }
      state.deleteProjArmed = false;
      btnDelP.classList.remove("armed");
      if (window.AzIdeShare) window.AzIdeShare.unlinkFolder(ap.id);
      FS().deleteProject(ap.id).then(function () {
        loadProjectIntoUi(state.activeTab !== "welcome");
        notify(T("Проект удалён", "Project deleted"), ap.name, "info");
      });
    });

    var newProjForm = $("#ideNewProjForm");
    if (newProjForm) {
      newProjForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var nm = ($("#ideNewProjName").value || "").trim();
        var tpl = $("#ideNewProjTpl").value || "minimal";
        var fallback = tpl === "showcase" ? "Showcase Mod" : (tpl === "menu_override" ? "Menu Override" : "My Mod");
        flushAllPendingSaves(false).then(function () {
          return FS().createProject(nm || fallback, tpl);
        }).then(function (proj) {
          toggleNewProjectForm(false);
          loadProjectIntoUi(true);
          notify(T("Проект создан", "Project created"), proj.name, "ok");
        });
      });
      var btnCan = $("#btnCreateProjCancel");
      if (btnCan) btnCan.addEventListener("click", function () { toggleNewProjectForm(false); });
    }

    // Bottom Console / Problems / I/O tabs & Status Bar jump
    var btnCon = $("#tabLogConsole");
    if (btnCon) btnCon.addEventListener("click", function () { setBottomTab("console"); });
    var btnProb = $("#tabLogProblems");
    if (btnProb) btnProb.addEventListener("click", function () { setBottomTab("problems"); });
    var btnIo = $("#tabLogIo");
    if (btnIo) btnIo.addEventListener("click", function () { setBottomTab("io"); });
    var sbProb = $("#sbProblems");
    if (sbProb) sbProb.addEventListener("click", function () {
      if (ensureConsoleVisibleFn) ensureConsoleVisibleFn();
      setBottomTab("problems");
    });

    // Game Resources (MEMFS) editor toolbar & inspector init
    var bGfsRel = $("#btnGfsBarReload");
    if (bGfsRel) bGfsRel.addEventListener("click", function () {
      if (isGameTab(state.activeTab)) {
        reloadGameTab(gameRelOf(state.activeTab));
        notify(T("Перечитано из MEMFS", "Reloaded from MEMFS"), "/" + gameRelOf(state.activeTab), "info");
      }
    });
    var bGfsSave = $("#btnGfsBarSave");
    if (bGfsSave) bGfsSave.addEventListener("click", function () {
      if (isGameTab(state.activeTab)) saveTextTab(state.activeTab, true);
    });
    var bGfsRes = $("#btnGfsBarResmod");
    if (bGfsRes) bGfsRes.addEventListener("click", function () {
      if (isGameTab(state.activeTab)) copyGameFileToResmod(gameRelOf(state.activeTab));
    });
    var bGfsRev = $("#btnGfsBarRevert");
    if (bGfsRev) bGfsRev.addEventListener("click", function () {
      if (!isGameTab(state.activeTab) || !GFS()) return;
      var gr = gameRelOf(state.activeTab);
      var res = GFS().revertFile(gr);
      if (res.ok) {
        notify(T("Файл откачен", "File reverted"), "/" + gr, "info");
      }
    });
    var bGfsDl = $("#btnGfsBarDownload");
    if (bGfsDl) bGfsDl.addEventListener("click", function () {
      if (isGameTab(state.activeTab) && GFS()) GFS().downloadFile(gameRelOf(state.activeTab));
    });
    var bTceVis = $("#btnTceBarVisual");
    if (bTceVis) bTceVis.addEventListener("click", function () {
      if (state.activeTab && state.activeTab !== "welcome") {
        switchTextTabViewMode(state.activeTab, "custom");
      }
    });
    if (GFS()) {
      GFS().initUi({
        onOpenFile: openGameFile,
        onCopyToResmod: copyGameFileToResmod,
        onNotify: notify,
        onFileChanged: function (rel, reason) {
          var id = gameTabId(rel);
          if (state.openTabs.indexOf(id) === -1) return;
          if (reason === "deleted") {
            disposeModel(id);
            closeTab(id);
          } else {
            reloadGameTab(rel);
          }
        },
        isTreeVisible: function () { return !!(state.sidebarOpen && state.sidebarMode === "gamefs"); },
        isIoVisible: function () { return state.bottomTab === "io"; }
      });
    }

    // Offline fallback textarea
    var ta = $("#codeEditor");
    if (ta) {
      ta.addEventListener("input", function () {
        if (state.activeTab === "welcome" || !FS()) return;
        var p = state.activeTab;
        if (state.models[p] && state.models[p].getValue() !== ta.value) {
          state.models[p].setValue(ta.value);
        } else {
          markTextDirty(p, ta.value);
        }
      });
      ta.addEventListener("keydown", function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          flushAllPendingSaves(false).then(function () {
            if (typeof state.onBuild === "function") state.onBuild();
          });
        } else if ((e.ctrlKey || e.metaKey) && (e.code === "KeyS" || e.key === "s" || e.key === "S")) {
          e.preventDefault();
          if (e.shiftKey) flushAllPendingSaves(true);
          else saveTextTab(state.activeTab, true);
        } else if (e.key === "Tab") {
          e.preventDefault();
          var s = ta.selectionStart, end = ta.selectionEnd;
          ta.value = ta.value.substring(0, s) + "    " + ta.value.substring(end);
          ta.selectionStart = ta.selectionEnd = s + 4;
          if (state.activeTab !== "welcome") markTextDirty(state.activeTab, ta.value);
        }
      });
    }

    // Global Ctrl+S / Ctrl+Shift+S for active text tabs (also works on RU keyboard layout)
    window.addEventListener("keydown", function (ev) {
      if (ev.defaultPrevented) return;
      if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
      if (ev.code !== "KeyS") return;
      if (window._azGameHasFocus) return;
      var codeStage = $("#ideCodeStage");
      if (!codeStage || codeStage.classList.contains("hidden")) return;
      if (!state.activeTab || state.activeTab === "welcome") return;
      ev.preventDefault();
      if (ev.shiftKey) flushAllPendingSaves(true);
      else saveTextTab(state.activeTab, true);
    });

    initResizer();
    if (window.AzCustomEditors && typeof window.AzCustomEditors.setHostControls === "function") {
      window.AzCustomEditors.setHostControls({
        canToggleGame: function () { return window.innerWidth > 1120; },
        isGameVisible: function () { return isGameVisibleFn ? isGameVisibleFn() : true; },
        toggleGame: function () { if (toggleGameSplitFn) toggleGameSplitFn(); }
      });
    }
    setBottomTab("console");
    applyI18n();

    // Open IndexedDB project store
    var readyPromise = FS().init(state.defaultSource).then(function () {
      state.ready = true;
      updateFolderSyncUi();
      return tryImportSharedHash(false).then(function (openedShare) {
        if (openedShare) return;
        if (opts.autoOpenCpp) {
          return openCppMode("__autorun_showcase");
        }
        loadProjectIntoUi(false);
        var preload = function () {
          ensureMonaco();
          if (window.AzIdeIntelliSense) window.AzIdeIntelliSense.ensureLoaded();
        };
        if (typeof window.requestIdleCallback === "function") {
          window.requestIdleCallback(preload, { timeout: 1500 });
        } else {
          setTimeout(preload, 600);
        }
      });
    });
    return readyPromise;
  }

  window.AzIde = {
    init: init,
    showWelcome: function () { activateTab("welcome"); },
    openCppMode: openCppMode,
    openFile: activateTab,
    notify: notify,
    notifyConstructorSoon: notifyConstructorSoon,
    flushSaves: function () {
      return state.switchChain.then(function () {
        return flushAllPendingSaves(false);
      });
    },
    getCompileScope: function () {
      if (!FS() || !state.ready) {
        return { projectId: "", subRoot: "", prefix: "", files: [{ path: "Mod.cpp", fullPath: "Mod.cpp", content: state.defaultSource }] };
      }
      if (!FS().getActiveProject()) {
        return { projectId: "", subRoot: "", prefix: "", noProject: true, files: [] };
      }
      return FS().getCompileScope(state.activeTab, function (fullPath, fallback) {
        var m = state.models[fullPath];
        return m ? m.getValue() : fallback;
      });
    },
    getCompileFiles: function () {
      return window.AzIde.getCompileScope().files.map(function (f) {
        return { path: f.path, content: f.content };
      });
    },
    getSource: function (path) {
      var target = path || "Mod.cpp";
      if (state.models[target]) return state.models[target].getValue();
      var rec = FS() ? FS().getFile(target) : null;
      return (rec && rec.kind === "text") ? String(rec.content || "") : state.defaultSource;
    },
    setSource: function (text, path) {
      var target = path || "Mod.cpp";
      var val = String(text == null ? "" : text);
      if (state.models[target]) {
        state.suppressModelSave = true;
        try { state.models[target].setValue(val); } finally { state.suppressModelSave = false; }
      }
      if (FS() && state.ready) {
        return FS().writeFile(target, val, "text").then(function () {
          delete state.dirtyFiles[target];
          if (target === "mod.json") revalidateManifest(val);
          renderTabs();
          renderExplorer();
          updateWelcomeInfo();
        });
      }
      return Promise.resolve();
    },
    setDiagnostics: setDiagnostics,
    revealLocation: revealLocation,
    setTheme: function () {
      if (state.monaco) state.monaco.editor.setTheme(currentThemeName());
    },
    applyI18n: applyI18n,
    hasFocus: function () {
      var ae = document.activeElement;
      if (!ae) return false;
      var wb = $("#ideWorkbench");
      return !!(wb && wb.contains(ae));
    },
    layout: syncMinimapAndLayout,
    resetLayout: function () { if (resetLayoutFn) resetLayoutFn(); },
    ensureConsoleVisible: function () { if (ensureConsoleVisibleFn) ensureConsoleVisibleFn(); },
    ensureGameVisible: function () { if (ensureGameVisibleFn) ensureGameVisibleFn(); },
    isGameVisible: function () { return isGameVisibleFn ? isGameVisibleFn() : true; },
    toggleGameSplit: function () { if (toggleGameSplitFn) toggleGameSplitFn(); },
    detectTextKind: function (path, text) {
      return (window.AzCustomEditors && window.AzCustomEditors.detectTextKind)
        ? window.AzCustomEditors.detectTextKind(path, text)
        : null;
    },
    getBottomTab: function () { return state.bottomTab; },
    setBottomTab: setBottomTab,
    openGameFile: openGameFile,
    reloadGameTab: reloadGameTab,
    openRelativeAsset: openRelativeAsset,
    setSidebarMode: setSidebarMode,
    getMonaco: function () { return state.monaco; },
    getEditor: function () { return state.editor; }
  };
})();
