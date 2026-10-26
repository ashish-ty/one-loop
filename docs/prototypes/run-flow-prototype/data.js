// PROTOTYPE — fake data for the core-flow prototype. Vocabulary follows GLOSSARY.md.

const LOOPS = [
  {
    id: 'fix-bug', name: 'Fix a bug', version: 7, where: 'Catalog', grilling: 'required',
    blurb: 'Reproduce with a failing test, fix until the suite passes, review, open a PR.',
    steps: [
      { key: 'repro', name: 'Reproduce', proof: 'New test fails on main' },
      { key: 'fix', name: 'Fix', proof: 'pnpm test passes', repeats: 'up to 3 passes' },
      { key: 'review', name: 'Review', proof: 'pnpm lint, then a Judge' },
      { key: 'pr', name: 'Open PR', proof: 'Owner approves' },
    ],
    stopRules: { cost: 4, minutes: 45, failedProofs: 3 },
  },
  { id: 'feature', name: 'Add a feature', version: 3, where: 'Catalog', grilling: 'required',
    blurb: 'Plan, build behind a flag, test, deploy to qa, open a PR.', steps: [] },
  { id: 'dep', name: 'Upgrade a dependency', version: 2, where: 'Catalog', grilling: 'optional',
    blurb: 'Bump, fix breakages until CI passes, open a PR.', steps: [] },
  { id: 'task', name: 'Do a task', version: 1, where: 'Starter', grilling: 'optional',
    blurb: 'One step: do what the Brief says. For work no other Loop fits.', steps: [] },
];

const WORKSPACES = [
  { name: 'acme-web', repos: ['acme/web'], snapshot: 'a1b2c3', size: '2 CPU · 4 GB' },
  { name: 'acme-api', repos: ['acme/api', 'acme/proto'], snapshot: '9f8e7d', size: '4 CPU · 8 GB' },
];

const DEFAULT_REQUEST = 'Users get logged out after about 30 minutes even while they are using the app.';

// Scripted Grilling: each turn asks one question; the answer lands in the draft Brief.
const GRILL = [
  {
    q: 'Does this happen while people are actively clicking around, or only after the tab sits idle?',
    chips: ['Even while active', 'Only after the tab sits idle'],
    apply: (brief, a) => { brief.inputs.Symptom = `Logged out after ~30 min. ${a}.`; },
  },
  {
    q: 'What should happen instead? Should activity extend the session, or should sessions just last longer?',
    chips: ['Activity should extend the session', 'Sessions should last 8 hours'],
    apply: (brief, a) => { brief.decisions.push(`Fix: ${a}`); },
  },
  {
    q: 'How will we know it is fixed? I suggest a test that stays active for 31 minutes with fake timers and expects no logout.',
    chips: ['Yes, that test', 'That, plus a test that idle logout still happens'],
    apply: (brief, a) => { brief.inputs.Acceptance = a === 'Yes, that test'
      ? 'A fake-timer test active for 31 min sees no logout.'
      : 'A fake-timer test active for 31 min sees no logout, and one idle for 31 min does.'; },
  },
];

const GRILL_CLOSE = 'That is sharp enough. I would raise Fix a bug (Catalog, v7) on the acme-web Workspace. This Loop requires Grilling, so check the Brief and approve it to raise the Run.';

const SEED_RUNS = [
  { id: 'R-141', loop: 'Do a task', title: 'Rename OrderStatus enum values', owner: 'you', state: 'Running', reason: '', step: 'Do a task · pass 1', cost: 0.42 },
  { id: 'R-140', loop: 'Add a feature', title: 'CSV export on invoices page', owner: 'you', state: 'Paused', reason: 'inbox', step: 'Build · pass 3', cost: 4.0 },
  { id: 'R-139', loop: 'Upgrade a dependency', title: 'Vite 5 → 6', owner: 'you', state: 'Done', reason: '', step: 'PR #479', cost: 1.12 },
  { id: 'R-138', loop: 'Fix a bug', title: 'Date picker off by one in Safari', owner: 'Priya S.', state: 'Running', reason: '', step: 'Fix · pass 2', cost: 0.88 },
  { id: 'R-137', loop: 'Add a feature', title: 'Team invites by email domain', owner: 'Jordan K.', state: 'Paused', reason: 'environment', step: 'Waiting for qa (2nd)', cost: 2.3 },
  { id: 'R-135', loop: 'Fix a bug', title: 'Webhook retries never back off', owner: 'Priya S.', state: 'Failed', reason: 'proof', step: 'Fix · 3 failed Proofs', cost: 3.1 },
];

const SEED_INBOX = [
  {
    id: 'i-90', runId: 'R-140', loop: 'Add a feature', runTitle: 'CSV export on invoices page',
    tier: 'needs', kind: 'budget', status: 'open', at: '2h ago',
    title: 'Raise budget', body: 'Spent $4.00 of the $4.00 cost Stop rule during Build, pass 3. Tests were 2 short of passing.',
    options: ['Add $2.00', 'Add $5.00', 'Give up'],
  },
  {
    id: 'i-88', runId: 'R-139', loop: 'Upgrade a dependency', runTitle: 'Vite 5 → 6',
    tier: 'fyi', kind: 'done', status: 'open', at: '5h ago',
    title: 'Done: PR #479 opened', body: 'acme/web · 14 files changed · checks passing.',
  },
  {
    id: 'i-85', runId: 'R-131', loop: 'Fix a bug', runTitle: 'Flaky checkout test',
    tier: 'fyi', kind: 'expiry', status: 'open', at: '1d ago',
    title: 'Expires in 1 day', body: 'R-131 has waited 6 days for your answer and fails tomorrow if unanswered.',
  },
];

const SEED_CONVERSATIONS = [
  { id: 'c-0', title: 'Invoices CSV export', age: '2h' },
  { id: 'c-1', title: 'Upgrade Vite', age: '1d' },
];
