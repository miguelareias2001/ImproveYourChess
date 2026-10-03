import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';

// base relativa: funciona em qualquer caminho (Cloudflare Pages em /, ou num subcaminho).
export default defineConfig({
  base: './',
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  worker: { format: 'es' },
  plugins: [
    preact(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Improve Your Chess — Aberturas',
        short_name: 'Aberturas',
        description: 'Treino de repertório de aberturas com repetição espaçada',
        lang: 'pt-PT',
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
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        globIgnores: ['engine/**'],
        navigateFallback: 'index.html',
        // Motores (Stockfish, Maia e o WebAssembly do onnxruntime): descarregados só quando são precisos, depois sempre da cache.
        runtimeCaching: [{ urlPattern: /\/engine\/|\.wasm$/, handler: 'CacheFirst', options: { cacheName: 'engine-v1', cacheableResponse: { statuses: [200] } } }],
      },
    }),
  ],
});
