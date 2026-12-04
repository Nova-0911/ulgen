// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A tiny key-value store on IndexedDB, usable from the main thread and from workers.
 * Values go through structured clone (typed arrays included). Every call degrades to
 * "nothing stored" when IndexedDB is missing or refuses (private mode, tests), so a
 * cache can never break the app.
 */
export interface KvStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

const DB_NAME = 'ulgen';
const STORE = 'kv';
const VERSION = 1;

/**
 * The database of the product's former name (Fitil, until 2026-12-04). Read only as a
 * fallback, never created; safe to drop once nobody runs a pre-rename build.
 */
const LEGACY_DB_NAME = 'fitil';

const dbs = new Map<string, Promise<IDBDatabase | undefined>>();

/** Opens (and creates) our database, or opens an existing one without creating it (`create: false`). */
function openDb(name: string, create: boolean): Promise<IDBDatabase | undefined> {
  let p = dbs.get(name);
  if (p) return p;
  p = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(undefined);
      return;
    }
    let req: IDBOpenDBRequest;
    try {
      req = create ? indexedDB.open(name, VERSION) : indexedDB.open(name);
    } catch {
      resolve(undefined);
      return;
    }
    req.onupgradeneeded = () => {
      if (!create) {
        req.transaction?.abort(); // it did not exist: leave nothing behind
        return;
      }
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result.objectStoreNames.contains(STORE) ? req.result : undefined);
    req.onerror = () => resolve(undefined);
    req.onblocked = () => resolve(undefined);
  });
  dbs.set(name, p);
  return p;
}

function run<T>(db: Promise<IDBDatabase | undefined>, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return db.then(
    (db) =>
      new Promise<T | undefined>((resolve) => {
        if (!db) {
          resolve(undefined);
          return;
        }
        try {
          const req = op(db.transaction(STORE, mode).objectStore(STORE));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      }),
  );
}

function idbStore(name: string, create: boolean): KvStore {
  const db = () => openDb(name, create);
  return {
    get: <T>(key: string) => run<unknown>(db(), 'readonly', (s) => s.get(key)) as Promise<T | undefined>,
    set: (key, value) => run(db(), 'readwrite', (s) => s.put(value, key)).then(() => undefined),
    delete: (key) => run(db(), 'readwrite', (s) => s.delete(key)).then(() => undefined),
  };
}

/**
 * Reads `legacy` when `current` lacks a key and copies what it finds forward; deletes
 * reach both, so a removed entry never comes back from the old store.
 */
export function withLegacy(current: KvStore, legacy: KvStore): KvStore {
  return {
    async get<T>(key: string): Promise<T | undefined> {
      const v = await current.get<T>(key);
      if (v !== undefined) return v;
      const old = await legacy.get<T>(key);
      if (old !== undefined) {
        await current.set(key, old);
        await legacy.delete(key);
      }
      return old;
    },
    set: (key, value) => current.set(key, value),
    async delete(key) {
      await Promise.all([current.delete(key), legacy.delete(key)]);
    },
  };
}

export const idb: KvStore = withLegacy(idbStore(DB_NAME, true), idbStore(LEGACY_DB_NAME, false));

/** In-memory store with the same contract, for tests. */
export function memoryKv(): KvStore & { readonly data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async <T>(key: string) => data.get(key) as T | undefined,
    set: async (key, value) => {
      data.set(key, structuredClone(value));
    },
    delete: async (key) => {
      data.delete(key);
    },
  };
}
