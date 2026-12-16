import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DraftActions } from "./DraftActions.js";
import type { DraftCard } from "./types.js";

const live: DraftCard = {
  state: "live",
  errors: [],
  outcome: null,
  savedLoop: null,
  actions: [
    { id: "save_personal", label: "Save as personal Loop", primary: true },
    { id: "open_in_builder", label: "Open in builder", href: "/loops/new?conversation=c1" },
  ],
};

const handlers = () => ({ onRun: vi.fn(), onOpen: vi.fn(), onSend: vi.fn() });

afterEach(cleanup);

describe("DraftActions", () => {
  it("runs a server action, and opens a link action instead of running it", () => {
    const h = handlers();
    render(<DraftActions card={live} busy={false} {...h} />);
    fireEvent.click(screen.getByRole("button", { name: "Save as personal Loop" }));
    expect(h.onRun).toHaveBeenCalledWith("save_personal");
    fireEvent.click(screen.getByRole("button", { name: "Open in builder" }));
    expect(h.onOpen).toHaveBeenCalledWith("/loops/new?conversation=c1");
    expect(h.onRun).toHaveBeenCalledTimes(1);
  });

  it("disables its buttons while an action runs", () => {
    render(<DraftActions card={live} busy {...handlers()} />);
    expect((screen.getByRole("button", { name: "Save as personal Loop" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("lists an invalid draft's errors and asks Grilling to fix it", () => {
    const h = handlers();
    const card: DraftCard = { ...live, state: "invalid", errors: ["Step clean has no Proof."], actions: [{ id: "ask_to_fix", label: "Ask Grilling to fix", send: "Fix: Step clean has no Proof." }] };
    render(<DraftActions card={card} busy={false} {...h} />);
    expect(screen.getByText(/Step clean has no Proof\./, { selector: "li" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ask Grilling to fix" }));
    expect(h.onSend).toHaveBeenCalledWith("Fix: Step clean has no Proof.");
  });

  it("shows where a saved draft went, with a link to the Loop", () => {
    const h = handlers();
    const card: DraftCard = { ...live, state: "done", actions: [], outcome: { action: "save_personal", loopId: "L1", loopName: "Cleanup", version: 2, home: "personal" } };
    render(<DraftActions card={card} busy={false} {...h} />);
    expect(screen.getByText("Saved as Cleanup v2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(h.onOpen).toHaveBeenCalledWith("/loops/L1");
  });

  it("says a superseded draft was replaced, with no buttons", () => {
    render(<DraftActions card={{ ...live, state: "superseded", actions: [] }} busy={false} {...handlers()} />);
    expect(screen.getByText(/A newer draft replaced this one/)).toBeTruthy();
    expect(screen.queryAllByRole("button")).toEqual([]);
  });
});
