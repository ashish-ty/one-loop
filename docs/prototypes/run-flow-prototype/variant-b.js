// PROTOTYPE — Variant B, "Workbench": separate screens, dense panes, built for people who run many Runs.
// Raise = form | Grilling chat | live draft Brief (side by side). Run = step tree | log | right rail.
// Inbox = two-tier list with a detail pane, like a mail client.

VARIANTS.B = {
  name: 'Workbench',
  render(s) {
    const ui = s.ui.B;
    const screens = { raise: raiseB, runs: runsB, run: runB, inbox: inboxB };
    return `
    <style>
      .vb { display: grid; grid-template-columns: 64px 1fr; height: 100%; }
      .vb-nav { background: #1d1d1b; color: #ccc; display: flex; flex-direction: column; align-items: center; padding: 12px 0; gap: 4px; }
      .vb-nav button { width: 52px; background: transparent; border: none; color: #bbb; font-size: 11px; padding: 8px 0; border-radius: 8px; position: relative; }
      .vb-nav button .big { display: block; font-size: 18px; }
      .vb-nav button.on { background: #333; color: #fff; }
      .vb-nav .badge { position: absolute; top: 2px; right: 4px; }
      .vb-screen { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
      .vb-top { padding: 10px 16px; border-bottom: 1px solid var(--line); background: #fff; display: flex; align-items: center; gap: 12px; }
      .vb-top h2 { margin: 0; font-size: 16px; }
      .vb-cols { flex: 1; display: grid; min-height: 0; }
      .vb-pane { border-right: 1px solid var(--line); overflow: auto; padding: 14px; background: #fff; min-height: 0; }
      .vb-pane:last-child { border-right: none; }
      .vb-pane h3 { margin: 0 0 10px; font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
      .vb-loop { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; margin-bottom: 6px; cursor: pointer; }
      .vb-loop.on { border-color: var(--accent); background: var(--accent-soft); }
      .vb-chat { display: flex; flex-direction: column; gap: 8px; }
      .vb-chat .m { padding: 6px 10px; border-radius: 8px; background: #f3f3f0; }
      .vb-chat .m.member { background: var(--accent-soft); align-self: flex-end; }
      .vb-field { margin-bottom: 10px; } .vb-field label { display: block; font-size: 11px; color: var(--muted); text-transform: uppercase; margin-bottom: 3px; }
      .vb-tree .st { padding: 6px 8px; border-radius: 6px; margin-bottom: 2px; }
      .vb-tree .pass { padding: 3px 8px 3px 26px; border-radius: 6px; cursor: pointer; font-size: 13px; }
      .vb-tree .pass.on, .vb-tree .sys.on { background: var(--accent-soft); }
      .vb-tree .sys { padding: 6px 8px; border-radius: 6px; cursor: pointer; }
      .s-running { color: var(--accent); } .s-passed { color: var(--ok); } .s-failed { color: var(--bad); } .s-pending { color: var(--muted); }
      .vb-log { font-family: var(--mono); font-size: 12px; }
      .vb-log div { padding: 3px 0; border-bottom: 1px dashed #eee; }
      .vb-log .proof-pass { color: var(--ok); } .vb-log .proof-fail { color: var(--bad); } .vb-log .steer, .vb-log .member { color: var(--accent); } .vb-log .gated { color: #7b1fa2; }
      .vb-box { border: 1px solid var(--line); border-radius: 8px; padding: 10px; margin-bottom: 12px; }
      .vb-box.needs { border: 2px solid var(--warn); background: var(--warn-soft); }
      .vb-kv { display: grid; grid-template-columns: 90px 1fr; gap: 3px 8px; font-size: 13px; }
      .vb-table { width: 100%; border-collapse: collapse; background: #fff; }
      .vb-table td, .vb-table th { text-align: left; padding: 8px 12px; border-bottom: 1px solid var(--line); }
      .vb-table th { font-size: 11px; text-transform: uppercase; color: var(--muted); }
      .vb-table tr.click { cursor: pointer; } .vb-table tr.click:hover { background: #fafaf8; }
      .vb-irow { padding: 8px 10px; border-radius: 6px; cursor: pointer; border-bottom: 1px solid #f0f0ee; }
      .vb-irow.on { background: var(--accent-soft); } .vb-irow.resolved { opacity: .5; }
      .vb-meter { height: 5px; background: #eee; border-radius: 3px; overflow: hidden; width: 90px; display: inline-block; vertical-align: middle; }
      .vb-meter i { display: block; height: 100%; background: var(--accent); }
    </style>
    <div class="vb">
      <div class="vb-nav">
        <div style="font-weight:800;color:#fff;margin-bottom:10px">∞</div>
        ${navB('raise', '+', 'Raise', ui)}${navB('runs', '▶', 'Runs', ui)}${navB('inbox', '✉', 'Inbox', ui, needsCount(s))}
        <div style="flex:1"></div>${navB('loops', '⚙', 'Loops', ui)}
      </div>
      <div class="vb-screen">${(screens[ui.screen === 'run' && !s.run ? 'runs' : ui.screen] || runsB)(s)}</div>
    </div>`;
  },
};

function navB(screen, icon, label, ui, badge) {
  const on = ui.screen === screen || (screen === 'runs' && ui.screen === 'run');
  return `<button class="${on ? 'on' : ''}" ${act('nav', `B:${screen === 'loops' ? 'runs' : screen}`)}><span class="big">${icon}</span>${label}${badge ? `<span class="badge">${badge}</span>` : ''}</button>`;
}

// ---------- Raise ----------

function raiseB(s) {
  const ui = s.ui.B;
  const g = s.grill;
  const loop = LOOPS.find((l) => l.id === ui.loopId);
  return `
  <div class="vb-top"><h2>Raise a Run</h2><span class="muted">Grilling is <b>${loop.grilling}</b> for ${e(loop.name)}</span></div>
  <div class="vb-cols" style="grid-template-columns: 280px 1fr 340px">
    <div class="vb-pane">
      <h3>Loop</h3>
      ${LOOPS.map((l) => `<div class="vb-loop ${l.id === ui.loopId ? 'on' : ''}" ${act('set', 'B:loopId')} data-val="${l.id}">
        <b>${e(l.name)}</b> <span class="muted" style="font-size:12px">${l.where} · v${l.version}</span><div class="muted" style="font-size:12px">${e(l.blurb)}</div></div>`).join('')}
      <h3 style="margin-top:14px">Workspace</h3>
      <select ${act('set', 'B:workspace')}>${WORKSPACES.map((w) => `<option ${w.name === ui.workspace ? 'selected' : ''}>${w.name}</option>`).join('')}</select>
      <div class="muted" style="font-size:12px;margin-top:4px">${e(WORKSPACES.find((w) => w.name === ui.workspace).repos.join(', '))}</div>
      <h3 style="margin-top:14px">Request</h3>
      <textarea id="b-request" rows="4" placeholder="${e(DEFAULT_REQUEST)}" ${g.started ? 'disabled' : ''}>${g.started ? e(g.brief.request) : ''}</textarea>
      ${g.started ? '' : `<button class="primary" style="margin-top:8px;width:100%" ${act('startGrill', 'b-request')}>Start Grilling</button>
        <div class="muted" style="font-size:12px;margin-top:4px">Empty box = sample request.</div>`}
    </div>
    <div class="vb-pane" style="display:flex;flex-direction:column">
      <h3>Grilling</h3>
      <div class="vb-chat" style="flex:1;overflow:auto" data-scroll="b-chat">
        ${g.started ? g.messages.map((m) => `<div class="m ${m.who}">${e(m.text)}${m.chips ? `<div class="chips">${m.chips.map((c) => `<button ${act('grillAnswer', 'b-reply')} data-val="${e(c)}">${e(c)}</button>`).join('')}</div>` : ''}</div>`).join('')
          : '<div class="muted">Pick a Loop, describe what you need, and Grilling asks until the Brief is sharp.</div>'}
      </div>
      ${g.started && !g.done ? `<div style="display:flex;gap:6px;margin-top:8px"><input id="b-reply" data-submit="b-send" placeholder="Reply…"><button id="b-send" class="primary" ${act('grillAnswer', 'b-reply')}>Send</button></div>` : ''}
    </div>
    <div class="vb-pane">${briefB(s)}</div>
  </div>`;
}

function briefB(s) {
  const g = s.grill;
  if (!g.started) return '<h3>Draft Brief</h3><div class="muted">Fills in live as you answer.</div>';
  const b = g.brief;
  const field = (label, val, arg, rows = 2) => `<div class="vb-field"><label>${label}</label><textarea rows="${rows}" ${act('briefEdit', arg)}>${e(val)}</textarea></div>`;
  return `<h3>Draft Brief ${g.done ? '' : `<span style="text-transform:none">· ${g.turn}/${GRILL.length} answered</span>`}</h3>
    <div class="vb-field"><label>Loop · Workspace</label>${e(b.loop)} v${b.loopVersion} · ${e(b.workspace)}</div>
    ${field('Request', b.request, 'brief:request')}
    ${Object.entries(b.inputs).map(([k, v]) => field(k, v, `input:${k}`)).join('')}
    <div class="vb-field"><label>Decisions</label>${b.decisions.map((d) => `<div>• ${e(d)}</div>`).join('') || '<span class="muted">—</span>'}</div>
    <div class="vb-field"><label>Assumptions</label>${b.assumptions.map((d) => `<div>• ${e(d)}</div>`).join('') || '<span class="muted">—</span>'}</div>
    <button class="primary" style="width:100%" ${g.done && !s.run ? '' : 'disabled'} ${act('raise')}>${s.run ? 'Raised as R-142' : 'Approve Brief & raise'}</button>`;
}

// ---------- Runs list ----------

function runsB(s) {
  const rows = [s.run ? { ...s.run, step: s.run.cur >= 0 ? `${curStep(s.run).name} · pass ${curPass(s.run).n}` : 'Before first step', live: true } : null, ...SEED_RUNS].filter(Boolean);
  return `<div class="vb-top"><h2>Runs</h2><span class="muted">Everyone's Runs · filter: <b>All</b> | Mine</span></div>
  <div style="overflow:auto;flex:1"><table class="vb-table">
    <tr><th>Run</th><th>Loop</th><th>Owner</th><th>State</th><th>Where</th><th>Cost</th></tr>
    ${rows.map((r) => `<tr class="${r.live ? 'click' : ''}" ${r.live ? act('nav', 'B:run') : ''}><td><b>${r.id}</b> ${e(r.title)}</td><td>${e(r.loop)}</td><td>${e(r.owner)}</td>
      <td><span class="pill ${r.state}">${e(r.reason ? `${r.state} · ${r.reason}` : r.state)}</span></td><td class="muted">${e(r.step)}</td><td>$${r.cost.toFixed(2)}</td></tr>`).join('')}
  </table></div>`;
}

// ---------- Run ----------

function runB(s) {
  const r = s.run;
  const ui = s.ui.B;
  const sel = ui.sel || (r.cur >= 0 ? `${r.cur}:${curPass(r).n}` : 'sys');
  const events = sel === 'sys' ? r.system : (() => { const [si, pn] = sel.split(':').map(Number); return r.steps[si].passes[pn - 1]?.events || []; })();
  const item = openItemFor(s, r.id);
  return `
  <div class="vb-top">
    <h2>${r.id} · ${e(r.title)}</h2><span class="pill ${r.state}">${e(runStateLabel(r))}</span>
    <span class="muted">${e(r.loop)} v${r.version} · ${e(r.workspace)} · Owner: you</span>
    <div style="flex:1"></div>
    ${TERMINAL.includes(r.state) ? (r.state === 'Done' ? '' : '<button>Retry</button>') : `<button class="danger" ${act('cancel')}>Cancel</button>`}
  </div>
  <div class="vb-cols" style="grid-template-columns: 260px 1fr 320px">
    <div class="vb-pane vb-tree">
      <h3>Steps</h3>
      <div class="sys ${sel === 'sys' ? 'on' : ''}" ${act('set', 'B:sel')} data-val="sys">• Queue, container, start steps</div>
      ${r.steps.map((st, si) => `<div class="st s-${st.status}"><b>${STATUS_ICON[st.status]} ${e(st.name)}</b><div class="muted" style="font-size:12px">Proof: ${e(st.proof)}${st.repeats ? ` · ${st.repeats}` : ''}</div></div>
        ${st.passes.map((p) => `<div class="pass s-${p.status} ${sel === `${si}:${p.n}` ? 'on' : ''}" ${act('set', 'B:sel')} data-val="${si}:${p.n}">${STATUS_ICON[p.status]} Pass ${p.n} <span class="muted">(${p.events.length})</span></div>`).join('')}`).join('')}
      ${ui.sel ? `<button class="ghost" style="margin-top:8px" ${act('set', 'B:sel')} data-val="">↓ Follow live</button>` : ''}
    </div>
    <div class="vb-pane"><h3>Activity ${ui.sel ? '(pinned)' : '(following live)'}</h3>
      <div class="vb-log" data-scroll="b-log">${events.map((x) => `<div class="${x.kind}"><span class="muted">${x.t}</span> ${KIND_ICON[x.kind]} ${e(x.text)}</div>`).join('') || '<span class="muted">No events yet.</span>'}</div>
    </div>
    <div class="vb-pane">
      ${item ? itemDetailB(item, true) : ''}
      <div class="vb-box"><h3>Run</h3><div class="vb-kv">
        <span class="muted">Cost</span><span><span class="vb-meter"><i style="width:${Math.min(100, (r.cost / r.stopRules.cost) * 100)}%"></i></span> $${r.cost.toFixed(2)} / $${r.stopRules.cost}</span>
        <span class="muted">Time</span><span>${Math.round(r.minutes)} / ${r.stopRules.minutes} min</span>
        <span class="muted">Failed Proofs</span><span>${r.steps.flatMap((st) => st.passes).filter((p) => p.status === 'failed').length} / ${r.stopRules.failedProofs}</span>
      </div></div>
      ${r.proposals.length && !r.pr ? `<div class="vb-box"><h3>Proposals</h3>${r.proposals.map((p) => `<div>⇪ ${e(p)}</div>`).join('')}<div class="muted" style="font-size:12px;margin-top:4px">one-loop performs these after the Proof passes.</div></div>` : ''}
      ${r.pr ? `<div class="vb-box" style="border-color:var(--ok)"><h3>Pull request</h3><b>#${r.pr.n} ${e(r.pr.title)}</b>
        <div class="muted" style="font-size:12px">${r.pr.repo} · ${r.pr.files} files +${r.pr.plus} −${r.pr.minus} · checks ${r.pr.checks}</div><button class="primary" style="margin-top:6px">Open on GitHub ↗</button></div>` : ''}
      ${TERMINAL.includes(r.state) ? '' : `<div class="vb-box"><h3>Steer</h3>
        <textarea id="b-steer" rows="2" placeholder="Steering note to the Harness"></textarea>
        <label class="muted" style="font-size:12px;display:block;margin:4px 0"><input type="checkbox" style="width:auto" ${ui.interrupt ? 'checked' : ''} ${act('set', 'B:interrupt')}> Interrupt current turn</label>
        <button ${act('steer', 'B:b-steer')}>Send note</button></div>`}
      <div class="vb-box"><h3>Brief</h3><div style="font-size:13px">${e(r.brief.request)}</div>${r.brief.decisions.map((d) => `<div class="muted" style="font-size:12px">• ${e(d)}</div>`).join('')}</div>
    </div>
  </div>`;
}

// ---------- Inbox ----------

function itemDetailB(item, onRun) {
  return `<div class="vb-box ${item.status === 'open' && item.tier === 'needs' ? 'needs' : ''}">
    <h3>${onRun ? 'Needs you · ' : ''}${e(item.title)}</h3>
    ${onRun ? '' : `<div style="margin-bottom:6px"><a href="#" ${act('nav', 'B:run')}>${item.runId}</a> · ${e(item.runTitle)} · ${e(item.loop)} · ${item.at}</div>`}
    <div>${e(item.body)}</div>
    ${item.question ? `<p><b>${e(item.question)}</b></p>` : ''}
    ${item.proposals ? `<div style="margin:6px 0"><div class="muted" style="font-size:12px">If you approve, one-loop will:</div>${item.proposals.map((p) => `<div>⇪ ${e(p)}</div>`).join('')}</div>` : ''}
    ${item.status !== 'open' ? `<div class="muted" style="margin-top:6px">✓ ${e(item.resolution)}</div>`
      : item.options ? `${item.kind === 'approve' ? '<textarea id="rejectFeedback" rows="2" placeholder="Feedback (sent if you reject)" style="margin-top:6px"></textarea>' : ''}
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">${item.options.map((o, i) => `<button class="${i === 0 ? 'good' : ''}" ${act('answer', item.id)} data-val="${e(o)}">${e(o)}</button>`).join('')}</div>`
      : `<button style="margin-top:8px" ${act('answer', item.id)}>Mark seen</button>`}
  </div>`;
}

function inboxB(s) {
  const ui = s.ui.B;
  const sel = s.inbox.find((i) => i.id === ui.inboxSel) || s.inbox[0];
  const row = (i) => `<div class="vb-irow ${i.status} ${sel && sel.id === i.id ? 'on' : ''}" ${act('set', 'B:inboxSel')} data-val="${i.id}">
    <div style="display:flex;justify-content:space-between"><b>${e(i.title)}</b><span class="muted" style="font-size:12px">${i.at}</span></div>
    <div class="muted" style="font-size:12px">${i.runId} · ${e(i.runTitle)}</div></div>`;
  return `<div class="vb-top"><h2>Inbox</h2><span class="muted">Only items from Runs you own</span></div>
  <div class="vb-cols" style="grid-template-columns: 340px 1fr">
    <div class="vb-pane" style="padding:8px">
      <h3 style="margin:6px">Needs you (${needsCount(s)})</h3>${s.inbox.filter((i) => i.tier === 'needs').map(row).join('')}
      <h3 style="margin:14px 6px 6px">FYI</h3>${s.inbox.filter((i) => i.tier === 'fyi').map(row).join('')}
    </div>
    <div class="vb-pane" style="background:var(--bg)">${sel ? itemDetailB(sel, false) : ''}</div>
  </div>`;
}
