import { randomBytes } from "node:crypto";
import { GitProviderError, type GitCredential, type GitProvider } from "./types.js";

/** A day: the helper reaches a local repo through a mount, so the token is never checked. */
const LOCAL_CREDENTIAL_TTL_MS = 86_400_000;

const unsupported = (what: string) => new GitProviderError(`a local repo has ${what}`, 400, "local");

function noCredential(): GitCredential {
  // Random, so scrubbing it from logs can never hide a real word.
  return { gitUsername: "local", token: `local-${randomBytes(12).toString("hex")}`, expiresAt: new Date(Date.now() + LOCAL_CREDENTIAL_TTL_MS), revoke: async () => undefined };
}

/**
 * Repos on the host itself, connected by path (ADR 0032). The launcher mounts one into
 * the git helper, so no credential is needed; there is no login, PR or issue to reach.
 */
export function createLocalProvider(): GitProvider {
  return {
    host: "local",
    authorizeUrl: () => {
      throw unsupported("no login");
    },
    login: async () => {
      throw unsupported("no login");
    },
    refresh: async () => {
      throw unsupported("no login");
    },
    getIdentity: async () => {
      throw unsupported("no login");
    },
    listRepos: async () => [],
    mintRunCredential: async () => noCredential(),
    mintBuildCredential: async () => noCredential(),
    openChangeRequest: async () => {
      throw unsupported("no pull requests; its branch is marked ready instead");
    },
    postIssueComment: async () => {
      throw unsupported("no issues");
    },
    fetchIssue: async () => {
      throw unsupported("no issues");
    },
  };
}
