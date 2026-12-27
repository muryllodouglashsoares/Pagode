import { useEffect, useRef } from 'react';
import { Outlet, useLocation } from 'react-router';
import type { PublicUser } from '@pagode/contracts';
import { ConnectionIndicator } from '../components/ConnectionIndicator';
import { UserMenu } from '../components/UserMenu';
import { useConnection } from '../connection/useConnection';
import { t } from '../i18n/pt-BR';
import { Sidebar } from './Sidebar';

function titleFor(pathname: string): string {
  if (pathname === '/') return t.nav.home;
  if (pathname === '/settings') return t.nav.settings;
  if (pathname === '/monitors') return t.nav.monitors;
  if (pathname === '/monitors/new') return t.monitors.newTitle;
  if (/^\/monitors\/[^/]+\/edit$/.test(pathname)) return t.monitors.editTitle;
  if (pathname.startsWith('/monitors/')) return t.monitors.detailTitle;
  return t.app.name;
}

export function AppShell({ user }: { user: PublicUser }) {
  const connection = useConnection();
  const { pathname } = useLocation();
  const heading = useRef<HTMLHeadingElement>(null);
  const title = titleFor(pathname);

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
