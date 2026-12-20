import { join } from 'node:path';
import { BrowserWindow } from 'electron';
import type { Session, WebContents } from 'electron';
import { PROD_CSP, devCsp, isTrustedUrl } from './security';
import { buildWebPreferences } from './web-preferences';
import type { TrustedOrigin } from './security';

/** Cor da barra de título própria (igual ao token --chrome do renderer). */
export const CHROME_COLOR = '#2B0F40';
export const CHROME_SYMBOL_COLOR = '#EBDDF7';
export const TITLE_BAR_HEIGHT = 40;

/** Configuração obrigatória de toda BrowserWindow (security.md §2). */
export function createMainWindow(opts: { isPackaged: boolean }): BrowserWindow {
  return new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 880,
    minHeight: 600,
    show: false,
    backgroundColor: CHROME_COLOR,
    title: 'Pagode',
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 16, y: 12 },
    titleBarOverlay: {
      color: CHROME_COLOR,
      symbolColor: CHROME_SYMBOL_COLOR,
      height: TITLE_BAR_HEIGHT,
    },
    webPreferences: buildWebPreferences({
      preload: join(__dirname, '../preload/index.js'),
      isPackaged: opts.isPackaged,
    }),
  });
}

/** Sessão: nega toda permissão (câmera, microfone, geolocalização, notificações…). */
export function hardenSession(ses: Session, devServerUrl: string | undefined): void {
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);

  if (devServerUrl) {
    // Só em desenvolvimento: o Vite serve o renderer por http e a CSP vai por cabeçalho.
    const origin = new URL(devServerUrl).origin;
    ses.webRequest.onHeadersReceived((details, callback) => {
      const headers = { ...details.responseHeaders };
      if (details.url.startsWith(origin) && details.resourceType === 'mainFrame') {
        headers['Content-Security-Policy'] = [devCsp(origin)];
      }
      callback({ responseHeaders: headers });
    });
  }
}

/** Navegação, janelas, webview e DevTools de cada WebContents criado (security.md §2.1–2.5). */
export function hardenWebContents(
  contents: WebContents,
  origins: TrustedOrigin[],
  isPackaged: boolean,
): void {
  const block = (event: { preventDefault: () => void }, url: string) => {
    if (!isTrustedUrl(url, origins)) event.preventDefault();
  };
  contents.on('will-navigate', block);
  contents.on('will-redirect', block);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-attach-webview', (event) => event.preventDefault());
  if (isPackaged) contents.on('devtools-opened', () => contents.closeDevTools());
}

export { PROD_CSP };
