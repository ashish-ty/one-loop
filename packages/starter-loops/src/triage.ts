/** Run with tracked changes set aside, the repro command must fail: that shows the bug on the base code. */
export const REPRO_FAILS_ON_BASE = String.raw`cmd="$(printenv ONE_LOOP_OUTPUT_repro_command || true)"
[ -n "$cmd" ] || exit 0
g() { git -c safe.directory='*' "$@"; }
stashed=0
if [ -n "$(g status --porcelain --untracked-files=no)" ]; then g stash push -q -m one-loop-triage && stashed=1; fi
if bash -c "$cmd"; then echo "The repro command passed on the base code; it must fail there to show the bug."; r=1; else echo "The repro command fails on the base code, as a repro should."; r=0; fi
[ "$stashed" = 1 ] && g stash pop -q
exit $r`;

const indent = (s: string, n: number) => s.split("\n").map((l) => " ".repeat(n) + l).join("\n");

export const TRIAGE = `oneLoop: 1
name: Triage
description: Investigate an issue, reply on it with a verdict, and hand a confirmed bug off to Develop.
grilling: "off"
requiresCheckCommand: true
inputs:
  - name: issue
    type: issue_url
    required: true
    description: The issue to triage; one-loop reads it at the start.
  - name: repo
    type: repo
    description: The repository the issue is about, when the Workspace has several.
steps:
  - id: investigate
    title: Investigate
    prompt: |
      Triage the issue above against the code in this checkout. Decide whether it's a bug, not a bug, needs more information, or duplicates another issue.

      If it's a bug, try to reproduce it: write a small test or script, and give the command that runs it as repro_command. one-loop runs that command against the base code and it must fail there, showing the bug. Don't fix the bug, and don't commit: a repro test is never pushed.

      Call submit_output with:
      - verdict: bug, not-a-bug, needs-info or duplicate.
      - evidence: what you found, with file:line references.
      - repro_command: the command that shows the bug, if you have one.
    output:
      verdict: enum:bug|not-a-bug|needs-info|duplicate
      evidence: string
      repro_command: string?
    proof:
      - schema: true
      - command: |
${indent(REPRO_FAILS_ON_BASE, 10)}
      - judge:
          criteria: The evidence supports the verdict, and it cites the code or issue details it rests on.
  - id: reply
    title: Reply
    prompt: |
      Write a reply to the issue for its reporter: the verdict ({{outputs.investigate.verdict}}), what you found, and what happens next. Be brief and kind; no internal jargon.

      Propose post_reply with it, then call submit_output with the same text.
    output:
      reply: string
    proof:
      - schema: true
    gated:
      - action: post_reply
        ask: true
  - id: hand-off
    title: Hand off
    skipIf: outputs.investigate.verdict != "bug"
    prompt: |
      The issue is a confirmed bug. Propose hand_off to raise a Develop Run that fixes it, with a note on where to start. Then call submit_output with that note.
    output:
      note: string
    proof:
      - schema: true
    gated:
      - action: hand_off
        loop: Develop
        mapping:
          request: outputs.investigate.evidence
          issue: inputs.issue
          repo: inputs.repo
        ask: true
`;
