import {
  noteProblem, readSlugField, samePayload,
  type PublishPayload, type PublishFailure, type PublishedShare, type SlugProblem, type Visibility,
} from '../lib/rules.ts';
import { copyText } from './clipboard.ts';
import { element } from './dom.ts';
import { loadNewDraft, loadEditDraft, newDraft, saveDraft, settlePublish, type Draft } from './drafts.ts';
import { isSubmitShortcut } from './keys.ts';
import { looksLikeEmail, sendSignInLink } from './sign-in.ts';

const form = element('ticket', HTMLFormElement);
const shareId = form.dataset.share;
const note = element('note', HTMLTextAreaElement);
const status = element('status', HTMLElement);
const noteError = element('note-error', HTMLElement);
const copyButton = element('copy-text', HTMLButtonElement);
const settingsToggle = element('settings-toggle', HTMLButtonElement);
const settings = element('link-settings', HTMLElement);
const accessLabel = element('access-label', HTMLElement);
const accessDesc = element('access-desc', HTMLElement);
const radios = form.querySelectorAll<HTMLInputElement>('input[name="visibility"]');
const slug = element('slug', HTMLInputElement);
const slugHint = element('slug-hint', HTMLElement);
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

let draft = newDraft('', '', 'link');
let ready = false;
let saveTimer: number | undefined;
let checkpointTimer: number | undefined;
let saving: Promise<void> = Promise.resolve();
let revision = 0;
let publishing = false;

function showStatus(text: string, tone: 'busy' | 'ok' | 'error'): void {
  if (status.dataset.tone === tone && status.textContent === text) return;
  status.textContent = text;
  status.dataset.tone = tone;
}

function showSettings(open: boolean): void {
  settings.hidden = !open;
  settingsToggle.setAttribute('aria-expanded', String(open));
}

settingsToggle.addEventListener('click', () => showSettings(settings.hidden));
settings.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.isComposing) return;
  event.preventDefault();
  showSettings(false);
  settingsToggle.focus();
});

function visibility(): Visibility {
  return form.querySelector('input[value="public"]:checked') ? 'public' : 'link';
}

function setVisibility(value: Visibility): void {
  for (const radio of radios) radio.checked = radio.value === value;
  accessLabel.textContent = value === 'public' ? 'Public' : 'Link-only';
  accessDesc.textContent = value === 'public'
    ? 'Anyone with the short URL can read this note.'
    : 'Only the separate random link lets others read this note.';
}

function payload(): PublishPayload {
  if (shareId && draft.base !== null) return { kind: 'edit', shareId, base: draft.base, source: note.value };
  return { kind: 'create', source: note.value, slug: slug.value, visibility: visibility() };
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
  draft = { ...draft, source: note.value, slug: slug.value, visibility: visibility(), savedAt: Date.now() };
  const snapshot = draft;
  saving = saving.catch(() => {}).then(() => saveDraft(snapshot)).then(
    () => {
      if (!checkpoint && writing === revision) showStatus('Saved on this device', 'ok');
    },
    (error: unknown) => {
      if (writing === revision) showStatus('Couldn’t save on this device. Copy your text before you leave.', 'error');
      throw error;
    },
  );
  return saving;
}

function scheduleSave(): void {
  if (!ready) return;
  revision++;
  window.clearTimeout(saveTimer);
  if (status.dataset.tone !== 'error') showStatus('Saving…', 'busy');
  // Don't postpone persistence indefinitely while someone types. Only the
  // trailing save announces success, so a long paragraph gets one announcement.
  checkpointTimer ??= window.setTimeout(() => void save(true).catch(() => {}), 1500);
  saveTimer = window.setTimeout(() => void save().catch(() => {}), 250);
}

function setSlugError(problem: SlugProblem | 'slug_taken' | null): void {
  if (problem) showSettings(true);
  slugHint.textContent = problem ? slugMessages[problem] : '';
  slugHint.dataset.tone = problem ? 'error' : '';
  slug.setAttribute('aria-invalid', String(!!problem));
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
  form.dataset.signedIn = 'false';
  showSettings(false);
  showStep('signin');
  email.focus();
}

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
    const result = await sendSignInLink(address, location.pathname);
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

async function showIssued(share: PublishedShare, request: NonNullable<Draft['pending']>): Promise<void> {
  const changed = !samePayload(request.payload, payload());
  note.readOnly = true;
  slug.readOnly = true;
  element('access', HTMLFieldSetElement).disabled = true;
  try {
    await (saveTimer === undefined ? saving : save());
    await settlePublish(draft.key, request.requestId, share.version);
    showStatus(changed ? 'Your later changes are saved separately on this device.' : '', 'ok');
  } catch {
    showStatus('Published, but the local draft couldn’t be updated. Copy any changes before leaving.', 'error');
  }
  url.value = share.url;
  openLink.href = share.url;
  element('edit-link', HTMLAnchorElement).href = `/share/${share.slug}/edit`;
  element('version', HTMLElement).textContent = `Version ${share.version}`;
  element('published-access', HTMLElement).textContent = share.visibility === 'link' ? 'Link-only' : 'Public';
  if (changed) {
    const resume = element(shareId ? 'edit-link' : 'new-note', HTMLAnchorElement);
    resume.textContent = 'Continue draft';
  }
  form.dataset.mode = 'published';
  issued.hidden = false;
  announcer.textContent = 'Published. Your link is ready to copy.';
  copyLink.focus();
}

function showFailure(failure: PublishFailure): void {
  switch (failure.code) {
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
      alertBox.textContent = `Version ${failure.current} was published elsewhere. Your draft is saved here.`;
      element('review', HTMLAnchorElement).hidden = false;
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

async function publish(): Promise<void> {
  if (publishing || !ready || form.dataset.mode === 'published') return;
  alertBox.textContent = '';
  draft = { ...draft, validated: true };
  if (!validate(true)) {
    await save().catch(() => {});
    return;
  }
  const current = payload();
  const pending = draft.pending && samePayload(draft.pending.payload, current)
    ? draft.pending
    : { requestId: crypto.randomUUID(), payload: current };
  draft = { ...draft, pending };
  publishing = true;
  publishButton.setAttribute('aria-busy', 'true');
  try {
    // Persist the exact request before navigation or a write that might lose its response.
    await save();
    if (form.dataset.signedIn !== 'true') {
      askToSignIn();
      return;
    }
    const response = await fetch('/api/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...pending.payload, requestId: pending.requestId }),
    });
    const body = (await response.json()) as PublishedShare | PublishFailure;
    if (response.ok && 'url' in body) await showIssued(body, pending);
    else if ('code' in body) showFailure(body);
  } catch {
    if (status.dataset.tone !== 'error') alertBox.textContent = 'Couldn’t confirm publication. Check your connection and retry.';
  } finally {
    publishing = false;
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
  scheduleSave();
});
slug.addEventListener('input', () => {
  setSlugError(null);
  scheduleSave();
});
for (const radio of radios) radio.addEventListener('change', () => {
  setVisibility(visibility());
  void save().catch(() => {});
});
window.addEventListener('pagehide', () => {
  if (saveTimer !== undefined) void save().catch(() => {});
});

function announce(message: string): void {
  announcer.textContent = message;
}
copyButton.addEventListener('click', async () => {
  if (!(await copyText(note.value, copyButton, announce))) note.select();
});
copyLink.addEventListener('click', async () => {
  alertBox.textContent = '';
  if (!(await copyText(url.value, copyLink, announce))) {
    url.focus();
    url.select();
    alertBox.textContent = 'Copy the selected link using your device’s Copy command.';
  }
});

if (new URLSearchParams(location.search).get('signin') === 'failed') {
  alertBox.textContent = 'That sign-in link didn’t work. Request another in this browser.';
}
if (shareId) {
  draft = { ...newDraft(note.value, slug.value, visibility()), key: `share:${shareId}`, base: Number(form.dataset.base) };
}
if (/Macintosh/.test(navigator.userAgent)) element('shortcut', HTMLElement).textContent = '⌘ ↵';

// Let a desktop writer start immediately. Don't refocus after asynchronous
// recovery: a tap or Tab may already have put the user somewhere else.
if (document.activeElement === document.body && matchMedia('(pointer: fine)').matches) {
  note.focus({ preventScroll: true });
}

try {
  const stored = shareId ? await loadEditDraft(shareId) : await loadNewDraft();
  if (stored) draft = stored;
  if (shareId && draft.base !== Number(form.dataset.base) && !draft.pending) {
    showFailure({ code: 'conflict', current: Number(form.dataset.base) });
  }
  // New notes accept input while IndexedDB opens. Treat those first keystrokes
  // as a continuation, preserving the user's selection and its direction.
  // Existing shares start read-only until the local base version is known.
  const typed = !shareId && note.value.length > 0;
  if (typed && stored) {
    const { selectionStart, selectionEnd, selectionDirection } = note;
    const offset = stored.source.length;
    note.setRangeText(stored.source, 0, 0);
    note.setSelectionRange(offset + selectionStart, offset + selectionEnd, selectionDirection);
  } else if (!typed && note.value !== draft.source) {
    note.value = draft.source;
  }
  if (document.activeElement === note && note.selectionEnd === note.value.length) {
    note.scrollTop = note.scrollHeight;
  }
  slug.value = draft.slug;
  setVisibility(draft.visibility);
  if (draft.validated) validate(false);
  ready = true;
  if (typed) void save().catch(() => {});
  else showStatus(stored ? 'Saved on this device' : '', 'ok');
} catch {
  // Never overwrite a draft that failed to load.
  showStatus('Couldn’t open drafts on this device. Copy your text before you leave.', 'error');
} finally {
  note.readOnly = false;
  settingsToggle.disabled = !ready;
  publishButton.disabled = !ready;
}
