/**
 * 客户端资源本地化与内置回归（桌面 / Android / 鸿蒙 / 安装包 / 站点静态资源）。
 *
 * 覆盖：
 *   · Pyodide 运行时已内置到 public/vendor/pyodide/0.28.3，配置与 worker 不再引用外网 CDN
 *   · 离线工作台单文件经典脚本包已同步到桌面、Android assets、鸿蒙 rawfile（--check 一致）
 *   · 桌面端 v0.4：离线工作台窗口与入口、内置 CA 导出、NSIS 离线 WebView2 安装器、能力清单
 *   · Android：strings.xml 三语言键一致、无硬编码中文、localeConfig、离线工作台入口、依赖与离线资源内置
 *   · 鸿蒙：资源文件三语言键一致、Index.ets 全部使用资源键、离线工作台 rawfile、构建脚本同步资源
 *   · 服务端：固定版本 Pyodide 静态资源长期强缓存，wasm 支持 gzip
 * 用法：node tools/check-client-bundles.js
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDownloadHandler, parsePairCode } from '../server/client-download.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = rel => readFileSync(join(ROOT, rel), 'utf8');
const readBuf = rel => readFileSync(join(ROOT, rel));
const size = rel => statSync(join(ROOT, rel)).size;
let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) {
    console.error(`  ✗ ${name}${detail ? ' — ' + detail : ''}`);
    throw new Error('检查失败：' + name);
  }
  passed++;
  console.log(`  ✓ ${name}`);
}

/* ---------------- 1. Pyodide 本地化 ---------------- */
const pyDir = 'public/vendor/pyodide/0.28.3/';
for (const file of ['pyodide.js', 'pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) {
  check(`Pyodide 核心文件已内置：${file}`, existsSync(join(ROOT, pyDir + file)) && size(pyDir + file) > 1024);
}
const pyPkg = JSON.parse(read(pyDir + 'package.json'));
check('Pyodide 版本与加载器一致（0.28.3）', pyPkg.version === '0.28.3');
const configJs = read('public/js/config.js');
const workerJs = read('public/worker/pyodide-worker.js');
const runnerJs = read('public/js/runner.js');
check('config.js 使用本地 Pyodide 路径且无 CDN 地址',
  configJs.includes("../vendor/pyodide/0.28.3/") && !configJs.includes('cdn.jsdelivr.net'));
check('pyodide-worker.js 同源加载本地运行时且无 CDN 地址',
  workerJs.includes("new URL('../vendor/pyodide/0.28.3/', self.location.href)") && !workerJs.includes('cdn.jsdelivr.net'));
check('runner.js 不再引用或提示外部 Pyodide CDN',
  !runnerJs.includes('cdn.jsdelivr.net') && !runnerJs.includes('PYODIDE_CDN') && runnerJs.includes('public/vendor/pyodide/0.28.3/'));

/* ---------------- 2. 三端内置离线工作台 ---------------- */
let checkOutput = '';
let checkOk = true;
try {
  checkOutput = execFileSync(process.execPath, ['tools/build-client-bundles.mjs', '--check'], { cwd: ROOT, encoding: 'utf8' });
} catch (error) { checkOk = false; checkOutput = String(error.stdout || '') + String(error.stderr || ''); }
check('三端内置离线工作台与源码一致（--check 通过）', checkOk && checkOutput.includes('PASS'), checkOutput.trim());

const targets = [
  'desktop/ui/offline',
  'mobile/android/app/src/main/assets/offline',
  'mobile/harmony/entry/src/main/resources/rawfile/offline',
];
for (const target of targets) {
  for (const rel of ['index.html', 'js/offline-bundle.js', 'css/pwa.css', 'favicon.svg', 'icons/icon-192.png']) {
    check(`${target} 内置 ${rel}`, existsSync(join(ROOT, target, rel)) && size(`${target}/${rel}`) > 200);
  }
  const html = read(`${target}/index.html`);
  check(`${target} 使用经典单文件脚本且不含根路径引用`,
    html.includes('<script src="js/offline-bundle.js"></script>')
    && !html.includes('type="module"')
    && !/(?:src|href)="\/(?!\/)/.test(html));
  const bundle = read(`${target}/js/offline-bundle.js`);
  check(`${target} 脚本包包含离线工作台核心模块`,
    bundle.length > 50000 && bundle.includes('offline:sync-before') && bundle.includes('offlineDraftList'));
}

/* ---------------- 3. 桌面端 ---------------- */
const tauri = JSON.parse(read('desktop/tauri.conf.json'));
check('桌面端版本 0.10.16', tauri.version === '0.10.16' && read('desktop/Cargo.toml').includes('version = "0.10.16"'));
check('首屏主题与根背景在样式表前生效（避免白屏闪烁）', (() => {
  const indexHtml = read('public/index.html');
  const adminHtml = read('public/admin.html');
  const offlineHtml = read('public/offline.html');
  const baseCss = read('public/css/base.css');
  const firstCss = html => html.indexOf('<link rel="stylesheet"');
  const themeAt = html => html.indexOf("localStorage.getItem('pyexam_theme')");
  return themeAt(indexHtml) > 0 && themeAt(indexHtml) < firstCss(indexHtml)
    && indexHtml.includes('html[data-theme="dark"] { background: #0a1018; }')
    && themeAt(adminHtml) > 0 && themeAt(adminHtml) < firstCss(adminHtml)
    && adminHtml.includes('html[data-theme="dark"] { background: #0a1018; }')
    && offlineHtml.includes('html { background: #0b1220; }')
    && baseCss.includes('html { -webkit-text-size-adjust: 100%; background: var(--bg-page); }');
})());
check('桌面窗口统一深色底，平台/离线窗口创建前先铺底（避免进入平台白屏闪帧）',
  tauri.app?.windows?.[0]?.backgroundColor === '#0a1018'
  && read('desktop/src/main.rs').includes('const PAGE_BG: Color = Color(10, 16, 24, 255)')
  && (read('desktop/src/main.rs').match(/\.background_color\(PAGE_BG\)/g) || []).length >= 2
  && read('desktop/src/main.rs').includes('use tauri::utils::config::Color'));
check('启动器与平台窗口均等首屏就绪后再显示（避免启动器/切换阶段露出白屏）',
  tauri.app?.windows?.[0]?.visible === false
  && read('desktop/src/main.rs').includes('static MAIN_READY: AtomicBool')
  && read('desktop/src/main.rs').includes('fn ui_ready')
  && read('desktop/src/main.rs').includes('.visible(false)')
  && read('desktop/src/main.rs').includes('PageLoadEvent::Finished')
  && read('desktop/ui/app.js').includes("invoke('ui_ready')")
  && read('desktop/ui/index.html').includes('html, body { margin: 0; background: #0b1220; }')
  && read('desktop/ui/style.css').includes('html { background: var(--bg);'));
check('桌面主窗口默认全屏启动', tauri.app?.windows?.[0]?.fullscreen === true);
{
  const footHtml = read('desktop/ui/index.html');
  const footCss = read('desktop/ui/style.css');
  const footJs = read('desktop/ui/app.js');
  check('启动器页脚仅保留右对齐的规范完整版权声明',
    /<footer class="foot">\s*<span class="foot-copy">Copyright © 2027 Zircon81\. All rights reserved\.<\/span>\s*<\/footer>/.test(footHtml)
    && !footHtml.includes('id="version"') && !footHtml.includes('默认全屏启动 · F11')
    && footCss.includes('.foot {') && footCss.includes('justify-content: flex-end')
    && footCss.includes('.foot-copy {')
    && !footJs.includes("$('version')"));
}
check('NSIS 安装器禁止降级覆盖（allowDowngrades=false）', tauri.bundle?.windows?.allowDowngrades === false);
check('桌面程序与安装器使用发布者证书自动签名（signCommand + signtool）',
  tauri.bundle?.windows?.signCommand?.args?.includes('sign.ps1')
  && read('desktop/sign.ps1').includes('New-SelfSignedCertificate')
  && read('desktop/sign.ps1').includes('signtool')
  && read('desktop/sign.ps1').includes('certutil.exe')
  && existsSync(join(ROOT, 'desktop/certs/CodeJudge-Publisher.cer'))
  && readBuf('desktop/certs/CodeJudge-Publisher.cer')[0] === 0x30);
check('NSIS 安装器提供语言选择（简体中文 / English）',
  tauri.bundle?.windows?.nsis?.displayLanguageSelector === true);
check('NSIS 安装器内置 WebView2 离线运行时（offlineInstaller）',
  tauri.bundle?.windows?.webviewInstallMode?.type === 'offlineInstaller');
const hooksRel = tauri.bundle?.windows?.nsis?.installerHooks;
const hooksText = hooksRel && existsSync(join(ROOT, 'desktop', hooksRel)) ? read('desktop/' + hooksRel) : '';
check('NSIS 安装钩子保护自定义目录、附带发布者证书与校验说明并清理 WebView2 临时文件',
  hooksRel === 'nsis/hooks.nsh'
  && ['NSIS_HOOK_PREINSTALL', 'NSIS_HOOK_POSTINSTALL', 'NSIS_HOOK_POSTUNINSTALL'].every(name => hooksText.includes(name))
  && hooksText.includes('CodeJudge-Publisher.cer') && hooksText.includes('CodeJudge-VERIFY.txt')
  && hooksText.includes('VERIFY.txt')
  && hooksText.includes('Call CjValidateInstallDir')
  && hooksText.includes('CJ_DIR_CONFLICT_PREFIX')
  && hooksText.includes('MicrosoftEdgeWebView2RuntimeInstaller.exe')
  && hooksText.includes('NSIS_HOOK_PREUNINSTALL') && hooksText.includes('LICENSE.txt')
  && existsSync(join(ROOT, 'desktop/nsis/VERIFY.txt')) && read('desktop/nsis/VERIFY.txt').includes('certutil -user -addstore'));
check('NSIS 安装向导采用自定义模板与品牌位图，包含许可协议、环境检查、安装选项、摘要与卸载向导页',
  tauri.bundle?.windows?.nsis?.template === 'nsis/installer.nsi'
  && ['headerImage', 'sidebarImage', 'uninstallerHeaderImage'].every(k => String(tauri.bundle?.windows?.nsis?.[k] || '').startsWith('nsis/'))
  && tauri.bundle?.licenseFile === 'nsis/LICENSE.txt'
  && existsSync(join(ROOT, 'desktop/nsis/installer.nsi'))
  && existsSync(join(ROOT, 'desktop/nsis/custom-pages.nsh'))
  && existsSync(join(ROOT, 'desktop/nsis/LICENSE.txt'))
  && existsSync(join(ROOT, 'desktop/nsis/header.bmp')) && readBuf('desktop/nsis/header.bmp').subarray(0, 2).toString() === 'BM'
  && existsSync(join(ROOT, 'desktop/nsis/sidebar.bmp')) && readBuf('desktop/nsis/sidebar.bmp').subarray(0, 2).toString() === 'BM'
  && read('desktop/nsis/installer.nsi').includes('Page custom CjOptionsPage CjOptionsLeave')
  && read('desktop/nsis/installer.nsi').includes('Page custom CjPreflightPage')
  && read('desktop/nsis/installer.nsi').includes('Page custom CjSummaryPage')
  && read('desktop/nsis/installer.nsi').includes('Page custom CjLicensePage')
  && !read('desktop/nsis/installer.nsi').includes('MUI_PAGE_LICENSE')
  && read('desktop/nsis/installer.nsi').includes('license-pages.nsh')
  && read('desktop/nsis/installer.nsi').includes('Page custom CjFinishPage CjFinishLeave')
  && read('desktop/nsis/custom-pages.nsh').includes('CJ_FINISH_LINK')
  && read('desktop/nsis/installer.nsi').includes('CodeJudge-Install.log')
  && read('desktop/nsis/custom-pages.nsh').includes('CJ_OPTIONS_TITLE')
  && read('desktop/nsis/custom-pages.nsh').includes('CjPreflightPage')
  && read('desktop/nsis/custom-pages.nsh').includes('CJ_PREFLIGHT_WV_MISSING')
  && read('desktop/nsis/custom-pages.nsh').includes('${LANG_ENGLISH}')
  && read('desktop/nsis/custom-pages.nsh').includes('CjSummaryPage')
  && read('desktop/nsis/installer.nsi').includes('UninstPage custom un.CjUninstallSummaryPage')
  && read('desktop/nsis/installer.nsi').includes('UninstPage custom un.CjUninstallFinishPage')
  && read('desktop/nsis/installer.nsi').includes('CjOfflineShortcut')
  && read('desktop/nsis/installer.nsi').includes('"--offline"')
  && read('desktop/nsis/installer.nsi').includes('/CJ_AUTOSTART')
  && read('desktop/nsis/installer.nsi').includes('/CJ_NODESKTOP')
  && read('desktop/nsis/installer.nsi').includes('CJ_OFFLINE_SHORTCUT_DESC')
  && read('desktop/nsis/custom-pages.nsh').includes('CJ_OPT_STARTMENU')
  && read('desktop/nsis/custom-pages.nsh').includes('CJ_OPT_OFFLINE')
  && read('desktop/nsis/custom-pages.nsh').includes('un.CjUninstallSummaryPage')
  && read('desktop/nsis/custom-pages.nsh').includes('un.CjUninstallFinishPage'));
const headerBmp = readBuf('desktop/nsis/header.bmp');
const sidebarBmp = readBuf('desktop/nsis/sidebar.bmp');
const licensePages = read('desktop/nsis/license-pages.nsh');
check('安装器位图为 4x 高 DPI 高清版本，许可协议为按语言分页的只读静态文本',
  headerBmp.readInt32LE(18) >= 600 && headerBmp.readInt32LE(22) >= 228
  && sidebarBmp.readInt32LE(18) >= 656 && sidebarBmp.readInt32LE(22) >= 1256
  && read('desktop/nsis/make-assets.ps1').includes('$scale = 4')
  && read('desktop/nsis/make-assets.ps1').includes('tauri.conf.json')
  && existsSync(join(ROOT, 'desktop/nsis/LICENSE.zh-CN.txt')) && existsSync(join(ROOT, 'desktop/nsis/LICENSE.en.txt'))
  && existsSync(join(ROOT, 'desktop/nsis/make-license-pages.mjs'))
  && licensePages.includes('!define CJ_LICENSE_PAGES_ZH') && licensePages.includes('!define CJ_LICENSE_PAGES_EN')
  && licensePages.includes('LangString CJ_LICENSE_ZH_1') && licensePages.includes('LangString CJ_LICENSE_EN_1')
  && licensePages.includes('Function CjLicenseSetText')
  && read('desktop/nsis/custom-pages.nsh').includes('Function CjLicensePage')
  && read('desktop/nsis/custom-pages.nsh').includes('Function CjLicenseRefresh')
  && read('desktop/nsis/custom-pages.nsh').includes('${NSD_CreateLabel} 0u 16u 100% 11u ""')
  && read('desktop/nsis/make-license-pages.mjs').includes('const LINES_PER_PAGE = 12;')
  && read('desktop/nsis/custom-pages.nsh').includes('CJ_LICENSE_PREV')
  && !read('desktop/nsis/custom-pages.nsh').includes('NSD_CreateRichEdit')
  && !read('desktop/nsis/custom-pages.nsh').includes('CJ_FINISH_PGDN')
  && read('desktop/nsis/VERIFY.txt').includes('4 倍分辨率')
  && !read('desktop/nsis/VERIFY.txt').includes('MUI_INNERTEXT_LICENSE_TOP'));

/* ---------------- 许可协议与向导文案排版（修复不恰当换行） ---------------- */
const licenseLayout = await import('../desktop/nsis/make-license-pages.mjs');
const layoutSource = text => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  .replace(/^适用版本 Version：.*$/m, '适用版本 Version：0.0.0')
  .replace(/^Version: .*$/m, 'Version: 0.0.0');
const zhLayoutPages = licenseLayout.paginate(layoutSource(read('desktop/nsis/LICENSE.zh-CN.txt')));
const enLayoutPages = licenseLayout.paginate(layoutSource(read('desktop/nsis/LICENSE.en.txt')));
const licenseWrapIssues = (pages, zh) => {
  const closing = '，。；：、）】》」』”’！？,.;:)]}';
  const opening = '（【《「『“‘([{';
  const issues = [];
  pages.forEach((page, index) => {
    const lines = page.split('\n');
    if (lines.length > licenseLayout.LINES_PER_PAGE) issues.push('p' + (index + 1) + ' lines=' + lines.length);
    for (const line of lines) {
      if (licenseLayout.textWidth(line) > licenseLayout.MAX_UNITS) issues.push('p' + (index + 1) + ' wide=' + line.slice(0, 20));
    }
    for (let i = 0; i + 1 < lines.length; i += 1) {
      const a = lines[i];
      const b = lines[i + 1];
      if (!a || !b) continue;
      if (closing.includes(b[0])) issues.push('p' + (index + 1) + ' punct-start ' + b.slice(0, 12));
      if (opening.includes(a[a.length - 1])) issues.push('p' + (index + 1) + ' punct-end ' + a.slice(-12));
      if (!zh) continue;
      for (const word of licenseLayout.ZH_DICT) {
        if (word.length < 2) continue;
        for (let k = 1; k < word.length; k += 1) {
          if (a.endsWith(word.slice(0, k)) && b.startsWith(word.slice(k))) {
            issues.push('p' + (index + 1) + ' split ' + word + ' @ ' + a.slice(-8) + ' | ' + b.slice(0, 8));
          }
        }
      }
    }
  });
  return issues;
};
const layoutIssues = [
  ...licenseWrapIssues(zhLayoutPages, true),
  ...licenseWrapIssues(enLayoutPages, false),
];
check('许可协议分页无越界行、无标点行首/行尾、中文词语不被断行拆开（zh5/en5）',
  layoutIssues.length === 0 && zhLayoutPages.length === 5 && enLayoutPages.length === 5
  && licensePages.includes('!define CJ_LICENSE_PAGES_ZH 5') && licensePages.includes('!define CJ_LICENSE_PAGES_EN 5')
  && read('desktop/nsis/LICENSE.zh-CN.txt').includes('运行时才启用'),
  layoutIssues.slice(0, 3).join('; '));
check('许可协议页按独立行标签排版：12 行槽位、12u 行距、空槽位段距且不超出内页可视区', (() => {
  const pages = read('desktop/nsis/custom-pages.nsh');
  const rowsOk = Array.from({ length: 12 }, (_, i) =>
    pages.includes('  ${NSD_CreateLabel} 0u ' + (16 + i * 12) + 'u 100% 11u ""')
    && pages.includes('  Pop $CjLicLine' + (i + 1))).every(Boolean);
  return rowsOk
    && pages.includes('${NSD_CreateButton} 0u 163u 77u 18u')
    && pages.includes('${NSD_CreateLabel} 169u 166u 198u 14u ""')
    && !pages.includes('CjLicenseLabel') && !pages.includes('CJ_LICENSE_HINT')
    && pages.includes('请逐页阅读全文；读完最后一页后「下一步」可用。')
    && pages.includes('Next is enabled on the last page.')
    && licensePages.includes('Var CjLicLine12') && licensePages.includes('LangString CJ_LICENSE_ZH_1_12')
    && licensePages.includes('LangString CJ_LICENSE_EN_5_12')
    && licensePages.includes('${NSD_SetText} $CjLicLine12 "$(CJ_LICENSE_EN_5_12)"');
})());
check('安装目录冲突在目录页提前校验：识别既有安装/忽略系统元数据、支持一键恢复默认位置，摘要页与安装钩子兜底', (() => {
  const pages = read('desktop/nsis/custom-pages.nsh');
  const nsi = read('desktop/nsis/installer.nsi');
  const hooks = read('desktop/nsis/hooks.nsh');
  return nsi.includes('!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CjDirectoryLeave')
    && nsi.includes('Page custom CjSummaryPage CjSummaryLeave')
    && ['CjValidateInstallDir', 'CjDirectoryLeave', 'CjSummaryLeave'].every(name => pages.includes('Function ' + name))
    && pages.includes('FindFirst $0 $1 "$INSTDIR\\*.*"')
    && pages.includes('"InstallLocation"') && pages.includes('"UninstallString"')
    && pages.includes('IfFileExists "$INSTDIR\\uninstall.exe"') && pages.includes('IfFileExists "$INSTDIR\\code-judge-desktop.exe"')
    && pages.includes('"desktop.ini"') && pages.includes('"thumbs.db"')
    && pages.includes('CJ_DIR_CONFLICT_ASK') && pages.includes('CJ_DIR_CONFLICT_STAY')
    && pages.includes('MessageBox MB_ICONEXCLAMATION|MB_YESNO') && pages.includes('StrCpy $INSTDIR "$LOCALAPPDATA\\${PRODUCTNAME}"')
    && pages.includes('SendMessage $0 ${WM_SETTEXT} 0 "STR:$LOCALAPPDATA\\${PRODUCTNAME}"')
    && hooks.includes('Call CjValidateInstallDir') && hooks.includes('Abort');
})());
const customText = read('desktop/nsis/custom-pages.nsh');
const reinstallText = read('desktop/nsis/reinstall.nsh');
const manualWraps = [
  customText.includes('启动程序；$\\r$\\n可在客户端顶部'),
  customText.includes('自动清理；$\\r$\\n默认仅写入当前用户目录'),
  customText.includes('或驱动程序；$\\r$\\n如需放行局域网服务端口'),
  customText.includes('com.codejudge.desktop$\\r$\\n（服务器档案、登录状态'),
  customText.includes('com.codejudge.desktop，$\\r$\\n包含服务器档案'),
  customText.includes('可保留以便后续安装；$\\r$\\n不再需要时'),
  customText.includes('practice records$\\r$\\nwithout connecting'),
  customText.includes('launch the app immediately.$\\r$\\nYou can turn it off'),
  customText.includes('publisher certificate,$\\r$\\nverification notes'),
  customText.includes('when WebView2 is missing,$\\r$\\nthen cleaned up'),
  customText.includes('HarmonyOS$\\r$\\n  client and pair automatically;'),
  customText.includes('Open Publisher Signature and Trust Center')
    && !customText.includes('Publisher Signature & Trust Center'),
  customText.includes('install folder.$\\r$\\nUninstall from Windows'),
  customText.includes('com.codejudge.desktop$\\r$\\n(server profiles, sign-in state, web cache, preferences;'),
  customText.includes('shortcuts,$\\r$\\nstartup entry'),
  customText.includes('keep it for$\\r$\\nfuture installs'),
  customText.includes('com.codejudge.desktop$\\r$\\n(server profiles, sign-in state, web cache and preferences).'),
  customText.includes('离线运行时部署$\\r$\\n（约 127 MB'),
  customText.includes('(~127 MB) will be$\\r$\\ndeployed automatically'),
  customText.includes('drivers.$\\r$\\nSee the verification notes'),
  customText.includes('device pairing and offline workbench for the Code Judge LAN platform.'),
  reinstallText.includes('现有快捷方式；$\\r$\\n如需卸载旧版本')
    && reinstallText.includes('原卸载程序。$\\r$\\n完成后将继续'),
  reinstallText.includes('reinstalling.$\\r$\\nTo uninstall the old version')
    && reinstallText.includes('with the$\\r$\\ninstall location'),
];
check('向导文案使用显式断行，自动换行不再拆开词语、留下孤字或吞掉 & 字符',
  manualWraps.every(Boolean));
check('安装环境检查页按 CurrentBuild ≥ 22000 将 ProductName 的 Windows 10 修正为 Windows 11',
  (() => {
    const pages = read('desktop/nsis/custom-pages.nsh');
    return pages.includes('${StrRep}') && pages.includes('IntOp $0 $R1 + 0')
      && pages.includes('${If} $0 >= 22000') && pages.includes('"Windows 10" "Windows 11"')
      && read('desktop/src/autostart.rs').includes('v >= 22000');
  })());
check('reinstall.nsh 在 MUI_LANGUAGE 之后包含，维护页中英文案与语言正确绑定',
  read('desktop/nsis/installer.nsi').indexOf('\\nsis\\reinstall.nsh"')
    > read('desktop/nsis/installer.nsi').indexOf('MUI_RESERVEFILE_LANGDLL'));

check('自定义安装/卸载向导页面全部控件位于 412 x 198 DLU 放大内页可视区域内（不被裁切）',
  (() => {
    const source = read('desktop/nsis/custom-pages.nsh');
    let maxBottom = 0;
    let maxRight = 0;
    for (const match of source.matchAll(/\$\{NSD_Create\w+\}\s+(\d+)u?\s+(\d+)u?\s+(100%|\d+)u?\s+(\d+)u?/g)) {
      const x = Number(match[1]);
      const y = Number(match[2]);
      const width = match[3] === '100%' ? null : Number(match[3]);
      const height = Number(match[4]);
      maxBottom = Math.max(maxBottom, y + height);
      if (width !== null) maxRight = Math.max(maxRight, x + width);
    }
    return maxBottom > 0 && maxBottom <= 186 && maxRight <= 396;
  })());
check('安装向导使用放大版 Modern UI 模板（448 x 300 DLU，内页 412 x 198 DLU）',
  (() => {
    const exePath = 'desktop/nsis/modern_codejudge.exe';
    if (!existsSync(join(ROOT, exePath))) return false;
    const ui = readBuf(exePath);
    let offset = -1;
    for (let i = 0; i <= ui.length - 512; i += 1) {
      if (ui.readUInt32LE(i) === 0xffff0001 && ui.readUInt16LE(i + 16) === 14 && ui.readInt16LE(i + 22) === 448 && ui.readInt16LE(i + 24) === 300) { offset = i; break; }
    }
    if (offset < 0) return false;
    let inner = null;
    let cursor = 26;
    const readWord = rel => ui.readUInt16LE(offset + rel);
    const skipSz = () => {
      const w = readWord(cursor);
      if (w === 0) cursor += 2;
      else if (w === 0xffff) cursor += 4;
      else {
        while (readWord(cursor) !== 0) cursor += 2;
        cursor += 2;
      }
    };
    skipSz(); skipSz(); skipSz();
    cursor += 6; skipSz();
    for (let n = 0; n < 14; n += 1) {
      const x = ui.readInt16LE(offset + cursor + 12);
      const y = ui.readInt16LE(offset + cursor + 14);
      const cx = ui.readInt16LE(offset + cursor + 16);
      const cy = ui.readInt16LE(offset + cursor + 18);
      const id = ui.readUInt32LE(offset + cursor + 20);
      cursor += 24; skipSz(); skipSz();
      cursor += 2 + readWord(cursor);
      if (id === 1018) inner = { x, y, cx, cy };
    }
    return inner && inner.x === 18 && inner.y === 60 && inner.cx === 412 && inner.cy === 198
      && read('desktop/nsis/installer.nsi').includes('!define MUI_UI "${TAURIDIR}\\nsis\\modern_codejudge.exe"')
      && read('desktop/nsis/installer.nsi').includes('!define MUI_UI_HEADERIMAGE "${TAURIDIR}\\nsis\\modern_codejudge.exe"')
      && read('desktop/build.ps1').includes('make-ui.mjs')
      && read('desktop/nsis/make-ui.mjs').includes('dialog 105');
  })());
check('安装向导补齐全幅欢迎/完成/卸载确认页与放大版维护页',
  ['CjWelcomePage', 'CjFinishPage', 'CjFinishLeave', 'un.CjUninstallConfirmPage'].every(name => read('desktop/nsis/custom-pages.nsh').includes('Function ' + name))
  && existsSync(join(ROOT, 'desktop/nsis/reinstall.nsh'))
  && read('desktop/nsis/installer.nsi').includes('!include "${TAURIDIR}\\nsis\\reinstall.nsh"')
  && read('desktop/nsis/reinstall.nsh').includes('CJ_REINSTALL_GROUP')
  && read('desktop/nsis/installer.nsi').includes('Page custom CjWelcomePage')
  && read('desktop/nsis/installer.nsi').includes('Page custom CjFinishPage CjFinishLeave')
  && read('desktop/nsis/installer.nsi').includes('UninstPage custom un.CjUninstallConfirmPage un.CjUninstallConfirmLeave')
  && read('desktop/nsis/installer.nsi').includes('!define MUI_UI "${TAURIDIR}\\nsis\\modern_codejudge.exe"')
  && read('desktop/nsis/installer.nsi').includes('ShowInstDetails show')
  && !read('desktop/nsis/custom-pages.nsh').includes(' -20u ') && !read('desktop/nsis/custom-pages.nsh').includes(' -8u '));
check('安装器与卸载器统一使用 CodeJudge 图标（多尺寸 ICO）', (() => {
  const ico = readBuf('desktop/icons/icon.ico');
  const count = ico.length >= 6 ? ico.readUInt16LE(4) : 0;
  return ico.readUInt16LE(2) === 1 && count >= 6
    && read('desktop/nsis/installer.nsi').includes('!define MUI_ICON "${TAURIDIR}\\icons\\icon.ico"')
    && read('desktop/nsis/installer.nsi').includes('!define MUI_UNICON "${TAURIDIR}\\icons\\icon.ico"');
})());
const caps = JSON.parse(read('desktop/capabilities/default.json'));
check('Tauri 能力清单覆盖 offline 窗口', caps.windows.includes('offline'));
const deskHtml = read('desktop/ui/index.html');
const deskJs = read('desktop/ui/app.js');
const deskCss = read('desktop/ui/style.css');
const deskMain = read('desktop/src/main.rs');
const deskBuild = read('desktop/build.rs');
const deskTray = read('desktop/src/tray.rs');
const deskAutostart = read('desktop/src/autostart.rs');
const deskChrome = read('desktop/ui/desktop-chrome.js');
const capsRemote = JSON.parse(read('desktop/capabilities/platform-remote.json'));
check('桌面平台/离线窗口注入全屏按钮与 F11 快捷键（页头图标组同样式）',
  ['cj-desktop-fullscreen', '退出全屏', '进入全屏', 'isFullscreen', 'setFullscreen', 'F11', 'getCurrentWindow',
    '.practice-header .hs-meta', 'btn small btn-icon', '.pwa-offline-actions'].every(token => deskChrome.includes(token))
  && !deskChrome.includes('position: fixed') && !deskChrome.includes('border-radius: 999px')
  && (deskMain.match(/initialization_script\(include_str!\("\.\.\/ui\/desktop-chrome\.js"\)\)/g) || []).length >= 2
  && caps.permissions.includes('core:window:allow-is-fullscreen')
  && capsRemote.windows.includes('platform')
  && capsRemote.permissions.includes('core:window:allow-set-fullscreen')
  && capsRemote.permissions.includes('core:window:allow-is-fullscreen')
  && capsRemote.remote && Array.isArray(capsRemote.remote.urls)
  && capsRemote.remote.urls.some(url => url.startsWith('https://code-judge.com')));
check('连接器与平台/离线全屏按钮均为图标按钮并保留无障碍提示',
  deskHtml.includes('icon-only-btn') && deskHtml.includes('id="fullscreenToggle"') && deskJs.includes('function fullscreenIcon')
  && deskChrome.includes('cj-desktop-fs') && deskChrome.includes('aria-label') && !deskChrome.includes('进入全屏</span>')
  && deskHtml.includes('判题平台页头的全屏图标按钮') && deskHtml.includes('F11'));
check('连接器按钮按服务/平台状态智能禁用（启动/重启/停止/一键启动/清理缓存/连接等）',
  deskJs.includes('function setActionState') && deskJs.includes('platformOpen')
  && ['quickStart', 'start', 'restart', 'stop', 'refreshStatus', 'clearWebview', 'connect', 'clearForm'].every(id => deskJs.includes("'" + id + "'"))
  && deskJs.includes('本机服务已在运行') && deskJs.includes('本机服务未启动，无需重启') && deskJs.includes('本机服务未运行，无需停止')
  && deskJs.includes('请先关闭判题平台窗口，保存工作后再停止服务'));
check('桌面 UI 包含离线工作台与 CA 导出入口',
  deskHtml.includes('id="offline"') && deskHtml.includes('id="saveCa"')
  && deskJs.includes("invoke('open_offline')") && deskJs.includes("invoke('save_ca')"));
check('桌面 UI 新增全屏、连通性测试、清空历史与诊断报告入口',
  ['fullscreenToggle', 'probe', 'clearHistory', 'saveDiag'].every(id => deskHtml.includes(`id="${id}"`))
  && ['toggle_fullscreen', 'probe_server', 'save_diagnostics', 'clear_recent'].every(cmd => deskJs.includes(cmd))
  && deskHtml.includes('shortcut-grid') && deskHtml.includes('F11'));
check('桌面 UI 新增服务器档案（搜索/检测全部/导出/别名/置顶）入口',
  ['serverSearch', 'testAll', 'exportServers', 'restart', 'autostartToggle'].every(id => deskHtml.includes(`id="${id}"`))
  && ['rename_server', 'pin_server', 'test_servers', 'export_servers'].every(cmd => deskJs.includes(cmd))
  && deskJs.includes('dblclick') && deskJs.includes("classList.add('is-' + testCaption"));
check('桌面 UI 新增开机自启开关与托盘事件联动',
  deskHtml.includes('开机自启') && deskJs.includes("invoke('set_autostart'")
  && deskJs.includes("invoke('autostart_status'") && deskJs.includes("'autostart-changed'")
  && deskJs.includes("'service-changed'") && deskHtml.includes('Ctrl') && deskHtml.includes('搜索我的服务器'));
check('桌面 UI 支持重启本机服务与诊断系统环境（WebView2 / 操作系统 / 程序路径）',
  deskHtml.includes('id="restart"') && deskJs.includes("invoke('restart_service'")
  && ['webview2', 'windows', 'exe_path', 'autostart', 'launcher'].every(key => deskJs.includes(key))
  && deskAutostart.includes("Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Run")
  && deskAutostart.includes('webview2_version'));
check('桌面全屏宽屏布局为 12 栏自适应网格',
  deskCss.includes('grid-template-columns: repeat(12, minmax(0, 1fr))')
  && deskCss.includes('align-items: stretch') && deskCss.includes('.history-item.is-online'));
check('桌面 Rust 实现并注册离线 / CA / 全屏 / 探测 / 诊断与服务器档案命令',
  ['fn open_offline', 'fn save_ca', 'fn window_state', 'fn toggle_fullscreen', 'fn probe_server', 'fn save_diagnostics', 'fn clear_recent',
    'fn rename_server', 'fn pin_server', 'fn test_servers', 'fn export_servers', 'fn autostart_status', 'fn set_autostart', 'fn restart_service', 'fn probe_health']
    .every(name => deskMain.includes(name))
  && /generate_handler!\[[\s\S]*open_offline[\s\S]*save_ca[\s\S]*window_state[\s\S]*toggle_fullscreen[\s\S]*probe_server[\s\S]*save_diagnostics[\s\S]*clear_recent[\s\S]*\]/.test(deskMain)
  && /generate_handler!\[[\s\S]*restart_service[\s\S]*rename_server[\s\S]*pin_server[\s\S]*test_servers[\s\S]*export_servers[\s\S]*autostart_status[\s\S]*set_autostart[\s\S]*\]/.test(deskMain));
check('桌面托盘支持启动/停止服务、开机自启勾选与焦点窗口全屏切换',
  deskTray.includes('CheckMenuItem') && deskTray.includes('start-service') && deskTray.includes('stop-service')
  && deskTray.includes('sync_autostart') && deskTray.includes('is_focused') && deskTray.includes('set_checked'));
check('桌面支持 --minimized 托盘自启与最近连接 v2 字段（别名/置顶/次数/最近可达/题库数）',
  deskMain.includes('--minimized') && deskMain.includes('minimized') && deskMain.includes('main.hide()')
  && ['name: String', 'pinned: bool', 'count: u32', 'last_ok: u64', 'questions: u32'].every(item => deskMain.includes(item))
  && deskMain.includes('serde(default)'));
check('连接成功后连接器窗口保持打开并支持 Alt+Tab 切换',
  !deskMain.includes('window.hide().map_err')
  && deskMain.includes('fn focus_platform') && deskMain.includes('focus_platform,')
  && deskMain.includes('Code Judge · 判题平台')
  && deskMain.includes('CloseRequested') && deskMain.includes('prevent_close()')
  && deskHtml.includes('id="switchPlatform"') && deskJs.includes("invoke('focus_platform')")
  && deskJs.includes('Alt+Tab') && deskHtml.includes('Alt+Tab'));
check('桌面启动器支持命令行模式、二次启动参数转发与程序目录入口',
  deskMain.includes('struct LaunchArgs') && deskMain.includes('fn parse_launch_args') && deskMain.includes('fn launch_args')
  && deskMain.includes('fn launch_intent') && deskMain.includes('fn handle_second_instance') && deskMain.includes('fn open_install_dir')
  && ['--minimized', '--offline', '--diagnostics', '--connect', '--no-fullscreen'].every(flag => deskMain.includes(flag))
  && deskMain.includes('cli-connect') && deskMain.includes('launch_mode')
  && deskJs.includes("invoke('launch_intent')") && deskJs.includes('function parseConnectArg')
  && deskJs.includes("invoke('open_install_dir')") && deskJs.includes('cli-connect')
  && deskHtml.includes('id="revealInstall"') && deskHtml.includes('--connect') && deskHtml.includes('--offline')
  && /generate_handler!\[[\s\S]*launch_intent[\s\S]*open_install_dir[\s\S]*\]/.test(deskMain));
check('桌面新增发布者签名信任中心、自动连接偏好、清理缓存与关闭平台入口',
  ['signaturePill', 'trustCard', 'trustPublisherBtn', 'savePublisher', 'recheckSignature', 'autoConnect', 'clearWebview', 'closePlatform', 'switchPlatform']
    .every(id => deskHtml.includes(`id="${id}"`))
  && ['signature_status', 'trust_publisher_cert', 'save_publisher_cert', 'get_prefs', 'set_prefs', 'clear_webview_cache', 'disconnect_platform']
    .every(cmd => deskJs.includes(cmd)));
check('桌面 Rust 实现 Authenticode 校验、发布者信任、偏好与缓存清理命令',
  ['fn signature_state', 'fn trust_publisher_cert', 'fn save_publisher_cert', 'fn get_prefs', 'fn set_prefs', 'fn clear_webview_cache', 'fn disconnect_platform', 'fn proxy_info']
    .every(name => deskMain.includes(name))
  && deskMain.includes('WinVerifyTrust') && deskMain.includes('publisher.cer')
  && /generate_handler!\[[\s\S]*get_prefs[\s\S]*set_prefs[\s\S]*signature_status[\s\S]*save_publisher_cert[\s\S]*trust_publisher_cert[\s\S]*clear_webview_cache[\s\S]*disconnect_platform[\s\S]*\]/.test(deskMain));
check('桌面静默自启不自动打开平台窗口，托盘唤起区分打开平台与返回控制台',
  deskMain.includes('SILENT_START') && deskJs.includes('state.config?.silent')
  && deskJs.includes("'tray-open'") && deskJs.includes("'tray-resume'")
  && deskTray.includes('tray-open') && deskTray.includes('close-platform') && deskTray.includes('set_tooltip'));
check('桌面支持导入服务器档案、剪贴板配对码与持久化上次检测结果',
  deskHtml.includes('id="importServers"') && deskHtml.includes('id="serverFile"') && deskHtml.includes('id="pastePair"')
  && deskJs.includes("invoke('import_servers', { data: text })") && deskJs.includes('pastePairFromClipboard') && deskJs.includes('savedTest')
  && deskJs.includes('上次在线') && deskJs.includes('navigator.clipboard')
  && deskMain.includes('fn import_servers') && deskMain.includes('struct ImportResult')
  && /generate_handler!\[[\s\S]*export_servers[\s\S]*import_servers[\s\S]*autostart_status[\s\S]*\]/.test(deskMain)
  && ['latency_ms: u32', 'online: bool', 'last_checked: u64'].every(item => deskMain.includes(item)));
check('桌面托盘显示当前连接与重启本机服务并同步连接状态',
  deskTray.includes('set_connection') && deskTray.includes('restart-service') && deskTray.includes('restart_background')
  && deskTray.includes('尚未连接平台') && deskTray.includes('"status"')
  && deskMain.includes('static CONNECTED') && deskMain.includes('tray::set_connection')
  && deskMain.includes('connected: Option<String>') && deskJs.includes('state.status?.connected'));
check('桌面提供一键构建与发布校验脚本（版本/资源预检→构建→签名→RELEASE.json→快捷方式）',
  existsSync(join(ROOT, 'desktop/build.ps1')) && readBuf('desktop/build.ps1')[0] === 0xEF
  && read('desktop/build.ps1').includes('sign.ps1') && read('desktop/build.ps1').includes('-Finalize')
  && read('desktop/build.ps1').includes('SHA256SUMS.txt') && read('desktop/build.ps1').includes('--no-bundle')
  && read('desktop/build.ps1').includes('RELEASE.json') && read('desktop/build.ps1').includes('Get-ProjectVersion')
  && read('desktop/build.ps1').includes('Assert-Preflight') && read('desktop/build.ps1').includes('-Clean')
  && read('desktop/build.ps1').includes('WScript.Shell') && read('desktop/build.ps1').includes('桌面安装包.lnk')
  && read('desktop/build.ps1').includes('make-license-pages.mjs') && read('desktop/build.ps1').includes('make-assets.ps1')
  && read('desktop/build.ps1').includes('CjLicensePage') && read('desktop/build.ps1').includes('600'));
check('桌面构建脚本内置发布者证书且产物证书有效（DER）',
  deskBuild.includes('CodeJudge-Publisher.cer')
  && existsSync(join(ROOT, 'desktop/ui/publisher.cer')) && size('desktop/ui/publisher.cer') > 64
  && readBuf('desktop/ui/publisher.cer')[0] === 0x30);
check('桌面主窗口、平台窗口与离线窗口均以全屏创建',
  deskMain.includes('.fullscreen(true)') && deskMain.includes('main.set_fullscreen(true)')
  && deskMain.includes('existing.set_fullscreen(true)') && deskTray.includes('toggle_fullscreen'));
check('桌面端单实例使用内置 Windows 实现，无 zbus/zvariant 未维护依赖',
  read('desktop/src/main.rs').includes('mod single_instance;')
  && read('desktop/src/main.rs').includes('single_instance::init')
  && !read('desktop/Cargo.toml').includes('tauri-plugin-single-instance')
  && read('desktop/Cargo.toml').includes('Win32_System_DataExchange')
  && read('desktop/src/single_instance.rs').includes('CreateMutexW')
  && !/^name = "zbus"/m.test(read('desktop/Cargo.lock'))
  && !/^name = "zvariant/m.test(read('desktop/Cargo.lock'))
  && !/^name = "tauri-plugin-single-instance"/m.test(read('desktop/Cargo.lock')));
check('桌面构建脚本生成离线资源并内置 CA 证书',
  deskBuild.includes('build-client-bundles.mjs') && deskBuild.includes('ui/judge_ca.cer'));
check('桌面支持一键启动平台（启动服务/自动重启旧服务启用扫码下载/打开平台）',
  deskHtml.includes('id="quickStart"') && deskHtml.includes('id="topQuickStart"') && deskHtml.includes('一键启动平台')
  && deskJs.includes('async function quickStartPlatform') && deskJs.includes('async function ensureDownloadCapability')
  && deskJs.includes('async function restartForDownload') && deskJs.includes('await ensureDownloadCapability()')
  && deskJs.includes("invoke('quickStart')") === false
  && deskMain.includes('start_local_service(root_dir)') && deskMain.includes('if local_match && !service_reachable()'));
check('二维码内容按钮始终可点击（缺少下载端口时自动重启服务并启用）',
  !deskJs.includes("$('qrModeLink').disabled = state.busy || !state.pairUrl")
  && !deskJs.includes("$('qrModeLink').disabled = state.busy || !linkReady")
  && deskJs.includes("await restartForDownload()") && deskCss.includes('grid-template-columns: repeat(2, minmax(0, 1fr))'));
check('桌面构建产物包含内置 CA 证书（DER）',
  existsSync(join(ROOT, 'desktop/ui/judge_ca.cer')) && size('desktop/ui/judge_ca.cer') > 64 && readBuf('desktop/ui/judge_ca.cer')[0] === 0x30);
check('桌面客户端可执行文件存在（v0.10.16 构建产物）',
  existsSync(join(ROOT, 'desktop/target/release/code-judge-desktop.exe')) && size('desktop/target/release/code-judge-desktop.exe') > 1_000_000);
const setupRel = 'desktop/target/release/bundle/nsis/Code Judge_0.10.16_x64-setup.exe';
check('桌面可执行文件与安装包已嵌入 Authenticode 发布者签名（Zircon81 Code Judge）',
  readBuf('desktop/target/release/code-judge-desktop.exe').includes(Buffer.from('Zircon81 Code Judge', 'latin1'))
  && existsSync(join(ROOT, setupRel)) && readBuf(setupRel).includes(Buffer.from('Zircon81 Code Judge', 'latin1'))
  && existsSync(join(ROOT, 'desktop/target/release/bundle/nsis/SHA256SUMS.txt'))
  && read('desktop/target/release/bundle/nsis/SHA256SUMS.txt').includes('code-judge-desktop.exe')
  && read('desktop/target/release/bundle/nsis/SHA256SUMS.txt').includes('Code Judge_0.10.16_x64-setup.exe')
  && (() => {
    const release = JSON.parse(read('desktop/target/release/bundle/nsis/RELEASE.json'));
    return release.version === '0.10.16'
      && Array.isArray(release.artifacts) && release.artifacts.length >= 2
      && release.artifacts.every(item => item.bytes > 0 && /^[0-9a-f]{64}$/.test(item.sha256) && item.authenticode === 'Valid')
      && release.branding?.header?.includes('600x228') && release.branding?.sidebar?.includes('656x1256');
  })()
  && readBuf('快捷方式/桌面安装包.lnk').includes(Buffer.from('Code Judge_0.10.16_x64-setup.exe', 'utf16le')));
const desktopRelease = JSON.parse(read('desktop/target/release/bundle/nsis/RELEASE.json'));
const setupAsset = desktopRelease.artifacts.find(item => item.name.includes('setup'));
const shortcutScript = read('tools/create-shortcuts.py');
check('快捷方式下载脚本跟随桌面版本并校验当前安装包哈希',
  shortcutScript.includes('desktop/tauri.conf.json')
  && shortcutScript.includes('f"Code-Judge-{VERSION}-x64-setup.exe"')
  && Boolean(setupAsset) && shortcutScript.includes(setupAsset.sha256)
  && shortcutScript.includes('CodeJudge-Harmony-0.2.1.hap'));

/* ---------------- 4. Android ---------------- */
const manifest = read('mobile/android/app/src/main/AndroidManifest.xml');
check('Android 清单使用字符串资源与语言配置',
  manifest.includes('android:label="@string/app_name"') && manifest.includes('android:localeConfig="@xml/locales_config"'));
const localeCfg = read('mobile/android/app/src/main/res/xml/locales_config.xml');
check('Android 语言配置包含 en / zh-CN / zh-TW',
  ['en', 'zh-CN', 'zh-TW'].every(locale => localeCfg.includes(`android:name="${locale}"`)));
const androidLocales = ['values', 'values-zh-rCN', 'values-zh-rTW'];
const androidStrings = {};
for (const folder of androidLocales) {
  const xml = read(`mobile/android/app/src/main/res/${folder}/strings.xml`);
  const map = {};
  for (const m of xml.matchAll(/<string name="([^"]+)">([^<]*)<\/string>/g)) map[m[1]] = m[2];
  androidStrings[folder] = map;
  check(`Android ${folder} 字符串资源已生成`, Object.keys(map).length >= 25, `${Object.keys(map).length} 项`);
}
const baseKeys = Object.keys(androidStrings.values).sort().join(',');
check('Android 三语言字符串键完全一致',
  Object.keys(androidStrings['values-zh-rCN']).sort().join(',') === baseKeys
  && Object.keys(androidStrings['values-zh-rTW']).sort().join(',') === baseKeys);
check('Android 多语言文案确有翻译（英文与中文不同）',
  androidStrings.values.status_hint !== androidStrings['values-zh-rCN'].status_hint
  && androidStrings['values-zh-rCN'].status_hint !== androidStrings['values-zh-rTW'].status_hint);
const androidCode = read('mobile/android/app/src/main/java/com/codejudge/mobile/MainActivity.java');
const androidNet = read('mobile/android/app/src/main/java/com/codejudge/mobile/Network.java');
const referenced = new Set([...androidCode.matchAll(/R\.string\.([a-z_]+)/g)].map(m => m[1]));
for (const m of androidNet.matchAll(/R\.string\.([a-z_]+)/g)) referenced.add(m[1]);
const missingAndroid = [...referenced].filter(key => !(key in androidStrings.values));
check('Android 代码引用的字符串键全部存在', missingAndroid.length === 0 && referenced.size >= 20, missingAndroid.join(','));
check('Android 界面与网络提示无硬编码中文',
  !/"[^"\n]*[\u4e00-\u9fff][^"\n]*"/.test(androidCode) && !/"[^"\n]*[\u4e00-\u9fff][^"\n]*"/.test(androidNet));
check('Android 启动即进入全屏沉浸模式',
  androidCode.includes('WindowInsetsControllerCompat') && androidCode.includes('WindowCompat.setDecorFitsSystemWindows(window, false)')
  && androidCode.includes('controller.hide(WindowInsetsCompat.Type.systemBars())')
  && androidCode.includes('onWindowFocusChanged') && androidCode.includes('LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES'));
check('Android 支持从剪贴板粘贴配对码',
  androidCode.includes('pastePair()') && androidCode.includes('R.string.paste_pair')
  && ['paste_pair', 'status_clipboard_pasted', 'err_clipboard_empty', 'err_clipboard_invalid']
    .every(key => androidLocales.every(folder => key in androidStrings[folder])));
check('Android 清单启用软键盘自适应布局', manifest.includes('android:windowSoftInputMode="adjustResize"'));
check('Android 内置离线工作台（WebViewAssetLoader + assets/offline）',
  androidCode.includes('WebViewAssetLoader') && androidCode.includes('assets/offline/index.html')
  && androidCode.includes('shouldInterceptRequest') && androidStrings.values.open_offline);
const androidBuild = read('mobile/android/build-debug.ps1');
check('Android 构建脚本同步离线资源并打包 assets',
  androidBuild.includes('build-client-bundles.mjs') && androidBuild.includes('-A app/src/main/assets'));
check('Android 构建依赖已内置到 app/libs（无外网下载）',
  androidBuild.includes("$libs/androidx-webkit.jar") && androidBuild.includes('$libs/androidx-core.jar')
  && ['mobile/android/app/libs/androidx-webkit.jar', 'mobile/android/app/libs/androidx-core.jar', 'mobile/android/app/libs/zxing.jar']
    .every(rel => existsSync(join(ROOT, rel)) && size(rel) > 100_000));
check('Android APK 版本 0.3.1（versionCode 4）',
  androidBuild.includes('--version-code 4 --version-name 0.3.1'));
check('Android 可从下载链接 / 任意二维码文本提取配对码',
  read('mobile/android/app/src/main/java/com/codejudge/mobile/MainActivity.java').includes('extractPair')
  && read('mobile/android/app/src/main/java/com/codejudge/mobile/MainActivity.java').includes('java.net.URLDecoder.decode')
  && !read('mobile/android/app/src/main/java/com/codejudge/mobile/MainActivity.java').includes('PAIR.matcher(value).matches()'));

/* ---------------- 5. 鸿蒙 ---------------- */
const harmonyLocales = ['base', 'zh_CN', 'zh_TW'];
const harmonyStrings = {};
for (const folder of harmonyLocales) {
  const doc = JSON.parse(read(`mobile/harmony/entry/src/main/resources/${folder}/element/string.json`));
  const map = Object.fromEntries(doc.string.map(item => [item.name, item.value]));
  harmonyStrings[folder] = map;
  check(`鸿蒙 ${folder} 字符串资源已生成`, Object.keys(map).length >= 25, `${Object.keys(map).length} 项`);
}
const hBaseKeys = Object.keys(harmonyStrings.base).sort().join(',');
check('鸿蒙三语言字符串键完全一致',
  Object.keys(harmonyStrings.zh_CN).sort().join(',') === hBaseKeys
  && Object.keys(harmonyStrings.zh_TW).sort().join(',') === hBaseKeys);
check('鸿蒙多语言文案确有翻译',
  harmonyStrings.base.status_hint !== harmonyStrings.zh_CN.status_hint
  && harmonyStrings.zh_CN.status_hint !== harmonyStrings.zh_TW.status_hint);
const harmonyIndex = read('mobile/harmony/entry/src/main/ets/pages/Index.ets');
const trKeys = new Set([...harmonyIndex.matchAll(/this\.tr\('([a-z_]+)'\)/g)].map(m => m[1]));
const moduleJson = read('mobile/harmony/entry/src/main/module.json5');
for (const m of moduleJson.matchAll(/\$string:([a-z_]+)/g)) trKeys.add(m[1]);
const harmonyAppStrings = JSON.parse(read('mobile/harmony/AppScope/resources/base/element/string.json'));
const harmonyAppMap = Object.fromEntries(harmonyAppStrings.string.map(item => [item.name, item.value]));
const missingHarmony = [...trKeys].filter(key => !(key in harmonyStrings.base) && !(key in harmonyAppMap));
check('鸿蒙 Index.ets / module.json5 引用的资源键全部存在',
  missingHarmony.length === 0 && referenced.size >= 20 && trKeys.size >= 20, missingHarmony.join(','));
check('鸿蒙界面无硬编码中文', !/'[^'\n]*[\u4e00-\u9fff][^'\n]*'/.test(harmonyIndex));
check('鸿蒙内置离线工作台（rawfile + 本地文件访问）',
  harmonyIndex.includes("$rawfile('offline/index.html')") && harmonyIndex.includes('.fileAccess(true)')
  && harmonyIndex.includes('offlineController') && harmonyIndex.includes("this.tr('button_offline')"));
check('鸿蒙启动即全屏沉浸布局（隐藏状态栏与导航栏）', (() => {
  const ability = read('mobile/harmony/entry/src/main/ets/entryability/EntryAbility.ets');
  return ability.includes('getMainWindowSync()') && ability.includes('setWindowLayoutFullScreen(true)')
    && ability.includes('setWindowSystemBarEnable([])');
})());
check('鸿蒙支持通过系统粘贴菜单粘贴配对码（不申请受限剪贴板权限）',
  !harmonyIndex.includes('pasteboard') && harmonyIndex.includes('onPaste(') && harmonyIndex.includes('getFocusController()')
  && harmonyIndex.includes('this.paste()')
  && harmonyIndex.includes("this.tr('button_paste')") && !moduleJson.includes('READ_PASTEBOARD')
  && ['button_paste', 'status_clipboard_pasted', 'status_paste_hint']
    .every(key => harmonyLocales.every(folder => key in harmonyStrings[folder])));
check('鸿蒙 HAP 版本 0.2.1（versionCode 3）', (() => {
  const app = JSON.parse(read('mobile/harmony/AppScope/app.json5'));
  return app.app.versionCode === 3 && app.app.versionName === '0.2.1';
})());
check('鸿蒙客户端可从下载链接中识别配对码',
  harmonyIndex.includes('decodeURIComponent(trimmed)')
  && /let match = \/CJ1:\(\[0-9a-f\]\{24\}\)@\(\[0-9\.\]\+\)\/i\.exec\(trimmed\)/.test(harmonyIndex));
const harmonyBuild = read('mobile/harmony/build-hap.ps1');
check('鸿蒙构建脚本同步内置离线资源', harmonyBuild.includes('build-client-bundles.mjs'));

/* ---------------- 6. 手机扫码下载与配对分发 ---------------- */
const dlModule = read('server/client-download.js');
const serverSource = read('server/index.js');
check('服务端新增手机客户端下载页与安装包分发模块',
  dlModule.includes('export function parsePairCode') && dlModule.includes('export function renderDownloadPage')
  && dlModule.includes('export async function startDownloadServer')
  && dlModule.includes("pathname === '/dl'") && dlModule.includes("'/dl/client.apk'") && dlModule.includes("'/dl/client.hap'")
  && dlModule.includes('application/vnd.android.package-archive') && dlModule.includes('Content-Security-Policy')
  && dlModule.includes('Accept-Ranges'));
check('服务端挂载 /dl 并启动局域网 HTTP 下载服务（写入 net.json downloadPort）',
  serverSource.includes("from './client-download.js'") && serverSource.includes('startDownloadServer({ root: ROOT')
  && serverSource.includes("url.pathname === '/dl'") && serverSource.includes('downloadPort:clientDownloadPort')
  && serverSource.includes('resolveDownloadPort()') && serverSource.includes('clientDownload?.close()'));
check('桌面配对二维码支持「扫码下载并配对」与「仅配对码」两种模式',
  deskHtml.includes('id="qrModeLink"') && deskHtml.includes('id="qrModeCode"') && deskHtml.includes('id="qrLink"')
  && deskHtml.includes('id="copyLink"') && deskHtml.includes('id="qrCaption"') && deskHtml.includes('client.apk') === false
  && deskJs.includes("qrMode: 'link'") && deskJs.includes('/dl?c=${rawCode}') && deskJs.includes('paintQrModes')
  && deskJs.includes('download_port') && deskJs.includes("invoke('download_port')") === false
  && deskMain.includes('fn download_port') && deskMain.includes('download_port: u16')
  && deskMain.includes('"downloadPort"'));
check('局域网防火墙脚本放行手机客户端下载端口（TCP 8080）',
  read('tools/configure-local-dns.ps1').includes('CodeJudge-LAN-Client-Download')
  && read('tools/configure-local-dns.ps1').includes("Ports=@('8080')"));
const dlHandler = createDownloadHandler({ root: ROOT });
const dlServer = createServer((req, res) => {
  Promise.resolve(dlHandler(req, res)).catch(() => { try { res.writeHead(500); res.end(); } catch { /* ignore */ } });
});
await new Promise(resolve => dlServer.listen(0, '127.0.0.1', resolve));
const dlBase = 'http://127.0.0.1:' + dlServer.address().port;
try {
  const pair = 'CJ1:0123456789abcdef01234567@192.168.1.20';
  const pageRes = await fetch(dlBase + '/dl?c=' + encodeURIComponent(pair), { headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Mobile' } });
  const pageHtml = await pageRes.text();
  check('手机下载页（Android UA）展示 Android 客户端按钮与配对码，下载链接为绝对路径',
    pageRes.status === 200 && pageHtml.includes('下载 Android 客户端') && pageHtml.includes('href="/dl/client.apk"')
    && !pageHtml.includes('href="client.apk"')
    && pageHtml.includes(pair) && pageHtml.includes('复制配对码')
    && (pageRes.headers.get('content-security-policy') || '').includes("default-src 'none'"));
  const resolvedApk = new URL('/dl/client.apk', dlBase + '/dl').toString();
  const resolvedApkRes = await fetch(resolvedApk, { headers: { Range: 'bytes=0-3' } });
  const resolvedApkHead = Buffer.from(await resolvedApkRes.arrayBuffer());
  check('下载页中的安装包链接从页面地址解析后仍可直接下载（修复相对链接 404）',
    resolvedApkRes.status === 206 && resolvedApkHead[0] === 0x50 && resolvedApkHead[1] === 0x4b,
    'GET ' + resolvedApk + ' -> ' + resolvedApkRes.status);
  const harmonyRes = await fetch(dlBase + '/dl?c=' + encodeURIComponent(pair), { headers: { 'user-agent': 'Mozilla/5.0 (HarmonyOS; ArkWeb)' } });
  const harmonyHtml = await harmonyRes.text();
  check('手机下载页按 UA 为鸿蒙优先推荐 HAP（绝对链接），且公共地址配对码被拒绝',
    /class="dl primary" href="\/dl\/client\.hap"/.test(harmonyHtml)
    && parsePairCode(pair)?.id === '0123456789abcdef01234567'
    && parsePairCode('CJ1:0123456789abcdef01234567@8.8.8.8') === null);
  const headRes = await fetch(dlBase + '/dl/client.apk', { method: 'HEAD' });
  check('安装包下载响应带 APK MIME、附件名与 Range 支持',
    headRes.status === 200 && headRes.headers.get('content-type') === 'application/vnd.android.package-archive'
    && /attachment; filename="CodeJudge-Android-v0\.3\.1\.apk"/.test(headRes.headers.get('content-disposition') || '')
    && headRes.headers.get('accept-ranges') === 'bytes');
  const rangeRes = await fetch(dlBase + '/dl/client.apk', { headers: { Range: 'bytes=0-3' } });
  const rangeHead = Buffer.from(await rangeRes.arrayBuffer());
  check('安装包支持分段下载且返回 APK/ZIP 文件头',
    rangeRes.status === 206 && rangeHead.length === 4 && rangeHead[0] === 0x50 && rangeHead[1] === 0x4b);
  const hapRes = await fetch(dlBase + '/dl/client.hap', { method: 'HEAD' });
  check('鸿蒙安装包 HAP 可下载（附件名与版本）',
    hapRes.status === 200 && /attachment; filename="CodeJudge-Harmony-v0\.2\.1\.hap"/.test(hapRes.headers.get('content-disposition') || ''));
  const notFound = await fetch(dlBase + '/dl/../server/index.js');
  const badMethod = await fetch(dlBase + '/dl', { method: 'POST' });
  check('下载服务仅提供固定路由（路径穿越与非法方法被拒绝）',
    notFound.status === 404 && badMethod.status === 405);
  const redirect = await fetch(dlBase + '/', { redirect: 'manual' });
  const legacyApk = await fetch(dlBase + '/client.apk', { redirect: 'manual' });
  check('下载服务根路径跳转到 /dl 并保留查询串，旧版相对链接重定向到 /dl/client.apk',
    redirect.status === 302 && (redirect.headers.get('location') || '').startsWith('/dl')
    && legacyApk.status === 302 && legacyApk.headers.get('location') === '/dl/client.apk');
} finally {
  dlServer.close();
  dlServer.closeAllConnections?.();
}

/* ---------------- 7. 服务端静态缓存 ---------------- */
const serverIndex = read('server/index.js');
check('服务端固定版本静态资源支持长期强缓存',
  serverIndex.includes("rel.startsWith('/vendor/pyodide/')") && serverIndex.includes("max-age=31536000, immutable"));
check('服务端支持 wasm gzip 压缩', serverIndex.includes("'.wasm'"));
check('服务端对带内容指纹的 JS/CSS 启用长期强缓存',
  serverIndex.includes("url.searchParams.has('v')"));

console.log(`\n客户端本地化与内置回归通过：${passed} 项断言`);
