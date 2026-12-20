import { IPC_ARGS_SCHEMAS, ERROR_MESSAGES, fail } from '@pagode/contracts';
import type { IpcInvokeChannel, Result } from '@pagode/contracts';
import type { z } from 'zod';
import { isTrustedUrl } from './security';
import type { TrustedOrigin } from './security';

/** Subconjunto do evento do Electron usado aqui (facilita testar sem o Electron). */
export interface IpcEventLike {
  senderFrame: { url: string; parent: unknown | null } | null;
}

export interface IpcMainLike {
  handle(channel: string, listener: (event: IpcEventLike, ...args: unknown[]) => unknown): void;
}

export interface IpcLogger {
  error(message: string, detail?: unknown): void;
  warn(message: string, detail?: unknown): void;
}

type Args<C extends IpcInvokeChannel> = z.output<(typeof IPC_ARGS_SCHEMAS)[C]>;

/** Erros por campo a partir de uma tupla de argumentos (descarta o índice do argumento). */
function fieldErrorsFromArgs(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.slice(1).map(String);
    const field =
      issue.code === 'unrecognized_keys' ? '_form' : path.length ? path.join('.') : '_form';
    if (!(field in out)) {
      out[field] = issue.code === 'unrecognized_keys' ? 'Campo não permitido.' : issue.message;
    }
  }
  return out;
}

export interface IpcRegistrar {
  handle<C extends IpcInvokeChannel>(
    channel: C,
    handler: (...args: Args<C>) => Promise<Result<unknown>> | Result<unknown>,
  ): void;
}

/**
 * Todo `ipcMain.handle` do app passa por aqui (security.md §3):
 *  1. confere que o remetente é o frame PRINCIPAL e está na origem confiável;
 *  2. valida os argumentos com schema estrito (qualquer coisa a mais é rejeitada);
 *  3. devolve sempre `Result<T>`; exceções viram erro genérico, sem pilha nem detalhes.
 */
export function createIpcRegistrar(deps: {
  ipcMain: IpcMainLike;
  origins: () => TrustedOrigin[];
  log: IpcLogger;
}): IpcRegistrar {
  return {
    handle(channel, handler) {
      deps.ipcMain.handle(channel, async (event, ...args) => {
        const frame = event.senderFrame;
        if (!frame || frame.parent !== null || !isTrustedUrl(frame.url, deps.origins())) {
          deps.log.warn('IPC rejeitado: origem não confiável', { channel });
          return fail({ code: 'FORBIDDEN_ORIGIN', message: ERROR_MESSAGES.FORBIDDEN_ORIGIN });
        }

        const schema = IPC_ARGS_SCHEMAS[channel] as unknown as z.ZodType<Args<typeof channel>>;
        const parsed = schema.safeParse(args);
        if (!parsed.success) {
          return fail({
            code: 'VALIDATION_ERROR',
            message: ERROR_MESSAGES.VALIDATION_ERROR,
            fieldErrors: fieldErrorsFromArgs(parsed.error),
          });
        }

        try {
          return await handler(...(parsed.data as Args<typeof channel>));
        } catch (error) {
          deps.log.error('IPC falhou', { channel, error });
          return fail({ code: 'INTERNAL_ERROR', message: ERROR_MESSAGES.INTERNAL_ERROR });
        }
      });
    },
  };
}
