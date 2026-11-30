// notch.js – server side of the native macOS app "Agentic Notch" (menu bar + strip under the notch), 2026-11-29.
// The app approves agent cards while the City is not on screen. It talks to the server on 127.0.0.1:4747 only (never through the mobile gateway):
//   * own API /notch/api/* (pairing, challenge, session, presence, open) handled in server.js BEFORE the city lock,
//   * the ordinary /api/* routes with the header X-Notch-Token (+ X-Notch-Session for POST): server.js sets req.fromMobile = { …, notch: true },
//     so the mobile rules apply (no city lock, no onlyClick, "Always allow" refused, claude-app only Close).
// Trust: pairing code shown on the City card (onlyClick + tab key) → the app sends its P-256 public key (Secure Enclave, X9.63) and gets a token.
// A session (30 min since the last use, memory only) is issued for a signature of a single-use challenge (the private key sits behind Touch ID in the app).
// Devices are stored in data/notch.json (0600, sha256 of tokens + public keys), separately from the phones (devices.json): a notch token cannot work
// on the mobile gateway and a phone token cannot work here by construction.
// City visibility: the City tabs send a heartbeat (POST /api/presence), the server keeps `until` per tab and emits SSE `presence` on every change.
// This module must not import other server modules except i18n.js (modules import each other in a cycle).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { t } from './i18n.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const SESSION_MS = 30 * 60e3;

// what the notch may call besides its own API (everything else under /api/* is 403, even with a valid session)
export const ALLOWED = {
  GET: new Set(['/api/state', '/api/events', '/api/conversation', '/api/conversations', '/api/limits', '/api/world', '/api/notifications', '/api/workflows']),
  POST: new Set(['/api/permission', '/api/card', '/api/message']),
};

const K = { file: '', sessionMs: SESSION_MS, challengeMs: 60e3, pairingMs: 5 * 60e3, blockMs: 30e3, presenceMs: 8000, pendingMs: 30e3, maxAttempts: 5,
  emit: () => {}, toCity: () => 0 }; // emit(event) to all SSE clients, toCity(event) → number of City tabs that received it
let status = null; // { devices: [{ id, name, tokenHash, key: { x, y }, created, lastUsed }] }
let timer = null;
const sessions = new Map(); // sha256(session) → { device, lastSeen, verified }
const challenges = new Map(); // challenge (base64) → { device, valid }
const streams = new Map(); // SSE response → device id (closed when the device is removed)
let pairing = null, failures = 0, blockTo = 0; // { code, valid, attempts }
const tabs = new Map(); // City tab id → { until, focus }
let wasVisible = false, expiryTimer = null;
let pending = null; // navigation waiting for the first City tab that connects: { floor, conv, valid }

const error = (code, m, extra = {}) => Object.assign(new Error(m), { code, ...extra });
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const b64u = (b) => Buffer.from(b).toString('base64url');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const cleanName = (m) => String(m ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40) || 'Agentic Notch';

// configuration (tests override the file, emit and the times); without a call the defaults apply
export function setNotch(o = {}) {
  const fresh = { ...K, ...o };
  if (!fresh.file) fresh.file = path.join(ROOT, 'data', 'notch.json');
  const fileChanged = fresh.file !== K.file;
  Object.assign(K, fresh);
  if (fileChanged || !status) load();
}
const init = () => { if (!status) setNotch(); };

function load() {
  status = { devices: [] };
  try { const d = JSON.parse(fs.readFileSync(K.file, 'utf8')); if (Array.isArray(d.devices)) status.devices = d.devices.filter((x) => x?.id && x.tokenHash && x.key?.x && x.key?.y); }
  catch (e) { if (e.code !== 'ENOENT') console.warn('notch.json:', e.message); }
}
function save() {
  clearTimeout(timer); timer = null;
  fs.mkdirSync(path.dirname(K.file), { recursive: true });
  const tmp = K.file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(status, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, K.file);
}
const saveLater = () => { if (!timer) timer = setTimeout(() => { try { save(); } catch (e) { console.warn('notch.json:', e.message); } }, 60e3).unref(); };

// ---------- devices ----------
export function deviceByToken(token) {
  init();
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  const h = hash(token);
  return status.devices.find((d) => same(d.tokenHash, h)) || null;
}
export function list() {
  init();
  return status.devices.map((d) => ({ id: d.id, name: d.name, kind: 'notch', created: d.created, lastUsed: d.lastUsed, unlocked: [...sessions.values()].some((r) => r.device === d.id && fresh(r)) }));
}
export function remove(id) {
  init();
  const i = status.devices.findIndex((d) => d.id === id);
  if (i < 0) throw error(404, t('server.notch.deviceMissing'));
  status.devices.splice(i, 1);
  for (const [h, r] of sessions) if (r.device === id) sessions.delete(h);
  for (const [c, v] of challenges) if (v.device === id) challenges.delete(c);
  for (const [res, dev] of streams) if (dev === id) { streams.delete(res); try { res.end(); } catch {} } // the notch stream ends right away
  save();
  return { ok: true };
}
const markUse = (d) => { d.lastUsed = new Date().toISOString(); saveLater(); };

// ---------- pairing (the code is shown only on the City card: POST /api/notch/pairing is onlyClick + tab key) ----------
export function pairingRequest() {
  init();
  const n = Date.now();
  if (n < blockTo) throw error(429, t('server.notch.tooManyAttempts'), { wait_s: Math.ceil((blockTo - n) / 1000) });
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  pairing = { code, valid: n + K.pairingMs, attempts: 0 }; // a new request replaces the old code
  return { code, validTo: pairing.valid };
}
export const pairingState = () => ({ inProgress: !!pairing && Date.now() < pairing.valid, validTo: pairing && Date.now() < pairing.valid ? pairing.valid : 0, blockTo });
function cancelPairing() {
  pairing = null; failures++;
  blockTo = Date.now() + Math.min(K.blockMs * 2 ** (failures - 1), 15 * 60e3); // a longer pause after each cancellation, like the mobile pairing
}
// publicKey: base64 of the raw X9.63 uncompressed P-256 point (65 B: 0x04 || X || Y), what SecKeyCopyExternalRepresentation returns → { x, y } of a JWK
function jwkFromRaw(publicKey) {
  const raw = Buffer.from(String(publicKey || ''), 'base64');
  if (raw.length !== 65 || raw[0] !== 4) throw error(400, t('server.notch.badKey'));
  const key = { kty: 'EC', crv: 'P-256', x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33, 65)) };
  try { crypto.createPublicKey({ key, format: 'jwk' }); } catch { throw error(400, t('server.notch.badKey')); } // the point must lie on the curve
  return { x: key.x, y: key.y };
}
export function confirmPairing({ code, name, publicKey } = {}) {
  init();
  const p = pairing;
  if (!p || Date.now() >= p.valid) { pairing = null; throw error(410, t('server.notch.requestInvalid')); }
  const key = jwkFromRaw(publicKey);
  const given = String(code ?? '').replace(/\s+/g, '');
  p.attempts++;
  if (!/^\d{6}$/.test(given) || !same(given, p.code)) {
    if (p.attempts >= K.maxAttempts) { cancelPairing(); throw error(410, t('server.notch.tooBadCodes')); }
    throw error(400, t('server.notch.badCode'), { left: K.maxAttempts - p.attempts });
  }
  pairing = null; failures = 0; blockTo = 0;
  const token = b64u(crypto.randomBytes(32)), at = new Date().toISOString();
  const device = { id: crypto.randomUUID(), name: cleanName(name), tokenHash: hash(token), key, created: at, lastUsed: at };
  status.devices.push(device); save();
  return { token, deviceId: device.id };
}

// ---------- challenge and session ----------
const fresh = (r) => Date.now() - r.lastSeen <= K.sessionMs;
export function newChallenge(device) {
  const n = Date.now();
  for (const [c, v] of challenges) if (n > v.valid) challenges.delete(c);
  if (challenges.size > 100) challenges.clear();
  const challenge = crypto.randomBytes(32).toString('base64');
  const valid = n + K.challengeMs;
  challenges.set(challenge, { device: device.id, valid });
  return { challenge, validTo: valid };
}
export function newSession(device, { challenge, signature } = {}) {
  const v = challenges.get(String(challenge || '')); challenges.delete(String(challenge || '')); // single use, consumed on every attempt
  if (!v || v.device !== device.id || Date.now() > v.valid) throw error(401, t('server.notch.badChallenge'), { locked: true });
  let ok = false;
  try { ok = crypto.verify('sha256', Buffer.from(challenge, 'base64'), crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', ...device.key }, format: 'jwk' }), Buffer.from(String(signature || ''), 'base64')); } catch { ok = false; }
  if (!ok) throw error(401, t('server.notch.badSignature'), { locked: true });
  for (const [h, r] of sessions) if (r.device === device.id) sessions.delete(h); // one session per device
  const session = b64u(crypto.randomBytes(32)), n = Date.now();
  sessions.set(hash(session), { device: device.id, lastSeen: n, verified: n });
  return { session, validTo: n + K.sessionMs };
}
export function verifySession(session, device, extend = true) {
  if (!session || !device) return false;
  const h = hash(session), r = sessions.get(h);
  if (!r || r.device !== device.id) return false;
  if (!fresh(r)) { sessions.delete(h); return false; }
  if (extend) r.lastSeen = Date.now();
  return true;
}
export const validTo = (session) => { const r = sessions.get(hash(session)); return r && fresh(r) ? r.lastSeen + K.sessionMs : 0; };
export function lockSession(session, device) { const h = hash(session); if (sessions.get(h)?.device === device?.id) sessions.delete(h); }
export function tidy() { for (const [h, r] of sessions) if (!fresh(r)) sessions.delete(h); }
setInterval(tidy, 60e3).unref();

// ---------- authorization of the ordinary /api/* routes ----------
// → { error: { code, body } } or { fromMobile, device }. server.js calls it only when the header X-Notch-Token is present (and the request does not come from the mobile gateway).
export function authorize(req, route, post) {
  const device = deviceByToken(String(req.headers['x-notch-token'] || ''));
  if (!device) return { error: { code: 401, body: { error: t('server.notch.unpaired'), unpaired: true } } };
  if (!(post ? ALLOWED.POST : ALLOWED.GET).has(route)) return { error: { code: 403, body: { error: t('server.notch.pathUnavailable') } } };
  const session = String(req.headers['x-notch-session'] || '');
  const valid = verifySession(session, device); // extends the session
  if (post && !valid) return { error: { code: 401, body: { error: t('server.notch.locked'), locked: true } } };
  markUse(device);
  return { fromMobile: { id: device.id, name: device.name, fromFaceId: 0, notch: true }, device };
}
// an open notch SSE stream is closed when the device is removed (called by server.js for /api/events with req.fromMobile.notch)
export function watchStream(res, deviceId) { streams.set(res, deviceId); res.on('close', () => streams.delete(res)); }

// ---------- City visibility ----------
const until = () => { let m = 0; for (const x of tabs.values()) if (x.until > m) m = x.until; return m; };
const nowVisible = () => until() > Date.now();
export const presence = () => { const u = until(); return { visible: u > Date.now(), until: u > Date.now() ? u : 0, focus: [...tabs.values()].some((x) => x.until > Date.now() && x.focus) }; };
function announce() {
  const p = presence();
  if (p.visible === wasVisible) return;
  wasVisible = p.visible;
  K.emit({ kind: 'presence', type: 'presence', visible: p.visible, until: p.until, focus: p.focus });
}
function planExpiry() {
  clearTimeout(expiryTimer); expiryTimer = null;
  const u = until(), n = Date.now();
  if (u > n) expiryTimer = setTimeout(() => { for (const [id, x] of tabs) if (x.until <= Date.now()) tabs.delete(id); announce(); planExpiry(); }, u - n + 25).unref();
}
// body from the City tab: { visible, focus, tab? }; visible:false clears the tab at once (hidden window, closing)
export function setPresence({ visible, focus, tab } = {}) {
  const id = String(tab || 'default').slice(0, 64);
  if (visible === true) tabs.set(id, { until: Date.now() + K.presenceMs, focus: focus === true });
  else tabs.delete(id);
  if (tabs.size > 50) for (const [k, x] of tabs) if (x.until <= Date.now()) tabs.delete(k);
  announce(); planExpiry();
  return presence();
}

// ---------- navigation to the City ----------
// event { kind: 'navigate', type: 'navigate', floor, conv } only to City tabs; none connected → stored for 30 s for the first one that connects
export function navigate({ floor, conv } = {}) {
  if (typeof floor !== 'string' || !floor || floor.length > 300 || (conv != null && (typeof conv !== 'string' || conv.length > 120))) throw error(400, t('server.notch.badTarget'));
  const event = { kind: 'navigate', type: 'navigate', floor, conv: conv ?? null };
  const n = K.toCity(event);
  if (!n) pending = { event, valid: Date.now() + K.pendingMs };
  else pending = null;
  return { delivered: n };
}
export function takePending() { const p = pending; pending = null; return p && Date.now() < p.valid ? p.event : null; }

// ---------- own API /notch/api/* ----------
// c = { req, res, route, body, json, cityTabs }; the Host check was already made by server.js
export async function handleApi({ req, res, route, body, json, cityTabs }) {
  const get = req.method === 'GET', post = req.method === 'POST';
  try {
    if (!get && !post) return json(res, 405, { error: t('server.notch.method') });
    if (post && route === '/notch/api/pair/confirm') return json(res, 200, confirmPairing(await body(req)));
    const device = deviceByToken(String(req.headers['x-notch-token'] || ''));
    if (!device) return json(res, 401, { error: t('server.notch.unpaired'), unpaired: true });
    markUse(device);
    const session = String(req.headers['x-notch-session'] || '');
    if (get && route === '/notch/api/me') { const ok = verifySession(session, device, false); return json(res, 200, { paired: true, name: device.name, unlocked: ok, sessionValidTo: ok ? validTo(session) : 0 }); }
    if (post && route === '/notch/api/challenge') return json(res, 200, newChallenge(device));
    if (post && route === '/notch/api/session') return json(res, 200, newSession(device, await body(req)));
    if (post && route === '/notch/api/lock') {
      if (!verifySession(session, device, false)) return json(res, 401, { error: t('server.notch.locked'), locked: true });
      lockSession(session, device); return json(res, 200, { ok: true });
    }
    if (get && route === '/notch/api/presence') { const p = presence(); return json(res, 200, { visible: p.visible, until: p.until, cityTabs: cityTabs() }); }
    if (post && route === '/notch/api/open') { const d = await body(req); return json(res, 200, navigate({ floor: d.floor, conv: d.conv })); }
    return json(res, 404, { error: t('server.notch.unknownPath') });
  } catch (e) {
    if (e instanceof SyntaxError) return json(res, 400, { error: t('server.notch.badJson') });
    if (!e.code) console.warn('notch:', e.message);
    return json(res, e.code && e.code < 600 ? e.code : 500, { error: e.code ? e.message : t('server.notch.serverError'), ...(e.wait_s ? { wait_s: e.wait_s } : {}), ...(e.left != null ? { left: e.left } : {}), ...(e.locked ? { locked: true } : {}) });
  }
}

// the gate server.js calls right after the Host check: true = the response was sent (own API, or a refused /api/* request with X-Notch-Token),
// false = go on (for an authorized notch request req.fromMobile is set, the mobile rules apply). A request from the mobile gateway already has req.fromMobile and is left alone.
export async function intercept({ req, res, route, post, body, json, cityTabs }) {
  if (route.startsWith('/notch/api/')) { await handleApi({ req, res, route, body, json, cityTabs }); return true; }
  if (req.fromMobile || req.headers['x-notch-token'] === undefined || !route.startsWith('/api/')) return false;
  const a = authorize(req, route, post);
  if (a.error) { json(res, a.error.code, a.error.body); return true; }
  req.fromMobile = a.fromMobile;
  return false;
}
