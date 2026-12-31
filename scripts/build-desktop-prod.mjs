#!/usr/bin/env node
// Build do desktop para distribuição: exige a URL HTTPS da API e a embute no app.
// Origem, em ordem: variável MAIN_VITE_API_URL do ambiente, depois `.env.release` na raiz.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

const root = resolve(import.meta.dirname, '..');
const file = resolve(root, '.env.release');
const fromFile = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
const raw = process.env.MAIN_VITE_API_URL || fromFile.MAIN_VITE_API_URL;

function fail(message) {
  console.error(`Build de produção cancelado: ${message}`);
  process.exit(1);
}

if (!raw) fail('defina MAIN_VITE_API_URL (no ambiente ou em .env.release).');
let url;
try {
  url = new URL(raw);
} catch {
  fail('MAIN_VITE_API_URL não é uma URL válida.');
}
const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
if (url.protocol !== 'https:' || local) fail('a URL precisa ser HTTPS e não pode ser local.');
if (url.username || url.password || url.search || url.hash) {
  fail('a URL não pode ter credenciais, query string ou fragmento.');
}

// `--check`: só valida a URL (usado pelo workflow antes de instalar e compilar).
if (process.argv.includes('--check')) process.exit(0);

console.warn(`API embutida no build: ${url.origin}${url.pathname}`);
const result = spawnSync('pnpm --filter @pagode/desktop build', {
  cwd: root,
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, MAIN_VITE_API_URL: raw },
});
process.exit(result.status ?? 1);
