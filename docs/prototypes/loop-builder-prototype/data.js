// PROTOTYPE — fake data for the Loop builder prototype. Vocabulary follows GLOSSARY.md.

const ME = { Contributor: 'Sam R.', Builder: 'Priya S.', Admin: 'Alex M.' };

const HARNESSES = ['Loop default', 'Claude Code', 'opencode'];
const MODELS = ['Loop default', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'deepseek-v4-flash'];
const INPUT_TYPES = ['text', 'repo', 'branch', 'issue URL', 'choice'];
const FIELD_TYPES = ['text', 'list', 'number', 'choice', 'url'];
const ENVIRONMENTS = ['qa', 'staging'];

const PROOF_TYPES = {
  command: 'A command passes',
  schema: 'Output matches its schema',
  approval: "The Owner approves",
  judge: 'A Judge agrees',
};

const GATED = {
  push: 'Push the branch',
  pr: 'Open a PR/MR',
  deploy: 'Deploy to an Environment',
  reply: 'Post a reply',
  handoff: 'Hand off to another Loop',
};

// Inputs of the Loops a hand-off can target; `*` marks required.
const HANDOFF_TARGETS = {
  Develop: ['request*', 'repo*', 'base_branch', 'issue_url'],
  Research: ['question*', 'repos', 'web'],
  'Do a task': ['request*', 'repo*'],
};

const STOP_DEFAULTS = { passes: 10, cost: 25, failedProofs: 2, minutes: 60 };

let uidN = 100;
function uid() { uidN += 1; return `s${uidN}`; }

function step(name, extra = {}) {
  return { key: uid(), name, prompt: '', harness: 'Loop default', model: 'Loop default',
    output: [], proofs: [], gated: [], repeats: false, maxPasses: null, skip: { field: '', op: '!=', value: '' }, ...extra };
}

const DEVELOP = {
  name: 'Develop', where: 'Starter', version: 3, grilling: 'optional', harness: 'Instance default', model: 'Instance default',
  description: 'Plan with approval, implement and verify until the Check command passes, then open a PR.',
  inputs: [
    { name: 'request', type: 'text', required: true, builtin: true },
    { name: 'repo', type: 'repo', required: true },
    { name: 'base_branch', type: 'branch', required: false },
    { name: 'issue_url', type: 'issue URL', required: false },
  ],
  steps: [
    step('Plan', { key: 'plan', prompt: 'Read the Brief and the code. Write a plan: the steps, the files you will touch, and the risks.',
      output: [{ name: 'steps', type: 'list' }, { name: 'files', type: 'list' }, { name: 'risks', type: 'list' }],
      proofs: [{ type: 'schema' }, { type: 'approval' }] }),
    step('Implement', { key: 'implement', repeats: true, maxPasses: 10, prompt: 'Carry out the approved plan. If the last Verify failed, fix what it found.',
      output: [{ name: 'summary', type: 'text' }, { name: 'files', type: 'list' }] }),
    step('Verify', { key: 'verify', repeats: true, prompt: 'Review your change against the Brief and the plan.',
      output: [{ name: 'notes', type: 'text' }],
      proofs: [{ type: 'command', useCheck: true, cmd: '' }, { type: 'judge', criteria: 'The change does what the Brief asks and nothing more.' }] }),
    step('Open PR', { key: 'pr', prompt: 'Write the PR title and description.',
      output: [{ name: 'title', type: 'text' }, { name: 'body', type: 'text' }],
      proofs: [{ type: 'schema' }], gated: [{ action: 'push', yes: true }, { action: 'pr', yes: true }] }),
  ],
  stop: { cost: 25 },
  versions: [
    { v: 3, by: 'one-loop 1.2', at: '3w ago', where: 'Starter', pinned: 41 },
    { v: 2, by: 'one-loop 1.1', at: '2mo ago', where: 'Starter', pinned: 6 },
  ],
};

const TRIAGE = {
  name: 'Triage', where: 'Starter', version: 2, grilling: 'off', harness: 'Instance default', model: 'Instance default',
  description: 'Investigate an issue, reply on it, and hand bugs to Develop.',
  inputs: [
    { name: 'request', type: 'text', required: true, builtin: true },
    { name: 'issue_url', type: 'issue URL', required: true },
    { name: 'repo', type: 'repo', required: true },
  ],
  steps: [
    step('Investigate', { key: 'investigate', prompt: 'Read the issue, search the code, and try to reproduce it. Never push a repro test.',
      output: [{ name: 'verdict', type: 'choice' }, { name: 'evidence', type: 'text' }, { name: 'repro_command', type: 'text' }],
      proofs: [{ type: 'schema' }, { type: 'command', useCheck: false, cmd: '! {{repro_command}}  # must fail on base' }, { type: 'judge', criteria: 'The evidence supports the verdict.' }] }),
    step('Reply', { key: 'reply', prompt: 'Draft a reply to the issue that states the verdict and the evidence.',
      output: [{ name: 'reply', type: 'text' }], proofs: [{ type: 'schema' }], gated: [{ action: 'reply', yes: true }] }),
    step('Hand off', { key: 'handoff', prompt: 'Summarise the bug for Develop.',
      output: [{ name: 'summary', type: 'text' }], proofs: [{ type: 'schema' }],
      skip: { field: 'investigate.verdict', op: '!=', value: 'bug' },
      gated: [{ action: 'handoff', yes: true, to: 'Develop', map: { request: 'investigate.evidence', repo: 'input.repo', issue_url: 'input.issue_url' } }] }),
  ],
  stop: { cost: 5 },
  versions: [{ v: 2, by: 'one-loop 1.2', at: '3w ago', where: 'Starter', pinned: 12 }],
};

const SAM_LOOP = {
  name: 'Bump and smoke-test on qa', where: 'Personal', version: 2, grilling: 'optional', harness: 'Instance default', model: 'Instance default',
  description: 'Bump a package, fix breakages, deploy to qa to smoke-test, then open a PR.', owner: 'Sam R.',
  inputs: [
    { name: 'request', type: 'text', required: true, builtin: true },
    { name: 'package', type: 'text', required: true },
    { name: 'repo', type: 'repo', required: true },
  ],
  steps: [
    step('Bump', { key: 'bump', prompt: 'Bump {{package}} to its latest version. Note the changelog URL.',
      output: [{ name: 'from', type: 'text' }, { name: 'to', type: 'text' }, { name: 'changelog', type: 'url' }], proofs: [{ type: 'schema' }] }),
    step('Fix', { key: 'fix', repeats: true, maxPasses: 5, prompt: 'Fix whatever the bump broke.', output: [{ name: 'summary', type: 'text' }] }),
    step('Verify', { key: 'sverify', repeats: true, prompt: 'Check the fix.', proofs: [{ type: 'command', useCheck: true, cmd: '' }] }),
    step('Deploy to qa', { key: 'deploy', prompt: 'Nothing to write; one-loop deploys the branch.',
      proofs: [{ type: 'command', useCheck: false, cmd: 'curl -fsS https://qa.acme.internal/health' }], gated: [{ action: 'deploy', yes: true, env: 'qa' }] }),
    step('Open PR', { key: 'spr', prompt: 'Write the PR description.', output: [{ name: 'body', type: 'text' }],
      proofs: [{ type: 'schema' }], gated: [{ action: 'push', yes: true }, { action: 'pr', yes: true }] }),
  ],
  stop: { cost: 8 },
  request: { by: 'Sam R.', at: '2d ago', note: 'Needs to deploy to qa so I can smoke-test bumps before the PR.', status: 'pending' },
  versions: [
    { v: 2, by: 'Sam R.', at: '2d ago', where: 'Personal', pinned: 0 },
    { v: 1, by: 'Sam R.', at: '5d ago', where: 'Personal', pinned: 3 },
  ],
};

const BLANK = {
  name: 'Untitled Loop', where: 'Draft', version: 0, grilling: 'optional', harness: 'Instance default', model: 'Instance default',
  description: '', inputs: [{ name: 'request', type: 'text', required: true, builtin: true }], steps: [], stop: {}, versions: [],
};

const OPENABLE = {
  new: { label: 'New Loop (Grilling drafts it)', loop: BLANK },
  develop: { label: 'Develop (Starter Loop)', loop: DEVELOP },
  triage: { label: 'Triage (Starter Loop)', loop: TRIAGE },
  sam: { label: "Sam's Personal Loop + Catalog request", loop: SAM_LOOP },
};

// Scripted Grilling for a new Loop. Each turn asks one question; apply() writes the answer into the draft.
const NEW_GRILL = [
  {
    q: 'What job should this Loop do? Say what a Member will ask for when they raise it.',
    chips: ['Upgrade a dependency and fix whatever breaks'],
  },
  {
    q: 'What does a Member have to tell it, beyond the request? I would ask for the package, the target version (latest if blank) and the repo.',
    chips: ['Yes, those three', 'Just the package and repo'],
    apply(L, a) {
      L.name = 'Upgrade a dependency';
      L.description = 'Bump one package, fix what breaks until the Check command passes, then open a PR.';
      L.inputs.push({ name: 'package', type: 'text', required: true }, { name: 'repo', type: 'repo', required: true });
      if (a.startsWith('Yes')) L.inputs.splice(2, 0, { name: 'target_version', type: 'text', required: false });
      L.steps.push(step('Bump', { key: 'g-bump', prompt: 'Bump {{package}} to {{target_version}} (latest if blank). Record the old and new versions and the changelog URL.',
        output: [{ name: 'from', type: 'text' }, { name: 'to', type: 'text' }, { name: 'changelog', type: 'url' }], proofs: [{ type: 'schema' }] }));
      return ['inputs', 'g-bump'];
    },
  },
  {
    q: 'When the bump breaks things, should the agent keep fixing until the Workspace\'s Check command passes? I would make Fix + Verify a repeating run.',
    chips: ['Yes, repeat, at most 6 passes', 'One attempt, then stop'],
    apply(L, a) {
      const rep = a.startsWith('Yes');
      L.steps.push(
        step('Fix', { key: 'g-fix', repeats: rep, maxPasses: rep ? 6 : null, prompt: 'Read the changelog and fix whatever the bump broke. If Verify failed, fix what it found.',
          output: [{ name: 'summary', type: 'text' }, { name: 'files', type: 'list' }], proofs: rep ? [] : [{ type: 'command', useCheck: true, cmd: '' }] }),
        step('Verify', { key: 'g-verify', repeats: rep, prompt: 'Check that the change only does what the upgrade needs.',
          output: [{ name: 'notes', type: 'text' }],
          proofs: [{ type: 'command', useCheck: true, cmd: '' }, { type: 'judge', criteria: 'Changes are limited to what the upgrade needs.' }] }),
      );
      return ['g-fix', 'g-verify'];
    },
  },
  {
    q: 'Should it open a PR at the end? That is a Gated action, so one-loop does it, not the agent. I would make it ask the Owner first.',
    chips: ['Open a PR, ask me first', 'Open a PR without asking'],
    apply(L, a) {
      const yes = a.includes('ask me');
      L.steps.push(step('Open PR', { key: 'g-pr', prompt: 'Write a PR title and body: the version change, the breakages and how you fixed them.',
        output: [{ name: 'title', type: 'text' }, { name: 'body', type: 'text' }], proofs: [{ type: 'schema' }],
        gated: [{ action: 'push', yes }, { action: 'pr', yes }] }));
      return ['g-pr'];
    },
  },
  {
    q: 'Stop rules: the defaults are $25, 10 passes and 60 minutes. A bump is usually cheap. Cap it at $8 and 45 minutes?',
    chips: ['$8 and 45 minutes', 'Keep the defaults'],
    apply(L, a) {
      if (a.startsWith('$')) L.stop = { cost: 8, minutes: 45 };
      return ['stop'];
    },
  },
  {
    q: 'Should Members be grilled before they raise this Loop?',
    chips: ['Optional', 'Required', 'Off'],
    apply(L, a, role) {
      if (role !== 'Contributor') L.grilling = a.toLowerCase();
      return ['grilling'];
    },
  },
];

const NEW_GRILL_CLOSE = 'That is a full draft. Check it, change anything, and save it. Nothing is saved until you do.';

// Canned changes Grilling can make to an existing, editable Loop.
const EDIT_SUGGESTIONS = {
  'Add a deploy to qa before the PR': {
    apply(L) {
      const at = L.steps.findIndex((st) => st.gated.some((g) => g.action === 'pr'));
      const st = step('Deploy to qa', { prompt: 'Nothing to write; one-loop deploys the branch to qa.',
        proofs: [{ type: 'command', useCheck: false, cmd: 'curl -fsS https://qa.acme.internal/health' }], gated: [{ action: 'deploy', yes: true, env: 'qa' }] });
      L.steps.splice(at < 0 ? L.steps.length : at, 0, st);
      return [st.key];
    },
    reply: (s) => (s.loop.where === 'Catalog' || s.role !== 'Contributor'
      ? 'Added Deploy to qa before the PR step. An Admin still has to add this Loop to qa\'s allow list before Runs can deploy.'
      : 'Added Deploy to qa before the PR step. Only Catalog Loops can deploy, so saving this as Personal sends Builders a Catalog request.'),
  },
  'Let me approve the plan first': {
    apply(L) {
      const st = L.steps[0];
      if (st && !st.proofs.some((p) => p.type === 'approval')) st.proofs.push({ type: 'approval' });
      return st ? [st.key] : [];
    },
    reply: () => 'The first step now waits for the Owner\'s approval in the Inbox. A rejection counts as a failed Proof, and the note becomes feedback.',
  },
};
