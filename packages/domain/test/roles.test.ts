import { describe, expect, it } from "vitest";
import { ACTIONS, can, lowestRoleFor, roleAtLeast, type Action, type Role } from "../src/roles.js";

// The matrix from docs/spec/security.md#roles. Every action is listed with the lowest Role that may do it.
const expected: Record<Action, Role> = {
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
};

const roles: Role[] = ["contributor", "builder", "admin"];

describe("Role matrix", () => {
  it("covers every action", () => {
    expect([...ACTIONS].sort()).toEqual(Object.keys(expected).sort());
  });

  it.each(Object.entries(expected) as Array<[Action, Role]>)("%s needs at least %s", (action, lowest) => {
    for (const role of roles) {
      expect(can(role, action)).toBe(roleAtLeast(role, lowest));
      expect(lowestRoleFor(action)).toBe(lowest);
    }
  });

  it("orders Roles Admin ⊃ Builder ⊃ Contributor", () => {
    expect(roleAtLeast("admin", "builder")).toBe(true);
    expect(roleAtLeast("builder", "admin")).toBe(false);
    expect(roleAtLeast("contributor", "contributor")).toBe(true);
  });
});
