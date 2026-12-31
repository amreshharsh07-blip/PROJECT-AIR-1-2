const FIREBASE_KEY_PREFIXES = ['firebase:', 'firebaseLocalStorage'];
const FIREBASE_IDB_NAMES = new Set([
  'firebaseLocalStorageDb',
  'firebase-heartbeat-database',
  'firebase-installations-database',
  'firebase-messaging-database',
]);

export function shouldRemoveStorageKey(key: string): boolean {
  if (!key) return false;
  return !FIREBASE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}

export function shouldDeleteIndexedDb(name: string): boolean {
  if (!name) return false;
  return !FIREBASE_IDB_NAMES.has(name);
}

/**
 * Clears all user-generated application browser data (localStorage, sessionStorage,
 * non-Firebase IndexedDB databases, and Cache Storage) while keeping Firebase Auth
 * persistence intact so the active session remains clean and usable.
 */
export async function clearBrowserAppStorage(): Promise<{
  localRemoved: number;
  sessionRemoved: number;
  idbDeleted: number;
  cachesCleared: number;
}> {
  let localRemoved = 0;
  let sessionRemoved = 0;
  let idbDeleted = 0;
  let cachesCleared = 0;

  if (typeof window === 'undefined') {
    return { localRemoved, sessionRemoved, idbDeleted, cachesCleared };
  }

  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && shouldRemoveStorageKey(k)) keys.push(k);
    }
    keys.forEach((k) => {
      window.localStorage.removeItem(k);
      localRemoved += 1;
    });
  } catch {
    // Storage may be unavailable in restricted contexts
  }

  try {
    const keys: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k && shouldRemoveStorageKey(k)) keys.push(k);
    }
    keys.forEach((k) => {
      window.sessionStorage.removeItem(k);
      sessionRemoved += 1;
    });
  } catch {
    // Session storage may be unavailable
  }

  try {
    const idbFactory = window.indexedDB as IDBFactory & {
      databases?: () => Promise<Array<{ name?: string }>>;
    };
    if (idbFactory && typeof idbFactory.databases === 'function') {
      const dbs = await idbFactory.databases();
      for (const info of dbs) {
        if (info.name && shouldDeleteIndexedDb(info.name)) {
          await new Promise<void>((resolve) => {
            try {
              const req = idbFactory.deleteDatabase(info.name!);
              req.onsuccess = () => {
                idbDeleted += 1;
                resolve();
              };
              req.onerror = () => resolve();
              req.onblocked = () => resolve();
            } catch {
              resolve();
            }
          });
        }
      }
    }
  } catch {
    // IndexedDB enumeration is not supported in every browser
  }

  try {
    if ('caches' in window && window.caches) {
      const cacheNames = await window.caches.keys();
      for (const name of cacheNames) {
        const deleted = await window.caches.delete(name);
        if (deleted) cachesCleared += 1;
      }
    }
  } catch {
    // Cache Storage unavailable
  }

  return { localRemoved, sessionRemoved, idbDeleted, cachesCleared };
}
