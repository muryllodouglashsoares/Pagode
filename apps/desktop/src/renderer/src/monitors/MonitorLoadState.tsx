import { Link } from 'react-router';
import type { IpcError } from '@pagode/contracts';
import { Batida } from '../components/Batida';
import { Notice } from '../components/Notice';
import { t } from '../i18n/pt-BR';

/** Carregando ou erro ao abrir um monitor (detalhes e edição). */
export function MonitorLoadState({
  error,
  onRetry,
}: {
  error: IpcError | null;
  onRetry: () => void;
}) {
  if (!error) {
    return (
      <div className="state-panel" role="status">
        <Batida variant="loading" />
        <p>{t.monitors.loadingOne}</p>
      </div>
    );
  }
  return (
    <section className="state-panel" aria-labelledby="erro-monitor">
      <h2 id="erro-monitor">{t.monitors.loadOneError}</h2>
      <Notice kind="danger" role="alert">
        {error.message}
      </Notice>
      {error.code === 'NOT_FOUND' ? null : (
        <button type="button" className="btn btn-primary" onClick={onRetry}>
          {t.monitors.retry}
        </button>
      )}
      <Link to="/monitors">{t.monitors.back}</Link>
    </section>
  );
}
