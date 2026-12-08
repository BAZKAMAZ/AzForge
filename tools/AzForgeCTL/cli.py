"""Command-line argument parsing and dispatch for AzForgeCTL."""

from __future__ import annotations

import argparse
import json
from typing import Sequence

from . import APP_NAME, APP_VERSION
from .config import AzForgeConfig, ToolchainChoice, current_platform, read_forge_version
from .doctor import run_doctor
from .i18n import SUPPORTED_LANGUAGES
from .menu import run_interactive_menu
from .services import run_clean, run_deploy, run_game, run_serve
from .targets import TargetRegistry
from .toolchains import ToolchainManager
from .ui import TerminalUI, configure_stdio


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog=APP_NAME,
        description=(
            "AzForgeCTL — unified build, toolchain manager, environment diagnostics, "
            "and local dev runner for AzForge."
        ),
    )
    parser.add_argument("--version", action="version", version=f"{APP_NAME} {APP_VERSION}")
    parser.add_argument(
        "--lang",
        choices=list(SUPPORTED_LANGUAGES),
        default=None,
        help="Interface language (default: en, optional: ru).",
    )
    parser.add_argument(
        "--non-interactive",
        "--ci",
        dest="non_interactive",
        action="store_true",
        help="Disable interactive prompts (for scripts and CI).",
    )
    parser.add_argument(
        "-y",
        "--yes",
        dest="assume_yes",
        action="store_true",
        help="Automatically accept recommended defaults.",
    )
    prefer_group = parser.add_mutually_exclusive_group()
    prefer_group.add_argument(
        "--prefer-managed",
        action="store_true",
        help="Always prefer AzForge-managed isolated toolchains.",
    )
    prefer_group.add_argument(
        "--prefer-system",
        action="store_true",
        help="Always prefer existing system toolchains when present.",
    )
    color_group = parser.add_mutually_exclusive_group()
    color_group.add_argument(
        "--no-color",
        action="store_true",
        help="Disable ANSI colors.",
    )
    color_group.add_argument(
        "--color",
        dest="force_color",
        action="store_true",
        help="Force ANSI colors even when stdout is redirected.",
    )

    sub = parser.add_subparsers(dest="command")

    # doctor
    p_doc = sub.add_parser("doctor", help="Check environment, toolchains, game folder, and ports.")
    p_doc.add_argument("--json", action="store_true", help="Output diagnostics as JSON.")
    p_doc.add_argument(
        "--no-launchpad",
        action="store_true",
        help="Skip the post-check quick-launch menu.",
    )

    # status
    sub.add_parser("status", help="Compact summary of workspace paths and detected toolchains.")

    # targets
    p_tgt = sub.add_parser("targets", help="List AzForge build targets, backends, and dependencies.")
    p_tgt.add_argument("--json", action="store_true", help="Output targets as JSON.")

    # build
    p_bld = sub.add_parser("build", help="Build selected AzForge components.")
    p_bld.add_argument(
        "targets",
        nargs="*",
        default=["all"],
        help="Target IDs (core, sdk, constructor, wasm, compiler-server, site, installer, all).",
    )
    p_bld.add_argument(
        "-c",
        "--config",
        choices=["Release", "Debug"],
        default=None,
        help="Build configuration (default from azforgectl.json).",
    )
    p_bld.add_argument(
        "--backend",
        choices=["auto", "msbuild", "cmake", "emscripten", "dotnet", "none"],
        default="auto",
        help="Override build backend (e.g. cmake for migrated C++ targets).",
    )
    p_bld.add_argument(
        "--deploy",
        action="store_true",
        help="Deploy build outputs to game directory and ~/.bazkamaz/bin after build.",
    )
    p_bld.add_argument(
        "--dry-run",
        action="store_true",
        help="Print resolved commands without executing compilers.",
    )

    # toolchain
    p_tc = sub.add_parser("toolchain", help="Detect, configure, switch, or install toolchains.")
    tc_sub = p_tc.add_subparsers(dest="tc_action")
    tc_sub.add_parser("list", help="Show status of all toolchains for this OS.")
    tc_sub.add_parser("detect", help="Scan system PATH and ~/.bazkamaz/toolchains/.")

    p_tc_cfg = tc_sub.add_parser("configure", help="Interactively choose AzForge-managed vs system toolchains.")
    p_tc_cfg.add_argument("name", nargs="?", help="Toolchain ID (or all when omitted).")

    p_tc_sw = tc_sub.add_parser("switch", help="Switch toolchain mode between managed and system.")
    p_tc_sw.add_argument("name", help="Toolchain ID (cmake, ninja, msbuild, emsdk, ...).")
    p_tc_sw.add_argument("mode", choices=["managed", "system"], help="Preferred mode.")

    p_tc_inst = tc_sub.add_parser("install", help="Install an isolated AzForge-managed toolchain.")
    p_tc_inst.add_argument("name", help="Toolchain ID.")
    p_tc_inst.add_argument(
        "--preview-progress",
        action="store_true",
        help="Preview the download progress bar UI for this toolchain.",
    )

    p_tc_env = tc_sub.add_parser("env", help="Display isolated child-process environment variables.")
    p_tc_env.add_argument("--json", action="store_true", help="Output as JSON.")

    # serve
    p_srv = sub.add_parser("serve", help="Run local AzForge-site and mod-compiler dev servers.")
    srv_only = p_srv.add_mutually_exclusive_group()
    srv_only.add_argument("--site-only", action="store_true", help="Serve AzForge-site only.")
    srv_only.add_argument("--compiler-only", action="store_true", help="Serve tools/mod-compiler only.")
    p_srv.add_argument("--site-port", type=int, default=None, help="Static web server port.")
    p_srv.add_argument("--compiler-port", type=int, default=None, help="Mod compiler server port.")
    p_srv.add_argument("--open", action="store_true", help="Open Playground in default browser.")

    # run
    p_run = sub.add_parser("run", help="Launch Azangara game using platform-appropriate runner.")
    p_run.add_argument("--game-path", default=None, help="Override game directory path.")
    p_run.add_argument(
        "--runner",
        choices=["auto", "native", "wine", "proton"],
        default="auto",
        help="Execution runner (native on Windows, wine/proton on Linux).",
    )

    # deploy
    p_dep = sub.add_parser("deploy", help="Deploy built artifacts to game folder and ~/.bazkamaz/.")
    p_dep.add_argument("--game-path", default=None, help="Override game directory path.")

    # clean
    p_cln = sub.add_parser("clean", help="Inspect disk usage and clean build/cache directories.")
    p_cln.add_argument(
        "--scope",
        choices=["all", "build", "toolchains", "cache"],
        default="all",
        help="Scope to inspect/clean.",
    )

    return parser


def _cmd_targets(registry: TargetRegistry, ui: TerminalUI, as_json: bool) -> int:
    specs = registry.list_targets(include_unsupported=True)
    if as_json:
        payload = [
            {
                "id": s.id,
                "name": ui.pick(s.raw, "name"),
                "description": ui.pick(s.raw, "description"),
                "platforms": s.platforms,
                "supportedHere": s.supports_platform(),
                "backend": s.backend,
                "supportedBackends": s.supported_backends,
                "dependsOn": s.depends_on,
                "toolchains": s.toolchains,
            }
            for s in specs
        ]
        print(json.dumps(payload, indent=2, ensure_ascii=False))
        return 0

    ui.section(ui.t("targets_section", os=current_platform()))
    rows = []
    for s in specs:
        avail = ui.green_bright(ui.t("yes")) if s.supports_platform() else ui.muted(ui.t("no"))
        deps = ", ".join(s.depends_on) if s.depends_on else ui.muted("-")
        tcs = ", ".join(s.toolchains) if s.toolchains else ui.muted("-")
        rows.append(
            [
                ui.bold(ui.cyan(s.id)),
                avail,
                ui.amber(s.backend),
                deps,
                ui.muted(tcs),
                ui.pick(s.raw, "name"),
            ]
        )
    ui.table(
        [
            ui.t("col_target"),
            ui.t("col_os"),
            ui.t("col_backend"),
            ui.t("col_depends"),
            ui.t("col_toolchains"),
            ui.t("col_desc"),
        ],
        rows,
    )
    return 0


def _cmd_toolchain(
    args: argparse.Namespace,
    config: AzForgeConfig,
    toolchains: ToolchainManager,
    ui: TerminalUI,
) -> int:
    action = args.tc_action or "list"

    if action in ("list", "detect"):
        ui.section(ui.t("tc_section", os=current_platform()))
        rows = []
        for insp in toolchains.inspect_all():
            active = insp.active
            choice = insp.saved_choice.mode if insp.saved_choice else ui.t("tc_mode_auto")
            src = ui.muted("-")
            ver = ui.muted("-")
            path_str = ui.muted(ui.t("tc_not_found"))
            if active:
                src_txt = ui.t("tc_source_managed" if active.source == "managed" else "tc_source_system")
                src = ui.amber(src_txt) if active.source == "managed" else ui.cyan(src_txt)
                ver = ui.green_bright(active.version) if active.meets_min else ui.yellow(active.version or "?")
                path_str = ui.muted(str(active.path))
            rows.append(
                [
                    ui.bold(insp.spec.id),
                    ui.status_pill(insp.status),
                    ui.muted(choice),
                    src,
                    ver,
                    path_str,
                ]
            )
        ui.table(
            [
                ui.t("col_id"),
                ui.t("col_status"),
                ui.t("col_choice"),
                ui.t("col_active"),
                ui.t("col_version"),
                ui.t("col_path"),
            ],
            rows,
        )
        return 0

    if action == "configure":
        ids = [args.name] if args.name else [s.id for s in toolchains.platform_specs()]
        for tid in ids:
            if tid not in toolchains.specs:
                ui.error(ui.t("tc_unknown", id=tid))
                return 1
            toolchains.resolve_interactive(tid, ui, force_prompt=True)
        return 0

    if action == "switch":
        if args.name not in toolchains.specs:
            ui.error(ui.t("tc_unknown", id=args.name))
            return 1
        insp = toolchains.inspect(args.name)
        if args.mode == "system":
            if not insp.system:
                ui.warn(ui.t("tc_switch_warn", name=insp.spec.name))
            config.toolchain_choices[args.name] = ToolchainChoice(
                mode="system",
                path=str(insp.system.path) if insp.system else "",
                version=insp.system.version if insp.system else "",
            )
        else:
            config.toolchain_choices[args.name] = ToolchainChoice(
                mode="managed",
                path=str(toolchains.managed_bin_dir(insp.spec)),
                version=insp.spec.recommended_version,
            )
        saved = config.save()
        ui.ok(ui.t("tc_switched", name=args.name, mode=args.mode, path=saved))
        return 0

    if action == "install":
        if args.name not in toolchains.specs:
            ui.error(ui.t("tc_unknown", id=args.name))
            return 1
        res = toolchains.install_managed(
            args.name,
            ui=ui,
            preview_progress=bool(getattr(args, "preview_progress", False)),
        )
        ui.stub(res.message)
        return 0

    if action == "env":
        env = toolchains.build_tool_env()
        subset = {
            "AZFORGE_HOME": env.get("AZFORGE_HOME", ""),
            "EMSDK": env.get("EMSDK", ""),
            "EMPP_BIN": env.get("EMPP_BIN", ""),
            "QT6_DIR": env.get("QT6_DIR", ""),
            "PATH_PREFIX": env.get("PATH", "").split(";" if current_platform() == "windows" else ":")[:6],
        }
        if args.json:
            print(json.dumps(subset, indent=2, ensure_ascii=False))
        else:
            ui.section(ui.t("tc_env_section"))
            ui.kv_list([(f"{k}:", str(v)) for k, v in subset.items()])
        return 0

    return 0


def _cmd_status(config: AzForgeConfig, toolchains: ToolchainManager, ui: TerminalUI) -> int:
    forge_ver = read_forge_version(config.repo_root)
    inspections = toolchains.inspect_all()
    found = sum(1 for i in inspections if i.active is not None)
    game_dir = config.resolved_game_dir()

    ui.banner(
        ui.t("status_title", app=APP_NAME, ver=APP_VERSION),
        subtitle=str(config.repo_root),
        pills=[f"AzForge v{forge_ver}", f"OS: {current_platform()}", f"Lang: {ui.lang.upper()}"],
    )
    print()
    ui.kv_list(
        [
            (ui.t("status_repo"), ui.white(str(config.repo_root))),
            (ui.t("status_home"), ui.cyan(str(config.home_dir))),
            (ui.t("status_cfg"), ui.muted(str(config.ctl_config_path))),
            (
                ui.t("status_game"),
                f"{ui.white(str(game_dir)) if game_dir else ui.yellow('(not found)')} "
                f"{ui.muted(f'(runner: {config.resolved_runner()})')}",
            ),
            (ui.t("status_build"), ui.amber(config.build_config)),
            (ui.t("status_ports"), f"site={ui.cyan(str(config.site_port))}, compiler={ui.cyan(str(config.compiler_port))}"),
            (ui.t("status_lang"), ui.cyan(ui.lang.upper())),
            (
                ui.t("status_tc"),
                ui.green_bright(ui.t("status_tc_found", found=found, total=len(inspections)))
                if found == len(inspections)
                else ui.yellow(ui.t("status_tc_found", found=found, total=len(inspections))),
            ),
        ]
    )
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    configure_stdio()
    parser = build_parser()
    args = parser.parse_args(argv)

    config = AzForgeConfig.load()
    active_lang = args.lang or config.language

    prefer_mode: str | None = None
    if args.prefer_managed:
        prefer_mode = "managed"
    elif args.prefer_system:
        prefer_mode = "system"

    ui = TerminalUI(
        interactive=not args.non_interactive,
        assume_yes=args.assume_yes,
        prefer_mode=prefer_mode,
        no_color=args.no_color,
        force_color=args.force_color,
        lang=active_lang,
    )

    toolchains = ToolchainManager(config)
    registry = TargetRegistry(config, toolchains)

    try:
        if not args.command:
            if not ui.interactive:
                parser.print_help()
                return 0
            return run_interactive_menu(config, toolchains, registry, ui)

        if args.command == "doctor":
            return run_doctor(
                config,
                toolchains,
                registry,
                ui,
                as_json=args.json,
                offer_launchpad=not args.no_launchpad,
            )

        if args.command == "status":
            return _cmd_status(config, toolchains, ui)

        if args.command == "targets":
            return _cmd_targets(registry, ui, as_json=args.json)

        if args.command == "build":
            registry.build_targets(
                requested=args.targets,
                ui=ui,
                build_config=args.config,
                backend_override=args.backend,
                dry_run=args.dry_run,
            )
            if args.deploy:
                run_deploy(config, registry, ui)
            return 0

        if args.command == "toolchain":
            return _cmd_toolchain(args, config, toolchains, ui)

        if args.command == "serve":
            return run_serve(
                config,
                toolchains,
                ui,
                site_only=args.site_only,
                compiler_only=args.compiler_only,
                site_port=args.site_port,
                compiler_port=args.compiler_port,
                open_browser=args.open,
            )

        if args.command == "run":
            return run_game(
                config,
                ui,
                game_path_override=args.game_path,
                runner_override=args.runner,
            )

        if args.command == "deploy":
            return run_deploy(config, registry, ui, game_path_override=args.game_path)

        if args.command == "clean":
            return run_clean(config, ui, scope=args.scope)

        parser.print_help()
        return 1
    except (KeyError, ValueError) as exc:
        ui.error(str(exc))
        return 1
    except KeyboardInterrupt:
        print()
        return 130
