; Code Judge 桌面安装器 NSIS 钩子（UTF-8）
; 1) 安装前保护自定义目录，避免覆盖用户目录中已有的无关文件；
; 2) 附带发布者代码签名公钥证书，便于用户核对与信任发布者；
; 3) 安装/卸载后清理 offlineInstaller 释放到 %TEMP% 的 WebView2 安装器临时文件。

!macro NSIS_HOOK_PREINSTALL
  ; 安装前最后一道目录保护：目录页与摘要页已在离开时提前校验；此处兜底静默/被动模式，
  ; 或用户在校验之后目录被外部改动的情况。判定逻辑与提前校验共用 CjValidateInstallDir。
  Call CjValidateInstallDir
  ${If} $CjDirConflict = 1
    StrCpy $R9 "$(CJ_DIR_CONFLICT_PREFIX)$INSTDIR$(CJ_DIR_CONFLICT_STAY)"
    MessageBox MB_ICONSTOP|MB_OK "$R9" /SD IDOK
    Abort
  ${EndIf}

  ; 附带发布者代码签名公钥证书与校验说明（客户端「发布者签名与信任中心」也可导出同一证书）。
  !if /FileExists "${TAURIDIR}\certs\CodeJudge-Publisher.cer"
    File "/oname=CodeJudge-Publisher.cer" "${TAURIDIR}\certs\CodeJudge-Publisher.cer"
  !endif
  !if /FileExists "${TAURIDIR}\nsis\VERIFY.txt"
    File "/oname=CodeJudge-VERIFY.txt" "${TAURIDIR}\nsis\VERIFY.txt"
  !endif
  !if /FileExists "${TAURIDIR}\nsis\LICENSE.txt"
    File "/oname=LICENSE.txt" "${TAURIDIR}\nsis\LICENSE.txt"
  !endif
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; offlineInstaller 模式在 WebView2 缺失时会把约 127 MiB 的运行时安装器释放到
  ; $TEMP\MicrosoftEdgeWebView2RuntimeInstaller.exe 并静默安装；安装完成后删除，
  ; 避免用户临时目录残留大文件。系统已具备 WebView2 时不会生成该文件，Delete 无副作用。
  Delete "$TEMP\MicrosoftEdgeWebView2RuntimeInstaller.exe"
  Delete "$TEMP\MicrosoftEdgeWebview2Setup.exe"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; 卸载前清理安装器附带的说明文件，确保随后的 RMDir 能移除安装目录。
  Delete "$INSTDIR\CodeJudge-Publisher.cer"
  Delete "$INSTDIR\CodeJudge-VERIFY.txt"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\CodeJudge-Install.log"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\CodeJudge-Publisher.cer"
  Delete "$INSTDIR\CodeJudge-VERIFY.txt"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\CodeJudge-Install.log"
  Delete "$TEMP\MicrosoftEdgeWebView2RuntimeInstaller.exe"
  Delete "$TEMP\MicrosoftEdgeWebview2Setup.exe"
!macroend
