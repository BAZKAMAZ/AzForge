"""Dev server supervisor, game launcher, artifact deployment, and cache cleanup."""

from __future__ import annotations

import socket
import sys
from dataclasses import dataclass
from pathlib import Path

from .config import AzForgeConfig, current_platform
from .targets import TargetRegistry, format_command
from .toolchains import ToolchainManager
from .ui import TerminalUI


def is_port_in_use(host: str, port: int) -> bool:
    """Return True if a TCP service is already listening on host:port."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.25)
        return sock.connect_ex((host, port)) == 0


def directory_size_bytes(path: Path) -> int:
    """Calculate total size of a file or directory safely."""
    if not path.exists():
        return 0
    if path.is_file():
        try:
            return path.stat().st_size
        except OSError:
            return 0
    total = 0
    for item in path.rglob("*"):
        if item.is_file():
            try:
                total += item.stat().st_size
            except OSError:
                pass
    return total


def format_size(num_bytes: int) -> str:
    """Format byte count into human-readable units."""
    value = float(num_bytes)
    for unit in ("B", "KB", "MB", "GB"):
        if value < 1024.0 or unit == "GB":
            return f"{value:.1f} {unit}" if unit != "B" else f"{int(value)} B"
        value /= 1024.0
    return f"{num_bytes} B"


def detect_game_executable(game_dir: Path, preferred: str = "") -> Path | None:
    """Find the Azangara game executable inside game_dir."""
    if preferred:
        p = Path(preferred)
        if not p.is_absolute():
            p = game_dir / p
        if p.is_file():
            return p

    for candidate_name in ("Azangara.exe", "azangara.exe", "game.exe", "Game.exe"):
        candidate = game_dir / candidate_name
        if candidate.is_file():
            return candidate

    if game_dir.is_dir():
        for exe in sorted(game_dir.glob("*.exe")):
            if exe.name.lower() not in ("unins000.exe", "uninstall.exe"):
                return exe
    return None


@dataclass
class ServiceProcessPlan:
    label: str
    host: str
    port: int
    port_busy: bool
    cwd: Path
    command: list[str]
    url: str


def build_serve_plans(
    config: AzForgeConfig,
    toolchains: ToolchainManager,
    include_site: bool = True,
    include_compiler: bool = True,
    site_port: int | None = None,
    compiler_port: int | None = None,
) -> list[ServiceProcessPlan]:
    """Build process launch plans for AzForge-site and tools/mod-compiler."""
    py_insp = toolchains.inspect("python")
    python_exe = str(py_insp.active.path) if py_insp.active else sys.executable

    s_port = site_port or config.site_port
    c_port = compiler_port or config.compiler_port
    plans: list[ServiceProcessPlan] = []

    if include_site:
        site_dir = config.repo_root / "AzForge-site"
        plans.append(
            ServiceProcessPlan(
                label="site",
                host=config.site_host,
                port=s_port,
                port_busy=is_port_in_use(config.site_host, s_port),
                cwd=site_dir,
                command=[
                    python_exe,
                    "-m",
                    "http.server",
                    str(s_port),
                    "--bind",
                    config.site_host,
                    "--directory",
                    str(site_dir),
                ],
                url=f"http://{config.site_host}:{s_port}/playground/",
            )
        )

    if include_compiler:
        comp_dir = config.repo_root / "tools" / "mod-compiler"
        plans.append(
            ServiceProcessPlan(
                label="compiler",
                host=config.compiler_host,
                port=c_port,
                port_busy=is_port_in_use(config.compiler_host, c_port),
                cwd=comp_dir,
                command=[python_exe, str(comp_dir / "server.py")],
                url=f"http://{config.compiler_host}:{c_port}/health",
            )
        )

    return plans


def run_serve(
    config: AzForgeConfig,
    toolchains: ToolchainManager,
    ui: TerminalUI,
    site_only: bool = False,
    compiler_only: bool = False,
    site_port: int | None = None,
    compiler_port: int | None = None,
    open_browser: bool = False,
) -> int:
    """Display unified dev-server supervisor plan (scaffold stub)."""
    include_site = not compiler_only
    include_compiler = not site_only

    if include_compiler:
        emsdk = toolchains.inspect("emsdk")
        if not emsdk.active:
            ui.warn(ui.t("serve_emsdk_warn"))

    plans = build_serve_plans(
        config,
        toolchains,
        include_site=include_site,
        include_compiler=include_compiler,
        site_port=site_port,
        compiler_port=compiler_port,
    )

    ui.section(ui.t("serve_section"))
    for plan in plans:
        state_str = ui.yellow(ui.t("port_busy")) if plan.port_busy else ui.green_bright(ui.t("port_free"))
        marker = ui.warn if plan.port_busy else ui.ok
        tag = ui.amber(f"[{plan.label}]")
        marker(f"{tag} {plan.host}:{plan.port} ({state_str}) -> {ui.cyan(plan.url)}")
        print(f"           {ui.muted('cwd:')} {ui.muted(str(plan.cwd))}")
        print(f"           {ui.muted('cmd:')} {ui.cyan(format_command(plan.command))}")

    if open_browser and include_site:
        ui.info(ui.t("serve_open_note", url=ui.cyan(plans[0].url)))

    ui.stub(ui.t("serve_stub"))
    return 0


def run_game(
    config: AzForgeConfig,
    ui: TerminalUI,
    game_path_override: str | None = None,
    runner_override: str | None = None,
) -> int:
    """Resolve game path and OS runner (native/wine/proton) and report launch plan (stub)."""
    ui.section(ui.t("run_section"))
    game_dir = Path(game_path_override).expanduser() if game_path_override else config.resolved_game_dir()
    if not game_dir or not game_dir.is_dir():
        ui.error(ui.t("run_no_dir"))
        return 1

    exe = detect_game_executable(game_dir, config.game_exe)
    runner = runner_override if runner_override and runner_override != "auto" else config.resolved_runner()
    plat = current_platform()

    if not exe:
        ui.warn(ui.t("run_no_exe", path=game_dir))
        exe_display = str(game_dir / "game.exe")
    else:
        ui.ok(ui.t("run_found_exe", path=ui.white(str(exe))))
        exe_display = str(exe)

    if runner == "native":
        cmd = [exe_display]
    elif runner == "wine":
        cmd = ["wine", exe_display]
    elif runner == "proton":
        cmd = ["proton", "run", exe_display]
    else:
        cmd = [runner, exe_display]

    for dll_name in ("AzForge.dll", "d3d8.dll"):
        dll_path = game_dir / dll_name
        if dll_path.is_file():
            ui.ok(ui.t("run_dll_ok", dll=ui.bold(dll_name)))
        else:
            ui.warn(ui.t("run_dll_miss", dll=dll_name, path=game_dir))

    ui.info(ui.t("run_platform_info", os=ui.cyan(plat), runner=ui.amber(runner)))
    print(f"           {ui.muted('cwd:')} {ui.muted(str(game_dir))}")
    print(f"           {ui.muted('cmd:')} {ui.cyan(format_command(cmd))}")
    ui.stub(ui.t("run_stub"))
    return 0


def run_deploy(
    config: AzForgeConfig,
    registry: TargetRegistry,
    ui: TerminalUI,
    game_path_override: str | None = None,
) -> int:
    """Inspect deployment mappings to ~/.bazkamaz/ and game folder (scaffold stub)."""
    ui.section(ui.t("deploy_section"))
    game_dir = Path(game_path_override).expanduser() if game_path_override else config.resolved_game_dir()

    rows: list[list[str]] = []
    for spec in registry.list_targets(include_unsupported=False):
        deploy_meta = spec.raw.get("deploy", {})
        if not isinstance(deploy_meta, dict):
            continue

        mapping = [
            ("game", game_dir),
            ("bin", config.bin_dir),
            ("sdk", config.sdk_dir),
        ]
        for bucket, dest_root in mapping:
            for rel in deploy_meta.get(bucket, []):
                src = config.repo_root / rel
                ready_str = ui.green_bright(ui.t("yes")) if src.exists() else ui.red(ui.t("no"))
                dest_str = (
                    ui.muted(str(dest_root / Path(rel).name))
                    if dest_root
                    else ui.yellow("<gamePath not set>")
                )
                rows.append([ui.cyan(spec.id), rel, ready_str, dest_str])

    if rows:
        ui.table(
            [ui.t("col_target"), ui.t("col_source"), ui.t("col_ready"), ui.t("col_dest")],
            rows,
        )
    else:
        ui.info(ui.t("deploy_none"))

    ui.stub(ui.t("deploy_stub"))
    return 0


@dataclass
class CleanEntry:
    scope: str
    label: str
    path: Path
    exists: bool
    size_bytes: int


def inspect_clean_entries(config: AzForgeConfig, scope: str = "all") -> list[CleanEntry]:
    """Scan build directories, caches, and managed toolchains and calculate disk sizes."""
    candidates: list[tuple[str, str, Path]] = [
        ("build", "Core build/core", config.repo_root / "build"),
        ("build", "VS Debug", config.repo_root / "Debug"),
        ("build", "VS Release", config.repo_root / "Release"),
        ("build", "AFModConstructor/build", config.repo_root / "AFModConstructor" / "build"),
        ("build", "Playground recomp/obj", config.repo_root / "AzForge-site" / "playground" / "recomp" / "obj"),
        ("build", "Installer output", config.repo_root / "installer" / "output"),
        ("toolchains", "Managed toolchains", config.toolchains_dir),
        ("cache", "Download cache", config.cache_dir),
    ]

    entries: list[CleanEntry] = []
    for entry_scope, label, path in candidates:
        if scope != "all" and entry_scope != scope:
            continue
        exists = path.exists()
        size = directory_size_bytes(path) if exists else 0
        entries.append(
            CleanEntry(
                scope=entry_scope,
                label=label,
                path=path,
                exists=exists,
                size_bytes=size,
            )
        )
    return entries


def run_clean(config: AzForgeConfig, ui: TerminalUI, scope: str = "all") -> int:
    """Show disk usage of build outputs and ~/.bazkamaz caches (deletion is scaffold stub)."""
    ui.section(ui.t("clean_section", scope=scope))
    entries = inspect_clean_entries(config, scope=scope)
    total = sum(e.size_bytes for e in entries)

    rows = [
        [
            ui.cyan(e.scope),
            e.label,
            ui.amber(format_size(e.size_bytes)) if e.exists else ui.muted("-"),
            ui.muted(str(e.path)),
        ]
        for e in entries
    ]
    ui.table(
        [ui.t("col_scope"), ui.t("col_item"), ui.t("col_size"), ui.t("col_path")],
        rows,
        alignments=["left", "left", "right", "left"],
    )
    print()
    ui.info(ui.t("clean_total", size=ui.bold(ui.amber(format_size(total)))))
    ui.stub(ui.t("clean_stub"))
    return 0
