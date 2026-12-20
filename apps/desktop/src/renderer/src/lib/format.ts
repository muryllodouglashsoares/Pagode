import { t } from '../i18n/pt-BR';

export const firstName = (displayName: string): string => displayName.trim().split(/\s+/)[0] ?? '';

export const initials = (displayName: string): string => {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '?';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase();
};

/** 754 → "12 min 34 s". */
export const formatDuration = (totalSeconds: number): string => {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const m = Math.floor(s / 60);
  const rest = s % 60;
  if (m === 0) return t.time.seconds(rest);
  return rest === 0 ? t.time.minutes(m) : `${t.time.minutes(m)} ${t.time.seconds(rest)}`;
};
