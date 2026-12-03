#!/usr/bin/env node
/**
 * dist/rss.xml（RSS 2.0）と dist/feed.json（JSON Feed 1.1）を書き出す。日本語のみ。
 *
 * 🔴 なぜ要るのか
 * 記事を足しても、それを「新着」として受け取れる口が無かった（/rss.xml は SPA の総受けが
 * 返す HTML だった）。フィードがあれば、読む側（フィードリーダーや取得ツール）が
 * 新しい記事を機械的に知れる。
 *
 * 出どころは public/data/articles.json（並び・日付・タグ・外部 URL）と blog_posts.json（本文）。
 *   内部記事 … リンクはこのサイトの記事 URL、説明は **本文の冒頭**（最初の段落）
 *   外部記事 … リンクは Qiita / Zenn などの外部 URL、説明は articles.json の要約
 * 題・説明は足さない。フィード自体の題と説明は /articles のものをそのまま使う。
 *
 * 日付はデータに日までしか無い。時刻は分からないので、その日の 00:00（日本時間）と書く
 * （RSS の pubDate は時刻つきの形しか許さない）。日付が読めない記事には日付を付けない。
 * 中身が同じなら出力も同じになるよう、lastBuildDate は「いちばん新しい記事の日付」にする。
 *
 * 使い方: node scripts/feed.mjs [--dist <dir>]（prerender.mjs の後、seo-guard.mjs の前）
 */
import { writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { SITE_URL } from '../lib/siteMeta.mjs';
import { distDirFrom } from './static-routes.mjs';
import {
  ROOT,
  RSS_PATH,
  JSON_FEED_PATH,
  esc,
  loadWording,
  loadData,
  articleEntries,
  leadOf,
  feedChannel,
} from './site-content.mjs';

/** フィードに出す記事。新しい順（同じ日は articles.json の並び）。日付の無いものは末尾。 */
export function feedItems(ctx) {
  return articleEntries(ctx.data)
    .filter((e) => e.linkable)
    .map((e, order) => ({
      url: e.url,
      title: (e.internal ? e.post.ja?.title : '') || e.title.ja || '',
      text: (e.internal ? leadOf(e.post.ja?.content) : '') || e.summary.ja || '',
      dateISO: e.dateISO,
      tags: e.tags,
      order,
    }))
    .filter((i) => i.title)
    .sort((a, b) => (b.dateISO || '').localeCompare(a.dateISO || '') || a.order - b.order);
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-03-01" → "Sun, 01 Mar 2026 00:00:00 +0900"（その日の 0 時・日本時間）。 */
export function rfc822(dateISO) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const day = DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${day}, ${String(d).padStart(2, '0')} ${MONTHS[m - 1]} ${y} 00:00:00 +0900`;
}

/** XML に書ける形へ。XML 1.0 で許されない制御文字は落とす。 */
const xml = (s) => esc(String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''));

export function buildRss(items, channel) {
  const newest = items.find((i) => i.dateISO);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${xml(channel.title)}</title>`,
    `    <link>${xml(channel.link)}</link>`,
    `    <description>${xml(channel.description)}</description>`,
    `    <language>${xml(channel.language)}</language>`,
    newest ? `    <lastBuildDate>${rfc822(newest.dateISO)}</lastBuildDate>` : null,
    `    <atom:link href="${xml(`${SITE_URL}${RSS_PATH}`)}" rel="self" type="application/rss+xml" />`,
    ...items.flatMap((i) => [
      '    <item>',
      `      <title>${xml(i.title)}</title>`,
      `      <link>${xml(i.url)}</link>`,
      `      <guid isPermaLink="true">${xml(i.url)}</guid>`,
      i.dateISO ? `      <pubDate>${rfc822(i.dateISO)}</pubDate>` : null,
      i.text ? `      <description>${xml(i.text)}</description>` : null,
      ...i.tags.map((t) => `      <category>${xml(t)}</category>`),
      '    </item>',
    ]),
    '  </channel>',
    '</rss>',
    '',
  ]
    .filter((line) => line !== null)
    .join('\n');
}

export function buildJsonFeed(items, channel, wording) {
  return {
    version: 'https://jsonfeed.org/version/1.1',
    title: channel.title,
    home_page_url: channel.link,
    feed_url: `${SITE_URL}${JSON_FEED_PATH}`,
    description: channel.description,
    language: channel.language,
    authors: [{ name: wording.authorName, url: SITE_URL }],
    items: items.map((i) => ({
      id: i.url,
      url: i.url,
      title: i.title,
      // JSON Feed は本文（content_text か content_html）が必須。冒頭が無い記事は題を入れる。
      content_text: i.text || i.title,
      ...(i.dateISO ? { date_published: `${i.dateISO}T00:00:00+09:00` } : {}),
      ...(i.tags.length ? { tags: i.tags } : {}),
    })),
  };
}

export function writeFeeds(dist = join(ROOT, 'dist')) {
  if (!existsSync(dist)) throw new Error(`${dist} が無い（先に vite build を）`);
  const ctx = { wording: loadWording(), data: loadData() };
  const items = feedItems(ctx);
  if (!items.length) throw new Error('フィードに出せる記事が 0 本（public/data/articles.json を確認）');
  const channel = feedChannel(ctx);
  writeFileSync(join(dist, RSS_PATH), buildRss(items, channel));
  writeFileSync(join(dist, JSON_FEED_PATH), `${JSON.stringify(buildJsonFeed(items, channel, ctx.wording), null, 2)}\n`);
  const internal = items.filter((i) => i.url.startsWith(SITE_URL)).length;
  console.log(`✓ feed — rss.xml / feed.json に ${items.length} 本（このサイトの記事 ${internal} + 外部 ${items.length - internal}）`);
  return items.length;
}

if (process.argv[1] && process.argv[1].endsWith('feed.mjs')) {
  try {
    writeFeeds(distDirFrom(process.argv, join(ROOT, 'dist')));
  } catch (e) {
    console.error(`✗ feed — ${e.message}`);
    process.exit(1);
  }
}
