# The app container runs on the host network

The `app` container uses `network_mode: host`, unlike the rest of the compose stack. Previews bind Run ports to host loopback, so a Run on its own bridge network can't reach another Run's ports, and Runs never join a control-plane network. The app must reach those loopback ports and also accept runners, which dial the Run gateway at the Docker bridge address (host-gateway) with a per-Run token over one WebSocket (JSON-RPC, with sequence-numbered events for reconnect). Postgres listens on loopback only. The launcher has no TCP port at all: it serves a fixed set of typed verbs on a unix socket in a shared volume and never accepts raw Docker specs. The cost is that the app runs on Linux only, which is fine for on-prem.

## Considered Options

- **App on a bridge, Previews bound to an "edge" network address:** keeps compose isolation, but any Run could reach other Runs' Previews through that address without extra firewall rules.
- **The launcher relays Previews and gateway traffic:** keeps the app on a bridge, but grows the root-equivalent component (against ADR 0004).
- **Launcher on loopback TCP with a token:** easier to debug, but anything on the host that can read the token gets root-equivalent power.
