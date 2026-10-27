import { roleAtLeast, type Role } from "@one-loop/domain";

export interface NavItem {
  to: string;
  label: string;
  minRole: Role;
  /** Which count the item shows: a red badge for Needs-you, or a quiet count. */
  count?: "needsYou" | "runs" | "conversations" | "maps";
}

export const NAV: NavItem[] = [
  { to: "/", label: "My work", minRole: "contributor" },
  { to: "/inbox", label: "Inbox", minRole: "contributor", count: "needsYou" },
  { to: "/runs", label: "Runs", minRole: "contributor", count: "runs" },
  { to: "/conversations", label: "Conversations", minRole: "contributor", count: "conversations" },
  { to: "/maps", label: "Maps", minRole: "contributor", count: "maps" },
  { to: "/loops", label: "Loops", minRole: "contributor" },
  { to: "/environments", label: "Environments", minRole: "contributor" },
  { to: "/workspaces", label: "Workspaces", minRole: "builder" },
  { to: "/admin", label: "Admin", minRole: "admin" },
];

/** The rail hides what a Role can't use; the API enforces it. */
export function navFor(role: Role): NavItem[] {
  return NAV.filter((item) => roleAtLeast(role, item.minRole));
}
