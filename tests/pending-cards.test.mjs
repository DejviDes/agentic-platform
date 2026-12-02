// tests/pending-cards.test.mjs – cards survive a server restart (2026-12-01): pending-cards.js and decide / decideCard in agents.js
// for a card that waited before the restart (approval, hiring, memory, questions), double settling, expiry, one-time allow.
// No Claude: data/ and the floor folder are in a temporary folder, the message to the conversation goes to a fake (sendAfterCard).
process.env.AGENTIC_LANG = 'sk';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as pendingCards from '../server/pending-cards.js';
import { setAgents, decide, decideCard, cardType, saveAll, takeOnce, restartFromSettings, restartAvailable, runningTurns } from '../server/agents.js';

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'pending-cards-'));
const DATA = path.join(T, 'data'), FLOOR = path.join(T, 'floor');
fs.mkdirSync(path.join(DATA, 'messages'), { recursive: true }); fs.mkdirSync(FLOOR, { recursive: true });
const P = { id: 'projekty/test', n: 'Test', path: FLOOR, building: 'Projekty' };
const TS = new Date('2026-11-30T12:00:00').getTime(); // fixed time of the conversation (does not depend on today)

// ---------- pending-cards.js alone ----------
pendingCards.init({ file: path.join(T, 'alone.json') });
pendingCards.track('x1', { type: 'approve', conv: 'k', i: 0, floor: 'f', tool: 'Bash', enter: { command: 'ls' } });
pendingCards.track('x2', { type: 'deleg', conv: 'k', i: 1 }); // a type that makes no sense after a restart is not kept
assert.equal(pendingCards.get('x1').tool, 'Bash');
assert.equal(pendingCards.get('x2'), null);
pendingCards.init({ file: path.join(T, 'alone.json') }); // "restart": read again from the file
assert.deepEqual(pendingCards.get('x1').enter, { command: 'ls' });
assert.ok(pendingCards.untrack('x1') && !pendingCards.untrack('x1'));
assert.ok(pendingCards.expired({ when: Date.now() - 8 * 864e5 }) && !pendingCards.expired({ when: Date.now() - 864e5 }));

// ---------- state as the old server left it on exit ----------
const conv = { id: 'k1', sid: '00000000-0000-0000-0000-000000000001', floor: P.id, agent: 'lead', title: 'Test', parent: null, created: TS, changed: TS, status: 'pending', count: 6 };
const child = { id: 'k2', sid: null, floor: P.id, agent: 'pomocnik', title: 'Úloha', parent: 'k1', created: TS, changed: TS, status: 'pending', count: 1 };
fs.writeFileSync(path.join(DATA, 'conversations.json'), JSON.stringify({ conversations: [conv, child] }));
const msgs = [
  { i: 0, type: 'approve', id: 'p1', tool: 'Write', key: 'Write', what: 'Zapísať', where: 'a.txt', content: '+ ahoj' },
  { i: 1, type: 'hire', id: 'n1', candidates: [{ k: 'tester', name: 'Tester', emoji: '🧪', role: 'testy', reason: 'r', skills: [], prompt: 'Testuješ.', status: 'proposed', md: '---\nname: tester\ndescription: testy\n---\nTestuješ.\n' }, { k: 'druhy', name: 'Druhý', emoji: '👤', role: 'x', reason: 'r', skills: [], prompt: 'x', status: 'proposed', md: '---\nname: druhy\ndescription: x\n---\nx\n' }] },
  { i: 2, type: 'memory', id: 'm1', text: 'Testy bez dnešného dátumu.', target: 'rule', path: 'CLAUDE.md', status: 'proposed' },
  { i: 3, type: 'questions', id: 'q1', questions: [{ question: 'Ktorá farba?', headline: 'Farba', more: false, options: [{ t: 'modrá', p: '' }] }], status: 'proposed' },
  { i: 4, type: 'approve', id: 'p2', tool: 'Bash', key: 'Bash:ls', what: 'Spustiť', where: 'ls', content: '$ ls' },
  { i: 5, type: 'approve', id: 'p3', tool: 'Bash', key: 'Bash:ls', what: 'Spustiť', where: 'ls', content: '$ ls' },
];
fs.writeFileSync(path.join(DATA, 'messages', 'k1.json'), JSON.stringify(msgs));
fs.writeFileSync(path.join(DATA, 'messages', 'k2.json'), JSON.stringify([{ i: 0, type: 'approve', id: 'p4', tool: 'Edit', key: 'Edit', what: 'Upraviť', where: 'b.txt', content: '- a\n+ b' }]));
const now = Date.now();
fs.writeFileSync(path.join(DATA, 'pending-cards.json'), JSON.stringify({
  p1: { type: 'approve', conv: 'k1', i: 0, floor: P.id, tool: 'Write', enter: { file_path: path.join(FLOOR, 'a.txt'), content: 'ahoj' }, key: 'Write', when: now },
  n1: { type: 'hire', conv: 'k1', i: 1, floor: P.id, when: now },
  m1: { type: 'memory', conv: 'k1', i: 2, floor: P.id, target: 'rule', when: now },
  q1: { type: 'questions', conv: 'k1', i: 3, floor: P.id, when: now },
  p2: { type: 'approve', conv: 'k1', i: 4, floor: P.id, tool: 'Bash', enter: { command: 'ls' }, key: 'Bash:ls', when: now - 8 * 864e5 }, // expired
  p3: { type: 'approve', conv: 'k1', i: 5, floor: P.id, tool: 'Bash', enter: { command: 'ls' }, key: 'Bash:ls', when: now },
  p4: { type: 'approve', conv: 'k2', i: 0, floor: P.id, tool: 'Edit', enter: { file_path: path.join(FLOOR, 'b.txt'), old_string: 'a', new_string: 'b' }, key: 'Edit', when: now },
}));

const sent = [];
setAgents({ withoutModels: true, data: DATA, findFloor: (id) => (id === P.id ? P : null), emit: () => {}, limits: () => {}, sendAfterCard: async (o) => { sent.push(o); return { ok: true }; } });
const msg = (kid, i) => JSON.parse(fs.readFileSync(path.join(DATA, 'messages', kid + '.json'), 'utf8'))[i];

// Face ID on the phone also for a card from before the restart (cardType from the record)
assert.equal(cardType('n1'), 'hire'); assert.equal(cardType('m1'), 'memory'); assert.equal(cardType('nic'), undefined);

// tool approval: allowed → message to the conversation, the second click (e.g. from the phone) finds nothing
assert.equal(decide('p1', 'allow'), true);
assert.equal(decide('p1', 'allow'), false);
assert.equal(sent.length, 1); assert.equal(sent[0].id, 'k1'); assert.equal(sent[0].when, 'next');
assert.match(sent[0].text, /schválil Write a\.txt/); assert.match(sent[0].text, /Zopakuj/);
assert.equal(pendingCards.get('p1'), null);
// the repeated call is allowed exactly once (same input, key order and empty fields do not matter), another input is not
assert.equal(takeOnce(P.id, 'Write', { file_path: path.join(FLOOR, 'a.txt'), content: 'iné' }), false);
assert.equal(takeOnce(P.id, 'Write', { content: 'ahoj', file_path: path.join(FLOOR, 'a.txt'), extra: undefined }), true);
assert.equal(takeOnce(P.id, 'Write', { content: 'ahoj', file_path: path.join(FLOOR, 'a.txt') }), false);

// rejection: only marks the card, no new turn
assert.equal(decide('p3', 'reject'), true);
assert.equal(sent.length, 1);

// expired card
const ex = decide('p2', 'allow'); assert.match(ex.error, /7 dní/); assert.equal(sent.length, 1);
assert.equal(decide('p2', 'allow'), false);

// card of a nested employee thread: the message goes to its lead (k2 has no session)
assert.equal(decide('p4', 'allow'), true); assert.equal(sent.at(-1).id, 'k1');

// hiring: one by one, the message only after the last candidate, the agent file is written
assert.deepEqual(decideCard('n1', { who: 'tester', yes: true }), { ok: true });
assert.equal(sent.length, 2);
assert.ok(fs.existsSync(path.join(FLOOR, '.claude', 'agents', 'tester.md')));
assert.deepEqual(decideCard('n1', { who: 'tester', yes: true }), { ok: true }); // already accepted: nothing happens again
assert.deepEqual(decideCard('n1', { who: 'druhy', yes: false }), { ok: true });
assert.equal(sent.length, 3); assert.match(sent[2].text, /Tester/); assert.match(sent[2].text, /Neprijal: Druhý/);
assert.ok(decideCard('n1', { who: '*', yes: true }).error); // settled
assert.ok(!fs.existsSync(path.join(FLOOR, '.claude', 'agents', 'druhy.md')));

// memory: written by the server, then a short message
assert.deepEqual(decideCard('m1', { yes: true }), { ok: true });
assert.match(fs.readFileSync(path.join(FLOOR, 'CLAUDE.md'), 'utf8'), /Testy bez dnešného dátumu/);
assert.equal(sent.length, 4); assert.match(sent[3].text, /Nezapisuj ho znova/);
assert.ok(decideCard('m1', { yes: true }).error);

// questions: answers as a message
assert.deepEqual(decideCard('q1', { yes: true, answers: ['modrá'] }), { ok: true });
assert.equal(sent.length, 5); assert.match(sent[4].text, /Ktorá farba\? → modrá/);

// Restart button in Settings: without launchd and without the server's exit function it never restarts, nothing runs
assert.equal(restartAvailable(), false); assert.equal(runningTurns(), 0);
assert.match((await restartFromSettings()).error, /launchd/);

saveAll(); // the history is saved as settled
assert.equal(msg('k1', 0).resolved, 'povolené'); assert.equal(msg('k1', 5).resolved, 'zamietnuté'); assert.match(msg('k1', 4).resolved, /neplatné/);
assert.equal(msg('k1', 1).done, true); assert.equal(msg('k1', 2).status, 'yes'); assert.deepEqual(msg('k1', 3).answers, ['modrá']);
assert.equal(pendingCards.all().length, 0, 'all records settled');

fs.rmSync(T, { recursive: true, force: true });
console.log('pending-cards: OK');
process.exit(0);
