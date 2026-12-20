#!/usr/bin/env bash
set -euo pipefail
umask 077
host=${DEPLOY_HOST:?}
root=/srv/replay
ssh_cmd=(ssh -T -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10
    -o ForwardAgent=no -o ClearAllForwardings=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=4)
remote() { "${ssh_cmd[@]}" "$host" "$@"; }
send() {
    rsync -rt --timeout=180 --partial-dir=.rsync-partial --compress-choice=zstd -z --compress-level=5 \
        --stats -e "${ssh_cmd[*]}" "$@"
}

seed() {
    local files=(data/meta/symbols.json data/bin/*.bin data/bin/*.idx data/econ/*.jsonl)
    shopt -s nullglob
    files+=(data/bin/*.roll)
    shopt -u nullglob
    local f
    for f in "${files[@]}"; do
        [[ -f $f && ! -L $f ]] || { echo "Missing or linked input: $f" >&2; exit 1; }
        if [[ $f == *.bin ]]; then test -f "${f%.bin}.idx"; fi
    done
    remote 'set -eu; test ! -e /srv/replay/data; test ! -L /srv/replay/data
        install -d -m 755 /srv/replay; install -d -m 700 /srv/replay/.seed'
    send --relative --checksum --modify-window=-1 --chmod=Du=rwx,Dgo=,Fu=rw,Fgo= "${files[@]}" "$host:$root/.seed/"
    sha256sum -- "${files[@]}" | remote 'set -eu; cd /srv/replay/.seed
        exec 9>/run/lock/market-replay.lock; flock -n 9; test ! -e ../data; test ! -L ../data
        cat > SHA256SUMS; sha256sum --strict --check SHA256SUMS
        test "$(find data -type f | wc -l)" -eq "$(wc -l < SHA256SUMS)"
        test -z "$(find data ! -type d ! -type f -print -quit)"
        mv -T data ../data; mv SHA256SUMS ../seed.sha256; cd ..; rmdir .seed'
}

publish() {
    local bin=$1 stage
    test -x "$bin"; test "${bin##*/}" = replay-server
    stage=$(remote 'set -eu; cd /srv/replay; test -s data/meta/symbols.json; mktemp -d /srv/replay/.release.XXXXXXXX')
    [[ $stage =~ ^/srv/replay/\.release\.[a-zA-Z0-9]+$ ]]
    send "$bin" config.yaml deploy/replay.service "$host:$stage/"
    { (cd "$(dirname "$bin")" && sha256sum replay-server); sha256sum config.yaml; (cd deploy && sha256sum replay.service); } |
        remote "cd $stage && sha256sum --strict -c -"
    remote "bash -se -- $stage" <<'REMOTE'
set -euo pipefail
cd /srv/replay
exec 9>/run/lock/market-replay.lock
flock -n 9
stage=$1
if ! id replay >/dev/null 2>&1; then
    useradd --system --user-group --home-dir /srv/replay --no-create-home --shell /usr/sbin/nologin replay
fi
[[ $(id -u replay) != 0 && $(id -gn replay) == replay ]]
if [[ -O data && ! -e data/app.db ]]; then
    chown -R replay:replay data
fi
runuser -u replay -- test -w data
runuser -u replay -- test -r data/meta/symbols.json
unit=/etc/systemd/system/replay.service
if [[ -f replay-server ]]; then
    install -d -m 700 previous
    cp -p replay-server config.yaml "$unit" previous/
fi
chmod 755 "$stage/replay-server"
mv -fT "$stage/replay-server" replay-server
install -m 644 "$stage/config.yaml" config.yaml
install -m 644 "$stage/replay.service" "$unit"
systemd-analyze verify "$unit"
systemctl daemon-reload
systemctl enable replay.service
systemctl restart replay.service
if ! curl -fsS --retry 25 --retry-delay 1 --retry-connrefused --max-time 3 --retry-max-time 40 http://127.0.0.1:18743/healthz; then
    journalctl -u replay.service -n 15 --no-pager >&2
    if [[ -x previous/replay-server ]]; then
        cp -p previous/replay-server "$stage/revert"; mv -fT "$stage/revert" replay-server
        cp -p previous/config.yaml config.yaml; cp -p previous/replay.service "$unit"
        systemctl daemon-reload; systemctl restart replay.service
    fi
    exit 1
fi
systemctl is-active replay.service
sha256sum replay-server
unlink "$stage/config.yaml"; unlink "$stage/replay.service"; rmdir "$stage"
REMOTE
}

# Chỉ mở công khai đúng virtual host này, không thay đổi các site dùng chung Nginx.
site() {
    remote 'bash -se' <<'REMOTE'
set -euo pipefail
umask 077
exec 9>/run/lock/market-replay.lock
flock -n 9
site=/etc/nginx/sites-available/market-replay
[[ $(readlink -f /etc/nginx/sites-enabled/market-replay) == "$site" ]]
[[ $(awk '$1=="server_name" {print $2}' "$site" | sort -u) == 'market-replay.duckdns.org;' ]]
[[ $(grep -Ec '^[[:space:]]*proxy_pass ' "$site") == 1 ]]
curl -qfsS --max-time 5 http://127.0.0.1:18743/healthz

# Chỉ chuyển cấu hình ban đầu hoặc cấu hình Basic Auth do deploy-site tạo.
if grep -Eq '^[[:space:]]*auth_(basic|basic_user_file|request)[[:space:]]' "$site"; then
    grep -Fxq '        proxy_pass http://127.0.0.1:18743;' "$site"
    grep -Fxq '        auth_basic "Market Replay";' "$site"
    grep -Fxq '        auth_basic_user_file /etc/nginx/market-replay.htpasswd;' "$site"
    [[ $(grep -Ec '^[[:space:]]*auth_(basic|basic_user_file|request)[[:space:]]' "$site") == 2 ]]
elif grep -Fq 'proxy_pass http://127.0.0.1:18743;' "$site"; then
    nginx -t
    exit 0
else
    grep -Fq 'proxy_pass http://127.0.0.1:8080;' "$site"
fi

install -d -m 700 /srv/replay/previous
backup=$(mktemp -d /srv/replay/previous/site.XXXXXXXX)/market-replay
cp -p "$site" "$backup"
printf 'Nginx backup: %s\n' "$backup"
sed -i '
    /^        auth_basic "Market Replay";$/d
    /^        auth_basic_user_file \/etc\/nginx\/market-replay\.htpasswd;$/d
    /proxy_pass http:\/\/127\.0\.0\.1:8080;/c\        proxy_set_header Authorization "";\n        proxy_set_header Connection "";\n        proxy_pass http://127.0.0.1:18743;
' "$site"
if ! nginx -t || ! systemctl reload nginx || ! curl -qfsS --max-time 5 --retry 4 --retry-delay 1 --retry-all-errors \
    --resolve market-replay.duckdns.org:443:127.0.0.1 https://market-replay.duckdns.org/healthz; then
    cp -p "$backup" "$site"; nginx -t && systemctl reload nginx; exit 1
fi
REMOTE
}

# Tránh để các chunk JS chiếm hết kết nối trước khi chart đọc cài đặt.
chart_preload() {
    remote 'bash -se' <<'REMOTE'
set -euo pipefail
exec 9>/run/lock/market-replay.lock
flock -n 9
site=/etc/nginx/sites-available/market-replay
[[ $(readlink -f /etc/nginx/sites-enabled/market-replay) == "$site" ]]
grep -Fq 'server_name market-replay.duckdns.org;' "$site"
[[ $(grep -Fc 'proxy_pass http://127.0.0.1:18743;' "$site") == 1 ]]
if grep -Fq '</api/v1/preferences>; rel=preload' "$site"; then
    grep -Fq '</api/v1/drawing-templates>; rel=preload' "$site"
    nginx -t
    exit 0
fi
backup=/srv/replay/previous/nginx-before-chart-preload
test ! -e "$backup"
cp -p "$site" "$backup"
sed -i '/proxy_pass http:\/\/127\.0\.0\.1:18743;/i\        if ($uri = /) {\n            add_header Link "</api/v1/preferences>; rel=preload; as=fetch; crossorigin";\n            add_header Link "</api/v1/drawing-templates>; rel=preload; as=fetch; crossorigin";\n        }' "$site"
if ! nginx -t || ! systemctl reload nginx; then
    cp -p "$backup" "$site"; nginx -t && systemctl reload nginx; exit 1
fi
REMOTE
}

case $1 in
    deploy-seed) seed ;;
    deploy-bin) publish "$2" ;;
    deploy-site) site; chart_preload ;;
    deploy-chart-preload) chart_preload ;;
    *) exit 2 ;;
esac
