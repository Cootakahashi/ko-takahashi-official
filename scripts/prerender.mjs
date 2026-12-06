#!/usr/bin/env node
/**
 * ビルド後に、ページごとの静的 HTML を書き出す（依存なし・ブラウザなし）。
 *
 * 🔴 なぜ要るのか
 * このサイトは SPA で、どの URL にも同じ index.html（<div id="root"></div> だけ）が返っていた。
 * 題・説明・canonical・本文は JS が後から描く。JS を動かさない読み手（リンクのプレビュー、
 * AI の取得、多くのクローラー）には、全ページが同じ空の 1 枚に見えていた。
 *
 * 以前のこのファイルは Puppeteer でブラウザを起こして描画結果を保存する作りで、
 * 本番のビルド（package.json の build）からは一度も呼ばれていなかった。
 * ここでは dist/index.html を雛形に、出どころのデータから直接 HTML を組む:
 *   <head>  題・説明・canonical・hreflang・og:*（記事は Article の JSON-LD）
 *   #root   題と説明（記事は本文、/articles は一覧）+ ページ間のリンク
 * 文言は scripts/site-content.mjs が既存の出どころから読む。ここでは文を作らない。
 *
 * 置き場所は scripts/static-routes.mjs（全ページ dist/_lang/<言語>/…、総受けは dist/200.html）。
 *
 * 🔴 JS が動く読み手には、今までと同じに見えること
 *   - index.tsx は createRoot().render() で、#root の中身を最初の描画で丸ごと置き換える。
 *   - それまでの間に素の HTML が一瞬見えないよう、<head> の 1 行のスクリプトが <html> に
 *     class="js" を付け、CSS が #root の静的ブロックを畳む（JS が無ければ付かない = 見える）。
 *   - JS は有効なのにアプリが立ち上がらなかったとき（古い端末・読み込み失敗）は、
 *     8 秒後に CSS だけで静的ブロックを出す。白い画面のままにしない。
 *   - data-rh="true" を付けたタグは react-helmet-async が「自分のもの」として引き取る
 *     （同じ内容なら残し、違えば置き換える）ので、canonical や og:* が 2 本並ぶことはない。
 *
 * 使い方: node scripts/prerender.mjs [--dist <dir>]（vite build と sitemap.mjs の後）
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'fs';
import { join, dirname } from 'path';
import { SITE_URL, DEFAULT_LANG, routes, langsFor, articleRoute } from '../lib/siteMeta.mjs';
import { allPagePairs } from './sitemap.mjs';
import { staticPathFor, publicPathFor, SPA_FALLBACK, distDirFrom } from './static-routes.mjs';
import {
  ROOT,
  PERSON_ID,
  OG_IMAGE_PATH,
  RSS_PATH,
  JSON_FEED_PATH,
  esc,
  loadWording,
  loadData,
  describePage,
  articleEntries,
  renderBlocks,
  feedChannel,
} from './site-content.mjs';

/**
 * ページ間のリンクの名前。新しい言い方は作らず、画面と JSON-LD が既に使っている呼び名を使う
 * （App.tsx のロゴとフッター、components/Seo.tsx の BreadcrumbList）。
 */
const NAV_LABEL = {
  '/': 'Ko Takahashi',
  '/about': 'About',
  '/story': 'My Story',
  '/articles': 'Articles',
  '/schedule': 'Schedule',
  '/links': 'Links',
};

/**
 * 静的ブロックの見た目と、JS が動くときの畳み方。色は足さない（文字色を継ぐ）。
 * 余白を内側の要素に持たせているのは、外側を height:0 にしたとき高さが残らないようにするため。
 */
const STATIC_CSS = [
  '.js #root>[data-static]{height:0;overflow:hidden;visibility:hidden;animation:static-late 1ms linear 8s forwards}',
  '@keyframes static-late{to{height:auto;visibility:visible}}',
  '[data-static]{max-width:44rem;margin:0 auto;line-height:1.9}',
  '[data-static]>*{padding-left:1.25rem;padding-right:1.25rem}',
  '[data-static]>main{padding-top:3rem}',
  '[data-static]>nav{margin-top:3rem;padding-top:1.5rem;padding-bottom:4rem;border-top:1px solid}',
  '[data-static] h1{font-size:1.75rem;line-height:1.4;font-weight:700;margin:0 0 1rem}',
  '[data-static] h2{font-size:1.25rem;line-height:1.5;font-weight:700;margin:2.5rem 0 .75rem}',
  '[data-static] p,[data-static] ul,[data-static] blockquote,[data-static] pre,[data-static] figure{margin:0 0 1.25rem}',
  '[data-static] ul{list-style:disc;padding-left:1.5rem}',
  '[data-static] blockquote{border-left:2px solid;padding-left:1rem;font-style:italic}',
  '[data-static] pre{overflow-x:auto;padding:1rem;border:1px solid;font-size:.875rem;line-height:1.6}',
  '[data-static] a{text-decoration:underline}',
  '[data-static] nav ul,[data-static] .static-list{list-style:none;padding-left:0}',
  '[data-static] nav li{display:inline-block;margin-right:1.25rem}',
  '[data-static] .static-meta{font-size:.875rem;opacity:.75}',
].join('');

// ─── <head> ─────────────────────────────────────────────────────────────────

/** 記事の JSON-LD。mainEntityOfPage はその記事自身の URL（一覧の /articles ではない）。 */
export function articleJsonLd(page, wording) {
  const date = page.article.entry?.dateISO;
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: page.title,
    description: page.description,
    ...(date ? { datePublished: date } : {}),
    inLanguage: page.lang,
    author: { '@type': 'Person', '@id': PERSON_ID, name: wording.authorName, url: SITE_URL },
    mainEntityOfPage: { '@type': 'WebPage', '@id': page.canonical },
  };
}

export function headHtml(page, ctx) {
  const rh = ' data-rh="true"';
  const feed = feedChannel(ctx);
  const tags = [
    // 雛形（index.html）のコメントは「ページごとのタグはここに置かない」と言っている。
    // それは手で書く話で、ここから下はビルドが書いたもの、と HTML を読む人に分かるようにしておく。
    '<!-- ↓ ビルド時に scripts/prerender.mjs が書いた、このページ自身の題・説明・canonical ほか。JS が動けば react-helmet-async が引き取る -->',
    `<title>${esc(page.title)}</title>`,
    `<meta name="description" content="${esc(page.description)}"${rh} />`,
    `<link rel="canonical" href="${esc(page.canonical)}"${rh} />`,
    ...page.alternates.map((a) => `<link rel="alternate" hreflang="${a.lang}" href="${esc(a.href)}"${rh} />`),
    `<meta property="og:type" content="${page.ogType}"${rh} />`,
    `<meta property="og:title" content="${esc(page.title)}"${rh} />`,
    `<meta property="og:description" content="${esc(page.description)}"${rh} />`,
    `<meta property="og:image" content="${esc(page.image)}"${rh} />`,
    `<meta property="og:url" content="${esc(page.canonical)}"${rh} />`,
    `<meta name="twitter:card" content="summary_large_image"${rh} />`,
  ];
  if (page.kind === 'article') {
    // `<` を逃がすのは、本文由来の文字列に </script> が入っても閉じタグにならないようにするため。
    const json = JSON.stringify(articleJsonLd(page, ctx.wording)).replace(/</g, '\\u003c');
    tags.push(`<script type="application/ld+json"${rh}>${json}</script>`);
  }
  // ここから下は data-rh を付けない = Helmet は触らない（ページを移っても残ってよいもの）。
  tags.push(
    `<link rel="alternate" type="application/rss+xml" title="${esc(feed.title)}" href="${RSS_PATH}" />`,
    `<link rel="alternate" type="application/feed+json" title="${esc(feed.title)}" href="${JSON_FEED_PATH}" />`,
    `<script>document.documentElement.classList.add('js')</script>`,
    `<style>${STATIC_CSS}</style>`
  );
  return tags.join('\n    ');
}

// ─── #root の中身 ───────────────────────────────────────────────────────────

/** そのページの言語のまま行ける先はその言語へ、無ければ日本語版へ。 */
function navHtml(page) {
  const items = routes.map((r) => {
    const lang = langsFor(r).includes(page.lang) ? page.lang : DEFAULT_LANG;
    return `<li><a href="${esc(publicPathFor(r, lang))}">${esc(NAV_LABEL[r] || r.slice(1))}</a></li>`;
  });
  return `<nav aria-label="Main navigation"><ul>${items.join('')}</ul></nav>`;
}

/** 別言語版への行き来（実在する言語だけ）。表示は画面の切替と同じ、言語コードの大文字。 */
function languagesHtml(page) {
  const alts = page.alternates.filter((a) => a.lang !== 'x-default');
  if (alts.length < 2) return '';
  const route = page.route;
  const items = alts.map((a) =>
    a.lang === page.lang
      ? `<span aria-current="page">${a.lang.toUpperCase()}</span>`
      : `<a href="${esc(publicPathFor(route, a.lang))}" hreflang="${a.lang}" lang="${a.lang}">${a.lang.toUpperCase()}</a>`
  );
  return `<p class="static-meta">${items.join(' | ')}</p>`;
}

function articleHtml(page, ctx) {
  const { content, entry } = page.article;
  const meta = [];
  if (entry?.date) meta.push(entry.dateISO ? `<time datetime="${entry.dateISO}">${esc(entry.date)}</time>` : esc(entry.date));
  meta.push(esc(ctx.wording.byline));
  const tags = entry?.tags?.length ? `\n<p class="static-meta">${entry.tags.map(esc).join(' / ')}</p>` : '';
  return [
    '<article>',
    `<h1>${esc(page.title)}</h1>`,
    `<p class="static-meta">${meta.join(' | ')}</p>${tags}`,
    renderBlocks(content.content),
    '</article>',
    `<p><a href="${esc(publicPathFor('/articles', DEFAULT_LANG))}">${esc(NAV_LABEL['/articles'])}</a></p>`,
  ].join('\n');
}

function articleListHtml(page, ctx) {
  const pick = (text) => text[page.lang] || text[DEFAULT_LANG] || '';
  const items = articleEntries(ctx.data)
    .filter((e) => e.linkable)
    .map((e) => {
      const href = e.internal ? publicPathFor(articleRoute(e.slug), DEFAULT_LANG) : e.url;
      const meta = [];
      if (e.date) meta.push(e.dateISO ? `<time datetime="${e.dateISO}">${esc(e.date)}</time>` : esc(e.date));
      if (!e.internal) meta.push(esc(e.platform));
      return [
        '<li>',
        `<h2><a href="${esc(href)}">${esc(pick(e.title))}</a></h2>`,
        meta.length ? `<p class="static-meta">${meta.join(' | ')}</p>` : '',
        pick(e.summary) ? `<p>${esc(pick(e.summary))}</p>` : '',
        '</li>',
      ]
        .filter(Boolean)
        .join('\n');
    });
  return [`<h1>${esc(page.title)}</h1>`, `<p>${esc(page.description)}</p>`, `<ul class="static-list">\n${items.join('\n')}\n</ul>`].join('\n');
}

export function bodyHtml(page, ctx) {
  const main =
    page.kind === 'article'
      ? articleHtml(page, ctx)
      : page.kind === 'articles'
        ? articleListHtml(page, ctx)
        : `<h1>${esc(page.title)}</h1>\n<p>${esc(page.description)}</p>`;
  // 題と説明が日本語しか無いページを別言語の URL で出すときは、その旨を要素に書く。
  const textLang = page.textLang !== page.lang ? ` lang="${page.textLang}"` : '';
  const langs = languagesHtml(page);
  return [
    `<div data-static="${page.kind}">`,
    `<main${textLang}>`,
    main,
    langs,
    '</main>',
    navHtml(page),
    '</div>',
  ]
    .filter(Boolean)
    .join('\n');
}

// ─── 雛形へはめ込む ─────────────────────────────────────────────────────────

/**
 * vite が作った index.html に、1 ページぶんの head と本文をはめる。
 * 雛形の形が想定と違えば止める（<title> が 2 つある、#root が無い、など）。
 * 置換はすべて関数で返す（本文に `$1` や `$&` が入っていても置換記号として読まれないように）。
 */
export function applyToTemplate(template, { lang, head, body }) {
  const headEnd = template.indexOf('</head>');
  if (headEnd === -1) throw new Error('雛形に </head> が無い');
  let top = template.slice(0, headEnd);
  const rest = template.slice(headEnd);

  const htmlTag = /<html\b[^>]*>/i.exec(top);
  if (!htmlTag) throw new Error('雛形に <html> が無い');
  const langAttr = /\blang=("[^"]*"|'[^']*'|[^\s>]+)/;
  const newHtmlTag = langAttr.test(htmlTag[0])
    ? htmlTag[0].replace(langAttr, () => `lang="${lang}"`)
    : htmlTag[0].replace(/^<html/i, () => `<html lang="${lang}"`);
  top = top.replace(htmlTag[0], () => newHtmlTag);

  const titles = top.match(/<title>[\s\S]*?<\/title>/gi) || [];
  if (titles.length !== 1) throw new Error(`雛形の <head> に <title> が ${titles.length} 個ある（1 個のはず）`);
  top = top.replace(titles[0], () => head);

  const roots = rest.match(/<div id="root">\s*<\/div>/g) || [];
  if (roots.length !== 1) throw new Error(`雛形に空の <div id="root"></div> が ${roots.length} 個ある（1 個のはず）`);
  const bodyOpen = /<body\b[^>]*>/i.exec(rest);
  if (!bodyOpen) throw new Error('雛形に <body> が無い');
  const bodyStart = bodyOpen.index + bodyOpen[0].length;
  const rootAt = rest.indexOf(roots[0]);
  const before = rest.slice(bodyStart, rootAt);
  const after = rest.slice(rootAt + roots[0].length);
  const filledRoot = `<div id="root">${body}</div>`;

  // #root の前にあるのが <noscript> とコメントだけなら、#root の後ろへ送る。
  // 中身は 1 文字も変えない。そのページの本文を先に、全ページ共通の紹介を後に読ませるため
  // （JS が動く読み手には <noscript> は元から描かれないので、順番は関係ない）。
  const onlyNoscript =
    /<noscript>/i.test(before) &&
    before.replace(/<!--[\s\S]*?-->/g, '').replace(/<noscript>[\s\S]*?<\/noscript>/gi, '').trim() === '';
  const bodyPart = onlyNoscript
    ? `\n    ${filledRoot}\n${before.replace(/^\s*\n/, '').trimEnd()}`
    : `${before}${filledRoot}`;

  const out = top + rest.slice(0, bodyStart) + bodyPart + after;
  for (const block of template.match(/<noscript>[\s\S]*?<\/noscript>/gi) || []) {
    if (!out.includes(block)) throw new Error('雛形の <noscript> が出力から欠けた（消してはいけない）');
  }
  return out;
}

export function renderPage(template, page, ctx) {
  return applyToTemplate(template, { lang: page.lang, head: headHtml(page, ctx), body: bodyHtml(page, ctx) });
}

// ─── 書き出し ───────────────────────────────────────────────────────────────

export function prerender(dist = join(ROOT, 'dist')) {
  const indexFile = join(dist, 'index.html');
  const fallbackFile = join(dist, SPA_FALLBACK);
  // 2 回目以降（index.html を 200.html に移した後）でも同じ結果になるように、雛形はどちらからでも読む。
  const templateFile = existsSync(indexFile) ? indexFile : fallbackFile;
  if (!existsSync(templateFile)) throw new Error(`${indexFile} が無い（先に vite build を）`);
  if (!existsSync(join(dist, OG_IMAGE_PATH))) throw new Error(`og:image の実体 ${OG_IMAGE_PATH} が dist に無い`);
  const template = readFileSync(templateFile, 'utf-8');
  const ctx = { wording: loadWording(), data: loadData() };

  const skipped = articleEntries(ctx.data).filter((e) => !e.linkable);
  if (skipped.length) {
    console.warn(`⚠ articles.json の ${skipped.length} 件は張れる先が無いので、静的な一覧に出しません: ${skipped.map((e) => e.id).join(', ')}`);
  }

  rmSync(join(dist, '_lang'), { recursive: true, force: true });
  const pairs = allPagePairs();
  for (const { route, lang } of pairs) {
    const html = renderPage(template, describePage(route, lang, ctx), ctx);
    const out = join(dist, staticPathFor(route, lang));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, html);
  }

  // 総受け: vite の index.html を 1 文字も変えずに置く。公開パスと同じ場所の index.html は消す
  // （残すと / がそれで返り、/?lang=en などの rewrite に届かない — static-routes.mjs の冒頭）。
  writeFileSync(fallbackFile, template);
  if (existsSync(indexFile)) rmSync(indexFile);

  const articles = pairs.filter((p) => p.route.startsWith('/articles/')).length;
  console.log(
    `✓ prerender — ${pairs.length} ページ（固定 ${pairs.length - articles} + 記事 ${articles}）を dist/_lang/ に、総受けを dist${SPA_FALLBACK} に`
  );
  return pairs.length;
}

if (process.argv[1] && process.argv[1].endsWith('prerender.mjs')) {
  try {
    prerender(distDirFrom(process.argv, join(ROOT, 'dist')));
  } catch (e) {
    console.error(`✗ prerender — ${e.message}`);
    process.exit(1);
  }
}
