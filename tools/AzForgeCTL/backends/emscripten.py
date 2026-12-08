"""Emscripten / WebAssembly backend adapter for Playground recompilation."""

from __future__ import annotations

import sys
from pathlib import Path

from .base import BuildBackend, BuildContext


class EmscriptenBackend(BuildBackend):
    name = "emscripten"

    def plan_commands(self, ctx: BuildContext) -> tuple[Path, list[list[str]]]:
        meta = ctx.target_spec.get("emscripten", {})
        python_exe = str(ctx.tool_paths.get("python", Path(sys.executable)))
        script_rel = str(meta.get("script", "AzForge-site/playground/recomp/build_recomp.py"))
        script_path = ctx.repo_root / script_rel
        return script_path.parent, [[python_exe, str(script_path)]]
