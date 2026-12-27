import { describe, expect, it } from 'vitest';
import { createMonitorSchema, updateMonitorSchema } from '../src';

const valid = { name: ' API ', url: 'https://example.com', authorizationConfirmed: true as const };

describe('contrato de monitor', () => {
  it('aplica os padrões e normaliza nome e URL', () => {
    expect(createMonitorSchema.parse(valid)).toMatchObject({
      name: 'API',
      url: 'https://example.com/',
      method: 'GET',
      intervalSeconds: 300,
      timeoutMs: 10000,
    });
  });

  it('a edição não injeta padrões e recusa dono e alteração vazia', () => {
    expect(updateMonitorSchema.parse({ name: 'x' })).toEqual({ name: 'x' });
    expect(updateMonitorSchema.safeParse({ userId: 'x' }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({}).success).toBe(false);
  });
});
