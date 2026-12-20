import { describe, expect, it } from 'vitest';
import { buildWebPreferences } from '../src/main/web-preferences';

describe('webPreferences obrigatórias (security.md §2)', () => {
  const prod = buildWebPreferences({ preload: '/p/preload.js', isPackaged: true });
  it('isolamento e sandbox ligados; Node desligado em renderer, workers e subframes', () => {
    expect(prod).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
    });
  });
  it('webSecurity ligado, conteúdo inseguro e webview desligados, sem spellcheck', () => {
    expect(prod).toMatchObject({
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
    });
  });
  it('não usa opções experimentais; DevTools só fora de produção', () => {
    expect(Object.keys(prod)).not.toEqual(
      expect.arrayContaining(['experimentalFeatures', 'enableBlinkFeatures']),
    );
    expect(prod.devTools).toBe(false);
    expect(buildWebPreferences({ preload: 'x', isPackaged: false }).devTools).toBe(true);
  });
});
