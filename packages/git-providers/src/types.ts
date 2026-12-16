export type GitHost = "github" | "gitlab" | "local";

export interface Identity {
  host: GitHost;
  hostUserId: string;
  username: string;
  name: string;
  /** The host's noreply address, used as the commit author email (ADR 0029). */
  noreplyEmail: string;
  avatarUrl: string | null;
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
}

export interface RepoRef {
  host: GitHost;
  externalId: string;
  fullPath: string;
  defaultBranch: string;
  canPush: boolean;
  cloneUrl: string;
}

export interface GitCredential {
  gitUsername: string;
  token: string;
  expiresAt: Date;
  revoke(): Promise<void>;
}

export interface ChangeRequest {
  number: number;
  url: string;
}

export interface IssueSnapshot {
  url: string;
  title: string;
  body: string;
  comments: Array<{ author: string; body: string; createdAt: string }>;
}

/** Acts as a Member on hosts where that is how the API works (GitLab). Ignored by GitHub, which uses the App. */
export interface UserAuth {
  accessToken: string;
}

export interface GitProvider {
  readonly host: GitHost;
  authorizeUrl(state: string, redirectUri: string): string;
  /** OAuth authorization-code exchange. */
  login(code: string, redirectUri: string): Promise<{ identity: Identity; tokens: OAuthTokens }>;
  refresh(tokens: OAuthTokens): Promise<OAuthTokens>;
  getIdentity(accessToken: string): Promise<Identity>;
  /** Repositories one-loop may connect. GitHub: the App installation's; GitLab: projects the user can push to. */
  listRepos(opts: { canPush: boolean; user?: UserAuth }): Promise<RepoRef[]>;
  /** A Run's git credential, narrowed to the Workspace's repos where the host allows it. */
  mintRunCredential(opts: { repos: RepoRef[]; access: "read" | "write"; ttlSeconds: number; owner?: UserAuth }): Promise<GitCredential>;
  /** A Snapshot build's read credential (ADR 0029). */
  mintBuildCredential(opts: { repo: RepoRef; repoCredential?: UserAuth }): Promise<GitCredential>;
  openChangeRequest(opts: {
    repo: RepoRef;
    head: string;
    base: string;
    title: string;
    body: string;
    owner?: UserAuth;
  }): Promise<ChangeRequest>;
  postIssueComment(opts: { issueUrl: string; body: string; owner?: UserAuth }): Promise<{ url: string }>;
  fetchIssue(opts: { issueUrl: string; owner?: UserAuth }): Promise<IssueSnapshot>;
}

export class GitProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly host: GitHost,
  ) {
    super(message);
    this.name = "GitProviderError";
  }
}
