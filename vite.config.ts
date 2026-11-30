import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { staticEntityGraph, serializeJsonLd } from './lib/entityGraph';

/**
 * 人（高橋高）・会社（Jon & Coo Inc.）・Matsuri の JSON-LD を、**最初の HTML に**埋める。
 * Seo.tsx（react-helmet-async）の JSON-LD は JS を実行してから入るので、
 * JS を実行しない AI クローラー（GPTBot・ClaudeBot・PerplexityBot など）には見えていなかった
 * （2026-12-01 本番 curl で application/ld+json は 0 本）。中身は lib/entityGraph.ts が唯一の正典。
 */
const entityJsonLd = () => ({
  name: 'entity-jsonld',
  transformIndexHtml(html: string) {
    return html.replace(
      '</head>',
      `    <script type="application/ld+json">${serializeJsonLd(staticEntityGraph())}</script>\n  </head>`,
    );
  },
});

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
      },
      plugins: [
        react(),
        entityJsonLd(),
        // sitemap は scripts/sitemap.mjs が唯一の生成器。
        // vite-plugin-sitemap の i18n は suffix/prefix 形式しか出せず、
        // このサイトの `?lang=xx` を表現できないため外した
        // （存在しないURLを検索エンジンに渡してしまう）。
      ],
      // NOTE: API keys must NOT be exposed to client bundles.
      // Use server-side API routes or edge functions instead.
      // define: { 'process.env.GEMINI_API_KEY': ... } — removed for security.
      build: {
        rollupOptions: {
          output: {
            manualChunks: {
              'three': ['three', '@react-three/fiber', '@react-three/drei'],
              'framer': ['framer-motion'],
            }
          }
        }
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
