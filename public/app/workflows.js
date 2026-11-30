// workflows.js – Workflow tool runs on a floor (2026-11-29). Data from the server (workflow-runs.js): GET /api/workflows and SSE kind 'workflows'.
// The "Workflow running" card in the Team panel (panel.js refreshTeam) and the mapping of running workflow agents to floor employees
// for floor-layers.js: agentType from the agent's meta (e.g. autor-obsahu) = employee k, otherwise the first word of the label
// (korektor B3-04 → Korektor), otherwise a generic figure. The card of a finished run stays until the user closes it (×).
import { esc } from './utils.js';
import { t as _t } from './i18n.js';
import { ico } from './icons.js';
import { CONV_STORE } from './api.js'; // limits (5 h window, week) for the usage block; used only inside functions (import cycle with api.js)

export const WF = new Map(); // floor id → [run summaries]
const listeners = new Set();
export const onWorkflows = (f) => listeners.add(f);
const ping = (pid) => listeners.forEach((f) => f(pid));

export function setFloorRuns(pid, runs, fromReplay = false) { if (REPLAY.floor === pid && !fromReplay) return; if (runs?.length) WF.set(pid, runs); else WF.delete(pid); ping(pid); } // during a replay the server does not overwrite the floor
export async function loadWorkflows() {
  if (!REPLAY.started) { const id = new URLSearchParams(location.search).get('wfReplay'); if (id) { REPLAY.started = true; replay(id, +new URLSearchParams(location.search).get('speed') || 0); } }
  try {
    const { runs } = await fetch('/api/workflows', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { runs: null }));
    if (!runs) return; for (const k of [...WF.keys()]) if (k !== REPLAY.floor) WF.delete(k);
    for (const x of runs || []) { if (x.floor === REPLAY.floor) continue; if (!WF.has(x.floor)) WF.set(x.floor, []); WF.get(x.floor).push(x); }
    for (const v of WF.values()) v.sort((a, b) => b.start - a.start);
    ping(null);
  } catch {}
}
export const floorRuns = (pid) => WF.get(pid) || [];
export const runningRuns = (pid) => floorRuns(pid).filter((r) => r.status === 'running');

// ---------- mapping workflow agents to employees ----------
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const ALIASES = { opravy: 'autor', oprava: 'autor', drobnosti: 'autor' }; // fix rounds are done by the author
function agentFor(P, w) {
  const team = P.agents;
  if (w.agentType) { const i = team.findIndex((a, j) => j > 0 && a.k === w.agentType); if (i > 0) return i; }
  let word = norm(String(w.label || '').trim().split(/\s+/)[0]); word = ALIASES[word] || word;
  if (word.length < 3) return null;
  const i = team.findIndex((a, j) => j > 0 && (norm(a.k).startsWith(word) || norm(a.name).startsWith(word)));
  return i > 0 ? i : null;
}
// { byAgent: Map agent index → [workflow agents], generic: [workflow agents] } of all running runs on the floor
export function workflowAgents(P, pid) {
  const byAgent = new Map(), generic = [];
  for (const r of runningRuns(pid)) for (const w of r.agents) {
    const i = agentFor(P, w);
    if (i == null) generic.push(w); else { if (!byAgent.has(i)) byAgent.set(i, []); byAgent.get(i).push(w); }
  }
  return { byAgent, generic };
}

// ---------- card in the Team panel ----------
const dur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${m} min` : m ? `${m} min` : `${s} s`; };
function phaseRow(p) {
  const n = p.running + p.done + p.failed;
  const parts = [p.running && `<span><i class="wfDot run"></i>${p.running}</span>`, p.done && `<span>${_t('app.wf.doneN', { n: p.done })}</span>`, p.failed && `<span class="wfFail"><i class="wfDot err"></i>${p.failed}</span>`].filter(Boolean).join('');
  return `<div class="wfPh ${n ? '' : 'idle'}" title="${esc(p.detail)}"><b>${esc(p.title)}</b><span class="wfCnt">${parts || '–'}</span></div>`;
}
function runHtml(r) {
  const live = r.status === 'running', now = Date.now(), pct = r.started ? Math.round((r.done / r.started) * 100) : 0;
  const head = live ? _t('app.wf.running') : r.status === 'stale' ? _t('app.wf.stale') : r.failed || r.status !== 'completed' ? _t('app.wf.endedErr') : _t('app.wf.ended');
  const time = live || r.status === 'stale' ? _t('app.wf.since', { t: dur(now - r.start) }) : dur(r.durationMs || (r.end - r.start));
  const sum = live ? _t('app.wf.progress', { done: r.done, started: r.started })
    : [_t('app.wf.doneN', { n: r.done }), r.failed && _t('app.wf.failedN', { n: r.failed }), r.retries && _t('app.wf.retriesN', { n: r.retries }), r.totalTokens && _t('app.wf.tokens', { n: Math.round(r.totalTokens / 1000) })].filter(Boolean).join(' · ');
  if (!live) return `<div class="wfCard over" data-wf="${esc(r.id)}" title="${esc(head + (r.description ? '\n' + r.description : ''))}">
    <div class="wfTop"><i class="wfDot ${r.failed || r.status !== 'completed' ? 'err' : 'ok'}"></i><span class="wfHead">${esc(r.name)}</span><span class="wfTime">${esc(time)}</span><button class="wfX" data-wf-close="${esc(r.id)}" title="${esc(_t('app.wf.close'))}">${ico('x')}</button></div>
    <div class="wfSum">${esc(sum)}</div></div>`;
  return `<div class="wfCard ${live ? 'live' : 'over'}" data-wf="${esc(r.id)}">
    <div class="wfTop"><i class="wfDot ${live ? 'run' : r.failed ? 'err' : 'ok'}"></i><span class="wfHead">${esc(head)}</span><span class="wfTime">${esc(time)}</span>${live ? '' : `<button class="wfX" data-wf-close="${esc(r.id)}" title="${esc(_t('app.wf.close'))}">${ico('x')}</button>`}</div>
    <div class="wfName">${esc(r.name)}</div>${r.description ? `<div class="wfDesc">${esc(r.description)}</div>` : ''}
    <div class="wfBar"><i style="width:${pct}%"></i></div><div class="wfSum">${esc(sum)}</div>
    ${live || r.failed ? `<div class="wfPhs">${r.phases.map(phaseRow).join('')}</div>` : ''}
  </div>`;
}
export function workflowCardsHtml(pid) {
  const runs = floorRuns(pid); if (!runs.length) return '';
  return `<div class="wfList">${runs.map(runHtml).join('')}</div>`;
}
export function attachWorkflowCards(root, refresh, onReplay) {
  root.querySelectorAll('[data-wf-rp]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const a = b.dataset.wfRp; if (a === 'speed') replaySpeed(+b.dataset.m); else if (a === 'skip') replaySkip(); else if (a === 'stop') { replayStop(); refresh(); } }));
  root.querySelectorAll('[data-wf-replay]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); onReplay?.(b.dataset.wfReplay); }));
  root.querySelectorAll('[data-wf-close]').forEach((b) => (b.onclick = async (e) => {
    e.stopPropagation(); const id = b.dataset.wfClose;
    for (const [pid, v] of WF) { const n = v.filter((r) => r.id !== id); if (n.length !== v.length) setFloorRuns(pid, n); }
    refresh();
    try { await fetch('/api/workflows/close', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }); } catch {}
  }));
}

// ---------- replay of a finished run (2026-11-29): http://127.0.0.1:4747/?wfReplay=<runId>&speed=<x>#<floor> ----------
// The real times of every agent (GET /api/workflows/timeline) played at speed x (default: the whole run in about 90 s).
// The card and the figures on the floor show the run as if it were running now; the server state of that floor is not overwritten meanwhile.
export const REPLAY = { floor: null, started: false, id: null, token: 0 };
async function replay(id, speed) {
  const token = ++REPLAY.token;
  let T; try { const r = await fetch('/api/workflows/timeline?id=' + encodeURIComponent(id), { cache: 'no-store' }); T = await r.json(); if (!r.ok) throw new Error(T.error); } catch (e) { console.warn('wfReplay', e.message); return; }
  if (!T.agents?.length) return;
  if (REPLAY.floor && REPLAY.floor !== T.floor) { REPLAY.floor = null; loadWorkflows(); } // a previous replay on another floor: back to the server state there
  REPLAY.floor = T.floor; REPLAY.id = 'replay-' + T.id;
  const go = async () => { // open the replayed floor (after unlocking, the app may restore the last floor instead of the address)
    const [{ floorCount }, { enterFloor }, { active }] = await Promise.all([import('./api.js'), import('./navigation.js'), import('./state.js')]);
    if (document.body.classList.contains('workroom')) return; // the Workroom shows the run itself (workroom.js)
    const n = floorCount(T.floor); if (n && !(active?.kind === 'floor' && active.n === n)) enterFloor(n);
  };
  if (!REPLAY.noNav) setTimeout(go, 1200);
  const t0 = Math.min(...T.agents.map((a) => a.start)), t1 = Math.max(...T.agents.map((a) => a.end));
  // virtual clock: the base speed plays the run in about 90 s, the speed buttons multiply it (replaySpeed), Na koniec jumps (replaySkip)
  Object.assign(REPLAY, { base: speed > 0 ? speed : Math.max(1, (t1 - t0) / 90e3), mult: 1, virt: t0, wall: Date.now(), t0, t1 });
  const titles = T.phases.length ? T.phases.map((p) => p.title) : [...new Set(T.agents.map((a) => a.phase))];
  const step = () => {
    if (token !== REPLAY.token) return; // stopped or another replay started
    const w = Date.now(); REPLAY.virt = Math.min(t1, REPLAY.virt + (w - REPLAY.wall) * REPLAY.base * REPLAY.mult); REPLAY.wall = w;
    const now = REPLAY.virt, over = now >= t1, x = REPLAY.base * REPLAY.mult;
    const per = titles.map((title) => ({ title, detail: T.phases.find((p) => p.title === title)?.detail || '', running: 0, done: 0, failed: 0 }));
    const live = T.agents.filter((a) => a.start <= now), running = [];
    let done = 0, failed = 0, retries = 0;
    for (const a of live) {
      const st = a.end <= now ? a.state : 'running', p = per.find((q) => q.title === a.phase);
      if (st === 'running') running.push({ label: a.label, phase: a.phase, agentType: a.agentType, start: w - (now - a.start), tries: 1 }); // times as in the original run
      if (a.retry) { if (st !== 'running') retries++; else if (p) p.running++; continue; } // a retried attempt counts as a retry, not as a failure
      if (p) p[st]++;
      if (st === 'done') done++; else if (st === 'failed') failed++;
    }
    const pct = live.reduce((sum, a) => sum + (a.pct || 0) * (a.end <= now ? 1 : (now - a.start) / Math.max(1, a.end - a.start)), 0);
    const list = live.filter((a) => !a.retry || a.end > now).map((a) => ({ label: a.label, phase: a.phase, state: a.end <= now ? a.state : 'running' }));
    const run = { id: 'replay-' + T.id, floor: T.floor, name: T.name + ' (' + _t('app.wf.recording') + ')', replay: { mult: REPLAY.mult, x: Math.round(x), progress: (now - t0) / Math.max(1, t1 - t0), over }, description: T.description, phases: per, started: live.filter((a) => !a.retry).length, running: running.length, done, failed, retries, start: w - (now - t0), end: over ? w : 0, status: over ? (failed ? 'failed' : 'completed') : 'running', durationMs: t1 - t0, totalTokens: over ? T.totalTokens : 0, agents: running, list, pct: Math.round(pct * 10) / 10 };
    setFloorRuns(T.floor, [run], true);
    if (!over) setTimeout(step, 500); else REPLAY.floor = null; // after the end the server state of the floor applies again
  };
  step();
}

// ---------- Workroom (workroom.js): rows in the list and the run detail in the middle column ----------
export const everyRun = () => [...WF.values()].flat().sort((a, b) => (b.status === 'running') - (a.status === 'running') || b.start - a.start);
export function workflowRowHtml(r, where, color, on) {
  const live = r.status === 'running', pct = r.started ? Math.round((r.done / r.started) * 100) : 0;
  const meta = live ? _t('app.wf.rowLive', { done: r.done, started: r.started, t: dur(Date.now() - r.start) }) : [_t('app.wf.doneN', { n: r.done }), r.failed && _t('app.wf.failedN', { n: r.failed })].filter(Boolean).join(' · ');
  return `<div class="pr-r wfRow ${live ? 'sb' : ''} ${on ? 'update' : ''}" tabindex="0" role="button" data-pa="wf" data-id="${esc(r.id)}" title="${esc(r.name + (r.description ? '\n' + r.description : ''))}">${live ? '<span class="point work"></span>' : ''}<div style="min-width:0">
    <div class="t">${esc(r.name)}</div><div class="m"><span class="fd" style="--fb:${color}"></span>${esc(where)}</div>
    <div class="doing">${ico('layers')} ${esc(meta)}</div>${live ? `<div class="wfBar sm"><i style="width:${pct}%"></i></div>` : ''}</div>
    <div class="pr-rc">${live ? '' : `<div class="tm">${r.failed ? '<i class="wfDot err"></i>' : '<i class="wfDot ok"></i>'}</div>`}</div></div>`;
}
const chip = (a) => `<span class="wfChip ${a.state}"><i class="wfDot ${a.state === 'running' ? 'run' : a.state === 'done' ? 'ok' : 'err'}"></i>${esc(a.label)}</span>`;
export function workflowDetailHtml(r, where) {
  if (!r) return '';
  const live = r.status === 'running', pct = r.started ? Math.round((r.done / r.started) * 100) : 0;
  const head = live ? _t('app.wf.running') : r.failed || r.status !== 'completed' ? _t('app.wf.endedErr') : _t('app.wf.ended');
  const time = live ? _t('app.wf.since', { t: dur(Date.now() - r.start) }) : dur(r.durationMs || (r.end - r.start));
  const list = r.list || r.agents.map((a) => ({ ...a, state: 'running' }));
  const order = { running: 0, failed: 1, done: 2 };
  const phases = r.phases.map((p) => {
    const xs = list.filter((a) => a.phase === p.title).sort((a, b) => order[a.state] - order[b.state] || a.label.localeCompare(b.label, 'sk', { numeric: true }));
    const cnt = [p.running && `<span><i class="wfDot run"></i>${p.running}</span>`, p.done && `<span>${_t('app.wf.doneN', { n: p.done })}</span>`, p.failed && `<span><i class="wfDot err"></i>${_t('app.wf.failedN', { n: p.failed })}</span>`].filter(Boolean).join('');
    return `<div class="wfDPh ${xs.length ? '' : 'idle'}"><div class="wfDPhH"><b>${esc(p.title)}</b><span class="wfCnt">${cnt || esc(_t('app.wf.waiting'))}</span>${p.detail ? `<em>${esc(p.detail)}</em>` : ''}</div><div class="wfChips">${xs.map(chip).join('')}</div></div>`;
  }).join('');
  const stats = [[_t('app.wf.sStarted'), r.started], [_t('app.wf.sDone'), r.done], [_t('app.wf.sFailed'), r.failed], [_t('app.wf.sRetries'), r.retries], r.totalTokens ? [_t('app.wf.sTokens'), Math.round(r.totalTokens / 1000) + ' k'] : null].filter(Boolean);
  return `<div class="wfD">
    <div class="wfDTop"><i class="wfDot ${live ? 'run' : r.failed ? 'err' : 'ok'}"></i><b>${esc(head)}</b><span>· ${esc(time)} · ${esc(where)}</span>
      <button class="pr-b icon" data-wf-detail-close="1" title="${esc(_t('app.wf.closeDetail'))}">${ico('x')}</button></div>
    <h2 class="serif">${esc(r.name)}</h2>${r.description ? `<p class="wfDDesc">${esc(r.description)}</p>` : ''}
    <div class="wfBar big"><i style="width:${pct}%"></i></div>
    <div class="wfDStats">${stats.map(([k, v]) => `<div><span>${esc(k)}</span><b>${v}</b></div>`).join('')}</div>
    ${usageHtml(r)}
    <div class="wfDPhs">${phases}</div>
    ${r.replay ? `<div class="wfRp"><span>${esc(_t('app.wf.recordingOf', { x: r.replay.x }))}</span><div class="wfRpBar"><i style="width:${Math.round(r.replay.progress * 100)}%"></i></div>
      ${r.replay.over ? '' : [1, 2, 5, 10].map((m) => `<button class="pr-b small ${r.replay.mult === m ? 'on' : ''}" data-wf-rp="speed" data-m="${m}">${m}×</button>`).join('') + `<button class="pr-b small" data-wf-rp="skip">${esc(_t('app.wf.skip'))}</button>`}
      <button class="pr-b no small" data-wf-rp="stop">${ico('stop')} ${esc(_t(r.replay.over ? 'app.wf.closeRec' : 'app.wf.stop'))}</button></div>` : ''}
    <div class="wfDAct">${!live && !String(r.id).startsWith('replay-') ? `<button class="pr-b ok small" data-wf-replay="${esc(r.id)}">${ico('play')} ${esc(_t('app.wf.replay'))}</button>` : ''}${!live && !r.closed && !String(r.id).startsWith('replay-') ? `<button class="pr-b no small" data-wf-close="${esc(r.id)}">${esc(_t('app.wf.close'))}</button>` : ''}</div>
  </div>`;
}

// usage of the run in % of the 5 h window (server: units from the agents' transcripts, the City calibration), what is left in the limit and an estimate
const pc = (x) => (x >= 10 ? Math.round(x) : Math.round(x * 10) / 10).toLocaleString('sk') + ' %';
function usageHtml(r) {
  if (r.pct == null) return '';
  const L = CONV_STORE.limits || {}, h5 = L.h5, week = L.week, live = r.status === 'running';
  const finished = r.done + r.failed, per = r.pct > 0 ? r.pct / Math.max(1, finished + (live ? r.running / 2 : 0)) : 0; // running agents count as half done
  const left = h5 ? Math.max(0, 100 - h5.p) : null, fits = left != null && per > 0 ? Math.floor(left / per) : null;
  const cells = [[_t('app.wf.uRun'), pc(r.pct), _t('app.wf.uRunSub')], per ? [_t('app.wf.uPer'), pc(per), _t('app.wf.uPerSub')] : null,
    h5 ? [_t('app.wf.uLeft'), pc(left), _t('app.wf.uLeftSub', { p: h5.p })] : null, week ? [_t('app.wf.uWeek'), pc(Math.max(0, 100 - week.p)), _t('app.wf.uWeekSub', { p: week.p })] : null].filter(Boolean);
  const warn = live && left != null && per > 0 && r.running * per * 0.5 > left;
  const note = live && fits != null ? (warn ? _t('app.wf.uWarn') : _t('app.wf.uFits', { n: Math.max(0, Math.floor((left - r.running * per * 0.5) / per)), run: pc(r.running * per * 0.5) })) : !live && fits != null ? _t('app.wf.uFitsOver', { n: fits }) : '';
  const share = h5 && h5.p > 0 ? Math.min(100, (r.pct / Math.max(h5.p, r.pct)) * 100) : 0;
  return `<div class="wfU"><div class="wfUCells">${cells.map(([k, v, sub]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b><em>${esc(sub)}</em></div>`).join('')}</div>
    ${h5 ? `<div class="wfUBar" title="${esc(_t('app.wf.uBarT'))}"><i class="used" style="width:${Math.min(100, h5.p)}%"><i class="run" style="width:${share}%"></i></i></div>` : ''}
    ${note ? `<div class="wfUNote ${warn ? 'warn' : ''}">${warn ? '<i class="wfDot err"></i>' : ''}${esc(note)}</div>` : ''}</div>`;
}

// ---------- history (Workroom): finished runs of 30 days from GET /api/workflows/history, full detail on demand ----------
export const HISTORY = { runs: null, loading: false, full: new Map() };
export async function loadHistory() {
  if (HISTORY.loading) return; HISTORY.loading = true;
  try { const r = await fetch('/api/workflows/history', { cache: 'no-store' }); if (r.ok) HISTORY.runs = (await r.json()).runs || []; } catch {}
  HISTORY.loading = false; ping(null);
}
export async function loadRunDetail(id) {
  if (HISTORY.full.has(id)) return;
  HISTORY.full.set(id, null);
  try { const r = await fetch('/api/workflows/run?id=' + encodeURIComponent(id), { cache: 'no-store' }); if (r.ok) HISTORY.full.set(id, await r.json()); else HISTORY.full.delete(id); } catch { HISTORY.full.delete(id); }
  ping(null);
}
// replay from the detail (Prehrať): without reloading the page and without leaving the Workroom; resolves with the id of the replayed run
export function replaySpeed(m) { REPLAY.mult = m; }
export function replaySkip() { REPLAY.virt = REPLAY.t1; }
export function replayStop() { // the replay disappears and the floor shows its server state again
  const f = REPLAY.floor; REPLAY.token++; REPLAY.id = null; REPLAY.floor = null;
  if (f) { const v = (WF.get(f) || []).filter((r) => !String(r.id).startsWith('replay-')); if (v.length) WF.set(f, v); else WF.delete(f); }
  loadWorkflows();
}
export function startReplay(id, { stay = true } = {}) { REPLAY.started = true; REPLAY.noNav = stay; return replay(id, 0).then(() => REPLAY.id); }
export function historyRowHtml(r, where, color, on) {
  const d = new Date(r.start), date = d.toLocaleDateString('sk', { day: 'numeric', month: 'numeric' }) + ' ' + d.toLocaleTimeString('sk', { hour: '2-digit', minute: '2-digit' });
  const meta = [date, dur(r.durationMs || (r.end - r.start)), _t('app.wf.doneN', { n: r.done }), r.failed && _t('app.wf.failedN', { n: r.failed }), r.pct != null && pc(r.pct)].filter(Boolean).join(' · ');
  return `<div class="pr-r wfRow ${on ? 'update' : ''}" tabindex="0" role="button" data-pa="wf" data-id="${esc(r.id)}" title="${esc(r.name + (r.description ? '\n' + r.description : ''))}"><div style="min-width:0">
    <div class="t">${esc(r.name)}</div><div class="m"><span class="fd" style="--fb:${color}"></span>${esc(where)}</div><div class="doing">${ico('layers')} ${esc(meta)}</div></div>
    <div class="pr-rc"><div class="tm">${r.failed ? '<i class="wfDot err"></i>' : '<i class="wfDot ok"></i>'}</div></div></div>`;
}
