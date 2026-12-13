// The theme button and the Account menu. The theme itself is applied before first paint
// by the inline script in Page.astro, which reads the same localStorage key.
import { element } from './dom.ts';

type Theme = 'light' | 'dark';
const themeKey = 'slip:theme';
const root = document.documentElement;
const toggle = element('theme-toggle', HTMLButtonElement);
const darkDevice = matchMedia('(prefers-color-scheme: dark)');

function chosen(): Theme | null {
  const value = root.dataset.theme;
  return value === 'light' || value === 'dark' ? value : null;
}

function current(): Theme {
  return chosen() ?? (darkDevice.matches ? 'dark' : 'light');
}

function label(): void {
  toggle.setAttribute('aria-label', current() === 'dark' ? 'Use light theme' : 'Use dark theme');
  toggle.dataset.showing = current();
}

let fading: number | undefined;
toggle.addEventListener('click', () => {
  const next: Theme = current() === 'dark' ? 'light' : 'dark';
  // Ease every color into the new theme, then drop the transition so typing stays instant.
  root.classList.add('theme-fade');
  window.clearTimeout(fading);
  fading = window.setTimeout(() => root.classList.remove('theme-fade'), 450);
  root.dataset.theme = next;
  try {
    localStorage.setItem(themeKey, next);
  } catch {
    // The choice still applies to this page.
  }
  label();
});
darkDevice.addEventListener('change', label);
window.addEventListener('storage', (event) => {
  if (event.key !== themeKey) return;
  if (event.newValue === 'light' || event.newValue === 'dark') root.dataset.theme = event.newValue;
  else delete root.dataset.theme;
  label();
});
label();
toggle.hidden = false;

// The Account menu closes with Escape or a click elsewhere, like other menus.
const account = document.querySelector<HTMLDetailsElement>('details.account');
if (account) {
  const summary = account.querySelector('summary');
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !account.open || event.isComposing) return;
    account.open = false;
    summary?.focus();
  });
  document.addEventListener('click', (event) => {
    if (account.open && event.target instanceof Node && !account.contains(event.target)) account.open = false;
  });
}
