/* AzForge Studio — .mmd / .azm Binary Codec, Animation Script Parser & OBJ/GLB Exporter */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.AzMmdCodec = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  var AZM_MAGIC = 0x314D5A41; // 'AZM1'
  var AXIS_NAMES = ["+X", "-X", "+Y", "-Y", "+Z", "-Z"];
  var BLEND_NAMES = ["NONE", "BLEND", "ADD", "MUL"];

  var utf8Dec = (typeof TextDecoder !== "undefined") ? new TextDecoder("utf-8") : null;
  var utf8Enc = (typeof TextEncoder !== "undefined") ? new TextEncoder() : null;

  function toUint8(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    throw new Error("Expected Uint8Array or ArrayBuffer");
  }

  function encodeUtf8(str) {
    if (utf8Enc) return utf8Enc.encode(str);
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
      else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
        var c2 = str.charCodeAt(++i);
        var cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
        out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
      } else {
        out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
      }
    }
    return new Uint8Array(out);
  }

  function decodeUtf8Slice(u8, start, end) {
    if (end <= start) return "";
    var slice = u8.subarray(start, end);
    if (utf8Dec) {
      try { return utf8Dec.decode(slice); } catch (_) {}
    }
    var s = "";
    for (var i = 0; i < slice.length; i++) s += String.fromCharCode(slice[i]);
    return s;
  }

  function makeBounds(minX, minY, minZ, maxX, maxY, maxZ) {
    if (!isFinite(minX) || !isFinite(maxX) || minX > maxX) {
      return {
        valid: false,
        min: [0, 0, 0],
        max: [0, 0, 0],
        center: [0, 0, 0],
        size: [0, 0, 0],
        radius: 0.5
      };
    }
    var cx = (minX + maxX) * 0.5;
    var cy = (minY + maxY) * 0.5;
    var cz = (minZ + maxZ) * 0.5;
    var sx = maxX - minX;
    var sy = maxY - minY;
    var sz = maxZ - minZ;
    var r = Math.sqrt(sx * sx + sy * sy + sz * sz) * 0.5;
    return {
      valid: true,
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
      center: [cx, cy, cz],
      size: [sx, sy, sz],
      radius: r > 1e-6 ? r : 0.5
    };
  }

  function computeVertsBounds(verts, numVerts) {
    var minX = Infinity, minY = Infinity, minZ = Infinity;
    var maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    var count = numVerts == null ? Math.floor(verts.length / 8) : numVerts;
    for (var i = 0; i < count; i++) {
      var o = i * 8;
      var x = verts[o], y = verts[o + 1], z = verts[o + 2];
      if (!isFinite(x) || !isFinite(y) || !isFinite(z)) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    return makeBounds(minX, minY, minZ, maxX, maxY, maxZ);
  }

  /* ---------- Connected Mesh Components ---------- */
  function buildConnectedParts(numVerts, indices, verts) {
    var triCount = Math.floor((indices ? indices.length : 0) / 3);
    if (!numVerts || !triCount) return [];

    var parent = new Int32Array(numVerts);
    var rank = new Uint8Array(numVerts);
    for (var i = 0; i < numVerts; i++) parent[i] = i;

    function find(x) {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    }
    function unite(a, b) {
      var ra = find(a), rb = find(b);
      if (ra === rb) return;
      if (rank[ra] < rank[rb]) parent[ra] = rb;
      else if (rank[ra] > rank[rb]) parent[rb] = ra;
      else { parent[rb] = ra; rank[ra]++; }
    }

    for (var t = 0; t < triCount; t++) {
      var i0 = indices[t * 3];
      var i1 = indices[t * 3 + 1];
      var i2 = indices[t * 3 + 2];
      if (i0 < numVerts && i1 < numVerts && i2 < numVerts) {
        unite(i0, i1);
        unite(i1, i2);
      }
    }

    var map = Object.create(null);
    var groups = [];
    for (var t2 = 0; t2 < triCount; t2++) {
      var a = indices[t2 * 3];
      var b = indices[t2 * 3 + 1];
      var c = indices[t2 * 3 + 2];
      if (a >= numVerts || b >= numVerts || c >= numVerts) continue;
      var r = find(a);
      var g = map[r];
      if (!g) {
        g = { tris: [], vertSet: Object.create(null), vertCount: 0 };
        map[r] = g;
        groups.push(g);
      }
      g.tris.push(a, b, c);
      if (!g.vertSet[a]) { g.vertSet[a] = 1; g.vertCount++; }
      if (!g.vertSet[b]) { g.vertSet[b] = 1; g.vertCount++; }
      if (!g.vertSet[c]) { g.vertSet[c] = 1; g.vertCount++; }
    }

    groups.sort(function (x, y) { return y.tris.length - x.tris.length; });

    var useU32 = numVerts > 65535;
    var allMinX = Infinity, allMaxX = -Infinity, allMinY = Infinity, allMaxY = -Infinity;
    if (verts) {
      for (var vi = 0; vi < numVerts; vi++) {
        var avx = verts[vi * 8], avy = verts[vi * 8 + 1];
        if (!isFinite(avx) || !isFinite(avy)) continue;
        if (avx < allMinX) allMinX = avx; if (avx > allMaxX) allMaxX = avx;
        if (avy < allMinY) allMinY = avy; if (avy > allMaxY) allMaxY = avy;
      }
    }
    var spanX = Math.max(1e-6, allMaxX - allMinX);
    var spanY = Math.max(1e-6, allMaxY - allMinY);

    return groups.map(function (g, idx) {
      var arr = useU32 ? new Uint32Array(g.tris) : new Uint16Array(g.tris);
      var minX = Infinity, minY = Infinity, minZ = Infinity;
      var maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      var keys = Object.keys(g.vertSet);
      var vList = new Int32Array(keys.length);
      var sumX = 0, sumY = 0;
      for (var k = 0; k < keys.length; k++) {
        var vIdx = keys[k] | 0;
        vList[k] = vIdx;
        if (verts) {
          var vo = vIdx * 8;
          var vx = verts[vo], vy = verts[vo + 1], vz = verts[vo + 2];
          sumX += vx; sumY += vy;
          if (vx < minX) minX = vx; if (vy < minY) minY = vy; if (vz < minZ) minZ = vz;
          if (vx > maxX) maxX = vx; if (vy > maxY) maxY = vy; if (vz > maxZ) maxZ = vz;
        }
      }
      vList.sort();
      var relX = (verts && keys.length && isFinite(allMinX)) ? ((sumX / keys.length) - allMinX) / spanX : 0.5;
      var relY = (verts && keys.length && isFinite(allMinY)) ? ((sumY / keys.length) - allMinY) / spanY : 0.5;
      return {
        id: idx,
        name: "Part " + (idx + 1),
        relX: relX,
        relY: relY,
        triCount: arr.length / 3,
        vertCount: g.vertCount,
        verts: vList,
        indices: arr,
        bounds: makeBounds(minX, minY, minZ, maxX, maxY, maxZ),
        hiddenByDefault: false
      };
    });
  }

  function buildAdjacency(numVerts, indices) {
    var sets = new Array(numVerts);
    for (var i = 0; i < numVerts; i++) sets[i] = [];
    var n = Math.floor((indices ? indices.length : 0) / 3);
    function link(a, b) {
      if (a === b || a >= numVerts || b >= numVerts) return;
      var arr = sets[a];
      if (arr.indexOf(b) === -1) arr.push(b);
    }
    for (var t = 0; t < n; t++) {
      var a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2];
      link(a, b); link(b, a);
      link(b, c); link(c, b);
      link(c, a); link(a, c);
    }
    return sets;
  }

  /* ---------- .MMD Parser & Serializer ---------- */
  function parseMmd(input) {
    var u8 = toUint8(input);
    if (u8.byteLength < 20) {
      throw new Error("MMD file too small (" + u8.byteLength + " B, expected >= 20 B)");
    }
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var version = dv.getUint16(0, true);
    var magic = dv.getUint16(2, true);
    var numFrames = dv.getUint32(4, true);
    var numVerts = dv.getUint32(8, true);
    var numTris = dv.getUint32(12, true);
    var numIndices = dv.getUint32(16, true);

    if (numVerts > 2000000 || numIndices > 6000000 || numFrames > 100000) {
      throw new Error("Invalid MMD header values (frames=" + numFrames + ", verts=" + numVerts + ", indices=" + numIndices + ")");
    }

    var vertBytes = numVerts * 32;
    var idxBytes = numIndices * 2;
    var perFrame = vertBytes + idxBytes;
    var payloadLen = u8.byteLength - 20;
    var availFrames = perFrame > 0 ? Math.min(numFrames, Math.floor(payloadLen / perFrame)) : 0;
    var truncated = availFrames < numFrames;
    var expectedBytes = 20 + numFrames * perFrame;
    var trailingBytes = Math.max(0, u8.byteLength - (20 + availFrames * perFrame));

    var frames = new Array(availFrames);
    var frameBounds = new Array(availFrames);
    var gMinX = Infinity, gMinY = Infinity, gMinZ = Infinity;
    var gMaxX = -Infinity, gMaxY = -Infinity, gMaxZ = -Infinity;

    var off = 20;
    for (var f = 0; f < availFrames; f++) {
      var verts = new Float32Array(numVerts * 8);
      var fMinX = Infinity, fMinY = Infinity, fMinZ = Infinity;
      var fMaxX = -Infinity, fMaxY = -Infinity, fMaxZ = -Infinity;
      for (var v = 0; v < numVerts; v++) {
        var vo = v * 8;
        var x = dv.getFloat32(off, true);
        var y = dv.getFloat32(off + 4, true);
        var z = dv.getFloat32(off + 8, true);
        verts[vo] = x;
        verts[vo + 1] = y;
        verts[vo + 2] = z;
        verts[vo + 3] = dv.getFloat32(off + 12, true);
        verts[vo + 4] = dv.getFloat32(off + 16, true);
        verts[vo + 5] = dv.getFloat32(off + 20, true);
        verts[vo + 6] = dv.getFloat32(off + 24, true);
        verts[vo + 7] = dv.getFloat32(off + 28, true);
        off += 32;
        if (isFinite(x) && isFinite(y) && isFinite(z)) {
          if (x < fMinX) fMinX = x; if (y < fMinY) fMinY = y; if (z < fMinZ) fMinZ = z;
          if (x > fMaxX) fMaxX = x; if (y > fMaxY) fMaxY = y; if (z > fMaxZ) fMaxZ = z;
        }
      }
      var indices = new Uint16Array(numIndices);
      for (var k = 0; k < numIndices; k++) {
        indices[k] = dv.getUint16(off, true);
        off += 2;
      }
      frames[f] = { verts: verts, indices: indices, colors: null };
      var fb = makeBounds(fMinX, fMinY, fMinZ, fMaxX, fMaxY, fMaxZ);
      frameBounds[f] = fb;
      if (fb.valid) {
        if (fMinX < gMinX) gMinX = fMinX; if (fMinY < gMinY) gMinY = fMinY; if (fMinZ < gMinZ) gMinZ = fMinZ;
        if (fMaxX > gMaxX) gMaxX = fMaxX; if (fMaxY > gMaxY) gMaxY = fMaxY; if (fMaxZ > gMaxZ) gMaxZ = fMaxZ;
      }
    }

    var parts = availFrames > 0
      ? buildConnectedParts(numVerts, frames[0].indices, frames[0].verts)
      : [];

    var sameIndices = true;
    if (availFrames > 1) {
      var refIdx = frames[0].indices;
      for (var f2 = 1; f2 < availFrames && sameIndices; f2++) {
        var cur = frames[f2].indices;
        for (var j = 0; j < numIndices; j++) {
          if (cur[j] !== refIdx[j]) { sameIndices = false; break; }
        }
      }
    }

    return {
      format: "mmd",
      version: version,
      magic: magic,
      declaredFrames: numFrames,
      numFrames: availFrames,
      numVerts: numVerts,
      numTris: numTris || Math.floor(numIndices / 3),
      numIndices: numIndices,
      perFrameBytes: perFrame,
      expectedBytes: expectedBytes,
      byteLength: u8.byteLength,
      truncated: truncated,
      trailingBytes: trailingBytes,
      sameIndicesAcrossFrames: sameIndices,
      upAxis: 2, // +Y
      forwardAxis: 4, // +Z
      unitsPerMetre: 1,
      name: "",
      frames: frames,
      frameBounds: frameBounds,
      bounds: makeBounds(gMinX, gMinY, gMinZ, gMaxX, gMaxY, gMaxZ),
      parts: parts,
      materials: [],
      submeshes: [],
      collisions: [],
      points: [],
      hasVertexColors: false
    };
  }

  function serializeMmd(model) {
    if (!model || model.format !== "mmd") {
      throw new Error("Expected MMD model object");
    }
    var frames = model.frames || [];
    var numFrames = frames.length;
    var numVerts = model.numVerts | 0;
    var numIndices = model.numIndices | 0;
    var numTris = model.numTris != null ? (model.numTris | 0) : Math.floor(numIndices / 3);
    var total = 20 + numFrames * (numVerts * 32 + numIndices * 2);
    var out = new Uint8Array(total);
    var dv = new DataView(out.buffer);
    dv.setUint16(0, (model.version != null ? model.version : 1) & 0xFFFF, true);
    dv.setUint16(2, (model.magic || 0) & 0xFFFF, true);
    dv.setUint32(4, numFrames >>> 0, true);
    dv.setUint32(8, numVerts >>> 0, true);
    dv.setUint32(12, numTris >>> 0, true);
    dv.setUint32(16, numIndices >>> 0, true);

    var off = 20;
    for (var f = 0; f < numFrames; f++) {
      var fr = frames[f];
      var verts = fr.verts;
      for (var v = 0; v < numVerts; v++) {
        var vo = v * 8;
        dv.setFloat32(off, verts[vo], true);
        dv.setFloat32(off + 4, verts[vo + 1], true);
        dv.setFloat32(off + 8, verts[vo + 2], true);
        dv.setFloat32(off + 12, verts[vo + 3], true);
        dv.setFloat32(off + 16, verts[vo + 4], true);
        dv.setFloat32(off + 20, verts[vo + 5], true);
        dv.setFloat32(off + 24, verts[vo + 6], true);
        dv.setFloat32(off + 28, verts[vo + 7], true);
        off += 32;
      }
      var indices = fr.indices;
      for (var k = 0; k < numIndices; k++) {
        dv.setUint16(off, indices[k] & 0xFFFF, true);
        off += 2;
      }
    }
    return out;
  }

  /* ---------- .AZM Parser (AZM1 chunked format) ---------- */
  function argbToRgbaFloat(argb) {
    var a = ((argb >>> 24) & 0xFF) / 255;
    var r = ((argb >>> 16) & 0xFF) / 255;
    var g = ((argb >>> 8) & 0xFF) / 255;
    var b = (argb & 0xFF) / 255;
    return [r, g, b, a];
  }

  function parseAzm(input) {
    var u8 = toUint8(input);
    if (u8.byteLength < 16) {
      throw new Error("AZM file too small (" + u8.byteLength + " B)");
    }
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var magic = dv.getUint32(0, true);
    if (magic !== AZM_MAGIC) {
      throw new Error("Invalid AZM magic: 0x" + magic.toString(16).toUpperCase());
    }
    var version = dv.getUint32(4, true);
    var chunkCount = dv.getUint32(8, true);
    var flags = dv.getUint32(12, true);

    var chunks = Object.create(null);
    var chunkList = [];
    var off = 16;
    for (var i = 0; i < chunkCount && off + 8 <= u8.byteLength; i++) {
      var idStr = String.fromCharCode(u8[off], u8[off + 1], u8[off + 2], u8[off + 3]);
      var sz = dv.getUint32(off + 4, true);
      var dataOff = off + 8;
      if (dataOff + sz > u8.byteLength) sz = Math.max(0, u8.byteLength - dataOff);
      var cInfo = { id: idStr, offset: dataOff, size: sz };
      chunks[idStr] = cInfo;
      chunkList.push(idStr);
      off = dataOff + sz;
    }

    var strs = chunks.STRS || null;
    function readStr(strOff) {
      if (!strs || strOff >= strs.size) return "";
      var start = strs.offset + strOff;
      var limit = strs.offset + strs.size;
      var end = start;
      while (end < limit && u8[end] !== 0) end++;
      return decodeUtf8Slice(u8, start, end);
    }

    var unitsPerMetre = 1;
    var forwardAxis = 4;
    var upAxis = 2;
    var modelName = "";
    var headBounds = null;
    if (chunks.HEAD && chunks.HEAD.size >= 40) {
      var ho = chunks.HEAD.offset;
      unitsPerMetre = dv.getFloat32(ho, true) || 1;
      forwardAxis = dv.getUint32(ho + 4, true);
      upAxis = dv.getUint32(ho + 8, true);
      headBounds = makeBounds(
        dv.getFloat32(ho + 12, true), dv.getFloat32(ho + 16, true), dv.getFloat32(ho + 20, true),
        dv.getFloat32(ho + 24, true), dv.getFloat32(ho + 28, true), dv.getFloat32(ho + 32, true)
      );
      modelName = readStr(dv.getUint32(ho + 36, true));
    }

    var numVerts = 0;
    var verts = new Float32Array(0);
    var colors = new Uint8Array(0);
    var hasVertexColors = false;
    if (chunks.VERT && chunks.VERT.size >= 8) {
      var vo = chunks.VERT.offset;
      var vc = dv.getUint32(vo, true);
      var vs = dv.getUint32(vo + 4, true);
      if (vs >= 32) {
        var maxV = Math.floor((chunks.VERT.size - 8) / vs);
        numVerts = Math.min(vc, maxV);
        verts = new Float32Array(numVerts * 8);
        colors = new Uint8Array(numVerts * 4);
        for (var vi = 0; vi < numVerts; vi++) {
          var ro = vo + 8 + vi * vs;
          var bo = vi * 8;
          verts[bo] = dv.getFloat32(ro, true);
          verts[bo + 1] = dv.getFloat32(ro + 4, true);
          verts[bo + 2] = dv.getFloat32(ro + 8, true);
          verts[bo + 3] = dv.getFloat32(ro + 12, true);
          verts[bo + 4] = dv.getFloat32(ro + 16, true);
          verts[bo + 5] = dv.getFloat32(ro + 20, true);
          verts[bo + 6] = dv.getFloat32(ro + 24, true);
          verts[bo + 7] = dv.getFloat32(ro + 28, true);
          var col = vs >= 36 ? dv.getUint32(ro + 32, true) : 0xFFFFFFFF;
          if (col !== 0xFFFFFFFF) hasVertexColors = true;
          var co = vi * 4;
          colors[co] = (col >>> 16) & 0xFF;     // R
          colors[co + 1] = (col >>> 8) & 0xFF;  // G
          colors[co + 2] = col & 0xFF;          // B
          colors[co + 3] = (col >>> 24) & 0xFF; // A
        }
      }
    }

    var indices = new Uint32Array(0);
    if (chunks.INDX && chunks.INDX.size >= 4) {
      var io = chunks.INDX.offset;
      var isz = chunks.INDX.size;
      var ic = dv.getUint32(io, true);
      if (isz === 4 + ic * 4) {
        indices = new Uint32Array(ic);
        for (var ii = 0; ii < ic; ii++) indices[ii] = dv.getUint32(io + 4 + ii * 4, true);
      } else if (isz === 4 + ic * 2) {
        indices = new Uint32Array(ic);
        for (var ii2 = 0; ii2 < ic; ii2++) indices[ii2] = dv.getUint16(io + 4 + ii2 * 2, true);
      } else if (isz >= 8) {
        var istride = dv.getUint32(io + 4, true);
        if (istride === 4) {
          var n4 = Math.min(ic, Math.floor((isz - 8) / 4));
          indices = new Uint32Array(n4);
          for (var i4 = 0; i4 < n4; i4++) indices[i4] = dv.getUint32(io + 8 + i4 * 4, true);
        } else if (istride === 2) {
          var n2 = Math.min(ic, Math.floor((isz - 8) / 2));
          indices = new Uint32Array(n2);
          for (var i2 = 0; i2 < n2; i2++) indices[i2] = dv.getUint16(io + 8 + i2 * 2, true);
        }
      }
    }

    var materials = [];
    if (chunks.MATL && chunks.MATL.size >= 8) {
      var mo = chunks.MATL.offset;
      var mc = dv.getUint32(mo, true);
      var ms = dv.getUint32(mo + 4, true);
      if (ms >= 24) {
        var maxM = Math.min(mc, Math.floor((chunks.MATL.size - 8) / ms));
        for (var mi = 0; mi < maxM; mi++) {
          var mro = mo + 8 + mi * ms;
          var tint = dv.getUint32(mro + 8, true);
          var blend = dv.getUint32(mro + 12, true);
          var mflags = dv.getUint32(mro + 16, true);
          var alpha = dv.getFloat32(mro + 20, true);
          if (!isFinite(alpha)) alpha = 1;
          materials.push({
            index: mi,
            name: readStr(dv.getUint32(mro, true)) || ("Material " + (mi + 1)),
            texture: readStr(dv.getUint32(mro + 4, true)).replace(/\\/g, "/"),
            tint: tint,
            tintRgba: argbToRgbaFloat(tint),
            blend: blend,
            blendName: BLEND_NAMES[blend] || String(blend),
            flags: mflags,
            twoSided: !!(mflags & 0x01),
            glows: !!(mflags & 0x02),
            noDepthWrite: !!(mflags & 0x04),
            paintable: !!(mflags & 0x08),
            alpha: Math.max(0, Math.min(1, alpha))
          });
        }
      }
    }

    var rawParts = [];
    if (chunks.PART && chunks.PART.size >= 8) {
      var po = chunks.PART.offset;
      var pc = dv.getUint32(po, true);
      var ps = dv.getUint32(po + 4, true);
      if (ps >= 24) {
        var maxP = Math.min(pc, Math.floor((chunks.PART.size - 8) / ps));
        for (var pi = 0; pi < maxP; pi++) {
          var pro = po + 8 + pi * ps;
          var pflags = dv.getUint32(pro + 20, true);
          rawParts.push({
            id: pi,
            name: readStr(dv.getUint32(pro, true)) || ("Part " + (pi + 1)),
            parent: dv.getInt32(pro + 4, true),
            pivot: [
              dv.getFloat32(pro + 8, true),
              dv.getFloat32(pro + 12, true),
              dv.getFloat32(pro + 16, true)
            ],
            flags: pflags,
            hiddenByDefault: !!(pflags & 0x01),
            isCollision: !!(pflags & 0x02),
            noShadow: !!(pflags & 0x04),
            triCount: 0,
            vertCount: 0
          });
        }
      }
    }

    var submeshes = [];
    if (chunks.SUBM && chunks.SUBM.size >= 8) {
      var so = chunks.SUBM.offset;
      var sc = dv.getUint32(so, true);
      var ss = dv.getUint32(so + 4, true);
      if (ss >= 16) {
        var maxS = Math.min(sc, Math.floor((chunks.SUBM.size - 8) / ss));
        for (var si = 0; si < maxS; si++) {
          var sro = so + 8 + si * ss;
          var sp = dv.getUint32(sro, true);
          var sm = dv.getUint32(sro + 4, true);
          var firstIdx = dv.getUint32(sro + 8, true);
          var idxCnt = dv.getUint32(sro + 12, true);
          if (firstIdx > indices.length) continue;
          if (firstIdx + idxCnt > indices.length) idxCnt = indices.length - firstIdx;
          submeshes.push({
            index: si,
            part: sp,
            material: sm,
            firstIndex: firstIdx,
            indexCount: idxCnt
          });
          if (rawParts[sp]) rawParts[sp].triCount += Math.floor(idxCnt / 3);
        }
      }
    }

    if (!rawParts.length && indices.length) {
      rawParts.push({
        id: 0,
        name: modelName || "Root",
        parent: -1,
        pivot: [0, 0, 0],
        flags: 0,
        hiddenByDefault: false,
        isCollision: false,
        noShadow: false,
        triCount: Math.floor(indices.length / 3),
        vertCount: numVerts
      });
    }
    if (!submeshes.length && indices.length) {
      submeshes.push({ index: 0, part: 0, material: 0, firstIndex: 0, indexCount: indices.length });
    }

    var collisions = [];
    if (chunks.COLL && chunks.COLL.size >= 8) {
      var co2 = chunks.COLL.offset;
      var cc2 = dv.getUint32(co2, true);
      var cs2 = dv.getUint32(co2 + 4, true);
      if (cs2 >= 28) {
        var maxC = Math.min(cc2, Math.floor((chunks.COLL.size - 8) / cs2));
        for (var ci = 0; ci < maxC; ci++) {
          var cro = co2 + 8 + ci * cs2;
          collisions.push({
            name: readStr(dv.getUint32(cro, true)) || ("Box " + (ci + 1)),
            min: [dv.getFloat32(cro + 4, true), dv.getFloat32(cro + 8, true), dv.getFloat32(cro + 12, true)],
            max: [dv.getFloat32(cro + 16, true), dv.getFloat32(cro + 20, true), dv.getFloat32(cro + 24, true)]
          });
        }
      }
    }

    var points = [];
    if (chunks.POIN && chunks.POIN.size >= 8) {
      var pto = chunks.POIN.offset;
      var ptc = dv.getUint32(pto, true);
      var pts = dv.getUint32(pto + 4, true);
      if (pts >= 32) {
        var maxPt = Math.min(ptc, Math.floor((chunks.POIN.size - 8) / pts));
        for (var pti = 0; pti < maxPt; pti++) {
          var ptro = pto + 8 + pti * pts;
          points.push({
            name: readStr(dv.getUint32(ptro, true)) || ("Point " + (pti + 1)),
            pos: [dv.getFloat32(ptro + 4, true), dv.getFloat32(ptro + 8, true), dv.getFloat32(ptro + 12, true)],
            dir: [dv.getFloat32(ptro + 16, true), dv.getFloat32(ptro + 20, true), dv.getFloat32(ptro + 24, true)],
            part: dv.getInt32(ptro + 28, true)
          });
        }
      }
    }

    var computedBounds = computeVertsBounds(verts, numVerts);
    var bounds = computedBounds.valid ? computedBounds : (headBounds && headBounds.valid ? headBounds : makeBounds(0, 0, 0, 0, 0, 0));

    return {
      format: "azm",
      version: version,
      flags: flags,
      chunks: chunkList,
      name: modelName,
      unitsPerMetre: unitsPerMetre,
      forwardAxis: forwardAxis,
      upAxis: upAxis,
      forwardAxisName: AXIS_NAMES[forwardAxis] || String(forwardAxis),
      upAxisName: AXIS_NAMES[upAxis] || String(upAxis),
      declaredFrames: 1,
      numFrames: 1,
      numVerts: numVerts,
      numTris: Math.floor(indices.length / 3),
      numIndices: indices.length,
      byteLength: u8.byteLength,
      truncated: false,
      trailingBytes: 0,
      sameIndicesAcrossFrames: true,
      frames: [{ verts: verts, indices: indices, colors: colors }],
      frameBounds: [bounds],
      bounds: bounds,
      headBounds: headBounds,
      parts: rawParts,
      materials: materials,
      submeshes: submeshes,
      collisions: collisions,
      points: points,
      hasVertexColors: hasVertexColors
    };
  }

  function parseModel(input, extHint) {
    var u8 = toUint8(input);
    var ext = String(extHint || "").toLowerCase();
    if (u8.byteLength >= 4) {
      var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      if (dv.getUint32(0, true) === AZM_MAGIC || ext === ".azm") {
        return parseAzm(u8);
      }
    }
    return parseMmd(u8);
  }

  /* ---------- Frame Sampling / Interpolation ---------- */
  function sampleFrame(model, frameFloat0Based, lerp) {
    if (!model || !model.frames || !model.frames.length) return null;
    var maxIdx = model.frames.length - 1;
    var f0 = Math.floor(frameFloat0Based);
    var f1 = f0 + 1;
    var t = frameFloat0Based - f0;
    if (f0 < 0) { f0 = 0; t = 0; }
    if (f1 < 0) f1 = 0;
    if (f0 > maxIdx) { f0 = maxIdx; t = 0; }
    if (f1 > maxIdx) f1 = maxIdx;
    var a = model.frames[f0].verts;
    if (!lerp || f0 === f1 || t <= 1e-5) {
      return new Float32Array(a);
    }
    var b = model.frames[f1].verts;
    var out = new Float32Array(a.length);
    var nv = Math.floor(a.length / 8);
    for (var i = 0; i < nv; i++) {
      var o = i * 8;
      out[o]     = a[o]     + (b[o]     - a[o])     * t;
      out[o + 1] = a[o + 1] + (b[o + 1] - a[o + 1]) * t;
      out[o + 2] = a[o + 2] + (b[o + 2] - a[o + 2]) * t;
      out[o + 3] = a[o + 3] + (b[o + 3] - a[o + 3]) * t;
      out[o + 4] = a[o + 4] + (b[o + 4] - a[o + 4]) * t;
      out[o + 5] = a[o + 5] + (b[o + 5] - a[o + 5]) * t;
      out[o + 6] = a[o + 6];
      out[o + 7] = a[o + 7];
    }
    return out;
  }

  /* ---------- *_anim.txt & $anim_bbox Parser ---------- */
  function stripScriptComments(text) {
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
      if (ch === 34) { inStr = true; out[i] = '"'; continue; }
      if (ch === 47 && i + 1 < n && s.charCodeAt(i + 1) === 47) {
        out[i] = " "; out[i + 1] = " "; i += 2;
        while (i < n && s.charCodeAt(i) !== 10 && s.charCodeAt(i) !== 13) { out[i] = " "; i++; }
        if (i < n) out[i] = s[i];
        continue;
      }
      if (ch === 47 && i + 1 < n && s.charCodeAt(i + 1) === 42) {
        out[i] = " "; out[i + 1] = " "; i += 2;
        while (i < n) {
          var c2 = s.charCodeAt(i);
          if (c2 === 42 && i + 1 < n && s.charCodeAt(i + 1) === 47) {
            out[i] = " "; out[i + 1] = " "; i++; break;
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

  function isIdentChar(ch) {
    return (ch >= 48 && ch <= 57) || (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95;
  }

  function findTokenBlock(src, token, fromIdx) {
    var n = src.length;
    var tl = token.length;
    var inStr = false;
    for (var i = fromIdx || 0; i < n; i++) {
      var c = src.charCodeAt(i);
      if (inStr) {
        if (c === 92) i++;
        else if (c === 34) inStr = false;
        continue;
      }
      if (c === 34) { inStr = true; continue; }
      if (c === 36 && src.slice(i, i + tl).toLowerCase() === token.toLowerCase()) {
        var after = i + tl;
        if (after < n && isIdentChar(src.charCodeAt(after))) continue;
        // Skip whitespace before '{'
        var j = after;
        while (j < n && /\s/.test(src[j])) j++;
        if (j >= n || src[j] !== "{") continue;
        var depth = 1;
        var k = j + 1;
        var sIn = false;
        while (k < n) {
          var ck = src.charCodeAt(k);
          if (sIn) {
            if (ck === 92) k++;
            else if (ck === 34) sIn = false;
          } else if (ck === 34) {
            sIn = true;
          } else if (ck === 123) {
            depth++;
          } else if (ck === 125) {
            if (--depth === 0) {
              return { tokenStart: i, open: j, close: k, body: src.slice(j + 1, k) };
            }
          }
          k++;
        }
        return null;
      }
    }
    return null;
  }

  function readQuotedDirective(body, token) {
    var re = new RegExp("\\" + token + "(?![A-Za-z0-9_])\\s+\"([^\"]*)\"", "i");
    var m = re.exec(body);
    return m ? m[1] : "";
  }

  function readNumberDirective(body, token) {
    var re = new RegExp("\\" + token + "(?![A-Za-z0-9_])\\s+([+-]?(?:\\d+\\.?\\d*|\\.\\d+))", "i");
    var m = re.exec(body);
    return m ? parseFloat(m[1]) : null;
  }

  function readVec3Directive(body, token) {
    var re = new RegExp(
      "\\" + token + "(?![A-Za-z0-9_])\\s*\\(?\\s*([+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?)" +
      "[\\s,]+([+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?)" +
      "[\\s,]+([+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?)",
      "i"
    );
    var m = re.exec(body);
    if (!m) return null;
    return [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])];
  }

  function parseAnimScript(text) {
    var clean = stripScriptComments(text);
    var animBlk = findTokenBlock(clean, "$animation", 0);
    var scope = animBlk ? animBlk.body : clean;
    var scopeOffset = animBlk ? (animBlk.open + 1) : 0;

    var clips = [];
    var pos = 0;
    while (true) {
      var fs = findTokenBlock(scope, "$frameset", pos);
      if (!fs) break;
      pos = fs.close + 1;

      var b = fs.body;
      var name = readQuotedDirective(b, "$name") || ("clip_" + (clips.length + 1));
      var fpsVal = readNumberDirective(b, "$fps");
      var loopVal = readNumberDirective(b, "$loop");
      var lerpVal = readNumberDirective(b, "$lerp");
      var startFrameVal = readNumberDirective(b, "$startframe");
      var breakVal = readNumberDirective(b, "$break");
      var follow = readQuotedDirective(b, "$follow");

      var rangeRe = /\$range(?![A-Za-z0-9_])\s+([+-]?\d+)\s+([+-]?\d+)/i;
      var rm = rangeRe.exec(b);
      var hasRange = !!rm;
      var rangeStart = rm ? parseInt(rm[1], 10) : 1;
      var rangeEnd = rm ? parseInt(rm[2], 10) : 1;

      var startSound = null;
      var ssBlk = findTokenBlock(b, "$start_sound", 0);
      if (ssBlk) {
        var sPath = readQuotedDirective(ssBlk.body, "$sound").replace(/\\/g, "/");
        if (sPath) {
          startSound = {
            sound: sPath,
            type: readNumberDirective(ssBlk.body, "$type"),
            stopOnChange: !!readNumberDirective(ssBlk.body, "$stop_on_change")
          };
        }
      }

      var loopSound = null;
      var lsBlk = findTokenBlock(b, "$loop_sound", 0);
      if (lsBlk) {
        var lPath = readQuotedDirective(lsBlk.body, "$sound").replace(/\\/g, "/");
        if (lPath) {
          loopSound = {
            sound: lPath,
            type: readNumberDirective(lsBlk.body, "$type")
          };
        }
      }

      var frameSounds = [];
      var fp = 0;
      while (true) {
        var fBlk = findTokenBlock(b, "$framesound", fp);
        if (!fBlk) break;
        fp = fBlk.close + 1;
        var frNum = readNumberDirective(fBlk.body, "$frame");
        var frPath = readQuotedDirective(fBlk.body, "$sound").replace(/\\/g, "/");
        if (frNum != null && frPath) {
          frameSounds.push({
            frame: Math.round(frNum),
            sound: frPath,
            type: readNumberDirective(fBlk.body, "$type"),
            reverse: !!readNumberDirective(fBlk.body, "$reverse")
          });
        }
      }
      frameSounds.sort(function (x, y) { return x.frame - y.frame; });

      clips.push({
        index: clips.length,
        name: name,
        origName: name,
        hasRange: hasRange,
        rangeStart: rangeStart,
        rangeEnd: rangeEnd,
        reverse: hasRange && rangeEnd < rangeStart,
        fps: (fpsVal != null && fpsVal > 0) ? fpsVal : 10,
        loop: loopVal != null ? (loopVal !== 0) : false,
        lerp: lerpVal != null ? (lerpVal !== 0) : false,
        startframe: startFrameVal != null ? Math.round(startFrameVal) : null,
        canBreak: breakVal != null ? (breakVal !== 0) : false,
        follow: follow,
        startSound: startSound,
        loopSound: loopSound,
        frameSounds: frameSounds,
        srcBegin: scopeOffset + fs.tokenStart,
        srcEnd: scopeOffset + fs.close + 1,
        bodyBegin: scopeOffset + fs.open + 1,
        bodyEnd: scopeOffset + fs.close
      });
    }

    return {
      hasAnimationBlock: !!animBlk,
      clips: clips
    };
  }

  function parseAnimBBox(text) {
    var clean = stripScriptComments(text);
    var blk = findTokenBlock(clean, "$anim_bbox", 0);
    if (!blk) {
      return { loaded: false, defaultBox: null, frameBoxes: [] };
    }
    var body = blk.body;
    var defaultBox = null;
    var db = findTokenBlock(body, "$default_bbox", 0);
    if (db) {
      var dMin = readVec3Directive(db.body, "$min");
      var dMax = readVec3Directive(db.body, "$max");
      if (dMin && dMax) defaultBox = { min: dMin, max: dMax };
    }

    var frameBoxes = [];
    var pos = 0;
    while (true) {
      var fb = findTokenBlock(body, "$frame_bbox", pos);
      if (!fb) break;
      pos = fb.close + 1;
      var fr = readNumberDirective(fb.body, "$frame");
      var fMin = readVec3Directive(fb.body, "$min");
      var fMax = readVec3Directive(fb.body, "$max");
      if (fr != null && fr > 0 && fMin && fMax) {
        frameBoxes.push({ frame: Math.round(fr), min: fMin, max: fMax });
      }
    }
    frameBoxes.sort(function (a, b) { return a.frame - b.frame; });

    return {
      loaded: !!(defaultBox || frameBoxes.length),
      defaultBox: defaultBox,
      frameBoxes: frameBoxes
    };
  }

  function getAnimBBoxForFrame(animBBox, frame1Based) {
    if (!animBBox || !animBBox.loaded) return null;
    var f = Math.max(1, Math.round(frame1Based || 1));
    var list = animBBox.frameBoxes || [];
    var matched = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].frame <= f) matched = list[i];
      else break;
    }
    if (matched) return { min: matched.min, max: matched.max, isOverride: true, frame: matched.frame };
    if (animBBox.defaultBox) return { min: animBBox.defaultBox.min, max: animBBox.defaultBox.max, isOverride: false, frame: 0 };
    return null;
  }

  /* ---------- OBJ + MTL Exporter ---------- */
  function fmtNum(v) {
    if (!isFinite(v)) return "0";
    var s = v.toFixed(6);
    if (s.indexOf(".") !== -1) s = s.replace(/0+$/, "").replace(/\.$/, "");
    return s === "-0" ? "0" : s;
  }

  function exportMtl(texFileName, matName) {
    var mn = matName || "material0";
    var lines = [
      "# Exported by AzForge Studio",
      "newmtl " + mn,
      "Ka 1.0 1.0 1.0",
      "Kd 1.0 1.0 1.0",
      "Ks 0.0 0.0 0.0",
      "d 1.0",
      "illum 1"
    ];
    if (texFileName) lines.push("map_Kd " + texFileName);
    return lines.join("\n") + "\n";
  }

  function exportObj(model, frameIdx, opts) {
    opts = opts || {};
    var fIdx = Math.max(0, Math.min((model.frames.length || 1) - 1, frameIdx | 0));
    var fr = model.frames[fIdx];
    if (!fr) return "# Empty model\n";
    var verts = opts.verts || fr.verts;
    var nv = Math.floor(verts.length / 8);
    var flipV = opts.flipV !== false; // OBJ standard v=0 at bottom vs DX top-down
    var vis = opts.visibleParts || null;

    var lines = ["# Exported by AzForge Studio"];
    if (opts.mtlFile) lines.push("mtllib " + opts.mtlFile);
    lines.push("o " + (opts.objectName || model.name || "model").replace(/\s+/g, "_"));

    for (var i = 0; i < nv; i++) {
      var o = i * 8;
      lines.push("v " + fmtNum(verts[o]) + " " + fmtNum(verts[o + 1]) + " " + fmtNum(verts[o + 2]));
    }
    for (var i2 = 0; i2 < nv; i2++) {
      var o2 = i2 * 8;
      var vv = flipV ? (1 - verts[o2 + 7]) : verts[o2 + 7];
      lines.push("vt " + fmtNum(verts[o2 + 6]) + " " + fmtNum(vv));
    }
    for (var i3 = 0; i3 < nv; i3++) {
      var o3 = i3 * 8;
      lines.push("vn " + fmtNum(verts[o3 + 3]) + " " + fmtNum(verts[o3 + 4]) + " " + fmtNum(verts[o3 + 5]));
    }

    function pushTris(arr, start, count) {
      for (var t = start; t + 2 < start + count; t += 3) {
        var a = arr[t] + 1, b = arr[t + 1] + 1, c = arr[t + 2] + 1;
        lines.push("f " + a + "/" + a + "/" + a + " " + b + "/" + b + "/" + b + " " + c + "/" + c + "/" + c);
      }
    }

    if (model.format === "azm" && model.submeshes && model.submeshes.length) {
      for (var si = 0; si < model.submeshes.length; si++) {
        var sm = model.submeshes[si];
        if (vis && vis[sm.part] === false) continue;
        var pName = (model.parts[sm.part] ? model.parts[sm.part].name : ("part_" + sm.part)).replace(/\s+/g, "_");
        var mName = (model.materials[sm.material] ? model.materials[sm.material].name : ("mat_" + sm.material)).replace(/\s+/g, "_");
        lines.push("g " + pName);
        if (opts.mtlFile || model.materials.length) lines.push("usemtl " + mName);
        pushTris(fr.indices, sm.firstIndex, sm.indexCount);
      }
    } else if (model.parts && model.parts.length && model.sameIndicesAcrossFrames) {
      if (opts.mtlFile) lines.push("usemtl " + (opts.matName || "material0"));
      for (var pi = 0; pi < model.parts.length; pi++) {
        if (vis && vis[pi] === false) continue;
        var pt = model.parts[pi];
        lines.push("g " + pt.name.replace(/\s+/g, "_"));
        pushTris(pt.indices, 0, pt.indices.length);
      }
    } else {
      if (opts.mtlFile) lines.push("usemtl " + (opts.matName || "material0"));
      pushTris(fr.indices, 0, fr.indices.length);
    }

    return lines.join("\n") + "\n";
  }

  /* ---------- Binary glTF 2.0 (.GLB) Exporter ---------- */
  function align4(n) { return (n + 3) & ~3; }

  function exportGlb(model, frameIdx, opts) {
    opts = opts || {};
    var fIdx = Math.max(0, Math.min((model.frames.length || 1) - 1, frameIdx | 0));
    var fr = model.frames[fIdx];
    if (!fr) throw new Error("Cannot export empty model");

    var verts = opts.verts || fr.verts;
    var nv = Math.floor(verts.length / 8);
    var colors = fr.colors || null;
    var includeColors = !!(colors && model.hasVertexColors);
    var flipV = !!opts.flipV; // glTF UV origin (0,0) is top-left, matching DirectX
    var vis = opts.visibleParts || null;

    var posArr = new Float32Array(nv * 3);
    var nrmArr = new Float32Array(nv * 3);
    var uvArr = new Float32Array(nv * 2);
    var pMin = [Infinity, Infinity, Infinity];
    var pMax = [-Infinity, -Infinity, -Infinity];

    for (var i = 0; i < nv; i++) {
      var o = i * 8;
      var x = verts[o], y = verts[o + 1], z = verts[o + 2];
      if (!isFinite(x)) x = 0; if (!isFinite(y)) y = 0; if (!isFinite(z)) z = 0;
      posArr[i * 3] = x; posArr[i * 3 + 1] = y; posArr[i * 3 + 2] = z;
      if (x < pMin[0]) pMin[0] = x; if (y < pMin[1]) pMin[1] = y; if (z < pMin[2]) pMin[2] = z;
      if (x > pMax[0]) pMax[0] = x; if (y > pMax[1]) pMax[1] = y; if (z > pMax[2]) pMax[2] = z;

      var nx = verts[o + 3], ny = verts[o + 4], nz = verts[o + 5];
      var nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (nl > 1e-6 && isFinite(nl)) { nx /= nl; ny /= nl; nz /= nl; }
      else { nx = 0; ny = 1; nz = 0; }
      nrmArr[i * 3] = nx; nrmArr[i * 3 + 1] = ny; nrmArr[i * 3 + 2] = nz;

      var u = verts[o + 6], v = verts[o + 7];
      uvArr[i * 2] = isFinite(u) ? u : 0;
      uvArr[i * 2 + 1] = isFinite(v) ? (flipV ? (1 - v) : v) : 0;
    }
    if (!nv) { pMin = [0, 0, 0]; pMax = [0, 0, 0]; }

    var binParts = [];
    var binLen = 0;
    var bufferViews = [];
    var accessors = [];

    function pushBin(u8Slice, target) {
      var pad = align4(binLen) - binLen;
      if (pad) {
        binParts.push(new Uint8Array(pad));
        binLen += pad;
      }
      var bv = { buffer: 0, byteOffset: binLen, byteLength: u8Slice.byteLength };
      if (target) bv.target = target;
      var idx = bufferViews.length;
      bufferViews.push(bv);
      binParts.push(u8Slice);
      binLen += u8Slice.byteLength;
      return idx;
    }

    function f32ToU8(fa) {
      var out = new Uint8Array(fa.length * 4);
      var dv = new DataView(out.buffer);
      for (var j = 0; j < fa.length; j++) dv.setFloat32(j * 4, fa[j], true);
      return out;
    }

    function pushIndices(arr) {
      var maxIdx = 0;
      for (var j = 0; j < arr.length; j++) if (arr[j] > maxIdx) maxIdx = arr[j];
      var useU32 = maxIdx > 65534;
      var u8;
      if (useU32) {
        u8 = new Uint8Array(arr.length * 4);
        var dv32 = new DataView(u8.buffer);
        for (var a = 0; a < arr.length; a++) dv32.setUint32(a * 4, arr[a] >>> 0, true);
      } else {
        u8 = new Uint8Array(arr.length * 2);
        var dv16 = new DataView(u8.buffer);
        for (var b = 0; b < arr.length; b++) dv16.setUint16(b * 2, arr[b] & 0xFFFF, true);
      }
      var bvIdx = pushBin(u8, 34963); // ELEMENT_ARRAY_BUFFER
      var accIdx = accessors.length;
      accessors.push({
        bufferView: bvIdx,
        componentType: useU32 ? 5125 : 5123, // UNSIGNED_INT / UNSIGNED_SHORT
        count: arr.length,
        type: "SCALAR"
      });
      return accIdx;
    }

    var posBv = pushBin(f32ToU8(posArr), 34962);
    var posAcc = accessors.length;
    accessors.push({ bufferView: posBv, componentType: 5126, count: nv, type: "VEC3", min: pMin, max: pMax });

    var nrmBv = pushBin(f32ToU8(nrmArr), 34962);
    var nrmAcc = accessors.length;
    accessors.push({ bufferView: nrmBv, componentType: 5126, count: nv, type: "VEC3" });

    var uvBv = pushBin(f32ToU8(uvArr), 34962);
    var uvAcc = accessors.length;
    accessors.push({ bufferView: uvBv, componentType: 5126, count: nv, type: "VEC2" });

    var colAcc = -1;
    if (includeColors) {
      var colBv = pushBin(new Uint8Array(colors), 34962);
      colAcc = accessors.length;
      accessors.push({ bufferView: colBv, componentType: 5121, normalized: true, count: nv, type: "VEC4" });
    }

    var baseAttrs = { POSITION: posAcc, NORMAL: nrmAcc, TEXCOORD_0: uvAcc };
    if (colAcc >= 0) baseAttrs.COLOR_0 = colAcc;

    var images = [];
    var textures = [];
    var samplers = [];
    var materials = [];

    function addPngTexture(pngU8) {
      if (!pngU8 || !pngU8.byteLength) return -1;
      if (!samplers.length) {
        samplers.push({
          magFilter: opts.nearest ? 9728 : 9729,
          minFilter: opts.nearest ? 9728 : 9987,
          wrapS: 10497,
          wrapT: 10497
        });
      }
      var bv = pushBin(toUint8(pngU8), 0);
      var imgIdx = images.length;
      images.push({ bufferView: bv, mimeType: "image/png" });
      var texIdx = textures.length;
      textures.push({ sampler: 0, source: imgIdx });
      return texIdx;
    }

    var primitives = [];
    if (model.format === "azm" && model.submeshes && model.submeshes.length) {
      var matPngs = opts.materialPngs || {};
      var matCount = Math.max(1, model.materials.length);
      for (var mi = 0; mi < matCount; mi++) {
        var am = model.materials[mi];
        var gMat = {
          name: am ? am.name : ("Material_" + mi),
          doubleSided: am ? !!am.twoSided : true,
          pbrMetallicRoughness: {
            baseColorFactor: am
              ? [am.tintRgba[0], am.tintRgba[1], am.tintRgba[2], am.alpha]
              : [1, 1, 1, 1],
            metallicFactor: 0.0,
            roughnessFactor: 0.85
          }
        };
        if (am && am.glows) {
          gMat.emissiveFactor = [am.tintRgba[0], am.tintRgba[1], am.tintRgba[2]];
        }
        if (am && (am.blend === 1 || am.blend === 2 || am.alpha < 0.999)) {
          gMat.alphaMode = "BLEND";
        }
        var tIdx = addPngTexture(matPngs[mi] || (mi === 0 ? opts.texturePng : null));
        if (tIdx >= 0) gMat.pbrMetallicRoughness.baseColorTexture = { index: tIdx };
        materials.push(gMat);
      }
      for (var si = 0; si < model.submeshes.length; si++) {
        var sm = model.submeshes[si];
        if (vis && vis[sm.part] === false) continue;
        if (!sm.indexCount) continue;
        var slice = fr.indices.subarray(sm.firstIndex, sm.firstIndex + sm.indexCount);
        primitives.push({
          attributes: baseAttrs,
          indices: pushIndices(slice),
          material: Math.min(sm.material, materials.length - 1),
          mode: 4
        });
      }
    } else {
      var defMat = {
        name: opts.matName || "Material0",
        doubleSided: opts.twoSided !== false,
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 0.0,
          roughnessFactor: 0.85
        }
      };
      var mainTexIdx = addPngTexture(opts.texturePng);
      if (mainTexIdx >= 0) defMat.pbrMetallicRoughness.baseColorTexture = { index: mainTexIdx };
      if (opts.alphaCut) {
        defMat.alphaMode = "MASK";
        defMat.alphaCutoff = 0.5;
      }
      materials.push(defMat);

      var flatIndices;
      if (vis && model.parts && model.parts.length && model.sameIndicesAcrossFrames) {
        var totalIdx = 0;
        for (var p0 = 0; p0 < model.parts.length; p0++) {
          if (vis[p0] !== false) totalIdx += model.parts[p0].indices.length;
        }
        flatIndices = new Uint32Array(totalIdx);
        var wOff = 0;
        for (var p1 = 0; p1 < model.parts.length; p1++) {
          if (vis[p1] === false) continue;
          flatIndices.set(model.parts[p1].indices, wOff);
          wOff += model.parts[p1].indices.length;
        }
      } else {
        flatIndices = fr.indices;
      }
      primitives.push({
        attributes: baseAttrs,
        indices: pushIndices(flatIndices),
        material: 0,
        mode: 4
      });
    }

    var binPad = align4(binLen) - binLen;
    if (binPad) {
      binParts.push(new Uint8Array(binPad));
      binLen += binPad;
    }

    var gltf = {
      asset: { version: "2.0", generator: "AzForge Studio" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name: opts.objectName || model.name || "Model", mesh: 0 }],
      meshes: [{ name: opts.objectName || model.name || "Mesh", primitives: primitives }],
      materials: materials,
      buffers: [{ byteLength: binLen }],
      bufferViews: bufferViews,
      accessors: accessors
    };
    if (images.length) gltf.images = images;
    if (textures.length) gltf.textures = textures;
    if (samplers.length) gltf.samplers = samplers;

    var jsonRaw = encodeUtf8(JSON.stringify(gltf));
    var jsonAligned = align4(jsonRaw.byteLength);
    var totalLen = 12 + 8 + jsonAligned + 8 + binLen;
    var glb = new Uint8Array(totalLen);
    var gdv = new DataView(glb.buffer);

    gdv.setUint32(0, 0x46546C67, true); // 'glTF'
    gdv.setUint32(4, 2, true);          // version 2
    gdv.setUint32(8, totalLen, true);

    gdv.setUint32(12, jsonAligned, true);
    gdv.setUint32(16, 0x4E4F534A, true); // 'JSON'
    glb.set(jsonRaw, 20);
    for (var jp = jsonRaw.byteLength; jp < jsonAligned; jp++) glb[20 + jp] = 0x20;

    var binChunkOff = 20 + jsonAligned;
    gdv.setUint32(binChunkOff, binLen, true);
    gdv.setUint32(binChunkOff + 4, 0x004E4942, true); // 'BIN\0'
    var bw = binChunkOff + 8;
    for (var bp = 0; bp < binParts.length; bp++) {
      glb.set(binParts[bp], bw);
      bw += binParts[bp].byteLength;
    }
    return glb;
  }

  /* ---------- Universal Model -> Texture / Animation Script Reference Extractor ---------- */
  var IMG_EXT_RE = /\.(?:tga|png|jpe?g|bmp|webp)$/i;

  function normSlashPath(p) {
    return String(p || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/^\.\//, "");
  }

  function extractModelRefsFromScript(scriptText, modelRelPath) {
    var cleanModel = normSlashPath(modelRelPath).replace(/^resmod\//i, "").replace(/^mod_files\//i, "");
    var modelLow = cleanModel.toLowerCase();
    var slashIdx = modelLow.lastIndexOf("/");
    var fileLow = slashIdx >= 0 ? modelLow.slice(slashIdx + 1) : modelLow;
    if (!fileLow) return null;

    var raw = String(scriptText || "");
    if (raw.toLowerCase().indexOf(fileLow) === -1) return null;

    var clean = stripScriptComments(raw);
    if (clean.toLowerCase().indexOf(fileLow) === -1) return null;

    var stemLow = fileLow.replace(/\.[^.]+$/, "");
    var escaped = fileLow.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    var reRef = new RegExp('"([^"]*' + escaped + ')"', "ig");

    var texScored = Object.create(null);
    var animCandidates = [];
    var seenAnim = Object.create(null);
    var matched = false;

    function findEnclosingBlock(src, matchStart, matchEnd) {
      var start = 0;
      var end = src.length;
      var depth = 0;
      var inStr = false;
      for (var b = matchStart - 1; b >= 0; b--) {
        var ch = src.charCodeAt(b);
        if (ch === 34 && (b === 0 || src.charCodeAt(b - 1) !== 92)) inStr = !inStr;
        if (inStr) continue;
        if (ch === 125) depth++;
        else if (ch === 123) {
          if (depth === 0) { start = b + 1; break; }
          depth--;
        }
      }
      depth = 0;
      inStr = false;
      for (var f = matchEnd; f < src.length; f++) {
        var ch2 = src.charCodeAt(f);
        if (ch2 === 34 && (f === 0 || src.charCodeAt(f - 1) !== 92)) inStr = !inStr;
        if (inStr) continue;
        if (ch2 === 123) depth++;
        else if (ch2 === 125) {
          if (depth === 0) { end = f; break; }
          depth--;
        }
      }
      return { start: start, end: end };
    }

    function scoreTextureDirective(dirLow, texPath, exactModelMatch) {
      var score = exactModelMatch ? 24 : 10;
      var tLow = texPath.toLowerCase();
      var tFile = tLow.slice(tLow.lastIndexOf("/") + 1);
      var tStem = tFile.replace(/\.[^.]+$/, "");

      if (/^\$(?:texture|tex|skin|diffuse|albedo|map)$/.test(dirLow)) score += 50;
      else if (/^\$(?:tex_|texture_)(?:easy|main|base|body|0|1|default)/.test(dirLow)) score += 48;
      else if (/^\$(?:tex|texture)[a-z0-9_]*$/.test(dirLow)) score += 38;
      else if (/tex|skin|mat/i.test(dirLow)) score += 26;

      if (/icon|dust|smoke|glow|flare|shadow|part|spark|trail|train|blast|cursor|font/i.test(dirLow)) score -= 45;
      if (/(?:_icon|icon_|glow|smoke|dust|flare|shadow)\./i.test(tFile)) score -= 25;
      if (tStem === stemLow || tStem.indexOf(stemLow + "_") === 0) score += 16;
      return score;
    }

    var m;
    while ((m = reRef.exec(clean)) !== null) {
      var refNorm = normSlashPath(m[1]).toLowerCase();
      var refFile = refNorm.slice(refNorm.lastIndexOf("/") + 1);
      if (refFile !== fileLow) continue;
      var exact = (refNorm === modelLow) || (modelLow.endsWith("/" + refNorm)) || (refNorm.endsWith("/" + modelLow));
      matched = true;

      var blk = findEnclosingBlock(clean, m.index, m.index + m[0].length);
      var slice = clean.slice(blk.start, blk.end);

      // Walk direct statements in this enclosing block (skip nested child blocks like $bbox { } or $die_blast { })
      var flatParts = [];
      var nest = 0;
      var sIn = false;
      var segStart = 0;
      for (var i = 0; i < slice.length; i++) {
        var cc = slice.charCodeAt(i);
        if (sIn) {
          if (cc === 92) i++;
          else if (cc === 34) sIn = false;
          continue;
        }
        if (cc === 34) { sIn = true; continue; }
        if (cc === 123) {
          if (nest === 0) flatParts.push(slice.slice(segStart, i));
          nest++;
        } else if (cc === 125) {
          if (nest > 0) {
            nest--;
            if (nest === 0) segStart = i + 1;
          }
        }
      }
      if (nest === 0) flatParts.push(slice.slice(segStart));
      var flat = flatParts.join(" ");

      // Match ANY "$directive" followed by quoted path
      var pairRe = /(\$[a-zA-Z_][a-zA-Z0-9_]*)?\s*"([^"\r\n]+)"/g;
      var pm;
      while ((pm = pairRe.exec(flat)) !== null) {
        var dir = (pm[1] || "").toLowerCase();
        var val = normSlashPath(pm[2]);
        if (!val) continue;
        if (IMG_EXT_RE.test(val)) {
          var sc = scoreTextureDirective(dir, val, exact);
          var key = val.toLowerCase();
          if (!texScored[key] || sc > texScored[key].score) {
            texScored[key] = { path: val, score: sc, directive: dir };
          }
        } else if (/^\$anim/i.test(dir) && /\.txt$/i.test(val)) {
          var ak = val.toLowerCase();
          if (!seenAnim[ak]) { seenAnim[ak] = 1; animCandidates.push(val); }
        }
      }
    }

    if (!matched) return null;
    var textures = Object.keys(texScored).map(function (k) { return texScored[k]; });
    textures.sort(function (a, b) { return b.score - a.score; });
    return {
      textures: textures,
      animations: animCandidates
    };
  }

  /* ---------- Geometry, Topology, Frame & Anim Script Editing ---------- */
  function recomputeModelBounds(model) {
    if (!model || !model.frames) return;
    var gMinX = Infinity, gMinY = Infinity, gMinZ = Infinity;
    var gMaxX = -Infinity, gMaxY = -Infinity, gMaxZ = -Infinity;
    var fb = new Array(model.frames.length);
    for (var f = 0; f < model.frames.length; f++) {
      var b = computeVertsBounds(model.frames[f].verts, model.numVerts);
      fb[f] = b;
      if (b.valid) {
        if (b.min[0] < gMinX) gMinX = b.min[0]; if (b.min[1] < gMinY) gMinY = b.min[1]; if (b.min[2] < gMinZ) gMinZ = b.min[2];
        if (b.max[0] > gMaxX) gMaxX = b.max[0]; if (b.max[1] > gMaxY) gMaxY = b.max[1]; if (b.max[2] > gMaxZ) gMaxZ = b.max[2];
      }
    }
    model.frameBounds = fb;
    model.bounds = makeBounds(gMinX, gMinY, gMinZ, gMaxX, gMaxY, gMaxZ);
  }

  function rebuildModelParts(model) {
    if (!model || model.format !== "mmd" || !model.frames.length) return;
    model.parts = buildConnectedParts(model.numVerts, model.frames[0].indices, model.frames[0].verts);
    recomputeModelBounds(model);
  }

  function cloneMmdSnapshot(model) {
    return {
      numFrames: model.numFrames,
      numVerts: model.numVerts,
      numTris: model.numTris,
      numIndices: model.numIndices,
      sameIndicesAcrossFrames: model.sameIndicesAcrossFrames,
      frames: model.frames.map(function (fr) {
        return {
          verts: new Float32Array(fr.verts),
          indices: new Uint16Array(fr.indices),
          colors: fr.colors ? new Uint8Array(fr.colors) : null
        };
      })
    };
  }

  function restoreMmdSnapshot(model, snap) {
    model.numFrames = snap.numFrames;
    model.declaredFrames = snap.numFrames;
    model.numVerts = snap.numVerts;
    model.numTris = snap.numTris;
    model.numIndices = snap.numIndices;
    model.sameIndicesAcrossFrames = snap.sameIndicesAcrossFrames;
    model.frames = snap.frames.map(function (fr) {
      return {
        verts: new Float32Array(fr.verts),
        indices: new Uint16Array(fr.indices),
        colors: fr.colors ? new Uint8Array(fr.colors) : null
      };
    });
    rebuildModelParts(model);
  }

  function computeSelectionCenter(verts, selIndices) {
    if (!verts || !selIndices || !selIndices.length) return [0, 0, 0];
    var nv = Math.floor(verts.length / 8);
    var sx = 0, sy = 0, sz = 0, cnt = 0;
    for (var i = 0; i < selIndices.length; i++) {
      var vi = selIndices[i];
      if (vi < 0 || vi >= nv) continue;
      sx += verts[vi * 8]; sy += verts[vi * 8 + 1]; sz += verts[vi * 8 + 2];
      cnt++;
    }
    return cnt ? [sx / cnt, sy / cnt, sz / cnt] : [0, 0, 0];
  }

  function snapVal(v, step) {
    if (!step || step <= 0) return v;
    return Math.round(v / step) * step;
  }

  function translateVertices(model, frameIdx, selIndices, dx, dy, dz, allFrames, snapStep) {
    if (!model || !model.frames.length || !selIndices || !selIndices.length) return;
    var fStart = allFrames ? 0 : Math.max(0, Math.min(model.frames.length - 1, frameIdx | 0));
    var fEnd = allFrames ? model.frames.length - 1 : fStart;
    for (var f = fStart; f <= fEnd; f++) {
      var verts = model.frames[f].verts;
      var nv = Math.floor(verts.length / 8);
      for (var i = 0; i < selIndices.length; i++) {
        var vi = selIndices[i];
        if (vi < 0 || vi >= nv) continue;
        var o = vi * 8;
        verts[o] = snapVal(verts[o] + dx, snapStep);
        verts[o + 1] = snapVal(verts[o + 1] + dy, snapStep);
        verts[o + 2] = snapVal(verts[o + 2] + dz, snapStep);
      }
    }
    recomputeModelBounds(model);
  }

  function scaleVertices(model, frameIdx, selIndices, sx, sy, sz, allFrames) {
    if (!model || !model.frames.length || !selIndices || !selIndices.length) return;
    var fStart = allFrames ? 0 : Math.max(0, Math.min(model.frames.length - 1, frameIdx | 0));
    var fEnd = allFrames ? model.frames.length - 1 : fStart;
    for (var f = fStart; f <= fEnd; f++) {
      var verts = model.frames[f].verts;
      var c = computeSelectionCenter(verts, selIndices);
      var nv = Math.floor(verts.length / 8);
      for (var i = 0; i < selIndices.length; i++) {
        var vi = selIndices[i];
        if (vi < 0 || vi >= nv) continue;
        var o = vi * 8;
        verts[o] = c[0] + (verts[o] - c[0]) * sx;
        verts[o + 1] = c[1] + (verts[o + 1] - c[1]) * sy;
        verts[o + 2] = c[2] + (verts[o + 2] - c[2]) * sz;
      }
    }
    recomputeModelBounds(model);
  }

  function rotateVertices(model, frameIdx, selIndices, rxDeg, ryDeg, rzDeg, allFrames) {
    if (!model || !model.frames.length || !selIndices || !selIndices.length) return;
    var rx = (rxDeg || 0) * Math.PI / 180;
    var ry = (ryDeg || 0) * Math.PI / 180;
    var rz = (rzDeg || 0) * Math.PI / 180;
    var cx = Math.cos(rx), sx = Math.sin(rx);
    var cy = Math.cos(ry), sy = Math.sin(ry);
    var cz = Math.cos(rz), sz = Math.sin(rz);

    function rot3(x, y, z) {
      // X -> Y -> Z Euler
      var y1 = y * cx - z * sx, z1 = y * sx + z * cx;
      var x2 = x * cy + z1 * sy, z2 = -x * sy + z1 * cy;
      var x3 = x2 * cz - y1 * sz, y3 = x2 * sz + y1 * cz;
      return [x3, y3, z2];
    }

    var fStart = allFrames ? 0 : Math.max(0, Math.min(model.frames.length - 1, frameIdx | 0));
    var fEnd = allFrames ? model.frames.length - 1 : fStart;
    for (var f = fStart; f <= fEnd; f++) {
      var verts = model.frames[f].verts;
      var c = computeSelectionCenter(verts, selIndices);
      var nv = Math.floor(verts.length / 8);
      for (var i = 0; i < selIndices.length; i++) {
        var vi = selIndices[i];
        if (vi < 0 || vi >= nv) continue;
        var o = vi * 8;
        var p = rot3(verts[o] - c[0], verts[o + 1] - c[1], verts[o + 2] - c[2]);
        verts[o] = c[0] + p[0]; verts[o + 1] = c[1] + p[1]; verts[o + 2] = c[2] + p[2];
        var n = rot3(verts[o + 3], verts[o + 4], verts[o + 5]);
        var nl = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1;
        verts[o + 3] = n[0] / nl; verts[o + 4] = n[1] / nl; verts[o + 5] = n[2] / nl;
      }
    }
    recomputeModelBounds(model);
  }

  function recalculateNormals(model, frameIdx, selIndices, allFrames) {
    if (!model || !model.frames.length) return;
    var fStart = allFrames ? 0 : Math.max(0, Math.min(model.frames.length - 1, frameIdx | 0));
    var fEnd = allFrames ? model.frames.length - 1 : fStart;
    var mask = null;
    if (selIndices && selIndices.length) {
      mask = new Uint8Array(model.numVerts);
      for (var s = 0; s < selIndices.length; s++) {
        if (selIndices[s] >= 0 && selIndices[s] < model.numVerts) mask[selIndices[s]] = 1;
      }
    }
    for (var f = fStart; f <= fEnd; f++) {
      var verts = model.frames[f].verts;
      var idx = model.frames[f].indices;
      var nv = model.numVerts;
      var acc = new Float32Array(nv * 3);
      for (var t = 0; t + 2 < idx.length; t += 3) {
        var ia = idx[t], ib = idx[t + 1], ic = idx[t + 2];
        if (ia >= nv || ib >= nv || ic >= nv) continue;
        var ax = verts[ia * 8], ay = verts[ia * 8 + 1], az = verts[ia * 8 + 2];
        var ex = verts[ib * 8] - ax, ey = verts[ib * 8 + 1] - ay, ez = verts[ib * 8 + 2] - az;
        var fx = verts[ic * 8] - ax, fy = verts[ic * 8 + 1] - ay, fz = verts[ic * 8 + 2] - az;
        var nx = ey * fz - ez * fy;
        var ny = ez * fx - ex * fz;
        var nz = ex * fy - ey * fx;
        acc[ia * 3] += nx; acc[ia * 3 + 1] += ny; acc[ia * 3 + 2] += nz;
        acc[ib * 3] += nx; acc[ib * 3 + 1] += ny; acc[ib * 3 + 2] += nz;
        acc[ic * 3] += nx; acc[ic * 3 + 1] += ny; acc[ic * 3 + 2] += nz;
      }
      for (var v = 0; v < nv; v++) {
        if (mask && !mask[v]) continue;
        var nx2 = acc[v * 3], ny2 = acc[v * 3 + 1], nz2 = acc[v * 3 + 2];
        var l = Math.sqrt(nx2 * nx2 + ny2 * ny2 + nz2 * nz2);
        if (l > 1e-8) {
          verts[v * 8 + 3] = nx2 / l;
          verts[v * 8 + 4] = ny2 / l;
          verts[v * 8 + 5] = nz2 / l;
        }
      }
    }
  }

  function flipTriangle(model, triIdx) {
    if (!model || !model.frames.length) return false;
    var off = triIdx * 3;
    if (off < 0 || off + 2 >= model.numIndices) return false;
    for (var f = 0; f < model.frames.length; f++) {
      var idx = model.frames[f].indices;
      if (off + 2 < idx.length) {
        var tmp = idx[off + 1];
        idx[off + 1] = idx[off + 2];
        idx[off + 2] = tmp;
      }
    }
    rebuildModelParts(model);
    return true;
  }

  function addVertexAtSelection(model, selIndices) {
    if (!model || model.format !== "mmd" || !model.frames.length) return -1;
    var oldNv = model.numVerts;
    if (oldNv >= 65534) return -1;
    var newNv = oldNv + 1;
    var b = model.bounds && model.bounds.valid ? model.bounds : null;
    var offsetMag = b ? Math.max(0.015, b.radius * 0.12) : 0.05;
    for (var f = 0; f < model.frames.length; f++) {
      var oldV = model.frames[f].verts;
      var nextV = new Float32Array(newNv * 8);
      nextV.set(oldV, 0);
      var cx = 0, cy = 0, cz = 0, nx = 0, ny = 0, nz = 0, cu = 0, cv = 0, n = 0;
      if (selIndices && selIndices.length) {
        for (var i = 0; i < selIndices.length; i++) {
          var vi = selIndices[i];
          if (vi < 0 || vi >= oldNv) continue;
          var vo = vi * 8;
          cx += oldV[vo]; cy += oldV[vo + 1]; cz += oldV[vo + 2];
          nx += oldV[vo + 3]; ny += oldV[vo + 4]; nz += oldV[vo + 5];
          cu += oldV[vo + 6]; cv += oldV[vo + 7];
          n++;
        }
      }
      var o = oldNv * 8;
      if (n === 1) {
        var nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (nl > 1e-4) {
          nextV[o] = cx + (nx / nl) * offsetMag;
          nextV[o + 1] = cy + (ny / nl) * offsetMag;
          nextV[o + 2] = cz + (nz / nl) * offsetMag;
          nextV[o + 3] = nx / nl;
          nextV[o + 4] = ny / nl;
          nextV[o + 5] = nz / nl;
        } else {
          nextV[o] = cx;
          nextV[o + 1] = cy + offsetMag;
          nextV[o + 2] = cz;
          nextV[o + 3] = 0; nextV[o + 4] = 1; nextV[o + 5] = 0;
        }
        nextV[o + 6] = cu;
        nextV[o + 7] = cv;
      } else if (n > 1) {
        var nl2 = Math.sqrt(nx * nx + ny * ny + nz * nz);
        nextV[o] = cx / n; nextV[o + 1] = cy / n; nextV[o + 2] = cz / n;
        if (nl2 > 1e-4) {
          nextV[o + 3] = nx / nl2; nextV[o + 4] = ny / nl2; nextV[o + 5] = nz / nl2;
        } else {
          nextV[o + 3] = 0; nextV[o + 4] = 1; nextV[o + 5] = 0;
        }
        nextV[o + 6] = cu / n; nextV[o + 7] = cv / n;
      } else if (b) {
        var fb = (model.frameBounds && model.frameBounds[f] && model.frameBounds[f].valid) ? model.frameBounds[f] : b;
        nextV[o] = fb.center[0] + fb.radius * 0.35;
        nextV[o + 1] = fb.center[1];
        nextV[o + 2] = fb.center[2];
        nextV[o + 3] = 0; nextV[o + 4] = 1; nextV[o + 5] = 0;
      } else {
        nextV[o + 3] = 0; nextV[o + 4] = 1; nextV[o + 5] = 0;
      }
      model.frames[f].verts = nextV;
    }
    model.numVerts = newNv;
    rebuildModelParts(model);
    return oldNv;
  }

  function addFaceFromSelection(model, selIndices, frameIdx) {
    var empty = { added: 0, tris: [], reason: "invalid" };
    if (!model || model.format !== "mmd" || !model.frames.length || !selIndices || selIndices.length < 2) {
      return empty;
    }
    var nv = model.numVerts;
    var f0 = Math.max(0, Math.min(model.frames.length - 1, frameIdx | 0));
    var verts = model.frames[f0].verts;
    var refIdx = model.frames[0].indices;

    // Deduplicate valid vertex indices while preserving order
    var seen = Object.create(null);
    var sel = [];
    for (var i = 0; i < selIndices.length; i++) {
      var vi = selIndices[i] | 0;
      if (vi >= 0 && vi < nv && !seen[vi]) { seen[vi] = 1; sel.push(vi); }
    }
    if (sel.length < 2) return empty;

    function distSq(a, b) {
      var oa = a * 8, ob = b * 8;
      var dx = verts[oa] - verts[ob], dy = verts[oa + 1] - verts[ob + 1], dz = verts[oa + 2] - verts[ob + 2];
      return dx * dx + dy * dy + dz * dz;
    }
    function triAreaSq(a, b, c) {
      var oa = a * 8, ob = b * 8, oc = c * 8;
      var ex = verts[ob] - verts[oa], ey = verts[ob + 1] - verts[oa + 1], ez = verts[ob + 2] - verts[oa + 2];
      var fx = verts[oc] - verts[oa], fy = verts[oc + 1] - verts[oa + 1], fz = verts[oc + 2] - verts[oa + 2];
      var cx = ey * fz - ez * fy, cy = ez * fx - ex * fz, cz = ex * fy - ey * fx;
      return cx * cx + cy * cy + cz * cz;
    }
    var triKeySet = Object.create(null);
    function triKey(a, b, c) {
      var x = a, y = b, z = c, tmp;
      if (x > y) { tmp = x; x = y; y = tmp; }
      if (y > z) { tmp = y; y = z; z = tmp; }
      if (x > y) { tmp = x; x = y; y = tmp; }
      return x + "," + y + "," + z;
    }
    for (var t = 0; t + 2 < refIdx.length; t += 3) {
      triKeySet[triKey(refIdx[t], refIdx[t + 1], refIdx[t + 2])] = 1;
    }

    var adj = buildAdjacency(nv, refIdx);
    var toAdd = [];
    var reason = "invalid";

    function pushTri(a, b, c) {
      if (a === b || b === c || a === c) return false;
      var k = triKey(a, b, c);
      if (triKeySet[k]) { reason = "exists"; return false; }
      triKeySet[k] = 1;
      toAdd.push([a, b, c]);
      return true;
    }

    if (sel.length === 2) {
      var v0 = sel[0], v1 = sel[1];
      if (distSq(v0, v1) <= 1e-10) {
        return { added: 0, tris: [], reason: "colocated" };
      }
      var mx = (verts[v0 * 8] + verts[v1 * 8]) * 0.5;
      var my = (verts[v0 * 8 + 1] + verts[v1 * 8 + 1]) * 0.5;
      var mz = (verts[v0 * 8 + 2] + verts[v1 * 8 + 2]) * 0.5;
      function scoreCand(u) {
        var ou = u * 8;
        var d0 = Math.sqrt(distSq(u, v0));
        var d1 = Math.sqrt(distSq(u, v1));
        var dm = Math.hypot(verts[ou] - mx, verts[ou + 1] - my, verts[ou + 2] - mz);
        return d0 + d1 + dm * 0.5;
      }
      function pickBestFrom(list) {
        var bestU = -1, bestSc = Infinity;
        for (var k = 0; k < list.length; k++) {
          var u = list[k];
          if (u === v0 || u === v1 || u < 0 || u >= nv) continue;
          if (triKeySet[triKey(v0, v1, u)]) { reason = "exists"; continue; }
          if (triAreaSq(v0, v1, u) <= 1e-10) continue;
          var sc = scoreCand(u);
          if (sc < bestSc) { bestSc = sc; bestU = u; }
        }
        return bestU;
      }

      // Tier 1: common neighbor of both v0 and v1
      var adj0 = adj[v0] || [];
      var adj1 = adj[v1] || [];
      var set1 = Object.create(null);
      for (var j1 = 0; j1 < adj1.length; j1++) set1[adj1[j1]] = 1;
      var common = [];
      for (var j0 = 0; j0 < adj0.length; j0++) {
        if (set1[adj0[j0]]) common.push(adj0[j0]);
      }
      var bestThird = pickBestFrom(common);

      // Tier 2: neighbor of either v0 or v1 on the existing mesh
      if (bestThird < 0) {
        var nbrs = adj0.concat(adj1);
        bestThird = pickBestFrom(nbrs);
      }

      // Tier 3: nearest existing mesh vertex (connects floating 2-vert pair to main model)
      if (bestThird < 0) {
        var meshVerts = [];
        var otherVerts = [];
        for (var u2 = 0; u2 < nv; u2++) {
          if (u2 === v0 || u2 === v1) continue;
          if (adj[u2] && adj[u2].length) meshVerts.push(u2);
          else otherVerts.push(u2);
        }
        bestThird = pickBestFrom(meshVerts);
        if (bestThird < 0) bestThird = pickBestFrom(otherVerts);
      }

      if (bestThird >= 0) {
        pushTri(v0, v1, bestThird);
      }
    } else if (sel.length === 3) {
      if (triAreaSq(sel[0], sel[1], sel[2]) <= 1e-10) {
        return { added: 0, tris: [], reason: "colocated" };
      }
      pushTri(sel[0], sel[1], sel[2]);
    } else {
      // 4+ vertices: check if isolated vertex/vertices are combined with a selected part of the mesh
      var isolated = [];
      var connected = [];
      for (var si = 0; si < sel.length; si++) {
        var sv = sel[si];
        if (adj[sv] && adj[sv].length) connected.push(sv);
        else isolated.push(sv);
      }
      if (isolated.length > 0 && connected.length >= 2 && connected.length > 6) {
        var connSet = Object.create(null);
        for (var ci = 0; ci < connected.length; ci++) connSet[connected[ci]] = 1;
        for (var ii = 0; ii < isolated.length; ii++) {
          var iso = isolated[ii];
          // Find closest vertex in connected, then best adjacent vertex in connected forming a triangle
          var nearest = -1, nearD = Infinity;
          for (var c2 = 0; c2 < connected.length; c2++) {
            var cv = connected[c2];
            var d2 = distSq(iso, cv);
            if (d2 > 1e-10 && d2 < nearD) { nearD = d2; nearest = cv; }
          }
          if (nearest < 0) continue;
          var bestPartner = -1, bestPSc = Infinity;
          var nAdj = adj[nearest] || [];
          for (var na = 0; na < nAdj.length; na++) {
            var p = nAdj[na];
            if (!connSet[p] || p === nearest) continue;
            if (triKeySet[triKey(iso, nearest, p)]) { reason = "exists"; continue; }
            if (triAreaSq(iso, nearest, p) <= 1e-10) continue;
            var scP = distSq(iso, p);
            if (scP < bestPSc) { bestPSc = scP; bestPartner = p; }
          }
          if (bestPartner < 0) {
            for (var c3 = 0; c3 < connected.length; c3++) {
              var p2 = connected[c3];
              if (p2 === nearest) continue;
              if (triKeySet[triKey(iso, nearest, p2)]) continue;
              if (triAreaSq(iso, nearest, p2) <= 1e-10) continue;
              var scP2 = distSq(iso, p2);
              if (scP2 < bestPSc) { bestPSc = scP2; bestPartner = p2; }
            }
          }
          if (bestPartner >= 0) pushTri(iso, nearest, bestPartner);
        }
      } else {
        // Order polygon vertices cyclically around centroid in their best-fit plane, then fan-triangulate
        var cen = computeSelectionCenter(verts, sel);
        var avgN = [0, 0, 0];
        for (var pi = 0; pi < sel.length; pi++) {
          var a1 = sel[pi], b1 = sel[(pi + 1) % sel.length];
          var px1 = verts[a1 * 8] - cen[0], py1 = verts[a1 * 8 + 1] - cen[1], pz1 = verts[a1 * 8 + 2] - cen[2];
          var px2 = verts[b1 * 8] - cen[0], py2 = verts[b1 * 8 + 1] - cen[1], pz2 = verts[b1 * 8 + 2] - cen[2];
          avgN[0] += py1 * pz2 - pz1 * py2;
          avgN[1] += pz1 * px2 - px1 * pz2;
          avgN[2] += px1 * py2 - py1 * px2;
        }
        var nl = Math.hypot(avgN[0], avgN[1], avgN[2]);
        if (nl < 1e-6) {
          // Fallback normal from first non-colinear triple
          for (var t1 = 1; t1 < sel.length - 1 && nl < 1e-6; t1++) {
            var q0 = sel[0], q1 = sel[t1], q2 = sel[t1 + 1];
            var ex = verts[q1 * 8] - verts[q0 * 8], ey = verts[q1 * 8 + 1] - verts[q0 * 8 + 1], ez = verts[q1 * 8 + 2] - verts[q0 * 8 + 2];
            var fx = verts[q2 * 8] - verts[q0 * 8], fy = verts[q2 * 8 + 1] - verts[q0 * 8 + 1], fz = verts[q2 * 8 + 2] - verts[q0 * 8 + 2];
            avgN = [ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx];
            nl = Math.hypot(avgN[0], avgN[1], avgN[2]);
          }
        }
        var ordered = sel.slice();
        if (nl >= 1e-6) {
          var nn = [avgN[0] / nl, avgN[1] / nl, avgN[2] / nl];
          var refAxis = Math.abs(nn[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
          var ux = nn[1] * refAxis[2] - nn[2] * refAxis[1];
          var uy = nn[2] * refAxis[0] - nn[0] * refAxis[2];
          var uz = nn[0] * refAxis[1] - nn[1] * refAxis[0];
          var ul = Math.hypot(ux, uy, uz) || 1;
          ux /= ul; uy /= ul; uz /= ul;
          var vx = nn[1] * uz - nn[2] * uy;
          var vy = nn[2] * ux - nn[0] * uz;
          var vz = nn[0] * uy - nn[1] * ux;
          ordered.sort(function (va, vb) {
            var dax = verts[va * 8] - cen[0], day = verts[va * 8 + 1] - cen[1], daz = verts[va * 8 + 2] - cen[2];
            var dbx = verts[vb * 8] - cen[0], dby = verts[vb * 8 + 1] - cen[1], dbz = verts[vb * 8 + 2] - cen[2];
            return Math.atan2(dax * vx + day * vy + daz * vz, dax * ux + day * uy + daz * uz) -
                   Math.atan2(dbx * vx + dby * vy + dbz * vz, dbx * ux + dby * uy + dbz * uz);
          });
        }
        var maxTris = Math.min(ordered.length - 2, 62);
        for (var fi = 1; fi <= maxTris; fi++) {
          var p0 = ordered[0], p1 = ordered[fi], p2 = ordered[fi + 1];
          if (triAreaSq(p0, p1, p2) > 1e-10) pushTri(p0, p1, p2);
        }
      }
    }

    if (!toAdd.length) return { added: 0, tris: [], reason: reason };

    var addIndicesCount = toAdd.length * 3;
    var newLen = model.numIndices + addIndicesCount;
    for (var f = 0; f < model.frames.length; f++) {
      var oldI = model.frames[f].indices;
      var nextI = new Uint16Array(oldI.length + addIndicesCount);
      nextI.set(oldI, 0);
      var w = oldI.length;
      for (var ti = 0; ti < toAdd.length; ti++) {
        nextI[w++] = toAdd[ti][0];
        nextI[w++] = toAdd[ti][1];
        nextI[w++] = toAdd[ti][2];
      }
      model.frames[f].indices = nextI;
    }
    model.numIndices = newLen;
    model.numTris = Math.floor(newLen / 3);

    // Recompute normals for any previously-isolated vertices touched by the new faces
    var newlyConnected = [];
    var ncSeen = Object.create(null);
    for (var ti2 = 0; ti2 < toAdd.length; ti2++) {
      for (var k2 = 0; k2 < 3; k2++) {
        var vIdx = toAdd[ti2][k2];
        if (!ncSeen[vIdx] && (!adj[vIdx] || adj[vIdx].length === 0)) {
          ncSeen[vIdx] = 1;
          newlyConnected.push(vIdx);
        }
      }
    }
    if (newlyConnected.length) {
      recalculateNormals(model, 0, newlyConnected, true);
    }

    rebuildModelParts(model);
    return { added: toAdd.length, tris: toAdd, reason: "ok" };
  }

  function deleteVertices(model, selIndices) {
    if (!model || model.format !== "mmd" || !selIndices || !selIndices.length) return false;
    var oldNv = model.numVerts;
    var drop = new Uint8Array(oldNv);
    var dropCnt = 0;
    for (var i = 0; i < selIndices.length; i++) {
      var vi = selIndices[i] | 0;
      if (vi >= 0 && vi < oldNv && !drop[vi]) { drop[vi] = 1; dropCnt++; }
    }
    if (!dropCnt || dropCnt >= oldNv) return false;

    var remap = new Int32Array(oldNv);
    var nextNv = 0;
    for (var v = 0; v < oldNv; v++) remap[v] = drop[v] ? -1 : nextNv++;

    // Keep triangles with no dropped vertices (use frame 0 count for consistent MMD stride)
    var refIdx = model.frames[0].indices;
    var keptCount = 0;
    for (var t = 0; t + 2 < refIdx.length; t += 3) {
      var a0 = refIdx[t], b0 = refIdx[t + 1], c0 = refIdx[t + 2];
      if (a0 < oldNv && b0 < oldNv && c0 < oldNv && !drop[a0] && !drop[b0] && !drop[c0]) {
        keptCount += 3;
      }
    }

    for (var f = 0; f < model.frames.length; f++) {
      var oldV = model.frames[f].verts;
      var nextV = new Float32Array(nextNv * 8);
      for (var v2 = 0; v2 < oldNv; v2++) {
        if (drop[v2]) continue;
        var nv = remap[v2];
        nextV.set(oldV.subarray(v2 * 8, v2 * 8 + 8), nv * 8);
      }
      model.frames[f].verts = nextV;

      var oldI = model.frames[f].indices;
      var nextI = new Uint16Array(keptCount);
      var w = 0;
      for (var t2 = 0; t2 + 2 < oldI.length && w + 2 < keptCount; t2 += 3) {
        var a = oldI[t2], b = oldI[t2 + 1], c = oldI[t2 + 2];
        if (a < oldNv && b < oldNv && c < oldNv && !drop[a] && !drop[b] && !drop[c]) {
          nextI[w++] = remap[a];
          nextI[w++] = remap[b];
          nextI[w++] = remap[c];
        }
      }
      model.frames[f].indices = nextI;
    }

    model.numVerts = nextNv;
    model.numIndices = keptCount;
    model.numTris = Math.floor(keptCount / 3);
    rebuildModelParts(model);
    return true;
  }

  function growSelection(adjacency, selIndices, hiddenVerts) {
    if (!adjacency || !selIndices || !selIndices.length) return [];
    var set = Object.create(null);
    var out = [];
    for (var i = 0; i < selIndices.length; i++) {
      var v = selIndices[i];
      if (!set[v]) { set[v] = 1; out.push(v); }
      var adj = adjacency[v];
      if (!adj) continue;
      for (var j = 0; j < adj.length; j++) {
        var n = adj[j];
        if (!set[n] && !(hiddenVerts && hiddenVerts[n])) { set[n] = 1; out.push(n); }
      }
    }
    out.sort(function (a, b) { return a - b; });
    return out;
  }

  function selectMirrorX(verts, selIndices, eps) {
    if (!verts || !selIndices || !selIndices.length) return [];
    var tol = Math.max(1e-4, eps || 1e-3);
    var nv = Math.floor(verts.length / 8);
    var set = Object.create(null);
    var out = [];
    for (var i = 0; i < selIndices.length; i++) {
      var v = selIndices[i];
      if (!set[v]) { set[v] = 1; out.push(v); }
      var sx = verts[v * 8], sy = verts[v * 8 + 1], sz = verts[v * 8 + 2];
      for (var k = 0; k < nv; k++) {
        if (set[k]) continue;
        var o = k * 8;
        if (Math.abs(verts[o] + sx) <= tol && Math.abs(verts[o + 1] - sy) <= tol && Math.abs(verts[o + 2] - sz) <= tol) {
          set[k] = 1; out.push(k);
        }
      }
    }
    out.sort(function (a, b) { return a - b; });
    return out;
  }

  function computeFrameDiff(model, frameIdx0Based) {
    if (!model || !model.frames || frameIdx0Based <= 0 || frameIdx0Based >= model.frames.length) {
      return { movedVerts: 0, byPart: [] };
    }
    var a = model.frames[frameIdx0Based].verts;
    var b = model.frames[frameIdx0Based - 1].verts;
    var nv = Math.min(model.numVerts, Math.floor(a.length / 8), Math.floor(b.length / 8));
    var vPart = new Int32Array(nv);
    vPart.fill(-1);
    for (var p = 0; p < model.parts.length; p++) {
      var pv = model.parts[p].verts;
      if (!pv) continue;
      for (var j = 0; j < pv.length; j++) if (pv[j] < nv) vPart[pv[j]] = p;
    }
    var perPart = new Int32Array(model.parts.length);
    var moved = 0;
    for (var i = 0; i < nv; i++) {
      var o = i * 8;
      if (Math.abs(a[o] - b[o]) > 1e-5 || Math.abs(a[o + 1] - b[o + 1]) > 1e-5 || Math.abs(a[o + 2] - b[o + 2]) > 1e-5) {
        moved++;
        if (vPart[i] >= 0) perPart[vPart[i]]++;
      }
    }
    var byPart = [];
    for (var p2 = 0; p2 < model.parts.length; p2++) {
      if (perPart[p2] > 0) byPart.push({ partIdx: p2, moved: perPart[p2] });
    }
    return { movedVerts: moved, byPart: byPart };
  }

  function shiftClipsForInsert(clips, afterFrame1Based, count) {
    if (!clips || count <= 0) return false;
    var changed = false;
    for (var i = 0; i < clips.length; i++) {
      var c = clips[i];
      if (!c.hasRange) continue;
      if (c.rangeStart > afterFrame1Based) { c.rangeStart += count; changed = true; }
      if (c.rangeEnd > afterFrame1Based) { c.rangeEnd += count; changed = true; }
      if (c.startframe != null && c.startframe > afterFrame1Based) { c.startframe += count; changed = true; }
      if (c.frameSounds && c.frameSounds.length) {
        for (var j = 0; j < c.frameSounds.length; j++) {
          if (c.frameSounds[j].frame > afterFrame1Based) { c.frameSounds[j].frame += count; changed = true; }
        }
      }
    }
    return changed;
  }

  function shiftClipsForDelete(clips, frame1Based) {
    if (!clips) return false;
    var changed = false;
    for (var i = 0; i < clips.length; i++) {
      var c = clips[i];
      if (!c.hasRange) continue;
      if (c.rangeStart > frame1Based) { c.rangeStart = Math.max(1, c.rangeStart - 1); changed = true; }
      if (c.rangeEnd > frame1Based) { c.rangeEnd = Math.max(1, c.rangeEnd - 1); changed = true; }
      if (c.startframe != null && c.startframe > frame1Based) { c.startframe = Math.max(1, c.startframe - 1); changed = true; }
      if (c.frameSounds && c.frameSounds.length) {
        for (var j = 0; j < c.frameSounds.length; j++) {
          if (c.frameSounds[j].frame > frame1Based) { c.frameSounds[j].frame = Math.max(1, c.frameSounds[j].frame - 1); changed = true; }
        }
      }
    }
    return changed;
  }

  function insertFrameAfter(model, frameIdx0Based, copyCurrent) {
    if (!model || model.format !== "mmd" || !model.frames.length) return -1;
    var idx = Math.max(0, Math.min(model.frames.length - 1, frameIdx0Based | 0));
    var src = copyCurrent ? model.frames[idx] : model.frames[0];
    var clone = {
      verts: new Float32Array(src.verts),
      indices: new Uint16Array(src.indices),
      colors: src.colors ? new Uint8Array(src.colors) : null
    };
    model.frames.splice(idx + 1, 0, clone);
    model.numFrames = model.frames.length;
    model.declaredFrames = model.frames.length;
    recomputeModelBounds(model);
    return idx + 1;
  }

  function deleteFrameAt(model, frameIdx0Based) {
    if (!model || model.format !== "mmd" || model.frames.length <= 2) return false;
    var idx = frameIdx0Based | 0;
    if (idx <= 0 || idx >= model.frames.length) return false; // preserve base pose frame 0
    model.frames.splice(idx, 1);
    model.numFrames = model.frames.length;
    model.declaredFrames = model.frames.length;
    recomputeModelBounds(model);
    return true;
  }

  function generateTweenFrames(model, frameA0, frameB0, count) {
    if (!model || model.format !== "mmd" || !model.frames.length) return 0;
    var aIdx = frameA0 | 0, bIdx = frameB0 | 0;
    var n = Math.max(1, Math.min(240, count | 0));
    if (aIdx < 0 || bIdx < 0 || aIdx >= model.frames.length || bIdx >= model.frames.length || aIdx === bIdx) return 0;
    var frA = model.frames[aIdx], frB = model.frames[bIdx];
    if (frA.verts.length !== frB.verts.length) return 0;
    var nv = model.numVerts;
    var mids = [];
    for (var k = 1; k <= n; k++) {
      var t = k / (n + 1);
      var mv = new Float32Array(frA.verts.length);
      for (var i = 0; i < nv; i++) {
        var o = i * 8;
        mv[o]     = frA.verts[o]     + (frB.verts[o]     - frA.verts[o])     * t;
        mv[o + 1] = frA.verts[o + 1] + (frB.verts[o + 1] - frA.verts[o + 1]) * t;
        mv[o + 2] = frA.verts[o + 2] + (frB.verts[o + 2] - frA.verts[o + 2]) * t;
        var nx = frA.verts[o + 3] + (frB.verts[o + 3] - frA.verts[o + 3]) * t;
        var ny = frA.verts[o + 4] + (frB.verts[o + 4] - frA.verts[o + 4]) * t;
        var nz = frA.verts[o + 5] + (frB.verts[o + 5] - frA.verts[o + 5]) * t;
        var nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (nl > 1e-6) { nx /= nl; ny /= nl; nz /= nl; }
        mv[o + 3] = nx; mv[o + 4] = ny; mv[o + 5] = nz;
        mv[o + 6] = frA.verts[o + 6];
        mv[o + 7] = frA.verts[o + 7];
      }
      mids.push({ verts: mv, indices: new Uint16Array(frA.indices), colors: null });
    }
    Array.prototype.splice.apply(model.frames, [aIdx + 1, 0].concat(mids));
    model.numFrames = model.frames.length;
    model.declaredFrames = model.frames.length;
    recomputeModelBounds(model);
    return n;
  }

  function applyAnimScriptEdits(origText, clips) {
    var text = String(origText || "");
    var lb = text.indexOf("\r\n") !== -1 ? "\r\n" : "\n";

    function fmtFps(v) {
      var s = Number(v || 10).toFixed(4).replace(/\.?0+$/, "");
      return s || "10";
    }

    function replaceOrInsertProp(bodyText, token, valStr, indent) {
      var clean = stripScriptComments(bodyText);
      var re = new RegExp("(\\" + token + "(?![A-Za-z0-9_])\\s+)(\"[^\"]*\"|[^\\r\\n{}]+)", "i");
      var m = re.exec(clean);
      if (m) {
        var valStart = m.index + m[1].length;
        var valEnd = valStart + m[2].replace(/\s+$/, "").length;
        return bodyText.slice(0, valStart) + valStr + bodyText.slice(valEnd);
      }
      // Insert before trailing whitespace/newline of block
      var trimEnd = bodyText.replace(/[ \t]*$/, "");
      var suffix = trimEnd.endsWith("\n") ? "" : lb;
      return trimEnd + suffix + indent + token + " " + valStr + lb;
    }

    function updateSubSound(bodyText, subTok, soundPath, stopOnChange, indent) {
      var clean = stripScriptComments(bodyText);
      var blk = findTokenBlock(clean, subTok, 0);
      if (blk) {
        var inner = bodyText.slice(blk.open + 1, blk.close);
        inner = replaceOrInsertProp(inner, "$sound", '"' + soundPath + '"', indent + "\t");
        if (stopOnChange !== undefined) {
          inner = replaceOrInsertProp(inner, "$stop_on_change", stopOnChange ? "1" : "0", indent + "\t");
        }
        return bodyText.slice(0, blk.open + 1) + inner + bodyText.slice(blk.close);
      }
      var add = indent + subTok + lb + indent + "{" + lb +
        indent + "\t$sound \"" + soundPath + "\"" + lb +
        (stopOnChange !== undefined ? (indent + "\t$stop_on_change " + (stopOnChange ? "1" : "0") + lb) : "") +
        indent + "}" + lb;
      return bodyText.replace(/[ \t]*$/, "") + (bodyText.trimEnd().endsWith("\n") ? "" : lb) + add;
    }

    function formatNewClipBlock(c) {
      var s = lb + "\t$frameset" + lb + "\t{" + lb;
      s += '\t\t$name "' + c.name + '"' + lb;
      s += "\t\t$fps " + fmtFps(c.fps) + lb;
      if (c.hasRange) s += "\t\t$range " + c.rangeStart + " " + c.rangeEnd + lb;
      s += "\t\t$loop " + (c.loop ? "1" : "0") + lb;
      s += "\t\t$lerp " + (c.lerp ? "1" : "0") + lb;
      if (c.startframe != null) s += "\t\t$startframe " + c.startframe + lb;
      if (c.canBreak) s += "\t\t$break 1" + lb;
      if (c.follow) s += '\t\t$follow "' + c.follow + '"' + lb;
      if (c.startSound && c.startSound.sound) {
        s += "\t\t$start_sound" + lb + "\t\t{" + lb +
          '\t\t\t$sound "' + c.startSound.sound + '"' + lb +
          "\t\t\t$stop_on_change " + (c.startSound.stopOnChange ? "1" : "0") + lb +
          "\t\t}" + lb;
      }
      if (c.loopSound && c.loopSound.sound) {
        s += "\t\t$loop_sound" + lb + "\t\t{" + lb +
          '\t\t\t$sound "' + c.loopSound.sound + '"' + lb +
          "\t\t}" + lb;
      }
      s += "\t}" + lb;
      return s;
    }

    var disk = parseAnimScript(text);
    var matchedOrig = Object.create(null);

    function findClipByOrig(origName) {
      for (var i = 0; i < clips.length; i++) {
        if ((clips[i].origName || clips[i].name) === origName && !matchedOrig["idx_" + i]) {
          matchedOrig["idx_" + i] = 1;
          return clips[i];
        }
      }
      return null;
    }

    // Patch/remove existing blocks from bottom to top so earlier byte offsets stay valid
    for (var i = disk.clips.length - 1; i >= 0; i--) {
      var d = disk.clips[i];
      var c = findClipByOrig(d.origName);
      if (!c) {
        var delStart = d.srcBegin;
        while (delStart > 0 && (text[delStart - 1] === " " || text[delStart - 1] === "\t")) delStart--;
        var delEnd = d.srcEnd;
        if (text[delEnd] === "\r" && text[delEnd + 1] === "\n") delEnd += 2;
        else if (text[delEnd] === "\n") delEnd += 1;
        text = text.slice(0, delStart) + text.slice(delEnd);
        continue;
      }

      var body = text.slice(d.bodyBegin, d.bodyEnd);
      var changed = false;
      if (c.name !== d.name) { body = replaceOrInsertProp(body, "$name", '"' + c.name + '"', "\t\t"); changed = true; }
      if (Math.abs((c.fps || 10) - (d.fps || 10)) > 1e-4) { body = replaceOrInsertProp(body, "$fps", fmtFps(c.fps), "\t\t"); changed = true; }
      if (c.hasRange && (c.rangeStart !== d.rangeStart || c.rangeEnd !== d.rangeEnd || !d.hasRange)) {
        body = replaceOrInsertProp(body, "$range", c.rangeStart + " " + c.rangeEnd, "\t\t"); changed = true;
      }
      if (!!c.loop !== !!d.loop) { body = replaceOrInsertProp(body, "$loop", c.loop ? "1" : "0", "\t\t"); changed = true; }
      if (!!c.lerp !== !!d.lerp) { body = replaceOrInsertProp(body, "$lerp", c.lerp ? "1" : "0", "\t\t"); changed = true; }
      if (c.startframe != null && c.startframe !== d.startframe) {
        body = replaceOrInsertProp(body, "$startframe", String(c.startframe), "\t\t"); changed = true;
      }
      if (!!c.canBreak !== !!d.canBreak) { body = replaceOrInsertProp(body, "$break", c.canBreak ? "1" : "0", "\t\t"); changed = true; }
      if ((c.follow || "") !== (d.follow || "") && c.follow) {
        body = replaceOrInsertProp(body, "$follow", '"' + c.follow + '"', "\t\t"); changed = true;
      }
      if (c.startSound && c.startSound.sound &&
          (!d.startSound || d.startSound.sound !== c.startSound.sound || !!d.startSound.stopOnChange !== !!c.startSound.stopOnChange)) {
        body = updateSubSound(body, "$start_sound", c.startSound.sound, !!c.startSound.stopOnChange, "\t\t");
        changed = true;
      }
      if (c.loopSound && c.loopSound.sound && (!d.loopSound || d.loopSound.sound !== c.loopSound.sound)) {
        body = updateSubSound(body, "$loop_sound", c.loopSound.sound, undefined, "\t\t");
        changed = true;
      }
      if (changed) {
        text = text.slice(0, d.bodyBegin) + body + text.slice(d.bodyEnd);
      }
    }

    // Append newly added clips before closing '}' of $animation
    var added = [];
    for (var j = 0; j < clips.length; j++) {
      if (!matchedOrig["idx_" + j]) added.push(clips[j]);
    }
    if (added.length) {
      var blocks = added.map(formatNewClipBlock).join("");
      var cleanNow = stripScriptComments(text);
      var animNow = findTokenBlock(cleanNow, "$animation", 0);
      if (animNow) {
        text = text.slice(0, animNow.close) + blocks + text.slice(animNow.close);
      } else {
        text = (text ? (text + lb + lb) : "") + "$animation" + lb + "{" + blocks + "}" + lb;
      }
    }
    return text;
  }

  /* ---------- 3D Importers (Wavefront OBJ & Binary glTF 2.0 .GLB) ---------- */
  function parseObjToMmd(objText, opts) {
    opts = opts || {};
    var flipV = opts.flipV !== false; // OBJ V=0 bottom -> MMD V=0 top
    var zUp = !!opts.zUp;
    var scale = Number(opts.scale) || 1;
    var pos = [], nrm = [], uvs = [];
    var vertMap = Object.create(null);
    var outVerts = [];
    var outIdx = [];

    function remap(x, y, z) {
      if (zUp) return [x * scale, z * scale, -y * scale];
      return [x * scale, y * scale, z * scale];
    }

    function getVert(pi, ti, ni) {
      var key = pi + "/" + ti + "/" + ni;
      var ex = vertMap[key];
      if (ex !== undefined) return ex;
      var idx = outVerts.length / 8;
      if (idx >= 65535) throw new Error("OBJ exceeds MMD 16-bit vertex limit (65535)");
      var p = (pi >= 0 && pi * 3 + 2 < pos.length) ? remap(pos[pi * 3], pos[pi * 3 + 1], pos[pi * 3 + 2]) : [0, 0, 0];
      var n = (ni >= 0 && ni * 3 + 2 < nrm.length) ? remap(nrm[ni * 3], nrm[ni * 3 + 1], nrm[ni * 3 + 2]) : [0, 0, 0];
      var u = (ti >= 0 && ti * 2 + 1 < uvs.length) ? uvs[ti * 2] : 0;
      var v = (ti >= 0 && ti * 2 + 1 < uvs.length) ? (flipV ? (1 - uvs[ti * 2 + 1]) : uvs[ti * 2 + 1]) : 0;
      outVerts.push(p[0], p[1], p[2], n[0], n[1], n[2], u, v);
      vertMap[key] = idx;
      return idx;
    }

    var lines = String(objText || "").split(/\r?\n/);
    for (var li = 0; li < lines.length; li++) {
      var line = lines[li].trim();
      if (!line || line.charCodeAt(0) === 35) continue;
      var parts = line.split(/\s+/);
      var cmd = parts[0];
      if (cmd === "v" && parts.length >= 4) {
        pos.push(parseFloat(parts[1]) || 0, parseFloat(parts[2]) || 0, parseFloat(parts[3]) || 0);
      } else if (cmd === "vn" && parts.length >= 4) {
        nrm.push(parseFloat(parts[1]) || 0, parseFloat(parts[2]) || 0, parseFloat(parts[3]) || 0);
      } else if (cmd === "vt" && parts.length >= 3) {
        uvs.push(parseFloat(parts[1]) || 0, parseFloat(parts[2]) || 0);
      } else if (cmd === "f" && parts.length >= 4) {
        var face = [];
        for (var k = 1; k < parts.length; k++) {
          var sp = parts[k].split("/");
          var pi = parseInt(sp[0], 10);
          var ti = sp.length > 1 && sp[1] !== "" ? parseInt(sp[1], 10) : 0;
          var ni = sp.length > 2 && sp[2] !== "" ? parseInt(sp[2], 10) : 0;
          pi = pi < 0 ? (pos.length / 3) + pi : (pi - 1);
          ti = ti < 0 ? (uvs.length / 2) + ti : (ti > 0 ? ti - 1 : -1);
          ni = ni < 0 ? (nrm.length / 3) + ni : (ni > 0 ? ni - 1 : -1);
          face.push(getVert(pi, ti, ni));
        }
        for (var f = 2; f < face.length; f++) {
          outIdx.push(face[0], face[f - 1], face[f]);
        }
      }
    }

    if (!outVerts.length || !outIdx.length) {
      throw new Error("OBJ contains no triangles");
    }

    var verts = new Float32Array(outVerts);
    var indices = new Uint16Array(outIdx);
    var nv = verts.length / 8;
    var model = {
      format: "mmd",
      version: 1,
      magic: 0xCCCC,
      declaredFrames: 1,
      numFrames: 1,
      numVerts: nv,
      numTris: indices.length / 3,
      numIndices: indices.length,
      perFrameBytes: nv * 32 + indices.length * 2,
      sameIndicesAcrossFrames: true,
      upAxis: 2,
      forwardAxis: 4,
      unitsPerMetre: 1,
      name: opts.name || "",
      frames: [{ verts: verts, indices: indices, colors: null }],
      frameBounds: [],
      bounds: null,
      parts: [],
      materials: [],
      submeshes: [],
      collisions: [],
      points: [],
      hasVertexColors: false
    };
    if (!nrm.length) recalculateNormals(model, 0, null, false);
    rebuildModelParts(model);
    return model;
  }

  function parseGlbToMmd(input, opts) {
    opts = opts || {};
    var u8 = toUint8(input);
    if (u8.byteLength < 20) throw new Error("GLB too small");
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (dv.getUint32(0, true) !== 0x46546C67) throw new Error("Not a valid GLB file");
    var off = 12;
    var gltf = null;
    var bin = null;
    while (off + 8 <= u8.byteLength) {
      var cLen = dv.getUint32(off, true);
      var cType = dv.getUint32(off + 4, true);
      var cStart = off + 8;
      if (cStart + cLen > u8.byteLength) break;
      if (cType === 0x4E4F534A) {
        gltf = JSON.parse(decodeUtf8Slice(u8, cStart, cStart + cLen));
      } else if (cType === 0x004E4942) {
        bin = u8.subarray(cStart, cStart + cLen);
      }
      off = cStart + cLen;
    }
    if (!gltf || !bin) throw new Error("GLB missing JSON or BIN chunk");

    var bvs = gltf.bufferViews || [];
    var accs = gltf.accessors || [];
    var COMP_SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
    var TYPE_CNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

    function readAccessor(accIdx) {
      var acc = accs[accIdx];
      if (!acc) return null;
      var bv = bvs[acc.bufferView];
      if (!bv) return null;
      var compCnt = TYPE_CNT[acc.type] || 1;
      var compSz = COMP_SIZE[acc.componentType] || 4;
      var stride = bv.byteStride || (compCnt * compSz);
      var base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
      var bdv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
      var out = new Float32Array(acc.count * compCnt);
      for (var i = 0; i < acc.count; i++) {
        var row = base + i * stride;
        for (var k = 0; k < compCnt; k++) {
          var p = row + k * compSz;
          var val = 0;
          if (acc.componentType === 5126) val = bdv.getFloat32(p, true);
          else if (acc.componentType === 5123) val = bdv.getUint16(p, true);
          else if (acc.componentType === 5125) val = bdv.getUint32(p, true);
          else if (acc.componentType === 5121) val = bdv.getUint8(p);
          else if (acc.componentType === 5122) val = bdv.getInt16(p, true);
          else if (acc.componentType === 5120) val = bdv.getInt8(p);
          out[i * compCnt + k] = val;
        }
      }
      return out;
    }

    function mulM4(a, b) {
      var m = new Float32Array(16);
      for (var c = 0; c < 4; c++) {
        for (var r = 0; r < 4; r++) {
          m[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
        }
      }
      return m;
    }

    function nodeMatrix(nd) {
      if (nd && nd.matrix && nd.matrix.length === 16) return new Float32Array(nd.matrix);
      var t = (nd && nd.translation) || [0, 0, 0];
      var q = (nd && nd.rotation) || [0, 0, 0, 1];
      var s = (nd && nd.scale) || [1, 1, 1];
      var x = q[0], y = q[1], z = q[2], w = q[3];
      var x2 = x + x, y2 = y + y, z2 = z + z;
      var xx = x * x2, xy = x * y2, xz = x * z2;
      var yy = y * y2, yz = y * z2, zz = z * z2;
      var wx = w * x2, wy = w * y2, wz = w * z2;
      return new Float32Array([
        (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
        (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
        (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
        t[0], t[1], t[2], 1
      ]);
    }

    var outVerts = [];
    var outIdx = [];
    var hadNormals = false;
    var scale = Number(opts.scale) || 1;
    var flipV = !!opts.flipV;

    function visitNode(ni, parentMat) {
      var nd = (gltf.nodes || [])[ni];
      if (!nd) return;
      var mat = mulM4(parentMat, nodeMatrix(nd));
      if (nd.mesh != null && gltf.meshes && gltf.meshes[nd.mesh]) {
        var mesh = gltf.meshes[nd.mesh];
        var prims = mesh.primitives || [];
        for (var pi = 0; pi < prims.length; pi++) {
          var pr = prims[pi];
          if (pr.mode != null && pr.mode !== 4) continue;
          var pArr = readAccessor(pr.attributes && pr.attributes.POSITION);
          if (!pArr) continue;
          var nArr = pr.attributes.NORMAL != null ? readAccessor(pr.attributes.NORMAL) : null;
          if (nArr) hadNormals = true;
          var uvArr = pr.attributes.TEXCOORD_0 != null ? readAccessor(pr.attributes.TEXCOORD_0) : null;
          var iArr = pr.indices != null ? readAccessor(pr.indices) : null;

          var baseV = outVerts.length / 8;
          var vCnt = pArr.length / 3;
          if (baseV + vCnt > 65535) throw new Error("GLB exceeds MMD 16-bit vertex limit (65535)");

          for (var v = 0; v < vCnt; v++) {
            var px = pArr[v * 3], py = pArr[v * 3 + 1], pz = pArr[v * 3 + 2];
            var tx = (mat[0] * px + mat[4] * py + mat[8] * pz + mat[12]) * scale;
            var ty = (mat[1] * px + mat[5] * py + mat[9] * pz + mat[13]) * scale;
            var tz = (mat[2] * px + mat[6] * py + mat[10] * pz + mat[14]) * scale;
            var nx = 0, ny = 1, nz = 0;
            if (nArr) {
              var onx = nArr[v * 3], ony = nArr[v * 3 + 1], onz = nArr[v * 3 + 2];
              nx = mat[0] * onx + mat[4] * ony + mat[8] * onz;
              ny = mat[1] * onx + mat[5] * ony + mat[9] * onz;
              nz = mat[2] * onx + mat[6] * ony + mat[10] * onz;
              var nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
              nx /= nl; ny /= nl; nz /= nl;
            }
            var u = uvArr ? uvArr[v * 2] : 0;
            var vv = uvArr ? (flipV ? (1 - uvArr[v * 2 + 1]) : uvArr[v * 2 + 1]) : 0;
            outVerts.push(tx, ty, tz, nx, ny, nz, u, vv);
          }
          if (iArr) {
            for (var k = 0; k < iArr.length; k++) outIdx.push(baseV + (iArr[k] | 0));
          } else {
            for (var k2 = 0; k2 < vCnt; k2++) outIdx.push(baseV + k2);
          }
        }
      }
      if (nd.children) {
        for (var ci = 0; ci < nd.children.length; ci++) visitNode(nd.children[ci], mat);
      }
    }

    var ident = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
    var scene = gltf.scenes && gltf.scenes[gltf.scene || 0];
    var roots = (scene && scene.nodes) ? scene.nodes : (gltf.nodes ? gltf.nodes.map(function (_, idx) { return idx; }) : []);
    for (var r = 0; r < roots.length; r++) visitNode(roots[r], ident);

    if (!outVerts.length || !outIdx.length) throw new Error("GLB contains no triangle meshes");
    var verts = new Float32Array(outVerts);
    var indices = new Uint16Array(outIdx);
    var nv = verts.length / 8;
    var model = {
      format: "mmd",
      version: 1,
      magic: 0xCCCC,
      declaredFrames: 1,
      numFrames: 1,
      numVerts: nv,
      numTris: Math.floor(indices.length / 3),
      numIndices: indices.length,
      perFrameBytes: nv * 32 + indices.length * 2,
      sameIndicesAcrossFrames: true,
      upAxis: 2,
      forwardAxis: 4,
      unitsPerMetre: 1,
      name: opts.name || "",
      frames: [{ verts: verts, indices: indices, colors: null }],
      frameBounds: [],
      bounds: null,
      parts: [],
      materials: [],
      submeshes: [],
      collisions: [],
      points: [],
      hasVertexColors: false
    };
    if (!hadNormals) recalculateNormals(model, 0, null, false);
    rebuildModelParts(model);
    return model;
  }

  return {
    AZM_MAGIC: AZM_MAGIC,
    AXIS_NAMES: AXIS_NAMES,
    BLEND_NAMES: BLEND_NAMES,
    parseMmd: parseMmd,
    serializeMmd: serializeMmd,
    parseAzm: parseAzm,
    parseModel: parseModel,
    buildConnectedParts: buildConnectedParts,
    buildAdjacency: buildAdjacency,
    computeVertsBounds: computeVertsBounds,
    recomputeModelBounds: recomputeModelBounds,
    rebuildModelParts: rebuildModelParts,
    sampleFrame: sampleFrame,
    stripScriptComments: stripScriptComments,
    extractModelRefsFromScript: extractModelRefsFromScript,
    parseAnimScript: parseAnimScript,
    parseAnimBBox: parseAnimBBox,
    getAnimBBoxForFrame: getAnimBBoxForFrame,
    applyAnimScriptEdits: applyAnimScriptEdits,
    cloneMmdSnapshot: cloneMmdSnapshot,
    restoreMmdSnapshot: restoreMmdSnapshot,
    computeSelectionCenter: computeSelectionCenter,
    translateVertices: translateVertices,
    scaleVertices: scaleVertices,
    rotateVertices: rotateVertices,
    recalculateNormals: recalculateNormals,
    flipTriangle: flipTriangle,
    addVertexAtSelection: addVertexAtSelection,
    addFaceFromSelection: addFaceFromSelection,
    deleteVertices: deleteVertices,
    growSelection: growSelection,
    selectMirrorX: selectMirrorX,
    computeFrameDiff: computeFrameDiff,
    shiftClipsForInsert: shiftClipsForInsert,
    shiftClipsForDelete: shiftClipsForDelete,
    insertFrameAfter: insertFrameAfter,
    deleteFrameAt: deleteFrameAt,
    generateTweenFrames: generateTweenFrames,
    exportObj: exportObj,
    exportMtl: exportMtl,
    exportGlb: exportGlb,
    parseObjToMmd: parseObjToMmd,
    parseGlbToMmd: parseGlbToMmd
  };
});
