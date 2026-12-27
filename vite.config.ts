import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));
const mainHtml = resolve(__dirname, 'index.html');
const controlHtml = resolve(__dirname, 'control.html');

// Multi-page input: always includes index.html; automatically includes control.html
// once created by ui-control (Stage 1) and required in Stage 2 production build.
const input: Record<string, string> = {
  main: mainHtml,
};
if (existsSync(controlHtml)) {
  input.control = controlHtml;
}

export default defineConfig({
  base: './',
  publicDir: 'public',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
      '/ws': {
        target: 'http://127.0.0.1:8787',
        ws: true,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      input,
    },
  },
});
