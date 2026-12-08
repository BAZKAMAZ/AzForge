"""Rich terminal UI, ANSI styling, ProgressBar, Spinner, and arrow-key prompts (pure stdlib)."""

from __future__ import annotations

import os
import re
import sys
import threading
import time
from dataclasses import dataclass, field
from typing import Sequence

from .i18n import DEFAULT_LANGUAGE, Translator

_ANSI_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
_SMOOTH_BLOCKS = (" ", "▏", "▎", "▍", "▌", "▋", "▊", "▉", "█")
_SPINNER_FRAMES = ("⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏")
_SPINNER_ASCII = ("|", "/", "-", "\\")


def strip_ansi(text: str) -> str:
    """Remove ANSI escape sequences from text."""
    return _ANSI_RE.sub("", text)


def visible_len(text: str) -> int:
    """Return printable character length ignoring ANSI escape sequences."""
    return len(strip_ansi(text))


def pad_visible(text: str, width: int, align: str = "left") -> str:
    """Pad a possibly ANSI-colored string to exact visible column width."""
    gap = max(0, width - visible_len(text))
    if align == "right":
        return (" " * gap) + text
    if align == "center":
        left = gap // 2
        return (" " * left) + text + (" " * (gap - left))
    return text + (" " * gap)


def _enable_windows_vt() -> bool:
    """Enable ANSI Virtual Terminal Processing on Windows consoles via WinAPI."""
    if os.name != "nt":
        return True
    try:
        import ctypes

        kernel32 = ctypes.windll.kernel32
        handle = kernel32.GetStdHandle(-11)  # STD_OUTPUT_HANDLE
        if handle in (0, -1):
            return False
        mode = ctypes.c_uint32()
        if not kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
            return False
        enable_vt = 0x0004
        if not (mode.value & enable_vt):
            if not kernel32.SetConsoleMode(handle, mode.value | enable_vt):
                return False
        return True
    except Exception:
        return False


def _supports_color(no_color: bool = False, force_color: bool = False) -> bool:
    if no_color or os.environ.get("NO_COLOR"):
        return False
    if force_color or os.environ.get("FORCE_COLOR"):
        _enable_windows_vt()
        return True
    if not sys.stdout.isatty():
        return False
    if os.name == "nt":
        if _enable_windows_vt():
            return True
        return bool(
            os.environ.get("WT_SESSION")
            or os.environ.get("TERM_PROGRAM")
            or os.environ.get("ANSICON")
            or os.environ.get("TERM")
        )
    return True


def _supports_unicode() -> bool:
    enc = (getattr(sys.stdout, "encoding", None) or "").lower()
    return "utf" in enc


def configure_stdio() -> None:
    """Ensure UTF-8 output and Windows VT processing where supported."""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if callable(reconfigure):
            try:
                reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass
    if os.name == "nt":
        _enable_windows_vt()


def format_transfer_pair(done_bytes: int, total_bytes: int) -> str:
    """Format transferred / total bytes in consistent units (e.g. 124.8 / 3212.0 MB)."""
    ref = max(done_bytes, total_bytes, 1)
    if ref >= 1024 * 1024:
        unit = "MB"
        scale = 1024.0 * 1024.0
    elif ref >= 1024:
        unit = "KB"
        scale = 1024.0
    else:
        return f"{int(done_bytes)} / {int(total_bytes)} B"
    return f"{done_bytes / scale:.1f} / {total_bytes / scale:.1f} {unit}"


def format_speed(bytes_per_sec: float) -> str:
    """Format throughput as B/s, KB/s, or MB/s."""
    if bytes_per_sec <= 0:
        return "0.0 MB/s"
    if bytes_per_sec >= 1024 * 1024:
        return f"{bytes_per_sec / (1024 * 1024):.1f} MB/s"
    if bytes_per_sec >= 1024:
        return f"{bytes_per_sec / 1024:.1f} KB/s"
    return f"{bytes_per_sec:.0f} B/s"


def format_eta(seconds: float) -> str:
    """Format remaining seconds as MM:SS or HH:MM:SS."""
    if seconds < 0 or seconds > 86400:
        return "--:--"
    secs = int(round(seconds))
    mins, rem = divmod(secs, 60)
    hours, mins = divmod(mins, 60)
    if hours:
        return f"{hours:02d}:{mins:02d}:{rem:02d}"
    return f"{mins:02d}:{rem:02d}"


class ProgressBar:
    """Reusable download/transfer progress bar with %, MB/MB, speed, ETA, and green checkmark finish."""

    def __init__(
        self,
        ui: "TerminalUI",
        label: str,
        total_bytes: int,
        bar_width: int = 24,
    ) -> None:
        self.ui = ui
        self.label = label
        self.total_bytes = max(1, int(total_bytes))
        self.done_bytes = 0
        self.bar_width = bar_width
        self.started_at = time.monotonic()
        self._last_time = self.started_at
        self._last_bytes = 0
        self._ema_speed = 0.0
        self._last_render_len = 0
        self._finished = False
        self._is_tty = sys.stdout.isatty() and ui.interactive

    def _build_bar(self, ratio: float, done_state: bool = False) -> str:
        ratio = max(0.0, min(1.0, ratio))
        if not self.ui.unicode:
            filled = int(round(ratio * self.bar_width))
            bar = ("#" * filled) + ("-" * (self.bar_width - filled))
            return f"[{bar}]"

        exact = ratio * self.bar_width
        full_cells = int(exact)
        frac_idx = int((exact - full_cells) * 8)
        if full_cells >= self.bar_width:
            filled_str = "█" * self.bar_width
            empty_str = ""
        else:
            partial = _SMOOTH_BLOCKS[frac_idx] if frac_idx > 0 else ""
            empty_count = self.bar_width - full_cells - (1 if partial else 0)
            filled_str = ("█" * full_cells) + partial
            empty_str = "░" * max(0, empty_count)

        if done_state:
            return f"[{filled_str}{empty_str}]"
        return (
            self.ui.muted("[")
            + self.ui.cyan(filled_str)
            + self.ui.muted(empty_str + "]")
        )

    def render_line(
        self,
        done_bytes: int | None = None,
        speed_bps: float | None = None,
        state: str = "active",  # "active" | "done" | "failed"
        error_reason: str = "",
        elapsed: float | None = None,
    ) -> str:
        """Render a single formatted progress line (pure, easy to test)."""
        cur = self.done_bytes if done_bytes is None else max(0, min(done_bytes, self.total_bytes))
        ratio = cur / self.total_bytes
        pct = ratio * 100.0
        speed = self._ema_speed if speed_bps is None else speed_bps
        spent = (time.monotonic() - self.started_at) if elapsed is None else elapsed
        transfer = format_transfer_pair(cur, self.total_bytes)
        speed_txt = format_speed(speed)
        if len(self.label) > 22:
            ell = "…" if self.ui.unicode else "~"
            label_col = self.label[:21] + ell
        else:
            label_col = self.label.ljust(22)

        if state == "done":
            icon = "✓" if self.ui.unicode else "OK"
            bar = self._build_bar(1.0, done_state=True)
            tail = self.ui.t("progress_done", elapsed=spent)
            raw = f"  {icon} {label_col} {bar} 100.0%  {transfer:<19} {speed_txt:<10} {tail}"
            return self.ui.green_bright(raw)

        if state == "failed":
            icon = "✗" if self.ui.unicode else "ERR"
            bar = self._build_bar(ratio, done_state=True)
            tail = self.ui.t("progress_failed", reason=error_reason or "error")
            raw = f"  {icon} {label_col} {bar} {pct:5.1f}%  {transfer:<19} {tail}"
            return self.ui.red(raw)

        icon = self.ui.cyan("⬇" if self.ui.unicode else "v")
        bar = self._build_bar(ratio, done_state=False)
        eta_sec = ((self.total_bytes - cur) / speed) if speed > 0 else -1.0
        eta_txt = self.ui.t("progress_eta", eta=format_eta(eta_sec))
        return (
            f"  {icon} {self.ui.bold(label_col)} {bar} "
            f"{self.ui.amber(f'{pct:5.1f}%')}  "
            f"{self.ui.white(f'{transfer:<19}')} "
            f"{self.ui.cyan(f'{speed_txt:<10}')} "
            f"{self.ui.muted(eta_txt)}"
        )

    def _write_inline(self, line: str, final: bool = False) -> None:
        vis = visible_len(line)
        pad = " " * max(0, self._last_render_len - vis)
        self._last_render_len = 0 if final else vis
        end = "\n" if final else ""
        sys.stdout.write("\r" + line + pad + end)
        sys.stdout.flush()

    def update(self, done_bytes: int, speed_bps: float | None = None) -> None:
        """Update transferred byte count and redraw progress bar."""
        now = time.monotonic()
        self.done_bytes = max(0, min(int(done_bytes), self.total_bytes))
        dt = max(1e-4, now - self._last_time)
        delta = max(0, self.done_bytes - self._last_bytes)
        if speed_bps is not None:
            self._ema_speed = speed_bps
        elif delta > 0:
            inst = delta / dt
            self._ema_speed = inst if self._ema_speed <= 0 else (0.3 * inst + 0.7 * self._ema_speed)
        self._last_time = now
        self._last_bytes = self.done_bytes

        if self._is_tty:
            self._write_inline(self.render_line(state="active"), final=False)

    def finish(self, speed_bps: float | None = None) -> None:
        """Complete the bar at 100%, turning the whole line green with a checkmark."""
        if self._finished:
            return
        self._finished = True
        self.done_bytes = self.total_bytes
        elapsed = max(0.01, time.monotonic() - self.started_at)
        avg_speed = (
            speed_bps
            if speed_bps is not None
            else (self._ema_speed if self._ema_speed > 0 else self.total_bytes / elapsed)
        )
        line = self.render_line(
            done_bytes=self.total_bytes,
            speed_bps=avg_speed,
            state="done",
            elapsed=elapsed,
        )
        if self._is_tty:
            self._write_inline(line, final=True)
        else:
            print(line)

    def fail(self, reason: str) -> None:
        """Mark the bar as failed in red with an error icon."""
        if self._finished:
            return
        self._finished = True
        line = self.render_line(state="failed", error_reason=reason)
        if self._is_tty:
            self._write_inline(line, final=True)
        else:
            print(line)


class Spinner:
    """Lightweight braille spinner context manager for indeterminate tasks."""

    def __init__(self, ui: "TerminalUI", label: str) -> None:
        self.ui = ui
        self.label = label
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._started = 0.0
        self._is_tty = sys.stdout.isatty() and ui.interactive

    def _run(self) -> None:
        frames = _SPINNER_FRAMES if self.ui.unicode else _SPINNER_ASCII
        idx = 0
        while not self._stop.is_set():
            frame = self.ui.amber(frames[idx % len(frames)])
            sys.stdout.write(f"\r  {frame} {self.label}")
            sys.stdout.flush()
            idx += 1
            self._stop.wait(0.08)

    def __enter__(self) -> "Spinner":
        self._started = time.monotonic()
        if self._is_tty:
            self._thread = threading.Thread(target=self._run, daemon=True)
            self._thread.start()
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=0.3)
        elapsed = time.monotonic() - self._started
        if exc_type is None:
            icon = "✓" if self.ui.unicode else "OK"
            line = self.ui.green_bright(f"  {icon} {self.label} ({elapsed:.1f}s)")
        else:
            icon = "✗" if self.ui.unicode else "ERR"
            line = self.ui.red(f"  {icon} {self.label}: {exc}")
        if self._is_tty:
            sys.stdout.write("\r" + line + " " * 12 + "\n")
            sys.stdout.flush()
        else:
            print(line)


@dataclass
class TerminalUI:
    """Handles Forge-styled colors, panels, tables, progress bars, and arrow-key menus."""

    interactive: bool = True
    assume_yes: bool = False
    prefer_mode: str | None = None  # "managed" | "system" | None
    no_color: bool = False
    force_color: bool = False
    lang: str = DEFAULT_LANGUAGE
    translator: Translator = field(init=False)

    def __post_init__(self) -> None:
        self.translator = Translator(self.lang)
        self._color = _supports_color(self.no_color, force_color=self.force_color)
        self.unicode = _supports_unicode()
        if not sys.stdin.isatty():
            self.interactive = False

    def set_language(self, lang: str) -> None:
        self.lang = lang
        self.translator.set_language(lang)

    def t(self, key: str, **kwargs) -> str:
        return self.translator.t(key, **kwargs)

    def pick(self, raw: dict, field_name: str) -> str:
        return self.translator.pick_localized(raw, field_name)

    # --- Color primitives (AzForge warm amber + crisp slate/cyan palette) ---

    def _c(self, code: str, text: str) -> str:
        if not self._color:
            return text
        return f"\033[{code}m{text}\033[0m"

    def bold(self, text: str) -> str:
        return self._c("1", text)

    def white(self, text: str) -> str:
        return self._c("97", text)

    def muted(self, text: str) -> str:
        return self._c("90", text)

    def dim(self, text: str) -> str:
        return self._c("2", text)

    def amber(self, text: str) -> str:
        return self._c("38;5;214", text)

    def cyan(self, text: str) -> str:
        return self._c("96", text)

    def green(self, text: str) -> str:
        return self._c("32", text)

    def green_bright(self, text: str) -> str:
        return self._c("92", text)

    def yellow(self, text: str) -> str:
        return self._c("93", text)

    def red(self, text: str) -> str:
        return self._c("91", text)

    def magenta(self, text: str) -> str:
        return self._c("95", text)

    def badge(self, kind: str) -> str:
        if self.unicode:
            mapping = {
                "ok": self.green_bright("✓ OK  "),
                "warn": self.yellow("⚠ WARN"),
                "miss": self.red("✗ MISS"),
                "stub": self.cyan("◌ STUB"),
                "info": self.cyan("● INFO"),
                "skip": self.muted("→ SKIP"),
            }
        else:
            mapping = {
                "ok": self.green_bright("[OK]  "),
                "warn": self.yellow("[WARN]"),
                "miss": self.red("[MISS]"),
                "stub": self.cyan("[STUB]"),
                "info": self.cyan("[INFO]"),
                "skip": self.muted("[SKIP]"),
            }
        return mapping.get(kind, f"[{kind.upper()}]".ljust(6))

    def status_pill(self, status: str) -> str:
        key = status.lower()
        if key == "ok":
            return self.green_bright("✓ OK" if self.unicode else "OK")
        if key in ("outdated", "warn"):
            return self.yellow("⚠ OUTDATED" if self.unicode else "OUTDATED")
        if key in ("missing", "miss"):
            return self.red("✗ MISSING" if self.unicode else "MISSING")
        return self.muted(status.upper())

    def clear(self) -> None:
        """Clear terminal viewport and scrollback when running interactively on a TTY."""
        if not self.interactive or not sys.stdout.isatty():
            return
        if self._color:
            sys.stdout.write("\033[2J\033[3J\033[H")
            sys.stdout.flush()
        else:
            os.system("cls" if os.name == "nt" else "clear")

    def banner(
        self,
        title: str,
        subtitle: str = "",
        pills: Sequence[str] = (),
    ) -> None:
        tl, tr, bl, br, hz, vt = (
            ("╭", "╮", "╰", "╯", "─", "│") if self.unicode else ("+", "+", "+", "+", "-", "|")
        )
        pill_line = "  ".join(self.muted("[") + self.cyan(p) + self.muted("]") for p in pills) if pills else ""
        lines = [self.amber("◆ ") + self.bold(self.white(title)) if self.unicode else "* " + self.bold(self.white(title))]
        if subtitle:
            lines.append("  " + self.muted(subtitle))
        if pill_line:
            lines.append("  " + pill_line)

        inner_w = max(58, *(visible_len(line) for line in lines))
        print(self.amber(tl + (hz * (inner_w + 2)) + tr))
        for line in lines:
            print(self.amber(vt) + " " + pad_visible(line, inner_w) + " " + self.amber(vt))
        print(self.amber(bl + (hz * (inner_w + 2)) + br))

    def panel(
        self,
        title: str,
        body_lines: Sequence[str],
        tone: str = "amber",
    ) -> None:
        """Render a framed callout card for prompts and important summaries."""
        tl, tr, bl, br, hz, vt = (
            ("╭", "╮", "╰", "╯", "─", "│") if self.unicode else ("+", "+", "+", "+", "-", "|")
        )
        border_fn = {
            "amber": self.amber,
            "cyan": self.cyan,
            "green": self.green_bright,
            "yellow": self.yellow,
            "red": self.red,
        }.get(tone, self.amber)

        content_w = max(48, visible_len(title) + 4, *(visible_len(line) for line in body_lines))
        header_fill = max(1, content_w - visible_len(title) - 1)
        print()
        print(border_fn(f"{tl}{hz} ") + self.bold(self.white(title)) + border_fn(f" {hz * header_fill}{tr}"))
        for line in body_lines:
            print(border_fn(vt) + " " + pad_visible(line, content_w) + " " + border_fn(vt))
        print(border_fn(bl + (hz * (content_w + 2)) + br))

    def section(self, title: str) -> None:
        arrow = "▸" if self.unicode else ">"
        rule = "─" if self.unicode else "-"
        bar_len = max(6, 56 - visible_len(title))
        print()
        print(f"{self.amber(arrow)} {self.bold(self.white(title))} {self.muted(rule * bar_len)}")

    def kv_list(self, pairs: Sequence[tuple[str, str]]) -> None:
        if not pairs:
            return
        key_w = max(visible_len(k) for k, _ in pairs)
        for key, val in pairs:
            print(f"  {self.muted(pad_visible(key, key_w))}  {val}")

    def info(self, msg: str) -> None:
        print(f"  {self.badge('info')}  {msg}")

    def ok(self, msg: str) -> None:
        print(f"  {self.badge('ok')}  {msg}")

    def warn(self, msg: str) -> None:
        print(f"  {self.badge('warn')}  {msg}")

    def error(self, msg: str) -> None:
        print(f"  {self.badge('miss')}  {msg}")

    def stub(self, msg: str) -> None:
        print(f"  {self.badge('stub')}  {msg}")

    def table(
        self,
        headers: Sequence[str],
        rows: Sequence[Sequence[str]],
        alignments: Sequence[str] | None = None,
    ) -> None:
        """Render an ANSI-aware styled table."""
        aligns = list(alignments) if alignments else ["left"] * len(headers)
        widths = [visible_len(h) for h in headers]
        for row in rows:
            for idx, cell in enumerate(row):
                widths[idx] = max(widths[idx], visible_len(cell))

        sep_char = "─" if self.unicode else "-"
        header_cells = [
            self.bold(self.amber(pad_visible(h, widths[i], aligns[i])))
            for i, h in enumerate(headers)
        ]
        sep_cells = [self.muted(sep_char * widths[i]) for i in range(len(headers))]
        print("  " + "  ".join(header_cells))
        print("  " + "  ".join(sep_cells))
        for row in rows:
            formatted = [
                pad_visible(cell, widths[i], aligns[i])
                for i, cell in enumerate(row)
            ]
            print("  " + "  ".join(formatted))

    def progress_bar(self, label: str, total_bytes: int, bar_width: int = 24) -> ProgressBar:
        return ProgressBar(self, label=label, total_bytes=total_bytes, bar_width=bar_width)

    def spinner(self, label: str) -> Spinner:
        return Spinner(self, label=label)

    # --- Interactive arrow-key + numeric selector ---

    def _read_key(self) -> str | None:
        """Read a single logical key ('UP', 'DOWN', 'ENTER', 'ESC', char) on TTY."""
        if os.name == "nt":
            import msvcrt

            ch = msvcrt.getwch()
            if ch in ("\x00", "\xe0"):
                code = msvcrt.getwch()
                if code == "H":
                    return "UP"
                if code == "P":
                    return "DOWN"
                return ""
            if ch in ("\r", "\n"):
                return "ENTER"
            if ch == "\x1b":
                return "ESC"
            if ch == "\x03":
                raise KeyboardInterrupt
            return ch

        import termios
        import tty

        fd = sys.stdin.fileno()
        old_settings = termios.tcgetattr(fd)
        try:
            tty.setraw(fd)
            ch = sys.stdin.read(1)
            if ch == "\x1b":
                nxt = sys.stdin.read(1)
                if nxt == "[":
                    code = sys.stdin.read(1)
                    if code == "A":
                        return "UP"
                    if code == "B":
                        return "DOWN"
                return "ESC"
            if ch in ("\r", "\n"):
                return "ENTER"
            if ch == "\x03":
                raise KeyboardInterrupt
            return ch
        finally:
            termios.tcsetattr(fd, termios.TCSADRAIN, old_settings)

    def _choose_arrow_mode(
        self,
        prompt: str,
        options: Sequence[tuple[str, str]],
        default_index: int,
        allow_back: bool,
    ) -> str | None:
        items: list[tuple[str | None, str]] = list(options)
        if allow_back:
            items.append((None, self.t("back")))
        selected = min(default_index, len(items) - 1)
        ptr = "❯" if self.unicode else ">"

        print()
        for line in prompt.splitlines():
            print("  " + self.bold(self.white(line)))
        print("  " + self.muted(self.t("choice_hint_arrows")))
        print()

        total_lines = len(items)
        rendered = False

        def draw() -> None:
            nonlocal rendered
            if rendered:
                sys.stdout.write(f"\033[{total_lines}A")
            for idx, (key, label) in enumerate(items):
                num_str = "0" if key is None else str(idx + 1)
                if idx == selected:
                    prefix = self.amber(f"  {ptr} {num_str}.")
                    text = self.bold(self.white(label))
                else:
                    prefix = self.muted(f"    {num_str}.")
                    text = self.muted(label) if key is None else label
                sys.stdout.write("\r\033[2K" + f"{prefix} {text}\n")
            sys.stdout.flush()
            rendered = True

        # Hide cursor while navigating if VT color is active.
        if self._color:
            sys.stdout.write("\033[?25l")
            sys.stdout.flush()
        try:
            draw()
            while True:
                key = self._read_key()
                if key in ("UP", "k", "K"):
                    selected = (selected - 1) % total_lines
                    draw()
                elif key in ("DOWN", "j", "J"):
                    selected = (selected + 1) % total_lines
                    draw()
                elif key == "ENTER":
                    return items[selected][0]
                elif key in ("ESC", "q", "Q") and allow_back:
                    return None
                elif key == "0" and allow_back:
                    return None
                elif key and key.isdigit():
                    num = int(key)
                    if 1 <= num <= len(options):
                        selected = num - 1
                        draw()
                        return options[num - 1][0]
        finally:
            if self._color:
                sys.stdout.write("\033[?25h")
                sys.stdout.flush()

    def choose_option(
        self,
        prompt: str,
        options: Sequence[tuple[str, str]],
        default_index: int = 0,
        allow_back: bool = False,
    ) -> str | None:
        """Display an interactive selector (arrow keys on TTY, numbered fallback otherwise)."""
        if not self.interactive or self.assume_yes:
            chosen_key, chosen_label = options[default_index]
            self.info(self.t("auto_choice", label=chosen_label))
            return chosen_key

        if self._color and sys.stdin.isatty() and sys.stdout.isatty() and len(options) <= 9:
            try:
                return self._choose_arrow_mode(prompt, options, default_index, allow_back)
            except KeyboardInterrupt:
                print()
                return None
            except Exception:
                pass

        print()
        for line in prompt.splitlines():
            print("  " + self.bold(self.white(line)))
        for idx, (_, label) in enumerate(options, start=1):
            marker = self.amber("*" if not self.unicode else "❯") if (idx - 1) == default_index else " "
            print(f"  {marker} {idx}. {label}")
        if allow_back:
            print(f"    0. {self.t('back')}")

        while True:
            default_num = default_index + 1
            try:
                raw = input(f"\n  {self.t('choice_prompt', default=default_num)}: ").strip()
            except (EOFError, KeyboardInterrupt):
                print()
                return None
            if not raw:
                return options[default_index][0]
            if allow_back and raw in ("0", "q", "Q"):
                return None
            if raw.isdigit():
                num = int(raw)
                if 1 <= num <= len(options):
                    return options[num - 1][0]
            msg_key = "choice_invalid_back" if allow_back else "choice_invalid"
            print("  " + self.yellow(self.t(msg_key, max=len(options))))

    def confirm(self, prompt: str, default: bool = True) -> bool:
        """Ask a yes/no confirmation question."""
        if not self.interactive or self.assume_yes:
            return default
        suffix = "[Y/n]" if default else "[y/N]"
        while True:
            try:
                raw = input(f"  {prompt} {self.muted(suffix)}: ").strip().lower()
            except (EOFError, KeyboardInterrupt):
                print()
                return False
            if not raw:
                return default
            if raw in ("y", "yes", "д", "да", "1"):
                return True
            if raw in ("n", "no", "н", "нет", "0"):
                return False
            print("  " + self.yellow(self.t("confirm_invalid")))

    def prompt_text(self, prompt: str, default: str = "") -> str:
        """Prompt for a free-form string value."""
        if not self.interactive:
            return default
        suffix = f" [{default}]" if default else ""
        try:
            raw = input(f"  {prompt}{self.muted(suffix)}: ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            return default
        return raw if raw else default

    def pause(self, message: str | None = None) -> None:
        if not self.interactive:
            return
        text = message or self.t("press_enter")
        try:
            input(f"\n  {self.muted(text)}")
        except (EOFError, KeyboardInterrupt):
            print()
