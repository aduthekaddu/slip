import type { Attachment } from './images.ts';
// Publishing rules shared by the browser editor and the server. Keep this module free of
// browser and Node APIs so both sides apply the same limits.

export const noteLimit = 100_000;
export const slugLimit = 64;

export type Format = 'plain' | 'markdown';
export type Visibility = 'public' | 'link' | 'private';
export type NoteProblem = 'blank' | 'too_long';
export type SlugProblem = 'too_long' | 'bad_char' | 'edge_hyphen';

export function isVisibility(value: unknown): value is Visibility {
  return value === 'public' || value === 'link' || value === 'private';
}

// Length is measured in UTF-16 code units, the unit JavaScript strings use.
export function noteProblem(source: string): NoteProblem | null {
  if (source.trim() === '') return 'blank';
  if (source.length > noteLimit) return 'too_long';
  return null;
}

// An empty field asks for a generated slug. Otherwise only ASCII A-Z are lowercased;
// every other character is checked exactly as typed, with no trimming.
export type SlugField = { ok: true; slug: string | null } | { ok: false; problem: SlugProblem };

export function readSlugField(raw: string): SlugField {
  if (raw === '') return { ok: true, slug: null };
  const slug = raw.replace(/[A-Z]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) + 32));
  if (slug.length > slugLimit) return { ok: false, problem: 'too_long' };
  if (!/^[a-z0-9-]+$/.test(slug)) return { ok: false, problem: 'bad_char' };
  if (slug.startsWith('-') || slug.endsWith('-')) return { ok: false, problem: 'edge_hyphen' };
  return { ok: true, slug };
}

// A cleaned-up short URL the editor can offer for a field that cannot work as typed, or ''
// when nothing usable is left. Accents fold to plain letters and runs of anything else
// become one hyphen. The editor only suggests it; the field keeps what was typed.
export function suggestSlug(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, slugLimit)
    .replace(/^-+|-+$/g, '');
}

// The JSON body of POST /api/publish. `slug` is the raw field text. An edit names the
// share it changes and the version its text is based on.
export type CreatePayload = {
  kind: 'create';
  images?: Attachment[];
  format?: Format;
  source: string;
  slug: string;
  visibility: Visibility;
};
export type EditPayload = {
  publicRevision?: number;
  kind: 'edit';
  images?: Attachment[];
  format?: Format;
  shareId: string;
  base: number;
  source: string;
};
export type PublishPayload = CreatePayload | EditPayload;
export type RestoreRequest = {
  kind: 'restore';
  requestId: string;
  shareId: string;
  base: number;
  fromVersion: number;
  expectedAccount: string;
};
export type PublishRequestBody = PublishPayload & { requestId: string; expectedAccount?: string };

export function samePayload(a: PublishPayload, b: PublishPayload): boolean {
  if (JSON.stringify(a.images ?? []) !== JSON.stringify(b.images ?? [])) return false;
  if ((a.format ?? 'plain') !== (b.format ?? 'plain')) return false;
  if (a.kind === 'create' && b.kind === 'create') {
    return a.source === b.source && a.slug === b.slug && a.visibility === b.visibility;
  }
  if (a.kind === 'edit' && b.kind === 'edit') {
    return a.source === b.source && a.shareId === b.shareId && a.base === b.base;
  }
  return false;
}

// The JSON body of a successful publish.
export type PublishSuccess = {
  shareId: string;
  slug: string;
  visibility: Visibility;
  version: number;
  url: string | null;
  replayed: boolean;
};

export type PublishedShare = PublishSuccess & { url: string };

// The JSON body of a failed publish.
export type PublishFailure =
  | {
      code: 'invalid';
      fields: {
        images?: 'invalid';
        format?: 'unknown';
        fromVersion?: 'earlier';
        source?: NoteProblem;
        slug?: SlugProblem;
      };
    }
  | { code: 'unauthenticated' | 'account_changed' | 'refresh_required' }
  | { code: 'not_found' | 'keep_images' }
  | { code: 'slug_taken' }
  | { code: 'conflict'; current: number }
  | { code: 'request_reused' }
  | { code: 'upload_required'; slots: number[] }
  | { code: 'rate_limited'; unconfirmed?: boolean };
