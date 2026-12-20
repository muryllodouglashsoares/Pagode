import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DesktopConfigError, resolveApiUrl } from '../src/main/config';
import { resolveAssetPath } from '../src/main/protocol';
import { PROD_CSP } from '../src/main/security';

describe('protocolo app:// — path traversal', () => {
  const root = resolve('/srv/app/renderer');
  it('resolve arquivos legítimos dentro do build', () => {
    expect(resolveAssetPath(root, '/')).toBe(resolve(root, 'index.html'));
    expect(resolveAssetPath(root, '/assets/app-123.js')).toBe(resolve(root, 'assets/app-123.js'));
  });
  it.each([
    '/../../etc/passwd',
    '/%2e%2e/%2e%2e/etc/passwd',
    '/%2E%2E%2fsecret',
    '/assets/../../package.json',
    '/..%5c..%5cwindows',
    '/a\\..\\b',
    '/%00',
    '/%E0%A4%A',
  ])('bloqueia %s', (p) => {
    expect(resolveAssetPath(root, p)).toBeNull();
  });
});

describe('CSP de produção', () => {
  it('segue o security.md §4: sem rede, sem inline, sem eval', () => {
    expect(PROD_CSP).toContain("default-src 'none'");
    expect(PROD_CSP).toContain("connect-src 'none'");
    expect(PROD_CSP).toContain("script-src 'self'");
    expect(PROD_CSP).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(PROD_CSP).toContain("frame-ancestors 'none'");
  });
});

describe('resolveApiUrl', () => {
  it('aceita https e remove barra final', () => {
    expect(resolveApiUrl('https://api.pagode.app/', true)).toBe('https://api.pagode.app');
    expect(resolveApiUrl('https://api.pagode.app/base/', true)).toBe('https://api.pagode.app/base');
  });
  it('aceita http://localhost só fora do app empacotado', () => {
    expect(resolveApiUrl('http://localhost:3333', false)).toBe('http://localhost:3333');
    expect(() => resolveApiUrl('http://localhost:3333', true)).toThrow(DesktopConfigError);
  });
  it.each([
    undefined,
    '',
    'nao-e-url',
    'http://api.pagode.app',
    'ftp://x.y',
    'https://u:p@x.y',
    'https://x.y/?a=1',
    'file:///x',
  ])('rejeita %s', (raw) => {
    expect(() => resolveApiUrl(raw, false)).toThrow(DesktopConfigError);
  });
});
