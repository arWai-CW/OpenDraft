#!/usr/bin/env bash
set -euo pipefail
# ── OpenDraft local web deploy ──
#
# One command to build the image and run the single-container web app:
#
#   ./deploy-local.sh            # first run writes .env, then build + start
#   ./deploy-local.sh logs       # follow container logs
#   ./deploy-local.sh down       # stop and remove the container
#   ./deploy-local.sh restart    # rebuild + restart
#
# Options:
#   --port N     host port (default 8090, or $OPENDRAFT_PORT)
#   -h, --help   this text
#
# Data persists in ./data next to this script — a plain folder, not a Docker
# volume, so you can browse, copy and back up your scripts directly. The
# ./data/backend/mirrors tree holds a readable .fountain copy of every script.
# `down` keeps it; deleting ./data deletes everything.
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

# ── .env: written once, never overwritten ──────────────────────────────────
# Carries the JWT secret (generated here) and the owner account seeded on
# first boot. Everything past the first boot ignores the seed values — the
# account lives in data/collab/collab.sqlite3 from then on.
if [ ! -f .env ]; then
  echo "No .env yet — creating one."
  echo
  read -r -p "Owner email (your login): " owner_email
  while [ -z "$owner_email" ]; do
    read -r -p "Owner email (required): " owner_email
  done
  read -r -s -p "Owner password: " owner_password
  echo
  while [ -z "$owner_password" ]; do
    read -r -s -p "Owner password (required): " owner_password
    echo
  done
  read -r -p "Display name [Owner]: " owner_name
  owner_name="${owner_name:-Owner}"

  jwt_secret="$(openssl rand -hex 32)"
  umask 077
  cat > .env <<EOF
# OpenDraft local deploy — written by deploy-local.sh on first run.
# Secret: never commit this file.

# Signs login tokens. Regenerating signs everyone out; deleting loses nothing else.
JWT_SECRET=${jwt_secret}

# Owner account, created on first boot only. After that, changing these here
# does nothing — change the password in the app.
OWNER_EMAIL=${owner_email}
OWNER_PASSWORD=${owner_password}
OWNER_NAME=${owner_name}

# Sign-up is closed — nobody else can create an account. Set true to open it.
ALLOW_REGISTRATION=false

# Public address of this server, for links inside password-reset emails.
# APP_URL=https://scripts.example.com

# Optional SMTP — needed for password-reset emails.
# SMTP_HOST=smtp-relay.brevo.com
# SMTP_PORT=587
# SMTP_USER=
# SMTP_PASS=
# SMTP_FROM=noreply@example.com
EOF
  echo
  echo "Wrote .env — owner account will be created on first boot."
  echo "Sign-up stays closed (ALLOW_REGISTRATION=false) until you open it."
fi

mkdir -p data

case "$ACTION" in
  up)
    docker compose up -d --build
    echo
    echo "OpenDraft is up:  http://localhost:${PORT}"
    echo "Sign in with:     ${OWNER_EMAIL:-$(grep -E '^OWNER_EMAIL=' .env | cut -d= -f2-)}"
    echo "Files live in:    ./data  (scripts also as .fountain under ./data/backend/mirrors)"
    echo "Logs:             ./deploy-local.sh logs"
    echo "Stop:             ./deploy-local.sh down"
    ;;
  restart)
    docker compose up -d --build --force-recreate
    echo "Rebuilt and restarted on http://localhost:${PORT}"
    ;;
  down)
    docker compose down
    echo "Stopped. Data kept in ./data — nothing is lost."
    ;;
  logs)
    docker compose logs -f --tail=100
    ;;
esac
