import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

type Reference = { slug: string; version: number };

// Compare in memory. Even the test endpoint only returns counters.
export async function startReceiver(restart: () => Promise<void>) {
  const control = '/control/' + randomUUID();
  let expected: Reference | undefined;
  let unavailable = false;
  let attempts = 0;
  let counts = { attempts: 0, received: 0, invalid: 0 };
  const server = createServer(async (req, res) => {
    const reply = (status: number) => res.writeHead(status).end();
    if (req.url !== control) attempts++;
    if (req.method !== 'POST') return reply(405);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    try {
      const data = JSON.parse(Buffer.concat(chunks).toString());
      if (req.url === control) {
        if (data.restart) await restart();
        if (data.reset) {
          expected = undefined;
          counts = { attempts: 0, received: 0, invalid: 0 };
        }
        if (data.expected) expected = data.expected;
        unavailable = data.unavailable ?? unavailable;
        return res.end(JSON.stringify(counts));
      }
      counts.attempts++;
      if (
        req.url !== '/report' ||
        !req.headers['content-type']?.startsWith('application/json') ||
        Object.keys(req.headers).some((name) =>
          !['host', 'connection', 'content-length', 'content-type', 'accept', 'accept-encoding',
            'accept-language', 'sec-fetch-mode', 'user-agent'].includes(name)) ||
        !expected || Object.keys(data).length !== 2 ||
        data.slug !== expected.slug || data.version !== expected.version
      ) {
        counts.invalid++;
        return reply(400);
      }
      if (unavailable) return reply(503);
      counts.received++;
      return reply(204);
    } catch {
      counts.invalid++;
      return reply(400);
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('No local receiver');
  const origin = 'http://127.0.0.1:' + address.port;
  return {
    attempts: () => attempts,
    url: origin + '/report',
    control: origin + control,
    stop: () => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}

export async function receiver(settings: { expected?: Reference; unavailable?: boolean; reset?: boolean; restart?: boolean } = {}) {
  const url = new URL(process.env.SLIP_REPORT_CONTROL!);
  if (url.hostname !== '127.0.0.1' || url.protocol !== 'http:') throw Error('Local receiver required');
  const response = await fetch(url, { method: 'POST', body: JSON.stringify(settings), redirect: 'error' });
  if (!response.ok) throw Error('Receiver control unavailable');
  return response.json();
}
