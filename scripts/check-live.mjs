#!/usr/bin/env node
/**
 * 配信されている最初の HTML を、JS を動かさずに取りに行って確かめる（GET だけ・依存なし）。
 *
 * seo-guard.mjs は dist の中身と「vercel.json をこう読めばこのファイルが返る」を検査する。
 * だが Vercel が実際にその通りに配るか（rewrites の has 条件、Content-Type）は、
 * 配信されたものを取ってみないと分からない。それをマージの前に 1 行で確かめるためのもの。
 *
 *   node scripts/check-live.mjs http://localhost:4321           手元（npm run preview の相手）
 *   node scripts/check-live.mjs https://<preview>.vercel.app    マージ前の Preview
 *   node scripts/check-live.mjs https://www.ko-takahashi.jp     マージ後の本番
 *
 * 見るもの（seo-guard と同じ規則を、取れた応答に当てる）:
 *   全ページ        200・canonical が 1 つで自分自身・題・説明・<html lang>・hreflang・フィードへの案内
 *   記事            題が記事ごとに違う・本文・Article の JSON-LD
 *   ページの違い    URL ごとに中身が違う（以前は全 URL に同じ 1 枚が返っていた）
 *   実在しないパス  素の SPA（canonical 無し）が返る
 *   フィード        /rss.xml が XML として読める・/feed.json・それぞれの Content-Type
 *
 * canonical は常に本番の URL を指す（Preview や手元でも同じ）。それで正しい。
 */
import { createHash } from 'crypto';
import { RSS_PATH, JSON_FEED_PATH, loadData } from './site-content.mjs';
import { feedItems } from './feed.mjs';
import { expectedPages, auditPage, auditArticles, auditFallback, auditRss, auditJsonFeed } from './seo-guard.mjs';

const base = (process.argv[2] || '').replace(/\/+$/, '');
if (!/^https?:\/\/[^/]+$/.test(base)) {
  console.error('使い方: node scripts/check-live.mjs <配信元>   例: http://localhost:4321');
  process.exit(2);
}

async function get(path) {
  const res = await fetch(base + path, {
    redirect: 'manual',
    headers: { 'User-Agent': 'static-html-check' },
    signal: AbortSignal.timeout(20000),
  });
  return { status: res.status, type: res.headers.get('content-type') || '', location: res.headers.get('location'), body: await res.text() };
}

const findings = [];
const fail = (detail) => findings.push({ rule: 'GET', detail });

/** 200 で取れたら応答を、取れなければ null（理由は findings に入れる）。 */
async function fetchOk(path) {
  let r;
  try {
    r = await get(path);
  } catch (e) {
    fail(`${path}: 取得できない — ${e.message}`);
    return null;
  }
  if (r.status === 200) return r;
  const hint = r.status === 401 || r.status === 403 ? '（Preview の閲覧保護が有効なら、外すか bypass が要る）' : r.location ? `（→ ${r.location}）` : '';
  fail(`${path}: HTTP ${r.status}${hint}`);
  return null;
}

const pages = expectedPages();
const articles = [];
const digests = new Map();
for (const page of pages) {
  const r = await fetchOk(page.label);
  if (!r) {
    console.log(`✗ ${page.label}`);
    continue;
  }
  const found = auditPage(r.body, page);
  findings.push(...found);
  digests.set(page.label, createHash('sha256').update(r.body).digest('hex'));
  if (page.article) articles.push({ ...page, ...page.article, html: r.body });
  console.log(`${found.length ? '✗' : '✓'} ${page.label}`);
}
findings.push(...auditArticles(articles));

const distinct = new Set(digests.values()).size;
if (distinct !== digests.size) {
  findings.push({ rule: 'SAME', detail: `取れた ${digests.size} ページのうち、中身が違うのは ${distinct} 通りだけ（同じ HTML が複数の URL に返っている）` });
}

const stray = await fetchOk('/__no-such-page__');
if (stray) {
  const found = auditFallback(stray.body);
  findings.push(...found);
  console.log(`${found.length ? '✗' : '✓'} /__no-such-page__（実在しないパス → 素の SPA）`);
}

const links = feedItems({ data: loadData() }).map((i) => i.url);
const feeds = [
  [RSS_PATH, /^(application\/(rss\+xml|xml)|text\/xml)\b/, auditRss],
  [JSON_FEED_PATH, /^application\/(feed\+json|json)\b/, auditJsonFeed],
];
for (const [path, typeOk, audit] of feeds) {
  const r = await fetchOk(path);
  if (!r) {
    console.log(`✗ ${path}`);
    continue;
  }
  const found = audit(r.body, { links });
  if (!typeOk.test(r.type)) found.push({ rule: 'F3', detail: `${path}: Content-Type が ${r.type || '無い'}` });
  findings.push(...found);
  console.log(`${found.length ? '✗' : '✓'} ${path}（${r.type}）`);
}

if (findings.length) {
  console.error(`✗ check-live — ${base}: 想定と違う点が ${findings.length} 件`);
  for (const f of findings) console.error(`  [${f.rule}] ${f.detail}`);
  process.exit(1);
}
console.log(`✓ check-live — ${base}: ${pages.length} ページ（中身は ${distinct} 通り）・実在しないパス・フィード 2 本、すべて想定どおり`);
