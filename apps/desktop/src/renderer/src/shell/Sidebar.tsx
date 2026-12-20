import { NavLink } from 'react-router';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { t } from '../i18n/pt-BR';

const ITEMS: { to: string; label: string; icon: IconName; end?: boolean }[] = [
  { to: '/', label: t.nav.home, icon: 'home', end: true },
  { to: '/monitors', label: t.nav.monitors, icon: 'monitors' },
  { to: '/settings', label: t.nav.settings, icon: 'settings' },
];

/** RF-SHL-01: item ativo destacado (aria-current automático) e navegável por teclado. */
export function Sidebar() {
  return (
    <nav className="sidebar" aria-label={t.nav.label}>
      <ul>
        {ITEMS.map((item) => (
          <li key={item.to}>
            <NavLink to={item.to} end={item.end} className="nav-link">
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
