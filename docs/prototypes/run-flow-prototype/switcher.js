// PROTOTYPE — floating variant switcher plus fake-Run controls. Not part of any design.

const KEYS = Object.keys(VARIANTS);

function setVariant(v) {
  const url = new URL(location.href);
  url.searchParams.set('variant', v);
  history.replaceState(null, '', url);
  update((s) => { s.variant = v; });
}

function cycle(step) {
  const i = KEYS.indexOf(state.variant);
  setVariant(KEYS[(i + step + KEYS.length) % KEYS.length]);
}

function stateLine(s) {
  if (!s.run) return s.grill.started ? `Grilling ${s.grill.turn}/${GRILL.length}${s.grill.done ? ' · Brief ready' : ''}` : 'No Run yet';
  const r = s.run;
  const where = r.cur >= 0 ? `${curStep(r).name} pass ${curPass(r).n}` : 'pre-step';
  return `${r.id} ${runStateLabel(r)} · ${where} · $${r.cost.toFixed(2)} · tick ${s.sim.i}/${SCRIPT.length} · Needs-you ${needsCount(s)}`;
}

function renderSwitcher() {
  const s = state;
  document.getElementById('proto-bar').innerHTML = `
    <button data-proto="prev">◀</button>
    <b>${s.variant} · ${VARIANTS[s.variant].name}</b>
    <button data-proto="next">▶</button>
    <span class="sep"></span>
    <button data-proto="auto">${s.sim.auto ? '⏸ auto' : '▶ auto'}</button>
    <button data-proto="step" title="Advance the fake Run one event">⏭</button>
    <button data-proto="reset">↺</button>
    <span class="sep"></span>
    <span class="state">${e(stateLine(s))}</span>`;
}

document.getElementById('proto-bar').addEventListener('click', (evt) => {
  const b = evt.target.closest('[data-proto]');
  if (!b) return;
  const cmd = b.dataset.proto;
  if (cmd === 'prev') cycle(-1);
  if (cmd === 'next') cycle(1);
  if (cmd === 'auto') update((s) => { s.sim.auto = !s.sim.auto; });
  if (cmd === 'step') tick();
  if (cmd === 'reset') { const v = state.variant; state = initialState(); state.variant = v; render(); }
});

document.addEventListener('keydown', (evt) => {
  const t = evt.target;
  if (t.matches && t.matches('input, textarea, select, [contenteditable]')) return;
  if (evt.key === 'ArrowLeft') cycle(-1);
  if (evt.key === 'ArrowRight') cycle(1);
});

state.variant = KEYS.includes(new URLSearchParams(location.search).get('variant')) ? new URLSearchParams(location.search).get('variant') : 'A';
render();
