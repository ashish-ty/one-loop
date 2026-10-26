// PROTOTYPE — Variant C, "Chat-first track": you build the Loop mostly by talking to Grilling.
// The Loop is a horizontal track of stations across the top (repeats drawn as an arc, Gated actions as flags);
// clicking a station opens a modal for hand edits. There is no permanent form on screen.

VARIANTS.C = {
  name: 'Chat-first track',
  render(s) {
    const L = s.loop;
    const c = chat(s);
    const m = s.ui.C.modal;
    const inSheet = s.host === 'sheet';
    return `
    <style>
      .vc { height: 100%; display: flex; flex-direction: column; background: var(--bg); }
      .vc-top { display: flex; align-items: center; gap: 10px; padding: 10px 18px; background: var(--panel); border-bottom: 1px solid var(--line); }
      .vc-top .title-input { font-size: 16px; font-weight: 700; max-width: 300px; border-color: transparent; }
      .vc-track { background: var(--panel); border-bottom: 1px solid var(--line); padding: 26px 18px 14px; overflow-x: auto; display: flex; align-items: flex-start; gap: 0; }
      .vc-term { min-width: 130px; max-width: 170px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; font-size: 12px; cursor: pointer; background: #fafaf8; }
      .vc-term:hover { border-color: #bbb; }
      .vc-line { flex: 0 0 34px; height: 2px; background: var(--ink); margin-top: 22px; position: relative; }
      .vc-line.add button { position: absolute; top: -11px; left: 50%; transform: translateX(-50%); width: 22px; height: 22px; padding: 0; border-radius: 50%; font-size: 13px; line-height: 1; opacity: 0; }
      .vc-line.add:hover button { opacity: 1; }
      .vc-st { width: 128px; text-align: center; cursor: pointer; flex: 0 0 auto; }
      .vc-dot { width: 44px; height: 44px; margin: 0 auto 6px; border-radius: 50%; border: 3px solid var(--ink); background: #fff; display: flex; align-items: center; justify-content: center; font-weight: 800; }
      .vc-st.err .vc-dot { border-color: var(--bad); color: var(--bad); }
      .vc-st.skip .vc-dot { border-style: dashed; }
      .vc-st:hover .vc-dot { background: var(--accent-soft); }
      .vc-st .nm { font-weight: 700; font-size: 13px; }
      .vc-st .pf { font-size: 11px; color: var(--ok); }
      .vc-st .fl { font-size: 11px; color: var(--warn); }
      .vc-st .sk { font-size: 11px; color: var(--muted); }
      .vc-arc { display: flex; align-items: flex-start; position: relative; padding-top: 2px; }
      .vc-arc::before { content: ''; position: absolute; left: 40px; right: 40px; top: -16px; height: 22px; border: 2px solid var(--accent); border-bottom: none; border-radius: 22px 22px 0 0; }
      .vc-arc .lbl { position: absolute; top: -25px; left: 50%; transform: translateX(-50%); background: var(--panel); color: var(--accent); font-size: 11px; font-weight: 700; padding: 0 6px; white-space: nowrap; }
      .vc-chat { flex: 1; overflow: auto; padding: 22px 18px 20px; }
      .vc-col { max-width: 700px; margin: 0 auto; display: flex; flex-direction: column; gap: 10px; }
      .vc-col .msg { font-size: 15px; }
      .vc-compose { padding: 12px 18px 64px; border-top: 1px solid var(--line); background: var(--panel); }
      .vc-compose .composer { max-width: 700px; margin: 0 auto; }
      .vc-compose input { font-size: 15px; padding: 10px 12px; }
      .vc-side { max-width: 700px; margin: 0 auto 6px; }
    </style>
    <div class="vc">
      <div class="vc-top"><input class="title-input" ${ro(s)} ${bind('loop.name')} value="${e(L.name)}">${wherePill(L)} ${s.dirty ? '<span class="muted small">unsaved</span>' : ''}
        <span style="flex:1"></span>${errorCount(s) ? `<button class="pill bad-p" ${act('toggle', 'ui.C.issues')}>${errorCount(s)} to fix</button>` : ''}
        <button class="ghost" ${act('select', 'loop')}>Settings</button><button class="ghost" ${act('select', 'history')}>History</button>${saveButtons(s)}</div>
      ${banner(s)}
      <div class="vc-track" data-scroll="c-track">${trackC(s)}</div>
      ${s.ui.C.issues ? `<div class="pad" style="background:var(--panel)">${issueList(s)}</div>` : ''}
      ${inSheet
        ? `<div class="vc-chat"><div class="vc-col"><div class="msg agent">In the Raise wizard, Grilling lives in the wizard's own chat on the left; tell it what to change there. Click a station to edit by hand.</div></div></div>`
        : `<div class="vc-chat" data-scroll="c-chat" data-autoscroll><div class="vc-col">${c.msgs}</div></div>${c.composer ? `<div class="vc-compose">${c.composer}</div>` : ''}`}
    </div>
    ${m ? `<div class="overlay" ${act('close')}><div class="modal wide" onclick="event.stopPropagation()">
      <div class="row between"><b>${m === 'loop' ? 'Loop settings' : m === 'history' ? 'History' : `Step ${idx(s, m) + 1}`}</b><button ${act('close')}>Done</button></div>
      ${m === 'loop' ? loopSettings(s) : m === 'history' ? versionsList(s) : stepForm(s, m)}</div></div>` : ''}`;
  },
};

function trackC(s) {
  const L = s.loop;
  const gs = groups(L);
  const out = [];
  const add = (at) => `<div class="vc-line ${editable(s) ? 'add' : ''}">${editable(s) ? `<button ${act('addStep', at)} title="Insert a step">+</button>` : ''}</div>`;
  out.push(`<div class="vc-term ${flash(s, 'inputs')}" ${act('select', 'loop')}><b>Raise</b><br>${L.inputs.map((i) => e(i.name)).join(', ')}<br><span class="muted">Grilling ${L.grilling}</span></div>`);
  out.push(add(0));
  L.steps.forEach((st, i) => {
    const g = gs.find((x) => x.start === i);
    if (g) out.push(`<div class="vc-arc"><span class="lbl">↻ until ${e(L.steps[g.end].name)} passes · ≤${L.steps[g.start].maxPasses ?? STOP_DEFAULTS.passes}</span>`);
    const err = issuesFor(s, st.key).some((x) => x.level === 'error');
    out.push(`<div class="vc-st ${err ? 'err' : ''} ${st.skip.field ? 'skip' : ''} ${flash(s, st.key)}" ${act('select', st.key)}>
      <div class="vc-dot">${err ? '!' : i + 1}</div><div class="nm">${e(st.name)}</div>
      ${st.proofs.map((p) => `<div class="pf">✓ ${e(proofLabel(L, p))}</div>`).join('')}
      ${st.gated.map((ga) => `<div class="fl">⚑ ${e(gatedLabel(ga))}</div>`).join('')}
      ${st.skip.field ? `<div class="sk">${e(skipLabel(L, st))}</div>` : ''}</div>`);
    if (gs.find((x) => x.end === i)) out.push('</div>');
    out.push(add(i + 1));
  });
  out.push(`<div class="vc-term ${flash(s, 'stop')}" ${act('select', 'loop')}><b>Stop rules</b><br>$${L.stop.cost ?? STOP_DEFAULTS.cost} · ${L.stop.minutes ?? STOP_DEFAULTS.minutes} min<br>${L.stop.passes ?? STOP_DEFAULTS.passes} passes · ${L.stop.failedProofs ?? STOP_DEFAULTS.failedProofs} fails</div>`);
  if (!L.steps.length) out.push('<div class="muted" style="padding:14px">No stations yet. Answer Grilling below.</div>');
  return out.join('');
}
