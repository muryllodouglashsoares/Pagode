import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Carrega o .env da raiz (sem sobrescrever o que já veio do ambiente/CI).
const file = resolve(import.meta.dirname, '../../../.env');
if (existsSync(file)) process.loadEnvFile(file);
