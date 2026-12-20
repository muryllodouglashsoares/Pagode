import type { ConnectionState } from '@pagode/contracts';
import { t } from '../i18n/pt-BR';
import { Icon } from './Icon';
import type { IconName } from './Icon';

const ICONS: Record<ConnectionState, IconName> = {
  online: 'check',
  reconnecting: 'sync',
  offline: 'offline',
};

/** RF-SHL-05: texto + ícone + cor. Cor sozinha nunca diz o estado. */
export function ConnectionIndicator({ state }: { state: ConnectionState }) {
  return (
    <p className={`connection connection-${state}`} role="status" data-testid="connection">
      <Icon name={ICONS[state]} size={16} />
      <span>{t.connection[state]}</span>
    </p>
  );
}
