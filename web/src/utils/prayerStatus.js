// Live prayer status: which fard prayer's time is running now, how long is
// left, and what comes next. Pure (no React, no clock reads) so it can be
// unit-tested and reused by the planned Android notification (v2.0).
//
// Windows (all [start, end)):
//   Fajr     fajr    -> sunrise
//   Dhuhr    dhuhr   -> asr
//   Asr      asr     -> maghrib
//   Maghrib  maghrib -> isha
//   Isha     isha    -> next day's Fajr, or Islamic midnight (config.ishaEnd)
// Between sunrise and Dhuhr there is no current fard prayer (next = Dhuhr);
// the first FORBIDDEN_AFTER_SUNRISE_MIN minutes after sunrise are flagged.

import { dateToHHMM, formatTime12 } from './prayerTimes.js';

export const WARNING_MINUTES = 15;
export const FORBIDDEN_AFTER_SUNRISE_MIN = 15;
const DAY_MS = 24 * 60 * 60 * 1000;

export const PRAYER_NAMES = { fajr: 'Fajr', dhuhr: 'Dhuhr', asr: 'Asr', maghrib: 'Maghrib', isha: 'Isha' };
const JAMAAT_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function toMs(d) {
  if (d instanceof Date) return d.getTime();
  if (typeof d === 'number') return d;
  if (typeof d === 'string') { const t = Date.parse(d); return Number.isFinite(t) ? t : NaN; }
  return NaN;
}

/** raw Date map from calculatePrayerTimes(...).raw, or the object itself */
function rawOf(times) {
  if (!times) return null;
  return times.raw && typeof times.raw === 'object' ? times.raw : times;
}

function jamaatFor(config, id) {
  const v = config?.jamaat?.[id];
  return typeof v === 'string' && JAMAAT_RE.test(v) ? v : null;
}

/** true when 0 < minutesLeft <= 15 */
export function isWarning(minutesLeft) {
  return Number.isFinite(minutesLeft) && minutesLeft > 0 && minutesLeft <= WARNING_MINUTES;
}

/**
 * @param {Date|number} now
 * @param {object} times  today's result of calculatePrayerTimes (uses .raw Dates)
 * @param {{ ishaEnd?: 'fajr'|'midnight', jamaat?: object, yesterday?: object, tomorrow?: object }} config
 *   yesterday / tomorrow: calculatePrayerTimes results for the neighbouring days
 *   (if missing, today's times +/- 24h are used as an approximation)
 * @returns {{
 *   current: null | { id, name, start: Date, end: Date, jamaat: string|null },
 *   minutesLeft: number|null, warning: boolean,
 *   next: { id, name, start: Date, jamaat: string|null } | null,
 *   isForbiddenTime: boolean,
 * } | null}
 */
export function getPrayerStatus(now, times, config = {}) {
  const t = rawOf(times);
  const nowMs = toMs(now);
  if (!t || !Number.isFinite(nowMs)) return null;
  const ms = (k, src = t) => toMs(src?.[k]);
  const ishaEnd = config.ishaEnd === 'midnight' ? 'midnight' : 'fajr';
  const y = rawOf(config.yesterday);
  const tm = rawOf(config.tomorrow);

  const fajr = ms('fajr');
  const sunrise = ms('sunrise');
  const dhuhr = ms('dhuhr');
  const asr = ms('asr');
  const maghrib = ms('maghrib');
  const isha = ms('isha');
  if (![fajr, sunrise, dhuhr, asr, maghrib, isha].every(Number.isFinite)) return null;

  const tomorrowFajr = Number.isFinite(ms('fajr', tm)) ? ms('fajr', tm) : fajr + DAY_MS;
  const tonightMidnight = Number.isFinite(ms('midnight')) ? ms('midnight') : null;
  const yIsha = Number.isFinite(ms('isha', y)) ? ms('isha', y) : isha - DAY_MS;
  const yMidnight = Number.isFinite(ms('midnight', y)) ? ms('midnight', y) : (tonightMidnight != null ? tonightMidnight - DAY_MS : null);
  const ishaEndMs = ishaEnd === 'midnight' && tonightMidnight != null ? tonightMidnight : tomorrowFajr;
  const yIshaEndMs = ishaEnd === 'midnight' && yMidnight != null ? yMidnight : fajr;

  const windows = [
    { id: 'isha', start: yIsha, end: yIshaEndMs },      // yesterday's Isha, still running after midnight
    { id: 'fajr', start: fajr, end: sunrise },
    { id: 'dhuhr', start: dhuhr, end: asr },
    { id: 'asr', start: asr, end: maghrib },
    { id: 'maghrib', start: maghrib, end: isha },
    { id: 'isha', start: isha, end: ishaEndMs },
  ];
  const starts = [
    { id: 'fajr', start: fajr },
    { id: 'dhuhr', start: dhuhr },
    { id: 'asr', start: asr },
    { id: 'maghrib', start: maghrib },
    { id: 'isha', start: isha },
    { id: 'fajr', start: tomorrowFajr },
  ];

  const w = windows.find((x) => nowMs >= x.start && nowMs < x.end) || null;
  const current = w
    ? { id: w.id, name: PRAYER_NAMES[w.id], start: new Date(w.start), end: new Date(w.end), jamaat: jamaatFor(config, w.id) }
    : null;
  const minutesLeft = w ? Math.ceil((w.end - nowMs) / 60000) : null;

  const n = starts.find((x) => x.start > nowMs) || null;
  const next = n ? { id: n.id, name: PRAYER_NAMES[n.id], start: new Date(n.start), jamaat: jamaatFor(config, n.id) } : null;

  const isForbiddenTime = nowMs >= sunrise && nowMs < sunrise + FORBIDDEN_AFTER_SUNRISE_MIN * 60000;

  return { current, minutesLeft, warning: isWarning(minutesLeft), next, isForbiddenTime };
}

/** "12:25 – 4:24 pm" (start suffix dropped when both share am/pm), wall clock in `timeZone`. */
export function formatWindow(start, end, timeZone) {
  const s = formatTime12(dateToHHMM(start, timeZone));
  const e = formatTime12(dateToHHMM(end, timeZone));
  if (s === '--:--' || e === '--:--') return '';
  const ss = s.slice(-2);
  const es = e.slice(-2);
  return ss === es ? `${s.slice(0, -3)} – ${e}` : `${s} – ${e}`;
}

/** "1h 10m left", "15 min left", "1 min left" */
export function formatLeft(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return '';
  if (minutes < 60) return `${minutes} min left`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m left` : `${h}h left`;
}

export const JAMAAT_PRAYERS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];

/**
 * New jamaat object for update_settings: the stored times with one prayer
 * changed. `value` is "HH:MM" (24h) or null/'' to clear. Invalid stored values
 * are dropped so the server never rejects the whole patch.
 */
export function withJamaat(current, id, value) {
  if (!JAMAAT_PRAYERS.includes(id)) throw new Error(`Unknown prayer: ${id}`);
  const next = {};
  for (const p of JAMAAT_PRAYERS) {
    const v = current?.[p];
    next[p] = typeof v === 'string' && JAMAAT_RE.test(v) ? v : null;
  }
  const clean = typeof value === 'string' ? value.trim() : value;
  if (clean && !JAMAAT_RE.test(clean)) throw new Error('Use a time like 13:30');
  next[id] = clean || null;
  return next;
}

/** "1:30 pm" from a jamaat "HH:MM", or '' */
export function formatJamaat(hhmm) {
  return typeof hhmm === 'string' && JAMAAT_RE.test(hhmm) ? formatTime12(hhmm) : '';
}
