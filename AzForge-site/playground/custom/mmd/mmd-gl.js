/* AzForge Studio — WebGL 2.0 / 1.0 3D Model Renderer, Picking & Transform Gizmo */
(function (win) {
  "use strict";

  var MODEL_VS = [
    "attribute vec3 aPosA;",
    "attribute vec3 aNrmA;",
    "attribute vec2 aUvA;",
    "attribute vec3 aPosB;",
    "attribute vec3 aNrmB;",
    "attribute vec4 aColor;",
    "uniform mat4 uMvp;",
    "uniform mat4 uModelView;",
    "uniform float uLerp;",
    "uniform float uFlipV;",
    "varying vec3 vNrmView;",
    "varying vec3 vNrmObj;",
    "varying vec2 vUv;",
    "varying vec4 vCol;",
    "void main() {",
    "  vec3 pos = mix(aPosA, aPosB, uLerp);",
    "  vec3 nrm = mix(aNrmA, aNrmB, uLerp);",
    "  gl_Position = uMvp * vec4(pos, 1.0);",
    "  vNrmView = (uModelView * vec4(nrm, 0.0)).xyz;",
    "  vNrmObj = nrm;",
    "  vUv = vec2(aUvA.x, mix(aUvA.y, 1.0 - aUvA.y, uFlipV));",
    "  vCol = aColor;",
    "}"
  ].join("\n");

  var MODEL_FS = [
    "precision mediump float;",
    "varying vec3 vNrmView;",
    "varying vec3 vNrmObj;",
    "varying vec2 vUv;",
    "varying vec4 vCol;",
    "uniform sampler2D uTex;",
    "uniform float uHasTex;",
    "uniform float uMode;",      // 0=textured, 1=solid, 2=normals, 3=uv, 4=ghost
    "uniform float uUnlit;",
    "uniform float uAlphaCut;",
    "uniform vec4 uTint;",
    "uniform vec3 uGhostColor;",
    "uniform float uGhostAlpha;",
    "void main() {",
    "  vec3 nv = vNrmView;",
    "  float nl = length(nv);",
    "  nv = nl > 1e-4 ? (nv / nl) : vec3(0.0, 0.0, 1.0);",
    "  if (!gl_FrontFacing) nv = -nv;",
    "",
    "  if (uMode > 3.5) {",
    "    float rim = 1.0 - abs(nv.z);",
    "    float a = uGhostAlpha * (0.45 + 0.55 * rim);",
    "    gl_FragColor = vec4(uGhostColor * (0.7 + 0.4 * max(nv.y, 0.0)), a);",
    "    return;",
    "  }",
    "",
    "  if (uMode > 1.5 && uMode < 2.5) {",
    "    vec3 no = vNrmObj;",
    "    float nol = length(no);",
    "    no = nol > 1e-4 ? (no / nol) : vec3(0.0, 1.0, 0.0);",
    "    gl_FragColor = vec4(no * 0.5 + 0.5, 1.0);",
    "    return;",
    "  }",
    "",
    "  vec3 keyDir = normalize(vec3(0.55, 0.72, 0.65));",
    "  vec3 fillDir = normalize(vec3(-0.65, 0.25, -0.35));",
    "  float ndlKey = max(dot(nv, keyDir), 0.0);",
    "  float ndlFill = max(dot(nv, fillDir), 0.0);",
    "  float hemi = 0.5 + 0.5 * nv.y;",
    "  vec3 lighting = mix(vec3(0.28, 0.31, 0.38), vec3(0.42, 0.45, 0.52), hemi)",
    "                + vec3(0.72, 0.70, 0.66) * ndlKey",
    "                + vec3(0.18, 0.24, 0.34) * ndlFill;",
    "",
    "  vec4 baseCol = vec4(0.76, 0.80, 0.86, 1.0);",
    "  if (uMode > 2.5) {",
    "    vec2 cell = floor(vUv * 16.0);",
    "    float chk = mod(cell.x + cell.y, 2.0);",
    "    vec3 ca = vec3(0.18, 0.24, 0.34);",
    "    vec3 cb = vec3(0.84, 0.89, 0.96);",
    "    vec3 tintUv = vec3(0.72 + 0.28 * fract(vUv.x), 0.72 + 0.28 * fract(vUv.y), 0.92);",
    "    baseCol = vec4(mix(ca, cb, chk) * tintUv, 1.0);",
    "  } else if (uMode < 0.5) {",
    "    vec4 texCol = uHasTex > 0.5 ? texture2D(uTex, vUv) : vec4(0.78, 0.82, 0.88, 1.0);",
    "    baseCol = texCol * vCol * uTint;",
    "  } else {",
    "    baseCol = vec4(vec3(0.76, 0.80, 0.86) * vCol.rgb * uTint.rgb, uTint.a * vCol.a);",
    "  }",
    "",
    "  if (uAlphaCut > 0.5 && baseCol.a < 0.45) discard;",
    "  vec3 finalRgb = uUnlit > 0.5 ? baseCol.rgb : (baseCol.rgb * min(lighting, vec3(1.22)));",
    "  gl_FragColor = vec4(finalRgb, baseCol.a);",
    "}"
  ].join("\n");

  var LINE_VS = [
    "attribute vec3 aPos;",
    "attribute vec3 aCol;",
    "uniform mat4 uMvp;",
    "varying vec3 vCol;",
    "void main() {",
    "  gl_Position = uMvp * vec4(aPos, 1.0);",
    "  vCol = aCol;",
    "}"
  ].join("\n");

  var LINE_FS = [
    "precision mediump float;",
    "varying vec3 vCol;",
    "uniform float uAlpha;",
    "void main() {",
    "  gl_FragColor = vec4(vCol, uAlpha);",
    "}"
  ].join("\n");

  var POINT_VS = [
    "attribute vec3 aPos;",
    "attribute vec3 aCol;",
    "uniform mat4 uMvp;",
    "uniform float uPointSize;",
    "varying vec3 vCol;",
    "void main() {",
    "  gl_Position = uMvp * vec4(aPos, 1.0);",
    "  gl_PointSize = uPointSize;",
    "  vCol = aCol;",
    "}"
  ].join("\n");

  var POINT_FS = [
    "precision mediump float;",
    "varying vec3 vCol;",
    "uniform float uAlpha;",
    "void main() {",
    "  vec2 d = gl_PointCoord - vec2(0.5);",
    "  float r2 = dot(d, d);",
    "  if (r2 > 0.25) discard;",
    "  float edge = r2 > 0.14 ? 0.35 : 1.0;",
    "  gl_FragColor = vec4(vCol * edge, uAlpha);",
    "}"
  ].join("\n");

  /* ---------- Minimal Column-Major Mat4 Helpers ---------- */
  function mat4Identity() {
    var m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  }

  function mat4Mul(a, b) {
    var out = new Float32Array(16);
    for (var c = 0; c < 4; c++) {
      var b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      out[c * 4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
      out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
      out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return out;
  }

  function mat4Invert(m) {
    var inv = new Float32Array(16);
    var a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
    var a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
    var a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
    var a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
    var b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
    var b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
    var b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
    var b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
    var det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (!det) return null;
    det = 1 / det;
    inv[0]  = (a11 * b11 - a12 * b10 + a13 * b09) * det;
    inv[1]  = (a02 * b10 - a01 * b11 - a03 * b09) * det;
    inv[2]  = (a31 * b05 - a32 * b04 + a33 * b03) * det;
    inv[3]  = (a22 * b04 - a21 * b05 - a23 * b03) * det;
    inv[4]  = (a12 * b08 - a10 * b11 - a13 * b07) * det;
    inv[5]  = (a00 * b11 - a02 * b08 + a03 * b07) * det;
    inv[6]  = (a32 * b02 - a30 * b05 - a33 * b01) * det;
    inv[7]  = (a20 * b05 - a22 * b02 + a23 * b01) * det;
    inv[8]  = (a10 * b10 - a11 * b08 + a13 * b06) * det;
    inv[9]  = (a01 * b08 - a00 * b10 - a03 * b06) * det;
    inv[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
    inv[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
    inv[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
    inv[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
    inv[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
    inv[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
    return inv;
  }

  function mat4TransformVec4(m, x, y, z, w) {
    return [
      m[0] * x + m[4] * y + m[8]  * z + m[12] * w,
      m[1] * x + m[5] * y + m[9]  * z + m[13] * w,
      m[2] * x + m[6] * y + m[10] * z + m[14] * w,
      m[3] * x + m[7] * y + m[11] * z + m[15] * w
    ];
  }

  function mat4Perspective(fovRad, aspect, near, far) {
    var f = 1 / Math.tan(fovRad * 0.5);
    var nf = 1 / (near - far);
    var m = new Float32Array(16);
    m[0] = f / Math.max(aspect, 1e-4);
    m[5] = f;
    m[10] = (far + near) * nf;
    m[11] = -1;
    m[14] = 2 * far * near * nf;
    return m;
  }

  function mat4LookAt(eye, target, up) {
    var zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    var zl = Math.sqrt(zx * zx + zy * zy + zz * zz) || 1;
    zx /= zl; zy /= zl; zz /= zl;
    var xx = up[1] * zz - up[2] * zy;
    var xy = up[2] * zx - up[0] * zz;
    var xz = up[0] * zy - up[1] * zx;
    var xl = Math.sqrt(xx * xx + xy * xy + xz * xz) || 1;
    xx /= xl; xy /= xl; xz /= xl;
    var yx = zy * xz - zz * xy;
    var yy = zz * xx - zx * xz;
    var yz = zx * xy - zy * xx;
    var m = new Float32Array(16);
    m[0] = xx; m[4] = xy; m[8]  = xz; m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    m[1] = yx; m[5] = yy; m[9]  = yz; m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    m[2] = zx; m[6] = zy; m[10] = zz; m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    m[15] = 1;
    return m;
  }

  function mat4RotX(rad) {
    var c = Math.cos(rad), s = Math.sin(rad);
    var m = mat4Identity();
    m[5] = c; m[6] = s; m[9] = -s; m[10] = c;
    return m;
  }

  function isPot(n) { return n > 0 && (n & (n - 1)) === 0; }

  function compileShader(gl, type, src) {
    var sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      var err = gl.getShaderInfoLog(sh) || "Shader compile error";
      gl.deleteShader(sh);
      throw new Error(err);
    }
    return sh;
  }

  function createProgram(gl, vsSrc, fsSrc) {
    var vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
    var fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    var p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      var err = gl.getProgramInfoLog(p) || "Program link error";
      gl.deleteProgram(p);
      throw new Error(err);
    }
    return p;
  }

  function pushBoxLines(out, mn, mx, r, g, b) {
    var x0 = mn[0], y0 = mn[1], z0 = mn[2];
    var x1 = mx[0], y1 = mx[1], z1 = mx[2];
    var segs = [
      x0,y0,z0, x1,y0,z0,  x1,y0,z0, x1,y0,z1,  x1,y0,z1, x0,y0,z1,  x0,y0,z1, x0,y0,z0,
      x0,y1,z0, x1,y1,z0,  x1,y1,z0, x1,y1,z1,  x1,y1,z1, x0,y1,z1,  x0,y1,z1, x0,y1,z0,
      x0,y0,z0, x0,y1,z0,  x1,y0,z0, x1,y1,z0,  x1,y0,z1, x1,y1,z1,  x0,y0,z1, x0,y1,z1
    ];
    for (var i = 0; i < segs.length; i += 3) {
      out.push(segs[i], segs[i + 1], segs[i + 2], r, g, b);
    }
  }

  function distPointSeg2D(px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay;
    var l2 = dx * dx + dy * dy;
    var t = l2 > 1e-6 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
    var cx = ax + dx * t, cy = ay + dy * t;
    return Math.hypot(px - cx, py - cy);
  }

  function niceStep(span) {
    var raw = Math.max(span / 10, 1e-4);
    var p10 = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var f = raw / p10;
    if (f < 1.5) return p10;
    if (f < 3.5) return 2 * p10;
    if (f < 7.5) return 5 * p10;
    return 10 * p10;
  }

  function createRenderer(canvas) {
    var isWebGL2 = false;
    var attrs = { alpha: false, antialias: true, depth: true, stencil: false, preserveDrawingBuffer: false };
    var gl = canvas.getContext("webgl2", attrs);
    if (gl) {
      isWebGL2 = true;
    } else {
      gl = canvas.getContext("webgl", attrs) || canvas.getContext("experimental-webgl", attrs);
    }
    if (!gl) return null;

    var extU32 = isWebGL2 ? true : !!gl.getExtension("OES_element_index_uint");

    var progModel = createProgram(gl, MODEL_VS, MODEL_FS);
    var progLine = createProgram(gl, LINE_VS, LINE_FS);
    var progPoint = createProgram(gl, POINT_VS, POINT_FS);

    var mLoc = {
      aPosA: gl.getAttribLocation(progModel, "aPosA"),
      aNrmA: gl.getAttribLocation(progModel, "aNrmA"),
      aUvA: gl.getAttribLocation(progModel, "aUvA"),
      aPosB: gl.getAttribLocation(progModel, "aPosB"),
      aNrmB: gl.getAttribLocation(progModel, "aNrmB"),
      aColor: gl.getAttribLocation(progModel, "aColor"),
      uMvp: gl.getUniformLocation(progModel, "uMvp"),
      uModelView: gl.getUniformLocation(progModel, "uModelView"),
      uLerp: gl.getUniformLocation(progModel, "uLerp"),
      uFlipV: gl.getUniformLocation(progModel, "uFlipV"),
      uTex: gl.getUniformLocation(progModel, "uTex"),
      uHasTex: gl.getUniformLocation(progModel, "uHasTex"),
      uMode: gl.getUniformLocation(progModel, "uMode"),
      uUnlit: gl.getUniformLocation(progModel, "uUnlit"),
      uAlphaCut: gl.getUniformLocation(progModel, "uAlphaCut"),
      uTint: gl.getUniformLocation(progModel, "uTint"),
      uGhostColor: gl.getUniformLocation(progModel, "uGhostColor"),
      uGhostAlpha: gl.getUniformLocation(progModel, "uGhostAlpha")
    };

    var lLoc = {
      aPos: gl.getAttribLocation(progLine, "aPos"),
      aCol: gl.getAttribLocation(progLine, "aCol"),
      uMvp: gl.getUniformLocation(progLine, "uMvp"),
      uAlpha: gl.getUniformLocation(progLine, "uAlpha")
    };

    var pLoc = {
      aPos: gl.getAttribLocation(progPoint, "aPos"),
      aCol: gl.getAttribLocation(progPoint, "aCol"),
      uMvp: gl.getUniformLocation(progPoint, "uMvp"),
      uPointSize: gl.getUniformLocation(progPoint, "uPointSize"),
      uAlpha: gl.getUniformLocation(progPoint, "uAlpha")
    };

    var vboA = gl.createBuffer();
    var vboB = gl.createBuffer();
    var vboGhost = gl.createBuffer();
    var vboCol = gl.createBuffer();
    var ibo = gl.createBuffer();
    var iboWire = gl.createBuffer();
    var vboGrid = gl.createBuffer();
    var vboAxes = gl.createBuffer();
    var vboOverlay = gl.createBuffer();
    var vboGizmo = gl.createBuffer();
    var vboPoints = gl.createBuffer();

    var gridVertCount = 0;
    var axesVertCount = 0;

    var whiteTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, whiteTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    var mainTex = null;
    var mainTexInfo = null;
    var matTextures = Object.create(null);

    var model = null;
    var uploadedFrameA = -1;
    var uploadedFrameB = -1;
    var uploadedIdxFrame = -1;
    var uploadedIdxMaskKey = "";
    var drawBatches = [];
    var iboIsU32 = false;
    var wireCount = 0;
    var wireIsU32 = false;
    var wireCacheKey = "";
    var hasColors = false;
    var disposed = false;

    var opts = {
      mode: "textured",
      wireframe: false,
      grid: true,
      axes: true,
      twoSided: true,
      flipV: false,
      alphaCut: false,
      nearest: false,
      showBBox: false,
      showAnimBBox: true,
      showColl: true,
      showPoints: true,
      onion: false,
      onionRange: 2,
      zUp: false,
      visibleParts: null,
      animBBox: null,
      lightTheme: false,
      // Edit overlays
      editMode: false,
      selectKind: "parts", // parts | verts
      selectedVerts: null, // array of vertex indices
      gizmoMode: "move",   // move | rotate | scale
      gizmoCenter: null,   // [x, y, z] in object space
      gizmoHoverAxis: -1,
      gizmoActiveAxis: -1
    };

    var cam = {
      yaw: Math.PI + 0.54,
      pitch: 0.24,
      dist: 1.0,
      target: [0, 0, 0],
      radius: 0.5
    };

    function getModelMatrix() {
      return opts.zUp ? mat4RotX(-Math.PI * 0.5) : mat4Identity();
    }

    function transformPoint(pt) {
      if (!opts.zUp) return [pt[0], pt[1], pt[2]];
      return [pt[0], pt[2], -pt[1]];
    }

    function getWorldBounds() {
      if (!model || !model.bounds || !model.bounds.valid) {
        return { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5], center: [0, 0.5, 0], radius: 0.85 };
      }
      var mn = model.bounds.min, mx = model.bounds.max;
      var corners = [
        [mn[0],mn[1],mn[2]], [mx[0],mn[1],mn[2]], [mn[0],mx[1],mn[2]], [mx[0],mx[1],mn[2]],
        [mn[0],mn[1],mx[2]], [mx[0],mn[1],mx[2]], [mn[0],mx[1],mx[2]], [mx[0],mx[1],mx[2]]
      ];
      var wmn = [Infinity, Infinity, Infinity], wmx = [-Infinity, -Infinity, -Infinity];
      for (var i = 0; i < 8; i++) {
        var p = transformPoint(corners[i]);
        for (var k = 0; k < 3; k++) {
          if (p[k] < wmn[k]) wmn[k] = p[k];
          if (p[k] > wmx[k]) wmx[k] = p[k];
        }
      }
      var cx = (wmn[0] + wmx[0]) * 0.5;
      var cy = (wmn[1] + wmx[1]) * 0.5;
      var cz = (wmn[2] + wmx[2]) * 0.5;
      var dx = wmx[0] - wmn[0], dy = wmx[1] - wmn[1], dz = wmx[2] - wmn[2];
      var r = Math.max(Math.sqrt(dx * dx + dy * dy + dz * dz) * 0.5, 1e-3);
      return { min: wmn, max: wmx, center: [cx, cy, cz], radius: r };
    }

    function rebuildGridAndAxes() {
      var wb = getWorldBounds();
      var r = wb.radius;
      var half = r * 2.2;
      var step = niceStep(half * 2);
      var count = Math.min(28, Math.max(4, Math.ceil(half / step)));
      var extent = count * step;
      var floorY = wb.min[1];

      var light = opts.lightTheme;
      var maj = light ? [0.58, 0.64, 0.72] : [0.24, 0.31, 0.42];
      var min = light ? [0.76, 0.80, 0.86] : [0.14, 0.19, 0.27];

      var g = [];
      for (var i = -count; i <= count; i++) {
        var pos = i * step;
        var col = (i === 0 || i % 5 === 0) ? maj : min;
        g.push(-extent, floorY, pos, col[0], col[1], col[2], extent, floorY, pos, col[0], col[1], col[2]);
        g.push(pos, floorY, -extent, col[0], col[1], col[2], pos, floorY, extent, col[0], col[1], col[2]);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, vboGrid);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(g), gl.STATIC_DRAW);
      gridVertCount = g.length / 6;

      var axLen = Math.max(r * 0.9, step * 2);
      var ax = [
        0, floorY, 0, 0.96, 0.30, 0.36,   axLen, floorY, 0, 0.96, 0.30, 0.36,
        0, floorY, 0, 0.25, 0.86, 0.48,   0, floorY + axLen, 0, 0.25, 0.86, 0.48,
        0, floorY, 0, 0.28, 0.68, 0.98,   0, floorY, axLen, 0.28, 0.68, 0.98
      ];
      gl.bindBuffer(gl.ARRAY_BUFFER, vboAxes);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(ax), gl.STATIC_DRAW);
      axesVertCount = 6;
    }

    function fitCamera(preset) {
      var wb = getWorldBounds();
      cam.target = wb.center.slice();
      cam.radius = wb.radius;
      cam.dist = wb.radius * 2.25;
      // Azangara .mmd models face -Z; .azm respects HEAD.forwardAxis
      var baseYaw = (model && model.format === "azm" && model.forwardAxis === 4) ? 0 : Math.PI;
      if (preset === "front") { cam.yaw = baseYaw; cam.pitch = 0.08; }
      else if (preset === "back") { cam.yaw = baseYaw + Math.PI; cam.pitch = 0.08; }
      else if (preset === "left") { cam.yaw = baseYaw - Math.PI * 0.5; cam.pitch = 0.08; }
      else if (preset === "right") { cam.yaw = baseYaw + Math.PI * 0.5; cam.pitch = 0.08; }
      else if (preset === "top") { cam.yaw = baseYaw; cam.pitch = 1.48; }
      else if (preset === "iso" || preset === undefined) { cam.yaw = baseYaw + 0.54; cam.pitch = 0.24; }
    }

    function getCameraMatrices() {
      var rect = canvas.getBoundingClientRect();
      var cssW = Math.max(1, rect.width || canvas.width || 1);
      var cssH = Math.max(1, rect.height || canvas.height || 1);
      var w = canvas.width || Math.round(cssW);
      var h = canvas.height || Math.round(cssH);
      var r = cam.radius || 0.5;
      var cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
      var sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw);
      var eye = [
        cam.target[0] + cam.dist * cp * sy,
        cam.target[1] + cam.dist * sp,
        cam.target[2] + cam.dist * cp * cy
      ];
      var near = Math.max(Math.min(cam.dist * 0.005, r * 0.01), 1e-4);
      var far = Math.max(cam.dist + r * 40, r * 120, 20);
      var proj = mat4Perspective(42 * Math.PI / 180, w / h, near, far);
      var view = mat4LookAt(eye, cam.target, [0, 1, 0]);
      var vp = mat4Mul(proj, view);
      var mMat = getModelMatrix();
      var mv = mat4Mul(view, mMat);
      var mvp = mat4Mul(proj, mv);
      return { proj: proj, view: view, vp: vp, mMat: mMat, mv: mv, mvp: mvp, eye: eye, w: w, h: h, cssW: cssW, cssH: cssH };
    }

    function projectPoint(objPos, mats) {
      var m = mats || getCameraMatrices();
      var clip = mat4TransformVec4(m.mvp, objPos[0], objPos[1], objPos[2], 1);
      if (Math.abs(clip[3]) < 1e-6 || clip[3] < 0) return { x: -9999, y: -9999, depth: 999, visible: false };
      var ndcX = clip[0] / clip[3];
      var ndcY = clip[1] / clip[3];
      var ndcZ = clip[2] / clip[3];
      return {
        x: (ndcX * 0.5 + 0.5) * m.cssW,
        y: (0.5 - ndcY * 0.5) * m.cssH,
        depth: ndcZ,
        visible: ndcZ >= -1 && ndcZ <= 1
      };
    }

    function unprojectRay(cssX, cssY) {
      var m = getCameraMatrices();
      var inv = mat4Invert(m.mvp);
      if (!inv) return null;
      var nx = (cssX / m.cssW) * 2 - 1;
      var ny = 1 - (cssY / m.cssH) * 2;
      var p0 = mat4TransformVec4(inv, nx, ny, -1, 1);
      var p1 = mat4TransformVec4(inv, nx, ny, 1, 1);
      if (Math.abs(p0[3]) < 1e-8 || Math.abs(p1[3]) < 1e-8) return null;
      var ox = p0[0] / p0[3], oy = p0[1] / p0[3], oz = p0[2] / p0[3];
      var dx = p1[0] / p1[3] - ox, dy = p1[1] / p1[3] - oy, dz = p1[2] / p1[3] - oz;
      var dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      return { origin: [ox, oy, oz], dir: [dx / dl, dy / dl, dz / dl] };
    }

    function gizmoLength() {
      return Math.max(cam.dist * 0.165, (cam.radius || 0.5) * 0.18, 0.012);
    }

    function pickGizmoAxis(cssX, cssY, centerObj, mode) {
      if (!centerObj) return -1;
      var m = getCameraMatrices();
      var len = gizmoLength();
      var bestAxis = -1;
      var bestDist = 13;

      if (mode === "rotate") {
        var r = len * 0.85;
        var segs = 28;
        for (var axis = 0; axis < 3; axis++) {
          var prev = null;
          for (var s = 0; s <= segs; s++) {
            var a = (s / segs) * Math.PI * 2;
            var ca = Math.cos(a) * r, sa = Math.sin(a) * r;
            var pt = axis === 0 ? [centerObj[0], centerObj[1] + ca, centerObj[2] + sa]
              : axis === 1 ? [centerObj[0] + ca, centerObj[1], centerObj[2] + sa]
              : [centerObj[0] + ca, centerObj[1] + sa, centerObj[2]];
            var p2 = projectPoint(pt, m);
            if (prev && p2.visible && prev.visible) {
              var d = distPointSeg2D(cssX, cssY, prev.x, prev.y, p2.x, p2.y);
              if (d < bestDist) { bestDist = d; bestAxis = axis; }
            }
            prev = p2;
          }
        }
        return bestAxis;
      }

      var c2 = projectPoint(centerObj, m);
      if (!c2.visible) return -1;
      var axes = [[len, 0, 0], [0, len, 0], [0, 0, len]];
      for (var i = 0; i < 3; i++) {
        var tip = [centerObj[0] + axes[i][0], centerObj[1] + axes[i][1], centerObj[2] + axes[i][2]];
        var t2 = projectPoint(tip, m);
        if (!t2.visible) continue;
        var d2 = distPointSeg2D(cssX, cssY, c2.x, c2.y, t2.x, t2.y);
        if (d2 < bestDist) { bestDist = d2; bestAxis = i; }
      }
      return bestAxis;
    }

    function getAxisScreenMetrics(centerObj, axisIdx) {
      var m = getCameraMatrices();
      var len = gizmoLength();
      var c2 = projectPoint(centerObj, m);
      var tip = [
        centerObj[0] + (axisIdx === 0 ? len : 0),
        centerObj[1] + (axisIdx === 1 ? len : 0),
        centerObj[2] + (axisIdx === 2 ? len : 0)
      ];
      var t2 = projectPoint(tip, m);
      var dx = t2.x - c2.x, dy = t2.y - c2.y;
      var pxLen = Math.hypot(dx, dy);
      if (pxLen < 2) return { ux: 1, uy: 0, unitsPerPx: len / 60 };
      return { ux: dx / pxLen, uy: dy / pxLen, unitsPerPx: len / pxLen };
    }

    function buildHiddenVertMask(visibleParts) {
      if (!model || !visibleParts || !model.parts || !model.parts.length) return null;
      var anyHidden = false;
      for (var p = 0; p < visibleParts.length; p++) if (visibleParts[p] === false) { anyHidden = true; break; }
      if (!anyHidden) return null;
      var hidden = new Uint8Array(model.numVerts);
      for (var i = 0; i < model.parts.length; i++) {
        if (visibleParts[i] !== false) continue;
        var pv = model.parts[i].verts;
        if (pv) for (var k = 0; k < pv.length; k++) if (pv[k] < hidden.length) hidden[pv[k]] = 1;
      }
      return hidden;
    }

    function pickVertex(cssX, cssY, frameIdx, visibleParts) {
      if (!model || !model.frames.length) return -1;
      var fIdx = Math.max(0, Math.min(model.frames.length - 1, frameIdx | 0));
      var verts = model.frames[fIdx].verts;
      var nv = model.numVerts;
      var m = getCameraMatrices();
      var hidden = buildHiddenVertMask(visibleParts);
      // Prefer frontmost (smallest NDC depth) vertex within tight 10px radius; fall back to 14px
      var nearBest = -1, nearDepth = 2, nearDist = 11;
      var farBest = -1, farDepth = 2, farDist = 15;
      for (var i = 0; i < nv; i++) {
        if (hidden && hidden[i]) continue;
        var o = i * 8;
        var p = projectPoint([verts[o], verts[o + 1], verts[o + 2]], m);
        if (!p.visible) continue;
        var d = Math.hypot(p.x - cssX, p.y - cssY);
        if (d <= 10) {
          if (p.depth < nearDepth - 0.002 || (Math.abs(p.depth - nearDepth) <= 0.002 && d < nearDist)) {
            nearBest = i; nearDepth = p.depth; nearDist = d;
          }
        } else if (d <= 14) {
          if (p.depth < farDepth - 0.002 || (Math.abs(p.depth - farDepth) <= 0.002 && d < farDist)) {
            farBest = i; farDepth = p.depth; farDist = d;
          }
        }
      }
      return nearBest >= 0 ? nearBest : farBest;
    }

    function pickTriangle(cssX, cssY, frameIdx, visibleParts) {
      if (!model || !model.frames.length) return null;
      var ray = unprojectRay(cssX, cssY);
      if (!ray) return null;
      var fIdx = Math.max(0, Math.min(model.frames.length - 1, frameIdx | 0));
      var fr = model.frames[fIdx];
      var verts = fr.verts;
      var ox = ray.origin[0], oy = ray.origin[1], oz = ray.origin[2];
      var dx = ray.dir[0], dy = ray.dir[1], dz = ray.dir[2];

      var bestT = Infinity;
      var bestHit = null;

      function testTri(ia, ib, ic, triIdx, partIdx) {
        var oa = ia * 8, ob = ib * 8, oc = ic * 8;
        var ax = verts[oa], ay = verts[oa + 1], az = verts[oa + 2];
        var e1x = verts[ob] - ax, e1y = verts[ob + 1] - ay, e1z = verts[ob + 2] - az;
        var e2x = verts[oc] - ax, e2y = verts[oc + 1] - ay, e2z = verts[oc + 2] - az;
        var hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
        var det = e1x * hx + e1y * hy + e1z * hz;
        if (Math.abs(det) < 1e-8) return;
        var invDet = 1 / det;
        var sx = ox - ax, sy = oy - ay, sz = oz - az;
        var u = (sx * hx + sy * hy + sz * hz) * invDet;
        if (u < 0 || u > 1) return;
        var qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        var v = (dx * qx + dy * qy + dz * qz) * invDet;
        if (v < 0 || u + v > 1) return;
        var t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
        if (t > 1e-5 && t < bestT) {
          bestT = t;
          bestHit = { triIdx: triIdx, partIdx: partIdx, v0: ia, v1: ib, v2: ic, t: t };
        }
      }

      if (model.parts && model.parts.length && model.sameIndicesAcrossFrames && model.format === "mmd") {
        for (var pi = 0; pi < model.parts.length; pi++) {
          if (visibleParts && visibleParts[pi] === false) continue;
          var pIdx = model.parts[pi].indices;
          for (var t = 0; t + 2 < pIdx.length; t += 3) {
            testTri(pIdx[t], pIdx[t + 1], pIdx[t + 2], t / 3, pi);
          }
        }
      } else {
        var idx = fr.indices;
        for (var t2 = 0; t2 + 2 < idx.length; t2 += 3) {
          testTri(idx[t2], idx[t2 + 1], idx[t2 + 2], t2 / 3, -1);
        }
      }
      return bestHit;
    }

    function applyTexParams(tex, w, h) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      var canMip = isWebGL2 || (isPot(w) && isPot(h));
      var wrap = (isWebGL2 || (isPot(w) && isPot(h))) ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      if (opts.nearest) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      } else {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, canMip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        if (canMip) gl.generateMipmap(gl.TEXTURE_2D);
      }
    }

    function uploadRgbaTexture(existingTex, w, h, rgba) {
      var tex = existingTex || gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      applyTexParams(tex, w, h);
      return tex;
    }

    function setTextureRgba(w, h, rgba) {
      if (disposed) return;
      if (!rgba || !w || !h) {
        if (mainTex) { gl.deleteTexture(mainTex); mainTex = null; }
        mainTexInfo = null;
        return;
      }
      mainTex = uploadRgbaTexture(mainTex, w, h, rgba);
      mainTexInfo = { w: w, h: h };
    }

    function setMaterialTextureRgba(matIdx, w, h, rgba) {
      if (disposed) return;
      var cur = matTextures[matIdx];
      if (!rgba || !w || !h) {
        if (cur && cur.tex) gl.deleteTexture(cur.tex);
        delete matTextures[matIdx];
        return;
      }
      var tex = uploadRgbaTexture(cur ? cur.tex : null, w, h, rgba);
      matTextures[matIdx] = { tex: tex, w: w, h: h };
    }

    function refreshTextureFilters() {
      if (mainTex && mainTexInfo) applyTexParams(mainTex, mainTexInfo.w, mainTexInfo.h);
      var keys = Object.keys(matTextures);
      for (var i = 0; i < keys.length; i++) {
        var mt = matTextures[keys[i]];
        if (mt && mt.tex) applyTexParams(mt.tex, mt.w, mt.h);
      }
    }

    function invalidateGeometry(refitGrid) {
      uploadedFrameA = -1;
      uploadedFrameB = -1;
      uploadedIdxFrame = -1;
      uploadedIdxMaskKey = "";
      wireCacheKey = "";
      if (refitGrid) rebuildGridAndAxes();
    }

    function setModel(nextModel, keepCamera) {
      model = nextModel;
      invalidateGeometry(false);
      drawBatches = [];
      wireCount = 0;
      hasColors = false;

      if (model && model.format === "azm") {
        opts.zUp = (model.upAxis === 4 || model.upAxis === 5);
        if (model.frames[0] && model.frames[0].colors) {
          gl.bindBuffer(gl.ARRAY_BUFFER, vboCol);
          gl.bufferData(gl.ARRAY_BUFFER, model.frames[0].colors, gl.STATIC_DRAW);
          hasColors = true;
        }
      } else {
        opts.zUp = false;
      }
      rebuildGridAndAxes();
      if (!keepCamera) fitCamera("iso");
    }

    function maskKeyOf(vis) {
      if (!vis) return "all";
      var s = "";
      for (var i = 0; i < vis.length; i++) s += vis[i] === false ? "0" : "1";
      return s;
    }

    function ensureIndices(f0) {
      var fr = model.frames[f0];
      if (!fr) return;
      var mk = maskKeyOf(opts.visibleParts);
      var useFrame = model.sameIndicesAcrossFrames ? 0 : f0;
      if (uploadedIdxFrame === useFrame && uploadedIdxMaskKey === mk) return;

      uploadedIdxFrame = useFrame;
      uploadedIdxMaskKey = mk;
      drawBatches = [];
      var vis = opts.visibleParts;
      var collected = [];
      var total = 0;

      if (model.format === "azm" && model.submeshes && model.submeshes.length) {
        for (var si = 0; si < model.submeshes.length; si++) {
          var sm = model.submeshes[si];
          if (vis && vis[sm.part] === false) continue;
          if (!sm.indexCount) continue;
          var sub = fr.indices.subarray(sm.firstIndex, sm.firstIndex + sm.indexCount);
          drawBatches.push({ first: total, count: sub.length, matIdx: sm.material });
          collected.push(sub);
          total += sub.length;
        }
      } else if (vis && model.parts && model.parts.length && model.sameIndicesAcrossFrames) {
        for (var pi = 0; pi < model.parts.length; pi++) {
          if (vis[pi] === false) continue;
          var pa = model.parts[pi].indices;
          collected.push(pa);
          total += pa.length;
        }
        if (total) drawBatches.push({ first: 0, count: total, matIdx: -1 });
      } else {
        collected.push(fr.indices);
        total = fr.indices.length;
        if (total) drawBatches.push({ first: 0, count: total, matIdx: -1 });
      }

      iboIsU32 = (model.numVerts > 65535) && extU32;
      var merged = iboIsU32 ? new Uint32Array(total) : new Uint16Array(total);
      var w = 0;
      for (var c = 0; c < collected.length; c++) {
        merged.set(collected[c], w);
        w += collected[c].length;
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, merged, gl.DYNAMIC_DRAW);

      if (opts.wireframe) buildWireBuffer(merged, useFrame + ":" + mk);
      else wireCacheKey = "";
    }

    function buildWireBuffer(triIndices, key) {
      if (wireCacheKey === key) return;
      wireCacheKey = key;
      var n = Math.floor(triIndices.length / 3);
      wireIsU32 = iboIsU32;
      var lines = wireIsU32 ? new Uint32Array(n * 6) : new Uint16Array(n * 6);
      for (var t = 0; t < n; t++) {
        var a = triIndices[t * 3], b = triIndices[t * 3 + 1], c = triIndices[t * 3 + 2];
        var o = t * 6;
        lines[o] = a; lines[o + 1] = b;
        lines[o + 2] = b; lines[o + 3] = c;
        lines[o + 4] = c; lines[o + 5] = a;
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, iboWire);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, lines, gl.DYNAMIC_DRAW);
      wireCount = lines.length;
    }

    function ensureWireframe(f0) {
      var useFrame = model.sameIndicesAcrossFrames ? 0 : f0;
      var key = useFrame + ":" + maskKeyOf(opts.visibleParts);
      if (wireCacheKey === key) return;
      var fr = model.frames[useFrame];
      if (!fr) return;
      var vis = opts.visibleParts;
      var parts = [];
      var total = 0;
      if (model.format === "azm" && model.submeshes && model.submeshes.length) {
        for (var si = 0; si < model.submeshes.length; si++) {
          var sm = model.submeshes[si];
          if (vis && vis[sm.part] === false) continue;
          var sub = fr.indices.subarray(sm.firstIndex, sm.firstIndex + sm.indexCount);
          parts.push(sub); total += sub.length;
        }
      } else if (vis && model.parts && model.parts.length && model.sameIndicesAcrossFrames) {
        for (var pi = 0; pi < model.parts.length; pi++) {
          if (vis[pi] === false) continue;
          parts.push(model.parts[pi].indices); total += model.parts[pi].indices.length;
        }
      } else {
        parts.push(fr.indices); total = fr.indices.length;
      }
      var merged = iboIsU32 ? new Uint32Array(total) : new Uint16Array(total);
      var w = 0;
      for (var i = 0; i < parts.length; i++) { merged.set(parts[i], w); w += parts[i].length; }
      buildWireBuffer(merged, key);
    }

    function bindModelAttribs(bufA, bufB) {
      gl.bindBuffer(gl.ARRAY_BUFFER, bufA);
      gl.enableVertexAttribArray(mLoc.aPosA);
      gl.vertexAttribPointer(mLoc.aPosA, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(mLoc.aNrmA);
      gl.vertexAttribPointer(mLoc.aNrmA, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(mLoc.aUvA);
      gl.vertexAttribPointer(mLoc.aUvA, 2, gl.FLOAT, false, 32, 24);

      gl.bindBuffer(gl.ARRAY_BUFFER, bufB);
      gl.enableVertexAttribArray(mLoc.aPosB);
      gl.vertexAttribPointer(mLoc.aPosB, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(mLoc.aNrmB);
      gl.vertexAttribPointer(mLoc.aNrmB, 3, gl.FLOAT, false, 32, 12);

      if (mLoc.aColor >= 0) {
        if (hasColors) {
          gl.bindBuffer(gl.ARRAY_BUFFER, vboCol);
          gl.enableVertexAttribArray(mLoc.aColor);
          gl.vertexAttribPointer(mLoc.aColor, 4, gl.UNSIGNED_BYTE, true, 4, 0);
        } else {
          gl.disableVertexAttribArray(mLoc.aColor);
          gl.vertexAttrib4f(mLoc.aColor, 1, 1, 1, 1);
        }
      }
    }

    function drawLineBuffer(buf, count, mvp, alpha) {
      if (!count) return;
      gl.useProgram(progLine);
      gl.uniformMatrix4fv(lLoc.uMvp, false, mvp);
      gl.uniform1f(lLoc.uAlpha, alpha);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(lLoc.aPos);
      gl.vertexAttribPointer(lLoc.aPos, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(lLoc.aCol);
      gl.vertexAttribPointer(lLoc.aCol, 3, gl.FLOAT, false, 24, 12);
      gl.drawArrays(gl.LINES, 0, count);
      gl.disableVertexAttribArray(lLoc.aPos);
      gl.disableVertexAttribArray(lLoc.aCol);
    }

    function drawPointBuffer(data, sizePx, mvp, alpha) {
      if (!data.length) return;
      var dpr = Math.min(win.devicePixelRatio || 1, 2);
      gl.useProgram(progPoint);
      gl.uniformMatrix4fv(pLoc.uMvp, false, mvp);
      gl.uniform1f(pLoc.uPointSize, sizePx * dpr);
      gl.uniform1f(pLoc.uAlpha, alpha);
      gl.bindBuffer(gl.ARRAY_BUFFER, vboPoints);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(pLoc.aPos);
      gl.vertexAttribPointer(pLoc.aPos, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(pLoc.aCol);
      gl.vertexAttribPointer(pLoc.aCol, 3, gl.FLOAT, false, 24, 12);
      gl.drawArrays(gl.POINTS, 0, data.length / 6);
      gl.disableVertexAttribArray(pLoc.aPos);
      gl.disableVertexAttribArray(pLoc.aCol);
    }

    function drawGizmo(center, mode, mvp) {
      var len = gizmoLength();
      var g = [];
      var baseCols = [
        [0.98, 0.30, 0.36],
        [0.24, 0.88, 0.50],
        [0.26, 0.68, 1.00]
      ];
      var hiCol = [1.0, 0.94, 0.36];
      var cx = center[0], cy = center[1], cz = center[2];

      function colFor(ax) {
        return (opts.gizmoActiveAxis === ax || opts.gizmoHoverAxis === ax) ? hiCol : baseCols[ax];
      }

      if (mode === "rotate") {
        var r = len * 0.85;
        var segs = 32;
        for (var axis = 0; axis < 3; axis++) {
          var col = colFor(axis);
          for (var s = 0; s < segs; s++) {
            var a0 = (s / segs) * Math.PI * 2;
            var a1 = ((s + 1) / segs) * Math.PI * 2;
            var c0 = Math.cos(a0) * r, s0 = Math.sin(a0) * r;
            var c1 = Math.cos(a1) * r, s1 = Math.sin(a1) * r;
            var p0 = axis === 0 ? [cx, cy + c0, cz + s0] : axis === 1 ? [cx + c0, cy, cz + s0] : [cx + c0, cy + s0, cz];
            var p1 = axis === 0 ? [cx, cy + c1, cz + s1] : axis === 1 ? [cx + c1, cy, cz + s1] : [cx + c1, cy + s1, cz];
            g.push(p0[0], p0[1], p0[2], col[0], col[1], col[2], p1[0], p1[1], p1[2], col[0], col[1], col[2]);
          }
        }
      } else {
        var tipSz = len * 0.14;
        var dirs = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
        var perpA = [[0, 1, 0], [1, 0, 0], [1, 0, 0]];
        var perpB = [[0, 0, 1], [0, 0, 1], [0, 1, 0]];
        for (var ax = 0; ax < 3; ax++) {
          var c = colFor(ax);
          var d = dirs[ax], u = perpA[ax], v = perpB[ax];
          var tx = cx + d[0] * len, ty = cy + d[1] * len, tz = cz + d[2] * len;
          g.push(cx, cy, cz, c[0], c[1], c[2], tx, ty, tz, c[0], c[1], c[2]);
          if (mode === "scale") {
            var hs = tipSz * 0.55;
            pushBoxLines(g, [tx - hs, ty - hs, tz - hs], [tx + hs, ty + hs, tz + hs], c[0], c[1], c[2]);
          } else {
            // Arrowhead
            var bx = cx + d[0] * (len - tipSz * 1.4);
            var by = cy + d[1] * (len - tipSz * 1.4);
            var bz = cz + d[2] * (len - tipSz * 1.4);
            var off = tipSz * 0.55;
            var corners = [
              [bx + u[0] * off, by + u[1] * off, bz + u[2] * off],
              [bx - u[0] * off, by - u[1] * off, bz - u[2] * off],
              [bx + v[0] * off, by + v[1] * off, bz + v[2] * off],
              [bx - v[0] * off, by - v[1] * off, bz - v[2] * off]
            ];
            for (var k = 0; k < 4; k++) {
              g.push(tx, ty, tz, c[0], c[1], c[2], corners[k][0], corners[k][1], corners[k][2], c[0], c[1], c[2]);
            }
          }
        }
      }

      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindBuffer(gl.ARRAY_BUFFER, vboGizmo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(g), gl.DYNAMIC_DRAW);
      drawLineBuffer(vboGizmo, g.length / 6, mvp, 0.98);
      drawPointBuffer([cx, cy, cz, 1, 1, 1], 7, mvp, 0.95);
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
    }

    function setOptions(patch) {
      if (!patch) return;
      var needGrid = false;
      var needFilter = false;
      if (patch.zUp !== undefined && patch.zUp !== opts.zUp) needGrid = true;
      if (patch.lightTheme !== undefined && patch.lightTheme !== opts.lightTheme) needGrid = true;
      if (patch.nearest !== undefined && patch.nearest !== opts.nearest) needFilter = true;
      var keys = Object.keys(patch);
      for (var i = 0; i < keys.length; i++) opts[keys[i]] = patch[keys[i]];
      if (needGrid) {
        rebuildGridAndAxes();
        if (patch.zUp !== undefined) fitCamera("iso");
      }
      if (needFilter) refreshTextureFilters();
    }

    function resize() {
      if (disposed) return false;
      var dpr = Math.min(win.devicePixelRatio || 1, 2);
      var rect = canvas.getBoundingClientRect();
      var w = Math.max(1, Math.round(rect.width * dpr));
      var h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        return true;
      }
      return false;
    }

    function render(frameFloat0Based, lerp) {
      if (disposed) return;
      resize();
      var w = canvas.width || 1, h = canvas.height || 1;
      gl.viewport(0, 0, w, h);

      if (opts.lightTheme) gl.clearColor(0.90, 0.93, 0.97, 1.0);
      else gl.clearColor(0.043, 0.067, 0.118, 1.0);

      gl.depthMask(true);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.BLEND);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      var mats = getCameraMatrices();
      var vp = mats.vp, mv = mats.mv, mvp = mats.mvp;
      var r = cam.radius || 0.5;

      // Floor grid & axes
      if (opts.grid || opts.axes) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        if (opts.grid) drawLineBuffer(vboGrid, gridVertCount, vp, opts.lightTheme ? 0.85 : 0.72);
        if (opts.axes) drawLineBuffer(vboAxes, axesVertCount, vp, 0.92);
        gl.disable(gl.BLEND);
      }

      if (!model || !model.frames || !model.frames.length) return;

      var maxIdx = model.frames.length - 1;
      var f0 = Math.max(0, Math.min(maxIdx, Math.floor(frameFloat0Based || 0)));
      var f1 = Math.max(0, Math.min(maxIdx, f0 + 1));
      var frac = lerp && f0 !== f1 ? Math.max(0, Math.min(1, (frameFloat0Based || 0) - f0)) : 0;

      if (uploadedFrameA !== f0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, vboA);
        gl.bufferData(gl.ARRAY_BUFFER, model.frames[f0].verts, gl.DYNAMIC_DRAW);
        uploadedFrameA = f0;
      }
      if (frac > 1e-5) {
        if (uploadedFrameB !== f1) {
          gl.bindBuffer(gl.ARRAY_BUFFER, vboB);
          gl.bufferData(gl.ARRAY_BUFFER, model.frames[f1].verts, gl.DYNAMIC_DRAW);
          uploadedFrameB = f1;
        }
      } else {
        f1 = f0;
      }

      ensureIndices(f0);
      var idxType = iboIsU32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
      var idxBytes = iboIsU32 ? 4 : 2;

      gl.useProgram(progModel);
      gl.uniformMatrix4fv(mLoc.uMvp, false, mvp);
      gl.uniformMatrix4fv(mLoc.uModelView, false, mv);
      gl.uniform1f(mLoc.uFlipV, opts.flipV ? 1.0 : 0.0);
      gl.uniform1i(mLoc.uTex, 0);
      gl.activeTexture(gl.TEXTURE0);

      var modeNum = opts.mode === "solid" ? 1 : (opts.mode === "normals" ? 2 : (opts.mode === "uv" ? 3 : 0));
      gl.uniform1f(mLoc.uMode, modeNum);
      gl.uniform1f(mLoc.uLerp, frac);
      gl.uniform1f(mLoc.uAlphaCut, opts.alphaCut ? 1.0 : 0.0);

      bindModelAttribs(vboA, frac > 1e-5 ? vboB : vboA);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);

      if (opts.wireframe || opts.editMode) {
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1.0, 1.0);
      }

      for (var pass = 0; pass < 2; pass++) {
        for (var bi = 0; bi < drawBatches.length; bi++) {
          var bt = drawBatches[bi];
          var am = (model.format === "azm" && bt.matIdx >= 0) ? model.materials[bt.matIdx] : null;
          var isBlend = !!(am && (am.blend === 1 || am.blend === 2 || am.blend === 3 || am.alpha < 0.999));
          if ((pass === 0 && isBlend) || (pass === 1 && !isBlend)) continue;

          var twoSided = am ? (opts.twoSided || am.twoSided) : opts.twoSided;
          if (twoSided) gl.disable(gl.CULL_FACE);
          else { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); }

          var useTex = null;
          if (am && matTextures[bt.matIdx]) useTex = matTextures[bt.matIdx].tex;
          else if (mainTex) useTex = mainTex;
          gl.bindTexture(gl.TEXTURE_2D, useTex || whiteTex);
          gl.uniform1f(mLoc.uHasTex, useTex ? 1.0 : 0.0);

          if (am) {
            gl.uniform4f(mLoc.uTint, am.tintRgba[0], am.tintRgba[1], am.tintRgba[2], am.alpha);
            gl.uniform1f(mLoc.uUnlit, am.glows ? 1.0 : 0.0);
          } else {
            gl.uniform4f(mLoc.uTint, 1, 1, 1, 1);
            gl.uniform1f(mLoc.uUnlit, 0.0);
          }

          if (isBlend) {
            gl.enable(gl.BLEND);
            gl.depthMask(false);
            if (am.blend === 2) gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
            else if (am.blend === 3) gl.blendFunc(gl.DST_COLOR, gl.ZERO);
            else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          } else {
            gl.disable(gl.BLEND);
            gl.depthMask(!(am && am.noDepthWrite));
          }

          gl.drawElements(gl.TRIANGLES, bt.count, idxType, bt.first * idxBytes);
        }
      }

      gl.depthMask(true);
      gl.disable(gl.BLEND);
      if (opts.wireframe || opts.editMode) gl.disable(gl.POLYGON_OFFSET_FILL);

      // Wireframe overlay
      if (opts.wireframe && drawBatches.length) {
        ensureWireframe(f0);
        if (wireCount) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          gl.uniform1f(mLoc.uMode, 4.0);
          gl.uniform1f(mLoc.uLerp, frac);
          if (opts.lightTheme) gl.uniform3f(mLoc.uGhostColor, 0.09, 0.16, 0.28);
          else gl.uniform3f(mLoc.uGhostColor, 0.36, 0.80, 1.0);
          gl.uniform1f(mLoc.uGhostAlpha, 0.65);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, iboWire);
          gl.drawElements(gl.LINES, wireCount, wireIsU32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
          gl.disable(gl.BLEND);
        }
      }

      // Onion-skin ghost frames
      if (opts.onion && model.numFrames > 1 && drawBatches.length) {
        var oRange = Math.max(1, Math.min(3, opts.onionRange | 0));
        var centerF = Math.round(frameFloat0Based || 0);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.disable(gl.CULL_FACE);
        gl.uniform1f(mLoc.uMode, 4.0);
        gl.uniform1f(mLoc.uLerp, 0.0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);

        for (var d = oRange; d >= 1; d--) {
          var alpha = 0.28 / d;
          var pf = centerF - d;
          if (pf >= 0 && pf <= maxIdx) {
            gl.bindBuffer(gl.ARRAY_BUFFER, vboGhost);
            gl.bufferData(gl.ARRAY_BUFFER, model.frames[pf].verts, gl.DYNAMIC_DRAW);
            bindModelAttribs(vboGhost, vboGhost);
            gl.uniform3f(mLoc.uGhostColor, 0.22, 0.78, 0.98);
            gl.uniform1f(mLoc.uGhostAlpha, alpha);
            for (var b0 = 0; b0 < drawBatches.length; b0++) {
              gl.drawElements(gl.TRIANGLES, drawBatches[b0].count, idxType, drawBatches[b0].first * idxBytes);
            }
          }
          var nf = centerF + d;
          if (nf >= 0 && nf <= maxIdx) {
            gl.bindBuffer(gl.ARRAY_BUFFER, vboGhost);
            gl.bufferData(gl.ARRAY_BUFFER, model.frames[nf].verts, gl.DYNAMIC_DRAW);
            bindModelAttribs(vboGhost, vboGhost);
            gl.uniform3f(mLoc.uGhostColor, 0.99, 0.74, 0.22);
            gl.uniform1f(mLoc.uGhostAlpha, alpha);
            for (var b1 = 0; b1 < drawBatches.length; b1++) {
              gl.drawElements(gl.TRIANGLES, drawBatches[b1].count, idxType, drawBatches[b1].first * idxBytes);
            }
          }
        }
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }

      gl.disableVertexAttribArray(mLoc.aPosA);
      gl.disableVertexAttribArray(mLoc.aNrmA);
      gl.disableVertexAttribArray(mLoc.aUvA);
      gl.disableVertexAttribArray(mLoc.aPosB);
      gl.disableVertexAttribArray(mLoc.aNrmB);
      if (mLoc.aColor >= 0) gl.disableVertexAttribArray(mLoc.aColor);

      // Object-space line overlays (BBox, $anim_bbox, .azm COLL/POIN, selected mesh edges)
      var ov = [];
      if (opts.showBBox) {
        var fb = model.frameBounds[f0] || model.bounds;
        if (fb && fb.valid) pushBoxLines(ov, fb.min, fb.max, 0.24, 0.90, 0.62);
      }
      if (opts.showBBox && opts.showAnimBBox && opts.animBBox) {
        var ab = opts.animBBox;
        var ac = ab.isOverride ? [0.98, 0.62, 0.22] : [0.72, 0.52, 0.99];
        pushBoxLines(ov, ab.min, ab.max, ac[0], ac[1], ac[2]);
      }
      if (model.format === "azm" && opts.showColl && model.collisions && model.collisions.length) {
        for (var ci = 0; ci < model.collisions.length; ci++) {
          pushBoxLines(ov, model.collisions[ci].min, model.collisions[ci].max, 0.98, 0.56, 0.20);
        }
      }
      if (model.format === "azm" && opts.showPoints && model.points && model.points.length) {
        var s = Math.max(r * 0.08, 0.01);
        for (var pi = 0; pi < model.points.length; pi++) {
          var pt = model.points[pi];
          var px = pt.pos[0], py = pt.pos[1], pz = pt.pos[2];
          ov.push(px - s, py, pz, 0.98, 0.85, 0.25, px + s, py, pz, 0.98, 0.85, 0.25);
          ov.push(px, py - s, pz, 0.98, 0.85, 0.25, px, py + s, pz, 0.98, 0.85, 0.25);
          ov.push(px, py, pz - s, 0.98, 0.85, 0.25, px, py, pz + s, 0.98, 0.85, 0.25);
          ov.push(px, py, pz, 1.0, 0.36, 0.72, px + pt.dir[0] * s * 2.4, py + pt.dir[1] * s * 2.4, pz + pt.dir[2] * s * 2.4, 1.0, 0.36, 0.72);
        }
      }

      // Edit-mode selection wireframe & vertices
      var sel = (opts.editMode && opts.selectedVerts && opts.selectedVerts.length) ? opts.selectedVerts : null;
      var selMask = null;
      if (sel) {
        selMask = new Uint8Array(model.numVerts);
        for (var si2 = 0; si2 < sel.length; si2++) {
          if (sel[si2] >= 0 && sel[si2] < model.numVerts) selMask[sel[si2]] = 1;
        }
        var frNow = model.frames[f0];
        var vNow = frNow.verts;
        var idxNow = frNow.indices;
        for (var ti = 0; ti + 2 < idxNow.length; ti += 3) {
          var a = idxNow[ti], b = idxNow[ti + 1], c = idxNow[ti + 2];
          if (selMask[a] && selMask[b] && selMask[c]) {
            var oa = a * 8, ob = b * 8, oc = c * 8;
            ov.push(vNow[oa], vNow[oa + 1], vNow[oa + 2], 0.24, 0.92, 0.72, vNow[ob], vNow[ob + 1], vNow[ob + 2], 0.24, 0.92, 0.72);
            ov.push(vNow[ob], vNow[ob + 1], vNow[ob + 2], 0.24, 0.92, 0.72, vNow[oc], vNow[oc + 1], vNow[oc + 2], 0.24, 0.92, 0.72);
            ov.push(vNow[oc], vNow[oc + 1], vNow[oc + 2], 0.24, 0.92, 0.72, vNow[oa], vNow[oa + 1], vNow[oa + 2], 0.24, 0.92, 0.72);
          }
        }
      }

      if (ov.length) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindBuffer(gl.ARRAY_BUFFER, vboOverlay);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(ov), gl.DYNAMIC_DRAW);
        drawLineBuffer(vboOverlay, ov.length / 6, mvp, 0.92);
        gl.disable(gl.BLEND);
      }

      if (opts.editMode && model.frames[f0]) {
        var ev = model.frames[f0].verts;
        var eIdx = model.frames[f0].indices;
        var hid = buildHiddenVertMask(opts.visibleParts);
        var usedMask = new Uint8Array(model.numVerts);
        for (var ui = 0; ui < eIdx.length; ui++) {
          if (eIdx[ui] < model.numVerts) usedMask[eIdx[ui]] = 1;
        }
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        var isoPts = [];
        if (opts.selectKind === "verts") {
          var unselPts = [];
          for (var vi = 0; vi < model.numVerts; vi++) {
            if ((hid && hid[vi]) || (selMask && selMask[vi])) continue;
            var vo = vi * 8;
            if (!usedMask[vi]) {
              isoPts.push(ev[vo], ev[vo + 1], ev[vo + 2], 0.99, 0.76, 0.24);
            } else {
              unselPts.push(ev[vo], ev[vo + 1], ev[vo + 2], 0.62, 0.72, 0.88);
            }
          }
          drawPointBuffer(unselPts, 4.0, mvp, 0.72);
        } else {
          for (var vi2 = 0; vi2 < model.numVerts; vi2++) {
            if (usedMask[vi2] || (selMask && selMask[vi2])) continue;
            var vo2 = vi2 * 8;
            isoPts.push(ev[vo2], ev[vo2 + 1], ev[vo2 + 2], 0.99, 0.76, 0.24);
          }
        }
        if (isoPts.length) {
          gl.disable(gl.DEPTH_TEST);
          drawPointBuffer(isoPts, 6.5, mvp, 0.95);
          gl.enable(gl.DEPTH_TEST);
        }
        if (sel) {
          var selPts = [];
          for (var k = 0; k < sel.length; k++) {
            var sv = sel[k];
            if (sv < 0 || sv >= model.numVerts) continue;
            var so = sv * 8;
            selPts.push(ev[so], ev[so + 1], ev[so + 2], 0.25, 0.96, 0.68);
          }
          gl.disable(gl.DEPTH_TEST);
          drawPointBuffer(selPts, sel.length === 1 ? 8.5 : 5.5, mvp, 0.96);
          gl.enable(gl.DEPTH_TEST);
        }
        gl.disable(gl.BLEND);

        if (sel && opts.gizmoCenter) {
          drawGizmo(opts.gizmoCenter, opts.gizmoMode || "move", mvp);
        }
      }
    }

    function orbit(dx, dy) {
      cam.yaw -= dx * 0.0085;
      cam.pitch = Math.max(-1.53, Math.min(1.53, cam.pitch + dy * 0.0085));
    }

    function pan(dx, dy) {
      var scale = cam.dist * 0.00145;
      var cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
      var sp = Math.sin(cam.pitch), cp = Math.cos(cam.pitch);
      var rx = cy, ry = 0, rz = -sy;
      var ux = -sy * sp, uy = cp, uz = -cy * sp;
      cam.target[0] += (-dx * rx + dy * ux) * scale;
      cam.target[1] += (-dx * ry + dy * uy) * scale;
      cam.target[2] += (-dx * rz + dy * uz) * scale;
    }

    function zoom(deltaY) {
      var factor = Math.pow(1.0015, deltaY);
      var r = cam.radius || 0.5;
      cam.dist = Math.max(r * 0.22, Math.min(r * 35, cam.dist * factor));
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      var bufs = [vboA, vboB, vboGhost, vboCol, ibo, iboWire, vboGrid, vboAxes, vboOverlay, vboGizmo, vboPoints];
      for (var i = 0; i < bufs.length; i++) { try { gl.deleteBuffer(bufs[i]); } catch (_) {} }
      if (mainTex) { try { gl.deleteTexture(mainTex); } catch (_) {} }
      if (whiteTex) { try { gl.deleteTexture(whiteTex); } catch (_) {} }
      var keys = Object.keys(matTextures);
      for (var k = 0; k < keys.length; k++) {
        try { gl.deleteTexture(matTextures[keys[k]].tex); } catch (_) {}
      }
      matTextures = Object.create(null);
      try { gl.deleteProgram(progModel); gl.deleteProgram(progLine); gl.deleteProgram(progPoint); } catch (_) {}
      var lose = gl.getExtension("WEBGL_lose_context");
      if (lose) { try { lose.loseContext(); } catch (_) {} }
    }

    return {
      isWebGL2: isWebGL2,
      camera: cam,
      setModel: setModel,
      invalidateGeometry: invalidateGeometry,
      setOptions: setOptions,
      setTextureRgba: setTextureRgba,
      setMaterialTextureRgba: setMaterialTextureRgba,
      fitCamera: fitCamera,
      orbit: orbit,
      pan: pan,
      zoom: zoom,
      resize: resize,
      render: render,
      getCameraMatrices: getCameraMatrices,
      projectPoint: projectPoint,
      unprojectRay: unprojectRay,
      pickGizmoAxis: pickGizmoAxis,
      getAxisScreenMetrics: getAxisScreenMetrics,
      pickVertex: pickVertex,
      pickTriangle: pickTriangle,
      dispose: dispose
    };
  }

  win.AzMmdGl = {
    createRenderer: createRenderer
  };
})(typeof window !== "undefined" ? window : globalThis);
