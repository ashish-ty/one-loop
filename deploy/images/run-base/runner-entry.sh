#!/bin/sh
# PID 1 starts as root holding only SETUID and SETGID (ADR 0030). Drop to the runner's uid at
# once, keeping just those two so the runner can start the Harness as the agent's uid.
set -eu
exec setpriv --reuid=1001 --regid=1001 --clear-groups \
  --inh-caps=+setuid,+setgid --ambient-caps=+setuid,+setgid \
  -- node /opt/one-loop/runner/dist/main.js "$@"
