export interface ConversationSummary {
  id: string;
  kind: string;
  title: string;
  status: "idle" | "starting" | "thinking";
  cap: "none" | "capped" | "ended";
  lastActivityAt: string;
  pendingBriefs: number;
  draft: boolean;
}

export interface Message {
  id: string;
  role: "member" | "grilling" | "system";
  kind: string;
  text: string;
  data: Record<string, unknown> | null;
  at: string;
}

export interface ConversationView {
  conversation: ConversationSummary & { workspaceId: string | null; extensionUsed: boolean; costUsd: number; capUsd: number };
  messages: Message[];
  briefs: Array<{ id: string; state: string; requestText: string; decisions: string[]; sharpness?: string; loop?: { name: string } }>;
}
