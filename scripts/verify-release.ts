import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const revision = git('rev-parse', 'HEAD');
const clean = () => git('rev-parse', 'HEAD') === revision && !git('status', '--porcelain');
if (!clean()) throw Error('Release verification requires a clean checkout.');
const directory = mkdtempSync(join(tmpdir(), 'slip-release-'));
console.log('Revision', revision);
console.log('Reports', directory);

let interrupted = false;
for (const slice of ['01', '02', '03', '04']) {
  const [command, ...args] = slice === '04'
    ? ['node', 'scripts/verify.ts', '--slice', slice]
    : ['npm', 'run', 'verify:' + slice];
  console.log([command, ...args].join(' '));
  const child = spawn(command, args, {
    env: { ...process.env, TMPDIR: directory },
    stdio: 'ignore',
  });
  const stop = () => {
    interrupted = true;
    child.kill('SIGTERM');
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
  const reports = readdirSync(directory).filter(name => name.startsWith('slip-verify-' + slice + '-'));
  if (!clean() || reports.length !== 1) throw Error('Revision changed or report count differs from one.');
  const path = join(directory, reports[0], 'report.json');
  const doctor = spawnSync(process.execPath, ['.agents/skills/verify-slip/doctor.mjs', path, slice], {
    stdio: ['ignore', 'inherit', 'ignore'],
  });
  console.log(slice, 'exit', code, 'doctor', doctor.status);
  if (doctor.status !== 0) {
    const report = JSON.parse(readFileSync(path, 'utf8'));
    for (const check of [...report.steps, ...report.preflight]) {
      if (!check.ok) console.error('Failed check', check.name);
    }
    for (const item of report.cases) {
      if (item.outcome !== 'passed') console.error(item.name, item.outcome);
    }
    console.error('Clean scan', report.scan.ok, 'cleanup', report.cleanup);
  }
  if (code !== 0 || doctor.status !== 0 || interrupted) {
    process.exitCode = 1;
    break;
  }
}
