import { t } from '../i18n/pt-BR';

const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent);

/**
 * Barra de título própria: área arrastável. Em macOS deixa espaço para os botões nativos
 * (à esquerda); em Windows/Linux o sistema desenha os controles à direita (titleBarOverlay).
 */
export function TitleBar() {
  return (
    <header className={`titlebar${isMac ? ' titlebar-mac' : ''}`}>
      <span className="wordmark">{t.app.name}</span>
    </header>
  );
}
