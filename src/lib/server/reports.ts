type Reference = { slug: string; version: number };

const deliveries = new Map<string, Promise<boolean>>();
export const receiptSeconds = 300;

export function delivery(reference: Reference, requestId: string, receiver?: string) {
  const key = [reference.slug, reference.version, requestId].join('/');
  const previous = deliveries.get(key);
  if (previous || !receiver) return previous ?? false;
  if (deliveries.size >= 1024) return false;

  const result = fetch(receiver, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(reference),
  }).then(response => response.status === 204, () => false);
  deliveries.set(key, result);
  result.then(received => {
    if (!received) deliveries.delete(key);
    else setTimeout(() => deliveries.delete(key), receiptSeconds * 1000).unref();
  });
  return result;
}
