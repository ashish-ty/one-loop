# A Judge is a fresh read-only session inside the Run container

A Judge runs as its own Harness session inside the Run's container, after the step's command or schema Proof has passed. It uses the step's Harness and model unless the step names a Judge model. It is given the Brief, the step's output, the Judge's criteria and the diff of the step's changes. Its tools rule is read-only, it has no Gated actions and no `ask_member`, and it answers through `submit_output` with `{verdict: pass | fail, reasons}`. A fail counts as a failed Proof, and its reasons become the next Pass's feedback. Its spend counts against the Run's Stop rules. We chose this because the Run container already has the checkout, the limits and the model proxy token, so a Judge needs no extra container or admission, and a fresh session keeps it from grading its own reasoning.

## Considered Options

- **A separate Judge container with a read-only copy of the checkout:** the Judge could never touch the Run's files, but every Judged Proof would add a container and a trip through admission.
- **One Instance-wide Judge Harness and model, set by an Admin:** uniform grading, but a Loop couldn't pick a stronger Judge for a hard step, and Starter Loops already follow the Instance default.

## Consequences

- The Judge's read-only rule is enforced by the tools rule, not by the filesystem. The runner checks that the checkout is unchanged after a Judge turn and fails the Proof with an error if it isn't.
- A Judge inside a repeating run still gets a fresh session each Pass. It is not part of the run's shared session (ADR 0005).
