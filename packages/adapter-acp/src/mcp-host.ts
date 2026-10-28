import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Server as McpServer } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { outputJsonSchema, validateOutput, type GatedAction } from "@one-loop/domain";
import type { McpHttpServer } from "./types.js";

/** What one turn may call: its output schema, its declared Gated actions, ask_member. */
export interface TurnTools {
  outputFields: Record<string, string>;
  gated: GatedAction[];
  askMember: boolean;
}

export interface ProposalCall {
  action: GatedAction["action"];
  args: Record<string, unknown>;
}

export interface TurnRecord {
  output: Record<string, unknown> | null;
  outputError: string | null;
  proposals: ProposalCall[];
  question: { question: string; suggestions: string[] } | null;
}

const PROPOSAL_ARGS: Record<GatedAction["action"], { description: string; schema: Record<string, unknown> }> = {
  push: { description: "Ask one-loop to commit and push the Run's branch after this step's Proof passes.", schema: { type: "object", properties: { message: { type: "string", description: "Commit message" } }, additionalProperties: false } },
  open_change_request: {
    description: "Ask one-loop to open a pull or merge request for the Run's branch after this step's Proof passes.",
    schema: { type: "object", properties: { title: { type: "string" }, body: { type: "string" } }, required: ["title", "body"], additionalProperties: false },
  },
  deploy: { description: "Ask one-loop to deploy the Run's work to this step's Environment after its Proof passes.", schema: { type: "object", properties: { note: { type: "string" } }, additionalProperties: false } },
  post_reply: { description: "Ask one-loop to post a comment on the Run's issue after this step's Proof passes.", schema: { type: "object", properties: { body: { type: "string" } }, required: ["body"], additionalProperties: false } },
  hand_off: { description: "Ask one-loop to raise the follow-on Run this step hands off to, after its Proof passes.", schema: { type: "object", properties: { note: { type: "string" } }, additionalProperties: false } },
};

const text = (t: string, isError = false) => ({ content: [{ type: "text" as const, text: t }], isError });

/**
 * The runner's MCP server: submit_output (typed from the step's schema), one typed
 * Proposal tool per declared Gated action, and ask_member. Calls record and return
 * at once; one-loop acts on them after the turn. Served on loopback behind a secret path.
 */
export class OneLoopTools {
  private server: Server | null = null;
  private readonly secret = randomBytes(18).toString("base64url");
  private tools: TurnTools = { outputFields: {}, gated: [], askMember: false };
  private record: TurnRecord = { output: null, outputError: null, proposals: [], question: null };
  private url = "";
  /** Bumped whenever a turn's tools change; the stdio bridge watches it to tell the Harness. */
  private version = 0;
  private listedVersion = -1;
  private listedWaiters: Array<() => void> = [];

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      if (req.url === `/mcp/${this.secret}/version`) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ version: this.version }));
        return;
      }
      if (!req.url?.startsWith(`/mcp/${this.secret}`)) {
        res.writeHead(404).end();
        return;
      }
      const mcp = this.mcpServer();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => {
        void transport.close();
        void mcp.close();
      });
      void mcp.connect(transport).then(() => transport.handleRequest(req, res));
    });
    await new Promise<void>((r) => this.server!.listen(0, "127.0.0.1", r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/mcp/${this.secret}`;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    this.server.closeAllConnections();
    await new Promise<void>((r) => this.server!.close(() => r()));
    this.server = null;
  }

  get descriptor(): McpHttpServer {
    return { name: "one-loop", url: this.url, headers: {} };
  }

  /** Sets what the next turn may call, and clears what the last one recorded. */
  beginTurn(tools: TurnTools): void {
    if (JSON.stringify(tools) !== JSON.stringify(this.tools)) this.version++;
    this.tools = tools;
    this.record = { output: null, outputError: null, proposals: [], question: null };
  }

  /** Keeps Proposals and the question, and clears only the output, for the one nudge. */
  beginNudge(): void {
    this.record = { ...this.record, output: null, outputError: null };
  }

  /** Resolves once the Harness has listed the current tools (or after the timeout). */
  waitUntilListed(timeoutMs: number): Promise<boolean> {
    if (this.listedVersion === this.version) return Promise.resolve(true);
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), timeoutMs);
      this.listedWaiters.push(() => {
        clearTimeout(t);
        resolve(true);
      });
    });
  }

  get result(): TurnRecord {
    return this.record;
  }

  private mcpServer(): McpServer {
    const s = new McpServer({ name: "one-loop", version: "1" }, { capabilities: { tools: { listChanged: true } } });
    s.setRequestHandler(ListToolsRequestSchema, async () => {
      this.listedVersion = this.version;
      for (const w of this.listedWaiters.splice(0)) w();
      const tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> = [];
      if (Object.keys(this.tools.outputFields).length) {
        tools.push({ name: "submit_output", description: "Submit this step's output. Call it exactly once, at the end of your work, with every required field.", inputSchema: outputJsonSchema(this.tools.outputFields) });
      }
      for (const g of this.tools.gated) {
        const p = PROPOSAL_ARGS[g.action];
        tools.push({ name: `propose_${g.action}`, description: p.description, inputSchema: p.schema });
      }
      if (this.tools.askMember) {
        tools.push({
          name: "ask_member",
          description: "Ask the Member who raised this Run a question you can't answer yourself. Then end your turn: you'll be resumed with the answer.",
          inputSchema: { type: "object", properties: { question: { type: "string" }, suggestions: { type: "array", items: { type: "string" } } }, required: ["question"], additionalProperties: false },
        });
      }
      return { tools };
    });
    s.setRequestHandler(CallToolRequestSchema, async (req) => {
      const args = (req.params.arguments ?? {}) as Record<string, unknown>;
      const name = req.params.name;
      if (name === "submit_output" && Object.keys(this.tools.outputFields).length) {
        const check = validateOutput(this.tools.outputFields, args);
        if (!check.ok) {
          this.record.outputError = check.error;
          return text(`That output doesn't match the step's schema: ${check.error}. Call submit_output again with a valid output.`, true);
        }
        this.record.output = check.value;
        this.record.outputError = null;
        return text("Output recorded.");
      }
      const gated = this.tools.gated.find((g) => `propose_${g.action}` === name);
      if (gated) {
        this.record.proposals.push({ action: gated.action, args });
        return text(`Recorded. one-loop will ${gated.action.replace(/_/g, " ")} after this step's Proof passes${gated.ask ? " and the Owner approves" : ""}. Don't do it yourself.`);
      }
      if (name === "ask_member" && this.tools.askMember) {
        this.record.question = { question: String(args.question ?? ""), suggestions: Array.isArray(args.suggestions) ? args.suggestions.map(String) : [] };
        return text("Your question went to the Member. End your turn now; you'll be resumed with their answer.");
      }
      return text(`No tool named ${name} is available in this step.`, true);
    });
    return s;
  }
}
