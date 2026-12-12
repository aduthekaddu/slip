#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
assert.equal(report.revision, head, 'Report belongs to a different revision');
const checks = [...report.steps, ...report.preflight];
for (const name of ['build', 'stack', 'app', 'editor loads', 'Postgres answers', 'test inbox answers']) {
  assert(checks.some(check => check.name === name && check.ok), name);
}
assert.deepEqual(report.cleanup, { app: 'stopped', stack: 'removed', work: 'removed' });
assert.equal(report.scan.ok, true, 'Secret scan failed');
const tests = report.cases.flatMap(item => item.tests);
assert(tests.length && tests.every(test => test.outcome === 'passed'), 'Check browser results');
assert.equal(report.exitCode, 0);
console.log(head, { dirty: report.dirty, cases: report.cases.length, passed: tests.length });
