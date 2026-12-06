#pragma once
#include <cstdint>
#include <cstring>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <string>

// Total 128 MB virtual x86 address space (0x00000000 .. 0x08000000)
// - 0x00400000 .. 0x0069E000: Original game.exe PE sections (.text, .rdata, .data, .data1, .rsrc)
// - 0x00700000 .. 0x00800000: Synthetic IAT/COM/Callback trampolines
// - 0x00800000 .. 0x00900000: 1 MB x86 execution stack (esp starts at 0x008FF000)
// - 0x00900000 .. 0x07FF0000: 119 MB emulated heap (HeapAlloc / malloc / VirtualAlloc / D3D buffers)
constexpr uint32_t RECOMP_MEM_SIZE = 0x08000000u;
constexpr uint32_t RECOMP_MEM_MASK = 0x07FFFFFFu;

// 1:1 identity-mapped base pointer into WASM linear memory (0x00000000).
// Guest address space occupies 0x00400000 .. 0x07FFFFFF (128 MiB), while the
// WASM host (azangara.wasm + src/Api + dynamically loaded mod.wasm) starts at
// --global-base=134217728 (0x08000000). Because pointers are 1:1, both guest
// and host/mod C++ code dereference each other's 32-bit pointers directly.
extern uint8_t* g_mem;
void Recomp_InitMemBase(void);

static inline uint32_t Recomp_MemLimit(void) {
#ifdef __wasm__
    return (uint32_t)(__builtin_wasm_memory_size(0) << 16);
#else
    return RECOMP_MEM_SIZE;
#endif
}

static inline uint32_t Recomp_ClampAddr(uint32_t addr) {
    const uint32_t limit = Recomp_MemLimit();
    return (addr < limit) ? addr : (0x00001000u + (addr & 0xFFFu));
}

extern uint32_t eax, ecx, edx, ebx, esp, ebp, esi, edi;
extern uint32_t g_seh_frame;

// Lazy flags state
enum FlagOp : uint8_t {
    FOP_NONE = 0,
    FOP_LOGIC8, FOP_LOGIC16, FOP_LOGIC32,
    FOP_ADD8,   FOP_ADD16,   FOP_ADD32,
    FOP_SUB8,   FOP_SUB16,   FOP_SUB32,   // also used for CMP
    FOP_ADC8,   FOP_ADC16,   FOP_ADC32,
    FOP_SBB8,   FOP_SBB16,   FOP_SBB32,
    FOP_INC8,   FOP_INC16,   FOP_INC32,
    FOP_DEC8,   FOP_DEC16,   FOP_DEC32,
    FOP_NEG8,   FOP_NEG16,   FOP_NEG32,
    FOP_EXPLICIT
};

extern uint32_t g_f_res, g_f_a, g_f_b;
extern uint8_t  g_f_op, g_f_cf, g_f_of, g_f_zf, g_f_sf, g_f_pf;

// x87 FPU stack
extern double   g_fpu_st[8];
extern int      g_fpu_top;
extern uint16_t g_fpu_sw, g_fpu_cw;

// Unaligned little-endian memory access helpers into g_mem (full 1:1 WASM linear memory)
static inline uint8_t& MEM8(uint32_t addr) {
    return g_mem[Recomp_ClampAddr(addr)];
}

struct Mem16Proxy {
    uint8_t* p;
    operator uint16_t() const { uint16_t v; memcpy(&v, p, 2); return v; }
    Mem16Proxy& operator=(uint16_t v) { memcpy(p, &v, 2); return *this; }
};
static inline Mem16Proxy MEM16(uint32_t addr) {
    return Mem16Proxy{ &g_mem[Recomp_ClampAddr(addr)] };
}

struct Mem32Proxy {
    uint8_t* p;
    operator uint32_t() const { uint32_t v; memcpy(&v, p, 4); return v; }
    Mem32Proxy& operator=(uint32_t v) { memcpy(p, &v, 4); return *this; }
};
static inline Mem32Proxy MEM32(uint32_t addr) {
    return Mem32Proxy{ &g_mem[Recomp_ClampAddr(addr)] };
}

struct Mem64Proxy {
    uint8_t* p;
    operator uint64_t() const { uint64_t v; memcpy(&v, p, 8); return v; }
    Mem64Proxy& operator=(uint64_t v) { memcpy(p, &v, 8); return *this; }
};
static inline Mem64Proxy MEM64(uint32_t addr) {
    return Mem64Proxy{ &g_mem[Recomp_ClampAddr(addr)] };
}

struct MemF32Proxy {
    uint8_t* p;
    operator float() const { float v; memcpy(&v, p, 4); return v; }
    MemF32Proxy& operator=(float v) { memcpy(p, &v, 4); return *this; }
};
static inline MemF32Proxy MEMF32(uint32_t addr) {
    return MemF32Proxy{ &g_mem[Recomp_ClampAddr(addr)] };
}

struct MemF64Proxy {
    uint8_t* p;
    operator double() const { double v; memcpy(&v, p, 8); return v; }
    MemF64Proxy& operator=(double v) { memcpy(p, &v, 8); return *this; }
};
static inline MemF64Proxy MEMF64(uint32_t addr) {
    return MemF64Proxy{ &g_mem[Recomp_ClampAddr(addr)] };
}

// Stack operations
static inline void PUSH32(uint32_t v) { esp -= 4u; MEM32(esp) = v; }
static inline uint32_t POP32(void)    { uint32_t v = MEM32(esp); esp += 4u; return v; }
static inline void PUSH16(uint16_t v) { esp -= 2u; MEM16(esp) = v; }

// FPU helpers
#define ST(i) (g_fpu_st[(g_fpu_top + (i)) & 7])
static inline void FPU_PUSH(double v) { g_fpu_top = (g_fpu_top - 1) & 7; g_fpu_st[g_fpu_top] = v; }
static inline void FPU_POP(void)      { g_fpu_top = (g_fpu_top + 1) & 7; }
static inline void FPU_CMP(double a, double b) {
    g_fpu_sw &= ~(0x0100u | 0x0400u | 0x4000u); // Clear C0, C2, C3
    if (std::isnan(a) || std::isnan(b)) {
        g_fpu_sw |= (0x0100u | 0x0400u | 0x4000u); // Unordered: C3=1, C2=1, C0=1
    } else if (a == b) {
        g_fpu_sw |= 0x4000u; // C3=1
    } else if (a < b) {
        g_fpu_sw |= 0x0100u; // C0=1
    }
}

// Parity of low byte (1 if even number of set bits)
static inline bool ByteParity(uint8_t v) {
    v ^= v >> 4;
    v ^= v >> 2;
    v ^= v >> 1;
    return (~v & 1) != 0;
}

// Flag evaluation functions
static inline bool EvalCF() {
    switch (g_f_op) {
        case FOP_LOGIC8: case FOP_LOGIC16: case FOP_LOGIC32: return false;
        case FOP_ADD8:   return (g_f_res & 0xFFu) < (g_f_a & 0xFFu);
        case FOP_ADD16:  return (g_f_res & 0xFFFFu) < (g_f_a & 0xFFFFu);
        case FOP_ADD32:  return g_f_res < g_f_a;
        case FOP_SUB8:   return (g_f_a & 0xFFu) < (g_f_b & 0xFFu);
        case FOP_SUB16:  return (g_f_a & 0xFFFFu) < (g_f_b & 0xFFFFu);
        case FOP_SUB32:  return g_f_a < g_f_b;
        case FOP_NEG8:   return (g_f_a & 0xFFu) != 0;
        case FOP_NEG16:  return (g_f_a & 0xFFFFu) != 0;
        case FOP_NEG32:  return g_f_a != 0;
        default:         return g_f_cf != 0;
    }
}

static inline bool EvalZF() {
    switch (g_f_op) {
        case FOP_LOGIC8: case FOP_ADD8: case FOP_SUB8: case FOP_ADC8: case FOP_SBB8: case FOP_INC8: case FOP_DEC8: case FOP_NEG8:
            return (g_f_res & 0xFFu) == 0;
        case FOP_LOGIC16: case FOP_ADD16: case FOP_SUB16: case FOP_ADC16: case FOP_SBB16: case FOP_INC16: case FOP_DEC16: case FOP_NEG16:
            return (g_f_res & 0xFFFFu) == 0;
        case FOP_LOGIC32: case FOP_ADD32: case FOP_SUB32: case FOP_ADC32: case FOP_SBB32: case FOP_INC32: case FOP_DEC32: case FOP_NEG32:
            return g_f_res == 0;
        default:
            return g_f_zf != 0;
    }
}

static inline bool EvalSF() {
    switch (g_f_op) {
        case FOP_LOGIC8: case FOP_ADD8: case FOP_SUB8: case FOP_ADC8: case FOP_SBB8: case FOP_INC8: case FOP_DEC8: case FOP_NEG8:
            return (g_f_res & 0x80u) != 0;
        case FOP_LOGIC16: case FOP_ADD16: case FOP_SUB16: case FOP_ADC16: case FOP_SBB16: case FOP_INC16: case FOP_DEC16: case FOP_NEG16:
            return (g_f_res & 0x8000u) != 0;
        case FOP_LOGIC32: case FOP_ADD32: case FOP_SUB32: case FOP_ADC32: case FOP_SBB32: case FOP_INC32: case FOP_DEC32: case FOP_NEG32:
            return (g_f_res & 0x80000000u) != 0;
        default:
            return g_f_sf != 0;
    }
}

static inline bool EvalOF() {
    switch (g_f_op) {
        case FOP_LOGIC8: case FOP_LOGIC16: case FOP_LOGIC32: return false;
        case FOP_ADD8:  case FOP_ADC8:  return (((~(g_f_a ^ g_f_b)) & (g_f_a ^ g_f_res)) & 0x80u) != 0;
        case FOP_ADD16: case FOP_ADC16: return (((~(g_f_a ^ g_f_b)) & (g_f_a ^ g_f_res)) & 0x8000u) != 0;
        case FOP_ADD32: case FOP_ADC32: return (((~(g_f_a ^ g_f_b)) & (g_f_a ^ g_f_res)) & 0x80000000u) != 0;
        case FOP_SUB8:  case FOP_SBB8:  return (((g_f_a ^ g_f_b) & (g_f_a ^ g_f_res)) & 0x80u) != 0;
        case FOP_SUB16: case FOP_SBB16: return (((g_f_a ^ g_f_b) & (g_f_a ^ g_f_res)) & 0x8000u) != 0;
        case FOP_SUB32: case FOP_SBB32: return (((g_f_a ^ g_f_b) & (g_f_a ^ g_f_res)) & 0x80000000u) != 0;
        case FOP_INC8:  return (g_f_res & 0xFFu) == 0x80u;
        case FOP_INC16: return (g_f_res & 0xFFFFu) == 0x8000u;
        case FOP_INC32: return g_f_res == 0x80000000u;
        case FOP_DEC8:  return (g_f_res & 0xFFu) == 0x7Fu;
        case FOP_DEC16: return (g_f_res & 0xFFFFu) == 0x7FFFu;
        case FOP_DEC32: return g_f_res == 0x7FFFFFFFu;
        case FOP_NEG8:  return (g_f_a & 0xFFu) == 0x80u;
        case FOP_NEG16: return (g_f_a & 0xFFFFu) == 0x8000u;
        case FOP_NEG32: return g_f_a == 0x80000000u;
        default:        return g_f_of != 0;
    }
}

static inline bool EvalPF() {
    if (g_f_op == FOP_EXPLICIT) return g_f_pf != 0;
    return ByteParity((uint8_t)(g_f_res & 0xFFu));
}

// Condition predicates
static inline bool COND_E()  { return EvalZF(); }
static inline bool COND_NE() { return !EvalZF(); }
static inline bool COND_B()  { return EvalCF(); }
static inline bool COND_AE() { return !EvalCF(); }
static inline bool COND_BE() { return EvalCF() || EvalZF(); }
static inline bool COND_A()  { return !EvalCF() && !EvalZF(); }
static inline bool COND_L()  { return EvalSF() != EvalOF(); }
static inline bool COND_GE() { return EvalSF() == EvalOF(); }
static inline bool COND_LE() { return EvalZF() || (EvalSF() != EvalOF()); }
static inline bool COND_G()  { return !EvalZF() && (EvalSF() == EvalOF()); }
static inline bool COND_S()  { return EvalSF(); }
static inline bool COND_NS() { return !EvalSF(); }
static inline bool COND_O()  { return EvalOF(); }
static inline bool COND_P()  { return EvalPF(); }
static inline bool COND_NP() { return !EvalPF(); }

// ALU operations
#define SET_LOGIC8(r)  do { g_f_res = (uint8_t)(r);  g_f_op = FOP_LOGIC8;  } while (0)
#define SET_LOGIC16(r) do { g_f_res = (uint16_t)(r); g_f_op = FOP_LOGIC16; } while (0)
#define SET_LOGIC32(r) do { g_f_res = (uint32_t)(r); g_f_op = FOP_LOGIC32; } while (0)

#define DEF_ALU_OP(BITS, UT, ST, F_ADD, F_SUB, F_ADC, F_SBB, F_LOGIC, F_INC, F_DEC, F_NEG) \
static inline UT ALU_ADD##BITS(UT a, UT b) { UT r = (UT)(a + b); g_f_a = a; g_f_b = b; g_f_res = r; g_f_op = F_ADD; return r; } \
static inline UT ALU_SUB##BITS(UT a, UT b) { UT r = (UT)(a - b); g_f_a = a; g_f_b = b; g_f_res = r; g_f_op = F_SUB; return r; } \
static inline void ALU_CMP##BITS(UT a, UT b) { UT r = (UT)(a - b); g_f_a = a; g_f_b = b; g_f_res = r; g_f_op = F_SUB; } \
static inline UT ALU_ADC##BITS(UT a, UT b) { uint32_t c = EvalCF() ? 1u : 0u; uint64_t full = (uint64_t)a + (uint64_t)b + c; UT r = (UT)full; g_f_a = a; g_f_b = b; g_f_res = r; g_f_cf = (full > (UT)~0u) ? 1 : 0; g_f_op = F_ADC; return r; } \
static inline UT ALU_SBB##BITS(UT a, UT b) { uint32_t c = EvalCF() ? 1u : 0u; uint64_t sub = (uint64_t)b + c; UT r = (UT)(a - (UT)sub); g_f_a = a; g_f_b = b; g_f_res = r; g_f_cf = ((uint64_t)a < sub) ? 1 : 0; g_f_op = F_SBB; return r; } \
static inline UT ALU_AND##BITS(UT a, UT b) { UT r = (UT)(a & b); g_f_res = r; g_f_op = F_LOGIC; return r; } \
static inline UT ALU_OR##BITS(UT a, UT b)  { UT r = (UT)(a | b); g_f_res = r; g_f_op = F_LOGIC; return r; } \
static inline UT ALU_XOR##BITS(UT a, UT b) { UT r = (UT)(a ^ b); g_f_res = r; g_f_op = F_LOGIC; return r; } \
static inline void ALU_TEST##BITS(UT a, UT b) { UT r = (UT)(a & b); g_f_res = r; g_f_op = F_LOGIC; } \
static inline UT ALU_INC##BITS(UT a) { g_f_cf = EvalCF() ? 1 : 0; UT r = (UT)(a + 1u); g_f_a = a; g_f_res = r; g_f_op = F_INC; return r; } \
static inline UT ALU_DEC##BITS(UT a) { g_f_cf = EvalCF() ? 1 : 0; UT r = (UT)(a - 1u); g_f_a = a; g_f_res = r; g_f_op = F_DEC; return r; } \
static inline UT ALU_NEG##BITS(UT a) { UT r = (UT)(0u - a); g_f_a = a; g_f_b = a; g_f_res = r; g_f_op = F_NEG; return r; } \
static inline UT ALU_SHL##BITS(UT a, uint32_t c) { c &= 31u; if (!c) return a; UT r = (UT)(a << c); g_f_cf = ((a >> (BITS - c)) & 1u) ? 1 : 0; g_f_res = r; g_f_zf = (r == 0); g_f_sf = ((ST)r < 0); g_f_pf = ByteParity((uint8_t)r); g_f_of = 0; g_f_op = FOP_EXPLICIT; return r; } \
static inline UT ALU_SHR##BITS(UT a, uint32_t c) { c &= 31u; if (!c) return a; UT r = (UT)(a >> c); g_f_cf = ((a >> (c - 1)) & 1u) ? 1 : 0; g_f_res = r; g_f_zf = (r == 0); g_f_sf = ((ST)r < 0); g_f_pf = ByteParity((uint8_t)r); g_f_of = 0; g_f_op = FOP_EXPLICIT; return r; } \
static inline UT ALU_SAR##BITS(UT a, uint32_t c) { c &= 31u; if (!c) return a; UT r = (UT)(((ST)a) >> c); g_f_cf = ((((ST)a) >> (c - 1)) & 1) ? 1 : 0; g_f_res = r; g_f_zf = (r == 0); g_f_sf = ((ST)r < 0); g_f_pf = ByteParity((uint8_t)r); g_f_of = 0; g_f_op = FOP_EXPLICIT; return r; } \
static inline UT ALU_ROL##BITS(UT a, uint32_t c) { c &= (BITS - 1); if (!c) return a; UT r = (UT)((a << c) | (a >> (BITS - c))); g_f_cf = (r & 1u) ? 1 : 0; return r; }

DEF_ALU_OP(8,  uint8_t,  int8_t,  FOP_ADD8,  FOP_SUB8,  FOP_ADC8,  FOP_SBB8,  FOP_LOGIC8,  FOP_INC8,  FOP_DEC8,  FOP_NEG8)
DEF_ALU_OP(16, uint16_t, int16_t, FOP_ADD16, FOP_SUB16, FOP_ADC16, FOP_SBB16, FOP_LOGIC16, FOP_INC16, FOP_DEC16, FOP_NEG16)
DEF_ALU_OP(32, uint32_t, int32_t, FOP_ADD32, FOP_SUB32, FOP_ADC32, FOP_SBB32, FOP_LOGIC32, FOP_INC32, FOP_DEC32, FOP_NEG32)

static inline uint32_t ALU_SHLD32(uint32_t dst, uint32_t src, uint32_t c) {
    c &= 31u;
    if (!c) return dst;
    uint32_t r = (dst << c) | (src >> (32u - c));
    g_f_res = r; g_f_op = FOP_LOGIC32;
    return r;
}

static inline uint16_t ALU_IMUL2_16(uint16_t a, uint16_t b) {
    int32_t full = (int32_t)(int16_t)a * (int32_t)(int16_t)b;
    uint16_t r = (uint16_t)full;
    g_f_cf = g_f_of = (full != (int32_t)(int16_t)r) ? 1 : 0;
    g_f_zf = (r == 0); g_f_sf = ((int16_t)r < 0); g_f_pf = ByteParity((uint8_t)r); g_f_op = FOP_EXPLICIT;
    return r;
}

static inline uint32_t ALU_IMUL2_32(uint32_t a, uint32_t b) {
    int64_t full = (int64_t)(int32_t)a * (int64_t)(int32_t)b;
    uint32_t r = (uint32_t)full;
    g_f_cf = g_f_of = (full != (int64_t)(int32_t)r) ? 1 : 0;
    g_f_zf = (r == 0); g_f_sf = ((int32_t)r < 0); g_f_pf = ByteParity((uint8_t)r); g_f_op = FOP_EXPLICIT;
    return r;
}

static inline void ALU_IMUL1_32(uint32_t v) {
    int64_t full = (int64_t)(int32_t)eax * (int64_t)(int32_t)v;
    eax = (uint32_t)full;
    edx = (uint32_t)((uint64_t)full >> 32);
    g_f_cf = g_f_of = (full != (int64_t)(int32_t)eax) ? 1 : 0;
    g_f_op = FOP_EXPLICIT;
}

static inline void ALU_MUL1_32(uint32_t v) {
    uint64_t full = (uint64_t)eax * (uint64_t)v;
    eax = (uint32_t)full;
    edx = (uint32_t)(full >> 32);
    g_f_cf = g_f_of = (edx != 0) ? 1 : 0;
    g_f_op = FOP_EXPLICIT;
}

static inline void ALU_DIV1_32(uint32_t v) {
    if (!v) return;
    uint64_t num = ((uint64_t)edx << 32) | eax;
    eax = (uint32_t)(num / v);
    edx = (uint32_t)(num % v);
}

static inline void ALU_IDIV1_32(uint32_t v) {
    if (!v) return;
    int64_t num = (int64_t)(((uint64_t)edx << 32) | eax);
    int32_t d = (int32_t)v;
    eax = (uint32_t)(int32_t)(num / d);
    edx = (uint32_t)(int32_t)(num % d);
}

void ALU_RDTSC(void);
bool Recomp_DispatchLifted(uint32_t target);
void Recomp_CallExternal(uint32_t target);
void Recomp_CallIndirect(uint32_t target);
uint32_t Recomp_Alloc(uint32_t bytes, bool zeroInit = false);
void Recomp_Free(uint32_t ptr);
uint32_t Recomp_Realloc(uint32_t ptr, uint32_t newBytes);
uint32_t Recomp_Msize(uint32_t ptr);
void Recomp_ResetRuntime(void);
std::string Recomp_ResolvePath(const char* rawPath);
