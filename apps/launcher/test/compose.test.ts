import { describe, expect, it } from "vitest";
import { composeProblems } from "../src/compose.js";

const port = (published: number, host_ip = "127.0.0.1") => ({ published: String(published), target: 8080, host_ip });

describe("compose checks", () => {
  it("passes a plain service on a leased loopback port", () => {
    expect(composeProblems({ services: { web: { ports: [port(31000)], volumes: [{ type: "volume", source: "data", target: "/data" }] } } }, [31000])).toEqual([]);
  });

  it.each([
    [{ privileged: true }, /privileged/],
    [{ network_mode: "host" }, /network_mode host/],
    [{ pid: "host" }, /host PID/],
    [{ cap_add: ["SYS_ADMIN"] }, /capabilities/],
    [{ devices: ["/dev/kvm"] }, /devices/],
    [{ volumes: [{ type: "bind", source: "/etc", target: "/etc" }] }, /host path \/etc/],
    [{ volumes: [{ type: "volume", source: "/var/run/docker.sock", target: "/s" }] }, /Docker socket/],
    [{ ports: [port(8080)] }, /isn't one of this Environment's leased ports/],
    [{ ports: [port(31000, "0.0.0.0")] }, /127.0.0.1/],
  ])("refuses %o", (service, problem) => {
    expect(composeProblems({ services: { web: service } }, [31000]).join(" ")).toMatch(problem);
  });
});
