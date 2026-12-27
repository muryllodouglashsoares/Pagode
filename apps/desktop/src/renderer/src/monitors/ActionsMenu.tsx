import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Link } from 'react-router';
import type { Monitor } from '@pagode/contracts';
import { Icon } from '../components/Icon';
import { t } from '../i18n/pt-BR';

export function ActionsMenu({
  monitor,
  busy,
  onToggle,
  onDelete,
}: {
  monitor: Monitor;
  busy: boolean;
  onToggle: () => void;
  /** Recebe o botão que abriu o menu, para devolver o foco se a exclusão for cancelada. */
  onDelete: (opener: HTMLButtonElement | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const items = () =>
    Array.from(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (!open) return;
    if (e.key === 'Escape') {
      setOpen(false);
      button.current?.focus();
    } else if (e.key === 'Tab') {
      setOpen(false);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const list = items();
      const current = list.indexOf(document.activeElement as HTMLElement);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      list[(current + step + list.length) % list.length]?.focus();
    }
  };

  const choose = (action: () => void) => {
    setOpen(false);
    button.current?.focus();
    action();
  };

  return (
    <div className="actions-menu" ref={root} onKeyDown={onKeyDown}>
      <button
        ref={button}
        type="button"
        className="btn btn-quiet btn-icon"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={t.monitors.actionsFor(monitor.name)}
        disabled={busy}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="more" />
      </button>
      {open ? (
        <div className="menu" id={menuId} role="menu">
          <Link role="menuitem" className="menu-item" to={`/monitors/${monitor.id}`}>
            {t.monitors.view}
          </Link>
          <Link role="menuitem" className="menu-item" to={`/monitors/${monitor.id}/edit`}>
            {t.monitors.edit}
          </Link>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => choose(onToggle)}
          >
            {monitor.isPaused ? t.monitors.resume : t.monitors.pause}
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item menu-item-danger"
            onClick={() => choose(() => onDelete(button.current))}
          >
            {t.monitors.remove}
          </button>
        </div>
      ) : null}
    </div>
  );
}
