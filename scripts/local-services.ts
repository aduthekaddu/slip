import { Socket } from 'node:net';

// Test preload for the standalone process, including its restarts and peer.
// Check at connect time so redirects and database clients follow the same rule.
const ports = new Set<string>();
for (const endpoint of [process.env.DATABASE_URL, process.env.SUPABASE_URL, process.env.SLIP_REPORT_URL]) {
  if (!endpoint) continue;
  const url = new URL(endpoint);
  if (url.hostname !== '127.0.0.1' || !url.port) throw Error('Expected a disposable loopback service');
  ports.add(url.port);
}

Socket.prototype.connect = new Proxy(Socket.prototype.connect, {
  apply(connect, socket, args) {
    // net.connect passes normalized arguments as an array. Direct callers may use port, host.
    const [target, host] = Array.isArray(args[0]) ? args[0] : args;
    const address = typeof target === 'object' ? target : { host, port: target };
    if (address.host !== '127.0.0.1' || !ports.has(String(address.port))) {
      // Fail the process even if the client would otherwise retry or swallow the error.
      process.exit(70);
    }
    return Reflect.apply(connect, socket, args);
  },
});
