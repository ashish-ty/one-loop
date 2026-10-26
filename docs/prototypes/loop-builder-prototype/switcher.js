// PROTOTYPE — floating variant switcher plus scenario controls (which Loop, which Role, where it opens). Not part of any design.

const KEYS = Object.keys(VARIANTS);

function syncUrl(s) {
  const url = new URL(location.href);
  url.searchParams.set('variant', s.variant);
  url.searchParams.set('open', s.open);
  url.searchParams.set('role', s.role);
  url.searchParams.set('host', s.host);
  history.replaceState(null, '', url);
}

function cycle(dir) {
  const i = KEYS.indexOf(state.variant);
  update((s) => { s.variant = KEYS[(i + dir + KEYS.length) % KEYS.length]; s.ui.C.modal = ''; });
}

function stateLine(s) {
  const L = s.loop;
  return `${L.name} · ${L.where}${L.version ? ` v${L.version}` : ''}${s.dirty ? '*' : ''} · ${L.steps.length} steps · ${groups(L).length} repeating runs · ${errorCount(s)} errors${L.request ? ` · request ${L.request.status}` : ''} · as ${ME[s.role]}`;
}

function renderSwitcher() {
  const s = state;
  syncUrl(s);
  document.getElementById('proto-bar').innerHTML = `
    <button data-proto="prev">◀</button>
    <b>${s.variant} · ${VARIANTS[s.variant].name}</b>
    <button data-proto="next">▶</button>
    <span class="sep"></span>
    <select data-proto-set="open">${Object.entries(OPENABLE).map(([k, v]) => opt(k, s.open, v.label)).join('')}</select>
    <select data-proto-set="role">${Object.keys(ME).map((r) => opt(r, s.role, `${r} (${ME[r]})`)).join('')}</select>
    <select data-proto-set="host">${opt('page', s.host, 'Full page')}${opt('sheet', s.host, 'Raise side sheet')}</select>
    <button data-proto="reset" title="Start this scenario over">↺</button>
    <span class="sep"></span>
    <span class="state">${e(stateLine(s))}</span>`;
}

const bar = document.getElementById('proto-bar');
bar.addEventListener('click', (evt) => {
  const b = evt.target.closest('[data-proto]');
  if (!b) return;
  if (b.dataset.proto === 'prev') cycle(-1);
  if (b.dataset.proto === 'next') cycle(1);
  if (b.dataset.proto === 'reset') ACTIONS.open(state.open);
});
bar.addEventListener('change', (evt) => {
  const k = evt.target.dataset.protoSet;
  if (k === 'open') ACTIONS.open(evt.target.value);
  if (k === 'role') ACTIONS.role(evt.target.value);
  if (k === 'host') ACTIONS.host(evt.target.value);
});

document.addEventListener('keydown', (evt) => {
  const t = evt.target;
  if (t.matches && t.matches('input, textarea, select, [contenteditable]')) return;
  if (evt.key === 'ArrowLeft') cycle(-1);
  if (evt.key === 'ArrowRight') cycle(1);
});

(() => {
  const q = new URLSearchParams(location.search);
  const pickQ = (k, allowed, d) => (allowed.includes(q.get(k)) ? q.get(k) : d);
  state = initialState(pickQ('open', Object.keys(OPENABLE), 'new'), pickQ('role', Object.keys(ME), 'Builder'),
    pickQ('variant', KEYS, 'A'), pickQ('host', ['page', 'sheet'], 'page'));
  render();
})();
