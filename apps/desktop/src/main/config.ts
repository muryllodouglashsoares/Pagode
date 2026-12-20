import { z } from 'zod';

export class DesktopConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DesktopConfigError';
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const rawSchema = z.string().min(1).max(2048);

/**
 * A URL da API vem da configuração do build, nunca da interface (architecture.md §4).
 * HTTPS é obrigatório; `http://` só vale para localhost e somente fora do app empacotado.
 */
export function resolveApiUrl(raw: string | undefined, isPackaged: boolean): string {
  const parsed = rawSchema.safeParse(raw);
  if (!parsed.success) {
    throw new DesktopConfigError('MAIN_VITE_API_URL não está definida.');
  }
  let url: URL;
  try {
    url = new URL(parsed.data);
  } catch {
    throw new DesktopConfigError('MAIN_VITE_API_URL não é uma URL válida.');
  }
  if (url.username || url.password) {
    throw new DesktopConfigError('MAIN_VITE_API_URL não pode conter credenciais.');
  }
  if (url.search || url.hash) {
    throw new DesktopConfigError('MAIN_VITE_API_URL não pode ter query string nem fragmento.');
  }
  const isLocalHttp = url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !(isLocalHttp && !isPackaged)) {
    throw new DesktopConfigError(
      'MAIN_VITE_API_URL deve usar https (http só é aceito para localhost em desenvolvimento).',
    );
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}
