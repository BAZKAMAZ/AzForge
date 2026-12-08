"""Smoke tests for AzForgeCTL scaffold (pure stdlib unittest)."""

from __future__ import annotations

import hashlib
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

TOOLS_DIR = Path(__file__).resolve().parents[2]
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from AzForgeCTL.cli import main as cli_main  # noqa: E402
from AzForgeCTL.config import AzForgeConfig, ToolchainChoice, find_repo_root  # noqa: E402
from AzForgeCTL.doctor import collect_doctor_report  # noqa: E402
from AzForgeCTL.i18n import Translator  # noqa: E402
from AzForgeCTL.services import inspect_clean_entries  # noqa: E402
from AzForgeCTL.targets import TargetRegistry  # noqa: E402
from AzForgeCTL.toolchains import (  # noqa: E402
    ToolchainManager,
    parse_version,
    verify_sha256,
    version_meets_minimum,
)
from AzForgeCTL.ui import TerminalUI, pad_visible, strip_ansi, visible_len  # noqa: E402


class AzForgeCTLSmokeTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.home = Path(self._tmp.name) / ".bazkamaz"
        self.repo = find_repo_root()
        self.config = AzForgeConfig.load(repo_root=self.repo, home_dir=self.home)
        self.toolchains = ToolchainManager(self.config)
        self.registry = TargetRegistry(self.config, self.toolchains)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_config_defaults_to_english_and_roundtrips(self) -> None:
        self.home.mkdir(parents=True, exist_ok=True)
        (self.home / "config.json").write_text(
            json.dumps({"gamePath": "C:/Games/az_orginal", "language": "ru"}),
            encoding="utf-8",
        )
        cfg = AzForgeConfig.load(repo_root=self.repo, home_dir=self.home)
        # Default language must stay English unless explicitly configured in azforgectl.json.
        self.assertEqual(cfg.language, "en")
        self.assertEqual(cfg.game_path, "C:/Games/az_orginal")

        cfg.language = "ru"
        cfg.game_runner = "wine"
        cfg.site_port = 9001
        cfg.toolchain_choices["cmake"] = ToolchainChoice(
            mode="managed",
            path=str(self.home / "toolchains" / "cmake" / "bin"),
            version="3.31.6",
        )
        saved = cfg.save()
        self.assertTrue(saved.is_file())

        reloaded = AzForgeConfig.load(repo_root=self.repo, home_dir=self.home)
        self.assertEqual(reloaded.language, "ru")
        self.assertEqual(reloaded.game_runner, "wine")
        self.assertEqual(reloaded.site_port, 9001)
        self.assertEqual(reloaded.toolchain_choices["cmake"].mode, "managed")
        legacy = json.loads((self.home / "config.json").read_text(encoding="utf-8"))
        self.assertEqual(legacy, {"gamePath": "C:/Games/az_orginal", "language": "ru"})

    def test_version_helpers_and_sha256(self) -> None:
        self.assertGreater(parse_version("3.31.6"), parse_version("3.21.0"))
        self.assertTrue(version_meets_minimum("3.31.6", "3.21.0"))
        self.assertFalse(version_meets_minimum("3.20.9", "3.21.0"))

        sample = self.home / "sample.bin"
        self.home.mkdir(parents=True, exist_ok=True)
        payload = b"AzForgeCTL"
        sample.write_bytes(payload)
        digest = hashlib.sha256(payload).hexdigest()
        self.assertTrue(verify_sha256(sample, digest))
        self.assertFalse(verify_sha256(sample, "0" * 64))

    def test_progress_bar_format_and_green_finish(self) -> None:
        ui = TerminalUI(interactive=False, force_color=True, lang="en")
        total = 3212 * 1024 * 1024
        bar = ui.progress_bar("MSVC Build Tools", total_bytes=total)

        mid_line = bar.render_line(
            done_bytes=total // 2,
            speed_bps=64.5 * 1024 * 1024,
            state="active",
        )
        mid_plain = strip_ansi(mid_line)
        self.assertIn("50.0%", mid_plain)
        self.assertIn("1606.0 / 3212.0 MB", mid_plain)
        self.assertIn("64.5 MB/s", mid_plain)
        self.assertIn("ETA", mid_plain)

        done_line = bar.render_line(
            done_bytes=total,
            speed_bps=70.0 * 1024 * 1024,
            state="done",
            elapsed=45.2,
        )
        self.assertIn("\033[92m", done_line)  # Whole completed line is bright green
        done_plain = strip_ansi(done_line)
        self.assertIn("100.0%", done_plain)
        self.assertIn("3212.0 / 3212.0 MB", done_plain)
        self.assertIn("done (45.2s)", done_plain)
        self.assertTrue("✓" in done_plain or "OK" in done_plain)

    def test_ansi_alignment_and_i18n(self) -> None:
        ui = TerminalUI(interactive=False, force_color=True, lang="en")
        colored = ui.green_bright("OK")
        self.assertEqual(visible_len(colored), 2)
        padded = pad_visible(colored, 8)
        self.assertEqual(visible_len(padded), 8)

        tr_en = Translator("en")
        tr_ru = Translator("ru")
        self.assertIn("already installed", tr_en.t("tc_conflict_prompt", name="CMake", ver=" 3.30", path="/bin/cmake", rec=""))
        self.assertIn("уже установлено", tr_ru.t("tc_conflict_prompt", name="CMake", ver=" 3.30", path="/bin/cmake", rec=""))

    def test_target_dependency_order_and_selective_toolchains(self) -> None:
        wasm_order = self.registry.resolve_order(["wasm"])
        self.assertEqual([t.id for t in wasm_order], ["wasm"])
        wasm_tools = self.registry.required_toolchains_for(wasm_order)
        self.assertEqual(wasm_tools, ["python", "emsdk"])

        if self.registry.targets["core"].supports_platform():
            core_order = self.registry.resolve_order(["core"])
            cmake_tools = self.registry.required_toolchains_for(
                core_order, backend_override="cmake"
            )
            self.assertEqual(cmake_tools, ["cmake", "ninja"])

        if self.registry.targets["installer"].supports_platform():
            inst_order = self.registry.resolve_order(["installer"])
            self.assertEqual([t.id for t in inst_order], ["core", "sdk", "installer"])

    def test_doctor_and_clean_inspection(self) -> None:
        report = collect_doctor_report(self.config, self.toolchains)
        self.assertTrue(len(report.checks) >= 6)
        data = report.to_dict()
        self.assertIn("checks", data)
        self.assertIn("summary", data)

        entries = inspect_clean_entries(self.config, scope="all")
        self.assertTrue(any(e.scope == "build" for e in entries))
        self.assertTrue(any(e.scope == "toolchains" for e in entries))

    def test_non_interactive_build_and_cli_bilingual(self) -> None:
        ui = TerminalUI(interactive=False, assume_yes=True, prefer_mode="system", no_color=True)
        buf = io.StringIO()
        with redirect_stdout(buf):
            results = self.registry.build_targets(["site", "wasm"], ui=ui, dry_run=True)
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0].status, "skipped")
        self.assertEqual(results[1].status, "stub")

        # English JSON default (isolated from user's personal ~/.bazkamaz)
        with mock.patch.dict(os.environ, {"AZFORGE_HOME": str(self.home)}):
            buf_en = io.StringIO()
            with redirect_stdout(buf_en):
                rc = cli_main(["--non-interactive", "--no-color", "targets", "--json"])
            self.assertEqual(rc, 0)
            parsed_en = json.loads(buf_en.getvalue())
            core_en = next(item for item in parsed_en if item["id"] == "core")
            self.assertEqual(core_en["name"], "AzForge Core (DLL + Proxy + Packers)")

            # Russian override via --lang ru
            buf_ru = io.StringIO()
            with redirect_stdout(buf_ru):
                rc_ru = cli_main(["--lang", "ru", "--non-interactive", "--no-color", "targets", "--json"])
            self.assertEqual(rc_ru, 0)
            parsed_ru = json.loads(buf_ru.getvalue())
            core_ru = next(item for item in parsed_ru if item["id"] == "core")
            self.assertEqual(core_ru["name"], "Ядро AzForge (DLL + Proxy + Packers)")


if __name__ == "__main__":
    unittest.main()
