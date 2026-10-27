// PROTOTYPE — Variant C, "Graph": the Map drawn as its blocking graph, running left to right into
// the Destination node, with the fog as dashed clouds beside it. Click a node to work it in the side
// panel, which hides for a clear view of the graph and reopens from its button or any node click;
// click the Destination to see the Briefs. Raised Runs appear as nodes past the Destination.

VARIANTS.C = {
  name: 'Graph',
  render(s) {
    const g = layoutC(s);
    const sel = s.ui.C.sel;
    return `
    <style>
      .vc { display: grid; grid-template-columns: 1fr 400px; height: 100%; } .vc.closed { grid-template-columns: 1fr; }
      .vc-open { position: fixed; top: 10px; right: 14px; z-index: 5; box-shadow: 0 2px 8px rgba(0,0,0,.12); }
      .vc-canvas { position: relative; overflow: auto; background: radial-gradient(#ddd 1px, transparent 1px) 0 0/18px 18px; }
      .vc-hdr { position: sticky; top: 0; left: 0; padding: 10px 16px; background: rgba(246,246,244,.92); border-bottom: 1px solid var(--line); z-index: 2; }
      .vc-node { position: absolute; width: 200px; min-height: 64px; background: #fff; border: 1px solid var(--line); border-radius: 10px; padding: 7px 9px; cursor: pointer; font-size: 13px; box-shadow: 0 1px 2px rgba(0,0,0,.05); }
      .vc-node.on { outline: 3px solid var(--accent); }
      .vc-node.frontier { border: 2px solid var(--accent); } .vc-node.blocked { background: #f3f3f0; color: var(--muted); }
      .vc-node.closed { background: var(--ok-soft); border-color: #bfe3cc; } .vc-node.closed .ttl { text-decoration: none; }
      .vc-node.dest { background: var(--ink); color: #fff; border: none; } .vc-node.dest .muted { color: #bbb; }
      .vc-node.fog { border: 2px dashed #bbb; background: rgba(255,255,255,.6); color: var(--muted); cursor: default; }
      .vc-node.run { background: var(--accent-soft); border-color: var(--accent); }
      .vc-panel { border-left: 1px solid var(--line); background: #fff; padding: 16px; overflow: auto; }
      .vc-legend span { margin-right: 10px; }
    </style>
    <div class="shell">${shellNav('Maps')}
    <div class="vc ${s.ui.C.panel ? '' : 'closed'}">
      <div class="vc-canvas" data-scroll="C-canvas">
        <div class="vc-hdr"><b>${e(s.map.title)}</b> <span class="pill">${s.map.state}</span>
          <span class="muted small vc-legend"> · <span>▭ blue edge = ready</span><span>grey = blocked</span><span>green = resolved</span><span>orange line = still blocking</span></span></div>
        <div style="position:relative;width:${g.w}px;height:${g.h}px">
          <svg width="${g.w}" height="${g.h}" style="position:absolute;left:0;top:0">${g.edges}</svg>
          ${g.nodes}
        </div>
      </div>
      ${s.ui.C.panel ? `<div class="vc-panel" data-scroll="C-panel"><div class="row" style="justify-content:flex-end"><button class="ghost small" ${act('togglePanel')} title="Hide details for a clear view of the graph">Hide ⇥</button></div>${panelC(s, sel)}</div>`
        : `<button class="vc-open" ${act('togglePanel')}>⇤ Details${sel && sel !== 'DEST' ? `: ${e(tk(s, sel).title)}` : ''}</button>`}
    </div></div>`;
  },
};

const NW = 200; const NH = 72; const GX = 250; const GY = 92; const PAD = 30;

function depthC(s, t, memo = {}) {
  if (memo[t.id] != null) return memo[t.id];
  const bs = t.blockedBy.map((id) => tk(s, id)).filter(Boolean);
  memo[t.id] = bs.length ? 1 + Math.max(...bs.map((b) => depthC(s, b, memo))) : 0;
  return memo[t.id];
}

function layoutC(s) {
  const pos = {};
  const cols = {};
  const visible = s.tickets.filter((t) => !t.outOfScope);
  visible.forEach((t) => { const d = depthC(s, t); (cols[d] = cols[d] || []).push(t); });
  const maxD = Math.max(...Object.keys(cols).map(Number));
  Object.entries(cols).forEach(([d, list]) => list.forEach((t, i) => { pos[t.id] = { x: PAD + d * GX, y: PAD + i * GY }; }));
  const dx = PAD + (maxD + 1) * GX;
  pos.DEST = { x: dx, y: PAD };
  const rows = Math.max(...Object.values(cols).map((l) => l.length), 1 + s.map.fog.length);
  const runs = s.briefs.filter((b) => b.status === 'raised');
  runs.forEach((b, i) => { pos[b.id] = { x: dx + GX, y: PAD + i * GY }; });

  const line = (a, b, color, dash) => `<path d="M${a.x + NW},${a.y + NH / 2} C${a.x + NW + 40},${a.y + NH / 2} ${b.x - 40},${b.y + NH / 2} ${b.x},${b.y + NH / 2}" stroke="${color}" stroke-width="2" fill="none" ${dash ? 'stroke-dasharray="4 4"' : ''}/>`;
  let edges = '';
  visible.forEach((t) => t.blockedBy.forEach((id) => { if (pos[id]) edges += line(pos[id], pos[t.id], tk(s, id).status === 'closed' ? '#9ccfb0' : '#f0a020'); }));
  visible.filter((t) => !unblocks(s, t).length && !s.tickets.some((o) => o.blockedBy.includes(t.id))).forEach((t) => { edges += line(pos[t.id], pos.DEST, '#ccc', true); });
  runs.forEach((b) => { edges += line(pos.DEST, pos[b.id], 'var(--accent)'); });

  const sel = s.ui.C.sel;
  let nodes = visible.map((t) => {
    const l = lane(s, t);
    const p = pos[t.id];
    return `<div class="vc-node ${l} ${sel === t.id ? 'on' : ''}" style="left:${p.x}px;top:${p.y}px" ${act('openTicket', `C:${t.id}`)}>
      <div class="row" style="justify-content:space-between">${typeTag(t)}${who(t.claim)}</div>
      <div class="ttl" style="margin-top:3px">${e(t.title)}</div>
      ${t.research && t.status === 'open' ? `<span class="pill ${t.research.state}">${t.research.runId} ${t.research.state}</span>` : ''}
    </div>`;
  }).join('');
  nodes += `<div class="vc-node dest ${sel === 'DEST' ? 'on' : ''}" style="left:${dx}px;top:${PAD}px" ${act('openTicket', 'C:DEST')}>
    <b>◎ Destination</b><div class="muted small">${openCount(s) ? `${openCount(s)} Tickets to go` : s.map.state === 'Open' ? 'Ready for Briefs' : `${s.briefs.length} Briefs`}</div></div>`;
  nodes += s.map.fog.map((f, i) => `<div class="vc-node fog" style="left:${dx}px;top:${PAD + (i + 1) * GY}px" title="Not yet specified">☁ ${e(f.text.split(':')[0].split('.')[0])}</div>`).join('');
  nodes += runs.map((b) => `<div class="vc-node run" style="left:${pos[b.id].x}px;top:${pos[b.id].y}px"><b>${b.runId}</b> <span class="pill Queued">${b.runState}</span><div class="small">${e(b.title)}</div></div>`).join('');
  return { nodes, edges, w: dx + GX * 2, h: PAD * 2 + rows * GY };
}

function panelC(s, sel) {
  if (sel === 'DEST' || !sel) {
    return `<div class="lbl" style="margin-top:0">Destination</div><div style="font-size:15px">${e(s.map.destination)}</div>
      <div class="lbl">Briefs</div>${endOfMap(s)}
      <div class="lbl">Decisions so far</div>${s.closeOrder.map((id) => tk(s, id)).filter((x) => x.resolution).map((x) => `<div class="small" style="margin-bottom:5px"><a ${act('openTicket', `C:${x.id}`)}>${e(x.title)}</a>: ${e(x.resolution.gist)}</div>`).join('')}
      <div class="lbl">Out of scope</div>${s.map.outOfScope.map((o) => `<div class="small">✕ ${e(o.text)}: ${e(o.why)}</div>`).join('')}`;
  }
  const t = tk(s, sel);
  return `${typeTag(t)} <span class="muted small">${t.id} · ${LANE[lane(s, t)]}</span>
    <h3 style="margin:8px 0">${e(t.title)}</h3><div class="muted">${e(t.question)}</div>
    ${ticketWork(s, t)}`;
}
