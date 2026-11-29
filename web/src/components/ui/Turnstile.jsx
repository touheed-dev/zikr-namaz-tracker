import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { turnstileSiteKey } from '../../utils/authConfig.js';

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading = null;

function loadTurnstile() {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'));
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SCRIPT_SRC;
      s.async = true;
      s.defer = true;
      s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile missing')));
      s.onerror = () => { loading = null; reject(new Error('turnstile failed to load')); };
      document.head.appendChild(s);
    });
  }
  return loading;
}

/**
 * Cloudflare Turnstile bot check. Renders nothing unless VITE_TURNSTILE_SITE_KEY
 * is set. `onToken(token|null)`; the parent calls ref.reset() after each attempt
 * (a token can be used once).
 */
export const Turnstile = forwardRef(function Turnstile({ onToken, action }, ref) {
  const siteKey = turnstileSiteKey();
  const box = useRef(null);
  const widget = useRef(null);
  const tokenCb = useRef(onToken);
  tokenCb.current = onToken;
  const [failed, setFailed] = useState(false);

  useImperativeHandle(ref, () => ({
    reset() {
      tokenCb.current?.(null);
      if (widget.current != null && window.turnstile) window.turnstile.reset(widget.current);
    },
  }), []);

  useEffect(() => {
    if (!siteKey) return undefined;
    let cancelled = false;
    loadTurnstile()
      .then((ts) => {
        if (cancelled || !box.current) return;
        widget.current = ts.render(box.current, {
          sitekey: siteKey,
          action,
          theme: 'auto',
          callback: (t) => tokenCb.current?.(t),
          'expired-callback': () => tokenCb.current?.(null),
          'error-callback': () => tokenCb.current?.(null),
        });
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      if (widget.current != null && window.turnstile) {
        try { window.turnstile.remove(widget.current); } catch { /* already gone */ }
      }
      widget.current = null;
    };
  }, [siteKey, action]);

  if (!siteKey) return null;
  return (
    <div className="stack stack--sm">
      <div ref={box} aria-label="Security check" />
      {failed && (
        <div className="field__error" role="alert">
          The security check could not load. Check your connection or disable blockers for this site, then reload.
        </div>
      )}
    </div>
  );
});

/** True when a captcha token must be present before submitting. */
export function captchaRequired() {
  return Boolean(turnstileSiteKey());
}
