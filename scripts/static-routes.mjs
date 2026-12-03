/**
 * 静的 HTML を dist のどこに置き、vercel.json の rewrites がそれをどう配るか。
 * **置き場所の定義はここ 1 箇所**（prerender・sitemap の検査・seo-guard・手元のサーバーが同じものを読む）。
 *
 * 🔴 なぜ全ページを dist/_lang/<言語>/ の下に置くのか（日本語も、トップも）
 *
 * Vercel は `rewrites` より先にファイルを探す。公式の説明:
 *   "The source property should NOT be a file because precedence is given to the
 *    filesystem prior to rewrites being applied."
 * つまり dist/about/index.html を置くと、/about?lang=en も **日本語の HTML** が返る
 * （`has: lang=en` の rewrite まで届かない）。canonical は日本語版を指すので、
 * JS が後から英語版の canonical に書き換える = 「最初の HTML と描画後で canonical が違う」
 * という、検索エンジンがいちばん嫌う形になる。トップの dist/index.html も同じ理由で置かない。
 *
 * だから公開 URL と同じパスには HTML を 1 枚も置かず、
 *   /about            → /_lang/ja/about/index.html
 *   /about?lang=en    → /_lang/en/about/index.html
 *   どれにも当たらない → /200.html（vite が作った素の index.html。今までの総受けと同じ中身）
 * と、すべて rewrites で配る。rewrite の先が無ければ次の rewrite へ進むので、
 * 生成が欠けても「今までの SPA」に戻るだけで、別のページの中身が返ることはない。
 *
 * `cleanUrls` / `trailingSlash` は vercel.json に無い（既定のまま）。公開パスに HTML を置かず、
 * rewrite の先を拡張子まで書くので、「/about/index.html と /about.html のどちらが配られるか」
 * という問いはそもそも起きない。
 * ただしこの配り方は **既定のまま** が前提。たとえば `trailingSlash: true` にすると /about は
 * /about/ へ転送され、末尾スラッシュなしで書いた rewrites に当たらなくなる（総受けの 1 枚が返る）。
 * だから、ここで真似ていない設定が vercel.json に入ったら auditRouting が止める（下の UNMODELED）。
 */
import { existsSync, statSync } from 'fs';
import { join, normalize, resolve, sep } from 'path';
import { SITE_URL, urlFor } from '../lib/siteMeta.mjs';

/** どの静的 HTML にも当たらなかった要求に返す、素の SPA（vite の index.html そのまま）。 */
export const SPA_FALLBACK = '/200.html';

/** (ルート, 言語) → dist 内の実体のパス（先頭 / 付き）。 */
export function staticPathFor(route, lang) {
  return `/_lang/${lang}${route === '/' ? '' : route}/index.html`;
}

/** 公開 URL のパスとクエリ（/about?lang=en）。静的 HTML 内のリンクと、取得の確かめに使う。 */
export function publicPathFor(route, lang) {
  const rest = urlFor(route, lang).slice(SITE_URL.length);
  return rest.startsWith('/') ? rest : `/${rest}`;
}

// ─── vercel.json の読み方（このリポが使う範囲だけを、Vercel と同じ順で）─────────

/**
 * `source` を正規表現にする。対応するのは、素の文字・`\` での打ち消し・`(正規表現)`・`:名前`。
 * それ以外の記法が来たら **止める**（間違った真似で「届く」と言うより、分からないと言う）。
 * 末尾スラッシュは別物として扱う（Vercel の rewrites と同じ）。
 */
export function compileSource(source) {
  let re = '';
  const names = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '\\') {
      re += source.slice(i, i + 2);
      i += 2;
    } else if (c === '(') {
      let depth = 0;
      let j = i;
      for (; j < source.length; j++) {
        if (source[j] === '\\') j++;
        else if (source[j] === '(') depth++;
        else if (source[j] === ')' && --depth === 0) break;
      }
      const group = source.slice(i, j + 1);
      if (depth !== 0) throw new Error(`source の括弧が閉じていない: ${source}`);
      if (/\((?!\?)/.test(group.slice(1))) throw new Error(`入れ子の捕捉グループは未対応: ${source}`);
      re += group;
      names.push(null);
      i = j + 1;
    } else if (c === ':') {
      const m = /^:([A-Za-z_][A-Za-z0-9_]*)/.exec(source.slice(i));
      const after = m ? source[i + m[0].length] : '';
      if (!m || (after && '(*?+'.includes(after))) throw new Error(`この :名前 の書き方は未対応: ${source}`);
      names.push(m[1]);
      re += '([^/]+?)';
      i += m[0].length;
    } else if ('*?+{}[]|^$'.includes(c)) {
      throw new Error(`source の記法 "${c}" は未対応: ${source}`);
    } else {
      re += c === '.' ? '\\.' : c;
      i++;
    }
  }
  return { regex: new RegExp(`^${re}$`), names };
}

/** `has` の条件。このリポが使う query だけ対応し、それ以外は止める。 */
function hasMatches(rule, query) {
  if (rule.missing) throw new Error(`rewrite の missing は未対応: ${rule.source}`);
  for (const h of rule.has || []) {
    if (h.type !== 'query') throw new Error(`has.type "${h.type}" は未対応: ${rule.source}`);
    const v = query.get(h.key);
    if (v === null) return false;
    if (h.value === undefined) continue;
    if (typeof h.value !== 'string') throw new Error(`has.value の書き方は未対応: ${rule.source}`);
    if (!new RegExp(`^(?:${h.value})$`).test(v)) return false;
  }
  return true;
}

/**
 * 1 つの要求が、どのファイルで返るか。Vercel と同じ順:
 *   1) そのパスにファイルがあればそれ（ディレクトリなら中の index.html）
 *   2) rewrites を上から。source と has が合い、**先のファイルが在る**最初の 1 本
 *   3) どれも無ければ null（= 404）
 *
 * @param fileAt (path) => 実在するファイルのパス | null
 */
export function resolveRequest(cfg, pathname, query, fileAt) {
  const direct = fileAt(pathname);
  if (direct) return { file: direct, via: 'filesystem' };
  const rewrites = cfg.rewrites || [];
  for (let i = 0; i < rewrites.length; i++) {
    const rule = rewrites[i];
    const { regex, names } = compileSource(rule.source);
    const m = regex.exec(pathname);
    if (!m || !hasMatches(rule, query)) continue;
    let dest = rule.destination;
    if (/^[a-z]+:\/\//i.test(dest)) throw new Error(`外部への rewrite は未対応: ${rule.source}`);
    names.forEach((n, k) => {
      if (n) dest = dest.replace(new RegExp(`:${n}(?![A-Za-z0-9_])`, 'g'), m[k + 1]);
    });
    const file = fileAt(dest);
    if (file) return { file, via: 'rewrite', index: i, source: rule.source };
  }
  return null;
}

/** 要求のパスに当たる `headers` を、定義順に重ねたもの（同じ名前は後勝ち）。 */
export function headersFor(cfg, pathname) {
  const out = {};
  for (const rule of cfg.headers || []) {
    if (!compileSource(rule.source).regex.test(pathname)) continue;
    for (const h of rule.headers || []) out[h.key] = h.value;
  }
  return out;
}

/** dist の実物を見る fileAt。dist の外へ出るパスは無いものとして扱う。 */
export function diskFiles(dir) {
  const distDir = resolve(dir);
  return (p) => {
    const abs = normalize(join(distDir, p));
    if (abs !== distDir && !abs.startsWith(distDir + sep)) return null;
    if (!existsSync(abs)) return null;
    if (statSync(abs).isFile()) return p;
    const index = join(abs, 'index.html');
    if (existsSync(index) && statSync(index).isFile()) return `${p.replace(/\/$/, '')}/index.html`;
    return null;
  };
}

/** 「これらのファイルが在るとしたら」の fileAt。生成の前に vercel.json だけを検査するのに使う。 */
export function listedFiles(paths) {
  const set = new Set(paths);
  return (p) => (set.has(p) ? p : null);
}

/**
 * 配り方を変えるのに、resolveRequest では真似ていない vercel.json の設定。
 * 在るのに「届く」と言えば嘘になるので、在れば問題として返す
 * （設定するなら、rewrites とこのファイルを一緒に直し、Preview を check-live で確かめる）。
 */
export const UNMODELED = ['cleanUrls', 'trailingSlash', 'routes'];

/**
 * vercel.json が、全ページをそれぞれの静的 HTML へ届けるか。
 * 届かない組・別のファイルに届く組を、理由つきで返す（空なら問題なし）。
 */
export function auditRouting(cfg, pairs, fileAt) {
  const problems = [];
  for (const key of UNMODELED) {
    if (cfg[key] !== undefined) {
      problems.push(`vercel.json に ${key} がある。この検査はその設定での配り方を真似ていない（rewrites と scripts/static-routes.mjs を一緒に見直す）`);
    }
  }
  // redirects は rewrites より先に効く。ページの公開パスに当たるものがあると、静的 HTML には届かない
  // （has の条件までは読まず、パスが当たれば問題にする = 厳しい側へ倒す）。
  const redirects = [];
  for (const r of cfg.redirects || []) {
    try {
      redirects.push({ source: r.source, regex: compileSource(r.source).regex });
    } catch (e) {
      problems.push(`vercel.json の redirects を読めない — ${e.message}`);
    }
  }
  for (const { route, lang } of pairs) {
    const want = staticPathFor(route, lang);
    const url = new URL(urlFor(route, lang));
    const pathname = url.pathname === '' ? '/' : url.pathname;
    const label = publicPathFor(route, lang);
    const redirected = redirects.find((r) => r.regex.test(pathname));
    if (redirected) {
      problems.push(`${label} は redirects「${redirected.source}」で転送され、静的 HTML に届かない`);
      continue;
    }
    if (!fileAt(want)) {
      problems.push(`${label} の静的 HTML が無い（${want}）`);
      continue;
    }
    let got;
    try {
      got = resolveRequest(cfg, pathname, url.searchParams, fileAt);
    } catch (e) {
      problems.push(`${label}: vercel.json を読めない — ${e.message}`);
      continue;
    }
    if (!got) problems.push(`${label} が 404 になる（rewrites のどれにも当たらない）`);
    else if (got.file !== want) {
      const why = got.via === 'filesystem' ? '同じパスにファイルがあり、rewrites より先に返る' : `rewrite「${got.source}」が先に当たる`;
      problems.push(`${label} は ${want} ではなく ${got.file} が返る（${why}）`);
    }
  }
  // 実在しないパスは、素の SPA に落ちること（別ページの HTML が返ると、そのページの canonical を名乗る）。
  try {
    const stray = resolveRequest(cfg, '/__no-such-page__', new URLSearchParams(), fileAt);
    if (!fileAt(SPA_FALLBACK)) problems.push(`総受けの ${SPA_FALLBACK} が無い`);
    else if (!stray || stray.file !== SPA_FALLBACK) {
      problems.push(`実在しないパスが ${SPA_FALLBACK} に落ちない（${stray ? stray.file : '404'} が返る）`);
    }
  } catch (e) {
    problems.push(`vercel.json を読めない — ${e.message}`);
  }
  return problems;
}

/** `--dist <dir>` があればそれを、無ければリポの dist を使う。 */
export function distDirFrom(argv, fallback) {
  const i = argv.indexOf('--dist');
  return i !== -1 && argv[i + 1] ? resolve(argv[i + 1]) : fallback;
}
