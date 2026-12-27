"""Kho khối nén bất biến trên SSH. Chỉ đổi manifest sau khi xác minh dữ liệu."""
import hashlib
import json
import os
import re
import shlex
import subprocess
import tempfile
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path

import zstandard as zstd

ROOT = "/srv/market-data/replay"
SSH = ["ssh", "-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes", "-oUpdateHostKeys=no",
       "-oForwardAgent=no", "-oClearAllForwardings=yes", "-oForwardX11=no", "-oControlPath=none",
       "-oConnectTimeout=10", "-oServerAliveInterval=20", "-oServerAliveCountMax=3"]
DIGEST = re.compile(r"[a-f0-9]{64}")
MAX_BLOCK = 64 << 20
MAX_CATALOG = 32 << 20
Catalog = dict[str, list]
CATALOGS = ('replay', 'flow', 'sources', 'trtrade', 'unified', 'fxdelta')


_socket: ContextVar[str | None] = ContextVar('market_sync_socket', default=None)


def ssh_host() -> str:
    host = os.environ.get('MARKET_REPLAY_SSH_HOST')
    if not host:
        host = (Path.home() / '.config/market-replay/ssh-host').read_text().strip()
    if not re.fullmatch(r'(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9_][A-Za-z0-9_.-]*', host):
        raise ValueError('Đích SSH không hợp lệ: dùng [user@]host hoặc SSH alias')
    return host


def _ssh() -> list[str]:
    socket = _socket.get()
    if not socket:
        return SSH
    return [SSH[0], '-S', socket, '-oControlMaster=auto', '-oControlPersist=45s', *SSH[1:]]


@contextmanager
def connection() -> Iterator[None]:
    # Socket chỉ dùng trong một thao tác; không tái sử dụng master của người dùng.
    with tempfile.TemporaryDirectory(dir='/tmp', prefix='mr-ssh-') as tmp:
        path = Path(tmp) / 'control'
        token = _socket.set(str(path))
        try:
            yield
        finally:
            _socket.reset(token)
            if path.is_socket():
                subprocess.run([SSH[0], '-S', str(path), '-O', 'exit', *SSH[1:], ssh_host()],
                               timeout=10, check=True, capture_output=True)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def validate(key: str, entry: list) -> None:
    if (not re.fullmatch(r"[a-zA-Z0-9_.-]+(?:/[a-zA-Z0-9_.-]+)+", key) or
            any(s.startswith('.') for s in key.split('/')) or len(key) > 256 or
            not isinstance(entry, list) or len(entry) != 3 or
            not isinstance(entry[0], str) or not DIGEST.fullmatch(entry[0]) or
            any(type(n) is not int or not 0 < n <= MAX_BLOCK for n in entry[1:])):
        raise ValueError(f"Khối không hợp lệ: {key!r}")


def decode(blob: bytes, entry: list) -> bytes:
    if (len(blob) != entry[1] or digest(blob) != entry[0] or
            zstd.frame_content_size(blob) != entry[2]):
        raise ValueError(f"Khối hỏng hoặc sai kích thước: {entry[0]}")
    return zstd.ZstdDecompressor().decompress(blob, max_output_size=entry[2], allow_extra_data=False)


def remote(command: str, payload: bytes = b"", timeout: int = 120) -> bytes:
    return subprocess.run([*_ssh(), ssh_host(), "set -eu; umask 077; " + command], input=payload,
                          stdout=subprocess.PIPE, timeout=timeout, check=True).stdout


def transfer(folder: Path, hashes: set[str], *, upload: bool) -> None:
    if not hashes:
        return
    if not all(DIGEST.fullmatch(h) for h in hashes):
        raise ValueError("Tên khối không hợp lệ")
    ends = [str(folder) + "/", f"{ssh_host()}:{ROOT}/objects/"]
    paths = "".join(f"{h}.zst\n" for h in sorted(hashes)).encode()
    subprocess.run(["rsync", "--timeout=180", "--checksum", "--partial-dir=.partial", "--files-from=-",
                    "--perms", "--chmod=F600,D700", "--rsync-path=nice -n 15 rsync", "-e", shlex.join(_ssh()),
                    "--", *(ends if upload else reversed(ends))], input=paths, check=True, timeout=14400)


def check_remote(hashes: set[str]) -> None:
    if not hashes:
        return
    if not all(DIGEST.fullmatch(h) for h in hashes):
        raise ValueError("Hash không hợp lệ")
    payload = "".join(f"{h}  {h}.zst\n" for h in sorted(hashes)).encode()
    remote(f'''test ! -L {ROOT}/objects; cd {ROOT}/objects
check=$(mktemp); trap 'unlink "$check"' EXIT
cat >"$check"
while read -r hash file; do test ! -L "$file"; test -f "$file"; done <"$check"
nice -n 15 sha256sum --quiet -c "$check"''', payload, 3600)


def _guard(name: str) -> str:
    if name not in CATALOGS:
        raise ValueError('Catalog không hợp lệ')
    return (f'test ! -L {ROOT}; test ! -L {ROOT}/objects; test ! -L {ROOT}/objects/.partial; '
            f'test ! -L {ROOT}/history; test ! -L {ROOT}/history/{name}; test ! -L {ROOT}/{name}.json; ')


def history(name: str) -> list[str]:
    """Đầu hiện hành trước, sau đó các revision bất biến theo thứ tự hash."""
    head, _ = load(name)
    data = remote(_guard(name) + f'''cd {ROOT}
if test -d history/{name}; then find history/{name} -maxdepth 1 -type f -name '*.json' -printf '%f\\n'; fi''')
    hashes = {line.removesuffix('.json') for line in data.decode().splitlines()}
    if not all(DIGEST.fullmatch(h) for h in hashes):
        raise ValueError('Tên revision không hợp lệ')
    return [head, *sorted(hashes - {head})]


def load(name: str, *, create: bool = False, revision: str | None = None) -> tuple[str, Catalog]:
    if revision is not None and (create or not DIGEST.fullmatch(revision)):
        raise ValueError('Revision không hợp lệ')
    setup = f"mkdir -p {ROOT}/objects; " if create else ""
    path = f'history/{name}/{revision}.json' if revision else f'{name}.json'
    # Catalog đời đầu chưa có history cho đến lần đổi manifest tiếp theo.
    fallback = f'if ! test -e "$file"; then file={name}.json; fi; ' if revision else ''
    raw = remote(_guard(name) + f'{setup}cd {ROOT}; file={path}; test ! -L "$file"; {fallback}'
                 f'if test -e "$file"; then test -f "$file"; test -s "$file"; head -c {MAX_CATALOG + 1} "$file"; fi')
    if revision and digest(raw) != revision:
        raise ValueError(f'Revision {name} không có hoặc sai checksum')
    if not raw and create:
        return "new", {}
    if len(raw) > MAX_CATALOG:
        raise ValueError("Catalog vượt giới hạn")
    if not raw:
        raise ValueError(f'Chưa có catalog {name} trên VPS')
    data = json.loads(raw)
    if not isinstance(data, dict) or data.get('version') != 1 or not isinstance(data.get('files'), dict):
        raise ValueError("Catalog không tương thích")
    for key, value in data['files'].items():
        validate(key, value)
    return digest(raw), data['files']


def publish(name: str, previous: str, entries: Catalog) -> str:
    if name not in CATALOGS or not (previous == 'new' or DIGEST.fullmatch(previous)):
        raise ValueError("Đích không hợp lệ")
    raw = json.dumps({'version': 1, 'files': entries}, separators=(',', ':'), sort_keys=True).encode()
    if len(raw) > MAX_CATALOG:
        raise ValueError("Catalog vượt giới hạn")
    revision = digest(raw)
    remote(_guard(name) + f"""cd {ROOT}; test ! -L .publish.lock; exec 9>>.publish.lock; flock -w 15 9
old=new
if test -f {name}.json; then old=$(sha256sum {name}.json); old=${{old%% *}}; fi
test "$old" = {previous} || {{ echo 'Catalog đã thay đổi; chạy lại sync' >&2; exit 1; }}
tmp=$(mktemp .manifest.XXXXXXXX); trap 'unlink "$tmp"' EXIT
cat >"$tmp"
printf '%s  %s\n' {revision} "$tmp" | sha256sum --quiet -c -
mkdir -p history/{name}
preserve() {{
    file=history/{name}/$1.json
    test ! -L "$file"
    if test -e "$file"; then
        test -f "$file"
        printf '%s  %s\\n' "$1" "$file" | sha256sum --quiet -c -
    else
        saved=$(mktemp history/{name}/.save-XXXXXXXX)
        cp --reflink=auto "$2" "$saved"
        mv -T "$saved" "$file"
    fi
}}
if test "$old" != new; then preserve "$old" {name}.json; fi
preserve {revision} "$tmp"
mv -T "$tmp" {name}.json; trap - EXIT""", raw)
    return revision


def push(name: str, parts: Iterable[tuple[str, bytes]], *, replace_prefixes: tuple[str, ...] = ()) -> str:
    base, old = load(name, create=True)
    files = {k: v for k, v in old.items() if not k.startswith(replace_prefixes)}
    compressor = zstd.ZstdCompressor(level=3, write_checksum=True)
    pending: set[str] = set()
    changed: Catalog = {}
    seen: set[str] = set()
    total = batch = 0
    with tempfile.TemporaryDirectory(prefix="market-push-") as tmp:
        stage = Path(tmp)
        for key, data in parts:
            if key in seen:
                raise ValueError(f"Trùng partition {key}")
            seen.add(key)
            blob = compressor.compress(data)
            h = digest(blob)
            entry = [h, len(blob), len(data)]
            validate(key, entry)
            files[key] = entry
            if old.get(key) == entry:
                continue
            if key in old and key.startswith(('bars/', 'flow/')):
                changed[key] = old[key]
            if h in pending:
                continue
            (stage / f"{h}.zst").write_bytes(blob)
            pending.add(h)
            total += len(blob)
            batch += len(blob)
            if batch >= 256 << 20:
                _flush_checked(stage, pending, changed, files)
                batch = 0
                print(f"{name}: verified {total:,} compressed bytes, {len(seen)} entries", flush=True)
        if not seen:
            raise ValueError(f"Không có dữ liệu {name} trong phạm vi này")
        for key in old:
            if key not in seen and name in ('unified', 'fxdelta'):
                raise ValueError(f'Thiếu partition lịch sử: {key}')
            if key not in seen and (name == 'trtrade' or key not in files) and key.startswith(('bars/', 'flow/', 'trtrade/')):
                raise ValueError(f'Thiếu partition lịch sử: {key}')
        _flush_checked(stage, pending, changed, files)
    revision = publish(name, base, files) if files != old else base
    print(f"{name}: {len(files)} entries, changed bytes={total}, revision={revision}", flush=True)
    return revision


def _flush_checked(stage: Path, pending: set[str], changed: Catalog, files: Catalog) -> None:
    if changed:
        from .protection import require_containment
        from .pull import Cache
        with tempfile.TemporaryDirectory(dir=stage) as work:
            cache = Cache(Path(work))
            cache.fetch(changed)
            for key, previous in changed.items():
                entry = files[key]
                incoming = decode((stage / f'{entry[0]}.zst').read_bytes(), entry)
                require_containment(key, cache.read(previous), incoming)
        changed.clear()
    flush(stage, pending)


def flush(stage: Path, pending: set[str]) -> None:
    transfer(stage, pending, upload=True)
    check_remote(pending)
    for h in pending:
        (stage / f"{h}.zst").unlink()
    pending.clear()
