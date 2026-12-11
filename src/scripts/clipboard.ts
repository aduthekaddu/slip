// Copies text and shows "Copied" over the button's label for a moment. The label stays in
// place underneath, so the button keeps its accessible name; `announce` tells assistive tech.
const shownFor = 1600;
const timers = new WeakMap<HTMLElement, number>();

export async function copyText(text: string, button: HTMLElement, announce: (message: string) => void): Promise<void> {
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
}
