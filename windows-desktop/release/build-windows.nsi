; ============================================================================
; MusicFree Windows 安装包脚本（NSIS / Modern UI 2）
;
; 用法：
;   1. 先执行 NODE_ENV=production npx electron-forge package --platform=win32 --arch=x64
;      生成 ..\out\MusicFree-win32-x64\（不要在目录里保留 portable\ 文件夹）
;   2. 安装 NSIS 3.x 后执行：makensis /INPUTCHARSET UTF8 release\build-windows.nsi
;      产物：..\out\MusicFreeSetup.exe
;
; 功能与 release/build-windows.iss 对齐：
;   - 安装到 Program Files\MusicFree（可改目录，需要管理员权限）
;   - 开始菜单快捷方式；桌面快捷方式默认不勾选
;   - 注册卸载信息到「应用和功能」
;   - 注册音频文件「打开方式」、.mfeffect 音效包关联与 musicfree:// 协议
;   - 安装完成后可选择直接运行
; ============================================================================

Unicode true
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!define APP_NAME "MusicFree"
!define APP_VERSION "1.0.2"
!define APP_PUBLISHER "maotoumao"
!define APP_URL "https://musicfree.catcat.work"
!define APP_EXE "MusicFree.exe"
!define SOURCE_DIR "..\out\MusicFree-win32-x64"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MusicFree"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "..\out\MusicFreeSetup.exe"
InstallDir "$PROGRAMFILES64\${APP_NAME}"
InstallDirRegKey HKLM "${UNINSTALL_KEY}" "InstallLocation"
RequestExecutionLevel admin
Icon "..\res\logo.ico"
UninstallIcon "..\res\logo.ico"
BrandingText "${APP_NAME} ${APP_VERSION}"

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "StrFunc.nsh"
${StrStr}

!define MUI_ICON "..\res\logo.ico"
!define MUI_UNICON "..\res\logo.ico"
!define MUI_ABORTWARNING
!define MUI_LANGDLL_ALLLANGUAGES
!define MUI_LANGDLL_REGISTRY_ROOT "HKCU"
!define MUI_LANGDLL_REGISTRY_KEY "Software\MusicFree"
!define MUI_LANGDLL_REGISTRY_VALUENAME "InstallerLanguage"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "$(LaunchApp)"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "TradChinese"
!insertmacro MUI_LANGUAGE "English"

; ── 界面文案 ──
LangString LaunchApp ${LANG_SIMPCHINESE} "运行 MusicFree"
LangString LaunchApp ${LANG_TRADCHINESE} "執行 MusicFree"
LangString LaunchApp ${LANG_ENGLISH} "Launch MusicFree"

LangString SEC_MAIN ${LANG_SIMPCHINESE} "MusicFree 主程序"
LangString SEC_MAIN ${LANG_TRADCHINESE} "MusicFree 主程式"
LangString SEC_MAIN ${LANG_ENGLISH} "MusicFree (required)"

LangString SEC_MAIN_DESC ${LANG_SIMPCHINESE} "安装 MusicFree 到所选目录，并注册卸载程序、文件关联与 musicfree:// 协议。"
LangString SEC_MAIN_DESC ${LANG_TRADCHINESE} "安裝 MusicFree 到所選目錄，並註冊卸載程式、檔案關聯與 musicfree:// 協定。"
LangString SEC_MAIN_DESC ${LANG_ENGLISH} "Installs MusicFree to the selected folder and registers the uninstaller, file associations and the musicfree:// protocol."

LangString SEC_DESKTOP ${LANG_SIMPCHINESE} "桌面快捷方式"
LangString SEC_DESKTOP ${LANG_TRADCHINESE} "桌面捷徑"
LangString SEC_DESKTOP ${LANG_ENGLISH} "Desktop shortcut"

LangString SEC_DESKTOP_DESC ${LANG_SIMPCHINESE} "在桌面创建 MusicFree 快捷方式（默认不创建）。"
LangString SEC_DESKTOP_DESC ${LANG_TRADCHINESE} "在桌面建立 MusicFree 捷徑（預設不建立）。"
LangString SEC_DESKTOP_DESC ${LANG_ENGLISH} "Creates a MusicFree shortcut on the desktop (not selected by default)."

LangString AppRunningTitle ${LANG_SIMPCHINESE} "MusicFree 正在运行"
LangString AppRunningTitle ${LANG_TRADCHINESE} "MusicFree 正在執行"
LangString AppRunningTitle ${LANG_ENGLISH} "MusicFree is running"

LangString AppRunningText ${LANG_SIMPCHINESE} "安装前需要先关闭正在运行的 MusicFree。$\r$\n点击「确定」自动关闭并继续，点击「取消」退出安装。"
LangString AppRunningText ${LANG_TRADCHINESE} "安裝前需要先關閉正在執行的 MusicFree。$\r$\n點擊「確定」自動關閉並繼續，點擊「取消」退出安裝。"
LangString AppRunningText ${LANG_ENGLISH} "MusicFree must be closed before installing.$\r$\nClick OK to close it automatically and continue, or Cancel to exit."

LangString SetupAlreadyRunning ${LANG_SIMPCHINESE} "安装程序已经在运行。"
LangString SetupAlreadyRunning ${LANG_TRADCHINESE} "安裝程式已經在執行。"
LangString SetupAlreadyRunning ${LANG_ENGLISH} "The installer is already running."

; ── 安装器初始化：语言选择、重复运行检查、关闭正在运行的 MusicFree ──
Function .onInit
    !insertmacro MUI_LANGDLL_DISPLAY

    System::Call 'kernel32::CreateMutex(p 0, i 0, t "MusicFreeSetupMutex") p .r1 ?e'
    Pop $R0
    ${If} $R0 == 183
        MessageBox MB_OK|MB_ICONEXCLAMATION "$(SetupAlreadyRunning)"
        Abort
    ${EndIf}

    nsExec::ExecToStack 'cmd /C tasklist /FI "IMAGENAME eq ${APP_EXE}" /NH'
    Pop $0
    Pop $1
    ${StrStr} $2 $1 "${APP_EXE}"
    ${If} $2 != 0
        MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(AppRunningText)" /SD IDOK
        Pop $3
        ${If} $3 == IDCANCEL
            Abort
        ${EndIf}
        nsExec::Exec 'taskkill /IM ${APP_EXE} /F'
        Pop $0
        Sleep 600
    ${EndIf}
FunctionEnd

; ── 主程序（必装） ──
Section "$(SEC_MAIN)" SEC_MAIN
    SectionIn RO

    SetOutPath "$INSTDIR"
    File /r "${SOURCE_DIR}\*.*"
    WriteUninstaller "$INSTDIR\Uninstall.exe"

    ; 开始菜单快捷方式
    CreateDirectory "$SMPROGRAMS\${APP_NAME}"
    CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}"

    ; 卸载信息（应用和功能）
    SetRegView 64
    WriteRegStr HKLM "${UNINSTALL_KEY}" "DisplayName" "${APP_NAME}"
    WriteRegStr HKLM "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
    WriteRegStr HKLM "${UNINSTALL_KEY}" "Publisher" "${APP_PUBLISHER}"
    WriteRegStr HKLM "${UNINSTALL_KEY}" "URLInfoAbout" "${APP_URL}"
    WriteRegStr HKLM "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE},0"
    WriteRegStr HKLM "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKLM "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegStr HKLM "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
    WriteRegDWORD HKLM "${UNINSTALL_KEY}" "NoModify" 1
    WriteRegDWORD HKLM "${UNINSTALL_KEY}" "NoRepair" 1
    WriteRegDWORD HKLM "${UNINSTALL_KEY}" "EstimatedSize" 420000

    ; 音频文件「打开方式」（不改变默认程序）
    WriteRegStr HKCR "MusicFree.AudioFile" "" "${APP_NAME}"
    WriteRegStr HKCR "MusicFree.AudioFile\DefaultIcon" "" "$INSTDIR\${APP_EXE},0"
    WriteRegStr HKCR "MusicFree.AudioFile\shell\open\command" "" '"$INSTDIR\${APP_EXE}" "%1"'
    WriteRegStr HKCR ".mp3\OpenWithProgids" "MusicFree.AudioFile" ""
    WriteRegStr HKCR ".m4a\OpenWithProgids" "MusicFree.AudioFile" ""
    WriteRegStr HKCR ".flac\OpenWithProgids" "MusicFree.AudioFile" ""
    WriteRegStr HKCR ".wav\OpenWithProgids" "MusicFree.AudioFile" ""
    WriteRegStr HKCR ".ogg\OpenWithProgids" "MusicFree.AudioFile" ""
    WriteRegStr HKCR ".aac\OpenWithProgids" "MusicFree.AudioFile" ""
    WriteRegStr HKCR ".wma\OpenWithProgids" "MusicFree.AudioFile" ""
    WriteRegStr HKCR ".ape\OpenWithProgids" "MusicFree.AudioFile" ""
    WriteRegStr HKCR ".opus\OpenWithProgids" "MusicFree.AudioFile" ""

    ; 音效包（.mfeffect）默认用 MusicFree 打开
    WriteRegStr HKCR "MusicFree.EffectPack" "" "MusicFree Effect Pack"
    WriteRegStr HKCR "MusicFree.EffectPack\DefaultIcon" "" "$INSTDIR\${APP_EXE},0"
    WriteRegStr HKCR "MusicFree.EffectPack\shell\open\command" "" '"$INSTDIR\${APP_EXE}" "%1"'
    WriteRegStr HKCR ".mfeffect" "" "MusicFree.EffectPack"

    ; musicfree:// 协议（插件 / 音效包安装）；"--" 阻止 Chromium 把 URL 当启动参数解析
    WriteRegStr HKCR "musicfree" "" "URL:MusicFree Protocol"
    WriteRegStr HKCR "musicfree" "URL Protocol" ""
    WriteRegStr HKCR "musicfree\DefaultIcon" "" "$INSTDIR\${APP_EXE},0"
    WriteRegStr HKCR "musicfree\shell\open\command" "" '"$INSTDIR\${APP_EXE}" "--" "%1"'
SectionEnd

; ── 桌面快捷方式（可选，默认不勾选） ──
Section /o "$(SEC_DESKTOP)" SEC_DESKTOP
    CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}"
SectionEnd

; ── 组件说明 ──
!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
    !insertmacro MUI_DESCRIPTION_TEXT ${SEC_MAIN} "$(SEC_MAIN_DESC)"
    !insertmacro MUI_DESCRIPTION_TEXT ${SEC_DESKTOP} "$(SEC_DESKTOP_DESC)"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

; ════════════════════════════════════════════════════════════════════════
; 卸载程序
; ════════════════════════════════════════════════════════════════════════
Function un.onInit
    !insertmacro MUI_UNGETLANGUAGE
    SetRegView 64
FunctionEnd

Section "Uninstall"
    SetRegView 64

    ; 快捷方式
    Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
    Delete "$SMPROGRAMS\${APP_NAME}\Uninstall.lnk"
    RMDir "$SMPROGRAMS\${APP_NAME}"
    Delete "$DESKTOP\${APP_NAME}.lnk"

    ; 文件关联与协议
    DeleteRegKey HKCR "MusicFree.AudioFile"
    DeleteRegKey HKCR "MusicFree.EffectPack"
    DeleteRegKey HKCR "musicfree"
    DeleteRegValue HKCR ".mp3\OpenWithProgids" "MusicFree.AudioFile"
    DeleteRegValue HKCR ".m4a\OpenWithProgids" "MusicFree.AudioFile"
    DeleteRegValue HKCR ".flac\OpenWithProgids" "MusicFree.AudioFile"
    DeleteRegValue HKCR ".wav\OpenWithProgids" "MusicFree.AudioFile"
    DeleteRegValue HKCR ".ogg\OpenWithProgids" "MusicFree.AudioFile"
    DeleteRegValue HKCR ".aac\OpenWithProgids" "MusicFree.AudioFile"
    DeleteRegValue HKCR ".wma\OpenWithProgids" "MusicFree.AudioFile"
    DeleteRegValue HKCR ".ape\OpenWithProgids" "MusicFree.AudioFile"
    DeleteRegValue HKCR ".opus\OpenWithProgids" "MusicFree.AudioFile"
    DeleteRegValue HKCR ".mfeffect" ""

    ; 卸载信息
    DeleteRegKey HKLM "${UNINSTALL_KEY}"

    ; 程序文件（用户数据在 AppData，不删除）
    RMDir /r "$INSTDIR"
SectionEnd