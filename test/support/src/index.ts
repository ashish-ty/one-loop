import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";

export interface TestPostgres {
  readonly url: string;
  stop(): Promise<void>;
}

/** Starts a throwaway Postgres in Docker for integration tests. */
export async function startPostgres(): Promise<TestPostgres> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer("postgres:16-alpine").start();
  return {
    url: container.getConnectionUri(),
    stop: async () => {
      await container.stop();
    },
  };
}
export { buildTestRunBase, REPO_ROOT, RUN_BASE_TEST_IMAGE } from "./images.js";
