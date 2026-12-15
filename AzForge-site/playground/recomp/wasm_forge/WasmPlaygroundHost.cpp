#include "WasmPlaygroundHost.h"
#include "WasmCallBridge.h"
#include "../RecompCpu.h"
#include "../Win32Env.h"
#include "../D3d8Device.h"

#include "src/Api/AzmApi.h"
#include "src/Api/BlockExpressionApi.h"
#include "src/Api/BonusesApi.h"
#include "src/Api/BoxMenuApi.h"
#include "src/Api/CameraApi.h"
#include "src/Api/ConfigApi.h"
#include "src/Api/ConsoleApi.h"
#include "src/Api/CtrlsApi.h"
#include "src/Api/DatApi.h"
#include "src/Api/DemoApi.h"
#include "src/Api/FilesApi.h"
#include "src/Api/FrameApi.h"
#include "src/Api/HudApi.h"
#include "src/Api/InputApi.h"
#include "src/Api/InteropApi.h"
#include "src/Api/InventoryApi.h"
#include "src/Api/LauncherApi.h"
#include "src/Api/LevelEditorApi.h"
#include "src/Api/MmdApi.h"
#include "src/Api/ModContext.h"
#include "src/Api/ModManagerApi.h"
#include "src/Api/MonstersApi.h"
#include "src/Api/ObjectsMenuApi.h"
#include "src/Api/ParticlesApi.h"
#include "src/Api/PlayerApi.h"
#include "src/Api/RenderApi.h"
#include "src/Api/SavApi.h"
#include "src/Api/ShaderApi.h"
#include "src/Api/SoundApi.h"
#include "src/Api/SpriteFontApi.h"
#include "src/Api/StageApi.h"
#include "src/Api/TextureApi.h"
#include "src/Api/WorldApi.h"
#include "src/Core/ForgeLog.h"
#include "src/Core/ForgeSubsystems.h"
#include "src/Core/ForgeVersion.h"
#include "src/Game/D3d8Hook.h"
#include "src/Game/GameAddresses.h"
#include "src/Game/GameFunctions.h"
#include "src/Game/GameModule.h"
#include "src/Game/GameSymbols.h"
#include "src/Game/PackageHook.h"
#include "src/Mods/ModStore.h"

#include <dlfcn.h>
#include <string>
#include <cstring>
#include <cstdio>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#endif

namespace
{
    using namespace Forge;

    typedef int (__cdecl* InitRoutine)(const AmodApi* api);
    typedef void (__cdecl* ShutdownRoutine)(void);

    bool            g_subsystemsInstalled = false;
    int             g_installedCount = 0;
    ModContext      g_mod;
    void*           g_dlHandle = nullptr;
    ShutdownRoutine g_shutdownFn = nullptr;
    bool            g_modInitialised = false;

    void InstallOne(const char* name, bool (*install)())
    {
        const bool ok = install();
        Subsystems::Record(name, ok);
        if (ok) ++g_installedCount;
    }

    void ForgetAllSubsystems(ModContext* ctx)
    {
        FrameApi::ForgetMod(ctx);
        LauncherApi::ForgetMod(ctx);
        ObjectsMenuApi::ForgetMod(ctx);
        BoxMenuApi::ForgetMod(ctx);
        BlockExpressionApi::ForgetMod(ctx);
        ConsoleApi::ForgetMod(ctx);
        RenderApi::ForgetMod(ctx);
        WorldApi::ForgetMod(ctx);
        CtrlsApi::ForgetMod(ctx);
        BonusesApi::ForgetMod(ctx);
        InventoryApi::ForgetMod(ctx);
        HudApi::ForgetMod(ctx);
        MonstersApi::ForgetMod(ctx);
        MmdApi::ForgetMod(ctx);
        StageApi::ForgetMod(ctx);
        AzmApi::ForgetMod(ctx);
        ShaderApi::ForgetMod(ctx);
        SpriteFontApi::ForgetMod(ctx);
        TextureApi::ForgetMod(ctx);
        SoundApi::ForgetMod(ctx);
        PlayerApi::ForgetMod(ctx);
        CameraApi::ForgetMod(ctx);
        ParticlesApi::ForgetMod(ctx);
        FilesApi::ForgetMod(ctx);
        ConfigApi::ForgetMod(ctx);
        DatApi::ForgetMod(ctx);
        SavApi::ForgetMod(ctx);
        LevelEditorApi::ForgetMod(ctx);
        DemoApi::ForgetMod(ctx);
        InputApi::ForgetMod(ctx);
        ModStore::Drop(ctx);
        InteropApi::ForgetMod(ctx);
        ctx->owned.ReleaseAll();
    }
}

bool WasmForge_InstallSubsystems()
{
    if (g_subsystemsInstalled)
    {
        WasmForge_UninstallSubsystems();
    }

    g_installedCount = 0;
    WasmBridge::ResetAllHooks();
    Subsystems::Clear();
    D3d8Hook::Attach(nullptr);

    if (!GameModule::Initialize() || !GameSymbols::Resolve() || !GameFunctions::Bind())
    {
        FORGE_LOG_ERROR("AzForge WASM failed to resolve game symbols");
        return false;
    }

    PackageHook::Install();

    InstallOne("launcher", &LauncherApi::Install);
    InstallOne("objects_menu", &ObjectsMenuApi::Install);
    InstallOne("box_menu", &BoxMenuApi::Install);
    InstallOne("frame", &FrameApi::Install);
    InstallOne("console", &ConsoleApi::Install);
    InstallOne("render", &RenderApi::Install);
    InstallOne("world", &WorldApi::Install);
    InstallOne("bonuses", &BonusesApi::Install);
    InstallOne("inventory", &InventoryApi::Install);
    InstallOne("hud", &HudApi::Install);
    InstallOne("monsters", &MonstersApi::Install);
    InstallOne("mmd", &MmdApi::Install);
    InstallOne("textures", &TextureApi::Install);
    InstallOne("sound", &SoundApi::Install);
    InstallOne("player", &PlayerApi::Install);
    InstallOne("ctrls", &CtrlsApi::Install);
    InstallOne("camera", &CameraApi::Install);
    InstallOne("particles", &ParticlesApi::Install);
    InstallOne("files", &FilesApi::Install);
    InstallOne("config", &ConfigApi::Install);
    InstallOne("scores", &DatApi::Install);
    InstallOne("sav", &SavApi::Install);
    InstallOne("interop", &InteropApi::Install);
    InstallOne("input", &InputApi::Install);
    InstallOne("level_editor", &LevelEditorApi::Install);
    InstallOne("demo", &DemoApi::Install);
    InstallOne("sprite_font", &SpriteFontApi::Install);
    InstallOne("stage", &StageApi::Install);
    InstallOne("azm", &AzmApi::Install);
    InstallOne("shader", &ShaderApi::Install);

    ModManagerApi::Install();
    Subsystems::Record("block_expression", true);
    ++g_installedCount;

    Subsystems::WriteSummary();
    g_subsystemsInstalled = true;
    return true;
}

void WasmForge_UninstallSubsystems()
{
    if (!g_subsystemsInstalled) return;

    WasmForge_UnloadMod();

    PackageHook::Uninstall();
    D3d8Hook::Detach();
    LauncherApi::Uninstall();
    ObjectsMenuApi::Uninstall();
    BoxMenuApi::Uninstall();
    FrameApi::Uninstall();
    ConfigApi::Uninstall();
    DatApi::Uninstall();
    SavApi::Uninstall();
    BonusesApi::Uninstall();
    InventoryApi::Uninstall();
    ParticlesApi::Uninstall();
    FilesApi::Uninstall();
    ConsoleApi::Uninstall();
    HudApi::Uninstall();
    MonstersApi::Uninstall();
    AzmApi::Uninstall();
    ShaderApi::Uninstall();
    MmdApi::Uninstall();
    TextureApi::Uninstall();
    SoundApi::Uninstall();
    PlayerApi::Uninstall();
    CtrlsApi::Uninstall();
    CameraApi::Uninstall();
    RenderApi::Uninstall();
    WorldApi::Uninstall();
    InteropApi::Uninstall();
    InputApi::Uninstall();
    LevelEditorApi::Uninstall();
    DemoApi::Uninstall();
    SpriteFontApi::Uninstall();
    StageApi::Uninstall();
    ModManagerApi::Clear();
    Subsystems::Clear();
    WasmBridge::ResetAllHooks();

    g_subsystemsInstalled = false;
    g_installedCount = 0;
}

void WasmForge_OnGameInitialized()
{
    if (!Subsystems::IsAvailable("sound") && SoundApi::Install())
    {
        Subsystems::Record("sound", true);
        ++g_installedCount;
        if (g_modInitialised) g_mod.table.sound = SoundApi::Table();
    }
    // StageApi requires GameStateCurrent (which may be created during Game_Init);
    // retry StageApi::Install cleanly if it wasn't available pre-launcher.
    if (!Subsystems::IsAvailable("stage"))
    {
        if (StageApi::Install())
        {
            Subsystems::Record("stage", true);
            ++g_installedCount;
            if (g_modInitialised)
            {
                g_mod.table.stage = StageApi::Table();
            }
        }
    }
}

void WasmForge_UnloadMod()
{
    if (g_modInitialised || g_dlHandle != nullptr)
    {
        ForgetAllSubsystems(&g_mod);
        if (g_modInitialised && g_shutdownFn != nullptr)
        {
            g_shutdownFn();
        }
        g_modInitialised = false;
        g_shutdownFn = nullptr;
        if (g_dlHandle != nullptr)
        {
            dlclose(g_dlHandle);
            g_dlHandle = nullptr;
        }
        g_mod.id.clear();
        g_mod.version.clear();
        g_mod.capabilities.clear();
        g_mod.table = {};
    }
}

int WasmForge_LoadMod(const char* memfsWasmPath)
{
    if (!g_subsystemsInstalled || !memfsWasmPath || !*memfsWasmPath) return AMOD_ERROR;

    WasmForge_UnloadMod();
    void* handle = dlopen(memfsWasmPath, RTLD_NOW | RTLD_LOCAL);
    if (!handle)
    {
        const char* err = dlerror();
        FORGE_LOG_ERROR("Failed to open mod.wasm (%s): %s", memfsWasmPath, err ? err : "unknown error");
        return AMOD_ERROR;
    }

    InitRoutine initFn = reinterpret_cast<InitRoutine>(dlsym(handle, "AmodInit"));
    ShutdownRoutine shutdownFn = reinterpret_cast<ShutdownRoutine>(dlsym(handle, "AmodShutdown"));
    AmodUpdateRoutine updateFn = reinterpret_cast<AmodUpdateRoutine>(dlsym(handle, "AmodUpdate"));

    if (!initFn)
    {
        FORGE_LOG_ERROR("Compiled mod does not export AmodInit");
        dlclose(handle);
        return AMOD_ERROR;
    }

    g_dlHandle = handle;
    g_shutdownFn = shutdownFn;
    g_mod.id = "playground.mod";
    g_mod.version = "1.0.0";
    g_mod.capabilities = { "interop" };
    g_mod.failCode = AMOD_FAIL_NONE;
    g_mod.failText.clear();
    BuildApiTable(g_mod);

    const int rc = initFn(&g_mod.table);
    if (rc != AMOD_OK)
    {
        FORGE_LOG_ERROR("AmodInit returned error code %d", rc);
        g_shutdownFn = nullptr;
        WasmForge_UnloadMod();
        return rc;
    }

    if (updateFn)
    {
        FrameApi::Register(&g_mod, updateFn);
    }

    g_modInitialised = true;
    FORGE_LOG_INFO("AmodInit succeeded for %s", memfsWasmPath);
    return AMOD_OK;
}

int WasmForge_IsModLoaded()
{
    return g_modInitialised ? 1 : 0;
}

int WasmForge_GetSubsystemCount()
{
    return g_installedCount;
}

namespace
{
    bool TryHandleMenuShowCommand(const char* cmdLine)
    {
        using namespace Forge;
        const char* p = cmdLine;
        while (*p == ' ' || *p == '\t') ++p;
        if (std::strncmp(p, "m_show", 6) != 0) return false;
        p += 6;
        if (*p != ' ' && *p != '\t') return false;
        while (*p == ' ' || *p == '\t') ++p;
        if (*p == '\0') return false;

        // Parse <menuId> and optional <scriptPath>
        std::string menuId;
        while (*p && *p != ' ' && *p != '\t' && *p != '\r' && *p != '\n')
        {
            menuId.push_back(*p++);
        }
        while (*p == ' ' || *p == '\t') ++p;
        std::string scriptPath;
        if (*p == '"')
        {
            ++p;
            while (*p && *p != '"' && *p != '\r' && *p != '\n') scriptPath.push_back(*p++);
        }
        else
        {
            while (*p && *p != ' ' && *p != '\t' && *p != '\r' && *p != '\n') scriptPath.push_back(*p++);
        }
        if (menuId.empty()) return false;

        void* const* const managerSlot =
            reinterpret_cast<void* const*>(GameModule::Resolve(GameAddress::kMenuManager));
        if (!managerSlot || !*managerSlot) return false;
        void* const manager = *managerSlot;

        typedef void* (__fastcall* FindMenuRoutine)(void* mgr, void* unused, const char* id);
        typedef void  (__fastcall* CloseAllRoutine)(void* mgr, void* unused);
        typedef void  (__fastcall* SwitchToRoutine)(void* mgr, void* unused, const char* id, int flag);
        typedef char  (__fastcall* LoadFromScriptRoutine)(void* mgr, void* unused, const char* id, const char* script);

        const FindMenuRoutine findMenu =
            reinterpret_cast<FindMenuRoutine>(GameModule::Resolve(GameAddress::kMenuFindByMenuId));
        const CloseAllRoutine closeAll =
            reinterpret_cast<CloseAllRoutine>(GameModule::Resolve(GameAddress::kMenuCloseAll));
        const SwitchToRoutine switchTo =
            reinterpret_cast<SwitchToRoutine>(GameModule::Resolve(GameAddress::kMenuSwitchTo));
        const LoadFromScriptRoutine loadFromScript =
            reinterpret_cast<LoadFromScriptRoutine>(GameModule::Resolve(GameAddress::kMenuLoadFromScript));

        if (!findMenu || !closeAll || !switchTo) return false;

        void* menu = findMenu(manager, nullptr, menuId.c_str());
        if (!menu)
        {
            FORGE_LOG_WARN("m_show: menu '%s' not found", menuId.c_str());
            return true;
        }

        closeAll(manager, nullptr);

        if (!scriptPath.empty() && loadFromScript)
        {
            loadFromScript(manager, nullptr, menuId.c_str(), scriptPath.c_str());
            menu = findMenu(manager, nullptr, menuId.c_str());
            if (!menu) return true;
        }

        const char* const stableId =
            reinterpret_cast<const char*>(static_cast<uint8_t*>(menu) + GameAddress::kMenuIdOffset);
        switchTo(manager, nullptr, stableId, 0);
        return true;
    }
}

void WasmForge_ExecConsole(const char* cmdLine)
{
    if (!cmdLine || !*cmdLine) return;
    if (TryHandleMenuShowCommand(cmdLine)) return;

    static ModContext s_sysMod;
    if (s_sysMod.magic != kModContextMagic)
    {
        s_sysMod.magic = kModContextMagic;
        s_sysMod.id = "playground.console";
        s_sysMod.version = "1.0.0";
    }
    if (const AmodConsoleApi* con = ConsoleApi::Table())
    {
        if (con->Execute)
        {
            con->Execute(&s_sysMod, cmdLine);
            return;
        }
    }
}
