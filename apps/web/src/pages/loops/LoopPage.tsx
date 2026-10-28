import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { can } from "@one-loop/domain";
import { api } from "../../api.js";
import { ago } from "../../format.js";
import { useMe } from "../../router.js";
import type { LoopSummary } from "./LoopsList.js";

interface LoopPageData {
  loop: LoopSummary & { inputs: Array<{ name: string; type: string; required: boolean }> };
  definition: { steps: unknown[] };
  versions: Array<{ version: number; savedByUsername: string; savedAt: string; runsPinned: number; note: string | null }>;
}

const HOME = { starter: "Starter", catalog: "Catalog", personal: "Personal" } as const;

export function LoopPage({ id }: { id: string }) {
  const me = useMe();
  const page = useQuery({ queryKey: ["loops", id], queryFn: () => api<LoopPageData>(`/api/loops/${id}`) });
  if (!page.data) return <div className="screen muted">Loading…</div>;
  const { loop, versions } = page.data;
  const exportable = me.data ? can(me.data.member.role, "loop.importExport") : false;
  return (
    <div className="screen">
      <h1>
        {loop.name} <span className="pill">{HOME[loop.home]}</span> <span className="muted small">v{loop.latestVersion}</span>
      </h1>
      {loop.description && <p>{loop.description}</p>}
      {/* Opens the Raise wizard with this Loop pinned. */}
      <div className="row">
        <Link to="/raise" search={{ loop: loop.id }}>
          <button className="primary">Raise</button>
        </Link>
        <Link to="/loops/$id/edit" params={{ id: loop.id }}>
          <button>Open in builder</button>
        </Link>
      </div>
      <div className="sect">Inputs</div>
      <p className="small">{loop.inputs.map((i) => `${i.name} (${i.type}${i.required ? ", required" : ""})`).join(" · ") || "Only the request."}</p>
      <div className="sect">History</div>
      <table>
        <tbody>
          {versions.map((v) => (
            <tr key={v.version}>
              <td>v{v.version}</td>
              <td className="small">saved by {v.savedByUsername}</td>
              <td className="small muted">{ago(v.savedAt)}</td>
              <td className="small muted">
                {v.runsPinned} Run{v.runsPinned === 1 ? "" : "s"} pin it{v.note ? ` · ${v.note}` : ""}
              </td>
              <td>{exportable && <a href={`/api/loops/${id}/versions/${v.version}/export`}>Export YAML</a>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
