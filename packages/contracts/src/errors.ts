/**
 * Códigos de erro estáveis (DT-12). A API devolve `code` em `problem+json`;
 * o processo principal do desktop traduz `code` em mensagem de interface (RNF-08).
 */
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'INVALID_CREDENTIALS',
  'EMAIL_ALREADY_REGISTERED',
  'TOO_MANY_ATTEMPTS',
  'RATE_LIMITED',
  'UNAUTHENTICATED',
  'INVALID_REFRESH_TOKEN',
  'SESSION_EXPIRED',
  'SESSION_REVOKED',
  'NOT_FOUND',
  'MONITOR_LIMIT_REACHED',
  'MONITOR_ALREADY_PAUSED',
  'MONITOR_NOT_PAUSED',
  'MONITOR_PAUSED',
  'CHECK_IN_PROGRESS',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'UPGRADE_REQUIRED',
  'SERVICE_UNAVAILABLE',
  'INTERNAL_ERROR',
  // Gerados no desktop (nunca vêm da API):
  'NETWORK_ERROR',
  'TIMEOUT',
  'INVALID_RESPONSE',
  'FORBIDDEN_ORIGIN',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

/** Mensagens pt-BR centralizadas. Nenhuma expõe detalhes internos (RN-14). */
export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  VALIDATION_ERROR: 'Confira os campos destacados.',
  INVALID_CREDENTIALS: 'E-mail ou senha incorretos.',
  EMAIL_ALREADY_REGISTERED: 'Já existe uma conta com este e-mail.',
  TOO_MANY_ATTEMPTS: 'Muitas tentativas. Tente de novo mais tarde.',
  RATE_LIMITED: 'Muitas solicitações em pouco tempo. Aguarde um instante.',
  UNAUTHENTICATED: 'Entre na sua conta para continuar.',
  INVALID_REFRESH_TOKEN: 'Sua sessão expirou. Entre de novo.',
  SESSION_EXPIRED: 'Sua sessão expirou. Entre de novo.',
  SESSION_REVOKED: 'Sua sessão foi encerrada. Entre de novo.',
  NOT_FOUND: 'Não encontramos o que você procurava.',
  MONITOR_LIMIT_REACHED: 'Você atingiu o limite de monitores. Exclua um para criar outro.',
  MONITOR_ALREADY_PAUSED: 'Este monitor já está pausado.',
  MONITOR_NOT_PAUSED: 'Este monitor já está ativo.',
  MONITOR_PAUSED: 'Este monitor está pausado. Reative para verificar.',
  CHECK_IN_PROGRESS: 'Já há uma verificação em andamento para este monitor.',
  PAYLOAD_TOO_LARGE: 'Os dados enviados são grandes demais.',
  UNSUPPORTED_MEDIA_TYPE: 'Não foi possível enviar os dados neste formato.',
  UPGRADE_REQUIRED: 'Esta versão do Pagode não é mais compatível. Atualize o aplicativo.',
  SERVICE_UNAVAILABLE: 'O Pagode está indisponível no momento. Tente de novo em instantes.',
  INTERNAL_ERROR: 'Algo deu errado do nosso lado. Tente de novo.',
  NETWORK_ERROR: 'Sem conexão com o Pagode. Verifique sua internet e tente de novo.',
  TIMEOUT: 'O Pagode demorou para responder. Tente de novo.',
  INVALID_RESPONSE: 'Recebemos uma resposta inesperada. Tente de novo.',
  FORBIDDEN_ORIGIN: 'Esta ação não é permitida.',
};

/** Códigos que significam "a sessão local acabou": o app volta ao login. */
export const SESSION_ENDED_CODES: readonly ErrorCode[] = [
  'INVALID_REFRESH_TOKEN',
  'SESSION_EXPIRED',
  'SESSION_REVOKED',
];

export function isSessionEnded(code: ErrorCode): boolean {
  return SESSION_ENDED_CODES.includes(code);
}
