#include "RecompCpu.h"
#include "Win32Env.h"
#include "D3d8Device.h"
#include <vector>
#include <deque>
#include <string>
#include <unordered_map>
#include <map>
#include <cstring>
#include <cstdio>
#include <chrono>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#include <AL/al.h>
#include <AL/alc.h>
#else
#include <AL/al.h>
#include <AL/alc.h>
#endif

// Defined in RecompRuntime.cpp
std::string Recomp_ResolvePath(const char* rawPath);

namespace {

// ============================================================================
// CP1251 -> UTF-8 + JSON Escaping (for Russian & English Win32 dialog strings)
// ============================================================================
static const uint16_t kCp1251Upper[128] = {
    0x0402,0x0403,0x201A,0x0453,0x201E,0x2026,0x2020,0x2021,0x20AC,0x2030,0x0409,0x2039,0x040A,0x040C,0x040B,0x040F,
    0x0452,0x2018,0x2019,0x201C,0x201D,0x2022,0x2013,0x2014,0x0098,0x2122,0x0459,0x203A,0x045A,0x045C,0x045B,0x045F,
    0x00A0,0x040E,0x045E,0x0408,0x00A4,0x0490,0x00A6,0x00A7,0x0401,0x00A9,0x0404,0x00AB,0x00AC,0x00AD,0x00AE,0x0407,
    0x00B0,0x00B1,0x0406,0x0456,0x0491,0x00B5,0x00B6,0x00B7,0x0451,0x2116,0x0454,0x00BB,0x0458,0x0405,0x0455,0x0457,
    0x0410,0x0411,0x0412,0x0413,0x0414,0x0415,0x0416,0x0417,0x0418,0x0419,0x041A,0x041B,0x041C,0x041D,0x041E,0x041F,
    0x0420,0x0421,0x0422,0x0423,0x0424,0x0425,0x0426,0x0427,0x0428,0x0429,0x042A,0x042B,0x042C,0x042D,0x042E,0x042F,
    0x0430,0x0431,0x0432,0x0433,0x0434,0x0435,0x0436,0x0437,0x0438,0x0439,0x043A,0x043B,0x043C,0x043D,0x043E,0x043F,
    0x0440,0x0441,0x0442,0x0443,0x0444,0x0445,0x0446,0x0447,0x0448,0x0449,0x044A,0x044B,0x044C,0x044D,0x044E,0x044F
};

static bool IsValidUtf8(const std::string& s) {
    size_t i = 0, n = s.size();
    while (i < n) {
        unsigned char c = (unsigned char)s[i];
        if (c < 0x80) { ++i; continue; }
        size_t need = 0;
        if ((c & 0xE0) == 0xC0 && c >= 0xC2) need = 1;
        else if ((c & 0xF0) == 0xE0) need = 2;
        else if ((c & 0xF8) == 0xF0 && c <= 0xF4) need = 3;
        else return false;
        if (i + need >= n) return false;
        for (size_t k = 1; k <= need; ++k) {
            if (((unsigned char)s[i + k] & 0xC0) != 0x80) return false;
        }
        i += need + 1;
    }
    return true;
}

static std::string Cp1251ToUtf8(const std::string& s) {
    if (IsValidUtf8(s)) return s;
    std::string out;
    out.reserve(s.size() * 2);
    for (unsigned char c : s) {
        if (c < 0x80) {
            out.push_back((char)c);
        } else {
            uint16_t u = kCp1251Upper[c - 0x80];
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

static std::string JsonEsc(const std::string& utf8) {
    std::string out = "\"";
    for (unsigned char c : utf8) {
        if (c == '"') out += "\\\"";
        else if (c == '\\') out += "\\\\";
        else if (c == '\n') out += "\\n";
        else if (c == '\r') {}
        else if (c == '\t') out += "\\t";
        else if (c >= 0x20) out.push_back((char)c);
    }
    out.push_back('"');
    return out;
}

static const char* CStrInMem(uint32_t ptr) {
    if (!ptr || ptr >= Recomp_MemLimit()) return "";
    return (const char*)&g_mem[ptr];
}

// ============================================================================
// Monotonic Timer
// ============================================================================
static uint32_t NowMs() {
#ifdef __EMSCRIPTEN__
    static double t0 = 0.0;
    double now = emscripten_get_now();
    if (t0 == 0.0) t0 = now;
    return (uint32_t)(now - t0) + 1000u;
#else
    static auto t0 = std::chrono::steady_clock::now();
    auto dt = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
    return (uint32_t)dt + 1000u;
#endif
}

// ============================================================================
// Virtual Registry (persists settings across Launcher -> Game -> Configure)
// ============================================================================
struct RegValue {
    uint32_t type = 3u;
    std::vector<uint8_t> bytes;
};
static std::unordered_map<uint32_t, std::string> g_regOpenKeys;
static std::map<std::pair<std::string, std::string>, RegValue> g_regStore;
static uint32_t g_nextRegHandle = 0x5000u;

// ============================================================================
// Virtual GDI Objects (for Launcher 512x288 logo bitmap)
// ============================================================================
struct GdiBitmap {
    std::string path;
    int width = 512;
    int height = 288;
};
struct GdiDC {
    uint32_t hwnd = 0;
    uint32_t selectedBmp = 0;
};
static std::unordered_map<uint32_t, GdiBitmap> g_bitmaps;
static std::unordered_map<uint32_t, GdiDC>     g_dcs;
static uint32_t g_nextGdiHandle = 0x7000u;

// ============================================================================
// Virtual Windows, Controls, Dialogs & Input Queue
// ============================================================================
struct WinCtrl {
    uint32_t hwnd = 0;
    uint32_t id = 0;
    std::string cls;     // "button", "checkbox", "groupbox", "edit", "static", "combobox", "bitmap"
    int x = 0, y = 0, w = 0, h = 0;
    uint32_t style = 0;
    bool visible = true;
    bool enabled = true;
    uint32_t checked = 0;
    std::string text;    // raw CP1251/ASCII from game.exe
    std::vector<std::string> comboItems;
    int comboSel = -1;
};

struct WinDialog {
    uint32_t hDlg = 0;
    uint32_t templateId = 0;
    uint32_t dlgProcVa = 0;
    uint32_t initParam = 0;
    int w = 533, h = 353;
    std::string title;
    std::vector<WinCtrl> controls;
    std::string logoPath;
    int logoX = 11, logoY = 13, logoW = 512, logoH = 288;
    bool ended = false;
    uint32_t endResult = 2u;
};

struct WinWindow {
    uint32_t hwnd = 0;
    uint32_t wndProcVa = 0;
    uint32_t style = 0x80CA0000u;
    std::unordered_map<int32_t, uint32_t> longs;
    std::string title = "Azangara";
    int x = 0, y = 0, w = 800, h = 600;
    bool isDialog = false;
    bool isChild = false;
    uint32_t parentDlg = 0;
    uint32_t ctrlId = 0;
};

struct QueuedMsg {
    uint32_t hwnd;
    uint32_t msg;
    uint32_t wParam;
    uint32_t lParam;
    uint32_t time;
    int32_t  ptX;
    int32_t  ptY;
};

struct DialogPendingCmd {
    uint32_t ctrlId;
    uint32_t notifyCode;
    int32_t  extraValue;
};

static std::unordered_map<uint32_t, WinWindow> g_windows;
static std::vector<WinDialog> g_dialogStack;
static std::deque<DialogPendingCmd> g_dlgCmdQueue;
static std::deque<QueuedMsg> g_msgQueue;
static uint32_t g_registeredWndProc = 0x00426060u;
static uint32_t g_mainHwnd = 0;
static uint32_t g_nextHwnd = 0x00010000u;
static bool     g_quitPosted = false;

static uint8_t  g_keyDown[256] = {};
static int32_t  g_mouseX = 400;
static int32_t  g_mouseY = 300;
static bool     g_mouseInside = false;
static int32_t  g_cursorShowCount = 0;

static WinDialog* FindDialog(uint32_t hDlg) {
    for (auto it = g_dialogStack.rbegin(); it != g_dialogStack.rend(); ++it) {
        if (it->hDlg == hDlg) return &(*it);
    }
    return nullptr;
}

static WinCtrl* FindDialogCtrl(uint32_t hDlg, uint32_t ctrlId) {
    WinDialog* d = FindDialog(hDlg);
    if (!d) return nullptr;
    for (auto& c : d->controls) {
        if (c.id == ctrlId) return &c;
    }
    return nullptr;
}

static WinCtrl* FindCtrlByHwnd(uint32_t hwnd) {
    auto it = g_windows.find(hwnd);
    if (it == g_windows.end() || !it->second.isChild) return nullptr;
    return FindDialogCtrl(it->second.parentDlg, it->second.ctrlId);
}

// Helper to call guest __stdcall WNDPROC / DLGPROC(hwnd, msg, wParam, lParam) -> eax
static void (*g_modalTickCb)() = nullptr;

} // namespace

extern "C" __attribute__((noinline))
uint32_t Win32_CallGuestWndProc(uint32_t procVa, uint32_t hwnd, uint32_t msg, uint32_t wParam, uint32_t lParam) {
    if (!procVa) return 0u;
    uint32_t savedEsp = esp;
    uint32_t savedEbx = ebx, savedEsi = esi, savedEdi = edi, savedEbp = ebp;
    esp -= 64u;
    PUSH32(lParam);
    PUSH32(wParam);
    PUSH32(msg);
    PUSH32(hwnd);
    PUSH32(RECOMP_RET_SENTINEL);
    Recomp_CallIndirect(procVa);
    uint32_t ret = eax;
    esp = savedEsp;
    ebx = savedEbx; esi = savedEsi; edi = savedEdi; ebp = savedEbp;
    return ret;
}

namespace {

static void NotifyJsDialogChanged() {
#ifdef __EMSCRIPTEN__
    std::string json = Win32_GetActiveDialogJson();
    EM_ASM({
        if (window.AzOnWin32Dialog) {
            window.AzOnWin32Dialog(UTF8ToString($0));
        }
    }, json.c_str());
#endif
}

static void NotifyJsCursorVisibility(bool visible) {
#ifdef __EMSCRIPTEN__
    EM_ASM({
        if (window.AzOnCursorVisible) {
            window.AzOnCursorVisible($0 !== 0);
        }
    }, visible ? 1 : 0);
#else
    (void)visible;
#endif
}

// ============================================================================
// PE .rsrc Dialog Template Parser (101, 102, 104)
// ============================================================================
static uint32_t FindDialogResourceVa(uint32_t dlgId, uint32_t& outSize) {
    outSize = 0;
    uint32_t e_lfanew = MEM32(0x0040003Cu);
    uint32_t pe = 0x00400000u + e_lfanew;
    uint32_t rsrcRva = MEM32(pe + 0x88u);
    uint32_t rsrcSz  = MEM32(pe + 0x8Cu);
    if (!rsrcRva || !rsrcSz) return 0;
    uint32_t base = 0x00400000u + rsrcRva;

    uint16_t nNamed = MEM16(base + 12u);
    uint16_t nId    = MEM16(base + 14u);
    for (uint32_t i = 0; i < (uint32_t)(nNamed + nId); ++i) {
        uint32_t tid  = MEM32(base + 16u + i * 8u);
        uint32_t toff = MEM32(base + 20u + i * 8u);
        if (tid == 5u && (toff & 0x80000000u)) { // RT_DIALOG = 5
            uint32_t d2 = base + (toff & 0x7FFFFFFFu);
            uint16_t n2n = MEM16(d2 + 12u);
            uint16_t n2i = MEM16(d2 + 14u);
            for (uint32_t j = 0; j < (uint32_t)(n2n + n2i); ++j) {
                uint32_t rid = MEM32(d2 + 16u + j * 8u);
                uint32_t ro2 = MEM32(d2 + 20u + j * 8u);
                if (rid == dlgId && (ro2 & 0x80000000u)) {
                    uint32_t d3 = base + (ro2 & 0x7FFFFFFFu);
                    uint32_t dataOff = MEM32(d3 + 20u);
                    uint32_t dataRva = MEM32(base + dataOff);
                    outSize          = MEM32(base + dataOff + 4u);
                    return 0x00400000u + dataRva;
                }
            }
        }
    }
    return 0;
}

// Convert Win32 8pt MS Sans Serif Dialog Units -> Pixels (1.5x horizontal, 1.625x vertical)
static inline int DuX(int x) { return (x * 3 + 1) / 2; }
static inline int DuY(int y) { return (y * 13 + 4) / 8; }

static bool ParseDialogTemplate(uint32_t templateId, WinDialog& outDlg) {
    uint32_t sz = 0;
    uint32_t va = FindDialogResourceVa(templateId, sz);
    if (!va || !sz) return false;

    uint32_t p = va;
    uint16_t sig = MEM16(p + 2u);
    bool isEx = (sig == 0xFFFFu);
    uint32_t style = 0;
    uint16_t cdit = 0;
    int16_t cx = 355, cy = 217;

    if (isEx) {
        style = MEM32(p + 12u);
        cdit  = MEM16(p + 16u);
        cx    = (int16_t)(uint16_t)MEM16(p + 22u);
        cy    = (int16_t)(uint16_t)MEM16(p + 24u);
        p += 26u;
    } else {
        style = MEM32(p + 0u);
        cdit  = MEM16(p + 8u);
        cx    = (int16_t)(uint16_t)MEM16(p + 14u);
        cy    = (int16_t)(uint16_t)MEM16(p + 16u);
        p += 18u;
    }

    auto readSzOrOrd = [&](uint16_t& outOrd) -> std::string {
        outOrd = 0;
        uint16_t w = MEM16(p);
        if (w == 0x0000u) { p += 2u; return ""; }
        if (w == 0xFFFFu) { outOrd = MEM16(p + 2u); p += 4u; return ""; }
        std::string s;
        while (true) {
            uint16_t ch = MEM16(p);
            p += 2u;
            if (ch == 0u) break;
            if (ch < 0x80u) {
                s.push_back((char)ch);
            } else {
                // Map UTF-16LE Cyrillic back to CP1251 for internal consistency with SetWindowTextA
                char mapped = '?';
                for (int k = 0; k < 128; ++k) {
                    if (kCp1251Upper[k] == ch) { mapped = (char)(0x80 + k); break; }
                }
                s.push_back(mapped);
            }
        }
        return s;
    };

    uint16_t dummyOrd = 0;
    (void)readSzOrOrd(dummyOrd); // menu
    (void)readSzOrOrd(dummyOrd); // windowClass
    outDlg.title = readSzOrOrd(dummyOrd);

    if (style & 0x40u) { // DS_SETFONT
        p += isEx ? 6u : 2u;
        (void)readSzOrOrd(dummyOrd); // font name
    }

    outDlg.w = DuX(cx);
    outDlg.h = DuY(cy);
    outDlg.templateId = templateId;
    outDlg.controls.clear();

    for (uint16_t i = 0; i < cdit; ++i) {
        p = (p + 3u) & ~3u;
        uint32_t ist = 0, cid = 0;
        int16_t ix = 0, iy = 0, icx = 0, icy = 0;
        if (isEx) {
            ist = MEM32(p + 8u);
            ix  = (int16_t)(uint16_t)MEM16(p + 12u);
            iy  = (int16_t)(uint16_t)MEM16(p + 14u);
            icx = (int16_t)(uint16_t)MEM16(p + 16u);
            icy = (int16_t)(uint16_t)MEM16(p + 18u);
            cid = MEM32(p + 20u);
            p += 24u;
        } else {
            ist = MEM32(p + 0u);
            ix  = (int16_t)(uint16_t)MEM16(p + 8u);
            iy  = (int16_t)(uint16_t)MEM16(p + 10u);
            icx = (int16_t)(uint16_t)MEM16(p + 12u);
            icy = (int16_t)(uint16_t)MEM16(p + 14u);
            cid = MEM16(p + 16u);
            p += 18u;
        }
        uint16_t clsOrd = 0, txtOrd = 0;
        std::string clsStr = readSzOrOrd(clsOrd);
        std::string txtStr = readSzOrOrd(txtOrd);
        uint16_t extraCount = MEM16(p);
        p += 2u + extraCount;

        WinCtrl ctrl;
        ctrl.hwnd = g_nextHwnd++;
        ctrl.id = cid;
        ctrl.style = ist;
        ctrl.visible = (ist & 0x10000000u) != 0; // WS_VISIBLE
        ctrl.enabled = (ist & 0x08000000u) == 0; // !WS_DISABLED
        ctrl.x = DuX(ix);
        ctrl.y = DuY(iy);
        ctrl.w = DuX(icx);
        ctrl.h = DuY(icy);
        ctrl.text = txtStr;

        if (clsOrd == 0x0080u) {
            uint32_t bs = ist & 0x0Fu;
            if (bs == 7u) ctrl.cls = "groupbox";
            else if (bs == 2u || bs == 3u) ctrl.cls = "checkbox";
            else ctrl.cls = "button";
        } else if (clsOrd == 0x0081u) {
            ctrl.cls = "edit";
        } else if (clsOrd == 0x0082u) {
            ctrl.cls = ((ist & 0x1Fu) == 0x0Eu) ? "bitmap" : "static";
        } else if (clsOrd == 0x0085u) {
            ctrl.cls = "combobox";
            ctrl.h = 22; // collapsed combobox bar height in pixels (icx/icy in Win32 holds dropdown height)
        } else {
            ctrl.cls = clsStr.empty() ? "static" : clsStr;
        }

        WinWindow cw;
        cw.hwnd = ctrl.hwnd;
        cw.style = ist;
        cw.x = ctrl.x; cw.y = ctrl.y; cw.w = ctrl.w; cw.h = ctrl.h;
        cw.title = ctrl.text;
        cw.isChild = true;
        cw.parentDlg = outDlg.hDlg;
        cw.ctrlId = ctrl.id;
        g_windows[ctrl.hwnd] = cw;

        outDlg.controls.push_back(std::move(ctrl));
    }
    return true;
}

// ============================================================================
// IAT Table Registration & Handlers
// ============================================================================
struct IatEntry {
    std::string dll;
    std::string name;
    uint32_t    iatVa = 0;
    uint32_t    thunkVa = 0;
};
static std::vector<IatEntry> g_iatEntries;

static inline uint32_t IatArg(uint32_t i) { return MEM32(esp + 4u + i * 4u); }
static inline float    IatArgF(uint32_t i) { return MEMF32(esp + 4u + i * 4u); }

} // namespace

// Runs a modal Win32 dialog from PE .rsrc, invoking game.exe's real DialogProc!
extern "C" __attribute__((noinline))
uint32_t Win32_RunDialogBoxParamA(uint32_t hInstance, uint32_t lpTemplate, uint32_t hWndParent, uint32_t lpDialogFunc, uint32_t dwInitParam) {
    (void)hInstance; (void)hWndParent;
    uint32_t dlgId = (lpTemplate < 0x10000u) ? lpTemplate : 102u;

    WinDialog dlg;
    dlg.hDlg = g_nextHwnd++;
    dlg.dlgProcVa = lpDialogFunc;
    dlg.initParam = dwInitParam;

    WinWindow dw;
    dw.hwnd = dlg.hDlg;
    dw.wndProcVa = lpDialogFunc;
    dw.isDialog = true;
    g_windows[dlg.hDlg] = dw;

    ParseDialogTemplate(dlgId, dlg);
    g_windows[dlg.hDlg].w = dlg.w;
    g_windows[dlg.hDlg].h = dlg.h;
    g_windows[dlg.hDlg].title = dlg.title;

    g_dialogStack.push_back(std::move(dlg));
    uint32_t thisHDlg = g_dialogStack.back().hDlg;

    // 1. WM_INITDIALOG (0x0110) — game.exe populates combos, localized captions, and loads logo!
    Win32_CallGuestWndProc(lpDialogFunc, thisHDlg, 0x0110u, 0u, dwInitParam);
    // 2. WM_PAINT (0x000F) — game.exe BitBlts the logo onto the dialog DC!
    Win32_CallGuestWndProc(lpDialogFunc, thisHDlg, 0x000Fu, 0u, 0u);

    if (g_modalTickCb) g_modalTickCb();
    NotifyJsDialogChanged();

#ifdef __EMSCRIPTEN__
    // Check if automated test mode requested immediate PLAY
    int autoPlay = EM_ASM_INT({ return window.AzAutoPlayLauncher ? 1 : 0; });
    if (autoPlay && dlgId == 102u) {
        WinDialog* cur = FindDialog(thisHDlg);
        if (cur && !cur->ended) {
            WinCtrl* runBtn = FindDialogCtrl(thisHDlg, 1011u);
            Win32_CallGuestWndProc(lpDialogFunc, thisHDlg, 0x0111u, 1011u, runBtn ? runBtn->hwnd : 0u);
        }
    }

    while (true) {
        WinDialog* cur = FindDialog(thisHDlg);
        if (!cur || cur->ended) break;

        // Pull any queued JS dialog commands safely on our active C++ stack
        while (g_dialogStack.back().hDlg == thisHDlg) {
            int packed = EM_ASM_INT({
                if (!window._azDlgCmdQueue || !window._azDlgCmdQueue.length) return -1;
                var item = window._azDlgCmdQueue.shift();
                window._azLastDlgExtra = item.extra | 0;
                return ((item.notify & 0x7FFF) << 16) | (item.id & 0xFFFF);
            });
            if (packed < 0) break;
            int extra = EM_ASM_INT({ return window._azLastDlgExtra | 0; });
            g_dlgCmdQueue.push_back(DialogPendingCmd{
                (uint32_t)(packed & 0xFFFF),
                (uint32_t)((packed >> 16) & 0x7FFF),
                (int32_t)extra
            });
        }

        if (g_modalTickCb && g_dialogStack.back().hDlg == thisHDlg) {
            g_modalTickCb();
        }

        cur = FindDialog(thisHDlg);
        if (!cur || cur->ended) break;

        bool changed = false;
        while (!g_dlgCmdQueue.empty()) {
            // Only process commands when we are the topmost modal dialog!
            if (g_dialogStack.back().hDlg != thisHDlg) break;
            DialogPendingCmd cmd = g_dlgCmdQueue.front();
            g_dlgCmdQueue.pop_front();

            WinCtrl* ctrl = FindDialogCtrl(thisHDlg, cmd.ctrlId);
            if (ctrl) {
                if (ctrl->cls == "combobox" && cmd.notifyCode == 1u) { // CBN_SELCHANGE
                    ctrl->comboSel = cmd.extraValue;
                } else if (ctrl->cls == "checkbox" && cmd.notifyCode == 0u) {
                    ctrl->checked = ctrl->checked ? 0u : 1u;
                }
            }
            uint32_t wParam = (cmd.notifyCode << 16u) | (cmd.ctrlId & 0xFFFFu);
            uint32_t lParam = ctrl ? ctrl->hwnd : 0u;
            Win32_CallGuestWndProc(lpDialogFunc, thisHDlg, 0x0111u, wParam, lParam); // WM_COMMAND
            cur = FindDialog(thisHDlg);
            if (cur && !cur->ended) {
                Win32_CallGuestWndProc(lpDialogFunc, thisHDlg, 0x000Fu, 0u, 0u); // refresh logo if language changed!
            }
            changed = true;
            if (!cur || cur->ended) break;
        }
        if (changed) NotifyJsDialogChanged();

        cur = FindDialog(thisHDlg);
        if (!cur || cur->ended) break;
        emscripten_sleep(16);
    }
#endif

    uint32_t res = 2u;
    if (!g_dialogStack.empty() && g_dialogStack.back().hDlg == thisHDlg) {
        res = g_dialogStack.back().endResult;
        for (const auto& c : g_dialogStack.back().controls) g_windows.erase(c.hwnd);
        g_windows.erase(thisHDlg);
        g_dialogStack.pop_back();
    }
    NotifyJsDialogChanged();
    return res;
}

namespace {

// Cached OpenAL string buffer inside g_mem
static uint32_t g_alStrBufVa = 0;
static ALCdevice*  g_alDevice = nullptr;
static ALCcontext* g_alContext = nullptr;

} // namespace

extern "C" __attribute__((noinline))
void Win32_HandleIatCall(uint32_t entryIdx) {
    const IatEntry& ent = g_iatEntries[entryIdx];
    const std::string& fn = ent.name;

    // --- OpenAL32.dll (__cdecl: caller cleans arguments, we only pop return address!) ---
    if (ent.dll == "OpenAL32.dll") {
        if (fn == "alcOpenDevice") {
            // Always open default WebAudio OpenAL device (ignore Win32 "DirectSound3D" string)
            g_alDevice = alcOpenDevice(nullptr);
            eax = g_alDevice ? (uint32_t)(uintptr_t)g_alDevice : 1u;
        } else if (fn == "alcCloseDevice") {
            if (g_alDevice) { alcCloseDevice(g_alDevice); g_alDevice = nullptr; }
            eax = 1u;
        } else if (fn == "alcCreateContext") {
            g_alContext = g_alDevice ? alcCreateContext(g_alDevice, nullptr) : nullptr;
#ifdef __EMSCRIPTEN__
            EM_ASM({
                window._azResumeAudio = function () {
                    if (typeof AL === "undefined" || !AL.contexts) return null;
                    var states = [];
                    var playing = 0;
                    AL.contexts.forEach(function (ctx) {
                        if (ctx && ctx.audioCtx) {
                            if (ctx.audioCtx.state === "suspended") {
                                ctx.audioCtx.resume().catch(function () {});
                            }
                            states.push(ctx.audioCtx.state);
                            if (ctx.sources) {
                                ctx.sources.forEach(function (src) {
                                    if (src && src.state === 0x1012) playing++;
                                });
                            }
                        }
                    });
                    var out = {};
                    out.states = states;
                    out.playing = playing;
                    return out;
                };
            });
#endif
            eax = g_alContext ? (uint32_t)(uintptr_t)g_alContext : 1u;
        } else if (fn == "alcMakeContextCurrent") {
            eax = g_alContext ? (uint32_t)alcMakeContextCurrent(g_alContext) : 1u;
        } else if (fn == "alcProcessContext") {
            if (g_alContext) alcProcessContext(g_alContext);
            eax = 0u;
        } else if (fn == "alcSuspendContext") {
            if (g_alContext) alcSuspendContext(g_alContext);
            eax = 0u;
        } else if (fn == "alcDestroyContext") {
            if (g_alContext) { alcDestroyContext(g_alContext); g_alContext = nullptr; }
            eax = 0u;
        } else if (fn == "alcGetError") {
            eax = g_alDevice ? (uint32_t)alcGetError(g_alDevice) : 0u;
        } else if (fn == "alGetError") {
            eax = g_alContext ? (uint32_t)alGetError() : 0u;
        } else if (fn == "alGetString") {
            if (!g_alStrBufVa) g_alStrBufVa = Recomp_Alloc(128u, true);
            const char* s = alGetString((ALenum)IatArg(0));
            strncpy((char*)&g_mem[g_alStrBufVa], s ? s : "WebAudio OpenAL", 127);
            eax = g_alStrBufVa;
        } else if (fn == "alGenBuffers") {
            ALsizei n = (ALsizei)IatArg(0);
            uint32_t outPtr = IatArg(1);
            if (n > 0 && outPtr) alGenBuffers(n, (ALuint*)&g_mem[Recomp_ClampAddr(outPtr)]);
        } else if (fn == "alDeleteBuffers") {
            ALsizei n = (ALsizei)IatArg(0);
            uint32_t inPtr = IatArg(1);
            if (n > 0 && inPtr) alDeleteBuffers(n, (const ALuint*)&g_mem[Recomp_ClampAddr(inPtr)]);
        } else if (fn == "alBufferData") {
            ALuint buf = (ALuint)IatArg(0);
            ALenum fmt = (ALenum)IatArg(1);
            uint32_t dataPtr = IatArg(2);
            ALsizei sz = (ALsizei)IatArg(3);
            ALsizei freq = (ALsizei)IatArg(4);
            if (buf && dataPtr && sz > 0) {
                alBufferData(buf, fmt, &g_mem[Recomp_ClampAddr(dataPtr)], sz, freq);
            }
        } else if (fn == "alGenSources") {
            ALsizei n = (ALsizei)IatArg(0);
            uint32_t outPtr = IatArg(1);
            if (n > 0 && outPtr) alGenSources(n, (ALuint*)&g_mem[Recomp_ClampAddr(outPtr)]);
        } else if (fn == "alDeleteSources") {
            ALsizei n = (ALsizei)IatArg(0);
            uint32_t inPtr = IatArg(1);
            if (n > 0 && inPtr) alDeleteSources(n, (const ALuint*)&g_mem[Recomp_ClampAddr(inPtr)]);
        } else if (fn == "alSourceQueueBuffers") {
            ALuint src = (ALuint)IatArg(0);
            ALsizei n  = (ALsizei)IatArg(1);
            uint32_t ptr = IatArg(2);
            if (src && n > 0 && ptr) alSourceQueueBuffers(src, n, (const ALuint*)&g_mem[Recomp_ClampAddr(ptr)]);
        } else if (fn == "alSourceUnqueueBuffers") {
            ALuint src = (ALuint)IatArg(0);
            ALsizei n  = (ALsizei)IatArg(1);
            uint32_t ptr = IatArg(2);
            if (src && n > 0 && ptr) alSourceUnqueueBuffers(src, n, (ALuint*)&g_mem[Recomp_ClampAddr(ptr)]);
        } else if (fn == "alGetSourcei") {
            ALuint src = (ALuint)IatArg(0);
            ALenum p   = (ALenum)IatArg(1);
            uint32_t outPtr = IatArg(2);
            ALint val = 0;
            if (src) alGetSourcei(src, p, &val);
            if (outPtr) MEM32(outPtr) = (uint32_t)val;
        } else if (fn == "alSourcei") {
            alSourcei((ALuint)IatArg(0), (ALenum)IatArg(1), (ALint)IatArg(2));
        } else if (fn == "alSourcef") {
            alSourcef((ALuint)IatArg(0), (ALenum)IatArg(1), IatArgF(2));
        } else if (fn == "alSource3f") {
            alSource3f((ALuint)IatArg(0), (ALenum)IatArg(1), IatArgF(2), IatArgF(3), IatArgF(4));
        } else if (fn == "alSourcePlay") {
            ALuint src = (ALuint)IatArg(0);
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
                window._azAudioStats.alPlay++;
                if (typeof AL !== "undefined" && AL.currentCtx && AL.currentCtx.audioCtx && AL.currentCtx.audioCtx.state === "suspended") {
                    AL.currentCtx.audioCtx.resume().catch(function () {});
                }
            });
#endif
            alSourcePlay(src);
        } else if (fn == "alSourcePause") {
            alSourcePause((ALuint)IatArg(0));
        } else if (fn == "alSourceStop") {
            alSourceStop((ALuint)IatArg(0));
        } else if (fn == "alListener3f") {
            alListener3f((ALenum)IatArg(0), IatArgF(1), IatArgF(2), IatArgF(3));
        } else if (fn == "alListenerfv") {
            uint32_t ptr = IatArg(1);
            if (ptr) alListenerfv((ALenum)IatArg(0), (const ALfloat*)&g_mem[Recomp_ClampAddr(ptr)]);
        }
        esp += 4u; // __cdecl: pop return address only!
        return;
    }

    // --- d3d8.dll ---
    if (fn == "Direct3DCreate8") {
        eax = D3d8_Direct3DCreate8(IatArg(0));
        esp += 4u + 4u;
        return;
    }

    // --- WINMM.dll (__stdcall) ---
    if (fn == "timeGetTime")     { eax = NowMs(); esp += 4u; return; }
    if (fn == "timeBeginPeriod") { eax = 0u; esp += 4u + 4u; return; }
    if (fn == "joyGetNumDevs")   { eax = 0u; esp += 4u; return; }
    if (fn == "joySetCapture")   { eax = 165u; esp += 4u + 16u; return; }
    if (fn == "joyReleaseCapture") { eax = 0u; esp += 4u + 4u; return; }
    if (fn == "joyGetPos")       { eax = 165u; esp += 4u + 8u; return; }
    if (fn == "joyGetDevCapsA")  { eax = 165u; esp += 4u + 12u; return; }

    // --- ADVAPI32.dll (__stdcall) ---
    if (fn == "RegOpenKeyA") {
        std::string sub = CStrInMem(IatArg(1));
        uint32_t phk = IatArg(2);
        uint32_t h = g_nextRegHandle++;
        g_regOpenKeys[h] = sub;
        if (phk) MEM32(phk) = h;
        eax = 0u;
        esp += 4u + 12u;
        return;
    }
    if (fn == "RegCreateKeyExA") {
        std::string sub = CStrInMem(IatArg(1));
        uint32_t phk = IatArg(7), pDisp = IatArg(8);
        uint32_t h = g_nextRegHandle++;
        g_regOpenKeys[h] = sub;
        if (phk) MEM32(phk) = h;
        if (pDisp) MEM32(pDisp) = 1u;
        eax = 0u;
        esp += 4u + 36u;
        return;
    }
    if (fn == "RegQueryValueExA") {
        uint32_t hk = IatArg(0), namePtr = IatArg(1), pType = IatArg(3), pData = IatArg(4), pcbData = IatArg(5);
        auto kit = g_regOpenKeys.find(hk);
        std::string keyPath = (kit != g_regOpenKeys.end()) ? kit->second : "";
        std::string valName = CStrInMem(namePtr);
        auto vit = g_regStore.find({ keyPath, valName });
        if (vit == g_regStore.end()) {
            eax = 2u; // ERROR_FILE_NOT_FOUND
        } else {
            const RegValue& rv = vit->second;
            if (pType) MEM32(pType) = rv.type;
            uint32_t avail = pcbData ? (uint32_t)MEM32(pcbData) : 0u;
            if (pcbData) MEM32(pcbData) = (uint32_t)rv.bytes.size();
            if (pData && avail >= rv.bytes.size() && !rv.bytes.empty()) {
                memcpy(&g_mem[Recomp_ClampAddr(pData)], rv.bytes.data(), rv.bytes.size());
            }
            eax = 0u;
        }
        esp += 4u + 24u;
        return;
    }
    if (fn == "RegSetValueExA") {
        uint32_t hk = IatArg(0), namePtr = IatArg(1), dwType = IatArg(3), pData = IatArg(4), cbData = IatArg(5);
        auto kit = g_regOpenKeys.find(hk);
        std::string keyPath = (kit != g_regOpenKeys.end()) ? kit->second : "";
        std::string valName = CStrInMem(namePtr);
        RegValue rv;
        rv.type = dwType;
        if (pData && cbData > 0 && pData + cbData <= Recomp_MemLimit()) {
            rv.bytes.assign(&g_mem[pData], &g_mem[pData + cbData]);
        }
        g_regStore[{ keyPath, valName }] = std::move(rv);
        eax = 0u;
        esp += 4u + 24u;
        return;
    }
    if (fn == "RegCloseKey") {
        g_regOpenKeys.erase(IatArg(0));
        eax = 0u;
        esp += 4u + 4u;
        return;
    }

    // --- GDI32.dll (__stdcall) ---
    if (fn == "CreateCompatibleDC") {
        uint32_t h = g_nextGdiHandle++;
        g_dcs[h] = GdiDC{ 0, 0 };
        eax = h;
        esp += 4u + 4u;
        return;
    }
    if (fn == "DeleteDC") {
        g_dcs.erase(IatArg(0));
        eax = 1u;
        esp += 4u + 4u;
        return;
    }
    if (fn == "DeleteObject") {
        g_bitmaps.erase(IatArg(0));
        eax = 1u;
        esp += 4u + 4u;
        return;
    }
    if (fn == "SelectObject") {
        uint32_t hdc = IatArg(0), hobj = IatArg(1);
        uint32_t prev = 0;
        auto it = g_dcs.find(hdc);
        if (it != g_dcs.end()) {
            prev = it->second.selectedBmp;
            it->second.selectedBmp = hobj;
        }
        eax = prev ? prev : 1u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "BitBlt") {
        uint32_t dstDc = IatArg(0);
        int x = (int)IatArg(1), y = (int)IatArg(2), cx = (int)IatArg(3), cy = (int)IatArg(4);
        uint32_t srcDc = IatArg(5);
        auto dit = g_dcs.find(dstDc);
        auto sit = g_dcs.find(srcDc);
        if (dit != g_dcs.end() && sit != g_dcs.end()) {
            auto bit = g_bitmaps.find(sit->second.selectedBmp);
            WinDialog* dlg = FindDialog(dit->second.hwnd);
            if (dlg && bit != g_bitmaps.end()) {
                dlg->logoPath = bit->second.path;
                dlg->logoX = x;
                dlg->logoY = y;
                dlg->logoW = (cx > 0) ? cx : bit->second.width;
                dlg->logoH = (cy > 0) ? cy : bit->second.height;
            }
        }
        eax = 1u;
        esp += 4u + 36u;
        return;
    }
    if (fn == "GetDeviceCaps") {
        int idx = (int)IatArg(1);
        if (idx == 8) eax = 1920u;       // HORZRES (desktop width)
        else if (idx == 10) eax = 1080u; // VERTRES (desktop height)
        else if (idx == 12) eax = 32u;   // BITSPIXEL
        else eax = 96u;
        esp += 4u + 8u;
        return;
    }

    // --- KERNEL32.dll (__stdcall) ---
    if (fn == "GetModuleHandleA") {
        eax = 0x00400000u;
        esp += 4u + 4u;
        return;
    }
    if (fn == "GetVersionExA") {
        uint32_t p = IatArg(0);
        if (p) {
            MEM32(p + 0x04) = 5u; // WinXP 5.1
            MEM32(p + 0x08) = 1u;
            MEM32(p + 0x0C) = 2600u;
            MEM32(p + 0x10) = 2u; // VER_PLATFORM_WIN32_NT
        }
        eax = 1u;
        esp += 4u + 4u;
        return;
    }
    if (fn == "Sleep") {
        eax = 0u;
        esp += 4u + 4u;
        return;
    }
    if (fn == "WaitForSingleObject") {
        eax = 0u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "FormatMessageA") {
        uint32_t lpBuf = IatArg(4), nSize = IatArg(5);
        if (lpBuf && nSize > 0) strncpy((char*)&g_mem[Recomp_ClampAddr(lpBuf)], "OK", nSize);
        eax = 2u;
        esp += 4u + 28u;
        return;
    }

    // --- SHELL32.dll (__stdcall) ---
    if (fn == "ShellExecuteA") {
        const char* fileOrUrl = CStrInMem(IatArg(2));
#ifdef __EMSCRIPTEN__
        EM_ASM({ console.info("[ShellExecuteA]", UTF8ToString($0)); }, fileOrUrl);
#else
        (void)fileOrUrl;
#endif
        eax = 42u; // > 32 means success
        esp += 4u + 24u;
        return;
    }

    // --- USER32.dll (__stdcall) ---
    if (fn == "LoadCursorA" || fn == "LoadIconA") {
        eax = 0x00010011u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "LoadImageA") {
        // (hInst, name, type, cx, cy, fuLoad)
        std::string resolved = Recomp_ResolvePath(CStrInMem(IatArg(1)));
        int cx = (int)IatArg(3), cy = (int)IatArg(4);
        FILE* fp = resolved.empty() ? nullptr : std::fopen(resolved.c_str(), "rb");
        if (!fp) {
            eax = 0u;
        } else {
            std::fclose(fp);
            uint32_t hBmp = g_nextGdiHandle++;
            g_bitmaps[hBmp] = GdiBitmap{ resolved, cx > 0 ? cx : 512, cy > 0 ? cy : 288 };
            eax = hBmp;
        }
        esp += 4u + 24u;
        return;
    }
    if (fn == "RegisterClassA") {
        uint32_t wc = IatArg(0);
        if (wc) g_registeredWndProc = MEM32(wc + 0x04);
        eax = 1u;
        esp += 4u + 4u;
        return;
    }
    if (fn == "UnregisterClassA") {
        eax = 1u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "CreateWindowExA") {
        // (exStyle, className, windowName, style, x, y, w, h, parent, menu, hInst, param)
        const char* title = CStrInMem(IatArg(2));
        uint32_t style = IatArg(3);
        int w = (int)IatArg(6), h = (int)IatArg(7);
        if (w <= 0) w = 1024;
        if (h <= 0) h = 768;
        uint32_t hwnd = g_nextHwnd++;
        WinWindow win;
        win.hwnd = hwnd;
        win.wndProcVa = g_registeredWndProc;
        win.style = style;
        win.title = title;
        win.w = w;
        win.h = h;
        g_windows[hwnd] = win;
        g_mainHwnd = hwnd;
        // Do not shrink backbuffer prematurely on game.exe's initial 640x480 CreateWindowExA;
        // IDirect3D8::CreateDevice will resize to the exact r_width x r_height mode.
        if (w > 640 || h > 480) {
            D3d8_OnResize(w, h);
        }
        eax = hwnd;
        esp += 4u + 48u;
        return;
    }
    if (fn == "DestroyWindow") {
        uint32_t hwnd = IatArg(0);
        g_windows.erase(hwnd);
        if (hwnd == g_mainHwnd) g_mainHwnd = 0;
        eax = 1u;
        esp += 4u + 4u;
        return;
    }
    if (fn == "IsWindow") {
        uint32_t hwnd = IatArg(0);
        eax = (hwnd != 0 && g_windows.find(hwnd) != g_windows.end()) ? 1u : 0u;
        esp += 4u + 4u;
        return;
    }
    if (fn == "GetActiveWindow") {
        if (!g_dialogStack.empty()) eax = g_dialogStack.back().hDlg;
        else eax = g_mainHwnd;
        esp += 4u;
        return;
    }
    if (fn == "ShowWindow") {
        uint32_t hwnd = IatArg(0), cmd = IatArg(1);
        if (WinCtrl* c = FindCtrlByHwnd(hwnd)) {
            c->visible = (cmd != 0u);
        } else if (hwnd == g_mainHwnd && cmd != 0u) {
            g_msgQueue.push_back(QueuedMsg{ hwnd, 0x001Cu, 1u, 0u, NowMs(), g_mouseX, g_mouseY }); // WM_ACTIVATEAPP
            g_msgQueue.push_back(QueuedMsg{ hwnd, 0x0006u, 1u, 0u, NowMs(), g_mouseX, g_mouseY }); // WM_ACTIVATE
        }
        eax = 1u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "EnableWindow") {
        uint32_t hwnd = IatArg(0), bEn = IatArg(1);
        if (WinCtrl* c = FindCtrlByHwnd(hwnd)) {
            c->enabled = (bEn != 0u);
        }
        eax = 1u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "SetWindowTextA") {
        uint32_t hwnd = IatArg(0);
        const char* txt = CStrInMem(IatArg(1));
        if (WinCtrl* c = FindCtrlByHwnd(hwnd)) {
            c->text = txt;
        } else if (WinDialog* d = FindDialog(hwnd)) {
            d->title = txt;
        }
        auto it = g_windows.find(hwnd);
        if (it != g_windows.end()) it->second.title = txt;
        eax = 1u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "GetWindowTextA") {
        uint32_t hwnd = IatArg(0), buf = IatArg(1), maxCnt = IatArg(2);
        std::string txt;
        if (WinCtrl* c = FindCtrlByHwnd(hwnd)) txt = c->text;
        else {
            auto it = g_windows.find(hwnd);
            if (it != g_windows.end()) txt = it->second.title;
        }
        if (buf && maxCnt > 0) {
            strncpy((char*)&g_mem[Recomp_ClampAddr(buf)], txt.c_str(), maxCnt - 1u);
            g_mem[Recomp_ClampAddr((buf + maxCnt - 1u))] = 0;
        }
        eax = (uint32_t)txt.size();
        esp += 4u + 12u;
        return;
    }
    if (fn == "GetClassNameA") {
        uint32_t buf = IatArg(1), maxCnt = IatArg(2);
        if (buf && maxCnt > 0) strncpy((char*)&g_mem[Recomp_ClampAddr(buf)], "AzangaraWnd", maxCnt);
        eax = 11u;
        esp += 4u + 12u;
        return;
    }
    if (fn == "SetWindowLongA") {
        uint32_t hwnd = IatArg(0);
        int32_t idx = (int32_t)IatArg(1);
        uint32_t val = IatArg(2);
        uint32_t prev = 0;
        auto it = g_windows.find(hwnd);
        if (it != g_windows.end()) {
            prev = it->second.longs[idx];
            it->second.longs[idx] = val;
            if (idx == -16) it->second.style = val;
        }
        eax = prev;
        esp += 4u + 12u;
        return;
    }
    if (fn == "GetWindowLongA") {
        uint32_t hwnd = IatArg(0);
        int32_t idx = (int32_t)IatArg(1);
        uint32_t val = 0;
        auto it = g_windows.find(hwnd);
        if (it != g_windows.end()) {
            if (idx == -16) val = it->second.style;
            else val = it->second.longs[idx];
        }
        eax = val;
        esp += 4u + 8u;
        return;
    }
    if (fn == "GetClientRect" || fn == "GetWindowRect") {
        uint32_t hwnd = IatArg(0), rc = IatArg(1);
        int w = D3d8_GetWidth(), h = D3d8_GetHeight();
        if (hwnd != g_mainHwnd) {
            auto it = g_windows.find(hwnd);
            if (it != g_windows.end() && it->second.w > 0 && it->second.h > 0) {
                w = it->second.w;
                h = it->second.h;
            }
        }
        if (rc) {
            MEM32(rc + 0x00) = 0u;
            MEM32(rc + 0x04) = 0u;
            MEM32(rc + 0x08) = (uint32_t)w;
            MEM32(rc + 0x0C) = (uint32_t)h;
        }
        eax = 1u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "AdjustWindowRect") {
        eax = 1u;
        esp += 4u + 12u;
        return;
    }
    if (fn == "SetWindowPos") {
        uint32_t hwnd = IatArg(0);
        int cx = (int)IatArg(4), cy = (int)IatArg(5);
        uint32_t flags = IatArg(6);
        if ((flags & 0x0001u) == 0 && cx > 0 && cy > 0) { // !SWP_NOSIZE
            auto it = g_windows.find(hwnd);
            if (it != g_windows.end()) { it->second.w = cx; it->second.h = cy; }
            if (hwnd == g_mainHwnd) D3d8_OnResize(cx, cy);
        }
        eax = 1u;
        esp += 4u + 28u;
        return;
    }
    if (fn == "MoveWindow") {
        uint32_t hwnd = IatArg(0);
        int cx = (int)IatArg(3), cy = (int)IatArg(4);
        if (cx > 0 && cy > 0) {
            auto it = g_windows.find(hwnd);
            if (it != g_windows.end()) { it->second.w = cx; it->second.h = cy; }
            if (hwnd == g_mainHwnd) D3d8_OnResize(cx, cy);
        }
        eax = 1u;
        esp += 4u + 24u;
        return;
    }
    if (fn == "GetDC") {
        uint32_t hwnd = IatArg(0);
        uint32_t hdc = g_nextGdiHandle++;
        g_dcs[hdc] = GdiDC{ hwnd, 0 };
        eax = hdc;
        esp += 4u + 4u;
        return;
    }
    if (fn == "ReleaseDC") {
        g_dcs.erase(IatArg(1));
        eax = 1u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "BeginPaint") {
        uint32_t hwnd = IatArg(0), ps = IatArg(1);
        uint32_t hdc = g_nextGdiHandle++;
        g_dcs[hdc] = GdiDC{ hwnd, 0 };
        if (ps) {
            memset(&g_mem[Recomp_ClampAddr(ps)], 0, 64u);
            MEM32(ps + 0x00) = hdc;
        }
        eax = hdc;
        esp += 4u + 8u;
        return;
    }
    if (fn == "EndPaint") {
        uint32_t ps = IatArg(1);
        if (ps) g_dcs.erase(MEM32(ps + 0x00));
        eax = 1u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "InvalidateRect") {
        eax = 1u;
        esp += 4u + 12u;
        return;
    }
    if (fn == "GetCursorPos") {
        uint32_t pt = IatArg(0);
        if (pt) {
            MEM32(pt + 0x00) = (uint32_t)(g_mouseInside ? g_mouseX : -32);
            MEM32(pt + 0x04) = (uint32_t)(g_mouseInside ? g_mouseY : -32);
        }
        eax = 1u;
        esp += 4u + 4u;
        return;
    }
    if (fn == "ScreenToClient" || fn == "ClientToScreen") {
        eax = 1u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "SetCursorPos") {
        g_mouseX = (int32_t)IatArg(0);
        g_mouseY = (int32_t)IatArg(1);
        eax = 1u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "ShowCursor") {
        uint32_t bShow = IatArg(0);
        if (bShow) g_cursorShowCount++; else g_cursorShowCount--;
        NotifyJsCursorVisibility(g_cursorShowCount >= 0);
        eax = (uint32_t)g_cursorShowCount;
        esp += 4u + 4u;
        return;
    }
    if (fn == "SetCapture")     { eax = g_mainHwnd; esp += 4u + 4u; return; }
    if (fn == "ReleaseCapture") { eax = 1u; esp += 4u; return; }
    if (fn == "GetAsyncKeyState") {
        uint32_t vk = IatArg(0) & 0xFFu;
        eax = g_keyDown[vk] ? 0x8001u : 0u;
        esp += 4u + 4u;
        return;
    }
    if (fn == "GetDlgItem") {
        uint32_t hDlg = IatArg(0), ctrlId = IatArg(1);
        WinCtrl* c = FindDialogCtrl(hDlg, ctrlId);
        eax = c ? c->hwnd : 0u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "CheckDlgButton") {
        uint32_t hDlg = IatArg(0), ctrlId = IatArg(1), uCheck = IatArg(2);
        if (WinCtrl* c = FindDialogCtrl(hDlg, ctrlId)) c->checked = uCheck;
        eax = 1u;
        esp += 4u + 12u;
        return;
    }
    if (fn == "IsDlgButtonChecked") {
        uint32_t hDlg = IatArg(0), ctrlId = IatArg(1);
        WinCtrl* c = FindDialogCtrl(hDlg, ctrlId);
        eax = (c && c->checked) ? 1u : 0u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "SendMessageA") {
        uint32_t hwnd = IatArg(0), msg = IatArg(1), wParam = IatArg(2), lParam = IatArg(3);
        uint32_t res = 0u;
        if (WinCtrl* c = FindCtrlByHwnd(hwnd)) {
            if (msg == 0x0143u) { // CB_ADDSTRING
                c->comboItems.push_back(CStrInMem(lParam));
                res = (uint32_t)(c->comboItems.size() - 1u);
            } else if (msg == 0x014Eu) { // CB_SETCURSEL
                c->comboSel = (int32_t)wParam;
                res = wParam;
            } else if (msg == 0x0147u) { // CB_GETCURSEL
                res = (uint32_t)c->comboSel;
            } else if (msg == 0x014Bu) { // CB_RESETCONTENT
                c->comboItems.clear();
                c->comboSel = -1;
                res = 0u;
            } else if (msg == 0x0146u) { // CB_GETCOUNT
                res = (uint32_t)c->comboItems.size();
            } else if (msg == 0x000Cu) { // WM_SETTEXT
                c->text = CStrInMem(lParam);
                res = 1u;
            }
        }
        eax = res;
        esp += 4u + 16u;
        return;
    }
    if (fn == "PostMessageA") {
        uint32_t hwnd = IatArg(0), msg = IatArg(1), wParam = IatArg(2), lParam = IatArg(3);
        if (msg == 0x0012u) g_quitPosted = true; // WM_QUIT
        else g_msgQueue.push_back(QueuedMsg{ hwnd, msg, wParam, lParam, NowMs(), g_mouseX, g_mouseY });
        eax = 1u;
        esp += 4u + 16u;
        return;
    }
    if (fn == "PostQuitMessage") {
        g_quitPosted = true;
        eax = 0u;
        esp += 4u + 4u;
        return;
    }
    if (fn == "PeekMessageA") {
        uint32_t lpMsg = IatArg(0), wRemove = IatArg(4);
        if (g_msgQueue.empty()) {
            eax = 0u;
        } else {
            const QueuedMsg& m = g_msgQueue.front();
            if (lpMsg) {
                MEM32(lpMsg + 0x00) = m.hwnd;
                MEM32(lpMsg + 0x04) = m.msg;
                MEM32(lpMsg + 0x08) = m.wParam;
                MEM32(lpMsg + 0x0C) = m.lParam;
                MEM32(lpMsg + 0x10) = m.time;
                MEM32(lpMsg + 0x14) = (uint32_t)m.ptX;
                MEM32(lpMsg + 0x18) = (uint32_t)m.ptY;
            }
            if (wRemove & 1u) g_msgQueue.pop_front();
            eax = 1u;
        }
        esp += 4u + 20u;
        return;
    }
    if (fn == "GetMessageA") {
        uint32_t lpMsg = IatArg(0);
        if (g_quitPosted) {
            eax = 0u;
        } else if (!g_msgQueue.empty()) {
            QueuedMsg m = g_msgQueue.front();
            g_msgQueue.pop_front();
            if (lpMsg) {
                MEM32(lpMsg + 0x00) = m.hwnd;
                MEM32(lpMsg + 0x04) = m.msg;
                MEM32(lpMsg + 0x08) = m.wParam;
                MEM32(lpMsg + 0x0C) = m.lParam;
                MEM32(lpMsg + 0x10) = m.time;
                MEM32(lpMsg + 0x14) = (uint32_t)m.ptX;
                MEM32(lpMsg + 0x18) = (uint32_t)m.ptY;
            }
            eax = 1u;
        } else {
            eax = 0u;
        }
        esp += 4u + 16u;
        return;
    }
    if (fn == "TranslateMessage") {
        eax = 1u;
        esp += 4u + 4u;
        return;
    }
    if (fn == "DispatchMessageA") {
        uint32_t lpMsg = IatArg(0);
        uint32_t retAddr = POP32();
        esp += 4u; // pop lpMsg before re-entering guest WndProc!
        uint32_t res = 0u;
        if (lpMsg) {
            uint32_t hwnd = MEM32(lpMsg + 0x00);
            uint32_t msg  = MEM32(lpMsg + 0x04);
            uint32_t wp   = MEM32(lpMsg + 0x08);
            uint32_t lp   = MEM32(lpMsg + 0x0C);
            auto it = g_windows.find(hwnd);
            uint32_t proc = (it != g_windows.end() && it->second.wndProcVa) ? it->second.wndProcVa : g_registeredWndProc;
            res = Win32_CallGuestWndProc(proc, hwnd, msg, wp, lp);
        }
        (void)retAddr;
        eax = res;
        return;
    }
    if (fn == "DefWindowProcA") {
        uint32_t msg = IatArg(1);
        if (msg == 0x0010u) g_quitPosted = true; // WM_CLOSE
        eax = 0u;
        esp += 4u + 16u;
        return;
    }
    if (fn == "DialogBoxParamA") {
        uint32_t hInst = IatArg(0), tmpl = IatArg(1), parent = IatArg(2), dlgProc = IatArg(3), initParam = IatArg(4);
        uint32_t retAddr = POP32();
        esp += 20u; // clean 5 __stdcall args BEFORE running nested guest DialogProc!
        (void)retAddr;
        eax = Win32_RunDialogBoxParamA(hInst, tmpl, parent, dlgProc, initParam);
        return;
    }
    if (fn == "EndDialog") {
        uint32_t hDlg = IatArg(0), nRes = IatArg(1);
        if (WinDialog* d = FindDialog(hDlg)) {
            d->ended = true;
            d->endResult = nRes;
        }
        eax = 1u;
        esp += 4u + 8u;
        return;
    }
    if (fn == "MessageBoxA") {
        const char* text = CStrInMem(IatArg(1));
        const char* cap  = CStrInMem(IatArg(2));
#ifdef __EMSCRIPTEN__
        EM_ASM({ console.warn("[MessageBoxA]", UTF8ToString($0), ":", UTF8ToString($1)); }, cap, text);
#else
        std::fprintf(stderr, "[MessageBoxA] %s: %s\n", cap, text);
#endif
        eax = 1u; // IDOK
        esp += 4u + 16u;
        return;
    }

#ifdef __EMSCRIPTEN__
    EM_ASM({ console.warn("[Win32] Unhandled IAT call:", UTF8ToString($0), UTF8ToString($1)); }, ent.dll.c_str(), fn.c_str());
#endif
    eax = 0u;
    esp += 4u;
}

// ============================================================================
// Public Functions
// ============================================================================
void Win32_ResetState() {
    g_windows.clear();
    g_dialogStack.clear();
    g_dlgCmdQueue.clear();
    g_msgQueue.clear();
    g_bitmaps.clear();
    g_dcs.clear();
    memset(g_keyDown, 0, sizeof(g_keyDown));
    g_mainHwnd = 0;
    g_quitPosted = false;
    g_cursorShowCount = 0;
    g_alStrBufVa = 0;
}

void Win32_InitIAT() {
    g_iatEntries.clear();
    uint32_t e_lfanew = MEM32(0x0040003Cu);
    uint32_t pe = 0x00400000u + e_lfanew;
    uint32_t impRva = MEM32(pe + 0x80u);
    if (!impRva) return;

    uint32_t descVa = 0x00400000u + impRva;
    while (true) {
        uint32_t iltRva  = MEM32(descVa + 0x00u);
        uint32_t nameRva = MEM32(descVa + 0x0Cu);
        uint32_t iatRva  = MEM32(descVa + 0x10u);
        if (!nameRva && !iatRva) break;

        std::string dllName = CStrInMem(0x00400000u + nameRva);
        uint32_t lookupVa = 0x00400000u + (iltRva ? iltRva : iatRva);
        uint32_t iatVa    = 0x00400000u + iatRva;

        for (uint32_t i = 0; ; ++i) {
            uint32_t thunk = MEM32(lookupVa + i * 4u);
            if (!thunk) break;
            std::string fnName;
            if (thunk & 0x80000000u) {
                char tmp[32];
                snprintf(tmp, sizeof(tmp), "ord_%u", thunk & 0xFFFFu);
                fnName = tmp;
            } else {
                fnName = CStrInMem(0x00400000u + thunk + 2u);
            }
            uint32_t slotVa  = iatVa + i * 4u;
            uint32_t idx     = (uint32_t)g_iatEntries.size();
            uint32_t thunkVa = WIN32_IAT_THUNK_BASE + idx * 4u;
            MEM32(slotVa) = thunkVa;
            g_iatEntries.push_back(IatEntry{ dllName, fnName, slotVa, thunkVa });
        }
        descVa += 20u;
    }
}

__attribute__((noinline))
bool Win32_DispatchIAT(uint32_t va) {
    if (va < WIN32_IAT_THUNK_BASE) return false;
    uint32_t off = va - WIN32_IAT_THUNK_BASE;
    if ((off & 3u) != 0u) return false;
    uint32_t idx = off >> 2u;
    if (idx >= g_iatEntries.size()) return false;

    Win32_HandleIatCall(idx);
    return true;
}

void Win32_OnKey(int vk, bool down) {
    if (vk <= 0 || vk >= 256) return;
    bool wasDown = (g_keyDown[vk] != 0);
    g_keyDown[vk] = down ? 1u : 0u;
    if (g_mainHwnd && g_dialogStack.empty()) {
        uint32_t msg = down ? 0x0100u : 0x0101u; // WM_KEYDOWN / WM_KEYUP
        uint32_t lParam = down ? (wasDown ? 0x40000001u : 1u) : 0xC0000001u;
        g_msgQueue.push_back(QueuedMsg{ g_mainHwnd, msg, (uint32_t)vk, lParam, NowMs(), g_mouseX, g_mouseY });
    }
}

void Win32_OnChar(int ch) {
    if (ch <= 0) return;
    if (g_mainHwnd && g_dialogStack.empty()) {
        g_msgQueue.push_back(QueuedMsg{ g_mainHwnd, 0x0102u, (uint32_t)ch, 1u, NowMs(), g_mouseX, g_mouseY }); // WM_CHAR
    }
}

void Win32_OnMouseMove(int clientX, int clientY, int viewW, int viewH) {
    if (clientX < 0 || clientY < 0 || viewW <= 0 || viewH <= 0 || clientX > viewW || clientY > viewH) {
        g_mouseInside = false;
        return;
    }
    int gw = D3d8_GetWidth();
    int gh = D3d8_GetHeight();
    if (gw <= 0 || gh <= 0) return;
    int mx = (clientX * gw) / viewW;
    int my = (clientY * gh) / viewH;
    if (mx < 0) mx = 0; else if (mx >= gw) mx = gw - 1;
    if (my < 0) my = 0; else if (my >= gh) my = gh - 1;
    g_mouseInside = true;
    g_mouseX = mx;
    g_mouseY = my;
    if (g_mainHwnd && g_dialogStack.empty()) {
        uint32_t lp = ((uint32_t)(uint16_t)my << 16u) | (uint32_t)(uint16_t)mx;
        uint32_t wp = (g_keyDown[1] ? 1u : 0u) | (g_keyDown[2] ? 2u : 0u) | (g_keyDown[4] ? 16u : 0u);
        g_msgQueue.push_back(QueuedMsg{ g_mainHwnd, 0x0200u, wp, lp, NowMs(), mx, my }); // WM_MOUSEMOVE
    }
}

void Win32_OnMouseButton(int button, bool down) {
    int vk = (button == 0) ? 1 : (button == 2 ? 2 : 4); // VK_LBUTTON=1, VK_RBUTTON=2, VK_MBUTTON=4
    g_keyDown[vk] = down ? 1u : 0u;
    if (g_mainHwnd && g_dialogStack.empty()) {
        uint32_t msg = 0x0201u;
        if (button == 0) msg = down ? 0x0201u : 0x0202u;      // WM_LBUTTONDOWN / UP
        else if (button == 2) msg = down ? 0x0204u : 0x0205u; // WM_RBUTTONDOWN / UP
        else msg = down ? 0x0207u : 0x0208u;                  // WM_MBUTTONDOWN / UP
        uint32_t lp = ((uint32_t)(uint16_t)g_mouseY << 16u) | (uint32_t)(uint16_t)g_mouseX;
        uint32_t wp = (g_keyDown[1] ? 1u : 0u) | (g_keyDown[2] ? 2u : 0u) | (g_keyDown[4] ? 16u : 0u);
        g_msgQueue.push_back(QueuedMsg{ g_mainHwnd, msg, wp, lp, NowMs(), g_mouseX, g_mouseY });
    }
}

void Win32_OnMouseWheel(int delta) {
    if (g_mainHwnd && g_dialogStack.empty()) {
        uint32_t wp = ((uint32_t)(uint16_t)(int16_t)delta << 16u);
        uint32_t lp = ((uint32_t)(uint16_t)g_mouseY << 16u) | (uint32_t)(uint16_t)g_mouseX;
        g_msgQueue.push_back(QueuedMsg{ g_mainHwnd, 0x020Au, wp, lp, NowMs(), g_mouseX, g_mouseY }); // WM_MOUSEWHEEL
    }
}

bool Win32_IsDialogOpen() {
    return !g_dialogStack.empty();
}

std::string Win32_GetActiveDialogJson() {
    if (g_dialogStack.empty()) return "null";
    const WinDialog& d = g_dialogStack.back();
    std::string out = "{";
    out += "\"templateId\":" + std::to_string(d.templateId);
    out += ",\"depth\":" + std::to_string(g_dialogStack.size());
    out += ",\"w\":" + std::to_string(d.w);
    out += ",\"h\":" + std::to_string(d.h);
    out += ",\"title\":" + JsonEsc(Cp1251ToUtf8(d.title));
    out += ",\"logoPath\":" + JsonEsc(d.logoPath);
    out += ",\"logoRect\":[" + std::to_string(d.logoX) + "," + std::to_string(d.logoY) + "," +
           std::to_string(d.logoW) + "," + std::to_string(d.logoH) + "]";
    out += ",\"controls\":[";
    for (size_t i = 0; i < d.controls.size(); ++i) {
        const WinCtrl& c = d.controls[i];
        if (i > 0) out += ",";
        out += "{";
        out += "\"id\":" + std::to_string(c.id);
        out += ",\"cls\":" + JsonEsc(c.cls);
        out += ",\"x\":" + std::to_string(c.x);
        out += ",\"y\":" + std::to_string(c.y);
        out += ",\"w\":" + std::to_string(c.w);
        out += ",\"h\":" + std::to_string(c.h);
        out += ",\"visible\":" + std::string(c.visible ? "true" : "false");
        out += ",\"enabled\":" + std::string(c.enabled ? "true" : "false");
        out += ",\"checked\":" + std::string(c.checked ? "true" : "false");
        out += ",\"text\":" + JsonEsc(Cp1251ToUtf8(c.text));
        out += ",\"sel\":" + std::to_string(c.comboSel);
        out += ",\"items\":[";
        for (size_t j = 0; j < c.comboItems.size(); ++j) {
            if (j > 0) out += ",";
            out += JsonEsc(Cp1251ToUtf8(c.comboItems[j]));
        }
        out += "]}";
    }
    out += "]}";
    return out;
}

void Win32_DialogCommand(uint32_t ctrlId, uint32_t notifyCode, int32_t extraValue) {
    g_dlgCmdQueue.push_back(DialogPendingCmd{ ctrlId, notifyCode, extraValue });
}

void Win32_SetDialogTitle(const char* title) {
    if (g_dialogStack.empty() || !title) return;
    g_dialogStack.back().title = title;
    g_windows[g_dialogStack.back().hDlg].title = title;
    NotifyJsDialogChanged();
}

void Win32_SetDialogCtrlText(uint32_t ctrlId, const char* text) {
    if (g_dialogStack.empty() || !text) return;
    if (WinCtrl* c = FindDialogCtrl(g_dialogStack.back().hDlg, ctrlId)) {
        c->text = text;
        g_windows[c->hwnd].title = text;
        NotifyJsDialogChanged();
    }
}

void Win32_SetDialogCtrlVisible(uint32_t ctrlId, bool visible) {
    if (g_dialogStack.empty()) return;
    if (WinCtrl* c = FindDialogCtrl(g_dialogStack.back().hDlg, ctrlId)) {
        c->visible = visible;
        NotifyJsDialogChanged();
    }
}

void Win32_EndTopDialog(uint32_t result) {
    if (g_dialogStack.empty()) return;
    g_dialogStack.back().ended = true;
    g_dialogStack.back().endResult = result;
}

void Win32_SetModalTickCallback(void (*cb)()) {
    g_modalTickCb = cb;
}

void Win32_PumpWindowMessages() {
    while (!g_msgQueue.empty()) {
        QueuedMsg m = g_msgQueue.front();
        g_msgQueue.pop_front();
        auto it = g_windows.find(m.hwnd);
        uint32_t proc = (it != g_windows.end() && it->second.wndProcVa) ? it->second.wndProcVa : g_registeredWndProc;
        Win32_CallGuestWndProc(proc, m.hwnd, m.msg, m.wParam, m.lParam);
    }
}

uint32_t Win32_GetMainHwnd() { return g_mainHwnd; }
bool Win32_HasQuitMessage()  { return g_quitPosted; }

void Win32_ResumeAudio() {
#ifdef __EMSCRIPTEN__
    EM_ASM({
        if (window._azResumeAudio) window._azResumeAudio();
    });
#endif
}

uint32_t Win32_HostGetDlgItem(uint32_t hDlg, int ctrlId) {
    if (WinCtrl* c = FindDialogCtrl(hDlg, (uint32_t)ctrlId)) return c->hwnd;
    if (!g_dialogStack.empty()) {
        if (WinCtrl* c = FindDialogCtrl(g_dialogStack.back().hDlg, (uint32_t)ctrlId)) return c->hwnd;
    }
    return 0u;
}

bool Win32_HostSetWindowTextA(uint32_t hwnd, const char* text) {
    if (!hwnd || !text) return false;
    bool changed = false;
    if (WinCtrl* c = FindCtrlByHwnd(hwnd)) {
        c->text = text;
        changed = true;
    }
    if (WinDialog* d = FindDialog(hwnd)) {
        d->title = text;
        changed = true;
    }
    auto it = g_windows.find(hwnd);
    if (it != g_windows.end()) {
        it->second.title = text;
        changed = true;
    }
    if (changed && !g_dialogStack.empty()) {
        NotifyJsDialogChanged();
    }
    return changed;
}

int Win32_HostGetWindowTextA(uint32_t hwnd, char* outBuf, int maxCount) {
    if (!outBuf || maxCount <= 0) return 0;
    outBuf[0] = '\0';
    std::string txt;
    if (WinCtrl* c = FindCtrlByHwnd(hwnd)) {
        txt = c->text;
    } else if (WinDialog* d = FindDialog(hwnd)) {
        txt = d->title;
    } else {
        auto it = g_windows.find(hwnd);
        if (it != g_windows.end()) txt = it->second.title;
    }
    size_t n = std::min(txt.size(), (size_t)(maxCount - 1));
    std::memcpy(outBuf, txt.data(), n);
    outBuf[n] = '\0';
    return (int)n;
}

bool Win32_HostEnableWindow(uint32_t hwnd, bool enable) {
    if (WinCtrl* c = FindCtrlByHwnd(hwnd)) {
        bool wasDisabled = !c->enabled;
        c->enabled = enable;
        NotifyJsDialogChanged();
        return wasDisabled;
    }
    return false;
}

bool Win32_HostIsWindowEnabled(uint32_t hwnd) {
    if (WinCtrl* c = FindCtrlByHwnd(hwnd)) return c->enabled;
    return true;
}

bool Win32_HostShowWindow(uint32_t hwnd, int nCmdShow) {
    bool vis = (nCmdShow != 0);
    if (WinCtrl* c = FindCtrlByHwnd(hwnd)) {
        bool wasVis = c->visible;
        c->visible = vis;
        NotifyJsDialogChanged();
        return wasVis;
    }
    return false;
}

bool Win32_HostIsWindowVisible(uint32_t hwnd) {
    if (WinCtrl* c = FindCtrlByHwnd(hwnd)) return c->visible;
    return true;
}

bool Win32_HostGetWindowRect(uint32_t hwnd, int32_t* l, int32_t* t, int32_t* r, int32_t* b) {
    if (!l || !t || !r || !b) return false;
    if (WinCtrl* c = FindCtrlByHwnd(hwnd)) {
        *l = c->x; *t = c->y; *r = c->x + c->w; *b = c->y + c->h;
        return true;
    }
    if (WinDialog* d = FindDialog(hwnd)) {
        *l = 0; *t = 0; *r = d->w; *b = d->h;
        return true;
    }
    *l = 0; *t = 0; *r = D3d8_GetWidth(); *b = D3d8_GetHeight();
    return true;
}

int Win32_HostShowCursor(bool show) {
    g_cursorShowCount += show ? 1 : -1;
    NotifyJsCursorVisibility(g_cursorShowCount >= 0);
    return (int)g_cursorShowCount;
}

int16_t Win32_HostGetAsyncKeyState(int vk) {
    if (vk < 0 || vk >= 256) return 0;
    return g_keyDown[vk] ? (int16_t)0x8001 : 0;
}

void Win32_HostGetCursorPos(int32_t* x, int32_t* y) {
    if (x) *x = g_mouseX;
    if (y) *y = g_mouseY;
}

void Win32_HostSetCursorPos(int32_t x, int32_t y) {
    g_mouseX = x;
    g_mouseY = y;
}
