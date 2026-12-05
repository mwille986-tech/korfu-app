// Korfu Törn – Reise-App für die Segelgruppe.
// Eine Datei, kein Build-Schritt. Daten kommen über das Backend-Modul unten
// (Supabase im echten Betrieb, PGlite im Browser im Demo-Modus – beide mit derselben SQL-Logik).

const VERSION = '1.0.1';

/* =====================================================================
   Backend (austauschbar): rpc(name, args) und fn(body) für den Push-Dienst
   ===================================================================== */
const CFG = window.KORFU_CONFIG || {};
const ARGS = {
  api_ping: [], api_check_code: ['code'], api_names: ['code'], api_login: ['code', 'name', 'pin'],
  api_register: ['code', 'name', 'pin'], api_logout: ['token'], api_photo: ['token', 'entry'],
  api_state: ['token', 'known'], api_act: ['token', 'kind', 'a']
};
class ApiError extends Error { constructor(m, offline = false) { super(m); this.offline = offline; } }

function supabaseBackend() {
  const base = CFG.supabaseUrl.replace(/\/+$/, '');
  const H = { apikey: CFG.supabaseKey, 'Content-Type': 'application/json' };
  async function call(url, body) {
    let r;
    try { r = await fetch(url, { method: 'POST', headers: H, body: JSON.stringify(body) }); }
    catch (e) { throw new ApiError('Keine Verbindung. Bitte später noch einmal versuchen.', true); }
    const txt = await r.text(); let j = null;
    try { j = txt ? JSON.parse(txt) : null; } catch (e) { /* kein JSON */ }
    if (!r.ok) throw new ApiError((j && (j.message || j.error)) || 'Fehler ' + r.status);
    return j;
  }
  return {
    live: true,
    rpc: (fn, args = {}) => call(`${base}/rest/v1/rpc/${fn}`, args),
    fn: body => call(`${base}/functions/v1/push`, body)
  };
}

function demoBackend() {
  let dbp = null;
  async function seed(d) {
    const [a, b] = await Promise.all(['supabase/setup.sql', 'supabase/seed.sql'].map(u => fetch(u, { cache: 'no-cache' }).then(r => r.text())));
    await d.exec(a); await d.exec(b);
  }
  function db() {
    if (!dbp) dbp = (async () => {
      const { PGlite } = await import('./vendor/pglite/index.js');
      const { pgcrypto } = await import('./vendor/pglite/contrib/pgcrypto.js');
      let d;
      try { d = await PGlite.create('idb://korfu-demo', { extensions: { pgcrypto } }); }
      catch (e) { d = await PGlite.create({ extensions: { pgcrypto } }); } // z. B. privates Fenster ohne IndexedDB
      const r = await d.query("select to_regclass('korfu.trip') is not null as ok");
      if (!r.rows[0].ok) await seed(d);
      return d;
    })();
    return dbp;
  }
  return {
    live: false,
    async rpc(fn, args = {}) {
      const d = await db();
      const names = ARGS[fn];
      const vals = names.map(n => { const v = args[n]; return v === undefined ? null : (v !== null && typeof v === 'object') ? JSON.stringify(v) : v; });
      const ph = names.map((n, i) => `${n} => $${i + 1}`).join(', ');
      try { return (await d.query(`select public.${fn}(${ph}) as r`, vals)).rows[0].r; }
      catch (e) { throw new ApiError(e.message); }
    },
    async fn() { throw new ApiError('Push-Nachrichten gibt es erst im echten Betrieb.'); },
    async reset() { const d = await db(); await seed(d); }
  };
}

const backend = (CFG.supabaseUrl && CFG.supabaseKey) ? supabaseBackend() : demoBackend();
const LIVE = backend.live;

/* =====================================================================
   Zustand
   ===================================================================== */
const LS = {
  get: k => { try { return localStorage.getItem('k27-' + k); } catch (e) { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem('k27-' + k) : localStorage.setItem('k27-' + k, v); } catch (e) { } }
};
let token = LS.get('token');
let code = LS.get('code') || '';
let S = null;                // Stand vom Server
try { S = JSON.parse(LS.get('state')); } catch (e) { S = null; }
let D = null;                // abgeleitete Daten
let offline = false;
const U = { tab: 'start', lt: 'einkauf', pf: 'alle', gf: 'alle', boat: null, newPin: null };
const lg = { step: code ? 'who' : 'code', names: [], mode: 'login', pick: null, err: '', busy: false, lastPin: '' };
const photos = new Map();

const app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pd = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const addDays = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return iso(d); };
const days = s => Math.round((pd(s) - today()) / 864e5);
const fmt = s => pd(s).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
const fmtTs = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' }); };
const eur = n => (+n || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const toast = m => { const t = document.getElementById('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2600); };
const av = p => { let h = 0; for (const c of String(p)) h = (h * 31 + c.charCodeAt(0)) % 360; return `<span class="av" style="background:hsl(${h} 55% 42%)" title="${esc(p)}">${esc(String(p)[0] || '?')}</span>`; };

const ROLES = [['co', 'Co-Skipper', 'Vertritt den Skipper, hilft bei Manövern und Navigation'], ['buy', 'Einkauf', 'Plant die Einkaufsliste und organisiert den Großeinkauf'], ['cook', 'Kochen', 'Plant Bordessen und Kochdienste'], ['cash', 'Bordkasse', 'Führt die Splid-Gruppe des Boots'], ['log', 'Bordbuch & Fotos', 'Tageslog, Fotos für Challenges']];

function derive() {
  if (!S || !S.me) { D = null; return; }
  const pb = Object.fromEntries(S.people.map(p => [p.id, p]));
  const boats = (S.boats || []).map(b => ({ ...b, crew: S.people.filter(p => p.boat === b.id).sort((x, y) => (y.id === b.skipper) - (x.id === b.skipper)), sk: pb[b.skipper]?.name || 'offen' }));
  const me = S.me, trip = S.trip || {};
  D = { pb, boats, me, trip, myBoat: boats.find(b => b.id === me.boat) || null, bb: Object.fromEntries(boats.map(b => [b.id, b])) };
}
const nm = id => D.pb[id]?.name || '?';
const share = () => (+D.trip.charter || 0) / Math.max(1, +D.trip.persons || S.people.length);

function setState(st) {
  if (!st || st.same) return;
  S = st; derive();
  LS.set('state', JSON.stringify(S));
}

/* =====================================================================
   Server-Aufrufe
   ===================================================================== */
async function refresh(force = false) {
  if (!token) return;
  try {
    const st = await backend.rpc('api_state', { token, known: force || !S ? 0 : S.rev });
    const was = offline; offline = false;
    if (!st.same) { setState(st); render(); } else if (was) render();
  } catch (e) {
    if (e.offline) { if (!offline) { offline = true; render(); } return; }
    if (/anmelden/i.test(e.message)) { logoutLocal(); render(); toast('Bitte neu anmelden.'); return; }
    toast(e.message);
  }
}

let busy = false;
async function act(kind, a = {}, msg) {
  if (busy) return null;
  busy = true;
  try {
    const r = await backend.rpc('api_act', { token, kind, a });
    setState(r.state);
    if (msg) toast(msg);
    return r;
  } catch (e) {
    toast(e.offline ? 'Keine Verbindung. Nichts gespeichert.' : e.message);
    if (/anmelden/i.test(e.message)) logoutLocal();
    return null;
  } finally { busy = false; keepScroll(render); }
}

function keepScroll(fn) { const y = document.getElementById('m')?.scrollTop || 0; fn(); const m = document.getElementById('m'); if (m) m.scrollTop = y; }

function logoutLocal() { token = null; S = null; D = null; LS.set('token', null); LS.set('state', null); lg.step = code ? 'who' : 'code'; lg.pick = null; lg.err = ''; lg.mode = 'login'; U.tab = 'start'; if (code) loadNames(); }

async function loadNames() {
  try { lg.names = await backend.rpc('api_names', { code }); }
  catch (e) { if (!e.offline) { code = ''; LS.set('code', null); lg.step = 'code'; } lg.err = e.offline ? e.message : ''; }
  render();
}

/* =====================================================================
   Bild-Szene (Sonnenuntergang mit drei Booten)
   ===================================================================== */
function scene(h) {
  const cols = D ? D.boats.map(b => b.color) : ['#ff7a59', '#f2b230', '#2bb3c0'];
  const boat = (x, y, s, c) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-30 0 h60 l-9 11 h-42z" fill="#fff"/><path d="M-30 0 h60 l-2 3 h-56z" fill="${c}"/><path d="M1 -3 V-74 L33 -5z" fill="#fff"/><path d="M-2 -7 V-62 L-25 -7z" fill="#eaf6f8"/><line x1="0" y1="0" x2="0" y2="-78" stroke="#07465b" stroke-width="1.6"/><path d="M0 -78 l10 3 -10 3z" fill="${c}"/><path d="M-36 14 q36 6 72 0" stroke="#ffffff99" stroke-width="2" fill="none"/></g>`;
  return `<svg viewBox="0 0 400 ${h}" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6fcbe0"/><stop offset=".55" stop-color="#ffd9a6"/><stop offset="1" stop-color="#ffb58c"/></linearGradient><linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#22a9bd"/><stop offset="1" stop-color="#07607a"/></linearGradient></defs>
 <rect width="400" height="${h}" fill="url(#sky)"/><circle cx="300" cy="${h * .58}" r="34" fill="#ffe7a0"/><circle cx="300" cy="${h * .58}" r="52" fill="#fff3c4" opacity=".35"/>
 <path d="M0 ${h * .62} C40 ${h * .5} 90 ${h * .52} 130 ${h * .6} C170 ${h * .48} 230 ${h * .5} 260 ${h * .62} Z" fill="#7fae95" opacity=".7"/><path d="M180 ${h * .64} C230 ${h * .54} 300 ${h * .56} 400 ${h * .6} V${h * .66} H180z" fill="#5e9a80" opacity=".8"/>
 <g class="wave"><rect x="-40" y="${h * .63}" width="480" height="${h}" fill="url(#sea)"/>${[0, 1, 2, 3].map(i => `<path d="M-40 ${h * .68 + i * 12} q20 -5 40 0 t40 0 t40 0 t40 0 t40 0 t40 0 t40 0 t40 0 t40 0 t40 0 t40 0 t40 0" stroke="#ffffff${['55', '40', '30', '22'][i]}" stroke-width="1.6" fill="none"/>`).join('')}
 ${[0, 1, 2, 3, 4].map(i => `<rect x="${276 + i * 7 - (i % 2) * 14}" y="${h * .66 + i * 7}" width="${30 - i * 4}" height="2" rx="1" fill="#fff3c4" opacity=".7"/>`).join('')}</g>
 ${boat(80, h * .8, 1, cols[0] || '#ff7a59')}${boat(185, h * .74, .78, cols[1] || '#f2b230')}${boat(262, h * .85, .9, cols[2] || '#2bb3c0')}
 ${h < 200 ? '' : `<path d="M150 ${h * .2} q6 -5 12 0 q6 -5 12 0" stroke="#07465b" stroke-width="1.5" fill="none" opacity=".5"/><path d="M190 ${h * .14} q4 -4 9 0 q4 -4 9 0" stroke="#07465b" stroke-width="1.3" fill="none" opacity=".4"/>`}</svg>`;
}

/* =====================================================================
   Rendern
   ===================================================================== */
const ICON = { start: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>', geld: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>', crew: '<path d="M12 3v13M12 4l7 11H12M3 18h18l-2 3H5z"/>', listen: '<path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>', plan: '<path d="M4 6h8M8 12h12M4 18h10"/>', wertung: '<path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 21h8"/>' };
const TABS = [['start', 'Start'], ['geld', 'Geld'], ['crew', 'Crew'], ['listen', 'Listen'], ['plan', 'Plan'], ['wertung', 'Wertung']];
const TITLE = { geld: 'Fristen & Geld', crew: 'Boote & Crews', listen: 'Listen', plan: 'Unterkunft & Route', infos: 'Infos & Notfall', wertung: 'Bootswertung', konto: 'Mein Konto' };
const VIEWS = { start, geld, crew, listen, plan, infos, wertung, konto };

function banner() {
  let h = '';
  if (!LIVE) h += '<div class="banner demo">Demo-Modus: Testdaten, nur auf diesem Gerät gespeichert</div>';
  if (offline) h += '<div class="banner">Offline: du siehst den letzten Stand</div>';
  return h;
}

function render() {
  if (!token || !D) {
    app.style.gridTemplateRows = 'auto auto 1fr';
    app.innerHTML = `<div class="top"><small>${esc(S?.trip?.name || 'Korfu Törn 2027')}</small><h1>Willkommen an Bord</h1></div><div>${banner()}</div><main id="m">${login()}</main>`;
    return;
  }
  if (D.me.must_change) {
    app.style.gridTemplateRows = 'auto auto 1fr';
    app.innerHTML = `<div class="top"><small>${esc(D.trip.name)}</small><h1>Neue PIN festlegen</h1></div><div>${banner()}</div><main id="m">${mustChange()}</main>`;
    return;
  }
  app.style.gridTemplateRows = 'auto auto 1fr auto';
  const v = VIEWS[U.tab] || start;
  app.innerHTML = `<div class="top"><small><svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true"><path d="M3 13V2l5 11z M9 13V0l6 13z M14 13V5l3 8z" fill="#fff"/></svg>${esc(D.trip.name)}</small><h1>${U.tab === 'start' ? 'Hallo ' + esc(D.me.name) : TITLE[U.tab]}</h1><div class="tb"><button class="who2" data-tab="infos" aria-current="${U.tab === 'infos'}">Infos</button><button class="who2" data-tab="konto" aria-current="${U.tab === 'konto'}" aria-label="Mein Konto">${esc(D.me.name)} ▾</button></div></div>
 <div>${banner()}</div>
 <main id="m">${v()}</main>
 <nav>${TABS.map(([k, l]) => `<button data-tab="${k}" aria-current="${U.tab === k}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>${l}</button>`).join('')}</nav>`;
  if (U.tab === 'wertung') loadPhotos();
}

/* ---------- Login ---------- */
function login() {
  const card = (h, b) => `<div class="card"><h2>${h}</h2>${b}</div>`;
  let h = '';
  if (lg.step === 'code') {
    h += card('Schritt 1 von 2: Gruppen-Code', `<p class="mute" style="margin:0 0 12px">Der Gruppen-Code gilt für die ganze Reise, du bekommst ihn von der Orga. Er ist <b>nicht</b> deine PIN. Name und PIN kommen im nächsten Schritt.</p>
     <form id="codef" class="stack"><label for="code" class="lbl">Gruppen-Code der Reise</label><input id="code" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" placeholder="z. B. KORFU27" value="${LIVE ? '' : 'KORFU27'}" required><button class="btn" ${lg.busy ? 'disabled' : ''}>Weiter</button></form>
     ${LIVE ? '' : '<p class="note" style="text-align:left">Demo: Der Code KORFU27 ist schon eingetragen, tippe einfach auf „Weiter“. Danach wählst du deinen Namen und gibst die PIN ein: Janine 1111, Bernd 2222, Marcel 3333, alle anderen 1234.</p>'}`);
  } else {
    h += `<div class="seg" style="grid-template-columns:1fr 1fr;margin-bottom:12px"><button data-mode="login" aria-pressed="${lg.mode === 'login'}">Ich bin schon dabei</button><button data-mode="reg" aria-pressed="${lg.mode === 'reg'}">Neu registrieren</button></div>`;
    if (lg.mode === 'login') {
      h += card('Schritt 2 von 2: Wer bist du?', `<input id="nf" placeholder="Namen suchen" aria-label="Namen suchen" style="margin-bottom:8px"><div class="names">${lg.names.map(p => `<button data-pick="${esc(p)}" aria-pressed="${lg.pick === p}" style="${lg.pick === p ? 'background:var(--sea);color:#fff;border-color:var(--sea)' : ''}">${esc(p)}</button>`).join('') || '<p class="mute">Lade Namen …</p>'}</div>
      ${lg.pick ? `<form id="pinf" class="stack" style="margin-top:12px"><label class="lbl" for="pin">PIN für ${esc(lg.pick)}</label><input id="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="current-password" required><button class="btn" ${lg.busy ? 'disabled' : ''}>Anmelden</button></form>` : ''}
      <p class="mute" style="margin:10px 0 0">Dein Name fehlt? Dann tippe oben auf „Neu registrieren“.</p>`);
    } else {
      h += card('Neu registrieren', `<form id="regf" class="stack"><label class="lbl" for="rn">Vorname (so sehen dich die anderen)</label><input id="rn" autocomplete="given-name" maxlength="30" required>
      <label class="lbl" for="rp">Eigene PIN, 4 bis 6 Ziffern</label><input id="rp" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="new-password" required>
      <label class="lbl" for="rp2">PIN wiederholen</label><input id="rp2" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="new-password" required><button class="btn" ${lg.busy ? 'disabled' : ''}>Registrieren</button></form>
      <p class="mute" style="margin:8px 0 0">Die Orga teilt dich danach einem Boot zu. PIN vergessen? Marcel kann sie zurücksetzen.</p>`);
    }
    h += `<button class="btn ghost sm" data-a="othercode" style="margin-bottom:12px">Anderen Gruppen-Code eingeben</button>`;
  }
  if (lg.err) h += `<p class="err" role="alert" style="margin-bottom:12px">${esc(lg.err)}</p>`;
  h += card('Tipp: auf den Home-Bildschirm legen', '<p class="mute" style="margin:0">iPhone (Safari): Teilen-Symbol → „Zum Home-Bildschirm“. Android (Chrome): Menü ⋮ → „App installieren“. Nur so kommen Mitteilungen als Push an.</p>');
  return `<div class="login" style="padding:0"><div class="welcome">${scene(210)}</div>${h}</div>`;
}

function mustChange() {
  return `<div class="card"><h2>Deine PIN wurde zurückgesetzt</h2><p class="mute" style="margin:0 0 10px">Bitte leg jetzt eine eigene PIN fest, die nur du kennst.</p>
  <form id="pinchg" class="stack">${lg.lastPin ? '' : '<label class="lbl" for="po">Vorläufige PIN</label><input id="po" type="password" inputmode="numeric" maxlength="6" required>'}
  <label class="lbl" for="pn">Neue PIN, 4 bis 6 Ziffern</label><input id="pn" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="new-password" required>
  <label class="lbl" for="pn2">Neue PIN wiederholen</label><input id="pn2" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="new-password" required>
  <button class="btn">PIN speichern</button></form></div><button class="btn ghost wide" data-a="logout">Abmelden</button>`;
}

/* ---------- Start ---------- */
function status(dl) {
  const me = D.me;
  if (dl.id === 'reg') return me.rsvp === 'ja';
  if (dl.id === 'crew') return !!me.crew_sent;
  if (dl.pay) return !!(me.paid || {})[dl.id];
  return !!(me.done || {})[dl.id];
}
function pstatus(p, dl) {
  if (dl.id === 'reg') return p.rsvp === 'ja';
  if (dl.id === 'crew') return !!p.crew_sent;
  if (dl.pay) return !!(p.paid || {})[dl.id];
  return null;
}
function pill(ok, d) { if (ok) return '<span class="pill p-ok">erledigt</span>'; const n = days(d); return n < 0 ? '<span class="pill p-due">überfällig</span>' : `<span class="pill ${n <= 21 ? 'p-due' : 'p-off'}">noch ${n} ${n === 1 ? 'Tag' : 'Tage'}</span>`; }
const DL = () => D.trip.deadlines || [];
const PACK = () => D.trip.pack || [];

function todos() {
  const t = DL().filter(d => !status(d)).sort((a, c) => pd(a.d) - pd(c.d)).map(d => ({ t: d.t + (d.pay ? ' (' + eur(share() * d.pay) + ')' : ''), d: d.d, go: d.pay ? 'geld' : d.id === 'crew' ? 'crew' : null, tick: !d.pay && !['reg', 'crew'].includes(d.id) ? d.id : null }));
  if (!D.pb[D.me.id]?.acc) t.push({ t: 'Eintragen, ob du vor/nach dem Törn eine Unterkunft teilen willst', go: 'plan' });
  const pk = (D.me.pack || []).filter(i => i < PACK().length).length;
  if (PACK().length && pk < PACK().length) t.push({ t: `Packliste: ${pk} von ${PACK().length} eingepackt`, go: 'listen', lt: 'pack' });
  return t;
}

function start() {
  const b = D.myBoat, n = days(D.trip.start), r = D.me.rsvp, T = todos(), canAll = D.me.skipper || D.me.orga || D.me.admin;
  const P = S.people;
  return `<div class="hero">${scene(190)}<div class="over"><div class="sub">${fmt(D.trip.start)} – ${fmt(D.trip.end)} · Korfu</div><div class="big">${n > 0 ? 'noch ' + n + ' Tage' : days(D.trip.end) >= 0 ? 'Leinen los!' : 'Schön war’s!'}</div></div></div>
 <div class="friends"><div class="avs">${P.slice(0, 6).map(p => av(p.name)).join('')}${P.length > 6 ? `<span class="av" style="background:var(--deep)">+${P.length - 6}</span>` : ''}</div><p><b style="color:var(--ink)">${P.length} Freunde</b> · ${D.boats.length} Boote · ein Sommer</p></div>
 ${!LIVE ? '' : D.me.push ? '' : `<div class="card"><h2>Mitteilungen aufs Handy?</h2><p class="mute" style="margin:0 0 8px">Wenn die Skipper etwas schreiben oder eine Frist naht, bekommst du eine Push-Nachricht.</p><button class="btn wide" data-a="pushon">Push einschalten</button></div>`}
 <div class="card todo"><h2>${T.length ? 'Du musst noch' : 'Alles erledigt'}</h2>
 ${T.length ? T.map(x => `<div class="row"><div style="display:flex;align-items:center"><span class="dot" style="${x.d && days(x.d) > 21 ? 'background:var(--line)' : ''}"></span><div>${esc(x.t)}${x.d ? `<div class="mute">bis ${fmt(x.d)}</div>` : ''}</div></div>
 ${x.tick ? `<button class="btn ghost sm" data-done="${esc(x.tick)}">erledigt</button>` : x.go ? `<button class="btn ghost sm" data-tab="${x.go}" ${x.lt ? `data-lt="${x.lt}"` : ''}>öffnen</button>` : ''}</div>`).join('') : '<p class="mute" style="margin:0">Nichts offen. Gute Fahrt!</p>'}</div>
 <div class="card"><h2>Bist du dabei?</h2><div class="seg">${['ja', 'vielleicht', 'nein'].map(v => `<button data-rsvp="${v}" aria-pressed="${r === v}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div>
 <p class="mute" style="margin:8px 0 0">${S.yes} von ${P.length} fest dabei${DL()[0] ? ' · Frist ' + fmt(DL().find(d => d.id === 'reg')?.d || DL()[0].d) : ''}</p></div>
 ${badges()}
 ${b && myDuties().length ? `<div class="card"><h2>Deine Aufgaben an Bord</h2>${myDuties().map(([k, t, x]) => `<div class="row"><div><b>${t}</b><div class="mute">${x}</div></div></div>`).join('')}</div>` : ''}
 ${b ? `<div class="card"><h2><span class="bdot" style="background:${esc(b.color)}"></span>${esc(b.name)} · deine Crew</h2><div class="avs" style="margin:6px 0 8px">${b.crew.map(p => av(p.name)).join('')}</div><div class="mute">Skipper ${esc(b.sk)} · ${esc(b.type)} · ab ${esc(D.trip.port)}</div></div>` : '<div class="card"><h2>Noch kein Boot</h2><p class="mute" style="margin:0">Die Orga teilt dich bald einem Boot zu.</p></div>'}
 <div class="card"><h2>Neuigkeiten</h2>${S.news.length ? S.news.map(x => `<div class="row"><div>${esc(x.text)}<div class="mute">${fmtTs(x.at)} · ${x.boat ? 'nur Crew ' + esc(D.bb[x.boat]?.name || '') : 'an alle'}${x.by ? ' · von ' + esc(x.by) : ''}</div></div>${x.by_id === D.me.id || D.me.admin ? `<button class="x" data-newsdel="${x.id}" aria-label="Mitteilung löschen">×</button>` : ''}</div>`).join('') : '<p class="mute" style="margin:0">Noch keine Neuigkeiten.</p>'}
 ${canAll ? `<form id="newsf" class="grid2" style="grid-template-columns:1fr auto;margin-top:8px"><input id="nt" placeholder="Mitteilung an alle" aria-label="Mitteilung an alle" maxlength="500"><button class="btn">Senden</button></form><p class="mute" style="margin:6px 0 0;font-size:13px">Geht als Push an alle${D.me.skipper ? '. An nur deine Crew schreibst du unter „Crew“' : ''}.</p>` : ''}</div>`;
}

function badges() {
  const me = D.me;
  const B = [['Zugesagt', me.rsvp === 'ja'], ['Als Erstes bezahlt', !!me.first_pay], ['Anzahlung pünktlich', !!(me.paid || {}).dep], ['Crewdaten geschickt', !!me.crew_sent], ['Packliste komplett', PACK().length > 0 && (me.pack || []).filter(i => i < PACK().length).length === PACK().length]];
  const n = B.filter(b => b[1]).length;
  return `<div class="card"><h2>Deine Abzeichen: ${n} von ${B.length}</h2><div style="display:flex;flex-wrap:wrap;gap:6px">${B.map(([t, ok]) => `<span class="badge ${ok ? 'on' : ''}">${ok ? '★' : '☆'} ${t}</span>`).join('')}</div></div>`;
}
function myDuties() { const b = D.myBoat; if (!b) return []; return ROLES.filter(([k]) => S.duties[b.id + ':' + k] === D.me.id); }

/* ---------- Geld ---------- */
function geld() {
  const s = share(), t = D.trip;
  let h = `<div class="card"><h2>Deine Kosten</h2><div class="row"><div>Charter ${eur(t.charter)} ÷ ${esc(t.persons)} Personen</div><b>${eur(s)}</b></div>
 <div class="row"><div>Bordkasse (Essen, Getränke)<div class="mute">separat, abgerechnet in Splid</div></div><b>${eur(t.bordkasse)}</b></div>
 <div class="row"><div class="mute">Flüge und Unterkünfte organisiert jeder selbst.</div></div>
 ${t.splid ? `<a class="btn ghost" href="${esc(t.splid)}" target="_blank" rel="noopener" style="margin-top:6px">Splid-Gruppe öffnen</a>` : ''}</div>
 <div class="card"><h2>Überweisen an</h2><div class="mute">Empfänger</div><div>${esc(t.holder)}</div><div class="mute" style="margin-top:8px">IBAN</div>
 <div class="row" style="border:0;padding-top:0"><span class="iban">${esc(t.iban)}</span><button class="btn ghost" data-a="copy">Kopieren</button></div>
 <div class="mute">Verwendungszweck: ${esc(t.purpose || 'Törn')} ${esc(D.me.name)}</div></div>
 <div class="card"><h2>Fristen</h2>${DL().map(d => `<div class="row"><div>${esc(d.t)}<div class="mute">bis ${fmt(d.d)}${d.pay ? ' · ' + eur(s * d.pay) : ''}</div></div>${pill(status(d), d.d)}</div>`).join('')}
 <p class="mute" style="margin:8px 0 0">Den Zahlungseingang hakt die Orga ab, sobald das Geld auf dem Konto ist.</p></div>`;
  if (D.me.priv) {
    const L = S.people.filter(p => U.pf === 'alle' || p.boat === +U.pf);
    const cnt = k => S.people.filter(p => (p.paid || {})[k]).length;
    h += `<div class="card"><h2>Zahlungsübersicht</h2><p style="margin:0 0 6px"><b>Zugesagt ${S.yes}/${S.people.length} · Anzahlung ${cnt('dep')}/${S.people.length} · Rest ${cnt('rest')}/${S.people.length}</b></p>
 ${filterTabs('pf')}
 <p class="mute" style="margin:0 0 6px">${D.me.orga ? 'Gleiche die Eingänge mit deinem Konto ab und hake sie hier ab.' : 'Nur lesen. Abhaken macht die Reise-Orga nach Abgleich mit dem Konto.'}</p><div class="scroll"><table><thead><tr><th>Name</th><th class="c">Zusage</th><th class="c">Anz.</th><th class="c">Rest</th><th class="c">Crew&shy;daten</th></tr></thead><tbody>
 ${L.map(p => { const r = p.rsvp, pp = p.paid || {}; return `<tr><td>${esc(p.name)}</td><td class="c"><span class="pill ${r === 'ja' ? 'p-ok' : r === 'vielleicht' ? 'p-maybe' : 'p-off'}">${r || 'offen'}</span></td>${['dep', 'rest'].map(k => `<td class="c"><input type="checkbox" aria-label="${k === 'dep' ? 'Anzahlung' : 'Restzahlung'} ${esc(p.name)}" data-paid="${p.id}|${k}" ${pp[k] ? 'checked' : ''} ${D.me.orga ? '' : 'disabled'} style="width:24px;height:24px;min-height:0;accent-color:var(--ok)"></td>`).join('')}<td class="c">${p.crew_sent ? '✓' : '–'}</td></tr>`; }).join('')}
 </tbody></table></div>${D.me.orga ? '<button class="btn wide" style="margin-top:10px" data-a="remind">Erinnerung an alle mit offenem Punkt</button><p class="mute" style="margin:6px 0 0;font-size:13px">Geht als Push an alle, bei denen eine Frist in den nächsten 30 Tagen offen oder überfällig ist.</p>' : ''}</div>`;
  }
  return h;
}

function filterTabs(key) {
  return `<div class="tabs">${['alle', ...D.boats.map(b => String(b.id))].map(x => `<button data-${key}="${x}" aria-pressed="${String(U[key]) === x}">${x === 'alle' ? 'Alle' : esc(D.bb[x].name)}</button>`).join('')}</div>`;
}

/* ---------- Crew ---------- */
function crew() {
  const mb = D.myBoat, sk = mb && mb.skipper === D.me.id;
  let h = D.boats.map(b => `<div class="card"><h2><span class="bdot" style="background:${esc(b.color)}"></span>${esc(b.name)}</h2><div class="mute">${esc(b.type)} · ${b.crew.length} Personen</div>
 ${b.crew.map(p => `<div class="row"><div style="display:flex;align-items:center;gap:10px">${av(p.name)}${esc(p.name)}${p.id === b.skipper ? ' <span class="pill p-ok">Skipper</span>' : ''}</div>${'crew_sent' in p && (D.me.orga || D.me.admin || (sk && b === mb)) ? `<span class="pill ${p.crew_sent ? 'p-ok' : 'p-due'}">${p.crew_sent ? 'Daten geschickt' : 'Daten fehlen'}</span>` : ''}</div>`).join('')}
 ${sk && b === mb ? `<form id="bnewsf" class="grid2" style="grid-template-columns:1fr auto;margin-top:8px"><input id="bnt" placeholder="Mitteilung an Crew ${esc(b.name)}" aria-label="Mitteilung an die Crew" maxlength="500"><button class="btn">Senden</button></form>` : ''}</div>`).join('');
  if (D.me.orga || D.me.admin) h += adminPeople();
  if (mb) h += duties(mb, sk);
  if (mb) h += `<div class="card"><h2>Crewliste für den Charter</h2><p class="mute" style="margin:0 0 8px">Ausweisdaten gehören nicht in die App. Schick sie direkt an Skipper ${esc(mb.sk)}, zum Beispiel per Nachricht, und hake hier ab, dass du es erledigt hast.</p>
 <label class="chk" style="border:0"><input type="checkbox" data-sent="1" ${D.me.crew_sent ? 'checked' : ''}><span class="t">Meine Crewdaten habe ich an ${sk ? 'den Charter' : 'Skipper ' + esc(mb.sk)} geschickt</span></label></div>`;
  return h;
}

function adminPeople() {
  const A = D.me.admin;
  const L = S.people.filter(p => U.pf === 'alle' || p.boat === +U.pf);
  return `<div class="card"><h2>${A ? 'Admin: Personen' : 'Orga: Boote zuteilen'}</h2><p class="mute" style="margin:0 0 6px">${A ? 'Nur für dich als App-Admin. Boote zuteilen kann auch die Reise-Orga.' : 'Nur für die Reise-Orga und den App-Admin sichtbar.'}</p>
 ${U.newPin ? `<div class="card" style="background:var(--foam);margin:0 0 10px"><h3>Vorläufige PIN für ${esc(U.newPin.name)}</h3><div class="pinbig">${esc(U.newPin.pin)}</div><p class="mute" style="margin:0">Gib sie ${esc(U.newPin.name)} persönlich weiter. Beim nächsten Anmelden muss eine eigene PIN gewählt werden.</p><button class="btn ghost sm" data-a="hidepin" style="margin-top:8px">Verstanden</button></div>` : ''}
 ${filterTabs('pf')}
 ${L.map(p => { const isSk = D.boats.some(b => b.skipper === p.id); return `<div class="row" style="flex-wrap:wrap"><div>${esc(p.name)}${isSk ? '<span class="tag">Skipper</span>' : ''}${p.orga ? '<span class="tag">Orga</span>' : ''}${p.admin ? '<span class="tag">Admin</span>' : ''}${p.locked ? ' <span class="pill p-due">gesperrt</span>' : ''}${A ? `<div class="mute" style="font-size:12px">${p.seen ? 'zuletzt ' + fmtTs(p.seen) : 'noch nie angemeldet'}${p.push ? ' · Push an' : ''}${p.must_change ? ' · vorläufige PIN' : ''}</div>` : ''}</div>
 <div class="acts" style="margin-left:auto"><select data-mv="${p.id}" ${isSk ? 'disabled' : ''} aria-label="Boot für ${esc(p.name)}" style="width:auto;min-height:36px">${D.boats.map(b => `<option value="${b.id}" ${p.boat === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>
 ${p.locked ? `<button class="btn ghost sm" data-unlock="${p.id}">Entsperren</button>` : ''}
 ${A ? `<details style="flex-basis:100%"><summary class="mute" style="font-size:13px">Mehr für ${esc(p.name)}</summary><div class="acts" style="justify-content:flex-start;padding-bottom:6px">
   <button class="btn ghost sm" data-pinreset="${p.id}">PIN zurücksetzen</button>
   <label class="sw"><input type="checkbox" data-role="orga|${p.id}" ${p.orga ? 'checked' : ''}>Reise-Orga</label>
   <label class="sw"><input type="checkbox" data-role="admin|${p.id}" ${p.admin ? 'checked' : ''} ${p.id === D.me.id ? 'disabled' : ''}>App-Admin</label>
   ${!isSk && p.boat ? `<button class="btn ghost sm" data-mksk="${p.id}">Skipper von ${esc(D.bb[p.boat]?.name || '')}</button>` : ''}
   ${p.id !== D.me.id ? `<button class="btn danger sm" data-del="${p.id}">Konto löschen</button>` : ''}</div></details>` : ''}</div></div>`; }).join('')}
</div>`;
}

function duties(mb, sk) {
  return `<div class="card"><h2>Aufgaben an Bord: ${esc(mb.name)}</h2><p class="mute" style="margin:0 0 6px">${sk ? 'Du vergibst die Aufgaben für deine Crew.' : 'Vergibt Skipper ' + esc(mb.sk) + '.'} Navigation, Wetter, Technik, Sicherheit und Hafenmanöver liegen beim Skipper.</p>
 ${ROLES.map(([k, t, x]) => { const pid = S.duties[mb.id + ':' + k]; return `<div class="row"><div><b>${t}</b><div class="mute">${x}</div></div>${sk ? `<select data-duty="${k}" aria-label="${t}" style="width:auto;min-height:40px"><option value="">offen</option>${mb.crew.filter(p => p.id !== mb.skipper).map(p => `<option value="${p.id}" ${pid === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : `<span class="pill ${pid ? (pid === D.me.id ? 'p-due' : 'p-off') : 'p-maybe'}">${pid ? esc(nm(pid)) : 'offen'}</span>`}</div>`; }).join('')}</div>`;
}

/* ---------- Listen ---------- */
function listen() {
  const seg = `<div class="seg" style="grid-template-columns:1fr 1fr;margin-bottom:12px"><button data-lt="einkauf" aria-pressed="${U.lt === 'einkauf'}">Einkauf Boot</button><button data-lt="pack" aria-pressed="${U.lt === 'pack'}">Meine Packliste</button></div>`;
  if (U.lt === 'pack') {
    const P = D.me.pack || [], n = P.filter(i => i < PACK().length).length;
    return seg + `<div class="card"><h2>${n} von ${PACK().length} eingepackt</h2>${PACK().map((x, k) => `<label class="chk ${P.includes(k) ? 'done' : ''}"><input type="checkbox" data-pack="${k}" ${P.includes(k) ? 'checked' : ''}><span class="t">${esc(x)}</span></label>`).join('')}</div><p class="note">Vorlage von der Orga, für alle gleich. Nur du siehst deine Haken.</p>`;
  }
  const bid = U.boat || D.myBoat?.id || D.boats[0]?.id, b = D.bb[bid], own = bid === D.me.boat;
  const L = S.items.filter(i => i.boat === bid), left = L.filter(i => !i.done).length;
  return seg + `<div class="tabs">${D.boats.map(x => `<button data-boat="${x.id}" aria-pressed="${x.id === bid}">${esc(x.name)}</button>`).join('')}</div>
 <div class="card"><h2>${esc(b?.name || '')}: ${left} offen</h2>${own ? '' : '<p class="mute" style="margin:0 0 6px">Nur ansehen. Ändern kann die Crew dieses Boots.</p>'}
 ${L.length ? L.map(i => `<div class="chk ${i.done ? 'done' : ''}"><input type="checkbox" data-item="${i.id}" ${i.done ? 'checked' : ''} ${own ? '' : 'disabled'} aria-label="${esc(i.text)} erledigt"><span class="t">${esc(i.text)}${i.qty ? ' <span class="mute">× ' + esc(i.qty) + '</span>' : ''}</span>${i.buyer ? `<button class="vote" ${own ? `data-take="${i.id}"` : 'disabled'} aria-pressed="${i.buyer === D.me.id}" title="${i.buyer === D.me.id ? 'Doch nicht' : ''}">${esc(nm(i.buyer))}</button>` : own ? `<button class="btn ghost sm" data-take="${i.id}">Ich kaufe</button>` : ''}${own ? `<button class="x" data-itemdel="${i.id}" aria-label="${esc(i.text)} löschen">×</button>` : ''}</div>`).join('') : '<p class="mute">Noch leer.' + (own ? ' Füge etwas hinzu oder übernimm die Grundausstattung.' : '') + '</p>'}</div>
 ${own ? `<div class="card"><form id="add" class="grid2" style="grid-template-columns:1fr 70px auto"><input id="it" placeholder="Artikel" aria-label="Artikel" maxlength="80"><input id="qt" placeholder="Menge" aria-label="Menge" maxlength="20"><button class="btn" aria-label="Hinzufügen">+</button></form>
 <button class="btn ghost wide" style="margin-top:8px" data-a="tpl">Grundausstattung übernehmen</button></div>` : ''}`;
}

/* ---------- Plan ---------- */
function plan() {
  const t = D.trip, lo = pd(addDays(t.start, -4)), hi = pd(addDays(t.end, 4)), span = hi - lo, pos = s => Math.max(0, Math.min(100, (pd(s) - lo) / span * 100));
  const bar = (r, c) => r ? `<span class="${c}" style="left:${pos(r[0])}%;width:${Math.max(1.5, pos(r[1]) - pos(r[0]))}%"></span>` : '';
  const a = D.pb[D.me.id]?.acc || { pre: null, post: null };
  const ticks = [iso(lo), t.start, t.end, iso(hi)];
  const W = S.wishes.slice().sort((x, y) => y.votes.length - x.votes.length);
  const G = S.people.filter(p => p.acc && (p.acc.pre || p.acc.post) && (U.gf === 'alle' || p.boat === +U.gf));
  return `<div class="card"><h2>Gemeinsame Unterkunft vor und nach dem Törn</h2><p class="mute" style="margin:0 0 10px">Orange: Zeitraum, in dem jemand eine Unterkunft teilen würde. Wer bucht, klärt ihr außerhalb der App.</p>${filterTabs('gf')}<p style="margin:0 0 8px"><b>Vorher: ${S.people.filter(p => p.acc?.pre).length} Personen · Nachher: ${S.people.filter(p => p.acc?.post).length} Personen</b></p>
 <div class="gantt"><span></span><div class="gax">${ticks.map((x, i) => `<span style="left:${pos(x)}%;${i === 0 ? 'transform:none' : i === ticks.length - 1 ? 'transform:translateX(-100%)' : ''}">${fmt(x)}</span>`).join('')}</div>
 ${G.map(p => `<span>${esc(p.name)}</span><div class="gbar"><span class="g-t" style="left:${pos(t.start)}%;width:${pos(t.end) - pos(t.start)}%"></span>${bar(p.acc.pre, 'g-a')}${bar(p.acc.post, 'g-a')}</div>`).join('') || '<span></span><p class="mute" style="margin:0">Noch niemand eingetragen.</p>'}</div>
 <div class="leg"><span><i style="background:var(--sig)"></i>Unterkunft gewünscht</span><span><i style="background:color-mix(in srgb,var(--sea) 30%,transparent)"></i>Törn ${fmt(t.start)}–${fmt(t.end)}</span></div></div>
 <div class="card"><h2>Mein Zeitraum</h2>
 ${[['pre', 'Vorher', a.pre, addDays(t.start, -1), t.start], ['post', 'Nachher', a.post, t.end, addDays(t.end, 1)]].map(([k, l, r, d1, d2]) => `<label class="chk" style="border:0"><input type="checkbox" id="on-${k}" ${r ? 'checked' : ''}><span class="t">${l} eine Unterkunft teilen</span></label>
 <div class="grid2"><div><label class="mute" for="${k}-a">von</label><input type="date" id="${k}-a" value="${r ? r[0] : d1}"></div><div><label class="mute" for="${k}-b">bis</label><input type="date" id="${k}-b" value="${r ? r[1] : d2}"></div></div>`).join('')}
 <button class="btn wide" style="margin-top:12px" data-a="acc">Speichern</button></div>
 <div class="dis" role="note"><b>Nur Wünsche, keine Planung</b>Die Route entscheiden allein die Skipper, je nach Wetter, Wind und Organisation. Ein Wunsch hier ist keine Zusage.</div>
 <div class="card"><h2>Routenwünsche</h2>${W.map(w => { const on = w.votes.includes(D.me.id); return `<div class="row"><div>${esc(w.text)}<div class="mute">von ${esc(nm(w.by))}</div></div><div class="acts"><button class="vote" data-vote="${w.id}" aria-pressed="${on}" aria-label="${on ? 'Stimme zurücknehmen' : 'Dafür stimmen'}">▲ ${w.votes.length}</button>${w.by === D.me.id || D.me.skipper || D.me.admin ? `<button class="x" data-wishdel="${w.id}" aria-label="Wunsch löschen">×</button>` : ''}</div></div>`; }).join('') || '<p class="mute" style="margin:0">Noch keine Wünsche.</p>'}
 <form id="wish" class="grid2" style="grid-template-columns:1fr auto;margin-top:10px"><input id="wt" placeholder="Bucht, Ort oder Idee" aria-label="Neuer Wunsch" maxlength="120"><button class="btn" aria-label="Wunsch hinzufügen">+</button></form>
 <p class="mute" style="margin:8px 0 0">Die Skipper entscheiden. Wünsche helfen ihnen nur bei der Planung.</p></div>`;
}

/* ---------- Infos ---------- */
function infos() {
  const t = D.trip, edit = D.me.orga || D.me.admin;
  return `<div class="card"><h2>Das Wichtigste</h2>${(t.infos || []).map(([k, v]) => `<div class="row"><div class="mute">${esc(k)}</div><div style="text-align:right">${esc(v)}</div></div>`).join('')}</div>
 <div class="card"><h2>Notfall</h2><div class="row"><div>Notruf (EU)</div><a href="tel:112"><b>112</b></a></div><div class="row"><div>Küstenwache Griechenland</div><a href="tel:108"><b>108</b></a></div><div class="row"><div>Funk</div><b>UKW Kanal 16</b></div>
 ${D.boats.map(b => `<div class="row"><div>Skipper ${esc(b.name)}</div><span class="mute">${esc(b.sk)}</span></div>`).join('')}</div>
 <div class="card"><h2>Grobe Route</h2><p style="margin:0">${esc(t.route || 'folgt')}</p><p class="mute" style="margin:6px 0 0">Endgültig entscheiden die Skipper vor Ort.</p></div>
 <p class="note">Diese Seite ist auch ohne Netz lesbar, wenn du die App einmal geöffnet hast.</p>
 ${edit ? tripForm() : ''}`;
}

function tripForm() {
  const t = D.trip, f = (id, l, v, type = 'text', extra = '') => `<label class="lbl" for="tf-${id}">${l}</label><input id="tf-${id}" type="${type}" value="${esc(v ?? '')}" ${extra}>`;
  return `<details class="card"><summary>Reisedaten bearbeiten (Orga und Admin)</summary><form id="tripf" class="stack" style="margin-top:8px">
 ${f('name', 'Name der Reise', t.name)}<div class="grid2"><div>${f('start', 'Törn-Beginn', t.start, 'date')}</div><div>${f('end', 'Törn-Ende', t.end, 'date')}</div></div>
 ${f('port', 'Hafen', t.port)}<div class="grid2"><div>${f('charter', 'Charter gesamt (€)', t.charter, 'number', 'min="0"')}</div><div>${f('persons', 'Geteilt durch Personen', t.persons, 'number', 'min="1"')}</div></div>
 ${f('bordkasse', 'Bordkasse pro Person (€)', t.bordkasse, 'number', 'min="0"')}${f('holder', 'Empfänger', t.holder)}${f('iban', 'IBAN', t.iban)}${f('purpose', 'Verwendungszweck (vor dem Namen)', t.purpose)}${f('splid', 'Link zur Splid-Gruppe', t.splid, 'url')}
 ${f('route', 'Grobe Route', t.route)}
 <h3 style="margin-top:8px">Fristen</h3>${DL().map((d, i) => `<label class="lbl" for="tf-dl${i}">${esc(d.t)}</label><input id="tf-dl${i}" type="date" value="${esc(d.d)}">`).join('')}
 <label class="lbl" for="tf-infos">„Das Wichtigste“, eine Zeile pro Eintrag: Titel | Text</label><textarea id="tf-infos">${esc((t.infos || []).map(r => r.join(' | ')).join('\n'))}</textarea>
 ${f('code', 'Neuer Gruppen-Code (leer lassen = bleibt)', '', 'text', 'autocomplete="off" minlength="6"')}
 <button class="btn">Speichern</button></form></details>`;
}

/* ---------- Wertung ---------- */
function points() {
  const P = {}; D.boats.forEach(b => P[b.id] = { ch: 0, quiz: b.quiz || 0 });
  S.challenges.forEach(c => {
    const cnt = {}; c.entries.forEach(e => cnt[e.boat] = +(c.votes[e.boat] || 0));
    const vals = [...new Set(Object.values(cnt))].sort((a, b) => b - a);
    Object.entries(cnt).forEach(([k, n]) => { if (!n || !P[k]) return; const r = vals.indexOf(n); if (r < 3) P[k].ch += 3 - r; });
  });
  return P;
}
function tile(e) {
  if (e.img) { const k = e.id + ':' + e.v, src = photos.get(k); return src ? `<img src="${src}" alt="${esc(e.caption)}">` : `<div class="ph" data-photo="${e.id}" data-v="${e.v}" role="img" aria-label="Foto wird geladen"></div>`; }
  const h = e.hue ?? 190;
  return `<svg class="ph" viewBox="0 0 160 110" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="160" height="110" fill="hsl(${h} 60% 70%)"/><circle cx="120" cy="30" r="14" fill="hsl(${(h + 40) % 360} 90% 85%)"/><path d="M0 70 Q40 55 80 66 T160 62 V110 H0z" fill="hsl(${h} 45% 45%)"/><path d="M0 84 Q40 78 80 84 T160 82 V110 H0z" fill="hsl(${(h + 20) % 360} 50% 38%)"/></svg>`;
}
function wertung() {
  const P = points(), mb = D.me.boat, tot = id => P[id].ch + P[id].quiz, max = Math.max(1, ...D.boats.map(b => tot(b.id)));
  const R = D.boats.slice().sort((a, b) => tot(b.id) - tot(a.id));
  const sum = id => S.logs.filter(x => x.boat === id).reduce((s, x) => s + (+x.nm || 0), 0), oa = D.me.orga || D.me.admin;
  const myLogs = S.logs.filter(x => x.boat === mb), skBoat = D.boats.find(b => b.skipper === D.me.id);
  const open = !!D.trip.awards_open;
  return `<div class="card"><h2>Stand nach ${S.challenges.filter(c => c.voters).length} Challenges</h2>
 ${R.map((b, i) => `<div style="margin:10px 0"><div style="display:flex;justify-content:space-between"><b>${i + 1}. ${esc(b.name)}${b.id === mb ? ' <span class="mute">(dein Boot)</span>' : ''}</b><b>${tot(b.id)} P</b></div>
 <div class="gbar" style="height:14px;margin-top:4px"><span style="left:0;width:${tot(b.id) / max * 100}%;top:0;bottom:0;background:${esc(b.color)}"></span></div>
 <div class="mute" style="font-size:13px;display:flex;justify-content:space-between;align-items:center">Challenges ${P[b.id].ch} · Quiz ${P[b.id].quiz}${oa ? `<span><button class="x" data-quiz="${b.id}|-1" aria-label="Quizpunkt abziehen ${esc(b.name)}">−</button><button class="x" data-quiz="${b.id}|1" aria-label="Quizpunkt geben ${esc(b.name)}">+</button></span>` : ''}</div></div>`).join('')}</div>
 ${S.challenges.map(c => `<div class="card"><h2>${esc(c.title)}</h2><p class="mute" style="margin:0 0 8px">Platz 1/2/3 bringt 3/2/1 Punkte. Fürs eigene Boot kannst du nicht stimmen.</p>
 <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:10px">${D.boats.map(b => {
    const e = c.entries.find(x => x.boat === b.id), n = +(c.votes[b.id] || 0);
    const up = b.id === mb ? `<label class="btn ghost up">${e ? 'Foto ersetzen' : 'Foto hochladen'}<input type="file" accept="image/*" data-up="${c.id}" hidden></label>` : '';
    if (!e) return `<div class="ent"><div class="mute" style="height:110px;display:grid;place-items:center;border:1px dashed var(--line);border-radius:10px;text-align:center;padding:6px">${esc(b.name)}: noch kein Foto</div>${up}</div>`;
    return `<div class="ent">${tile(e)}<div style="font-size:14px;margin-top:4px"><b>${esc(b.name)}</b> · ${esc(e.caption)}</div><div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px"><span class="mute">${n} ${n === 1 ? 'Stimme' : 'Stimmen'}</span>
  ${b.id === mb ? '<span class="pill p-off">eigenes Boot</span>' : `<button class="vote" data-cv="${c.id}|${b.id}" aria-pressed="${c.mine === b.id}">${c.mine === b.id ? 'Gewählt' : 'Wählen'}</button>`}</div>${up}</div>`;
  }).join('')}</div>${D.me.admin ? `<button class="btn danger sm" data-chdel="${c.id}" style="margin-top:10px">Challenge löschen</button>` : ''}</div>`).join('')}
 ${D.me.priv ? `<div class="card"><h3>Neue Challenge</h3><form id="chf" class="grid2" style="grid-template-columns:1fr auto;margin-top:6px"><input id="cht" placeholder="z. B. Bestes Crewfoto" aria-label="Titel der Challenge" maxlength="60"><button class="btn">+</button></form></div>` : ''}
 <div class="card"><h2>Awards der Woche</h2><p class="mute" style="margin:0 0 4px">Eine Stimme pro Award. ${open ? 'Die Ergebnisse sind freigegeben.' : 'Ergebnisse gibt es am letzten Abend.'}</p>
 ${S.awards.map(a => `<div style="padding:10px 0;border-top:1px solid var(--line)"><b>${esc(a.title)}</b><div class="mute" style="font-size:13px">${a.voters} von ${S.people.length} haben abgestimmt</div>
  ${open && a.result ? `<div style="margin-top:4px">${a.result.slice(0, 3).map((r, i) => `<div>${['🥇', '🥈', '🥉'][i]} ${esc(nm(r.id))} <span class="mute">(${r.n})</span></div>`).join('') || '<span class="mute">Keine Stimmen</span>'}</div>` : ''}
  <select data-aw="${a.id}" aria-label="${esc(a.title)}" style="margin-top:6px"><option value="">Deine Stimme …</option>${S.people.filter(p => p.id !== D.me.id).map(p => `<option value="${p.id}" ${a.mine === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
  ${D.me.admin ? `<button class="btn danger sm" data-awdel="${a.id}" style="margin-top:6px">Award löschen</button>` : ''}</div>`).join('')}
 ${D.me.priv ? `<form id="awf" class="grid2" style="grid-template-columns:1fr auto;margin-top:10px"><input id="awt" placeholder="Neuer Award" aria-label="Titel des Awards" maxlength="60"><button class="btn">+</button></form>` : ''}
 ${oa ? `<label class="sw" style="margin-top:10px"><input type="checkbox" data-a="awardsopen" ${open ? 'checked' : ''}>Ergebnisse für alle freigeben</label>` : ''}</div>
 <div class="card"><h2>Tageslog</h2><table><thead><tr><th>Boot</th><th style="text-align:right">Seemeilen</th><th style="text-align:right">Stopps</th></tr></thead><tbody>${D.boats.map(b => `<tr><td>${esc(b.name)}</td><td style="text-align:right">${sum(b.id).toLocaleString('de-DE')} sm</td><td style="text-align:right">${S.logs.filter(x => x.boat === b.id).length}</td></tr>`).join('')}</tbody></table>
 ${myLogs.map(x => `<div class="row"><div>${esc(x.place)}<div class="mute">${fmt(x.day)}</div></div><div class="acts"><span>${(+x.nm).toLocaleString('de-DE')} sm</span>${skBoat && skBoat.id === x.boat ? `<button class="x" data-logdel="${x.id}" aria-label="Eintrag löschen">×</button>` : ''}</div></div>`).join('')}
 ${skBoat ? `<form id="logf" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px"><input type="date" id="lg-d" value="${esc(D.trip.start)}" aria-label="Tag"><input id="lg-sm" inputmode="decimal" placeholder="Seemeilen" aria-label="Seemeilen"><input id="lg-at" placeholder="Hafen oder Bucht" aria-label="Hafen oder Bucht" style="grid-column:1/-1" maxlength="60"><button class="btn" style="grid-column:1/-1">Tag eintragen</button></form>` : '<p class="mute" style="margin:8px 0 0">Das Tageslog tragen die Skipper ein.</p>'}</div>`;
}

async function loadPhotos() {
  for (const el of document.querySelectorAll('[data-photo]')) {
    const id = +el.dataset.photo, k = id + ':' + el.dataset.v;
    if (photos.has(k)) continue;
    photos.set(k, null);
    try {
      const src = await backend.rpc('api_photo', { token, entry: id });
      if (src && /^data:image\//.test(src)) { photos.set(k, src); const img = new Image(); img.src = src; img.alt = ''; const cur = document.querySelector(`[data-photo="${id}"]`); if (cur) cur.replaceWith(img); }
    } catch (e) { photos.delete(k); }
  }
}

/* ---------- Konto ---------- */
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function konto() {
  const me = D.me, roles = [me.skipper && 'Skipper', me.orga && 'Reise-Orga', me.admin && 'App-Admin'].filter(Boolean);
  const pushOk = 'serviceWorker' in navigator && 'PushManager' in window;
  return `<div class="card"><h2>${esc(me.name)}</h2><p class="mute" style="margin:0">${D.myBoat ? 'Boot ' + esc(D.myBoat.name) : 'Noch kein Boot'}${roles.length ? ' · ' + roles.join(', ') : ''}</p></div>
 <div class="card"><h2>Push-Nachrichten</h2>
 ${!LIVE ? '<p class="mute" style="margin:0">Im Demo-Modus gibt es keine Push-Nachrichten. Sie kommen, sobald die App mit der Datenbank verbunden ist.</p>'
      : !pushOk ? `<p class="mute" style="margin:0">${isIOS && !standalone() ? 'Auf dem iPhone gehen Push-Nachrichten nur, wenn du die App über Teilen → „Zum Home-Bildschirm“ installierst und von dort öffnest.' : 'Dieser Browser kann leider keine Push-Nachrichten empfangen.'}</p>`
        : `<p class="mute" style="margin:0 0 8px">${LS.get('push') ? 'Auf diesem Gerät eingeschaltet.' : 'Auf diesem Gerät aus.'}</p><div class="grid2">${LS.get('push') ? '<button class="btn ghost" data-a="pushoff">Ausschalten</button><button class="btn ghost" data-a="pushtest">Test senden</button>' : '<button class="btn" data-a="pushon" style="grid-column:1/-1">Einschalten</button>'}</div>`}</div>
 ${standalone() ? '' : `<div class="card"><h2>Als App installieren</h2><p class="mute" style="margin:0">${isIOS ? 'In Safari unten auf das Teilen-Symbol tippen → „Zum Home-Bildschirm“.' : 'Im Browser-Menü ⋮ → „App installieren“ oder „Zum Startbildschirm hinzufügen“.'}</p></div>`}
 <div class="card"><h2>PIN ändern</h2><form id="pinchg2" class="stack"><label class="lbl" for="co">Bisherige PIN</label><input id="co" type="password" inputmode="numeric" maxlength="6" autocomplete="current-password" required>
 <label class="lbl" for="cn">Neue PIN, 4 bis 6 Ziffern</label><input id="cn" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="new-password" required>
 <label class="lbl" for="cn2">Neue PIN wiederholen</label><input id="cn2" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="new-password" required><button class="btn">PIN ändern</button></form></div>
 <div class="card"><h2>Deine Daten</h2><p class="mute" style="margin:0">Gespeichert sind nur dein Vorname, deine PIN (verschlüsselt), deine Haken und Einträge in der App. Keine Ausweisdaten, keine E-Mail, keine Telefonnummer.</p></div>
 <button class="btn ghost wide" data-a="logout">Abmelden</button>
 ${!LIVE ? '<button class="btn danger wide" data-a="reset" style="margin-top:8px">Demo-Daten zurücksetzen</button>' : ''}
 <p class="note">Version ${VERSION}${LIVE ? '' : ' · Demo'}</p>`;
}

/* =====================================================================
   Push
   ===================================================================== */
const b64u = s => { const p = '='.repeat((4 - s.length % 4) % 4); const b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); };
async function pushOn() {
  if (!LIVE) return toast('Push-Nachrichten gibt es erst im echten Betrieb.');
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) { U.tab = 'konto'; render(); return toast(isIOS ? 'Zuerst zum Home-Bildschirm hinzufügen.' : 'Dieser Browser kann keine Push-Nachrichten.'); }
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return toast('Push wurde nicht erlaubt. Du kannst es in den Einstellungen ändern.');
    const reg = await navigator.serviceWorker.ready;
    const { key } = await backend.fn({ kind: 'key' });
    let sub = await reg.pushManager.getSubscription();
    if (sub) { const cur = sub.options?.applicationServerKey; if (cur && btoa(String.fromCharCode(...new Uint8Array(cur))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== key) { await sub.unsubscribe(); sub = null; } }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) });
    const j = sub.toJSON();
    const r = await act('push_sub', { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, 'Push ist eingeschaltet');
    if (r) LS.set('push', j.endpoint); render();
  } catch (e) { toast('Push ging nicht: ' + e.message); }
}
async function pushOff() {
  try { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch (e) { }
  await act('push_unsub', { endpoint: LS.get('push') }, 'Push ist ausgeschaltet');
  LS.set('push', null); render();
}
async function sendPush(kind, id) {
  if (!LIVE) return null;
  try { return await backend.fn({ token, kind, id }); } catch (e) { toast('Push nicht verschickt: ' + e.message); return null; }
}

/* =====================================================================
   Bild verkleinern (Challenge-Fotos)
   ===================================================================== */
function shrink(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      URL.revokeObjectURL(url);
      for (const [w, q] of [[1000, .75], [800, .65], [640, .55]]) {
        const s = Math.min(1, w / Math.max(im.width, im.height)), cv = document.createElement('canvas');
        cv.width = Math.round(im.width * s); cv.height = Math.round(im.height * s);
        cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
        const d = cv.toDataURL('image/jpeg', q);
        if (d.length < 390000) return res(d);
      }
      rej(new Error('Foto zu groß'));
    };
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Foto nicht lesbar')); };
    im.src = url;
  });
}

/* =====================================================================
   Eingaben
   ===================================================================== */
app.addEventListener('click', async e => {
  const t = e.target.closest('button,input[type=checkbox]'); if (!t) return;
  const d = t.dataset; if (!Object.keys(d).length) return;
  if (t.tagName === 'BUTTON' && t.closest('form') && !d.a && !d.mode) return;
  // Navigation (nur lokal)
  if (d.tab) { U.tab = d.tab; if (d.lt) U.lt = d.lt; U.newPin = null; render(); document.getElementById('m').scrollTop = 0; return; }
  if (d.lt) { U.lt = d.lt; return keepScroll(render); }
  if (d.pf) { U.pf = d.pf; return keepScroll(render); }
  if (d.gf) { U.gf = d.gf; return keepScroll(render); }
  if (d.boat) { U.boat = +d.boat; return keepScroll(render); }
  if (d.mode) { lg.mode = d.mode; lg.err = ''; lg.pick = null; return render(); }
  if (d.pick) { lg.pick = d.pick; lg.err = ''; render(); document.getElementById('pin')?.focus(); return; }
  // Aktionen
  if (d.rsvp) return act('rsvp', { v: d.rsvp }, 'Gespeichert: ' + d.rsvp);
  if (d.done) return act('done', { k: d.done, on: true }, 'Erledigt');
  if (d.sent) return act('crew_sent', { on: t.checked }, t.checked ? 'Abgehakt' : 'Zurückgesetzt');
  if (d.paid) { if (!D.me.orga) { e.preventDefault(); return; } const [id, k] = d.paid.split('|'); return act('paid', { id: +id, k, on: t.checked }, t.checked ? 'Zahlung von ' + nm(+id) + ' eingegangen' : 'Zurückgesetzt'); }
  if (d.item) return act('item_done', { id: +d.item, on: t.checked });
  if (d.itemdel) return act('item_del', { id: +d.itemdel }, 'Gelöscht');
  if (d.take) return act('item_take', { id: +d.take });
  if (d.pack !== undefined) return act('pack', { i: +d.pack, on: t.checked });
  if (d.cv) { const [id, boat] = d.cv.split('|').map(Number); return act('cvote', { id, boat }); }
  if (d.vote) return act('wish_vote', { id: +d.vote });
  if (d.wishdel) { if (!confirm('Wunsch löschen?')) return; return act('wish_del', { id: +d.wishdel }, 'Gelöscht'); }
  if (d.newsdel) { if (!confirm('Mitteilung löschen?')) return; return act('news_del', { id: +d.newsdel }, 'Gelöscht'); }
  if (d.logdel) return act('log_del', { id: +d.logdel }, 'Gelöscht');
  if (d.quiz) { const [boat, dd] = d.quiz.split('|').map(Number); return act('quiz', { boat, d: dd }); }
  if (d.chdel) { if (!confirm('Challenge mit allen Fotos und Stimmen löschen?')) return; return act('challenge_del', { id: +d.chdel }, 'Gelöscht'); }
  if (d.awdel) { if (!confirm('Award mit allen Stimmen löschen?')) return; return act('award_del', { id: +d.awdel }, 'Gelöscht'); }
  if (d.unlock) return act('unlock', { id: +d.unlock }, 'Entsperrt');
  if (d.pinreset) { if (!confirm('PIN von ' + nm(+d.pinreset) + ' zurücksetzen?')) return; const r = await act('pin_reset', { id: +d.pinreset }); if (r) { U.newPin = { name: nm(+d.pinreset), pin: r.pin }; keepScroll(render); document.querySelector('.pinbig')?.scrollIntoView({ block: 'center' }); } return; }
  if (d.role) { const [r, id] = d.role.split('|'); return act('role', { r, id: +id, on: t.checked }, 'Gespeichert'); }
  if (d.mksk) { const p = D.pb[+d.mksk]; if (!confirm(p.name + ' wird Skipper von ' + D.bb[p.boat].name + '. Weiter?')) return; return act('role', { r: 'skipper', id: p.id, boat: p.boat }, 'Gespeichert'); }
  if (d.del) { const n = nm(+d.del); if (!confirm('Konto von ' + n + ' mit allen Einträgen endgültig löschen?')) return; return act('person_del', { id: +d.del }, n + ' gelöscht'); }
  switch (d.a) {
    case 'othercode': code = ''; LS.set('code', null); lg.step = 'code'; lg.err = ''; return render();
    case 'logout': try { await backend.rpc('api_logout', { token }); } catch (x) { } logoutLocal(); return render();
    case 'copy': return navigator.clipboard?.writeText(String(D.trip.iban).replace(/ /g, '')).then(() => toast('IBAN kopiert'), () => toast('Kopieren nicht erlaubt'));
    case 'remind': { if (!confirm('Erinnerung an alle mit offenem Punkt schicken?')) return; if (!LIVE) return toast('Im echten Betrieb geht jetzt eine Push-Nachricht raus.'); const r = await sendPush('remind'); if (r) toast(`Erinnerung an ${r.count} Personen, ${r.sent} davon mit Push erreicht`); return; }
    case 'tpl': return act('item_tpl', {}, 'Grundausstattung übernommen');
    case 'acc': {
      const g = k => document.getElementById(k);
      const rd = k => { if (!g('on-' + k).checked) return null; let a = g(k + '-a').value, b = g(k + '-b').value; if (!a || !b) return null; if (a > b) [a, b] = [b, a]; return [a, b]; };
      return act('acc', { pre: rd('pre'), post: rd('post') }, 'Zeitraum gespeichert');
    }
    case 'hidepin': U.newPin = null; return keepScroll(render);
    case 'awardsopen': return act('awards_open', { on: t.checked }, t.checked ? 'Ergebnisse freigegeben' : 'Ergebnisse versteckt');
    case 'pushon': return pushOn();
    case 'pushoff': return pushOff();
    case 'pushtest': { const r = await sendPush('test'); if (r) toast(r.sent ? 'Test geschickt' : 'Kein Gerät erreicht'); return; }
    case 'reset': if (!confirm('Alle Demo-Daten auf diesem Gerät zurücksetzen?')) return; await backend.reset(); photos.clear(); logoutLocal(); toast('Demo zurückgesetzt'); return render();
  }
});

app.addEventListener('input', e => {
  if (e.target.id === 'nf') { const q = e.target.value.trim().toLowerCase(); document.querySelectorAll('[data-pick]').forEach(b => b.style.display = b.dataset.pick.toLowerCase().includes(q) ? '' : 'none'); }
});

app.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target.id, v = id => document.getElementById(id)?.value ?? '';
  if (f === 'codef') {
    const c = v('code').replace(/\s+/g, '').toUpperCase();
    if (/^\d{4,6}$/.test(c)) { lg.err = 'Das sieht nach einer PIN aus. Hier kommt zuerst der Gruppen-Code der Reise hin' + (LIVE ? '' : ' (Demo: KORFU27)') + '. Deine PIN gibst du im nächsten Schritt ein.'; return render(); }
    lg.busy = true; lg.err = ''; render();
    try {
      const ok = await backend.rpc('api_check_code', { code: c });
      if (ok) { code = c; LS.set('code', c); lg.step = 'who'; lg.busy = false; await loadNames(); return; }
      lg.err = 'Der Gruppen-Code stimmt nicht.' + (LIVE ? ' Frag bei der Orga nach.' : ' In der Demo lautet er KORFU27.');
    } catch (x) { lg.err = x.message; }
    lg.busy = false; return render();
  }
  if (f === 'pinf' || f === 'regf') {
    const reg = f === 'regf', name = reg ? v('rn').trim() : lg.pick, pin = reg ? v('rp') : v('pin'), pin2 = v('rp2');
    if (reg && pin !== pin2) { lg.err = 'Die PINs stimmen nicht überein.'; return render(); }
    if (!/^\d{4,6}$/.test(pin)) { lg.err = 'Die PIN besteht aus 4 bis 6 Ziffern.'; return render(); }
    lg.busy = true; lg.err = ''; render();
    try {
      const r = await backend.rpc(reg ? 'api_register' : 'api_login', { code, name, pin });
      if (r.error) { lg.err = r.error; }
      else {
        token = r.token; LS.set('token', token); lg.lastPin = pin; lg.pick = null;
        const st = await backend.rpc('api_state', { token, known: 0 }); setState(st); U.tab = 'start';
        if (reg) toast('Willkommen, ' + name + '! ' + (D.myBoat ? 'Vorläufig auf ' + D.myBoat.name : ''));
      }
    } catch (x) { lg.err = x.message; }
    lg.busy = false; return render();
  }
  if (f === 'pinchg' || f === 'pinchg2') {
    const forced = f === 'pinchg', old = forced ? (lg.lastPin || v('po')) : v('co'), n1 = forced ? v('pn') : v('cn'), n2 = forced ? v('pn2') : v('cn2');
    if (n1 !== n2) return toast('Die neuen PINs stimmen nicht überein.');
    const r = await act('pin', { old, new: n1 }, 'Neue PIN gespeichert');
    if (r) lg.lastPin = '';
    return;
  }
  if (f === 'newsf' || f === 'bnewsf') {
    const text = v(f === 'newsf' ? 'nt' : 'bnt').trim(); if (!text) return;
    const r = await act('news', { text, boat: f === 'bnewsf' }, f === 'newsf' ? 'An alle gesendet' : 'An deine Crew gesendet');
    if (r && LIVE) { const p = await sendPush('news', r.news_id); if (p) toast(`Gesendet. ${p.sent} Geräte per Push erreicht.`); }
    return;
  }
  if (f === 'add') { const text = v('it').trim(); if (!text) return; const r = await act('item_add', { text, qty: v('qt').trim() }); if (r) document.getElementById('it')?.focus(); return; }
  if (f === 'wish') { const text = v('wt').trim(); if (!text) return; return act('wish', { text }, 'Wunsch notiert. Die Skipper entscheiden.'); }
  if (f === 'logf') { const nmv = v('lg-sm').trim(), place = v('lg-at').trim(); if (!nmv || !place) return toast('Bitte Seemeilen und Ort eintragen.'); return act('log', { day: v('lg-d') || D.trip.start, nm: nmv, place }, 'Tag eingetragen'); }
  if (f === 'chf') { const title = v('cht').trim(); if (!title) return; return act('challenge', { title }, 'Challenge angelegt'); }
  if (f === 'awf') { const title = v('awt').trim(); if (!title) return; return act('award', { title }, 'Award angelegt'); }
  if (f === 'tripf') {
    const num = id => Number(v('tf-' + id)) || 0;
    const s = { name: v('tf-name').trim(), start: v('tf-start'), end: v('tf-end'), port: v('tf-port').trim(), charter: num('charter'), persons: Math.max(1, num('persons')), bordkasse: num('bordkasse'), holder: v('tf-holder').trim(), iban: v('tf-iban').trim(), purpose: v('tf-purpose').trim(), splid: v('tf-splid').trim(), route: v('tf-route').trim(),
      deadlines: DL().map((d, i) => ({ ...d, d: v('tf-dl' + i) || d.d })),
      infos: v('tf-infos').split('\n').map(l => l.split('|').map(x => x.trim())).filter(r => r[0]).map(r => [r[0], r.slice(1).join(' | ')]) };
    if (s.start > s.end) return toast('Der Törn-Beginn muss vor dem Ende liegen.');
    if (s.splid && !/^https:\/\//.test(s.splid)) return toast('Der Splid-Link muss mit https:// beginnen.');
    return act('trip', { s, code: v('tf-code').trim() }, 'Reisedaten gespeichert');
  }
});

app.addEventListener('change', async e => {
  const t = e.target, d = t.dataset;
  if (d.duty) return act('duty', { role: d.duty, person: t.value ? +t.value : '' }, 'Aufgabe vergeben');
  if (d.mv) return act('move', { id: +d.mv, boat: +t.value }, nm(+d.mv) + ' ist jetzt auf ' + D.bb[+t.value].name);
  if (d.aw) return act('award_vote', { id: +d.aw, person: t.value ? +t.value : '' }, 'Stimme gespeichert');
  if (d.up && t.files && t.files[0]) {
    toast('Foto wird hochgeladen …');
    try { const img = await shrink(t.files[0]); await act('entry', { id: +d.up, img, caption: 'Foto von ' + D.me.name }, 'Foto eingereicht'); }
    catch (x) { toast(x.message); }
  }
});

/* =====================================================================
   Start
   ===================================================================== */
derive();
render();
if (token) refresh(true); else if (code) loadNames();
setInterval(() => { if (document.visibilityState === 'visible' && token && !busy) refresh(); }, LIVE ? 15000 : 60000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && token) refresh(); });
window.addEventListener('online', () => token && refresh());
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => { });
  navigator.serviceWorker.addEventListener('message', ev => { if (ev.data === 'refresh' && token) refresh(); });
}
