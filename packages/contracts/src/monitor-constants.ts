/** Limites de um monitor (product-scope.md §9 e §11). Sem zod: o renderer pode importar. */
export const MONITOR_NAME_MAX = 80;
export const MONITOR_URL_MAX = 2048;
export const INTERVAL_OPTIONS = [60, 300, 900, 1800, 3600] as const;
export const TIMEOUT_MIN_MS = 1000;
export const TIMEOUT_MAX_MS = 30_000;
export const HTTP_STATUS_MIN = 100;
export const HTTP_STATUS_MAX = 599;
export const MONITOR_DEFAULTS = {
  intervalSeconds: 300,
  timeoutMs: 10_000,
  expectedStatusMin: 200,
  expectedStatusMax: 299,
  followRedirects: true,
} as const;
