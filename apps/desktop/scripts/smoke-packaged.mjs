#!/usr/bin/env node
// Abre o app EMPACOTADO (ou instalado) e confere, pelo protocolo de depuração do Chromium,
// que a interface carrega de app://, o IPC responde e a versão confere. Não cria conta
// nem grava nada na API. Uso: node smoke-packaged.mjs <caminho do executável>
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const exe = process.argv[2];
if (!exe) {
  console.error('Informe o caminho do executável.');
  process.exit(1);
}
const manifest = resolve(import.meta.dirname, '../package.json');
const { version } = JSON.parse(readFileSync(manifest, 'utf8'));
const port = 9333;
const profile = mkdtempSync(join(tmpdir(), 'pagode-packaged-'));
const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--disable-gpu'];
if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox');

const child = spawn(resolve(exe), args, { stdio: 'ignore' });
let exited = false;
child.on('exit', () => (exited = true));
child.on('error', (error) => {
  console.error(error.message);
  exited = true;
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findPage() {
  const end = Date.now() + 60_000;
  while (Date.now() < end) {
    if (exited) throw new Error('O app encerrou antes de abrir a janela.');
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = targets.find((t) => t.url.startsWith('app://pagode/'));
      if (page) return page;
    } catch {
      // ainda subindo
    }
    await sleep(500);
  }
  throw new Error('A janela do app não apareceu em 60 s.');
}

async function evaluate(url, expression) {
  const socket = new WebSocket(url);
  await new Promise((ok, fail) => {
    socket.onopen = ok;
    socket.onerror = () => fail(new Error('Falha ao conectar na janela.'));
  });
  const reply = new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error('A janela não respondeu.')), 45_000);
    socket.onmessage = (event) => {
      clearTimeout(timer);
      ok(JSON.parse(event.data));
    };
  });
  socket.send(
    JSON.stringify({
      id: 1,
      method: 'Runtime.evaluate',
      params: { expression, awaitPromise: true, returnByValue: true },
    }),
  );
  const message = await reply;
  socket.close();
  return message.result?.result?.value;
}

let ok = false;
try {
  const page = await findPage();
  const state = await evaluate(
    page.webSocketDebuggerUrl,
    `(async () => {
      for (let i = 0; i < 300 && !document.querySelector('[data-testid="login-form"]'); i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      return {
        login: !!document.querySelector('[data-testid="login-form"]'),
        node: typeof require !== 'undefined' || typeof process !== 'undefined',
        version: (await window.pagode.app.getInfo()).data?.version,
      };
    })()`,
  );
  ok = state?.login === true && state.node === false && state.version === version;
  console.warn(`${ok ? 'OK' : 'FALHA'}: ${JSON.stringify(state)} (esperada ${version})`);
} catch (error) {
  console.error(`FALHA: ${error.message}`);
} finally {
  child.kill();
  await sleep(1500);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // O Windows pode segurar arquivos por instantes; é uma pasta temporária.
  }
}
process.exit(ok ? 0 : 1);
