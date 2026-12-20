import type { ConnectionState } from '@pagode/contracts';
import type { ConnectivityEvent } from './api-client';

export interface Timers {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const defaultTimers: Timers = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
};

/**
 * Estado de conexão com a API (RF-SHL-05, security.md §9):
 *  1ª falha → `reconnecting`; 3 falhas seguidas → `offline`; qualquer resposta → `online`.
 * Enquanto não estiver `online`, sonda `/health` a cada 15 s.
 */
export class ConnectionMonitor {
  private state: ConnectionState = 'reconnecting';
  private failures = 0;
  private poller: unknown = null;
  private readonly listeners = new Set<(s: ConnectionState) => void>();

  constructor(
    private readonly probe: () => Promise<void>,
    private readonly timers: Timers = defaultTimers,
    private readonly pollMs = 15_000,
    private readonly offlineAfter = 3,
  ) {}

  getState(): ConnectionState {
    return this.state;
  }

  onChange(listener: (s: ConnectionState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Ligado ao `onConnectivity` do ApiClient. */
  report(event: ConnectivityEvent): void {
    if (event === 'reachable') {
      this.failures = 0;
      this.set('online');
      return;
    }
    this.failures += 1;
    this.set(this.failures >= this.offlineAfter ? 'offline' : 'reconnecting');
  }

  start(): void {
    void this.probe();
    this.poller ??= this.timers.setInterval(() => {
      if (this.state !== 'online') void this.probe();
    }, this.pollMs);
  }

  stop(): void {
    if (this.poller !== null) this.timers.clearInterval(this.poller);
    this.poller = null;
  }

  private set(next: ConnectionState): void {
    if (next === this.state) return;
    this.state = next;
    for (const l of this.listeners) l(next);
  }
}
