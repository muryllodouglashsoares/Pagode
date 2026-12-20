import type { ErrorCode } from '@pagode/contracts';

export interface AppErrorOptions {
  fieldErrors?: Record<string, string>;
  retryAfterSeconds?: number;
}

/** Erro de domínio com código estável; o handler central o converte em problem+json. */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly status: number,
    public readonly options: AppErrorOptions = {},
  ) {
    super(code);
    this.name = 'AppError';
  }
}
