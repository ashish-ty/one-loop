import { DEVELOP } from "./develop.js";
import { DO_A_TASK } from "./do-a-task.js";
import { RESEARCH } from "./research.js";
import { TRIAGE } from "./triage.js";

/**
 * The four Starter Loops (ADR 0026), as Loop YAML. Read-only in an Instance: seeded on
 * start, and replaced with new versions on upgrade while Runs keep their pinned one.
 */
export const STARTER_LOOPS: ReadonlyArray<{ name: string; yaml: string }> = [
  { name: "Do a task", yaml: DO_A_TASK },
  { name: "Research", yaml: RESEARCH },
  { name: "Develop", yaml: DEVELOP },
  { name: "Triage", yaml: TRIAGE },
];
