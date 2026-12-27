#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python=$(python3 -c 'import sys, websockets.sync.client; print(sys.executable)')
unit=market-replay-trtrade
folder="$HOME/.config/systemd/user"
mkdir -p "$folder"
for path in "$PWD" "$python"; do
    [[ $path =~ ^/[a-zA-Z0-9_./-]+$ ]] || { echo 'Unsupported install path' >&2; exit 1; }
done
for name in "$unit" "$unit-stream" "$unit-history"; do
    sed -e "s|@REPO@|$PWD|g" -e "s|@PYTHON@|$python|g" "deploy/$name.service" > "$folder/$name.service"
    install -m 644 "deploy/$name.timer" "$folder/$name.timer"
    systemd-analyze --user verify "$folder/$name.service" "$folder/$name.timer"
done
systemctl --user daemon-reload
systemctl --user enable --now "$unit.timer" "$unit-stream.timer" "$unit-history.timer"
systemctl --user start "$unit.service" "$unit-stream.service"
