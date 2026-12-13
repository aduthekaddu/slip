import { fromMarkdown } from 'mdast-util-from-markdown';
import type { Nodes } from 'mdast';

export function parseMarkdown(source: string) {
  return fromMarkdown(source).children;
}

// Only application constants can become element names.
export function tagFor(node: Nodes) {
  switch (node.type) {
    case 'heading':
      return `h${node.depth}` as const;
    case 'paragraph':
      return 'p';
    case 'strong':
      return 'strong';
    case 'emphasis':
      return 'em';
    case 'blockquote':
      return 'blockquote';
    case 'list':
      return node.ordered ? 'ol' : 'ul';
    case 'listItem':
      return 'li';
    default:
      return 'span';
  }
}

export function destination(value: string) {
  if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
}
