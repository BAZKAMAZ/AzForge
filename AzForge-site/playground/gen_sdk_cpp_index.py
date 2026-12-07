#!/usr/bin/env python3
"""
Generate AzForge-site/playground/sdk-cpp-index.js directly from sdk/include/*.h.

Extracts ONLY real C++ declarations inside `namespace Amod` (root functions,
sub-namespaces, public C++ classes/methods/fields, overloads, default arguments,
preceding header comments) and maps each wrapper body's `g_*->Method(` call to
the corresponding C ABI table key so ide-intellisense.js can show exact RU/EN
documentation from ../docs/js/desc-{ru|en}-*.js with ZERO invented symbols.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

PLAYGROUND_DIR = Path(__file__).resolve().parent
REPO_ROOT = PLAYGROUND_DIR.parents[1]
SDK_INCLUDE = REPO_ROOT / "sdk" / "include"
OUT_JS = PLAYGROUND_DIR / "sdk-cpp-index.js"

# Skip internal/private wiring namespaces or loader-attach helpers in user completions
SKIP_NAMESPACES = {"detail", "Detail", "internal", "Internal"}
SKIP_SUB_FNS = {"Attach", "g_self"}

# Map global C ABI table pointer variable names or headers -> C ABI struct names
HEADER_TABLE_MAP = {
    "ForgeApi.h": "AmodApi",
    "AzmApi.h": "AmodAzmApi",
    "BlockExpressionApi.h": "AmodBlockExpressionApi",
    "BonusesApi.h": "AmodBonusesApi",
    "BoxMenuApi.h": "AmodBoxMenuApi",
    "CameraApi.h": "AmodCameraApi",
    "ConfigApi.h": "AmodConfigApi",
    "ConsoleApi.h": "AmodConsoleApi",
    "CtrlsApi.h": "AmodCtrlsApi",
    "DatApi.h": "AmodDatApi",
    "DemoApi.h": "AmodDemoApi",
    "FilesApi.h": "AmodFilesApi",
    "HudApi.h": "AmodHudApi",
    "InputApi.h": "AmodInputApi",
    "InteropApi.h": "AmodInteropApi",
    "InventoryApi.h": "AmodInventoryApi",
    "LauncherApi.h": "AmodLauncherApi",
    "LevelEditorApi.h": "AmodLevelEditorApi",
    "MmdApi.h": "AmodMmdApi",
    "ModManagerApi.h": "AmodModManagerApi",
    "MonstersApi.h": "AmodMonstersApi",
    "ObjectsMenuApi.h": "AmodObjectsMenuApi",
    "ParticlesApi.h": "AmodParticlesApi",
    "PlayerApi.h": "AmodPlayerApi",
    "RenderApi.h": "AmodRenderApi",
    "SavApi.h": "AmodSavApi",
    "ShaderApi.h": "AmodShaderApi",
    "SoundApi.h": "AmodSoundApi",
    "SpriteFontApi.h": "AmodSpriteFontApi",
    "StageApi.h": "AmodStageApi",
    "TextureApi.h": "AmodTextureApi",
    "WorldApi.h": "AmodWorldApi",
}


def find_matching_brace(src: str, open_pos: int) -> int:
    depth = 0
    i = open_pos
    n = len(src)
    while i < n:
        c = src[i]
        if c == "/" and i + 1 < n and src[i + 1] == "/":
            nl = src.find("\n", i + 2)
            i = n if nl < 0 else nl + 1
            continue
        if c == "/" and i + 1 < n and src[i + 1] == "*":
            end = src.find("*/", i + 2)
            i = n if end < 0 else end + 2
            continue
        if c in ('"', "'"):
            q = c
            i += 1
            while i < n and src[i] != q:
                if src[i] == "\\":
                    i += 1
                i += 1
            i += 1
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def clean_ws(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def extract_leading_comment(text: str, pos: int) -> str:
    """Grab contiguous // or /* */ comment immediately above pos."""
    head = text[:pos].rstrip(" \t")
    lines = head.splitlines()
    if not lines:
        return ""
    # Drop trailing empty line only if right before declaration
    if lines and not lines[-1].strip():
        return ""
    collected: list[str] = []
    i = len(lines) - 1
    if lines[i].strip().endswith("*/"):
        block: list[str] = []
        while i >= 0:
            ln = lines[i].strip()
            block.append(ln)
            if "/*" in ln:
                break
            i -= 1
        raw = " ".join(reversed(block))
        raw = re.sub(r"^/\*+\s*|\s*\*+/$", "", raw)
        raw = re.sub(r"\s*\*\s*", " ", raw)
        return clean_ws(raw)
    while i >= 0 and lines[i].strip().startswith("//"):
        ln = re.sub(r"^//+\s*", "", lines[i].strip())
        if ln and not set(ln) <= {"-", "=", "*"}:
            collected.append(ln)
        i -= 1
    return clean_ws(" ".join(reversed(collected)))


def split_params(params_raw: str) -> list[str]:
    s = clean_ws(params_raw)
    if not s or s == "void":
        return []
    parts: list[str] = []
    cur: list[str] = []
    depth = 0
    in_str = ""
    i = 0
    while i < len(s):
        c = s[i]
        if in_str:
            cur.append(c)
            if c == "\\" and i + 1 < len(s):
                i += 1
                cur.append(s[i])
            elif c == in_str:
                in_str = ""
            i += 1
            continue
        if c in ('"', "'"):
            in_str = c
            cur.append(c)
        elif c in "([{<":
            depth += 1
            cur.append(c)
        elif c in ")]}>":
            depth = max(0, depth - 1)
            cur.append(c)
        elif c == "," and depth == 0:
            p = clean_ws("".join(cur))
            if p:
                parts.append(p)
            cur = []
        else:
            cur.append(c)
        i += 1
    last = clean_ws("".join(cur))
    if last:
        parts.append(last)
    return parts


def parse_param(p: str) -> dict:
    if p == "...":
        return {"t": "...", "n": ""}
    default = ""
    # Split top-level '='
    depth = 0
    eq = -1
    for i, c in enumerate(p):
        if c in "([{<":
            depth += 1
        elif c in ")]}>":
            depth = max(0, depth - 1)
        elif c == "=" and depth == 0:
            eq = i
            break
    core = clean_ws(p[:eq]) if eq >= 0 else p
    if eq >= 0:
        default = clean_ws(p[eq + 1:])
    # Function pointer param: ret (__cdecl* name)(args)
    fp_m = re.search(r"\(\s*(?:__cdecl\s*)?\*\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)\s*\(", core)
    if fp_m:
        d = {"t": core, "n": fp_m.group(1)}
        if default:
            d["d"] = default
        return d
    # Array suffix: float out[3]
    arr_m = re.match(r"^(.*\S)\s+([A-Za-z_][A-Za-z0-9_]*)(\[[^\]]*\])$", core)
    if arr_m:
        d = {"t": clean_ws(arr_m.group(1)) + arr_m.group(3), "n": arr_m.group(2)}
        if default:
            d["d"] = default
        return d
    # Regular param: Type name / Type* name / const Type& name
    m = re.match(r"^(.*?[\s\*&])([A-Za-z_][A-Za-z0-9_]*)$", core)
    if m and m.group(2) not in ("const", "volatile", "unsigned", "signed", "int", "long", "short", "char", "float", "double", "bool", "void"):
        d = {"t": clean_ws(m.group(1)), "n": m.group(2)}
        if default:
            d["d"] = default
        return d
    d = {"t": core, "n": ""}
    if default:
        d["d"] = default
    return d


def infer_doc_key(body: str, table_name: str, fn_name: str) -> str:
    if not table_name:
        return ""
    # Find calls like g_menu->FindItem( or g_api->Log( or g_bonuses->AddTakeHandler(
    calls = re.findall(r"\bg_[a-zA-Z0-9_]+\s*->\s*([A-Z][A-Za-z0-9_]*)\s*\(", body)
    if calls:
        # Prefer exact match if present, else first table method called
        for c in calls:
            if c == fn_name:
                return f"{table_name}.{c}"
        return f"{table_name}.{calls[0]}"
    return ""


def strip_comments_preserve_len(s: str) -> str:
    out = list(s)
    i = 0
    n = len(s)
    while i < n:
        c = s[i]
        if c == "/" and i + 1 < n and s[i + 1] == "/":
            while i < n and s[i] != "\n":
                out[i] = " "
                i += 1
            continue
        if c == "/" and i + 1 < n and s[i + 1] == "*":
            out[i] = out[i + 1] = " "
            i += 2
            while i + 1 < n and not (s[i] == "*" and s[i + 1] == "/"):
                if out[i] != "\n":
                    out[i] = " "
                i += 1
            if i + 1 < n:
                out[i] = out[i + 1] = " "
                i += 2
            continue
        if c in ('"', "'"):
            q = c
            i += 1
            while i < n and s[i] != q:
                if s[i] == "\\":
                    i += 1
                i += 1
            i += 1
            continue
        i += 1
    return "".join(out)


def parse_class_members(raw_body: str, class_name: str, header: str, table_name: str, is_struct: bool) -> list[dict]:
    masked = strip_comments_preserve_len(raw_body)
    members: list[dict] = []
    public = is_struct
    i = 0
    n = len(masked)
    while i < n:
        while i < n and masked[i].isspace():
            i += 1
        if i >= n:
            break
        # Access specifier
        am = re.match(r"^(public|private|protected)\s*:", masked[i:])
        if am:
            public = am.group(1) == "public"
            i += am.end()
            continue
        # Preprocessor line
        if masked[i] == "#":
            nl = masked.find("\n", i)
            i = n if nl < 0 else nl + 1
            continue
        # Scan until top-level ';' or '{'
        start = i
        pdepth = 0
        while i < n:
            c = masked[i]
            if c == "(":
                pdepth += 1
            elif c == ")":
                pdepth = max(0, pdepth - 1)
            elif pdepth == 0 and c in ";{":
                break
            i += 1
        if i >= n:
            break
        decl_masked = masked[start:i]
        decl_raw = raw_body[start:i]
        delim = masked[i]
        body_raw = ""
        if delim == "{":
            close = find_matching_brace(raw_body, i)
            if close < 0:
                break
            body_raw = raw_body[i + 1:close]
            i = close + 1
            if i < n and masked[i] == ";":
                i += 1
        else:
            i += 1

        if not public:
            continue
        # Skip nested typedef/using/friend/destructor
        decl_clean = clean_ws(decl_masked)
        if not decl_clean or decl_clean.startswith(("typedef ", "using ", "friend ", "~", "enum ", "struct ", "class ", "static_assert")):
            continue
        # Remove template<...> prefix
        decl_clean = re.sub(r"^template\s*<[^>]*>\s*", "", decl_clean)
        # Constructor skip
        if re.match(rf"^(?:explicit\s+)?{re.escape(class_name)}\s*\(", decl_clean):
            continue
        # Method declaration: ret name(params) [const]
        mm = re.match(r"^(.+?)\s+([A-Za-z_][A-Za-z0-9_]*|operator\s*(?:\[\]|\(\)|==|!=|bool))\s*\((.*)\)\s*(?:const\s*)?(?:noexcept\s*)?(?:override\s*)?(?:=\s*0)?$", decl_clean)
        if mm:
            ret = clean_ws(re.sub(r"\b(?:inline|static|virtual|explicit|constexpr)\b", "", mm.group(1)))
            name = clean_ws(mm.group(2))
            if name.startswith("operator"):
                continue
            params = [parse_param(p) for p in split_params(mm.group(3))]
            doc_key = infer_doc_key(body_raw, table_name, name)
            doc = extract_leading_comment(raw_body, start)
            entry: dict = {"k": "fn", "n": name, "r": ret, "a": params}
            if doc_key:
                entry["dk"] = doc_key
            if doc:
                entry["c"] = doc
            members.append(entry)
            continue
        # Simple data member on struct
        if delim == ";" and "(" not in decl_clean:
            core = decl_clean.split("=", 1)[0].strip()
            fm = re.match(r"^(.+?[\s\*&])([A-Za-z_][A-Za-z0-9_]*)(\[[^\]]*\])?$", core)
            if fm:
                ftype = clean_ws(fm.group(1)) + (fm.group(3) or "")
                fname = fm.group(2)
                if not fname.startswith("m_"):
                    entry = {"k": "f", "n": fname, "t": ftype}
                    doc = extract_leading_comment(raw_body, start)
                    if doc:
                        entry["c"] = doc
                    members.append(entry)
    return members


def parse_namespace_block(raw_body: str, ns_path: list[str], header: str, table_name: str, result: dict) -> None:
    masked = strip_comments_preserve_len(raw_body)
    i = 0
    n = len(masked)
    while i < n:
        while i < n and masked[i].isspace():
            i += 1
        if i >= n:
            break
        if masked[i] == "#":
            nl = masked.find("\n", i)
            i = n if nl < 0 else nl + 1
            continue
        # Nested namespace
        nm = re.match(r"^namespace\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{", masked[i:])
        if nm:
            sub_name = nm.group(1)
            open_b = i + nm.end() - 1
            close_b = find_matching_brace(raw_body, open_b)
            if close_b < 0:
                break
            if sub_name not in SKIP_NAMESPACES:
                parse_namespace_block(raw_body[open_b + 1:close_b], ns_path + [sub_name], header, table_name, result)
            i = close_b + 1
            continue

        # Scan declaration up to top-level ';' or '{'
        start = i
        pdepth = 0
        adepth = 0
        while i < n:
            c = masked[i]
            if c == "(":
                pdepth += 1
            elif c == ")":
                pdepth = max(0, pdepth - 1)
            elif pdepth == 0 and c in ";{":
                break
            i += 1
        if i >= n:
            break
        decl_masked = masked[start:i]
        delim = masked[i]
        body_raw = ""
        if delim == "{":
            close = find_matching_brace(raw_body, i)
            if close < 0:
                break
            body_raw = raw_body[i + 1:close]
            i = close + 1
            while i < n and masked[i] in " \t":
                i += 1
            if i < n and masked[i] == ";":
                i += 1
        else:
            i += 1

        decl_clean = clean_ws(decl_masked)
        if not decl_clean:
            continue

        # Nested class/struct inside namespace Amod or Amod::Sub
        cm = re.match(r"^(?:template\s*<[^>]*>\s*)?(class|struct)\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*:\s*.*)?$", decl_clean)
        if cm and delim == "{":
            kind, cname = cm.group(1), cm.group(2)
            full_ns = "::".join(ns_path)
            members = parse_class_members(body_raw, cname, header, table_name, kind == "struct")
            doc = extract_leading_comment(raw_body, start)
            qual = f"{full_ns}::{cname}"
            result["classes"][qual] = {
                "n": cname,
                "ns": full_ns,
                "h": header,
                "c": doc,
                "m": members,
            }
            continue

        # Enum inside namespace
        if decl_clean.startswith("enum "):
            continue

        # Skip global variables / typedefs / using / forward decls
        if delim == ";" or decl_clean.startswith(("typedef ", "using ", "static_assert")):
            continue

        # Free inline/template function inside namespace
        no_tpl = re.sub(r"^template\s*<[^>]*>\s*", "", decl_clean)
        # Skip `inline const Foo* g_foo = ...`
        fm = re.match(r"^(.+?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\((.*)\)\s*(?:noexcept)?$", no_tpl)
        if not fm:
            continue
        ret_raw, fn_name, params_raw = fm.group(1), fm.group(2), fm.group(3)
        if not re.search(r"\b(?:inline|constexpr|static)\b", ret_raw) and "template" not in decl_clean:
            continue
        if len(ns_path) >= 2 and fn_name in SKIP_SUB_FNS:
            continue
        if fn_name.startswith("operator"):
            continue
        ret = clean_ws(re.sub(r"\b(?:inline|static|constexpr)\b", "", ret_raw))
        params = [parse_param(p) for p in split_params(params_raw)]
        doc_key = infer_doc_key(body_raw, table_name, fn_name)
        doc = extract_leading_comment(raw_body, start)

        fn_entry: dict = {"n": fn_name, "r": ret, "a": params, "h": header}
        if doc_key:
            fn_entry["dk"] = doc_key
        if doc:
            fn_entry["c"] = doc

        if ns_path == ["Amod"]:
            result["root"].append(fn_entry)
        elif len(ns_path) == 2 and ns_path[0] == "Amod":
            sub = ns_path[1]
            ns_obj = result["namespaces"].setdefault(sub, {"h": header, "t": table_name, "f": []})
            ns_obj["f"].append(fn_entry)


def main() -> None:
    result: dict = {
        "headers": [],
        "root": [],
        "namespaces": {},
        "classes": {},
    }
    for hp in sorted(SDK_INCLUDE.glob("*.h")):
        result["headers"].append(hp.name)
        raw = hp.read_text(encoding="utf-8", errors="replace")
        masked = strip_comments_preserve_len(raw)
        table_name = HEADER_TABLE_MAP.get(hp.name, "")
        for m in re.finditer(r"\bnamespace\s+Amod\s*\{", masked):
            open_b = m.end() - 1
            close_b = find_matching_brace(raw, open_b)
            if close_b > open_b:
                parse_namespace_block(raw[open_b + 1:close_b], ["Amod"], hp.name, table_name, result)

    # Sort namespaces cleanly
    result["namespaces"] = dict(sorted(result["namespaces"].items()))
    result["classes"] = dict(sorted(result["classes"].items()))

    payload = "/* Auto-generated from sdk/include/*.h by gen_sdk_cpp_index.py — do not hand-edit. */\n"
    payload += "window.AZFORGE_CPP_INDEX = " + json.dumps(result, ensure_ascii=False, separators=(",", ":")) + ";\n"
    OUT_JS.write_text(payload, encoding="utf-8")

    ns_fn_total = sum(len(v["f"]) for v in result["namespaces"].values())
    cls_m_total = sum(len(v["m"]) for v in result["classes"].values())
    print(f"Wrote {OUT_JS.name}: {len(payload):,} bytes ({len(payload)/1024:.1f} KB)")
    print(f"  headers:    {len(result['headers'])}")
    print(f"  root Amod:: {len(result['root'])} functions -> {[f['n'] for f in result['root']]}")
    print(f"  namespaces: {len(result['namespaces'])} ({ns_fn_total} inline functions/overloads)")
    print(f"  classes:    {len(result['classes'])} ({cls_m_total} public members)")
    for sample in ("Menu", "Bonuses", "Render", "Launcher", "Console"):
        if sample in result["namespaces"]:
            names = list(dict.fromkeys(f["n"] for f in result["namespaces"][sample]["f"]))
            print(f"  Amod::{sample} ({len(names)} unique): {names[:15]}")


if __name__ == "__main__":
    main()
