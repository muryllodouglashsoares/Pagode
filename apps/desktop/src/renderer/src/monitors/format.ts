import type { Monitor } from '@pagode/contracts';
import { t } from '../i18n/pt-BR';

export const formatTimeout = (ms: number): string => `${(ms / 1000).toLocaleString('pt-BR')} s`;

export const formatStatus = (m: Monitor): string =>
  m.expectedStatusMin === m.expectedStatusMax
    ? String(m.expectedStatusMin)
    : `${m.expectedStatusMin}–${m.expectedStatusMax}`;

export const formatDate = (iso: string): string => new Date(iso).toLocaleDateString('pt-BR');

export const formatDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export const formatInterval = (seconds: number): string => t.interval(seconds);
