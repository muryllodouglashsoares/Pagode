import { z } from 'zod';

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;
export const DISPLAY_NAME_MAX = 80;
export const EMAIL_MAX = 254;

const codePoints = (value: string): number => Array.from(value).length;

/** RF-AUT-02: minúsculas, sem espaços nas pontas. */
export const normalizeEmail = (value: string): string => value.trim().toLowerCase();

export const emailSchema = z
  .string({ error: 'Informe o seu e-mail.' })
  .transform(normalizeEmail)
  .pipe(
    z
      .string()
      .min(1, { error: 'Informe o seu e-mail.' })
      .max(EMAIL_MAX, { error: 'Este e-mail é longo demais.' })
      .pipe(z.email({ error: 'Informe um e-mail válido.' })),
  );

export const displayNameSchema = z
  .string({ error: 'Informe o seu nome.' })
  .trim()
  .min(1, { error: 'Informe o seu nome.' })
  .max(DISPLAY_NAME_MAX, { error: `Use até ${DISPLAY_NAME_MAX} caracteres.` });

/**
 * Política de senha (security.md §5.1): 10–128 caracteres, sem regras de composição,
 * qualquer caractere Unicode. Contagem por pontos de código, sem aparar espaços.
 */
export const newPasswordSchema = z
  .string({ error: 'Crie uma senha.' })
  .refine((v) => codePoints(v) >= PASSWORD_MIN, {
    error: `Use pelo menos ${PASSWORD_MIN} caracteres.`,
  })
  .refine((v) => codePoints(v) <= PASSWORD_MAX, {
    error: `Use até ${PASSWORD_MAX} caracteres.`,
  });

export const registerInputSchema = z
  .strictObject({
    displayName: displayNameSchema,
    email: emailSchema,
    password: newPasswordSchema,
  })
  .superRefine((value, ctx) => {
    if (value.password.trim().toLowerCase() === value.email) {
      ctx.addIssue({
        code: 'custom',
        path: ['password'],
        message: 'A senha não pode ser igual ao e-mail.',
      });
    }
  });

export const loginInputSchema = z.strictObject({
  email: emailSchema,
  password: z
    .string({ error: 'Informe a sua senha.' })
    .min(1, { error: 'Informe a sua senha.' })
    .refine((v) => codePoints(v) <= PASSWORD_MAX, { error: 'Senha ou e-mail incorretos.' }),
});

export const REFRESH_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const refreshInputSchema = z.strictObject({
  refreshToken: z.string().regex(REFRESH_TOKEN_PATTERN, { error: 'Token inválido.' }),
});

// Respostas da API usam `z.object`: campos desconhecidos são descartados, então um app
// instalado continua funcionando quando uma API mais nova acrescenta campos.
export const publicUserSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  createdAt: z.string(),
});

export const authResponseSchema = z.object({
  user: publicUserSchema,
  accessToken: z.string().min(1),
  refreshToken: z.string().regex(REFRESH_TOKEN_PATTERN),
  accessTokenExpiresIn: z.number().int().positive(),
});

export const refreshResponseSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().regex(REFRESH_TOKEN_PATTERN),
  accessTokenExpiresIn: z.number().int().positive(),
});

export const meResponseSchema = z.object({ user: publicUserSchema });

export const healthResponseSchema = z.object({ status: z.literal('ok') });

export type RegisterInput = z.input<typeof registerInputSchema>;
export type LoginInput = z.input<typeof loginInputSchema>;
export type PublicUser = z.infer<typeof publicUserSchema>;
export type AuthResponse = z.infer<typeof authResponseSchema>;
export type RefreshResponse = z.infer<typeof refreshResponseSchema>;

/** O que o renderer conhece da sessão: nunca tokens. Também é o schema de SAÍDA do IPC. */
export const userSessionSchema = z.strictObject({ user: publicUserSchema });
export type UserSession = z.infer<typeof userSessionSchema>;
