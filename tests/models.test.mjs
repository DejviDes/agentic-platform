// tests/models.test.mjs – model list from the Agent SDK (models.js, 2026-12-01): parsing supportedModels(), the newest of a family,
// moving an old id (claude-fable-5-1) to the newest, cache data/models.json by CLI version. No Claude (the SDK answer is a fixed sample), temp dir.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MODELS, FALLBACK, fromSdk, setModels, latestModel, normalizeModel, family, initModels } from '../server/models.js';

// fallback: Fable 5.2, never 5.1
assert.ok(FALLBACK.some((m) => m.id === 'claude-fable-5-2') && !FALLBACK.some((m) => m.id === 'claude-fable-5-1'));
assert.equal(latestModel('fable'), 'claude-fable-5-2');

// sample of supportedModels() as CLI 2.1.332 returned it (2026-12-01)
const SDK = [
  { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)' },
  { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5' },
  { value: 'fable', resolvedModel: 'claude-fable-5-2', displayName: 'Fable 5.2' },
  { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5' },
  { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5' },
  { value: 'claude-fable-5-1', resolvedModel: 'claude-fable-5-1', displayName: 'Fable 5.1' },
  { value: 'claude-haiku-4-5-20251001', resolvedModel: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5' },
  { value: 'claude-opus-4-8', resolvedModel: 'claude-opus-4-8', displayName: 'Opus 4.8' },
];
assert.deepEqual(fromSdk(SDK), [
  { id: 'claude-opus-5-5', name: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5' },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5' }, { id: 'claude-fable-5-2', name: 'Fable 5.2' },
]);
// without an alias row: the newest explicit id of the family (version, not order; the date suffix is not a version)
assert.deepEqual(fromSdk([{ value: 'claude-fable-5-3', displayName: 'Fable 5.3' }, { value: 'claude-fable-6', displayName: 'Fable 6' }, { value: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5' }, { value: 'claude-haiku-4-6' }]),
  [{ id: 'claude-haiku-4-6', name: 'Haiku 4.6' }, { id: 'claude-fable-6', name: 'Fable 6' }]);
assert.equal(family('claude-sonnet-5-5'), 'sonnet'); assert.equal(family('sonnet'), 'sonnet'); assert.equal(family('gpt-4'), null);

// a new Fable in the list: the old id of a conversation moves to it, an unknown model is not let through
assert.ok(setModels([{ id: 'claude-opus-5-5', name: 'Opus 5.5' }, { id: 'claude-fable-5-3', name: 'Fable 5.3' }]));
assert.equal(MODELS.length, 4, 'missing families stay from the fallback');
assert.deepEqual(MODELS.map((m) => m.id), ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-3']);
assert.equal(normalizeModel('claude-fable-5-1'), 'claude-fable-5-3');
assert.equal(normalizeModel('claude-fable-5-3'), 'claude-fable-5-3');
assert.equal(normalizeModel('claude-haiku-4-5-20251001'), 'claude-haiku-5-5');
assert.equal(normalizeModel('gpt-4o'), null); assert.equal(normalizeModel(''), null); assert.equal(normalizeModel({}), null);
assert.equal(setModels([{ id: 'rm -rf', name: 'x' }]), false, 'invalid list is ignored');

// cache data/models.json: same CLI version and fresh = no SDK call; another version = SDK; SDK error = previous list stays
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'models-'));
const NOW = new Date('2026-12-01T12:00:00').getTime();
let calls = 0;
const discover = async () => { calls++; return SDK; };
let r = await initModels({ data: T, cliVersion: '2.1.332', discover, now: NOW });
assert.equal(r.source, 'sdk'); assert.equal(calls, 1);
assert.equal(JSON.parse(fs.readFileSync(path.join(T, 'models.json'), 'utf8')).cliVersion, '2.1.332');
r = await initModels({ data: T, cliVersion: '2.1.332', discover, now: NOW + 3600e3 });
assert.equal(r.source, 'cache'); assert.equal(calls, 1);
r = await initModels({ data: T, cliVersion: '2.1.340', discover, now: NOW + 3600e3 });
assert.equal(r.source, 'sdk'); assert.equal(calls, 2);
r = await initModels({ data: T, cliVersion: '2.1.340', discover, now: NOW + 2 * 864e5 }); // a day old
assert.equal(calls, 3);
r = await initModels({ data: T, cliVersion: '2.1.999', discover: async () => { throw new Error('offline'); }, now: NOW });
assert.equal(r.error, 'offline'); assert.equal(latestModel('fable'), 'claude-fable-5-2', 'the cached list stays');

fs.rmSync(T, { recursive: true, force: true });
console.log('models: OK');
