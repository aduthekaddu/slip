// Logs a failure by its code only. Request bodies, note text, tokens, cookies, and SQL
// parameters must never reach the log, so the error object itself is never printed.
export function logFailure(where: string, error: unknown): void {
  console.error(`[slip] ${where} failed: ${errorCode(error)}`);
}

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const { code, name } = error as { code?: unknown; name?: unknown };
    if (typeof code === 'string' && /^[A-Za-z0-9_.-]{1,48}$/.test(code)) return code;
    if (typeof name === 'string' && /^[A-Za-z0-9_]{1,48}$/.test(name)) return name;
  }
  return 'unknown';
}
