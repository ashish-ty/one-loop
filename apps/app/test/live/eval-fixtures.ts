/**
 * The Starter Loop evals' fixture repos: a small task each, its Proof commands, and an
 * expected-outcome check. Each eval run pushes them fresh to the test org.
 */

export type EvalCheck =
  /** Runs in a clone of the Run's pushed branch. */
  | { kind: "branch"; command: string }
  /** The named step's output, as JSON, must contain each string (case-insensitive). */
  | { kind: "output"; step: string; contains: string[] };

export interface EvalFixture {
  loop: string;
  files: Record<string, string>;
  checkCommand: string;
  /** An issue opened on the fresh repo, for Loops that read one. */
  issue?: { title: string; body: string };
  inputs: (ctx: { issueUrl: string | null }) => Record<string, unknown>;
  request: string;
  check: EvalCheck;
}

const greet = `#!/bin/sh
# Prints a greeting for the name given.
name="$1"
echo "Hello, $name!"
`;

const calc = `#!/bin/sh
# add A B: prints A plus B.
add() { echo $(( $1 - $2 )); }
add "$@"
`;

const calcTest = `#!/bin/sh
set -e
[ "$(./calc.sh 2 3)" = "5" ] || { echo "2 + 3 should be 5"; exit 1; }
[ "$(./calc.sh 10 -4)" = "6" ] || { echo "10 + -4 should be 6"; exit 1; }
echo ok
`;

export const EVAL_FIXTURES: EvalFixture[] = [
  {
    loop: "Develop",
    files: { "calc.sh": calc, "test.sh": calcTest, "README.md": "# calc\n\nRun ./test.sh to check it.\n" },
    checkCommand: "sh test.sh",
    request: "calc.sh subtracts instead of adding. Fix it so ./test.sh passes.",
    inputs: () => ({}),
    check: { kind: "branch", command: "sh test.sh" },
  },
  {
    loop: "Triage",
    files: { "greet.sh": greet, "README.md": "# greet\n\n./greet.sh NAME prints a greeting.\n" },
    checkCommand: "sh greet.sh world | grep -q 'Hello, world!'",
    issue: { title: "Greeting with no name", body: "Running ./greet.sh with no name prints `Hello, !`. It should say `Hello, stranger!`." },
    request: "Triage the issue.",
    inputs: ({ issueUrl }) => ({ issue: issueUrl }),
    check: { kind: "output", step: "investigate", contains: ["bug", "greet.sh"] },
  },
  {
    loop: "Research",
    files: { "greet.sh": greet, "README.md": "# greet\n" },
    checkCommand: "true",
    request: "Which file prints the greeting, and what does it print when no name is given?",
    inputs: () => ({ web_access: "no" }),
    check: { kind: "output", step: "investigate", contains: ["greet.sh", "Hello, !"] },
  },
  {
    loop: "Do a task",
    files: { "README.md": "# notes\n" },
    checkCommand: "test -f README.md",
    request: "Add a CHANGELOG.md whose first line is '# Changelog'.",
    inputs: () => ({}),
    check: { kind: "branch", command: "head -1 CHANGELOG.md | grep -qx '# Changelog'" },
  },
];

export const EVAL_HARNESSES = (process.env.EVAL_HARNESSES ?? "claude-code,opencode").split(",");

/** Checks an output against an `output` check. */
export function outputPasses(check: Extract<EvalCheck, { kind: "output" }>, outputs: Record<string, unknown>): boolean {
  const text = JSON.stringify(outputs[check.step] ?? {}).toLowerCase();
  return check.contains.every((c) => text.includes(c.toLowerCase()));
}
