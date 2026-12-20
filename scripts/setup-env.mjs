#!/usr/bin/env node
// Gera um .env local com segredos aleatórios a partir do .env.example.
// Não sobrescreve um .env existente.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const target = resolve(root, '.env');

if (existsSync(target)) {
  console.warn('.env já existe; nada foi alterado.');
  process.exit(0);
}

const secret = () => randomBytes(24).toString('base64url');
const admin = secret();
const migrator = secret();
const app = secret();
const jwt = randomBytes(32).toString('hex');

const content = readFileSync(resolve(root, '.env.example'), 'utf8')
  .replace(/^POSTGRES_PASSWORD=.*$/m, `POSTGRES_PASSWORD=${admin}`)
  .replace(/^PAGODE_MIGRATOR_PASSWORD=.*$/m, `PAGODE_MIGRATOR_PASSWORD=${migrator}`)
  .replace(/^PAGODE_APP_PASSWORD=.*$/m, `PAGODE_APP_PASSWORD=${app}`)
  .replace(
    /^(DATABASE_URL(?:_TEST)?)=postgresql:\/\/pagode_app:[^@]*@/gm,
    `$1=postgresql://pagode_app:${app}@`,
  )
  .replace(
    /^(MIGRATION_DATABASE_URL(?:_TEST)?)=postgresql:\/\/pagode_migrator:[^@]*@/gm,
    `$1=postgresql://pagode_migrator:${migrator}@`,
  )
  .replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${jwt}`);

writeFileSync(target, content, { mode: 0o600 });
console.warn('.env criado com segredos aleatórios (permissão 600).');
