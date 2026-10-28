import { describe, expect, it } from "vitest";
import { missingForRaise } from "./types.js";

const loop = { id: "l", name: "L", home: "catalog", version: 1, grilling: "required", inputs: [{ name: "request", type: "string", required: true }, { name: "tone", type: "string", required: true }, { name: "base", type: "branch", required: true, default: "@default" }, { name: "note", type: "string", required: false }] };

describe("missingForRaise", () => {
  it("names what's missing: the request, a Workspace and required inputs without defaults", () => {
    expect(missingForRaise({ requestText: " ", workspaceId: null, inputs: {}, loop })).toEqual(["request", "Workspace", "tone"]);
  });

  it("is empty once they're filled, whatever Grilling's sharpness", () => {
    expect(missingForRaise({ requestText: "Do it", workspaceId: "w", inputs: { tone: "dry" }, loop })).toEqual([]);
  });
});
