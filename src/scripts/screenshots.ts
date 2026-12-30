import { allowedTypes, maxBytes, maxPixels, marker, markers, errors, type Attachment } from '../lib/images.ts';
import { remember, cached, digest, previewPath } from './files.ts';
import { readFile, type Draft } from './drafts.ts';
import { element } from './dom.ts';
import type { PublishFailure } from '../lib/rules.ts';

type Pending = NonNullable<Draft['pending']>;
async function check(file: Blob) {
  if (file.size > maxBytes) return errors.size;
  if (!allowedTypes.includes(file.type)) return errors.format;
  try {
    const bitmap = await createImageBitmap(file);
    const pixels = bitmap.width * bitmap.height;
    bitmap.close();
    return pixels > maxPixels ? errors.pixels : '';
  } catch {
    return errors.format;
  }
}

export function screenshots(note: HTMLTextAreaElement, changed: () => void) {
  const picker = element('screenshots', HTMLInputElement);
  const list = element('attachments', HTMLElement);
  const shared = note.form?.dataset.shared === 'true';
  let items: Attachment[] = [];
  let detached: Attachment[] = [];
  const issues = new Map<string, string>();
  const urls = new Map<string, string>();
  const checks = new Set<Promise<void>>();
  const references = () => markers(note.value, element('markdown', HTMLInputElement).checked);
  const sync = () => {
    const refs = references();
    return refs.flatMap((ref) => {
      const item = items.find((i) => i.slot === ref.slot);
      return item ? [{ ...item, alt: ref.alt }] : [];
    });
  };
  const problem = (item: Attachment) => {
    if (items.indexOf(item) >= 8) return errors.count;
    if (references().filter((m) => m.slot === item.slot).length !== 1) return errors.marker;
    if (item.fileId) return issues.get(item.fileId) ?? (!cached(item.fileId) ? errors.missing : '');
    return '';
  };
  function release() {
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
  }
  function paint() {
    list.replaceChildren();
    release();
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'attachment';
      const image = new Image();
      image.alt = list.hasAttribute('data-preview') ? item.alt : '';
      const file = item.fileId ? cached(item.fileId) : null;
      if (file && allowedTypes.includes(file.type) && !issues.has(item.fileId!)) {
        image.src = URL.createObjectURL(file);
        urls.set(item.fileId!, image.src);
      } else if (item.imageId) {
        const slug = element('slug', HTMLInputElement).value;
        image.src = shared ? `/share/${slug}/v/${list.dataset.version}/images/${item.imageId}`
          : previewPath(slug, Number(list.dataset.version), item.imageId);
      }
      const label = document.createElement('label');
      label.textContent = 'Alt text';
      const field = document.createElement('input');
      field.className = 'field';
      field.value = item.alt;
      label.append(field);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'link-button';
      remove.textContent = 'Remove';
      const error = document.createElement('p');
      error.className = 'error';
      error.setAttribute('role', 'alert');
      error.textContent = problem(item);
      row.dataset.slot = String(item.slot);
      label.hidden = remove.hidden = shared;
      row.append(image, label, remove, error);
      if (item.fileId && problem(item) === errors.missing) {
        const replace = document.createElement('input');
        replace.type = 'file';
        replace.accept = picker.accept;
        replace.setAttribute('aria-label', 'Reselect screenshot');
        replace.onchange = () => {
          const next = replace.files?.[0];
          if (!next) return;
          const local = newItem(next, item.slot, item.alt);
          items = items.map((i) => (i === item ? local : i));
          paint();
          changed();
        };
        row.append(replace);
      }
      field.addEventListener('input', () => {
        const ref = references().find((r) => r.slot === item.slot);
        if (!ref) return;
        const scroll = note.scrollTop;
        item.alt = field.value;
        note.setRangeText(marker(item), ref.position, ref.ending, 'preserve');
        note.scrollTop = scroll;
        changed();
      });
      remove.onclick = () => {
        for (const ref of references()
          .filter((r) => r.slot === item.slot)
          .reverse())
          note.setRangeText('', ref.position, ref.ending, 'preserve');
        items = items.filter((i) => i !== item);
        paint();
        changed();
        note.focus({ preventScroll: true });
      };
      list.append(row);
    }
  }
  function refresh() {
    for (const item of items) {
      const row = list.querySelector<HTMLElement>('[data-slot="' + item.slot + '"]');
      if (!row) continue;
      row.querySelector('p')!.textContent = problem(item);
      const input = row.querySelector('input')!;
      if (input !== document.activeElement) input.value = item.alt;
    }
  }
  function newItem(file: File, slot: number, alt = ''): Attachment {
    const fileId = crypto.randomUUID();
    const item = { slot, alt, fileId, digest: '' };
    remember(fileId, file);
    const task = Promise.all([digest(file), check(file)])
      .then(([hash, error]) => {
        item.digest = hash;
        if (error) issues.set(fileId, error);
        refresh();
        changed();
      })
      .catch(() => {
        issues.set(fileId, errors.missing);
        refresh();
      })
      .finally(() => checks.delete(task));
    checks.add(task);
    return item;
  }
  function reconcile() {
    const refs = references();
    const before = items;
    // Only a complete marker brings a detached image back. Keep a broken
    // active marker visible for correction, matching slot 1 separately from 10.
    const slots = new Set(Array.from(note.value.matchAll(/slip:(\d+)/g), (m) => m[1]));
    const known = [...before, ...detached];
    items = known.filter((item, index) => {
      const ref = refs.find((r) => r.slot === item.slot);
      if (ref) item.alt = ref.alt;
      return ref || (index < before.length && slots.has(String(item.slot)));
    });
    detached = known.filter((item) => !items.includes(item));
    return items.length !== before.length || items.some((item, i) => item !== before[i]);
  }
  function nextSlot(used: Set<number>) {
    let slot = 1;
    while (used.has(slot)) slot++;
    used.add(slot);
    return slot;
  }
  function insert(files: File[], text = '') {
    if (!files.length || note.readOnly || shared) return;
    const used = new Set([...items, ...detached, ...references(), ...markers(text)].map((m) => m.slot));
    for (const file of files) {
      const item = newItem(file, nextSlot(used));
      items.push(item);
      text += marker(item);
    }
    note.setRangeText(text, note.selectionStart, note.selectionEnd, 'end');
    reconcile();
    paint();
    changed();
    note.focus({ preventScroll: true });
  }
  picker.addEventListener('change', () => {
    insert([...(picker.files ?? [])]);
    picker.value = '';
  });
  note.addEventListener('paste', (event) => {
    const data = event.clipboardData;
    if (!data || note.readOnly) return;
    const files = [...data.files].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    event.preventDefault();
    insert(files, data.getData('text/plain'));
  });
  note.addEventListener('input', () => {
    if (!items.length && !detached.length) return;
    if (reconcile()) paint();
    else refresh();
  });
  window.addEventListener('pagehide', release);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) paint();
  });
  return {
    current: () => ({
      images: items.map((i) => ({ ...i })),
      detached: detached.map((i) => ({ ...i })),
    }),
    payload: sync,
    preview({ images, source, format }: Pending['payload']) {
      if (!images?.length || images.some(i => i.fileId && !cached(i.fileId))) return;
      const refs = markers(source, format === 'markdown');
      if (refs.length !== images.length || refs.some((ref, index) => ref.slot !== images[index].slot)) return;
      if (refs.some((ref, i) => source.slice(refs[i - 1]?.ending ?? 0, ref.position).trim())
        || source.slice(refs.at(-1)!.ending).trim()) return;
      items = images;
      list.dataset.preview = '';
      list.inert = false;
      paint();
    },
    async load(draft: Draft, mode: 'open' | 'replace') {
      const saved = (draft.images ?? []).map((i) => ({ ...i }));
      const cut = (draft.detached ?? []).map((i) => ({ ...i }));
      const recovered = [...saved, ...cut];
      if (mode === 'open' && (items.length || detached.length)) {
        // The recovered source now precedes the early input. Renumber only
        // colliding slots in that input, keeping live file checks on their items.
        const reserved = new Set([...recovered, ...markers(draft.source)].map((i) => i.slot));
        const early = [...items, ...detached];
        const refs = markers(note.value);
        const used = new Set([...reserved, ...early.map((i) => i.slot), ...refs.map((r) => r.slot)]);
        const moved = new Map<number, number>();
        for (const item of early) {
          if (!reserved.has(item.slot)) continue;
          const slot = nextSlot(used);
          moved.set(item.slot, slot);
          item.slot = slot;
        }
        for (const ref of refs.reverse()) {
          const slot = moved.get(ref.slot);
          if (slot && ref.position >= draft.source.length)
            note.setRangeText(String(slot), ref.ending - 1 - String(ref.slot).length, ref.ending - 1, 'preserve');
        }
        items = [...saved, ...items];
        detached = [...cut, ...detached];
      } else {
        items = saved;
        detached = cut;
      }
      reconcile();
      list.dataset.version = String(draft.base);
      await Promise.all(
        recovered.map(async (i) => {
          if (!i.fileId) return;
          const file = await readFile(i.fileId);
          if (!file) return;
          const hash = await digest(file);
          if (i.digest && i.digest !== hash) {
            issues.set(i.fileId, errors.missing);
            return;
          }
          i.digest = hash;
          const issue = await check(file);
          if (issue) issues.set(i.fileId, issue);
        }),
      );
      paint();
    },
    async valid() {
      await Promise.all(checks);
      refresh();
      return !items.some((i) => problem(i));
    },
    async stage(pending: Pending, slots?: number[]): Promise<PublishFailure | null> {
      const { payload, requestId, expectedAccount } = pending;
      for (const item of payload.images ?? []) {
        if (!item.fileId || (slots && !slots.includes(item.slot))) continue;
        const file = await readFile(item.fileId);
        if (!file || (await digest(file)) !== item.digest) throw Error('Missing local file');
        const data = new FormData();
        data.set('file', file, 'screenshot');
        data.set('fileId', item.fileId);
        data.set('requestId', requestId);
        data.set('digest', item.digest);
        data.set('expectedAccount', expectedAccount!);
        if (payload.kind === 'edit') {
          data.set('shareId', payload.shareId);
          data.set('base', String(payload.base));
        }
        const response = await fetch('/api/shares/uploads', { method: 'POST', body: data });
        if (!response.ok) {
          const result = await response.json();
          const error = list.querySelector('[data-slot="' + item.slot + '"] p');
          if (error) error.textContent = errors[result.code as keyof typeof errors] ?? errors.retry;
          if (response.status === 422) return { code: 'invalid', fields: { images: 'invalid' } };
          if (['account_changed', 'unauthenticated', 'conflict', 'not_found'].includes(result.code)) return result;
          throw Error('Retry upload');
        }
      }
      return null;
    },
  };
}
