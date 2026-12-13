import { copyText } from './clipboard.ts';
import { element } from './dom.ts';

const article = document.querySelector<HTMLElement>('article.reader');
if (article) {
  const announce = (message: string) => {
    element('announce', HTMLElement).textContent = message;
  };
  const pin = article.querySelector<HTMLButtonElement>('#pin');
  const raw = article.querySelector<HTMLAnchorElement>('#raw');
  const button = article.querySelector<HTMLButtonElement>('#copy-note');
  if (pin && raw && button) {
    const manual = element('manual-copy', HTMLTextAreaElement);
    const copyOrSelect = async (value: string, control: HTMLButtonElement, label: string) => {
      if (await copyText(value, control, announce)) return;
      manual.setAttribute('aria-label', label);
      manual.value = value;
      manual.hidden = false;
      manual.focus();
      manual.select();
    };
    const path = location.pathname.replace(/\/$/, '');
    const root = article.dataset.preview ?? path.replace(/\/v\/\d+$/, '');
    const selected = root + '/v/' + article.dataset.version;
    raw.href = (article.dataset.preview ? selected : path) + '/raw';
    raw.hidden = pin.hidden = false;
    delete button.dataset.pending;
    pin.addEventListener('click', async () => {
      try {
        let url = location.origin + selected;
        if (article.dataset.share) {
          const response = await fetch('/api/shares/link', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ shareId: article.dataset.share, number: Number(article.dataset.version) }),
          });
          if (!response.ok) throw Error();
          url = (await response.json()).url;
        }
        await copyOrSelect(url, pin, 'Version link to copy');
      } catch {
        announce('This version link is unavailable. Refresh to check access.');
      }
    });
    button.addEventListener('click', async () => {
      try {
        const response = await fetch(selected + '/raw', { redirect: 'error' });
        if (!response.ok) throw Error();
        const source = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer());
        await copyOrSelect(source, button, 'Source to copy');
      } catch {
        announce('Couldn’t load this version to copy.');
      }
    });
  }

  for (const copy of article.querySelectorAll<HTMLButtonElement>('.snippet button')) {
    const code = copy.parentElement!.querySelector('code')!;
    copy.hidden = false;
    copy.addEventListener('click', async () => {
      if (!(await copyText(code.textContent ?? '', copy, announce))) {
        window.getSelection()?.selectAllChildren(code);
      }
    });
  }
}
