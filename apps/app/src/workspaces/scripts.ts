export const SECRETS_DIR = "/run/one-loop/secrets";
const SECRET_ENV_PREFIX = "ONE_LOOP_SECRET_";

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Exec-only env carrying secret values; the script moves them into tmpfs files and env, then unsets them. */
export function secretEnv(secrets: Array<{ name: string; value: string }>): Record<string, string> {
  return Object.fromEntries(secrets.map((s) => [`${SECRET_ENV_PREFIX}${s.name}`, s.value]));
}

/**
 * A bash script that runs each step in order from `workdir`, with secrets as tmpfs
 * files (and env), stopping at the first failure. Markers name each step in the log.
 */
export function stepsScript(label: string, steps: string[], workdir: string, secretNames: string[]): string {
  const lines = ["set -uo pipefail", "umask 077", `mkdir -p ${SECRETS_DIR}`];
  for (const name of secretNames) {
    lines.push(`printf '%s' "\${${SECRET_ENV_PREFIX}${name}}" > ${SECRETS_DIR}/${name}`, `export ${name}="\${${SECRET_ENV_PREFIX}${name}}"`, `unset ${SECRET_ENV_PREFIX}${name}`);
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
