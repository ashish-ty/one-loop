import { can, type Action, type Role } from "@one-loop/domain";

/** Every API route declares one: who may call it. The UI only hides; this enforces. */
export type Access = "public" | "member" | Action;

export interface CurrentMember {
  id: string;
  role: Role;
  username: string;
}

export type AccessResult = "ok" | "unauthenticated" | "forbidden";

export function checkAccess(access: Access, member: CurrentMember | null): AccessResult {
  if (access === "public") return "ok";
  if (!member) return "unauthenticated";
  if (access === "member") return "ok";
  return can(member.role, access) ? "ok" : "forbidden";
}
