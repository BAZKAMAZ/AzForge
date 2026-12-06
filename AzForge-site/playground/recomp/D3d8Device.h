#pragma once
#include <cstdint>

// Emulated D3D8 + D3DX8 -> WebGL2 backend for recompiled game.exe.
// Memory layout inside g_mem:
//   0x00710000 .. 0x00711000 : Real COM vtable arrays (uint32_t method thunks)
//   0x00720000 .. 0x00780000 : Reusable 32-byte COM object blocks
//   0x007E0000 .. 0x007E2000 : D3D8 COM method pseudo-addresses

constexpr uint32_t D3D8_VTABLE_MEM_BASE = 0x00710000u;
constexpr uint32_t D3D8_OBJ_POOL_BASE   = 0x00720000u;
constexpr uint32_t D3D8_OBJ_POOL_END    = 0x00780000u;
constexpr uint32_t D3D8_THUNK_BASE      = 0x007E0000u;

void D3d8_Init();
void D3d8_Shutdown();
void D3d8_OnResize(int width, int height);
int  D3d8_GetWidth();
int  D3d8_GetHeight();

// Direct3DCreate8(UINT SDKVersion) -> IDirect3D8* in g_mem
uint32_t D3d8_Direct3DCreate8(uint32_t sdkVersion);

// D3DX8 functions called directly by game.exe (Recomp_CallExternal)
uint32_t D3dx8_CreateTexture(
    uint32_t devObj, uint32_t width, uint32_t height, uint32_t mipLevels,
    uint32_t usage, uint32_t format, uint32_t pool, uint32_t outTexPtr);

uint32_t D3dx8_LoadSurfaceFromSurface(
    uint32_t dstSurfObj, uint32_t dstPal, uint32_t dstRect,
    uint32_t srcSurfObj, uint32_t srcPal, uint32_t srcRect,
    uint32_t filter, uint32_t colorKey);

uint32_t D3dx8_CreateTextureFromFileInMemoryEx(
    uint32_t devObj, uint32_t srcDataPtr, uint32_t srcDataSize,
    uint32_t width, uint32_t height, uint32_t mipLevels,
    uint32_t usage, uint32_t format, uint32_t pool,
    uint32_t filter, uint32_t mipFilter, uint32_t colorKey,
    uint32_t srcInfoPtr, uint32_t palettePtr, uint32_t outTexPtr);

// Dispatches a call when `va` is a D3D8 COM method thunk in [D3D8_THUNK_BASE, ...).
// Assumes return address is already pushed at [esp], `this` at [esp+4], args at [esp+8..].
bool D3d8_DispatchMethod(uint32_t va);

// Optional hook invoked right before EndScene completes (for AzForge 2D HUD overlays).
void D3d8_SetBeforeEndSceneCallback(void (*cb)());

// Device pointer & lifecycle notifications for Forge::D3d8Hook (1=Created, 2=Lost, 3=Reset, 4=Released)
uint32_t D3d8_GetDeviceVa();
void     D3d8_SetLifecycleCallback(void (*cb)(int eventKind, uint32_t deviceVa));
