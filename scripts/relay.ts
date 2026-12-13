// A disposable loopback proxy for observing the boundary between SQL and Storage.
// Only the runner can arm the next pause. Proxy responses always come from local Supabase.
import { createServer, request } from 'node:http';
import { randomUUID } from 'node:crypto';

export async function storageRelay(origin: string) {
  const target = new URL(origin);
  if (target.hostname !== '127.0.0.1' || target.protocol !== 'http:') throw Error('Loopback stack required');
  const control = '/control/' + randomUUID() + '/';
  let next = '',
    waiting = false;
  let gate = Promise.withResolvers<void>();
  const server = createServer(async (req, res) => {
    const path = req.url ?? '';
    if (path.startsWith(control)) {
      const command = path.slice(control.length);
      if (command === 'status') {
        res.end(waiting ? 'paused' : 'idle');
        return;
      }
      if (command === 'release') {
        waiting = false;
        next = '';
        gate.resolve();
      } else if (!waiting) {
        next = command;
        gate = Promise.withResolvers<void>();
      }
      res.end();
      return;
    }
    const operation = path.startsWith('/storage/v1/object/')
      ? req.method === 'DELETE'
        ? 'delete'
        : req.method === 'POST' && !path.startsWith('/storage/v1/object/list/')
          ? 'upload'
          : ''
      : '';
    const timing = operation && next.startsWith(operation + '-') ? next : '';
    if (timing) next = '';
    async function pause() {
      waiting = true;
      const timeout = setTimeout(() => gate.resolve(), 30000);
      await gate.promise;
      clearTimeout(timeout);
      waiting = false;
    }
    if (timing.endsWith('-request')) await pause();
    if (res.destroyed) return;
    const upstream = request(
      {
        host: target.hostname,
        port: target.port,
        method: req.method,
        path,
        headers: { ...req.headers, host: target.host },
      },
      async (response) => {
        if (timing.endsWith('-reply')) await pause();
        if (res.destroyed) {
          response.resume();
          return;
        }
        if (timing.endsWith('-drop')) {
          response.resume();
          res.destroy();
          return;
        }
        res.writeHead(response.statusCode!, response.headers);
        response.pipe(res);
      },
    );
    upstream.on('error', () => res.destroy());
    req.pipe(upstream);
  });
  await new Promise<void>((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Relay unavailable');
  const url = 'http://127.0.0.1:' + address.port;
  return {
    url,
    control: url + control,
    stop: () =>
      new Promise<void>((resolve) => {
        gate.resolve();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
