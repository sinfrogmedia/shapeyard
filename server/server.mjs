// Shapeyard accounts + design storage API.
// Plain Node (no npm packages): node:http, node:crypto and the built-in node:sqlite.
// nginx serves the app and proxies /api/* here.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const PORT = +process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || '/data';
const DESIGN_LIMIT = Math.max(1, +process.env.DESIGN_LIMIT || 20);
const ALLOW_SIGNUP = !/^(0|false|no|off)$/i.test(process.env.ALLOW_SIGNUP || 'true');
const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || '').trim() || null;
const ADMIN_EMAILS = new Set((process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
// "kids" edition: made-up usernames instead of emails (no personal information), and "send it to be printed" requests
const EDITION = (process.env.EDITION || 'standard').trim().toLowerCase();
const KIDS = EDITION === 'kids';
const REQUESTS = KIDS || /^(1|true|yes|on)$/i.test(process.env.PRINT_REQUESTS || '');
// optional Cloudflare Turnstile bot check on sign-up and sending (only when both keys are set)
const TURNSTILE_SITE = (process.env.TURNSTILE_SITE_KEY || '').trim() || null;
const TURNSTILE_SECRET = (process.env.TURNSTILE_SECRET_KEY || '').trim() || null;
// lets the website's own admin dashboard ask "how many new print requests?" (header X-Summary-Token)
const SUMMARY_TOKEN = (process.env.SUMMARY_TOKEN || '').trim() || null;
// follow a website's seasonal theme: it answers { theme: 'winter' | 'thanksgiving' | 'newyear' | 'default', hello }
const SITE_INFO_URL = (process.env.SITE_INFO_URL || '').trim() || null;
let siteInfo = { theme: 'default', hello: '', text: {} };
async function refreshSiteInfo() {
  if (!SITE_INFO_URL) return;
  try {
    const r = await fetch(SITE_INFO_URL, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return;
    const j = await r.json();
    // wording the website's admin can change (only these keys, plain text)
    const text = {};
    for (const k of ['sendNote', 'ticketNote', 'ticketHelp']) if (typeof j.text?.[k] === 'string' && j.text[k].trim()) text[k] = j.text[k].trim().slice(0, 600);
    siteInfo = { theme: /^[a-z0-9-]{1,30}$/.test(j.theme || '') ? j.theme : 'default', hello: String(j.hello || '').slice(0, 80), text };
  } catch { /* website offline: keep the last known theme */ }
}
refreshSiteInfo();
setInterval(refreshSiteInfo, 60e3).unref();
const SESSION_DAYS = 30;
const MAX_BODY = 60 * 1024 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(`${DATA_DIR}/shapeyard.db`);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL DEFAULT '',
    pass TEXT, google_sub TEXT UNIQUE, admin INTEGER NOT NULL DEFAULT 0, design_limit INTEGER,
    created INTEGER NOT NULL, last_login INTEGER
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created INTEGER NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS requests (
    code TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE SET NULL, username TEXT NOT NULL,
    design_id TEXT, name TEXT NOT NULL, thumb TEXT, data TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new',
    note TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, updated INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS designs (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL,
    name TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, thumb TEXT, data TEXT NOT NULL,
    created INTEGER NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (user_id, id)
  );
`);
db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());

/* ---------- helpers ---------- */
const now = () => Date.now();
const newId = () => crypto.randomBytes(12).toString('base64url');
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
function checkPassword(pw, stored) {
  if (!stored || !stored.startsWith('scrypt$')) return false;
  const [, s, h] = stored.split('$');
  const want = Buffer.from(h, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(s, 'base64'), want.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(want, got);
}
// burn the same time on unknown emails so attackers can't tell which exist
const DUMMY_HASH = hashPassword(crypto.randomBytes(9).toString('hex'));

class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
const fail = (status, msg, extra) => { throw new HttpError(status, msg, extra); };

function send(res, status, body, headers = {}) {
  const data = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(data);
}
async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > MAX_BODY) fail(413, 'That design is too large to save'); chunks.push(c); }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400, 'Bad JSON'); }
}
function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); }
  return out;
}
const isHttps = req => (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
function sessionCookie(req, token, maxAge) {
  return `sy_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;
}
function startSession(req, user) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions (token_hash, user_id, created, expires) VALUES (?, ?, ?, ?)').run(sha256(token), user.id, now(), now() + SESSION_DAYS * 864e5);
  db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(now(), user.id);
  return sessionCookie(req, token, SESSION_DAYS * 86400);
}
function currentUser(req) {
  const t = cookies(req).sy_session; if (!t) return null;
  const row = db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ?').get(sha256(t), now());
  return row || null;
}
const limitOf = u => u.admin ? null : (u.design_limit ?? DESIGN_LIMIT);
const designCount = u => db.prepare('SELECT COUNT(*) AS n FROM designs WHERE user_id = ?').get(u.id).n;
const publicUser = u => ({ id: u.id, email: KIDS ? '' : u.email, username: u.email, name: u.name, admin: !!u.admin, google: !!u.google_sub, hasPassword: !!u.pass });
/** What the app needs to know about this server before anyone signs in. */
const serverInfo = () => ({
  edition: EDITION, accounts: KIDS ? 'username' : 'email', requests: REQUESTS,
  google: KIDS ? null : GOOGLE_CLIENT_ID, turnstile: TURNSTILE_SITE && TURNSTILE_SECRET ? TURNSTILE_SITE : null,
  signup: ALLOW_SIGNUP, limit: DESIGN_LIMIT, season: { theme: siteInfo.theme, hello: siteInfo.hello }, text: siteInfo.text,
});
function mePayload(u) {
  return { ...serverInfo(), user: publicUser(u), designCount: designCount(u), designLimit: limitOf(u) };
}
function shouldBeAdmin(email) {
  if (ADMIN_EMAILS.has(email.toLowerCase())) return true;
  return db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0; // the very first account runs the place
}

// simple per-IP throttle for sign-in attempts
const attempts = new Map();
function throttle(req) {
  const ip = req.headers['x-real-ip'] || req.socket.remoteAddress || '?';
  const t = now(), list = (attempts.get(ip) || []).filter(x => t - x < 10 * 60e3);
  if (list.length >= 15) fail(429, 'Too many attempts. Wait a few minutes and try again.');
  list.push(t); attempts.set(ip, list);
}
setInterval(() => { const t = now(); for (const [k, v] of attempts) if (!v.some(x => t - x < 10 * 60e3)) attempts.delete(k); }, 60e3).unref();

/* ---------- kids edition: usernames and bot checks ---------- */
/** A made-up username: 3-24 letters, numbers, dot, dash or underscore, and nothing that looks like personal info. */
function checkUsername(raw) {
  const u = String(raw || '').trim();
  if (u.includes('@')) fail(400, 'Please don’t use an email address. Make up a username instead, like “BlueDragon7”.');
  if ((u.match(/\d/g) || []).length >= 7) fail(400, 'Please don’t use a phone number. Make up a username instead, like “BlueDragon7”.');
  if (!/^[A-Za-z0-9_.-]{3,24}$/.test(u)) fail(400, 'Usernames are 3 to 24 letters or numbers (dots, dashes and underscores are OK too).');
  return u;
}
/** Hidden "website" field must stay empty (bots fill everything in), forms must take a moment, and Turnstile if set up. */
async function botCheck(req, body) {
  if (body.website) fail(400, 'Something went wrong. Please try again.');
  if (typeof body.t === 'number' && body.t < 1200) fail(400, 'That was quick! Please try again.');
  if (TURNSTILE_SITE && TURNSTILE_SECRET) {
    const token = String(body.turnstile || '');
    if (!token || token.length > 4096) fail(400, 'Please finish the “I’m human” check first.');
    // the visitor's address is not sent (it isn't needed for the check)
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: TURNSTILE_SECRET, response: token }),
    }).then(x => x.json()).catch(() => null);
    if (!r?.success) fail(400, 'The “I’m human” check didn’t go through. Please try it again.');
  }
}

/* ---------- routes ---------- */
const routes = [];
const route = (method, pattern, handler, opts = {}) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler, ...opts });

route('GET', '/api/health', () => ({ ok: true }), { auth: false });

route('GET', '/api/me', (req, res, u) => {
  if (!u) { send(res, 401, { error: 'Not signed in', ...serverInfo() }); return; }
  return mePayload(u);
}, { auth: false });

route('POST', '/api/auth/register', async (req, res) => {
  if (!ALLOW_SIGNUP) fail(403, 'New accounts are turned off on this server. Ask the admin.');
  throttle(req);
  const body = await readJson(req);
  await botCheck(req, body);
  const { password = '', name = '' } = body;
  let em = String(body.email ?? body.username ?? '').trim();
  if (KIDS) {
    em = checkUsername(em);
  } else if (!EMAIL_RE.test(em)) fail(400, 'Enter a valid email address');
  if (String(password).length < 8) fail(400, 'Use a password of at least 8 characters');
  if (String(password).length > 200) fail(400, 'That password is too long');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(em)) fail(409, KIDS ? 'That username is taken. Try adding a number or a fun word.' : 'An account with that email already exists. Sign in instead.');
  const u = { id: newId(), email: em, name: KIDS ? em : String(name).trim().slice(0, 60) || em.split('@')[0], pass: hashPassword(String(password)), admin: shouldBeAdmin(em) ? 1 : 0 };
  db.prepare('INSERT INTO users (id, email, name, pass, admin, created) VALUES (?, ?, ?, ?, ?, ?)').run(u.id, u.email, u.name, u.pass, u.admin, now());
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id);
  send(res, 200, mePayload(user), { 'Set-Cookie': startSession(req, user) });
}, { auth: false });

route('POST', '/api/auth/login', async (req, res) => {
  throttle(req);
  const body = await readJson(req);
  const password = body.password ?? '';
  const u = db.prepare('SELECT * FROM users WHERE email = ?').get(String(body.email ?? body.username ?? '').trim());
  const ok = checkPassword(String(password), u?.pass || DUMMY_HASH) && !!u?.pass;
  if (!ok) fail(401, u && !u.pass ? 'This account uses Google sign-in' : KIDS ? 'Wrong username or password' : 'Wrong email or password');
  if (!u.admin && ADMIN_EMAILS.has(u.email.toLowerCase())) { db.prepare('UPDATE users SET admin = 1 WHERE id = ?').run(u.id); u.admin = 1; }
  send(res, 200, mePayload(u), { 'Set-Cookie': startSession(req, u) });
}, { auth: false });

route('POST', '/api/auth/google', async (req, res) => {
  if (!GOOGLE_CLIENT_ID || KIDS) fail(400, 'Google sign-in is not set up on this server');
  throttle(req);
  const { credential = '' } = await readJson(req);
  if (!credential || credential.length > 4096) fail(400, 'Missing Google credential');
  // Google checks the signature for us; we check it was issued for this app
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential)).catch(() => null);
  if (!r || !r.ok) fail(401, 'Google sign-in failed');
  const t = await r.json();
  if (t.aud !== GOOGLE_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(t.iss) || +t.exp * 1000 < now()) fail(401, 'Google sign-in failed');
  if (t.email_verified !== 'true' && t.email_verified !== true) fail(401, 'Your Google email is not verified');
  let u = db.prepare('SELECT * FROM users WHERE google_sub = ?').get(t.sub) || db.prepare('SELECT * FROM users WHERE email = ?').get(t.email);
  if (u && !u.google_sub) db.prepare('UPDATE users SET google_sub = ? WHERE id = ?').run(t.sub, u.id);
  if (!u) {
    if (!ALLOW_SIGNUP) fail(403, 'New accounts are turned off on this server. Ask the admin.');
    const id = newId();
    db.prepare('INSERT INTO users (id, email, name, google_sub, admin, created) VALUES (?, ?, ?, ?, ?, ?)').run(id, t.email, String(t.name || t.email.split('@')[0]).slice(0, 60), t.sub, shouldBeAdmin(t.email) ? 1 : 0, now());
  }
  u = db.prepare('SELECT * FROM users WHERE google_sub = ?').get(t.sub);
  send(res, 200, mePayload(u), { 'Set-Cookie': startSession(req, u) });
}, { auth: false });

route('POST', '/api/auth/logout', (req, res) => {
  const t = cookies(req).sy_session;
  if (t) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(t));
  send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, '', 0) });
}, { auth: false });

route('POST', '/api/auth/password', async (req, res, u) => {
  const { current = '', next = '' } = await readJson(req);
  if (u.pass && !checkPassword(String(current), u.pass)) fail(401, 'Your current password is wrong');
  if (String(next).length < 8) fail(400, 'Use a password of at least 8 characters');
  db.prepare('UPDATE users SET pass = ? WHERE id = ?').run(hashPassword(String(next)), u.id);
  // sign out other devices
  const t = cookies(req).sy_session;
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(u.id, sha256(t || ''));
  return { ok: true };
});

/* designs */
route('GET', '/api/designs', (req, res, u) => ({
  designs: db.prepare('SELECT id, name, count, thumb, updated FROM designs WHERE user_id = ? ORDER BY updated DESC').all(u.id),
  designLimit: limitOf(u),
}));
route('GET', '/api/designs/:id', (req, res, u, p) => {
  const d = db.prepare('SELECT * FROM designs WHERE user_id = ? AND id = ?').get(u.id, p.id);
  if (!d) fail(404, 'Design not found');
  return { id: d.id, name: d.name, updated: d.updated, data: JSON.parse(d.data) };
});
function checkRoom(u) {
  const lim = limitOf(u);
  if (lim != null && designCount(u) >= lim) fail(403, `You've used all ${lim} of your designs. Delete one to make room.`, { code: 'limit', limit: lim });
}
const ID_RE = /^[\w-]{1,64}$/;
route('PUT', '/api/designs/:id', async (req, res, u, p) => {
  if (!ID_RE.test(p.id)) fail(400, 'Bad design id');
  const { name = 'Untitled design', count = 0, thumb = null, data } = await readJson(req);
  if (!data || typeof data !== 'object' || !Array.isArray(data.objects)) fail(400, 'Missing design data');
  const exists = db.prepare('SELECT 1 FROM designs WHERE user_id = ? AND id = ?').get(u.id, p.id);
  if (!exists) checkRoom(u);
  const th = typeof thumb === 'string' && thumb.startsWith('data:image/') && thumb.length < 400000 ? thumb : null;
  const t = now();
  db.prepare(`INSERT INTO designs (user_id, id, name, count, thumb, data, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id, id) DO UPDATE SET name = excluded.name, count = excluded.count, thumb = COALESCE(excluded.thumb, designs.thumb), data = excluded.data, updated = excluded.updated`)
    .run(u.id, p.id, String(name).slice(0, 120), +count || 0, th, JSON.stringify(data), t, t);
  return { ok: true, updated: t, designCount: designCount(u), designLimit: limitOf(u) };
});
route('POST', '/api/designs/:id/copy', async (req, res, u, p) => {
  const { newId: nid, name } = await readJson(req);
  if (!ID_RE.test(String(nid || ''))) fail(400, 'Bad design id');
  const d = db.prepare('SELECT * FROM designs WHERE user_id = ? AND id = ?').get(u.id, p.id);
  if (!d) fail(404, 'Design not found');
  checkRoom(u);
  const data = JSON.parse(d.data); data.id = nid; data.name = String(name || d.name + ' copy').slice(0, 120);
  const t = now();
  db.prepare('INSERT INTO designs (user_id, id, name, count, thumb, data, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(u.id, nid, data.name, d.count, d.thumb, JSON.stringify(data), t, t);
  return { ok: true, designCount: designCount(u) };
});
route('DELETE', '/api/designs/:id', (req, res, u, p) => {
  db.prepare('DELETE FROM designs WHERE user_id = ? AND id = ?').run(u.id, p.id);
  return { ok: true, designCount: designCount(u) };
});

/* print requests ("send it to be printed"): MAKE-#### codes, the 3MF kept as /data/requests/MAKE-####.3mf */
const REQ_DIR = `${DATA_DIR}/requests`;
fs.mkdirSync(REQ_DIR, { recursive: true });
const CODE_RE = /^MAKE-\d{4}$/;
const STATUSES = ['new', 'talked', 'printing', 'ready', 'done', 'cancelled'];
function newCode() {
  // a random unused 4-digit number (not counting up), so codes can't be guessed in order
  for (let i = 0; i < 400; i++) {
    const code = 'MAKE-' + String(crypto.randomInt(1000, 10000));
    if (!db.prepare('SELECT 1 FROM requests WHERE code = ?').get(code)) return code;
  }
  fail(503, 'Too many open print requests right now. Please try again later.');
}
const sendLimit = new Map(); // user id -> recent send times (memory only)
const reqRow = r => ({ code: r.code, name: r.name, username: r.username, status: r.status, thumb: r.thumb, created: r.created, updated: r.updated });
if (REQUESTS) {
  route('POST', '/api/requests', async (req, res, u) => {
    const body = await readJson(req);
    await botCheck(req, body);
    const t = now(), recent = (sendLimit.get(u.id) || []).filter(x => t - x < 3600e3);
    if (recent.length >= 15) fail(429, 'You’ve sent a lot of designs this hour. Take a break and try again later!');
    const { name = 'My design', designId = null, thumb = null, data, file } = body;
    if (!data || typeof data !== 'object' || !Array.isArray(data.objects) || !data.objects.length) fail(400, 'Add something to your design first.');
    if (typeof file !== 'string' || !file) fail(400, 'Missing the design file');
    const bytes = Buffer.from(file, 'base64');
    if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) fail(400, 'The design file is not valid');
    const code = newCode();
    fs.writeFileSync(`${REQ_DIR}/${code}.3mf`, bytes);
    const th = typeof thumb === 'string' && thumb.startsWith('data:image/') && thumb.length < 400000 ? thumb : null;
    db.prepare('INSERT INTO requests (code, user_id, username, design_id, name, thumb, data, status, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(code, u.id, u.email, designId ? String(designId).slice(0, 64) : null, String(name).slice(0, 80) || 'My design', th, JSON.stringify(data), 'new', t, t);
    recent.push(t); sendLimit.set(u.id, recent);
    return { code, created: t, name: String(name).slice(0, 80) || 'My design', username: u.email };
  });
  route('GET', '/api/requests', (req, res, u) => ({ requests: db.prepare('SELECT * FROM requests WHERE user_id = ? ORDER BY created DESC').all(u.id).map(reqRow) }));
  route('GET', '/api/admin/requests', () => ({ requests: db.prepare('SELECT * FROM requests ORDER BY created DESC').all().map(r => ({ ...reqRow(r), note: r.note, objects: JSON.parse(r.data).objects?.length || 0 })) }), { admin: true });
  route('GET', '/api/admin/requests/:code/file', (req, res, u, p) => {
    if (!CODE_RE.test(p.code)) fail(400, 'Bad code');
    const file = `${REQ_DIR}/${p.code}.3mf`;
    if (!fs.existsSync(file)) fail(404, 'File not found');
    res.writeHead(200, { 'Content-Type': 'model/3mf', 'Content-Disposition': `attachment; filename="${p.code}.3mf"`, 'Cache-Control': 'no-store' });
    res.end(fs.readFileSync(file));
  }, { admin: true });
  route('GET', '/api/admin/requests/:code/design', (req, res, u, p) => {
    const r = db.prepare('SELECT * FROM requests WHERE code = ?').get(p.code);
    if (!r) fail(404, 'No such request');
    return { code: r.code, name: r.name, data: JSON.parse(r.data) };
  }, { admin: true });
  route('PATCH', '/api/admin/requests/:code', async (req, res, u, p) => {
    const r = db.prepare('SELECT * FROM requests WHERE code = ?').get(p.code);
    if (!r) fail(404, 'No such request');
    const b = await readJson(req);
    if ('status' in b) { if (!STATUSES.includes(b.status)) fail(400, 'Bad status'); db.prepare('UPDATE requests SET status = ?, updated = ? WHERE code = ?').run(b.status, now(), r.code); }
    if ('note' in b) db.prepare('UPDATE requests SET note = ?, updated = ? WHERE code = ?').run(String(b.note).slice(0, 2000), now(), r.code);
    return { ok: true };
  }, { admin: true });
  route('DELETE', '/api/admin/requests/:code', (req, res, u, p) => {
    if (!CODE_RE.test(p.code)) fail(400, 'Bad code');
    db.prepare('DELETE FROM requests WHERE code = ?').run(p.code);
    fs.rmSync(`${REQ_DIR}/${p.code}.3mf`, { force: true });
    return { ok: true };
  }, { admin: true });
  // for the website's admin dashboard: counts only, no names or designs
  route('GET', '/api/requests/summary', (req) => {
    if (!SUMMARY_TOKEN || req.headers['x-summary-token'] !== SUMMARY_TOKEN) fail(403, 'Not allowed');
    const c = s => db.prepare('SELECT COUNT(*) AS n FROM requests WHERE status = ?').get(s).n;
    return { new: c('new'), talked: c('talked'), printing: c('printing'), ready: c('ready') };
  }, { auth: false });
}

/* admin */
const adminRow = u => ({ ...publicUser(u), created: u.created, lastLogin: u.last_login, designLimit: u.admin ? null : (u.design_limit ?? DESIGN_LIMIT), customLimit: u.design_limit, designs: u.n });
route('GET', '/api/admin/users', () => ({
  users: db.prepare('SELECT u.*, (SELECT COUNT(*) FROM designs d WHERE d.user_id = u.id) AS n FROM users u ORDER BY u.created').all().map(adminRow),
  defaultLimit: DESIGN_LIMIT,
}), { admin: true });
route('PATCH', '/api/admin/users/:id', async (req, res, me, p) => {
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(p.id);
  if (!target) fail(404, 'No such user');
  const b = await readJson(req);
  if ('admin' in b) {
    const v = b.admin ? 1 : 0;
    if (!v && target.admin && db.prepare('SELECT COUNT(*) AS n FROM users WHERE admin = 1').get().n <= 1) fail(400, 'There must be at least one admin');
    db.prepare('UPDATE users SET admin = ? WHERE id = ?').run(v, target.id);
  }
  if ('limit' in b) {
    const v = b.limit === null || b.limit === '' ? null : Math.max(0, Math.min(100000, Math.floor(+b.limit)));
    if (v !== null && !Number.isFinite(v)) fail(400, 'Bad limit');
    db.prepare('UPDATE users SET design_limit = ? WHERE id = ?').run(v, target.id);
  }
  if ('password' in b) {
    if (String(b.password).length < 8) fail(400, 'Use a password of at least 8 characters');
    db.prepare('UPDATE users SET pass = ? WHERE id = ?').run(hashPassword(String(b.password)), target.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
  }
  const row = db.prepare('SELECT u.*, (SELECT COUNT(*) FROM designs d WHERE d.user_id = u.id) AS n FROM users u WHERE u.id = ?').get(target.id);
  return { user: adminRow(row) };
}, { admin: true });
route('DELETE', '/api/admin/users/:id', (req, res, me, p) => {
  if (p.id === me.id) fail(400, "You can't delete your own account here");
  db.prepare('DELETE FROM users WHERE id = ?').run(p.id);
  return { ok: true };
}, { admin: true });

/* ---------- server ---------- */
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    // CSRF guard: state-changing calls must carry our custom header (browsers won't add it cross-site)
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-shapeyard'] !== '1') fail(403, 'Missing request header');
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(url.pathname); if (!m) continue;
      const u = currentUser(req);
      if (r.auth !== false && !u) fail(401, 'Please sign in');
      if (r.admin && !u.admin) fail(403, 'Admins only');
      const out = await r.handler(req, res, u, m.groups || {});
      if (!res.headersSent && out !== undefined) send(res, 200, out);
      return;
    }
    fail(404, 'Not found');
  } catch (e) {
    if (res.headersSent) return;
    if (e instanceof HttpError) send(res, e.status, { error: e.message, ...(e.extra || {}) });
    else { console.error(e); send(res, 500, { error: 'Server error' }); }
  }
}).listen(PORT, () => console.log(`Shapeyard API on :${PORT} (limit ${DESIGN_LIMIT}, signup ${ALLOW_SIGNUP ? 'on' : 'off'}, google ${GOOGLE_CLIENT_ID ? 'on' : 'off'})`));
