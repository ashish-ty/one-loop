export const DEVELOP = `oneLoop: 1
name: Develop
description: Plan the change, implement and verify it until the Check command and a Judge pass, then open a pull or merge request.
grilling: optional
requiresCheckCommand: true
inputs:
  - name: request
    type: string
    required: true
    description: The change to make.
  - name: repo
    type: repo
    description: The repository to change, when the Workspace has several.
  - name: base_branch
    type: branch
    default: "@default"
    description: The branch to start from and open the PR/MR against.
  - name: issue
    type: issue_url
    description: An issue the change addresses; one-loop reads it at the start.
stopRules:
  maxCostUsd: 25
steps:
  - id: plan
    title: Plan
    prompt: |
      Plan the change the request asks for. Read the code you'll touch; don't change any files yet.

      Call submit_output with:
      - steps: the changes, in order, each a sentence.
      - files: the files you expect to change or add.
      - risks: what could go wrong or needs care.
      The Owner approves the plan before you implement it.
    output:
      steps: string[]
      files: string[]
      risks: string[]
    proof:
      - schema: true
      - approval: true
  - repeat:
      until: verify
      maxPasses: 10
      steps:
        - id: implement
          title: Implement
          prompt: |
            Implement the approved plan:
            {{outputs.plan.steps}}

            Write tests for the behaviour you change. Keep to the plan; if it turns out wrong, say so in your summary at Verify.
        - id: verify
          title: Verify
          prompt: |
            Check your work: run the project's tests and fix what fails. one-loop then runs the Workspace's Check command, and a Judge checks the change against the request. If either fails, its feedback comes back to you and you go round again.

            Call submit_output with a summary of the change, written for a reviewer.
          output:
            summary: string
          proof:
            - command: "@check"
            - judge:
                criteria: The change does what the request and the approved plan ask, without unrelated changes, and comes with tests for the behaviour it changes.
  - id: open-pr
    title: Open PR
    prompt: |
      Propose push with a commit message, then propose open_change_request with a title and a body: what changed, why, and how it was tested. Base them on:
      {{outputs.verify.summary}}

      Then call submit_output with the title you proposed.
    output:
      title: string
    proof:
      - schema: true
    gated:
      - action: push
        ask: true
      - action: open_change_request
        ask: true
`;
