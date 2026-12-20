import { describe, expect, it, vi } from 'vitest';
import { ConnectionMonitor } from '../src/main/connection-monitor';
import { SafeStorageTokenStore } from '../src/main/token-store';
import { memoryFs, xorSafeStorage } from './helpers';

describe('SafeStorageTokenStore', () => {
  const FILE = '/data/session.bin';
  it('grava CIFRADO (nunca o texto puro), com permissão 0600, e lê de volta', async () => {
    const fs = memoryFs();
    const writes: { mode: number }[] = [];
    const orig = fs.writeFile;
    fs.writeFile = async (p, d, o) => {
      writes.push(o);
      return orig(p, d, o);
    };
    const store = new SafeStorageTokenStore({
      safeStorage: xorSafeStorage({ backend: 'gnome_libsecret' }),
      filePath: FILE,
      fs,
    });
    expect(await store.save('refresh-token-secreto')).toBe(true);
    expect(fs.files.get(FILE)!.toString()).not.toContain('refresh-token-secreto');
    expect(writes[0]!.mode).toBe(0o600);
    expect(fs.files.has(`${FILE}.tmp`)).toBe(false);
    expect(await store.load()).toBe('refresh-token-secreto');
  });
  it('sem criptografia disponível OU backend basic_text: não persiste e nada vai ao disco', async () => {
    for (const ss of [
      xorSafeStorage({ available: false }),
      xorSafeStorage({ backend: 'basic_text' }),
    ]) {
      const fs = memoryFs();
      const store = new SafeStorageTokenStore({ safeStorage: ss, filePath: FILE, fs });
      expect(store.isSecure()).toBe(false);
      expect(await store.save('x')).toBe(false);
      expect(fs.files.size).toBe(0);
      expect(await store.load()).toBeNull();
    }
  });
  it('arquivo corrompido ou ilegível é descartado', async () => {
    const fs = memoryFs();
    const ss = {
      ...xorSafeStorage(),
      decryptString: () => {
        throw new Error('bad');
      },
    };
    fs.files.set(FILE, Buffer.from('lixo'));
    const store = new SafeStorageTokenStore({ safeStorage: ss, filePath: FILE, fs });
    expect(await store.load()).toBeNull();
    expect(fs.files.has(FILE)).toBe(false);
  });
  it('clear apaga o arquivo (logout)', async () => {
    const fs = memoryFs();
    const store = new SafeStorageTokenStore({ safeStorage: xorSafeStorage(), filePath: FILE, fs });
    await store.save('t');
    await store.clear();
    expect(fs.files.size).toBe(0);
  });
});

describe('ConnectionMonitor', () => {
  const timers = () => {
    let fn: (() => void) | null = null;
    return {
      t: {
        setInterval: (f: () => void) => {
          fn = f;
          return 1;
        },
        clearInterval: () => {
          fn = null;
        },
      },
      tick: () => fn?.(),
      active: () => fn !== null,
    };
  };
  it('online → reconnecting (1ª falha) → offline (3ª) → online ao voltar', () => {
    const m = new ConnectionMonitor(async () => {}, timers().t);
    const seen: string[] = [];
    m.onChange((s) => seen.push(s));
    m.report('reachable');
    m.report('unreachable');
    m.report('unreachable');
    m.report('unreachable');
    m.report('reachable');
    expect(seen).toEqual(['online', 'reconnecting', 'offline', 'online']);
  });
  it('sonda /health a cada 15 s só enquanto não estiver online', () => {
    const probe = vi.fn(async () => {});
    const tm = timers();
    const m = new ConnectionMonitor(probe, tm.t, 15_000);
    m.start();
    expect(probe).toHaveBeenCalledTimes(1);
    tm.tick();
    expect(probe).toHaveBeenCalledTimes(2);
    m.report('reachable');
    tm.tick();
    expect(probe).toHaveBeenCalledTimes(2);
    m.stop();
    expect(tm.active()).toBe(false);
  });
  it('permite cancelar a assinatura', () => {
    const m = new ConnectionMonitor(async () => {}, timers().t);
    const cb = vi.fn();
    const off = m.onChange(cb);
    off();
    m.report('reachable');
    expect(cb).not.toHaveBeenCalled();
  });
});
