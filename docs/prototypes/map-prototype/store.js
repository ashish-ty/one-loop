// PROTOTYPE — in-memory state, Map rules (frontier, blocking, claims), and the actions every variant shares.
// update(fn) clones state, lets fn change the clone, then swaps it in and re-renders.

const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const act = (action, arg = '') => `data-action="${action}" data-arg="${e(arg)}"`;

function initialState() {
  return {
    variant: 'A',
    ui: {
      A: { sheet: null },
      B: { screen: 'board', tid: null },
      C: { sel: 'T3', panel: true },
    },
    map: structuredClone(SEED_MAP),
    tickets: structuredClone(SEED_TICKETS),
    closeOrder: ['T1', 'T2'],
    sessions: {},
    proposals: {}, // tid → proposed resolution waiting for the claimer's confirm
    briefs: [],
    activity: [
      { who: 'sam', text: 'resolved What does Stripe Invoicing support for payment terms?', at: '2d' },
      { who: 'priya', text: 'resolved Which customers may pay by invoice?', at: '1d' },
      { who: 'priya', text: 'claimed Do invoices need PO numbers?', at: '1h' },
    ],
    sim: { i: 0, auto: true },
  };
}

let state = initialState();
const VARIANTS = {};

function update(fn) {
  const next = structuredClone(state);
  fn(next);
  state = next;
  render();
}

// ---------- Map rules ----------

const tk = (s, id) => s.tickets.find((t) => t.id === id);
const openBlockers = (s, t) => t.blockedBy.map((id) => tk(s, id)).filter((b) => b && b.status === 'open');

// closed | blocked | claimed | frontier
function lane(s, t) {
  if (t.status === 'closed') return 'closed';
  if (openBlockers(s, t).length) return 'blocked';
  return t.claim ? 'claimed' : 'frontier';
}
const inLane = (s, l) => s.tickets.filter((t) => lane(s, t) === l);
const openCount = (s) => s.tickets.filter((t) => t.status === 'open').length;
const unblocks = (s, t) => s.tickets.filter((o) => o.blockedBy.includes(t.id) && o.status === 'open');

function log(s, who, text) { s.activity.unshift({ who, text, at: 'now' }); }

// ---------- Ticket actions ----------

function claim(s, id) {
  const t = tk(s, id);
  if (lane(s, t) !== 'frontier') return;
  t.claim = 'you';
  log(s, 'you', `claimed ${t.title}`);
  if (t.type === 'grilling') startSession(s, t);
  if (t.type === 'research') {
    t.research = { runId: `R-${160 + s.sim.i}`, state: 'Queued', log: ['Raised a Run of the Research Starter Loop', 'Queued in the Run queue'], findings: '' };
  }
  if (t.type === 'task') t.task = t.task || { items: [{ text: 'Do the thing', done: false }], facts: '' };
}

function release(s, id) {
  const t = tk(s, id);
  t.claim = null;
  delete s.sessions[id];
  delete s.proposals[id];
  if (t.type === 'research') t.research = null;
  log(s, 'you', `released ${t.title}`);
}

function startSession(s, t) {
  const g = GRILLS[t.id] || GRILLS.default;
  s.sessions[t.id] = { turn: 0, answers: [], messages: [{ who: 'agent', text: g.turns[0].q, chips: g.turns[0].chips }] };
}

function answer(s, id, text) {
  const ses = s.sessions[id];
  const g = GRILLS[id] || GRILLS.default;
  if (!ses || s.proposals[id] || !text.trim()) return;
  ses.messages.forEach((m) => { m.chips = null; });
  ses.messages.push({ who: 'you', text });
  ses.answers.push(text);
  ses.turn += 1;
  if (ses.turn < g.turns.length) {
    ses.messages.push({ who: 'agent', text: g.turns[ses.turn].q, chips: g.turns[ses.turn].chips });
  } else {
    ses.messages.push({ who: 'agent', text: 'That settles it. I\'ve drafted the resolution and the changes it makes to the Map. Edit anything, then resolve.' });
    s.proposals[id] = g.resolve(ses.answers);
  }
}

function proposeResearch(s, id) {
  const t = tk(s, id);
  s.proposals[id] = { gist: t.research.findings.split('. ').slice(0, 2).join('. '), answer: t.research.findings, changes: [] };
}

function resolve(s, id, gist, answerText) {
  const t = tk(s, id);
  const p = s.proposals[id] || { changes: [] };
  t.status = 'closed';
  t.resolution = { by: t.claim || 'you', gist: gist || p.gist, answer: answerText || p.answer };
  s.closeOrder.push(id);
  delete s.proposals[id];
  log(s, t.resolution.by, `resolved ${t.title}`);
  p.changes.filter((c) => c.on).forEach((c) => applyChange(s, c, t));
}

function applyChange(s, c, from) {
  if (c.kind === 'add') {
    const id = `T${s.tickets.length + 1}`;
    s.tickets.push({ id, type: c.type, title: c.title, question: c.title, blockedBy: [], claim: null, status: 'open', from: from.id });
    if (c.fog) s.map.fog = s.map.fog.filter((f) => f.id !== c.fog);
    log(s, 'you', `added Ticket ${c.title}`);
  }
  if (c.kind === 'out') s.map.outOfScope.push({ text: c.title, why: c.why });
}

function ruleOut(s, id, why) {
  const t = tk(s, id);
  t.status = 'closed';
  t.outOfScope = true;
  s.map.outOfScope.push({ text: t.title, why: why || 'past the Destination', tid: id });
  log(s, 'you', `ruled out of scope ${t.title}`);
}

function taskDone(s, id) {
  const t = tk(s, id);
  if (t.task.items.some((i) => !i.done)) return;
  s.proposals[id] = { gist: `Done. ${t.task.facts || 'No facts recorded.'}`, answer: `Checklist done. ${t.task.facts}`, changes: [] };
}

// ---------- End of the Map ----------

function draftBriefs(s) {
  if (openCount(s)) return;
  s.map.state = 'Briefs';
  s.briefs = DRAFT_BRIEFS.map((b) => ({ ...b, status: 'pending', from: b.from.filter((id) => tk(s, id)) }));
  log(s, 'agent', `drafted ${s.briefs.length} Briefs`);
}

function raiseBrief(s, id) {
  const b = s.briefs.find((x) => x.id === id);
  if (b.status !== 'pending') return;
  b.status = 'raised';
  b.runId = `R-${170 + s.briefs.indexOf(b)}`;
  b.runState = 'Queued';
  log(s, 'you', `raised ${b.title} as ${b.runId}`);
  maybeCloseMap(s);
}

function discardBrief(s, id) { s.briefs.find((x) => x.id === id).status = 'discarded'; maybeCloseMap(s); }

function maybeCloseMap(s) {
  if (s.briefs.some((b) => b.status === 'pending')) return;
  s.map.state = 'Closed';
  log(s, 'you', 'closed the Map');
}

// Prototype shortcut: resolve every open Ticket with canned answers.
function jumpToEnd(s) {
  s.tickets.filter((t) => t.status === 'open').forEach((t) => {
    if (!t.claim) t.claim = t.id === 'T6' ? 'sam' : 'you';
    const g = GRILLS[t.id];
    if (t.type === 'grilling' && g && !s.proposals[t.id]) s.proposals[t.id] = g.resolve(g.turns.map((x) => x.chips[0]));
    if (t.type === 'research' && t.research) { t.research.state = 'Done'; t.research.findings = t.research.findings || T5_FINDINGS; }
    resolve(s, t.id, s.proposals[t.id] ? null : `Resolved (fast-forward) by ${MEMBERS[t.claim]}.`, s.proposals[t.id] ? null : 'Fast-forwarded.');
  });
  // A Ticket added by a resolution above is still open; close it too.
  if (openCount(s)) jumpToEnd(s);
}

// ---------- Ticks: research Runs advance, other Members act ----------

function tick() {
  update((s) => {
    s.sim.i += 1;
    s.tickets.filter((t) => t.research && ['Queued', 'Running'].includes(t.research.state) && t.status === 'open').forEach((t) => {
      const r = t.research;
      r.state = 'Running';
      const next = RESEARCH_SCRIPT[r.log.length - 2] || RESEARCH_SCRIPT[RESEARCH_SCRIPT.length - 1];
      r.log.push(next);
      if (r.log.length >= RESEARCH_SCRIPT.length + 2) { r.state = 'Done'; r.findings = T5_FINDINGS; log(s, 'agent', `${r.runId} finished: findings ready for ${t.title}`); }
    });
    const t7 = tk(s, 'T7');
    if (s.sim.i === 8 && t7.status === 'open') {
      t7.status = 'closed'; t7.live = null;
      t7.resolution = { by: 'priya', gist: 'Optional PO number per customer, set by sales, printed on every invoice.', answer: 'PO numbers are optional, set per customer by sales and printed on every invoice.' };
      s.closeOrder.push('T7');
      log(s, 'priya', `resolved ${t7.title}`);
    }
  });
}
setInterval(() => { if (state.sim.auto) tick(); }, 2500);

const ACTIONS = {
  set: (s, arg, el) => { const [v, key] = arg.split(':'); s.ui[v][key] = el.dataset.val === 'null' ? null : el.dataset.val; },
  openTicket: (s, arg) => { const [v, id] = arg.split(':'); if (v === 'A') s.ui.A.sheet = id; if (v === 'B') { s.ui.B.screen = 'ticket'; s.ui.B.tid = id; } if (v === 'C') { s.ui.C.sel = id; s.ui.C.panel = true; } },
  togglePanel: (s) => { s.ui.C.panel = !s.ui.C.panel; },
  claim: (s, id) => claim(s, id),
  release: (s, id) => release(s, id),
  answer: (s, arg, el) => answer(s, arg, el.dataset.val || readInput(`ans-${arg}`)),
  toggleChange: (s, arg) => { const [id, i] = arg.split(':'); const c = s.proposals[id].changes[+i]; c.on = !c.on; },
  proposeResearch: (s, id) => proposeResearch(s, id),
  resolve: (s, id) => resolve(s, id, readInput(`gist-${id}`), readInput(`answer-${id}`)),
  ruleOut: (s, id) => ruleOut(s, id, readInput(`why-${id}`)),
  taskItem: (s, arg) => { const [id, i] = arg.split(':'); const it = tk(s, id).task.items[+i]; it.done = !it.done; },
  taskFacts: (s, id, el) => { tk(s, id).task.facts = el.value; },
  taskDone: (s, id) => taskDone(s, id),
  draftBriefs: (s) => draftBriefs(s),
  raiseBrief: (s, id) => raiseBrief(s, id),
  discardBrief: (s, id) => discardBrief(s, id),
  raiseAll: (s) => s.briefs.filter((b) => b.status === 'pending').forEach((b) => raiseBrief(s, b.id)),
};

// ---------- Rendering and event wiring ----------

function readInput(id) { const el = document.getElementById(id); return el ? el.value : ''; }

function render() {
  const active = document.activeElement;
  const keep = active && active.id ? { id: active.id, start: active.selectionStart, end: active.selectionEnd } : null;
  const values = [...document.querySelectorAll('#app input[id], #app textarea[id]')].map((el) => [el.id, el.value]);
  const scrolls = [...document.querySelectorAll('[data-scroll]')].map((el) => [el.dataset.scroll, el.scrollTop]);

  document.getElementById('app').innerHTML = VARIANTS[state.variant].render(state);

  values.forEach(([id, v]) => { const el = document.getElementById(id); if (el && el.type !== 'checkbox') el.value = v; });
  scrolls.forEach(([key, top]) => { const el = document.querySelector(`[data-scroll="${key}"]`); if (el) el.scrollTop = top; });
  if (keep) { const el = document.getElementById(keep.id); if (el) { el.focus(); try { el.setSelectionRange(keep.start, keep.end); } catch (_) { /* not a text field */ } } }
  renderSwitcher();
}

document.addEventListener('click', (evt) => {
  const el = evt.target.closest('[data-action]');
  if (!el || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
  const { action, arg } = el.dataset;
  update((s) => ACTIONS[action](s, arg, el));
  if (action === 'answer' && !el.dataset.val) { const i = document.getElementById(`ans-${arg}`); if (i) i.value = ''; }
});

document.addEventListener('change', (evt) => {
  const el = evt.target.closest('[data-action]');
  if (!el || !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
  update((s) => ACTIONS[el.dataset.action](s, el.dataset.arg, el));
});

document.addEventListener('keydown', (evt) => {
  if (evt.key !== 'Enter' || evt.shiftKey) return;
  const submit = evt.target.dataset && evt.target.dataset.submit;
  if (!submit) return;
  evt.preventDefault();
  document.getElementById(submit)?.click();
});

// ---------- Small shared view pieces (content, not layout) ----------

const TYPE = { grilling: { icon: '?', label: 'Grilling' }, research: { icon: '⌕', label: 'Research' }, task: { icon: '☐', label: 'Task' } };
const LANE = { frontier: 'Ready to take', claimed: 'In progress', blocked: 'Blocked', closed: 'Resolved' };

function typeTag(t) { return `<span class="tag t-${t.type}">${TYPE[t.type].icon} ${TYPE[t.type].label}</span>`; }
function who(id) { return id ? `<span class="avatar a-${id}" title="${MEMBERS[id] || id}">${(MEMBERS[id] || id)[0]}</span>` : ''; }
function blockerLine(s, t) {
  const ob = openBlockers(s, t);
  return ob.length ? `<div class="muted small">Waiting on ${ob.map((b) => `<a ${act('openTicket', `${s.variant}:${b.id}`)}>${e(b.title)}</a>`).join(', ')}</div>` : '';
}

// The working area for one Ticket: Grilling chat, Research Run, or Task checklist, then the resolution.
function ticketWork(s, t) {
  if (t.status === 'closed') return closedBody(s, t);
  const l = lane(s, t);
  if (l === 'blocked') return `<div class="note">${blockerLine(s, t)}Nobody can claim it until those are resolved.</div>${ruleOutBox(t)}`;
  if (l === 'frontier') {
    const does = { grilling: 'starts a Grilling session with you', research: 'raises a Run of the Research Starter Loop (AFK)', task: 'gives you its checklist' };
    return `<div class="note">Unclaimed. Claiming it ${does[t.type]}.</div>
      <button class="primary" ${act('claim', t.id)}>Claim</button>${ruleOutBox(t)}`;
  }
  if (t.claim !== 'you') return `<div class="note">${who(t.claim)} ${MEMBERS[t.claim]} has it. ${e(t.live || '')}</div>`;
  const body = { grilling: grillPane, research: researchPane, task: taskPane }[t.type](s, t);
  return `${body}${s.proposals[t.id] ? proposalCard(s, t) : ''}
    <div style="margin-top:10px"><button class="ghost small" ${act('release', t.id)}>Release claim</button></div>`;
}

function grillPane(s, t) {
  const ses = s.sessions[t.id];
  if (!ses) return '<div class="note">No session.</div>';
  const last = ses.messages[ses.messages.length - 1];
  return `<div class="chat" data-scroll="chat-${t.id}">
      ${ses.messages.map((m) => `<div class="m ${m.who}">${e(m.text)}</div>`).join('')}
    </div>
    ${last.chips ? `<div class="chips">${last.chips.map((c) => `<button ${act('answer', t.id)} data-val="${e(c)}">${e(c)}</button>`).join('')}</div>` : ''}
    ${s.proposals[t.id] ? '' : `<div class="row"><input id="ans-${t.id}" placeholder="Answer…" data-submit="send-${t.id}"><button id="send-${t.id}" ${act('answer', t.id)}>Send</button></div>`}`;
}

function researchPane(s, t) {
  const r = t.research;
  return `<div class="box">
      <div><b>${r.runId}</b> · Research · <span class="pill ${r.state}">${r.state}</span> <a class="small" href="#" onclick="return false">Open Run ↗</a></div>
      <div class="mono logbox">${r.log.map((l) => `<div>› ${e(l)}</div>`).join('')}</div>
      ${r.state === 'Done' ? `<div style="margin-top:8px"><b>Findings</b><div>${e(r.findings)}</div></div>
        ${s.proposals[t.id] ? '' : `<button class="primary" ${act('proposeResearch', t.id)}>Use findings as the resolution</button>`}` : '<div class="muted small">The Run works alone; you\'ll get an FYI in the Inbox when it finishes.</div>'}
    </div>`;
}

function taskPane(s, t) {
  const k = t.task;
  return `<div class="box">
      ${k.items.map((it, i) => `<label class="check"><input type="checkbox" ${it.done ? 'checked' : ''} ${act('taskItem', `${t.id}:${i}`)}> ${e(it.text)}</label>`).join('')}
      <div class="lbl">Facts later Tickets need</div>
      <textarea id="facts-${t.id}" rows="2" placeholder="e.g. signing secret is in 1Password › Stripe test" ${act('taskFacts', t.id)}>${e(k.facts)}</textarea>
      ${s.proposals[t.id] ? '' : `<button class="primary" ${k.items.some((i) => !i.done) ? 'disabled' : ''} ${act('taskDone', t.id)}>Mark done</button>`}
    </div>`;
}

function proposalCard(s, t) {
  const p = s.proposals[t.id];
  const ub = unblocks(s, t).filter((o) => openBlockers(s, o).length === 1);
  return `<div class="box proposal">
      <div class="lbl">Resolution</div>
      <textarea id="answer-${t.id}" rows="3">${e(p.answer)}</textarea>
      <div class="lbl">One-line gist for Decisions so far</div>
      <input id="gist-${t.id}" value="${e(p.gist)}">
      ${p.changes.length ? `<div class="lbl">Changes to the Map</div>${p.changes.map((c, i) => `<label class="check"><input type="checkbox" ${c.on ? 'checked' : ''} ${act('toggleChange', `${t.id}:${i}`)}>
        ${c.kind === 'add' ? `Add ${TYPE[c.type].label} Ticket <b>${e(c.title)}</b>${c.fog ? ' <span class="muted">(clears it from Not yet specified)</span>' : ''}` : `Rule out of scope: <b>${e(c.title)}</b> <span class="muted">(${e(c.why)})</span>`}</label>`).join('')}` : ''}
      ${ub.length ? `<div class="muted small">Resolving unblocks: ${ub.map((o) => e(o.title)).join(', ')}</div>` : ''}
      <button class="good" ${act('resolve', t.id)}>Resolve & close</button>
    </div>`;
}

function closedBody(s, t) {
  if (t.outOfScope) return `<div class="note">Ruled out of scope.</div>`;
  const r = t.resolution;
  return `<div class="box"><div class="lbl">Resolved by ${MEMBERS[r.by]}</div><div>${e(r.answer)}</div>
    ${t.research ? `<div class="muted small">From Run ${t.research.runId}</div>` : ''}</div>`;
}

function ruleOutBox(t) {
  return `<details class="small" style="margin-top:10px"><summary class="muted">Past the Destination?</summary>
    <input id="why-${t.id}" placeholder="Why it's out of scope"><button ${act('ruleOut', t.id)}>Rule out of scope</button></details>`;
}

function briefCard(s, b) {
  const status = { pending: '', raised: `<span class="pill Queued">${b.runId} · ${b.runState}</span>`, discarded: '<span class="pill Cancelled">Discarded</span>' }[b.status];
  return `<div class="box brief ${b.status}">
      <div class="row" style="justify-content:space-between"><b>${e(b.title)}</b>${status}</div>
      <div class="muted small">${b.loop} · ${b.workspace}</div>
      <div style="margin:6px 0">${e(b.request)}</div>
      <div class="small muted">Decisions from: ${b.from.map((id) => `<a ${act('openTicket', `${s.variant}:${id}`)}>${e(tk(s, id).title)}</a>`).join(' · ')}</div>
      ${b.status === 'pending' ? `<div class="row" style="margin-top:8px"><button>Edit</button><button class="ghost" ${act('discardBrief', b.id)}>Discard</button><span style="flex:1"></span><button class="good" ${act('raiseBrief', b.id)}>Approve & raise</button></div>` : ''}
    </div>`;
}

function endOfMap(s) {
  if (s.map.state === 'Open') {
    const n = openCount(s);
    return n ? `<span class="muted">${n} open Ticket${n > 1 ? 's' : ''} left before Briefs can be drafted.</span>`
      : `<button class="primary" ${act('draftBriefs')}>Every Ticket is closed · Draft Briefs</button>`;
  }
  const pending = s.briefs.filter((b) => b.status === 'pending').length;
  return `${s.map.state === 'Closed' ? '<div class="note ok">Map closed. Its Runs link back here.</div>' : ''}
    ${s.briefs.map((b) => briefCard(s, b)).join('')}
    ${pending > 1 ? `<button class="good" ${act('raiseAll')}>Raise all pending (${pending})</button>` : ''}`;
}

function shellNav(active) {
  const items = [['+', 'Raise'], ['▶', 'Runs'], ['✉', 'Inbox'], ['◇', 'Maps'], ['⚙', 'Loops']];
  return `<nav class="nav"><div class="logo">∞</div>${items.map(([i, l]) => `<button class="${l === active ? 'on' : ''}"><span class="big">${i}</span>${l}${l === 'Inbox' ? '<span class="badge">1</span>' : ''}</button>`).join('')}</nav>`;
}
