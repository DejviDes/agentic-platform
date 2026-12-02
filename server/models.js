// Models offered in the chat (2026-12-01). The list used to be hard-coded in agents.js (with Fable 5.1 after 5.2 was out).
// At start the server reads data/models.json and, when the CLI version changed or the record is older than a day, asks the Agent SDK
// (query().supportedModels() over a silent input: no message to the model, no tokens, ~0.2 s). The SDK returns aliases (opus, sonnet,
// haiku, fable) with resolvedModel = the current id of each family; older explicit ids are not offered. FALLBACK is used until then
// and when the SDK fails. A stored or configured id that is no longer in the list (claude-fable-5-1) moves to the newest of its family (normalizeModel).
import fs from 'node:fs';
import path from 'node:path';

export const FAMILIES = ['opus', 'sonnet', 'haiku', 'fable']; // order in the menu
export const FALLBACK = [
  { id: 'claude-opus-5-5', name: 'Opus 5.5' },
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5' },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5' },
  { id: 'claude-fable-5-2', name: 'Fable 5.2' },
];
export const MODELS = FALLBACK.map((m) => ({ ...m })); // the same array is shared by all importers, setModels replaces its content in place
const DAY = 864e5;
let FILE = null, SOURCE = 'fallback';

export const family = (id) => { const s = String(id || '').toLowerCase(); return FAMILIES.find((f) => s === f || new RegExp(`(?:^|-)${f}(?:-|$)`).test(s)) || null; };
// version numbers from the id: claude-fable-5-2 → [5, 2], claude-haiku-4-5-20251001 → [4, 5] (the date suffix is ignored), claude-opus-5 → [5]
const version = (id) => String(id || '').replace(/\[.*\]$/, '').split('-').filter((x) => /^\d{1,3}$/.test(x)).map(Number);
const newer = (a, b) => { const x = version(a), y = version(b); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
const nameFromId = (id) => { const f = family(id), v = version(id); return f ? f[0].toUpperCase() + f.slice(1) + (v.length ? ' ' + v.join('.') : '') : id; };

// SDK ModelInfo[] → [{ id, name }]: per family the alias row (value 'opus' → resolvedModel), otherwise the newest explicit id of that family
export function fromSdk(list) {
  const rows = (Array.isArray(list) ? list : []).filter((m) => m && typeof m.value === 'string');
  const out = [];
  for (const f of FAMILIES) {
    const alias = rows.find((m) => m.value === f && /^claude-[\w.-]+$/.test(m.resolvedModel || ''));
    let id = alias?.resolvedModel, name = alias?.displayName;
    if (!id) {
      const ids = rows.map((m) => m.resolvedModel || m.value).filter((x) => /^claude-[\w.-]+$/.test(x) && family(x) === f);
      id = ids.reduce((a, b) => (!a || newer(b, a) ? b : a), null);
      name = rows.find((m) => (m.resolvedModel || m.value) === id)?.displayName;
    }
    if (id) out.push({ id, name: name && name.length <= 40 && !/default/i.test(name) ? name : nameFromId(id) });
  }
  return out;
}
export function setModels(list, source = 'sdk') {
  const ok = (Array.isArray(list) ? list : []).filter((m) => m && /^claude-[\w.-]+$/.test(m.id) && family(m.id)).map((m) => ({ id: m.id, name: String(m.name || nameFromId(m.id)) }));
  if (!ok.length) return false;
  for (const f of FAMILIES) if (!ok.some((m) => family(m.id) === f)) { const z = FALLBACK.find((m) => family(m.id) === f); if (z) ok.push({ ...z }); } // a family the SDK did not return stays from the fallback
  ok.sort((a, b) => FAMILIES.indexOf(family(a.id)) - FAMILIES.indexOf(family(b.id)));
  MODELS.splice(0, MODELS.length, ...ok); SOURCE = source;
  return true;
}
export const modelsSource = () => SOURCE;
// the newest model of a family from the current list ('haiku' → 'claude-haiku-5-5'), null when the family is unknown
export function latestModel(f) {
  const l = MODELS.filter((m) => family(m.id) === f);
  return l.reduce((a, b) => (!a || newer(b.id, a) ? b.id : a), null);
}
// id from the browser, a conversation or world.json → an id from the list, the newest of its family, or null (nothing else gets to the CLI)
export function normalizeModel(id) {
  if (typeof id !== 'string' || !id) return null;
  if (MODELS.some((m) => m.id === id)) return id;
  const f = family(id);
  return f ? latestModel(f) : null;
}

// start: cached list right away, the SDK in the background when the CLI version changed or the record is a day old
export async function initModels({ data, cliVersion = '', discover, now = Date.now() } = {}) {
  FILE = data ? path.join(data, 'models.json') : null;
  let z = null;
  try { z = FILE ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : null; } catch {}
  if (z?.models) setModels(z.models, 'cache');
  if (z?.models && z.cliVersion === cliVersion && now - (z.when || 0) < DAY) return { source: 'cache', models: MODELS };
  if (!discover) return { source: SOURCE, models: MODELS };
  try {
    const list = fromSdk(await discover());
    if (!setModels(list, 'sdk')) throw new Error('SDK returned no models');
    if (FILE) { const tmp = FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ cliVersion, when: now, models: MODELS }, null, 1)); fs.renameSync(tmp, FILE); }
    return { source: 'sdk', models: MODELS };
  } catch (e) {
    console.warn('models:', e.message);
    return { source: SOURCE, models: MODELS, error: e.message };
  }
}
