// PROTOTYPE — fake data for the Map prototype. Vocabulary follows GLOSSARY.md.

const MEMBERS = { you: 'You', priya: 'Priya', sam: 'Sam' };

const SEED_MAP = {
  id: 'M-7',
  title: 'Let customers pay annual plans by invoice',
  owner: 'you',
  state: 'Open', // Open → Briefs → Closed
  conversation: 'C-311',
  destination: 'Briefs, ready to raise, for paying annual plans by invoice across acme-api and acme-web: who may pay this way, how invoices are issued and chased, and what admins see.',
  fog: [
    { id: 'f1', text: 'Dunning: which reminder emails go out, and when. Depends on what happens to an unpaid invoice.' },
    { id: 'f2', text: 'Tax on invoices for EU customers. Waiting on what Stripe Invoicing does with tax IDs.' },
  ],
  outOfScope: [
    { text: 'Paying by bank transfer outside Stripe', why: 'finance only reconciles through Stripe' },
    { text: 'Monthly plans', why: 'invoice terms only make sense for annual contracts' },
  ],
};

// Tickets, in map order. blockedBy holds Ticket ids.
const SEED_TICKETS = [
  {
    id: 'T1', type: 'research', title: 'What does Stripe Invoicing support for payment terms?',
    question: 'Which payment terms, reminders and partial payments does Stripe Invoicing support, and how does it report payment back?',
    blockedBy: [], claim: 'sam', status: 'closed',
    research: { runId: 'R-148', state: 'Done', log: ['Read Stripe Invoicing docs', 'Read webhook event list', 'Wrote findings'], findings: 'Net 0–90 day terms. Hosted invoice page. Automatic reminders. No partial payments. invoice.paid and invoice.payment_failed webhooks.' },
    resolution: { by: 'sam', gist: 'Net 0–90 terms, hosted invoice page and reminders; no partial payments; paid/failed webhooks.', answer: 'Stripe Invoicing covers net 0–90 terms, a hosted invoice page and automatic reminders. It has no partial payments. Payment comes back as invoice.paid / invoice.payment_failed webhooks.' },
  },
  {
    id: 'T2', type: 'grilling', title: 'Which customers may pay by invoice?',
    question: 'Who is allowed to pay by invoice, and who decides?',
    blockedBy: [], claim: 'priya', status: 'closed',
    resolution: { by: 'priya', gist: 'Annual plans over $5k/year only, switched on per customer by sales in the admin screen.', answer: 'Only annual plans over $5k a year. Sales switches it on per customer from the admin billing screen; customers cannot opt in themselves.' },
  },
  {
    id: 'T3', type: 'grilling', title: 'What happens when an invoice goes unpaid?',
    question: 'When an invoice passes its due date unpaid, what happens to the customer\'s access and to the invoice?',
    blockedBy: ['T1'], claim: null, status: 'open',
  },
  {
    id: 'T4', type: 'task', title: 'Turn on Stripe Invoicing in the test account',
    question: 'Nothing to decide: the Research and Grilling Tickets need a test account with Invoicing on before anyone can try it.',
    blockedBy: [], claim: 'you', status: 'open',
    task: {
      items: [
        { text: 'Ask finance for admin access to the Stripe test account', done: true },
        { text: 'Turn on Invoicing in test mode', done: false },
        { text: 'Note where the test webhook signing secret is kept', done: false },
      ],
      facts: '',
    },
  },
  {
    id: 'T5', type: 'research', title: 'How does acme-api record plan changes today?',
    question: 'Where does acme-api record a plan change and a payment today, and what would an invoice-paid event have to update?',
    blockedBy: [], claim: 'you', status: 'open',
    research: { runId: 'R-151', state: 'Running', log: ['Queued in the Run queue', 'Container started from acme-api Snapshot'], findings: '' },
  },
  {
    id: 'T6', type: 'grilling', title: 'How should the admin billing screen show invoices?',
    question: 'What does an admin see and do for an invoiced customer on the billing screen?',
    blockedBy: ['T2', 'T3'], claim: null, status: 'open',
  },
  {
    id: 'T7', type: 'grilling', title: 'Do invoices need PO numbers?',
    question: 'Do enterprise customers need a purchase-order number on the invoice, and where is it entered?',
    blockedBy: [], claim: 'priya', status: 'open', live: 'Priya is in a Grilling session (3 questions answered)',
  },
];

// Research Run events that arrive one per tick while T5 runs.
const RESEARCH_SCRIPT = [
  'Starting the Research step (read-only repos)',
  'read src/billing/subscriptions.ts',
  'read src/billing/stripe-webhooks.ts',
  'grep "plan_changed" → 6 hits',
  'submit_output (findings)',
];
const T5_FINDINGS = 'Plan changes go through SubscriptionService.change(), which writes subscription_events. Card payments are recorded only from the invoice.paid webhook already — invoice payments can reuse it if the subscription is created with collection_method=send_invoice.';

// Scripted Grilling per Ticket. Each turn asks one question; the last one proposes a resolution.
const GRILLS = {
  T3: {
    turns: [
      { q: 'Stripe can keep reminding after the due date. Should access stay on while it does, and for how long?', chips: ['Keep access for 14 days past due', 'Cut access on the due date'] },
      { q: 'After that grace period, what happens: suspend the account, or downgrade to the free plan?', chips: ['Suspend, keep data', 'Downgrade to free'] },
      { q: 'Who hears about it first: the customer\'s billing contact, our sales owner, or both?', chips: ['Both', 'Billing contact only'] },
    ],
    resolve: (a) => ({
      gist: `${a[0]}; then ${a[1].toLowerCase()}; ${a[2].toLowerCase()} told.`,
      answer: `Past due: ${a[0].toLowerCase()} while Stripe keeps reminding. After the grace period: ${a[1].toLowerCase()}. Who is told: ${a[2].toLowerCase()}.`,
      changes: [
        { kind: 'add', type: 'grilling', title: 'Which dunning emails go out, and when?', fog: 'f1', on: true },
        { kind: 'out', title: 'Chasing unpaid invoices by phone', why: 'sales handles this outside one-loop', on: false },
      ],
    }),
  },
  T6: {
    turns: [
      { q: 'Where does sales switch on invoicing for a customer: on the customer\'s page, or on a separate Invoicing tab?', chips: ['On the customer page', 'A separate Invoicing tab'] },
      { q: 'Should admins see each invoice\'s status (open, paid, past due) there, or link out to Stripe?', chips: ['Show status in acme admin', 'Link out to Stripe'] },
    ],
    resolve: (a) => ({ gist: `Toggle ${a[0].toLowerCase()}; ${a[1].toLowerCase()}.`, answer: `Sales switches invoicing on ${a[0].toLowerCase()}. Invoice status: ${a[1].toLowerCase()}.`, changes: [] }),
  },
  default: {
    turns: [
      { q: 'What would a good answer to this Ticket let the next Member do?', chips: ['Write the email copy', 'Decide timings only'] },
      { q: 'Anything you want ruled out now?', chips: ['Nothing', 'SMS reminders'] },
    ],
    resolve: (a) => ({ gist: `${a[0]}; ruled out: ${a[1].toLowerCase()}.`, answer: `Agreed: ${a[0].toLowerCase()}. Ruled out: ${a[1].toLowerCase()}.`, changes: [] }),
  },
};

// Briefs the agent drafts once every Ticket is closed.
const DRAFT_BRIEFS = [
  { id: 'B1', title: 'Pay annual plans by invoice in acme-api', loop: 'Develop', workspace: 'acme-api', from: ['T1', 'T2', 'T3', 'T5'],
    request: 'Let sales switch an annual plan over $5k/year to invoice billing. Create the Stripe subscription with send_invoice and net-30, record payment from the existing invoice.paid webhook, and apply the past-due grace period.' },
  { id: 'B2', title: 'Invoicing on the admin billing screen', loop: 'Develop', workspace: 'acme-web', from: ['T2', 'T6', 'T7'],
    request: 'Add the invoicing toggle and invoice status list to the admin billing screen, with an optional PO number per customer.' },
  { id: 'B3', title: 'Dunning emails for unpaid invoices', loop: 'Develop', workspace: 'acme-api', from: ['T3', 'T8'],
    request: 'Send the agreed reminder emails before and after an invoice falls due, to the billing contact and the sales owner.' },
];
