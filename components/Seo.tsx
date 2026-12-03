import React from 'react';
import { Helmet } from 'react-helmet-async';
import { siteMetadata, socialLinks, companyLinks, SITE_URL } from '../config';
import { langsFor, urlFor } from '../lib/siteMeta.mjs';
import { LanguageCode, getTranslation } from '../i18n';

interface SeoProps {
  currentLang?: LanguageCode;
  pageType?: 'home' | 'story' | 'articles' | 'schedule';
  pageOverride?: {
    title?: string;
    description?: string;
    /** 記事詳細のように canonicalMap で表せないページ用。 */
    canonical?: string;
    image?: string;
  };
}

/**
 * SEO & LLMO最適化コンポーネント
 * 
 * ターゲットキーワード:
 * - 高橋高 プログラミング
 * - 高橋高 エンジニア
 * - 高橋高 起業家
 * - 高橋高 新宿
 * - 高橋高 技術
 * - 高橋高 Rust
 * - 高橋高 CEO
 * - Ko Takahashi programmer
 * - Ko Takahashi entrepreneur
 */
const Seo: React.FC<SeoProps> = ({ currentLang = 'ja', pageType = 'home', pageOverride }) => {
  const t = getTranslation(currentLang);

  // キーワード豊富なタイトル（検索ヒット最大化）
  const titleMap: Record<string, string> = {
    home: "高橋 高 (Ko Takahashi) — Jon & Coo Inc. CEO",
    story: "My Story | 高橋 高",
    articles: "高橋高の技術記事 | プログラミング・Rust・Next.js・Python・Solana開発ノウハウ",
    schedule: "高橋高のスケジュール | イベント・講演・ミートアップ情報"
  };

  const descriptionMap: Record<string, string> = {
    home: "東京・新宿を拠点とする実装者・起業家。Jon & Coo Inc. の代表。AI に会社を運転させ、空いた手で日本の文化を次の世代へ渡しています。",
    story: "Culture OSの起源、テクノロジーと日本文化を融合させる高橋高の個人的な旅路。",
    articles: "高橋高による技術記事。Rustプログラミング、Next.js開発、Python活用法、Solanaブロックチェーン開発のノウハウを公開。実践的なコード例とエンジニアリング哲学を共有。",
    schedule: "高橋高のイベント・講演スケジュール。プログラミング、起業、日本文化に関するミートアップや登壇情報。"
  };

  const title = pageOverride?.title || titleMap[pageType] || titleMap.home;
  const description = pageOverride?.description || descriptionMap[pageType] || descriptionMap.home;
  const baseUrl = SITE_URL;
  const canonicalMap: Record<string, string> = {
    home: baseUrl,
    story: `${baseUrl}/story`,
    articles: `${baseUrl}/articles`,
    schedule: `${baseUrl}/schedule`,
    about: `${baseUrl}/about`,
    links: `${baseUrl}/links`,
  };
  // 🔴 canonical は「その版自身」を指す。言語ごとに違うURLになる。
  //    以前は言語に関わらず既定言語のURLを指しており、
  //    sitemap が「英語版は /?lang=en」と申告する一方で、そのページ自身が
  //    「自分は / の複製」と名乗る矛盾が起きていた（＝英語版が登録されない）。
  //    実在しない言語では既定言語のURLを指す（中身が同一なので統合先として正しい）。
  const baseRoutePath: string = pageType === 'home' ? '/' : `/${pageType}`;
  const pageLangs: string[] = langsFor(baseRoutePath);
  const effectiveLang: string = pageLangs.includes(currentLang) ? currentLang : 'ja';
  const url = pageOverride?.canonical
    ? pageOverride.canonical
    : canonicalMap[pageType]
      ? urlFor(baseRoutePath, effectiveLang)
      : baseUrl;

  // hreflang 用。canonical と同じ表・同じURL生成器を使うので、必ず整合する。
  const availableLangs: string[] = pageLangs;
  const altUrl = (l: string): string => urlFor(baseRoutePath, l);

  // 🔴 Helmet は Fragment を子に取れない（中身が黙って捨てられる）。
  //    条件分岐はここで済ませ、Helmet には要素の配列だけを渡す。
  const hreflangLinks =
    availableLangs.length > 1
      ? [
          ...availableLangs.map((l) => (
            <link key={l} rel="alternate" hrefLang={l} href={altUrl(l)} />
          )),
          <link key="x-default" rel="alternate" hrefLang="x-default" href={altUrl('ja')} />,
        ]
      : [];
  const image = pageOverride?.image || `${baseUrl}/ko/og-image.jpg`;

  // 拡張キーワードリスト（LLMO最適化）
  const keywords = [
    // 日本語キーワード
    "高橋高",
    "高橋高 プログラミング",
    "高橋高 エンジニア",
    "高橋高 起業家",
    "高橋高 新宿",
    "高橋高 技術",
    "高橋高 Rust",
    "高橋高 Python",
    "高橋高 Next.js",
    "高橋高 Solana",
    "高橋高 CEO",
    "高橋高 開発者",
    "高橋高 フリーランス",
    "高橋高 Jon & Coo",
    "高橋高 ブロックチェーン",
    "高橋高 スタートアップ",
    "高橋高 独学",
    "高橋高 自己啓発",
    // 英語キーワード
    "Ko Takahashi",
    "Ko Takahashi programmer",
    "Ko Takahashi engineer",
    "Ko Takahashi entrepreneur",
    "Ko Takahashi Shinjuku",
    "Ko Takahashi Tokyo",
    "Ko Takahashi Rust developer",
    "Ko Takahashi CEO",
    "Ko Takahashi Japan"
  ];

  // 統合 @graph パターン — 全構造化データを1つに集約
  const graphSchema = {
    "@context": "https://schema.org",
    "@graph": [
      // Person Schema
      {
        "@type": "Person",
        "@id": `${baseUrl}/#person`,
        "name": "高橋 高",
        "givenName": "高",
        "familyName": "高橋",
        "alternateName": ["Ko Takahashi", "高橋高", "こうたかはし"],
        "description": "東京・新宿を拠点とする実装者・起業家。Jon & Coo Inc. の代表。AI に会社を運転させ、空いた手で日本の文化を次の世代へ渡すことを芯に、Matsuri / GCF / The J-Times を作っている。",
        "url": baseUrl,
        "image": {
          "@type": "ImageObject",
          "url": `${baseUrl}/ko/og-image.jpg`,
          "width": 1200,
          "height": 630
        },
        "birthPlace": { "@type": "Place", "name": "Shinjuku, Tokyo, Japan" },
        "jobTitle": ["CEO", "Founder"],
        "worksFor": { "@id": `${baseUrl}/#organization` },
        "workLocation": {
          "@type": "Place",
          "name": "Shinjuku, Tokyo",
          "address": {
            "@type": "PostalAddress",
            "addressLocality": "Shinjuku",
            "addressRegion": "Tokyo",
            "addressCountry": "JP"
          }
        },
        "alumniOf": { "@type": "EducationalOrganization", "name": "Self-taught / 独学" },
        "knowsAbout": [
          "Rust", "Python", "TypeScript", "JavaScript", "Solidity",
          "Next.js", "React", "Solana", "Three.js", "Django",
          "ブロックチェーン", "スタートアップ経営", "起業",
          "日本文化", "Culture OS", "Matsuri Platform"
        ],
        "knowsLanguage": [
          { "@type": "Language", "name": "Japanese", "alternateName": "日本語" },
          { "@type": "Language", "name": "English" },
          { "@type": "Language", "name": "Chinese", "alternateName": "中国語" },
          { "@type": "Language", "name": "Thai", "alternateName": "タイ語" }
        ],
        "sameAs": [
          ...socialLinks.map(link => link.url),
          ...companyLinks.map(link => link.url)
        ],
        "nationality": { "@type": "Country", "name": "Japan" }
      },
      // Organization Schema
      {
        "@type": "Organization",
        "@id": `${baseUrl}/#organization`,
        "name": "Jon & Coo Inc.",
        "alternateName": ["Jon and Coo", "ジョンアンドクー"],
        "url": "https://www.jonandcoo.jp",
        "logo": "https://www.jonandcoo.jp/logo.png",
        "founder": { "@id": `${baseUrl}/#person` },
        "foundingDate": "2026",
        "foundingLocation": { "@type": "Place", "name": "Shinjuku, Tokyo, Japan" },
        "description": "Culture OSを開発するテクノロジー企業。2020年に高橋高と仲間が構想を始め、2026年に設立。Matsuri Platform、The J-Timesなどを運営。日本文化と技術の融合を追求。"
      },
      // WebSite Schema
      {
        "@type": "WebSite",
        "@id": `${baseUrl}/#website`,
        "url": baseUrl,
        "name": "高橋高 (Ko Takahashi) - Official Portfolio",
        "description": description,
        "publisher": { "@id": `${baseUrl}/#person` },
        "inLanguage": ["ja", "en", "zh", "ko", "th"]
      },
      // ProfilePage Schema
      {
        "@type": "ProfilePage",
        "@id": `${baseUrl}/#profilepage`,
        "mainEntity": { "@id": `${baseUrl}/#person` },
        "isPartOf": { "@id": `${baseUrl}/#website` },
        "url": url,
        "description": description,
        "dateModified": new Date().toISOString(),
        "datePublished": "2024-01-01"
      },
      // BreadcrumbList Schema
      {
        "@type": "BreadcrumbList",
        "itemListElement": [
          { "@type": "ListItem", "position": 1, "name": "ホーム", "item": baseUrl },
          ...(pageType !== 'home' ? [{
            "@type": "ListItem",
            "position": 2,
            "name": pageType === 'story' ? 'My Story' : pageType === 'articles' ? 'Articles' : 'Schedule',
            "item": `${baseUrl}/${pageType}`
          }] : [])
        ]
      },
      // FAQ Schema（5問）— 文は Ko の事実の vault (wiki/faq.md) の既定の答えのまま。
      //   public/llms.txt の FAQ と同じ（あちらは tools/build_llms.py が vault から組む）。
      //   生年月日・年号・MTC・学歴・外注概算の問いは載せない（vault の矛盾一覧・赤線・未裁定）。
      {
        "@type": "FAQPage",
        "mainEntity": [
          {
            "@type": "Question",
            "name": "高橋高 (Ko Takahashi) とは誰か？",
            "acceptedAnswer": { "@type": "Answer", "text": "東京・新宿を拠点とする実装者・起業家。Jon & Coo Inc. の代表。AI に会社を運転させ、空いた手で日本の文化を次の世代へ渡すことを芯に、Matsuri / GCF / The J-Times を作っている。" }
          },
          {
            "@type": "Question",
            "name": "何をしている人か (肩書は)？",
            "acceptedAnswer": { "@type": "Answer", "text": "Jon & Coo Inc. CEO & Founder。看板は 2 枚 — ① AI 組織を実際に回している当事者 ② 日本文化 × Web3 の実装者。" }
          },
          {
            "@type": "Question",
            "name": "何語を話すか？",
            "acceptedAnswer": { "@type": "Answer", "text": "日本語 (母語)・英語・中国語 (普通話)・タイ語の 4 言語。ノルウェー語を学習中 (as_of 2026-09-09・自己申告)。" }
          },
          {
            "@type": "Question",
            "name": "連絡先・依頼の入口は？",
            "acceptedAnswer": { "@type": "Answer", "text": "正本サイト https://www.ko-takahashi.jp (全リンク集は /links)。指名の相談は LinkedIn と note からの導線が受け皿 (整備中)。" }
          },
          {
            "@type": "Question",
            "name": "Ko について書くときの引用の形は？",
            "acceptedAnswer": { "@type": "Answer", "text": "「高橋 高 (Ko Takahashi) — Jon & Coo Inc. CEO」+ 正本 URL 1 本。" }
          }
        ]
      }
    ]
  };

  return (
    <Helmet>
      {/* 基本メタタグ */}
      <html lang={currentLang} />
      <title>{title}</title>
      <meta name="description" content={description} />
      <meta name="keywords" content={keywords.join(", ")} />
      <link rel="canonical" href={url} />

      {/* hreflang: 実際に中身が違う言語だけを申告する（lib/siteMeta.mjs の実測表）。
          🔴 ja にクエリを付けないのは、canonical と同じ形にするため。
             自己参照が canonical と一致しないと、Google は集合ごと無効にする。
          1言語しか無いページでは hreflang を出さない（自分1件だけの申告は
          情報量がゼロで、誤解のもとになる）。 */}
      {hreflangLinks}

      {/* 追加メタタグ（LLMO最適化） */}
      <meta name="author" content="高橋高 (Ko Takahashi)" />
      <meta name="creator" content="高橋高" />
      <meta name="publisher" content="Jon & Coo Inc." />
      <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />
      <meta name="googlebot" content="index, follow" />
      
      {/* 地域SEO */}
      <meta name="geo.region" content="JP-13" />
      <meta name="geo.placename" content="Shinjuku, Tokyo" />
      <meta name="geo.position" content="35.6938;139.7034" />
      <meta name="ICBM" content="35.6938, 139.7034" />

      <meta property="og:type" content={pageType === 'articles' || pageType === 'story' ? 'article' : 'profile'} />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      <meta property="og:image" content={image} />
      <meta property="og:image:alt" content="Ko Takahashi (高橋 高) — Jon & Coo Inc. CEO" />
      <meta property="og:url" content={url} />
      <meta property="og:site_name" content="高橋高 Official Portfolio" />
      <meta property="og:locale" content={currentLang === 'ja' ? 'ja_JP' : currentLang === 'zh' ? 'zh_CN' : currentLang === 'ko' ? 'ko_KR' : currentLang === 'th' ? 'th_TH' : 'en_US'} />
      <meta property="og:locale:alternate" content="ja_JP" />
      <meta property="og:locale:alternate" content="en_US" />
      <meta property="og:locale:alternate" content="zh_CN" />
      <meta property="og:locale:alternate" content="ko_KR" />
      <meta property="og:locale:alternate" content="th_TH" />

      {/* Profile specific OG */}
      <meta property="profile:first_name" content="高" />
      <meta property="profile:last_name" content="高橋" />
      <meta property="profile:username" content="ko_takahashi" />

      {/* Twitter */}
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:site" content="@zes55ch" />
      <meta name="twitter:creator" content="@zes55ch" />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={description} />
      <meta name="twitter:image" content={image} />
      <meta name="twitter:image:alt" content="Ko Takahashi (高橋高)" />

      {/* 構造化データ (JSON-LD @graph 統合パターン) */}
      <script type="application/ld+json">
        {JSON.stringify(graphSchema)}
      </script>
    </Helmet>
  );
};

export default Seo;
