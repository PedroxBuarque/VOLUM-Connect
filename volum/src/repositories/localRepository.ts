import { ConflictError, NotFoundError, type Repository } from './types';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

type StorageLike = { getItem(k: string): string | null; setItem(k: string, v: string): void };

function webStorage(): StorageLike | null {
  try {
    const s = (globalThis as { localStorage?: StorageLike }).localStorage;
    return s ?? null;
  } catch {
    return null;
  }
}

export interface LocalRepositoryOptions {
  /** Persiste no localStorage (apenas web). Use SOMENTE para dados sem informação de paciente. */
  persistKey?: string;
}

/** Adaptador em memória, reativo, com a mesma API assíncrona que um banco teria. */
export class LocalRepository<T extends object> implements Repository<T> {
  protected items = new Map<string, T>();
  private listeners = new Set<(items: T[]) => void>();

  constructor(
    seed: T[],
    protected readonly keyOf: (entity: T) => string,
    private readonly options: LocalRepositoryOptions = {}
  ) {
    let initial = seed;
    if (options.persistKey) {
      try {
        const raw = webStorage()?.getItem(options.persistKey);
        if (raw) initial = JSON.parse(raw) as T[];
      } catch {
        initial = seed;
      }
    }
    initial.forEach((e) => this.items.set(keyOf(e), clone(e)));
  }

  protected emit() {
    const snapshot = Array.from(this.items.values()).map(clone);
    if (this.options.persistKey) {
      try {
        webStorage()?.setItem(this.options.persistKey, JSON.stringify(snapshot));
      } catch {
        /* quota/privado: segue em memória */
      }
    }
    this.listeners.forEach((l) => l(snapshot));
  }

  async findAll(): Promise<T[]> {
    return Array.from(this.items.values()).map(clone);
  }

  async findById(id: string): Promise<T | null> {
    const found = this.items.get(id);
    return found ? clone(found) : null;
  }

  async create(entity: T): Promise<T> {
    const key = this.keyOf(entity);
    if (this.items.has(key)) throw new ConflictError(key);
    this.items.set(key, clone(entity));
    this.emit();
    return clone(entity);
  }

  async update(id: string, patch: Partial<T>): Promise<T> {
    const current = this.items.get(id);
    if (!current) throw new NotFoundError(id);
    const next = { ...current, ...clone(patch) } as T;
    this.items.set(id, next);
    this.emit();
    return clone(next);
  }

  async delete(id: string): Promise<void> {
    if (!this.items.delete(id)) throw new NotFoundError(id);
    this.emit();
  }

  subscribe(listener: (items: T[]) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
