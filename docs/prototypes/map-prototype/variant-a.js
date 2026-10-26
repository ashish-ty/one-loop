// PROTOTYPE — Variant A, "Document": the Map is one readable page, like a living doc.
// Destination at the top, then what you can take, what's moving, what's blocked, then the decisions.
// Opening a Ticket slides a sheet over the right of the page; the Map stays visible behind it.

VARIANTS.A = {
  name: 'Document',
  render(s) {
    const t = s.ui.A.sheet && tk(s, s.ui.A.sheet);
    return `
    <style>
      .va { max-width: 780px; margin: 0 auto; padding: 24px 28px 90px; }
      .va h1 { font-size: 22px; margin: 4px 0 6px; }
      .va h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); margin: 26px 0 8px; display: flex; gap: 8px; align-items: center; }
      .va .dest { border-left: 4px solid var(--accent); background: #fff; padding: 12px 14px; border-radius: 0 8px 8px 0; font-size: 15px; }
      .va .tr { display: flex; gap: 10px; align-items: center; padding: 8px 10px; background: #fff; border: 1px solid var(--line); border-radius: 8px; margin-bottom: 6px; cursor: pointer; }
      .va .tr:hover { border-color: #bbb; } .va .tr.on { border-color: var(--accent); }
      .va .tr .t { flex: 1; min-width: 0; }
      .va ol.dec { padding-left: 20px; margin: 0; } .va ol.dec li { margin-bottom: 6px; }
      .va ul.plain { margin: 0; padding-left: 18px; }
      .sheet { position: fixed; top: 0; right: 0; bottom: 0; width: 460px; background: #fff; border-left: 1px solid var(--line); box-shadow: -10px 0 30px rgba(0,0,0,.08); padding: 18px; overflow: auto; z-index: 10; }
      .sheet h3 { margin: 6px 0; font-size: 17px; }
    </style>
    <div class="shell">${shellNav('Maps')}
    <div class="screen" data-scroll="A-doc"><div class="va">
      <div class="muted small">${s.map.id} · Map · owned by ${who(s.map.owner)} You · from Conversation <a>${s.map.conversation}</a> · <span class="pill">${s.map.state}</span></div>
      <h1>${e(s.map.title)}</h1>
      <div class="dest"><div class="lbl" style="margin-top:0">Destination</div>${e(s.map.destination)}</div>

      ${s.map.state === 'Open' ? `
        <h2>Ready to take <span class="badge" style="background:var(--accent)">${inLane(s, 'frontier').length}</span></h2>
        ${rowsA(s, 'frontier', 'Nothing to take right now.')}
        <h2>In progress</h2>${rowsA(s, 'claimed', 'Nobody is working a Ticket.')}
        <h2>Blocked</h2>${rowsA(s, 'blocked', 'Nothing blocked.')}` : ''}

      <h2>Decisions so far</h2>
      <ol class="dec">${s.closeOrder.map((id) => tk(s, id)).filter((x) => !x.outOfScope).map((x) => `<li><a ${act('openTicket', `A:${x.id}`)}>${e(x.title)}</a> ${who(x.resolution.by)}<br><span>${e(x.resolution.gist)}</span></li>`).join('')}</ol>

      <h2>Briefs</h2>${endOfMap(s)}

      <h2>Not yet specified</h2>
      ${s.map.fog.length ? `<ul class="plain">${s.map.fog.map((f) => `<li>${e(f.text)}</li>`).join('')}</ul>` : '<span class="muted">Nothing left in the fog.</span>'}
      <h2>Out of scope</h2>
      <ul class="plain">${s.map.outOfScope.map((o) => `<li><b>${e(o.text)}</b>: ${e(o.why)}${o.tid ? ` (<a ${act('openTicket', `A:${o.tid}`)}>Ticket</a>)` : ''}</li>`).join('')}</ul>
    </div></div></div>
    ${t ? sheetA(s, t) : ''}`;
  },
};

function rowsA(s, l, empty) {
  const list = inLane(s, l);
  if (!list.length) return `<div class="muted">${empty}</div>`;
  return list.map((t) => `<div class="tr ${s.ui.A.sheet === t.id ? 'on' : ''}" ${act('openTicket', `A:${t.id}`)}>
      ${typeTag(t)}<div class="t"><div>${e(t.title)}</div>${l === 'blocked' ? blockerLine(s, t) : ''}${t.live ? `<div class="muted small">${e(t.live)}</div>` : ''}
      ${t.research && t.status === 'open' ? `<div class="muted small">${t.research.runId} <span class="pill ${t.research.state}">${t.research.state}</span></div>` : ''}</div>
      ${who(t.claim)}${l === 'frontier' ? `<button class="primary" ${act('claim', t.id)}>Claim</button>` : ''}
    </div>`).join('');
}

function sheetA(s, t) {
  return `<div class="sheet" data-scroll="A-sheet">
    <div class="row" style="justify-content:space-between">${typeTag(t)}<button class="ghost" ${act('set', 'A:sheet')} data-val="null">✕</button></div>
    <h3>${e(t.title)}</h3>
    <div class="muted">${e(t.question)}</div>
    <div class="small muted" style="margin-top:6px">${t.id} · ${LANE[lane(s, t)]}${t.claim ? ` · ${MEMBERS[t.claim]}` : ''}${t.from ? ` · added by resolving ${e(tk(s, t.from).title)}` : ''}</div>
    ${ticketWork(s, t)}
  </div>`;
}
