import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../..');
const { version } = JSON.parse(
  readFileSync(resolve(root, 'apps/desktop/package.json'), 'utf8'),
) as { version: string };

const run = (script: string, args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [resolve(root, 'scripts', script), ...args], {
    env: { ...process.env, ...env },
  }).status;

describe('tag de release', () => {
  it('aceita somente v<versão do desktop>', () => {
    expect(run('check-release-tag.mjs', [`v${version}`])).toBe(0);
    for (const tag of [version, `v${version}-beta.1`, 'v999.0.0', '']) {
      expect(run('check-release-tag.mjs', [tag]), tag).toBe(1);
    }
  });
});

describe('URL de produção (--check)', () => {
  const check = (url: string) =>
    run('build-desktop-prod.mjs', ['--check'], { MAIN_VITE_API_URL: url });

  it('aceita HTTPS público', () => {
    expect(check('https://api.example.com')).toBe(0);
  });

  it.each([
    'http://api.example.com',
    'https://localhost:3333',
    'https://127.0.0.1',
    'https://user:senha@api.example.com',
    'https://api.example.com?x=1',
    'não é url',
  ])('recusa %s', (url) => {
    expect(check(url)).toBe(1);
  });
});
