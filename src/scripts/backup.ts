// A synchronous copy of the newest typing in localStorage, under `slip:unsaved:<draft key>`.
// IndexedDB saves are asynchronous, so a tab closed right after a keystroke can lose it.
// Every save writes this copy first and removes it once IndexedDB holds the same revision,
// so a copy that is still here is always the newest text. Other tabs hear about each write
// through the `storage` event, which keeps open tabs on the same draft. `seen` is the
// fingerprint of the draft the writing tab last shared with other tabs, so a receiving tab
// can tell whether the write builds on its own latest text or happened alongside it.
import type { Draft, DraftKey } from './drafts.ts';

export type Backup = { localOnly?: boolean; tab: string; seq: number; seen?: string; draft: Draft };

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
    if (entry.seen !== undefined && typeof entry.seen !== 'string') return null;
    if (typeof draft.key !== 'string' || typeof draft.source !== 'string' || typeof draft.slug !== 'string')
      return null;
    if (typeof draft.savedAt !== 'number') return null;
    if (draft.format === undefined) draft.format = 'plain';
    if (draft.format !== 'plain' && draft.format !== 'markdown') return null;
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
export function writeBackup(draft: Draft, seen: string, localOnly = false): number | null {
  const seq = ++sequence;
  try {
    localStorage.setItem(
      backupKey(draft.key),
      JSON.stringify({ tab: tabId, seq, seen, draft, localOnly } satisfies Backup),
    );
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

// A short fingerprint of what a tab shows, so tabs can compare drafts without sending the
// text twice. 53-bit cyrb53: collisions are far rarer than two people typing in two tabs.
export function fingerprint(parts: readonly string[]): string {
  const text = parts.join('\u0000');
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
