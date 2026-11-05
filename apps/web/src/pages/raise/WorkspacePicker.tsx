import { useMutation, useQuery } from "@tanstack/react-query";
import { Boxes } from "lucide-react";
import { NativeSelect } from "@/components/ui/input";
import { api } from "../../api.js";

/** The Conversation's Workspace: choosing one restarts Grilling with its repos (read-only) and Run secrets. */
export function WorkspacePicker({ id, workspaceId, busy, onChange }: { id: string; workspaceId: string | null; busy: boolean; onChange: () => void }) {
  const workspaces = useQuery({ queryKey: ["workspaces"], queryFn: () => api<{ workspaces: Array<{ id: string; name: string }> }>("/api/workspaces") });
  const choose = useMutation({
    mutationFn: (ws: string | null) => api(`/api/conversations/${id}`, { method: "PATCH", body: { workspaceId: ws } }),
    onSuccess: onChange,
  });
  return (
    <div data-ui="" className="flex items-center gap-2">
      <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <Boxes aria-hidden="true" className="size-4" />
        Workspace
        <NativeSelect aria-label="Workspace" className="h-7 w-auto min-w-44" value={workspaceId ?? ""} disabled={busy || choose.isPending} onChange={(e) => choose.mutate(e.target.value || null)}>
          <option value="">None yet: Grilling sees no code</option>
          {(workspaces.data?.workspaces ?? []).map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </NativeSelect>
      </label>
      {choose.error && <span className="text-[13px] text-destructive">{choose.error.message}</span>}
    </div>
  );
}
