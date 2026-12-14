// Runs one slice's end-to-end cases against the built app, a disposable local
// Supabase stack, and its test inbox:
//   node scripts/verify.ts --slice 01 [--case <name>]...
// Writes report.json and app.log to a fresh directory outside the checkout and
// removes everything else the run creates, including after a failure or interrupt.
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, openSync, readdirSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import postgres from 'postgres';
import { startReceiver } from '../tests/support/receiver.ts';
import { storageRelay } from './relay.ts';
import { secureOrigin } from './loopback.ts';
import { storage, setup, bucket } from './bucket.ts';
import { seedLegacy, seedMarkdown } from '../tests/support/upgrade.ts';

type Secret = { category: string; value: string };
type Check = { name: string; ok: boolean; durationMs: number; detail: string };
type Stack = { storageKey?: string; apiUrl: string; dbUrl: string; mailpitUrl: string; publishableKey: string };
type RunOptions = {
  cwd: string;
  log: string;
  timeoutMs: number;
  env?: NodeJS.ProcessEnv;
  capture?: boolean;
  cleanup?: boolean;
};
type RunResult = { code: number | null; signal: string | null; stdout: string; error: string | null };
type TestOutcome = {
  title: string;
  expected: string[];
  observed: string[];
  outcome: string;
  durationMs: number;
  failure: string | null;
  location: string | null;
};
type CaseOutcome = {
  name: string;
  file: string;
  outcome: 'passed' | 'failed' | 'not run';
  durationMs: number;
  tests: TestOutcome[];
};
type ScanHit = { file: string; categories: string[] };
type Report = {
  slice: string;
  command: string;
  revision: string | null;
  dirty: boolean | null;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  exitCode: number;
  outcome: 'passed' | 'failed' | 'interrupted';
  interrupted: string | null;
  steps: Check[];
  preflight: Check[];
  cases: CaseOutcome[];
  cleanup: { peer?: string; receiver?: string; relay?: string; https?: string; app: string; stack: string; work: string };
  scan: { ok: boolean; hits: ScanHit[] };
  errors: string[];
};

// The parts of Playwright's JSON reporter output that the report uses.
type PwAnnotation = { type: string; description?: string };
type PwLocation = { file: string; line: number };
type PwError = { message?: string; location?: PwLocation };
type PwResult = {
  status?: string;
  duration?: number;
  error?: PwError;
  errors?: PwError[];
  errorLocation?: PwLocation;
  annotations?: PwAnnotation[];
};
type PwSpec = { title: string; file: string; tests: { annotations?: PwAnnotation[]; results: PwResult[] }[] };
type PwSuite = { title: string; specs?: PwSpec[]; suites?: PwSuite[] };
type PwReport = { suites?: PwSuite[]; errors?: PwError[] };

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const stackProject = 'slip-verify';
const excludedServices =
  'realtime,storage-api,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor,postgrest';
// Fixed ports below 32768 stay out of the ephemeral ranges that macOS, Linux, and Windows
// assign to outgoing connections, so another process's connection cannot take one.
const stackPorts: [string, number][] = [
  ['db.shadow_port', 25420],
  ['api.port', 25421],
  ['db.port', 25422],
  ['studio.port', 25423],
  ['local_smtp.port', 25424],
  ['analytics.port', 25427],
  ['db.pooler.port', 25429],
  ['edge_runtime.inspector_port', 25483],
];
const authLimits: [string, number][] = [
  ['auth.rate_limit.email_sent', 1000],
  ['auth.rate_limit.sign_in_sign_ups', 1000],
  ['auth.rate_limit.token_verifications', 1000],
  ['auth.rate_limit.token_refresh', 1000],
];
// The started services publish these on the host. If another process holds one, even as
// the local end of an outgoing connection, Docker can start the container without the forward.
const publishedPorts = ['api.port', 'db.port', 'local_smtp.port'];
const credentialKeys = [
  'ANON_KEY',
  'SERVICE_ROLE_KEY',
  'PUBLISHABLE_KEY',
  'SECRET_KEY',
  'JWT_SECRET',
  'DB_URL',
  'S3_PROTOCOL_ACCESS_KEY_ID',
  'S3_PROTOCOL_ACCESS_KEY_SECRET',
];
// Shorter values would match ordinary text and make the scan meaningless.
const minSecretLength = 8;
// A low publish limit, so a case can reach it in a few publishes. The tests read both.
const publishLimit = 5;
const publishWindowSeconds = 600;

const state = {
  receiver: null as Awaited<ReturnType<typeof startReceiver>> | null,
  reports: [] as string[],
  relay: null as Awaited<ReturnType<typeof storageRelay>> | null,
  secure: null as Awaited<ReturnType<typeof secureOrigin>> | null,
  slice: '',
  cases: [] as string[],
  command: '',
  runDir: '',
  workDir: '',
  stackDir: '',
  startedAt: new Date(),
  revision: null as string | null,
  dirty: null as boolean | null,
  steps: [] as Check[],
  preflight: [] as Check[],
  errors: [] as string[],
  credentials: [] as Secret[],
  children: new Set<ChildProcess>(),
  peer: null as ChildProcess | null,
  app: null as ChildProcess | null,
  stack: null as Stack | null,
  secret: randomBytes(32).toString('base64url'),
  fixture: '',
  stackUsed: false,
  interrupted: null as NodeJS.Signals | null,
  finishing: null as Promise<void> | null,
};

function usage(message: string): never {
  process.stderr.write(`${message}\nUsage: node scripts/verify.ts --slice <NN> [--case <name>]...\n`);
  process.exit(2);
}

function parseOptions(): { slice?: string; case?: string[] } {
  try {
    return parseArgs({
      options: { slice: { type: 'string' }, case: { type: 'string', multiple: true } },
      strict: true,
    }).values;
  } catch (error) {
    return usage(messageOf(error));
  }
}

function readOptions(): void {
  const values = parseOptions();
  const testsDir = join(repo, 'tests');
  const slices = readdirSync(testsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^slice-\d{2}$/.test(entry.name))
    .map((entry) => entry.name.slice('slice-'.length))
    .sort();
  if (!values.slice || !slices.includes(values.slice)) {
    usage(`Unknown slice: ${values.slice ?? '(none)'}. Known slices: ${slices.join(', ') || '(none)'}.`);
  }
  const known = readdirSync(join(testsDir, `slice-${values.slice}`))
    .filter((file) => file.endsWith('.spec.ts'))
    .map((file) => file.slice(0, -'.spec.ts'.length))
    .sort();
  if (!known.length) usage(`Slice ${values.slice} has no cases in tests/slice-${values.slice}/.`);
  const requested = [...new Set(values.case ?? [])];
  const unknown = requested.filter((name) => !known.includes(name));
  if (unknown.length) {
    usage(`Unknown case: ${unknown.join(', ')}. Known cases for slice ${values.slice}: ${known.join(', ')}.`);
  }
  state.slice = values.slice;
  state.cases = requested.length ? requested : known;
  state.command = commandLine(process.argv.slice(2));
}

// The command a reviewer can rerun, in its npm script form when npm started the run.
function commandLine(args: string[]): string {
  const script = process.env.npm_lifecycle_event;
  const scriptArgs = process.env.npm_lifecycle_script?.split(' ') ?? [];
  if (script && scriptArgs[0] === 'node' && scriptArgs[1] === 'scripts/verify.ts') {
    const own = scriptArgs.slice(2);
    if (own.every((arg, index) => args[index] === arg)) {
      const extra = args.slice(own.length);
      return `npm run ${script}${extra.length ? ` -- ${extra.join(' ')}` : ''}`;
    }
  }
  return ['node', 'scripts/verify.ts', ...args].join(' ');
}

function messageOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message}: ${error.cause.message}` : error.message;
}

function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

function say(line: string): void {
  process.stdout.write(`${redact(line, state.credentials)}\n`);
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// A recorded value can surface raw, JSON-escaped, HTML-escaped, or URL-encoded.
function forms(value: string): string[] {
  const all = [
    value,
    JSON.stringify(value).slice(1, -1),
    escapeHtml(value),
    encodeURIComponent(value),
    encodeURIComponent(encodeURIComponent(value)),
    new URLSearchParams({ q: value }).toString().slice(2),
  ];
  return [...new Set(all)].filter((form) => form.length >= minSecretLength);
}

function redact(text: string, secrets: Secret[]): string {
  const all = secrets.flatMap((secret) => forms(secret.value)).sort((a, b) => b.length - a.length);
  let result = text;
  for (const form of all) result = result.split(form).join('[redacted]');
  return result;
}

function redactDeep<T>(value: T, secrets: Secret[]): T {
  return JSON.parse(JSON.stringify(value), (_key, item: unknown) =>
    typeof item === 'string' ? redact(item, secrets) : item,
  ) as T;
}

function leaks(text: string, secrets: Secret[]): string[] {
  const categories = new Set<string>();
  for (const secret of secrets) {
    if (forms(secret.value).some((form) => text.includes(form))) categories.add(secret.category);
  }
  return [...categories].sort();
}

function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split('.');
  const last = keys.pop() as string;
  let node = target;
  for (const key of keys) {
    const next = node[key];
    if (typeof next !== 'object' || next === null || Array.isArray(next)) node[key] = {};
    node = node[key] as Record<string, unknown>;
  }
  node[last] = value;
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

// Freshly started services and released ports can take a moment to settle.
async function retry<T>(probe: () => Promise<T>, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await probe();
    } catch (error) {
      if (Date.now() >= deadline || state.finishing) throw error;
      await sleep(250);
    }
  }
}

function run(command: string, args: string[], options: RunOptions): Promise<RunResult> {
  return new Promise((done) => {
    if (state.finishing && !options.cleanup) {
      done({ code: null, signal: null, stdout: '', error: 'the run is stopping' });
      return;
    }
    const log = openSync(join(state.workDir, options.log), 'a');
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ['ignore', options.capture ? 'pipe' : log, log],
    });
    closeSync(log);
    if (!options.cleanup) state.children.add(child);
    let stdout = '';
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, options.timeoutMs);
    let settled = false;
    const settle = (result: RunResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      state.children.delete(child);
      done(result);
    };
    child.once('error', (error) => settle({ code: null, signal: null, stdout, error: error.message }));
    child.once('close', (code, signal) =>
      settle({ code, signal, stdout, error: timedOut ? `timed out after ${seconds(options.timeoutMs)}` : null }),
    );
  });
}

function describeExit(result: RunResult): string {
  if (result.error) return result.error;
  return result.signal ? `stopped by ${result.signal}` : `exit code ${result.code}`;
}

async function tail(log: string, lines = 15): Promise<string> {
  try {
    const text = stripAnsi(await readFile(join(state.workDir, log), 'utf8')).trimEnd();
    return text ? `Last lines of ${log}:\n${text.split('\n').slice(-lines).join('\n')}` : `${log} is empty.`;
  } catch {
    return `${log} is missing.`;
  }
}

// The CLI reads SUPABASE_* variables as config overrides, so leave the caller's out.
function cliEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('SUPABASE_')));
}

function supabase(args: string[], timeoutMs: number, extra: Partial<RunOptions> = {}): Promise<RunResult> {
  return run(join(repo, 'node_modules/.bin/supabase'), args, {
    cwd: state.stackDir,
    log: 'supabase.log',
    timeoutMs,
    env: cliEnv(),
    ...extra,
  });
}

async function step(name: string, action: () => Promise<string>, list = state.steps): Promise<boolean> {
  const started = Date.now();
  let check: Check;
  try {
    check = { name, ok: true, durationMs: 0, detail: await action() };
  } catch (error) {
    check = { name, ok: false, durationMs: 0, detail: messageOf(error) };
  }
  check.durationMs = Date.now() - started;
  list.push(check);
  const label = list === state.preflight ? `preflight: ${name}` : name;
  const detail = check.ok ? '' : `\n        ${check.detail.split('\n').join('\n        ')}`;
  say(`  ${check.ok ? 'ok  ' : 'FAIL'}  ${label} (${seconds(check.durationMs)})${detail}`);
  return check.ok;
}

function gitState(): void {
  const revision = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' });
  if (revision.status === 0) state.revision = revision.stdout.trim();
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' });
  if (status.status === 0) state.dirty = status.stdout.trim() !== '';
}

async function buildApp(origin: string): Promise<string> {
  const result = await run('npm', ['run', 'build'], { cwd: repo, env: { ...process.env, SLIP_ORIGIN: origin }, log: 'build.log', timeoutMs: 600_000 });
  if (result.code !== 0)
    throw new Error(`npm run build failed (${describeExit(result)}).\n${await tail('build.log')}`);
  return 'npm run build';
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => (port ? done(port) : fail(new Error('No free port for the app.'))));
    });
  });
}

function canListen(port: number): Promise<boolean> {
  return new Promise((done) => {
    const server = createServer();
    server.once('error', () => done(false));
    server.listen(port, '0.0.0.0', () => server.close(() => done(true)));
  });
}

async function checkStackPorts(): Promise<void> {
  const busy: string[] = [];
  for (const [path, port] of stackPorts) {
    if (!publishedPorts.includes(path)) continue;
    const free = await retry(async () => {
      if (!(await canListen(port))) throw new Error('busy');
      return true;
    }, 5_000).catch(() => false);
    if (!free) busy.push(`${port} (${path})`);
  }
  if (busy.length) {
    throw new Error(
      `Another process holds port ${busy.join(', ')}, which the stack publishes. Free it and rerun.`,
    );
  }
}

const legacy = () => state.slice === '02' && state.cases.includes('upgrade-01');
const upgrading = () => state.slice === '03' && state.cases.includes('upgrade-02');
const original = ['20261211164142_publish_text.sql', '20261212120000_publish_receipts.sql'];

async function startStack(origin: string): Promise<string> {
  const config = JSON.parse(await readFile(join(repo, 'supabase/config.json'), 'utf8')) as Record<string, unknown>;
  setPath(config, 'project_id', stackProject);
  for (const [path, port] of stackPorts) setPath(config, path, port);
  setPath(config, 'storage.enabled', state.secure !== null);
  if (state.secure !== null) {
    setPath(config, 'auth.email.enable_confirmations', true);
  }
  setPath(config, 'auth.site_url', origin);
  setPath(config, 'auth.additional_redirect_urls', [`${origin}/**`]);
  for (const [path, limit] of authLimits) setPath(config, path, limit);
  await mkdir(join(state.stackDir, 'supabase'), { recursive: true });
  await writeFile(join(state.stackDir, 'supabase/config.json'), `${JSON.stringify(config, null, 2)}\n`);
  if (existsSync(join(repo, 'supabase/migrations'))) {
    await cp(join(repo, 'supabase/migrations'), join(state.stackDir, 'supabase/migrations'), {
      recursive: true,
      filter: (path) =>
        (!legacy() && !upgrading()) ||
        !path.endsWith('.sql') ||
        original.includes(basename(path)) ||
        (upgrading() && basename(path) === '20261213010000_markdown_and_my_shares.sql'),
    });
  }

  await supabase(['stop', '--project-id', stackProject, '--no-backup'], 120_000);
  await checkStackPorts();
  state.stackUsed = true;
  const started = await supabase(
    [
      'start',
      '--workdir',
      state.stackDir,
      '-x',
      state.secure !== null
        ? excludedServices.replace('storage-api,', '').replace(',postgrest', '')
        : excludedServices,
    ],
    900_000,
  );
  if (started.code !== 0) {
    throw new Error(`supabase start failed (${describeExit(started)}).\n${await tail('supabase.log')}`);
  }
  const status = await supabase(['status', '--workdir', state.stackDir, '-o', 'json'], 60_000, { capture: true });
  let values: Record<string, unknown>;
  try {
    const json = status.stdout.slice(status.stdout.indexOf('{'), status.stdout.lastIndexOf('}') + 1);
    values = JSON.parse(json) as Record<string, unknown>;
  } catch {
    throw new Error(`supabase status printed no JSON (${describeExit(status)}).\n${await tail('supabase.log')}`);
  }
  for (const key of credentialKeys) {
    const value = values[key];
    if (typeof value === 'string' && value.length >= minSecretLength) {
      state.credentials.push({ category: 'credential', value });
    }
  }
  const read = (...keys: string[]): string => {
    for (const key of keys) {
      const value = values[key];
      if (typeof value === 'string' && value) return value;
    }
    throw new Error(`supabase status has no ${keys.join(' or ')}.`);
  };
  state.stack = {
    storageKey: state.secure !== null ? read('SERVICE_ROLE_KEY') : undefined,
    apiUrl: read('API_URL'),
    dbUrl: read('DB_URL'),
    mailpitUrl: read('MAILPIT_URL', 'INBUCKET_URL'),
    publishableKey: read('PUBLISHABLE_KEY', 'ANON_KEY'),
  };
  if (legacy()) {
    const fixture = await seedLegacy(state.stack, read('SERVICE_ROLE_KEY'), state.secret);
    for (const value of [fixture.token, fixture.latest, fixture.pending.source, fixture.publicSource]) {
      state.credentials.push({ category: 'legacy fixture', value });
    }
    state.fixture = JSON.stringify(fixture);
  }
  return `project ${stackProject}: API ${state.stack.apiUrl}, inbox ${state.stack.mailpitUrl}`;
}

type Mode = 'normal' | 'limited' | 'queue' | 'peer';

function appEnv(origin: string, port: number, stack: Stack, mode: Mode): NodeJS.ProcessEnv {
  const secret = state.secret;
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    HOST: '127.0.0.1',
    PORT: String(port),
    SLIP_ORIGIN: origin,
    SUPABASE_URL: state.relay?.url ?? stack.apiUrl,
    SLIP_STORAGE_KEY: stack.storageKey,
    SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
    DATABASE_URL: stack.dbUrl,
    SLIP_SECRET: secret,
  };
  if (state.slice === '04') {
    env.NODE_ENV = 'production';
    env.NODE_OPTIONS = '--import=./scripts/require-release.ts --import=./scripts/local-services.ts';
    env.SLIP_APP_REGION = 'local';
    env.SLIP_SUPABASE_REGION = 'local';
    if (mode === 'queue' || mode === 'peer') env.SLIP_REPORT_MODE = 'queue';
    else env.SLIP_REPORT_URL = state.receiver!.url;
  }
  const limited = mode === 'limited';
  if (limited || state.slice !== '04') {
    env.SLIP_UNLOCK_LIMIT = '2';
    env.SLIP_UPLOAD_LIMIT = limited ? '2' : '14';
    env.SLIP_PUBLISH_LIMIT = limited ? '2' : String(publishLimit);
    env.SLIP_PUBLISH_WINDOW_SECONDS = String(publishWindowSeconds);
  }
  return env;
}

async function checkRelease(env: NodeJS.ProcessEnv): Promise<string> {
  const required = [
    'SLIP_ORIGIN', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SLIP_SECRET',
    'SLIP_STORAGE_KEY', 'DATABASE_URL', 'SLIP_APP_REGION', 'SLIP_SUPABASE_REGION', 'SLIP_REPORT_URL',
  ];
  const invalid = [
    ...required.map((key) => ({ [key]: '' })),
    { SLIP_SUPABASE_REGION: 'elsewhere' },
    { SLIP_REPORT_URL: 'https://example.invalid/report' },
    { SLIP_REPORT_MODE: 'queue' },
    { SLIP_REPORT_MODE: 'unknown', SLIP_REPORT_URL: '' },
    { SLIP_REPORT_MODE: 'unknown' },
  ];
  // Load the real startup command without opening a second listener.
  const valid = [{}, { SLIP_REPORT_MODE: 'queue', SLIP_REPORT_URL: '' }];
  for (const override of [...valid, ...invalid]) {
    const result = await run('npm', ['start', '--silent'], {
      cwd: repo, log: 'startup.log', timeoutMs: 15000,
      env: { ...env, ...override, NODE_OPTIONS: '', ASTRO_NODE_AUTOSTART: 'disabled' },
    });
    const key = Object.keys(override)[0];
    if (valid.includes(override)) {
      if (result.code !== 0) throw Error('Valid startup failed');
    } else if (result.code !== 1) throw Error('Expected startup to reject ' + key);
  }
  return 'Accepted loopback and queue. Rejected missing, mixed, unknown or external delivery settings and region mismatch.';
}

async function startApp(origin: string, port: number, stack: Stack, mode: Mode = 'normal'): Promise<string> {
  const env = appEnv(origin, port, stack, mode);
  if (state.finishing) throw new Error('the run is stopping');
  const log = openSync(join(state.runDir, 'app.log'), 'a');
  const app = spawn(process.execPath, [join(repo, 'dist/server/entry.mjs')], {
    cwd: repo,
    env,
    stdio: ['ignore', log, log],
  });
  closeSync(log);
  app.once('exit', code => {
    if (code === 70) state.errors.push('Standalone tried to connect outside its disposable services.');
  });
  const peer = mode === 'peer';
  if (peer) {
    state.peer = app;
    state.secure!.routePeer(port);
  } else state.app = app;

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && !state.finishing) {
    if (app.exitCode !== null || app.signalCode !== null) {
      throw new Error(`The app exited (${app.exitCode ?? app.signalCode}) before it answered. See app.log.`);
    }
    try {
      const response = await fetch(`${origin}/`, {
        headers: peer ? { 'x-test-peer': '1' } : {},
        signal: AbortSignal.timeout(2_000),
      });
      await response.arrayBuffer();
      if (response.status === 200) return `node dist/server/entry.mjs answered GET / with 200 at ${origin}`;
    } catch {
      // Not listening yet.
    }
    await sleep(200);
  }
  throw new Error('The app did not answer GET / with 200 within 30 s. See app.log.');
}

async function runPreflight(origin: string, stack: Stack): Promise<void> {
  await step(
    'editor loads',
    async () => {
      const response = await fetch(`${origin}/`);
      const html = await response.text();
      if (response.status !== 200 || !html.includes('Your note')) {
        throw new Error(`GET / returned ${response.status} without the Your note editor.`);
      }
      return 'GET / returned 200 with the Your note editor';
    },
    state.preflight,
  );
  await step(
    'Postgres answers',
    () =>
      retry(async () => {
        const sql = postgres(stack.dbUrl, { max: 1, connect_timeout: 5, onnotice: () => {} });
        try {
          const rows = await sql`select 1 as one`;
          if (rows[0]?.one !== 1) throw new Error('select 1 did not return 1.');
        } finally {
          await sql.end({ timeout: 5 });
        }
        return 'select 1 returned 1';
      }),
    state.preflight,
  );
  await step(
    'test inbox answers',
    () =>
      retry(async () => {
        const response = await fetch(`${stack.mailpitUrl}/api/v1/info`);
        const info = (await response.json()) as { Version?: unknown };
        if (response.status !== 200 || typeof info.Version !== 'string') {
          throw new Error(`Mailpit /api/v1/info returned ${response.status}.`);
        }
        return `Mailpit ${info.Version} answered /api/v1/info`;
      }),
    state.preflight,
  );
}

async function runCases(origin: string, stack: Stack, cases: string[]): Promise<void> {
  const sensitiveFile = join(state.workDir, 'sensitive.jsonl');
  const report = join(state.workDir, 'playwright-' + state.reports.length + '.json');
  state.reports.push(report);
  const files = cases.map((name) => `tests/slice-${state.slice}/${name}.spec.ts`);
  say(`  run   ${cases.join(', ')}`);
  const result = await run(
    join(repo, 'node_modules/.bin/playwright'),
    ['test', '--config', join(repo, 'playwright.config.ts'), ...files],
    {
      cwd: repo,
      log: 'playwright.log',
      timeoutMs: 1_800_000,
      env: {
        ...process.env,
        FORCE_COLOR: '0',
        ...state.secure?.env,
        SLIP_STORAGE_KEY: stack.storageKey,
        SUPABASE_URL: state.relay?.url ?? stack.apiUrl,
        SLIP_RELAY: state.relay?.control,
        SLIP_BASE_URL: origin,
        SLIP_UPGRADE_FIXTURE: state.fixture,
        SLIP_PLAYWRIGHT_REPORT: report,
        SLIP_REPORT_CONTROL: state.receiver?.control,
        SLIP_PLAYWRIGHT_OUTPUT: join(state.workDir, 'test-results'),
        SLIP_SENSITIVE_FILE: sensitiveFile,
        MAILPIT_URL: stack.mailpitUrl,
        DATABASE_URL: stack.dbUrl,
        SLIP_SECRET: state.secret,
        SLIP_PUBLISH_LIMIT: String(publishLimit),
      },
    },
  );
  if (result.code !== 0) state.errors.push(`Playwright ${describeExit(result)}.`);
}

async function execute(): Promise<void> {
  gitState();
  const port = await freePort();
  if (['03', '04'].includes(state.slice)) state.secure = await secureOrigin(state.workDir, port);
  const origin = state.secure?.origin ?? `http://127.0.0.1:${port}`;
  if (!(await step('build', () => buildApp(origin)))) return;
  if (state.slice === '04') {
    state.receiver = await startReceiver(async () => {
      await stopApp();
      await startApp(origin, port, state.stack!, 'queue');
    });
    state.credentials.push({ category: 'receiver', value: state.receiver.control });
  }
  state.credentials.push({ category: 'credential', value: state.secret });
  if (!(await step('stack', () => startStack(origin)))) return;
  const stack = state.stack;
  if (!stack) return;
  if (
    legacy() &&
    !(await step('migrate 01', async () => {
      await cp(join(repo, 'supabase/migrations'), join(state.stackDir, 'supabase/migrations'), {
        recursive: true,
      });
      const result = await supabase(['migration', 'up', '--local', '--workdir', state.stackDir], 120_000);
      if (result.code !== 0) throw Error('Local migration failed');
      return 'Local Auth account and original receipts seeded before pending migrations';
    }))
  )
    return;
  for (const name of legacy() ? ['upgrade 02', 'repeat upgrade 02'] : ['upgrade 02']) {
    if (
      !(await step(name, async () => {
        const result = await run('npm', ['run', 'upgrade:02'], {
          cwd: repo,
          log: 'upgrade.log',
          timeoutMs: 60_000,
          env: { ...process.env, DATABASE_URL: stack.dbUrl, SLIP_SECRET: state.secret },
        });
        if (result.code !== 0) throw Error('Offline upgrade failed: ' + describeExit(result));
        return 'Server upgrade completed';
      }))
    )
      return;
  }
  if (
    upgrading() &&
    !(await step('migrate 02', async () => {
      const fixture = await seedMarkdown(stack, stack.storageKey!, state.secret);
      for (const value of [fixture.token, fixture.email, fixture.pending.source, fixture.edit.source]) {
        state.credentials.push({ category: 'legacy fixture', value });
      }
      state.fixture = JSON.stringify(fixture);
      await cp(join(repo, 'supabase/migrations'), join(state.stackDir, 'supabase/migrations'), {
        recursive: true,
      });
      const result = await supabase(['migration', 'up', '--local', '--workdir', state.stackDir], 120_000);
      if (result.code !== 0) throw Error('Local migration failed');
      return 'Migrated 02 link, Markdown, quota and receipts';
    }))
  )
    return;
  if (state.secure) {
    state.relay = await storageRelay(stack.apiUrl);
    state.credentials.push({ category: 'relay', value: state.relay.control });
  }
  if (state.cases.includes('standalone') &&
      !(await step('release settings', () => checkRelease(appEnv(origin, port, stack, 'normal'))))) return;
  if (!(await step('app', () => startApp(origin, port, stack)))) return;
  await runPreflight(origin, stack);
  if (state.secure && stack.storageKey) {
    const key = stack.storageKey;
    await step(
      'private Storage',
      async () => {
        if (!stack.apiUrl.startsWith('http://127.0.0.1:')) throw Error('Local stack required');
        await setup(stack.apiUrl, key);
        const files = await setup(stack.apiUrl, key);
        const sample = randomBytes(32),
          path = 'probe/' + randomBytes(16).toString('hex');
        if ((await files.upload(path, sample, { contentType: 'image/png' })).error) throw Error('Upload failed');
        const { data } = await files.download(path);
        if (!data || !sample.equals(Buffer.from(await data.arrayBuffer()))) throw Error('Download failed');
        if (!(await storage(stack.apiUrl, stack.publishableKey).from(bucket).download(path)).error)
          throw Error('Anonymous read');
        if ((await files.remove([path])).error || (await files.download(path)).data) throw Error('Removal failed');
        return 'Private upload, equal bytes, anonymous denial, removal';
      },
      state.preflight,
    );
    await step(
      'HTTPS and confirmed identities',
      async () => {
        const result = await run(process.execPath, ['tests/support/confirmed.ts'], {
          cwd: repo,
          log: 'confirmed.log',
          timeoutMs: 90000,
          env: {
            ...process.env,
            ...state.secure!.env,
            SLIP_BASE_URL: origin,
            DATABASE_URL: stack.dbUrl,
            MAILPIT_URL: stack.mailpitUrl,
          },
        });
        if (result.code !== 0) throw Error('HTTPS or confirmed account probe failed');
        return 'Two distinct pending accounts confirmed via inbox, secure HTTP-only Lax sessions';
      },
      state.preflight,
    );
  }
  if (!state.preflight.every((check) => check.ok)) return;
  const queue = state.cases.filter(name => name === 'ingress' || name === 'report-restart' || name.startsWith('report-queue'));
  const normal = state.cases.filter(name => name !== 'request-limits' && !queue.includes(name));
  if (normal.length) await runCases(origin, stack, normal);
  if (queue.length && !state.finishing) {
    const attempts = state.receiver!.attempts();
    await stopApp();
    if (!(await step('report queue', () => startApp(origin, port, stack, 'queue')))) return;
    if (queue.includes('report-queue') &&
        !(await step('queue peer', async () => startApp(origin, await freePort(), stack, 'peer')))) return;
    await runCases(origin, stack, queue);
    await step('local reports', async () => {
      const after = state.receiver!.attempts();
      if (normal.includes('public-report') && !attempts) throw Error('Missing receiver positive control.');
      if (after !== attempts) throw Error('Queue sent an outbound report.');
      return `Receiver attempts before queue: ${attempts}. After queue: ${after}.`;
    });
  }
  if (state.cases.includes('request-limits') && !state.finishing) {
    await stopApp();
    if (await step('low limits', () => startApp(origin, port, stack, 'limited'))) {
      await runCases(origin, stack, ['request-limits']);
    }
  }
}

async function stopApp(app = state.app): Promise<string> {
  if (!app) return 'not started';
  if (app.exitCode === null && app.signalCode === null) {
    const exited = new Promise((done) => app.once('exit', done));
    app.kill('SIGTERM');
    const force = setTimeout(() => app.kill('SIGKILL'), 5_000);
    await exited;
    clearTimeout(force);
  }
  return 'stopped';
}

// Containers, volumes, and networks that the CLI labelled with this project ID.
function leftovers(): string[] | null {
  const label = `label=com.supabase.cli.project=${stackProject}`;
  const lists = [
    ['ps', '-a', '--filter', label, '--format', '{{.Names}}'],
    ['volume', 'ls', '--filter', label, '--format', '{{.Name}}'],
    ['network', 'ls', '--filter', label, '--format', '{{.Name}}'],
  ];
  const names: string[] = [];
  for (const args of lists) {
    const result = spawnSync('docker', args, { encoding: 'utf8' });
    if (result.status !== 0) return null;
    names.push(...result.stdout.split('\n').filter(Boolean));
  }
  return names;
}

async function stopStack(): Promise<string> {
  if (!state.stackUsed) return 'not started';
  const result = await supabase(['stop', '--workdir', state.stackDir, '--no-backup'], 120_000, { cleanup: true });
  if (result.code !== 0) return `supabase stop failed (${describeExit(result)})`;
  const left = leftovers();
  if (left === null) return 'stopped; Docker could not list leftovers';
  return left.length ? `left behind: ${left.join(', ')}` : 'removed';
}

async function recordedSecrets(): Promise<Secret[]> {
  const file = join(state.workDir, 'sensitive.jsonl');
  if (!existsSync(file)) {
    if (state.reports.length) state.errors.push('Missing fixture scan inputs.');
    return [];
  }
  const secrets: Secret[] = [];
  for (const line of (await readFile(file, 'utf8')).split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as Partial<Secret>;
      if (typeof entry.category === 'string' && typeof entry.value === 'string') {
        secrets.push({ category: entry.category, value: entry.value });
        continue;
      }
    } catch {
      // Reported below.
    }
    state.errors.push('sensitive.jsonl has an unreadable line, so the scan cannot be trusted.');
  }
  if (state.reports.length && !secrets.length) state.errors.push('Empty fixture scan inputs.');
  return secrets;
}

function walk(
  suites: PwSuite[],
  titles: string[],
  visit: (spec: PwSpec, titles: string[]) => void,
  top = true,
): void {
  for (const suite of suites) {
    // Top-level suites are files; nested suites are describe blocks.
    const path = top ? titles : [...titles, suite.title];
    for (const spec of suite.specs ?? []) visit(spec, path);
    walk(suite.suites ?? [], path, visit, false);
  }
}

async function collectCases(secrets: Secret[]): Promise<{ cases: CaseOutcome[]; errors: string[] }> {
  const errors: string[] = [];
  const clean = (text: string): string => redact(stripAnsi(text), secrets).trim();
  const report: Required<PwReport> = { suites: [], errors: [] };
  for (const file of state.reports) {
    try {
      const result = JSON.parse(await readFile(file, 'utf8')) as PwReport;
      report.suites.push(...(result.suites ?? []));
      report.errors.push(...(result.errors ?? []));
    } catch {
      errors.push(clean(`Playwright report missing or invalid.\n${await tail('playwright.log')}`));
    }
  }
  for (const error of report.errors ?? []) errors.push(clean(`Playwright: ${error.message ?? 'unknown error'}`));

  const byCase = new Map<string, TestOutcome[]>();
  walk(report.suites ?? [], [], (spec, titles) => {
    const name = basename(spec.file).replace(/\.spec\.ts$/, '');
    const outcomes = byCase.get(name) ?? [];
    for (const test of spec.tests) {
      const result = test.results.at(-1);
      const seen = new Set<string>();
      const annotations = [...(result?.annotations ?? []), ...(test.annotations ?? [])].filter((annotation) => {
        const key = `${annotation.type}\n${annotation.description ?? ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const pick = (type: string): string[] =>
        annotations
          .filter((annotation) => annotation.type === type)
          .map((annotation) => annotation.description ?? '');
      const error = result?.error ?? result?.errors?.[0];
      const where = result?.errorLocation ?? error?.location;
      const failed = result !== undefined && result.status !== 'passed';
      outcomes.push({
        title: [...titles, spec.title].join(' › '),
        expected: pick('expected'),
        observed: pick('observed'),
        outcome: result?.status ?? 'not run',
        durationMs: result?.duration ?? 0,
        failure: failed && error?.message ? clean(error.message) : null,
        location: failed && where ? `${relative(repo, where.file)}:${where.line}` : null,
      });
    }
    byCase.set(name, outcomes);
  });

  const cases = state.cases.map((name): CaseOutcome => {
    const tests = byCase.get(name) ?? [];
    const passed = tests.length > 0 && tests.every((test) => test.outcome === 'passed');
    return {
      name,
      file: `tests/slice-${state.slice}/${name}.spec.ts`,
      outcome: tests.length === 0 ? 'not run' : passed ? 'passed' : 'failed',
      durationMs: tests.reduce((total, test) => total + test.durationMs, 0),
      tests,
    };
  });
  return { cases, errors };
}

async function scanLogs(secrets: Secret[]): Promise<ScanHit[]> {
  const hits: ScanHit[] = [];
  for (const file of state.secure ? ['app.log', 'proxy.log'] : ['app.log']) {
    const path = join(state.runDir, file);
    const text = existsSync(path) ? await readFile(path, 'utf8') : '';
    const categories = leaks(text, secrets);
    if (state.app && !text.trim()) categories.push('missing capture');
    if (categories.length) {
      await rm(path, { force: true });
      hits.push({ file, categories });
    }
  }
  return hits;
}

async function writeReport(report: Report, secrets: Secret[]): Promise<string> {
  const file = join(state.runDir, 'report.json');
  const serialize = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
  await writeFile(file, serialize(report));
  const categories = leaks(await readFile(file, 'utf8'), secrets);
  if (!categories.length) return file;
  report.scan.ok = false;
  report.scan.hits.push({ file: 'report.json', categories });
  if (report.outcome === 'passed') {
    report.outcome = 'failed';
    report.exitCode = 1;
  }
  await writeFile(file, serialize(redactDeep(report, secrets)));
  if (leaks(await readFile(file, 'utf8'), secrets).length) {
    const { slice, command, revision, exitCode, outcome, scan } = report;
    await writeFile(file, serialize({ slice, command, revision, exitCode, outcome, scan }));
  }
  return file;
}

function finish(): Promise<void> {
  state.finishing ??= finishRun();
  return state.finishing;
}

async function finishRun(): Promise<void> {
  for (const child of state.children) child.kill('SIGTERM');
  await state.receiver?.stop();
  await state.secure?.stop();
  await state.relay?.stop();
  const peer = await stopApp(state.peer);
  const app = await stopApp();
  const stack = await stopStack();
  const secrets = [...state.credentials, ...(await recordedSecrets())];
  const { cases, errors } = await collectCases(secrets);
  await rm(state.workDir, { recursive: true, force: true }).catch(() => {});
  const work = existsSync(state.workDir) ? 'not removed' : 'removed';
  const hits = await scanLogs(secrets);

  const cleanedUp =
    ['stopped', 'not started'].includes(app) && ['removed', 'not started'].includes(stack) && work === 'removed';
  const allErrors = [...state.errors, ...errors].map((error) => redact(error, secrets));
  const passed =
    allErrors.length === 0 &&
    state.steps.length > 0 &&
    state.steps.every((check) => check.ok) &&
    state.preflight.length > 0 &&
    state.preflight.every((check) => check.ok) &&
    cases.every((outcome) => outcome.outcome === 'passed') &&
    cleanedUp &&
    hits.length === 0;
  const finishedAt = new Date();
  const signalExitCodes: Record<string, number> = { SIGINT: 130, SIGTERM: 143 };
  const report: Report = {
    slice: state.slice,
    command: state.command,
    revision: state.revision,
    dirty: state.dirty,
    startedAt: state.startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - state.startedAt.getTime(),
    exitCode: state.interrupted ? (signalExitCodes[state.interrupted] ?? 1) : passed ? 0 : 1,
    outcome: state.interrupted ? 'interrupted' : passed ? 'passed' : 'failed',
    interrupted: state.interrupted,
    steps: redactDeep(state.steps, secrets),
    preflight: redactDeep(state.preflight, secrets),
    cases,
    cleanup: {
      ...(state.peer ? { peer } : {}),
      ...(state.receiver ? { receiver: 'stopped' } : {}),
      ...(state.secure ? { https: 'stopped' } : {}),
      ...(state.relay ? { relay: 'stopped' } : {}),
      app,
      stack,
      work,
    },
    scan: { ok: hits.length === 0, hits },
    errors: allErrors,
  };
  const file = await writeReport(report, secrets);

  const lines: string[] = [];
  for (const outcome of cases) {
    const mark = outcome.outcome === 'passed' ? 'PASS' : outcome.outcome === 'failed' ? 'FAIL' : 'SKIP';
    lines.push(`  ${mark}  ${outcome.name} (${outcome.outcome}, ${seconds(outcome.durationMs)})`);
    for (const test of outcome.tests) {
      const first = test.failure?.split('\n').find((line) => line.trim());
      if (first) lines.push(`        ${first.trim()}${test.location ? ` (${test.location})` : ''}`);
    }
  }
  for (const error of report.errors) lines.push(`  error: ${error.split('\n').join('\n         ')}`);
  lines.push(`  cleanup: app ${app}, stack ${stack}, work ${work}`);
  const found = report.scan.hits.map((hit) => `${hit.categories.join(', ')} in ${hit.file}`).join('; ');
  lines.push(`  scan: ${report.scan.ok ? 'clean' : `found ${found}`}`);
  lines.push(`Result: ${report.outcome} (exit ${report.exitCode}) in ${seconds(report.durationMs)}`);
  lines.push(`Report: ${file}`);
  process.stdout.write(`${lines.join('\n')}\n`, () => process.exit(report.exitCode));
}

function onSignal(signal: NodeJS.Signals): void {
  if (state.interrupted) return;
  state.interrupted = signal;
  process.stderr.write(`\n${signal}: stopping the app and the stack, then writing the report.\n`);
  void finish();
}

readOptions();
state.runDir = await mkdtemp(join(tmpdir(), `slip-verify-${state.slice}-`));
state.workDir = join(state.runDir, 'work');
state.stackDir = join(state.workDir, 'stack');
await mkdir(state.workDir, { recursive: true });
process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);
say(`Slip verify: slice ${state.slice}, cases: ${state.cases.join(', ')}`);
say(`Run directory: ${state.runDir}`);
try {
  await execute();
} catch (error) {
  state.errors.push(messageOf(error));
} finally {
  await finish();
}
