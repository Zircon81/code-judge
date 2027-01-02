/**
 * 生成并同步各客户端内置的离线工作台资源。
 *
 * 将 public/offline.html 及其样式、脚本、图标整理为相对路径的自包含静态包，
 * 分别写入：
 *   desktop/ui/offline/                                  （Tauri 前端内置资源）
 *   mobile/android/app/src/main/assets/offline/          （APK assets）
 *   mobile/harmony/entry/src/main/resources/rawfile/offline/（HAP rawfile）
 *
 * 用法：
 *   node tools/build-client-bundles.mjs          重新生成并写入三端
 *   node tools/build-client-bundles.mjs --check  校验三端内置资源与当前源码一致
 *
 * 构建脚本（desktop/build.rs、mobile/android/build-debug.ps1、mobile/harmony/build-hap.ps1）
 * 都会在构建前调用本脚本，保证安装包里的离线工作台与站点版本同步。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));
const CHECK = process.argv.includes('--check');

const ASSETS = [
  ['css/pwa.css', 'public/css/pwa.css'],
  ['css/a11y.css', 'public/css/a11y.css'],
  ['favicon.svg', 'public/favicon.svg'],
  ['icons/icon-192.png', 'public/icons/icon-192.png'],
];
// 客户端内置页使用单文件经典脚本（非 ES Module）：
// 鸿蒙 rawfile / Android asset / Tauri 自定义协议下均不受模块脚本 CORS 限制。
export const OFFLINE_ENTRIES = [
  'a11y.js',
  'offline-workspace.js',
  'offline-study.js',
  'offline-cards.js',
  'offline-sync.js',
];

export const TARGETS = [
  'desktop/ui/offline',
  'mobile/android/app/src/main/assets/offline',
  'mobile/harmony/entry/src/main/resources/rawfile/offline',
];

/** 将站点离线页改写为可在客户端内置资源中原样运行的自包含页面。 */
export function buildOfflinePage(source = readFileSync(join(ROOT, 'public/offline.html'), 'utf8')) {
  let html = source;
  const must = (from, to) => {
    if (!html.includes(from)) throw new Error('离线页缺少预期片段：' + from);
    html = html.split(from).join(to);
  };
  must('href="/css/pwa.css"', 'href="css/pwa.css"');
  must('href="/css/a11y.css"', 'href="css/a11y.css"');
  must('href="/favicon.svg"', 'href="favicon.svg"');
  must('src="/icons/icon-192.png"', 'src="icons/icon-192.png"');
  // 清单与远程入口在客户端离线窗口内不可用，移除以免发起无效请求。
  html = html.replace(/[ \t]*<link rel="manifest"[^>]*>\r?\n?/g, '');
  html = html.replace(/[ \t]*<a href="\/(?:admin\.html)?">[^<]*<\/a>\r?\n?/g, '');
  // 站点的四个模块脚本替换为内置单文件经典脚本，避免 file/rawfile 协议下模块 CORS 限制。
  if (!/type="module" src="\/js\/offline-workspace\.js"/.test(html)) throw new Error('离线页缺少离线工作台脚本入口');
  html = html.replace(/[ \t]*<script type="module" src="\/js\/[^"]+"><\/script>\r?\n?/g, '');
  html = html.replace(/<\/body>/i, '<script src="js/offline-bundle.js"></script>\n</body>');
  const leftover = html.match(/(?:src|href)="\/(?!\/)[^"]*"/g);
  if (leftover) throw new Error('离线页仍包含站点根路径引用：' + leftover.join(', '));
  return html;
}

/** 生成完整的内置离线资源映射（相对路径 -> 内容）。 */
export function renderBundle() {
  const bundle = new Map();
  bundle.set('index.html', buildOfflinePage());
  for (const [dest, source] of ASSETS) {
    bundle.set(dest, readFileSync(join(ROOT, source)));
  }
  const result = buildSync({
    stdin: {
      contents: OFFLINE_ENTRIES.map(name => `import './${name}';`).join('\n'),
      resolveDir: join(ROOT, 'public/js'),
      loader: 'js',
    },
    bundle: true,
    format: 'iife',
    target: 'es2020',
    minify: true,
    charset: 'utf8',
    write: false,
    logLevel: 'silent',
  });
  bundle.set('js/offline-bundle.js', result.outputFiles[0].contents);
  return bundle;
}

function writeBundle(targetDir, bundle) {
  rmSync(targetDir, { recursive: true, force: true });
  for (const [rel, content] of bundle) {
    const file = join(targetDir, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

function checkBundle(targetDir, bundle) {
  const problems = [];
  for (const [rel, content] of bundle) {
    const file = join(targetDir, rel);
    if (!existsSync(file)) {
      problems.push('缺少 ' + rel);
      continue;
    }
    const actual = readFileSync(file);
    const expected = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    if (!actual.equals(expected)) problems.push('内容过期 ' + rel);
  }
  return problems;
}

export function syncClientBundles({ check = CHECK } = {}) {
  const bundle = renderBundle();
  const problems = [];
  for (const target of TARGETS) {
    const dir = join(ROOT, target);
    if (check) {
      problems.push(...checkBundle(dir, bundle).map(msg => `${target}: ${msg}`));
    } else {
      writeBundle(dir, bundle);
    }
  }
  return { bundle, problems };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { bundle, problems } = syncClientBundles();
  if (CHECK) {
    if (problems.length) {
      console.error('FAIL  客户端内置离线资源与源码不一致：');
      for (const problem of problems) console.error('  - ' + problem);
      console.error('  请执行 node tools/build-client-bundles.mjs 重新生成。');
      process.exitCode = 1;
    } else {
      console.log(`PASS  三端内置离线工作台与源码一致（${bundle.size} 个文件）`);
    }
  } else {
    console.log(`已同步三端内置离线工作台：${bundle.size} 个文件 -> ${TARGETS.join('、')}`);
  }
}
