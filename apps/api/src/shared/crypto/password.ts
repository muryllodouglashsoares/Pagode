import argon2 from 'argon2';

/** Mínimo OWASP (security.md §5.1): 19 MiB, t=2, p=1. Calibrar no servidor real. */
export const ARGON2_PARAMS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(hash: string, password: string): Promise<boolean>;
  needsRehash(hash: string): boolean;
  /** Gasta o mesmo tempo de uma verificação real (e-mail inexistente). */
  burn(password: string): Promise<void>;
}

export interface Argon2Params {
  type: typeof argon2.argon2id;
  memoryCost: number;
  timeCost: number;
  parallelism: number;
}

export function createPasswordHasher(params: Argon2Params = ARGON2_PARAMS): PasswordHasher {
  let dummy: Promise<string> | undefined;
  const dummyHash = () => (dummy ??= argon2.hash('pagode-dummy-password-for-timing', params));

  return {
    hash: (password) => argon2.hash(password, params),
    async verify(hash, password) {
      try {
        return await argon2.verify(hash, password);
      } catch {
        return false; // hash malformado nunca autentica
      }
    },
    needsRehash: (hash) => argon2.needsRehash(hash, params),
    async burn(password) {
      try {
        await argon2.verify(await dummyHash(), password);
      } catch {
        /* resultado irrelevante */
      }
    },
  };
}
