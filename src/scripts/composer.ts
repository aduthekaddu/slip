// The editor on `/`: keeps the draft in IndexedDB, asks for email sign-in when needed,
// and publishes the draft with a request ID saved beside it so a retry can never publish twice.
import {
  noteProblem,
  readSlugField,
  isVisibility,
  type NoteProblem,
  type CreatePayload,
  type PublishFailure,
  type PublishedShare,
  type SlugProblem,
  type Visibility,
} from '../lib/rules.ts';
import { copyText } from './clipboard.ts';
import { element, prefersReducedMotion } from './dom.ts';
import { loadNewDraft, newDraft, saveDraft, settleFirstPublish, type Draft } from './drafts.ts';
import { isSubmitShortcut, showShortcutChips } from './keys.ts';
import { looksLikeEmail, sendSignInLink } from './sign-in.ts';

type Tone = 'busy' | 'ok' | 'error';

const ticket = element('ticket', HTMLFormElement);
const note = element('note', HTMLTextAreaElement);
const status = element('status', HTMLElement);
const statusText = element('status-text', HTMLElement);
const noteError = element('note-error', HTMLElement);
const copyButton = element('copy-text', HTMLButtonElement);
const accessDesc = element('access-desc', HTMLElement);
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
const changeEmail = element('change-email', HTMLButtonElement);
const urlHost = element('url-host', HTMLElement);
const urlKey = element('url-key', HTMLElement);
const copyLink = element('copy-link', HTMLButtonElement);
const openLink = element('open-link', HTMLAnchorElement);
const versionLabel = element('version', HTMLElement);
const alertBox = element('alert', HTMLElement);
const announcer = element('announce', HTMLElement);
const tagline = document.getElementById('tagline');

const slugHintText = slugHint.textContent ?? '';
const accessText: Record<Visibility, string> = {
  link: 'Anyone with a separate, random <b>/l/</b> link can open it.',
  public: 'Anyone with the <b>/share/</b> address can open it.',
};
const noteMessages: Record<NoteProblem, string> = {
  blank: 'Write something before you publish.',
  too_long: 'This note is too long. Keep it to 100,000 characters.',
};
const slugMessages: Record<SlugProblem, string> = {
  too_long: 'Use 64 characters or fewer.',
  bad_char: 'Use only letters, digits, and hyphens.',
  edge_hyphen: 'Start and end with a letter or digit.',
};

let draft: Draft = newDraft('', '', 'link');
// False until the stored draft is read, so an early keystroke cannot be overwritten by it.
let ready = false;
let saveTimer: number | undefined;
let saving: Promise<void> = Promise.resolve();
let publishing = false;

function announce(message: string): void {
  announcer.textContent = '';
  window.setTimeout(() => (announcer.textContent = message), 50);
}

function showStatus(text: string, tone: Tone): void {
  statusText.textContent = text;
  status.dataset.tone = tone;
}

function showAlert(text: string): void {
  alertBox.textContent = text;
}

function visibility(): Visibility {
  const checked = ticket.querySelector<HTMLInputElement>('input[name="visibility"]:checked');
  return checked && isVisibility(checked.value) ? checked.value : 'link';
}

function setVisibility(value: Visibility): void {
  for (const radio of ticket.querySelectorAll<HTMLInputElement>('input[name="visibility"]')) {
    radio.checked = radio.value === value;
  }
  accessDesc.innerHTML = accessText[value];
}

function payload(): CreatePayload {
  return { kind: 'create', source: note.value, slug: slug.value, visibility: visibility() };
}

function samePayload(a: CreatePayload, b: CreatePayload): boolean {
  return a.source === b.source && a.slug === b.slug && a.visibility === b.visibility;
}

// ---------- Saving ----------

function snapshot(): Draft {
  const current = payload();
  return { ...draft, source: current.source, slug: current.slug, visibility: current.visibility, savedAt: Date.now() };
}

// Writes the editor's current state. Saves run one after another, so the last one wins.
function save(): Promise<void> {
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  if (!ready) return saving;
  draft = snapshot();
  const next = { ...draft };
  saving = saving
    .catch(() => {})
    .then(() => saveDraft(next))
    .then(
      () => showStatus('Saved on this device', 'ok'),
      (error: unknown) => {
        showStatus('Couldn’t save on this device. Copy your text before you leave.', 'error');
        throw error;
      },
    );
  return saving;
}

function scheduleSave(): void {
  if (!ready) return;
  window.clearTimeout(saveTimer);
  showStatus('Saving…', 'busy');
  saveTimer = window.setTimeout(() => void save().catch(() => {}), 250);
}

// ---------- Field errors ----------

function setNoteError(problem: NoteProblem | null): void {
  noteError.textContent = problem ? noteMessages[problem] : '';
  if (problem) note.setAttribute('aria-invalid', 'true');
  else note.removeAttribute('aria-invalid');
}

function setSlugError(problem: SlugProblem | null): void {
  slugHint.textContent = problem ? slugMessages[problem] : slugHintText;
  slugHint.dataset.tone = problem ? 'error' : '';
  if (problem) slug.setAttribute('aria-invalid', 'true');
  else slug.removeAttribute('aria-invalid');
}

function clearErrors(): void {
  setNoteError(null);
  setSlugError(null);
  showAlert('');
}

// Checks the same rules the server applies. Returns false and shows the errors when invalid.
function validate(current: CreatePayload): boolean {
  const sourceProblem = noteProblem(current.source);
  const slugField = readSlugField(current.slug);
  setNoteError(sourceProblem);
  setSlugError(slugField.ok ? null : slugField.problem);
  if (sourceProblem) note.focus();
  else if (!slugField.ok) slug.focus();
  return !sourceProblem && slugField.ok;
}

// ---------- Sign-in ----------

type Step = 'publish' | 'signin' | 'sent';

function showStep(step: Step): void {
  publishCell.hidden = step !== 'publish';
  signinPanel.hidden = step !== 'signin';
  sentPanel.hidden = step !== 'sent';
}

async function askToSignIn(): Promise<void> {
  ticket.dataset.signedIn = 'false';
  await save().catch(() => {});
  showStep('signin');
  email.focus();
}

signinForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const address = email.value.trim();
  if (!looksLikeEmail(address)) {
    showAlert('Enter the email address to send the link to.');
    email.setAttribute('aria-invalid', 'true');
    email.focus();
    return;
  }
  email.removeAttribute('aria-invalid');
  showAlert('');
  await save().catch(() => {});
  const result = await sendSignInLink(address, '/');
  if (!result.ok) {
    showAlert(result.message);
    return;
  }
  sentAddress.textContent = address;
  showStep('sent');
  sent.focus();
});

changeEmail.addEventListener('click', () => {
  showStep('signin');
  email.select();
});

// ---------- Publishing ----------

function setBusy(busy: boolean): void {
  publishing = busy;
  if (busy) {
    ticket.dataset.busy = '';
    publishButton.setAttribute('aria-disabled', 'true');
  } else {
    delete ticket.dataset.busy;
    publishButton.removeAttribute('aria-disabled');
  }
}

function showIssued(share: PublishedShare): void {
  const url = new URL(share.url);
  const prefix = share.visibility === 'link' ? '/l/' : '/share/';
  urlHost.textContent = `${url.host}${prefix}`;
  urlKey.textContent = url.pathname.slice(prefix.length);
  openLink.href = url.href;
  versionLabel.textContent = `v${share.version}`;
  setVisibility(share.visibility);
  note.readOnly = true;
  slug.readOnly = true;
  ticket.dataset.mode = 'published';
  if (tagline) tagline.dataset.stop = 'pass';
  announce(`Published. Your link is ready to copy.`);
  copyLink.focus();
}

async function tearOff(): Promise<void> {
  if (prefersReducedMotion()) return;
  const stub = document.getElementById('stub');
  if (!stub) return;
  ticket.classList.add('is-tearing');
  const fall = getComputedStyle(ticket).getPropertyValue('--fall').trim() || '40px';
  const turn = getComputedStyle(ticket).getPropertyValue('--land-r').trim() || '1.6deg';
  await stub
    .animate(
      [
        { transform: 'translateY(3px) rotate(.35deg)' },
        { transform: `translateY(calc(${fall} + 14px)) rotate(calc(${turn} * 1.6))`, offset: 0.6 },
        { transform: `translateY(${fall}) rotate(${turn})` },
      ],
      { duration: 650, easing: 'cubic-bezier(.2, .7, .2, 1)' },
    )
    .finished.catch(() => {});
  ticket.classList.remove('is-tearing');
}

async function publish(): Promise<void> {
  if (publishing || !ready || ticket.dataset.mode === 'published') return;
  clearErrors();
  const current = payload();
  if (!validate(current)) return;
  if (ticket.dataset.signedIn !== 'true') {
    await askToSignIn();
    return;
  }

  // Reuse the saved request ID while the draft is unchanged, so a retry after a lost
  // response returns the first result instead of publishing again.
  const pending =
    draft.pending && draft.pending.payload.kind === 'create' && samePayload(draft.pending.payload, current)
      ? draft.pending
      : { requestId: crypto.randomUUID(), payload: current };
  draft = { ...snapshot(), pending };
  setBusy(true);
  try {
    try {
      await save();
    } catch {
      // The status already says the draft is not saved; publishing can still go ahead.
    }
    let response: Response;
    try {
      response = await fetch('/api/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...pending.payload, requestId: pending.requestId }),
      });
    } catch {
      showAlert('Couldn’t reach Slip. Your draft is saved on this device. Check your connection and try again.');
      return;
    }
    const body = (await response.json().catch(() => null)) as PublishedShare | PublishFailure | null;
    if (response.ok && body && 'url' in body) {
      if (pending.payload.kind === 'create') {
        await settleFirstPublish(pending.payload, body.shareId, body.version).catch(() => {});
      }
      draft = { ...draft, pending: null };
      await tearOff();
      showIssued(body);
      return;
    }
    if (response.status === 401) {
      await askToSignIn();
      return;
    }
    if (body && 'code' in body && body.code === 'invalid') {
      setNoteError(body.fields.source ?? null);
      setSlugError(body.fields.slug ?? null);
      showAlert('Fix the highlighted field, then publish again.');
      return;
    }
    showAlert('Couldn’t publish. Your draft is saved on this device. Try again.');
  } finally {
    setBusy(false);
  }
}

ticket.addEventListener('submit', (event) => {
  event.preventDefault();
  void publish();
});

document.addEventListener('keydown', (event) => {
  if (!isSubmitShortcut(event)) return;
  event.preventDefault();
  if (!signinPanel.hidden && signinPanel.contains(document.activeElement)) signinForm.requestSubmit();
  else void publish();
});

// ---------- Editing ----------

note.addEventListener('input', () => {
  setNoteError(null);
  updateTyped();
  scheduleSave();
});
slug.addEventListener('input', () => {
  setSlugError(null);
  scheduleSave();
});
ticket.addEventListener('change', (event) => {
  if (event.target instanceof HTMLInputElement && event.target.name === 'visibility') {
    setVisibility(visibility());
    void save().catch(() => {});
  }
});
window.addEventListener('pagehide', () => {
  if (saveTimer !== undefined) void save().catch(() => {});
});

copyButton.addEventListener('click', () => void copyText(note.value, copyButton, announce));
copyLink.addEventListener('click', () => void copyText(openLink.href, copyLink, announce));

// ---------- Typed placeholder ----------

// While the note is empty, the placeholder types kinds of note after "Paste".
const typed = document.getElementById('typed');
const typedWord = document.getElementById('typed-word');
const noteWrap = document.getElementById('note-wrap');
const kinds = ['a deploy checklist', 'a snippet', 'meeting notes', 'an address', 'a recipe'];
let typing: number | undefined;

function updateTyped(): void {
  if (!typed || !typedWord || !noteWrap) return;
  const show = ready && note.value === '' && !note.readOnly && !prefersReducedMotion();
  typed.hidden = !show;
  noteWrap.classList.toggle('is-typing', show);
  if (show && typing === undefined) runTyped(0, 0, 1);
  if (!show && typing !== undefined) {
    window.clearTimeout(typing);
    typing = undefined;
  }
}

function runTyped(kind: number, length: number, step: 1 | -1): void {
  if (!typedWord) return;
  const word = kinds[kind];
  typedWord.textContent = word.slice(0, length);
  let delay = step === 1 ? 70 : 35;
  let next: [number, number, 1 | -1] = [kind, length + step, step];
  if (step === 1 && length === word.length) {
    delay = 1600;
    next = [kind, length - 1, -1];
  } else if (step === -1 && length === 0) {
    delay = 300;
    next = [(kind + 1) % kinds.length, 1, 1];
  }
  typing = window.setTimeout(() => runTyped(...next), delay);
}

// ---------- Start ----------

showShortcutChips();
if (new URLSearchParams(location.search).get('signin') === 'failed') {
  showAlert('That sign-in link didn’t work. It may have expired or been opened in another browser. Send a new one.');
}

try {
  const stored = await loadNewDraft();
  if (stored) draft = stored;
  note.value = draft.source;
  slug.value = draft.slug;
  setVisibility(draft.visibility);
  showStatus(draft.source ? 'Saved on this device' : 'Drafts save on this device', 'ok');
} catch {
  showStatus('Couldn’t open drafts on this device. Copy your text before you leave.', 'error');
}
ready = true;
updateTyped();
