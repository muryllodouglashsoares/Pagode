import { useEffect, useId, useRef, useState } from 'react';
import type { PublicUser } from '@pagode/contracts';
import { useAuth } from '../auth/AuthProvider';
import { initials } from '../lib/format';
import { t } from '../i18n/pt-BR';
import { Icon } from './Icon';

/** RF-SHL-06: nome, e-mail e "Sair". Fecha com Esc ou clique fora e devolve o foco ao botão. */
export function UserMenu({ user }: { user: PublicUser }) {
  const { logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const item = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    item.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  const signOut = async () => {
    setPending(true);
    await logout();
  };

  return (
    <div className="user-menu" ref={root}>
      <button
        ref={button}
        type="button"
        className="user-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`${t.userMenu.open}: ${user.displayName}`}
        onClick={() => setOpen((o) => !o)}
        data-testid="user-menu-button"
      >
        <span className="avatar" aria-hidden="true">
          {initials(user.displayName)}
        </span>
        <span className="user-name">{user.displayName}</span>
      </button>
      {open ? (
        <div className="menu" id={menuId} role="menu" aria-label={user.displayName}>
          <div className="menu-identity">
            <strong>{user.displayName}</strong>
            <span>{user.email}</span>
          </div>
          <button
            ref={item}
            type="button"
            role="menuitem"
            className="menu-item"
            disabled={pending}
            onClick={() => void signOut()}
          >
            <Icon name="logout" />
            {pending ? t.userMenu.signingOut : t.userMenu.signOut}
          </button>
        </div>
      ) : null}
    </div>
  );
}
