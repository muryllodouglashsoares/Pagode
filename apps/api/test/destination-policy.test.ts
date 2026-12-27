import { describe, expect, it } from 'vitest';
import { monitorUrlSchema } from '@pagode/contracts';
import { isPublicAddress, resolveDestination } from '../src/modules/monitors/destination-policy';

const PUBLIC = async () => ['93.184.216.34'];
const reason = async (url: string, resolver = PUBLIC) => {
  const parsed = monitorUrlSchema.safeParse(url);
  if (!parsed.success) return 'SYNTAX';
  const result = await resolveDestination(parsed.data, resolver);
  return result.ok ? 'OK' : result.reason;
};

describe('política de destino (security.md §8.3)', () => {
  it.each([
    'http://127.0.0.1/',
    'http://localhost/',
    'http://localhost./',
    'http://app.localhost/',
    'http://[::1]/',
    'http://0.0.0.0/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://0177.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/',
    'http://168.63.129.16/',
    'http://10.0.0.5/',
    'http://172.16.0.1/',
    'http://192.168.1.1/',
    'http://100.64.0.1/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:a9fe:a9fe]/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
    'http://[2002:7f00:1::]/',
    'http://intranet/',
    'http://printer.local/',
  ])('bloqueia %s', async (url) => {
    expect(await reason(url)).toBe('BLOCKED');
  });

  it.each([
    'ftp://example.com/',
    'file:///etc/passwd',
    'gopher://example.com/',
    'javascript:alert(1)',
    'http://user:pass@example.com/',
    'http://example.com@127.0.0.1/',
    'http://exa mple.com/',
    'http:\\\\example.com',
    'http:example.com',
    'http://',
    `https://example.com/${'a'.repeat(2050)}`,
  ])('rejeita a sintaxe de %s', async (url) => {
    expect(await reason(url)).toBe('SYNTAX');
  });

  it('aceita só as portas 80 e 443', async () => {
    for (const port of [22, 5432, 6379, 8080]) {
      expect(await reason(`http://example.com:${port}/`)).toBe('PORT');
    }
    expect(await reason('http://example.com:443/')).toBe('OK');
  });

  it('valida todos os endereços resolvidos', async () => {
    expect(await reason('https://a.example.com/', async () => ['10.1.2.3'])).toBe('BLOCKED');
    expect(await reason('https://a.example.com/', async () => ['8.8.8.8', '127.0.0.1'])).toBe(
      'BLOCKED',
    );
    expect(
      await reason('https://a.example.com/', async () => {
        throw new Error('ENOTFOUND');
      }),
    ).toBe('UNRESOLVED');
  });

  it('rebinding: cada chamada revalida o que o DNS devolve naquele momento', async () => {
    let calls = 0;
    const flip = async () => (calls++ === 0 ? ['8.8.8.8'] : ['127.0.0.1']);
    expect(await reason('https://r.example.com/', flip)).toBe('OK');
    expect(await reason('https://r.example.com/', flip)).toBe('BLOCKED');
  });

  it('classifica endereços IPv6 e IPv4', () => {
    expect(isPublicAddress('2606:4700:4700::1111')).toBe(true);
    expect(isPublicAddress('2001:db8::1')).toBe(false);
    expect(isPublicAddress('64:ff9b::a9fe:a9fe')).toBe(false);
    expect(isPublicAddress('1.1.1.1')).toBe(true);
    expect(isPublicAddress('não é ip')).toBe(false);
  });
});
