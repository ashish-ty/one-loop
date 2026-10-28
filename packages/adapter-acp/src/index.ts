export * from "./types.js";
export * from "./tools-rule.js";
export * from "./profiles.js";
export { AcpAdapter, type Spawner } from "./acp-adapter.js";
export { OneLoopTools, type ProposalCall, type TurnRecord, type TurnTools } from "./mcp-host.js";

import { registerProfile } from "./profiles.js";
import { claudeCodeProfile } from "./profiles/claude-code.js";
import { opencodeProfile } from "./profiles/opencode.js";

registerProfile(claudeCodeProfile);
registerProfile(opencodeProfile);
export { claudeCodeProfile, opencodeProfile };
export { opencodeConfig, opencodeModel } from "./profiles/opencode.js";
