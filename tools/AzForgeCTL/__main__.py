#!/usr/bin/env python3
"""Entry point supporting both `python -m tools.AzForgeCTL` and direct script execution."""

from __future__ import annotations

import sys
from pathlib import Path


def _bootstrap_package() -> None:
    if __package__:
        return
    tools_dir = Path(__file__).resolve().parent.parent
    if str(tools_dir) not in sys.path:
        sys.path.insert(0, str(tools_dir))


_bootstrap_package()

if __package__:
    from .cli import main
else:
    from AzForgeCTL.cli import main  # type: ignore[import-not-found]


if __name__ == "__main__":
    raise SystemExit(main())
