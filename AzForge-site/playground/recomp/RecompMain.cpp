#include "RecompCpu.h"
#include "D3d8Device.h"
#include "Win32Env.h"
#include "RecompForgeBridge.h"
#include "wasm_forge/WasmPlaygroundHost.h"
#include "gen/RecompDecls.h"

#include <vector>
#include <string>
#include <cstring>
#include <cstdio>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#define EXPORT_FN EMSCRIPTEN_KEEPALIVE
#else
#define EXPORT_FN
#endif

namespace {

static std::vector<uint8_t> g_exeImageCache;
static bool g_gameRunning = false;

static bool EnsureExeImageLoaded() {
    if (!g_exeImageCache.empty()) return true;
    FILE* fp = std::fopen("__recomp__/game_exe_image.bin", "rb");
    if (!fp) fp = std::fopen("/__recomp__/game_exe_image.bin", "rb");
    if (!fp) return false;
    std::fseek(fp, 0, SEEK_END);
    long sz = std::ftell(fp);
    std::fseek(fp, 0, SEEK_SET);
    if (sz <= 0 || sz > 0x00300000L) {
        std::fclose(fp);
        return false;
    }
    g_exeImageCache.resize((size_t)sz);
    size_t got = std::fread(g_exeImageCache.data(), 1, (size_t)sz, fp);
    std::fclose(fp);
    return got == (size_t)sz;
}

static void RunCrtStaticInitializers() {
    // .CRT$XCU table in game.exe: 0x004C72F4 .. 0x004C7398 (41/42 void(__cdecl*)() static ctors)
    for (uint32_t slot = 0x004C72F4u; slot <= 0x004C7398u; slot += 4u) {
        uint32_t fnVa = MEM32(slot);
        if (fnVa >= 0x00401000u && fnVa < 0x004C7000u) {
            uint32_t savedEsp = esp;
            PUSH32(RECOMP_RET_SENTINEL);
            Recomp_CallIndirect(fnVa);
            esp = savedEsp;
        }
    }
}

static void ShutdownGuestGame() {
    if (!g_gameRunning) return;
    g_gameRunning = false;

    // Write Azangara.cfg via Config_Write(0, 0) & App_Shutdown()
    uint32_t cfg = MEM32(0x0067A0D8u);
    if (cfg) {
        uint32_t savedEsp = esp;
        PUSH32(0u);
        PUSH32(0u);
        ecx = cfg;
        PUSH32(RECOMP_RET_SENTINEL);
        sub_00423060();
        esp = savedEsp;
    }
    WasmForge_UninstallSubsystems();
    {
        uint32_t savedEsp = esp;
        PUSH32(RECOMP_RET_SENTINEL);
        sub_00424EF0();
        esp = savedEsp;
    }
    D3d8_Shutdown();
    Win32_ResetState();
}

} // namespace

extern "C" {

// Boots original game.exe: restores pristine PE image, runs .CRT$XCU ctors, runs Game_Init (0x00424D80)
// which opens authentic Win32 Launcher (102), handles Config... (101), and on Play initializes D3D8/OpenAL/Menus!
EXPORT_FN __attribute__((noinline))
int AzPlayground_Boot(const char* modPath) {
    if (g_gameRunning) {
        ShutdownGuestGame();
    }
    if (!EnsureExeImageLoaded()) {
#ifdef __EMSCRIPTEN__
        EM_ASM({ console.error("[Recomp] Failed to load /__recomp__/game_exe_image.bin from MEMFS!"); });
#endif
        return 0;
    }

    // 1. Fresh 128 MB guest address space (0x00001000 .. 0x07FFFFFF; never touch address 0
    //    or >= 0x08000000 where azangara.wasm / src/Api / mod.wasm globals & heap live!)
    Recomp_InitMemBase();
    memset(reinterpret_cast<void*>(0x00001000u), 0, RECOMP_MEM_SIZE - 0x00001000u);
    memcpy(reinterpret_cast<void*>(0x00400000u), g_exeImageCache.data(), g_exeImageCache.size());

    Recomp_ResetRuntime();
    D3d8_Shutdown();
    Win32_ResetState();
    ForgeBridge_ResetAll();

    // 2. Patch PE IAT thunks
    Win32_InitIAT();
    D3d8_SetBeforeEndSceneCallback(nullptr);
    Win32_SetModalTickCallback(nullptr);

    // 3. Execute all C++ global constructors in .CRT$XCU
    RunCrtStaticInitializers();

    // 3b. Boot REAL AzForge (all 31 src/Api subsystems + PackageHook + D3d8Hook)
    //     and load the user's compiled mod.wasm BEFORE Launcher_Run opens the Launcher!
    if (!WasmForge_InstallSubsystems()) return -1;
    if (modPath && *modPath && WasmForge_LoadMod(modPath) != 0) {
        WasmForge_UninstallSubsystems();
        return -1;
    }

    // 4. Call game.exe::Game_Init (sub_00424D80) -> runs modal Win32 Launcher (102), then initializes engine!
    PUSH32(RECOMP_RET_SENTINEL);
    sub_00424D80();
    bool ok = ((eax & 0xFFu) != 0u);

    if (!ok) {
        WasmForge_UninstallSubsystems();
        D3d8_Shutdown();
        Win32_ResetState();
        return 0;
    }

    // Ensure nsMainWnd knows the browser game canvas is active/focused
    MEM8(0x0067CB99u) = 1u;
    Win32_PumpWindowMessages();

    g_gameRunning = true;
    WasmForge_OnGameInitialized();
    ForgeBridge_OnGameInitialized();
    return 1;
}

// Per-frame tick called by requestAnimationFrame once AzPlayground_Boot() resolves with 1.
// Returns 1 while running, 0 when the user clicked QUIT in Main Menu (signals JS to re-open Launcher).
EXPORT_FN
int AzPlayground_TickDt(double dt) {
    (void)dt;
    if (!g_gameRunning || Win32_IsDialogOpen()) return 1;

    Win32_PumpWindowMessages();

    // Native game.exe frame tick (0x00425000) — drives real FrameApi / AmodUpdate too!
    uint32_t savedEsp = esp;
    PUSH32(RECOMP_RET_SENTINEL);
    sub_00425000();
    esp = savedEsp;

    ForgeBridge_PostFrame();

    // Check quit flag (sub_00424090 or WM_QUIT)
    savedEsp = esp;
    PUSH32(RECOMP_RET_SENTINEL);
    sub_00424090();
    esp = savedEsp;
    bool wantQuit = ((eax & 0xFFu) != 0u) || Win32_HasQuitMessage();
    if (wantQuit) {
        ShutdownGuestGame();
#ifdef __EMSCRIPTEN__
        EM_ASM({
            if (window.onAzForgeGameQuit) window.onAzForgeGameQuit();
        });
#endif
        return 0;
    }
    return 1;
}

EXPORT_FN void AzPlayground_OnKey(int vk, int down) {
    if (!g_gameRunning || Win32_IsDialogOpen()) return;
    Win32_OnKey(vk, down != 0);
}

EXPORT_FN void AzPlayground_OnChar(int ch) {
    if (!g_gameRunning || Win32_IsDialogOpen()) return;
    Win32_OnChar(ch);
}

EXPORT_FN void AzPlayground_OnMouseMove(int clientX, int clientY, int viewW, int viewH) {
    if (!g_gameRunning || Win32_IsDialogOpen()) return;
    Win32_OnMouseMove(clientX, clientY, viewW, viewH);
}

EXPORT_FN void AzPlayground_OnMouseButton(int button, int down) {
    if (!g_gameRunning || Win32_IsDialogOpen()) return;
    Win32_OnMouseButton(button, down != 0);
}

EXPORT_FN void AzPlayground_OnMouseWheel(int delta) {
    if (!g_gameRunning || Win32_IsDialogOpen()) return;
    Win32_OnMouseWheel(delta);
}

EXPORT_FN void AzPlayground_ExecConsole(const char* cmdLine) {
    if (!g_gameRunning || Win32_IsDialogOpen()) return;
    WasmForge_ExecConsole(cmdLine);
}

EXPORT_FN int AzPlayground_LoadMod(const char* memfsWasmPath) {
    return WasmForge_LoadMod(memfsWasmPath);
}

EXPORT_FN void AzPlayground_UnloadMod() {
    WasmForge_UnloadMod();
}

EXPORT_FN int AzPlayground_IsModLoaded() {
    return WasmForge_IsModLoaded();
}

EXPORT_FN int AzPlayground_GetSubsystemCount() {
    return WasmForge_GetSubsystemCount();
}

EXPORT_FN int AzPlayground_VerifyForgeApi() {
    return ForgeBridge_VerifyForgeApi();
}

EXPORT_FN void AzPlayground_ResumeAudio() {
    Win32_ResumeAudio();
}

EXPORT_FN int AzPlayground_RequestReturnToLauncher() {
    if (!g_gameRunning) return 0;
    ShutdownGuestGame();
#ifdef __EMSCRIPTEN__
    EM_ASM({
        if (window.onAzForgeGameQuit) window.onAzForgeGameQuit();
    });
#endif
    return 1;
}

#ifdef __EMSCRIPTEN__
EM_JS(int, js_gdi_measure, (
    const char* facePtr, int px, int weight, int italic,
    const char* txtPtr, int len, int* outWPtr, int* outHPtr, int* outAscPtr),
{
    if (typeof document === "undefined") return 0;
    var g = window._azGdiFont || (window._azGdiFont = {});
    if (!g.ctx) {
        var c = document.createElement("canvas");
        c.width = 128;
        c.height = 64;
        g.canvas = c;
        g.ctx = c.getContext("2d", { willReadFrequently: true });
        if (!g.ctx) return 0;
        g.decodeAnsi = function (ptr, n) {
            if (!ptr || n <= 0) return "";
            var u8 = HEAPU8.subarray(ptr, ptr + n);
            var hasHi = false;
            for (var i = 0; i < n; i++) { if (u8[i] >= 0x80) { hasHi = true; break; } }
            if (!hasHi) {
                var s = "";
                for (var k = 0; k < n; k++) s += String.fromCharCode(u8[k]);
                return s;
            }
            try {
                if (!g.utf8) g.utf8 = new TextDecoder("utf-8", { fatal: true });
                return g.utf8.decode(u8);
            } catch (_) {}
            try {
                if (!g.cp1251) g.cp1251 = new TextDecoder("windows-1251");
                return g.cp1251.decode(u8);
            } catch (_) {}
            var s2 = "";
            for (var j = 0; j < n; j++) s2 += String.fromCharCode(u8[j]);
            return s2;
        };
        g.makeCssFont = function (fp, sizePx, wt, it) {
            var raw = fp ? UTF8ToString(fp) : "";
            var clean = raw.replace(/[^A-Za-z0-9 _-]/g, "").trim();
            var low = clean.toLowerCase();
            var fb = '"Trebuchet MS", "Segoe UI", Arial, sans-serif';
            if (/mono|consolas|courier|fixed|terminal|lucida console/.test(low)) fb = "monospace";
            else if (/times|georgia|serif|cambria|garamond|palatino/.test(low)) fb = "serif";
            var sz = Math.max(4, Math.min(256, sizePx || 16));
            var wNum = wt > 0 ? Math.max(100, Math.min(900, Math.round(wt / 100) * 100)) : 400;
            var prefix = (it ? "italic " : "") + wNum + " " + sz + "px ";
            return clean ? (prefix + '"' + clean + '", ' + fb) : (prefix + fb);
        };
    }
    var ctx = g.ctx;
    var sz = Math.max(4, Math.min(256, px || 16));
    ctx.font = g.makeCssFont(facePtr, sz, weight, italic);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    var str = g.decodeAnsi(txtPtr, len);
    var m = ctx.measureText(str || "Mg");
    var ascVal = (m.fontBoundingBoxAscent > 0) ? Math.ceil(m.fontBoundingBoxAscent) : Math.ceil(sz * 0.86);
    var descVal = (m.fontBoundingBoxDescent > 0) ? Math.ceil(m.fontBoundingBoxDescent) : Math.ceil(sz * 0.24);
    var topPad = Math.max(1, Math.round(sz * 0.08));
    var lineH = Math.max(sz, ascVal + descVal + topPad);
    var advW = 0;
    if (str.length > 0) {
        var leftBear = (m.actualBoundingBoxLeft > 0) ? Math.ceil(m.actualBoundingBoxLeft) : 0;
        var rightBox = (m.actualBoundingBoxRight > 0) ? Math.ceil(m.actualBoundingBoxRight) : 0;
        advW = Math.max(1, Math.ceil(Math.max(m.width, rightBox) + leftBear));
    }
    if (outWPtr) HEAP32[outWPtr >> 2] = advW;
    if (outHPtr) HEAP32[outHPtr >> 2] = lineH;
    if (outAscPtr) HEAP32[outAscPtr >> 2] = ascVal + topPad;
    return 1;
});

EM_JS(int, js_gdi_text_out, (
    void* bitsPtr, int dibW, int dibH, int bpp, int topDown,
    const char* facePtr, int px, int weight, int italic,
    int dstX, int dstY, const char* txtPtr, int len,
    uint32_t fgRef, int opaque, uint32_t bgRef),
{
    if (typeof document === "undefined") return 0;
    var g = window._azGdiFont;
    if (!g || !g.ctx) {
        if (typeof _AzPlayground_GdiMeasure === "function") {
            _AzPlayground_GdiMeasure(facePtr, px, weight, italic, 0, txtPtr, len, 0, 0, 0);
        }
        g = window._azGdiFont;
        if (!g || !g.ctx) return 0;
    }
    var c = g.canvas;
    var ctx = g.ctx;
    var sz = Math.max(4, Math.min(256, px || 16));
    var cssFont = g.makeCssFont(facePtr, sz, weight, italic);
    ctx.font = cssFont;
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    var str = g.decodeAnsi(txtPtr, len);
    if (!str.length) return 1;

    var m = ctx.measureText(str);
    var ascVal = (m.fontBoundingBoxAscent > 0) ? Math.ceil(m.fontBoundingBoxAscent) : Math.ceil(sz * 0.86);
    var descVal = (m.fontBoundingBoxDescent > 0) ? Math.ceil(m.fontBoundingBoxDescent) : Math.ceil(sz * 0.24);
    var topPad = Math.max(1, Math.round(sz * 0.08));
    var leftBear = (m.actualBoundingBoxLeft > 0) ? Math.ceil(m.actualBoundingBoxLeft) : 0;
    var rightBox = (m.actualBoundingBoxRight > 0) ? Math.ceil(m.actualBoundingBoxRight) : 0;
    var fillW = Math.max(1, Math.ceil(Math.max(m.width, rightBox) + leftBear));
    var boxW = Math.min(4096, fillW + 2);
    var boxH = Math.min(512, Math.max(sz + 2, ascVal + descVal + topPad + 2));

    if (c.width < boxW || c.height < boxH) {
        c.width = Math.max(c.width, Math.min(4096, boxW + 32));
        c.height = Math.max(c.height, Math.min(512, boxH + 16));
        ctx.font = cssFont;
        ctx.textBaseline = "alphabetic";
        ctx.textAlign = "left";
    }
    ctx.clearRect(0, 0, boxW, boxH);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(str, leftBear, topPad + ascVal);

    var img = ctx.getImageData(0, 0, boxW, boxH).data;
    var bytesPerPx = bpp >> 3;
    var stride = (dibW * bytesPerPx + 3) & ~3;
    fgRef = fgRef >>> 0;
    bgRef = bgRef >>> 0;
    var fgR = fgRef & 0xFF;
    var fgG = (fgRef >> 8) & 0xFF;
    var fgB = (fgRef >> 16) & 0xFF;
    var bgR = bgRef & 0xFF;
    var bgG = (bgRef >> 8) & 0xFF;
    var bgB = (bgRef >> 16) & 0xFF;
    var heap = HEAPU8;

    var sy0 = dstY < 0 ? -dstY : 0;
    var sy1 = Math.min(boxH, dibH - dstY);
    var sx0 = dstX < 0 ? -dstX : 0;
    var sx1 = Math.min(boxW, dibW - dstX);
    if (sy0 >= sy1 || sx0 >= sx1) return 1;

    for (var sy = sy0; sy < sy1; sy++) {
        var dy = dstY + sy;
        var rowIdx = topDown ? dy : (dibH - 1 - dy);
        var rowOff = bitsPtr + rowIdx * stride;
        var srcRow = sy * boxW;
        for (var sx = sx0; sx < sx1; sx++) {
            var a = img[(srcRow + sx) * 4 + 3];
            var off = rowOff + (dstX + sx) * bytesPerPx;
            if (opaque && sx < fillW) {
                if (a === 0) {
                    heap[off] = bgB;
                    heap[off + 1] = bgG;
                    heap[off + 2] = bgR;
                    if (bytesPerPx === 4) heap[off + 3] = 255;
                    continue;
                }
                var inv = 255 - a;
                heap[off] = ((fgB * a + bgB * inv + 127) / 255) | 0;
                heap[off + 1] = ((fgG * a + bgG * inv + 127) / 255) | 0;
                heap[off + 2] = ((fgR * a + bgR * inv + 127) / 255) | 0;
                if (bytesPerPx === 4) heap[off + 3] = 255;
            } else if (a > 0) {
                if (a === 255) {
                    heap[off] = fgB;
                    heap[off + 1] = fgG;
                    heap[off + 2] = fgR;
                    if (bytesPerPx === 4) heap[off + 3] = 255;
                } else {
                    var inv2 = 255 - a;
                    heap[off] = ((fgB * a + heap[off] * inv2 + 127) / 255) | 0;
                    heap[off + 1] = ((fgG * a + heap[off + 1] * inv2 + 127) / 255) | 0;
                    heap[off + 2] = ((fgR * a + heap[off + 2] * inv2 + 127) / 255) | 0;
                    if (bytesPerPx === 4 && a > heap[off + 3]) heap[off + 3] = a;
                }
            }
        }
    }
    return 1;
});
#endif

// Host-backed Win32 GDI font rasterizer (Canvas 2D offscreen) used by sandboxed
// SIDE_MODULE mods via compat/windows.h (CreateFontA / TextOutA / GetTextExtentPoint32A).
EXPORT_FN int AzPlayground_GdiMeasure(
    const char* face, int pxHeight, int weight, int italic, int charset,
    const char* text, int len, int* outW, int* outH, int* outAscent)
{
    (void)charset;
#ifdef __EMSCRIPTEN__
    if (js_gdi_measure(face, pxHeight, weight, italic, text, len, outW, outH, outAscent)) {
        return 1;
    }
#else
    (void)face; (void)weight; (void)italic; (void)text;
#endif
    int h = pxHeight > 0 ? pxHeight : 16;
    if (outW) *outW = len > 0 ? len * ((h * 3) / 5) : 0;
    if (outH) *outH = h;
    if (outAscent) *outAscent = (h * 4) / 5;
    return 0;
}

EXPORT_FN int AzPlayground_GdiTextOut(
    void* dibBits, int dibW, int dibH, int bpp, int topDown,
    const char* face, int pxHeight, int weight, int italic, int charset,
    int x, int y, const char* text, int len,
    uint32_t textColorRef, int opaque, uint32_t bkColorRef)
{
    (void)charset;
    if (!dibBits || dibW <= 0 || dibH <= 0 || (bpp != 24 && bpp != 32)) return 0;
    if (!text || len <= 0) return 1;
#ifdef __EMSCRIPTEN__
    return js_gdi_text_out(dibBits, dibW, dibH, bpp, topDown, face, pxHeight, weight, italic,
                           x, y, text, len, textColorRef, opaque, bkColorRef);
#else
    (void)topDown; (void)face; (void)pxHeight; (void)weight; (void)italic;
    (void)x; (void)y; (void)textColorRef; (void)opaque; (void)bkColorRef;
    return 0;
#endif
}

} // extern "C"

int main() {
    return 0;
}
