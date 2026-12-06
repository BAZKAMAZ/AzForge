#pragma once
// Minimal WIC stub for compiling real TextureApi.cpp on wasm32.
#include "windows.h"

typedef struct _GUID {
    uint32_t Data1;
    uint16_t Data2;
    uint16_t Data3;
    uint8_t  Data4[8];
} GUID;

#define CLSCTX_INPROC_SERVER 1u
#define COINIT_APARTMENTTHREADED 2u
#define GENERIC_WRITE 0x40000000u
#define WICBitmapEncoderNoCache 2u
#define IID_PPV_ARGS(pp) 0, reinterpret_cast<void**>(pp)

static const GUID CLSID_WICImagingFactory   = { 1, 0, 0, {} };
static const GUID GUID_ContainerFormatBmp   = { 2, 0, 0, {} };
static const GUID GUID_ContainerFormatJpeg  = { 3, 0, 0, {} };
static const GUID GUID_ContainerFormatTiff  = { 4, 0, 0, {} };
static const GUID GUID_ContainerFormatPng   = { 5, 0, 0, {} };
static const GUID GUID_WICPixelFormat32bppBGRA = { 6, 0, 0, {} };

struct IWICStream {
    HRESULT InitializeFromFilename(LPCWSTR, DWORD) { return E_FAIL; }
    ULONG Release() { return 0; }
};
struct IWICBitmapFrameEncode {
    HRESULT Initialize(void*) { return E_FAIL; }
    HRESULT SetSize(UINT, UINT) { return E_FAIL; }
    HRESULT SetPixelFormat(GUID*) { return E_FAIL; }
    HRESULT WritePixels(UINT, UINT, UINT, BYTE*) { return E_FAIL; }
    HRESULT Commit() { return E_FAIL; }
    ULONG Release() { return 0; }
};
struct IWICBitmapEncoder {
    HRESULT Initialize(IWICStream*, UINT) { return E_FAIL; }
    HRESULT CreateNewFrame(IWICBitmapFrameEncode**, void*) { return E_FAIL; }
    HRESULT Commit() { return E_FAIL; }
    ULONG Release() { return 0; }
};
struct IWICImagingFactory {
    HRESULT CreateStream(IWICStream**) { return E_FAIL; }
    HRESULT CreateEncoder(const GUID&, const GUID*, IWICBitmapEncoder**) { return E_FAIL; }
    ULONG Release() { return 0; }
};

static inline HRESULT CoInitializeEx(void*, DWORD) { return E_FAIL; }
static inline void    CoUninitialize(void) {}
static inline HRESULT CoCreateInstance(const GUID&, void*, DWORD, int, void**) { return E_FAIL; }
