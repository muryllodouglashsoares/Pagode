import { useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import type { Monitor, MonitorStateFilter } from '@pagode/contracts';
import { Batida } from '../components/Batida';
import { Icon } from '../components/Icon';
import { Notice } from '../components/Notice';
import { t } from '../i18n/pt-BR';
import { pagode } from '../lib/pagode';
import { ActionsMenu } from '../monitors/ActionsMenu';
import { DeleteDialog } from '../monitors/DeleteDialog';
import { formatDate, formatInterval, formatStatus, formatTimeout } from '../monitors/format';
import { StateBadge } from '../monitors/StateBadge';
import { useLoad } from '../monitors/useLoad';
import { useMonitorActions } from '../monitors/useMonitorActions';

type Sort = keyof typeof t.monitors.sorts;

const SORTS: Record<Sort, (a: Monitor, b: Monitor) => number> = {
  recent: (a, b) => b.createdAt.localeCompare(a.createdAt),
  oldest: (a, b) => a.createdAt.localeCompare(b.createdAt),
  name: (a, b) => a.name.localeCompare(b.name, 'pt-BR'),
  state: (a, b) => Number(a.isPaused) - Number(b.isPaused) || a.name.localeCompare(b.name, 'pt-BR'),
};

/** Ignora maiúsculas e acentos na busca. */
const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

export function MonitorsPage() {
  const flash = (useLocation().state as { flash?: string } | null)?.flash;
  const [search, setSearch] = useState('');
  const [state, setState] = useState<MonitorStateFilter>('all');
  const [sort, setSort] = useState<Sort>('recent');
  const countRef = useRef<HTMLParagraphElement>(null);
  const searchId = useId();
  const stateId = useId();
  const sortId = useId();

  const { data, setData, error, reload } = useLoad(() => pagode().monitors.list(), 'list');
  const actions = useMonitorActions({
    onChanged: (monitor) =>
      setData((d) =>
        d ? { ...d, items: d.items.map((m) => (m.id === monitor.id ? monitor : m)) } : d,
      ),
    onDeleted: (id) => {
      setData((d) =>
        d ? { ...d, total: d.total - 1, items: d.items.filter((m) => m.id !== id) } : d,
      );
      countRef.current?.focus();
    },
    onStale: () => void reload(),
  });

  if (error) {
    return (
      <section className="state-panel" aria-labelledby="erro-lista">
        <h2 id="erro-lista">{t.monitors.loadError}</h2>
        <Notice kind="danger" role="alert">
          {error.message}
        </Notice>
        <button type="button" className="btn btn-primary" onClick={() => void reload()}>
          {t.monitors.retry}
        </button>
      </section>
    );
  }
  if (!data) {
    return (
      <div className="state-panel" role="status">
        <Batida variant="loading" />
        <p>{t.monitors.loading}</p>
      </div>
    );
  }

  const feedback = actions.feedback ?? (flash ? { kind: 'info' as const, message: flash } : null);
  const term = fold(search.trim());
  const visible = data.items
    .filter((m) => state === 'all' || m.isPaused === (state === 'paused'))
    .filter((m) => !term || fold(m.name).includes(term) || fold(m.url).includes(term))
    .sort(SORTS[sort]);
  const full = data.total >= data.limit;

  return (
    <div className="monitors">
      {feedback ? (
        <Notice kind={feedback.kind} role={feedback.kind === 'danger' ? 'alert' : 'status'}>
          {feedback.message}
        </Notice>
      ) : null}

      {data.total === 0 ? (
        <section className="state-panel" aria-labelledby="sem-monitores">
          <Batida variant="empty" emptyCount={12} />
          <h2 id="sem-monitores">{t.monitors.emptyTitle}</h2>
          <p ref={countRef} tabIndex={-1}>
            {t.monitors.emptyBody}
          </p>
          <Link to="/monitors/new" className="btn btn-primary">
            <Icon name="plus" />
            {t.monitors.create}
          </Link>
        </section>
      ) : (
        <>
          <div className="toolbar">
            <div className="toolbar-field toolbar-search">
              <label htmlFor={searchId}>{t.monitors.search}</label>
              <input
                id={searchId}
                type="search"
                className="control"
                placeholder={t.monitors.searchPlaceholder}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="toolbar-field">
              <label htmlFor={stateId}>{t.monitors.stateFilter}</label>
              <select
                id={stateId}
                className="control"
                value={state}
                onChange={(e) => setState(e.target.value as MonitorStateFilter)}
              >
                {Object.entries(t.monitors.filters).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="toolbar-field">
              <label htmlFor={sortId}>{t.monitors.sortBy}</label>
              <select
                id={sortId}
                className="control"
                value={sort}
                onChange={(e) => setSort(e.target.value as Sort)}
              >
                {Object.entries(t.monitors.sorts).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            {full ? null : (
              <Link to="/monitors/new" className="btn btn-primary toolbar-create">
                <Icon name="plus" />
                {t.monitors.create}
              </Link>
            )}
          </div>

          <p ref={countRef} tabIndex={-1} className="field-hint">
            {t.monitors.count(data.total, data.limit)}
            {full ? `. ${t.monitors.limitReached}` : ''}
          </p>

          {visible.length === 0 ? (
            <section className="state-panel" aria-labelledby="sem-resultado">
              <h2 id="sem-resultado">{t.monitors.noResultsTitle}</h2>
              <p>{t.monitors.noResultsBody}</p>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearch('');
                  setState('all');
                }}
              >
                {t.monitors.clearFilters}
              </button>
            </section>
          ) : (
            <table className="monitor-table">
              <thead>
                <tr>
                  <th scope="col">{t.monitors.columns.monitor}</th>
                  <th scope="col" className="col-state">
                    {t.monitors.columns.state}
                  </th>
                  <th scope="col" className="col-check">
                    {t.monitors.columns.check}
                  </th>
                  <th scope="col" className="col-date">
                    {t.monitors.columns.created}
                  </th>
                  <th scope="col" className="col-actions">
                    <span className="sr-only">{t.monitors.columns.actions}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <Link to={`/monitors/${m.id}`} className="monitor-name">
                        {m.name}
                      </Link>
                      <span className="cell-sub cell-url" title={m.url}>
                        {m.url}
                      </span>
                    </td>
                    <td>
                      <StateBadge paused={m.isPaused} />
                      <span className="cell-sub">
                        {m.isPaused ? t.monitors.neverChecked : t.monitors.awaiting}
                      </span>
                    </td>
                    <td>
                      {t.monitors.every(formatInterval(m.intervalSeconds))}
                      <span className="cell-sub">
                        {t.monitors.limits(formatTimeout(m.timeoutMs), formatStatus(m))}
                      </span>
                      <span className="cell-sub only-narrow">
                        {t.monitors.columns.created} {formatDate(m.createdAt)}
                      </span>
                    </td>
                    <td className="col-date">{formatDate(m.createdAt)}</td>
                    <td className="col-actions">
                      <ActionsMenu
                        monitor={m}
                        busy={actions.busyId === m.id}
                        onToggle={() => void actions.toggle(m)}
                        onDelete={(from) => actions.askDelete(m, from)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}

      {actions.deleting ? (
        <DeleteDialog
          name={actions.deleting.name}
          pending={actions.busyId === actions.deleting.id}
          error={actions.deleteError}
          onCancel={actions.cancelDelete}
          onConfirm={() => void actions.confirmDelete()}
        />
      ) : null}
    </div>
  );
}
