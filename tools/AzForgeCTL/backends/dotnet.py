""".NET / WPF installer backend adapter."""

from __future__ import annotations

from pathlib import Path

from .base import BuildBackend, BuildContext


class DotNetBackend(BuildBackend):
    name = "dotnet"

    def plan_commands(self, ctx: BuildContext) -> tuple[Path, list[list[str]]]:
        meta = ctx.target_spec.get("dotnet", {})
        script_rel = str(meta.get("buildScript", "installer/build.ps1"))
        project_rel = str(meta.get("project", "installer/AzForgeSetup.csproj"))
        dotnet_exe = str(ctx.tool_paths.get("dotnet", Path("dotnet")))

        script_path = ctx.repo_root / script_rel
        if script_path.is_file():
            commands = [
                [
                    "powershell",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    str(script_path),
                ]
            ]
        else:
            commands = [
                [
                    dotnet_exe,
                    "publish",
                    str(ctx.repo_root / project_rel),
                    "-c",
                    ctx.build_config,
                ]
            ]
        return ctx.repo_root / "installer", commands
