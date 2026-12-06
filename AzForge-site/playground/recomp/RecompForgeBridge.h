#pragma once

// Lightweight read-only scene telemetry for the Playground viewport Stats bar.
// All mod API execution runs directly through real AzForge/src/Api/*.cpp subsystems
// via wasm_forge/WasmPlaygroundHost.cpp (zero hardcoded mod dispatch).
void ForgeBridge_ResetAll();
void ForgeBridge_OnGameInitialized();
void ForgeBridge_PostFrame();
int  ForgeBridge_VerifyForgeApi();
