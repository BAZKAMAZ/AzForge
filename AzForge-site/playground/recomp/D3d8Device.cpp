#include "RecompCpu.h"
#include "D3d8Device.h"
#include <vector>
#include <string>
#include <unordered_map>
#include <algorithm>
#include <cstring>
#include <cmath>

#define STB_IMAGE_IMPLEMENTATION
#define STBI_NO_STDIO
#include "stb_image.h"

#ifdef __EMSCRIPTEN__
#include <GLES3/gl3.h>
#include <emscripten.h>
#include <emscripten/html5.h>
#else
using GLuint = unsigned int;
using GLint = int;
using GLenum = unsigned int;
using GLsizei = int;
using GLsizeiptr = ptrdiff_t;
using GLboolean = unsigned char;
#endif

namespace {

// D3D8 format constants
constexpr uint32_t FMT_R8G8B8   = 20u;
constexpr uint32_t FMT_A8R8G8B8 = 21u;
constexpr uint32_t FMT_X8R8G8B8 = 22u;
constexpr uint32_t FMT_R5G6B5   = 23u;
constexpr uint32_t FMT_X1R5G5B5 = 24u;
constexpr uint32_t FMT_D24S8    = 75u;
constexpr uint32_t FMT_INDEX16  = 101u;
constexpr uint32_t FMT_INDEX32  = 102u;

constexpr uint32_t FOURCC_DXT1 = 0x31545844u;
constexpr uint32_t FOURCC_DXT3 = 0x33545844u;
constexpr uint32_t FOURCC_DXT5 = 0x35545844u;

constexpr uint32_t D3D_OK_VAL            = 0x00000000u;
constexpr uint32_t D3DERR_NOTAVAILABLE_V = 0x8876086Au;
constexpr uint32_t D3DERR_INVALIDCALL_V  = 0x8876086Cu;

enum ObjKind : uint32_t {
    KIND_NONE = 0,
    KIND_D3D8 = 1,
    KIND_DEVICE = 2,
    KIND_TEXTURE = 3,
    KIND_VB = 4,
    KIND_IB = 5,
    KIND_SURFACE = 6
};

// COM method handler table
using MethodHandler = void (*)();
constexpr uint32_t MAX_THUNKS = 512u;
MethodHandler g_thunks[MAX_THUNKS] = {};
uint8_t       g_thunkRetBytes[MAX_THUNKS] = {};
uint32_t      g_thunkCount = 0;
uint32_t      g_vtableCursor = D3D8_VTABLE_MEM_BASE;

uint32_t g_vtD3D8 = 0;
uint32_t g_vtDevice = 0;
uint32_t g_vtTexture = 0;
uint32_t g_vtVB = 0;
uint32_t g_vtIB = 0;
uint32_t g_vtSurface = 0;

uint32_t g_d3d8Singleton = 0;
uint32_t g_deviceSingleton = 0;
void (*g_d3d8LifecycleCb)(int eventKind, uint32_t deviceVa) = nullptr;

// Reusable COM object pool in g_mem (32 bytes per object):
// +0x00: vtable VA in g_mem
// +0x04: refCount
// +0x08: resource handle
// +0x0C: ObjKind
// +0x10: aux (e.g. parent texture handle for surface)
uint32_t g_objBump = D3D8_OBJ_POOL_BASE;
std::vector<uint32_t> g_freeObjs;

uint32_t AllocComObj(ObjKind kind, uint32_t vtableVa, uint32_t handle, uint32_t aux = 0) {
    uint32_t addr = 0;
    if (!g_freeObjs.empty()) {
        addr = g_freeObjs.back();
        g_freeObjs.pop_back();
    } else {
        if (g_objBump + 32u > D3D8_OBJ_POOL_END) return 0;
        addr = g_objBump;
        g_objBump += 32u;
    }
    memset(&g_mem[addr], 0, 32);
    MEM32(addr + 0x00) = vtableVa;
    MEM32(addr + 0x04) = 1u;
    MEM32(addr + 0x08) = handle;
    MEM32(addr + 0x0C) = (uint32_t)kind;
    MEM32(addr + 0x10) = aux;
    return addr;
}

struct TextureRes {
    GLuint   glId = 0;
    uint32_t width = 1;
    uint32_t height = 1;
    uint32_t format = FMT_A8R8G8B8;
    uint32_t levels = 1;
    bool     hasAlpha = true;
    uint32_t pixelsVa = 0; // BGRA8 mirror in g_mem (width * height * 4)
};

struct SurfaceRes {
    uint32_t width = 1;
    uint32_t height = 1;
    uint32_t format = FMT_A8R8G8B8;
    uint32_t pixelsVa = 0;      // BGRA8 buffer in g_mem (owned if parentTexHandle == 0)
    uint32_t parentTexHandle = 0;
    bool     ownsPixels = false;
};

struct BufferRes {
    GLuint   glId = 0;
    uint32_t bytes = 0;
    uint32_t format = 0;
    uint32_t fvf = 0;
    uint32_t usage = 0;
    uint32_t dataVa = 0; // mirror in g_mem
    bool     dirty = true;
    bool     isIndex32 = false;
};

std::unordered_map<uint32_t, TextureRes> g_textures;
std::unordered_map<uint32_t, SurfaceRes> g_surfaces;
std::unordered_map<uint32_t, BufferRes>  g_buffers;
uint32_t g_nextResHandle = 1u;

struct LightState {
    bool  enabled = false;
    uint32_t type = 3; // 1=Point, 2=Spot, 3=Directional
    float diffuse[4]  = {1, 1, 1, 1};
    float ambient[4]  = {0, 0, 0, 1};
    float specular[4] = {0, 0, 0, 1};
    float position[3] = {0, 0, 0};
    float direction[3]= {0, 0, 1};
    float range = 1000.0f;
    float atten[3] = {1.0f, 0.0f, 0.0f};
};

struct StageState {
    uint32_t colorOp   = 2; // stage 0 set to MODULATE(4) at init, stage 1 DISABLE(1)
    uint32_t colorArg1 = 2; // D3DTA_TEXTURE
    uint32_t colorArg2 = 1; // D3DTA_CURRENT
    uint32_t alphaOp   = 2; // SELECTARG1
    uint32_t alphaArg1 = 2; // D3DTA_TEXTURE
    uint32_t alphaArg2 = 1; // D3DTA_CURRENT
    uint32_t texCoordIndex = 0;
    uint32_t addressU  = 1; // WRAP
    uint32_t addressV  = 1; // WRAP
    uint32_t magFilter = 2; // LINEAR
    uint32_t minFilter = 2; // LINEAR
    uint32_t mipFilter = 2; // LINEAR
    uint32_t texObj    = 0;
    uint32_t texHandle = 0;
};

struct DeviceState {
    bool glReady = false;
    int  width = 1024;
    int  height = 768;
    uint32_t vpX = 0, vpY = 0, vpW = 1024, vpH = 768;
    float vpMinZ = 0.0f, vpMaxZ = 1.0f;

    float world[16] = {1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1};
    float view[16]  = {1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1};
    float proj[16]  = {1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1};
    float texMat[2][16] = {
        {1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1},
        {1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1}
    };

    float matDiffuse[4]  = {1, 1, 1, 1};
    float matAmbient[4]  = {1, 1, 1, 1};
    float matSpecular[4] = {0, 0, 0, 0};
    float matEmissive[4] = {0, 0, 0, 0};
    float matPower       = 0.0f;

    LightState lights[8];
    StageState stages[4];
    uint32_t   rs[256] = {};

    uint32_t fvf = 0x142u;
    uint32_t streamObj[4] = {};
    uint32_t streamHandle[4] = {};
    uint32_t streamStride[4] = {24, 0, 0, 0};
    uint32_t indexObj = 0;
    uint32_t indexHandle = 0;
    uint32_t baseVertexIndex = 0;

    float vsConsts[96][4] = {};
    float psConsts[8][4]  = {};
};

DeviceState g_dev;

// Display modes exposed to Launcher & engine
struct ModeDesc { uint32_t w, h, fmt; };
static const ModeDesc kModes[] = {
    {640, 480, FMT_X8R8G8B8},
    {800, 600, FMT_X8R8G8B8},
    {1024, 768, FMT_X8R8G8B8},
    {1152, 864, FMT_X8R8G8B8},
    {1280, 720, FMT_X8R8G8B8},
    {1280, 960, FMT_X8R8G8B8},
    {1280, 1024, FMT_X8R8G8B8},
    {1600, 900, FMT_X8R8G8B8},
    {1600, 1200, FMT_X8R8G8B8},
    {1920, 1080, FMT_X8R8G8B8},
    {640, 480, FMT_R5G6B5},
    {800, 600, FMT_R5G6B5},
    {1024, 768, FMT_R5G6B5},
    {1152, 864, FMT_R5G6B5},
};
constexpr uint32_t NUM_MODES = (uint32_t)(sizeof(kModes) / sizeof(kModes[0]));

// Stack argument helpers on entry to a COM method:
// [esp + 0] = return address
// [esp + 4] = `this` pointer
// [esp + 8] = Param(0), [esp + 12] = Param(1), ...
static inline uint32_t Self()           { return MEM32(esp + 4u); }
static inline uint32_t Param(uint32_t i){ return MEM32(esp + 8u + i * 4u); }

//For standalone __stdcall imports like Direct3DCreate8 / D3DX*:
// [esp + 0] = return address, [esp + 4] = Arg0
static void InitDefaultRenderStates() {
    memset(g_dev.rs, 0, sizeof(g_dev.rs));
    g_dev.rs[7]   = 1u;          // D3DRS_ZENABLE = TRUE
    g_dev.rs[8]   = 3u;          // D3DRS_FILLMODE = SOLID
    g_dev.rs[9]   = 2u;          // D3DRS_SHADEMODE = GOURAUD
    g_dev.rs[14]  = 1u;          // D3DRS_ZWRITEENABLE = TRUE
    g_dev.rs[15]  = 0u;          // D3DRS_ALPHATESTENABLE = FALSE
    g_dev.rs[19]  = 2u;          // D3DRS_SRCBLEND = ONE
    g_dev.rs[20]  = 1u;          // D3DRS_DESTBLEND = ZERO
    g_dev.rs[22]  = 3u;          // D3DRS_CULLMODE = CCW
    g_dev.rs[23]  = 4u;          // D3DRS_ZFUNC = LESSEQUAL
    g_dev.rs[24]  = 0u;          // D3DRS_ALPHAREF = 0
    g_dev.rs[25]  = 8u;          // D3DRS_ALPHAFUNC = ALWAYS
    g_dev.rs[27]  = 0u;          // D3DRS_ALPHABLENDENABLE = FALSE
    g_dev.rs[28]  = 0u;          // D3DRS_FOGENABLE = FALSE
    g_dev.rs[60]  = 0xFFFFFFFFu; // D3DRS_TEXTUREFACTOR
    g_dev.rs[137] = 1u;          // D3DRS_LIGHTING = TRUE
    g_dev.rs[139] = 0x00000000u; // D3DRS_AMBIENT
    g_dev.rs[141] = 1u;          // D3DRS_COLORVERTEX = TRUE
    g_dev.rs[145] = 1u;          // D3DRS_DIFFUSEMATERIALSOURCE = COLOR1
    g_dev.rs[147] = 0u;          // D3DRS_AMBIENTMATERIALSOURCE = MATERIAL
    g_dev.rs[148] = 0u;          // D3DRS_EMISSIVEMATERIALSOURCE = MATERIAL
    g_dev.rs[168] = 0x0Fu;       // D3DRS_COLORWRITEENABLE = RGBA
    g_dev.rs[171] = 1u;          // D3DRS_BLENDOP = ADD

    for (int s = 0; s < 4; ++s) {
        g_dev.stages[s] = StageState{};
        g_dev.stages[s].colorOp   = (s == 0) ? 4u : 1u; // Stage 0 MODULATE, others DISABLE
        g_dev.stages[s].colorArg1 = 2u; // TEXTURE
        g_dev.stages[s].colorArg2 = 1u; // CURRENT (for Stage 0 CURRENT == DIFFUSE)
        g_dev.stages[s].alphaOp   = (s == 0) ? 2u : 1u; // Stage 0 SELECTARG1, others DISABLE
        g_dev.stages[s].alphaArg1 = 2u; // TEXTURE
        g_dev.stages[s].alphaArg2 = 1u; // CURRENT
        g_dev.stages[s].texCoordIndex = (uint32_t)s;
    }
}

#ifdef __EMSCRIPTEN__
GLuint g_prog = 0;
GLuint g_vao = 0;
GLuint g_vboUp = 0;
GLuint g_iboUp = 0;
GLuint g_whiteTex = 0;

struct UniformLocs {
    GLint uMVP = -1, uWorld = -1, uViewport = -1;
    GLint uIsRhw = -1, uHasNormal = -1, uLighting = -1;
    GLint uColorVertex = -1, uDiffSrc = -1, uAmbSrc = -1, uEmisSrc = -1;
    GLint uGlobalAmbient = -1, uMatDiffuse = -1, uMatAmbient = -1, uMatEmissive = -1;
    GLint uLightCount = -1, uLightType = -1, uLightPos = -1, uLightDir = -1;
    GLint uLightDiffuse = -1, uLightAmbient = -1, uLightAtten = -1, uLightRange = -1;
    GLint uTFactor = -1;
    GLint uStageOp = -1, uStageArgs = -1, uStageHasTex = -1, uStageUVIdx = -1;
    GLint uTex0 = -1, uTex1 = -1;
    GLint uAlphaTest = -1, uAlphaFunc = -1, uAlphaRef = -1;
    GLint uFogEnable = -1, uFogColor = -1, uFogParams = -1;
} g_u;

static const char* kVertShaderSrc = R"(#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aDiffuseBGRA;
layout(location = 3) in vec2 aUV0;
layout(location = 4) in vec2 aUV1;

uniform mat4 uMVP;
uniform mat4 uWorld;
uniform vec4 uViewport; // x, y, w, h
uniform int  uIsRhw;
uniform int  uHasNormal;
uniform int  uLighting;
uniform int  uColorVertex;
uniform int  uDiffSrc;
uniform int  uAmbSrc;
uniform int  uEmisSrc;

uniform vec3 uGlobalAmbient;
uniform vec4 uMatDiffuse;
uniform vec3 uMatAmbient;
uniform vec3 uMatEmissive;

uniform int   uLightCount;
uniform int   uLightType[8];
uniform vec3  uLightPos[8];
uniform vec3  uLightDir[8];
uniform vec3  uLightDiffuse[8];
uniform vec3  uLightAmbient[8];
uniform vec3  uLightAtten[8];
uniform float uLightRange[8];

uniform int   uFogEnable;
uniform vec2  uFogParams; // start, end

out vec4 vDiffuse;
out vec2 vUV0;
out vec2 vUV1;
out float vFogFactor;

void main() {
    vec4 vtxCol = aDiffuseBGRA.bgra;
    vUV0 = aUV0;
    vUV1 = aUV1;
    vFogFactor = 1.0;

    if (uIsRhw != 0) {
        float nx = ((aPos.x - uViewport.x) / max(uViewport.z, 1.0)) * 2.0 - 1.0;
        float ny = 1.0 - ((aPos.y - uViewport.y) / max(uViewport.w, 1.0)) * 2.0;
        float nz = aPos.z * 2.0 - 1.0;
        gl_Position = vec4(nx, ny, nz, 1.0);
        vDiffuse = vtxCol;
        return;
    }

    vec4 clipPos = uMVP * vec4(aPos.xyz, 1.0);
    // Remap D3D8 [0, 1] clip Z -> WebGL [-1, 1] clip Z
    clipPos.z = clipPos.z * 2.0 - clipPos.w;
    gl_Position = clipPos;

    if (uFogEnable != 0) {
        float dist = abs(clipPos.w);
        vFogFactor = clamp((uFogParams.y - dist) / max(uFogParams.y - uFogParams.x, 0.0001), 0.0, 1.0);
    }

    if (uLighting == 0 || uHasNormal == 0) {
        vDiffuse = vtxCol;
        return;
    }

    vec4 matDiff = (uColorVertex != 0 && uDiffSrc == 1) ? vtxCol : uMatDiffuse;
    vec3 matAmb  = (uColorVertex != 0 && uAmbSrc  == 1) ? vtxCol.rgb : uMatAmbient;
    vec3 matEmis = (uColorVertex != 0 && uEmisSrc == 1) ? vtxCol.rgb : uMatEmissive;

    vec3 worldPos = (uWorld * vec4(aPos.xyz, 1.0)).xyz;
    mat3 nrmMat   = mat3(uWorld);
    vec3 N = nrmMat * aNormal;
    float nLen = length(N);
    if (nLen > 1e-6) N /= nLen; else N = vec3(0.0, 1.0, 0.0);

    vec3 accum = matEmis + uGlobalAmbient * matAmb;
    for (int i = 0; i < 8; ++i) {
        if (i >= uLightCount) break;
        int lt = uLightType[i];
        vec3 L = vec3(0.0);
        float atten = 1.0;
        if (lt == 3) {
            float dLen = length(uLightDir[i]);
            L = (dLen > 1e-6) ? (-uLightDir[i] / dLen) : vec3(0.0, 1.0, 0.0);
        } else {
            vec3 toL = uLightPos[i] - worldPos;
            float dist = length(toL);
            if (dist > uLightRange[i]) continue;
            L = (dist > 1e-6) ? (toL / dist) : vec3(0.0, 1.0, 0.0);
            float denom = uLightAtten[i].x + uLightAtten[i].y * dist + uLightAtten[i].z * dist * dist;
            atten = (denom > 1e-5) ? (1.0 / denom) : 0.0;
        }
        float ndotl = max(dot(N, L), 0.0);
        accum += atten * (uLightAmbient[i] * matAmb + ndotl * uLightDiffuse[i] * matDiff.rgb);
    }
    vDiffuse = vec4(clamp(accum, 0.0, 1.0), matDiff.a);
}
)";

static const char* kFragShaderSrc = R"(#version 300 es
precision highp float;
precision highp int;
in vec4 vDiffuse;
in vec2 vUV0;
in vec2 vUV1;
in float vFogFactor;

uniform sampler2D uTex0;
uniform sampler2D uTex1;
uniform vec4  uTFactor;
uniform ivec2 uStageOp[2];     // x = colorOp, y = alphaOp
uniform ivec4 uStageArgs[2];   // x = cArg1, y = cArg2, z = aArg1, w = aArg2
uniform ivec2 uStageHasTex;
uniform ivec2 uStageUVIdx;

uniform int   uAlphaTest;
uniform int   uAlphaFunc;
uniform float uAlphaRef;

uniform int   uFogEnable;
uniform vec3  uFogColor;

out vec4 fragColor;

vec4 evalArg(int rawArg, vec4 cur, vec4 dif, vec4 tex, vec4 tfac) {
    int sel = rawArg & 15;
    vec4 v = cur;
    if (sel == 0) v = dif;
    else if (sel == 1) v = cur;
    else if (sel == 2) v = tex;
    else if (sel == 3) v = tfac;
    if ((rawArg & 16) != 0) v = vec4(1.0) - v;
    if ((rawArg & 32) != 0) v = vec4(v.a);
    return v;
}

vec3 combineColor(int op, vec4 a1, vec4 a2, vec4 dif, vec4 tex, vec4 tfac, vec4 cur) {
    if (op == 2) return a1.rgb;
    if (op == 3) return a2.rgb;
    if (op == 4) return a1.rgb * a2.rgb;
    if (op == 5) return clamp(a1.rgb * a2.rgb * 2.0, 0.0, 1.0);
    if (op == 6) return clamp(a1.rgb * a2.rgb * 4.0, 0.0, 1.0);
    if (op == 7) return clamp(a1.rgb + a2.rgb, 0.0, 1.0);
    if (op == 8) return clamp(a1.rgb + a2.rgb - 0.5, 0.0, 1.0);
    if (op == 9) return clamp((a1.rgb + a2.rgb - 0.5) * 2.0, 0.0, 1.0);
    if (op == 10) return clamp(a1.rgb - a2.rgb, 0.0, 1.0);
    if (op == 11) return clamp(a1.rgb + a2.rgb - a1.rgb * a2.rgb, 0.0, 1.0);
    if (op == 12) return mix(a2.rgb, a1.rgb, dif.a);
    if (op == 13) return mix(a2.rgb, a1.rgb, tex.a);
    if (op == 14) return mix(a2.rgb, a1.rgb, tfac.a);
    if (op == 16) return mix(a2.rgb, a1.rgb, cur.a);
    if (op == 18) return clamp(a1.rgb + a1.a * a2.rgb, 0.0, 1.0);
    return a1.rgb * a2.rgb;
}

float combineAlpha(int op, vec4 a1, vec4 a2, vec4 dif, vec4 tex, vec4 tfac, vec4 cur) {
    if (op == 2) return a1.a;
    if (op == 3) return a2.a;
    if (op == 4) return a1.a * a2.a;
    if (op == 5) return clamp(a1.a * a2.a * 2.0, 0.0, 1.0);
    if (op == 6) return clamp(a1.a * a2.a * 4.0, 0.0, 1.0);
    if (op == 7) return clamp(a1.a + a2.a, 0.0, 1.0);
    if (op == 10) return clamp(a1.a - a2.a, 0.0, 1.0);
    if (op == 12) return mix(a2.a, a1.a, dif.a);
    if (op == 13) return mix(a2.a, a1.a, tex.a);
    if (op == 14) return mix(a2.a, a1.a, tfac.a);
    if (op == 16) return mix(a2.a, a1.a, cur.a);
    return a1.a;
}

bool passAlphaTest(float a) {
    if (uAlphaFunc == 1) return false;
    if (uAlphaFunc == 2) return a <  uAlphaRef;
    if (uAlphaFunc == 3) return abs(a - uAlphaRef) < (0.5 / 255.0);
    if (uAlphaFunc == 4) return a <= uAlphaRef + (0.25 / 255.0);
    if (uAlphaFunc == 5) return a >  uAlphaRef + (0.25 / 255.0);
    if (uAlphaFunc == 6) return abs(a - uAlphaRef) >= (0.5 / 255.0);
    if (uAlphaFunc == 7) return a >= uAlphaRef - (0.25 / 255.0);
    return true;
}

void main() {
    vec4 cur = vDiffuse;
    for (int s = 0; s < 2; ++s) {
        int cop = uStageOp[s].x;
        int aop = uStageOp[s].y;
        if (cop == 1) break; // D3DTOP_DISABLE disables this stage and all subsequent stages

        int hasTex = (s == 0) ? uStageHasTex.x : uStageHasTex.y;
        int uvIdx  = (s == 0) ? uStageUVIdx.x  : uStageUVIdx.y;
        vec2 uv = (uvIdx == 1) ? vUV1 : vUV0;

        vec4 texSample = cur;
        if (hasTex != 0) {
            texSample = (s == 0) ? texture(uTex0, uv) : texture(uTex1, uv);
        } else {
            // In D3D8, if a stage references D3DTA_TEXTURE while texture is NULL, D3D falls back to diffuse/current
            texSample = vec4(1.0);
        }

        // If texture is unbound on stage 0 and op is MODULATE(TEXTURE, CURRENT), D3D8 outputs CURRENT!
        vec4 ca1 = (hasTex == 0 && (uStageArgs[s].x & 15) == 2) ? vec4(1.0) : evalArg(uStageArgs[s].x, cur, vDiffuse, texSample, uTFactor);
        vec4 ca2 = (hasTex == 0 && (uStageArgs[s].y & 15) == 2) ? vec4(1.0) : evalArg(uStageArgs[s].y, cur, vDiffuse, texSample, uTFactor);
        vec3 nextRgb = combineColor(cop, ca1, ca2, vDiffuse, texSample, uTFactor, cur);

        float nextA = cur.a;
        if (aop != 1) {
            vec4 aa1 = (hasTex == 0 && (uStageArgs[s].z & 15) == 2) ? cur : evalArg(uStageArgs[s].z, cur, vDiffuse, texSample, uTFactor);
            vec4 aa2 = (hasTex == 0 && (uStageArgs[s].w & 15) == 2) ? cur : evalArg(uStageArgs[s].w, cur, vDiffuse, texSample, uTFactor);
            nextA = combineAlpha(aop, aa1, aa2, vDiffuse, texSample, uTFactor, cur);
        }
        cur = vec4(nextRgb, nextA);
    }

    if (uAlphaTest != 0 && !passAlphaTest(cur.a)) {
        discard;
    }

    if (uFogEnable != 0) {
        cur.rgb = mix(uFogColor, cur.rgb, vFogFactor);
    }

    fragColor = cur;
}
)";

static GLuint CompileShader(GLenum type, const char* src) {
    GLuint s = glCreateShader(type);
    glShaderSource(s, 1, &src, nullptr);
    glCompileShader(s);
    GLint ok = 0;
    glGetShaderiv(s, GL_COMPILE_STATUS, &ok);
    if (!ok) {
        char log[1024] = {};
        glGetShaderInfoLog(s, sizeof(log), nullptr, log);
        EM_ASM({ console.error("[D3D8] Shader compile error:", UTF8ToString($0)); }, log);
        glDeleteShader(s);
        return 0;
    }
    return s;
}
#endif

// Multiply two row-major 4x4 D3D matrices: out = a * b
static void MulRowMajor4x4(const float* a, const float* b, float* out) {
    float r[16];
    for (int row = 0; row < 4; ++row) {
        for (int col = 0; col < 4; ++col) {
            r[row * 4 + col] =
                a[row * 4 + 0] * b[0 * 4 + col] +
                a[row * 4 + 1] * b[1 * 4 + col] +
                a[row * 4 + 2] * b[2 * 4 + col] +
                a[row * 4 + 3] * b[3 * 4 + col];
        }
    }
    memcpy(out, r, sizeof(r));
}

static void ColorDwordToRgba(uint32_t c, float out[4]) {
    out[0] = ((c >> 16) & 0xFFu) / 255.0f;
    out[1] = ((c >> 8)  & 0xFFu) / 255.0f;
    out[2] = (c         & 0xFFu) / 255.0f;
    out[3] = ((c >> 24) & 0xFFu) / 255.0f;
}

static void UploadTextureToGL(TextureRes& t) {
#ifdef __EMSCRIPTEN__
    if (!g_dev.glReady || !t.pixelsVa) return;
    if (!t.glId) glGenTextures(1, &t.glId);
    size_t count = (size_t)t.width * (size_t)t.height;
    std::vector<uint8_t> rgba(count * 4u);
    const uint8_t* src = &g_mem[Recomp_ClampAddr(t.pixelsVa)];
    bool forceOpaque = (t.format == FMT_X8R8G8B8 || t.format == FMT_R8G8B8 || t.format == FMT_R5G6B5 || t.format == FMT_X1R5G5B5);
    for (size_t i = 0; i < count; ++i) {
        rgba[i * 4 + 0] = src[i * 4 + 2];
        rgba[i * 4 + 1] = src[i * 4 + 1];
        rgba[i * 4 + 2] = src[i * 4 + 0];
        rgba[i * 4 + 3] = forceOpaque ? 0xFFu : src[i * 4 + 3];
    }
    glBindTexture(GL_TEXTURE_2D, t.glId);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, (GLsizei)t.width, (GLsizei)t.height, 0,
                 GL_RGBA, GL_UNSIGNED_BYTE, rgba.data());
    if (t.levels != 1u) {
        glGenerateMipmap(GL_TEXTURE_2D);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
    } else {
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    }
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
#else
    (void)t;
#endif
}

static uint32_t CreateTextureObjectInternal(uint32_t w, uint32_t h, uint32_t levels, uint32_t fmt) {
    if (!w) w = 1u;
    if (!h) h = 1u;
    uint32_t handle = g_nextResHandle++;
    TextureRes t;
    t.width = w;
    t.height = h;
    t.format = fmt ? fmt : FMT_A8R8G8B8;
    t.levels = (levels == 0u) ? 0u : levels; // 0 means auto mipchain
    t.hasAlpha = (t.format != FMT_X8R8G8B8 && t.format != FMT_R8G8B8 && t.format != FMT_R5G6B5 && t.format != FMT_X1R5G5B5);
    t.pixelsVa = Recomp_Alloc(w * h * 4u, true);
#ifdef __EMSCRIPTEN__
    if (g_dev.glReady) {
        glGenTextures(1, &t.glId);
        glBindTexture(GL_TEXTURE_2D, t.glId);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, (GLsizei)w, (GLsizei)h, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    }
#endif
    g_textures[handle] = t;
    return AllocComObj(KIND_TEXTURE, g_vtTexture, handle);
}

static void FillCaps8(uint32_t capsPtr) {
    if (!capsPtr) return;
    memset(&g_mem[Recomp_ClampAddr(capsPtr)], 0, 0xD4u);
    MEM32(capsPtr + 0x00) = 1u;          // D3DDEVTYPE_HAL
    MEM32(capsPtr + 0x04) = 0u;          // AdapterOrdinal
    MEM32(capsPtr + 0x08) = 0x00020000u; // Caps
    MEM32(capsPtr + 0x0C) = 0x000A0000u; // Caps2 (CANRENDERWINDOWED | FULLSCREENGAMMA)
    MEM32(capsPtr + 0x14) = 0x80000001u; // PresentationIntervals (ONE | IMMEDIATE)
    MEM32(capsPtr + 0x18) = 1u;          // CursorCaps
    MEM32(capsPtr + 0x1C) = 0x0019AE50u; // DevCaps (HWTRANSFORMANDLIGHT | HWRASTERIZATION | PUREDEVICE)
    MEM32(capsPtr + 0x20) = 0x000008F2u; // PrimitiveMiscCaps
    MEM32(capsPtr + 0x24) = 0x00736191u; // RasterCaps
    MEM32(capsPtr + 0x28) = 0x000000FFu; // ZCmpCaps
    MEM32(capsPtr + 0x2C) = 0x00001FFFu; // SrcBlendCaps
    MEM32(capsPtr + 0x30) = 0x00001FFFu; // DestBlendCaps
    MEM32(capsPtr + 0x34) = 0x000000FFu; // AlphaCmpCaps
    MEM32(capsPtr + 0x38) = 0x00084208u; // ShadeCaps
    MEM32(capsPtr + 0x3C) = 0x00004005u; // TextureCaps (PERSPECTIVE | ALPHA | MIPMAP, no POW2 restriction)
    MEM32(capsPtr + 0x40) = 0x03030300u; // TextureFilterCaps
    MEM32(capsPtr + 0x4C) = 0x0000001Fu; // TextureAddressCaps
    MEM32(capsPtr + 0x54) = 0x0000001Fu; // LineCaps
    MEM32(capsPtr + 0x58) = 4096u;       // MaxTextureWidth
    MEM32(capsPtr + 0x5C) = 4096u;       // MaxTextureHeight
    MEM32(capsPtr + 0x64) = 4096u;       // MaxTextureRepeat
    MEM32(capsPtr + 0x68) = 4096u;       // MaxTextureAspectRatio
    MEM32(capsPtr + 0x6C) = 16u;         // MaxAnisotropy
    MEMF32(capsPtr + 0x70) = 1e10f;      // MaxVertexW
    MEMF32(capsPtr + 0x74) = -1e8f;
    MEMF32(capsPtr + 0x78) = -1e8f;
    MEMF32(capsPtr + 0x7C) = 1e8f;
    MEMF32(capsPtr + 0x80) = 1e8f;
    MEM32(capsPtr + 0x88) = 0x000000FFu; // StencilCaps
    MEM32(capsPtr + 0x8C) = 0x00080008u; // FVFCaps
    MEM32(capsPtr + 0x90) = 0x03FFFFFFu; // TextureOpCaps
    MEM32(capsPtr + 0x94) = 4u;          // MaxTextureBlendStages
    MEM32(capsPtr + 0x98) = 4u;          // MaxSimultaneousTextures
    MEM32(capsPtr + 0x9C) = 0x0000003Bu; // VertexProcessingCaps
    MEM32(capsPtr + 0xA0) = 8u;          // MaxActiveLights
    MEM32(capsPtr + 0xA4) = 6u;          // MaxUserClipPlanes
    MEM32(capsPtr + 0xA8) = 4u;          // MaxVertexBlendMatrices
    MEMF32(capsPtr + 0xB0) = 64.0f;      // MaxPointSize
    MEM32(capsPtr + 0xB4) = 0x000FFFFFu; // MaxPrimitiveCount
    MEM32(capsPtr + 0xB8) = 0x000FFFFFu; // MaxVertexIndex
    MEM32(capsPtr + 0xBC) = 8u;          // MaxStreams
    MEM32(capsPtr + 0xC0) = 256u;        // MaxStreamStride
    MEM32(capsPtr + 0xC4) = 0xFFFE0101u; // VertexShaderVersion 1.1
    MEM32(capsPtr + 0xC8) = 96u;         // MaxVertexShaderConst
    MEM32(capsPtr + 0xCC) = 0xFFFF0101u; // PixelShaderVersion 1.1
    MEMF32(capsPtr + 0xD0) = 8.0f;       // MaxPixelShaderValue
}

static void FillSurfaceDesc(uint32_t descPtr, uint32_t w, uint32_t h, uint32_t fmt, uint32_t rtype) {
    if (!descPtr) return;
    memset(&g_mem[Recomp_ClampAddr(descPtr)], 0, 0x20u);
    MEM32(descPtr + 0x00) = fmt;         // Format
    MEM32(descPtr + 0x04) = rtype;       // Type
    MEM32(descPtr + 0x08) = 0u;          // Usage
    MEM32(descPtr + 0x0C) = 1u;          // Pool (MANAGED)
    MEM32(descPtr + 0x10) = w * h * 4u;  // Size
    MEM32(descPtr + 0x14) = 0u;          // MultiSampleType
    MEM32(descPtr + 0x18) = w;           // Width  (+0x18!)
    MEM32(descPtr + 0x1C) = h;           // Height (+0x1C!)
}

#ifdef __EMSCRIPTEN__
static GLenum MapCmpFunc(uint32_t f) {
    switch (f) {
        case 1: return GL_NEVER;
        case 2: return GL_LESS;
        case 3: return GL_EQUAL;
        case 4: return GL_LEQUAL;
        case 5: return GL_GREATER;
        case 6: return GL_NOTEQUAL;
        case 7: return GL_GEQUAL;
        case 8: default: return GL_ALWAYS;
    }
}

static GLenum MapBlendFactor(uint32_t b) {
    switch (b) {
        case 1:  return GL_ZERO;
        case 2:  return GL_ONE;
        case 3:  return GL_SRC_COLOR;
        case 4:  return GL_ONE_MINUS_SRC_COLOR;
        case 5:  return GL_SRC_ALPHA;
        case 6:  return GL_ONE_MINUS_SRC_ALPHA;
        case 7:  return GL_DST_ALPHA;
        case 8:  return GL_ONE_MINUS_DST_ALPHA;
        case 9:  return GL_DST_COLOR;
        case 10: return GL_ONE_MINUS_DST_COLOR;
        case 11: return GL_SRC_ALPHA_SATURATE;
        case 12: return GL_SRC_ALPHA;
        case 13: return GL_ONE_MINUS_SRC_ALPHA;
        default: return GL_ONE;
    }
}

static GLenum MapPrimMode(uint32_t prim) {
    switch (prim) {
        case 1: return GL_POINTS;
        case 2: return GL_LINES;
        case 3: return GL_LINE_STRIP;
        case 4: return GL_TRIANGLES;
        case 5: return GL_TRIANGLE_STRIP;
        case 6: return GL_TRIANGLE_FAN;
        default: return GL_TRIANGLES;
    }
}

static GLsizei PrimVertCount(uint32_t prim, uint32_t primCount) {
    switch (prim) {
        case 1: return (GLsizei)primCount;
        case 2: return (GLsizei)(primCount * 2u);
        case 3: return (GLsizei)(primCount + 1u);
        case 4: return (GLsizei)(primCount * 3u);
        case 5:
        case 6: return (GLsizei)(primCount + 2u);
        default: return (GLsizei)(primCount * 3u);
    }
}

static GLint MapAddressMode(uint32_t a) {
    switch (a) {
        case 2:  return GL_MIRRORED_REPEAT;
        case 3:
        case 4:  return GL_CLAMP_TO_EDGE;
        default: return GL_REPEAT;
    }
}

// Binds state & uniforms right before glDrawArrays / glDrawElements
static void PrepareDrawState(bool isRhw, bool hasNormal) {
    glUseProgram(g_prog);
    glBindVertexArray(g_vao);

    // Viewport (invert Y if sub-viewport, full window typically 0,0,w,h)
    int glY = g_dev.height - (int)(g_dev.vpY + g_dev.vpH);
    glViewport((GLint)g_dev.vpX, glY, (GLsizei)g_dev.vpW, (GLsizei)g_dev.vpH);
    glDepthRangef(g_dev.vpMinZ, g_dev.vpMaxZ);
    glUniform4f(g_u.uViewport, (float)g_dev.vpX, (float)g_dev.vpY, (float)g_dev.vpW, (float)g_dev.vpH);

    // Matrices: D3D8 v' = v * W * V * P (row-major, translation at m[12..14]).
    // Passing row-major M with transpose=GL_FALSE loads m[12..14] directly into GLSL column 3,
    // so GLSL column-vector multiplication uMVP * vec4(pos, 1.0) equals D3D8 row-vector pos * M!
    float wv[16], wvp[16];
    MulRowMajor4x4(g_dev.world, g_dev.view, wv);
    MulRowMajor4x4(wv, g_dev.proj, wvp);
    glUniformMatrix4fv(g_u.uMVP, 1, GL_FALSE, wvp);
    glUniformMatrix4fv(g_u.uWorld, 1, GL_FALSE, g_dev.world);

    glUniform1i(g_u.uIsRhw, isRhw ? 1 : 0);
    glUniform1i(g_u.uHasNormal, hasNormal ? 1 : 0);
    glUniform1i(g_u.uLighting, g_dev.rs[137] ? 1 : 0);
    glUniform1i(g_u.uColorVertex, g_dev.rs[141] ? 1 : 0);
    glUniform1i(g_u.uDiffSrc, (int)g_dev.rs[145]);
    glUniform1i(g_u.uAmbSrc,  (int)g_dev.rs[147]);
    glUniform1i(g_u.uEmisSrc, (int)g_dev.rs[148]);

    float amb[4];
    ColorDwordToRgba(g_dev.rs[139], amb);
    glUniform3f(g_u.uGlobalAmbient, amb[0], amb[1], amb[2]);
    glUniform4fv(g_u.uMatDiffuse, 1, g_dev.matDiffuse);
    glUniform3fv(g_u.uMatAmbient, 1, g_dev.matAmbient);
    glUniform3fv(g_u.uMatEmissive, 1, g_dev.matEmissive);

    // Active lights (pack enabled lights into 0..nLights-1)
    if (g_dev.rs[137] && hasNormal && !isRhw) {
        int nL = 0;
        int lType[8] = {};
        float lPos[24] = {}, lDir[24] = {}, lDiff[24] = {}, lAmb[24] = {}, lAtt[24] = {}, lRng[8] = {};
        for (int i = 0; i < 8; ++i) {
            const LightState& L = g_dev.lights[i];
            if (!L.enabled) continue;
            lType[nL] = (int)L.type;
            memcpy(&lPos[nL * 3], L.position, 12);
            memcpy(&lDir[nL * 3], L.direction, 12);
            memcpy(&lDiff[nL * 3], L.diffuse, 12);
            memcpy(&lAmb[nL * 3], L.ambient, 12);
            memcpy(&lAtt[nL * 3], L.atten, 12);
            lRng[nL] = L.range;
            nL++;
        }
        glUniform1i(g_u.uLightCount, nL);
        if (nL > 0) {
            glUniform1iv(g_u.uLightType, nL, lType);
            glUniform3fv(g_u.uLightPos, nL, lPos);
            glUniform3fv(g_u.uLightDir, nL, lDir);
            glUniform3fv(g_u.uLightDiffuse, nL, lDiff);
            glUniform3fv(g_u.uLightAmbient, nL, lAmb);
            glUniform3fv(g_u.uLightAtten, nL, lAtt);
            glUniform1fv(g_u.uLightRange, nL, lRng);
        }
    } else {
        glUniform1i(g_u.uLightCount, 0);
    }

    // Depth state
    if (g_dev.rs[7]) {
        glEnable(GL_DEPTH_TEST);
        glDepthFunc(MapCmpFunc(g_dev.rs[23]));
    } else {
        glDisable(GL_DEPTH_TEST);
    }
    glDepthMask(g_dev.rs[14] ? GL_TRUE : GL_FALSE);

    // Color write mask
    uint32_t cw = g_dev.rs[168];
    glColorMask((cw & 1) ? GL_TRUE : GL_FALSE,
                (cw & 2) ? GL_TRUE : GL_FALSE,
                (cw & 4) ? GL_TRUE : GL_FALSE,
                (cw & 8) ? GL_TRUE : GL_FALSE);

    // Alpha blend
    if (g_dev.rs[27]) {
        glEnable(GL_BLEND);
        uint32_t sb = g_dev.rs[19], db = g_dev.rs[20];
        if (sb == 12) { sb = 5; db = 6; }
        else if (sb == 13) { sb = 6; db = 5; }
        glBlendFunc(MapBlendFactor(sb), MapBlendFactor(db));
        GLenum bop = GL_FUNC_ADD;
        if (g_dev.rs[171] == 2) bop = GL_FUNC_SUBTRACT;
        else if (g_dev.rs[171] == 3) bop = GL_FUNC_REVERSE_SUBTRACT;
        else if (g_dev.rs[171] == 4) bop = GL_MIN;
        else if (g_dev.rs[171] == 5) bop = GL_MAX;
        glBlendEquation(bop);
    } else {
        glDisable(GL_BLEND);
    }

    // Culling:
    // Note: WebGL screen Y is bottom-up while D3D8 projection maps +Y up in 3D RH and -Y down in 2D ortho.
    // Let's check winding: a standard D3D8 triangle (v0, v1, v2) that is CW in D3D window coords (Y down)
    // is CCW in OpenGL NDC/window coords (Y up)!
    // Wait: in D3D8:
    //   windowX = (ndcX + 1)*0.5*W
    //   windowY = (1 - ndcY)*0.5*H  (Y-flip vs NDC!)
    // In WebGL:
    //   windowX = (ndcX + 1)*0.5*W
    //   windowY = (ndcY + 1)*0.5*H  (NO Y-flip vs NDC!)
    // Because D3D8 flips Y from NDC to window while WebGL does NOT, a triangle with D3D window-space CW
    // has NEGATIVE signed area in NDC -> which in WebGL (no Y-flip) is ALSO CW in WebGL window space!
    // Let's verify!
    // Suppose v0=(0,0), v1=(0,1), v2=(1,0) in NDC:
    //   In D3D window (Y down): w0=(W/2, H/2), w1=(W/2, 0), w2=(W, H/2).
    //   Vector w0->w1 = (0, -H/2) [up on screen], w0->w2 = (+W/2, 0) [right on screen].
    //   From up to right is CLOCKWISE (D3DCULL_CW culls CW)!
    //   In WebGL window (Y up): g0=(W/2, H/2), g1=(W/2, H), g2=(W, H/2).
    //   Vector g0->g1 = (0, +H/2) [up on screen], g0->g2 = (+W/2, 0) [right on screen].
    //   In standard math (X right, Y up), cross((0,1), (1,0)) = -1 < 0 -> CLOCKWISE (GL_CW)!
    //   YES! D3DCULL_CW culls GL_CW, and D3DCULL_CCW culls GL_CCW (except for XYZRHW where we flipped ny = 1 - y)!
    uint32_t cull = g_dev.rs[22];
    if (cull == 1u || isRhw) {
        glDisable(GL_CULL_FACE);
    } else {
        glEnable(GL_CULL_FACE);
        glCullFace(GL_BACK);
        // If we want to cull CW (cull==2), then CCW is front (GL_CCW).
        // If we want to cull CCW (cull==3), then CW is front (GL_CW).
        glFrontFace((cull == 2u) ? GL_CCW : GL_CW);
    }

    // Polygon offset (ZBIAS = 47)
    int32_t zbias = (int32_t)g_dev.rs[47];
    if (zbias != 0) {
        glEnable(GL_POLYGON_OFFSET_FILL);
        glPolygonOffset(-(float)zbias * 0.5f, -(float)zbias * 2.0f);
    } else {
        glDisable(GL_POLYGON_OFFSET_FILL);
    }

    // Alpha test
    glUniform1i(g_u.uAlphaTest, g_dev.rs[15] ? 1 : 0);
    glUniform1i(g_u.uAlphaFunc, (int)g_dev.rs[25]);
    glUniform1f(g_u.uAlphaRef,  (float)(g_dev.rs[24] & 0xFFu) / 255.0f);

    // Fog
    glUniform1i(g_u.uFogEnable, g_dev.rs[28] ? 1 : 0);
    if (g_dev.rs[28]) {
        float fc[4];
        ColorDwordToRgba(g_dev.rs[34], fc);
        glUniform3f(g_u.uFogColor, fc[0], fc[1], fc[2]);
        float fStart = 0.0f, fEnd = 1000.0f;
        memcpy(&fStart, &g_dev.rs[36], 4);
        memcpy(&fEnd,   &g_dev.rs[37], 4);
        glUniform2f(g_u.uFogParams, fStart, fEnd);
    }

    // Texture factor & stages 0..1
    float tf[4];
    ColorDwordToRgba(g_dev.rs[60], tf);
    glUniform4fv(g_u.uTFactor, 1, tf);

    GLint stageOp[4]   = { (GLint)g_dev.stages[0].colorOp, (GLint)g_dev.stages[0].alphaOp,
                           (GLint)g_dev.stages[1].colorOp, (GLint)g_dev.stages[1].alphaOp };
    GLint stageArgs[8] = { (GLint)g_dev.stages[0].colorArg1, (GLint)g_dev.stages[0].colorArg2,
                           (GLint)g_dev.stages[0].alphaArg1, (GLint)g_dev.stages[0].alphaArg2,
                           (GLint)g_dev.stages[1].colorArg1, (GLint)g_dev.stages[1].colorArg2,
                           (GLint)g_dev.stages[1].alphaArg1, (GLint)g_dev.stages[1].alphaArg2 };
    int hasTex[2] = { 0, 0 };
    int uvIdx[2]  = { (int)(g_dev.stages[0].texCoordIndex & 7u), (int)(g_dev.stages[1].texCoordIndex & 7u) };

    for (int s = 0; s < 2; ++s) {
        glActiveTexture(GL_TEXTURE0 + s);
        auto it = g_textures.find(g_dev.stages[s].texHandle);
        if (it != g_textures.end() && it->second.glId != 0) {
            hasTex[s] = 1;
            glBindTexture(GL_TEXTURE_2D, it->second.glId);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, MapAddressMode(g_dev.stages[s].addressU));
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, MapAddressMode(g_dev.stages[s].addressV));
            GLint magF = (g_dev.stages[s].magFilter == 1u) ? GL_NEAREST : GL_LINEAR;
            GLint minF = (g_dev.stages[s].minFilter == 1u) ? GL_NEAREST : GL_LINEAR;
            if (it->second.levels != 1u && g_dev.stages[s].mipFilter != 0u) {
                minF = (g_dev.stages[s].minFilter == 1u) ? GL_NEAREST_MIPMAP_NEAREST : GL_LINEAR_MIPMAP_LINEAR;
            }
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, magF);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, minF);
        } else {
            glBindTexture(GL_TEXTURE_2D, g_whiteTex);
        }
    }
    glActiveTexture(GL_TEXTURE0);

    glUniform2iv(g_u.uStageOp, 2, stageOp);
    glUniform4iv(g_u.uStageArgs, 2, stageArgs);
    glUniform2i(g_u.uStageHasTex, hasTex[0], hasTex[1]);
    glUniform2i(g_u.uStageUVIdx, uvIdx[0], uvIdx[1]);
}

// Decodes arbitrary D3D8 FVF layout onto attribute locations 0..4 (with baseByteOffset inside bound VBO)
static void BindFvfAttributes(uint32_t fvf, uint32_t stride, uintptr_t baseOffset, bool& outIsRhw, bool& outHasNormal) {
    glBindVertexArray(g_vao);
    uintptr_t off = baseOffset;
    uint32_t posType = fvf & 0x0Eu;
    outIsRhw = (posType == 0x04u);
    if (outIsRhw) {
        glEnableVertexAttribArray(0);
        glVertexAttribPointer(0, 4, GL_FLOAT, GL_FALSE, (GLsizei)stride, (const void*)off);
        off += 16u;
    } else {
        glEnableVertexAttribArray(0);
        glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, (GLsizei)stride, (const void*)off);
        off += 12u;
    }

    outHasNormal = (fvf & 0x10u) != 0;
    if (outHasNormal) {
        glEnableVertexAttribArray(1);
        glVertexAttribPointer(1, 3, GL_FLOAT, GL_FALSE, (GLsizei)stride, (const void*)off);
        off += 12u;
    } else {
        glDisableVertexAttribArray(1);
        glVertexAttrib3f(1, 0.0f, 1.0f, 0.0f);
    }

    if (fvf & 0x20u) off += 4u; // D3DFVF_PSIZE

    if (fvf & 0x40u) { // D3DFVF_DIFFUSE (BGRA bytes)
        glEnableVertexAttribArray(2);
        glVertexAttribPointer(2, 4, GL_UNSIGNED_BYTE, GL_TRUE, (GLsizei)stride, (const void*)off);
        off += 4u;
    } else {
        glDisableVertexAttribArray(2);
        glVertexAttrib4f(2, 1.0f, 1.0f, 1.0f, 1.0f);
    }

    if (fvf & 0x80u) off += 4u; // D3DFVF_SPECULAR

    uint32_t texCount = (fvf & 0xF00u) >> 8u;
    if (texCount >= 1u) {
        glEnableVertexAttribArray(3);
        glVertexAttribPointer(3, 2, GL_FLOAT, GL_FALSE, (GLsizei)stride, (const void*)off);
        off += 8u;
    } else {
        glDisableVertexAttribArray(3);
        glVertexAttrib2f(3, 0.0f, 0.0f);
    }

    if (texCount >= 2u) {
        glEnableVertexAttribArray(4);
        glVertexAttribPointer(4, 2, GL_FLOAT, GL_FALSE, (GLsizei)stride, (const void*)off);
    } else {
        // If stage 1 uses UV0 (texCoordIndex == 0), shader reads vUV0 anyway; default vUV1 = 0
        glDisableVertexAttribArray(4);
        glVertexAttrib2f(4, 0.0f, 0.0f);
    }
}
#endif

// ============================================================================
// Common COM IUnknown / Resource Methods
// ============================================================================
static void M_StubOk() { eax = D3D_OK_VAL; }
static void M_QueryInterface() {
    uint32_t ppv = Param(1);
    if (ppv) MEM32(ppv) = Self();
    uint32_t self = Self();
    if (self) MEM32(self + 0x04) = MEM32(self + 0x04) + 1u;
    eax = D3D_OK_VAL;
}
static void M_AddRef() {
    uint32_t self = Self();
    uint32_t refs = self ? (MEM32(self + 0x04) + 1u) : 1u;
    if (self) MEM32(self + 0x04) = refs;
    eax = refs;
}
static void M_Release() {
    uint32_t self = Self();
    if (!self) { eax = 0; return; }
    uint32_t refs = MEM32(self + 0x04);
    if (refs > 0) refs--;
    MEM32(self + 0x04) = refs;
    if (refs == 0) {
        uint32_t handle = MEM32(self + 0x08);
        ObjKind kind = (ObjKind)(uint32_t)MEM32(self + 0x0C);
        if (kind == KIND_TEXTURE) {
            auto it = g_textures.find(handle);
            if (it != g_textures.end()) {
#ifdef __EMSCRIPTEN__
                if (it->second.glId) glDeleteTextures(1, &it->second.glId);
#endif
                if (it->second.pixelsVa) Recomp_Free(it->second.pixelsVa);
                g_textures.erase(it);
            }
            g_freeObjs.push_back(self);
        } else if (kind == KIND_VB || kind == KIND_IB) {
            auto it = g_buffers.find(handle);
            if (it != g_buffers.end()) {
#ifdef __EMSCRIPTEN__
                if (it->second.glId) glDeleteBuffers(1, &it->second.glId);
#endif
                if (it->second.dataVa) Recomp_Free(it->second.dataVa);
                g_buffers.erase(it);
            }
            g_freeObjs.push_back(self);
        } else if (kind == KIND_SURFACE) {
            auto it = g_surfaces.find(handle);
            if (it != g_surfaces.end()) {
                if (it->second.ownsPixels && it->second.pixelsVa) {
                    Recomp_Free(it->second.pixelsVa);
                }
                g_surfaces.erase(it);
            }
            g_freeObjs.push_back(self);
        }
    }
    eax = refs;
}
static void M_GetDevice() {
    uint32_t outPtr = Param(0);
    if (outPtr) MEM32(outPtr) = g_deviceSingleton;
    if (g_deviceSingleton) MEM32(g_deviceSingleton + 0x04) = MEM32(g_deviceSingleton + 0x04) + 1u;
    eax = D3D_OK_VAL;
}

// ============================================================================
// IDirect3D8 Methods
// ============================================================================
static void M_D3D8_GetAdapterCount() { eax = 1u; }
static void M_D3D8_GetAdapterIdentifier() {
    uint32_t pIdent = Param(2);
    if (pIdent) {
        memset(&g_mem[Recomp_ClampAddr(pIdent)], 0, 0x42Cu);
        strcpy((char*)&g_mem[Recomp_ClampAddr((pIdent + 0x000))], "WebGL2");
        strcpy((char*)&g_mem[Recomp_ClampAddr((pIdent + 0x200))], "WebGL 2.0 Direct3D 8 Hardware Accelerator");
        MEM32(pIdent + 0x408) = 0x10DEu; // VendorId
        MEM32(pIdent + 0x40C) = 0x0200u; // DeviceId
    }
    eax = D3D_OK_VAL;
}
static void M_D3D8_GetAdapterModeCount() { eax = NUM_MODES; }
static void M_D3D8_EnumAdapterModes() {
    uint32_t modeIdx = Param(1), pMode = Param(2);
    if (!pMode || modeIdx >= NUM_MODES) { eax = D3DERR_INVALIDCALL_V; return; }
    MEM32(pMode + 0x00) = kModes[modeIdx].w;
    MEM32(pMode + 0x04) = kModes[modeIdx].h;
    MEM32(pMode + 0x08) = 60u;
    MEM32(pMode + 0x0C) = kModes[modeIdx].fmt;
    eax = D3D_OK_VAL;
}
static void M_D3D8_GetAdapterDisplayMode() {
    uint32_t pMode = Param(1);
    if (pMode) {
        // Report a standard 1920x1080 desktop display mode so game.exe never clamps
        // windowed 1024x768 from Azangara.cfg down to 640x480.
        MEM32(pMode + 0x00) = 1920u;
        MEM32(pMode + 0x04) = 1080u;
        MEM32(pMode + 0x08) = 60u;
        MEM32(pMode + 0x0C) = FMT_X8R8G8B8;
    }
    eax = D3D_OK_VAL;
}
static void M_D3D8_CheckDeviceType()             { eax = D3D_OK_VAL; }
static void M_D3D8_CheckDeviceFormat() {
    // (Adapter, DeviceType, AdapterFormat, Usage, RType, CheckFormat)
    uint32_t rtype = Param(4);
    uint32_t fmt   = Param(5);
    if (rtype == 3u) { // D3DRTYPE_TEXTURE
        switch (fmt) {
            case FMT_A8R8G8B8:
            case FMT_X8R8G8B8:
            case FMT_R5G6B5:
            case FMT_X1R5G5B5:
            case 25u: // D3DFMT_A1R5G5B5
            case 26u: // D3DFMT_A4R4G4B4
            case FOURCC_DXT1:
            case FOURCC_DXT3:
            case FOURCC_DXT5:
                eax = D3D_OK_VAL;
                return;
            default:
                // Reject D3DFMT_R8G8B8 (20) & unsupported formats like real D3D8 GPUs,
                // so game.exe selects A8R8G8B8 (21) for alpha and X8R8G8B8 (22) for opaque!
                eax = D3DERR_NOTAVAILABLE_V;
                return;
        }
    }
    eax = D3D_OK_VAL;
}
static void M_D3D8_CheckDeviceMultiSampleType()  { eax = D3D_OK_VAL; }
static void M_D3D8_CheckDepthStencilMatch()      { eax = D3D_OK_VAL; }
static void M_D3D8_GetDeviceCaps() {
    FillCaps8(Param(2));
    eax = D3D_OK_VAL;
}
static void M_D3D8_GetAdapterMonitor() { eax = 0x00010001u; }
static void M_D3D8_CreateDevice() {
    // (Adapter, DeviceType, hFocusWindow, BehaviorFlags, pPresentationParameters, ppReturnedDeviceInterface)
    uint32_t pPP = Param(4);
    uint32_t ppOut = Param(5);
    uint32_t bw = 0, bh = 0;
    if (pPP) {
        bw = MEM32(pPP + 0x00);
        bh = MEM32(pPP + 0x04);
    }
    // In windowed mode (r_fullscreen=0), game.exe leaves BackBufferWidth/Height = 0;
    // honor the configured r_width (0x0067CB60) / r_height (0x0067CB64) cvars from Azangara.cfg!
    if (bw == 0 || bh == 0) {
        uint32_t rwVar = MEM32(0x0067CB60u);
        uint32_t rhVar = MEM32(0x0067CB64u);
        if (rwVar && rhVar) {
            int cw = (int)MEMF32(rwVar + 0x0Cu);
            int ch = (int)MEMF32(rhVar + 0x0Cu);
            if (cw >= 320 && cw <= 3840 && ch >= 240 && ch <= 2160) {
                bw = (uint32_t)cw;
                bh = (uint32_t)ch;
            }
        }
    }
    if (bw > 0 && bh > 0) {
        D3d8_OnResize((int)bw, (int)bh);
    }
    InitDefaultRenderStates();
    if (!g_deviceSingleton) {
        g_deviceSingleton = AllocComObj(KIND_DEVICE, g_vtDevice, 1u);
    } else {
        MEM32(g_deviceSingleton + 0x04) = MEM32(g_deviceSingleton + 0x04) + 1u;
    }
    if (ppOut) MEM32(ppOut) = g_deviceSingleton;
    MEM32(0x00695C74u) = g_deviceSingleton;
    if (g_d3d8LifecycleCb) g_d3d8LifecycleCb(1, g_deviceSingleton);
    eax = D3D_OK_VAL;
}

// ============================================================================
// IDirect3DDevice8 Methods
// ============================================================================
static void M_Dev_TestCooperativeLevel()   { eax = D3D_OK_VAL; }
static void M_Dev_GetAvailableTextureMem() { eax = 256u * 1024u * 1024u; }
static void M_Dev_GetDirect3D() {
    uint32_t ppOut = Param(0);
    if (ppOut) MEM32(ppOut) = g_d3d8Singleton;
    if (g_d3d8Singleton) MEM32(g_d3d8Singleton + 0x04) = MEM32(g_d3d8Singleton + 0x04) + 1u;
    eax = D3D_OK_VAL;
}
static void M_Dev_GetDeviceCaps() {
    FillCaps8(Param(0));
    eax = D3D_OK_VAL;
}
static void M_Dev_GetDisplayMode() {
    uint32_t pMode = Param(0);
    if (pMode) {
        MEM32(pMode + 0x00) = (uint32_t)g_dev.width;
        MEM32(pMode + 0x04) = (uint32_t)g_dev.height;
        MEM32(pMode + 0x08) = 60u;
        MEM32(pMode + 0x0C) = FMT_X8R8G8B8;
    }
    eax = D3D_OK_VAL;
}
static void M_Dev_Reset() {
    if (g_d3d8LifecycleCb && g_deviceSingleton) g_d3d8LifecycleCb(2, g_deviceSingleton);
    uint32_t pPP = Param(0);
    if (pPP) {
        uint32_t bw = MEM32(pPP + 0x00);
        uint32_t bh = MEM32(pPP + 0x04);
        if (bw > 0 && bh > 0) D3d8_OnResize((int)bw, (int)bh);
    }
    InitDefaultRenderStates();
    if (g_d3d8LifecycleCb && g_deviceSingleton) g_d3d8LifecycleCb(3, g_deviceSingleton);
    eax = D3D_OK_VAL;
}
static void M_Dev_Present() {
#ifdef __EMSCRIPTEN__
    if (g_dev.glReady) glFlush();
#endif
    eax = D3D_OK_VAL;
}
static void ReturnDeviceSurface(uint32_t ppSurf, uint32_t format) {
    if (!ppSurf || ppSurf > Recomp_MemLimit() - sizeof(uint32_t)) {
        eax = D3DERR_INVALIDCALL_V;
        return;
    }
    const uint32_t h = g_nextResHandle;
    const uint32_t obj = AllocComObj(KIND_SURFACE, g_vtSurface, h);
    MEM32(ppSurf) = obj;
    if (!obj) {
        eax = 0x8007000Eu; // E_OUTOFMEMORY
        return;
    }
    ++g_nextResHandle;
    SurfaceRes s;
    s.width = (uint32_t)g_dev.width;
    s.height = (uint32_t)g_dev.height;
    s.format = format;
    g_surfaces[h] = s;
    eax = D3D_OK_VAL;
}
static void M_Dev_GetBackBuffer() {
    ReturnDeviceSurface(Param(2), FMT_X8R8G8B8);
}
static void M_Dev_GetRenderTarget() {
    ReturnDeviceSurface(Param(0), FMT_X8R8G8B8);
}
static void M_Dev_GetDepthStencilSurface() {
    ReturnDeviceSurface(Param(0), FMT_D24S8);
}
static void M_Dev_CreateTexture() {
    // (Width, Height, Levels, Usage, Format, Pool, ppTexture)
    uint32_t w = Param(0), h = Param(1), levels = Param(2), fmt = Param(4), ppTex = Param(6);
    uint32_t obj = CreateTextureObjectInternal(w, h, levels, fmt);
    if (ppTex) MEM32(ppTex) = obj;
    eax = obj ? D3D_OK_VAL : D3DERR_INVALIDCALL_V;
}
static void M_Dev_CreateImageSurface() {
    // (Width, Height, Format, ppSurface)
    uint32_t w = Param(0), h = Param(1), fmt = Param(2), ppSurf = Param(3);
    if (!w) w = 1u;
    if (!h) h = 1u;
    uint32_t sh = g_nextResHandle++;
    SurfaceRes s;
    s.width = w;
    s.height = h;
    s.format = fmt ? fmt : FMT_A8R8G8B8;
    s.pixelsVa = Recomp_Alloc(w * h * 4u, true);
    s.ownsPixels = true;
    g_surfaces[sh] = s;
    uint32_t obj = AllocComObj(KIND_SURFACE, g_vtSurface, sh);
    if (ppSurf) MEM32(ppSurf) = obj;
    eax = obj ? D3D_OK_VAL : D3DERR_INVALIDCALL_V;
}
static void M_Dev_CopyRects() {
    // (pSourceSurface, pSourceRectsArray, cRects, pDestinationSurface, pDestPointsArray)
    uint32_t srcObj = Param(0), dstObj = Param(3);
    D3dx8_LoadSurfaceFromSurface(dstObj, 0, 0, srcObj, 0, 0, 1u, 0);
    eax = D3D_OK_VAL;
}
static void M_Dev_CreateVertexBuffer() {
    // (Length, Usage, FVF, Pool, ppVertexBuffer)
    uint32_t len = Param(0), usage = Param(1), fvf = Param(2), ppVB = Param(4);
    if (!len) len = 16u;
    uint32_t bh = g_nextResHandle++;
    BufferRes b;
    b.bytes = len;
    b.usage = usage;
    b.fvf = fvf;
    b.dataVa = Recomp_Alloc(len, true);
#ifdef __EMSCRIPTEN__
    if (g_dev.glReady) glGenBuffers(1, &b.glId);
#endif
    g_buffers[bh] = b;
    uint32_t obj = AllocComObj(KIND_VB, g_vtVB, bh);
    if (ppVB) MEM32(ppVB) = obj;
    eax = obj ? D3D_OK_VAL : D3DERR_INVALIDCALL_V;
}
static void M_Dev_CreateIndexBuffer() {
    // (Length, Usage, Format, Pool, ppIndexBuffer)
    uint32_t len = Param(0), usage = Param(1), fmt = Param(2), ppIB = Param(4);
    if (!len) len = 16u;
    uint32_t bh = g_nextResHandle++;
    BufferRes b;
    b.bytes = len;
    b.usage = usage;
    b.format = fmt;
    b.isIndex32 = (fmt == FMT_INDEX32);
    b.dataVa = Recomp_Alloc(len, true);
#ifdef __EMSCRIPTEN__
    if (g_dev.glReady) glGenBuffers(1, &b.glId);
#endif
    g_buffers[bh] = b;
    uint32_t obj = AllocComObj(KIND_IB, g_vtIB, bh);
    if (ppIB) MEM32(ppIB) = obj;
    eax = obj ? D3D_OK_VAL : D3DERR_INVALIDCALL_V;
}
static void (*g_beforeEndSceneCb)() = nullptr;

static void M_Dev_BeginScene() { eax = D3D_OK_VAL; }
static void M_Dev_EndScene()   {
    if (g_beforeEndSceneCb) g_beforeEndSceneCb();
    eax = D3D_OK_VAL;
}
static void M_Dev_Clear() {
    // (Count, pRects, Flags, Color, Z, Stencil)
    uint32_t flags = Param(2), color = Param(3), zBits = Param(4), stencil = Param(5);
#ifdef __EMSCRIPTEN__
    if (g_dev.glReady) {
        GLuint mask = 0;
        if (flags & 1u) {
            float c[4];
            ColorDwordToRgba(color, c);
            glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
            glClearColor(c[0], c[1], c[2], c[3]);
            mask |= GL_COLOR_BUFFER_BIT;
        }
        if (flags & 2u) {
            float zVal = 1.0f;
            memcpy(&zVal, &zBits, 4);
            glDepthMask(GL_TRUE);
            glClearDepthf(zVal);
            mask |= GL_DEPTH_BUFFER_BIT;
        }
        if (flags & 4u) {
            glClearStencil((GLint)stencil);
            mask |= GL_STENCIL_BUFFER_BIT;
        }
        if (mask) glClear(mask);
    }
#else
    (void)flags; (void)color; (void)zBits; (void)stencil;
#endif
    eax = D3D_OK_VAL;
}
static float* SelectMatrixSlot(uint32_t state) {
    if (state == 256u) return g_dev.world;
    if (state == 2u)   return g_dev.view;
    if (state == 3u)   return g_dev.proj;
    if (state == 16u)  return g_dev.texMat[0];
    if (state == 17u)  return g_dev.texMat[1];
    return nullptr;
}
static void M_Dev_SetTransform() {
    float* dst = SelectMatrixSlot(Param(0));
    uint32_t srcPtr = Param(1);
    if (dst && srcPtr) memcpy(dst, &g_mem[Recomp_ClampAddr(srcPtr)], 64);
    eax = D3D_OK_VAL;
}
static void M_Dev_GetTransform() {
    const float* src = SelectMatrixSlot(Param(0));
    uint32_t dstPtr = Param(1);
    if (src && dstPtr) memcpy(&g_mem[Recomp_ClampAddr(dstPtr)], src, 64);
    eax = D3D_OK_VAL;
}
static void M_Dev_MultiplyTransform() {
    // D3D8 spec: Current = Source * Current! (Look at Render.h: world = given * world)
    float* dst = SelectMatrixSlot(Param(0));
    uint32_t srcPtr = Param(1);
    if (dst && srcPtr) {
        const float* m = (const float*)&g_mem[Recomp_ClampAddr(srcPtr)];
        MulRowMajor4x4(m, dst, dst);
    }
    eax = D3D_OK_VAL;
}
static void M_Dev_SetViewport() {
    uint32_t vp = Param(0);
    if (vp) {
        g_dev.vpX = MEM32(vp + 0x00);
        g_dev.vpY = MEM32(vp + 0x04);
        g_dev.vpW = MEM32(vp + 0x08);
        g_dev.vpH = MEM32(vp + 0x0C);
        g_dev.vpMinZ = MEMF32(vp + 0x10);
        g_dev.vpMaxZ = MEMF32(vp + 0x14);
    }
    eax = D3D_OK_VAL;
}
static void M_Dev_GetViewport() {
    uint32_t vp = Param(0);
    if (vp) {
        MEM32(vp + 0x00) = g_dev.vpX;
        MEM32(vp + 0x04) = g_dev.vpY;
        MEM32(vp + 0x08) = g_dev.vpW;
        MEM32(vp + 0x0C) = g_dev.vpH;
        MEMF32(vp + 0x10) = g_dev.vpMinZ;
        MEMF32(vp + 0x14) = g_dev.vpMaxZ;
    }
    eax = D3D_OK_VAL;
}
static void M_Dev_SetMaterial() {
    uint32_t pMat = Param(0);
    if (pMat) {
        const float* f = (const float*)&g_mem[Recomp_ClampAddr(pMat)];
        memcpy(g_dev.matDiffuse,  &f[0],  16);
        memcpy(g_dev.matAmbient,  &f[4],  16);
        memcpy(g_dev.matSpecular, &f[8],  16);
        memcpy(g_dev.matEmissive, &f[12], 16);
        g_dev.matPower = f[16];
    }
    eax = D3D_OK_VAL;
}
static void M_Dev_GetMaterial() {
    uint32_t pMat = Param(0);
    if (pMat) {
        float* f = (float*)&g_mem[Recomp_ClampAddr(pMat)];
        memcpy(&f[0],  g_dev.matDiffuse,  16);
        memcpy(&f[4],  g_dev.matAmbient,  16);
        memcpy(&f[8],  g_dev.matSpecular, 16);
        memcpy(&f[12], g_dev.matEmissive, 16);
        f[16] = g_dev.matPower;
    }
    eax = D3D_OK_VAL;
}
static void M_Dev_SetLight() {
    uint32_t idx = Param(0), pLight = Param(1);
    if (idx < 8u && pLight) {
        LightState& L = g_dev.lights[idx];
        L.type = MEM32(pLight + 0x00);
        memcpy(L.diffuse,   &g_mem[Recomp_ClampAddr((pLight + 0x04))], 16);
        memcpy(L.specular,  &g_mem[Recomp_ClampAddr((pLight + 0x14))], 16);
        memcpy(L.ambient,   &g_mem[Recomp_ClampAddr((pLight + 0x24))], 16);
        memcpy(L.position,  &g_mem[Recomp_ClampAddr((pLight + 0x34))], 12);
        memcpy(L.direction, &g_mem[Recomp_ClampAddr((pLight + 0x40))], 12);
        L.range    = MEMF32(pLight + 0x4C);
        L.atten[0] = MEMF32(pLight + 0x54);
        L.atten[1] = MEMF32(pLight + 0x58);
        L.atten[2] = MEMF32(pLight + 0x5C);
    }
    eax = D3D_OK_VAL;
}
static void M_Dev_LightEnable() {
    uint32_t idx = Param(0), en = Param(1);
    if (idx < 8u) g_dev.lights[idx].enabled = (en != 0u);
    eax = D3D_OK_VAL;
}
static void M_Dev_GetLightEnable() {
    uint32_t idx = Param(0), pOut = Param(1);
    if (pOut) MEM32(pOut) = (idx < 8u && g_dev.lights[idx].enabled) ? 1u : 0u;
    eax = D3D_OK_VAL;
}
static void M_Dev_SetRenderState() {
    uint32_t st = Param(0), val = Param(1);
    if (st < 256u) g_dev.rs[st] = val;
    eax = D3D_OK_VAL;
}
static void M_Dev_GetRenderState() {
    uint32_t st = Param(0), pOut = Param(1);
    if (pOut) MEM32(pOut) = (st < 256u) ? g_dev.rs[st] : 0u;
    eax = D3D_OK_VAL;
}
static void M_Dev_GetTexture() {
    uint32_t stage = Param(0), ppTex = Param(1);
    uint32_t obj = (stage < 4u) ? g_dev.stages[stage].texObj : 0u;
    if (ppTex) MEM32(ppTex) = obj;
    if (obj) MEM32(obj + 0x04) = MEM32(obj + 0x04) + 1u;
    eax = D3D_OK_VAL;
}
static void M_Dev_SetTexture() {
    uint32_t stage = Param(0), texObj = Param(1);
    if (stage < 4u) {
        g_dev.stages[stage].texObj = texObj;
        g_dev.stages[stage].texHandle = texObj ? MEM32(texObj + 0x08) : 0u;
    }
    eax = D3D_OK_VAL;
}
static void M_Dev_GetTextureStageState() {
    uint32_t s = Param(0), t = Param(1), pOut = Param(2);
    uint32_t v = 0;
    if (s < 4u) {
        const StageState& st = g_dev.stages[s];
        switch (t) {
            case 1:  v = st.colorOp; break;
            case 2:  v = st.colorArg1; break;
            case 3:  v = st.colorArg2; break;
            case 4:  v = st.alphaOp; break;
            case 5:  v = st.alphaArg1; break;
            case 6:  v = st.alphaArg2; break;
            case 11: v = st.texCoordIndex; break;
            case 13: v = st.addressU; break;
            case 14: v = st.addressV; break;
            case 16: v = st.magFilter; break;
            case 17: v = st.minFilter; break;
            case 18: v = st.mipFilter; break;
            default: break;
        }
    }
    if (pOut) MEM32(pOut) = v;
    eax = D3D_OK_VAL;
}
static void M_Dev_SetTextureStageState() {
    uint32_t s = Param(0), t = Param(1), v = Param(2);
    if (s < 4u) {
        StageState& st = g_dev.stages[s];
        switch (t) {
            case 1:  st.colorOp = v; break;
            case 2:  st.colorArg1 = v; break;
            case 3:  st.colorArg2 = v; break;
            case 4:  st.alphaOp = v; break;
            case 5:  st.alphaArg1 = v; break;
            case 6:  st.alphaArg2 = v; break;
            case 11: st.texCoordIndex = v; break;
            case 13: st.addressU = v; break;
            case 14: st.addressV = v; break;
            case 16: st.magFilter = v; break;
            case 17: st.minFilter = v; break;
            case 18: st.mipFilter = v; break;
            default: break;
        }
    }
    eax = D3D_OK_VAL;
}
static void M_Dev_SetVertexShader() {
    g_dev.fvf = Param(0);
    eax = D3D_OK_VAL;
}
static void M_Dev_GetVertexShader() {
    uint32_t pOut = Param(0);
    if (pOut) MEM32(pOut) = g_dev.fvf;
    eax = D3D_OK_VAL;
}
static void M_Dev_SetVertexShaderConstant() {
    uint32_t reg = Param(0), dataPtr = Param(1), count = Param(2);
    if (dataPtr && reg < 96u) {
        uint32_t n = std::min<uint32_t>(count, 96u - reg);
        memcpy(g_dev.vsConsts[reg], &g_mem[Recomp_ClampAddr(dataPtr)], n * 16u);
    }
    eax = D3D_OK_VAL;
}
static void M_Dev_SetPixelShaderConstant() {
    uint32_t reg = Param(0), dataPtr = Param(1), count = Param(2);
    if (dataPtr && reg < 8u) {
        uint32_t n = std::min<uint32_t>(count, 8u - reg);
        memcpy(g_dev.psConsts[reg], &g_mem[Recomp_ClampAddr(dataPtr)], n * 16u);
    }
    eax = D3D_OK_VAL;
}
static void M_Dev_SetStreamSource() {
    // (StreamNumber, pStreamData, Stride)
    uint32_t stream = Param(0), vbObj = Param(1), stride = Param(2);
    if (stream < 4u) {
        g_dev.streamObj[stream] = vbObj;
        g_dev.streamHandle[stream] = vbObj ? MEM32(vbObj + 0x08) : 0u;
        g_dev.streamStride[stream] = stride;
    }
    eax = D3D_OK_VAL;
}
static void M_Dev_GetStreamSource() {
    uint32_t stream = Param(0), ppVB = Param(1), pStride = Param(2);
    if (stream < 4u) {
        uint32_t obj = g_dev.streamObj[stream];
        if (ppVB) MEM32(ppVB) = obj;
        if (pStride) MEM32(pStride) = g_dev.streamStride[stream];
        if (obj) MEM32(obj + 0x04) = MEM32(obj + 0x04) + 1u;
    }
    eax = D3D_OK_VAL;
}
static void M_Dev_SetIndices() {
    // (pIndexData, BaseVertexIndex)
    uint32_t ibObj = Param(0), baseVtx = Param(1);
    g_dev.indexObj = ibObj;
    g_dev.indexHandle = ibObj ? MEM32(ibObj + 0x08) : 0u;
    g_dev.baseVertexIndex = baseVtx;
    eax = D3D_OK_VAL;
}
static void M_Dev_GetIndices() {
    uint32_t ppIB = Param(0), pBase = Param(1);
    if (ppIB) MEM32(ppIB) = g_dev.indexObj;
    if (pBase) MEM32(pBase) = g_dev.baseVertexIndex;
    if (g_dev.indexObj) MEM32(g_dev.indexObj + 0x04) = MEM32(g_dev.indexObj + 0x04) + 1u;
    eax = D3D_OK_VAL;
}

static void M_Dev_DrawPrimitive() {
    // (PrimitiveType, StartVertex, PrimitiveCount)
    uint32_t prim = Param(0), startVtx = Param(1), primCount = Param(2);
#ifdef __EMSCRIPTEN__
    if (g_dev.glReady && primCount > 0) {
        auto it = g_buffers.find(g_dev.streamHandle[0]);
        if (it != g_buffers.end() && g_dev.streamStride[0] > 0) {
            BufferRes& vb = it->second;
            glBindVertexArray(g_vao);
            glBindBuffer(GL_ARRAY_BUFFER, vb.glId);
            if (vb.dirty) {
                glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)vb.bytes, &g_mem[Recomp_ClampAddr(vb.dataVa)], GL_DYNAMIC_DRAW);
                vb.dirty = false;
            }
            bool isRhw = false, hasNormal = false;
            BindFvfAttributes(g_dev.fvf, g_dev.streamStride[0], 0, isRhw, hasNormal);
            PrepareDrawState(isRhw, hasNormal);
            glDrawArrays(MapPrimMode(prim), (GLint)startVtx, PrimVertCount(prim, primCount));
        }
    }
#else
    (void)prim; (void)startVtx; (void)primCount;
#endif
    eax = D3D_OK_VAL;
}

static void M_Dev_DrawIndexedPrimitive() {
    // (PrimitiveType, minIndex, NumVertices, startIndex, primCount)
    uint32_t prim = Param(0), startIndex = Param(3), primCount = Param(4);
#ifdef __EMSCRIPTEN__
    if (g_dev.glReady && primCount > 0) {
        auto vit = g_buffers.find(g_dev.streamHandle[0]);
        auto iit = g_buffers.find(g_dev.indexHandle);
        if (vit != g_buffers.end() && iit != g_buffers.end() && g_dev.streamStride[0] > 0) {
            BufferRes& vb = vit->second;
            BufferRes& ib = iit->second;
            glBindVertexArray(g_vao);
            glBindBuffer(GL_ARRAY_BUFFER, vb.glId);
            if (vb.dirty) {
                glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)vb.bytes, &g_mem[Recomp_ClampAddr(vb.dataVa)], GL_DYNAMIC_DRAW);
                vb.dirty = false;
            }
            glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ib.glId);
            if (ib.dirty) {
                glBufferData(GL_ELEMENT_ARRAY_BUFFER, (GLsizeiptr)ib.bytes, &g_mem[Recomp_ClampAddr(ib.dataVa)], GL_DYNAMIC_DRAW);
                ib.dirty = false;
            }
            bool isRhw = false, hasNormal = false;
            uintptr_t baseOff = (uintptr_t)g_dev.baseVertexIndex * (uintptr_t)g_dev.streamStride[0];
            BindFvfAttributes(g_dev.fvf, g_dev.streamStride[0], baseOff, isRhw, hasNormal);
            PrepareDrawState(isRhw, hasNormal);
            GLenum idxType = ib.isIndex32 ? GL_UNSIGNED_INT : GL_UNSIGNED_SHORT;
            uintptr_t idxByteOff = (uintptr_t)startIndex * (ib.isIndex32 ? 4u : 2u);
            glDrawElements(MapPrimMode(prim), PrimVertCount(prim, primCount), idxType, (const void*)idxByteOff);
        }
    }
#else
    (void)prim; (void)startIndex; (void)primCount;
#endif
    eax = D3D_OK_VAL;
}

static void M_Dev_DrawPrimitiveUP() {
    // (PrimitiveType, PrimitiveCount, pVertexStreamZeroData, VertexStreamZeroStride)
    uint32_t prim = Param(0), primCount = Param(1), vtxPtr = Param(2), stride = Param(3);
#ifdef __EMSCRIPTEN__
    if (g_dev.glReady && primCount > 0 && vtxPtr && stride > 0) {
        GLsizei vCount = PrimVertCount(prim, primCount);
        glBindVertexArray(g_vao);
        glBindBuffer(GL_ARRAY_BUFFER, g_vboUp);
        glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)((uint32_t)vCount * stride),
                     &g_mem[Recomp_ClampAddr(vtxPtr)], GL_STREAM_DRAW);
        bool isRhw = false, hasNormal = false;
        BindFvfAttributes(g_dev.fvf, stride, 0, isRhw, hasNormal);
        PrepareDrawState(isRhw, hasNormal);
        glDrawArrays(MapPrimMode(prim), 0, vCount);
    }
#else
    (void)prim; (void)primCount; (void)vtxPtr; (void)stride;
#endif
    g_dev.streamObj[0] = 0;
    g_dev.streamHandle[0] = 0;
    eax = D3D_OK_VAL;
}

static void M_Dev_DrawIndexedPrimitiveUP() {
    // (PrimitiveType, MinVertexIndex, NumVertexIndices, PrimitiveCount, pIndexData, IndexDataFormat, pVertexStreamZeroData, VertexStreamZeroStride)
    uint32_t prim = Param(0), minIdx = Param(1), numVerts = Param(2), primCount = Param(3);
    uint32_t idxPtr = Param(4), idxFmt = Param(5), vtxPtr = Param(6), stride = Param(7);
#ifdef __EMSCRIPTEN__
    if (g_dev.glReady && primCount > 0 && idxPtr && vtxPtr && stride > 0) {
        GLsizei iCount = PrimVertCount(prim, primCount);
        uint32_t totalVerts = minIdx + numVerts;
        glBindVertexArray(g_vao);
        glBindBuffer(GL_ARRAY_BUFFER, g_vboUp);
        glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)(totalVerts * stride),
                     &g_mem[Recomp_ClampAddr(vtxPtr)], GL_STREAM_DRAW);
        bool isIdx32 = (idxFmt == FMT_INDEX32);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, g_iboUp);
        glBufferData(GL_ELEMENT_ARRAY_BUFFER, (GLsizeiptr)((uint32_t)iCount * (isIdx32 ? 4u : 2u)),
                     &g_mem[Recomp_ClampAddr(idxPtr)], GL_STREAM_DRAW);
        bool isRhw = false, hasNormal = false;
        BindFvfAttributes(g_dev.fvf, stride, 0, isRhw, hasNormal);
        PrepareDrawState(isRhw, hasNormal);
        glDrawElements(MapPrimMode(prim), iCount, isIdx32 ? GL_UNSIGNED_INT : GL_UNSIGNED_SHORT, nullptr);
    }
#else
    (void)prim; (void)minIdx; (void)numVerts; (void)primCount; (void)idxPtr; (void)idxFmt; (void)vtxPtr; (void)stride;
#endif
    g_dev.streamObj[0] = 0;
    g_dev.streamHandle[0] = 0;
    g_dev.indexObj = 0;
    g_dev.indexHandle = 0;
    eax = D3D_OK_VAL;
}

// ============================================================================
// IDirect3DTexture8 Methods
// ============================================================================
static void M_Tex_GetType()       { eax = 3u; } // D3DRTYPE_TEXTURE
static void M_Tex_GetLevelCount() { eax = 1u; }
static void M_Tex_GetLevelDesc() {
    uint32_t pDesc = Param(1);
    auto it = g_textures.find(MEM32(Self() + 0x08));
    if (it == g_textures.end()) { eax = D3DERR_INVALIDCALL_V; return; }
    FillSurfaceDesc(pDesc, it->second.width, it->second.height, it->second.format, 1u);
    eax = D3D_OK_VAL;
}
static void M_Tex_GetSurfaceLevel() {
    // (Level, ppSurfaceLevel)
    uint32_t ppSurf = Param(1);
    uint32_t texHandle = MEM32(Self() + 0x08);
    auto it = g_textures.find(texHandle);
    if (it == g_textures.end()) { eax = D3DERR_INVALIDCALL_V; return; }
    uint32_t sh = g_nextResHandle++;
    SurfaceRes s;
    s.width = it->second.width;
    s.height = it->second.height;
    s.format = it->second.format;
    s.pixelsVa = it->second.pixelsVa;
    s.parentTexHandle = texHandle;
    s.ownsPixels = false;
    g_surfaces[sh] = s;
    uint32_t obj = AllocComObj(KIND_SURFACE, g_vtSurface, sh, texHandle);
    if (ppSurf) MEM32(ppSurf) = obj;
    eax = obj ? D3D_OK_VAL : D3DERR_INVALIDCALL_V;
}
static void M_Tex_LockRect() {
    // (Level, pLockedRect, pRect, Flags)
    uint32_t pLR = Param(1), pRect = Param(2);
    auto it = g_textures.find(MEM32(Self() + 0x08));
    if (it == g_textures.end() || !pLR) { eax = D3DERR_INVALIDCALL_V; return; }
    uint32_t pitch = it->second.width * 4u;
    uint32_t bits = it->second.pixelsVa;
    if (pRect) {
        int32_t left = (int32_t)MEM32(pRect + 0x00);
        int32_t top  = (int32_t)MEM32(pRect + 0x04);
        if (left > 0 || top > 0) bits += (uint32_t)top * pitch + (uint32_t)left * 4u;
    }
    MEM32(pLR + 0x00) = pitch;
    MEM32(pLR + 0x04) = bits;
    eax = D3D_OK_VAL;
}
static void M_Tex_UnlockRect() {
    auto it = g_textures.find(MEM32(Self() + 0x08));
    if (it != g_textures.end()) UploadTextureToGL(it->second);
    eax = D3D_OK_VAL;
}

// ============================================================================
// IDirect3DSurface8 Methods
// ============================================================================
static void M_Surf_GetDesc() {
    uint32_t pDesc = Param(0);
    auto it = g_surfaces.find(MEM32(Self() + 0x08));
    if (it == g_surfaces.end()) { eax = D3DERR_INVALIDCALL_V; return; }
    FillSurfaceDesc(pDesc, it->second.width, it->second.height, it->second.format, 1u);
    eax = D3D_OK_VAL;
}
static void M_Surf_LockRect() {
    // (pLockedRect, pRect, Flags)
    uint32_t pLR = Param(0), pRect = Param(1);
    auto it = g_surfaces.find(MEM32(Self() + 0x08));
    if (it == g_surfaces.end() || !pLR) { eax = D3DERR_INVALIDCALL_V; return; }
    uint32_t pitch = it->second.width * 4u;
    uint32_t bits = it->second.pixelsVa;
    if (pRect) {
        int32_t left = (int32_t)MEM32(pRect + 0x00);
        int32_t top  = (int32_t)MEM32(pRect + 0x04);
        if (left > 0 || top > 0) bits += (uint32_t)top * pitch + (uint32_t)left * 4u;
    }
    MEM32(pLR + 0x00) = pitch;
    MEM32(pLR + 0x04) = bits;
    eax = D3D_OK_VAL;
}
static void M_Surf_UnlockRect() {
    auto it = g_surfaces.find(MEM32(Self() + 0x08));
    if (it != g_surfaces.end() && it->second.parentTexHandle != 0) {
        auto tit = g_textures.find(it->second.parentTexHandle);
        if (tit != g_textures.end()) UploadTextureToGL(tit->second);
    }
    eax = D3D_OK_VAL;
}

// ============================================================================
// IDirect3DVertexBuffer8 & IDirect3DIndexBuffer8 Methods
// ============================================================================
static void M_VB_GetType() { eax = 6u; } // D3DRTYPE_VERTEXBUFFER
static void M_IB_GetType() { eax = 7u; } // D3DRTYPE_INDEXBUFFER
static void M_Buf_Lock() {
    // (OffsetToLock, SizeToLock, ppbData, Flags)
    uint32_t offset = Param(0), ppbData = Param(2);
    auto it = g_buffers.find(MEM32(Self() + 0x08));
    if (it == g_buffers.end() || !ppbData) { eax = D3DERR_INVALIDCALL_V; return; }
    MEM32(ppbData) = it->second.dataVa + offset;
    it->second.dirty = true;
    eax = D3D_OK_VAL;
}
static void M_Buf_Unlock() {
    auto it = g_buffers.find(MEM32(Self() + 0x08));
    if (it != g_buffers.end()) it->second.dirty = true;
    eax = D3D_OK_VAL;
}
static void M_VB_GetDesc() {
    uint32_t pDesc = Param(0);
    auto it = g_buffers.find(MEM32(Self() + 0x08));
    if (it == g_buffers.end() || !pDesc) { eax = D3DERR_INVALIDCALL_V; return; }
    MEM32(pDesc + 0x00) = 100u; // D3DFMT_VERTEXDATA
    MEM32(pDesc + 0x04) = 6u;   // D3DRTYPE_VERTEXBUFFER
    MEM32(pDesc + 0x08) = it->second.usage;
    MEM32(pDesc + 0x0C) = 1u;
    MEM32(pDesc + 0x10) = it->second.bytes;
    MEM32(pDesc + 0x14) = it->second.fvf;
    eax = D3D_OK_VAL;
}
static void M_IB_GetDesc() {
    uint32_t pDesc = Param(0);
    auto it = g_buffers.find(MEM32(Self() + 0x08));
    if (it == g_buffers.end() || !pDesc) { eax = D3DERR_INVALIDCALL_V; return; }
    MEM32(pDesc + 0x00) = it->second.format ? it->second.format : FMT_INDEX16;
    MEM32(pDesc + 0x04) = 7u;   // D3DRTYPE_INDEXBUFFER
    MEM32(pDesc + 0x08) = it->second.usage;
    MEM32(pDesc + 0x0C) = 1u;
    MEM32(pDesc + 0x10) = it->second.bytes;
    eax = D3D_OK_VAL;
}

// ============================================================================
// VTable Registration IN g_mem
// ============================================================================
static uint32_t RegisterMethod(MethodHandler fn, uint8_t retBytes) {
    uint32_t idx = g_thunkCount++;
    g_thunks[idx] = fn ? fn : M_StubOk;
    g_thunkRetBytes[idx] = retBytes; // ALWAYS exact __stdcall byte count (including +4 for `this`!)
    return D3D8_THUNK_BASE + idx * 4u;
}

template <size_t N>
static uint32_t BuildVTableInMem(const MethodHandler (&fns)[N], const uint8_t (&rets)[N]) {
    uint32_t vtAddr = g_vtableCursor;
    g_vtableCursor = (g_vtableCursor + (uint32_t)(N * 4u) + 15u) & ~15u;
    for (size_t i = 0; i < N; ++i) {
        MEM32(vtAddr + (uint32_t)(i * 4u)) = RegisterMethod(fns[i], rets[i]);
    }
    return vtAddr;
}

static void BuildAllVTables() {
    if (g_vtD3D8 != 0) return;
    g_thunkCount = 0;
    g_vtableCursor = D3D8_VTABLE_MEM_BASE;

    // 1. IDirect3D8 (16 methods)
    static const uint8_t kRetsD3D8[16] = {
        12, 4, 4, 8, 4, 16, 8, 16, 12, 24, 28, 24, 24, 16, 8, 28
    };
    MethodHandler fnsD3D8[16] = {};
    fnsD3D8[0]  = M_QueryInterface;
    fnsD3D8[1]  = M_AddRef;
    fnsD3D8[2]  = M_Release;
    fnsD3D8[4]  = M_D3D8_GetAdapterCount;
    fnsD3D8[5]  = M_D3D8_GetAdapterIdentifier;
    fnsD3D8[6]  = M_D3D8_GetAdapterModeCount;
    fnsD3D8[7]  = M_D3D8_EnumAdapterModes;
    fnsD3D8[8]  = M_D3D8_GetAdapterDisplayMode;
    fnsD3D8[9]  = M_D3D8_CheckDeviceType;
    fnsD3D8[10] = M_D3D8_CheckDeviceFormat;
    fnsD3D8[11] = M_D3D8_CheckDeviceMultiSampleType;
    fnsD3D8[12] = M_D3D8_CheckDepthStencilMatch;
    fnsD3D8[13] = M_D3D8_GetDeviceCaps;
    fnsD3D8[14] = M_D3D8_GetAdapterMonitor;
    fnsD3D8[15] = M_D3D8_CreateDevice;
    g_vtD3D8 = BuildVTableInMem(fnsD3D8, kRetsD3D8);

    // 2. IDirect3DDevice8 (97 methods)
    static const uint8_t kRetsDev[97] = {
        12, 4, 4, 4, 4, 8, 8, 8, 8, 8, 16, 16, 8, 12, 8, 20,
        16, 8, 12, 8, 32, 36, 28, 24, 24, 28, 24, 20, 24, 12, 8, 12,
        8, 8, 4, 4, 28, 12, 12, 12, 8, 8, 8, 8, 12, 12, 12, 12,
        12, 12, 12, 12, 4, 8, 8, 8, 8, 12, 8, 8, 12, 12, 16, 16,
        8, 16, 12, 12, 8, 8, 16, 24, 20, 36, 24, 20, 8, 8, 8, 16,
        16, 16, 16, 16, 16, 12, 12, 12, 8, 8, 8, 16, 16, 16, 16, 16, 8
    };
    MethodHandler fnsDev[97] = {};
    fnsDev[0]  = M_QueryInterface;
    fnsDev[1]  = M_AddRef;
    fnsDev[2]  = M_Release;
    fnsDev[3]  = M_Dev_TestCooperativeLevel;
    fnsDev[4]  = M_Dev_GetAvailableTextureMem;
    fnsDev[6]  = M_Dev_GetDirect3D;
    fnsDev[7]  = M_Dev_GetDeviceCaps;
    fnsDev[8]  = M_Dev_GetDisplayMode;
    fnsDev[14] = M_Dev_Reset;
    fnsDev[15] = M_Dev_Present;
    fnsDev[16] = M_Dev_GetBackBuffer;
    fnsDev[20] = M_Dev_CreateTexture;
    fnsDev[23] = M_Dev_CreateVertexBuffer;
    fnsDev[24] = M_Dev_CreateIndexBuffer;
    fnsDev[27] = M_Dev_CreateImageSurface;
    fnsDev[28] = M_Dev_CopyRects;
    fnsDev[32] = M_Dev_GetRenderTarget;
    fnsDev[33] = M_Dev_GetDepthStencilSurface;
    fnsDev[34] = M_Dev_BeginScene;
    fnsDev[35] = M_Dev_EndScene;
    fnsDev[36] = M_Dev_Clear;
    fnsDev[37] = M_Dev_SetTransform;
    fnsDev[38] = M_Dev_GetTransform;
    fnsDev[39] = M_Dev_MultiplyTransform;
    fnsDev[40] = M_Dev_SetViewport;
    fnsDev[41] = M_Dev_GetViewport;
    fnsDev[42] = M_Dev_SetMaterial;
    fnsDev[43] = M_Dev_GetMaterial;
    fnsDev[44] = M_Dev_SetLight;
    fnsDev[46] = M_Dev_LightEnable;
    fnsDev[47] = M_Dev_GetLightEnable;
    fnsDev[50] = M_Dev_SetRenderState;
    fnsDev[51] = M_Dev_GetRenderState;
    fnsDev[60] = M_Dev_GetTexture;
    fnsDev[61] = M_Dev_SetTexture;
    fnsDev[62] = M_Dev_GetTextureStageState;
    fnsDev[63] = M_Dev_SetTextureStageState;
    fnsDev[70] = M_Dev_DrawPrimitive;
    fnsDev[71] = M_Dev_DrawIndexedPrimitive;
    fnsDev[72] = M_Dev_DrawPrimitiveUP;
    fnsDev[73] = M_Dev_DrawIndexedPrimitiveUP;
    fnsDev[76] = M_Dev_SetVertexShader;
    fnsDev[77] = M_Dev_GetVertexShader;
    fnsDev[79] = M_Dev_SetVertexShaderConstant;
    fnsDev[83] = M_Dev_SetStreamSource;
    fnsDev[84] = M_Dev_GetStreamSource;
    fnsDev[85] = M_Dev_SetIndices;
    fnsDev[86] = M_Dev_GetIndices;
    fnsDev[91] = M_Dev_SetPixelShaderConstant;
    g_vtDevice = BuildVTableInMem(fnsDev, kRetsDev);

    // 3. IDirect3DTexture8 (19 methods)
    static const uint8_t kRetsTex[19] = {
        12, 4, 4, 8, 20, 16, 8, 8, 4, 4, 4, 8, 4, 4, 12, 12, 20, 8, 8
    };
    MethodHandler fnsTex[19] = {};
    fnsTex[0]  = M_QueryInterface;
    fnsTex[1]  = M_AddRef;
    fnsTex[2]  = M_Release;
    fnsTex[3]  = M_GetDevice;
    fnsTex[10] = M_Tex_GetType;
    fnsTex[13] = M_Tex_GetLevelCount;
    fnsTex[14] = M_Tex_GetLevelDesc;
    fnsTex[15] = M_Tex_GetSurfaceLevel;
    fnsTex[16] = M_Tex_LockRect;
    fnsTex[17] = M_Tex_UnlockRect;
    g_vtTexture = BuildVTableInMem(fnsTex, kRetsTex);

    // 4. IDirect3DVertexBuffer8 (14 methods)
    static const uint8_t kRetsBuf[14] = {
        12, 4, 4, 8, 20, 16, 8, 8, 4, 4, 4, 20, 4, 8
    };
    MethodHandler fnsVB[14] = {};
    fnsVB[0]  = M_QueryInterface;
    fnsVB[1]  = M_AddRef;
    fnsVB[2]  = M_Release;
    fnsVB[3]  = M_GetDevice;
    fnsVB[10] = M_VB_GetType;
    fnsVB[11] = M_Buf_Lock;
    fnsVB[12] = M_Buf_Unlock;
    fnsVB[13] = M_VB_GetDesc;
    g_vtVB = BuildVTableInMem(fnsVB, kRetsBuf);

    // 5. IDirect3DIndexBuffer8 (14 methods)
    MethodHandler fnsIB[14] = {};
    fnsIB[0]  = M_QueryInterface;
    fnsIB[1]  = M_AddRef;
    fnsIB[2]  = M_Release;
    fnsIB[3]  = M_GetDevice;
    fnsIB[10] = M_IB_GetType;
    fnsIB[11] = M_Buf_Lock;
    fnsIB[12] = M_Buf_Unlock;
    fnsIB[13] = M_IB_GetDesc;
    g_vtIB = BuildVTableInMem(fnsIB, kRetsBuf);

    // 6. IDirect3DSurface8 (11 methods)
    static const uint8_t kRetsSurf[11] = {
        12, 4, 4, 8, 20, 16, 8, 12, 8, 16, 4
    };
    MethodHandler fnsSurf[11] = {};
    fnsSurf[0]  = M_QueryInterface;
    fnsSurf[1]  = M_AddRef;
    fnsSurf[2]  = M_Release;
    fnsSurf[3]  = M_GetDevice;
    fnsSurf[8]  = M_Surf_GetDesc;
    fnsSurf[9]  = M_Surf_LockRect;
    fnsSurf[10] = M_Surf_UnlockRect;
    g_vtSurface = BuildVTableInMem(fnsSurf, kRetsSurf);
}

// ============================================================================
// DDS Decoder fallback (DXT1 / DXT3 / DXT5 / Uncompressed BGRA/BGR)
// ============================================================================
static void DecodeRgb565(uint16_t c, uint8_t out[3]) {
    out[0] = (uint8_t)(((c >> 11) & 31u) * 255u / 31u);
    out[1] = (uint8_t)(((c >> 5)  & 63u) * 255u / 63u);
    out[2] = (uint8_t)((c         & 31u) * 255u / 31u);
}

static bool TryDecodeDDS(const uint8_t* data, uint32_t size, int& outW, int& outH, std::vector<uint8_t>& outRgba) {
    if (size < 128u || memcmp(data, "DDS ", 4) != 0) return false;
    uint32_t h = 0, w = 0, flags = 0, fourCC = 0, bpp = 0, rMask = 0;
    memcpy(&h,      data + 12, 4);
    memcpy(&w,      data + 16, 4);
    memcpy(&flags,  data + 80, 4);
    memcpy(&fourCC, data + 84, 4);
    memcpy(&bpp,    data + 88, 4);
    memcpy(&rMask,  data + 92, 4);
    if (!w || !h || w > 8192u || h > 8192u) return false;
    outW = (int)w;
    outH = (int)h;
    outRgba.assign((size_t)w * h * 4u, 255u);
    const uint8_t* src = data + 128u;
    uint32_t rem = size - 128u;

    if (flags & 0x4u) { // DDPF_FOURCC
        uint32_t bw = (w + 3u) / 4u, bh = (h + 3u) / 4u;
        uint32_t blockBytes = (fourCC == FOURCC_DXT1) ? 8u : 16u;
        if (fourCC != FOURCC_DXT1 && fourCC != FOURCC_DXT3 && fourCC != FOURCC_DXT5) return false;
        if (rem < bw * bh * blockBytes) return false;
        for (uint32_t by = 0; by < bh; ++by) {
            for (uint32_t bx = 0; bx < bw; ++bx) {
                const uint8_t* blk = src + (by * bw + bx) * blockBytes;
                const uint8_t* cblk = (fourCC == FOURCC_DXT1) ? blk : (blk + 8u);
                uint16_t c0, c1;
                uint32_t lut;
                memcpy(&c0, cblk, 2);
                memcpy(&c1, cblk + 2, 2);
                memcpy(&lut, cblk + 4, 4);
                uint8_t pal[4][4];
                DecodeRgb565(c0, pal[0]); pal[0][3] = 255;
                DecodeRgb565(c1, pal[1]); pal[1][3] = 255;
                if (c0 > c1 || fourCC != FOURCC_DXT1) {
                    for (int k = 0; k < 3; ++k) {
                        pal[2][k] = (uint8_t)((2 * pal[0][k] + pal[1][k]) / 3);
                        pal[3][k] = (uint8_t)((pal[0][k] + 2 * pal[1][k]) / 3);
                    }
                    pal[2][3] = pal[3][3] = 255;
                } else {
                    for (int k = 0; k < 3; ++k) pal[2][k] = (uint8_t)((pal[0][k] + pal[1][k]) / 2);
                    pal[2][3] = 255;
                    pal[3][0] = pal[3][1] = pal[3][2] = pal[3][3] = 0;
                }
                uint8_t aPal[8] = {};
                uint64_t aBits = 0;
                if (fourCC == FOURCC_DXT5) {
                    aPal[0] = blk[0]; aPal[1] = blk[1];
                    if (aPal[0] > aPal[1]) {
                        for (int k = 1; k <= 6; ++k) aPal[k + 1] = (uint8_t)(((7 - k) * aPal[0] + k * aPal[1]) / 7);
                    } else {
                        for (int k = 1; k <= 4; ++k) aPal[k + 1] = (uint8_t)(((5 - k) * aPal[0] + k * aPal[1]) / 5);
                        aPal[6] = 0; aPal[7] = 255;
                    }
                    for (int k = 0; k < 6; ++k) aBits |= ((uint64_t)blk[2 + k]) << (8 * k);
                }
                for (uint32_t py = 0; py < 4u; ++py) {
                    uint32_t y = by * 4u + py;
                    if (y >= h) continue;
                    for (uint32_t px = 0; px < 4u; ++px) {
                        uint32_t x = bx * 4u + px;
                        if (x >= w) continue;
                        uint32_t pi = py * 4u + px;
                        uint32_t ci = (lut >> (pi * 2u)) & 3u;
                        uint8_t* dst = &outRgba[(y * w + x) * 4u];
                        dst[0] = pal[ci][0]; dst[1] = pal[ci][1]; dst[2] = pal[ci][2];
                        if (fourCC == FOURCC_DXT1) dst[3] = pal[ci][3];
                        else if (fourCC == FOURCC_DXT3) {
                            uint8_t a4 = (blk[pi >> 1] >> ((pi & 1) * 4)) & 0xFu;
                            dst[3] = (uint8_t)(a4 * 17u);
                        } else {
                            dst[3] = aPal[(aBits >> (pi * 3u)) & 7u];
                        }
                    }
                }
            }
        }
        return true;
    } else if (bpp == 32u || bpp == 24u) {
        uint32_t step = bpp / 8u;
        if (rem < w * h * step) return false;
        bool bgrOrder = (rMask == 0x00FF0000u || rMask == 0u);
        for (uint32_t i = 0; i < w * h; ++i) {
            const uint8_t* p = src + i * step;
            outRgba[i * 4 + 0] = bgrOrder ? p[2] : p[0];
            outRgba[i * 4 + 1] = p[1];
            outRgba[i * 4 + 2] = bgrOrder ? p[0] : p[2];
            outRgba[i * 4 + 3] = (step == 4u) ? p[3] : 255u;
        }
        return true;
    }
    return false;
}

} // namespace

// ============================================================================
// Public Entry Points
// ============================================================================
void D3d8_SetBeforeEndSceneCallback(void (*cb)()) { g_beforeEndSceneCb = cb; }

int D3d8_GetWidth()  { return g_dev.width; }
int D3d8_GetHeight() { return g_dev.height; }

#ifdef __EMSCRIPTEN__
static EMSCRIPTEN_WEBGL_CONTEXT_HANDLE g_glCtx = 0;
#endif

void D3d8_Init() {
    BuildAllVTables();
    InitDefaultRenderStates();
    if (g_dev.glReady) return;

#ifdef __EMSCRIPTEN__
    if (g_glCtx <= 0) {
        struct GlAttempt {
            bool antialias;
            bool stencil;
            const char* label;
        };
        static const GlAttempt kAttempts[] = {
            { true,  true,  "default (antialias + stencil)" },
            { false, true,  "fallback (no antialias)" },
            { false, false, "minimal (no antialias, no stencil)" },
        };
        for (int i = 0; i < 3; ++i) {
            EmscriptenWebGLContextAttributes attrs;
            emscripten_webgl_init_context_attributes(&attrs);
            attrs.alpha = false;
            attrs.depth = true;
            attrs.stencil = kAttempts[i].stencil;
            attrs.antialias = kAttempts[i].antialias;
            attrs.premultipliedAlpha = false;
            attrs.preserveDrawingBuffer = true;
            attrs.majorVersion = 2;
            attrs.minorVersion = 0;

            g_glCtx = emscripten_webgl_create_context("#canvas", &attrs);
            if (g_glCtx > 0) {
                if (i > 0) {
                    EM_ASM({
                        var lbl = UTF8ToString($0);
                        console.warn("[D3D8] WebGL 2.0 initialized using " + lbl);
                        if (window.AzOnWebGlWarning) window.AzOnWebGlWarning("WebGL 2.0 context created with " + lbl);
                    }, kAttempts[i].label);
                }
                break;
            }
        }
        if (g_glCtx <= 0) {
            EM_ASM({
                console.error("[D3D8] Failed to create WebGL 2.0 context on #canvas after fallback attempts.");
                if (window.AzOnWebGlError) window.AzOnWebGlError("emscripten_webgl_create_context failed (tried default, no-antialias, no-stencil)");
            });
            return;
        }
    }
    emscripten_webgl_make_context_current(g_glCtx);

    GLuint vs = CompileShader(GL_VERTEX_SHADER, kVertShaderSrc);
    GLuint fs = CompileShader(GL_FRAGMENT_SHADER, kFragShaderSrc);
    g_prog = glCreateProgram();
    glAttachShader(g_prog, vs);
    glAttachShader(g_prog, fs);
    glLinkProgram(g_prog);
    {
        GLint linked = 0;
        glGetProgramiv(g_prog, GL_LINK_STATUS, &linked);
        if (!linked) {
            char log[1024] = {};
            glGetProgramInfoLog(g_prog, sizeof(log) - 1, nullptr, log);
            EM_ASM({
                var detail = UTF8ToString($0);
                console.error("[D3D8] Shader link error:", detail);
                if (window.AzOnWebGlError) window.AzOnWebGlError("Shader link error: " + detail);
            }, log);
            glDeleteShader(vs);
            glDeleteShader(fs);
            return;
        }
    }
    glDeleteShader(vs);
    glDeleteShader(fs);

    g_u.uMVP           = glGetUniformLocation(g_prog, "uMVP");
    g_u.uWorld         = glGetUniformLocation(g_prog, "uWorld");
    g_u.uViewport      = glGetUniformLocation(g_prog, "uViewport");
    g_u.uIsRhw         = glGetUniformLocation(g_prog, "uIsRhw");
    g_u.uHasNormal     = glGetUniformLocation(g_prog, "uHasNormal");
    g_u.uLighting      = glGetUniformLocation(g_prog, "uLighting");
    g_u.uColorVertex   = glGetUniformLocation(g_prog, "uColorVertex");
    g_u.uDiffSrc       = glGetUniformLocation(g_prog, "uDiffSrc");
    g_u.uAmbSrc        = glGetUniformLocation(g_prog, "uAmbSrc");
    g_u.uEmisSrc       = glGetUniformLocation(g_prog, "uEmisSrc");
    g_u.uGlobalAmbient = glGetUniformLocation(g_prog, "uGlobalAmbient");
    g_u.uMatDiffuse    = glGetUniformLocation(g_prog, "uMatDiffuse");
    g_u.uMatAmbient    = glGetUniformLocation(g_prog, "uMatAmbient");
    g_u.uMatEmissive   = glGetUniformLocation(g_prog, "uMatEmissive");
    g_u.uLightCount    = glGetUniformLocation(g_prog, "uLightCount");
    g_u.uLightType     = glGetUniformLocation(g_prog, "uLightType");
    g_u.uLightPos      = glGetUniformLocation(g_prog, "uLightPos");
    g_u.uLightDir      = glGetUniformLocation(g_prog, "uLightDir");
    g_u.uLightDiffuse  = glGetUniformLocation(g_prog, "uLightDiffuse");
    g_u.uLightAmbient  = glGetUniformLocation(g_prog, "uLightAmbient");
    g_u.uLightAtten    = glGetUniformLocation(g_prog, "uLightAtten");
    g_u.uLightRange    = glGetUniformLocation(g_prog, "uLightRange");
    g_u.uTFactor       = glGetUniformLocation(g_prog, "uTFactor");
    g_u.uStageOp       = glGetUniformLocation(g_prog, "uStageOp");
    g_u.uStageArgs     = glGetUniformLocation(g_prog, "uStageArgs");
    g_u.uStageHasTex   = glGetUniformLocation(g_prog, "uStageHasTex");
    g_u.uStageUVIdx    = glGetUniformLocation(g_prog, "uStageUVIdx");
    g_u.uTex0          = glGetUniformLocation(g_prog, "uTex0");
    g_u.uTex1          = glGetUniformLocation(g_prog, "uTex1");
    g_u.uAlphaTest     = glGetUniformLocation(g_prog, "uAlphaTest");
    g_u.uAlphaFunc     = glGetUniformLocation(g_prog, "uAlphaFunc");
    g_u.uAlphaRef      = glGetUniformLocation(g_prog, "uAlphaRef");
    g_u.uFogEnable     = glGetUniformLocation(g_prog, "uFogEnable");
    g_u.uFogColor      = glGetUniformLocation(g_prog, "uFogColor");
    g_u.uFogParams     = glGetUniformLocation(g_prog, "uFogParams");

    glUseProgram(g_prog);
    glUniform1i(g_u.uTex0, 0);
    glUniform1i(g_u.uTex1, 1);

    glGenVertexArrays(1, &g_vao);
    glGenBuffers(1, &g_vboUp);
    glGenBuffers(1, &g_iboUp);

    glGenTextures(1, &g_whiteTex);
    glBindTexture(GL_TEXTURE_2D, g_whiteTex);
    uint32_t whitePx = 0xFFFFFFFFu;
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, 1, 1, 0, GL_RGBA, GL_UNSIGNED_BYTE, &whitePx);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);

    emscripten_set_canvas_element_size("#canvas", g_dev.width, g_dev.height);
    glViewport(0, 0, g_dev.width, g_dev.height);
    g_dev.glReady = true;
#else
    g_dev.glReady = true;
#endif
}

void D3d8_OnResize(int width, int height) {
    if (width <= 0 || height <= 0) return;
    g_dev.width = width;
    g_dev.height = height;
    g_dev.vpX = 0;
    g_dev.vpY = 0;
    g_dev.vpW = (uint32_t)width;
    g_dev.vpH = (uint32_t)height;
#ifdef __EMSCRIPTEN__
    if (g_dev.glReady) {
        emscripten_set_canvas_element_size("#canvas", width, height);
        glViewport(0, 0, width, height);
    }
    EM_ASM({ if (window.AzOnViewportResize) window.AzOnViewportResize($0, $1); }, width, height);
#endif
}

void D3d8_Shutdown() {
#ifdef __EMSCRIPTEN__
    if (g_dev.glReady) {
        glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
        glClearColor(0.0f, 0.0f, 0.0f, 1.0f);
        glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
        glFlush();
        for (auto& kv : g_textures) if (kv.second.glId) glDeleteTextures(1, &kv.second.glId);
        for (auto& kv : g_buffers)  if (kv.second.glId) glDeleteBuffers(1, &kv.second.glId);
        if (g_whiteTex) glDeleteTextures(1, &g_whiteTex);
        if (g_vboUp) glDeleteBuffers(1, &g_vboUp);
        if (g_iboUp) glDeleteBuffers(1, &g_iboUp);
        if (g_vao) glDeleteVertexArrays(1, &g_vao);
        if (g_prog) glDeleteProgram(g_prog);
    }
#endif
    g_textures.clear();
    g_surfaces.clear();
    g_buffers.clear();
    g_freeObjs.clear();
    g_objBump = D3D8_OBJ_POOL_BASE;
    g_d3d8Singleton = 0;
    g_deviceSingleton = 0;
    g_vtD3D8 = 0;
    g_dev.glReady = false;
}

uint32_t D3d8_Direct3DCreate8(uint32_t sdkVersion) {
    (void)sdkVersion;
    D3d8_Init();
    if (!g_d3d8Singleton) {
        g_d3d8Singleton = AllocComObj(KIND_D3D8, g_vtD3D8, 1u);
    } else {
        MEM32(g_d3d8Singleton + 0x04) = MEM32(g_d3d8Singleton + 0x04) + 1u;
    }
    return g_d3d8Singleton;
}

uint32_t D3dx8_CreateTexture(
    uint32_t devObj, uint32_t width, uint32_t height, uint32_t mipLevels,
    uint32_t usage, uint32_t format, uint32_t pool, uint32_t outTexPtr)
{
    (void)devObj; (void)usage; (void)pool;
    uint32_t obj = CreateTextureObjectInternal(width, height, mipLevels, format);
    if (outTexPtr) MEM32(outTexPtr) = obj;
    return obj ? D3D_OK_VAL : D3DERR_INVALIDCALL_V;
}

uint32_t D3dx8_LoadSurfaceFromSurface(
    uint32_t dstSurfObj, uint32_t dstPal, uint32_t dstRect,
    uint32_t srcSurfObj, uint32_t srcPal, uint32_t srcRect,
    uint32_t filter, uint32_t colorKey)
{
    (void)dstPal; (void)dstRect; (void)srcPal; (void)srcRect; (void)filter;
    if (!dstSurfObj || !srcSurfObj) return D3DERR_INVALIDCALL_V;
    auto dit = g_surfaces.find(MEM32(dstSurfObj + 0x08));
    auto sit = g_surfaces.find(MEM32(srcSurfObj + 0x08));
    if (dit == g_surfaces.end() || sit == g_surfaces.end()) return D3DERR_INVALIDCALL_V;

    SurfaceRes& dst = dit->second;
    SurfaceRes& src = sit->second;
    if (!dst.pixelsVa || !src.pixelsVa) return D3DERR_INVALIDCALL_V;

    uint8_t* dp = &g_mem[Recomp_ClampAddr(dst.pixelsVa)];
    const uint8_t* sp = &g_mem[Recomp_ClampAddr(src.pixelsVa)];

    if (dst.width == src.width && dst.height == src.height) {
        memcpy(dp, sp, (size_t)dst.width * dst.height * 4u);
    } else {
        for (uint32_t y = 0; y < dst.height; ++y) {
            uint32_t sy = (y * src.height) / dst.height;
            for (uint32_t x = 0; x < dst.width; ++x) {
                uint32_t sx = (x * src.width) / dst.width;
                memcpy(&dp[(y * dst.width + x) * 4u], &sp[(sy * src.width + sx) * 4u], 4u);
            }
        }
    }

    if (colorKey != 0u) {
        uint8_t kb = (uint8_t)(colorKey & 0xFFu);
        uint8_t kg = (uint8_t)((colorKey >> 8) & 0xFFu);
        uint8_t kr = (uint8_t)((colorKey >> 16) & 0xFFu);
        size_t n = (size_t)dst.width * dst.height;
        for (size_t i = 0; i < n; ++i) {
            if (dp[i * 4 + 0] == kb && dp[i * 4 + 1] == kg && dp[i * 4 + 2] == kr) {
                dp[i * 4 + 3] = 0u;
            }
        }
    }

    if (dst.parentTexHandle != 0) {
        auto tit = g_textures.find(dst.parentTexHandle);
        if (tit != g_textures.end()) UploadTextureToGL(tit->second);
    }
    return D3D_OK_VAL;
}

uint32_t D3dx8_CreateTextureFromFileInMemoryEx(
    uint32_t devObj, uint32_t srcDataPtr, uint32_t srcDataSize,
    uint32_t width, uint32_t height, uint32_t mipLevels,
    uint32_t usage, uint32_t format, uint32_t pool,
    uint32_t filter, uint32_t mipFilter, uint32_t colorKey,
    uint32_t srcInfoPtr, uint32_t palettePtr, uint32_t outTexPtr)
{
    (void)devObj; (void)usage; (void)pool; (void)filter; (void)mipFilter; (void)palettePtr;
    if (!srcDataPtr || !srcDataSize || !outTexPtr) return D3DERR_INVALIDCALL_V;
    if (srcDataPtr + srcDataSize > Recomp_MemLimit()) return D3DERR_INVALIDCALL_V;

    const uint8_t* raw = &g_mem[srcDataPtr];
    int imgW = 0, imgH = 0, imgComp = 0;
    std::vector<uint8_t> rgbaVec;
    uint8_t* stbiPixels = stbi_load_from_memory(raw, (int)srcDataSize, &imgW, &imgH, &imgComp, 4);
    const uint8_t* srcRgba = nullptr;

    if (stbiPixels) {
        srcRgba = stbiPixels;
    } else if (TryDecodeDDS(raw, srcDataSize, imgW, imgH, rgbaVec)) {
        srcRgba = rgbaVec.data();
    } else {
        MEM32(outTexPtr) = 0;
        return D3DERR_INVALIDCALL_V;
    }

    auto isDefaultDim = [](uint32_t v) { return v == 0u || v >= 0xFFFFFFFDu; };
    uint32_t dstW = isDefaultDim(width)  ? (uint32_t)imgW : width;
    uint32_t dstH = isDefaultDim(height) ? (uint32_t)imgH : height;
    uint32_t chosenFmt = format;
    if (chosenFmt == 0u || chosenFmt >= 0xFFFFFFFDu) {
        bool anyAlpha = (imgComp == 4 || colorKey != 0u);
        if (!anyAlpha) {
            size_t nPx = (size_t)imgW * (size_t)imgH;
            for (size_t i = 0; i < nPx; ++i) {
                if (srcRgba[i * 4 + 3] < 255u) { anyAlpha = true; break; }
            }
        }
        chosenFmt = anyAlpha ? FMT_A8R8G8B8 : FMT_X8R8G8B8;
    }

    if (srcInfoPtr) {
        MEM32(srcInfoPtr + 0x00) = (uint32_t)imgW;
        MEM32(srcInfoPtr + 0x04) = (uint32_t)imgH;
        MEM32(srcInfoPtr + 0x08) = 1u;
        MEM32(srcInfoPtr + 0x0C) = 1u;
        MEM32(srcInfoPtr + 0x10) = chosenFmt;
        MEM32(srcInfoPtr + 0x14) = 3u; // D3DRTYPE_TEXTURE
        MEM32(srcInfoPtr + 0x18) = 0u;
    }

    uint32_t texObj = CreateTextureObjectInternal(dstW, dstH, mipLevels, chosenFmt);
    if (!texObj) {
        if (stbiPixels) stbi_image_free(stbiPixels);
        MEM32(outTexPtr) = 0;
        return D3DERR_INVALIDCALL_V;
    }

    TextureRes& t = g_textures[MEM32(texObj + 0x08)];
    uint8_t* dstBgra = &g_mem[Recomp_ClampAddr(t.pixelsVa)];
    bool useCK = (colorKey != 0u);
    uint8_t ckR = (uint8_t)((colorKey >> 16) & 0xFFu);
    uint8_t ckG = (uint8_t)((colorKey >> 8)  & 0xFFu);
    uint8_t ckB = (uint8_t)(colorKey & 0xFFu);

    if (dstW == (uint32_t)imgW && dstH == (uint32_t)imgH) {
        size_t n = (size_t)dstW * dstH;
        for (size_t i = 0; i < n; ++i) {
            uint8_t r = srcRgba[i * 4 + 0];
            uint8_t g = srcRgba[i * 4 + 1];
            uint8_t b = srcRgba[i * 4 + 2];
            uint8_t a = srcRgba[i * 4 + 3];
            if (useCK && r == ckR && g == ckG && b == ckB) a = 0u;
            dstBgra[i * 4 + 0] = b;
            dstBgra[i * 4 + 1] = g;
            dstBgra[i * 4 + 2] = r;
            dstBgra[i * 4 + 3] = t.hasAlpha ? a : 0xFFu;
        }
    } else {
        for (uint32_t y = 0; y < dstH; ++y) {
            uint32_t sy = (y * (uint32_t)imgH) / dstH;
            for (uint32_t x = 0; x < dstW; ++x) {
                uint32_t sx = (x * (uint32_t)imgW) / dstW;
                const uint8_t* sp = &srcRgba[(sy * (uint32_t)imgW + sx) * 4u];
                uint8_t r = sp[0], g = sp[1], b = sp[2], a = sp[3];
                if (useCK && r == ckR && g == ckG && b == ckB) a = 0u;
                uint8_t* dp = &dstBgra[(y * dstW + x) * 4u];
                dp[0] = b; dp[1] = g; dp[2] = r; dp[3] = t.hasAlpha ? a : 0xFFu;
            }
        }
    }

    if (stbiPixels) stbi_image_free(stbiPixels);
    UploadTextureToGL(t);
    MEM32(outTexPtr) = texObj;
    return D3D_OK_VAL;
}

uint32_t D3d8_GetDeviceVa() {
    return g_deviceSingleton;
}

void D3d8_SetLifecycleCallback(void (*cb)(int eventKind, uint32_t deviceVa)) {
    g_d3d8LifecycleCb = cb;
}

bool D3d8_DispatchMethod(uint32_t va) {
    if (va < D3D8_THUNK_BASE) return false;
    uint32_t offset = va - D3D8_THUNK_BASE;
    if ((offset & 3u) != 0u) return false;
    uint32_t idx = offset >> 2u;
    if (idx >= g_thunkCount) return false;

    g_thunks[idx]();
    // Clean return address (+4) AND __stdcall stack frame (g_thunkRetBytes[idx], which includes `this`!)
    esp += 4u + (uint32_t)g_thunkRetBytes[idx];
    return true;
}
