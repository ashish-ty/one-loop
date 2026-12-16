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

/** One button on a draft's card (ADR 0036): run by the server, or a page to open, or a message to send. */
export interface DraftActionOffer {
  id: string;
  label: string;
  primary?: boolean;
  href?: string;
  send?: string;
}

export interface DraftCard {
  state: "live" | "superseded" | "invalid" | "done";
  actions: DraftActionOffer[];
  errors: string[];
  outcome: { action: string; loopId: string; loopName: string; version: number; home: string } | null;
  savedLoop: { id: string; name: string } | null;
}

export interface ConversationView {
  conversation: ConversationSummary & { workspaceId: string | null; extensionUsed: boolean; costUsd: number; capUsd: number };
  messages: Message[];
  briefs: Array<{ id: string; state: string; requestText: string; decisions: string[]; sharpness?: string; loop?: { name: string } }>;
  /** Draft action cards by message id. */
  cards?: Record<string, DraftCard>;
}
