import { useEffect, useId, useRef } from 'react';
import type { KeyboardEvent } from 'react';
import { Notice } from '../components/Notice';
import { t } from '../i18n/pt-BR';

/** Confirmação de exclusão: foco começa em "Cancelar", fica preso no modal e Esc cancela. */
export function DeleteDialog({
  name,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  name: string;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const titleId = useId();
  const bodyId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);

  useEffect(() => cancel.current?.focus(), []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !pending) onCancel();
    if (e.key === 'Tab') {
      e.preventDefault();
      (document.activeElement === cancel.current ? confirm : cancel).current?.focus();
    }
  };

  return (
    <div className="overlay" onKeyDown={onKeyDown}>
      <div
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
      >
        <h2 id={titleId}>{t.monitors.deleteTitle}</h2>
        <p id={bodyId}>{t.monitors.deleteBody(name)}</p>
        {error ? (
          <Notice kind="danger" role="alert">
            {error}
          </Notice>
        ) : null}
        <div className="dialog-actions">
          <button
            ref={cancel}
            type="button"
            className="btn btn-secondary"
            aria-disabled={pending}
            onClick={() => !pending && onCancel()}
          >
            {t.monitors.cancel}
          </button>
          <button
            ref={confirm}
            type="button"
            className="btn btn-danger"
            aria-disabled={pending}
            onClick={() => !pending && onConfirm()}
          >
            {pending ? t.monitors.deleting : t.monitors.deleteConfirm}
          </button>
        </div>
      </div>
    </div>
  );
}
