import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Separate entry and module graph. Never load the real API, even to discover SSO.
export default defineConfig({
  root: 'demo',
  publicDir: '../public',
  base: './',
  envDir: false,
  define: {
    'import.meta.env.VITE_DOCS_URL': JSON.stringify(process.env.DOCS_URL || '/docs/'),
  },
  resolve: {
    alias: [
      {
        find: /^\.{1,2}\/api$/,
        replacement: fileURLToPath(new URL('./src/demo/client.ts', import.meta.url)),
      },
    ],
  },
  build: {
    outDir: '../../site/public/demo',
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: 'react', test: /node_modules/ }] },
      },
    },
    license: { fileName: 'third-party-licenses.txt' },
  },
  plugins: [
    react(),
    {
      name: 'kivri:isolated-console',
      generateBundle() {
        for (const id of this.getModuleIds()) {
          if (/\/src\/(api\.ts|App\.tsx)$/.test(id))
            this.error('Live Console imported by public demo');
        }
        this.emitFile({
          type: 'asset',
          fileName: 'LICENSE.txt',
          source: readFileSync(new URL('../LICENSE', import.meta.url)),
        });
      },
    },
  ],
});
