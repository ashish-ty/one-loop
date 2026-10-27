export const ROLES = ["contributor", "builder", "admin"] as const;
export type Role = (typeof ROLES)[number];

const RANK: Record<Role, number> = { contributor: 0, builder: 1, admin: 2 };

/** Admin ⊃ Builder ⊃ Contributor (ADR 0013). */
export function roleAtLeast(role: Role, lowest: Role): boolean {
  return RANK[role] >= RANK[lowest];
}

/** What each Role may do, as the lowest Role allowed. Answering a Run belongs to its Owner, never a Role. */
const LOWEST_ROLE = {
  "run.raise": "contributor",
  "run.steerOwn": "contributor",
  "run.cancelOwn": "contributor",
  "run.cancelAny": "admin",
  "grilling.use": "contributor",
  "map.start": "contributor",
  "map.claimTicket": "contributor",
  "loop.savePersonal": "contributor",
  "loop.publish": "builder",
  "loop.setGrilling": "builder",
  "loop.importExport": "builder",
  "loop.hideStarter": "admin",
  "catalogRequest.act": "builder",
  "workspace.edit": "builder",
  "workspace.secrets": "builder",
  "workspace.rebuild": "builder",
  "members.manage": "admin",
  "repositories.connect": "admin",
  "environments.define": "admin",
  "environments.manageQueue": "admin",
  "harness.manage": "admin",
  "instance.capacity": "admin",
  "instance.retention": "admin",
  "runs.pauseAll": "admin",
  "audit.read": "admin",
  "status.read": "admin",
} as const satisfies Record<string, Role>;

export type Action = keyof typeof LOWEST_ROLE;
export const ACTIONS = Object.keys(LOWEST_ROLE) as Action[];

export function can(role: Role, action: Action): boolean {
  return roleAtLeast(role, LOWEST_ROLE[action]);
}

export function lowestRoleFor(action: Action): Role {
  return LOWEST_ROLE[action];
}
