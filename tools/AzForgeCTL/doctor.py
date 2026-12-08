"""Environment diagnostics (doctor) and quick launchpad flow."""

from __future__ import annotations

import json
import sys
from dataclasses import asdict, dataclass, field
from typing import Any

from .config import AzForgeConfig, current_platform, read_forge_version
from .i18n import Translator
from .services import detect_game_executable, is_port_in_use
from .targets import TargetRegistry
from .toolchains import ToolchainManager
from .ui import TerminalUI


@dataclass
class CheckItem:
    category: str
    name: str
    status: str  # "ok" | "warn" | "miss"
    detail: str
    secondary: str = ""


@dataclass
class DoctorReport:
    platform: str
    repo_root: str
    home_dir: str
    forge_version: str
    checks: list[CheckItem] = field(default_factory=list)

    @property
    def ok_count(self) -> int:
        return sum(1 for c in self.checks if c.status == "ok")

    @property
    def warn_count(self) -> int:
        return sum(1 for c in self.checks if c.status == "warn")

    @property
    def miss_count(self) -> int:
        return sum(1 for c in self.checks if c.status == "miss")

    @property
    def healthy(self) -> bool:
        return self.miss_count == 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "platform": self.platform,
            "repoRoot": self.repo_root,
            "homeDir": self.home_dir,
            "forgeVersion": self.forge_version,
            "healthy": self.healthy,
            "summary": {
                "ok": self.ok_count,
                "warn": self.warn_count,
                "miss": self.miss_count,
            },
            "checks": [asdict(c) for c in self.checks],
        }


def collect_doctor_report(
    config: AzForgeConfig,
    toolchains: ToolchainManager,
    translator: Translator | None = None,
) -> DoctorReport:
    """Run all read-only environment checks and return a structured report."""
    tr = translator or Translator(config.language)
    plat = current_platform()
    report = DoctorReport(
        platform=plat,
        repo_root=str(config.repo_root),
        home_dir=str(config.home_dir),
        forge_version=read_forge_version(config.repo_root),
    )

    # Runtime & Python version.
    py_ver = f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
    py_ok = sys.version_info >= (3, 10)
    report.checks.append(
        CheckItem(
            category="runtime",
            name="Python",
            status="ok" if py_ok else "warn",
            detail=py_ver,
            secondary=str(sys.executable),
        )
    )

    # Canonical ~/.bazkamaz workspace.
    if config.home_dir.is_dir():
        subdirs = [
            name
            for name in ("sdk", "bin", "packages", "toolchains")
            if (config.home_dir / name).is_dir()
        ]
        detail = tr.t(
            "doctor_ws_dirs",
            path=config.home_dir,
            dirs=", ".join(subdirs) or tr.t("doctor_ws_empty"),
        )
        report.checks.append(CheckItem("workspace", "~/.bazkamaz", "ok", detail))
    else:
        report.checks.append(
            CheckItem(
                "workspace",
                "~/.bazkamaz",
                "warn",
                tr.t("doctor_ws_missing", path=config.home_dir),
            )
        )

    if config.ctl_config_path.is_file():
        report.checks.append(
            CheckItem("workspace", "azforgectl.json", "ok", str(config.ctl_config_path))
        )
    else:
        report.checks.append(
            CheckItem("workspace", "azforgectl.json", "warn", tr.t("doctor_cfg_unsaved"))
        )

    # Toolchains for current platform.
    for insp in toolchains.inspect_all():
        spec = insp.spec
        active = insp.active
        if active:
            src_label = tr.t(
                "tc_source_managed" if active.source == "managed" else "tc_source_system"
            )
            ver_label = active.version or tr.t("tc_ver_unknown")
            if active.meets_min:
                status = "ok"
                detail = f"{ver_label} [{src_label}]"
            else:
                status = "warn"
                detail = f"{ver_label} < min {spec.min_version} [{src_label}]"
            report.checks.append(
                CheckItem("toolchain", spec.id, status, detail, secondary=str(active.path))
            )
        else:
            status = "warn" if spec.id in ("node", "dotnet", "qt6", "mingw") else "miss"
            detail = tr.t("doctor_tc_missing", min=spec.min_version)
            report.checks.append(CheckItem("toolchain", spec.id, status, detail))

    # Game folder & runtime DLLs.
    game_dir = config.resolved_game_dir()
    if game_dir:
        exe = detect_game_executable(game_dir, config.game_exe)
        dlls_present = [d for d in ("AzForge.dll", "d3d8.dll") if (game_dir / d).is_file()]
        if exe:
            report.checks.append(
                CheckItem(
                    "game",
                    tr.t("doctor_game_label"),
                    "ok",
                    tr.t(
                        "doctor_game_ok",
                        path=game_dir,
                        exe=exe.name,
                        dlls=", ".join(dlls_present) or "-",
                    ),
                )
            )
        else:
            report.checks.append(
                CheckItem(
                    "game",
                    tr.t("doctor_game_label"),
                    "warn",
                    tr.t("doctor_game_no_exe", path=game_dir),
                )
            )
    else:
        report.checks.append(
            CheckItem("game", tr.t("doctor_game_label"), "warn", tr.t("doctor_game_missing"))
        )

    # Local ports for web dev servers.
    for key_label, host, port in (
        ("doctor_port_site", config.site_host, config.site_port),
        ("doctor_port_compiler", config.compiler_host, config.compiler_port),
    ):
        busy = is_port_in_use(host, port)
        report.checks.append(
            CheckItem(
                "ports",
                tr.t(key_label, port=port),
                "warn" if busy else "ok",
                tr.t("doctor_port_busy" if busy else "doctor_port_free", host=host, port=port),
            )
        )

    # Key build outputs.
    artifact_checks = [
        ("AzForge.dll", config.repo_root / "Release" / "AzForge.dll"),
        ("d3d8.dll", config.repo_root / "Release" / "d3d8.dll"),
        ("Playground WASM", config.repo_root / "AzForge-site" / "playground" / "azangara.wasm"),
        ("AFModConstructor build", config.repo_root / "AFModConstructor" / "build"),
    ]
    for label, path in artifact_checks:
        exists = path.exists()
        report.checks.append(
            CheckItem(
                "artifacts",
                label,
                "ok" if exists else "warn",
                str(path)
                if exists
                else tr.t("doctor_artifact_missing", rel=path.relative_to(config.repo_root)),
            )
        )

    return report


def render_doctor_report(report: DoctorReport, ui: TerminalUI, as_json: bool = False) -> None:
    """Print doctor diagnostics with Forge styling or JSON."""
    if as_json:
        print(json.dumps(report.to_dict(), indent=2, ensure_ascii=False))
        return

    ui.banner(
        ui.t("doctor_title", ver=report.forge_version),
        subtitle=report.repo_root,
        pills=[f"OS: {report.platform}", f"Lang: {ui.lang.upper()}", f"AzForge v{report.forge_version}"],
    )

    category_keys = {
        "runtime": "doctor_cat_runtime",
        "workspace": "doctor_cat_workspace",
        "toolchain": "doctor_cat_toolchain",
        "game": "doctor_cat_game",
        "ports": "doctor_cat_ports",
        "artifacts": "doctor_cat_artifacts",
    }

    seen_categories: list[str] = []
    for item in report.checks:
        if item.category not in seen_categories:
            seen_categories.append(item.category)

    for cat in seen_categories:
        ui.section(ui.t(category_keys.get(cat, cat)))
        for item in [c for c in report.checks if c.category == cat]:
            badge = ui.badge(item.status)
            name_col = ui.bold(f"{item.name:<22}") if item.status == "ok" else f"{item.name:<22}"
            detail_col = (
                ui.green_bright(item.detail)
                if (item.category == "toolchain" and item.status == "ok")
                else (ui.yellow(item.detail) if item.status == "warn" else (ui.red(item.detail) if item.status == "miss" else item.detail))
            )
            extra = f"  {ui.muted(item.secondary)}" if item.secondary else ""
            print(f"  {badge}  {name_col} {detail_col}{extra}")

    summary_key = "doctor_summary_ok" if report.healthy else "doctor_summary_warn"
    summary_text = ui.t(
        summary_key,
        ok=report.ok_count,
        warn=report.warn_count,
        miss=report.miss_count,
    )
    ui.panel(
        "Diagnostics" if ui.lang == "en" else "Результат диагностики",
        [ui.green_bright(summary_text) if report.healthy else ui.yellow(summary_text)],
        tone="green" if report.healthy else "yellow",
    )


def run_doctor(
    config: AzForgeConfig,
    toolchains: ToolchainManager,
    registry: TargetRegistry,
    ui: TerminalUI,
    as_json: bool = False,
    offer_launchpad: bool = True,
) -> int:
    """Run doctor checks and optionally display the post-check Launchpad menu."""
    report = collect_doctor_report(config, toolchains, translator=ui.translator)
    render_doctor_report(report, ui, as_json=as_json)

    if as_json or not offer_launchpad or not ui.interactive or ui.assume_yes:
        return 0 if report.healthy else 2

    from .services import run_game, run_serve

    prompt = ui.t("doctor_launchpad_ready" if report.healthy else "doctor_launchpad_fix")
    choice = ui.choose_option(
        prompt,
        options=[
            ("game", ui.t("lp_game")),
            ("serve", ui.t("lp_serve")),
            ("build", ui.t("lp_build")),
            ("toolchains", ui.t("lp_toolchains")),
        ],
        default_index=1 if report.healthy else 3,
        allow_back=True,
    )

    if choice is None:
        return -1

    if choice == "game":
        ui.clear()
        return run_game(config, ui)
    if choice == "serve":
        ui.clear()
        return run_serve(config, toolchains, ui, open_browser=True)
    if choice == "build":
        from .menu import interactive_build_flow

        ui.clear()
        return interactive_build_flow(config, toolchains, registry, ui)
    if choice == "toolchains":
        ui.clear()
        for spec in toolchains.platform_specs():
            toolchains.resolve_interactive(spec.id, ui, force_prompt=True)
        return 0

    return 0 if report.healthy else 2
