"""
Bounded in-memory store for original uploaded document bytes, keyed by doc_id.

Used by the exporter to apply redactions directly on top of the user's original
PDF or DOCX so layout, fonts, tables, and styling are preserved intact.
"""
from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass
from threading import Lock
from typing import Optional


@dataclass(frozen=True)
class StoredSource:
    filename: str
    format: str
    content: bytes


_MAX_ITEMS = 40
_MAX_TOTAL_BYTES = 128 * 1024 * 1024  # 128 MB cap
_store: OrderedDict[str, StoredSource] = OrderedDict()
_total_bytes = 0
_lock = Lock()


def store_source_document(doc_id: str, filename: str, fmt: str, content: bytes) -> None:
    """Save the original uploaded bytes for `doc_id`, evicting oldest entries if needed."""
    global _total_bytes
    if not doc_id or not content or len(content) > _MAX_TOTAL_BYTES:
        return
    with _lock:
        if doc_id in _store:
            _total_bytes -= len(_store.pop(doc_id).content)
        _store[doc_id] = StoredSource(filename=filename, format=fmt.lower(), content=content)
        _total_bytes += len(content)
        while len(_store) > _MAX_ITEMS or _total_bytes > _MAX_TOTAL_BYTES:
            _, evicted = _store.popitem(last=False)
            _total_bytes -= len(evicted.content)


def get_source_document(doc_id: Optional[str]) -> Optional[StoredSource]:
    """Retrieve the original uploaded bytes for `doc_id`, or None if unavailable."""
    if not doc_id:
        return None
    with _lock:
        item = _store.get(doc_id)
        if item is not None:
            _store.move_to_end(doc_id)
        return item
