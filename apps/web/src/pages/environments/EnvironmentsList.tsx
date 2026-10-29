import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { can } from "@one-loop/domain";
import { api } from "../../api.js";
import { useMe } from "../../router.js";
import { STATE_LABEL, type EnvState } from "./types.js";

/** Every Environment: its state, who holds it, and its queue. */
export function EnvironmentsList() {
  const me = useMe();
  const list = useQuery({ queryKey: ["environments"], queryFn: () => api<{ environments: Array<{ id: string; name: string; state: EnvState; pendingChange: boolean; holder: string | null; queueLength: number }> }>("/api/environments"), refetchInterval: 5000 });
  const admin = me.data ? can(me.data.member.role, "environments.define") : false;
  return (
    <div className="screen">
      <div className="row between">
        <h1>Environments</h1>
        {admin && (
          <Link to="/environments/new">
            <button className="primary">New Environment</button>
          </Link>
        )}
      </div>
      <table>
        <tbody>
          {(list.data?.environments ?? []).map((e) => (
            <tr key={e.id}>
              <td>
                <Link to="/environments/$id" params={{ id: e.id }}>
                  {e.name}
                </Link>
              </td>
              <td>
                <span className={`pill env-${e.state.replace(" ", "-")}`}>{STATE_LABEL[e.state]}</span> {e.pendingChange && <span className="pill">pending change</span>}
              </td>
              <td className="small muted">{e.holder ? "held" : "free"}</td>
              <td className="small muted">{e.queueLength} queued</td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.data?.environments.length === 0 && <p className="empty muted">No Environments yet.{admin ? " An Admin defines one from a compose file in a connected Repository." : ""}</p>}
    </div>
  );
}
