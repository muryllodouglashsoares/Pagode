import { useEffect, useState } from 'react';
import type { ConnectionState } from '@pagode/contracts';
import { pagode } from '../lib/pagode';

export function useConnection(): ConnectionState {
  const [state, setState] = useState<ConnectionState>('reconnecting');
  useEffect(() => {
    let active = true;
    const off = pagode().connection.onChange((s) => active && setState(s));
    void pagode()
      .connection.getState()
      .then((r) => {
        if (active && r.ok) setState(r.data);
      });
    return () => {
      active = false;
      off();
    };
  }, []);
  return state;
}
