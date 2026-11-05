import { Boxes, House, Inbox, Map as MapIcon, MessagesSquare, Play, Repeat, Server, Settings, type LucideIcon } from "lucide-react";

/** The rail's icon for each page. */
export const NAV_ICON: Record<string, LucideIcon> = {
  "/": House,
  "/inbox": Inbox,
  "/runs": Play,
  "/conversations": MessagesSquare,
  "/maps": MapIcon,
  "/loops": Repeat,
  "/environments": Server,
  "/workspaces": Boxes,
  "/admin": Settings,
};

/** How the rail groups the pages a Role can see (navFor decides which). */
export const NAV_GROUPS: Array<{ label: string; paths: string[] }> = [
  { label: "You", paths: ["/", "/inbox"] },
  { label: "Work", paths: ["/runs", "/conversations", "/maps"] },
  { label: "Library", paths: ["/loops", "/environments", "/workspaces"] },
  { label: "Instance", paths: ["/admin"] },
];
