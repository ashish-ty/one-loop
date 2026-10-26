// PROTOTYPE — Variant A, "Spine + inspector": Grilling in a left column, the Loop as a vertical spine of
// step cards with repeating runs drawn as brackets, and an inspector on the right for whatever is selected.

VARIANTS.A = {
  name: 'Spine + inspector',
  render(s) {
    const L = s.loop;
    const showGrill = s.host === 'page';
    const c = chat(s);
    const errs = errorCount(s);
    return `
    <style>
      .va { display: flex; flex-direction: column; height: 100%; }
      .va-top { display: flex; align-items: center; gap: 10px; padding: 10px 16px; border-bottom: 1px solid var(--line); background: var(--panel); }
      .va-top .title-input { font-size: 17px; font-weight: 700; max-width: 320px; }
      .va-body { flex: 1; min-height: 0; display: grid; grid-template-columns: ${showGrill ? '300px ' : ''}1fr ${s.host === 'sheet' ? '330px' : '400px'}; }
      .va-grill { border-right: 1px solid var(--line); display: flex; flex-direction: column; min-height: 0; background: #fbfbfa; }
      .va-grill .head { padding: 10px 12px; font-weight: 700; border-bottom: 1px solid var(--line); }
      .va-grill .msgs { flex: 1; overflow: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
      .va-grill .composer { padding: 10px 12px 60px; border-top: 1px solid var(--line); }
      .va-spine { overflow: auto; padding: 16px 24px 90px; }
      .va-card { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; cursor: pointer; }
      .va-card:hover { border-color: #bbb; }
      .va-card.sel { border: 2px solid var(--accent); padding: 9px 11px; }
      .va-card.err { box-shadow: inset 3px 0 0 var(--bad); }
      .va-card .num { display: inline-flex; width: 22px; height: 22px; border-radius: 50%; background: var(--ink); color: #fff; font-size: 12px; align-items: center; justify-content: center; margin-right: 6px; }
      .va-card .meta { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
      .va-link { display: flex; justify-content: center; height: 26px; position: relative; }
      .va-link::before { content: ''; position: absolute; top: 0; bottom: 0; left: 50%; border-left: 2px solid var(--line); }
      .va-link button { position: relative; z-index: 1; opacity: 0; padding: 0 8px; font-size: 12px; border-radius: 99px; }
      .va-link:hover button { opacity: 1; }
      .va-group { border: 2px dashed var(--accent); border-radius: 10px; padding: 8px 10px 10px; background: var(--accent-soft); }
      .va-group .glabel { font-size: 12px; color: var(--accent); font-weight: 600; margin-bottom: 6px; }
      .va-group .va-link::before { border-color: var(--accent); }
      .va-insp { border-left: 1px solid var(--line); background: var(--panel); overflow: auto; padding: 14px 16px 90px; }
    </style>
    <div class="va">
      <div class="va-top">
        <input class="title-input" ${ro(s)} ${bind('loop.name')} value="${e(L.name)}">
        ${wherePill(L)} ${s.dirty ? '<span class="muted small">unsaved changes</span>' : ''}
        <button class="ghost" ${act('toggle', 'ui.versions')}>History ▾</button>
        <span style="flex:1"></span>
        ${errs ? `<span class="pill bad-p">${errs} to fix</span>` : ''}
        ${saveButtons(s)}
      </div>
      ${s.ui.versions ? `<div class="pad">${versionsList(s)}</div>` : ''}
      ${banner(s)}
      <div class="va-body">
        ${showGrill ? `<div class="va-grill"><div class="head">Grilling <span class="muted small">read-only agent</span></div>
          <div class="msgs" data-scroll="a-grill" data-autoscroll>${c.msgs}</div>${c.composer ? `<div class="composer">${c.composer}</div>` : '<div class="composer"></div>'}</div>` : ''}
        <div class="va-spine" data-scroll="a-spine">${spineA(s)}</div>
        <div class="va-insp" data-scroll="a-insp">${inspectorA(s)}</div>
      </div>
    </div>`;
  },
};

function spineA(s) {
  const L = s.loop;
  const out = [];
  out.push(`<div class="va-card ${s.sel === 'loop' ? 'sel' : ''} ${flash(s, 'inputs')}" ${act('select', 'loop')}>
    <b>Inputs</b> <span class="muted">· ${L.inputs.map((i) => e(i.name) + (i.required ? '' : '?')).join(', ')}</span>
    <div class="meta"><span class="tag">Grilling: ${L.grilling}</span><span class="tag">${e(L.harness)} · ${e(L.model)}</span></div></div>`);
  const gs = groups(L);
  const link = (at) => `<div class="va-link">${editable(s) ? `<button ${act('addStep', at)}>+ step</button>` : ''}</div>`;
  out.push(link(0));
  L.steps.forEach((st, i) => {
    const g = gs.find((x) => x.start === i);
    if (g) out.push(`<div class="va-group"><div class="glabel">↻ Steps ${g.start + 1}–${g.end + 1} repeat until ${e(L.steps[g.end].name)}'s Proof passes · at most ${L.steps[g.start].maxPasses ?? STOP_DEFAULTS.passes} passes · one session</div>`);
    const meta = [
      ...st.proofs.map((p) => `<span class="tag ok">✓ ${e(proofLabel(L, p))}</span>`),
      ...st.gated.map((ga) => `<span class="tag gate">⚑ ${e(gatedLabel(ga))}</span>`),
      st.skip.field ? `<span class="tag">⤼ ${e(skipLabel(L, st))}</span>` : '',
      st.harness !== 'Loop default' || st.model !== 'Loop default' ? `<span class="tag over">${e(st.harness)} · ${e(st.model)}</span>` : '',
    ].join('');
    out.push(`<div class="va-card ${s.sel === st.key ? 'sel' : ''} ${issuesFor(s, st.key).some((x) => x.level === 'error') ? 'err' : ''} ${flash(s, st.key)}" ${act('select', st.key)}>
      <span class="num">${i + 1}</span><b>${e(st.name)}</b>
      <div class="muted small clamp">${e(st.prompt) || '<i>no prompt</i>'}</div>
      <div class="meta">${meta || '<span class="tag">no Proof</span>'}</div></div>`);
    const inGroupEnd = gs.find((x) => x.end === i);
    if (inGroupEnd) out.push('</div>');
    out.push(link(i + 1));
  });
  out.push(`<div class="va-card ${flash(s, 'stop')}" ${act('select', 'loop')}><b>Stop rules</b> <span class="muted">· ${Object.entries(STOP_DEFAULTS).map(([k, v]) => `${k} ${L.stop[k] ?? v}`).join(' · ')}</span></div>`);
  if (!L.steps.length) out.push('<div class="muted pad">No steps yet. Answer Grilling on the left, or add one with + step.</div>');
  out.push(`<div style="margin-top:14px">${issueList(s)}</div>`);
  return out.join('');
}

function inspectorA(s) {
  if (s.sel !== 'loop' && idx(s, s.sel) >= 0) return stepForm(s, s.sel);
  return `<h4 style="margin-top:0">Loop settings</h4>${loopSettings(s)}<h5>History</h5>${versionsList(s)}`;
}
