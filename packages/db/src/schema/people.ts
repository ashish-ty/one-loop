import { index, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const gitHostEnum = pgEnum("git_host", ["github", "gitlab", "local"]);
export const roleEnum = pgEnum("role", ["contributor", "builder", "admin"]);

export const members = pgTable(
  "members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    host: gitHostEnum("host").notNull(),
    hostUserId: text("host_user_id").notNull(),
    username: text("username").notNull(),
    displayName: text("display_name").notNull(),
    noreplyEmail: text("noreply_email").notNull(),
    avatarUrl: text("avatar_url"),
    role: roleEnum("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("members_host_user").on(t.host, t.hostUserId)],
);

export const invites = pgTable(
  "invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    host: gitHostEnum("host").notNull(),
    /** Lowercased git-host username. */
    username: text("username").notNull(),
    role: roleEnum("role").notNull(),
    invitedBy: uuid("invited_by").references(() => members.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedMemberId: uuid("accepted_member_id").references(() => members.id),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [index("invites_host_username").on(t.host, t.username)],
);

export const sessions = pgTable(
  "sessions",
  {
    /** sha256 of the cookie token; the token itself is never stored. */
    id: text("id").primaryKey(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    csrfToken: text("csrf_token").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("sessions_member").on(t.memberId)],
);

/** A Member's git-host OAuth tokens, encrypted under the master key. GitLab Runs act with them (ADR 0029). */
export const memberCredentials = pgTable("member_credentials", {
  memberId: uuid("member_id")
    .primaryKey()
    .references(() => members.id, { onDelete: "cascade" }),
  accessTokenEnc: text("access_token_enc").notNull(),
  refreshTokenEnc: text("refresh_token_enc"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
