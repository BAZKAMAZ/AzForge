#pragma once
#include <cstdint>

// Real AzForge 31-subsystem runtime host for azangara.wasm Playground.
bool WasmForge_InstallSubsystems();
void WasmForge_UninstallSubsystems();
void WasmForge_OnGameInitialized();

// Dynamic mod.wasm lifecycle (real Emscripten SIDE_MODULE loaded into Module.FS)
int  WasmForge_LoadMod(const char* memfsWasmPath);
void WasmForge_UnloadMod();
int  WasmForge_IsModLoaded();
void WasmForge_ExecConsole(const char* cmdLine);
int  WasmForge_GetSubsystemCount();
