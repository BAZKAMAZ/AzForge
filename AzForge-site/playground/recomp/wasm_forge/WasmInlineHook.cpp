#include "src/Hook/InlineHook.h"
#include "src/Game/GameModule.h"
#include "WasmCallBridge.h"
#include <unordered_map>

namespace WasmBridge
{
    namespace
    {
        struct HostCallbackEntry
        {
            CC conv;
            X86AdapterFn adapter;
        };

        uint32_t g_bypassVa = 0u;
        std::unordered_map<uint32_t, HostCallbackEntry> g_hostCallbacks;
    }

    void SetBypassVa(uint32_t va)
    {
        g_bypassVa = va;
    }

    uint32_t TakeBypassVa()
    {
        const uint32_t v = g_bypassVa;
        g_bypassVa = 0u;
        return v;
    }

    void RegisterHostCallbackRaw(void* hostFnPtr, CC conv, X86AdapterFn adapter)
    {
        if (!hostFnPtr || !adapter) return;
        const uint32_t key = static_cast<uint32_t>(reinterpret_cast<uintptr_t>(hostFnPtr));
        g_hostCallbacks[key] = HostCallbackEntry{ conv, adapter };
    }

    bool HostCallbackNeedsBridge(uint32_t target, CC callerConv)
    {
        if (target == 0u || target >= 0x00400000u) return false;
        auto it = g_hostCallbacks.find(target);
        return it != g_hostCallbacks.end() && it->second.conv != callerConv;
    }

    bool DispatchHostCallback(uint32_t target)
    {
        if (target == 0u || target >= 0x00400000u) return false;
        auto it = g_hostCallbacks.find(target);
        if (it == g_hostCallbacks.end()) return false;
        it->second.adapter(reinterpret_cast<void*>(static_cast<uintptr_t>(target)));
        return true;
    }
}

namespace Forge
{
    InlineHook::~InlineHook()
    {
        Uninstall();
    }

    bool InlineHook::Install(void* target, void* detour, const uint8_t* expectedPrologue, size_t prologueLength, std::string& error)
    {
        if (m_installed)
        {
            error = "hook already installed";
            return false;
        }
        if (!target || !detour)
        {
            error = "null hook target or detour";
            return false;
        }

        uint32_t va = WasmBridge::VaFromStaticTrampoline(target);
        if (va == 0u)
        {
            const uint32_t raw = static_cast<uint32_t>(reinterpret_cast<uintptr_t>(target));
            if (raw >= 0x00401000u && raw < 0x004C7000u)
            {
                va = raw;
            }
        }
        if (va == 0u)
        {
            error = "target is not a known recompiled game function";
            return false;
        }

        if (expectedPrologue != nullptr && prologueLength > 0)
        {
            std::string mismatch;
            if (!GameModule::VerifyBytes(target, expectedPrologue, prologueLength, mismatch))
            {
                error = "prologue mismatch: " + mismatch;
                return false;
            }
        }

        if (!WasmBridge::InstallHookForVa(va, detour))
        {
            error = "no WASM hook dispatcher generated for VA";
            return false;
        }

        m_target = reinterpret_cast<uint8_t*>(static_cast<uintptr_t>(va));
        m_trampoline = static_cast<uint8_t*>(WasmBridge::OrigTrampolineForVa(va));
        m_installed = true;
        error.clear();
        return true;
    }

    bool InlineHook::IsInstalled() const
    {
        return m_installed;
    }

    void InlineHook::Uninstall()
    {
        if (!m_installed) return;
        const uint32_t va = static_cast<uint32_t>(reinterpret_cast<uintptr_t>(m_target));
        if (va != 0u)
        {
            WasmBridge::UninstallHookForVa(va);
        }
        m_target = nullptr;
        m_trampoline = nullptr;
        m_installed = false;
    }

    void* InlineHook::Trampoline() const
    {
        return m_trampoline;
    }
}
