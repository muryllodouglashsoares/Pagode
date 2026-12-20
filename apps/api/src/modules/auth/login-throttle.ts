import type { Clock } from '../../shared/time/clock';

export interface ThrottleOptions {
  maxFailures: number;
  windowMs: number;
  /** Teto de chaves em memória (evita crescimento ilimitado sob ataque). */
  maxKeys?: number;
}

export type ThrottleCheck = { blocked: false } | { blocked: true; retryAfterSeconds: number };

/**
 * RF-AUT-04: após N falhas na janela, bloqueia temporariamente a chave (e-mail + IP).
 * Só falhas contam; login bem-sucedido zera. Estado em memória: vale por instância
 * da API (limitação conhecida do MVP; mover para o banco ao escalar horizontalmente).
 */
export class LoginThrottle {
  private readonly failures = new Map<string, number[]>();

  constructor(
    private readonly options: ThrottleOptions,
    private readonly clock: Clock,
  ) {}

  check(key: string): ThrottleCheck {
    const now = this.clock().getTime();
    const list = this.prune(key, now);
    if (list.length >= this.options.maxFailures) {
      const oldest = list[0] ?? now;
      const retryMs = oldest + this.options.windowMs - now;
      return { blocked: true, retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)) };
    }
    return { blocked: false };
  }

  recordFailure(key: string): void {
    const now = this.clock().getTime();
    const list = this.prune(key, now);
    list.push(now);
    this.failures.delete(key); // reinsere ao fim: mantém a ordem de "mais recente"
    this.failures.set(key, list);
    const maxKeys = this.options.maxKeys ?? 10_000;
    while (this.failures.size > maxKeys) {
      const oldestKey = this.failures.keys().next().value;
      if (oldestKey === undefined) break;
      this.failures.delete(oldestKey);
    }
  }

  reset(key: string): void {
    this.failures.delete(key);
  }

  private prune(key: string, now: number): number[] {
    const list = (this.failures.get(key) ?? []).filter((t) => now - t < this.options.windowMs);
    if (list.length === 0) this.failures.delete(key);
    else this.failures.set(key, list);
    return list;
  }
}
