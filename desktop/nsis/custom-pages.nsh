; Code Judge 自定义安装/卸载向导页面与文案（简体中文 / English）
; 被 installer.nsi 在语言宏之后包含；依赖 nsDialogs.nsh（已在模板顶部包含）。
; 操作系统名称修正（Windows 11 的 ProductName 注册表值仍可能为 Windows 10），使用 StrFunc 的 StrRep。
${StrRep}


; ---------------- 安装目录提前校验文案 ----------------
LangString CJ_DIR_CONFLICT_PREFIX ${LANG_SIMPCHINESE} "所选安装目录已包含不属于 Code Judge 的文件：$\r$\n"
LangString CJ_DIR_CONFLICT_STAY ${LANG_SIMPCHINESE} "$\r$\n$\r$\n为避免覆盖已有数据，请选择空目录或其他位置。"
LangString CJ_DIR_CONFLICT_ASK ${LANG_SIMPCHINESE} "$\r$\n$\r$\n是否恢复默认安装位置（%LOCALAPPDATA%\Code Judge）并继续安装？$\r$\n选择「否」将返回重新选择安装目录。"

LangString CJ_DIR_CONFLICT_PREFIX ${LANG_ENGLISH} "The selected install folder already contains files that were not installed by Code Judge:$\r$\n"
LangString CJ_DIR_CONFLICT_STAY ${LANG_ENGLISH} "$\r$\n$\r$\nTo avoid overwriting existing data, choose an empty folder or another location."
LangString CJ_DIR_CONFLICT_ASK ${LANG_ENGLISH} "$\r$\n$\r$\nRestore the default install location (%LOCALAPPDATA%\Code Judge) and continue?$\r$\nChoose No to return and pick another folder."

; ---------------- 许可协议页文案 ----------------
LangString CJ_LICENSE_TITLE ${LANG_SIMPCHINESE} "许可协议"
LangString CJ_LICENSE_SUBTITLE ${LANG_SIMPCHINESE} "请阅读 Code Judge 软件许可与使用协议"
LangString CJ_LICENSE_NOTE ${LANG_SIMPCHINESE} "只读许可协议（禁止选中与复制），请逐页阅读全文；读完最后一页后「下一步」可用。"
LangString CJ_LICENSE_PREV ${LANG_SIMPCHINESE} "上一页"
LangString CJ_LICENSE_NEXT ${LANG_SIMPCHINESE} "下一页"
LangString CJ_LICENSE_PAGE_ZH ${LANG_SIMPCHINESE} "第 "
LangString CJ_LICENSE_TOTAL_ZH ${LANG_SIMPCHINESE} " / "
LangString CJ_LICENSE_PAGE_UNIT_ZH ${LANG_SIMPCHINESE} " 页"

LangString CJ_LICENSE_TITLE ${LANG_ENGLISH} "License Agreement"
LangString CJ_LICENSE_SUBTITLE ${LANG_ENGLISH} "Please review the Code Judge software license agreement"
LangString CJ_LICENSE_NOTE ${LANG_ENGLISH} "Read-only agreement; selection and copying are disabled. Next is enabled on the last page."
LangString CJ_LICENSE_PREV ${LANG_ENGLISH} "Previous"
LangString CJ_LICENSE_NEXT ${LANG_ENGLISH} "Next page"
LangString CJ_LICENSE_PAGE_EN ${LANG_ENGLISH} "Page "
LangString CJ_LICENSE_TOTAL_EN ${LANG_ENGLISH} " of "

; ---------------- 只读许可协议页（每行独立静态文本，不可选中、不可复制） ----------------
Function CjLicenseRefresh
  Push $0
  Call CjLicenseSetText
  ${If} $LANGUAGE == ${LANG_SIMPCHINESE}
    StrCpy $0 "$(CJ_LICENSE_PAGE_ZH)$CjLicensePageIndex$(CJ_LICENSE_TOTAL_ZH)$CjLicensePages$(CJ_LICENSE_PAGE_UNIT_ZH)"
  ${Else}
    StrCpy $0 "$(CJ_LICENSE_PAGE_EN)$CjLicensePageIndex$(CJ_LICENSE_TOTAL_EN)$CjLicensePages"
  ${EndIf}
  ${NSD_SetText} $CjLicenseIndicator "$0"
  ${If} $CjLicensePageIndex <= 1
    EnableWindow $CjLicensePrev 0
  ${Else}
    EnableWindow $CjLicensePrev 1
  ${EndIf}
  ${If} $CjLicensePageIndex >= $CjLicensePages
    EnableWindow $CjLicenseNext 0
    GetDlgItem $0 $HWNDPARENT 1
    EnableWindow $0 1
  ${Else}
    EnableWindow $CjLicenseNext 1
    GetDlgItem $0 $HWNDPARENT 1
    EnableWindow $0 0
  ${EndIf}
  Pop $0
FunctionEnd

Function CjLicensePrevClick
  ${If} $CjLicensePageIndex > 1
    IntOp $CjLicensePageIndex $CjLicensePageIndex - 1
    Call CjLicenseRefresh
  ${EndIf}
FunctionEnd

Function CjLicenseNextClick
  ${If} $CjLicensePageIndex < $CjLicensePages
    IntOp $CjLicensePageIndex $CjLicensePageIndex + 1
    Call CjLicenseRefresh
  ${EndIf}
FunctionEnd

Function CjLicensePage
  ${If} $PassiveMode = 1
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(CJ_LICENSE_TITLE)" "$(CJ_LICENSE_SUBTITLE)"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  StrCpy $CjLicensePageIndex 1
  ${If} $LANGUAGE == ${LANG_SIMPCHINESE}
    StrCpy $CjLicensePages ${CJ_LICENSE_PAGES_ZH}
  ${Else}
    StrCpy $CjLicensePages ${CJ_LICENSE_PAGES_EN}
  ${EndIf}

  ; 放大版内页可用区域约 412 x 198 DLU（可视约 400 x 186 DLU）。
  ${NSD_CreateLabel} 0u 0u 100% 13u "$(CJ_LICENSE_NOTE)"
  Pop $0
  ; 每页 12 个独立只读静态标签：行距 12u（150% DPI 约 27px，约为 9pt 字高的 1.5 倍），
  ; 段间保留一个空槽位作为段距（段落基线间距 24u），全部标签不支持选中、复制或粘贴。
  ${NSD_CreateLabel} 0u 16u 100% 11u ""
  Pop $CjLicLine1
  ${NSD_CreateLabel} 0u 28u 100% 11u ""
  Pop $CjLicLine2
  ${NSD_CreateLabel} 0u 40u 100% 11u ""
  Pop $CjLicLine3
  ${NSD_CreateLabel} 0u 52u 100% 11u ""
  Pop $CjLicLine4
  ${NSD_CreateLabel} 0u 64u 100% 11u ""
  Pop $CjLicLine5
  ${NSD_CreateLabel} 0u 76u 100% 11u ""
  Pop $CjLicLine6
  ${NSD_CreateLabel} 0u 88u 100% 11u ""
  Pop $CjLicLine7
  ${NSD_CreateLabel} 0u 100u 100% 11u ""
  Pop $CjLicLine8
  ${NSD_CreateLabel} 0u 112u 100% 11u ""
  Pop $CjLicLine9
  ${NSD_CreateLabel} 0u 124u 100% 11u ""
  Pop $CjLicLine10
  ${NSD_CreateLabel} 0u 136u 100% 11u ""
  Pop $CjLicLine11
  ${NSD_CreateLabel} 0u 148u 100% 11u ""
  Pop $CjLicLine12
  ${NSD_CreateButton} 0u 163u 77u 18u "$(CJ_LICENSE_PREV)"
  Pop $CjLicensePrev
  ${NSD_OnClick} $CjLicensePrev CjLicensePrevClick
  ${NSD_CreateButton} 82u 163u 77u 18u "$(CJ_LICENSE_NEXT)"
  Pop $CjLicenseNext
  ${NSD_OnClick} $CjLicenseNext CjLicenseNextClick
  ${NSD_CreateLabel} 169u 166u 198u 14u ""
  Pop $CjLicenseIndicator

  Call CjLicenseRefresh
  nsDialogs::Show
FunctionEnd

; ---------------- 安装目录提前校验与页面回调 ----------------
; 判定规则：/UPDATE 升级安装跳过；注册表 InstallLocation / UninstallString 指向该目录，
; 或同时存在 uninstall.exe 与 code-judge-desktop.exe，视为已有 Code Judge 安装（升级/重装备份保留）；
; 否则仅当目录中只有本产品安装文件与 Windows 元数据（desktop.ini、Thumbs.db）时放行；
; 其余情况（空目录、仅含本产品残留文件亦可）判定 $CjDirConflict=1 阻止覆盖无关数据。
Function CjValidateInstallDir
  Push $0
  Push $1
  Push $2
  Push $3
  Push $R0
  Push $R1
  Push $R2
  Push $R3

  StrCpy $CjDirConflict 0
  StrCpy $CjDirRecognized 0
  StrCpy $CjDirForeign 0

  ${If} $UpdateMode = 1
    Goto cj_dir_validate_done
  ${EndIf}

  ReadRegStr $R0 SHCTX "${UNINSTKEY}" "InstallLocation"
  ReadRegStr $R1 SHCTX "${UNINSTKEY}" "UninstallString"
  ${StrCase} $R2 "$INSTDIR" "L"
  StrCpy $R3 $R2 1 -1
  ${If} $R3 == "\"
    StrCpy $R2 $R2 -1
  ${EndIf}
  ${If} $R0 != ""
    StrCpy $R3 $R0 1
    ${If} $R3 == '"'
      StrCpy $R0 $R0 "" 1
      StrCpy $R0 $R0 -1
    ${EndIf}
    ${StrCase} $R0 $R0 "L"
    StrCpy $R3 $R0 1 -1
    ${If} $R3 == "\"
      StrCpy $R0 $R0 -1
    ${EndIf}
    ${If} $R0 == $R2
      StrCpy $CjDirRecognized 1
    ${EndIf}
  ${EndIf}
  ${If} $CjDirRecognized == 0
  ${AndIf} $R1 != ""
    StrCpy $R3 $R1 1
    ${If} $R3 == '"'
      StrCpy $R1 $R1 "" 1
      StrCpy $R1 $R1 -1
    ${EndIf}
    ${StrCase} $R1 $R1 "L"
    StrCpy $R3 "$R2\uninstall.exe"
    ${If} $R1 == $R3
      StrCpy $CjDirRecognized 1
    ${EndIf}
  ${EndIf}
  ${If} $CjDirRecognized == 0
    IfFileExists "$INSTDIR\uninstall.exe" 0 +3
    IfFileExists "$INSTDIR\code-judge-desktop.exe" 0 +2
    StrCpy $CjDirRecognized 1
  ${EndIf}

  FindFirst $0 $1 "$INSTDIR\*.*"
  cj_dir_loop:
    StrCmp $1 "" cj_dir_loop_done
    StrCmp $1 "." cj_dir_loop_next
    StrCmp $1 ".." cj_dir_loop_next
    ${StrCase} $2 "$1" "L"
    StrCmp $2 "code-judge-desktop.exe" cj_dir_loop_next
    StrCmp $2 "uninstall.exe" cj_dir_loop_next
    StrCmp $2 "license.txt" cj_dir_loop_next
    StrCmp $2 "codejudge-verify.txt" cj_dir_loop_next
    StrCmp $2 "codejudge-publisher.cer" cj_dir_loop_next
    StrCmp $2 "codejudge-install.log" cj_dir_loop_next
    StrCmp $2 "desktop.ini" cj_dir_loop_next
    StrCmp $2 "thumbs.db" cj_dir_loop_next
    StrCpy $CjDirForeign 1
    Goto cj_dir_loop_stop
  cj_dir_loop_next:
    FindNext $0 $1
    Goto cj_dir_loop
  cj_dir_loop_stop:
  cj_dir_loop_done:
  FindClose $0

  ${If} $CjDirRecognized == 1
  ${OrIf} $CjDirForeign == 0
    StrCpy $CjDirConflict 0
  ${Else}
    StrCpy $CjDirConflict 1
  ${EndIf}

  cj_dir_validate_done:
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

; 目录页「下一步」：提前校验；若与默认位置冲突且默认位置可用，可一键恢复默认位置继续安装，否则留在本页。
Function CjDirectoryLeave
  Push $0
  Push $R9
  Call CjValidateInstallDir
  ${If} $CjDirConflict = 0
    Pop $R9
    Pop $0
    Return
  ${EndIf}
  StrCpy $CjSavedInstDir $INSTDIR
  ${If} $INSTDIR != "$LOCALAPPDATA\${PRODUCTNAME}"
    StrCpy $INSTDIR "$LOCALAPPDATA\${PRODUCTNAME}"
    Call CjValidateInstallDir
    ${If} $CjDirConflict = 0
      StrCpy $INSTDIR $CjSavedInstDir
      StrCpy $R9 "$(CJ_DIR_CONFLICT_PREFIX)$INSTDIR$(CJ_DIR_CONFLICT_ASK)"
      MessageBox MB_ICONEXCLAMATION|MB_YESNO "$R9" /SD IDNO IDNO cj_dir_leave_abort
      StrCpy $INSTDIR "$LOCALAPPDATA\${PRODUCTNAME}"
      ; 同步目录页文本框，避免离开回调后页面按旧文本覆盖 $INSTDIR
      FindWindow $0 "#32770" "" $HWNDPARENT
      GetDlgItem $0 $0 1019
      SendMessage $0 ${WM_SETTEXT} 0 "STR:$LOCALAPPDATA\${PRODUCTNAME}"
      Pop $R9
      Pop $0
      Return
    ${EndIf}
  ${EndIf}
  StrCpy $INSTDIR $CjSavedInstDir
  StrCpy $R9 "$(CJ_DIR_CONFLICT_PREFIX)$INSTDIR$(CJ_DIR_CONFLICT_STAY)"
  MessageBox MB_ICONEXCLAMATION|MB_OK "$R9" /SD IDOK
  cj_dir_leave_abort:
  Pop $R9
  Pop $0
  Abort
FunctionEnd

; 摘要页「安装」：安装前再次校验（防止校验后目录被外部改动），冲突时留在摘要页可返回修改。
Function CjSummaryLeave
  Push $R9
  Call CjValidateInstallDir
  ${If} $CjDirConflict = 1
    StrCpy $R9 "$(CJ_DIR_CONFLICT_PREFIX)$INSTDIR$(CJ_DIR_CONFLICT_STAY)"
    MessageBox MB_ICONEXCLAMATION|MB_OK "$R9" /SD IDOK
    Pop $R9
    Abort
  ${EndIf}
  Pop $R9
FunctionEnd

; ---------------- 安装向导文案 ----------------
LangString CJ_WELCOME_TITLE ${LANG_SIMPCHINESE} "欢迎安装 Code Judge 桌面客户端"
LangString CJ_WELCOME_TEXT ${LANG_SIMPCHINESE} "本向导将引导您完成 Code Judge 桌面客户端的安装。$\r$\n$\r$\n安装前请确认：$\r$\n• 本程序为局域网判题平台的桌面连接器与配对工具，默认仅安装到当前用户目录，不需要管理员权限；$\r$\n• 安装过程不会修改系统服务、防火墙、hosts 或驱动程序；$\r$\n• 步骤：许可协议 → 环境检查 → 安装位置 → 开始菜单文件夹 → 安装选项 → 安装摘要 → 安装 → 完成；$\r$\n• 点击「下一步」继续，点击「取消」退出安装。"

LangString CJ_OPTIONS_TITLE ${LANG_SIMPCHINESE} "安装选项"
LangString CJ_OPTIONS_SUBTITLE ${LANG_SIMPCHINESE} "选择快捷方式、离线工作台与开机启动方式"
LangString CJ_OPTIONS_INTRO ${LANG_SIMPCHINESE} "请选择安装时附加的选项，安装完成后仍可在客户端内随时调整："
LangString CJ_OPT_DESKTOP ${LANG_SIMPCHINESE} "创建桌面快捷方式（Code Judge）"
LangString CJ_OPT_STARTMENU ${LANG_SIMPCHINESE} "创建开始菜单快捷方式（开始菜单 → Code Judge）"
LangString CJ_OPT_OFFLINE ${LANG_SIMPCHINESE} "创建「Code Judge 离线工作台」桌面快捷方式（使用 --offline 直接打开）"
LangString CJ_OPT_OFFLINE_HINT ${LANG_SIMPCHINESE} "离线工作台快捷方式会直接加载客户端内置的离线学习资源与练习记录，不需要连接判题服务或局域网。"
LangString CJ_OFFLINE_SHORTCUT_DESC ${LANG_SIMPCHINESE} "Code Judge 离线工作台（无需网络）"
LangString CJ_OPT_AUTOSTART ${LANG_SIMPCHINESE} "开机自动启动（登录 Windows 后最小化驻留系统托盘）"
LangString CJ_OPT_AUTOSTART_HINT ${LANG_SIMPCHINESE} "自启项仅写入当前用户的启动项，不申请管理员权限，也不会立即启动程序；$\r$\n可在客户端顶部「开机自启」按钮或托盘菜单中随时关闭。"
LangString CJ_OPT_UPDATE_HINT ${LANG_SIMPCHINESE} "升级安装：将保留现有快捷方式与用户数据，仅更新程序文件与已启用选项。"

LangString CJ_SUMMARY_TITLE ${LANG_SIMPCHINESE} "确认安装"
LangString CJ_SUMMARY_SUBTITLE ${LANG_SIMPCHINESE} "请核对以下安装信息后点击「安装」"
LangString CJ_SUMMARY_HEADER ${LANG_SIMPCHINESE} "即将安装 Code Judge 桌面客户端"
LangString CJ_SUMMARY_VERSION ${LANG_SIMPCHINESE} "版本："
LangString CJ_SUMMARY_DIR ${LANG_SIMPCHINESE} "安装位置："
LangString CJ_SUMMARY_OPTIONS ${LANG_SIMPCHINESE} "附加选项"
LangString CJ_SUMMARY_DESKTOP ${LANG_SIMPCHINESE} "桌面快捷方式："
LangString CJ_SUMMARY_STARTMENU ${LANG_SIMPCHINESE} "开始菜单快捷方式："
LangString CJ_SUMMARY_OFFLINE ${LANG_SIMPCHINESE} "离线工作台快捷方式："
LangString CJ_SUMMARY_AUTOSTART ${LANG_SIMPCHINESE} "开机自动启动："
LangString CJ_SUMMARY_CONTENT ${LANG_SIMPCHINESE} "安装内容：客户端主程序、内置 CA 证书、发布者证书、校验说明、许可协议与卸载程序"
LangString CJ_SUMMARY_SPACE ${LANG_SIMPCHINESE} "空间说明：内置 WebView2 离线运行时（约 127 MB）仅在系统缺失时释放，完成后自动清理；$\r$\n默认仅写入当前用户目录。"
LangString CJ_STATE_YES ${LANG_SIMPCHINESE} "将创建"
LangString CJ_STATE_NO ${LANG_SIMPCHINESE} "不创建"
LangString CJ_STATE_YES_ON ${LANG_SIMPCHINESE} "已启用"
LangString CJ_STATE_NO_ON ${LANG_SIMPCHINESE} "不启用"
LangString CJ_STATE_KEEP ${LANG_SIMPCHINESE} "保留现有设置（升级安装）"

LangString CJ_FINISH_TITLE ${LANG_SIMPCHINESE} "Code Judge 安装完成"
LangString CJ_FINISH_TEXT ${LANG_SIMPCHINESE} "接下来：$\r$\n• 连接器窗口与判题平台窗口会同时保持打开，可按 Alt+Tab 在两个窗口之间切换；$\r$\n• 在「给其他设备配对」中，可让手机相机扫码打开下载页，下载 Android / 鸿蒙客户端并自动配对；$\r$\n• 在「发布者签名与信任中心」中可核对自动签名并信任发布者证书；$\r$\n• 安装目录内附有 CodeJudge-VERIFY.txt 校验说明、LICENSE.txt 许可协议与 CodeJudge-Install.log 安装记录。"
LangString CJ_FINISH_RUN ${LANG_SIMPCHINESE} "立即启动 Code Judge 桌面客户端（全屏）"
LangString CJ_FINISH_LINK ${LANG_SIMPCHINESE} "查看安装校验与发布者签名说明"
LangString CJ_FINISH_CLOSE ${LANG_SIMPCHINESE} "完成"

LangString CJ_UN_SUMMARY_TITLE ${LANG_SIMPCHINESE} "卸载 Code Judge"
LangString CJ_UN_SUMMARY_SUBTITLE ${LANG_SIMPCHINESE} "请核对卸载信息后继续"
LangString CJ_UN_SUMMARY_PRODUCT ${LANG_SIMPCHINESE} "产品："
LangString CJ_UN_SUMMARY_DIR ${LANG_SIMPCHINESE} "安装位置："
LangString CJ_UN_SUMMARY_SIZE ${LANG_SIMPCHINESE} "占用空间：约 "
LangString CJ_UN_SUMMARY_MB ${LANG_SIMPCHINESE} " MB"
LangString CJ_UN_SUMMARY_DATA ${LANG_SIMPCHINESE} "应用数据：%APPDATA%\com.codejudge.desktop 与 %LOCALAPPDATA%\com.codejudge.desktop$\r$\n（服务器档案、登录状态、网页缓存与偏好；默认保留，可在下一步勾选删除）"
LangString CJ_UN_SUMMARY_NOTE ${LANG_SIMPCHINESE} "卸载将移除客户端程序、卸载程序、开始菜单 / 桌面 / 离线工作台快捷方式、开机自启项，$\r$\n以及安装目录内附带的证书、校验说明与许可协议；不会影响 Code Judge 服务器端题库数据。"
LangString CJ_UN_FINISH_TITLE ${LANG_SIMPCHINESE} "Code Judge 已卸载"
LangString CJ_UN_FINISH_SUBTITLE ${LANG_SIMPCHINESE} "卸载完成"
LangString CJ_UN_FINISH_TEXT ${LANG_SIMPCHINESE} "Code Judge 桌面客户端已从您的计算机移除。"
LangString CJ_UN_FINISH_DATA_DELETED ${LANG_SIMPCHINESE} "应用数据与服务器档案已按选择删除。"
LangString CJ_UN_FINISH_DATA_KEPT ${LANG_SIMPCHINESE} "应用数据与服务器档案已保留，重新安装后可继续使用。"
LangString CJ_UN_FINISH_NOTE ${LANG_SIMPCHINESE} "如曾在本机信任 Zircon81 Code Judge 发布者证书，可保留以便后续安装；$\r$\n不再需要时可在 certmgr.msc 中手动移除。"

LangString CJ_PREFLIGHT_TITLE ${LANG_SIMPCHINESE} "安装环境检查"
LangString CJ_PREFLIGHT_SUBTITLE ${LANG_SIMPCHINESE} "安装前自动检查系统与运行环境"
LangString CJ_PREFLIGHT_HEADER ${LANG_SIMPCHINESE} "系统环境概览"
LangString CJ_PREFLIGHT_OS ${LANG_SIMPCHINESE} "操作系统："
LangString CJ_PREFLIGHT_ARCH ${LANG_SIMPCHINESE} "处理器架构："
LangString CJ_PREFLIGHT_EXISTING ${LANG_SIMPCHINESE} "现有安装："
LangString CJ_PREFLIGHT_FRESH ${LANG_SIMPCHINESE} "未检测到旧版本，将执行全新安装（当前用户）"
LangString CJ_PREFLIGHT_UPGRADE ${LANG_SIMPCHINESE} "已安装版本 v"
LangString CJ_PREFLIGHT_UPGRADE_SUFFIX ${LANG_SIMPCHINESE} "，将按升级安装处理并保留用户数据与现有快捷方式"
LangString CJ_PREFLIGHT_WEBVIEW ${LANG_SIMPCHINESE} "WebView2 运行时："
LangString CJ_PREFLIGHT_WV_OK ${LANG_SIMPCHINESE} "已安装版本 "
LangString CJ_PREFLIGHT_WV_MISSING ${LANG_SIMPCHINESE} "未检测到；安装过程将自动使用内置离线运行时部署$\r$\n（约 127 MB，完成后清理临时文件）"
LangString CJ_PREFLIGHT_PERM ${LANG_SIMPCHINESE} "安装范围：仅当前用户（默认 %LOCALAPPDATA%\Code Judge），无需管理员权限"
LangString CJ_PREFLIGHT_NOTE ${LANG_SIMPCHINESE} "安装器不会修改系统服务、防火墙、hosts 或驱动程序；$\r$\n如需放行局域网服务端口，可在安装完成后按校验说明配置。"

LangString CJ_WELCOME_TITLE ${LANG_ENGLISH} "Welcome to Code Judge Desktop"
LangString CJ_WELCOME_TEXT ${LANG_ENGLISH} "This wizard will guide you through installing Code Judge Desktop.$\r$\n$\r$\nBefore you continue:$\r$\n• This is the desktop connector and pairing companion for the Code Judge LAN platform. It installs per-user under your local app data and requires no administrator rights;$\r$\n• The installer does not modify system services, firewall rules, hosts or drivers;$\r$\n• Steps: license → environment check → install location → Start menu folder → options → summary → install → finish;$\r$\n• Click Next to continue or Cancel to exit."

LangString CJ_OPTIONS_TITLE ${LANG_ENGLISH} "Installation Options"
LangString CJ_OPTIONS_SUBTITLE ${LANG_ENGLISH} "Choose shortcuts, offline workbench and startup behavior"
LangString CJ_OPTIONS_INTRO ${LANG_ENGLISH} "Select optional tasks for this installation. You can change shortcuts at any time inside the app:"
LangString CJ_OPT_DESKTOP ${LANG_ENGLISH} "Create a desktop shortcut (Code Judge)"
LangString CJ_OPT_STARTMENU ${LANG_ENGLISH} "Create a Start menu shortcut (Start menu → Code Judge)"
LangString CJ_OPT_OFFLINE ${LANG_ENGLISH} "Create a Code Judge Offline Workbench desktop shortcut (launches with --offline)"
LangString CJ_OPT_OFFLINE_HINT ${LANG_ENGLISH} "The offline shortcut opens the built-in offline study resources and practice records$\r$\nwithout connecting to any judge server or LAN."
LangString CJ_OFFLINE_SHORTCUT_DESC ${LANG_ENGLISH} "Code Judge Offline Workbench (no network required)"
LangString CJ_OPT_AUTOSTART ${LANG_ENGLISH} "Start automatically after Windows sign-in (minimized in the system tray)"
LangString CJ_OPT_AUTOSTART_HINT ${LANG_ENGLISH} "Adds a per-user startup entry only, requires no administrator rights and does not launch the app immediately.$\r$\nYou can turn it off from the app header or the tray menu at any time."
LangString CJ_OPT_UPDATE_HINT ${LANG_ENGLISH} "Upgrade: existing shortcuts and user data are kept."

LangString CJ_SUMMARY_TITLE ${LANG_ENGLISH} "Confirm Installation"
LangString CJ_SUMMARY_SUBTITLE ${LANG_ENGLISH} "Review the installation details, then click Install"
LangString CJ_SUMMARY_HEADER ${LANG_ENGLISH} "Code Judge Desktop is ready to be installed"
LangString CJ_SUMMARY_VERSION ${LANG_ENGLISH} "Version: "
LangString CJ_SUMMARY_DIR ${LANG_ENGLISH} "Install location: "
LangString CJ_SUMMARY_OPTIONS ${LANG_ENGLISH} "Options"
LangString CJ_SUMMARY_DESKTOP ${LANG_ENGLISH} "Desktop shortcut: "
LangString CJ_SUMMARY_STARTMENU ${LANG_ENGLISH} "Start menu shortcut: "
LangString CJ_SUMMARY_OFFLINE ${LANG_ENGLISH} "Offline workbench shortcut: "
LangString CJ_SUMMARY_AUTOSTART ${LANG_ENGLISH} "Start automatically: "
LangString CJ_SUMMARY_CONTENT ${LANG_ENGLISH} "Included: client executable, embedded CA certificate, publisher certificate,$\r$\nverification notes, license agreement and uninstaller"
LangString CJ_SUMMARY_SPACE ${LANG_ENGLISH} "Space: the bundled WebView2 offline runtime (~127 MB) is extracted only when WebView2 is missing,$\r$\nthen cleaned up. Per-user install only."
LangString CJ_STATE_YES ${LANG_ENGLISH} "Will be created"
LangString CJ_STATE_NO ${LANG_ENGLISH} "Not created"
LangString CJ_STATE_YES_ON ${LANG_ENGLISH} "Enabled"
LangString CJ_STATE_NO_ON ${LANG_ENGLISH} "Disabled"
LangString CJ_STATE_KEEP ${LANG_ENGLISH} "Keep existing settings (upgrade)"

LangString CJ_FINISH_TITLE ${LANG_ENGLISH} "Code Judge Setup Complete"
LangString CJ_FINISH_TEXT ${LANG_ENGLISH} "Next steps:$\r$\n• The connector window stays open alongside the judge platform window; switch between them with Alt+Tab;$\r$\n• In Pair Devices, let a phone camera scan the QR code to download the Android / HarmonyOS$\r$\n  client and pair automatically;$\r$\n• Open Publisher Signature and Trust Center to verify the embedded signature and trust the publisher certificate;$\r$\n• CodeJudge-VERIFY.txt, LICENSE.txt and CodeJudge-Install.log are included in the install folder."
LangString CJ_FINISH_RUN ${LANG_ENGLISH} "Launch Code Judge Desktop now (full screen)"
LangString CJ_FINISH_LINK ${LANG_ENGLISH} "View verification and publisher signature notes"
LangString CJ_FINISH_CLOSE ${LANG_ENGLISH} "Finish"

LangString CJ_UN_SUMMARY_TITLE ${LANG_ENGLISH} "Uninstall Code Judge"
LangString CJ_UN_SUMMARY_SUBTITLE ${LANG_ENGLISH} "Review the uninstall details before continuing"
LangString CJ_UN_SUMMARY_PRODUCT ${LANG_ENGLISH} "Product: "
LangString CJ_UN_SUMMARY_DIR ${LANG_ENGLISH} "Install location: "
LangString CJ_UN_SUMMARY_SIZE ${LANG_ENGLISH} "Disk usage: about "
LangString CJ_UN_SUMMARY_MB ${LANG_ENGLISH} " MB"
LangString CJ_UN_SUMMARY_DATA ${LANG_ENGLISH} "App data: %APPDATA%\com.codejudge.desktop and %LOCALAPPDATA%\com.codejudge.desktop$\r$\n(server profiles, sign-in state, web cache, preferences; kept by default, tick the option on the next page to remove)"
LangString CJ_UN_SUMMARY_NOTE ${LANG_ENGLISH} "Uninstall removes the client executable, uninstaller, Start menu / desktop / offline workbench shortcuts,$\r$\nstartup entry, and bundled certificate, verification notes and license from the install folder.$\r$\nServer-side question data is not affected."
LangString CJ_UN_FINISH_TITLE ${LANG_ENGLISH} "Code Judge was uninstalled"
LangString CJ_UN_FINISH_SUBTITLE ${LANG_ENGLISH} "Uninstall complete"
LangString CJ_UN_FINISH_TEXT ${LANG_ENGLISH} "Code Judge Desktop has been removed from your computer."
LangString CJ_UN_FINISH_DATA_DELETED ${LANG_ENGLISH} "App data and server profiles were removed as requested."
LangString CJ_UN_FINISH_DATA_KEPT ${LANG_ENGLISH} "App data and server profiles were kept for future installations."
LangString CJ_UN_FINISH_NOTE ${LANG_ENGLISH} "If you trusted the Zircon81 Code Judge publisher certificate on this PC, you may keep it for$\r$\nfuture installs; otherwise remove it manually in certmgr.msc."

LangString CJ_PREFLIGHT_TITLE ${LANG_ENGLISH} "Environment Check"
LangString CJ_PREFLIGHT_SUBTITLE ${LANG_ENGLISH} "Checking your system before installation"
LangString CJ_PREFLIGHT_HEADER ${LANG_ENGLISH} "System overview"
LangString CJ_PREFLIGHT_OS ${LANG_ENGLISH} "Operating system: "
LangString CJ_PREFLIGHT_ARCH ${LANG_ENGLISH} "Architecture: "
LangString CJ_PREFLIGHT_EXISTING ${LANG_ENGLISH} "Existing installation: "
LangString CJ_PREFLIGHT_FRESH ${LANG_ENGLISH} "No previous version found; a fresh per-user installation will be performed"
LangString CJ_PREFLIGHT_UPGRADE ${LANG_ENGLISH} "installed version v"
LangString CJ_PREFLIGHT_UPGRADE_SUFFIX ${LANG_ENGLISH} "; will upgrade and keep user data and existing shortcuts"
LangString CJ_PREFLIGHT_WEBVIEW ${LANG_ENGLISH} "WebView2 runtime: "
LangString CJ_PREFLIGHT_WV_OK ${LANG_ENGLISH} "Installed, version "
LangString CJ_PREFLIGHT_WV_MISSING ${LANG_ENGLISH} "Not detected; the bundled offline runtime (~127 MB) will be$\r$\ndeployed automatically and temp files cleaned up"
LangString CJ_PREFLIGHT_PERM ${LANG_ENGLISH} "Scope: current user only (default %LOCALAPPDATA%\Code Judge), no administrator rights required"
LangString CJ_PREFLIGHT_NOTE ${LANG_ENGLISH} "The installer does not modify system services, firewall, hosts or drivers.$\r$\nSee the verification notes after installation for LAN port setup."

; ---------------- 安装环境检查页 ----------------
Function CjPreflightPage
  ${If} $PassiveMode = 1
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(CJ_PREFLIGHT_TITLE)" "$(CJ_PREFLIGHT_SUBTITLE)"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0u 0u 100% 17u "$(CJ_PREFLIGHT_HEADER)"
  Pop $0

  ; 操作系统
  ; Windows 11 的 ProductName 仍可能写成 "Windows 10 ..."（Build 22000 起为 Windows 11），按 CurrentBuild 修正。
  ReadRegStr $R0 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "ProductName"
  ReadRegStr $R1 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "CurrentBuild"
  ReadRegStr $R2 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "DisplayVersion"
  ${If} $R0 == ""
    StrCpy $R0 "Windows"
  ${EndIf}
  ${If} $R1 != ""
    IntOp $0 $R1 + 0
    ${If} $0 >= 22000
      ${StrRep} $R3 $R0 "Windows 10" "Windows 11"
      StrCpy $R0 $R3
    ${EndIf}
  ${EndIf}
  StrCpy $R3 "$(CJ_PREFLIGHT_OS)$R0"
  ${If} $R1 != ""
    StrCpy $R3 "$R3 (Build $R1)"
  ${EndIf}
  ${NSD_CreateLabel} 0u 22u 100% 14u "$R3"
  Pop $0

  ; 处理器架构
  StrCpy $R3 "$(CJ_PREFLIGHT_ARCH)${ARCH}"
  ${NSD_CreateLabel} 0u 39u 100% 14u "$R3"
  Pop $0

  ; 现有安装
  ReadRegStr $R1 HKCU "${UNINSTKEY}" "DisplayVersion"
  ${If} $R1 != ""
    StrCpy $R3 "$(CJ_PREFLIGHT_EXISTING)$(CJ_PREFLIGHT_UPGRADE)$R1$(CJ_PREFLIGHT_UPGRADE_SUFFIX)"
  ${Else}
    StrCpy $R3 "$(CJ_PREFLIGHT_EXISTING)$(CJ_PREFLIGHT_FRESH)"
  ${EndIf}
  ${NSD_CreateLabel} 0u 55u 100% 25u "$R3"
  Pop $0

  ; WebView2 运行时
  ReadRegStr $R1 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${If} $R1 == ""
    ReadRegStr $R1 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${EndIf}
  ${If} $R1 == ""
    ReadRegStr $R1 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${EndIf}
  ${If} $R1 != ""
    StrCpy $R3 "$(CJ_PREFLIGHT_WEBVIEW)$(CJ_PREFLIGHT_WV_OK)$R1"
  ${Else}
    StrCpy $R3 "$(CJ_PREFLIGHT_WEBVIEW)$(CJ_PREFLIGHT_WV_MISSING)"
  ${EndIf}
  ${NSD_CreateLabel} 0u 83u 100% 28u "$R3"
  Pop $0

  ${NSD_CreateLabel} 0u 113u 100% 25u "$(CJ_PREFLIGHT_PERM)"
  Pop $0
  ${NSD_CreateLabel} 0u 141u 100% 28u "$(CJ_PREFLIGHT_NOTE)"
  Pop $0

  nsDialogs::Show
FunctionEnd

; ---------------- 安装选项页 ----------------
Function CjOptionsPage
  ${If} $PassiveMode = 1
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(CJ_OPTIONS_TITLE)" "$(CJ_OPTIONS_SUBTITLE)"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0u 0u 100% 14u "$(CJ_OPTIONS_INTRO)"
  Pop $0
  ${NSD_CreateCheckbox} 0u 20u 100% 17u "$(CJ_OPT_DESKTOP)"
  Pop $CjOptDesktop
  ${If} $CjDesktopShortcut = 1
    ${NSD_Check} $CjOptDesktop
  ${EndIf}
  ${NSD_CreateCheckbox} 0u 44u 100% 17u "$(CJ_OPT_STARTMENU)"
  Pop $CjOptStartMenu
  ${If} $CjStartMenuShortcut = 1
    ${NSD_Check} $CjOptStartMenu
  ${EndIf}
  ${NSD_CreateCheckbox} 0u 68u 100% 17u "$(CJ_OPT_OFFLINE)"
  Pop $CjOptOffline
  ${If} $CjOfflineShortcut = 1
    ${NSD_Check} $CjOptOffline
  ${EndIf}
  ${NSD_CreateLabel} 0u 86u 100% 28u "$(CJ_OPT_OFFLINE_HINT)"
  Pop $0
  ${NSD_CreateCheckbox} 0u 120u 100% 17u "$(CJ_OPT_AUTOSTART)"
  Pop $CjOptAutostart
  ${If} $CjAutostart = 1
    ${NSD_Check} $CjOptAutostart
  ${EndIf}
  ${NSD_CreateLabel} 0u 139u 100% 28u "$(CJ_OPT_AUTOSTART_HINT)"
  Pop $0
  ${If} $UpdateMode = 1
    EnableWindow $CjOptDesktop 0
    EnableWindow $CjOptStartMenu 0
    EnableWindow $CjOptOffline 0
    ${NSD_CreateLabel} 0u 170u 100% 14u "$(CJ_OPT_UPDATE_HINT)"
    Pop $0
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function CjOptionsLeave
  ${NSD_GetState} $CjOptDesktop $CjDesktopShortcut
  ${NSD_GetState} $CjOptStartMenu $CjStartMenuShortcut
  ${NSD_GetState} $CjOptOffline $CjOfflineShortcut
  ${NSD_GetState} $CjOptAutostart $CjAutostart
FunctionEnd

; ---------------- 安装摘要确认页 ----------------
Function CjSummaryPage
  ${If} $PassiveMode = 1
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(CJ_SUMMARY_TITLE)" "$(CJ_SUMMARY_SUBTITLE)"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0u 0u 100% 14u "$(CJ_SUMMARY_HEADER)"
  Pop $0

  StrCpy $R0 "$(CJ_SUMMARY_VERSION)"
  StrCpy $R0 "$R0${VERSION}"
  ${NSD_CreateLabel} 0u 15u 100% 14u "$R0"
  Pop $0

  StrCpy $R0 "$(CJ_SUMMARY_DIR)"
  StrCpy $R0 "$R0$INSTDIR"
  ${NSD_CreateLabel} 0u 29u 100% 23u "$R0"
  Pop $0

  StrCpy $R0 "$(CJ_SUMMARY_OPTIONS)"
  ${NSD_CreateLabel} 0u 54u 100% 14u "$R0"
  Pop $0

  ${If} $UpdateMode = 1
    StrCpy $R1 "$(CJ_STATE_KEEP)"
  ${ElseIf} $CjDesktopShortcut = 1
    StrCpy $R1 "$(CJ_STATE_YES)"
  ${Else}
    StrCpy $R1 "$(CJ_STATE_NO)"
  ${EndIf}
  StrCpy $R0 "$(CJ_SUMMARY_DESKTOP)"
  StrCpy $R0 "$R0$R1"
  ${NSD_CreateLabel} 0u 69u 100% 14u "$R0"
  Pop $0

  ${If} $UpdateMode = 1
    StrCpy $R1 "$(CJ_STATE_KEEP)"
  ${ElseIf} $CjStartMenuShortcut = 1
    StrCpy $R1 "$(CJ_STATE_YES)"
  ${Else}
    StrCpy $R1 "$(CJ_STATE_NO)"
  ${EndIf}
  StrCpy $R0 "$(CJ_SUMMARY_STARTMENU)"
  StrCpy $R0 "$R0$R1"
  ${NSD_CreateLabel} 0u 83u 100% 14u "$R0"
  Pop $0

  ${If} $UpdateMode = 1
    StrCpy $R1 "$(CJ_STATE_KEEP)"
  ${ElseIf} $CjOfflineShortcut = 1
    StrCpy $R1 "$(CJ_STATE_YES)"
  ${Else}
    StrCpy $R1 "$(CJ_STATE_NO)"
  ${EndIf}
  StrCpy $R0 "$(CJ_SUMMARY_OFFLINE)"
  StrCpy $R0 "$R0$R1"
  ${NSD_CreateLabel} 0u 97u 100% 14u "$R0"
  Pop $0

  ${If} $CjAutostart = 1
    StrCpy $R1 "$(CJ_STATE_YES_ON)"
  ${Else}
    StrCpy $R1 "$(CJ_STATE_NO_ON)"
  ${EndIf}
  StrCpy $R0 "$(CJ_SUMMARY_AUTOSTART)"
  StrCpy $R0 "$R0$R1"
  ${NSD_CreateLabel} 0u 110u 100% 14u "$R0"
  Pop $0

  ${NSD_CreateLabel} 0u 126u 100% 22u "$(CJ_SUMMARY_CONTENT)"
  Pop $0
  ${NSD_CreateLabel} 0u 148u 100% 22u "$(CJ_SUMMARY_SPACE)"
  Pop $0

  nsDialogs::Show
FunctionEnd

; ---------------- 卸载信息摘要页 ----------------
Function un.CjUninstallSummaryPage
  ${If} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
  ${OrIf} ${Silent}
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(CJ_UN_SUMMARY_TITLE)" "$(CJ_UN_SUMMARY_SUBTITLE)"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ReadRegStr $R0 HKCU "${UNINSTKEY}" "DisplayVersion"
  ${If} $R0 == ""
    ReadRegStr $R0 SHCTX "${UNINSTKEY}" "DisplayVersion"
  ${EndIf}
  ${If} $R0 == ""
    StrCpy $R0 "?"
  ${EndIf}
  ReadRegDWORD $R1 HKCU "${UNINSTKEY}" "EstimatedSize"
  ${If} $R1 == ""
    ReadRegDWORD $R1 SHCTX "${UNINSTKEY}" "EstimatedSize"
  ${EndIf}
  IntOp $R1 $R1 / 1024
  ${If} $R1 < 1
    StrCpy $R1 1
  ${EndIf}

  StrCpy $R2 "$(CJ_UN_SUMMARY_PRODUCT)${PRODUCTNAME} v$R0"
  ${NSD_CreateLabel} 0u 0u 100% 14u "$R2"
  Pop $0

  StrCpy $R2 "$(CJ_UN_SUMMARY_DIR)$INSTDIR"
  ${NSD_CreateLabel} 0u 18u 100% 26u "$R2"
  Pop $0

  StrCpy $R2 "$(CJ_UN_SUMMARY_SIZE)$R1$(CJ_UN_SUMMARY_MB)"
  ${NSD_CreateLabel} 0u 50u 100% 14u "$R2"
  Pop $0

  ${NSD_CreateLabel} 0u 68u 100% 44u "$(CJ_UN_SUMMARY_DATA)"
  Pop $0
  ${NSD_CreateLabel} 0u 118u 100% 58u "$(CJ_UN_SUMMARY_NOTE)"
  Pop $0

  nsDialogs::Show
FunctionEnd

; ---------------- 卸载完成页 ----------------
Function un.CjUninstallFinishPage
  ${If} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
  ${OrIf} ${Silent}
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(CJ_UN_FINISH_TITLE)" "$(CJ_UN_FINISH_SUBTITLE)"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0u 0u 100% 20u "$(CJ_UN_FINISH_TEXT)"
  Pop $0
  ${If} $DeleteAppDataCheckboxState = 1
    StrCpy $R0 "$(CJ_UN_FINISH_DATA_DELETED)"
  ${Else}
    StrCpy $R0 "$(CJ_UN_FINISH_DATA_KEPT)"
  ${EndIf}
  ${NSD_CreateLabel} 0u 26u 100% 22u "$R0"
  Pop $0
  ${NSD_CreateLabel} 0u 54u 100% 46u "$(CJ_UN_FINISH_NOTE)"
  Pop $0
  ${NSD_CreateLabel} 0u 150u 100% 24u "$(CJ_UN_FINISH_TIP)"

  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$(CJ_FINISH_CLOSE)"
  GetDlgItem $0 $HWNDPARENT 2
  EnableWindow $0 0

  nsDialogs::Show
FunctionEnd

LangString CJ_UN_FINISH_TIP ${LANG_SIMPCHINESE} "感谢使用 Code Judge，欢迎在有需要时重新安装。"
LangString CJ_UN_FINISH_TIP ${LANG_ENGLISH} "Thank you for using Code Judge. You can reinstall it whenever needed."

; ---------------- 欢迎页文案 ----------------
LangString CJ_WELCOME_SUBTITLE ${LANG_SIMPCHINESE} "安装向导将引导您完成安装，全程约需一分钟"
LangString CJ_WELCOME_LEAD ${LANG_SIMPCHINESE} "欢迎使用 Code Judge 桌面客户端安装向导"
LangString CJ_WELCOME_PARA ${LANG_SIMPCHINESE} "本向导将把 Code Judge 桌面客户端安装到您的计算机。开始之前，请先了解以下信息："
LangString CJ_WELCOME_GROUP ${LANG_SIMPCHINESE} "安装前请确认"
LangString CJ_WELCOME_B1 ${LANG_SIMPCHINESE} "• 本程序是局域网判题平台的桌面连接器、设备配对工具与离线学习工作台。"
LangString CJ_WELCOME_B2 ${LANG_SIMPCHINESE} "• 默认仅安装到当前用户目录（%LOCALAPPDATA%\Code Judge），无需管理员权限。"
LangString CJ_WELCOME_B3 ${LANG_SIMPCHINESE} "• 不会修改系统服务、防火墙、hosts、环境变量或驱动程序。"
LangString CJ_WELCOME_B4 ${LANG_SIMPCHINESE} "• 安装包内置 WebView2 离线运行时，离线环境也可完成安装。"
LangString CJ_WELCOME_STEPS ${LANG_SIMPCHINESE} "安装步骤：许可协议 → 环境检查 → 安装位置 → 开始菜单 → 安装选项 → 确认安装 → 完成"
LangString CJ_WELCOME_HINT ${LANG_SIMPCHINESE} "点击「下一步」继续，点击「取消」退出安装。"

LangString CJ_WELCOME_SUBTITLE ${LANG_ENGLISH} "The setup wizard will guide you through the installation in about a minute"
LangString CJ_WELCOME_LEAD ${LANG_ENGLISH} "Welcome to the Code Judge Desktop setup wizard"
LangString CJ_WELCOME_PARA ${LANG_ENGLISH} "This wizard will install Code Judge Desktop on your computer. Please review the following before you continue:"
LangString CJ_WELCOME_GROUP ${LANG_ENGLISH} "Before you continue"
LangString CJ_WELCOME_B1 ${LANG_ENGLISH} "• Desktop connector, device pairing and offline workbench for the Code Judge LAN platform."
LangString CJ_WELCOME_B2 ${LANG_ENGLISH} "• Installs per-user under %LOCALAPPDATA%\Code Judge; no administrator rights required."
LangString CJ_WELCOME_B3 ${LANG_ENGLISH} "• Leaves system services, firewall rules, hosts, environment variables and drivers untouched."
LangString CJ_WELCOME_B4 ${LANG_ENGLISH} "• The bundled WebView2 offline runtime lets setup complete even without internet access."
LangString CJ_WELCOME_STEPS ${LANG_ENGLISH} "Steps: License → Environment check → Install location → Start menu → Options → Confirm → Finish"
LangString CJ_WELCOME_HINT ${LANG_ENGLISH} "Click Next to continue, or Cancel to exit setup."

; ---------------- 完成页文案补充 ----------------
LangString CJ_FINISH_SUBTITLE ${LANG_SIMPCHINESE} "安装已成功完成，可以立即开始使用"
LangString CJ_FINISH_HEAD ${LANG_SIMPCHINESE} "Code Judge 桌面客户端已成功安装到您的计算机。"
LangString CJ_FINISH_INFO_GROUP ${LANG_SIMPCHINESE} "安装信息"
LangString CJ_FINISH_DIR ${LANG_SIMPCHINESE} "安装目录："
LangString CJ_FINISH_UNINSTALL ${LANG_SIMPCHINESE} "校验说明、许可协议与安装日志位于安装目录；$\r$\n卸载可在 Windows「设置 → 应用」或开始菜单中执行。"
LangString CJ_FINISH_SUBTITLE ${LANG_ENGLISH} "Installation completed successfully — you can start using it now"
LangString CJ_FINISH_HEAD ${LANG_ENGLISH} "Code Judge Desktop has been installed successfully."
LangString CJ_FINISH_INFO_GROUP ${LANG_ENGLISH} "Installation details"
LangString CJ_FINISH_DIR ${LANG_ENGLISH} "Install location: "
LangString CJ_FINISH_UNINSTALL ${LANG_ENGLISH} "Verification notes, license and install log are in the install folder.$\r$\nUninstall from Windows Settings → Apps or the Start menu."

; ---------------- 卸载确认页文案 ----------------
LangString CJ_UN_CONFIRM_TITLE ${LANG_SIMPCHINESE} "确认卸载"
LangString CJ_UN_CONFIRM_SUBTITLE ${LANG_SIMPCHINESE} "卸载前请核对以下信息"
LangString CJ_UN_CONFIRM_LEAD ${LANG_SIMPCHINESE} "即将卸载 Code Judge 桌面客户端 v"
LangString CJ_UN_CONFIRM_LEAD_SUFFIX ${LANG_SIMPCHINESE} "。"
LangString CJ_UN_CONFIRM_GROUP ${LANG_SIMPCHINESE} "应用数据与服务器档案"
LangString CJ_UN_CONFIRM_DELETE ${LANG_SIMPCHINESE} "同时删除应用数据与服务器档案（默认保留）"
LangString CJ_UN_CONFIRM_DATA_HINT ${LANG_SIMPCHINESE} "应用数据位于 %APPDATA%\com.codejudge.desktop 与 %LOCALAPPDATA%\com.codejudge.desktop，$\r$\n包含服务器档案、登录状态、网页缓存与偏好设置。"
LangString CJ_UN_CONFIRM_HINT ${LANG_SIMPCHINESE} "点击「取消」可返回上一步；卸载完成后将显示结果摘要。"
LangString CJ_UN_CONFIRM_BUTTON ${LANG_SIMPCHINESE} "卸载"
LangString CJ_UN_CONFIRM_TITLE ${LANG_ENGLISH} "Confirm Uninstall"
LangString CJ_UN_CONFIRM_SUBTITLE ${LANG_ENGLISH} "Please review the following before uninstalling"
LangString CJ_UN_CONFIRM_LEAD ${LANG_ENGLISH} "Code Judge Desktop v"
LangString CJ_UN_CONFIRM_LEAD_SUFFIX ${LANG_ENGLISH} " is about to be removed from your computer."
LangString CJ_UN_CONFIRM_GROUP ${LANG_ENGLISH} "Application data and server profiles"
LangString CJ_UN_CONFIRM_DELETE ${LANG_ENGLISH} "Also remove app data and server profiles (kept by default)"
LangString CJ_UN_CONFIRM_DATA_HINT ${LANG_ENGLISH} "App data is stored in %APPDATA%\com.codejudge.desktop and %LOCALAPPDATA%\com.codejudge.desktop$\r$\n(server profiles, sign-in state, web cache and preferences)."
LangString CJ_UN_CONFIRM_HINT ${LANG_ENGLISH} "Click Cancel to go back. A summary is shown when the uninstall completes."
LangString CJ_UN_CONFIRM_BUTTON ${LANG_ENGLISH} "Uninstall"

; ---------------- 欢迎页（全幅） ----------------
Function CjWelcomePage
  ${If} $PassiveMode = 1
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(CJ_WELCOME_TITLE)" "$(CJ_WELCOME_SUBTITLE)"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0u 0u 100% 14u "$(CJ_WELCOME_LEAD)"
  Pop $0
  ${NSD_CreateLabel} 0u 16u 100% 24u "$(CJ_WELCOME_PARA)"
  Pop $0
  ${NSD_CreateGroupBox} 0u 44u 100% 94u "$(CJ_WELCOME_GROUP)"
  Pop $0
  ${NSD_CreateLabel} 10u 62u 380u 17u "$(CJ_WELCOME_B1)"
  Pop $0
  ${NSD_CreateLabel} 10u 80u 380u 17u "$(CJ_WELCOME_B2)"
  Pop $0
  ${NSD_CreateLabel} 10u 98u 380u 17u "$(CJ_WELCOME_B3)"
  Pop $0
  ${NSD_CreateLabel} 10u 116u 380u 17u "$(CJ_WELCOME_B4)"
  Pop $0
  ${NSD_CreateLabel} 0u 144u 100% 22u "$(CJ_WELCOME_STEPS)"
  Pop $0
  ${NSD_CreateLabel} 0u 168u 100% 12u "$(CJ_WELCOME_HINT)"
  Pop $0
  nsDialogs::Show
FunctionEnd

; ---------------- 完成页（全幅） ----------------
Function CjFinishLinkClick
  ExecShell "open" "$INSTDIR\CodeJudge-VERIFY.txt"
FunctionEnd

Function CjFinishPage
  ${If} $PassiveMode = 1
  ${OrIf} ${Silent}
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(CJ_FINISH_TITLE)" "$(CJ_FINISH_SUBTITLE)"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0u 0u 100% 14u "$(CJ_FINISH_HEAD)"
  Pop $0
  ${NSD_CreateLabel} 0u 16u 100% 60u "$(CJ_FINISH_TEXT)"
  Pop $0
  ${NSD_CreateCheckbox} 0u 80u 100% 14u "$(CJ_FINISH_RUN)"
  Pop $CjFinishRun
  ${NSD_Check} $CjFinishRun
  ${NSD_CreateLink} 0u 100u 100% 12u "$(CJ_FINISH_LINK)"
  Pop $0
  ${NSD_OnClick} $0 CjFinishLinkClick
  ${NSD_CreateGroupBox} 0u 118u 100% 64u "$(CJ_FINISH_INFO_GROUP)"
  Pop $0
  StrCpy $R0 "$(CJ_FINISH_DIR)$INSTDIR$\r$\n$(CJ_FINISH_UNINSTALL)"
  ${NSD_CreateLabel} 10u 136u 380u 42u "$R0"
  Pop $0
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$(CJ_FINISH_CLOSE)"
  GetDlgItem $0 $HWNDPARENT 2
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 3
  ShowWindow $0 ${SW_HIDE}
  nsDialogs::Show
FunctionEnd

Function CjFinishLeave
  ${NSD_GetState} $CjFinishRun $0
  ${If} $0 == ${BST_CHECKED}
    Call RunMainBinary
  ${EndIf}
FunctionEnd

; ---------------- 卸载确认页（全幅） ----------------
Function un.CjUninstallConfirmPage
  ${If} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
  ${OrIf} ${Silent}
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(CJ_UN_CONFIRM_TITLE)" "$(CJ_UN_CONFIRM_SUBTITLE)"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ReadRegStr $R1 HKCU "${UNINSTKEY}" "DisplayVersion"
  ${If} $R1 == ""
    ReadRegStr $R1 SHCTX "${UNINSTKEY}" "DisplayVersion"
  ${EndIf}
  ${If} $R1 == ""
    StrCpy $R1 "?"
  ${EndIf}
  StrCpy $R2 "$(CJ_UN_CONFIRM_LEAD)$R1$(CJ_UN_CONFIRM_LEAD_SUFFIX)"
  ${NSD_CreateLabel} 0u 0u 100% 26u "$R2"
  Pop $0
  ${NSD_CreateLabel} 0u 28u 100% 38u "$(CJ_UN_SUMMARY_NOTE)"
  Pop $0
  ${NSD_CreateGroupBox} 0u 72u 100% 82u "$(CJ_UN_CONFIRM_GROUP)"
  Pop $0
  ${NSD_CreateCheckbox} 10u 90u 380u 14u "$(CJ_UN_CONFIRM_DELETE)"
  Pop $CjUnDeleteData
  ${If} $DeleteAppDataCheckboxState = 1
    ${NSD_Check} $CjUnDeleteData
  ${EndIf}
  ${NSD_CreateLabel} 10u 110u 380u 38u "$(CJ_UN_CONFIRM_DATA_HINT)"
  Pop $0
  ${NSD_CreateLabel} 0u 160u 100% 20u "$(CJ_UN_CONFIRM_HINT)"
  Pop $0
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$(CJ_UN_CONFIRM_BUTTON)"
  nsDialogs::Show
FunctionEnd

Function un.CjUninstallConfirmLeave
  ${NSD_GetState} $CjUnDeleteData $DeleteAppDataCheckboxState
FunctionEnd
