// 서비스 워커: 앱 껍데기(HTML·JS·CSS·아이콘)만 캐시해 오프라인에서도 열리게 한다.
// 서버 응답(Supabase·날씨)은 캐시하지 않는다(개인 데이터가 남지 않도록). config.js는 네트워크 우선·오프라인 대비 사본.
const VERSION = 'salzari-shell-0.518-web.3';
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/apple-touch-icon.png', 'icons/favicon-32.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/app-logo.png',
  'js/install.js', 'js/app.js', 'js/version.js', 'js/api.js', 'js/data.js', 'js/dom.js', 'js/domain.js', 'js/outbox.js', 'js/secret.js', 'js/store.js', 'js/sync.js', 'js/util.js', 'js/weather.js', 'js/presence.js', 'js/here.js',
  'js/ui/parts.js', 'js/ui/login.js', 'js/ui/home.js', 'js/ui/today.js', 'js/ui/diary.js', 'js/ui/rank.js', 'js/ui/member.js', 'js/ui/lists.js', 'js/ui/decor.js', 'js/ui/club.js', 'js/ui/pyeonsa.js', 'js/pyeonsa.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('salzari-shell') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;             // 외부(서버·날씨)는 손대지 않는다
  if (url.pathname.endsWith('/config.js')) {
    // 설정(공개 키만 있음): 네트워크 우선, 오프라인이면 마지막으로 받은 값
    e.respondWith(fetch(req, { cache: 'no-store' }).then((r) => { if (r.ok) caches.open(VERSION).then((c) => c.put('config.js', r.clone())); return r; }).catch(() => caches.match('config.js')));
    return;
  }
  if (req.mode === 'navigate') {
    // 화면 이동: 네트워크 우선, 실패하면 캐시된 첫 화면. Cloudflare는 index.html을 ./ 로 돌려보내고, 돌려보낸 응답은 화면 이동에 쓸 수 없어 ./ 를 쓴다
    e.respondWith(fetch(req).catch(() => caches.match('./', { ignoreSearch: true })));
    return;
  }
  // 정적 파일: 캐시 우선 + 뒤에서 갱신
  e.respondWith(caches.open(VERSION).then(async (c) => {
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then((r) => { if (r.ok && r.type === 'basic') c.put(req, r.clone()); return r; }).catch(() => null);
    return hit || (await net) || new Response('', { status: 504 });
  }));
});
