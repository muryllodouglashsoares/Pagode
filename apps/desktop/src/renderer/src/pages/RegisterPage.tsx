import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import type { IpcError } from '@pagode/contracts';
import { useAuth } from '../auth/AuthProvider';
import { Notice } from '../components/Notice';
import { TextField } from '../components/TextField';
import { t } from '../i18n/pt-BR';
import { AuthLayout } from './AuthLayout';

export function RegisterPage() {
  const { register } = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<IpcError | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = `${t.register.title} · ${t.app.name}`;
    nameRef.current?.focus();
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    const res = await register({ displayName, email, password });
    setPending(false);
    if (!res.ok) setError(res.error);
  };

  const fields = { ...(error?.fieldErrors ?? {}) };
  // E-mail repetido aparece junto do campo.
  if (error?.code === 'EMAIL_ALREADY_REGISTERED') fields.email = error.message;
  const formError =
    error && error.code !== 'EMAIL_ALREADY_REGISTERED' && Object.keys(fields).length === 0
      ? error.message
      : null;

  return (
    <AuthLayout>
      <h1>{t.register.title}</h1>
      <p className="lede">{t.register.subtitle}</p>
      {formError ? (
        <Notice kind="danger" role="alert">
          {formError}
        </Notice>
      ) : null}

      <form onSubmit={(e) => void submit(e)} noValidate data-testid="register-form">
        <TextField
          ref={nameRef}
          label={t.register.name}
          name="name"
          autoComplete="name"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          error={fields.displayName}
        />
        <TextField
          label={t.register.email}
          type="email"
          name="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fields.email}
        />
        <TextField
          label={t.register.password}
          type={show ? 'text' : 'password'}
          name="new-password"
          autoComplete="new-password"
          hint={t.register.passwordHint}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fields.password}
          trailing={
            <button
              type="button"
              className="btn btn-quiet field-toggle"
              aria-pressed={show}
              onClick={() => setShow((s) => !s)}
            >
              {show ? t.register.hidePassword : t.register.showPassword}
            </button>
          }
        />
        <button type="submit" className="btn btn-primary btn-block" disabled={pending}>
          {pending ? t.register.submitting : t.register.submit}
        </button>
      </form>

      <p className="auth-switch">
        {t.register.hasAccount} <Link to="/login">{t.register.signIn}</Link>
      </p>
    </AuthLayout>
  );
}
