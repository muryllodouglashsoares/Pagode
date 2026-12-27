import { Icon } from '../components/Icon';
import { t } from '../i18n/pt-BR';

/** Estado operacional: ícone + texto + cor. "Ativo" não significa que a API está online. */
export function StateBadge({ paused }: { paused: boolean }) {
  return (
    <span className={`badge ${paused ? 'badge-paused' : 'badge-active'}`}>
      <Icon name={paused ? 'pause' : 'play'} size={12} />
      {paused ? t.monitors.paused : t.monitors.active}
    </span>
  );
}
