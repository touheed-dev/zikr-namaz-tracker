import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculatePrayerTimes } from './prayerTimes.js';
import {
  getPrayerStatus, isWarning, formatWindow, formatLeft, formatJamaat, withJamaat, WARNING_MINUTES,
} from './prayerStatus.js';

// Mumbai, Karachi method, Hanafi Asr; fixed dates (no dependency on the machine clock or TZ)
const BASE = { lat: 19.08, lng: 72.88, method: 'karachi', madhab: 'hanafi', timeZone: 'Asia/Kolkata' };
const day = (dateISO, ishaEnd = 'fajr') => calculatePrayerTimes({ ...BASE, dateISO, ishaEnd });
const MIN = 60000;

function setup(ishaEnd = 'fajr', jamaat = {}) {
  const today = day('2026-11-29', ishaEnd);
  const yesterday = day('2026-11-28', ishaEnd);
  const tomorrow = day('2026-11-30', ishaEnd);
  const r = today.raw;
  const status = (ms) => getPrayerStatus(new Date(ms), today, { ishaEnd, jamaat, yesterday, tomorrow });
  return { today, yesterday, tomorrow, r, status };
}

test('each fard window: current, end and next', () => {
  const { r, tomorrow, status } = setup();
  const cases = [
    ['fajr', r.fajr, r.sunrise, 'dhuhr'],
    ['dhuhr', r.dhuhr, r.asr, 'asr'],
    ['asr', r.asr, r.maghrib, 'maghrib'],
    ['maghrib', r.maghrib, r.isha, 'isha'],
    ['isha', r.isha, tomorrow.raw.fajr, 'fajr'],
  ];
  for (const [id, start, end, nextId] of cases) {
    const s = status(start.getTime() + 5 * MIN);
    assert.equal(s.current.id, id, `${id} is current`);
    assert.equal(s.current.start.getTime(), start.getTime(), `${id} start`);
    assert.equal(s.current.end.getTime(), end.getTime(), `${id} ends at the next boundary`);
    assert.equal(s.next.id, nextId, `next after ${id}`);
    assert.equal(s.minutesLeft, Math.ceil((end.getTime() - (start.getTime() + 5 * MIN)) / MIN));
  }
});

test('the window starts exactly at the prayer time and the previous one has ended', () => {
  const { r, status } = setup();
  assert.equal(status(r.asr.getTime()).current.id, 'asr');
  assert.equal(status(r.asr.getTime() - 1).current.id, 'dhuhr');
});

test('15-minute warning edges: exactly 15, 16, and 0', () => {
  const { r, status } = setup();
  const end = r.asr.getTime(); // Dhuhr ends at Asr
  const at15 = status(end - 15 * MIN);
  assert.equal(at15.current.id, 'dhuhr');
  assert.equal(at15.minutesLeft, 15);
  assert.equal(at15.warning, true, 'exactly 15 min left warns');
  const at16 = status(end - 16 * MIN);
  assert.equal(at16.minutesLeft, 16);
  assert.equal(at16.warning, false, '16 min left does not warn');
  const last30s = status(end - 30000);
  assert.equal(last30s.minutesLeft, 1);
  assert.equal(last30s.warning, true);
  // at 0 the Dhuhr window is over: Asr is now current with plenty of time
  const atEnd = status(end);
  assert.equal(atEnd.current.id, 'asr');
  assert.equal(atEnd.warning, false);
  assert.equal(isWarning(0), false);
  assert.equal(isWarning(WARNING_MINUTES), true);
  assert.equal(isWarning(WARNING_MINUTES + 1), false);
  assert.equal(isWarning(null), false);
});

test('sunrise to Dhuhr: no current fard prayer, next is Dhuhr; forbidden right after sunrise', () => {
  const { r, status } = setup();
  const justAfter = status(r.sunrise.getTime() + 5 * MIN);
  assert.equal(justAfter.current, null);
  assert.equal(justAfter.minutesLeft, null);
  assert.equal(justAfter.warning, false);
  assert.equal(justAfter.next.id, 'dhuhr');
  assert.equal(justAfter.isForbiddenTime, true);
  const later = status(r.sunrise.getTime() + 60 * MIN);
  assert.equal(later.current, null);
  assert.equal(later.isForbiddenTime, false);
  assert.equal(status(r.dhuhr.getTime() + MIN).isForbiddenTime, false);
});

test('ishaEnd = fajr: after midnight, yesterday\'s Isha runs until today\'s Fajr', () => {
  const { r, yesterday, status } = setup('fajr');
  const s = status(r.fajr.getTime() - 60 * MIN); // ~4:30 am
  assert.equal(s.current.id, 'isha');
  assert.equal(s.current.start.getTime(), yesterday.raw.isha.getTime(), 'started yesterday');
  assert.equal(s.current.end.getTime(), r.fajr.getTime(), 'ends at today\'s Fajr');
  assert.equal(s.next.id, 'fajr');
  assert.equal(s.minutesLeft, 60);
});

test('ishaEnd = midnight: Isha ends at Islamic midnight, then nothing until Fajr', () => {
  const { r, yesterday, tomorrow, status } = setup('midnight');
  // tonight
  const evening = status(r.isha.getTime() + 10 * MIN);
  assert.equal(evening.current.id, 'isha');
  assert.equal(evening.current.end.getTime(), r.midnight.getTime(), 'ends at tonight\'s Islamic midnight');
  // just before yesterday's midnight (early this morning): still Isha, warning
  const beforeMid = status(yesterday.raw.midnight.getTime() - 10 * MIN);
  assert.equal(beforeMid.current.id, 'isha');
  assert.equal(beforeMid.minutesLeft, 10);
  assert.equal(beforeMid.warning, true);
  // after midnight, before Fajr: no current prayer
  const night = status(r.fajr.getTime() - 60 * MIN);
  assert.equal(night.current, null);
  assert.equal(night.next.id, 'fajr');
  // after tonight's midnight: next is tomorrow's Fajr
  const late = status(r.midnight.getTime() + 5 * MIN);
  assert.equal(late.current, null);
  assert.equal(late.next.id, 'fajr');
  assert.equal(late.next.start.getTime(), tomorrow.raw.fajr.getTime());
});

test('jamaat times are attached when set and valid', () => {
  const { r, status } = setup('fajr', { dhuhr: '13:30', asr: '25:00', isha: null });
  const s = status(r.dhuhr.getTime() + MIN);
  assert.equal(s.current.jamaat, '13:30');
  assert.equal(s.next.id, 'asr');
  assert.equal(s.next.jamaat, null, 'invalid jamaat time ignored');
  assert.equal(formatJamaat('13:30'), '1:30 pm');
  assert.equal(formatJamaat('25:00'), '');
  assert.equal(formatJamaat(null), '');
});

test('works without neighbouring days (approximation) and rejects bad input', () => {
  const today = day('2026-11-29');
  const s = getPrayerStatus(new Date(today.raw.isha.getTime() + MIN), today, {});
  assert.equal(s.current.id, 'isha');
  assert.equal(getPrayerStatus(new Date(), null), null);
  assert.equal(getPrayerStatus('not a date', today), null);
});

test('withJamaat builds a full, valid object for update_settings', () => {
  assert.deepEqual(withJamaat(undefined, 'fajr', '05:45'),
    { fajr: '05:45', dhuhr: null, asr: null, maghrib: null, isha: null });
  assert.deepEqual(withJamaat({ fajr: '05:45', dhuhr: '13:30' }, 'fajr', ''),
    { fajr: null, dhuhr: '13:30', asr: null, maghrib: null, isha: null }, 'empty clears');
  assert.deepEqual(withJamaat({ dhuhr: 'junk', isha: '20:15' }, 'asr', '16:45'),
    { fajr: null, dhuhr: null, asr: '16:45', maghrib: null, isha: '20:15' }, 'invalid stored values dropped');
  assert.throws(() => withJamaat({}, 'fajr', '5:45'), /13:30/);
  assert.throws(() => withJamaat({}, 'jumuah', '13:15'), /Unknown prayer/);
});

test('formatting helpers', () => {
  const { r } = setup();
  assert.match(formatWindow(r.dhuhr, r.asr, 'Asia/Kolkata'), /^12:\d{2} – 4:\d{2} pm$/);
  assert.match(formatWindow(r.fajr, r.sunrise, 'Asia/Kolkata'), /^5:\d{2} – 6:\d{2} am$/);
  assert.match(formatWindow(r.isha, r.fajr, 'Asia/Kolkata'), /pm – .* am$/, 'different halves keep both suffixes');
  assert.equal(formatLeft(70), '1h 10m left');
  assert.equal(formatLeft(60), '1h left');
  assert.equal(formatLeft(15), '15 min left');
  assert.equal(formatLeft(0), '');
  assert.equal(formatLeft(null), '');
});
