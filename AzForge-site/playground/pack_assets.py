#!/usr/bin/env python3
"""
Package clean Azangara game assets from AzForge-site/playground/Azangara
into TWO gzipped AZPK bundles (each strictly under Cloudflare's 25 MiB limit):
  1. assets/azangara_core.pack  - everything EXCEPT music/ and sounds/
  2. assets/azangara_audio.pack - ONLY music/ and sounds/

Also updates Azangara/packs.sav so all 8 castles (Tutorial, Training + 6 Palaces)
are unlocked natively in game.exe.

AZPK binary format (before gzip):
  - Magic: b"AZPK" (4 bytes)
  - uint32_t fileCount (little-endian)
  - For each file:
      * uint16_t pathLen (little-endian)
      * UTF-8 relative path normalized to lowercase with forward slashes
      * uint32_t dataLen (little-endian)
      * dataLen raw bytes
"""

from __future__ import annotations

import gzip
import os
import struct
import sys
from pathlib import Path

PLAYGROUND_DIR = Path(__file__).resolve().parent
GAME_ROOT = PLAYGROUND_DIR / "Azangara"
DATA_ROOT = GAME_ROOT / "data"
ASSETS_DIR = PLAYGROUND_DIR / "assets"
OUT_CORE_PACK = ASSETS_DIR / "azangara_core.pack"
OUT_AUDIO_PACK = ASSETS_DIR / "azangara_audio.pack"
LEGACY_BOOT_PACK = ASSETS_DIR / "azangara_boot.pack"

CLOUDFLARE_LIMIT_BYTES = 25 * 1024 * 1024  # 25 MiB

UNLOCKED_CASTLES = [
    "ID_LEVEL_TUTORIAL",
    "ID_LEVEL_TRAINING",
    "ID_CTRLY_GREEN",
    "ID_CTRLY_ORANGE",
    "ID_CTRLY_BLUE",
    "ID_CTRLY_WHITE",
    "ID_CTRLY_YELLOW",
    "ID_CTRLY_MAGENTA",
]


def norm_rel(path_str: str) -> str:
    s = path_str.strip().replace("\\", "/")
    while s.startswith("./"):
        s = s[2:]
    s = s.lstrip("/")
    while "//" in s:
        s = s.replace("//", "/")
    return s.lower()


def build_packs_sav(castle_ids: list[str]) -> bytes:
    """Build native Azangara packs.sav binary (PSF\\0 v1 + count * 256-byte IDs)."""
    out = bytearray()
    out.extend(struct.pack("<4sIII", b"PSF\x00", 1, 0, len(castle_ids)))
    for cid in castle_ids:
        raw = cid.encode("ascii")
        if len(raw) >= 256:
            raise ValueError(f"Castle ID too long: {cid}")
        out.extend(raw)
        out.extend(b"\x00" * (256 - len(raw)))
    return bytes(out)


def collect_split_assets() -> tuple[dict[str, bytes], dict[str, bytes]]:
    if not DATA_ROOT.is_dir():
        raise FileNotFoundError(f"Data directory not found: {DATA_ROOT}")

    # Update playground/Azangara/packs.sav on disk with all 8 castles unlocked
    packs_sav_bytes = build_packs_sav(UNLOCKED_CASTLES)
    packs_sav_path = GAME_ROOT / "packs.sav"
    packs_sav_path.write_bytes(packs_sav_bytes)
    print(f"Updated {packs_sav_path} ({len(packs_sav_bytes)} bytes, {len(UNLOCKED_CASTLES)} unlocked castles)")

    core_bundle: dict[str, bytes] = {}
    audio_bundle: dict[str, bytes] = {}

    def add_core(rel_path: str, data: bytes) -> None:
        key = norm_rel(rel_path)
        if key and key not in core_bundle:
            core_bundle[key] = data

    def add_audio(rel_path: str, data: bytes) -> None:
        key = norm_rel(rel_path)
        if key and key not in audio_bundle:
            audio_bundle[key] = data

    # 1. Walk ALL files in playground/Azangara/data/ and split into core vs audio
    for dp, _, filenames in os.walk(DATA_ROOT):
        for fname in sorted(filenames):
            full = Path(dp) / fname
            rel = norm_rel(str(full.relative_to(DATA_ROOT)))
            data = full.read_bytes()
            if rel.startswith(("music/", "sounds/")):
                add_audio(rel, data)
            else:
                add_core(rel, data)

    # 2. Include root launcher/config/save files in core pack
    logo_candidates = [
        GAME_ROOT / "logo_512x288.bmp",
        DATA_ROOT / "textures" / "logo_512x288.bmp",
    ]
    for lc in logo_candidates:
        if lc.is_file():
            logo_bytes = lc.read_bytes()
            add_core("logo_512x288.bmp", logo_bytes)
            add_core("textures/logo_512x288.bmp", logo_bytes)
            break

    for root_file in ("Azangara.cfg", "pack_000.mis", "packs.sav", "scores.dat"):
        rf = GAME_ROOT / root_file
        if rf.is_file():
            add_core(root_file.lower(), rf.read_bytes())

    # Alias levels/level.txt (F2 shortcut in game.exe) to levels/level_1.txt
    if "levels/level_1.txt" in core_bundle:
        add_core("levels/level.txt", core_bundle["levels/level_1.txt"])

    # 3. Include lifted game.exe PE memory image for static recompilation runtime
    exe_img = PLAYGROUND_DIR / "recomp" / "gen" / "GameExeImage.bin"
    if not exe_img.is_file():
        raise FileNotFoundError(f"Missing lifted PE image: {exe_img}")
    add_core("__recomp__/game_exe_image.bin", exe_img.read_bytes())

    return core_bundle, audio_bundle


def build_azpk(bundle: dict[str, bytes]) -> bytes:
    sorted_items = sorted(
        bundle.items(),
        key=lambda kv: (os.path.splitext(kv[0])[1], os.path.basename(kv[0]), kv[0]),
    )
    out = bytearray()
    out.extend(b"AZPK")
    out.extend(struct.pack("<I", len(sorted_items)))
    for rel_path, data in sorted_items:
        path_bytes = rel_path.encode("utf-8")
        if len(path_bytes) > 0xFFFF:
            raise ValueError(f"Path too long: {rel_path}")
        out.extend(struct.pack("<H", len(path_bytes)))
        out.extend(path_bytes)
        out.extend(struct.pack("<I", len(data)))
        out.extend(data)
    return bytes(out)


def verify_azpk(compressed_bytes: bytes, expected_count: int) -> None:
    raw = gzip.decompress(compressed_bytes)
    if raw[:4] != b"AZPK":
        raise AssertionError("Invalid AZPK magic")
    (count,) = struct.unpack_from("<I", raw, 4)
    if count != expected_count:
        raise AssertionError(f"File count mismatch: {count} != {expected_count}")
    off = 8
    for _ in range(count):
        (plen,) = struct.unpack_from("<H", raw, off)
        off += 2
        path_str = raw[off : off + plen].decode("utf-8")
        off += plen
        if path_str != path_str.lower() or "\\" in path_str:
            raise AssertionError(f"Non-normalized path in archive: {path_str}")
        (dlen,) = struct.unpack_from("<I", raw, off)
        off += 4 + dlen
    if off != len(raw):
        raise AssertionError(f"Trailing bytes in archive: {off} != {len(raw)}")


def write_pack(label: str, out_path: Path, bundle: dict[str, bytes]) -> None:
    raw_azpk = build_azpk(bundle)
    compressed = gzip.compress(raw_azpk, compresslevel=9)
    verify_azpk(compressed, len(bundle))
    if len(compressed) >= CLOUDFLARE_LIMIT_BYTES:
        raise RuntimeError(
            f"{out_path.name} is {len(compressed):,} bytes (>= 25 MiB Cloudflare limit)!"
        )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(compressed)

    cats: dict[str, list[int]] = {}
    for path, data in bundle.items():
        cat = path.split("/")[0] if "/" in path else "root"
        entry = cats.setdefault(cat, [0, 0])
        entry[0] += 1
        entry[1] += len(data)

    print(f"\n[{label}] Created: {out_path}")
    print(f"  Total files:            {len(bundle)}")
    print(f"  Uncompressed AZPK size: {len(raw_azpk):,} bytes ({len(raw_azpk) / 1048576:.2f} MiB)")
    print(f"  Compressed GZIP size:   {len(compressed):,} bytes ({len(compressed) / 1048576:.2f} MiB) [< 25 MiB OK]")
    for cat, (cnt, sz) in sorted(cats.items()):
        print(f"    - {cat:12s}: {cnt:4d} files, {sz:11,} bytes ({sz / 1048576:.2f} MiB raw)")


def main() -> int:
    core_bundle, audio_bundle = collect_split_assets()
    write_pack("CORE", OUT_CORE_PACK, core_bundle)
    write_pack("AUDIO", OUT_AUDIO_PACK, audio_bundle)
    if LEGACY_BOOT_PACK.is_file():
        LEGACY_BOOT_PACK.unlink()
        print(f"\nRemoved legacy single pack: {LEGACY_BOOT_PACK.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
