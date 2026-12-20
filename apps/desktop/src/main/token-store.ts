/** Persistência do refresh token (security.md §5.3). O access token nunca passa por aqui. */
export interface TokenStore {
  load(): Promise<string | null>;
  /** Retorna `false` quando NÃO foi possível guardar com segurança (nada é gravado). */
  save(token: string): Promise<boolean>;
  clear(): Promise<void>;
  /** O sistema oferece cofre seguro? Usado para avisar o usuário. */
  isSecure(): boolean;
}

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
  /** Só existe no Linux. */
  getSelectedStorageBackend?: () => string;
}

export interface FileSystemLike {
  readFile(path: string): Promise<Buffer>;
  writeFile(path: string, data: Buffer, options: { mode: number }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  rm(path: string, options: { force: boolean }): Promise<void>;
}

const INSECURE_BACKENDS = new Set(['basic_text', 'unknown']);

export class SafeStorageTokenStore implements TokenStore {
  constructor(
    private readonly deps: { safeStorage: SafeStorageLike; filePath: string; fs: FileSystemLike },
  ) {}

  isSecure(): boolean {
    const s = this.deps.safeStorage;
    if (!s.isEncryptionAvailable()) return false;
    const backend = s.getSelectedStorageBackend?.();
    return !(backend && INSECURE_BACKENDS.has(backend));
  }

  async save(token: string): Promise<boolean> {
    if (!this.isSecure()) return false;
    const encrypted = this.deps.safeStorage.encryptString(token);
    const tmp = `${this.deps.filePath}.tmp`;
    await this.deps.fs.writeFile(tmp, encrypted, { mode: 0o600 });
    await this.deps.fs.rename(tmp, this.deps.filePath);
    return true;
  }

  async load(): Promise<string | null> {
    if (!this.isSecure()) return null;
    try {
      const data = await this.deps.fs.readFile(this.deps.filePath);
      return this.deps.safeStorage.decryptString(data);
    } catch {
      // Arquivo ausente ou ilegível (outro usuário do SO, cofre trocado): começa do zero.
      await this.clear();
      return null;
    }
  }

  async clear(): Promise<void> {
    await this.deps.fs.rm(this.deps.filePath, { force: true });
    await this.deps.fs.rm(`${this.deps.filePath}.tmp`, { force: true });
  }
}
