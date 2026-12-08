"""Base contract for AzForgeCTL build backends."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


@dataclass
class BuildContext:
    """Normalized execution context passed to every build backend."""

    repo_root: Path
    target_id: str
    target_spec: dict[str, Any]
    build_config: str  # "Release" | "Debug"
    env: dict[str, str]
    tool_paths: dict[str, Path] = field(default_factory=dict)
    dry_run: bool = False


@dataclass
class BuildResult:
    """Structured outcome from backend configure/build/clean operations."""

    target_id: str
    backend: str
    status: str  # "ok" | "stub" | "skipped" | "failed"
    commands: list[list[str]] = field(default_factory=list)
    cwd: Path | None = None
    message: str = ""


class BuildBackend(ABC):
    """Abstract adapter isolating concrete build toolchains from CLI orchestration."""

    name: str = "base"

    @abstractmethod
    def plan_commands(self, ctx: BuildContext) -> tuple[Path, list[list[str]]]:
        """Return (working_directory, list_of_commands) without running side effects."""

    def configure(self, ctx: BuildContext) -> BuildResult:
        cwd, commands = self.plan_commands(ctx)
        return BuildResult(
            target_id=ctx.target_id,
            backend=self.name,
            status="stub",
            commands=commands[:1],
            cwd=cwd,
            message=f"Configure {ctx.target_id} via {self.name} (scaffold).",
        )

    def build(self, ctx: BuildContext) -> BuildResult:
        cwd, commands = self.plan_commands(ctx)
        mode_note = "dry-run" if ctx.dry_run else "scaffold"
        return BuildResult(
            target_id=ctx.target_id,
            backend=self.name,
            status="stub",
            commands=commands,
            cwd=cwd,
            message=f"Build {ctx.target_id} via {self.name} ({mode_note}).",
        )

    def clean(self, ctx: BuildContext) -> BuildResult:
        build_rel = str(ctx.target_spec.get("buildDir", "")).strip()
        target_dir = (ctx.repo_root / build_rel) if build_rel else ctx.repo_root
        return BuildResult(
            target_id=ctx.target_id,
            backend=self.name,
            status="stub",
            commands=[],
            cwd=target_dir,
            message=f"Clean {ctx.target_id} ({target_dir}) — scaffold stub.",
        )
