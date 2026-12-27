import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  INTERVAL_OPTIONS,
  MONITOR_DEFAULTS,
  MONITOR_NAME_MAX,
  MONITOR_URL_MAX,
} from '@pagode/contracts/monitor-constants';
import type { CreateMonitorInput, IpcError, Monitor } from '@pagode/contracts';
import { useAuth } from '../auth/AuthProvider';
import { Notice } from '../components/Notice';
import { TextField } from '../components/TextField';
import { t } from '../i18n/pt-BR';
import { pagode } from '../lib/pagode';
import { CheckField, SelectField } from '../monitors/fields';
import { formatInterval } from '../monitors/format';
import { MonitorLoadState } from '../monitors/MonitorLoadState';
import { useLoad } from '../monitors/useLoad';

/** `/monitors/new` cria; `/monitors/:id/edit` carrega os valores atuais e edita. */
export function MonitorFormPage() {
  const { id } = useParams();
  return id ? <EditMonitor key={id} id={id} /> : <MonitorForm />;
}

function EditMonitor({ id }: { id: string }) {
  const { data, error, reload } = useLoad(() => pagode().monitors.get(id), id);
  if (!data) return <MonitorLoadState error={error} onRetry={() => void reload()} />;
  return <MonitorForm monitor={data} />;
}

/** Campo vazio vira NaN para o schema recusar com a mensagem certa (e não virar 0). */
const toNumber = (value: string) => (value.trim() === '' ? Number.NaN : Number(value));

function MonitorForm({ monitor }: { monitor?: Monitor }) {
  const navigate = useNavigate();
  const { endIfSessionError } = useAuth();
  const initial = monitor ?? MONITOR_DEFAULTS;
  const [name, setName] = useState(monitor?.name ?? '');
  const [url, setUrl] = useState(monitor?.url ?? '');
  const [interval, setIntervalValue] = useState(String(initial.intervalSeconds));
  const [timeout, setTimeoutValue] = useState(String(initial.timeoutMs / 1000));
  const [statusMin, setStatusMin] = useState(String(initial.expectedStatusMin));
  const [statusMax, setStatusMax] = useState(String(initial.expectedStatusMax));
  const [follow, setFollow] = useState(initial.followRedirects);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<IpcError | null>(null);
  const form = useRef<HTMLFormElement>(null);

  // Criar sempre pede confirmação; editar, só quando a URL muda (RN-03).
  const needsConfirmation = !monitor || url.trim() !== monitor.url;
  const cancelTo = monitor ? `/monitors/${monitor.id}` : '/monitors';

  useEffect(() => {
    // Leva o foco ao primeiro campo com erro.
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [error]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    const fields = {
      name,
      url,
      method: 'GET',
      intervalSeconds: Number(interval),
      timeoutMs: Math.round(toNumber(timeout) * 1000),
      expectedStatusMin: toNumber(statusMin),
      expectedStatusMax: toNumber(statusMax),
      followRedirects: follow,
      ...(needsConfirmation && confirmed ? { authorizationConfirmed: true } : {}),
    } as CreateMonitorInput;
    const res = await (monitor
      ? pagode().monitors.update(monitor.id, fields)
      : pagode().monitors.create(fields));
    setPending(false);
    if (res.ok) {
      const flash = monitor ? t.monitors.saved : t.monitors.created;
      void navigate(`/monitors/${res.data.id}`, { replace: true, state: { flash } });
    } else if (!endIfSessionError(res.error)) {
      setError(res.error);
    }
  };

  const errors = error?.fieldErrors ?? {};
  const known = [
    'name',
    'url',
    'method',
    'intervalSeconds',
    'timeoutMs',
    'expectedStatusMin',
    'expectedStatusMax',
    'authorizationConfirmed',
  ];
  const hasFieldError = Object.keys(errors).some((key) => known.includes(key));

  return (
    <form
      ref={form}
      className="monitor-form"
      noValidate
      onSubmit={(e) => void submit(e)}
      data-testid="monitor-form"
    >
      {error && !hasFieldError ? (
        <Notice kind="danger" role="alert">
          {error.message}
        </Notice>
      ) : null}
      <TextField
        label={t.monitors.name}
        placeholder={t.monitors.namePlaceholder}
        maxLength={MONITOR_NAME_MAX}
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={errors.name}
      />
      <TextField
        label={t.monitors.url}
        type="url"
        placeholder="https://api.exemplo.com.br/health"
        hint={t.monitors.urlHint}
        maxLength={MONITOR_URL_MAX}
        spellCheck={false}
        value={url}
        onChange={(e) => {
          setUrl(e.target.value);
          setConfirmed(false);
        }}
        error={errors.url}
      />
      <div className="form-row">
        <SelectField
          label={t.monitors.method}
          value="GET"
          onChange={() => {}}
          error={errors.method}
        >
          <option value="GET">GET</option>
        </SelectField>
        <SelectField
          label={t.monitors.interval}
          value={interval}
          onChange={setIntervalValue}
          error={errors.intervalSeconds}
        >
          {INTERVAL_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {`A cada ${formatInterval(s)}`}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="form-row form-row-status">
        <TextField
          label={t.monitors.timeout}
          type="number"
          min={1}
          max={30}
          value={timeout}
          onChange={(e) => setTimeoutValue(e.target.value)}
          error={errors.timeoutMs}
        />
        <TextField
          label={t.monitors.statusFrom}
          type="number"
          min={100}
          max={599}
          value={statusMin}
          onChange={(e) => setStatusMin(e.target.value)}
          error={errors.expectedStatusMin}
        />
        <TextField
          label={t.monitors.statusTo}
          type="number"
          min={100}
          max={599}
          value={statusMax}
          onChange={(e) => setStatusMax(e.target.value)}
          error={errors.expectedStatusMax}
        />
      </div>
      <CheckField label={t.monitors.follow} checked={follow} onChange={setFollow} />
      {needsConfirmation ? (
        <CheckField
          label={t.monitors.authorization}
          checked={confirmed}
          onChange={setConfirmed}
          error={errors.authorizationConfirmed}
        />
      ) : null}
      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? t.monitors.saving : monitor ? t.monitors.submitEdit : t.monitors.submitCreate}
        </button>
        <Link to={cancelTo} className="btn btn-secondary">
          {t.monitors.cancel}
        </Link>
      </div>
    </form>
  );
}
