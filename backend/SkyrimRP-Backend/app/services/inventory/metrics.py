"""Contadores leves de inventário (sem dependência Prometheus)."""

from __future__ import annotations

from collections import defaultdict
from threading import Lock

_lock = Lock()
_counters: dict[str, int] = defaultdict(int)


def inc(name: str, amount: int = 1) -> None:
    with _lock:
        _counters[name] += amount


def get_all() -> dict[str, int]:
    with _lock:
        return dict(_counters)


def snapshot_for_logs() -> dict[str, int]:
    return get_all()
