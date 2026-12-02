// demo-chat.js – demo variant of a chat conversation (2026-11-30, Workroom promo video). Only SOURCE.mode === 'demo', without a server; real mode never gets here.
// The router's Send in the demo (router.js) creates a scripted conversation in CONV_STORE: your message, the agent's reply written by characters, steps,
// a plan, a "Write file" approval card with the exact change and a teammate proposal. conversations.js draws it like a real conversation, Allow and Hire
// continue the script (demoChatAction). The Workroom list shows it among the demo tasks (workroom.js convs). The script starts when the conversation is
// first opened, so nothing runs on its own in the calm demo. Cost: nothing in the render loop, a few timers while the script plays.
import { WORLD, route, newAgent, agentFromServer, emit, change } from './world.js';
import { BUILDINGS, WORDS } from './demo-data.js';
import { SOURCE } from './source.js';
import { CONV_STORE, projectConv } from './api.js';
import { t as tr } from './i18n.js';
import { setFloorRuns } from './workflows.js';

const DC = { seq: 0, n: null, timers: [] }; // n = the floor whose panel shows the demo chat (panel.js), null = the normal demo panel
const isDemo = () => SOURCE.mode === 'demo';
const signal = () => { CONV_STORE.ver++; if (isTeams()) teamsFigures(); CONV_STORE.listen.forEach((f) => f('change', {})); };
const later = (ms, f) => DC.timers.push(setTimeout(f, ms));
const hm = () => new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

// ---------- router proposal (demo): the best floor by keywords (route in world.js) and up to 2 alternatives ----------
export function demoProposal(text) {
  if (!isDemo()) return null;
  const r = route(text, null), t = text.toLowerCase(), b = BUILDINGS.find((x) => x.floors.some((p) => p.n === r.n));
  const score = (n) => [n.toLowerCase(), ...(WORDS[n] || [])].filter((w) => t.includes(w)).length;
  const others = [...WORLD.floors.keys()].filter((n) => n !== r.n).sort((x, y) => score(y) - score(x));
  const near = (b?.floors || []).map((p) => p.n).filter((n) => n !== r.n && WORLD.floors.has(n));
  const alt = [...new Set([...others.filter((n) => score(n) > 0), ...near])].slice(0, 2);
  return { floor: r.n, agent: 'lead', reason: r.reason.length ? tr('app.router.by_words', { words: r.reason.slice(0, 3).map((d) => `„${d}…“`).join(', ') }) : '', alternatives: alt.map((n) => ({ floor: n, agent: 'lead' })) };
}

// demo agents have no slug: the chat code finds teammates by k, so they get their name (dispatch.js agentKey gives the same)
const teamKeys = (P) => P.agents.forEach((a) => { a.k ??= a.lead ? 'lead' : a.name; });

// ---------- a new demo conversation (router Send): appears in the Workroom list as running ----------
export function demoChatCreate({ n, agent = 'lead', text }) {
  const P = WORLD.floors.get(n); if (!isDemo() || !P) return null;
  P.def.id ??= n; // the chat code works with def.id (floorCount in api.js maps a demo name back to itself)
  if (!CONV_STORE.floors.get(n)?.loaded) CONV_STORE.floors.set(n, { team: [], old: [], path: '~/' + n, subfolders: [], when: Date.now(), loaded: true });
  const id = 'dchat-' + ++DC.seq, now = Date.now();
  const script = isTeams() && /interview/i.test(text) ? 'interview' : isTeams() && agent !== 'lead' ? 'mate' : /pricing page/i.test(text) ? 'launch' : /dark mode/i.test(text) ? 'darkmode' : 'thesis';
  teamKeys(P);
  CONV_STORE.conv.set(id, { id, demoChat: true, script, floor: n, agent, title: tr(TITLES[script]), status: 'running', start: now, changed: now, created: now, context: 0.08 });
  CONV_STORE.messages.set(id, [{ type: 'user', i: 0, text, time: hm() }]);
  signal();
  return CONV_STORE.conv.get(id);
}
const TITLES = { launch: 'app.demochat.l_title', darkmode: 'app.demochat.dm_title', thesis: 'app.demochat.title', mate: 'app.demochat.c_title_mate', interview: 'app.demochat.c_title_iv' };
export const isDemoChat = (id) => !!CONV_STORE.conv.get(id)?.demoChat;
export const demoChatOn = (n) => isDemo() && ((DC.n != null && DC.n === n) || (isTeams() && teamsFloor(n)));
export const demoChatOff = () => { DC.n = null; };
// opened from the Workroom list (workroom.js openConvPr): the floor panel shows the chat, the script starts on the first opening
export function demoChatOpened(id) {
  const k = CONV_STORE.conv.get(id); if (!k?.demoChat) return;
  DC.n = k.floor;
  if (!k.played) { k.played = true; play(k); }
}

// ---------- the scripts ----------
// thesis = the Workroom video (summary, glossary, teammate), darkmode = a short task in the busy video, test and notes = waiting conversations of the busy demo
const msgs = (k) => CONV_STORE.messages.get(k.id);
const push = (k, m) => { const s = msgs(k); s.push({ ...m, i: s.length }); k.changed = Date.now(); signal(); return s.at(-1); };
function write(k, text, ms, done) { // the reply appears by words (like a streamed answer), an unclosed ** is closed while streaming
  const m = push(k, { type: 'assistant', text: '', writing: true }), words = text.split(' '), step = ms / words.length;
  words.forEach((_, j) => later(step * (j + 1), () => { m.text = words.slice(0, j + 1).join(' '); if ((m.text.match(/\*\*/g) || []).length % 2) m.text += '**'; if (j === words.length - 1) { m.writing = false; done?.(); } signal(); }));
}
function steps(k, list, gap, done) { // steps appear one by one, then the row is done
  const st = push(k, { type: 'steps', running: true, steps: [list[0]] });
  list.slice(1).forEach((x, j) => later(gap * (j + 1), () => { st.steps.push(x); signal(); }));
  later(gap * list.length, () => { st.running = false; signal(); done?.(); });
  return st;
}
const todo = (k, key, n, doing) => { k.todo = push(k, { type: 'todo', title: tr('app.demochat.plan'), items: Array.from({ length: n }, (_, j) => ({ t: tr(`app.demochat.${key}${j + 1}`), s: j < doing ? 'done' : j === doing ? 'doing' : 'todo' })) }); };
const ask = (k, what, where, content) => { k.status = 'pending'; push(k, { type: 'approve', id: k.id + '-perm', tool: 'Write', key: 'Write', what, where, content }); };
const finish = (k, text) => write(k, text, 1400, () => { if (k.todo) k.todo.items.forEach((p) => { p.s = 'done'; }); k.status = 'done'; k.changed = Date.now(); signal(); });
function play(k) {
  if (k.script === 'mate') { // City & Teams: a teammate answers directly (Tester on Website)
    write(k, tr('app.demochat.c_m_reply1'), 800);
    later(1000, () => steps(k, [{ n: 'Read', d: 'tests/checkout.spec.ts' }, { n: 'Bash', d: 'npx playwright test checkout', result: tr('app.demochat.c_m_result') }], 900, () => later(200, () => finish(k, tr('app.demochat.c_m_reply2')))));
    return;
  }
  if (k.script === 'interview') { // City & Teams: the lead of an empty floor maps the folder, asks two questions, then proposes a team
    write(k, tr('app.demochat.c_i1'), 900);
    later(1000, () => steps(k, [{ n: 'Glob', d: '**/*' }, { n: 'Read', d: 'README.md' }, { n: 'Read', d: 'case-studies/' }], 450));
    later(2500, () => write(k, tr('app.demochat.c_i2'), 1000, () => later(250, () => { k.status = 'reply';
      const o = (j, x, p) => ({ t: tr(`app.demochat.c_q${j}${x}`), p: p ? tr(`app.demochat.c_q${j}${x}p`) : '' }), q = (j, options, more) => ({ headline: tr(`app.demochat.c_q${j}h`), question: tr(`app.demochat.c_q${j}`), more, options });
      push(k, { type: 'questions', id: k.id + '-q', status: 'proposed', questions: [q(1, [o(1, 'a', 1), o(1, 'b', 1)], false), q(2, [o(2, 'a'), o(2, 'b'), o(2, 'c')], true)] }); })));
    return;
  }
  if (k.script === 'launch') { // the lead splits the work: one card for three teammates, one click starts them all (demoChatAction d.ds)
    write(k, tr('app.demochat.l_reply1'), 900);
    later(1300, () => { k.status = 'pending'; push(k, { type: 'delegGroup', id: k.id + '-ds', status: 'proposed', model: 'sonnet', effort: 'medium', proposalModel: 'sonnet', estimate: { p: 2.4 },
      tasks: [1, 2, 3].map((j) => ({ who: ['Frontend', 'Tester', 'Documentation'][j - 1], title: tr(`app.demochat.l_t${j}`), assignment: tr(`app.demochat.l_a${j}`) })) }); });
    return;
  }
  if (k.script === 'darkmode') {
    write(k, tr('app.demochat.dm_reply1'), 1200);
    later(1500, () => steps(k, [{ n: 'Read', d: 'src/pages/Settings.tsx' }, { n: 'Read', d: 'src/styles/theme.css' }, { n: 'Grep', d: '"--bg" in src/' }], 600));
    later(3600, () => todo(k, 'dm_p', 3, 1));
    later(4400, () => write(k, tr('app.demochat.dm_reply2'), 1300));
    later(6400, () => ask(k, tr('app.demochat.edit_file'), 'src/pages/Settings.tsx', tr('app.demochat.dm_diff')));
    return;
  }
  if (k.script !== 'thesis') return; // the seeded conversations already have their history
  write(k, tr('app.demochat.reply1'), 1300);
  later(1700, () => steps(k, [{ n: 'Read', d: 'Thesis/chapter-2.md' }, { n: 'Read', d: 'Thesis/glossary.md' }, { n: 'Grep', d: tr('app.demochat.grep') }], 650));
  later(3900, () => todo(k, 'p', 3, 1));
  later(4800, () => write(k, tr('app.demochat.reply2'), 1500));
  later(7000, () => { k.context = 0.14; ask(k, tr('app.demochat.write_file'), 'Thesis/glossary.md', tr('app.demochat.diff')); });
}
function afterAllow(k) {
  k.status = 'running';
  if (k.script === 'test') {
    steps(k, [{ n: 'Bash', d: 'npm test -- login', result: tr('app.demochat.t_result') }], 1600, () => later(300, () => finish(k, tr('app.demochat.t_reply2'))));
    return;
  }
  if (k.script === 'notes') { steps(k, [{ n: 'Write', d: 'Thesis/notes/meeting-11-30.md' }], 700, () => { k.status = 'done'; k.changed = Date.now(); signal(); }); return; }
  if (k.script === 'darkmode') { steps(k, [{ n: 'Edit', d: 'src/pages/Settings.tsx' }], 800, () => later(300, () => finish(k, tr('app.demochat.dm_reply3')))); return; }
  steps(k, [{ n: 'Write', d: 'Thesis/glossary.md' }], 900, () => { k.todo.items.forEach((p, j) => { p.s = j < 2 ? 'done' : 'doing'; }); signal(); });
  later(1500, () => write(k, tr('app.demochat.reply3'), 1400, () => later(400, () => {
    k.status = 'reply';
    push(k, { type: 'hire', id: k.id + '-hire', candidates: [{ k: 'glossary-keeper', name: tr('app.demochat.hire_name'), role: tr('app.demochat.hire_role'), reason: tr('app.demochat.hire_reason'), status: 'proposed' }] });
  })));
}
function afterHire(k) {
  k.status = 'running';
  later(700, () => { k.todo?.items.forEach((p) => { p.s = 'done'; }); signal(); });
  later(1200, () => write(k, tr(k.script === 'report' ? 'app.demochat.r_reply2' : k.script === 'interview' ? 'app.demochat.c_i4' : 'app.demochat.reply4'), 1500, () => { k.status = 'done'; k.context = 0.21; k.changed = Date.now(); signal(); }));
}
// clicks on the demo cards (conversations.js action): Allow / Always / Reject on the approval, Hire / No on the teammate
export function demoChatAction(d, convId) {
  const k = CONV_STORE.conv.get(convId); if (!k?.demoChat) return false;
  if (d.sch) {
    const s = msgs(k).find((m) => m.id === d.sch); if (!s || s.resolved) return true;
    if (d.r === 'reason') return true;
    s.resolved = d.r === 'reject' ? tr('app.demochat.rejected') : 'povolené'; signal(); // "povolené" = the server's resolved text: the card folds into the step row
    if (d.r === 'reject') { k.status = 'done'; signal(); } else afterAllow(k);
    return true;
  }
  if (d.ds) { // bulk delegation: Start all = a thread per teammate, they finish one after another, then the lead sums up
    const s = msgs(k).find((m) => m.id === d.ds); if (!s || s.status !== 'proposed') return true;
    if (d.r !== 'yes') { s.status = d.r === 'self' ? 'self' : 'no'; k.status = 'done'; signal(); return true; }
    s.status = 'yes'; k.status = 'running';
    const kids = s.tasks.map((u) => { const c = conv({ floor: k.floor, agent: u.who, parent: k.id, title: u.title, status: 'running', msgs: [{ type: 'user', text: u.assignment, fromLead: true }] }); push(k, { type: 'delegate', who: u.who, title: u.title, thread: c?.id, status: 'running' }); return c; });
    kids.forEach((c, j) => later(3500 + j * 2600, () => { if (c) { c.status = 'done'; c.changed = Date.now(); } signal(); if (j === kids.length - 1) later(500, () => finish(k, tr('app.demochat.l_reply2'))); }));
    return true;
  }
  if (d.nab) {
    const s = msgs(k).find((m) => m.id === d.nab); if (!s) return true;
    for (const c of s.candidates) if (c.status === 'proposed' && (d.k === '*' || d.k === c.k)) c.status = d.r === '1' ? 'accepted' : 'no';
    if (k.script === 'interview') joinTeam(k.floor, s.candidates.filter((c) => c.status === 'accepted'));
    signal(); afterHire(k);
    return true;
  }
  return false;
}
// Allow / Reject directly in the Workroom row (workroom.js): z = the approval id of a demo conversation
export function demoChatDecide(z, allow) {
  const k = [...CONV_STORE.conv.values()].find((x) => x.demoChat && msgs(x)?.some((m) => m.id === z));
  return k ? demoChatAction({ sch: z, r: allow ? 'allow' : 'reject' }, k.id) : false;
}

// ---------- busy demo (?demo&calm&busy, 2026-11-30, second Workroom video): several sessions, a workflow run, more approvals ----------
// Instead of the simulated tasks the Workroom list shows seeded conversations: 3 waiting (a command, a file, a teammate), 6 running (the row shows
// the current step, it moves on every few seconds without reordering the list), 3 done today, and a running workflow on the Thesis floor.
export const isBusy = () => isDemo() && new URLSearchParams(location.search).has('busy');
const B = { seeded: false };
function conv(o) {
  const P = WORLD.floors.get(o.floor); if (!P) return null;
  P.def.id ??= o.floor; teamKeys(P);
  if (!CONV_STORE.floors.get(o.floor)?.loaded) CONV_STORE.floors.set(o.floor, { team: [], old: [], path: '~/' + o.floor, subfolders: [], when: Date.now(), loaded: true });
  const id = 'dchat-' + ++DC.seq, now = Date.now(), k = { id, demoChat: true, played: true, agent: 'lead', context: 0.1, ...o, start: now - (o.ago || 0) * 6e4, changed: now - (o.ago || 0) * 6e4, created: now - (o.ago || 0) * 6e4 };
  CONV_STORE.conv.set(id, k);
  CONV_STORE.messages.set(id, (o.msgs || []).map((m, i) => ({ ...m, i })));
  return k;
}
export function demoBusySeed() {
  if (!isBusy() || B.seeded) return; B.seeded = true;
  const u = (text) => ({ type: 'user', text, time: hm() }), a = (text) => ({ type: 'assistant', text });
  // waiting for you
  conv({ floor: 'Website', agent: 'Tester', script: 'test', title: tr('app.demochat.t_title'), status: 'pending', ago: 2, msgs: [u(tr('app.demochat.t_user')), a(tr('app.demochat.t_reply1')),
    { type: 'steps', steps: [{ n: 'Read', d: 'tests/login.spec.ts' }, { n: 'Read', d: 'src/auth/session.ts' }, { n: 'Edit', d: 'tests/login.spec.ts' }] },
    { type: 'approve', id: 'busy-test-perm', tool: 'Bash', key: 'Bash', what: tr('app.demochat.run_command'), where: 'Website', content: '$ npm test -- login' }] });
  conv({ floor: 'Thesis', agent: 'Notes', script: 'notes', title: tr('app.demochat.n_title'), status: 'pending', ago: 4, msgs: [u(tr('app.demochat.n_user')), a(tr('app.demochat.n_reply1')),
    { type: 'approve', id: 'busy-notes-perm', tool: 'Write', key: 'Write', what: tr('app.demochat.write_file'), where: 'Thesis/notes/meeting-11-30.md', content: tr('app.demochat.n_diff') }] });
  conv({ floor: 'E-shop', script: 'report', title: tr('app.demochat.r_title'), status: 'reply', ago: 9, msgs: [u(tr('app.demochat.r_user')), a(tr('app.demochat.r_reply1')),
    { type: 'hire', id: 'busy-hire', candidates: [{ k: 'stock-watcher', name: tr('app.demochat.r_hire_name'), role: tr('app.demochat.r_hire_role'), reason: tr('app.demochat.r_hire_reason'), status: 'proposed' }] }] });
  // running: the row shows "◐ h/n · step" (workroom.js row), the step moves on every few seconds
  const RUN = [
    ['Mobile app', 'Developer', 'b1', 3, ['Edit CheckoutView.tsx', 'Edit CartStore.ts', 'Run npm run lint', 'Write CheckoutView.test.tsx'], 14],
    ['Blog', 'Editor', 'b2', 2, ['Read notes/ideas.md', 'Write outline.md', 'Edit outline.md'], 11],
    ['Databases', 'Notes', 'b3', 1, ['Read lecture-9.pdf', 'Write week-9.md', 'Edit index.md'], 23],
    ['Website', 'Frontend', 'b4', 2, ['Read rate-limit.ts', 'Edit api/limits.ts', 'Run npm run build'], 7],
    ['Thesis', 'Research', 'b5', 1, ['Search “mixed methods”', 'Read 4 sources', 'Write sources.md'], 18],
    ['Algorithms', 'Tests', 'b6', 2, ['Write tests for heap.py', 'Run pytest', 'Edit heap.py'], 5],
  ];
  RUN.forEach(([floor, agent, key, h, list, ago], j) => {
    const k = conv({ floor, agent, title: tr(`app.demochat.${key}`), status: 'running', ago, msgs: [u(tr(`app.demochat.${key}`)), { type: 'steps', running: true, steps: [{ n: list[0].split(' ')[0], d: list[0].split(' ').slice(1).join(' ') }] }] });
    if (!k) return;
    k.plan = { n: list.length + h, h: h, step: list[0] };
    const next = (i) => later(6500 + j * 1300, () => { if (k.status !== 'running') return; k.plan.h = Math.min(k.plan.n - 1, k.plan.h + 1); k.plan.step = list[i % list.length]; signal(); next(i + 1); });
    next(1);
  });
  // done today
  conv({ floor: 'Website', agent: 'Frontend', title: tr('app.demochat.d1'), status: 'done', ago: 31, msgs: [u(tr('app.demochat.d1')), a(tr('app.demochat.d1_reply')),
    { type: 'replies', id: 'busy-replies', replies: [{ label: tr('app.demochat.d1_r1'), text: tr('app.demochat.d1_r1t') }, { label: tr('app.demochat.d1_r2'), text: tr('app.demochat.d1_r2') }] }] }); // quick replies (2026-12-01)
  conv({ floor: 'Algorithms', agent: 'Explainer', title: tr('app.demochat.d2'), status: 'done', ago: 52, msgs: [u(tr('app.demochat.d2'))] });
  conv({ floor: 'English', title: tr('app.demochat.d3'), status: 'done', ago: 75, msgs: [u(tr('app.demochat.d3'))] });
  signal();
  workflow();
}
// a running workflow on the Thesis floor: phases Read · Review · Fix · Summary, agents start and finish on a fixed timeline (seconds from the seed)
function workflow() {
  const t0 = Date.now(), ag = [];
  for (let c = 1; c <= 6; c++) ag.push({ label: `reader ch${c}`, phase: 'Read', s: -60 + c * 4, e: -30 + c * 3 });
  for (let c = 1; c <= 6; c++) ag.push({ label: `reviewer ch${c}`, phase: 'Review', s: -18 + c * 6, e: 14 + c * 8 });
  for (let c = 1; c <= 4; c++) ag.push({ label: `fixer ch${c}`, phase: 'Fix', s: 16 + c * 8, e: 46 + c * 9 });
  ag.push({ label: 'summary', phase: 'Summary', s: 85, e: 110 });
  const phases = [['Read', tr('app.demochat.wf_read')], ['Review', tr('app.demochat.wf_review')], ['Fix', tr('app.demochat.wf_fix')], ['Summary', tr('app.demochat.wf_sum')]];
  const tick = () => {
    const now = (Date.now() - t0) / 1000, live = ag.filter((x) => x.s <= now), state = (x) => (x.e <= now ? 'done' : 'running');
    const per = phases.map(([title, detail]) => ({ title, detail, running: live.filter((x) => x.phase === title && state(x) === 'running').length, done: live.filter((x) => x.phase === title && state(x) === 'done').length, failed: 0 }));
    const done = live.filter((x) => state(x) === 'done').length, running = live.filter((x) => state(x) === 'running');
    setFloorRuns('Thesis', [{ id: 'demo-wf-review', floor: 'Thesis', name: tr('app.demochat.wf_name'), description: tr('app.demochat.wf_desc'), phases: per, started: live.length, running: running.length, done, failed: 0, retries: 0,
      start: t0 - 95e3, end: 0, status: 'running', totalTokens: 0, agents: running.map((x) => ({ label: x.label, phase: x.phase, start: t0 + x.s * 1000, tries: 1 })), list: live.map((x) => ({ label: x.label, phase: x.phase, state: state(x) })), pct: Math.round((2.1 + done * 0.35) * 10) / 10 }]);
    later(1000, tick);
  };
  tick();
}
// demo usage in the Workroom status panel (the real one comes from /usage)
export function demoLimits() {
  if (!isDemo() || CONV_STORE.limits) return;
  const now = Date.now();
  CONV_STORE.limits = { h5: { p: 34, reset: now + (2 * 60 + 18) * 6e4 }, week: { p: 61, reset: now + 3 * 864e5 + 5 * 36e5 } };
}

// ---------- City & Teams demo (?demo&calm&teams, 2026-11-30, promo video "City & Teams") ----------
// The floor panel is the real chat (renderConv) on every demo floor: the conversation list, a click on a teammate opens a chat with them, Send creates
// a scripted conversation (demoChatSend): a teammate answers directly, the lead of Website splits the work (script launch), the lead of the empty
// Portfolio floor (demo-data.js teamFor) does the interview: two questions (questions card, demoChatAnswer), a team proposal, Accept all puts the new
// teammates on the floor (joinTeam, like applyTeam in api.js). The figures follow the demo conversations (projectConv). Without ?teams nothing changes.
export const isTeams = () => isDemo() && new URLSearchParams(location.search).has('teams');
const T2 = { seeded: new Set(), st: new Map() };
function teamsFloor(n) { // the floor is ready for the chat code (def.id, loaded info, agent keys); Website gets a few done conversations so the list is not empty
  const P = n != null && WORLD.floors.get(n); if (!P || P.dk) return false;
  P.def.id ??= n; teamKeys(P);
  if (!CONV_STORE.floors.get(n)?.loaded) CONV_STORE.floors.set(n, { team: [], old: [], path: '~/Projects/' + n, subfolders: [], when: Date.now(), loaded: true });
  if (!T2.seeded.has(n)) {
    T2.seeded.add(n);
    if (n === 'Website') [['Frontend', 'c_s1', 31], ['Content', 'c_s2', 95], ['Automation', 'c_s3', 180]].forEach(([agent, key, ago]) => { const k = conv({ floor: n, agent, title: tr(`app.demochat.${key}`), status: 'done', ago }); if (k) T2.st.set(k.id, 'done'); });
  }
  return true;
}
// Send in the floor chat (conversations.js send): a new demo conversation, or null (not the demo, the real send continues)
export function demoChatSend(body) {
  const dk = body.id && CONV_STORE.conv.get(body.id);
  if (dk?.demoChat) { push(dk, { type: 'user', text: body.text, time: hm() }); return dk; } // a quick reply in a demo conversation stays local (no server)
  if (!isTeams() || body.id) return null;
  const k = demoChatCreate({ n: body.floor, agent: body.agent || 'lead', text: body.text });
  if (k) { k.played = true; DC.n = k.floor; play(k); }
  return k;
}
// questions card (conversations.js questionSubmit): the answers continue the interview
export function demoChatAnswer(s, answers, skip) {
  const k = [...CONV_STORE.conv.values()].find((x) => x.demoChat && msgs(x)?.includes(s)); if (!k) return false;
  s.status = skip ? 'no' : 'yes'; s.answers = answers; k.status = 'running'; signal();
  later(500, () => write(k, tr('app.demochat.c_i3'), 900, () => later(250, () => { k.status = 'reply';
    push(k, { type: 'hire', id: k.id + '-hire', candidates: [1, 2, 3].map((j) => ({ k: ['writer', 'designer', 'publisher'][j - 1], emoji: ['📝', '🎨', '🌐'][j - 1], name: tr(`app.demochat.c_h${j}n`), role: tr(`app.demochat.c_h${j}r`), reason: tr(`app.demochat.c_h${j}why`), status: 'proposed' })) }); })));
  return true;
}
function joinTeam(n, list) { // new teammates: into WORLD, the floor is rebuilt with them (navigation.js listens for 'team')
  const P = WORLD.floors.get(n); if (!P || !list.length) return;
  for (const c of list) if (!P.agents.some((a) => a.k === c.k)) P.agents.push(newAgent(agentFromServer(c), P.agents.length, n));
  WORLD.rebuildCity = true; change(); emit('team', { n });
}
function teamsFigures() { // a demo conversation changed its state: the figure on the floor works, waits or is done (as in real mode)
  for (const k of CONV_STORE.conv.values()) {
    if (!k.demoChat || T2.st.get(k.id) === k.status) continue;
    const old = T2.st.has(k.id) ? { status: T2.st.get(k.id) } : null; T2.st.set(k.id, k.status);
    projectConv({ ...k, status: k.status === 'reply' ? 'done' : k.status }, old);
  }
}
