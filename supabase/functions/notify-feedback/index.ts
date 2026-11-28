// notify-feedback: emails the owner when someone sends feedback from the app.
//
// Called by the web client right after the submit_feedback RPC with { id }.
// - Verifies the caller's JWT and that the feedback row belongs to the caller.
// - Reads the row with the service role key (server-side env only, never sent
//   to the browser).
// - Idempotent: emailed_at is claimed atomically before sending, so retries or
//   parallel calls never send twice; on a provider failure the claim is undone.
// - Every piece of user text is HTML-escaped; a plain-text part is sent too.
// - Never returns the destination address or provider errors (generic only).
//
// Env: RESEND_API_KEY, FEEDBACK_TO_EMAIL (set with `supabase secrets set`),
//      SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (provided by Supabase).

import { createClient } from 'npm:@supabase/supabase-js@2';

const FROM = 'Zikr & Namaz <onboarding@resend.dev>';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_ORIGINS = new Set([
  'https://zikr-namaz-tracker.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
]);
// Vercel preview deployments of this project only
const PREVIEW_ORIGIN_RE = /^https:\/\/zikr-namaz-tracker-[a-z0-9-]+\.vercel\.app$/;

function corsHeaders(origin: string | null): Record<string, string> {
  const base: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (origin && (ALLOWED_ORIGINS.has(origin) || PREVIEW_ORIGIN_RE.test(origin))) {
    base['Access-Control-Allow-Origin'] = origin;
  }
  return base;
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Header-safe single line (no CR/LF), bounded length. */
function oneLine(value: unknown, max: number): string {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max);
}

type FeedbackRow = {
  id: string;
  user_id: string;
  category: string;
  message: string;
  app_version: string | null;
  device: string | null;
  created_at: string;
  emailed_at: string | null;
};

function buildEmail(row: FeedbackRow) {
  const version = row.app_version ? `v${oneLine(row.app_version, 20)}` : 'unknown version';
  const subject = `[Feedback] ${oneLine(row.category, 20)} - ${version}`;
  const text = [
    `Category: ${row.category}`,
    `App version: ${row.app_version ?? 'unknown'}`,
    `Device: ${row.device ?? 'not given'}`,
    `Sent: ${row.created_at}`,
    `Feedback id: ${row.id}`,
    '',
    row.message,
  ].join('\n');
  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;line-height:1.5">
<h2 style="margin:0 0 12px">New feedback: ${escapeHtml(row.category)}</h2>
<table style="border-collapse:collapse;margin-bottom:16px">
<tr><td style="padding:2px 12px 2px 0;color:#555">App version</td><td>${escapeHtml(row.app_version ?? 'unknown')}</td></tr>
<tr><td style="padding:2px 12px 2px 0;color:#555">Device</td><td>${escapeHtml(row.device ?? 'not given')}</td></tr>
<tr><td style="padding:2px 12px 2px 0;color:#555">Sent</td><td>${escapeHtml(row.created_at)}</td></tr>
<tr><td style="padding:2px 12px 2px 0;color:#555">Feedback id</td><td>${escapeHtml(row.id)}</td></tr>
</table>
<div style="white-space:pre-wrap;border-left:3px solid #ccc;padding-left:12px">${escapeHtml(row.message)}</div>
</body></html>`;
  return { subject, text, html };
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(origin) });
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405, origin);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const resendKey = Deno.env.get('RESEND_API_KEY');
  const toEmail = Deno.env.get('FEEDBACK_TO_EMAIL');
  if (!supabaseUrl || !anonKey || !serviceKey || !resendKey || !toEmail) {
    console.error('notify-feedback: missing configuration');
    return json({ ok: false, error: 'Not available' }, 503, origin);
  }

  // 1. Who is calling?
  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  if (!token) return json({ ok: false, error: 'Unauthorized' }, 401, origin);
  const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
  const { data: userData, error: userError } = await authClient.auth.getUser(token);
  const callerId = userData?.user?.id;
  if (userError || !callerId) return json({ ok: false, error: 'Unauthorized' }, 401, origin);

  // 2. Which feedback?
  let id = '';
  try {
    const body = await req.json();
    id = typeof body?.id === 'string' ? body.id : '';
  } catch {
    id = '';
  }
  if (!UUID_RE.test(id)) return json({ ok: false, error: 'Bad request' }, 400, origin);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  // 3. Claim the row atomically: only the owner's own, not-yet-emailed row.
  const { data: claimed, error: claimError } = await admin
    .from('feedback')
    .update({ emailed_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', callerId)
    .is('emailed_at', null)
    .select('id, user_id, category, message, app_version, device, created_at, emailed_at')
    .maybeSingle();

  if (claimError) {
    console.error('notify-feedback: claim failed', claimError.code);
    return json({ ok: false, error: 'Could not send' }, 500, origin);
  }
  if (!claimed) {
    // Not the caller's row, unknown id, or already emailed: same answer.
    return json({ ok: true }, 200, origin);
  }

  // 4. Send
  const { subject, text, html } = buildEmail(claimed as FeedbackRow);
  let sent = false;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [toEmail], subject, text, html }),
    });
    sent = res.ok;
    if (!sent) console.error('notify-feedback: provider status', res.status);
  } catch (err) {
    console.error('notify-feedback: provider unreachable', err instanceof Error ? err.name : 'error');
  }

  if (!sent) {
    // Release the claim so a later call can retry; the feedback itself is saved.
    await admin.from('feedback').update({ emailed_at: null }).eq('id', id).eq('user_id', callerId);
    return json({ ok: false, error: 'Could not send' }, 502, origin);
  }
  return json({ ok: true }, 200, origin);
});
