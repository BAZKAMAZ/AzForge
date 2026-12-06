#include "src/Core/ForgeLog.h"
#include "src/Core/ForgePaths.h"
#include "src/Core/ForgeText.h"
#include "src/Core/ForgeCrash.h"
#include "src/Game/D3d8Hook.h"
#include "src/Mods/ModStore.h"
#include "src/Mods/ModFileSystem.h"
#include "src/Mods/ModLoadScreen.h"
#include "src/Api/ModManagerApi.h"
#include "../D3d8Device.h"
#include "../RecompCpu.h"

#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <cctype>
#include <fstream>
#include <unordered_map>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#endif

namespace Forge
{
    // =========================================================================
    // Forge::Log -> streams directly to Playground Console (window.onAzForgeLog)
    // =========================================================================
    namespace {
        bool g_logOpen = true;
    }

    bool Log::Open(const std::wstring&) { g_logOpen = true; return true; }
    void Log::Close() { g_logOpen = false; }
    bool Log::IsOpen() { return g_logOpen; }
    void Log::WriteSeparator() {}

    void Log::Write(LogLevel level, const char* format, ...)
    {
        if (!format) return;
        char buf[2048];
        va_list ap;
        va_start(ap, format);
        vsnprintf(buf, sizeof(buf), format, ap);
        va_end(ap);

        const char* lvlStr = (level == LogLevel::Error) ? "err"
                           : (level == LogLevel::Warning) ? "warn"
                           : "info";
#ifdef __EMSCRIPTEN__
        EM_ASM({
            if (window.onAzForgeLog) {
                window.onAzForgeLog(UTF8ToString($1), UTF8ToString($0));
            }
        }, lvlStr, buf);
#else
        std::fprintf(stderr, "[AzForge:%s] %s\n", lvlStr, buf);
#endif
    }

    // =========================================================================
    // Forge::Paths -> MEMFS root ("/")
    // =========================================================================
    namespace {
        std::filesystem::path g_gameDir("/");
        std::filesystem::path g_forgeMod("/azforge.wasm");
        std::filesystem::path g_hostExe("/game.exe");
        std::filesystem::path g_modsDir("/mods");
        std::filesystem::path g_cacheDir("/cache");
        std::filesystem::path g_logFile("/forge.log");
    }

    bool Paths::Initialize(HMODULE) { return true; }
    const std::filesystem::path& Paths::GameDirectory()      { return g_gameDir; }
    const std::filesystem::path& Paths::ForgeModuleFile()    { return g_forgeMod; }
    const std::filesystem::path& Paths::HostExecutableFile() { return g_hostExe; }
    const std::filesystem::path& Paths::ModsDirectory()      { return g_modsDir; }
    const std::filesystem::path& Paths::CacheDirectory()     { return g_cacheDir; }
    const std::filesystem::path& Paths::LogFile()            { return g_logFile; }

    // =========================================================================
    // Forge::Text
    // =========================================================================
    std::string ToUtf8(const std::wstring& text)
    {
        std::string out;
        out.reserve(text.size());
        for (wchar_t wc : text) {
            uint32_t cp = static_cast<uint32_t>(wc);
            if (cp < 0x80u) {
                out.push_back(static_cast<char>(cp));
            } else if (cp < 0x800u) {
                out.push_back(static_cast<char>(0xC0u | (cp >> 6)));
                out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
            } else if (cp < 0x10000u) {
                out.push_back(static_cast<char>(0xE0u | (cp >> 12)));
                out.push_back(static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu)));
                out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
            } else {
                out.push_back(static_cast<char>(0xF0u | (cp >> 18)));
                out.push_back(static_cast<char>(0x80u | ((cp >> 12) & 0x3Fu)));
                out.push_back(static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu)));
                out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
            }
        }
        return out;
    }

    std::wstring FromUtf8(const std::string& text)
    {
        std::wstring out;
        out.reserve(text.size());
        for (size_t i = 0; i < text.size(); ) {
            unsigned char c = static_cast<unsigned char>(text[i]);
            if (c < 0x80u) {
                out.push_back(static_cast<wchar_t>(c));
                ++i;
            } else if ((c & 0xE0u) == 0xC0u && i + 1 < text.size()) {
                uint32_t cp = ((c & 0x1Fu) << 6) | (static_cast<unsigned char>(text[i + 1]) & 0x3Fu);
                out.push_back(static_cast<wchar_t>(cp));
                i += 2;
            } else if ((c & 0xF0u) == 0xE0u && i + 2 < text.size()) {
                uint32_t cp = ((c & 0x0Fu) << 12) | ((static_cast<unsigned char>(text[i + 1]) & 0x3Fu) << 6)
                            | (static_cast<unsigned char>(text[i + 2]) & 0x3Fu);
                out.push_back(static_cast<wchar_t>(cp));
                i += 3;
            } else {
                out.push_back(static_cast<wchar_t>(c));
                ++i;
            }
        }
        return out;
    }

    std::string PathToUtf8(const std::filesystem::path& path)
    {
        return path.string();
    }

    std::string ToLowerAscii(const std::string& text)
    {
        std::string out = text;
        for (char& c : out) {
            if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
        }
        return out;
    }

    std::string NormalizeSlashes(const std::string& path)
    {
        std::string out = path;
        for (char& c : out) {
            if (c == '\\') c = '/';
        }
        return out;
    }

    // =========================================================================
    // Forge::Crash
    // =========================================================================
    namespace Crash {
        bool Install() { return true; }
        void Uninstall() {}
        bool Guarded(void(__cdecl* call)(void* context), void* context) {
            if (call) call(context);
            return true;
        }
    }

    // =========================================================================
    // Forge::D3d8Hook -> wired straight into D3d8Device.cpp
    // =========================================================================
    namespace {
        D3d8Hook::Sink g_d3dSink = nullptr;
        uint32_t g_d3dGeneration = 0;

        void OnD3d8Lifecycle(int eventKind, uint32_t deviceVa) {
            if (eventKind == 1 || eventKind == 3) ++g_d3dGeneration;
            if (g_d3dSink) {
                g_d3dSink(static_cast<DeviceEvent>(eventKind),
                          reinterpret_cast<void*>(static_cast<uintptr_t>(deviceVa)));
            }
        }
    }

    void* D3d8Hook::Attach(void* d3d8) {
        D3d8_SetLifecycleCallback(&OnD3d8Lifecycle);
        return d3d8;
    }
    void D3d8Hook::Detach() {
        D3d8_SetLifecycleCallback(nullptr);
        g_d3dSink = nullptr;
    }
    void D3d8Hook::SetSink(Sink sink) {
        g_d3dSink = sink;
        D3d8_SetLifecycleCallback(&OnD3d8Lifecycle);
    }
    void* D3d8Hook::Device() {
        uint32_t va = D3d8_GetDeviceVa();
        return va ? reinterpret_cast<void*>(static_cast<uintptr_t>(va)) : nullptr;
    }
    uint32_t D3d8Hook::Generation() {
        return g_d3dGeneration;
    }

    // =========================================================================
    // Forge::ModStore (lightweight in-memory store for Config/Dat/Input/Sav APIs)
    // =========================================================================
    namespace {
        std::unordered_map<ModContext*, std::vector<StoreRecord>> g_storeRecords;
    }

    void ModStore::Load(ModContext*, const std::string&) {}
    void ModStore::Save(ModContext*) {}
    void __cdecl ModStore::Tick() {}
    void ModStore::Drop(ModContext* owner) { g_storeRecords.erase(owner); }

    void ModStore::Put(ModContext* owner, const StoreRecord& record) {
        auto& vec = g_storeRecords[owner];
        for (auto& r : vec) {
            if (r.kind == record.kind && r.key == record.key) {
                r.values = record.values;
                return;
            }
        }
        vec.push_back(record);
    }

    void ModStore::Remove(ModContext* owner, const char* kind, const char* key) {
        auto it = g_storeRecords.find(owner);
        if (it == g_storeRecords.end() || !kind || !key) return;
        auto& vec = it->second;
        for (auto vit = vec.begin(); vit != vec.end(); ++vit) {
            if (vit->kind == kind && vit->key == key) {
                vec.erase(vit);
                return;
            }
        }
    }

    void ModStore::Protect(ModContext*, const char*, const char*, bool) {}

    std::vector<StoreRecord> ModStore::Records(ModContext* owner, const char* kind) {
        std::vector<StoreRecord> out;
        auto it = g_storeRecords.find(owner);
        if (it == g_storeRecords.end() || !kind) return out;
        for (const auto& r : it->second) {
            if (r.kind == kind) out.push_back(r);
        }
        return out;
    }

    // =========================================================================
    // Forge::ModFileSystem (reads optional user-uploaded mod files from /mod_files/)
    // =========================================================================
    namespace {
        std::unordered_map<std::string, std::vector<uint8_t>> g_modOverlayFiles;
    }

    void ModFileSystem::Build(const std::vector<ModRecord>&) {}
    void ModFileSystem::Clear() { g_modOverlayFiles.clear(); }
    size_t ModFileSystem::FileCount() { return g_modOverlayFiles.size(); }
    std::string ModFileSystem::IconResource(const ModRecord&) { return ""; }

    ModFileResult ModFileSystem::Read(const char* resourcePath, std::vector<uint8_t>& out, std::string& providerId, std::string& error) {
        if (!resourcePath || !*resourcePath) return ModFileResult::NotFound;
        std::string norm = ToLowerAscii(NormalizeSlashes(resourcePath));
        while (!norm.empty() && norm[0] == '/') norm.erase(0, 1);

        auto it = g_modOverlayFiles.find(norm);
        if (it != g_modOverlayFiles.end()) {
            out = it->second;
            providerId = "playground.mod";
            error.clear();
            return ModFileResult::Loaded;
        }
        // Also check /mod_files/<path> in Emscripten MEMFS
        std::string full = "/mod_files/" + norm;
        std::ifstream f(full, std::ios::binary | std::ios::ate);
        if (f.is_open()) {
            auto sz = f.tellg();
            if (sz > 0) {
                out.resize(static_cast<size_t>(sz));
                f.seekg(0, std::ios::beg);
                f.read(reinterpret_cast<char*>(out.data()), sz);
                providerId = "playground.mod";
                error.clear();
                return ModFileResult::Loaded;
            }
        }
        return ModFileResult::NotFound;
    }

    // =========================================================================
    // Forge::ModLoadScreen (stub: Playground loads directly without mod-load screen)
    // =========================================================================
    void ModLoadScreen::Uninstall() {}
    void ModLoadScreen::Leave() {}
    void ModLoadScreen::Report(const char*) {}
    bool ModLoadScreen::Up() { return false; }
    void ModLoadScreen::Step(int, const char*) {}
    bool ModLoadScreen::Install(const std::vector<ModRecord>&) { return true; }
    bool ModLoadScreen::Enter() { return false; }

    // =========================================================================
    // Forge::ModManagerApi (null table in Playground — only core mods use it)
    // =========================================================================
    bool ModManagerApi::Install() { return true; }
    const AmodModManagerApi* ModManagerApi::Table() { return nullptr; }
    void ModManagerApi::Clear() {}
    int ModManagerApi::Find(const char*) { return -1; }
    bool ModManagerApi::SetEnabled(int, bool, std::string&) { return false; }
}
