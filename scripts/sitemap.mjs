/**
 * sitemap.xml を書き出す。**唯一の生成器。**
 *
 * 🔴 なぜ独立したスクリプトなのか
 *
 * 1. `vite-plugin-sitemap` の i18n は `suffix`(/about/en) か `prefix`(/en/about)
 *    しか出せない。このサイトは言語を `?lang=xx` のクエリで持つ（lib/router.ts）ため、
 *    プラグインに任せると **存在しないURL** を検索エンジンに渡すことになる
 *    （SPA のフォールバックがどんなパスにも 200 を返すので、404 では気づけない）。
 *
 * 2. `vercel.json` に buildCommand が無く、Vercel は package.json の `build` を実行する。
 *    prerender の中に置くと **本番ビルドでは一度も走らない**。だから `build` に組み込む。
 *
 * ルート一覧はここが正典。prerender.mjs と components/Seo.tsx もここから読む。
 */
import { writeFileSync, readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

// 🔴 ルート・言語・実在言語の表は lib/siteMeta.mjs が正典。ここでは持たない。
//    components/Seo.tsx も同じものを読むので、申告と描画が必ず一致する。
import {
  SITE_URL,
  routes,
  languages,
  DEFAULT_LANG,
  langsFor,
  urlFor,
  pagePairs,
  ARTICLE_LANGS,
  articleRoute,
} from '../lib/siteMeta.mjs';

import { staticPathFor, SPA_FALLBACK, listedFiles, auditRouting } from './static-routes.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

// prerender.mjs が従来どおり import できるよう、そのまま再輸出する。
export { SITE_URL, routes, languages, DEFAULT_LANG, langsFor, urlFor, pagePairs };

/**
 * 記事詳細の slug 一覧。public/data/blog_posts.json が正典。
 * ここで読むのは node 側だけ（アプリ側は自分が開いている記事しか要らない）。
 */
export function articleSlugs() {
  const f = join(__dirname, '..', 'public', 'data', 'blog_posts.json');
  if (!existsSync(f)) return [];
  const data = JSON.parse(readFileSync(f, 'utf-8'));
  return (data.posts || []).map((p) => p.slug).filter(Boolean);
}

/**
 * 生成・申告すべき (ルート, 言語) の全組。固定ページ + 記事詳細。
 *
 * 記事は 6 本 × 日英 = 12 ページ。以前は URL を持たず（React の state だけ）、
 * **検索にも AI にも 1 文字も存在していなかった**。
 */
export function allPagePairs() {
  const articles = articleSlugs().flatMap((slug) =>
    ARTICLE_LANGS.map((lang) => ({ route: articleRoute(slug), lang }))
  );
  return [...pagePairs(), ...articles];
}

/** 記事詳細を含めた、そのルートの実在言語。 */
function langsForAny(route) {
  return route.startsWith('/articles/') ? ARTICLE_LANGS : langsFor(route);
}

export function buildSitemap() {
  const today = new Date().toISOString().slice(0, 10);
  const entries = [];

  const allRoutes = [...routes, ...articleSlugs().map(articleRoute)];
  for (const route of allRoutes) {
    const avail = langsForAny(route);
    for (const lang of avail) {
      // 代替言語は「実在する言語」だけ。1言語しか無いルートでは hreflang を出さない
      // （自分1件だけの hreflang は情報量ゼロで、誤解のもとになる）。
      const alts =
        avail.length > 1
          ? avail
              .map((l) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${urlFor(route, l)}" />`)
              .concat([
                `    <xhtml:link rel="alternate" hreflang="x-default" href="${urlFor(route, DEFAULT_LANG)}" />`,
              ])
              .join('\n')
          : null;

      entries.push(
        [
          '  <url>',
          `    <loc>${urlFor(route, lang)}</loc>`,
          `    <lastmod>${today}</lastmod>`,
          `    <changefreq>${route === '/' ? 'weekly' : 'monthly'}</changefreq>`,
          `    <priority>${route === '/' ? '1.0' : '0.8'}</priority>`,
          alts,
          '  </url>',
        ]
          .filter(Boolean)
          .join('\n')
      );
    }
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
    '        xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    entries.join('\n'),
    '</urlset>',
    '',
  ].join('\n');
}


/**
 * 🔴 vercel.json の rewrites が、全ページをそれぞれの静的 HTML へ届けるかを検査する。
 *
 * `vercel.json` は Vercel が **ビルド前に** 読むため、この表から自動生成できない。
 * つまり手で書いた rewrite と `LANG_AVAILABILITY` は、放っておくと必ずズレる。
 * ズレると `?lang=en` が日本語のHTMLを返し、しかも **何のエラーも出ない**
 * （sitemap と hreflang は正しいままなので、外からは気づけない）。
 *
 * だからビルドを止める。静かに壊れるより、うるさく落ちる方がいい。
 *
 * 見るのは「rewrite の行があるか」ではなく「その URL を要求したら、どのファイルが返るか」
 * （scripts/static-routes.mjs が Vercel と同じ順で読む）。ここは生成の前に走るので、
 * 「置かれるはずのファイルが在るとしたら」で確かめる。実物での確かめは seo-guard.mjs が最後にする。
 * 記事は `/articles/:slug` の型で受けているので、記事を足しても vercel.json は触らなくてよい。
 */
export function checkVercelRewrites() {
  const vercelPath = join(__dirname, '..', 'vercel.json');
  if (!existsSync(vercelPath)) return;
  const cfg = JSON.parse(readFileSync(vercelPath, 'utf-8'));
  const pairs = allPagePairs();
  const planned = listedFiles([...pairs.map(({ route, lang }) => staticPathFor(route, lang)), SPA_FALLBACK]);
  const problems = auditRouting(cfg, pairs, planned);

  // 実在しない言語版を名指しする rewrite は、先が作られないので害は無いが、表とのズレの印。
  const known = new Set(pairs.map(({ route, lang }) => `${route}|${lang}`));
  for (const r of cfg.rewrites || []) {
    const lang = (r.has || []).find((h) => h.type === 'query' && h.key === 'lang')?.value;
    if (typeof lang !== 'string' || /[:(]/.test(r.source) || !/^[a-z-]+$/i.test(lang)) continue;
    if (!known.has(`${r.source}|${lang}`)) problems.push(`${r.source}?lang=${lang} の rewrite があるが、その言語版は実在しない（余分）`);
  }
  if (problems.length) {
    throw new Error(
      'vercel.json の rewrites が、静的 HTML の置き場所（scripts/static-routes.mjs）と合っていません。\n' +
        problems.map((p) => `  - ${p}`).join('\n') +
        '\n  → vercel.json の rewrites を直してください（総受けの /(.*) は最後に置くこと）。'
    );
  }
}


/**
 * llms.txt / llms-full.txt に、全記事の URL が載っているかを見る。
 *
 * これらは AI に向けた案内板で、prose を含む手書きのファイルなので
 * 自動生成はしない。だが記事を足したときに載せ忘れると、
 * **AI から見て「その記事は存在しない」**ことになる。
 * ビルドは止めず、警告だけ出す（内容は人が書くべきものなので）。
 */
function warnStaleLlmsTxt() {
  const slugs = articleSlugs();
  if (!slugs.length) return;
  for (const name of ['llms.txt', 'llms-full.txt']) {
    const f = join(__dirname, '..', 'public', name);
    if (!existsSync(f)) continue;
    const body = readFileSync(f, 'utf-8');
    const missing = slugs.filter((s) => !body.includes(`/articles/${s}`));
    if (missing.length) {
      console.warn(
        `⚠ public/${name} に未掲載の記事が ${missing.length} 本あります（AI からは存在しないことになります）:`
      );
      missing.forEach((s) => console.warn(`    /articles/${s}`));
    }
  }
}

export function writeSitemap(distDir = join(__dirname, '..', 'dist')) {
  checkVercelRewrites();
  warnStaleLlmsTxt();
  const xml = buildSitemap();
  writeFileSync(join(distDir, 'sitemap.xml'), xml);
  const pairs = allPagePairs();
  const arts = articleSlugs().length;
  console.log(
    `✓ sitemap.xml — ${pairs.length} URL（固定 ${routes.length} ページ + 記事 ${arts} 本 × ${ARTICLE_LANGS.length} 言語）`
  );
  return pairs.length;
}

// 直接実行されたときだけ書き出す（import 時は何もしない）
if (process.argv[1] && process.argv[1].endsWith('sitemap.mjs')) {
  writeSitemap();
}
