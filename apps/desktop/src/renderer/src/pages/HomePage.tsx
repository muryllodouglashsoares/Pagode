import { Batida } from '../components/Batida';
import { Icon } from '../components/Icon';
import { useAuth } from '../auth/AuthProvider';
import { firstName } from '../lib/format';
import { t } from '../i18n/pt-BR';

/** RF-SHL-02: boas-vindas para conta sem monitores. O botão fica desativado até a Fase 2. */
export function HomePage() {
  const { state } = useAuth();
  const name = state.status === 'authenticated' ? firstName(state.user.displayName) : '';
  return (
    <section className="welcome" aria-labelledby="boas-vindas">
      <h2 id="boas-vindas">{t.home.greeting(name)}</h2>
      <p className="lede">{t.home.body}</p>
      <div className="welcome-action">
        <button type="button" className="btn btn-primary" disabled aria-describedby="em-breve">
          <Icon name="plus" />
          {t.home.createMonitor}
        </button>
        <p id="em-breve" className="field-hint">
          {t.home.soon}
        </p>
      </div>
      <div className="welcome-beat">
        <Batida variant="empty" />
        <p className="field-hint">{t.home.beatCaption}</p>
      </div>
    </section>
  );
}
