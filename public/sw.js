const CACHE = 'code-judge-pwa-v10';
const SHELL = ['/offline.html', '/css/pwa.css', '/css/a11y.css', '/js/a11y.js', '/js/offline-boot.js', '/js/offline-vault.js', '/js/offline-workspace.js', '/js/offline-study.js', '/js/offline-data.js', '/js/offline-store.js', '/js/offline-cards.js', '/js/offline-sync.js', '/js/pwa-network.js', '/favicon.svg', '/icons/icon-192.png', '/icons/icon-512.png'];
async function cacheIdentity(cache,response){
  try{const prior=await cache.match('/api/pwa-network');const info=await response.clone().json();const saved=await prior?.json();if(/^[a-f0-9]{24}$/.test(info.id||'')&&(!saved||saved.id===info.id))await cache.put('/api/pwa-network',response.clone());}catch{/* Invalid identity is not cached. */}
}
self.addEventListener('install', event => {
  event.waitUntil((async()=>{const cache=await caches.open(CACHE);await cache.addAll(SHELL);try{const response=await fetch('/api/pwa-network',{cache:'no-store'});if(response.ok)await cacheIdentity(cache,response);}catch{/* Public discovery metadata is optional when installing offline. */}})());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('code-judge-pwa-') && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (event.data?.type === 'ACTIVATE_UPDATE') self.skipWaiting();
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Only public network identity is stored; live discovery never uses cached responses.
  if(url.pathname==='/api/pwa-network'){
    event.respondWith((async()=>{const response=await fetch(request);if(response.ok)await cacheIdentity(await caches.open(CACHE),response);return response;})());return;
  }
  // API, exam content and authenticated data always use the network.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/data/')) return;
  if (request.mode === 'navigate') {
    if (!['/', '/index.html', '/admin.html', '/offline.html'].includes(url.pathname)) return;
    event.respondWith(fetch(request).catch(async () => (await (await caches.open(CACHE)).match('/offline.html')) || Response.error()));
    return;
  }
  if (SHELL.includes(url.pathname)) {
    event.respondWith((async () => (await (await caches.open(CACHE)).match(url.pathname)) || fetch(request))());
  }
});
