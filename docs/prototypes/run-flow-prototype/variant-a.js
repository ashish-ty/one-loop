// PROTOTYPE — Variant A, "Thread": the Conversation is the whole app.
// Grilling, the Brief, the live Run, its Inbox items and the PR all arrive as cards in one stream.
// The Inbox is a drawer, and the composer switches between talking to Grilling and steering the Run.

VARIANTS.A = {
  name: 'Thread',
  render(s) {
    const ui = s.ui.A;
    return `
    <style>
      .va { display: grid; grid-template-columns: 240px 1fr ${ui.inboxOpen ? '360px' : ''}; height: 100%; }
      .va-side { border-right: 1px solid var(--line); background: #fbfbfa; padding: 14px 10px; display: flex; flex-direction: column; gap: 6px; }
      .va-side .logo { font-weight: 800; padding: 0 6px 10px; }
      .va-conv { padding: 7px 8px; border-radius: 6px; cursor: default; display: flex; justify-content: space-between; }
      .va-conv.on { background: var(--accent-soft); font-weight: 600; }
      .va-main { display: flex; flex-direction: column; min-height: 0; }
      .va-head { padding: 12px 20px; border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; align-items: center; background: #fff; }
      .va-stream { flex: 1; overflow: auto; padding: 20px 0 120px; }
      .va-col { max-width: 760px; margin: 0 auto; padding: 0 20px; display: flex; flex-direction: column; gap: 12px; }
      .va-msg { max-width: 80%; padding: 9px 13px; border-radius: 12px; }
      .va-msg.member { align-self: flex-end; background: var(--accent); color: #fff; border-bottom-right-radius: 3px; }
      .va-msg.agent { align-self: flex-start; background: #fff; border: 1px solid var(--line); border-bottom-left-radius: 3px; }
      .va-card { background: #fff; border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
      .va-card h4 { margin: 0 0 8px; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
      .va-card.needs { border: 2px solid var(--warn); }
      .va-steps { display: flex; gap: 4px; margin: 8px 0; }
      .va-steps div { flex: 1; padding: 4px 6px; border-radius: 4px; font-size: 12px; background: #f1f1ee; }
      .va-steps .running { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
      .va-steps .passed { background: var(--ok-soft); color: var(--ok); }
      .va-steps .failed { background: var(--bad-soft); color: var(--bad); }
      .va-ev { font-family: var(--mono); font-size: 12px; color: var(--muted); padding: 1px 0; }
      .va-ev.proof-pass { color: var(--ok); } .va-ev.proof-fail { color: var(--bad); } .va-ev.steer, .va-ev.member { color: var(--accent); }
      .va-tree { border-left: 2px solid var(--line); margin: 6px 0 0 4px; padding-left: 10px; }
      .va-compose { border-top: 1px solid var(--line); background: #fff; padding: 10px 20px 64px; }
      .va-compose .inner { max-width: 760px; margin: 0 auto; }
      .va-tabs { display: flex; gap: 4px; margin-bottom: 6px; }
      .va-tabs button.on { background: var(--ink); color: #fff; border-color: var(--ink); }
      .va-row { display: flex; gap: 8px; align-items: center; }
      .va-drawer { border-left: 1px solid var(--line); background: #fff; overflow: auto; padding: 14px; }
      .va-drawer h5 { margin: 14px 0 6px; text-transform: uppercase; font-size: 11px; color: var(--muted); letter-spacing: .05em; }
      .va-item { border: 1px solid var(--line); border-radius: 8px; padding: 10px; margin-bottom: 8px; }
      .va-item.resolved { opacity: .5; }
      .va-brief dt { font-size: 11px; text-transform: uppercase; color: var(--muted); margin-top: 8px; }
      .va-brief dd { margin: 2px 0 0; }
    </style>
    <div class="va">
      ${sideA(s)}
      <div class="va-main">
        <div class="va-head">
          <div><b>Session logout bug</b> <span class="muted">· Conversation</span></div>
          <button ${act('toggle', 'A:inboxOpen')}>Inbox ${needsCount(s) ? `<span class="badge">${needsCount(s)}</span>` : ''}</button>
        </div>
        <div class="va-stream" data-scroll="a-stream"><div class="va-col">${streamA(s)}</div></div>
        ${composerA(s)}
      </div>
      ${ui.inboxOpen ? drawerA(s) : ''}
    </div>`;
  },
};

function sideA(s) {
  return `<div class="va-side">
    <div class="logo">one-loop</div>
    <button class="primary">+ New chat</button>
    <div class="muted" style="margin:10px 6px 2px;font-size:12px">Conversations</div>
    <div class="va-conv on"><span>Session logout bug</span>${s.run ? `<span class="pill ${s.run.state}">${s.run.state}</span>` : ''}</div>
    ${SEED_CONVERSATIONS.map((c) => `<div class="va-conv"><span>${e(c.title)}</span><span class="muted">${c.age}</span></div>`).join('')}
    <div style="flex:1"></div>
    <div class="muted" style="font-size:12px;padding:6px">Runs · Loops · Settings</div>
  </div>`;
}

function streamA(s) {
  const g = s.grill;
  if (!g.started) {
    return `<div class="va-msg agent">What do you need? Describe it and I'll ask until it's sharp, then pick a Loop and raise a Run.</div>`;
  }
  const parts = g.messages.map((m) => {
    if (m.brief) return `<div class="va-msg agent">${e(m.text)}</div>${briefCardA(s)}`;
    return `<div class="va-msg ${m.who}">${e(m.text)}${m.chips ? `<div class="chips">${m.chips.map((c) => `<button ${act('grillAnswer', 'a-input')} data-val="${e(c)}">${e(c)}</button>`).join('')}</div>` : ''}</div>`;
  });
  if (s.run) parts.push(runCardA(s));
  const item = s.run && openItemFor(s, s.run.id);
  if (item) parts.push(itemCardA(item, true));
  if (s.run && s.run.pr) parts.push(prCardA(s.run));
  return parts.join('');
}

function briefCardA(s) {
  const b = s.grill.brief;
  const raised = !!s.run;
  return `<div class="va-card">
    <h4><span>Brief</span><span class="muted" style="font-weight:400">${e(b.loop)} v${b.loopVersion} · ${e(b.workspace)}</span></h4>
    <dl class="va-brief">
      <dt>Request</dt><dd>${e(b.request)}</dd>
      ${Object.entries(b.inputs).map(([k, v]) => `<dt>${k}</dt><dd>${e(v) || '<span class="muted">—</span>'}</dd>`).join('')}
      <dt>Decisions</dt><dd>${b.decisions.map(e).join('<br>')}</dd>
      <dt>Assumptions</dt><dd>${b.assumptions.map(e).join('<br>')}</dd>
    </dl>
    <div class="va-row" style="margin-top:12px">
      ${raised ? '<span class="muted">✓ Approved and raised as R-142</span>' : `<button class="primary" ${act('raise')}>Approve Brief &amp; raise</button><span class="muted">or reply below to change it</span>`}
    </div>
  </div>`;
}

function runCardA(s) {
  const r = s.run;
  const open = s.ui.A.treeOpen;
  const recent = allEvents(r).slice(-4);
  return `<div class="va-card">
    <h4><span>${r.id} · ${e(r.title)}</span><span class="pill ${r.state}">${e(runStateLabel(r))}</span></h4>
    <div class="muted" style="font-size:12px">${e(r.loop)} v${r.version} · $${r.cost.toFixed(2)} of $${r.stopRules.cost} · ${Math.round(r.minutes)} of ${r.stopRules.minutes} min</div>
    <div class="va-steps">${r.steps.map((st) => `<div class="${st.status}">${STATUS_ICON[st.status]} ${e(st.name)}${st.passes.length > 1 ? ` ×${st.passes.length}` : ''}</div>`).join('')}</div>
    ${open ? treeA(r) : recent.map((x) => `<div class="va-ev ${x.kind}">${KIND_ICON[x.kind]} ${e(x.text)}</div>`).join('')}
    <div class="va-row" style="margin-top:8px">
      <button class="ghost" ${act('toggle', 'A:treeOpen')}>${open ? 'Show less' : 'Show full activity'}</button>
      ${TERMINAL.includes(r.state) ? '' : `<button class="ghost danger" ${act('cancel')}>Cancel Run</button>`}
    </div>
  </div>`;
}

function treeA(r) {
  const sys = r.system.map((x) => `<div class="va-ev ${x.kind}">${x.t} ${KIND_ICON[x.kind]} ${e(x.text)}</div>`).join('');
  const steps = r.steps.map((st) => `
    <div style="margin-top:6px"><b>${STATUS_ICON[st.status]} ${e(st.name)}</b> <span class="muted">· Proof: ${e(st.proof)}</span></div>
    ${st.passes.map((p) => `<div class="va-tree"><div class="muted">Pass ${p.n} · ${p.status}</div>${p.events.map((x) => `<div class="va-ev ${x.kind}">${x.t} ${KIND_ICON[x.kind]} ${e(x.text)}</div>`).join('')}</div>`).join('')}`).join('');
  return `<div class="va-tree" style="border:none;padding:0;margin:0"><div class="muted">Before the first step</div>${sys}${steps}</div>`;
}

function itemCardA(item, inline) {
  const isApprove = item.kind === 'approve';
  return `<div class="${inline ? 'va-card needs' : `va-item ${item.status}`}">
    <h4 style="margin:0 0 6px"><span>${inline ? '⏸ Needs you: ' : ''}${e(item.title)}</span>${inline ? '' : `<span class="muted" style="font-weight:400;font-size:12px">${item.at}</span>`}</h4>
    ${inline ? '' : `<div class="muted" style="font-size:12px">${item.runId} · ${e(item.runTitle)}</div>`}
    <div style="margin:6px 0">${e(item.body)}</div>
    ${item.question ? `<div style="margin:6px 0"><b>${e(item.question)}</b></div>` : ''}
    ${item.proposals ? `<div style="margin:6px 0">${item.proposals.map((p) => `<div>⇪ ${e(p)}</div>`).join('')}</div>` : ''}
    ${item.status === 'open' && item.options ? `
      ${isApprove ? '<input id="rejectFeedback" placeholder="Feedback if you reject (optional)" style="margin:6px 0">' : ''}
      <div class="va-row" style="flex-wrap:wrap">${item.options.map((o, i) => `<button class="${i === 0 ? 'good' : ''}" ${act('answer', item.id)} data-val="${e(o)}">${e(o)}</button>`).join('')}</div>`
      : item.status === 'open' ? `<button ${act('answer', item.id)}>Mark seen</button>` : `<div class="muted">✓ ${e(item.resolution)}</div>`}
  </div>`;
}

function prCardA(r) {
  const p = r.pr;
  return `<div class="va-card" style="border-color:var(--ok)">
    <h4><span>⇪ PR #${p.n} · ${e(p.title)}</span><span class="pill ${p.checks === 'passing' ? 'Done' : 'Running'}">checks ${p.checks}</span></h4>
    <div class="muted">${p.repo} · ${p.branch} → main · ${p.files} files · <span style="color:var(--ok)">+${p.plus}</span> <span style="color:var(--bad)">−${p.minus}</span></div>
    <div class="va-row" style="margin-top:10px"><button class="primary">Open on GitHub ↗</button><button>View diff</button><button>Raise a follow-up</button></div>
  </div>`;
}

function composerA(s) {
  const ui = s.ui.A;
  const live = s.run && !TERMINAL.includes(s.run.state);
  const mode = live ? ui.composer : 'grill';
  const tabs = live ? `<div class="va-tabs">
      <button class="${mode === 'steer' ? 'on' : ''}" ${act('set', 'A:composer')} data-val="steer">Steer ${s.run.id}</button>
      <button class="${mode === 'grill' ? 'on' : ''}" ${act('set', 'A:composer')} data-val="grill">Talk to Grilling</button>
    </div>` : '';
  if (mode === 'steer') {
    return `<div class="va-compose"><div class="inner">${tabs}
      <div class="va-row"><input id="a-steer" data-submit="a-steer-btn" placeholder="Steering note: goes to the Harness exactly as written">
      <button id="a-steer-btn" class="primary" ${act('steer', 'A:a-steer')}>Send</button></div>
      <label class="muted" style="font-size:12px"><input type="checkbox" style="width:auto" ${ui.interrupt ? 'checked' : ''} ${act('set', 'A:interrupt')}> Interrupt the current turn</label>
    </div></div>`;
  }
  const g = s.grill;
  const btn = g.started ? `<button id="a-send" class="primary" ${act('grillAnswer', 'a-input')}>Send</button>` : `<button id="a-send" class="primary" ${act('startGrill', 'a-input')}>Start</button>`;
  return `<div class="va-compose"><div class="inner">${tabs}
    <div class="va-row"><input id="a-input" data-submit="a-send" placeholder="${g.started ? 'Reply…' : e(DEFAULT_REQUEST)}">${btn}</div>
    ${g.started ? '' : '<div class="muted" style="font-size:12px;margin-top:4px">Press Start with an empty box to use the sample request.</div>'}
  </div></div>`;
}

function drawerA(s) {
  const needs = s.inbox.filter((i) => i.tier === 'needs');
  const fyi = s.inbox.filter((i) => i.tier === 'fyi');
  return `<div class="va-drawer">
    <div class="va-row" style="justify-content:space-between"><b>Inbox</b><button class="ghost" ${act('toggle', 'A:inboxOpen')}>✕</button></div>
    <h5>Needs you</h5>${needs.map((i) => itemCardA(i, false)).join('') || '<div class="muted">Nothing.</div>'}
    <h5>FYI</h5>${fyi.map((i) => itemCardA(i, false)).join('')}
  </div>`;
}
