#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
assert.equal(report.revision, head, 'Report belongs to a different revision');
const slice = process.argv[3] ?? report.slice;
assert(['01', '02', '03', '04'].includes(slice) && slice === report.slice, 'Wrong slice');
const directory = 'tests/slice-' + slice;
const known = readdirSync(directory)
  .filter((f) => f.endsWith('.spec.ts'))
  .map((f) => f.slice(0, -8))
  .sort();
const [command, ...flags] = report.command.replace(' -- --case ', ' --case ').split(' --case ');
assert([`npm run verify:${slice}`, `node scripts/verify.ts --slice ${slice}`].includes(command), 'Wrong command');
const selected = flags.length ? [...new Set(flags)] : known;
if (process.argv[3]) {
  assert.equal(report.dirty, false, 'Release proof requires a clean checkout');
  assert.equal(flags.length, 0, 'Release proof requires the full command');
  assert.deepEqual(selected, known, 'CI requires the entire suite');
}
assert.deepEqual(
  report.cases.map((item) => item.name),
  selected,
  'Missing or unexpected cases',
);
const counts = {
  guest: 4,
  'quick-share': 6,
  'public-autosave': 10,
  'shared-edit': 3,
  layout: 2,
  ingress: 2,
  'report-queue': 3,
  'report-queue-access': 3,
  'screenshot-upload': 2,
  'stage-cleanup': 2,
  'screenshot-draft': 4,
  'screenshot-receipts': 4,
  'screenshot-selection': 7,
  'delete-images': 2,
  'screenshot-versions': 2,
  'publish-recovery': 6,
  'two-tabs': 2,
  'writing-surface': 4,
  'format-recovery': 4,
  'restore-version': 2,
  'restore-retries': 2,
  'delete-cleanup': 6,
  'expiry-revoke': 2,
};
for (const item of report.cases) {
  assert(known.includes(item.name) && item.file === `${directory}/${item.name}.spec.ts`, 'Unknown case');
  assert.equal(item.outcome, 'passed', item.name);
  assert.equal(item.tests.length, counts[item.name] ?? 1, 'Missing tests in ' + item.name);
  assert.equal(new Set(item.tests.map((test) => test.title)).size, item.tests.length, 'Duplicate tests');
  for (const test of item.tests) {
    assert.equal(test.outcome, 'passed', item.name);
    assert(test.expected.length && test.observed.length, 'Missing proof in ' + item.name);
  }
}
const checks = [...report.steps, ...report.preflight];
const required = ['build', 'stack', 'upgrade 02', 'app', 'editor loads', 'Postgres answers', 'test inbox answers'];
if (selected.some(name => name === 'ingress' || name === 'report-restart' || name.startsWith('report-queue'))) required.push('report queue', 'local reports');
if (selected.includes('report-queue')) required.push('queue peer');
if (selected.includes('standalone')) required.push('release settings');
if (selected.includes('request-limits')) required.push('low limits');
if (['03', '04'].includes(slice)) required.push('private Storage', 'HTTPS and confirmed identities');
if (selected.includes('upgrade-02')) required.push('migrate 02');
if (selected.includes('upgrade-01')) required.push('migrate 01', 'repeat upgrade 02');
for (const name of required)
  assert(
    checks.some((check) => check.name === name && check.ok),
    name,
  );
assert(checks.every((check) => check.ok));
assert.equal(checks.length, required.length);
assert.equal(report.interrupted, null);
assert.deepEqual(report.cleanup, {
  ...(selected.includes('report-queue') ? { peer: 'stopped' } : {}),
  ...(slice === '04' ? { receiver: 'stopped' } : {}),
  ...(['03', '04'].includes(slice) ? { https: 'stopped', relay: 'stopped' } : {}),
  app: 'stopped',
  stack: 'removed',
  work: 'removed',
});
assert.equal(report.scan.ok, true, 'Secret scan failed');
assert.deepEqual(report.scan.hits, []);
assert.deepEqual(report.errors, []);
assert.equal(report.outcome, 'passed');
assert.equal(report.exitCode, 0);
console.log(head, {
  slice,
  dirty: report.dirty,
  cases: selected.length,
  passed: report.cases.flatMap((item) => item.tests).length,
});
