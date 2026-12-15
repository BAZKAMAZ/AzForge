/* ==========================================================================
 * AzForge Studio — AzScript AST, Comment-Preserving Block Editor & Level Data
 * (custom/level/level-script.js)
 *
 * UMD module (window.AzLevelScript + module.exports).
 * Ports LevelScript, ScriptDoc, Regex::ApplyBlockEdits, LevelData,
 * ParseMonsterRes, ParseBonusRes, DemoInfo/Spline, CtrlTiming, and NoteTiming.
 * ========================================================================== */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.AzLevelScript = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  var REMOVE_PROP = "\x00__REMOVE__";

  /* ---------- Numeric & String Formatting ---------- */
  function toFloat(s, def) {
    if (s == null || s === "") return def == null ? 0 : def;
    var n = parseFloat(String(s));
    return isFinite(n) ? n : (def == null ? 0 : def);
  }

  function formatNum(v) {
    var n = Number(v);
    if (!isFinite(n)) return "0";
    var s = n.toFixed(4);
    if (s.indexOf(".") !== -1) {
      s = s.replace(/0+$/, "").replace(/\.$/, "");
    }
    return (s === "-0" || s === "") ? "0" : s;
  }

  function quote(s) {
    return '"' + String(s == null ? "" : s) + '"';
  }

  function detectLineBreak(text) {
    return String(text || "").indexOf("\r\n") !== -1 ? "\r\n" : "\n";
  }

  function lineStartOf(text, pos) {
    if (pos <= 0) return 0;
    var nl = text.lastIndexOf("\n", pos - 1);
    return nl === -1 ? 0 : nl + 1;
  }

  function lineEndOf(text, pos) {
    var nl = text.indexOf("\n", pos);
    return nl === -1 ? text.length : nl + 1;
  }

  function lineNumberAt(text, offset) {
    var lim = Math.min(Math.max(0, offset | 0), text.length);
    var line = 1;
    for (var i = 0; i < lim; i++) {
      if (text.charCodeAt(i) === 10) line++;
    }
    return line;
  }

  /* ---------- ScriptNode & Lexer / AST Parser ---------- */
  function ScriptNode(key) {
    this.key = key || "";
    this.values = [];
    this.quoted = false;
    this.begin = 0;
    this.valueEnd = 0;
    this.open = -1;
    this.close = -1;
    this.children = [];
  }

  ScriptNode.prototype.isBlock = function () {
    return this.open !== -1;
  };

  ScriptNode.prototype.find = function (name) {
    for (var i = 0; i < this.children.length; i++) {
      if (this.children[i].key === name) return this.children[i];
    }
    return null;
  };

  ScriptNode.prototype.findAll = function (name) {
    var out = [];
    for (var i = 0; i < this.children.length; i++) {
      if (this.children[i].key === name) out.push(this.children[i]);
    }
    return out;
  };

  ScriptNode.prototype.str = function (name, def) {
    var n = this.find(name);
    return (n && n.values.length > 0) ? n.values[0] : (def == null ? "" : def);
  };

  ScriptNode.prototype.num = function (name, def, index) {
    var n = this.find(name);
    var idx = index || 0;
    return (n && idx < n.values.length) ? toFloat(n.values[idx], def) : (def == null ? 0 : def);
  };

  ScriptNode.prototype.nums = function (name, out, count) {
    var n = this.find(name);
    if (!n || n.values.length < count) return false;
    for (var i = 0; i < count; i++) {
      out[i] = toFloat(n.values[i], out[i]);
    }
    return true;
  };

  ScriptNode.prototype.has = function (name) {
    return this.find(name) !== null;
  };

  function parseScript(text) {
    var t = String(text == null ? "" : text);
    var len = t.length;
    var root = new ScriptNode("");
    root.close = len;
    var stack = [root];
    var last = null;
    var p = 0;

    function skipSpaceAndComments() {
      while (p < len) {
        var c = t.charCodeAt(p);
        if (c === 32 || c === 9 || c === 13 || c === 10) { p++; continue; }
        if (c === 59) { // ';' line comment
          p++;
          while (p < len && t.charCodeAt(p) !== 10) p++;
          continue;
        }
        if (c === 47 && p + 1 < len) {
          var c2 = t.charCodeAt(p + 1);
          if (c2 === 47) { // //
            p += 2;
            while (p < len && t.charCodeAt(p) !== 10) p++;
            continue;
          }
          if (c2 === 42) { // /* */
            var e = t.indexOf("*/", p + 2);
            p = e === -1 ? len : e + 2;
            continue;
          }
        }
        break;
      }
    }

    function skipOrphanBlock() {
      var depth = 1;
      while (p < len && depth > 0) {
        skipSpaceAndComments();
        if (p >= len) break;
        var ch = t.charCodeAt(p);
        if (ch === 34) {
          var q = t.indexOf('"', p + 1);
          p = q === -1 ? len : q + 1;
        } else if (ch === 123) {
          depth++;
          p++;
        } else if (ch === 125) {
          depth--;
          p++;
        } else {
          p++;
        }
      }
    }

    while (p < len) {
      skipSpaceAndComments();
      if (p >= len) break;
      var begin = p;
      var c = t.charCodeAt(p);

      if (c === 123) { // '{'
        p++;
        if (last && !last.isBlock() && last.values.length === 0) {
          last.open = begin;
          stack.push(last);
          last = null;
        } else {
          // Orphan block (e.g. header "$bonus" / "$lift" commented out with // or ;)
          skipOrphanBlock();
          last = null;
        }
        continue;
      }
      if (c === 125) { // '}'
        p++;
        if (stack.length > 1) {
          stack[stack.length - 1].close = begin;
          stack.pop();
        }
        last = null;
        continue;
      }
      if (c === 34) { // '"'
        // Guard against orphan closing quotes left behind when the first line of a multiline string
        // was commented out with // (e.g. `//$end_title "GREEN PART 1\nCOMPLETED"` in level_1.txt).
        if (p > 0) {
          var prevC = t.charCodeAt(p - 1);
          if (prevC !== 32 && prevC !== 9 && prevC !== 13 && prevC !== 10 && prevC !== 123 && prevC !== 125) {
            p++;
            continue;
          }
        }
        var q = t.indexOf('"', p + 1);
        var stop = q === -1 ? len : q;
        var sval = t.slice(p + 1, stop);
        p = q === -1 ? len : q + 1;
        if (last) {
          if (last.values.length === 0) last.quoted = true;
          last.values.push(sval);
          last.valueEnd = p;
        }
        continue;
      }

      var isKey = (c === 36); // '$'
      var e = p + (isKey ? 1 : 0);
      while (e < len) {
        var ch = t.charCodeAt(e);
        if (ch === 32 || ch === 9 || ch === 13 || ch === 10 || ch === 123 || ch === 125 || ch === 34 || ch === 59) break;
        if (ch === 47 && e + 1 < len) {
          var nx = t.charCodeAt(e + 1);
          if (nx === 47 || nx === 42) break;
        }
        if (isKey && ch === 36) break;
        e++;
      }
      var tok = t.slice(p + (isKey ? 1 : 0), e);
      p = e;

      if (isKey) {
        var node = new ScriptNode(tok);
        node.begin = begin;
        node.valueEnd = e;
        stack[stack.length - 1].children.push(node);
        last = node;
      } else if (last) {
        last.values.push(tok);
        last.valueEnd = e;
      }
    }

    return root;
  }

  /* ---------- Comment-Preserving Block Edits (Regex::ApplyBlockEdits) ---------- */
  function isKeyChar(code) {
    return (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      code === 95;
  }

  function skipCommentIn(b, i) {
    if (i >= b.length) return i;
    var c1 = b.charCodeAt(i);
    if (c1 === 59) {
      var nl0 = b.indexOf("\n", i);
      return nl0 === -1 ? b.length : nl0;
    }
    if (i + 1 >= b.length || c1 !== 47) return i;
    var c2 = b.charCodeAt(i + 1);
    if (c2 === 47) {
      var nl = b.indexOf("\n", i);
      return nl === -1 ? b.length : nl;
    }
    if (c2 === 42) {
      var e = b.indexOf("*/", i + 2);
      return e === -1 ? b.length : e + 2;
    }
    return i;
  }

  function findTopLevelKey(b, key) {
    var depth = 0;
    var inStr = false;
    var klen = key.length;
    for (var i = 0; i < b.length; i++) {
      var c = b.charCodeAt(i);
      if (inStr) { if (c === 34) inStr = false; continue; }
      if (c === 34) { inStr = true; continue; }
      var afterC = skipCommentIn(b, i);
      if (afterC !== i) { i = afterC - 1; continue; }
      if (c === 123) { depth++; continue; }
      if (c === 125) { depth--; continue; }
      if (depth === 0 && c === 36 && b.slice(i, i + klen) === key) {
        var after = i + klen;
        if (after >= b.length || !isKeyChar(b.charCodeAt(after))) return i;
      }
    }
    return -1;
  }

  function detectIndent(b) {
    var lineStart = 0;
    while (lineStart < b.length) {
      var lineEnd = b.indexOf("\n", lineStart);
      if (lineEnd === -1) lineEnd = b.length;
      var first = lineStart;
      while (first < lineEnd) {
        var c = b.charCodeAt(first);
        if (c !== 32 && c !== 9 && c !== 13) break;
        first++;
      }
      if (first < lineEnd) return b.slice(lineStart, first);
      lineStart = lineEnd + 1;
    }
    return "\t\t";
  }

  function findSubBlock(b, keyEnd) {
    var open = keyEnd;
    while (open < b.length) {
      var c = b.charCodeAt(open);
      if (c === 32 || c === 9 || c === 13 || c === 10) { open++; continue; }
      var afterC = skipCommentIn(b, open);
      if (afterC === open) break;
      open = afterC;
    }
    if (open >= b.length || b.charCodeAt(open) !== 123) return null;
    var depth = 1;
    var inStr = false;
    for (var i = open + 1; i < b.length; i++) {
      var ch = b.charCodeAt(i);
      if (inStr) { if (ch === 34) inStr = false; continue; }
      if (ch === 34) { inStr = true; continue; }
      var ac = skipCommentIn(b, i);
      if (ac !== i) { i = ac - 1; continue; }
      if (ch === 123) depth++;
      else if (ch === 125 && --depth === 0) return { begin: open + 1, end: i };
    }
    return null;
  }

  function findValueRange(b, keyEnd) {
    var sub = findSubBlock(b, keyEnd);
    if (sub) return { valueBegin: sub.begin, valueEnd: sub.end, end: sub.end + 1, block: true };
    var v = keyEnd;
    while (v < b.length && (b.charCodeAt(v) === 32 || b.charCodeAt(v) === 9)) v++;
    if (v < b.length && b.charCodeAt(v) === 34) {
      var q = b.indexOf('"', v + 1);
      if (q === -1) return { valueBegin: v + 1, valueEnd: b.length, end: b.length, block: false };
      return { valueBegin: v + 1, valueEnd: q, end: q + 1, block: false };
    }
    var e = v;
    while (e < b.length) {
      var c = b.charCodeAt(e);
      if (c === 13 || c === 10 || c === 36 || c === 125 || skipCommentIn(b, e) !== e) break;
      e++;
    }
    while (e > v && (b.charCodeAt(e - 1) === 32 || b.charCodeAt(e - 1) === 9)) e--;
    return { valueBegin: v, valueEnd: e, end: e, block: false };
  }

  function formatSubBlock(value, lb, indent) {
    var inner = value.slice(1);
    if (inner.length > 0 && inner.charAt(inner.length - 1) === "}") {
      inner = inner.slice(0, -1);
    }
    var out = lb + indent + "{";
    var lines = inner.split("\n");
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      out += lb + indent + "\t" + line;
    }
    return out + lb + indent + "}";
  }

  function eraseProp(b, keyPos, end) {
    var ls = keyPos;
    while (ls > 0 && (b.charCodeAt(ls - 1) === 32 || b.charCodeAt(ls - 1) === 9)) ls--;
    var le = end;
    while (le < b.length && (b.charCodeAt(le) === 32 || b.charCodeAt(le) === 9)) le++;
    if (le < b.length && (b.charCodeAt(le) === 59 || (le + 1 < b.length && b.charCodeAt(le) === 47 && b.charCodeAt(le + 1) === 47))) {
      le = skipCommentIn(b, le);
    }
    if (le > 0 && le <= b.length && b.charCodeAt(le - 1) === 13) le--;
    var wholeLine = (ls === 0 || b.charCodeAt(ls - 1) === 10) &&
      (le >= b.length || b.charCodeAt(le) === 13 || b.charCodeAt(le) === 10);
    if (!wholeLine) {
      return b.slice(0, keyPos) + b.slice(end);
    }
    if (ls > 0) {
      ls--;
      if (ls > 0 && b.charCodeAt(ls - 1) === 13) ls--;
    } else {
      if (le < b.length && b.charCodeAt(le) === 13) le++;
      if (le < b.length && b.charCodeAt(le) === 10) le++;
    }
    return b.slice(0, ls) + b.slice(le);
  }

  function setBlockProp(block, keyPath, value) {
    var remove = (value === REMOVE_PROP);
    var subBlock = !remove && value.length > 0 && value.charAt(0) === "{";
    var lb = detectLineBreak(block);
    var indent = detectIndent(block);

    var slash = keyPath.indexOf("/");
    if (slash !== -1) {
      var head = keyPath.slice(0, slash);
      var rest = keyPath.slice(slash + 1);
      var headPos = findTopLevelKey(block, head);
      if (headPos !== -1) {
        var subRange = findSubBlock(block, headPos + head.length);
        if (subRange) {
          var sub = setBlockProp(block.slice(subRange.begin, subRange.end), rest, value);
          return block.slice(0, subRange.begin) + sub + block.slice(subRange.end);
        }
      }
      if (remove) return block;
      var newSub = lb + indent + "\t" + rest +
        (subBlock ? formatSubBlock(value, lb, indent + "\t") : (" " + value)) + lb + indent;
      return lb + indent + head + lb + indent + "{" + newSub + "}" + block;
    }

    var keyPos = findTopLevelKey(block, keyPath);
    if (keyPos === -1) {
      if (remove) return block;
      return lb + indent + keyPath +
        (subBlock ? formatSubBlock(value, lb, indent) : (" " + value)) + block;
    }

    var keyEnd = keyPos + keyPath.length;
    var range = findValueRange(block, keyEnd);
    if (remove) return eraseProp(block, keyPos, range.end);
    if (subBlock || range.block) {
      var repl = keyPath + (subBlock ? formatSubBlock(value, lb, indent) : (" " + value));
      return block.slice(0, keyPos) + repl + block.slice(range.end);
    }

    var v = keyEnd;
    while (v < block.length && (block.charCodeAt(v) === 32 || block.charCodeAt(v) === 9)) v++;
    var sep = v > keyEnd ? block.slice(keyEnd, v) : " ";
    return block.slice(0, keyPos) + keyPath + sep + value + block.slice(range.end);
  }

  function editBlockText(text, block, props) {
    if (!block || !block.isBlock() || block.close < 0 || block.close > text.length) return null;
    var begin = block.open + 1;
    var end = block.close;
    var inner = text.slice(begin, end);
    var updated = inner;
    for (var i = 0; i < props.length; i++) {
      var pair = props[i];
      var key = String(pair[0] || "");
      var val = String(pair[1] == null ? "" : pair[1]);
      var parts = key.split("/");
      var fullPath = parts.map(function (p) { return p.charAt(0) === "$" ? p : ("$" + p); }).join("/");
      updated = setBlockProp(updated, fullPath, val);
    }
    if (updated === inner) return null;
    return text.slice(0, begin) + updated + text.slice(end);
  }

  function appendBlockText(text, parent, blockText) {
    var lb = detectLineBreak(text);
    var normBlock = String(blockText || "").replace(/\r?\n/g, lb);
    if (parent && parent.isBlock() && parent.close >= 0 && parent.close <= text.length) {
      var ls = lineStartOf(text, parent.close);
      var lines = normBlock.split(lb);
      var indented = "";
      for (var i = 0; i < lines.length; i++) {
        if (i === lines.length - 1 && lines[i] === "") break;
        if (lines[i].length > 0) indented += "\t" + lines[i];
        indented += lb;
      }
      return text.slice(0, ls) + indented + text.slice(ls);
    }
    var out = text;
    if (out.length > 0 && out.charAt(out.length - 1) !== "\n") out += lb;
    out += (out.length > 0 ? lb : "") + normBlock;
    if (out.length > 0 && out.charAt(out.length - 1) !== "\n") out += lb;
    return out;
  }

  function insertAfterText(text, node, blockText) {
    var end = node.isBlock() ? node.close + 1 : node.valueEnd;
    if (end > text.length) return text;
    var lb = detectLineBreak(text);
    var from = lineStartOf(text, node.begin);
    var i = from;
    while (i < text.length && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) i++;
    var indent = text.slice(from, i);
    var nl = text.indexOf("\n", end);
    end = nl === -1 ? text.length : nl + 1;
    var ins = (end === text.length && text.length > 0 && text.charAt(text.length - 1) !== "\n") ? lb : "";
    var lines = String(blockText || "").replace(/\r?\n/g, lb).split(lb);
    for (var k = 0; k < lines.length; k++) {
      if (k === lines.length - 1 && lines[k] === "") break;
      if (lines[k].length > 0) ins += indent + lines[k];
      ins += lb;
    }
    return text.slice(0, end) + ins + text.slice(end);
  }

  function removeBlockText(text, block) {
    var begin = block.begin;
    var end = block.isBlock() ? block.close + 1 : block.valueEnd;
    if (end > text.length || begin >= end) return text;
    var from = lineStartOf(text, begin);
    var f = from;
    while (f < text.length && (text.charCodeAt(f) === 32 || text.charCodeAt(f) === 9)) f++;
    if (f === begin) begin = from;
    var nl = text.indexOf("\n", end);
    if (nl !== -1) {
      var e = end;
      while (e < nl && (text.charCodeAt(e) === 32 || text.charCodeAt(e) === 9 || text.charCodeAt(e) === 13)) e++;
      if (e === nl) end = nl + 1;
    }
    return text.slice(0, begin) + text.slice(end);
  }

  function applyTextEdits(text, edits) {
    var list = edits.map(function (it) {
      return Array.isArray(it) ? it : [it.begin, it.end, it.withText];
    }).sort(function (a, b) { return b[0] - a[0]; });
    var out = text;
    for (var i = 0; i < list.length; i++) {
      var b = list[i][0], e = list[i][1], w = list[i][2];
      if (b <= e && e <= out.length) {
        out = out.slice(0, b) + w + out.slice(e);
      }
    }
    return out;
  }

  /* ---------- ScriptDoc (In-Memory Document with Undo/Redo) ---------- */
  function ScriptDoc(relPath) {
    this.rel = relPath || "";
    this.path = this.rel;
    this.text = "";
    this.root = parseScript("");
    this.undoStack = [];
    this.redoStack = [];
    this.loaded = false;
    this.modified = false;
    this.savedText = "";
    this.version = 0;
  }

  ScriptDoc.prototype.initText = function (relPath, text) {
    this.rel = relPath || this.rel;
    this.path = this.rel;
    this.text = String(text == null ? "" : text);
    this.savedText = this.text;
    this.undoStack = [];
    this.redoStack = [];
    this.loaded = true;
    this.modified = false;
    this.root = parseScript(this.text);
    this.version++;
  };

  ScriptDoc.prototype.createEmpty = function (relPath) {
    this.initText(relPath, "");
  };

  ScriptDoc.prototype.markSaved = function () {
    this.savedText = this.text;
    this.modified = false;
  };

  ScriptDoc.prototype.setText = function (nextText, recordUndo) {
    var val = String(nextText == null ? "" : nextText);
    if (val === this.text) return false;
    if (recordUndo !== false) {
      this.undoStack.push(this.text);
      if (this.undoStack.length > 80) this.undoStack.shift();
      this.redoStack = [];
    }
    this.text = val;
    this.modified = (this.text !== this.savedText);
    this.root = parseScript(this.text);
    this.version++;
    return true;
  };

  ScriptDoc.prototype.editBlock = function (block, props) {
    var next = editBlockText(this.text, block, props);
    if (next === null) return false;
    return this.setText(next, true);
  };

  ScriptDoc.prototype.appendBlock = function (parent, blockText) {
    return this.setText(appendBlockText(this.text, parent, blockText), true);
  };

  ScriptDoc.prototype.insertAfter = function (node, blockText) {
    return this.setText(insertAfterText(this.text, node, blockText), true);
  };

  ScriptDoc.prototype.removeBlock = function (block) {
    return this.setText(removeBlockText(this.text, block), true);
  };

  ScriptDoc.prototype.canUndo = function () {
    return this.undoStack.length > 0;
  };

  ScriptDoc.prototype.canRedo = function () {
    return this.redoStack.length > 0;
  };

  ScriptDoc.prototype.undo = function () {
    if (!this.undoStack.length) return false;
    this.redoStack.push(this.text);
    this.text = this.undoStack.pop();
    this.modified = (this.text !== this.savedText);
    this.root = parseScript(this.text);
    this.version++;
    return true;
  };

  ScriptDoc.prototype.redo = function () {
    if (!this.redoStack.length) return false;
    this.undoStack.push(this.text);
    this.text = this.redoStack.pop();
    this.modified = (this.text !== this.savedText);
    this.root = parseScript(this.text);
    this.version++;
    return true;
  };

  /* ---------- LevelData Parsers ($rooms, $maze, ctrls, monsters, bonuses) ---------- */
  var CTRL_KINDS = {
    chain: "chain",
    ladder: "ladder",
    pipe: "pipe",
    fire: "fire",
    airway_down: "airway_down",
    level_exit: "level_exit",
    lift: "lift",
    conveyer: "conveyer",
    disapp_plat: "disapp_plat",
    restore_plat: "restore_plat",
    force_field: "force_field",
    note: "note"
  };

  function ctrlKindOf(key) {
    if (CTRL_KINDS[key]) return CTRL_KINDS[key];
    if (key && key.length === 6 && key.indexOf("door_") === 0) return "door";
    return "unknown";
  }

  function ctrlUsesCells(kind) {
    return kind === "chain" || kind === "ladder" || kind === "pipe" ||
      kind === "fire" || kind === "airway_down" || kind === "door" || kind === "level_exit";
  }

  function doorCellOf(key) {
    if (!key || key.length !== 6) return "";
    return String.fromCharCode(key.charCodeAt(5) - 97 + 65);
  }

  function isLevelScript(root) {
    return !!(root && root.find("rooms") && root.find("maze"));
  }

  function parseLevelInfo(root) {
    var rs = root ? root.find("rooms") : null;
    var mz = root ? root.find("maze") : null;
    if (!rs || !mz) return null;

    var rooms = [];
    for (var i = 0; i < rs.children.length; i++) {
      var n = rs.children[i];
      if (n.key !== "room" || !n.isBlock()) continue;
      rooms.push({
        id: Math.trunc(n.num("id", -1)),
        roomFile: n.str("room_file"),
        floorTex: n.str("floor_tex"),
        wallTex: n.str("wall_tex"),
        activeItems: n.str("active_items"),
        type: n.str("type", "light"),
        monsters: n.str("monsters"),
        bonuses: n.str("bonuses"),
        demo: n.str("demo"),
        music: n.str("music"),
        node: i
      });
    }

    var mazeRows = [];
    var rowNodes = mz.findAll("row");
    for (var r = 0; r < rowNodes.length; r++) {
      var raw = rowNodes[r].values.length ? rowNodes[r].values[0] : "";
      var parts = raw.split(",");
      var ids = [];
      for (var c = 0; c < parts.length; c++) {
        var tok = parts[c].trim();
        if (!tok || tok.charAt(0) === "#") {
          ids.push(-1);
        } else {
          var v = parseInt(tok, 10);
          ids.push(isFinite(v) ? v : -1);
        }
      }
      mazeRows.push(ids);
    }

    var startRoomX = 0, startRoomY = 0, startCol = 0, startRow = 0;
    var st = root.find("player_start");
    if (st) {
      startRoomX = Math.trunc(st.num("room_pos", 0, 0));
      startRoomY = Math.trunc(st.num("room_pos", 0, 1));
      startCol = st.num("pos", 0, 0);
      startRow = st.num("pos", 0, 1);
    }

    var quest = [];
    var h = root.find("header");
    var title = h ? h.str("start_title") : "";
    if (h) {
      var q = h.find("quest_list");
      if (q) {
        var qItems = q.findAll("item");
        for (var qi = 0; qi < qItems.length; qi++) {
          if (qItems[qi].values.length) quest.push(qItems[qi].values[0]);
        }
      }
    }

    var maze = {
      rows: mazeRows,
      width: function () {
        var w = 0;
        for (var j = 0; j < this.rows.length; j++) {
          if (this.rows[j].length > w) w = this.rows[j].length;
        }
        return w;
      },
      at: function (x, y) {
        if (y < 0 || y >= this.rows.length || x < 0 || x >= this.rows[y].length) return -1;
        return this.rows[y][x];
      },
      find: function (id) {
        for (var ry = 0; ry < this.rows.length; ry++) {
          for (var rx = 0; rx < this.rows[ry].length; rx++) {
            if (this.rows[ry][rx] === id) return { x: rx, y: ry };
          }
        }
        return null;
      }
    };

    return {
      rooms: rooms,
      maze: maze,
      startRoomX: startRoomX,
      startRoomY: startRoomY,
      startCol: startCol,
      startRow: startRow,
      quest: quest,
      title: title,
      roomById: function (id) {
        for (var k = 0; k < this.rooms.length; k++) {
          if (this.rooms[k].id === id) return this.rooms[k];
        }
        return null;
      }
    };
  }

  function parseCtrls(root) {
    var out = [];
    if (!root) return out;
    for (var i = 0; i < root.children.length; i++) {
      var n = root.children[i];
      if (!n.isBlock()) continue;
      var c = {
        key: n.key,
        kind: ctrlKindOf(n.key),
        node: i,
        tag: n.str("tag"),
        hasOrigin: false,
        col: 0,
        row: 0,
        length: 1,
        horz: true,
        pos: 0
      };
      var o = n.find("origin");
      if (o) {
        c.hasOrigin = true;
        c.col = o.num("cell_pos", 0, 0);
        c.row = o.num("cell_pos", 0, 1);
        c.length = o.num("length", 1);
        c.horz = o.num("horz", 1) !== 0;
        c.pos = o.num("pos", 0);
      }
      out.push(c);
    }
    return out;
  }

  function parseMonsters(root) {
    var out = [];
    if (!root) return out;
    for (var i = 0; i < root.children.length; i++) {
      var n = root.children[i];
      if (n.key !== "monster" || !n.isBlock()) continue;
      var posNode = n.find("pos");
      var posVals = [];
      if (posNode && posNode.values.length) {
        for (var pi = 0; pi < posNode.values.length; pi++) {
          posVals.push(toFloat(posNode.values[pi], 0));
        }
      }
      out.push({
        name: n.str("name"),
        col: posVals.length > 0 ? posVals[0] : 0,
        row: posVals.length > 1 ? posVals[1] : 0,
        pos3: posVals.length > 2 ? posVals[2] : 0,
        pos4: posVals.length > 3 ? posVals[3] : 0,
        posVals: posVals,
        dir: Math.trunc(n.num("dir", 1)),
        level: Math.trunc(n.num("level", 0)),
        posLerp: n.num("pos_lerp", 0),
        decor: n.num("decor", 0) !== 0,
        tag: n.str("tag"),
        node: i
      });
    }
    return out;
  }

  function parseBonuses(root) {
    var out = [];
    if (!root) return out;
    for (var i = 0; i < root.children.length; i++) {
      var n = root.children[i];
      if (n.key !== "bonus" || !n.isBlock()) continue;
      out.push({
        name: n.str("name"),
        col: n.num("pos", 0, 0),
        row: n.num("pos", 0, 1),
        tag: n.str("tag"),
        time: n.num("time", 0),
        node: i
      });
    }
    return out;
  }

  function parseMonsterRes(text) {
    var map = Object.create(null);
    var root = parseScript(text);
    var block = root.find("monsters");
    if (!block) return map;
    var items = block.findAll("monster");
    for (var i = 0; i < items.length; i++) {
      var m = items[i];
      var name = m.str("name");
      if (!name) continue;
      map[name] = {
        name: name,
        modelRel: m.str("model"),
        texEasy: m.str("tex_easy"),
        texHard: m.str("tex_hard"),
        animRel: m.str("animation")
      };
    }
    return map;
  }

  function parseBonusRes(text) {
    var map = Object.create(null);
    var root = parseScript(text);
    var fxNode = root.find("bonus_fx");
    var fx = {
      texture: fxNode ? fxNode.str("texture") : "textures/bonus/bonus_glow.tga",
      texture2: fxNode ? (fxNode.str("texture2") || fxNode.str("texture")) : "textures/bonus/bonus_glow.tga",
      size: fxNode ? fxNode.num("size", 0.34) : 0.34,
      rotSpeed: fxNode ? fxNode.num("rot_speed", 1.0) : 1.0
    };
    Object.defineProperty(map, "_fx", { value: fx, enumerable: false, configurable: true, writable: true });
    var block = root.find("bonuses");
    if (!block) return map;
    var items = block.findAll("bonus");
    for (var i = 0; i < items.length; i++) {
      var b = items[i];
      var name = b.str("name");
      var resId = b.str("res_id");
      var key = resId || name;
      if (!key) continue;
      var gc1 = null, gc2 = null;
      var gn1 = b.find("glow_color");
      if (gn1 && gn1.values.length >= 3) {
        gc1 = [
          toFloat(gn1.values[0], 1),
          toFloat(gn1.values[1], 1),
          toFloat(gn1.values[2], 1),
          gn1.values.length >= 4 ? toFloat(gn1.values[3], 1) : 1
        ];
      }
      var gn2 = b.find("glow_color2");
      if (gn2 && gn2.values.length >= 3) {
        gc2 = [
          toFloat(gn2.values[0], 1),
          toFloat(gn2.values[1], 1),
          toFloat(gn2.values[2], 1),
          gn2.values.length >= 4 ? toFloat(gn2.values[3], 1) : 1
        ];
      }
      var rec = {
        name: key,
        baseName: name || key,
        modelRel: b.str("model"),
        textureRel: b.str("texture"),
        iconRel: b.str("icon"),
        glowColor: gc1,
        glowColor2: gc2
      };
      map[key] = rec;
      if (name && !map[name]) map[name] = rec;
    }
    return map;
  }

  /* ---------- Demo Camera Spline & Director Timing ---------- */
  function parseDemoInfo(root) {
    var d = {
      loaded: true,
      hasStart: false,
      startNode: -1,
      startPos: [0, 0, 2.8],
      startView: [0, 0, 0],
      cam: [],
      view: [],
      camEnd: 0,
      viewEnd: 0,
      moveNodes: []
    };
    if (!root) {
      d.loaded = false;
      return d;
    }
    for (var i = 0; i < root.children.length; i++) {
      var n = root.children[i];
      if (n.key === "camera_start" && n.isBlock()) {
        d.hasStart = true;
        d.startNode = i;
        n.nums("pos", d.startPos, 3);
        n.nums("view", d.startView, 3);
      } else if (n.key === "move_cmd" && n.isBlock()) {
        d.moveNodes.push(i);
        for (var k = 0; k < n.children.length; k++) {
          var c = n.children[k];
          if (!c.isBlock() || (c.key !== "cam_cmd" && c.key !== "view_cmd")) continue;
          var key = {
            cmdNode: i,
            keyNode: k,
            view: c.key === "view_cmd",
            pos: [0, 0, 0],
            speed: [0, 0, 0],
            time: c.num("time", 0),
            autoFollow: c.num("auto", 0) !== 0,
            start: 0
          };
          c.nums("pos", key.pos, 3);
          c.nums("speed", key.speed, 3);
          (key.view ? d.view : d.cam).push(key);
        }
      }
    }
    var lists = [d.cam, d.view];
    for (var li = 0; li < 2; li++) {
      var t = 0;
      for (var j = 0; j < lists[li].length; j++) {
        lists[li][j].start = t;
        t += Math.max(0.0001, lists[li][j].time);
      }
      if (li === 0) d.camEnd = t; else d.viewEnd = t;
    }
    return d;
  }

  function splinePos(T, p0, v0, p1, v1, t, out) {
    if (T <= 0.0001) T = 0.0001;
    var T3 = T * T * T;
    for (var i = 0; i < 3; i++) {
      var a = ((p0[i] + (v0[i] + v1[i]) * T * 0.5) - p1[i]) * 2.0 / T3;
      var b = ((v0[i] * -2.0 - v1[i]) - ((p0[i] - p1[i]) * 3.0) / T) / T;
      out[i] = ((a * t + b) * t + v0[i]) * t + p0[i];
    }
    return out;
  }

  function evalDemoChannel(demo, isView, t, out) {
    out = out || [0, 0, 0];
    var keys = isView ? demo.view : demo.cam;
    var src = isView ? demo.startView : demo.startPos;
    var p0 = [src[0], src[1], src[2]];
    var v0 = [0, 0, 0];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var T = Math.max(0.0001, k.time);
      if (t < k.start + T) {
        return splinePos(T, p0, v0, k.pos, k.speed, Math.max(0, t - k.start), out);
      }
      p0 = [k.pos[0], k.pos[1], k.pos[2]];
      v0 = [k.speed[0], k.speed[1], k.speed[2]];
    }
    out[0] = p0[0]; out[1] = p0[1]; out[2] = p0[2];
    return out;
  }

  /* ---------- Runtime Control Cycles (CtrlTiming) ---------- */
  var CELL_SIZE = 0.1;

  function liftOffset(ctrl, node, t) {
    var len = Math.max(1, Math.trunc(ctrl.length));
    var span = Math.max(0, len - 1) * CELL_SIZE;
    var offset = Math.max(0, Math.min(len - 1, Math.trunc(ctrl.pos))) * CELL_SIZE;
    var dir = Math.trunc(node.num("dir", 1)) < 0 ? -1 : 1;
    var speed = Math.max(1e-4, node.num("move_speed", 0.1));
    var stop = Math.max(0, node.num("stop_time", 0));
    var moving = true;
    var rem = t;
    for (var guard = 0; guard < 10000 && rem > 0; guard++) {
      var dist = dir > 0 ? (span - offset) : offset;
      var travel = dist / speed;
      if (rem < travel) {
        offset += dir * speed * rem;
        return { offset: offset, moving: true };
      }
      rem -= travel;
      offset = dir > 0 ? span : 0;
      dir = -dir;
      if (rem < stop) {
        return { offset: offset, moving: false };
      }
      rem -= stop;
    }
    return { offset: offset, moving: moving };
  }

  function disappOn(node, t) {
    var rem = t - node.num("wait_time", 0);
    if (rem < 0) return false;
    var show = node.num("show_time", 0);
    var period = show + node.num("hide_time", 0);
    return period > 0 ? (rem % period) < show : true;
  }

  function fieldAlpha(node, t) {
    var wait = node.num("wait_time", 0);
    var vis = node.num("vis_time", 0);
    var fade = node.num("flash_time", 0);
    var invis = node.num("invis_time", 0);
    var rem = t - wait;
    if (rem < 0) return 0;
    var gap = invis > 0 ? invis : wait;
    var period = vis + fade + gap;
    var ph = period > 0 ? (rem % period) : 0;
    if (ph < vis) return 1;
    if (ph < vis + fade) return fade > 0 ? (1 - (ph - vis) / fade) : 0;
    return 0;
  }

  /* ---------- Notes & Tag Conditions ---------- */
  function noteText(node) {
    return node.str("text").replace(/\r/g, "");
  }

  function tagOk(roomState, tagNode, t, tagTakenMap) {
    var name = tagNode.str("name");
    var needPresent = tagNode.num("present", 1) !== 0;
    var needOn = tagNode.num("tag_on", 1) !== 0;
    var present = false;
    var on = true;
    for (var i = 0; i < roomState.bonuses.length; i++) {
      if (roomState.bonuses[i].tag === name) present = true;
    }
    for (var j = 0; j < roomState.monsters.length; j++) {
      if (roomState.monsters[j].tag === name) present = true;
    }
    var ctrlRoot = roomState.ctrlDoc ? roomState.ctrlDoc.root : null;
    for (var k = 0; k < roomState.ctrls.length; k++) {
      var c = roomState.ctrls[k];
      if (c.tag !== name || c.kind === "note") continue;
      present = true;
      var cn = ctrlRoot && ctrlRoot.children[c.node];
      if (cn) {
        if (c.kind === "disapp_plat") on = disappOn(cn, t);
        else if (c.kind === "force_field") on = fieldAlpha(cn, t) > 0.05;
      }
    }
    if (tagTakenMap && tagTakenMap[name]) present = false;
    if (present !== needPresent) return false;
    return !present || on === needOn;
  }

  function noteConditionsOk(roomState, noteNode, t, tagTakenMap) {
    var tags = noteNode.find("tags");
    if (!tags) return true;
    var orMode = tags.str("condition") === "or";
    var any = false, all = true, has = false;
    var list = tags.findAll("tag");
    for (var i = 0; i < list.length; i++) {
      has = true;
      var ok = tagOk(roomState, list[i], t, tagTakenMap);
      any = any || ok;
      all = all && ok;
    }
    return !has || (orMode ? any : all);
  }

  function noteInterval(noteNode) {
    var from = Math.abs(noteNode.num("time_delay", 0));
    var hint = Math.abs(noteNode.num("t_hint", 0));
    var hide = Math.abs(noteNode.num("t_hide", 0));
    var to = 1e9;
    if (hint === 0 || hint <= hide) {
      if (hide !== 0) to = from + hide;
    } else {
      to = from + hint;
    }
    return { from: from, to: to };
  }

  function noteAlpha(roomState, noteNode, t, tagTakenMap) {
    var iv = noteInterval(noteNode);
    if (!noteConditionsOk(roomState, noteNode, t, tagTakenMap)) return 0;
    if (t < iv.from) return 0;
    var fade = 0.3;
    if (t < iv.to) return Math.min(1, (t - iv.from) / fade);
    return Math.max(0, 1 - (t - iv.to) / fade);
  }

  return {
    REMOVE_PROP: REMOVE_PROP,
    toFloat: toFloat,
    formatNum: formatNum,
    quote: quote,
    detectLineBreak: detectLineBreak,
    lineStartOf: lineStartOf,
    lineEndOf: lineEndOf,
    lineNumberAt: lineNumberAt,
    ScriptNode: ScriptNode,
    parse: parseScript,
    editBlockText: editBlockText,
    appendBlockText: appendBlockText,
    insertAfterText: insertAfterText,
    removeBlockText: removeBlockText,
    applyTextEdits: applyTextEdits,
    ScriptDoc: ScriptDoc,
    ctrlKindOf: ctrlKindOf,
    ctrlUsesCells: ctrlUsesCells,
    doorCellOf: doorCellOf,
    isLevelScript: isLevelScript,
    parseLevelInfo: parseLevelInfo,
    parseCtrls: parseCtrls,
    parseMonsters: parseMonsters,
    parseBonuses: parseBonuses,
    parseMonsterRes: parseMonsterRes,
    parseBonusRes: parseBonusRes,
    parseDemoInfo: parseDemoInfo,
    splinePos: splinePos,
    evalDemoChannel: evalDemoChannel,
    liftOffset: liftOffset,
    disappOn: disappOn,
    fieldAlpha: fieldAlpha,
    noteText: noteText,
    tagOk: tagOk,
    noteConditionsOk: noteConditionsOk,
    noteInterval: noteInterval,
    noteAlpha: noteAlpha
  };
});
