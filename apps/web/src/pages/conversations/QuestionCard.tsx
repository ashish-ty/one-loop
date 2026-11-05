import { ArrowLeft, ArrowRight, Check, PenLine } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { answerText, formatAnswers, NO_ANSWER, type Answer, type AskedQuestion } from "./questions.js";

interface Props {
  questions: AskedQuestion[];
  /** The reply is being sent: Submit waits. */
  busy: boolean;
  onSubmit: (text: string) => void;
  onTypeInstead: () => void;
}

/** Grilling's batch of questions, docked where the message box was: one at a time, all sent as one reply. */
export function QuestionCard({ questions, busy, onSubmit, onTypeInstead }: Props) {
  const [at, setAt] = useState(0);
  const [answers, setAnswers] = useState<Answer[]>(() => questions.map(() => NO_ANSWER));
  const q = questions[at]!;
  const answer = answers[at] ?? NO_ANSWER;
  const last = at === questions.length - 1;
  const answered = answerText(q, answer) !== null;
  const own = answer.other.trim() !== "";
  const set = (next: Answer) => setAnswers((all) => all.map((a, i) => (i === at ? next : a)));
  const pick = (choice: number) => set({ choice, other: "" });
  const submit = () => onSubmit(formatAnswers(questions, answers));
  const forward = () => (last ? submit() : setAt(at + 1));

  // Number keys pick an option, as in Claude's question picker; typing in Other is left alone.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target instanceof HTMLTextAreaElement) return;
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 1 && n <= q.options.length) pick(n - 1);
  };

  return (
    <section data-ui="" aria-label="Grilling's questions" onKeyDown={onKeyDown} className="animate-fade-up rounded-2xl border border-border bg-card p-4 shadow-ui-lg ring-1 ring-primary/10">
      <div className="flex items-center gap-2">
        {q.header && <span className="rounded-full border border-primary/25 bg-primary-soft px-2.5 py-px text-[11.5px] font-medium text-primary dark:text-[#a5b4fc]">{q.header}</span>}
        <span className="flex-1" />
        {questions.length > 1 && (
          <span className="flex items-center gap-1.5">
            {questions.map((x, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Question ${i + 1}${x.header ? `: ${x.header}` : ""}`}
                aria-current={i === at ? "step" : undefined}
                onClick={() => setAt(i)}
                className={cn(
                  "h-1.5 cursor-pointer rounded-full transition-all",
                  i === at ? "w-5 bg-primary" : answerText(x, answers[i] ?? NO_ANSWER) !== null ? "w-1.5 bg-primary/45" : "w-1.5 bg-border-strong hover:bg-subtle",
                )}
              />
            ))}
          </span>
        )}
        <span className="text-xs text-muted-foreground tabular-nums">
          {at + 1} of {questions.length}
        </span>
      </div>

      <p className="mt-3 mb-3 text-[15px] leading-snug font-semibold text-foreground">{q.question}</p>

      <div role="radiogroup" aria-label={q.question} className="flex flex-col gap-1.5">
        {q.options.map((o, i) => {
          const on = answer.choice === i && !own;
          return (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => pick(i)}
              className={cn(
                "group flex w-full cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition-[border-color,background-color,box-shadow]",
                on ? "border-primary bg-primary-soft shadow-[0_0_0_1px_var(--ui-primary)]" : "border-border hover:border-border-strong hover:bg-accent",
              )}
            >
              <span
                className={cn(
                  "mt-px grid size-5 shrink-0 place-items-center rounded-md border font-mono text-[11px] font-semibold",
                  on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-muted text-muted-foreground group-hover:text-foreground",
                )}
              >
                {on ? <Check aria-hidden="true" className="size-3" strokeWidth={3} /> : i + 1}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium text-foreground">
                  {o.label}
                  {q.recommended === i && <span className="rounded-full border border-success/25 bg-success-soft px-1.5 text-[10.5px] font-semibold text-success">Recommended</span>}
                </span>
                {o.description && <span className="text-[12.5px] leading-snug text-muted-foreground">{o.description}</span>}
              </span>
            </button>
          );
        })}
        <label
          className={cn(
            "flex cursor-text items-start gap-3 rounded-xl border px-3 py-2.5 transition-[border-color,background-color,box-shadow] focus-within:border-primary",
            own ? "border-primary bg-primary-soft shadow-[0_0_0_1px_var(--ui-primary)]" : "border-border border-dashed hover:border-border-strong",
          )}
        >
          <span className="mt-px grid size-5 shrink-0 place-items-center rounded-md border border-border bg-muted text-muted-foreground">
            <PenLine aria-hidden="true" className="size-3" />
          </span>
          <textarea
            aria-label="Other answer"
            placeholder="Other: write your own answer"
            rows={Math.min(6, answer.other.split("\n").length)}
            value={answer.other}
            onChange={(e) => set({ choice: answer.choice, other: e.target.value })}
            onKeyDown={(e) => {
              // Enter moves on; Shift+Enter starts a new line in the answer.
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                forward();
              }
            }}
            className="min-h-5 flex-1 resize-none border-0 bg-transparent p-0 text-[13.5px] leading-5 text-foreground outline-none placeholder:text-subtle"
          />
        </label>
      </div>

      <div className="mt-3.5 flex items-center gap-1.5">
        <Button variant="link" size="sm" className="text-xs text-muted-foreground hover:text-foreground" onClick={onTypeInstead}>
          Type a reply instead
        </Button>
        <span className="flex-1" />
        <span className="mr-1 hidden text-[11px] text-subtle sm:inline">1–{q.options.length} to pick · Enter to continue</span>
        {at > 0 && (
          <Button variant="ghost" onClick={() => setAt(at - 1)}>
            <ArrowLeft aria-hidden="true" />
            Back
          </Button>
        )}
        {!last && !answered && (
          <Button variant="ghost" onClick={() => setAt(at + 1)}>
            Skip
          </Button>
        )}
        {last ? (
          <Button disabled={busy} onClick={submit}>
            Submit answers
          </Button>
        ) : (
          <Button disabled={!answered} onClick={forward}>
            Next
            <ArrowRight aria-hidden="true" />
          </Button>
        )}
      </div>
    </section>
  );
}
