import { useCallback, useEffect, useRef, useState } from 'react';
import type { IpcError, Result } from '@pagode/contracts';
import { useAuth } from '../auth/AuthProvider';

/** Carrega dados pela ponte, com estados de carregamento e erro e descarte de respostas velhas. */
export function useLoad<T>(load: () => Promise<Result<T>>, key: string) {
  const { endIfSessionError } = useAuth();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<IpcError | null>(null);
  const latest = useRef(0);
  const loader = useRef(load);
  loader.current = load;
  const onSession = useRef(endIfSessionError);
  onSession.current = endIfSessionError;

  const reload = useCallback(async () => {
    const request = ++latest.current;
    setError(null);
    const res = await loader.current();
    if (request !== latest.current) return;
    if (res.ok) setData(res.data);
    else if (!onSession.current(res.error)) {
      setData(null);
      setError(res.error);
    }
  }, []);

  useEffect(() => {
    setData(null);
    void reload();
    return () => {
      latest.current += 1;
    };
  }, [key, reload]);

  return { data, setData, error, reload };
}
