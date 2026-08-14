"""Rotas player do Trade System."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import AuthContext, get_character_service, get_current_auth, get_trade_service
from app.core.errors import AppError
from app.database.session import get_db
from app.domain.inventory.enums import CreatedByType
from app.domain.inventory.errors import (
    TRADE_NOT_FOUND,
    TRADE_NOT_PARTICIPANT,
    InventoryError,
)
from app.schemas.trade import (
    TradeConfirmRequest,
    TradeCreateRequest,
    TradeItemMutationRequest,
    TradeItemRemoveRequest,
    TradeSnapshotResponse,
)
from app.services.character import CharacterService
from app.services.inventory.transactions import InventoryOperationActor
from app.services.trade import TradeService

router = APIRouter(prefix="/api/v1/characters", tags=["trade"])


def _actor(character_id: UUID) -> InventoryOperationActor:
    return InventoryOperationActor(created_by_type=CreatedByType.PLAYER, created_by_id=str(character_id))


def _raise_trade(exc: InventoryError) -> None:
    status = 400
    if exc.code == TRADE_NOT_FOUND:
        status = 404
    elif exc.code == TRADE_NOT_PARTICIPANT:
        status = 403
    raise AppError(exc.code, str(exc), status_code=status) from exc


@router.post("/{character_id}/trades", response_model=TradeSnapshotResponse)
async def create_trade(
    character_id: UUID,
    body: TradeCreateRequest,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: TradeService = Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    try:
        result = await service.request(
            character_a_id=character_id,
            character_b_id=body.targetCharacterId,
            actor=_actor(character_id),
            idempotency_key=body.idempotencyKey,
        )
    except InventoryError as exc:
        _raise_trade(exc)
    await db.commit()
    return result


@router.get("/{character_id}/trades/{session_id}", response_model=TradeSnapshotResponse)
async def get_trade(
    character_id: UUID,
    session_id: UUID,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: TradeService = Depends(get_trade_service),
):
    await characters.get_owned(auth.account_id, character_id)
    try:
        return await service.snapshot(session_id, character_id)
    except InventoryError as exc:
        _raise_trade(exc)


@router.post("/{character_id}/trades/{session_id}/accept", response_model=TradeSnapshotResponse)
async def accept_trade(
    character_id: UUID,
    session_id: UUID,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: TradeService = Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    try:
        result = await service.accept(session_id, character_id)
    except InventoryError as exc:
        _raise_trade(exc)
    await db.commit()
    return result


@router.post("/{character_id}/trades/{session_id}/decline", response_model=TradeSnapshotResponse)
async def decline_trade(
    character_id: UUID,
    session_id: UUID,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: TradeService = Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    try:
        result = await service.decline(session_id, character_id)
    except InventoryError as exc:
        _raise_trade(exc)
    await db.commit()
    return result


@router.post("/{character_id}/trades/{session_id}/items", response_model=TradeSnapshotResponse)
async def add_trade_item(
    character_id: UUID,
    session_id: UUID,
    body: TradeItemMutationRequest,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: TradeService = Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    try:
        result = await service.add_item(
            session_id=session_id,
            character_id=character_id,
            item_id=body.itemId,
            quantity=body.quantity,
            expected_revision=body.revision,
            actor=_actor(character_id),
        )
    except InventoryError as exc:
        _raise_trade(exc)
    await db.commit()
    return result


@router.post("/{character_id}/trades/{session_id}/items/remove", response_model=TradeSnapshotResponse)
async def remove_trade_item(
    character_id: UUID,
    session_id: UUID,
    body: TradeItemRemoveRequest,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: TradeService = Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    try:
        result = await service.remove_item(
            session_id=session_id,
            character_id=character_id,
            item_id=body.itemId,
            quantity=body.quantity,
            expected_revision=body.revision,
            actor=_actor(character_id),
        )
    except InventoryError as exc:
        _raise_trade(exc)
    await db.commit()
    return result


@router.post("/{character_id}/trades/{session_id}/confirm", response_model=TradeSnapshotResponse)
async def confirm_trade(
    character_id: UUID,
    session_id: UUID,
    body: TradeConfirmRequest,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: TradeService = Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    try:
        result = await service.confirm(
            session_id=session_id,
            character_id=character_id,
            revision=body.revision,
            actor=_actor(character_id),
        )
    except InventoryError as exc:
        _raise_trade(exc)
    # COMMIT do settlement ANTES da projeção runtime (DB é autoridade).
    await db.commit()
    if result.get("pendingSyncCharacterIds"):
        result = await service.sync_settlement_projections(result)
        # Persiste marcas REQUIRES_RECONCILIATION se a projeção falhou.
        await db.commit()
    return result


@router.post("/{character_id}/trades/{session_id}/cancel", response_model=TradeSnapshotResponse)
async def cancel_trade(
    character_id: UUID,
    session_id: UUID,
    auth: AuthContext = Depends(get_current_auth),
    characters: CharacterService = Depends(get_character_service),
    service: TradeService = Depends(get_trade_service),
    db: AsyncSession = Depends(get_db),
):
    await characters.get_owned(auth.account_id, character_id)
    try:
        result = await service.cancel(session_id, character_id)
    except InventoryError as exc:
        _raise_trade(exc)
    await db.commit()
    return result
