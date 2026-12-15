/* ==========================================================================
   Structured viewer, editor & pack manager for Azangara map pack descriptors:
     - pack_000.mis, pack_001.mis, ... ($id, $name, $new_menu, $preview)
     - Shared pack/menu castle discovery and surgical castle-move helpers
       consumed by both pack-editor.js and sav-dat-editor.js.
   ========================================================================== */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.AzPackCodec = api;
    if (root.AzCustomEditors && typeof document !== "undefined") {
      api._registerEditor(root);
    }
  }
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this), function (globalRoot) {
  "use strict";

  var STANDARD_SCORE_LEVELS = [
    { level: "levels/level_t.txt", label: "Tutorial" },
    { level: "levels/level_0.txt", label: "Training" },
    { level: "levels/level_1.txt", label: "Green" },
    { level: "levels/level_orange.txt", label: "Orange" },
    { level: "levels/level_2_1.txt", label: "Blue" },
    { level: "levels/level_3_1.txt", label: "White" },
    { level: "levels/level_3_2.txt", label: "Yellow" },
    { level: "levels/new_level_006.txt", label: "Magenta" }
  ];

  var STANDARD_CASTLE_IDS = [
    "ID_LEVEL_TUTORIAL",
    "ID_LEVEL_TRAINING",
    "ID_CTRLY_GREEN",
    "ID_CTRLY_ORANGE",
    "ID_CTRLY_BLUE",
    "ID_CTRLY_WHITE",
    "ID_CTRLY_YELLOW",
    "ID_CTRLY_MAGENTA",
    "ID_CASTLE_HIDDEN"
  ];

  /* ---------- Comment-Safe AzScript Helpers ---------- */
  function stripCommentsKeepLayout(text) {
    var s = String(text == null ? "" : text);
    var n = s.length;
    var out = new Array(n);
    var inStr = false;
    for (var i = 0; i < n; i++) {
      var ch = s.charCodeAt(i);
      if (inStr) {
        out[i] = s[i];
        if (ch === 92 && i + 1 < n) {
          out[i + 1] = s[i + 1];
          i++;
        } else if (ch === 34) {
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

  function detectEol(text) {
    return String(text || "").indexOf("\r\n") !== -1 ? "\r\n" : "\n";
  }

  function normRel(p) {
    return String(p || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
  }

  function escapeAzString(val) {
    return String(val == null ? "" : val).replace(/[\r\n]+/g, " ").replace(/"/g, "'");
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function cp1251ByteLen(str) {
    str = String(str == null ? "" : str);
    return str.length; // CP1251 is single-byte per BMP character in Azangara
  }

  /* ---------- 1. pack_*.mis Parser & Surgical Editor ---------- */
  function parsePackMis(text) {
    var raw = String(text == null ? "" : text);
    var clean = stripCommentsKeepLayout(raw);
    var eol = detectEol(raw);
    var res = {
      id: 0,
      name: "",
      new_menu: "",
      preview: "",
      hasId: false,
      hasName: false,
      hasNewMenu: false,
      hasPreview: false,
      eol: eol
    };

    var mId = clean.match(/^\s*\$id[ \t]+(-?\d+)/mi);
    if (mId) {
      res.id = parseInt(mId[1], 10) || 0;
      res.hasId = true;
    }
    var mName = clean.match(/^\s*\$name[ \t]+"([^"\r\n]*)"/mi);
    if (mName) {
      res.name = mName[1];
      res.hasName = true;
    }
    var mMenu = clean.match(/^\s*\$new_menu[ \t]+"([^"\r\n]*)"/mi);
    if (mMenu) {
      res.new_menu = normRel(mMenu[1]);
      res.hasNewMenu = true;
    }
    var mPrev = clean.match(/^\s*\$preview[ \t]+"([^"\r\n]*)"/mi);
    if (mPrev) {
      res.preview = normRel(mPrev[1]);
      res.hasPreview = true;
    }
    return res;
  }

  function buildPackMisText(fields, eol) {
    var nl = eol || "\r\n";
    var idNum = parseInt(fields && fields.id, 10);
    if (!Number.isFinite(idNum)) idNum = 1;
    var name = escapeAzString(fields && fields.name != null ? fields.name : "Custom pack");
    var menu = escapeAzString(normRel(fields && fields.new_menu != null ? fields.new_menu : ""));
    var prev = escapeAzString(normRel(fields && fields.preview != null ? fields.preview : "textures/menu/newgame.jpg"));
    return (
      "$id " + idNum + nl +
      '$name "' + name + '"' + nl +
      '$new_menu "' + menu + '"' + nl +
      '$preview "' + prev + '"' + nl
    );
  }

  function updatePackMisText(originalText, fields) {
    var raw = String(originalText == null ? "" : originalText);
    var eol = detectEol(raw);
    if (!raw.trim()) {
      return buildPackMisText(fields, eol);
    }

    var clean = stripCommentsKeepLayout(raw);
    var lines = raw.split(/\r\n|\n/);
    var cleanLines = clean.split(/\r\n|\n/);
    var trailingNewline = /\r?\n$/.test(raw);
    if (trailingNewline && lines.length > 0 && lines[lines.length - 1] === "") {
      lines.pop();
      cleanLines.pop();
    }

    var idNum = parseInt(fields && fields.id, 10);
    if (!Number.isFinite(idNum)) idNum = 0;
    var desired = {
      id: { val: String(idNum), quoted: false, seen: false },
      name: { val: escapeAzString(fields && fields.name != null ? fields.name : ""), quoted: true, seen: false },
      new_menu: { val: escapeAzString(normRel(fields && fields.new_menu != null ? fields.new_menu : "")), quoted: true, seen: false },
      preview: { val: escapeAzString(normRel(fields && fields.preview != null ? fields.preview : "")), quoted: true, seen: false }
    };

    for (var i = 0; i < lines.length; i++) {
      var cl = cleanLines[i] || "";
      var m = cl.match(/^([ \t]*)\$(id|name|new_menu|preview)([ \t]+)(.*)$/i);
      if (!m) continue;
      var key = m[2].toLowerCase();
      var spec = desired[key];
      if (!spec || spec.seen) continue;
      spec.seen = true;

      var origLine = lines[i];
      if (spec.quoted) {
        var rxQ = new RegExp('^([ \\t]*\\$' + key + '[ \\t]+)"[^"\\r\\n]*"', "i");
        if (rxQ.test(origLine)) {
          lines[i] = origLine.replace(rxQ, '$1"' + spec.val + '"');
        } else {
          lines[i] = m[1] + "$" + key + ' "' + spec.val + '"';
        }
      } else {
        var rxN = new RegExp('^([ \\t]*\\$' + key + '[ \\t]+)(-?\\d+(?:\\.\\d+)?)', "i");
        if (rxN.test(origLine)) {
          lines[i] = origLine.replace(rxN, "$1" + spec.val);
        } else {
          lines[i] = m[1] + "$" + key + " " + spec.val;
        }
      }
    }

    var order = ["id", "name", "new_menu", "preview"];
    for (var k = 0; k < order.length; k++) {
      var kk = order[k];
      var sp = desired[kk];
      if (!sp.seen) {
        lines.push(sp.quoted ? ("$" + kk + ' "' + sp.val + '"') : ("$" + kk + " " + sp.val));
      }
    }

    return lines.join(eol) + (trailingNewline || lines.length ? eol : "");
  }

  /* ---------- 2. Brace-Balanced Block Scanner for Menu & Castles Scripts ---------- */
  function findMatchingBrace(clean, openIdx) {
    var depth = 0;
    var inStr = false;
    for (var i = openIdx; i < clean.length; i++) {
      var ch = clean.charCodeAt(i);
      if (inStr) {
        if (ch === 92 && i + 1 < clean.length) { i++; continue; }
        if (ch === 34) inStr = false;
        continue;
      }
      if (ch === 34) { inStr = true; continue; }
      if (ch === 123) depth++;
      else if (ch === 125) {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  function findNamedBlocks(clean, blockName, rangeStart, rangeEnd) {
    var out = [];
    var target = "$" + blockName.toLowerCase();
    var start = rangeStart || 0;
    var end = rangeEnd != null ? rangeEnd : clean.length;
    var depth = 0;
    var inStr = false;

    for (var i = start; i < end; i++) {
      var ch = clean.charCodeAt(i);
      if (inStr) {
        if (ch === 92 && i + 1 < end) { i++; continue; }
        if (ch === 34) inStr = false;
        continue;
      }
      if (ch === 34) { inStr = true; continue; }
      if (ch === 123) { depth++; continue; }
      if (ch === 125) { depth = Math.max(0, depth - 1); continue; }
      if (depth !== 0) continue;

      if (ch === 36) { // '$'
        var j = i + 1;
        while (j < end && /[A-Za-z0-9_]/.test(clean[j])) j++;
        var tok = clean.slice(i, j).toLowerCase();
        if (tok === target) {
          var k = j;
          while (k < end && /\s/.test(clean[k])) k++;
          if (k < end && clean.charCodeAt(k) === 123) {
            var closeIdx = findMatchingBrace(clean, k);
            if (closeIdx !== -1 && closeIdx < end) {
              out.push({ start: i, openBrace: k, closeBrace: closeIdx, end: closeIdx + 1 });
              i = closeIdx;
            }
          }
        }
      }
    }
    return out;
  }

  function extractFirstQuoted(cleanSlice, keyName) {
    var rx = new RegExp("\\$" + keyName + "[ \\t]+\"([^\"\\r\\n]*)\"", "i");
    var m = cleanSlice.match(rx);
    return m ? m[1] : "";
  }

  function parseMenuCastles(menuText) {
    var raw = String(menuText == null ? "" : menuText);
    var clean = stripCommentsKeepLayout(raw);
    var castles = [];
    var castleIdSet = Object.create(null);
    var enabledIds = [];
    var enabledIdSet = Object.create(null);

    var headerBlocks = findNamedBlocks(clean, "header", 0, clean.length);
    var enabledBlock = null;
    if (headerBlocks.length) {
      var hb = headerBlocks[0];
      var ebList = findNamedBlocks(clean, "enabled_castles", hb.openBrace + 1, hb.closeBrace);
      if (ebList.length) {
        enabledBlock = ebList[0];
        var ebSlice = clean.slice(enabledBlock.openBrace + 1, enabledBlock.closeBrace);
        var reItem = /\$item[ \t]+"([^"\r\n]+)"/gi;
        var im;
        while ((im = reItem.exec(ebSlice)) !== null) {
          var eid = im[1].trim();
          if (eid) {
            enabledIds.push({
              id: eid,
              start: enabledBlock.openBrace + 1 + im.index,
              end: enabledBlock.openBrace + 1 + im.index + im[0].length
            });
            enabledIdSet[eid] = true;
          }
        }
      }
    }

    var cbBlocks = findNamedBlocks(clean, "castle_buttons", 0, clean.length);
    var castleButtonsBlock = cbBlocks.length ? cbBlocks[0] : null;
    if (castleButtonsBlock) {
      var btns = findNamedBlocks(clean, "button", castleButtonsBlock.openBrace + 1, castleButtonsBlock.closeBrace);
      for (var i = 0; i < btns.length; i++) {
        var b = btns[i];
        var bClean = clean.slice(b.openBrace + 1, b.closeBrace);
        var id = extractFirstQuoted(bClean, "id");
        var startLevel = normRel(extractFirstQuoted(bClean, "start_level"));
        var imgEnabled = normRel(extractFirstQuoted(bClean, "img_enabled"));
        var help = extractFirstQuoted(bClean, "help");
        if (id) {
          castleIdSet[id] = true;
          castles.push({
            id: id,
            startLevel: startLevel,
            imgEnabled: imgEnabled,
            help: help,
            start: b.start,
            end: b.end,
            raw: raw.slice(b.start, b.end)
          });
        }
      }
    }

    return {
      headerBlock: headerBlocks.length ? headerBlocks[0] : null,
      enabledBlock: enabledBlock,
      enabledIds: enabledIds,
      enabledIdSet: enabledIdSet,
      castleButtonsBlock: castleButtonsBlock,
      castles: castles,
      castleIdSet: castleIdSet
    };
  }

  function parseCastlesListLevels(text) {
    var raw = String(text == null ? "" : text);
    var clean = stripCommentsKeepLayout(raw);
    var blocks = findNamedBlocks(clean, "castle", 0, clean.length);
    var out = [];
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      var sub = clean.slice(b.openBrace + 1, b.closeBrace);
      var levels = [];
      var reLv = /\$level[ \t]+"([^"\r\n]+)"/gi;
      var lm;
      while ((lm = reLv.exec(sub)) !== null) {
        var p = normRel(lm[1]);
        if (p && levels.indexOf(p) === -1) levels.push(p);
      }
      var colM = sub.match(/\$color[ \t]+([0-9.]+)[ \t]+([0-9.]+)[ \t]+([0-9.]+)/i);
      var color = null;
      if (colM) {
        var r = Math.max(0, Math.min(255, Math.round(parseFloat(colM[1]) * 255)));
        var g = Math.max(0, Math.min(255, Math.round(parseFloat(colM[2]) * 255)));
        var bl = Math.max(0, Math.min(255, Math.round(parseFloat(colM[3]) * 255)));
        color = "rgb(" + r + "," + g + "," + bl + ")";
      }
      var tex = "";
      var reTex = /\$texture[ \t]+"([^"\r\n]+)"/gi;
      var tm;
      while ((tm = reTex.exec(sub)) !== null) {
        tex = normRel(tm[1]);
      }
      if (levels.length) {
        out.push({
          index: i,
          primaryLevel: levels[0],
          levels: levels,
          color: color,
          texture: tex
        });
      }
    }
    return out;
  }

  /* ---------- 3. Surgical Menu Castle Move & Empty Pack Menu Builder ---------- */
  function expandSpanToFullLines(text, start, end) {
    var s = start;
    while (s > 0 && (text[s - 1] === " " || text[s - 1] === "\t")) s--;
    // Include one single-line comment header right above the block if present (e.g. "// GREEN")
    var prevNl = s - 1;
    if (prevNl >= 0 && text[prevNl] === "\n") {
      var prevLineEnd = (prevNl > 0 && text[prevNl - 1] === "\r") ? prevNl - 1 : prevNl;
      var prevLineStart = text.lastIndexOf("\n", prevLineEnd - 1) + 1;
      var prevLine = text.slice(prevLineStart, prevLineEnd).trim();
      if (/^\/\/[^\r\n]*$/.test(prevLine) && prevLine.length <= 48) {
        s = prevLineStart;
      }
    }
    var e = end;
    while (e < text.length && (text[e] === " " || text[e] === "\t")) e++;
    if (e < text.length && text[e] === "\r") e++;
    if (e < text.length && text[e] === "\n") e++;
    return { start: s, end: e };
  }

  function removeCastleFromMenuText(menuText, castleId) {
    var raw = String(menuText == null ? "" : menuText);
    var id = String(castleId || "").trim();
    if (!id) return { text: raw, removedButtonRaw: "", wasEnabled: false, changed: false };

    var parsed = parseMenuCastles(raw);
    var changed = false;
    var removedButtonRaw = "";
    var wasEnabled = false;
    var edits = [];

    for (var i = 0; i < parsed.castles.length; i++) {
      if (parsed.castles[i].id === id) {
        var c = parsed.castles[i];
        if (!removedButtonRaw) removedButtonRaw = c.raw;
        var span = expandSpanToFullLines(raw, c.start, c.end);
        edits.push({ start: span.start, end: span.end, repl: "" });
        changed = true;
      }
    }

    for (var j = 0; j < parsed.enabledIds.length; j++) {
      if (parsed.enabledIds[j].id === id) {
        wasEnabled = true;
        var en = parsed.enabledIds[j];
        var ls = raw.lastIndexOf("\n", en.start - 1) + 1;
        var le = raw.indexOf("\n", en.end);
        le = le === -1 ? raw.length : le + 1;
        // Only delete full line if line has nothing else besides $item "..." and optional comma/comment
        var lineBody = raw.slice(ls, le);
        if (/^[ \t]*\$item[ \t]+"[^"\r\n]+"\s*,?[ \t]*(?:\/\/[^\r\n]*)?\r?\n?$/i.test(lineBody)) {
          edits.push({ start: ls, end: le, repl: "" });
        } else {
          var tailEnd = en.end;
          if (raw[tailEnd] === ",") tailEnd++;
          edits.push({ start: en.start, end: tailEnd, repl: "" });
        }
        changed = true;
      }
    }

    if (!changed) {
      return { text: raw, removedButtonRaw: "", wasEnabled: false, changed: false };
    }

    edits.sort(function (a, b) { return b.start - a.start; });
    var out = raw;
    var lastStart = out.length + 1;
    for (var e = 0; e < edits.length; e++) {
      if (edits[e].end > lastStart) continue;
      out = out.slice(0, edits[e].start) + edits[e].repl + out.slice(edits[e].end);
      lastStart = edits[e].start;
    }

    return {
      text: out,
      removedButtonRaw: removedButtonRaw,
      wasEnabled: wasEnabled,
      changed: true
    };
  }

  function buildDefaultCastleButtonBlock(castleId, existingCount, eol) {
    var nl = eol || "\r\n";
    var idx = Math.max(0, existingCount | 0);
    var col = idx % 3;
    var row = Math.floor(idx / 3) % 3;
    var px = 110 + col * 210;
    var py = 340 - row * 120;
    var cleanId = escapeAzString(castleId);
    return [
      "\t$button",
      "\t{",
      '\t\t$group "CASTLES"',
      '\t\t$v_align "center"',
      '\t\t$h_align "center"',
      "",
      '\t\t$id "' + cleanId + '"',
      "\t\t$pos " + px + " " + py,
      "\t\t$img_size 128 128",
      "\t\t$rect_size 120 115",
      "",
      '\t\t$img_enabled "textures/menu/tutorial.png"',
      '\t\t$img_disabled "textures/menu/door_green.png"',
      '\t\t$img_blocked "textures/menu/castle_blocked.png"',
      "",
      "\t\t$item_anim",
      "\t\t{",
      "\t\t\t$scale_passive 0.982 0.982",
      "\t\t\t$scale_active 1 1",
      "\t\t\t$scale_disabled 0.95 0.95",
      "\t\t\t$scale_blocked 0.982 0.982",
      "\t\t}",
      "",
      "\t\t$part_count 26",
      "\t\t$part_radius 65 20",
      "\t\t$part_disp 5",
      "",
      '\t\t$start_level "levels/level_1.txt"',
      '\t\t$unable_menu "scripts/unable_castle.txt"',
      '\t\t$start_play "Start castle"',
      '\t\t$help "' + cleanId + '"',
      '\t\t$warning "Not available yet"',
      '\t\t$lock "Not available in the demo version"',
      "",
      "\t\t$unreg_enabled 1",
      "\t}"
    ].join(nl);
  }

  function normalizeButtonIndent(buttonRaw, eol) {
    var nl = eol || "\r\n";
    var lines = String(buttonRaw || "").replace(/\r\n/g, "\n").split("\n");
    if (!lines.length) return "";
    // Ensure first line starts with a single tab
    var first = lines[0];
    if (!/^\t/.test(first)) {
      lines = lines.map(function (ln) { return ln ? ("\t" + ln) : ln; });
    }
    return lines.join(nl);
  }

  function insertCastleIntoMenuText(menuText, castleId, buttonRaw, addToEnabled) {
    var raw = String(menuText == null ? "" : menuText);
    var id = String(castleId || "").trim();
    if (!id) return { text: raw, changed: false, synthesized: false };

    var eol = detectEol(raw);
    var parsed = parseMenuCastles(raw);
    var out = raw;
    var changed = false;
    var synthesized = false;

    // 1. Insert into $castle_buttons if not already present
    if (!parsed.castleIdSet[id]) {
      var blockText;
      if (buttonRaw && buttonRaw.trim()) {
        blockText = normalizeButtonIndent(buttonRaw.trim(), eol);
      } else {
        blockText = buildDefaultCastleButtonBlock(id, parsed.castles.length, eol);
        synthesized = true;
      }

      if (parsed.castleButtonsBlock) {
        var insAt = parsed.castleButtonsBlock.closeBrace;
        var before = out.slice(0, insAt);
        var after = out.slice(insAt);
        var prefix = /\r?\n[ \t]*$/.test(before) ? "" : eol;
        out = before + prefix + blockText + eol + after;
      } else {
        var trail = /\r?\n$/.test(out) ? eol : (eol + eol);
        out = out + trail + "$castle_buttons" + eol + "{" + eol + blockText + eol + "}" + eol;
      }
      changed = true;
    }

    // Optionally insert into $enabled_castles (re-parse offsets after updating $castle_buttons)
    if (addToEnabled) {
      var parsed2 = parseMenuCastles(out);
      if (!parsed2.enabledIdSet[id]) {
        var cleanId = escapeAzString(id);
        if (parsed2.enabledBlock) {
          var eIns = parsed2.enabledBlock.closeBrace;
          var eBef = out.slice(0, eIns);
          var eAft = out.slice(eIns);
          var ePref = /\r?\n[ \t]*$/.test(eBef) ? "" : eol;
          out = eBef + ePref + '\t\t$item "' + cleanId + '"' + eol + "\t" + eAft.replace(/^[ \t]*/, "");
          changed = true;
        } else if (parsed2.headerBlock) {
          var hIns = parsed2.headerBlock.closeBrace;
          var hBef = out.slice(0, hIns);
          var hAft = out.slice(hIns);
          var hPref = /\r?\n[ \t]*$/.test(hBef) ? "" : eol;
          out = hBef + hPref + "\t$enabled_castles" + eol + "\t{" + eol + '\t\t$item "' + cleanId + '"' + eol + "\t}" + eol + hAft;
          changed = true;
        }
      }
    }

    return { text: out, changed: changed, synthesized: synthesized };
  }

  function buildEmptyPackMenuText(baseMenuStdText) {
    var base = String(baseMenuStdText || "");
    if (base && base.indexOf("$castle_buttons") !== -1 && base.indexOf("$header") !== -1) {
      var eol = detectEol(base);
      var parsed = parseMenuCastles(base);
      var edits = [];
      if (parsed.enabledBlock) {
        edits.push({
          start: parsed.enabledBlock.openBrace + 1,
          end: parsed.enabledBlock.closeBrace,
          repl: eol + "\t"
        });
      }
      if (parsed.castleButtonsBlock) {
        edits.push({
          start: parsed.castleButtonsBlock.openBrace + 1,
          end: parsed.castleButtonsBlock.closeBrace,
          repl: eol
        });
      }
      if (edits.length) {
        edits.sort(function (a, b) { return b.start - a.start; });
        var out = base;
        for (var i = 0; i < edits.length; i++) {
          out = out.slice(0, edits[i].start) + edits[i].repl + out.slice(edits[i].end);
        }
        return out;
      }
    }

    var nl = "\r\n";
    return [
      "$header",
      "{",
      '\t$menu_id "IDM_NEW_GAME"',
      '\t$music "music/MainMenu.ogg"',
      '\t$help_empty "Click START to play"',
      "\t$help_pos 320 20",
      "",
      "\t$enabled_castles",
      "\t{",
      "\t}",
      "",
      "\t$help_colors",
      "\t{",
      "\t\t$warn_start 1 0 0 1",
      "\t\t$warn_end 1 0.5 0.5 1",
      "\t\t$help_start 1 1 0.5 1",
      "\t\t$help_end 1 1 1 1",
      "\t\t$lock_start 1 0.5 0 1",
      "\t\t$lock_end 0.5 0 0 1",
      "\t}",
      "}",
      "",
      "$images",
      "{",
      "\t$image",
      "\t{",
      '\t\t$texture "textures/menu/ng_1_1.jpg"',
      "\t\t$pos 0 480",
      "\t\t$size 256 256",
      "\t\t$unreg_only 0",
      "\t}",
      "\t$image",
      "\t{",
      '\t\t$texture "textures/menu/ng_1_3.jpg"',
      "\t\t$pos 384 480",
      "\t\t$size 256 256",
      "\t\t$unreg_only 0",
      "\t}",
      "\t$image",
      "\t{",
      '\t\t$texture "textures/menu/ng_2_1.jpg"',
      "\t\t$pos 256 480",
      "\t\t$size 128 128",
      "\t\t$unreg_only 0",
      "\t}",
      "\t$image",
      "\t{",
      '\t\t$texture "textures/menu/ng_2_2.jpg"',
      "\t\t$pos 256 352",
      "\t\t$size 128 128",
      "\t\t$unreg_only 0",
      "\t}",
      "\t$image",
      "\t{",
      '\t\t$texture "textures/menu/ng_2_3.jpg"',
      "\t\t$pos 256 224",
      "\t\t$size 128 128",
      "\t\t$unreg_only 0",
      "\t}",
      "\t$image",
      "\t{",
      '\t\t$texture "textures/menu/ng_2_4.jpg"',
      "\t\t$pos 256 96",
      "\t\t$size 128 128",
      "\t\t$unreg_only 0",
      "\t}",
      "\t$image",
      "\t{",
      '\t\t$texture "textures/menu/ng_3_1.jpg"',
      "\t\t$pos 0 224",
      "\t\t$size 256 256",
      "\t\t$unreg_only 0",
      "\t}",
      "\t$image",
      "\t{",
      '\t\t$texture "textures/menu/ng_3_3.jpg"',
      "\t\t$pos 384 224",
      "\t\t$size 256 256",
      "\t\t$unreg_only 0",
      "\t}",
      "}",
      "",
      "$menu_items",
      "{",
      "\t$item",
      "\t{",
      '\t\t$v_align "center"',
      '\t\t$h_align "center"',
      '\t\t$id "ID_START_GAME"',
      '\t\t$text "START"',
      "\t\t$pos 296 303",
      "\t\t$rect_size 190 94",
      "\t\t$plank_width 6",
      '\t\t$sub_menu "IDM_NEW_GAME"',
      '\t\t$help "Start game"',
      '\t\t$warning ""',
      "\t\t$unreg_enabled 1",
      "\t}",
      "}",
      "",
      "$text_buttons",
      "{",
      "\t$button",
      "\t{",
      '\t\t$id "ID_BACK"',
      "\t\t$pos 296 235",
      '\t\t$text "CANCEL"',
      "\t\t$rect_size 148 36",
      '\t\t$v_align "center"',
      '\t\t$h_align "center"',
      '\t\t$help "Cancel and back to MAIN MENU"',
      '\t\t$warning ""',
      "\t\t$unreg_enabled 1",
      "\t\t$keyctrl_button 0",
      "\t}",
      "}",
      "",
      "$castle_buttons",
      "{",
      "}",
      ""
    ].join(nl);
  }

  /* ---------- 4. Runtime MEMFS + Project Asset Helpers ---------- */
  function activeResmodPrefix(win) {
    if (!win || !win.AzIdeFs || !win.AzIdeFs.getActiveProject || !win.AzIdeFs.getActiveProject()) return "";
    if (typeof win.AzIdeFs.getCompileScope === "function") {
      try {
        var sc = win.AzIdeFs.getCompileScope("");
        return (sc && sc.prefix ? sc.prefix : "") + "resmod/";
      } catch (_) {}
    }
    return "resmod/";
  }

  function findProjectAssetPath(win, relPath) {
    if (!win || !win.AzIdeFs || !win.AzIdeFs.getActiveProject || !win.AzIdeFs.getActiveProject()) return "";
    var clean = normRel(relPath);
    if (!clean) return "";
    var pref = activeResmodPrefix(win);
    var cands = [pref + clean, pref + clean.toLowerCase()];
    for (var i = 0; i < cands.length; i++) {
      if (win.AzIdeFs.getFile(cands[i])) return cands[i];
    }
    var lowTarget = (pref + clean).toLowerCase();
    var files = win.AzIdeFs.listFiles();
    for (var j = 0; j < files.length; j++) {
      if (String(files[j].path || "").toLowerCase() === lowTarget) return files[j].path;
    }
    return "";
  }

  function readAssetText(win, relPath) {
    var clean = normRel(relPath);
    if (!clean || !win) return null;
    var projPath = findProjectAssetPath(win, clean);
    if (projPath && win.AzIdeFs) {
      var pr = win.AzIdeFs.getFile(projPath);
      if (pr && pr.kind === "text") return { text: String(pr.content || ""), source: "project", path: projPath };
    }
    if (win.AzGameFs) {
      var gr = win.AzGameFs.readFile(clean);
      if (gr && gr.kind === "text") return { text: String(gr.text || ""), source: "memfs", path: gr.rel };
      if (clean !== clean.toLowerCase()) {
        var grL = win.AzGameFs.readFile(clean.toLowerCase());
        if (grL && grL.kind === "text") return { text: String(grL.text || ""), source: "memfs", path: grL.rel };
      }
    }
    return null;
  }

  function readAssetBytes(win, relPath) {
    var clean = normRel(relPath);
    if (!clean || !win) return null;
    var projPath = findProjectAssetPath(win, clean);
    if (projPath && win.AzIdeFs) {
      var pr = win.AzIdeFs.getFile(projPath);
      if (pr && pr.kind === "binary" && pr.content) {
        return pr.content instanceof Uint8Array ? pr.content : new Uint8Array(pr.content);
      }
    }
    if (win.AzGameFs && typeof win.AzGameFs.readFileBytes === "function") {
      var b = win.AzGameFs.readFileBytes(clean);
      if (b) return b;
      if (clean !== clean.toLowerCase()) return win.AzGameFs.readFileBytes(clean.toLowerCase());
    }
    return null;
  }

  function writeAssetText(win, relPath, text, preferProject) {
    var clean = normRel(relPath);
    if (!clean || !win) return false;
    var projPath = findProjectAssetPath(win, clean);
    if ((projPath || preferProject) && win.AzIdeFs && win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
      var dst = projPath || (activeResmodPrefix(win) + clean);
      var ap = win.AzIdeFs.getActiveProject();
      win.AzIdeFs.writeFile(dst, String(text), "text", ap.id).then(function () {
        if (win.Module && win.Module.FS && typeof win.AzIdeFs.mountResmodToMemfs === "function") {
          var pref = activeResmodPrefix(win).replace(/resmod\/$/, "");
          var fn = function () { win.AzIdeFs.mountResmodToMemfs(win.Module.FS, pref); };
          if (win.AzGameFs) { win.AzGameFs.runMuted(fn); win.AzGameFs.refreshTree(); }
          else fn();
        }
      }).catch(function () {});
      if (win.AzGameFs && win.AzGameFs.exists(clean)) {
        win.AzGameFs.writeText(clean, String(text));
        if (win.AzIde && typeof win.AzIde.reloadGameTab === "function") {
          win.AzIde.reloadGameTab(clean);
        }
      }
      return true;
    }
    if (win.AzGameFs) {
      var ok = win.AzGameFs.writeText(clean, String(text));
      if (ok && win.AzIde && typeof win.AzIde.reloadGameTab === "function") {
        win.AzIde.reloadGameTab(clean);
      }
      return ok;
    }
    return false;
  }

  function discoverPacks(win) {
    var byFileLow = Object.create(null);
    var list = [];

    function addMis(relFile, text, source, projectPath) {
      var clean = normRel(relFile);
      if (!clean || clean.indexOf("/") !== -1) return;
      if (!/\.mis$/i.test(clean)) return;
      var low = clean.toLowerCase();
      var parsed = parsePackMis(text);
      var entry = {
        file: clean,
        fileLow: low,
        source: source,
        projectPath: projectPath || "",
        id: parsed.id,
        name: parsed.name || clean.replace(/\.mis$/i, ""),
        new_menu: parsed.new_menu,
        preview: parsed.preview,
        menuExists: false,
        castles: [],
        castleIdSet: Object.create(null),
        enabledIdSet: Object.create(null)
      };
      if (byFileLow[low]) {
        // Project resmod override takes precedence over MEMFS
        if (source === "project") {
          var idx = list.indexOf(byFileLow[low]);
          if (idx !== -1) list[idx] = entry;
          byFileLow[low] = entry;
        }
        return;
      }
      byFileLow[low] = entry;
      list.push(entry);
    }

    if (win && win.AzGameFs && typeof win.AzGameFs.listFiles === "function") {
      var gFiles = win.AzGameFs.listFiles();
      for (var i = 0; i < gFiles.length; i++) {
        var f = gFiles[i];
        if (!f || !f.rel || f.rel.indexOf("/") !== -1 || !/\.mis$/i.test(f.rel)) continue;
        var rec = win.AzGameFs.readFile(f.rel);
        if (rec && rec.kind === "text") {
          addMis(f.rel, rec.text, "memfs", "");
        }
      }
    }

    if (win && win.AzIdeFs && win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
      var pref = activeResmodPrefix(win);
      var prefLow = pref.toLowerCase();
      var pFiles = win.AzIdeFs.listFiles();
      for (var j = 0; j < pFiles.length; j++) {
        var pf = pFiles[j];
        if (!pf || pf.kind !== "text") continue;
        var pLow = String(pf.path || "").toLowerCase();
        if (pLow.indexOf(prefLow) !== 0) continue;
        var sub = pf.path.slice(pref.length);
        if (sub.indexOf("/") !== -1 || !/\.mis$/i.test(sub)) continue;
        var pRec = win.AzIdeFs.getFile(pf.path);
        if (pRec && pRec.kind === "text") {
          addMis(sub, pRec.content, "project", pf.path);
        }
      }
    }

    list.sort(function (a, b) {
      return a.fileLow.localeCompare(b.fileLow);
    });

    for (var k = 0; k < list.length; k++) {
      var pk = list[k];
      pk.index = k;
      if (pk.new_menu) {
        var menuRec = readAssetText(win, pk.new_menu);
        if (menuRec) {
          pk.menuExists = true;
          var mc = parseMenuCastles(menuRec.text);
          pk.castles = mc.castles;
          pk.castleIdSet = mc.castleIdSet;
          pk.enabledIdSet = mc.enabledIdSet;
        }
      }
    }

    return list;
  }

  function nextPackSuggestion(packs) {
    var usedFiles = Object.create(null);
    var maxId = 0;
    for (var i = 0; i < packs.length; i++) {
      usedFiles[packs[i].fileLow] = true;
      if (packs[i].id > maxId) maxId = packs[i].id;
    }
    var n = 0;
    while (usedFiles["pack_" + String(n).padStart(3, "0") + ".mis"]) n++;
    var tag = String(n).padStart(3, "0");
    return {
      file: "pack_" + tag + ".mis",
      id: maxId + 1,
      name: "Pack " + (maxId + 1),
      new_menu: "scripts/menu_pack_" + tag + ".txt",
      preview: "textures/menu/newgame.jpg"
    };
  }

  function createNewPack(win, opts) {
    opts = opts || {};
    var file = normRel(opts.file || "").replace(/^.*\//, "");
    if (!file) return { ok: false, error: "Empty filename" };
    if (!/\.mis$/i.test(file)) file += ".mis";
    if (!/^[A-Za-z0-9_.-]+$/.test(file)) {
      return { ok: false, error: "Invalid filename characters" };
    }
    var newMenu = normRel(opts.new_menu || "");
    if (!newMenu) {
      return { ok: false, error: "$new_menu is required by the engine" };
    }

    var misText = buildPackMisText({
      id: opts.id,
      name: opts.name,
      new_menu: newMenu,
      preview: opts.preview || "textures/menu/newgame.jpg"
    }, "\r\n");

    var menuCreated = false;
    var baseMenuRec = readAssetText(win, "scripts/menu_std_new.txt");
    var emptyMenuText = buildEmptyPackMenuText(baseMenuRec ? baseMenuRec.text : "");

    if (opts.source === "project" && win && win.AzIdeFs && win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
      var ap = win.AzIdeFs.getActiveProject();
      var pref = activeResmodPrefix(win);
      var dstMis = pref + file;
      if (win.AzIdeFs.getFile(dstMis)) {
        return { ok: false, error: "File already exists: " + dstMis };
      }
      var p = win.AzIdeFs.writeFile(dstMis, misText, "text", ap.id);
      if (opts.createMenu !== false && !readAssetText(win, newMenu)) {
        menuCreated = true;
        p = p.then(function () {
          return win.AzIdeFs.writeFile(pref + newMenu, emptyMenuText, "text", ap.id);
        });
      }
      p.then(function () {
        if (win.Module && win.Module.FS && typeof win.AzIdeFs.mountResmodToMemfs === "function") {
          var scopePref = pref.replace(/resmod\/$/, "");
          var fn = function () { win.AzIdeFs.mountResmodToMemfs(win.Module.FS, scopePref); };
          if (win.AzGameFs) { win.AzGameFs.runMuted(fn); win.AzGameFs.refreshTree(); }
          else fn();
        }
      }).catch(function () {});
      return { ok: true, file: file, projectPath: dstMis, menuFile: newMenu, menuCreated: menuCreated, promise: p };
    }

    if (!win || !win.AzGameFs) {
      return { ok: false, error: "MEMFS is not ready" };
    }
    var res = win.AzGameFs.createNewFile(file, misText);
    if (!res || !res.ok) {
      return { ok: false, error: (res && res.error) || "Failed to create pack file" };
    }
    if (opts.createMenu !== false && !win.AzGameFs.exists(newMenu)) {
      var mRes = win.AzGameFs.createNewFile(newMenu, emptyMenuText);
      if (mRes && mRes.ok) menuCreated = true;
    }
    win.AzGameFs.refreshTree();
    return { ok: true, file: res.rel, menuFile: newMenu, menuCreated: menuCreated };
  }

  function moveCastleBetweenPacks(win, castleId, fromPackIndex, toPackIndex) {
    var id = String(castleId || "").trim();
    if (!id) return { ok: false, error: "Empty castle ID" };
    var packs = discoverPacks(win);
    var toPack = (toPackIndex >= 0 && toPackIndex < packs.length) ? packs[toPackIndex] : null;
    if (!toPack) return { ok: false, error: "Target pack not found" };
    if (!toPack.new_menu) return { ok: false, error: "Target pack has no $new_menu" };

    var fromPack = (fromPackIndex >= 0 && fromPackIndex < packs.length) ? packs[fromPackIndex] : null;
    if (!fromPack) {
      for (var i = 0; i < packs.length; i++) {
        if (i !== toPackIndex && (packs[i].castleIdSet[id] || packs[i].enabledIdSet[id])) {
          fromPack = packs[i];
          break;
        }
      }
    }

    var toMenuLow = toPack.new_menu.toLowerCase();
    if (fromPack && fromPack.new_menu && fromPack.new_menu.toLowerCase() === toMenuLow) {
      return {
        ok: false,
        sameMenu: true,
        error: "Both packs reference the same $new_menu (" + toPack.new_menu + "). Set a separate $new_menu in the pack editor first."
      };
    }

    var buttonRaw = "";
    var wasEnabled = false;
    if (fromPack && fromPack.new_menu) {
      var fromRec = readAssetText(win, fromPack.new_menu);
      if (fromRec) {
        var rem = removeCastleFromMenuText(fromRec.text, id);
        if (rem.changed) {
          buttonRaw = rem.removedButtonRaw;
          wasEnabled = rem.wasEnabled;
          writeAssetText(win, fromPack.new_menu, rem.text, fromRec.source === "project");
        }
      }
    }

    var toRec = readAssetText(win, toPack.new_menu);
    var toBaseText = toRec ? toRec.text : "";
    if (!toBaseText) {
      var stdRec = readAssetText(win, "scripts/menu_std_new.txt");
      toBaseText = buildEmptyPackMenuText(stdRec ? stdRec.text : "");
    }
    var ins = insertCastleIntoMenuText(toBaseText, id, buttonRaw, wasEnabled);
    if (ins.changed || !toRec) {
      writeAssetText(win, toPack.new_menu, ins.text, toPack.source === "project");
    }

    return {
      ok: true,
      fromFile: fromPack ? fromPack.file : "",
      toFile: toPack.file,
      fromMenu: fromPack ? fromPack.new_menu : "",
      toMenu: toPack.new_menu,
      synthesized: !!ins.synthesized
    };
  }

  function collectAvailableScoreLevels(win, docEntries, extraCustom) {
    var byLow = Object.create(null);
    var out = [];
    var counts = Object.create(null);

    if (Array.isArray(docEntries)) {
      for (var d = 0; d < docEntries.length; d++) {
        var lv = normRel(docEntries[d] && docEntries[d].level);
        if (lv) counts[lv.toLowerCase()] = (counts[lv.toLowerCase()] || 0) + 1;
      }
    }

    function addLevel(levelPath, label, color) {
      var clean = normRel(levelPath);
      if (!clean) return;
      var low = clean.toLowerCase();
      if (byLow[low]) {
        if (label && !byLow[low].label) byLow[low].label = label;
        if (color && !byLow[low].color) byLow[low].color = color;
        return;
      }
      var item = {
        level: clean,
        label: label || "",
        color: color || "",
        count: counts[low] || 0
      };
      byLow[low] = item;
      out.push(item);
    }

    // 1. Standard castle levels (stable known labels)
    for (var s = 0; s < STANDARD_SCORE_LEVELS.length; s++) {
      addLevel(STANDARD_SCORE_LEVELS[s].level, STANDARD_SCORE_LEVELS[s].label, "");
    }

    // 2. scripts/castles_list.txt (colors + any newly added custom castles)
    var clRec = readAssetText(win, "scripts/castles_list.txt");
    if (clRec && clRec.text) {
      var parsedCastles = parseCastlesListLevels(clRec.text);
      for (var c = 0; c < parsedCastles.length; c++) {
        var pc = parsedCastles[c];
        addLevel(pc.primaryLevel, "", pc.color);
      }
    }

    // 3. Discovered packs' $new_menu $castle_buttons $start_level
    var packs = discoverPacks(win);
    for (var p = 0; p < packs.length; p++) {
      var pk = packs[p];
      for (var b = 0; b < pk.castles.length; b++) {
        var cb = pk.castles[b];
        if (cb.startLevel) {
          addLevel(cb.startLevel, cb.id, "");
        }
      }
    }

    // 4. Levels already present in scores.dat
    if (Array.isArray(docEntries)) {
      for (var e = 0; e < docEntries.length; e++) {
        var elv = normRel(docEntries[e] && docEntries[e].level);
        if (elv) addLevel(elv, "", "");
      }
    }

    // 5. Extra custom castles typed by the user
    if (Array.isArray(extraCustom)) {
      for (var x = 0; x < extraCustom.length; x++) {
        if (extraCustom[x]) addLevel(extraCustom[x], "", "");
      }
    }

    return out;
  }

  function listAssetPaths(win, prefix, exts) {
    var prefLow = String(prefix || "").toLowerCase();
    var seen = Object.create(null);
    var out = [];

    function accept(rel) {
      var clean = normRel(rel);
      if (!clean) return;
      var low = clean.toLowerCase();
      if (prefLow && low.indexOf(prefLow) !== 0) return;
      if (exts && exts.length) {
        var okExt = false;
        for (var i = 0; i < exts.length; i++) {
          if (low.slice(-exts[i].length) === exts[i]) { okExt = true; break; }
        }
        if (!okExt) return;
      }
      if (seen[low]) return;
      seen[low] = true;
      out.push(clean);
    }

    if (win && win.AzGameFs && typeof win.AzGameFs.listFiles === "function") {
      var gf = win.AzGameFs.listFiles();
      for (var i = 0; i < gf.length; i++) accept(gf[i].rel);
    }
    if (win && win.AzIdeFs && win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
      var rp = activeResmodPrefix(win);
      var rpLow = rp.toLowerCase();
      var pf = win.AzIdeFs.listFiles();
      for (var j = 0; j < pf.length; j++) {
        var pLow = String(pf[j].path || "").toLowerCase();
        if (pLow.indexOf(rpLow) === 0) accept(pf[j].path.slice(rp.length));
      }
    }

    out.sort(function (a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); });
    return out;
  }

  /* ---------- 5. Custom Editor UI for pack_*.mis ---------- */
  function isRu(win) {
    if (win && win.AF && typeof win.AF.getLang === "function") {
      return win.AF.getLang() === "ru";
    }
    if (win && win.AzI18n && typeof win.AzI18n.getLang === "function") {
      return win.AzI18n.getLang() === "ru";
    }
    return (typeof document !== "undefined" && (document.documentElement.lang || "").toLowerCase().indexOf("ru") === 0);
  }

  function guessImageMime(path) {
    var low = String(path || "").toLowerCase();
    if (low.endsWith(".jpg") || low.endsWith(".jpeg")) return "image/jpeg";
    if (low.endsWith(".png")) return "image/png";
    if (low.endsWith(".bmp")) return "image/bmp";
    if (low.endsWith(".webp")) return "image/webp";
    if (low.endsWith(".gif")) return "image/gif";
    return "";
  }

  function decodeTgaToDataUrl(u8) {
    if (!u8 || u8.length < 18) return "";
    var idLen = u8[0];
    var colorMap = u8[1];
    var imgType = u8[2];
    var w = u8[12] | (u8[13] << 8);
    var h = u8[14] | (u8[15] << 8);
    var bpp = u8[16];
    var desc = u8[17];
    if (colorMap !== 0 || (imgType !== 2 && imgType !== 10) || (bpp !== 24 && bpp !== 32) || w <= 0 || h <= 0 || w > 1024 || h > 1024) {
      return "";
    }
    var bytesPerPx = bpp >> 3;
    var rgba = new Uint8ClampedArray(w * h * 4);
    var src = 18 + idLen;
    var topOrigin = (desc & 0x20) !== 0;

    function putPx(idx, off) {
      var x = idx % w;
      var y = Math.floor(idx / w);
      var dy = topOrigin ? y : (h - 1 - y);
      var dst = (dy * w + x) * 4;
      rgba[dst] = u8[off + 2];
      rgba[dst + 1] = u8[off + 1];
      rgba[dst + 2] = u8[off];
      rgba[dst + 3] = bytesPerPx === 4 ? u8[off + 3] : 255;
    }

    var total = w * h;
    if (imgType === 2) {
      if (src + total * bytesPerPx > u8.length) return "";
      for (var i = 0; i < total; i++) putPx(i, src + i * bytesPerPx);
    } else {
      var px = 0;
      while (px < total && src < u8.length) {
        var hdr = u8[src++];
        var cnt = (hdr & 0x7F) + 1;
        if (hdr & 0x80) {
          if (src + bytesPerPx > u8.length) break;
          for (var r = 0; r < cnt && px < total; r++, px++) putPx(px, src);
          src += bytesPerPx;
        } else {
          for (var c = 0; c < cnt && px < total && src + bytesPerPx <= u8.length; c++, px++, src += bytesPerPx) {
            putPx(px, src);
          }
        }
      }
    }
    var cvs = document.createElement("canvas");
    cvs.width = w;
    cvs.height = h;
    var ctx2d = cvs.getContext("2d");
    if (!ctx2d) return "";
    ctx2d.putImageData(new ImageData(rgba, w, h), 0, 0);
    return cvs.toDataURL("image/png");
  }

  function registerEditor(win) {
    function T(ru, en) { return isRu(win) ? ru : en; }

    win.AzCustomEditors.register({
      id: "pack-mis-editor",
      priority: 25,
      kind: "text",
      fullWidth: true,
      labelRu: "Пак карт (.mis)",
      labelEn: "Map Pack (.mis)",
      match: function (ctx) {
        if (!ctx || ctx.kind !== "text") return false;
        if (ctx.textKind && ctx.textKind.kind === "pack") return true;
        return /\.mis$/i.test(String(ctx.path || ""));
      },
      render: function (box, ctx) {
        var rawText = String(ctx.text || "");
        var parsed = parsePackMis(rawText);
        var blobUrls = [];
        var undoStack = [];
        var redoStack = [];
        var lastEditKey = "";
        var lastEditAt = 0;
        var ui = {
          dirty: !!ctx.dirty,
          createOpen: false,
          newFile: "",
          newId: 2,
          newName: "",
          newMenu: "",
          newPreview: "textures/menu/newgame.jpg",
          newCreateMenu: true,
          deleteArmedFile: ""
        };

        var root = document.createElement("div");
        root.className = "azce-root azpk-root";
        box.innerHTML = "";
        box.appendChild(root);

        function revokeBlobs() {
          for (var i = 0; i < blobUrls.length; i++) {
            try { URL.revokeObjectURL(blobUrls[i]); } catch (_) {}
          }
          blobUrls = [];
        }

        function resolvePreviewUrl(texPath) {
          var clean = normRel(texPath);
          if (!clean) return "";
          var bytes = readAssetBytes(win, clean);
          if (!bytes || !bytes.length) return "";
          if (/\.tga$/i.test(clean)) return decodeTgaToDataUrl(bytes);
          var mime = guessImageMime(clean);
          if (!mime) return "";
          var url = URL.createObjectURL(new Blob([bytes], { type: mime }));
          blobUrls.push(url);
          return url;
        }

        function readPacksSavInfo() {
          var bytes = readAssetBytes(win, "packs.sav");
          if (!bytes || !win.AzSavDatCodec) return null;
          try {
            if (win.AzSavDatCodec.detectFormat(bytes) === "packs") {
              return win.AzSavDatCodec.parsePacks(bytes);
            }
          } catch (_) {}
          return null;
        }

        function pushUndo(key) {
          var now = Date.now();
          if (key && key === lastEditKey && (now - lastEditAt) < 700) {
            lastEditAt = now;
            return;
          }
          undoStack.push(rawText);
          if (undoStack.length > 60) undoStack.shift();
          redoStack.length = 0;
          lastEditKey = key || "";
          lastEditAt = now;
        }

        function applyFields(nextFields, coalesceKey) {
          pushUndo(coalesceKey);
          parsed = Object.assign({}, parsed, nextFields);
          rawText = updatePackMisText(rawText, parsed);
          ui.dirty = true;
          if (typeof ctx.setText === "function") ctx.setText(rawText);
          syncHeaderButtons();
        }

        function doUndo() {
          if (!undoStack.length) return;
          redoStack.push(rawText);
          rawText = undoStack.pop();
          parsed = parsePackMis(rawText);
          lastEditKey = "";
          if (typeof ctx.setText === "function") ctx.setText(rawText);
          renderAll();
        }

        function doRedo() {
          if (!redoStack.length) return;
          undoStack.push(rawText);
          rawText = redoStack.pop();
          parsed = parsePackMis(rawText);
          lastEditKey = "";
          if (typeof ctx.setText === "function") ctx.setText(rawText);
          renderAll();
        }

        function doSave() {
          if (typeof ctx.saveText !== "function") return Promise.resolve(false);
          return Promise.resolve(ctx.saveText()).then(function (ok) {
            if (ok) {
              ui.dirty = false;
              renderAll();
            }
            return ok;
          });
        }

        function syncHeaderButtons() {
          var bSave = root.querySelector("#azpkBtnSave");
          if (bSave) {
            bSave.disabled = !ui.dirty;
            bSave.classList.toggle("is-dirty", ui.dirty);
            bSave.classList.toggle("is-primary", !ui.dirty);
            bSave.textContent = ui.dirty ? T("Сохранить *", "Save *") : T("Сохранить", "Save");
          }
          var bUndo = root.querySelector("#azpkBtnUndo");
          if (bUndo) bUndo.disabled = !undoStack.length;
          var bRedo = root.querySelector("#azpkBtnRedo");
          if (bRedo) bRedo.disabled = !redoStack.length;
        }

        function openAssetPath(rel) {
          var clean = normRel(rel);
          if (!clean) return;
          if (typeof ctx.onOpenAsset === "function") {
            ctx.onOpenAsset(clean);
          } else if (win.AzIde && typeof win.AzIde.openRelativeAsset === "function") {
            win.AzIde.openRelativeAsset(clean);
          }
        }

        function isGameRunning() {
          return !!(win.AzPlaygroundRuntime && typeof win.AzPlaygroundRuntime.isGameRunning === "function" && win.AzPlaygroundRuntime.isGameRunning());
        }

        function onRuntimeState() {
          var bar = root.querySelector("#azpkRuntimeNotice");
          if (bar) bar.classList.toggle("hidden", !isGameRunning());
        }
        win.addEventListener("az-runtime-state", onRuntimeState);

        function onKeyDown(ev) {
          if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
          if (win.AzCustomEditors && win.AzCustomEditors.isActiveBox && !win.AzCustomEditors.isActiveBox(box)) return;
          if (ev.code === "KeyS") {
            ev.preventDefault();
            if (ui.dirty) doSave();
            return;
          }
          var ae = document.activeElement;
          if (ae && ae.closest && ae.closest("#azpkCreateForm")) return;
          if (ev.code === "KeyZ" && !ev.shiftKey) {
            if (undoStack.length) { ev.preventDefault(); doUndo(); }
          } else if (ev.code === "KeyY" || (ev.code === "KeyZ" && ev.shiftKey)) {
            if (redoStack.length) { ev.preventDefault(); doRedo(); }
          }
        }
        document.addEventListener("keydown", onKeyDown);

        function renderAll() {
          revokeBlobs();
          var isMem = ctx.source === "memfs";
          var packs = discoverPacks(win);
          var curFileLow = normRel(ctx.path).replace(/^.*\//, "").toLowerCase();
          var packsSav = readPacksSavInfo();
          var unlockedSet = Object.create(null);
          if (packsSav && Array.isArray(packsSav.levels)) {
            for (var u = 0; u < packsSav.levels.length; u++) {
              unlockedSet[packsSav.levels[u].id] = true;
            }
          }

          var curPackIdx = -1;
          for (var pi = 0; pi < packs.length; pi++) {
            if (packs[pi].fileLow === curFileLow) { curPackIdx = pi; break; }
          }

          var menuRec = parsed.new_menu ? readAssetText(win, parsed.new_menu) : null;
          var menuParsed = menuRec ? parseMenuCastles(menuRec.text) : null;
          var prevUrl = resolvePreviewUrl(parsed.preview);

          var menuFiles = listAssetPaths(win, "scripts/menu_", [".txt"]);
          var texFiles = listAssetPaths(win, "textures/menu/", [".jpg", ".jpeg", ".png", ".bmp", ".tga", ".webp"]);

          var packsCardsHtml = packs.map(function (pk, idx) {
            var isSelf = pk.fileLow === curFileLow;
            var isActiveInSav = packsSav && packsSav.currentPack === idx;
            var thumbUrl = resolvePreviewUrl(pk.preview);
            var canDel = packs.length > 1 && pk.source === "memfs";
            var armed = ui.deleteArmedFile === pk.file;
            return (
              '<div class="azpk-card' + (isSelf ? " is-current" : "") + '" data-pk-open="' + escHtml(pk.file) + '" data-pk-src="' + escHtml(pk.source) + '" data-pk-proj="' + escHtml(pk.projectPath) + '">' +
                '<div class="azpk-card-thumb">' +
                  (thumbUrl
                    ? ('<img src="' + thumbUrl + '" alt="">')
                    : '<span class="azpk-thumb-ph">MIS</span>') +
                "</div>" +
                '<div class="azpk-card-info">' +
                  '<div class="azpk-card-title">' +
                    '<span class="azpk-card-idx">#' + idx + "</span>" +
                    '<span class="azpk-card-name">' + escHtml(pk.name || pk.file) + "</span>" +
                    (isActiveInSav ? '<span class="azce-pill is-fmt" title="' + escHtml(T("Активный пак в packs.sav", "Current pack in packs.sav")) + '">ACTIVE</span>' : "") +
                  "</div>" +
                  '<div class="azpk-card-sub">' +
                    '<span>' + escHtml(pk.file) + "</span>" +
                    "<span>·</span>" +
                    "<span>$id " + pk.id + "</span>" +
                    "<span>·</span>" +
                    "<span>" + pk.castles.length + " " + escHtml(T("замк.", "castles")) + "</span>" +
                  "</div>" +
                "</div>" +
                (canDel
                  ? ('<button type="button" class="azce-btn azce-btn-icon is-danger azpk-card-del' + (armed ? " is-active" : "") + '" data-pk-del="' + escHtml(pk.file) + '" title="' +
                      escHtml(armed ? T("Нажми ещё раз для удаления", "Click again to delete") : T("Удалить пак", "Delete pack")) + '">' +
                      (armed ? "✓" : "✕") + "</button>")
                  : "") +
              "</div>"
            );
          }).join("");

          var createFormHtml = "";
          if (ui.createOpen) {
            createFormHtml =
              '<form class="azpk-create-box" id="azpkCreateForm">' +
                '<div class="azpk-create-head">' +
                  '<span class="azce-section-title">' + escHtml(T("Новый пак карт", "New map pack")) + "</span>" +
                  '<button type="button" class="azce-btn azce-btn-icon" id="azpkCreateClose">✕</button>' +
                "</div>" +
                '<div class="azce-form-grid">' +
                  '<div class="azce-field">' +
                    '<label class="azce-label">' + escHtml(T("Файл (.mis)", "File (.mis)")) + "</label>" +
                    '<input type="text" class="azce-input is-mono" id="azpkNewFile" value="' + escHtml(ui.newFile) + '" placeholder="pack_001.mis" required>' +
                  "</div>" +
                  '<div class="azce-field">' +
                    '<label class="azce-label">$id</label>' +
                    '<input type="number" step="1" class="azce-input is-mono" id="azpkNewId" value="' + escHtml(ui.newId) + '">' +
                  "</div>" +
                  '<div class="azce-field">' +
                    '<label class="azce-label">$name</label>' +
                    '<input type="text" class="azce-input" id="azpkNewName" maxlength="63" value="' + escHtml(ui.newName) + '" placeholder="' + escHtml(T("Название пака", "Pack name")) + '">' +
                  "</div>" +
                  '<div class="azce-field">' +
                    '<label class="azce-label">$new_menu</label>' +
                    '<input type="text" class="azce-input is-mono" id="azpkNewMenu" maxlength="255" list="azpkMenuList" value="' + escHtml(ui.newMenu) + '" placeholder="scripts/menu_pack_001.txt" required>' +
                  "</div>" +
                  '<div class="azce-field is-wide">' +
                    '<label class="azce-label">$preview</label>' +
                    '<input type="text" class="azce-input is-mono" id="azpkNewPrev" maxlength="255" list="azpkTexList" value="' + escHtml(ui.newPreview) + '" placeholder="textures/menu/newgame.jpg">' +
                  "</div>" +
                "</div>" +
                '<div class="azpk-create-foot">' +
                  '<label class="azce-check-label">' +
                    '<input type="checkbox" id="azpkNewCreateMenu"' + (ui.newCreateMenu ? " checked" : "") + "> " +
                    escHtml(T("Создать файл меню ($new_menu), если его ещё нет", "Create menu script ($new_menu) if missing")) +
                  "</label>" +
                  '<div style="display:flex;gap:6px">' +
                    '<button type="button" class="azce-btn" id="azpkCreateCancel">' + escHtml(T("Отмена", "Cancel")) + "</button>" +
                    '<button type="submit" class="azce-btn is-primary">' + escHtml(T("Создать пак", "Create pack")) + "</button>" +
                  "</div>" +
                "</div>" +
              "</form>";
          }

          var castlesHtml = "";
          if (!parsed.new_menu) {
            castlesHtml = '<div class="azce-notice is-warn"><span>' + escHtml(T("Укажи $new_menu — движок пропускает .mis файлы без скрипта меню.", "Specify $new_menu — the engine skips .mis files without a menu script.")) + "</span></div>";
          } else if (!menuRec) {
            castlesHtml =
              '<div class="azce-notice is-warn">' +
                "<span>" + escHtml(T("Файл меню не найден: ", "Menu script not found: ")) + "<code>" + escHtml(parsed.new_menu) + "</code></span>" +
                '<button type="button" class="azce-btn is-primary" id="azpkCreateMissingMenu">+ ' + escHtml(T("Создать меню", "Create menu")) + "</button>" +
              "</div>";
          } else if (!menuParsed || !menuParsed.castles.length) {
            castlesHtml =
              '<div class="azce-notice">' +
                "<span>" + escHtml(T("В меню этого пака пока нет замков ($castle_buttons). Перенеси замки из packs.sav или добавь их в Menu Editor.", "This pack's menu has no castles ($castle_buttons) yet. Move castles from packs.sav or add them in Menu Editor.")) + "</span>" +
                '<button type="button" class="azce-btn" id="azpkOpenPacksSavEmpty">↗ packs.sav</button>' +
              "</div>";
          } else {
            var rows = menuParsed.castles.map(function (c, i) {
              var unlocked = !!unlockedSet[c.id];
              return (
                "<tr>" +
                  '<td class="azce-cell-idx">' + i + "</td>" +
                  '<td class="is-mono" style="font-family:var(--font-mono);font-size:11px">' + escHtml(c.id) + "</td>" +
                  '<td class="is-mono" style="font-family:var(--font-mono);font-size:11px;color:#94a3b8">' + escHtml(c.startLevel || "—") + "</td>" +
                  '<td style="width:90px">' +
                    '<span class="azce-pill ' + (unlocked ? "is-fmt" : "") + '">' +
                      escHtml(unlocked ? T("Открыт", "Unlocked") : T("Закрыт", "Locked")) +
                    "</span>" +
                  "</td>" +
                "</tr>"
              );
            }).join("");
            castlesHtml =
              '<table class="azce-table">' +
                "<thead><tr>" +
                  '<th style="width:34px;text-align:right">#</th>' +
                  "<th>ID Castle</th>" +
                  "<th>$start_level</th>" +
                  "<th>packs.sav</th>" +
                "</tr></thead>" +
                "<tbody>" + rows + "</tbody>" +
              "</table>";
          }

          var actionsHtml =
            '<button type="button" class="azce-btn ' + (ui.dirty ? "is-dirty" : "is-primary") + '" id="azpkBtnSave"' + (ui.dirty ? "" : " disabled") + ' title="Ctrl+S">' +
              escHtml(ui.dirty ? T("Сохранить *", "Save *") : T("Сохранить", "Save")) +
            "</button>" +
            '<button type="button" class="azce-btn azce-btn-icon" id="azpkBtnUndo"' + (undoStack.length ? "" : " disabled") + ' title="' + escHtml(T("Отменить (Ctrl+Z)", "Undo (Ctrl+Z)")) + '">↶</button>' +
            '<button type="button" class="azce-btn azce-btn-icon" id="azpkBtnRedo"' + (redoStack.length ? "" : " disabled") + ' title="' + escHtml(T("Повторить (Ctrl+Y)", "Redo (Ctrl+Y)")) + '">↷</button>' +
            (ctx.onReload ? '<button type="button" class="azce-btn" id="azpkBtnReload" title="' + escHtml(T("Перечитать", "Reload")) + '">↻</button>' : "") +
            (isMem && ctx.onCopyToResmod ? '<button type="button" class="azce-btn" id="azpkBtnResmod"' + (ctx.hasProject ? "" : " disabled") + ">→ resmod/</button>" : "") +
            (isMem && ctx.onRevert ? '<button type="button" class="azce-btn" id="azpkBtnRevert"' + (ctx.hasOriginal ? "" : " disabled") + ">↩ " + escHtml(T("Откат", "Revert")) + "</button>" : "") +
            '<button type="button" class="azce-btn" id="azpkBtnDownload" title="' + escHtml(T("Скачать", "Download")) + '">↓</button>' +
            (ctx.onSwitchToCode ? '<button type="button" class="azce-btn" id="azpkBtnCode" title="' + escHtml(T("Открыть как текст", "Switch to code")) + '">' + escHtml(T("Код", "Code")) + "</button>" : "");

          root.innerHTML =
            '<div class="azce-head">' +
              '<div class="azce-head-left">' +
                '<div class="azce-title-row">' +
                  '<span class="azce-pill ' + (isMem ? "is-memfs" : "is-proj") + '">' + (isMem ? "MEMFS" : escHtml(T("ПРОЕКТ", "PROJECT"))) + "</span>" +
                  '<span class="azce-pill is-fmt">PACK · .MIS</span>' +
                  (curPackIdx >= 0 ? '<span class="azce-pill">#' + curPackIdx + "</span>" : "") +
                  '<span class="azce-path" title="' + escHtml((isMem ? "/" : "") + ctx.path) + '">' + escHtml((isMem ? "/" : "") + ctx.path) + "</span>" +
                "</div>" +
                '<div class="azce-meta-row">' +
                  "<span>" + escHtml(T("Паков в игре:", "Packs in game:")) + " " + packs.length + "</span>" +
                  "<span>·</span>" +
                  "<span>" + escHtml(T("Замков в меню:", "Menu castles:")) + " " + (menuParsed ? menuParsed.castles.length : 0) + "</span>" +
                "</div>" +
              "</div>" +
              '<div class="azce-head-actions">' + actionsHtml + "</div>" +
            "</div>" +
            '<div class="azce-runtime-bar' + (isGameRunning() ? "" : " hidden") + '" id="azpkRuntimeNotice">' +
              '<span>' + escHtml(T("Игра читает список pack_*.mis один раз при запуске. Чтобы новые паки появились в игре, перезапусти её.", "The engine scans pack_*.mis once on startup. Restart the game to load new or edited packs.")) + "</span>" +
              '<button type="button" class="azce-btn is-primary" id="azpkBtnRestartGame">↻ ' + escHtml(T("Перезапустить игру", "Restart game")) + "</button>" +
            "</div>" +
            '<datalist id="azpkMenuList">' + menuFiles.map(function (p) { return '<option value="' + escHtml(p) + '">'; }).join("") + "</datalist>" +
            '<datalist id="azpkTexList">' + texFiles.map(function (p) { return '<option value="' + escHtml(p) + '">'; }).join("") + "</datalist>" +
            '<div class="azce-scroll">' +
              '<div class="azce-section">' +
                '<div class="azce-section-head">' +
                  '<span class="azce-section-title">' + escHtml(T("Все паки карт (pack_*.mis)", "All map packs (pack_*.mis)")) + " · " + packs.length + "</span>" +
                  '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                    '<button type="button" class="azce-btn" id="azpkOpenPacksSav">↗ packs.sav</button>' +
                    '<button type="button" class="azce-btn is-primary" id="azpkBtnNewPack">+ ' + escHtml(T("Новый пак", "New pack")) + "</button>" +
                  "</div>" +
                "</div>" +
                createFormHtml +
                '<div class="azpk-cards">' + (packsCardsHtml || '<div class="azce-notice"><span>' + escHtml(T("Паки .mis не найдены", "No .mis packs found")) + "</span></div>") + "</div>" +
              "</div>" +
              '<div class="azce-section">' +
                '<div class="azce-section-head">' +
                  '<span class="azce-section-title">' + escHtml(T("Параметры пака", "Pack properties")) + "</span>" +
                "</div>" +
                '<div class="azpk-prop-layout">' +
                  '<div class="azce-form-grid" style="flex:1">' +
                    '<div class="azce-field">' +
                      '<label class="azce-label"><span>$id</span><code>int32</code></label>' +
                      '<input type="number" step="1" class="azce-input is-mono" id="azpkInpId" value="' + escHtml(parsed.id) + '">' +
                    "</div>" +
                    '<div class="azce-field">' +
                      '<label class="azce-label"><span>$name</span><code id="azpkNameLen">' + cp1251ByteLen(parsed.name) + '/63</code></label>' +
                      '<input type="text" class="azce-input" id="azpkInpName" maxlength="63" value="' + escHtml(parsed.name) + '" placeholder="Standard pack">' +
                    "</div>" +
                    '<div class="azce-field is-wide">' +
                      '<label class="azce-label"><span>$new_menu</span><code>IDM_NEW_GAME</code></label>' +
                      '<div class="azpk-input-row">' +
                        '<input type="text" class="azce-input is-mono" id="azpkInpMenu" maxlength="255" list="azpkMenuList" value="' + escHtml(parsed.new_menu) + '" placeholder="scripts/menu_std_new.txt">' +
                        '<button type="button" class="azce-btn" id="azpkJumpMenu"' + (parsed.new_menu ? "" : " disabled") + ' title="' + escHtml(T("Открыть меню пака", "Open pack menu")) + '">↗ ' + escHtml(T("Меню", "Menu")) + "</button>" +
                      "</div>" +
                    "</div>" +
                    '<div class="azce-field is-wide">' +
                      '<label class="azce-label"><span>$preview</span><code>IDM_PACKS</code></label>' +
                      '<div class="azpk-input-row">' +
                        '<input type="text" class="azce-input is-mono" id="azpkInpPreview" maxlength="255" list="azpkTexList" value="' + escHtml(parsed.preview) + '" placeholder="textures/menu/newgame.jpg">' +
                        '<button type="button" class="azce-btn" id="azpkJumpPreview"' + (parsed.preview ? "" : " disabled") + ' title="' + escHtml(T("Открыть текстуру превью", "Open preview texture")) + '">↗ ' + escHtml(T("Текстура", "Texture")) + "</button>" +
                      "</div>" +
                    "</div>" +
                  "</div>" +
                  '<div class="azpk-preview-box">' +
                    (prevUrl
                      ? ('<img src="' + prevUrl + '" alt="' + escHtml(parsed.preview) + '">')
                      : ('<div class="azpk-preview-empty">' + escHtml(T("Нет превью", "No preview")) + "</div>")) +
                    '<div class="azpk-preview-cap">' + escHtml(parsed.preview || "—") + "</div>" +
                  "</div>" +
                "</div>" +
              "</div>" +
              '<div class="azce-section">' +
                '<div class="azce-section-head">' +
                  '<span class="azce-section-title">' + escHtml(T("Замки в этом паке", "Castles in this pack")) + " (" + (menuParsed ? menuParsed.castles.length : 0) + ")</span>" +
                  '<button type="button" class="azce-btn" id="azpkRefreshCastles">↻ ' + escHtml(T("Обновить", "Refresh")) + "</button>" +
                "</div>" +
                castlesHtml +
              "</div>" +
            "</div>";

          wireEvents(packs);
        }

        function wireEvents(packs) {
          var bSave = root.querySelector("#azpkBtnSave");
          if (bSave) bSave.addEventListener("click", doSave);
          var bUndo = root.querySelector("#azpkBtnUndo");
          if (bUndo) bUndo.addEventListener("click", doUndo);
          var bRedo = root.querySelector("#azpkBtnRedo");
          if (bRedo) bRedo.addEventListener("click", doRedo);
          var bRel = root.querySelector("#azpkBtnReload");
          if (bRel) bRel.addEventListener("click", function () { if (ctx.onReload) ctx.onReload(); });
          var bRes = root.querySelector("#azpkBtnResmod");
          if (bRes) bRes.addEventListener("click", function () { if (ctx.onCopyToResmod) ctx.onCopyToResmod(); });
          var bRev = root.querySelector("#azpkBtnRevert");
          if (bRev) bRev.addEventListener("click", function () { if (ctx.onRevert) ctx.onRevert(); });
          var bDl = root.querySelector("#azpkBtnDownload");
          if (bDl) bDl.addEventListener("click", function () { if (ctx.onDownload) ctx.onDownload(); });
          var bCode = root.querySelector("#azpkBtnCode");
          if (bCode) bCode.addEventListener("click", function () { if (ctx.onSwitchToCode) ctx.onSwitchToCode(); });

          var bRestart = root.querySelector("#azpkBtnRestartGame");
          if (bRestart) bRestart.addEventListener("click", function () {
            var prep = ui.dirty ? doSave() : Promise.resolve();
            prep.then(function () {
              if (win.AzPlaygroundRuntime) win.AzPlaygroundRuntime.restartGame(true);
            });
          });

          var bOpenSav = root.querySelector("#azpkOpenPacksSav");
          if (bOpenSav) bOpenSav.addEventListener("click", function () { openAssetPath("packs.sav"); });
          var bOpenSavEmpty = root.querySelector("#azpkOpenPacksSavEmpty");
          if (bOpenSavEmpty) bOpenSavEmpty.addEventListener("click", function () { openAssetPath("packs.sav"); });
          var bRefCastles = root.querySelector("#azpkRefreshCastles");
          if (bRefCastles) bRefCastles.addEventListener("click", renderAll);

          var bNew = root.querySelector("#azpkBtnNewPack");
          if (bNew) bNew.addEventListener("click", function () {
            ui.createOpen = !ui.createOpen;
            if (ui.createOpen) {
              var sug = nextPackSuggestion(packs);
              ui.newFile = sug.file;
              ui.newId = sug.id;
              ui.newName = sug.name;
              ui.newMenu = sug.new_menu;
              ui.newPreview = sug.preview;
              ui.newCreateMenu = true;
            }
            renderAll();
            var nf = root.querySelector("#azpkNewName");
            if (nf) { nf.focus(); nf.select(); }
          });

          var createForm = root.querySelector("#azpkCreateForm");
          if (createForm) {
            var closeCreate = function () { ui.createOpen = false; renderAll(); };
            var bc1 = root.querySelector("#azpkCreateClose");
            var bc2 = root.querySelector("#azpkCreateCancel");
            if (bc1) bc1.addEventListener("click", closeCreate);
            if (bc2) bc2.addEventListener("click", closeCreate);
            var inpFile = root.querySelector("#azpkNewFile");
            var inpMenu = root.querySelector("#azpkNewMenu");
            if (inpFile && inpMenu) {
              inpFile.addEventListener("input", function () {
                ui.newFile = this.value;
              });
            }
            createForm.addEventListener("submit", function (ev) {
              ev.preventDefault();
              var fVal = (root.querySelector("#azpkNewFile").value || "").trim();
              var idVal = parseInt(root.querySelector("#azpkNewId").value, 10) || 1;
              var nmVal = (root.querySelector("#azpkNewName").value || "").trim() || fVal.replace(/\.mis$/i, "");
              var mnVal = (root.querySelector("#azpkNewMenu").value || "").trim();
              var prVal = (root.querySelector("#azpkNewPrev").value || "").trim();
              var mkMenu = !!root.querySelector("#azpkNewCreateMenu").checked;
              var res = createNewPack(win, {
                file: fVal,
                id: idVal,
                name: nmVal,
                new_menu: mnVal,
                preview: prVal,
                createMenu: mkMenu,
                source: ctx.source
              });
              if (!res.ok) {
                if (typeof ctx.onNotify === "function") ctx.onNotify(T("Не удалось создать пак", "Failed to create pack"), res.error, "err");
                return;
              }
              ui.createOpen = false;
              if (typeof ctx.onNotify === "function") {
                ctx.onNotify(
                  T("Пак создан", "Pack created"),
                  res.file + (res.menuCreated ? (" + " + res.menuFile) : ""),
                  "ok"
                );
              }
              var openNew = function () {
                if (res.projectPath && win.AzIde && typeof win.AzIde.openFile === "function") {
                  win.AzIde.openFile(res.projectPath);
                } else if (win.AzIde && typeof win.AzIde.openGameFile === "function") {
                  win.AzIde.openGameFile(res.file);
                } else {
                  renderAll();
                }
              };
              if (res.promise) res.promise.then(openNew);
              else openNew();
            });
          }

          var cards = root.querySelectorAll(".azpk-card");
          for (var i = 0; i < cards.length; i++) {
            cards[i].addEventListener("click", function (ev) {
              var delBtn = ev.target.closest("[data-pk-del]");
              if (delBtn) {
                ev.stopPropagation();
                var targetFile = delBtn.getAttribute("data-pk-del");
                if (ui.deleteArmedFile !== targetFile) {
                  ui.deleteArmedFile = targetFile;
                  renderAll();
                  return;
                }
                ui.deleteArmedFile = "";
                if (win.AzGameFs && win.AzGameFs.deleteFile(targetFile)) {
                  if (typeof ctx.onNotify === "function") {
                    ctx.onNotify(T("Пак удалён", "Pack deleted"), "/" + targetFile, "info");
                  }
                  if (targetFile.toLowerCase() === normRel(ctx.path).toLowerCase()) {
                    var remPacks = discoverPacks(win);
                    if (remPacks.length && win.AzIde && typeof win.AzIde.openGameFile === "function") {
                      win.AzIde.openGameFile(remPacks[0].file);
                    }
                  } else {
                    renderAll();
                  }
                }
                return;
              }
              var f = this.getAttribute("data-pk-open");
              var src = this.getAttribute("data-pk-src");
              var proj = this.getAttribute("data-pk-proj");
              if (src === "project" && proj && win.AzIde && typeof win.AzIde.openFile === "function") {
                win.AzIde.openFile(proj);
              } else if (f && win.AzIde && typeof win.AzIde.openGameFile === "function") {
                win.AzIde.openGameFile(f);
              }
            });
          }

          var inpId = root.querySelector("#azpkInpId");
          if (inpId) inpId.addEventListener("input", function () {
            var n = parseInt(this.value, 10);
            applyFields({ id: Number.isFinite(n) ? n : 0 }, "id");
          });

          var inpName = root.querySelector("#azpkInpName");
          if (inpName) inpName.addEventListener("input", function () {
            var v = this.value;
            applyFields({ name: v }, "name");
            var lenEl = root.querySelector("#azpkNameLen");
            if (lenEl) lenEl.textContent = cp1251ByteLen(v) + "/63";
          });

          var inpMenu = root.querySelector("#azpkInpMenu");
          if (inpMenu) {
            inpMenu.addEventListener("input", function () {
              applyFields({ new_menu: normRel(this.value) }, "new_menu");
              var jm = root.querySelector("#azpkJumpMenu");
              if (jm) jm.disabled = !this.value.trim();
            });
            inpMenu.addEventListener("change", function () { renderAll(); });
          }

          var inpPrev = root.querySelector("#azpkInpPreview");
          if (inpPrev) {
            inpPrev.addEventListener("input", function () {
              applyFields({ preview: normRel(this.value) }, "preview");
              var jp = root.querySelector("#azpkJumpPreview");
              if (jp) jp.disabled = !this.value.trim();
            });
            inpPrev.addEventListener("change", function () { renderAll(); });
          }

          var jMenu = root.querySelector("#azpkJumpMenu");
          if (jMenu) jMenu.addEventListener("click", function () { openAssetPath(parsed.new_menu); });
          var jPrev = root.querySelector("#azpkJumpPreview");
          if (jPrev) jPrev.addEventListener("click", function () { openAssetPath(parsed.preview); });

          var bCreateMiss = root.querySelector("#azpkCreateMissingMenu");
          if (bCreateMiss) bCreateMiss.addEventListener("click", function () {
            var target = normRel(parsed.new_menu);
            if (!target) return;
            var stdRec = readAssetText(win, "scripts/menu_std_new.txt");
            var txt = buildEmptyPackMenuText(stdRec ? stdRec.text : "");
            if (writeAssetText(win, target, txt, ctx.source === "project")) {
              if (typeof ctx.onNotify === "function") ctx.onNotify(T("Меню создано", "Menu created"), target, "ok");
              renderAll();
            }
          });
        }

        renderAll();

        return {
          onTextUpdate: function (nextText) {
            rawText = String(nextText || "");
            parsed = parsePackMis(rawText);
            lastEditKey = "";
            renderAll();
          },
          onDirtyChange: function (dirty) {
            ui.dirty = !!dirty;
            syncHeaderButtons();
          },
          onActivate: function () {
            onRuntimeState();
            if (!ui.createOpen) renderAll();
          },
          onI18n: function () {
            renderAll();
          },
          dispose: function () {
            revokeBlobs();
            document.removeEventListener("keydown", onKeyDown);
            win.removeEventListener("az-runtime-state", onRuntimeState);
          }
        };
      }
    });
  }

  return {
    STANDARD_SCORE_LEVELS: STANDARD_SCORE_LEVELS,
    STANDARD_CASTLE_IDS: STANDARD_CASTLE_IDS,
    stripCommentsKeepLayout: stripCommentsKeepLayout,
    parsePackMis: parsePackMis,
    buildPackMisText: buildPackMisText,
    updatePackMisText: updatePackMisText,
    parseMenuCastles: parseMenuCastles,
    parseCastlesListLevels: parseCastlesListLevels,
    removeCastleFromMenuText: removeCastleFromMenuText,
    insertCastleIntoMenuText: insertCastleIntoMenuText,
    buildEmptyPackMenuText: buildEmptyPackMenuText,
    discoverPacks: discoverPacks,
    nextPackSuggestion: nextPackSuggestion,
    createNewPack: createNewPack,
    moveCastleBetweenPacks: moveCastleBetweenPacks,
    collectAvailableScoreLevels: collectAvailableScoreLevels,
    listAssetPaths: listAssetPaths,
    readAssetText: readAssetText,
    writeAssetText: writeAssetText,
    _registerEditor: registerEditor
  };
});
