// tests/quick-replies.test.mjs – quick replies (quick_replies tool, 2026-12-01): normalizing the buttons on the server
// (agents.js normalizeQuickReplies) and when the app shows them (public/app/quick-replies.js). No Claude, no DOM, no dates.
process.env.AGENTIC_LANG = 'sk';
import assert from 'node:assert/strict';
import { normalizeQuickReplies } from '../server/agents.js';
import { openQuickReplies } from '../public/app/quick-replies.js';

// ---------- server: normalizing ----------
assert.deepEqual(normalizeQuickReplies([{ label: 'Pushnuté' }]), [{ label: 'Pushnuté', text: 'Pushnuté' }], 'text defaults to the label');
assert.deepEqual(normalizeQuickReplies([{ label: '  Vymazané  ', text: 'Súbor som vymazal.' }]), [{ label: 'Vymazané', text: 'Súbor som vymazal.' }], 'label trimmed, own text kept');
assert.deepEqual(normalizeQuickReplies([{ label: '' }, { label: '   ' }, { label: 'Ešte nie' }]), [{ label: 'Ešte nie', text: 'Ešte nie' }], 'empty labels are dropped');
assert.equal(normalizeQuickReplies([1, 2, 3, 4, 5].map((n) => ({ label: 'R' + n }))).length, 4, 'at most 4 buttons');
assert.ok(normalizeQuickReplies([{ label: 'x'.repeat(100) }])[0].label.length <= 40, 'long label is cut');
assert.deepEqual(normalizeQuickReplies(null), [], 'no list');

// ---------- app: when the buttons are shown ----------
const R = { type: 'replies', id: 'r1', replies: [{ label: 'Hotovo', text: 'Hotovo' }] };
const u = { type: 'user', text: 'Ahoj' }, a = { type: 'assistant', text: 'Pushni to, prosím.' };
const done = { id: 'k1', status: 'reply' };
assert.equal(openQuickReplies(done, [u, a, R]), R, 'last turn ended with replies');
assert.equal(openQuickReplies(done, [u, R, a]), R, 'replies before the final text of the same turn');
assert.equal(openQuickReplies(done, [u, a, { type: 'steps', steps: [] }, R, { type: 'usage' }]), R, 'other steps do not hide them');
assert.equal(openQuickReplies(done, [u, a, R, { type: 'user', text: 'Pushnuté' }]), null, 'gone after the next user message');
assert.equal(openQuickReplies(done, [u, a, R, { type: 'fromApp', text: 'hotovo' }]), null, 'gone after a message from the Claude app');
assert.equal(openQuickReplies({ ...done, status: 'running' }, [u, a, R]), null, 'not while the agent runs');
assert.equal(openQuickReplies({ ...done, status: 'pending' }, [u, a, R]), null, 'not while a card waits');
assert.equal(openQuickReplies({ ...done, parent: 'k0' }, [u, a, R]), null, 'not in a teammate thread');
assert.equal(openQuickReplies(done, [u, a]), null, 'no replies');
assert.equal(openQuickReplies(done, [u, a, { type: 'replies', id: 'r2', replies: [] }]), null, 'empty replies');
assert.equal(openQuickReplies(done, [u, { ...R, id: 'old' }, a, u, a, R]).id, 'r1', 'only the newest');
console.log('quick-replies: ok');
