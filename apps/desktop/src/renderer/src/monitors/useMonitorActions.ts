import { useRef, useState } from 'react';
import type { IpcError, Monitor } from '@pagode/contracts';
import { useAuth } from '../auth/AuthProvider';
import { pagode } from '../lib/pagode';
import { t } from '../i18n/pt-BR';

export interface Feedback {
  kind: 'info' | 'danger';
  message: string;
}

/**
 * Pausar, reativar e excluir. A tela só muda com o que o servidor confirmou.
 * `onStale`: o estado local ficou desatualizado (excluído ou já alterado em outro lugar).
 */
export function useMonitorActions(callbacks: {
  onChanged: (monitor: Monitor) => void;
  onDeleted: (id: string) => void;
  onStale: () => void;
}) {
  const { endIfSessionError } = useAuth();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [deleting, setDeleting] = useState<Monitor | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  const isStale = (error: IpcError) =>
    error.code === 'NOT_FOUND' ||
    error.code === 'MONITOR_ALREADY_PAUSED' ||
    error.code === 'MONITOR_NOT_PAUSED';

  const toggle = async (monitor: Monitor) => {
    setBusyId(monitor.id);
    setFeedback(null);
    const api = pagode().monitors;
    const res = await (monitor.isPaused ? api.resume(monitor.id) : api.pause(monitor.id));
    setBusyId(null);
    if (res.ok) {
      callbacks.onChanged(res.data);
      setFeedback({
        kind: 'info',
        message: res.data.isPaused ? t.monitors.pausedDone : t.monitors.resumedDone,
      });
    } else if (!endIfSessionError(res.error)) {
      setFeedback({ kind: 'danger', message: res.error.message });
      if (isStale(res.error)) callbacks.onStale();
    }
  };

  const askDelete = (monitor: Monitor, from: HTMLElement | null) => {
    opener.current = from;
    setDeleteError(null);
    setDeleting(monitor);
  };

  const cancelDelete = () => {
    setDeleting(null);
    opener.current?.focus();
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const { id } = deleting;
    setBusyId(id);
    setDeleteError(null);
    const res = await pagode().monitors.delete(id);
    setBusyId(null);
    // Já não existe: o resultado que o usuário queria.
    if (res.ok || res.error.code === 'NOT_FOUND') {
      setDeleting(null);
      setFeedback({ kind: 'info', message: t.monitors.deletedDone });
      callbacks.onDeleted(id);
    } else if (!endIfSessionError(res.error)) {
      setDeleteError(res.error.message);
    }
  };

  return {
    busyId,
    feedback,
    deleting,
    deleteError,
    toggle,
    askDelete,
    cancelDelete,
    confirmDelete,
  };
}
