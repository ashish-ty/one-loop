import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, schema, sql } from "@one-loop/db";
import type { RunnerEvent, TurnEnded, TurnSpec } from "@one-loop/protocol";
import { exportLoopYaml, loopDefinitionSchema, readLoopYaml, validateLoop, type LoopDefinition } from "@one-loop/domain";
import type { AppDeps } from "../context.js";
import { loopResolver } from "../loops/service.js";
import { getSettings } from "../instance/settings.js";
import { QUEUES } from "../jobs.js";
import { redact } from "../redact.js";
import { GrillingCapacityError, grillingOwner, removeGrillingVolumes, startGrillingContainer, stopGrillingContainer } from "./container.js";
import { audit } from "../audit.js";
import { missingCredential } from "../harness/providers.js";
import { briefsView } from "./briefs.js";
import { capOf, sessionBudgetUsd } from "./budget.js";
import { addMeteredCost, nativeBudgetUsd, totalCost } from "../proxy/cost-meter.js";
import { checkWorkspaceDraft, draftRepos, failedBuildLog, sameRepos } from "./workspace-drafts.js";
import { NO_OUTPUT, parseReply, REPLY_FIELDS, retryPrompt, type Reply } from "./replies.js";
import { turnFailure } from "./turn-failure.js";
import { OUTCOME_KIND } from "./draft-outcomes.js";


type ConversationRow = typeof schema.conversations.$inferSelect;
type Member = { id: string; role: string };

export const IDLE_MS = 15 * 60_000;
/** How Claude Code reports its native maxBudgetUsd tripping. */
const NATIVE_BUDGET_ERROR = /maximum budget/i;
const LIVE_RUN_STATES = ["queued", "starting", "running", "paused"] as ("queued" | "starting" | "running" | "paused")[];
export const CONVERSATION_KINDS = ["raise", "loop_builder", "workspace_editor", "ticket"] as const;

export class GrillingError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Grilling sessions (ADR 0015): a read-only Harness in its own container that takes a turn
 * only when the Member writes, replies in one structured kind per turn, and stops at its
 * cost and time cap with one Keep going per session.
 */
export class GrillingService {
  /** Agent text of the turn in flight, in case it ends without submit_output. */
  private readonly chunks = new Map<string, string>();
  private readonly chains = new Map<string, Promise<void>>();
  /** The reply Grilling was asked to send again, by Conversation, while it does. */
  private readonly rejected = new Map<string, Reply>();

  constructor(private readonly deps: AppDeps) {}

  attach(): void {
    this.deps.gateway.onEvent((owner, event) => {
      if (owner.kind === "grilling") void this.serial(owner.id, () => this.onEvent(owner.id, event));
    });
    this.deps.costMeter.on("grilling", (id, usd) => this.serial(id, () => this.applyCosts(id, (costs) => addMeteredCost(costs, usd))));
  }

  async startWorkers(): Promise<void> {
    await this.deps.jobs.work(QUEUES.grillingIdle, async () => {
      await this.stopIdle();
      await this.checkTimeCaps();
    });
    await this.deps.jobs.schedule(QUEUES.grillingIdle, "* * * * *");
    await this.deps.jobs.work(QUEUES.conversationRetention, () => this.applyRetention().then(() => undefined));
    await this.deps.jobs.schedule(QUEUES.conversationRetention, "41 3 * * *");
  }

  private serial(id: string, fn: () => Promise<void>): Promise<void> {
    const next = (this.chains.get(id) ?? Promise.resolve()).then(fn).catch((e: unknown) => console.error(`grilling ${id} failed`, e));
    this.chains.set(id, next);
    return next;
  }

  /** Like serial(), behind any work queued for this session, but a failure reaches the caller. */
  private async exclusive(id: string, fn: () => Promise<void>): Promise<void> {
    const done = (this.chains.get(id) ?? Promise.resolve()).then(fn);
    this.chains.set(id, done.catch(() => undefined));
    await done;
  }

  private async load(id: string): Promise<ConversationRow | null> {
    const [c] = await this.deps.db.select().from(schema.conversations).where(eq(schema.conversations.id, id));
    return c ?? null;
  }

  private async mine(id: string, member: Member): Promise<ConversationRow> {
    const c = await this.load(id);
    if (!c || c.memberId !== member.id) throw new GrillingError(404, "not_found", "No such Conversation.");
    return c;
  }

  private async note(id: string, role: "member" | "grilling" | "system", kind: string, text: string, data: Record<string, unknown> | null = null): Promise<void> {
    await this.deps.db.insert(schema.conversationMessages).values({ conversationId: id, role, kind, text, data });
  }

  async create(member: Member, input: { kind?: (typeof CONVERSATION_KINDS)[number]; title?: string; pinnedLoopId?: string | null; workspaceId?: string | null }): Promise<ConversationRow> {
    const s = await getSettings(this.deps.db);
    let harness = s.grillingHarness;
    if (input.pinnedLoopId) {
      // A Loop may override the Grilling Harness.
      const [v] = await this.deps.db
        .select({ definition: schema.loopVersions.definition })
        .from(schema.loops)
        .innerJoin(schema.loopVersions, and(eq(schema.loopVersions.loopId, schema.loops.id), eq(schema.loopVersions.version, schema.loops.latestVersion)))
        .where(eq(schema.loops.id, input.pinnedLoopId));
      const grilling = (v?.definition as { grilling?: { harness?: string } } | undefined)?.grilling;
      if (grilling?.harness) harness = grilling.harness;
    }
    const [c] = await this.deps.db
      .insert(schema.conversations)
      .values({ memberId: member.id, kind: input.kind ?? "raise", title: input.title ?? "New conversation", pinnedLoopId: input.pinnedLoopId ?? null, workspaceId: input.workspaceId ?? null, harness, model: s.grillingModel, stage: "questions" })
      .returning();
    // A pinned Loop with Grilling off never starts a session: straight to Review.
    if (c!.pinnedLoopId && (await this.loopOf(c!.pinnedLoopId))?.def.grilling === "off") {
      await this.ensureBrief(c!, c!.pinnedLoopId);
      return (await this.setStage(c!.id, "review"))!;
    }
    return c!;
  }

  private async loopOf(loopId: string) {
    const [row] = await this.deps.db
      .select({ loop: schema.loops, version: schema.loopVersions })
      .from(schema.loops)
      .innerJoin(schema.loopVersions, and(eq(schema.loopVersions.loopId, schema.loops.id), eq(schema.loopVersions.version, schema.loops.latestVersion)))
      .where(eq(schema.loops.id, loopId));
    return row ? { ...row, def: row.version.definition as { grilling?: string; inputs?: Array<{ name: string }> } } : null;
  }

  private async setStage(id: string, stage: string): Promise<ConversationRow | null> {
    const [c] = await this.deps.db.update(schema.conversations).set({ stage, lastActivityAt: new Date() }).where(eq(schema.conversations.id, id)).returning();
    return c ?? null;
  }

  /** The Conversation's pending Brief on this Loop, made from the Member's first message if there's none yet. */
  private async ensureBrief(c: ConversationRow, loopId: string): Promise<void> {
    const loop = await this.loopOf(loopId);
    if (!loop) throw new GrillingError(404, "loop_not_found", "No such Loop.");
    const [pending] = await this.deps.db.select().from(schema.briefs).where(and(eq(schema.briefs.conversationId, c.id), eq(schema.briefs.state, "pending")));
    if (pending) {
      if (pending.loopVersionId !== loop.version.id) await this.deps.db.update(schema.briefs).set({ loopVersionId: loop.version.id }).where(eq(schema.briefs.id, pending.id));
      return;
    }
    const [first] = await this.deps.db
      .select({ text: schema.conversationMessages.text })
      .from(schema.conversationMessages)
      .where(and(eq(schema.conversationMessages.conversationId, c.id), eq(schema.conversationMessages.role, "member")))
      .orderBy(asc(schema.conversationMessages.at))
      .limit(1);
    const requestText = first?.text ?? "";
    await this.deps.db.insert(schema.briefs).values({ conversationId: c.id, loopVersionId: loop.version.id, workspaceId: c.workspaceId, requestText, inputs: { request: requestText }, decisions: [], createdBy: c.memberId, state: "pending" });
  }

  /** Skip to review, or Go to review at the cap: the Brief so far, on the pinned or chosen Loop. */
  async toReview(id: string, member: Member): Promise<void> {
    const c = await this.mine(id, member);
    if (c.status === "thinking") throw new GrillingError(409, "busy", "Wait for Grilling's answer first.");
    const [pending] = await this.deps.db.select().from(schema.briefs).where(and(eq(schema.briefs.conversationId, id), eq(schema.briefs.state, "pending")));
    if (!pending && !c.pinnedLoopId) throw new GrillingError(409, "no_loop", "Grilling hasn't chosen a Loop yet. Answer its question, or pick a Loop.");
    if (!pending) await this.ensureBrief(c, c.pinnedLoopId!);
    await this.setStage(id, "review");
  }

  /** Not a Map, keep grilling: back to Questions; the proposal stays in the transcript. */
  async keepGrilling(id: string, member: Member): Promise<void> {
    const c = await this.mine(id, member);
    if (c.stage !== "proposed_map") throw new GrillingError(409, "no_proposal", "There's no Map proposal to turn down.");
    await this.setStage(id, "questions");
  }

  /** No Loop fits and the Member chose Draft a Loop for this: Grilling drafts one in the New Loop stage. */
  async draftLoop(id: string, member: Member, guidance?: string): Promise<void> {
    const c = await this.mine(id, member);
    if (c.pinnedLoopId) throw new GrillingError(409, "pinned", "This Conversation's Loop is pinned; Grilling never drafts another.");
    await this.setStage(id, "new_loop");
    await this.send(id, member, guidance?.trim() ? `Draft a Loop for this request. ${guidance.trim()}` : "Draft a Loop for this request.");
  }

  /** A Loop saved from this Conversation becomes its Loop: the Brief moves to the saved version. */
  async pinLoop(id: string, member: Member, loopId: string): Promise<void> {
    const c = await this.mine(id, member);
    await this.deps.db.update(schema.conversations).set({ pinnedLoopId: loopId }).where(eq(schema.conversations.id, id));
    await this.ensureBrief({ ...c, pinnedLoopId: loopId }, loopId);
    // Grilling then fills the Loop's inputs, unless the Loop turns Grilling off.
    await this.setStage(id, (await this.loopOf(loopId))?.def.grilling === "off" ? "review" : "questions");
  }

  /** No Loop fits, and the Member chose the Do a task Starter Loop. A pinned Loop is never swapped. */
  async useDoATask(id: string, member: Member): Promise<void> {
    const c = await this.mine(id, member);
    if (c.pinnedLoopId) throw new GrillingError(409, "pinned", "This Conversation's Loop is pinned.");
    const [loop] = await this.deps.db.select().from(schema.loops).where(and(eq(schema.loops.home, "starter"), sql`lower(${schema.loops.name}) = 'do a task'`));
    if (!loop) throw new GrillingError(404, "loop_not_found", "The Do a task Starter Loop isn't installed.");
    await this.ensureBrief(c, loop.id);
    await this.setStage(id, "review");
  }

  async get(id: string, member: Member) {
    const c = await this.mine(id, member);
    const messages = await this.deps.db.select().from(schema.conversationMessages).where(eq(schema.conversationMessages.conversationId, id)).orderBy(asc(schema.conversationMessages.at));
    const s = await getSettings(this.deps.db);
    const briefs = await briefsView(this.deps, id);
    return { conversation: { ...c, capUsd: capOf(s.grillingCostCapUsd, c), capMinutes: capOf(s.grillingTimeCapMinutes, c) }, messages, briefs };
  }

  /** The Member's Conversations, newest first; Drafts are those with pending Briefs or unfinished Grilling. */
  async list(member: Member, drafts: boolean) {
    const rows = await this.deps.db.select().from(schema.conversations).where(eq(schema.conversations.memberId, member.id)).orderBy(desc(schema.conversations.lastActivityAt));
    const pending = await this.deps.db
      .select({ conversationId: schema.briefs.conversationId, n: sql<number>`count(*)::int` })
      .from(schema.briefs)
      .where(and(isNotNull(schema.briefs.conversationId), eq(schema.briefs.state, "pending")))
      .groupBy(schema.briefs.conversationId);
    const counts = new Map(pending.map((p) => [p.conversationId, p.n]));
    const out = rows.map((c) => ({ ...c, pendingBriefs: counts.get(c.id) ?? 0, draft: (counts.get(c.id) ?? 0) > 0 || (c.cap !== "ended" && c.stage !== "done") }));
    return drafts ? out.filter((c) => c.draft) : out;
  }

  /** The Member writes; that, and only that, gives Grilling a turn. */
  async send(id: string, member: Member, text: string, opts: { draft?: unknown; attachBuildLog?: boolean } = {}): Promise<void> {
    const c = await this.mine(id, member);
    if (c.kind === "loop_builder" && c.pinnedLoopId && (await this.loopOf(c.pinnedLoopId))?.loop.home === "starter") {
      throw new GrillingError(409, "starter", "Starter Loops are read-only. Copy it to edit, and Grilling can change your copy.");
    }
    if (c.cap === "capped") throw new GrillingError(409, "capped", "Grilling reached its cap. Keep going once, or carry on with the draft.");
    if (c.cap === "ended") throw new GrillingError(409, "ended", "Grilling has ended for this Conversation; its draft is kept.");
    const claimed = await this.deps.db
      .update(schema.conversations)
      .set({ status: "thinking", turnStartedAt: new Date(), lastActivityAt: new Date(), turnSeq: c.turnSeq + 1 })
      .where(and(eq(schema.conversations.id, id), eq(schema.conversations.status, "idle")))
      .returning();
    if (!claimed.length) throw new GrillingError(409, "busy", "Grilling is still answering.");
    const outcomes = await this.outcomesSinceLastMessage(id);
    await this.note(id, "member", "text", text);
    let conv = claimed[0]!;
    // The Workspace editor's draft Repositories are what Grilling reads; a change restarts its container.
    const repos = c.kind === "workspace_editor" ? draftRepos(opts.draft) : null;
    const reposChanged = repos !== null && !sameRepos(repos, c.repos);
    if (reposChanged) [conv] = await this.deps.db.update(schema.conversations).set({ repos }).where(eq(schema.conversations.id, id)).returning() as [ConversationRow];
    const buildLog = opts.attachBuildLog && c.workspaceId ? await failedBuildLog(this.deps, c.workspaceId) : null;
    void this.serial(id, () => this.turn(conv, text, { draft: opts.draft, reposChanged, buildLog, outcomes }));
  }

  /** Draft actions the Member took since they last wrote, which Grilling hears about with their next words. */
  private async outcomesSinceLastMessage(id: string): Promise<string | null> {
    const rows = await this.deps.db.select({ role: schema.conversationMessages.role, kind: schema.conversationMessages.kind, text: schema.conversationMessages.text }).from(schema.conversationMessages).where(eq(schema.conversationMessages.conversationId, id)).orderBy(asc(schema.conversationMessages.at));
    const since = rows.slice(rows.findLastIndex((m) => m.role === "member") + 1).filter((m) => m.kind === OUTCOME_KIND);
    return since.length ? `# What the Member did since\n${since.map((m) => `- ${m.text}`).join("\n")}` : null;
  }

  /** The editor's draft as Grilling should see it: a Loop as YAML when it parses, else JSON. */
  private draftSection(kind: string, draft: unknown): string {
    if (kind === "workspace_editor") return `# The Workspace draft now\n\`\`\`json\n${JSON.stringify(draft, null, 2)}\n\`\`\``;
    const parsed = loopDefinitionSchema.safeParse(draft);
    return `# The Loop draft now\n\`\`\`yaml\n${parsed.success ? exportLoopYaml(parsed.data) : JSON.stringify(draft, null, 2)}\`\`\``;
  }

  /** A Loop draft from Grilling, checked with the same validation as saving. */
  private async checkDraft(data: Record<string, unknown>): Promise<Record<string, unknown>> {
    const yaml = String(data.yaml ?? "");
    let definition: LoopDefinition | null = null;
    try {
      definition = readLoopYaml(yaml);
    } catch (error) {
      return { yaml, definition: null, errors: [`The draft isn't a valid Loop: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`] };
    }
    const { errors, warnings } = validateLoop(definition, await loopResolver(this.deps.db));
    return { yaml, definition, errors, warnings };
  }

  private async turn(conv: ConversationRow, text: string, extra: { draft?: unknown; reposChanged?: boolean; buildLog?: string | null; outcomes?: string | null } = {}): Promise<void> {
    const { draft, reposChanged, buildLog, outcomes } = extra;
    try {
      if (reposChanged && conv.containerId) {
        await stopGrillingContainer(this.deps, conv.id);
        // Stopping marks it idle; this turn is still under way.
        await this.deps.db.update(schema.conversations).set({ status: "thinking", turnStartedAt: new Date() }).where(eq(schema.conversations.id, conv.id));
        conv = { ...conv, containerId: null };
      }
      const missing = await missingCredential(this.deps, conv.harness, conv.model);
      if (missing) throw new Error(missing);
      const fresh = !conv.containerId;
      if (fresh) await startGrillingContainer(this.deps, conv);
      const s = await getSettings(this.deps.db);
      // A new session gets its bearings after the Member's words: where it is, the catalog, the chat so far.
      const said = [text, draft === undefined ? "" : this.draftSection(conv.kind, draft), buildLog ?? "", outcomes ?? ""].filter(Boolean).join("\n\n");
      const prompt = conv.sessionId ? said : `# The Member\n${said}\n\n${await this.context(conv)}`;
      const turn: TurnSpec = {
        turnId: `${conv.id}.${conv.turnSeq}`,
        sessionKey: "grilling",
        resumeSessionId: conv.sessionId,
        harness: conv.harness,
        model: conv.model,
        cwd: "/workspace",
        text: prompt,
        outputFields: REPLY_FIELDS,
        gated: [],
        askMember: false,
        tools: { allow: [], deny: [], readOnly: true },
        webAccess: s.webToolsEnabled,
        maxBudgetUsd: nativeBudgetUsd(conv.model, sessionBudgetUsd(s.grillingCostCapUsd, conv)),
      };
      this.chunks.set(conv.id, "");
      await this.deps.gateway.control(grillingOwner(conv.id), { op: "prompt", turn: turn as Record<string, unknown> });
    } catch (error) {
      const message = error instanceof GrillingCapacityError ? error.message : `Grilling couldn't start: ${error instanceof Error ? error.message : String(error)}`;
      await this.note(conv.id, "system", "error", message);
      await this.deps.db.update(schema.conversations).set({ status: "idle", turnStartedAt: null }).where(eq(schema.conversations.id, conv.id));
      if (!(error instanceof GrillingCapacityError)) await stopGrillingContainer(this.deps, conv.id).catch(() => undefined);
    }
  }

  /** What a new session starts from: where it is, the catalog and Workspaces, and the chat so far. */
  private async context(conv: ConversationRow): Promise<string> {
    const loops = await this.deps.db
      .select({ name: schema.loops.name, home: schema.loops.home, ownerId: schema.loops.ownerId, hidden: schema.loops.hidden })
      .from(schema.loops)
      .orderBy(asc(schema.loops.name));
    const visible = loops.filter((l) => (l.home === "personal" ? l.ownerId === conv.memberId : !l.hidden)).map((l) => `- ${l.name}${l.home === "personal" ? " (personal)" : ""}`);
    const workspaces = await this.deps.db.select({ id: schema.workspaces.id, name: schema.workspaces.name }).from(schema.workspaces).orderBy(asc(schema.workspaces.name));
    const chosen = workspaces.find((w) => w.id === conv.workspaceId);
    const pinned = conv.pinnedLoopId ? await this.loopOf(conv.pinnedLoopId) : null;
    const history = await this.deps.db.select().from(schema.conversationMessages).where(eq(schema.conversationMessages.conversationId, conv.id)).orderBy(asc(schema.conversationMessages.at));
    const recap = history.slice(0, -1).slice(-30).map((m) => `${m.role}: ${m.text}`).join("\n");
    const ticket = conv.kind === "ticket" ? await this.deps.maps.ticketFor({ conversationId: conv.id }) : null;
    return [
      `# one-loop Grilling (${conv.kind.replace(/_/g, " ")})`,
      `Loops you can raise:\n${visible.join("\n") || "- (none yet)"}`,
      `Workspaces:\n${workspaces.map((w) => `- ${w.name}`).join("\n") || "- (none yet)"}`,
      chosen ? `This Conversation's Workspace is ${chosen.name}; its repos are read-only under /workspace.` : "No Workspace is chosen yet.",
      ticket ? `# Your Ticket: #${ticket.number}\n${ticket.question}\n\n${await this.deps.maps.briefing(ticket.mapId)}` : "",
      pinned ? `The Loop is pinned to ${pinned.loop.name}: every Brief uses it. Its inputs: ${(pinned.def.inputs ?? []).map((i) => i.name).join(", ") || "none"}.` : "",
      recap ? `# The Conversation so far\n${recap}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  private async onEvent(id: string, event: RunnerEvent): Promise<void> {
    const p = (event.payload ?? {}) as { sessionId?: string; update?: { content?: { type?: string; text?: string }; cost?: { amount: number } } };
    if (event.kind === "agent_message_chunk" && p.update?.content?.type === "text") {
      this.chunks.set(id, (this.chunks.get(id) ?? "") + (p.update.content.text ?? ""));
      return;
    }
    if (event.kind === "turn_started" && p.sessionId) {
      await this.deps.db.update(schema.conversations).set({ sessionId: p.sessionId }).where(eq(schema.conversations.id, id));
      return;
    }
    if (event.kind === "usage_update" && p.update?.cost) {
      // Each Harness session reports its own cumulative cost.
      const key = p.sessionId ?? "session";
      const amount = p.update.cost.amount;
      return this.applyCosts(id, (costs) => ({ ...costs, [key]: Math.max(amount, costs[key] ?? 0) }));
    }
    if (event.kind === "turn_ended") return this.onTurnEnded(id, event.payload as TurnEnded);
  }

  /** Records a cost change and cancels the turn once it reaches the cap. */
  private async applyCosts(id: string, change: (costs: Record<string, number>) => Record<string, number>): Promise<void> {
    const c = await this.load(id);
    if (!c) return;
    const sessionCosts = change(c.sessionCosts);
    const costUsd = totalCost(sessionCosts);
    await this.deps.db.update(schema.conversations).set({ sessionCosts, costUsd }).where(eq(schema.conversations.id, id));
    const s = await getSettings(this.deps.db);
    if (costUsd >= capOf(s.grillingCostCapUsd, c) && c.status === "thinking") {
      await this.deps.gateway.control(grillingOwner(id), { op: "cancel", reason: "Grilling reached its cost cap" }).catch(() => undefined);
    }
  }

  private async onTurnEnded(id: string, t: TurnEnded): Promise<void> {
    const c = await this.load(id);
    if (!c || c.status !== "thinking") return;
    const now = new Date();
    const turnMs = c.turnMs + (c.turnStartedAt ? now.getTime() - c.turnStartedAt.getTime() : 0);
    const secrets = c.workspaceId ? (await this.deps.secrets.revealAll("run_secret", c.workspaceId)).map((x) => x.value) : [];
    const fallback = this.chunks.get(id) ?? "";
    this.chunks.delete(id);
    const s = await getSettings(this.deps.db);
    const over = c.costUsd >= capOf(s.grillingCostCapUsd, c) || turnMs >= capOf(s.grillingTimeCapMinutes, c) * 60_000;
    // A reply sent again after it was rejected; if that one fails too, the Member sees the first.
    const rejected = this.rejected.get(id);
    this.rejected.delete(id);
    if (t.stopReason !== "cancelled" && !t.error) {
      const parsed = parseReply(t.output, fallback);
      if (parsed.problem && !rejected && !over) return this.askAgain(c, turnMs, parsed);
      const reply = parsed.problem && rejected ? rejected : parsed;
      const data = reply.kind === "loop_draft" && reply.data ? await this.checkDraft(reply.data) : reply.kind === "workspace_draft" && reply.data ? await checkWorkspaceDraft(this.deps, reply.data) : reply.data;
      await this.note(id, "grilling", reply.kind, redact(reply.text, secrets), data ? (JSON.parse(redact(JSON.stringify(data), secrets)) as Record<string, unknown>) : null);
      if (reply.problem === NO_OUTPUT) await this.note(id, "system", "error", "Grilling answered without its structured reply, so nothing in it (such as a draft) was kept. Ask again, or switch Grilling to a stronger model.");
      else if (reply.problem) await this.note(id, "system", "error", `Grilling's reply was malformed (${reply.problem}); showing its text.`);
      const brief = reply.kind === "brief_update" ? reply.data : reply.kind === "question" && c.kind === "raise" ? (reply.data?.brief as Record<string, unknown> | undefined) : null;
      if (brief) await this.upsertBrief(c, brief);
      // A Map proposal replaces Review in the wizard.
      if (reply.kind === "map_proposal" && reply.data && c.kind === "raise") await this.setStage(id, "proposed_map");
    }
    // The Harness's own budget backstop tripping is the cap, which the cap note below explains.
    if (t.error && !(over && NATIVE_BUDGET_ERROR.test(t.error))) await this.note(id, "system", "error", redact(turnFailure(t.error, fallback), secrets));
    const cap = over ? (c.extensionUsed ? "ended" : "capped") : c.cap;
    await this.deps.db.update(schema.conversations).set({ status: "idle", turnStartedAt: null, turnMs, cap, lastActivityAt: now }).where(eq(schema.conversations.id, id));
    if (over) await this.note(id, "system", "cap", cap === "ended" ? "Grilling reached its cap a second time and has ended. The draft is kept." : "Grilling reached its cost or time cap. Keep going once, or carry on with the draft.");
  }

  /** A rejected reply goes back to Grilling once, in the same session and turn, saying what was wrong. */
  private async askAgain(c: ConversationRow, turnMs: number, rejected: Reply): Promise<void> {
    this.rejected.set(c.id, rejected);
    const [conv] = await this.deps.db
      .update(schema.conversations)
      .set({ turnMs, turnStartedAt: new Date(), turnSeq: c.turnSeq + 1 })
      .where(eq(schema.conversations.id, c.id))
      .returning();
    await this.turn(conv!, retryPrompt(rejected.problem ?? "it didn't match its kind"));
  }

  /** A Brief update fills the Conversation's pending Brief: on the pinned Loop always, else the one Grilling names. */
  private async upsertBrief(c: ConversationRow, data: Record<string, unknown>): Promise<void> {
    const name = typeof data.loop === "string" ? data.loop : null;
    const [loop] = c.pinnedLoopId
      ? await this.deps.db.select().from(schema.loops).where(eq(schema.loops.id, c.pinnedLoopId))
      : name
        ? await this.deps.db.select().from(schema.loops).where(sql`lower(${schema.loops.name}) = lower(${name})`)
        : [];
    if (!loop || loop.latestVersion === 0 || (loop.home === "personal" && loop.ownerId !== c.memberId)) return;
    const [version] = await this.deps.db.select().from(schema.loopVersions).where(and(eq(schema.loopVersions.loopId, loop.id), eq(schema.loopVersions.version, loop.latestVersion)));
    // A Map's Briefs list the Tickets their decisions came from.
    const mapPart = c.mapId ? { mapId: c.mapId, ...(Array.isArray(data.tickets) ? { ticketIds: await this.ticketIds(c.mapId, data.tickets as number[]) } : {}) } : {};
    const values = {
      ...mapPart,
      loopVersionId: version!.id,
      workspaceId: c.workspaceId,
      requestText: String(data.requestText),
      inputs: { request: String(data.requestText), ...((data.inputs as Record<string, unknown>) ?? {}) },
      decisions: (data.decisions as string[]) ?? [],
      sharpness: String(data.sharpness ?? "sharp"),
    };
    // Grilling may split one request into several Briefs: `index` picks which pending Brief, a new one past the end.
    const pendingAll = await this.deps.db.select().from(schema.briefs).where(and(eq(schema.briefs.conversationId, c.id), eq(schema.briefs.state, "pending"))).orderBy(asc(schema.briefs.createdAt));
    const index = typeof data.index === "number" ? data.index : null;
    const pending = index !== null ? pendingAll[index] : pendingAll.find((b) => b.loopVersionId === version!.id);
    if (pending) await this.deps.db.update(schema.briefs).set(values).where(eq(schema.briefs.id, pending.id));
    else await this.deps.db.insert(schema.briefs).values({ ...values, conversationId: c.id, createdBy: c.memberId, state: "pending" });
    // Each Brief follows its Loop's Grilling: off goes straight to Review.
    if ((version!.definition as { grilling?: string }).grilling === "off") await this.setStage(c.id, "review");
  }

  private async ticketIds(mapId: string, numbers: number[]): Promise<string[]> {
    const rows = await this.deps.db.select({ id: schema.tickets.id, number: schema.tickets.number }).from(schema.tickets).where(eq(schema.tickets.mapId, mapId));
    return numbers.flatMap((n) => rows.filter((r) => r.number === n).map((r) => r.id));
  }

  /** Keep going: once per session, the cap allows as much again. */
  async keepGoing(id: string, member: Member): Promise<void> {
    const c = await this.mine(id, member);
    if (c.cap !== "capped" || c.extensionUsed) throw new GrillingError(409, "no_extension", c.extensionUsed ? "Keep going is used: it's allowed once per session." : "Grilling isn't at its cap.");
    // A live session keeps the native budget it started with; restarting it resumes the same session under the new cap.
    await this.exclusive(id, async () => {
      await stopGrillingContainer(this.deps, id);
      await this.deps.db.update(schema.conversations).set({ cap: "none", extensionUsed: true }).where(eq(schema.conversations.id, id));
      await this.note(id, "system", "text", "Keep going: the cap now allows as much again, once.");
    });
  }

  /** The owner renames a Conversation; the title is only a label, so Grilling carries on as it was. */
  async rename(id: string, member: Member, title: string): Promise<void> {
    await this.mine(id, member);
    await this.deps.db.update(schema.conversations).set({ title }).where(eq(schema.conversations.id, id));
  }

  /** Choosing a Workspace restarts the session with its repos and Run secrets. */
  async setWorkspace(id: string, member: Member, workspaceId: string | null): Promise<void> {
    const c = await this.mine(id, member);
    if (c.status === "thinking") throw new GrillingError(409, "busy", "Wait for Grilling's answer before changing the Workspace.");
    if (c.workspaceId === workspaceId) return;
    if (workspaceId) {
      const [ws] = await this.deps.db.select({ id: schema.workspaces.id, name: schema.workspaces.name }).from(schema.workspaces).where(eq(schema.workspaces.id, workspaceId));
      if (!ws) throw new GrillingError(404, "workspace_not_found", "No such Workspace.");
    }
    await this.serial(id, async () => {
      await stopGrillingContainer(this.deps, id);
      await this.deps.db.update(schema.conversations).set({ workspaceId, sessionId: null }).where(eq(schema.conversations.id, id));
      // Pending Briefs without a Workspace take the one the Conversation chose; a Brief's own choice stays.
      if (workspaceId) await this.deps.db.update(schema.briefs).set({ workspaceId }).where(and(eq(schema.briefs.conversationId, id), eq(schema.briefs.state, "pending"), isNull(schema.briefs.workspaceId)));
      await this.note(id, "system", "text", workspaceId ? "Workspace chosen: Grilling restarts with its repos and Run secrets." : "Workspace cleared: Grilling restarts.");
    });
  }

  async stopIdle(now = new Date()): Promise<number> {
    const idle = await this.deps.db
      .select({ id: schema.conversations.id })
      .from(schema.conversations)
      .where(and(isNotNull(schema.conversations.containerId), eq(schema.conversations.status, "idle"), lt(schema.conversations.lastActivityAt, new Date(now.getTime() - IDLE_MS))));
    for (const { id } of idle) await this.serial(id, () => stopGrillingContainer(this.deps, id));
    return idle.length;
  }

  /** A turn still going past the time cap is cancelled; its end records the cap. */
  async checkTimeCaps(now = new Date()): Promise<number> {
    const s = await getSettings(this.deps.db);
    const thinking = await this.deps.db.select().from(schema.conversations).where(eq(schema.conversations.status, "thinking"));
    let cancelled = 0;
    for (const c of thinking) {
      const used = c.turnMs + (c.turnStartedAt ? now.getTime() - c.turnStartedAt.getTime() : 0);
      if (used < capOf(s.grillingTimeCapMinutes, c) * 60_000) continue;
      await this.deps.gateway.control(grillingOwner(c.id), { op: "cancel", reason: "Grilling reached its time cap" }).catch(() => undefined);
      cancelled++;
    }
    return cancelled;
  }

  /** Deletes the oldest idle Conversations past either limit, never one with an open Run (or Map). */
  async applyRetention(now = new Date()): Promise<string[]> {
    const s = await getSettings(this.deps.db);
    const all = await this.deps.db.select().from(schema.conversations).orderBy(desc(schema.conversations.lastActivityAt));
    const open = await this.deps.db
      .select({ conversationId: schema.runs.conversationId })
      .from(schema.runs)
      .where(and(isNotNull(schema.runs.conversationId), inArray(schema.runs.state, LIVE_RUN_STATES)));
    const protectedIds = new Set(open.map((r) => r.conversationId));
    const cutoff = now.getTime() - s.conversationIdleDays * 86_400_000;
    const doomed: string[] = [];
    const byMember = new Map<string, ConversationRow[]>();
    for (const c of all) byMember.set(c.memberId, [...(byMember.get(c.memberId) ?? []), c]);
    for (const list of byMember.values()) {
      list.forEach((c, i) => {
        const deletable = c.status === "idle" && !c.containerId && !protectedIds.has(c.id) && !c.mapId;
        if (deletable && (i >= s.conversationsPerMember || c.lastActivityAt.getTime() < cutoff)) doomed.push(c.id);
      });
    }
    for (const id of doomed) await this.purge(id);
    return doomed;
  }

  /** The owner deletes a Conversation, stopping Grilling first if it's mid-turn. A Map's or a live Run's stays. */
  async remove(id: string, member: Member): Promise<void> {
    const c = await this.mine(id, member);
    if (c.mapId) throw new GrillingError(409, "charts_map", "This Conversation charts a Map; it stays while the Map does.");
    const [live] = await this.deps.db
      .select({ id: schema.runs.id })
      .from(schema.runs)
      .where(and(eq(schema.runs.conversationId, id), inArray(schema.runs.state, LIVE_RUN_STATES)));
    if (live) throw new GrillingError(409, "run_live", "A Run raised from this Conversation is still going; cancel it or let it finish first.");
    // Behind any work queued for this session, like serial(), but a failure reaches the caller.
    const done = (this.chains.get(id) ?? Promise.resolve()).then(async () => {
      if (c.status === "thinking") await this.deps.gateway.control(grillingOwner(id), { op: "cancel", reason: "the Conversation was deleted" }).catch(() => undefined);
      await stopGrillingContainer(this.deps, id);
      this.chunks.delete(id);
      await this.purge(id);
      await audit(this.deps.db, { actorId: member.id, action: "conversation.deleted", recordType: "conversation", recordId: id, details: { title: c.title } });
    });
    this.chains.set(id, done.catch(() => undefined));
    await done;
    this.chains.delete(id);
  }

  /** Briefs live on their Runs; pending ones go with the Conversation, as do its Grilling volumes. */
  private async purge(id: string): Promise<void> {
    await this.deps.db.transaction(async (tx) => {
      await tx.delete(schema.briefs).where(and(eq(schema.briefs.conversationId, id), eq(schema.briefs.state, "pending")));
      await tx.update(schema.briefs).set({ conversationId: null }).where(eq(schema.briefs.conversationId, id));
      await tx.update(schema.runs).set({ conversationId: null }).where(eq(schema.runs.conversationId, id));
      await tx.delete(schema.conversations).where(eq(schema.conversations.id, id));
    });
    await removeGrillingVolumes(this.deps, id);
  }
}

