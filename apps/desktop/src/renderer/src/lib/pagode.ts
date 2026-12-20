import type { PagodeApi } from '@pagode/contracts';

/** Acesso à ponte `window.pagode`. Sem ela (fora do Electron) o app não funciona. */
export const pagode = (): PagodeApi => {
  if (!window.pagode) throw new Error('Ponte do Pagode indisponível.');
  return window.pagode;
};
