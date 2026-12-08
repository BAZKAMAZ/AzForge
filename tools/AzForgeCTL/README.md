# AzForgeCTL

Unified cross-platform CLI and interactive tool for the **AzForge** repository: isolated toolchain management, selective component builds, environment diagnostics (`doctor`), local web/compiler dev servers, game launching, and cache inspection.

Written in pure **Python 3.10+ stdlib** (zero external dependencies). All state and isolated toolchains live under `%USERPROFILE%\.bazkamaz\` (`~/.bazkamaz/` on Linux/macOS), without using the Windows Registry.

Default interface language is **English** (`--lang ru` or Settings switches to Russian).

## Usage

- Windows: `AzForgeCTL.bat` (double-click for interactive menu, or pass CLI flags)
- Linux / macOS: `./AzForgeCTL`
- Direct Python: `python tools/AzForgeCTL/__main__.py`

Running without arguments opens an interactive arrow-key / numbered menu. Passing subcommands and `--non-interactive` / `--ci`, `--yes`, `--prefer-managed`, `--prefer-system`, or `--json` makes it directly usable in scripts and CI workflows.

## Commands

| Command | Purpose |
| --- | --- |
| `AzForgeCTL` | Interactive menu |
| `AzForgeCTL doctor [--json]` | Check environment, toolchains, game directory, ports, artifacts, and open Launchpad |
| `AzForgeCTL status` | Compact workspace and toolchain summary |
| `AzForgeCTL targets [--json]` | List all AzForge components, backends, and dependency graph |
| `AzForgeCTL build [target ...] [--config Release\|Debug] [--backend auto\|msbuild\|cmake] [--deploy] [--dry-run]` | Build selected targets, checking only the toolchains required by those targets |
| `AzForgeCTL toolchain list \| detect \| configure [id] \| switch <id> <managed\|system> \| install <id> [--preview-progress] \| env` | Detect, switch between system and AzForge-managed toolchains, inspect isolated env |
| `AzForgeCTL serve [--site-only \| --compiler-only] [--open]` | Local dev server supervisor for `AzForge-site` (`8787`) and `tools/mod-compiler` (`8788`) |
| `AzForgeCTL run [--game-path PATH] [--runner auto\|native\|wine\|proton]` | Launch Azangara with platform-aware runner |
| `AzForgeCTL deploy [--game-path PATH]` | Deploy built binaries to game folder & `~/.bazkamaz/bin`, headers to `~/.bazkamaz/sdk` |
| `AzForgeCTL clean [--scope all\|build\|toolchains\|cache]` | Inspect disk usage and clean build/cache directories |

## Layout

```text
AzForgeCTL.bat                   # Windows launcher
AzForgeCTL                       # POSIX launcher (Linux / macOS)
tools/AzForgeCTL/
  __init__.py                    # Package metadata
  __main__.py                    # Script & module entry point
  cli.py                         # CLI argument parser & command dispatch
  menu.py                        # Interactive menu & settings screen
  i18n.py                        # English (default) & Russian message catalog
  ui.py                          # ANSI colors (WinAPI VT), panels, tables, ProgressBar, Spinner, arrow-key menu
  config.py                      # ~/.bazkamaz/azforgectl.json and path resolution
  toolchains.py                  # Detection, version checks, SHA-256, AzForge/system chooser, isolated PATH
  targets.py                     # Target graph, topological ordering, build coordinator
  doctor.py                      # Environment diagnostics & Launchpad
  services.py                    # serve, run (native/wine/proton), deploy, clean
  manifests/
    targets.json                 # Declarative map of all AzForge components
    toolchains.json              # Toolchain catalog & download metadata
  backends/
    base.py                      # Abstract build backend interface
    msbuild.py                   # Visual Studio / MSBuild adapter
    cmake.py                     # CMake + Ninja adapter
    emscripten.py                # Playground WASM adapter
    dotnet.py                    # WPF installer adapter
    none.py                      # No-op backend for static/script targets
  tests/
    test_smoke.py                # stdlib unittest suite
```
