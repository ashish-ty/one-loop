import { eq, schema, type Db } from "@one-loop/db";
import type { GitProvider, OAuthTokens, UserAuth } from "@one-loop/git-providers";
import { needsRefresh } from "../members/credentials.js";
import type { SecretsStore } from "../secrets/store.js";

const NAME = "gitlab_credential";

export class RepositoryNeedsReconnectingError extends Error {
  constructor(fullPath: string) {
    super(`${fullPath} needs reconnecting: its GitLab credential no longer works.`);
  }
}

/**
 * A GitLab Repository's credential: the connecting Admin's OAuth tokens, used
 * only to build Snapshots (ADR 0029). GitHub Repositories need none; the App mints tokens.
 */
export class RepoCredentials {
  constructor(
    private readonly db: Db,
    private readonly secrets: SecretsStore,
    private readonly gitlab: GitProvider | undefined,
  ) {}

  async store(repositoryId: string, tokens: OAuthTokens, actorId: string | null): Promise<void> {
    await this.secrets.set({ scope: "system", ownerId: repositoryId, name: NAME }, JSON.stringify({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken }), actorId, {
      expiresAt: tokens.expiresAt?.toISOString() ?? null,
    });
  }

  async remove(repositoryId: string, actorId: string | null): Promise<void> {
    await this.secrets.delete({ scope: "system", ownerId: repositoryId, name: NAME }, actorId);
  }

  async markNeedsReconnecting(repositoryId: string): Promise<void> {
    await this.db.update(schema.repositories).set({ state: "needs_reconnecting" }).where(eq(schema.repositories.id, repositoryId));
  }

  /** The build credential for a GitLab Repository, refreshed if it's about to expire; null on GitHub. */
  async forBuild(repositoryId: string): Promise<UserAuth | null> {
    const [repo] = await this.db.select().from(schema.repositories).where(eq(schema.repositories.id, repositoryId));
    if (!repo) throw new Error(`no Repository ${repositoryId}`);
    // Only GitLab builds act as a stored user; GitHub uses the App, a local repo needs nothing.
    if (repo.host !== "gitlab") return null;
    if (repo.state === "needs_reconnecting") throw new RepositoryNeedsReconnectingError(repo.fullPath);
    const all = await this.secrets.revealAll("system", repositoryId);
    const stored = all.find((s) => s.name === NAME);
    if (!stored || !this.gitlab) {
      await this.markNeedsReconnecting(repositoryId);
      throw new RepositoryNeedsReconnectingError(repo.fullPath);
    }
    const parsed = JSON.parse(stored.value) as { accessToken: string; refreshToken: string | null };
    const expiresAt = stored.meta.expiresAt ? new Date(stored.meta.expiresAt) : null;
    if (!needsRefresh(expiresAt)) return { accessToken: parsed.accessToken };
    try {
      const next = await this.gitlab.refresh({ ...parsed, expiresAt });
      await this.store(repositoryId, next, null);
      return { accessToken: next.accessToken };
    } catch {
      await this.markNeedsReconnecting(repositoryId);
      throw new RepositoryNeedsReconnectingError(repo.fullPath);
    }
  }
}
