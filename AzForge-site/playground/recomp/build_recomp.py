#!/usr/bin/env python3
"""
Parallel Emscripten builder for statically recompiled original game.exe +
ALL 31 REAL AzForge/src/Api/*.cpp subsystems -> AzForge-site/playground/azangara.js + azangara.wasm
"""
from __future__ import annotations

import concurrent.futures
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path


def find_empp_cmd() -> list[str]:
    """Locate Emscripten's em++ cross-platform via EMPP_BIN, EMSDK, PATH, or common emsdk dirs."""
    env_bin = os.environ.get("EMPP_BIN", "").strip()
    if env_bin:
        return [env_bin]

    def from_emsdk_root(root: Path) -> list[str] | None:
        empp_py = root / "upstream" / "emscripten" / "em++.py"
        if not empp_py.is_file():
            return None
        env_py = os.environ.get("EMSDK_PYTHON", "").strip()
        if env_py and Path(env_py).is_file():
            return [env_py, str(empp_py)]
        py_dir = root / "python"
        if py_dir.is_dir():
            for pat in ("*/python.exe", "*/bin/python3", "*/bin/python"):
                matches = sorted(py_dir.glob(pat), reverse=True)
                if matches:
                    return [str(matches[0]), str(empp_py)]
        return [sys.executable, str(empp_py)]

    env_emsdk = os.environ.get("EMSDK", "").strip()
    if env_emsdk:
        cmd = from_emsdk_root(Path(env_emsdk))
        if cmd:
            return cmd

    which = shutil.which("em++")
    if which:
        return [which]

    for root in (
        Path.home() / ".emsdk",
        Path.home() / "emsdk",
        Path("/emsdk"),
        Path("C:/emsdk"),
    ):
        cmd = from_emsdk_root(root)
        if cmd:
            return cmd

    raise RuntimeError("Emscripten em++ not found. Activate emsdk or set EMSDK / EMPP_BIN.")


EMPP_CMD = find_empp_cmd()

RECOMP_DIR = Path(__file__).resolve().parent
PLAYGROUND_DIR = RECOMP_DIR.parent
REPO_ROOT = PLAYGROUND_DIR.parent.parent
SRC_ROOT = REPO_ROOT / "src"
SDK_INCLUDE = REPO_ROOT / "sdk" / "include"
OBJ_DIR = RECOMP_DIR / "obj"

# (src_path, obj_rel, kind) where kind in {"gen", "recomp", "forge"}
SOURCES: list[tuple[Path, str, str]] = [
    (RECOMP_DIR / "gen/RecompShard_0.cpp", "obj/RecompShard_0.o", "gen"),
    (RECOMP_DIR / "gen/RecompShard_1.cpp", "obj/RecompShard_1.o", "gen"),
    (RECOMP_DIR / "gen/RecompShard_2.cpp", "obj/RecompShard_2.o", "gen"),
    (RECOMP_DIR / "gen/RecompShard_3.cpp", "obj/RecompShard_3.o", "gen"),
    (RECOMP_DIR / "gen/RecompShard_4.cpp", "obj/RecompShard_4.o", "gen"),
    (RECOMP_DIR / "gen/RecompShard_5.cpp", "obj/RecompShard_5.o", "gen"),
    (RECOMP_DIR / "gen/RecompShard_6.cpp", "obj/RecompShard_6.o", "gen"),
    (RECOMP_DIR / "gen/RecompShard_7.cpp", "obj/RecompShard_7.o", "gen"),
    (RECOMP_DIR / "gen/RecompDispatch.cpp", "obj/RecompDispatch.o", "gen"),
    (RECOMP_DIR / "gen/WasmForgeTrampolines.cpp", "obj/WasmForgeTrampolines.o", "forge"),
    (RECOMP_DIR / "RecompRuntime.cpp", "obj/RecompRuntime.o", "recomp"),
    (RECOMP_DIR / "D3d8Device.cpp", "obj/D3d8Device.o", "recomp"),
    (RECOMP_DIR / "Win32Env.cpp", "obj/Win32Env.o", "recomp"),
    (RECOMP_DIR / "RecompForgeBridge.cpp", "obj/RecompForgeBridge.o", "recomp"),
    (RECOMP_DIR / "RecompMain.cpp", "obj/RecompMain.o", "recomp"),
    # WASM Forge platform adapters & host lifecycle
    (RECOMP_DIR / "wasm_forge/WasmWin32Shim.cpp", "obj/WasmWin32Shim.o", "forge"),
    (RECOMP_DIR / "wasm_forge/WasmCoreAdapters.cpp", "obj/WasmCoreAdapters.o", "forge"),
    (RECOMP_DIR / "wasm_forge/WasmGameModule.cpp", "obj/WasmGameModule.o", "forge"),
    (RECOMP_DIR / "wasm_forge/WasmGameSymbols.cpp", "obj/WasmGameSymbols.o", "forge"),
    (RECOMP_DIR / "wasm_forge/WasmInlineHook.cpp", "obj/WasmInlineHook.o", "forge"),
    (RECOMP_DIR / "wasm_forge/WasmPlaygroundHost.cpp", "obj/WasmPlaygroundHost.o", "forge"),
    # REAL AzForge Core & Game glue
    (SRC_ROOT / "Core/ForgeSubsystems.cpp", "obj/forge_ForgeSubsystems.o", "forge"),
    (SRC_ROOT / "Game/GameFunctions.cpp", "obj/forge_GameFunctions.o", "forge"),
    (SRC_ROOT / "Game/PackageHook.cpp", "obj/forge_PackageHook.o", "forge"),
    (SRC_ROOT / "Game/Signature.cpp", "obj/forge_Signature.o", "forge"),
]

# Add ALL real AzForge/src/Api/*.cpp files (except ModManagerApi.cpp which is stubbed in WasmCoreAdapters.cpp)
for api_cpp in sorted((SRC_ROOT / "Api").glob("*.cpp")):
    if api_cpp.name == "ModManagerApi.cpp":
        continue
    SOURCES.append((api_cpp, f"obj/api_{api_cpp.stem}.o", "forge"))

EXPORTED_FUNCTIONS = [
    "_main",
    "_AzPlayground_Boot",
    "_AzPlayground_TickDt",
    "_AzPlayground_OnKey",
    "_AzPlayground_OnChar",
    "_AzPlayground_OnMouseMove",
    "_AzPlayground_OnMouseButton",
    "_AzPlayground_OnMouseWheel",
    "_AzPlayground_ExecConsole",
    "_AzPlayground_VerifyForgeApi",
    "_AzPlayground_ResumeAudio",
    "_AzPlayground_RequestReturnToLauncher",
    "_AzPlayground_LoadMod",
    "_AzPlayground_UnloadMod",
    "_AzPlayground_IsModLoaded",
    "_AzPlayground_GetSubsystemCount",
    "_AzPlayground_GdiMeasure",
    "_AzPlayground_GdiTextOut",
]

EXPORTED_RUNTIME_METHODS = [
    "ccall",
    "cwrap",
    "FS",
    "UTF8ToString",
    "stringToNewUTF8",
]

# Strict Asyncify whitelist: ONLY the modal Win32 Launcher / D3D8 Config DialogBoxParamA
# call stack (including real LauncherApi detours/trampolines) plus async dlopen() for
# loading compiled mod side-modules. Keeps all ~2,490 gameplay/physics/AI/rendering
# functions & 30 other AzForge subsystems at full native speed and slashes azangara.wasm
# from ~25 MiB -> ~9.8 MiB (~1.8 MiB gzipped)!
ASYNCIFY_ONLY = [
    "AzPlayground_Boot",
    "AzPlayground_LoadMod",
    "WasmForge_LoadMod(char const*)",
    "dlopen",
    "_dlopen",
    "sub_00424D80()",
    "sub_0041D360()",
    "sub_00408BA0()",
    "sub_00424520()",
    "sub_00424210()",
    "sub_0040C7E0()",
    "sub_0040C5D0()",
    "sub_0040C3B0()",
    "sub_0040C350()",
    "sub_00478D50()",
    "Recomp_CallIndirect(unsigned int)",
    "Win32_DispatchIAT(unsigned int)",
    "Win32_HandleIatCall",
    "Win32_RunDialogBoxParamA",
    "Win32_CallGuestWndProc",
    # LauncherApi hooks & trampolines on the modal DialogBoxParamA stack
    "WasmHook_Dispatch_00408BA0()",
    "WasmHook_Dispatch_00424520()",
    "WasmHook_Dispatch_0040C7E0()",
    "WasmHook_Dispatch_0040C5D0()",
    "WasmHook_Dispatch_0040C3B0()",
    "*OrigTramp_00408BA0*",
    "*OrigTramp_00424520*",
    "*OrigTramp_0040C7E0*",
    "*OrigTramp_0040C5D0*",
    "*OrigTramp_0040C3B0*",
    "Forge::RunDetour()",
    "*RunModalDetour*",
    "*OnCommandDetour*",
    "*OnInitDialogDetour*",
    "*HideOptionalButtonsDetour*",
    "*WasmBridge::CallGuest*",
    "*WasmBridge::DispatchFromGuest*",
]

COMMON_HEADERS = [
    RECOMP_DIR / "RecompCpu.h",
    RECOMP_DIR / "D3d8Device.h",
    RECOMP_DIR / "Win32Env.h",
    RECOMP_DIR / "RecompForgeBridge.h",
    RECOMP_DIR / "gen/RecompDecls.h",
    RECOMP_DIR / "gen/WasmForgeTrampolines.h",
    RECOMP_DIR / "wasm_forge/WasmCallBridge.h",
    RECOMP_DIR / "wasm_forge/WasmPlaygroundHost.h",
    RECOMP_DIR / "wasm_forge/compat/windows.h",
    SRC_ROOT / "Game/GameModule.h",
]


def needs_rebuild(src: Path, obj: Path, kind: str, force: bool) -> bool:
    if force or not obj.is_file():
        return True
    obj_mtime = obj.stat().st_mtime
    if src.stat().st_mtime > obj_mtime:
        return True
    hdrs = COMMON_HEADERS[:6] if kind == "gen" else COMMON_HEADERS
    if src.name == "WasmGameSymbols.cpp":
        hdrs = hdrs + [RECOMP_DIR / "gen/WasmGameSymbolOrder.inc", SRC_ROOT / "Game/GameSymbolTable.h"]
    for hp in hdrs:
        if hp.is_file() and hp.stat().st_mtime > obj_mtime:
            return True
    return False


def compile_one(item: tuple[Path, str, str], force: bool) -> tuple[str, int, str]:
    src, obj_rel, kind = item
    obj = RECOMP_DIR / obj_rel
    label = src.name
    if not needs_rebuild(src, obj, kind, force):
        return (label, 0, "up-to-date")

    flags = ["-std=c++20", "-O2", "-c", str(src), "-o", str(obj)]
    if kind == "gen":
        flags += ["-Wno-unused-label", "-Wno-unused-variable", "-Wno-unused-but-set-variable"]
    elif kind == "recomp":
        flags += ["-Wall", "-Wextra", "-Wno-unused-parameter", "-Wno-unused-function"]
    else:  # "forge" (real AzForge/src/Api/*.cpp + wasm_forge adapters)
        flags += [
            "-I", str(RECOMP_DIR / "wasm_forge" / "compat"),
            "-I", str(RECOMP_DIR / "wasm_forge"),
            "-I", str(REPO_ROOT),
            "-I", str(SDK_INCLUDE),
            "-include", str(RECOMP_DIR / "wasm_forge" / "compat" / "windows.h"),
            "-D__cdecl=",
            "-D__stdcall=",
            "-D__fastcall=",
            "-D__thiscall=",
            "-D__declspec(x)=",
            "-Wno-ignored-attributes",
            "-Wno-unknown-pragmas",
            "-Wno-unused-parameter",
            "-Wno-unused-function",
            "-Wno-unused-variable",
            "-Wno-missing-field-initializers",
            "-Wno-sign-compare",
            "-Wno-reorder",
        ]

    t0 = time.time()
    proc = subprocess.run(
        [*EMPP_CMD, *flags],
        cwd=str(RECOMP_DIR),
        capture_output=True,
        text=True,
    )
    dt = time.time() - t0
    out = (proc.stdout + proc.stderr).strip()
    return (label, proc.returncode, f"{dt:.1f}s" + (f"\n{out}" if out else ""))


def main() -> int:
    force = "--force" in sys.argv
    OBJ_DIR.mkdir(parents=True, exist_ok=True)
    t_all = time.time()

    workers = min(8, os.cpu_count() or 4)
    print(f"Building {len(SOURCES)} translation units (incl. ALL real AzForge/src/Api subsystems) with {workers} workers...")
    failed = False
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = [ex.submit(compile_one, item, force) for item in SOURCES]
        for fut in concurrent.futures.as_completed(futs):
            label, rc, msg = fut.result()
            status = "OK" if rc == 0 else f"FAIL({rc})"
            print(f"  [{status}] {label:32s} {msg}")
            if rc != 0:
                failed = True

    if failed:
        print("Compilation failed.")
        return 1

    out_js = PLAYGROUND_DIR / "azangara.js"
    objs = [str(RECOMP_DIR / o) for _, o, _ in SOURCES]
    link_cmd = [
        *EMPP_CMD,
        "-O1",
        *objs,
        "-o", str(out_js),
        "-sMAIN_MODULE=1",
        "-Wl,--global-base=134217728",
        "-sUSE_WEBGL2=1",
        "-sFULL_ES3=1",
        "-lopenal",
        "-sFORCE_FILESYSTEM=1",
        "-sINITIAL_MEMORY=268435456",
        "-sALLOW_MEMORY_GROWTH=1",
        "-sMAXIMUM_MEMORY=536870912",
        "-sSTACK_SIZE=2097152",
        "-sASYNCIFY=1",
        "-sASYNCIFY_STACK_SIZE=65536",
        f"-sASYNCIFY_IMPORTS={json.dumps(['emscripten_sleep', '_dlopen_js'])}",
        f"-sASYNCIFY_ONLY={json.dumps(ASYNCIFY_ONLY)}",
        f"-sEXPORTED_FUNCTIONS={json.dumps(EXPORTED_FUNCTIONS)}",
        f"-sEXPORTED_RUNTIME_METHODS={json.dumps(EXPORTED_RUNTIME_METHODS)}",
    ]

    print(f"Linking {len(objs)} objects -> {out_js} ...")
    t_link = time.time()
    proc = subprocess.run(link_cmd, cwd=str(RECOMP_DIR), capture_output=True, text=True)
    if proc.stdout.strip():
        print(proc.stdout.strip())
    if proc.stderr.strip():
        print(proc.stderr.strip())
    if proc.returncode != 0:
        print(f"Link failed with exit code {proc.returncode}")
        return proc.returncode

    wasm_path = PLAYGROUND_DIR / "azangara.wasm"
    js_sz = out_js.stat().st_size if out_js.is_file() else 0
    wasm_sz = wasm_path.stat().st_size if wasm_path.is_file() else 0
    print(f"LINK OK in {time.time() - t_link:.1f}s (total {time.time() - t_all:.1f}s)")
    print(f"  {out_js.name}: {js_sz:,} bytes ({js_sz / 1024:.1f} KB)")
    print(f"  {wasm_path.name}: {wasm_sz:,} bytes ({wasm_sz / 1048576:.2f} MB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
