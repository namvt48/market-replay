import json
from decimal import Decimal

import pytest

from truevision_reference import compile_rows, install


ROW = [1796224200, Decimal('27410.5'), 27422, Decimal('27398.75'), Decimal('27407.25'), 1857]


def test_equal_overlaps_are_unique_and_conflicting_values_are_rejected():
    single = compile_rows([[ROW]])
    assert compile_rows([[ROW], [ROW]]) == single
    with pytest.raises(ValueError, match='Conflicting'):
        compile_rows([[ROW], [[*ROW[:-1], 10]]])
    with pytest.raises(ValueError, match='Invalid NQ OHLC'):
        compile_rows([[[*ROW[:4], Decimal('27407.26'), ROW[-1]]]])


def test_install_never_changes_nq_and_rejects_a_different_reference(tmp_path):
    (tmp_path / 'bin').mkdir()
    (tmp_path / 'meta').mkdir()
    market = {'symbol': 'NQ', 'tickSize': 0.25, 'ranges': {}}
    meta = tmp_path / 'meta/symbols.json'
    meta.write_text(json.dumps([market]))
    nq = tmp_path / 'bin/NQ.1m.bin'
    nq.write_bytes(b'original')
    data = compile_rows([[ROW]])
    install(tmp_path, *data)
    frozen = meta.read_bytes()
    install(tmp_path, *data)
    with pytest.raises(ValueError, match='conflicting reference dataset'):
        install(tmp_path, *compile_rows([[[*ROW[:-1], 10]]]))
    assert meta.read_bytes() == frozen
    assert nq.read_bytes() == b'original'
    assert json.loads(frozen)[0] == market
    assert json.loads(frozen)[1]['symbol'] == 'NQTV'
