import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(join(webRoot, p), 'utf8');

const vercel = JSON.parse(read('vercel.json'));
const allHeaders = vercel.headers.find((h) => h.source === '/(.*)').headers;
const header = (k) => allHeaders.find((h) => h.key === k)?.value || '';
const csp = header('Content-Security-Policy');
const directives = Object.fromEntries(
  csp.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
    const [name, ...values] = d.split(/\s+/);
    return [name, values];
  }),
);

/** Origins that only appear as links the user opens (navigation is not limited by CSP). */
const LINK_ONLY = new Set(['https://github.com', 'https://vercel.com']);

function sourceFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(js|jsx)$/.test(name) && !/\.test\.js$/.test(name)) out.push(p);
  }
  return out;
}

function allowedBy(origin, list = []) {
  return list.some((src) => {
    if (src === origin) return true;
    const m = src.match(/^(https?|wss?):\/\/\*\.(.+)$/);
    if (!m) return false;
    const u = new URL(origin);
    return u.protocol === `${m[1]}:` && u.hostname.endsWith(`.${m[2]}`);
  });
}

test('index.html has no inline scripts (CSP script-src stays self only)', () => {
  const html = read('index.html');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length > 0);
  for (const [, attrs, body] of scripts) {
    assert.match(attrs, /\bsrc=/, 'every <script> loads a file');
    assert.equal(body.trim(), '', 'no inline script body');
  }
  assert.ok(!/\son[a-z]+=/i.test(html), 'no inline event handlers');
});

test('script-src allows no inline code or eval', () => {
  const scriptSrc = directives['script-src'] || [];
  assert.ok(scriptSrc.includes("'self'"));
  assert.ok(!scriptSrc.includes("'unsafe-inline'"));
  assert.ok(!scriptSrc.includes("'unsafe-eval'"));
});

test('the theme pre-paint script is served as a file, not rewritten to index.html', () => {
  const html = read('index.html');
  assert.match(html, /<script src="\/theme-init\.js"><\/script>/);
  assert.ok(read('public/theme-init.js').includes('zn_theme'));
  const rewrite = vercel.rewrites[0].source;
  assert.ok(rewrite.includes('theme-init\\.js'), 'excluded from the SPA rewrite');
});

test('no unused third-party origins (Aladhan was removed)', () => {
  assert.ok(!csp.includes('aladhan'), 'api.aladhan.com is no longer allowed');
});

test('every external origin used in src/ is allowed by the CSP', () => {
  const fetchable = [
    ...(directives['connect-src'] || []),
    ...(directives['media-src'] || []),
    ...(directives['img-src'] || []),
    ...(directives['font-src'] || []),
    ...(directives['style-src'] || []),
    ...(directives['frame-src'] || []),
    ...(directives['script-src'] || []),
  ];
  const origins = new Set();
  for (const file of sourceFiles(join(webRoot, 'src'))) {
    for (const [url] of readFileSync(file, 'utf8').matchAll(/https:\/\/[a-z0-9.-]+\.[a-z]{2,}/gi)) {
      origins.add(new URL(url).origin);
    }
  }
  for (const origin of origins) {
    if (LINK_ONLY.has(origin)) continue;
    assert.ok(allowedBy(origin, fetchable), `${origin} must be allowed by the CSP`);
  }
});

test('Supabase REST, realtime and Edge Functions are reachable; Vercel Analytics is same-origin', () => {
  const connect = directives['connect-src'] || [];
  assert.ok(allowedBy('https://abcdefgh.supabase.co', connect), 'REST / Edge Functions (/functions/v1/notify-feedback)');
  assert.ok(allowedBy('wss://abcdefgh.supabase.co', connect), 'realtime');
  assert.ok(connect.includes("'self'"), '/_vercel/insights is same-origin');
  assert.ok(vercel.rewrites[0].source.includes('_vercel/'), '/_vercel/* is never rewritten to index.html');
});

test('Cloudflare Turnstile is the only third-party script and frame', () => {
  const scriptSrc = directives['script-src'] || [];
  assert.deepEqual(scriptSrc, ["'self'", 'https://challenges.cloudflare.com']);
  assert.deepEqual(directives['frame-src'], ['https://challenges.cloudflare.com']);
});

test('security headers are present', () => {
  assert.equal(header('X-Content-Type-Options'), 'nosniff');
  assert.equal(header('X-Frame-Options'), 'DENY');
  assert.equal(header('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.match(header('Strict-Transport-Security'), /max-age=63072000; includeSubDomains/);
  assert.match(header('Permissions-Policy'), /geolocation=\(self\)/);
  assert.equal(header('Cross-Origin-Opener-Policy'), 'same-origin');
  assert.deepEqual(directives['frame-ancestors'], ["'none'"]);
  assert.deepEqual(directives['object-src'], ["'none'"]);
});
