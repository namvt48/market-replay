"""Chạy bản đọc trtrade với journal riêng, giữ nguyên cửa sổ cho tới khi thoát."""
import fcntl
import os
from pathlib import Path

ROOT = Path.home() / '.local/state/market-replay/trtrade'


def main() -> None:
    os.umask(0o077)
    binary = Path('bin/replay-trtrade').resolve()
    if not binary.is_file():
        raise SystemExit('Cần make trtrade-build trước')
    with (ROOT / '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_SH)
        view = (ROOT / 'current').resolve(strict=True)
        if view.parent != ROOT.resolve() or not view.name.startswith('view-'):
            raise SystemExit('Cửa sổ không thuộc trtrade')
        marker = (view / '.trtrade').open()
        fcntl.flock(marker, fcntl.LOCK_SH)
        os.set_inheritable(marker.fileno(), True)
    address = '127.0.0.1:18745'
    env = dict(os.environ, DATA_DIR=str(view), HTTP_ADDR=address, DB_PATH=str(ROOT / 'player.db'))
    print(f'http://{address}  DATA_DIR={view}', flush=True)
    os.execve(binary, [str(binary)], env)


if __name__ == '__main__':
    main()
