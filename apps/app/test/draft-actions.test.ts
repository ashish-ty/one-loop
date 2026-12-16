import { describe, expect, it } from "vitest";
import { draftCards, outcomeText, type CardInput } from "../src/grilling/draft-actions.js";

const CONV = "c0000000-0000-4000-8000-000000000000";
let seq = 0;
const msg = (role: string, kind: string, data: Record<string, unknown> | null = null) => ({ id: `m${++seq}`, role, kind, text: "", data });
const valid = (name = "Cleanup") => msg("grilling", "loop_draft", { yaml: "oneLoop: 1", definition: { name }, errors: [], warnings: [] });
const invalid = () => msg("grilling", "loop_draft", { yaml: "oneLoop: 1", definition: null, errors: ["Step clean has no Proof."] });
const saved = (messageId: string, loopId = "L1", loopName = "Cleanup", version = 1) =>
  msg("system", "draft_action", { messageId, action: "save_personal", loopId, loopName, version, home: "personal" });

const input = (messages: CardInput["messages"], over: Partial<CardInput> = {}): CardInput => ({ conversationId: CONV, kind: "raise", role: "contributor", messages, pinned: null, ...over });
const ids = (card: { actions: Array<{ id: string }> } | undefined) => card?.actions.map((a) => a.id);

describe("Draft action cards", () => {
  it("offer save, and open in builder, on the newest valid Loop draft only", () => {
    const old = valid();
    const latest = valid();
    const cards = draftCards(input([msg("member", "text"), old, msg("member", "text"), latest]));
    expect(cards[old.id]).toMatchObject({ state: "superseded", actions: [] });
    expect(cards[latest.id]).toMatchObject({ state: "live" });
    expect(ids(cards[latest.id])).toEqual(["save_personal", "open_in_builder"]);
    expect(cards[latest.id]!.actions.find((a) => a.id === "open_in_builder")).toMatchObject({ href: `/loops/new?conversation=${CONV}` });
    expect(cards[latest.id]!.actions[0]).toMatchObject({ primary: true, label: "Save as personal Loop" });
  });

  it("offer Publish to catalog only to Builders and Admins", () => {
    const d = valid();
    expect(ids(draftCards(input([d], { role: "builder" }))[d.id])).toEqual(["save_personal", "publish_catalog", "open_in_builder"]);
    expect(ids(draftCards(input([d], { role: "admin" }))[d.id])).toContain("publish_catalog");
  });

  it("keep the older valid draft live when a newer one fails validation, and offer a fix on the bad one", () => {
    const good = valid();
    const bad = invalid();
    const cards = draftCards(input([good, bad]));
    expect(cards[good.id]!.state).toBe("live");
    expect(cards[bad.id]).toMatchObject({ state: "invalid", errors: ["Step clean has no Proof."] });
    expect(cards[bad.id]!.actions).toEqual([expect.objectContaining({ id: "ask_to_fix", send: expect.stringContaining("Step clean has no Proof.") })]);
  });

  it("offer no fix on an invalid draft that a newer one replaced", () => {
    const bad = invalid();
    const later = valid();
    expect(draftCards(input([bad, later]))[bad.id]).toMatchObject({ state: "superseded", actions: [] });
  });

  it("show a saved draft's outcome, and ask Update or Save as new on the next draft", () => {
    const first = valid();
    const note = saved(first.id, "L1", "Cleanup", 1);
    const second = valid();
    const cards = draftCards(input([first, note, second]));
    expect(cards[first.id]).toMatchObject({ state: "done", outcome: { loopId: "L1", loopName: "Cleanup", version: 1 }, actions: [] });
    expect(ids(cards[second.id])).toEqual(["update_saved", "save_personal", "open_in_builder"]);
    expect(cards[second.id]!.actions[0]).toMatchObject({ label: "Update Cleanup", primary: true });
    expect(cards[second.id]!.actions[1]).toMatchObject({ label: "Save as new personal Loop" });
    expect(cards[second.id]!.savedLoop).toEqual({ id: "L1", name: "Cleanup" });
  });

  it("have no live card once the newest valid draft is saved", () => {
    const d = valid();
    const cards = draftCards(input([d, saved(d.id)]));
    expect(Object.values(cards).filter((c) => c.state === "live")).toEqual([]);
  });

  it("treat a Loop builder Conversation's pinned Loop as the one to update, never a Starter Loop", () => {
    const d = valid();
    expect(ids(draftCards(input([d], { kind: "loop_builder", pinned: { id: "P", name: "Mine", home: "personal" } }))[d.id])).toContain("update_saved");
    expect(ids(draftCards(input([d], { kind: "loop_builder", pinned: { id: "S", name: "Develop", home: "starter" } }))[d.id])).not.toContain("update_saved");
    // A Raise Conversation's pinned Loop is the one its Brief uses, not one it saved.
    expect(ids(draftCards(input([d], { kind: "raise", pinned: { id: "P", name: "Mine", home: "personal" } }))[d.id])).not.toContain("update_saved");
  });

  it("leave messages of kinds with no Draft actions alone", () => {
    const brief = msg("grilling", "brief_update", { requestText: "x" });
    expect(draftCards(input([brief]))[brief.id]).toBeUndefined();
  });

  it("word an outcome for the transcript", () => {
    expect(outcomeText({ action: "save_personal", loopId: "L", loopName: "Cleanup", version: 1, home: "personal" })).toBe("Saved Loop Cleanup v1 as a personal Loop.");
    expect(outcomeText({ action: "publish_catalog", loopId: "L", loopName: "Cleanup", version: 1, home: "catalog" })).toBe("Published Loop Cleanup v1 to the Catalog.");
    expect(outcomeText({ action: "update_saved", loopId: "L", loopName: "Cleanup", version: 3, home: "personal" })).toBe("Updated Loop Cleanup to v3.");
  });
});
