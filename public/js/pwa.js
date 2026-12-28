import {currentNetwork,probeNetwork,stableInstall} from './pwa-network.js';
const footer = document.querySelector('.site-footer');
if (footer) {
  const button = document.createElement('button');
  button.className = 'footer-info-btn pwa-entry';
  button.type = 'button';
  button.textContent = '应用与离线';
  (footer.querySelector('.footer-info-links') || footer).append(button);
  const dialog = document.createElement('dialog');
  dialog.className = 'pwa-dialog';
  dialog.innerHTML = '<header><div><small>渐进式 Web 应用</small><h2>应用与连接</h2></div><button type="button" class="btn small" data-close>关闭</button></header><div class="pwa-status" role="status"></div><section class="pwa-network-section"><h3>固定访问入口</h3><p data-network-hint>正在识别服务器地址…</p><a data-stable-link class="pwa-stable-link" hidden></a><button type="button" class="btn small" data-network-check>检测连接</button><small data-network-addresses></small><details class="pwa-lan-setup" data-lan-setup hidden><summary>其他设备固定域名接入</summary><p>在有管理权限的路由器上，为本机网卡保留 DHCP 地址，再添加本地域名记录。每个常用网络配置一次即可。设备使用路由器默认 DNS，无需单独设置服务器 IP。</p><div data-lan-record></div><p>其他设备首次需要通过可信途径安装本平台 CA 证书。使用自定义安全 DNS 或代理的设备需允许该域名走本地解析和直连。</p></details></section><section><h3>安装到设备</h3><p data-install-hint></p><button type="button" class="btn primary" data-install hidden>安装应用</button></section><section><h3>应用版本</h3><p data-update-hint></p><button type="button" class="btn primary" data-update hidden>应用更新</button><button type="button" class="btn small" data-check>检查更新</button></section>';
  document.body.append(dialog);
  const $ = selector => dialog.querySelector(selector);
  let promptEvent, registration, updating = false,network=null;
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  function paint() {
    $('.pwa-status').textContent = navigator.onLine ? '网络已连接' : '当前处于离线状态';
    const fixed=stableInstall(network);
    $('[data-install]').hidden = !promptEvent || standalone() || !fixed;
    $('[data-install-hint]').textContent = !fixed ? '请从固定访问入口重新打开并安装应用，今后切换网络时可继续使用同一地址。已安装的 IP 版本首次需迁移。' : standalone() ? '当前正在独立应用窗口中运行。' : promptEvent ? '安装后可通过桌面或主屏幕快速打开平台。' : '可在浏览器菜单选择安装应用或添加到主屏幕。';
    $('[data-update]').hidden = !registration?.waiting;
    $('[data-update-hint]').textContent = registration?.waiting ? '新版本已就绪，建议保存当前代码后再更新。' : registration ? '离线入口已启用，应用会自动检查更新。' : '应用模式需要 HTTPS 或本机访问。';
  }
  async function checkNetwork(){
    const hint=$('[data-network-hint]'),link=$('[data-stable-link]');hint.textContent='正在识别服务器地址…';
    network=await currentNetwork();
    if(!network){hint.textContent='暂时无法读取服务器地址，请稍后重试。';link.hidden=true;return;}
    link.href=network.stableUrl;link.textContent=network.stableUrl;link.hidden=false;
    $('[data-network-addresses]').textContent=network.mode==='lan'&&network.addresses?.length?'当前局域网 IP：'+network.addresses.join('、'):'当前为本机访问';
    const setup=$('[data-lan-setup]');
    setup.hidden=network.mode!=='lan';
    $('[data-lan-record]').textContent=(network.addresses?.length?network.addresses.map(ip=>network.hostname+' → '+ip).join(' / '):'暂无可用的局域网地址')+'（按设备所在网段选择）';
    const reachable=await probeNetwork(network.stableUrl,network.id);
    hint.textContent=reachable?'固定入口已识别并匹配本服务器。服务器本地 DNS 会动态更新地址；其他网络设备依赖所在网络的 DNS 配置。':network.mode==='lan'?(network.dnsAvailable?'固定域名尚未解析。请检查路由器本地域名记录或设备 DNS：'+(network.dnsServers.join('、')||'127.0.0.1（本机）')+'。':'固定名称暂未解析成功，请检查本地 DNS 或 mDNS。当前 IP 仍可使用。'):'固定入口暂不可用，请检查服务状态。';
    paint();
  }
  $('[data-network-check]').onclick=checkNetwork;
  $('[data-stable-link]').onclick=async event=>{if(!network)return;event.preventDefault();const result=await probeNetwork(network.stableUrl,network.id);if(!result){$('[data-network-hint]').textContent='固定入口暂不可达，请检查网络名称解析。';return;}location.href=new URL(location.pathname==='/admin.html'?'/admin.html':'/',result.url).href;};
  button.addEventListener('click', () => { paint(); dialog.showModal();checkNetwork(); });
  $('[data-close]').addEventListener('click', () => dialog.close());
  window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); promptEvent = event; paint(); });
  window.addEventListener('appinstalled', () => { promptEvent = null; paint(); });
  for (const name of ['online','offline']) window.addEventListener(name,()=>{paint();if(dialog.open)checkNetwork();});
  $('[data-install]').addEventListener('click', async () => {
    if (!promptEvent||!stableInstall(network)) return;
    const event = promptEvent; promptEvent = null;
    try { await event.prompt(); await event.userChoice; } finally { paint(); }
  });
  $('[data-check]').addEventListener('click', async () => {
    try { if (!registration) throw Error(); await registration.update(); paint(); if (!registration.waiting) $('[data-update-hint]').textContent = '已检查，暂无可用更新。'; }
    catch { $('[data-update-hint]').textContent = '暂时无法检查更新，请稍后重试。'; }
  });
  $('[data-update]').addEventListener('click', () => {
    if (!registration?.waiting || !confirm('确认已保存代码并且当前没有进行中的考试或提交？更新会重新加载页面。')) return;
    updating = true; registration.waiting.postMessage({type:'ACTIVATE_UPDATE'});
  });
  if ('serviceWorker' in navigator && isSecureContext) {
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (updating) location.reload(); });
    navigator.serviceWorker.register('/sw.js', {updateViaCache:'none'}).then(reg => {
      registration = reg; paint();
      reg.addEventListener('updatefound', () => {
        reg.installing?.addEventListener('statechange', paint);
      });
    }).catch(paint);
  }
  currentNetwork().then(info=>{network=info;paint();});
  paint();
}
