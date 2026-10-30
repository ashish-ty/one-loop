import { describe, expect, it } from "vitest";
import { allClosed, blockersOf, canClaim, depths, frontier, mapNodeStyle, type TicketNode } from "../src/map.js";

const t = (id: string, over: Partial<TicketNode> = {}): TicketNode => ({ id, state: "open", claimedBy: null, blockedBy: [], ...over });

describe("frontier", () => {
  it("is the open, unblocked, unclaimed Tickets", () => {
    const tickets = [t("a"), t("b", { blockedBy: ["a"] }), t("c", { claimedBy: "m1" }), t("d", { state: "closed" }), t("e", { blockedBy: ["d"] }), t("f", { state: "out_of_scope" })];
    expect(frontier(tickets).map((x) => x.id)).toEqual(["a", "e"]);
  });

  it("treats an out-of-scope blocker as no longer blocking", () => {
    expect(frontier([t("a", { state: "out_of_scope" }), t("b", { blockedBy: ["a"] })]).map((x) => x.id)).toEqual(["b"]);
  });

  it("lists which open Tickets a Ticket still waits on", () => {
    const tickets = [t("a"), t("b", { state: "closed" }), t("c", { blockedBy: ["a", "b"] })];
    expect(blockersOf(tickets[2]!, tickets)).toEqual(["a"]);
  });
});

describe("claims", () => {
  it("only frontier Tickets can be claimed", () => {
    const tickets = [t("a"), t("b", { blockedBy: ["a"] }), t("c", { claimedBy: "m1" })];
    expect(canClaim(tickets[0]!, tickets)).toBe(true);
    expect(canClaim(tickets[1]!, tickets)).toBe(false);
    expect(canClaim(tickets[2]!, tickets)).toBe(false);
  });
});

describe("layout", () => {
  it("places each Ticket by how deep its blockers go", () => {
    const tickets = [t("a"), t("b", { blockedBy: ["a"] }), t("c", { blockedBy: ["b", "a"] }), t("d")];
    expect(depths(tickets)).toEqual({ a: 0, b: 1, c: 2, d: 0 });
  });

  it("survives a cycle", () => {
    expect(depths([t("a", { blockedBy: ["b"] }), t("b", { blockedBy: ["a"] })])).toEqual({ a: expect.any(Number), b: expect.any(Number) });
  });

  it("styles frontier, blocked and resolved nodes", () => {
    const tickets = [t("a"), t("b", { blockedBy: ["a"] }), t("c", { state: "closed" }), t("d", { claimedBy: "m" }), t("e", { state: "out_of_scope" })];
    expect(tickets.map((x) => mapNodeStyle(x, tickets))).toEqual(["frontier", "blocked", "resolved", "claimed", "out_of_scope"]);
  });
});

describe("end of a Map", () => {
  it("is reached only once every Ticket is closed", () => {
    expect(allClosed([t("a", { state: "closed" }), t("b", { state: "out_of_scope" })])).toBe(true);
    expect(allClosed([t("a", { state: "closed" }), t("b")])).toBe(false);
    expect(allClosed([])).toBe(false);
  });
});
