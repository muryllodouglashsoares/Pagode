import { describe, expect, it } from 'vitest';
import {
  IPC_ARGS_SCHEMAS,
  IPC_CHANNELS,
  loginInputSchema,
  registerInputSchema,
  toFieldErrors,
} from '../src';

describe('registerInputSchema', () => {
  const base = { displayName: 'Ana', email: 'Ana@X.com ', password: 'uma senha longa' };

  it('normaliza o e-mail (RF-AUT-02)', () => {
    const parsed = registerInputSchema.parse(base);
    expect(parsed.email).toBe('ana@x.com');
  });

  it('exige senha de 10 a 128 caracteres', () => {
    expect(registerInputSchema.safeParse({ ...base, password: '123456789' }).success).toBe(false);
    expect(registerInputSchema.safeParse({ ...base, password: '1234567890' }).success).toBe(true);
    expect(registerInputSchema.safeParse({ ...base, password: 'a'.repeat(129) }).success).toBe(
      false,
    );
    expect(registerInputSchema.safeParse({ ...base, password: 'a'.repeat(128) }).success).toBe(
      true,
    );
  });

  it('conta pontos de código, não unidades UTF-16', () => {
    expect(registerInputSchema.safeParse({ ...base, password: '😀'.repeat(10) }).success).toBe(
      true,
    );
  });

  it('rejeita senha igual ao e-mail', () => {
    const r = registerInputSchema.safeParse({
      displayName: 'Ana',
      email: 'ana.silva@example.com',
      password: 'Ana.Silva@Example.com',
    });
    expect(r.success).toBe(false);
  });

  it('rejeita campos extras (mass assignment) sem ecoar valores', () => {
    const r = registerInputSchema.safeParse({ ...base, isAdmin: true });
    expect(r.success).toBe(false);
    if (!r.success) expect(JSON.stringify(toFieldErrors(r.error))).not.toContain('true');
  });

  it('erros por campo não contêm a senha', () => {
    const r = registerInputSchema.safeParse({ ...base, password: 'curta', email: 'invalido' });
    expect(r.success).toBe(false);
    if (!r.success) {
      const fields = toFieldErrors(r.error);
      expect(Object.keys(fields).sort()).toEqual(['email', 'password']);
      expect(JSON.stringify(fields)).not.toContain('curta');
    }
  });
});

describe('IPC_ARGS_SCHEMAS', () => {
  it('canais sem argumentos rejeitam argumentos extras', () => {
    expect(IPC_ARGS_SCHEMAS[IPC_CHANNELS.authLogout].safeParse([]).success).toBe(true);
    expect(IPC_ARGS_SCHEMAS[IPC_CHANNELS.authLogout].safeParse(['x']).success).toBe(false);
  });
  it('login é estrito', () => {
    expect(loginInputSchema.safeParse({ email: 'a@b.co', password: 'x', extra: 1 }).success).toBe(
      false,
    );
  });
});
