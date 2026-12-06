#include "RecompCpu.h"
#include "D3d8Device.h"
#include "Win32Env.h"
#include "RecompForgeBridge.h"
#include "wasm_forge/WasmCallBridge.h"
#include "gen/RecompDecls.h"
#include <vector>
#include <string>
#include <map>
#include <unordered_map>
#include <algorithm>
#include <ctime>
#include <cctype>
#include <dirent.h>
#include <sys/stat.h>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#include <AL/al.h>
#include <AL/alc.h>
#else
#include <AL/al.h>
#include <AL/alc.h>
#endif

// Bring in stb_vorbis (implementation)
#define STB_VORBIS_NO_PUSHDATA_API
#include "stb_vorbis.c"

// CPU state definitions (1:1 identity-mapped g_mem at WASM address 0)
static volatile uintptr_t g_mem_zero_addr = 0;
uint8_t* g_mem = nullptr;
void Recomp_InitMemBase(void) {
    g_mem = reinterpret_cast<uint8_t*>(g_mem_zero_addr);
}
static struct RecompMemBaseAutoInit {
    RecompMemBaseAutoInit() { Recomp_InitMemBase(); }
} g_recomp_mem_base_auto_init;

uint32_t eax = 0, ecx = 0, edx = 0, ebx = 0, esp = 0x008FF000u, ebp = 0, esi = 0, edi = 0;
uint32_t g_seh_frame = 0xFFFFFFFFu;

uint32_t g_f_res = 0, g_f_a = 0, g_f_b = 0;
uint8_t  g_f_op = FOP_NONE, g_f_cf = 0, g_f_of = 0, g_f_zf = 0, g_f_sf = 0, g_f_pf = 0;

double   g_fpu_st[8] = { 0 };
int      g_fpu_top = 0;
uint16_t g_fpu_sw = 0, g_fpu_cw = 0x027Fu;

static uint64_t g_rdtsc_counter = 1000000ULL;
void ALU_RDTSC(void) {
    g_rdtsc_counter += 500ULL;
    eax = (uint32_t)(g_rdtsc_counter & 0xFFFFFFFFULL);
    edx = (uint32_t)(g_rdtsc_counter >> 32);
}

// --- Emulated Heap Allocator inside g_mem (0x00900000 .. 0x01FF0000) ---
// Each allocation has an 8-byte header at ptr - 8: [uint32_t magic = 0xA2F0BEEF, uint32_t size]
// Free blocks are reused from a segregated free list before bumping g_heap_top.
static uint32_t g_heap_top = 0x00900000u;
static std::vector<uint32_t> g_free_blocks;

uint32_t Recomp_Alloc(uint32_t bytes, bool zeroInit) {
    uint32_t aligned = (bytes + 15u) & ~15u;
    if (aligned < 16u) aligned = 16u;

    for (size_t i = 0; i < g_free_blocks.size(); ++i) {
        uint32_t ptr = g_free_blocks[i];
        uint32_t sz = MEM32(ptr - 4u);
        if (sz >= aligned && sz <= aligned + (aligned >> 1u) + 4096u) {
            g_free_blocks[i] = g_free_blocks.back();
            g_free_blocks.pop_back();
            MEM32(ptr - 8u) = 0xA2F0BEEFu;
            if (zeroInit) memset(&g_mem[ptr], 0, aligned);
            return ptr;
        }
    }

    if (g_heap_top + aligned + 16u >= RECOMP_MEM_SIZE - 0x10000u) {
        return 0;
    }
    uint32_t ptr = g_heap_top + 8u;
    g_heap_top += aligned + 16u;
    MEM32(ptr - 8u) = 0xA2F0BEEFu;
    MEM32(ptr - 4u) = aligned;
    if (zeroInit) memset(&g_mem[ptr], 0, aligned);
    return ptr;
}

void Recomp_Free(uint32_t ptr) {
    if (ptr < 0x00900008u || ptr >= g_heap_top) return;
    if (MEM32(ptr - 8u) == 0xA2F0BEEFu) {
        MEM32(ptr - 8u) = 0xDEAD0000u;
        g_free_blocks.push_back(ptr);
    }
}

uint32_t Recomp_Msize(uint32_t ptr) {
    if (ptr < 0x00900008u || ptr >= g_heap_top) return 0;
    return MEM32(ptr - 4u);
}

uint32_t Recomp_Realloc(uint32_t ptr, uint32_t newBytes) {
    if (!ptr) return Recomp_Alloc(newBytes, false);
    if (!newBytes) { Recomp_Free(ptr); return 0; }
    uint32_t oldSz = Recomp_Msize(ptr);
    if (newBytes <= oldSz) return ptr;
    uint32_t nextPtr = Recomp_Alloc(newBytes, false);
    if (nextPtr && oldSz) {
        memcpy(&g_mem[nextPtr], &g_mem[ptr], std::min(oldSz, newBytes));
        Recomp_Free(ptr);
    }
    return nextPtr;
}

// --- Case-insensitive path normalizer for MEMFS ---
std::string Recomp_ResolvePath(const char* rawPath) {
    if (!rawPath || !*rawPath) return "";
    std::string p;
    for (const char* s = rawPath; *s; ++s) {
        char c = *s;
        if (c == '\\') c = '/';
        p.push_back((char)std::tolower((unsigned char)c));
    }
    while (p.size() >= 2 && p[0] == '.' && p[1] == '/') p.erase(0, 2);
    while (!p.empty() && p[0] == '/') p.erase(0, 1);
    return p;
}

// --- Format string engine reading args from x86 memory (va_list in g_mem) ---
int Recomp_FormatVaList(char* outBuf, size_t maxOut, const char* fmt, uint32_t vaPtr) {
    size_t pos = 0;
    auto putCh = [&](char c) {
        if (pos + 1 < maxOut) outBuf[pos] = c;
        pos++;
    };
    auto putStr = [&](const char* s) {
        while (s && *s) putCh(*s++);
    };

    for (size_t i = 0; fmt[i]; ) {
        if (fmt[i] != '%') {
            putCh(fmt[i++]);
            continue;
        }
        i++; // skip '%'
        if (fmt[i] == '%') {
            putCh('%');
            i++;
            continue;
        }
        char spec[32];
        size_t si = 0;
        spec[si++] = '%';
        while (fmt[i] && si + 3 < sizeof(spec) && strchr("-+0 #0123456789.*", fmt[i])) {
            spec[si++] = fmt[i++];
        }
        if (fmt[i] == 'h' || fmt[i] == 'l' || fmt[i] == 'L') {
            i++;
        }
        char conv = fmt[i] ? fmt[i++] : 'd';
        spec[si++] = conv;
        spec[si] = '\0';

        char tmp[256];
        if (conv == 's') {
            uint32_t sPtr = MEM32(vaPtr); vaPtr += 4u;
            const char* strVal = (sPtr && sPtr < Recomp_MemLimit()) ? (const char*)&g_mem[sPtr] : "(null)";
            snprintf(tmp, sizeof(tmp), spec, strVal);
            putStr(tmp);
        } else if (conv == 'c') {
            int chVal = (int)MEM32(vaPtr); vaPtr += 4u;
            snprintf(tmp, sizeof(tmp), spec, chVal);
            putStr(tmp);
        } else if (conv == 'f' || conv == 'g' || conv == 'e' || conv == 'F' || conv == 'G' || conv == 'E') {
            double dVal = MEMF64(vaPtr); vaPtr += 8u;
            snprintf(tmp, sizeof(tmp), spec, dVal);
            putStr(tmp);
        } else if (conv == 'd' || conv == 'i') {
            int32_t iVal = (int32_t)MEM32(vaPtr); vaPtr += 4u;
            snprintf(tmp, sizeof(tmp), spec, iVal);
            putStr(tmp);
        } else {
            uint32_t uVal = MEM32(vaPtr); vaPtr += 4u;
            snprintf(tmp, sizeof(tmp), spec, uVal);
            putStr(tmp);
        }
    }
    if (maxOut > 0) {
        outBuf[std::min(pos, maxOut - 1)] = '\0';
    }
    return (int)pos;
}

// --- Sscanf engine writing parsed values into x86 memory pointers ---
int Recomp_ScanVaList(const char* src, const char* fmt, uint32_t vaPtr) {
    int assigned = 0;
    const char* s = src;
    const char* f = fmt;
    while (*f && *s) {
        if (std::isspace((unsigned char)*f)) {
            while (std::isspace((unsigned char)*f)) f++;
            while (std::isspace((unsigned char)*s)) s++;
            continue;
        }
        if (*f != '%') {
            if (*f == *s) { f++; s++; continue; }
            break;
        }
        f++; // skip '%'
        if (*f == '%') {
            if (*s == '%') { f++; s++; continue; }
            break;
        }
        bool suppress = (*f == '*');
        if (suppress) f++;
        int width = 0;
        while (std::isdigit((unsigned char)*f)) { width = width * 10 + (*f - '0'); f++; }
        if (*f == 'h' || *f == 'l') f++;
        char conv = *f ? *f++ : 0;
        if (!conv) break;

        if (conv != 'c') {
            while (std::isspace((unsigned char)*s)) s++;
        }
        if (!*s) break;

        uint32_t dstPtr = suppress ? 0 : MEM32(vaPtr);
        if (!suppress) vaPtr += 4u;

        if (conv == 'd' || conv == 'i' || conv == 'u' || conv == 'x' || conv == 'X') {
            char* endp = nullptr;
            int base = (conv == 'x' || conv == 'X') ? 16 : (conv == 'd' ? 10 : 0);
            long val = std::strtol(s, &endp, base);
            if (endp == s) break;
            if (!suppress && dstPtr) { MEM32(dstPtr) = (uint32_t)val; assigned++; }
            s = endp;
        } else if (conv == 'f' || conv == 'g' || conv == 'e') {
            char* endp = nullptr;
            float val = std::strtof(s, &endp);
            if (endp == s) break;
            if (!suppress && dstPtr) { MEMF32(dstPtr) = val; assigned++; }
            s = endp;
        } else if (conv == 's') {
            uint32_t outP = dstPtr;
            int count = 0;
            while (*s && !std::isspace((unsigned char)*s) && (width == 0 || count < width)) {
                if (!suppress && outP) MEM8(outP++) = (uint8_t)*s;
                s++; count++;
            }
            if (!count) break;
            if (!suppress && outP) { MEM8(outP) = 0; assigned++; }
        } else if (conv == 'c') {
            if (!suppress && dstPtr) { MEM8(dstPtr) = (uint8_t)*s; assigned++; }
            s++;
        }
    }
    return assigned;
}

// --- File & Directory tables ---
static std::unordered_map<uint32_t, FILE*> g_files;
static uint32_t g_next_file_handle = 0x100u;
static uint32_t g_game_log_handle = 0u;
static std::string g_game_log_line_buf;

static const uint16_t kLogCp1251Upper[128] = {
    0x0402,0x0403,0x201A,0x0453,0x201E,0x2026,0x2020,0x2021,0x20AC,0x2030,0x0409,0x2039,0x040A,0x040C,0x040B,0x040F,
    0x0452,0x2018,0x2019,0x201C,0x201D,0x2022,0x2013,0x2014,0x0098,0x2122,0x0459,0x203A,0x045A,0x045C,0x045B,0x045F,
    0x00A0,0x040E,0x045E,0x0408,0x00A4,0x0490,0x00A6,0x00A7,0x0401,0x00A9,0x0404,0x00AB,0x00AC,0x00AD,0x00AE,0x0407,
    0x00B0,0x00B1,0x0406,0x0456,0x0491,0x00B5,0x00B6,0x00B7,0x0451,0x2116,0x0454,0x00BB,0x0458,0x0405,0x0455,0x0457,
    0x0410,0x0411,0x0412,0x0413,0x0414,0x0415,0x0416,0x0417,0x0418,0x0419,0x041A,0x041B,0x041C,0x041D,0x041E,0x041F,
    0x0420,0x0421,0x0422,0x0423,0x0424,0x0425,0x0426,0x0427,0x0428,0x0429,0x042A,0x042B,0x042C,0x042D,0x042E,0x042F,
    0x0430,0x0431,0x0432,0x0433,0x0434,0x0435,0x0436,0x0437,0x0438,0x0439,0x043A,0x043B,0x043C,0x043D,0x043E,0x043F,
    0x0440,0x0441,0x0442,0x0443,0x0444,0x0445,0x0446,0x0447,0x0448,0x0449,0x044A,0x044B,0x044C,0x044D,0x044E,0x044F
};

static std::string LogCp1251ToUtf8(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 16);
    for (unsigned char c : s) {
        if (c < 0x80) {
            out.push_back((char)c);
        } else {
            uint16_t u = kLogCp1251Upper[c - 0x80];
            if (u < 0x800) {
                out.push_back((char)(0xC0 | (u >> 6)));
                out.push_back((char)(0x80 | (u & 0x3F)));
            } else {
                out.push_back((char)(0xE0 | (u >> 12)));
                out.push_back((char)(0x80 | ((u >> 6) & 0x3F)));
                out.push_back((char)(0x80 | (u & 0x3F)));
            }
        }
    }
    return out;
}

static void EmitGameLogLine(const std::string& rawLine) {
    if (rawLine.empty()) return;
    std::string utf8 = LogCp1251ToUtf8(rawLine);
    const char* kind = "game";
    if (rawLine.find("ERROR") != std::string::npos || rawLine.find("Error") != std::string::npos) {
        kind = "err";
    } else if (rawLine.find("WARNING") != std::string::npos || rawLine.find("Warning") != std::string::npos) {
        kind = "warn";
    }
#ifdef __EMSCRIPTEN__
    EM_ASM({
        if (window.onAzForgeLog) {
            window.onAzForgeLog(UTF8ToString($0), UTF8ToString($1));
        }
    }, utf8.c_str(), kind);
#else
    (void)utf8;
    (void)kind;
#endif
}

static void ForwardGameLogBytes(const char* data, size_t len) {
    if (!data || !len) return;
    for (size_t i = 0; i < len; ++i) {
        char c = data[i];
        if (c == '\r') continue;
        if (c == '\n') {
            if (!g_game_log_line_buf.empty()) {
                EmitGameLogLine(g_game_log_line_buf);
                g_game_log_line_buf.clear();
            }
        } else if ((unsigned char)c >= 0x20 || c == '\t') {
            if (g_game_log_line_buf.size() < 2048) g_game_log_line_buf.push_back(c);
        }
    }
}

struct FindSession {
    std::string dir;
    std::string ext;
    std::vector<std::pair<std::string, uint32_t>> entries;
    size_t index = 0;
};
static std::unordered_map<uint32_t, FindSession> g_finds;
static uint32_t g_next_find_handle = 1u;

// --- Ogg Vorbis Stream Table (for nsOggReader) ---
struct OggSession {
    stb_vorbis* v = nullptr;
    int channels = 2;
    int sampleRate = 44100;
};
static std::unordered_map<uint32_t, OggSession> g_oggs;

static void FillVorbisStruct(uint32_t vfPtr, OggSession& sess) {
    // nsOggReader reads vi_ptr = *(vfPtr + 0x268), channels = *(vi_ptr + 4), rate = *(vi_ptr + 8)
    uint32_t viPtr = vfPtr + 0x100u;
    MEM32(vfPtr + 0x58u) = 3u; // opened state (>= 2)
    MEM32(vfPtr + 0x268u) = viPtr;
    MEM32(viPtr + 0u) = 0u;
    MEM32(viPtr + 4u) = (uint32_t)sess.channels;
    MEM32(viPtr + 8u) = (uint32_t)sess.sampleRate;
}

// --- CRT & External Helper Dispatcher ---
static uint32_t g_strtok_pos = 0;
static uint32_t g_rand_seed = 1u;
static uint32_t g_errno_addr = 0;
static uint32_t g_ctime_buf = 0;
static uint32_t g_dx_ok_str = 0;

void Recomp_ResetRuntime(void) {
    for (auto& kv : g_files) {
        if (kv.second) std::fclose(kv.second);
    }
    g_files.clear();
    g_next_file_handle = 0x100u;
    g_game_log_handle = 0u;
    g_game_log_line_buf.clear();

    g_finds.clear();
    g_next_find_handle = 1u;

    for (auto& kv : g_oggs) {
        if (kv.second.v) stb_vorbis_close(kv.second.v);
    }
    g_oggs.clear();

    g_heap_top = 0x00900000u;
    g_free_blocks.clear();

    g_strtok_pos = 0;
    g_errno_addr = 0;
    g_ctime_buf = 0;
    g_dx_ok_str = 0;

    eax = ecx = edx = ebx = ebp = esi = edi = 0u;
    esp = 0x008FF000u;
    g_seh_frame = 0xFFFFFFFFu;
    g_f_res = g_f_a = g_f_b = 0u;
    g_f_op = FOP_NONE;
    g_f_cf = g_f_of = g_f_zf = g_f_sf = g_f_pf = 0u;
    memset(g_fpu_st, 0, sizeof(g_fpu_st));
    g_fpu_top = 0;
    g_fpu_sw = 0u;
    g_fpu_cw = 0x027Fu;
}

void Recomp_CallCrtOrHelper(uint32_t target) {
    uint32_t retAddr = POP32();
    auto arg = [&](int i) -> uint32_t { return MEM32(esp + (uint32_t)(i * 4)); };

    switch (target) {
        case 0x0046081Au: // __security_check_cookie
        case 0x0046CF3Cu: // ___security_init_cookie
            return;

        case 0x00461980u: // __alloca_probe / _chkstk
        case 0x0046D450u: // __alloca_probe_16
            esp -= eax;
            return;

        case 0x004611C0u: { // _ftol / Float_ToInt
            int64_t v = (int64_t)ST(0);
            FPU_POP();
            eax = (uint32_t)(v & 0xFFFFFFFFLL);
            edx = (uint32_t)((uint64_t)v >> 32);
            return;
        }
        case 0x00461480u: // _CIsqrt
            ST(0) = std::sqrt(ST(0));
            return;
        case 0x00461610u: // _CIcos
            ST(0) = std::cos(ST(0));
            return;
        case 0x00461740u: // _CIsin
            ST(0) = std::sin(ST(0));
            return;
        case 0x00464080u: { // _CIpow: ST(1) ^ ST(0), pop
            double expVal = ST(0);
            double baseVal = ST(1);
            FPU_POP();
            ST(0) = std::pow(baseVal, expVal);
            return;
        }
        case 0x004611F6u: { // frnd / modf helper
            ST(0) = std::floor(ST(0));
            return;
        }
        case 0x004B2680u: { // floor(double)
            double d = MEMF64(esp);
            FPU_PUSH(std::floor(d));
            return;
        }

        // Memory & String CRT (__cdecl: caller cleans stack)
        case 0x004607A0u: { // memset(dst, val, sz)
            uint32_t dst = arg(0), val = arg(1), sz = arg(2);
            if (dst && sz) memset(&g_mem[Recomp_ClampAddr(dst)], (int)(val & 0xFF), sz);
            eax = dst;
            return;
        }
        case 0x00460DD0u: { // memcpy(dst, src, sz)
            uint32_t dst = arg(0), src = arg(1), sz = arg(2);
            if (dst && src && sz) memcpy(&g_mem[Recomp_ClampAddr(dst)], &g_mem[Recomp_ClampAddr(src)], sz);
            eax = dst;
            return;
        }
        case 0x00462290u: { // memmove(dst, src, sz)
            uint32_t dst = arg(0), src = arg(1), sz = arg(2);
            if (dst && src && sz) memmove(&g_mem[Recomp_ClampAddr(dst)], &g_mem[Recomp_ClampAddr(src)], sz);
            eax = dst;
            return;
        }
        case 0x004B27B0u: { // memchr(buf, ch, cnt)
            uint32_t buf = arg(0), ch = arg(1) & 0xFFu, cnt = arg(2);
            const void* p = memchr(&g_mem[Recomp_ClampAddr(buf)], (int)ch, cnt);
            eax = p ? (uint32_t)(uintptr_t)p : 0u;
            return;
        }
        case 0x00461830u: { // strncpy(dst, src, cnt)
            uint32_t dst = arg(0), src = arg(1), cnt = arg(2);
            if (dst && src && cnt) strncpy((char*)&g_mem[dst], (const char*)&g_mem[src], cnt);
            eax = dst;
            return;
        }
        case 0x004606E0u: { // strncpy_s(dst, dstSz, src, cnt)
            uint32_t dst = arg(0), dstSz = arg(1), src = arg(2), cnt = arg(3);
            if (dst && dstSz) {
                if (src) {
                    size_t copyLen = (cnt == 0xFFFFFFFFu) ? (dstSz - 1) : std::min<size_t>(dstSz - 1, cnt);
                    strncpy((char*)&g_mem[dst], (const char*)&g_mem[src], copyLen);
                    g_mem[dst + copyLen] = 0;
                } else {
                    g_mem[dst] = 0;
                }
            }
            eax = 0;
            return;
        }
        case 0x00461DE0u: { // strncmp(a, b, n)
            uint32_t a = arg(0), b = arg(1), n = arg(2);
            eax = (uint32_t)strncmp((const char*)&g_mem[a], (const char*)&g_mem[b], n);
            return;
        }
        case 0x004613C0u: { // strchr(s, c)
            uint32_t s = arg(0), c = arg(1) & 0xFFu;
            const char* p = s ? strchr((const char*)&g_mem[s], (int)c) : nullptr;
            eax = p ? (uint32_t)(uintptr_t)p : 0u;
            return;
        }
        case 0x00461D70u: { // strrchr(s, c)
            uint32_t s = arg(0), c = arg(1) & 0xFFu;
            const char* p = s ? strrchr((const char*)&g_mem[s], (int)c) : nullptr;
            eax = p ? (uint32_t)(uintptr_t)p : 0u;
            return;
        }
        case 0x00461C00u: { // strstr(s, sub)
            uint32_t s = arg(0), sub = arg(1);
            const char* p = (s && sub) ? strstr((const char*)&g_mem[s], (const char*)&g_mem[sub]) : nullptr;
            eax = p ? (uint32_t)(uintptr_t)p : 0u;
            return;
        }
        case 0x00461DA0u: { // strpbrk(s, accept)
            uint32_t s = arg(0), acc = arg(1);
            const char* p = (s && acc) ? strpbrk((const char*)&g_mem[s], (const char*)&g_mem[acc]) : nullptr;
            eax = p ? (uint32_t)(uintptr_t)p : 0u;
            return;
        }
        case 0x00463D80u: { // strcspn(s, reject)
            uint32_t s = arg(0), rej = arg(1);
            eax = (s && rej) ? (uint32_t)strcspn((const char*)&g_mem[s], (const char*)&g_mem[rej]) : 0u;
            return;
        }
        case 0x00462228u: { // _strlwr(s)
            uint32_t s = arg(0);
            if (s) {
                for (char* p = (char*)&g_mem[s]; *p; ++p) *p = (char)std::tolower((unsigned char)*p);
            }
            eax = s;
            return;
        }
        case 0x004619CCu: { // strtok(str, delim)
            uint32_t s = arg(0), d = arg(1);
            if (s) g_strtok_pos = s;
            if (!g_strtok_pos || !d) { eax = 0; return; }
            const char* delim = (const char*)&g_mem[d];
            while (g_mem[g_strtok_pos] && strchr(delim, g_mem[g_strtok_pos])) g_strtok_pos++;
            if (!g_mem[g_strtok_pos]) { eax = 0; return; }
            uint32_t tok = g_strtok_pos;
            while (g_mem[g_strtok_pos] && !strchr(delim, g_mem[g_strtok_pos])) g_strtok_pos++;
            if (g_mem[g_strtok_pos]) g_mem[g_strtok_pos++] = 0;
            eax = tok;
            return;
        }
        case 0x004619C1u:   // atoi
        case 0x004619ABu: { // atol
            uint32_t s = arg(0);
            eax = s ? (uint32_t)std::atoi((const char*)&g_mem[s]) : 0u;
            return;
        }
        case 0x0046139Du: { // atof
            uint32_t s = arg(0);
            FPU_PUSH(s ? std::atof((const char*)&g_mem[s]) : 0.0);
            return;
        }
        case 0x0046400Du: { // _itoa(val, buf, radix)
            int32_t val = (int32_t)arg(0);
            uint32_t buf = arg(1), radix = arg(2);
            if (buf) {
                if (radix == 16) snprintf((char*)&g_mem[buf], 32, "%x", (uint32_t)val);
                else snprintf((char*)&g_mem[buf], 32, "%d", val);
            }
            eax = buf;
            return;
        }
        case 0x00463D5Fu:   // iswcntrl
        case 0x00463F9Bu: { // iscntrl
            uint32_t c = arg(0);
            eax = (c < 0x20u || c == 0x7Fu) ? 1u : 0u;
            return;
        }

        // Formatting CRT
        case 0x00461135u: { // sprintf(buf, fmt, ...)
            uint32_t buf = arg(0), fmt = arg(1);
            if (buf && fmt) {
                eax = (uint32_t)Recomp_FormatVaList((char*)&g_mem[buf], 4096, (const char*)&g_mem[fmt], esp + 8u);
            } else {
                eax = 0;
            }
            return;
        }
        case 0x0045FF9Cu: { // vsprintf(buf, fmt, va_list)
            uint32_t buf = arg(0), fmt = arg(1), va = arg(2);
            if (buf && fmt) {
                eax = (uint32_t)Recomp_FormatVaList((char*)&g_mem[buf], 4096, (const char*)&g_mem[fmt], va);
            } else {
                eax = 0;
            }
            return;
        }
        case 0x004615A4u: { // sscanf(src, fmt, ...)
            uint32_t src = arg(0), fmt = arg(1);
            if (src && fmt) {
                eax = (uint32_t)Recomp_ScanVaList((const char*)&g_mem[src], (const char*)&g_mem[fmt], esp + 8u);
            } else {
                eax = 0;
            }
            return;
        }

        // Heap CRT
        case 0x00462775u: // malloc
            eax = Recomp_Alloc(arg(0), false);
            return;
        case 0x004777B0u: // calloc
            eax = Recomp_Alloc(arg(0) * arg(1), true);
            return;
        case 0x00471422u: // realloc
            eax = Recomp_Realloc(arg(0), arg(1));
            return;
        case 0x004625F5u: // free
            Recomp_Free(arg(0));
            return;
        case 0x00462683u: // _msize
            eax = Recomp_Msize(arg(0));
            return;

        // File I/O CRT
        case 0x00461D4Au: { // fopen(path, mode)
            uint32_t pPtr = arg(0), mPtr = arg(1);
            std::string path = Recomp_ResolvePath(pPtr ? (const char*)&g_mem[pPtr] : "");
            const char* mode = mPtr ? (const char*)&g_mem[mPtr] : "rb";
            FILE* fp = path.empty() ? nullptr : std::fopen(path.c_str(), mode);
            if (!fp) { eax = 0; return; }
            uint32_t h = g_next_file_handle++;
            g_files[h] = fp;
            if (path == "azangara.log" && mode && (mode[0] == 'w' || mode[0] == 'a')) {
                g_game_log_handle = h;
                g_game_log_line_buf.clear();
            }
            eax = h;
            return;
        }
        case 0x004602BCu: { // fclose(fp)
            uint32_t h = arg(0);
            if (h && h == g_game_log_handle) {
                if (!g_game_log_line_buf.empty()) {
                    EmitGameLogLine(g_game_log_line_buf);
                    g_game_log_line_buf.clear();
                }
                g_game_log_handle = 0u;
            }
            auto it = g_files.find(h);
            if (it != g_files.end()) {
                std::fclose(it->second);
                g_files.erase(it);
            }
            eax = 0;
            return;
        }
        case 0x004605D8u: { // fread(dst, size, count, fp)
            uint32_t dst = arg(0), sz = arg(1), cnt = arg(2), h = arg(3);
            auto it = g_files.find(h);
            if (it != g_files.end() && dst && sz && cnt) {
                eax = (uint32_t)std::fread(&g_mem[dst], sz, cnt, it->second);
            } else {
                eax = 0;
            }
            return;
        }
        case 0x00463486u: { // fwrite(src, size, count, fp)
            uint32_t src = arg(0), sz = arg(1), cnt = arg(2), h = arg(3);
            auto it = g_files.find(h);
            if (it != g_files.end() && src && sz && cnt) {
                size_t written = std::fwrite(&g_mem[src], sz, cnt, it->second);
                if (h == g_game_log_handle && written > 0) {
                    ForwardGameLogBytes((const char*)&g_mem[src], written * sz);
                }
                eax = (uint32_t)written;
            } else {
                eax = 0;
            }
            return;
        }
        case 0x00462B63u: { // fseek(fp, off, origin)
            uint32_t h = arg(0); int32_t off = (int32_t)arg(1); int orig = (int)arg(2);
            auto it = g_files.find(h);
            eax = (it != g_files.end()) ? (uint32_t)std::fseek(it->second, off, orig) : 0xFFFFFFFFu;
            return;
        }
        case 0x00460691u: { // _fseeki64(fp, offLo, offHi, origin)
            uint32_t h = arg(0); int64_t off = (int64_t)(((uint64_t)arg(2) << 32) | arg(1)); int orig = (int)arg(3);
            auto it = g_files.find(h);
            eax = (it != g_files.end()) ? (uint32_t)std::fseek(it->second, (long)off, orig) : 0xFFFFFFFFu;
            return;
        }
        case 0x004601D7u: { // ftell(fp)
            uint32_t h = arg(0);
            auto it = g_files.find(h);
            eax = (it != g_files.end()) ? (uint32_t)std::ftell(it->second) : 0xFFFFFFFFu;
            return;
        }
        case 0x00462A7Du: { // fflush(fp)
            uint32_t h = arg(0);
            auto it = g_files.find(h);
            if (it != g_files.end()) std::fflush(it->second);
            eax = 0;
            return;
        }
        case 0x00461AD9u: { // fprintf(fp, fmt, ...)
            uint32_t h = arg(0), fmt = arg(1);
            char buf[4096];
            int len = fmt ? Recomp_FormatVaList(buf, sizeof(buf), (const char*)&g_mem[fmt], esp + 8u) : 0;
            auto it = g_files.find(h);
            if (it != g_files.end() && len > 0) {
                std::fwrite(buf, 1, (size_t)len, it->second);
                if (h == g_game_log_handle) ForwardGameLogBytes(buf, (size_t)len);
            }
            eax = (uint32_t)len;
            return;
        }
        case 0x00463305u: { // vfprintf(fp, fmt, va)
            uint32_t h = arg(0), fmt = arg(1), va = arg(2);
            char buf[4096];
            int len = fmt ? Recomp_FormatVaList(buf, sizeof(buf), (const char*)&g_mem[fmt], va) : 0;
            auto it = g_files.find(h);
            if (it != g_files.end() && len > 0) {
                std::fwrite(buf, 1, (size_t)len, it->second);
                if (h == g_game_log_handle) ForwardGameLogBytes(buf, (size_t)len);
            }
            eax = (uint32_t)len;
            return;
        }
        case 0x00463593u: { // _mkdir(path)
            uint32_t pPtr = arg(0);
            std::string path = Recomp_ResolvePath(pPtr ? (const char*)&g_mem[pPtr] : "");
            if (!path.empty()) mkdir(path.c_str(), 0777);
            eax = 0;
            return;
        }

        // Directory enumeration (_findfirst64i32 / _findnext64i32 / _findclose)
        case 0x00462F8Bu: { // _findfirst64i32(pattern, finddata*)
            uint32_t patPtr = arg(0), fdPtr = arg(1);
            std::string pat = Recomp_ResolvePath(patPtr ? (const char*)&g_mem[patPtr] : "");
            std::string dir = ".";
            std::string mask = pat;
            size_t slash = pat.rfind('/');
            if (slash != std::string::npos) {
                dir = pat.substr(0, slash);
                mask = pat.substr(slash + 1);
            }
            if (dir.empty()) dir = ".";
            std::string reqExt;
            size_t dot = mask.rfind('.');
            if (dot != std::string::npos && mask.substr(dot) != ".*") {
                reqExt = mask.substr(dot);
            }

            FindSession sess;
            sess.dir = dir;
            sess.ext = reqExt;
            if (DIR* d = opendir(dir.c_str())) {
                while (struct dirent* ent = readdir(d)) {
                    std::string name = ent->d_name;
                    if (name == "." || name == "..") continue;
                    if (!reqExt.empty()) {
                        if (name.size() < reqExt.size() || name.substr(name.size() - reqExt.size()) != reqExt)
                            continue;
                    }
                    std::string full = (dir == ".") ? name : (dir + "/" + name);
                    struct stat st = {};
                    uint32_t attr = 0;
                    if (stat(full.c_str(), &st) == 0 && S_ISDIR(st.st_mode)) attr = 0x10u;
                    sess.entries.push_back({ name, attr });
                }
                closedir(d);
            }
            if (sess.entries.empty()) {
                eax = 0xFFFFFFFFu;
                return;
            }
            if (fdPtr) {
                memset(&g_mem[fdPtr], 0, 0x128);
                MEM32(fdPtr + 0u) = sess.entries[0].second;
                strncpy((char*)&g_mem[fdPtr + 0x24u], sess.entries[0].first.c_str(), 259);
            }
            sess.index = 1;
            uint32_t h = g_next_find_handle++;
            g_finds[h] = std::move(sess);
            eax = h;
            return;
        }
        case 0x004630BBu: { // _findnext64i32(handle, finddata*)
            uint32_t h = arg(0), fdPtr = arg(1);
            auto it = g_finds.find(h);
            if (it == g_finds.end() || it->second.index >= it->second.entries.size()) {
                eax = 0xFFFFFFFFu;
                return;
            }
            auto& entry = it->second.entries[it->second.index++];
            if (fdPtr) {
                memset(&g_mem[fdPtr], 0, 0x128);
                MEM32(fdPtr + 0u) = entry.second;
                strncpy((char*)&g_mem[fdPtr + 0x24u], entry.first.c_str(), 259);
            }
            eax = 0;
            return;
        }
        case 0x00462EFDu: { // _findclose(handle)
            g_finds.erase(arg(0));
            eax = 0;
            return;
        }

        // Misc CRT
        case 0x00460950u: // atexit
            eax = 0;
            return;
        case 0x00461954u: // rand
            g_rand_seed = g_rand_seed * 214013u + 2531011u;
            eax = (g_rand_seed >> 16) & 0x7FFFu;
            return;
        case 0x004628A2u: { // _time64
            uint32_t outPtr = arg(0);
            uint64_t now = (uint64_t)std::time(nullptr);
            if (outPtr) MEM64(outPtr) = now;
            eax = (uint32_t)(now & 0xFFFFFFFFu);
            edx = (uint32_t)(now >> 32);
            return;
        }
        case 0x0046283Fu: { // _ctime64
            if (!g_ctime_buf) g_ctime_buf = Recomp_Alloc(64, true);
            strcpy((char*)&g_mem[g_ctime_buf], "Sun Nov 29 20:00:00 2026\n");
            eax = g_ctime_buf;
            return;
        }
        case 0x0046354Au: { // _errno
            if (!g_errno_addr) g_errno_addr = Recomp_Alloc(16, true);
            eax = g_errno_addr;
            return;
        }
        case 0x00463A02u: // _controlfp
            eax = g_fpu_cw;
            return;
        case 0x00462CB0u: { // qsort(base, num, width, cmp_fn_va)
            uint32_t base = arg(0), num = arg(1), width = arg(2), cmpFn = arg(3);
            if (base && num > 1 && width > 0 && cmpFn) {
                std::vector<uint8_t> tmp(width);
                for (uint32_t i = 0; i < num - 1; ++i) {
                    for (uint32_t j = i + 1; j < num; ++j) {
                        uint32_t pA = base + i * width;
                        uint32_t pB = base + j * width;
                        uint32_t savedEsp = esp;
                        PUSH32(pB);
                        PUSH32(pA);
                        PUSH32(0x007FFFF0u);
                        Recomp_CallIndirect(cmpFn);
                        esp = savedEsp;
                        if ((int32_t)eax > 0) {
                            memcpy(tmp.data(), &g_mem[pA], width);
                            memcpy(&g_mem[pA], &g_mem[pB], width);
                            memcpy(&g_mem[pB], tmp.data(), width);
                        }
                    }
                }
            }
            return;
        }
        case 0x004AFCE9u: { // DXGetErrorString8A(HRESULT) — __stdcall RET 4
            if (!g_dx_ok_str) {
                g_dx_ok_str = Recomp_Alloc(16, true);
                strcpy((char*)&g_mem[g_dx_ok_str], "D3D_OK");
            }
            eax = g_dx_ok_str;
            esp += 4u;
            return;
        }
        case 0x00483510u: { // Direct3DCreate8(UINT) — __stdcall RET 4
            uint32_t sdkVer = arg(0);
            esp += 4u;
            eax = D3d8_Direct3DCreate8(sdkVer);
            return;
        }
        case 0x00483BC9u: { // D3DXCreateTexture (8 args = 32 bytes) — __stdcall RET 32
            uint32_t a0 = arg(0), a1 = arg(1), a2 = arg(2), a3 = arg(3);
            uint32_t a4 = arg(4), a5 = arg(5), a6 = arg(6), a7 = arg(7);
            esp += 32u;
            eax = D3dx8_CreateTexture(a0, a1, a2, a3, a4, a5, a6, a7);
            return;
        }
        case 0x00483C2Fu: { // D3DXLoadSurfaceFromSurface (8 args = 32 bytes) — __stdcall RET 32
            uint32_t a0 = arg(0), a1 = arg(1), a2 = arg(2), a3 = arg(3);
            uint32_t a4 = arg(4), a5 = arg(5), a6 = arg(6), a7 = arg(7);
            esp += 32u;
            eax = D3dx8_LoadSurfaceFromSurface(a0, a1, a2, a3, a4, a5, a6, a7);
            return;
        }
        case 0x004847B2u: { // D3DXCreateTextureFromFileInMemoryEx (15 args = 60 bytes) — __stdcall RET 60
            uint32_t a0  = arg(0),  a1  = arg(1),  a2  = arg(2),  a3  = arg(3),  a4  = arg(4);
            uint32_t a5  = arg(5),  a6  = arg(6),  a7  = arg(7),  a8  = arg(8),  a9  = arg(9);
            uint32_t a10 = arg(10), a11 = arg(11), a12 = arg(12), a13 = arg(13), a14 = arg(14);
            esp += 60u;
            eax = D3dx8_CreateTextureFromFileInMemoryEx(
                a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, a14);
            return;
        }
        case 0x00461A8Du: { // _CxxThrowException(void*, _ThrowInfo*) — __stdcall RET 8
            uint32_t excPtr = arg(0);
            uint32_t lim = Recomp_MemLimit();
            uint32_t msgPtr = (excPtr && excPtr + 4u < lim) ? (uint32_t)MEM32(excPtr) : 0u;
            const char* msg = (msgPtr >= 0x00400000u && msgPtr < lim) ? (const char*)&g_mem[msgPtr] : "";
#ifdef __EMSCRIPTEN__
            EM_ASM({ console.error("[Recomp] Guest _CxxThrowException at 0x" + ($0 >>> 0).toString(16) + ":", UTF8ToString($1)); }, retAddr, msg);
#endif
            esp += 8u;
            eax = 0u;
            return;
        }

        // --- Ogg Vorbis 6 functions called by nsOggReader ---
        case 0x0047E820u: { // ov_open_callbacks(datasource, vf, initial, ibytes, callbacks)
            uint32_t ds = arg(0), vf = arg(1);
            const uint32_t lim = Recomp_MemLimit();
            // In game.exe (sub_0047E250 nsOggReader::StartReading):
            //   ds = arg(0) = nsFile* (+0x104 = dataLen, +0x108 = dataPtr)
            //   vf = arg(1) = nsOggReader* (this, +0x2D0 = nsFile*)
            auto readPkgFile = [lim](uint32_t ptr, uint32_t& outPtr, uint32_t& outLen) -> bool {
                if (!ptr || ptr + 0x10Cu > lim) return false;
                uint32_t len = MEM32(ptr + 0x104u);
                uint32_t buf = MEM32(ptr + 0x108u);
                if (!buf || len < 28u || buf + len > lim) return false;
                // Verify "OggS" container magic (0x5367674F little-endian)
                if (MEM32(buf) != 0x5367674Fu) return false;
                outPtr = buf;
                outLen = len;
                return true;
            };
            uint32_t dataPtr = 0u, dataLen = 0u;
            bool valid = readPkgFile(ds, dataPtr, dataLen);
            if (!valid && ds && ds + 0x2D4u <= lim) {
                uint32_t maybePkg = MEM32(ds + 0x2D0u);
                valid = readPkgFile(maybePkg, dataPtr, dataLen);
            }
            if (!valid && vf && vf + 0x2D4u <= lim) {
                uint32_t maybePkg = MEM32(vf + 0x2D0u);
                valid = readPkgFile(maybePkg, dataPtr, dataLen);
            }
            int err = 0;
            stb_vorbis* v = valid
                ? stb_vorbis_open_memory(&g_mem[dataPtr], (int)dataLen, &err, nullptr)
                : nullptr;
            if (!v) {
#ifdef __EMSCRIPTEN__
                EM_ASM({
                    if (!window._azAudioStats) {
                        var st = {};
                        st.oggOpened = 0;
                        st.oggFailed = 0;
                        st.oggBytes = 0;
                        st.alPlay = 0;
                        window._azAudioStats = st;
                    }
                    window._azAudioStats.oggFailed++;
                    console.warn("[Recomp] ov_open_callbacks failed ds=0x" + ($0 >>> 0).toString(16) + " len=" + $1 + " err=" + $2);
                }, ds, dataLen, err);
#endif
                eax = 0xFFFFFFFFu;
                return;
            }
            auto prev = g_oggs.find(vf);
            if (prev != g_oggs.end() && prev->second.v) {
                stb_vorbis_close(prev->second.v);
            }
            stb_vorbis_info info = stb_vorbis_get_info(v);
            OggSession sess;
            sess.v = v;
            sess.channels = info.channels > 0 ? info.channels : 2;
            sess.sampleRate = info.sample_rate > 0 ? (int)info.sample_rate : 44100;
            FillVorbisStruct(vf, sess);
            g_oggs[vf] = sess;
#ifdef __EMSCRIPTEN__
            EM_ASM({
                if (!window._azAudioStats) {
                    var st = {};
                    st.oggOpened = 0;
                    st.oggFailed = 0;
                    st.oggBytes = 0;
                    st.alPlay = 0;
                    window._azAudioStats = st;
                }
                window._azAudioStats.oggOpened++;
            });
#endif
            eax = 0;
            return;
        }
        case 0x004829F0u: { // ov_read(vf, buffer, length, bigendianp, word, sgned, bitstream)
            uint32_t vf = arg(0), bufPtr = arg(1), byteLen = arg(2), bsPtr = arg(6);
            if (bsPtr) MEM32(bsPtr) = 0;
            auto it = g_oggs.find(vf);
            if (it == g_oggs.end() || !it->second.v || !bufPtr || !byteLen) {
                eax = 0;
                return;
            }
            int numShorts = (int)byteLen / 2;
            int samples = stb_vorbis_get_samples_short_interleaved(
                it->second.v, it->second.channels, (short*)&g_mem[bufPtr], numShorts);
            uint32_t bytesOut = (uint32_t)(samples * it->second.channels * 2);
#ifdef __EMSCRIPTEN__
            if (bytesOut > 0) {
                EM_ASM({
                    if (!window._azAudioStats) {
                        var st = {};
                        st.oggOpened = 0;
                        st.oggFailed = 0;
                        st.oggBytes = 0;
                        st.alPlay = 0;
                        window._azAudioStats = st;
                    }
                    window._azAudioStats.oggBytes += $0;
                }, bytesOut);
            }
#endif
            eax = bytesOut;
            return;
        }
        case 0x00480540u: { // ov_pcm_seek(vf, posLo, posHi)
            uint32_t vf = arg(0), posLo = arg(1);
            auto it = g_oggs.find(vf);
            if (it != g_oggs.end() && it->second.v) {
                if (posLo == 0u) stb_vorbis_seek_start(it->second.v);
                else stb_vorbis_seek(it->second.v, posLo);
            }
            eax = 0;
            return;
        }
        case 0x00482190u: { // ov_pcm_total(vf, i)
            uint32_t vf = arg(0);
            auto it = g_oggs.find(vf);
            uint64_t total = (it != g_oggs.end() && it->second.v)
                ? (uint64_t)stb_vorbis_stream_length_in_samples(it->second.v) : 0ULL;
            eax = (uint32_t)(total & 0xFFFFFFFFULL);
            edx = (uint32_t)(total >> 32);
            return;
        }
        case 0x00482300u: { // ov_info(vf, link)
            uint32_t vf = arg(0);
            eax = vf + 0x100u;
            return;
        }
        case 0x0047E6B0u: { // ov_clear(vf)
            uint32_t vf = arg(0);
            auto it = g_oggs.find(vf);
            if (it != g_oggs.end()) {
                if (it->second.v) stb_vorbis_close(it->second.v);
                g_oggs.erase(it);
            }
            eax = 0;
            return;
        }

        default:
#ifdef __EMSCRIPTEN__
            EM_ASM({ console.warn("[Recomp] Unhandled external call target: 0x" + ($0 >>> 0).toString(16) + " from 0x" + ($1 >>> 0).toString(16)); }, target, retAddr);
#else
            std::fprintf(stderr, "[Recomp] Unhandled external call target: 0x%08X from 0x%08X\n", target, retAddr);
#endif
            break;
    }
    (void)retAddr;
}

void Recomp_CallExternal(uint32_t target) {
    Recomp_CallCrtOrHelper(target);
}

__attribute__((noinline))
void Recomp_CallIndirect(uint32_t target) {
    if (!target || target == RECOMP_RET_SENTINEL) {
        esp += 4u;
        return;
    }
    // Dispatch native WASM host C++ callbacks written into guest vtables, IAT slots,
    // entity->think/touch handlers, global draw/view slots, or Cmd_Register handlers.
    if (WasmBridge::DispatchHostCallback(target)) return;
    if (Win32_DispatchIAT(target)) return;
    if (D3d8_DispatchMethod(target)) return;
    // Fast-path every lifted function reachable along the modal DialogBoxParamA Asyncify stack
    // (including LauncherApi's OrigTramp_* callbacks) so the 2,500-way Recomp_DispatchLifted
    // switch NEVER needs Asyncify instrumentation!
    if (target == 0x0041D360u) { sub_0041D360(); return; }
    if (target == 0x00408BA0u) { sub_00408BA0(); return; }
    if (target == 0x00424520u) { sub_00424520(); return; }
    if (target == 0x00424210u) { sub_00424210(); return; }
    if (target == 0x0040C7E0u) { sub_0040C7E0(); return; }
    if (target == 0x0040C5D0u) { sub_0040C5D0(); return; }
    if (target == 0x0040C3B0u) { sub_0040C3B0(); return; }
    if (target == 0x0040C350u) { sub_0040C350(); return; }
    if (target == 0x00478D50u) { sub_00478D50(); return; }
    if (Recomp_DispatchLifted(target)) return;
    Recomp_CallCrtOrHelper(target);
}
