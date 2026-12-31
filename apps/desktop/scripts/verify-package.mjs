#!/usr/bin/env node
// Confere o pacote gerado pelo electron-builder: conteúdo, segredos, URL da API, versão,
// fuses e (no Windows) o instalador. Uso: MAIN_VITE_API_URL=... node verify-package.mjs [pasta]
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import * as asar from '@electron/asar';
import { FuseV1Options, getCurrentFuseWire } from '@electron/fuses';

const appDir = resolve(import.meta.dirname, '..');
const unpacked = resolve(process.argv[2] ?? join(appDir, 'dist/win-unpacked'));
const { version } = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'));
const apiUrl = process.env.MAIN_VITE_API_URL;
const failures = [];
const check = (name, pass) => {
  console.warn(`${pass ? 'OK   ' : 'FALHA'} ${name}`);
  if (!pass) failures.push(name);
};

const archive = join(unpacked, 'resources/app.asar');
if (!existsSync(archive)) {
  console.error(`Pacote não encontrado: ${archive}`);
  process.exit(1);
}

const entries = asar
  .listPackage(archive)
  .map((e) => e.replaceAll('\\', '/').slice(1))
  .filter(Boolean);
const files = entries.filter((e) => !('files' in asar.statFile(archive, join(...e.split('/')))));
const read = (file) => asar.extractFile(archive, join(...file.split('/'))).toString('utf8');

for (const required of [
  'package.json',
  'out/main/index.js',
  'out/preload/index.js',
  'out/renderer/index.html',
]) {
  check(`contém ${required}`, files.includes(required));
}
const extra = files.filter((f) => f !== 'package.json' && !f.startsWith('out/'));
check(`só out/ e package.json${extra.length ? `: ${extra.join(', ')}` : ''}`, extra.length === 0);

const onDisk = readdirSync(unpacked, { recursive: true }).map(String);
check(
  'nenhum .env ou sessão no pacote',
  ![...files, ...onDisk].some((f) => /^(\.env|session\.bin)/.test(basename(f))),
);

const secret =
  /postgres(ql)?:\/\/|DATABASE_URL|JWT_SECRET|-----BEGIN [A-Z ]*PRIVATE KEY|gh[pousr]_[A-Za-z0-9]{36}/;
const leaked = files.filter((f) => /\.(js|json|html|css)$/.test(f) && secret.test(read(f)));
check(`sem credenciais${leaked.length ? `: ${leaked.join(', ')}` : ''}`, leaked.length === 0);

const manifest = JSON.parse(read('package.json'));
check(`versão ${version}`, manifest.version === version);
check('nome do produto Pagode', manifest.productName === 'Pagode');

check(
  'URL da API de produção embutida',
  Boolean(apiUrl?.startsWith('https://')) &&
    read('out/main/index.js').includes(JSON.stringify(apiUrl)),
);
// O HTML gerado grava o apóstrofo como &#39;.
const html = read('out/renderer/index.html').replaceAll('&#39;', "'");
check('CSP de produção no renderer', html.includes("connect-src 'none'"));

const windows = existsSync(join(unpacked, 'Pagode.exe'));
const binary = join(unpacked, windows ? 'Pagode.exe' : 'pagode');
const wire = await getCurrentFuseWire(binary);
for (const [name, enabled] of [
  ['RunAsNode', false],
  ['EnableNodeOptionsEnvironmentVariable', false],
  ['EnableNodeCliInspectArguments', false],
  ['OnlyLoadAppFromAsar', true],
  ['EnableEmbeddedAsarIntegrityValidation', true],
]) {
  // O fio guarda o caractere ASCII: '1' ligado, '0' desligado.
  check(
    `fuse ${name} ${enabled ? 'ligado' : 'desligado'}`,
    wire[FuseV1Options[name]] === (enabled ? 49 : 48),
  );
}

if (windows) {
  const installer = join(unpacked, '..', `Pagode-Setup-${version}-x64.exe`);
  check(
    `instalador ${basename(installer)}`,
    existsSync(installer) && readFileSync(installer).subarray(0, 2).toString() === 'MZ',
  );
}

process.exit(failures.length ? 1 : 0);
