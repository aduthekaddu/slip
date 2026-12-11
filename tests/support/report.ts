import { appendFileSync } from 'node:fs';
import { test } from '@playwright/test';
import { runner } from './env.ts';

// The runner redacts these values from failure messages and fails the run if
// report.json or app.log contains one. Record a value before any assertion can print it.
export function recordSensitive(category: string, value: string): void {
  appendFileSync(runner.sensitiveFile, `${JSON.stringify({ category, value })}\n`);
}

export function expectation(text: string): void {
  test.info().annotations.push({ type: 'expected', description: text });
}

// Observations go into the report: keep them to booleans, counts, status codes, and path shapes.
export function observe(text: string): void {
  test.info().annotations.push({ type: 'observed', description: text });
}
