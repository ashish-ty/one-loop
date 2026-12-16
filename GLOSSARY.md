# one-loop

A self-hosted platform where a company's members raise work against its repositories, and coding agents carry that work out through reusable, step-by-step Loops.

## Language

### Work

**Loop**:
A reusable definition of a job: its inputs, its steps, the proof each step must show, and its stop rules. Built without code. Its steps run in a straight line; a step, or a run of steps next to each other, may repeat in passes until its Proof is met. Loops that ship with one-loop are Starter Loops, but they are still Loops.
_Avoid_: Template, Loop template, workflow, job, pipeline (Loops have no kinds; "pipeline" and "until done" only describe whether a Loop has repeating steps)

**Catalog**:
The Loops a Builder has published for every Member to raise.
_Avoid_: Library, marketplace

**Starter Loop**:
A Loop that ships with one-loop and sits in every Catalog. It can be copied but not edited, and it names no Harness or model of its own.
_Avoid_: Built-in Loop, template, default Loop

**Personal Loop**:
A Loop saved by one Member that only they can see and raise, until a Builder publishes it to the Catalog. It can never be on an Environment's allow list.
_Avoid_: Draft (a draft is not saved and cannot be raised), private Loop

**Catalog request**:
A Member's ask that a Builder publish their Personal Loop to the Catalog, so it can do what only Catalog Loops may, such as deploy to an Environment. Any Builder may publish it, with edits, or turn it down with a note; unanswered, it lapses.
_Avoid_: Promotion request, review, approval (approvals belong to Runs)

**Pass**:
One go through a repeating step or run of steps. The feedback from a failed Proof goes into the next pass.
_Avoid_: Iteration, attempt

**Step**:
One unit of a Loop's work, carried out as one prompt turn to a Harness, that must show its Proof before the Run moves on. The steps of a repeating run share one Harness session across all their Passes; any other step gets a session of its own.
_Avoid_: Task, stage, job

**Judge**:
A separate agent that checks a step's output against stated criteria. A Judge is never a step's only Proof: a deterministic check always comes before it, and it runs as a fresh read-only session in the Run's container.
_Avoid_: Reviewer, evaluator

**Gated action**:
An action one-loop carries out itself on a Run's behalf, such as pushing, opening a pull request, deploying to an Environment, posting a reply, or handing off to another Loop, and which can require a Member's yes first.
_Avoid_: Side effect, privileged tool

**Proposal**:
A Harness's request, made during a step, for a Gated action. one-loop carries it out only after the step's Proof passes, and drops it if the step fails or is cancelled.
_Avoid_: Safe output, intent, action request

**Stop rule**:
A limit on a Run's passes, cost, running time, or failed Proofs. Hitting it pauses the Run until its Owner grants more or gives up.
_Avoid_: Guard, quota

**Run**:
One execution of a Loop, started when a Member raises it.
_Avoid_: Loop (for an execution), job, instance

**Raise**:
To start a Run of an existing Loop by describing what is needed.
_Avoid_: Create a loop (that means building a Loop definition)

**Steering note**:
A message from a Run's Owner that changes its direction mid-Run. It reaches the Harness exactly as written, at the Run's next turn, or at once if the Owner interrupts the current turn. It never answers an Inbox item.
_Avoid_: Steer message, instruction, comment

**Proof**:
The evidence a Loop step must show before the Run may move to the next step: a command that passes, output that matches its schema, a Member's approval, or a Judge's verdict.
_Avoid_: Check, validation

**Owner**:
The Member who raised a Run, and the only person who answers for it: its Inbox items are theirs alone.
_Avoid_: Approver, assignee, requester

**Inbox**:
A Member's list of items that need them: what a paused Run they own needs (an approval, an answer, a bigger budget, or a decision on a Stop rule), what happened to their Runs, and, for Builders, Catalog requests waiting on a decision.
_Avoid_: Queue, notifications, activity feed

### Planning

**Grilling**:
An interview in which an agent questions a Member until their request or Loop design is sharp enough to act on. Grilling a request ends in one or more Briefs or a proposed Map; grilling a Loop design ends in a draft Loop; grilling a Ticket ends in its resolution. The agent that grills is the one behind chat: it plans and raises, but never does the work itself.
_Avoid_: Clarification, Q&A, lead agent, Engineer (there is no separate chat agent; it is Grilling)

**Conversation**:
One Member's saved Grilling chat: what was said, the Briefs it produced, and the Runs and Map it raised. It can be reopened to continue, and old idle ones are deleted, though never while a Run or Map they raised is still open.
_Avoid_: Chat session, thread, task, Draft (an unfinished Conversation is still a Conversation)

**Brief**:
The sharpened form of a request that a Run is raised from: the request restated, the Loop's inputs filled in, and the decisions and assumptions made along the way. A Member approves it before the Run starts.
_Avoid_: Spec, sharpened request, prompt

**Draft action**:
An operation one-loop offers on a Grilling draft and carries out itself, only once the Member clicks it, such as saving a drafted Loop. Grilling never performs or chooses one.
_Avoid_: Chat action, intent, action request, command

**Map**:
A set of tickets that charts a request too big or too unclear for one Run toward its Destination, worked one ticket at a time. It ends in Briefs.
_Avoid_: Plan, roadmap, epic

**Destination**:
What reaching the end of a Map looks like. It fixes what the Map covers.
_Avoid_: Goal, outcome

**Ticket**:
One question on a Map, claimed by one Member and resolved by Grilling, a research Run, or a manual task.
_Avoid_: Issue, task (a Task is one kind of Ticket)

### Execution

**Harness**:
An existing coding-agent program, such as Claude Code, opencode or Pi, that one-loop drives to do a step's work.
_Avoid_: Agent (the harness is the program; an agent is the running worker), model, provider

**Adapter**:
The piece of one-loop that lets it drive one specific Harness through a common contract.
_Avoid_: Plugin, driver, connector

**Repository**:
A git repository an Admin has connected to the Instance, so Workspaces can use it: on GitHub, on GitLab, or **local** (on the Instance's own host, connected by its path). On GitLab it carries the connecting Admin's token, used only to build Snapshots. A local one has no PRs or issues: a Run pushes its branch into it, and that branch is the hand-over ([ADR 0032](docs/adr/0032-local-repositories-are-mounted-into-the-git-helper.md)).
_Avoid_: Repo connection, project (GitLab's word for it)

**Workspace**:
A reusable setup for Runs: which repositories to check out, how to prepare them, which Services run beside them, and how much CPU, memory, and disk to give.
_Avoid_: Sandbox, environment

**Snapshot**:
A Workspace's prepared starting point, with its repositories checked out and its setup steps already run, that every Run of that Workspace starts from.
_Avoid_: Image, template, cache

**Setup steps**:
The commands that prepare a Workspace's Snapshot, run once per build rather than once per Run.
_Avoid_: Install script, provisioning

**Start steps**:
The short commands every Run runs after checking out its branch, to bring its Snapshot up to date.
_Avoid_: Init script, hooks

**Check command**:
A Workspace's one command that says whether its repositories are healthy, such as running the tests and linters. Loops use it as a step's Proof.
_Avoid_: Test command, CI, verify script

**Setup repair**:
A single agent turn, before a Run's first step, that tries to fix failed start steps. Its Proof is that the start steps pass.
_Avoid_: Bootstrap step, fix-up step

**Service**:
A supporting program, such as a database, that a Workspace runs beside each of its Runs and only for that Run.
_Avoid_: Sidecar, dependency, Environment

**Preview**:
A Member's login-protected view of an app that a running Run is serving.
_Avoid_: Environment, deploy

**Run queue**:
Where Runs wait for room on the host before they start or resume.
_Avoid_: Backlog, Environment queue

**Harness credential**:
The model-provider key or endpoint an Admin sets for the whole Instance, which a Harness uses only through one-loop and never holds itself.
_Avoid_: API key (too generic), agent credential, login

**Setup secret**:
A Workspace secret that only setup steps, start steps, and Services may use, never the Harness or the commands it runs.
_Avoid_: Build secret, private secret

**Run secret**:
A Workspace secret that the commands a Harness runs may also use, so the agent can see it.
_Avoid_: Agent secret, env var

**Environment**:
A long-lived, named deployment target, such as qa or uat, defined by an admin and run by one-loop itself. It runs one deployed version at a time and is held by at most one Run, which other Runs wait for in its queue.
_Avoid_: Cluster, deployment cluster, preview, Workspace

**Deploy request**:
A Run's request to deploy its work to an Environment. It waits in that Environment's queue until it is served.
_Avoid_: Deployment, deploy job, slot request

**Lease**:
A Run's hold on an Environment, from the moment its deploy goes live until the steps that asked for it finish, fail, or are cancelled, or the hold runs out of time.
_Avoid_: Lock, slot, reservation

**Environment secret**:
A value an Admin gives an Environment's deployed stack, which no Run or Harness ever receives, though the code deployed there can read it.
_Avoid_: Deploy secret, compose env

**Baseline**:
The version an Environment returns to whenever no Run holds it, set by an admin, such as the main branch.
_Avoid_: Default deploy, golden state

### People

**Instance**:
One company's deployment of one-loop. It serves exactly one company.
_Avoid_: Tenant, workspace

**Member**:
A person who can log in to an Instance, such as a developer, DevOps engineer, or support agent.
_Avoid_: User (too generic), account

**Role**:
One of three fixed sets of permissions, Admin, Builder, or Contributor, that decides what a Member may build, raise, or administer. Each Member holds exactly one, and each Role includes everything the ones below it may do.
_Avoid_: Group, permission level, approver (answering a Run's Inbox items belongs to its Owner, not to a Role)

**Contributor**:
The Role that may raise Runs, use Grilling and Maps, and keep Personal Loops.
_Avoid_: Member (that is any person who can log in), user, raiser

**Builder**:
The Role that, on top of a Contributor's permissions, looks after the catalog and the Workspaces.
_Avoid_: Author, maintainer

**Admin**:
The Role that, on top of a Builder's permissions, runs the Instance: its Members, Repositories, Environments, and Harness credentials. An Admin may cancel any Run but never answers for one.
_Avoid_: Owner (that is whoever raised a Run), superuser

**Invite**:
An Admin's grant that lets one person log in with their git-host account, with the Role they will hold. No one logs in without one.
_Avoid_: Sign-up, registration
