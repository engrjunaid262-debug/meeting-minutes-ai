; Installer used for the delivered file. It is built without Windows, which electron-builder's own NSIS step cannot do here.
; 1. npx electron-builder --win dir --x64          2. 7za a -mx=9 app.7z of ../release/win-unpacked/*
; 3. makensis -DVERSION=1.0.0 -DAPP7Z=<app.7z> -DPLUGINS=<nsis-resources>/plugins/x86-unicode -DOUT=<setup.exe> installer.nsi
Unicode true
!addplugindir "${PLUGINS}"
!include MUI2.nsh
!include x64.nsh
!include WinVer.nsh
!include FileFunc.nsh
!define NAME "Meeting Minutes AI"
!define AUMID "pk.qadrigroup.meetingminutes"
!define UKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${AUMID}"
Name "${NAME}"
OutFile "${OUT}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\${NAME}"
InstallDirRegKey HKCU "${UKEY}" "InstallLocation"
SetCompress off
ShowInstDetails nevershow
ShowUninstDetails nevershow
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "FileDescription" "${NAME} Setup"
VIAddVersionKey "CompanyName" "Qadri Group"
VIAddVersionKey "LegalCopyright" "Junaid Shahzad, Qadri Group"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
!define MUI_ICON "build\icon.ico"
!define MUI_UNICON "build\icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "This installs ${NAME} for your Windows account. No administrator rights are needed.$\r$\n$\r$\nThis is the only file you need. When you first sign in, the app sets up its language models by itself. Stay connected to the internet for that first setup (about 1.5 GB). After that it works without internet.$\r$\n$\r$\nDeveloped by Junaid Shahzad."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "build\license.txt"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\${NAME}.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!macro CLOSED un
Function ${un}WaitClosed
  again:
  nsProcess::_FindProcess /NOUNLOAD "${NAME}.exe"
  Pop $0
  StrCmp $0 "0" 0 free
  IfSilent 0 +2
  Abort
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${NAME} is open. Finish your recording, close it, then choose Retry." IDRETRY again
  Abort
  free:
FunctionEnd
!macroend
!insertmacro CLOSED ""
!insertmacro CLOSED "un."

; Only files that belong to the app are removed, never the whole folder a person may have chosen.
!macro REMOVEAPP
  RMDir /r "$INSTDIR\locales"
  RMDir /r "$INSTDIR\resources"
  Delete "$INSTDIR\${NAME}.exe"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\chrome_100_percent.pak"
  Delete "$INSTDIR\chrome_200_percent.pak"
  Delete "$INSTDIR\resources.pak"
  Delete "$INSTDIR\d3dcompiler_47.dll"
  Delete "$INSTDIR\dxcompiler.dll"
  Delete "$INSTDIR\dxil.dll"
  Delete "$INSTDIR\electron_wer.dll"
  Delete "$INSTDIR\ffmpeg.dll"
  Delete "$INSTDIR\libEGL.dll"
  Delete "$INSTDIR\libGLESv2.dll"
  Delete "$INSTDIR\vulkan-1.dll"
  Delete "$INSTDIR\vk_swiftshader.dll"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\icudtl.dat"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\v8_context_snapshot.bin"
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "${NAME} needs 64-bit Windows 10 or 11."
    Abort
  ${EndIf}
FunctionEnd

Section
  Call WaitClosed
  SetOutPath "$INSTDIR"
  ; an update must not wipe an unrelated folder called resources
  ${If} ${FileExists} "$INSTDIR\${NAME}.exe"
    !insertmacro REMOVEAPP
  ${ElseIf} ${FileExists} "$INSTDIR\resources\*.*"
    StrCpy $INSTDIR "$INSTDIR\${NAME}"
    SetOutPath "$INSTDIR"
  ${EndIf}
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File /oname=app.7z "${APP7Z}"
  SetOutPath "$INSTDIR"
  Nsis7z::Extract "$PLUGINSDIR\app.7z"
  Delete "$PLUGINSDIR\app.7z"
  ${IfNot} ${FileExists} "$INSTDIR\${NAME}.exe"
  ${OrIfNot} ${FileExists} "$INSTDIR\resources\web\index.html"
    MessageBox MB_ICONSTOP "The files could not be copied. Check the free disk space and try again."
    Abort
  ${EndIf}
  WriteUninstaller "$INSTDIR\Uninstall ${NAME}.exe"
  CreateShortCut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\${NAME}.exe"
  WinShell::SetLnkAUMI "$SMPROGRAMS\${NAME}.lnk" "${AUMID}"      ; lets Windows show reminders under the app's name
  CreateShortCut "$DESKTOP\${NAME}.lnk" "$INSTDIR\${NAME}.exe"
  WinShell::SetLnkAUMI "$DESKTOP\${NAME}.lnk" "${AUMID}"
  WriteRegStr HKCU "${UKEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UKEY}" "Publisher" "Junaid Shahzad, Qadri Group"
  WriteRegStr HKCU "${UKEY}" "DisplayIcon" "$INSTDIR\${NAME}.exe"
  WriteRegStr HKCU "${UKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UKEY}" "UninstallString" '"$INSTDIR\Uninstall ${NAME}.exe"'
  WriteRegStr HKCU "${UKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall ${NAME}.exe" /S'
  WriteRegDWORD HKCU "${UKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UKEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  Call un.WaitClosed
  !insertmacro REMOVEAPP
  Delete "$INSTDIR\Uninstall ${NAME}.exe"
  RMDir "$INSTDIR"
  WinShell::UninstAppUserModelId "${AUMID}"
  Delete "$SMPROGRAMS\${NAME}.lnk"
  Delete "$DESKTOP\${NAME}.lnk"
  DeleteRegKey HKCU "${UKEY}"
SectionEnd
