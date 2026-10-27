#!/usr/bin/env node
import { startFakeGitHost } from "./index.js";

const port = Number(process.env.PORT ?? 9418);
const host = await startFakeGitHost({ port, host: process.env.HOST ?? "0.0.0.0", publicUrl: process.env.PUBLIC_URL });
console.log(`fake git host on ${host.url}`);
process.on("SIGTERM", () => void host.stop().then(() => process.exit(0)));
