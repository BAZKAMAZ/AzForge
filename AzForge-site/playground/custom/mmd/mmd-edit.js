/* AzForge Studio — 3D Model Workshop Editor Controller (Geometry, Gizmo, Frames, Clips, OBJ/GLB Import) */
(function (win) {
  "use strict";

  var MAX_UNDO = 30;

  function T(ru, en) {
    return (win.AF && typeof win.AF.t === "function") ? win.AF.t(ru, en) : en;
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function fmtNum(v, dec) {
    return isFinite(v) ? Number(v).toFixed(dec != null ? dec : 4) : "0";
  }

  function getClipboard() {
    if (!win._azMmdClipboard) {
      win._azMmdClipboard = { pose: null, frames: null, numVerts: 0 };
    }
    return win._azMmdClipboard;
  }

  function cloneClips(clips) {
    return (clips || []).map(function (c) {
      return {
        index: c.index,
        name: c.name,
        origName: c.origName || c.name,
        hasRange: !!c.hasRange,
        rangeStart: c.rangeStart,
        rangeEnd: c.rangeEnd,
        reverse: !!c.reverse,
        fps: c.fps,
        loop: !!c.loop,
        lerp: !!c.lerp,
        startframe: c.startframe,
        canBreak: !!c.canBreak,
        follow: c.follow || "",
        startSound: c.startSound ? { sound: c.startSound.sound, type: c.startSound.type, stopOnChange: !!c.startSound.stopOnChange } : null,
        loopSound: c.loopSound ? { sound: c.loopSound.sound, type: c.loopSound.type } : null,
        frameSounds: (c.frameSounds || []).map(function (fs) {
          return { frame: fs.frame, sound: fs.sound, type: fs.type, reverse: !!fs.reverse };
        }),
        srcBegin: c.srcBegin,
        srcEnd: c.srcEnd,
        bodyBegin: c.bodyBegin,
        bodyEnd: c.bodyEnd
      };
    });
  }

  function smartPartName(part, idx) {
    if (!part) return "Part " + (idx + 1);
    if (part.name && !/^Part \d+$/.test(part.name)) return part.name;
    var ry = part.relY != null ? part.relY : 0.5;
    var rx = part.relX != null ? part.relX : 0.5;
    var vert = ry > 0.66 ? T("Верх", "Top") : (ry < 0.33 ? T("Низ", "Bottom") : T("Середина", "Middle"));
    var horz = rx > 0.62 ? T(" слева", " left") : (rx < 0.38 ? T(" справа", " right") : "");
    return vert + horz + " #" + (idx + 1);
  }

  function createController(host) {
    var codec = win.AzMmdCodec;
    var model = host.model;
    var st = host.st;
    var editable = !!(model && model.format === "mmd");

    var es = {
      selection: [],          // sorted unique vertex indices
      selectKind: "parts",    // parts | verts
      gizmoMode: "move",      // move | rotate | scale
      gizmoHoverAxis: -1,
      gizmoActiveAxis: -1,
      snapEnabled: false,
      snapStep: 0.005,
      applyAllFrames: false,
      partFilter: "",
      groupShift: [0, 0, 0],
      groupScale: [1, 1, 1],
      groupRot: [0, 0, 0],
      clipEditIndex: -1,
      newAnimFrames: 8,
      tweenA: 1,
      tweenB: model && model.numFrames > 1 ? Math.min(2, model.numFrames) : 1,
      tweenCount: 4,
      pasteFrom: 1,
      pasteTo: model ? Math.max(1, model.numFrames) : 1,
      dirtyModel: false,
      dirtyAnim: false,
      undo: [],
      redo: []
    };

    var adjacency = null;
    var adjSig = "";
    var txSession = null;

    function resetGroupTxInputs() {
      es.groupShift = [0, 0, 0];
      es.groupScale = [1, 1, 1];
      es.groupRot = [0, 0, 0];
    }

    function finalizeTxSession(container, keepKind) {
      if (txSession) {
        codec.recomputeModelBounds(model);
        txSession = null;
      }
      if (keepKind !== "move") es.groupShift = [0, 0, 0];
      if (keepKind !== "scale") es.groupScale = [1, 1, 1];
      if (keepKind !== "rotate") es.groupRot = [0, 0, 0];
      if (container) {
        if (keepKind !== "move") {
          var dxE = container.querySelector("#azmeDx"), dyE = container.querySelector("#azmeDy"), dzE = container.querySelector("#azmeDz");
          if (dxE) dxE.value = "0"; if (dyE) dyE.value = "0"; if (dzE) dzE.value = "0";
        }
        if (keepKind !== "scale") {
          var sxE = container.querySelector("#azmeSx"), syE = container.querySelector("#azmeSy"), szE = container.querySelector("#azmeSz");
          if (sxE) sxE.value = "1"; if (syE) syE.value = "1"; if (szE) szE.value = "1";
        }
        if (keepKind !== "rotate") {
          var rxE = container.querySelector("#azmeRx"), ryE = container.querySelector("#azmeRy"), rzE = container.querySelector("#azmeRz");
          if (rxE) rxE.value = "0"; if (ryE) ryE.value = "0"; if (rzE) rzE.value = "0";
        }
      }
    }

    function popUnusedUndo() {
      if (es.undo.length) es.undo.pop();
    }

    function ensureAdjacency() {
      if (!model || !model.frames.length) return [];
      var sig = model.numVerts + ":" + model.numIndices;
      if (!adjacency || adjSig !== sig) {
        adjacency = codec.buildAdjacency(model.numVerts, model.frames[0].indices);
        adjSig = sig;
      }
      return adjacency;
    }

    function curFrame0() {
      if (!model || !model.frames.length) return 0;
      return Math.max(0, Math.min(model.frames.length - 1, Math.round(st.frameFloat) - 1));
    }

    function pushUndo() {
      if (!editable) return;
      es.undo.push({
        modelSnap: codec.cloneMmdSnapshot(model),
        clipsSnap: cloneClips(st.clips),
        frameFloat: st.frameFloat,
        activeClip: st.activeClip,
        selection: es.selection.slice(),
        dirtyModel: es.dirtyModel,
        dirtyAnim: es.dirtyAnim
      });
      if (es.undo.length > MAX_UNDO) es.undo.shift();
      es.redo.length = 0;
    }

    function applySnapshot(snap) {
      txSession = null;
      resetGroupTxInputs();
      codec.restoreMmdSnapshot(model, snap.modelSnap);
      st.clips = cloneClips(snap.clipsSnap);
      st.frameFloat = Math.max(1, Math.min(model.numFrames, snap.frameFloat || 1));
      st.activeClip = snap.activeClip < st.clips.length ? snap.activeClip : -1;
      es.selection = snap.selection.filter(function (v) { return v >= 0 && v < model.numVerts; });
      es.dirtyModel = !!snap.dirtyModel;
      es.dirtyAnim = !!snap.dirtyAnim;
      st.visibleParts = model.parts.map(function () { return true; });
      adjSig = "";
      var ren = host.getRenderer();
      if (ren) ren.invalidateGeometry(true);
      host.onModelMutated(true);
    }

    function undo() {
      if (!editable || !es.undo.length) return false;
      es.redo.push({
        modelSnap: codec.cloneMmdSnapshot(model),
        clipsSnap: cloneClips(st.clips),
        frameFloat: st.frameFloat,
        activeClip: st.activeClip,
        selection: es.selection.slice(),
        dirtyModel: es.dirtyModel,
        dirtyAnim: es.dirtyAnim
      });
      applySnapshot(es.undo.pop());
      return true;
    }

    function redo() {
      if (!editable || !es.redo.length) return false;
      es.undo.push({
        modelSnap: codec.cloneMmdSnapshot(model),
        clipsSnap: cloneClips(st.clips),
        frameFloat: st.frameFloat,
        activeClip: st.activeClip,
        selection: es.selection.slice(),
        dirtyModel: es.dirtyModel,
        dirtyAnim: es.dirtyAnim
      });
      applySnapshot(es.redo.pop());
      return true;
    }

    function markModelDirty(rebuildParts) {
      es.dirtyModel = true;
      if (rebuildParts) {
        codec.rebuildModelParts(model);
        st.visibleParts = model.parts.map(function () { return true; });
        adjSig = "";
      }
      var ren = host.getRenderer();
      if (ren) ren.invalidateGeometry(!!rebuildParts);
      host.onModelMutated(!!rebuildParts);
    }

    function markAnimDirty() {
      es.dirtyAnim = true;
      host.onAnimMutated();
    }

    function setSelection(arr) {
      finalizeTxSession(null, "");
      var seen = Object.create(null);
      var out = [];
      for (var i = 0; i < arr.length; i++) {
        var v = arr[i] | 0;
        if (v >= 0 && v < model.numVerts && !seen[v]) {
          seen[v] = 1;
          out.push(v);
        }
      }
      out.sort(function (a, b) { return a - b; });
      es.selection = out;
      host.onSelectionChanged();
    }

    function selectPart(partIdx, additive) {
      if (!model || !model.parts[partIdx]) return;
      var pv = model.parts[partIdx].verts;
      if (!pv || !pv.length) return;
      if (!additive) {
        setSelection(Array.prototype.slice.call(pv));
        return;
      }
      var map = Object.create(null);
      for (var i = 0; i < es.selection.length; i++) map[es.selection[i]] = 1;
      var allIn = true;
      for (var j = 0; j < pv.length; j++) if (!map[pv[j]]) { allIn = false; break; }
      if (allIn) {
        for (var k = 0; k < pv.length; k++) delete map[pv[k]];
      } else {
        for (var k2 = 0; k2 < pv.length; k2++) map[pv[k2]] = 1;
      }
      setSelection(Object.keys(map).map(Number));
    }

    function toggleVertex(vi, additive) {
      if (vi < 0 || vi >= model.numVerts) return;
      if (!additive) { setSelection([vi]); return; }
      var idx = es.selection.indexOf(vi);
      var next = es.selection.slice();
      if (idx >= 0) next.splice(idx, 1);
      else next.push(vi);
      setSelection(next);
    }

    function getSelectionCenter() {
      if (!editable || !es.selection.length || !model.frames.length) return null;
      return codec.computeSelectionCenter(model.frames[curFrame0()].verts, es.selection);
    }

    function getOverlayOptions() {
      var isModelMode = editable && st.workMode === "model";
      return {
        editMode: isModelMode,
        selectKind: es.selectKind,
        selectedVerts: isModelMode ? es.selection : null,
        gizmoMode: es.gizmoMode,
        gizmoCenter: isModelMode ? getSelectionCenter() : null,
        gizmoHoverAxis: isModelMode ? es.gizmoHoverAxis : -1,
        gizmoActiveAxis: isModelMode ? es.gizmoActiveAxis : -1
      };
    }

    /* ---------- 3D Viewport Gizmo Drag & Click Picking ---------- */
    var drag = {
      active: false,
      kind: "", // gizmo | clickCandidate
      axis: -1,
      startX: 0,
      startY: 0,
      moved: false,
      additive: false,
      metrics: null,
      center: null,
      origFrames: null,
      fStart: 0,
      fEnd: 0
    };

    function onCanvasHover(cssX, cssY) {
      if (!editable || st.workMode !== "model" || drag.active) return false;
      var ren = host.getRenderer();
      var center = getSelectionCenter();
      var nextAxis = (ren && center) ? ren.pickGizmoAxis(cssX, cssY, center, es.gizmoMode) : -1;
      if (nextAxis !== es.gizmoHoverAxis) {
        es.gizmoHoverAxis = nextAxis;
        host.pushRendererOptions();
        host.requestDraw();
      }
      return nextAxis >= 0;
    }

    function onCanvasPointerDown(ev, cssX, cssY) {
      if (!editable || st.workMode !== "model" || ev.button !== 0 || ev.altKey) {
        return false;
      }
      var ren = host.getRenderer();
      if (!ren) return false;
      if (!ev.shiftKey) {
        var center = getSelectionCenter();
        var axis = center ? ren.pickGizmoAxis(cssX, cssY, center, es.gizmoMode) : -1;
        if (axis >= 0) {
          finalizeTxSession(null, "");
          pushUndo();
          var f0 = curFrame0();
          var fStart = es.applyAllFrames ? 0 : f0;
          var fEnd = es.applyAllFrames ? model.frames.length - 1 : f0;
          var orig = [];
          for (var f = fStart; f <= fEnd; f++) orig.push(new Float32Array(model.frames[f].verts));
          drag.active = true;
          drag.kind = "gizmo";
          drag.axis = axis;
          drag.startX = cssX;
          drag.startY = cssY;
          drag.moved = false;
          drag.center = center.slice();
          drag.metrics = ren.getAxisScreenMetrics(center, axis);
          drag.origFrames = orig;
          drag.fStart = fStart;
          drag.fEnd = fEnd;
          es.gizmoActiveAxis = axis;
          host.pushRendererOptions();
          host.requestDraw();
          return true; // consumed — do NOT orbit camera!
        }
      }
      // Track click vs orbit/pan drag: pick on clean click (Ctrl or Shift = additive)
      drag.active = true;
      drag.kind = "clickCandidate";
      drag.startX = cssX;
      drag.startY = cssY;
      drag.moved = false;
      drag.additive = !!(ev.ctrlKey || ev.metaKey || ev.shiftKey);
      return false;
    }

    function onCanvasPointerMove(ev, cssX, cssY) {
      if (!drag.active) return false;
      var dx = cssX - drag.startX;
      var dy = cssY - drag.startY;
      if (Math.hypot(dx, dy) > 4) drag.moved = true;

      if (drag.kind !== "gizmo") return false;

      var ren = host.getRenderer();
      var met = drag.metrics;
      var projPx = dx * met.ux + dy * met.uy;
      var delta = projPx * met.unitsPerPx;
      var ax = drag.axis;
      var sel = es.selection;

      if (es.gizmoMode === "move") {
        var step = es.snapEnabled ? es.snapStep : 0;
        var d0 = ax === 0 ? delta : 0;
        var d1 = ax === 1 ? delta : 0;
        var d2 = ax === 2 ? delta : 0;
        for (var f = drag.fStart; f <= drag.fEnd; f++) {
          var src = drag.origFrames[f - drag.fStart];
          var dst = model.frames[f].verts;
          dst.set(src);
          for (var i = 0; i < sel.length; i++) {
            var o = sel[i] * 8;
            var nx = dst[o] + d0, ny = dst[o + 1] + d1, nz = dst[o + 2] + d2;
            if (step > 0) {
              if (ax === 0) nx = Math.round(nx / step) * step;
              if (ax === 1) ny = Math.round(ny / step) * step;
              if (ax === 2) nz = Math.round(nz / step) * step;
            }
            dst[o] = nx; dst[o + 1] = ny; dst[o + 2] = nz;
          }
        }
      } else if (es.gizmoMode === "scale") {
        var scaleFac = Math.max(0.05, Math.min(20, 1 + projPx * 0.008));
        var s0 = ax === 0 ? scaleFac : 1;
        var s1 = ax === 1 ? scaleFac : 1;
        var s2 = ax === 2 ? scaleFac : 1;
        for (var fs = drag.fStart; fs <= drag.fEnd; fs++) {
          var srcS = drag.origFrames[fs - drag.fStart];
          var dstS = model.frames[fs].verts;
          dstS.set(srcS);
          var c = codec.computeSelectionCenter(srcS, sel);
          for (var j = 0; j < sel.length; j++) {
            var os = sel[j] * 8;
            dstS[os]     = c[0] + (srcS[os]     - c[0]) * s0;
            dstS[os + 1] = c[1] + (srcS[os + 1] - c[1]) * s1;
            dstS[os + 2] = c[2] + (srcS[os + 2] - c[2]) * s2;
          }
        }
      } else if (es.gizmoMode === "rotate") {
        var deg = (dx - dy) * 0.65;
        if (es.snapEnabled) deg = Math.round(deg / 5) * 5;
        for (var fr = drag.fStart; fr <= drag.fEnd; fr++) {
          model.frames[fr].verts.set(drag.origFrames[fr - drag.fStart]);
        }
        codec.rotateVertices(
          model, curFrame0(), sel,
          ax === 0 ? deg : 0,
          ax === 1 ? deg : 0,
          ax === 2 ? deg : 0,
          es.applyAllFrames
        );
      }

      if (ren) ren.invalidateGeometry(false);
      es.dirtyModel = true;
      host.pushRendererOptions();
      host.requestDraw();
      return true;
    }

    function onCanvasPointerUp(ev, cssX, cssY) {
      if (!drag.active) return false;
      var kind = drag.kind;
      var moved = drag.moved;
      var additive = drag.additive;
      drag.active = false;
      drag.kind = "";
      drag.origFrames = null;

      if (kind === "gizmo") {
        es.gizmoActiveAxis = -1;
        if (!moved && es.undo.length) {
          // Click without drag: pop unused undo snapshot
          es.undo.pop();
        } else {
          codec.recomputeModelBounds(model);
          markModelDirty(false);
        }
        host.pushRendererOptions();
        host.requestDraw();
        return true;
      }

      if (kind === "clickCandidate" && !moved && editable && st.workMode === "model") {
        var ren = host.getRenderer();
        if (!ren) return false;
        var f0 = curFrame0();
        if (es.selectKind === "verts") {
          var vi = ren.pickVertex(cssX, cssY, f0, st.visibleParts);
          if (vi >= 0) toggleVertex(vi, additive);
          else if (!additive) setSelection([]);
        } else {
          var hit = ren.pickTriangle(cssX, cssY, f0, st.visibleParts);
          if (hit && hit.partIdx >= 0) {
            selectPart(hit.partIdx, additive);
          } else {
            var isoVi = ren.pickVertex(cssX, cssY, f0, st.visibleParts);
            var adjNow = isoVi >= 0 ? ensureAdjacency() : null;
            if (isoVi >= 0 && (!adjNow[isoVi] || adjNow[isoVi].length === 0)) toggleVertex(isoVi, additive);
            else if (!additive) setSelection([]);
          }
        }
      }
      return false;
    }

    /* ---------- Frame & Clip Operations ---------- */
    function addFrameAfter(copyCurrent) {
      if (!editable) return;
      pushUndo();
      var f0 = curFrame0();
      var f1 = f0 + 1;
      var nextIdx0 = codec.insertFrameAfter(model, f0, copyCurrent);
      if (nextIdx0 < 0) return;
      if (codec.shiftClipsForInsert(st.clips, f1, 1)) es.dirtyAnim = true;
      if (st.activeClip >= 0 && st.activeClip < st.clips.length) {
        var cl = st.clips[st.activeClip];
        if (cl.hasRange && f1 === Math.max(cl.rangeStart, cl.rangeEnd)) {
          if (cl.rangeEnd >= cl.rangeStart) cl.rangeEnd++;
          else cl.rangeStart++;
          es.dirtyAnim = true;
        }
      }
      st.frameFloat = nextIdx0 + 1;
      st.playing = false;
      markModelDirty(false);
    }

    function deleteCurrentFrame() {
      if (!editable || model.numFrames <= 2) return;
      var f0 = curFrame0();
      if (f0 <= 0) return;
      pushUndo();
      var f1 = f0 + 1;
      if (!codec.deleteFrameAt(model, f0)) return;
      if (codec.shiftClipsForDelete(st.clips, f1)) es.dirtyAnim = true;
      st.frameFloat = Math.min(model.numFrames, f1);
      st.playing = false;
      markModelDirty(false);
    }

    function runTween() {
      if (!editable || model.numFrames < 2) return;
      var a1 = Math.max(1, Math.min(model.numFrames, es.tweenA | 0));
      var b1 = Math.max(1, Math.min(model.numFrames, es.tweenB | 0));
      var cnt = Math.max(1, Math.min(120, es.tweenCount | 0));
      if (a1 === b1) {
        host.notify(T("Твининг", "Tween"), T("Выбери два разных кадра A и B", "Pick two different frames A and B"), "warn");
        return;
      }
      pushUndo();
      var added = codec.generateTweenFrames(model, a1 - 1, b1 - 1, cnt);
      if (!added) return;
      if (b1 > a1) es.tweenB = b1 + added;
      if (codec.shiftClipsForInsert(st.clips, a1, added)) es.dirtyAnim = true;
      st.frameFloat = a1 + 1;
      st.playing = false;
      markModelDirty(false);
      host.notify(T("Твининг", "Tween"), T("Добавлено кадров: ", "Inserted frames: ") + added, "ok");
    }

    function addClip() {
      if (!editable) return;
      pushUndo();
      var f1 = curFrame0() + 1;
      var c = {
        index: st.clips.length,
        name: "clip_" + (st.clips.length + 1),
        origName: "__new_" + Date.now() + "_" + st.clips.length,
        hasRange: true,
        rangeStart: f1,
        rangeEnd: Math.min(model.numFrames, f1 + 1),
        reverse: false,
        fps: 10,
        loop: true,
        lerp: true,
        startframe: null,
        canBreak: false,
        follow: "",
        startSound: null,
        loopSound: null,
        frameSounds: []
      };
      st.clips.push(c);
      st.activeClip = st.clips.length - 1;
      es.clipEditIndex = st.activeClip;
      markAnimDirty();
    }

    function createNewAnimation() {
      if (!editable) return;
      var cnt = Math.max(1, Math.min(120, es.newAnimFrames | 0));
      pushUndo();
      var firstNew1 = model.numFrames + 1;
      var src = model.frames[curFrame0()];
      for (var i = 0; i < cnt; i++) {
        model.frames.push({ verts: new Float32Array(src.verts), indices: new Uint16Array(src.indices), colors: null });
      }
      model.numFrames = model.frames.length;
      model.declaredFrames = model.frames.length;
      codec.recomputeModelBounds(model);
      st.clips.push({
        index: st.clips.length,
        name: "new_anim_" + (st.clips.length + 1),
        origName: "__new_" + Date.now() + "_" + st.clips.length,
        hasRange: true,
        rangeStart: firstNew1,
        rangeEnd: firstNew1 + cnt - 1,
        reverse: false,
        fps: 10,
        loop: true,
        lerp: true,
        startframe: null,
        canBreak: false,
        follow: "",
        startSound: null,
        loopSound: null,
        frameSounds: []
      });
      st.activeClip = st.clips.length - 1;
      es.clipEditIndex = st.activeClip;
      st.frameFloat = firstNew1;
      st.playing = false;
      es.dirtyAnim = true;
      markModelDirty(false);
    }

    function deleteClip(idx) {
      if (!editable || idx < 0 || idx >= st.clips.length) return;
      pushUndo();
      st.clips.splice(idx, 1);
      if (st.activeClip >= st.clips.length) st.activeClip = st.clips.length - 1;
      if (es.clipEditIndex === idx) es.clipEditIndex = -1;
      else if (es.clipEditIndex > idx) es.clipEditIndex--;
      markAnimDirty();
    }

    function import3dFile(file) {
      if (!editable || !file) return;
      var name = file.name || "";
      var isGlb = /\.glb$/i.test(name);
      var isObj = /\.obj$/i.test(name);
      if (!isObj && !isGlb) {
        host.notify(T("Импорт 3D", "3D Import"), T("Поддерживаются .obj и .glb", "Only .obj and .glb are supported"), "warn");
        return;
      }
      var p = isObj
        ? file.text().then(function (txt) { return codec.parseObjToMmd(txt, { name: name }); })
        : file.arrayBuffer().then(function (ab) { return codec.parseGlbToMmd(new Uint8Array(ab), { name: name }); });

      p.then(function (imported) {
        pushUndo();
        var importedFrame = imported.frames[0];
        if (imported.numVerts === model.numVerts && imported.numIndices === model.numIndices && model.numFrames > 1) {
          // Matching topology on animated model: update current frame pose
          model.frames[curFrame0()].verts = new Float32Array(importedFrame.verts);
          codec.recomputeModelBounds(model);
          markModelDirty(false);
          host.notify(T("Импорт позы", "Pose imported"), name + " → " + T("кадр ", "frame ") + (curFrame0() + 1), "ok");
        } else {
          // Replace model geometry (preserve original header version/magic)
          model.frames = [{ verts: new Float32Array(importedFrame.verts), indices: new Uint16Array(importedFrame.indices), colors: null }];
          model.numFrames = 1;
          model.declaredFrames = 1;
          model.numVerts = imported.numVerts;
          model.numIndices = imported.numIndices;
          model.numTris = imported.numTris;
          model.sameIndicesAcrossFrames = true;
          st.frameFloat = 1;
          st.playing = false;
          st.activeClip = -1;
          es.selection = [];
          markModelDirty(true);
          var ren = host.getRenderer();
          if (ren) ren.fitCamera("iso");
          host.notify(T("Импорт 3D", "3D Imported"), name + " (" + imported.numVerts + " v, " + imported.numTris + " △)", "ok");
        }
      }).catch(function (err) {
        host.notify(T("Ошибка импорта", "Import error"), String((err && err.message) || err), "err");
      });
    }

    /* ---------- Panel Renderers ---------- */
    function renderModelLeftPanel(container) {
      if (!container || !editable) return;
      var q = es.partFilter.trim();
      var hashNum = q.charAt(0) === "#" ? parseInt(q.slice(1), 10) : NaN;
      var qLow = q.charAt(0) === "#" ? "" : q.toLowerCase();

      var selMap = Object.create(null);
      for (var s = 0; s < es.selection.length; s++) selMap[es.selection[s]] = 1;

      var hashHtml = "";
      if (q.charAt(0) === "#") {
        if (!isNaN(hashNum) && hashNum >= 0 && hashNum < model.numVerts) {
          hashHtml = '<div class="azmv-hash-bar"><button type="button" class="azce-btn is-primary" id="azmePickHash">' +
            escHtml(T("Выбрать вершину #", "Select vertex #") + hashNum) + "</button></div>";
        } else {
          hashHtml = '<div class="azmv-hash-bar"><span class="azce-cell-hint">' +
            escHtml(T("Вершины 0..", "Vertices 0..") + Math.max(0, model.numVerts - 1)) + "</span></div>";
        }
      }

      var rows = model.parts.map(function (pt, idx) {
        var title = smartPartName(pt, idx);
        if (qLow && title.toLowerCase().indexOf(qLow) === -1) return "";
        var vis = st.visibleParts[idx] !== false;
        var isSel = !!(pt.verts && pt.verts.length);
        if (isSel) {
          for (var k = 0; k < pt.verts.length; k++) if (!selMap[pt.verts[k]]) { isSel = false; break; }
        }
        return (
          '<div class="azmv-part-row' + (vis ? "" : " is-hidden") + (isSel ? " is-selected" : "") + '" data-epart="' + idx + '">' +
            '<button type="button" class="azmv-part-eye" data-eeye="' + idx + '" title="' + escHtml(vis ? T("Скрыть", "Hide") : T("Показать", "Show")) + '">' +
              host.icon(vis ? "eye" : "eyeOff", 13) +
            "</button>" +
            '<span class="azmv-part-name" title="' + escHtml(title) + '">' + escHtml(title) + "</span>" +
            '<span class="azmv-part-meta">' + pt.vertCount + " v</span>" +
            '<button type="button" class="azmv-part-solo" data-esolo="' + idx + '" title="' + escHtml(T("Только эта часть", "Solo part")) + '">S</button>' +
          "</div>"
        );
      }).join("");

      var hasSel = es.selection.length > 0;
      container.innerHTML =
        '<div class="azmv-search-wrap">' +
          '<input type="search" id="azmePartFilter" class="azce-input" placeholder="' + escHtml(T("Часть или #вершина...", "Part or #vertex...")) + '" value="' + escHtml(es.partFilter) + '">' +
        "</div>" +
        hashHtml +
        '<div class="azce-scroll azmv-rail-list" id="azmePartList">' + rows + "</div>" +
        '<div class="azme-sel-box">' +
          '<div class="azmv-row-between" style="margin-top:0;margin-bottom:5px">' +
            '<span class="azce-section-title">' + escHtml(T("Выделение", "Selection")) + "</span>" +
            '<span class="azmv-cnt">' + es.selection.length + " / " + model.numVerts + "</span>" +
          "</div>" +
          '<div class="azme-btn-grid">' +
            '<button type="button" class="azce-btn" id="azmeSelGrow"' + (hasSel ? "" : " disabled") + '>' + escHtml(T("Расширить", "Grow")) + "</button>" +
            '<button type="button" class="azce-btn" id="azmeSelMirror"' + (hasSel ? "" : " disabled") + '>' + escHtml(T("Зеркало X", "Mirror X")) + "</button>" +
            '<button type="button" class="azce-btn" id="azmeSelInv">' + escHtml(T("Инверт.", "Invert")) + "</button>" +
            '<button type="button" class="azce-btn" id="azmeSelAll">' + escHtml(T("Все", "All")) + "</button>" +
            '<button type="button" class="azce-btn" id="azmeSelClear"' + (hasSel ? "" : " disabled") + '>' + escHtml(T("Снять", "Clear")) + "</button>" +
            '<button type="button" class="azce-btn" id="azmeShowAll">' + escHtml(T("Показ. все", "Show all")) + "</button>" +
          "</div>" +
        "</div>";

      var fInp = container.querySelector("#azmePartFilter");
      if (fInp) {
        fInp.addEventListener("input", function () {
          es.partFilter = fInp.value || "";
          var pos = fInp.selectionStart;
          renderModelLeftPanel(container);
          var nInp = container.querySelector("#azmePartFilter");
          if (nInp) { nInp.focus(); try { nInp.setSelectionRange(pos, pos); } catch (_) {} }
        });
      }
      var bHash = container.querySelector("#azmePickHash");
      if (bHash) bHash.addEventListener("click", function () { setSelection([hashNum]); });

      var pList = container.querySelector("#azmePartList");
      if (pList) pList.addEventListener("click", function (ev) {
        var solo = ev.target.closest("[data-esolo]");
        if (solo) {
          var si = parseInt(solo.getAttribute("data-esolo"), 10);
          var already = st.visibleParts.every(function (v, k) { return k === si ? v : !v; });
          st.visibleParts = model.parts.map(function (_, k) { return already ? true : k === si; });
          host.pushRendererOptions(); host.requestDraw(); renderModelLeftPanel(container);
          return;
        }
        var eye = ev.target.closest("[data-eeye]");
        if (eye) {
          var ei = parseInt(eye.getAttribute("data-eeye"), 10);
          st.visibleParts[ei] = st.visibleParts[ei] === false;
          if (st.visibleParts[ei] === false && model.parts[ei] && model.parts[ei].verts) {
            var hSet = Object.create(null);
            for (var k = 0; k < model.parts[ei].verts.length; k++) hSet[model.parts[ei].verts[k]] = 1;
            setSelection(es.selection.filter(function (v) { return !hSet[v]; }));
          }
          host.pushRendererOptions(); host.requestDraw(); renderModelLeftPanel(container);
          return;
        }
        var row = ev.target.closest("[data-epart]");
        if (row) {
          var pi = parseInt(row.getAttribute("data-epart"), 10);
          if (st.visibleParts[pi] === false) return;
          selectPart(pi, ev.ctrlKey || ev.metaKey || ev.shiftKey);
        }
      });

      function on(id, fn) { var b = container.querySelector(id); if (b) b.addEventListener("click", fn); }
      on("#azmeSelGrow", function () { setSelection(codec.growSelection(ensureAdjacency(), es.selection, null)); });
      on("#azmeSelMirror", function () {
        var tol = es.snapEnabled ? es.snapStep * 0.6 : 0.002;
        setSelection(codec.selectMirrorX(model.frames[curFrame0()].verts, es.selection, tol));
      });
      on("#azmeSelInv", function () {
        var cur = Object.create(null);
        for (var i = 0; i < es.selection.length; i++) cur[es.selection[i]] = 1;
        var out = [];
        for (var v = 0; v < model.numVerts; v++) if (!cur[v]) out.push(v);
        setSelection(out);
      });
      on("#azmeSelAll", function () {
        var out = [];
        for (var v = 0; v < model.numVerts; v++) out.push(v);
        setSelection(out);
      });
      on("#azmeSelClear", function () { setSelection([]); });
      on("#azmeShowAll", function () {
        st.visibleParts = model.parts.map(function () { return true; });
        host.pushRendererOptions(); host.requestDraw(); renderModelLeftPanel(container);
      });
    }

    function renderModelRightPanel(container) {
      if (!container || !editable) return;
      var f0 = curFrame0();
      var verts = model.frames[f0].verts;
      var idx = model.frames[f0].indices;

      var toolsHtml =
        '<section class="azmv-card">' +
          '<div class="azce-section-title">' + escHtml(T("Инструменты", "Tools")) + "</div>" +
          '<div class="azme-seg-row">' +
            '<span class="aztv-prop-k">' + escHtml(T("Выбор", "Pick")) + "</span>" +
            '<div class="azce-tabs">' +
              '<button type="button" class="azce-tab' + (es.selectKind === "parts" ? " is-active" : "") + '" data-eselkind="parts">' + escHtml(T("Части", "Parts")) + "</button>" +
              '<button type="button" class="azce-tab' + (es.selectKind === "verts" ? " is-active" : "") + '" data-eselkind="verts">' + escHtml(T("Вершины", "Verts")) + "</button>" +
            "</div>" +
          "</div>" +
          '<div class="azme-seg-row">' +
            '<span class="aztv-prop-k">' + escHtml(T("Гизмо", "Gizmo")) + "</span>" +
            '<div class="azce-tabs">' +
              '<button type="button" class="azce-tab' + (es.gizmoMode === "move" ? " is-active" : "") + '" data-egiz="move" title="Move (1)">' + escHtml(T("Сдвиг", "Move")) + "</button>" +
              '<button type="button" class="azce-tab' + (es.gizmoMode === "rotate" ? " is-active" : "") + '" data-egiz="rotate" title="Rotate (2)">' + escHtml(T("Повор.", "Rot")) + "</button>" +
              '<button type="button" class="azce-tab' + (es.gizmoMode === "scale" ? " is-active" : "") + '" data-egiz="scale" title="Scale (3)">' + escHtml(T("Масшт.", "Scale")) + "</button>" +
            "</div>" +
          "</div>" +
          '<div class="azmv-row-between">' +
            '<label class="azce-check-label"><input type="checkbox" id="azmeChkSnap"' + (es.snapEnabled ? " checked" : "") + '>Snap</label>' +
            '<input type="number" id="azmeSnapStep" class="azce-input is-mono" step="0.001" min="0.0005" max="1" value="' + es.snapStep + '" style="width:68px;height:22px"' + (es.snapEnabled ? "" : " disabled") + ">" +
          "</div>" +
          (model.numFrames > 1
            ? ('<label class="azce-check-label" style="margin-top:5px"><input type="checkbox" id="azmeChkAllF"' + (es.applyAllFrames ? " checked" : "") + '>' + escHtml(T("Применять ко всем кадрам (" + model.numFrames + ")", "Apply to all frames (" + model.numFrames + ")")) + "</label>")
            : "") +
        "</section>";

      var inspHtml = "";
      if (!es.selection.length) {
        inspHtml =
          '<section class="azmv-card">' +
            '<div class="azce-section-title">' + escHtml(T("Инспектор", "Inspector")) + "</div>" +
            '<div class="azmv-empty-hint">' + escHtml(T("Кликни по части или вершине в 3D-сцене либо выбери её в списке слева. Потяни ось X/Y/Z гизмо для правки.", "Click a part or vertex in the 3D scene or left list. Drag X/Y/Z gizmo axes to edit.")) + "</div>" +
          "</section>";
      } else if (es.selection.length === 1) {
        var vi = es.selection[0];
        var o = vi * 8;
        var faces = [];
        for (var t = 0; t + 2 < idx.length; t += 3) {
          if (idx[t] === vi || idx[t + 1] === vi || idx[t + 2] === vi) faces.push(t / 3);
        }
        inspHtml =
          '<section class="azmv-card">' +
            '<div class="azmv-card-head"><span class="azce-section-title">' + escHtml(T("Вершина #", "Vertex #") + vi) + '</span><span class="azmv-cnt">' + escHtml(T("Кадр ", "Fr ") + (f0 + 1)) + "</span></div>" +
            '<div class="azme-vec-label">' + escHtml(T("Позиция (XYZ)", "Position (XYZ)")) + "</div>" +
            '<div class="azme-vec3">' +
              '<input type="number" step="0.002" class="azce-input is-mono" id="azmeVx" value="' + fmtNum(verts[o], 4) + '">' +
              '<input type="number" step="0.002" class="azce-input is-mono" id="azmeVy" value="' + fmtNum(verts[o + 1], 4) + '">' +
              '<input type="number" step="0.002" class="azce-input is-mono" id="azmeVz" value="' + fmtNum(verts[o + 2], 4) + '">' +
            "</div>" +
            '<div class="azme-vec-label">' + escHtml(T("Нормаль (NX NY NZ)", "Normal (NX NY NZ)")) + "</div>" +
            '<div class="azme-vec3">' +
              '<input type="number" step="0.02" class="azce-input is-mono" id="azmeNx" value="' + fmtNum(verts[o + 3], 3) + '">' +
              '<input type="number" step="0.02" class="azce-input is-mono" id="azmeNy" value="' + fmtNum(verts[o + 4], 3) + '">' +
              '<input type="number" step="0.02" class="azce-input is-mono" id="azmeNz" value="' + fmtNum(verts[o + 5], 3) + '">' +
            "</div>" +
            '<div class="azme-vec-label">' + escHtml(T("UV (все кадры)", "UV (all frames)")) + "</div>" +
            '<div class="azme-vec2">' +
              '<input type="number" step="0.005" class="azce-input is-mono" id="azmeVu" value="' + fmtNum(verts[o + 6], 4) + '">' +
              '<input type="number" step="0.005" class="azce-input is-mono" id="azmeVv" value="' + fmtNum(verts[o + 7], 4) + '">' +
            "</div>" +
            '<div class="azme-uv-wrap"><canvas class="azme-uv-canvas" id="azmeUvCanvas" width="144" height="144"></canvas></div>' +
            '<div class="azme-vec-label">' + escHtml(T("Грани вершины (", "Adjacent faces (") + faces.length + ")") + "</div>" +
            '<div class="azme-face-list">' +
              faces.slice(0, 6).map(function (fi) {
                var t0 = fi * 3;
                return '<div class="azme-face-row"><span>#' + fi + " (" + idx[t0] + "," + idx[t0 + 1] + "," + idx[t0 + 2] + ')</span><button type="button" class="azce-btn" data-eflip="' + fi + '">Flip</button></div>';
              }).join("") +
            "</div>" +
          "</section>";
      } else {
        var c = codec.computeSelectionCenter(verts, es.selection);
        inspHtml =
          '<section class="azmv-card">' +
            '<div class="azmv-card-head"><span class="azce-section-title">' + escHtml(T("Группа вершин", "Vertex Group")) + '</span><span class="azmv-cnt">' + es.selection.length + "</span></div>" +
            '<div class="azce-cell-hint" id="azmeGroupCenter" style="margin-bottom:4px">' + escHtml(T("Центр: ", "Center: ") + fmtNum(c[0], 3) + ", " + fmtNum(c[1], 3) + ", " + fmtNum(c[2], 3)) + "</div>" +
            '<div class="azme-vec-label">' + escHtml(T("Сдвиг Δ (X Y Z)", "Translate Δ (X Y Z)")) + "</div>" +
            '<div class="azme-vec3">' +
              '<input type="number" step="0.005" class="azce-input is-mono" id="azmeDx" value="' + es.groupShift[0] + '">' +
              '<input type="number" step="0.005" class="azce-input is-mono" id="azmeDy" value="' + es.groupShift[1] + '">' +
              '<input type="number" step="0.005" class="azce-input is-mono" id="azmeDz" value="' + es.groupShift[2] + '">' +
            "</div>" +
            '<div class="azme-vec-label">' + escHtml(T("Масштаб от центра (X Y Z)", "Scale from center (X Y Z)")) + "</div>" +
            '<div class="azme-vec3">' +
              '<input type="number" step="0.05" class="azce-input is-mono" id="azmeSx" value="' + es.groupScale[0] + '">' +
              '<input type="number" step="0.05" class="azce-input is-mono" id="azmeSy" value="' + es.groupScale[1] + '">' +
              '<input type="number" step="0.05" class="azce-input is-mono" id="azmeSz" value="' + es.groupScale[2] + '">' +
            "</div>" +
            '<div class="azme-vec-label">' + escHtml(T("Поворот вокруг центра (°)", "Rotate around center (°)")) + "</div>" +
            '<div class="azme-vec3">' +
              '<input type="number" step="5" class="azce-input is-mono" id="azmeRx" value="' + es.groupRot[0] + '">' +
              '<input type="number" step="5" class="azce-input is-mono" id="azmeRy" value="' + es.groupRot[1] + '">' +
              '<input type="number" step="5" class="azce-input is-mono" id="azmeRz" value="' + es.groupRot[2] + '">' +
            "</div>" +
            '<button type="button" class="azce-btn azme-full-btn" id="azmeRecalcNrm" style="margin-top:6px">' + escHtml(T("Пересчитать нормали", "Recalculate normals")) + "</button>" +
          "</section>";
      }

      var canFace = es.selection.length >= 2;
      var topoHtml =
        '<section class="azmv-card">' +
          '<div class="azce-section-title">' + escHtml(T("Топология (все кадры)", "Topology (all frames)")) + "</div>" +
          '<div class="azme-btn-grid" style="margin-top:6px">' +
            '<button type="button" class="azce-btn" id="azmeAddVert">' + escHtml(T("+ Вершина", "+ Vertex")) + "</button>" +
            '<button type="button" class="azce-btn" id="azmeAddFace"' + (canFace ? "" : " disabled") + ' title="' + escHtml(T("Выдели от 2 вершин (Ctrl/Shift+Клик)", "Select 2 or more vertices (Ctrl/Shift+Click)")) + '">' + escHtml(T("+ Грань", "+ Face")) + "</button>" +
          "</div>" +
          '<button type="button" class="azce-btn is-danger azme-full-btn" id="azmeDelVerts"' + (es.selection.length ? "" : " disabled") + ' style="margin-top:5px">' + escHtml(T("Удалить выделенные вершины", "Delete selected vertices")) + "</button>" +
        "</section>";

      container.innerHTML = toolsHtml + inspHtml + topoHtml;

      // Wire tool controls
      var skBtns = container.querySelectorAll("[data-eselkind]");
      for (var i = 0; i < skBtns.length; i++) {
        skBtns[i].addEventListener("click", function () {
          es.selectKind = this.getAttribute("data-eselkind");
          host.pushRendererOptions(); host.requestDraw(); renderModelRightPanel(container);
        });
      }
      var gzBtns = container.querySelectorAll("[data-egiz]");
      for (var j = 0; j < gzBtns.length; j++) {
        gzBtns[j].addEventListener("click", function () {
          es.gizmoMode = this.getAttribute("data-egiz");
          host.pushRendererOptions(); host.requestDraw(); renderModelRightPanel(container);
        });
      }
      var cSnap = container.querySelector("#azmeChkSnap");
      var sStep = container.querySelector("#azmeSnapStep");
      if (cSnap) cSnap.addEventListener("change", function () {
        es.snapEnabled = !!cSnap.checked;
        if (sStep) sStep.disabled = !es.snapEnabled;
      });
      if (sStep) sStep.addEventListener("change", function () {
        es.snapStep = Math.max(0.0001, parseFloat(sStep.value) || 0.005);
      });
      var cAll = container.querySelector("#azmeChkAllF");
      if (cAll) cAll.addEventListener("change", function () { es.applyAllFrames = !!cAll.checked; });

      // Single vertex editing + UV canvas (live auto-apply)
      if (es.selection.length === 1) {
        var sv = es.selection[0];
        var vOff = sv * 8;
        var drawUvFn = null;
        function ensureSingleTx() {
          var fNow = curFrame0();
          var key = "single:" + sv;
          if (!txSession || txSession.kind !== "single" || txSession.selKey !== key || txSession.frame0 !== fNow) {
            finalizeTxSession(null, "");
            pushUndo();
            txSession = { kind: "single", selKey: key, frame0: fNow };
          }
        }
        function bindScalar(id, applyFn, redrawUv) {
          var el = container.querySelector(id);
          if (!el) return;
          el.addEventListener("input", function () {
            var val = parseFloat(el.value);
            if (!isFinite(val)) return;
            ensureSingleTx();
            applyFn(val);
            if (redrawUv && drawUvFn) drawUvFn();
            var ren = host.getRenderer();
            if (ren) ren.invalidateGeometry(false);
            es.dirtyModel = true;
            if (typeof host.onDirtySilent === "function") host.onDirtySilent();
            host.pushRendererOptions();
            host.requestDraw();
          });
          el.addEventListener("change", function () {
            if (txSession && txSession.kind === "single") {
              codec.recomputeModelBounds(model);
              txSession = null;
              if (typeof host.onDirtySilent === "function") host.onDirtySilent();
            }
          });
        }
        bindScalar("#azmeVx", function (v) { model.frames[curFrame0()].verts[vOff] = es.snapEnabled ? Math.round(v / es.snapStep) * es.snapStep : v; });
        bindScalar("#azmeVy", function (v) { model.frames[curFrame0()].verts[vOff + 1] = es.snapEnabled ? Math.round(v / es.snapStep) * es.snapStep : v; });
        bindScalar("#azmeVz", function (v) { model.frames[curFrame0()].verts[vOff + 2] = es.snapEnabled ? Math.round(v / es.snapStep) * es.snapStep : v; });
        bindScalar("#azmeNx", function (v) { model.frames[curFrame0()].verts[vOff + 3] = v; });
        bindScalar("#azmeNy", function (v) { model.frames[curFrame0()].verts[vOff + 4] = v; });
        bindScalar("#azmeNz", function (v) { model.frames[curFrame0()].verts[vOff + 5] = v; });
        bindScalar("#azmeVu", function (v) { for (var f = 0; f < model.frames.length; f++) model.frames[f].verts[vOff + 6] = v; }, true);
        bindScalar("#azmeVv", function (v) { for (var f = 0; f < model.frames.length; f++) model.frames[f].verts[vOff + 7] = v; }, true);

        var uvC = container.querySelector("#azmeUvCanvas");
        if (uvC) {
          var drawUv = function () {
            var c2 = uvC.getContext("2d");
            c2.fillStyle = "#121a2d";
            c2.fillRect(0, 0, 144, 144);
            if (st.texCanvas) {
              try { c2.drawImage(st.texCanvas, 0, 0, 144, 144); } catch (_) {}
            }
            var uVal = model.frames[curFrame0()].verts[vOff + 6];
            var vVal = model.frames[curFrame0()].verts[vOff + 7];
            var px = Math.max(2, Math.min(142, ((uVal % 1) + 1) % 1 * 144));
            var py = Math.max(2, Math.min(142, ((vVal % 1) + 1) % 1 * 144));
            c2.strokeStyle = "rgba(56, 189, 248, 0.55)";
            c2.beginPath(); c2.moveTo(px, 0); c2.lineTo(px, 144); c2.moveTo(0, py); c2.lineTo(144, py); c2.stroke();
            c2.fillStyle = "#34d399";
            c2.beginPath(); c2.arc(px, py, 4, 0, Math.PI * 2); c2.fill();
            c2.strokeStyle = "#000"; c2.lineWidth = 1; c2.stroke();
          };
          drawUvFn = drawUv;
          drawUv();
          var uvDrag = false;
          var setUvFromEv = function (ev) {
            var r = uvC.getBoundingClientRect();
            var nu = Math.max(0, Math.min(1, (ev.clientX - r.left) / Math.max(1, r.width)));
            var nv = Math.max(0, Math.min(1, (ev.clientY - r.top) / Math.max(1, r.height)));
            for (var f = 0; f < model.frames.length; f++) {
              model.frames[f].verts[vOff + 6] = nu;
              model.frames[f].verts[vOff + 7] = nv;
            }
            var eu = container.querySelector("#azmeVu"), evi = container.querySelector("#azmeVv");
            if (eu) eu.value = fmtNum(nu, 4);
            if (evi) evi.value = fmtNum(nv, 4);
            drawUv();
            var ren = host.getRenderer(); if (ren) ren.invalidateGeometry(false);
            es.dirtyModel = true; host.requestDraw();
          };
          uvC.addEventListener("pointerdown", function (ev) {
            finalizeTxSession(null, "");
            pushUndo(); uvDrag = true; uvC.setPointerCapture(ev.pointerId); setUvFromEv(ev);
          });
          uvC.addEventListener("pointermove", function (ev) { if (uvDrag) setUvFromEv(ev); });
          uvC.addEventListener("pointerup", function () { if (uvDrag) { uvDrag = false; markModelDirty(false); } });
        }

        var flBtns = container.querySelectorAll("[data-eflip]");
        for (var fb = 0; fb < flBtns.length; fb++) {
          flBtns[fb].addEventListener("click", function () {
            finalizeTxSession(null, "");
            pushUndo();
            codec.flipTriangle(model, parseInt(this.getAttribute("data-eflip"), 10));
            markModelDirty(false);
          });
        }
      } else if (es.selection.length > 1) {
        function val(id, def) { var el = container.querySelector(id); var n = el ? parseFloat(el.value) : def; return isFinite(n) ? n : def; }
        function ensureGroupTx(kind) {
          var fNow = curFrame0();
          var selKey = es.selection.join(",");
          if (!txSession || txSession.kind !== kind || txSession.selKey !== selKey || txSession.frame0 !== fNow || txSession.allFrames !== es.applyAllFrames) {
            finalizeTxSession(container, kind);
            pushUndo();
            var fStart = es.applyAllFrames ? 0 : fNow;
            var fEnd = es.applyAllFrames ? model.frames.length - 1 : fNow;
            var base = [];
            for (var bf = fStart; bf <= fEnd; bf++) base.push(new Float32Array(model.frames[bf].verts));
            txSession = {
              kind: kind,
              selKey: selKey,
              frame0: fNow,
              allFrames: es.applyAllFrames,
              fStart: fStart,
              fEnd: fEnd,
              baseFrames: base
            };
          }
          for (var rf = txSession.fStart; rf <= txSession.fEnd; rf++) {
            model.frames[rf].verts.set(txSession.baseFrames[rf - txSession.fStart]);
          }
        }
        function refreshGroupLive() {
          var gcEl = container.querySelector("#azmeGroupCenter");
          if (gcEl && model.frames[curFrame0()]) {
            var cc = codec.computeSelectionCenter(model.frames[curFrame0()].verts, es.selection);
            gcEl.textContent = T("Центр: ", "Center: ") + fmtNum(cc[0], 3) + ", " + fmtNum(cc[1], 3) + ", " + fmtNum(cc[2], 3);
          }
          var ren = host.getRenderer();
          if (ren) ren.invalidateGeometry(false);
          es.dirtyModel = true;
          if (typeof host.onDirtySilent === "function") host.onDirtySilent();
          host.pushRendererOptions();
          host.requestDraw();
        }
        function applyLiveMove() {
          ensureGroupTx("move");
          var dx = val("#azmeDx", 0), dy = val("#azmeDy", 0), dz = val("#azmeDz", 0);
          es.groupShift = [dx, dy, dz];
          if (dx || dy || dz) {
            codec.translateVertices(model, txSession.frame0, es.selection, dx, dy, dz, txSession.allFrames, es.snapEnabled ? es.snapStep : 0);
          }
          refreshGroupLive();
        }
        function applyLiveScale() {
          ensureGroupTx("scale");
          var rawX = val("#azmeSx", 1), rawY = val("#azmeSy", 1), rawZ = val("#azmeSz", 1);
          var sx = Math.abs(rawX) < 1e-4 ? 1 : rawX;
          var sy = Math.abs(rawY) < 1e-4 ? 1 : rawY;
          var sz = Math.abs(rawZ) < 1e-4 ? 1 : rawZ;
          es.groupScale = [rawX, rawY, rawZ];
          if (sx !== 1 || sy !== 1 || sz !== 1) {
            codec.scaleVertices(model, txSession.frame0, es.selection, sx, sy, sz, txSession.allFrames);
          }
          refreshGroupLive();
        }
        function applyLiveRot() {
          ensureGroupTx("rotate");
          var rx = val("#azmeRx", 0), ry = val("#azmeRy", 0), rz = val("#azmeRz", 0);
          es.groupRot = [rx, ry, rz];
          if (rx || ry || rz) {
            codec.rotateVertices(model, txSession.frame0, es.selection, rx, ry, rz, txSession.allFrames);
          }
          refreshGroupLive();
        }
        function bindGroupRow(ids, fn) {
          for (var k = 0; k < ids.length; k++) {
            var inp = container.querySelector(ids[k]);
            if (!inp) continue;
            inp.addEventListener("input", fn);
            inp.addEventListener("change", function () {
              codec.recomputeModelBounds(model);
              if (typeof host.onDirtySilent === "function") host.onDirtySilent();
            });
          }
        }
        bindGroupRow(["#azmeDx", "#azmeDy", "#azmeDz"], applyLiveMove);
        bindGroupRow(["#azmeSx", "#azmeSy", "#azmeSz"], applyLiveScale);
        bindGroupRow(["#azmeRx", "#azmeRy", "#azmeRz"], applyLiveRot);

        var bNrm = container.querySelector("#azmeRecalcNrm");
        if (bNrm) bNrm.addEventListener("click", function () {
          finalizeTxSession(container, "");
          pushUndo();
          codec.recalculateNormals(model, curFrame0(), es.selection, es.applyAllFrames);
          markModelDirty(false);
        });
      }

      // Topology actions
      var bAddV = container.querySelector("#azmeAddVert");
      if (bAddV) bAddV.addEventListener("click", function () {
        finalizeTxSession(null, "");
        pushUndo();
        var nv = codec.addVertexAtSelection(model, es.selection);
        if (nv >= 0) {
          es.selectKind = "verts";
          setSelection([nv]);
          markModelDirty(true);
        }
      });
      var bAddF = container.querySelector("#azmeAddFace");
      if (bAddF) bAddF.addEventListener("click", function () {
        if (es.selection.length < 2) return;
        finalizeTxSession(null, "");
        pushUndo();
        var res = codec.addFaceFromSelection(model, es.selection, curFrame0());
        if (res && res.added > 0) {
          markModelDirty(true);
          host.notify(T("+ Грань", "+ Face"), T("Добавлено граней: ", "Added faces: ") + res.added, "ok");
        } else {
          popUnusedUndo();
          var msg = (res && res.reason === "exists")
            ? T("Такая грань уже существует", "That face already exists")
            : (res && res.reason === "colocated")
              ? T("Выбранные вершины совпадают по координатам", "Selected vertices share the same position")
              : T("Не удалось построить грань из выделенных вершин", "Could not build a face from selected vertices");
          host.notify(T("+ Грань", "+ Face"), msg, "warn");
        }
      });
      var bDelV = container.querySelector("#azmeDelVerts");
      if (bDelV) bDelV.addEventListener("click", function () {
        if (!es.selection.length) return;
        finalizeTxSession(null, "");
        pushUndo();
        if (codec.deleteVertices(model, es.selection)) {
          es.selection = [];
          markModelDirty(true);
        }
      });
    }

    function renderAnimFramePanel(container) {
      if (!container || !editable) return;
      var f0 = curFrame0();
      var f1 = f0 + 1;
      var clip = getClipboard();
      var hasPose = !!(clip.pose && clip.pose.length === model.numVerts * 8);
      var hasAnimClip = !!(clip.frames && clip.frames.length);
      var diff = codec.computeFrameDiff(model, f0);

      var diffHtml = f0 <= 0
        ? '<span class="azce-cell-hint">—</span>'
        : (!diff.movedVerts
          ? '<span class="azce-cell-hint" style="color:#fbbf24">' + escHtml(T("Идентичен кадру ", "Identical to frame ") + f0) + "</span>"
          : ('<div class="azme-diff-sum">' + escHtml(T("Сдвинуто вершин: ", "Moved vertices: ") + diff.movedVerts) + "</div>" +
             diff.byPart.slice(0, 5).map(function (bp) {
               return '<div class="azce-cell-hint">' + escHtml(smartPartName(model.parts[bp.partIdx], bp.partIdx) + ": " + bp.moved) + "</div>";
             }).join("")));

      container.innerHTML =
        '<section class="azmv-card">' +
          '<div class="azmv-card-head"><span class="azce-section-title">' + escHtml(T("Кадры", "Frames")) + '</span><span class="azmv-cnt">#' + f1 + " / " + model.numFrames + "</span></div>" +
          '<div class="azme-btn-grid">' +
            '<button type="button" class="azce-btn" id="azmeFrDup" title="' + escHtml(T("Вставить копию текущего кадра", "Insert copy of current frame")) + '">' + escHtml(T("+ Дубль", "+ Duplicate")) + "</button>" +
            '<button type="button" class="azce-btn" id="azmeFrBase" title="' + escHtml(T("Вставить копию базового кадра #1", "Insert copy of base frame #1")) + '">' + escHtml(T("+ Базовый", "+ Base")) + "</button>" +
          "</div>" +
          '<button type="button" class="azce-btn is-danger azme-full-btn" id="azmeFrDel"' + (model.numFrames > 2 && f0 > 0 ? "" : " disabled") + ' style="margin-top:4px">' + escHtml(T("Удалить кадр #", "Delete frame #") + f1) + "</button>" +
          '<div class="azme-subdiv">' + escHtml(T("Твининг (переход A → B)", "Tween (A → B)")) + "</div>" +
          '<div class="azme-vec3">' +
            '<label class="azme-mini-field"><span>A</span><input type="number" id="azmeTwA" class="azce-input is-mono" min="1" max="' + model.numFrames + '" value="' + Math.min(model.numFrames, es.tweenA) + '"></label>' +
            '<label class="azme-mini-field"><span>B</span><input type="number" id="azmeTwB" class="azce-input is-mono" min="1" max="' + model.numFrames + '" value="' + Math.min(model.numFrames, es.tweenB) + '"></label>' +
            '<label class="azme-mini-field"><span>N</span><input type="number" id="azmeTwN" class="azce-input is-mono" min="1" max="120" value="' + es.tweenCount + '"></label>' +
          "</div>" +
          '<button type="button" class="azce-btn azme-full-btn" id="azmeRunTween"' + (model.numFrames >= 2 ? "" : " disabled") + '>' + escHtml(T("Сгенерировать кадры", "Generate tween frames")) + "</button>" +
          '<div class="azme-subdiv">' + escHtml(T("Поза и буфер", "Pose clipboard")) + "</div>" +
          '<div class="azme-btn-grid">' +
            '<button type="button" class="azce-btn" id="azmeCopyPose">' + escHtml(T("Копир. позу", "Copy pose")) + "</button>" +
            '<button type="button" class="azce-btn" id="azmePastePose"' + (hasPose ? "" : " disabled") + '>' + escHtml(T("Встав. позу", "Paste pose")) + "</button>" +
            '<button type="button" class="azce-btn" id="azmeCopyAnim"' + (model.numFrames > 1 ? "" : " disabled") + '>' + escHtml(T("Копир. аним.", "Copy anim")) + "</button>" +
            '<button type="button" class="azce-btn" id="azmePasteAnim"' + (hasAnimClip ? "" : " disabled") + '>' + escHtml(T("Встав. аним.", "Paste anim")) + "</button>" +
          "</div>" +
          '<div class="azme-subdiv">' + escHtml(T("Отличие от кадра #", "Diff vs frame #") + Math.max(1, f0)) + "</div>" +
          diffHtml +
        "</section>";

      function on(id, fn) { var b = container.querySelector(id); if (b) b.addEventListener("click", fn); }
      on("#azmeFrDup", function () { addFrameAfter(true); });
      on("#azmeFrBase", function () { addFrameAfter(false); });
      on("#azmeFrDel", function () { deleteCurrentFrame(); });
      on("#azmeRunTween", function () {
        var aEl = container.querySelector("#azmeTwA"), bEl = container.querySelector("#azmeTwB"), nEl = container.querySelector("#azmeTwN");
        es.tweenA = parseInt(aEl && aEl.value, 10) || 1;
        es.tweenB = parseInt(bEl && bEl.value, 10) || 2;
        es.tweenCount = parseInt(nEl && nEl.value, 10) || 4;
        runTween();
      });
      on("#azmeCopyPose", function () {
        clip.pose = new Float32Array(model.frames[curFrame0()].verts);
        host.notify(T("Поза скопирована", "Pose copied"), T("Кадр #", "Frame #") + (curFrame0() + 1), "ok");
        renderAnimFramePanel(container);
      });
      on("#azmePastePose", function () {
        if (!clip.pose || clip.pose.length !== model.numVerts * 8) return;
        pushUndo();
        model.frames[curFrame0()].verts.set(clip.pose);
        codec.recomputeModelBounds(model);
        markModelDirty(false);
      });
      on("#azmeCopyAnim", function () {
        clip.frames = model.frames.map(function (fr) { return new Float32Array(fr.verts); });
        clip.numVerts = model.numVerts;
        host.notify(T("Анимация скопирована", "Animation copied"), clip.frames.length + " " + T("кадров", "frames"), "ok");
        renderAnimFramePanel(container);
      });
      on("#azmePasteAnim", function () {
        if (!clip.frames || !clip.frames.length) return;
        pushUndo();
        var curV = model.frames[curFrame0()].verts;
        var baseIdx = model.frames[0].indices;
        model.frames = clip.frames.map(function (srcV) {
          var dst = new Float32Array(model.numVerts * 8);
          var copyV = Math.min(model.numVerts, Math.floor(srcV.length / 8));
          dst.set(srcV.subarray(0, copyV * 8), 0);
          if (copyV < model.numVerts) dst.set(curV.subarray(copyV * 8, model.numVerts * 8), copyV * 8);
          return { verts: dst, indices: new Uint16Array(baseIdx), colors: null };
        });
        model.numFrames = model.frames.length;
        model.declaredFrames = model.frames.length;
        st.frameFloat = Math.min(st.frameFloat, model.numFrames);
        codec.recomputeModelBounds(model);
        markModelDirty(false);
      });
    }

    function renderClipEditorCardHtml(clip, idx) {
      var len = clip.hasRange ? (Math.abs(clip.rangeEnd - clip.rangeStart) + 1) : 0;
      var dur = (len && clip.fps > 0) ? (len / clip.fps).toFixed(2) + "s" : "—";
      var ss = clip.startSound ? clip.startSound.sound : "";
      var ssStop = !!(clip.startSound && clip.startSound.stopOnChange);
      return (
        '<div class="azme-clip-card" data-clip-card="' + idx + '">' +
          '<label class="azme-mini-field"><span>$name</span><input type="text" class="azce-input is-mono" data-cf="name" value="' + escHtml(clip.name) + '"></label>' +
          '<div class="azme-range-row">' +
            '<label class="azme-mini-field"><span>$range</span><input type="number" class="azce-input is-mono" data-cf="rangeStart" min="1" max="' + model.numFrames + '" value="' + clip.rangeStart + '"></label>' +
            '<label class="azme-mini-field"><span>→</span><input type="number" class="azce-input is-mono" data-cf="rangeEnd" min="1" max="' + model.numFrames + '" value="' + clip.rangeEnd + '"></label>' +
            '<button type="button" class="azce-btn" data-cact="setEnd" title="' + escHtml(T("Конец = текущий кадр", "Set end to current frame")) + '">=#' + (curFrame0() + 1) + "</button>" +
          "</div>" +
          '<div class="azme-range-row">' +
            '<label class="azme-mini-field"><span>$fps (' + len + " к. / " + dur + ')</span><input type="number" step="0.5" min="0.5" max="120" class="azce-input is-mono" data-cf="fps" value="' + clip.fps + '"></label>' +
          "</div>" +
          '<div class="azmv-check-grid" style="margin-top:4px">' +
            '<label class="azce-check-label"><input type="checkbox" data-cf="loop"' + (clip.loop ? " checked" : "") + '>$loop</label>' +
            '<label class="azce-check-label"><input type="checkbox" data-cf="lerp"' + (clip.lerp ? " checked" : "") + '>$lerp</label>' +
            '<label class="azce-check-label"><input type="checkbox" data-cf="canBreak"' + (clip.canBreak ? " checked" : "") + '>$break</label>' +
            '<label class="azce-check-label"><input type="checkbox" data-cf="stopOnChange"' + (ssStop ? " checked" : "") + '>stop_snd</label>' +
          "</div>" +
          '<label class="azme-mini-field" style="margin-top:4px"><span>$start_sound</span><input type="text" class="azce-input is-mono" data-cf="startSound" placeholder="sounds/..." value="' + escHtml(ss) + '"></label>' +
          '<label class="azme-mini-field" style="margin-top:4px"><span>$follow</span><input type="text" class="azce-input is-mono" data-cf="follow" value="' + escHtml(clip.follow || "") + '"></label>' +
          '<div class="azmv-row-between" style="margin-top:6px">' +
            '<button type="button" class="azce-btn is-danger" data-cact="del">' + escHtml(T("Удалить клип", "Delete clip")) + "</button>" +
            '<button type="button" class="azce-btn" data-cact="close">' + escHtml(T("Свернуть", "Done")) + "</button>" +
          "</div>" +
        "</div>"
      );
    }

    function wireClipEditorCard(container) {
      if (!container) return;
      var card = container.querySelector(".azme-clip-card[data-clip-card]");
      if (!card) return;
      var idx = parseInt(card.getAttribute("data-clip-card"), 10);
      var clip = st.clips[idx];
      if (!clip) return;

      card.addEventListener("click", function (ev) { ev.stopPropagation(); });
      var inputs = card.querySelectorAll("[data-cf]");
      for (var i = 0; i < inputs.length; i++) {
        (function (el) {
          var field = el.getAttribute("data-cf");
          var evName = (el.type === "checkbox") ? "change" : "change";
          el.addEventListener(evName, function () {
            pushUndo();
            if (field === "name") clip.name = el.value.trim() || clip.name;
            else if (field === "rangeStart") { clip.rangeStart = Math.max(1, Math.min(model.numFrames, parseInt(el.value, 10) || 1)); clip.hasRange = true; clip.reverse = clip.rangeEnd < clip.rangeStart; }
            else if (field === "rangeEnd") { clip.rangeEnd = Math.max(1, Math.min(model.numFrames, parseInt(el.value, 10) || 1)); clip.hasRange = true; clip.reverse = clip.rangeEnd < clip.rangeStart; }
            else if (field === "fps") clip.fps = Math.max(0.5, Math.min(120, parseFloat(el.value) || 10));
            else if (field === "loop") clip.loop = !!el.checked;
            else if (field === "lerp") { clip.lerp = !!el.checked; if (st.activeClip === idx) st.lerp = clip.lerp; }
            else if (field === "canBreak") clip.canBreak = !!el.checked;
            else if (field === "follow") clip.follow = el.value.trim();
            else if (field === "startSound") {
              var sVal = el.value.trim();
              if (sVal) {
                if (!clip.startSound) clip.startSound = { sound: sVal, type: null, stopOnChange: false };
                else clip.startSound.sound = sVal;
              } else {
                clip.startSound = null;
              }
            } else if (field === "stopOnChange") {
              if (clip.startSound) clip.startSound.stopOnChange = !!el.checked;
            }
            markAnimDirty();
          });
        })(inputs[i]);
      }

      var bEnd = card.querySelector('[data-cact="setEnd"]');
      if (bEnd) bEnd.addEventListener("click", function () {
        pushUndo();
        clip.rangeEnd = curFrame0() + 1;
        clip.hasRange = true;
        clip.reverse = clip.rangeEnd < clip.rangeStart;
        markAnimDirty();
      });
      var bDel = card.querySelector('[data-cact="del"]');
      if (bDel) bDel.addEventListener("click", function () { deleteClip(idx); });
      var bClose = card.querySelector('[data-cact="close"]');
      if (bClose) bClose.addEventListener("click", function () { es.clipEditIndex = -1; host.onAnimMutated(); });
    }

    return {
      editable: editable,
      state: es,
      smartPartName: smartPartName,
      getOverlayOptions: getOverlayOptions,
      getSelectionCenter: getSelectionCenter,
      setSelection: setSelection,
      selectPart: selectPart,
      pushUndo: pushUndo,
      popUnusedUndo: popUnusedUndo,
      markAnimDirty: markAnimDirty,
      finalizeTx: function () { finalizeTxSession(null, ""); },
      undo: undo,
      redo: redo,
      canUndo: function () { return es.undo.length > 0; },
      canRedo: function () { return es.redo.length > 0; },
      onCanvasHover: onCanvasHover,
      onCanvasPointerDown: onCanvasPointerDown,
      onCanvasPointerMove: onCanvasPointerMove,
      onCanvasPointerUp: onCanvasPointerUp,
      addFrameAfter: addFrameAfter,
      deleteCurrentFrame: deleteCurrentFrame,
      runTween: runTween,
      addClip: addClip,
      createNewAnimation: createNewAnimation,
      deleteClip: deleteClip,
      import3dFile: import3dFile,
      renderModelLeftPanel: renderModelLeftPanel,
      renderModelRightPanel: renderModelRightPanel,
      renderAnimFramePanel: renderAnimFramePanel,
      renderClipEditorCardHtml: renderClipEditorCardHtml,
      wireClipEditorCard: wireClipEditorCard
    };
  }

  win.AzMmdEdit = {
    createController: createController,
    smartPartName: smartPartName
  };
})(typeof window !== "undefined" ? window : globalThis);
