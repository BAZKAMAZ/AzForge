"""Interactive menu and settings flows for AzForgeCTL."""

from __future__ import annotations

from . import APP_NAME, APP_VERSION
from .config import AzForgeConfig, current_platform, read_forge_version
from .doctor import run_doctor
from .services import run_clean, run_deploy, run_game, run_serve
from .targets import TargetRegistry
from .toolchains import ToolchainManager
from .ui import TerminalUI


def interactive_build_flow(
    config: AzForgeConfig,
    toolchains: ToolchainManager,
    registry: TargetRegistry,
    ui: TerminalUI,
) -> int:
    """Interactive component selector for building one or all targets."""
    available = registry.list_targets(include_unsupported=False)
    options: list[tuple[str, str]] = [
        ("all", ui.t("menu_build_all", targets=", ".join(s.id for s in available)))
    ]
    for spec in available:
        label = ui.pick(spec.raw, "name")
        options.append((spec.id, f"{spec.id:<16} — {label} [{spec.backend}]"))

    selected = ui.choose_option(
        ui.t("menu_build_prompt"),
        options=options,
        default_index=0,
        allow_back=True,
    )
    if not selected:
        return -1

    cfg_choice = ui.choose_option(
        ui.t("menu_cfg_prompt"),
        options=[
            ("Release", f"Release ({ui.t('recommended_tag')})"),
            ("Debug", "Debug"),
        ],
        default_index=0 if config.build_config == "Release" else 1,
        allow_back=True,
    )
    if not cfg_choice:
        return -1

    backend_override: str | None = None
    if selected != "all":
        spec = registry.targets[selected]
        if len(spec.supported_backends) > 1:
            backend_opts = [
                (b, f"{b}" + (f" ({ui.t('default_tag')})" if b == spec.backend else ""))
                for b in spec.supported_backends
            ]
            backend_override = ui.choose_option(
                ui.t("menu_backend_prompt", target=spec.id),
                options=backend_opts,
                default_index=0,
                allow_back=True,
            )
            if not backend_override:
                return -1

    ui.clear()
    registry.build_targets(
        [selected],
        ui=ui,
        build_config=cfg_choice,
        backend_override=backend_override,
    )

    if selected in ("all", "core", "sdk") and ui.confirm(ui.t("menu_deploy_after"), default=False):
        run_deploy(config, registry, ui)

    return 0


def interactive_toolchain_flow(
    config: AzForgeConfig,
    toolchains: ToolchainManager,
    ui: TerminalUI,
) -> int:
    """Inspect toolchains and configure AzForge-managed vs system choices."""
    specs = toolchains.platform_specs()
    rows: list[list[str]] = []
    for insp in toolchains.inspect_all():
        active = insp.active
        src = ui.muted("-")
        ver = ui.muted("-")
        path_str = ui.muted(ui.t("tc_not_found"))
        if active:
            src_txt = ui.t("tc_source_managed" if active.source == "managed" else "tc_source_system")
            src = ui.amber(src_txt) if active.source == "managed" else ui.cyan(src_txt)
            ver = ui.green_bright(active.version) if active.meets_min else ui.yellow(active.version or "?")
            path_str = ui.muted(str(active.path))
        rows.append([ui.bold(insp.spec.id), ui.status_pill(insp.status), src, ver, path_str])

    ui.section(ui.t("tc_section", os=current_platform()))
    ui.table(
        [ui.t("col_id"), ui.t("col_status"), ui.t("col_active"), ui.t("col_version"), ui.t("col_path")],
        rows,
    )

    options: list[tuple[str, str]] = [("_all", ui.t("menu_tc_all"))]
    for spec in specs:
        options.append((spec.id, f"{spec.id:<10} — {spec.name}"))

    chosen = ui.choose_option(
        ui.t("menu_tc_prompt"),
        options=options,
        default_index=0,
        allow_back=True,
    )
    if not chosen:
        return -1

    target_ids = [s.id for s in specs] if chosen == "_all" else [chosen]
    ui.clear()
    for tid in target_ids:
        toolchains.resolve_interactive(tid, ui, force_prompt=True)
    return 0


def interactive_settings_flow(config: AzForgeConfig, ui: TerminalUI) -> int:
    """Edit ~/.bazkamaz/azforgectl.json settings interactively."""
    while True:
        ui.clear()
        ui.section(ui.t("settings_section"))
        ui.kv_list(
            [
                (ui.t("status_cfg"), ui.muted(str(config.ctl_config_path))),
                (ui.t("status_lang"), ui.cyan(config.language.upper())),
                (ui.t("status_game"), config.game_path or ui.muted("(auto / not set)")),
                ("Runner:", f"{ui.amber(config.game_runner)} {ui.muted(f'({config.resolved_runner()})')}"),
                (ui.t("status_build"), ui.cyan(config.build_config)),
                (ui.t("status_ports"), f"site={config.site_port}, compiler={config.compiler_port}"),
            ]
        )

        choice = ui.choose_option(
            ui.t("settings_prompt"),
            options=[
                ("language", ui.t("settings_lang")),
                ("game_path", ui.t("settings_game_path")),
                ("runner", ui.t("settings_runner")),
                ("build_config", ui.t("settings_build_cfg")),
                ("ports", ui.t("settings_ports")),
                ("init_home", ui.t("settings_init_home")),
            ],
            default_index=0,
            allow_back=True,
        )
        if not choice:
            return 0

        if choice == "language":
            lang = ui.choose_option(
                ui.t("settings_lang"),
                options=[
                    ("en", "English (Default)"),
                    ("ru", "Русский"),
                ],
                default_index=0 if config.language == "en" else 1,
                allow_back=True,
            )
            if lang:
                config.language = lang
                ui.set_language(lang)
                saved = config.save()
                ui.ok(ui.t("saved_to", path=saved))
        elif choice == "game_path":
            new_path = ui.prompt_text(ui.t("settings_game_path"), default=config.game_path)
            config.game_path = new_path
            saved = config.save()
            ui.ok(ui.t("saved_to", path=saved))
        elif choice == "runner":
            runner = ui.choose_option(
                ui.t("settings_runner"),
                options=[
                    ("auto", "auto (native on Windows, wine on Linux/macOS)"),
                    ("native", "native (direct .exe launch)"),
                    ("wine", "wine"),
                    ("proton", "proton"),
                ],
                default_index=0,
                allow_back=True,
            )
            if runner:
                config.game_runner = runner
                saved = config.save()
                ui.ok(ui.t("saved_to", path=saved))
        elif choice == "build_config":
            bc = ui.choose_option(
                ui.t("settings_build_cfg"),
                options=[("Release", "Release"), ("Debug", "Debug")],
                default_index=0,
                allow_back=True,
            )
            if bc:
                config.build_config = bc
                saved = config.save()
                ui.ok(ui.t("saved_to", path=saved))
        elif choice == "ports":
            sp = ui.prompt_text("AzForge-site port", default=str(config.site_port))
            cp = ui.prompt_text("mod-compiler port", default=str(config.compiler_port))
            try:
                config.site_port = int(sp)
                config.compiler_port = int(cp)
                saved = config.save()
                ui.ok(ui.t("saved_to", path=saved))
            except ValueError:
                ui.error("Ports must be valid integers.")
        elif choice == "init_home":
            config.ensure_home_dirs()
            saved = config.save()
            ui.ok(ui.t("saved_to", path=saved))

        if not ui.interactive:
            return 0


def run_interactive_menu(
    config: AzForgeConfig,
    toolchains: ToolchainManager,
    registry: TargetRegistry,
    ui: TerminalUI,
) -> int:
    """Main interactive loop launched when AzForgeCTL is run with no subcommand."""
    forge_ver = read_forge_version(config.repo_root)
    plat = current_platform()

    while True:
        ui.clear()
        ui.banner(
            f"{APP_NAME} v{APP_VERSION}",
            subtitle=str(config.home_dir),
            pills=[f"AzForge v{forge_ver}", f"OS: {plat}", f"Lang: {ui.lang.upper()}"],
        )
        choice = ui.choose_option(
            ui.t("menu_title"),
            options=[
                ("doctor", ui.t("menu_doctor")),
                ("build", ui.t("menu_build")),
                ("toolchain", ui.t("menu_toolchain")),
                ("serve", ui.t("menu_serve")),
                ("run", ui.t("menu_run")),
                ("deploy", ui.t("menu_deploy")),
                ("clean", ui.t("menu_clean")),
                ("settings", ui.t("menu_settings")),
            ],
            default_index=0,
            allow_back=True,
        )

        if choice is None:
            ui.clear()
            print("  " + ui.muted(ui.t("goodbye")))
            return 0

        ui.clear()
        if choice == "doctor":
            if run_doctor(config, toolchains, registry, ui, offer_launchpad=True) == -1:
                continue
        elif choice == "build":
            if interactive_build_flow(config, toolchains, registry, ui) == -1:
                continue
        elif choice == "toolchain":
            if interactive_toolchain_flow(config, toolchains, ui) == -1:
                continue
        elif choice == "serve":
            open_browser = ui.confirm(ui.t("menu_serve_open"), default=True)
            ui.clear()
            run_serve(config, toolchains, ui, open_browser=open_browser)
        elif choice == "run":
            run_game(config, ui)
        elif choice == "deploy":
            run_deploy(config, registry, ui)
        elif choice == "clean":
            scope = ui.choose_option(
                ui.t("menu_clean_prompt"),
                options=[
                    ("all", ui.t("menu_clean_all")),
                    ("build", ui.t("menu_clean_build")),
                    ("toolchains", ui.t("menu_clean_tc")),
                    ("cache", ui.t("menu_clean_cache")),
                ],
                default_index=0,
                allow_back=True,
            )
            if scope:
                ui.clear()
                run_clean(config, ui, scope=scope)
            else:
                continue
        elif choice == "settings":
            interactive_settings_flow(config, ui)
            continue

        ui.pause()
