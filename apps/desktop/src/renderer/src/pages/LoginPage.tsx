import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import type { IpcError } from '@pagode/contracts';
import { useAuth } from '../auth/AuthProvider';
import { Notice } from '../components/Notice';
import { TextField } from '../components/TextField';
import { formatDuration } from '../lib/format';
import { t } from '../i18n/pt-BR';
import { AuthLayout } from './AuthLayout';

/** Segundos restantes até `until`, atualizado a cada segundo (RF-AUT-04). */
function useCountdown(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [until]);
  return until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
}

export function LoginPage() {
  const { login, state, secureStorage } = useAuth();
  const notice = state.status === 'unauthenticated' ? state.notice : null;
  const [email, setEmail] = useState(notice?.email ?? '');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<IpcError | null>(null);
  const [blockedUntil, setBlockedUntil] = useState<number | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const remaining = useCountdown(blockedUntil);
  const blocked = remaining > 0;

  useEffect(() => {
    document.title = `${t.login.title} · ${t.app.name}`;
    emailRef.current?.focus();
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending || blocked) return;
    setPending(true);
    setError(null);
    const res = await login({ email, password });
    setPending(false);
    if (res.ok) return;
    setPassword('');
    setError(res.error);
    if (res.error.retryAfterSeconds)
      setBlockedUntil(Date.now() + res.error.retryAfterSeconds * 1000);
  };

  const fields = error?.fieldErrors ?? {};
  const formError =
    blocked || !error
      ? null
      : error.code === 'VALIDATION_ERROR' && Object.keys(fields).length > 0
        ? null
        : error.message;

  return (
    <AuthLayout>
      <h1>{t.login.title}</h1>
      <p className="lede">{t.login.subtitle}</p>

      {notice ? (
        <Notice kind="info" role="status">
          {notice.message}
        </Notice>
      ) : null}
      {!secureStorage ? (
        <Notice kind="warning" role="status">
          {t.login.insecureStorage}
        </Notice>
      ) : null}
      {blocked ? (
        <Notice kind="danger" role="alert">
          {t.login.blocked(formatDuration(remaining))}
        </Notice>
      ) : null}
      {formError ? (
        <Notice kind="danger" role="alert">
          {formError}
        </Notice>
      ) : null}

      <form onSubmit={(e) => void submit(e)} noValidate data-testid="login-form">
        <TextField
          ref={emailRef}
          label={t.login.email}
          type="email"
          name="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fields.email}
        />
        <TextField
          label={t.login.password}
          type="password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fields.password}
        />
        <button type="submit" className="btn btn-primary btn-block" disabled={pending || blocked}>
          {pending ? t.login.submitting : t.login.submit}
        </button>
      </form>

      <p className="auth-switch">
        {t.login.noAccount} <Link to="/register">{t.login.createAccount}</Link>
      </p>
    </AuthLayout>
  );
}
