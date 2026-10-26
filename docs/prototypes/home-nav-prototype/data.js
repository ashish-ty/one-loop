// PROTOTYPE — fake data for the home + navigation prototype. Vocabulary follows GLOSSARY.md.
// Two data sets: 'busy' (a Member a few weeks in) and 'new' (first login, nothing yet).

const WORKSPACES = [
  { name: 'acme-web', repos: ['acme/web'], snapshot: 'ready', builtAgo: '2d', size: '2 CPU · 4 GB', envs: ['qa', 'staging'] },
  { name: 'acme-api', repos: ['acme/api', 'acme/proto'], snapshot: 'ready', builtAgo: '6h', size: '4 CPU · 8 GB', envs: ['qa'] },
  { name: 'data-jobs', repos: ['acme/etl'], snapshot: 'failed', builtAgo: '1h', size: '2 CPU · 4 GB', envs: [] },
];

const ENVIRONMENTS = [
  { name: 'qa', holder: 'R-137', waiting: 2, health: 'healthy' },
  { name: 'staging', holder: null, waiting: 0, health: 'healthy' },
];

const LOOPS = [
  { name: 'Do a task', where: 'Starter', grilling: 'optional', runs: 41 },
  { name: 'Research', where: 'Starter', grilling: 'off', runs: 12 },
  { name: 'Develop', where: 'Starter', grilling: 'required', runs: 63 },
  { name: 'Triage', where: 'Starter', grilling: 'optional', runs: 19 },
  { name: 'Fix a bug', where: 'Catalog', grilling: 'required', runs: 88 },
  { name: 'Upgrade a dependency', where: 'Catalog', grilling: 'optional', runs: 23 },
  { name: 'Ship to qa', where: 'Catalog', grilling: 'required', runs: 9 },
  { name: 'Changelog from PRs', where: 'Personal', grilling: 'off', runs: 4 },
];

const BUSY = {
  runs: [
    { id: 'R-142', loop: 'Fix a bug', ws: 'acme-web', title: 'Session logout while active', owner: 'you', state: 'Running', reason: '', step: 'Fix · pass 2', cost: 0.88, age: '12m' },
    { id: 'R-141', loop: 'Do a task', ws: 'acme-api', title: 'Rename OrderStatus enum values', owner: 'you', state: 'Running', reason: '', step: 'Do a task · pass 1', cost: 0.42, age: '25m' },
    { id: 'R-140', loop: 'Develop', ws: 'acme-web', title: 'CSV export on invoices page', owner: 'you', state: 'Paused', reason: 'inbox', step: 'Implement · pass 3', cost: 4.0, age: '2h' },
    { id: 'R-139', loop: 'Upgrade a dependency', ws: 'acme-web', title: 'Vite 5 → 6', owner: 'you', state: 'Done', reason: '', step: 'PR #479', cost: 1.12, age: '5h' },
    { id: 'R-138', loop: 'Fix a bug', ws: 'acme-web', title: 'Date picker off by one in Safari', owner: 'Priya S.', state: 'Running', reason: '', step: 'Fix · pass 2', cost: 0.88, age: '40m' },
    { id: 'R-137', loop: 'Ship to qa', ws: 'acme-api', title: 'Team invites by email domain', owner: 'Jordan K.', state: 'Paused', reason: 'environment', step: 'Waiting for qa (2nd)', cost: 2.3, age: '1h' },
    { id: 'R-136', loop: 'Research', ws: 'acme-api', title: 'Compare queue libraries', owner: 'you', state: 'Queued', reason: '', step: 'Run queue (1st)', cost: 0, age: '2m' },
    { id: 'R-135', loop: 'Fix a bug', ws: 'acme-api', title: 'Webhook retries never back off', owner: 'Priya S.', state: 'Failed', reason: 'proof', step: 'Fix · 3 failed Proofs', cost: 3.1, age: '1d' },
    { id: 'R-133', loop: 'Triage', ws: 'acme-web', title: 'Report: blank page on iPad', owner: 'you', state: 'Failed', reason: 'stop-rule', step: 'Investigate · cost cap', cost: 1.5, age: '1d' },
  ],
  inbox: [
    { id: 'i-91', tier: 'needs', kind: 'answer', runId: 'R-142', title: 'Answer a question', body: 'Should "activity" mean only user input, or any request including background polling?', at: '3m', options: ['Only user input', 'Any request'] },
    { id: 'i-90', tier: 'needs', kind: 'budget', runId: 'R-140', title: 'Raise budget', body: 'Spent $4.00 of $4.00 during Implement, pass 3. Tests were 2 short of passing.', at: '2h', options: ['Add $2.00', 'Add $5.00', 'Give up'] },
    { id: 'i-89', tier: 'needs', kind: 'catalog', role: 'Builder', runId: null, title: 'Catalog request: "Ship to staging"', body: 'Jordan K. asks to publish their Personal Loop so it can deploy to staging.', at: '4h', options: ['Review', 'Turn down'] },
    { id: 'i-88', tier: 'fyi', kind: 'done', runId: 'R-139', title: 'Done: PR #479 opened', body: 'acme/web · 14 files changed · checks passing.', at: '5h' },
    { id: 'i-87', tier: 'fyi', kind: 'failed', runId: 'R-133', title: 'Failed: Stop rule hit', body: 'Triage spent its $1.50 cap during Investigate.', at: '1d' },
    { id: 'i-85', tier: 'fyi', kind: 'expiry', runId: 'R-131', title: 'Expires in 1 day', body: 'R-131 has waited 6 days for your answer.', at: '1d' },
  ],
  conversations: [
    { id: 'c-7', title: 'Bulk-archive old invoices', state: 'unfinished', loop: 'Let Grilling choose', turns: 4, age: '20m' },
    { id: 'c-6', title: 'Move auth to the new session store', state: 'unfinished', loop: 'Develop', turns: 9, age: '1d', mapProposed: true },
    { id: 'c-5', title: 'Session logout while active', state: 'raised', raised: ['R-142'], age: '12m' },
    { id: 'c-4', title: 'Compare queue libraries', state: 'raised', raised: ['R-136'], age: '2m' },
    { id: 'c-3', title: 'CSV export on invoices page', state: 'raised', raised: ['R-140'], age: '2h' },
  ],
  maps: [
    { id: 'M-4', title: 'Split billing out of the monolith', owner: 'you', open: 3, closed: 5, frontier: 1, runs: 2 },
    { id: 'M-3', title: 'Self-serve SSO setup', owner: 'Priya S.', open: 6, closed: 2, frontier: 2, runs: 0 },
  ],
  lastWorkspace: 'acme-web',
};

const NEW = {
  runs: [], inbox: [], conversations: [], maps: [], lastWorkspace: 'acme-web',
};
