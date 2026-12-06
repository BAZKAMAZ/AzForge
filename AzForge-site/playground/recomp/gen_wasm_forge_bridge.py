#!/usr/bin/env python3
"""
Automated WASM <-> x86 Recomp Bridge Generator for Real AzForge/src/Api/*.cpp.

Scans AzForge/src/Api/*.cpp, src/Game/GameFunctions.cpp, src/Game/PackageHook.cpp,
src/Game/Addresses/*.h, src/Game/GameSymbolTable.h, and gen/RecompShard_*.cpp to:
  1. Extract the exact C++ calling convention, return type, and parameter types for
     every game.exe function resolved via GameModule::Resolve / GameSymbols::Address
     or hooked via InlineHook::Install.
  2. Cross-verify every function's calling convention against the recompiled x86
     RET stack-cleanup bytes (`esp += N; return;`) in gen/RecompShard_*.cpp.
  3. Generate gen/WasmForgeTrampolines.h and gen/WasmForgeTrampolines.cpp.
  4. Idempotently inject 1-line hook entry checks into every hooked sub_XXXXXXXX()
     in gen/RecompShard_*.cpp.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

RECOMP_DIR = Path(__file__).resolve().parent
GEN_DIR = RECOMP_DIR / "gen"
REPO_ROOT = RECOMP_DIR.parent.parent.parent
SRC_DIR = REPO_ROOT / "src"

# Code-section VAs that src/Api/*.cpp compares for raw guest pointer identity, passes
# directly as raw guest pointers into game.exe, or byte-patches in .text (MUST remain
# raw 1:1 VAs from GameModule::Resolve, never mapped to a WASM trampoline index!).
RAW_VA_EXCLUSIONS = {
    0x004302B9,  # kMonsterJumpKeysGuard (2-byte .text patch site)
    0x004460A0,  # kMonsterThinkMummy (compared against entity->think)
    0x00445C30,  # kMonsterThinkMummy2 (compared against entity->think)
    0x0044DB80,  # kParticleTrailUpdate (passed to game's Particle_AttachUpdate)
    0x0041D440,  # kAppRenderFrame (compared against AppState vtable)
    0x0041D450,  # kAppUpdateFrame (compared against AppState vtable)
    0x0041D540,  # kAppShellFrame (compared against AppState vtable)
    0x0041D390,  # kMainLoadDataPak (compared against AppState vtable)
}

# Variadic functions (3 total) handled with custom vsnprintf trampolines
VARIADIC_VAS = {
    0x004220C0: "GameConsoleWrite",  # void(__cdecl*)(int level, const char* fmt, ...)
    0x00424140: "MsgBoxFatalError",  # void(__cdecl*)(const char* fmt, ...)
    0x00461AD9: "GameFprintf",       # int(__cdecl*)(void* file, const char* fmt, ...)
}

# Explicit signatures for table-driven / helper-indirected VAs and known overrides
# Format: va -> (cc, ret_wasm, (param_wasm, ...), is_hooked, label)
# cc in {"cdecl", "stdcall", "fastcall", "thiscall"}
# types in {"v", "i32", "f32"}
EXPLICIT_SPECS: dict[int, tuple[str, str, tuple[str, ...], bool, str]] = {
    # Unified ABI resolutions (matching all callers after unifying 3 typedefs)
    0x00442620: ("fastcall", "v",   ("i32", "i32", "i32", "i32"), False, "kScoreAdd"),
    0x0043C090: ("stdcall",  "i32", ("i32", "i32"),               True,  "MenuLoadFromScript"),
    0x00450610: ("fastcall", "v",   ("i32", "i32"),               True,  "kScoreSaverSave"),

    # LauncherApi hooks (table/InstallOne driven)
    0x00408BA0: ("cdecl",    "i32", (),                           True,  "kLauncherRun"),
    0x0040C7E0: ("fastcall", "i32", ("i32", "i32"),               True,  "LauncherOnInitDialog"),
    0x0040C5D0: ("fastcall", "i32", ("i32", "i32", "i32", "i32"), True,  "LauncherOnCommand"),
    0x00424520: ("fastcall", "v",   ("i32", "i32", "i32", "i32", "i32"), True, "DialogRunModal"),
    0x0040C3B0: ("fastcall", "v",   ("i32", "i32"),               True,  "LauncherHideOptionalButtons"),

    # ObjectsMenuApi hooks & ElementSpec / DecorationSpec tables
    0x004527A0: ("fastcall", "i32", ("i32", "i32", "i32"),        True,  "MenuParseScript"),
    0x0043CA40: ("fastcall", "i32", ("i32", "i32", "i32", "i32", "i32", "i32"), True, "MenuRegister"),
    0x00451660: ("fastcall", "v",   ("i32", "i32", "i32"),        True,  "MenuTakeClickResult"),
    0x004582B0: ("fastcall", "v",   ("i32", "i32", "f32", "f32"), True,  "kNewGameOnClick"),
    0x0045F4F0: ("fastcall", "i32", ("i32", "i32"),               False, "MenuItemCreate"),
    0x0045F550: ("fastcall", "i32", ("i32", "i32", "i32", "f32"), False, "MenuItemParse"),
    0x0045F2A0: ("fastcall", "i32", ("i32", "i32"),               False, "MenuLogoCreate"),
    0x0045F2D0: ("fastcall", "i32", ("i32", "i32", "i32", "f32"), False, "MenuLogoParse"),
    0x0045EB80: ("fastcall", "i32", ("i32", "i32"),               False, "TextButtonCreate"),
    0x0045EAC0: ("fastcall", "i32", ("i32", "i32"),               False, "ImageButtonCreate"),
    0x0045E130: ("fastcall", "i32", ("i32", "i32"),               False, "HotkeyButtonCreate"),
    0x0045D380: ("fastcall", "i32", ("i32", "i32"),               False, "CastleButtonCreate"),
    0x0045BF50: ("fastcall", "i32", ("i32", "i32"),               False, "MenuListCreate"),
    0x0045CAE0: ("fastcall", "i32", ("i32", "i32", "i32", "i32"), False, "MenuListParse"),
    0x0045B460: ("fastcall", "i32", ("i32", "i32"),               False, "MenuSliderCreate"),
    0x00459790: ("fastcall", "i32", ("i32", "i32"),               False, "MenuTableCreate"),
    0x0045A0B0: ("fastcall", "i32", ("i32", "i32", "i32"),        False, "MenuTableParse"),
    0x004525C0: ("fastcall", "v",   ("i32", "i32", "i32"),        False, "MenuAddElement"),
    0x00452780: ("fastcall", "v",   ("i32", "i32", "i32"),        False, "MenuAddTable"),
    0x0044B320: ("cdecl",    "i32", ("i32", "i32"),               False, "MenuParseImages"),
    0x0044B5C0: ("cdecl",    "i32", ("i32",),                     False, "MenuParseAnimatedImages"),
    0x0044B7E0: ("cdecl",    "i32", ("i32",),                     False, "MenuParseStaticText"),

    # FrameApi / RenderApi / WorldApi / PackageHook
    0x00425000: ("cdecl",    "v",   (),                           True,  "GameFrameTick"),
    0x0047A110: ("fastcall", "v",   ("i32", "i32"),               True,  "RenderPresent"),
    0x0047B230: ("fastcall", "i32", ("i32", "i32"),               True,  "RenderBegin"),
    0x00451420: ("fastcall", "v",   ("i32", "i32"),               True,  "MenuDrawDecorations"),
    0x0040E4B0: ("fastcall", "i32", ("i32", "i32", "i32"),        True,  "LevelLoad"),
    0x0040E050: ("fastcall", "v",   ("i32", "i32"),               True,  "LevelFree"),
    0x0040E110: ("fastcall", "i32", ("i32", "i32", "i32", "i32"), True,  "LevelActivateRoom"),
    0x0040A640: ("fastcall", "v",   ("i32", "i32"),               True,  "SceneSortObjects"),
    0x00422F00: ("stdcall",  "i32", ("i32",),                     True,  "PackageOpenFile"),

    # BonusesApi / InventoryApi / MonstersApi
    0x00430700: ("cdecl",    "v",   (),                           True,  "BonusesFreeResources"),
    0x00430B80: ("cdecl",    "v",   ("i32", "i32"),               True,  "BonusOnTouch"),
    0x00431320: ("cdecl",    "v",   ("i32",),                     True,  "kBonusSpawn"),
    0x00430680: ("cdecl",    "i32", ("i32",),                     True,  "kBonusResFind"),
    0x00431130: ("cdecl",    "v",   ("i32", "i32"),               True,  "kInventoryClearSlot"),
    0x0042F660: ("cdecl",    "v",   (),                           True,  "MonstersFreeResources"),
    0x0042F5F0: ("cdecl",    "i32", ("i32",),                     True,  "kMonsterResFind"),
    0x0042F730: ("cdecl",    "v",   ("i32", "i32", "i32"),        True,  "MonsterParseSpawn"),
    0x0042FD60: ("cdecl",    "v",   ("i32",),                     True,  "MonsterSpawnPlacement"),
    0x0042FDB0: ("cdecl",    "v",   ("i32",),                     True,  "MonsterKill"),

    # CameraApi (including CallPlain / CallPoint helpers + hooks)
    0x0044D620: ("fastcall", "v",   ("i32", "i32", "f32"),        True,  "kCameraUpdate"),
    0x0044D140: ("fastcall", "v",   ("i32", "i32", "i32"),        True,  "kCameraPlace"),
    0x0044D0F0: ("fastcall", "v",   ("i32", "i32", "i32"),        False, "kCameraFollow"),
    0x0044CD30: ("fastcall", "v",   ("i32", "i32"),               False, "kCameraStartShake"),
    0x0044CDB0: ("fastcall", "v",   ("i32", "i32"),               False, "kCameraStopShake"),
    0x0044D220: ("fastcall", "v",   ("i32", "i32"),               False, "kCameraStopEffect"),
    0x004080C0: ("fastcall", "v",   ("i32", "i32", "f32", "f32", "f32", "f32"), True, "kMatrixPerspective"),

    # PlayerApi (including kAsks table + 5 hooks)
    0x004428F0: ("cdecl",    "v",   ("i32", "i32"),               True,  "kPlayerOnFootUpdate"),
    0x00441AA0: ("cdecl",    "v",   ("i32",),                     True,  "kPlayerLadderUpdate"),
    0x00442BD0: ("cdecl",    "v",   ("i32", "i32"),               True,  "kPlayerChainUpdate"),
    0x00442EB0: ("cdecl",    "v",   ("i32", "i32"),               True,  "kPlayerPipeUpdate"),
    0x00441ED0: ("cdecl",    "v",   ("i32", "i32", "i32"),        True,  "kPlayerAdjustMove"),
    0x00441D70: ("cdecl",    "i32", ("i32",),                     False, "kPlaceAskLeft"),
    0x00441DD0: ("cdecl",    "i32", ("i32",),                     False, "kPlaceAskRight"),
    0x00441E30: ("cdecl",    "i32", ("i32",),                     False, "kPlaceAskClimb"),
    0x00441E60: ("cdecl",    "i32", ("i32",),                     False, "kPlaceAskFooting"),
    0x00441E90: ("cdecl",    "i32", ("i32",),                     False, "kPlaceAskPipe"),

    # MmdApi / TextureApi / ParticlesApi / CtrlsApi / InputApi / ConfigApi / SavApi / DemoApi / SpriteFontApi
    0x00406B80: ("cdecl",    "i32", ("i32",),                     True,  "LoadOrFindModel"),
    0x00406300: ("cdecl",    "v",   ("i32",),                     True,  "ModelRelease"),
    0x0040A0A0: ("fastcall", "v",   ("i32", "i32"),               True,  "SceneDrawModels"),
    0x004146B0: ("cdecl",    "i32", ("i32",),                     True,  "LoadOrFindAnim"),
    0x00408470: ("stdcall",  "v",   ("i32",),                     True,  "ModelDrawNode"),
    0x00406760: ("cdecl",    "v",   ("i32", "i32", "i32", "f32"), True,  "ModelRenderAnimated"),
    0x0047D640: ("fastcall", "v",   ("i32", "i32", "i32"),        True,  "kVerticesRender"),
    0x0047C200: ("fastcall", "i32", ("i32", "i32", "i32", "i32", "i32"), True, "LoadOrFindTexture"),
    0x0041DE20: ("stdcall",  "v",   ("i32", "f32"),               True,  "kParticleStep"),
    0x0040AF70: ("fastcall", "v",   ("i32", "i32"),               True,  "kSceneDrawParticles"),
    0x0044DC20: ("fastcall", "v",   ("i32", "i32", "i32", "i32"), True,  "kParticleSpawnTrail"),
    0x0042C270: ("cdecl",    "v",   ("i32", "i32", "i32"),        True,  "kEntitiesParseFile"),
    0x00426870: ("fastcall", "v",   ("i32", "i32", "i32"),        True,  "kInputShowCursor"),
    0x00423060: ("fastcall", "v",   ("i32", "i32", "i32", "i32"), True,  "kConfigWrite"),
    0x004533B0: ("fastcall", "v",   ("i32", "i32", "i32"),        True,  "kGamePacksWrite"),
    0x004537F0: ("fastcall", "v",   ("i32", "i32", "i32"),        True,  "kGamePacksOpenLevel"),
    0x00439530: ("cdecl",    "i32", ("i32", "i32"),               True,  "kGameSaveToFile"),
    0x00439740: ("cdecl",    "i32", ("i32",),                     True,  "kGameLoadFromFile"),
    0x00437930: ("cdecl",    "i32", (),                           True,  "kDemoActive"),
    0x00437BE0: ("fastcall", "v",   ("i32", "i32", "i32", "i32", "f32"), True, "kDemoGetMove"),
    0x004377C0: ("fastcall", "v",   ("i32", "i32"),               True,  "kDemoBreak"),
    0x00438630: ("fastcall", "i32", ("i32", "i32", "i32"),        True,  "kDemoLoadList"),
    0x004284D0: ("fastcall", "v",   ("i32",),                     True,  "kEventTextRender"),

    # LevelEditorApi (all 16 hooks + helper routines)
    0x004194B0: ("fastcall", "v",   ("i32", "i32", "f32"),        True,  "kEntitiesUpdate"),
    0x0040BE50: ("fastcall", "v",   ("i32", "i32"),               True,  "kSceneRenderWorld"),
    0x0041A5A0: ("fastcall", "v",   ("i32", "i32"),               True,  "kLevelEditorDraw"),
    0x0041FF30: ("fastcall", "v",   ("i32", "i32", "i32", "i32"), True,  "kRoomEditSaveRoomFile"),
    0x004022B0: ("fastcall", "i32", ("i32", "i32", "i32"),        True,  "kNameBufferAssign"),
    0x0041D860: ("fastcall", "i32", ("i32", "i32", "i32"),        True,  "kMazeEditGrowRows"),
    0x0041FEC0: ("fastcall", "v",   ("i32", "i32"),               True,  "kRoomEditDraw"),
    0x0040AC20: ("fastcall", "v",   ("i32", "i32"),               True,  "kSceneDrawObjects"),
    0x0041F2D0: ("fastcall", "v",   ("i32", "i32"),               True,  "kBrushGroupNext"),
    0x0041F270: ("fastcall", "i32", ("i32", "i32", "i32", "i32", "i32"), True, "kBrushFindByCell"),
    0x0041F310: ("fastcall", "v",   ("i32", "i32", "i32", "i32", "i32", "i32", "i32", "i32"), True, "kRoomEditWriteLayer"),
    0x0041F380: ("fastcall", "v",   ("i32", "i32", "i32", "i32", "i32", "i32", "i32", "i32"), True, "kRoomEditReadLayer"),
    0x004202B0: ("fastcall", "i32", ("i32", "i32", "i32"),        True,  "kRoomEditLoadRoomFile"),
    0x0041A860: ("stdcall",  "i32", ("i32", "i32", "i32"),        True,  "kLevelEditorSaveLevel"),
    0x0041FAF0: ("fastcall", "v",   ("i32", "i32", "i32", "i32"), True,  "kRoomEditSetPlace"),
    0x0041FBE0: ("fastcall", "i32", ("i32", "i32"),               True,  "kRoomEditInit"),
}


def wasm_type(t: str) -> str:
    t = re.sub(r"\b(const|volatile|struct|enum|unsigned|signed|long)\b", "", t).strip()
    if "*" in t or "[]" in t:
        return "i32"
    toks = t.split()
    last = toks[-1] if toks else ""
    if last == "void":
        return "v"
    if last == "float":
        return "f32"
    return "i32"


def parse_sig(ret_str: str, cc: str, params_str: str) -> tuple[str, str, tuple[str, ...]]:
    r = wasm_type(ret_str)
    cc_clean = cc.lstrip("_")
    ps = params_str.strip()
    if not ps or ps == "void":
        return (cc_clean, r, ())
    plist: list[str] = []
    known_types = {
        "int", "char", "short", "long", "float", "double", "void",
        "uint32_t", "uint8_t", "uint16_t", "int32_t", "size_t",
        "AmodSoundId", "AmodVoice", "HINSTANCE", "HWND", "FILE",
    }
    for part in ps.split(","):
        part = part.strip()
        if part == "...":
            plist.append("...")
            continue
        tokens = part.replace("*", " * ").split()
        if len(tokens) >= 2 and tokens[-1] != "*" and tokens[-1] not in known_types:
            part_t = " ".join(tokens[:-1])
        else:
            part_t = part
        plist.append(wasm_type(part_t))
    return (cc_clean, r, tuple(plist))


def cpp_type(wt: str) -> str:
    if wt == "v":
        return "void"
    if wt == "f32":
        return "float"
    return "uint32_t"


def cc_enum(cc: str) -> str:
    return {
        "cdecl": "WasmBridge::CC::Cdecl",
        "stdcall": "WasmBridge::CC::Stdcall",
        "fastcall": "WasmBridge::CC::Fastcall",
        "thiscall": "WasmBridge::CC::Thiscall",
    }[cc]


def expected_ret_pop(cc: str, params: tuple[str, ...]) -> int:
    if cc == "cdecl":
        return 4
    n = len(params)
    reg = min(n, 2) if cc == "fastcall" else (min(n, 1) if cc == "thiscall" else 0)
    return 4 + (n - reg) * 4


def main() -> int:
    # 1. Load GameAddress::k* & GameSymbol::*
    addr_map: dict[str, int] = {}
    for hp in sorted((SRC_DIR / "Game" / "Addresses").glob("*.h")):
        for m in re.finditer(r"constexpr\s+uintptr_t\s+(k\w+)\s*=\s*(0x[0-9A-Fa-f]+)", hp.read_text(errors="ignore")):
            addr_map[m.group(1)] = int(m.group(2), 16)

    sym_map: dict[str, int] = {}
    stxt = (SRC_DIR / "Game" / "GameSymbolTable.h").read_text(encoding="utf-8", errors="replace")
    enum_txt = (SRC_DIR / "Game" / "GameSymbols.h").read_text(encoding="utf-8", errors="replace")
    syms = re.findall(r"^\s*(\w+),", enum_txt.split("enum class GameSymbol")[1].split("Count")[0], re.M)
    hints = re.findall(r'"([^"]+)",\s*GameAddress::(k\w+),', stxt)
    symbols = [hint[1:] for _, hint in hints]
    if sorted(symbols) != sorted(syms):
        raise ValueError("Game symbol names and address hints disagree")
    for symbol in symbols:
        sym_map[symbol] = addr_map["k" + symbol]
    order = "".join(f"GameSymbol::{symbol},\n" for symbol in symbols)
    (GEN_DIR / "WasmGameSymbolOrder.inc").write_text(order, encoding="utf-8")

    # 2. Parse RecompShard_*.cpp for exact x86 RET bytes and verify all sub_XXXXXXXX exist
    shard_paths = sorted(GEN_DIR.glob("RecompShard_*.cpp"))
    sub_rets: dict[int, list[int]] = {}
    sub_to_shard: dict[int, Path] = {}
    for sp in shard_paths:
        txt = sp.read_text(encoding="utf-8", errors="replace")
        for m in re.finditer(r"void sub_([0-9A-Fa-f]{8})\(void\)\s*\{", txt):
            va = int(m.group(1), 16)
            end = txt.find("\n}", m.end())
            body = txt[m.end():end]
            rets = sorted(set(int(rm.group(1), 0) for rm in re.finditer(r"esp\s*\+=\s*(0x[0-9A-Fa-f]+|\d+)u?;\s*return;", body)))
            sub_rets[va] = rets
            sub_to_shard[va] = sp

    # 3. Auto-extract all non-explicit code VAs from src/Api/*.cpp, GameFunctions.cpp, PackageHook.cpp
    files = sorted((SRC_DIR / "Api").glob("*.cpp")) + [
        SRC_DIR / "Game" / "GameFunctions.cpp",
        SRC_DIR / "Game" / "PackageHook.cpp",
    ]
    specs: dict[int, tuple[str, str, tuple[str, ...], bool, str]] = dict(EXPLICIT_SPECS)
    prologues = (SRC_DIR / "Game/Addresses/Prologues.h").read_text(encoding="utf-8")
    touch_sites = prologues.split("kMonsterTouchSites[]", 1)[1].split("};", 1)[0]
    for address, name in re.findall(r'\{\s*(0x[0-9A-Fa-f]+),\s*\{[^}]+\},\s*\d+,\s*"([^"]+)"', touch_sites):
        specs[int(address, 16)] = ("cdecl", "v", ("i32", "i32", "i32"), True, name)

    for p in files:
        txt = p.read_text(encoding="utf-8", errors="replace")
        tmap: dict[str, tuple[str, str, tuple[str, ...]]] = {}
        for m in re.finditer(r"typedef\s+([^;]+?)\(\s*(__\w+)\s*\*\s*(\w+)\s*\)\s*\(([^)]*)\)\s*;", txt):
            tmap[m.group(3)] = parse_sig(m.group(1), m.group(2), m.group(4))

        patterns = [
            (r"Routine<(\w+)>\s*\(\s*(?:GameAddress::)?(k\w+)\s*\)", "addr"),
            (r"GameAt<(\w+)>\s*\(\s*(?:GameAddress::)?(k\w+)\s*\)", "addr"),
            (r"reinterpret_cast<(\w+)>\s*\(\s*GameModule::Resolve\s*\(\s*(?:GameAddress::)?(k\w+)\s*\)\s*\)", "addr"),
            (r"reinterpret_cast<(\w+)>\s*\(\s*GameSymbols::Address\s*\(\s*GameSymbol::(\w+)\s*\)\s*\)", "sym"),
        ]
        for pat, kind in patterns:
            for m in re.finditer(pat, txt, re.S):
                tname, key = m.group(1), m.group(2)
                va = addr_map.get(key, 0) if kind == "addr" else sym_map.get(key, 0)
                if not (0x00401000 <= va < 0x004C7000):
                    continue
                if va in RAW_VA_EXCLUSIONS or va in VARIADIC_VAS or va in specs:
                    continue
                if tname in tmap:
                    cc, ret_t, params = tmap[tname]
                    if "..." not in params:
                        specs[va] = (cc, ret_t, params, False, key)

    # Check if ANY code VA referenced in src/Api/*.cpp was missed!
    all_used: dict[int, set[str]] = {}
    for p in files:
        txt = p.read_text(encoding="utf-8", errors="replace")
        for m in re.finditer(r"\b(k[A-Z]\w+)\b", txt):
            kn = m.group(1)
            va = addr_map.get(kn, 0)
            if 0x00401000 <= va < 0x004C7000:
                all_used.setdefault(va, set()).add(f"{p.name}:{kn}")
        for m in re.finditer(r"GameSymbol::(\w+)", txt):
            sn = m.group(1)
            va = sym_map.get(sn, 0)
            if 0x00401000 <= va < 0x004C7000:
                all_used.setdefault(va, set()).add(f"{p.name}:Sym:{sn}")

    missing = sorted(
        va for va in all_used
        if va not in specs and va not in RAW_VA_EXCLUSIONS and va not in VARIADIC_VAS
    )
    if missing:
        print(f"WARNING: {len(missing)} code VAs without signature spec:")
        for va in missing:
            print(f"  0x{va:08X}: {sorted(all_used[va])}")

    # 4. Cross-verify RET pop bytes against RecompShard_*.cpp!
    mismatches = 0
    for va, (cc, ret_t, params, hooked, label) in sorted(specs.items()):
        if va not in sub_rets:
            continue
        exp = expected_ret_pop(cc, params)
        rets = sub_rets[va]
        if rets and exp not in rets:
            print(f"  [RET CHECK] 0x{va:08X} ({label:28s}) cc={cc:8s} params={params} -> expected esp+={exp}, shard has {rets}")
            mismatches += 1

    hooked_vas = sorted(va for va, s in specs.items() if s[3])
    print(f"Total trampoline VAs: {len(specs)} + {len(VARIADIC_VAS)} variadic = {len(specs) + len(VARIADIC_VAS)}")
    print(f"Total hooked VAs:     {len(hooked_vas)}")
    print(f"RET mismatches:       {mismatches}")

    # 5. Generate gen/WasmForgeTrampolines.h
    h_lines = [
        "#pragma once",
        "// AUTO-GENERATED by gen_wasm_forge_bridge.py — DO NOT EDIT BY HAND.",
        "#include <cstdint>",
        "",
        "extern uint32_t g_wasmHookBypassVa;",
        "",
    ]
    for i, va in enumerate(hooked_vas):
        h_lines.append(f"extern void* g_wasmHookDetour_{va:08X};")
        h_lines.append(f"void WasmHook_Dispatch_{va:08X}(void);")
        h_lines.append(
            f"static inline bool WasmHook_Check_{va:08X}(void) {{"
            f" if (!g_wasmHookDetour_{va:08X}) return false;"
            f" if (g_wasmHookBypassVa == 0x{va:08X}u) {{ g_wasmHookBypassVa = 0u; return false; }}"
            f" return true; }}"
        )
    (GEN_DIR / "WasmForgeTrampolines.h").write_text("\n".join(h_lines) + "\n", encoding="utf-8")

    # 6. Generate gen/WasmForgeTrampolines.cpp
    cpp_lines = [
        "// AUTO-GENERATED by gen_wasm_forge_bridge.py — DO NOT EDIT BY HAND.",
        '#include "WasmForgeTrampolines.h"',
        '#include "../wasm_forge/WasmCallBridge.h"',
        '#include "src/Core/ForgeLog.h"',
        "#include <cstdarg>",
        "#include <cstdio>",
        "",
        "uint32_t g_wasmHookBypassVa = 0u;",
        "",
    ]
    for va in hooked_vas:
        cpp_lines.append(f"void* g_wasmHookDetour_{va:08X} = nullptr;")
    cpp_lines.append("")
    cpp_lines.append("namespace {")
    cpp_lines.append("")

    # Emit variadic trampolines
    cpp_lines.append("// Variadic trampolines")
    cpp_lines.append("void CallTramp_004220C0(uint32_t level, const char* fmt, ...) {")
    cpp_lines.append("    char buf[2048];")
    cpp_lines.append("    va_list ap; va_start(ap, fmt);")
    cpp_lines.append('    vsnprintf(buf, sizeof(buf), fmt ? fmt : "", ap);')
    cpp_lines.append("    va_end(ap);")
    cpp_lines.append('    WasmBridge::CallGuest<WasmBridge::CC::Cdecl, void, uint32_t, const char*, const char*>(0x004220C0u, false, level, "%s", buf);')
    cpp_lines.append("}")
    cpp_lines.append("void CallTramp_00424140(const char* fmt, ...) {")
    cpp_lines.append("    char buf[2048];")
    cpp_lines.append("    va_list ap; va_start(ap, fmt);")
    cpp_lines.append('    vsnprintf(buf, sizeof(buf), fmt ? fmt : "", ap);')
    cpp_lines.append("    va_end(ap);")
    cpp_lines.append('    FORGE_LOG_ERROR("[FATAL] %s", buf);')
    cpp_lines.append("}")
    cpp_lines.append("uint32_t CallTramp_00461AD9(void* file, const char* fmt, ...) {")
    cpp_lines.append("    char buf[2048];")
    cpp_lines.append("    va_list ap; va_start(ap, fmt);")
    cpp_lines.append('    vsnprintf(buf, sizeof(buf), fmt ? fmt : "", ap);')
    cpp_lines.append("    va_end(ap);")
    cpp_lines.append('    return WasmBridge::CallGuest<WasmBridge::CC::Cdecl, uint32_t, void*, const char*, const char*>(0x00461AD9u, false, file, "%s", buf);')
    cpp_lines.append("}")
    cpp_lines.append("")

    # Emit CallTramp + OrigTramp for every VA
    asyncify_launcher_vas = {0x00408BA0, 0x0040C7E0, 0x0040C5D0, 0x00424520, 0x0040C3B0}
    for va, (cc, ret_t, params, hooked, label) in sorted(specs.items()):
        c_ret = cpp_type(ret_t)
        p_decl = ", ".join(f"{cpp_type(pt)} a{i}" for i, pt in enumerate(params))
        p_types = ", ".join(cpp_type(pt) for pt in params)
        p_args = ", ".join(f"a{i}" for i in range(len(params)))
        tmpl_args = f"{cc_enum(cc)}, {c_ret}" + (f", {p_types}" if p_types else "")
        call_args = f"0x{va:08X}u, false" + (f", {p_args}" if p_args else "")
        orig_args = f"0x{va:08X}u, true" + (f", {p_args}" if p_args else "")
        ret_kw = "return " if ret_t != "v" else ""
        noinline = "__attribute__((noinline)) " if va in asyncify_launcher_vas else ""

        cpp_lines.append(f"// 0x{va:08X} ({label}) {cc}")
        cpp_lines.append(f"{noinline}{c_ret} CallTramp_{va:08X}({p_decl}) {{ {ret_kw}WasmBridge::CallGuest<{tmpl_args}>({call_args}); }}")
        if hooked:
            cpp_lines.append(f"{noinline}{c_ret} OrigTramp_{va:08X}({p_decl}) {{ g_wasmHookBypassVa = 0x{va:08X}u; {ret_kw}WasmBridge::CallGuest<{tmpl_args}>({orig_args}); }}")

    cpp_lines.append("")
    cpp_lines.append("} // namespace")
    cpp_lines.append("")

    # Emit WasmHook_Dispatch_XXXXXXXX for every hooked VA
    for va in hooked_vas:
        cc, ret_t, params, _, label = specs[va]
        c_ret = cpp_type(ret_t)
        p_types = ", ".join(cpp_type(pt) for pt in params)
        tmpl_args = f"{cc_enum(cc)}, {c_ret}" + (f", {p_types}" if p_types else "")
        noinline = "__attribute__((noinline)) " if va in asyncify_launcher_vas else ""
        cpp_lines.append(f"{noinline}void WasmHook_Dispatch_{va:08X}(void) {{")
        cpp_lines.append(f"    WasmBridge::DispatchFromGuest<{tmpl_args}>(g_wasmHookDetour_{va:08X});")
        cpp_lines.append("}")

    cpp_lines.append("")
    cpp_lines.append("namespace WasmBridge {")
    cpp_lines.append("")
    cpp_lines.append("void* ResolveStaticCodeVa(uint32_t va) {")
    cpp_lines.append("    switch (va) {")
    for va in sorted(VARIADIC_VAS):
        cpp_lines.append(f"        case 0x{va:08X}u: return reinterpret_cast<void*>(&CallTramp_{va:08X});")
    for va in sorted(specs):
        cpp_lines.append(f"        case 0x{va:08X}u: return reinterpret_cast<void*>(&CallTramp_{va:08X});")
    cpp_lines.append("        default: return nullptr;")
    cpp_lines.append("    }")
    cpp_lines.append("}")
    cpp_lines.append("")

    cpp_lines.append("uint32_t VaFromStaticTrampoline(const void* ptr) {")
    cpp_lines.append("    if (!ptr) return 0u;")
    for va in sorted(VARIADIC_VAS):
        cpp_lines.append(f"    if (ptr == reinterpret_cast<const void*>(&CallTramp_{va:08X})) return 0x{va:08X}u;")
    for va in sorted(specs):
        cpp_lines.append(f"    if (ptr == reinterpret_cast<const void*>(&CallTramp_{va:08X})) return 0x{va:08X}u;")
    cpp_lines.append("    return 0u;")
    cpp_lines.append("}")
    cpp_lines.append("")

    cpp_lines.append("void* OrigTrampolineForVa(uint32_t va) {")
    cpp_lines.append("    switch (va) {")
    for va in hooked_vas:
        cpp_lines.append(f"        case 0x{va:08X}u: return reinterpret_cast<void*>(&OrigTramp_{va:08X});")
    cpp_lines.append("        default: return nullptr;")
    cpp_lines.append("    }")
    cpp_lines.append("}")
    cpp_lines.append("")

    cpp_lines.append("bool InstallHookForVa(uint32_t va, void* detour) {")
    cpp_lines.append("    switch (va) {")
    for va in hooked_vas:
        cpp_lines.append(f"        case 0x{va:08X}u: g_wasmHookDetour_{va:08X} = detour; return true;")
    cpp_lines.append("        default: return false;")
    cpp_lines.append("    }")
    cpp_lines.append("}")
    cpp_lines.append("")

    cpp_lines.append("void UninstallHookForVa(uint32_t va) {")
    cpp_lines.append("    switch (va) {")
    for va in hooked_vas:
        cpp_lines.append(f"        case 0x{va:08X}u: g_wasmHookDetour_{va:08X} = nullptr; return;")
    cpp_lines.append("        default: return;")
    cpp_lines.append("    }")
    cpp_lines.append("}")
    cpp_lines.append("")

    cpp_lines.append("void ResetAllHooks() {")
    cpp_lines.append("    g_wasmHookBypassVa = 0u;")
    for va in hooked_vas:
        cpp_lines.append(f"    g_wasmHookDetour_{va:08X} = nullptr;")
    cpp_lines.append("}")
    cpp_lines.append("")
    cpp_lines.append("} // namespace WasmBridge")

    (GEN_DIR / "WasmForgeTrampolines.cpp").write_text("\n".join(cpp_lines) + "\n", encoding="utf-8")

    # 7. Idempotently patch hooked functions in gen/RecompShard_*.cpp
    hooked_set = set(hooked_vas)
    patched_count = 0
    for sp in shard_paths:
        txt = sp.read_text(encoding="utf-8", errors="replace")
        orig = txt
        if '#include "WasmForgeTrampolines.h"' not in txt:
            txt = txt.replace('#include "RecompDecls.h"\n', '#include "RecompDecls.h"\n#include "WasmForgeTrampolines.h"\n', 1)
        # Strip any previous @WASM_HOOK line first for clean idempotency
        txt = re.sub(r"^    if \(WasmHook_Check_[0-9A-Fa-f]{8}\(\)\) \{ WasmHook_Dispatch_[0-9A-Fa-f]{8}\(\); return; \} // @WASM_HOOK\n", "", txt, flags=re.M)

        def inject(m: re.Match[str]) -> str:
            nonlocal patched_count
            va_hex = m.group(1).upper()
            va = int(va_hex, 16)
            if va in hooked_set:
                patched_count += 1
                return m.group(0) + f"    if (WasmHook_Check_{va_hex}()) {{ WasmHook_Dispatch_{va_hex}(); return; }} // @WASM_HOOK\n"
            return m.group(0)

        txt = re.sub(r"(void sub_([0-9A-Fa-f]{8})\(void\) \{\n)", lambda m: inject(re.match(r"void sub_([0-9A-Fa-f]{8})\(void\) \{\n", m.group(0))), txt)
        if txt != orig:
            sp.write_text(txt, encoding="utf-8")

    print(f"Patched {patched_count}/{len(hooked_vas)} hooked sub_XXXXXXXX() entries across RecompShard_*.cpp!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
