import type { en } from './en';

export type Language = 'en' | 'ru' | 'de';
export type Messages = typeof en;

// Cache the formatters for the lifetime of the language, including on polling refreshes.
export function formatters(language: Language, t: Messages) {
  const decimals = new Intl.NumberFormat(language, { maximumFractionDigits: 10 });
  const units = new Intl.NumberFormat(language, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const percentages = new Intl.NumberFormat(language, {
    style: 'percent',
    maximumFractionDigits: 6,
  });
  const rate = new Intl.NumberFormat(language, {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const dates = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });
  const calendar = new Intl.DateTimeFormat(language, { dateStyle: 'medium' });
  const clock = new Intl.DateTimeFormat(language, { timeStyle: 'medium' });
  const timestamp = new Intl.DateTimeFormat(language, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
  const utc = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' });
  const relative = new Intl.RelativeTimeFormat(language, { style: 'short' });
  const rules = new Intl.PluralRules(language);
  const number = decimals.format;

  function plural(n: number | null, one: string, few: string, many: string) {
    const form = n === null ? 'other' : rules.select(n);
    return form === 'one' ? one : form === 'few' ? few : many;
  }

  function count(n: number | null, one: string, few: string, many: string) {
    return (n === null ? '—' : number(n)) + ' ' + plural(n, one, few, many);
  }

  function total(key: 'downloaded' | 'installed' | 'failed', n: number | null) {
    if (key === 'downloaded') return plural(n, t.downloadOne, t.downloadFew, t.downloadMany);
    if (key === 'installed') return plural(n, t.installOne, t.installFew, t.installMany);
    return plural(n, t.failureOne, t.failureFew, t.failureMany);
  }

  function when(iso: string) {
    const time = Date.parse(iso);
    if (!Number.isFinite(time)) return '—';
    const seconds = (Date.now() - time) / 1000;
    if (seconds < 60) return t.justNow;
    if (seconds < 3600) return relative.format(-Math.floor(seconds / 60), 'minute');
    if (seconds < 86400) return relative.format(-Math.floor(seconds / 3600), 'hour');
    if (seconds < 86400 * 14) return relative.format(-Math.floor(seconds / 86400), 'day');
    return calendar.format(time);
  }

  function bytes(n: number) {
    if (n < 1024) return number(n) + ' ' + t.byte;
    if (n < 1024 ** 2) return units.format(n / 1024) + ' ' + t.kilobyte;
    if (n >= 1024 ** 3) return units.format(n / 1024 ** 3) + ' ' + t.projectGb;
    return units.format(n / 1024 ** 2) + ' ' + t.megabyte;
  }

  // Rates on the wire use 0–100. A change in percentage points is not a ratio.
  function pp(n: number | null) {
    if (n === null) return '—';
    const rounded = Number(Math.abs(n) < 0.01 ? n.toPrecision(2) : n.toFixed(2));
    return (
      (n > 0 ? '+' : '') + number(rounded) + ' ' + (Math.abs(rounded) === 1 ? t.point : t.points)
    );
  }

  function date(value: number | string, formatter = dates) {
    const d = new Date(value);
    return Number.isFinite(d.getTime()) ? formatter.format(d) : '—';
  }

  return {
    number,
    total,
    bytes,
    pp,
    when,
    date,
    eventTime: (iso: string, previous?: string) =>
      previous && date(iso, calendar) === date(previous, calendar)
        ? date(iso, clock)
        : date(iso, timestamp),
    utcDay: (iso: string) => date(iso, utc),
    dataSavings(used: number, saved: number) {
      if (!used && !saved) return '—';
      const ratio = saved / (used + saved);
      if (used && ratio > 0.9999) return '>' + percentages.format(0.9999);
      if (saved && ratio < 0.0001) return '<' + percentages.format(0.0001);
      return percentages.format(Math.round(ratio * 10000) / 10000);
    },
    percent: (n: number | null) => (n === null ? '—' : percentages.format(n / 100)),
    rate: (fraction: number) => rate.format(fraction),
    days: (n: number) => count(n, t.dayOne, t.dayFew, t.dayMany),
    devices: (n: number) => count(n, t.deviceOne, t.deviceFew, t.deviceMany),
    exposures: (n: number | null) => count(n, t.exposureOne, t.exposureFew, t.exposureMany),
  };
}
