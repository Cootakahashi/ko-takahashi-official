# Changelog

All notable changes to www.ko-takahashi.jp are documented here.

## [Unreleased] - 2026-12-06

### Changed — プロフィールを本人の事実の vault に揃える
- `public/llms.txt`・`public/llms-full.txt` を、本人の事実の vault（`~/Ko/my_memory`）から `tools/build_llms.py` が組んだ物に置き換えた（「Last updated: 2026-03」→「2026-12-06」）。年齢の固定値・生年月日・食い違う年号・MTC と Matsuri DAO の説明・旧い肩書（哲学者・Zen-Tech・Culture OS Architect）は載せない。読みが未裁定の用語（御師）は読み仮名を付けない。1 行ごとの出典（vault の頁・行・as_of）は vault 側の `_build/llms.sources.json`。
- 題・説明・肩書の文字列を 2026-08-28 の立ち位置（「AI に会社を運転させ、空いた手で日本の文化を次の世代へ渡す」）へ: `index.html` の `<title>` と noscript、`components/Seo.tsx` の titleMap / descriptionMap / Person / FAQ（20 問 → vault の既定の答え 5 問）/ og:image:alt、`App.tsx` の /about、`components/LinksView.tsx`、`components/AboutView.tsx` の subtitle と intro、`config.ts`、`i18n.ts` の meta_description と hero_role_titles、`metadata.json`、`public/manifest.json`、`public/humans.txt`。
- noscript から「設計哲学: Zen-Tech」の節・Culture OS と Matsuri DAO の項・「独自性」の節（誇張を含む）を外し、引用できる 1 文（vault の現行の 4 文）に置き換えた。経歴の 1 文（年号を伴わない形）は載せていない（本人の判断待ち。noscript・llms・FAQ のどれにも出さない。載せると決まったら `tools/build_llms.py` の `INCLUDE_BACKGROUND` を True にして作り直す）。
- Matsuri DAO の説明文（`i18n.ts` の 5 言語・`components/AboutView.tsx`）を空にした（カードとリンクは残す）。JSON-LD の `birthDate`・`jobTitle` の Philosopher・`alternateName` の Takahashi Ko（`components/LinksView.tsx`）・keywords の「高橋高 Matsuri」と「Takahashi Ko developer」（`components/Seo.tsx`）を外した。
- 構成・部品・ルーティング・見た目は変えていない（文字列だけ）。本文に残っているものは `docs/12-known-issues.md` ISSUE-019。

### Added
- 最初の HTML をページごとに書き出す（`scripts/prerender.mjs`・依存なし）。これまではどの URL にも同じ空の 1 枚（`<div id="root"></div>`）が返り、題・説明・canonical・本文は JS が描くまで無かった。sitemap に載る 23 ページすべてに、題・description・canonical・hreflang・og:* を、記事には本文と Article の JSON-LD、`/articles` には一覧を入れる。文言は既存の出どころ（`components/Seo.tsx` ほか・`public/data/*.json`）から読み、新しくは作らない。
- フィード: `/rss.xml`（RSS 2.0）と `/feed.json`（JSON Feed 1.1）。`scripts/feed.mjs` が `public/data/articles.json` と `blog_posts.json` から作る（日本語）。各ページの `<head>` から案内する。
- `npm run preview` は `scripts/serve-static.mjs`（`vercel.json` の rewrites / headers と同じ読み方で dist を配る）。`npm run check:live <配信元>` は、配信された最初の HTML を JS なしで取りに行って確かめる。
- SEO Guard に静的 HTML（P1〜P5）とフィード（F1〜F3）の検査を追加。

### Changed
- 静的 HTML は公開 URL と同じパスには置かず、すべて `dist/_lang/<言語>/…` に置いて `vercel.json` の rewrites で配る（Vercel はファイルを rewrites より先に返すため、同じパスに置くと `?lang=en` に日本語が返る）。どれにも当たらない要求には、vite が作った index.html そのままの `dist/200.html` を返す。置き場所の定義は `scripts/static-routes.mjs`。この配り方は `cleanUrls` / `trailingSlash` が未設定（既定）であることが前提で、設定されたら SEO Guard がビルドを止める。
- `vercel.json`: 記事の rewrite を 1 本ずつ書くのをやめ、`/articles/:slug` の型で受ける（記事を足しても `vercel.json` は触らなくてよい）。
- ビルド: `vite build → sitemap → prerender → feed → seo-guard`。`npm run build:prerender` は `npm run build` の別名（Puppeteer は使わなくなった）。

### Fixed
- 記事の Article JSON-LD の `mainEntityOfPage` が、全記事で一覧の `/articles` を指していた。その記事自身の URL にした（静的 HTML と `components/ArticleDetailView.tsx` の両方）。

## [Unreleased] - 2026-09-16

### Fixed
- ドキュメントのドメイン表記を実装に合わせて `www.ko-takahashi.jp` に統一。`ko-takahashi.com`（別人＝シンガーソングライター 高橋功の個人サイト）を指す記述を一掃した。コードの canonical/og:url/sitemap/llms.txt は既に `c83cd83`（2026-09-12）で `.jp` へ修正済みで、本変更は docs の追随。`config.ts` の履歴コメントのみ経緯として `.com` を残置。

## [2.0.0] - 2026-03-29

### Performance
- Main bundle reduced from 1,200KB to 85KB (93% reduction)
- Images optimized from 12.2MB to 238KB WebP (98% reduction)
- Code split into 14 lazy-loaded chunks (Three.js, Framer Motion, all views)
- CSS reduced from 70KB to 46KB via Tailwind content scoping
- Font loading: preconnect + preload + display=swap strategy

### SEO / GEO
- Domain unified to `www.ko-takahashi.jp` (fixed sitemap, OG, canonical, llms.txt)
- JSON-LD migrated to unified `@graph` pattern (6 schemas: Person, Organization, WebSite, ProfilePage, BreadcrumbList, FAQPage)
- FAQ Schema expanded from 4 to 20 questions
- Page-specific canonical URLs for all routes
- hreflang tags added for 5 languages + x-default
- llms.txt expanded to 200+ lines (Quick Facts, Biography, FAQ, Citation Guide)
- llms-full.txt added (full 7-chapter story in English, project details, timeline)
- robots.txt created with 8 AI crawler explicit permissions
- noscript fallback expanded with full schema.org microdata, all platform links
- OG image created at 1200x630 with proper dimensions meta
- twitter:image meta tag added
- Article JSON-LD schema added to ArticleDetailView
- Event schema.org microdata added to ScheduleView
- SearchAction removed (no search functionality exists)

### New Features
- URL routing via History API (lib/router.ts) — deep links, back/forward, GA4 ready
- /about page — timeline, skills, philosophy, projects (bilingual)
- /links page — self-hosted link hub replacing Linktree (CollectionPage JSON-LD)
- Page transition animations (opacity + Y shift, 0.35s)
- Branded loading experience (gold spinner + shimmer)
- Vercel SPA fallback (vercel.json rewrites)
- Prerender script (scripts/prerender.mjs) for optional SSG

### UI/UX
- Hero text stagger animation (blur → sharp character reveal)
- Name letterSpacing animation (0.5em → 0.15em)
- Gold line draw animation (width: 0 → 48px)
- Scroll indicator with pulsing gold light
- Film grain noise overlay (2.5% SVG texture)
- Custom scrollbar (4px, gold/20)
- GlassCard inner glow + top-edge highlight
- Section gold dividers with centered dots
- CompanyCard hover glow gradient
- ScrollProgress tip glow effect
- About page timeline with vertical gold line + glowing dots
- Mobile navigation expanded to 4 buttons (About, Story, Articles, Links)
- Footer redesigned with serif name, nav links, separated copyright
- Filter chips changed to rounded-full with enhanced glow

### Content
- 6 internal blog articles added (Culture OS, Zen-Tech, Self-teaching, Matsuri, Education, AI Architect)
- 6 external article references (Qiita 2, Zenn 2 + 2 internal links in articles.json)
- Platform profile kit documentation (10 platforms)
- GitHub and Qiita added to socialLinks (10 → 12 sameAs)

### Type Safety
- TypeScript strict mode enabled
- `any` types completely eliminated (was 13, now 0)
- 15+ new type definitions in types.ts
- TranslationData deduplicated (i18n.ts → types.ts)

### Accessibility
- Skip navigation link ("Skip to content")
- prefers-reduced-motion: all animations disabled, canvas hidden, static fallback shown
- Custom cursor disabled for touch devices and reduced-motion users
- All buttons have type="button"
- aria-label on all interactive elements with descriptive language names
- aria-hidden="true" on decorative icons
- role="list/listitem" on article and event grids
- <time dateTime> on all dates
- <article> semantics on cards
- focus-visible gold ring on all interactive elements
- Heading hierarchy fixed (H1 as main title, not decorative label)

### Security
- Security headers added via vercel.json (HSTS, X-Frame-Options, X-Content-Type-Options, X-XSS-Protection, Referrer-Policy, Permissions-Policy)
- Cache headers for static assets (1 year immutable), images (30 days), text files (1 day)
- GEMINI_API_KEY removed from client bundle exposure
- TypeScript strict mode for runtime safety

### Documentation
- CLAUDE.md created (AI development context)
- CHANGELOG.md created
- docs/ directory with 14 files covering architecture, components, data models, SEO/GEO strategy, platform strategy, implementation roadmap, content inventory, known issues, platform profile kit

## [1.0.0] - 2025-09-25

### Initial Release
- Vite + React 18 + TypeScript portfolio
- Three.js 3D hero background
- WebGL interactive portrait
- 5-language support (ja, en, zh, ko, th)
- Framer Motion animations
- StoryView with 7-chapter narrative
- ScheduleView, ArticlesView
- SEO meta tags and basic JSON-LD
- Google Site Verification
