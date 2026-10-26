// PROTOTYPE — Variant B, "Board": the Map is a status board (Blocked · Ready · In progress · Resolved),
// with the fog, scope and activity in a right rail. A Ticket opens as its own full page, laid out
// like the Run page: question and links left, the work in the middle, the Map's decisions on the right.

VARIANTS.B = {
  name: 'Board',
  render(s) {
    const ui = s.ui.B;
    const body = ui.screen === 'ticket' && ui.tid ? ticketB(s, tk(s, ui.tid)) : ui.screen === 'briefs' ? briefsB(s) : boardB(s);
    return `
    <style>
      .vb-top { padding: 12px 18px; border-bottom: 1px solid var(--line); background: #fff; }
      .vb-top h2 { margin: 0; font-size: 17px; }
      .vb-tabs { display: flex; gap: 4px; margin-top: 8px; } .vb-tabs button { border-radius: 99px; }
      .vb-tabs button.on { background: var(--ink); color: #fff; border-color: var(--ink); }
      .vb-prog { height: 6px; background: #eee; border-radius: 3px; overflow: hidden; margin-top: 8px; } .vb-prog i { display: block; height: 100%; background: var(--ok); }
      .vb-main { display: grid; grid-template-columns: 1fr 280px; min-height: calc(100% - 110px); }
      .vb-cols { display: grid; grid-template-columns: repeat(4, minmax(170px, 1fr)); gap: 10px; padding: 14px; align-items: start; }
      .vb-col h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); margin: 0 0 8px; }
      .vb-card { background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; cursor: pointer; }
      .vb-card:hover { border-color: #bbb; } .vb-card.frontier { border-left: 4px solid var(--accent); } .vb-card.blocked { opacity: .75; }
      .vb-card.closed { background: #fafaf8; }
      .vb-rail { border-left: 1px solid var(--line); background: #fff; padding: 14px; }
      .vb-rail h4 { font-size: 12px; text-transform: uppercase; color: var(--muted); margin: 14px 0 6px; } .vb-rail h4:first-child { margin-top: 0; }
      .vb-rail ul { margin: 0; padding-left: 16px; }
      .vb-tp { display: grid; grid-template-columns: 260px 1fr 300px; min-height: calc(100% - 60px); }
      .vb-tp > div { padding: 16px; border-right: 1px solid var(--line); background: #fff; overflow: auto; } .vb-tp > div:last-child { border-right: none; background: #fafaf8; }
    </style>
    <div class="shell">${shellNav('Maps')}<div class="screen">${body}</div></div>`;
  },
};

function headerB(s) {
  const done = inLane(s, 'closed').length;
  const ui = s.ui.B;
  return `<div class="vb-top">
    <div class="muted small">Maps › ${s.map.id} · <span class="pill">${s.map.state}</span> · owner ${who('you')}</div>
    <h2>${e(s.map.title)}</h2>
    <div class="muted small" title="${e(s.map.destination)}">Destination: ${e(s.map.destination)}</div>
    <div class="vb-prog" title="${done}/${s.tickets.length} Tickets closed"><i style="width:${(100 * done) / s.tickets.length}%"></i></div>
    <div class="vb-tabs"><button class="${ui.screen !== 'briefs' ? 'on' : ''}" ${act('set', 'B:screen')} data-val="board">Board</button>
      <button class="${ui.screen === 'briefs' ? 'on' : ''}" ${act('set', 'B:screen')} data-val="briefs">Briefs${s.briefs.length ? ` (${s.briefs.length})` : openCount(s) ? '' : ' ●'}</button></div>
  </div>`;
}

function boardB(s) {
  const col = (l) => `<div class="vb-col"><h3>${LANE[l]} · ${inLane(s, l).length}</h3>${inLane(s, l).map((t) => cardB(s, t, l)).join('') || '<div class="muted small">—</div>'}</div>`;
  return `${headerB(s)}
  ${!openCount(s) && s.map.state === 'Open' ? `<div class="note ok" style="margin:12px 14px 0">Every Ticket is closed. <button class="primary" ${act('set', 'B:screen')} data-val="briefs">Go to Briefs</button></div>` : ''}
  <div class="vb-main">
    <div class="vb-cols">${col('blocked')}${col('frontier')}${col('claimed')}${col('closed')}</div>
    <div class="vb-rail">
      <h4>Not yet specified</h4>${s.map.fog.length ? `<ul>${s.map.fog.map((f) => `<li class="small">${e(f.text)}</li>`).join('')}</ul>` : '<div class="muted small">Clear.</div>'}
      <h4>Out of scope</h4><ul>${s.map.outOfScope.map((o) => `<li class="small"><b>${e(o.text)}</b>: ${e(o.why)}</li>`).join('')}</ul>
      <h4>Activity</h4>${s.activity.slice(0, 8).map((a) => `<div class="small" style="margin-bottom:4px">${who(a.who)} ${e(a.text)} <span class="muted">${a.at}</span></div>`).join('')}
    </div>
  </div>`;
}

function cardB(s, t, l) {
  return `<div class="vb-card ${l}" ${act('openTicket', `B:${t.id}`)}>
    <div class="row" style="justify-content:space-between">${typeTag(t)}${who(t.claim)}</div>
    <div style="margin-top:4px">${e(t.title)}</div>
    ${l === 'blocked' ? blockerLine(s, t) : ''}
    ${l === 'closed' && t.resolution ? `<div class="muted small">${e(t.resolution.gist)}</div>` : ''}
    ${t.research && t.status === 'open' ? `<div class="small"><span class="pill ${t.research.state}">${t.research.runId} ${t.research.state}</span></div>` : ''}
    ${t.live ? `<div class="muted small">${e(t.live)}</div>` : ''}
    ${l === 'frontier' ? `<button class="primary small" style="margin-top:6px" ${act('claim', t.id)}>Claim</button>` : ''}
  </div>`;
}

function ticketB(s, t) {
  const deps = unblocks(s, t);
  return `<div class="vb-top"><a ${act('set', 'B:screen')} data-val="board">← ${e(s.map.title)}</a></div>
  <div class="vb-tp">
    <div>
      ${typeTag(t)} <span class="muted small">${t.id} · ${LANE[lane(s, t)]}</span>
      <h3 style="margin:8px 0">${e(t.title)}</h3><div>${e(t.question)}</div>
      <div class="lbl">Claimed by</div>${t.claim ? `${who(t.claim)} ${MEMBERS[t.claim]}` : '<span class="muted">Nobody</span>'}
      <div class="lbl">Blocked by</div>${t.blockedBy.length ? t.blockedBy.map((id) => `<div><a ${act('openTicket', `B:${id}`)}>${e(tk(s, id).title)}</a> ${tk(s, id).status === 'closed' ? '✓' : '<span class="muted">(open)</span>'}</div>`).join('') : '<span class="muted">Nothing</span>'}
      <div class="lbl">Unblocks</div>${deps.length ? deps.map((d) => `<div><a ${act('openTicket', `B:${d.id}`)}>${e(d.title)}</a></div>`).join('') : '<span class="muted">Nothing</span>'}
    </div>
    <div data-scroll="B-work">${ticketWork(s, t)}</div>
    <div>
      <div class="lbl" style="margin-top:0">Map context the agent sees</div>
      <div class="small"><b>Destination:</b> ${e(s.map.destination)}</div>
      <div class="lbl">Decisions so far</div>
      ${s.closeOrder.map((id) => tk(s, id)).filter((x) => x.resolution).map((x) => `<div class="small" style="margin-bottom:6px"><a ${act('openTicket', `B:${x.id}`)}>${e(x.title)}</a><br>${e(x.resolution.gist)}</div>`).join('')}
    </div>
  </div>`;
}

function briefsB(s) {
  return `${headerB(s)}<div style="max-width:720px;margin:0 auto;padding:16px 16px 90px">${endOfMap(s)}</div>`;
}
