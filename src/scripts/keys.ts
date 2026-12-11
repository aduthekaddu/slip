type NavigatorWithPlatform = Navigator & { userAgentData?: { platform?: string } };

const platform = (navigator as NavigatorWithPlatform).userAgentData?.platform ?? navigator.platform ?? '';
const apple = /mac|iphone|ipad|ipod/i.test(platform);

// Shows the platform's shortcut on every kbd chip: ⌘ ↵ on Apple devices, Ctrl ↵ elsewhere.
export function showShortcutChips(root: ParentNode = document): void {
  for (const chip of root.querySelectorAll<HTMLElement>('kbd.kbd')) {
    chip.textContent = apple ? '⌘ ↵' : 'Ctrl ↵';
    chip.hidden = false;
  }
  for (const control of root.querySelectorAll('[aria-keyshortcuts]')) {
    control.setAttribute('aria-keyshortcuts', apple ? 'Meta+Enter' : 'Control+Enter');
  }
}

export function isSubmitShortcut(event: KeyboardEvent): boolean {
  return event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
}
