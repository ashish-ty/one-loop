#!/usr/bin/env node
import { startFakeModel } from "./index.js";

const m = await startFakeModel({ port: Number(process.env.PORT ?? 9420), host: process.env.HOST ?? "0.0.0.0" });
console.log(`fake model on ${m.url}`);
