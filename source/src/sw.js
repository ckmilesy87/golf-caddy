// Lets the app open with no signal. This file must sit beside index.html, because it only covers its own folder.
// It keeps one copy of the page and touches nothing else: rounds, courses and maps are stored by the app itself,
// and OpenStreetMap's tile policy does not allow keeping its map background for offline use.
const CACHE = 'golf-caddy-page', PAGE = new URL('./', self.location).href;
const WAIT = 3000; // on a weak signal, open the saved copy after this long

// 'no-cache' asks the server whether the page changed, instead of trusting the browser's 10 minute copy.
// Saving finishes before the page is handed over, so a download that dies half way never replaces a good copy.
async function download() {
  const r = await fetch(PAGE, { cache: 'no-cache' });
  if (!r.ok || r.redirected || !/text\/html/.test(r.headers.get('content-type'))) throw new Error('Unexpected reply');
  const body = await r.blob(), page = () => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  try { await (await caches.open(CACHE)).put(PAGE, page()); } catch { /* storage full: still show the page */ }
  return page();
}
const saved = async () => (await caches.open(CACHE)).match(PAGE);

self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(download()); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.mode !== 'navigate' || ![PAGE, PAGE + 'index.html'].includes(url.origin + url.pathname)) return;
  const fresh = download();
  e.waitUntil(fresh.catch(() => {})); // a slow update still finishes, ready for the next opening
  e.respondWith((async () => {
    const slow = new Promise(ok => setTimeout(ok, WAIT));
    const first = await Promise.race([fresh.catch(() => null), slow]);
    return first || await saved() || fresh;
  })());
});
