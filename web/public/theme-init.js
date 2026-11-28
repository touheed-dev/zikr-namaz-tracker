// Applies the saved palette before the app renders, so there is no flash of
// the default theme. Loaded as a same-origin file so the CSP can stay
// `script-src 'self'` (no inline scripts, no hashes to keep in sync).
(function () {
  try {
    var t = localStorage.getItem('zn_theme');
    if (t && /^[a-z]{1,20}$/.test(t)) document.documentElement.dataset.palette = t;
  } catch {
    /* storage blocked: keep the default palette */
  }
})();
