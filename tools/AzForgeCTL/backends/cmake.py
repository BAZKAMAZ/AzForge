"""Cross-platform CMake + Ninja backend adapter."""

from __future__ import annotations

from pathlib import Path

from .base import BuildBackend, BuildContext


class CMakeBackend(BuildBackend):
    name = "cmake"

    def plan_commands(self, ctx: BuildContext) -> tuple[Path, list[list[str]]]:
        meta = ctx.target_spec.get("cmake", {})
        cmake_exe = str(ctx.tool_paths.get("cmake", Path("cmake")))
        src_rel = str(meta.get("sourceDir", ctx.target_spec.get("sourceDir", ".")))
        build_rel = str(meta.get("buildDir", ctx.target_spec.get("buildDir", "build")))
        cwd = ctx.repo_root / src_rel

        preset_key = "presetDebug" if ctx.build_config == "Debug" else "presetRelease"
        preset_name = str(meta.get(preset_key, "")).strip()
        presets_file = cwd / "CMakePresets.json"

        if preset_name and presets_file.is_file():
            commands = [
                [cmake_exe, "--preset", preset_name],
                [cmake_exe, "--build", "--preset", preset_name],
            ]
        else:
            build_dir = str((ctx.repo_root / build_rel).resolve())
            commands = [
                [
                    cmake_exe,
                    "-S",
                    str(cwd),
                    "-B",
                    build_dir,
                    "-G",
                    "Ninja",
                    f"-DCMAKE_BUILD_TYPE={ctx.build_config}",
                ],
                [cmake_exe, "--build", build_dir],
            ]
        return cwd, commands
