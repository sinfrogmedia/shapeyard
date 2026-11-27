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
const publicUser = u => ({ id: u.id, email: u.email, name: u.name, admin: !!u.admin, google: !!u.google_sub, hasPassword: !!u.pass });
function mePayload(u) {
  return { user: publicUser(u), designCount: designCount(u), designLimit: limitOf(u), google: GOOGLE_CLIENT_ID, signup: ALLOW_SIGNUP };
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

/* ---------- routes ---------- */
const routes = [];
const route = (method, pattern, handler, opts = {}) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler, ...opts });

route('GET', '/api/health', () => ({ ok: true }), { auth: false });

route('GET', '/api/me', (req, res, u) => {
  if (!u) { send(res, 401, { error: 'Not signed in', google: GOOGLE_CLIENT_ID, signup: ALLOW_SIGNUP, limit: DESIGN_LIMIT }); return; }
  return mePayload(u);
}, { auth: false });

route('POST', '/api/auth/register', async (req, res) => {
  if (!ALLOW_SIGNUP) fail(403, 'New accounts are turned off on this server. Ask the admin.');
  throttle(req);
  const { email = '', password = '', name = '' } = await readJson(req);
  const em = String(email).trim();
  if (!EMAIL_RE.test(em)) fail(400, 'Enter a valid email address');
  if (String(password).length < 8) fail(400, 'Use a password of at least 8 characters');
  if (String(password).length > 200) fail(400, 'That password is too long');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(em)) fail(409, 'An account with that email already exists. Sign in instead.');
  const u = { id: newId(), email: em, name: String(name).trim().slice(0, 60) || em.split('@')[0], pass: hashPassword(String(password)), admin: shouldBeAdmin(em) ? 1 : 0 };
  db.prepare('INSERT INTO users (id, email, name, pass, admin, created) VALUES (?, ?, ?, ?, ?, ?)').run(u.id, u.email, u.name, u.pass, u.admin, now());
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id);
  send(res, 200, mePayload(user), { 'Set-Cookie': startSession(req, user) });
}, { auth: false });

route('POST', '/api/auth/login', async (req, res) => {
  throttle(req);
  const { email = '', password = '' } = await readJson(req);
  const u = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).trim());
  const ok = checkPassword(String(password), u?.pass || DUMMY_HASH) && !!u?.pass;
  if (!ok) fail(401, u && !u.pass ? 'This account uses Google sign-in' : 'Wrong email or password');
  if (!u.admin && ADMIN_EMAILS.has(u.email.toLowerCase())) { db.prepare('UPDATE users SET admin = 1 WHERE id = ?').run(u.id); u.admin = 1; }
  send(res, 200, mePayload(u), { 'Set-Cookie': startSession(req, u) });
}, { auth: false });

route('POST', '/api/auth/google', async (req, res) => {
  if (!GOOGLE_CLIENT_ID) fail(400, 'Google sign-in is not set up on this server');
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
