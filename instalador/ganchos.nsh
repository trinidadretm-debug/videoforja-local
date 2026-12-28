; Pasos propios del instalador de VideoForja. Los videos, los proyectos y los modelos nunca se borran sin preguntar.

; Aspecto: los colores de la aplicación en todas las páginas, también al desinstalar.
!define VF_FONDO 15181C
!define VF_PANEL 1B1F24
!define VF_TEXTO E9ECEF
!define VF_SUAVE B4BCC4
!define VF_AMBAR_BGR 0x42B9F5 ; #F5B942 en el orden de Windows
!define MUI_BGCOLOR ${VF_PANEL}
!define MUI_TEXTCOLOR ${VF_TEXTO}
!define MUI_INSTFILESPAGE_COLORS "${VF_TEXTO} ${VF_FONDO}"
!define MUI_CUSTOMFUNCTION_GUIINIT VF_VENTANA
!define MUI_CUSTOMFUNCTION_UNGUIINIT un.VF_VENTANA
!define MUI_WELCOMEPAGE_TITLE "$VfTitulo"
!define MUI_WELCOMEPAGE_TEXT "$VfTexto"
!define MUI_FINISHPAGE_TITLE "$VfFinal"
!define MUI_FINISHPAGE_TEXT "Ya puedes usarla. Pulsa Terminar para cerrar este asistente."
!define VF_TEXTO_NUEVA "Crea videos con sonido, únelos y edítalos sin subir nada a internet.$\r$\n$\r$\nSe instalará la versión ${VERSION}. No hacen falta permisos de administrador.$\r$\n$\r$\nLos modelos para generar video se descargan después, desde la aplicación. Elige un disco con unos 45 GB libres si vas a usarlos."
SetFont "Segoe UI" 9

Var VfAntes  ; versión que ya está en la carpeta; vacía si es una instalación nueva
Var VfTitulo
Var VfTexto
Var VfBoton
Var VfFinal
Var VfHijo
Var VfDentro

!macro VF_CONTROL h
  System::Call 'user32::GetClassNameW(p ${h}, w .R1, i 64)'
  ${If} $R1 == "Static"
    ${If} ${h} = $mui.Header.SubText
    ${OrIf} ${h} = $mui.Branding.Text
      SetCtlColors ${h} ${VF_SUAVE} ${VF_PANEL}
    ${Else}
      SetCtlColors ${h} ${VF_TEXTO} ${VF_PANEL}
    ${EndIf}
  ${ElseIf} $R1 == "Edit"
    System::Call 'uxtheme::SetWindowTheme(p ${h}, w "DarkMode_CFD", p 0)'
    SetCtlColors ${h} ${VF_TEXTO} ${VF_FONDO}
  ${ElseIf} $R1 == "Button"
    System::Call 'user32::GetWindowLongW(p ${h}, i -16) i .R1'
    IntOp $R1 $R1 & 0xF
    ${If} $R1 > 1 ; casillas, opciones y grupos: sin el tema de Windows, que ignora el color del texto
      System::Call 'uxtheme::SetWindowTheme(p ${h}, w " ", w " ")'
      SetCtlColors ${h} ${VF_TEXTO} ${VF_PANEL}
    ${Else}
      System::Call 'uxtheme::SetWindowTheme(p ${h}, w "DarkMode_Explorer", p 0)'
    ${EndIf}
  ${ElseIf} $R1 == "SysListView32"
    System::Call 'uxtheme::SetWindowTheme(p ${h}, w "DarkMode_Explorer", p 0)'
  ${ElseIf} $R1 == "msctls_progress32"
    System::Call 'uxtheme::SetWindowTheme(p ${h}, w " ", w " ")'
    SendMessage ${h} 0x409 0 ${VF_AMBAR_BGR}
    SendMessage ${h} 0x2001 0 0x36302A
  ${EndIf}
!macroend

; Si ya hay una VideoForja, el asistente la actualiza en su carpeta: ni pregunta dónde ni habla de desinstalar.
!macro VF_PREPARAR
  StrCpy $VfAntes ""
  StrCpy $VfTitulo "Tu estudio de video, en tu equipo"
  StrCpy $VfTexto "${VF_TEXTO_NUEVA}"
  StrCpy $VfFinal "VideoForja ${VERSION} está lista"
  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
  ${AndIf} ${FileExists} "$INSTDIR\.videoforja"
    ; El instalador anotó aquí su versión; si una instalación se cortó a medias, es la que hay que reparar.
    ClearErrors
    FileOpen $R1 "$INSTDIR\.videoforja" r
    ${IfNot} ${Errors}
      FileRead $R1 $VfAntes
      FileClose $R1
    ${EndIf}
    ${If} $VfAntes == ""
      StrCpy $VfAntes "desconocida"
    ${EndIf}
    nsis_tauri_utils::SemverCompare "${VERSION}" $VfAntes
    Pop $R0
    ${If} $VfAntes == "${VERSION}"
      StrCpy $VfTitulo "Reparar VideoForja"
      StrCpy $VfTexto "Ya tienes la versión ${VERSION}. Pulsa Reparar para volver a poner sus archivos."
      StrCpy $VfBoton "&Reparar"
      StrCpy $VfFinal "VideoForja ${VERSION} está reparada"
    ${ElseIf} $R0 = -1
    ${AndIf} $VfAntes != "desconocida"
      StrCpy $VfTitulo "Ya tienes una versión más reciente"
      StrCpy $VfTexto "Tienes la versión $VfAntes y este instalador es de la ${VERSION}, más antigua. Puede que no abra tus proyectos. Lo recomendable es pulsar Cancelar."
      StrCpy $VfBoton "&Sustituir"
    ${Else}
      StrCpy $VfTitulo "Actualizar VideoForja"
      ${If} $VfAntes == "desconocida"
        StrCpy $VfTexto "Ya tienes VideoForja. Pulsa Actualizar para pasar a la ${VERSION}."
      ${Else}
        StrCpy $VfTexto "Tienes la versión $VfAntes. Pulsa Actualizar para pasar a la ${VERSION}."
      ${EndIf}
      StrCpy $VfBoton "&Actualizar"
      StrCpy $VfFinal "VideoForja está actualizada a la ${VERSION}"
    ${EndIf}
    StrCpy $VfTexto "$VfTexto$\r$\n$\r$\nTus videos, proyectos y modelos se conservan. Está en:$\r$\n$INSTDIR$\r$\n$\r$\nSi VideoForja está generando un video, espera a que termine."
  ${EndIf}
!macroend

!macro VF_FUNCIONES un
; Barra de título y pie de la ventana.
Function ${un}VF_VENTANA
  System::Call 'uxtheme::#135(i 2)' ; botones oscuros; no existe antes de Windows 10 1809 y entonces quedan claros
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
  SetCtlColors $HWNDPARENT ${VF_TEXTO} ${VF_PANEL}
  SendMessage $mui.Branding.Text ${WM_SETTEXT} 0 "STR:$(vfVersion)"
  EnableWindow $mui.Branding.Text 1 ; desactivado, Windows lo dibuja en gris y con sombra
  SendMessage $mui.Branding.Background ${WM_SETTEXT} 0 "STR:"
FunctionEnd

; Se llama al mostrar cada página, cuando sus controles ya existen.
Function ${un}VF_TEMA
  Push $R0
  Push $R1
  StrCpy $VfHijo 0
  ${Do}
    FindWindow $VfHijo "" "" $HWNDPARENT $VfHijo
    ${If} $VfHijo = 0
      ${Break}
    ${EndIf}
    System::Call 'user32::GetClassNameW(p $VfHijo, w .R0, i 64)'
    ${If} $R0 == "#32770"
      SetCtlColors $VfHijo ${VF_TEXTO} ${VF_PANEL}
      StrCpy $VfDentro 0
      ${Do}
        FindWindow $VfDentro "" "" $VfHijo $VfDentro
        ${If} $VfDentro = 0
          ${Break}
        ${EndIf}
        !insertmacro VF_CONTROL $VfDentro
      ${Loop}
      System::Call 'user32::InvalidateRect(p $VfHijo, p 0, i 1)'
    ${Else}
      !insertmacro VF_CONTROL $VfHijo
    ${EndIf}
  ${Loop}
  ; MUI vuelve a mostrar las líneas en cada página
  ShowWindow $mui.Branding.Background 0
  GetDlgItem $R0 $HWNDPARENT 1035
  ShowWindow $R0 0
  GetDlgItem $R0 $HWNDPARENT 1036
  ShowWindow $R0 0
  GetDlgItem $R0 $HWNDPARENT 1045
  ShowWindow $R0 0
  System::Call 'user32::InvalidateRect(p $HWNDPARENT, p 0, i 1)'
  Pop $R1
  Pop $R0
FunctionEnd
!macroend

!insertmacro VF_FUNCIONES ""
!insertmacro VF_FUNCIONES "un."

; Todas las páginas de MUI pasan por aquí al mostrarse.
!macroundef MUI_PAGE_FUNCTION_CUSTOM
!macro MUI_PAGE_FUNCTION_CUSTOM TYPE
  !ifdef MUI_PAGE_CUSTOMFUNCTION_${TYPE}
    Call "${MUI_PAGE_CUSTOMFUNCTION_${TYPE}}"
    !undef MUI_PAGE_CUSTOMFUNCTION_${TYPE}
  !endif
  !if "${TYPE}" == "SHOW"
    Call ${MUI_PAGE_UNINSTALLER_FUNCPREFIX}VF_TEMA
  !endif
  !searchparse /noerrors "${__FUNCTION__}" "mui." VF_PAGINA "_"
  !ifdef VF_PAGINA
    !if "${VF_PAGINA}${TYPE}" == "DirectoryPrePRE"
      ${If} $VfAntes != ""
        Abort ; se queda en la misma carpeta
      ${EndIf}
    !else if "${VF_PAGINA}${TYPE}" == "WelcomePrePRE"
      !insertmacro VF_PREPARAR
    !else if "${VF_PAGINA}${TYPE}" == "WelcomePreSHOW"
      ${If} $VfAntes != ""
        SendMessage $mui.Button.Next ${WM_SETTEXT} 0 "STR:$VfBoton"
      ${EndIf}
    !endif
    !undef VF_PAGINA
  !endif
!macroend

; La página «ya está instalado» de Tauri propone desinstalar: se sale de ella al poner su título, antes de que cree el diálogo.
; Con el diálogo ya creado no vale: nsDialogs deja enganchada la ventana y el asistente se cierra en la página final.
!macroundef MUI_HEADER_TEXT
!macro MUI_HEADER_TEXT TEXT SUBTEXT
  !if "${__FUNCTION__}" == "PageReinstall"
    Abort
  !else
    SendMessage $mui.Header.Text ${WM_SETTEXT} 0 "STR:${TEXT}"
    SendMessage $mui.Header.SubText ${WM_SETTEXT} 0 "STR:${SUBTEXT}"
  !endif
!macroend

; El servicio tarda unos segundos en cerrarse después de la ventana: mientras tanto, sus archivos están en uso.
!macro VF_ESPERAR
  StrCpy $R8 0
  ${DoWhile} ${FileExists} "$INSTDIR\python\python.exe"
    ClearErrors
    FileOpen $R9 "$INSTDIR\python\python.exe" a
    ${IfNot} ${Errors}
      FileClose $R9
      ${Break}
    ${EndIf}
    IntOp $R8 $R8 + 1
    ${If} $R8 > 60
      ${Break}
    ${EndIf}
    Sleep 500
  ${Loop}
  ${If} $R8 > 60
    MessageBox MB_OK|MB_ICONSTOP "VideoForja sigue abierto. Ciérralo y vuelve a intentarlo." /SD IDOK
    SetErrorLevel 5
    Abort
  ${EndIf}
!macroend

; Solo lo que puso el instalador; se borra entero para no mezclar dos versiones.
!macro VF_QUITAR_PROGRAMA
  RMDir /r "$INSTDIR\python"
  RMDir /r "$INSTDIR\servicio"
  RMDir /r "$INSTDIR\fase1"
  RMDir /r "$INSTDIR\nodos"
  RMDir /r "$INSTDIR\manual"
  RMDir /r "$INSTDIR\licencias"
!macroend

!macro VF_RECHAZAR texto codigo
  MessageBox MB_OK|MB_ICONSTOP "${texto}" /SD IDOK
  SetOutPath $TEMP
  RMDir "$INSTDIR" ; solo si quedó vacía
  SetErrorLevel ${codigo}
  Abort
!macroend

!macro NSIS_HOOK_PREINSTALL
  StrLen $R7 "$INSTDIR"
  ${If} $R7 > 60
    !insertmacro VF_RECHAZAR "La ruta de la carpeta es demasiado larga para Windows. Elige otra más corta, por ejemplo D:\VideoForja." 7
  ${EndIf}
  ; .videoforja marca las carpetas creadas por este instalador. Sin ella, estos nombres son de otra persona o del código fuente.
  ${IfNot} ${FileExists} "$INSTDIR\.videoforja"
    ${If} ${FileExists} "$INSTDIR\python\*.*"
    ${OrIf} ${FileExists} "$INSTDIR\servicio\*.*"
    ${OrIf} ${FileExists} "$INSTDIR\fase1\*.*"
    ${OrIf} ${FileExists} "$INSTDIR\nodos\*.*"
    ${OrIf} ${FileExists} "$INSTDIR\manual\*.*"
    ${OrIf} ${FileExists} "$INSTDIR\licencias\*.*"
      !insertmacro VF_RECHAZAR "Esa carpeta ya tiene archivos de otro programa. Elige una vacía." 6
    ${EndIf}
  ${EndIf}
  ClearErrors
  FileOpen $R9 "$INSTDIR\.videoforja" w
  ${If} ${Errors}
    !insertmacro VF_RECHAZAR "No se puede escribir en esa carpeta. Elige otra, por ejemplo D:\VideoForja." 8
  ${EndIf}
  FileWrite $R9 "${VERSION}"
  FileClose $R9
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  !insertmacro VF_ESPERAR
  !insertmacro VF_QUITAR_PROGRAMA
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  !insertmacro VF_ESPERAR
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro VF_QUITAR_PROGRAMA
  ${If} $UpdateMode <> 1
    ${If} ${FileExists} "$INSTDIR\modelos\*.*"
    ${OrIf} ${FileExists} "$INSTDIR\motor\*.*"
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "¿Borrar también los modelos y motores descargados? Pueden ocupar más de 20 GB y habría que descargarlos otra vez.$\r$\n$\r$\nTus videos y proyectos no se borran." /SD IDNO IDNO vf_conservar
        ; rd no entra en los enlaces a otras carpetas
        nsExec::Exec '"$SYSDIR\cmd.exe" /d /c rd /s /q "$INSTDIR\motor"'
        Pop $R9
        nsExec::Exec '"$SYSDIR\cmd.exe" /d /c rd /s /q "$INSTDIR\modelos"'
        Pop $R9
      vf_conservar:
    ${EndIf}
    ${If} ${FileExists} "$INSTDIR\datos\*.*"
      MessageBox MB_OK|MB_ICONINFORMATION "Tus videos y proyectos siguen en:$\r$\n$INSTDIR\datos" /SD IDOK
    ${EndIf}
  ${EndIf}
  RMDir "$INSTDIR\motor"
  Delete "$INSTDIR\.videoforja"
  RMDir "$INSTDIR"
!macroend
