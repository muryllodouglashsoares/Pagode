/**
 * Configuração obrigatória de toda BrowserWindow (security.md §2).
 * Módulo puro (sem importar `electron`) para poder ser testado.
 */
export interface SecureWebPreferences {
  preload: string;
  contextIsolation: true;
  nodeIntegration: false;
  nodeIntegrationInWorker: false;
  nodeIntegrationInSubFrames: false;
  sandbox: true;
  webSecurity: true;
  allowRunningInsecureContent: false;
  webviewTag: false;
  spellcheck: false;
  devTools: boolean;
}

export function buildWebPreferences(opts: {
  preload: string;
  isPackaged: boolean;
}): SecureWebPreferences {
  return {
    preload: opts.preload,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    spellcheck: false, // não envia texto digitado a serviços externos
    devTools: !opts.isPackaged, // DevTools desabilitado em produção
  };
}
