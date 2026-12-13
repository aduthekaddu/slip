import { element } from './dom.ts';
import { restoreSlot } from './drafts.ts';
import { sendSignInLink } from './sign-in.ts';
import type { RestoreRequest } from '../lib/rules.ts';

const panel = document.getElementById('history');
if (panel) setupRestore(panel);

async function setupRestore(panel: HTMLElement) {
  const { owner, share, base, selected } = panel.dataset;
  if (!owner || !share) return;
  const restore = element('restore', HTMLButtonElement);
  const feedback = element('feedback', HTMLElement);
  let pending: RestoreRequest | undefined;
  function show() {
    restore.hidden = !pending && Number(selected) >= Number(base);
    restore.textContent = pending
      ? 'Retry restore of version ' + pending.fromVersion
      : `Restore version ${selected} as version ${Number(base) + 1}`;
  }
  try {
    pending = await restoreSlot(owner, share);
    show();
  } catch {
    feedback.textContent = 'Couldn’t open saved restores. Check browser storage before trying again.';
    return;
  }
  restore.addEventListener('click', async () => {
    restore.disabled = true;
    try {
      const request = pending ?? {
        kind: 'restore',
        requestId: crypto.randomUUID(),
        shareId: share,
        base: Number(base),
        fromVersion: Number(selected),
        expectedAccount: owner,
      };
      pending = await restoreSlot(owner, share, request);
      if (!pending || pending.requestId !== request.requestId) {
        show();
        feedback.textContent = 'Review the pending restore from another tab before retrying.';
        return;
      }
      const response = await fetch('/api/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      });
      const result = await response.json();
      if (response.status === 401 || result.code === 'account_changed') {
        feedback.textContent = 'Sign back in to the original account before retrying.';
        element('reauth', HTMLFormElement).hidden = false;
        return;
      }
      if (response.status >= 500) throw Error();
      await restoreSlot(owner, share, request.requestId);
      pending = undefined;
      if (response.ok) {
        location.assign(location.pathname);
        return;
      }
      restore.hidden = true;
      feedback.textContent = result.current
        ? `Version ${result.current} was published elsewhere.`
        : response.status === 429
          ? 'Too many publishes. Try later.'
          : 'This restore is unavailable.';
      element('review', HTMLAnchorElement).hidden = false;
    } catch {
      show();
      feedback.textContent = pending
        ? 'Couldn’t confirm the restore. Retry the saved request.'
        : 'Couldn’t save this restore. Check browser storage and try again.';
    } finally {
      restore.disabled = false;
    }
  });
  const form = element('reauth', HTMLFormElement);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const result = await sendSignInLink(element('email', HTMLInputElement).value.trim(), location.pathname);
    feedback.textContent = result.ok ? 'Check your inbox. Open the link here.' : result.message;
  });
}
