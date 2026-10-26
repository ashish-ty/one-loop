// PROTOTYPE — in-memory state, actions and validation for the Loop builder prototype.
// Nothing persists; reload starts over. Every variant renders this same state.

const VARIANTS = {};
let state;

function e(v) { return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function act(cmd, arg = '') { return `data-act="${cmd}" data-arg="${e(arg)}"`; }
function bind(path) { return `data-set="${path}"`; }
function pick(cmd, prefix = '') { return `data-pick="${cmd}" data-prefix="${e(prefix)}"`; }
function setPath(o, path, val) { const ks = path.split('.'); const last = ks.pop(); ks.reduce((x, k) => x[k], o)[last] = val; }

function editable(s) { return s.loop.where !== 'Starter'; }
function can(s, what) {
  if (what === 'hide') return s.role === 'Admin';
  return s.role !== 'Contributor'; // catalog, grillingSetting, yaml
}
function idx(s, key) { return s.loop.steps.findIndex((st) => st.key === key); }
function hasDeploy(L) { return L.steps.some((st) => st.gated.some((g) => g.action === 'deploy')); }

// Runs of adjacent repeating steps: [{start, end}] by index.
function groups(L) {
  const out = [];
  L.steps.forEach((st, i) => {
    if (!st.repeats) return;
    const g = out[out.length - 1];
    if (g && g.end === i - 1) g.end = i; else out.push({ start: i, end: i });
  });
  return out;
}
function groupOf(L, i) { return groups(L).find((g) => i >= g.start && i <= g.end); }

// Fields a step may refer to: Loop inputs plus the outputs of earlier steps.
function fieldsBefore(L, i) {
  const f = L.inputs.map((inp) => ({ id: `input.${inp.name}`, label: `input · ${inp.name}` }));
  L.steps.slice(0, i).forEach((st) => st.output.forEach((o) => f.push({ id: `${st.key}.${o.name}`, label: `${st.name} · ${o.name}` })));
  return f;
}
function fieldLabel(L, id) {
  if (!id) return '';
  const [k, name] = id.split('.');
  if (k === 'input') return name;
  const st = L.steps.find((x) => x.key === k);
  return `${st ? st.name : k}.${name}`;
}

function issues(s) {
  const L = s.loop;
  const out = [];
  if (!L.steps.length) out.push({ level: 'error', text: 'A Loop needs at least one step.' });
  L.steps.forEach((st, i) => {
    const g = groupOf(L, i);
    const inner = g && i < g.end;
    const types = st.proofs.map((p) => p.type);
    if (!st.proofs.length && !inner) out.push({ level: 'error', key: st.key, text: `${st.name}: every step needs a Proof${g ? ' (the last step of a repeating run carries the run\'s Proof)' : ''}.` });
    if (types.includes('judge') && !types.includes('command') && !types.includes('schema')) out.push({ level: 'error', key: st.key, text: `${st.name}: a Judge never stands alone. Add a command or schema Proof; it runs first.` });
    if (types.includes('schema') && !st.output.length) out.push({ level: 'error', key: st.key, text: `${st.name}: a schema Proof needs at least one output field.` });
    st.proofs.forEach((p) => { if (p.type === 'command' && !p.useCheck && !p.cmd.trim()) out.push({ level: 'error', key: st.key, text: `${st.name}: the command Proof is empty.` }); });
    st.gated.filter((ga) => ga.action === 'handoff').forEach((ga) => {
      (HANDOFF_TARGETS[ga.to] || []).filter((n) => n.endsWith('*')).map((n) => n.slice(0, -1)).forEach((n) => {
        if (!ga.map?.[n]) out.push({ level: 'error', key: st.key, text: `${st.name}: the hand-off to ${ga.to} must fill its required input "${n}".` });
      });
    });
    if (st.gated.some((ga) => !ga.yes)) out.push({ level: 'warn', key: st.key, text: `${st.name}: ${st.gated.filter((ga) => !ga.yes).map((ga) => GATED[ga.action]).join(', ')} without asking the Owner.` });
  });
  if (hasDeploy(L) && L.where !== 'Catalog' && editable(s)) out.push({ level: 'info', text: 'This Loop deploys, and only Catalog Loops can deploy. Saving it as Personal sends Builders a Catalog request.' });
  if (hasDeploy(L) && L.where === 'Catalog') out.push({ level: 'info', text: 'An Admin must add this Loop to the Environment\'s allow list before its Runs can deploy.' });
  if (L.steps.some((st) => st.proofs.some((p) => p.type === 'command' && p.useCheck))) out.push({ level: 'info', text: 'Uses the Workspace Check command, so Raise refuses Workspaces that have none.' });
  return out;
}
function issuesFor(s, key) { return issues(s).filter((i) => i.key === key); }
function errorCount(s) { return issues(s).filter((i) => i.level === 'error').length; }

function initGrill(s) {
  if (s.loop.where === 'Starter') return { mode: 'readonly', turn: 0, done: true, messages: [{ who: 'agent', text: 'Starter Loops are read-only. Copy this one to edit it, and I can help change the copy.' }] };
  if (s.open === 'new' && !s.loop.copiedFrom) return { mode: 'new', turn: 0, done: false, messages: [{ who: 'agent', text: NEW_GRILL[0].q, chips: NEW_GRILL[0].chips }] };
  return { mode: 'edit', turn: 0, done: true, messages: [{ who: 'agent', text: 'Tell me what to change in this Loop and I will edit the draft. You save it.', chips: Object.keys(EDIT_SUGGESTIONS) }] };
}

function initialState(open = 'new', role = 'Builder', variant = 'A', host = 'page') {
  const s = { variant, role, host, open, loop: clone(OPENABLE[open].loop), dirty: false, sel: 'loop', flash: {}, toast: '', ui: { yaml: false, versions: false, declineNote: '', A: {}, B: { dock: true }, C: { modal: '' } } };
  if (open === 'new') s.dirty = true;
  s.loop.owner = s.loop.owner || ME[role];
  s.grill = initGrill(s);
  if (host === 'sheet') draftInWizard(s);
  return s;
}

// In the Raise wizard the wizard's own Grilling already drafted the new Loop, so the sheet opens on a full draft.
function draftInWizard(s) {
  if (s.open !== 'new' || s.loop.steps.length) return;
  NEW_GRILL.forEach((turn) => { if (turn.apply) turn.apply(s.loop, turn.chips[0], s.role); });
  s.grill = { mode: 'edit', turn: NEW_GRILL.length, done: true, messages: [{ who: 'agent', text: NEW_GRILL_CLOSE, chips: Object.keys(EDIT_SUGGESTIONS) }] };
}

function update(fn) {
  const next = clone(state);
  next.toast = '';
  next.flash = {};
  fn(next);
  state = next;
  render();
}
function edit(fn) { update((s) => { if (!editable(s)) return; fn(s); s.dirty = true; }); }

const ACTIONS = {
  select(key) { update((s) => { s.sel = key; if (s.variant === 'C') s.ui.C.modal = key; }); },
  close() { update((s) => { s.ui.C.modal = ''; }); },
  toggle(path) { update((s) => { setPath(s, path, !path.split('.').reduce((x, k) => x[k], s)); }); },
  addStep(at) {
    edit((s) => {
      const st = step('New step', { proofs: [{ type: 'schema' }], output: [{ name: 'result', type: 'text' }] });
      s.loop.steps.splice(Number(at), 0, st);
      s.sel = st.key; s.flash[st.key] = true;
      if (s.variant === 'C') s.ui.C.modal = st.key;
    });
  },
  removeStep(key) { edit((s) => { s.loop.steps.splice(idx(s, key), 1); s.sel = 'loop'; s.ui.C.modal = ''; }); },
  moveStep(arg) {
    const [key, d] = arg.split(':');
    edit((s) => {
      const i = idx(s, key); const j = i + Number(d);
      if (j < 0 || j >= s.loop.steps.length) return;
      const steps = s.loop.steps; [steps[i], steps[j]] = [steps[j], steps[i]];
    });
  },
  toggleRepeat(key) {
    edit((s) => {
      const st = s.loop.steps[idx(s, key)];
      st.repeats = !st.repeats;
      const g = groupOf(s.loop, idx(s, key));
      if (g && !s.loop.steps[g.start].maxPasses) s.loop.steps[g.start].maxPasses = STOP_DEFAULTS.passes;
    });
  },
  addProof(arg) {
    const [key, type] = arg.split(':');
    edit((s) => { s.loop.steps[idx(s, key)].proofs.push(type === 'command' ? { type, useCheck: true, cmd: '' } : type === 'judge' ? { type, criteria: '' } : { type }); });
  },
  removeProof(arg) { const [key, i] = arg.split(':'); edit((s) => { s.loop.steps[idx(s, key)].proofs.splice(Number(i), 1); }); },
  toggleGated(arg) {
    const [key, action] = arg.split(':');
    edit((s) => {
      const st = s.loop.steps[idx(s, key)];
      const at = st.gated.findIndex((g) => g.action === action);
      if (at >= 0) { st.gated.splice(at, 1); return; }
      st.gated.push(action === 'deploy' ? { action, yes: true, env: 'qa' } : action === 'handoff' ? { action, yes: true, to: 'Develop', map: {} } : { action, yes: true });
    });
  },
  addOutput(key) { edit((s) => { s.loop.steps[idx(s, key)].output.push({ name: 'field', type: 'text' }); }); },
  removeOutput(arg) { const [key, i] = arg.split(':'); edit((s) => { s.loop.steps[idx(s, key)].output.splice(Number(i), 1); }); },
  addInput() { edit((s) => { s.loop.inputs.push({ name: 'new_input', type: 'text', required: false }); s.flash.inputs = true; }); },
  removeInput(i) { edit((s) => { s.loop.inputs.splice(Number(i), 1); }); },
  grill(text) {
    update((s) => {
      const g = s.grill;
      if (g.mode === 'readonly') return;
      g.messages.forEach((m) => { delete m.chips; });
      g.messages.push({ who: 'member', text });
      if (g.mode === 'new' && !g.done) {
        const turn = NEW_GRILL[g.turn];
        const changed = turn.apply ? turn.apply(s.loop, text, s.role) : [];
        changed.forEach((k) => { s.flash[k] = true; });
        g.turn += 1;
        const nextQ = NEW_GRILL[g.turn];
        if (nextQ) g.messages.push({ who: 'agent', text: nextQ.q, chips: nextQ.chips, wrote: changed.length });
        else { g.done = true; g.mode = 'edit'; g.messages.push({ who: 'agent', text: NEW_GRILL_CLOSE, chips: Object.keys(EDIT_SUGGESTIONS), wrote: changed.length }); }
        s.dirty = true;
        return;
      }
      const sug = EDIT_SUGGESTIONS[text];
      if (!sug) { g.messages.push({ who: 'agent', text: '(Prototype: only the suggested changes are scripted.)', chips: Object.keys(EDIT_SUGGESTIONS) }); return; }
      sug.apply(s.loop).forEach((k) => { s.flash[k] = true; });
      s.dirty = true;
      g.messages.push({ who: 'agent', text: sug.reply(s), chips: Object.keys(EDIT_SUGGESTIONS).filter((c) => c !== text), wrote: 1 });
    });
  },
  save(kind) {
    update((s) => {
      const L = s.loop;
      const errs = issues(s).filter((i) => i.level === 'error');
      if (errs.length) { s.toast = `Can't save yet: ${errs[0].text}`; return; }
      const where = kind === 'catalog' ? 'Catalog' : 'Personal';
      L.version += 1; L.where = where;
      L.versions.unshift({ v: L.version, by: ME[s.role], at: 'just now', where, pinned: 0 });
      s.dirty = false;
      const tail = s.host === 'sheet' ? ' The Brief in the wizard now uses it.' : '';
      if (where === 'Catalog' && L.request && L.request.status === 'pending') {
        L.request.status = 'published';
        s.toast = `Published v${L.version} to the Catalog, which answers ${L.request.by}'s Catalog request. They get an Inbox item.${tail}`;
      } else if (where === 'Personal' && hasDeploy(L) && (!L.request || L.request.status !== 'pending')) {
        L.request = { by: ME[s.role], at: 'just now', note: '', status: 'pending' };
        s.toast = `Saved v${L.version} as a Personal Loop. It deploys, so a Catalog request went to every Builder's Inbox.${tail}`;
      } else s.toast = `Saved v${L.version} ${where === 'Catalog' ? 'to the Catalog' : 'as a Personal Loop'}.${tail}`;
    });
  },
  copy() {
    update((s) => {
      const from = `${s.loop.name} v${s.loop.version}`;
      s.loop = { ...clone(s.loop), name: `${s.loop.name} (copy)`, where: 'Draft', version: 0, versions: [], copiedFrom: from, owner: ME[s.role], hidden: false };
      s.dirty = true;
      s.grill = initGrill(s);
      s.toast = `Copied ${from}. It is an ordinary Loop now; save it as Personal${can(s, 'catalog') ? ' or publish it' : ''}.`;
    });
  },
  hide() { update((s) => { s.loop.hidden = !s.loop.hidden; s.toast = s.loop.hidden ? `${s.loop.name} is hidden from the Catalog. Runs already raised keep going.` : `${s.loop.name} is back in the Catalog.`; }); },
  publishRequest() {
    update((s) => {
      const L = s.loop;
      if (errorCount(s)) { s.toast = 'Fix the errors before publishing.'; return; }
      L.version += 1; L.where = 'Catalog';
      L.versions.unshift({ v: L.version, by: ME[s.role], at: 'just now', where: 'Catalog', pinned: 0, note: s.dirty ? 'published from a Catalog request, with edits' : 'published from a Catalog request' });
      L.request.status = 'published';
      s.dirty = false;
      s.toast = `Published v${L.version} to the Catalog. ${L.request.by} gets an Inbox item. Next: ask an Admin to add it to qa's allow list.`;
    });
  },
  declineRequest() {
    update((s) => {
      if (!s.ui.declineNote.trim()) { s.toast = 'Turning a request down needs a note for the Member.'; return; }
      s.loop.request.status = 'declined';
      s.loop.request.reply = s.ui.declineNote;
      s.toast = `Turned down. ${s.loop.request.by} gets your note in their Inbox; the Loop stays Personal.`;
    });
  },
  importYaml() { update((s) => { s.toast = 'Import is a stub in the prototype. It would load one Loop version as a new draft.'; }); },
  open(key) { state = initialState(key, state.role, state.variant, state.host); render(); },
  role(r) { state = initialState(state.open, r, state.variant, state.host); render(); },
  host(h) { update((s) => { s.host = h; if (h === 'sheet') draftInWizard(s); }); },
};

function toYaml(L) {
  const out = [`# one-loop Loop export · ${L.name} v${L.version}`, `name: ${L.name}`, `version: ${L.version}`, `grilling: ${L.grilling}`, `harness: ${L.harness}`, `model: ${L.model}`, 'inputs:'];
  L.inputs.forEach((i) => out.push(`  - { name: ${i.name}, type: ${i.type}, required: ${!!i.required} }`));
  const stop = Object.entries(L.stop).filter(([, v]) => v != null);
  if (stop.length) out.push('stop_rules:', ...stop.map(([k, v]) => `  ${k}: ${v}`));
  out.push('steps:');
  L.steps.forEach((st, i) => {
    out.push(`  - name: ${st.name}`);
    const g = groupOf(L, i);
    if (g) out.push(`    repeat: { with: [${L.steps.slice(g.start, g.end + 1).map((x) => x.name).join(', ')}], max_passes: ${L.steps[g.start].maxPasses} }`);
    if (st.harness !== 'Loop default') out.push(`    harness: ${st.harness}`);
    if (st.model !== 'Loop default') out.push(`    model: ${st.model}`);
    out.push('    prompt: |', ...String(st.prompt || '').split('\n').map((l) => `      ${l}`));
    if (st.output.length) out.push(`    output: { ${st.output.map((o) => `${o.name}: ${o.type}`).join(', ')} }`);
    if (st.proofs.length) out.push('    proof:', ...st.proofs.map((p) => `      - ${p.type === 'command' ? `command: ${p.useCheck ? '$CHECK' : JSON.stringify(p.cmd)}` : p.type === 'judge' ? `judge: ${JSON.stringify(p.criteria)}` : p.type}`));
    if (st.gated.length) out.push('    gated:', ...st.gated.map((g) => `      - { action: ${g.action}${g.env ? `, env: ${g.env}` : ''}${g.to ? `, to: ${g.to}` : ''}, ask_owner: ${g.yes} }`));
    if (st.skip.field) out.push(`    skip_if: "${fieldLabel(L, st.skip.field)} ${st.skip.op} ${st.skip.value}"`);
  });
  return out.join('\n');
}

function overlays(s) {
  let html = '';
  if (s.ui.yaml) {
    html += `<div class="overlay" ${act('toggle', 'ui.yaml')}><div class="modal" onclick="event.stopPropagation()">
      <div class="row between"><b>YAML · one version</b><span><button ${act('importYaml')}>Import YAML…</button> <button ${act('toggle', 'ui.yaml')}>Close</button></span></div>
      <pre class="yaml">${e(toYaml(s.loop))}</pre></div></div>`;
  }
  if (s.toast) html += `<div class="toast">${e(s.toast)}</div>`;
  return html;
}

function render() {
  const scrolls = {};
  document.querySelectorAll('[data-scroll]').forEach((el) => { scrolls[el.dataset.scroll] = el.scrollTop; });
  const inner = VARIANTS[state.variant].render(state);
  document.getElementById('app').innerHTML = (state.host === 'sheet' ? sheetHost(state, inner) : inner) + overlays(state);
  document.querySelectorAll('[data-scroll]').forEach((el) => {
    if (el.hasAttribute('data-autoscroll')) el.scrollTop = el.scrollHeight;
    else if (scrolls[el.dataset.scroll] != null) el.scrollTop = scrolls[el.dataset.scroll];
  });
  renderSwitcher();
}

document.addEventListener('click', (evt) => {
  const b = evt.target.closest('[data-act]');
  if (!b || b.disabled) return;
  ACTIONS[b.dataset.act](b.dataset.arg, b);
});

document.addEventListener('change', (evt) => {
  const t = evt.target;
  if (t.dataset.pick) { if (t.value) ACTIONS[t.dataset.pick](t.dataset.prefix + t.value); return; }
  if (!t.dataset.set) return;
  const val = t.type === 'checkbox' ? t.checked : t.type === 'number' ? (t.value === '' ? null : Number(t.value)) : t.value;
  const next = clone(state);
  setPath(next, t.dataset.set, val);
  if (t.dataset.set.startsWith('loop.')) next.dirty = true;
  state = next;
  // Text edits update quietly so the click that blurred them still lands; selects and checkboxes re-render.
  const quiet = (t.tagName === 'INPUT' && t.type !== 'checkbox') || t.tagName === 'TEXTAREA';
  if (quiet) renderSwitcher(); else render();
});

document.addEventListener('keydown', (evt) => {
  const t = evt.target;
  if (evt.key === 'Enter' && t.dataset && t.dataset.enter && t.value.trim()) { evt.preventDefault(); ACTIONS[t.dataset.enter](t.value.trim()); }
});
