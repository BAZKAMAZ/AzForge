#include "RecompForgeBridge.h"
#include "RecompCpu.h"
#include "wasm_forge/WasmPlaygroundHost.h"

#include <cstdint>
#include <string>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#endif

namespace {

constexpr uint32_t kConfigPtr        = 0x0067A0D8u; // GameAddress::kConfig (CConfig**)
constexpr uint32_t kMenuManagerPtr   = 0x00692860u; // GameAddress::kMenuManager (CMenu**)
constexpr uint32_t kRenderManagerPtr = 0x0067CB40u; // GameAddress::kRenderManagerPtr (CRenderState**)
constexpr uint32_t kLevel            = 0x00516D58u; // GameAddress::kLevel (static CLevel)

uint32_t    g_lastMenuVa = 0u;
std::string g_lastSceneLabel;

const char* SafeGuestCStr(uint32_t va) {
    const uint32_t lim = Recomp_MemLimit();
    if (!va || va >= lim) return "";
    return reinterpret_cast<const char*>(&g_mem[va]);
}

std::string SanitizeGameLabel(const char* raw) {
    std::string out;
    if (!raw) return out;
    bool prevSpace = true;
    for (const unsigned char* p = reinterpret_cast<const unsigned char*>(raw); *p && out.size() < 96; ++p) {
        if (*p < 0x20u) continue;
        if (*p == ' ') {
            if (!prevSpace) { out.push_back(' '); prevSpace = true; }
        } else {
            out.push_back(static_cast<char>(*p));
            prevSpace = false;
        }
    }
    while (!out.empty() && out.back() == ' ') out.pop_back();
    return out;
}

} // namespace

void ForgeBridge_ResetAll() {
    g_lastMenuVa = 0u;
    g_lastSceneLabel.clear();
}

void ForgeBridge_OnGameInitialized() {
    g_lastMenuVa = 0u;
    g_lastSceneLabel.clear();
}

void ForgeBridge_PostFrame() {
    const uint32_t mgr = MEM32(kMenuManagerPtr);
    const uint32_t boxMenu = mgr ? static_cast<uint32_t>(MEM32(mgr + 0x10u)) : 0u;
    const uint32_t curMenu = boxMenu ? boxMenu : (mgr ? static_cast<uint32_t>(MEM32(mgr + 0x0Cu)) : 0u);
    if (curMenu != g_lastMenuVa) {
        g_lastMenuVa = curMenu;
        if (curMenu) {
            const std::string menuId = SanitizeGameLabel(SafeGuestCStr(curMenu + 0x09u));
            if (!menuId.empty()) {
                g_lastSceneLabel = menuId;
#ifdef __EMSCRIPTEN__
                EM_ASM({
                    if (window.AzOnSceneChanged) window.AzOnSceneChanged(UTF8ToString($0));
                    if (window.onAzForgeMenuLoaded) window.onAzForgeMenuLoaded(UTF8ToString($0));
                }, menuId.c_str());
#endif
            }
        }
    }

    if (!curMenu) {
        const int32_t roomCnt = static_cast<int32_t>(MEM32(kLevel + 0x930u));
        std::string label;
        if (roomCnt > 0) {
            std::string title = SanitizeGameLabel(SafeGuestCStr(kLevel + 0x600u));
            if (title.empty()) title = SanitizeGameLabel(SafeGuestCStr(kLevel + 0x200u));
            if (title.empty()) title = SanitizeGameLabel(SafeGuestCStr(kLevel + 0x000u));
            if (title.empty()) title = "Azangara";
            const int32_t roomId = static_cast<int32_t>(MEM32(kLevel + 0x944u));
            label = title + " (Room " + std::to_string(roomId) + ")";
        } else {
            label = "Loading...";
        }
        if (label != g_lastSceneLabel) {
            g_lastSceneLabel = label;
#ifdef __EMSCRIPTEN__
            EM_ASM({
                if (window.AzOnSceneChanged) window.AzOnSceneChanged(UTF8ToString($0));
            }, label.c_str());
#endif
        }
    }
}

int ForgeBridge_VerifyForgeApi() {
    if (!MEM32(kConfigPtr) || !MEM32(kMenuManagerPtr) || !MEM32(kRenderManagerPtr)) return 0;
    return WasmForge_GetSubsystemCount() > 0 ? 1 : 0;
}
