/* ==========================================================================
 * AzForge Studio — Director Mode & Timeline (custom/level/level-director.js)
 *
 * Interactive demo camera spline editor, $note HUD overlay preview, tag state
 * simulator, animated control cycles, and multi-track timeline scrubber.
 * ========================================================================== */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.AzLevelDirector = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function (win) {
  "use strict";

  var SCREEN_W = 640.0;
  var SCREEN_H = 480.0;

  function getLS() { return win.AzLevelScript; }
  function getRC() { return win.AzRoomCore; }
  function getFC() { return win.AzFontCodec; }

  /* ---------- Authentic In-Game $note_res & Bitmap Font Loader ---------- */
  function ensureNoteRes(ed) {
    if (ed._noteResLoaded) return ed._noteRes;
    ed._noteResLoaded = true;
    var LS = getLS();
    var res = {
      fontId: "default",
      fontPath: "scripts/multy_e.txt",
      fontScale: [0.8, 0.8],
      fontColor: [1, 1, 1, 1],
      lineStep: 25,
      texRect: "textures/ui/note_rect.tga",
      rectColor: [0, 0, 0, 0.5],
      texArrow: "textures/ui/note_arrow.tga",
      arrowSize: [64, 64],
      font: null
    };
    if (ed.storage && LS) {
      var cfgTxt = ed.storage.readText("scripts/menu_cfg.txt");
      if (cfgTxt) {
        var root = LS.parse(cfgTxt);
        var nr = root.find("note_res");
        if (nr) {
          var fid = nr.str("font_id");
          if (fid) res.fontId = fid;
          nr.nums("font_scale", res.fontScale, 2);
          nr.nums("font_color", res.fontColor, 4);
          res.lineStep = nr.num("line_step", 25);
          var tr = nr.str("tex_rect");
          if (tr) res.texRect = tr;
          nr.nums("rect_color", res.rectColor, 4);
          var ta = nr.str("tex_arrow");
          if (ta) res.texArrow = ta;
          nr.nums("arrow_size", res.arrowSize, 2);
        }
        // Resolve font_id -> script path from menu_cfg.txt ($font_list / $font blocks)
        var resolveFontIn = function (parent) {
          if (!parent || !parent.children) return "";
          for (var i = 0; i < parent.children.length; i++) {
            var ch = parent.children[i];
            if (!ch.isBlock()) continue;
            if (ch.key === "font" || ch.key === "sprite_font") {
              var id = ch.str("id") || ch.str("name");
              var file = ch.str("fontfile") || ch.str("file") || ch.str("script") || ch.str("font");
              if (id === res.fontId && file) return file;
            }
            var sub = resolveFontIn(ch);
            if (sub) return sub;
          }
          return "";
        };
        var fp = resolveFontIn(root);
        if (fp) res.fontPath = fp;
      }
      var FC = getFC();
      if (FC && typeof FC.parseFontScript === "function") {
        var fTxt = ed.storage.readText(res.fontPath);
        if (!fTxt && res.fontPath !== "scripts/multy_e.txt") {
          fTxt = ed.storage.readText("scripts/multy_e.txt");
        }
        if (fTxt) {
          try { res.font = FC.parseFontScript(fTxt); } catch (_) { res.font = null; }
        }
      }
    }
    ed._noteRes = res;
    return res;
  }

  function drawBitmapLine(ctx, font, renderer, line, centerX, centerY, scaleX, scaleY, color, alpha) {
    var FC = getFC();
    if (!font || !FC || typeof FC.layoutText !== "function" || !renderer || !renderer.getTextureCanvas) return false;
    var lay = FC.layoutText(font, line, {
      scaleX: scaleX,
      scaleY: scaleY,
      align: "left",
      charset: "cp1251",
      parseDollarSpacers: true
    });
    if (!lay || !lay.glyphs || !lay.glyphs.length) return true;
    var anyReady = false;
    var pages = [];
    for (var ti = 0; ti < font.textures.length; ti++) {
      var pc = renderer.getTextureCanvas(font.textures[ti].path);
      pages.push(pc);
      if (pc) anyReady = true;
    }
    if (!anyReady) return false;

    var cxOff = (isFinite(lay.minX) && isFinite(lay.maxX))
      ? (lay.minX + lay.maxX) * 0.5
      : ((lay.advanceWidth || 0) * 0.5);
    var cyOff = (isFinite(lay.minY) && isFinite(lay.maxY))
      ? (lay.minY + lay.maxY) * 0.5
      : 0;
    var ox = centerX - cxOff;
    var oy = centerY - cyOff;
    ctx.save();
    ctx.globalAlpha *= alpha;
    for (var i = 0; i < lay.glyphs.length; i++) {
      var gl = lay.glyphs[i];
      if (gl.isSpacer || gl.isSpace || gl.isMissing || gl.isPlaceholder) continue;
      var page = pages[gl.texId] || pages[0];
      if (!page) continue;
      var sx = Math.max(0, gl.coord.x);
      var sy = Math.max(0, gl.coord.y);
      var ex = Math.min(page.width, gl.coord.x + gl.size.w);
      var ey = Math.min(page.height, gl.coord.y + gl.size.h);
      var sw = ex - sx;
      var sh = ey - sy;
      if (sw <= 0.05 || sh <= 0.05) continue;
      var dw = gl.right - gl.left;
      var dh = gl.bottom - gl.top;
      if (dw <= 0.05 || dh <= 0.05) continue;
      var rx0 = (sx - gl.coord.x) / gl.size.w;
      var ry0 = (sy - gl.coord.y) / gl.size.h;
      ctx.drawImage(
        page,
        sx, sy, sw, sh,
        ox + gl.left + dw * rx0,
        oy + gl.top + dh * ry0,
        dw * (sw / gl.size.w),
        dh * (sh / gl.size.h)
      );
    }
    ctx.restore();
    return true;
  }

  function noteHandlePoints(bx, by, bw, bh) {
    var mx = bx + bw * 0.5, my = by + bh * 0.5;
    return [
      { dir: "nw", x: bx,      y: by,      cursor: "nwse-resize" },
      { dir: "n",  x: mx,      y: by,      cursor: "ns-resize" },
      { dir: "ne", x: bx + bw, y: by,      cursor: "nesw-resize" },
      { dir: "e",  x: bx + bw, y: my,      cursor: "ew-resize" },
      { dir: "se", x: bx + bw, y: by + bh, cursor: "nwse-resize" },
      { dir: "s",  x: mx,      y: by + bh, cursor: "ns-resize" },
      { dir: "sw", x: bx,      y: by + bh, cursor: "nesw-resize" },
      { dir: "w",  x: bx,      y: my,      cursor: "ew-resize" }
    ];
  }

  function hitTestDirectorNote(ed, mx, my) {
    var boxes = ed && ed.dir && ed.dir.noteBoxes;
    if (!boxes || !boxes.length) return null;
    // 1. Check handles of currently selected note first
    for (var si = 0; si < boxes.length; si++) {
      var sb = boxes[si];
      if (sb.idx !== ed.dir.noteIdx) continue;
      if (sb.hasArrow) {
        if (Math.hypot(mx - sb.p0x, my - sb.p0y) <= 9) {
          return { idx: sb.idx, mode: "arrow_ptr", cursor: "move", box: sb };
        }
        if (Math.hypot(mx - sb.p1x, my - sb.p1y) <= 9) {
          return { idx: sb.idx, mode: "arrow_end", cursor: "move", box: sb };
        }
      }
      var hs = sb.handles;
      for (var hi = 0; hi < hs.length; hi++) {
        if (Math.abs(mx - hs[hi].x) <= 6.5 && Math.abs(my - hs[hi].y) <= 6.5) {
          return { idx: sb.idx, mode: hs[hi].dir, cursor: hs[hi].cursor, box: sb };
        }
      }
      if (mx >= sb.bx && mx <= sb.bx + sb.bw && my >= sb.by && my <= sb.by + sb.bh) {
        return { idx: sb.idx, mode: "move", cursor: "move", box: sb };
      }
    }
    // 2. Check all visible notes top-down
    for (var i = boxes.length - 1; i >= 0; i--) {
      var b = boxes[i];
      if (mx >= b.bx && mx <= b.bx + b.bw && my >= b.by && my <= b.by + b.bh) {
        return { idx: b.idx, mode: "move", cursor: "move", box: b };
      }
    }
    return null;
  }

  function addNoteBlock(ed, timeDelay) {
    var LS = getLS();
    var T = ed.T;
    var room = ed.room;
    if (!room) return;
    var e = ed.level ? ed.level.roomById(room.id) : null;
    if (!room.ctrlDoc.loaded && e && e.activeItems) room.ctrlDoc.createEmpty(e.activeItems);
    if (!room.ctrlDoc.loaded) {
      ed.setStatus(T("У комнаты не задан файл $active_items", "Room has no $active_items file"), true);
      return;
    }
    var td = Math.max(0, Math.round((timeDelay != null ? timeDelay : ed.dir.time) * 20) / 20);
    room.ctrlDoc.appendBlock(null,
      '$note\n{\n\t$text "Hint"\n\t$rect_hint 0 0 40 30\n\t$scr_pos 200 260\n\t$scr_size 240 48\n\t$time_delay ' +
      LS.formatNum(td) + '\n\t$t_hint 4\n}\n'
    );
    room.undoOrder.push(room.ctrlDoc);
    room.redoOrder.length = 0;
    ed.reparseRoomDocs();
    ed.dir.noteIdx = room.ctrls.length - 1;
    ed.dir.keyIdx = -1;
    ed.markDirty();
    ed.renderPanels();
    ed.scheduleRender();
  }

  function firstLine(s) {
    var nl = s.indexOf("\n");
    return nl === -1 ? s : s.slice(0, nl);
  }

  function demoKeyNode(room, key) {
    if (!room || !room.demoDoc || !room.demoDoc.root || !key) return null;
    var ch = room.demoDoc.root.children;
    if (key.cmdNode < 0 || key.cmdNode >= ch.length) return null;
    var cmd = ch[key.cmdNode];
    if (key.keyNode < 0 || key.keyNode >= cmd.children.length) return null;
    return cmd.children[key.keyNode];
  }

  function mouseOnPlane(ed, sx, sy, point, normal) {
    var RC = getRC();
    if (!ed.renderer) return null;
    var ray = ed.renderer.ray(sx, sy);
    if (!ray) return null;
    var denom = RC.RMat4.dot(ray.dir, normal);
    if (Math.abs(denom) < 1e-5) return null;
    var diff = [point[0] - ray.origin[0], point[1] - ray.origin[1], point[2] - ray.origin[2]];
    var t = RC.RMat4.dot(diff, normal) / denom;
    if (t < 0) return null;
    return [
      ray.origin[0] + ray.dir[0] * t,
      ray.origin[1] + ray.dir[1] * t,
      ray.origin[2] + ray.dir[2] * t
    ];
  }

  function addDemoKey(ed, isView, pos) {
    var LS = getLS();
    var room = ed.room;
    if (!room || !room.demo || !room.demo.loaded) return;
    var d = room.demo;
    var block = (isView ? "$view_cmd" : "$cam_cmd") + "\n{\n\t$pos " +
      LS.formatNum(pos[0]) + " " + LS.formatNum(pos[1]) + " " + LS.formatNum(pos[2]) +
      "\n\t$speed 0 0 0\n\t$time 1.5\n}\n";
    var keys = isView ? d.view : d.cam;
    var insertedAt = -1;
    if (ed.dir.keyIdx >= 0 && ed.dir.keyView === isView && ed.dir.keyIdx < keys.length) {
      var node = demoKeyNode(room, keys[ed.dir.keyIdx]);
      if (node) {
        room.demoDoc.insertAfter(node, block);
        insertedAt = ed.dir.keyIdx + 1;
      }
    }
    if (insertedAt < 0) {
      if (!d.moveNodes.length) {
        room.demoDoc.appendBlock(null, "$move_cmd\n{\n\t$pause 0.1\n}\n");
        ed.reparseRoomDocs();
      }
      if (!room.demo.moveNodes.length) return;
      var moveIdx = room.demo.moveNodes[room.demo.moveNodes.length - 1];
      room.demoDoc.appendBlock(room.demoDoc.root.children[moveIdx], block);
    }
    room.undoOrder.push(room.demoDoc);
    room.redoOrder.length = 0;
    ed.reparseRoomDocs();
    ed.dir.keyView = isView;
    var count = isView ? room.demo.view.length : room.demo.cam.length;
    ed.dir.keyIdx = insertedAt >= 0 ? Math.min(insertedAt, count - 1) : (count - 1);
    ed.dir.noteIdx = -1;
    ed.markDirty();
    ed.renderPanels();
    ed.scheduleRender();
  }

  function pickDirectorKey(ed, mx, my) {
    var room = ed.room;
    if (!room || !room.demo || !room.demo.loaded || ed.dir.demoCam || !ed.renderer) return null;
    var d = room.demo;
    var best = null;
    var bestD = 10.0;
    for (var ch = 0; ch < 2; ch++) {
      var isView = ch === 1;
      var keys = isView ? d.view : d.cam;
      for (var i = 0; i < keys.length; i++) {
        var p = ed.renderer.project(keys[i].pos);
        if (!p) continue;
        var dist = Math.hypot(p[0] - mx, p[1] - my);
        if (dist < bestD) {
          bestD = dist;
          best = { idx: i, view: isView };
        }
      }
    }
    return best;
  }

  /* ---------- Viewport 2D Overlay (Splines, Keyframes, $note HUD) ---------- */
  function drawDirectorOverlay(ctx, w, h, ed) {
    var LS = getLS();
    var RC = getRC();
    var room = ed.room;
    if (!room || !ed.renderer) return;

    var d = room.demo;
    var demoCam = !!(ed.dir.demoCam && d && d.loaded);

    // 1. Camera & View spline trajectories
    if (d && d.loaded && !demoCam) {
      for (var ch = 0; ch < 2; ch++) {
        var isView = ch === 1;
        var end = isView ? d.viewEnd : d.camEnd;
        var col = isView ? "rgba(242, 161, 78, 0.88)" : "rgba(179, 148, 255, 0.88)";
        var pts = [];
        var tmp = [0, 0, 0];
        for (var t = 0; ; t += 0.05) {
          LS.evalDemoChannel(d, isView, Math.min(t, end), tmp);
          var sp = ed.renderer.project(tmp);
          if (sp) pts.push(sp);
          if (t >= end) break;
        }
        if (pts.length > 1) {
          ctx.strokeStyle = col;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          for (var pi = 1; pi < pts.length; pi++) ctx.lineTo(pts[pi][0], pts[pi][1]);
          ctx.stroke();
        }

        // Start marker square
        var startP = ed.renderer.project(isView ? d.startView : d.startPos);
        if (startP) {
          ctx.strokeStyle = col;
          ctx.lineWidth = 2;
          ctx.strokeRect(startP[0] - 4, startP[1] - 4, 8, 8);
        }

        // Keyframe handles
        var keys = isView ? d.view : d.cam;
        for (var ki = 0; ki < keys.length; ki++) {
          var kp = ed.renderer.project(keys[ki].pos);
          if (!kp) continue;
          var sel = ed.dir.keyIdx === ki && ed.dir.keyView === isView;
          ctx.fillStyle = sel ? "#4ade80" : col;
          ctx.beginPath();
          ctx.arc(kp[0], kp[1], sel ? 6 : 4, 0, Math.PI * 2);
          ctx.fill();
          if (sel) {
            ctx.strokeStyle = "#0e1017";
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }
      }

      // Current eye -> look sightline
      var eye = LS.evalDemoChannel(d, false, ed.dir.time);
      var look = LS.evalDemoChannel(d, true, ed.dir.time);
      var pe = ed.renderer.project(eye);
      var pl = ed.renderer.project(look);
      if (pe && pl) {
        ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(pe[0], pe[1]);
        ctx.lineTo(pl[0], pl[1]);
        ctx.stroke();

        ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
        ctx.beginPath();
        ctx.arc(pe[0], pe[1], 5, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(pl[0] - 5, pl[1]); ctx.lineTo(pl[0] + 5, pl[1]);
        ctx.moveTo(pl[0], pl[1] - 5); ctx.lineTo(pl[0], pl[1] + 5);
        ctx.stroke();
      }
    }

    // 2. Game-exact 640x480 $note overlays (authentic $note_res visuals + interactive handles)
    ed.dir.noteBoxes = [];
    if (!room.ctrlDoc || !room.ctrlDoc.root) return;
    var nRes = ensureNoteRes(ed);
    var sx = w / SCREEN_W;
    var sy = h / SCREEN_H;
    var uScale = Math.min(sx, sy);
    var rectCanvas = nRes.texRect ? ed.renderer.getTextureCanvas(nRes.texRect) : null;
    var arrowCanvas = nRes.texArrow ? ed.renderer.getTextureCanvas(nRes.texArrow) : null;
    var rc = nRes.rectColor;
    var fc = nRes.fontColor;
    var live = ed.dir.noteLive;

    for (var ni = 0; ni < room.ctrls.length; ni++) {
      var c = room.ctrls[ni];
      if (c.kind !== "note") continue;
      var note = room.ctrlDoc.root.children[c.node];
      if (!note) continue;
      var alpha = LS.noteAlpha(room, note, ed.dir.time, ed.dir.tagTaken);
      var isSel = ed.dir.noteIdx === ni;
      if (alpha <= 0 && !isSel) continue;

      var ease = Math.sin(Math.max(alpha, isSel ? 1.0 : 0.0) * Math.PI * 0.5);
      var scr = [0, 0], sz = [100, 30], arrowEnd = [0, 0], arrow = [0, 0, 0];
      note.nums("scr_pos", scr, 2);
      note.nums("scr_size", sz, 2);
      var hasArrow = note.nums("arrow_ptr", arrow, 3);
      note.nums("arrow_end", arrowEnd, 2);

      if (live && live.idx === ni) {
        scr = live.scr.slice();
        sz = live.sz.slice();
        if (live.arrow) arrow = live.arrow.slice();
        if (live.arrowEnd) arrowEnd = live.arrowEnd.slice();
      }

      var ax = 0, ay = 0;
      if (hasArrow) {
        var world = RC.itemPosToWorld(arrow);
        var proj = ed.renderer.project(world);
        if (proj) {
          ax = proj[0] / sx;
          ay = SCREEN_H - proj[1] / sy;
        }
      }

      var cx = scr[0] + sz[0] * 0.5;
      var cy = scr[1] - sz[1] * 0.5;
      if (hasArrow) { cx *= ease; cy *= ease; }
      var nw = sz[0] * ease;
      var nh = sz[1] * ease;
      var left = ax + cx - nw * 0.5;
      var top = ay + cy + nh * 0.5;

      var bx = left * sx;
      var by = (SCREEN_H - top) * sy;
      var bw = nw * sx;
      var bh = nh * sy;
      var visA = isSel ? Math.max(alpha, 0.85) : alpha;

      // 1. Authentic game backdrop: $tex_rect if present, otherwise flat $rect_color (0,0,0,0.5)
      if (rectCanvas) {
        ctx.save();
        ctx.globalAlpha = visA;
        ctx.drawImage(rectCanvas, bx, by, bw, bh);
        ctx.restore();
      } else {
        ctx.fillStyle = "rgba(" +
          Math.round(rc[0] * 255) + "," +
          Math.round(rc[1] * 255) + "," +
          Math.round(rc[2] * 255) + "," +
          (rc[3] * visA).toFixed(3) + ")";
        ctx.fillRect(bx, by, bw, bh);
      }

      // 2. Authentic game bitmap font text ($font_id, $font_scale, $line_step) with uniform aspect
      var lines = LS.noteText(note).split("\n");
      var lh = Math.max(10, nRes.lineStep * uScale * ease);
      var startY = by + bh * 0.5 - ((lines.length - 1) * lh) * 0.5;
      var fontScaleX = nRes.fontScale[0] * uScale * ease;
      var fontScaleY = nRes.fontScale[1] * uScale * ease;
      var drewBitmap = false;
      if (nRes.font) {
        drewBitmap = true;
        for (var bi = 0; bi < lines.length; bi++) {
          if (!drawBitmapLine(ctx, nRes.font, ed.renderer, lines[bi], bx + bw * 0.5, startY + bi * lh, fontScaleX, fontScaleY, fc, visA)) {
            drewBitmap = false;
            break;
          }
        }
      }
      if (!drewBitmap) {
        var fontSize = Math.max(10, Math.min(20, Math.round(15 * uScale * ease)));
        ctx.font = "600 " + fontSize + "px 'Inter', sans-serif";
        ctx.fillStyle = "rgba(" +
          Math.round(fc[0] * 255) + "," +
          Math.round(fc[1] * 255) + "," +
          Math.round(fc[2] * 255) + "," +
          (fc[3] * visA).toFixed(3) + ")";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (var li = 0; li < lines.length; li++) {
          ctx.fillText(lines[li], bx + bw * 0.5, startY + li * lh);
        }
        ctx.textAlign = "start";
        ctx.textBaseline = "alphabetic";
      }

      // 3. Authentic game arrow (sub_004791C0): fixed arrow_size centered at midpoint (p1 -> p0)
      var p0x = 0, p0y = 0, p1x = 0, p1y = 0;
      if (hasArrow) {
        p0x = ax * sx;
        p0y = (SCREEN_H - ay) * sy;
        p1x = (ax + arrowEnd[0] * ease) * sx;
        p1y = (SCREEN_H - (ay + arrowEnd[1] * ease)) * sy;
        var adx = p0x - p1x, ady = p0y - p1y;
        var alen = Math.hypot(adx, ady);
        var ang = Math.atan2(ady, adx);
        var midX = (p0x + p1x) * 0.5;
        var midY = (p0y + p1y) * 0.5;
        var aw = Math.max(12, nRes.arrowSize[0] * uScale * ease);
        var ah = Math.max(12, nRes.arrowSize[1] * uScale * ease);
        if (arrowCanvas && alen > 2) {
          ctx.save();
          ctx.globalAlpha = visA;
          ctx.translate(midX, midY);
          ctx.rotate(ang);
          ctx.drawImage(arrowCanvas, -aw * 0.5, -ah * 0.5, aw, ah);
          ctx.restore();
        } else if (alen > 2) {
          var headL = Math.min(18 * uScale, aw * 0.45);
          var headW = headL * 0.55;
          ctx.save();
          ctx.globalAlpha = visA;
          ctx.strokeStyle = "#ffffff";
          ctx.fillStyle = "#ffffff";
          ctx.lineWidth = Math.max(2, 3 * uScale);
          ctx.beginPath();
          ctx.moveTo(p1x, p1y);
          ctx.lineTo(p0x - Math.cos(ang) * headL * 0.7, p0y - Math.sin(ang) * headL * 0.7);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(p0x, p0y);
          ctx.lineTo(p0x - Math.cos(ang) * headL - Math.sin(ang) * headW, p0y - Math.sin(ang) * headL + Math.cos(ang) * headW);
          ctx.lineTo(p0x - Math.cos(ang) * headL + Math.sin(ang) * headW, p0y - Math.sin(ang) * headL - Math.cos(ang) * headW);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }

      var handles = noteHandlePoints(bx, by, bw, bh);
      ed.dir.noteBoxes.push({
        idx: ni,
        bx: bx, by: by, bw: bw, bh: bh,
        ax: ax, ay: ay, sx: sx, sy: sy, ease: ease,
        scr: scr, sz: sz, hasArrow: hasArrow, arrow: arrow, arrowEnd: arrowEnd,
        p0x: p0x, p0y: p0y, p1x: p1x, p1y: p1y,
        handles: handles
      });

      // Selection outline & 8 resize handles (only when selected in Director)
      if (isSel) {
        ctx.save();
        ctx.strokeStyle = "#4ade80";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(bx, by, bw, bh);
        ctx.setLineDash([]);
        for (var hi = 0; hi < handles.length; hi++) {
          var hp = handles[hi];
          ctx.fillStyle = "#ffffff";
          ctx.strokeStyle = "#16a34a";
          ctx.lineWidth = 1.5;
          ctx.fillRect(hp.x - 3.5, hp.y - 3.5, 7, 7);
          ctx.strokeRect(hp.x - 3.5, hp.y - 3.5, 7, 7);
        }
        if (hasArrow) {
          ctx.fillStyle = "#4ade80";
          ctx.strokeStyle = "#0e1017";
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(p0x, p0y, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = "#b394ff";
          ctx.beginPath(); ctx.arc(p1x, p1y, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  /* ---------- Left Panel: Tags, Notes, Demo Status ---------- */
  function renderDirectorLeft(container, ed) {
    if (!container) return;
    var LS = getLS();
    var T = ed.T;
    var esc = ed.esc;
    var room = ed.room;
    if (!room) { container.innerHTML = ""; return; }

    var holders = Object.create(null);
    var i;
    for (i = 0; i < room.bonuses.length; i++) {
      if (room.bonuses[i].tag) holders[room.bonuses[i].tag] = (holders[room.bonuses[i].tag] || 0) + 1;
    }
    for (i = 0; i < room.monsters.length; i++) {
      if (room.monsters[i].tag) holders[room.monsters[i].tag] = (holders[room.monsters[i].tag] || 0) + 1;
    }
    for (i = 0; i < room.ctrls.length; i++) {
      var c = room.ctrls[i];
      if (c.kind !== "note" && c.tag) holders[c.tag] = (holders[c.tag] || 0) + 1;
      if (c.kind === "note" && room.ctrlDoc && room.ctrlDoc.root) {
        var nNode = room.ctrlDoc.root.children[c.node];
        var tBlock = nNode ? nNode.find("tags") : null;
        if (tBlock) {
          var tNodes = tBlock.findAll("tag");
          for (var ti = 0; ti < tNodes.length; ti++) {
            var tn = tNodes[ti].str("name");
            if (tn && !(tn in holders)) holders[tn] = 0;
          }
        }
      }
    }

    var html = [];
    html.push('<div class="azle-sec-title">' + esc(T("Теги в сцене", "Scene Tags")) + "</div>");
    var tagNames = Object.keys(holders).sort();
    if (!tagNames.length) {
      html.push('<div class="azle-muted">' + esc(T("Тегов нет", "No tags")) + "</div>");
    } else {
      html.push('<div class="azle-tag-list">');
      for (i = 0; i < tagNames.length; i++) {
        var name = tagNames[i];
        var cnt = holders[name];
        var present = !ed.dir.tagTaken[name];
        html.push(
          '<label class="azle-tag-row">' +
            '<input type="checkbox" data-dtag="' + esc(name) + '"' + (present ? " checked" : "") + ">" +
            '<span class="' + (cnt ? "" : "azle-warn-txt") + '">' + esc(name) + "</span>" +
            '<span class="azle-count">' + cnt + "</span>" +
          "</label>"
        );
      }
      html.push("</div>");
    }

    // Notes list
    html.push(
      '<div class="azle-sec-row">' +
        '<span class="azle-sec-title">' + esc(T("Заметки ($note)", "Notes ($note)")) + "</span>" +
        '<button type="button" class="azce-btn" id="azleDirAddNote">+ $note</button>' +
      "</div>"
    );
    var noteItems = [];
    for (i = 0; i < room.ctrls.length; i++) {
      if (room.ctrls[i].kind !== "note") continue;
      var nn = room.ctrlDoc && room.ctrlDoc.root ? room.ctrlDoc.root.children[room.ctrls[i].node] : null;
      if (!nn) continue;
      var vis = LS.noteAlpha(room, nn, ed.dir.time, ed.dir.tagTaken) > 0;
      var sel = ed.dir.noteIdx === i;
      var title = firstLine(LS.noteText(nn)) || ("note #" + (i + 1));
      noteItems.push(
        '<button type="button" class="azle-list-item' + (sel ? " is-sel" : "") + (vis ? " is-lit" : "") + '" data-dnote="' + i + '">' +
          esc(title) +
        "</button>"
      );
    }
    html.push(noteItems.length ? ('<div class="azle-list">' + noteItems.join("") + "</div>")
      : ('<div class="azle-muted">' + esc(T("Нет заметок", "No notes")) + "</div>"));

    // Demo status
    html.push('<div class="azle-sec-title">' + esc(T("Демо-сценарий", "Demo Script")) + "</div>");
    var entry = ed.level ? ed.level.roomById(room.id) : null;
    if (!room.demo || !room.demo.loaded) {
      var hasRef = !!(entry && entry.demo);
      html.push('<div class="azle-muted">' + esc(hasRef ? T("Файл демо не найден", "Demo file missing") : T("Не указан $demo", "No $demo assigned")) + "</div>");
      if (hasRef) {
        html.push('<button type="button" class="azce-btn is-primary azle-full-btn" id="azleDirCreateDemo">' + esc(T("Создать демо", "Create demo")) + "</button>");
      }
    } else {
      html.push('<div class="azle-muted">' + esc(ed.storage.baseName(room.demoDoc.path || "demo.txt")) + "</div>");
      html.push(
        '<div class="azle-demo-stats">' +
          esc(T("Камера: ", "Cam: ")) + room.demo.cam.length +
          " · " + esc(T("Взгляд: ", "View: ")) + room.demo.view.length +
          " · move: " + room.demo.moveNodes.length +
        "</div>"
      );
    }

    container.innerHTML = html.join("");

    container.querySelectorAll("[data-dtag]").forEach(function (chk) {
      chk.addEventListener("change", function () {
        var nm = chk.getAttribute("data-dtag");
        ed.dir.tagTaken[nm] = !chk.checked;
        ed.renderPanels();
        ed.scheduleRender();
      });
    });

    container.querySelectorAll("[data-dnote]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        ed.dir.noteIdx = parseInt(btn.getAttribute("data-dnote"), 10);
        ed.dir.keyIdx = -1;
        ed.renderPanels();
        ed.scheduleRender();
      });
    });

    var bAddNote = container.querySelector("#azleDirAddNote");
    if (bAddNote) {
      bAddNote.onclick = function () { addNoteBlock(ed, 0.5); };
    }

    var bCreateDemo = container.querySelector("#azleDirCreateDemo");
    if (bCreateDemo && entry && entry.demo) {
      bCreateDemo.onclick = function () {
        room.demoDoc.createEmpty(entry.demo);
        room.demoDoc.setText("$break_time 0.1\n\n$camera_start\n{\n\t$pos 0 0 2.8\n\t$view 0 0 0\n}\n", false);
        ed.reparseRoomDocs();
        ed.markDirty();
        ed.renderPanels();
        ed.scheduleRender();
      };
    }
  }

  /* ---------- Right Inspector: Keyframe / Note / Demo Start ---------- */
  function vecInputsHtml(idPrefix, vals, step) {
    var s = step || "0.05";
    var out = '<div class="azle-vec">';
    for (var i = 0; i < vals.length; i++) {
      out += '<input type="number" class="azle-inp" step="' + s + '" data-vec="' + idPrefix + '" data-vi="' + i + '" value="' + getLS().formatNum(vals[i]) + '">';
    }
    return out + "</div>";
  }

  function renderDirectorInspector(container, ed) {
    if (!container) return;
    var LS = getLS();
    var T = ed.T;
    var esc = ed.esc;
    var room = ed.room;
    if (!room) { container.innerHTML = ""; return; }

    var d = room.demo || { loaded: false, cam: [], view: [] };
    var keys = ed.dir.keyView ? d.view : d.cam;
    var html = [];

    if (ed.dir.keyIdx >= 0 && ed.dir.keyIdx < keys.length) {
      var k = keys[ed.dir.keyIdx];
      var node = demoKeyNode(room, k);
      html.push('<div class="azle-sec-title">' + esc((k.view ? T("Ключ взгляда #", "View Key #") : T("Ключ камеры #", "Camera Key #")) + (ed.dir.keyIdx + 1)) + "</div>");
      if (node) {
        html.push('<div class="azle-field"><span>pos</span>' + vecInputsHtml("kpos", k.pos, "0.05") + "</div>");
        html.push('<div class="azle-field"><span>speed</span>' + vecInputsHtml("kspeed", k.speed, "0.05") + "</div>");
        html.push('<label class="azle-field"><span>time</span><input type="number" class="azle-inp" id="azleDirKTime" min="0.01" max="60" step="0.05" value="' + LS.formatNum(k.time) + '"></label>');
        html.push('<label class="azle-field"><span>auto</span><input type="checkbox" id="azleDirKAuto"' + (k.autoFollow ? " checked" : "") + "></label>");
        html.push('<div class="azle-btn-col">');
        html.push('<button type="button" class="azce-btn" id="azleDirKFromView">' + esc(T("Взять из камеры", "Capture from View")) + "</button>");
        html.push('<button type="button" class="azce-btn" id="azleDirKToEnd">' + esc(T("Перемотать в конец ключа", "Jump to Key End")) + "</button>");
        html.push('<button type="button" class="azce-btn is-danger" id="azleDirKDel">' + esc(T("Удалить ключ", "Delete Key")) + "</button>");
        html.push("</div>");
      }
      container.innerHTML = html.join("");

      var commitVec = function (prop, prefix) {
        var inps = container.querySelectorAll('[data-vec="' + prefix + '"]');
        var vals = [];
        inps.forEach(function (el) { vals.push(LS.formatNum(parseFloat(el.value) || 0)); });
        var curN = demoKeyNode(room, (ed.dir.keyView ? room.demo.view : room.demo.cam)[ed.dir.keyIdx]);
        if (curN) ed.commitDoc(room.demoDoc, curN, [[prop, vals.join(" ")]]);
      };
      container.querySelectorAll('[data-vec="kpos"]').forEach(function (el) { el.addEventListener("change", function () { commitVec("pos", "kpos"); }); });
      container.querySelectorAll('[data-vec="kspeed"]').forEach(function (el) { el.addEventListener("change", function () { commitVec("speed", "kspeed"); }); });
      var kt = container.querySelector("#azleDirKTime");
      if (kt) kt.addEventListener("change", function () {
        var curN = demoKeyNode(room, (ed.dir.keyView ? room.demo.view : room.demo.cam)[ed.dir.keyIdx]);
        if (curN) ed.commitDoc(room.demoDoc, curN, [["time", LS.formatNum(Math.max(0.01, parseFloat(kt.value) || 0.1))]]);
      });
      var ka = container.querySelector("#azleDirKAuto");
      if (ka) ka.addEventListener("change", function () {
        var curN = demoKeyNode(room, (ed.dir.keyView ? room.demo.view : room.demo.cam)[ed.dir.keyIdx]);
        if (curN) ed.commitDoc(room.demoDoc, curN, [["auto", ka.checked ? "1" : LS.REMOVE_PROP]]);
      });
      var bFv = container.querySelector("#azleDirKFromView");
      if (bFv) bFv.onclick = function () {
        var cam = ed.getFreeCameraEyeLook();
        var p = k.view ? cam.look : cam.eye;
        var curN = demoKeyNode(room, (ed.dir.keyView ? room.demo.view : room.demo.cam)[ed.dir.keyIdx]);
        if (curN) ed.commitDoc(room.demoDoc, curN, [["pos", LS.formatNum(p[0]) + " " + LS.formatNum(p[1]) + " " + LS.formatNum(p[2])]]);
      };
      var bEnd = container.querySelector("#azleDirKToEnd");
      if (bEnd) bEnd.onclick = function () {
        ed.dir.time = k.start + k.time;
        ed.scheduleRender();
      };
      var bDel = container.querySelector("#azleDirKDel");
      if (bDel) bDel.onclick = function () {
        var curN = demoKeyNode(room, (ed.dir.keyView ? room.demo.view : room.demo.cam)[ed.dir.keyIdx]);
        if (!curN) return;
        room.demoDoc.removeBlock(curN);
        room.undoOrder.push(room.demoDoc);
        room.redoOrder.length = 0;
        ed.dir.keyIdx = -1;
        ed.reparseRoomDocs();
        ed.markDirty();
        ed.renderPanels();
        ed.scheduleRender();
      };
      return;
    }

    if (ed.dir.noteIdx >= 0 && ed.dir.noteIdx < room.ctrls.length && room.ctrls[ed.dir.noteIdx].kind === "note") {
      var note = room.ctrlDoc.root.children[room.ctrls[ed.dir.noteIdx].node];
      if (!note) { container.innerHTML = ""; return; }
      var getV = function (key, count) { var a = new Array(count).fill(0); note.nums(key, a, count); return a; };
      var hasArrow = note.has("arrow_ptr");

      html.push('<div class="azle-sec-title">' + esc(T("Заметка ($note)", "Note ($note)")) + "</div>");
      html.push('<label class="azle-field-col"><span>text</span><textarea class="azle-textarea" id="azleDirNText" rows="3">' + esc(LS.noteText(note)) + "</textarea></label>");
      html.push('<label class="azle-field"><span>time_delay</span><input type="number" class="azle-inp" data-nnum="time_delay" step="0.05" value="' + LS.formatNum(note.num("time_delay", 0)) + '"></label>');
      html.push('<label class="azle-field"><span>t_hint</span><input type="number" class="azle-inp" data-nnum="t_hint" step="0.05" value="' + LS.formatNum(note.num("t_hint", 0)) + '"></label>');
      html.push('<div class="azle-field"><span>scr_pos</span>' + vecInputsHtml("nscr", getV("scr_pos", 2), "1") + "</div>");
      html.push('<div class="azle-field"><span>scr_size</span>' + vecInputsHtml("nsize", getV("scr_size", 2), "1") + "</div>");
      html.push('<div class="azle-field"><span>rect_hint</span>' + vecInputsHtml("nrect", getV("rect_hint", 4), "0.5") + "</div>");

      if (hasArrow) {
        html.push('<div class="azle-field"><span>arrow_ptr</span>' + vecInputsHtml("narrow", getV("arrow_ptr", 3), "0.1") + "</div>");
        html.push('<div class="azle-field"><span>arrow_end</span>' + vecInputsHtml("narrowend", getV("arrow_end", 2), "1") + "</div>");
        html.push('<button type="button" class="azce-btn" id="azleDirRmArrow">' + esc(T("Убрать стрелку", "Remove Arrow")) + "</button>");
      } else {
        html.push('<button type="button" class="azce-btn" id="azleDirAddArrow">' + esc(T("+ Стрелка ($arrow_ptr)", "+ Arrow ($arrow_ptr)")) + "</button>");
      }

      // Tag conditions
      html.push('<div class="azle-divider"></div>');
      html.push('<div class="azle-sec-title">' + esc(T("Условия ($tags)", "Conditions ($tags)")) + "</div>");
      var tags = note.find("tags");
      if (tags) {
        var isOr = tags.str("condition") === "or";
        html.push(
          '<label class="azle-field"><span>condition</span><select class="azle-inp" id="azleDirNCond">' +
            '<option value="and"' + (!isOr ? " selected" : "") + ">" + esc(T("И (все)", "AND (all)")) + "</option>" +
            '<option value="or"' + (isOr ? " selected" : "") + ">" + esc(T("ИЛИ (любое)", "OR (any)")) + "</option>" +
          "</select></label>"
        );
        var tagIdx = 0;
        for (var ci = 0; ci < tags.children.length; ci++) {
          var tg = tags.children[ci];
          if (tg.key !== "tag" || !tg.isBlock()) continue;
          var ok = LS.tagOk(room, tg, ed.dir.time, ed.dir.tagTaken);
          var pres = tg.num("present", 1) !== 0;
          var on = tg.num("tag_on", 1) !== 0;
          html.push(
            '<div class="azle-cond-row" data-ctag="' + ci + '">' +
              '<span class="azle-cond-dot ' + (ok ? "is-ok" : "is-bad") + '">' + (ok ? "✓" : "×") + "</span>" +
              '<input type="text" class="azle-inp azle-cond-name" value="' + esc(tg.str("name")) + '" spellcheck="false">' +
              '<label title="$present"><input type="checkbox" class="azle-cond-pres"' + (pres ? " checked" : "") + ">P</label>" +
              '<label title="$tag_on"><input type="checkbox" class="azle-cond-on"' + (on ? " checked" : "") + ">On</label>" +
              '<button type="button" class="azce-btn is-icon azle-cond-del" title="' + esc(T("Удалить", "Delete")) + '">×</button>' +
            "</div>"
          );
          tagIdx++;
        }
      }
      html.push('<div class="azle-btn-row" style="margin-top:6px;">');
      html.push('<button type="button" class="azce-btn" id="azleDirAddCond">' + esc(T("+ Условие", "+ Condition")) + "</button>");
      html.push('<button type="button" class="azce-btn is-danger" id="azleDirDelNote">' + esc(T("Удалить заметку", "Delete Note")) + "</button>");
      html.push("</div>");

      container.innerHTML = html.join("");

      var freshNote = function () {
        var c = room.ctrls[ed.dir.noteIdx];
        return c ? room.ctrlDoc.root.children[c.node] : null;
      };
      var ta = container.querySelector("#azleDirNText");
      if (ta) ta.addEventListener("change", function () {
        var n = freshNote();
        if (!n) return;
        var crlf = ta.value.replace(/\r?\n/g, "\r\n");
        ed.commitDoc(room.ctrlDoc, n, [["text", LS.quote(crlf)]]);
      });
      container.querySelectorAll("[data-nnum]").forEach(function (inp) {
        inp.addEventListener("change", function () {
          var n = freshNote();
          if (!n) return;
          ed.commitDoc(room.ctrlDoc, n, [[inp.getAttribute("data-nnum"), LS.formatNum(parseFloat(inp.value) || 0)]]);
        });
      });
      var bindVec = function (prefix, key, isInt) {
        container.querySelectorAll('[data-vec="' + prefix + '"]').forEach(function (inp) {
          inp.addEventListener("change", function () {
            var n = freshNote();
            if (!n) return;
            var all = container.querySelectorAll('[data-vec="' + prefix + '"]');
            var vals = [];
            all.forEach(function (el) {
              var num = parseFloat(el.value) || 0;
              vals.push(LS.formatNum(isInt ? Math.round(num) : num));
            });
            ed.commitDoc(room.ctrlDoc, n, [[key, vals.join(" ")]]);
          });
        });
      };
      bindVec("nscr", "scr_pos", true);
      bindVec("nsize", "scr_size", true);
      bindVec("nrect", "rect_hint", false);
      bindVec("narrow", "arrow_ptr", false);
      bindVec("narrowend", "arrow_end", true);

      var bAddA = container.querySelector("#azleDirAddArrow");
      if (bAddA) bAddA.onclick = function () {
        var n = freshNote();
        if (n) ed.commitDoc(room.ctrlDoc, n, [["arrow_ptr", "20 14 1"], ["arrow_end", "-60 10"]]);
      };
      var bRmA = container.querySelector("#azleDirRmArrow");
      if (bRmA) bRmA.onclick = function () {
        var n = freshNote();
        if (n) ed.commitDoc(room.ctrlDoc, n, [["arrow_ptr", LS.REMOVE_PROP], ["arrow_end", LS.REMOVE_PROP]]);
      };
      var selC = container.querySelector("#azleDirNCond");
      if (selC) selC.addEventListener("change", function () {
        var n = freshNote();
        var tb = n ? n.find("tags") : null;
        if (tb) ed.commitDoc(room.ctrlDoc, tb, [["condition", selC.value === "or" ? LS.quote("or") : LS.REMOVE_PROP]]);
      });
      container.querySelectorAll("[data-ctag]").forEach(function (row) {
        var childIdx = parseInt(row.getAttribute("data-ctag"), 10);
        var getTag = function () {
          var n = freshNote();
          var tb = n ? n.find("tags") : null;
          return (tb && childIdx < tb.children.length) ? tb.children[childIdx] : null;
        };
        row.querySelector(".azle-cond-name").addEventListener("change", function (ev) {
          var t = getTag();
          if (t) ed.commitDoc(room.ctrlDoc, t, [["name", LS.quote(ev.target.value.trim())]]);
        });
        row.querySelector(".azle-cond-pres").addEventListener("change", function (ev) {
          var t = getTag();
          if (t) ed.commitDoc(room.ctrlDoc, t, [["present", ev.target.checked ? "1" : "0"]]);
        });
        row.querySelector(".azle-cond-on").addEventListener("change", function (ev) {
          var t = getTag();
          if (t) ed.commitDoc(room.ctrlDoc, t, [["tag_on", ev.target.checked ? "1" : "0"]]);
        });
        row.querySelector(".azle-cond-del").onclick = function () {
          var t = getTag();
          if (!t) return;
          room.ctrlDoc.removeBlock(t);
          room.undoOrder.push(room.ctrlDoc);
          room.redoOrder.length = 0;
          ed.reparseRoomDocs();
          ed.markDirty();
          ed.renderPanels();
          ed.scheduleRender();
        };
      });
      var bAddC = container.querySelector("#azleDirAddCond");
      if (bAddC) bAddC.onclick = function () {
        var n = freshNote();
        if (!n) return;
        if (!n.find("tags")) {
          room.ctrlDoc.appendBlock(n, "$tags\n{\n}\n");
          ed.reparseRoomDocs();
        }
        var n2 = freshNote();
        var tb = n2 ? n2.find("tags") : null;
        if (tb) {
          room.ctrlDoc.appendBlock(tb, '$tag\n{\n\t$name "descr"\n\t$present 1\n\t$tag_on 1\n}\n');
          room.undoOrder.push(room.ctrlDoc);
          room.redoOrder.length = 0;
          ed.reparseRoomDocs();
          ed.markDirty();
          ed.renderPanels();
          ed.scheduleRender();
        }
      };
      var bDelN = container.querySelector("#azleDirDelNote");
      if (bDelN) bDelN.onclick = function () {
        var n = freshNote();
        if (!n) return;
        room.ctrlDoc.removeBlock(n);
        room.undoOrder.push(room.ctrlDoc);
        room.redoOrder.length = 0;
        ed.dir.noteIdx = -1;
        ed.reparseRoomDocs();
        ed.markDirty();
        ed.renderPanels();
        ed.scheduleRender();
      };
      return;
    }

    if (d.loaded) {
      html.push('<div class="azle-sec-title">' + esc(T("Старт демо ($camera_start)", "Demo Start ($camera_start)")) + "</div>");
      if (d.hasStart) {
        html.push('<div class="azle-field"><span>camera pos</span>' + vecInputsHtml("spos", d.startPos, "0.05") + "</div>");
        html.push('<div class="azle-field"><span>camera view</span>' + vecInputsHtml("sview", d.startView, "0.05") + "</div>");
        html.push('<button type="button" class="azce-btn azle-full-btn" id="azleDirStartFromView">' + esc(T("Задать старт из камеры", "Set Start from View")) + "</button>");
      }
      html.push('<div class="azle-btn-col" style="margin-top:8px;">');
      html.push('<button type="button" class="azce-btn is-primary" id="azleDirAddCamKey">' + esc(T("+ Ключ камеры из вида", "+ Camera Key from View")) + "</button>");
      html.push('<button type="button" class="azce-btn" id="azleDirAddViewKey">' + esc(T("+ Ключ взгляда из вида", "+ View Key from View")) + "</button>");
      html.push("</div>");
      html.push('<div class="azle-muted" style="margin-top:8px;">' + esc(T("Двойной клик в 3D — новый ключ (Shift — взгляд). ПКМ — орбита.", "Double-click 3D to add key (Shift = view). Right-drag to orbit.")) + "</div>");
      container.innerHTML = html.join("");

      var commitStart = function (prop, prefix) {
        if (!room.demo.hasStart) return;
        var stN = room.demoDoc.root.children[room.demo.startNode];
        if (!stN) return;
        var vals = [];
        container.querySelectorAll('[data-vec="' + prefix + '"]').forEach(function (el) { vals.push(LS.formatNum(parseFloat(el.value) || 0)); });
        ed.commitDoc(room.demoDoc, stN, [[prop, vals.join(" ")]]);
      };
      container.querySelectorAll('[data-vec="spos"]').forEach(function (el) { el.addEventListener("change", function () { commitStart("pos", "spos"); }); });
      container.querySelectorAll('[data-vec="sview"]').forEach(function (el) { el.addEventListener("change", function () { commitStart("view", "sview"); }); });
      var bSv = container.querySelector("#azleDirStartFromView");
      if (bSv) bSv.onclick = function () {
        var stN = room.demo.hasStart ? room.demoDoc.root.children[room.demo.startNode] : null;
        if (!stN) return;
        var cam = ed.getFreeCameraEyeLook();
        ed.commitDoc(room.demoDoc, stN, [
          ["pos", LS.formatNum(cam.eye[0]) + " " + LS.formatNum(cam.eye[1]) + " " + LS.formatNum(cam.eye[2])],
          ["view", LS.formatNum(cam.look[0]) + " " + LS.formatNum(cam.look[1]) + " " + LS.formatNum(cam.look[2])]
        ]);
      };
      var bCam = container.querySelector("#azleDirAddCamKey");
      if (bCam) bCam.onclick = function () {
        var cam = ed.getFreeCameraEyeLook();
        ed.dir.keyIdx = -1;
        addDemoKey(ed, false, cam.eye);
      };
      var bVw = container.querySelector("#azleDirAddViewKey");
      if (bVw) bVw.onclick = function () {
        var cam = ed.getFreeCameraEyeLook();
        ed.dir.keyIdx = -1;
        addDemoKey(ed, true, cam.look);
      };
    } else {
      container.innerHTML = '<div class="azle-muted">' + esc(T("Выбери заметку или создай демо-файл", "Select a note or create a demo file")) + "</div>";
    }
  }

  /* ---------- Multi-Track Timeline Canvas ---------- */
  function buildTimelineRows(ed) {
    var LS = getLS();
    var T = ed.T;
    var room = ed.room;
    var rows = [];
    if (!room) return rows;

    var i;
    // Notes
    for (i = 0; i < room.ctrls.length; i++) {
      var c = room.ctrls[i];
      if (c.kind !== "note") continue;
      var note = room.ctrlDoc && room.ctrlDoc.root ? room.ctrlDoc.root.children[c.node] : null;
      if (!note) continue;
      rows.push({ kind: "note", index: i, node: note, label: firstLine(LS.noteText(note)) || ("note #" + (i + 1)) });
    }
    // Animated controls
    for (i = 0; i < room.ctrls.length; i++) {
      var cc = room.ctrls[i];
      if (cc.kind !== "lift" && cc.kind !== "disapp_plat" && cc.kind !== "force_field") continue;
      var cn = room.ctrlDoc && room.ctrlDoc.root ? room.ctrlDoc.root.children[cc.node] : null;
      if (!cn) continue;
      rows.push({ kind: "ctrl", ctrl: cc, node: cn, label: cc.key + (cc.tag ? ("  " + cc.tag) : "") });
    }
    // Demo channels
    if (room.demo && room.demo.loaded) {
      rows.push({ kind: "demo", view: false, label: T("Камера", "Camera") });
      rows.push({ kind: "demo", view: true, label: T("Взгляд", "View") });
    }
    return rows;
  }

  function drawTimelineCanvas(canvas, ed) {
    if (!canvas || !ed.room) return;
    var LS = getLS();
    var T = ed.T;
    var room = ed.room;
    var rows = buildTimelineRows(ed);
    var labelW = 148;
    var rowH = 18;
    var rowGap = 3;
    var rulerH = 18;
    var wrap = canvas.parentElement;
    var w = Math.max(60, Math.floor((wrap ? wrap.clientWidth : canvas.clientWidth) || 300));
    var minH = Math.max(40, Math.floor((wrap ? wrap.clientHeight : canvas.clientHeight) || 120));
    var h = Math.max(minH, rulerH + rows.length * (rowH + rowGap) + 8);
    if (canvas.style.height !== h + "px") canvas.style.height = h + "px";
    var dpr = Math.min(win.devicePixelRatio || 1, 2);
    var bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }

    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#14151d";
    ctx.fillRect(0, 0, w, h);

    var dur = Math.max(1.0, ed.dir.duration);
    var trackW = Math.max(10, w - labelW - 10);
    var pps = trackW / dur;
    var X = function (t) { return labelW + t * pps; };
    var rowY = function (r) { return rulerH + r * (rowH + rowGap); };

    // Time grid & seconds ruler
    ctx.font = "500 10px 'JetBrains Mono', monospace";
    var stepSec = pps < 24 ? 5 : 1;
    for (var s = 0; s <= Math.floor(dur); s++) {
      var sx = X(s);
      ctx.strokeStyle = (s % 5 === 0) ? "rgba(255,255,255,0.11)" : "rgba(255,255,255,0.04)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx + 0.5, 0);
      ctx.lineTo(sx + 0.5, h);
      ctx.stroke();
      if (s % stepSec === 0) {
        ctx.fillStyle = "#8d90a8";
        ctx.fillText(String(s) + "s", sx + 3, 12);
      }
    }

    // Label separator
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.beginPath();
    ctx.moveTo(labelW - 0.5, 0);
    ctx.lineTo(labelW - 0.5, h);
    ctx.stroke();

    var bars = [];
    var bar = function (rIdx, t0, t1, fill, text, metaObj) {
      var a = Math.max(0, t0);
      var b = Math.min(dur, t1);
      if (b <= a) return null;
      var x0 = X(a), x1 = X(b), y0 = rowY(rIdx) + 1, bh = rowH - 2;
      var bw = Math.max(4, x1 - x0);
      ctx.fillStyle = fill;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x0, y0, bw, bh, 3);
      else ctx.rect(x0, y0, bw, bh);
      ctx.fill();
      if (metaObj && metaObj.selected) {
        ctx.strokeStyle = "#86efac";
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      if (text && bw > 18) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x0 + 2, y0, bw - 4, bh);
        ctx.clip();
        ctx.fillStyle = "rgba(244,244,255,0.95)";
        ctx.font = "500 10px 'Inter', sans-serif";
        ctx.fillText(text, x0 + 5, y0 + 11.5);
        ctx.restore();
      }
      var rec = { rIdx: rIdx, x0: x0, x1: x0 + bw, y0: y0, y1: y0 + bh, t0: t0, t1: t1, meta: metaObj || null };
      if (metaObj) bars.push(rec);
      return rec;
    };

    var drawHandleDots = function (rec, activeHandle) {
      if (!rec) return;
      var cy = (rec.y0 + rec.y1) * 0.5;
      var pts = [
        { k: "left", x: rec.x0 },
        { k: "right", x: rec.x1 }
      ];
      for (var i = 0; i < pts.length; i++) {
        var hot = activeHandle === pts[i].k;
        ctx.save();
        ctx.fillStyle = hot ? "#4ade80" : "#ffffff";
        ctx.strokeStyle = "#0e1017";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(pts[i].x, cy, hot ? 5.2 : 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    };

    var tlLive = ed.dir.tlLive;
    var showDots = !!(ed.dir.ctrlHeld || (ed.dir.tlDrag && ed.dir.tlDrag.kind !== "scrub"));
    var step = 0.05;
    for (var ri = 0; ri < rows.length; ri++) {
      var rw = rows[ri];
      var ry = rowY(ri);
      if (ry > h) break;

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, ry, labelW - 6, rowH);
      ctx.clip();
      ctx.font = "500 11px 'Inter', sans-serif";
      ctx.fillStyle = (rw.kind === "note" && ed.dir.noteIdx === rw.index) ? "#4ade80" : "#cbd5e1";
      ctx.fillText(rw.label, 6, ry + 13);
      ctx.restore();

      var runStart, t;
      if (rw.kind === "note") {
        var iv = LS.noteInterval(rw.node);
        var selN = ed.dir.noteIdx === rw.index;
        var nFrom = iv.from;
        var nTo = iv.to > dur * 2 ? dur : iv.to;
        if (tlLive && tlLive.kind === "note" && tlLive.index === rw.index) {
          nFrom = tlLive.from;
          nTo = tlLive.to;
        }
        var nBarRec = null;
        if (tlLive && tlLive.kind === "note" && tlLive.index === rw.index) {
          nBarRec = bar(ri, nFrom, Math.max(nFrom + 0.1, nTo), "#3a8f63", rw.label, { kind: "note", index: rw.index, node: rw.node, selected: true, unlimited: false });
        } else {
          runStart = -1;
          var lim = Math.min(nTo, dur);
          for (t = nFrom; t <= lim + step; t += step) {
            var ok = t <= nTo && LS.noteConditionsOk(room, rw.node, t, ed.dir.tagTaken);
            if (ok && runStart < 0) runStart = t;
            if ((!ok || t + step > lim + step) && runStart >= 0) {
              var bRec = bar(ri, runStart, t, selN ? "#3a8f63" : "#4b5563", rw.label, { kind: "note", index: rw.index, node: rw.node, selected: selN, unlimited: iv.to > 1e6 });
              if (!nBarRec && bRec) nBarRec = bRec;
              runStart = -1;
            }
          }
          if (!nBarRec && selN) {
            nBarRec = bar(ri, nFrom, Math.max(nFrom + 0.25, Math.min(dur, nTo)), "rgba(58,143,99,0.55)", rw.label, { kind: "note", index: rw.index, node: rw.node, selected: true, unlimited: iv.to > 1e6 });
          }
        }
        if (selN && showDots && nBarRec) {
          drawHandleDots(nBarRec, ed.dir.tlHoverHandle);
        }
      } else if (rw.kind === "ctrl") {
        runStart = -1;
        for (t = 0; t <= dur + step; t += step) {
          var on = false;
          if (t <= dur) {
            if (rw.ctrl.kind === "lift") on = LS.liftOffset(rw.ctrl, rw.node, t).moving;
            else if (rw.ctrl.kind === "disapp_plat") on = LS.disappOn(rw.node, t);
            else on = LS.fieldAlpha(rw.node, t) > 0.05;
          }
          if (on && runStart < 0) runStart = t;
          if (!on && runStart >= 0) {
            bar(ri, runStart, t, rw.ctrl.kind === "lift" ? "#5d7fa8" : "#4f6ebe",
              rw.ctrl.kind === "lift" ? T("движение", "moving") : T("вкл", "on"), null);
            runStart = -1;
          }
        }
      } else if (rw.kind === "demo") {
        var keys = rw.view ? room.demo.view : room.demo.cam;
        var curT = 0;
        var selBarRec = null;
        for (var ki = 0; ki < keys.length; ki++) {
          var k = keys[ki];
          var kDur = k.time;
          if (tlLive && tlLive.kind === "demo" && tlLive.view === rw.view && tlLive.times) {
            kDur = tlLive.times[ki];
          }
          var kStart = curT;
          curT += Math.max(0.01, kDur);
          var selK = ed.dir.keyIdx === ki && ed.dir.keyView === rw.view;
          var col = selK ? "#3a8f63" : (rw.view ? "#965f2d" : (ki % 2 ? "#584296" : "#6e52b9"));
          var kLbl = (rw.view ? "V" : "C") + String(ki + 1) + " · " + LS.formatNum(Math.round(kDur * 100) / 100) + "s";
          var kRec = bar(ri, kStart, kStart + kDur, col, kLbl, { kind: "demo", view: rw.view, keyIdx: ki, selected: selK });
          if (selK) selBarRec = kRec;
        }
        if (selBarRec && showDots) {
          drawHandleDots(selBarRec, ed.dir.tlHoverHandle);
        }
      }
    }

    // Playhead
    var px = X(Math.max(0, Math.min(dur, ed.dir.time)));
    ctx.strokeStyle = "#4ade80";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();

    ed.dir.tlMeta = { labelW: labelW, rowH: rowH, rowGap: rowGap, rulerH: rulerH, pps: pps, dur: dur, rows: rows, bars: bars };
  }

  function bindTimelineCanvas(canvas, menuEl, ed) {
    var LS = getLS();
    var T = ed.T;
    var esc = ed.esc;

    function hideMenu() {
      if (menuEl) menuEl.classList.add("hidden");
    }

    function hitTimeline(mx, my) {
      var meta = ed.dir.tlMeta;
      if (!meta) return null;
      var bars = meta.bars || [];
      // First test selected bar handles if Ctrl held
      for (var i = 0; i < bars.length; i++) {
        var b = bars[i];
        if (!b.meta || !b.meta.selected) continue;
        if (my >= b.y0 - 4 && my <= b.y1 + 4) {
          var dl = Math.abs(mx - b.x0);
          var dr = Math.abs(mx - b.x1);
          if (dl <= 8 && dl <= dr) return { bar: b, handle: "left" };
          if (dr <= 8) return { bar: b, handle: "right" };
          if (mx >= b.x0 && mx <= b.x1) return { bar: b, handle: "move" };
        }
      }
      for (var j = 0; j < bars.length; j++) {
        var bj = bars[j];
        if (my >= bj.y0 - 1 && my <= bj.y1 + 1 && mx >= bj.x0 - 2 && mx <= bj.x1 + 2) {
          return { bar: bj, handle: "body" };
        }
      }
      return null;
    }

    function scrubTo(clientX) {
      var meta = ed.dir.tlMeta;
      if (!meta) return;
      var r = canvas.getBoundingClientRect();
      var x = clientX - r.left;
      ed.dir.time = Math.max(0, Math.min(meta.dur, (x - meta.labelW) / meta.pps));
      ed.syncDirectorBar();
      ed.scheduleRender();
    }

    function ensureDemoReady() {
      var room = ed.room;
      if (!room) return false;
      if (room.demo && room.demo.loaded) return true;
      var entry = ed.level ? ed.level.roomById(room.id) : null;
      if (!entry || !entry.demo) {
        ed.setStatus(T("У комнаты не указан файл $demo", "Room has no $demo file"), true);
        return false;
      }
      room.demoDoc.createEmpty(entry.demo);
      room.demoDoc.setText("$break_time 0.1\n\n$camera_start\n{\n\t$pos 0 0 2.8\n\t$view 0 0 0\n}\n", false);
      ed.reparseRoomDocs();
      return !!(room.demo && room.demo.loaded);
    }

    canvas.addEventListener("contextmenu", function (ev) {
      ev.preventDefault();
      if (!menuEl || !ed.room) return;
      var meta = ed.dir.tlMeta;
      if (!meta) return;
      var r = canvas.getBoundingClientRect();
      var mx = ev.clientX - r.left;
      var my = ev.clientY - r.top;
      var tClick = Math.max(0, Math.min(meta.dur, (mx - meta.labelW) / meta.pps));
      var hit = hitTimeline(mx, my);
      if (hit && hit.bar && hit.bar.meta) {
        var hm = hit.bar.meta;
        if (hm.kind === "note") { ed.dir.noteIdx = hm.index; ed.dir.keyIdx = -1; }
        else if (hm.kind === "demo") { ed.dir.keyIdx = hm.keyIdx; ed.dir.keyView = hm.view; ed.dir.noteIdx = -1; }
        ed.renderPanels();
        ed.scheduleRender();
      }

      var hasSelKey = ed.dir.keyIdx >= 0 && ed.room.demo && ed.room.demo.loaded;
      var hasSelNote = ed.dir.noteIdx >= 0 && ed.room.ctrls[ed.dir.noteIdx] && ed.room.ctrls[ed.dir.noteIdx].kind === "note";
      var itemsHtml =
        '<div class="azle-ctx-title">' + esc(T("Таймлайн · ", "Timeline · ") + tClick.toFixed(2) + "s") + "</div>" +
        '<button type="button" class="azle-ctx-item" data-tlact="cam">+ ' + esc(T("Ключ камеры ($cam_cmd)", "Camera Key ($cam_cmd)")) + "</button>" +
        '<button type="button" class="azle-ctx-item" data-tlact="view">+ ' + esc(T("Ключ взгляда ($view_cmd)", "View Key ($view_cmd)")) + "</button>" +
        '<button type="button" class="azle-ctx-item" data-tlact="note">+ ' + esc(T("Заметка ($note)", "Note ($note)")) + "</button>";
      if (hasSelKey || hasSelNote) {
        itemsHtml += '<button type="button" class="azle-ctx-item is-danger" data-tlact="del">' + esc(
          hasSelNote ? T("Удалить заметку", "Delete selected note") : T("Удалить ключ", "Delete selected key")
        ) + "</button>";
      }
      menuEl.innerHTML = itemsHtml;
      var wrapRect = menuEl.parentElement ? menuEl.parentElement.getBoundingClientRect() : r;
      var px = Math.min(Math.max(4, ev.clientX - wrapRect.left), Math.max(4, wrapRect.width - 210));
      var py = Math.min(Math.max(4, ev.clientY - wrapRect.top), Math.max(4, wrapRect.height - 140));
      menuEl.style.left = px + "px";
      menuEl.style.top = py + "px";
      menuEl.classList.remove("hidden");

      menuEl.querySelectorAll("[data-tlact]").forEach(function (btn) {
        btn.onclick = function () {
          var act = btn.getAttribute("data-tlact");
          hideMenu();
          if (act === "cam" || act === "view") {
            if (!ensureDemoReady()) return;
            var isView = act === "view";
            var pos = (ed.room.demo && ed.room.demo.loaded)
              ? LS.evalDemoChannel(ed.room.demo, isView, tClick)
              : (isView ? [0, 0, 0] : [0, 0, 2.8]);
            addDemoKey(ed, isView, pos);
          } else if (act === "note") {
            addNoteBlock(ed, tClick);
          } else if (act === "del") {
            if (hasSelNote) {
              var nn = ed.room.ctrlDoc.root.children[ed.room.ctrls[ed.dir.noteIdx].node];
              if (nn) {
                ed.room.ctrlDoc.removeBlock(nn);
                ed.room.undoOrder.push(ed.room.ctrlDoc);
                ed.room.redoOrder.length = 0;
                ed.dir.noteIdx = -1;
                ed.reparseRoomDocs();
                ed.markDirty();
                ed.renderPanels();
                ed.scheduleRender();
              }
            } else if (hasSelKey) {
              var keys = ed.dir.keyView ? ed.room.demo.view : ed.room.demo.cam;
              var curN = demoKeyNode(ed.room, keys[ed.dir.keyIdx]);
              if (curN) {
                ed.room.demoDoc.removeBlock(curN);
                ed.room.undoOrder.push(ed.room.demoDoc);
                ed.room.redoOrder.length = 0;
                ed.dir.keyIdx = -1;
                ed.reparseRoomDocs();
                ed.markDirty();
                ed.renderPanels();
                ed.scheduleRender();
              }
            }
          }
        };
      });
    });

    canvas.addEventListener("pointerdown", function (ev) {
      hideMenu();
      if (ev.button !== 0) return;
      var meta = ed.dir.tlMeta;
      if (!meta) return;
      var r = canvas.getBoundingClientRect();
      var mx = ev.clientX - r.left;
      var my = ev.clientY - r.top;
      var rowIdx = Math.floor((my - meta.rulerH) / (meta.rowH + meta.rowGap));
      var rw = (my >= meta.rulerH && rowIdx >= 0 && rowIdx < meta.rows.length) ? meta.rows[rowIdx] : null;
      var ctrl = !!(ev.ctrlKey || ev.metaKey);
      ed.dir.ctrlHeld = ctrl;

      // Label column click: select note or clear selection
      if (mx < meta.labelW) {
        if (rw && rw.kind === "note") {
          ed.dir.noteIdx = rw.index;
          ed.dir.keyIdx = -1;
        } else {
          ed.dir.noteIdx = -1;
          ed.dir.keyIdx = -1;
        }
        ed.renderPanels();
        ed.scheduleRender();
        return;
      }

      var hit = hitTimeline(mx, my);
      if (hit && hit.bar && hit.bar.meta) {
        var hm = hit.bar.meta;
        var wasSelected = !!hm.selected;
        if (hm.kind === "note") {
          ed.dir.noteIdx = hm.index;
          ed.dir.keyIdx = -1;
        } else if (hm.kind === "demo") {
          ed.dir.keyIdx = hm.keyIdx;
          ed.dir.keyView = hm.view;
          ed.dir.noteIdx = -1;
        }
        if (ctrl) {
          // Ctrl+LMB drag on selected bar: left/right edge or move body
          var hMode = (hit.handle === "left" || hit.handle === "right") ? hit.handle : "move";
          var t0Click = (mx - meta.labelW) / meta.pps;
          if (hm.kind === "note") {
            var nNode = hm.node;
            var iv = LS.noteInterval(nNode);
            var origFrom = iv.from;
            var origTo = iv.to > meta.dur * 2 ? Math.min(meta.dur, origFrom + 4.0) : iv.to;
            var usesHide = nNode.num("t_hint", 0) === 0 && nNode.num("t_hide", 0) !== 0;
            ed.dir.tlDrag = {
              kind: "note",
              mode: hMode,
              index: hm.index,
              startT: t0Click,
              origFrom: origFrom,
              origTo: Math.max(origFrom + 0.1, origTo),
              usesHide: usesHide
            };
            ed.dir.tlLive = { kind: "note", index: hm.index, from: origFrom, to: Math.max(origFrom + 0.1, origTo) };
          } else if (hm.kind === "demo") {
            var keys = hm.view ? ed.room.demo.view : ed.room.demo.cam;
            var origTimes = keys.map(function (k) { return Math.max(0.05, k.time); });
            ed.dir.tlDrag = {
              kind: "demo",
              mode: hMode,
              view: hm.view,
              keyIdx: hm.keyIdx,
              startT: t0Click,
              origTimes: origTimes
            };
            ed.dir.tlLive = { kind: "demo", view: hm.view, keyIdx: hm.keyIdx, times: origTimes.slice() };
          }
          try { canvas.setPointerCapture(ev.pointerId); } catch (_) {}
          ed.renderPanels();
          ed.scheduleRender();
          return;
        }
        if (!wasSelected) {
          // Clicking an unselected bar selects it and jumps to its start
          ed.dir.time = Math.max(0, Math.min(meta.dur, hit.bar.t0));
          ed.syncDirectorBar();
          ed.renderPanels();
          ed.scheduleRender();
          return;
        }
        // Clicking an already-selected bar without Ctrl scrubs smoothly inside it
        ed.dir.tlDrag = { kind: "scrub" };
        try { canvas.setPointerCapture(ev.pointerId); } catch (_) {}
        scrubTo(ev.clientX);
        return;
      }

      // Clicked empty timeline area or ruler -> deselect current block + scrub playhead
      if (ed.dir.keyIdx >= 0 || ed.dir.noteIdx >= 0) {
        ed.dir.keyIdx = -1;
        ed.dir.noteIdx = -1;
        ed.renderPanels();
      }
      ed.dir.tlDrag = { kind: "scrub" };
      try { canvas.setPointerCapture(ev.pointerId); } catch (_) {}
      scrubTo(ev.clientX);
    });

    canvas.addEventListener("pointermove", function (ev) {
      var meta = ed.dir.tlMeta;
      if (!meta) return;
      var r = canvas.getBoundingClientRect();
      var mx = ev.clientX - r.left;
      var my = ev.clientY - r.top;
      var drag = ed.dir.tlDrag;

      if (!drag) {
        var nextCtrl = !!(ev.ctrlKey || ev.metaKey);
        var hit = hitTimeline(mx, my);
        var hh = (nextCtrl && hit && hit.bar && hit.bar.meta && hit.bar.meta.selected) ? hit.handle : "";
        if (hh === "left" || hh === "right") canvas.style.cursor = "ew-resize";
        else if (hh === "move") canvas.style.cursor = "grab";
        else if (hit) canvas.style.cursor = "pointer";
        else canvas.style.cursor = mx >= meta.labelW ? "ew-resize" : "default";
        if (ed.dir.ctrlHeld !== nextCtrl || ed.dir.tlHoverHandle !== hh) {
          ed.dir.ctrlHeld = nextCtrl;
          ed.dir.tlHoverHandle = hh;
          drawTimelineCanvas(canvas, ed);
        }
        return;
      }

      if (drag.kind === "scrub") {
        scrubTo(ev.clientX);
        return;
      }

      var curT = (mx - meta.labelW) / meta.pps;
      var dt = Math.round((curT - drag.startT) * 20) / 20;

      if (drag.kind === "note") {
        var nf = drag.origFrom;
        var nt = drag.origTo;
        var span = Math.max(0.1, drag.origTo - drag.origFrom);
        if (drag.mode === "move") {
          nf = Math.max(0, Math.round((drag.origFrom + dt) * 20) / 20);
          nt = nf + span;
        } else if (drag.mode === "left") {
          nf = Math.max(0, Math.min(drag.origTo - 0.1, Math.round((drag.origFrom + dt) * 20) / 20));
        } else if (drag.mode === "right") {
          nt = Math.max(drag.origFrom + 0.1, Math.round((drag.origTo + dt) * 20) / 20);
        }
        ed.dir.tlLive = { kind: "note", index: drag.index, from: nf, to: nt };
        drawTimelineCanvas(canvas, ed);
      } else if (drag.kind === "demo") {
        var times = drag.origTimes.slice();
        var ki = drag.keyIdx;
        if (drag.mode === "right" || (ki === 0 && drag.mode !== "right")) {
          times[ki] = Math.max(0.05, Math.round((drag.origTimes[ki] + dt) * 20) / 20);
        } else if (drag.mode === "left" && ki > 0) {
          var prevT = drag.origTimes[ki - 1];
          var curKT = drag.origTimes[ki];
          var clamped = Math.max(-prevT + 0.05, Math.min(curKT - 0.05, dt));
          times[ki - 1] = Math.max(0.05, Math.round((prevT + clamped) * 20) / 20);
          times[ki] = Math.max(0.05, Math.round((curKT - clamped) * 20) / 20);
        } else if (drag.mode === "move" && ki > 0) {
          times[ki - 1] = Math.max(0.05, Math.round((drag.origTimes[ki - 1] + dt) * 20) / 20);
        }
        ed.dir.tlLive = { kind: "demo", view: drag.view, keyIdx: ki, times: times };
        drawTimelineCanvas(canvas, ed);
      }
    });

    canvas.addEventListener("pointerup", function (ev) {
      var drag = ed.dir.tlDrag;
      var live = ed.dir.tlLive;
      ed.dir.tlDrag = null;
      ed.dir.tlLive = null;
      if (!drag) return;
      try { canvas.releasePointerCapture(ev.pointerId); } catch (_) {}
      if (drag.kind === "scrub" || !live || !ed.room) return;

      if (drag.kind === "note") {
        var c = ed.room.ctrls[drag.index];
        var nNode = c && ed.room.ctrlDoc && ed.room.ctrlDoc.root ? ed.room.ctrlDoc.root.children[c.node] : null;
        if (nNode) {
          var durKey = drag.usesHide ? "t_hide" : "t_hint";
          var newDur = Math.max(0.1, Math.round((live.to - live.from) * 20) / 20);
          var newDelay = Math.max(0, Math.round(live.from * 20) / 20);
          ed.commitDoc(ed.room.ctrlDoc, nNode, [
            ["time_delay", LS.formatNum(newDelay)],
            [durKey, LS.formatNum(newDur)]
          ]);
        }
      } else if (drag.kind === "demo" && ed.room.demo && ed.room.demo.loaded) {
        var keys = drag.view ? ed.room.demo.view : ed.room.demo.cam;
        var changed = [];
        for (var i = 0; i < keys.length && i < live.times.length; i++) {
          if (Math.abs(live.times[i] - drag.origTimes[i]) > 1e-4) {
            changed.push(i);
          }
        }
        if (changed.length) {
          var text = ed.room.demoDoc.text;
          // Apply edits sequentially onto demoDoc as one undo snapshot
          for (var ci = 0; ci < changed.length; ci++) {
            var idx = changed[ci];
            var curRoot = LS.parse(text);
            var curDemo = LS.parseDemoInfo(curRoot);
            var curKeys = drag.view ? curDemo.view : curDemo.cam;
            var ck = curKeys[idx];
            var cNode = (ck && curRoot.children[ck.cmdNode]) ? curRoot.children[ck.cmdNode].children[ck.keyNode] : null;
            if (cNode) {
              var next = LS.editBlockText(text, cNode, [["time", LS.formatNum(live.times[idx])]]);
              if (next != null) text = next;
            }
          }
          if (text !== ed.room.demoDoc.text) {
            ed.room.demoDoc.setText(text, true);
            ed.room.undoOrder.push(ed.room.demoDoc);
            ed.room.redoOrder.length = 0;
            ed.room.demoHash = "";
            ed.reparseRoomDocs();
            ed.markDirty();
            ed.renderPanels();
          }
        }
      }
      ed.scheduleRender();
    });

    canvas.addEventListener("pointerleave", function () {
      if (!ed.dir.tlDrag && ed.dir.tlHoverHandle) {
        ed.dir.tlHoverHandle = "";
        drawTimelineCanvas(canvas, ed);
      }
    });
  }

  return {
    demoKeyNode: demoKeyNode,
    mouseOnPlane: mouseOnPlane,
    addDemoKey: addDemoKey,
    addNoteBlock: addNoteBlock,
    pickDirectorKey: pickDirectorKey,
    hitTestDirectorNote: hitTestDirectorNote,
    drawDirectorOverlay: drawDirectorOverlay,
    renderDirectorLeft: renderDirectorLeft,
    renderDirectorInspector: renderDirectorInspector,
    drawTimelineCanvas: drawTimelineCanvas,
    bindTimelineCanvas: bindTimelineCanvas
  };
});
