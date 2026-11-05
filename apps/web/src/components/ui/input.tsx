import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const fieldClass =
  "w-full min-w-0 rounded-md border border-input bg-card px-2.5 text-[13px] text-foreground shadow-ui outline-none transition-[border-color,box-shadow] placeholder:text-subtle hover:border-border-strong focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white/[0.02]";

export function Input({ className, type, ...props }: ComponentProps<"input">) {
  return <input type={type} data-slot="input" data-ui="" className={cn(fieldClass, "h-8 py-1", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea data-slot="textarea" data-ui="" className={cn(fieldClass, "min-h-16 py-2 leading-relaxed", className)} {...props} />;
}

const CHEVRON = `url("data:image/svg+xml,${encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='#8e8e99' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><path d='m7 15 5 5 5-5'/><path d='m7 9 5-5 5 5'/></svg>",
)}")`;

/** A native <select> styled like shadcn's: keyboard, mobile pickers and selectOption all keep working. */
export function NativeSelect({ className, style, ...props }: ComponentProps<"select">) {
  return (
    <select
      data-slot="native-select"
      data-ui=""
      className={cn(fieldClass, "h-8 cursor-pointer appearance-none bg-no-repeat pr-8", className)}
      style={{ backgroundImage: CHEVRON, backgroundPosition: "right 8px center", backgroundSize: "14px", ...style }}
      {...props}
    />
  );
}

export function Label({ className, ...props }: ComponentProps<"label">) {
  return <label data-slot="label" data-ui="" className={cn("flex items-center gap-2 text-[13px] font-medium text-foreground", className)} {...props} />;
}
