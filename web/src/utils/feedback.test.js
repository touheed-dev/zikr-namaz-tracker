import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanFeedbackMessage, feedbackLength, validateFeedback, safeAppVersion, deviceString,
  formatNextAllowed, FEEDBACK_MIN, FEEDBACK_MAX, DEVICE_MAX,
} from './feedback.js';

test('cleanFeedbackMessage mirrors the server cleaning', () => {
  assert.equal(cleanFeedbackMessage('  hi\u0007 there\r\nline two  '), 'hi there\nline two');
  assert.equal(cleanFeedbackMessage('tab\there'), 'tabhere');
  assert.equal(cleanFeedbackMessage(null), '');
  assert.equal(cleanFeedbackMessage(undefined), '');
});

test('feedbackLength counts characters like Postgres char_length', () => {
  assert.equal(feedbackLength('abc'), 3);
  assert.equal(feedbackLength('🙂🙂'), 2);
  assert.equal(feedbackLength('   \u0007\u0007  ab  '), 2);
});

test('validateFeedback: category', () => {
  assert.ok(validateFeedback({ category: 'praise', message: 'long enough text' }).category);
  assert.ok(validateFeedback({ message: 'long enough text' }).category);
  assert.equal(validateFeedback({ category: 'bug', message: 'long enough text' }).category, undefined);
});

test('validateFeedback: length bounds (10..1000 after cleaning)', () => {
  assert.ok(validateFeedback({ category: 'bug', message: 'x'.repeat(FEEDBACK_MIN - 1) }).message);
  assert.deepEqual(validateFeedback({ category: 'bug', message: 'x'.repeat(FEEDBACK_MIN) }), {});
  assert.deepEqual(validateFeedback({ category: 'other', message: 'x'.repeat(FEEDBACK_MAX) }), {});
  assert.ok(validateFeedback({ category: 'other', message: 'x'.repeat(FEEDBACK_MAX + 1) }).message);
  // padding and control characters do not count
  assert.ok(validateFeedback({ category: 'bug', message: `   ${'\u0007'.repeat(20)}abc   ` }).message);
});

test('safeAppVersion accepts versions only', () => {
  assert.equal(safeAppVersion('1.6.0'), '1.6.0');
  assert.equal(safeAppVersion(' 1.6.0-beta+2 '), '1.6.0-beta+2');
  assert.equal(safeAppVersion('1.6.0; drop'), null);
  assert.equal(safeAppVersion(''), null);
  assert.equal(safeAppVersion('x'.repeat(21)), null);
});

test('deviceString is short and not a fingerprint', () => {
  const android = 'Mozilla/5.0 (Linux; Android 14; iQOO Z9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.200 Mobile Safari/537.36';
  assert.equal(deviceString({ userAgent: android }), 'Android · Chrome 131');
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  assert.equal(deviceString({ userAgent: iphone }), 'iOS · Safari 17');
  const edge = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
  assert.equal(deviceString({ userAgent: edge }), 'Windows · Edge 131');
  const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';
  assert.equal(deviceString({ userAgent: firefox }), 'Linux · Firefox 133');
  assert.equal(deviceString({}), 'Unknown platform · Unknown browser');
  // device model, OS build and full version numbers are not included
  assert.ok(!deviceString({ userAgent: android }).includes('iQOO'));
  assert.ok(!deviceString({ userAgent: android }).includes('6778'));
  assert.ok(deviceString({ userAgent: 'x'.repeat(5000), userAgentData: { platform: 'y'.repeat(500) } }).length <= DEVICE_MAX);
});

test('formatNextAllowed shows a friendly time in the profile time zone', () => {
  const now = new Date('2026-11-29T06:00:00Z');
  assert.match(formatNextAllowed('2026-11-29T10:35:00Z', 'Asia/Kolkata', now), /^today at 4:05 pm$/);
  assert.match(formatNextAllowed('2026-11-30T10:35:00Z', 'Asia/Kolkata', now), /Mon.*30 Nov.* at 4:05 pm$/);
  assert.equal(formatNextAllowed('not a date', 'Asia/Kolkata', now), '');
});
