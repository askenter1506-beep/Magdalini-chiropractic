// Cloudflare Pages Function for /api/lead (ported from the Vercel api/lead.js).
// Settings are read from Cloudflare environment variables (context.env). Uses Web APIs only.
import { splitFullName, validateName, validatePhone } from '../../lib/validation.js';

const DEFAULT_META_PIXEL_ID = '1025014860112458';

async function sha256Normalized(value) {
  if (!value) return undefined;
  const normalized = String(value).trim().toLowerCase();
  if (!normalized) return undefined;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function getClientIp(request) {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return request.headers.get('x-real-ip') || '';
}

async function parseBody(request) {
  let text = '';
  try { text = await request.text(); } catch { return {}; }
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

// Honeypot field names. 'website' is the legacy name still sent by cached old JS; remove once those caches expire.
const HONEYPOT_FIELDS = ['hp_note_x7', 'website'];

function honeypotTripped(body) {
  return HONEYPOT_FIELDS.some(name => String((body && body[name]) || '').trim());
}

// One structured line, deliberately WITHOUT name, phone or honeypot value.
function logHoneypotHit(body) {
  const id = String((body && body.submissionId) || '');
  const submissionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id.toLowerCase() : 'invalid';
  console.warn(JSON.stringify({ event: 'lead_rejected', reason: 'honeypot', submissionId, timestamp: new Date().toISOString() }));
}

async function verifyTurnstile(env, token, remoteIp) {
  const secretKey = (env.TURNSTILE_SECRET_KEY || '').trim();
  if (!secretKey) {
    throw new Error('Turnstile is not configured');
  }
  if (!token) {
    return { verified: false, reason: 'missing-token' };
  }

  const body = new URLSearchParams();
  body.append('secret', secretKey);
  body.append('response', token);
  if (remoteIp) body.append('remoteip', remoteIp);

  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(8000)
  });

  if (!response.ok) {
    throw new Error(`Turnstile HTTP ${response.status}`);
  }
  const data = await response.json();
  return {
    verified: Boolean(data.success),
    errorCodes: data['error-codes'] || []
  };
}

async function sheetOperation(env, lead, operation, extra = {}) {
  const webhookUrl = (env.GOOGLE_SHEET_WEBHOOK_URL || '').trim();
  const secret = (env.GOOGLE_SHEET_WEBHOOK_SECRET || '').trim();
  if (!webhookUrl || !secret) throw new Error('Required spreadsheet configuration is missing');
  const response = await fetch(webhookUrl, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'follow',
    body: JSON.stringify({ operation, secret, eventId: lead.eventId, timestampCyprus: lead.timestampCyprus, timestampIso: lead.timestampIso, fullName: lead.fullName, phoneE164: lead.phone.e164, phoneFormatted: lead.phone.formatted, pageUrl: lead.pageUrl, formLocation: lead.formLocation, utmSource: lead.utm.source, utmMedium: lead.utm.medium, utmCampaign: lead.utm.campaign, utmContent: lead.utm.content, utmTerm: lead.utm.term, fbclid: lead.fbclid, campaignId: lead.adIds.campaignId, adsetId: lead.adIds.adsetId, adId: lead.adIds.adId, ...extra }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('Spreadsheet request failed');
  const result = await response.json();
  if (!result || result.ok !== true || result.protocolVersion !== 2 || result.eventId !== lead.eventId) throw new Error('Spreadsheet did not explicitly confirm this request');
  return result;
}

function missingConfiguration(env) {
  const missing = ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'GOOGLE_SHEET_WEBHOOK_URL', 'GOOGLE_SHEET_WEBHOOK_SECRET'].filter(key => !String(env[key] || '').trim());
  const emailReady = env.RESEND_API_KEY && env.NOTIFICATION_EMAIL;
  const smsReady = env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && (env.TWILIO_FROM_NUMBER || env.TWILIO_MESSAGING_SERVICE_SID) && env.NOTIFICATION_SMS_TO;
  if (!emailReady && !smsReady) missing.push('NOTIFICATION_CHANNEL');
  return missing;
}

function safePageUrl(value) {
  try { const url = new URL(value); return url.protocol === 'https:' ? url.origin + url.pathname : ''; } catch { return ''; }
}

async function sendResendEmail(env, lead) {
  const apiKey = (env.RESEND_API_KEY || '').trim();
  const toRaw = (env.NOTIFICATION_EMAIL || '').trim();
  if (!apiKey || !toRaw) return { configured: false };

  const fromEmail =
    (env.RESEND_FROM_EMAIL || '').trim() ||
    'Magdalini Chiropractic Leads <onboarding@resend.dev>';
  const recipients = toRaw
    .split(',')
    .map((addr) => addr.trim())
    .filter(Boolean);

  const escapeHtml = (str) =>
    String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; color: #111c2c;">
      <div style="background: #00385d; color: #ffffff; padding: 24px 28px; border-radius: 14px 14px 0 0;">
        <div style="font-size: 12px; letter-spacing: 0.1em; text-transform: uppercase; color: #aff2c5; font-weight: 700;">Speed-to-Lead Alert</div>
        <h1 style="margin: 6px 0 0; font-size: 22px; line-height: 1.25;">New Callback Request</h1>
      </div>
      <div style="background: #ffffff; padding: 28px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 14px 14px;">
        <p style="margin: 0 0 18px; font-size: 15px; color: #4e5765;">
          Please return this callback request <strong>during clinic working hours</strong> from <strong>+357 99 373304</strong>:
        </p>
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 22px;">
          <tr>
            <td style="padding: 10px 0; border-bottom: 1px solid #edf2f7; color: #4e5765; width: 130px;">Full Name</td>
            <td style="padding: 10px 0; border-bottom: 1px solid #edf2f7; font-weight: 700; font-size: 16px;">${escapeHtml(lead.fullName)}</td>
          </tr>
          <tr>
            <td style="padding: 10px 0; border-bottom: 1px solid #edf2f7; color: #4e5765;">Phone Number</td>
            <td style="padding: 10px 0; border-bottom: 1px solid #edf2f7; font-weight: 700; font-size: 18px; color: #00385d;">
              <a href="tel:${escapeHtml(lead.phone.e164)}" style="color: #00385d; text-decoration: none;">${escapeHtml(lead.phone.formatted)}</a>
            </td>
          </tr>
          <tr>
            <td style="padding: 10px 0; border-bottom: 1px solid #edf2f7; color: #4e5765;">Submitted</td>
            <td style="padding: 10px 0; border-bottom: 1px solid #edf2f7;">${escapeHtml(lead.timestampCyprus)} (Cyprus time)</td>
          </tr>
          <tr>
            <td style="padding: 10px 0; border-bottom: 1px solid #edf2f7; color: #4e5765;">Form</td>
            <td style="padding: 10px 0; border-bottom: 1px solid #edf2f7;">${escapeHtml(lead.formLocation || 'Landing Page')}</td>
          </tr>
          ${
            lead.utm.campaign || lead.utm.source
              ? `<tr>
                  <td style="padding: 10px 0; border-bottom: 1px solid #edf2f7; color: #4e5765;">Campaign</td>
                  <td style="padding: 10px 0; border-bottom: 1px solid #edf2f7;">${escapeHtml([lead.utm.source, lead.utm.medium, lead.utm.campaign].filter(Boolean).join(' / '))}</td>
                </tr>`
              : ''
          }
        </table>
        <a href="tel:${escapeHtml(lead.phone.e164)}" style="display: inline-block; background: #2a6a47; color: #ffffff; text-decoration: none; font-weight: 700; padding: 14px 26px; border-radius: 999px; font-size: 15px;">
          Call ${escapeHtml(lead.firstName)} Now (${escapeHtml(lead.phone.formatted)})
        </a>
      </div>
    </div>
  `;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Idempotency-Key': lead.eventId,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: fromEmail,
      to: recipients,
      subject: `Call Back Now: ${lead.fullName} (${lead.phone.formatted})`,
      html,
      text: `New Callback Request (call during clinic working hours)\nName: ${lead.fullName}\nPhone: ${lead.phone.formatted}\nTime: ${lead.timestampCyprus}\nPage: ${lead.pageUrl}`
    }),
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Resend failed (${response.status}): ${text.slice(0, 200)}`);
  }

  return { configured: true, ok: true };
}

async function sendTwilioSms(env, lead) {
  const accountSid = (env.TWILIO_ACCOUNT_SID || '').trim();
  const authToken = (env.TWILIO_AUTH_TOKEN || '').trim();
  const fromNumber = (env.TWILIO_FROM_NUMBER || '').trim();
  const messagingServiceSid = (env.TWILIO_MESSAGING_SERVICE_SID || '').trim();
  const toRaw = (env.NOTIFICATION_SMS_TO || '').trim();

  if (!accountSid || !authToken || (!fromNumber && !messagingServiceSid) || !toRaw) {
    return { configured: false };
  }

  const recipients = toRaw
    .split(',')
    .map((num) => num.trim())
    .filter(Boolean);

  const authHeader = 'Basic ' + btoa(`${accountSid}:${authToken}`);
  const messageBody = `New callback lead (${lead.timestampCyprus}):\n${lead.fullName}\n${lead.phone.formatted}\nPlease call during clinic working hours.`;

  const results = await Promise.all(
    recipients.map(async (to) => {
      const form = new URLSearchParams();
      form.append('To', to);
      if (messagingServiceSid) {
        form.append('MessagingServiceSid', messagingServiceSid);
      } else {
        form.append('From', fromNumber);
      }
      form.append('Body', messageBody);

      const response = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: authHeader,
            'Content-Type': 'application/x-www-form-urlencoded'
          },
          body: form.toString(),
          signal: AbortSignal.timeout(10000)
        }
      );

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`Twilio SMS to ${to} failed (${response.status}): ${text.slice(0, 200)}`);
      }
      return true;
    })
  );

  return { configured: true, ok: results.every(Boolean) };
}

async function sendMetaCapiLead(env, lead) {
  const accessToken = (env.META_CAPI_ACCESS_TOKEN || '').trim();
  const pixelId = (env.META_PIXEL_ID || DEFAULT_META_PIXEL_ID).trim();
  if (!accessToken || !pixelId) return { configured: false };

  const userData = {
    ph: [await sha256Normalized(lead.phone.digitsWithCountry)],
    fn: [await sha256Normalized(lead.firstName)],
    ...(lead.phone.country ? { country: [await sha256Normalized(lead.phone.country)] } : {})
  };
  if (lead.lastName) {
    userData.ln = [await sha256Normalized(lead.lastName)];
  }
  if (lead.clientIp) {
    userData.client_ip_address = lead.clientIp;
  }
  if (lead.userAgent) {
    userData.client_user_agent = lead.userAgent;
  }
  if (lead.fbp) {
    userData.fbp = lead.fbp;
  }
  if (lead.fbc) {
    userData.fbc = lead.fbc;
  }

  const eventPayload = {
    data: [
      {
        event_name: 'Lead',
        event_time: Math.floor(Date.now() / 1000),
        event_id: lead.eventId,
        action_source: 'website',
        event_source_url: lead.pageUrl || 'https://magdalinichiropractic.cy/',
        user_data: userData,
        custom_data: {
          content_name: 'Callback Request',
          lead_type: 'phone_callback',
          form_location: lead.formLocation || 'hero',
          ...(lead.adIds && lead.adIds.campaignId ? { campaign_id: lead.adIds.campaignId } : {}),
          ...(lead.adIds && lead.adIds.adsetId ? { adset_id: lead.adIds.adsetId } : {}),
          ...(lead.adIds && lead.adIds.adId ? { ad_id: lead.adIds.adId } : {})
        }
      }
    ]
  };

  const testEventCode = (env.META_TEST_EVENT_CODE || '').trim();
  if (testEventCode) {
    eventPayload.test_event_code = testEventCode;
  }

  const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(accessToken)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(eventPayload),
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Meta CAPI failed (${response.status}): ${text.slice(0, 200)}`);
  }

  return { configured: true, ok: true };
}

const ALLOWED_ORIGINS = new Set([
  'https://assessment.magdalinichiropractic.cy',
  'https://protection-bot-git-main-alex-a6f8.vercel.app'
]);

function baseHeaders(request) {
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  const origin = request.headers.get('origin');
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
    headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type');
  }
  return headers;
}

export async function onRequest(context) {
  const { request, env } = context;
  const headers = baseHeaders(request);
  const json = (status, data) => {
    const h = new Headers(headers);
    h.set('Content-Type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify(data), { status, headers: h });
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') { headers.set('Allow', 'POST, OPTIONS'); return json(405, { ok: false, error: 'Method not allowed' }); }
  const body = await parseBody(request);
  if (honeypotTripped(body)) {
    logHoneypotHit(body);
    return json(200, { ok: true, trackLead: false });
  }
  const nameCheck = validateName(body.fullName);
  if (!nameCheck.valid) return json(400, { ok: false, field: 'fullName', error: nameCheck.message });
  const phoneCheck = validatePhone(body.phone);
  if (!phoneCheck.valid) return json(400, { ok: false, field: 'phone', error: phoneCheck.message });
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(body.submissionId || ''))) return json(400, { ok: false, code: 'REQUEST_ID_REQUIRED', error: 'Please reload the page and try again.' });
  const missing = missingConfiguration(env);
  if (missing.length) { console.error('[lead] Missing configuration names:', missing); return json(503, { ok: false, code: 'FORM_UNAVAILABLE', error: 'Online callback requests are temporarily unavailable. Please call us instead.' }); }
  const clientIp = getClientIp(request);
  try {
    const check = await verifyTurnstile(env, body.turnstileToken, clientIp);
    if (!check.verified) return json(403, { ok: false, code: 'TURNSTILE_FAILED', error: 'Please complete the security check and try again.' });
  } catch { return json(503, { ok: false, code: 'TURNSTILE_UNAVAILABLE', error: 'The security check is unavailable. Please try again or call us.' }); }
  const nameParts = splitFullName(nameCheck.cleaned);
  const now = new Date();
  const timestampCyprus = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Nicosia', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(now);
  const utm = body.utm && typeof body.utm === 'object' ? body.utm : {};
  const adIdsRaw = body.adIds && typeof body.adIds === 'object' ? body.adIds : {};
  const fbclid = String(body.fbclid || '').slice(0, 300);
  let fbc = String(body.fbc || '').slice(0, 400);
  if (!fbc && fbclid) fbc = `fb.1.${Date.now()}.${fbclid}`.slice(0, 400);
  const marketingConsent = body.marketingConsent !== false;
  const lead = { ...nameParts, eventId: 'lead_' + body.submissionId.toLowerCase(), timestampIso: now.toISOString(), timestampCyprus, phone: phoneCheck, pageUrl: safePageUrl(body.pageUrl), formLocation: String(body.formLocation || 'hero').slice(0, 60), fbclid, fbp: String(body.fbp || '').slice(0, 200), fbc, marketingConsent, clientIp, userAgent: String(request.headers.get('user-agent') || '').slice(0, 400), utm: Object.fromEntries(['source', 'medium', 'campaign', 'content', 'term'].map(key => [key, String(utm['utm_' + key] || '').slice(0, 120)])), adIds: { campaignId: String(adIdsRaw.campaign_id || utm.utm_id || '').slice(0, 120), adsetId: String(adIdsRaw.adset_id || '').slice(0, 120), adId: String(adIdsRaw.ad_id || '').slice(0, 120) } };
  let capture;
  try { capture = await sheetOperation(env, lead, 'capture'); }
  catch { console.error('[lead] Storage not confirmed', lead.eventId); return json(503, { ok: false, code: 'STORAGE_UNCONFIRMED', error: 'We could not confirm your request. Please retry or call us instead.' }); }
  if (capture.state !== 'notified') {
    if (!capture.claimToken) return json(409, { ok: false, code: 'REQUEST_IN_PROGRESS', error: 'Your request is still being processed. Please wait a moment and retry.' });
    const results = await Promise.allSettled([sendResendEmail(env, lead), sendTwilioSms(env, lead)]);
    const channels = results.flatMap((result, index) => result.status === 'fulfilled' && result.value && result.value.configured && result.value.ok ? [index === 0 ? 'email' : 'sms'] : []);
    let completion;
    try { completion = await sheetOperation(env, lead, 'complete', { claimToken: capture.claimToken, notificationSucceeded: channels.length > 0, channels }); }
    catch { return json(503, { ok: false, code: 'CONFIRMATION_PENDING', error: 'Your details were saved, but confirmation is delayed. Please retry or call us.' }); }
    if (!channels.length || completion.state !== 'notified') return json(503, { ok: false, code: 'NOTIFICATION_PENDING', error: 'Your details were saved, but we could not alert the clinic. Please retry or call us instead.' });
  }
  if (marketingConsent) {
    try { await sendMetaCapiLead(env, lead); } catch { console.error('[lead] Meta event delivery failed', lead.eventId); }
  }
  return json(200, { ok: true, trackLead: marketingConsent, eventId: lead.eventId, firstName: lead.firstName, lastName: lead.lastName, phoneFormatted: lead.phone.formatted, phoneDigits: lead.phone.digitsWithCountry, country: lead.phone.country.toLowerCase() });
}
