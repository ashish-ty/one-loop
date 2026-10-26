// PROTOTYPE — Variant A · "My work": left rail nav, home is ONE list of everything you own,
// ordered by what it needs from you (not by object type, not split into panes).

VARIANTS.A = {
  name: 'My work',
  render: (s) => `<div class="a-shell">
    <nav class="a-rail">
      <div class="a-brand">one-loop</div>
      <button class="primary wide" ${act('raise')}>＋ Raise</button>
      <a class="a-nav ${s.route.screen === 'home' ? 'on' : ''}" ${go('home')}><span class="ico">⌂</span> My work</a>
      ${navItems(s).map((n) => `<a class="a-nav ${s.route.screen === n.key ? 'on' : ''}" ${go(n.key)}>
        <span class="ico">${n.icon}</span> ${n.label}<span class="grow"></span>${n.badge ? badge(n.count) : n.count ? `<span class="muted small">${n.count}</span>` : ''}</a>`).join('')}
      <div class="grow"></div>
      <div class="muted small">you · ${s.role}</div>
    </nav>
    <main class="a-main">${screen(s)}</main>
  </div>`,

  home: (s) => {
    const n = needs(s);
    const live = liveRuns(myRuns(s)).filter((r) => r.reason !== 'inbox');
    const conv = unfinished(s);
    const maps = myMaps(s);
    const done = myRuns(s).filter((r) => ['Done', 'Failed', 'Cancelled'].includes(r.state));
    const any = n.length + live.length + conv.length + maps.length + done.length;
    if (!any) {
      return `<div class="screen narrow"><h1>My work</h1>
        ${emptyBox('Nothing on your plate yet', 'Raise a Run and it shows up here: what it needs from you first, then what is running, then what is half-finished.', `<button class="primary" ${act('raise')}>＋ Raise your first Run</button>`)}
        <div class="sect">Good first Loops</div>
        ${LOOPS.filter((l) => l.where === 'Starter').map((l) => `<div class="a-item click" ${act('raise')}><b>${l.name}</b><span class="muted small">Starter · Grilling ${l.grilling}</span></div>`).join('')}
      </div>`;
    }
    const group = (title, items) => (items.length ? `<div class="sect">${title} <span class="muted">${items.length}</span></div>${items.join('')}` : '');
    return `<div class="screen narrow"><h1>My work</h1>
      ${group('Needs you', n.map((i) => `<div class="a-item needs">
        <div><b>${e(i.title)}</b> <span class="muted small">${i.runId ? e(i.runId) + ' · ' + e(runById(s, i.runId)?.title ?? '') : ''}</span><div class="small">${e(i.body)}</div></div>
        <div class="row">${(i.options || []).slice(0, 2).map((o) => `<button ${act('answer', i.id)}>${e(o)}</button>`).join('')}<a ${go('inbox')} class="small">Open</a></div></div>`))}
      ${group('Running', live.map((r) => `<div class="a-item click" ${go('run', r.id)}><div><span class="mono">${r.id}</span> <b>${e(r.title)}</b><div class="muted small">${e(r.loop)} · ${e(r.step)}</div></div><div>${pill(r)} <span class="mono small">$${r.cost.toFixed(2)}</span></div></div>`))}
      ${group('Pick up where you left off', [
        ...conv.map((c) => `<div class="a-item click" ${act('raise')}><div>💬 <b>${e(c.title)}</b><div class="muted small">Unfinished Conversation · ${c.turns} turns${c.mapProposed ? ' · Map proposed' : ''}</div></div><span class="muted small">${c.age}</span></div>`),
        ...maps.map((m) => `<div class="a-item click" ${go('maps')}><div>◈ <b>${e(m.title)}</b><div class="muted small">Map · ${m.frontier} Ticket ready · ${m.closed}/${m.open + m.closed} closed</div></div></div>`),
      ])}
      ${group('Finished lately', done.map((r) => `<div class="a-item click dim" ${go('run', r.id)}><div><span class="mono">${r.id}</span> ${e(r.title)}<div class="muted small">${e(r.step)}</div></div>${pill(r)}</div>`))}
      <div class="muted small pad">Only your own things. Everyone's Runs are under <a ${go('runs')}>Runs</a>.</div>
    </div>`;
  },
};
