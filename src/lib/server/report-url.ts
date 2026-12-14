export type ReportDestination = { mode: 'queue' } | { mode: 'loopback'; url: string };

export function reportDestination(): ReportDestination | null {
  const mode = process.env.SLIP_REPORT_MODE;
  const url = process.env.SLIP_REPORT_URL ?? '';
  if (mode) return mode === 'queue' && !url ? { mode } : null;
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/report$/.exec(url);
  return match && Number(match[1]) <= 65535 ? { mode: 'loopback', url } : null;
}
