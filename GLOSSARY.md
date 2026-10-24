# one-loop

A self-hosted platform where a company's members raise work against its repositories, and coding agents carry that work out through reusable, step-by-step Loops.

## Language

### Work

**Loop**:
A reusable definition of a job: its steps, the proof each step must show, and its stop rules. Built without code.
_Avoid_: Workflow, pipeline (a pipeline is one kind of Loop), job

**Run**:
One execution of a Loop, started by a Member's request or a trigger.
_Avoid_: Loop (for an execution), job, instance

**Raise**:
To start a Run of an existing Loop by describing what is needed.
_Avoid_: Create a loop (that means building a Loop definition)

**Proof**:
The evidence a Loop step must show before the Run may move to the next step.
_Avoid_: Check, validation

**Trigger**:
Something outside a Member's hand that starts a Run, such as a call to an inbound webhook.
_Avoid_: Event, hook

**Inbox**:
The list of everything a paused Run is waiting on a person for: an approval, an answer, a bigger budget, or a resume.
_Avoid_: Queue, notifications

### Planning

**Grilling**:
An interview in which an agent questions a person until their request or Loop design is sharp enough to act on.
_Avoid_: Clarification, Q&A

**Map**:
A set of decision tickets that charts a request too big for one Run, resolved one ticket at a time.
_Avoid_: Plan, roadmap, epic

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
