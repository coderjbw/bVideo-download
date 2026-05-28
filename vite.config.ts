import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.json' with { type: 'json' };
import path from 'node:path';

export default defineConfig({
  plugins: [react(), crx({ manifest })],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    hmr: { port: 5173 },
  },
  build: {
    target: 'esnext',
    rollupOptions: {
      // offscreen.html 不被 manifest 的 action/background 引用,
      // @crxjs 不会自动发现, 这里显式声明为入口
      input: {
        offscreen: 'src/offscreen/offscreen.html',
      },
    },
  },
});
