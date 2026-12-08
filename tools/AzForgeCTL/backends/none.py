"""No-op backend for static web assets and script-only targets."""

from __future__ import annotations

from pathlib import Path

from .base import BuildBackend, BuildContext, BuildResult


class NoopBackend(BuildBackend):
    name = "none"

    def plan_commands(self, ctx: BuildContext) -> tuple[Path, list[list[str]]]:
        src_rel = str(ctx.target_spec.get("sourceDir", "."))
        return ctx.repo_root / src_rel, []

    def build(self, ctx: BuildContext) -> BuildResult:
        cwd, _ = self.plan_commands(ctx)
        return BuildResult(
            target_id=ctx.target_id,
            backend=self.name,
            status="skipped",
            commands=[],
            cwd=cwd,
            message=f"Target {ctx.target_id} requires no compilation (ready to run).",
        )
