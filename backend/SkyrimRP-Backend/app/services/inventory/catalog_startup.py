"""Validação de catálogo no startup do backend."""

from __future__ import annotations

import logging

from app.domain.inventory.record_types import REQUIRED_BASE_ITEMS
from app.services.item_catalog_merge import merge_catalog, validate_catalog
from app.services.item_catalog import get_catalog_meta, reload_item_catalog

logger = logging.getLogger(__name__)


def validate_item_catalog_on_startup(*, strict: bool = False) -> list[str]:
    """Valida catálogo efetivo. Em strict=True levanta RuntimeError se inválido."""
    reload_item_catalog()
    root = merge_catalog()
    errors = validate_catalog(root)
    meta = get_catalog_meta()
    if errors:
        msg = f"item catalog validation failed: {'; '.join(errors[:8])}"
        if strict:
            raise RuntimeError(msg)
        logger.warning(msg)
    else:
        logger.info(
            "item catalog ok schema=%s items=%s sha=%s generated=%s",
            meta.get("schema_version"),
            (meta.get("stats") or {}).get("discovered"),
            meta.get("catalog_sha256"),
            meta.get("has_generated"),
        )
    for required in REQUIRED_BASE_ITEMS:
        items = {str(i.get("canonical_id")) for i in root.get("items") or []}
        if required not in items:
            err = f"required base item missing: {required}"
            errors.append(err)
            if strict:
                raise RuntimeError(err)
            logger.warning(err)
    return errors
