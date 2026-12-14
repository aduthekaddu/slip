import { fromMarkdown } from 'mdast-util-from-markdown';
import type { Nodes } from 'mdast';
export type Slot = { slot: number; alt: string };
export type Attachment = Slot &
  ({ fileId: string; digest: string; imageId?: never } | { imageId: string; fileId?: never; digest?: never });
export type DisplayImage = Slot & {
  imageId: string;
  width: number;
  height: number;
  position: number;
  ending: number;
};
export const maxBytes = 5 * 1024 * 1024;
export const maxUploadBody = maxBytes + 16 * 1024; // Multipart fields and boundaries.
export const maxPixels = 20_000_000;
export const allowedTypes = ['image/png', 'image/jpeg', 'image/webp'];

export function marker({ slot, alt }: Slot) {
  return '![' + alt.replace(/[\\[\]]/g, '\\$&') + '](slip:' + slot + ')';
}
export function markers(source: string, markdown = false) {
  const positions = new Set<number>();
  function visit(node: Nodes) {
    if (node.type === 'image' && node.position) positions.add(node.position.start.offset!);
    if ('children' in node) node.children.forEach(visit);
  }
  if (markdown && source.includes('](slip:')) visit(fromMarkdown(source));

  return Array.from(source.matchAll(/!\[((?:\\.|[^\\\[\]\r\n])*)\]\(slip:([1-9]\d{0,8})\)/g), (m) => ({
    slot: Number(m[2]),
    alt: m[1].replace(/\\([\\[\]])/g, '$1'),
    position: m.index,
    ending: m.index + m[0].length,
  })).filter((m) => !markdown || positions.has(m.position));
}
export const errors = {
  size: 'Keep each screenshot at or below 5 MiB.',
  format: 'Choose a readable PNG, JPEG or WebP image.',
  pixels: 'Choose an image with at most 20 million pixels.',
  count: 'A version can have up to eight screenshots.',
  missing: 'Screenshot unavailable on this device. Reselect the file or remove it.',
  marker: 'Check the screenshot reference in your note. Use each number once.',
  retry: 'Couldn’t upload this screenshot. Retry Publish.',
  rate_limited: 'Too many uploads. Wait a few minutes and retry Publish.',
};
