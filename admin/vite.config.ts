import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In dev, /api/* is proxied to the server so the admin talks to the same
// origin it will in production (nginx does the same proxying there).
export default defineConfig({
  build: { license: { fileName: 'third-party-licenses.txt' } },
  plugins: [
    react(),
    {
      name: 'kivri:license',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'LICENSE.txt',
          source: readFileSync(new URL('../LICENSE', import.meta.url)),
        });
      },
    },
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.CODEPUSH_SERVER_URL || 'http://localhost:3000',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ''),
      },
    },
  },
});
