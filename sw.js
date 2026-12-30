// Keeps the whole application available offline. Meeting data and models are never cached here.
const V = 'mmai-76d221fad381', FILES = ["./","assets/docx-CIT2xUj7.js","assets/empty-BVbAFEK2.js","assets/index-C6bukP8o.css","assets/index-CGN5yypZ.js","assets/pdf-BOJfW-4l.js","assets/worker-B8sU_CtN.js","fonts/NotoNaskhArabic.ttf","fonts/NotoSans-Bold.ttf","fonts/NotoSans-Regular.ttf","fonts/NotoSansSC.ttf","icons/apple-touch-icon.png","icons/icon-1024.png","icons/icon-192.png","icons/icon-512.png","icons/icon-maskable-512.png","icons/logo-print.jpg","icons/logo.png","manifest.webmanifest","models/manifest.json","ort/ort-wasm-simd-threaded.mjs","ort/ort-wasm-simd-threaded.wasm","recorder-worklet.js","wllama/wllama-compat.wasm","wllama/wllama.wasm"]
self.addEventListener('install', e => e.waitUntil((async () => { const c = await caches.open(V); for (let i = 0; i < FILES.length; i += 6) await Promise.all(FILES.slice(i, i + 6).map(async f => { const r = await fetch(f, { cache: 'no-cache' }); if (!r.ok) throw new Error(f); await c.put(f, r) })) })()))
self.addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== V && k.startsWith('mmai-')) await caches.delete(k); await self.clients.claim() })()))
const isolate = r => { if (!r || r.status === 0 || r.type === 'opaque') return r; const h = new Headers(r.headers); h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Resource-Policy', 'same-origin'); return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h }) }
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin) return
  const rel = u.pathname.slice(new URL(self.registration.scope).pathname.length)
  if (rel.startsWith('api/') || (rel.startsWith('models/') && rel !== 'models/manifest.json')) return
  if (e.request.mode === 'navigate' && rel && rel !== 'index.html') return      // other pages here, such as the Windows download, are not the app
  e.respondWith((async () => { const c = await caches.open(V); const hit = await c.match(e.request.mode === 'navigate' ? './' : new URL(rel, self.registration.scope).href, { ignoreVary: true }); return isolate(hit ?? (await fetch(e.request))) })())
})
self.addEventListener('message', e => { if (e.data === 'start-if-alone') e.waitUntil((async () => { if ((await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).length <= 1) await self.skipWaiting() })()) })
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil((async () => { const w = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }); if (w[0]) return w[0].focus(); return self.clients.openWindow('./#reminders') })()) })
