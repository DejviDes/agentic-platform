// tests/notch.test.mjs – server part of Agentic Notch (server/notch.js): pairing by code, P-256 signature → session, token + session on the ordinary
// /api/* routes, presence of the City, navigation queue, separation from the mobile devices (devices.js). Without the main server and without Claude:
// a small HTTP harness calls the real notch.intercept() in the order server.js does (Host check → intercept → routes). Time is moved by a skew of Date.now(),
// so the test does not depend on today's date. Run: node tests/notch.test.mjs
process.env.AGENTIC_LANG = 'en';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mesto-notch-'));
const file = path.join(tmp, 'notch.json');
const realNow = Date.now; let skew = 0; Date.now = () => realNow() + skew; // shifts the time for session, challenge and pending expiry
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

const N = await import(pathToFileURL(path.join(ROOT, 'server', 'notch.js')).href); // file URL: a plain path is not a valid import on Windows
const devicesJs = path.join(ROOT, 'server', 'devices.js'); // mobile module, not in every package: its part of the test is skipped without it
const Z = fs.existsSync(devicesJs) ? await import(pathToFileURL(devicesJs).href) : null;
const emitted = [], clients = new Set();
const emit = (e) => { emitted.push(e); for (const r of clients) r.write(`data: ${JSON.stringify(e)}\n\n`); };
const toCity = (e) => { let n = 0; for (const r of clients) if (r.who === 'city') { r.write(`data: ${JSON.stringify(e)}\n\n`); n++; } return n; };
const cityTabs = () => [...clients].filter((r) => r.who === 'city').length;
N.setNotch({ file, emit, toCity, sessionMs: 30 * 60e3, challengeMs: 60e3, pairingMs: 5 * 60e3, blockMs: 60e3, presenceMs: 150, pendingMs: 30e3 });

// ---------- harness: the order of server.js ----------
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
function body(req) { return new Promise((ok, ko) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => { try { ok(d ? JSON.parse(d) : {}); } catch (e) { ko(e); } }); }); }
const server = http.createServer(async (req, res) => {
  const PORT_HOST = `127.0.0.1:${server.address().port}`;
  if (req.headers.host !== PORT_HOST) return json(res, 403, { error: 'host' });
  const url = new URL(req.url, 'http://x'), route = url.pathname, post = req.method === 'POST';
  if (req.headers['x-test-mobile']) req.fromMobile = { id: 'phone', name: 'Phone', fromFaceId: 0 }; // like gateway.js
  if (await N.intercept({ req, res, route, post, body, json, cityTabs })) return;
  if (post && route === '/api/presence') return json(res, 200, N.setPresence(await body(req)));
  if (route === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write(': hi\n\n');
    res.who = req.fromMobile ? (req.fromMobile.notch ? 'notch' : 'mobile') : 'city';
    if (req.fromMobile?.notch) N.watchStream(res, req.fromMobile.id);
    clients.add(res); req.on('close', () => clients.delete(res));
    if (res.who === 'city') { const nav = N.takePending(); if (nav) res.write(`data: ${JSON.stringify(nav)}\n\n`); }
    return;
  }
  if (post && route === '/api/card') return json(res, 404, { error: 'card not found', fromMobile: req.fromMobile }); // like decideCard for an unknown card
  if (post && route === '/api/permission') { const d = await body(req); if (req.fromMobile && d.decision === 'always') return json(res, 403, { error: 'always' }); return json(res, 404, { ok: true }); }
  json(res, 200, { ok: true, fromMobile: req.fromMobile || null });
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const PORT = server.address().port;

function request(method, urlPath, { headers = {}, body: b, raw } = {}) {
  return new Promise((ok, ko) => {
    const h = { ...headers }, data = raw ?? (b === undefined ? null : JSON.stringify(b));
    if (data != null) { h['content-type'] = 'application/json'; h['content-length'] = Buffer.byteLength(data); }
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method, headers: h }, (res) => {
      let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => { let j = null; try { j = JSON.parse(t); } catch {} ok({ status: res.statusCode, json: j, text: t }); });
    });
    r.on('error', ko); r.end(data);
  });
}
const sse = (headers = {}) => new Promise((ok) => {
  const events = []; let closed = false;
  const r = http.get({ host: '127.0.0.1', port: PORT, path: '/api/events', headers }, (res) => {
    res.setEncoding('utf8'); res.on('data', (c) => { for (const m of c.matchAll(/^data: (.*)$/gm)) events.push(JSON.parse(m[1])); });
    res.on('close', () => { closed = true; }); res.on('end', () => { closed = true; });
    ok({ events, isClosed: () => closed, destroy: () => r.destroy(), status: res.statusCode });
  });
  r.on('error', () => {});
});
const eq = async (p, code, what) => { const r = await p; assert.equal(r.status, code, `${what}: ${r.status} ${r.text.slice(0, 120)}`); return r; };
const tok = (t, s) => ({ 'x-notch-token': t, ...(s ? { 'x-notch-session': s } : {}) });

// P-256 key like the Secure Enclave one: public key as raw X9.63 (65 B), signature DER
const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const jwk = publicKey.export({ format: 'jwk' });
const raw = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64');
assert.equal(Buffer.from(raw, 'base64').length, 65);
const sign = (challenge) => crypto.sign('sha256', Buffer.from(challenge, 'base64'), privateKey).toString('base64'); // DER, as .ecdsaSignatureMessageX962SHA256

// ---------- pairing ----------
await eq(request('POST', '/notch/api/pair/confirm', { body: { code: '123456', name: 'Mac', publicKey: raw } }), 410, 'confirm without a request');
const { code, validTo } = N.pairingRequest();
assert.match(code, /^\d{6}$/); assert.ok(validTo - Date.now() > 4 * 60e3 && validTo - Date.now() <= 5 * 60e3, 'valid for 5 min');
const wrong = code === '000000' ? '111111' : '000000';
const bad = await eq(request('POST', '/notch/api/pair/confirm', { body: { code: wrong, name: 'Mac', publicKey: raw } }), 400, 'wrong code'); assert.equal(bad.json.left, 4);
await eq(request('POST', '/notch/api/pair/confirm', { body: { code, name: 'Mac', publicKey: 'AAAA' } }), 400, 'bad public key');
await eq(request('POST', '/notch/api/pair/confirm', { body: { code, name: 'Mac', publicKey: Buffer.concat([Buffer.from([4]), crypto.randomBytes(64)]).toString('base64') } }), 400, 'a point that is not on the curve');
await eq(request('POST', '/notch/api/pair/confirm', { raw: '{nope' }), 400, 'invalid JSON');
const paired = await eq(request('POST', '/notch/api/pair/confirm', { body: { code: ` ${code.slice(0, 3)} ${code.slice(3)} `, name: 'Test MacBook\n', publicKey: raw } }), 200, 'pairing');
const { token, deviceId } = paired.json; assert.ok(token.length >= 40 && deviceId);
await eq(request('POST', '/notch/api/pair/confirm', { body: { code, name: 'Mac', publicKey: raw } }), 410, 'a code is single-use');
const stored = fs.readFileSync(file, 'utf8');
assert.ok(!stored.includes(token), 'the token is stored only as a hash'); assert.ok(stored.includes(crypto.createHash('sha256').update(token).digest('hex')));
if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'data file 0600'); // Windows has no Unix file modes
assert.deepEqual(N.list().map((d) => [d.name, d.kind]), [['Test MacBook', 'notch']]);

// ---------- me, challenge, session ----------
assert.deepEqual((await eq(request('GET', '/notch/api/me'), 401, 'me without a token')).json.unpaired, true);
assert.equal((await eq(request('GET', '/notch/api/me', { headers: tok('nonsense') }), 401, 'me with a bad token')).json.unpaired, true);
let me = (await eq(request('GET', '/notch/api/me', { headers: tok(token) }), 200, 'me')).json;
assert.deepEqual(me, { paired: true, name: 'Test MacBook', unlocked: false, sessionValidTo: 0 });
await eq(request('POST', '/notch/api/challenge'), 401, 'challenge without a token');
const c1 = (await eq(request('POST', '/notch/api/challenge', { headers: tok(token) }), 200, 'challenge')).json;
assert.equal(Buffer.from(c1.challenge, 'base64').length, 32); assert.ok(c1.validTo - Date.now() <= 60e3 && c1.validTo - Date.now() > 50e3);
const otherKey = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
const forged = crypto.sign('sha256', Buffer.from(c1.challenge, 'base64'), otherKey).toString('base64');
await eq(request('POST', '/notch/api/session', { headers: tok(token), body: { challenge: c1.challenge, signature: forged } }), 401, 'signature of another key');
await eq(request('POST', '/notch/api/session', { headers: tok(token), body: { challenge: c1.challenge, signature: sign(c1.challenge) } }), 401, 'the challenge was consumed by the failed attempt');
const c2 = (await request('POST', '/notch/api/challenge', { headers: tok(token) })).json;
await eq(request('POST', '/notch/api/session', { headers: tok(token), body: { challenge: c2.challenge, signature: sign(c1.challenge) } }), 401, 'signature of a different challenge');
const c3 = (await request('POST', '/notch/api/challenge', { headers: tok(token) })).json;
skew = 61e3; await eq(request('POST', '/notch/api/session', { headers: tok(token), body: { challenge: c3.challenge, signature: sign(c3.challenge) } }), 401, 'expired challenge (60 s)'); skew = 0;
await eq(request('POST', '/notch/api/session', { headers: tok(token), body: { challenge: 'bm9wZQ==', signature: 'AAAA' } }), 401, 'unknown challenge');
const c4 = (await request('POST', '/notch/api/challenge', { headers: tok(token) })).json;
const s = (await eq(request('POST', '/notch/api/session', { headers: tok(token), body: { challenge: c4.challenge, signature: sign(c4.challenge) } }), 200, 'session')).json;
assert.ok(s.session.length >= 40); assert.ok(Math.abs(s.validTo - (Date.now() + 30 * 60e3)) < 5000, 'session 30 min');
await eq(request('POST', '/notch/api/session', { headers: tok(token), body: { challenge: c4.challenge, signature: sign(c4.challenge) } }), 401, 'a challenge works only once');
me = (await eq(request('GET', '/notch/api/me', { headers: tok(token, s.session) }), 200, 'me with a session')).json;
assert.equal(me.unlocked, true); assert.ok(me.sessionValidTo > Date.now());

// ---------- ordinary /api/* routes: token and session ----------
assert.equal((await eq(request('GET', '/api/state'), 200, 'without the notch header it is an ordinary request')).json.fromMobile, null);
await eq(request('GET', '/api/state', { headers: tok('nonsense') }), 401, 'GET with a bad token');
const st = (await eq(request('GET', '/api/state', { headers: tok(token) }), 200, 'GET with a token only')).json;
assert.deepEqual(st.fromMobile, { id: deviceId, name: 'Test MacBook', fromFaceId: 0, notch: true }, 'req.fromMobile with notch: true');
for (const p of ['/api/conversation', '/api/conversations', '/api/limits', '/api/world', '/api/notifications']) await eq(request('GET', p, { headers: tok(token) }), 200, 'GET ' + p);
for (const p of ['/api/today', '/api/file', '/api/sleep', '/api/control-center', '/api/lock/state', '/api/presence']) await eq(request('GET', p, { headers: tok(token) }), 403, 'GET ' + p + ' is not for the notch');
await eq(request('POST', '/api/card', { headers: tok(token), body: { id: 'x', yes: true } }), 401, 'POST without a session').then((r) => assert.equal(r.json.locked, true));
await eq(request('POST', '/api/card', { headers: tok(token, 'nonsense'), body: { id: 'x', yes: true } }), 401, 'POST with a bad session');
await eq(request('POST', '/api/card', { headers: tok(token, s.session), body: { id: 'does-not-exist', yes: true } }), 404, 'approving a card that does not exist: 404, not 401/403');
await eq(request('POST', '/api/permission', { headers: tok(token, s.session), body: { id: 'x', decision: 'allow' } }), 404, 'permission allow passes to the server');
await eq(request('POST', '/api/permission', { headers: tok(token, s.session), body: { id: 'x', decision: 'always' } }), 403, '"Always allow" is refused like from a phone (req.fromMobile)');
await eq(request('POST', '/api/message', { headers: tok(token, s.session), body: {} }), 200, 'message with a session');
for (const p of ['/api/rules', '/api/control-center/commit', '/api/control-center/push', '/api/terminal', '/api/new-session', '/api/claude-app', '/api/presence', '/api/notch/pairing', '/api/notch/remove', '/api/lock/unlock']) await eq(request('POST', p, { headers: tok(token, s.session), body: {} }), 403, 'POST ' + p + ' is not for the notch');
// the session is extended by every call and expires 30 min after the last one
skew = 20 * 60e3; await eq(request('POST', '/api/message', { headers: tok(token, s.session), body: {} }), 200, 'still valid after 20 min');
skew = 45 * 60e3; await eq(request('POST', '/api/message', { headers: tok(token, s.session), body: {} }), 200, 'extended: 25 min after the last call');
skew = 45 * 60e3 + 31 * 60e3; await eq(request('POST', '/api/message', { headers: tok(token, s.session), body: {} }), 401, 'expired after 30 min of silence');
assert.equal((await request('GET', '/notch/api/me', { headers: tok(token, s.session) })).json.unlocked, false); skew = 0;

// lock: a new session, then Lock
const newSession = async () => { const c = (await request('POST', '/notch/api/challenge', { headers: tok(token) })).json; return (await eq(request('POST', '/notch/api/session', { headers: tok(token), body: { challenge: c.challenge, signature: sign(c.challenge) } }), 200, 'session')).json.session; };
const s2 = await newSession(); const s3 = await newSession();
await eq(request('POST', '/api/message', { headers: tok(token, s2), body: {} }), 401, 'one session per device: the older one is gone');
await eq(request('POST', '/notch/api/lock', { headers: tok(token) }), 401, 'lock without a session');
await eq(request('POST', '/notch/api/lock', { headers: tok(token, s3) }), 200, 'lock');
await eq(request('POST', '/api/card', { headers: tok(token, s3), body: { id: 'x' } }), 401, 'after lock');

// ---------- separation from the mobile devices (devices.js, gateway.js) ----------
if (Z) {
const notices = [];
Z.setDevices({ file: path.join(tmp, 'devices.json'), rpId: 'test.local', port: 1, notify: (o) => notices.push(o), blockMs: 0 });
Z.pairingRequest('Phone');
const mobile = Z.confirmPairing(String(notices.at(-1).text).match(/(\d{3}) (\d{3})/).slice(1).join(''));
assert.ok(Z.deviceByToken(mobile.token), 'the phone is a device in devices.js');
assert.equal(Z.deviceByToken(token), null, 'a notch token is not a device of the mobile gateway');
assert.ok(!Z.list().some((d) => d.id === deviceId), 'the notch is not in the phone list');
assert.equal(N.deviceByToken(mobile.token), null, 'a phone token is not a notch device');
await eq(request('GET', '/notch/api/me', { headers: tok(mobile.token) }), 401, 'phone token on the notch API');
await eq(request('GET', '/api/state', { headers: tok(mobile.token) }), 401, 'phone token with X-Notch-Token');
}
// a request that already came through the mobile gateway (req.fromMobile) is left alone, even with a notch header
assert.equal((await eq(request('GET', '/api/state', { headers: { ...tok(token), 'x-test-mobile': '1' } }), 200, 'via the gateway')).json.fromMobile.notch, undefined);

// ---------- SSE clients: City tab, phone, notch ----------
const city1 = await sse(), mob = await sse({ 'x-test-mobile': '1' });
await eq(request('GET', '/api/events', { headers: tok('nonsense') }), 401, 'SSE with a bad token');
const s4 = await newSession();
const nch = await sse(tok(token)); assert.equal(nch.status, 200, 'SSE needs only the token');
await sleep(50); assert.equal(cityTabs(), 1);

// ---------- presence of the City ----------
const pr = (b) => request('POST', '/api/presence', { body: b });
emitted.length = 0;
let p = (await eq(pr({ visible: true, focus: true, tab: 'a' }), 200, 'presence')).json;
assert.equal(p.visible, true); assert.ok(p.until > Date.now() && p.until <= Date.now() + 150);
assert.equal(emitted.length, 1); assert.deepEqual([emitted[0].kind, emitted[0].type, emitted[0].visible], ['presence', 'presence', true]);
await pr({ visible: true, tab: 'b' }); assert.equal(emitted.length, 1, 'no event without a change');
await pr({ visible: false, tab: 'a' }); assert.equal(emitted.length, 1, 'tab b is still visible');
p = (await pr({ visible: false, tab: 'b' })).json; assert.equal(p.visible, false); assert.equal(p.until, 0);
assert.equal(emitted.length, 2); assert.equal(emitted[1].visible, false); assert.equal(emitted[1].until, 0);
const g = (await eq(request('GET', '/notch/api/presence', { headers: tok(token) }), 200, 'GET presence')).json;
assert.deepEqual(g, { visible: false, until: 0, cityTabs: 1 });
await eq(request('GET', '/notch/api/presence'), 401, 'presence without a token');
await pr({ visible: true, tab: 'c' }); assert.equal((await request('GET', '/notch/api/presence', { headers: tok(token) })).json.visible, true);
await sleep(350); // the heartbeat stopped: expiry after 150 ms, the timer announces it
assert.equal(emitted.at(-1).visible, false, 'expiry emits presence false'); assert.equal(emitted.length, 4);
assert.equal((await request('GET', '/notch/api/presence', { headers: tok(token) })).json.visible, false);
await sleep(50);
for (const [who, c] of [['City', city1], ['phone', mob], ['notch', nch]]) assert.equal(c.events.filter((e) => e.kind === 'presence').length, 4, `presence event reached the ${who}`);
await pr({ visible: true, tab: 'd' }); await pr({ visible: false, tab: 'd' });

// ---------- navigation ----------
const nav = (b, h = tok(token)) => request('POST', '/notch/api/open', { headers: h, body: b });
await eq(nav({ floor: 'x' }, {}), 401, 'open without a token');
await eq(nav({}), 400, 'open without a floor'); await eq(nav({ floor: 'f', conv: 5 }), 400, 'conv is not text'); await eq(nav({ floor: 'f'.repeat(400) }), 400, 'long floor');
const navs = (c) => c.events.filter((e) => e.kind === 'navigate');
assert.equal(navs(city1).length, 0);
assert.deepEqual((await eq(nav({ floor: 'projekty/Pokus', conv: 'c1' }), 200, 'open')).json, { delivered: 1 }, 'delivered to the one City tab');
await sleep(50);
assert.deepEqual(navs(city1), [{ kind: 'navigate', type: 'navigate', floor: 'projekty/Pokus', conv: 'c1' }]);
assert.equal(navs(mob).length + navs(nch).length, 0, 'not to the phone and not to the notch');
city1.destroy(); await sleep(100); assert.equal(cityTabs(), 0);
assert.deepEqual((await nav({ floor: 'brain' })).json, { delivered: 0 }, 'no City tab → stored');
const city2 = await sse(); await sleep(50);
assert.deepEqual(navs(city2), [{ kind: 'navigate', type: 'navigate', floor: 'brain', conv: null }], 'the first City tab that connects gets it');
const city3 = await sse(); await sleep(50); assert.equal(navs(city3).length, 0, 'only once');
assert.equal((await nav({ floor: 'a', conv: 'b' })).json.delivered, 2, 'two City tabs');
city2.destroy(); city3.destroy(); await sleep(100);
await nav({ floor: 'late' }); skew = 31e3; const city4 = await sse(); await sleep(50); assert.equal(navs(city4).length, 0, 'a stored navigation expires after 30 s'); skew = 0; city4.destroy();

// ---------- removing a device ----------
await eq(request('POST', '/api/message', { headers: tok(token, s4), body: {} }), 200, 'still works before removal');
N.remove(deviceId); await sleep(100);
assert.equal(nch.isClosed(), true, 'the notch SSE stream ends when the device is removed');
await eq(request('GET', '/notch/api/me', { headers: tok(token) }), 401, 'a removed device');
await eq(request('POST', '/api/message', { headers: tok(token, s4), body: {} }), 401, 'a removed device on /api');
assert.throws(() => N.remove(deviceId), (e) => e.code === 404);
assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).devices, []);

// ---------- wrong codes block pairing like on the phone ----------
const second = N.pairingRequest();
const wrong2 = second.code === '000000' ? '111111' : '000000';
for (let i = 1; i < 5; i++) await eq(request('POST', '/notch/api/pair/confirm', { body: { code: wrong2, publicKey: raw } }), 400, 'wrong code ' + i);
await eq(request('POST', '/notch/api/pair/confirm', { body: { code: wrong2, publicKey: raw } }), 410, '5th wrong code cancels the pairing');
await eq(request('POST', '/notch/api/pair/confirm', { body: { code: second.code, publicKey: raw } }), 410, 'the cancelled code no longer works');
assert.throws(() => N.pairingRequest(), (e) => e.code === 429 && e.wait_s > 0, 'a new request is blocked');
skew = 61e3; assert.ok(N.pairingRequest().code, 'after the pause pairing works again');
const third = N.pairingRequest(); // a new request replaces the old code
const re = await eq(request('POST', '/notch/api/pair/confirm', { body: { code: third.code, name: '', publicKey: raw } }), 200, 'pairing again'); assert.equal(N.list()[0].name, 'Agentic Notch', 'default name');
skew = 0; assert.ok(re.json.token !== token, 'a new token');

for (const c of [mob, nch]) c.destroy();
server.close(); fs.rmSync(tmp, { recursive: true, force: true });
console.log('notch.test: ok');
process.exit(0);
