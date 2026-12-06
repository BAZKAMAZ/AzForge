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

} // extern "C"

int main() {
    return 0;
}
