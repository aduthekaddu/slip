import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:https';
import { request } from 'node:http';
import { maxBytes, maxUploadBody } from '../src/lib/images.ts';
import { markShareResponse } from '../src/lib/server/share-response.ts';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';

export async function secureOrigin(home: string, port: number) {
  const ca = join(home, 'ca.crt');
  const run = (...args: string[]) => execFileSync('openssl', args, { cwd: home, stdio: 'ignore' });
  run(
    'req',
    '-new',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-x509',
    '-days',
    '1',
    '-subj',
    '/CN=Slip test CA',
    '-addext',
    'basicConstraints=critical,CA:TRUE',
    '-keyout',
    'ca.key',
    '-out',
    ca,
  );
  run(
    'req',
    '-new',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-subj',
    '/CN=127.0.0.1',
    '-keyout',
    'server.key',
    '-out',
    'server.csr',
  );
  writeFileSync(join(home, 'extensions'), 'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n');
  run(
    'x509',
    '-req',
    '-in',
    'server.csr',
    '-CA',
    ca,
    '-CAkey',
    'ca.key',
    '-CAcreateserial',
    '-days',
    '1',
    '-out',
    'server.crt',
    '-extfile',
    'extensions',
  );
  setDefaultCACertificates([...getCACertificates('default'), readFileSync(ca, 'utf8')]);
  for (const dir of ['.pki', '.local/share/pki']) {
    const db = join(home, dir, 'nssdb');
    mkdirSync(db, { recursive: true });
    execFileSync('certutil', ['-N', '--empty-password', '-d', 'sql:' + db]);
    execFileSync('certutil', ['-A', '-d', 'sql:' + db, '-n', 'Slip', '-t', 'C,,', '-i', ca]);
  }
  let peerPort: number | undefined;
  const server = createServer(
    { key: readFileSync(join(home, 'server.key')), cert: readFileSync(join(home, 'server.crt')) },
    (req, res) => {
      res.on('finish', () => appendFileSync(join(home, '..', 'proxy.log'), res.statusCode + '\n'));
      if (req.headers.host !== '127.0.0.1:' + req.socket.localPort) return res.writeHead(421).end();
      const peer = req.headers['x-test-peer'] === '1';
      const limit = req.headers['x-test-file-only'] === '1' ? maxBytes : maxUploadBody;
      delete req.headers['x-test-file-only'];
      for (const name of Object.keys(req.headers)) {
        if (name === 'forwarded' || name.startsWith('x-forwarded-')) delete req.headers[name];
      }
      delete req.headers['x-test-peer'];
      if (peer && !peerPort) return res.writeHead(503).end();
      function forward(body?: Buffer) {
        const upstream = request(
          {
            hostname: '127.0.0.1',
            port: peer ? peerPort : port,
            path: req.url,
            method: req.method,
            headers: { ...req.headers, 'x-forwarded-proto': 'https' },
          },
          (reply) => {
            res.writeHead(reply.statusCode!, reply.headers);
            reply.pipe(res);
          },
        );
        upstream.on('error', () => res.writeHead(502).end());
        if (body) upstream.end(body);
        else req.pipe(upstream);
      }
      if (req.method !== 'POST' || req.url?.split('?')[0] !== '/api/shares/uploads') return forward();

      // Count the actual multipart body, including requests without Content-Length.
      // Do not open an upstream request until the entire upload fits.
      const parts: Buffer[] = [];
      let bytes = 0;
      req.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes <= limit) parts.push(chunk);
      });
      req.on('end', () => {
        res.setHeader('x-test-upload-bytes', bytes);
        if (bytes <= limit) return forward(Buffer.concat(parts));
        const headers = new Headers({ 'Content-Type': 'application/json' });
        markShareResponse(headers);
        res.writeHead(413, Object.fromEntries(headers)).end(JSON.stringify({ code: 'retry' }));
      });
    },
  );
  await new Promise<void>((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('HTTPS listener unavailable');
  return {
    routePeer(port: number) { peerPort = port; },
    origin: 'https://127.0.0.1:' + address.port,
    env: {
      PLAYWRIGHT_BROWSERS_PATH:
        process.env.PLAYWRIGHT_BROWSERS_PATH ??
        join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'ms-playwright'),
      HOME: home,
      TMPDIR: home,
      XDG_DATA_HOME: join(home, '.local/share'),
      NODE_EXTRA_CA_CERTS: ca,
    },
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
