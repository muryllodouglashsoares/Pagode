import { Link } from 'react-router';
import { Batida } from '../components/Batida';
import { Icon } from '../components/Icon';
import { useAuth } from '../auth/AuthProvider';
import { firstName } from '../lib/format';
import { t } from '../i18n/pt-BR';

/** RF-SHL-02: boas-vindas e atalho para o primeiro monitor. */
export function HomePage() {
  const { state } = useAuth();
  const name = state.status === 'authenticated' ? firstName(state.user.displayName) : '';
  return (
    <section className="welcome" aria-labelledby="boas-vindas">
      <h2 id="boas-vindas">{t.home.greeting(name)}</h2>
      <p className="lede">{t.home.body}</p>
      <div className="welcome-action">
        <Link to="/monitors/new" className="btn btn-primary">
          <Icon name="plus" />
          {t.home.createMonitor}
        </Link>
        <Link to="/monitors">{t.home.seeMonitors}</Link>
      </div>
      <div className="welcome-beat">
        <Batida variant="empty" />
        <p className="field-hint">{t.home.beatCaption}</p>
      </div>
    </section>
  );
}
