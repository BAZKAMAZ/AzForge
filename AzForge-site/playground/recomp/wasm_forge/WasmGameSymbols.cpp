#include "src/Game/GameSymbols.h"
#include "src/Game/GameSymbolTable.h"
#include "src/Game/GameModule.h"
#include "src/Core/ForgeLog.h"

namespace Forge
{
    namespace
    {
        constexpr GameSymbol symbolOrder[] = {
#include "../gen/WasmGameSymbolOrder.inc"
        };
        static_assert(sizeof(symbolOrder) / sizeof(*symbolOrder) == static_cast<size_t>(GameSymbol::Count));
        const char* g_names[static_cast<size_t>(GameSymbol::Count)] = {};
        void* g_resolved[static_cast<size_t>(GameSymbol::Count)] = {};
        bool g_isResolved = false;
    }

    bool GameSymbols::Resolve()
    {
        if (!GameModule::IsReady())
        {
            return false;
        }
        for (size_t i = 0; i < static_cast<size_t>(GameSymbol::Count); ++i)
        {
            const size_t index = static_cast<size_t>(symbolOrder[i]);
            g_names[index] = kGameSymbolTable[i].name;
            g_resolved[index] = GameModule::Resolve(kGameSymbolTable[i].hint);
        }
        g_isResolved = true;
        return true;
    }

    bool GameSymbols::IsResolved()
    {
        return g_isResolved;
    }

    void* GameSymbols::Address(GameSymbol symbol)
    {
        const size_t idx = static_cast<size_t>(symbol);
        if (!g_isResolved || idx >= static_cast<size_t>(GameSymbol::Count))
        {
            return nullptr;
        }
        return g_resolved[idx];
    }

    const char* GameSymbols::Name(GameSymbol symbol)
    {
        const size_t idx = static_cast<size_t>(symbol);
        if (idx >= static_cast<size_t>(GameSymbol::Count))
        {
            return "";
        }
        return g_names[idx] ? g_names[idx] : "";
    }
}
