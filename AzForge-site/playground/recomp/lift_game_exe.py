import os
import re
import struct
import tempfile
from pathlib import Path
import capstone

_SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = os.environ.get("AZFORGE_ROOT", str(_SCRIPT_DIR.parents[2]))
_DEFAULT_EXES = (
    Path(REPO_ROOT) / "az_orginal" / "game.exe",
    Path(REPO_ROOT) / "AzForge-site" / "playground" / "Azangara" / "game.exe",
)
GAME_EXE = os.environ.get(
    "AZANGARA_EXE",
    str(next((p for p in _DEFAULT_EXES if p.is_file()), _DEFAULT_EXES[0])),
)
_TMP_DIR = Path(tempfile.gettempdir())
GHIDRA_CHUNKS = os.environ.get("GHIDRA_CHUNKS", str(_TMP_DIR / "ghidra_game_chunks.txt"))
GHIDRA_INSNS = os.environ.get("GHIDRA_INSNS", str(_TMP_DIR / "ghidra_exact_insns.txt"))
OUT_DIR = os.path.join(REPO_ROOT, "AzForge-site", "playground", "recomp")
GEN_DIR = os.path.join(OUT_DIR, "gen")

os.makedirs(GEN_DIR, exist_ok=True)

exe_bytes = open(GAME_EXE, "rb").read()

# Parse PE sections
e_lfanew = struct.unpack_from("<I", exe_bytes, 0x3C)[0]
num_sec = struct.unpack_from("<H", exe_bytes, e_lfanew + 6)[0]
opt_sz = struct.unpack_from("<H", exe_bytes, e_lfanew + 20)[0]
sec_off = e_lfanew + 24 + opt_sz
sections = []
for i in range(num_sec):
    s = sec_off + i * 40
    name = exe_bytes[s:s+8].rstrip(b"\x00").decode("ascii", "replace")
    vsz, va, rsz, roff, _, _, _, _, ch = struct.unpack_from("<IIIIIIHHI", exe_bytes, s+8)
    sections.append((name, 0x00400000 + va, vsz, roff, rsz))

def va_to_off(va):
    for name, sva, vsz, roff, rsz in sections:
        if sva <= va < sva + max(vsz, rsz):
            return roff + (va - sva)
    return -1

def is_core_code(va):
    return (0x00401000 <= va < 0x0045FF1E) or (0x004780E0 <= va < 0x0047E6A4) or (0x004C67E0 <= va < 0x004C6E00)

# Load switch tables from Ghidra
switches = {}
with open(GHIDRA_CHUNKS, encoding="utf-8") as f:
    for line in f:
        p = line.strip().split("\t")
        if p[0] == "SWITCH":
            t = [int(x, 16) for x in p[2].split(",") if x] if len(p) > 2 and p[2] else []
            switches[int(p[1], 16)] = t

# Load Ghidra functions and instructions
ghidra_fn_names = {}
with open(GHIDRA_INSNS, encoding="utf-8") as f:
    for line in f:
        p = line.strip().split("\t")
        if p[0] == "FUNC":
            va = int(p[1], 16)
            if is_core_code(va):
                ghidra_fn_names[va] = p[2]

md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_32)
md.detail = True

# Scan .rdata and .data for 16-byte aligned function pointers into core_code
seeds = dict(ghidra_fn_names)
for fn_va in (0x004780E0, 0x00478110, 0x00478180, 0x004781D0, 0x00478210, 0x00478230, 0x00478260):
    seeds[fn_va] = f"nsEditString_{fn_va:08X}"
# Seed all .CRT$XCU C++ global initializers (0x004C72F4 .. 0x004C7398)
for crt_va in range(0x004C72F4, 0x004C739C, 4):
    crt_off = va_to_off(crt_va)
    init_fn = struct.unpack_from("<I", exe_bytes, crt_off)[0]
    if is_core_code(init_fn):
        seeds[init_fn] = f"CRT_Init_{init_fn:08X}"
for sec_va, sec_off, sec_sz in [(0x004C7000, 0xC6400, 0x34492), (0x004FC000, 0xFAA00, 0x6800)]:
    for o in range(0, sec_sz - 3, 4):
        val = struct.unpack_from("<I", exe_bytes, sec_off + o)[0]
        if is_core_code(val) and (val & 0xF) == 0:
            off = va_to_off(val)
            ins = next(md.disasm(exe_bytes[off:off+15], val), None)
            if ins and ins.mnemonic != "int3":
                seeds.setdefault(val, f"VBL_{val:08X}")

# Recursively follow control flow to discover every callback, command handler, and helper function
work_fns = list(seeds.keys())
fn_bodies = {}

JCC_SET = {"je", "jne", "jb", "jae", "jbe", "ja", "jl", "jge", "jle", "jg", "js", "jns", "jp", "jnp"}

def resolve_eh_catch(eh_va):
    eh_off = va_to_off(eh_va)
    if eh_off < 0:
        return None
    chunk = exe_bytes[eh_off:eh_off + 40]
    fi_va = 0
    for k in range(len(chunk) - 5):
        if chunk[k] == 0xB8 and chunk[k + 5] == 0xE9:
            fi_va = struct.unpack_from("<I", chunk, k + 1)[0]
            break
    if not fi_va:
        return None
    fi_off = va_to_off(fi_va)
    if fi_off < 0:
        return None
    magic, max_st, p_unw, n_try, p_try = struct.unpack_from("<IIIII", exe_bytes, fi_off)
    if n_try < 1 or not p_try:
        return None
    tb_off = va_to_off(p_try)
    if tb_off < 0:
        return None
    _, _, _, n_catches, p_h = struct.unpack_from("<iiiii", exe_bytes, tb_off)
    if n_catches < 1 or not p_h:
        return None
    h_off = va_to_off(p_h)
    if h_off < 0:
        return None
    _, _, disp_obj, addr_h = struct.unpack_from("<IIiI", exe_bytes, h_off)
    # Disassemble catch funclet to extract `mov eax, <resume_va>` before `ret`
    resume_va = 0
    pc = addr_h
    for _ in range(120):
        o = va_to_off(pc)
        if o < 0:
            break
        ins = next(md.disasm(exe_bytes[o:o + 15], pc), None)
        if not ins:
            break
        if ins.mnemonic == "mov" and len(ins.operands) == 2:
            if ins.operands[0].type == capstone.x86.X86_OP_REG and ins.operands[0].reg == capstone.x86.X86_REG_EAX:
                if ins.operands[1].type == capstone.x86.X86_OP_IMM:
                    cand = ins.operands[1].imm & 0xFFFFFFFF
                    if is_core_code(cand):
                        resume_va = cand
        if ins.mnemonic == "ret":
            break
        pc += ins.size
    if not resume_va:
        return None
    return (disp_obj, addr_h, resume_va)

fn_cxx_catch = {}

while work_fns:
    entry = work_fns.pop()
    if entry in fn_bodies or not is_core_code(entry):
        continue
    off0 = va_to_off(entry)
    ins0 = next(md.disasm(exe_bytes[off0:off0+15], entry), None)
    if not ins0 or ins0.mnemonic == "int3":
        seeds.pop(entry, None)
        continue

    # Trace basic blocks belonging to this function
    bb_q = [entry]
    ins_map = {}
    catch_info = None
    while bb_q:
        pc = bb_q.pop()
        if pc in ins_map or not is_core_code(pc):
            continue
        off = va_to_off(pc)
        ins = next(md.disasm(exe_bytes[off:off+15], pc), None)
        if not ins or ins.mnemonic == "int3":
            continue
        ins_map[pc] = ins

        # Detect MSVC EH handler push in prologue (0x004C5xxx .. 0x004C67xx)
        if catch_info is None and ins.mnemonic == "push" and len(ins.operands) == 1 and ins.operands[0].type == capstone.x86.X86_OP_IMM:
            imm_eh = ins.operands[0].imm & 0xFFFFFFFF
            if 0x004C5000 <= imm_eh < 0x004C67E0:
                ci = resolve_eh_catch(imm_eh)
                if ci is not None:
                    catch_info = ci
                    disp_obj, addr_h, resume_va = ci
                    if addr_h not in seeds:
                        seeds[addr_h] = f"Catch_{addr_h:08X}"
                        work_fns.append(addr_h)
                    bb_q.append(resume_va)

        for op in ins.operands:
            if op.type == capstone.x86.X86_OP_IMM:
                imm = op.imm & 0xFFFFFFFF
                if is_core_code(imm):
                    if ins.mnemonic == "call":
                        if imm not in seeds:
                            seeds[imm] = f"SUB_{imm:08X}"
                            work_fns.append(imm)
                    elif ins.mnemonic in JCC_SET or ins.mnemonic == "jmp":
                        if abs(imm - entry) < 0x2000 and (imm == entry or imm not in ghidra_fn_names or ghidra_fn_names.get(imm, "").startswith("FUN_")):
                            bb_q.append(imm)
                        elif imm not in seeds:
                            seeds[imm] = f"SUB_{imm:08X}"
                            work_fns.append(imm)
                    elif (imm & 0xF) == 0:
                        if imm not in seeds:
                            seeds[imm] = f"CB_{imm:08X}"
                            work_fns.append(imm)

        if pc in switches:
            for t in switches[pc]:
                if is_core_code(t):
                    bb_q.append(t)

        if ins.mnemonic not in ("ret", "jmp", "int3"):
            bb_q.append(pc + ins.size)

    if ins_map:
        spans = [(va, ins_map[va].size) for va in sorted(ins_map.keys())]
        fn_bodies[entry] = spans
        if catch_info is not None:
            fn_cxx_catch[entry] = catch_info

core_funcs = [(entry, seeds[entry], fn_bodies[entry]) for entry in sorted(fn_bodies.keys())]
core_entry_set = {f[0] for f in core_funcs}

REG32 = {
    capstone.x86.X86_REG_EAX: "eax",
    capstone.x86.X86_REG_ECX: "ecx",
    capstone.x86.X86_REG_EDX: "edx",
    capstone.x86.X86_REG_EBX: "ebx",
    capstone.x86.X86_REG_ESP: "esp",
    capstone.x86.X86_REG_EBP: "ebp",
    capstone.x86.X86_REG_ESI: "esi",
    capstone.x86.X86_REG_EDI: "edi",
}
REG16 = {
    capstone.x86.X86_REG_AX: "eax",
    capstone.x86.X86_REG_CX: "ecx",
    capstone.x86.X86_REG_DX: "edx",
    capstone.x86.X86_REG_BX: "ebx",
    capstone.x86.X86_REG_SP: "esp",
    capstone.x86.X86_REG_BP: "ebp",
    capstone.x86.X86_REG_SI: "esi",
    capstone.x86.X86_REG_DI: "edi",
}
REG8L = {
    capstone.x86.X86_REG_AL: "eax",
    capstone.x86.X86_REG_CL: "ecx",
    capstone.x86.X86_REG_DL: "edx",
    capstone.x86.X86_REG_BL: "ebx",
}
REG8H = {
    capstone.x86.X86_REG_AH: "eax",
    capstone.x86.X86_REG_CH: "ecx",
    capstone.x86.X86_REG_DH: "edx",
    capstone.x86.X86_REG_BH: "ebx",
}
ST_REGS = {
    capstone.x86.X86_REG_ST0: 0,
    capstone.x86.X86_REG_ST1: 1,
    capstone.x86.X86_REG_ST2: 2,
    capstone.x86.X86_REG_ST3: 3,
    capstone.x86.X86_REG_ST4: 4,
    capstone.x86.X86_REG_ST5: 5,
    capstone.x86.X86_REG_ST6: 6,
    capstone.x86.X86_REG_ST7: 7,
}

def addr_expr(op):
    m = op.mem
    parts = []
    if m.base != 0:
        parts.append(REG32[m.base])
    if m.index != 0:
        idx = REG32[m.index]
        if m.scale > 1:
            parts.append(f"({idx} * {m.scale}u)")
        else:
            parts.append(idx)
    if m.disp != 0 or not parts:
        d = m.disp & 0xFFFFFFFF
        parts.append(f"0x{d:08X}u")
    return " + ".join(parts)

def read_op(op):
    if op.type == capstone.x86.X86_OP_IMM:
        val = op.imm & ((1 << (op.size * 8)) - 1)
        return f"0x{val:X}u"
    if op.type == capstone.x86.X86_OP_REG:
        r = op.reg
        if r in REG32:
            return REG32[r]
        if r in REG16:
            return f"((uint16_t)({REG16[r]} & 0xFFFFu))"
        if r in REG8L:
            return f"((uint8_t)({REG8L[r]} & 0xFFu))"
        if r in REG8H:
            return f"((uint8_t)(({REG8H[r]} >> 8) & 0xFFu))"
        raise ValueError(f"Unknown reg {r}")
    if op.type == capstone.x86.X86_OP_MEM:
        if op.mem.segment == capstone.x86.X86_REG_FS:
            return "g_seh_frame"
        a = addr_expr(op)
        if op.size == 1:
            return f"MEM8({a})"
        if op.size == 2:
            return f"MEM16({a})"
        if op.size == 4:
            return f"MEM32({a})"
        if op.size == 8:
            return f"MEM64({a})"
        raise ValueError(f"Unknown mem size {op.size}")
    raise ValueError(f"Unknown op type {op.type}")

def write_op(op, val_expr):
    if op.type == capstone.x86.X86_OP_REG:
        r = op.reg
        if r in REG32:
            return f"{REG32[r]} = (uint32_t)({val_expr});"
        if r in REG16:
            base = REG16[r]
            return f"{base} = ({base} & 0xFFFF0000u) | ((uint32_t)({val_expr}) & 0xFFFFu);"
        if r in REG8L:
            base = REG8L[r]
            return f"{base} = ({base} & 0xFFFFFF00u) | ((uint32_t)({val_expr}) & 0xFFu);"
        if r in REG8H:
            base = REG8H[r]
            return f"{base} = ({base} & 0xFFFF00FFu) | (((uint32_t)({val_expr}) & 0xFFu) << 8);"
        raise ValueError(f"Unknown write reg {r}")
    if op.type == capstone.x86.X86_OP_MEM:
        if op.mem.segment == capstone.x86.X86_REG_FS:
            return f"g_seh_frame = (uint32_t)({val_expr});"
        a = addr_expr(op)
        if op.size == 1:
            return f"MEM8({a}) = (uint8_t)({val_expr});"
        if op.size == 2:
            return f"MEM16({a}) = (uint16_t)({val_expr});"
        if op.size == 4:
            return f"MEM32({a}) = (uint32_t)({val_expr});"
        raise ValueError(f"Unknown write mem size {op.size}")
    raise ValueError(f"Unknown write op type {op.type}")

def read_fpu_mem(op):
    a = addr_expr(op)
    if op.size == 4:
        return f"((double)MEMF32({a}))"
    if op.size == 8:
        return f"MEMF64({a})"
    raise ValueError(f"Unknown fpu float mem size {op.size}")

def read_fpu_int_mem(op):
    a = addr_expr(op)
    if op.size == 2:
        return f"((double)(int16_t)MEM16({a}))"
    if op.size == 4:
        return f"((double)(int32_t)MEM32({a}))"
    if op.size == 8:
        return f"((double)(int64_t)MEM64({a}))"
    raise ValueError(f"Unknown fpu int mem size {op.size}")

JCC_MAP = {
    "je":  "COND_E()",
    "jne": "COND_NE()",
    "jb":  "COND_B()",
    "jae": "COND_AE()",
    "jbe": "COND_BE()",
    "ja":  "COND_A()",
    "jl":  "COND_L()",
    "jge": "COND_GE()",
    "jle": "COND_LE()",
    "jg":  "COND_G()",
    "js":  "COND_S()",
    "jns": "COND_NS()",
    "jp":  "COND_P()",
    "jnp": "COND_NP()",
}

SETCC_MAP = {
    "sete":  "COND_E()",
    "setne": "COND_NE()",
    "setl":  "COND_L()",
    "setge": "COND_GE()",
    "setle": "COND_LE()",
    "setg":  "COND_G()",
    "seto":  "COND_O()",
}

def lift_function(entry, name, ins_spans):
    ins_list = []
    ins_addrs = set()
    for va, length in ins_spans:
        off = va_to_off(va)
        ins = next(md.disasm(exe_bytes[off:off+length], va))
        ins_list.append(ins)
        ins_addrs.add(ins.address)

    labels_needed = {entry}
    cxx_catch = fn_cxx_catch.get(entry)
    if cxx_catch is not None and cxx_catch[2] in ins_addrs:
        labels_needed.add(cxx_catch[2])
    for ins in ins_list:
        if ins.mnemonic in JCC_MAP or ins.mnemonic == "jmp":
            if len(ins.operands) == 1 and ins.operands[0].type == capstone.x86.X86_OP_IMM:
                t = ins.operands[0].imm & 0xFFFFFFFF
                if t in ins_addrs:
                    labels_needed.add(t)
        if ins.address in switches:
            for t in switches[ins.address]:
                if t in ins_addrs:
                    labels_needed.add(t)
    for idx_ins, ins in enumerate(ins_list):
        if idx_ins + 1 < len(ins_list) and ins.mnemonic not in ("ret", "jmp"):
            fall_va = ins.address + ins.size
            if fall_va != ins_list[idx_ins + 1].address and fall_va in ins_addrs:
                labels_needed.add(fall_va)

    safe_comment = re.sub(r"[^A-Za-z0-9_:~<>]", "_", name)
    lines = [f"// 0x{entry:08X}: {safe_comment}", f"void sub_{entry:08X}(void) {{"]
    if ins_list and ins_list[0].address != entry:
        lines.append(f"    goto L_{entry:08X};")

    for idx_ins, ins in enumerate(ins_list):
        va = ins.address
        if va in labels_needed:
            lines.append(f"L_{va:08X}:;")
        m = ins.mnemonic
        ops = ins.operands

        if m == "nop" or m == "int3" or m == "wait":
            pass
        elif m == "mov":
            lines.append(f"    {write_op(ops[0], read_op(ops[1]))}")
        elif m == "movzx":
            lines.append(f"    {write_op(ops[0], f'(uint32_t){read_op(ops[1])}')}")
        elif m == "movsx":
            st = f"int{ops[1].size * 8}_t"
            lines.append(f"    {write_op(ops[0], f'(uint32_t)(int32_t)({st}){read_op(ops[1])}')}")
        elif m == "lea":
            lines.append(f"    {write_op(ops[0], addr_expr(ops[1]))}")
        elif m == "push":
            if ops[0].size == 2:
                lines.append(f"    PUSH16({read_op(ops[0])});")
            else:
                v = (ops[0].imm & 0xFFFFFFFF) if ops[0].type == capstone.x86.X86_OP_IMM else read_op(ops[0])
                lines.append(f"    PUSH32({v if isinstance(v, str) else f'0x{v:08X}u'});")
        elif m == "pop":
            if ops[0].type == capstone.x86.X86_OP_REG and ops[0].reg in REG32:
                lines.append(f"    {REG32[ops[0].reg]} = POP32();")
            else:
                lines.append(f"    {{ uint32_t _tmp = POP32(); {write_op(ops[0], '_tmp')} }}")
        elif m == "leave":
            lines.append("    esp = ebp; ebp = POP32();")
        elif m == "ret":
            if len(ops) == 0:
                lines.append("    esp += 4u; return;")
            else:
                pop_bytes = ops[0].imm & 0xFFFF
                lines.append(f"    esp += {4 + pop_bytes}u; return;")
        elif m == "call":
            next_va = va + ins.size
            if ops[0].type == capstone.x86.X86_OP_IMM:
                target = ops[0].imm & 0xFFFFFFFF
                if target == 0x00461A8D and cxx_catch is not None and cxx_catch[2] in ins_addrs:
                    disp_obj, addr_h, resume_va = cxx_catch
                    disp_u32 = disp_obj & 0xFFFFFFFF
                    lines.append(
                        f"    {{ uint32_t _exc = MEM32(esp); esp += 8u; "
                        f"if (_exc) MEM32(ebp + 0x{disp_u32:08X}u) = MEM32(_exc); "
                        f"esp = MEM32(ebp + 0xFFFFFFF0u); "
                        f"PUSH32(0x007FFFF0u); sub_{addr_h:08X}(); goto L_{resume_va:08X}; }}"
                    )
                elif target in core_entry_set:
                    lines.append(f"    PUSH32(0x{next_va:08X}u); sub_{target:08X}();")
                else:
                    lines.append(f"    PUSH32(0x{next_va:08X}u); Recomp_CallExternal(0x{target:08X}u);")
            else:
                lines.append(f"    {{ uint32_t _t = {read_op(ops[0])}; PUSH32(0x{next_va:08X}u); Recomp_CallIndirect(_t); }}")
        elif m == "jmp":
            if ops[0].type == capstone.x86.X86_OP_IMM:
                target = ops[0].imm & 0xFFFFFFFF
                if target in ins_addrs:
                    lines.append(f"    goto L_{target:08X};")
                elif target in core_entry_set:
                    lines.append(f"    sub_{target:08X}(); return;")
                else:
                    lines.append(f"    Recomp_CallExternal(0x{target:08X}u); return;")
            else:
                sw_targets = [t for t in switches.get(va, []) if t in ins_addrs]
                if sw_targets:
                    lines.append(f"    switch ({read_op(ops[0])}) {{")
                    for t in sorted(set(sw_targets)):
                        lines.append(f"        case 0x{t:08X}u: goto L_{t:08X};")
                    lines.append(f"        default: Recomp_CallIndirect({read_op(ops[0])}); return;")
                    lines.append("    }")
                else:
                    lines.append(f"    Recomp_CallIndirect({read_op(ops[0])}); return;")
        elif m in JCC_MAP:
            target = ops[0].imm & 0xFFFFFFFF
            cond = JCC_MAP[m]
            if target in ins_addrs:
                lines.append(f"    if ({cond}) goto L_{target:08X};")
            elif target in core_entry_set:
                lines.append(f"    if ({cond}) {{ sub_{target:08X}(); return; }}")
            else:
                lines.append(f"    if ({cond}) {{ Recomp_CallExternal(0x{target:08X}u); return; }}")
        elif m in SETCC_MAP:
            lines.append(f"    {write_op(ops[0], f'({SETCC_MAP[m]} ? 1u : 0u)')}")
        elif m in ("add", "sub", "adc", "sbb", "and", "or", "xor"):
            bits = ops[0].size * 8
            a_val = read_op(ops[0])
            b_val = read_op(ops[1])
            if m == "xor" and ops[0].type == capstone.x86.X86_OP_REG and ops[1].type == capstone.x86.X86_OP_REG and ops[0].reg == ops[1].reg:
                lines.append(f"    {write_op(ops[0], '0u')} SET_LOGIC{bits}(0u);")
            else:
                fn = f"ALU_{m.upper()}{bits}"
                lines.append(f"    {{ uint{bits}_t _r = {fn}({a_val}, {b_val}); {write_op(ops[0], '_r')} }}")
        elif m == "cmp":
            bits = ops[0].size * 8
            lines.append(f"    ALU_CMP{bits}({read_op(ops[0])}, {read_op(ops[1])});")
        elif m == "test":
            bits = ops[0].size * 8
            lines.append(f"    ALU_TEST{bits}({read_op(ops[0])}, {read_op(ops[1])});")
        elif m in ("inc", "dec"):
            bits = ops[0].size * 8
            fn = f"ALU_{m.upper()}{bits}"
            lines.append(f"    {{ uint{bits}_t _r = {fn}({read_op(ops[0])}); {write_op(ops[0], '_r')} }}")
        elif m == "neg":
            bits = ops[0].size * 8
            lines.append(f"    {{ uint{bits}_t _r = ALU_NEG{bits}({read_op(ops[0])}); {write_op(ops[0], '_r')} }}")
        elif m == "not":
            lines.append(f"    {write_op(ops[0], f'(~({read_op(ops[0])}))')}")
        elif m in ("shl", "shr", "sar", "rol"):
            bits = ops[0].size * 8
            cnt = read_op(ops[1]) if len(ops) > 1 else "1u"
            fn = f"ALU_{m.upper()}{bits}"
            lines.append(f"    {{ uint{bits}_t _r = {fn}({read_op(ops[0])}, {cnt}); {write_op(ops[0], '_r')} }}")
        elif m == "shld":
            cnt = read_op(ops[2]) if len(ops) > 2 else "((uint8_t)(ecx & 0xFFu))"
            lines.append(f"    {{ uint32_t _r = ALU_SHLD32({read_op(ops[0])}, {read_op(ops[1])}, {cnt}); {write_op(ops[0], '_r')} }}")
        elif m == "imul":
            if len(ops) == 1:
                bits = ops[0].size * 8
                lines.append(f"    ALU_IMUL1_{bits}({read_op(ops[0])});")
            elif len(ops) == 2:
                bits = ops[0].size * 8
                lines.append(f"    {{ uint{bits}_t _r = ALU_IMUL2_{bits}({read_op(ops[0])}, {read_op(ops[1])}); {write_op(ops[0], '_r')} }}")
            else:
                bits = ops[0].size * 8
                lines.append(f"    {{ uint{bits}_t _r = ALU_IMUL2_{bits}({read_op(ops[1])}, {read_op(ops[2])}); {write_op(ops[0], '_r')} }}")
        elif m in ("mul", "div", "idiv"):
            bits = ops[0].size * 8
            lines.append(f"    ALU_{m.upper()}1_{bits}({read_op(ops[0])});")
        elif m == "cdq":
            lines.append("    edx = ((int32_t)eax < 0) ? 0xFFFFFFFFu : 0u;")
        elif m == "rdtsc":
            lines.append("    ALU_RDTSC();")
        elif m == "movsb":
            lines.append("    MEM8(edi) = MEM8(esi); esi += 1u; edi += 1u;")
        elif m == "movsw":
            lines.append("    MEM16(edi) = MEM16(esi); esi += 2u; edi += 2u;")
        elif m == "rep movsb":
            lines.append("    if (ecx) { memcpy(&g_mem[edi], &g_mem[esi], ecx); esi += ecx; edi += ecx; ecx = 0u; }")
        elif m == "rep movsd":
            lines.append("    if (ecx) { memcpy(&g_mem[edi], &g_mem[esi], ecx * 4u); esi += ecx * 4u; edi += ecx * 4u; ecx = 0u; }")
        # --- x87 FPU instructions ---
        elif m == "fldz":
            lines.append("    FPU_PUSH(0.0);")
        elif m == "fld1":
            lines.append("    FPU_PUSH(1.0);")
        elif m == "fld":
            if ops[0].type == capstone.x86.X86_OP_REG:
                idx = ST_REGS[ops[0].reg]
                lines.append(f"    {{ double _v = ST({idx}); FPU_PUSH(_v); }}")
            else:
                lines.append(f"    FPU_PUSH({read_fpu_mem(ops[0])});")
        elif m == "fild":
            lines.append(f"    FPU_PUSH({read_fpu_int_mem(ops[0])});")
        elif m in ("fst", "fstp"):
            pop_stmt = " FPU_POP();" if m == "fstp" else ""
            if ops[0].type == capstone.x86.X86_OP_REG:
                idx = ST_REGS[ops[0].reg]
                lines.append(f"    ST({idx}) = ST(0);{pop_stmt}")
            else:
                a = addr_expr(ops[0])
                if ops[0].size == 4:
                    lines.append(f"    MEMF32({a}) = (float)ST(0);{pop_stmt}")
                else:
                    lines.append(f"    MEMF64({a}) = ST(0);{pop_stmt}")
        elif m == "fistp":
            a = addr_expr(ops[0])
            if ops[0].size == 2:
                lines.append(f"    MEM16({a}) = (uint16_t)(int16_t)llrint(ST(0)); FPU_POP();")
            elif ops[0].size == 4:
                lines.append(f"    MEM32({a}) = (uint32_t)(int32_t)llrint(ST(0)); FPU_POP();")
            else:
                lines.append(f"    MEM64({a}) = (uint64_t)(int64_t)llrint(ST(0)); FPU_POP();")
        elif m == "fxch":
            # Capstone emits [st(0), st(i)] for `fxch st(i)` — always take ops[-1]!
            idx = ST_REGS[ops[-1].reg] if len(ops) >= 1 else 1
            lines.append(f"    {{ double _t = ST(0); ST(0) = ST({idx}); ST({idx}) = _t; }}")
        elif m == "fchs":
            lines.append("    ST(0) = -ST(0);")
        elif m == "fabs":
            lines.append("    ST(0) = fabs(ST(0));")
        elif m in ("fadd", "fsub", "fsubr", "fmul", "fdiv", "fdivr"):
            op_sym = {"fadd": "+", "fsub": "-", "fsubr": "R-", "fmul": "*", "fdiv": "/", "fdivr": "R/"}[m]
            if len(ops) == 1 and ops[0].type == capstone.x86.X86_OP_MEM:
                rhs = read_fpu_mem(ops[0])
                if op_sym == "R-":
                    lines.append(f"    ST(0) = ({rhs}) - ST(0);")
                elif op_sym == "R/":
                    lines.append(f"    ST(0) = ({rhs}) / ST(0);")
                else:
                    lines.append(f"    ST(0) = ST(0) {op_sym} ({rhs});")
            else:
                # D8 xx (1 reg op `fsub st(i)`): dst=ST(0), src=ST(i)!
                # DC xx (2 reg ops `fsub st(i), st(0)`): dst=ST(i), src=ST(0)!
                if len(ops) == 1:
                    d_idx = 0
                    s_idx = ST_REGS[ops[0].reg]
                else:
                    d_idx = ST_REGS[ops[0].reg] if len(ops) >= 1 else 0
                    s_idx = ST_REGS[ops[1].reg] if len(ops) >= 2 else 0
                if op_sym == "R-":
                    lines.append(f"    ST({d_idx}) = ST({s_idx}) - ST({d_idx});")
                elif op_sym == "R/":
                    lines.append(f"    ST({d_idx}) = ST({s_idx}) / ST({d_idx});")
                else:
                    lines.append(f"    ST({d_idx}) = ST({d_idx}) {op_sym} ST({s_idx});")
        elif m in ("faddp", "fsubp", "fsubrp", "fmulp", "fdivp", "fdivrp"):
            d_idx = ST_REGS[ops[0].reg] if len(ops) >= 1 else 1
            op_sym = {"faddp": "+", "fsubp": "-", "fsubrp": "R-", "fmulp": "*", "fdivp": "/", "fdivrp": "R/"}[m]
            if op_sym == "R-":
                lines.append(f"    ST({d_idx}) = ST(0) - ST({d_idx}); FPU_POP();")
            elif op_sym == "R/":
                lines.append(f"    ST({d_idx}) = ST(0) / ST({d_idx}); FPU_POP();")
            else:
                lines.append(f"    ST({d_idx}) = ST({d_idx}) {op_sym} ST(0); FPU_POP();")
        elif m in ("fiadd", "fisub", "fisubr", "fimul", "fidiv", "fidivr"):
            rhs = read_fpu_int_mem(ops[0])
            op_sym = {"fiadd": "+", "fisub": "-", "fisubr": "R-", "fimul": "*", "fidiv": "/", "fidivr": "R/"}[m]
            if op_sym == "R-":
                lines.append(f"    ST(0) = ({rhs}) - ST(0);")
            elif op_sym == "R/":
                lines.append(f"    ST(0) = ({rhs}) / ST(0);")
            else:
                lines.append(f"    ST(0) = ST(0) {op_sym} ({rhs});")
        elif m in ("fcom", "fcomp", "fcompp", "fucom", "fucomp", "fucompp"):
            if len(ops) >= 1 and ops[0].type == capstone.x86.X86_OP_MEM:
                rhs = read_fpu_mem(ops[0])
            elif len(ops) >= 1 and ops[0].type == capstone.x86.X86_OP_REG:
                rhs = f"ST({ST_REGS[ops[0].reg]})"
            else:
                rhs = "ST(1)"
            pops = 2 if m.endswith("pp") else (1 if m.endswith("p") else 0)
            pop_code = " FPU_POP();" * pops
            lines.append(f"    FPU_CMP(ST(0), {rhs});{pop_code}")
        elif m == "fnstsw":
            lines.append(f"    {write_op(ops[0], 'g_fpu_sw')}")
        elif m == "fnstcw":
            lines.append(f"    {write_op(ops[0], 'g_fpu_cw')}")
        elif m == "fldcw":
            lines.append(f"    g_fpu_cw = (uint16_t)({read_op(ops[0])});")
        else:
            raise ValueError(f"Unhandled mnemonic {m} at 0x{va:08X}: {ins.op_str}")

        if idx_ins + 1 < len(ins_list):
            next_ins_va = ins_list[idx_ins + 1].address
            if va + ins.size != next_ins_va and m not in ("ret", "jmp"):
                fall_va = va + ins.size
                if fall_va in ins_addrs:
                    lines.append(f"    goto L_{fall_va:08X};")
                elif fall_va in core_entry_set:
                    lines.append(f"    sub_{fall_va:08X}(); return;")

    lines.append("}")
    return "\n".join(lines)

all_lifted = []
for entry, name, ins_spans in core_funcs:
    all_lifted.append((entry, name, lift_function(entry, name, ins_spans)))

with open(os.path.join(GEN_DIR, "RecompDecls.h"), "w", encoding="utf-8", newline="\n") as f:
    f.write("#pragma once\n#include <cstdint>\n\n")
    for entry, name, _ in all_lifted:
        f.write(f"void sub_{entry:08X}(void);\n")

NUM_SHARDS = 8
per_shard = (len(all_lifted) + NUM_SHARDS - 1) // NUM_SHARDS
for s_idx in range(NUM_SHARDS):
    batch = all_lifted[s_idx * per_shard : (s_idx + 1) * per_shard]
    shard_path = os.path.join(GEN_DIR, f"RecompShard_{s_idx}.cpp")
    with open(shard_path, "w", encoding="utf-8", newline="\n") as f:
        f.write('#include "../RecompCpu.h"\n#include "RecompDecls.h"\n\n')
        for entry, name, code in batch:
            f.write(code + "\n\n")

with open(os.path.join(GEN_DIR, "RecompDispatch.cpp"), "w", encoding="utf-8", newline="\n") as f:
    f.write('#include "../RecompCpu.h"\n#include "RecompDecls.h"\n\n')
    f.write("bool Recomp_DispatchLifted(uint32_t target) {\n    switch (target) {\n")
    for entry, name, _ in all_lifted:
        f.write(f"        case 0x{entry:08X}u: sub_{entry:08X}(); return true;\n")
    f.write("        default: return false;\n    }\n}\n")

MEM_IMAGE_SIZE = 0x0029E000
mem_image = bytearray(MEM_IMAGE_SIZE)
mem_image[0:0x400] = exe_bytes[0:0x400]
for name, sva, vsz, roff, rsz in sections:
    rel = sva - 0x00400000
    copy_len = min(vsz, rsz)
    mem_image[rel : rel + copy_len] = exe_bytes[roff : roff + copy_len]

with open(os.path.join(GEN_DIR, "GameExeImage.bin"), "wb") as f:
    f.write(mem_image)

print(f"Successfully lifted {len(all_lifted)} functions across {NUM_SHARDS} C++ shards + RecompDispatch.cpp + GameExeImage.bin ({len(mem_image)} bytes)!")
