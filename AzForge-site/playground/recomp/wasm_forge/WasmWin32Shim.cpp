#include "compat/windows.h"
#include "../RecompCpu.h"
#include "../Win32Env.h"
#include "../D3d8Device.h"
#include <sys/stat.h>
#include <cstring>
#include <string>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#endif

extern "C" {

void InitializeCriticalSection(LPCRITICAL_SECTION cs) { if (cs) cs->reserved = 1; }
void DeleteCriticalSection(LPCRITICAL_SECTION cs)     { if (cs) cs->reserved = 0; }
void EnterCriticalSection(LPCRITICAL_SECTION)         {}
void LeaveCriticalSection(LPCRITICAL_SECTION)         {}

SIZE_T VirtualQuery(LPCVOID lpAddress, PMEMORY_BASIC_INFORMATION lpBuffer, SIZE_T dwLength) {
    if (!lpBuffer || dwLength < sizeof(MEMORY_BASIC_INFORMATION)) return 0;
    std::memset(lpBuffer, 0, sizeof(MEMORY_BASIC_INFORMATION));
    const uintptr_t addr = reinterpret_cast<uintptr_t>(lpAddress);
    const uintptr_t limit = static_cast<uintptr_t>(Recomp_MemLimit());
    if (addr < 0x00010000u || addr >= limit) {
        lpBuffer->BaseAddress = const_cast<void*>(lpAddress);
        lpBuffer->State = MEM_FREE;
        lpBuffer->Protect = PAGE_NOACCESS;
        lpBuffer->RegionSize = 0;
        return sizeof(MEMORY_BASIC_INFORMATION);
    }
    const uintptr_t pageBase = addr & ~uintptr_t(0xFFFu);
    lpBuffer->BaseAddress = reinterpret_cast<void*>(pageBase);
    lpBuffer->AllocationBase = reinterpret_cast<void*>(pageBase < 0x08000000u ? 0x00400000u : 0x08000000u);
    lpBuffer->AllocationProtect = PAGE_EXECUTE_READWRITE;
    lpBuffer->RegionSize = limit - pageBase;
    lpBuffer->State = MEM_COMMIT;
    lpBuffer->Protect = PAGE_EXECUTE_READWRITE;
    lpBuffer->Type = 0x20000u; // MEM_PRIVATE
    return sizeof(MEMORY_BASIC_INFORMATION);
}

BOOL VirtualProtect(LPVOID /*lpAddress*/, SIZE_T /*dwSize*/, DWORD /*flNewProtect*/, DWORD* lpflOldProtect) {
    if (lpflOldProtect) *lpflOldProtect = PAGE_EXECUTE_READWRITE;
    return TRUE;
}

BOOL FlushInstructionCache(HANDLE, LPCVOID, SIZE_T) { return TRUE; }
HANDLE GetCurrentProcess(void) { return reinterpret_cast<HANDLE>(1); }

DWORD GetTickCount(void) {
#ifdef __EMSCRIPTEN__
    return static_cast<DWORD>(emscripten_get_now());
#else
    return 0;
#endif
}

BOOL QueryPerformanceCounter(LARGE_INTEGER* out) {
    if (!out) return FALSE;
#ifdef __EMSCRIPTEN__
    out->QuadPart = static_cast<int64_t>(emscripten_get_now() * 1000.0);
#else
    out->QuadPart = 0;
#endif
    return TRUE;
}

BOOL QueryPerformanceFrequency(LARGE_INTEGER* out) {
    if (!out) return FALSE;
    out->QuadPart = 1000000LL;
    return TRUE;
}

void Sleep(DWORD) {}

HWND GetFocus(void)            { return reinterpret_cast<HWND>(static_cast<uintptr_t>(Win32_GetMainHwnd())); }
HWND GetActiveWindow(void)     { return reinterpret_cast<HWND>(static_cast<uintptr_t>(Win32_GetMainHwnd())); }
HWND GetForegroundWindow(void) { return reinterpret_cast<HWND>(static_cast<uintptr_t>(Win32_GetMainHwnd())); }

int ShowCursor(BOOL bShow) {
    return Win32_HostShowCursor(bShow != FALSE);
}

SHORT GetAsyncKeyState(int vKey) {
    return Win32_HostGetAsyncKeyState(vKey);
}

BOOL GetCursorPos(LPPOINT pt) {
    if (!pt) return FALSE;
    int32_t x = 0, y = 0;
    Win32_HostGetCursorPos(&x, &y);
    pt->x = x; pt->y = y;
    return TRUE;
}

BOOL SetCursorPos(int x, int y) {
    Win32_HostSetCursorPos(x, y);
    return TRUE;
}

BOOL ScreenToClient(HWND, LPPOINT) { return TRUE; }

BOOL GetWindowRect(HWND hWnd, LPRECT rc) {
    if (!rc) return FALSE;
    int32_t l = 0, t = 0, r = 0, b = 0;
    bool ok = Win32_HostGetWindowRect(static_cast<uint32_t>(reinterpret_cast<uintptr_t>(hWnd)), &l, &t, &r, &b);
    rc->left = l; rc->top = t; rc->right = r; rc->bottom = b;
    return ok ? TRUE : FALSE;
}

BOOL GetClientRect(HWND hWnd, LPRECT rc) {
    return GetWindowRect(hWnd, rc);
}

HWND GetDlgItem(HWND hDlg, int nIDDlgItem) {
    uint32_t h = Win32_HostGetDlgItem(static_cast<uint32_t>(reinterpret_cast<uintptr_t>(hDlg)), nIDDlgItem);
    return reinterpret_cast<HWND>(static_cast<uintptr_t>(h));
}

BOOL SetWindowTextA(HWND hWnd, LPCSTR lpString) {
    return Win32_HostSetWindowTextA(static_cast<uint32_t>(reinterpret_cast<uintptr_t>(hWnd)), lpString) ? TRUE : FALSE;
}

int GetWindowTextA(HWND hWnd, LPSTR lpString, int nMaxCount) {
    return Win32_HostGetWindowTextA(static_cast<uint32_t>(reinterpret_cast<uintptr_t>(hWnd)), lpString, nMaxCount);
}

BOOL SetDlgItemTextA(HWND hDlg, int nIDDlgItem, LPCSTR lpString) {
    HWND h = GetDlgItem(hDlg, nIDDlgItem);
    return h ? SetWindowTextA(h, lpString) : FALSE;
}

UINT GetDlgItemTextA(HWND hDlg, int nIDDlgItem, LPSTR lpString, int cchMax) {
    HWND h = GetDlgItem(hDlg, nIDDlgItem);
    return h ? static_cast<UINT>(GetWindowTextA(h, lpString, cchMax)) : 0u;
}

BOOL EnableWindow(HWND hWnd, BOOL bEnable) {
    return Win32_HostEnableWindow(static_cast<uint32_t>(reinterpret_cast<uintptr_t>(hWnd)), bEnable != FALSE) ? TRUE : FALSE;
}

BOOL IsWindowEnabled(HWND hWnd) {
    return Win32_HostIsWindowEnabled(static_cast<uint32_t>(reinterpret_cast<uintptr_t>(hWnd))) ? TRUE : FALSE;
}

BOOL ShowWindow(HWND hWnd, int nCmdShow) {
    return Win32_HostShowWindow(static_cast<uint32_t>(reinterpret_cast<uintptr_t>(hWnd)), nCmdShow) ? TRUE : FALSE;
}

BOOL IsWindowVisible(HWND hWnd) {
    return Win32_HostIsWindowVisible(static_cast<uint32_t>(reinterpret_cast<uintptr_t>(hWnd))) ? TRUE : FALSE;
}

BOOL MoveWindow(HWND, int, int, int, int, BOOL) { return TRUE; }

LRESULT SendMessageA(HWND hWnd, UINT msg, WPARAM /*wParam*/, LPARAM lParam) {
    if (msg == WM_SETTEXT && lParam) {
        return SetWindowTextA(hWnd, reinterpret_cast<LPCSTR>(lParam)) ? TRUE : FALSE;
    }
    return 0;
}

LRESULT SendDlgItemMessageA(HWND hDlg, int nIDDlgItem, UINT msg, WPARAM wParam, LPARAM lParam) {
    return SendMessageA(GetDlgItem(hDlg, nIDDlgItem), msg, wParam, lParam);
}

BOOL PostMessageA(HWND, UINT, WPARAM, LPARAM) { return TRUE; }

LONG GetWindowLongA(HWND hWnd, int nIndex) {
    if (nIndex == GWL_STYLE) {
        LONG st = 0;
        if (IsWindowVisible(hWnd)) st |= static_cast<LONG>(WS_VISIBLE);
        if (!IsWindowEnabled(hWnd)) st |= static_cast<LONG>(WS_DISABLED);
        return st;
    }
    return 0;
}

DWORD GetFileAttributesA(LPCSTR lpFileName) {
    if (!lpFileName || !*lpFileName) return INVALID_FILE_ATTRIBUTES;
    struct stat st;
    if (stat(lpFileName, &st) != 0) return INVALID_FILE_ATTRIBUTES;
    return S_ISDIR(st.st_mode) ? FILE_ATTRIBUTE_DIRECTORY : 0x80u;
}

DWORD GetFileAttributesW(LPCWSTR lpFileName) {
    if (!lpFileName) return INVALID_FILE_ATTRIBUTES;
    std::string utf8;
    for (const wchar_t* p = lpFileName; *p; ++p) {
        utf8.push_back(static_cast<char>(*p & 0x7Fu));
    }
    return GetFileAttributesA(utf8.c_str());
}

HMODULE GetModuleHandleA(LPCSTR) { return nullptr; }
HMODULE LoadLibraryA(LPCSTR)     { return nullptr; }
BOOL    FreeLibrary(HMODULE)     { return TRUE; }
FARPROC GetProcAddress(HMODULE, LPCSTR) { return nullptr; }
void    OutputDebugStringA(LPCSTR) {}
int     MessageBoxA(HWND, LPCSTR, LPCSTR, UINT) { return 1; }

} // extern "C"
