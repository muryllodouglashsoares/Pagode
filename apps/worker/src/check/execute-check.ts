import { resolveDestination, systemResolver } from '@pagode/net-policy';
import type { HostResolver } from '@pagode/net-policy';
import type { CheckOutcome, FailureKind } from '@pagode/contracts';
import { classifyError, failureOutcome, successOutcome } from './classify';
import type { Failure } from './classify';
import { requestHead } from './http-request';
import type { Dial } from './http-request';

export const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface CheckTarget {
  url: string;
  timeoutMs: number;
  expectedStatusMin: number;
  expectedStatusMax: number;
  followRedirects: boolean;
}

export interface CheckExecution {
  startedAt: Date;
  latencyMs: number | null;
  outcome: CheckOutcome;
  failureKind: FailureKind | null;
  httpStatus: number | null;
  redirectCount: number;
  remoteIp: string | null;
  errorDetail: string | null;
}

/** Pontos de injeção dos testes. Nenhuma variável de ambiente os altera. */
export interface ExecutionDeps {
  resolveHost?: HostResolver;
  dial?: Dial;
  ca?: string;
}

/** Faz o limite total valer também para etapas que não aceitam `AbortSignal` (DNS). */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/**
 * Executa uma verificação completa. Sempre devolve um resultado classificado; só lança se o
 * worker estiver encerrando (`shutdown`), caso em que não há o que afirmar sobre o alvo.
 */
export async function executeCheck(
  target: CheckTarget,
  deps: ExecutionDeps = {},
  shutdown?: AbortSignal,
): Promise<CheckExecution> {
  const startedAt = new Date();
  const origin = performance.now(); // relógio monotônico
  // Um único prazo para DNS, conexão, TLS e todos os redirecionamentos.
  const deadline = AbortSignal.timeout(target.timeoutMs);
  // Ligação manual, desfeita no fim: o sinal de encerramento vive tanto quanto o processo.
  const controller = new AbortController();
  const abort = () => controller.abort();
  deadline.addEventListener('abort', abort, { once: true });
  shutdown?.addEventListener('abort', abort, { once: true });
  if (shutdown?.aborted) abort();
  const { signal } = controller;

  let redirectCount = 0;
  let remoteIp: string | null = null;
  /** Status e latência do último salto que respondeu. */
  let answer: { status: number; latencyMs: number } | null = null;

  const result = (failure: Failure | null, withAnswer: boolean): CheckExecution => {
    const seen = withAnswer ? answer : null;
    const validStatus = seen && seen.status >= 100 && seen.status <= 599 ? seen.status : null;
    return {
      startedAt,
      latencyMs: seen?.latencyMs ?? null,
      outcome: failure ? failureOutcome(failure.failureKind) : successOutcome(seen?.latencyMs ?? 0),
      failureKind: failure?.failureKind ?? null,
      httpStatus: validStatus,
      redirectCount,
      remoteIp,
      errorDetail: failure?.detail.slice(0, 200) ?? null,
    };
  };

  try {
    let url = new URL(target.url);
    for (;;) {
      const destination = await abortable(
        resolveDestination(url.href, deps.resolveHost ?? systemResolver),
        signal,
      );
      if (!destination.ok) {
        // Num redirecionamento, o 3xx que levou até aqui continua registrado.
        return result(
          destination.reason === 'UNRESOLVED'
            ? { failureKind: 'DNS_FAILURE', detail: 'O nome não resolve' }
            : { failureKind: 'TARGET_NOT_ALLOWED', detail: 'Destino bloqueado pela política' },
          true,
        );
      }

      const response = await requestHead({
        url,
        addresses: destination.addresses,
        signal,
        dial: deps.dial,
        ca: deps.ca,
        onConnect: (address) => {
          remoteIp = address;
        },
      });
      answer = { status: response.status, latencyMs: Math.round(performance.now() - origin) };

      const { status, location } = response;
      if (target.followRedirects && REDIRECT_STATUSES.has(status) && location !== undefined) {
        if (redirectCount === MAX_REDIRECTS) {
          return result(
            { failureKind: 'TOO_MANY_REDIRECTS', detail: 'Mais de 5 redirecionamentos' },
            true,
          );
        }
        let next: URL;
        try {
          next = new URL(location, url);
        } catch {
          return result(
            { failureKind: 'TARGET_NOT_ALLOWED', detail: 'Redirecionamento inválido' },
            true,
          );
        }
        url = next;
        redirectCount += 1;
        continue; // o novo destino passa pela política no início do laço
      }

      const expected = status >= target.expectedStatusMin && status <= target.expectedStatusMax;
      return result(
        expected ? null : { failureKind: 'UNEXPECTED_STATUS', detail: 'Status fora do esperado' },
        true,
      );
    }
  } catch (error) {
    if (shutdown?.aborted) throw error;
    return result(
      deadline.aborted
        ? { failureKind: 'TIMEOUT', detail: 'Limite total de tempo excedido' }
        : classifyError(error),
      false,
    );
  } finally {
    shutdown?.removeEventListener('abort', abort);
  }
}
