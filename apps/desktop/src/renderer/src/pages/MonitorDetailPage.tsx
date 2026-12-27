import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Batida } from '../components/Batida';
import { Icon } from '../components/Icon';
import { Notice } from '../components/Notice';
import { t } from '../i18n/pt-BR';
import { pagode } from '../lib/pagode';
import { DeleteDialog } from '../monitors/DeleteDialog';
import { formatDateTime, formatInterval, formatStatus, formatTimeout } from '../monitors/format';
import { MonitorLoadState } from '../monitors/MonitorLoadState';
import { StateBadge } from '../monitors/StateBadge';
import { useLoad } from '../monitors/useLoad';
import { useMonitorActions } from '../monitors/useMonitorActions';

export function MonitorDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const flash = (useLocation().state as { flash?: string } | null)?.flash;
  const { data, setData, error, reload } = useLoad(() => pagode().monitors.get(id), id);
  const actions = useMonitorActions({
    onChanged: setData,
    onDeleted: () => void navigate('/monitors', { state: { flash: t.monitors.deletedDone } }),
    onStale: () => void reload(),
  });

  if (!data) return <MonitorLoadState error={error} onRetry={() => void reload()} />;

  const busy = actions.busyId === data.id;
  const feedback = actions.feedback ?? (flash ? { kind: 'info' as const, message: flash } : null);
  const config: [string, string][] = [
    [t.monitors.method, data.method],
    [t.monitors.interval, formatInterval(data.intervalSeconds)],
    [t.monitors.timeoutLabel, formatTimeout(data.timeoutMs)],
    [t.monitors.status, formatStatus(data)],
    [t.monitors.redirects, data.followRedirects ? t.monitors.followYes : t.monitors.followNo],
    [t.monitors.columns.created, formatDateTime(data.createdAt)],
    [t.monitors.updated, formatDateTime(data.updatedAt)],
  ];

  return (
    <div className="detail">
      <Link to="/monitors" className="back-link">
        <Icon name="back" size={16} />
        {t.monitors.back}
      </Link>

      {feedback ? (
        <Notice kind={feedback.kind} role={feedback.kind === 'danger' ? 'alert' : 'status'}>
          {feedback.message}
        </Notice>
      ) : null}

      <div className="detail-head">
        <div className="detail-identity">
          <h2>{data.name}</h2>
          <p>{data.url}</p>
          <StateBadge paused={data.isPaused} />
        </div>
        <div className="detail-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={() => void actions.toggle(data)}
          >
            {data.isPaused ? t.monitors.resume : t.monitors.pause}
          </button>
          <Link to={`/monitors/${data.id}/edit`} className="btn btn-secondary">
            {t.monitors.edit}
          </Link>
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy}
            onClick={(e) => actions.askDelete(data, e.currentTarget)}
          >
            {t.monitors.remove}
          </button>
        </div>
      </div>

      <section className="panel" aria-label={t.monitors.currentState}>
        <Batida variant="empty" emptyCount={32} />
        <h3>{data.isPaused ? t.monitors.pausedTitle : t.monitors.awaitingTitle}</h3>
        <p>{data.isPaused ? t.monitors.pausedBody : t.monitors.awaitingBody}</p>
      </section>

      <section className="panel" aria-labelledby="configuracao">
        <h3 id="configuracao">{t.monitors.config}</h3>
        <dl className="config-grid">
          {config.map(([term, value]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {actions.deleting ? (
        <DeleteDialog
          name={actions.deleting.name}
          pending={busy}
          error={actions.deleteError}
          onCancel={actions.cancelDelete}
          onConfirm={() => void actions.confirmDelete()}
        />
      ) : null}
    </div>
  );
}
