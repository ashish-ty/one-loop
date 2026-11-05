import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const badgeVariants = cva("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-px text-[11.5px] font-medium leading-[18px] [&_svg]:size-3", {
  variants: {
    variant: {
      default: "border-border bg-muted text-muted-foreground",
      primary: "border-primary/25 bg-primary-soft text-primary dark:text-[#a5b4fc]",
      success: "border-success/25 bg-success-soft text-success",
      warning: "border-warning/25 bg-warning-soft text-warning",
      destructive: "border-destructive/25 bg-destructive-soft text-destructive",
      info: "border-info/25 bg-info-soft text-info",
      outline: "border-border text-foreground",
    },
  },
  defaultVariants: { variant: "default" },
});

export function Badge({ className, variant, ...props }: ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" data-ui="" className={cn(badgeVariants({ variant }), className)} {...props} />;
}
