// Service Worker：アプリのファイルを端末に保存して、オフラインでも開けるようにする。
// ファイルを変えたら VERSION を上げる（js/version.js の APP_VERSION も合わせる）。上げると「新しい版があります」が出る。
// 同じサイト（ookimakoto.github.io）に単語カード・ジョブパス・睡眠アプリもあるので、キャッシュの名前は fe- で始め、
// 消すのも自分の名前（fe-v… と fefonts-…）だけ。単語カードは wc- と fonts-、ジョブパスは jp- と jpfonts- で始まる名前を消すので、その名前は使わない。
// Supabase など外への通信には手を出さない。問題集はここには入らない（IndexedDB に入る）。

const VERSION = 'fe-v0.1.1';
// フォントは大きいので版ごとに取り直さない。使った分だけ別の入れ物に入れておく
const FONT_CACHE = 'fefonts-1';
const FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'config.js',
  'vendor/supabase.js',
  'css/fonts.css',
  'css/tokens.css',
  'css/app.css',
  'js/main.js',
  'js/version.js',
  'js/db.js',
  'js/bank.js',
  'js/records.js',
  'js/score.js',
  'js/sync.js',
  'js/ui/dom.js',
  'js/ui/dialog.js',
  'js/ui/toast.js',
  'js/ui/nav.js',
  'js/ui/render.js',
  'js/ui/question.js',
  'js/ui/home.js',
  'js/ui/practice.js',
  'js/ui/stats.js',
  'js/ui/data.js',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  // cache: 'reload'：ブラウザのキャッシュ（GitHub Pages は 10 分）を通さず、サーバーから取り直す
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((k) => (k.startsWith('fe-v') && k !== VERSION) || (k.startsWith('fefonts-') && k !== FONT_CACHE))
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 外への通信（Supabase など）はそのまま通す
  const scope = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scope)) return; // 同じサイトのほかのアプリには手を出さない
  if (req.mode === 'navigate') {
    if (url.pathname === scope || url.pathname === scope + 'index.html') {
      event.respondWith(caches.open(VERSION).then((c) => c.match('index.html')).then((r) => r || fetch(req)));
    }
    return;
  }
  if (url.pathname.endsWith('.woff')) {
    event.respondWith(caches.open(FONT_CACHE).then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) c.put(req, res.clone());
      return res;
    }))));
    return;
  }
  event.respondWith(caches.open(VERSION).then((c) => c.match(req, { ignoreSearch: true })).then((r) => r || fetch(req)));
});
