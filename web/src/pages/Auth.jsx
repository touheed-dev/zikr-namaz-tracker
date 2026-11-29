import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { auth } from '../api/index.js';
import { isConfigured } from '../lib/supabase.js';
import { Turnstile, captchaRequired } from '../components/ui/Turnstile.jsx';
import { isGoogleAuthEnabled, parseOAuthError } from '../utils/authConfig.js';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.9 6.2C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.6c0-1.6-.1-3.1-.4-4.6H24v8.7h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-16.7z" />
      <path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.2z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.2C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}

/** "Continue with Google". Hidden unless VITE_GOOGLE_AUTH_ENABLED === 'true'. */
function GoogleButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!isGoogleAuthEnabled()) return null;
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await auth.signInWithGoogle(); // navigates away on success
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <div className="stack stack--sm">
      <button type="button" className="btn btn--block btn--google" onClick={go} disabled={busy || !isConfigured}>
        <GoogleMark />
        <span>{busy ? 'Opening Google…' : 'Continue with Google'}</span>
      </button>
      {error && <div className="notice notice--error" role="alert">{error}</div>}
      <div className="divider-text small muted" aria-hidden="true">or</div>
    </div>
  );
}

/** Captcha token state + reset after every attempt (a token works once). */
function useCaptcha() {
  const ref = useRef(null);
  const [token, setToken] = useState(null);
  const required = captchaRequired();
  return {
    widget: <Turnstile ref={ref} onToken={setToken} />,
    token,
    missing: required && !token,
    reset: () => ref.current?.reset(),
  };
}

function Brand({ title, sub }) {
  return (
    <header className="stack stack--sm" style={{ marginBottom: 8 }}>
      <div className="eyebrow eyebrow--light">Zikr &amp; Namaz</div>
      <h1>{title}</h1>
      {sub && <p className="muted">{sub}</p>}
    </header>
  );
}

function Field({ id, label, error, ...props }) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>{label}</label>
      <input id={id} className="input" aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-err` : undefined} {...props} />
      {error && <div className="field__error" id={`${id}-err`}>{error}</div>}
    </div>
  );
}

function ConfigWarning() {
  if (isConfigured) return null;
  return (
    <div className="notice notice--error" role="alert">
      This build has no Supabase settings. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY and rebuild.
    </div>
  );
}

export function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const captcha = useCaptcha();
  const expired = location.state?.expired;

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const errs = {};
    if (!EMAIL_RE.test(email.trim())) errs.email = 'Enter a valid email address.';
    if (!password) errs.password = 'Enter your password.';
    if (captcha.missing) errs.form = 'Please complete the security check.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await login(email, password, captcha.token);
      const from = location.state?.from;
      const to = from && from.pathname && !['/login', '/signup'].includes(from.pathname)
        ? `${from.pathname}${from.search || ''}` : '/';
      navigate(to, { replace: true });
    } catch (err) {
      const hint = isGoogleAuthEnabled() && /incorrect/.test(err.message)
        ? ' If you signed up with Google, use Continue with Google.' : '';
      setErrors({ form: `${err.message}${hint}` });
      setBusy(false);
      captcha.reset();
    }
  };

  return (
    <>
      <Brand title="Welcome back" sub="Assalamu Alaikum. Sign in to continue." />
      <ConfigWarning />
      {expired && <div className="notice" role="status">Your session ended. Please sign in again.</div>}
      <GoogleButton />
      <form className="stack" onSubmit={submit} noValidate>
        <Field id="email" label="Email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        <Field id="password" label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
        {captcha.widget}
        {errors.form && <div className="notice notice--error" role="alert">{errors.form}</div>}
        <button type="submit" className="btn btn--primary btn--block" disabled={busy || !isConfigured}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <div className="row row--between small">
        <Link to="/forgot-password">Forgot password?</Link>
        <Link to="/signup" state={location.state}>Create an account</Link>
      </div>
    </>
  );
}

export function Signup() {
  const { signup } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState(null);
  const captcha = useCaptcha();

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const errs = {};
    if (!name.trim()) errs.name = 'Enter your name.';
    else if (name.trim().length > 60) errs.name = 'Use 60 characters or fewer.';
    if (!EMAIL_RE.test(email.trim())) errs.email = 'Enter a valid email address.';
    if (password.length < 8) errs.password = 'Use at least 8 characters.';
    if (captcha.missing) errs.form = 'Please complete the security check.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const res = await signup(name, email, password, captcha.token);
      if (res?.needsConfirmation) {
        setSentTo(res.email);
        setBusy(false);
        return;
      }
      navigate(location.state?.from?.pathname || '/', { replace: true });
    } catch (err) {
      setErrors({ form: err.message });
      setBusy(false);
      captcha.reset();
    }
  };

  if (sentTo) {
    return (
      <>
        <Brand title="Check your email" sub={`We sent a confirmation link to ${sentTo}. Open it on this device to finish signing up.`} />
        <Link to="/login" className="btn btn--primary btn--block">Back to sign in</Link>
      </>
    );
  }

  return (
    <>
      <Brand title="Create your account" sub="Private by default. Friends see only your name, points and streak." />
      <ConfigWarning />
      <GoogleButton />
      <form className="stack" onSubmit={submit} noValidate>
        <Field id="name" label="Name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} maxLength={60} />
        <Field id="email" label="Email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        <Field id="password" label="Password (8+ characters)" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
        {captcha.widget}
        {errors.form && <div className="notice notice--error" role="alert">{errors.form}</div>}
        <button type="submit" className="btn btn--primary btn--block" disabled={busy || !isConfigured}>{busy ? 'Creating…' : 'Create account'}</button>
      </form>
      <div className="small center">Already have an account? <Link to="/login" state={location.state}>Sign in</Link></div>
    </>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const captcha = useCaptcha();

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!EMAIL_RE.test(email.trim())) { setError('Enter a valid email address.'); return; }
    if (captcha.missing) { setError('Please complete the security check.'); return; }
    setError(null);
    setBusy(true);
    try {
      await auth.requestPasswordReset(email, captcha.token);
      setDone(true);
    } catch (err) {
      setError(err.message);
      captcha.reset();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Brand title="Reset your password" sub="Enter your email and we will send you a link." />
      {done ? (
        <div className="stack">
          <div className="notice notice--ok" role="status">If an account exists for that email, a reset link is on its way. Check your inbox and spam folder.</div>
          {/* Same text for everyone: saying which accounts use Google would reveal who has an account. */}
          {isGoogleAuthEnabled() && (
            <div className="notice" role="note">If this account uses Google sign-in, no reset email is needed: go back and use Continue with Google.</div>
          )}
        </div>
      ) : (
        <form className="stack" onSubmit={submit} noValidate>
          <Field id="email" label="Email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} error={error} />
          {captcha.widget}
          <button type="submit" className="btn btn--primary btn--block" disabled={busy || !isConfigured}>{busy ? 'Sending…' : 'Send reset link'}</button>
        </form>
      )}
      <div className="small center"><Link to="/login">Back to sign in</Link></div>
    </>
  );
}

export function ResetPassword() {
  const { status, reload } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const errs = {};
    if (password.length < 8) errs.password = 'Use at least 8 characters.';
    if (confirm !== password) errs.confirm = 'Passwords do not match.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await auth.updatePassword(password);
      await reload();
      navigate('/', { replace: true });
    } catch (err) {
      setErrors({ form: err.message });
      setBusy(false);
    }
  };

  if (status === 'loading') return <div className="skeleton" style={{ height: 240 }} aria-hidden="true" />;
  if (status !== 'signedIn') {
    return (
      <>
        <Brand title="Link expired" sub="This reset link is invalid or has expired. Request a new one." />
        <Link to="/forgot-password" className="btn btn--primary btn--block">Request a new link</Link>
      </>
    );
  }

  return (
    <>
      <Brand title="Choose a new password" />
      <form className="stack" onSubmit={submit} noValidate>
        <Field id="password" label="New password (8+ characters)" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
        <Field id="confirm" label="Repeat new password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} />
        {errors.form && <div className="notice notice--error" role="alert">{errors.form}</div>}
        <button type="submit" className="btn btn--primary btn--block" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
      </form>
    </>
  );
}

const CALLBACK_TIMEOUT_MS = 10000;

/**
 * /auth/callback: Google sends the browser back here. supabase-js reads the
 * session from the URL (implicit flow, detectSessionInUrl); once signed in,
 * PublicOnlyLayout moves on to Today. Errors are shown with a way back.
 */
export function AuthCallback() {
  const { status } = useAuth();
  const [error, setError] = useState(() => (
    typeof window !== 'undefined' ? parseOAuthError(window.location.search, window.location.hash) : null
  ));

  useEffect(() => {
    if (error || status === 'signedIn') return undefined;
    const t = setTimeout(() => setError('Google sign-in did not finish. Please try again.'), CALLBACK_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [error, status]);

  if (error) {
    return (
      <>
        <Brand title="Could not sign you in" />
        <div className="notice notice--error" role="alert">{error}</div>
        <Link to="/login" className="btn btn--primary btn--block">Back to sign in</Link>
      </>
    );
  }
  return (
    <div role="status" aria-live="polite" className="stack">
      <Brand title="Signing you in…" />
      <div className="skeleton" style={{ height: 120 }} aria-hidden="true" />
    </div>
  );
}

export function NotFound() {
  return (
    <div className="card state">
      <h1>Page not found</h1>
      <p className="muted">That page does not exist.</p>
      <Link to="/" className="btn btn--primary">Go to Today</Link>
    </div>
  );
}
