import { useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { pagode } from '../lib/pagode';
import { t } from '../i18n/pt-BR';

/** Sem opções editáveis no MVP (dúvida 1 de technical-decisions.md §4): só dados da conta. */
export function SettingsPage() {
  const { state } = useAuth();
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    void pagode()
      .app.getInfo()
      .then((r) => r.ok && setVersion(r.data.version));
  }, []);
  if (state.status !== 'authenticated') return null;
  return (
    <div className="settings">
      <section aria-labelledby="conta">
        <h2 id="conta">{t.settings.account}</h2>
        <dl>
          <dt>{t.settings.name}</dt>
          <dd>{state.user.displayName}</dd>
          <dt>{t.settings.email}</dt>
          <dd>{state.user.email}</dd>
        </dl>
      </section>
      <section aria-labelledby="aparencia">
        <h2 id="aparencia">{t.settings.appearance}</h2>
        <p>{t.settings.appearanceBody}</p>
      </section>
      {version ? (
        <p className="field-hint">
          {t.settings.version}: {version}
        </p>
      ) : null}
    </div>
  );
}
