// A synchronous copy of the newest typing in localStorage, under `slip:unsaved:<draft key>`.
// IndexedDB saves are asynchronous, so a tab closed right after a keystroke can lose it.
// Every save writes this copy first and removes it once IndexedDB holds the same revision,
// so a copy that is still here is always the newest text. Other tabs hear about each write
// through the `storage` event, which keeps open tabs on the same draft.
import type { Draft, DraftKey } from './drafts.ts';

export type Backup = { tab: string; seq: number; draft: Draft };

const prefix = 'slip:unsaved:';
export const tabId = crypto.randomUUID();
let sequence = 0;

export function backupKey(key: DraftKey): string {
  return prefix + key;
}

export function parseBackup(value: string | null): Backup | null {
  if (!value) return null;
  try {
    const entry = JSON.parse(value) as Partial<Backup>;
    const draft = entry.draft;
    if (typeof entry.tab !== 'string' || typeof entry.seq !== 'number' || !draft) return null;
    if (typeof draft.key !== 'string' || typeof draft.source !== 'string' || typeof draft.slug !== 'string') return null;
    if (typeof draft.savedAt !== 'number') return null;
    return entry as Backup;
  } catch {
    return null;
  }
}

export function readBackup(key: DraftKey): Backup | null {
  try {
    return parseBackup(localStorage.getItem(backupKey(key)));
  } catch {
    return null;
  }
}

// Returns this write's sequence number, or null when the copy couldn't be stored.
export function writeBackup(draft: Draft): number | null {
  const seq = ++sequence;
  try {
    localStorage.setItem(backupKey(draft.key), JSON.stringify({ tab: tabId, seq, draft } satisfies Backup));
    return seq;
  } catch {
    return null;
  }
}

// Removes the copy only if this tab wrote it, at or before `upTo`. A newer write, from
// this tab or another, stays until its own save lands.
export function clearBackup(key: DraftKey, upTo = Infinity): void {
  const current = readBackup(key);
  if (!current || current.tab !== tabId || current.seq > upTo) return;
  try {
    localStorage.removeItem(backupKey(key));
  } catch {
    // A copy left behind holds the same text as IndexedDB, so the next load is unchanged.
  }
}
