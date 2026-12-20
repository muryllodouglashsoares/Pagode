import { useEffect, useRef } from 'react';
import { Outlet, useLocation } from 'react-router';
import type { PublicUser } from '@pagode/contracts';
import { ConnectionIndicator } from '../components/ConnectionIndicator';
import { UserMenu } from '../components/UserMenu';
import { useConnection } from '../connection/useConnection';
import { t } from '../i18n/pt-BR';
import { Sidebar } from './Sidebar';

const TITLES: Record<string, string> = {
  '/': t.nav.home,
  '/monitors': t.nav.monitors,
  '/settings': t.nav.settings,
};

export function AppShell({ user }: { user: PublicUser }) {
  const connection = useConnection();
  const { pathname } = useLocation();
  const heading = useRef<HTMLHeadingElement>(null);
  const title = TITLES[pathname] ?? t.app.name;

  // A cada troca de tela, o foco vai ao título (leitores de tela anunciam onde estão).
  useEffect(() => {
    document.title = `${title} · ${t.app.name}`;
    heading.current?.focus();
  }, [title]);

  return (
    <div className="shell" data-testid="app-shell">
      {/* Botão (não âncora): com HashRouter, `#conteudo` seria lido como rota. */}
      <button
        type="button"
        className="skip-link"
        onClick={() => document.getElementById('conteudo')?.focus()}
      >
        {t.nav.skip}
      </button>
      <Sidebar />
      <div className="shell-main">
        <div className="topbar">
          <h1 ref={heading} tabIndex={-1}>
            {title}
          </h1>
          <div className="topbar-actions">
            <ConnectionIndicator state={connection} />
            <UserMenu user={user} />
          </div>
        </div>
        <main id="conteudo" className="content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
