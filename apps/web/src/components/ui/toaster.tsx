import { Toaster as Sonner } from "sonner";
import { useTheme } from "@/hooks/use-theme";

/** Where action toasts appear: bottom right, themed with the app. */
export function Toaster() {
  const { dark } = useTheme();
  return (
    <Sonner
      theme={dark ? "dark" : "light"}
      position="bottom-right"
      gap={8}
      toastOptions={{
        classNames: {
          toast: "!rounded-xl !border !border-border !bg-popover !text-foreground !shadow-ui-lg !font-sans !text-[13px]",
          description: "!text-muted-foreground",
          icon: "!text-primary",
        },
      }}
    />
  );
}
