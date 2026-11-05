import { toast } from "sonner";

/**
 * Action confirmations. Their wording never repeats text the page itself shows,
 * so a toast can't be mistaken for (or collide with) the page's own messages.
 */
export const notify = {
  done: (title: string, description?: string) => toast.success(title, { description }),
  info: (title: string, description?: string) => toast(title, { description }),
};
