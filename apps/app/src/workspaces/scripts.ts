export const SECRETS_DIR = "/run/one-loop/secrets";
const SECRET_ENV_PREFIX = "ONE_LOOP_SECRET_";

/** The runner's own env, which no step command may inherit: it outlives the step in any process left behind. */
const RUNNER_ONLY_ENV = ["ONE_LOOP_GATEWAY_TOKEN", "ONE_LOOP_GATEWAY_URL", "ONE_LOOP_RUNNER_STATE"];

/** The exec command for a steps script in a Run container, without the runner's env. */
export function stepsCmd(script: string): string[] {
  return ["env", ...RUNNER_ONLY_ENV.flatMap((name) => ["-u", name]), "bash", "-c", script];
}

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Exec-only env carrying secret values; the script moves them into tmpfs files and env, then unsets them. */
export function secretEnv(secrets: Array<{ name: string; value: string }>): Record<string, string> {
  return Object.fromEntries(secrets.map((s) => [`${SECRET_ENV_PREFIX}${s.name}`, s.value]));
}

/**
 * A bash script that runs each step in order from `workdir`, with secrets as tmpfs
 * files (and env, unless `secretsAsEnv` is off), stopping at the first failure.
 * Markers name each step in the log. Start steps get files only: a process they leave
 * running shares the agent's uid, and its env would show in /proc.
 */
export function stepsScript(label: string, steps: string[], workdir: string, secretNames: string[], opts: { secretsAsEnv?: boolean } = {}): string {
  const asEnv = opts.secretsAsEnv ?? true;
  const lines = ["set -uo pipefail", "umask 077", `mkdir -p ${SECRETS_DIR}`];
  for (const name of secretNames) {
    lines.push(`printf '%s' "\${${SECRET_ENV_PREFIX}${name}}" > ${SECRETS_DIR}/${name}`);
    if (asEnv) lines.push(`export ${name}="\${${SECRET_ENV_PREFIX}${name}}"`);
    lines.push(`unset ${SECRET_ENV_PREFIX}${name}`);
  }
  lines.push(`cleanup() { rm -rf ${SECRETS_DIR}/*; }`, "trap cleanup EXIT", `cd ${quote(workdir)}`);
  steps.forEach((step, i) => {
    const tag = `[${label} ${i + 1}/${steps.length}]`;
    const title = step.trim().split("\n")[0]!.slice(0, 200);
    lines.push(`echo ${quote(`==> ${tag} ${title}`)}`);
    lines.push(`( set -e\n${step}\n) || { code=$?; echo "==> ${tag} failed with exit $code"; exit $code; }`);
  });
  lines.push(`echo ${quote(`==> [${label}] all steps passed`)}`);
  return lines.join("\n");
}
