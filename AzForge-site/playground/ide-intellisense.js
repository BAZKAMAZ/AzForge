/* AzForge Web IDE — Offline C++ / ForgeApi IntelliSense for Monaco Editor.
 * C++ namespaces, inline wrappers, overloads & helper classes come STRICTLY from
 * window.AZFORGE_CPP_INDEX (auto-generated from sdk/include/*.h by gen_sdk_cpp_index.py)
 * — ZERO invented symbols. C ABI structs/enums/defines and localized RU/EN descriptions
 * are lazy-loaded from ../docs/js/data.js and desc-{ru|en}-1..3.js. */
(function () {
  "use strict";

  var STD_HEADERS = [
    "assert.h", "ctype.h", "errno.h", "float.h", "inttypes.h", "limits.h", "math.h",
    "stdarg.h", "stdbool.h", "stddef.h", "stdint.h", "stdio.h", "stdlib.h", "string.h", "time.h",
    "algorithm", "array", "bitset", "cassert", "cctype", "cfloat", "chrono", "climits", "cmath",
    "cstdarg", "cstddef", "cstdint", "cstdio", "cstdlib", "cstring", "ctime", "deque", "functional",
    "initializer_list", "limits", "list", "map", "memory", "new", "numeric", "optional", "queue",
    "random", "set", "span", "sstream", "stack", "string", "string_view", "tuple", "type_traits",
    "unordered_map", "unordered_set", "utility", "variant", "vector"
  ];

  var docsLoadPromise = null;
  var cIndex = null;
  var cppLookup = null;
  var registered = false;

  function loadScript(src) {
    return new Promise(function (resolve) {
      var s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = function () { resolve(true); };
      s.onerror = function () { resolve(false); };
      document.head.appendChild(s);
    });
  }

  function currentLang() {
    return (window.AF && window.AF.lang === "ru") ? "ru" : "en";
  }

  function getDescDict() {
    return currentLang() === "ru" ? (window.AZFORGE_RU || {}) : (window.AZFORGE_EN || {});
  }

  function pickDoc(key, fallback) {
    var dict = getDescDict();
    if (key && typeof dict[key] === "string" && dict[key].trim()) return dict[key].trim();
    return (fallback || "").trim();
  }

  function formatCppArgs(args) {
    return (args || []).map(function (a) {
      var s = a.n ? (a.t + " " + a.n) : a.t;
      if (a.d) s += " = " + a.d;
      return s;
    }).join(", ");
  }

  function formatCArgs(args) {
    return (args || []).map(function (a) {
      return a.name ? (a.type + " " + a.name) : a.type;
    }).join(", ");
  }

  function buildCppSnippet(name, args) {
    if (!args || !args.length) return name + "()$0";
    // Include required args in snippet; optional args with defaults stay visible in SignatureHelp
    var req = args.filter(function (a) { return !a.d && a.t !== "..."; });
    if (!req.length) return name + "($0)";
    var parts = req.map(function (a, i) {
      var lbl = (a.n || ("arg" + (i + 1))).replace(/[\\}$]/g, "");
      return "${" + (i + 1) + ":" + lbl + "}";
    });
    return name + "(" + parts.join(", ") + ")$0";
  }

  function buildCppLookup() {
    if (cppLookup) return cppLookup;
    var raw = window.AZFORGE_CPP_INDEX;
    if (!raw) return null;

    var rootByName = {};
    (raw.root || []).forEach(function (fn) {
      (rootByName[fn.n] = rootByName[fn.n] || []).push(fn);
    });

    var nsByName = {};
    var classesByNs = {};
    var classesByShort = {};
    Object.keys(raw.classes || {}).forEach(function (qual) {
      var cl = raw.classes[qual];
      (classesByNs[cl.ns] = classesByNs[cl.ns] || []).push(cl);
      classesByShort[cl.n] = classesByShort[cl.n] || cl;
    });

    Object.keys(raw.namespaces || {}).forEach(function (ns) {
      var info = raw.namespaces[ns];
      var byName = {};
      (info.f || []).forEach(function (fn) {
        (byName[fn.n] = byName[fn.n] || []).push(fn);
      });
      nsByName[ns] = {
        name: ns,
        header: info.h,
        table: info.t,
        fns: info.f || [],
        byName: byName,
        classes: classesByNs["Amod::" + ns] || []
      };
    });

    cppLookup = {
      headers: raw.headers || [],
      root: raw.root || [],
      rootByName: rootByName,
      namespaces: nsByName,
      classes: raw.classes || {},
      classesByShort: classesByShort
    };
    return cppLookup;
  }

  function buildCIndex() {
    var data = window.AZFORGE_DATA;
    if (!data || !data.headers) return null;

    var out = {
      structs: {},
      symbols: {},
      globals: []
    };

    Object.keys(data.headers).forEach(function (hdrName) {
      var h = data.headers[hdrName];
      (h.defines || []).forEach(function (d) {
        var e = { kind: "define", name: d.name, value: d.value || "", header: hdrName, key: "def:" + d.name, comment: d.comment || "" };
        out.globals.push(e);
        out.symbols[d.name] = e;
      });
      (h.enums || []).forEach(function (en) {
        var ee = { kind: "enum", name: en.name, header: hdrName, key: "enum:" + en.name, comment: en.comment || "", members: en.members || [] };
        out.globals.push(ee);
        out.symbols[en.name] = ee;
        (en.members || []).forEach(function (m) {
          var me = { kind: "enumMember", name: m.name, enumName: en.name, value: m.value || "", header: hdrName, key: "member:" + m.name, comment: m.comment || "" };
          out.globals.push(me);
          out.symbols[m.name] = me;
        });
      });
      (h.callbacks || []).forEach(function (cb) {
        var ce = { kind: "callback", name: cb.name, ret: cb.ret || "void", args: cb.args || [], header: hdrName, key: "cb:" + cb.name, comment: cb.comment || "" };
        out.globals.push(ce);
        out.symbols[cb.name] = ce;
      });
      (h.typedefs || []).forEach(function (td) {
        var te = { kind: "typedef", name: td.name, type: td.type || "", header: hdrName, key: "typedef:" + td.name, comment: td.comment || "" };
        out.globals.push(te);
        out.symbols[td.name] = te;
      });
      (h.structs || []).forEach(function (st) {
        var fields = (st.fields || []).map(function (f) {
          return {
            kind: f.kind || "field",
            name: f.name,
            type: f.type || "",
            ret: f.ret || "void",
            args: f.args || [],
            key: st.name + "." + f.name,
            comment: f.comment || ""
          };
        });
        var se = { kind: "struct", name: st.name, isTable: !!st.isTable, header: hdrName, key: "struct:" + st.name, comment: st.comment || "", fields: fields };
        out.structs[st.name] = se;
        out.globals.push(se);
        out.symbols[st.name] = se;
      });
    });

    return out;
  }

  function ensureDocsLoaded() {
    buildCppLookup();
    if (cIndex) return Promise.resolve(cIndex);
    if (docsLoadPromise) return docsLoadPromise;
    var lang = currentLang();
    // Load data.js and desc-{lang}-1.js BEFORE parts 2 & 3 so the shared description map exists first.
    docsLoadPromise = Promise.all([
      loadScript("../docs/js/data.js"),
      loadScript("../docs/js/desc-" + lang + "-1.js")
    ]).then(function () {
      return Promise.all([
        loadScript("../docs/js/desc-" + lang + "-2.js"),
        loadScript("../docs/js/desc-" + lang + "-3.js")
      ]);
    }).then(function () {
      cIndex = buildCIndex();
      return cIndex;
    }).catch(function () {
      return null;
    });
    return docsLoadPromise;
  }

  function cppFnDoc(fn) {
    return pickDoc(fn.dk || "", fn.c || "");
  }

  function resolveCppReturnClass(retType, nsName) {
    var cpp = buildCppLookup();
    if (!cpp || !retType) return null;
    var clean = retType.replace(/\bconst\b|[&*]/g, "").trim();
    if (cpp.classes[clean]) return cpp.classes[clean];
    if (nsName && cpp.classes["Amod::" + nsName + "::" + clean]) return cpp.classes["Amod::" + nsName + "::" + clean];
    if (cpp.classes["Amod::" + clean]) return cpp.classes["Amod::" + clean];
    if (cpp.classesByShort[clean]) return cpp.classesByShort[clean];
    return null;
  }

  function inferMemberTarget(model, expr) {
    var cpp = buildCppLookup();
    if (!expr) return null;

    // 1. Direct chained call: Amod::Menu::Find(...). or Menu::Find(...).
    var callM = expr.match(/(?:Amod::)?([A-Z][A-Za-z0-9_]*)::([A-Za-z_][A-Za-z0-9_]*)\s*\([^()]*\)$/);
    if (callM && cpp && cpp.namespaces[callM[1]]) {
      var ovs = cpp.namespaces[callM[1]].byName[callM[2]];
      if (ovs && ovs.length) {
        var rc = resolveCppReturnClass(ovs[0].r, callM[1]);
        if (rc) return { kind: "cppClass", cls: rc };
      }
    }

    // 2. Chained C ABI table: api->objectsMenu->
    var chainM = expr.match(/\b([A-Za-z_][A-Za-z0-9_]*)\s*->\s*([A-Za-z_][A-Za-z0-9_]*)$/);
    if (chainM && cIndex) {
      var base = inferMemberTarget(model, chainM[1]);
      if (base && base.kind === "cStruct") {
        for (var i = 0; i < base.st.fields.length; i++) {
          var f = base.st.fields[i];
          if (f.name === chainM[2]) {
            var ft = f.type.replace(/\bconst\b|\*/g, "").trim();
            if (cIndex.structs[ft]) return { kind: "cStruct", st: cIndex.structs[ft] };
          }
        }
      }
    }

    // 3. Simple identifier lookup in current file
    var idM = expr.match(/([A-Za-z_][A-Za-z0-9_]*)$/);
    if (!idM) return null;
    var varName = idM[1];
    var esc = varName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    var text = model.getValue();

    // C ABI struct variable: const AmodModelDrawInfo* info / AmodPlayer player
    if (cIndex) {
      var rxC = new RegExp("\\b(?:const\\s+)?(Amod[A-Za-z0-9_]+|Azm[A-Za-z0-9_]+)\\s*(?:\\*|&)?\\s*(?:const\\s+)?\\b" + esc + "\\b");
      var mc = rxC.exec(text);
      if (mc && cIndex.structs[mc[1]]) return { kind: "cStruct", st: cIndex.structs[mc[1]] };
    }

    // C++ wrapper class variable: Amod::Menu::Element el / Menu::Element slider
    if (cpp) {
      var rxCpp = new RegExp("\\b(?:const\\s+)?(?:Amod::)?([A-Z][A-Za-z0-9_]*)::([A-Z][A-Za-z0-9_]*)\\s*(?:\\*|&)?\\s*(?:const\\s+)?\\b" + esc + "\\b");
      var mp = rxCpp.exec(text);
      if (mp && cpp.classes["Amod::" + mp[1] + "::" + mp[2]]) {
        return { kind: "cppClass", cls: cpp.classes["Amod::" + mp[1] + "::" + mp[2]] };
      }
    }

    // `auto x = Amod::Sub::Fn(...)`
    var rxAuto = new RegExp("\\bauto\\s*(?:\\*|&)?\\s*(?:const\\s+)?\\b" + esc + "\\s*=\\s*(?:Amod::)?([A-Z][A-Za-z0-9_]*)::([A-Za-z_][A-Za-z0-9_]*)\\s*\\(");
    var ma = rxAuto.exec(text);
    if (ma && cpp && cpp.namespaces[ma[1]]) {
      var aovs = cpp.namespaces[ma[1]].byName[ma[2]];
      if (aovs && aovs.length) {
        var arc = resolveCppReturnClass(aovs[0].r, ma[1]);
        if (arc) return { kind: "cppClass", cls: arc };
      }
    }
    return null;
  }

  function hasUsingAmod(model) {
    return /\busing\s+namespace\s+Amod\s*;/.test(model.getValue());
  }

  function makeNsSuggestions(monaco, nsObj, range) {
    var CK = monaco.languages.CompletionItemKind;
    var Rule = monaco.languages.CompletionItemInsertTextRule;
    var items = [];
    var seen = {};
    nsObj.fns.forEach(function (fn) {
      var ovs = nsObj.byName[fn.n] || [fn];
      if (seen[fn.n]) return;
      seen[fn.n] = true;
      var extra = ovs.length > 1 ? ("  (+" + (ovs.length - 1) + (currentLang() === "ru" ? " перегр.)" : " overload" + (ovs.length > 2 ? "s" : "") + ")")) : "";
      var docParts = [];
      if (ovs.length > 1) {
        docParts.push("```cpp\n" + ovs.map(function (o) {
          return o.r + " Amod::" + nsObj.name + "::" + o.n + "(" + formatCppArgs(o.a) + ");";
        }).join("\n") + "\n```");
      }
      var d = cppFnDoc(ovs[0]);
      if (d) docParts.push(d);
      docParts.push("*" + nsObj.header + "*");
      items.push({
        label: fn.n,
        kind: CK.Function,
        detail: ovs[0].r + " " + fn.n + "(" + formatCppArgs(ovs[0].a) + ")" + extra,
        documentation: { value: docParts.join("\n\n") },
        insertText: buildCppSnippet(fn.n, ovs[0].a),
        insertTextRules: Rule.InsertAsSnippet,
        sortText: "0_" + fn.n,
        range: range
      });
    });
    nsObj.classes.forEach(function (cl) {
      items.push({
        label: cl.n,
        kind: CK.Class,
        detail: "class Amod::" + nsObj.name + "::" + cl.n + " (" + cl.m.length + " members)",
        documentation: { value: (cl.c ? (cl.c + "\n\n") : "") + "*" + cl.h + "*" },
        insertText: cl.n,
        sortText: "1_" + cl.n,
        range: range
      });
    });
    return items;
  }

  function register(monaco) {
    if (registered || !monaco) return;
    registered = true;
    buildCppLookup();
    ensureDocsLoaded();

    var CK = monaco.languages.CompletionItemKind;
    var Rule = monaco.languages.CompletionItemInsertTextRule;

    monaco.languages.registerCompletionItemProvider("cpp", {
      triggerCharacters: [":", ".", ">", "<", "\""],
      provideCompletionItems: function (model, position) {
        var cpp = buildCppLookup();
        var line = model.getLineContent(position.lineNumber);
        var before = line.slice(0, position.column - 1);
        var word = model.getWordUntilPosition(position);
        var range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn
        };

        // Ignore a SINGLE trailing ':' so typing 'Amod:' does not pop up a stale widget
        // that blocks the real 'Amod::' completion on the second colon!
        if (/(?:^|[^:]):$/.test(before)) {
          return { suggestions: [], incomplete: true };
        }
        // Ignore bare '>' when not part of '->'
        if (/(?:^|[^-])>$/.test(before)) {
          return { suggestions: [], incomplete: true };
        }

        // 1. #include <...>
        var incM = before.match(/^\s*#\s*include\s*<([^>]*)$/);
        if (incM) {
          var incRange = {
            startLineNumber: position.lineNumber,
            endLineNumber: position.lineNumber,
            startColumn: position.column - incM[1].length,
            endColumn: position.column
          };
          var hdrItems = [];
          (cpp ? cpp.headers : []).forEach(function (h) {
            hdrItems.push({
              label: h,
              kind: CK.File,
              detail: "AzForge SDK",
              documentation: { value: pickDoc("hdr:" + h, "") },
              insertText: h + ">",
              sortText: "0_" + h,
              range: incRange
            });
          });
          STD_HEADERS.forEach(function (h) {
            hdrItems.push({
              label: h,
              kind: CK.File,
              detail: "C/C++ standard header",
              insertText: h + ">",
              sortText: "1_" + h,
              range: incRange
            });
          });
          hdrItems.push({
            label: "windows.h",
            kind: CK.File,
            detail: currentLang() === "ru" ? "Playground MEMFS compat-шим" : "Playground MEMFS compat shim",
            insertText: "windows.h>",
            sortText: "1_windows.h",
            range: incRange
          });
          hdrItems.push({
            label: "sapi.h",
            kind: CK.File,
            detail: currentLang() === "ru" ? "Playground SAPI no-op заглушка" : "Playground SAPI no-op stub",
            insertText: "sapi.h>",
            sortText: "1_sapi.h",
            range: incRange
          });
          return { suggestions: hdrItems };
        }

        // 1b. #include "..." — local project headers (.h/.hpp/.hh/.inl) + SDK headers
        var qIncM = before.match(/^\s*#\s*include\s*"([^"]*)$/);
        if (qIncM) {
          var qRange = {
            startLineNumber: position.lineNumber,
            endLineNumber: position.lineNumber,
            startColumn: position.column - qIncM[1].length,
            endColumn: position.column
          };
          var qItems = [];
          var localHdrs = (window.AzIdeFs && window.AzIdeFs.getHeaderPaths) ? window.AzIdeFs.getHeaderPaths() : [];
          var curPath = (model.uri && model.uri.path) ? model.uri.path.replace(/^\/+/, "") : "";
          var curDir = curPath.indexOf("/") >= 0 ? curPath.slice(0, curPath.lastIndexOf("/") + 1) : "";
          var added = {};
          localHdrs.forEach(function (hp) {
            if (hp === curPath) return;
            var rel = (curDir && hp.indexOf(curDir) === 0) ? hp.slice(curDir.length) : hp;
            [rel, hp].forEach(function (cand, idx) {
              if (added[cand]) return;
              added[cand] = 1;
              qItems.push({
                label: cand,
                kind: CK.File,
                detail: currentLang() === "ru" ? "Файл проекта" : "Project header",
                insertText: cand + "\"",
                sortText: (idx === 0 ? "0_" : "1_") + cand,
                range: qRange
              });
            });
          });
          (cpp ? cpp.headers : []).forEach(function (h) {
            if (added[h]) return;
            qItems.push({
              label: h,
              kind: CK.File,
              detail: "AzForge SDK",
              documentation: { value: pickDoc("hdr:" + h, "") },
              insertText: h + "\"",
              sortText: "2_" + h,
              range: qRange
            });
          });
          return { suggestions: qItems };
        }

        // 2. Amod::<Sub>::<fn or class>
        var subM = before.match(/\bAmod::([A-Za-z_][A-Za-z0-9_]*)::([A-Za-z0-9_]*)$/);
        if (subM && cpp && cpp.namespaces[subM[1]]) {
          return { suggestions: makeNsSuggestions(monaco, cpp.namespaces[subM[1]], range) };
        }

        // 3. Amod:: (real namespaces + real root inline functions from ForgeApi.h / ForgeTypes.h)
        var rootM = before.match(/\bAmod::([A-Za-z0-9_]*)$/);
        if (rootM && cpp) {
          var rootSug = [];
          Object.keys(cpp.namespaces).sort().forEach(function (ns) {
            var n = cpp.namespaces[ns];
            var uniq = Object.keys(n.byName).length;
            rootSug.push({
              label: ns,
              kind: CK.Module,
              detail: "namespace Amod::" + ns + " (" + uniq + " fn)",
              documentation: { value: pickDoc("hdr:" + n.header, n.header) },
              insertText: ns + "::",
              command: { id: "editor.action.triggerSuggest", title: "Suggest" },
              sortText: "0_" + ns,
              range: range
            });
          });
          Object.keys(cpp.rootByName).forEach(function (name) {
            var ovs = cpp.rootByName[name];
            var f0 = ovs[0];
            var extra = ovs.length > 1 ? ("  (+" + (ovs.length - 1) + ")") : "";
            var docParts = [];
            if (ovs.length > 1) {
              docParts.push("```cpp\n" + ovs.map(function (o) {
                return o.r + " Amod::" + o.n + "(" + formatCppArgs(o.a) + ");";
              }).join("\n") + "\n```");
            }
            var d = cppFnDoc(f0);
            if (d) docParts.push(d);
            docParts.push("*" + f0.h + "*");
            rootSug.push({
              label: name,
              kind: CK.Function,
              detail: f0.r + " Amod::" + name + "(" + formatCppArgs(f0.a) + ")" + extra,
              documentation: { value: docParts.join("\n\n") },
              insertText: buildCppSnippet(name, f0.a),
              insertTextRules: Rule.InsertAsSnippet,
              sortText: "1_" + name,
              range: range
            });
          });
          return { suggestions: rootSug };
        }

        // 4. Bare <Sub>:: (e.g. Menu::, Mmd::, Camera:: with `using namespace Amod;`)
        var bareNsM = before.match(/(?:^|[^A-Za-z0-9_:])([A-Z][A-Za-z0-9_]*)::([A-Za-z0-9_]*)$/);
        if (bareNsM && cpp && cpp.namespaces[bareNsM[1]]) {
          return { suggestions: makeNsSuggestions(monaco, cpp.namespaces[bareNsM[1]], range) };
        }

        // 5. Member access: expr. or expr->
        var memM = before.match(/([A-Za-z0-9_:()\[\]"'\s,->]+?)\s*(?:\.|->)\s*([A-Za-z0-9_]*)$/);
        if (memM) {
          var lhs = memM[1].trim();
          // Don't swallow previous statement or assignment
          var sep = Math.max(lhs.lastIndexOf(";"), lhs.lastIndexOf("="), lhs.lastIndexOf("{"), lhs.lastIndexOf("!"));
          if (sep >= 0) lhs = lhs.slice(sep + 1).trim();
          var target = inferMemberTarget(model, lhs);
          if (target && target.kind === "cppClass") {
            return {
              suggestions: target.cls.m.map(function (m) {
                var isFn = m.k === "fn";
                return {
                  label: m.n,
                  kind: isFn ? CK.Method : CK.Field,
                  detail: isFn ? (m.r + " " + m.n + "(" + formatCppArgs(m.a) + ")") : m.t,
                  documentation: { value: pickDoc(m.dk || "", m.c || "") },
                  insertText: isFn ? buildCppSnippet(m.n, m.a) : m.n,
                  insertTextRules: isFn ? Rule.InsertAsSnippet : undefined,
                  range: range
                };
              })
            };
          }
          if (target && target.kind === "cStruct") {
            return {
              suggestions: target.st.fields.map(function (f) {
                var isFn = f.kind === "fn";
                return {
                  label: f.name,
                  kind: isFn ? CK.Method : CK.Field,
                  detail: isFn ? (f.ret + " " + f.name + "(" + formatCArgs(f.args) + ")") : f.type,
                  documentation: { value: pickDoc(f.key, f.comment) },
                  insertText: isFn ? (f.name + "($0)") : f.name,
                  insertTextRules: isFn ? Rule.InsertAsSnippet : undefined,
                  range: range
                };
              })
            };
          }
          return { suggestions: [] };
        }

        // 6. General scope (works identically at column 1 or any indentation level!)
        var out = [];
        var isRu = currentLang() === "ru";

        var snippets = [
          {
            label: "amod_init",
            detail: isRu ? "Сниппет: каркас AzForge-мода" : "Snippet: AzForge mod skeleton",
            insertText: [
              "#include <ForgeApi.h>",
              "",
              "AMOD_EXPORT int __cdecl AmodInit(const AmodApi* api)",
              "{",
              "    if (!Amod::Attach(api)) return AMOD_ERROR_API_VERSION;",
              "    Amod::Log(AMOD_LOG_INFO, \"${1:Mod initialized.}\");",
              "    $0",
              "    return AMOD_OK;",
              "}",
              "",
              "AMOD_EXPORT void __cdecl AmodShutdown(void)",
              "{",
              "}"
            ].join("\n")
          },
          {
            label: "amod_update",
            detail: isRu ? "Сниппет: покадровый AmodUpdate" : "Snippet: per-frame AmodUpdate",
            insertText: [
              "AMOD_EXPORT void __cdecl AmodUpdate(const AmodFrame* frame)",
              "{",
              "    const float dt = frame ? frame->delta : 0.0f;",
              "    $0",
              "}"
            ].join("\n")
          },
          {
            label: "amod_menu_hook",
            detail: isRu ? "Сниппет: подписка на AMOD_MENU_LOADED" : "Snippet: AMOD_MENU_LOADED handler",
            insertText: [
              "static void __cdecl OnMenuLoaded(AmodMenuEvent, void* data, void*)",
              "{",
              "    const auto* info = static_cast<const AmodMenuLoaded*>(data);",
              "    if (!info || strcmp(info->menuId, \"${1:IDM_MAIN_MENU}\") != 0) return;",
              "    $0",
              "}"
            ].join("\n")
          },
          {
            label: "amod_cmd",
            detail: isRu ? "Сниппет: консольная команда" : "Snippet: console command handler",
            insertText: [
              "static void __cdecl ${1:MyCommand}(int argc, const char** argv, void*)",
              "{",
              "    (void)argc; (void)argv;",
              "    Amod::Console::Printf(\"${2:ok}\\n\");",
              "    $0",
              "}"
            ].join("\n")
          }
        ];

        snippets.forEach(function (sn) {
          out.push({
            label: sn.label,
            kind: CK.Snippet,
            detail: sn.detail,
            insertText: sn.insertText,
            insertTextRules: Rule.InsertAsSnippet,
            sortText: "0_" + sn.label,
            range: range
          });
        });

        out.push({
          label: "Amod",
          kind: CK.Module,
          detail: "namespace Amod (AzForge C++ SDK)",
          insertText: "Amod::",
          command: { id: "editor.action.triggerSuggest", title: "Suggest" },
          sortText: "0_Amod",
          range: range
        });

        if (cpp && hasUsingAmod(model)) {
          Object.keys(cpp.namespaces).forEach(function (ns) {
            var n = cpp.namespaces[ns];
            out.push({
              label: ns,
              kind: CK.Module,
              detail: "Amod::" + ns,
              documentation: { value: pickDoc("hdr:" + n.header, n.header) },
              insertText: ns + "::",
              command: { id: "editor.action.triggerSuggest", title: "Suggest" },
              sortText: "0_" + ns,
              range: range
            });
          });
        }

        // Always include all C ABI structs, enums, enum members, defines & callbacks
        // (and mark incomplete:true while docs are still loading so Monaco never caches an empty set)
        if (cIndex) {
          cIndex.globals.forEach(function (g) {
            var kind = CK.Constant;
            var detail = g.header;
            if (g.kind === "struct") { kind = CK.Struct; detail = "struct " + g.name + " — " + g.header; }
            else if (g.kind === "enum") { kind = CK.Enum; detail = "enum " + g.name + " — " + g.header; }
            else if (g.kind === "enumMember") { kind = CK.EnumMember; detail = g.enumName + " = " + g.value; }
            else if (g.kind === "define") { kind = CK.Constant; detail = g.value ? ("#define " + g.name + " " + g.value) : g.header; }
            else if (g.kind === "callback") { kind = CK.Interface; detail = g.ret + " (*" + g.name + ")(" + formatCArgs(g.args) + ")"; }
            else if (g.kind === "typedef") { kind = CK.TypeParameter; detail = "typedef " + g.type; }
            out.push({
              label: g.name,
              kind: kind,
              detail: detail,
              documentation: { value: pickDoc(g.key, g.comment) },
              insertText: g.name,
              sortText: "2_" + g.name,
              range: range
            });
          });
        }

        return { suggestions: out, incomplete: !cIndex };
      }
    });

    monaco.languages.registerHoverProvider("cpp", {
      provideHover: function (model, position) {
        var cpp = buildCppLookup();
        var word = model.getWordAtPosition(position);
        if (!word) return null;
        var line = model.getLineContent(position.lineNumber);
        var beforeWord = line.slice(0, word.startColumn - 1);
        var range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn
        };

        // Qualified Amod::Sub::Fn / Sub::Fn / Amod::Sub::Class
        var qm = beforeWord.match(/(?:Amod::)?([A-Z][A-Za-z0-9_]*)::$/);
        if (qm && cpp && cpp.namespaces[qm[1]]) {
          var nsObj = cpp.namespaces[qm[1]];
          if (nsObj.byName[word.word]) {
            var ovs = nsObj.byName[word.word];
            var sigs = ovs.map(function (o) {
              return o.r + " Amod::" + nsObj.name + "::" + o.n + "(" + formatCppArgs(o.a) + ");";
            }).join("\n");
            var doc = cppFnDoc(ovs[0]);
            return {
              range: range,
              contents: [
                { value: "```cpp\n" + sigs + "\n```" },
                { value: (doc ? (doc + "\n\n") : "") + "*" + nsObj.header + "*" }
              ]
            };
          }
          var cl = cpp.classes["Amod::" + qm[1] + "::" + word.word];
          if (cl) {
            return {
              range: range,
              contents: [
                { value: "```cpp\nclass Amod::" + qm[1] + "::" + cl.n + " { /* " + cl.m.length + " public members */ };\n```" },
                { value: (cl.c ? (cl.c + "\n\n") : "") + "*" + cl.h + "*" }
              ]
            };
          }
        }

        // Root Amod::Namespace or Amod::Fn
        if (/Amod::$/.test(beforeWord) && cpp) {
          if (cpp.namespaces[word.word]) {
            var n = cpp.namespaces[word.word];
            return {
              range: range,
              contents: [
                { value: "```cpp\nnamespace Amod::" + n.name + " // " + Object.keys(n.byName).length + " functions\n```" },
                { value: pickDoc("hdr:" + n.header, n.header) }
              ]
            };
          }
          if (cpp.rootByName[word.word]) {
            var rovs = cpp.rootByName[word.word];
            var rsigs = rovs.map(function (o) {
              return o.r + " Amod::" + o.n + "(" + formatCppArgs(o.a) + ");";
            }).join("\n");
            var rdoc = cppFnDoc(rovs[0]);
            return {
              range: range,
              contents: [
                { value: "```cpp\n" + rsigs + "\n```" },
                { value: (rdoc ? (rdoc + "\n\n") : "") + "*" + rovs[0].h + "*" }
              ]
            };
          }
        }

        // Global C ABI symbols (structs, enums, enum members, defines, callbacks)
        if (cIndex && cIndex.symbols[word.word]) {
          var sym = cIndex.symbols[word.word];
          var code = sym.name;
          if (sym.kind === "struct") code = "struct " + sym.name + " { /* " + sym.fields.length + " members */ };";
          else if (sym.kind === "enum") code = "enum " + sym.name + " { /* " + sym.members.length + " values */ };";
          else if (sym.kind === "enumMember") code = sym.enumName + "::" + sym.name + " = " + sym.value;
          else if (sym.kind === "define") code = "#define " + sym.name + (sym.value ? (" " + sym.value) : "");
          else if (sym.kind === "callback") code = "typedef " + sym.ret + " (__cdecl* " + sym.name + ")(" + formatCArgs(sym.args) + ");";
          else if (sym.kind === "typedef") code = "typedef " + sym.type + " " + sym.name + ";";
          var sdoc = pickDoc(sym.key, sym.comment);
          return {
            range: range,
            contents: [
              { value: "```cpp\n" + code + "\n```" },
              { value: (sdoc ? (sdoc + "\n\n") : "") + "*" + sym.header + "*" }
            ]
          };
        }

        // Entry points
        if (word.word === "AmodInit" || word.word === "AmodUpdate" || word.word === "AmodShutdown") {
          var cbDoc = pickDoc("cb:" + word.word, "");
          if (cbDoc) {
            return {
              range: range,
              contents: [
                { value: "```cpp\nAMOD_EXPORT " + word.word + "\n```" },
                { value: cbDoc }
              ]
            };
          }
        }
        return null;
      }
    });

    monaco.languages.registerSignatureHelpProvider("cpp", {
      signatureHelpTriggerCharacters: ["(", ","],
      provideSignatureHelp: function (model, position) {
        var cpp = buildCppLookup();
        if (!cpp) return null;
        var before = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
        var depth = 0, commas = 0, openIdx = -1;
        for (var i = before.length - 1; i >= 0; i--) {
          var ch = before[i];
          if (ch === ")") depth++;
          else if (ch === "(") {
            if (depth === 0) { openIdx = i; break; }
            depth--;
          } else if (ch === "," && depth === 0) {
            commas++;
          }
        }
        if (openIdx < 0) return null;
        var head = before.slice(0, openIdx).trim();
        var ovs = null;
        var prefixNs = "Amod::";

        var m = head.match(/(?:Amod::)?([A-Z][A-Za-z0-9_]*)::([A-Za-z_][A-Za-z0-9_]*)$/);
        if (m && cpp.namespaces[m[1]] && cpp.namespaces[m[1]].byName[m[2]]) {
          ovs = cpp.namespaces[m[1]].byName[m[2]];
          prefixNs = "Amod::" + m[1] + "::";
        } else {
          var rm = head.match(/\bAmod::([A-Za-z_][A-Za-z0-9_]*)$/);
          if (rm && cpp.rootByName[rm[1]]) {
            ovs = cpp.rootByName[rm[1]];
            prefixNs = "Amod::";
          }
        }
        if (!ovs || !ovs.length) return null;

        var sigs = ovs.map(function (o) {
          return {
            label: o.r + " " + prefixNs + o.n + "(" + formatCppArgs(o.a) + ")",
            documentation: { value: cppFnDoc(o) },
            parameters: o.a.map(function (a) {
              var lbl = a.n ? (a.t + " " + a.n) : a.t;
              if (a.d) lbl += " = " + a.d;
              return { label: lbl };
            })
          };
        });
        return {
          value: {
            signatures: sigs,
            activeSignature: 0,
            activeParameter: commas
          },
          dispose: function () {}
        };
      }
    });
  }

  window.AzIdeIntelliSense = {
    register: register,
    ensureLoaded: ensureDocsLoaded
  };
})();
