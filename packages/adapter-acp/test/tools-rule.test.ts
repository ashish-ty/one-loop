import { describe, expect, it } from "vitest";
import { decide, describeToolCall, isGatedCommand } from "../src/tools-rule.js";

const any = { allow: [], deny: [] };

describe("tools rule", () => {
  it("describes shell calls as Bash(command)", () => {
    expect(describeToolCall({ title: "Run", kind: "execute", rawInput: { command: "ls -la" } })).toBe("Bash(ls -la)");
    expect(describeToolCall({ title: "Read", kind: "read", rawInput: { path: "/x" } })).toBe("Read");
    expect(describeToolCall({ title: "Run", rawInput: { command: ["git", "status"] } })).toBe("Bash(git status)");
  });

  it.each(["git push origin HEAD", "git -c x=y push", "gh pr create", "glab mr create --fill", "kubectl apply -f x.yaml", "git remote set-url origin evil"])("always denies %s", (cmd) => {
    expect(decide({ allow: ["Bash(*)"], deny: [] }, { title: "Run", kind: "execute", rawInput: { command: cmd } }, { webAccess: true }).allow).toBe(false);
    expect(isGatedCommand(cmd)).toBe(true);
  });

  it("follows web access for web tools", () => {
    expect(decide(any, { title: "WebFetch", kind: "fetch" }, { webAccess: false })).toMatchObject({ allow: false, reason: /web access/ });
    expect(decide(any, { title: "Web Search" }, { webAccess: false }).allow).toBe(false);
    expect(decide(any, { title: "WebFetch", kind: "fetch" }, { webAccess: true }).allow).toBe(true);
    expect(decide(any, { title: "Fetch https://example.com", name: "WebFetch" }, { webAccess: false }).allow).toBe(false);
  });

  it("lets deny globs win and an allow list restrict", () => {
    const rule = { allow: ["Read", "Grep", "Bash(git diff*)"], deny: ["Bash(git diff --stat)"] };
    expect(decide(rule, { title: "Read" }, { webAccess: false }).allow).toBe(true);
    expect(decide(rule, { title: "Run", kind: "execute", rawInput: { command: "git diff HEAD" } }, { webAccess: false }).allow).toBe(true);
    expect(decide(rule, { title: "Run", kind: "execute", rawInput: { command: "git diff --stat" } }, { webAccess: false }).allow).toBe(false);
    expect(decide(rule, { title: "Edit" }, { webAccess: false })).toMatchObject({ allow: false, reason: /not in/ });
    expect(decide(any, { title: "Edit" }, { webAccess: false }).allow).toBe(true);
  });

  describe("read-only sessions", () => {
    const ro = { allow: [], deny: [], readOnly: true };
    const run = (command: string) => decide(ro, { title: "Run", kind: "execute", rawInput: { command } }, { webAccess: false }).allow;

    it("deny edits by kind or tool name", () => {
      expect(decide(ro, { title: "Edit src/a.ts", kind: "edit" }, { webAccess: false })).toMatchObject({ allow: false, reason: /read-only/ });
      expect(decide(ro, { title: "Write", name: "Write" }, { webAccess: false }).allow).toBe(false);
      expect(decide(ro, { title: "Delete x", kind: "delete" }, { webAccess: false }).allow).toBe(false);
      expect(decide(ro, { title: "Read src/a.ts", kind: "read" }, { webAccess: false }).allow).toBe(true);
    });

    it.each(["git diff HEAD", "cat README.md", "rg -n TODO src", "git log --oneline | head -5", "find . -name '*.ts'"])("allow %s", (cmd) => {
      expect(run(cmd)).toBe(true);
    });

    it.each(["rm -rf src", "echo x > a.txt", "cat a; touch b", "npm install", "find . -delete", "cat $(touch x)", "git checkout -- .", "sed -i s/a/b/ f"])("deny %s", (cmd) => {
      expect(run(cmd)).toBe(false);
    });
  });
});
