import { Batida } from '../components/Batida';
import { Icon } from '../components/Icon';
import { t } from '../i18n/pt-BR';

/** RF-SHL-03: estado vazio da lista. A lista real chega com o CRUD de monitores (Fase 2). */
export function MonitorsPage() {
  return (
    <section className="empty-state" aria-labelledby="sem-monitores">
      <Batida variant="empty" emptyCount={12} />
      <h2 id="sem-monitores">{t.monitors.title}</h2>
      <p>{t.monitors.body}</p>
      <button
        type="button"
        className="btn btn-primary"
        disabled
        aria-describedby="monitores-em-breve"
      >
        <Icon name="plus" />
        {t.home.createMonitor}
      </button>
      <p id="monitores-em-breve" className="field-hint">
        {t.home.soon}
      </p>
    </section>
  );
}
