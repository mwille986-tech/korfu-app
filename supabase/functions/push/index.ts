// Supabase Edge Function "push": verschickt Web-Push-Nachrichten.
// Ohne fremde Bibliothek für die Verschlüsselung (Web Crypto, RFC 8291 + RFC 8292).
// Datenbankzugang über die automatisch gesetzte Variable SUPABASE_DB_URL.
// Die VAPID-Schlüssel erzeugt die Funktion beim ersten Aufruf selbst und speichert sie in korfu.keys.

import postgres from 'npm:postgres@3.4.5';

// ---------------------------------------------------------------- WEBPUSH-KERN (Anfang)
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => { const p = '='.repeat((4 - s.length % 4) % 4); const b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); };
const cat = (...a) => { const n = a.reduce((s, x) => s + x.length, 0), o = new Uint8Array(n); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

async function makeVapidKeys() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { pub: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)), jwk: await crypto.subtle.exportKey('jwk', kp.privateKey) };
}

async function vapidHeader(endpoint, keys, subject) {
  const aud = new URL(endpoint).origin;
  const h = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const p = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const k = await crypto.subtle.importKey('jwk', keys.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, enc.encode(h + '.' + p));
  return `vapid t=${h}.${p}.${b64u(sig)}, k=${keys.pub}`;
}

async function encrypt(payload, p256dh, auth) {
  const ua = unb64u(p256dh), secret = unb64u(auth);
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const prkKey = await hmac(secret, shared);
  const ikm = await hmac(prkKey, cat(enc.encode('WebPush: info\0'), ua, as, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(payload), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return cat(salt, rs, new Uint8Array([as.length]), as, ct);
}

async function sendOne(sub, payload, keys, subject) {
  const body = await encrypt(payload, sub.p256dh, sub.auth);
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { Authorization: await vapidHeader(sub.endpoint, keys, subject), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal' },
    body
  });
  return r.status;
}
// ---------------------------------------------------------------- WEBPUSH-KERN (Ende)

const SUBJECT = Deno.env.get('PUSH_SUBJECT') || 'https://mwille986-tech.github.io/korfu-app/';
const sql = postgres(Deno.env.get('SUPABASE_DB_URL'), { max: 2, prepare: false });
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

let keysCache = null;
async function getKeys() {
  if (keysCache) return keysCache;
  const rows = await sql`select vapid from korfu.keys where id = 1`;
  if (rows.length) return (keysCache = rows[0].vapid);
  const k = await makeVapidKeys();
  await sql`insert into korfu.keys(id, vapid) values (1, ${sql.json(k)}) on conflict (id) do nothing`;
  const again = await sql`select vapid from korfu.keys where id = 1`;
  return (keysCache = again[0].vapid);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Nur POST' }, 405);
  let b;
  try { b = await req.json(); } catch { return json({ error: 'Ungültige Anfrage' }, 400); }
  try {
    const keys = await getKeys();
    if (b.kind === 'key') return json({ key: keys.pub });
    if (!['news', 'remind', 'test'].includes(b.kind) || typeof b.token !== 'string') return json({ error: 'Ungültige Anfrage' }, 400);
    const [{ plan }] = await sql`select korfu.push_plan(${b.token}, ${b.kind}, ${Number(b.id) || 0}) as plan`;
    const payload = JSON.stringify({ title: plan.title, body: plan.body, tag: b.kind === 'news' ? 'news-' + b.id : b.kind, url: './' });
    let sent = 0;
    await Promise.all(plan.subs.map(async (s) => {
      try {
        const st = await sendOne(s, payload, keys, SUBJECT);
        if (st >= 200 && st < 300) sent++;
        else if (st === 404 || st === 410) await sql`select korfu.push_drop(${s.endpoint})`;
      } catch (_) { /* einzelnes Gerät nicht erreichbar */ }
    }));
    return json({ count: plan.count, devices: plan.subs.length, sent });
  } catch (e) {
    const msg = String(e?.message || e);
    return json({ error: msg.length < 200 ? msg : 'Fehler im Push-Dienst' }, 400);
  }
});
