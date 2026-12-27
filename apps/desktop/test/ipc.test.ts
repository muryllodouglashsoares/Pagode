import { describe, expect, it, vi } from 'vitest';
import { IPC_ARGS_SCHEMAS, IPC_CHANNELS, ok } from '@pagode/contracts';
import { createIpcRegistrar } from '../src/main/ipc';
import type { IpcEventLike } from '../src/main/ipc';
import { isTrustedUrl, trustedOrigins } from '../src/main/security';

function setup(devServerUrl?: string) {
  const handlers = new Map<string, (e: IpcEventLike, ...a: unknown[]) => unknown>();
  const log = { warn: vi.fn(), error: vi.fn() };
  const reg = createIpcRegistrar({
    ipcMain: { handle: (c, l) => void handlers.set(c, l) },
    origins: () => trustedOrigins(devServerUrl),
    log,
  });
  const invoke = (channel: string, event: IpcEventLike, ...args: unknown[]) =>
    handlers.get(channel)!(event, ...args);
  return { reg, invoke, log, handlers };
}
const good: IpcEventLike = { senderFrame: { url: 'app://pagode/index.html', parent: null } };

describe('IPC validado e restrito', () => {
  it('aceita remetente confiável com argumentos válidos (e normaliza a entrada)', async () => {
    const { reg, invoke } = setup();
    const handler = vi.fn(async () => ok('feito'));
    reg.handle(IPC_CHANNELS.authLogin, handler);
    const res = await invoke(IPC_CHANNELS.authLogin, good, {
      email: ' ANA@x.com ',
      password: 'abc',
    });
    expect(res).toEqual({ ok: true, data: 'feito' });
    expect(handler).toHaveBeenCalledWith({ email: 'ana@x.com', password: 'abc' });
  });

  it.each([
    ['origem externa', { senderFrame: { url: 'https://evil.example/', parent: null } }],
    ['host parecido', { senderFrame: { url: 'app://pagode.evil.com/', parent: null } }],
    ['file://', { senderFrame: { url: 'file:///etc/passwd', parent: null } }],
    ['subframe', { senderFrame: { url: 'app://pagode/index.html', parent: {} } }],
    ['sem frame', { senderFrame: null }],
  ] as [string, IpcEventLike][])('rejeita %s sem executar o handler', async (_n, event) => {
    const { reg, invoke, log } = setup();
    const handler = vi.fn(async () => ok(1));
    reg.handle(IPC_CHANNELS.authLogout, handler);
    const res = (await invoke(IPC_CHANNELS.authLogout, event)) as {
      ok: boolean;
      error: { code: string };
    };
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe('FORBIDDEN_ORIGIN');
    expect(handler).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalled();
  });

  it('rejeita payload inválido com erros por campo, sem chamar o handler', async () => {
    const { reg, invoke } = setup();
    const handler = vi.fn(async () => ok(1));
    reg.handle(IPC_CHANNELS.authRegister, handler);
    const res = (await invoke(IPC_CHANNELS.authRegister, good, {
      displayName: '',
      email: 'ruim',
      password: 'curta',
    })) as { ok: false; error: { code: string; fieldErrors: Record<string, string> } };
    expect(res.error.code).toBe('VALIDATION_ERROR');
    expect(Object.keys(res.error.fieldErrors).sort()).toEqual(['displayName', 'email', 'password']);
    expect(JSON.stringify(res)).not.toContain('curta');
    expect(handler).not.toHaveBeenCalled();
  });

  it('rejeita campos extras, argumentos a mais e tipos errados', async () => {
    const { reg, invoke } = setup();
    const handler = vi.fn(async () => ok(1));
    reg.handle(IPC_CHANNELS.authLogin, handler);
    reg.handle(IPC_CHANNELS.authLogout, handler);
    const extraKey = (await invoke(IPC_CHANNELS.authLogin, good, {
      email: 'a@b.co',
      password: 'x',
      role: 'admin',
    })) as { ok: boolean };
    const extraArg = (await invoke(IPC_CHANNELS.authLogout, good, 'surpresa')) as { ok: boolean };
    const wrongType = (await invoke(IPC_CHANNELS.authLogin, good, 'string')) as { ok: boolean };
    const proto = (await invoke(
      IPC_CHANNELS.authLogin,
      good,
      JSON.parse('{"__proto__":{"x":1},"email":"a@b.co","password":"x"}'),
    )) as { ok: boolean };
    expect([extraKey.ok, extraArg.ok, wrongType.ok, proto.ok]).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(handler).not.toHaveBeenCalled();
  });

  it('exceção no handler vira erro genérico, sem vazar mensagem nem pilha', async () => {
    const { reg, invoke, log } = setup();
    reg.handle(IPC_CHANNELS.authLogout, async () => {
      throw new Error('senha=hunter2 em /home/ana/.config');
    });
    const res = (await invoke(IPC_CHANNELS.authLogout, good)) as {
      ok: false;
      error: { code: string; message: string };
    };
    expect(res.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res)).not.toMatch(/hunter2|\/home|at /);
    expect(log.error).toHaveBeenCalled();
  });

  it('em desenvolvimento aceita o servidor do Vite, e somente ele', () => {
    const o = trustedOrigins('http://localhost:5173');
    expect(isTrustedUrl('http://localhost:5173/', o)).toBe(true);
    expect(isTrustedUrl('http://localhost:5174/', o)).toBe(false);
    expect(isTrustedUrl('http://localhost:5173/', trustedOrigins(undefined))).toBe(false);
  });

  it('só existem canais invoke declarados em contracts', () => {
    expect(Object.keys(IPC_ARGS_SCHEMAS).sort()).toEqual([
      'app:get-info',
      'auth:get-session',
      'auth:login',
      'auth:logout',
      'auth:register',
      'connection:get-state',
      'monitors:create',
      'monitors:delete',
      'monitors:get',
      'monitors:list',
      'monitors:pause',
      'monitors:resume',
      'monitors:update',
    ]);
  });
});
