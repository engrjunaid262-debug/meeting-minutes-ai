// Records the microphone as 16 kHz mono 16-bit sound to standard output, for computers on which the browser engine cannot open it.
// It uses no network and writes no file. Every Windows sound path is tried in turn; each refusal is reported on standard error with its code.
// Usage: mmrec.exe [part of the microphone's name]     It ends when standard input is closed.
#define COBJMACROS
#define INITGUID
#include <windows.h>
#include <initguid.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <functiondiscoverykeys_devpkey.h>
#include <mmsystem.h>
#include <shellapi.h>
#include <stdio.h>
#include <io.h>
#include <fcntl.h>
#define HZ 16000
static HANDLE quit, hout;
static void say(const char *kind, const char *api, const WCHAR *dev, long code) {
  char n[400] = "", line[600]; WideCharToMultiByte(CP_UTF8, 0, dev ? dev : L"", -1, n, sizeof n, 0, 0);
  for (char *p = n; *p; p++) if (*p == '\t' || *p == '\n' || *p == '\r') *p = ' ';
  int k = snprintf(line, sizeof line, "%s\t%s\t0x%08lX\t%s\n", kind, api, (unsigned long)code, n); DWORD w; WriteFile(GetStdHandle(STD_ERROR_HANDLE), line, k, &w, 0);
}
static DWORD WINAPI gone(void *x) { char b[16]; DWORD n; HANDLE in = GetStdHandle(STD_INPUT_HANDLE); while (ReadFile(in, b, sizeof b, &n, 0) && n) {} SetEvent(quit); Sleep(1500); ExitProcess(0); }
static int put(const void *p, DWORD n) { DWORD w; const char *c = p; while (n) { if (!WriteFile(hout, c, n, &w, 0)) return 0; c += w; n -= w; } return 1; }
static WAVEFORMATEX fmt(void) { WAVEFORMATEX f = { WAVE_FORMAT_PCM, 1, HZ, HZ * 2, 2, 16, 0 }; return f; }

// 0: refused or silent on this path, try another. 1: finished.
static int wasapi(IMMDevice *d, const WCHAR *name, int raw) {
  const char *api = raw ? "wasapi-raw" : "wasapi"; IAudioClient2 *c = 0; IAudioCaptureClient *cap = 0; HRESULT h; WAVEFORMATEX f = fmt(); int res = 0, told = 0;
  h = IMMDevice_Activate(d, &IID_IAudioClient2, CLSCTX_ALL, 0, (void **)&c);
  if (SUCCEEDED(h) && raw) { AudioClientProperties p = { 0 }; p.cbSize = sizeof p; p.eCategory = AudioCategory_Other; p.Options = AUDCLNT_STREAMOPTIONS_RAW; h = IAudioClient2_SetClientProperties(c, &p); }
  if (SUCCEEDED(h)) h = IAudioClient2_Initialize(c, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, 5000000, 0, &f, 0);
  if (SUCCEEDED(h)) h = IAudioClient2_GetService(c, &IID_IAudioCaptureClient, (void **)&cap);
  if (SUCCEEDED(h)) h = IAudioClient2_Start(c);
  if (FAILED(h)) { say("no", api, name, h); goto end; }
  DWORD t0 = GetTickCount();
  for (;;) {
    if (WaitForSingleObject(quit, 30) == WAIT_OBJECT_0) { res = 1; break; }
    UINT32 n = 0;
    while (SUCCEEDED(h = IAudioCaptureClient_GetNextPacketSize(cap, &n)) && n) {
      BYTE *b; DWORD fl; UINT32 k; h = IAudioCaptureClient_GetBuffer(cap, &b, &k, &fl, 0, 0); if (FAILED(h)) break;
      if (!told && k) { told = 1; say("ok", api, name, 0); }
      static BYTE zero[HZ * 2]; int good = 1;
      if (fl & AUDCLNT_BUFFERFLAGS_SILENT) { for (UINT32 m = k * 2; m && good;) { DWORD q = m > sizeof zero ? sizeof zero : m; good = put(zero, q); m -= q; } } else good = put(b, k * 2);
      IAudioCaptureClient_ReleaseBuffer(cap, k);
      if (!good) { res = 1; goto stop; }
    }
    if (FAILED(h)) { say(told ? "end" : "no", api, name, h); res = told; break; }
    if (!told && GetTickCount() - t0 > 2500) { say("no", api, name, 0xE0000001); break; }      // opened, but no sound arrives
  }
stop: IAudioClient2_Stop(c);
end: if (cap) IAudioCaptureClient_Release(cap); if (c) IAudioClient2_Release(c); return res;
}
static int wavein(UINT id, const WCHAR *name) {
  HWAVEIN w; WAVEFORMATEX f = fmt(); static short mem[8][HZ / 10]; WAVEHDR b[8] = { 0 }; int res = 0, told = 0;
  HANDLE ev = CreateEvent(0, 0, 0, 0); MMRESULT r = waveInOpen(&w, id, &f, (DWORD_PTR)ev, 0, CALLBACK_EVENT);
  if (r) { say("no", "wavein", name, r); CloseHandle(ev); return 0; }
  for (int i = 0; i < 8; i++) { b[i].lpData = (char *)mem[i]; b[i].dwBufferLength = sizeof mem[i]; waveInPrepareHeader(w, &b[i], sizeof b[i]); waveInAddBuffer(w, &b[i], sizeof b[i]); }
  r = waveInStart(w); DWORD t0 = GetTickCount(); HANDLE hs[2] = { quit, ev };
  if (r) say("no", "wavein", name, r);
  else for (int i = 0;;) {
    if (WaitForMultipleObjects(2, hs, 0, 500) == WAIT_OBJECT_0) { res = 1; break; }
    int good = 1;
    while (b[i].dwFlags & WHDR_DONE) {
      if (b[i].dwBytesRecorded) { if (!told) { told = 1; say("ok", "wavein", name, 0); } good = put(mem[i], b[i].dwBytesRecorded); t0 = GetTickCount(); }
      b[i].dwFlags &= ~WHDR_DONE; r = waveInAddBuffer(w, &b[i], sizeof b[i]); if (r || !good) break; i = (i + 1) % 8;
    }
    if (!good) { res = 1; break; }
    if (r || GetTickCount() - t0 > 3000) { say(told ? "end" : "no", "wavein", name, r ? (long)r : 0xE0000001); res = told; break; }
  }
  waveInReset(w); for (int i = 0; i < 8; i++) waveInUnprepareHeader(w, &b[i], sizeof b[i]); waveInClose(w); CloseHandle(ev); return res;
}
static WCHAR *named(IMMDevice *d) {
  static WCHAR n[300]; n[0] = 0; IPropertyStore *s; PROPVARIANT v; PropVariantInit(&v);
  if (SUCCEEDED(IMMDevice_OpenPropertyStore(d, STGM_READ, &s))) { if (SUCCEEDED(IPropertyStore_GetValue(s, &PKEY_Device_FriendlyName, &v)) && v.vt == VT_LPWSTR) lstrcpynW(n, v.pwszVal, 300); PropVariantClear(&v); IPropertyStore_Release(s); }
  return n;
}
int main(void) {
  _setmode(1, _O_BINARY); hout = GetStdHandle(STD_OUTPUT_HANDLE); quit = CreateEvent(0, 1, 0, 0); CreateThread(0, 0, gone, 0, 0, 0);
  int argc; WCHAR **argv = CommandLineToArgvW(GetCommandLineW(), &argc); const WCHAR *want = argc > 1 && argv[1][0] ? argv[1] : 0;
  CoInitializeEx(0, COINIT_MULTITHREADED);
  IMMDeviceEnumerator *e = 0; IMMDeviceCollection *all = 0; IMMDevice *list[34]; UINT n = 0, m = 0;
  HRESULT h = CoCreateInstance(&CLSID_MMDeviceEnumerator, 0, CLSCTX_ALL, &IID_IMMDeviceEnumerator, (void **)&e);
  if (SUCCEEDED(h)) {
    IMMDevice *x[2] = { 0 }; WCHAR *id[2] = { 0 };
    for (int r = 0; r < 2; r++) if (SUCCEEDED(IMMDeviceEnumerator_GetDefaultAudioEndpoint(e, eCapture, r ? eCommunications : eConsole, &x[r]))) IMMDevice_GetId(x[r], &id[r]);
    IMMDevice *rest[32]; UINT k = 0; if (SUCCEEDED(IMMDeviceEnumerator_EnumAudioEndpoints(e, eCapture, DEVICE_STATE_ACTIVE, &all))) IMMDeviceCollection_GetCount(all, &k);
    if (k > 32) k = 32;
    UINT got = 0; for (UINT i = 0; i < k; i++) if (SUCCEEDED(IMMDeviceCollection_Item(all, i, &rest[got]))) got++;
    for (int pass = 0; pass < 4; pass++) for (UINT i = 0; i < got; i++) {             // the chosen one, the default, the one for calls, then the others
      if (!rest[i]) continue; WCHAR *me = 0; IMMDevice_GetId(rest[i], &me); WCHAR *nm = named(rest[i]);
      int take = pass == 0 ? want && wcsstr(nm, want) != 0 : pass < 3 ? id[pass - 1] && me && !lstrcmpW(me, id[pass - 1]) : 1;
      CoTaskMemFree(me); if (take) { list[n++] = rest[i]; rest[i] = 0; }
    }
    if (!n) say("no", "devices", L"", 0xE0000002);
  } else say("no", "devices", L"", h);
  for (UINT i = 0; i < n; i++) for (int raw = 0; raw < 2; raw++) { WCHAR nm[300]; lstrcpynW(nm, named(list[i]), 300); if (wasapi(list[i], nm, raw)) return 0; }
  if (wavein(WAVE_MAPPER, L"Windows default")) return 0;
  m = waveInGetNumDevs();
  for (UINT i = 0; i < m && i < 32; i++) { WAVEINCAPSW c; if (!waveInGetDevCapsW(i, &c, sizeof c) && wavein(i, c.szPname)) return 0; }
  return 2;
}
