#pragma once
// Minimal Win32 / MSVC compatibility shim for compiling real AzForge/src/Api/*.cpp
// natively with Emscripten/Clang on wasm32.

#include <cstdint>
#include <cstddef>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cstdarg>
#include <strings.h>

#ifndef __cdecl
#define __cdecl
#endif
#ifndef __stdcall
#define __stdcall
#endif
#ifndef __fastcall
#define __fastcall
#endif
#ifndef __thiscall
#define __thiscall
#endif
#ifndef WINAPI
#define WINAPI
#endif
#ifndef CALLBACK
#define CALLBACK
#endif
#ifndef APIENTRY
#define APIENTRY
#endif

// Neutralize MSVC SEH in the 5 API files that guard raw memory reads
#ifndef __try
#define __try if (true)
#endif
#ifndef __except
#define __except(x) if (false)
#endif
#ifndef EXCEPTION_EXECUTE_HANDLER
#define EXCEPTION_EXECUTE_HANDLER 1
#endif
static inline unsigned long GetExceptionCode(void) { return 0ul; }

// MSVC CRT safe-string helpers
#ifndef _TRUNCATE
#define _TRUNCATE ((size_t)-1)
#endif

static inline int _stricmp(const char* a, const char* b) {
    return strcasecmp(a ? a : "", b ? b : "");
}
static inline int _strnicmp(const char* a, const char* b, size_t n) {
    return strncasecmp(a ? a : "", b ? b : "", n);
}
static inline int strcpy_s(char* dst, size_t dstSz, const char* src) {
    if (!dst || dstSz == 0) return 22;
    if (!src) { dst[0] = '\0'; return 22; }
    size_t len = strlen(src);
    if (len >= dstSz) len = dstSz - 1;
    memcpy(dst, src, len);
    dst[len] = '\0';
    return 0;
}
template <size_t N>
static inline int strcpy_s(char (&dst)[N], const char* src) {
    return strcpy_s(dst, N, src);
}
static inline int strncpy_s(char* dst, size_t dstSz, const char* src, size_t count) {
    if (!dst || dstSz == 0) return 22;
    if (!src) { dst[0] = '\0'; return 22; }
    size_t slen = strlen(src);
    size_t copyLen = (count == _TRUNCATE) ? slen : (count < slen ? count : slen);
    if (copyLen >= dstSz) copyLen = dstSz - 1;
    memcpy(dst, src, copyLen);
    dst[copyLen] = '\0';
    return 0;
}
template <size_t N>
static inline int strncpy_s(char (&dst)[N], const char* src, size_t count) {
    return strncpy_s(dst, N, src, count);
}
static inline int sprintf_s(char* buf, size_t bufSz, const char* fmt, ...) {
    if (!buf || bufSz == 0) return -1;
    va_list ap;
    va_start(ap, fmt);
    int r = vsnprintf(buf, bufSz, fmt, ap);
    va_end(ap);
    return r;
}
template <size_t N>
static inline int sprintf_s(char (&buf)[N], const char* fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    int r = vsnprintf(buf, N, fmt, ap);
    va_end(ap);
    return r;
}
static inline int _snprintf_s(char* buf, size_t bufSz, size_t /*maxCount*/, const char* fmt, ...) {
    if (!buf || bufSz == 0) return -1;
    va_list ap;
    va_start(ap, fmt);
    int r = vsnprintf(buf, bufSz, fmt, ap);
    va_end(ap);
    return r;
}
template <size_t N>
static inline int _snprintf_s(char (&buf)[N], size_t /*maxCount*/, const char* fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    int r = vsnprintf(buf, N, fmt, ap);
    va_end(ap);
    return r;
}
#ifndef sscanf_s
#define sscanf_s sscanf
#endif
static inline int vsnprintf_s(char* buf, size_t bufSz, size_t /*maxCount*/, const char* fmt, va_list ap) {
    if (!buf || bufSz == 0) return -1;
    return vsnprintf(buf, bufSz, fmt, ap);
}
static inline int _vsnprintf_s(char* buf, size_t bufSz, size_t /*maxCount*/, const char* fmt, va_list ap) {
    if (!buf || bufSz == 0) return -1;
    return vsnprintf(buf, bufSz, fmt, ap);
}
static inline int fopen_s(FILE** out, const char* path, const char* mode) {
    if (!out) return 22;
    *out = fopen(path, mode);
    return *out ? 0 : 2;
}

// Basic Win32 scalar & handle types (all exact 32-bit x86 sizes on wasm32)
typedef int                 BOOL;
typedef uint8_t             BYTE;
typedef uint16_t            WORD;
typedef uint32_t            DWORD;
typedef unsigned int        UINT;
typedef int                 INT;
typedef int32_t             LONG;
typedef uint32_t            ULONG;
typedef int16_t             SHORT;
typedef uint16_t            USHORT;
typedef int32_t             HRESULT;
typedef intptr_t            LRESULT;
typedef uintptr_t           WPARAM;
typedef intptr_t            LPARAM;
typedef uintptr_t           ULONG_PTR;
typedef uintptr_t           DWORD_PTR;
typedef size_t              SIZE_T;
typedef char                CHAR;
typedef wchar_t             WCHAR;
typedef const char*         LPCSTR;
typedef char*               LPSTR;
typedef const wchar_t*      LPCWSTR;
typedef wchar_t*            LPWSTR;
typedef void*               PVOID;
typedef void*               LPVOID;
typedef const void*         LPCVOID;
typedef void*               HANDLE;
typedef void*               HWND;
typedef void*               HINSTANCE;
typedef void*               HMODULE;
typedef void*               HDC;
typedef void*               HGDIOBJ;
typedef void*               HBRUSH;
typedef void*               HFONT;
typedef void*               FARPROC;

#ifndef TRUE
#define TRUE 1
#endif
#ifndef FALSE
#define FALSE 0
#endif
#ifndef MAX_PATH
#define MAX_PATH 260
#endif
#ifndef S_OK
#define S_OK ((HRESULT)0L)
#endif
#ifndef S_FALSE
#define S_FALSE ((HRESULT)1L)
#endif
#ifndef E_FAIL
#define E_FAIL ((HRESULT)0x80004005L)
#endif
#ifndef SUCCEEDED
#define SUCCEEDED(hr) (((HRESULT)(hr)) >= 0)
#endif
#ifndef FAILED
#define FAILED(hr) (((HRESULT)(hr)) < 0)
#endif

// Memory protection & VirtualQuery constants
#define PAGE_NOACCESS           0x01u
#define PAGE_READONLY           0x02u
#define PAGE_READWRITE          0x04u
#define PAGE_WRITECOPY          0x08u
#define PAGE_EXECUTE            0x10u
#define PAGE_EXECUTE_READ       0x20u
#define PAGE_EXECUTE_READWRITE  0x40u
#define PAGE_EXECUTE_WRITECOPY  0x80u
#define PAGE_GUARD              0x100u
#define MEM_COMMIT              0x1000u
#define MEM_RESERVE             0x2000u
#define MEM_FREE                0x10000u

// Window & dialog constants
#define SW_HIDE             0
#define SW_SHOWNORMAL       1
#define SW_SHOW             5
#define WM_SETTEXT          0x000Cu
#define WM_GETTEXT          0x000Du
#define WM_COMMAND          0x0111u
#define BN_CLICKED          0
#define CB_ADDSTRING        0x0143u
#define CB_SETCURSEL        0x014Eu
#define CB_GETCURSEL        0x0147u
#define CB_RESETCONTENT     0x014Bu
#define BM_GETCHECK         0x00F0u
#define BM_SETCHECK         0x00F1u
#define BST_UNCHECKED       0
#define BST_CHECKED         1
#define GWL_STYLE           (-16)
#define GWL_WNDPROC         (-4)
#define GWLP_WNDPROC        (-4)
#define WM_MOUSEMOVE        0x0200u
#define WM_LBUTTONDOWN      0x0201u
#define WM_LBUTTONUP        0x0202u
#define WM_LBUTTONDBLCLK    0x0203u
#define WM_RBUTTONDOWN      0x0204u
#define WM_RBUTTONUP        0x0205u
#define WM_RBUTTONDBLCLK    0x0206u
#define WM_MBUTTONDOWN      0x0207u
#define WM_MBUTTONUP        0x0208u
#define WM_MBUTTONDBLCLK    0x0209u
#define WM_MOUSEWHEEL       0x020Au
#define WM_KEYDOWN          0x0100u
#define WM_KEYUP            0x0101u
#define WM_CHAR             0x0102u
#define WM_ACTIVATE         0x0006u
#define WM_SETFOCUS         0x0007u
#define WM_KILLFOCUS        0x0008u
#define GET_WHEEL_DELTA_WPARAM(wParam) ((short)HIWORD(wParam))
#define WHEEL_DELTA 120
#define CBM_INIT 0x04u
#define DIB_RGB_COLORS 0u
#define IMAGE_DOS_SIGNATURE 0x5A4Du
#define IMAGE_NT_SIGNATURE  0x00004550u

typedef void* HBITMAP;

#pragma pack(push, 2)
typedef struct tagBITMAPFILEHEADER {
    WORD  bfType;
    DWORD bfSize;
    WORD  bfReserved1;
    WORD  bfReserved2;
    DWORD bfOffBits;
} BITMAPFILEHEADER;
#pragma pack(pop)

typedef struct tagBITMAPINFOHEADER {
    DWORD biSize;
    LONG  biWidth;
    LONG  biHeight;
    WORD  biPlanes;
    WORD  biBitCount;
    DWORD biCompression;
    DWORD biSizeImage;
    LONG  biXPelsPerMeter;
    LONG  biYPelsPerMeter;
    DWORD biClrUsed;
    DWORD biClrImportant;
} BITMAPINFOHEADER;

typedef struct tagRGBQUAD {
    BYTE rgbBlue;
    BYTE rgbGreen;
    BYTE rgbRed;
    BYTE rgbReserved;
} RGBQUAD;

typedef struct tagBITMAPINFO {
    BITMAPINFOHEADER bmiHeader;
    RGBQUAD          bmiColors[1];
} BITMAPINFO;

typedef struct _IMAGE_DOS_HEADER {
    WORD e_magic;
    WORD e_cblp; WORD e_cp; WORD e_crlc; WORD e_cparhdr;
    WORD e_minalloc; WORD e_maxalloc; WORD e_ss; WORD e_sp;
    WORD e_csum; WORD e_ip; WORD e_cs; WORD e_lfarlc; WORD e_ovno;
    WORD e_res[4]; WORD e_oemid; WORD e_oeminfo; WORD e_res2[10];
    LONG e_lfanew;
} IMAGE_DOS_HEADER;

typedef struct _IMAGE_FILE_HEADER {
    WORD  Machine;
    WORD  NumberOfSections;
    DWORD TimeDateStamp;
    DWORD PointerToSymbolTable;
    DWORD NumberOfSymbols;
    WORD  SizeOfOptionalHeader;
    WORD  Characteristics;
} IMAGE_FILE_HEADER;

typedef struct _IMAGE_OPTIONAL_HEADER32 {
    WORD  Magic;
    BYTE  MajorLinkerVersion;
    BYTE  MinorLinkerVersion;
    DWORD SizeOfCode;
    DWORD SizeOfInitializedData;
    DWORD SizeOfUninitializedData;
    DWORD AddressOfEntryPoint;
    DWORD BaseOfCode;
    DWORD BaseOfData;
    DWORD ImageBase;
    DWORD SectionAlignment;
    DWORD FileAlignment;
    WORD  MajorOperatingSystemVersion;
    WORD  MinorOperatingSystemVersion;
    WORD  MajorImageVersion;
    WORD  MinorImageVersion;
    WORD  MajorSubsystemVersion;
    WORD  MinorSubsystemVersion;
    DWORD Win32VersionValue;
    DWORD SizeOfImage;
    DWORD SizeOfHeaders;
    DWORD CheckSum;
    WORD  Subsystem;
    WORD  DllCharacteristics;
    DWORD SizeOfStackReserve;
    DWORD SizeOfStackCommit;
    DWORD SizeOfHeapReserve;
    DWORD SizeOfHeapCommit;
    DWORD LoaderFlags;
    DWORD NumberOfRvaAndSizes;
} IMAGE_OPTIONAL_HEADER32;

typedef struct _IMAGE_NT_HEADERS {
    DWORD Signature;
    IMAGE_FILE_HEADER FileHeader;
    IMAGE_OPTIONAL_HEADER32 OptionalHeader;
} IMAGE_NT_HEADERS;

static inline HDC     GetDC(HWND) { return nullptr; }
static inline int     ReleaseDC(HWND, HDC) { return 1; }
static inline HDC     CreateCompatibleDC(HDC) { return nullptr; }
static inline BOOL    DeleteDC(HDC) { return TRUE; }
static inline HGDIOBJ SelectObject(HDC, HGDIOBJ) { return nullptr; }
static inline BOOL    DeleteObject(HGDIOBJ) { return TRUE; }
static inline HBITMAP CreateDIBitmap(HDC, const BITMAPINFOHEADER*, DWORD, const void*, const BITMAPINFO*, UINT) { return nullptr; }
typedef LRESULT (*WNDPROC)(HWND, UINT, WPARAM, LPARAM);
typedef intptr_t LONG_PTR;
static inline LONG_PTR SetWindowLongPtrA(HWND, int, LONG_PTR) { return 0; }
static inline LONG_PTR GetWindowLongPtrA(HWND, int) { return 0; }
static inline LONG     SetWindowLongA(HWND, int, LONG) { return 0; }
static inline LRESULT  CallWindowProcA(WNDPROC, HWND, UINT, WPARAM, LPARAM) { return 0; }
static inline LRESULT  DefWindowProcA(HWND, UINT, WPARAM, LPARAM) { return 0; }
#define WS_VISIBLE          0x10000000u
#define WS_DISABLED         0x08000000u
#define INVALID_FILE_ATTRIBUTES ((DWORD)-1)
#define FILE_ATTRIBUTE_DIRECTORY 0x10u

#define VK_LBUTTON          0x01
#define VK_RBUTTON          0x02
#define VK_MBUTTON          0x04
#define VK_BACK             0x08
#define VK_TAB              0x09
#define VK_RETURN           0x0D
#define VK_SHIFT            0x10
#define VK_CONTROL          0x11
#define VK_MENU             0x12
#define VK_ESCAPE           0x1B
#define VK_SPACE            0x20
#define VK_LEFT             0x25
#define VK_UP               0x26
#define VK_RIGHT            0x27
#define VK_DOWN             0x28
#define VK_DELETE           0x2E
#define VK_LSHIFT           0xA0
#define VK_RSHIFT           0xA1
#define VK_LCONTROL         0xA2
#define VK_RCONTROL         0xA3

typedef struct tagRECT {
    LONG left;
    LONG top;
    LONG right;
    LONG bottom;
} RECT, *LPRECT;

typedef struct tagPOINT {
    LONG x;
    LONG y;
} POINT, *LPPOINT;

typedef struct tagSIZE {
    LONG cx;
    LONG cy;
} SIZE, *LPSIZE;

typedef struct _MEMORY_BASIC_INFORMATION {
    PVOID BaseAddress;
    PVOID AllocationBase;
    DWORD AllocationProtect;
    SIZE_T RegionSize;
    DWORD State;
    DWORD Protect;
    DWORD Type;
} MEMORY_BASIC_INFORMATION, *PMEMORY_BASIC_INFORMATION;

typedef struct _CRITICAL_SECTION {
    int reserved;
} CRITICAL_SECTION, *LPCRITICAL_SECTION;

typedef struct _LARGE_INTEGER {
    int64_t QuadPart;
} LARGE_INTEGER;

#ifndef LOWORD
#define LOWORD(l) ((WORD)(((DWORD_PTR)(l)) & 0xFFFFu))
#endif
#ifndef HIWORD
#define HIWORD(l) ((WORD)((((DWORD_PTR)(l)) >> 16) & 0xFFFFu))
#endif
#ifndef ZeroMemory
#define ZeroMemory(dst, len) memset((dst), 0, (len))
#endif
#ifndef CopyMemory
#define CopyMemory(dst, src, len) memcpy((dst), (src), (len))
#endif
#ifndef SWP_NOSIZE
#define SWP_NOSIZE          0x0001u
#define SWP_NOMOVE          0x0002u
#define SWP_NOZORDER        0x0004u
#define SWP_NOACTIVATE      0x0010u
#define SWP_FRAMECHANGED    0x0020u
#define SWP_SHOWWINDOW      0x0040u
#define SWP_HIDEWINDOW      0x0080u
#endif
#ifndef INVALID_HANDLE_VALUE
#define INVALID_HANDLE_VALUE ((HANDLE)(intptr_t)-1)
#endif

static inline DWORD GetLastError(void) { return 0; }
static inline DWORD GetCurrentThreadId(void) { return 1; }
static inline BOOL IsWindow(HWND hWnd) { return hWnd != nullptr ? TRUE : FALSE; }
static inline BOOL SetWindowPos(HWND, HWND, int, int, int, int, UINT) { return TRUE; }
static inline BOOL InvalidateRect(HWND, const RECT*, BOOL) { return TRUE; }
static inline int GetSystemMetrics(int) { return 0; }

#ifdef __cplusplus
extern "C" {
#endif

void    InitializeCriticalSection(LPCRITICAL_SECTION cs);
void    DeleteCriticalSection(LPCRITICAL_SECTION cs);
void    EnterCriticalSection(LPCRITICAL_SECTION cs);
void    LeaveCriticalSection(LPCRITICAL_SECTION cs);

SIZE_T  VirtualQuery(LPCVOID lpAddress, PMEMORY_BASIC_INFORMATION lpBuffer, SIZE_T dwLength);
BOOL    VirtualProtect(LPVOID lpAddress, SIZE_T dwSize, DWORD flNewProtect, DWORD* lpflOldProtect);
BOOL    FlushInstructionCache(HANDLE hProcess, LPCVOID lpBaseAddress, SIZE_T dwSize);
HANDLE  GetCurrentProcess(void);

DWORD   GetTickCount(void);
BOOL    QueryPerformanceCounter(LARGE_INTEGER* out);
BOOL    QueryPerformanceFrequency(LARGE_INTEGER* out);
void    Sleep(DWORD ms);

HWND    GetFocus(void);
HWND    GetActiveWindow(void);
HWND    GetForegroundWindow(void);
int     ShowCursor(BOOL bShow);
SHORT   GetAsyncKeyState(int vKey);
BOOL    GetCursorPos(LPPOINT pt);
BOOL    SetCursorPos(int x, int y);
BOOL    ScreenToClient(HWND hWnd, LPPOINT pt);
BOOL    GetWindowRect(HWND hWnd, LPRECT rc);
BOOL    GetClientRect(HWND hWnd, LPRECT rc);

HWND    GetDlgItem(HWND hDlg, int nIDDlgItem);
BOOL    SetWindowTextA(HWND hWnd, LPCSTR lpString);
int     GetWindowTextA(HWND hWnd, LPSTR lpString, int nMaxCount);
BOOL    SetDlgItemTextA(HWND hDlg, int nIDDlgItem, LPCSTR lpString);
UINT    GetDlgItemTextA(HWND hDlg, int nIDDlgItem, LPSTR lpString, int cchMax);
BOOL    EnableWindow(HWND hWnd, BOOL bEnable);
BOOL    IsWindowEnabled(HWND hWnd);
BOOL    ShowWindow(HWND hWnd, int nCmdShow);
BOOL    IsWindowVisible(HWND hWnd);
BOOL    MoveWindow(HWND hWnd, int x, int y, int w, int h, BOOL repaint);
LRESULT SendMessageA(HWND hWnd, UINT msg, WPARAM wParam, LPARAM lParam);
LRESULT SendDlgItemMessageA(HWND hDlg, int nIDDlgItem, UINT msg, WPARAM wParam, LPARAM lParam);
BOOL    PostMessageA(HWND hWnd, UINT msg, WPARAM wParam, LPARAM lParam);
LONG    GetWindowLongA(HWND hWnd, int nIndex);
DWORD   GetFileAttributesA(LPCSTR lpFileName);
DWORD   GetFileAttributesW(LPCWSTR lpFileName);
HMODULE GetModuleHandleA(LPCSTR lpModuleName);
HMODULE LoadLibraryA(LPCSTR lpLibFileName);
BOOL    FreeLibrary(HMODULE hLibModule);
FARPROC GetProcAddress(HMODULE hModule, LPCSTR lpProcName);
void    OutputDebugStringA(LPCSTR lpOutputString);
int     MessageBoxA(HWND hWnd, LPCSTR lpText, LPCSTR lpCaption, UINT uType);

#ifdef __cplusplus
}
#endif
