#!/usr/bin/env bash
set -euo pipefail

# ── OpenDraft local web deploy ──
#
# One command to build the image and run the single-container web app:
#
#   ./deploy-local.sh            # build + start in background
#   ./deploy-local.sh logs       # follow container logs
#   ./deploy-local.sh down       # stop and remove the container
#   ./deploy-local.sh restart    # rebuild + restart
#
# Options:
#   --port N     host port (default 8090, or $OPENDRAFT_PORT)
#   -h, --help   this text
#
# Data persists in the named volume `opendraft-data`; `down` keeps it,
# `down -v` (docker compose) wipes it. For the full collab+TLS stack see
# deploy/deploy.sh.

cd "$(dirname "$0")"

PORT="${OPENDRAFT_PORT:-8090}"
ACTION="up"

usage() { sed -n '3,20p' "$0" | sed 's/^# \{0,1\}//'; }

while [ $# -gt 0 ]; do
  case "$1" in
    up|down|logs|restart) ACTION="$1"; shift ;;
    --port) PORT="${2:?--port needs a number}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown arg: $1" >&2; usage >&2; exit 1 ;;
  esac
done

if ! command -v docker >/dev/null 2>&1; then
  echo "docker not found — install Docker Desktop / OrbStack first." >&2
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "Docker daemon is not running — start Docker and retry." >&2
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "'docker compose' plugin missing — update Docker." >&2
  exit 1
fi

export OPENDRAFT_PORT="$PORT"

case "$ACTION" in
  up)
    docker compose up -d --build
    echo
    echo "OpenDraft is up:  http://localhost:${PORT}"
    echo "Logs:             ./deploy-local.sh logs"
    echo "Stop:             ./deploy-local.sh down"
    ;;
  restart)
    docker compose up -d --build --force-recreate
    echo "Rebuilt and restarted on http://localhost:${PORT}"
    ;;
  down)
    docker compose down
    echo "Stopped. Data kept in volume 'opendraft-data'."
    ;;
  logs)
    docker compose logs -f --tail=100
    ;;
esac
