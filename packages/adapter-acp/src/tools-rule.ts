import type { ToolsRule } from "./types.js";

/** Gated-action commands are always denied inside the Harness: one-loop performs them (ADR 0002). */
const GATED_COMMANDS: Array<[RegExp, string]> = [
  [/\bgit\s+(?:-c\s+\S+\s+)*push\b/, "git push"],
  [/\bgit\s+remote\s+(?:add|set-url)\b/, "changing git remotes"],
  [/\bgh\s+(?:pr|release|api|issue\s+comment)\b/, "GitHub CLI write commands"],
  [/\bglab\s+(?:mr|release|api|issue\s+note)\b/, "GitLab CLI write commands"],
  [/\b(?:kubectl\s+(?:apply|delete|rollout)|helm\s+(?:install|upgrade)|terraform\s+apply|flyctl?\s+deploy|vercel\s+deploy|docker\s+(?:compose\s+)?(?:push|up|run))\b/, "deploy commands"],
];

/** Shell commands a read-only session may run: one of these, with no redirection or chaining. */
const READ_ONLY_COMMAND = /^\s*(?:git\s+(?:diff|log|show|status|blame|ls-files|rev-parse)|cat|ls|rg|grep|head|tail|wc|tree|pwd|file|stat|find(?![^|]*\s-(?:delete|exec|execdir|ok|fprint)))\b[^><;&`]*$/;
const EDIT_KINDS = new Set(["edit", "delete", "move"]);
const EDIT_TOOL = /^(?:edit|write|multi_?edit|notebook_?edit|patch|str_replace)/i;

function readOnlyCommand(command: string): boolean {
  if (/\$\(/.test(command)) return false;
  return command.split("|").every((part) => READ_ONLY_COMMAND.test(part));
}

const WEB_TOOL = /^(web_?fetch|web_?search|fetch|webfetch|websearch)$/i;

export interface ToolCallInfo {
  title: string;
  /** The Harness's own tool name when it reports one (Claude Code: _meta.claudeCode.toolName). */
  name?: string | null;
  kind?: string | null;
  rawInput?: unknown;
}

/** "Bash(git status)" for shell calls, else the tool's title. Matched by the rule's globs. */
export function describeToolCall(t: ToolCallInfo): string {
  const input = (t.rawInput ?? {}) as Record<string, unknown>;
  const command = typeof input.command === "string" ? input.command : Array.isArray(input.command) ? input.command.join(" ") : null;
  if (command !== null || t.kind === "execute") return `Bash(${command ?? t.title})`;
  return t.title;
}

function globToRegex(glob: string): RegExp {
  return new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "s");
}

const matches = (globs: string[], s: string) => globs.some((g) => globToRegex(g).test(s) || globToRegex(g).test(s.replace(/\(.*$/s, "")));

export interface Decision {
  allow: boolean;
  reason: string;
}

/**
 * Answers a Harness's permission request from the step's tools rule, never a person:
 * gated commands are always denied, web tools follow web access and the Instance switch,
 * deny globs win, and an empty allow list allows the rest.
 */
export function decide(rule: ToolsRule, call: ToolCallInfo, opts: { webAccess: boolean }): Decision {
  const described = describeToolCall(call);
  const command = described.startsWith("Bash(") ? described.slice(5, -1) : null;
  if (command) for (const [re, label] of GATED_COMMANDS) if (re.test(command)) return { allow: false, reason: `${label} is a Gated action: propose it instead, and one-loop will perform it` };
  if (rule.readOnly) {
    if (EDIT_KINDS.has(call.kind ?? "") || EDIT_TOOL.test(call.name ?? "") || EDIT_TOOL.test(call.title)) return { allow: false, reason: "this session is read-only" };
    if (command !== null && !readOnlyCommand(command)) return { allow: false, reason: "this session is read-only: only read-only commands may run" };
  }
  const isWeb = call.kind === "fetch" || WEB_TOOL.test(call.name ?? "") || WEB_TOOL.test(call.title.replace(/\s+/g, "_")) || WEB_TOOL.test(call.title.replace(/\s+/g, ""));
  if (isWeb && !opts.webAccess) return { allow: false, reason: "web access is off for this step" };
  if (matches(rule.deny, described)) return { allow: false, reason: "denied by the step's tools rule" };
  if (rule.allow.length && !matches(rule.allow, described)) return { allow: false, reason: "not in the step's tools rule" };
  return { allow: true, reason: "allowed by the step's tools rule" };
}

export function isGatedCommand(command: string): boolean {
  return GATED_COMMANDS.some(([re]) => re.test(command));
}
