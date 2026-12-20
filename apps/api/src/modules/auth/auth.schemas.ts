// Schemas de entrada/saída das rotas de autenticação: vêm de @pagode/contracts (DT-02).
export {
  authResponseSchema,
  loginInputSchema,
  refreshInputSchema,
  refreshResponseSchema,
  registerInputSchema,
} from '@pagode/contracts';

/** Cabeçalhos informativos do cliente (RN: diagnóstico sem IP — data-model.md §3.2). */
export const CLIENT_VERSION_PATTERN = /^[0-9A-Za-z.+-]{1,32}$/;
export const CLIENT_PLATFORMS = ['win32', 'darwin', 'linux'] as const;
