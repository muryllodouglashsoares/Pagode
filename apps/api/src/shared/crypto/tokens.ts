import { createHash, randomBytes } from 'node:crypto';

/** 256 bits do CSPRNG em base64url (43 caracteres) — security.md §5.2. */
export const generateRefreshToken = (): string => randomBytes(32).toString('base64url');

/** O banco guarda apenas o SHA-256; o token em si nunca é persistido. */
export const hashRefreshToken = (token: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(createHash('sha256').update(token, 'utf8').digest());
