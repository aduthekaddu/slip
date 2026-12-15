import { screenshots } from './screenshots.ts';
import { freshFiles } from './files.ts';
import {
  noteLimit,
  noteProblem,
  readSlugField,
  samePayload,
  suggestSlug,
  type PublishPayload,
  type PublishFailure,
  type PublishSuccess,
  type Format,
  type SlugProblem,
  type Visibility,
} from '../lib/rules.ts';
import { backupKey, clearBackup, fingerprint, parseBackup, readBackup, tabId, writeBackup } from './backup.ts';
import type { Backup } from './backup.ts';
import { copyText } from './clipboard.ts';
import { element } from './dom.ts';
import { loadNewDraft, loadDraft, newDraft, saveDraft, settlePublish, type Draft } from './drafts.ts';
import { isSubmitShortcut } from './keys.ts';
import { looksLikeEmail, sendSignInLink } from './sign-in.ts';

const form = element('ticket', HTMLFormElement);
let shareId = form.dataset.share;
const shared = form.dataset.shared === 'true';
const autosave = document.querySelector<HTMLInputElement>('#autosave');
const liveSettings = document.querySelector<HTMLElement>('.live-settings');
const direct = !!autosave?.checked;
const copyPublic = document.querySelector<HTMLButtonElement>('#copy-public');
const submitLabel = element('submit-label', HTMLElement);
let liveTimer: number | undefined;
let confirmed: PublishPayload | undefined;
const note = element('note', HTMLTextAreaElement);
const status = element('status', HTMLElement);
const noteError = element('note-error', HTMLElement);
const copyButton = element('copy-text', HTMLButtonElement);
const settingsToggle = element('settings-toggle', HTMLButtonElement);
const settings = element('link-settings', HTMLElement);
const accessLabel = element('access-label', HTMLElement);
const accessDesc = element('access-desc', HTMLElement);
const radios = form.querySelectorAll<HTMLInputElement>('input[name="visibility"]');
const markdown = element('markdown', HTMLInputElement);
const format = (): Format => (markdown.checked ? 'markdown' : 'plain');
const slug = element('slug', HTMLInputElement);
const slugHint = element('slug-hint', HTMLElement);
const slugFix = element('slug-fix', HTMLButtonElement);
const count = element('count', HTMLElement);
const publishButton = element('publish', HTMLButtonElement);
const publishCell = element('publish-cell', HTMLElement);
const signinPanel = element('signin-panel', HTMLElement);
const signinForm = element('signin-form', HTMLFormElement);
const email = element('email', HTMLInputElement);
const sentPanel = element('sent-panel', HTMLElement);
const sent = element('sent', HTMLElement);
const sentAddress = element('sent-address', HTMLElement);
const sendButton = element('send-link', HTMLButtonElement);
const issued = element('issued', HTMLElement);
const url = element('issued-url', HTMLInputElement);
const copyLink = element('copy-link', HTMLButtonElement);
const openLink = element('open-link', HTMLAnchorElement);
const alertBox = element('alert', HTMLElement);
const announcer = element('announce', HTMLElement);
const publishedHint = element('published-hint', HTMLElement);
const signinNotice = document.getElementById('signin-notice');

const noteMessages = {
  blank: 'Write something before you publish.',
  too_long: 'This note is too long. Keep it to 100,000 characters.',
};
const slugMessages = {
  too_long: 'Use 64 characters or fewer.',
  bad_char: 'Use only letters, digits, and hyphens.',
  edge_hyphen: 'Start and end with a letter or digit.',
  slug_taken: 'This short URL is taken. Choose another.',
};

let quickSlug = shareId ? '' : slug.value;
const draftAddress = document.getElementById('draft-address');
let draft = newDraft('', quickSlug, visibility());
if (quickSlug) draft.key = `new:${quickSlug}`;
const photos = screenshots(note, () => {
  updateCount();
  scheduleLive();
  lastInput = Date.now();
  void save().catch(() => {});
});
let ready = false;
let saveTimer: number | undefined;
let checkpointTimer: number | undefined;
let saving: Promise<void> = Promise.resolve();
let revision = 0;
let publishing = false;
let lastInput = 0;
let slugTimer: number | undefined;
let remote: Backup | null = null;
// Fingerprint of the draft this tab last shared with other tabs: what it loaded or adopted.
let base = '';
let adoptTimer: number | undefined;

function showStatus(text: string, tone: 'busy' | 'ok' | 'error'): void {
  if (status.dataset.tone === tone && status.textContent === text) return;
  status.textContent = text;
  status.dataset.tone = tone;
}

function showSettings(open: boolean): void {
  settings.hidden = !open;
  settingsToggle.setAttribute('aria-expanded', String(open));
  markSettings();
}

// A dot on the closed Link settings button says the short URL needs a look.
function markSettings(): void {
  if (settings.hidden && slugHint.dataset.tone === 'error') settingsToggle.dataset.problem = 'true';
  else delete settingsToggle.dataset.problem;
}

settingsToggle.addEventListener('click', () => showSettings(settings.hidden));
form.addEventListener('keydown', (event) => {
  if (settings.hidden || event.key !== 'Escape' || event.isComposing) return;
  event.preventDefault();
  showSettings(false);
  settingsToggle.focus();
});

function visibility(): Visibility {
  if (form.querySelector('input[value="private"]:checked')) return 'private';
  return form.querySelector('input[value="public"]:checked') ? 'public' : 'link';
}

function setVisibility(value: Visibility): void {
  for (const radio of radios) radio.checked = radio.value === value;
  accessLabel.textContent =
    (value === 'private' ? 'Private' : value === 'public' ? 'Public' : 'Link-only') +
    (markdown.checked ? ' · Markdown' : '');
  accessDesc.textContent =
    value === 'private'
      ? 'Only you and people you invite in My shares can read this note.'
      : value === 'public'
        ? 'Anyone with the short URL can read this note.'
        : 'Only the separate random link lets others read this note.';
}

function publicEditor() {
  if (!autosave || visibility() !== 'public') return false;
  return !!shareId || ((direct || !!draft.pending?.live) && slug.value === quickSlug);
}

function canAutosave() {
  if (!publicEditor() || !autosave?.checked) return false;
  if (shared) return true;
  const { images, detached } = photos.current();
  return !detached.length && !images.some(i => i.fileId)
    && JSON.stringify(photos.payload()) === JSON.stringify(confirmed?.images ?? []);
}

function updateLiveSettings() {
  if (!autosave || !liveSettings) return;
  liveSettings.hidden = !publicEditor();
  if (!draft.pending) submitLabel.textContent = shared || canAutosave() ? 'Save now' : 'Publish';
  element('live-warning', HTMLElement).textContent = !autosave.checked
    ? 'Autosave is off. Save your changes manually.'
    : !canAutosave() ? 'Publish to save screenshot changes.'
    : 'Anything you enter here is saved to this public link.';
}

function localStatus() {
  if (liveTimer !== undefined || (publishing && draft.pending?.live)) {
    showStatus('Saved on this device · Saving…', 'busy');
  } else if (draft.pending?.live) {
    showStatus('Not confirmed. Retry to check this save.', 'error');
  } else if (confirmed && samePayload(confirmed, payload())) {
    showStatus('Live · Saved', 'ok');
  } else if (publicEditor() && (note.value || confirmed)) {
    showStatus('Saved on this device · Not live', 'ok');
  } else showStatus('Saved on this device', 'ok');
}

function cancelLive() {
  window.clearTimeout(liveTimer);
  liveTimer = undefined;
}

function scheduleLive() {
  cancelLive();
  updateLiveSettings();
  if (!ready || publishing || publishCell.hidden || draft.pending || !canAutosave() || noteProblem(note.value)) return;
  if (shareId && draft.base !== Number(form.dataset.base)) return;
  if (confirmed && samePayload(confirmed, payload())) return;
  liveTimer = window.setTimeout(() => {
    liveTimer = undefined;
    if (canAutosave()) void publish(true);
  }, 900);
}

function payload(): PublishPayload {
  if (shareId && draft.base !== null)
    return {
      kind: 'edit',
      publicRevision: publicEditor() ? Number(form.dataset.revision) : undefined,
      images: photos.payload(),
      shareId,
      base: draft.base,
      source: note.value,
      format: format(),
    };
  return {
    kind: 'create',
    images: photos.payload(),
    source: note.value,
    format: format(),
    slug: slug.value,
    visibility: visibility(),
  };
}

// Mark even immediate saves busy synchronously. An older completion must never
// report "Saved" while a newer change is debouncing or waiting for IndexedDB.
function save(checkpoint = false): Promise<void> {
  window.clearTimeout(checkpointTimer);
  checkpointTimer = undefined;
  if (!checkpoint) {
    window.clearTimeout(saveTimer);
    saveTimer = undefined;
  }
  if (!ready) return saving;
  const writing = ++revision;
  if (status.dataset.tone !== 'error') showStatus('Saving…', 'busy');
  draft = {
    ...draft,
    ...photos.current(),
    autosave: autosave?.checked,
    source: note.value,
    format: format(),
    slug: slug.value,
    visibility: visibility(),
    savedAt: Date.now(),
  };
  const snapshot = draft;
  const deferred = freshFiles();
  // Preserve text synchronously even if the Blob transaction fails. Other tabs
  // only adopt file references after the matching bytes have committed.
  const copy = writeBackup(snapshot, base, deferred);
  saving = saving
    .catch(() => {})
    .then(() => saveDraft(snapshot))
    .then(
      () => {
        if (writing !== revision) return;
        const saved = deferred ? writeBackup(snapshot, base) : copy;
        if (saved !== null) clearBackup(snapshot.key, saved);
        if (!checkpoint) localStatus();
      },
      (error: unknown) => {
        if (writing === revision)
          showStatus('Couldn’t save on this device. Copy your text before you leave.', 'error');
        throw error;
      },
    );
  return saving;
}

// The newest typing, written synchronously so a tab closed right now keeps it.
function backUp(): void {
  if (!ready) return;
  writeBackup(
    {
      ...draft,
      ...photos.current(),
      autosave: autosave?.checked,
      source: note.value,
      format: format(),
      slug: slug.value,
      visibility: visibility(),
      savedAt: Date.now(),
    },
    base,
    freshFiles(),
  );
}

function scheduleSave(): void {
  if (!ready) return;
  lastInput = Date.now();
  scheduleLive();
  backUp();
  revision++;
  window.clearTimeout(saveTimer);
  if (status.dataset.tone !== 'error') showStatus('Saving…', 'busy');
  // Don't postpone persistence indefinitely while someone types. Only the
  // trailing save announces success, so a long paragraph gets one announcement.
  checkpointTimer ??= window.setTimeout(() => void save(true).catch(() => {}), 1500);
  saveTimer = window.setTimeout(() => void save().catch(() => {}), 250);
}

// Shows the short URL's problem, or its final address when it works. `reveal` opens Link
// settings; checks made while typing never do, so Escape and focus stay where they are.
function setSlugError(problem: SlugProblem | 'slug_taken' | null, reveal = true): void {
  window.clearTimeout(slugTimer);
  slugTimer = undefined;
  if (problem && reveal) showSettings(true);
  const field = readSlugField(slug.value);
  if (draftAddress) {
    draftAddress.textContent = field.ok && field.slug && !problem ? '· /share/' + field.slug + ' if available' : '';
  }
  const fix = problem && problem !== 'slug_taken' ? suggestSlug(slug.value) : '';
  slugHint.textContent = problem
    ? slugMessages[problem]
    : field.ok && field.slug
      ? `Your short URL: /share/${field.slug}`
      : '';
  slugHint.dataset.tone = problem ? 'error' : '';
  slug.setAttribute('aria-invalid', String(!!problem));
  slugFix.hidden = !fix;
  slugFix.textContent = fix ? `Use ${fix}` : '';
  slugFix.dataset.slug = fix;
  markSettings();
}

// Check the short URL while typing. A working value updates at once; a problem waits for
// a short pause so it doesn't flash red mid-word.
function checkSlugSoon(): void {
  const field = readSlugField(slug.value);
  if (field.ok) {
    setSlugError(null, false);
    return;
  }
  if (slugHint.dataset.tone === 'error') {
    setSlugError(field.problem, false);
    return;
  }
  window.clearTimeout(slugTimer);
  slugTimer = window.setTimeout(() => {
    const later = readSlugField(slug.value);
    setSlugError(later.ok ? null : later.problem, false);
  }, 450);
}

slugFix.addEventListener('click', () => {
  const fix = slugFix.dataset.slug;
  if (!fix) return;
  slug.value = fix;
  setSlugError(null, false);
  slug.focus();
  scheduleSave();
});

// The counter appears near the limit, in the row beside Publish, so it never moves the editor.
function updateCount(): void {
  const length = note.value.length;
  if (length < noteLimit * 0.9) {
    count.hidden = true;
    count.textContent = '';
    return;
  }
  const left = noteLimit - length;
  const amount = Math.abs(left).toLocaleString('en');
  const unit = Math.abs(left) === 1 ? 'character' : 'characters';
  count.textContent = left >= 0 ? `${amount} ${unit} left` : `${amount} ${unit} over`;
  count.dataset.tone = left >= 0 ? 'warn' : 'error';
  count.hidden = false;
}

function validate(focus: boolean): boolean {
  const problem = noteProblem(note.value);
  const field = readSlugField(slug.value);
  noteError.textContent = problem ? noteMessages[problem] : '';
  note.setAttribute('aria-invalid', String(!!problem));
  setSlugError(field.ok ? null : field.problem);
  if (focus && problem) note.focus();
  else if (focus && !field.ok) slug.focus();
  return !problem && field.ok;
}

function showStep(step: 'publish' | 'signin' | 'sent'): void {
  publishCell.hidden = step !== 'publish';
  signinPanel.hidden = step !== 'signin';
  sentPanel.hidden = step !== 'sent';
}

function askToSignIn(): void {
  cancelLive();
  form.dataset.signedIn = 'false';
  showSettings(false);
  showStep('signin');
  email.focus();
}

document.getElementById('account-signin')?.addEventListener('click', askToSignIn);
element('cancel-signin', HTMLButtonElement).addEventListener('click', () => {
  showStep('publish');
  scheduleLive();
  note.focus();
});

signinForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (sendButton.disabled) return;
  const address = email.value.trim();
  if (!looksLikeEmail(address)) {
    alertBox.textContent = 'Enter the email address to send the link to.';
    email.setAttribute('aria-invalid', 'true');
    email.focus();
    return;
  }
  email.removeAttribute('aria-invalid');
  alertBox.textContent = '';
  sendButton.disabled = true;
  try {
    await save();
    const result = await sendSignInLink(address, quickSlug ? '/share/' + quickSlug : location.pathname);
    if (!result.ok) {
      alertBox.textContent = result.message;
      return;
    }
    sentAddress.textContent = address;
    showStep('sent');
    sent.focus();
  } catch {
    // Keep the editor open with the save error instead of risking an unsaved draft.
  } finally {
    sendButton.disabled = false;
  }
});

element('change-email', HTMLButtonElement).addEventListener('click', () => {
  showStep('signin');
  email.select();
});

if (signinNotice) {
  // The notice is in the page already. Drop the flag so a refresh doesn't repeat it.
  const address = new URL(location.href);
  address.searchParams.delete('signin');
  history.replaceState(history.state, '', `${address.pathname}${address.search}${address.hash}`);
  element('notice-send', HTMLButtonElement).addEventListener('click', () => {
    signinNotice.hidden = true;
    askToSignIn();
  });
  element('notice-dismiss', HTMLButtonElement).addEventListener('click', () => {
    signinNotice.hidden = true;
    note.focus();
  });
}

async function showIssued(share: PublishSuccess, request: NonNullable<Draft['pending']>): Promise<void> {
  const changed = !samePayload(request.payload, payload());
  note.readOnly = true;
  slug.readOnly = true;
  element('access', HTMLFieldSetElement).disabled = true;
  try {
    await (saveTimer === undefined ? saving : save());
    await settlePublish(draft.key, request, share.version);
    clearBackup(draft.key);
    showStatus(changed ? 'Your later changes are saved separately on this device.' : '', 'ok');
  } catch {
    showStatus('Published, but the local draft couldn’t be updated. Copy any changes before leaving.', 'error');
  }
  url.value = share.url ?? '';
  if (share.url) openLink.href = share.url;
  else openLink.removeAttribute('href');
  element('destination', HTMLElement).hidden = !share.url;
  const manage = element('manage', HTMLAnchorElement);
  manage.hidden = false;
  manage.href = '/my-shares/' + share.slug;
  element('edit-link', HTMLAnchorElement).href = `/share/${share.slug}/edit`;
  element('version', HTMLElement).textContent = `Version ${share.version}`;
  element('published-access', HTMLElement).textContent =
    share.visibility === 'private' ? 'Private' : share.visibility === 'link' ? 'Link-only' : 'Public';
  if (changed) {
    const resume = element(shareId ? 'edit-link' : 'new-note', HTMLAnchorElement);
    if (quickSlug) resume.href = '/?draft=' + quickSlug;
    resume.textContent = 'Continue draft';
  }
  if (quickSlug && !changed && share.visibility === 'public' && share.url) {
    history.replaceState(history.state, '', '/share/' + share.slug);
  }
  form.dataset.mode = 'published';
  window.clearTimeout(adoptTimer);
  remote = null;
  issued.hidden = false;
  announcer.textContent = share.url
    ? 'Published. Your link is ready to copy.'
    : 'Published. No reader link is available.';
  (share.url ? copyLink : manage).focus();
}

function showFailure(failure: PublishFailure): void {
  switch (failure.code) {
    case 'refresh_required':
      alertBox.textContent = 'Refresh this editor and review the format before publishing again.';
      return;
    case 'account_changed':
      alertBox.textContent = 'Sign back in to the original account to retry this publish.';
      askToSignIn();
      return;
    case 'unauthenticated':
      askToSignIn();
      return;
    case 'invalid':
      validate(true);
      alertBox.textContent = 'Fix the highlighted field, then publish again.';
      return;
    case 'slug_taken':
      setSlugError('slug_taken');
      slug.focus();
      return;
    case 'conflict':
      form.dataset.base = String(failure.current);
      alertBox.textContent = `Version ${failure.current} was published elsewhere. Your draft is saved here.`;
      const review = element('review', HTMLAnchorElement);
      if (publicEditor()) review.href = `/share/${slug.value}/v/${failure.current}`;
      review.hidden = false;
      return;
    case 'keep_images':
      alertBox.textContent = 'Keep the original screenshot markers and format. Only the text can change.';
      return;
    case 'not_found':
      alertBox.textContent = 'This share is unavailable. Your draft is still saved here.';
      return;
    case 'request_reused':
      alertBox.textContent = 'This publish request was already used. Check your draft before trying again.';
      return;
    case 'rate_limited':
      alertBox.textContent = 'Too many publishes. Wait a few minutes and try again.';
      return;
    default:
      alertBox.textContent = 'Couldn’t publish this note. Your draft is still here.';
  }
}

async function savedLive(share: PublishSuccess, request: NonNullable<Draft['pending']>) {
  const oldKey = draft.key;
  const snapshot = request.payload;
  if (snapshot.kind === 'create') {
    shareId = share.shareId;
    quickSlug = '';
    form.dataset.share = shareId;
    form.dataset.revision = '0';
    slug.readOnly = true;
    element('access', HTMLFieldSetElement).disabled = true;
    document.querySelector('.quick-heading')?.remove();
    history.replaceState(history.state, '', '/share/' + share.slug);
    const manage = element('manage', HTMLAnchorElement);
    manage.href = '/my-shares/' + share.slug;
    manage.hidden = false;
    manage.textContent = 'Manage';
    liveSettings?.append(manage);
    if (copyPublic) copyPublic.hidden = false;
  }
  form.dataset.base = String(share.version);
  const pin = document.getElementById('live-version') ?? document.createElement('a');
  pin.id = 'live-version';
  pin.textContent = 'Version ' + share.version;
  pin.setAttribute('href', `/share/${share.slug}/v/${share.version}`);
  if (!pin.isConnected) liveSettings?.append(pin);
  confirmed = { kind: 'edit', base: share.version, shareId: share.shareId,
    source: snapshot.source, format: snapshot.format, images: snapshot.images };
  draft = { ...draft, key: shared ? `shared:${share.shareId}` : `share:${share.shareId}`, pending: null, base: share.version };
  const changed = !samePayload(confirmed, payload());
  // Move later typing to the acknowledged base before releasing the old receipt.
  if (changed) await save();
  else {
    cancelLive();
    window.clearTimeout(saveTimer);
    window.clearTimeout(checkpointTimer);
    saveTimer = checkpointTimer = undefined;
    await saving;
  }
  await settlePublish(oldKey, request, share.version);
  if (oldKey !== draft.key || (!changed && saveTimer === undefined)) clearBackup(oldKey);
  updateLiveSettings();
  if (samePayload(confirmed, payload())) showStatus('Live · Saved', 'ok');
  else if (canAutosave() && !noteProblem(note.value)) showStatus('Saving…', 'busy');
  else localStatus();
}

async function publish(automatic = false): Promise<void> {
  if (publishing || !ready || form.dataset.mode === 'published') return;
  cancelLive();
  if (automatic && (!canAutosave() || draft.pending)) return;
  const live = draft.pending?.live ?? (shared || canAutosave());
  if (live && !draft.pending && confirmed && samePayload(confirmed, payload())) return localStatus();
  alertBox.textContent = '';
  draft = { ...draft, validated: true };
  if (!draft.pending && !validate(true)) {
    await save().catch(() => {});
    return;
  }
  let resumeAutosave = false;
  publishing = true;
  publishButton.setAttribute('aria-busy', 'true');
  try {
    if (!draft.pending && !(await photos.valid())) {
      alertBox.textContent = 'Check the highlighted screenshot before publishing.';
      return;
    }
    if (form.dataset.signedIn !== 'true' && visibility() === 'private' && !draft.pending) {
      await save();
      askToSignIn();
      return;
    }
    // Until a reply settles the previous attempt, retry its snapshot even if
    // the editable draft has changed. Sign-in alone never starts a request.
    if (
      draft.pending &&
      !draft.pending.expectedAccount &&
      !window.confirm('Is this the original account used for this publish? Only retry from that account.')
    )
      return;
    if (automatic && !canAutosave()) return;
    const snapshot = draft.pending?.payload ?? payload();
    let account = form.dataset.account;
    if (!draft.pending && form.dataset.signedIn !== 'true' && !account) {
      account = await navigator.locks.request('slip:guest', async () => {
        const response = await fetch('/api/guest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        if (!response.ok) throw Error('Guest session unavailable');
        return (await response.json()).id as string;
      });
      form.dataset.account = account;
    }
    if (automatic && (!canAutosave() || !samePayload(snapshot, payload()))) {
      resumeAutosave = true;
      return;
    }
    let pending: NonNullable<Draft['pending']> = draft.pending ?? {
      live,
      phase: 'uploading',
      requestId: crypto.randomUUID(),
      payload: snapshot,
      expectedAccount: account,
    };
    draft = { ...draft, pending };
    await save();
    async function upload(request: NonNullable<Draft['pending']>, slots?: number[]) {
      const failure = await photos.stage(request, slots);
      if (failure) {
        if (!['unauthenticated', 'account_changed'].includes(failure.code)) {
          draft = { ...draft, pending: null };
          await save();
        }
        showFailure(failure);
        return false;
      }
      pending = { ...request, phase: 'confirming' };
      draft = { ...draft, pending };
      await save();
      return true;
    }
    if (pending.phase === 'uploading' && pending.payload.images?.length && !(await upload(pending))) return;
    if (automatic && (!canAutosave() || !samePayload(snapshot, payload()))) {
      draft = { ...draft, pending: null };
      await save();
      resumeAutosave = true;
      return;
    }
    // Reload must find this draft even if another writer claims the URL.
    if (quickSlug) history.replaceState(history.state, '', '/?draft=' + quickSlug);
    if (live && !shareId) {
      slug.readOnly = true;
      element('access', HTMLFieldSetElement).disabled = true;
    }
    const submit = () =>
      fetch('/api/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...pending.payload,
          requestId: pending.requestId,
          expectedAccount: pending.expectedAccount,
        }),
      });
    let response = await submit();
    let body = (await response.json()) as PublishSuccess | PublishFailure;
    if (response.status === 409 && 'code' in body && body.code === 'upload_required') {
      if (!(await upload(pending, body.slots))) return;
      response = await submit();
      body = await response.json();
      if ('code' in body && body.code === 'upload_required') throw Error('Retry staging');
    }
    if (response.ok && 'url' in body) {
      if (pending.live && body.url && body.visibility === 'public') {
        await savedLive(body, pending);
        resumeAutosave = true;
      } else await showIssued(body, pending);
    } else if ('code' in body) {
      // Authentication runs before receipt lookup. A 401 leaves any earlier
      // commit unresolved, so keep the exact request through sign-in.
      // Save this tab's text again: a winning tab may have cleared the shared
      // record while our edit was in flight. Keep the stale base for review.
      if (
        body.code !== 'unauthenticated' &&
        body.code !== 'account_changed' &&
        !(body.code === 'rate_limited' && body.unconfirmed) &&
        response.status >= 400 &&
        response.status < 500
      ) {
        draft = { ...draft, pending: null };
        if (body.code === 'conflict') remote = null;
        await save().catch(() => {});
      }
      showFailure(body);
      if (live) showStatus('Not saved to the public link', 'error');
    }
  } catch {
    if (live) {
      showStatus(navigator.onLine ? 'Not saved to the public link' : 'Offline · Not saved', 'error');
      alertBox.textContent = 'Couldn’t confirm this save. Check your connection and retry.';
    } else if (status.dataset.tone !== 'error')
      alertBox.textContent = 'Couldn’t confirm publication. Check your connection and retry.';
  } finally {
    publishing = false;
    if (live && !shareId && !draft.pending) {
      slug.readOnly = false;
      element('access', HTMLFieldSetElement).disabled = false;
    }
    if (resumeAutosave) scheduleLive();
    if (draft.pending?.live) submitLabel.textContent = 'Retry';
    publishButton.removeAttribute('aria-busy');
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void publish();
});
document.addEventListener('keydown', (event) => {
  if (!isSubmitShortcut(event)) return;
  event.preventDefault();
  if (!signinPanel.hidden) signinForm.requestSubmit();
  else if (!publishCell.hidden) void publish();
});

note.addEventListener('input', () => {
  if (note.hasAttribute('aria-invalid')) {
    noteError.textContent = '';
    note.removeAttribute('aria-invalid');
  }
  updateCount();
  scheduleSave();
});
slug.addEventListener('input', () => {
  checkSlugSoon();
  scheduleSave();
});
for (const control of [...radios, markdown, autosave])
  control?.addEventListener('change', () => {
    if (control !== autosave) {
      setVisibility(visibility());
      if (visibility() !== 'private' && !signinPanel.hidden) showStep('publish');
    }
    lastInput = Date.now();
    scheduleLive();
    void save().catch(() => {});
  });

// Typing on a published note does nothing, so say why and where to go instead.
const editKeys = new Set(['Enter', 'Backspace', 'Delete']);
note.addEventListener('keydown', (event) => {
  if (form.dataset.mode !== 'published' || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key.length !== 1 && !editKeys.has(event.key)) return;
  delete publishedHint.dataset.nudge;
  void publishedHint.offsetWidth;
  publishedHint.dataset.nudge = 'true';
  announce(publishedHint.textContent ?? '');
});

// What this tab shows, as a fingerprint. An edit page keeps its short URL and access.
function contentOf(
  source: string,
  slugValue: string,
  access: Visibility,
  style: Format = 'plain',
  { images = [], detached = [] }: Pick<Draft, 'images' | 'detached'>,
): string {
  const refs = JSON.stringify([images, detached]);
  return shareId ? fingerprint([source, style, refs]) : fingerprint([source, slugValue, access, style, refs]);
}

function shown(): string {
  return contentOf(note.value, slug.value, visibility(), format(), photos.current());
}

// Keep open tabs on the same draft. Another tab's newest typing arrives as a storage
// event; take it once this tab has been quiet for a moment. If this tab has its own changes
// that the other tab never saw, both tabs changed the draft at once: keep this tab's text.
window.addEventListener('storage', (event) => {
  if (event.key !== backupKey(draft.key)) return;
  if (publicEditor() && (liveTimer !== undefined || publishing || draft.pending)) return;
  const incoming = parseBackup(event.newValue);
  if (!incoming || incoming.localOnly || incoming.tab === tabId || incoming.draft.key !== draft.key) return;
  remote = incoming;
  scheduleAdopt();
});

function scheduleAdopt(): void {
  window.clearTimeout(adoptTimer);
  adoptTimer = window.setTimeout(adopt, Math.max(0, lastInput + 1200 - Date.now()));
}

function adopt(): void {
  if (!remote || !ready || publishing || form.dataset.mode === 'published') return;
  if (saveTimer !== undefined || Date.now() - lastInput < 1200) {
    scheduleAdopt();
    return;
  }
  const { draft: incoming, seen } = remote;
  remote = null;
  if (publicEditor() && (incoming.pending || incoming.base !== draft.base || liveTimer !== undefined)) return;
  const mine = shown();
  const theirs = contentOf(incoming.source, incoming.slug, incoming.visibility, incoming.format, incoming);
  if (theirs === mine) {
    base = mine;
    return;
  }
  // Changed here since the last shared draft, and the other tab wrote without seeing it.
  if (mine !== base && seen !== mine) {
    showStatus('This draft also changed in another tab. This tab’s text is kept.', 'ok');
    return;
  }
  if (incoming.source !== note.value) {
    const { selectionStart, selectionEnd, selectionDirection } = note;
    const scroll = note.scrollTop;
    note.value = incoming.source;
    const end = note.value.length;
    note.setSelectionRange(Math.min(selectionStart, end), Math.min(selectionEnd, end), selectionDirection);
    note.scrollTop = scroll;
  }
  markdown.checked = incoming.format === 'markdown';
  setVisibility(visibility());
  if (!shareId) {
    slug.value = incoming.slug;
    setVisibility(incoming.visibility);
    checkSlugSoon();
  }
  draft = { ...incoming, key: draft.key, slug: slug.value, visibility: visibility() };
  void photos.load(draft, 'replace').catch(() => showStatus('Couldn’t load screenshots on this device.', 'error'));
  base = theirs;
  updateCount();
  if (status.dataset.tone !== 'error') showStatus('Updated from another tab', 'ok');
}
window.addEventListener('pageshow', event => {
  if (event.persisted) scheduleLive();
});
window.addEventListener('pagehide', () => {
  cancelLive();
  if (saveTimer !== undefined) void save().catch(() => {});
});

function announce(message: string): void {
  announcer.textContent = message;
}
copyButton.addEventListener('click', async () => {
  if (!(await copyText(note.value, copyButton, announce))) note.select();
});
copyPublic?.addEventListener('click', async () => {
  const address = location.origin + '/share/' + slug.value;
  const copied = await copyText(address, copyPublic, announce);
  copyPublic.textContent = copied ? 'Copied' : 'Copy link';
  if (!copied) alertBox.textContent = 'Copy this link: ' + address;
  window.setTimeout(() => { copyPublic.textContent = 'Copy link'; }, 1600);
});
copyLink.addEventListener('click', async () => {
  alertBox.textContent = '';
  if (!(await copyText(url.value, copyLink, announce))) {
    url.focus();
    url.select();
    alertBox.textContent = 'Copy the selected link using your device’s Copy command.';
  }
});

if (shareId) {
  draft = {
    ...newDraft(note.value, slug.value, visibility()),
    format: format(),
    images: JSON.parse(element('attachments', HTMLElement).dataset.images!),
    key: shared ? `shared:${shareId}` : `share:${shareId}`,
    base: Number(form.dataset.base),
  };
}
if (publicEditor() && shareId) {
  confirmed = { kind: 'edit', base: Number(form.dataset.base), shareId,
    source: note.value, format: format(), images: draft.images };
}
if (/Macintosh/.test(navigator.userAgent)) element('shortcut', HTMLElement).textContent = '⌘ ↵';

// Store a copy recovered from localStorage as it was typed, keeping its savedAt, so a
// newer save from a tab that is still open is never replaced.
function recover(copy: Draft): void {
  const writing = ++revision;
  showStatus('Saving…', 'busy');
  const seq = writeBackup(copy, base);
  saving = saving
    .catch(() => {})
    .then(() => saveDraft(copy, true))
    .then(
      () => {
        if (writing !== revision) return;
        if (seq !== null) clearBackup(copy.key, seq);
        localStatus();
      },
      () => {
        if (writing === revision)
          showStatus('Couldn’t save on this device. Copy your text before you leave.', 'error');
      },
    );
}

// Let a desktop writer start immediately. Don't refocus after asynchronous
// recovery: a tap or Tab may already have put the user somewhere else.
if (document.activeElement === document.body && matchMedia('(pointer: fine)').matches) {
  note.focus({ preventScroll: true });
}

try {
  const stored = draft.key === 'new' ? await loadNewDraft() : await loadDraft(draft.key);
  // A copy left in localStorage is newer than IndexedDB: its tab closed before the save landed.
  const backup = readBackup(draft.key)?.draft ?? null;
  const latest = backup ?? stored;
  if (latest) draft = { ...latest, key: draft.key };
  if (autosave && latest) autosave.checked = latest.autosave ?? false;
  if (shared) history.replaceState(history.state, '', location.pathname);
  if (shareId) draft = { ...draft, slug: slug.value, visibility: visibility() };
  markdown.checked = draft.format === 'markdown';
  base = contentOf(draft.source, draft.slug, draft.visibility, draft.format, draft);
  const stale = shareId && draft.base !== Number(form.dataset.base);
  if (stale && !draft.pending) {
    showFailure({ code: 'conflict', current: Number(form.dataset.base) });
  }
  // New notes accept input while IndexedDB opens. Treat those first keystrokes
  // as a continuation, preserving the user's selection and its direction.
  // Existing shares start read-only until the local base version is known.
  const typed = !shareId && note.value.length > 0;
  if (typed && latest) {
    const { selectionStart, selectionEnd, selectionDirection } = note;
    const offset = latest.source.length;
    note.setRangeText(latest.source, 0, 0);
    note.setSelectionRange(offset + selectionStart, offset + selectionEnd, selectionDirection);
  } else if (!typed && note.value !== draft.source) {
    note.value = draft.source;
  }
  if (document.activeElement === note && note.selectionEnd === note.value.length) {
    note.scrollTop = note.scrollHeight;
  }
  slug.value = draft.slug;
  setVisibility(draft.visibility);
  await photos.load(draft, 'open');
  if (draft.validated) validate(false);
  else if (slug.value) checkSlugSoon();
  updateCount();
  ready = true;
  // Text and files can also arrive while the recovered Blobs are loading.
  const changed = note.value !== draft.source || freshFiles();
  if (changed || (direct && latest?.visibility === 'public')) scheduleLive();
  else updateLiveSettings();
  if (draft.pending?.live) {
    submitLabel.textContent = 'Retry';
    if (!shareId) {
      slug.readOnly = true;
      element('access', HTMLFieldSetElement).disabled = true;
    }
  }
  if (changed) void save().catch(() => {});
  else if (backup) recover(draft);
  else if (stored || confirmed) localStatus();
  else showStatus('', 'ok');
} catch {
  // Never overwrite a draft that failed to load.
  showStatus('Couldn’t open drafts on this device. Copy your text before you leave.', 'error');
} finally {
  note.readOnly = false;
  settingsToggle.disabled = !ready;
  publishButton.disabled = !ready;
}
