import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

/** CSP de produção (security.md §4). Aplicada por cabeçalho (protocolo app://) e repetida em <meta>. */
const PROD_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ');
// frame-ancestors não vale em <meta>; vai só no cabeçalho.

function cspMeta(): Plugin {
  return {
    name: 'pagode-csp-meta',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: PROD_CSP },
        injectTo: 'head-prepend',
      },
    ],
  };
}

const rootDir = resolve(import.meta.dirname, '../..');

export default defineConfig({
  main: {
    // O .env fica na raiz do monorepo (MAIN_VITE_API_URL).
    envDir: rootDir,
    build: {
      // contracts (código-fonte TS) e zod entram no bundle do main.
      externalizeDeps: { exclude: ['@pagode/contracts', 'zod'] },
      rollupOptions: { input: { index: resolve(import.meta.dirname, 'src/main/index.ts') } },
    },
  },
  preload: {
    build: {
      // Preload em sandbox só pode `require('electron')`: todo o resto é embutido.
      externalizeDeps: false,
      rollupOptions: { input: { index: resolve(import.meta.dirname, 'src/preload/index.ts') } },
    },
  },
  renderer: {
    root: resolve(import.meta.dirname, 'src/renderer'),
    plugins: [react(), cspMeta()],
    build: {
      // Fontes e imagens nunca viram data: URI (font-src 'self').
      assetsInlineLimit: 0,
      rollupOptions: { input: resolve(import.meta.dirname, 'src/renderer/index.html') },
    },
  },
});
