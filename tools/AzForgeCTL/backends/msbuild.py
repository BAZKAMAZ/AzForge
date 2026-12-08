"""Visual Studio / MSBuild backend adapter."""

from __future__ import annotations

from pathlib import Path

from .base import BuildBackend, BuildContext


class MSBuildBackend(BuildBackend):
    name = "msbuild"

    def plan_commands(self, ctx: BuildContext) -> tuple[Path, list[list[str]]]:
        meta = ctx.target_spec.get("msbuild", {})
        msbuild_exe = str(ctx.tool_paths.get("msbuild", Path("MSBuild.exe")))
        platform = str(meta.get("platform", "x86"))
        projects = list(meta.get("projects", []))
        if not projects and meta.get("solution"):
            projects = [str(meta["solution"])]

        commands: list[list[str]] = []
        for proj in projects:
            commands.append(
                [
                    msbuild_exe,
                    proj,
                    f"/p:Configuration={ctx.build_config}",
                    f"/p:Platform={platform}",
                    "/m",
                    "/nologo",
                ]
            )
        return ctx.repo_root, commands
