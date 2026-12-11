// Publishing rules shared by the browser editor and the server. Keep this module free of
// browser and Node APIs so both sides apply the same limits.

export const noteLimit = 100_000;
export const slugLimit = 64;

export type Visibility = 'public' | 'link';
export type NoteProblem = 'blank' | 'too_long';
export type SlugProblem = 'too_long' | 'bad_char' | 'edge_hyphen';

export function isVisibility(value: unknown): value is Visibility {
  return value === 'public' || value === 'link';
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

// The JSON body of POST /api/publish for a new share. `slug` is the raw field text.
export type CreatePayload = { kind: 'create'; source: string; slug: string; visibility: Visibility };
export type PublishPayload = CreatePayload;
export type PublishRequestBody = PublishPayload & { requestId: string };

// The JSON body of a successful publish.
export type PublishedShare = {
  shareId: string;
  slug: string;
  visibility: Visibility;
  version: number;
  url: string;
  replayed: boolean;
};

// The JSON body of a failed publish.
export type PublishFailure =
  | { code: 'invalid'; fields: { source?: NoteProblem; slug?: SlugProblem } }
  | { code: 'unauthenticated' };
