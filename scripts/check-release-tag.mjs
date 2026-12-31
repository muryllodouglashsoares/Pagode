#!/usr/bin/env node
// Uma tag só gera Release se for exatamente `v<version>` de apps/desktop/package.json.
// Só X.Y.Z: é o formato que a API entende em MIN_CLIENT_VERSION.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const tag = process.argv[2] ?? '';
const manifest = resolve(import.meta.dirname, '../apps/desktop/package.json');
const { version } = JSON.parse(readFileSync(manifest, 'utf8'));

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`A versão "${version}" do desktop não está no formato X.Y.Z.`);
  process.exit(1);
}
if (tag !== `v${version}`) {
  console.error(`Tag "${tag}" não corresponde à versão do desktop: esperado "v${version}".`);
  process.exit(1);
}
console.warn(`Tag ${tag} confere com a versão do desktop.`);
