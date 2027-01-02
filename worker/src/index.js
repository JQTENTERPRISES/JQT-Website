// Three website forms. Accept validated submissions only after Cloudflare
// accepts the message for the verified inbox. No external account needed.
import { EmailMessage } from 'cloudflare:email';

const ROLES = ['Owner', 'General Manager', 'Operations', 'Housekeeping leadership', 'Other'];
const ROOMS = ['Under 50', '50 to 99', '100 to 150', '151 to 250', '250+'];
const TYPES = {
  kept_demo:        { line: 'Kept',        label: 'Rowan gate' },
  kept_walkthrough: { line: 'Kept',        label: 'Walkthrough request' },
  jqt_project:      { line: 'JQT Project', label: 'JQT project' },
};

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname !== '/api/lead') return json(404, { ok: false, error: 'not_found' });
    if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });

    const origin = req.headers.get('origin');
    if (origin !== env.SITE_ORIGIN) return json(403, { ok: false, error: 'origin' });
    if (!(req.headers.get('content-type') || '').startsWith('application/json')) return json(415, { ok: false, error: 'type' });
    if (Number(req.headers.get('content-length') || 0) > 16384) return json(413, { ok: false, error: 'size' });

    const ip = req.headers.get('cf-connecting-ip') || 'unknown';
    if (env.LIMITER) {
      const { success } = await env.LIMITER.limit({ key: ip });
      if (!success) return json(429, { ok: false, error: 'rate' });
    }

    // Cap the body by what actually arrives, not by the Content-Length header,
    // which a chunked request does not send.
    let body;
    try {
      const text = await req.text();
      if (text.length > 16384) return json(413, { ok: false, error: 'size' });
      body = JSON.parse(text);
    } catch { return json(400, { ok: false, error: 'json' }); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { ok: false, error: 'json' });

    // Bots: a filled honeypot, a form "filled" in under two seconds, or no fill
    // time at all (the real form always sends one) gets the same answer a person
    // gets, so there is nothing to learn from probing it.
    const elapsed = Number(body.elapsed);
    if (body.website || !Number.isFinite(elapsed) || elapsed < 2000) return json(200, { ok: true });

    const v = validate(body);
    if (v.errors) return json(422, { ok: false, error: 'invalid', fields: v.errors });

    if (!await handle(v.lead, env)) {
      return json(503, { ok: false, error: 'delivery' });
    }
    return json(200, { ok: true });
  },
};

// ---------------------------------------------------------------- validation

const clean = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const cleanBlock = (s, max) => (typeof s === 'string' ? s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '');

function validate(b) {
  const errors = {};
  const type = TYPES[b.type] ? b.type : null;
  if (!type) return { errors: { type: 'unknown' } };
  const kept = type !== 'jqt_project';

  const name = clean(b.name, 120);
  const email = clean(b.email, 254).toLowerCase();
  const company = clean(b.company, 160);
  const role = ROLES.includes(b.role) ? b.role : '';
  const rooms = ROOMS.includes(b.rooms) ? b.rooms : '';
  const message = cleanBlock(b.message, 4000);

  if (name.length < 2) errors.name = 'required';
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) errors.email = 'invalid';
  if (company.length < 2) errors.company = 'required';
  if (!role) errors.role = 'required';
  if (kept && !rooms) errors.rooms = 'required';
  if (type === 'jqt_project' && message.length < 5) errors.message = 'required';
  if (Object.keys(errors).length) return { errors };

  const a = b.attr && typeof b.attr === 'object' ? b.attr : {};
  const firstSeen = Date.parse(a.first_seen);
  const attr = {
    utm_source: clean(a.utm_source, 120), utm_medium: clean(a.utm_medium, 120),
    utm_campaign: clean(a.utm_campaign, 160), utm_content: clean(a.utm_content, 160),
    landing_page: clean(a.landing_page, 300), referrer: clean(a.referrer, 200),
    first_seen: Number.isFinite(firstSeen) && firstSeen <= Date.now() ? new Date(firstSeen).toISOString() : '',
  };
  return { lead: { type, name, email, company, role, rooms, message, attr, page: clean(b.page, 300), at: new Date().toISOString() } };
}

// ---------------------------------------------------------------- handling

const EMAIL_DEADLINE_MS = 8000;

async function handle(lead, env) {
  let timer;
  try {
    const deadline = new Promise(resolve => {
      timer = setTimeout(() => resolve(false), EMAIL_DEADLINE_MS);
    });
    // A timeout cannot recall a message already in transit. Never auto-resend.
    const accepted = await Promise.race([notify(lead, env).then(() => true), deadline]);
    if (!accepted) console.error('lead_delivery_timeout');
    return accepted;
  } catch {
    console.error('lead_delivery_failed');
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function noteBody(l) {
  const lines = [
    `${TYPES[l.type].label}, ${new Date(l.at).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' })} ET`,
    `${l.name} <${l.email}>, ${l.role}`,
    `${l.company}${l.rooms ? `, ${l.rooms} rooms` : ''}`,
  ];
  if (l.message) lines.push('', l.message);
  if (l.page) lines.push('', `Submitted on ${l.page}`);
  return lines.join('\n');
}

// ---------------------------------------------------------------- email

async function notify(lead, env) {
  const t = TYPES[lead.type];
  const subject = `${t.line === 'Kept' ? 'Kept' : 'JQT'} lead: ${t.label}, ${lead.company} (${lead.name})`;
  const a = lead.attr;
  const body = [
    noteBody(lead),
    '',
    'Attribution',
    `  source ${a.utm_source || '-'} / medium ${a.utm_medium || '-'} / campaign ${a.utm_campaign || '-'} / content ${a.utm_content || '-'}`,
    `  landing ${a.landing_page || '-'}, referrer ${a.referrer || 'direct'}, first seen ${a.first_seen || '-'}`,
    '',
    'Reply to this email to answer them directly.',
  ].join('\n');

  const raw = mime({
    from: `JQT Leads <${env.FROM_ADDR}>`, to: env.NOTIFY_TO, replyTo: `${lead.email}`,
    subject, body, domain: env.FROM_ADDR.split('@')[1],
  });
  await env.NOTIFY.send(new EmailMessage(env.FROM_ADDR, env.NOTIFY_TO, raw));
}

function mime({ from, to, replyTo, subject, body, domain }) {
  const enc = (s) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`;
  const lines = [
    `From: ${from}`,
    `To: ${to}`,
    `Reply-To: ${replyTo}`,
    `Subject: ${enc(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64(body).replace(/.{76}/g, '$&\r\n'),
  ];
  return lines.join('\r\n');
}

function b64(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin);
}

export { validate, mime };
