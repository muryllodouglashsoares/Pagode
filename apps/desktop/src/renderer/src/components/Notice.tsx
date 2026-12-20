import type { ReactNode } from 'react';
import { Icon } from './Icon';

/** Aviso com ícone + texto (nunca só cor). `alert` interrompe leitores de tela; `status` não. */
export function Notice({
  kind,
  role,
  children,
  id,
}: {
  kind: 'info' | 'warning' | 'danger';
  role?: 'alert' | 'status';
  children: ReactNode;
  id?: string;
}) {
  return (
    <div className={`notice notice-${kind}`} role={role} id={id}>
      <Icon name={kind === 'info' ? 'info' : 'alert'} />
      <p>{children}</p>
    </div>
  );
}
