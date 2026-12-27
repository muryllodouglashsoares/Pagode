import { mkdir } from 'node:fs/promises';
import * as fsp from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, app, dialog, ipcMain, net, protocol, safeStorage, session } from 'electron';
import { IPC_CHANNELS, ok } from '@pagode/contracts';
import type { AppInfo } from '@pagode/contracts';
import { ApiClient } from './api-client';
import { ConnectionMonitor } from './connection-monitor';
import { DesktopConfigError, resolveApiUrl } from './config';
import { createIpcRegistrar } from './ipc';
import { registerMonitorIpc } from './monitors';
import { resolveAssetPath } from './protocol';
import { APP_HOST, APP_SCHEME, PROD_CSP, trustedOrigins } from './security';
import { SessionManager } from './session-manager';
import { runSmoke } from './smoke';
import { SafeStorageTokenStore } from './token-store';
import { createMainWindow, hardenSession, hardenWebContents } from './window';

// O esquema precisa ser registrado ANTES de `ready`.
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true } },
]);

const log = {
  warn: (message: string, detail?: unknown) => console.warn(`[pagode] ${message}`, detail ?? ''),
  error: (message: string, detail?: unknown) => {
    // Nunca registra tokens: o detalhe é só o nome do canal e o erro interno.
    console.error(`[pagode] ${message}`, detail instanceof Error ? detail.message : (detail ?? ''));
  },
};

const isPackaged = app.isPackaged;
// O servidor do Vite só é usado fora do app empacotado.
const devServerUrl = isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];
const origins = trustedOrigins(devServerUrl);

function platformName(): AppInfo['platform'] {
  const p = process.platform;
  return p === 'win32' || p === 'darwin' || p === 'linux' ? p : 'other';
}

function registerAppProtocol(): void {
  const root = join(__dirname, '../renderer');
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    const file = url.host === APP_HOST ? resolveAssetPath(root, url.pathname) : null;
    if (!file) return new Response('Forbidden', { status: 403 });

    const upstream = await net.fetch(pathToFileURL(file).toString());
    if (!upstream.ok) return new Response('Not found', { status: 404 });
    const headers = new Headers(upstream.headers);
    headers.set('Content-Security-Policy', PROD_CSP);
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(upstream.body, { status: upstream.status, headers });
  });
}

async function bootstrap(): Promise<void> {
  let apiUrl: string;
  try {
    apiUrl = resolveApiUrl(import.meta.env['MAIN_VITE_API_URL'] as string | undefined, isPackaged);
  } catch (error) {
    const message = error instanceof DesktopConfigError ? error.message : 'Configuração inválida.';
    dialog.showErrorBox('Pagode não pôde iniciar', message);
    app.exit(1);
    return;
  }

  if (!isPackaged) registerDevOnly();
  registerAppProtocol();
  hardenSession(session.defaultSession, devServerUrl);
  app.on('web-contents-created', (_e, contents) =>
    hardenWebContents(contents, origins, isPackaged),
  );

  // ── composição ──
  const userData = app.getPath('userData');
  await mkdir(userData, { recursive: true });
  const store = new SafeStorageTokenStore({
    safeStorage,
    filePath: join(userData, 'session.bin'),
    fs: {
      readFile: (p) => fsp.readFile(p),
      writeFile: (p, d, o) => fsp.writeFile(p, d, o),
      rename: (a, b) => fsp.rename(a, b),
      rm: (p, o) => fsp.rm(p, o),
    },
  });

  // eslint-disable-next-line prefer-const -- referência circular monitor <-> api
  let monitor: ConnectionMonitor;
  const api = new ApiClient({
    baseUrl: apiUrl,
    fetch: (input, init) => net.fetch(input as string, init),
    clientVersion: app.getVersion(),
    platform: platformName(),
    onConnectivity: (e) => monitor.report(e),
  });
  monitor = new ConnectionMonitor(async () => {
    await api.request({ method: 'GET', path: '/health', schema: null });
  });
  const sessions = new SessionManager(api, store, log);

  // ── IPC (apenas métodos nomeados; tudo validado em createIpcRegistrar) ──
  const ipc = createIpcRegistrar({ ipcMain, origins: () => origins, log });
  ipc.handle(IPC_CHANNELS.authRegister, (input) => sessions.register(input));
  ipc.handle(IPC_CHANNELS.authLogin, (input) => sessions.login(input));
  ipc.handle(IPC_CHANNELS.authLogout, () => sessions.logout());
  ipc.handle(IPC_CHANNELS.authGetSession, () => sessions.getSession());
  ipc.handle(IPC_CHANNELS.appGetInfo, () =>
    ok<AppInfo>({
      version: app.getVersion(),
      platform: platformName(),
      secureStorageAvailable: sessions.isSecureStorageAvailable(),
    }),
  );
  registerMonitorIpc(ipc, sessions);
  ipc.handle(IPC_CHANNELS.connectionGetState, () => ok(monitor.getState()));

  // Único evento main → renderer, somente com valor de enum.
  monitor.onChange((state) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send(IPC_CHANNELS.connectionChanged, state);
    }
  });
  monitor.start();
  app.on('will-quit', () => monitor.stop());

  const open = (): BrowserWindow => {
    const win = createMainWindow({ isPackaged });
    win.once('ready-to-show', () => win.show());
    void win.loadURL(devServerUrl ?? `${APP_SCHEME}://${APP_HOST}/index.html`);
    return win;
  };

  const win = open();
  app.on('second-instance', () => {
    const w = BrowserWindow.getAllWindows()[0];
    if (w) {
      if (w.isMinimized()) w.restore();
      w.focus();
    }
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) open();
  });

  if (!isPackaged && process.env['PAGODE_SMOKE'] === '1') {
    void runSmoke(win, { apiUrl }).then((code) => app.exit(code));
  }
}

/** Ajustes que só existem em desenvolvimento/verificação (nunca no app empacotado). */
function registerDevOnly(): void {
  if (process.env['PAGODE_SMOKE'] === '1') {
    // Dados de usuário isolados para a verificação automática.
    app.setPath('userData', join(app.getPath('temp'), `pagode-smoke-${process.pid}`));
  }
}

// Instância única (security.md §2.6).
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void app.whenReady().then(bootstrap);
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
