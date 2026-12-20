import type { ErrorCode } from './errors';

export interface IpcError {
  code: ErrorCode;
  message: string;
  /** Mensagem por campo (erros de validação). */
  fieldErrors?: Record<string, string>;
  /** Segundos até poder tentar de novo (RF-AUT-04). */
  retryAfterSeconds?: number;
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: IpcError };

export const ok = <T>(data: T): Result<T> => ({ ok: true, data });
export const fail = (error: IpcError): Result<never> => ({ ok: false, error });
