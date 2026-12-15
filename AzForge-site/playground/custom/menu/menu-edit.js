/* ==========================================================================
 * AzForge Studio — Surgical Menu Script Editor Engine
 * (custom/menu/menu-edit.js)
 *
 * UMD module (window.AzMenuEdit + module.exports).
 * Provides comment-, indent-, and line-ending-preserving script mutations:
 *   - findTopLevelKey / findSubBlock / findBlockProp
 *   - setBlockProp (supports nested "$a/$b", "{ ... }" sub-blocks, REMOVE)
 *   - applyBlockEdits (atomic multi-block edits for single-step Undo)
 *   - addElement / deleteElements / duplicateElements / reorderElement
 *   - posPropFor / keepOffsDependentsInPlace / offsChainEnd
 *   - convertImageOffsToPos / convertImagePosToOffs
 *   - extractScriptSnippet (for Inspector inline code view)
 * ========================================================================== */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.AzMenuEdit = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  var REMOVE = "\x01remove";

  function isKeyChar(code) {
    return (code >= 48 && code <= 57) ||
           (code >= 65 && code <= 90) ||
           (code >= 97 && code <= 122) ||
           code === 95;
  }

  function fmtNum(v, decimals) {
    var n = Number(v);
    if (!isFinite(n)) return "0";
    var d = decimals != null ? decimals : 4;
    var p = Math.pow(10, d);
    var r = Math.round(n * p) / p;
    if (Object.is(r, -0) || Math.abs(r) < 1e-9) r = 0;
    return String(r);
  }

  function joinFloats(arr, count, decimals) {
    var out = [];
    var n = count != null ? count : arr.length;
    for (var i = 0; i < n; i++) out.push(fmtNum(arr[i], decimals != null ? decimals : 4));
    return out.join(" ");
  }

  function quoteStr(s) {
    var raw = String(s == null ? "" : s).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    return '"' + raw.replace(/"/g, "'") + '"';
  }

  function skipComment(b, i) {
    if (i + 1 >= b.length || b.charCodeAt(i) !== 47) return i;
    var nx = b.charCodeAt(i + 1);
    if (nx === 47) {
      var nl = b.indexOf("\n", i + 2);
      return nl === -1 ? b.length : nl;
    }
    if (nx === 42) {
      var end = b.indexOf("*/", i + 2);
      return end === -1 ? b.length : end + 2;
    }
    return i;
  }

  function detectLineBreak(b) {
    return b.indexOf("\r\n") !== -1 ? "\r\n" : "\n";
  }

  function detectIndent(b, fallback) {
    var lineStart = 0;
    var n = b.length;
    while (lineStart < n) {
      var lineEnd = b.indexOf("\n", lineStart);
      if (lineEnd === -1) lineEnd = n;
      var p = lineStart;
      while (p < lineEnd && (b.charCodeAt(p) === 32 || b.charCodeAt(p) === 9)) p++;
      if (p < lineEnd && b.charCodeAt(p) !== 13) {
        return b.slice(lineStart, p);
      }
      lineStart = lineEnd + 1;
    }
    return fallback != null ? fallback : "\t\t";
  }

  function findTopLevelKey(b, key) {
    if (!b || !key) return -1;
    var search = key.charCodeAt(0) === 36 ? key : ("$" + key);
    var slen = search.length;
    var depth = 0;
    var inStr = false;
    var n = b.length;
    for (var i = 0; i < n; i++) {
      var c = b.charCodeAt(i);
      if (inStr) {
        if (c === 34) inStr = false;
        continue;
      }
      if (c === 34) { inStr = true; continue; }
      if (c === 47) {
        var afterC = skipComment(b, i);
        if (afterC !== i) { i = afterC - 1; continue; }
      }
      if (c === 123) { depth++; continue; }
      if (c === 125) { depth--; continue; }
      if (depth === 0 && c === 36 && b.slice(i, i + slen) === search) {
        var after = i + slen;
        if (after >= n || !isKeyChar(b.charCodeAt(after))) return i;
      }
    }
    return -1;
  }

  function findSubBlock(b, keyEnd) {
    var n = b.length;
    var open = keyEnd;
    while (open < n) {
      var c = b.charCodeAt(open);
      if (c === 32 || c === 9 || c === 13 || c === 10) { open++; continue; }
      var afterC = skipComment(b, open);
      if (afterC === open) break;
      open = afterC;
    }
    if (open >= n || b.charCodeAt(open) !== 123) return null;
    var depth = 1;
    var inStr = false;
    for (var i = open + 1; i < n; i++) {
      var ch = b.charCodeAt(i);
      if (inStr) {
        if (ch === 34) inStr = false;
        continue;
      }
      if (ch === 34) { inStr = true; continue; }
      if (ch === 47) {
        var ac = skipComment(b, i);
        if (ac !== i) { i = ac - 1; continue; }
      }
      if (ch === 123) depth++;
      else if (ch === 125) {
        depth--;
        if (depth === 0) {
          return { open: open, begin: open + 1, end: i, close: i };
        }
      }
    }
    return null;
  }

  function findValueRange(b, keyEnd) {
    var sub = findSubBlock(b, keyEnd);
    if (sub) {
      return { valueBegin: sub.begin, valueEnd: sub.end, end: sub.close + 1, isBlock: true };
    }
    var n = b.length;
    var v = keyEnd;
    while (v < n && (b.charCodeAt(v) === 32 || b.charCodeAt(v) === 9)) v++;
    if (v < n && b.charCodeAt(v) === 34) {
      var q = b.indexOf('"', v + 1);
      if (q === -1) return { valueBegin: v + 1, valueEnd: n, end: n, isBlock: false };
      return { valueBegin: v + 1, valueEnd: q, end: q + 1, isBlock: false };
    }
    var e = v;
    while (e < n) {
      var c = b.charCodeAt(e);
      if (c === 13 || c === 10 || c === 36 || c === 125) break;
      if (c === 47 && skipComment(b, e) !== e) break;
      e++;
    }
    while (e > v && (b.charCodeAt(e - 1) === 32 || b.charCodeAt(e - 1) === 9)) e--;
    return { valueBegin: v, valueEnd: e, end: e, isBlock: false };
  }

  function findBlockProp(block, keyPath) {
    if (block == null || !keyPath) return { found: false, keyOffset: -1, value: "", isBlock: false };
    var cur = String(block);
    var path = String(keyPath);
    var base = 0;
    for (;;) {
      var slash = path.indexOf("/");
      var key = slash === -1 ? path : path.slice(0, slash);
      var keySearch = key.charCodeAt(0) === 36 ? key : ("$" + key);
      var pos = findTopLevelKey(cur, keySearch);
      if (pos === -1) return { found: false, keyOffset: -1, value: "", isBlock: false };
      if (slash === -1) {
        var r = findValueRange(cur, pos + keySearch.length);
        return {
          found: true,
          keyOffset: base + pos,
          value: cur.slice(r.valueBegin, r.valueEnd),
          valueBegin: base + r.valueBegin,
          valueEnd: base + r.valueEnd,
          end: base + r.end,
          isBlock: r.isBlock
        };
      }
      var sub = findSubBlock(cur, pos + keySearch.length);
      if (!sub) return { found: false, keyOffset: -1, value: "", isBlock: false };
      base += sub.begin;
      cur = cur.slice(sub.begin, sub.end);
      path = path.slice(slash + 1);
    }
  }

  function formatSubBlock(value, lb, indent) {
    var inner = value.slice(1);
    if (inner.length && inner.charAt(inner.length - 1) === "}") {
      inner = inner.slice(0, -1);
    }
    var out = lb + indent + "{";
    var lines = inner.split("\n");
    for (var i = 0; i < lines.length; i++) {
      var trimmed = lines[i].trim();
      if (!trimmed) continue;
      out += lb + indent + "\t" + trimmed;
    }
    return out + lb + indent + "}";
  }

  function eraseProp(b, keyPos, end) {
    var ls = keyPos;
    while (ls > 0 && (b.charCodeAt(ls - 1) === 32 || b.charCodeAt(ls - 1) === 9)) ls--;
    var le = end;
    while (le < b.length && (b.charCodeAt(le) === 32 || b.charCodeAt(le) === 9)) le++;
    if (le + 1 < b.length && b.charCodeAt(le) === 47 && b.charCodeAt(le + 1) === 47) {
      le = skipComment(b, le);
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
    var remove = value === REMOVE;
    var valStr = remove ? "" : String(value == null ? "" : value);
    var subBlock = !remove && valStr.length > 0 && valStr.charAt(0) === "{";
    var lb = detectLineBreak(block);
    var indent = detectIndent(block, "\t\t");

    var slash = keyPath.indexOf("/");
    if (slash !== -1) {
      var head = keyPath.slice(0, slash);
      if (head.charCodeAt(0) !== 36) head = "$" + head;
      var rest = keyPath.slice(slash + 1);
      var headPos = findTopLevelKey(block, head);
      if (headPos !== -1) {
        var subInfo = findSubBlock(block, headPos + head.length);
        if (subInfo) {
          var subTxt = block.slice(subInfo.begin, subInfo.end);
          var nextSub = setBlockProp(subTxt, rest, value);
          return block.slice(0, subInfo.begin) + nextSub + block.slice(subInfo.end);
        }
      }
      if (remove) return block;
      var restKey = rest.charCodeAt(0) === 36 ? rest : ("$" + rest);
      var innerContent;
      if (restKey.indexOf("/") !== -1) {
        innerContent = setBlockProp(lb + indent + "\t", restKey, value) + lb + indent;
      } else {
        innerContent = lb + indent + "\t" + restKey + (subBlock ? formatSubBlock(valStr, lb, indent + "\t") : " " + valStr) + lb + indent;
      }
      return lb + indent + head + lb + indent + "{" + innerContent + "}" + block;
    }

    var key = keyPath.charCodeAt(0) === 36 ? keyPath : ("$" + keyPath);
    var keyPos = findTopLevelKey(block, key);
    if (keyPos === -1) {
      if (remove) return block;
      return lb + indent + key + (subBlock ? formatSubBlock(valStr, lb, indent) : " " + valStr) + block;
    }

    var keyEnd = keyPos + key.length;
    var range = findValueRange(block, keyEnd);
    if (remove) {
      return eraseProp(block, keyPos, range.end);
    }
    if (subBlock || range.isBlock) {
      return block.slice(0, keyPos) + key + (subBlock ? formatSubBlock(valStr, lb, indent) : " " + valStr) + block.slice(range.end);
    }

    var v = keyEnd;
    while (v < block.length && (block.charCodeAt(v) === 32 || block.charCodeAt(v) === 9)) v++;
    var sep = v > keyEnd ? block.slice(keyEnd, v) : " ";
    return block.slice(0, keyPos) + key + sep + valStr + block.slice(range.end);
  }

  /* ---------- Atomic Multi-Block Edit Application ---------- */
  // Each edit: { span: { innerBegin, innerEnd }, props: [ [keyPath, value], ... ] }
  function applyBlockEdits(text, edits) {
    if (!text || !edits || !edits.length) return { changed: false, text: text || "" };
    var norm = [];
    for (var i = 0; i < edits.length; i++) {
      var e = edits[i];
      if (!e || !e.span || !e.props || !e.props.length) continue;
      var b = e.span.innerBegin;
      var end = e.span.innerEnd;
      if (b == null || end == null || b < 0 || end < b || end > text.length) continue;
      norm.push({ begin: b, end: end, props: e.props.slice(), order: i });
    }
    if (!norm.length) return { changed: false, text: text };

    norm.sort(function (a, b) {
      return a.begin !== b.begin ? (a.begin - b.begin) : (a.order - b.order);
    });

    // Merge edits targeting the same block; skip overlapping nested spans
    var merged = [];
    for (var j = 0; j < norm.length; j++) {
      var cur = norm[j];
      var prev = merged.length ? merged[merged.length - 1] : null;
      if (prev && prev.begin === cur.begin && prev.end === cur.end) {
        for (var p = 0; p < cur.props.length; p++) prev.props.push(cur.props[p]);
      } else if (!prev || cur.begin >= prev.end) {
        merged.push(cur);
      }
    }

    var out = "";
    var cursor = 0;
    for (var m = 0; m < merged.length; m++) {
      var me = merged[m];
      out += text.slice(cursor, me.begin);
      var blk = text.slice(me.begin, me.end);
      for (var k = 0; k < me.props.length; k++) {
        blk = setBlockProp(blk, me.props[k][0], me.props[k][1]);
      }
      out += blk;
      cursor = me.end;
    }
    out += text.slice(cursor);
    return { changed: out !== text, text: out };
  }

  /* ---------- $offs Chain Helpers ---------- */
  function offsChainEnd(doc, startIdx) {
    if (!doc || !doc.images) return startIdx + 1;
    var end = startIdx + 1;
    while (end < doc.images.length && doc.images[end].hasOffs && doc.images[end].offsBaseIndex === end - 1) {
      end++;
    }
    return end;
  }

  function posPropFor(doc, type, index, x, y) {
    var rx = Math.round(x);
    var ry = Math.round(y);
    if (type === "image" && doc && doc.images && doc.images[index] && doc.images[index].hasOffs) {
      var baseIdx = doc.images[index].offsBaseIndex;
      var base = (baseIdx >= 0 && baseIdx < doc.images.length) ? doc.images[baseIdx] : null;
      var bx = base ? Math.round(base.x) : 0;
      var by = base ? Math.round(base.y) : 0;
      return ["$offs", fmtNum(rx - bx, 2) + " " + fmtNum(ry - by, 2)];
    }
    return ["$pos", fmtNum(rx, 2) + " " + fmtNum(ry, 2)];
  }

  function keepOffsDependentsEdits(doc, movedImageSet) {
    var extra = [];
    if (!doc || !doc.images || !movedImageSet) return extra;
    for (var i = 0; i < doc.images.length; i++) {
      var img = doc.images[i];
      if (!img.hasOffs || img.offsBaseIndex < 0) continue;
      if (movedImageSet[i] || !movedImageSet[img.offsBaseIndex]) continue;
      extra.push({ span: img.src, props: [posPropFor(doc, "image", i, img.x, img.y)] });
    }
    return extra;
  }

  function convertImageOffsToPos(text, doc, index) {
    if (!doc || !doc.images || !doc.images[index]) return { changed: false, text: text };
    var img = doc.images[index];
    if (!img.hasOffs) return { changed: false, text: text };
    return applyBlockEdits(text, [{
      span: img.src,
      props: [
        ["$offs", REMOVE],
        ["$pos", fmtNum(Math.round(img.x), 2) + " " + fmtNum(Math.round(img.y), 2)]
      ]
    }]);
  }

  function convertImagePosToOffs(text, doc, index) {
    if (!doc || !doc.images || index <= 0 || !doc.images[index]) return { changed: false, text: text };
    var img = doc.images[index];
    var prev = doc.images[index - 1];
    if (img.hasOffs || !prev) return { changed: false, text: text };
    var dx = Math.round(img.x) - Math.round(prev.x);
    var dy = Math.round(img.y) - Math.round(prev.y);
    return applyBlockEdits(text, [{
      span: img.src,
      props: [
        ["$pos", REMOVE],
        ["$offs", fmtNum(dx, 2) + " " + fmtNum(dy, 2)]
      ]
    }]);
  }

  /* ---------- Unique ID Generator ---------- */
  function uniqueId(doc, prefix) {
    var used = Object.create(null);
    if (doc) {
      var lists = [doc.buttons, doc.lists, doc.sliders, doc.castleButtons, doc.tables];
      for (var li = 0; li < lists.length; li++) {
        var arr = lists[li] || [];
        for (var j = 0; j < arr.length; j++) {
          if (arr[j] && arr[j].id) used[arr[j].id] = true;
        }
      }
    }
    if (!used[prefix]) return prefix;
    var n = 2;
    while (used[prefix + "_" + n]) n++;
    return prefix + "_" + n;
  }

  /* ---------- Add New Element ---------- */
  var ADD_TEMPLATES = {
    menu_item: {
      section: "$menu_items",
      selectType: "button",
      build: function (id, x, y, lb) {
        return lb + "\t$button" + lb + "\t{" + lb +
          '\t\t$id "' + id + '"' + lb +
          '\t\t$text "NEW ITEM"' + lb +
          "\t\t$pos " + x + " " + y + lb +
          "\t\t$rect_size 180 34" + lb +
          "\t\t$plank_width 6" + lb +
          '\t\t$h_align "center"' + lb +
          '\t\t$v_align "center"' + lb +
          '\t\t$help ""' + lb +
          "\t}" + lb;
      },
      idPrefix: "ID_NEW_ITEM"
    },
    text_button: {
      section: "$text_buttons",
      selectType: "button",
      build: function (id, x, y, lb) {
        return lb + "\t$button" + lb + "\t{" + lb +
          '\t\t$id "' + id + '"' + lb +
          '\t\t$text "BUTTON"' + lb +
          "\t\t$pos " + x + " " + y + lb +
          "\t\t$rect_size 140 28" + lb +
          '\t\t$h_align "center"' + lb +
          '\t\t$v_align "center"' + lb +
          '\t\t$help ""' + lb +
          "\t}" + lb;
      },
      idPrefix: "ID_TEXT_BTN"
    },
    img_button: {
      section: "$img_buttons",
      selectType: "button",
      build: function (id, x, y, lb) {
        return lb + "\t$button" + lb + "\t{" + lb +
          '\t\t$id "' + id + '"' + lb +
          "\t\t$pos " + x + " " + y + lb +
          "\t\t$rect_size 48 48" + lb +
          '\t\t$h_align "center"' + lb +
          '\t\t$v_align "center"' + lb +
          '\t\t$img_enabled ""' + lb +
          '\t\t$img_disabled ""' + lb +
          '\t\t$help ""' + lb +
          "\t}" + lb;
      },
      idPrefix: "ID_IMG_BTN"
    },
    hotkey_button: {
      section: "$hotkey_buttons",
      selectType: "button",
      build: function (id, x, y, lb) {
        return lb + "\t$button" + lb + "\t{" + lb +
          '\t\t$id "' + id + '"' + lb +
          "\t\t$pos " + x + " " + y + lb +
          "\t\t$rect_size 110 26" + lb +
          '\t\t$h_align "center"' + lb +
          '\t\t$v_align "center"' + lb +
          "\t\t$caption" + lb + "\t\t{" + lb +
          '\t\t\t$text "Action"' + lb +
          "\t\t\t$offs 0 0" + lb +
          "\t\t\t$rect_len 100" + lb +
          "\t\t}" + lb +
          '\t\t$help ""' + lb +
          "\t}" + lb;
      },
      idPrefix: "ID_HOTKEY"
    },
    image: {
      section: "$images",
      selectType: "image",
      build: function (id, x, y, lb) {
        return lb + "\t$image" + lb + "\t{" + lb +
          '\t\t$texture ""' + lb +
          "\t\t$pos " + x + " " + y + lb +
          "\t\t$size 128 128" + lb +
          "\t}" + lb;
      },
      idPrefix: "IMG"
    },
    anim_image: {
      section: "$images_anim",
      selectType: "anim",
      build: function (id, x, y, lb) {
        return lb + "\t$image" + lb + "\t{" + lb +
          "\t\t$pos " + x + " " + y + lb +
          "\t\t$size 96 96" + lb +
          "\t\t$frames" + lb + "\t\t{" + lb +
          "\t\t\t$fps 10" + lb +
          '\t\t\t$texture ""' + lb +
          "\t\t}" + lb +
          "\t}" + lb;
      },
      idPrefix: "ANIM"
    },
    static: {
      section: "$static_text",
      selectType: "static",
      build: function (id, x, y, lb) {
        return lb + "\t$static" + lb + "\t{" + lb +
          '\t\t$font_id "default"' + lb +
          '\t\t$text "New Text"' + lb +
          "\t\t$pos " + x + " " + y + lb +
          "\t\t$font_scale 1 1" + lb +
          '\t\t$align "center"' + lb +
          "\t\t$font_color 1 1 1 1" + lb +
          "\t}" + lb;
      },
      idPrefix: "STATIC"
    },
    list: {
      section: "$lists",
      selectType: "list",
      build: function (id, x, y, lb) {
        return lb + "\t$list" + lb + "\t{" + lb +
          '\t\t$id "' + id + '"' + lb +
          "\t\t$pos " + x + " " + y + lb +
          "\t\t$rect_size 160 32" + lb +
          '\t\t$h_align "left"' + lb +
          '\t\t$v_align "center"' + lb +
          "\t\t$caption" + lb + "\t\t{" + lb +
          '\t\t\t$text "Option"' + lb +
          "\t\t\t$offs 0 0" + lb +
          "\t\t\t$rect_len 100" + lb +
          "\t\t}" + lb +
          "\t\t$items" + lb + "\t\t{" + lb +
          '\t\t\t$text "Off"' + lb +
          '\t\t\t$text "On"' + lb +
          "\t\t}" + lb +
          "\t}" + lb;
      },
      idPrefix: "ID_LIST"
    },
    slider: {
      section: "$sliders",
      selectType: "slider",
      build: function (id, x, y, lb) {
        return lb + "\t$slider" + lb + "\t{" + lb +
          '\t\t$id "' + id + '"' + lb +
          "\t\t$pos " + x + " " + y + lb +
          "\t\t$rect_size 160 32" + lb +
          "\t\t$margin 20 20" + lb +
          "\t\t$range 0 1" + lb +
          '\t\t$h_align "left"' + lb +
          '\t\t$v_align "bottom"' + lb +
          "\t\t$caption" + lb + "\t\t{" + lb +
          '\t\t\t$text "Volume"' + lb +
          "\t\t\t$offs 0 0" + lb +
          "\t\t\t$rect_len 100" + lb +
          "\t\t}" + lb +
          "\t}" + lb;
      },
      idPrefix: "ID_SLIDER"
    },
    model: {
      section: "$models",
      selectType: "model",
      build: function (id, x, y, lb) {
        // Convert 2D menu coords (x, y) to perspective 3D at z = -10 (60 deg FOV)
        var depth = 10;
        var focal = 240 * Math.sqrt(3);
        var mx = fmtNum(((x - 320) * depth) / focal, 3);
        var my = fmtNum(((y - 240) * depth) / focal, 3);
        return lb + "\t$item" + lb + "\t{" + lb +
          '\t\t$model ""' + lb +
          "\t\t$pos " + mx + " " + my + " -10" + lb +
          "\t\t$rotate 0 -1 0" + lb +
          "\t}" + lb;
      },
      idPrefix: "MODEL"
    },
    castle: {
      section: "$castle_buttons",
      selectType: "castle",
      build: function (id, x, y, lb) {
        return lb + "\t$button" + lb + "\t{" + lb +
          '\t\t$id "' + id + '"' + lb +
          "\t\t$pos " + x + " " + y + lb +
          "\t\t$img_size 100 100" + lb +
          "\t\t$rect_size 90 90" + lb +
          '\t\t$h_align "center"' + lb +
          '\t\t$v_align "center"' + lb +
          '\t\t$img_enabled ""' + lb +
          '\t\t$help ""' + lb +
          "\t}" + lb;
      },
      idPrefix: "ID_CASTLE"
    }
  };

  function addElement(text, kind, opts) {
    opts = opts || {};
    var tpl = ADD_TEMPLATES[kind];
    if (!tpl) return { changed: false, text: text || "" };
    var src = String(text || "");
    var lb = detectLineBreak(src);
    var x = Math.round(opts.x != null ? opts.x : 320);
    var y = Math.round(opts.y != null ? opts.y : 240);
    var id = uniqueId(opts.doc, tpl.idPrefix);
    var snippet = tpl.build(id, x, y, lb);

    var secPos = findTopLevelKey(src, tpl.section);
    var nextText;
    if (secPos === -1) {
      var tail = (src.length && src.charCodeAt(src.length - 1) !== 10) ? lb : "";
      nextText = src + tail + lb + tpl.section + lb + "{" + snippet + "}" + lb;
    } else {
      var sub = findSubBlock(src, secPos + tpl.section.length);
      if (!sub) {
        // Section exists without closing brace (EOF implicit close)
        var pad = (src.length && src.charCodeAt(src.length - 1) !== 10) ? lb : "";
        nextText = src + pad + snippet + "}" + lb;
      } else {
        var ins = sub.close;
        while (ins > sub.begin && (src.charCodeAt(ins - 1) === 32 || src.charCodeAt(ins - 1) === 9)) ins--;
        nextText = src.slice(0, ins) + snippet + src.slice(ins);
      }
    }
    return {
      changed: nextText !== src,
      text: nextText,
      selectType: tpl.selectType,
      createdId: id,
      section: tpl.section
    };
  }

  /* ---------- Delete Selected Element(s) ---------- */
  function expandOuterRangeForDeletion(text, start, end) {
    var s = start;
    while (s > 0 && (text.charCodeAt(s - 1) === 32 || text.charCodeAt(s - 1) === 9)) s--;
    var e = end;
    while (e < text.length && (text.charCodeAt(e) === 32 || text.charCodeAt(e) === 9)) e++;
    if (e < text.length && text.charCodeAt(e) === 13) e++;
    if (e < text.length && text.charCodeAt(e) === 10) e++;
    // Collapse at most one preceding blank line if the removed block stood on its own lines
    if (s > 0 && text.charCodeAt(s - 1) === 10) {
      var prevLineEnd = s - 1;
      if (prevLineEnd > 0 && text.charCodeAt(prevLineEnd - 1) === 13) prevLineEnd--;
      var p = prevLineEnd;
      while (p > 0 && text.charCodeAt(p - 1) !== 10) p--;
      if (!text.slice(p, prevLineEnd).trim()) {
        s = p;
      }
    }
    return { start: s, end: e };
  }

  function getItemByRef(doc, ref) {
    if (!doc || !ref) return null;
    if (ref.type === "image") return doc.images[ref.index] || null;
    if (ref.type === "anim") return doc.animatedImages[ref.index] || null;
    if (ref.type === "static") return doc.statics[ref.index] || null;
    if (ref.type === "button") return doc.buttons[ref.index] || null;
    if (ref.type === "list") return doc.lists[ref.index] || null;
    if (ref.type === "slider") return doc.sliders[ref.index] || null;
    if (ref.type === "model") return doc.models[ref.index] || null;
    if (ref.type === "castle") return doc.castleButtons[ref.index] || null;
    if (ref.type === "table") return doc.tables[ref.index] || null;
    // Dynamic lookup for any custom / mod-provided collection on doc
    if (ref.type && Array.isArray(doc[ref.type])) return doc[ref.type][ref.index] || null;
    if (ref.type && Array.isArray(doc[ref.type + "s"])) return doc[ref.type + "s"][ref.index] || null;
    return null;
  }

  /* ---------- Structural Resize Capability & Multi-Select Type Matching ---------- */
  function detectItemResizeKind(item, doc) {
    if (!item || typeof item !== "object") return null;
    if (typeof item.fontScaleX === "number" && typeof item.fontScaleY === "number" &&
        typeof item.x === "number" && typeof item.y === "number") {
      return { kind: "fontScale", sizeKey: "$font_scale" };
    }
    if (typeof item.posX === "number" && typeof item.posY === "number" && typeof item.posZ === "number") {
      return { kind: "depth3d", sizeKey: "$pos" };
    }
    if (Array.isArray(item.pos) && item.pos.length >= 2 &&
        Array.isArray(item.rectSize) && item.rectSize.length >= 2) {
      return { kind: "posRectSize", sizeKey: "$rect_size" };
    }
    if (typeof item.x === "number" && typeof item.y === "number" &&
        typeof item.width === "number" && typeof item.height === "number") {
      var sizeKey = "";
      if (doc && doc.rawText && item.src && item.src.innerBegin != null && item.src.innerEnd != null) {
        var blk = doc.rawText.slice(item.src.innerBegin, item.src.innerEnd);
        if (findBlockProp(blk, "$size").found) sizeKey = "$size";
        else if (findBlockProp(blk, "$rect_size").found) sizeKey = "$rect_size";
      }
      if (!sizeKey) {
        sizeKey = (item.texturePath !== undefined || item.texturePaths !== undefined) ? "$size" : "$rect_size";
      }
      return { kind: "box2d", sizeKey: sizeKey };
    }
    return null;
  }

  function itemStructuralType(ref, item) {
    if (!ref || !ref.type) return "";
    if (item && item.sectionKey) return ref.type + ":" + item.sectionKey;
    return String(ref.type);
  }

  function analyzeSelectionResize(doc, selection, hitBoxes) {
    var empty = { canResize: false, typeKey: "", resizeKind: null, items: [], unionBox: null };
    if (!doc || !Array.isArray(selection) || !selection.length || !Array.isArray(hitBoxes)) return empty;

    var hbMap = Object.create(null);
    for (var hi = 0; hi < hitBoxes.length; hi++) {
      var h = hitBoxes[hi];
      hbMap[h.type + ":" + h.index] = h;
    }

    var commonType = null;
    var commonKind = null;
    var items = [];
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    for (var i = 0; i < selection.length; i++) {
      var ref = selection[i];
      if (!ref || !ref.type) return empty;
      var hb = hbMap[ref.type + ":" + ref.index];
      var item = (hb && hb.item) || getItemByRef(doc, ref);
      if (!hb || !item) return empty;
      var rk = detectItemResizeKind(item, doc);
      if (!rk) return empty;
      var tk = itemStructuralType(ref, item);
      if (!tk) return empty;
      if (commonType === null) {
        commonType = tk;
        commonKind = rk;
      } else if (tk !== commonType || rk.kind !== commonKind.kind) {
        return empty;
      }
      items.push({ ref: { type: ref.type, index: ref.index }, item: item, box: hb, resizeKind: rk });
      if (hb.x < minX) minX = hb.x;
      if (hb.y < minY) minY = hb.y;
      if (hb.x + hb.w > maxX) maxX = hb.x + hb.w;
      if (hb.y + hb.h > maxY) maxY = hb.y + hb.h;
    }

    if (!items.length || !(maxX > minX) || !(maxY > minY)) return empty;
    return {
      canResize: true,
      typeKey: commonType,
      resizeKind: commonKind,
      items: items,
      unionBox: { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
    };
  }

  function deleteElements(text, doc, items) {
    if (!text || !doc || !items || !items.length) return { changed: false, text: text || "" };

    // Collect deleted image indices so surviving $offs dependents can be re-anchored first
    var delImg = Object.create(null);
    var delSpans = [];
    for (var i = 0; i < items.length; i++) {
      var ref = items[i];
      if (!ref || ref.type === "header") continue;
      var item = getItemByRef(doc, ref);
      if (!item || !item.src) continue;
      if (ref.type === "image") delImg[ref.index] = true;
      delSpans.push({ start: item.src.start, end: item.src.end });
    }
    if (!delSpans.length) return { changed: false, text: text };

    // Build combined ops: delete ranges + re-anchor surviving $offs images whose predecessor is deleted
    var ops = [];
    for (var k = 0; k < delSpans.length; k++) {
      var r = expandOuterRangeForDeletion(text, delSpans[k].start, delSpans[k].end);
      ops.push({ start: r.start, end: r.end, replacement: "" });
    }

    for (var ii = 0; ii < doc.images.length; ii++) {
      if (delImg[ii]) continue;
      var img = doc.images[ii];
      if (!img.hasOffs) continue;
      var baseIdx = img.offsBaseIndex;
      if (baseIdx < 0 || !delImg[baseIdx]) continue;
      // Find nearest surviving earlier image, or convert to $pos
      var survPrev = ii - 1;
      while (survPrev >= 0 && delImg[survPrev]) survPrev--;
      var blk = text.slice(img.src.innerBegin, img.src.innerEnd);
      var patched;
      if (survPrev >= 0) {
        var sp = doc.images[survPrev];
        patched = setBlockProp(blk, "$offs", fmtNum(Math.round(img.x - sp.x), 2) + " " + fmtNum(Math.round(img.y - sp.y), 2));
      } else {
        patched = setBlockProp(setBlockProp(blk, "$offs", REMOVE), "$pos", fmtNum(Math.round(img.x), 2) + " " + fmtNum(Math.round(img.y), 2));
      }
      if (patched !== blk) {
        ops.push({ start: img.src.innerBegin, end: img.src.innerEnd, replacement: patched });
      }
    }

    ops.sort(function (a, b) { return a.start - b.start; });
    var out = "";
    var cur = 0;
    for (var oi = 0; oi < ops.length; oi++) {
      var op = ops[oi];
      if (op.start < cur) continue;
      out += text.slice(cur, op.start) + op.replacement;
      cur = op.end;
    }
    out += text.slice(cur);
    return { changed: out !== text, text: out };
  }

  /* ---------- Duplicate Selected Element(s) ---------- */
  function duplicateElements(text, doc, items, dx, dy) {
    if (!text || !doc || !items || !items.length) return { changed: false, text: text || "" };
    var ox = dx != null ? dx : 16;
    var oy = dy != null ? dy : -16;
    var lb = detectLineBreak(text);

    var clones = [];
    for (var i = 0; i < items.length; i++) {
      var ref = items[i];
      if (!ref || ref.type === "header") continue;
      var item = getItemByRef(doc, ref);
      if (!item || !item.src) continue;
      clones.push({ ref: ref, item: item });
    }
    if (!clones.length) return { changed: false, text: text };

    clones.sort(function (a, b) { return a.item.src.start - b.item.src.start; });

    var insertions = [];
    var extraUsedIds = Object.create(null);
    for (var c = 0; c < clones.length; c++) {
      var ref2 = clones[c].ref;
      var it = clones[c].item;
      var sp = it.src;
      var lineStart = sp.start;
      while (lineStart > 0 && (text.charCodeAt(lineStart - 1) === 32 || text.charCodeAt(lineStart - 1) === 9)) lineStart--;
      var outerIndent = text.slice(lineStart, sp.start);
      var prefix = text.slice(sp.start, sp.innerBegin);
      var inner = text.slice(sp.innerBegin, sp.innerEnd);
      var suffix = text.slice(sp.innerEnd, sp.end);

      if (ref2.type === "model") {
        var depth = Math.max(0.1, -it.posZ);
        var focal = 240 * Math.sqrt(3);
        var nx = it.posX + (ox * depth) / focal;
        var ny = it.posY + (oy * depth) / focal;
        inner = setBlockProp(inner, "$pos", joinFloats([nx, ny, it.posZ], 3, 3));
      } else if (ref2.type === "castle") {
        inner = setBlockProp(inner, "$pos", joinFloats([Math.round(it.pos[0] + ox), Math.round(it.pos[1] + oy)], 2, 2));
      } else if (ref2.type === "image" && it.hasOffs) {
        inner = setBlockProp(setBlockProp(inner, "$offs", REMOVE), "$pos", joinFloats([Math.round(it.x + ox), Math.round(it.y + oy)], 2, 2));
      } else {
        inner = setBlockProp(inner, "$pos", joinFloats([Math.round(it.x + ox), Math.round(it.y + oy)], 2, 2));
      }

      var idProp = findBlockProp(inner, "$id");
      if (idProp.found && idProp.value) {
        var nextId = uniqueId(doc, idProp.value + "_COPY");
        var idN = 2;
        while (extraUsedIds[nextId.toLowerCase()]) {
          nextId = uniqueId(doc, idProp.value + "_COPY_" + (idN++));
        }
        extraUsedIds[nextId.toLowerCase()] = true;
        inner = setBlockProp(inner, "$id", quoteStr(nextId));
      }

      // For an image inside an $offs chain, insert after the chain end so surviving $offs siblings stay anchored
      var insertPos = sp.end;
      if (ref2.type === "image") {
        var tailIdx = offsChainEnd(doc, ref2.index) - 1;
        if (tailIdx > ref2.index && doc.images[tailIdx] && doc.images[tailIdx].src) {
          insertPos = doc.images[tailIdx].src.end;
        }
      }

      var lead = lb + outerIndent;
      insertions.push({
        pos: insertPos,
        order: c,
        type: ref2.type,
        leadLen: lead.length,
        text: lead + prefix + inner + suffix
      });
    }

    insertions.sort(function (a, b) { return (a.pos - b.pos) || (a.order - b.order); });

    var out = "";
    var cursor = 0;
    var createdStarts = [];
    for (var insI = 0; insI < insertions.length; insI++) {
      var ins = insertions[insI];
      out += text.slice(cursor, ins.pos);
      createdStarts.push({ type: ins.type, start: out.length + ins.leadLen });
      out += ins.text;
      cursor = ins.pos;
    }
    out += text.slice(cursor);
    return { changed: out !== text, text: out, createdStarts: createdStarts };
  }

  /* ---------- Reorder Element Up / Down within Section ---------- */
  function reorderElement(text, doc, type, index, delta) {
    if (!text || !doc || !delta) return { changed: false, text: text || "" };
    var arr = null;
    if (type === "image") arr = doc.images;
    else if (type === "anim") arr = doc.animatedImages;
    else if (type === "static") arr = doc.statics;
    else if (type === "button") arr = doc.buttons;
    else if (type === "list") arr = doc.lists;
    else if (type === "slider") arr = doc.sliders;
    else if (type === "model") arr = doc.models;
    else if (type === "castle") arr = doc.castleButtons;
    if (!arr || index < 0 || index >= arr.length) return { changed: false, text: text };

    // For buttons, only swap within the same section ($menu_items, $text_buttons, etc.)
    var a = arr[index];
    var targetIdx = index + (delta > 0 ? 1 : -1);
    while (targetIdx >= 0 && targetIdx < arr.length) {
      if (type !== "button" || arr[targetIdx].sectionKey === a.sectionKey) break;
      targetIdx += (delta > 0 ? 1 : -1);
    }
    if (targetIdx < 0 || targetIdx >= arr.length) return { changed: false, text: text };
    var b = arr[targetIdx];
    if (!a.src || !b.src) return { changed: false, text: text };

    var first = a.src.start < b.src.start ? a : b;
    var second = a.src.start < b.src.start ? b : a;
    if (first.src.end > second.src.start) return { changed: false, text: text };

    var firstTxt = text.slice(first.src.start, first.src.end);
    var secondTxt = text.slice(second.src.start, second.src.end);
    // Keep absolute positions intact if either swapped image used $offs
    if (type === "image" && (first.hasOffs || second.hasOffs)) {
      if (first.hasOffs) {
        var fiIn = firstTxt.slice(first.src.innerBegin - first.src.start, first.src.innerEnd - first.src.start);
        fiIn = setBlockProp(setBlockProp(fiIn, "$offs", REMOVE), "$pos", joinFloats([Math.round(first.x), Math.round(first.y)], 2, 2));
        firstTxt = firstTxt.slice(0, first.src.innerBegin - first.src.start) + fiIn + firstTxt.slice(first.src.innerEnd - first.src.start);
      }
      if (second.hasOffs) {
        var siIn = secondTxt.slice(second.src.innerBegin - second.src.start, second.src.innerEnd - second.src.start);
        siIn = setBlockProp(setBlockProp(siIn, "$offs", REMOVE), "$pos", joinFloats([Math.round(second.x), Math.round(second.y)], 2, 2));
        secondTxt = secondTxt.slice(0, second.src.innerBegin - second.src.start) + siIn + secondTxt.slice(second.src.innerEnd - second.src.start);
      }
    }

    var tailAfter = text.slice(second.src.end);
    // If the image immediately after `second` uses $offs, re-anchor it relative to its new predecessor (`first`)
    if (type === "image") {
      var secondIdx = Math.max(index, targetIdx);
      var afterImg = doc.images[secondIdx + 1];
      if (afterImg && afterImg.hasOffs && afterImg.src && afterImg.src.innerBegin >= second.src.end) {
        var relB = afterImg.src.innerBegin - second.src.end;
        var relE = afterImg.src.innerEnd - second.src.end;
        var aIn = tailAfter.slice(relB, relE);
        var aPatched = setBlockProp(aIn, "$offs", joinFloats([Math.round(afterImg.x - first.x), Math.round(afterImg.y - first.y)], 2, 2));
        tailAfter = tailAfter.slice(0, relB) + aPatched + tailAfter.slice(relE);
      }
    }

    var next = text.slice(0, first.src.start) + secondTxt + text.slice(first.src.end, second.src.start) + firstTxt + tailAfter;
    return { changed: next !== text, text: next, nextIndex: targetIdx };
  }

  /* ---------- Resource Script Operations (bonus_res / monster_res / castles_list) ---------- */
  function uniqueResourceKey(entries, field, base) {
    var used = Object.create(null);
    for (var i = 0; i < (entries || []).length; i++) {
      var v = entries[i] && entries[i][field];
      if (v) used[String(v).toLowerCase()] = true;
    }
    var cand = base;
    var n = 2;
    while (used[cand.toLowerCase()]) cand = base + "_" + (n++);
    return cand;
  }

  function uniqueCastleTitle(entries, base) {
    var used = Object.create(null);
    for (var i = 0; i < (entries || []).length; i++) {
      var v = entries[i] && entries[i].name;
      if (v) used[String(v).trim().toLowerCase()] = true;
    }
    var cand = base;
    var n = 2;
    while (used[cand.toLowerCase()]) cand = base + " " + (n++);
    return cand;
  }

  function castleOuterStart(entry) {
    if (!entry || !entry.src) return 0;
    if (entry.titleSpan && entry.titleSpan.start < entry.src.start) {
      return entry.titleSpan.start;
    }
    return entry.src.start;
  }

  function insertIntoBlockEnd(text, blockSpan, snippet, lb) {
    var insertAt = blockSpan.innerEnd;
    while (insertAt > blockSpan.innerBegin && (text.charCodeAt(insertAt - 1) === 32 || text.charCodeAt(insertAt - 1) === 9)) {
      insertAt--;
    }
    var needLeadingNl = insertAt > blockSpan.innerBegin && text.charCodeAt(insertAt - 1) !== 10;
    return text.slice(0, insertAt) + (needLeadingNl ? lb : "") + snippet + text.slice(insertAt);
  }

  function addResourceEntry(text, kind, parsed) {
    var src = String(text || "");
    var lb = detectLineBreak(src);
    var entries = (parsed && parsed.entries) || [];
    var snippet = "";
    var rootKey = "";
    var rootSpan = null;

    if (kind === "bonuses") {
      var bName = uniqueResourceKey(entries, "name", "bonus_new");
      rootKey = "$bonuses";
      rootSpan = parsed ? parsed.bonusesSpan : null;
      snippet =
        lb +
        "\t$bonus" + lb +
        "\t{" + lb +
        "\t\t$name " + quoteStr(bName) + lb +
        "\t\t$texture \"\"" + lb +
        "\t\t$model \"\"" + lb +
        "\t\t$glow_color 1 1 1 1" + lb +
        "\t\t$pts_take 10" + lb +
        "\t\t$make_train 1" + lb +
        "\t\t$bbox" + lb +
        "\t\t{" + lb +
        "\t\t\t$min -0.07 -0.07 -0.1" + lb +
        "\t\t\t$max 0.07 0.07 0.1" + lb +
        "\t\t}" + lb +
        "\t}" + lb;
    } else if (kind === "monsters") {
      var mName = uniqueResourceKey(entries, "name", "monster_new");
      rootKey = "$monsters";
      rootSpan = parsed ? parsed.monstersSpan : null;
      snippet =
        lb +
        "\t$monster" + lb +
        "\t{" + lb +
        "\t\t$name " + quoteStr(mName) + lb +
        "\t\t$tex_easy \"\"" + lb +
        "\t\t$tex_hard \"\"" + lb +
        "\t\t$model \"\"" + lb +
        "\t\t$animation \"\"" + lb +
        "\t\t$speed 0.5" + lb +
        "\t\t$part_color 1 1 1" + lb +
        "\t\t$part_color_hard 1 0.5 0.2" + lb +
        "\t\t$bbox" + lb +
        "\t\t{" + lb +
        "\t\t\t$min -0.08 0 -0.1" + lb +
        "\t\t\t$max 0.08 0.2 0.1" + lb +
        "\t\t}" + lb +
        "\t\t$obj_bbox" + lb +
        "\t\t{" + lb +
        "\t\t\t$min -0.06 0 -0.08" + lb +
        "\t\t\t$max 0.06 0.18 0.08" + lb +
        "\t\t}" + lb +
        "\t}" + lb;
    } else if (kind === "castles") {
      var cTitle = uniqueCastleTitle(entries, "NEW CASTLE");
      var tail = (src.length && src.charCodeAt(src.length - 1) !== 10) ? lb : "";
      snippet =
        tail + lb +
        "// " + cTitle + lb +
        "$castle" + lb +
        "{" + lb +
        "\t$level \"levels/level_1.txt\"" + lb + lb +
        "\t$color 1 1 1 1" + lb + lb +
        "\t$images" + lb +
        "\t{" + lb +
        "\t\t$image" + lb +
        "\t\t{" + lb +
        "\t\t\t$texture \"\"" + lb +
        "\t\t\t$pos 256 470" + lb +
        "\t\t\t$size 128 128" + lb +
        "\t\t\t$unreg_only 0" + lb +
        "\t\t}" + lb +
        "\t}" + lb +
        "}" + lb;
      return { changed: true, text: src + snippet, nextIndex: entries.length };
    } else {
      return { changed: false, text: src, nextIndex: -1 };
    }

    var nextText;
    if (rootSpan && rootSpan.innerEnd != null) {
      nextText = insertIntoBlockEnd(src, rootSpan, snippet, lb);
    } else {
      var tail2 = (src.length && src.charCodeAt(src.length - 1) !== 10) ? lb : "";
      nextText = src + tail2 + lb + rootKey + lb + "{" + snippet + "}" + lb;
    }
    return { changed: nextText !== src, text: nextText, nextIndex: entries.length };
  }

  function duplicateResourceEntry(text, kind, parsed, index) {
    var entries = (parsed && parsed.entries) || [];
    var entry = entries[index];
    if (!text || !entry || !entry.src) return { changed: false, text: text || "", nextIndex: index };
    var lb = detectLineBreak(text);
    var sp = entry.src;

    if (kind === "castles") {
      var cloneTitle = uniqueCastleTitle(entries, (entry.name || "CASTLE") + " COPY");
      var rawBlock = text.slice(sp.start, sp.end);
      var ins = lb + lb + "// " + cloneTitle + lb + rawBlock;
      var outC = text.slice(0, sp.end) + ins + text.slice(sp.end);
      return { changed: outC !== text, text: outC, nextIndex: index + 1 };
    }

    var lineStart = sp.start;
    while (lineStart > 0 && (text.charCodeAt(lineStart - 1) === 32 || text.charCodeAt(lineStart - 1) === 9)) lineStart--;
    var outerIndent = text.slice(lineStart, sp.start);
    var prefix = text.slice(sp.start, sp.innerBegin);
    var inner = text.slice(sp.innerBegin, sp.innerEnd);
    var suffix = text.slice(sp.innerEnd, sp.end);

    if (kind === "bonuses") {
      var resProp = findBlockProp(inner, "$res_id");
      if (resProp.found && resProp.value) {
        var nextResId = uniqueResourceKey(entries, "resId", resProp.value + "_copy");
        inner = setBlockProp(inner, "$res_id", quoteStr(nextResId));
      } else {
        var nextBName = uniqueResourceKey(entries, "name", (entry.name || "bonus") + "_copy");
        inner = setBlockProp(inner, "$name", quoteStr(nextBName));
      }
    } else if (kind === "monsters") {
      var nextMName = uniqueResourceKey(entries, "name", (entry.name || "monster") + "_copy");
      inner = setBlockProp(inner, "$name", quoteStr(nextMName));
    }

    var out = text.slice(0, sp.end) + lb + lb + outerIndent + prefix + inner + suffix + text.slice(sp.end);
    return { changed: out !== text, text: out, nextIndex: index + 1 };
  }

  function deleteSpanBlock(text, span) {
    if (!text || !span || span.start == null || span.end == null) return { changed: false, text: text || "" };
    var r = expandOuterRangeForDeletion(text, span.start, span.end);
    var out = text.slice(0, r.start) + text.slice(r.end);
    return { changed: out !== text, text: out };
  }

  function deleteResourceEntry(text, kind, parsed, index) {
    var entries = (parsed && parsed.entries) || [];
    var entry = entries[index];
    if (!text || !entry || !entry.src) return { changed: false, text: text || "", nextIndex: index };
    var start = (kind === "castles") ? castleOuterStart(entry) : entry.src.start;
    var r = expandOuterRangeForDeletion(text, start, entry.src.end);
    var out = text.slice(0, r.start) + text.slice(r.end);
    var nextIdx = Math.max(0, Math.min(index, entries.length - 2));
    return { changed: out !== text, text: out, nextIndex: nextIdx };
  }

  function reorderResourceEntry(text, kind, parsed, index, delta) {
    var entries = (parsed && parsed.entries) || [];
    var targetIdx = index + (delta > 0 ? 1 : -1);
    if (!text || !delta || index < 0 || targetIdx < 0 || index >= entries.length || targetIdx >= entries.length) {
      return { changed: false, text: text || "", nextIndex: index };
    }
    var a = entries[index];
    var b = entries[targetIdx];
    if (!a.src || !b.src) return { changed: false, text: text, nextIndex: index };

    var aStart = (kind === "castles") ? castleOuterStart(a) : a.src.start;
    var bStart = (kind === "castles") ? castleOuterStart(b) : b.src.start;
    var firstStart = aStart < bStart ? aStart : bStart;
    var firstEnd = aStart < bStart ? a.src.end : b.src.end;
    var secondStart = aStart < bStart ? bStart : aStart;
    var secondEnd = aStart < bStart ? b.src.end : a.src.end;
    if (firstEnd > secondStart) return { changed: false, text: text, nextIndex: index };

    var firstTxt = text.slice(firstStart, firstEnd);
    var secondTxt = text.slice(secondStart, secondEnd);
    var next = text.slice(0, firstStart) + secondTxt + text.slice(firstEnd, secondStart) + firstTxt + text.slice(secondEnd);
    return { changed: next !== text, text: next, nextIndex: targetIdx };
  }

  function setCastleTitle(text, entry, newTitle) {
    if (!text || !entry || !entry.src) return { changed: false, text: text || "" };
    var clean = String(newTitle || "").replace(/[\r\n]+/g, " ").trim();
    var lb = detectLineBreak(text);
    if (entry.titleSpan) {
      if (!clean) {
        var r = expandOuterRangeForDeletion(text, entry.titleSpan.start, entry.titleSpan.end);
        var removed = text.slice(0, r.start) + text.slice(r.end);
        return { changed: removed !== text, text: removed };
      }
      var rep = text.slice(0, entry.titleSpan.start) + "// " + clean + text.slice(entry.titleSpan.end);
      return { changed: rep !== text, text: rep };
    }
    if (!clean) return { changed: false, text: text };
    var lineStart = entry.src.start;
    while (lineStart > 0 && text.charCodeAt(lineStart - 1) !== 10) lineStart--;
    var ins = "// " + clean + lb;
    var out = text.slice(0, lineStart) + ins + text.slice(lineStart);
    return { changed: out !== text, text: out };
  }

  function setCastleLevels(text, entry, levelsArr) {
    if (!text || !entry || !entry.src) return { changed: false, text: text || "" };
    var inner = text.slice(entry.src.innerBegin, entry.src.innerEnd);
    var lb = detectLineBreak(inner);
    var indent = detectIndent(inner, "\t");

    // Remove all existing top-level $level directives, remembering position of the first one
    var firstPos = -1;
    var cur = inner;
    var guard = 0;
    while (guard++ < 200) {
      var p = findBlockProp(cur, "$level");
      if (!p.found) break;
      if (firstPos === -1) firstPos = p.keyOffset;
      cur = eraseProp(cur, p.keyOffset, p.end);
    }

    var lines = [];
    for (var i = 0; i < (levelsArr || []).length; i++) {
      var v = String(levelsArr[i] || "").trim();
      lines.push(indent + "$level " + quoteStr(v));
    }
    var blockStr = lines.length ? (lb + lines.join(lb)) : "";

    var nextInner;
    if (blockStr) {
      if (firstPos !== -1) {
        // Insert right before the line where the first $level used to be
        var at = Math.min(firstPos, cur.length);
        while (at > 0 && cur.charCodeAt(at - 1) !== 10) at--;
        if (at > 0 && cur.charCodeAt(at - 1) === 10) at--;
        if (at > 0 && cur.charCodeAt(at - 1) === 13) at--;
        nextInner = cur.slice(0, at) + blockStr + cur.slice(at);
      } else {
        nextInner = blockStr + cur;
      }
    } else {
      nextInner = cur;
    }

    var out = text.slice(0, entry.src.innerBegin) + nextInner + text.slice(entry.src.innerEnd);
    return { changed: out !== text, text: out };
  }

  function addCastleImage(text, entry, opts) {
    if (!text || !entry || !entry.src) return { changed: false, text: text || "", imgIndex: -1 };
    opts = opts || {};
    var lb = detectLineBreak(text);
    var gx = opts.x != null ? Math.round(opts.x) : 256;
    var gy = opts.y != null ? Math.round(opts.y) : 470;
    var w = opts.w != null ? Math.round(opts.w) : 128;
    var h = opts.h != null ? Math.round(opts.h) : 128;
    var tex = opts.texture || "";
    var snippet =
      lb +
      "\t\t$image" + lb +
      "\t\t{" + lb +
      "\t\t\t$texture " + quoteStr(tex) + lb +
      "\t\t\t$pos " + gx + " " + gy + lb +
      "\t\t\t$size " + w + " " + h + lb +
      "\t\t\t$unreg_only 0" + lb +
      "\t\t}" + lb;

    var nextText;
    if (entry.imagesSpan && entry.imagesSpan.innerEnd != null) {
      nextText = insertIntoBlockEnd(text, entry.imagesSpan, snippet, lb);
    } else {
      var imgBlock = lb + "\t$images" + lb + "\t{" + snippet + "\t}" + lb;
      nextText = insertIntoBlockEnd(text, entry.src, imgBlock, lb);
    }
    return { changed: nextText !== text, text: nextText, imgIndex: (entry.images || []).length };
  }

  function duplicateCastleImage(text, entry, imgIdx, dx, dy) {
    var imgs = (entry && entry.images) || [];
    var im = imgs[imgIdx];
    if (!text || !im || !im.src) return { changed: false, text: text || "", imgIndex: imgIdx };
    var lb = detectLineBreak(text);
    var sp = im.src;
    var lineStart = sp.start;
    while (lineStart > 0 && (text.charCodeAt(lineStart - 1) === 32 || text.charCodeAt(lineStart - 1) === 9)) lineStart--;
    var outerIndent = text.slice(lineStart, sp.start);
    var prefix = text.slice(sp.start, sp.innerBegin);
    var inner = text.slice(sp.innerBegin, sp.innerEnd);
    var suffix = text.slice(sp.innerEnd, sp.end);
    var nx = Math.round((im.pos[0] || 0) + (dx != null ? dx : 16));
    var ny = Math.round((im.pos[1] || 0) + (dy != null ? dy : -16));
    inner = setBlockProp(inner, "$pos", joinFloats([nx, ny], 2, 2));
    var out = text.slice(0, sp.end) + lb + outerIndent + prefix + inner + suffix + text.slice(sp.end);
    return { changed: out !== text, text: out, imgIndex: imgIdx + 1 };
  }

  function deleteCastleImage(text, entry, imgIdx) {
    var imgs = (entry && entry.images) || [];
    var im = imgs[imgIdx];
    if (!text || !im || !im.src) return { changed: false, text: text || "", imgIndex: -1 };
    var r = deleteSpanBlock(text, im.src);
    return { changed: r.changed, text: r.text, imgIndex: Math.min(imgIdx, imgs.length - 2) };
  }

  function reorderCastleImage(text, entry, imgIdx, delta) {
    var imgs = (entry && entry.images) || [];
    var targetIdx = imgIdx + (delta > 0 ? 1 : -1);
    if (!text || !delta || imgIdx < 0 || targetIdx < 0 || imgIdx >= imgs.length || targetIdx >= imgs.length) {
      return { changed: false, text: text || "", imgIndex: imgIdx };
    }
    var a = imgs[imgIdx], b = imgs[targetIdx];
    if (!a.src || !b.src) return { changed: false, text: text, imgIndex: imgIdx };
    var first = a.src.start < b.src.start ? a : b;
    var second = a.src.start < b.src.start ? b : a;
    if (first.src.end > second.src.start) return { changed: false, text: text, imgIndex: imgIdx };
    var next = text.slice(0, first.src.start) + text.slice(second.src.start, second.src.end) +
               text.slice(first.src.end, second.src.start) + text.slice(first.src.start, first.src.end) +
               text.slice(second.src.end);
    return { changed: next !== text, text: next, imgIndex: targetIdx };
  }

  function addChainSubBlock(text, chainObj, subKind) {
    if (!text || !chainObj || !chainObj.src) return { changed: false, text: text || "" };
    var lb = detectLineBreak(text);
    var snippet;
    if (subKind === "sound") {
      snippet =
        lb +
        "\t$sound" + lb +
        "\t{" + lb +
        "\t\t$sample \"sounds/bonus_take1.wav\"" + lb +
        "\t\t$speed 1" + lb +
        "\t}" + lb;
    } else {
      var nextNum = 5;
      var msgs = chainObj.messages || [];
      if (msgs.length) nextNum = (msgs[msgs.length - 1].num || 0) + 1;
      snippet =
        lb +
        "\t$message" + lb +
        "\t{" + lb +
        "\t\t$num " + nextNum + lb +
        "\t\t$sound \"sounds/bonus_good.wav\"" + lb +
        "\t\t$text " + quoteStr(nextNum + " combo") + lb +
        "\t}" + lb;
    }
    var next = insertIntoBlockEnd(text, chainObj.src, snippet, lb);
    return { changed: next !== text, text: next };
  }

  /* ---------- Script Snippet Extractor (Inspector Code Block) ---------- */
  function extractScriptSnippet(text, span) {
    if (!text || !span || span.start == null || span.end == null) return null;
    var from = span.start;
    var prevNl = from > 0 ? text.lastIndexOf("\n", from - 1) : -1;
    from = prevNl === -1 ? 0 : prevNl + 1;
    var nextNl = text.indexOf("\n", span.end);
    var to = nextNl === -1 ? text.length : nextNl;
    var slice = text.slice(from, to);

    // Count 1-based line number of `from`
    var firstLine = 1;
    for (var i = 0; i < from; i++) if (text.charCodeAt(i) === 10) firstLine++;

    var rawLines = slice.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    var expanded = [];
    var minIndent = Infinity;
    for (var li = 0; li < rawLines.length; li++) {
      var ln = rawLines[li];
      var s = "";
      for (var ci = 0; ci < ln.length; ci++) {
        if (ln.charCodeAt(ci) === 9) {
          var spaces = 4 - (s.length % 4);
          for (var sp = 0; sp < spaces; sp++) s += " ";
        } else {
          s += ln.charAt(ci);
        }
      }
      var nonSp = s.search(/\S/);
      if (nonSp !== -1 && nonSp < minIndent) minIndent = nonSp;
      expanded.push(s);
    }
    if (!isFinite(minIndent)) minIndent = 0;
    for (var j = 0; j < expanded.length; j++) {
      expanded[j] = expanded[j].slice(Math.min(minIndent, expanded[j].length));
    }
    return {
      firstLine: firstLine,
      lastLine: firstLine + expanded.length - 1,
      lines: expanded
    };
  }

  return {
    REMOVE: REMOVE,
    fmtNum: fmtNum,
    joinFloats: joinFloats,
    quoteStr: quoteStr,
    findTopLevelKey: findTopLevelKey,
    findSubBlock: findSubBlock,
    findBlockProp: findBlockProp,
    setBlockProp: setBlockProp,
    applyBlockEdits: applyBlockEdits,
    offsChainEnd: offsChainEnd,
    posPropFor: posPropFor,
    keepOffsDependentsEdits: keepOffsDependentsEdits,
    convertImageOffsToPos: convertImageOffsToPos,
    convertImagePosToOffs: convertImagePosToOffs,
    addElement: addElement,
    deleteElements: deleteElements,
    duplicateElements: duplicateElements,
    reorderElement: reorderElement,
    addResourceEntry: addResourceEntry,
    duplicateResourceEntry: duplicateResourceEntry,
    deleteResourceEntry: deleteResourceEntry,
    reorderResourceEntry: reorderResourceEntry,
    deleteSpanBlock: deleteSpanBlock,
    setCastleTitle: setCastleTitle,
    setCastleLevels: setCastleLevels,
    addCastleImage: addCastleImage,
    duplicateCastleImage: duplicateCastleImage,
    deleteCastleImage: deleteCastleImage,
    reorderCastleImage: reorderCastleImage,
    addChainSubBlock: addChainSubBlock,
    extractScriptSnippet: extractScriptSnippet,
    getItemByRef: getItemByRef,
    detectItemResizeKind: detectItemResizeKind,
    itemStructuralType: itemStructuralType,
    analyzeSelectionResize: analyzeSelectionResize
  };
});
