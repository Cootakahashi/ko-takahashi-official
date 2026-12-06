#!/usr/bin/env node
/**
 * SEO Guard — 初歩的な SEO ミスを **ビルドの時点で** 落とす。
 *
 * 🔴 2026-08-19〜08-31、canonical と og:url が別人の ko-takahashi.com を
 *    `index, follow` で指したまま 12 日間本番に居た。気づいたのは人の目視。
 *    2026-09-12 に姉妹サイト（gcf.works / matsuri.group）でも同型の事故が 3 件見つかった。
 *    どれも「マージ時点で機械が見ていれば、本番に出なかった」。
 *
 * このサイトは SPA だが、最初の HTML はビルド時に scripts/prerender.mjs がページごとに書き出す
 * （JS を動かさない読み手にも、題・説明・canonical・本文が届くように）。JS が動けば、
 * 同じ値を Helmet が引き取る。検査は次の 4 層で行う:
 *   ソース層   : canonical / hreflang / og:url / Sitemap: に書かれた絶対 URL のホスト
 *                + ko-takahashi.* の絶対 URL 直書き（SITE_URL 以外の定義）
 *   成果物層   : dist/sitemap.xml の <loc> と hreflang（自ホスト・実在ルート・実在言語・件数）
 *                + 静的 HTML の canonical / noindex との整合
 *   静的 HTML  : sitemap に載る全ページについて、ファイルが在り、vercel.json がそこへ届け、
 *                最初の HTML に canonical が 1 つだけ（自分自身）・題・説明・本文が入っていること
 *   フィード   : dist/rss.xml が XML として読めること、dist/feed.json、両者への案内と Content-Type
 *
 * 使い方:
 *   node scripts/seo-guard.mjs               # build の最後に走る（違反があれば exit 1 = デプロイされない）
 *   node scripts/seo-guard.mjs --self-test   # 壊れた入力で本当に落ちるかの陽性対照
 *   node scripts/seo-guard.mjs --scan <file> # 任意のファイルにソース層の規則だけ当てる
 *   node scripts/seo-guard.mjs --dist <dir>  # dist 以外の場所にある成果物を検査する
 *
 * ネットワークは使わない。数秒で終わる。誤検知を出したら二度と信用されないので、
 * 規則は「確実に間違い」と言えるものだけ。
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'fs';
import { join, dirname, relative } from 'path';
import { fileURLToPath } from 'url';
import {
  SITE_HOST,
  OWNED_HOSTS,
  routes,
  DEFAULT_LANG,
  langsFor,
  urlFor,
  ARTICLE_LANGS,
  articleRoute,
} from '../lib/siteMeta.mjs';
import { articleSlugs, allPagePairs } from './sitemap.mjs';
import {
  staticPathFor,
  publicPathFor,
  SPA_FALLBACK,
  auditRouting,
  diskFiles,
  listedFiles,
  headersFor,
  distDirFrom,
} from './static-routes.mjs';
import { PERSON_ID, RSS_PATH, JSON_FEED_PATH, esc, loadData } from './site-content.mjs';
import { feedItems } from './feed.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const DIST = distDirFrom(process.argv, join(ROOT, 'dist'));

// ─── 共通 ───────────────────────────────────────────────────────────────────

/** ホスト名。`www.` は接頭辞として扱う（文字集合で剥がすと web3dojo → eb3dojo になる）。 */
export function hostOf(url) {
  const m = /^https?:\/\/([^/:?#]+)/i.exec(url || '');
  return m ? m[1].toLowerCase() : '';
}
export function isOwnedHost(host) {
  return OWNED_HOSTS.includes((host || '').toLowerCase());
}
/** コメントを落とす。`https://` の `//` はコメントではない（`:` の直後は除外）。 */
export function stripComments(src) {
  return src
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(?<!:)\/\/[^\n]*/g, '');
}

// ─── ソース層 ───────────────────────────────────────────────────────────────

const URL_RE = /https?:\/\/[^\s"'`)}<>,]+/g;

/**
 * 規則 S1: canonical / hreflang / og:url / Sitemap: の行に書かれた絶対 URL は自ホスト。
 * 規則 S2: ko-takahashi.* の絶対 URL は SITE_URL 由来以外に書かない
 *          （= 別ドメイン ko-takahashi.com の再来を、文脈に関係なく落とす）。
 */
export function scanSource(src, file = '') {
  const findings = [];
  const lines = stripComments(src).split('\n');
  lines.forEach((ln, i) => {
    const urls = Array.from(ln.matchAll(URL_RE)).map((m) => m[0]);
    if (!urls.length) return;
    const metaCtx = /canonical|hreflang|hrefLang|x-default|og:url|Sitemap:/i.test(ln);
    for (const u of urls) {
      const h = hostOf(u);
      if (metaCtx && !isOwnedHost(h)) {
        findings.push({ rule: 'S1', file, line: i + 1, detail: `canonical/hreflang/og:url が自ホスト以外を指す → ${u}` });
      } else if (/(^|\.)ko-takahashi\./i.test(h) && !isOwnedHost(h)) {
        findings.push({ rule: 'S2', file, line: i + 1, detail: `似て非なるドメインの直書き → ${u}（正しくは ${SITE_HOST}）` });
      }
    }
  });
  return findings;
}

const SOURCE_FILES = ['index.html', 'App.tsx', 'config.ts', 'lib/siteMeta.mjs', 'public/robots.txt', 'public/humans.txt'];
function sourceFiles() {
  const out = SOURCE_FILES.map((f) => join(ROOT, f)).filter(existsSync);
  const comp = join(ROOT, 'components');
  if (existsSync(comp)) {
    for (const f of readdirSync(comp)) if (/\.(tsx?|jsx?)$/.test(f)) out.push(join(comp, f));
  }
  return out;
}

// ─── 成果物層 ───────────────────────────────────────────────────────────────

export function parseSitemap(xml) {
  const urls = [];
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const block = m[1];
    const loc = /<loc>([^<]+)<\/loc>/.exec(block)?.[1]?.trim();
    const alts = Array.from(block.matchAll(/hreflang="([^"]+)"\s+href="([^"]+)"/g)).map((a) => ({ lang: a[1], href: a[2] }));
    if (loc) urls.push({ loc, alts });
  }
  return urls;
}

/** prerender 済みならその HTML の場所（置き場所は scripts/static-routes.mjs が正）。無ければ null。 */
function prerenderedFile(route, lang) {
  const f = join(DIST, staticPathFor(route, lang));
  return existsSync(f) ? f : null;
}

/**
 * 規則 M1: <loc> と hreflang の href は自ホスト（正確に SITE_HOST。apex は 307 なので載せない）
 * 規則 M2: <loc> のパスは routes か記事ルートに実在し、?lang は実在言語
 * 規則 M3: prerender 済み HTML が noindex なら sitemap に載せない／その canonical は loc と一致
 * 規則 M4: 件数が下限（固定ページ + 記事、既定言語ぶん）未満なら静かな全損
 */
export function auditSitemap(urls, { knownRoutes, articleRoutes, minUrls, readHtml = prerenderedFile }) {
  const findings = [];
  if (urls.length < minUrls) {
    findings.push({ rule: 'M4', detail: `sitemap が ${urls.length} 件（下限 ${minUrls}）。生成器が空か、ルート表が消えている` });
  }
  const locs = new Set(urls.map((u) => u.loc));
  for (const { loc, alts } of urls) {
    const h = hostOf(loc);
    if (h !== SITE_HOST) {
      findings.push({ rule: 'M1', detail: `<loc> が自ホスト以外 → ${loc}` });
      continue;
    }
    let u;
    try { u = new URL(loc); } catch { findings.push({ rule: 'M1', detail: `URL として不正 → ${loc}` }); continue; }
    const route = u.pathname === '' ? '/' : u.pathname.replace(/\/$/, '') || '/';
    const lang = u.searchParams.get('lang') || DEFAULT_LANG;
    const isArticle = articleRoutes.includes(route);
    if (!knownRoutes.includes(route) && !isArticle) {
      findings.push({ rule: 'M2', detail: `実在しないパス（SPA は 200 を返すので soft-404 になる）→ ${loc}` });
      continue;
    }
    const avail = isArticle ? ARTICLE_LANGS : langsFor(route);
    if (!avail.includes(lang)) {
      findings.push({ rule: 'M2', detail: `${route} に ${lang} 版は実在しない（?lang=${lang} は日本語を返す）→ ${loc}` });
    }
    for (const a of alts) {
      if (!isOwnedHost(hostOf(a.href))) findings.push({ rule: 'M1', detail: `hreflang=${a.lang} が自ホスト以外 → ${a.href}` });
      else if (a.lang !== 'x-default' && !locs.has(a.href)) findings.push({ rule: 'M1', detail: `hreflang=${a.lang} の先が sitemap に無い → ${a.href}` });
    }
    const f = readHtml(route, lang);
    if (f) {
      const html = typeof f === 'string' && f.startsWith('<') ? f : readFileSync(f, 'utf-8');
      if (/<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(html)) {
        findings.push({ rule: 'M3', detail: `noindex のページが sitemap に載っている → ${loc}` });
      }
      const canon = /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i.exec(html)?.[1];
      if (canon && hostOf(canon) !== SITE_HOST) {
        findings.push({ rule: 'M3', detail: `prerender 済み HTML の canonical が自ホスト以外 → ${canon}（${loc}）` });
      }
    }
  }
  return findings;
}

function realInputs() {
  const articleRoutes = articleSlugs().map(articleRoute);
  return {
    knownRoutes: routes,
    articleRoutes,
    minUrls: routes.length + articleRoutes.length, // 既定言語ぶんは必ずある
  };
}

// ─── 静的 HTML（scripts/prerender.mjs の成果物）─────────────────────────────

/** タグの属性値。二重・一重のどちらの引用符でも読む（値の中の ' で切らない）。 */
function attr(tag, name) {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? (m[1] ?? m[2]) : undefined;
}
const unesc = (s) =>
  s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** 最初の HTML（JS を動かす前）の <head> から、検査に使う値を読む。コメントの中は見ない。 */
export function readHead(html) {
  const head = (/<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html)?.[1] ?? '').replace(/<!--[\s\S]*?-->/g, '');
  const all = (re) => Array.from(head.matchAll(re));
  const links = all(/<link\b[^>]*>/gi).map((m) => m[0]);
  const metas = all(/<meta\b[^>]*>/gi).map((m) => m[0]);
  const rel = (name) => links.filter((t) => (attr(t, 'rel') || '').toLowerCase() === name);
  const content = (key, name) => metas.filter((t) => attr(t, key) === name).map((t) => unesc(attr(t, 'content') ?? ''));
  return {
    lang: attr(/<html\b[^>]*>/i.exec(html)?.[0] ?? '', 'lang') ?? '',
    titles: all(/<title\b[^>]*>([\s\S]*?)<\/title>/gi).map((m) => unesc(m[1].trim())),
    descriptions: content('name', 'description'),
    canonicals: rel('canonical').map((t) => unesc(attr(t, 'href') ?? '')),
    hreflangs: rel('alternate')
      .filter((t) => attr(t, 'hreflang'))
      .map((t) => ({ lang: attr(t, 'hreflang'), href: unesc(attr(t, 'href') ?? '') })),
    feeds: rel('alternate').map((t) => attr(t, 'type')).filter(Boolean),
    ogUrls: content('property', 'og:url'),
    jsonLd: all(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi).map((m) => m[1]),
  };
}

/**
 * sitemap に載る全ページについて、最初の HTML が満たすべき値。
 * 生成器（prerender.mjs）の出力からではなく、ルート表とデータから直接作る。
 */
export function expectedPages(data = loadData()) {
  const posts = data.posts.posts || [];
  return allPagePairs().map(({ route, lang }) => {
    const isArticle = route.startsWith('/articles/');
    const langs = isArticle ? ARTICLE_LANGS : langsFor(route);
    const page = {
      route,
      lang,
      label: publicPathFor(route, lang),
      file: staticPathFor(route, lang),
      canonical: urlFor(route, lang),
      alternates:
        langs.length > 1
          ? [...langs.map((l) => ({ lang: l, href: urlFor(route, l) })), { lang: 'x-default', href: urlFor(route, DEFAULT_LANG) }]
          : [],
    };
    if (isArticle) {
      const post = posts.find((p) => articleRoute(p.slug) === route);
      const content = post?.[lang] || post?.[DEFAULT_LANG];
      const firstParagraph = (content?.content || []).find((b) => b.type === 'p' && b.text);
      page.article = {
        title: content?.title || '',
        // 本文が入っているかの目印: 最初の段落の頭 40 字。
        probe: firstParagraph ? Array.from(firstParagraph.text).slice(0, 40).join('') : '',
      };
    }
    return page;
  });
}

/**
 * 規則 P2: 最初の HTML に canonical がちょうど 1 つ・自ホスト・そのページ自身の URL。og:url も同じ
 *          （JS が後から別の URL に書き換える形は、検索エンジンに矛盾した申告になる）
 * 規則 P3: <title> と description が 1 つずつあって空でない／<html lang> がそのページの言語／
 *          hreflang が実在言語の組と一致（1 言語しか無いページでは出さない）
 * 規則 F3: フィード 2 本への案内（<link rel="alternate" type=…>）が 1 本ずつ
 */
export function auditPage(html, { label, canonical, lang, alternates }) {
  const f = [];
  const h = readHead(html);
  if (h.canonicals.length !== 1) f.push({ rule: 'P2', detail: `${label}: canonical が ${h.canonicals.length} 個（ちょうど 1 個のはず）` });
  else if (hostOf(h.canonicals[0]) !== SITE_HOST) f.push({ rule: 'P2', detail: `${label}: canonical が自ホスト以外 → ${h.canonicals[0]}` });
  else if (h.canonicals[0] !== canonical) f.push({ rule: 'P2', detail: `${label}: canonical が自分自身ではない → ${h.canonicals[0]}（正しくは ${canonical}）` });
  if (h.ogUrls.length !== 1 || h.ogUrls[0] !== canonical) {
    f.push({ rule: 'P2', detail: `${label}: og:url が canonical と一致しない（${h.ogUrls.join(' / ') || '無い'}）` });
  }
  if (h.titles.length !== 1 || !h.titles[0]) f.push({ rule: 'P3', detail: `${label}: <title> が ${h.titles.length} 個、または空` });
  if (h.descriptions.length !== 1 || !h.descriptions[0]) f.push({ rule: 'P3', detail: `${label}: description が ${h.descriptions.length} 個、または空` });
  if (h.lang !== lang) f.push({ rule: 'P3', detail: `${label}: <html lang="${h.lang}">（${lang} のはず。別言語の HTML が返っている）` });
  const key = (list) => list.map((a) => `${a.lang} ${a.href}`).sort().join('\n');
  if (key(h.hreflangs) !== key(alternates)) {
    f.push({ rule: 'P3', detail: `${label}: hreflang の組が実在言語と違う（${h.hreflangs.map((a) => a.lang).join(',') || '無し'} / 正しくは ${alternates.map((a) => a.lang).join(',') || '無し'}）` });
  }
  for (const type of ['application/rss+xml', 'application/feed+json']) {
    const n = h.feeds.filter((t) => t === type).length;
    if (n !== 1) f.push({ rule: 'F3', detail: `${label}: フィードへの案内 ${type} が ${n} 本（1 本のはず）` });
  }
  return f;
}

/**
 * 規則 P4: 記事ページの題は記事ごとに違い（同じ言語の中で）、題と本文が最初の HTML に入っている
 * 規則 P5: Article の JSON-LD が 1 つあり、mainEntityOfPage がその記事自身の URL
 *          （以前は全記事が一覧の /articles を指していた）・headline・言語・著者の @id・日付が揃う
 * @param pages [{ label, lang, html, title, canonical, probe }]
 */
export function auditArticles(pages) {
  const f = [];
  const seen = new Map();
  for (const p of pages) {
    const h = readHead(p.html);
    const title = h.titles[0] || '';
    const key = `${p.lang}\n${title}`;
    if (title && seen.has(key)) f.push({ rule: 'P4', detail: `${p.label}: 題が ${seen.get(key)} と同じ（記事ごとに違うはず）→ ${title}` });
    else seen.set(key, p.label);
    if (title !== p.title) f.push({ rule: 'P4', detail: `${p.label}: <title> が記事の題と違う → ${title || '（空）'}` });

    const root = p.html.slice(Math.max(0, p.html.indexOf('<div id="root">')));
    if (!p.title || !root.includes(`>${esc(p.title)}</h1>`)) f.push({ rule: 'P4', detail: `${p.label}: 記事の題（<h1>）が最初の HTML に無い` });
    if (!p.probe || !root.includes(esc(p.probe))) f.push({ rule: 'P4', detail: `${p.label}: 記事の本文が最初の HTML に無い` });

    const articles = h.jsonLd
      .map((raw) => {
        try {
          return JSON.parse(raw);
        } catch {
          return null;
        }
      })
      .filter((d) => d && d['@type'] === 'Article');
    if (articles.length !== 1) {
      f.push({ rule: 'P5', detail: `${p.label}: Article の JSON-LD が ${articles.length} 個（1 個のはず）` });
      continue;
    }
    const a = articles[0];
    const bad = [];
    if (a.mainEntityOfPage?.['@id'] !== p.canonical) bad.push(`mainEntityOfPage が ${a.mainEntityOfPage?.['@id'] ?? '無い'}（その記事自身の ${p.canonical} のはず）`);
    if (a.headline !== p.title) bad.push('headline が題と違う');
    if (a.inLanguage !== p.lang) bad.push(`inLanguage が ${a.inLanguage ?? '無い'}`);
    if (a.author?.['@id'] !== PERSON_ID) bad.push(`author の @id が ${a.author?.['@id'] ?? '無い'}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.datePublished || '')) bad.push(`datePublished が ${a.datePublished ?? '無い'}（articles.json に日付が要る）`);
    for (const b of bad) f.push({ rule: 'P5', detail: `${p.label}: JSON-LD の ${b}` });
  }
  return f;
}

/**
 * 総受けの 1 枚（どの静的 HTML にも当たらなかった要求に返る）は、どの URL にも返りうる。
 * canonical や特定ページの本文を持たせると、実在しない URL まで全部がそのページを名乗る。
 */
export function auditFallback(html) {
  const f = [];
  if (readHead(html).canonicals.length) f.push({ rule: 'P2', detail: `総受け ${SPA_FALLBACK} に canonical がある（index.html に canonical を置かない）` });
  if (/data-static=/.test(html)) f.push({ rule: 'P1', detail: `総受け ${SPA_FALLBACK} に特定ページの本文が入っている` });
  if (!/<div id="root">\s*<\/div>/.test(html)) f.push({ rule: 'P1', detail: `総受け ${SPA_FALLBACK} に空の <div id="root"></div> が無い` });
  return f;
}

const routingFindings = (cfg, pairs, fileAt) => auditRouting(cfg, pairs, fileAt).map((detail) => ({ rule: 'P1', detail }));

/** dist 以下の .html を、先頭 / 付きのパスで。 */
function htmlFiles(dir, base = '') {
  const out = [];
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...htmlFiles(abs, `${base}/${name}`));
    else if (name.endsWith('.html')) out.push(`${base}/${name}`);
  }
  return out;
}

/**
 * 規則 P1: sitemap に載る全ページに静的 HTML が在り、vercel.json の rewrites がそのファイルへ届ける
 *          （公開パスと同じ場所に HTML を置くと rewrites より先に返り、?lang=en に日本語が返る）。
 *          実在しないパスは素の SPA（総受け）に落ちる。届かない静的 HTML が残っていない。
 */
function auditStatic(dist, cfg) {
  const f = [];
  const pages = expectedPages();
  f.push(...routingFindings(cfg, pages, diskFiles(dist)));

  const expected = new Set(pages.map((p) => p.file));
  const articles = [];
  for (const page of pages) {
    const abs = join(dist, page.file);
    if (!existsSync(abs)) continue; // 無いことは P1 が報告済み
    const html = readFileSync(abs, 'utf-8');
    f.push(...auditPage(html, page));
    if (page.article) articles.push({ ...page, ...page.article, html });
  }
  f.push(...auditArticles(articles));

  for (const file of htmlFiles(dist)) {
    if (expected.has(file)) continue;
    const html = readFileSync(join(dist, file), 'utf-8');
    if (file === SPA_FALLBACK) f.push(...auditFallback(html));
    else if (file.startsWith('/_lang/')) f.push({ rule: 'P1', detail: `どの URL からも届かない静的 HTML が残っている → ${file}` });
    else {
      const canon = readHead(html).canonicals;
      if (canon.length > 1 || canon.some((c) => hostOf(c) !== SITE_HOST)) f.push({ rule: 'P2', detail: `${file}: canonical が複数、または自ホスト以外（${canon.join(' / ')}）` });
    }
  }
  return f;
}

// ─── フィード（scripts/feed.mjs の成果物）───────────────────────────────────

/**
 * XML として読めるか。読めなければ理由、読めれば null。
 * 依存を足さないための最小の読み手（宣言・コメント・CDATA・処理命令・要素・属性・実体参照）。
 * DTD は扱わない（フィードには出てこない。来たら「読めない」と言う）。
 */
export function xmlError(xml) {
  const NAME = '[A-Za-z_][\\w.:-]*';
  const VALUE = `(?:"[^"<]*"|'[^'<]*')`;
  const startTag = new RegExp(`<(${NAME})((?:\\s+${NAME}\\s*=\\s*${VALUE})*)\\s*(/?)>`, 'y');
  const attrName = new RegExp(`\\s+(${NAME})\\s*=\\s*${VALUE}`, 'g');
  const endTag = new RegExp(`</(${NAME})\\s*>`, 'y');
  const badRef = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9A-Fa-f]+);)/;
  const stack = [];
  let roots = 0;
  let i = xml.charCodeAt(0) === 0xfeff ? 1 : 0;
  const where = () => `${xml.slice(0, i).split('\n').length} 行目`;
  if (xml.startsWith('<?xml', i)) {
    const end = xml.indexOf('?>', i);
    if (end === -1) return 'XML 宣言が閉じていない';
    i = end + 2;
  }
  while (i < xml.length) {
    if (xml[i] !== '<') {
      const next = xml.indexOf('<', i);
      const text = xml.slice(i, next === -1 ? xml.length : next);
      if (!stack.length && text.trim()) return `${where()}: 要素の外に文字がある`;
      if (badRef.test(text)) return `${where()}: 素の & がある（&amp; と書く）`;
      i = next === -1 ? xml.length : next;
    } else if (xml.startsWith('<!--', i)) {
      const end = xml.indexOf('-->', i + 4);
      if (end === -1) return `${where()}: コメントが閉じていない`;
      i = end + 3;
    } else if (xml.startsWith('<![CDATA[', i)) {
      const end = xml.indexOf(']]>', i + 9);
      if (!stack.length || end === -1) return `${where()}: CDATA の位置か終わりが不正`;
      i = end + 3;
    } else if (xml.startsWith('<?', i)) {
      const end = xml.indexOf('?>', i + 2);
      if (end === -1) return `${where()}: 処理命令が閉じていない`;
      i = end + 2;
    } else if (xml.startsWith('</', i)) {
      endTag.lastIndex = i;
      const m = endTag.exec(xml);
      if (!m) return `${where()}: 閉じタグとして読めない`;
      const open = stack.pop();
      if (open !== m[1]) return `${where()}: <${open ?? '（開いていない）'}> を </${m[1]}> で閉じている`;
      i = endTag.lastIndex;
    } else {
      startTag.lastIndex = i;
      const m = startTag.exec(xml);
      if (!m) return `${where()}: タグとして読めない（素の < か、属性の引用符）`;
      if (badRef.test(m[2])) return `${where()}: 属性値に素の & がある`;
      const names = Array.from(m[2].matchAll(attrName)).map((a) => a[1]);
      if (new Set(names).size !== names.length) return `${where()}: 同じ属性が 2 回ある`;
      if (!stack.length && ++roots > 1) return `${where()}: 根の要素が 2 つある`;
      if (!m[3]) stack.push(m[1]);
      i = startTag.lastIndex;
    }
  }
  if (stack.length) return `<${stack[stack.length - 1]}> が閉じていない`;
  if (!roots) return '要素が 1 つも無い';
  return null;
}

/**
 * 規則 F1: rss.xml が XML として読め、RSS 2.0 の必須要素があり、item が出すべき記事と同じ並び。
 * @param links 出すべき記事の URL（新しい順）
 */
export function auditRss(xml, { links }) {
  const err = xmlError(xml);
  if (err) return [{ rule: 'F1', detail: `rss.xml が XML として読めない — ${err}` }];
  const f = [];
  if (!/<rss\b[^>]*\bversion="2\.0"/.test(xml)) f.push({ rule: 'F1', detail: 'rss.xml の根が <rss version="2.0"> でない' });
  const channelHead = xml.split('<item>')[0];
  for (const tag of ['title', 'link', 'description']) {
    if (!new RegExp(`<${tag}>[^<]*\\S[^<]*</${tag}>`).test(channelHead)) f.push({ rule: 'F1', detail: `rss.xml の channel に <${tag}> が無い、または空` });
  }
  const items = Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/g)).map((m) => m[1]);
  const got = items.map((it) => unesc(/<link>([^<]*)<\/link>/.exec(it)?.[1] ?? ''));
  if (got.join('\n') !== links.join('\n')) {
    f.push({ rule: 'F1', detail: `rss.xml の item が出すべき記事と合わない（${got.length} 本 / 出すべきは ${links.length} 本）` });
  }
  items.forEach((it, i) => {
    if (!/<title>[^<]*\S[^<]*<\/title>/.test(it)) f.push({ rule: 'F1', detail: `rss.xml の ${i + 1} 本目に題が無い` });
    const pub = /<pubDate>([^<]*)<\/pubDate>/.exec(it)?.[1];
    if (pub !== undefined && Number.isNaN(Date.parse(pub))) f.push({ rule: 'F1', detail: `rss.xml の ${i + 1} 本目の pubDate が日付として読めない → ${pub}` });
  });
  return f;
}

/** 規則 F2: feed.json が JSON として読め、JSON Feed 1.1 の必須項目があり、items が出すべき記事と同じ並び。 */
export function auditJsonFeed(text, { links }) {
  let feed;
  try {
    feed = JSON.parse(text);
  } catch (e) {
    return [{ rule: 'F2', detail: `feed.json が JSON として読めない — ${e.message}` }];
  }
  const f = [];
  if (feed.version !== 'https://jsonfeed.org/version/1.1') f.push({ rule: 'F2', detail: `feed.json の version が JSON Feed 1.1 でない → ${feed.version}` });
  if (typeof feed.title !== 'string' || !feed.title.trim()) f.push({ rule: 'F2', detail: 'feed.json に title が無い' });
  const items = Array.isArray(feed.items) ? feed.items : [];
  if (items.map((i) => i.url).join('\n') !== links.join('\n')) {
    f.push({ rule: 'F2', detail: `feed.json の items が出すべき記事と合わない（${items.length} 本 / 出すべきは ${links.length} 本）` });
  }
  items.forEach((it, i) => {
    if (typeof it.id !== 'string' || !it.id) f.push({ rule: 'F2', detail: `feed.json の ${i + 1} 本目に id が無い` });
    if (!it.content_text && !it.content_html) f.push({ rule: 'F2', detail: `feed.json の ${i + 1} 本目に本文（content_text / content_html）が無い` });
    if (it.date_published !== undefined && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/.test(it.date_published)) {
      f.push({ rule: 'F2', detail: `feed.json の ${i + 1} 本目の date_published が RFC 3339 でない → ${it.date_published}` });
    }
  });
  return f;
}

/** 規則 F3: vercel.json がフィード 2 本に、それぞれの Content-Type を付けている。 */
export function auditFeedHeaders(cfg) {
  const type = (p) => Object.entries(headersFor(cfg, p)).find(([k]) => k.toLowerCase() === 'content-type')?.[1] || '';
  const f = [];
  if (!/^(application\/(rss\+xml|xml)|text\/xml)\b/.test(type(RSS_PATH))) {
    f.push({ rule: 'F3', detail: `vercel.json: ${RSS_PATH} の Content-Type が XML でない（${type(RSS_PATH) || '指定なし'}）` });
  }
  if (!/^application\/(feed\+json|json)\b/.test(type(JSON_FEED_PATH))) {
    f.push({ rule: 'F3', detail: `vercel.json: ${JSON_FEED_PATH} の Content-Type が JSON でない（${type(JSON_FEED_PATH) || '指定なし'}）` });
  }
  return f;
}

function auditFeeds(dist, cfg) {
  const f = [];
  const links = feedItems({ data: loadData() }).map((i) => i.url);
  const rss = join(dist, RSS_PATH);
  const json = join(dist, JSON_FEED_PATH);
  if (!existsSync(rss)) f.push({ rule: 'F1', detail: `dist${RSS_PATH} が無い（build の順序: … → prerender.mjs → feed.mjs → seo-guard.mjs）` });
  else f.push(...auditRss(readFileSync(rss, 'utf-8'), { links }));
  if (!existsSync(json)) f.push({ rule: 'F2', detail: `dist${JSON_FEED_PATH} が無い` });
  else f.push(...auditJsonFeed(readFileSync(json, 'utf-8'), { links }));
  f.push(...auditFeedHeaders(cfg));
  return f;
}

// ─── 実行 ───────────────────────────────────────────────────────────────────

function run() {
  const findings = [];
  for (const f of sourceFiles()) findings.push(...scanSource(readFileSync(f, 'utf-8'), relative(ROOT, f)));

  const sm = join(DIST, 'sitemap.xml');
  if (!existsSync(sm)) {
    findings.push({ rule: 'M4', detail: 'dist/sitemap.xml が無い（build の順序: vite build → sitemap.mjs → prerender.mjs → feed.mjs → seo-guard.mjs）' });
    return findings;
  }
  findings.push(...auditSitemap(parseSitemap(readFileSync(sm, 'utf-8')), realInputs()));

  const cfg = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf-8'));
  findings.push(...auditStatic(DIST, cfg));
  findings.push(...auditFeeds(DIST, cfg));
  return findings;
}

function report(findings) {
  if (!findings.length) {
    console.log(`✓ seo-guard — 違反なし（ソース層 S1/S2・成果物層 M1〜M4・静的 HTML P1〜P5・フィード F1〜F3・自ホスト ${SITE_HOST}）`);
    return 0;
  }
  console.error(`✗ seo-guard — 違反 ${findings.length} 件。本番に出る前に止めます:`);
  for (const f of findings) {
    const at = f.file ? ` ${f.file}:${f.line}` : '';
    console.error(`  [${f.rule}]${at} ${f.detail}`);
  }
  return 1;
}

/** 陽性対照: 壊れた入力で本当に落ちるか。「0 件」を信じる前に必ず走らせる。 */
function selfTest() {
  const must = (name, arr, rule) => {
    const ok = arr.some((f) => f.rule === rule);
    console.log(`${ok ? '✓' : '✗'} ${name}`);
    return ok;
  };
  const none = (name, arr) => {
    console.log(`${arr.length === 0 ? '✓' : '✗'} ${name}${arr.length ? ' → ' + arr.map((f) => f.detail).join(' / ') : ''}`);
    return arr.length === 0;
  };
  const inputs = { knownRoutes: ['/', '/about'], articleRoutes: ['/articles/a'], minUrls: 3, readHtml: () => null };
  const okSm = parseSitemap(`
    <urlset><url><loc>https://${SITE_HOST}</loc>
      <xhtml:link rel="alternate" hreflang="ja" href="https://${SITE_HOST}" />
      <xhtml:link rel="alternate" hreflang="en" href="https://${SITE_HOST}?lang=en" /></url>
    <url><loc>https://${SITE_HOST}?lang=en</loc></url>
    <url><loc>https://${SITE_HOST}/about</loc></url>
    <url><loc>https://${SITE_HOST}/articles/a</loc></url></urlset>`);

  // ── 静的 HTML の雛形（1 ページぶん）──
  const self = `https://${SITE_HOST}/about`;
  const feedLinks = `<link rel="alternate" type="application/rss+xml" href="/rss.xml" /><link rel="alternate" type="application/feed+json" href="/feed.json" />`;
  const page = ({ lang = 'ja', canon = self, ogUrl = canon, title = '題', desc = '説明', head = feedLinks, body = '' } = {}) =>
    `<!DOCTYPE html><html lang="${lang}"><head><!-- <link rel="canonical" href="https://example.net/"> --><title>${title}</title>` +
    (desc === null ? '' : `<meta name="description" content="${desc}" data-rh="true" />`) +
    (canon === null ? '' : `<link rel="canonical" href="${canon}" data-rh="true" />`) +
    (ogUrl === null ? '' : `<meta property="og:url" content="${ogUrl}" data-rh="true" />`) +
    `${head}</head><body><div id="root">${body}</div></body></html>`;
  const want = { label: '/about', canonical: self, lang: 'ja', alternates: [] };
  const twoLangs = [
    { lang: 'ja', href: self },
    { lang: 'en', href: `${self}?lang=en` },
    { lang: 'x-default', href: self },
  ];

  // ── 記事ページ ──
  const art = (slug, title, { mainEntity, body = `<h1>${title}</h1><p>本文の最初の段落です。</p>`, ld = true } = {}) => {
    const canonical = `https://${SITE_HOST}/articles/${slug}`;
    const json = JSON.stringify({
      '@type': 'Article',
      headline: title,
      datePublished: '2026-03-01',
      inLanguage: 'ja',
      author: { '@id': PERSON_ID },
      mainEntityOfPage: { '@id': mainEntity ?? canonical },
    });
    return {
      label: `/articles/${slug}`,
      lang: 'ja',
      title,
      canonical,
      probe: '本文の最初の段落',
      html: page({ canon: canonical, title, head: feedLinks + (ld ? `<script type="application/ld+json" data-rh="true">${json}</script>` : ''), body }),
    };
  };

  // ── vercel.json の配り方 ──
  const pairs = [
    { route: '/', lang: 'ja' },
    { route: '/', lang: 'en' },
    { route: '/about', lang: 'ja' },
    { route: '/about', lang: 'en' },
  ];
  const planned = [...pairs.map(({ route, lang }) => staticPathFor(route, lang)), SPA_FALLBACK];
  const langRule = (source, dest) => ({ source, has: [{ type: 'query', key: 'lang', value: 'en' }], destination: dest });
  const goodCfg = {
    rewrites: [
      langRule('/', '/_lang/en/index.html'),
      { source: '/', destination: '/_lang/ja/index.html' },
      langRule('/about', '/_lang/en/about/index.html'),
      { source: '/about', destination: '/_lang/ja/about/index.html' },
      { source: '/(.*)', destination: SPA_FALLBACK },
    ],
  };
  const without = (source) => ({ rewrites: goodCfg.rewrites.filter((r) => r.source !== source || r.has) });
  const realCfg = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf-8'));
  const realPages = expectedPages();

  // ── フィード ──
  const link1 = `https://${SITE_HOST}/articles/a`;
  const rss = (inner) => `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>題</title><link>${self}</link><description>説明</description>${inner}</channel></rss>\n`;
  const item = (title, link) => `<item><title>${title}</title><link>${link}</link><pubDate>Sun, 01 Mar 2026 00:00:00 +0900</pubDate></item>`;
  const jsonFeed = (over = {}) => JSON.stringify({ version: 'https://jsonfeed.org/version/1.1', title: '題', items: [{ id: link1, url: link1, content_text: '冒頭' }], ...over });

  const results = [
    // 事故 1（2026-08-19〜31 の実物と同じ形）
    must('S1: canonical が別人の ko-takahashi.com を指す', scanSource(`<link rel="canonical" href="https://ko-takahashi.com/story" />`), 'S1'),
    must('S1: og:url が他ホスト', scanSource(`<meta property="og:url" content="https://example.net/x" />`), 'S1'),
    must('S2: 文脈に関係なく ko-takahashi.com の直書き', scanSource(`const base = 'https://ko-takahashi.com';`), 'S2'),
    none('S: 自ホスト・相対 URL・コメント内は誤検知しない', scanSource(`
      // 以前は https://ko-takahashi.com だった
      <link rel="canonical" href="https://${SITE_HOST}/about" />
      <a href="https://www.linkedin.com/in/x">x</a>
      Sitemap: https://${SITE_HOST}/sitemap.xml`)),
    // 事故 2・3 と同型
    must('M1: <loc> が他ドメイン（gcf.works が jonandcoo.jp を並べた形）', auditSitemap(parseSitemap(`<urlset><url><loc>https://jonandcoo.jp/services</loc></url></urlset>`), inputs), 'M1'),
    must('M1: <loc> が apex（307 する URL を申告している）', auditSitemap(parseSitemap(`<urlset><url><loc>https://${OWNED_HOSTS[1]}/about</loc></url></urlset>`), inputs), 'M1'),
    must('M2: 実在しないパス（/services 型）', auditSitemap(parseSitemap(`<urlset><url><loc>https://${SITE_HOST}/services</loc></url></urlset>`), inputs), 'M2'),
    must('M2: 実在しない言語版', auditSitemap(parseSitemap(`<urlset><url><loc>https://${SITE_HOST}/about?lang=th</loc></url></urlset>`), { ...inputs, knownRoutes: ['/about'] }), 'M2'),
    must('M3: noindex なのに sitemap に載っている', auditSitemap(okSm, { ...inputs, readHtml: () => `<html><head><meta name="robots" content="noindex, nofollow"></head></html>` }), 'M3'),
    must('M3: prerender 済み HTML の canonical が他ホスト', auditSitemap(okSm, { ...inputs, readHtml: () => `<html><head><link rel="canonical" href="https://ko-takahashi.com/"></head></html>` }), 'M3'),
    must('M4: 空の sitemap', auditSitemap([], inputs), 'M4'),
    none('M: 正常な sitemap は誤検知しない', auditSitemap(okSm, inputs)),

    // 静的 HTML。2026-12 の実測: 全 URL に同じ 1 枚（canonical も説明も本文も無い）が返っていた
    must('P2: 最初の HTML に canonical が無い（SPA の 1 枚がそのまま返っている形）', auditPage(page({ canon: null }), want), 'P2'),
    must('P2: canonical が 2 つ（雛形の index.html にも canonical が入った形）', auditPage(page({ head: `${feedLinks}<link rel="canonical" href="https://${SITE_HOST}" />` }), want), 'P2'),
    must('P2: canonical が別のページ（トップ）を名乗る', auditPage(page({ canon: `https://${SITE_HOST}` }), want), 'P2'),
    must('P2: canonical が他ホスト', auditPage(page({ canon: 'https://ko-takahashi.com/about' }), want), 'P2'),
    must('P2: og:url が canonical と食い違う', auditPage(page({ ogUrl: `https://${SITE_HOST}` }), want), 'P2'),
    must('P3: description が無い', auditPage(page({ desc: null }), want), 'P3'),
    must('P3: <title> が空', auditPage(page({ title: '' }), want), 'P3'),
    must('P3: 英語版の URL に日本語の HTML が返る（<html lang> の食い違い）', auditPage(page(), { ...want, lang: 'en' }), 'P3'),
    must('P3: 2 言語あるページに hreflang が無い', auditPage(page(), { ...want, alternates: twoLangs }), 'P3'),
    must('F3: フィードへの案内が無い', auditPage(page({ head: '' }), want), 'F3'),
    none('P: 正しい静的 HTML は誤検知しない（コメント内の canonical は数えない）', auditPage(page(), want)),
    must('P2: 総受けの 1 枚に canonical がある', auditFallback(page()), 'P2'),
    none('P: canonical の無い素の SPA は、総受けとして誤検知しない', auditFallback(page({ canon: null, ogUrl: null }))),

    // 記事
    must('P4: 記事 2 本の題が同じ', auditArticles([art('a', '同じ題'), art('b', '同じ題')]), 'P4'),
    must('P4: 記事の本文が最初の HTML に無い', auditArticles([art('a', '題A', { body: '' })]), 'P4'),
    must('P5: mainEntityOfPage が一覧の /articles を指す（2026-12 に実測された形）', auditArticles([art('a', '題A', { mainEntity: `https://${SITE_HOST}/articles` })]), 'P5'),
    must('P5: Article の JSON-LD が無い', auditArticles([art('a', '題A', { ld: false })]), 'P5'),
    none('P4/P5: 正しい記事ページは誤検知しない', auditArticles([art('a', '題A'), art('b', '題B')])),

    // vercel.json の配り方
    must('P1: 公開パスと同じ場所に HTML があり、/about?lang=en に日本語が返る', routingFindings(goodCfg, pairs, listedFiles([...planned, '/about'])), 'P1'),
    must('P1: トップに index.html が残り、/?lang=en に届かない', routingFindings(goodCfg, pairs, listedFiles([...planned, '/'])), 'P1'),
    must('P1: rewrite の無いページ（総受けの 1 枚が返る）', routingFindings(without('/about'), pairs, listedFiles(planned)), 'P1'),
    must('P1: 静的 HTML が作られていない', routingFindings(goodCfg, pairs, listedFiles(planned.filter((p) => p !== '/_lang/en/about/index.html'))), 'P1'),
    must('P1: 実在しないパスに、特定ページの HTML が返る', routingFindings({ rewrites: [...goodCfg.rewrites.slice(0, 4), { source: '/(.*)', destination: '/_lang/ja/index.html' }] }, pairs, listedFiles(planned)), 'P1'),
    must('P1: trailingSlash が設定された（/about は /about/ へ転送され、rewrites に当たらなくなる）', routingFindings({ ...goodCfg, trailingSlash: true }, pairs, listedFiles(planned)), 'P1'),
    must('P1: ページの公開パスに redirects が当たる', routingFindings({ ...goodCfg, redirects: [{ source: '/about', destination: '/' }] }, pairs, listedFiles(planned)), 'P1'),
    none('P1: ページに当たらない redirects は誤検知しない', routingFindings({ ...goodCfg, redirects: [{ source: '/old', destination: '/about' }] }, pairs, listedFiles(planned))),
    none('P1: 正しい配り方は誤検知しない', routingFindings(goodCfg, pairs, listedFiles(planned))),
    none('P1: いまの vercel.json は、全ページをそれぞれの静的 HTML へ届ける', routingFindings(realCfg, realPages, listedFiles([...realPages.map((p) => p.file), SPA_FALLBACK]))),

    // フィード
    must('F1: rss.xml に素の &（XML として読めない）', auditRss(rss(item('Jon & Coo', link1)), { links: [link1] }), 'F1'),
    must('F1: rss.xml の閉じタグが食い違う', auditRss(rss(`<item><title>題</title><link>${link1}</link></channel>`), { links: [link1] }), 'F1'),
    must('F1: /rss.xml に SPA の HTML が返っている', auditRss(page(), { links: [link1] }), 'F1'),
    must('F1: item が出すべき記事と合わない', auditRss(rss(item('題', link1)), { links: [link1, `${link1}2`] }), 'F1'),
    none('F1: 正しい RSS は誤検知しない', auditRss(rss(item('Jon &amp; Coo', link1)), { links: [link1] })),
    must('F2: /feed.json に SPA の HTML が返っている', auditJsonFeed(page(), { links: [link1] }), 'F2'),
    must('F2: version が JSON Feed 1.1 でない', auditJsonFeed(jsonFeed({ version: '1' }), { links: [link1] }), 'F2'),
    none('F2: 正しい JSON Feed は誤検知しない', auditJsonFeed(jsonFeed(), { links: [link1] })),
    must('F3: vercel.json にフィードの Content-Type が無い', auditFeedHeaders({ headers: [] }), 'F3'),
    none('F3: いまの vercel.json はフィード 2 本に Content-Type を付けている', auditFeedHeaders(realCfg)),
  ];
  const bad = results.filter((r) => !r).length;
  console.log(bad ? `✗ self-test 失敗 ${bad} 件` : `✓ self-test ${results.length}/${results.length}`);
  return bad ? 1 : 0;
}

const argv = process.argv.slice(2);
if (process.argv[1] && process.argv[1].endsWith('seo-guard.mjs')) {
  if (argv[0] === '--self-test') process.exit(selfTest());
  if (argv[0] === '--scan') {
    const fs = [];
    for (const f of argv.slice(1)) fs.push(...scanSource(readFileSync(f, 'utf-8'), f));
    process.exit(report(fs));
  }
  process.exit(report(run()));
}
