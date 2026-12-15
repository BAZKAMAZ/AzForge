/* ==========================================================================
 * AzForge Studio — WebGL 2.0 / 1.0 3D Room Renderer & Asset Cache
 * (custom/level/room-gl.js)
 *
 * Ports RoomRenderer.cpp: lightmap 2x modulation pass, opaque/add/mul/alpha
 * draw queues, MMD static/entity model cache, TGA/BMP/PNG/JPG texture cache,
 * and CSS-pixel projection / raycasting / AABB screen bounds.
 * ========================================================================== */
(function (win) {
  "use strict";

  var VS_SRC = [
    "attribute vec3 aPos;",
    "attribute vec2 aUv;",
    "uniform mat4 uWvp;",
    "varying vec2 vUv;",
    "void main() {",
    "  gl_Position = uWvp * vec4(aPos, 1.0);",
    "  vUv = aUv;",
    "}"
  ].join("\n");

  var FS_SRC = [
    "precision mediump float;",
    "varying vec2 vUv;",
    "uniform sampler2D uTex;",
    "uniform vec4 uTint;",
    "void main() {",
    "  gl_FragColor = texture2D(uTex, vUv) * uTint;",
    "}"
  ].join("\n");

  var QUAD_INDICES = new Uint16Array([0, 1, 2, 0, 2, 3]);
  var AMBIENT_LIGHT = 0.12;
  var AMBIENT_DARK = 0.02;

  function normRel(p) {
    return String(p || "").replace(/\\/g, "/").replace(/^\/+/, "").trim();
  }

  function extOf(p) {
    var s = normRel(p).toLowerCase();
    var d = s.lastIndexOf(".");
    return d === -1 ? "" : s.slice(d);
  }

  function isPow2(v) {
    return v > 0 && (v & (v - 1)) === 0;
  }

  function nextPow2(v) {
    var p = 1;
    while (p < v && p < 2048) p <<= 1;
    return p;
  }

  function decodeImageToCanvas(u8, relPath) {
    var ext = extOf(relPath);
    if (ext === ".tga" && win.AzTextureCodec && typeof win.AzTextureCodec.decodeTga === "function") {
      try {
        var tga = win.AzTextureCodec.decodeTga(u8);
        var pix = tga && (tga.rgba || tga.pixels);
        if (tga && pix && tga.width > 0 && tga.height > 0) {
          var c = document.createElement("canvas");
          c.width = tga.width;
          c.height = tga.height;
          var ctx = c.getContext("2d");
          var imgData = ctx.createImageData(tga.width, tga.height);
          imgData.data.set(pix);
          ctx.putImageData(imgData, 0, 0);
          return Promise.resolve(c);
        }
      } catch (_) {}
      return Promise.resolve(null);
    }

    return new Promise(function (resolve) {
      var mime = ext === ".png" ? "image/png"
        : (ext === ".jpg" || ext === ".jpeg") ? "image/jpeg"
        : ext === ".bmp" ? "image/bmp"
        : ext === ".webp" ? "image/webp"
        : "application/octet-stream";
      var url = URL.createObjectURL(new Blob([u8], { type: mime }));
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth || img.width || 0;
        var h = img.naturalHeight || img.height || 0;
        URL.revokeObjectURL(url);
        if (w <= 0 || h <= 0) { resolve(null); return; }
        var c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        c.getContext("2d").drawImage(img, 0, 0);
        resolve(c);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    });
  }

  function parseMmdFirstFrame(u8) {
    if (!u8 || u8.length < 20) return null;
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var numVerts = dv.getUint32(8, true);
    var numIndices = dv.getUint32(16, true);
    var vOff = 20;
    var vBytes = numVerts * 32;
    var iOff = vOff + vBytes;
    var iBytes = numIndices * 2;
    if (!numVerts || !numIndices || iOff + iBytes > u8.length) return null;

    var verts = new Float32Array(numVerts * 8);
    var bmin = [1e9, 1e9, 1e9];
    var bmax = [-1e9, -1e9, -1e9];
    for (var i = 0; i < numVerts; i++) {
      var o = i * 8;
      var bo = vOff + i * 32;
      var x = dv.getFloat32(bo + 0, true);
      var y = dv.getFloat32(bo + 4, true);
      var z = dv.getFloat32(bo + 8, true);
      verts[o + 0] = x;
      verts[o + 1] = y;
      verts[o + 2] = z;
      verts[o + 3] = dv.getFloat32(bo + 12, true);
      verts[o + 4] = dv.getFloat32(bo + 16, true);
      verts[o + 5] = dv.getFloat32(bo + 20, true);
      verts[o + 6] = dv.getFloat32(bo + 24, true);
      verts[o + 7] = dv.getFloat32(bo + 28, true);
      if (x < bmin[0]) bmin[0] = x; if (x > bmax[0]) bmax[0] = x;
      if (y < bmin[1]) bmin[1] = y; if (y > bmax[1]) bmax[1] = y;
      if (z < bmin[2]) bmin[2] = z; if (z > bmax[2]) bmax[2] = z;
    }
    var indices = new Uint16Array(numIndices);
    for (var k = 0; k < numIndices; k++) {
      indices[k] = dv.getUint16(iOff + k * 2, true);
    }
    return { vertices: verts, indices: indices, bmin: bmin, bmax: bmax, ok: true };
  }

  function createRoomRenderer(canvas, opts) {
    opts = opts || {};
    var RC = win.AzRoomCore;
    var RMat4 = RC.RMat4;
    var resolveBytes = opts.resolveBytes || function () { return null; };
    var onAssetReady = opts.onAssetReady || function () {};

    var attrs = { alpha: false, antialias: true, depth: true, preserveDrawingBuffer: false };
    var isWebGL2 = false;
    var gl = null;
    try {
      gl = canvas.getContext("webgl2", attrs);
      if (gl) isWebGL2 = true;
    } catch (_) {}
    if (!gl) {
      try {
        gl = canvas.getContext("webgl", attrs) || canvas.getContext("experimental-webgl", attrs);
      } catch (_) {}
    }

    var prog = null, aPos = -1, aUv = -1, uWvp = null, uTex = null, uTint = null;
    var vbo = null, ibo = null, whiteTex = null, lightmapTex = null;
    var disposed = false;

    function compile(type, src) {
      var sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    }

    if (gl) {
      var vs = compile(gl.VERTEX_SHADER, VS_SRC);
      var fs = compile(gl.FRAGMENT_SHADER, FS_SRC);
      if (vs && fs) {
        prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          gl.deleteProgram(prog);
          prog = null;
        }
      }
      if (prog) {
        aPos = gl.getAttribLocation(prog, "aPos");
        aUv = gl.getAttribLocation(prog, "aUv");
        uWvp = gl.getUniformLocation(prog, "uWvp");
        uTex = gl.getUniformLocation(prog, "uTex");
        uTint = gl.getUniformLocation(prog, "uTint");
        vbo = gl.createBuffer();
        ibo = gl.createBuffer();

        whiteTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, whiteTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      }
    }

    var texCache = Object.create(null);    // key -> { status, tex, canvas, dataUrl }
    var modelCache = Object.create(null);  // key -> model | null
    var roomRef = null;
    var decorStatics = null;
    var decorLights = null;
    var shellEdit = null;
    var liveShell = null;
    var liveLightmap = null;
    var floorTexRel = "";
    var wallTexRel = "";
    var isDark = false;
    var lightmapDirty = true;
    var queue = [];

    var layers = { shell: true, lightmap: true, statics: true };
    var layerDim = { shell: 1.0, statics: 1.0, ctrls: 1.0, entities: 1.0 };
    var viewProj = RMat4.identity();
    var viewProjInv = RMat4.identity();
    var cssW = 1, cssH = 1;

    function uploadCanvasToTex(srcCanvas, repeat) {
      if (!gl || disposed) return null;
      var upload = srcCanvas;
      if (repeat && !isWebGL2 && (!isPow2(srcCanvas.width) || !isPow2(srcCanvas.height))) {
        var c2 = document.createElement("canvas");
        c2.width = nextPow2(srcCanvas.width);
        c2.height = nextPow2(srcCanvas.height);
        c2.getContext("2d").drawImage(srcCanvas, 0, 0, c2.width, c2.height);
        upload = c2;
      }
      var tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, upload);
      var wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return tex;
    }

    function requestTexture(rel) {
      var key = normRel(rel).toLowerCase();
      if (!key) return null;
      var entry = texCache[key];
      if (entry) return entry;
      entry = { status: "loading", tex: null, canvas: null, dataUrl: "" };
      texCache[key] = entry;
      var bytes = resolveBytes(rel);
      if (!bytes) {
        entry.status = "missing";
        return entry;
      }
      decodeImageToCanvas(bytes, rel).then(function (c) {
        if (disposed) return;
        if (!c) {
          entry.status = "missing";
          return;
        }
        entry.canvas = c;
        entry.tex = uploadCanvasToTex(c, true);
        entry.status = "ok";
        onAssetReady(key);
      });
      return entry;
    }

    function getTexture(rel) {
      var e = requestTexture(rel);
      return (e && e.status === "ok") ? e.tex : null;
    }

    function getTextureUrl(rel) {
      var e = requestTexture(rel);
      if (!e || e.status !== "ok" || !e.canvas) return "";
      if (!e.dataUrl) {
        try { e.dataUrl = e.canvas.toDataURL("image/png"); } catch (_) { e.dataUrl = ""; }
      }
      return e.dataUrl;
    }

    function getTextureCanvas(rel) {
      var e = requestTexture(rel);
      return (e && e.status === "ok" && e.canvas) ? e.canvas : null;
    }

    function getModel(rel) {
      var key = normRel(rel).toLowerCase();
      if (!key) return null;
      if (Object.prototype.hasOwnProperty.call(modelCache, key)) return modelCache[key];
      var bytes = resolveBytes(rel);
      var mdl = bytes ? parseMmdFirstFrame(bytes) : null;
      modelCache[key] = mdl;
      return mdl;
    }

    function clearAssetCache() {
      if (gl) {
        Object.keys(texCache).forEach(function (k) {
          if (texCache[k] && texCache[k].tex) {
            try { gl.deleteTexture(texCache[k].tex); } catch (_) {}
          }
        });
      }
      texCache = Object.create(null);
      modelCache = Object.create(null);
    }

    function setRoom(room, floorTex, wallTex, dark) {
      if (room !== roomRef) {
        liveShell = null;
        liveLightmap = null;
        lightmapDirty = true;
      }
      roomRef = room || null;
      floorTexRel = floorTex || "";
      wallTexRel = wallTex || "";
      isDark = !!dark;
    }

    function invalidateRoom() {
      lightmapDirty = true;
    }

    function setDecor(statics, lights) {
      decorStatics = statics || null;
      decorLights = lights || null;
    }

    function setShellEdit(edit) {
      shellEdit = edit || null;
    }

    function setLiveShell(shell) {
      liveShell = shell || null;
    }

    function setLiveLightmap(rgba) {
      liveLightmap = rgba || null;
      lightmapDirty = true;
    }

    function setLayerDim(dim) {
      layerDim.shell = (dim && dim.shell != null) ? dim.shell : 1.0;
      layerDim.statics = (dim && dim.statics != null) ? dim.statics : 1.0;
      layerDim.ctrls = (dim && dim.ctrls != null) ? dim.ctrls : 1.0;
      layerDim.entities = (dim && dim.entities != null) ? dim.entities : 1.0;
    }

    function staticTint(x, y, z) {
      var c = isDark ? AMBIENT_DARK : AMBIENT_LIGHT;
      var out = [c, c, c, 1.0];
      var lights = decorLights || (roomRef ? roomRef.lights : null);
      if (!lights) return out;
      for (var i = 0; i < lights.length; i++) {
        var l = lights[i];
        var dx = x - l.pos[0], dy = y - l.pos[1], dz = z - l.pos[2];
        var dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dist >= l.range || l.range <= 0) continue;
        var att = 1.0 - dist / l.range;
        out[0] += l.color[0] * att;
        out[1] += l.color[1] * att;
        out[2] += l.color[2] * att;
      }
      out[0] = Math.min(out[0], 1.0);
      out[1] = Math.min(out[1], 1.0);
      out[2] = Math.min(out[2], 1.0);
      return out;
    }

    function queueModel(model, textureRel, world, tint, blend, cat) {
      if (!model || !model.ok) return;
      var tex = getTexture(textureRel);
      if (!tex && textureRel) return;
      queue.push({
        vertices: model.vertices,
        indices: model.indices,
        tex: tex || whiteTex,
        world: world,
        tint: tint || [1, 1, 1, 1],
        blend: blend || "solid",
        cat: cat || "entities"
      });
    }

    function queueRaw(vertices, indices, textureRel, world, tint, blend, cat) {
      if (!vertices || !indices || !vertices.length || !indices.length) return;
      var tex = getTexture(textureRel);
      if (!tex && textureRel) return;
      queue.push({
        vertices: vertices,
        indices: indices,
        tex: tex || whiteTex,
        world: world || RMat4.identity(),
        tint: tint || [1, 1, 1, 1],
        blend: blend || "solid",
        cat: cat || "entities"
      });
    }

    function queueScene(scene) {
      if (!scene) return;
      for (var i = 0; i < scene.meshes.length; i++) {
        var m = scene.meshes[i];
        var tint = staticTint(m.x, m.y, m.z);
        if (m.translucent) tint[3] = 0.5;
        queueModel(getModel(m.model), m.texture, m.world, tint, m.translucent ? "alpha" : "solid", "ctrls");
      }
      for (var j = 0; j < scene.quads.length; j++) {
        var q = scene.quads[j];
        queueRaw(q.vertices, QUAD_INDICES, q.texture, RMat4.identity(), q.tint, q.blend, "ctrls");
      }
    }

    function applyBlend(mode) {
      if (mode === "solid") {
        gl.disable(gl.BLEND);
        gl.depthMask(true);
      } else {
        gl.enable(gl.BLEND);
        gl.depthMask(false);
        if (mode === "lightmap") {
          gl.blendFuncSeparate(gl.DST_COLOR, gl.SRC_COLOR, gl.ZERO, gl.ONE);
        } else if (mode === "add") {
          gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
        } else if (mode === "add_alpha") {
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ZERO, gl.ONE);
        } else if (mode === "mul") {
          gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.ZERO, gl.ONE);
        } else {
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
        }
      }
    }

    function drawCall(d) {
      if (!d.vertices || !d.indices || !d.indices.length) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, d.vertices, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(aUv);
      gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 32, 24);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, d.indices, gl.DYNAMIC_DRAW);

      var wvp = d.world ? RMat4.mul(d.world, viewProj) : viewProj;
      gl.uniformMatrix4fv(uWvp, false, wvp);
      gl.uniform4f(uTint, d.tint[0], d.tint[1], d.tint[2], d.tint[3]);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, d.tex || whiteTex);
      gl.uniform1i(uTex, 0);

      applyBlend(d.blend);
      gl.drawElements(gl.TRIANGLES, d.indices.length, gl.UNSIGNED_SHORT, 0);
    }

    function syncLightmapTex() {
      if (!lightmapDirty || !gl) return;
      lightmapDirty = false;
      if (lightmapTex) {
        gl.deleteTexture(lightmapTex);
        lightmapTex = null;
      }
      var S = RC.LIGHTMAP_SIZE;
      var srcLm = (liveLightmap && liveLightmap.length === S * S * 4)
        ? liveLightmap
        : (roomRef && roomRef.lightmap && roomRef.lightmap.length === S * S * 4 ? roomRef.lightmap : null);
      if (srcLm) {
        lightmapTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, lightmapTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, S, S, 0, gl.RGBA, gl.UNSIGNED_BYTE, srcLm);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      }
    }

    function render(widthCss, heightCss, camera) {
      cssW = Math.max(8, Math.round(widthCss));
      cssH = Math.max(8, Math.round(heightCss));
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var bw = Math.round(cssW * dpr);
      var bh = Math.round(cssH * dpr);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }

      var aspect = cssW / cssH;
      var view = RMat4.lookAtRH(camera.eye, camera.look, [0, 1, 0]);
      var proj = camera.ortho
        ? RMat4.orthoRH_GL(camera.orthoH * aspect, camera.orthoH, 0.01, 100.0)
        : RMat4.perspectiveFovRH_GL(camera.fovY || 1.0471976, aspect, 0.1, 100.0);
      viewProj = RMat4.mul(view, proj);
      viewProjInv = RMat4.inverse(viewProj);

      if (!gl || !prog) {
        queue.length = 0;
        return false;
      }

      syncLightmapTex();

      gl.viewport(0, 0, bw, bh);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.clearColor(0.055, 0.058, 0.08, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(prog);

      var white = [1, 1, 1, 1];
      var shDim = layerDim.shell;
      var shTint = shDim < 0.999 ? [shDim, shDim, shDim, 1] : white;
      if (roomRef && layers.shell) {
        var lmMesh = liveShell ? liveShell.lightmapMesh : (shellEdit ? shellEdit.lightmapMesh : roomRef.lightmapMesh);
        var geom = liveShell ? liveShell.geometry : (shellEdit ? shellEdit.geometry : roomRef.geometry);
        var bwMesh = liveShell ? liveShell.backWall : roomRef.backWall;
        var hasBw = liveShell ? liveShell.hasBackWall : roomRef.hasBackWall;
        var lit = !!(layers.lightmap && lightmapTex && !RC.isMeshEmpty(lmMesh));
        if (lit) {
          drawCall({ vertices: lmMesh.vertices, indices: lmMesh.indices, tex: lightmapTex, world: null, tint: white, blend: "solid" });
        }
        var over = lit ? "lightmap" : "solid";
        var fTex = getTexture(floorTexRel) || whiteTex;
        var wTex = getTexture(wallTexRel) || whiteTex;
        if (!RC.isMeshEmpty(geom)) {
          drawCall({ vertices: geom.vertices, indices: geom.indices, tex: fTex, world: null, tint: shTint, blend: over });
        }
        if (hasBw && !RC.isMeshEmpty(bwMesh)) {
          drawCall({ vertices: bwMesh.vertices, indices: bwMesh.indices, tex: wTex, world: null, tint: shTint, blend: over });
        }
        if (!liveShell && shellEdit && !RC.isMeshEmpty(shellEdit.added)) {
          drawCall({ vertices: shellEdit.added.vertices, indices: shellEdit.added.indices, tex: fTex, world: null, tint: shTint, blend: "solid" });
        }
      }

      var stDim = layerDim.statics;
      var statics = decorStatics || (roomRef ? roomRef.statics : null);
      if (statics && layers.statics) {
        for (var pass = 0; pass < 3; pass++) {
          for (var si = 0; si < statics.length; si++) {
            var s = statics[si];
            var kind = s.alpha === 0 ? 0 : (s.alpha === 2 ? 2 : 1);
            if (kind !== pass) continue;
            var mdl = getModel(s.model);
            if (!mdl || !mdl.ok) continue;
            var sTex = getTexture(s.texture);
            if (!sTex && s.texture) continue;
            var sTint = pass === 0 ? staticTint(s.matrix[12], s.matrix[13], s.matrix[14]) : [1, 1, 1, 1];
            if (stDim < 0.999 && pass !== 2) {
              sTint = [sTint[0] * stDim, sTint[1] * stDim, sTint[2] * stDim, sTint[3]];
            }
            drawCall({
              vertices: mdl.vertices,
              indices: mdl.indices,
              tex: sTex || whiteTex,
              world: s.matrix,
              tint: sTint,
              blend: pass === 0 ? "solid" : (pass === 1 ? "add" : "mul")
            });
          }
        }
      }

      // Draw opaque queued items first, then translucent/additive
      var applyQueueDim = function (item) {
        var d = item.cat === "ctrls" ? layerDim.ctrls : layerDim.entities;
        if (d >= 0.999) return item;
        var t = item.tint || white;
        return {
          vertices: item.vertices,
          indices: item.indices,
          tex: item.tex,
          world: item.world,
          tint: [t[0] * d, t[1] * d, t[2] * d, t[3]],
          blend: item.blend
        };
      };
      for (var q0 = 0; q0 < queue.length; q0++) {
        if (queue[q0].blend === "solid") drawCall(applyQueueDim(queue[q0]));
      }
      for (var q1 = 0; q1 < queue.length; q1++) {
        if (queue[q1].blend !== "solid") drawCall(applyQueueDim(queue[q1]));
      }
      queue.length = 0;
      gl.depthMask(true);
      return true;
    }

    function project(world) {
      var c = RMat4.transform(viewProj, world);
      if (c[3] <= 1e-6 || !cssW) return null;
      return [
        (c[0] / c[3] * 0.5 + 0.5) * cssW,
        (0.5 - c[1] / c[3] * 0.5) * cssH
      ];
    }

    function ray(sx, sy) {
      if (!cssW || !viewProjInv) return null;
      var nx = (sx / cssW) * 2.0 - 1.0;
      var ny = 1.0 - (sy / cssH) * 2.0;
      var a = RMat4.transform(viewProjInv, [nx, ny, -1.0]);
      var b = RMat4.transform(viewProjInv, [nx, ny, 1.0]);
      if (Math.abs(a[3]) < 1e-9 || Math.abs(b[3]) < 1e-9) return null;
      var origin = [a[0] / a[3], a[1] / a[3], a[2] / a[3]];
      var dir = [b[0] / b[3] - origin[0], b[1] / b[3] - origin[1], b[2] / b[3] - origin[2]];
      RMat4.normalize(dir);
      return { origin: origin, dir: dir };
    }

    function unprojectToZ(sx, sy, z) {
      if (!cssW || !viewProjInv) return null;
      var nx = (sx / cssW) * 2.0 - 1.0;
      var ny = 1.0 - (sy / cssH) * 2.0;
      var a = RMat4.transform(viewProjInv, [nx, ny, -1.0]);
      var b = RMat4.transform(viewProjInv, [nx, ny, 1.0]);
      if (Math.abs(a[3]) < 1e-9 || Math.abs(b[3]) < 1e-9) return null;
      var ax = a[0] / a[3], ay = a[1] / a[3], az = a[2] / a[3];
      var bx = b[0] / b[3], by = b[1] / b[3], bz = b[2] / b[3];
      var dz = bz - az;
      if (Math.abs(dz) < 1e-9) return null;
      var t = (z - az) / dz;
      return [ax + (bx - ax) * t, ay + (by - ay) * t, az + dz * t];
    }

    function screenBounds(model, world) {
      if (!model || !model.ok) return null;
      var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      var any = false;
      for (var c = 0; c < 8; c++) {
        var local = [
          (c & 1) ? model.bmax[0] : model.bmin[0],
          (c & 2) ? model.bmax[1] : model.bmin[1],
          (c & 4) ? model.bmax[2] : model.bmin[2]
        ];
        var w4 = RMat4.transform(world, local);
        var p = project([w4[0], w4[1], w4[2]]);
        if (!p) continue;
        if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
        if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
        any = true;
      }
      return any ? [x0, y0, x1, y1] : null;
    }

    function dispose() {
      disposed = true;
      clearAssetCache();
      if (gl) {
        if (lightmapTex) try { gl.deleteTexture(lightmapTex); } catch (_) {}
        if (whiteTex) try { gl.deleteTexture(whiteTex); } catch (_) {}
        if (vbo) try { gl.deleteBuffer(vbo); } catch (_) {}
        if (ibo) try { gl.deleteBuffer(ibo); } catch (_) {}
        if (prog) try { gl.deleteProgram(prog); } catch (_) {}
      }
      gl = null;
      prog = null;
    }

    return {
      isAvailable: function () { return !!(gl && prog); },
      layers: layers,
      setRoom: setRoom,
      invalidateRoom: invalidateRoom,
      setDecor: setDecor,
      setShellEdit: setShellEdit,
      setLiveShell: setLiveShell,
      setLiveLightmap: setLiveLightmap,
      setLayerDim: setLayerDim,
      getTexture: getTexture,
      getTextureUrl: getTextureUrl,
      getTextureCanvas: getTextureCanvas,
      getModel: getModel,
      clearAssetCache: clearAssetCache,
      staticTint: staticTint,
      queue: queueModel,
      queueRaw: queueRaw,
      queueScene: queueScene,
      render: render,
      project: project,
      ray: ray,
      unprojectToZ: unprojectToZ,
      screenBounds: screenBounds,
      dispose: dispose
    };
  }

  win.AzRoomGl = {
    create: createRoomRenderer,
    parseMmdFirstFrame: parseMmdFirstFrame
  };
})(typeof window !== "undefined" ? window : globalThis);
