import type { Logger } from 'pino';
import { executeCheck } from './check/execute-check';
import type { ExecutionDeps } from './check/execute-check';
import type { CheckQueue, ClaimedRequest } from './persistence/check-queue';

const MAX_BACKOFF_MS = 30_000;

export interface RunnerOptions {
  queue: CheckQueue;
  concurrency: number;
  pollIntervalMs: number;
  log: Logger;
  execution?: ExecutionDeps;
}

/**
 * Consome os pedidos feitos pela API. Não agenda nada: monitores só são verificados quando há
 * um pedido (o scheduler é a Fase 4).
 */
export class Runner {
  private readonly inFlight = new Set<Promise<void>>();
  private readonly shutdown = new AbortController();
  private stopping = false;
  private loop: Promise<void> | undefined;
  private wake: (() => void) | undefined;

  constructor(private readonly options: RunnerOptions) {}

  start(): void {
    this.loop ??= this.poll();
  }

  /** Pega o que couber no limite de concorrência e dispara. Devolve quantos pegou. */
  async runOnce(): Promise<number> {
    await this.options.queue.expireStale();
    const free = this.options.concurrency - this.inFlight.size;
    if (free <= 0) return 0;
    const requests = await this.options.queue.claim(free);
    for (const request of requests) {
      const task = this.process(request).finally(() => this.inFlight.delete(task));
      this.inFlight.add(task);
    }
    return requests.length;
  }

  async idle(): Promise<void> {
    await Promise.all(this.inFlight);
  }

  /** Para de pegar pedidos, espera os em andamento e, passado o prazo, os interrompe. */
  async stop(graceMs: number): Promise<void> {
    this.stopping = true;
    this.wake?.();
    await this.loop;
    const timer = setTimeout(() => this.shutdown.abort(), graceMs);
    await this.idle();
    clearTimeout(timer);
  }

  private async poll(): Promise<void> {
    let delay = this.options.pollIntervalMs;
    while (!this.stopping) {
      try {
        await this.runOnce();
        delay = this.options.pollIntervalMs;
      } catch (error) {
        // Banco fora do ar não encerra o worker: espera cada vez mais e tenta de novo.
        this.options.log.error({ err: error }, 'falha ao consultar pedidos');
        delay = Math.min(delay * 2, Math.max(MAX_BACKOFF_MS, this.options.pollIntervalMs));
      }
      if (this.stopping) break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }

  /** Nunca rejeita: uma verificação com problema não afeta as outras. */
  private async process(request: ClaimedRequest): Promise<void> {
    const { queue, log, execution } = this.options;
    const context = { checkId: request.id, monitorId: request.monitorId };
    try {
      const monitor = await queue.loadMonitor(request.monitorId);
      if (!monitor) return; // excluído: o pedido saiu junto, em cascata
      if (!monitor.active) return await queue.close(request, 'CANCELLED');

      const result = await executeCheck(monitor, execution, this.shutdown.signal);
      if (!(await queue.complete(request, result))) {
        log.warn(context, 'resultado descartado: o pedido não está mais em execução');
        return;
      }
      // Da URL, só o host vai para o log (security.md S-13).
      log.info(
        {
          ...context,
          host: URL.canParse(monitor.url) ? new URL(monitor.url).host : undefined,
          outcome: result.outcome,
          failureKind: result.failureKind,
          latencyMs: result.latencyMs,
        },
        'verificação concluída',
      );
    } catch (error) {
      log.error({ ...context, err: error }, 'verificação sem resultado persistido');
      // Se o banco estiver fora, o pedido fica `RUNNING` e `expireStale` o encerra depois.
      await queue.close(request, 'FAILED').catch(() => {});
    }
  }
}
