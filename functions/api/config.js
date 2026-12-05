// Cloudflare Pages Function for /api/config (ported from the Vercel api/config.js).
const ALLOWED_ORIGINS = new Set([
  'https://assessment.magdalinichiropractic.cy',
  'https://protection-bot-git-main-alex-a6f8.vercel.app'
]);

function corsHeaders(request) {
  const headers = new Headers();
  const origin = request.headers.get('origin');
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
    headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type');
  }
  return headers;
}

export function onRequest(context) {
  const { request, env } = context;
  const headers = corsHeaders(request);
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }
  headers.set('Content-Type', 'application/json; charset=utf-8');
  if (request.method !== 'GET') {
    headers.set('Allow', 'GET, OPTIONS');
    return new Response(JSON.stringify({ ok: false }), { status: 405, headers });
  }
  headers.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify({ turnstileSiteKey: String(env.TURNSTILE_SITE_KEY || '').trim(), clinicPhoneDisplay: '+357 99 373304', clinicPhoneHref: '+35799373304' }), { status: 200, headers });
}
