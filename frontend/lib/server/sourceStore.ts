/**
 * Ephemeral in-memory store for uploaded source documents so formatted preview
 * and in-place export can operate on the original bytes during the session.
 * Mirrors backend/app/source_store.py.
 */

export interface StoredSourceDocument {
  docId: string;
  filename: string;
  format: 'docx' | 'xlsx' | 'pdf' | 'txt' | 'unknown';
  content: Uint8Array;
}

const MAX_ITEMS = 25;

// Persist across hot reloads in dev mode on globalThis.
const globalForStore = globalThis as typeof globalThis & {
  __aigovSourceStore?: Map<string, StoredSourceDocument>;
};

const store =
  globalForStore.__aigovSourceStore ?? new Map<string, StoredSourceDocument>();
globalForStore.__aigovSourceStore = store;

export function storeSourceDocument(
  docId: string,
  filename: string,
  format: StoredSourceDocument['format'],
  content: Uint8Array
): void {
  if (!docId || !content.byteLength) return;
  if (store.has(docId)) {
    store.delete(docId);
  }
  store.set(docId, { docId, filename, format, content });
  while (store.size > MAX_ITEMS) {
    const oldestKey = store.keys().next().value;
    if (oldestKey !== undefined) {
      store.delete(oldestKey);
    } else {
      break;
    }
  }
}

export function getSourceDocument(
  docId?: string | null
): StoredSourceDocument | null {
  if (!docId) return null;
  const entry = store.get(docId);
  if (!entry) return null;
  // Refresh LRU ordering
  store.delete(docId);
  store.set(docId, entry);
  return entry;
}
