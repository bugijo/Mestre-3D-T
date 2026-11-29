#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${LAN_PORT:-4173}"
export LAN_HOST=127.0.0.1
export LAN_PORT="$PORT"
export SERVER_URL="ws://127.0.0.1:${PORT}/ws"
export HTTP_BASE="http://127.0.0.1:${PORT}"
PATH="/home/giovanni/.nvm/versions/node/v22.23.1/bin:/usr/bin:/bin"
export PATH
node "$ROOT/server/lan-server.mjs" >"$ROOT/.mission/logs/lan-server-${PORT}.log" 2>&1 &
server_pid=$!
cleanup() { kill "$server_pid" 2>/dev/null || true; }
trap cleanup EXIT
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
    node "$ROOT/server/run-full-simulation.mjs"
    exit $?
  fi
  sleep 1
done
echo "LAN server did not become healthy on port ${PORT}" >&2
exit 1
