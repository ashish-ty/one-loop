import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuestionCard } from "./QuestionCard.js";
import type { AskedQuestion } from "./questions.js";

const questions: AskedQuestion[] = [
  { header: "Tone", question: "Which tone?", options: [{ label: "Warm", description: "Friendly" }, { label: "Formal" }], recommended: 0 },
  { header: "Length", question: "How long?", options: [{ label: "One line" }, { label: "A page" }] },
];

afterEach(cleanup);

describe("QuestionCard", () => {
  it("steps through the batch and sends every answer in one reply", () => {
    const onSubmit = vi.fn();
    render(<QuestionCard questions={questions} busy={false} onSubmit={onSubmit} onTypeInstead={() => undefined} />);
    expect(screen.getByText("1 of 2")).toBeTruthy();
    expect(screen.getByText("Recommended")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Formal/ }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("How long?")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Other answer"), { target: { value: "Two lines" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(onSubmit).toHaveBeenCalledWith("Tone: Formal\nLength: Two lines");
  });

  it("lets the Member skip a question, go back, and type a reply instead", () => {
    const onSubmit = vi.fn();
    const onTypeInstead = vi.fn();
    render(<QuestionCard questions={questions} busy={false} onSubmit={onSubmit} onTypeInstead={onTypeInstead} />);
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByText("Which tone?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Question 2: Length" }));
    fireEvent.click(screen.getByRole("radio", { name: /A page/ }));
    fireEvent.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(onSubmit).toHaveBeenCalledWith("Tone: skipped\nLength: A page");
    fireEvent.click(screen.getByRole("button", { name: "Type a reply instead" }));
    expect(onTypeInstead).toHaveBeenCalled();
  });

  it("can't submit twice while the reply is being sent", () => {
    render(<QuestionCard questions={questions.slice(0, 1)} busy onSubmit={() => undefined} onTypeInstead={() => undefined} />);
    expect((screen.getByRole("button", { name: "Submit answers" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
