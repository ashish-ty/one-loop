// PROTOTYPE — Variant B, "Document": the Loop reads like a spec, top to bottom, and every part is edited
// inline in the prose. Repeating runs are a rule in the margin; problems show as margin notes.
// Grilling is a dock at the bottom that writes into the document.

VARIANTS.B = {
  name: 'Document',
  render(s) {
    const L = s.loop;
    const R = ro(s);
    const c = chat(s);
    const dock = s.host === 'page' && s.ui.B.dock;
    const gr = can(s, 'grillingSetting') ? '' : 'disabled title="Only Builders and Admins set this"';
    const stop = (k, w) => `<input type="number" class="inl" style="width:${w}px" ${R} ${bind(`loop.stop.${k}`)} value="${L.stop[k] ?? ''}" placeholder="${STOP_DEFAULTS[k]}">`;
    return `
    <style>
      .vb { height: 100%; display: flex; flex-direction: column; background: #fff; }
      .vb-bar { display: flex; gap: 8px; align-items: center; padding: 8px 20px; border-bottom: 1px solid var(--line); }
      .vb-page { flex: 1; overflow: auto; padding: 24px 20px ${dock ? '340px' : '120px'}; }
      .vb-doc { max-width: 720px; margin: 0 auto; position: relative; font-size: 15px; line-height: 1.7; }
      .vb-doc h1 input { font-size: 30px; font-weight: 800; border: none; padding: 0; background: transparent; }
      .vb-doc h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); margin: 32px 0 6px; border-bottom: 1px solid var(--line); padding-bottom: 4px; }
      .vb-doc p { margin: 6px 0; }
      .inl { display: inline-block; width: auto; padding: 0 4px; border: none; border-bottom: 1px dashed #bbb; border-radius: 0; background: transparent; font: inherit; }
      select.inl { padding: 0 2px; }
      .inl:focus { outline: none; border-bottom: 2px solid var(--accent); background: var(--accent-soft); }
      .vb-desc { width: 100%; border: none; resize: none; font: inherit; color: var(--muted); padding: 0; }
      .vb-step { position: relative; padding: 4px 0 10px; }
      .vb-step h3 { margin: 14px 0 2px; font-size: 18px; }
      .vb-step h3 input { font: inherit; font-weight: 700; border: none; padding: 0; width: 70%; background: transparent; }
      .vb-step .tools { position: absolute; right: 0; top: 14px; opacity: .25; }
      .vb-step:hover .tools { opacity: 1; }
      .vb-prompt { width: 100%; border: none; border-left: 3px solid var(--line); padding: 2px 10px; font: 14px/1.5 var(--mono); color: #333; resize: vertical; background: #fafaf8; }
      .vb-group { border-left: 4px solid var(--accent); padding-left: 16px; margin-left: -20px; position: relative; }
      .vb-glabel { color: var(--accent); font-size: 13px; font-weight: 600; }
      .vb-note { position: absolute; left: calc(100% + 24px); width: 230px; font-size: 12px; line-height: 1.4; }
      @media (max-width: 1250px) { .vb-note { position: static; width: auto; margin: 4px 0; } }
      .vb-note .issues { margin: 0; }
      .vb-add { color: var(--accent); background: none; border: none; padding: 0 4px; font-size: 13px; }
      select.vb-add { width: auto; display: inline-block; }
      .vb-insert { text-align: center; opacity: 0; }
      .vb-insert:hover { opacity: 1; }
      .vb-dock { position: fixed; left: 50%; transform: translateX(-50%); bottom: 58px; width: min(720px, 92vw); background: #fff; border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 10px 40px rgba(0,0,0,.18); display: flex; flex-direction: column; max-height: 280px; }
      .vb-dock .msgs { overflow: auto; padding: 10px 14px; display: flex; flex-direction: column; gap: 8px; }
      .vb-dock .composer { padding: 8px 14px 10px; border-top: 1px solid var(--line); }
      .vb-dock-pill { position: fixed; bottom: 58px; left: 50%; transform: translateX(-50%); }
    </style>
    <div class="vb">
      <div class="vb-bar">${wherePill(L)} ${s.dirty ? '<span class="muted small">unsaved</span>' : ''}<span style="flex:1"></span>
        ${errorCount(s) ? `<span class="pill bad-p">${errorCount(s)} to fix</span>` : ''}${saveButtons(s)}</div>
      ${banner(s)}
      <div class="vb-page" data-scroll="b-page"><article class="vb-doc">
        <h1><input ${R} ${bind('loop.name')} value="${e(L.name)}"></h1>
        <textarea class="vb-desc" rows="2" ${R} ${bind('loop.description')} placeholder="One line on what this Loop is for">${e(L.description)}</textarea>
        <p class="${flash(s, 'grilling')}">Members are
          <select class="inl" ${R} ${gr} ${bind('loop.grilling')}>${opt('required', L.grilling, 'always grilled')}${opt('optional', L.grilling, 'offered Grilling')}${opt('off', L.grilling, 'never grilled')}</select>
          before they raise it. Steps run on <select class="inl" ${R} ${bind('loop.harness')}>${['Instance default', 'Claude Code', 'opencode'].map((h) => opt(h, L.harness)).join('')}</select>
          with <select class="inl" ${R} ${bind('loop.model')}>${['Instance default', ...MODELS.slice(1)].map((m) => opt(m, L.model)).join('')}</select> unless a step says otherwise.</p>

        <h2>What the Member provides</h2>
        <ul class="${flash(s, 'inputs')}">${L.inputs.map((inp, i) => `<li><input class="inl mono" ${R} ${inp.builtin ? 'disabled' : ''} ${bind(`loop.inputs.${i}.name`)} value="${e(inp.name)}">,
          a <select class="inl" ${R} ${inp.builtin ? 'disabled' : ''} ${bind(`loop.inputs.${i}.type`)}>${INPUT_TYPES.map((t) => opt(t, inp.type)).join('')}</select>,
          <select class="inl" ${R} ${inp.builtin ? 'disabled' : ''} ${bind(`loop.inputs.${i}.required`)}>${opt('true', String(!!inp.required), 'required')}${opt('', inp.required ? 'true' : '', 'optional')}</select>
          ${inp.builtin ? '<span class="muted small">(every Run has it)</span>' : editable(s) ? `<button class="vb-add" ${act('removeInput', i)}>remove</button>` : ''}</li>`).join('')}</ul>
        ${editable(s) ? `<button class="vb-add" ${act('addInput')}>+ another input</button>` : ''}

        <h2>Steps</h2>
        ${stepsB(s)}

        <h2>When to stop</h2>
        <p class="${flash(s, 'stop')}">Pause the Run and ask its Owner after ${stop('passes', 50)} passes of any repeating run, $${stop('cost', 60)} spent,
          ${stop('failedProofs', 40)} failed Proofs on a step that doesn't repeat, or ${stop('minutes', 50)} minutes of running. <span class="muted small">(Grey numbers are defaults.)</span></p>

        <h2>History</h2>${versionsList(s)}
        <div style="margin-top:24px">${issueList(s, null)}</div>
      </article></div>
      ${s.host !== 'page' ? '' : dock ? `<div class="vb-dock"><div class="row between pad" style="padding:8px 14px 0"><b>Grilling</b><button class="ghost" ${act('toggle', 'ui.B.dock')}>minimise</button></div>
          <div class="msgs" data-scroll="b-grill" data-autoscroll>${c.msgs}</div>${c.composer}</div>`
        : `<button class="vb-dock-pill primary" ${act('toggle', 'ui.B.dock')}>Ask Grilling</button>`}
    </div>`;
  },
};

function proofPhraseB(s, st, i, pr, j) {
  const R = ro(s);
  const p = `loop.steps.${i}.proofs.${j}`;
  const x = editable(s) ? `<button class="vb-add" title="remove" ${act('removeProof', `${st.key}:${j}`)}>×</button>` : '';
  if (pr.type === 'command') {
    return `<select class="inl" ${R} ${bind(`${p}.useCheck`)}>${opt('true', String(!!pr.useCheck), 'the Check command')}${opt('', pr.useCheck ? 'true' : '', 'the command')}</select>${pr.useCheck ? '' : ` <input class="inl mono" style="width:260px" ${R} ${bind(`${p}.cmd`)} value="${e(pr.cmd)}" placeholder="pnpm test">`} passes${x}`;
  }
  if (pr.type === 'schema') return `the output matches its fields${x}`;
  if (pr.type === 'approval') return `the Owner approves it in their Inbox${x}`;
  return `a Judge agrees that <input class="inl" style="width:300px" ${R} ${bind(`${p}.criteria`)} value="${e(pr.criteria)}" placeholder="what it checks">${x}`;
}

function stepsB(s) {
  const L = s.loop;
  const R = ro(s);
  const gs = groups(L);
  const out = [];
  const insert = (at) => (editable(s) ? `<div class="vb-insert"><button class="vb-add" ${act('addStep', at)}>+ insert a step here</button></div>` : '');
  out.push(insert(0));
  if (!L.steps.length) out.push('<p class="muted">No steps yet. Ask Grilling below, or insert one.</p>');
  L.steps.forEach((st, i) => {
    const g = gs.find((x) => x.start === i);
    if (g) {
      out.push(`<div class="vb-group"><div class="vb-glabel">↻ Steps ${g.start + 1}–${g.end + 1} repeat, in one session, until step ${g.end + 1}'s Proof passes, at most
        <input type="number" class="inl" style="width:44px" ${R} ${bind(`loop.steps.${g.start}.maxPasses`)} value="${L.steps[g.start].maxPasses ?? ''}"> passes.</div>`);
    }
    const p = `loop.steps.${i}`;
    const grp = groupOf(L, i);
    const inner = grp && i < grp.end;
    const proofs = st.proofs.map((pr, j) => proofPhraseB(s, st, i, pr, j));
    const proofJoin = proofs.length ? proofs.join(', then ') : '<span class="muted">(no Proof yet)</span>';
    const gated = st.gated.map((ga, gi) => {
      const what = ga.action === 'deploy' ? `deploy it to <select class="inl" ${R} ${bind(`${p}.gated.${gi}.env`)}>${ENVIRONMENTS.map((x) => opt(x, ga.env)).join('')}</select>`
        : ga.action === 'handoff' ? `hand off to <select class="inl" ${R} ${bind(`${p}.gated.${gi}.to`)}>${Object.keys(HANDOFF_TARGETS).map((x) => opt(x, ga.to)).join('')}</select>, filling ${HANDOFF_TARGETS[ga.to].map((n) => { const name = n.replace('*', ''); return `<span class="mono">${name}</span> from <select class="inl" ${R} ${bind(`${p}.gated.${gi}.map.${name}`)}>${opt('', ga.map[name] || '', '…')}${fieldsBefore(L, i + 1).map((f) => opt(f.id, ga.map[name] || '', f.label)).join('')}</select>`; }).join(', ')}`
          : GATED[ga.action].toLowerCase();
      return `${what} (<select class="inl" ${R} ${bind(`${p}.gated.${gi}.yes`)}>${opt('true', String(!!ga.yes), 'asking the Owner first')}${opt('', ga.yes ? 'true' : '', 'without asking')}</select>)${editable(s) ? `<button class="vb-add" ${act('toggleGated', `${st.key}:${ga.action}`)}>×</button>` : ''}`;
    });
    const addGated = Object.keys(GATED).filter((a) => !st.gated.some((x) => x.action === a));
    out.push(`<section class="vb-step ${flash(s, st.key)}">
      <div class="vb-note">${issueList(s, st.key)}</div>
      <h3>${i + 1}. <input ${R} ${bind(`${p}.name`)} value="${e(st.name)}"></h3>
      ${editable(s) ? `<span class="tools"><button class="ghost" ${act('moveStep', `${st.key}:-1`)}>↑</button><button class="ghost" ${act('moveStep', `${st.key}:1`)}>↓</button>
        <button class="ghost" ${act('toggleRepeat', st.key)}>${st.repeats ? 'stop repeating' : '↻ repeat'}</button><button class="ghost danger" ${act('removeStep', st.key)}>delete</button></span>` : ''}
      ${st.skip.field ? `<p class="muted">Skipped when <select class="inl" ${R} ${bind(`${p}.skip.field`)}>${opt('', '', 'never')}${fieldsBefore(L, i).map((f) => opt(f.id, st.skip.field, f.label)).join('')}</select>
        <select class="inl" ${R} ${bind(`${p}.skip.op`)}>${opt('=', st.skip.op, 'is')}${opt('!=', st.skip.op, 'is not')}</select> <input class="inl" style="width:90px" ${R} ${bind(`${p}.skip.value`)} value="${e(st.skip.value)}">.</p>` : ''}
      <p>The agent is asked${st.harness !== 'Loop default' || st.model !== 'Loop default' ? ` (on <select class="inl" ${R} ${bind(`${p}.harness`)}>${HARNESSES.map((h) => opt(h, st.harness)).join('')}</select> / <select class="inl" ${R} ${bind(`${p}.model`)}>${MODELS.map((m) => opt(m, st.model)).join('')}</select>)` : ''}:</p>
      <textarea class="vb-prompt" rows="3" ${R} ${bind(`${p}.prompt`)} placeholder="What should the agent do?">${e(st.prompt)}</textarea>
      <p>It hands back ${st.output.length ? st.output.map((o, j) => `<input class="inl mono" style="width:${Math.max(60, o.name.length * 9)}px" ${R} ${bind(`${p}.output.${j}.name`)} value="${e(o.name)}"><span class="muted small"> (${o.type})</span>${editable(s) ? `<button class="vb-add" ${act('removeOutput', `${st.key}:${j}`)}>×</button>` : ''}`).join(', ') : '<span class="muted">nothing</span>'}${editable(s) ? ` <button class="vb-add" ${act('addOutput', st.key)}>+ field</button>` : ''}.</p>
      <p>${inner ? '<span class="muted">Proved together with the run (optional here):</span> ' : ''}It's done when ${proofJoin}.
        ${editable(s) ? `<select class="vb-add" ${pick('addProof', `${st.key}:`)}><option value="">+ Proof</option>${Object.entries(PROOF_TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>` : ''}</p>
      <p>${gated.length ? `Then one-loop will ${gated.join('; and ')}.` : '<span class="muted">It takes no Gated actions.</span>'}
        ${editable(s) && addGated.length ? `<select class="vb-add" ${pick('toggleGated', `${st.key}:`)}><option value="">+ Gated action</option>${addGated.map((a) => `<option value="${a}">${GATED[a]}</option>`).join('')}</select>` : ''}
        ${editable(s) && !st.skip.field && i > 0 ? `<select class="vb-add" ${bind(`${p}.skip.field`)}><option value="">+ skip condition</option>${fieldsBefore(L, i).map((f) => `<option value="${f.id}">skip on ${e(f.label)}</option>`).join('')}</select>` : ''}</p>
    </section>`);
    if (gs.find((x) => x.end === i)) out.push('</div>');
    out.push(insert(i + 1));
  });
  return out.join('');
}
