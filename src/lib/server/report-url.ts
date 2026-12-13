export function reportUrl(): string | null {
  const value = process.env.SLIP_REPORT_URL ?? '';
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/report$/.exec(value);
  return match && Number(match[1]) <= 65535 ? value : null;
}
