import { IPC_ORIGIN } from '@pagode/contracts';

export const APP_SCHEME = 'app';
export const APP_HOST = 'pagode';

/** CSP de produção (security.md §4). */
export const PROD_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

/**
 * CSP só de desenvolvimento: HMR do Vite precisa de WebSocket local, estilos inline e do
 * script inline do React Fast Refresh. Nunca é usada com o app empacotado.
 */
export const devCsp = (devOrigin: string): string => {
  const ws = devOrigin.replace(/^http/, 'ws');
  return [
    "default-src 'none'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${devOrigin} ${ws}`,
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ');
};

export interface TrustedOrigin {
  protocol: string;
  host: string;
}

/** Origens em que o renderer pode estar: `app://pagode` (e o servidor do Vite em desenvolvimento). */
export function trustedOrigins(devServerUrl: string | undefined): TrustedOrigin[] {
  const list: TrustedOrigin[] = [{ protocol: `${APP_SCHEME}:`, host: APP_HOST }];
  if (devServerUrl) {
    const u = new URL(devServerUrl);
    list.push({ protocol: u.protocol, host: u.host });
  }
  return list;
}

export function isTrustedUrl(url: string | undefined | null, origins: TrustedOrigin[]): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return origins.some((o) => o.protocol === u.protocol && o.host === u.host);
  } catch {
    return false;
  }
}

export { IPC_ORIGIN };
