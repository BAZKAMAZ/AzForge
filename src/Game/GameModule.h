#pragma once

#include "src/Game/Signature.h"

#include <stdint.h>
#include <string>
#include <vector>

#ifdef __EMSCRIPTEN__
#include "WasmCallBridge.h"
#endif

namespace Forge
{
    // Maps the static addresses in GameAddresses.h onto the running process
    class GameModule
    {
    public:
        static bool                                                 Initialize();
        static bool                                                 IsReady();

        static uintptr_t                                            Base();
        static intptr_t                                             Shift();

        static void*                                                Resolve(uintptr_t staticAddress);
        static bool                                                 VerifyBytes(const void* address, const uint8_t* expected, size_t length, std::string& mismatch);
        static const std::vector<MemoryRange>&                      ExecutableSections();
    };

    // WASM binds guest VAs >= 0x00400000 to trampolines matching Fn's signature.
    template <typename Fn>
    static inline Fn CallCdecl(void* rawPtr)
    {
#ifdef __EMSCRIPTEN__
        return WasmBridge::BindCallable<WasmBridge::CC::Cdecl, Fn>(rawPtr);
#else
        return reinterpret_cast<Fn>(rawPtr);
#endif
    }

    template <typename Fn>
    static inline Fn CallStdcall(void* rawPtr)
    {
#ifdef __EMSCRIPTEN__
        return WasmBridge::BindCallable<WasmBridge::CC::Stdcall, Fn>(rawPtr);
#else
        return reinterpret_cast<Fn>(rawPtr);
#endif
    }

    template <typename Fn>
    static inline Fn CallFastcall(void* rawPtr)
    {
#ifdef __EMSCRIPTEN__
        return WasmBridge::BindCallable<WasmBridge::CC::Fastcall, Fn>(rawPtr);
#else
        return reinterpret_cast<Fn>(rawPtr);
#endif
    }

    template <typename Fn>
    static inline Fn CallThiscall(void* rawPtr)
    {
#ifdef __EMSCRIPTEN__
        return WasmBridge::BindCallable<WasmBridge::CC::Thiscall, Fn>(rawPtr);
#else
        return reinterpret_cast<Fn>(rawPtr);
#endif
    }

    // Registers a native thunk or detour for guest calls before storing its pointer in guest memory.
    // No-op on Windows.
    template <typename Fn>
    static inline Fn HostCallbackCdecl(Fn fn)
    {
#ifdef __EMSCRIPTEN__
        WasmBridge::RegisterCallback<WasmBridge::CC::Cdecl>(fn);
#endif
        return fn;
    }

    template <typename Fn>
    static inline Fn HostCallbackStdcall(Fn fn)
    {
#ifdef __EMSCRIPTEN__
        WasmBridge::RegisterCallback<WasmBridge::CC::Stdcall>(fn);
#endif
        return fn;
    }

    template <typename Fn>
    static inline Fn HostCallbackFastcall(Fn fn)
    {
#ifdef __EMSCRIPTEN__
        WasmBridge::RegisterCallback<WasmBridge::CC::Fastcall>(fn);
#endif
        return fn;
    }

    template <typename Fn>
    static inline Fn HostCallbackThiscall(Fn fn)
    {
#ifdef __EMSCRIPTEN__
        WasmBridge::RegisterCallback<WasmBridge::CC::Thiscall>(fn);
#endif
        return fn;
    }
}
