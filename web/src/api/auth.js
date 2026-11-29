import { db, rpc } from './client.js';
import { oauthCallbackUrl } from '../utils/authConfig.js';

function browserTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  } catch {
    return 'Asia/Kolkata';
  }
}

function authError(error) {
  const msg = error?.message || 'Something went wrong';
  if (/invalid login credentials/i.test(msg)) return new Error('Email or password is incorrect.');
  if (/email not confirmed/i.test(msg)) return new Error('Please confirm your email first. Check your inbox.');
  if (/rate limit/i.test(msg)) return new Error('Too many attempts. Please wait a minute and try again.');
  if (/captcha/i.test(msg)) return new Error('Please complete the security check and try again.');
  if (/failed to fetch/i.test(msg)) return new Error('You seem to be offline. Check your connection and try again.');
  return new Error(msg);
}

/** { id, name, email, settings } (+ timezone) or throws if signed out. */
export async function me() {
  const { data } = await db().auth.getSession();
  if (!data?.session) throw new Error('Not signed in');
  return rpc('get_me');
}

/** captchaToken is passed only when Turnstile is configured. */
function captchaOptions(captchaToken) {
  return captchaToken ? { captchaToken } : {};
}

export async function login(email, password, captchaToken) {
  const { error } = await db().auth.signInWithPassword({
    email: email.trim(), password, options: captchaOptions(captchaToken),
  });
  if (error) throw authError(error);
  return me();
}

/** Redirects to Google; the browser comes back to /auth/callback. */
export async function signInWithGoogle() {
  const { error } = await db().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: oauthCallbackUrl(window.location.origin) },
  });
  if (error) throw new Error('Google sign-in is not available right now. Please try again.');
}

/** [{ id, provider, identity_id, ... }] for the signed-in user. */
export async function identities() {
  const { data, error } = await db().auth.getUserIdentities();
  if (error) throw authError(error);
  return data?.identities || [];
}

/** Links Google to the signed-in account (manual linking must be enabled in Supabase). */
export async function linkGoogle() {
  const { error } = await db().auth.linkIdentity({
    provider: 'google',
    options: { redirectTo: `${window.location.origin}/profile` },
  });
  if (error) throw new Error('Could not start linking Google. Please try again.');
}

export async function unlinkIdentity(identity) {
  const { error } = await db().auth.unlinkIdentity(identity);
  if (error) throw new Error('Could not disconnect this sign-in method. Please try again.');
}

/** Supabase user object of the current session (provider, created_at, metadata), or null. */
export async function sessionUser() {
  const { data } = await db().auth.getSession();
  return data?.session?.user || null;
}

export { browserTimeZone };

/**
 * Returns the user shape. If email confirmation is switched on in Supabase,
 * there is no session yet: returns { needsConfirmation: true, email }.
 */
export async function signup(name, email, password, captchaToken) {
  const { data, error } = await db().auth.signUp({
    email: email.trim(),
    password,
    options: {
      data: { name: name.trim(), timezone: browserTimeZone() },
      emailRedirectTo: `${window.location.origin}/`,
      ...captchaOptions(captchaToken),
    },
  });
  if (error) throw authError(error);
  if (!data.session) return { needsConfirmation: true, email: email.trim() };
  return me();
}

export async function logout() {
  const { error } = await db().auth.signOut();
  if (error) {
    // still clear the local session so the user is never stuck signed in
    await db().auth.signOut({ scope: 'local' });
  }
}

export async function requestPasswordReset(email, captchaToken) {
  const { error } = await db().auth.resetPasswordForEmail(email.trim(), {
    redirectTo: `${window.location.origin}/reset-password`,
    ...captchaOptions(captchaToken),
  });
  // Same answer whether or not the account exists (no enumeration), but do
  // surface rate limits, failed security checks and network failures.
  if (error && /rate limit|failed to fetch|captcha/i.test(error.message)) throw authError(error);
}

export async function updatePassword(password) {
  const { error } = await db().auth.updateUser({ password });
  if (error) throw authError(error);
}
