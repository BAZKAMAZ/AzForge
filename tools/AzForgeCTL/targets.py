"""Target manifest loading, dependency graph resolution, and build orchestration."""

from __future__ import annotations

import shlex
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .backends import BuildContext, BuildResult, get_backend
from .config import AzForgeConfig, current_platform, load_manifest
from .toolchains import ToolchainManager
from .ui import TerminalUI


@dataclass
class TargetSpec:
    """Declarative component definition from manifests/targets.json."""

    id: str
    name: str
    description: str
    platforms: list[str]
    backend: str
    supported_backends: list[str]
    depends_on: list[str]
    toolchains: list[str]
    backend_toolchains: dict[str, list[str]]
    source_dir: str
    build_dir: str
    outputs: list[str]
    raw: dict[str, Any]

    def supports_platform(self, plat: str | None = None) -> bool:
        return (plat or current_platform()) in self.platforms

    def effective_backend(self, override: str | None = None) -> str:
        if override and override != "auto":
            if override not in self.supported_backends:
                raise ValueError(
                    f"Target '{self.id}' does not support backend '{override}' "
                    f"(supported: {', '.join(self.supported_backends)})."
                )
            return override
        return self.backend

    def required_toolchains(self, backend_name: str) -> list[str]:
        if backend_name in self.backend_toolchains:
            return list(self.backend_toolchains[backend_name])
        return list(self.toolchains)


class TargetRegistry:
    """Loads targets, resolves dependency order, and coordinates builds."""

    def __init__(self, config: AzForgeConfig, toolchains: ToolchainManager) -> None:
        self.config = config
        self.toolchains = toolchains
        self.platform = current_platform()
        self.targets: dict[str, TargetSpec] = self._load_targets()

    def _load_targets(self) -> dict[str, TargetSpec]:
        raw = load_manifest("targets.json")
        result: dict[str, TargetSpec] = {}
        for tid, data in raw.get("targets", {}).items():
            backend = str(data.get("backend", "none"))
            result[tid] = TargetSpec(
                id=tid,
                name=str(data.get("name", tid)),
                description=str(data.get("description", "")),
                platforms=list(data.get("platforms", [])),
                backend=backend,
                supported_backends=list(data.get("supportedBackends", [backend])),
                depends_on=list(data.get("dependsOn", [])),
                toolchains=list(data.get("toolchains", [])),
                backend_toolchains=dict(data.get("backendToolchains", {})),
                source_dir=str(data.get("sourceDir", ".")),
                build_dir=str(data.get("buildDir", "")),
                outputs=list(data.get("outputs", [])),
                raw=dict(data),
            )
        return result

    def list_targets(self, include_unsupported: bool = True) -> list[TargetSpec]:
        specs = list(self.targets.values())
        if include_unsupported:
            return specs
        return [s for s in specs if s.supports_platform(self.platform)]

    def resolve_order(self, requested: list[str]) -> list[TargetSpec]:
        """Expand 'all' and return targets in topological dependency order."""
        if not requested or "all" in requested:
            seeds = [s.id for s in self.list_targets(include_unsupported=False)]
        else:
            seeds = []
            for tid in requested:
                if tid not in self.targets:
                    known = ", ".join(["all", *self.targets.keys()])
                    raise KeyError(f"Unknown target '{tid}'. Available: {known}")
                spec = self.targets[tid]
                if not spec.supports_platform(self.platform):
                    raise ValueError(
                        f"Target '{tid}' is not supported on '{self.platform}' "
                        f"(supported: {', '.join(spec.platforms)})."
                    )
                seeds.append(tid)

        ordered: list[TargetSpec] = []
        visiting: set[str] = set()
        visited: set[str] = set()

        def visit(tid: str) -> None:
            if tid in visited:
                return
            if tid in visiting:
                raise ValueError(f"Circular target dependency detected: {tid}")
            visiting.add(tid)
            spec = self.targets[tid]
            for dep in spec.depends_on:
                if dep in self.targets and self.targets[dep].supports_platform(self.platform):
                    visit(dep)
            visiting.remove(tid)
            visited.add(tid)
            ordered.append(spec)

        for tid in seeds:
            visit(tid)
        return ordered

    def required_toolchains_for(
        self,
        specs: list[TargetSpec],
        backend_override: str | None = None,
    ) -> list[str]:
        """Collect unique toolchain IDs required only by the given target set."""
        needed: list[str] = []
        for spec in specs:
            eff = spec.effective_backend(
                backend_override if backend_override in spec.supported_backends else None
            )
            for tid in spec.required_toolchains(eff):
                if tid in self.toolchains.specs and self.toolchains.specs[tid].supports_platform(self.platform):
                    if tid not in needed:
                        needed.append(tid)
        return needed

    def build_targets(
        self,
        requested: list[str],
        ui: TerminalUI,
        build_config: str | None = None,
        backend_override: str | None = None,
        dry_run: bool = False,
    ) -> list[BuildResult]:
        """Resolve dependencies, check only required toolchains, and invoke backends."""
        started = time.monotonic()
        ordered = self.resolve_order(requested)
        cfg_name = build_config or self.config.build_config

        ui.section(ui.t("build_plan_section"))
        chain = (" " + ui.muted("→" if ui.unicode else "->") + " ").join(
            ui.cyan(s.id) for s in ordered
        )
        ui.info(ui.t("build_order", order=chain))

        needed_tools = self.required_toolchains_for(ordered, backend_override=backend_override)
        tool_paths: dict[str, Path] = {}
        if needed_tools:
            ui.section(ui.t("build_toolchains_section"))
            for tid in needed_tools:
                insp = self.toolchains.resolve_interactive(tid, ui)
                if insp.active:
                    tool_paths[tid] = insp.active.path
                    src = ui.t(
                        "tc_source_managed" if insp.active.source == "managed" else "tc_source_system"
                    )
                    ver = insp.active.version or ui.t("tc_ver_unknown")
                    ui.ok(
                        f"{ui.bold(insp.spec.name)} {ui.green_bright(ver)} "
                        f"{ui.muted(f'[{src}]')} {ui.muted(str(insp.active.path))}"
                    )
                else:
                    ui.warn(ui.t("build_tc_missing_warn", name=insp.spec.name))

        env = self.toolchains.build_tool_env(needed_tools)
        results: list[BuildResult] = []

        ui.section(ui.t("build_exec_section", config=cfg_name))
        for spec in ordered:
            override = (
                backend_override
                if backend_override and backend_override != "auto" and backend_override in spec.supported_backends
                else None
            )
            backend_name = spec.effective_backend(override)
            backend = get_backend(backend_name)
            ctx = BuildContext(
                repo_root=self.config.repo_root,
                target_id=spec.id,
                target_spec=spec.raw,
                build_config=cfg_name,
                env=env,
                tool_paths=tool_paths,
                dry_run=dry_run,
            )
            res = backend.build(ctx)
            results.append(res)

            if res.status == "skipped":
                ui.info(ui.t("build_skip_msg", target=ui.cyan(spec.id)))
            else:
                mode_label = "dry-run" if dry_run else ui.t("build_mode_scaffold")
                ui.stub(
                    ui.t(
                        "build_stub_msg",
                        target=ui.bold(spec.id),
                        backend=ui.amber(backend_name),
                        mode=mode_label,
                    )
                )
                if res.cwd:
                    print(f"           {ui.muted('cwd:')} {ui.muted(str(res.cwd))}")
                for cmd in res.commands:
                    print(f"           {ui.muted('cmd:')} {ui.cyan(format_command(cmd))}")

        elapsed = time.monotonic() - started
        ok_n = sum(1 for r in results if r.status == "ok")
        stub_n = sum(1 for r in results if r.status == "stub")
        skip_n = sum(1 for r in results if r.status == "skipped")
        fail_n = sum(1 for r in results if r.status == "failed")
        print()
        ui.info(
            ui.t(
                "build_summary",
                ok=ok_n,
                stub=stub_n,
                skipped=skip_n,
                failed=fail_n,
                elapsed=elapsed,
            )
        )
        return results


def format_command(cmd: list[str]) -> str:
    """Format an argv list cleanly for terminal display."""
    return " ".join(shlex.quote(arg) for arg in cmd)
