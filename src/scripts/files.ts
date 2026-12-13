export function previewPath(slug: string, version: number, imageId: string) {
  return `/my-shares/${slug}/v/${version}/images/${imageId}`;
}

export const digest = async (file: Blob) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');

// All Blob writes share a transaction with their first metadata record.
// Keep the local bytes available to an uncertain publish even if the author removes its marker.
const files = new Map<string, Blob>();
const unsaved = new Set<string>();
export function remember(fileId: string, file: Blob) {
  files.set(fileId, file);
  unsaved.add(fileId);
}
export function cached(fileId: string) {
  return files.get(fileId);
}
export function freshFiles() {
  return unsaved.size > 0;
}
export function persistFiles(store: IDBObjectStore) {
  for (const fileId of unsaved) {
    store.put({ key: 'file:' + fileId, file: files.get(fileId) });
    store.transaction.addEventListener('complete', () => unsaved.delete(fileId), { once: true });
  }
}
export async function localFile(fileId: string, open: () => Promise<IDBDatabase>) {
  if (files.has(fileId)) return files.get(fileId);
  const db = await open();
  return new Promise<Blob | undefined>((resolve, reject) => {
    const request = db
      .transaction('drafts')
      .objectStore('drafts')
      .get('file:' + fileId);
    request.onsuccess = () => {
      const file = request.result?.file;
      if (file instanceof Blob) files.set(fileId, file);
      resolve(file);
    };
    request.onerror = () => reject(request.error);
  });
}
