# one-loop

A self-hosted platform where a company's members raise work against its repositories, and coding agents carry that work out through reusable, step-by-step Loops.

## Language

### Work

**Loop**:
A reusable definition of a job: its inputs, its steps, the proof each step must show, and its stop rules. Built without code. Its steps run in a straight line; a step, or a run of steps next to each other, may repeat in passes until its Proof is met. Loops that ship with one-loop are Starter Loops, but they are still Loops.
_Avoid_: Template, Loop template, workflow, job, pipeline (Loops have no kinds; "pipeline" and "until done" only describe whether a Loop has repeating steps)

**Pass**:
One go through a repeating step or run of steps. The feedback from a failed Proof goes into the next pass.
_Avoid_: Iteration, attempt

**Step**:
One unit of a Loop's work, carried out as one prompt turn to a Harness, that must show its Proof before the Run moves on. The steps of a repeating run share one Harness session across all their Passes; any other step gets a session of its own.
_Avoid_: Task, stage, job

**Judge**:
A separate agent that checks a step's output against stated criteria. A Judge is never a step's only Proof: a deterministic check always comes before it.
_Avoid_: Reviewer, evaluator

**Gated action**:
An action one-loop carries out itself on a Run's behalf, such as pushing, opening a pull request, deploying to an Environment, posting a reply, or handing off to another Loop, and which can require a Member's yes first.
_Avoid_: Side effect, privileged tool

**Proposal**:
A Harness's request, made during a step, for a Gated action. one-loop carries it out only after the step's Proof passes, and drops it if the step fails or is cancelled.
_Avoid_: Safe output, intent, action request

**Stop rule**:
A limit on a Run's passes, cost, running time, or failed Proofs. Hitting it stops or pauses the Run.
_Avoid_: Guard, quota

**Run**:
One execution of a Loop, started by a Member's request or a trigger.
_Avoid_: Loop (for an execution), job, instance

**Raise**:
To start a Run of an existing Loop by describing what is needed.
_Avoid_: Create a loop (that means building a Loop definition)

**Proof**:
The evidence a Loop step must show before the Run may move to the next step: a command that passes, output that matches its schema, a Member's approval, or a Judge's verdict.
_Avoid_: Check, validation

**Trigger**:
Something outside a Member's hand that starts a Run, such as a call to an inbound webhook.
_Avoid_: Event, hook

**Inbox**:
The list of everything a paused Run is waiting on a person for: an approval, an answer, a bigger budget, or a resume.
_Avoid_: Queue, notifications

### Planning

**Grilling**:
An interview in which an agent questions a Member until their request or Loop design is sharp enough to act on. Grilling a request ends in a Brief; grilling a Loop design ends in a draft Loop.
_Avoid_: Clarification, Q&A

**Brief**:
The sharpened form of a request that a Run is raised from: the request restated, the Loop's inputs filled in, and the decisions and assumptions made along the way. A Member approves it before the Run starts.
_Avoid_: Spec, sharpened request, prompt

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
An existing coding-agent program, such as Claude Code or opencode, that one-loop drives to do a step's work.
_Avoid_: Agent (the harness is the program; an agent is the running worker), model, provider

**Adapter**:
The piece of one-loop that lets it drive one specific Harness through a common contract.
_Avoid_: Plugin, driver, connector

**Workspace**:
A reusable setup for Runs: which repositories to check out, how to prepare them, and how much CPU and memory to give.
_Avoid_: Sandbox, environment

**Environment**:
A long-lived, named deployment target, such as qa or uat, that Runs request in turn through its queue.
_Avoid_: Cluster, preview, Workspace

### People

**Instance**:
One company's deployment of one-loop. It serves exactly one company.
_Avoid_: Tenant, workspace

**Member**:
A person who can log in to an Instance, such as a developer, DevOps engineer, or support agent.
_Avoid_: User (too generic), account

**Role**:
A named set of permissions that decides what a Member may build, raise, or approve.
_Avoid_: Group, permission level
