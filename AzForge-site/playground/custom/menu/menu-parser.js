/* ==========================================================================
 * AzForge Studio — Azangara Menu, Config & Resource Script Parsers
 * (custom/menu/menu-parser.js)
 *
 * UMD module (window.AzMenuParser + module.exports).
 * Parses:
 *   - scripts/menu_cfg.txt        (parseMenuCfg)
 *   - scripts/menu_*.txt, help_page*.txt, nag_*.txt, unable_*.txt,
 *     statistic_*.txt, bonus_stat_*.txt (parseMenuScript)
 *   - scripts/bonus_res.txt       (parseBonusRes)
 *   - scripts/monster_res.txt     (parseMonsterRes)
 *   - scripts/castles_list.txt    (parseCastles)
 *   - default.cfg / Azangara.cfg  (parseKeyBinds)
 *   - Menu transition map graph   (buildMenuMapGraph)
 *   - Game model/texture fallback (buildGameResourceIndex)
 * ========================================================================== */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.AzMenuParser = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  /* ---------- Comment Masking & Line Offset Indexing ---------- */
  function maskComments(src) {
    var s = String(src == null ? "" : src);
    var n = s.length;
    var out = new Array(n);
    var inStr = false;
    for (var i = 0; i < n; i++) {
      var ch = s.charCodeAt(i);
      if (inStr) {
        out[i] = s[i];
        if (ch === 34) inStr = false;
        continue;
      }
      if (ch === 34) {
        inStr = true;
        out[i] = '"';
        continue;
      }
      if (ch === 47 && i + 1 < n) {
        var nx = s.charCodeAt(i + 1);
        if (nx === 47) {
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
        if (nx === 42) {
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
      }
      out[i] = s[i];
    }
    return out.join("");
  }

  function buildLineIndex(src) {
    var starts = [0];
    var s = String(src || "");
    for (var i = 0; i < s.length; i++) {
      if (s.charCodeAt(i) === 10) starts.push(i + 1);
    }
    return starts;
  }

  function offsetToLine(lineStarts, off) {
    var lo = 0;
    var hi = lineStarts.length - 1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= off) lo = mid + 1;
      else hi = mid - 1;
    }
    return Math.max(1, hi + 1);
  }

  function isIdentChar(chCode) {
    return (chCode >= 48 && chCode <= 57) ||
           (chCode >= 65 && chCode <= 90) ||
           (chCode >= 97 && chCode <= 122) ||
           chCode === 95;
  }

  function isWsCode(c) {
    return c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11;
  }

  function normRel(p) {
    return String(p || "")
      .replace(/\\/g, "/")
      .trim()
      .replace(/^["']+/, "")
      .replace(/["']+$/, "")
      .replace(/^\/+/, "");
  }

  function baseName(p) {
    var s = normRel(p);
    var idx = s.lastIndexOf("/");
    return idx === -1 ? s : s.slice(idx + 1);
  }

  function stemOf(p) {
    var b = baseName(p);
    var dot = b.lastIndexOf(".");
    return dot > 0 ? b.slice(0, dot) : b;
  }

  /* ---------- Low-Level Block & Field Extraction ---------- */
  function findScriptKey(content, key, fromPos) {
    if (!content || !key) return -1;
    var search = key.charCodeAt(0) === 36 ? key : ("$" + key);
    var p = fromPos || 0;
    var n = content.length;
    var slen = search.length;
    while (p < n) {
      var k = content.indexOf(search, p);
      if (k === -1) return -1;
      var after = k + slen;
      if (after < n && isIdentChar(content.charCodeAt(after))) {
        p = k + 1;
        continue;
      }
      return k;
    }
    return -1;
  }

  function findMatchingCloseBrace(content, openBrace) {
    if (openBrace < 0 || openBrace >= content.length || content.charCodeAt(openBrace) !== 123) {
      return -1;
    }
    var n = content.length;
    var depth = 1;
    var inStr = false;
    for (var i = openBrace + 1; i < n; i++) {
      var c = content.charCodeAt(i);
      if (inStr) {
        if (c === 34) inStr = false;
        continue;
      }
      if (c === 34) {
        inStr = true;
        continue;
      }
      if (c === 123) depth++;
      else if (c === 125) {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  function extractNamedBlock(content, keyName, fromPos) {
    var k = findScriptKey(content, keyName, fromPos || 0);
    if (k === -1) return null;
    var open = content.indexOf("{", k + keyName.length + (keyName.charCodeAt(0) === 36 ? 0 : 1));
    if (open === -1) return null;
    var close = findMatchingCloseBrace(content, open);
    if (close === -1) return null;
    return {
      keyPos: k,
      openPos: open,
      closePos: close,
      nextPos: close + 1,
      inner: content.slice(open + 1, close)
    };
  }

  function extractValue(content, key, fromPos) {
    var k = findScriptKey(content, key, fromPos || 0);
    if (k === -1) return { found: false, value: "", nextPos: fromPos || 0 };
    var searchLen = key.charCodeAt(0) === 36 ? key.length : (key.length + 1);
    var p = k + searchLen;
    var n = content.length;
    while (p < n && isWsCode(content.charCodeAt(p))) p++;
    if (p >= n) return { found: true, value: "", nextPos: p };
    if (content.charCodeAt(p) === 34) {
      var q1 = p + 1;
      var q2 = content.indexOf('"', q1);
      if (q2 === -1) return { found: false, value: "", nextPos: n };
      return { found: true, value: content.slice(q1, q2), nextPos: q2 + 1 };
    }
    var end = p;
    while (end < n) {
      var c = content.charCodeAt(end);
      if (c === 10 || c === 13 || c === 36 || c === 125) break;
      end++;
    }
    return { found: true, value: content.slice(p, end).trim(), nextPos: end };
  }

  function extractStr(content, key) {
    var r = extractValue(content, key, 0);
    return r.found ? r.value : "";
  }

  function extractQuotedExact(content, key) {
    var k = findScriptKey(content, key, 0);
    if (k === -1) return "";
    var searchLen = key.charCodeAt(0) === 36 ? key.length : (key.length + 1);
    var p = k + searchLen;
    var n = content.length;
    while (p < n && isWsCode(content.charCodeAt(p))) p++;
    if (p >= n || content.charCodeAt(p) !== 34) return "";
    var q2 = content.indexOf('"', p + 1);
    if (q2 === -1) return "";
    return content.slice(p + 1, q2);
  }

  function readFloats(content, key, count) {
    var k = findScriptKey(content, key, 0);
    if (k === -1) return null;
    var searchLen = key.charCodeAt(0) === 36 ? key.length : (key.length + 1);
    var p = k + searchLen;
    var n = content.length;
    while (p < n && isWsCode(content.charCodeAt(p))) p++;
    var end = p;
    while (end < n) {
      var c = content.charCodeAt(end);
      if (c === 10 || c === 13 || c === 36 || c === 125) break;
      end++;
    }
    var slice = content.slice(p, end).trim();
    if (!slice) return null;
    var parts = slice.split(/[\s,]+/);
    var out = [];
    for (var i = 0; i < count; i++) {
      if (i >= parts.length) return null;
      var v = parseFloat(parts[i]);
      if (!isFinite(v)) return null;
      out.push(v);
    }
    return out;
  }

  function readFloatDef(content, key, defVal) {
    var arr = readFloats(content, key, 1);
    return arr ? arr[0] : defVal;
  }

  function readFlag(content, key, defVal) {
    var r = extractValue(content, key, 0);
    if (!r.found) return defVal;
    if (!r.value) return true;
    var v = parseFloat(r.value);
    if (isFinite(v)) return v !== 0;
    var ch = r.value.charAt(0).toLowerCase();
    return ch === "t" || ch === "y";
  }

  function makeSpan(lineStarts, baseOff, relKey, relClose, relOpen) {
    var start = baseOff + relKey;
    var end = baseOff + relClose + 1;
    var hasInner = relOpen != null && relOpen >= 0 && relClose >= relOpen;
    return {
      start: start,
      end: end,
      innerBegin: hasInner ? (baseOff + relOpen + 1) : start,
      innerEnd: hasInner ? (baseOff + relClose) : end,
      line: offsetToLine(lineStarts, start),
      lineEnd: offsetToLine(lineStarts, Math.max(start, end - 1))
    };
  }

  /* ---------- Default MenuCFG & Parser (scripts/menu_cfg.txt) ---------- */
  function defaultItemAnim() {
    return {
      colorPassive:  [0.7, 0.7, 0.7, 1],
      colorActive:   [1, 1, 1, 1],
      colorDisabled: [0.4, 0.4, 0.4, 1],
      colorBlocked:  [0.5, 0.5, 0.5, 1],
      scalePassive:  [1, 1],
      scaleActive:   [1.1, 1.1],
      scaleDisabled: [1, 1],
      scaleBlocked:  [1, 1]
    };
  }

  function parseItemAnimFields(block, target) {
    var c;
    if ((c = readFloats(block, "color_passive", 4))) target.colorPassive = c;
    if ((c = readFloats(block, "color_active", 4))) target.colorActive = c;
    if ((c = readFloats(block, "color_disabled", 4))) target.colorDisabled = c;
    if ((c = readFloats(block, "color_blocked", 4))) target.colorBlocked = c;
    if ((c = readFloats(block, "scale_passive", 2))) target.scalePassive = c;
    if ((c = readFloats(block, "scale_active", 2))) target.scaleActive = c;
    if ((c = readFloats(block, "scale_disabled", 2))) target.scaleDisabled = c;
    if ((c = readFloats(block, "scale_blocked", 2))) target.scaleBlocked = c;
  }

  function defaultMenuCfg() {
    return {
      loaded: false,
      fonts: [],
      itemRect: "",
      cursorCtrl: "",
      itemAnim: {
        anim: defaultItemAnim(),
        cursorModel: {
          model: "",
          texture: "",
          activeScale: 5,
          passiveScale: 1,
          color: [1, 1, 1, 1]
        }
      },
      ctrlAnim: {
        anim: defaultItemAnim()
      },
      itemPlank: {
        texLeft: "",
        texTile: "",
        texRight: "",
        tileSizeX: 30,
        tileSizeY: 30,
        offsX: 0,
        offsY: 0,
        anim: defaultItemAnim()
      },
      list: {
        tLeft: "",
        tTile: "",
        tRight: "",
        tSizeX: 16,
        tSizeY: 20,
        leftIdle: "",
        leftAct: "",
        rightIdle: "",
        rightAct: "",
        arrSizeX: 16,
        arrSizeY: 16
      },
      slider: {
        lLeft: "",
        lTile: "",
        lRight: "",
        lSizeX: 16,
        lSizeY: 16,
        sw: "",
        swActive: "",
        swSizeX: 16,
        swSizeY: 16
      },
      ctrlCastleAnim: {
        loaded: false,
        activateSpeed: 3,
        partSpeed: 3,
        partTex: "",
        partSizeX: 20,
        partSizeY: 20,
        doorPulse: 6,
        colorPassive: [0.85, 0.85, 0.85, 1],
        colorActive: [1, 1, 1, 1],
        colorDisabled: [0.55, 0.55, 0.55, 1],
        colorBlocked: [0.5, 0.5, 0.5, 1]
      },
      helpString: {
        loaded: false,
        fontScaleX: 0.75,
        fontScaleY: 0.75,
        vertPos: 24,
        colorStart: [1, 1, 0.5, 1],
        colorEnd: [1, 1, 1, 1]
      },
      warningString: {
        loaded: false,
        fontScaleX: 0.75,
        fontScaleY: 0.75,
        vertPos: 24,
        colorStart: [1, 0.1, 0.1, 1],
        colorEnd: [1, 0.5, 0.5, 1]
      }
    };
  }

  function parseMenuCfg(rawText) {
    var cfg = defaultMenuCfg();
    if (!rawText) return cfg;
    var clean = maskComments(rawText);
    cfg.loaded = true;

    // Top-level cursor rect keys
    cfg.itemRect = normRel(extractStr(clean, "item_rect"));
    cfg.cursorCtrl = normRel(extractStr(clean, "cursor_ctrl"));

    // $menu_fonts
    var mf = extractNamedBlock(clean, "menu_fonts", 0);
    if (mf) {
      var fp = 0;
      while (fp < mf.inner.length) {
        var fb = extractNamedBlock(mf.inner, "font", fp);
        if (!fb) break;
        fp = fb.nextPos;
        var id = extractStr(fb.inner, "id");
        var file = normRel(extractStr(fb.inner, "fontfile"));
        if (id && file) cfg.fonts.push({ id: id, fontfile: file });
      }
    }

    // $item_anim (top level)
    var pos = 0;
    while (pos < clean.length) {
      var k = clean.indexOf("$", pos);
      if (k === -1) break;
      var nameEnd = k + 1;
      while (nameEnd < clean.length && isIdentChar(clean.charCodeAt(nameEnd))) nameEnd++;
      var name = clean.slice(k + 1, nameEnd);
      var open = nameEnd;
      while (open < clean.length && isWsCode(clean.charCodeAt(open))) open++;
      if (open < clean.length && clean.charCodeAt(open) === 123) {
        var close = findMatchingCloseBrace(clean, open);
        if (close === -1) break;
        var body = clean.slice(open + 1, close);
        pos = close + 1;

        if (name === "item_anim") {
          parseItemAnimFields(body, cfg.itemAnim.anim);
          var cm = extractNamedBlock(body, "cursor_model", 0);
          if (cm) {
            cfg.itemAnim.cursorModel.model = normRel(extractStr(cm.inner, "model"));
            cfg.itemAnim.cursorModel.texture = normRel(extractStr(cm.inner, "texture"));
            cfg.itemAnim.cursorModel.activeScale = readFloatDef(cm.inner, "active_scale", 5);
            cfg.itemAnim.cursorModel.passiveScale = readFloatDef(cm.inner, "inactive_scale", readFloatDef(cm.inner, "passive_scale", 1));
            var col = readFloats(cm.inner, "color", 4);
            if (col) cfg.itemAnim.cursorModel.color = col;
          }
        } else if (name === "ctrl_anim") {
          parseItemAnimFields(body, cfg.ctrlAnim.anim);
        } else if (name === "item_plank") {
          cfg.itemPlank.texLeft = normRel(extractStr(body, "tex_left"));
          cfg.itemPlank.texTile = normRel(extractStr(body, "tex_tile"));
          cfg.itemPlank.texRight = normRel(extractStr(body, "tex_right"));
          var ts = readFloats(body, "tile_size", 2);
          if (ts) { cfg.itemPlank.tileSizeX = ts[0]; cfg.itemPlank.tileSizeY = ts[1]; }
          var offs = readFloats(body, "offs", 2);
          if (offs) { cfg.itemPlank.offsX = offs[0]; cfg.itemPlank.offsY = offs[1]; }
          var subAnim = extractNamedBlock(body, "item_anim", 0);
          if (subAnim) parseItemAnimFields(subAnim.inner, cfg.itemPlank.anim);
        } else if (name === "list") {
          cfg.list.tLeft = normRel(extractStr(body, "t_left"));
          cfg.list.tTile = normRel(extractStr(body, "t_tile"));
          cfg.list.tRight = normRel(extractStr(body, "t_right"));
          var lts = readFloats(body, "t_size", 2);
          if (lts) { cfg.list.tSizeX = lts[0]; cfg.list.tSizeY = lts[1]; }
          cfg.list.leftIdle = normRel(extractStr(body, "left") || extractStr(body, "left_idle"));
          cfg.list.leftAct = normRel(extractStr(body, "left_act"));
          cfg.list.rightIdle = normRel(extractStr(body, "right") || extractStr(body, "right_idle"));
          cfg.list.rightAct = normRel(extractStr(body, "right_act"));
          var asz = readFloats(body, "size", 2) || readFloats(body, "arr_size", 2);
          if (asz) { cfg.list.arrSizeX = asz[0]; cfg.list.arrSizeY = asz[1]; }
        } else if (name === "slider") {
          cfg.slider.lLeft = normRel(extractStr(body, "l_left"));
          cfg.slider.lTile = normRel(extractStr(body, "l_tile"));
          cfg.slider.lRight = normRel(extractStr(body, "l_right"));
          var sls = readFloats(body, "l_size", 2);
          if (sls) { cfg.slider.lSizeX = sls[0]; cfg.slider.lSizeY = sls[1]; }
          cfg.slider.sw = normRel(extractStr(body, "sw"));
          cfg.slider.swActive = normRel(extractStr(body, "sw_active"));
          var sws = readFloats(body, "sw_size", 2);
          if (sws) { cfg.slider.swSizeX = sws[0]; cfg.slider.swSizeY = sws[1]; }
        } else if (name === "ctrl_castle_anim") {
          cfg.ctrlCastleAnim.loaded = true;
          cfg.ctrlCastleAnim.activateSpeed = readFloatDef(body, "activate_speed", 3);
          cfg.ctrlCastleAnim.partSpeed = readFloatDef(body, "part_speed", 3);
          cfg.ctrlCastleAnim.partTex = normRel(extractStr(body, "part_tex"));
          var psz = readFloats(body, "part_size", 2);
          if (psz) { cfg.ctrlCastleAnim.partSizeX = psz[0]; cfg.ctrlCastleAnim.partSizeY = psz[1]; }
          cfg.ctrlCastleAnim.doorPulse = readFloatDef(body, "door_pulse", 6);
          parseItemAnimFields(body, cfg.ctrlCastleAnim);
        } else if (name === "help_string" || name === "warning_string") {
          var hs = name === "help_string" ? cfg.helpString : cfg.warningString;
          hs.loaded = true;
          var fs = readFloats(body, "font_scale", 2);
          if (fs) { hs.fontScaleX = fs[0]; hs.fontScaleY = fs[1]; }
          else {
            var fs1 = readFloats(body, "font_scale", 1);
            if (fs1) { hs.fontScaleX = fs1[0]; hs.fontScaleY = fs1[0]; }
          }
          hs.vertPos = readFloatDef(body, "vert_pos", 24);
          var cs = readFloats(body, "color_start", 4);
          if (cs) hs.colorStart = cs;
          var ce = readFloats(body, "color_end", 4);
          if (ce) hs.colorEnd = ce;
        }
      } else {
        pos = nameEnd;
      }
    }

    return cfg;
  }

  /* ---------- Menu Script Parser (ParseMenus.cpp parity) ---------- */
  function parseCaptionBlock(itemContent) {
    var cb = extractNamedBlock(itemContent, "caption", 0);
    if (!cb) return { text: "", offsetX: 0, offsetY: 0, rectLength: 0 };
    var offs = readFloats(cb.inner, "offs", 2);
    return {
      text: extractStr(cb.inner, "text"),
      offsetX: offs ? offs[0] : 0,
      offsetY: offs ? offs[1] : 0,
      rectLength: readFloatDef(cb.inner, "rect_len", 0)
    };
  }

  function parseCursor3DBlock(itemContent) {
    var cb = extractNamedBlock(itemContent, "cursor3d", 0);
    if (!cb) {
      return { enabled: false, orientX: 0, orientY: 0, orientZ: 0, posX: 0, posY: 0, posZ: 0 };
    }
    var orient = readFloats(cb.inner, "orient", 3) || [0, 0, 0];
    var pos = readFloats(cb.inner, "pos", 3) || [0, 0, 0];
    return {
      enabled: true,
      orientX: orient[0],
      orientY: orient[1],
      orientZ: orient[2],
      posX: pos[0],
      posY: pos[1],
      posZ: pos[2]
    };
  }

  function parseHeaderBlock(body, span) {
    var h = {
      menuId: extractStr(body, "menu_id"),
      musicPath: normRel(extractStr(body, "music")),
      hasHelpPos: false,
      helpPosX: 320,
      helpPosY: 20,
      helpColors: {
        valid: false,
        warnStart: [1, 0, 0, 1],
        warnEnd: [1, 0.5, 0.5, 1],
        helpStart: [1, 1, 0.5, 1],
        helpEnd: [1, 1, 1, 1],
        lockStart: [1, 0.1, 0.1, 1],
        lockEnd: [0.44, 0.22, 0.11, 1]
      },
      delimiter: extractStr(body, "delimiter"),
      helpEmpty: extractStr(body, "help_empty"),
      enabledCastles: [],
      helpPages: [],
      src: span
    };

    var hp = readFloats(body, "help_pos", 2);
    if (hp) {
      h.hasHelpPos = true;
      h.helpPosX = hp[0];
      h.helpPosY = hp[1];
    }

    var hc = extractNamedBlock(body, "help_colors", 0);
    if (hc) {
      h.helpColors.valid = true;
      var q;
      if ((q = readFloats(hc.inner, "warn_start", 4))) h.helpColors.warnStart = q;
      if ((q = readFloats(hc.inner, "warn_end", 4))) h.helpColors.warnEnd = q;
      if ((q = readFloats(hc.inner, "help_start", 4))) h.helpColors.helpStart = q;
      if ((q = readFloats(hc.inner, "help_end", 4))) h.helpColors.helpEnd = q;
      if ((q = readFloats(hc.inner, "lock_start", 4))) h.helpColors.lockStart = q;
      if ((q = readFloats(hc.inner, "lock_end", 4))) h.helpColors.lockEnd = q;
    }

    var ec = extractNamedBlock(body, "enabled_castles", 0);
    if (ec) {
      var ip = 0;
      while (ip < ec.inner.length) {
        var r = extractValue(ec.inner, "item", ip);
        if (!r.found) break;
        ip = r.nextPos;
        var cleaned = r.value.replace(/,\s*$/, "").trim();
        if (cleaned) h.enabledCastles.push(cleaned);
      }
    }

    var pg = extractNamedBlock(body, "pages", 0);
    if (pg) {
      var pp = 0;
      while (pp < pg.inner.length) {
        var pr = extractValue(pg.inner, "page", pp);
        if (!pr.found) break;
        pp = pr.nextPos;
        if (pr.value) h.helpPages.push(normRel(pr.value));
      }
    }

    return h;
  }

  function parseButtonCore(itemContent, isTextButtonsBlock, span) {
    var pos = readFloats(itemContent, "pos", 2) || [0, 0];
    var sz = readFloats(itemContent, "rect_size", 2) || [0, 0];
    var cap = parseCaptionBlock(itemContent);
    var cur = parseCursor3DBlock(itemContent);

    return {
      index: 0,
      id: extractStr(itemContent, "id"),
      text: extractStr(itemContent, "text"),
      helpText: extractStr(itemContent, "help"),
      warningText: extractStr(itemContent, "warning"),
      lockText: extractStr(itemContent, "lock"),
      subMenu: extractStr(itemContent, "sub_menu"),
      boxMenu: extractStr(itemContent, "box_menu"),
      regMenu: normRel(extractStr(itemContent, "reg_menu")),
      x: pos[0],
      y: pos[1],
      width: sz[0],
      height: sz[1],
      plankWidth: readFloatDef(itemContent, "plank_width", 0),
      hAlign: extractStr(itemContent, "h_align") || "center",
      vAlign: extractStr(itemContent, "v_align") || "center",
      isTextButton: !!isTextButtonsBlock,
      isImageButton: false,
      isHotkeyButton: false,
      textAnchorBottomLeft: !!isTextButtonsBlock || (findScriptKey(itemContent, "keyctrl_button", 0) !== -1),
      imgEnabled: "",
      imgDisabled: "",
      imgHorzFlip: false,
      hasItemAnim: false,
      itemAnim: defaultItemAnim(),
      cursor3d: cur,
      caption: cap.text,
      captionOffsetX: cap.offsetX,
      captionOffsetY: cap.offsetY,
      captionRectLength: cap.rectLength,
      unregEnabled: readFlag(itemContent, "unreg_enabled", true),
      src: span
    };
  }

  function parseMenuScript(rawText) {
    var doc = {
      rawText: rawText ? String(rawText) : "",
      header: parseHeaderBlock("", null),
      images: [],
      animatedImages: [],
      statics: [],
      buttons: [],
      lists: [],
      sliders: [],
      models: [],
      castleButtons: [],
      tables: [],
      stats: { totalElements: 0 }
    };
    if (!rawText) return doc;

    var text = String(rawText);
    var clean = maskComments(text);
    var lineStarts = buildLineIndex(text);

    var pos = 0;
    var n = clean.length;
    while (pos < n) {
      var k = clean.indexOf("$", pos);
      if (k === -1) break;
      var nameEnd = k + 1;
      while (nameEnd < n && isIdentChar(clean.charCodeAt(nameEnd))) nameEnd++;
      var blockType = clean.slice(k + 1, nameEnd);
      var open = nameEnd;
      while (open < n && isWsCode(clean.charCodeAt(open))) open++;
      if (open >= n || clean.charCodeAt(open) !== 123) {
        pos = nameEnd;
        continue;
      }
      var close = findMatchingCloseBrace(clean, open);
      if (close === -1) close = n;

      var body = clean.slice(open + 1, close);
      var bodyBase = open + 1;
      var topSpan = makeSpan(lineStarts, 0, k, Math.min(close, n - 1), open);
      pos = close < n ? (close + 1) : n;

      if (blockType === "header") {
        doc.header = parseHeaderBlock(body, topSpan);
      } else if (blockType === "images") {
        var ip = 0;
        var havePrev = false;
        var prevX = 0, prevY = 0, prevW = 0, prevH = 0;
        while (ip < body.length) {
          var ib = extractNamedBlock(body, "image", ip);
          if (!ib) break;
          ip = ib.nextPos;
          var ic = ib.inner;
          var texPath = normRel(extractStr(ic, "texture"));
          var pArr = readFloats(ic, "pos", 2);
          var sArr = readFloats(ic, "size", 2);
          var offsKey = findScriptKey(ic, "offs", 0);
          var posKey = findScriptKey(ic, "pos", 0);
          var hasOffs = false;
          var offsX = 0, offsY = 0;
          if (offsKey !== -1 && (posKey === -1 || offsKey < posKey)) {
            var oArr = readFloats(ic, "offs", 2);
            if (oArr) {
              hasOffs = true;
              offsX = oArr[0];
              offsY = oArr[1];
            }
          }
          var img = {
            index: doc.images.length,
            texturePath: texPath,
            x: pArr ? pArr[0] : 0,
            y: pArr ? pArr[1] : 0,
            width: sArr ? sArr[0] : 0,
            height: sArr ? sArr[1] : 0,
            horzFlip: readFlag(ic, "horz_flip", false),
            vertFlip: readFlag(ic, "vert_flip", false),
            horzRept: Math.max(1, Math.round(readFloatDef(ic, "horz_rept", 1))),
            vertRept: Math.max(1, Math.round(readFloatDef(ic, "vert_rept", 1))),
            unregOnly: readFlag(ic, "unreg_only", false),
            hasOffs: false,
            offsX: offsX,
            offsY: offsY,
            offsBaseIndex: -1,
            src: makeSpan(lineStarts, bodyBase, ib.keyPos, ib.closePos, ib.openPos)
          };
          if (hasOffs && havePrev) {
            img.x = prevX + offsX;
            img.y = prevY + offsY;
            img.hasOffs = true;
            img.offsBaseIndex = doc.images.length - 1;
          }
          if (img.width <= 0 && havePrev) img.width = prevW;
          if (img.height <= 0 && havePrev) img.height = prevH;
          havePrev = true;
          prevX = img.x;
          prevY = img.y;
          prevW = img.width;
          prevH = img.height;
          doc.images.push(img);
        }
      } else if (blockType === "images_anim") {
        var ap = 0;
        while (ap < body.length) {
          var ab = extractNamedBlock(body, "image", ap);
          if (!ab) break;
          ap = ab.nextPos;
          var ac = ab.inner;
          var apPos = readFloats(ac, "pos", 2) || [0, 0];
          var apSz = readFloats(ac, "size", 2) || [0, 0];
          var paths = [];
          var fps = 1;
          var frBlock = extractNamedBlock(ac, "frames", 0);
          if (frBlock) {
            var tp = 0;
            while (tp < frBlock.inner.length) {
              var tr = extractValue(frBlock.inner, "texture", tp);
              if (!tr.found) break;
              tp = tr.nextPos;
              if (tr.value) paths.push(normRel(tr.value));
            }
            fps = readFloatDef(frBlock.inner, "fps", 1);
          }
          doc.animatedImages.push({
            index: doc.animatedImages.length,
            id: "anim_" + doc.animatedImages.length,
            x: apPos[0],
            y: apPos[1],
            width: apSz[0],
            height: apSz[1],
            texturePaths: paths,
            fps: fps > 0 ? fps : 1,
            unregOnly: readFlag(ac, "unreg_only", false),
            src: makeSpan(lineStarts, bodyBase, ab.keyPos, ab.closePos, ab.openPos)
          });
        }
      } else if (blockType === "static_text") {
        var sp = 0;
        while (sp < body.length) {
          var sb = extractNamedBlock(body, "static", sp);
          if (!sb) break;
          sp = sb.nextPos;
          var sc = sb.inner;
          var stText = extractQuotedExact(sc, "text");
          var stPos = readFloats(sc, "pos", 2) || [0, 0];
          var stScale = readFloats(sc, "font_scale", 2) || [1, 1];
          var stCol = readFloats(sc, "font_color", 4) || [1, 1, 1, 1];
          doc.statics.push({
            index: doc.statics.length,
            fontId: extractStr(sc, "font_id"),
            align: extractStr(sc, "align") || "left",
            text: stText,
            x: stPos[0],
            y: stPos[1],
            fontScaleX: stScale[0],
            fontScaleY: stScale[1],
            colorR: stCol[0],
            colorG: stCol[1],
            colorB: stCol[2],
            colorA: stCol[3],
            lineHeight: readFloatDef(sc, "line_height", 0),
            unregOnly: readFlag(sc, "unreg_only", false),
            src: makeSpan(lineStarts, bodyBase, sb.keyPos, sb.closePos, sb.openPos)
          });
        }
      } else if (blockType === "menu_items" || blockType === "text_buttons") {
        var isTxt = blockType === "text_buttons";
        var bp = 0;
        while (bp < body.length) {
          var kItem = findScriptKey(body, "item", bp);
          var kBtn = findScriptKey(body, "button", bp);
          var chosenKey = null;
          if (kItem !== -1 && (kBtn === -1 || kItem < kBtn)) chosenKey = "item";
          else if (kBtn !== -1) chosenKey = "button";
          if (!chosenKey) break;
          var bb = extractNamedBlock(body, chosenKey, bp);
          if (!bb) break;
          bp = bb.nextPos;
          var btn = parseButtonCore(bb.inner, isTxt, makeSpan(lineStarts, bodyBase, bb.keyPos, bb.closePos, bb.openPos));
          btn.sectionKey = isTxt ? "$text_buttons" : "$menu_items";
          btn.index = doc.buttons.length;
          doc.buttons.push(btn);
        }
      } else if (blockType === "img_buttons") {
        var ibp = 0;
        while (ibp < body.length) {
          var ibb = extractNamedBlock(body, "button", ibp);
          if (!ibb) break;
          ibp = ibb.nextPos;
          var ic2 = ibb.inner;
          var b2 = parseButtonCore(ic2, false, makeSpan(lineStarts, bodyBase, ibb.keyPos, ibb.closePos, ibb.openPos));
          b2.sectionKey = "$img_buttons";
          b2.imgEnabled = normRel(extractStr(ic2, "img_enabled"));
          b2.imgDisabled = normRel(extractStr(ic2, "img_disabled"));
          b2.imgHorzFlip = readFlag(ic2, "horz_flip", false);
          b2.isImageButton = true;
          b2.isTextButton = false;
          b2.textAnchorBottomLeft = false;
          var ia = extractNamedBlock(ic2, "item_anim", 0);
          if (ia) {
            b2.hasItemAnim = true;
            parseItemAnimFields(ia.inner, b2.itemAnim);
          }
          b2.index = doc.buttons.length;
          doc.buttons.push(b2);
        }
      } else if (blockType === "hotkey_buttons") {
        var hbp = 0;
        while (hbp < body.length) {
          var hbb = extractNamedBlock(body, "button", hbp);
          if (!hbb) break;
          hbp = hbb.nextPos;
          var hb = parseButtonCore(hbb.inner, true, makeSpan(lineStarts, bodyBase, hbb.keyPos, hbb.closePos, hbb.openPos));
          hb.sectionKey = "$hotkey_buttons";
          hb.isHotkeyButton = true;
          hb.index = doc.buttons.length;
          doc.buttons.push(hb);
        }
      } else if (blockType === "lists") {
        var lp = 0;
        while (lp < body.length) {
          var lb = extractNamedBlock(body, "list", lp);
          if (!lb) break;
          lp = lb.nextPos;
          var lc = lb.inner;
          var lid = extractStr(lc, "id");
          var lPos = readFloats(lc, "pos", 2) || [0, 0];
          var lSz = readFloats(lc, "rect_size", 2) || [0, 0];
          var lCap = parseCaptionBlock(lc);
          var lItems = [];
          var itemsBlock = extractNamedBlock(lc, "items", 0);
          if (itemsBlock) {
            var itp = 0;
            while (itp < itemsBlock.inner.length) {
              var itv = extractValue(itemsBlock.inner, "text", itp);
              if (!itv.found) break;
              itp = itv.nextPos;
              if (itv.value) lItems.push(itv.value);
            }
          }
          doc.lists.push({
            index: doc.lists.length,
            id: lid,
            x: lPos[0],
            y: lPos[1],
            width: lSz[0],
            height: lSz[1],
            hAlign: extractStr(lc, "h_align") || "center",
            vAlign: extractStr(lc, "v_align") || "center",
            caption: lCap.text,
            captionOffsetX: lCap.offsetX,
            captionOffsetY: lCap.offsetY,
            captionRectLength: lCap.rectLength,
            items: lItems,
            helpText: extractStr(lc, "help"),
            warningText: extractStr(lc, "warning"),
            lockText: extractStr(lc, "lock"),
            unregEnabled: readFlag(lc, "unreg_enabled", true),
            src: makeSpan(lineStarts, bodyBase, lb.keyPos, lb.closePos, lb.openPos)
          });
        }
      } else if (blockType === "sliders") {
        var slp = 0;
        while (slp < body.length) {
          var slb = extractNamedBlock(body, "slider", slp);
          if (!slb) break;
          slp = slb.nextPos;
          var slc = slb.inner;
          var slid = extractStr(slc, "id");
          var sPos = readFloats(slc, "pos", 2) || [0, 0];
          var sSz = readFloats(slc, "rect_size", 2) || [0, 0];
          var sMar = readFloats(slc, "margin", 2) || [0, 0];
          var sRng = readFloats(slc, "range", 2) || [0, 1];
          var sCap = parseCaptionBlock(slc);
          doc.sliders.push({
            index: doc.sliders.length,
            id: slid,
            x: sPos[0],
            y: sPos[1],
            width: sSz[0],
            height: sSz[1],
            marginLeft: sMar[0],
            marginRight: sMar[1],
            rangeMin: sRng[0],
            rangeMax: sRng[1],
            hAlign: extractStr(slc, "h_align") || "center",
            vAlign: extractStr(slc, "v_align") || "center",
            caption: sCap.text,
            captionOffsetX: sCap.offsetX,
            captionOffsetY: sCap.offsetY,
            captionRectLength: sCap.rectLength,
            helpText: extractStr(slc, "help"),
            warningText: extractStr(slc, "warning"),
            lockText: extractStr(slc, "lock"),
            unregEnabled: readFlag(slc, "unreg_enabled", true),
            src: makeSpan(lineStarts, bodyBase, slb.keyPos, slb.closePos, slb.openPos)
          });
        }
      } else if (blockType === "models") {
        var mp = 0;
        while (mp < body.length) {
          var mb = extractNamedBlock(body, "item", mp);
          if (!mb) break;
          mp = mb.nextPos;
          var mc = mb.inner;
          var mPath = normRel(extractStr(mc, "model"));
          var mPos = readFloats(mc, "pos", 3) || [0, 0, -10];
          var mRot = readFloats(mc, "rotate", 3);
          var mOri = readFloats(mc, "orient", 3);
          var mAxis = readFloats(mc, "axis", 3);
          var mAr = readFloats(mc, "anim_range", 2);
          var mFpsKey = findScriptKey(mc, "anim_fps", 0);
          var mFr = readFloats(mc, "frame", 1);
          doc.models.push({
            index: doc.models.length,
            modelPath: mPath,
            texPath: normRel(extractStr(mc, "tex")),
            posX: mPos[0],
            posY: mPos[1],
            posZ: mPos[2],
            hasRotate: !!mRot,
            rotateX: mRot ? mRot[0] : 0,
            rotateY: mRot ? mRot[1] : 0,
            rotateZ: mRot ? mRot[2] : 0,
            hasOrient: !!mOri,
            orientX: mOri ? mOri[0] : 0,
            orientY: mOri ? mOri[1] : 0,
            orientZ: mOri ? mOri[2] : 0,
            hasAxis: !!mAxis,
            axisX: mAxis ? mAxis[0] : 0,
            axisY: mAxis ? mAxis[1] : 0,
            axisZ: mAxis ? mAxis[2] : 0,
            aspeed: readFloatDef(mc, "aspeed", 1),
            aamp: readFloatDef(mc, "aamp", 1),
            hasAnimRange: !!mAr,
            animRangeStart: mAr ? mAr[0] : 0,
            animRangeEnd: mAr ? mAr[1] : 0,
            hasAnimFps: mFpsKey !== -1,
            animFps: readFloatDef(mc, "anim_fps", 0),
            hasFrame: !!mFr,
            frame: mFr ? mFr[0] : 0,
            src: makeSpan(lineStarts, bodyBase, mb.keyPos, mb.closePos, mb.openPos)
          });
        }
      } else if (blockType === "castle_buttons") {
        var cp = 0;
        while (cp < body.length) {
          var cbb = extractNamedBlock(body, "button", cp);
          if (!cbb) break;
          cp = cbb.nextPos;
          var cc = cbb.inner;
          var cid = extractStr(cc, "id");

          var cAnim = extractNamedBlock(cc, "item_anim", 0);
          var scP = (cAnim && readFloats(cAnim.inner, "scale_passive", 2)) || [1, 1];
          var scA = (cAnim && readFloats(cAnim.inner, "scale_active", 2)) || [1, 1];
          var scD = (cAnim && readFloats(cAnim.inner, "scale_disabled", 2)) || [1, 1];
          var scB = (cAnim && readFloats(cAnim.inner, "scale_blocked", 2)) || [1, 1];

          var tcObj = {
            text: "",
            fontId: "way_ng",
            align: "left",
            pos: [0, 0],
            fontScale: [1, 1],
            fontColor: [1, 1, 1, 1],
            lineHeight: 0,
            unregOnly: false
          };
          var tcBlock = extractNamedBlock(cc, "text_castle", 0);
          if (tcBlock) {
            var tci = tcBlock.inner;
            tcObj.text = extractQuotedExact(tci, "text");
            tcObj.fontId = extractStr(tci, "font_id") || "way_ng";
            tcObj.align = extractStr(tci, "align") || "left";
            tcObj.pos = readFloats(tci, "pos", 2) || [0, 0];
            tcObj.fontScale = readFloats(tci, "font_scale", 2) || [1, 1];
            tcObj.fontColor = readFloats(tci, "font_color", 4) || [1, 1, 1, 1];
            tcObj.lineHeight = readFloatDef(tci, "line_height", 0);
            tcObj.unregOnly = readFlag(tci, "unreg_only", false);
          }

          doc.castleButtons.push({
            index: doc.castleButtons.length,
            id: cid,
            group: extractStr(cc, "group"),
            hAlign: extractStr(cc, "h_align") || "center",
            vAlign: extractStr(cc, "v_align") || "center",
            pos: readFloats(cc, "pos", 2) || [0, 0],
            imgSize: readFloats(cc, "img_size", 2) || [128, 128],
            rectSize: readFloats(cc, "rect_size", 2) || [100, 100],
            imgEnabled: normRel(extractStr(cc, "img_enabled")),
            imgDisabled: normRel(extractStr(cc, "img_disabled")),
            imgBlocked: normRel(extractStr(cc, "img_blocked")),
            scalePassive: scP,
            scaleActive: scA,
            scaleDisabled: scD,
            scaleBlocked: scB,
            partCount: Math.round(readFloatDef(cc, "part_count", 0)),
            partRadius: readFloats(cc, "part_radius", 2) || [40, 15],
            partDisp: readFloatDef(cc, "part_disp", 0),
            textCastle: tcObj,
            doorOffs: readFloats(cc, "door_offs", 2) || [0, 0],
            doorSize: readFloats(cc, "door_size", 2) || [0, 0],
            blockedOffs: readFloats(cc, "blocked_offs", 2) || [0, 0],
            activeDoorScale: readFloats(cc, "active_door_scale", 2) || [1, 1],
            inactiveDoorScale: readFloats(cc, "inactive_door_scale", 2) || [1, 1],
            startLevel: normRel(extractStr(cc, "start_level")),
            demoLevel: normRel(extractStr(cc, "demo_level")),
            unableMenu: normRel(extractStr(cc, "unable_menu")),
            regMenu: normRel(extractStr(cc, "reg_menu")),
            helpDemo: extractStr(cc, "help_demo"),
            startPlay: extractStr(cc, "start_play"),
            startDemo: extractStr(cc, "start_demo"),
            help: extractStr(cc, "help"),
            warning: extractStr(cc, "warning"),
            lock: extractStr(cc, "lock"),
            unregEnabled: readFlag(cc, "unreg_enabled", false),
            src: makeSpan(lineStarts, bodyBase, cbb.keyPos, cbb.closePos, cbb.openPos)
          });
        }
      } else if (blockType === "tables") {
        var tp2 = 0;
        while (tp2 < body.length) {
          var tb = extractNamedBlock(body, "table", tp2);
          if (!tb) break;
          tp2 = tb.nextPos;
          var tc = tb.inner;
          var tPos = readFloats(tc, "pos", 2) || [0, 0];
          var cols = [];
          var colP = 0;
          while (colP < tc.length) {
            var cb2 = extractNamedBlock(tc, "col", colP);
            if (!cb2) break;
            colP = cb2.nextPos;
            cols.push({
              title: extractStr(cb2.inner, "title"),
              width: readFloatDef(cb2.inner, "width", 100),
              align: extractStr(cb2.inner, "align") || "left"
            });
          }
          doc.tables.push({
            index: doc.tables.length,
            id: extractStr(tc, "id") || ("table_" + doc.tables.length),
            x: tPos[0],
            y: tPos[1],
            rows: Math.round(readFloatDef(tc, "rows", 10)),
            rowHeight: readFloatDef(tc, "row_height", 24),
            cols: cols,
            src: makeSpan(lineStarts, bodyBase, tb.keyPos, tb.closePos, tb.openPos)
          });
        }
      }
    }

    doc.stats.totalElements =
      doc.images.length +
      doc.animatedImages.length +
      doc.statics.length +
      doc.buttons.length +
      doc.lists.length +
      doc.sliders.length +
      doc.models.length +
      doc.castleButtons.length +
      doc.tables.length;

    return doc;
  }

  /* ---------- Resource Script Parsers (Bonus / Monster / Castles) ---------- */
  function parseBonusRes(rawText) {
    var result = {
      rawText: String(rawText || ""),
      entries: [],
      bonusesSpan: null,
      bonusFx: {
        loaded: false,
        glowTex: "",
        glowTex2: "",
        size: 0.34,
        rotSpeed: 1,
        amp: 0.5,
        speed: 4,
        axis: [1, 1, 0],
        src: null
      },
      bonusChain: {
        loaded: false,
        takeTime: 0.5,
        percent: 10,
        textSpeed: 1,
        textGravity: 2,
        textTime: 3,
        textScale: [0.005, 0.005],
        sounds: [],
        messages: [],
        src: null
      }
    };
    if (!rawText) return result;
    var text = String(rawText);
    var clean = maskComments(text);
    var lineStarts = buildLineIndex(text);

    var fxBlock = extractNamedBlock(clean, "bonus_fx", 0);
    if (fxBlock) {
      var fxi = fxBlock.inner;
      result.bonusFx.glowTex = normRel(extractStr(fxi, "texture"));
      result.bonusFx.glowTex2 = normRel(extractStr(fxi, "texture2"));
      var sz = readFloatDef(fxi, "size", 0.34);
      var rs = readFloatDef(fxi, "rot_speed", 1);
      result.bonusFx.size = (sz > 0 && sz <= 20) ? sz : 0.34;
      result.bonusFx.rotSpeed = (rs > -100 && rs <= 100) ? rs : 1;
      result.bonusFx.amp = readFloatDef(fxi, "amp", 0.5);
      result.bonusFx.speed = readFloatDef(fxi, "speed", 4);
      var ax = readFloats(fxi, "axis", 3);
      if (ax) result.bonusFx.axis = ax;
      result.bonusFx.src = makeSpan(lineStarts, 0, fxBlock.keyPos, fxBlock.closePos, fxBlock.openPos);
      result.bonusFx.loaded = !!(result.bonusFx.glowTex || result.bonusFx.glowTex2);
    }

    var chBlock = extractNamedBlock(clean, "bonus_chain", 0);
    if (chBlock) {
      var chi = chBlock.inner;
      var chBase = chBlock.openPos + 1;
      var ts = readFloats(chi, "text_scale", 2);
      var sounds = [];
      var sp = 0;
      while (sp < chi.length) {
        var sb = extractNamedBlock(chi, "sound", sp);
        if (!sb) break;
        sp = sb.nextPos;
        sounds.push({
          sample: normRel(extractStr(sb.inner, "sample")),
          speed: readFloatDef(sb.inner, "speed", 1),
          src: makeSpan(lineStarts, chBase, sb.keyPos, sb.closePos, sb.openPos)
        });
      }
      var messages = [];
      var mp = 0;
      while (mp < chi.length) {
        var mb = extractNamedBlock(chi, "message", mp);
        if (!mb) break;
        mp = mb.nextPos;
        messages.push({
          num: Math.round(readFloatDef(mb.inner, "num", 0)),
          sound: normRel(extractStr(mb.inner, "sound")),
          text: extractStr(mb.inner, "text"),
          src: makeSpan(lineStarts, chBase, mb.keyPos, mb.closePos, mb.openPos)
        });
      }
      result.bonusChain = {
        loaded: true,
        takeTime: readFloatDef(chi, "take_time", 0.5),
        percent: readFloatDef(chi, "percent", 10),
        textSpeed: readFloatDef(chi, "text_speed", 1),
        textGravity: readFloatDef(chi, "text_gravity", 2),
        textTime: readFloatDef(chi, "text_time", 3),
        textScale: ts || [0.005, 0.005],
        sounds: sounds,
        messages: messages,
        src: makeSpan(lineStarts, 0, chBlock.keyPos, chBlock.closePos, chBlock.openPos)
      };
    }

    var root = extractNamedBlock(clean, "bonuses", 0);
    if (!root) return result;
    result.bonusesSpan = makeSpan(lineStarts, 0, root.keyPos, root.closePos, root.openPos);
    var body = root.inner;
    var bodyBase = root.openPos + 1;

    var scan = 0;
    while (scan < body.length) {
      var b = extractNamedBlock(body, "bonus", scan);
      if (!b) break;
      scan = b.nextPos;
      var one = b.inner;
      var glow = readFloats(one, "glow_color", 4);
      var glow2 = readFloats(one, "glow_color2", 4);
      var lightCol = readFloats(one, "light_color", 3);
      var bbBlock = extractNamedBlock(one, "bbox", 0);
      var bbMin = bbBlock ? readFloats(bbBlock.inner, "min", 3) : null;
      var bbMax = bbBlock ? readFloats(bbBlock.inner, "max", 3) : null;
      var span = makeSpan(lineStarts, bodyBase, b.keyPos, b.closePos, b.openPos);
      var bName = extractStr(one, "name") || ("bonus_" + result.entries.length);
      var resId = extractStr(one, "res_id");
      var soundTake = normRel(extractStr(one, "sound_take"));
      var soundUse = normRel(extractStr(one, "sound_use"));
      var legacySound = normRel(extractStr(one, "sound"));
      var ptsTake = readFloatDef(one, "pts_take", 0);
      var ptsOut = readFloatDef(one, "pts_out", 0);
      result.entries.push({
        index: result.entries.length,
        name: bName,
        resId: resId,
        displayName: resId ? (resId + " (" + bName + ")") : bName,
        modelRel: normRel(extractStr(one, "model")),
        textureRel: normRel(extractStr(one, "texture")),
        iconRel: normRel(extractStr(one, "icon")),
        soundTake: soundTake,
        soundUse: soundUse,
        soundRel: soundTake || legacySound,
        ptsTake: ptsTake,
        ptsOut: ptsOut,
        cost: ptsTake || readFloatDef(one, "cost", 0),
        makeTrain: readFlag(one, "make_train", false),
        trainIdx: Math.round(readFloatDef(one, "train_idx", 0)),
        hasGlow: !!glow,
        glow: glow || [1, 1, 1, 0.86],
        hasGlow2: !!glow2,
        glow2: glow2 || [1, 1, 1, 1],
        time: readFloatDef(one, "time", 0),
        hasLightColor: !!lightCol,
        lightColor: lightCol || [1, 1, 1],
        lightRadius: readFloatDef(one, "light_radius", 0),
        bonusLightRadius: readFloatDef(one, "bonus_light_radius", 0),
        burnTime: readFloatDef(one, "burn_time", 0),
        hasBbox: !!(bbMin && bbMax),
        bboxMin: bbMin || [0, 0, 0],
        bboxMax: bbMax || [0, 0, 0],
        src: span
      });
    }
    return result;
  }

  function parseMonsterRes(rawText) {
    var result = {
      rawText: String(rawText || ""),
      entries: [],
      monstersSpan: null,
      dieBlast: {
        loaded: false,
        texture: "",
        texture2: "",
        sound: "",
        speed: 0.5,
        disappSpeed: 2,
        size: 0.4,
        count: 20,
        src: null
      }
    };
    if (!rawText) return result;
    var text = String(rawText);
    var clean = maskComments(text);
    var lineStarts = buildLineIndex(text);

    var dbBlock = extractNamedBlock(clean, "die_blast", 0);
    if (dbBlock) {
      var dbi = dbBlock.inner;
      result.dieBlast = {
        loaded: true,
        texture: normRel(extractStr(dbi, "texture")),
        texture2: normRel(extractStr(dbi, "texture2")),
        sound: normRel(extractStr(dbi, "sound")),
        speed: readFloatDef(dbi, "speed", 0.5),
        disappSpeed: readFloatDef(dbi, "disapp_speed", 2),
        size: readFloatDef(dbi, "size", 0.4),
        count: Math.max(1, Math.round(readFloatDef(dbi, "count", 20))),
        src: makeSpan(lineStarts, 0, dbBlock.keyPos, dbBlock.closePos, dbBlock.openPos)
      };
    }

    var root = extractNamedBlock(clean, "monsters", 0);
    if (!root) return result;
    result.monstersSpan = makeSpan(lineStarts, 0, root.keyPos, root.closePos, root.openPos);
    var body = root.inner;
    var bodyBase = root.openPos + 1;

    var scan = 0;
    while (scan < body.length) {
      var mb = extractNamedBlock(body, "monster", scan);
      if (!mb) break;
      scan = mb.nextPos;
      var one = mb.inner;
      var bb1 = extractNamedBlock(one, "bbox", 0);
      var bb2 = extractNamedBlock(one, "bbox2", 0);
      var bbo = extractNamedBlock(one, "obj_bbox", 0);
      var bb1Min = bb1 ? readFloats(bb1.inner, "min", 3) : null;
      var bb1Max = bb1 ? readFloats(bb1.inner, "max", 3) : null;
      var bb2Min = bb2 ? readFloats(bb2.inner, "min", 3) : null;
      var bb2Max = bb2 ? readFloats(bb2.inner, "max", 3) : null;
      var bboMin = bbo ? readFloats(bbo.inner, "min", 3) : null;
      var bboMax = bbo ? readFloats(bbo.inner, "max", 3) : null;

      var pc = readFloats(one, "part_color", 3);
      var pch = readFloats(one, "part_color_hard", 3);
      var speed = readFloatDef(one, "speed", 1);
      var speedUp = readFloatDef(one, "speed_up", 0);
      var vertSpeed = readFloatDef(one, "vert_speed", 0);
      var jmp = readFloats(one, "jump", 1);
      var jmpF = readFloats(one, "jump_factor", 1);
      var fl = readFloats(one, "fall", 1);
      var span = makeSpan(lineStarts, bodyBase, mb.keyPos, mb.closePos, mb.openPos);

      result.entries.push({
        index: result.entries.length,
        name: extractStr(one, "name") || ("monster_" + result.entries.length),
        texEasy: normRel(extractStr(one, "tex_easy")),
        texHard: normRel(extractStr(one, "tex_hard")),
        modelRel: normRel(extractStr(one, "model")),
        animRel: normRel(extractStr(one, "animation")),
        speed: speed,
        speedUp: speedUp,
        vertSpeed: vertSpeed,
        animSpeedScale: (speed > 0 && speed <= 50) ? speed : 1,
        hasJump: !!(jmp || jmpF || fl),
        jump: jmp ? jmp[0] : 0,
        jumpFactor: jmpF ? jmpF[0] : 1,
        fall: fl ? fl[0] : 1,
        hasPartColor: !!pc,
        partColor: pc || [1, 0.85, 0.6],
        hasPartColorHard: !!pch,
        partColorHard: pch || [1, 0.65, 0.2],
        hasBbox: !!(bb1Min && bb1Max),
        bboxMin: bb1Min || [0, 0, 0],
        bboxMax: bb1Max || [0, 0, 0],
        hasBbox2: !!(bb2Min && bb2Max),
        bbox2Min: bb2Min || [0, 0, 0],
        bbox2Max: bb2Max || [0, 0, 0],
        hasObjBbox: !!(bboMin && bboMax),
        objBboxMin: bboMin || [0, 0, 0],
        objBboxMax: bboMax || [0, 0, 0],
        dieBlast: result.dieBlast,
        src: span
      });
    }
    return result;
  }

  function parseCastles(rawText) {
    var result = { rawText: String(rawText || ""), entries: [] };
    if (!rawText) return result;
    var text = String(rawText);
    var clean = maskComments(text);
    var lineStarts = buildLineIndex(text);

    // Optional label extraction from preceding // comments (e.g. // GREEN CASTLE)
    var scan = 0;
    while (scan < clean.length) {
      var cb = extractNamedBlock(clean, "castle", scan);
      if (!cb) break;
      scan = cb.nextPos;
      var body = cb.inner;
      var bodyBase = cb.openPos + 1;
      var span = makeSpan(lineStarts, 0, cb.keyPos, cb.closePos, cb.openPos);

      var title = "";
      var titleSpan = null;
      for (var li = span.line - 2; li >= Math.max(0, span.line - 4); li--) {
        var lStart = lineStarts[li];
        var lEnd = (li + 1 < lineStarts.length) ? lineStarts[li + 1] : text.length;
        var rawLn = text.slice(lStart, lEnd).replace(/\r?\n$/, "");
        var ln = rawLn.trim();
        if (ln.indexOf("//") === 0) {
          var cand = ln.slice(2).trim();
          if (cand) {
            title = cand;
            titleSpan = { start: lStart, end: lStart + rawLn.length };
            break;
          }
        } else if (ln) {
          break;
        }
      }

      var color = readFloats(body, "color", 4) || [1, 1, 1, 1];
      var levels = [];
      var lp = 0;
      while (lp < body.length) {
        var lv = extractValue(body, "level", lp);
        if (!lv.found) break;
        lp = lv.nextPos;
        if (lv.value) levels.push(normRel(lv.value));
      }

      var images = [];
      var imagesSpan = null;
      var imgsBlock = extractNamedBlock(body, "images", 0);
      if (imgsBlock) {
        imagesSpan = makeSpan(lineStarts, bodyBase, imgsBlock.keyPos, imgsBlock.closePos, imgsBlock.openPos);
        var imgsBase = bodyBase + imgsBlock.openPos + 1;
        var ip = 0;
        while (ip < imgsBlock.inner.length) {
          var imgB = extractNamedBlock(imgsBlock.inner, "image", ip);
          if (!imgB) break;
          ip = imgB.nextPos;
          var ic = imgB.inner;
          var tex = normRel(extractStr(ic, "texture"));
          images.push({
            index: images.length,
            textureRel: tex,
            pos: readFloats(ic, "pos", 2) || [0, 0],
            size: readFloats(ic, "size", 2) || [64, 64],
            horzFlip: readFlag(ic, "horz_flip", false),
            vertFlip: readFlag(ic, "vert_flip", false),
            unregOnly: readFlag(ic, "unreg_only", false),
            src: makeSpan(lineStarts, imgsBase, imgB.keyPos, imgB.closePos, imgB.openPos)
          });
        }
      }

      if (!title) {
        title = levels.length ? stemOf(levels[0]) : ("Castle #" + (result.entries.length + 1));
      }

      result.entries.push({
        index: result.entries.length,
        name: title,
        titleSpan: titleSpan,
        color: color,
        levels: levels,
        images: images,
        imagesSpan: imagesSpan,
        src: span
      });
    }
    return result;
  }

  /* ---------- Key Bindings Parser (default.cfg / Azangara.cfg) ---------- */
  var HOTKEY_ID_TO_CMDS = {
    ID_RIGHT: ["+move_horz"],
    ID_LEFT:  ["move_horz"],
    ID_UP:    ["+move_vert"],
    ID_DOWN:  ["move_vert"],
    ID_JUMP:  ["jump"]
  };

  function parseKeyBinds(cfgText) {
    var map = Object.create(null);
    if (!cfgText) return map;
    var lines = String(cfgText).replace(/\r\n/g, "\n").split("\n");
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line || line.indexOf("//") === 0) continue;
      var m = /^keycmd\s+(\S+)\s+(.+)$/i.exec(line);
      if (!m) continue;
      var key = m[1].trim();
      var cmd = m[2].trim();
      if (cmd && !map[cmd]) map[cmd] = key.toUpperCase();
    }
    return map;
  }

  function resolveHotkeyLabel(buttonId, keyBinds) {
    var cmds = HOTKEY_ID_TO_CMDS[buttonId];
    if (!cmds || !keyBinds) return "";
    for (var i = 0; i < cmds.length; i++) {
      if (keyBinds[cmds[i]]) return keyBinds[cmds[i]];
    }
    return "";
  }

  /* ---------- Game Resource Index (Model -> Fallback Texture) ---------- */
  function buildGameResourceIndex(texts) {
    texts = texts || {};
    var idx = {
      playerModel: "",
      playerTex: "",
      monsterTex: Object.create(null),
      bonusTex: Object.create(null),
      cursorModel: "",
      cursorTex: "",
      resolveTextureForModel: function (modelRel, explicitTex) {
        var exp = normRel(explicitTex);
        if (exp) return exp;
        var key = normRel(modelRel).toLowerCase();
        if (!key) return "";
        if (idx.playerModel && key === idx.playerModel) return idx.playerTex;
        if (idx.monsterTex[key]) return idx.monsterTex[key];
        if (idx.bonusTex[key]) return idx.bonusTex[key];
        return "";
      }
    };

    if (texts.player) {
      var pc = maskComments(texts.player);
      var pb = extractNamedBlock(pc, "player", 0);
      if (pb) {
        idx.playerModel = normRel(extractStr(pb.inner, "model")).toLowerCase();
        idx.playerTex = normRel(extractStr(pb.inner, "texture"));
      }
    }
    if (texts.monsters) {
      var mr = parseMonsterRes(texts.monsters);
      for (var i = 0; i < mr.entries.length; i++) {
        var me = mr.entries[i];
        if (me.modelRel && me.texEasy) {
          idx.monsterTex[me.modelRel.toLowerCase()] = me.texEasy;
        }
      }
    }
    if (texts.bonuses) {
      var br = parseBonusRes(texts.bonuses);
      for (var j = 0; j < br.entries.length; j++) {
        var be = br.entries[j];
        var bk = be.modelRel ? be.modelRel.toLowerCase() : "";
        if (bk && be.textureRel && !idx.bonusTex[bk]) {
          idx.bonusTex[bk] = be.textureRel;
        }
      }
    }
    if (texts.menuCfg) {
      var mc = parseMenuCfg(texts.menuCfg);
      idx.cursorModel = mc.itemAnim.cursorModel.model || "";
      idx.cursorTex = mc.itemAnim.cursorModel.texture || "";
    }
    return idx;
  }

  /* ---------- Menu Map Graph & Layered Layout (ConstructorMenuMap.cpp) ---------- */
  var MAP_NODE_W = 196;
  var MAP_NODE_H = 44;
  var MAP_COL_STEP = 264;
  var MAP_ROW_STEP = 56;
  var MAP_ISOLATED_PER_ROW = 5;

  var EDGE_KINDS = [
    { id: "sub_menu",    key: "$sub_menu",    color: "#8c91b8", dash: null },
    { id: "box_menu",    key: "$box_menu",    color: "#9b6dff", dash: null },
    { id: "implicit",    key: "ID_ > IDM_",   color: "#737899", dash: [7, 5] },
    { id: "reg_menu",    key: "$reg_menu",    color: "#e6a13b", dash: [6, 4] },
    { id: "unable_menu", key: "$unable_menu", color: "#f05c5c", dash: [2, 4] },
    { id: "page",        key: "$page",        color: "#c48a3d", dash: null }
  ];

  function buildMenuMapGraph(menuFiles) {
    var nodes = [];
    var edges = [];
    var byPath = Object.create(null);
    var byBase = Object.create(null);
    var byMenuId = Object.create(null);
    var ghosts = Object.create(null);
    var parsedDocs = [];

    var sorted = (menuFiles || []).slice().sort(function (a, b) {
      return String(a.path || "").localeCompare(String(b.path || ""));
    });

    for (var i = 0; i < sorted.length; i++) {
      var f = sorted[i];
      if (!f || !f.text) continue;
      var clean = maskComments(f.text);
      var menuId = extractStr(clean, "menu_id");
      if (!menuId) continue;

      var rel = normRel(f.path);
      var key = rel.toLowerCase();
      var baseKey = baseName(rel).toLowerCase();
      var idx = nodes.length;
      var doc = parseMenuScript(f.text);
      parsedDocs.push(doc);

      nodes.push({
        index: idx,
        path: rel,
        name: stemOf(rel),
        menuId: menuId,
        ghost: false,
        parsed: true,
        isolated: false,
        x: 0,
        y: 0,
        buttons: doc.buttons.length,
        castles: doc.castleButtons.length,
        lists: doc.lists.length,
        sliders: doc.sliders.length,
        models: doc.models.length,
        images: doc.images.length
      });

      byPath[key] = idx;
      if (byBase[baseKey] === undefined) byBase[baseKey] = idx;
      // Prefer canonical menu_std_new.txt over menu_palace.txt if both declare IDM_NEW_GAME
      if (byMenuId[menuId] === undefined || baseKey === "menu_std_new.txt" || baseKey === "menu_main.txt") {
        byMenuId[menuId] = idx;
      }
    }

    var fileNodeCount = nodes.length;

    function ghostNode(label) {
      if (ghosts[label] !== undefined) return ghosts[label];
      var gi = nodes.length;
      ghosts[label] = gi;
      nodes.push({
        index: gi,
        path: "",
        name: label,
        menuId: "",
        ghost: true,
        parsed: false,
        isolated: false,
        x: 0,
        y: 0,
        buttons: 0,
        castles: 0,
        lists: 0,
        sliders: 0,
        models: 0,
        images: 0
      });
      return gi;
    }

    function nodeForFile(rel) {
      var nr = normRel(rel).toLowerCase();
      if (byPath[nr] !== undefined) return byPath[nr];
      var bn = baseName(nr);
      if (byBase[bn] !== undefined) return byBase[bn];
      return ghostNode(rel);
    }

    function nodeForId(id) {
      if (byMenuId[id] !== undefined) return byMenuId[id];
      return ghostNode(id);
    }

    function addEdge(from, to, kindIdx, source) {
      for (var ei = 0; ei < edges.length; ei++) {
        var ex = edges[ei];
        if (ex.from === from && ex.to === to && ex.kind === kindIdx) {
          if (source && ex.sources.indexOf(source) === -1) ex.sources.push(source);
          return;
        }
      }
      edges.push({
        from: from,
        to: to,
        kind: kindIdx,
        sources: source ? [source] : []
      });
    }

    for (var ni = 0; ni < fileNodeCount; ni++) {
      var d = parsedDocs[ni];
      for (var bi = 0; bi < d.buttons.length; bi++) {
        var b = d.buttons[bi];
        if (b.subMenu) addEdge(ni, nodeForId(b.subMenu), 0, b.id);
        if (b.boxMenu) addEdge(ni, nodeForId(b.boxMenu), 1, b.id);
        if (b.regMenu) addEdge(ni, nodeForFile(b.regMenu), 3, b.id);
        if (!b.subMenu && !b.boxMenu && b.id.indexOf("ID_") === 0) {
          var imp = "IDM_" + b.id.slice(3);
          if (byMenuId[imp] !== undefined && byMenuId[imp] !== ni) {
            addEdge(ni, byMenuId[imp], 2, b.id);
          }
        }
      }
      for (var ci = 0; ci < d.castleButtons.length; ci++) {
        var cb = d.castleButtons[ci];
        if (cb.unableMenu) addEdge(ni, nodeForFile(cb.unableMenu), 4, cb.id);
        if (cb.regMenu) addEdge(ni, nodeForFile(cb.regMenu), 3, cb.id);
      }
      for (var pi = 0; pi < d.header.helpPages.length; pi++) {
        addEdge(ni, nodeForFile(d.header.helpPages[pi]), 5, "");
      }
    }

    // Layered BFS layout matching ConstructorMenuMap.cpp
    var total = nodes.length;
    var inc = new Array(total);
    var out = new Array(total);
    for (var k = 0; k < total; k++) { inc[k] = []; out[k] = []; }
    for (var e = 0; e < edges.length; e++) {
      var ed = edges[e];
      if (ed.from === ed.to) continue;
      out[ed.from].push(ed.to);
      inc[ed.to].push(ed.from);
    }

    function rootPriority(idx) {
      if (nodes[idx].menuId === "IDM_MAIN_MENU") return 0;
      if (nodes[idx].menuId === "IDM_ESC_MENU") return 1;
      return 2;
    }

    var depth = new Array(total);
    var treeParent = new Array(total);
    for (var m = 0; m < total; m++) { depth[m] = -1; treeParent[m] = -1; }

    var roots = [];
    for (var r = 0; r < total; r++) {
      nodes[r].isolated = (inc[r].length === 0 && out[r].length === 0);
      if (!nodes[r].isolated && (inc[r].length === 0 || nodes[r].menuId === "IDM_MAIN_MENU")) {
        roots.push(r);
      }
    }
    roots.sort(function (a, b) {
      var pa = rootPriority(a), pb = rootPriority(b);
      if (pa !== pb) return pa - pb;
      return nodes[a].name.localeCompare(nodes[b].name);
    });

    function bfs(start) {
      var q = [start];
      var head = 0;
      depth[start] = 0;
      while (head < q.length) {
        var u = q[head++];
        var outs = out[u];
        for (var j = 0; j < outs.length; j++) {
          var v = outs[j];
          if (depth[v] >= 0) continue;
          depth[v] = depth[u] + 1;
          treeParent[v] = u;
          q.push(v);
        }
      }
    }

    for (var ri = 0; ri < roots.length; ri++) {
      if (depth[roots[ri]] < 0) bfs(roots[ri]);
    }
    for (var oi = 0; oi < total; oi++) {
      if (depth[oi] < 0 && !nodes[oi].isolated) {
        roots.push(oi);
        bfs(oi);
      }
    }

    var maxDepth = 0;
    for (var di = 0; di < total; di++) if (depth[di] > maxDepth) maxDepth = depth[di];
    var cols = new Array(maxDepth + 1);
    for (var c = 0; c <= maxDepth; c++) cols[c] = [];
    for (var rr = 0; rr < roots.length; rr++) cols[0].push(roots[rr]);
    for (var di2 = 0; di2 < total; di2++) if (depth[di2] > 0) cols[depth[di2]].push(di2);

    var maxY = 0;
    for (var col = 0; col <= maxDepth; col++) {
      var list = cols[col];
      var desired = new Array(total);
      for (var li = 0; li < list.length; li++) {
        var u2 = list[li];
        var sum = 0, cnt = 0;
        for (var pj = 0; pj < inc[u2].length; pj++) {
          var pIdx = inc[u2][pj];
          if (depth[pIdx] >= 0 && depth[pIdx] < col) {
            sum += nodes[pIdx].y;
            cnt++;
          }
        }
        desired[u2] = cnt ? (sum / cnt) : 0;
      }
      if (col > 0) {
        list.sort(function (a, b) {
          if (desired[a] !== desired[b]) return desired[a] - desired[b];
          return nodes[a].name.localeCompare(nodes[b].name);
        });
      }
      var nextY = 0;
      for (var li2 = 0; li2 < list.length; li2++) {
        var u3 = list[li2];
        var y = col === 0 ? nextY : Math.max(nextY, desired[u3]);
        nodes[u3].x = col * MAP_COL_STEP;
        nodes[u3].y = y;
        nextY = y + MAP_ROW_STEP;
        if (y > maxY) maxY = y;
      }
    }

    var isolated = [];
    for (var ii = 0; ii < total; ii++) if (nodes[ii].isolated) isolated.push(ii);
    isolated.sort(function (a, b) { return nodes[a].name.localeCompare(nodes[b].name); });
    var isolatedTop = (roots.length ? maxY + MAP_ROW_STEP : 0) + MAP_ROW_STEP;
    for (var k2 = 0; k2 < isolated.length; k2++) {
      nodes[isolated[k2]].x = (k2 % MAP_ISOLATED_PER_ROW) * MAP_COL_STEP;
      nodes[isolated[k2]].y = isolatedTop + Math.floor(k2 / MAP_ISOLATED_PER_ROW) * MAP_ROW_STEP;
    }

    var brokenCount = 0;
    for (var bi2 = 0; bi2 < total; bi2++) if (nodes[bi2].ghost) brokenCount++;
    var transitions = 0;
    for (var ti = 0; ti < edges.length; ti++) transitions += Math.max(1, edges[ti].sources.length);

    return {
      nodes: nodes,
      edges: edges,
      treeParent: treeParent,
      isolatedTop: isolated.length ? isolatedTop : -1,
      nodeW: MAP_NODE_W,
      nodeH: MAP_NODE_H,
      byPath: byPath,
      byMenuId: byMenuId,
      stats: {
        screens: fileNodeCount,
        transitions: transitions,
        broken: brokenCount,
        isolated: isolated.length
      }
    };
  }

  function findPageHostInFiles(pagePath, menuFiles) {
    var wantFull = normRel(pagePath).toLowerCase();
    var wantBase = baseName(wantFull);
    if (!wantFull || !menuFiles) return null;
    for (var i = 0; i < menuFiles.length; i++) {
      var f = menuFiles[i];
      if (!f || !f.text) continue;
      var fRel = normRel(f.path).toLowerCase();
      if (fRel === wantFull) continue;
      var clean = maskComments(f.text);
      var pg = extractNamedBlock(clean, "pages", 0);
      if (!pg) continue;
      var pp = 0;
      var pageIdx = 0;
      while (pp < pg.inner.length) {
        var r = extractValue(pg.inner, "page", pp);
        if (!r.found) break;
        pp = r.nextPos;
        var rel = normRel(r.value).toLowerCase();
        if (rel === wantFull || baseName(rel) === wantBase) {
          return { path: normRel(f.path), text: f.text, pageIndex: pageIdx };
        }
        pageIdx++;
      }
    }
    return null;
  }

  return {
    EDGE_KINDS: EDGE_KINDS,
    maskComments: maskComments,
    normRel: normRel,
    baseName: baseName,
    stemOf: stemOf,
    defaultMenuCfg: defaultMenuCfg,
    parseMenuCfg: parseMenuCfg,
    parseMenuScript: parseMenuScript,
    parseBonusRes: parseBonusRes,
    parseMonsterRes: parseMonsterRes,
    parseCastles: parseCastles,
    parseKeyBinds: parseKeyBinds,
    resolveHotkeyLabel: resolveHotkeyLabel,
    buildGameResourceIndex: buildGameResourceIndex,
    buildMenuMapGraph: buildMenuMapGraph,
    findPageHostInFiles: findPageHostInFiles
  };
});
