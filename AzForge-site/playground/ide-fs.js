/* AzForge Web IDE — Browser-side Multi-File Project Storage (IndexedDB) + MEMFS resmod/ Overlay.
 * Stores projects, C/C++ sources, headers, mod.json, and binary resmod/ overrides locally in
 * IndexedDB ("azforge-ide-projects", separate from WASM cache "azforge-pg-cache").
 * Server remains 100% stateless; resmod/* mounts non-destructively into /mod_files/ in MEMFS. */
(function () {
  "use strict";

  var DB_NAME = "azforge-ide-projects";
  var DB_VERSION = 1;
  var LEGACY_DRAFT_KEY = "azforge-ide-draft-v1";
  var MIGRATED_KEY = "azforge-ide-migrated-v2";

  var MAX_UPLOAD_FILE_BYTES = 32 * 1024 * 1024; // 32 MiB per file
  var SKIP_BINARY_EXTS = {
    ".exe": 1, ".dll": 1, ".pdb": 1, ".lib": 1, ".exp": 1, ".ilk": 1,
    ".idb": 1, ".pch": 1, ".ipch": 1, ".iobj": 1, ".ipdb": 1, ".tlog": 1,
    ".suo": 1, ".sdf": 1, ".db": 1, ".sqlite": 1, ".sqlite3": 1,
    ".pyc": 1, ".pyo": 1, ".class": 1, ".o": 1, ".a": 1, ".so": 1, ".dylib": 1,
    ".wasm": 1, ".amod": 1, ".azlink": 1, ".zip": 1, ".rar": 1, ".7z": 1, ".tar": 1,
    ".gz": 1, ".bz2": 1, ".xz": 1, ".max": 1, ".fbx": 1, ".blend": 1,
    ".psd": 1, ".pdf": 1, ".msi": 1, ".cab": 1, ".lnk": 1, ".cur": 1,
    ".ani": 1, ".ttf": 1, ".otf": 1, ".woff": 1, ".woff2": 1
  };
  /* Kept as binary assets: images, Azangara models/rooms, game dat/sav, and audio overrides.
     Any other binary file (detected by NUL/control bytes) is skipped; all non-binary files open as text. */
  var ALLOWED_BINARY_EXTS = {
    ".png": 1, ".bmp": 1, ".jpg": 1, ".jpeg": 1, ".gif": 1, ".webp": 1,
    ".tga": 1, ".dds": 1, ".ico": 1,
    ".mmd": 1, ".azm": 1, ".room": 1,
    ".dat": 1, ".sav": 1,
    ".ogg": 1, ".wav": 1, ".mp3": 1
  };
  var TEXT_EXTS = {
    ".cpp": 1, ".cc": 1, ".cxx": 1, ".c": 1,
    ".h": 1, ".hpp": 1, ".hh": 1, ".inl": 1,
    ".json": 1, ".txt": 1, ".cfg": 1, ".ini": 1,
    ".md": 1, ".mis": 1, ".shader": 1, ".hlsl": 1,
    ".glsl": 1, ".ps": 1, ".vs": 1, ".xml": 1,
    ".csv": 1, ".log": 1, ".slnx": 1, ".sln": 1,
    ".vcxproj": 1, ".filters": 1, ".user": 1, ".props": 1,
    ".py": 1, ".js": 1, ".ts": 1, ".mtl": 1, ".svg": 1
  };
  var COMPILE_EXTS = {
    ".cpp": 1, ".cc": 1, ".cxx": 1, ".c": 1,
    ".h": 1, ".hpp": 1, ".hh": 1, ".inl": 1
  };
  var HEADER_EXTS = { ".h": 1, ".hpp": 1, ".hh": 1, ".inl": 1 };
  var SOURCE_EXTS = { ".cpp": 1, ".cc": 1, ".cxx": 1, ".c": 1 };

  var T = function (ru, en) { return (window.AF && window.AF.t) ? window.AF.t(ru, en) : en; };

  var dbPromise = null;
  var defaultShowcaseCpp = "";
  var projects = {};       // id -> project meta
  var activeProjectId = "";
  var activeFiles = {};    // path -> { projectId, path, kind, content, size, updatedAt }
  var textEnc = new TextEncoder();

  function extOf(path) {
    var s = String(path || "");
    var slash = s.lastIndexOf("/");
    var dot = s.lastIndexOf(".");
    if (dot <= slash) return "";
    return s.slice(dot).toLowerCase();
  }

  function isTextPath(path) {
    var ext = extOf(path);
    if (SKIP_BINARY_EXTS[ext] || ALLOWED_BINARY_EXTS[ext]) return false;
    return !!TEXT_EXTS[ext] || true;
  }

  function isSkippedBinaryExt(path) {
    return !!SKIP_BINARY_EXTS[extOf(path)];
  }

  function isAllowedBinaryExt(path) {
    return !!ALLOWED_BINARY_EXTS[extOf(path)];
  }

  function isBinaryBytes(input) {
    var u8 = input instanceof Uint8Array
      ? input
      : (input instanceof ArrayBuffer ? new Uint8Array(input)
        : (ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : null));
    if (!u8 || u8.length === 0) return false;
    if (u8.length >= 4) {
      if ((u8[0] === 0x7F && u8[1] === 0x45 && u8[2] === 0x4C && u8[3] === 0x46) || // ELF
          (u8[0] === 0x00 && u8[1] === 0x61 && u8[2] === 0x73 && u8[3] === 0x6D) || // WASM
          (u8[0] === 0x50 && u8[1] === 0x4B && u8[2] === 0x03 && u8[3] === 0x04) || // ZIP
          (u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46) || // PDF
          (u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47)) { // PNG
        return true;
      }
    }
    var sample = Math.min(u8.length, 8192);
    var ctrl = 0;
    for (var i = 0; i < sample; i++) {
      var b = u8[i];
      if (b === 0) return true;
      if (b < 0x08 || (b > 0x0D && b < 0x1A) || (b > 0x1B && b < 0x20)) ctrl++;
    }
    return (ctrl / sample) > 0.12;
  }

  /* Returns "binary" | "text" | "skip". */
  function classifyFileBytes(path, bytes) {
    var ext = extOf(path);
    if (SKIP_BINARY_EXTS[ext]) return "skip";
    if (ALLOWED_BINARY_EXTS[ext]) return "binary";
    if (isBinaryBytes(bytes)) return "skip";
    return "text";
  }

  function isCompilePath(path) {
    if (!path) return false;
    var low = path.toLowerCase();
    if (low.indexOf("resmod/") === 0 || low.indexOf("/resmod/") !== -1) return false;
    return !!COMPILE_EXTS[extOf(path)];
  }

  function isSourcePath(path) {
    if (!path) return false;
    var low = path.toLowerCase();
    if (low.indexOf("resmod/") === 0 || low.indexOf("/resmod/") !== -1) return false;
    return !!SOURCE_EXTS[extOf(path)];
  }

  function isHeaderPath(path) {
    if (!path) return false;
    var low = path.toLowerCase();
    if (low.indexOf("resmod/") === 0 || low.indexOf("/resmod/") !== -1) return false;
    return !!HEADER_EXTS[extOf(path)];
  }

  function normalizePath(raw) {
    if (typeof raw !== "string") return null;
    var p = raw.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!p || p.length > 240 || p.indexOf("\0") >= 0 || p.indexOf(":") >= 0) return null;
    var parts = p.split("/").filter(function (seg) { return seg.length > 0; });
    if (!parts.length) return null;
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i];
      if (seg === "." || seg === ".." || seg.charAt(0) === ".") return null;
      if (/[\x00-\x1f<>:"|?*\\\/]/.test(seg)) return null;
    }
    return parts.join("/");
  }

  function parentDir(path) {
    var i = path.lastIndexOf("/");
    return i > 0 ? path.slice(0, i) : "";
  }

  function allAncestorDirs(path) {
    var out = [];
    var cur = parentDir(path);
    while (cur) {
      out.push(cur);
      cur = parentDir(cur);
    }
    return out;
  }

  function byteSizeOf(content, kind) {
    if (kind === "binary") {
      if (content instanceof ArrayBuffer) return content.byteLength;
      if (ArrayBuffer.isView(content)) return content.byteLength;
      return 0;
    }
    return textEnc.encode(String(content == null ? "" : content)).byteLength;
  }

  function formatBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(2) + " MB";
  }

  function makeId(prefix) {
    return (prefix || "proj") + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  }

  function slugifyId(name) {
    var s = String(name || "mod").toLowerCase().replace(/[^a-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
    return "playground." + (s || "mod");
  }

  /* ---------- Built-in Compiling Mod Templates (100% real SDK APIs) ---------- */
  function makeModJson(id, name, desc, capabilities) {
    var obj = {
      id: id,
      name: name,
      version: "1.0.0",
      author: "Playground",
      description: desc || "",
      api_version: 1,
      game_version: "1.0",
      entry: "bin/Mod.dll"
    };
    if (Array.isArray(capabilities) && capabilities.length) {
      obj.capabilities = capabilities;
    }
    return JSON.stringify(obj, null, 4) + "\n";
  }

  var MINIMAL_CPP = [
    "#include <ForgeApi.h>",
    "",
    "AMOD_EXPORT int __cdecl AmodInit(const AmodApi* api)",
    "{",
    "    if (!Amod::Attach(api)) return AMOD_ERROR_API_VERSION;",
    "    Amod::Log(AMOD_LOG_INFO, \"Hello from AzForge Playground!\");",
    "    return AMOD_OK;",
    "}",
    "",
    "AMOD_EXPORT void __cdecl AmodUpdate(const AmodFrame* frame)",
    "{",
    "    (void)frame;",
    "}",
    "",
    "AMOD_EXPORT void __cdecl AmodShutdown(void)",
    "{",
    "}"
  ].join("\n") + "\n";

  var MENU_OVERRIDE_BANNER_H = [
    "#pragma once",
    "",
    "const char* DemoMenuId();",
    "const char* DemoMenuScript();",
    "bool EnsureDemoMenuRegistered();",
    "void RegisterDemoCommands();"
  ].join("\n") + "\n";

  var MENU_OVERRIDE_BANNER_CPP = [
    "#include \"banner.h\"",
    "#include <ForgeApi.h>",
    "",
    "static bool g_demoMenuReady = false;",
    "",
    "const char* DemoMenuId()     { return \"IDM_PG_DEMO\"; }",
    "const char* DemoMenuScript() { return \"scripts/menu_pg_demo.txt\"; }",
    "",
    "bool EnsureDemoMenuRegistered()",
    "{",
    "    if (g_demoMenuReady || Amod::Box::Exists(DemoMenuId()))",
    "    {",
    "        g_demoMenuReady = true;",
    "        return true;",
    "    }",
    "    g_demoMenuReady = Amod::Box::RegisterFromScript(DemoMenuId(), DemoMenuScript());",
    "    return g_demoMenuReady;",
    "}",
    "",
    "static void __cdecl CmdOpenDemoMenu(int, const char**, void*)",
    "{",
    "    EnsureDemoMenuRegistered();",
    "    if (Amod::Box::ShowBox(DemoMenuId()))",
    "    {",
    "        Amod::Console::Printf(\"Opened %s (from resmod/%s)\\n\", DemoMenuId(), DemoMenuScript());",
    "    }",
    "    else",
    "    {",
    "        Amod::Console::Printf(\"Failed to open %s: %s\\n\", DemoMenuId(), Amod::LastError());",
    "    }",
    "}",
    "",
    "void RegisterDemoCommands()",
    "{",
    "    Amod::Console::AddCommand(\"pg_menu\", &CmdOpenDemoMenu);",
    "}"
  ].join("\n") + "\n";

  var MENU_OVERRIDE_MAIN_CPP = [
    "#include <ForgeApi.h>",
    "#include \"src/banner.h\"",
    "",
    "AMOD_EXPORT int __cdecl AmodInit(const AmodApi* api)",
    "{",
    "    if (!Amod::Attach(api)) return AMOD_ERROR_API_VERSION;",
    "",
    "    // Registers resmod/scripts/menu_pg_demo.txt mounted automatically to /mod_files/",
    "    const bool ok = EnsureDemoMenuRegistered();",
    "    Amod::Log(AMOD_LOG_INFO, \"Menu override registered=%d. Run 'pg_menu' in console!\", ok ? 1 : 0);",
    "    RegisterDemoCommands();",
    "    return AMOD_OK;",
    "}",
    "",
    "AMOD_EXPORT void __cdecl AmodShutdown(void)",
    "{",
    "}"
  ].join("\n") + "\n";

  var MENU_OVERRIDE_SCRIPT_TXT = [
    "$header",
    "{",
    "\t$menu_id \"IDM_PG_DEMO\"",
    "\t$draw_world 1",
    "}",
    "",
    "$images",
    "{",
    "\t$image",
    "\t{",
    "\t\t$texture \"textures/ui/a60.png\"",
    "\t\t$pos 160 360",
    "\t\t$size 320 220",
    "\t\t$unreg_only 0",
    "\t}",
    "}",
    "",
    "$menu_items",
    "{",
    "\t$item",
    "\t{",
    "\t\t$v_align \"center\"",
    "\t\t$h_align \"center\"",
    "\t\t$id \"ID_BACK\"",
    "\t\t$text \"CLOSE DEMO\"",
    "\t\t$pos 320 250",
    "\t\t$rect_size 220 42",
    "\t\t$help \"Served from resmod/scripts/menu_pg_demo.txt\"",
    "\t\t$unreg_enabled 1",
    "\t}",
    "}"
  ].join("\n") + "\n";

  function buildTemplateFiles(templateId, projName) {
    var modId = slugifyId(projName || templateId);
    if (templateId === "minimal") {
      return {
        folders: ["resmod"],
        openTabs: ["Mod.cpp"],
        activeFile: "Mod.cpp",
        files: [
          { path: "Mod.cpp", kind: "text", content: MINIMAL_CPP },
          { path: "mod.json", kind: "text", content: makeModJson(modId, projName || "Minimal Mod", "Empty AzForge C++ mod template.") }
        ]
      };
    }
    if (templateId === "menu_override") {
      return {
        folders: ["src", "resmod", "resmod/scripts"],
        openTabs: ["Mod.cpp", "src/banner.h", "resmod/scripts/menu_pg_demo.txt"],
        activeFile: "Mod.cpp",
        files: [
          { path: "Mod.cpp", kind: "text", content: MENU_OVERRIDE_MAIN_CPP },
          { path: "src/banner.h", kind: "text", content: MENU_OVERRIDE_BANNER_H },
          { path: "src/banner.cpp", kind: "text", content: MENU_OVERRIDE_BANNER_CPP },
          { path: "resmod/scripts/menu_pg_demo.txt", kind: "text", content: MENU_OVERRIDE_SCRIPT_TXT },
          { path: "mod.json", kind: "text", content: makeModJson(modId, projName || "Menu Override Demo", "Multi-file C++ mod + custom menu script in resmod/.") }
        ]
      };
    }
    return {
      folders: ["resmod"],
      openTabs: ["Mod.cpp"],
      activeFile: "Mod.cpp",
      files: [
        { path: "Mod.cpp", kind: "text", content: defaultShowcaseCpp },
        { path: "mod.json", kind: "text", content: makeModJson("playground.showcase", projName || "Showcase Mod", "AzForge interactive showcase mod.", ["launcher"]) }
      ]
    };
  }

  /* ---------- IndexedDB Wrapper (with silent memory fallback) ---------- */
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      try {
        if (!window.indexedDB) { resolve(null); return; }
        var req = window.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains("meta")) {
            db.createObjectStore("meta", { keyPath: "key" });
          }
          if (!db.objectStoreNames.contains("projects")) {
            db.createObjectStore("projects", { keyPath: "id" });
          }
          if (!db.objectStoreNames.contains("files")) {
            var fs = db.createObjectStore("files", { keyPath: ["projectId", "path"] });
            fs.createIndex("byProject", "projectId", { unique: false });
          }
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
      } catch (e) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  function dbReq(fn) {
    return openDb().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve) {
        try {
          fn(db, resolve);
        } catch (e) {
          resolve(null);
        }
      });
    });
  }

  function idbPutMeta(key, value) {
    return dbReq(function (db, resolve) {
      var tx = db.transaction("meta", "readwrite");
      tx.objectStore("meta").put({ key: key, value: value });
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { resolve(false); };
    });
  }

  function idbGetMeta(key) {
    return dbReq(function (db, resolve) {
      var tx = db.transaction("meta", "readonly");
      var req = tx.objectStore("meta").get(key);
      req.onsuccess = function () { resolve(req.result ? req.result.value : null); };
      req.onerror = function () { resolve(null); };
    });
  }

  function idbPutProject(proj) {
    return dbReq(function (db, resolve) {
      var tx = db.transaction("projects", "readwrite");
      tx.objectStore("projects").put(proj);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { resolve(false); };
    });
  }

  function idbDeleteProject(projectId) {
    return dbReq(function (db, resolve) {
      var tx = db.transaction(["projects", "files"], "readwrite");
      tx.objectStore("projects").delete(projectId);
      var idx = tx.objectStore("files").index("byProject");
      var cur = idx.openKeyCursor(IDBKeyRange.only(projectId));
      cur.onsuccess = function () {
        var c = cur.result;
        if (c) { tx.objectStore("files").delete(c.primaryKey); c.continue(); }
      };
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { resolve(false); };
    });
  }

  function idbGetAllProjects() {
    return dbReq(function (db, resolve) {
      var tx = db.transaction("projects", "readonly");
      var req = tx.objectStore("projects").getAll();
      req.onsuccess = function () { resolve(Array.isArray(req.result) ? req.result : []); };
      req.onerror = function () { resolve([]); };
    }).then(function (arr) { return arr || []; });
  }

  function idbGetProjectFiles(projectId) {
    return dbReq(function (db, resolve) {
      var tx = db.transaction("files", "readonly");
      var idx = tx.objectStore("files").index("byProject");
      var req = idx.getAll(IDBKeyRange.only(projectId));
      req.onsuccess = function () { resolve(Array.isArray(req.result) ? req.result : []); };
      req.onerror = function () { resolve([]); };
    }).then(function (arr) { return arr || []; });
  }

  function idbPutFile(rec) {
    return dbReq(function (db, resolve) {
      var tx = db.transaction("files", "readwrite");
      tx.objectStore("files").put(rec);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { resolve(false); };
    });
  }

  function idbDeleteFile(projectId, path) {
    return dbReq(function (db, resolve) {
      var tx = db.transaction("files", "readwrite");
      tx.objectStore("files").delete([projectId, path]);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { resolve(false); };
    });
  }

  function idbPutFilesBatch(recs) {
    if (!recs || !recs.length) return Promise.resolve(true);
    var MAX_PER_TX = 80;
    var MAX_BYTES_PER_TX = 16 * 1024 * 1024;
    var chunks = [];
    var cur = [];
    var curBytes = 0;
    for (var i = 0; i < recs.length; i++) {
      var sz = recs[i].size || 0;
      if (cur.length && (cur.length >= MAX_PER_TX || curBytes + sz > MAX_BYTES_PER_TX)) {
        chunks.push(cur);
        cur = [];
        curBytes = 0;
      }
      cur.push(recs[i]);
      curBytes += sz;
    }
    if (cur.length) chunks.push(cur);

    var chain = Promise.resolve(true);
    chunks.forEach(function (batch) {
      chain = chain.then(function () {
        return dbReq(function (db, resolve) {
          var tx = db.transaction("files", "readwrite");
          var store = tx.objectStore("files");
          for (var j = 0; j < batch.length; j++) store.put(batch[j]);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        });
      });
    });
    return chain;
  }

  /* ---------- Project & File Operations ---------- */
  function loadActiveFiles(projectId) {
    return idbGetProjectFiles(projectId).then(function (recs) {
      // Guard against out-of-order async project switches leaking another project's files
      if (activeProjectId !== projectId) return;
      activeFiles = {};
      recs.forEach(function (r) {
        if (!r.projectId || r.projectId === projectId) {
          activeFiles[r.path] = r;
        }
      });
      if (projects[projectId]) {
        projects[projectId].fileCount = Object.keys(activeFiles).length;
      }
    });
  }

  function createProjectInternal(name, templateId, customModCpp) {
    var id = makeId("proj");
    var now = Date.now();
    var tpl = buildTemplateFiles(templateId || "showcase", name);
    var proj = {
      id: id,
      name: String(name || "Showcase Mod").trim() || "Untitled Mod",
      template: templateId || "showcase",
      activeFile: tpl.activeFile,
      openTabs: tpl.openTabs.slice(),
      folders: tpl.folders.slice(),
      fileCount: tpl.files.length,
      createdAt: now,
      updatedAt: now
    };
    projects[id] = proj;
    activeProjectId = id;
    activeFiles = {};

    var writes = [idbPutProject(proj), idbPutMeta("activeProjectId", id), idbPutMeta("initialized", true)];
    tpl.files.forEach(function (f) {
      var content = (f.path === "Mod.cpp" && typeof customModCpp === "string") ? customModCpp : f.content;
      var rec = {
        projectId: id,
        path: f.path,
        kind: f.kind,
        content: content,
        size: byteSizeOf(content, f.kind),
        updatedAt: now
      };
      activeFiles[f.path] = rec;
      writes.push(idbPutFile(rec));
    });
    return Promise.all(writes).then(function () { return proj; });
  }

  function init(showcaseCpp) {
    defaultShowcaseCpp = String(showcaseCpp || "");
    return idbGetAllProjects().then(function (list) {
      projects = {};
      list.forEach(function (p) { projects[p.id] = p; });
      if (!list.length) {
        return idbGetMeta("initialized").then(function (wasInit) {
          if (wasInit) {
            // User intentionally deleted all projects — stay empty instead of resurrecting Showcase Mod
            activeProjectId = "";
            activeFiles = {};
            return null;
          }
          var legacyDraft = null;
          try {
            if (!localStorage.getItem(MIGRATED_KEY)) {
              var raw = localStorage.getItem(LEGACY_DRAFT_KEY);
              if (raw && raw.trim() && raw !== defaultShowcaseCpp) legacyDraft = raw;
              localStorage.setItem(MIGRATED_KEY, "1");
            }
          } catch (e) {}
          return createProjectInternal("Showcase Mod", "showcase", legacyDraft);
        });
      }
      idbPutMeta("initialized", true);
      return idbGetMeta("activeProjectId").then(function (savedId) {
        var pick = (savedId && projects[savedId]) ? savedId : list.sort(function (a, b) {
          return (b.updatedAt || 0) - (a.updatedAt || 0);
        })[0].id;
        activeProjectId = pick;
        return loadActiveFiles(pick).then(function () {
          // Recover crash backup if present
          try {
            var recov = sessionStorage.getItem("azforge-recover-mod");
            if (recov !== null) {
              sessionStorage.removeItem("azforge-recover-mod");
              return writeFile("Mod.cpp", recov, "text");
            }
          } catch (e) {}
          return projects[pick];
        });
      });
    });
  }

  function getActiveProject() {
    return projects[activeProjectId] || null;
  }

  function listProjects() {
    return Object.keys(projects).map(function (id) {
      return projects[id];
    }).sort(function (a, b) {
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
  }

  function selectProject(projectId) {
    if (!projects[projectId]) return Promise.resolve(null);
    activeProjectId = projectId;
    return Promise.all([
      idbPutMeta("activeProjectId", projectId),
      loadActiveFiles(projectId)
    ]).then(function () {
      return projects[projectId];
    });
  }

  function createProject(name, templateId) {
    return createProjectInternal(name, templateId || "minimal");
  }

  function importProject(spec) {
    spec = spec || {};
    var now = Date.now();
    var id = makeId("proj");
    var cleanName = String(spec.name || "Imported Mod").trim().slice(0, 64) || "Imported Mod";
    var folderSet = { "resmod": true };
    (Array.isArray(spec.folders) ? spec.folders : []).forEach(function (d) {
      var nd = normalizePath(d);
      if (nd) {
        folderSet[nd] = true;
        allAncestorDirs(nd).forEach(function (a) { folderSet[a] = true; });
      }
    });

    var newFiles = {};
    var batchRecs = [];
    var seenLower = {};
    var rawFiles = Array.isArray(spec.files) ? spec.files : [];
    for (var i = 0; i < rawFiles.length; i++) {
      var rf = rawFiles[i];
      if (!rf) continue;
      var norm = normalizePath(rf.path);
      if (!norm) continue;
      var lower = norm.toLowerCase();
      if (seenLower[lower]) continue;
      seenLower[lower] = true;
      var kind = rf.kind === "binary" ? "binary" : "text";
      var content = rf.content;
      if (kind === "binary") {
        if (ArrayBuffer.isView(content)) {
          content = content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength);
        } else if (!(content instanceof ArrayBuffer)) {
          content = new ArrayBuffer(0);
        }
      } else {
        content = String(content == null ? "" : content);
      }
      var size = byteSizeOf(content, kind);
      if (!spec.unlimitedSize && size > MAX_UPLOAD_FILE_BYTES) continue;
      var rec = {
        projectId: id,
        path: norm,
        kind: kind,
        content: content,
        size: size,
        updatedAt: now
      };
      newFiles[norm] = rec;
      batchRecs.push(rec);
      allAncestorDirs(norm).forEach(function (a) { folderSet[a] = true; });
    }

    var keys = Object.keys(newFiles).sort(function (a, b) {
      return a.toLowerCase().localeCompare(b.toLowerCase());
    });
    if (!keys.length) {
      return Promise.reject(new Error("No valid files to import"));
    }

    var pickMain = newFiles["Mod.cpp"] ? "Mod.cpp" : null;
    if (!pickMain) {
      for (var j = 0; j < keys.length; j++) {
        if (isSourcePath(keys[j])) { pickMain = keys[j]; break; }
      }
    }
    if (!pickMain) {
      for (var k = 0; k < keys.length; k++) {
        if (newFiles[keys[k]].kind === "text") { pickMain = keys[k]; break; }
      }
    }
    if (!pickMain) pickMain = keys[0];

    var openTabs = [pickMain];
    if (newFiles["mod.json"] && pickMain !== "mod.json") openTabs.push("mod.json");

    var proj = {
      id: id,
      name: cleanName,
      template: "imported",
      folders: Object.keys(folderSet).sort(),
      openTabs: openTabs,
      activeFile: pickMain,
      fileCount: keys.length,
      createdAt: now,
      updatedAt: now
    };

    projects[id] = proj;
    activeProjectId = id;
    activeFiles = newFiles;
    return Promise.all([
      idbPutProject(proj),
      idbPutMeta("activeProjectId", id),
      idbPutMeta("initialized", true),
      idbPutFilesBatch(batchRecs)
    ]).then(function () { return proj; });
  }

  function exportSnapshot() {
    var p = getActiveProject();
    var files = Object.keys(activeFiles).sort(function (a, b) {
      return a.toLowerCase().localeCompare(b.toLowerCase());
    }).map(function (k) {
      var r = activeFiles[k];
      var bytes = r.kind === "binary"
        ? new Uint8Array(r.content instanceof ArrayBuffer ? r.content : 0)
        : textEnc.encode(String(r.content || ""));
      return {
        path: r.path,
        kind: r.kind,
        content: r.kind === "text" ? String(r.content || "") : r.content,
        bytes: bytes,
        size: bytes.byteLength
      };
    });
    return {
      project: p ? { id: p.id, name: p.name } : { id: "", name: "AzForge Mod" },
      folders: listFolders(),
      files: files
    };
  }

  function renameProject(projectId, newName) {
    var p = projects[projectId];
    var clean = String(newName || "").trim();
    if (!p || !clean) return Promise.resolve(false);
    p.name = clean.slice(0, 64);
    p.updatedAt = Date.now();
    return idbPutProject(p).then(function () { return true; });
  }

  function deleteProject(projectId) {
    if (!projects[projectId]) return Promise.resolve(null);
    delete projects[projectId];
    return idbDeleteProject(projectId).then(function () {
      var remaining = listProjects();
      if (!remaining.length) {
        activeProjectId = "";
        activeFiles = {};
        return Promise.all([
          idbPutMeta("activeProjectId", ""),
          idbPutMeta("initialized", true)
        ]).then(function () { return null; });
      }
      if (activeProjectId === projectId) {
        return selectProject(remaining[0].id);
      }
      return getActiveProject();
    });
  }

  function resetActiveToTemplate(templateId) {
    var p = getActiveProject();
    if (!p) return createProjectInternal("Showcase Mod", templateId || "showcase");
    var tpl = buildTemplateFiles(templateId || "showcase", p.name);
    var now = Date.now();
    var oldPaths = Object.keys(activeFiles);
    var ops = oldPaths.map(function (op) { return idbDeleteFile(p.id, op); });
    activeFiles = {};
    tpl.files.forEach(function (f) {
      var rec = {
        projectId: p.id,
        path: f.path,
        kind: f.kind,
        content: f.content,
        size: byteSizeOf(f.content, f.kind),
        updatedAt: now
      };
      activeFiles[f.path] = rec;
      ops.push(idbPutFile(rec));
    });
    p.template = templateId || "showcase";
    p.folders = tpl.folders.slice();
    p.openTabs = tpl.openTabs.slice();
    p.activeFile = tpl.activeFile;
    p.fileCount = tpl.files.length;
    p.updatedAt = now;
    ops.push(idbPutProject(p));
    return Promise.all(ops).then(function () { return p; });
  }

  function updateProjectMeta(patch) {
    var p = getActiveProject();
    if (!p || !patch) return Promise.resolve();
    if (Array.isArray(patch.openTabs)) p.openTabs = patch.openTabs.slice();
    if (typeof patch.activeFile === "string") p.activeFile = patch.activeFile;
    if (Array.isArray(patch.folders)) p.folders = patch.folders.slice();
    if (typeof patch.name === "string" && patch.name.trim()) p.name = patch.name.trim().slice(0, 64);
    p.fileCount = Object.keys(activeFiles).length;
    p.updatedAt = Date.now();
    return idbPutProject(p);
  }

  function listFiles() {
    return Object.keys(activeFiles).sort(function (a, b) {
      return a.toLowerCase().localeCompare(b.toLowerCase());
    }).map(function (k) {
      var r = activeFiles[k];
      return { path: r.path, kind: r.kind, size: r.size, updatedAt: r.updatedAt };
    });
  }

  function listFolders() {
    var p = getActiveProject();
    var set = {};
    ((p && p.folders) || []).forEach(function (d) {
      var n = normalizePath(d);
      if (!n) return;
      set[n] = 1;
      allAncestorDirs(n).forEach(function (a) { set[a] = 1; });
    });
    Object.keys(activeFiles).forEach(function (fp) {
      allAncestorDirs(fp).forEach(function (a) { set[a] = 1; });
    });
    return Object.keys(set).sort(function (a, b) {
      return a.toLowerCase().localeCompare(b.toLowerCase());
    });
  }

  function findCaseInsensitiveConflict(normPath, ignorePath) {
    var low = normPath.toLowerCase();
    var igLow = ignorePath ? ignorePath.toLowerCase() : "";
    var keys = Object.keys(activeFiles);
    for (var i = 0; i < keys.length; i++) {
      var kl = keys[i].toLowerCase();
      if (kl === low && kl !== igLow) return keys[i];
    }
    return null;
  }

  function getFile(path) {
    return activeFiles[path] || null;
  }

  function writeFile(rawPath, content, forceKind, expectedProjectId) {
    if (expectedProjectId && expectedProjectId !== activeProjectId) {
      return Promise.resolve(null);
    }
    var p = getActiveProject();
    var path = normalizePath(rawPath);
    if (!p || !path) return Promise.reject(new Error("Invalid file path"));
    var kind = forceKind || (isAllowedBinaryExt(path) || content instanceof ArrayBuffer || ArrayBuffer.isView(content) ? "binary" : "text");
    var payload = content;
    if (kind === "binary") {
      if (ArrayBuffer.isView(content)) {
        payload = content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength);
      }
      if (!(payload instanceof ArrayBuffer)) {
        payload = textEnc.encode(String(content || "")).buffer;
      }
      if (payload.byteLength > MAX_UPLOAD_FILE_BYTES) {
        return Promise.reject(new Error(T("Файл превышает лимит 32 MB.", "File exceeds 32 MB limit.")));
      }
    } else {
      payload = String(content == null ? "" : content);
    }

    var now = Date.now();
    var rec = {
      projectId: p.id,
      path: path,
      kind: kind,
      content: payload,
      size: byteSizeOf(payload, kind),
      updatedAt: now
    };
    activeFiles[path] = rec;
    p.folders = Array.isArray(p.folders) ? p.folders : [];
    allAncestorDirs(path).forEach(function (d) {
      if (p.folders.indexOf(d) === -1) p.folders.push(d);
    });
    p.fileCount = Object.keys(activeFiles).length;
    p.updatedAt = now;
    return Promise.all([idbPutFile(rec), idbPutProject(p)]).then(function () { return rec; });
  }

  function createFolder(rawDir) {
    var p = getActiveProject();
    var dir = normalizePath(rawDir);
    if (!p || !dir) return Promise.reject(new Error("Invalid folder path"));
    if (activeFiles[dir]) return Promise.reject(new Error("A file with that name already exists"));
    p.folders = Array.isArray(p.folders) ? p.folders : [];
    if (p.folders.indexOf(dir) === -1) p.folders.push(dir);
    allAncestorDirs(dir).forEach(function (a) {
      if (p.folders.indexOf(a) === -1) p.folders.push(a);
    });
    p.updatedAt = Date.now();
    return idbPutProject(p).then(function () { return dir; });
  }

  function renamePath(oldRaw, newRaw) {
    var p = getActiveProject();
    var oldPath = normalizePath(oldRaw);
    var newPath = normalizePath(newRaw);
    if (!p || !oldPath || !newPath) return Promise.reject(new Error("Invalid path"));
    if (oldPath === newPath) return Promise.resolve({ renamed: [] });

    var ops = [];
    var renamed = [];
    var now = Date.now();

    if (activeFiles[oldPath]) {
      if (findCaseInsensitiveConflict(newPath, oldPath)) {
        return Promise.reject(new Error(T("Файл с таким именем уже существует.", "A file with that name already exists.")));
      }
      var rec = activeFiles[oldPath];
      delete activeFiles[oldPath];
      var nextRec = {
        projectId: p.id,
        path: newPath,
        kind: rec.kind,
        content: rec.content,
        size: rec.size,
        updatedAt: now
      };
      activeFiles[newPath] = nextRec;
      ops.push(idbDeleteFile(p.id, oldPath), idbPutFile(nextRec));
      renamed.push([oldPath, newPath]);
      p.openTabs = (p.openTabs || []).map(function (t) { return t === oldPath ? newPath : t; });
      if (p.activeFile === oldPath) p.activeFile = newPath;
      allAncestorDirs(newPath).forEach(function (d) {
        if ((p.folders || []).indexOf(d) === -1) p.folders.push(d);
      });
    } else {
      // Folder rename
      if (newPath.indexOf(oldPath + "/") === 0) {
        return Promise.reject(new Error("Cannot move a folder inside itself"));
      }
      var prefix = oldPath + "/";
      var matching = Object.keys(activeFiles).filter(function (k) { return k.indexOf(prefix) === 0; });
      for (var i = 0; i < matching.length; i++) {
        var np = newPath + matching[i].slice(oldPath.length);
        if (findCaseInsensitiveConflict(np, matching[i])) {
          return Promise.reject(new Error("Target path conflict: " + np));
        }
      }
      matching.forEach(function (op) {
        var np = newPath + op.slice(oldPath.length);
        var r = activeFiles[op];
        delete activeFiles[op];
        var nr = { projectId: p.id, path: np, kind: r.kind, content: r.content, size: r.size, updatedAt: now };
        activeFiles[np] = nr;
        ops.push(idbDeleteFile(p.id, op), idbPutFile(nr));
        renamed.push([op, np]);
        p.openTabs = (p.openTabs || []).map(function (t) { return t === op ? np : t; });
        if (p.activeFile === op) p.activeFile = np;
      });
      p.folders = (p.folders || []).map(function (d) {
        if (d === oldPath) return newPath;
        if (d.indexOf(prefix) === 0) return newPath + d.slice(oldPath.length);
        return d;
      });
      if (p.folders.indexOf(newPath) === -1) p.folders.push(newPath);
    }

    p.updatedAt = now;
    ops.push(idbPutProject(p));
    return Promise.all(ops).then(function () { return { renamed: renamed }; });
  }

  function deletePath(rawTarget) {
    var p = getActiveProject();
    var target = normalizePath(rawTarget);
    if (!p || !target) return Promise.resolve({ removed: [] });
    var ops = [];
    var removed = [];

    if (activeFiles[target]) {
      delete activeFiles[target];
      ops.push(idbDeleteFile(p.id, target));
      removed.push(target);
    } else {
      var prefix = target + "/";
      Object.keys(activeFiles).forEach(function (k) {
        if (k.indexOf(prefix) === 0) {
          delete activeFiles[k];
          ops.push(idbDeleteFile(p.id, k));
          removed.push(k);
        }
      });
      p.folders = (p.folders || []).filter(function (d) {
        return d !== target && d.indexOf(prefix) !== 0;
      });
    }

    p.openTabs = (p.openTabs || []).filter(function (t) { return removed.indexOf(t) === -1; });
    if (removed.indexOf(p.activeFile) !== -1) p.activeFile = p.openTabs[0] || "welcome";
    p.fileCount = Object.keys(activeFiles).length;
    p.updatedAt = Date.now();
    ops.push(idbPutProject(p));
    return Promise.all(ops).then(function () { return { removed: removed }; });
  }

  /* ---------- Compile & MEMFS resmod/ Helpers ---------- */
  function detectSubProjectRoots() {
    var rootSet = {};
    var keys = Object.keys(activeFiles);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var r = activeFiles[k];
      if (!r || (r.projectId && r.projectId !== activeProjectId)) continue;
      var low = k.toLowerCase();
      if (low.indexOf("resmod/") === 0 || low.indexOf("/resmod/") !== -1) continue;
      var dir = parentDir(k);
      var base = low.slice(low.lastIndexOf("/") + 1);
      if (base === "mod.json" || extOf(k) === ".vcxproj") {
        rootSet[dir] = true;
      } else if (isSourcePath(k) && r.kind === "text" && /\bAmodInit\s*\(/.test(String(r.content || ""))) {
        rootSet[dir] = true;
      }
    }
    // Keep only roots that actually contain at least one compilable C/C++ source file
    var roots = Object.keys(rootSet).filter(function (rt) {
      var pref = rt ? (rt + "/") : "";
      for (var j = 0; j < keys.length; j++) {
        var fp = keys[j];
        var rec = activeFiles[fp];
        if (!rec || (rec.projectId && rec.projectId !== activeProjectId)) continue;
        if (!isSourcePath(fp) || rec.kind !== "text") continue;
        if (!rt || fp.indexOf(pref) === 0) return true;
      }
      return false;
    }).sort();
    return roots;
  }

  function isInsideOtherSubRoot(filePath, chosenRoot, allRoots) {
    for (var i = 0; i < allRoots.length; i++) {
      var other = allRoots[i];
      if (other === chosenRoot || !other) continue;
      if (chosenRoot && other.indexOf(chosenRoot + "/") !== 0) continue;
      if (filePath.indexOf(other + "/") === 0) return true;
    }
    return false;
  }

  function getCompileScope(activeFilePath, liveContentGetter) {
    var allCompile = Object.keys(activeFiles).filter(function (k) {
      var r = activeFiles[k];
      return r && (!r.projectId || r.projectId === activeProjectId) && isCompilePath(k) && r.kind === "text";
    }).sort();

    var roots = detectSubProjectRoots();
    var chosen = "";
    var useMulti = roots.length >= 2;
    if (useMulti) {
      var af = (typeof activeFilePath === "string" && activeFilePath !== "welcome") ? activeFilePath : "";
      var best = null;
      for (var i = 0; i < roots.length; i++) {
        var rt = roots[i];
        var matches = rt === ""
          ? !!af
          : (af === rt || af.indexOf(rt + "/") === 0);
        if (matches && (best === null || rt.length > best.length)) best = rt;
      }
      if (best === null) best = roots[0];
      chosen = best;
    }

    var prefix = chosen ? (chosen + "/") : "";
    var scoped = [];
    for (var j = 0; j < allCompile.length; j++) {
      var p = allCompile[j];
      if (useMulti) {
        if (chosen && p.indexOf(prefix) !== 0) continue;
        if (isInsideOtherSubRoot(p, chosen, roots)) continue;
      }
      var rel = (prefix && p.indexOf(prefix) === 0) ? p.slice(prefix.length) : p;
      var txt = (typeof liveContentGetter === "function")
        ? liveContentGetter(p, String(activeFiles[p].content || ""))
        : String(activeFiles[p].content || "");
      scoped.push({ path: rel, fullPath: p, content: txt });
    }
    return {
      projectId: activeProjectId,
      subRoot: chosen,
      prefix: prefix,
      files: scoped
    };
  }

  function getCompileFiles() {
    return getCompileScope("").files.map(function (f) {
      return { path: f.fullPath, content: f.content };
    });
  }

  function getHeaderPaths() {
    return Object.keys(activeFiles).filter(function (k) {
      var r = activeFiles[k];
      return r && (!r.projectId || r.projectId === activeProjectId) && isHeaderPath(k);
    }).sort();
  }

  function getResmodFiles(scopePrefix) {
    var pref = (scopePrefix ? String(scopePrefix).toLowerCase() : "") + "resmod/";
    var out = [];
    Object.keys(activeFiles).sort().forEach(function (k) {
      var rec = activeFiles[k];
      if (!rec || (rec.projectId && rec.projectId !== activeProjectId)) return;
      var low = k.toLowerCase();
      if (low.indexOf(pref) !== 0) return;
      var rel = low.slice(pref.length);
      if (!rel) return;
      var bytes = rec.kind === "binary"
        ? new Uint8Array(rec.content instanceof ArrayBuffer ? rec.content : 0)
        : textEnc.encode(String(rec.content || ""));
      out.push({ path: k, relPath: rel, kind: rec.kind, bytes: bytes, size: bytes.byteLength });
    });
    return out;
  }

  function rmTreeMemfs(FS, dir) {
    try {
      var st = FS.analyzePath(dir);
      if (!st.exists) return;
      var names = FS.readdir(dir);
      for (var i = 0; i < names.length; i++) {
        var name = names[i];
        if (name === "." || name === "..") continue;
        var child = dir + "/" + name;
        var mode = FS.stat(child).mode;
        if (FS.isDir(mode)) {
          rmTreeMemfs(FS, child);
        } else {
          FS.unlink(child);
        }
      }
      FS.rmdir(dir);
    } catch (e) {}
  }

  function ensureMemfsDir(FS, dir) {
    var parts = dir.split("/").filter(Boolean);
    var cur = "";
    for (var i = 0; i < parts.length; i++) {
      cur += "/" + parts[i];
      try {
        if (!FS.analyzePath(cur).exists) FS.mkdir(cur);
      } catch (e) {}
    }
  }

  function clearResmodFromMemfs(FS) {
    if (!FS) return;
    rmTreeMemfs(FS, "/mod_files");
  }

  function mountResmodToMemfs(FS, scopePrefix) {
    if (!FS) return 0;
    clearResmodFromMemfs(FS);
    var items = getResmodFiles(scopePrefix);
    if (!items.length && scopePrefix) items = getResmodFiles("");
    if (!items.length) return 0;
    ensureMemfsDir(FS, "/mod_files");
    var mounted = 0;
    items.forEach(function (it) {
      if (!it.bytes || it.bytes.byteLength === 0) return;
      var full = "/mod_files/" + it.relPath;
      var slash = full.lastIndexOf("/");
      if (slash > 0) ensureMemfsDir(FS, full.slice(0, slash));
      FS.writeFile(full, it.bytes);
      mounted++;
    });
    return mounted;
  }

  /* ---------- mod.json Validator (matches src/Mods/ModManifest.cpp) ---------- */
  function findJsonKeyLine(text, key) {
    var lines = String(text || "").split(/\r?\n/);
    var rx = new RegExp('"' + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '"\\s*:');
    for (var i = 0; i < lines.length; i++) {
      var m = rx.exec(lines[i]);
      if (m) return { line: i + 1, col: m.index + 1 };
    }
    return { line: 1, col: 1 };
  }

  function validateModJson(text) {
    var diags = [];
    var doc;
    try {
      doc = JSON.parse(String(text || ""));
    } catch (e) {
      var msg = (e && e.message) ? e.message : "Invalid JSON";
      var line = 1, col = 1;
      var pm = msg.match(/position\s+(\d+)/i);
      if (pm) {
        var pos = Math.min(text.length, parseInt(pm[1], 10) || 0);
        var before = text.slice(0, pos);
        var ls = before.split(/\r?\n/);
        line = ls.length;
        col = ls[ls.length - 1].length + 1;
      }
      return [{ file: "mod.json", line: line, col: col, level: "error", message: "mod.json: " + msg }];
    }
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
      return [{ file: "mod.json", line: 1, col: 1, level: "error", message: "mod.json root must be a JSON object" }];
    }

    function addErr(key, message) {
      var loc = findJsonKeyLine(text, key);
      diags.push({ file: "mod.json", line: loc.line, col: loc.col, level: "error", message: "mod.json: " + message });
    }
    ["id", "name", "version"].forEach(function (k) {
      if (!(k in doc)) addErr(k, "'" + k + "' is missing");
      else if (typeof doc[k] !== "string") addErr(k, "'" + k + "' must be a string");
      else if (!doc[k].trim()) addErr(k, "'" + k + "' must not be empty");
    });
    if (typeof doc.id === "string" && doc.id.length > 0 && !/^[a-z0-9._-]+$/.test(doc.id)) {
      addErr("id", "'id' accepts only lowercase letters, digits, '.', '_' and '-'");
    }
    if (!("api_version" in doc)) {
      addErr("api_version", "'api_version' is missing (expected integer 1)");
    } else if (typeof doc.api_version !== "number" || Math.floor(doc.api_version) !== doc.api_version) {
      addErr("api_version", "'api_version' must be a whole number");
    } else if (doc.api_version !== 1) {
      addErr("api_version", "unsupported 'api_version' " + doc.api_version + " (loader provides 1)");
    }
    ["author", "description", "game_version", "entry", "icon"].forEach(function (k) {
      if (k in doc && typeof doc[k] !== "string") addErr(k, "'" + k + "' must be a string");
    });
    ["load_after", "conflicts", "requires", "capabilities"].forEach(function (k) {
      if (!(k in doc)) return;
      if (!Array.isArray(doc[k])) {
        addErr(k, "'" + k + "' must be an array of strings");
      } else if (doc[k].some(function (v) { return typeof v !== "string" || !v; })) {
        addErr(k, "'" + k + "' must contain non-empty strings");
      }
    });
    return diags;
  }

  function declaresCapability(cap) {
    var rec = activeFiles["mod.json"];
    if (!rec || rec.kind !== "text") return false;
    try {
      var doc = JSON.parse(String(rec.content || ""));
      if (!doc || !Array.isArray(doc.capabilities)) return false;
      var want = String(cap || "").toLowerCase();
      return doc.capabilities.some(function (v) { return typeof v === "string" && v.toLowerCase() === want; });
    } catch (e) {
      return false;
    }
  }

  function hasUserChanges() {
    var list = listProjects();
    if (list.length > 1) return true;
    var files = Object.keys(activeFiles);
    if (files.length !== 2) return true;
    var mod = activeFiles["Mod.cpp"];
    if (!mod || mod.content !== defaultShowcaseCpp) return true;
    return false;
  }

  window.AzIdeFs = {
    init: init,
    listProjects: listProjects,
    getActiveProject: getActiveProject,
    selectProject: selectProject,
    createProject: createProject,
    importProject: importProject,
    exportSnapshot: exportSnapshot,
    renameProject: renameProject,
    deleteProject: deleteProject,
    resetActiveToTemplate: resetActiveToTemplate,
    updateProjectMeta: updateProjectMeta,
    listFiles: listFiles,
    listFolders: listFolders,
    getFile: getFile,
    writeFile: writeFile,
    createFolder: createFolder,
    renamePath: renamePath,
    deletePath: deletePath,
    getCompileFiles: getCompileFiles,
    getCompileScope: getCompileScope,
    getHeaderPaths: getHeaderPaths,
    getResmodFiles: getResmodFiles,
    mountResmodToMemfs: mountResmodToMemfs,
    clearResmodFromMemfs: clearResmodFromMemfs,
    validateModJson: validateModJson,
    declaresCapability: declaresCapability,
    normalizePath: normalizePath,
    isTextPath: isTextPath,
    isSkippedBinaryExt: isSkippedBinaryExt,
    isAllowedBinaryExt: isAllowedBinaryExt,
    isBinaryBytes: isBinaryBytes,
    classifyFileBytes: classifyFileBytes,
    isCompilePath: isCompilePath,
    isSourcePath: isSourcePath,
    isHeaderPath: isHeaderPath,
    hasUserChanges: hasUserChanges,
    formatBytes: formatBytes,
    extOf: extOf
  };
})();
