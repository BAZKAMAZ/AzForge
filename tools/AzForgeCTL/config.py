"""Cross-platform path resolution and persistent configuration for AzForgeCTL."""

from __future__ import annotations

import json
import os
import platform
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .i18n import DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES


def current_platform() -> str:
    """Return normalized platform identifier: 'windows', 'linux', or 'macos'."""
    sys_name = platform.system().lower()
    if sys_name.startswith("win"):
        return "windows"
    if sys_name == "darwin":
        return "macos"
    return "linux"


def find_repo_root(start: Path | None = None) -> Path:
    """Locate the AzForge repository root by walking up from start."""
    cur = (start or Path(__file__).resolve()).resolve()
    if cur.is_file():
        cur = cur.parent
    for candidate in (cur, *cur.parents):
        if (candidate / "AzForge.slnx").is_file() or (
            (candidate / "AzForge-site").is_dir() and (candidate / "sdk").is_dir()
        ):
            return candidate
    return Path(__file__).resolve().parents[2]


def default_azforge_home() -> Path:
    """Return canonical local AzForge home (~/.bazkamaz or AZFORGE_HOME override)."""
    override = os.environ.get("AZFORGE_HOME", "").strip()
    if override:
        return Path(override).expanduser().resolve()
    return (Path.home() / ".bazkamaz").resolve()


def read_forge_version(repo_root: Path) -> str:
    """Read AZFORGE_VERSION_STRING from src/Core/ForgeVersion.h if available."""
    header = repo_root / "src" / "Core" / "ForgeVersion.h"
    if not header.is_file():
        return "0.0.0"
    try:
        text = header.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return "0.0.0"
    match = re.search(r'AZFORGE_VERSION_STRING\s+"([^"]+)"', text)
    return match.group(1) if match else "0.0.0"


@dataclass
class ToolchainChoice:
    """Persisted user choice for a single toolchain."""

    mode: str  # "managed" | "system"
    path: str = ""
    version: str = ""

    def to_dict(self) -> dict[str, str]:
        return {
            "mode": self.mode,
            "path": self.path,
            "version": self.version,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ToolchainChoice":
        mode = str(data.get("mode", "managed"))
        if mode not in ("managed", "system"):
            mode = "managed"
        return cls(
            mode=mode,
            path=str(data.get("path", "")),
            version=str(data.get("version", "")),
        )


@dataclass
class AzForgeConfig:
    """Runtime and persisted configuration for AzForgeCTL."""

    repo_root: Path
    home_dir: Path
    language: str = DEFAULT_LANGUAGE  # "en" (default) | "ru"
    game_path: str = ""
    game_exe: str = ""
    game_runner: str = "auto"  # "auto" | "native" | "wine" | "proton"
    build_config: str = "Release"
    site_host: str = "127.0.0.1"
    site_port: int = 8787
    compiler_host: str = "127.0.0.1"
    compiler_port: int = 8788
    toolchain_choices: dict[str, ToolchainChoice] = field(default_factory=dict)

    @property
    def sdk_dir(self) -> Path:
        return self.home_dir / "sdk"

    @property
    def bin_dir(self) -> Path:
        return self.home_dir / "bin"

    @property
    def packages_dir(self) -> Path:
        return self.home_dir / "packages"

    @property
    def toolchains_dir(self) -> Path:
        return self.home_dir / "toolchains"

    @property
    def cache_dir(self) -> Path:
        return self.home_dir / "cache"

    @property
    def config_props_path(self) -> Path:
        return self.home_dir / "config.props"

    @property
    def legacy_config_path(self) -> Path:
        return self.home_dir / "config.json"

    @property
    def ctl_config_path(self) -> Path:
        return self.home_dir / "azforgectl.json"

    def ensure_home_dirs(self) -> None:
        """Create standard ~/.bazkamaz subdirectories if missing."""
        for directory in (
            self.home_dir,
            self.sdk_dir,
            self.bin_dir,
            self.packages_dir,
            self.toolchains_dir,
            self.cache_dir,
        ):
            directory.mkdir(parents=True, exist_ok=True)

    def resolved_game_dir(self) -> Path | None:
        """Return existing game directory from config or repository fallback."""
        candidates: list[Path] = []
        if self.game_path:
            candidates.append(Path(self.game_path).expanduser())
        candidates.append(self.repo_root / "az_orginal")
        for candidate in candidates:
            if candidate.is_dir():
                return candidate
        return None

    def resolved_runner(self) -> str:
        """Resolve 'auto' game runner based on host operating system."""
        if self.game_runner != "auto":
            return self.game_runner
        return "native" if current_platform() == "windows" else "wine"

    def to_dict(self) -> dict[str, Any]:
        return {
            "schemaVersion": 1,
            "language": self.language,
            "gamePath": self.game_path,
            "gameExe": self.game_exe,
            "gameRunner": self.game_runner,
            "buildConfig": self.build_config,
            "ports": {
                "siteHost": self.site_host,
                "sitePort": self.site_port,
                "compilerHost": self.compiler_host,
                "compilerPort": self.compiler_port,
            },
            "toolchains": {
                tid: choice.to_dict()
                for tid, choice in sorted(self.toolchain_choices.items())
            },
        }

    def save(self) -> Path:
        """Persist AzForgeCTL settings to ~/.bazkamaz/azforgectl.json."""
        self.home_dir.mkdir(parents=True, exist_ok=True)
        path = self.ctl_config_path
        path.write_text(
            json.dumps(self.to_dict(), indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        return path

    @classmethod
    def load(
        cls,
        repo_root: Path | None = None,
        home_dir: Path | None = None,
    ) -> "AzForgeConfig":
        """Load ~/.bazkamaz/azforgectl.json with read-only fallback to config.json."""
        root = repo_root or find_repo_root()
        home = home_dir or default_azforge_home()
        cfg = cls(repo_root=root, home_dir=home)

        legacy = home / "config.json"
        if legacy.is_file():
            try:
                raw_legacy = json.loads(legacy.read_text(encoding="utf-8"))
                if isinstance(raw_legacy, dict):
                    legacy_game = str(raw_legacy.get("gamePath", "")).strip()
                    if legacy_game:
                        cfg.game_path = legacy_game
            except (OSError, json.JSONDecodeError):
                pass

        ctl_file = home / "azforgectl.json"
        if ctl_file.is_file():
            try:
                raw = json.loads(ctl_file.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    lang = str(raw.get("language", DEFAULT_LANGUAGE)).lower()
                    if lang in SUPPORTED_LANGUAGES:
                        cfg.language = lang
                    if raw.get("gamePath"):
                        cfg.game_path = str(raw["gamePath"])
                    if raw.get("gameExe"):
                        cfg.game_exe = str(raw["gameExe"])
                    runner = str(raw.get("gameRunner", "auto"))
                    if runner in ("auto", "native", "wine", "proton"):
                        cfg.game_runner = runner
                    build_cfg = str(raw.get("buildConfig", "Release"))
                    if build_cfg in ("Release", "Debug"):
                        cfg.build_config = build_cfg
                    ports = raw.get("ports")
                    if isinstance(ports, dict):
                        cfg.site_host = str(ports.get("siteHost", cfg.site_host))
                        cfg.site_port = int(ports.get("sitePort", cfg.site_port))
                        cfg.compiler_host = str(ports.get("compilerHost", cfg.compiler_host))
                        cfg.compiler_port = int(ports.get("compilerPort", cfg.compiler_port))
                    tc_raw = raw.get("toolchains")
                    if isinstance(tc_raw, dict):
                        for tid, entry in tc_raw.items():
                            if isinstance(entry, dict):
                                cfg.toolchain_choices[str(tid)] = ToolchainChoice.from_dict(entry)
            except (OSError, ValueError, json.JSONDecodeError):
                pass

        return cfg


def load_manifest(name: str) -> dict[str, Any]:
    """Load a JSON manifest from tools/AzForgeCTL/manifests/."""
    manifest_path = Path(__file__).resolve().parent / "manifests" / name
    return json.loads(manifest_path.read_text(encoding="utf-8"))
