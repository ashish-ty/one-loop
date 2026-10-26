// PROTOTYPE — floating variant switcher plus Role and data-set toggles. Not part of any design.

const KEYS = Object.keys(VARIANTS);

function setParam(key, value) {
  const url = new URL(location.href);
  url.searchParams.set(key, value);
  history.replaceState(null, '', url);
}

function cycle(step) {
  const v = KEYS[(KEYS.indexOf(state.variant) + step + KEYS.length) % KEYS.length];
  setParam('variant', v);
  update((s) => { s.variant = v; });
}

function renderSwitcher() {
  const s = state;
  const route = s.route.screen === 'home' ? 'home' : `${s.route.screen}${s.route.id ? ' ' + s.route.id : ''}`;
  document.getElementById('proto-bar').innerHTML = `
    <button data-proto="prev">◀</button>
    <b>${s.variant} · ${VARIANTS[s.variant].name}</b>
    <button data-proto="next">▶</button>
    <span class="sep"></span>
    <button data-proto="role" title="Cycle Role">${s.role}</button>
    <button data-proto="data" title="Toggle data set">${s.dataset === 'busy' ? 'Busy Instance' : 'Brand-new Member'}</button>
    <button data-proto="home">⌂</button>
    <span class="sep"></span>
    <span class="state">route: ${e(route)} · Needs-you ${needs(s).length} · live ${liveRuns(myRuns(s)).length} · unfinished ${unfinished(s).length}${s.raise ? ' · wizard open' : ''}</span>`;
}

document.getElementById('proto-bar').addEventListener('click', (evt) => {
  const b = evt.target.closest('[data-proto]');
  if (!b) return;
  const cmd = b.dataset.proto;
  if (cmd === 'prev') cycle(-1);
  if (cmd === 'next') cycle(1);
  if (cmd === 'role') update((s) => { s.role = ROLES[(ROLES.indexOf(s.role) + 1) % ROLES.length]; setParam('role', s.role); });
  if (cmd === 'data') update((s) => { s.dataset = s.dataset === 'busy' ? 'new' : 'busy'; setParam('data', s.dataset); });
  if (cmd === 'home') update((s) => { s.route = { screen: 'home', id: '' }; s.raise = null; });
});

document.addEventListener('keydown', (evt) => {
  const t = evt.target;
  if (t.matches && t.matches('input, textarea, select, [contenteditable]')) return;
  if (evt.key === 'ArrowLeft') cycle(-1);
  if (evt.key === 'ArrowRight') cycle(1);
});

{
  const q = new URLSearchParams(location.search);
  if (KEYS.includes(q.get('variant'))) state.variant = q.get('variant');
  if (ROLES.includes(q.get('role'))) state.role = q.get('role');
  if (['busy', 'new'].includes(q.get('data'))) state.dataset = q.get('data');
  render();
}
