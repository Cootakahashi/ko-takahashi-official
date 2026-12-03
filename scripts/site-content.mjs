/**
 * 静的 HTML とフィードに載せる **文言と中身の出どころ**。
 *
 * 🔴 ここでは文を作らない。既に公開されている出どころから読むだけ:
 *   題・説明（トップ）        components/Seo.tsx の titleMap / descriptionMap
 *   題・説明（/about）        App.tsx が <Seo pageOverride> に渡している文字列
 *   題・説明（/links）        components/LinksView.tsx の <title> / description
 *   題・説明（story ほか）    public/data/*.json の meta（無ければ Seo.tsx の表 = JS と同じ順）
 *   記事                      public/data/blog_posts.json（本文）+ articles.json（日付・タグ・外部 URL）
 *   著者名・署名              components/ArticleDetailView.tsx
 *
 * TSX から正規表現で読むのは、同じ文字列を 2 箇所に持たないため（持てば必ず片方が古くなり、
 * 「最初の HTML」と「JS が描いた後」で題や説明が食い違う）。
 * 読めなかったら **ビルドを止める**（黙って空の題で出すより、うるさく落ちる方がいい）。
 */
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
  SITE_URL,
  DEFAULT_LANG,
  langsFor,
  urlFor,
  ARTICLE_LANGS,
  articleRoute,
} from '../lib/siteMeta.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Person の @id。components/Seo.tsx の JSON-LD と同じ値（ここを変えるなら両方）。 */
export const PERSON_ID = `${SITE_URL}/#person`;
/** OG 画像。Seo.tsx / LinksView.tsx の既定値と同じ。実体は public/ko/og-image.jpg。 */
export const OG_IMAGE_PATH = '/ko/og-image.jpg';
export const RSS_PATH = '/rss.xml';
export const JSON_FEED_PATH = '/feed.json';

/** HTML / XML の文字エスケープ（本文にも、二重引用符の属性値にも使える）。 */
export const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// ─── TSX から文言を読む ─────────────────────────────────────────────────────

/** JS の "…" リテラルの中身。 */
const STR = '"((?:[^"\\\\]|\\\\.)*)"';
const unquote = (raw) => JSON.parse(`"${raw}"`);
/** JSX の属性値・テキストに書かれた実体参照を戻す。 */
const unentity = (s) =>
  s.replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" })[n]);

function need(value, what, where) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(
      `静的 HTML に載せる文言を読めません: ${what}（${where}）。\n` +
        '  その文字列の書き方を変えたなら、scripts/site-content.mjs の読み取りを合わせてください。'
    );
  }
  return value;
}

/** Seo.tsx の titleMap / descriptionMap（ページ種別 → 文字列）。 */
export function wordingFromSeo(src) {
  const table = (name) => {
    const body = new RegExp(`const ${name}\\b[^=]*=\\s*\\{([\\s\\S]*?)\\n\\s*\\};`).exec(src)?.[1] || '';
    const out = {};
    for (const m of body.matchAll(new RegExp(`\\b([A-Za-z_]+):\\s*${STR}`, 'g'))) out[m[1]] = unquote(m[2]);
    return out;
  };
  const titles = table('titleMap');
  const descriptions = table('descriptionMap');
  need(titles.home, 'titleMap.home', 'components/Seo.tsx');
  need(descriptions.home, 'descriptionMap.home', 'components/Seo.tsx');
  return { titles, descriptions };
}

/** App.tsx が /about の <Seo> に渡している題と説明。 */
export function wordingFromApp(src) {
  const m = new RegExp(
    `pageType="about"\\s+pageOverride=\\{\\{\\s*title:\\s*${STR},\\s*description:\\s*${STR}`
  ).exec(src);
  return {
    aboutTitle: need(m && unquote(m[1]), '/about の title', 'App.tsx の <Seo pageType="about" pageOverride>'),
    aboutDescription: need(m && unquote(m[2]), '/about の description', 'App.tsx の <Seo pageType="about" pageOverride>'),
  };
}

/** LinksView.tsx が自分の <Helmet> に持つ題と説明（このページだけ共通の <Seo> を使わない）。 */
export function wordingFromLinks(src) {
  const titles = Array.from(src.matchAll(/<title>([^<{]+)<\/title>/g));
  const descs = Array.from(src.matchAll(/<meta\s+name="description"\s+content="([^"]*)"/g));
  return {
    linksTitle: need(titles.length === 1 ? unentity(titles[0][1]) : '', '/links の <title>（1 つだけ）', 'components/LinksView.tsx'),
    linksDescription: need(descs.length === 1 ? unentity(descs[0][1]) : '', '/links の description（1 つだけ）', 'components/LinksView.tsx'),
  };
}

/** ArticleDetailView.tsx の、JSON-LD の著者名と、日付の横の署名。 */
export function wordingFromArticleView(src) {
  // author の { … } の中だけを見る（すぐ下の publisher にも "name" があるので、そちらを拾わない）。
  const authorBlock = /"author":\s*\{([\s\S]*?)\n\s*\},?\s*\n/.exec(src)?.[1] ?? '';
  const author = new RegExp(`"name":\\s*${STR}`).exec(authorBlock);
  const byline = /<span aria-hidden="true">\|<\/span>\s*<span>([^<{]+)<\/span>/.exec(src);
  return {
    authorName: need(author && unquote(author[1]), 'Article JSON-LD の author.name', 'components/ArticleDetailView.tsx'),
    byline: need(byline && unentity(byline[1]).trim(), '記事の署名（日付の横の <span>）', 'components/ArticleDetailView.tsx'),
  };
}

export function loadWording(root = ROOT) {
  const text = (f) => readFileSync(join(root, f), 'utf-8');
  return {
    ...wordingFromSeo(text('components/Seo.tsx')),
    ...wordingFromApp(text('App.tsx')),
    ...wordingFromLinks(text('components/LinksView.tsx')),
    ...wordingFromArticleView(text('components/ArticleDetailView.tsx')),
  };
}

export function loadData(root = ROOT) {
  const json = (f) => JSON.parse(readFileSync(join(root, 'public', 'data', f), 'utf-8'));
  return {
    articles: json('articles.json'),
    posts: json('blog_posts.json'),
    story: json('story.json'),
    schedule: json('schedule.json'),
  };
}

// ─── 記事 ───────────────────────────────────────────────────────────────────

/** "2026.03.01" → "2026-03-01"。この形でない・暦に無い日付なら null（日付を作らない）。 */
export function isoDate(date) {
  const m = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(date || '');
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const real = new Date(Date.UTC(y, mo - 1, d));
  return real.getUTCMonth() === mo - 1 && real.getUTCDate() === d ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/**
 * articles.json の並びのまま、記事を 1 本ずつ「張れる先つき」で返す。
 *   内部記事（platform: Internal）… slug と blog_posts.json の本文が揃っているもの
 *   外部記事（Qiita / Zenn ほか）  … url が http(s) のもの
 * どちらでもない行は linkable: false（一覧にもフィードにも出さない。出せば死んだリンクになる）。
 */
export function articleEntries(data) {
  const posts = data.posts.posts || [];
  return (data.articles.articles || []).map((a) => {
    const internal = a.platform === 'Internal';
    const post = internal ? posts.find((p) => p.id === a.id) : null;
    const slug = internal ? post?.slug || a.slug : null;
    const url = internal ? (slug && post ? urlFor(articleRoute(slug), DEFAULT_LANG) : null) : /^https?:\/\//.test(a.url || '') ? a.url : null;
    return {
      id: a.id,
      internal,
      slug,
      post,
      url,
      linkable: Boolean(url),
      platform: a.platform,
      date: a.date || '',
      dateISO: isoDate(a.date),
      tags: Array.isArray(a.tags) ? a.tags : [],
      title: a.title || {},
      summary: a.summary || {},
    };
  });
}

/** 本文ブロック → 素の HTML。components/ArticleDetailView.tsx の switch と同じ種類だけを出す。 */
export function renderBlocks(blocks = []) {
  return blocks
    .map((b) => {
      switch (b.type) {
        case 'h2':
          return `<h2>${esc(b.text)}</h2>`;
        case 'p':
          return `<p>${esc(b.text)}</p>`;
        case 'quote':
          return `<blockquote><p>${esc(b.text)}</p></blockquote>`;
        case 'list':
          return `<ul>${(b.items || []).map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
        case 'code':
          return `<pre><code>${esc(b.text)}</code></pre>`;
        case 'image':
          return b.src ? `<figure><img src="${esc(b.src)}" alt="${esc(b.alt)}" loading="lazy"></figure>` : '';
        default:
          return '';
      }
    })
    .filter(Boolean)
    .join('\n');
}

/**
 * 本文の冒頭（最初の段落）。長ければ文の切れ目で止める。足しも言い換えもしない。
 * フィードの説明と、「本文が HTML に入っているか」の検査の両方がこれを使う。
 */
export function leadOf(blocks = [], max = 300) {
  const first = blocks.find((b) => b.type === 'p' && typeof b.text === 'string' && b.text.trim());
  if (!first) return '';
  const chars = Array.from(first.text.replace(/\s+/g, ' ').trim());
  if (chars.length <= max) return chars.join('');
  const head = chars.slice(0, max);
  let cut = -1;
  for (let i = head.length - 1; i >= Math.floor(max * 0.4); i--) {
    if ('。．！？!?'.includes(head[i]) || (head[i] === '.' && (i === head.length - 1 || head[i + 1] === ' '))) {
      cut = i;
      break;
    }
  }
  return cut === -1 ? `${head.join('').trimEnd()}…` : head.slice(0, cut + 1).join('');
}

// ─── ページごとの題・説明・URL（JS が最後に出すものと同じ規則）─────────────

/** components/Seo.tsx と同じ: 記事と /story は article、それ以外は profile。 */
const ogTypeFor = (route) => (route === '/story' || route.startsWith('/articles') ? 'article' : 'profile');

const langsOf = (route) => (route.startsWith('/articles/') ? ARTICLE_LANGS : langsFor(route));

/**
 * 1 ページぶんの題・説明・URL。
 * textLang は「題と説明の文字が何語で書かれているか」。トップ・/about・/links の題と説明は
 * 既存の出どころに日本語しか無い（Seo.tsx は言語で出し分けていない）ので、英語版などの
 * ページでも日本語のまま出し、その要素に lang="ja" を付ける。訳文はここでは作らない。
 */
export function describePage(route, lang, { wording, data }) {
  const { titles, descriptions } = wording;
  const langs = langsOf(route);
  const base = {
    route,
    lang,
    canonical: urlFor(route, lang),
    alternates:
      langs.length > 1
        ? [...langs.map((l) => ({ lang: l, href: urlFor(route, l) })), { lang: 'x-default', href: urlFor(route, DEFAULT_LANG) }]
        : [],
    ogType: ogTypeFor(route),
    image: `${SITE_URL}${OG_IMAGE_PATH}`,
  };
  const fromMeta = (meta, type) => ({
    title: meta?.title || titles[type] || titles.home,
    description: meta?.description || descriptions[type] || descriptions.home,
    image: meta?.image || base.image,
  });

  if (route.startsWith('/articles/')) {
    const slug = route.slice('/articles/'.length);
    const entry = articleEntries(data).find((e) => e.internal && e.slug === slug);
    const post = (data.posts.posts || []).find((p) => p.slug === slug);
    if (!post) throw new Error(`記事 ${slug} が public/data/blog_posts.json に無い`);
    const content = post[lang] || post[DEFAULT_LANG];
    return {
      ...base,
      kind: 'article',
      textLang: post[lang] ? lang : DEFAULT_LANG,
      ...fromMeta(content, 'articles'),
      article: { slug, content, entry: entry || null },
    };
  }
  switch (route) {
    case '/':
      return { ...base, kind: 'page', textLang: 'ja', title: titles.home, description: descriptions.home };
    case '/about':
      return { ...base, kind: 'page', textLang: 'ja', title: wording.aboutTitle, description: wording.aboutDescription };
    case '/links':
      return { ...base, kind: 'page', textLang: 'ja', title: wording.linksTitle, description: wording.linksDescription };
    case '/story':
      return { ...base, kind: 'page', textLang: lang, ...fromMeta(data.story[lang]?.meta, 'story') };
    case '/schedule':
      return { ...base, kind: 'page', textLang: lang, ...fromMeta(data.schedule.meta?.[lang], 'schedule') };
    case '/articles':
      return { ...base, kind: 'articles', textLang: lang, ...fromMeta(data.articles.meta?.[lang], 'articles') };
    default:
      throw new Error(`題と説明の出どころを決めていないルート: ${route}（scripts/site-content.mjs の describePage に足す）`);
  }
}

/**
 * フィードの題・説明・戻り先。新しく名付けず、/articles の題と説明（日本語）をそのまま使う。
 * 静的 HTML の <link rel="alternate"> の title も同じものを出す。
 */
export function feedChannel(ctx) {
  const page = describePage('/articles', DEFAULT_LANG, ctx);
  return { title: page.title, description: page.description, link: page.canonical, language: DEFAULT_LANG };
}
