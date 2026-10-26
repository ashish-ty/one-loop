// PROTOTYPE — Variant B · "Inbox is home": no dedicated home page. You land on the Inbox
// (the decided list + detail), under a top bar. A one-line strip above it says what else is going on.

VARIANTS.B = {
  name: 'Inbox is home',
  render: (s) => {
    const items = navItems(s);
    const main = items.filter((n) => ['inbox', 'runs', 'conversations', 'maps', 'loops'].includes(n.key));
    const more = items.filter((n) => !main.includes(n));
    const on = (k) => (s.route.screen === k || (k === 'inbox' && s.route.screen === 'home') ? 'on' : '');
    return `<div class="b-shell">
      <header class="b-top">
        <b class="b-brand" ${go('home')}>one-loop</b>
        ${main.map((n) => `<a class="b-tab ${on(n.key)}" ${go(n.key === 'inbox' ? 'home' : n.key)}>${n.label} ${n.badge ? badge(n.count) : ''}</a>`).join('')}
        <details class="b-more"><summary>More</summary><div class="b-menu">${more.map((n) => `<a ${go(n.key)}>${n.icon} ${n.label}</a>`).join('')}</div></details>
        <span class="grow"></span>
        <button class="primary" ${act('raise')}>＋ Raise</button>
        <span class="muted small">you · ${s.role}</span>
      </header>
      <main class="b-main">${screen(s)}</main>
    </div>`;
  },

  home: (s) => {
    const live = liveRuns(myRuns(s));
    const conv = unfinished(s);
    const strip = `<div class="b-strip">
      <a ${go('runs')}><b>${live.length}</b> of your Runs live</a>
      <a ${act('goUnfinished')}><b>${conv.length}</b> unfinished Conversation${conv.length === 1 ? '' : 's'}</a>
      <a ${go('maps')}><b>${myMaps(s).length}</b> Map${myMaps(s).length === 1 ? '' : 's'}</a>
    </div>`;
    if (!inboxFor(s).length) {
      return `<div class="screen">${strip}
        <div class="b-clear"><div class="b-big">✓</div><h1>Nothing needs you</h1>
          <p class="muted">When a Run you raised needs an approval, an answer or more budget, it lands here.${live.length ? '' : ' You have no Runs yet.'}</p>
          <button class="primary" ${act('raise')}>＋ Raise a Run</button></div>
        ${live.length ? `<div class="sect">Your live Runs</div><table>${live.map((r) => runRow(s, r)).join('')}</table>` : ''}
      </div>`;
    }
    return `<div class="screen">${strip}${SCREENS.inbox(s)}</div>`;
  },
};
