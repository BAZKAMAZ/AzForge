#pragma once
#include <cstdint>
#include <string>

// Synthetic IAT function pseudo-addresses in g_mem: [0x00700000 .. 0x00701000)
constexpr uint32_t WIN32_IAT_THUNK_BASE = 0x00700000u;
constexpr uint32_t RECOMP_RET_SENTINEL  = 0x007FFFF0u;

// Initializes PE IAT thunks in g_mem, virtual registry, window & input state.
void Win32_InitIAT();
void Win32_ResetState();

// Dispatches a call when `va` is a synthetic Win32 / GDI32 / WINMM / ADVAPI32 / OpenAL32 IAT thunk.
bool Win32_DispatchIAT(uint32_t va);

// Browser input feeders -> Win32 message queue + GetAsyncKeyState + cursor position
void Win32_OnKey(int vk, bool down);
void Win32_OnChar(int ch);
void Win32_OnMouseMove(int clientX, int clientY, int viewW, int viewH);
void Win32_OnMouseButton(int button, bool down);
void Win32_OnMouseWheel(int delta);

// Dialog UI interaction from browser HTML overlay (when a Win32 modal dialog 101/102/104 is open)
bool Win32_IsDialogOpen();
std::string Win32_GetActiveDialogJson();
void Win32_DialogCommand(uint32_t ctrlId, uint32_t notifyCode, int32_t extraValue);
void Win32_SetDialogTitle(const char* title);
void Win32_SetDialogCtrlText(uint32_t ctrlId, const char* text);
void Win32_SetDialogCtrlVisible(uint32_t ctrlId, bool visible);
void Win32_EndTopDialog(uint32_t result);
void Win32_SetModalTickCallback(void (*cb)());

// Pumps queued Win32 window messages synchronously (for frame loop)
void Win32_PumpWindowMessages();

// Returns main game HWND (stored at 0x0067CB9C)
uint32_t Win32_GetMainHwnd();
bool Win32_HasQuitMessage();
void Win32_ResumeAudio();

// Direct C++ host shim helpers (used by WasmWin32Shim.cpp for real LauncherApi / InputApi / CameraApi)
uint32_t Win32_HostGetDlgItem(uint32_t hDlg, int ctrlId);
bool     Win32_HostSetWindowTextA(uint32_t hwnd, const char* text);
int      Win32_HostGetWindowTextA(uint32_t hwnd, char* outBuf, int maxCount);
bool     Win32_HostEnableWindow(uint32_t hwnd, bool enable);
bool     Win32_HostIsWindowEnabled(uint32_t hwnd);
bool     Win32_HostShowWindow(uint32_t hwnd, int nCmdShow);
bool     Win32_HostIsWindowVisible(uint32_t hwnd);
bool     Win32_HostGetWindowRect(uint32_t hwnd, int32_t* l, int32_t* t, int32_t* r, int32_t* b);
int      Win32_HostShowCursor(bool show);
int16_t  Win32_HostGetAsyncKeyState(int vk);
void     Win32_HostGetCursorPos(int32_t* x, int32_t* y);
void     Win32_HostSetCursorPos(int32_t x, int32_t y);
