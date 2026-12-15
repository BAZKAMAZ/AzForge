/* ==========================================================================
 * AzForge Studio — Level Atlas & Room Lifecycle (custom/level/level-atlas.js)
 *
 * Interactive 2D Castle Maze Atlas: wall thumbnails, neighbor passage edge
 * validation, quest item auditing, room creation with auto-carved openings,
 * room deletion with maze trimming, and $header / $room inspector.
 * ========================================================================== */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.AzLevelAtlas = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function (win) {
  "use strict";

  var TILE_GAP = 6.0;

  function getLS() { return win.AzLevelScript; }
  function getRC() { return win.AzRoomCore; }

  function openingsOf(edgeStr) {
    var out = [];
    var n = edgeStr.length;
    var i = 0;
    while (i < n) {
      if (edgeStr.charAt(i) === "W") { i++; continue; }
      var j = i;
      while (j < n && edgeStr.charAt(j) !== "W") j++;
      out.push([i, j - 1]);
      i = j;
    }
    return out;
  }

  function openingsEqual(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i][0] !== b[i][0] || a[i][1] !== b[i][1]) return false;
    }
    return true;
  }

  function edgeOf(cells, side) {
    var RC = getRC();
    var cols = RC.RoomGrid.kCols;
    var rows = RC.RoomGrid.kRows;
    var s = "";
    var r, c;
    if (side === 0) {
      for (r = 0; r < rows; r++) s += cells[r * cols] || " ";
    } else if (side === 1) {
      for (r = 0; r < rows; r++) s += cells[r * cols + cols - 1] || " ";
    } else if (side === 2) {
      for (c = 0; c < cols; c++) s += cells[c] || " ";
    } else if (side === 3) {
      var base = (rows - 1) * cols;
      for (c = 0; c < cols; c++) s += cells[base + c] || " ";
    }
    return s;
  }

  function getAtlasCells(ed, id) {
    var RC = getRC();
    var r = ed.rooms[id];
    if (r) {
      if (r.sourceDoc && r.sourceDoc.loaded) return r.cells;
      if (r.roomOk && r.room && r.room.cells) return r.room.cells;
    }
    var cache = ed.atlas.cellsCache;
    if (Object.prototype.hasOwnProperty.call(cache, id)) {
      return cache[id];
    }
    var cells = null;
    var entry = ed.level && ed.level.roomById(id);
    if (entry && entry.roomFile) {
      var srcRel = ed.storage.replaceExt(entry.roomFile, ".txt");
      var srcTxt = ed.storage.readText(srcRel);
      if (srcTxt !== null) {
        var parsed = RC.parseRoomSource(srcTxt);
        if (parsed) {
          cells = RC.sourceCells(parsed);
        }
      }
      if (!cells) {
        var bytes = ed.storage.readBytes(entry.roomFile);
        if (bytes) {
          try {
            var rf = RC.parseRoomFile(bytes);
            if (rf && rf.cells) cells = rf.cells;
          } catch (_) {}
        }
      }
    }
    cache[id] = cells;
    return cells;
  }

  function buildAtlasChecks(ed) {
    var LS = getLS();
    var T = ed.T;
    var level = ed.level;
    var issues = [];
    var edges = [];
    var quest = [];

    if (!level) {
      ed.atlas.issues = issues;
      ed.atlas.edges = edges;
      ed.atlas.quest = quest;
      ed.atlas.builtHash = ed.levelHash;
      return;
    }

    var rows = level.maze.rows;
    for (var y = 0; y < rows.length; y++) {
      for (var x = 0; x < rows[y].length; x++) {
        var id = rows[y][x];
        if (id < 0) continue;
        var cells = getAtlasCells(ed, id);
        if (!cells) {
          issues.push({ room: id, text: T("нет файла комнаты", "missing room file") });
          continue;
        }
        for (var side = 0; side < 4; side++) {
          var nx = x + (side === 1 ? 1 : (side === 0 ? -1 : 0));
          var ny = y + (side === 3 ? 1 : (side === 2 ? -1 : 0));
          var nid = level.maze.at(nx, ny);
          var open = openingsOf(edgeOf(cells, side));
          if (nid < 0) {
            if (open.length > 0) {
              edges.push({ x: x, y: y, side: side, state: 2, open: open });
              issues.push({ room: id, text: T("проход в пустоту", "passage opens to void") });
            }
            continue;
          }
          if (side === 0 || side === 2) continue;
          var other = getAtlasCells(ed, nid);
          if (!other) continue;
          var openB = openingsOf(edgeOf(other, side === 1 ? 0 : 2));
          if (!open.length && !openB.length) continue;
          var ok = openingsEqual(open, openB);
          edges.push({ x: x, y: y, side: side, state: ok ? 0 : 1, open: open });
          if (!ok) {
            issues.push({
              room: id,
              text: T("края не совпадают с комнатой ", "passage mismatch with room ") + nid
            });
          }
        }
      }
    }

    for (var ri = 0; ri < level.rooms.length; ri++) {
      var re = level.rooms[ri];
      if (!level.maze.find(re.id)) {
        issues.push({ room: re.id, text: T("нет в $maze", "not placed in $maze") });
      }
    }

    if (level.maze.at(level.startRoomX, level.startRoomY) < 0) {
      issues.push({ room: -1, text: T("старт игрока вне лабиринта", "player start outside maze") });
    }

    // Quest item audit
    var need = Object.create(null);
    var have = Object.create(null);
    for (var qi = 0; qi < level.quest.length; qi++) {
      var qName = level.quest[qi];
      need[qName] = (need[qName] || 0) + 1;
    }
    var needKeys = Object.keys(need);
    if (needKeys.length) {
      for (var rj = 0; rj < level.rooms.length; rj++) {
        var entry = level.rooms[rj];
        var bonuses = [];
        var st = ed.rooms[entry.id];
        if (st && st.bonusDoc && st.bonusDoc.loaded) {
          bonuses = st.bonuses || [];
        } else if (entry.bonuses) {
          var bt = ed.storage.readText(entry.bonuses);
          if (bt !== null) bonuses = LS.parseBonuses(LS.parse(bt));
        }
        for (var bi = 0; bi < bonuses.length; bi++) {
          var bn = bonuses[bi].name;
          have[bn] = (have[bn] || 0) + 1;
        }
      }
      needKeys.sort();
      for (var nk = 0; nk < needKeys.length; nk++) {
        var nm = needKeys[nk];
        var hv = have[nm] || 0;
        var nd = need[nm];
        quest.push({ name: nm, need: nd, have: hv });
        if (hv < nd) {
          issues.push({
            room: -1,
            text: T("квест: ", "quest: ") + nm + " " + hv + " / " + nd
          });
        }
      }
    }

    ed.atlas.issues = issues;
    ed.atlas.edges = edges;
    ed.atlas.quest = quest;
    ed.atlas.builtHash = ed.levelHash;
  }

  /* ---------- Maze Formatting & Room Creation / Deletion ---------- */
  function mazeCellStr(id) {
    if (id < 0) return "##";
    return id < 10 ? ("0" + id) : String(id);
  }

  function newRoomPaths(ed, id) {
    var tpl = ed.level.roomById(ed.atlas.selId) || ed.level.rooms[0] || null;
    var stem = ed.title || "level";
    var roomDir = (tpl && tpl.roomFile) ? ed.storage.dirName(tpl.roomFile) : ("levels/rooms_" + stem);
    var ctrlDir = (tpl && tpl.activeItems) ? ed.storage.dirName(tpl.activeItems) : roomDir;
    var monDir = (tpl && tpl.monsters) ? ed.storage.dirName(tpl.monsters) : roomDir;
    var bonDir = (tpl && tpl.bonuses) ? ed.storage.dirName(tpl.bonuses) : roomDir;
    var num = String(id);
    while (num.length < 3) num = "0" + num;
    var join = function (d, f) { return d ? (d + "/" + f) : f; };
    return {
      room: join(roomDir, num + ".room"),
      ctrl: join(ctrlDir, num + "_ctrl.txt"),
      monsters: join(monDir, num + "_monster.txt"),
      bonuses: join(bonDir, num + "_bonus.txt")
    };
  }

  function freeRoomId(ed) {
    var id = 0;
    var i, j;
    for (i = 0; i < ed.level.rooms.length; i++) {
      if (ed.level.rooms[i].id + 1 > id) id = ed.level.rooms[i].id + 1;
    }
    for (i = 0; i < ed.level.maze.rows.length; i++) {
      for (j = 0; j < ed.level.maze.rows[i].length; j++) {
        if (ed.level.maze.rows[i][j] + 1 > id) id = ed.level.maze.rows[i][j] + 1;
      }
    }
    for (var guard = 0; guard < 1000; guard++, id++) {
      var p = newRoomPaths(ed, id);
      var srcRel = ed.storage.replaceExt(p.room, ".txt");
      if (!ed.storage.exists(p.room) && !ed.storage.exists(srcRel)) return id;
    }
    return id;
  }

  function buildMazeEdits(ed, rows, shiftX, shiftY, edits) {
    var LS = getLS();
    var text = ed.levelDoc.text;
    var nl = LS.detectLineBreak(text);
    var maze = ed.levelDoc.root.find("maze");
    if (!maze || !maze.isBlock()) return;
    var nodes = maze.findAll("row");
    var rowText = function (r) {
      var parts = [];
      for (var i = 0; i < r.length; i++) parts.push(mazeCellStr(r[i]));
      return '$row "' + parts.join(",") + '"';
    };

    var common = Math.min(rows.length, nodes.length);
    for (var i = 0; i < common; i++) {
      edits.push({ begin: nodes[i].begin, end: nodes[i].valueEnd, withText: rowText(rows[i]) });
    }
    if (rows.length > nodes.length) {
      var indent = "\t";
      var ins = "";
      var at = LS.lineStartOf(text, maze.close);
      if (nodes.length > 0) {
        var last = nodes[nodes.length - 1];
        var ls = LS.lineStartOf(text, last.begin);
        indent = text.slice(ls, last.begin);
        at = LS.lineEndOf(text, last.valueEnd);
        if (at === text.length && (!text.length || text.charAt(text.length - 1) !== "\n")) ins += nl;
      }
      for (var j = nodes.length; j < rows.length; j++) {
        ins += indent + rowText(rows[j]) + nl;
      }
      edits.push({ begin: at, end: at, withText: ins });
    }
    for (var k = rows.length; k < nodes.length; k++) {
      edits.push({
        begin: LS.lineStartOf(text, nodes[k].begin),
        end: LS.lineEndOf(text, nodes[k].valueEnd),
        withText: ""
      });
    }

    if (shiftX || shiftY) {
      var start = ed.levelDoc.root.find("player_start");
      var pos = start ? start.find("room_pos") : null;
      if (pos) {
        edits.push({
          begin: pos.begin,
          end: pos.valueEnd,
          withText: "$room_pos " + Math.max(0, ed.level.startRoomX + shiftX) + " " + Math.max(0, ed.level.startRoomY + shiftY)
        });
      }
    }
  }

  function createRoom(ed, x, y) {
    var LS = getLS();
    var RC = getRC();
    var T = ed.T;
    var roomsNode = ed.levelDoc.root.find("rooms");
    if (!roomsNode || !roomsNode.isBlock()) {
      ed.setStatus(T("В файле уровня нет блока $rooms", "Level file has no $rooms block"), true);
      return;
    }

    var rows = ed.level.maze.rows.map(function (r) { return r.slice(); });
    var shiftX = 0, shiftY = 0;
    if (x < 0) {
      for (var ri = 0; ri < rows.length; ri++) rows[ri].unshift(-1);
      shiftX = 1;
      x = 0;
    }
    if (y < 0) {
      rows.unshift([]);
      shiftY = 1;
      y = 0;
    }
    while (rows.length <= y) rows.push([]);
    var width = x + 1;
    for (var rj = 0; rj < rows.length; rj++) {
      if (rows[rj].length > width) width = rows[rj].length;
    }
    for (var rk = 0; rk < rows.length; rk++) {
      while (rows[rk].length < width) rows[rk].push(-1);
    }
    if (rows[y][x] >= 0) return;

    var id = freeRoomId(ed);
    var paths = newRoomPaths(ed, id);
    rows[y][x] = id;

    // Inherit textures and music from nearest Manhattan neighbor
    var tpl = null;
    var best = 1e9;
    for (var ry = 0; ry < rows.length; ry++) {
      for (var rx = 0; rx < rows[ry].length; rx++) {
        var rid = rows[ry][rx];
        if (rid >= 0 && rid !== id) {
          var cand = ed.level.roomById(rid);
          var dist = Math.abs(rx - x) + Math.abs(ry - y);
          if (cand && dist < best) { best = dist; tpl = cand; }
        }
      }
    }

    var text = ed.levelDoc.text;
    var nl = LS.detectLineBreak(text);
    var keyLine = function (k, v) { return v ? ("\t\t$" + k + ' "' + v + '"' + nl) : ""; };
    var block = "\t$room" + nl + "\t{" + nl + "\t\t$id " + mazeCellStr(id) + nl;
    block += keyLine("room_file", paths.room);
    block += keyLine("floor_tex", tpl ? tpl.floorTex : "");
    block += keyLine("wall_tex", tpl ? tpl.wallTex : "");
    block += keyLine("active_items", paths.ctrl);
    block += nl + '\t\t$type "light"' + nl + nl;
    block += keyLine("monsters", paths.monsters);
    block += keyLine("bonuses", paths.bonuses);
    if (tpl && tpl.music) block += nl + keyLine("music", tpl.music);
    block += "\t}" + nl;

    var edits = [];
    buildMazeEdits(ed, rows, shiftX, shiftY, edits);
    var at = LS.lineStartOf(text, roomsNode.close);
    edits.push({ begin: at, end: at, withText: block });
    ed.levelDoc.setText(LS.applyTextEdits(text, edits), true);
    ed.levelHash = "";
    ed.reparseLevel();

    // Build bordered room source with openings matching neighbor rooms
    var src = RC.createEmptyRoomSource();
    var kCols = RC.RoomGrid.kCols;
    var kRows = RC.RoomGrid.kRows;
    var grid = [];
    for (var gr = 0; gr < kRows; gr++) {
      var line = [];
      for (var gc = 0; gc < kCols; gc++) {
        line.push((gr === 0 || gc === 0 || gr === kRows - 1 || gc === kCols - 1) ? "W" : " ");
      }
      grid.push(line);
    }
    var getNeighbor = function (nx, ny) {
      var nid = ed.level.maze.at(nx, ny);
      return (nid >= 0 && nid !== id) ? getAtlasCells(ed, nid) : null;
    };
    var nCells, r, c;
    nCells = getNeighbor(x - 1, y);
    if (nCells) {
      for (r = 1; r < kRows - 1; r++) {
        if (nCells[r * kCols + (kCols - 1)] !== "W") grid[r][0] = " ";
      }
    }
    nCells = getNeighbor(x + 1, y);
    if (nCells) {
      for (r = 1; r < kRows - 1; r++) {
        if (nCells[r * kCols] !== "W") grid[r][kCols - 1] = " ";
      }
    }
    nCells = getNeighbor(x, y - 1);
    if (nCells) {
      for (c = 1; c < kCols - 1; c++) {
        if (nCells[(kRows - 1) * kCols + c] !== "W") grid[0][c] = " ";
      }
    }
    nCells = getNeighbor(x, y + 1);
    if (nCells) {
      for (c = 1; c < kCols - 1; c++) {
        if (nCells[c] !== "W") grid[kRows - 1][c] = " ";
      }
    }
    src.rows = grid.map(function (ln) { return ln.join(""); });

    var st = ed.createEmptyRoomState(id);
    var srcRel = ed.storage.replaceExt(paths.room, ".txt");
    st.sourceDoc.createEmpty(srcRel);
    st.sourceDoc.setText(RC.writeRoomSource(src), false);
    st.ctrlDoc.createEmpty(paths.ctrl);
    st.ctrlDoc.setText(nl, false);
    st.monsterDoc.createEmpty(paths.monsters);
    st.monsterDoc.setText(nl, false);
    st.bonusDoc.createEmpty(paths.bonuses);
    st.bonusDoc.setText(nl, false);
    ed.buildSyntheticRoom(st, paths.room);

    ed.rooms[id] = st;
    delete ed.atlas.cellsCache[id];
    ed.atlas.selId = id;
    ed.atlas.builtHash = "";
    if (!ed.room) ed.openRoom(id);
    ed.syncLevelDocToHost();
    ed.markDirty();
    if (ed.renderMazeMini) ed.renderMazeMini();
    ed.renderPanels();
    ed.scheduleRender();
    ed.setStatus(T("Создана комната #", "Created room #") + id, false);
  }

  function roomFilesOnStorage(ed, id) {
    var out = [];
    var entry = ed.level && ed.level.roomById(id);
    if (!entry) return out;
    var shared = function (rel) {
      for (var i = 0; i < ed.level.rooms.length; i++) {
        var o = ed.level.rooms[i];
        if (o.id !== id && (o.roomFile === rel || o.activeItems === rel || o.monsters === rel || o.bonuses === rel || o.demo === rel)) {
          return true;
        }
      }
      return false;
    };
    var add = function (rel, asSource) {
      if (!rel || shared(rel)) return;
      var p = asSource ? ed.storage.replaceExt(rel, ".txt") : rel;
      if (ed.storage.exists(p) && out.indexOf(p) === -1) out.push(p);
    };
    add(entry.roomFile, false);
    add(entry.roomFile, true);
    add(entry.activeItems, false);
    add(entry.monsters, false);
    add(entry.bonuses, false);
    add(entry.demo, false);
    return out;
  }

  function deleteRoom(ed, id, deleteFiles) {
    var LS = getLS();
    var T = ed.T;
    var entry = ed.level.roomById(id);
    var roomsNode = ed.levelDoc.root.find("rooms");
    var files = deleteFiles ? roomFilesOnStorage(ed, id) : [];

    var rows = ed.level.maze.rows.map(function (r) {
      return r.map(function (v) { return v === id ? -1 : v; });
    });
    var emptyRow = function (r) {
      for (var i = 0; i < r.length; i++) if (r[i] >= 0) return false;
      return true;
    };
    var shiftX = 0, shiftY = 0;
    while (rows.length > 1 && emptyRow(rows[rows.length - 1])) rows.pop();
    while (rows.length > 1 && emptyRow(rows[0])) { rows.shift(); shiftY--; }
    var width = 1;
    for (var r = 0; r < rows.length; r++) if (rows[r].length > width) width = rows[r].length;
    for (var r2 = 0; r2 < rows.length; r2++) while (rows[r2].length < width) rows[r2].push(-1);
    var emptyCol = function (c) {
      for (var i = 0; i < rows.length; i++) if (rows[i][c] >= 0) return false;
      return true;
    };
    while (width > 1 && emptyCol(width - 1)) {
      width--;
      for (var a = 0; a < rows.length; a++) rows[a].pop();
    }
    while (width > 1 && emptyCol(0)) {
      width--;
      for (var b = 0; b < rows.length; b++) rows[b].shift();
      shiftX--;
    }

    var edits = [];
    buildMazeEdits(ed, rows, shiftX, shiftY, edits);
    if (entry && roomsNode && entry.node < roomsNode.children.length) {
      var node = roomsNode.children[entry.node];
      var text = ed.levelDoc.text;
      var begin = node.begin;
      var ls = LS.lineStartOf(text, begin);
      if (/^[ \t]*$/.test(text.slice(ls, begin))) begin = ls;
      var end = node.isBlock() ? (node.close + 1) : node.valueEnd;
      var le = LS.lineEndOf(text, end);
      if (/^[ \t\r]*\n?$/.test(text.slice(end, le))) end = le;
      edits.push({ begin: begin, end: end, withText: "" });
    }

    ed.levelDoc.setText(LS.applyTextEdits(ed.levelDoc.text, edits), true);
    ed.levelHash = "";
    ed.reparseLevel();

    if (ed.bakeJob && ed.bakeJob.roomId === id) ed.cancelBake();
    if (ed.room && ed.room.id === id) {
      ed.room = null;
      if (ed.renderer) {
        ed.renderer.setRoom(null, "", "", false);
        ed.renderer.setDecor(null, null);
        ed.renderer.setShellEdit(null);
      }
    }
    delete ed.rooms[id];
    delete ed.atlas.cellsCache[id];
    if (ed.atlas.selId === id) ed.atlas.selId = -1;
    ed.atlas.builtHash = "";

    if (files.length) {
      for (var fi = 0; fi < files.length; fi++) {
        ed.storage.deleteRel(files[fi]);
      }
    }

    if (!ed.room) {
      var nextId = ed.level.maze.at(ed.level.startRoomX, ed.level.startRoomY);
      if (nextId < 0 && ed.level.rooms.length) nextId = ed.level.rooms[0].id;
      if (nextId >= 0) ed.openRoom(nextId);
    }

    ed.syncLevelDocToHost();
    ed.markDirty();
    if (ed.renderMazeMini) ed.renderMazeMini();
    ed.renderPanels();
    ed.scheduleRender();
    ed.setStatus(T("Комната удалена #", "Deleted room #") + id, false);
  }

  /* ---------- Canvas Layout & Drawing ---------- */
  function computeAtlasLayout(w, h, ed) {
    var RC = getRC();
    var kCols = RC.RoomGrid.kCols;
    var kRows = RC.RoomGrid.kRows;
    var mazeW = Math.max(1, ed.level ? ed.level.maze.width() : 1);
    var mazeH = Math.max(1, ed.level ? ed.level.maze.rows.length : 1);
    var minC = mazeW, maxC = -1, minR = mazeH, maxR = -1;
    if (ed.level && ed.level.maze && ed.level.maze.rows) {
      var mRows = ed.level.maze.rows;
      for (var ry = 0; ry < mRows.length; ry++) {
        for (var rx = 0; rx < mRows[ry].length; rx++) {
          if (mRows[ry][rx] >= 0) {
            if (rx < minC) minC = rx;
            if (rx > maxC) maxC = rx;
            if (ry < minR) minR = ry;
            if (ry > maxR) maxR = ry;
          }
        }
      }
    }
    if (maxC < minC) { minC = 0; maxC = mazeW - 1; minR = 0; maxR = mazeH - 1; }
    var spanW = Math.max(1, maxC - minC + 1);
    var spanH = Math.max(1, maxR - minR + 1);
    var fitCell = Math.min(
      (w - 40) / (spanW * kCols + Math.max(0, spanW - 1) * TILE_GAP),
      (h - 40) / (spanH * kRows + Math.max(0, spanH - 1) * TILE_GAP)
    );
    var cell = Math.max(0.5, fitCell * ed.atlas.zoom);
    var tileW = kCols * cell;
    var tileH = kRows * cell;
    var gap = TILE_GAP * cell;
    var spanPxW = spanW * tileW + Math.max(0, spanW - 1) * gap;
    var spanPxH = spanH * tileH + Math.max(0, spanH - 1) * gap;
    var baseX = (w - spanPxW) * 0.5 - minC * (tileW + gap) + ed.atlas.panX;
    var baseY = (h - spanPxH) * 0.5 - minR * (tileH + gap) + ed.atlas.panY;
    return {
      w: w, h: h, cell: cell, tileW: tileW, tileH: tileH, gap: gap,
      mazeW: mazeW, mazeH: mazeH, baseX: baseX, baseY: baseY,
      tileAt: function (x, y) { return [baseX + x * (tileW + gap), baseY + y * (tileH + gap)]; }
    };
  }

  function drawAtlasCanvas(canvas, ed) {
    if (!canvas || !ed.level) return null;
    if (ed.atlas.builtHash !== ed.levelHash) buildAtlasChecks(ed);

    var RC = getRC();
    var kCols = RC.RoomGrid.kCols;
    var kRows = RC.RoomGrid.kRows;
    var rect = canvas.getBoundingClientRect();
    var w = Math.max(32, Math.floor(rect.width));
    var h = Math.max(32, Math.floor(rect.height));
    var dpr = Math.min(win.devicePixelRatio || 1, 2);
    var bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }

    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#0e0f14";
    ctx.fillRect(0, 0, w, h);

    var lay = computeAtlasLayout(w, h, ed);
    var cell = lay.cell, tileW = lay.tileW, tileH = lay.tileH, gap = lay.gap;
    var rows = ed.level.maze.rows;

    for (var y = 0; y < lay.mazeH; y++) {
      var row = rows[y] || [];
      for (var x = 0; x < row.length; x++) {
        var id = row[x];
        var pos = lay.tileAt(x, y);
        var ax = pos[0], ay = pos[1];
        if (id < 0) {
          ctx.strokeStyle = "#34374b";
          ctx.lineWidth = 1;
          ctx.strokeRect(ax + 0.5, ay + 0.5, tileW - 1, tileH - 1);
          continue;
        }
        var e = ed.level.roomById(id);
        var bg = "#1d1f2b";
        if (e && e.type === "dark") bg = "#15161f";
        else if (e && e.type === "secret") bg = "#1f1a28";
        ctx.fillStyle = bg;
        ctx.fillRect(ax, ay, tileW, tileH);

        var cells = getAtlasCells(ed, id);
        if (cells) {
          ctx.fillStyle = "#4b4759";
          for (var r = 0; r < kRows; r++) {
            var base = r * kCols;
            var c = 0;
            while (c < kCols) {
              var ch = cells[base + c];
              var n = 1;
              while (c + n < kCols && cells[base + c + n] === ch) n++;
              if (ch === "W") {
                ctx.fillRect(ax + c * cell, ay + r * cell, n * cell, cell + 0.35);
              }
              c += n;
            }
          }
        }

        var isSel = id === ed.atlas.selId;
        var isHov = id === ed.atlas.hoverId;
        var isCur = ed.room && ed.room.id === id;
        ctx.strokeStyle = isSel ? "#b394ff" : (isHov ? "#9696b4" : "#3a3d52");
        ctx.lineWidth = isSel ? 2 : 1;
        ctx.strokeRect(ax + 0.5, ay + 0.5, tileW - 1, tileH - 1);

        // Room ID badge
        var lbl = String(id);
        ctx.font = "600 11px 'JetBrains Mono', monospace";
        var tw = ctx.measureText(lbl).width;
        ctx.fillStyle = "rgba(15, 16, 22, 0.86)";
        ctx.fillRect(ax + 2, ay + 2, tw + 6, 15);
        ctx.fillStyle = (e && e.type === "dark") ? "#8a90b0" : ((e && e.type === "secret") ? "#c98ae8" : "#e2c46b");
        ctx.fillText(lbl, ax + 5, ay + 13);

        // Active room indicator
        if (isCur) {
          ctx.fillStyle = "#b394ff";
          ctx.beginPath();
          ctx.arc(ax + tileW - 6, ay + 6, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }

        // Player start capsule
        if (x === ed.level.startRoomX && y === ed.level.startRoomY) {
          var px = ax + ed.level.startCol * cell;
          var py = ay + ed.level.startRow * cell;
          var pw = Math.max(4, cell * 1.2);
          var ph = Math.max(8, cell * 2.0);
          ctx.fillStyle = "rgba(74, 222, 128, 0.92)";
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(px - pw * 0.5, py - ph, pw, ph, pw * 0.45);
          else ctx.rect(px - pw * 0.5, py - ph, pw, ph);
          ctx.fill();
        }
      }
    }

    // Passage alignment edge indicators
    var edges = ed.atlas.edges || [];
    for (var ei = 0; ei < edges.length; ei++) {
      var eg = edges[ei];
      var ep = lay.tileAt(eg.x, eg.y);
      var ex = ep[0], ey = ep[1];
      ctx.fillStyle = eg.state === 0 ? "rgba(74, 222, 128, 0.55)" : (eg.state === 1 ? "#f27359" : "#f2a14e");
      var thick = eg.state === 0 ? gap : Math.max(3, gap * 0.7);
      for (var oi = 0; oi < eg.open.length; oi++) {
        var from = eg.open[oi][0], to = eg.open[oi][1];
        if (eg.side === 1) ctx.fillRect(ex + tileW, ey + from * cell, thick, (to - from + 1) * cell);
        else if (eg.side === 0) ctx.fillRect(ex - thick, ey + from * cell, thick, (to - from + 1) * cell);
        else if (eg.side === 3) ctx.fillRect(ex + from * cell, ey + tileH, (to - from + 1) * cell, thick);
        else if (eg.side === 2) ctx.fillRect(ex + from * cell, ey - thick, (to - from + 1) * cell, thick);
      }
    }

    // Hover '+' ghost slot for creating a new room
    if (ed.atlas.hoverSlot && ed.atlas.hoverId < 0) {
      var sp = lay.tileAt(ed.atlas.hoverSlot[0], ed.atlas.hoverSlot[1]);
      var sx = sp[0], sy = sp[1];
      ctx.fillStyle = "rgba(155, 109, 255, 0.14)";
      ctx.fillRect(sx, sy, tileW, tileH);
      ctx.strokeStyle = "rgba(179, 148, 255, 0.85)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sx + 0.75, sy + 0.75, tileW - 1.5, tileH - 1.5);
      var fs = Math.max(14, Math.min(44, tileH * 0.42));
      ctx.font = "600 " + Math.round(fs) + "px 'Inter', sans-serif";
      ctx.fillStyle = "#b394ff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("+", sx + tileW * 0.5, sy + tileH * 0.52);
      ctx.textAlign = "start";
      ctx.textBaseline = "alphabetic";
    }

    ed.atlas.lastLayout = lay;
    return lay;
  }

  function hitTestAtlas(ed, mx, my) {
    var lay = ed.atlas.lastLayout;
    if (!lay || !ed.level) return { id: -1, slot: null };
    var stepX = lay.tileW + lay.gap;
    var stepY = lay.tileH + lay.gap;
    var sx = Math.floor((mx - lay.baseX) / stepX);
    var sy = Math.floor((my - lay.baseY) / stepY);
    var pos = lay.tileAt(sx, sy);
    var inside = mx >= pos[0] && mx <= pos[0] + lay.tileW && my >= pos[1] && my <= pos[1] + lay.tileH;
    if (!inside) return { id: -1, slot: null };
    var id = ed.level.maze.at(sx, sy);
    if (id >= 0) return { id: id, slot: null };
    if (sx >= -1 && sy >= -1 && sx <= lay.mazeW && sy <= lay.mazeH) {
      return { id: -1, slot: [sx, sy] };
    }
    return { id: -1, slot: null };
  }

  function bindAtlasCanvas(canvas, menuEl, ed) {
    var panning = false;
    var panStartX = 0, panStartY = 0;
    var panOrigX = 0, panOrigY = 0;
    var panMoved = false;

    function hideMenu() {
      if (menuEl) menuEl.classList.add("hidden");
    }

    function localPos(ev) {
      var r = canvas.getBoundingClientRect();
      return [ev.clientX - r.left, ev.clientY - r.top];
    }

    canvas.addEventListener("pointermove", function (ev) {
      var p = localPos(ev);
      if (panning) {
        var dx = p[0] - panStartX;
        var dy = p[1] - panStartY;
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) panMoved = true;
        ed.atlas.panX = panOrigX + dx;
        ed.atlas.panY = panOrigY + dy;
        drawAtlasCanvas(canvas, ed);
        return;
      }
      var hit = hitTestAtlas(ed, p[0], p[1]);
      if (hit.id !== ed.atlas.hoverId ||
          (hit.slot && (!ed.atlas.hoverSlot || hit.slot[0] !== ed.atlas.hoverSlot[0] || hit.slot[1] !== ed.atlas.hoverSlot[1])) ||
          (!hit.slot && ed.atlas.hoverSlot)) {
        ed.atlas.hoverId = hit.id;
        ed.atlas.hoverSlot = hit.slot;
        canvas.style.cursor = (hit.id >= 0 || hit.slot) ? "pointer" : "default";
        drawAtlasCanvas(canvas, ed);
      }
    });

    canvas.addEventListener("pointerleave", function () {
      if (panning) return;
      if (ed.atlas.hoverId !== -1 || ed.atlas.hoverSlot) {
        ed.atlas.hoverId = -1;
        ed.atlas.hoverSlot = null;
        drawAtlasCanvas(canvas, ed);
      }
    });

    canvas.addEventListener("pointerdown", function (ev) {
      hideMenu();
      var p = localPos(ev);
      if (ev.button === 1 || (ev.button === 2 && hitTestAtlas(ed, p[0], p[1]).id < 0)) {
        ev.preventDefault();
        panning = true;
        panMoved = false;
        panStartX = p[0];
        panStartY = p[1];
        panOrigX = ed.atlas.panX;
        panOrigY = ed.atlas.panY;
        try { canvas.setPointerCapture(ev.pointerId); } catch (_) {}
        return;
      }
      if (ev.button === 0) {
        var hit = hitTestAtlas(ed, p[0], p[1]);
        ed.atlas.selId = hit.id;
        if (hit.slot) {
          createRoom(ed, hit.slot[0], hit.slot[1]);
        } else {
          ed.renderPanels();
          drawAtlasCanvas(canvas, ed);
        }
      }
    });

    canvas.addEventListener("pointerup", function (ev) {
      if (panning) {
        panning = false;
        try { canvas.releasePointerCapture(ev.pointerId); } catch (_) {}
      }
    });

    canvas.addEventListener("dblclick", function (ev) {
      var p = localPos(ev);
      var hit = hitTestAtlas(ed, p[0], p[1]);
      if (hit.id >= 0) {
        ed.openRoom(hit.id);
        ed.setMode("room");
      }
    });

    canvas.addEventListener("contextmenu", function (ev) {
      ev.preventDefault();
      if (panMoved) { panMoved = false; return; }
      var p = localPos(ev);
      var hit = hitTestAtlas(ed, p[0], p[1]);
      if (hit.id < 0 || !menuEl) return;
      ed.atlas.selId = hit.id;
      ed.renderPanels();
      drawAtlasCanvas(canvas, ed);
      var T = ed.T;
      menuEl.innerHTML =
        '<div class="azle-ctx-title">' + ed.esc(T("Комната #", "Room #") + hit.id) + "</div>" +
        '<button type="button" class="azle-ctx-item" data-act="open">' + ed.esc(T("Открыть в редакторе", "Open in Room Mode")) + "</button>" +
        '<button type="button" class="azle-ctx-item is-danger" data-act="delete">' + ed.esc(T("Удалить комнату…", "Delete room…")) + "</button>";
      menuEl.style.left = Math.min(canvas.clientWidth - 170, Math.max(4, p[0])) + "px";
      menuEl.style.top = Math.min(canvas.clientHeight - 90, Math.max(4, p[1])) + "px";
      menuEl.classList.remove("hidden");
      menuEl.querySelector('[data-act="open"]').onclick = function () {
        hideMenu();
        ed.openRoom(hit.id);
        ed.setMode("room");
      };
      menuEl.querySelector('[data-act="delete"]').onclick = function () {
        hideMenu();
        openDeleteModal(ed, hit.id);
      };
    });

    canvas.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      var oldZoom = ed.atlas.zoom || 1.0;
      var factor = ev.deltaY < 0 ? 1.15 : (1 / 1.15);
      var newZoom = Math.max(0.3, Math.min(10.0, oldZoom * factor));
      var ratio = newZoom / oldZoom;
      ed.atlas.zoom = newZoom;
      ed.atlas.panX *= ratio;
      ed.atlas.panY *= ratio;
      if (ev.deltaY > 0 && newZoom <= 1.0) {
        ed.atlas.panX *= 0.72;
        ed.atlas.panY *= 0.72;
        if (Math.abs(ed.atlas.panX) < 0.75) ed.atlas.panX = 0;
        if (Math.abs(ed.atlas.panY) < 0.75) ed.atlas.panY = 0;
      }
      if (ed.syncToolbarState) ed.syncToolbarState();
      drawAtlasCanvas(canvas, ed);
    }, { passive: false });
  }

  /* ---------- Delete Room Modal ---------- */
  function openDeleteModal(ed, id) {
    var host = ed.modalHost;
    if (!host) return;
    var T = ed.T;
    var startId = ed.level ? ed.level.maze.at(ed.level.startRoomX, ed.level.startRoomY) : -1;
    var files = roomFilesOnStorage(ed, id);

    var filesHtml = "";
    if (files.length) {
      filesHtml =
        '<label class="azle-chk-row">' +
          '<input type="checkbox" id="azleDelFilesChk">' +
          "<span>" + ed.esc(T("Также удалить файлы комнаты", "Also delete unshared room files")) + " (" + files.length + ")</span>" +
        "</label>" +
        '<div class="azle-del-files">' + files.map(function (f) { return "<div>" + ed.esc(f) + "</div>"; }).join("") + "</div>";
    }

    host.innerHTML =
      '<div class="azle-modal-backdrop">' +
        '<div class="azle-modal">' +
          '<div class="azle-modal-head">' + ed.esc(T("Удаление комнаты #", "Delete Room #") + id) + "</div>" +
          '<div class="azle-modal-body">' +
            "<p>" + ed.esc(T("Удалить комнату из $maze и $rooms?", "Remove this room from $maze and $rooms?")) + "</p>" +
            (startId === id ? ('<p class="azle-warn-txt">' + ed.esc(T("Внимание: это стартовая комната игрока ($player_start).", "Warning: this is the player start room ($player_start).")) + "</p>") : "") +
            filesHtml +
          "</div>" +
          '<div class="azle-modal-foot">' +
            '<button type="button" class="azce-btn" id="azleDelCancel">' + ed.esc(T("Отмена", "Cancel")) + "</button>" +
            '<button type="button" class="azce-btn is-danger" id="azleDelConfirm">' + ed.esc(T("Удалить", "Delete")) + "</button>" +
          "</div>" +
        "</div>" +
      "</div>";
    host.classList.remove("hidden");

    function close() { host.classList.add("hidden"); host.innerHTML = ""; }
    host.querySelector("#azleDelCancel").onclick = close;
    host.querySelector(".azle-modal-backdrop").onclick = function (ev) {
      if (ev.target === ev.currentTarget) close();
    };
    host.querySelector("#azleDelConfirm").onclick = function () {
      var chk = host.querySelector("#azleDelFilesChk");
      var delFiles = !!(chk && chk.checked);
      close();
      deleteRoom(ed, id, delFiles);
    };
  }

  /* ---------- Right Inspector Panel in Atlas Mode ---------- */
  function renderAtlasInspector(container, ed) {
    if (!container || !ed.level) return;
    if (ed.atlas.builtHash !== ed.levelHash) buildAtlasChecks(ed);

    var LS = getLS();
    var T = ed.T;
    var esc = ed.esc;
    var header = ed.levelDoc.root.find("header");
    var html = [];

    html.push('<div class="azle-sec-title">' + esc(T("Уровень ($header)", "Level ($header)")) + "</div>");
    if (!header) {
      html.push('<div class="azle-warn-txt">' + esc(T("Нет блока $header", "Missing $header block")) + "</div>");
    } else {
      var hStr = function (k) { var n = header.find(k); return (n && n.values.length) ? n.values[0] : ""; };
      var hNum = function (k) { return LS.formatNum(Math.round(header.num(k, 0))); };
      var bonus = header.num("bonus", 0) !== 0;

      var hTextRow = function (k) {
        return '<label class="azle-field"><span>' + esc(k) + '</span><input type="text" class="azle-inp" data-hkey="' + esc(k) + '" value="' + esc(hStr(k)) + '" spellcheck="false"></label>';
      };
      var hNumRow = function (k, max) {
        return '<label class="azle-field"><span>' + esc(k) + '</span><input type="number" class="azle-inp" data-hnum="' + esc(k) + '" min="0" max="' + max + '" step="1" value="' + esc(hNum(k)) + '"></label>';
      };
      html.push(hTextRow("level_name"));
      html.push(hTextRow("start_title"));
      html.push(hTextRow("end_title"));
      html.push(hNumRow("level_time", 3600));
      html.push(hNumRow("level_number", 99));
      html.push(hTextRow("next_level"));
      html.push(hTextRow("music"));
      html.push(hTextRow("menu_stat"));
      html.push('<label class="azle-field"><span>bonus</span><input type="checkbox" data-hbool="bonus"' + (bonus ? " checked" : "") + "></label>");
      if (bonus) {
        html.push(hNumRow("bonus_time", 3600));
        html.push(hNumRow("bonus_count", 9999));
      }
    }

    // Quest progress
    if (ed.atlas.quest.length) {
      html.push('<div class="azle-sec-title">' + esc(T("Квест ($quest_list)", "Quest ($quest_list)")) + "</div>");
      html.push('<div class="azle-quest-list">');
      for (var qi = 0; qi < ed.atlas.quest.length; qi++) {
        var q = ed.atlas.quest[qi];
        var ok = q.have >= q.need;
        html.push('<div class="azle-quest-row ' + (ok ? "is-ok" : "is-bad") + '"><span>' + esc(q.name) + "</span><strong>" + q.have + " / " + q.need + "</strong></div>");
      }
      html.push("</div>");
    }

    // Issues list
    html.push('<div class="azle-sec-title">' + esc(T("Проверка", "Checks")) + " (" + ed.atlas.issues.length + ")</div>");
    if (!ed.atlas.issues.length) {
      html.push('<div class="azle-ok-txt">' + esc(T("Ошибок стыков и квестов не найдено", "No passage or quest issues found")) + "</div>");
    } else {
      html.push('<div class="azle-issue-list">');
      for (var ii = 0; ii < ed.atlas.issues.length; ii++) {
        var iss = ed.atlas.issues[ii];
        var rTag = iss.room >= 0 ? ("#" + iss.room + " ") : "";
        html.push('<button type="button" class="azle-issue-btn" data-issue-room="' + iss.room + '">' + esc(rTag + iss.text) + "</button>");
      }
      html.push("</div>");
    }

    // Selected room properties
    var selEntry = ed.atlas.selId >= 0 ? ed.level.roomById(ed.atlas.selId) : null;
    var roomsNode = ed.levelDoc.root.find("rooms");
    if (selEntry && roomsNode && selEntry.node < roomsNode.children.length) {
      html.push('<div class="azle-divider"></div>');
      html.push(
        '<div class="azle-sec-row">' +
          '<span class="azle-sec-title">' + esc(T("Комната #", "Room #") + selEntry.id) + "</span>" +
          '<div class="azle-btn-row">' +
            '<button type="button" class="azce-btn is-primary" id="azleAtlOpenRoom">' + esc(T("Открыть", "Open")) + "</button>" +
            '<button type="button" class="azce-btn is-danger" id="azleAtlDelRoom">' + esc(T("Удалить", "Delete")) + "</button>" +
          "</div>" +
        "</div>"
      );
      html.push(
        '<label class="azle-field"><span>type</span><select class="azle-inp" id="azleAtlRoomType">' +
          '<option value="light"' + (selEntry.type === "light" ? " selected" : "") + ">light</option>" +
          '<option value="dark"' + (selEntry.type === "dark" ? " selected" : "") + ">dark</option>" +
          '<option value="secret"' + (selEntry.type === "secret" ? " selected" : "") + ">secret</option>" +
        "</select></label>"
      );
      var rKeys = [
        ["floor_tex", selEntry.floorTex, "tex"],
        ["wall_tex", selEntry.wallTex, "tex"],
        ["music", selEntry.music, ""],
        ["room_file", selEntry.roomFile, ""],
        ["active_items", selEntry.activeItems, ""],
        ["monsters", selEntry.monsters, ""],
        ["bonuses", selEntry.bonuses, ""],
        ["demo", selEntry.demo, ""]
      ];
      for (var rk = 0; rk < rKeys.length; rk++) {
        var listAttr = rKeys[rk][2] === "tex" ? ' list="azleTexList"' : "";
        html.push(
          '<label class="azle-field"><span>' + esc(rKeys[rk][0]) + "</span>" +
          '<input type="text" class="azle-inp" data-rkey="' + esc(rKeys[rk][0]) + '" value="' + esc(rKeys[rk][1]) + '" spellcheck="false"' + listAttr + "></label>"
        );
      }
    }

    container.innerHTML = html.join("");

    // Bind header inputs
    if (header) {
      container.querySelectorAll("[data-hkey]").forEach(function (inp) {
        inp.addEventListener("change", function () {
          var k = inp.getAttribute("data-hkey");
          var hNode = ed.levelDoc.root.find("header");
          if (!hNode) return;
          var oldN = hNode.find(k);
          var rawVal = inp.value;
          var formatted = (oldN && !oldN.quoted) ? rawVal : LS.quote(rawVal);
          if (ed.levelDoc.editBlock(hNode, [[k, formatted]])) {
            ed.levelHash = 0;
            ed.reparseLevel();
            ed.syncLevelDocToHost();
            ed.markDirty();
            ed.renderPanels();
          }
        });
      });
      container.querySelectorAll("[data-hnum]").forEach(function (inp) {
        inp.addEventListener("change", function () {
          var k = inp.getAttribute("data-hnum");
          var hNode = ed.levelDoc.root.find("header");
          if (!hNode) return;
          var v = Math.round(parseFloat(inp.value) || 0);
          if (ed.levelDoc.editBlock(hNode, [[k, LS.formatNum(v)]])) {
            ed.levelHash = 0;
            ed.reparseLevel();
            ed.syncLevelDocToHost();
            ed.markDirty();
          }
        });
      });
      var hBool = container.querySelector('[data-hbool="bonus"]');
      if (hBool) {
        hBool.addEventListener("change", function () {
          var hNode = ed.levelDoc.root.find("header");
          if (!hNode) return;
          if (ed.levelDoc.editBlock(hNode, [["bonus", hBool.checked ? "1" : "0"]])) {
            ed.levelHash = 0;
            ed.reparseLevel();
            ed.syncLevelDocToHost();
            ed.markDirty();
            renderAtlasInspector(container, ed);
          }
        });
      }
    }

    // Bind issue jump buttons
    container.querySelectorAll("[data-issue-room]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var rid = parseInt(btn.getAttribute("data-issue-room"), 10);
        if (rid >= 0) {
          ed.atlas.selId = rid;
          ed.renderPanels();
          ed.scheduleRender();
        }
      });
    });

    // Bind selected room controls
    if (selEntry) {
      var bOpen = container.querySelector("#azleAtlOpenRoom");
      if (bOpen) bOpen.onclick = function () { ed.openRoom(selEntry.id); ed.setMode("room"); };
      var bDel = container.querySelector("#azleAtlDelRoom");
      if (bDel) bDel.onclick = function () { openDeleteModal(ed, selEntry.id); };

      var selType = container.querySelector("#azleAtlRoomType");
      if (selType) {
        selType.addEventListener("change", function () {
          var rn = ed.levelDoc.root.find("rooms");
          var eCur = ed.level.roomById(selEntry.id);
          if (!rn || !eCur || eCur.node >= rn.children.length) return;
          if (ed.levelDoc.editBlock(rn.children[eCur.node], [["type", LS.quote(selType.value)]])) {
            ed.levelHash = 0;
            ed.reparseLevel();
            if (ed.room && ed.room.id === selEntry.id) ed.refreshRendererRoom();
            ed.syncLevelDocToHost();
            ed.markDirty();
            ed.scheduleRender();
          }
        });
      }

      container.querySelectorAll("[data-rkey]").forEach(function (inp) {
        inp.addEventListener("change", function () {
          var k = inp.getAttribute("data-rkey");
          var rn = ed.levelDoc.root.find("rooms");
          var eCur = ed.level.roomById(selEntry.id);
          if (!rn || !eCur || eCur.node >= rn.children.length) return;
          if (ed.levelDoc.editBlock(rn.children[eCur.node], [[k, LS.quote(inp.value.trim())]])) {
            ed.levelHash = 0;
            delete ed.atlas.cellsCache[selEntry.id];
            ed.atlas.builtHash = 0;
            ed.reparseLevel();
            if (ed.room && ed.room.id === selEntry.id) ed.refreshRendererRoom();
            ed.syncLevelDocToHost();
            ed.markDirty();
            ed.renderPanels();
            ed.scheduleRender();
          }
        });
      });
    }
  }

  return {
    openingsOf: openingsOf,
    getAtlasCells: getAtlasCells,
    buildAtlasChecks: buildAtlasChecks,
    createRoom: createRoom,
    deleteRoom: deleteRoom,
    openDeleteModal: openDeleteModal,
    drawAtlasCanvas: drawAtlasCanvas,
    bindAtlasCanvas: bindAtlasCanvas,
    renderAtlasInspector: renderAtlasInspector
  };
});
