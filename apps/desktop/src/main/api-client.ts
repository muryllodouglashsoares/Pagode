import {
  CLIENT_HEADER,
  ERROR_MESSAGES,
  fail,
  isErrorCode,
  ok,
  problemSchema,
} from '@pagode/contracts';
import type { ErrorCode, Result } from '@pagode/contracts';
import type { z } from 'zod';

export type ConnectivityEvent = 'reachable' | 'unreachable';

export interface ApiClientOptions {
  /** Base fixa vinda da configuração do build (sem barra final). */
  baseUrl: string;
  fetch: typeof fetch;
  clientVersion: string;
  platform: string;
  timeoutMs?: number;
  /** Esperas entre retentativas de GET (security.md §9: 0,5 s e 1,5 s). */
  retryDelaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
  onConnectivity?: (event: ConnectivityEvent) => void;
}

export interface ApiRequest<T> {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  /** Caminho definido no código; o único trecho variável é um UUID já validado pelo IPC. */
  path: string;
  body?: unknown;
  accessToken?: string | undefined;
  /** `null` para respostas sem corpo (204). */
  schema: z.ZodType<T> | null;
}

const RETRYABLE_STATUS = new Set([502, 503, 504]);
const MAX_RESPONSE_BYTES = 1_000_000;

const statusToCode = (status: number): ErrorCode => {
  if (status === 401) return 'UNAUTHENTICATED';
  if (status === 404) return 'NOT_FOUND';
  if (status === 413) return 'PAYLOAD_TOO_LARGE';
  if (status === 415) return 'UNSUPPORTED_MEDIA_TYPE';
  if (status === 422) return 'VALIDATION_ERROR';
  if (status === 426) return 'UPGRADE_REQUIRED';
  if (status === 429) return 'RATE_LIMITED';
  if (status >= 500 && status !== 500) return 'SERVICE_UNAVAILABLE';
  return 'INTERNAL_ERROR';
};

/**
 * Único cliente HTTP do app (DT-03): roda só no processo principal.
 * Timeout, retentativa limitada (apenas GET), mapeamento problem+json → Result.
 * Nunca há opção de ignorar erro de TLS: falha de certificado é falha dura.
 */
export class ApiClient {
  private readonly timeoutMs: number;
  private readonly delays: number[];
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: ApiClientOptions) {
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.delays = opts.retryDelaysMs ?? [500, 1500];
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async request<T>(req: ApiRequest<T>): Promise<Result<T>> {
    const maxAttempts = req.method === 'GET' ? this.delays.length + 1 : 1;
    let last: Result<T> = fail({ code: 'NETWORK_ERROR', message: ERROR_MESSAGES.NETWORK_ERROR });

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0) await this.sleep(this.delays[attempt - 1] ?? 0);
      const { result, retryable } = await this.once(req);
      last = result;
      if (!retryable) return result;
    }
    return last;
  }

  private async once<T>(req: ApiRequest<T>): Promise<{ result: Result<T>; retryable: boolean }> {
    const headers: Record<string, string> = {
      accept: 'application/json, application/problem+json',
      [CLIENT_HEADER]: this.opts.clientVersion,
      'x-pagode-platform': this.opts.platform,
    };
    if (req.body !== undefined) headers['content-type'] = 'application/json';
    if (req.accessToken) headers.authorization = `Bearer ${req.accessToken}`;

    let response: Response;
    try {
      response = await this.opts.fetch(this.opts.baseUrl + req.path, {
        method: req.method,
        headers,
        ...(req.body !== undefined ? { body: JSON.stringify(req.body) } : {}),
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: 'error', // a API não redireciona; nunca seguir para outro destino
        credentials: 'omit',
      } as RequestInit);
    } catch (error) {
      this.opts.onConnectivity?.('unreachable');
      const timedOut =
        error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      const code: ErrorCode = timedOut ? 'TIMEOUT' : 'NETWORK_ERROR';
      return { result: fail({ code, message: ERROR_MESSAGES[code] }), retryable: true };
    }

    const retryable = RETRYABLE_STATUS.has(response.status);
    this.opts.onConnectivity?.(retryable ? 'unreachable' : 'reachable');

    const declared = Number(response.headers.get('content-length') ?? '0');
    if (declared > MAX_RESPONSE_BYTES) return { result: this.invalid(), retryable: false };

    if (response.ok) {
      if (req.schema === null) return { result: ok(undefined as T), retryable: false };
      const json = await this.readJson(response);
      const parsed = req.schema.safeParse(json);
      return { result: parsed.success ? ok(parsed.data) : this.invalid(), retryable: false };
    }

    return { result: await this.toError<T>(response), retryable };
  }

  private invalid<T>(): Result<T> {
    return fail({ code: 'INVALID_RESPONSE', message: ERROR_MESSAGES.INVALID_RESPONSE });
  }

  private async readJson(response: Response): Promise<unknown> {
    try {
      const text = await response.text();
      if (text.length > MAX_RESPONSE_BYTES) return undefined;
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  }

  /** Traduz o erro da API em `Result`: a mensagem vem do mapa local por `code` (DT-12). */
  private async toError<T>(response: Response): Promise<Result<T>> {
    const json = await this.readJson(response);
    const problem = problemSchema.safeParse(json);
    const code: ErrorCode =
      problem.success && isErrorCode(problem.data.code)
        ? problem.data.code
        : statusToCode(response.status);
    return fail({
      code,
      message: ERROR_MESSAGES[code],
      ...(problem.success && problem.data.errors ? { fieldErrors: problem.data.errors } : {}),
      ...(problem.success && problem.data.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: problem.data.retryAfterSeconds }
        : {}),
    });
  }
}
