"""Build backend abstractions and registry for AzForgeCTL."""

from .base import BuildBackend, BuildContext, BuildResult
from .cmake import CMakeBackend
from .dotnet import DotNetBackend
from .emscripten import EmscriptenBackend
from .msbuild import MSBuildBackend
from .none import NoopBackend

_BACKENDS: dict[str, type[BuildBackend]] = {
    "msbuild": MSBuildBackend,
    "cmake": CMakeBackend,
    "emscripten": EmscriptenBackend,
    "dotnet": DotNetBackend,
    "none": NoopBackend,
}


def get_backend(name: str) -> BuildBackend:
    cls = _BACKENDS.get(name)
    if cls is None:
        raise KeyError(f"Unknown build backend: {name}")
    return cls()


__all__ = [
    "BuildBackend",
    "BuildContext",
    "BuildResult",
    "CMakeBackend",
    "DotNetBackend",
    "EmscriptenBackend",
    "MSBuildBackend",
    "NoopBackend",
    "get_backend",
]
