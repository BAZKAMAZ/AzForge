/* ==========================================================================
 * AzForge Studio — .room v5 Binary Codec, RoomSource, RoomBuild,
 * LightmapBake, RoomScene & Live Shell Clipper (custom/level/room-core.js)
 *
 * UMD module (window.AzRoomCore + module.exports).
 * ========================================================================== */
(function (root, factory) {
  var LS = (typeof module === "object" && module.exports)
    ? require("./level-script.js")
    : (root && root.AzLevelScript);
  var api = factory(LS);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.AzRoomCore = api;
  }
})(typeof window !== "undefined" ? window : globalThis, function (LS) {
  "use strict";

  var PI = Math.PI;
  var FRONT_Z = 0.3;
  var LIGHTMAP_SIZE = 256;

  /* ---------- RoomGrid Constants & Coordinate Conversions ---------- */
  var RoomGrid = {
    kCols: 40,
    kRows: 29,
    kCell: 0.1,
    kOriginX: -2.0,
    kOriginY: 1.45,
    colToX: function (col) { return -2.0 + col * 0.1; },
    rowToY: function (row) { return 1.45 - row * 0.1; },
    xToCol: function (x) { return (x - (-2.0)) / 0.1; },
    yToRow: function (y) { return (1.45 - y) / 0.1; }
  };

  /* ---------- Row-Major Right-Handed 4x4 Matrix Math (RMat4) ---------- */
  var RMat4 = {
    identity: function () {
      return new Float32Array([
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 1
      ]);
    },
    clone: function (m) {
      return new Float32Array(m);
    },
    mul: function (a, b) {
      var r = new Float32Array(16);
      for (var i = 0; i < 4; i++) {
        var i4 = i * 4;
        var a0 = a[i4], a1 = a[i4 + 1], a2 = a[i4 + 2], a3 = a[i4 + 3];
        for (var j = 0; j < 4; j++) {
          r[i4 + j] = a0 * b[j] + a1 * b[4 + j] + a2 * b[8 + j] + a3 * b[12 + j];
        }
      }
      return r;
    },
    translation: function (x, y, z) {
      var r = RMat4.identity();
      r[12] = x; r[13] = y; r[14] = z;
      return r;
    },
    scaling: function (x, y, z) {
      var r = RMat4.identity();
      r[0] = x; r[5] = y; r[10] = z;
      return r;
    },
    rotationX: function (a) {
      var r = RMat4.identity();
      var c = Math.cos(a), s = Math.sin(a);
      r[5] = c; r[6] = -s; r[9] = s; r[10] = c;
      return r;
    },
    rotationY: function (a) {
      var r = RMat4.identity();
      var c = Math.cos(a), s = Math.sin(a);
      r[0] = c; r[2] = -s; r[8] = s; r[10] = c;
      return r;
    },
    rotationZ: function (a) {
      var r = RMat4.identity();
      var c = Math.cos(a), s = Math.sin(a);
      r[0] = c; r[1] = -s; r[4] = s; r[5] = c;
      return r;
    },
    dot: function (a, b) {
      return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    },
    cross: function (a, b, out) {
      out = out || [0, 0, 0];
      out[0] = a[1] * b[2] - a[2] * b[1];
      out[1] = a[2] * b[0] - a[0] * b[2];
      out[2] = a[0] * b[1] - a[1] * b[0];
      return out;
    },
    normalize: function (v) {
      var l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
      if (l > 1e-8) { v[0] /= l; v[1] /= l; v[2] /= l; }
      return v;
    },
    lookAtRH: function (eye, at, up) {
      var z = [eye[0] - at[0], eye[1] - at[1], eye[2] - at[2]];
      RMat4.normalize(z);
      var x = RMat4.cross(up, z);
      RMat4.normalize(x);
      var y = RMat4.cross(z, x);
      var r = RMat4.identity();
      r[0] = x[0]; r[1] = y[0]; r[2] = z[0];
      r[4] = x[1]; r[5] = y[1]; r[6] = z[1];
      r[8] = x[2]; r[9] = y[2]; r[10] = z[2];
      r[12] = -RMat4.dot(x, eye);
      r[13] = -RMat4.dot(y, eye);
      r[14] = -RMat4.dot(z, eye);
      return r;
    },
    /* WebGL NDC z in [-1, 1] right-handed perspective & ortho */
    perspectiveFovRH_GL: function (fovY, aspect, zn, zf) {
      var h = 1.0 / Math.tan(fovY * 0.5);
      var w = h / Math.max(1e-5, aspect);
      var r = new Float32Array(16);
      r[0] = w;
      r[5] = h;
      r[10] = (zf + zn) / (zn - zf);
      r[11] = -1.0;
      r[14] = (2.0 * zn * zf) / (zn - zf);
      return r;
    },
    orthoRH_GL: function (w, h, zn, zf) {
      var r = RMat4.identity();
      r[0] = 2.0 / Math.max(1e-5, w);
      r[5] = 2.0 / Math.max(1e-5, h);
      r[10] = 2.0 / (zn - zf);
      r[14] = (zn + zf) / (zn - zf);
      return r;
    },
    inverse: function (a) {
      var inv = new Float32Array(16);
      inv[0]  =  a[5]*a[10]*a[15] - a[5]*a[11]*a[14] - a[9]*a[6]*a[15] + a[9]*a[7]*a[14] + a[13]*a[6]*a[11] - a[13]*a[7]*a[10];
      inv[4]  = -a[4]*a[10]*a[15] + a[4]*a[11]*a[14] + a[8]*a[6]*a[15] - a[8]*a[7]*a[14] - a[12]*a[6]*a[11] + a[12]*a[7]*a[10];
      inv[8]  =  a[4]*a[9]*a[15]  - a[4]*a[11]*a[13] - a[8]*a[5]*a[15] + a[8]*a[7]*a[13] + a[12]*a[5]*a[11] - a[12]*a[7]*a[9];
      inv[12] = -a[4]*a[9]*a[14]  + a[4]*a[10]*a[13] + a[8]*a[5]*a[14] - a[8]*a[6]*a[13] - a[12]*a[5]*a[10] + a[12]*a[6]*a[9];
      inv[1]  = -a[1]*a[10]*a[15] + a[1]*a[11]*a[14] + a[9]*a[2]*a[15] - a[9]*a[3]*a[14] - a[13]*a[2]*a[11] + a[13]*a[3]*a[10];
      inv[5]  =  a[0]*a[10]*a[15] - a[0]*a[11]*a[14] - a[8]*a[2]*a[15] + a[8]*a[3]*a[14] + a[12]*a[2]*a[11] - a[12]*a[3]*a[10];
      inv[9]  = -a[0]*a[9]*a[15]  + a[0]*a[11]*a[13] + a[8]*a[1]*a[15] - a[8]*a[3]*a[13] - a[12]*a[1]*a[11] + a[12]*a[3]*a[9];
      inv[13] =  a[0]*a[9]*a[14]  - a[0]*a[10]*a[13] - a[8]*a[1]*a[14] + a[8]*a[2]*a[13] + a[12]*a[1]*a[10] - a[12]*a[2]*a[9];
      inv[2]  =  a[1]*a[6]*a[15]  - a[1]*a[7]*a[14]  - a[5]*a[2]*a[15] + a[5]*a[3]*a[14] + a[13]*a[2]*a[7]  - a[13]*a[3]*a[6];
      inv[6]  = -a[0]*a[6]*a[15]  + a[0]*a[7]*a[14]  + a[4]*a[2]*a[15] - a[4]*a[3]*a[14] - a[12]*a[2]*a[7]  + a[12]*a[3]*a[6];
      inv[10] =  a[0]*a[5]*a[15]  - a[0]*a[7]*a[13]  - a[4]*a[1]*a[15] + a[4]*a[3]*a[13] + a[12]*a[1]*a[7]  - a[12]*a[3]*a[5];
      inv[14] = -a[0]*a[5]*a[14]  + a[0]*a[6]*a[13]  + a[4]*a[1]*a[14] - a[4]*a[2]*a[13] - a[12]*a[1]*a[6]  + a[12]*a[2]*a[5];
      inv[3]  = -a[1]*a[6]*a[11]  + a[1]*a[7]*a[10]  + a[5]*a[2]*a[11] - a[5]*a[3]*a[10] - a[9]*a[2]*a[7]   + a[9]*a[3]*a[6];
      inv[7]  =  a[0]*a[6]*a[11]  - a[0]*a[7]*a[10]  - a[4]*a[2]*a[11] + a[4]*a[3]*a[10] + a[8]*a[2]*a[7]   - a[8]*a[3]*a[6];
      inv[11] = -a[0]*a[5]*a[11]  + a[0]*a[7]*a[9]   + a[4]*a[1]*a[11] - a[4]*a[3]*a[9]  - a[8]*a[1]*a[7]   + a[8]*a[3]*a[5];
      inv[15] =  a[0]*a[5]*a[10]  - a[0]*a[6]*a[9]   - a[4]*a[1]*a[10] + a[4]*a[2]*a[9]  + a[8]*a[1]*a[6]   - a[8]*a[2]*a[5];
      var det = a[0]*inv[0] + a[1]*inv[4] + a[2]*inv[8] + a[3]*inv[12];
      if (Math.abs(det) < 1e-12) return null;
      var invDet = 1.0 / det;
      for (var i = 0; i < 16; i++) inv[i] *= invDet;
      return inv;
    },
    transform: function (m, p, out) {
      out = out || [0, 0, 0, 0];
      var x = p[0], y = p[1], z = p[2];
      out[0] = x * m[0] + y * m[4] + z * m[8]  + m[12];
      out[1] = x * m[1] + y * m[5] + z * m[9]  + m[13];
      out[2] = x * m[2] + y * m[6] + z * m[10] + m[14];
      out[3] = x * m[3] + y * m[7] + z * m[11] + m[15];
      return out;
    }
  };

  /* ---------- RoomMesh Helpers (packed Float32Array [x,y,z,nx,ny,nz,u,v] + Uint16Array) ---------- */
  function emptyMesh() {
    return { vertices: new Float32Array(0), indices: new Uint16Array(0) };
  }

  function isMeshEmpty(mesh) {
    return !mesh || !mesh.vertices || mesh.vertices.length === 0 || !mesh.indices || mesh.indices.length === 0;
  }

  function makeV(x, y, z, nx, ny, nz, u, v) {
    return [x, y, z, nx || 0, ny || 0, nz || 0, u || 0, v || 0];
  }

  /* ---------- Binary .room v5 Codec (MR\x05\x00) ---------- */
  var MMD_HEADER_BYTES = 20;
  var VERTEX_BYTES = 32;
  var STATIC_ENTRY_BYTES = 0x249;
  var LIGHT_ENTRY_BYTES = 0x220;
  var BOX_ENTRY_BYTES = 0x1C;
  var CELL_ENTRY_BYTES = 8;
  var TRI_BYTES = 36;
  var ROW_COLL_COUNT = 29;

  function emptyRowColl() {
    var out = new Array(ROW_COLL_COUNT);
    for (var i = 0; i < ROW_COLL_COUNT; i++) out[i] = new Float32Array(0);
    return out;
  }

  function extractMeshDlightTris(geom, backWall, hasBackWall) {
    var totalTris = 0;
    if (geom && !isMeshEmpty(geom)) totalTris += (geom.indices.length / 3) | 0;
    if (hasBackWall && backWall && !isMeshEmpty(backWall)) totalTris += (backWall.indices.length / 3) | 0;
    var out = new Float32Array(totalTris * 9);
    var dst = 0;
    function pushMesh(mesh) {
      if (!mesh || isMeshEmpty(mesh)) return;
      var v = mesh.vertices, idx = mesh.indices;
      var nv = (v.length / 8) | 0;
      for (var t = 0; t + 2 < idx.length; t += 3) {
        var i0 = idx[t], i1 = idx[t + 1], i2 = idx[t + 2];
        if (i0 >= nv || i1 >= nv || i2 >= nv) {
          dst += 9;
          continue;
        }
        var o0 = i0 * 8, o1 = i1 * 8, o2 = i2 * 8;
        out[dst++] = v[o0];     out[dst++] = v[o0 + 1]; out[dst++] = v[o0 + 2];
        out[dst++] = v[o1];     out[dst++] = v[o1 + 1]; out[dst++] = v[o1 + 2];
        out[dst++] = v[o2];     out[dst++] = v[o2 + 1]; out[dst++] = v[o2 + 2];
      }
    }
    pushMesh(geom);
    if (hasBackWall) pushMesh(backWall);
    return out;
  }

  function readAscii(u8, off, cap) {
    var s = "";
    var end = Math.min(u8.length, off + cap);
    for (var i = off; i < end && u8[i] !== 0; i++) {
      s += String.fromCharCode(u8[i]);
    }
    return s;
  }

  function writeAscii(u8, off, cap, str) {
    var s = String(str || "");
    var n = Math.min(cap - 1, s.length);
    for (var i = 0; i < n; i++) {
      u8[off + i] = s.charCodeAt(i) & 0xFF;
    }
    u8[off + n] = 0;
  }

  function readEmbeddedMesh(u8, dv, off) {
    if (!off || off + MMD_HEADER_BYTES > u8.length) return emptyMesh();
    var numVerts = dv.getUint32(off + 8, true);
    var numIndices = dv.getUint32(off + 16, true);
    var vOff = off + MMD_HEADER_BYTES;
    var vBytes = numVerts * VERTEX_BYTES;
    var iOff = vOff + vBytes;
    var iBytes = numIndices * 2;
    if (!numVerts || !numIndices || iOff + iBytes > u8.length) return emptyMesh();
    var verts = new Float32Array(numVerts * 8);
    for (var i = 0; i < numVerts * 8; i++) {
      verts[i] = dv.getFloat32(vOff + i * 4, true);
    }
    var indices = new Uint16Array(numIndices);
    for (var k = 0; k < numIndices; k++) {
      indices[k] = dv.getUint16(iOff + k * 2, true);
    }
    return { vertices: verts, indices: indices };
  }

  function meshByteSize(mesh) {
    if (isMeshEmpty(mesh)) return 0;
    var nv = (mesh.vertices.length / 8) | 0;
    var ni = mesh.indices.length;
    return MMD_HEADER_BYTES + nv * VERTEX_BYTES + ni * 2;
  }

  function writeEmbeddedMesh(dv, off, mesh) {
    var nv = (mesh.vertices.length / 8) | 0;
    var ni = mesh.indices.length;
    dv.setUint16(off + 0, 1, true);          // version
    dv.setUint16(off + 2, 0x0043, true);     // magic (embedded room mesh)
    dv.setUint32(off + 4, 1, true);          // numFrames
    dv.setUint32(off + 8, nv, true);         // numVerts
    dv.setUint32(off + 12, (ni / 3) | 0, true); // numTris
    dv.setUint32(off + 16, ni, true);        // numIndices
    var p = off + MMD_HEADER_BYTES;
    for (var i = 0; i < nv * 8; i++) {
      dv.setFloat32(p + i * 4, mesh.vertices[i], true);
    }
    p += nv * VERTEX_BYTES;
    for (var k = 0; k < ni; k++) {
      dv.setUint16(p + k * 2, mesh.indices[k], true);
    }
  }

  function createEmptyRoom() {
    var cells = new Array(RoomGrid.kCols * RoomGrid.kRows);
    for (var i = 0; i < cells.length; i++) cells[i] = " ";
    return {
      cells: cells,
      rawCells: new Uint8Array(RoomGrid.kCols * RoomGrid.kRows * CELL_ENTRY_BYTES),
      geometry: emptyMesh(),
      lightmapMesh: emptyMesh(),
      backWall: emptyMesh(),
      hasBackWall: false,
      lightmap: null,
      statics: [],
      lights: [],
      boxes: [],
      dlightTris: new Float32Array(0),
      rowColl: emptyRowColl(),
      ambient: [0.3, 0.3, 0.3, 0]
    };
  }

  function parseRoomFile(input) {
    var u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (u8.length < 0x100 || u8[0] !== 0x4D || u8[1] !== 0x52) {
      throw new Error("Not an Azangara .room file (missing MR header)");
    }
    var ver = u8[2] | (u8[3] << 8);
    if (ver !== 5) {
      throw new Error("Unsupported .room version: " + ver + " (expected 5)");
    }
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var room = createEmptyRoom();
    var totalCells = RoomGrid.kCols * RoomGrid.kRows;
    var cellOff = dv.getUint32(0x08, true);
    if (cellOff + totalCells * CELL_ENTRY_BYTES > u8.length) {
      throw new Error("Room cell grid truncated");
    }
    room.rawCells = new Uint8Array(u8.subarray(cellOff, cellOff + totalCells * CELL_ENTRY_BYTES));
    for (var i = 0; i < totalCells; i++) {
      room.cells[i] = String.fromCharCode(u8[cellOff + i * CELL_ENTRY_BYTES] || 32);
    }

    room.geometry = readEmbeddedMesh(u8, dv, dv.getUint32(0x0C, true));
    room.lightmapMesh = readEmbeddedMesh(u8, dv, dv.getUint32(0x10, true));
    room.hasBackWall = dv.getUint32(0x18, true) !== 0;
    if (room.hasBackWall) {
      room.backWall = readEmbeddedMesh(u8, dv, dv.getUint32(0x1C, true));
    }

    var lmOff = dv.getUint32(0x14, true);
    var lmBytes = LIGHTMAP_SIZE * LIGHTMAP_SIZE * 4;
    if (lmOff && lmOff + lmBytes <= u8.length) {
      room.lightmap = new Uint8Array(u8.subarray(lmOff, lmOff + lmBytes));
    }

    var boxOff = dv.getUint32(0x20, true);
    var boxCount = dv.getUint32(0x24, true);
    if (boxOff && boxCount && boxOff + boxCount * BOX_ENTRY_BYTES <= u8.length) {
      for (var bi = 0; bi < boxCount; bi++) {
        var bo = boxOff + bi * BOX_ENTRY_BYTES;
        room.boxes.push({
          type: dv.getUint32(bo, true),
          min: [
            dv.getFloat32(bo + 4, true),
            dv.getFloat32(bo + 8, true),
            dv.getFloat32(bo + 12, true)
          ],
          max: [
            dv.getFloat32(bo + 16, true),
            dv.getFloat32(bo + 20, true),
            dv.getFloat32(bo + 24, true)
          ]
        });
      }
    }

    var dlOff = dv.getUint32(0x28, true);
    var dlCount = dv.getUint32(0x2C, true);
    if (dlOff && dlCount && dlOff + dlCount * TRI_BYTES <= u8.length) {
      var dlArr = new Float32Array(dlCount * 9);
      for (var di = 0; di < dlCount * 9; di++) {
        dlArr[di] = dv.getFloat32(dlOff + di * 4, true);
      }
      room.dlightTris = dlArr;
    }

    var rcOff = dv.getUint32(0x30, true);
    if (rcOff) {
      var rcCur = rcOff;
      for (var ri = 0; ri < ROW_COLL_COUNT; ri++) {
        var rcCnt = dv.getUint32(0x34 + ri * 4, true);
        var rcBytes = rcCnt * TRI_BYTES;
        if (rcCnt > 0 && rcCur + rcBytes <= u8.length) {
          var rcArr = new Float32Array(rcCnt * 9);
          for (var rf = 0; rf < rcCnt * 9; rf++) {
            rcArr[rf] = dv.getFloat32(rcCur + rf * 4, true);
          }
          room.rowColl[ri] = rcArr;
          rcCur += rcBytes;
        }
      }
    }

    for (var ai = 0; ai < 4; ai++) {
      room.ambient[ai] = dv.getFloat32(0xB8 + ai * 4, true);
    }

    var lightOff = dv.getUint32(0xA8, true);
    var lightCount = dv.getUint32(0xAC, true);
    if (lightOff && lightCount && lightOff + lightCount * LIGHT_ENTRY_BYTES <= u8.length) {
      for (var li = 0; li < lightCount; li++) {
        var b = lightOff + li * LIGHT_ENTRY_BYTES + 0x200;
        var l = {
          color: [
            dv.getFloat32(b + 0, true),
            dv.getFloat32(b + 4, true),
            dv.getFloat32(b + 8, true),
            dv.getFloat32(b + 12, true)
          ],
          range: dv.getFloat32(b + 16, true),
          pos: [
            dv.getFloat32(b + 20, true),
            dv.getFloat32(b + 24, true),
            dv.getFloat32(b + 28, true)
          ]
        };
        if (l.range > 0) room.lights.push(l);
      }
    }

    var statOff = dv.getUint32(0xB0, true);
    var statCount = dv.getUint32(0xB4, true);
    if (statOff && statCount && statOff + statCount * STATIC_ENTRY_BYTES <= u8.length) {
      for (var si = 0; si < statCount; si++) {
        var sb = statOff + si * STATIC_ENTRY_BYTES;
        var model = readAscii(u8, sb, 0x100);
        var texture = readAscii(u8, sb + 0x100, 0x100);
        var fps = dv.getFloat32(sb + 0x200, true);
        var mat = new Float32Array(16);
        for (var mk = 0; mk < 16; mk++) {
          mat[mk] = dv.getFloat32(sb + 0x204 + mk * 4, true);
        }
        var lit = dv.getUint32(sb + 0x244, true) !== 0;
        var alpha = u8[sb + 0x248];
        if (model) {
          room.statics.push({
            model: model,
            texture: texture,
            fps: fps,
            matrix: mat,
            lit: lit,
            alpha: alpha
          });
        }
      }
    }

    return room;
  }

  function writeRoomFile(room) {
    var totalCells = RoomGrid.kCols * RoomGrid.kRows;
    var headerSize = 0xC8;
    var cellOff = headerSize;
    var cellBytes = totalCells * CELL_ENTRY_BYTES;
    var cursor = cellOff + cellBytes;

    var geomSize = meshByteSize(room.geometry);
    var geomOff = geomSize ? cursor : 0;
    cursor += geomSize;

    var lmMeshSize = meshByteSize(room.lightmapMesh);
    var lmMeshOff = lmMeshSize ? cursor : 0;
    cursor += lmMeshSize;

    var bwSize = room.hasBackWall ? meshByteSize(room.backWall) : 0;
    var hasBackWall = !!(room.hasBackWall && bwSize > 0);
    var bwOff = hasBackWall ? cursor : 0;
    cursor += hasBackWall ? bwSize : 0;

    var lmBytes = LIGHTMAP_SIZE * LIGHTMAP_SIZE * 4;
    var hasLm = !!(room.lightmap && room.lightmap.length === lmBytes);
    var lmOff = hasLm ? cursor : 0;
    if (hasLm) cursor += lmBytes;

    var boxCount = room.boxes ? room.boxes.length : 0;
    var boxOff = boxCount ? cursor : 0;
    cursor += boxCount * BOX_ENTRY_BYTES;

    var dlightTris = (room.dlightTris && room.dlightTris.length >= 9)
      ? room.dlightTris
      : extractMeshDlightTris(room.geometry, room.backWall, hasBackWall);
    var dlightCount = (dlightTris.length / 9) | 0;
    var dlightOff = cursor;
    cursor += dlightCount * TRI_BYTES;

    var rowColl = (room.rowColl && room.rowColl.length === ROW_COLL_COUNT) ? room.rowColl : emptyRowColl();
    var rowCollOff = cursor;
    var rowCollTotalTris = 0;
    for (var rci = 0; rci < ROW_COLL_COUNT; rci++) {
      var rArr = rowColl[rci];
      rowCollTotalTris += rArr ? ((rArr.length / 9) | 0) : 0;
    }
    cursor += rowCollTotalTris * TRI_BYTES;

    var lightCount = room.lights ? room.lights.length : 0;
    var lightOff = lightCount ? cursor : 0;
    cursor += lightCount * LIGHT_ENTRY_BYTES;

    var statCount = room.statics ? room.statics.length : 0;
    var statOff = statCount ? cursor : 0;
    cursor += statCount * STATIC_ENTRY_BYTES;

    var out = new Uint8Array(cursor);
    var dv = new DataView(out.buffer);
    out[0] = 0x4D; out[1] = 0x52; // 'MR'
    dv.setUint16(0x02, 5, true);
    dv.setUint32(0x04, cursor, true);
    dv.setUint32(0x08, cellOff, true);
    dv.setUint32(0x0C, geomOff, true);
    dv.setUint32(0x10, lmMeshOff, true);
    dv.setUint32(0x14, lmOff, true);
    dv.setUint32(0x18, hasBackWall ? 1 : 0, true);
    dv.setUint32(0x1C, bwOff, true);
    dv.setUint32(0x20, boxOff, true);
    dv.setUint32(0x24, boxCount, true);
    dv.setUint32(0x28, dlightOff, true);
    dv.setUint32(0x2C, dlightCount, true);
    dv.setUint32(0x30, rowCollOff, true);
    for (var rcH = 0; rcH < ROW_COLL_COUNT; rcH++) {
      var rCnt = rowColl[rcH] ? ((rowColl[rcH].length / 9) | 0) : 0;
      dv.setUint32(0x34 + rcH * 4, rCnt, true);
    }
    dv.setUint32(0xA8, lightOff, true);
    dv.setUint32(0xAC, lightCount, true);
    dv.setUint32(0xB0, statOff, true);
    dv.setUint32(0xB4, statCount, true);
    for (var ai = 0; ai < 4; ai++) {
      dv.setFloat32(0xB8 + ai * 4, (room.ambient && room.ambient[ai]) || 0, true);
    }

    if (room.rawCells && room.rawCells.length === cellBytes) {
      out.set(room.rawCells, cellOff);
    }
    for (var ci = 0; ci < totalCells; ci++) {
      out[cellOff + ci * CELL_ENTRY_BYTES] = (room.cells[ci] || " ").charCodeAt(0) & 0xFF;
    }

    if (geomOff) writeEmbeddedMesh(dv, geomOff, room.geometry);
    if (lmMeshOff) writeEmbeddedMesh(dv, lmMeshOff, room.lightmapMesh);
    if (bwOff) writeEmbeddedMesh(dv, bwOff, room.backWall);
    if (lmOff) out.set(room.lightmap, lmOff);

    for (var bi = 0; bi < boxCount; bi++) {
      var bx = room.boxes[bi];
      var bo = boxOff + bi * BOX_ENTRY_BYTES;
      if (bx && bx.min && bx.max) {
        dv.setUint32(bo, (bx.type >>> 0) || 3, true);
        dv.setFloat32(bo + 4, bx.min[0] || 0, true);
        dv.setFloat32(bo + 8, bx.min[1] || 0, true);
        dv.setFloat32(bo + 12, bx.min[2] || 0, true);
        dv.setFloat32(bo + 16, bx.max[0] || 0, true);
        dv.setFloat32(bo + 20, bx.max[1] || 0, true);
        dv.setFloat32(bo + 24, bx.max[2] || 0, true);
      } else if (bx && bx.raw) {
        for (var bk = 0; bk < 7; bk++) {
          dv.setFloat32(bo + bk * 4, bx.raw[bk] || 0, true);
        }
      }
    }

    for (var dli = 0; dli < dlightCount * 9; dli++) {
      dv.setFloat32(dlightOff + dli * 4, dlightTris[dli] || 0, true);
    }

    var rcPos = rowCollOff;
    for (var rcw = 0; rcw < ROW_COLL_COUNT; rcw++) {
      var rwArr = rowColl[rcw];
      if (!rwArr || rwArr.length < 9) continue;
      var rwFloats = ((rwArr.length / 9) | 0) * 9;
      for (var rwf = 0; rwf < rwFloats; rwf++) {
        dv.setFloat32(rcPos + rwf * 4, rwArr[rwf] || 0, true);
      }
      rcPos += rwFloats * 4;
    }

    for (var li = 0; li < lightCount; li++) {
      var l = room.lights[li];
      var lb = lightOff + li * LIGHT_ENTRY_BYTES + 0x200;
      for (var lc = 0; lc < 4; lc++) dv.setFloat32(lb + lc * 4, l.color[lc] || 0, true);
      dv.setFloat32(lb + 16, l.range || 0, true);
      for (var lp = 0; lp < 3; lp++) dv.setFloat32(lb + 20 + lp * 4, l.pos[lp] || 0, true);
    }

    for (var si = 0; si < statCount; si++) {
      var s = room.statics[si];
      var sb = statOff + si * STATIC_ENTRY_BYTES;
      writeAscii(out, sb, 0x100, s.model);
      writeAscii(out, sb + 0x100, 0x100, s.texture);
      dv.setFloat32(sb + 0x200, s.fps || 0, true);
      for (var mk = 0; mk < 16; mk++) {
        dv.setFloat32(sb + 0x204 + mk * 4, s.matrix[mk] || 0, true);
      }
      dv.setUint32(sb + 0x244, s.lit ? 1 : 0, true);
      out[sb + 0x248] = (s.alpha || 0) & 0xFF;
    }

    return out;
  }

  function roomRows(room) {
    var rows = new Array(RoomGrid.kRows);
    for (var r = 0; r < RoomGrid.kRows; r++) {
      var s = "";
      var base = r * RoomGrid.kCols;
      for (var c = 0; c < RoomGrid.kCols; c++) s += room.cells[base + c] || " ";
      rows[r] = s;
    }
    return rows;
  }

  /* ---------- RoomSource (Text Room Constructor) ---------- */
  function roundTo(v, step) {
    return Math.round(v / step) * step;
  }

  function itemPosToWorld(pos, out) {
    out = out || [0, 0, 0];
    out[0] = pos[0] * RoomGrid.kCell + RoomGrid.kOriginX + 0.05;
    out[1] = RoomGrid.kOriginY - pos[1] * RoomGrid.kCell - 0.05;
    out[2] = pos[2] * RoomGrid.kCell + 0.05;
    return out;
  }

  function worldToItemPos(world, out) {
    out = out || [0, 0, 0];
    out[0] = (world[0] - RoomGrid.kOriginX - 0.05) / RoomGrid.kCell;
    out[1] = (RoomGrid.kOriginY - 0.05 - world[1]) / RoomGrid.kCell;
    out[2] = (world[2] - 0.05) / RoomGrid.kCell;
    return out;
  }

  function itemMatrix(it) {
    var m = RMat4.scaling(it.scale[0], it.scale[1], it.scale[2]);
    m = RMat4.mul(m, RMat4.rotationX(it.rotate[0]));
    m = RMat4.mul(m, RMat4.rotationY(it.rotate[1]));
    m = RMat4.mul(m, RMat4.rotationZ(it.rotate[2]));
    var w = itemPosToWorld(it.pos);
    return RMat4.mul(m, RMat4.translation(w[0], w[1], w[2]));
  }

  function decomposeStatic(m) {
    var scale = [0, 0, 0];
    var R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (var r = 0; r < 3; r++) {
      var r4 = r * 4;
      scale[r] = Math.sqrt(m[r4] * m[r4] + m[r4 + 1] * m[r4 + 1] + m[r4 + 2] * m[r4 + 2]);
      for (var c = 0; c < 3; c++) {
        R[r][c] = scale[r] > 1e-6 ? (m[r4 + c] / scale[r]) : 0;
      }
    }
    var sy = Math.max(-1, Math.min(1, -R[0][2]));
    var rot = [0, Math.asin(sy), 0];
    if (Math.abs(Math.cos(rot[1])) > 1e-4) {
      rot[2] = Math.atan2(-R[0][1], R[0][0]);
      rot[0] = Math.atan2(-R[1][2], R[2][2]);
    } else {
      rot[2] = 0;
      rot[0] = Math.atan2(R[2][1], R[1][1]);
    }
    return { scale: scale, rotate: rot, world: [m[12], m[13], m[14]] };
  }

  function createEmptyRoomSource() {
    var rows = new Array(RoomGrid.kRows);
    var blank = "";
    for (var i = 0; i < RoomGrid.kCols; i++) blank += " ";
    for (var r = 0; r < RoomGrid.kRows; r++) rows[r] = blank;
    return {
      backWall: 1,
      texWallScale: 1.0,
      texFloorScale: 1.0,
      ambient: [0.3, 0.3, 0.3],
      ladderCut: 1.0,
      ladderCross: 1.0,
      chainCut: 1.0,
      chainCross: 1.0,
      rows: rows,
      items: [],
      deformX: false,
      deform: []
    };
  }

  function parseRoomSource(text) {
    var root = LS.parse(text);
    var geometry = root.find("geometry");
    if (!geometry) return null;
    var src = createEmptyRoomSource();
    src.backWall = Math.trunc(root.num("back_wall", 1));
    src.texWallScale = root.num("tex_wall_scale", 1);
    src.texFloorScale = root.num("tex_floor_scale", 1);
    root.nums("light_ambient", src.ambient, 3);
    src.ladderCut = root.num("ladder_cut", 1);
    src.ladderCross = root.num("ladder_cross", 1);
    src.chainCut = root.num("chain_cut", 1);
    src.chainCross = root.num("chain_cross", 1);

    var rowNodes = geometry.findAll("row");
    for (var r = 0; r < Math.min(RoomGrid.kRows, rowNodes.length); r++) {
      var s = rowNodes[r].values.length ? rowNodes[r].values[0] : "";
      if (s.length < RoomGrid.kCols) s += new Array(RoomGrid.kCols - s.length + 1).join(" ");
      else if (s.length > RoomGrid.kCols) s = s.slice(0, RoomGrid.kCols);
      src.rows[r] = s;
    }

    var staticsNode = root.find("statics");
    if (staticsNode) {
      var itemNodes = staticsNode.findAll("item");
      for (var i = 0; i < itemNodes.length; i++) {
        var it = itemNodes[i];
        var item = {
          model: it.str("model"),
          texture: it.str("texture"),
          fps: it.num("fps", 0),
          scale: [1, 1, 1],
          rotate: [0, 0, 0],
          pos: [0, 0, 0],
          alight: it.num("alight", 0) !== 0,
          alpha: Math.round(Math.abs(it.num("alpha", 0))),
          hasLight: false,
          light: { offs: [0, 0, 0], range: 0.4, color: [0.8, 0.8, 0.8, 0] }
        };
        if (item.alpha > 2) item.alpha = 0;
        it.nums("scale", item.scale, 3);
        it.nums("rotate", item.rotate, 3);
        it.nums("pos", item.pos, 3);
        var lightNode = it.find("light");
        if (lightNode) {
          item.hasLight = true;
          item.light = { offs: [0, 0, 0], range: 0, color: [0, 0, 0, 0] };
          lightNode.nums("offs", item.light.offs, 3);
          item.light.range = lightNode.num("range", 0);
          var colNode = lightNode.find("color");
          if (colNode && colNode.values.length > 0) {
            var cn = Math.min(4, colNode.values.length);
            for (var ci = 0; ci < cn; ci++) {
              item.light.color[ci] = LS.toFloat(colNode.values[ci], 0);
            }
          }
        }
        src.items.push(item);
      }
    }

    var def = root.find("x_deform");
    src.deformX = !!def;
    if (!def) def = root.find("y_deform");
    if (def) {
      var pts = def.findAll("def");
      for (var di = 0; di < pts.length; di++) {
        if (pts[di].values.length >= 2) {
          src.deform.push([LS.toFloat(pts[di].values[0], 0), LS.toFloat(pts[di].values[1], 0)]);
        }
      }
    }
    return src;
  }

  function writeRoomSource(src) {
    var fn = LS.formatNum;
    var q = LS.quote;
    function n3(v) { return fn(v[0]) + " " + fn(v[1]) + " " + fn(v[2]); }
    var o = [];
    o.push("$back_wall " + src.backWall);
    o.push("$light_ambient " + n3(src.ambient));
    o.push("$tex_wall_scale " + fn(src.texWallScale));
    o.push("$tex_floor_scale " + fn(src.texFloorScale));
    o.push("");
    o.push("$ladder_cut " + fn(src.ladderCut));
    o.push("$ladder_cross " + fn(src.ladderCross));
    o.push("$chain_cut " + fn(src.chainCut));
    o.push("$chain_cross " + fn(src.chainCross));
    o.push("");
    o.push("$geometry");
    o.push("{");
    for (var r = 0; r < RoomGrid.kRows; r++) {
      var rowStr = src.rows[r] || "";
      if (rowStr.length < RoomGrid.kCols) rowStr += new Array(RoomGrid.kCols - rowStr.length + 1).join(" ");
      o.push('\t$row "' + rowStr.slice(0, RoomGrid.kCols) + '"');
    }
    o.push("}");
    o.push("");
    o.push("$statics");
    o.push("{");
    for (var i = 0; i < src.items.length; i++) {
      var it = src.items[i];
      o.push("\t$item");
      o.push("\t{");
      o.push("\t\t$model " + q(it.model));
      o.push("\t\t$texture " + q(it.texture));
      if (it.fps !== 0) o.push("\t\t$fps " + fn(it.fps));
      if (it.scale[0] !== 1 || it.scale[1] !== 1 || it.scale[2] !== 1) o.push("\t\t$scale " + n3(it.scale));
      if (it.rotate[0] !== 0 || it.rotate[1] !== 0 || it.rotate[2] !== 0) o.push("\t\t$rotate " + n3(it.rotate));
      o.push("\t\t$pos " + n3(it.pos));
      o.push("\t\t$alight " + (it.alight ? "1" : "0"));
      if (it.alpha) o.push("\t\t$alpha " + it.alpha);
      if (it.hasLight) {
        o.push("\t\t$light");
        o.push("\t\t{");
        o.push("\t\t\t$offs " + n3(it.light.offs));
        o.push("\t\t\t$range " + fn(it.light.range));
        o.push("\t\t\t$color " + n3(it.light.color) + " " + fn(it.light.color[3]));
        o.push("\t\t}");
      }
      o.push("\t}");
    }
    o.push("}");
    o.push("");
    o.push(src.deformX ? "$x_deform" : "$y_deform");
    o.push("{");
    for (var di = 0; di < src.deform.length; di++) {
      o.push("\t$def " + fn(src.deform[di][0]) + " " + fn(src.deform[di][1]));
    }
    o.push("}");
    return o.join("\n") + "\n";
  }

  function sourceCells(src) {
    var out = new Array(RoomGrid.kCols * RoomGrid.kRows);
    for (var r = 0; r < RoomGrid.kRows; r++) {
      var line = src.rows[r] || "";
      var base = r * RoomGrid.kCols;
      for (var c = 0; c < RoomGrid.kCols; c++) {
        out[base + c] = c < line.length ? line.charAt(c) : " ";
      }
    }
    return out;
  }

  function toRoomDecor(src) {
    var statics = [];
    var lights = [];
    for (var i = 0; i < src.items.length; i++) {
      var it = src.items[i];
      if (it.model) {
        statics.push({
          model: it.model,
          texture: it.texture,
          fps: it.fps,
          matrix: itemMatrix(it),
          lit: !!it.alight,
          alpha: it.alpha | 0
        });
      }
      if (it.hasLight) {
        var p = [
          it.pos[0] + it.light.offs[0],
          it.pos[1] + it.light.offs[1],
          it.pos[2] + it.light.offs[2]
        ];
        lights.push({
          pos: itemPosToWorld(p),
          range: it.light.range,
          color: it.light.color.slice()
        });
      }
    }
    return { statics: statics, lights: lights };
  }

  function importFromRoom(room) {
    var src = createEmptyRoomSource();
    src.backWall = room.hasBackWall ? 1 : 0;
    src.ambient = [room.ambient[0] || 0, room.ambient[1] || 0, room.ambient[2] || 0];
    src.rows = roomRows(room);

    for (var i = 0; i < room.statics.length; i++) {
      var s = room.statics[i];
      var dec = decomposeStatic(s.matrix);
      var pos = worldToItemPos(dec.world);
      src.items.push({
        model: s.model,
        texture: s.texture,
        fps: s.fps,
        scale: [roundTo(dec.scale[0], 0.0001), roundTo(dec.scale[1], 0.0001), roundTo(dec.scale[2], 0.0001)],
        rotate: [roundTo(dec.rotate[0], 0.0001), roundTo(dec.rotate[1], 0.0001), roundTo(dec.rotate[2], 0.0001)],
        pos: [roundTo(pos[0], 0.001), roundTo(pos[1], 0.001), roundTo(pos[2], 0.001)],
        alight: !!s.lit,
        alpha: s.alpha | 0,
        hasLight: false,
        light: { offs: [0, 0, 0], range: 0.3, color: [1, 1, 1, 1] }
      });
    }

    for (var li = 0; li < room.lights.length; li++) {
      var l = room.lights[li];
      var lp = worldToItemPos(l.pos);
      src.items.push({
        model: "",
        texture: "",
        fps: 0,
        scale: [1, 1, 1],
        rotate: [0, 0, 0],
        pos: [roundTo(lp[0], 0.001), roundTo(lp[1], 0.001), roundTo(lp[2], 0.001)],
        alight: false,
        alpha: 0,
        hasLight: true,
        light: { offs: [0, 0, 0], range: l.range, color: l.color.slice() }
      });
    }

    // Recover floor UV scale & chain/ladder cuts from geometry mesh
    var bestCells = 0.5;
    var geo = room.geometry;
    if (geo && !isMeshEmpty(geo)) {
      var gv = geo.vertices, gi = geo.indices;
      var nv = (gv.length / 8) | 0;
      for (var t = 0; t + 2 < gi.length; t += 3) {
        var i0 = gi[t], i1 = gi[t + 1], i2 = gi[t + 2];
        if (i0 >= nv || i1 >= nv || i2 >= nv) continue;
        var o0 = i0 * 8, o1 = i1 * 8, o2 = i2 * 8;
        var z = gv[o0 + 2];
        if (Math.abs(gv[o1 + 2] - z) > 1e-3 || Math.abs(gv[o2 + 2] - z) > 1e-3) continue;
        if (Math.abs(z - 0.3) < 1e-3) {
          var offs = [o0, o1, o2];
          for (var k = 0; k < 3; k++) {
            var cells = (gv[offs[k]] - RoomGrid.kOriginX) / RoomGrid.kCell;
            if (cells > bestCells + 1e-3) {
              bestCells = cells;
              src.texFloorScale = roundTo(gv[offs[k] + 6] / cells, 0.0001);
            }
          }
        } else if (z > 0.01 && z < 0.29) {
          var xs = [gv[o0], gv[o1], gv[o2]];
          var ys = [gv[o0 + 1], gv[o1 + 1], gv[o2 + 1]];
          var x0 = Math.min(xs[0], xs[1], xs[2]), x1 = Math.max(xs[0], xs[1], xs[2]);
          var y0 = Math.min(ys[0], ys[1], ys[2]), y1 = Math.max(ys[0], ys[1], ys[2]);
          var cut = roundTo(3.0 - z / RoomGrid.kCell, 0.01);
          var cross = roundTo((y1 - y0) / RoomGrid.kCell, 0.01);
          var width = Math.round((x1 - x0) / RoomGrid.kCell);
          if (width === 3) { src.chainCut = cut; src.chainCross = cross; }
          if (width === 2) { src.ladderCut = cut; src.ladderCross = cross; }
        }
      }
    }

    // Back wall UV scale & deform profile
    var bw = room.backWall;
    if (bw && !isMeshEmpty(bw)) {
      var bv = bw.vertices;
      var bnv = (bv.length / 8) | 0;
      var sv = 0, su = 0, bestV = 0.5, bestU = 0.5;
      var fullHeight = true, fullWidth = true;
      for (var bi = 0; bi < bnv; bi++) {
        var bo = bi * 8;
        var vx = bv[bo], vy = bv[bo + 1], vu = bv[bo + 6], vv = bv[bo + 7];
        var rowsDown = (RoomGrid.kOriginY - vy) / RoomGrid.kCell;
        var cols = (vx - RoomGrid.kOriginX) / RoomGrid.kCell;
        if (rowsDown > bestV + 1e-3) { bestV = rowsDown; sv = vv / rowsDown; }
        if (cols > bestU + 1e-3) { bestU = cols; su = vu / cols; }
        fullHeight = fullHeight && Math.abs(Math.abs(vy) - 1.45) < 1e-3;
        fullWidth = fullWidth && Math.abs(Math.abs(vx) - 2.0) < 1e-3;
      }
      src.texWallScale = roundTo(sv > 0 ? sv : su, 0.0001);
      if (src.texWallScale <= 0) src.texWallScale = 1.0;

      if (fullHeight || fullWidth) {
        src.deformX = fullHeight;
        var profMap = Object.create(null);
        for (var pi = 0; pi < bnv; pi++) {
          var po = pi * 8;
          var a = roundTo(src.deformX ? bv[po] : bv[po + 1], 0.001);
          profMap[a] = bv[po + 2];
        }
        var keys = Object.keys(profMap).map(Number).sort(function (a, b) { return a - b; });
        var lo = src.deformX ? -2.0 : -1.45;
        var hi = src.deformX ? 2.0 : 1.45;
        for (var ki = 0; ki < keys.length; ki++) {
          var ka = keys[ki], kz = profMap[ka];
          if ((Math.abs(ka - lo) < 1e-3 || Math.abs(ka - hi) < 1e-3) && Math.abs(kz) < 1e-4) continue;
          var axis = src.deformX
            ? (ka - RoomGrid.kOriginX - 0.05) / RoomGrid.kCell
            : (RoomGrid.kOriginY - 0.05 - ka) / RoomGrid.kCell;
          src.deform.push([roundTo(axis, 0.01), roundTo((kz - 0.05) / RoomGrid.kCell, 0.01)]);
        }
        if (!src.deform.length) {
          var edgeAxis = src.deformX
            ? roundTo((hi - RoomGrid.kOriginX - 0.05) / RoomGrid.kCell, 0.01)
            : roundTo((RoomGrid.kOriginY - 0.05 - hi) / RoomGrid.kCell, 0.01);
          src.deform.push([edgeAxis, -0.5]);
        }
      }
    }

    return src;
  }

  /* ---------- LightmapBake (CLightMap FUN_0041ba40 / FUN_0041c620 / FUN_0041bb00) ---------- */
  function v3Sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function v3Add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function v3Scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function v3Dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function v3Len(a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); }

  function planeFrom(a, b, c) {
    var ab = v3Sub(b, a), ac = v3Sub(c, a);
    var nx = ab[1] * ac[2] - ab[2] * ac[1];
    var ny = ab[2] * ac[0] - ab[0] * ac[2];
    var nz = ab[0] * ac[1] - ab[1] * ac[0];
    var l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= l; ny /= l; nz /= l;
    return { nx: nx, ny: ny, nz: nz, d: -(nx * a[0] + ny * a[1] + nz * a[2]) };
  }

  function planeDist(pl, x, y, z) {
    return pl.nx * x + pl.ny * y + pl.nz * z + pl.d;
  }

  function makeBakePoly(q) {
    var p = [
      [q.v[0][0], q.v[0][1], q.v[0][2]],
      [q.v[1][0], q.v[1][1], q.v[1][2]],
      [q.v[2][0], q.v[2][1], q.v[2][2]],
      [q.v[3][0], q.v[3][1], q.v[3][2]]
    ];
    var pl = planeFrom(p[0], p[1], p[2]);
    var n = [pl.nx, pl.ny, pl.nz];
    var edges = [
      planeFrom(p[0], v3Add(p[0], n), p[1]),
      planeFrom(p[1], v3Add(p[1], n), p[2]),
      planeFrom(p[2], v3Add(p[2], n), p[3]),
      planeFrom(p[3], v3Add(p[3], n), p[0])
    ];
    return { p: p, plane: pl, edges: edges };
  }

  function polyHit(poly, fx, fy, fz, tx, ty, tz, distToTarget) {
    var pl = poly.plane;
    var a = pl.nx * fx + pl.ny * fy + pl.nz * fz + pl.d;
    var b = pl.nx * tx + pl.ny * ty + pl.nz * tz + pl.d;
    if (a === 0 || b === 0 || (a > 0 && b > 0) || (a < 0 && b < 0) || a === b) return false;
    var aa = Math.abs(a);
    var frac = aa / (aa + Math.abs(b));
    var hx = fx + (tx - fx) * frac;
    var hy = fy + (ty - fy) * frac;
    var hz = fz + (tz - fz) * frac;
    var edges = poly.edges;
    for (var i = 0; i < 4; i++) {
      var e = edges[i];
      if (e.nx * hx + e.ny * hy + e.nz * hz + e.d < 0) return false;
    }
    var dx = hx - fx, dy = hy - fy, dz = hz - fz;
    return distToTarget > Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  function roundTexels(length) {
    var v = length * 3.0 / 0.1;
    var n = Math.trunc(v);
    if ((v - n) >= 0.5) n++;
    return n;
  }

  function packQuads(quads) {
    var S = LIGHTMAP_SIZE;
    var used = new Uint8Array(S * S);

    function freeRow(x, y, w) {
      if (x + w >= S) return false;
      var base = y * S + x;
      for (var i = 0; i < w; i++) if (used[base + i]) return false;
      return true;
    }
    function freeCol(x, y, h) {
      if (y + h >= S) return false;
      for (var i = 0; i < h; i++) if (used[(y + i) * S + x]) return false;
      return true;
    }
    function findSpot(w, h) {
      for (var y = 0; y < S; y++) {
        for (var x = 0; x < S; x++) {
          if (!freeRow(x, y, w)) continue;
          var i = x;
          while (freeCol(i, y, h)) {
            i++;
            if (i >= x + w) return { x: x, y: y };
          }
        }
      }
      return null;
    }

    var placed = [];
    for (var qi = 0; qi < quads.length; qi++) {
      var q = quads[qi];
      var w = roundTexels(v3Len(v3Sub(q.v[0], q.v[3])));
      var h = roundTexels(v3Len(v3Sub(q.v[0], q.v[1])));
      if (w < 2 || h < 2) continue;
      var spot = findSpot(w, h);
      if (!spot) continue;
      var x = spot.x, y = spot.y;
      var nq = {
        v: [q.v[0].slice(), q.v[1].slice(), q.v[2].slice(), q.v[3].slice()],
        rect: [x, y, w, h]
      };
      nq.v[0][6] = (x + 0.5) / S;     nq.v[0][7] = (y + 0.5) / S;
      nq.v[1][6] = (x + 0.5) / S;     nq.v[1][7] = (y + h - 0.5) / S;
      nq.v[2][6] = (x + w - 0.5) / S; nq.v[2][7] = (y + h - 0.5) / S;
      nq.v[3][6] = (x + w - 0.5) / S; nq.v[3][7] = (y + 0.5) / S;
      for (var r = y; r < y + h; r++) {
        var rowBase = r * S;
        for (var c = x; c < x + w; c++) used[rowBase + c] = 1;
      }
      placed.push(nq);
    }
    return placed;
  }

  function buildLightmapMesh(quads) {
    var count = Math.min(quads.length, Math.floor(65535 / 4));
    var verts = new Float32Array(count * 4 * 8);
    var indices = new Uint16Array(count * 6);
    for (var qi = 0; qi < count; qi++) {
      var q = quads[qi];
      var vBase = qi * 4;
      for (var vi = 0; vi < 4; vi++) {
        var o = (vBase + vi) * 8;
        var src = q.v[vi];
        for (var k = 0; k < 8; k++) verts[o + k] = src[k];
      }
      var iBase = qi * 6;
      indices[iBase + 0] = vBase;
      indices[iBase + 1] = vBase + 1;
      indices[iBase + 2] = vBase + 2;
      indices[iBase + 3] = vBase + 2;
      indices[iBase + 4] = vBase + 3;
      indices[iBase + 5] = vBase;
    }
    return { vertices: verts, indices: indices };
  }

  function bakeQuadIntoTexels(qi, quads, polys, lights, texels) {
    var S = LIGHTMAP_SIZE;
    var q = quads[qi];
    var poly = polys[qi];
    var p0 = poly.p[0];
    var u = v3Sub(poly.p[3], p0);
    var v = v3Sub(poly.p[1], p0);
    var w = q.rect[2], h = q.rect[3];
    var rx0 = q.rect[0], ry0 = q.rect[1];
    var pl = poly.plane;
    var invW = 1.0 / w, invH = 1.0 / h;
    var numPolys = polys.length;

    for (var li = 0; li < lights.length; li++) {
      var light = lights[li];
      var lx = light.pos[0], ly = light.pos[1], lz = light.pos[2];
      var range = light.range;
      if (range <= 0) continue;
      var pd = planeDist(pl, lx, ly, lz);
      if (pd < 0 || pd > range) continue;
      var lr = light.color[0], lg = light.color[1], lb = light.color[2];

      for (var j = 0; j < h; j++) {
        var fv = j * invH;
        var bvx = p0[0] + v[0] * fv;
        var bvy = p0[1] + v[1] * fv;
        var bvz = p0[2] + v[2] * fv;
        var rowOff = (ry0 + j) * S + rx0;

        for (var i = 0; i < w; i++) {
          var fu = i * invW;
          var px = bvx + u[0] * fu;
          var py = bvy + u[1] * fu;
          var pz = bvz + u[2] * fu;
          var dx = px - lx, dy = py - ly, dz = pz - lz;
          var dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist <= 1e-7 || dist >= range) continue;
          var ndl = (dx * pl.nx + dy * pl.ny + dz * pl.nz) / dist;
          if (!(ndl < 0)) continue;
          ndl = Math.min(-ndl, 1.0);
          var atten = (1.0 - dist / range) * ndl;
          if (!(atten > 0)) continue;

          var shadow = false;
          for (var k = 0; k < numPolys; k++) {
            if (k !== qi && polyHit(polys[k], lx, ly, lz, px, py, pz, dist)) {
              shadow = true;
              break;
            }
          }
          if (shadow) continue;

          var tIdx = (rowOff + i) * 3;
          texels[tIdx + 0] += lr * atten;
          texels[tIdx + 1] += lg * atten;
          texels[tIdx + 2] += lb * atten;
        }
      }
    }
  }

  function finalizeLightmapTexels(quads, texels) {
    var S = LIGHTMAP_SIZE;
    // 3x3 box blur inside each quad rect in-place (FUN_0041bb00)
    for (var qi = 0; qi < quads.length; qi++) {
      var q = quads[qi];
      var x0 = q.rect[0], y0 = q.rect[1], w = q.rect[2], h = q.rect[3];
      for (var y = y0 + 1; y < y0 + h - 1; y++) {
        for (var x = x0 + 1; x < x0 + w - 1; x++) {
          var s0 = 0, s1 = 0, s2 = 0;
          for (var dy = -1; dy <= 1; dy++) {
            var rb = (y + dy) * S;
            for (var dx = -1; dx <= 1; dx++) {
              var ti = (rb + x + dx) * 3;
              s0 += texels[ti];
              s1 += texels[ti + 1];
              s2 += texels[ti + 2];
            }
          }
          var dst = (y * S + x) * 3;
          texels[dst] = s0 / 9.0;
          texels[dst + 1] = s1 / 9.0;
          texels[dst + 2] = s2 / 9.0;
        }
      }
    }

    var rgba = new Uint8Array(S * S * 4);
    for (var i = 0; i < S * S; i++) {
      var o = i * 4, s = i * 3;
      var r = texels[s] * 255.0;
      var g = texels[s + 1] * 255.0;
      var b = texels[s + 2] * 255.0;
      rgba[o] = r <= 255 ? (r < 0 ? 0 : (r | 0)) : 255;
      rgba[o + 1] = g <= 255 ? (g < 0 ? 0 : (g | 0)) : 255;
      rgba[o + 2] = b <= 255 ? (b < 0 ? 0 : (b | 0)) : 255;
      rgba[o + 3] = 255;
    }
    return rgba;
  }

  function initBakeTexels(ambient) {
    var S = LIGHTMAP_SIZE;
    var texels = new Float32Array(S * S * 3);
    var ar = (ambient && ambient[0]) || 0;
    var ag = (ambient && ambient[1]) || 0;
    var ab = (ambient && ambient[2]) || 0;
    for (var i = 0; i < texels.length; i += 3) {
      texels[i] = ar;
      texels[i + 1] = ag;
      texels[i + 2] = ab;
    }
    return texels;
  }

  function bakeLightmapSync(quads, lights, ambient) {
    var texels = initBakeTexels(ambient);
    var polys = quads.map(makeBakePoly);
    for (var qi = 0; qi < quads.length; qi++) {
      bakeQuadIntoTexels(qi, quads, polys, lights, texels);
    }
    return finalizeLightmapTexels(quads, texels);
  }

  function quadsFromLightmapMesh(mesh) {
    var out = [];
    if (!mesh || !mesh.vertices || !mesh.vertices.length) return out;
    var S = LIGHTMAP_SIZE;
    var sv = mesh.vertices;
    var nv = (sv.length / 8) | 0;
    var nq = (nv / 4) | 0;
    for (var qi = 0; qi < nq; qi++) {
      var v = new Array(4);
      var minU = 1e9, maxU = -1e9, minV = 1e9, maxV = -1e9;
      for (var k = 0; k < 4; k++) {
        var o = (qi * 4 + k) * 8;
        var vert = [sv[o], sv[o + 1], sv[o + 2], sv[o + 3], sv[o + 4], sv[o + 5], sv[o + 6], sv[o + 7]];
        v[k] = vert;
        if (vert[6] < minU) minU = vert[6];
        if (vert[6] > maxU) maxU = vert[6];
        if (vert[7] < minV) minV = vert[7];
        if (vert[7] > maxV) maxV = vert[7];
      }
      var rx0 = Math.max(0, Math.min(S - 1, Math.floor(minU * S)));
      var ry0 = Math.max(0, Math.min(S - 1, Math.floor(minV * S)));
      var rx1 = Math.max(rx0 + 1, Math.min(S, Math.ceil(maxU * S)));
      var ry1 = Math.max(ry0 + 1, Math.min(S, Math.ceil(maxV * S)));
      out.push({ v: v, rect: [rx0, ry0, rx1 - rx0, ry1 - ry0] });
    }
    return out;
  }

  function bakeSingleLightDelta(quads, polys, light, sign, texels) {
    if (!light || light.range <= 0) return;
    var S = LIGHTMAP_SIZE;
    var lx = light.pos[0], ly = light.pos[1], lz = light.pos[2];
    var range = light.range;
    var range2 = range * range;
    var lr = light.color[0] * sign;
    var lg = light.color[1] * sign;
    var lb = light.color[2] * sign;
    var numPolys = polys.length;

    for (var qi = 0; qi < quads.length; qi++) {
      var q = quads[qi];
      var poly = polys[qi];
      var pl = poly.plane;
      var pd = planeDist(pl, lx, ly, lz);
      if (pd < 0 || pd > range) continue;
      var qMinX = Math.min(poly.p[0][0], poly.p[1][0], poly.p[2][0], poly.p[3][0]);
      var qMaxX = Math.max(poly.p[0][0], poly.p[1][0], poly.p[2][0], poly.p[3][0]);
      var qMinY = Math.min(poly.p[0][1], poly.p[1][1], poly.p[2][1], poly.p[3][1]);
      var qMaxY = Math.max(poly.p[0][1], poly.p[1][1], poly.p[2][1], poly.p[3][1]);
      var qMinZ = Math.min(poly.p[0][2], poly.p[1][2], poly.p[2][2], poly.p[3][2]);
      var qMaxZ = Math.max(poly.p[0][2], poly.p[1][2], poly.p[2][2], poly.p[3][2]);
      if (lx + range < qMinX || lx - range > qMaxX ||
          ly + range < qMinY || ly - range > qMaxY ||
          lz + range < qMinZ || lz - range > qMaxZ) continue;

      var p0 = poly.p[0];
      var u = v3Sub(poly.p[3], p0);
      var v = v3Sub(poly.p[1], p0);
      var w = q.rect[2], h = q.rect[3];
      var rx0 = q.rect[0], ry0 = q.rect[1];
      if (w <= 0 || h <= 0) continue;
      var invW = 1.0 / w, invH = 1.0 / h;
      var step = (w >= 8 && h >= 8) ? 2 : 1;

      for (var j = 0; j < h; j += step) {
        var fv = (j + (step > 1 && j + 1 < h ? 0.5 : 0)) * invH;
        var bvx = p0[0] + v[0] * fv;
        var bvy = p0[1] + v[1] * fv;
        var bvz = p0[2] + v[2] * fv;
        var maxJ = Math.min(h, j + step);

        for (var i = 0; i < w; i += step) {
          var fu = (i + (step > 1 && i + 1 < w ? 0.5 : 0)) * invW;
          var px = bvx + u[0] * fu;
          var py = bvy + u[1] * fu;
          var pz = bvz + u[2] * fu;
          var dx = px - lx, dy = py - ly, dz = pz - lz;
          var d2 = dx * dx + dy * dy + dz * dz;
          if (d2 <= 1e-14 || d2 >= range2) continue;
          var dist = Math.sqrt(d2);
          var ndl = (dx * pl.nx + dy * pl.ny + dz * pl.nz) / dist;
          if (!(ndl < 0)) continue;
          ndl = Math.min(-ndl, 1.0);
          var atten = (1.0 - dist / range) * ndl;
          if (!(atten > 0)) continue;

          var shadow = false;
          for (var k = 0; k < numPolys; k++) {
            if (k !== qi && polyHit(polys[k], lx, ly, lz, px, py, pz, dist)) {
              shadow = true;
              break;
            }
          }
          if (shadow) continue;

          var addR = lr * atten, addG = lg * atten, addB = lb * atten;
          var maxI = Math.min(w, i + step);
          for (var bj = j; bj < maxJ; bj++) {
            var rowOff = (ry0 + bj) * S + rx0;
            for (var bi = i; bi < maxI; bi++) {
              var tIdx = (rowOff + bi) * 3;
              texels[tIdx + 0] += addR;
              texels[tIdx + 1] += addG;
              texels[tIdx + 2] += addB;
            }
          }
        }
      }
    }
  }

  function applyLightmapDelta(quadsOrMesh, baseRgba, oldLights, newLights, oldAmbient, newAmbient) {
    var S = LIGHTMAP_SIZE;
    if (!baseRgba || baseRgba.length !== S * S * 4) return null;
    var quads = Array.isArray(quadsOrMesh) ? quadsOrMesh : quadsFromLightmapMesh(quadsOrMesh);
    var delta = new Float32Array(S * S * 3);
    var hasLightChanges = (oldLights && oldLights.length) || (newLights && newLights.length);
    if (hasLightChanges && quads.length) {
      var polys = quads.map(makeBakePoly);
      var i;
      if (oldLights) {
        for (i = 0; i < oldLights.length; i++) bakeSingleLightDelta(quads, polys, oldLights[i], -1.0, delta);
      }
      if (newLights) {
        for (i = 0; i < newLights.length; i++) bakeSingleLightDelta(quads, polys, newLights[i], 1.0, delta);
      }
      // Match 3x3 box blur linearity on delta buffer inside each quad
      for (var qi = 0; qi < quads.length; qi++) {
        var q = quads[qi];
        var x0 = q.rect[0], y0 = q.rect[1], w = q.rect[2], h = q.rect[3];
        for (var y = y0 + 1; y < y0 + h - 1; y++) {
          for (var x = x0 + 1; x < x0 + w - 1; x++) {
            var s0 = 0, s1 = 0, s2 = 0;
            for (var dy = -1; dy <= 1; dy++) {
              var rb = (y + dy) * S;
              for (var dx = -1; dx <= 1; dx++) {
                var ti = (rb + x + dx) * 3;
                s0 += delta[ti];
                s1 += delta[ti + 1];
                s2 += delta[ti + 2];
              }
            }
            var dst = (y * S + x) * 3;
            delta[dst] = s0 / 9.0;
            delta[dst + 1] = s1 / 9.0;
            delta[dst + 2] = s2 / 9.0;
          }
        }
      }
    }
    var daR = ((newAmbient && newAmbient[0]) || 0) - ((oldAmbient && oldAmbient[0]) || 0);
    var daG = ((newAmbient && newAmbient[1]) || 0) - ((oldAmbient && oldAmbient[1]) || 0);
    var daB = ((newAmbient && newAmbient[2]) || 0) - ((oldAmbient && oldAmbient[2]) || 0);
    var out = new Uint8Array(S * S * 4);
    for (var p = 0; p < S * S; p++) {
      var o = p * 4, d = p * 3;
      var r = baseRgba[o] + (delta[d] + daR) * 255.0;
      var g = baseRgba[o + 1] + (delta[d + 1] + daG) * 255.0;
      var b = baseRgba[o + 2] + (delta[d + 2] + daB) * 255.0;
      out[o] = r <= 255 ? (r < 0 ? 0 : (r | 0)) : 255;
      out[o + 1] = g <= 255 ? (g < 0 ? 0 : (g | 0)) : 255;
      out[o + 2] = b <= 255 ? (b < 0 ? 0 : (b | 0)) : 255;
      out[o + 3] = 255;
    }
    return out;
  }

  function bakeLightmapPreview(quadsOrMesh, lights, ambient) {
    var quads = Array.isArray(quadsOrMesh) ? quadsOrMesh : quadsFromLightmapMesh(quadsOrMesh);
    var S = LIGHTMAP_SIZE;
    var texels = initBakeTexels(ambient);
    if (!quads.length || !lights || !lights.length) {
      return finalizeLightmapTexels(quads, texels);
    }
    var polys = quads.map(makeBakePoly);
    for (var qi = 0; qi < quads.length; qi++) {
      var q = quads[qi];
      var poly = polys[qi];
      var p0 = poly.p[0];
      var u = v3Sub(poly.p[3], p0);
      var v = v3Sub(poly.p[1], p0);
      var w = q.rect[2], h = q.rect[3];
      var rx0 = q.rect[0], ry0 = q.rect[1];
      var pl = poly.plane;
      if (w <= 0 || h <= 0) continue;
      var invW = 1.0 / w, invH = 1.0 / h;
      var step = (lights.length > 40 && w >= 16 && h >= 16) ? 3 : ((w >= 6 && h >= 6) ? 2 : 1);

      // Bounding sphere / box quick reject for lights
      var qMinX = Math.min(poly.p[0][0], poly.p[1][0], poly.p[2][0], poly.p[3][0]);
      var qMaxX = Math.max(poly.p[0][0], poly.p[1][0], poly.p[2][0], poly.p[3][0]);
      var qMinY = Math.min(poly.p[0][1], poly.p[1][1], poly.p[2][1], poly.p[3][1]);
      var qMaxY = Math.max(poly.p[0][1], poly.p[1][1], poly.p[2][1], poly.p[3][1]);
      var qMinZ = Math.min(poly.p[0][2], poly.p[1][2], poly.p[2][2], poly.p[3][2]);
      var qMaxZ = Math.max(poly.p[0][2], poly.p[1][2], poly.p[2][2], poly.p[3][2]);

      for (var li = 0; li < lights.length; li++) {
        var light = lights[li];
        var range = light.range;
        if (range <= 0) continue;
        var lx = light.pos[0], ly = light.pos[1], lz = light.pos[2];
        if (lx + range < qMinX || lx - range > qMaxX ||
            ly + range < qMinY || ly - range > qMaxY ||
            lz + range < qMinZ || lz - range > qMaxZ) continue;
        var pd = planeDist(pl, lx, ly, lz);
        if (pd < -0.02 || pd > range) continue;
        var lr = light.color[0], lg = light.color[1], lb = light.color[2];

        for (var j = 0; j < h; j += step) {
          var fv = (j + (step > 1 && j + 1 < h ? 0.5 : 0)) * invH;
          var bvx = p0[0] + v[0] * fv;
          var bvy = p0[1] + v[1] * fv;
          var bvz = p0[2] + v[2] * fv;
          var maxJ = Math.min(h, j + step);

          for (var i = 0; i < w; i += step) {
            var fu = (i + (step > 1 && i + 1 < w ? 0.5 : 0)) * invW;
            var px = bvx + u[0] * fu;
            var py = bvy + u[1] * fu;
            var pz = bvz + u[2] * fu;
            var dx = px - lx, dy = py - ly, dz = pz - lz;
            var d2 = dx * dx + dy * dy + dz * dz;
            if (d2 <= 1e-14 || d2 >= range * range) continue;
            var dist = Math.sqrt(d2);
            var ndl = (dx * pl.nx + dy * pl.ny + dz * pl.nz) / dist;
            if (!(ndl < 0)) continue;
            ndl = Math.min(-ndl, 1.0);
            var atten = (1.0 - dist / range) * ndl;
            if (!(atten > 0)) continue;
            var addR = lr * atten, addG = lg * atten, addB = lb * atten;
            var maxI = Math.min(w, i + step);
            for (var bj = j; bj < maxJ; bj++) {
              var rowOff = (ry0 + bj) * S + rx0;
              for (var bi = i; bi < maxI; bi++) {
                var tIdx = (rowOff + bi) * 3;
                texels[tIdx + 0] += addR;
                texels[tIdx + 1] += addG;
                texels[tIdx + 2] += addB;
              }
            }
          }
        }
      }
    }
    return finalizeLightmapTexels(quads, texels);
  }

  function bakeLightmapAsync(quads, lights, ambient, onProgress, isCancelled) {
    return new Promise(function (resolve) {
      var texels = initBakeTexels(ambient);
      var polys = quads.map(makeBakePoly);
      var qi = 0;
      var total = Math.max(1, quads.length);
      var nowFn = (typeof performance !== "undefined" && performance.now) ? function () { return performance.now(); } : Date.now;

      function chunk() {
        if (isCancelled && isCancelled()) { resolve(null); return; }
        var t0 = nowFn();
        while (qi < quads.length) {
          if (isCancelled && isCancelled()) { resolve(null); return; }
          bakeQuadIntoTexels(qi, quads, polys, lights, texels);
          qi++;
          if (nowFn() - t0 >= 14) break;
        }
        if (onProgress) onProgress(qi / total);
        if (qi < quads.length) {
          setTimeout(chunk, 0);
        } else {
          var rgba = finalizeLightmapTexels(quads, texels);
          if (onProgress) onProgress(1.0);
          resolve(rgba);
        }
      }
      setTimeout(chunk, 0);
    });
  }

  /* ---------- RoomBuild (FUN_004121d0) ---------- */
  function buildRoomShell(src, pack) {
    if (pack == null) pack = true;
    var kCols = RoomGrid.kCols, kRows = RoomGrid.kRows;
    var grid = sourceCells(src);
    var used = new Uint8Array(kCols * kRows);
    var solid = new Uint8Array(kCols * kRows);
    solid.fill(1);

    var wallScale = src.texWallScale === 0 ? 1.0 : src.texWallScale;
    var floorScale = src.texFloorScale === 0 ? 1.0 : src.texFloorScale;
    var hasBackWall = src.backWall !== 0;

    var geoV = [], geoI = [];
    var bwV = [], bwI = [];
    var quads = [];
    var boxes = [];
    var rowCollLists = new Array(ROW_COLL_COUNT);
    for (var rci = 0; rci < ROW_COLL_COUNT; rci++) rowCollLists[rci] = [];

    function addRowCollQuad(rowIdx, q) {
      if (rowIdx < 0 || rowIdx >= ROW_COLL_COUNT) return;
      var dst = rowCollLists[rowIdx];
      var v0 = q[0], v1 = q[1], v2 = q[2], v3 = q[3];
      dst.push(
        v0[0], v0[1], v0[2], v1[0], v1[1], v1[2], v2[0], v2[1], v2[2],
        v0[0], v0[1], v0[2], v2[0], v2[1], v2[2], v3[0], v3[1], v3[2]
      );
    }

    function cellX(c) { return c * 0.1 - 2.0; }
    function cellY(r) { return 1.45 - r * 0.1; }
    function atCh(x, y) { return grid[y * kCols + x]; }
    function solidWall(x, y) { return grid[y * kCols + x] === "W" && solid[y * kCols + x] === 1; }
    function dist(a, b) {
      var dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
      return Math.sqrt(dx * dx + dy * dy + dz * dz);
    }

    function addQuad(vArr, iArr, q) {
      var base = (vArr.length / 8) | 0;
      if (base + 4 > 65535) return;
      for (var i = 0; i < 4; i++) {
        var v = q[i];
        vArr.push(v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]);
      }
      iArr.push(base, base + 1, base + 2, base + 2, base + 3, base);
    }

    function addLm(q) {
      quads.push({ v: [q[0].slice(), q[1].slice(), q[2].slice(), q[3].slice()], rect: [0, 0, 0, 0] });
    }

    function emit(q, back) {
      var s = back ? wallScale : floorScale;
      for (var i = 0; i < 4; i++) { q[i][6] *= s; q[i][7] *= s; }
      if (back && hasBackWall) addQuad(bwV, bwI, q);
      else addQuad(geoV, geoI, q);
      if (dist(q[0], q[1]) * dist(q[0], q[3]) !== 0) addLm(q);
    }

    function runH(x, y) {
      var cls = solidWall(x, y);
      var n = 0;
      for (; x < kCols; x++, n++) {
        if (solidWall(x, y) !== cls || used[y * kCols + x]) break;
      }
      return n;
    }

    function runV(x, y) {
      var cls = solidWall(x, y);
      var n = 0;
      for (; y < kRows; y++, n++) {
        if (solidWall(x, y) !== cls || used[y * kCols + x]) break;
      }
      return n;
    }

    function findRect(x, y) {
      var w1 = runH(x, y);
      var h1 = kRows;
      for (var i = x; i < x + w1; i++) h1 = Math.min(h1, runV(i, y));
      var h2 = runV(x, y);
      var w2 = kCols;
      for (var j = y; j < y + h2; j++) w2 = Math.min(w2, runH(x, j));
      if (h1 * w1 < h2 * w2) return w2 * h2 ? [x, y, w2, h2] : null;
      return w1 * h1 ? [x, y, w1, h1] : null;
    }

    function flat(r, wall) {
      for (var y = r[1]; y < r[1] + r[3]; y++) {
        for (var x = r[0]; x < r[0] + r[2]; x++) used[y * kCols + x] = 1;
      }
      var z = wall ? FRONT_Z : 0.0;
      var x0 = r[0], x1 = r[0] + r[2], y0 = r[1], y1 = r[1] + r[3];
      if (wall) {
        boxes.push({
          type: 3,
          min: [cellX(x0), cellY(y1), 0.0],
          max: [cellX(x1), cellY(y0), FRONT_Z]
        });
      }
      emit([
        makeV(cellX(x0), cellY(y0), z, 0, 0, 0, x0, y0),
        makeV(cellX(x0), cellY(y1), z, 0, 0, 0, x0, y1),
        makeV(cellX(x1), cellY(y1), z, 0, 0, 0, x1, y1),
        makeV(cellX(x1), cellY(y0), z, 0, 0, 0, x1, y0)
      ], !wall);
    }

    function cut(px, py, n, cutVal, crossVal) {
      var cV = (cutVal > 2.5 || cutVal < 0) ? 0.5 : cutVal;
      var crV = (crossVal > 1.0 || crossVal < 0) ? 1.0 : crossVal;
      var x0 = cellX(px), y0 = cellY(py), x1 = x0 + n * 0.1;
      var yk = y0 - crV * 0.1, zc = (3.0 - cV) * 0.1;
      var ux = function (x) { return x / 0.1 + 20.0; };
      var uy = function (y) { return 14.5 - y / 0.1; };
      var uz = function (z) { return z / 0.1; };

      boxes.push({
        type: 2,
        min: [x0, yk, 0.0],
        max: [x1, y0, zc]
      });

      emit([
        makeV(x0, y0, zc, 0, 0, 0, ux(x0), uy(y0)),
        makeV(x0, yk, zc, 0, 0, 0, ux(x0), uy(yk)),
        makeV(x1, yk, zc, 0, 0, 0, ux(x1), uy(yk)),
        makeV(x1, y0, zc, 0, 0, 0, ux(x1), uy(y0))
      ], false);
      if (py < kRows - 1) {
        emit([
          makeV(x0, yk, 0, 0, 0, 0, ux(x0), 0),
          makeV(x1, yk, 0, 0, 0, 0, ux(x1), 0),
          makeV(x1, yk, zc, 0, 0, 0, ux(x1), uz(zc)),
          makeV(x0, yk, zc, 0, 0, 0, ux(x0), uz(zc))
        ], false);
      }
      if (py - 1 >= 0) {
        var cutTop = [
          makeV(x0, y0, 0, 0, 0, 0, ux(x0), 0),
          makeV(x0, y0, zc, 0, 0, 0, ux(x0), uz(zc)),
          makeV(x1, y0, zc, 0, 0, 0, ux(x1), uz(zc)),
          makeV(x1, y0, 0, 0, 0, 0, ux(x1), 0)
        ];
        emit(cutTop, false);
        addRowCollQuad(py, cutTop);
      }
      if (px - 1 >= 0 && atCh(px - 1, py) !== "W") {
        emit([
          makeV(x0, y0, 0, 0, 0, 0, 0, uy(y0)),
          makeV(x0, yk, 0, 0, 0, 0, 0, uy(yk)),
          makeV(x0, yk, zc, 0, 0, 0, uz(zc), uy(yk)),
          makeV(x0, y0, zc, 0, 0, 0, uz(zc), uy(y0))
        ], false);
      }
      if (px + n < kCols && atCh(px + n, py) !== "W") {
        emit([
          makeV(x1, y0, 0, 0, 0, 0, 0, uy(y0)),
          makeV(x1, y0, zc, 0, 0, 0, uz(zc), uy(y0)),
          makeV(x1, yk, zc, 0, 0, 0, uz(zc), uy(yk)),
          makeV(x1, yk, 0, 0, 0, 0, 0, uy(yk))
        ], false);
      }
      for (var i = 0; i < n; i++) solid[py * kCols + px + i] = 0;
    }

    function runSideH(x, y, down) {
      if (down ? (y >= kRows - 1) : (y <= 0)) return 0;
      var ny = y + (down ? 1 : -1);
      var n = 0;
      for (; x < kCols && solidWall(x, y) && !solidWall(x, ny); x++) n++;
      return n;
    }

    function runSideV(x, y, left) {
      if (left ? (x <= 0) : (x >= kCols - 1)) return 0;
      var nx = x + (left ? -1 : 1);
      var n = 0;
      for (; y < kRows && solidWall(x, y) && !solidWall(nx, y); y++) n++;
      return n;
    }

    function deformBackWall() {
      var pts = [];
      var alongX = !!src.deformX;
      var lo = alongX ? -2.0 : -1.45, hi = alongX ? 2.0 : 1.45;
      for (var i = 0; i < src.deform.length; i++) {
        var d = src.deform[i];
        var a = alongX ? (d[0] * 0.1 - 2.0 + 0.05) : (1.45 - d[0] * 0.1 - 0.05);
        if (i === 0 && Math.abs(a - lo) > 1e-4) pts.push([lo, 0.0]);
        pts.push([a, d[1] * 0.1 + 0.05]);
      }
      if (!pts.length) return;
      if (Math.abs(pts[pts.length - 1][0] - hi) > 1e-4) pts.push([hi, 0.0]);
      var scale = wallScale / 0.1;
      var along = 0.0;
      for (var k = 1; k < pts.length; k++) {
        var p = pts[k - 1], c = pts[k];
        var next = along + Math.sqrt((c[0] - p[0]) * (c[0] - p[0]) + (c[1] - p[1]) * (c[1] - p[1])) * scale;
        var q;
        if (alongX) {
          q = [
            makeV(p[0], 1.45, p[1], 0, 0, 0, along, 0),
            makeV(p[0], -1.45, p[1], 0, 0, 0, along, scale * 2.9),
            makeV(c[0], -1.45, c[1], 0, 0, 0, next, scale * 2.9),
            makeV(c[0], 1.45, c[1], 0, 0, 0, next, 0)
          ];
        } else {
          q = [
            makeV(-2.0, c[0], c[1], 0, 0, 0, 0, -next),
            makeV(-2.0, p[0], p[1], 0, 0, 0, 0, -along),
            makeV(2.0, p[0], p[1], 0, 0, 0, scale * 4.0, -along),
            makeV(2.0, c[0], c[1], 0, 0, 0, scale * 4.0, -next)
          ];
        }
        addQuad(bwV, bwI, q);
        addLm(q);
        along = next;
      }
    }

    var x, y, n, r;
    for (y = 0; y < kRows; y++) {
      for (x = 0; x < kCols; x++) {
        if (x + 2 < kCols && atCh(x, y) === "W" && atCh(x + 1, y) === "I" && atCh(x + 2, y) === "W") {
          cut(x, y, 3, src.chainCut, src.chainCross);
          x += 2;
        }
      }
    }

    var flatBack = hasBackWall && src.deform.length === 0;
    for (y = 0; y < kRows; y++) {
      for (x = 0; x < kCols; x++) {
        if (flatBack || solidWall(x, y)) {
          r = findRect(x, y);
          if (r) flat(r, solidWall(x, y));
        }
      }
    }
    if (hasBackWall && src.deform.length > 0) deformBackWall();

    for (y = 0; y < kRows; y++) {
      for (x = 0; x < kCols; x++) {
        n = runSideH(x, y, true);
        if (n) {
          var yb = (-1 - y) * 0.1 + 1.45, x0 = cellX(x), x1 = cellX(x + n);
          emit([
            makeV(x0, yb, 0, 0, 0, 0, x, 0),
            makeV(x1, yb, 0, 0, 0, 0, x + n, 0),
            makeV(x1, yb, FRONT_Z, 0, 0, 0, x + n, 3),
            makeV(x0, yb, FRONT_Z, 0, 0, 0, x, 3)
          ], false);
          x += n - 1;
        }
      }
    }
    for (y = 0; y < kRows; y++) {
      for (x = 0; x < kCols; x++) {
        n = runSideH(x, y, false);
        if (n) {
          var yt = cellY(y), tx0 = cellX(x), tx1 = cellX(x + n);
          var topQ = [
            makeV(tx0, yt, FRONT_Z, 0, 0, 0, x, 3),
            makeV(tx1, yt, FRONT_Z, 0, 0, 0, x + n, 3),
            makeV(tx1, yt, 0, 0, 0, 0, x + n, 0),
            makeV(tx0, yt, 0, 0, 0, 0, x, 0)
          ];
          emit(topQ, false);
          addRowCollQuad(y, topQ);
          x += n - 1;
        }
      }
    }
    for (x = 0; x < kCols; x++) {
      for (y = 0; y < kRows; y++) {
        n = runSideV(x, y, true);
        if (n) {
          var xl = cellX(x), y0 = cellY(y), y1 = cellY(y + n);
          emit([
            makeV(xl, y0, FRONT_Z, 0, 0, 0, -3, y),
            makeV(xl, y0, 0, 0, 0, 0, 0, y),
            makeV(xl, y1, 0, 0, 0, 0, 0, y + n),
            makeV(xl, y1, FRONT_Z, 0, 0, 0, -3, y + n)
          ], false);
          y += n - 1;
        }
      }
    }
    for (x = 0; x < kCols; x++) {
      for (y = 0; y < kRows; y++) {
        n = runSideV(x, y, false);
        if (n) {
          var xr = cellX(x + 1), ry0 = cellY(y), ry1 = cellY(y + n);
          emit([
            makeV(xr, ry1, FRONT_Z, 0, 0, 0, -3, y + n),
            makeV(xr, ry1, 0, 0, 0, 0, 0, y + n),
            makeV(xr, ry0, 0, 0, 0, 0, 0, y),
            makeV(xr, ry0, FRONT_Z, 0, 0, 0, -3, y)
          ], false);
          y += n - 1;
        }
      }
    }

    for (y = 0; y < kRows; y++) {
      for (x = 0; x + 1 < kCols; x++) {
        if (atCh(x, y) === "C" && atCh(x + 1, y) === "C") {
          cut(x, y, 2, src.ladderCut, src.ladderCross);
        }
      }
    }

    var rawCells = new Uint8Array(kCols * kRows * CELL_ENTRY_BYTES);
    for (var ci = 0; ci < kCols * kRows; ci++) {
      var co = ci * CELL_ENTRY_BYTES;
      rawCells[co] = (grid[ci] || " ").charCodeAt(0) & 0xFF;
      rawCells[co + 1] = used[ci];
      rawCells[co + 2] = solid[ci];
    }

    var geomMesh = { vertices: new Float32Array(geoV), indices: new Uint16Array(geoI) };
    var bwMesh = { vertices: new Float32Array(bwV), indices: new Uint16Array(bwI) };
    var realBackWall = hasBackWall && !isMeshEmpty(bwMesh);
    var rowColl = new Array(ROW_COLL_COUNT);
    for (var rcj = 0; rcj < ROW_COLL_COUNT; rcj++) {
      rowColl[rcj] = new Float32Array(rowCollLists[rcj]);
    }

    var packed = pack ? packQuads(quads) : quads;
    return {
      geometry: geomMesh,
      backWall: bwMesh,
      lightmapMesh: buildLightmapMesh(packed),
      hasBackWall: realBackWall,
      quads: packed,
      boxes: boxes,
      rawCells: rawCells,
      dlightTris: extractMeshDlightTris(geomMesh, bwMesh, realBackWall),
      rowColl: rowColl
    };
  }

  function shellToRoom(shell, cells, room) {
    room = room || createEmptyRoom();
    room.cells = cells.slice();
    room.rawCells = shell.rawCells ? new Uint8Array(shell.rawCells) : room.rawCells;
    room.geometry = shell.geometry;
    room.lightmapMesh = shell.lightmapMesh;
    room.backWall = shell.backWall;
    room.hasBackWall = shell.hasBackWall;
    room.boxes = shell.boxes ? shell.boxes.slice() : [];
    room.dlightTris = shell.dlightTris ? new Float32Array(shell.dlightTris) : new Float32Array(0);
    room.rowColl = shell.rowColl ? shell.rowColl.map(function (a) { return new Float32Array(a); }) : emptyRowColl();
    room.lightmap = null;
    return room;
  }

  /* ---------- RoomScene (Ctrls placement + animation) ---------- */
  var SceneWorld = {
    kMonsterZ: 0.2,
    kBonusZ: 0.1,
    monsterPos: function (col, row) {
      return [RoomGrid.kOriginX + col * 0.1 + 0.05, RoomGrid.kOriginY - row * 0.1 - 0.05];
    },
    bonusPos: function (col, row) {
      return [RoomGrid.kOriginX + col * 0.1, RoomGrid.kOriginY - row * 0.1];
    },
    monsterYaw: function (name) {
      return (name === "bat" || name === "j_skull" || (name && name.indexOf("snake") === 0)) ? PI : 0;
    }
  };

  function firstFrameOf(node) {
    var frames = node.find("frames");
    if (frames) {
      var t = frames.find("texture");
      if (t && t.values.length) return t.values[0];
    }
    return node.str("texture");
  }

  function allFramesOf(node) {
    var out = [];
    var frames = node.find("frames");
    if (frames) {
      var ts = frames.findAll("texture");
      for (var i = 0; i < ts.length; i++) {
        if (ts[i].values.length && ts[i].values[0]) out.push(ts[i].values[0]);
      }
    }
    if (!out.length) {
      var single = node.str("texture");
      if (single) out.push(single);
    }
    return out;
  }

  function buildRoomScene(sourceCellsArr, ctrlRoot, ctrls, time) {
    if (time == null) time = -1;
    var meshes = [];
    var quads = [];
    var ctrlClusters = Object.create(null);
    var cells = sourceCellsArr ? sourceCellsArr.slice() : new Array(RoomGrid.kCols * RoomGrid.kRows).fill(" ");

    function cellAt(c, r) {
      if (c < 0 || c >= RoomGrid.kCols || r < 0 || r >= RoomGrid.kRows) return "W";
      return cells[r * RoomGrid.kCols + c] || " ";
    }
    function cellSet(c, r, v) {
      if (c >= 0 && c < RoomGrid.kCols && r >= 0 && r < RoomGrid.kRows) {
        cells[r * RoomGrid.kCols + c] = v;
      }
    }
    function buildCellClusters(markers) {
      var total = RoomGrid.kCols * RoomGrid.kRows;
      var map = new Int32Array(total);
      map.fill(-1);
      var groups = [];
      for (var r = 0; r < RoomGrid.kRows; r++) {
        for (var c = 0; c < RoomGrid.kCols; c++) {
          var idx = r * RoomGrid.kCols + c;
          if (map[idx] !== -1 || markers.indexOf(cellAt(c, r)) === -1) continue;
          var cid = groups.length;
          var grp = [];
          var q = [[c, r]];
          map[idx] = cid;
          while (q.length) {
            var cur = q.pop();
            var cx = cur[0], cy = cur[1];
            grp.push([cx, cy]);
            var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            for (var d = 0; d < 4; d++) {
              var nx = cx + dirs[d][0], ny = cy + dirs[d][1];
              if (nx < 0 || nx >= RoomGrid.kCols || ny < 0 || ny >= RoomGrid.kRows) continue;
              var nIdx = ny * RoomGrid.kCols + nx;
              if (map[nIdx] === -1 && markers.indexOf(cellAt(nx, ny)) !== -1) {
                map[nIdx] = cid;
                q.push([nx, ny]);
              }
            }
          }
          groups.push(grp);
        }
      }
      return { map: map, groups: groups };
    }
    function pushMesh(model, tex, x, y, z, rotZ, ctrlIdx, translucent, cluster) {
      if (!model) return;
      var w = RMat4.mul(rotZ !== 0 ? RMat4.rotationZ(rotZ) : RMat4.identity(), RMat4.translation(x, y, z));
      meshes.push({
        model: model,
        texture: tex || "",
        world: w,
        x: x, y: y, z: z,
        ctrl: ctrlIdx,
        cluster: cluster || 0,
        translucent: !!translucent
      });
    }
    function pushQuad(tex, cx, cy, z, hw, hh, uvW, uvH, ctrlIdx, tint, cluster) {
      quads.push({
        texture: tex,
        vertices: new Float32Array([
          cx - hw, cy - hh, z, 0, 0, 1, 0, uvH,
          cx + hw, cy - hh, z, 0, 0, 1, uvW, uvH,
          cx + hw, cy + hh, z, 0, 0, 1, uvW, 0,
          cx - hw, cy + hh, z, 0, 0, 1, 0, 0
        ]),
        blend: "add",
        tint: tint || [1, 1, 1, 1],
        ctrl: ctrlIdx,
        cluster: cluster || 0
      });
    }
    function scan(markers, model, tex, wide2, z, ctrlIdx, translucent, clusterMap) {
      if (!model) return;
      for (var row = 0; row < RoomGrid.kRows; row++) {
        for (var col = 0; col < RoomGrid.kCols; col++) {
          var ch = cellAt(col, row);
          if (markers.indexOf(ch) === -1) continue;
          var cid = clusterMap ? Math.max(0, clusterMap[row * RoomGrid.kCols + col]) : 0;
          if (wide2) {
            if (col + 1 >= RoomGrid.kCols || cellAt(col + 1, row) !== ch) continue;
            pushMesh(model, tex, RoomGrid.colToX(col) + 0.05, RoomGrid.rowToY(row) - 0.05, z, 0, ctrlIdx, translucent, cid);
            col++;
          } else {
            pushMesh(model, tex, RoomGrid.colToX(col) + 0.05, RoomGrid.rowToY(row) - 0.05, z, 0, ctrlIdx, translucent, cid);
          }
        }
      }
    }

    if (!ctrlRoot || !ctrls) return { meshes: meshes, quads: quads, ctrlClusters: ctrlClusters };

    // Process level exits and doors first so they consume their cells (e.g. vertical 'C'/'E') before ladders/railings scan.
    var order = [];
    var idxPass;
    for (idxPass = 0; idxPass < ctrls.length; idxPass++) {
      if (ctrls[idxPass].kind === "level_exit") order.push(idxPass);
    }
    for (idxPass = 0; idxPass < ctrls.length; idxPass++) {
      if (ctrls[idxPass].kind === "door") order.push(idxPass);
    }
    for (idxPass = 0; idxPass < ctrls.length; idxPass++) {
      if (ctrls[idxPass].kind !== "level_exit" && ctrls[idxPass].kind !== "door") order.push(idxPass);
    }

    for (var oi = 0; oi < order.length; oi++) {
      var i = order[oi];
      var c = ctrls[i];
      var n = ctrlRoot.children[c.node];
      if (!n) continue;
      var model = n.str("model"), tex = n.str("texture");
      var row, col, run, k, len;

      if (c.kind === "chain") {
        var chCl = buildCellClusters("Ii");
        ctrlClusters[i] = chCl.groups;
        scan("I", model, tex, false, 0.05, i, false, chCl.map);
        scan("i", model, tex, false, 0.05, i, true, chCl.map);
      } else if (c.kind === "ladder") {
        var ladCl = buildCellClusters("-=C");
        ctrlClusters[i] = ladCl.groups;
        scan("-", model, tex, true, 0.15, i, false, ladCl.map);
        scan("C", n.str("mdl_cross"), n.str("tex_cross"), true, 0.25, i, false, ladCl.map);
        scan("=", model, tex, true, 0.15, i, true, ladCl.map);
      } else if (c.kind === "pipe") {
        var pipeCl = buildCellClusters("|t");
        ctrlClusters[i] = pipeCl.groups;
        var baseMdl = n.str("base_model");
        for (row = 0; row < RoomGrid.kRows; row++) {
          for (col = 0; col < RoomGrid.kCols; col++) {
            var ch = cellAt(col, row);
            if (ch !== "|" && ch !== "t") continue;
            var isTop = row > 0 && cellAt(col, row - 1) === "W" && !!baseMdl;
            var isBot = !isTop && row + 1 < RoomGrid.kRows && cellAt(col, row + 1) === "W" && !!baseMdl;
            var pid = Math.max(0, pipeCl.map[row * RoomGrid.kCols + col]);
            pushMesh((isTop || isBot) ? baseMdl : model, tex, RoomGrid.colToX(col) + 0.05, RoomGrid.rowToY(row) - 0.05, 0.05, isTop ? PI : 0, i, false, pid);
          }
        }
      } else if (c.kind === "door") {
        var mk = LS.doorCellOf(c.key);
        var doorGroups = [];
        for (col = 0; col < RoomGrid.kCols; col++) {
          for (row = 0; row < RoomGrid.kRows; row++) {
            if (cellAt(col, row) !== mk || cellAt(col, row - 1) === mk) continue;
            run = 0;
            while (cellAt(col, row + run) === mk) run++;
            if (run < 3) continue;
            var dCells = [];
            for (k = 0; k < run; k++) {
              cellSet(col, row + k, " ");
              dCells.push([col, row + k]);
            }
            var dCid = doorGroups.length;
            doorGroups.push(dCells);
            pushMesh(model, tex, RoomGrid.colToX(col) + 0.05, RoomGrid.rowToY(row + run - 1) - 0.05, 0.05, 0, i, false, dCid);
          }
        }
        ctrlClusters[i] = doorGroups;
      } else if (c.kind === "level_exit") {
        var exitGroups = [];
        for (col = 0; col < RoomGrid.kCols; col++) {
          for (row = 0; row < RoomGrid.kRows; row++) {
            if (cellAt(col, row) !== "E" || cellAt(col, row - 1) === "E" || cellAt(col - 1, row) === "E") continue;
            if (cellAt(col + 1, row) !== "E") continue;
            run = 0;
            while (cellAt(col, row + run) === "E" && cellAt(col + 1, row + run) === "E") run++;
            if (run < 3 || !model) continue;
            var eCells = [];
            for (k = 0; k < run; k++) {
              cellSet(col, row + k, " ");
              cellSet(col + 1, row + k, " ");
              eCells.push([col, row + k], [col + 1, row + k]);
            }
            var eCid = exitGroups.length;
            exitGroups.push(eCells);
            pushMesh(model, tex, RoomGrid.colToX(col) + 0.1, RoomGrid.rowToY(row + run), 0, 0, i, false, eCid);
          }
        }
        ctrlClusters[i] = exitGroups;
      } else if (c.kind === "fire") {
        if (!tex) continue;
        var fireCl = buildCellClusters("F");
        ctrlClusters[i] = fireCl.groups;
        var tint = [1, 1, 1, 1];
        var fireCol = n.find("color");
        if (fireCol && fireCol.values.length > 0) {
          var fcn = Math.min(4, fireCol.values.length);
          for (var fci = 0; fci < fcn; fci++) tint[fci] = LS.toFloat(fireCol.values[fci], tint[fci]);
        }
        var partSize = Math.max(0.08, n.num("part_size", 0.2));
        var partSpeed = Math.max(0.04, n.num("part_speed", 0.2));
        var maxParts = Math.max(3, Math.round(n.num("max_parts", 7)));
        var disperse = Math.max(0, n.num("disperse", 0.025));
        var tAnim = time >= 0 ? time : 0.45;
        for (col = 0; col < RoomGrid.kCols; col++) {
          for (row = 0; row < RoomGrid.kRows; row++) {
            if (cellAt(col, row) !== "F" || cellAt(col, row - 1) === "F") continue;
            run = 0;
            while (cellAt(col, row + run) === "F") run++;
            var top = RoomGrid.rowToY(row), bot = RoomGrid.rowToY(row + run);
            var spanH = Math.max(0.08, top - bot);
            var fCid = Math.max(0, fireCl.map[row * RoomGrid.kCols + col]);
            var baseX = RoomGrid.colToX(col) + 0.05;
            var count = Math.max(4, Math.min(16, Math.round(maxParts * Math.max(0.8, run * 0.55))));
            var baseHalf = Math.max(0.042, Math.min(0.115, partSize * 0.44));
            for (var p = 0; p < count; p++) {
              var hash = ((col * 73 + row * 31 + p * 101) & 255) / 256.0;
              var life = (p / count + hash * (0.45 / count) + (tAnim * partSpeed) / spanH) % 1.0;
              var env = Math.sin(life * PI);
              var py = bot + life * spanH;
              var sway = Math.sin(life * PI * 2.4 + hash * PI * 6.0) * Math.min(0.032, disperse * (0.4 + life * 0.9));
              var hw = baseHalf * (1.08 - 0.46 * life);
              var hh = baseHalf * (1.18 - 0.35 * life);
              var pz = 0.14 + ((p % 3) - 1) * 0.01;
              var bright = (0.32 + 0.68 * env) * 0.72;
              var pTint = [
                tint[0],
                tint[1] * (0.95 - 0.14 * life),
                tint[2] * (0.80 - 0.28 * life),
                tint[3] * bright
              ];
              pushQuad(tex, baseX + sway, py, pz, hw, hh, 1.0, 1.0, i, pTint, fCid);
              quads[quads.length - 1].blend = "add_alpha";
            }
          }
        }
      } else if (c.kind === "lift") {
        len = Math.max(1, Math.trunc(c.length));
        var rx = RoomGrid.colToX(c.col), ry = RoomGrid.rowToY(c.row) - 0.05;
        var rail = n.str("rail_item"), railClose = n.str("rail_close"), railTex = n.str("rail_tex");
        if (rail) {
          for (k = 0; k < len; k++) {
            var isTop = k === 0, isBot = k === len - 1;
            var rm = (isTop || isBot) && railClose ? railClose : rail;
            if (c.horz) pushMesh(rm, railTex, RoomGrid.colToX(c.col + k) + 0.05, RoomGrid.rowToY(c.row) - 0.05, 0.15, isTop ? PI * 0.5 : PI * 1.5, i, false);
            else pushMesh(rm, railTex, RoomGrid.colToX(c.col) + 0.05, RoomGrid.rowToY(c.row + k) - 0.05, 0.15, isTop ? PI : 0, i, false);
          }
        }
        var offset = time < 0
          ? Math.max(0, Math.min(len - 1, Math.trunc(c.pos))) * 0.1
          : LS.liftOffset(c, n, time).offset;
        if (c.horz) pushMesh(model, tex, rx + offset + 0.05, ry, 0.15, 0, i, false);
        else pushMesh(model, tex, rx + 0.05, ry - offset, 0.15, 0, i, false);
      } else if (c.kind === "restore_plat") {
        pushMesh(model, tex, RoomGrid.colToX(c.col) + 0.05, RoomGrid.rowToY(c.row) - 0.05, 0.15, 0, i, false);
      } else if (c.kind === "conveyer") {
        len = Math.max(1, Math.trunc(c.length));
        var rot = time < 0 ? 0 : ((n.num("speed", 0) * 10.0 * time) % (PI * 2));
        for (k = 0; k < len; k++) {
          pushMesh(model, tex, RoomGrid.colToX(c.col + k) + 0.05, RoomGrid.rowToY(c.row) - 0.05, 0.05, rot, i, false);
        }
      } else if (c.kind === "disapp_plat") {
        var dFrame = firstFrameOf(n);
        if (!dFrame || (time >= 0 && !LS.disappOn(n, time))) continue;
        len = Math.max(1, Math.trunc(c.length));
        var cx = RoomGrid.colToX(c.col + len * 0.5), topY = RoomGrid.rowToY(c.row);
        pushQuad(dFrame, cx, topY - 0.05, 0.2, len * 0.05, 0.05, len, 1.0, i, [1, 1, 1, 1], 0);
        var hw = len * 0.05;
        quads.push({
          texture: dFrame,
          vertices: new Float32Array([
            cx - hw, topY, 0.0, 0, 1, 0, 0, 2.0,
            cx + hw, topY, 0.0, 0, 1, 0, len, 2.0,
            cx + hw, topY, 0.2, 0, 1, 0, len, 0,
            cx - hw, topY, 0.2, 0, 1, 0, 0, 0
          ]),
          blend: "add",
          tint: [1, 1, 1, 1],
          ctrl: i,
          cluster: 0
        });
      } else if (c.kind === "force_field") {
        var fFrames = allFramesOf(n);
        var alpha = time < 0 ? 1.0 : LS.fieldAlpha(n, time);
        if (!fFrames.length || alpha <= 0.01) continue;
        len = Math.max(1, Math.trunc(c.length));
        var halfW = Math.max(0.025, n.num("flash_width", 0.1) * 0.5);
        var tiles = Math.max(1, Math.floor((len * 0.1) / 0.2 + 1e-4));
        var fFps = Math.max(1, n.num("flash_fps", 15));
        var fIdx0 = time < 0 ? 0 : (Math.floor(time * fFps) % fFrames.length);
        var fIdx1 = (fIdx0 + Math.min(2, fFrames.length - 1)) % fFrames.length;
        var pushBeam = function (texRel, z, uFlip, vOff, a) {
          var u0 = uFlip ? 1.0 : 0.0, u1 = uFlip ? 0.0 : 1.0;
          var v0 = vOff, v1 = vOff + tiles;
          var verts;
          if (c.horz) {
            var x0 = RoomGrid.colToX(c.col), x1 = x0 + len * 0.1;
            var cy = RoomGrid.rowToY(c.row) - 0.05;
            verts = new Float32Array([
              x0, cy - halfW, z, 0, 0, 1, u0, v0,
              x1, cy - halfW, z, 0, 0, 1, u0, v1,
              x1, cy + halfW, z, 0, 0, 1, u1, v1,
              x0, cy + halfW, z, 0, 0, 1, u1, v0
            ]);
          } else {
            var bx = RoomGrid.colToX(c.col) + 0.05;
            var y0 = RoomGrid.rowToY(c.row), y1 = y0 - len * 0.1;
            verts = new Float32Array([
              bx - halfW, y1, z, 0, 0, 1, u0, v1,
              bx + halfW, y1, z, 0, 0, 1, u1, v1,
              bx + halfW, y0, z, 0, 0, 1, u1, v0,
              bx - halfW, y0, z, 0, 0, 1, u0, v0
            ]);
          }
          quads.push({
            texture: texRel,
            vertices: verts,
            blend: "alpha",
            tint: [1, 1, 1, a],
            ctrl: i,
            cluster: 0
          });
        };
        pushBeam(fFrames[fIdx0], 0.13, false, 0.0, alpha);
        if (fFrames.length > 1) {
          pushBeam(fFrames[fIdx1], 0.17, true, 0.37, alpha * 0.85);
        }
      }
    }

    return { meshes: meshes, quads: quads, ctrlClusters: ctrlClusters };
  }

  /* ---------- Live Wall Shell Clipper (BuildShellEdit) ---------- */
  function lerpVert(a, b, t) {
    var r = new Array(8);
    for (var i = 0; i < 8; i++) r[i] = a[i] + (b[i] - a[i]) * t;
    return r;
  }

  function clipPoly(poly, axis, bound, keepGreater) {
    if (poly.length < 3) return [];
    var out = [];
    for (var i = 0; i < poly.length; i++) {
      var a = poly[i], b = poly[(i + 1) % poly.length];
      var va = a[axis], vb = b[axis];
      var ia = keepGreater ? (va >= bound) : (va <= bound);
      var ib = keepGreater ? (vb >= bound) : (vb <= bound);
      if (ia) out.push(a);
      if (ia !== ib) {
        var denom = vb - va;
        var t = Math.abs(denom) > 1e-9 ? ((bound - va) / denom) : 0;
        out.push(lerpVert(a, b, t));
      }
    }
    return out;
  }

  function polyArea(p) {
    var nx = 0, ny = 0, nz = 0;
    for (var i = 1; i + 1 < p.length; i++) {
      var ax = p[i][0] - p[0][0], ay = p[i][1] - p[0][1], az = p[i][2] - p[0][2];
      var bx = p[i + 1][0] - p[0][0], by = p[i + 1][1] - p[0][1], bz = p[i + 1][2] - p[0][2];
      nx += ay * bz - az * by;
      ny += az * bx - ax * bz;
      nz += ax * by - ay * bx;
    }
    return Math.sqrt(nx * nx + ny * ny + nz * nz) * 0.5;
  }

  function cutMesh(src, baseWallFn, removedFn) {
    var outV = [], outI = [];
    if (isMeshEmpty(src)) return emptyMesh();
    var eps = 1e-4;
    var sv = src.vertices, si = src.indices;
    var nv = (sv.length / 8) | 0;

    function getVert(idx) {
      var o = idx * 8;
      return [sv[o], sv[o + 1], sv[o + 2], sv[o + 3], sv[o + 4], sv[o + 5], sv[o + 6], sv[o + 7]];
    }
    function emitPoly(p) {
      if (p.length < 3 || polyArea(p) < 1e-7) return true;
      var base = (outV.length / 8) | 0;
      if (base + p.length > 65535) return false;
      for (var i = 0; i < p.length; i++) {
        var v = p[i];
        outV.push(v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]);
      }
      for (var k = 1; k + 1 < p.length; k++) {
        outI.push(base, base + k, base + k + 1);
      }
      return true;
    }

    for (var t = 0; t + 2 < si.length; t += 3) {
      var i0 = si[t], i1 = si[t + 1], i2 = si[t + 2];
      if (i0 >= nv || i1 >= nv || i2 >= nv) continue;
      var tri = [getVert(i0), getVert(i1), getVert(i2)];
      var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
      for (var vi = 0; vi < 3; vi++) {
        var v = tri[vi];
        if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
        if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
        if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
      }
      var front = Math.abs(minZ - FRONT_Z) < eps && Math.abs(maxZ - FRONT_Z) < eps;
      var sideX = !front && maxZ > FRONT_Z - eps && (maxX - minX) < eps;
      var sideY = !front && maxZ > FRONT_Z - eps && (maxY - minY) < eps;

      var c0 = Math.max(0, Math.min(RoomGrid.kCols - 1, Math.floor(RoomGrid.xToCol(minX) + 1e-3)));
      var c1 = Math.max(c0, Math.min(RoomGrid.kCols - 1, Math.ceil(RoomGrid.xToCol(maxX) - 1e-3) - 1));
      var r0 = Math.max(0, Math.min(RoomGrid.kRows - 1, Math.floor(RoomGrid.yToRow(maxY) + 1e-3)));
      var r1 = Math.max(r0, Math.min(RoomGrid.kRows - 1, Math.ceil(RoomGrid.yToRow(minY) - 1e-3) - 1));

      var ca = sideX ? 0 : c0, cb = sideX ? 0 : c1;
      var ra = sideY ? 0 : r0, rb = sideY ? 0 : r1;
      var ownerOf = function (c, r) {
        var oc = c, orow = r;
        if (sideX) {
          var bx = Math.round(RoomGrid.xToCol(minX));
          oc = (baseWallFn(bx - 1, r) && !baseWallFn(bx, r)) ? (bx - 1) : bx;
        } else if (sideY) {
          var by = Math.round(RoomGrid.yToRow(minY));
          orow = (baseWallFn(c, by - 1) && !baseWallFn(c, by)) ? (by - 1) : by;
        }
        return [oc, orow];
      };

      var touches = false;
      if (front || sideX || sideY) {
        for (var rr = ra; rr <= rb && !touches; rr++) {
          for (var cc = ca; cc <= cb && !touches; cc++) {
            var ow = ownerOf(cc, rr);
            if (removedFn(ow[0], ow[1])) touches = true;
          }
        }
      }
      if (!touches) {
        emitPoly(tri);
        continue;
      }

      for (var c = ca; c <= cb; c++) {
        var colPoly = tri;
        if (!sideX) {
          colPoly = clipPoly(colPoly, 0, RoomGrid.colToX(c), true);
          colPoly = clipPoly(colPoly, 0, RoomGrid.colToX(c + 1), false);
        }
        for (var r = ra; r <= rb; r++) {
          var piece = colPoly;
          if (!sideY) {
            piece = clipPoly(piece, 1, RoomGrid.rowToY(r), false);
            piece = clipPoly(piece, 1, RoomGrid.rowToY(r + 1), true);
          }
          var ow2 = ownerOf(c, r);
          if (!removedFn(ow2[0], ow2[1])) {
            if (!emitPoly(piece)) {
              return { vertices: new Float32Array(outV), indices: new Uint16Array(outI) };
            }
          }
        }
      }
    }
    return { vertices: new Float32Array(outV), indices: new Uint16Array(outI) };
  }

  function buildShellEdit(room, cells) {
    function wallIn(grid, c, r) {
      if (c < 0 || c >= RoomGrid.kCols || r < 0 || r >= RoomGrid.kRows) return true;
      return grid[r * RoomGrid.kCols + c] === "W";
    }
    var baseWall = function (c, r) { return wallIn(room.cells, c, r); };
    var removed = function (c, r) { return wallIn(room.cells, c, r) && !wallIn(cells, c, r); };
    var geom = cutMesh(room.geometry, baseWall, removed);
    var lm = cutMesh(room.lightmapMesh, baseWall, removed);

    var addV = [], addI = [];
    var uvScale = 1.25;
    function wall(c, r) { return wallIn(cells, c, r); }
    function baked(c, r) { return wallIn(room.cells, c, r); }
    function needSide(c, r, nc, nr) { return !wall(nc, nr) && !(baked(c, r) && !baked(nc, nr)); }
    function quad(a, b, c, d) {
      var base = (addV.length / 8) | 0;
      if (base + 4 > 65535) return;
      var arr = [a, b, c, d];
      for (var i = 0; i < 4; i++) {
        addV.push(arr[i][0], arr[i][1], arr[i][2], 0, 0, 1, arr[i][3], arr[i][4]);
      }
      addI.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    for (var r = 0; r < RoomGrid.kRows; r++) {
      for (var c = 0; c < RoomGrid.kCols; c++) {
        if (!wall(c, r)) continue;
        var x0 = RoomGrid.colToX(c), x1 = RoomGrid.colToX(c + 1);
        var y0 = RoomGrid.rowToY(r), y1 = RoomGrid.rowToY(r + 1);
        var u0 = (x0 + 2.0) * uvScale, u1 = (x1 + 2.0) * uvScale;
        var v0 = (1.45 - y0) * uvScale, v1 = (1.45 - y1) * uvScale;
        var vz = FRONT_Z * uvScale;
        if (!baked(c, r)) quad([x0, y0, FRONT_Z, u0, v0], [x1, y0, FRONT_Z, u1, v0], [x1, y1, FRONT_Z, u1, v1], [x0, y1, FRONT_Z, u0, v1]);
        if (needSide(c, r, c - 1, r)) quad([x0, y0, 0, v0, 0], [x0, y0, FRONT_Z, v0, vz], [x0, y1, FRONT_Z, v1, vz], [x0, y1, 0, v1, 0]);
        if (needSide(c, r, c + 1, r)) quad([x1, y0, 0, v0, 0], [x1, y0, FRONT_Z, v0, vz], [x1, y1, FRONT_Z, v1, vz], [x1, y1, 0, v1, 0]);
        if (needSide(c, r, c, r - 1)) quad([x0, y0, 0, u0, 0], [x1, y0, 0, u1, 0], [x1, y0, FRONT_Z, u1, vz], [x0, y0, FRONT_Z, u0, vz]);
        if (needSide(c, r, c, r + 1)) quad([x0, y1, 0, u0, 0], [x1, y1, 0, u1, 0], [x1, y1, FRONT_Z, u1, vz], [x0, y1, FRONT_Z, u0, vz]);
      }
    }

    return {
      geometry: geom,
      lightmapMesh: lm,
      added: { vertices: new Float32Array(addV), indices: new Uint16Array(addI) }
    };
  }

  return {
    FRONT_Z: FRONT_Z,
    LIGHTMAP_SIZE: LIGHTMAP_SIZE,
    RoomGrid: RoomGrid,
    RMat4: RMat4,
    emptyMesh: emptyMesh,
    isMeshEmpty: isMeshEmpty,
    createEmptyRoom: createEmptyRoom,
    parseRoomFile: parseRoomFile,
    writeRoomFile: writeRoomFile,
    roomRows: roomRows,
    itemPosToWorld: itemPosToWorld,
    worldToItemPos: worldToItemPos,
    itemMatrix: itemMatrix,
    createEmptyRoomSource: createEmptyRoomSource,
    parseRoomSource: parseRoomSource,
    writeRoomSource: writeRoomSource,
    sourceCells: sourceCells,
    toRoomDecor: toRoomDecor,
    importFromRoom: importFromRoom,
    packQuads: packQuads,
    buildLightmapMesh: buildLightmapMesh,
    quadsFromLightmapMesh: quadsFromLightmapMesh,
    applyLightmapDelta: applyLightmapDelta,
    bakeLightmapPreview: bakeLightmapPreview,
    bakeLightmapSync: bakeLightmapSync,
    bakeLightmapAsync: bakeLightmapAsync,
    buildRoomShell: buildRoomShell,
    shellToRoom: shellToRoom,
    SceneWorld: SceneWorld,
    buildRoomScene: buildRoomScene,
    buildShellEdit: buildShellEdit
  };
});
