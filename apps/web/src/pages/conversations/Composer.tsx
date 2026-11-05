import { ArrowUp } from "lucide-react";
import type { FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface Props {
  value: string;
  onChange: (text: string) => void;
  onSubmit: (text: string) => void;
  /** The box itself is read-only (Grilling ended or is capped). */
  disabled?: boolean;
  /** Send waits (Grilling is busy, or a reply is on its way). */
  busy?: boolean;
  rows?: number;
  placeholder?: string;
  className?: string;
}

/** The message box: a rounded field with Send inside it, as in modern chat apps. */
export function Composer({ value, onChange, onSubmit, disabled, busy, rows = 3, placeholder = "Write to Grilling…", className }: Props) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (value.trim()) onSubmit(value);
  };
  return (
    <form
      data-ui=""
      onSubmit={submit}
      className={cn(
        "flex items-end gap-2 rounded-2xl border border-border bg-card p-2 shadow-ui-lg transition-[border-color,box-shadow] focus-within:border-primary/60 focus-within:ring-[3px] focus-within:ring-ring",
        disabled && "opacity-60",
        className,
      )}
    >
      <textarea
        aria-label="Message"
        rows={rows}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="max-h-60 min-h-10 flex-1 resize-none border-0 bg-transparent px-2 py-1.5 text-[14px] leading-relaxed text-foreground outline-none placeholder:text-subtle disabled:cursor-not-allowed"
      />
      <Button type="submit" className="rounded-xl" disabled={!value.trim() || busy || disabled}>
        Send
        <ArrowUp aria-hidden="true" />
      </Button>
    </form>
  );
}
