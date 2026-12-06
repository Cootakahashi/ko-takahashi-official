#!/usr/bin/env node
/**
 * dist を、vercel.json の rewrites / headers と同じ読み方で手元に配る（依存なし）。
 *
 * 🔴 なぜ `vite preview` ではないのか
 * 静的 HTML は公開 URL と同じパスには置いていない（scripts/static-routes.mjs の冒頭）。
 * /about がどのファイルで返るかは vercel.json の rewrites が決めるので、それを読まないサーバーでは
 * 本番と同じ応答にならない（`?lang=en` の出し分けも見られない）。
 * ここは seo-guard と同じ resolveRequest を使うので、「手元で見えたもの」と「検査が見たもの」が一致する。
 *
 * 使い方:
 *   npm run build && npm run preview            → http://localhost:4321
 *   node scripts/serve-static.mjs --port 4400   （または PORT=4400）
 *   node scripts/serve-static.mjs --dist <dir>
 *
 * 応答には、どのファイルをどの経路で返したかを X-Served-File / X-Served-Via に書く
 * （curl -I で、rewrite が効いたのか総受けに落ちたのかが分かる）。
 */
import { createServer } from 'http';
import { createReadStream, existsSync, readFileSync } from 'fs';
import { extname, join } from 'path';
import { ROOT } from './site-content.mjs';
import { resolveRequest, headersFor, diskFiles, distDirFrom, UNMODELED } from './static-routes.mjs';

const MIME = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

const argv = process.argv.slice(2);
const dist = distDirFrom(argv, join(ROOT, 'dist'));
const portArg = argv.indexOf('--port');
const port = Number(portArg !== -1 ? argv[portArg + 1] : process.env.PORT) || 4321;

if (!existsSync(dist)) {
  console.error(`✗ ${dist} が無い（先に npm run build を）`);
  process.exit(1);
}
const cfg = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf-8'));
const fileAt = diskFiles(dist);
const unmodeled = [...UNMODELED, 'redirects'].filter((key) => cfg[key] !== undefined);
if (unmodeled.length) {
  console.warn(`⚠ vercel.json の ${unmodeled.join(' / ')} は、この手元のサーバーでは真似ていません（本番とは応答が変わりえます）`);
}

const server = createServer((req, res) => {
  const plain = (status, text) => {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(text);
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') return plain(405, 'GET / HEAD のみ');
  let url;
  let pathname;
  try {
    url = new URL(req.url, 'http://localhost');
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return plain(400, '読めない URL');
  }
  let hit;
  try {
    hit = resolveRequest(cfg, pathname, url.searchParams, fileAt);
  } catch (e) {
    return plain(500, `vercel.json を読めない — ${e.message}`);
  }
  if (!hit) return plain(404, '404（rewrites のどれにも当たらない）');
  res.writeHead(200, {
    'Content-Type': MIME[extname(hit.file).slice(1).toLowerCase()] || 'application/octet-stream',
    ...headersFor(cfg, pathname),
    'X-Served-File': encodeURI(hit.file),
    'X-Served-Via': hit.via,
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(join(dist, hit.file)).pipe(res);
});

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `✗ ポート ${port} は使用中（--port で別の番号を）` : `✗ ${e.message}`);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => {
  console.log(`dist を http://localhost:${port} で配信中（vercel.json の rewrites / headers を適用。止めるには Ctrl+C）`);
});
