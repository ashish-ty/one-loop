// PROTOTYPE — Variant C · "By Workspace": the nav is organised by place. Workspaces are the
// primary nav for every Role, and home is your last-used Workspace's page: who is running what
// there, its Environments' queues, and a Raise box already pointed at it.

VARIANTS.C = {
  name: 'By Workspace',
  render: (s) => {
    const cur = s.wsSel || D(s).lastWorkspace;
    const global = navItems(s).filter((n) => ['inbox', 'conversations', 'maps', 'runs', 'loops'].includes(n.key));
    const tail = navItems(s).filter((n) => ['environments', 'workspaces', 'admin'].includes(n.key));
    return `<div class="c-shell">
      <nav class="c-side">
        <div class="a-brand">one-loop</div>
        <button class="primary wide" ${act('raise')}>＋ Raise in ${cur}</button>
        ${global.map((n) => `<a class="a-nav ${s.route.screen === n.key ? 'on' : ''}" ${go(n.key)}>${n.icon} ${n.label}<span class="grow"></span>${n.badge ? badge(n.count) : ''}</a>`).join('')}
        <div class="sect">Workspaces</div>
        ${WORKSPACES.map((w) => {
          const live = liveRuns(D(s).runs.filter((r) => r.ws === w.name)).length;
          return `<a class="a-nav ${s.route.screen === 'home' && cur === w.name ? 'on' : ''}" ${act('ws', w.name)}>▣ ${w.name}<span class="grow"></span>${w.snapshot === 'failed' ? '<span class="pill Failed">!</span>' : live ? `<span class="muted small">${live} live</span>` : ''}</a>`;
        }).join('')}
        <div class="grow"></div>
        ${tail.map((n) => `<a class="a-nav small ${s.route.screen === n.key ? 'on' : ''}" ${go(n.key)}>${n.icon} ${n.key === 'workspaces' ? 'Manage Workspaces' : n.label}</a>`).join('')}
        <div class="muted small">you · ${s.role}</div>
      </nav>
      <main class="a-main">${screen(s)}</main>
    </div>`;
  },

  home: (s) => {
    const w = WORKSPACES.find((x) => x.name === (s.wsSel || D(s).lastWorkspace));
    const runs = D(s).runs.filter((r) => r.ws === w.name);
    const live = liveRuns(runs);
    const past = runs.filter((r) => !live.includes(r));
    const n = needs(s);
    return `<div class="screen">
      ${n.length ? `<a class="c-needs" ${go('inbox')}>✉ ${n.length} thing${n.length === 1 ? '' : 's'} need you <span class="muted small">(across all Workspaces)</span> →</a>` : ''}
      <div class="row between"><div><h1>▣ ${w.name}</h1><div class="muted">${w.repos.join(' · ')} · ${w.size}</div></div>
        <div>${w.snapshot === 'ready' ? `<span class="pill Done">Snapshot ready · ${w.builtAgo} ago</span>` : `<span class="pill Failed">Snapshot failed ${w.builtAgo} ago</span>`}
        ${can(s, 'Builder') ? `<button ${go('workspaces')}>Edit</button>` : ''}</div></div>
      ${w.snapshot === 'failed' ? `<div class="c-warn">New Runs here can't start until the Snapshot builds. ${can(s, 'Builder') ? 'Open the Workspace editor to repair it.' : 'A Builder has been told.'}</div>` : ''}
      <div class="c-raise"><input id="cReq" placeholder="What should happen in ${w.name}?" data-submit="cRaiseBtn"><button id="cRaiseBtn" class="primary" ${act('raise', 'cReq')}>Raise here</button></div>
      <div class="c-cols">
        <div><div class="sect">Running here <span class="muted">everyone's</span></div>
          ${live.length ? `<table>${live.map((r) => runRow(s, r, { owner: true })).join('')}</table>` : '<div class="muted small pad">Nothing running here.</div>'}
          <div class="sect">Earlier</div>
          ${past.length ? `<table>${past.map((r) => runRow(s, r, { owner: true })).join('')}</table>` : '<div class="muted small pad">No finished Runs yet.</div>'}
        </div>
        <div><div class="sect">Environments</div>
          ${w.envs.length ? w.envs.map((name) => { const en = ENVIRONMENTS.find((x) => x.name === name); return `<div class="tile">${name} · ${en.holder ? `held by <span class="mono">${en.holder}</span>` : 'free'}<div class="muted small">${en.waiting} waiting</div></div>`; }).join('') : '<div class="muted small pad">Deploys nowhere.</div>'}
          <div class="sect">Your unfinished Conversations</div>
          ${unfinished(s).length ? unfinished(s).map((c) => `<div class="tile click" ${act('raise')}>💬 ${e(c.title)}</div>`).join('') : '<div class="muted small pad">None.</div>'}
        </div>
      </div>
    </div>`;
  },
};
