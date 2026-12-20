const relative = new Intl.RelativeTimeFormat('en', { numeric: 'always' });

export function relativeTime(value, nowValue = new Date()) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) return '';
  const date = new Date(value);
  const calendar = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || !Number.isFinite(calendar.getTime()) ||
      calendar.toISOString().slice(0, 10) !== value.slice(0, 10)) return '';
  const now = new Date(nowValue);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = Math.round((today - calendar.getTime()) / 86400000);
  if (Math.abs(days) < 30) return relative.format(-days, 'day');
  if (Math.abs(days) < 365) return relative.format(-Math.round(days / 30), 'month');
  const years = Math.max(1, Math.floor(Math.abs(days) / 365.2425)) * Math.sign(days);
  return relative.format(-years, 'year');
}
