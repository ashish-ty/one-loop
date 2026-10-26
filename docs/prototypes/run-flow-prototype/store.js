// PROTOTYPE — in-memory state, a scripted fake Run, and the actions every variant shares.
// update(fn) clones state, lets fn change the clone, then swaps it in and re-renders.

const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const act = (action, arg = '') => `data-action="${action}" data-arg="${e(arg)}"`;

function initialState() {
  return {
    variant: 'A',
    ui: {
      A: { inboxOpen: false, treeOpen: false, composer: 'grill', interrupt: false },
      B: { screen: 'raise', loopId: 'fix-bug', workspace: 'acme-web', sel: null, inboxSel: 'i-90', interrupt: false },
      C: { screen: 'home', wizard: null, rawLog: false, interrupt: false },
    },
    grill: { started: false, turn: 0, done: false, messages: [], brief: null },
    run: null,
    sim: { i: 0, auto: true, waiting: false },
    inbox: structuredClone(SEED_INBOX),
    runs: structuredClone(SEED_RUNS),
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

// ---------- Grilling ----------

function newBrief(request) {
  return {
    request, loop: 'Fix a bug', loopVersion: 7, workspace: 'acme-web',
    inputs: { Symptom: '', Acceptance: '' }, decisions: [],
    assumptions: [],
  };
}

function startGrill(s, request) {
  const text = request.trim() || DEFAULT_REQUEST;
  s.grill = { started: true, turn: 0, done: false, brief: newBrief(text),
    messages: [{ who: 'member', text }, { who: 'agent', text: GRILL[0].q, chips: GRILL[0].chips }] };
}

function grillAnswer(s, answer) {
  const g = s.grill;
  if (!g.started || g.done || !answer.trim()) return;
  g.messages.forEach((m) => { m.chips = null; });
  g.messages.push({ who: 'member', text: answer });
  GRILL[g.turn].apply(g.brief, answer);
  g.turn += 1;
  if (g.turn < GRILL.length) {
    g.messages.push({ who: 'agent', text: GRILL[g.turn].q, chips: GRILL[g.turn].chips });
  } else {
    g.done = true;
    g.brief.assumptions = ['Only the web app (acme/web) is affected.', 'No change to server-side session lifetime.'];
    g.messages.push({ who: 'agent', text: GRILL_CLOSE, brief: true });
  }
}

// ---------- The fake Run ----------

function newRun(brief) {
  const loop = LOOPS.find((l) => l.name === brief.loop);
  return {
    id: 'R-142', title: 'Session logout while active', loop: loop.name, version: loop.version,
    workspace: brief.workspace, owner: 'you', brief,
    state: 'Queued', reason: '', cost: 0, minutes: 0, stopRules: loop.stopRules,
    system: [], // events before the first step (queue, container, start steps)
    steps: loop.steps.map((st) => ({ ...st, status: 'pending', passes: [] })),
    cur: -1, itemId: null, pr: null, proposals: [],
  };
}

const curStep = (r) => r.steps[r.cur];
const curPass = (r) => { const st = curStep(r); return st && st.passes[st.passes.length - 1]; };

function ev(s, kind, text, plain) {
  const r = s.run;
  const target = curPass(r) ? curPass(r).events : r.system;
  target.push({ kind, text, plain: plain || text, t: `${String(Math.floor(r.minutes)).padStart(2, '0')}:${String(Math.round((r.minutes % 1) * 60)).padStart(2, '0')}` });
  r.cost = Math.round((r.cost + (kind === 'tool' || kind === 'think' ? 0.07 : 0.01)) * 100) / 100;
}

function startStep(s, key) {
  const r = s.run;
  r.cur = r.steps.findIndex((st) => st.key === key);
  curStep(r).status = 'running';
  curStep(r).passes.push({ n: 1, status: 'running', events: [] });
}

function nextPass(s) {
  const st = curStep(s.run);
  st.status = 'running';
  st.passes.push({ n: st.passes.length + 1, status: 'running', events: [] });
}

function proof(s, ok, text) {
  const st = curStep(s.run);
  const p = curPass(s.run);
  ev(s, ok ? 'proof-pass' : 'proof-fail', `Proof ${ok ? 'passed' : 'failed'}: ${text}`);
  p.status = ok ? 'passed' : 'failed';
  st.status = ok ? 'passed' : 'failed';
}

function setRunState(s, st, reason = '') { s.run.state = st; s.run.reason = reason; }

function pauseForItem(s, item) {
  const id = `i-${100 + s.inbox.length}`;
  s.inbox.unshift({ id, runId: s.run.id, loop: s.run.loop, runTitle: s.run.title, tier: 'needs', status: 'open', at: 'now', ...item });
  s.run.itemId = id;
  setRunState(s, 'Paused', 'inbox');
  s.sim.waiting = true;
  ev(s, 'system', `Paused: waiting for you in the Inbox (${item.title})`, 'Waiting for you in the Inbox.');
}

// Each entry is one tick of the fake Run.
const SCRIPT = [
  (s) => { ev(s, 'system', 'Queued in the Run queue (1st): needs 2 CPU · 4 GB', 'Waiting for room on the host.'); },
  (s) => { setRunState(s, 'Starting'); ev(s, 'system', 'Container started from Snapshot a1b2c3', 'Starting from the acme-web Snapshot.'); },
  (s) => { ev(s, 'system', 'Start steps: git checkout -b one-loop/r-142 ✓ · pnpm install --offline ✓', 'Start steps passed.'); },
  (s) => { setRunState(s, 'Running'); startStep(s, 'repro'); ev(s, 'think', 'Looking at how sessions are refreshed', 'Reading how sessions are refreshed.'); },
  (s) => ev(s, 'tool', 'read src/auth/session.ts', 'Reading session.ts.'),
  (s) => ev(s, 'tool', 'edit test/auth/session.test.ts (+24)', 'Writing a test that stays active for 31 minutes.'),
  (s) => ev(s, 'tool', 'bash pnpm vitest test/auth/session.test.ts → 1 failed', 'The new test fails, as it should on main.'),
  (s) => proof(s, true, 'new test "refreshes token on activity" fails on main'),
  (s) => { startStep(s, 'fix'); ev(s, 'think', 'Refresh is scheduled once at login and never on activity', 'Found it: the refresh is scheduled once at login.'); },
  (s) => ev(s, 'tool', 'edit src/auth/session.ts (+18 −6)', 'Changing session.ts to refresh on activity.'),
  (s) => ev(s, 'tool', 'bash pnpm test → 2 failed of 312', 'Running the full suite: 2 tests fail.'),
  (s) => proof(s, false, 'pnpm test: 2 failed (idle-timeout.test.ts)'),
  (s) => { nextPass(s); ev(s, 'system', 'Feedback from pass 1: 2 failing tests in idle-timeout.test.ts', 'Starting pass 2 with the failures as feedback.'); },
  (s) => ev(s, 'tool', 'read test/auth/idle-timeout.test.ts', 'Reading the idle-timeout tests.'),
  (s) => pauseForItem(s, {
    kind: 'answer', title: 'Answer a question',
    body: 'idle-timeout.test.ts expects a logout after 30 minutes idle. My change counts background polling as activity, so idle tabs never log out.',
    question: 'Should "activity" mean only user input, or any request including background polling?',
    options: ['Only user input (clicks, keys, scroll)', 'Any request, polling included'],
  }),
  (s) => ev(s, 'tool', 'edit src/auth/activity.ts (+31)', 'Tracking user input as activity.'),
  (s) => ev(s, 'tool', 'bash pnpm test → 312 passed', 'Full suite passes.'),
  (s) => proof(s, true, 'pnpm test: 312 passed'),
  (s) => { startStep(s, 'review'); ev(s, 'tool', 'bash pnpm lint → clean', 'Lint is clean.'); },
  (s) => ev(s, 'system', 'Judge checking the diff against: "no behaviour change outside auth"; "tests cover idle and active cases"', 'A Judge is reviewing the diff.'),
  (s) => proof(s, true, 'Judge: meets 2 of 2 criteria'),
  (s) => {
    startStep(s, 'pr');
    ev(s, 'tool', 'submit_output (PR title and body)', 'Writing the PR description.');
    s.run.proposals = ['Push branch one-loop/r-142 to acme/web', 'Open a PR into main: "Refresh session on user activity"'];
    ev(s, 'tool', 'propose git.push · propose pr.open', 'Asking to push and open a PR.');
  },
  (s) => pauseForItem(s, {
    kind: 'approve', title: 'Approve',
    body: 'Refresh the session token on user input (clicks, keys, scroll), so active users stay logged in. Idle tabs still log out after 30 minutes. 3 files changed, +73 −6; 2 new tests.',
    proposals: s.run.proposals,
    options: ['Approve', 'Reject with feedback'],
  }),
  (s) => ev(s, 'gated', 'one-loop pushed one-loop/r-142 to acme/web', 'Pushed the branch.'),
  (s) => {
    ev(s, 'gated', 'one-loop opened PR #482 into main', 'Opened PR #482.');
    proof(s, true, 'Owner approved');
    s.run.pr = { n: 482, title: 'Refresh session on user activity', repo: 'acme/web', branch: 'one-loop/r-142', files: 3, plus: 73, minus: 6, checks: 'running' };
  },
  (s) => {
    setRunState(s, 'Done');
    s.run.pr.checks = 'passing';
    s.inbox.unshift({ id: 'i-done', runId: 'R-142', loop: s.run.loop, runTitle: s.run.title, tier: 'fyi', kind: 'done', status: 'open', at: 'now',
      title: 'Done: PR #482 opened', body: 'acme/web · 3 files changed · checks passing.' });
  },
];

const PR_STEP_INDEX = SCRIPT.findIndex((f) => f.toString().includes("startStep(s, 'pr')"));
const TERMINAL = ['Done', 'Failed', 'Cancelled'];

function tick() {
  if (!state.run || state.sim.waiting || TERMINAL.includes(state.run.state)) return;
  if (state.sim.i >= SCRIPT.length) return;
  update((s) => {
    s.run.minutes += 0.7;
    SCRIPT[s.sim.i](s);
    s.sim.i += 1;
  });
}

setInterval(() => { if (state.sim.auto) tick(); }, 1400);

// ---------- Actions (shared by all variants) ----------

const ACTIONS = {
  nav: (s, arg) => { const [v, screen] = arg.split(':'); s.ui[v].screen = screen; },
  set: (s, arg, el) => { const [v, key] = arg.split(':'); s.ui[v][key] = el.type === 'checkbox' ? el.checked : (el.dataset.val ?? el.value); },
  toggle: (s, arg) => { const [v, key] = arg.split(':'); s.ui[v][key] = !s.ui[v][key]; },
  startGrill: (s, arg) => startGrill(s, readInput(arg)),
  grillAnswer: (s, arg, el) => grillAnswer(s, el.dataset.val ?? readInput(arg)),
  briefEdit: (s, arg, el) => {
    const [kind, key] = arg.split(':');
    if (kind === 'input') s.grill.brief.inputs[key] = el.value;
    else s.grill.brief[key] = el.value;
  },
  raise: (s) => {
    s.run = newRun(s.grill.brief);
    s.sim = { ...s.sim, i: 0, waiting: false };
    s.runs.unshift({ id: 'R-142', loop: 'Fix a bug', title: 'Session logout while active', owner: 'you', live: true });
    s.ui.A.composer = 'steer';
    s.ui.B.screen = 'run';
    s.ui.C.screen = 'run';
    s.ui.C.wizard = null;
  },
  answer: (s, arg, el) => resolveItem(s, arg, el.dataset.val),
  steer: (s, arg) => {
    const [v, id] = arg.split(':');
    const text = readInput(id);
    if (!text.trim() || !s.run) return;
    const interrupt = s.ui[v].interrupt && s.run.state === 'Running';
    ev(s, 'steer', `Steering note: "${text}"${interrupt ? ' (interrupted the current turn)' : ' (reaches the Harness at its next turn)'}`, `You steered: "${text}"`);
    if (interrupt) ev(s, 'system', `Current turn cancelled; re-prompting ${curStep(s.run)?.name ?? 'the step'} with your note`);
    s.ui[v].interrupt = false;
  },
  cancel: (s) => {
    if (!s.run || TERMINAL.includes(s.run.state)) return;
    setRunState(s, 'Cancelled');
    ev(s, 'system', 'Cancelled by you. Pending Proposals dropped.');
    s.inbox.forEach((i) => { if (i.id === s.run.itemId && i.status === 'open') { i.status = 'resolved'; i.resolution = 'Run cancelled'; } });
  },
};

function resolveItem(s, id, choice) {
  const item = s.inbox.find((i) => i.id === id);
  if (!item || item.status !== 'open') return;
  item.status = 'resolved';
  item.resolution = choice || 'Seen';
  if (item.tier === 'fyi' || !s.run || item.runId !== s.run.id) return;
  if (item.kind === 'answer') ev(s, 'member', `You answered: "${choice}"`, `You answered: "${choice}"`);
  if (item.kind === 'approve' && choice !== 'Approve') {
    const feedback = readInput('rejectFeedback') || 'Please also mention the idle-logout behaviour in the PR body.';
    item.resolution = `Rejected: "${feedback}"`;
    proof(s, false, `Owner rejected: "${feedback}"`);
    nextPass(s);
    ev(s, 'system', 'Feedback from your rejection sent; rewriting the output', 'Rewriting the PR description with your feedback.');
    s.sim.i = PR_STEP_INDEX + 1; // re-run the approval
  } else if (item.kind === 'approve') {
    ev(s, 'member', 'You approved: push and open PR');
  }
  s.run.itemId = null;
  setRunState(s, 'Running');
  s.sim.waiting = false;
}

// ---------- Rendering and event wiring ----------

function readInput(id) { const el = document.getElementById(id); return el ? el.value : ''; }

function render() {
  const active = document.activeElement;
  const keep = active && active.id ? { id: active.id, value: active.value, start: active.selectionStart, end: active.selectionEnd } : null;
  const values = [...document.querySelectorAll('#app input[id], #app textarea[id]')].map((el) => [el.id, el.value]);
  const scrolls = [...document.querySelectorAll('[data-scroll]')].map((el) => [el.dataset.scroll, el.scrollTop, el.scrollHeight - el.scrollTop - el.clientHeight < 40]);

  document.getElementById('app').innerHTML = VARIANTS[state.variant].render(state);

  values.forEach(([id, v]) => { const el = document.getElementById(id); if (el && el.type !== 'checkbox') el.value = v; });
  scrolls.forEach(([key, top, atBottom]) => { const el = document.querySelector(`[data-scroll="${key}"]`); if (el) el.scrollTop = atBottom ? el.scrollHeight : top; });
  if (keep) { const el = document.getElementById(keep.id); if (el) { el.focus(); try { el.setSelectionRange(keep.start, keep.end); } catch (_) { /* not a text field */ } } }
  renderSwitcher();
}

function clearInput(arg) { const el = document.getElementById(arg); if (el) el.value = ''; }

document.addEventListener('click', (evt) => {
  const el = evt.target.closest('[data-action]');
  if (!el || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return;
  const { action, arg } = el.dataset;
  if (window.PROTO_ACTIONS?.[action]) return window.PROTO_ACTIONS[action](arg, el);
  update((s) => ACTIONS[action](s, arg, el));
  if (['startGrill', 'grillAnswer', 'steer'].includes(action) && !el.dataset.val) clearInput(arg.split(':').pop());
});

document.addEventListener('change', (evt) => {
  const el = evt.target.closest('[data-action]');
  if (!el || !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
  update((s) => ACTIONS[el.dataset.action](s, el.dataset.arg, el));
});

document.addEventListener('keydown', (evt) => {
  if (evt.key !== 'Enter' || evt.shiftKey) return;
  const el = evt.target;
  const submit = el.dataset && el.dataset.submit;
  if (!submit) return;
  evt.preventDefault();
  document.getElementById(submit)?.click();
});

// ---------- Small shared view helpers (not layout) ----------

const STATUS_ICON = { pending: '○', running: '◐', passed: '✓', failed: '✗' };
const KIND_ICON = { tool: '›', think: '…', system: '•', 'proof-pass': '✓', 'proof-fail': '✗', gated: '⇪', steer: '➜', member: '☺' };

function runStateLabel(r) { return r.reason ? `${r.state} (${r.reason})` : r.state; }
function openItemFor(s, runId) { return s.inbox.find((i) => i.runId === runId && i.status === 'open' && i.tier === 'needs'); }
function needsCount(s) { return s.inbox.filter((i) => i.tier === 'needs' && i.status === 'open').length; }
function allEvents(r) { return [...r.system, ...r.steps.flatMap((st) => st.passes.flatMap((p) => p.events))]; }
function lastEvent(r) { const all = allEvents(r); return all[all.length - 1]; }
