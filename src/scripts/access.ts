import { element } from './dom.ts';
import { copyText } from './clipboard.ts';

const historyPanel = document.getElementById('history');
if (historyPanel) manage(historyPanel);

function manage(panel: HTMLElement) {
  const { share, base, revision, slug } = panel.dataset;
  const dialog = element('confirmation', HTMLDialogElement);
  const remove = element('delete', HTMLButtonElement);
  const expiry = element('expiry', HTMLInputElement);
  const error = element('date-error', HTMLElement);
  const status = element('access-status', HTMLElement);
  const link = document.getElementById('latest-link');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  element('zone', HTMLElement).textContent = '(' + zone + ')';

  remove.addEventListener('click', () => dialog.showModal());
  element('cancel', HTMLButtonElement).addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => remove.focus());
  const announce = (message: string) => {
    status.textContent = message;
  };
  async function send(path: string, data: object) {
    return fetch('/api/shares/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shareId: share, ...data }),
    });
  }

  async function latest(copy: boolean) {
    try {
      const response = await send('link', {});
      if (!response.ok) throw Error();
      const { url } = await response.json();
      const input = element('share-url', HTMLInputElement);
      input.value = url;
      input.hidden = false;
      if (copy && link && !(await copyText(url, link, announce))) input.select();
    } catch {
      announce('Couldn’t retrieve this link. Refresh to check access.');
    }
  }
  link?.addEventListener('click', () => void latest(true));

  // Only the outcome travels across the refresh. Recover an issued URL under current policy.
  const notice = new URLSearchParams(location.search).get('notice');
  if (notice) {
    const url = new URL(location.href);
    url.searchParams.delete('notice');
    history.replaceState(null, '', url);
    announce(
      notice === 'check'
        ? 'Check the current settings before trying again.'
        : notice === 'stale'
          ? 'Settings changed elsewhere. Review this version.'
          : 'Access updated.',
    );
    status.focus();
    if (notice === 'issued' && link) void latest(false);
  }
  function refresh(notice: string) {
    const url = new URL(location.href);
    url.searchParams.set('notice', notice);
    location.replace(url);
  }
  function invalidDate() {
    error.textContent = 'Choose a valid future date and time in ' + zone + '.';
    expiry.setAttribute('aria-invalid', 'true');
    expiry.focus();
  }
  let saving = false;
  for (const button of panel.querySelectorAll<HTMLButtonElement>('[data-action]')) {
    button.addEventListener('click', async () => {
      if (saving) return;
      const action = button.dataset.action;
      const data: Record<string, unknown> = { action, policyRevision: Number(revision) };
      if (action === 'set-password') {
        const field = element('link-password', HTMLInputElement);
        data.password = field.value;
        field.value = '';
      }
      if (action === 'invite') data.email = element('invite-email', HTMLInputElement).value;
      if (action === 'remove-invite') data.email = button.dataset.value;
      if (action === 'visibility') data.visibility = button.dataset.value;
      if (action === 'delete') Object.assign(data, { base: Number(base), confirmSlug: slug });
      if (action === 'set-expiry') {
        const when = new Date(expiry.value);
        if (
          !Number.isFinite(+when) ||
          !expiry.validity.valid ||
          new Date(+when - when.getTimezoneOffset() * 60000).toISOString().slice(0, 16) !== expiry.value
        )
          return invalidDate();
        data.expiresAt = when.toISOString();
      }
      saving = true;
      try {
        const response = await send('access', data);
        if (response.status === 422 && action === 'set-password') {
          saving = false;
          element('password-error', HTMLElement).textContent =
            'Use HTTPS and enter a password of 1 to 256 UTF-8 bytes.';
          element('link-password', HTMLInputElement).focus();
          return;
        }
        if (response.status === 422 && action === 'invite') {
          saving = false;
          element('invite-error', HTMLElement).textContent = 'Enter a valid email address other than your own.';
          element('invite-email', HTMLInputElement).focus();
          return;
        }
        if (response.status === 422 && action === 'set-expiry') {
          saving = false;
          invalidDate();
          return;
        }
        if (response.status === 409) return refresh('stale');
        if (!response.ok) return refresh('check');
        const result = await response.json();
        if (result.deleted) location.replace('/my-shares');
        else
          refresh(result.url && ['visibility', 'replace-link', 'reopen'].includes(action!) ? 'issued' : 'updated');
      } catch {
        refresh('check');
      }
    });
  }
}
