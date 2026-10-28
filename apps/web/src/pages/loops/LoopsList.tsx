import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { can } from "@one-loop/domain";
import { api, ApiError } from "../../api.js";
import { useMe } from "../../router.js";

export interface LoopSummary {
  id: string;
  name: string;
  home: "starter" | "catalog" | "personal";
  hidden: boolean;
  latestVersion: number;
  description: string;
  grilling: string;
  stepCount: number;
}

const SECTIONS = [
  { home: "starter", title: "Starter Loops" },
  { home: "catalog", title: "Catalog" },
  { home: "personal", title: "Your Personal Loops" },
] as const;

function ImportYaml() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [yaml, setYaml] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const imp = useMutation({
    mutationFn: () => api<{ id: string }>("/api/loops/import", { method: "POST", body: { yaml } }),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ["loops"] });
      await navigate({ to: "/loops/$id", params: { id: res.id } });
    },
    onError: (e: Error) => setErrors(e instanceof ApiError && e.message ? e.message.split(/(?<=\.) /) : ["Couldn't import."]),
  });
  if (!open) return <button onClick={() => setOpen(true)}>Import YAML</button>;
  return (
    <div className="tile">
      <textarea aria-label="Loop YAML" className="mono" rows={10} value={yaml} onChange={(e) => setYaml(e.target.value)} placeholder="oneLoop: 1&#10;name: …" />
      <div className="row">
        <input
          type="file"
          accept=".yaml,.yml"
          aria-label="YAML file"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) setYaml(await f.text());
          }}
          style={{ maxWidth: 260 }}
        />
        <button className="primary" disabled={!yaml.trim()} onClick={() => imp.mutate()}>
          Import
        </button>
        <button className="ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {errors.map((e) => (
        <p key={e} className="c-warn small">
          {e}
        </p>
      ))}
    </div>
  );
}

export function LoopsList() {
  const me = useMe();
  const list = useQuery({ queryKey: ["loops"], queryFn: () => api<{ loops: LoopSummary[] }>("/api/loops") });
  const builder = me.data ? can(me.data.member.role, "loop.importExport") : false;
  return (
    <div className="screen">
      <div className="row between">
        <h1>Loops</h1>
        <div className="row">
          <Link to="/loops/new">
            <button className="primary">New Loop</button>
          </Link>
          {builder && <ImportYaml />}
        </div>
      </div>
      {SECTIONS.map((s) => {
        const items = list.data?.loops.filter((l) => l.home === s.home) ?? [];
        if (s.home !== "personal" && items.length === 0) return null;
        return (
          <section key={s.home}>
            <div className="sect">{s.title}</div>
            {items.length === 0 && <p className="muted small">No Personal Loops yet.</p>}
            <div className="tiles">
              {items.map((l) => (
                <Link key={l.id} to="/loops/$id" params={{ id: l.id }} className="tile loop-tile">
                  <b>{l.name}</b> {l.hidden && <span className="pill">hidden</span>}
                  <div className="small muted">{l.description || `${l.stepCount} step${l.stepCount === 1 ? "" : "s"}`}</div>
                  <div className="small muted">v{l.latestVersion}</div>
                </Link>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
