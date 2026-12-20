import type { ReactNode } from 'react';
import { Batida } from '../components/Batida';
import { t } from '../i18n/pt-BR';

/** Duas colunas: painel da marca (jabuticaba + batida) e formulário. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <aside className="auth-brand">
        <div className="auth-brand-copy">
          <h2>{t.brand.headline}</h2>
          <p>{t.brand.body}</p>
        </div>
        <div>
          <Batida />
          <p className="auth-tagline">{t.brand.tagline}</p>
        </div>
      </aside>
      <main className="auth-panel">
        <div className="auth-card">{children}</div>
      </main>
    </div>
  );
}
