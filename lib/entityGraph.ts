/**
 * 「高橋高」と「Jon & Coo Inc.」と「Matsuri」を、AI と検索エンジンが
 * **同じ人・同じ会社**として結びつけられるようにするための JSON-LD の正典。
 *
 * 🔴 なぜ 1 ファイルにまとめるのか
 * - 2026-12-01 まで、この人と会社はサイトごとに別の @id を名乗っていた。
 *     個人サイト   … https://www.ko-takahashi.jp/#organization（会社）
 *     会社サイト   … @id なし（matsuri.group / jonandcoo.jp / gcf.works）
 *   @id が違うと、Google や AI 回答エンジンは「同じ会社」と言い切れない。
 *   → 会社の @id は会社自身のドメイン、人の @id は個人サイトに置き、両方のサイトで同じ値を使う。
 *     （会社サイト側は Cootakahashi/jonandcoo の src/lib/seo/jsonld.ts が同じ値を使う）
 * - 設立年の食い違い（個人サイト 2020 ／ 会社サイト 2026）も、同じ事実を 2 か所に手で
 *   書いていたことから起きた。ここを唯一の出し手にして、Seo.tsx（React）と
 *   index.html（ビルド時に vite.config.ts が埋め込む静的な JSON-LD）の両方がここから引く。
 *
 * 🔴 書いてよいのは、サイトに既に出ている事実だけ。
 *   sameAs は config.ts の socialLinks（Verified Master List）だけを使う。推測で足さない。
 */
import { SITE_URL, socialLinks } from '../config';

/** 高橋高（人）。個人サイトが正典。 */
export const PERSON_ID = `${SITE_URL}/#person`;
/** Jon & Coo Inc.（会社）。会社自身のドメインに置く。会社サイトの JSON-LD も同じ値。 */
export const COMPANY_ID = 'https://www.jonandcoo.jp/#organization';
export const COMPANY_URL = 'https://www.jonandcoo.jp';
/** Matsuri（matsuri.group）。会社サイトの JSON-LD も同じ値。 */
export const MATSURI_ID = 'https://matsuri.group/#organization';
/** J-Times。会社サイト（j-times.org）が既にこの @id で出している。 */
export const JTIMES_ID = 'https://www.j-times.org/#organization';

/**
 * Jon & Coo Inc. の設立年。登記の月日は社内の資料で確かめられていないので年だけ。
 * 2020 年は「仲間と Jon & Coo をつくろうと決めた年（構想・結成）」で、設立年ではない（高橋・2026-12-01）。
 */
export const COMPANY_FOUNDING_DATE = '2026';

type Node = Record<string, unknown>;

/** 人の sameAs。本人のプロフィールだけ（会社のサイトは人の別名ではないので入れない）。 */
export const personSameAs = (): string[] => socialLinks.map((l) => l.url);

/** 人の最小ノード（静的 HTML 用。Seo.tsx はこれに詳細を足して使う）。 */
export function personCoreNode(): Node {
  return {
    '@type': 'Person',
    '@id': PERSON_ID,
    name: '高橋 高',
    alternateName: ['Ko Takahashi', '高橋高', 'Takahashi Ko'],
    url: SITE_URL,
    birthDate: '1995-06-01',
    jobTitle: ['CEO', 'Founder'],
    worksFor: { '@id': COMPANY_ID },
    description:
      'Jon & Coo Inc. の代表（CEO）で、日本の祭り・文化体験のプラットフォーム Matsuri（matsuri.group）の創業者。東京・新宿を拠点に、日本の文化の担い手と世界の人をつなぐ。 / CEO of Jon & Coo Inc. and founder of Matsuri (matsuri.group), a platform for Japanese festivals and cultural experiences. Based in Shinjuku, Tokyo.',
    sameAs: personSameAs(),
  };
}

/** Jon & Coo Inc. のノード。 */
export function companyNode(): Node {
  return {
    '@type': 'Organization',
    '@id': COMPANY_ID,
    name: 'Jon & Coo Inc.',
    alternateName: ['Jon&Coo Inc.', 'Jon&Coo', 'Jon and Coo', 'ジョンアンドクー'],
    url: COMPANY_URL,
    logo: `${COMPANY_URL}/logo.png`,
    founder: { '@id': PERSON_ID },
    foundingDate: COMPANY_FOUNDING_DATE,
    foundingLocation: { '@type': 'Place', name: 'Shinjuku, Tokyo, Japan' },
    address: {
      '@type': 'PostalAddress',
      addressLocality: 'Shinjuku',
      addressRegion: 'Tokyo',
      addressCountry: 'JP',
    },
    description:
      '日本の文化の担い手と世界の人をつなぐ東京の会社。2020年に高橋高と仲間が「Jon & Coo をつくろう」と決めて構想を始め、2026年に設立。Matsuri（matsuri.group）と J-Times（j-times.org）を運営。',
    subOrganization: [{ '@id': MATSURI_ID }, { '@id': JTIMES_ID }],
  };
}

/** Matsuri のノード。 */
export function matsuriNode(): Node {
  return {
    '@type': 'Organization',
    '@id': MATSURI_ID,
    name: 'Matsuri',
    alternateName: ['Matsuri Group', 'Matsuri Platform', 'マツリ'],
    url: 'https://matsuri.group',
    logo: 'https://matsuri.group/matsuri/logo.png',
    founder: { '@id': PERSON_ID },
    parentOrganization: { '@id': COMPANY_ID },
    description:
      '日本の祭り・文化体験を探して、予約して、参加できるプラットフォーム（ウェブと iPhone アプリ）。Jon & Coo Inc. が運営し、高橋高が創業。 / A web and iPhone platform for finding, booking and joining Japanese festivals and cultural experiences, run by Jon & Coo Inc. and founded by Ko Takahashi.',
  };
}

/** 静的 HTML（JS を実行しないクローラー向け）に埋める @graph。 */
export function staticEntityGraph(): Node {
  return {
    '@context': 'https://schema.org',
    '@graph': [personCoreNode(), companyNode(), matsuriNode()],
  };
}

/** `<script>` に安全に埋め込める文字列にする（`</script` で閉じられないように）。 */
export const serializeJsonLd = (obj: unknown): string =>
  JSON.stringify(obj).replace(/<\/script/gi, '<\\/script');
