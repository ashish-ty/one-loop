// PROTOTYPE — small shared pieces (forms, chat, banners, save buttons). Each variant lays them out its own way.

function ro(s) { return editable(s) ? '' : 'disabled'; }
function opt(value, current, label = value) { return `<option value="${e(value)}" ${value === current ? 'selected' : ''}>${e(label)}</option>`; }
function wherePill(L) { return `<span class="pill w-${L.where}">${L.where === 'Draft' ? 'Unsaved draft' : L.where}${L.version ? ` · v${L.version}` : ''}</span>${L.hidden ? ' <span class="pill">Hidden</span>' : ''}`; }

function proofLabel(L, p) {
  if (p.type === 'command') return p.useCheck ? 'Check command passes' : `${p.cmd || '…'} passes`;
  if (p.type === 'schema') return 'output matches schema';
  if (p.type === 'approval') return 'Owner approves';
  return `Judge: ${p.criteria || '…'}`;
}
function gatedLabel(g) {
  const base = g.action === 'deploy' ? `Deploy to ${g.env}` : g.action === 'handoff' ? `Hand off to ${g.to}` : GATED[g.action];
  return `${base}${g.yes ? '' : ' (no ask)'}`;
}
function skipLabel(L, st) { return st.skip.field ? `skipped if ${fieldLabel(L, st.skip.field)} ${st.skip.op} ${st.skip.value || '…'}` : ''; }
function flash(s, key) { return s.flash[key] ? 'flash' : ''; }

function issueList(s, filterKey) {
  const list = filterKey === undefined ? issues(s) : filterKey === null ? issues(s).filter((i) => !i.key) : issuesFor(s, filterKey);
  if (!list.length) return '';
  return `<ul class="issues">${list.map((i) => `<li class="${i.level}">${i.level === 'error' ? '✕' : i.level === 'warn' ? '!' : 'i'} ${e(i.text)}</li>`).join('')}</ul>`;
}

function saveButtons(s) {
  const L = s.loop;
  if (L.where === 'Starter') {
    return `<button class="primary" ${act('copy')}>Copy to edit</button>${can(s, 'hide') ? ` <button ${act('hide')}>${L.hidden ? 'Show in Catalog' : 'Hide from Catalog'}</button>` : ''}`;
  }
  const use = s.host === 'sheet' ? ' & use' : '';
  const others = L.where === 'Personal' && L.owner && L.owner !== ME[s.role];
  const personal = others ? '' : `<button class="${can(s, 'catalog') ? '' : 'primary'}" ${act('save', 'personal')}>Save as Personal${use}</button>`;
  const catalog = can(s, 'catalog') ? ` <button class="primary" ${act('save', 'catalog')}>Publish to Catalog${use}</button>` : '';
  const yaml = can(s, 'yaml') ? `<button class="ghost" ${act('toggle', 'ui.yaml')}>YAML</button> ` : '';
  return `${yaml}${personal}${catalog}`;
}

function banner(s) {
  const L = s.loop;
  if (L.where === 'Starter') {
    return `<div class="banner info"><b>Starter Loop, read-only.</b> Ships with one-loop; upgrades replace it with new versions, and Runs keep the version they pinned. It names no Harness or model, so it uses the Instance default. <button class="primary" ${act('copy')}>Copy to edit</button></div>`;
  }
  const parts = [];
  if (L.copiedFrom) parts.push(`<div class="banner muted-b">Copied from ${e(L.copiedFrom)}. Changes to the Starter Loop won't reach this copy.</div>`);
  const r = L.request;
  if (r && r.status === 'pending' && can(s, 'catalog') && r.by !== ME[s.role]) {
    parts.push(`<div class="banner warn"><div><b>Catalog request from ${e(r.by)}</b> · ${e(r.at)}${r.note ? ` · “${e(r.note)}”` : ''}<br><span class="muted">Publish it as it is, or edit it here first. Your edits are saved as the published version.</span></div>
      <div class="row"><button class="good" ${act('publishRequest')}>Publish${s.dirty ? ' with my edits' : ''}</button>
      <input style="width:220px" placeholder="Note for ${e(r.by)} (required to turn down)" ${bind('ui.declineNote')} value="${e(s.ui.declineNote)}">
      <button class="danger" ${act('declineRequest')}>Turn down</button></div></div>`);
  } else if (r && r.status === 'pending') {
    parts.push(`<div class="banner warn">Catalog request pending since ${e(r.at)}. A Builder will publish it or turn it down. It lapses if nobody answers.</div>`);
  } else if (r && r.status === 'declined') {
    parts.push(`<div class="banner bad">Catalog request turned down: “${e(r.reply)}”</div>`);
  }
  if (L.where === 'Catalog' && s.role === 'Contributor') parts.push('<div class="banner info">Catalog Loop. As a Contributor you can raise it, but changes save as a Personal copy.</div>');
  return parts.join('');
}

function versionsList(s) {
  const L = s.loop;
  if (!L.versions.length) return '<div class="muted">Never saved. Every save makes a new version, and Runs pin the version they start on.</div>';
  return `<table class="versions">${L.versions.map((v) => `<tr><td><b>v${v.v}</b></td><td>${e(v.where)}</td><td>${e(v.by)}</td><td class="muted">${e(v.at)}</td><td class="muted">${v.pinned ? `${v.pinned} Runs pinned` : ''}${v.note ? ` · ${e(v.note)}` : ''}</td></tr>`).join('')}</table>`;
}

function stopRulesForm(s) {
  const L = s.loop;
  const f = (k, label, unit) => `<label class="stop ${flash(s, 'stop')}">${label}<span class="row"><input type="number" ${ro(s)} ${bind(`loop.stop.${k}`)} value="${L.stop[k] ?? ''}" placeholder="${STOP_DEFAULTS[k]}">${unit}</span></label>`;
  return `<div class="stops">${f('passes', 'Max passes', '')}${f('cost', 'Max cost', 'USD')}${f('failedProofs', 'Failed Proofs', '')}${f('minutes', 'Running time', 'min')}</div>
    <div class="muted small">Blank means the Instance default. Hitting any of them pauses the Run and asks its Owner.</div>`;
}

function loopSettings(s) {
  const L = s.loop;
  const gr = can(s, 'grillingSetting') ? '' : 'disabled title="Only Builders and Admins set a Loop\'s Grilling setting"';
  return `
    <label>Description<textarea rows="2" ${ro(s)} ${bind('loop.description')}>${e(L.description)}</textarea></label>
    <div class="grid2">
      <label class="${flash(s, 'grilling')}">Grilling before Raise<select ${ro(s)} ${gr} ${bind('loop.grilling')}>${['required', 'optional', 'off'].map((g) => opt(g, L.grilling)).join('')}</select></label>
      <label>Default Harness<select ${ro(s)} ${bind('loop.harness')}>${['Instance default', 'Claude Code', 'opencode'].map((h) => opt(h, L.harness)).join('')}</select></label>
      <label>Default model<select ${ro(s)} ${bind('loop.model')}>${['Instance default', ...MODELS.slice(1)].map((m) => opt(m, L.model)).join('')}</select></label>
    </div>
    <h5>Inputs</h5>
    <div class="${flash(s, 'inputs')}">${L.inputs.map((inp, i) => `<div class="row input-row">
      <input ${ro(s)} ${inp.builtin ? 'disabled' : ''} ${bind(`loop.inputs.${i}.name`)} value="${e(inp.name)}">
      <select ${ro(s)} ${inp.builtin ? 'disabled' : ''} ${bind(`loop.inputs.${i}.type`)}>${INPUT_TYPES.map((t) => opt(t, inp.type)).join('')}</select>
      <label class="check"><input type="checkbox" ${ro(s)} ${inp.builtin ? 'disabled' : ''} ${bind(`loop.inputs.${i}.required`)} ${inp.required ? 'checked' : ''}> required</label>
      ${inp.builtin || !editable(s) ? '<span class="muted small">every Run</span>' : `<button class="ghost" ${act('removeInput', i)}>✕</button>`}
    </div>`).join('')}</div>
    ${editable(s) ? `<button class="ghost" ${act('addInput')}>+ input</button>` : ''}
    <h5>Stop rules</h5>${stopRulesForm(s)}`;
}

function stepForm(s, key) {
  const L = s.loop;
  const i = idx(s, key);
  const st = L.steps[i];
  if (!st) return '<div class="muted">Select a step.</div>';
  const p = `loop.steps.${i}`;
  const g = groupOf(L, i);
  const R = ro(s);
  const fields = fieldsBefore(L, i);
  const proofs = st.proofs.map((pr, j) => `<div class="proof">
      <div class="row between"><b>${PROOF_TYPES[pr.type]}</b>${editable(s) ? `<button class="ghost" ${act('removeProof', `${key}:${j}`)}>✕</button>` : ''}</div>
      ${pr.type === 'command' ? `<div class="row"><label class="check"><input type="checkbox" ${R} ${bind(`${p}.proofs.${j}.useCheck`)} ${pr.useCheck ? 'checked' : ''}> Workspace Check command</label></div>
        ${pr.useCheck ? '' : `<input class="mono" ${R} ${bind(`${p}.proofs.${j}.cmd`)} value="${e(pr.cmd)}" placeholder="pnpm test">`}` : ''}
      ${pr.type === 'judge' ? `<textarea rows="2" ${R} ${bind(`${p}.proofs.${j}.criteria`)} placeholder="What the Judge checks">${e(pr.criteria)}</textarea><div class="muted small">Runs only after the command/schema Proofs pass.</div>` : ''}
      ${pr.type === 'approval' ? '<div class="muted small">An Inbox item for the Owner. A rejection is a failed Proof; its note becomes feedback.</div>' : ''}
    </div>`).join('');
  const gated = Object.keys(GATED).map((a) => {
    const ga = st.gated.find((x) => x.action === a);
    const gi = st.gated.indexOf(ga);
    return `<div class="gated-row"><label class="check"><input type="checkbox" ${R} ${act('toggleGated', `${key}:${a}`)} ${ga ? 'checked' : ''}> ${GATED[a]}</label>
      ${ga ? `<label class="check"><input type="checkbox" ${R} ${bind(`${p}.gated.${gi}.yes`)} ${ga.yes ? 'checked' : ''}> ask the Owner first</label>` : ''}
      ${ga && a === 'deploy' ? `<select ${R} ${bind(`${p}.gated.${gi}.env`)}>${ENVIRONMENTS.map((x) => opt(x, ga.env)).join('')}</select>` : ''}
      ${ga && a === 'handoff' ? `<div class="handoff">to <select ${R} ${bind(`${p}.gated.${gi}.to`)}>${Object.keys(HANDOFF_TARGETS).map((x) => opt(x, ga.to)).join('')}</select>
        ${HANDOFF_TARGETS[ga.to].map((n) => { const name = n.replace('*', ''); return `<div class="row map-row"><span class="mono">${name}${n.endsWith('*') ? '*' : ''}</span> ←
          <select ${R} ${bind(`${p}.gated.${gi}.map.${name}`)}>${opt('', ga.map[name] || '', '(not mapped)')}${fieldsBefore(L, i + 1).map((f) => opt(f.id, ga.map[name] || '', f.label)).join('')}</select></div>`; }).join('')}</div>` : ''}
    </div>`;
  }).join('');
  return `
    <div class="row between"><input class="title-input" ${R} ${bind(`${p}.name`)} value="${e(st.name)}">
      ${editable(s) ? `<span class="row"><button class="ghost" title="Move up" ${act('moveStep', `${key}:-1`)}>↑</button><button class="ghost" title="Move down" ${act('moveStep', `${key}:1`)}>↓</button><button class="ghost danger" ${act('removeStep', key)}>Delete</button></span>` : ''}</div>
    ${issueList(s, key)}
    <label>Prompt<textarea rows="4" ${R} ${bind(`${p}.prompt`)} placeholder="What should the agent do in this step? Use {{input}} names.">${e(st.prompt)}</textarea></label>
    <div class="grid2">
      <label>Harness<select ${R} ${bind(`${p}.harness`)}>${HARNESSES.map((h) => opt(h, st.harness)).join('')}</select></label>
      <label>Model<select ${R} ${bind(`${p}.model`)}>${MODELS.map((m) => opt(m, st.model)).join('')}</select></label>
    </div>
    <h5>Repeat</h5>
    <label class="check"><input type="checkbox" ${R} ${act('toggleRepeat', key)} ${st.repeats ? 'checked' : ''}> Repeats in passes (joins neighbouring repeating steps)</label>
    ${g ? `<div class="muted small">Steps ${g.start + 1}–${g.end + 1} repeat together until step ${g.end + 1}'s Proof passes, in one Harness session.</div>
      <label class="row">At most <input type="number" style="width:70px" ${R} ${bind(`loop.steps.${g.start}.maxPasses`)} value="${L.steps[g.start].maxPasses ?? ''}"> passes</label>` : ''}
    <h5>Output</h5>
    ${st.output.map((o, j) => `<div class="row"><input class="mono" ${R} ${bind(`${p}.output.${j}.name`)} value="${e(o.name)}"><select ${R} ${bind(`${p}.output.${j}.type`)}>${FIELD_TYPES.map((t) => opt(t, o.type)).join('')}</select>${editable(s) ? `<button class="ghost" ${act('removeOutput', `${key}:${j}`)}>✕</button>` : ''}</div>`).join('')}
    ${editable(s) ? `<button class="ghost" ${act('addOutput', key)}>+ field</button>` : ''}
    <h5>Proof ${g && i < g.end ? '<span class="muted small">(optional here: the run is proved by its last step)</span>' : ''}</h5>
    ${proofs}
    ${editable(s) ? `<select ${pick('addProof', `${key}:`)}><option value="">+ add a Proof…</option>${Object.entries(PROOF_TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>` : ''}
    <h5>Gated actions <span class="muted small">one-loop does these, after the Proof passes</span></h5>
    ${gated}
    <h5>Skip</h5>
    <div class="row"><span>Skip if</span>
      <select ${R} ${bind(`${p}.skip.field`)}>${opt('', st.skip.field, 'never')}${fields.map((f) => opt(f.id, st.skip.field, f.label)).join('')}</select>
      ${st.skip.field ? `<select ${R} ${bind(`${p}.skip.op`)}>${opt('=', st.skip.op)}${opt('!=', st.skip.op, '≠')}</select><input ${R} ${bind(`${p}.skip.value`)} value="${e(st.skip.value)}" placeholder="value">` : ''}
    </div>`;
}

function chat(s, cls = '') {
  const g = s.grill;
  const msgs = g.messages.map((m) => `<div class="msg ${m.who}">${e(m.text)}${m.wrote ? '<div class="wrote">✎ wrote into the draft (highlighted)</div>' : ''}
    ${m.chips ? `<div class="chips">${m.chips.map((c) => `<button ${act('grill', c)}>${e(c)}</button>`).join('')}</div>` : ''}</div>`).join('');
  const composer = g.mode === 'readonly' ? '' : `<div class="composer"><input data-enter="grill" placeholder="${g.mode === 'new' ? 'Answer, or type your own…' : 'Ask Grilling to change this Loop…'}"></div>`;
  return { msgs, composer, cls };
}

// Hosts a variant inside the Raise wizard as a side sheet ("Edit in builder" on an inline-drafted Loop).
function sheetHost(s, inner) {
  return `<div class="sheet-host">
    <div class="wiz">
      <div class="wiz-steps"><span>1 · Loop</span><b>2 · Grilling</b><span>3 · Brief</span></div>
      <div class="msg member">Bump zod to v4 in acme/web and fix whatever breaks.</div>
      <div class="msg agent">No Catalog Loop fits a dependency upgrade, so I drafted one inline: <b>${e(s.loop.name)}</b> (${s.loop.where === 'Draft' ? 'unsaved' : `${s.loop.where} v${s.loop.version}`}).
        <div class="chips"><button disabled>Edit in builder ✓ open</button><button disabled>Use Do a task instead</button></div></div>
      <div class="card dim"><b>Brief</b><div class="muted small">Waits for a saved Loop. A Run starts only from a saved Loop version.</div></div>
    </div>
    <div class="sheet"><div class="sheet-head"><b>Loop builder</b><span class="muted small">side sheet in the Raise wizard</span><button class="ghost" ${act('host', 'page')}>✕</button></div><div class="sheet-body">${inner}</div></div>
  </div>`;
}
