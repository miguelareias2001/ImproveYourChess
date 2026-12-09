import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';

// a cache dos motores muda de nome quando o Stockfish, o onnxruntime ou o modelo do Maia mudam (a antiga apaga-se ao arrancar)
const version = (pkg: string) => JSON.parse(readFileSync(`node_modules/${pkg}/package.json`, 'utf8')).version;
const engineCache = `engine-sf${version('stockfish')}-ort${version('onnxruntime-web')}-maia2-rapid-int8`;

// base relativa: funciona em qualquer caminho (Cloudflare Pages em /, ou num subcaminho).
export default defineConfig({
  base: './',
  define: { 'import.meta.env.VITE_ENGINE_CACHE': JSON.stringify(engineCache) },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  worker: { format: 'es' },
  plugins: [
    preact(),
    VitePWA({
      registerType: 'prompt', // a nova versão entra fora do treino (app.tsx), não a meio de um exercício
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Improve Your Chess',
        short_name: 'Improve Your Chess',
        description: 'Learn your openings and fix the mistakes from your own games, with spaced repetition',
        lang: 'en',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#1e1e1e',
        theme_color: '#1e1e1e',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,txt}'], // txt: o livro de aberturas (src/lib/book.ts) e os problemas (src/lib/puzzles.ts)
        // as páginas estáticas do site (apresentação, privacidade, termos) não entram na app: vêm sempre da rede
        globIgnores: ['engine/**', 'pt/**', 'en/**', 'site/**', 'robots.txt'],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/(pt|en)(\/|$)/],
        // Motores (Stockfish, Maia e o WebAssembly do onnxruntime): descarregados só quando são precisos, depois sempre da cache.
        runtimeCaching: [{ urlPattern: /\/engine\/|\.wasm$/, handler: 'CacheFirst', options: { cacheName: engineCache, cacheableResponse: { statuses: [200] } } }],
      },
    }),
  ],
});
