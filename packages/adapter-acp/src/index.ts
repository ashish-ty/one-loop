export * from "./types.js";
export * from "./tools-rule.js";
export * from "./profiles.js";
export { AcpAdapter, type Spawner } from "./acp-adapter.js";
export { OneLoopTools, type ProposalCall, type TurnRecord, type TurnTools } from "./mcp-host.js";

import { registerProfile } from "./profiles.js";
import { claudeCodeProfile } from "./profiles/claude-code.js";
import { opencodeProfile } from "./profiles/opencode.js";
import { piProfile } from "./profiles/pi.js";

registerProfile(claudeCodeProfile);
registerProfile(opencodeProfile);
registerProfile(piProfile);
export { claudeCodeProfile, opencodeProfile, piProfile };
export { opencodeConfig, opencodeModel } from "./profiles/opencode.js";
export { piConfig, piPermissionCall, PI_GATE, PI_WRAPPER } from "./profiles/pi.js";
