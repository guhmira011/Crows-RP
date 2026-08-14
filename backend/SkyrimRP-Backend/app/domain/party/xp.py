"""Divisão determinística de XP de combate entre membros elegíveis."""

from __future__ import annotations

from uuid import UUID


def split_combat_xp(
    total: int,
    eligible_ids: list[UUID],
    killer_id: UUID,
) -> list[tuple[UUID, int]]:
    """
    Divide `total` em inteiros cuja soma é `total`.
    Ordem: killer primeiro, depois os demais na ordem recebida (joined_at).
    Remainder vai para o início da lista (killer).
    """
    ordered: list[UUID] = []
    seen: set[UUID] = set()
    if killer_id in eligible_ids:
        ordered.append(killer_id)
        seen.add(killer_id)
    for cid in eligible_ids:
        if cid in seen:
            continue
        ordered.append(cid)
        seen.add(cid)
    n = len(ordered)
    if n == 0 or total <= 0:
        return []
    base = total // n
    remainder = total % n
    return [(cid, base + (1 if i < remainder else 0)) for i, cid in enumerate(ordered)]
