import { Batida } from '../components/Batida';
import { Notice } from '../components/Notice';
import { t } from '../i18n/pt-BR';

export function Splash() {
  return (
    <div className="splash" role="status" aria-live="polite" data-testid="splash">
      <Batida variant="loading" />
      <p>{t.app.loading}</p>
    </div>
  );
}

export function StartupError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="splash" data-testid="startup-error">
      <h1>{t.startup.title}</h1>
      <Notice kind="danger" role="alert">
        {message}
      </Notice>
      <button type="button" className="btn btn-primary" onClick={onRetry}>
        {t.startup.retry}
      </button>
    </div>
  );
}
