// Feedback form helpers. The server (submit_feedback) applies the same rules;
// these exist so the form can show errors before sending.

export const FEEDBACK_CATEGORIES = [
  { id: 'bug', label: 'Bug' },
  { id: 'suggestion', label: 'Suggestion' },
  { id: 'other', label: 'Other' },
];
export const FEEDBACK_MIN = 10;
export const FEEDBACK_MAX = 1000;
export const DEVICE_MAX = 200;
const VERSION_RE = /^[0-9A-Za-z.+-]{1,20}$/;

/** Same cleaning as the server: CRLF -> LF, drop control characters except newline, trim. */
export function cleanFeedbackMessage(text) {
  return String(text ?? '')
    .replace(/\r\n/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
    .trim();
}

/**
 * Characters that will count after cleaning (what the live counter shows).
 * Counts code points like Postgres char_length (an emoji is 1, not 2).
 */
export function feedbackLength(text) {
  return [...cleanFeedbackMessage(text)].length;
}

/**
 * @param {{ category?: string, message?: string }} input
 * @returns {{ category?: string, message?: string }} field errors (empty = valid)
 */
export function validateFeedback({ category, message } = {}) {
  const errors = {};
  if (!FEEDBACK_CATEGORIES.some((c) => c.id === category)) {
    errors.category = 'Choose Bug, Suggestion or Other.';
  }
  const n = feedbackLength(message);
  if (n < FEEDBACK_MIN) errors.message = `Please write at least ${FEEDBACK_MIN} characters.`;
  else if (n > FEEDBACK_MAX) errors.message = `Please keep it under ${FEEDBACK_MAX} characters.`;
  return errors;
}

/** App version to attach, or null when it does not look like a version. */
export function safeAppVersion(v) {
  const s = String(v ?? '').trim();
  return VERSION_RE.test(s) ? s : null;
}

function detectBrowser(ua) {
  const rules = [
    [/Edg(?:A|iOS)?\/(\d+)/, 'Edge'],
    [/SamsungBrowser\/(\d+)/, 'Samsung Internet'],
    [/OPR\/(\d+)/, 'Opera'],
    [/FxiOS\/(\d+)/, 'Firefox'],
    [/Firefox\/(\d+)/, 'Firefox'],
    [/CriOS\/(\d+)/, 'Chrome'],
    [/Chrome\/(\d+)/, 'Chrome'],
    [/Version\/(\d+)[\d.]* (?:Mobile\/\S+ )?Safari\//, 'Safari'],
  ];
  for (const [re, name] of rules) {
    const m = ua.match(re);
    if (m) return `${name} ${m[1]}`;
  }
  return 'Unknown browser';
}

function detectPlatform(ua, hint) {
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/CrOS/i.test(ua)) return 'ChromeOS';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'macOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return hint ? String(hint).slice(0, 30) : 'Unknown platform';
}

/**
 * A short, non-identifying device description: platform + browser name and
 * major version only (no full user agent, screen size, language or other
 * fingerprinting data). Max 200 characters.
 * @param {{ userAgent?: string, userAgentData?: { platform?: string } }} [nav]
 */
export function deviceString(nav = typeof navigator !== 'undefined' ? navigator : {}) {
  const ua = String(nav?.userAgent || '');
  const text = `${detectPlatform(ua, nav?.userAgentData?.platform)} · ${detectBrowser(ua)}`;
  return text.slice(0, DEVICE_MAX);
}

/** "Thu 4:05 pm" style label for when the next feedback is allowed. */
export function formatNextAllowed(iso, timeZone, now = new Date()) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const opts = { hour: 'numeric', minute: '2-digit' };
  const sameDay = (a, b) => a.toLocaleDateString('en-CA', { timeZone }) === b.toLocaleDateString('en-CA', { timeZone });
  try {
    const time = d.toLocaleTimeString('en-GB', { ...opts, hour12: true, timeZone }).replace(/\s?([ap])m$/i, ' $1m');
    if (sameDay(d, now)) return `today at ${time}`;
    const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone });
    return `${day} at ${time}`;
  } catch {
    return d.toISOString();
  }
}
