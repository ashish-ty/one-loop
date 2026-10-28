export const RESEARCH = `oneLoop: 1
name: Research
description: Investigate a question in the code and on the web, answering with findings that each cite a source.
grilling: optional
askMember: false
inputs:
  - name: request
    type: string
    required: true
    description: The question to answer.
  - name: repos
    type: repo
    description: Repositories to read (they're never changed).
  - name: web_access
    type: choice
    choices: ["yes", "no"]
    default: "yes"
    description: May the agent search and read the web? An Admin may forbid it for the whole Instance.
stopRules:
  maxCostUsd: 5
  maxFailedProofs: 2
steps:
  - id: investigate
    title: Investigate
    webAccess: inputs.web_access
    tools:
      deny: ["Edit*", "Write*", "MultiEdit*", "NotebookEdit*"]
    prompt: |
      Answer the question above. Read the code in this checkout{{inputs.repos}} and, when web access is on, the web. Don't change any files: this is research only.

      Call submit_output with:
      - answer: a direct answer, a few paragraphs at most.
      - findings: the evidence, each a claim with its source: a URL, or file:line in the checkout. At least one, and every claim needs a source.
      - open_questions: what you couldn't settle, if anything.
    output:
      answer: string
      findings: finding[]
      open_questions: string[]
    proof:
      - schema: true
      - judge:
          criteria: The answer follows from the findings, each finding's source plausibly supports its claim, and the answer doesn't claim more than the findings show.
`;
