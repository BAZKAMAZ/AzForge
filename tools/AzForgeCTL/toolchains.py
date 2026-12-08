"""Toolchain discovery, version checks, choice persistence, and isolated env setup."""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .config import AzForgeConfig, ToolchainChoice, current_platform, load_manifest
from .ui import TerminalUI


def parse_version(text: str) -> tuple[int, ...]:
    """Parse dotted numeric version string into a comparable tuple."""
    nums = re.findall(r"\d+", text or "")
    if not nums:
        return (0, 0, 0)
    return tuple(int(part) for part in nums[:4])


def version_meets_minimum(found: str, minimum: str) -> bool:
    """Return True if found >= minimum (or no minimum specified)."""
    if not minimum:
        return True
    if not found:
        return False
    return parse_version(found) >= parse_version(minimum)


def verify_sha256(file_path: Path, expected_sha256: str) -> bool:
    """Verify SHA-256 digest of a downloaded archive."""
    if not expected_sha256:
        return True
    digest = hashlib.sha256()
    with file_path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest().lower() == expected_sha256.strip().lower()


@dataclass
class DetectedBinary:
    """A single discovered toolchain binary on disk."""

    source: str  # "managed" | "system"
    path: Path
    version: str = ""
    meets_min: bool = True


@dataclass
class ToolchainSpec:
    """Declarative specification loaded from manifests/toolchains.json."""

    id: str
    name: str
    description: str
    platforms: list[str]
    min_version: str
    recommended_version: str
    executables: dict[str, list[str]]
    version_args: list[str]
    version_regex: str
    env_vars: list[str]
    search_paths: dict[str, list[str]]
    managed_subdir: str
    managed_bin_rel: dict[str, str]
    download: dict[str, dict[str, Any]]
    raw: dict[str, Any]
    probe: str = ""

    def supports_platform(self, plat: str | None = None) -> bool:
        return (plat or current_platform()) in self.platforms


@dataclass
class ToolchainInspection:
    """Combined detection state for one toolchain."""

    spec: ToolchainSpec
    managed: DetectedBinary | None
    system: DetectedBinary | None
    saved_choice: ToolchainChoice | None

    @property
    def active(self) -> DetectedBinary | None:
        if self.saved_choice:
            if self.saved_choice.mode == "managed" and self.managed:
                return self.managed
            if self.saved_choice.mode == "system" and self.system:
                return self.system
        return self.managed or self.system

    @property
    def status(self) -> str:
        active = self.active
        if not active:
            return "missing"
        if not active.meets_min:
            return "outdated"
        return "ok"


@dataclass
class InstallResult:
    """Result returned by managed toolchain installer."""

    toolchain_id: str
    status: str  # "installed" | "stub" | "failed" | "skipped"
    target_dir: Path
    download_url: str
    message: str


class ToolchainManager:
    """Loads toolchain catalog, detects local installs, resolves user preferences."""

    def __init__(self, config: AzForgeConfig) -> None:
        self.config = config
        self.platform = current_platform()
        self.specs: dict[str, ToolchainSpec] = self._load_specs()

    def _load_specs(self) -> dict[str, ToolchainSpec]:
        raw = load_manifest("toolchains.json")
        result: dict[str, ToolchainSpec] = {}
        for tid, data in raw.get("toolchains", {}).items():
            result[tid] = ToolchainSpec(
                id=tid,
                name=str(data.get("name", tid)),
                description=str(data.get("description", "")),
                platforms=list(data.get("platforms", [])),
                min_version=str(data.get("minVersion", "")),
                recommended_version=str(data.get("recommendedVersion", "")),
                executables=dict(data.get("executables", {})),
                version_args=list(data.get("versionArgs", ["--version"])),
                version_regex=str(data.get("versionRegex", r"(\d+\.\d+\.\d+)")),
                env_vars=list(data.get("envVars", [])),
                search_paths=dict(data.get("searchPaths", {})),
                managed_subdir=str(data.get("managedSubdir", tid)),
                managed_bin_rel=dict(data.get("managedBinRel", {})),
                download=dict(data.get("download", {})),
                raw=dict(data),
                probe=str(data.get("probe", "")),
            )
        return result

    def platform_specs(self) -> list[ToolchainSpec]:
        return [spec for spec in self.specs.values() if spec.supports_platform(self.platform)]

    def managed_root(self, spec: ToolchainSpec) -> Path:
        return self.config.toolchains_dir / spec.managed_subdir

    def managed_bin_dir(self, spec: ToolchainSpec) -> Path:
        rel = spec.managed_bin_rel.get(self.platform, ".")
        root = self.managed_root(spec)
        return root if rel in ("", ".") else (root / rel)

    def _expand_path(self, template: str) -> Path:
        text = template.replace("{repo}", str(self.config.repo_root))
        text = os.path.expandvars(text)
        return Path(text).expanduser()

    def _probe_version(self, exe: Path, spec: ToolchainSpec) -> str:
        cmd: list[str]
        if exe.suffix.lower() == ".py":
            cmd = [os.environ.get("AZFORGE_PYTHON") or sys.executable, str(exe)]
        else:
            cmd = [str(exe)]
        cmd.extend(spec.version_args)

        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=8,
                encoding="utf-8",
                errors="replace",
            )
        except (OSError, subprocess.SubprocessError):
            return ""

        combined = f"{proc.stdout}\n{proc.stderr}"
        match = re.search(spec.version_regex, combined, flags=re.IGNORECASE | re.DOTALL)
        return match.group(1) if match else ""

    def _detect_managed(self, spec: ToolchainSpec) -> DetectedBinary | None:
        bin_dir = self.managed_bin_dir(spec)
        if not bin_dir.is_dir():
            return None
        for exe_name in spec.executables.get(self.platform, []):
            candidate = bin_dir / exe_name
            if candidate.is_file():
                ver = self._probe_version(candidate, spec)
                return DetectedBinary(
                    source="managed",
                    path=candidate,
                    version=ver,
                    meets_min=version_meets_minimum(ver, spec.min_version),
                )
        return None

    def _probe_vswhere_msbuild(self) -> Path | None:
        if self.platform != "windows":
            return None
        program_files_x86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
        vswhere = Path(program_files_x86) / "Microsoft Visual Studio" / "Installer" / "vswhere.exe"
        if not vswhere.is_file():
            return None
        try:
            proc = subprocess.run(
                [
                    str(vswhere),
                    "-latest",
                    "-prerelease",
                    "-products",
                    "*",
                    "-requires",
                    "Microsoft.Component.MSBuild",
                    "-find",
                    r"MSBuild\**\Bin\MSBuild.exe",
                ],
                capture_output=True,
                text=True,
                timeout=8,
                encoding="utf-8",
                errors="replace",
            )
            for line in proc.stdout.splitlines():
                candidate = Path(line.strip())
                if candidate.is_file():
                    return candidate
        except (OSError, subprocess.SubprocessError):
            return None
        return None

    def _probe_emsdk(self) -> Path | None:
        env_bin = os.environ.get("EMPP_BIN", "").strip()
        if env_bin and Path(env_bin).is_file():
            return Path(env_bin)
        roots: list[Path] = []
        env_emsdk = os.environ.get("EMSDK", "").strip()
        if env_emsdk:
            roots.append(Path(env_emsdk))
        roots.extend(
            [
                Path.home() / ".emsdk",
                Path.home() / "emsdk",
                Path("C:/emsdk") if self.platform == "windows" else Path("/emsdk"),
            ]
        )
        for root in roots:
            for rel in (
                "upstream/emscripten/em++.bat",
                "upstream/emscripten/em++",
                "upstream/emscripten/em++.py",
            ):
                candidate = root / rel
                if candidate.is_file():
                    return candidate
        return None

    def _detect_system(self, spec: ToolchainSpec) -> DetectedBinary | None:
        managed_root = self.managed_root(spec).resolve()
        candidates: list[Path] = []

        saved = self.config.toolchain_choices.get(spec.id)
        if saved and saved.mode == "system" and saved.path:
            p = Path(saved.path)
            if p.is_file():
                candidates.append(p)

        if spec.probe == "vswhere":
            found = self._probe_vswhere_msbuild()
            if found:
                candidates.append(found)
        elif spec.probe == "emsdk":
            found = self._probe_emsdk()
            if found:
                candidates.append(found)

        for var in spec.env_vars:
            val = os.environ.get(var, "").strip()
            if not val:
                continue
            env_path = Path(val)
            if env_path.is_file():
                candidates.append(env_path)
            elif env_path.is_dir():
                for exe_name in spec.executables.get(self.platform, []):
                    for sub in (env_path / exe_name, env_path / "bin" / exe_name):
                        if sub.is_file():
                            candidates.append(sub)

        for exe_name in spec.executables.get(self.platform, []):
            which_hit = shutil.which(exe_name)
            if which_hit:
                candidates.append(Path(which_hit))

        for template in spec.search_paths.get(self.platform, []):
            expanded = self._expand_path(template)
            if expanded.is_file():
                candidates.append(expanded)

        seen: set[str] = set()
        fallback_outdated: DetectedBinary | None = None
        for candidate in candidates:
            try:
                resolved = candidate.resolve()
            except OSError:
                resolved = candidate
            key = str(resolved).lower()
            if key in seen:
                continue
            seen.add(key)
            if managed_root == resolved or managed_root in resolved.parents:
                continue
            if resolved.is_file():
                ver = self._probe_version(resolved, spec)
                meets = version_meets_minimum(ver, spec.min_version)
                detected = DetectedBinary(
                    source="system",
                    path=resolved,
                    version=ver,
                    meets_min=meets,
                )
                if meets:
                    return detected
                if fallback_outdated is None or parse_version(ver) > parse_version(
                    fallback_outdated.version
                ):
                    fallback_outdated = detected
        return fallback_outdated

    def inspect(self, toolchain_id: str) -> ToolchainInspection:
        if toolchain_id not in self.specs:
            raise KeyError(f"Unknown toolchain: {toolchain_id}")
        spec = self.specs[toolchain_id]
        return ToolchainInspection(
            spec=spec,
            managed=self._detect_managed(spec),
            system=self._detect_system(spec),
            saved_choice=self.config.toolchain_choices.get(toolchain_id),
        )

    def inspect_all(self, ids: list[str] | None = None) -> list[ToolchainInspection]:
        if ids is None:
            target_specs = self.platform_specs()
        else:
            target_specs = [
                self.specs[tid]
                for tid in ids
                if tid in self.specs and self.specs[tid].supports_platform(self.platform)
            ]
        return [self.inspect(spec.id) for spec in target_specs]

    def resolve_interactive(
        self,
        toolchain_id: str,
        ui: TerminalUI,
        force_prompt: bool = False,
    ) -> ToolchainInspection:
        """Resolve a toolchain: prompt user when system copy exists or run stub installer."""
        info = self.inspect(toolchain_id)
        spec = info.spec

        if not force_prompt and info.saved_choice:
            if info.saved_choice.mode == "managed" and info.managed:
                return info
            if info.saved_choice.mode == "system" and info.system:
                return info

        if info.system and (force_prompt or not info.managed):
            ver_label = f" {info.system.version}" if info.system.version else ""
            rec_label = f" ({spec.recommended_version})" if spec.recommended_version else ""

            if ui.prefer_mode == "managed":
                choice = "managed"
            elif ui.prefer_mode == "system":
                choice = "system"
            else:
                ui.panel(
                    ui.t("tc_conflict_title", name=spec.name),
                    [
                        f"{ui.amber(spec.name + ver_label)}",
                        f"{ui.muted(str(info.system.path))}",
                    ],
                    tone="amber",
                )
                prompt = ui.t(
                    "tc_conflict_prompt",
                    name=spec.name,
                    ver=ver_label,
                    path=info.system.path,
                    rec=rec_label,
                )
                choice = ui.choose_option(
                    prompt,
                    options=[
                        ("managed", ui.t("tc_opt_managed", rec=rec_label)),
                        ("system", ui.t("tc_opt_system")),
                    ],
                    default_index=0,
                )

            if choice == "system":
                self.config.toolchain_choices[spec.id] = ToolchainChoice(
                    mode="system",
                    path=str(info.system.path),
                    version=info.system.version,
                )
                self.config.save()
                ui.ok(ui.t("tc_selected_system", name=spec.name, path=info.system.path))
                return self.inspect(spec.id)

            if choice == "managed":
                result = self.install_managed(spec.id, ui)
                self.config.toolchain_choices[spec.id] = ToolchainChoice(
                    mode="managed",
                    path=str(self.managed_bin_dir(spec)),
                    version=spec.recommended_version,
                )
                self.config.save()
                if result.status == "stub":
                    ui.stub(result.message)
                return self.inspect(spec.id)

        if info.managed:
            self.config.toolchain_choices[spec.id] = ToolchainChoice(
                mode="managed",
                path=str(info.managed.path),
                version=info.managed.version,
            )
            self.config.save()
            return self.inspect(spec.id)

        ui.warn(ui.t("tc_missing", name=spec.name, path=self.managed_root(spec)))
        result = self.install_managed(spec.id, ui)
        if result.status == "stub":
            ui.stub(result.message)
        return self.inspect(spec.id)

    def preview_download_progress(
        self,
        toolchain_id: str,
        ui: TerminalUI,
        duration_sec: float = 1.6,
    ) -> None:
        """Render an animated ProgressBar preview using the toolchain's manifest metadata."""
        spec = self.specs[toolchain_id]
        dl_meta = spec.download.get(self.platform, {})
        size_mb = float(dl_meta.get("sizeMB", 128))
        total_bytes = int(max(1.0, size_mb) * 1024 * 1024)
        label = f"{spec.name} {spec.recommended_version}"
        bar = ui.progress_bar(label=label, total_bytes=total_bytes)

        frames = 28 if (ui.interactive and sys.stdout.isatty()) else 4
        pause = (duration_sec / frames) if frames > 4 else 0.0
        for idx in range(1, frames + 1):
            frac = idx / frames
            done = int(total_bytes * frac)
            # Simulated throughput for visual preview (~38-64 MB/s).
            speed = (44.0 + 14.0 * ((idx % 5) / 4.0)) * 1024 * 1024
            bar.update(done, speed_bps=speed)
            if pause > 0:
                time.sleep(pause)
        bar.finish(speed_bps=52.4 * 1024 * 1024)

    def install_managed(
        self,
        toolchain_id: str,
        ui: TerminalUI | None = None,
        preview_progress: bool = False,
    ) -> InstallResult:
        """Install isolated managed toolchain under ~/.bazkamaz/toolchains/<id>/ (scaffold stub)."""
        spec = self.specs[toolchain_id]
        dl_meta = spec.download.get(self.platform, {})
        url = str(dl_meta.get("url", ""))
        archive_type = str(dl_meta.get("archiveType", "archive"))
        sha256 = str(dl_meta.get("sha256", ""))
        dest = self.managed_root(spec)

        if preview_progress and ui is not None:
            self.preview_download_progress(toolchain_id, ui)

        if ui is not None:
            url_note = url if url else ui.t("tc_url_unset")
            sha_note = sha256[:12] + "..." if sha256 else ui.t("tc_sha_unset")
            msg = ui.t(
                "tc_install_stub",
                name=spec.name,
                version=spec.recommended_version,
                archive=archive_type,
                dest=dest,
                url=url_note,
                sha=sha_note,
            )
        else:
            msg = f"Install {spec.name} {spec.recommended_version} -> {dest} (scaffold stub)."

        return InstallResult(
            toolchain_id=toolchain_id,
            status="stub",
            target_dir=dest,
            download_url=url,
            message=msg,
        )

    def build_tool_env(self, toolchain_ids: list[str] | None = None) -> dict[str, str]:
        """Construct an isolated process environment without mutating global system PATH."""
        env = os.environ.copy()
        prepend_dirs: list[str] = []
        inspections = self.inspect_all(toolchain_ids)

        for info in inspections:
            active = info.active
            if not active:
                continue
            bin_dir = str(active.path.parent)
            if bin_dir not in prepend_dirs:
                prepend_dirs.append(bin_dir)
            if info.spec.id == "emsdk":
                if active.path.parent.name == "emscripten" and active.path.parent.parent.name == "upstream":
                    env["EMSDK"] = str(active.path.parent.parent.parent)
                env["EMPP_BIN"] = str(active.path)
            elif info.spec.id == "qt6":
                env["QT6_DIR"] = str(active.path.parent.parent)

        if self.config.bin_dir.is_dir():
            prepend_dirs.append(str(self.config.bin_dir))

        if prepend_dirs:
            sep = os.pathsep
            current_path = env.get("PATH", "")
            env["PATH"] = sep.join(prepend_dirs) + (sep + current_path if current_path else "")

        env["AZFORGE_HOME"] = str(self.config.home_dir)
        return env
