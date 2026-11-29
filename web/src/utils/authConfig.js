// Sign-in options that depend on deployment settings. Everything here keeps
// working when Google / Turnstile are not configured (local dev, CI e2e).

const ENV = (typeof import.meta !== 'undefined' && import.meta.env) || {};
const SITE_KEY_RE = /^[0-9A-Za-z_-]{10,100}$/;

/** "Continue with Google" is shown only when VITE_GOOGLE_AUTH_ENABLED === 'true'. */
export function isGoogleAuthEnabled(env = ENV) {
  return env?.VITE_GOOGLE_AUTH_ENABLED === 'true';
}

/** Cloudflare Turnstile site key, or null (then no widget is rendered). */
export function turnstileSiteKey(env = ENV) {
  const key = String(env?.VITE_TURNSTILE_SITE_KEY || '').trim();
  return SITE_KEY_RE.test(key) ? key : null;
}

export function oauthCallbackUrl(origin) {
  return `${origin}/auth/callback`;
}

/**
 * Error returned by the OAuth provider / Supabase in the callback URL
 * (?error=...&error_description=... or the same in the #hash), as a friendly
 * message, or null.
 */
export function parseOAuthError(search = '', hash = '') {
  const params = new URLSearchParams(String(search).replace(/^\?/, ''));
  const hashParams = new URLSearchParams(String(hash).replace(/^#/, ''));
  const code = params.get('error') || hashParams.get('error');
  const desc = params.get('error_description') || hashParams.get('error_description') || '';
  if (!code && !desc) return null;
  if (/access_denied/i.test(code || '') || /denied|cancel/i.test(desc)) {
    return 'Google sign-in was cancelled.';
  }
  if (/already (linked|exists)|identity_already_exists/i.test(`${code} ${desc}`)) {
    return 'That Google account is already linked to another account.';
  }
  return 'Google sign-in did not work. Please try again.';
}

export const PROVIDER_LABELS = { email: 'Email and password', google: 'Google' };

export function identityLabel(provider) {
  return PROVIDER_LABELS[provider] || provider || 'Unknown';
}

/** A sign-in method may be removed only while another one remains. */
export function canDisconnect(identities) {
  return Array.isArray(identities) && identities.length > 1;
}

const NEW_ACCOUNT_MS = 10 * 60 * 1000;

/**
 * Google sign-ups carry no timezone, so the server uses the default. Right
 * after a brand-new OAuth account is created, adopt the device timezone once
 * (so "today" and prayer times are right). Never changes an existing account.
 */
export function shouldAdoptDeviceTimeZone({ authUser, profileTimeZone, deviceTimeZone, now = Date.now() } = {}) {
  if (!authUser || !deviceTimeZone || !profileTimeZone) return false;
  if (deviceTimeZone === profileTimeZone) return false;
  if (authUser.user_metadata?.timezone) return false; // email sign-up sent one
  const provider = authUser.app_metadata?.provider;
  if (!provider || provider === 'email') return false;
  const created = new Date(authUser.created_at).getTime();
  if (!Number.isFinite(created) || now - created > NEW_ACCOUNT_MS || now - created < -60000) return false;
  return true;
}
