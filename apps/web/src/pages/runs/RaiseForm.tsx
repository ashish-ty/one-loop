import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { api, ApiError } from "../../api.js";

interface LoopOption {
  id: string;
  name: string;
  home: string;
  inputs: Array<{ name: string; type: string; required: boolean; default?: string; choices?: string[] }>;
}
interface WorkspaceOption {
  id: string;
  name: string;
  snapshot: { state: string; lastGood: unknown };
}

/** The plain Raise form: a Loop, a Workspace, the request and the Loop's inputs. The wizard replaces it. */
export function RaiseForm() {
  const navigate = useNavigate();
  const loops = useQuery({ queryKey: ["loops"], queryFn: () => api<{ loops: LoopOption[] }>("/api/loops") });
  const workspaces = useQuery({ queryKey: ["workspaces"], queryFn: () => api<{ workspaces: WorkspaceOption[] }>("/api/workspaces") });
  const [loopId, setLoopId] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [requestText, setRequest] = useState("");
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const loop = loops.data?.loops.find((l) => l.id === loopId);
  const raise = useMutation({
    mutationFn: () => api<{ id: string }>("/api/runs", { method: "POST", body: { loopId, workspaceId, requestText, inputs } }),
    onSuccess: (res) => navigate({ to: "/runs/$id", params: { id: res.id } }),
    onError: (e: Error) => setError(e instanceof ApiError ? e.message : "Couldn't raise the Run."),
  });
  return (
    <div className="screen narrow">
      <h1>Raise a Run</h1>
      {error && (
        <p role="alert" className="c-warn">
          {error}
        </p>
      )}
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          raise.mutate();
        }}
      >
        <label>
          Loop
          <select aria-label="Loop" value={loopId} onChange={(e) => setLoopId(e.target.value)}>
            <option value="">Choose a Loop</option>
            {loops.data?.loops.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Workspace
          <select aria-label="Workspace" value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)}>
            <option value="">Choose a Workspace</option>
            {workspaces.data?.workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
                {w.snapshot.lastGood ? "" : " (no good Snapshot yet)"}
              </option>
            ))}
          </select>
        </label>
        <label style={{ gridColumn: "1 / -1" }}>
          What's needed
          <textarea aria-label="Request" rows={5} value={requestText} onChange={(e) => setRequest(e.target.value)} />
        </label>
        {loop?.inputs
          .filter((i) => i.name !== "request")
          .map((i) => (
            <label key={i.name}>
              {i.name}
              {i.required ? " *" : ""}
              {i.choices?.length ? (
                <select aria-label={i.name} value={inputs[i.name] ?? ""} onChange={(e) => setInputs({ ...inputs, [i.name]: e.target.value })}>
                  <option value="" />
                  {i.choices.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              ) : (
                <input aria-label={i.name} placeholder={i.default} value={inputs[i.name] ?? ""} onChange={(e) => setInputs({ ...inputs, [i.name]: e.target.value })} />
              )}
            </label>
          ))}
        <div>
          <button className="primary" type="submit" disabled={!loopId || !workspaceId || !requestText.trim() || raise.isPending}>
            Raise
          </button>
        </div>
      </form>
    </div>
  );
}
