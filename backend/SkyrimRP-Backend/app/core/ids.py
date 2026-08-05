from __future__ import annotations

from uuid import UUID

import uuid_utils


def new_uuid7() -> UUID:
    """Gera UUIDv7 (ordenação temporal). Fallback documentado: uuid_utils."""
    return UUID(str(uuid_utils.uuid7()))
