import type { Attachment } from '../lib/images.ts';
import { digest, localFile, persistFiles, previewPath } from './files.ts';
// Drafts live in IndexedDB: database `slip`, store `drafts`, one record per draft slot.
import {
  samePayload,
  type Format,
  type RestoreRequest,
  type PublishPayload,
  type PublishSuccess,
  type Visibility,
} from '../lib/rules.ts';

export type DraftKey = 'new' | `new:${string}` | `share:${string}` | `shared:${string}`;

export type Draft = {
  key: DraftKey;
  images?: Attachment[];
  detached?: Attachment[];
  source: string;
  format?: Format;
  slug: string; // raw Short URL field text, used only by 'new'
  visibility: Visibility; // used only by 'new'
  base: number | null; // the version this text is based on; null for 'new'
  pending: {
    live?: boolean;
    phase?: 'uploading' | 'confirming';
    requestId: string;
    payload: PublishPayload;
    expectedAccount?: string;
  } | null;
  autosave?: boolean;
  validated?: boolean;
  savedAt: number;
};

// The starter editor kept its one draft as plain text under this localStorage key.
const starterKey = 'slip:new-draft';
const store = 'drafts';

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('slip', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store, { keyPath: 'key' });
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('The draft database is blocked by another tab.'));
  }).catch((error: unknown) => {
    opening = null;
    throw error;
  });
  return opening;
}

export const readFile = (id: string) => localFile(id, open);

function pruneFiles(store: IDBObjectStore) {
  const retained = new Set<string>();
  const files: string[] = [];
  const keep = (draft: Draft) => {
    for (const image of [
      ...(draft.images ?? []),
      ...(draft.detached ?? []),
      ...(draft.pending?.payload?.images ?? []),
    ])
      if (image.fileId) retained.add('file:' + image.fileId);
  };
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key?.startsWith('slip:unsaved:')) keep(JSON.parse(localStorage.getItem(key)!).draft);
    }
  } catch {
    return;
  }
  const cursor = store.openCursor();
  cursor.onsuccess = () => {
    const entry = cursor.result;
    if (entry) {
      if (String(entry.key).startsWith('file:')) files.push(String(entry.key));
      else keep(entry.value);
      entry.continue();
    } else for (const key of files) if (!retained.has(key)) store.delete(key);
  };
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error('The draft write was aborted.'));
  });
}

function readStarterDraft(): string | null {
  try {
    return localStorage.getItem(starterKey);
  } catch {
    return null;
  }
}

export function newDraft(source: string, slug: string, visibility: Visibility): Draft {
  return { key: 'new', format: 'plain', source, slug, visibility, base: null, pending: null, savedAt: Date.now() };
}

// Reads the new-note draft. On first use, imports the starter's localStorage draft and
// removes the old copy only after the IndexedDB write commits.
export async function loadNewDraft(): Promise<Draft | null> {
  const db = await open();
  const transaction = db.transaction(store, 'readwrite');
  const done = committed(transaction);
  const drafts = transaction.objectStore(store);
  let draft = (await result(drafts.get('new'))) as Draft | undefined;
  const starter = draft ? null : readStarterDraft();
  if (starter !== null) {
    draft = newDraft(starter, '', 'link');
    drafts.put(draft);
  }
  await done;
  if (starter !== null) {
    try {
      localStorage.removeItem(starterKey);
    } catch {
      // The import committed; a stale starter copy is ignored once 'new' exists.
    }
  }
  return draft ?? null;
}

// With `onlyIfNewer`, a copy recovered from another tab never replaces a save that tab
// has made since, judged by each draft's own savedAt.
export async function saveDraft(draft: Draft, onlyIfNewer = false): Promise<void> {
  const db = await open();
  const transaction = db.transaction(store, 'readwrite');
  const done = committed(transaction);
  const drafts = transaction.objectStore(store);
  const current = onlyIfNewer ? ((await result(drafts.get(draft.key))) as Draft | undefined) : undefined;
  if (!current || current.savedAt <= draft.savedAt) {
    persistFiles(drafts);
    drafts.put(draft);
  }
  await done;
}

export async function loadDraft(key: DraftKey): Promise<Draft | null> {
  const db = await open();
  const request = db.transaction(store).objectStore(store).get(key);
  return (await result(request)) ?? null;
}

// Source already captures placement. Drafts can list files in insertion order.
function bySlot(images: Attachment[] = []) {
  return JSON.stringify(images.toSorted((a, b) => a.slot - b.slot));
}

// Acknowledge only this request, never another tab's pending work. With no
// unsent changes the next visit reads the latest server version.
export async function settlePublish(
  key: DraftKey,
  request: NonNullable<Draft['pending']>,
  share: PublishSuccess,
  copies = new Map<string, { file: Blob; digest: string }>(),
): Promise<void> {
  const db = await open();
  const transaction = db.transaction(store, 'readwrite');
  const done = committed(transaction);
  const drafts = transaction.objectStore(store);
  const current = (await result(drafts.get(key))) as Draft | undefined;
  if (
    current?.pending?.requestId === request.requestId &&
    current.pending.expectedAccount === request.expectedAccount &&
    samePayload(current.pending.payload, request.payload)
  ) {
    const { payload } = current.pending;
    const unchanged =
      bySlot(current.images) === bySlot(payload.images) &&
      (current.format ?? 'plain') === (payload.format ?? 'plain') &&
      current.source === payload.source &&
      (payload.kind === 'edit'
        ? current.base === payload.base
        : current.slug === payload.slug && current.visibility === payload.visibility);
    if (unchanged) drafts.delete(key);
    else if (request.live && payload.kind === 'create') {
      const destination: DraftKey = `share:${share.shareId}`;
      const edit = (await result(drafts.get(destination))) as Draft | undefined;
      const recovered = { ...current, pending: null, autosave: false };
      // The responding tab may already have saved its own continuation.
      if (!edit) {
        drafts.put({ ...recovered, key: destination, base: share.version });
        drafts.delete(key);
      } else if (edit.base === share.version && edit.source === current.source &&
        edit.format === current.format && bySlot(edit.images) === bySlot(current.images) &&
        bySlot(edit.detached) === bySlot(current.detached)) {
        drafts.delete(key);
      } else {
        // Keep both drafts. The original remains available at /?draft=<slug>.
        drafts.put(recovered);
      }
    } else {
      if (payload.kind === 'edit' && current.base === payload.base) {
        const published = new Set(payload.images?.map((item) => item.imageId));
        const omitted = [...(current.images ?? []), ...(current.detached ?? [])].flatMap((item) =>
          item.imageId && !published.has(item.imageId) ? [item.imageId] : [],
        );
        const missing = omitted.filter((id) => !copies.has(id));
        if (missing.length) {
          // Network reads outlive an IndexedDB transaction. Leave the pending
          // snapshot intact and check it again after fetching the old previews.
          await done;
          for (const id of missing) {
            const response = await fetch(previewPath(current.slug, payload.base, id));
            if (!response.ok) throw Error('Could not recover the earlier screenshot');
            const file = await response.blob();
            copies.set(id, { file, digest: await digest(file) });
          }
          return settlePublish(key, request, share, copies);
        }
        const rebase = (item: Attachment): Attachment => {
          const copy = item.imageId && copies.get(item.imageId);
          if (!copy) return item;
          const fileId = crypto.randomUUID();
          drafts.put({ key: 'file:' + fileId, file: copy.file });
          return { slot: item.slot, alt: item.alt, fileId, digest: copy.digest };
        };
        current.images = current.images?.map(rebase);
        current.detached = current.detached?.map(rebase);
        current.base = share.version;
      }
      drafts.put({ ...current, pending: null });
    }
    pruneFiles(drafts);
  }
  await done;
}

// Restores use their own slot so previewing history never settles or rebases an editor.

export async function restoreSlot(owner: string, share: string, action?: RestoreRequest | string) {
  const key = 'restore:' + owner + ':' + share;
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  const done = committed(tx);
  const drafts = tx.objectStore(store);
  const current = (await result(drafts.get(key))) as { request: RestoreRequest } | undefined;
  let pending = current?.request;
  if (typeof action === 'string' && pending?.requestId === action) {
    drafts.delete(key);
    pending = undefined;
  } else if (typeof action === 'object' && !pending) {
    drafts.put({ key, request: action });
    pending = action;
  }
  await done;
  return pending;
}
