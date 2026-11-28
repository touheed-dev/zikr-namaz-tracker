import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { feedback as feedbackApi } from '../api/index.js';
import { Card, Icon } from '../components/ui/index.jsx';
import { PageHead } from '../components/layout/AppShell.jsx';
import {
  FEEDBACK_CATEGORIES, FEEDBACK_MAX, FEEDBACK_MIN, deviceString, feedbackLength,
  formatNextAllowed, safeAppVersion, validateFeedback,
} from '../utils/feedback.js';

const SOURCE_URL = 'https://github.com/touheed-dev/zikr-namaz-tracker';
const APP_VERSION = safeAppVersion(typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '');

function FeedbackForm() {
  const { user } = useAuth();
  const [category, setCategory] = useState('');
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState({});
  const [state, setState] = useState('idle'); // idle | sending | sent | limited | error
  const [nextAt, setNextAt] = useState(null);
  const device = deviceString();

  // If feedback was already sent in the last 24h, say so up front.
  useEffect(() => {
    let cancelled = false;
    feedbackApi.cooldown()
      .then((at) => { if (!cancelled && at) { setNextAt(at); setState('limited'); } })
      .catch(() => { /* the server still enforces the limit on submit */ });
    return () => { cancelled = true; };
  }, []);

  const length = feedbackLength(message);
  const lengthBad = message.length > 0 && (length < FEEDBACK_MIN || length > FEEDBACK_MAX);

  const submit = async (e) => {
    e.preventDefault();
    const found = validateFeedback({ category, message });
    setErrors(found);
    if (Object.keys(found).length) return;
    setState('sending');
    try {
      await feedbackApi.submit({ category, message, appVersion: APP_VERSION, device });
      setState('sent');
      setMessage('');
      setCategory('');
    } catch (err) {
      if (err.auth) return;
      if (/rate_limited/.test(err.message)) {
        const at = await feedbackApi.cooldown().catch(() => null);
        setNextAt(at);
        setState('limited');
        return;
      }
      setErrors({ form: /offline/i.test(err.message) ? err.message : 'Could not send your feedback. Please try again.' });
      setState('error');
    }
  };

  if (state === 'sent') {
    return (
      <div className="notice notice--ok" role="status">
        Thanks! Your feedback was sent.
      </div>
    );
  }

  if (state === 'limited') {
    return (
      <div className="notice" role="status">
        You can send one feedback every 24 hours.
        {nextAt ? ` Next: ${formatNextAllowed(nextAt, user?.timezone)}.` : ''}
      </div>
    );
  }

  const busy = state === 'sending';
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <div className="field">
        <div className="field__label" id="fb-category-label">What is it about?</div>
        <div className="row" role="group" aria-labelledby="fb-category-label" aria-describedby={errors.category ? 'fb-category-error' : undefined}>
          {FEEDBACK_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              className="chip chip--btn"
              aria-pressed={category === c.id}
              disabled={busy}
              onClick={() => { setCategory(c.id); setErrors((x) => ({ ...x, category: undefined })); }}
            >
              {c.label}
            </button>
          ))}
        </div>
        {errors.category && <div className="field__error" id="fb-category-error">{errors.category}</div>}
      </div>

      <div className="field">
        <label className="field__label" htmlFor="fb-message">Your message</label>
        <textarea
          id="fb-message"
          className="input textarea"
          value={message}
          maxLength={FEEDBACK_MAX + 200}
          disabled={busy}
          aria-invalid={Boolean(errors.message) || undefined}
          aria-describedby="fb-counter fb-message-error"
          onChange={(e) => { setMessage(e.target.value); if (errors.message) setErrors((x) => ({ ...x, message: undefined })); }}
          placeholder="What happened, or what would make the app better?"
        />
        <div className="row row--between">
          {errors.message ? <div className="field__error" id="fb-message-error">{errors.message}</div> : <span id="fb-message-error" />}
          <div className="field__counter" id="fb-counter" data-state={lengthBad ? 'bad' : 'ok'} aria-live="polite">
            {length} / {FEEDBACK_MAX}
          </div>
        </div>
      </div>

      <div>
        <div className="field__label">Sent with your message</div>
        <dl className="attached">
          <dt>App version</dt><dd>{APP_VERSION || 'unknown'}</dd>
          <dt>Device</dt><dd>{device}</dd>
        </dl>
        <div className="tiny muted mt-8">Your account is linked so you are not asked again within 24 hours. Your email address is never included.</div>
      </div>

      {errors.form && <div className="notice notice--error" role="alert">{errors.form}</div>}
      <button type="submit" className="btn btn--primary btn--block" disabled={busy}>
        {busy ? 'Sending…' : 'Send feedback'}
      </button>
    </form>
  );
}

export default function Developer() {
  return (
    <>
      <PageHead title="Developer" sub="Open source, and listening to you" />
      <div className="stack">
        <Card>
          <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
            <span className="more-row__icon-wrap"><Icon name="code" size={22} /></span>
            <div className="grow stack" style={{ gap: 8 }}>
              <p style={{ margin: 0 }}>This app is open source.</p>
              <a className="btn" href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
                View source code <Icon name="external" size={16} />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </div>
          </div>
        </Card>
        <Card title="Send feedback">
          <FeedbackForm />
        </Card>
      </div>
    </>
  );
}
