import { fromMarkdown } from 'mdast-util-from-markdown';
import type { Nodes } from 'mdast';

export function parseMarkdown(source: string) {
  return fromMarkdown(source).children;
}

// mdast normalizes reference identifiers. Definitions apply document-wide,
// including to earlier links, and the first definition wins.
export function linkDefinitions(nodes: Nodes[]) {
  const urls = new Map<string, string>();
  function visit(node: Nodes) {
    if (node.type === 'definition' && !urls.has(node.identifier)) urls.set(node.identifier, node.url);
    if ('children' in node) node.children.forEach(visit);
  }
  nodes.forEach(visit);
  return urls;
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
