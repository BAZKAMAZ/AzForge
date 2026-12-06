#include "src/Game/GameModule.h"
#include "WasmCallBridge.h"
#include "../RecompCpu.h"
#include <cstdio>

namespace Forge
{
    namespace
    {
        bool g_ready = false;
        std::vector<MemoryRange> g_execSections;
    }

    bool GameModule::Initialize()
    {
        g_execSections.clear();
        g_execSections.push_back(MemoryRange{
            reinterpret_cast<const uint8_t*>(0x00401000u),
            0x004C7000u - 0x00401000u
        });
        g_ready = true;
        return true;
    }

    bool GameModule::IsReady()
    {
        return g_ready;
    }

    uintptr_t GameModule::Base()
    {
        return 0x00400000u;
    }

    intptr_t GameModule::Shift()
    {
        return 0;
    }

    void* GameModule::Resolve(uintptr_t staticAddress)
    {
        if (!g_ready || staticAddress == 0)
        {
            return nullptr;
        }
        // If this is a registered code entry point in game.exe (.text), return its
        // compiled C++ WASM trampoline with the exact matching function signature!
        if (staticAddress >= 0x00401000u && staticAddress < 0x004C7000u)
        {
            if (void* tramp = WasmBridge::ResolveStaticCodeVa(static_cast<uint32_t>(staticAddress)))
            {
                return tramp;
            }
        }
        // Otherwise (data section >= 0x004C7000, IAT/vtable, mid-function byte patch sites,
        // or guest heap), return the 1:1 identity-mapped pointer directly into g_mem!
        return reinterpret_cast<void*>(staticAddress);
    }

    bool GameModule::VerifyBytes(const void* address, const uint8_t* expected, size_t length, std::string& mismatch)
    {
        if (address == nullptr || expected == nullptr || length == 0)
        {
            mismatch = "null verify arguments";
            return false;
        }
        // Map static code trampoline pointers back to the actual x86 bytes in g_mem[va]!
        const uint32_t va = WasmBridge::VaFromStaticTrampoline(address);
        const uint8_t* actual = va != 0u
            ? reinterpret_cast<const uint8_t*>(static_cast<uintptr_t>(va))
            : static_cast<const uint8_t*>(address);

        for (size_t i = 0; i < length; ++i)
        {
            if (actual[i] != expected[i])
            {
                char buf[96];
                std::snprintf(buf, sizeof(buf), "byte +%zu expected %02X got %02X",
                              i, expected[i], actual[i]);
                mismatch = buf;
                return false;
            }
        }
        mismatch.clear();
        return true;
    }

    const std::vector<MemoryRange>& GameModule::ExecutableSections()
    {
        return g_execSections;
    }
}
