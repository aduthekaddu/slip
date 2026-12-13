// Settings that scripts/verify.ts passes to the E2E tests, read once per worker.
function read(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Run the E2E tests with \`npm run verify:01\` or \`npm run verify:02\`.`);
  return value;
}

export const runner = Object.freeze({
  baseUrl: read('SLIP_BASE_URL'),
  mailpitUrl: read('MAILPIT_URL'),
  databaseUrl: read('DATABASE_URL'),
  sensitiveFile: read('SLIP_SENSITIVE_FILE'),
  // The app's key, so a test can work out the slug the server will generate for a request.
  slipSecret: read('SLIP_SECRET'),
  // The publish limit the runner starts the app with.
  publishLimit: Number(read('SLIP_PUBLISH_LIMIT')),
});
