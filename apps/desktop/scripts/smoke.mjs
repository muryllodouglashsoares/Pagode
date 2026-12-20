#!/usr/bin/env node
// Abre o app REAL (build em out/) e confere hardening + fluxo ponta a ponta.
// Linux sem display: usa xvfb-run. Como root (containers/CI), passa --no-sandbox ao Chromium.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const electronBin = require('electron');
const appDir = resolve(import.meta.dirname, '..');

const args = [appDir, '--disable-gpu'];
if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox');
const needsXvfb = process.platform === 'linux' && !process.env.DISPLAY;
const [cmd, cmdArgs] = needsXvfb ? ['xvfb-run', ['-a', electronBin, ...args]] : [electronBin, args];

const child = spawn(cmd, cmdArgs, {
  env: { ...process.env, PAGODE_SMOKE: '1', ELECTRON_ENABLE_LOGGING: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
child.stdout.on('data', (d) => (out += d));
child.stderr.on('data', (d) => (out += d));
const timer = setTimeout(() => {
  console.error('Tempo esgotado (120 s).');
  child.kill('SIGKILL');
}, 120_000);

child.on('exit', (code) => {
  clearTimeout(timer);
  const line = out.split('\n').find((l) => l.startsWith('PAGODE_SMOKE_RESULT '));
  if (!line) {
    console.error(out.slice(-3000));
    console.error('A verificação não produziu resultado.');
    process.exit(1);
  }
  const result = JSON.parse(line.slice('PAGODE_SMOKE_RESULT '.length));
  for (const c of result.checks)
    console.warn(
      `${c.pass ? 'OK   ' : 'FALHA'} ${c.name}${c.pass ? '' : `  → ${JSON.stringify(c.detail)}`}`,
    );
  console.warn(`\n${result.passed} ok, ${result.failed} falha(s)`);
  process.exit(result.failed === 0 && code === 0 ? 0 : 1);
});
