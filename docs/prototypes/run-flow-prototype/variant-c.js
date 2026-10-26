// PROTOTYPE — Variant C, "Desk": Inbox-first home for people who raise a few Runs and mostly answer them.
// Home = Needs-you cards with inline answers + a board of Runs by state. Raise = a focused full-screen
// wizard (pick Loop → one question at a time → review Brief). Run = a horizontal pipeline and a
// plain-language "now" panel, with the raw log one click away.

VARIANTS.C = {
  name: 'Desk',
  render(s) {
    const ui = s.ui.C;
    const body = ui.screen === 'run' && s.run ? runC(s) : homeC(s);
    return `
    <style>
      .vc { height: 100%; display: flex; flex-direction: column; background: #f3f1ec; }
      .vc-top { display: flex; align-items: center; gap: 14px; padding: 12px 28px; }
      .vc-top .logo { font-weight: 800; font-size: 18px; }
      .vc-top .raise { margin-left: auto; font-size: 15px; padding: 8px 18px; border-radius: 99px; }
      .vc-body { flex: 1; overflow: auto; padding: 8px 28px 90px; }
      .vc-grid { display: grid; grid-template-columns: minmax(360px, 1fr) 1.4fr; gap: 24px; }
      .vc h2 { font-size: 22px; margin: 6px 0 14px; }
      .vc-card { background: #fff; border-radius: 14px; padding: 16px 18px; box-shadow: 0 1px 2px rgba(0,0,0,.06); margin-bottom: 12px; }
      .vc-card.big { border-left: 5px solid var(--warn); }
      .vc-card .meta { font-size: 12px; color: var(--muted); margin-bottom: 6px; }
      .vc-opts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
      .vc-opts button { border-radius: 99px; padding: 7px 14px; }
      .vc-fyi { display: flex; justify-content: space-between; padding: 8px 4px; border-bottom: 1px solid #e4e1da; font-size: 13px; }
      .vc-board { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
      .vc-col h4 { margin: 0 0 8px; font-size: 12px; text-transform: uppercase; color: var(--muted); letter-spacing: .05em; }
      .vc-mini { background: #fff; border-radius: 10px; padding: 9px 11px; margin-bottom: 8px; font-size: 13px; box-shadow: 0 1px 2px rgba(0,0,0,.05); }
      .vc-mini.mine { outline: 2px solid var(--accent); cursor: pointer; }
      .vc-pipe { display: flex; align-items: center; gap: 0; margin: 18px 0 22px; }
      .vc-node { flex: 1; text-align: center; position: relative; }
      .vc-node .dot { width: 34px; height: 34px; border-radius: 50%; margin: 0 auto 6px; display: flex; align-items: center; justify-content: center; font-weight: 700; background: #ddd; color: #fff; }
      .vc-node.running .dot { background: var(--accent); box-shadow: 0 0 0 6px var(--accent-soft); }
      .vc-node.passed .dot { background: var(--ok); } .vc-node.failed .dot { background: var(--bad); }
      .vc-node .passes { font-size: 11px; color: var(--muted); }
      .vc-line { height: 3px; background: #ddd; flex: .4; margin-bottom: 30px; }
      .vc-now { font-size: 20px; line-height: 1.4; }
      .vc-raw { font-family: var(--mono); font-size: 12px; max-height: 320px; overflow: auto; background: #1d1d1b; color: #ddd; border-radius: 10px; padding: 12px; }
      .vc-raw .proof-pass { color: #7ee2a8; } .vc-raw .proof-fail { color: #ff8a80; } .vc-raw .steer, .vc-raw .member { color: #9fb4ff; }
      .vc-wiz { position: fixed; inset: 0; background: rgba(20,20,18,.55); display: flex; align-items: center; justify-content: center; z-index: 50; }
      .vc-wiz .panel { background: #fff; border-radius: 18px; width: min(860px, 94vw); max-height: 88vh; overflow: auto; padding: 26px 30px; }
      .vc-steps { display: flex; gap: 18px; font-size: 13px; color: var(--muted); margin-bottom: 18px; }
      .vc-steps .on { color: var(--ink); font-weight: 700; }
      .vc-lgrid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
      .vc-lcard { border: 2px solid var(--line); border-radius: 12px; padding: 12px; cursor: pointer; }
      .vc-lcard:hover { border-color: var(--accent); }
      .vc-q { font-size: 22px; line-height: 1.35; margin: 4px 0 14px; }
      .vc-doc { border: 1px solid var(--line); border-radius: 10px; padding: 18px 22px; font-size: 15px; }
      .vc-doc h5 { margin: 14px 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
    </style>
    <div class="vc">
      <div class="vc-top">
        <span class="logo">one-loop</span>
        <button class="ghost" ${act('nav', 'C:home')}>Desk ${needsCount(s) ? `<span class="badge">${needsCount(s)}</span>` : ''}</button>
        <button class="ghost">Loops</button>
        <button class="primary raise" ${act('set', 'C:wizard')} data-val="loop">+ Raise</button>
      </div>
      <div class="vc-body" data-scroll="c-body">${body}</div>
      ${ui.wizard ? wizardC(s) : ''}
    </div>`;
  },
};

// ---------- Home ----------

function homeC(s) {
  const needs = s.inbox.filter((i) => i.tier === 'needs' && i.status === 'open');
  const fyi = s.inbox.filter((i) => i.tier === 'fyi');
  const all = [s.run ? { ...s.run, mine: true, step: s.run.cur >= 0 ? curStep(s.run).name : 'Starting' } : null, ...SEED_RUNS].filter(Boolean);
  const col = (title, states) => `<div class="vc-col"><h4>${title}</h4>${all.filter((r) => states.includes(r.state)).map((r) => `
    <div class="vc-mini ${r.mine ? 'mine' : ''}" ${r.mine ? act('nav', 'C:run') : ''}>
      <b>${e(r.title)}</b><div class="muted" style="font-size:12px">${r.id} · ${e(r.owner)} · ${e(r.step)}</div>
      ${r.reason ? `<span class="pill ${r.state}">${r.reason}</span>` : ''}</div>`).join('')}</div>`;
  return `<div class="vc-grid">
    <div>
      <h2>${needs.length ? `${needs.length} thing${needs.length > 1 ? 's' : ''} need${needs.length > 1 ? '' : 's'} you` : 'Nothing needs you'}</h2>
      ${needs.map((i) => itemC(i)).join('')}
      <h4 class="muted" style="margin:20px 0 4px;font-size:12px;text-transform:uppercase">For your information</h4>
      ${fyi.map((i) => `<div class="vc-fyi" style="${i.status === 'resolved' ? 'opacity:.5' : ''}"><span><b>${e(i.title)}</b> · ${e(i.runTitle)}</span><span class="muted">${i.at}</span></div>`).join('')}
    </div>
    <div>
      <h2>Runs</h2>
      <div class="vc-board">${col('Queued / starting', ['Queued', 'Starting'])}${col('Running', ['Running'])}${col('Waiting', ['Paused'])}${col('Finished', ['Done', 'Failed', 'Cancelled'])}</div>
    </div>
  </div>`;
}

function itemC(i) {
  return `<div class="vc-card big">
    <div class="meta">${e(i.title).toUpperCase()} · ${i.runId} ${e(i.runTitle)} · ${i.at}</div>
    <div>${e(i.body)}</div>
    ${i.question ? `<div style="font-size:17px;margin-top:8px"><b>${e(i.question)}</b></div>` : ''}
    ${i.proposals ? `<div style="margin-top:8px">${i.proposals.map((p) => `<div>⇪ ${e(p)}</div>`).join('')}</div>` : ''}
    ${i.kind === 'approve' ? '<input id="rejectFeedback" placeholder="Anything to change? (sent if you reject)" style="margin-top:10px">' : ''}
    <div class="vc-opts">${(i.options || ['Seen']).map((o, n) => `<button class="${n === 0 ? 'good' : ''}" ${act('answer', i.id)} data-val="${e(o)}">${e(o)}</button>`).join('')}</div>
  </div>`;
}

// ---------- Run ----------

function runC(s) {
  const r = s.run;
  const ui = s.ui.C;
  const item = openItemFor(s, r.id);
  const last = lastEvent(r);
  const now = r.state === 'Done' ? `Done. PR #${r.pr.n} is open on ${r.pr.repo}.`
    : r.state === 'Cancelled' ? 'You cancelled this Run.'
    : item ? 'Waiting for you.' : last ? last.plain : 'Waiting for room on the host.';
  const nodes = r.steps.map((st) => `<div class="vc-node ${st.status}"><div class="dot">${st.status === 'passed' ? '✓' : st.status === 'failed' ? '✗' : ''}</div>
    <b>${e(st.name)}</b><div class="passes">${st.passes.length > 1 ? `${st.passes.length} passes · ` : ''}${e(st.proof)}</div></div>`);
  return `
  <button class="ghost" ${act('nav', 'C:home')}>← Desk</button>
  <div style="display:flex;align-items:baseline;gap:12px;margin-top:6px">
    <h2 style="margin:0">${e(r.title)}</h2><span class="pill ${r.state}">${e(runStateLabel(r))}</span>
    <span class="muted">${r.id} · ${e(r.loop)} · $${r.cost.toFixed(2)} of $${r.stopRules.cost}</span>
    <div style="flex:1"></div>${TERMINAL.includes(r.state) ? '' : `<button class="danger" ${act('cancel')}>Cancel</button>`}
  </div>
  <div class="vc-pipe">${nodes.join('<div class="vc-line"></div>')}</div>
  ${item ? itemC(item) : `<div class="vc-card"><div class="meta">NOW</div><div class="vc-now">${e(now)}</div></div>`}
  ${r.pr ? `<div class="vc-card" style="border-left:5px solid var(--ok)"><div class="meta">YOUR PULL REQUEST</div>
    <div style="font-size:18px"><b>#${r.pr.n} ${e(r.pr.title)}</b></div><div class="muted">${r.pr.repo} · ${r.pr.files} files · checks ${r.pr.checks}</div>
    <div class="vc-opts"><button class="primary">Open on GitHub ↗</button><button>Raise a follow-up</button></div></div>` : ''}
  ${TERMINAL.includes(r.state) ? '' : `<div class="vc-card"><div class="meta">STEER THIS RUN</div>
    <div style="display:flex;gap:8px"><input id="c-steer" data-submit="c-steer-btn" placeholder="Tell the agent something, exactly as you'd say it"><button id="c-steer-btn" ${act('steer', 'C:c-steer')}>Send</button></div>
    <label class="muted" style="font-size:12px"><input type="checkbox" style="width:auto" ${ui.interrupt ? 'checked' : ''} ${act('set', 'C:interrupt')}> Stop what it's doing now</label></div>`}
  <button class="ghost" ${act('toggle', 'C:rawLog')}>${ui.rawLog ? '▾ Hide' : '▸ Show'} everything the agent did</button>
  ${ui.rawLog ? `<div class="vc-raw" data-scroll="c-raw">${allEvents(r).map((x) => `<div class="${x.kind}">${x.t} ${KIND_ICON[x.kind]} ${e(x.text)}</div>`).join('')}</div>` : ''}`;
}

// ---------- Raise wizard ----------

function wizardC(s) {
  const ui = s.ui.C;
  const g = s.grill;
  const stage = ui.wizard === 'loop' ? 0 : g.done ? 2 : 1;
  const head = `<div style="display:flex;justify-content:space-between"><div class="vc-steps">
      ${['Pick a Loop', 'Questions', 'Review Brief'].map((t, n) => `<span class="${n === stage ? 'on' : ''}">${n + 1}. ${t}</span>`).join('')}</div>
      <button class="ghost" ${act('set', 'C:wizard')} data-val="">✕</button></div>`;
  let inner;
  if (stage === 0) {
    inner = `<h2 style="margin-top:0">What kind of work?</h2>
      <textarea id="c-request" rows="2" placeholder="${e(DEFAULT_REQUEST)}" style="font-size:16px;margin-bottom:12px"></textarea>
      <div class="vc-lgrid">${LOOPS.map((l) => `<div class="vc-lcard" ${l.id === 'fix-bug' ? 'data-action="wizStart"' : ''}>
        <b>${e(l.name)}</b> <span class="muted" style="font-size:12px">${l.where}</span><div class="muted" style="font-size:13px">${e(l.blurb)}</div>
        ${l.id === 'fix-bug' ? '' : '<div class="muted" style="font-size:11px;margin-top:4px">(not wired in this prototype)</div>'}</div>`).join('')}</div>`;
  } else if (stage === 1) {
    const q = GRILL[g.turn];
    inner = `<div class="muted">Question ${g.turn + 1} of about ${GRILL.length} · Grilling for <b>Fix a bug</b></div>
      <div class="vc-q">${e(q.q)}</div>
      <div class="vc-opts">${q.chips.map((c) => `<button ${act('grillAnswer', 'c-ans')} data-val="${e(c)}">${e(c)}</button>`).join('')}</div>
      <div style="display:flex;gap:8px;margin-top:14px"><input id="c-ans" data-submit="c-ans-btn" placeholder="Or answer in your own words"><button id="c-ans-btn" class="primary" ${act('grillAnswer', 'c-ans')}>Next</button></div>
      <div class="muted" style="font-size:12px;margin-top:16px">So far: ${e(g.brief.request)} ${g.brief.decisions.map(e).join(' · ')}</div>`;
  } else {
    const b = g.brief;
    inner = `<h2 style="margin-top:0">Here's what will run</h2>
      <div class="vc-doc">
        <div style="font-size:17px">${e(b.request)}</div>
        ${Object.entries(b.inputs).map(([k, v]) => `<h5>${k}</h5><div>${e(v)}</div>`).join('')}
        <h5>Decided</h5>${b.decisions.map((d) => `<div>${e(d)}</div>`).join('')}
        <h5>Assumed</h5>${b.assumptions.map((d) => `<div>${e(d)}</div>`).join('')}
        <h5>How</h5><div>${e(b.loop)} v${b.loopVersion}: ${LOOPS[0].steps.map((st) => st.name).join(' → ')} · on ${e(b.workspace)} · up to $${LOOPS[0].stopRules.cost}</div>
      </div>
      <div class="vc-opts" style="justify-content:flex-end"><button>Change something</button><button class="primary" ${act('raise')}>Approve &amp; raise</button></div>`;
  }
  return `<div class="vc-wiz"><div class="panel">${head}${inner}</div></div>`;
}

window.PROTO_ACTIONS = {
  wizStart: () => update((s) => { startGrill(s, readInput('c-request')); s.ui.C.wizard = 'grill'; }),
};
