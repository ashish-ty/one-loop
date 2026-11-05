import type { ReactNode } from "react";

/** A full-screen chat: a header, the transcript filling the window, and the reply area pinned to the bottom. */
export function ChatLayout({ header, children, footer }: { header: ReactNode; children: ReactNode; footer: ReactNode }) {
  return (
    <div data-ui="" className="flex min-h-full flex-1 flex-col">
      <div className="px-6 pt-6 md:px-9">{header}</div>
      <div className="flex flex-1 flex-col px-6 md:px-9">{children}</div>
      <div className="sticky bottom-0 z-10 px-6 pt-6 pb-5 md:px-9 [background:linear-gradient(to_bottom,transparent,var(--ui-background)_28px)]">{footer}</div>
    </div>
  );
}

export function Transcript({ children, label = "Transcript" }: { children: ReactNode; label?: string }) {
  return (
    <div aria-label={label} className="flex flex-1 flex-col gap-5 py-6">
      {children}
    </div>
  );
}
