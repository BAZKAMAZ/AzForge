/* AzForge Playground — Authentic Recompiled game.exe WebAssembly/WebGL2 Host & Live C++ ForgeApi Runner */
(function () {
  "use strict";
  var $ = function (s, c) { return (c || document).querySelector(s); };
  var $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };
  var T = function (ru, en) { return (window.AF && window.AF.t) ? window.AF.t(ru, en) : en; };

  /* Dialog commands are consumed by the suspended Win32 launcher */
  window._azDlgCmdQueue = [];
  window._azLastDlgExtra = 0;

  /* ---------- 1. Aurora Glass Theme, Spotlight & i18n ---------- */
  var MODULE_BASE_URL = "https://azforge-releases.gdnews2023.workers.dev/module";
  var ROUTE_SESSION = "s";
  var ROUTE_WASM = "7f3c9a12";
  var ROUTE_CORE = "4b8e2d05";
  var ROUTE_AUDIO = "c91a6f74";
  var IS_LOCALHOST = (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost");
  var USE_LOCAL_ASSETS = /[?&]local=1(?:&|$)/.test(window.location.search) ||
    (IS_LOCALHOST && !/[?&]remote=1(?:&|$)/.test(window.location.search));
  var WASM_CACHE_ABI = "dylink-v7";
  var AUTO_RUN_MOD = /[?&]autorun=1(?:&|$)/.test(window.location.search);
  var sessionPromise = null;
  var sessionData = null;
  var sessionFetchedAt = 0;

  function unlockWebAudio() {
    try {
      if (window._azResumeAudio) window._azResumeAudio();
    } catch (e) {}
  }

  /* ---------- 1b. IndexedDB Versioned Cache + Seedless XOR Unmask + Gzip ---------- */
  var cacheDbPromise = null;
  function openCacheDb() {
    if (cacheDbPromise) return cacheDbPromise;
    cacheDbPromise = new Promise(function (resolve) {
      try {
        if (!window.indexedDB) { resolve(null); return; }
        var req = window.indexedDB.open("azforge-pg-cache", 1);
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs");
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
    return cacheDbPromise;
  }

  function idbGet(key) {
    return openCacheDb().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction("blobs", "readonly");
          var req = tx.objectStore("blobs").get(key);
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror = function () { resolve(null); };
        } catch (e) { resolve(null); }
      });
    });
  }

  function idbPut(key, val) {
    return openCacheDb().then(function (db) {
      if (!db) return;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction("blobs", "readwrite");
          tx.objectStore("blobs").put(val, key);
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
        } catch (e) { resolve(); }
      });
    });
  }

  function idbDelete(key) {
    return openCacheDb().then(function (db) {
      if (!db) return;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction("blobs", "readwrite");
          tx.objectStore("blobs").delete(key);
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
        } catch (e) { resolve(); }
      });
    });
  }

  function fromBase64Url(str) {
    var b64 = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function deriveMaskWordsFromToken(token) {
    var dot = String(token || "").indexOf(".");
    var sigB64 = dot >= 0 ? token.slice(dot + 1) : "";
    var sig = fromBase64Url(sigB64);
    var w = new Uint32Array(4);
    var dv = new DataView(sig.buffer, sig.byteOffset, sig.byteLength);
    for (var i = 0; i < 4; i++) {
      var a = dv.getUint32(i * 4, true);
      var b = dv.getUint32(16 + i * 4, true);
      w[i] = ((a ^ ((b << 13) | (b >>> 19))) >>> 0) || (0x9E3779B9 ^ (i * 0x85EBCA6B));
    }
    return w;
  }

  function unmaskBufferInPlace(buf, token) {
    var keys = deriveMaskWordsFromToken(token);
    var u8 = new Uint8Array(buf);
    var len4 = u8.length & ~3;
    var dv = new DataView(buf);
    for (var off = 0, idx = 0; off < len4; off += 4, idx++) {
      var k = keys[idx & 3];
      dv.setUint32(off, (dv.getUint32(off, true) ^ k) >>> 0, true);
    }
    for (var i = len4; i < u8.length; i++) {
      var kByte = (keys[(i >>> 2) & 3] >>> ((i & 3) * 8)) & 0xFF;
      u8[i] ^= kByte;
    }
    return buf;
  }

  function gunzipBuffer(buf) {
    var ds = new DecompressionStream("gzip");
    return new Response(new Blob([buf]).stream().pipeThrough(ds)).arrayBuffer();
  }

  async function readResponseWithProgress(resp, onProgress) {
    var total = parseInt(resp.headers.get("Content-Length") || "0", 10) || 0;
    if (!resp.body || !resp.body.getReader) {
      var direct = await resp.arrayBuffer();
      if (onProgress) onProgress(direct.byteLength, direct.byteLength);
      return direct;
    }
    var reader = resp.body.getReader();
    var chunks = [];
    var loaded = 0;
    while (true) {
      var step = await reader.read();
      if (step.done) break;
      chunks.push(step.value);
      loaded += step.value.byteLength;
      if (onProgress) onProgress(loaded, total || loaded);
    }
    var out = new Uint8Array(loaded);
    var pos = 0;
    for (var i = 0; i < chunks.length; i++) {
      out.set(chunks[i], pos);
      pos += chunks[i].byteLength;
    }
    return out.buffer;
  }

  async function getModuleSession(forceRefresh) {
    var now = Date.now();
    if (!forceRefresh && sessionData && (now - sessionFetchedAt) < 150000) {
      return sessionData;
    }
    if (!forceRefresh && sessionPromise) return sessionPromise;
    sessionPromise = fetch(MODULE_BASE_URL + "/" + ROUTE_SESSION, {
      method: "POST",
      mode: "cors",
      credentials: "omit",
      headers: { "X-AzForge-Client": "playground" }
    }).then(function (resp) {
      if (!resp.ok) throw new Error("Session HTTP " + resp.status);
      return resp.json();
    }).then(function (data) {
      if (!data || !data.t) throw new Error("Invalid session response");
      sessionData = data;
      sessionFetchedAt = Date.now();
      sessionPromise = null;
      return data;
    }).catch(function (err) {
      sessionPromise = null;
      throw err;
    });
    return sessionPromise;
  }

  async function fetchOpaqueBlob(routeId, onProgress) {
    var sess = await getModuleSession(false);
    var resp = await fetch(MODULE_BASE_URL + "/" + routeId, {
      method: "GET",
      mode: "cors",
      credentials: "omit",
      headers: {
        "X-AzForge-Client": "playground",
        "X-AzForge-Token": sess.t
      }
    });
    if (resp.status === 401 || resp.status === 403 || resp.status === 404) {
      sess = await getModuleSession(true);
      resp = await fetch(MODULE_BASE_URL + "/" + routeId, {
        method: "GET",
        mode: "cors",
        credentials: "omit",
        headers: {
          "X-AzForge-Client": "playground",
          "X-AzForge-Token": sess.t
        }
      });
    }
    if (!resp.ok) throw new Error("Resource HTTP " + resp.status);
    var buf = await readResponseWithProgress(resp, onProgress);
    return { buf: buf, token: sess.t, ver: (sess.v && sess.v[routeId]) || "" };
  }

  /* Parallel prefetch state: WASM + Core + Audio start downloading together immediately */
  var dlProgress = { wCur: 0, wTot: 1920000, cCur: 0, cTot: 23700000 };
  var bootFailed = false;
  function showBootError(msg) {
    bootFailed = true;
    var sub = $("#bootSub");
    var title = $("#bootOverlay .boot-title, #bootTitle");
    if (title) title.textContent = T("Ошибка загрузки", "Load error");
    if (sub) sub.textContent = msg;
  }
  function updateBootProgressUi(label) {
    if (bootFailed) return;
    var bar = $("#bootBarFill"), sub = $("#bootSub");
    var tot = Math.max(1, dlProgress.wTot + dlProgress.cTot);
    var cur = Math.min(tot, dlProgress.wCur + dlProgress.cCur);
    var pct = Math.max(6, Math.min(96, Math.round((cur / tot) * 90) + 6));
    if (bar) bar.style.width = pct + "%";
    if (sub) {
      if (label) {
        sub.textContent = label;
      } else {
        var curMb = (cur / 1048576).toFixed(1);
        var totMb = (tot / 1048576).toFixed(1);
        sub.textContent = pct + "% (" + curMb + " / " + totMb + " MB)";
      }
    }
  }

  async function loadCachedOrFetchWasm() {
    if (USE_LOCAL_ASSETS) {
      var lresp = await fetch("azangara.wasm", { cache: "no-cache" });
      if (!lresp.ok) throw new Error("azangara.wasm HTTP " + lresp.status);
      var lbuf = await readResponseWithProgress(lresp, function (c, t) {
        dlProgress.wCur = c; dlProgress.wTot = t; updateBootProgressUi();
      });
      return { buf: lbuf, cached: false };
    }

    var sess = null;
    try { sess = await getModuleSession(false); } catch (e) {}
    var expectedVer = (sess && sess.v && sess.v[ROUTE_WASM]) || "";
    var cached = await idbGet(ROUTE_WASM);
    if (cached && cached.abi !== WASM_CACHE_ABI) {
      idbDelete(ROUTE_WASM);
      cached = null;
    }
    if (cached && cached.buf instanceof ArrayBuffer && cached.buf.byteLength > 1024 &&
        (!expectedVer || cached.ver === expectedVer)) {
      dlProgress.wCur = dlProgress.wTot;
      updateBootProgressUi();
      return { buf: cached.buf, cached: true };
    }

    var fetched;
    try {
      fetched = await fetchOpaqueBlob(ROUTE_WASM, function (c, t) {
        dlProgress.wCur = c; dlProgress.wTot = t; updateBootProgressUi();
      });
    } catch (netErr) {
      throw new Error(T(
        "Нет соединения с сервером ресурсов (workers.dev). Проверь VPN/сеть и обнови страницу.",
        "Cannot reach asset server (workers.dev). Check your network/VPN and reload."
      ));
    }
    unmaskBufferInPlace(fetched.buf, fetched.token);
    var rawWasm = await gunzipBuffer(fetched.buf);
    var hdr = new Uint8Array(rawWasm, 0, 4);
    if (hdr[0] !== 0x00 || hdr[1] !== 0x61 || hdr[2] !== 0x73 || hdr[3] !== 0x6D) {
      throw new Error("Module integrity check failed");
    }
    idbPut(ROUTE_WASM, { ver: fetched.ver || expectedVer, abi: WASM_CACHE_ABI, buf: rawWasm });
    return { buf: rawWasm, cached: false };
  }

  async function loadCachedOrFetchPack(routeId, localPath, trackCoreProgress) {
    if (USE_LOCAL_ASSETS) {
      var lresp = await fetch(localPath);
      if (!lresp.ok) throw new Error(localPath + " HTTP " + lresp.status);
      var lbuf = await readResponseWithProgress(lresp, trackCoreProgress ? function (c, t) {
        dlProgress.cCur = c; dlProgress.cTot = t; updateBootProgressUi();
      } : null);
      return { gzipBuf: lbuf, cached: false };
    }

    var sess = null;
    try { sess = await getModuleSession(false); } catch (e) {}
    var expectedVer = (sess && sess.v && sess.v[routeId]) || "";
    var cached = await idbGet(routeId);
    if (cached && cached.buf instanceof ArrayBuffer && cached.buf.byteLength > 1024 &&
        (!expectedVer || cached.ver === expectedVer)) {
      if (trackCoreProgress) {
        dlProgress.cCur = dlProgress.cTot;
        updateBootProgressUi();
      }
      return { gzipBuf: cached.buf, cached: true };
    }

    var fetched = await fetchOpaqueBlob(routeId, trackCoreProgress ? function (c, t) {
      dlProgress.cCur = c; dlProgress.cTot = t; updateBootProgressUi();
    } : null);
    idbPut(routeId, { ver: fetched.ver || expectedVer, buf: fetched.buf });
    return { gzipBuf: fetched.buf, cached: false };
  }

  var prefetchWasmPromise = loadCachedOrFetchWasm();
  var prefetchCorePromise = loadCachedOrFetchPack(ROUTE_CORE, "assets/azangara_core.pack", true);
  var prefetchAudioPromise = loadCachedOrFetchPack(ROUTE_AUDIO, "assets/azangara_audio.pack", false);
  prefetchCorePromise.catch(function () {});
  prefetchAudioPromise.catch(function () {});
  var audioMountPromise = null;

  window.addEventListener("pointerdown", unlockWebAudio, { capture: true, passive: true });
  window.addEventListener("keydown", unlockWebAudio, { capture: true, passive: true });
  try {
    var savedTheme = localStorage.getItem("af-theme");
    if (savedTheme === "light" || savedTheme === "dark") document.body.setAttribute("data-theme", savedTheme);
    if (localStorage.getItem("af-spotlight") === "0") document.body.setAttribute("data-spotlight", "off");
  } catch (e) {}

  $("#themeBtn").addEventListener("click", function () {
    var next = document.body.getAttribute("data-theme") === "light" ? "dark" : "light";
    document.body.setAttribute("data-theme", next);
    try { localStorage.setItem("af-theme", next); } catch (e) {}
  });

  var spotBtn = $("#spotBtn"), bg = $(".az-bg"), cards = $$(".az-glass-card");
  spotBtn.addEventListener("click", function () {
    var next = document.body.getAttribute("data-spotlight") === "off" ? "on" : "off";
    document.body.setAttribute("data-spotlight", next);
    try { localStorage.setItem("af-spotlight", next === "on" ? "1" : "0"); } catch (e) {}
  });
  window.addEventListener("pointermove", function (e) {
    if (document.body.getAttribute("data-spotlight") === "off") return;
    if (document.body.classList.contains("in-game-viewport")) return;
    if (bg) { bg.style.setProperty("--gx", e.clientX + "px"); bg.style.setProperty("--gy", e.clientY + "px"); }
  }, { passive: true });
  cards.forEach(function (card) {
    card.addEventListener("pointermove", function (e) {
      if (document.body.getAttribute("data-spotlight") === "off") return;
      if (document.body.classList.contains("in-game-viewport") && card.classList.contains("pg-viewport-pane")) return;
      var r = card.getBoundingClientRect();
      card.style.setProperty("--mx", (e.clientX - r.left) + "px");
      card.style.setProperty("--my", (e.clientY - r.top) + "px");
    }, { passive: true });
  });

  /* Hide spotlight when pointer enters the game viewport (#viewportStage) */
  var viewportStage = $("#viewportStage");
  if (viewportStage) {
    viewportStage.addEventListener("pointerenter", function () {
      document.body.classList.add("in-game-viewport");
    });
    viewportStage.addEventListener("pointerleave", function () {
      document.body.classList.remove("in-game-viewport");
    });
  }

  var mnav = $("#mnav"), burger = $("#burger");
  if (burger && mnav) {
    burger.addEventListener("click", function () {
      var open = mnav.classList.toggle("open");
      $("svg use", burger).setAttribute("href", open ? "#i-x" : "#i-menu");
    });
  }

  /* ---------- 2. Default Mod.cpp Showcase Code ---------- */
  var DEFAULT_MOD_CPP = [
    "#include <ForgeApi.h>",
    "#include <math.h>",
    "#include <string.h>",
    "",
    "static float g_time = 0.0f;",
    "",
    "static void __cdecl OnLauncherOpen(AmodLauncherEvent, void*, void*)",
    "{",
    "    Amod::Launcher::SetCaption(\"Azangara: Mod edition\");",
    "    Amod::Launcher::SetText(AMOD_LAUNCHER_ID_PLAY, \"View changes\");",
    "}",
    "",
    "static void __cdecl OnNewGameStyle(AmodMenuItem item, float rgba[4], float scale[2], void*)",
    "{",
    "    (void)scale;",
    "    g_time += 0.025f;",
    "",
    "    rgba[0] = 0.52f + 0.48f * sinf(g_time);",
    "    rgba[1] = 0.52f + 0.48f * sinf(g_time + 2.094f);",
    "    rgba[2] = 0.52f + 0.48f * sinf(g_time + 4.188f);",
    "    rgba[3] = 1.0f;",
    "",
    "    int plank = 7 + (int)lroundf(2.0f * sinf(g_time * 0.65f));",
    "    Amod::Menu::Element(item)[\"plank_width\"].Set(plank);",
    "}",
    "",
    "static AmodBonusTakeResult __cdecl OnBonusTake(const AmodBonusTakeInfo* info, void*)",
    "{",
    "    Amod::Bonuses::AwardPointsAt(5000, info->position);",
    "",
    "    if (info && info->name && strcmp(info->name, \"knife\") == 0) {",
    "        for (int i = Amod::Monsters::Count() - 1; i >= 0; --i)",
    "            Amod::Monsters::Kill(i);",
    "    }",
    "    return AMOD_BONUS_TAKE_DEFAULT;",
    "}",
    "",
    "AMOD_EXPORT int __cdecl AmodInit(const AmodApi* api)",
    "{",
    "    if (!Amod::Attach(api)) return AMOD_ERROR_API_VERSION;",
    "",
    "    Amod::Launcher::Subscribe(AMOD_LAUNCHER_OPENED, &OnLauncherOpen);",
    "    Amod::Render::OnItemStyle(\"ID_NEW_GAME\", &OnNewGameStyle);",
    "    Amod::Bonuses::OnTake(&OnBonusTake);",
    "    return AMOD_OK;",
    "}",
    "",
    "AMOD_EXPORT void __cdecl AmodShutdown(void) { }"
  ].join("\n");

  /* ---------- 3. Console Drawer & Live C++ / Game Log Callbacks ---------- */
  var logLines = 0;
  var MAX_LOG_DOM_ROWS = 600;
  function appendLog(msg, kind) {
    var box = $("#logOutput");
    if (!box) return;
    var row = document.createElement("div");
    row.className = "pg-log-line " + (kind || "");
    var d = new Date();
    var ts = [d.getHours(), d.getMinutes(), d.getSeconds()].map(function (n) { return n < 10 ? "0" + n : "" + n; }).join(":");
    row.innerHTML = '<span class="ts">[' + ts + "]</span>" + String(msg).replace(/[<>&]/g, function (c) {
      return c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&amp;";
    });
    box.appendChild(row);
    while (box.childElementCount > MAX_LOG_DOM_ROWS) {
      box.removeChild(box.firstElementChild);
    }
    box.scrollTop = box.scrollHeight;
    logLines++;
    if ($("#logCount")) $("#logCount").textContent = String(logLines);
  }

  $("#btnClearLog").addEventListener("click", function () {
    $("#logOutput").innerHTML = "";
    logLines = 0;
    $("#logCount").textContent = "0";
  });

  window.onAzForgeLog = function (text, kind) {
    appendLog(text, kind || "mod");
  };

  /* ---------- 4. Emscripten Runtime & Asyncify-Safe Bridge ---------- */
  var runtimeState = {
    wasmReady: false,
    assetsReady: false,
    audioMounted: false,
    coreFileCount: 0,
    bootInFlight: false,
    engineInited: false,
    faulted: false,
    inLauncher: true,
    activeDialog: null,
    currentMenuId: "IDM_MAIN_MENU",
    pendingPostBootAction: null,
    autoRanOnce: false
  };

  function applyPlaygroundI18n() {
    if ($("#lblBackHome")) $("#lblBackHome").textContent = T("На главную", "Back to Home");
    if ($("#lblRunMod")) $("#lblRunMod").textContent = T("Собрать и запустить", "Build & Run Mod");
    if ($("#lblResetMod")) $("#lblResetMod").textContent = T("Сбросить мод", "Reset Mod");
    if ($("#lblToggleStats")) $("#lblToggleStats").textContent = T("Статистика", "Stats");
    if ($("#lblLogTitle")) $("#lblLogTitle").textContent = "Console";
    if ($("#btnClearLog")) $("#btnClearLog").textContent = T("Очистить", "Clear");
    if ($("#btnSendCmd")) $("#btnSendCmd").textContent = T("Ввод", "Run");
    if ($("#lblStatScene")) $("#lblStatScene").textContent = T("Сцена:", "Scene:");
  }
  applyPlaygroundI18n();

  /* Stats footer visibility toggle (off by default) */
  var toggleStatsEl = $("#toggleStats");
  var viewportFootEl = $("#viewportFoot");
  if (toggleStatsEl && viewportFootEl) {
    var showStats = false;
    try { showStats = localStorage.getItem("af-pg-stats") === "1"; } catch (e) {}
    toggleStatsEl.checked = showStats;
    viewportFootEl.hidden = !showStats;
    viewportFootEl.classList.toggle("hidden", !showStats);
    toggleStatsEl.addEventListener("change", function () {
      var on = !!toggleStatsEl.checked;
      viewportFootEl.hidden = !on;
      viewportFootEl.classList.toggle("hidden", !on);
      try { localStorage.setItem("af-pg-stats", on ? "1" : "0"); } catch (e) {}
    });
  }

  function canCallWasmSync() {
    return runtimeState.wasmReady && !runtimeState.faulted && !runtimeState.bootInFlight && !linkingMod && window.Module && window.Module.ccall;
  }

  function stopRuntime(fnName, error) {
    if (runtimeState.faulted) return;
    runtimeState.faulted = true;
    runtimeState.engineInited = false;
    var status = $("#compileStatus");
    status.classList.add("err");
    status.textContent = T("Игра остановлена. Нажми «Сбросить мод».", "Game stopped. Click Reset Mod.");
    $("#btnRunMod").disabled = true;
    $("#btnResetMod").disabled = false;
    appendLog("[WASM] " + fnName + ": " + ((error && (error.stack || error.message)) || String(error)), "err");
  }

  function ccallInt(fnName, argTypes, args) {
    if (!canCallWasmSync()) return 0;
    try {
      return window.Module.ccall(fnName, "number", argTypes || [], args || []);
    } catch (e) {
      stopRuntime(fnName, e);
      return 0;
    }
  }

  function ccallVoid(fnName, argTypes, args) {
    if (!canCallWasmSync()) return;
    try {
      window.Module.ccall(fnName, null, argTypes || [], args || []);
    } catch (e) {
      stopRuntime(fnName, e);
    }
  }

  function queueDialogCmd(ctrlId, notifyCode, extraValue) {
    window._azDlgCmdQueue.push({
      id: ctrlId | 0,
      notify: (notifyCode || 0) | 0,
      extra: (extraValue || 0) | 0
    });
  }

  /* ---------- 5. Authentic Win32 PE .rsrc Dialog Renderer (102 Launcher, 101 D3D8 Config, 104) ---------- */
  var logoUrlCache = {};
  function resolveMemfsBlobUrl(relPath) {
    if (!relPath || !window.Module || !window.Module.FS) return "";
    var key = relPath.replace(/^\/+/, "").toLowerCase();
    if (logoUrlCache[key]) return logoUrlCache[key];
    try {
      var bytes = window.Module.FS.readFile("/" + key);
      if (bytes && bytes.length) {
        var url = URL.createObjectURL(new Blob([bytes], { type: "image/bmp" }));
        logoUrlCache[key] = url;
        return url;
      }
    } catch (e) {}
    return "";
  }

  function renderWin32Dialog(st) {
    var layer = $("#launcherLayer");
    var client = $("#launcherClientArea");
    if (!st) {
      runtimeState.activeDialog = null;
      runtimeState.inLauncher = false;
      layer.classList.add("hidden");
      return;
    }

    runtimeState.activeDialog = st;
    runtimeState.inLauncher = true;
    layer.classList.remove("hidden");
    if (restartAfterConfig && st.templateId === 102) {
      restartAfterConfig = false;
      queueDialogCmd(1012, 0, 0);
    }

    if (st.templateId === 102 && !runtimeState.autoRanOnce && AUTO_RUN_MOD) {
      runtimeState.autoRanOnce = true;
      setTimeout(function () { buildAndRunMod(); }, 30);

    }

    $("#launcherCaption").textContent = st.title || "Azangara";
    $("#statScene").textContent = st.templateId === 101
      ? "Direct3D 8 Configuration"
      : T("Стартовый лаунчер", "Start Launcher");

    var w = st.w || 533;
    var h = st.h || 353;
    client.style.width = w + "px";
    client.style.height = h + "px";
    client.innerHTML = "";

    /* 1. Render BitBlt logo if game.exe painted one onto the dialog DC */
    if (st.logoPath) {
      var logoUrl = resolveMemfsBlobUrl(st.logoPath);
      if (logoUrl) {
        var lr = Array.isArray(st.logoRect) ? st.logoRect : [11, 11, 512, 271];
        var box = document.createElement("div");
        box.className = "pg-ctrl-bitmap";
        box.style.left = lr[0] + "px";
        box.style.top = lr[1] + "px";
        box.style.width = (lr[2] || 512) + "px";
        box.style.height = (lr[3] || 271) + "px";
        var img = document.createElement("img");
        img.src = logoUrl;
        img.alt = "Azangara";
        box.appendChild(img);
        client.appendChild(box);
      }
    }

    /* 2. Render every Win32 control at exact PE .rsrc DLU-to-pixel coordinates */
    var controls = Array.isArray(st.controls) ? st.controls : [];
    controls.forEach(function (c) {
      if (!c.visible) return;
      if (st.templateId === 102 && c.id === 1010 && st.logoPath) return;

      var el = null;
      if (c.cls === "groupbox") {
        el = document.createElement("div");
        el.className = "pg-ctrl-group";
        if (c.text) {
          var lbl = document.createElement("span");
          lbl.className = "pg-ctrl-group-lbl";
          lbl.textContent = c.text;
          el.appendChild(lbl);
        }
      } else if (c.cls === "static") {
        el = document.createElement("div");
        el.className = "pg-ctrl-static";
        el.textContent = c.text || "";
      } else if (c.cls === "button") {
        el = document.createElement("button");
        el.type = "button";
        el.className = "pg-ctrl-btn" + ((c.id === 1 || c.id === 1011) ? " pg-ctrl-btn-def" : "");
        el.textContent = c.text || "";
        el.disabled = !c.enabled;
        el.addEventListener("click", function () {
          unlockWebAudio();
          if (c.id === 1011 && !runtimeState.audioMounted && audioMountPromise) {
            var origLabel = el.textContent;
            el.disabled = true;
            el.textContent = T("Загрузка аудио...", "Loading audio...");
            audioMountPromise.then(function () {
              el.textContent = origLabel;
              el.disabled = false;
              queueDialogCmd(c.id, 0, 0);
            }).catch(function () {
              el.textContent = origLabel;
              el.disabled = false;
              queueDialogCmd(c.id, 0, 0);
            });
            return;
          }
          queueDialogCmd(c.id, 0, 0);
        });
      } else if (c.cls === "checkbox") {
        el = document.createElement("label");
        el.className = "pg-ctrl-check";
        var cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = !!c.checked;
        cb.disabled = !c.enabled;
        cb.addEventListener("change", function () {
          queueDialogCmd(c.id, 0, cb.checked ? 1 : 0);
        });
        var sp = document.createElement("span");
        sp.textContent = c.text || "";
        el.appendChild(cb);
        el.appendChild(sp);
      } else if (c.cls === "combobox") {
        el = document.createElement("select");
        el.className = "pg-ctrl-combo";
        el.disabled = !c.enabled;
        var items = Array.isArray(c.items) ? c.items : [];
        items.forEach(function (label, idx) {
          var opt = document.createElement("option");
          opt.value = String(idx);
          opt.textContent = label;
          if (idx === c.sel) opt.selected = true;
          el.appendChild(opt);
        });
        el.addEventListener("change", function () {
          var idx = parseInt(el.value, 10) || 0;
          queueDialogCmd(c.id, 1, idx); /* CBN_SELCHANGE = 1 */
        });
      } else if (c.cls === "edit") {
        el = document.createElement("input");
        el.type = "text";
        el.className = "pg-ctrl-edit";
        el.value = c.text || "";
        el.disabled = !c.enabled;
      }

      if (!el) return;
      el.id = "dlg_" + st.templateId + "_ctrl_" + c.id;
      el.style.left = c.x + "px";
      el.style.top = c.y + "px";
      el.style.width = c.w + "px";
      if (c.cls !== "combobox" && c.cls !== "checkbox") {
        el.style.height = c.h + "px";
      }
      client.appendChild(el);
    });
  }

  window.AzOnWin32Dialog = function (jsonStr) {
    if (!jsonStr || jsonStr === "null") {
      renderWin32Dialog(null);
      return;
    }
    try {
      renderWin32Dialog(JSON.parse(jsonStr));
    } catch (e) {
      appendLog("[Win32] Dialog parse error: " + e.message, "err");
    }
  };

  var viewportLogicalW = 1024, viewportLogicalH = 768;
  function fitCanvasToStage() {
    var stage = $("#viewportStage");
    var cvs = $("#canvas");
    if (!stage || !cvs) return;
    if (viewportLogicalW > 0 && viewportLogicalH > 0) {
      stage.style.aspectRatio = viewportLogicalW + " / " + viewportLogicalH;
    }
    cvs.style.width = "100%";
    cvs.style.height = "100%";
  }
  window.addEventListener("resize", fitCanvasToStage);
  if (typeof ResizeObserver !== "undefined" && $("#viewportStage")) {
    new ResizeObserver(fitCanvasToStage).observe($("#viewportStage"));
  }
  fitCanvasToStage();

  window.AzOnViewportResize = function (w, h) {
    if (w > 0 && h > 0) {
      viewportLogicalW = w;
      viewportLogicalH = h;
    }
    if ($("#statRes")) $("#statRes").textContent = w + "x" + h;
    fitCanvasToStage();
  };

  window.AzOnSceneChanged = function (label) {
    if (!runtimeState.inLauncher && $("#statScene") && label) {
      $("#statScene").textContent = label;
    }
  };

  window.AzOnCursorVisible = function (visible) {
    var cvs = $("#canvas");
    if (!cvs) return;
    // Keep OS cursor hidden inside active game canvas so game.exe renders its own cursor across the full 640x480 frame
    if (runtimeState.engineInited && !runtimeState.inLauncher) {
      cvs.style.cursor = "none";
    } else {
      cvs.style.cursor = visible ? "default" : "none";
    }
  };

  $("#btnLauncherClose").addEventListener("click", function () {
    if (!runtimeState.activeDialog) return;
    if (runtimeState.activeDialog.templateId === 102) {
      queueDialogCmd(1012, 0, 0); /* Launcher Exit */
    } else {
      queueDialogCmd(2, 0, 0); /* IDCANCEL for nested dialogs 101/104 */
    }
  });

  function startBootLauncher() {
    if (!runtimeState.wasmReady || !runtimeState.assetsReady || runtimeState.bootInFlight || runtimeState.faulted) return;
    runtimeState.bootInFlight = true;
    runtimeState.engineInited = false;
    runtimeState.inLauncher = true;
    window._azDlgCmdQueue = [];

    var bootPath = stagedModPath;
    window.Module.ccall("AzPlayground_Boot", "number", ["string"], [bootPath], { async: true }).then(function (ok) {
      runtimeState.bootInFlight = false;
      if (ok === 1) {
        runtimeState.engineInited = true;
        runtimeState.inLauncher = false;
        renderWin32Dialog(null);
        var verified = ccallInt("AzPlayground_VerifyForgeApi", [], []);
        var subsysCnt = ccallInt("AzPlayground_GetSubsystemCount", [], []);
        if (runtimeState.faulted) return;
        appendLog("[Engine] game.exe::Game_Init() -> OK (AzForge " + subsysCnt + " subsystems, verified=" + verified + ")", "ok");
        if (runtimeState.pendingPostBootAction) {
          var act = runtimeState.pendingPostBootAction;
          runtimeState.pendingPostBootAction = null;
          act();
        }
        unlockWebAudio();
        $("#canvas").focus();
      } else if (ok < 0 && !bootPath) {
        appendLog("[Engine] AzForge initialization failed.", "err");
      } else {
        if (ok < 0 && bootPath === stagedModPath) {
          setStagedMod("");
          $("#compileStatus").classList.add("err");
          $("#compileStatus").textContent = T("Ошибка загрузки мода", "Mod load failed");
        }
        appendLog("[Launcher] Closed — reopening Start Launcher.", "warn");
        setTimeout(startBootLauncher, 80);
      }
    }).catch(function (err) {
      runtimeState.bootInFlight = false;
      stopRuntime("AzPlayground_Boot", err);
    });
  }

  /* When player clicks QUIT in IDM_MAIN_MENU, RecompMain invokes onAzForgeGameQuit */
  window.onAzForgeGameQuit = function () {
    runtimeState.engineInited = false;
    runtimeState.inLauncher = true;
    appendLog("[Engine] Returned to Start Launcher.", "ok");
    setTimeout(startBootLauncher, 60);
  };

  window.onAzForgeMenuLoaded = function (menuId) {
    runtimeState.currentMenuId = menuId || "IDM_MAIN_MENU";
    if (!runtimeState.inLauncher && $("#statScene")) {
      $("#statScene").textContent = runtimeState.currentMenuId;
    }
  };

  /* ---------- 6. Live C++ Syntax Highlighter ---------- */
  var CPP_KW = /^(typedef|struct|enum|union|const|static|inline|extern|void|int|float|double|char|long|short|unsigned|signed|bool|uint8_t|uint16_t|uint32_t|uint64_t|int8_t|int16_t|int32_t|int64_t|uintptr_t|intptr_t|size_t|auto|__cdecl|__stdcall|__declspec|dllexport|return|if|else|for|while|switch|case|break|continue|sizeof|static_cast|reinterpret_cast|const_cast|nullptr|NULL|true|false)$/;
  var CPP_TYPE = /^(Amod\w*|IDirect3D\w*|HRESULT|DWORD|WORD|BYTE|HANDLE|HWND)$/;

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function highlightCpp(code) {
    var out = "", i = 0, n = code.length, buf = "";
    function flushPlain() {
      if (!buf) return;
      var b = escHtml(buf);
      var ents = [];
      b = b.replace(/&(amp|quot|lt|gt|#39);/g, function (m) { ents.push(m); return "\x03"; });
      b = b.replace(/[A-Za-z_#][A-Za-z0-9_]*/g, function (w) {
        if (w === "#include" || w === "#define" || w === "#pragma") return '<span class="tok-kw">' + w + "</span>";
        if (CPP_KW.test(w)) return '<span class="tok-kw">' + w + "</span>";
        if (CPP_TYPE.test(w)) return '<span class="tok-type">' + w + "</span>";
        if (/^AMOD_|^AZM_|^ID_|^IDB_|^IDC_|^IDM_/.test(w)) return '<span class="tok-tag">' + w + "</span>";
        return w;
      });
      b = b.replace(/\b(0x[0-9a-fA-F]+[uUlL]*|\d+\.?\d*[fFuUlL]*)\b/g, '<span class="tok-num">$1</span>');
      b = b.replace(/\x03/g, function () { return ents.shift(); });
      out += b;
      buf = "";
    }
    while (i < n) {
      var two = code.substr(i, 2);
      if (two === "/*") {
        flushPlain();
        var j = code.indexOf("*/", i + 2);
        j = j === -1 ? n : j + 2;
        out += '<span class="tok-com">' + escHtml(code.slice(i, j)) + "</span>";
        i = j;
        continue;
      }
      if (two === "//") {
        flushPlain();
        var k = code.indexOf("\n", i);
        k = k === -1 ? n : k;
        out += '<span class="tok-com">' + escHtml(code.slice(i, k)) + "</span>";
        i = k;
        continue;
      }
      var c = code[i];
      if (c === '"' || c === "'") {
        flushPlain();
        var m = i + 1;
        while (m < n && code[m] !== c) { if (code[m] === "\\") m++; m++; }
        out += '<span class="tok-str">' + escHtml(code.slice(i, Math.min(m + 1, n))) + "</span>";
        i = m + 1;
        continue;
      }
      buf += c;
      i++;
    }
    flushPlain();
    if (code.endsWith("\n")) out += " ";
    return out;
  }

  /* ---------- 6. Real Clang compile (server) -> mod.wasm -> loaded into azangara.wasm ---------- */
  var DEFAULT_PROD_COMPILER_URL = "https://azforge-mod-compiler.onrender.com";
  var COMPILER_URL = (function () {
    var h = window.location.hostname;
    if (h === "127.0.0.1" || h === "localhost") {
      var localOverride = new URLSearchParams(location.search).get("compiler");
      if (localOverride) return localOverride.replace(/\/+$/, "");
    }
    var meta = document.querySelector('meta[name="azforge-compiler"]');
    var configured = meta ? meta.content.trim() : "";
    if (configured) return configured.replace(/\/+$/, "");
    return (h === "127.0.0.1" || h === "localhost") ? "http://127.0.0.1:8788" : DEFAULT_PROD_COMPILER_URL;
  })();
  var modSeq = 0;
  var buildBusy = false;
  var linkingMod = false;
  var stagedModPath = "";
  var restartAfterConfig = false;

  function setStagedMod(path) {
    var old = stagedModPath;
    stagedModPath = path;
    if (old && old !== path && window.Module && window.Module.FS) {
      try { window.Module.FS.unlink(old); } catch (e) {}
    }
  }

  function restartLauncher() {
    if (!runtimeState.activeDialog) return;
    if (runtimeState.activeDialog.templateId === 102) {
      queueDialogCmd(1012, 0, 0);
    } else {
      restartAfterConfig = true;
      queueDialogCmd(2, 0, 0);
    }
  }

  function b64ToBytes(b64) {
    var bin = atob(b64), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function compileRemote(src, onWake) {
    var isLocal = /^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(COMPILER_URL);
    var maxAttempts = isLocal ? 2 : 6;
    var retryDelayMs = isLocal ? 1000 : 10000;
    var lastErr = null;
    for (var attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        var resp = await fetch(COMPILER_URL + "/compile", {
          method: "POST", mode: "cors", credentials: "omit",
          headers: { "Content-Type": "application/json", "X-AzForge-Client": "playground" },
          body: JSON.stringify({ source: src })
        });
        if (resp.status === 429) {
          return { ok: false, error: T("Слишком много запросов, подожди пару секунд.", "Rate limited, wait a moment.") };
        }
        if (resp.status === 502 || resp.status === 503 || resp.status === 504) {
          throw new Error("HTTP " + resp.status);
        }
        if (!resp.ok && resp.status < 500) {
          try { return await resp.json(); } catch (_) {
            return { ok: false, error: "HTTP " + resp.status };
          }
        }
        return await resp.json();
      } catch (e) {
        lastErr = e;
        if (attempt < maxAttempts - 1) {
          if (onWake) onWake(attempt + 1, maxAttempts);
          appendLog("[Compiler] " + T("пробуждение сервера...", "waking up server...") + " (" + (attempt + 1) + "/" + maxAttempts + ")", "warn");
          await new Promise(function (r) { setTimeout(r, retryDelayMs); });
        }
      }
    }
    throw lastErr || new Error("compiler unreachable");
  }

  async function buildAndRunMod() {
    if (!runtimeState.wasmReady || runtimeState.faulted || buildBusy || (runtimeState.bootInFlight && !runtimeState.activeDialog)) return;
    if (!COMPILER_URL) {
      $("#compileStatus").classList.add("err");
      $("#compileStatus").textContent = T("Сервер компиляции не настроен", "Compiler server is not configured");
      return;
    }
    buildBusy = true;
    $("#btnRunMod").disabled = $("#btnResetMod").disabled = true;
    var src = $("#codeEditor").value;
    var statusEl = $("#compileStatus");
    statusEl.classList.remove("err");
    statusEl.textContent = T("Компиляция...", "Compiling...");
    try {
      var res;
      try {
        res = await compileRemote(src, function (n, total) {
          statusEl.textContent = T("Пробуждение сервера (" + n + "/" + total + ")...", "Waking server (" + n + "/" + total + ")...");
        });
      } catch (e) {
        statusEl.classList.add("err");
        statusEl.textContent = T("Компилятор недоступен", "Compiler offline");
        appendLog("[Compiler] unreachable at " + COMPILER_URL + ": " + e.message, "err");
        return;
      }
      if (runtimeState.faulted) return;
      if (!res || !res.ok) {
        statusEl.classList.add("err");
        var diags = (res && res.diagnostics) || [];
        var errs = diags.filter(function (d) { return d.level !== "warning" && d.level !== "note"; }).length || 1;
        statusEl.textContent = T("Ошибки: " + errs, "Build: " + errs + (errs === 1 ? " error" : " errors"));
        if (diags.length) {
          diags.forEach(function (d) {
            appendLog(d.file + ":" + d.line + ":" + d.col + ": " + d.level + ": " + d.message, d.level === "warning" ? "warn" : "err");
          });
        } else if (res && res.error) {
          appendLog("[Compiler] " + res.error, "err");
        }
        return;
      }
      (res.warnings || []).forEach(function (d) {
        appendLog(d.file + ":" + d.line + ":" + d.col + ": warning: " + d.message, "warn");
      });
      statusEl.textContent = T("Сборка: 0 ошибок", "Build: 0 errors") + " (" + res.ms + " ms" + (res.cached ? ", cached" : "") + ")";

      var M = window.Module;
      var path = "/mod_" + (++modSeq) + ".wasm";
      M.FS.writeFile(path, b64ToBytes(res.wasm));
      if (runtimeState.activeDialog) {
        setStagedMod(path);
        appendLog("[Forge] Mod compiled (" + res.size + " bytes). Restarting launcher with mod...", "ok");
        restartLauncher();
      } else if (runtimeState.engineInited && canCallWasmSync()) {
        linkingMod = true;
        var rc = await M.ccall("AzPlayground_LoadMod", "number", ["string"], [path], { async: true });
        linkingMod = false;
        if (runtimeState.faulted) return;
        if (rc === 0) {
          setStagedMod(path);
          appendLog("[Forge] Mod loaded (" + res.size + " bytes of WebAssembly).", "ok");
        } else {
          try { M.FS.unlink(path); } catch (_) {}
          setStagedMod("");
          statusEl.classList.add("err");
          appendLog("[Forge] AmodInit failed with code " + rc, "err");
        }
      } else {
        setStagedMod(path);
      }
    } catch (e) {
      if (linkingMod) {
        try { window.Module.FS.unlink("/mod_" + modSeq + ".wasm"); } catch (_) {}
      }
      if (typeof WebAssembly !== "undefined" && e instanceof WebAssembly.RuntimeError) {
        stopRuntime("AzPlayground_LoadMod", e);
      } else {
        statusEl.classList.add("err");
        appendLog("[Forge] Build error: " + (e && e.message ? e.message : e), "err");
      }
    } finally {
      linkingMod = false;
      buildBusy = false;
      $("#btnRunMod").disabled = runtimeState.faulted;
      $("#btnResetMod").disabled = false;
    }
  }

  /* ---------- 7. Unpack split Core + Audio PAKs into Emscripten Module.FS ---------- */
  function mountAzpkBuffer(rawBuf, FS) {
    var u8 = new Uint8Array(rawBuf);
    var dv = new DataView(rawBuf);
    var magic = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]);
    if (magic !== "AZPK") throw new Error("Invalid PAK magic");
    var count = dv.getUint32(4, true), off = 8, dec = new TextDecoder("utf-8");

    for (var i = 0; i < count; i++) {
      var plen = dv.getUint16(off, true); off += 2;
      var path = dec.decode(u8.subarray(off, off + plen)); off += plen;
      var dlen = dv.getUint32(off, true); off += 4;
      var fileBytes = u8.subarray(off, off + dlen); off += dlen;
      var slash = path.lastIndexOf("/");
      if (slash > 0) {
        try { FS.mkdirTree("/" + path.slice(0, slash)); } catch (e) {}
      }
      FS.writeFile("/" + path, fileBytes);
    }
    return count;
  }

  async function mountAudioInBackground() {
    try {
      var audioPkg = await prefetchAudioPromise;
      var audioRaw = await gunzipBuffer(audioPkg.gzipBuf);
      var audioCount = mountAzpkBuffer(audioRaw, window.Module.FS);
      runtimeState.audioMounted = true;
      var totalFiles = runtimeState.coreFileCount + audioCount;
      if ($("#statFsFiles")) $("#statFsFiles").textContent = totalFiles + " files";
      appendLog(
        "[Assets] Audio ready (" + audioCount + " files" + (audioPkg.cached ? ", cached" : "") + ").",
        "ok"
      );
    } catch (err) {
      runtimeState.audioMounted = true;
      appendLog("[Assets] Background audio warning: " + err.message, "warn");
    }
  }

  async function unpackAssetsAndStartLauncher() {
    var bar = $("#bootBarFill"), sub = $("#bootSub");
    try {
      var corePkg = await prefetchCorePromise;
      if (sub) sub.textContent = corePkg.cached ? "Cache hit — starting..." : "Preparing files...";
      var coreRaw = await gunzipBuffer(corePkg.gzipBuf);
      var coreCount = mountAzpkBuffer(coreRaw, window.Module.FS);
      runtimeState.coreFileCount = coreCount;
      runtimeState.assetsReady = true;

      if (bar) bar.style.width = "100%";
      if ($("#statFsFiles")) $("#statFsFiles").textContent = coreCount + " files";
      appendLog(
        "[Assets] Mounted " + coreCount + " core files (" +
        (coreRaw.byteLength / 1048576).toFixed(2) + " MB raw" +
        (corePkg.cached ? ", IndexedDB cache" : "") + ").",
        "ok"
      );

      // Start mounting audio pack in background without blocking the Start Launcher
      audioMountPromise = mountAudioInBackground();
    } catch (err) {
      appendLog("[Assets] Error loading game data: " + err.message, "err");
      if (sub) sub.textContent = "Error: " + err.message;
    } finally {
      setTimeout(function () { $("#bootOverlay").classList.add("hidden"); }, 120);
      if (runtimeState.assetsReady) startBootLauncher();
    }
  }

  /* ---------- 8. Input Forwarding (Mouse & Keyboard -> Recompiled game.exe) & Frame Loop ---------- */
  var canvas = $("#canvas");

  function codeToWin32Vk(e) {
    var c = e.code;
    if (c === "ArrowLeft") return 0x25;
    if (c === "ArrowUp") return 0x26;
    if (c === "ArrowRight") return 0x27;
    if (c === "ArrowDown") return 0x28;
    if (c === "Space") return 0x20;
    if (c === "Enter" || c === "NumpadEnter") return 0x0D;
    if (c === "Escape") return 0x1B;
    if (c === "Backspace") return 0x08;
    if (c === "Tab") return 0x09;
    if (c === "Delete") return 0x2E;
    if (c === "Insert") return 0x2D;
    if (c === "Home") return 0x24;
    if (c === "End") return 0x23;
    if (c === "PageUp") return 0x21;
    if (c === "PageDown") return 0x22;
    if (c === "ShiftLeft" || c === "ShiftRight") return 0x10;
    if (c === "ControlLeft" || c === "ControlRight") return 0x11;
    if (c === "AltLeft" || c === "AltRight") return 0x12;
    if (c === "Pause") return 0x13;
    if (c === "Backquote") return 0xC0;
    if (c === "Minus") return 0xBD;
    if (c === "Equal") return 0xBB;
    if (c === "BracketLeft") return 0xDB;
    if (c === "BracketRight") return 0xDD;
    if (c === "Semicolon") return 0xBA;
    if (c === "Quote") return 0xDE;
    if (c === "Comma") return 0xBC;
    if (c === "Period") return 0xBE;
    if (c === "Slash") return 0xBF;
    if (c === "Backslash") return 0xDC;
    if (/^Key[A-Z]$/.test(c)) return c.charCodeAt(3);
    if (/^Digit[0-9]$/.test(c)) return c.charCodeAt(5);
    if (/^Numpad[0-9]$/.test(c)) return 0x60 + parseInt(c.slice(6), 10);
    if (/^F([1-9]|1[0-2])$/.test(c)) return 0x6F + parseInt(c.slice(1), 10);
    return e.keyCode || 0;
  }

  function clientCanvasMetrics(e) {
    var r = canvas.getBoundingClientRect();
    var w = Math.max(1, Math.round(r.width));
    var h = Math.max(1, Math.round(r.height));
    var x = Math.round(e.clientX - r.left);
    var y = Math.round(e.clientY - r.top);
    return { x: x, y: y, w: w, h: h };
  }

  canvas.addEventListener("mousemove", function (e) {
    if (!runtimeState.engineInited || runtimeState.inLauncher) return;
    var m = clientCanvasMetrics(e);
    ccallVoid("AzPlayground_OnMouseMove", ["number", "number", "number", "number"], [m.x, m.y, m.w, m.h]);
  });

  canvas.addEventListener("mouseleave", function () {
    if (!runtimeState.engineInited || runtimeState.inLauncher) return;
    ccallVoid("AzPlayground_OnMouseMove", ["number", "number", "number", "number"], [-1, -1, 1, 1]);
  });

  canvas.addEventListener("mousedown", function (e) {
    canvas.focus();
    if (!runtimeState.engineInited || runtimeState.inLauncher) return;
    var m = clientCanvasMetrics(e);
    ccallVoid("AzPlayground_OnMouseMove", ["number", "number", "number", "number"], [m.x, m.y, m.w, m.h]);
    ccallVoid("AzPlayground_OnMouseButton", ["number", "number"], [e.button, 1]);
  });

  window.addEventListener("mouseup", function (e) {
    if (!runtimeState.engineInited || runtimeState.inLauncher) return;
    ccallVoid("AzPlayground_OnMouseButton", ["number", "number"], [e.button, 0]);
  });

  canvas.addEventListener("wheel", function (e) {
    if (!runtimeState.engineInited || runtimeState.inLauncher) return;
    e.preventDefault();
    var delta = e.deltaY < 0 ? 120 : -120;
    ccallVoid("AzPlayground_OnMouseWheel", ["number"], [delta]);
  }, { passive: false });

  var heldVks = {};
  function isTypingInPlaygroundUi() {
    var ae = document.activeElement;
    return ae === $("#codeEditor") || ae === $("#consoleInput");
  }

  window.addEventListener("keydown", function (e) {
    if (isTypingInPlaygroundUi()) return;
    if (!runtimeState.engineInited || runtimeState.inLauncher) return;
    // Blur non-text controls (e.g. preset <select> or toolbar buttons) so arrows/Space control the game!
    var ae = document.activeElement;
    if (ae && ae !== canvas && ae !== document.body && ae.blur) {
      ae.blur();
      canvas.focus();
    }
    var vk = codeToWin32Vk(e);
    if (vk) {
      heldVks[vk] = true;
      ccallVoid("AzPlayground_OnKey", ["number", "number"], [vk, 1]);
    }
    if (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && e.code !== "Backquote") {
      ccallVoid("AzPlayground_OnChar", ["number"], [e.key.charCodeAt(0)]);
    }
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", "Tab", "Backquote", "Escape", "Enter"].indexOf(e.code) >= 0) {
      e.preventDefault();
    }
  }, true);

  window.addEventListener("keyup", function (e) {
    if (!runtimeState.engineInited || runtimeState.inLauncher) return;
    var vk = codeToWin32Vk(e);
    if (vk) {
      delete heldVks[vk];
      ccallVoid("AzPlayground_OnKey", ["number", "number"], [vk, 0]);
    }
  }, true);

  window.addEventListener("blur", function () {
    if (!runtimeState.engineInited || runtimeState.inLauncher) return;
    Object.keys(heldVks).forEach(function (k) {
      ccallVoid("AzPlayground_OnKey", ["number", "number"], [parseInt(k, 10), 0]);
    });
    heldVks = {};
  });

  var lastTime = performance.now(), frames = 0, fpsAcc = 0;
  function frameLoop(now) {
    var dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    frames++; fpsAcc += dt;
    if (fpsAcc >= 0.5) {
      $("#statFps").textContent = String(Math.round(frames / fpsAcc));
      frames = 0; fpsAcc = 0;
    }
    if (runtimeState.engineInited && !runtimeState.inLauncher && !runtimeState.bootInFlight) {
      ccallInt("AzPlayground_TickDt", ["number"], [dt]);
    }
    requestAnimationFrame(frameLoop);
  }

  /* ---------- 9. Editor Controls & Syntax Highlight Sync ---------- */
  var editor = $("#codeEditor"), gutter = $("#lineGutter"), hlLayer = $("#codeHighlight");
  function updateEditorView() {
    var val = editor.value;
    var count = (val.match(/\n/g) || []).length + 1, lines = [];
    for (var i = 1; i <= count; i++) lines.push(i);
    gutter.textContent = lines.join("\n");
    if (hlLayer) {
      hlLayer.innerHTML = highlightCpp(val);
      hlLayer.scrollTop = editor.scrollTop;
      hlLayer.scrollLeft = editor.scrollLeft;
    }
  }
  editor.value = DEFAULT_MOD_CPP;
  try {
    var recovered = sessionStorage.getItem("azforge-recover-mod");
    if (recovered !== null) editor.value = recovered;
    sessionStorage.removeItem("azforge-recover-mod");
  } catch (e) {}
  updateEditorView();
  editor.addEventListener("input", updateEditorView);
  editor.addEventListener("scroll", function () {
    gutter.scrollTop = editor.scrollTop;
    if (hlLayer) {
      hlLayer.scrollTop = editor.scrollTop;
      hlLayer.scrollLeft = editor.scrollLeft;
    }
  });
  editor.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); buildAndRunMod(); }
    else if (e.key === "Tab") {
      e.preventDefault();
      var s = editor.selectionStart, end = editor.selectionEnd;
      editor.value = editor.value.substring(0, s) + "    " + editor.value.substring(end);
      editor.selectionStart = editor.selectionEnd = s + 4;
      updateEditorView();
    }
  });

  $("#btnRunMod").addEventListener("click", buildAndRunMod);
  $("#btnResetMod").addEventListener("click", function () {
    if (runtimeState.faulted) {
      try {
        sessionStorage.setItem("azforge-recover-mod", editor.value);
      } catch (e) {
        appendLog(T("Скопируй Mod.cpp и обнови страницу: браузер не смог сохранить текст.", "Copy Mod.cpp and reload the page: the browser could not save the editor text."), "warn");
        return;
      }
      window.location.reload();
      return;
    }
    if (!stagedModPath) return;
    setStagedMod("");
    if (runtimeState.activeDialog) restartLauncher();
    else if (canCallWasmSync()) ccallVoid("AzPlayground_UnloadMod", [], []);
    appendLog("[Forge] Mod state and overrides reset.", "warn");
  });
  $("#btnCopyCode").addEventListener("click", function () {
    if (navigator.clipboard) navigator.clipboard.writeText(editor.value);
    appendLog("[Editor] Copied Mod.cpp to clipboard.", "ok");
  });

  $("#consoleForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var inp = $("#consoleInput");
    var cmd = inp.value.trim();
    if (!cmd) return;
    appendLog("> " + cmd, "");
    if (cmd.toLowerCase() === "audio") {
      var res = window._azResumeAudio ? window._azResumeAudio() : null;
      var st = window._azAudioStats || {};
      appendLog("[Audio] ctx=" + JSON.stringify(res) + " stats=" + JSON.stringify(st), "ok");
      try {
        var logBytes = window.Module.FS.readFile("/azangara.log");
        var txt = new TextDecoder("latin1").decode(logBytes);
        var lines = txt.split(/\r?\n/).filter(function (l) { return /music|track|al_|ogg|fading|sound/i.test(l); });
        lines.slice(-12).forEach(function (l) { appendLog("[Log] " + l, ""); });
      } catch (err) {
        appendLog("[Audio] log read err: " + err.message, "warn");
      }
      inp.value = "";
      return;
    }
    if (runtimeState.inLauncher && runtimeState.bootInFlight) {
      runtimeState.pendingPostBootAction = function () {
        ccallVoid("AzPlayground_ExecConsole", ["string"], [cmd]);
      };
      if (!runtimeState.audioMounted && audioMountPromise) {
        audioMountPromise.then(function () { queueDialogCmd(1011, 0, 0); })
          .catch(function () { queueDialogCmd(1011, 0, 0); });
      } else {
        queueDialogCmd(1011, 0, 0);
      }
    } else if (runtimeState.engineInited) {
      ccallVoid("AzPlayground_ExecConsole", ["string"], [cmd]);
    }
    inp.value = "";
  });

  /* Configure global Emscripten Module before azangara.js executes */
  window.Module = {
    canvas: canvas,
    print: function (text) { appendLog(text, ""); },
    printErr: function (text) { appendLog(text, "warn"); },
    instantiateWasm: function (imports, receiveInstance) {
      updateBootProgressUi("Loading...");
      prefetchWasmPromise.then(function (pkg) {
        return WebAssembly.instantiate(pkg.buf, imports);
      }).then(function (result) {
        if (WebAssembly.Module && WebAssembly.Module.customSections &&
            WebAssembly.Module.customSections(result.module, "dylink.0").length === 0) {
          idbDelete(ROUTE_WASM);
          throw new Error(T(
            "Кэш azangara.wasm устарел (нет секции dylink.0) — очищен, обнови страницу.",
            "Cached azangara.wasm was outdated (missing dylink.0) and has been cleared. Please reload."
          ));
        }
        return receiveInstance(result.instance, result.module);
      }).catch(function (err) {
        var msg = (err && err.message) ? err.message : String(err);
        appendLog("[Engine] Failed to load runtime: " + msg, "err");
        showBootError(msg);
      });
      return {};
    },
    onRuntimeInitialized: function () {
      runtimeState.wasmReady = true;
      unpackAssetsAndStartLauncher();
      requestAnimationFrame(frameLoop);
    }
  };
})();
