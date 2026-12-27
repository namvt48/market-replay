"""Dùng duy nhất relay OMP của người dùng và một tab nền có vòng đời hữu hạn."""
import json
import os
import re
import time
from contextlib import closing, contextmanager
from http.client import HTTPConnection, HTTPException
from pathlib import Path
from urllib.parse import urlsplit

from websockets.sync.client import connect

CHART = Path(__file__).with_name('chart.js').read_text()
WORKSPACE = 'https://trtrade1.xyz/workspace'


class Unavailable(RuntimeError):
    pass


def endpoint(folder: Path) -> str:
    active = set()
    for entry in folder.glob('*-*'):
        match = re.fullmatch(r'(\d{1,9})-(\d{1,5})', entry.name)
        if not match or not 1024 <= (port := int(match[2])) <= 65535:
            continue
        try:
            os.kill(int(match[1]), 0)
            with closing(HTTPConnection('127.0.0.1', port, timeout=2)) as http:
                http.request('GET', '/json/version')
                response = http.getresponse()
                if response.status != 200:
                    continue
                version = json.loads(response.read(8192))
        except (OSError, HTTPException, ValueError):
            continue  # File endpoint của lần chạy Brave trước có thể vẫn còn.
        if not isinstance(version, dict) or not version.get('ompRelayVersion'):
            continue
        address = version.get('webSocketDebuggerUrl', '')
        url = urlsplit(address)
        if url.scheme == 'ws' and url.netloc == f'127.0.0.1:{port}' and not url.query and not url.fragment:
            active.add(address)
    if len(active) != 1:
        raise Unavailable(f'Cần đúng một Brave OMP relay, hiện có {len(active)}')
    return active.pop()


class Chart:
    def __init__(self, socket):
        self.socket = socket
        self.seq = 0
        self.session = None

    def call(self, method: str, params: dict, timeout: int = 10) -> dict:
        self.seq += 1
        command = {'id': self.seq, 'method': method, 'params': params}
        if method == 'Runtime.evaluate':
            command['sessionId'] = self.session
        self.socket.send(json.dumps(command))
        deadline = time.monotonic() + timeout
        while (left := deadline - time.monotonic()) > 0:
            msg = json.loads(self.socket.recv(timeout=left))
            if msg.get('id') != self.seq:
                continue
            if 'error' in msg or msg.get('sessionId') != command.get('sessionId'):
                raise Unavailable(f'Relay từ chối {method}')
            return msg['result']
        raise TimeoutError(method)

    def read(self, feed: str = '', days: int | dict = 0) -> str:
        args = json.dumps({'feed': feed, 'days': days})
        response = self.call('Runtime.evaluate', {
            'expression': f'({CHART})({args})', 'returnByValue': True, 'awaitPromise': True,
        }, timeout=75 if feed == 'tickhist' else 45)
        value = response.get('result', {}).get('value')
        if not isinstance(value, str):
            raise Unavailable('Không đọc được chart trong Workspace')
        if value == 'login':
            raise Unavailable('Cần đăng nhập lại trtrade trong Brave')
        if value in ('http-401', 'http-403', 'http-429'):
            raise Unavailable('trtrade: ' + value)
        if value in ('stale', 'overflow', 'identity', 'oversize', 'invalid', 'timeout', 'disconnected'):
            raise Unavailable('trtrade: ' + value)
        if feed and not value.startswith('{'):
            raise Unavailable('Không có snapshot thị trường hợp lệ')
        return value

    def wait_ready(self) -> None:
        deadline = time.monotonic() + 45
        while time.monotonic() < deadline:
            if self.read() == 'ready':
                return
            time.sleep(1)
        raise Unavailable('Không có biểu đồ TrueVision đã tải trong Workspace')


@contextmanager
def workspace():
    address = endpoint(Path.home() / '.omp/browser-relay/endpoints')
    with connect(address, proxy=None, open_timeout=5, close_timeout=3, max_size=96 << 20) as socket:
        chart = Chart(socket)
        target = chart.call('Target.createTarget', {'url': WORKSPACE, 'background': True})['targetId']
        try:
            chart.session = chart.call('Target.attachToTarget', {'targetId': target, 'flatten': True})['sessionId']
            chart.wait_ready()
            yield chart
        finally:
            chart.call('Target.closeTarget', {'targetId': target})
