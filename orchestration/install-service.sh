#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT="$UNIT_DIR/rpg-alpha-supervisor.service"
mkdir -p "$UNIT_DIR"
cat > "$UNIT" <<EOF
[Unit]
Description=RPG Alpha autonomous mission supervisor
After=default.target

[Service]
Type=simple
WorkingDirectory=$ROOT
Environment=PATH=/home/giovanni/.nvm/versions/node/v22.23.1/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/bin/env python3 -m orchestration.supervisor run --mission-dir $ROOT/.mission --interval 30
Restart=on-failure
RestartSec=10

[Install]
WantedBy=default.target
EOF
if command -v systemctl >/dev/null 2>&1 && systemctl --user >/dev/null 2>&1; then
  systemctl --user daemon-reload
  systemctl --user enable --now rpg-alpha-supervisor.service
  echo "active: systemd user service"
else
  echo "installed: $UNIT"
  echo "blocked: systemd user manager unavailable; run scripts/mission-supervisor.sh run"
fi
