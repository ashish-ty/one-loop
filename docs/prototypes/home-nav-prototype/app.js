// PROTOTYPE — in-memory state, routing, and the screens every variant shares.
// Variants own the shell (nav) and the home page; the screens behind the nav are already
// decided elsewhere, so they render here as light stubs that are the same in every variant.

const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const act = (action, arg = '') => `data-action="${action}" data-arg="${e(arg)}"`;
const go = (screen, id = '') => act('go', `${screen}:${id}`);

const VARIANTS = {};
const ROLES = ['Contributor', 'Builder', 'Admin'];
const RANK = { Contributor: 0, Builder: 1, Admin: 2 };

function initialState() {
  return { variant: 'A', role: 'Contributor', dataset: 'busy', route: { screen: 'home', id: '' }, raise: null, convFilter: 'all', runsFilter: 'mine', inboxSel: null, wsSel: null, history: [] };
}

let state = initialState();

function update(fn) {
  const next = structuredClone(state);
  fn(next);
  state = next;
  render();
}

// ---------- Derived data ----------

const D = (s) => (s.dataset === 'busy' ? BUSY : NEW);
const can = (s, role) => RANK[s.role] >= RANK[role];
const runById = (s, id) => D(s).runs.find((r) => r.id === id);
const myRuns = (s) => D(s).runs.filter((r) => r.owner === 'you');
const liveRuns = (runs) => runs.filter((r) => ['Running', 'Queued', 'Starting', 'Paused'].includes(r.state));
const inboxFor = (s) => D(s).inbox.filter((i) => !i.role || can(s, i.role));
const needs = (s) => inboxFor(s).filter((i) => i.tier === 'needs');
const fyi = (s) => inboxFor(s).filter((i) => i.tier === 'fyi');
const unfinished = (s) => D(s).conversations.filter((c) => c.state === 'unfinished');
const myMaps = (s) => D(s).maps.filter((m) => m.owner === 'you');

function runStateLabel(r) { return r.reason ? `${r.state} (${r.reason})` : r.state; }
function pill(r) { return `<span class="pill ${r.state}">${e(runStateLabel(r))}</span>`; }
function badge(n) { return n ? `<span class="badge">${n}</span>` : ''; }

// The nav items every variant draws from. `who` gates by Role; `count` feeds badges.
function navItems(s) {
  return [
    { key: 'inbox', label: 'Inbox', icon: '✉', count: needs(s).length, badge: true },
    { key: 'runs', label: 'Runs', icon: '▶', count: liveRuns(myRuns(s)).length },
    { key: 'conversations', label: 'Conversations', icon: '💬', count: unfinished(s).length },
    { key: 'maps', label: 'Maps', icon: '◈', count: myMaps(s).length },
    { key: 'loops', label: 'Loops', icon: '↻' },
    { key: 'environments', label: 'Environments', icon: '⛁' },
    { key: 'workspaces', label: 'Workspaces', icon: '▣', who: 'Builder' },
    { key: 'admin', label: 'Admin', icon: '⚙', who: 'Admin' },
  ].filter((n) => !n.who || can(s, n.who));
}

// ---------- Actions ----------

const ACTIONS = {
  go: (s, arg) => { const [screen, id] = arg.split(':'); s.history.push(s.route); s.route = { screen, id }; s.raise = null; },
  back: (s) => { s.route = s.history.pop() || { screen: 'home', id: '' }; },
  raise: (s, arg) => { s.raise = { request: readInput(arg) || '', ws: s.wsSel || D(s).lastWorkspace }; },
  closeRaise: (s) => { s.raise = null; },
  goUnfinished: (s) => { s.convFilter = 'unfinished'; ACTIONS.go(s, 'conversations:'); },
  ws: (s, arg) => { s.wsSel = arg; ACTIONS.go(s, 'home:'); },
  set: (s, arg, el) => { s[arg] = el.dataset.val ?? el.value; },
  answer: (s, arg) => { const d = D(s); const i = d.inbox.findIndex((x) => x.id === arg); if (i >= 0) d.inbox.splice(i, 1); },
};

function readInput(id) { const el = id && document.getElementById(id); return el ? el.value : ''; }

// ---------- Shared screens (stubs of decided screens) ----------

function stubNote(text, ticket) {
  return `<div class="stubnote">Stub. ${e(text)}${ticket ? ` Decided in <i>${e(ticket)}</i>.` : ''}</div>`;
}

function runRow(s, r, opts = {}) {
  return `<tr ${go('run', r.id)} class="click">
    <td class="mono">${r.id}</td><td><b>${e(r.title)}</b><div class="muted small">${e(r.loop)} · ${e(r.ws)}</div></td>
    <td>${pill(r)}</td><td class="muted">${e(r.step)}</td>
    ${opts.owner ? `<td>${e(r.owner)}</td>` : ''}<td class="mono">$${r.cost.toFixed(2)}</td><td class="muted">${e(r.age)}</td></tr>`;
}

function emptyBox(title, body, cta) {
  return `<div class="empty"><b>${e(title)}</b><div class="muted">${e(body)}</div>${cta || ''}</div>`;
}

const SCREENS = {
  inbox: (s) => {
    const items = inboxFor(s);
    const sel = items.find((i) => i.id === s.inboxSel) || items[0];
    const list = (tier, label) => `<div class="sect">${label}</div>` + (items.filter((i) => i.tier === tier).map((i) => `
      <div class="li ${sel && sel.id === i.id ? 'sel' : ''}" data-action="set" data-arg="inboxSel" data-val="${i.id}">
        <b>${e(i.title)}</b><div class="muted small">${i.runId ? e(i.runId) + ' · ' : ''}${e(i.at)} ago</div></div>`).join('') || '<div class="muted small pad">Nothing.</div>');
    return `<h1>Inbox</h1>${stubNote('Two-tier list + detail.', 'How should raising a Run, watching it live, and the Inbox look?')}
      ${items.length ? `<div class="split"><div class="list">${list('needs', 'Needs you')}${list('fyi', 'FYI')}</div>
      <div class="detail">${sel ? `<h2>${e(sel.title)}</h2><p>${e(sel.body)}</p>${sel.runId ? `<a ${go('run', sel.runId)}>Open ${sel.runId} →</a>` : ''}
      <div class="row">${(sel.options || ['Mark seen']).map((o) => `<button ${act('answer', sel.id)}>${e(o)}</button>`).join('')}</div>` : ''}</div></div>`
      : emptyBox('Nothing needs you', 'Approvals, questions and budget asks from your Runs land here.')}`;
  },
  runs: (s) => {
    const all = D(s).runs;
    const rows = s.runsFilter === 'mine' ? myRuns(s) : all;
    return `<h1>Runs</h1>${stubNote('List of Runs; each opens the decided Run page.')}
      <div class="row">${['mine', 'everyone'].map((f) => `<button class="${s.runsFilter === f ? 'on' : ''}" data-action="set" data-arg="runsFilter" data-val="${f}">${f === 'mine' ? 'Mine' : 'Everyone'}</button>`).join('')}</div>
      ${rows.length ? `<table>${rows.map((r) => runRow(s, r, { owner: true })).join('')}</table>` : emptyBox('No Runs yet', 'Raise one to see it here.', `<button class="primary" ${act('raise')}>Raise a Run</button>`)}`;
  },
  run: (s, id) => {
    const r = runById(s, id) || { id, title: 'Older Run', loop: '—', ws: '—', state: 'Done', reason: '', step: '—', owner: 'you', cost: 0 };
    return `<div class="muted small"><a ${act('back')}>← back</a></div>
      <h1><span class="mono">${r.id}</span> ${e(r.title)} ${pill(r)}</h1>
      <div class="muted">${e(r.loop)} · ${e(r.ws)} · Owner ${e(r.owner)}</div>
      ${stubNote('Run page: step/pass tree · raw live log · right rail (Inbox item, meters, Proposals, PR, Steering, Brief).', 'How should raising a Run, watching it live, and the Inbox look?')}
      <div class="runstub"><div>Steps &amp; passes</div><div>Live activity log</div><div>Rail</div></div>`;
  },
  conversations: (s) => {
    const all = D(s).conversations;
    const rows = s.convFilter === 'unfinished' ? all.filter((c) => c.state === 'unfinished') : all;
    return `<h1>Conversations</h1>${stubNote('Drafts is the Unfinished filter, not its own record.', 'How does the Raise wizard handle Loop choice, several Briefs, Map proposals, and skipping?')}
      <div class="row">${[['all', 'All'], ['unfinished', `Unfinished (${unfinished(s).length})`]].map(([f, l]) => `<button class="${s.convFilter === f ? 'on' : ''}" data-action="set" data-arg="convFilter" data-val="${f}">${l}</button>`).join('')}</div>
      ${rows.length ? `<table>${rows.map((c) => `<tr class="click" ${act('raise')}><td><b>${e(c.title)}</b></td><td>${c.state === 'unfinished' ? `<span class="pill Paused">Unfinished · ${c.turns} turns</span>` : `<span class="pill Done">Raised ${c.raised.join(', ')}</span>`}</td><td class="muted">${e(c.age)}</td></tr>`).join('')}</table>`
        : emptyBox('No Conversations', 'Every Raise starts one. Unfinished ones wait here.')}`;
  },
  maps: (s) => `<h1>Maps</h1>${stubNote('Map list; a Map opens to its Destination and Tickets.')}
      ${D(s).maps.length ? `<table>${D(s).maps.map((m) => `<tr><td><b>${e(m.title)}</b><div class="muted small">${e(m.owner)}</div></td><td>${m.closed}/${m.open + m.closed} Tickets closed</td><td>${m.frontier} ready</td><td class="muted">${m.runs} Runs raised</td></tr>`).join('')}</table>`
        : emptyBox('No Maps', 'Grilling proposes a Map when a request is too big for one Run.')}`,
  loops: (s) => `<h1>Loops</h1>${stubNote('Catalog + Personal Loops; Builders also see the Loop builder.')}
      ${can(s, 'Builder') ? `<div class="row"><button class="primary">New Catalog Loop</button></div>` : ''}
      <table>${LOOPS.map((l) => `<tr><td><b>${e(l.name)}</b></td><td><span class="pill">${l.where}</span></td><td class="muted">Grilling ${l.grilling}</td><td class="muted">${l.runs} Runs</td><td><button ${act('raise')}>Raise</button></td></tr>`).join('')}</table>`,
  environments: (s) => `<h1>Environments</h1>${stubNote('Shared Compose stacks and their deploy queues.')}
      <table>${ENVIRONMENTS.map((en) => `<tr><td><b>${en.name}</b></td><td>${en.holder ? `Held by <span class="mono">${en.holder}</span>` : '<span class="muted">Free</span>'}</td><td>${en.waiting} waiting</td><td class="muted">${en.health}</td></tr>`).join('')}</table>`,
  workspaces: (s) => `<h1>Workspaces</h1>${stubNote('Workspace list; each opens the Workspace editor (still in the fog).')}
      <table>${WORKSPACES.map((w) => `<tr><td><b>${w.name}</b><div class="muted small">${w.repos.join(', ')}</div></td><td>${w.snapshot === 'ready' ? `<span class="pill Done">Snapshot ready</span>` : '<span class="pill Failed">Snapshot failed</span>'}</td><td class="muted">built ${w.builtAgo} ago</td><td class="muted">${w.size}</td></tr>`).join('')}</table>`,
  admin: () => `<h1>Admin</h1>${stubNote('Members & Invites · Repositories · Environments · Harness credentials · Status page.', 'How is an Instance upgraded, backed up, retained, and monitored?')}
      <div class="tiles">${['Members & Invites', 'Repositories', 'Environments', 'Harness credentials', 'Status'].map((t) => `<div class="tile">${t}</div>`).join('')}</div>`,
};

function raiseOverlay(s) {
  if (!s.raise) return '';
  return `<div class="overlay"><div class="wizard">
    <div class="row between"><b>Raise a Run</b><button class="ghost" ${act('closeRaise')}>✕ Close</button></div>
    ${stubNote('Full-screen wizard: Loop picker → Grilling one question at a time → Brief review.', 'How does the Raise wizard handle Loop choice, several Briefs, Map proposals, and skipping?')}
    ${s.raise.request ? `<div class="req">“${e(s.raise.request)}”</div>` : ''}
    <div class="muted small">Workspace: <b>${e(s.raise.ws)}</b></div>
    <div class="cards"><div class="card hi">✨ Let Grilling choose</div>${LOOPS.slice(0, 7).map((l) => `<div class="card">${e(l.name)}<div class="muted small">${l.where}</div></div>`).join('')}</div>
  </div></div>`;
}

// ---------- Render + event wiring ----------

function render() {
  const values = [...document.querySelectorAll('#app input[id], #app textarea[id]')].map((el) => [el.id, el.value]);
  document.getElementById('app').innerHTML = VARIANTS[state.variant].render(state) + raiseOverlay(state);
  values.forEach(([id, v]) => { const el = document.getElementById(id); if (el) el.value = v; });
  renderSwitcher();
}

// Used by variants to draw the routed screen inside their shell.
function screen(s) {
  if (s.route.screen === 'home') return VARIANTS[s.variant].home(s);
  return `<div class="screen">${SCREENS[s.route.screen](s, s.route.id)}</div>`;
}

document.addEventListener('click', (evt) => {
  const el = evt.target.closest('[data-action]');
  if (!el || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
  evt.stopPropagation();
  update((s) => ACTIONS[el.dataset.action](s, el.dataset.arg, el));
});

document.addEventListener('keydown', (evt) => {
  const el = evt.target;
  if (evt.key === 'Enter' && el.dataset && el.dataset.submit) { evt.preventDefault(); document.getElementById(el.dataset.submit)?.click(); }
});
