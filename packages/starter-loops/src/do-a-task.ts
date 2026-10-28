export const DO_A_TASK = `oneLoop: 1
name: Do a task
description: One agent turn on a request, with a Proof. The fallback when no other Loop fits.
grilling: optional
inputs:
  - name: request
    type: string
    required: true
    description: What to do.
  - name: repo
    type: repo
    description: The repository to work in, when the Workspace has several.
stopRules:
  maxCostUsd: 10
  maxFailedProofs: 2
steps:
  - id: do-it
    title: Do it
    prompt: |
      Do the request above in this checkout{{inputs.repo}}.

      Work the way a careful engineer would: read the relevant code first, make the smallest change that does the job, and keep the code's existing style. If the Workspace has a Check command, one-loop runs it after your turn whenever you changed files, so leave the tests passing.

      When you're done, call submit_output with a short summary of what you did and changed: true if you changed any files. If your change should be shared, propose push with a commit message, then open_change_request with a title and a body a reviewer can follow. The Owner says yes before either happens.
    output:
      summary: string
      changed: boolean
    proof:
      - schema: true
      - command: "@check"
        whenChanged: true
    gated:
      - action: push
        ask: true
      - action: open_change_request
        ask: true
`;
