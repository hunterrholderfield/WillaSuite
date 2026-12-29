; One installer for the hub and every app. It carries the apps' own installers and runs the
; chosen ones without showing them, so each app can still be updated and removed on its own.
; build.mjs starts this and writes apps.nsh, which lists the apps.
;
;   /S                          install everything without any windows
;   /S /APPS=willashop,willacut  install the hub and these apps
Unicode true
ManifestDPIAware true
ManifestSupportedOS all
RequestExecutionLevel user
; The app installers inside are compressed already.
SetCompress off

!include MUI2.nsh
!include LogicLib.nsh
!include FileFunc.nsh
!include WinVer.nsh
!include WordFunc.nsh
!include x64.nsh
!include "${WORK}/apps.nsh"

Name "WillaSuite"
OutFile "${OUT}"
BrandingText "WillaSuite ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey ProductName "WillaSuite"
VIAddVersionKey FileDescription "WillaSuite installer"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey CompanyName "ANOMALIZING LLC"
VIAddVersionKey LegalCopyright "Copyright (c) 2026 ANOMALIZING LLC"

!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall"

Var SelectAll
Var AnyInstalled ; whether one of the apps, not the hub, is already here
Var Failed
Var Busy
Var Dpi

; For every app: whether it is chosen, whether it is here already, and its controls.
!macro Variables id name about x xText xAbout y yAbout
  Var Chosen_${id}
  Var Installed_${id}
  Var Box_${id}
  Var Icon_${id}
!macroend
!insertmacro EachApp Variables

!define MUI_ICON "${ROOT}/apps/hub/src-tauri/icons/icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${ROOT}/installer/windows/willa.bmp"
!define MUI_ABORTWARNING

!define MUI_WELCOMEPAGE_TITLE "Welcome to WillaSuite"
!define MUI_WELCOMEPAGE_TEXT "This installs the WillaSuite hub and the creative apps you choose. The hub opens them all from one place.$\r$\n$\r$\nWillaSuite is free and open source."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${ROOT}/LICENSE.md"
Page custom ChooseApps LeaveChooseApps
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "WillaSuite is ready"
!define MUI_FINISHPAGE_TEXT "Open the hub to start any of your apps.$\r$\n$\r$\nTo add more apps later, run this installer again. To remove one, use Installed apps in Windows Settings."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Open WillaSuite now"
!define MUI_FINISHPAGE_RUN_FUNCTION OpenHub
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "English"

!macro FindInstalled id name about x xText xAbout y yAbout
  StrCpy $Installed_${id} 0
  ReadRegStr $0 HKCU "${UNINSTALL}\${name}" "UninstallString"
  ${If} $0 != ""
    StrCpy $Installed_${id} 1
    StrCpy $AnyInstalled 1
  ${EndIf}
!macroend

; Everything is ticked the first time. Later, only what is already here, to update it.
!macro ChooseDefault id name about x xText xAbout y yAbout
  StrCpy $Chosen_${id} 1
  ${If} $AnyInstalled = 1
    StrCpy $Chosen_${id} $Installed_${id}
  ${EndIf}
!macroend

; $1 is the list from /APPS, with a comma at both ends.
!macro ChooseFromList id name about x xText xAbout y yAbout
  StrCpy $Chosen_${id} 0
  ${WordFind} $1 ",${id}," "E+1{" $2
  ${IfNot} ${Errors}
    StrCpy $Chosen_${id} 1
  ${EndIf}
  ClearErrors
!macroend

!macro ChooseEverything id name about x xText xAbout y yAbout
  StrCpy $Chosen_${id} 1
!macroend

Function .onInit
  ${IfNot} ${AtLeastWin10}
  ${OrIfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "WillaSuite needs a 64-bit PC with Windows 10 or 11." /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}
  StrCpy $AnyInstalled 0
  !insertmacro EachApp FindInstalled
  !insertmacro EachApp ChooseDefault
  ${If} ${Silent}
    !insertmacro EachApp ChooseEverything
  ${EndIf}
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/APPS=" $1
  ${IfNot} ${Errors}
    StrCpy $1 ",$1,"
    !insertmacro EachApp ChooseFromList
  ${EndIf}
  ClearErrors
FunctionEnd

; --- Page: choose apps ---

!macro Controls id name about x xText xAbout y yAbout
  ${NSD_CreateIcon} ${x} ${y} 20u 20u ""
  Pop $0
  File "/oname=$PLUGINSDIR\${id}.ico" "${WORK}/${id}.ico"
  ; 32 pixels, more on a sharper screen.
  IntOp $1 $Dpi / 3
  System::Call 'user32::LoadImage(p 0, t "$PLUGINSDIR\${id}.ico", i ${IMAGE_ICON}, i r1, i r1, i ${LR_LOADFROMFILE}) p.r2'
  StrCpy $Icon_${id} $2
  SendMessage $0 ${STM_SETIMAGE} ${IMAGE_ICON} $2

  StrCpy $1 "${name}"
  ${If} $Installed_${id} = 1
    StrCpy $1 "${name} (installed)"
  ${EndIf}
  ${NSD_CreateCheckbox} ${xText} ${y} 118u 10u "$1"
  Pop $Box_${id}
  SendMessage $Box_${id} ${WM_SETFONT} $3 1
  ${NSD_SetState} $Box_${id} $Chosen_${id}
  ${NSD_OnClick} $Box_${id} UpdateSelectAll

  ${NSD_CreateLabel} ${xAbout} ${yAbout} 108u 24u "${about}"
  Pop $0
!macroend

!macro FreeIcon id name about x xText xAbout y yAbout
  ${NSD_FreeIcon} $Icon_${id}
!macroend

Function ChooseApps
  !insertmacro MUI_HEADER_TEXT "Choose your apps" "Tick the apps you want on this computer."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  InitPluginsDir
  System::Call 'user32::GetDpiForSystem() i.r0'
  StrCpy $Dpi $0
  ${If} $Dpi < 96
    StrCpy $Dpi 96
  ${EndIf}

  ${If} $AnyInstalled = 1
    StrCpy $0 "The WillaSuite hub is always installed. Ticked apps are added or updated. Apps you leave unticked are not changed."
  ${Else}
    StrCpy $0 "The WillaSuite hub is always installed, and opens the apps you choose here. You can add more later."
  ${EndIf}
  ${NSD_CreateLabel} 0 0 228u 18u "$0"
  Pop $0
  ${NSD_CreateCheckbox} 236u 0 64u 10u "&All apps"
  Pop $SelectAll
  ${NSD_OnClick} $SelectAll ClickSelectAll

  CreateFont $3 "$(^Font)" "$(^FontSize)" 700
  !insertmacro EachApp Controls
  Push 0
  Call UpdateSelectAll
  nsDialogs::Show
  !insertmacro EachApp FreeIcon
FunctionEnd

!macro CountUnticked id name about x xText xAbout y yAbout
  ${NSD_GetState} $Box_${id} $1
  ${If} $1 != ${BST_CHECKED}
    StrCpy $2 0
  ${EndIf}
!macroend

Function UpdateSelectAll
  Pop $0
  StrCpy $2 1
  !insertmacro EachApp CountUnticked
  ${NSD_SetState} $SelectAll $2
FunctionEnd

!macro CopySelectAll id name about x xText xAbout y yAbout
  ${NSD_SetState} $Box_${id} $1
!macroend

Function ClickSelectAll
  Pop $0
  ${NSD_GetState} $SelectAll $1
  !insertmacro EachApp CopySelectAll
FunctionEnd

!macro ReadChoice id name about x xText xAbout y yAbout
  ${NSD_GetState} $Box_${id} $Chosen_${id}
!macroend

Function LeaveChooseApps
  !insertmacro EachApp ReadChoice
FunctionEnd

; --- Installing ---

; An app's own silent installer would end a running copy and lose unsaved work, so ask first.
; Windows does not let anyone write to a program that is running.
!macro CheckNotRunning id name
  ReadRegStr $0 HKCU "${UNINSTALL}\${name}" "UninstallString"
  ${If} $0 != ""
    StrCpy $0 $0 -1 1
    ${GetParent} $0 $0
    ${If} ${FileExists} "$0\${id}.exe"
      ClearErrors
      FileOpen $1 "$0\${id}.exe" a
      ${If} ${Errors}
        StrCpy $Busy "$Busy$\r$\n${name}"
      ${Else}
        FileClose $1
      ${EndIf}
      ClearErrors
    ${EndIf}
  ${EndIf}
!macroend

!macro CheckAppNotRunning id name about x xText xAbout y yAbout
  ${If} $Chosen_${id} = 1
    !insertmacro CheckNotRunning ${id} ${name}
  ${EndIf}
!macroend

; Every app's installer adds a desktop icon when it runs silently. One for the hub is enough,
; but one that was there before stays.
!macro InstallOne name icon
  SetDetailsPrint both
  DetailPrint "Installing ${name}..."
  SetDetailsPrint none
  File "/oname=$PLUGINSDIR\setup.exe" "${WORK}/${name}.exe"
  StrCpy $1 0
  ${If} ${FileExists} "$DESKTOP\${name}.lnk"
    StrCpy $1 1
  ${EndIf}
  ClearErrors
  ExecWait '"$PLUGINSDIR\setup.exe" /S' $0
  ${If} ${Errors}
  ${OrIf} $0 != 0
    SetDetailsPrint both
    DetailPrint "${name} was not installed (code $0)."
    SetDetailsPrint none
    StrCpy $Failed "$Failed$\r$\n${name}"
  ${EndIf}
  ClearErrors
  ${If} "${icon}" == "no"
  ${AndIf} $1 = 0
    Delete "$DESKTOP\${name}.lnk"
  ${EndIf}
  Delete "$PLUGINSDIR\setup.exe"
!macroend

!macro InstallApp id name about x xText xAbout y yAbout
  ${If} $Chosen_${id} = 1
    !insertmacro InstallOne ${name} no
  ${EndIf}
!macroend

Section
  InitPluginsDir
  SetDetailsPrint none
  SetOutPath $PLUGINSDIR

  ${Do}
    StrCpy $Busy ""
    !insertmacro CheckNotRunning willasuite WillaSuite
    !insertmacro EachApp CheckAppNotRunning
    ${If} $Busy == ""
      ${ExitDo}
    ${EndIf}
    ${If} ${Cmd} `MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Save your work and close these apps, then choose Retry:$\r$\n$Busy" /SD IDCANCEL IDCANCEL`
      SetErrorLevel 2
      SetDetailsPrint both
      Abort "Nothing was installed, because these apps are open: $Busy"
    ${EndIf}
  ${Loop}

  StrCpy $Failed ""
  !insertmacro InstallOne WillaSuite yes
  !insertmacro EachApp InstallApp
  SetDetailsPrint both
  ${If} $Failed != ""
    MessageBox MB_ICONSTOP "These could not be installed:$\r$\n$Failed$\r$\n$\r$\nRun this installer again to retry." /SD IDOK
    SetErrorLevel 2
    Abort "Some apps were not installed."
  ${EndIf}
SectionEnd

Function OpenHub
  ReadRegStr $0 HKCU "${UNINSTALL}\WillaSuite" "UninstallString"
  StrCpy $0 $0 -1 1
  ${GetParent} $0 $0
  SetOutPath $0
  Exec '"$0\willasuite.exe"'
FunctionEnd
