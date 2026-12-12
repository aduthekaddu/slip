// Keep the accessible name stable while showing temporary feedback.
const shownFor = 1600;
const timers = new WeakMap<HTMLElement, number>();

export async function copyText(text: string, button: HTMLElement, announce: (message: string) => void): Promise<boolean> {
  let copied = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    copied = false;
  }
  const done = button.querySelector('.copy-done');
  if (done) done.textContent = copied ? 'Copied' : 'Copy failed';
  button.dataset.copied = '';
  announce(copied ? 'Copied to the clipboard.' : 'Couldn’t copy. Select the text and copy it yourself.');
  window.clearTimeout(timers.get(button));
  timers.set(
    button,
    window.setTimeout(() => delete button.dataset.copied, shownFor),
  );
  return copied;
}
