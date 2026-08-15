from __future__ import annotations

from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import TARGET_NOT_FOUND, VALIDATION_ERROR, AppError
from app.domain.inventory.enums import CreatedByType
from app.domain.permissions import RoleCodes
from app.models import Character
from app.models.inventory import (
    InventoryCommandRow,
    InventoryCommandStatusDb,
    InventoryItemCatalog,
    InventoryTransactionRow,
    InventoryTransactionStatusDb,
)
from app.schemas.admin_protocol import (
    AdminActionCode,
    AdminInventoryCatalogItemOut,
    AdminInventoryItemOut,
    AdminInventorySnapshotOut,
    InternalAdminAuthorizeRequest,
    InternalAdminInventoryActionRequest,
    InternalAdminInventoryActionResponse,
    InternalAdminInventoryCatalogResponse,
    InternalAdminInventorySnapshotResponse,
)
from app.services.admin_authorization import AdminAuthorizationService
from app.services.admin_realtime import AdminRealtimePublisher
from app.services.inventory.catalog import ItemCatalogService
from app.services.inventory.query import InventoryQueryService
from app.services.inventory.transactions import InventoryOperationActor, InventoryTransactionService


class AdminInventoryService:
    def __init__(
        self,
        db: AsyncSession,
        authorization: AdminAuthorizationService,
        query: InventoryQueryService,
        transactions: InventoryTransactionService,
        catalog: ItemCatalogService,
        realtime: AdminRealtimePublisher,
    ) -> None:
        self._db = db
        self._authorization = authorization
        self._query = query
        self._transactions = transactions
        self._catalog = catalog
        self._realtime = realtime

    async def snapshot(self, request: InternalAdminAuthorizeRequest) -> InternalAdminInventorySnapshotResponse:
        await self._authorization.authorize(request)
        if request.targetCharacterId is None:
            raise AppError(TARGET_NOT_FOUND, "Personagem alvo não informado.", status_code=404)
        character = await self._db.get(Character, request.targetCharacterId)
        if character is None:
            raise AppError(TARGET_NOT_FOUND, "Personagem alvo não encontrado.", status_code=404)
        snap = await self._query.get_character_inventory(character.id, prefer_live=True)
        commands = list((await self._db.scalars(select(InventoryCommandRow).where(
            InventoryCommandRow.character_id == character.id,
            InventoryCommandRow.status.in_([InventoryCommandStatusDb.PENDING, InventoryCommandStatusDb.QUEUED]),
        ))).all())
        reconciliation = await self._db.scalar(select(InventoryTransactionRow.id).where(
            or_(InventoryTransactionRow.source_character_id == character.id, InventoryTransactionRow.target_character_id == character.id),
            InventoryTransactionRow.status == InventoryTransactionStatusDb.REQUIRES_RECONCILIATION,
        ).limit(1))
        items: list[AdminInventoryItemOut] = []
        for entry in snap.items:
            catalog = await self._catalog.resolve(entry.base_id, plugin_name=entry.plugin_name)
            items.append(AdminInventoryItemOut(
                baseId=entry.base_id,
                displayName=entry.display_name or catalog.display_name or f"Item 0x{entry.base_id:08X}",
                quantity=entry.quantity,
                itemType=catalog.item_type,
                weight=catalog.weight,
                baseValue=catalog.base_value,
                pluginName=catalog.plugin_name or entry.plugin_name,
                editorId=catalog.editor_id or entry.editor_id,
                formIdHex=f"{entry.base_id:08X}",
                equipped=entry.is_equipped,
                unknown=catalog.is_unknown,
                adminOnly=catalog.admin_only,
            ))
        capabilities = snap.metadata.get("capabilities", {}) if snap.metadata else {}
        return InternalAdminInventorySnapshotResponse(
            requestId=request.requestId,
            snapshot=AdminInventorySnapshotOut(
                characterId=character.id,
                displayName=character.name,
                online=snap.online,
                revision=snap.revision,
                source=snap.source.value,
                capturedAt=snap.captured_at.isoformat() if snap.captured_at else None,
                items=items,
                pendingCommands=len(commands),
                requiresReconciliation=reconciliation is not None,
                canDetectItemEvents=bool(capabilities.get("canDetectItemEvents", False)),
            ),
        )

    async def catalog(self, request: InternalAdminAuthorizeRequest, q: str | None, limit: int) -> InternalAdminInventoryCatalogResponse:
        await self._authorization.authorize(request)
        limit = max(1, min(limit, 100))
        stmt = select(InventoryItemCatalog)
        if q and q.strip():
            needle = f"%{q.strip().lower()}%"
            stmt = stmt.where(or_(
                InventoryItemCatalog.display_name.ilike(needle),
                InventoryItemCatalog.editor_id.ilike(needle),
                InventoryItemCatalog.item_type.ilike(needle),
            ))
        rows = list((await self._db.scalars(stmt.order_by(InventoryItemCatalog.display_name).limit(limit))).all())
        items = [AdminInventoryCatalogItemOut(
            baseId=int(row.base_id), displayName=row.display_name, itemType=row.item_type,
            weight=row.weight, baseValue=row.base_value, pluginName=row.plugin_name,
            editorId=row.editor_id, adminOnly=row.admin_only,
        ) for row in rows]
        if len(items) < limit:
            seen = {item.baseId for item in items}
            for row in self._catalog.search(q, limit=limit):
                base_id = int(row["baseId"])
                if base_id in seen:
                    continue
                items.append(AdminInventoryCatalogItemOut(
                    baseId=base_id, displayName=str(row["name"]), itemType=str(row.get("category") or "Misc"),
                    pluginName="Skyrim.esm",
                ))
                if len(items) >= limit:
                    break
        return InternalAdminInventoryCatalogResponse(requestId=request.requestId, items=items)

    async def mutate(self, request: InternalAdminInventoryActionRequest) -> InternalAdminInventoryActionResponse:
        authorization = await self._authorization.authorize(request)
        if request.targetCharacterId is None:
            raise AppError(TARGET_NOT_FOUND, "Personagem alvo não informado.", status_code=404)
        # A rota admin so conhece baseId (sem pluginName no schema): busca direta
        # na tabela, sem exigir match de plugin, ao contrario do resolve()
        # generico (que usa DEFAULT_PLUGIN quando plugin_name nao e informado).
        catalog_row = await self._db.scalar(
            select(InventoryItemCatalog).where(InventoryItemCatalog.base_id == request.baseId)
        )
        if catalog_row is None:
            item = await self._catalog.resolve(request.baseId)
            if item.is_unknown:
                raise AppError(VALIDATION_ERROR, "ITEM_NOT_CATALOGED", status_code=422)
            item_type = item.item_type
            admin_only = False
        else:
            item_type = catalog_row.item_type
            admin_only = catalog_row.admin_only
        if request.action == AdminActionCode.INVENTORY_REMOVE and "QUEST" in (item_type or "").upper():
            raise AppError("QUEST_ITEM_REMOVAL_DENIED", "Remoção de item de quest bloqueada.", status_code=403)
        actor = InventoryOperationActor(
            created_by_type=CreatedByType.ADMIN,
            created_by_id=str(authorization.actorAccountId),
            account_id=authorization.actorAccountId,
            can_grant_admin_only=RoleCodes.SUPERADMIN in authorization.roles,
        )
        # Encaminha o pluginName real (quando conhecido) para o resolvedor
        # compartilhado do inventario, senao ele cai no DEFAULT_PLUGIN e nao
        # encontra itens custom cadastrados sob outro plugin (ex: CrowsRP.esp).
        item_ref = {"baseId": request.baseId}
        if catalog_row is not None and catalog_row.plugin_name:
            item_ref["pluginName"] = catalog_row.plugin_name
        try:
            if request.action == AdminActionCode.INVENTORY_GRANT:
                result = await self._transactions.grant_item(
                    character_id=request.targetCharacterId, item=item_ref, quantity=request.quantity,
                    actor=actor, reason=request.reason, idempotency_key=request.idempotencyKey or request.requestId,
                    correlation_id=request.requestId,
                )
            elif request.action == AdminActionCode.INVENTORY_REMOVE:
                result = await self._transactions.remove_item(
                    character_id=request.targetCharacterId, item=item_ref, quantity=request.quantity,
                    actor=actor, reason=request.reason, idempotency_key=request.idempotencyKey or request.requestId,
                    correlation_id=request.requestId, allow_remove_equipped=False,
                )
            else:
                raise AppError(VALIDATION_ERROR, "Ação de inventário inválida.", status_code=422)
        except ValueError as exc:
            raise AppError(VALIDATION_ERROR, str(exc), status_code=422) from exc
        except PermissionError as exc:
            raise AppError("PERMISSION_DENIED", str(exc), status_code=403) from exc
        await self._db.commit()
        event = None
        if not result.idempotent_replay:
            event = await self._realtime.publish(
                server_id=request.serverId,
                event_type="admin:inventory:changed",
                payload={
                    "requestId": request.requestId, "targetCharacterId": str(request.targetCharacterId),
                    "transactionId": str(result.transaction_id), "baseId": request.baseId,
                    "quantity": request.quantity, "operation": request.action.value, "status": result.status,
                },
            )
        return InternalAdminInventoryActionResponse(
            requestId=request.requestId, success=result.status in {"APPLIED", "QUEUED"},
            idempotentReplay=result.idempotent_replay, transactionId=result.transaction_id,
            status=result.status, targetCharacterId=request.targetCharacterId, baseId=request.baseId,
            previousQuantity=result.previous_quantity, currentQuantity=result.current_quantity,
            commandId=result.command_id, commandStatus=result.command_status,
            eventSequence=event.sequence if event else None,
        )
