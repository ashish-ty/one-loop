import { useState, type ReactNode } from "react";
import { QuestionCard } from "./QuestionCard.js";
import { openQuestions } from "./questions.js";
import type { Message } from "./types.js";

interface Props {
  messages: Message[];
  /** Grilling is idle and under its cap, so the Member can answer. */
  ready: boolean;
  /** A reply is being sent. */
  busy: boolean;
  onSend: (text: string) => void;
  /** The message box, shown when there's no batch to answer or the Member chose to type. */
  children: ReactNode;
}

/** Where the Member replies: Grilling's open batch of questions as a card, else the message box. */
export function GrillingComposer({ messages, ready, busy, onSend, children }: Props) {
  const open = openQuestions(messages);
  const [typing, setTyping] = useState<string | null>(null);
  if (!open || !ready || typing === open.id) return <>{children}</>;
  return <QuestionCard key={open.id} questions={open.questions} busy={busy} onSubmit={onSend} onTypeInstead={() => setTyping(open.id)} />;
}
