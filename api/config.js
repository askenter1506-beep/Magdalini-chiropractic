const ALLOWED_ORIGINS = new Set([
  'https://assessment.magdalinichiropractic.cy',
  'https://protection-bot-git-main-alex-a6f8.vercel.app'
]);

function applyCors(req, res) {
  const origin = req && req.headers && req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
}

module.exports = function handler(req, res) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET, OPTIONS'); return res.status(405).json({ ok: false }); }
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ turnstileSiteKey: (process.env.TURNSTILE_SITE_KEY || '').trim(), clinicPhoneDisplay: '+357 99 373304', clinicPhoneHref: '+35799373304' });
};
