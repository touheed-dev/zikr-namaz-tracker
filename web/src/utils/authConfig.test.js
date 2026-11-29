import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isGoogleAuthEnabled, turnstileSiteKey, oauthCallbackUrl, parseOAuthError,
  identityLabel, canDisconnect, shouldAdoptDeviceTimeZone,
} from './authConfig.js';

test('Google button only when explicitly enabled', () => {
  assert.equal(isGoogleAuthEnabled({ VITE_GOOGLE_AUTH_ENABLED: 'true' }), true);
  assert.equal(isGoogleAuthEnabled({ VITE_GOOGLE_AUTH_ENABLED: 'TRUE' }), false);
  assert.equal(isGoogleAuthEnabled({ VITE_GOOGLE_AUTH_ENABLED: '1' }), false);
  assert.equal(isGoogleAuthEnabled({}), false);
  assert.equal(isGoogleAuthEnabled(undefined), false);
});

test('Turnstile only with a plausible site key', () => {
  assert.equal(turnstileSiteKey({ VITE_TURNSTILE_SITE_KEY: '0x4AAAAAAABkMYinukE8nzY' }), '0x4AAAAAAABkMYinukE8nzY');
  assert.equal(turnstileSiteKey({ VITE_TURNSTILE_SITE_KEY: '  0x4AAAAAAABkMYinukE8nzY ' }), '0x4AAAAAAABkMYinukE8nzY');
  assert.equal(turnstileSiteKey({ VITE_TURNSTILE_SITE_KEY: '' }), null);
  assert.equal(turnstileSiteKey({ VITE_TURNSTILE_SITE_KEY: 'bad key"><script>' }), null);
  assert.equal(turnstileSiteKey({}), null);
});

test('callback URL', () => {
  assert.equal(oauthCallbackUrl('https://zikr-namaz-tracker.vercel.app'), 'https://zikr-namaz-tracker.vercel.app/auth/callback');
});

test('OAuth errors become friendly messages and never echo provider text', () => {
  assert.equal(parseOAuthError('', ''), null);
  assert.equal(parseOAuthError('?code=abc', ''), null);
  assert.equal(parseOAuthError('?error=access_denied&error_description=User+denied', ''), 'Google sign-in was cancelled.');
  assert.equal(parseOAuthError('', '#error=server_error&error_description=Identity+is+already+linked+to+another+user'),
    'That Google account is already linked to another account.');
  const generic = parseOAuthError('?error=server_error&error_description=<img src=x onerror=alert(1)>', '');
  assert.equal(generic, 'Google sign-in did not work. Please try again.');
});

test('identity labels and disconnect rule', () => {
  assert.equal(identityLabel('email'), 'Email and password');
  assert.equal(identityLabel('google'), 'Google');
  assert.equal(canDisconnect([{ provider: 'email' }]), false);
  assert.equal(canDisconnect([{ provider: 'email' }, { provider: 'google' }]), true);
  assert.equal(canDisconnect(null), false);
});

test('device timezone adopted only right after a new Google sign-up', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');
  const fresh = { app_metadata: { provider: 'google' }, user_metadata: { full_name: 'X' }, created_at: '2026-11-29T11:58:00Z' };
  const base = { authUser: fresh, profileTimeZone: 'Asia/Kolkata', deviceTimeZone: 'Europe/London', now };
  assert.equal(shouldAdoptDeviceTimeZone(base), true);
  assert.equal(shouldAdoptDeviceTimeZone({ ...base, deviceTimeZone: 'Asia/Kolkata' }), false, 'already the same');
  assert.equal(shouldAdoptDeviceTimeZone({ ...base, authUser: { ...fresh, created_at: '2026-11-28T11:58:00Z' } }), false, 'old account');
  assert.equal(shouldAdoptDeviceTimeZone({ ...base, authUser: { ...fresh, app_metadata: { provider: 'email' } } }), false, 'email sign-up');
  assert.equal(shouldAdoptDeviceTimeZone({ ...base, authUser: { ...fresh, user_metadata: { timezone: 'Asia/Dubai' } } }), false, 'timezone sent at sign-up');
  assert.equal(shouldAdoptDeviceTimeZone({ ...base, authUser: null }), false);
  assert.equal(shouldAdoptDeviceTimeZone({}), false);
});
