import { z } from 'zod';
import type { ZodError } from 'zod';
import { ERROR_CODES } from './errors';

/** RFC 9457 com `code` estável (DT-12). */
export const problemSchema = z.object({
  type: z.string().optional(),
  title: z.string().optional(),
  status: z.number().int().optional(),
  detail: z.string().optional(),
  code: z.enum(ERROR_CODES),
  errors: z.record(z.string(), z.string()).optional(),
  retryAfterSeconds: z.number().int().nonnegative().optional(),
});

export type Problem = z.infer<typeof problemSchema>;

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** Primeiro erro por campo; nunca ecoa o valor recebido (a senha passa por aqui). */
export function toFieldErrors(error: ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const field =
      issue.code === 'unrecognized_keys' ? '_form' : issue.path.map(String).join('.') || '_form';
    if (!(field in out)) {
      out[field] = issue.code === 'unrecognized_keys' ? 'Campo não permitido.' : issue.message;
    }
  }
  return out;
}
