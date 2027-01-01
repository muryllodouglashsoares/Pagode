import type { CheckOutcome, FailureKind } from '@pagode/contracts';

/** Acima disto, uma resposta esperada é `DEGRADED` (product-scope.md §10.1). */
export const DEGRADED_AFTER_MS = 3000;

export const successOutcome = (latencyMs: number): CheckOutcome =>
  latencyMs > DEGRADED_AFTER_MS ? 'DEGRADED' : 'UP';

/** Falha do próprio Pagode não conta como indisponibilidade do alvo (RN-11). */
export const failureOutcome = (kind: FailureKind): CheckOutcome =>
  kind === 'INTERNAL_ERROR' ? 'UNKNOWN' : 'DOWN';

export interface Failure {
  failureKind: FailureKind;
  /** Texto fixo + código do Node. Nunca a mensagem original, que pode conter IPs. */
  detail: string;
}

const TLS_CODE =
  /^(ERR_TLS|ERR_SSL|ERR_OSSL|CERT_|UNABLE_TO_|DEPTH_ZERO|SELF_SIGNED|HOSTNAME_MISMATCH|INVALID_CA|INVALID_PURPOSE|PATH_LENGTH|EPROTO)/;

const RULES: [test: (code: string) => boolean, kind: FailureKind, detail: string][] = [
  [
    (c) => c === 'HPE_HEADER_OVERFLOW',
    'CONNECTION_RESET',
    'Cabeçalhos da resposta acima do limite',
  ],
  [(c) => c.startsWith('HPE_'), 'CONNECTION_RESET', 'Resposta HTTP inválida'],
  [(c) => TLS_CODE.test(c), 'TLS_ERROR', 'Falha na conexão TLS'],
  [(c) => c === 'ECONNREFUSED', 'CONNECTION_REFUSED', 'Conexão recusada'],
  [(c) => c === 'EHOSTUNREACH', 'CONNECTION_REFUSED', 'Servidor inalcançável'],
  [(c) => c === 'ETIMEDOUT', 'TIMEOUT', 'Tempo de conexão esgotado'],
  [
    (c) => c === 'ECONNRESET' || c === 'EPIPE' || c === 'ECONNABORTED',
    'CONNECTION_RESET',
    'Conexão interrompida',
  ],
];

/** Com vários endereços, o Node devolve um `AggregateError` com um erro por tentativa. */
function errorCodes(error: unknown): string[] {
  const list = error instanceof AggregateError ? error.errors : [error];
  return list.flatMap((e) => {
    const code = (e as { code?: unknown } | null)?.code;
    return typeof code === 'string' ? [code] : [];
  });
}

/**
 * O que não for reconhecido é falha interna: na dúvida, o Pagode não afirma que o alvo caiu.
 * Inclui falhas da rede do próprio worker (ex.: `ENETUNREACH` num destino só IPv6).
 */
export function classifyError(error: unknown): Failure {
  const codes = errorCodes(error);
  for (const [matches, failureKind, detail] of RULES) {
    const code = codes.find(matches);
    if (code) return { failureKind, detail: `${detail} (${code})` };
  }
  const suffix = codes[0] ? ` (${codes[0]})` : '';
  return { failureKind: 'INTERNAL_ERROR', detail: `Falha interna do worker${suffix}` };
}
