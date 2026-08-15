from __future__ import annotations

from datetime import timedelta
from uuid import UUID

from sqlalchemy import String, case, cast, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import ADMIN_ELEVATION_REQUIRED, INSUFFICIENT_FUNDS, AppError
from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.domain.permissions import PermissionCodes
from app.models import Account, Character, CharacterWallet, EconomyTransaction, EconomyTransactionType, EngineProfile
from app.schemas.admin_protocol import (
    AdminActionCode,
    InternalAdminEconomyActionRequest,
    InternalAdminEconomyActionResponse,
    InternalAdminEconomyReadRequest,
    InternalAdminEconomySnapshotResponse,
)
from app.services.admin_audit import AdminAuditService
from app.services.admin_authorization import AdminAuthorizationService
from app.services.admin_elevation import AdminElevationService
from app.services.admin_realtime import AdminRealtimePublisher


class EconomyService:
    CURRENCY = "GOLD"

    def __init__(self, db: AsyncSession, settings: Settings, authorization: AdminAuthorizationService,
                 elevation: AdminElevationService, audit: AdminAuditService,
                 realtime: AdminRealtimePublisher) -> None:
        self._db = db
        self._settings = settings
        self._authorization = authorization
        self._elevation = elevation
        self._audit = audit
        self._realtime = realtime

    async def get_balance(self, character_id: UUID) -> tuple[int, int]:
        wallet = await self._db.scalar(select(CharacterWallet).where(
            CharacterWallet.character_id == character_id, CharacterWallet.currency == self.CURRENCY))
        return (int(wallet.balance), wallet.revision) if wallet else (0, 0)

    async def synchronize_game_gold(self, character_id: UUID, observed_gold: int, *, initial: bool = False) -> int:
        """Espelha Gold001 real no ledger. No primeiro contato, importa o save existente."""
        if observed_gold < 0 or observed_gold > 2_000_000_000:
            raise AppError("ECONOMY_BALANCE_INVALID", "Quantidade de ouro inválida.", 422)
        wallet = await self._db.scalar(select(CharacterWallet).where(
            CharacterWallet.character_id == character_id,
            CharacterWallet.currency == self.CURRENCY,
        ).with_for_update())
        if wallet is not None and initial and wallet.revision > 0:
            return int(wallet.balance)
        before = int(wallet.balance) if wallet else 0
        if wallet is None:
            wallet = CharacterWallet(id=new_uuid7(), character_id=character_id, currency=self.CURRENCY,
                                     balance=before, revision=0)
            self._db.add(wallet)
            await self._db.flush()
        if before == observed_gold:
            await self._db.commit()
            return observed_gold
        tx_type = EconomyTransactionType.CREDIT if observed_gold > before else EconomyTransactionType.DEBIT
        amount = abs(observed_gold - before)
        wallet.balance = observed_gold
        wallet.revision += 1
        tx = EconomyTransaction(id=new_uuid7(), character_id=character_id, currency=self.CURRENCY,
            transaction_type=tx_type, amount=amount, balance_before=before, balance_after=observed_gold,
            source_type="SKYRIM_INITIAL_IMPORT" if initial else "SKYRIM_GAMEPLAY_SYNC",
            reason="Sincronização do ouro real do Skyrim",
            idempotency_key=f"skyrim-sync:{character_id}:{wallet.revision}:{observed_gold}",
            metadata_json={"source": "Gold001", "baseId": 15})
        self._db.add(tx)
        await self._db.commit()
        try:
            await self._realtime.publish(server_id=self._settings.game_server_id,
                event_type="economy:transaction:created", payload={"transactionId": str(tx.id),
                "characterId": str(character_id), "type": tx_type.value, "amount": amount,
                "balanceAfter": observed_gold, "currency": self.CURRENCY})
            await self._realtime.publish(server_id=self._settings.game_server_id,
                event_type="economy:balance:updated", payload={"characterId": str(character_id),
                "balance": observed_gold, "currency": self.CURRENCY, "revision": wallet.revision})
        except Exception:
            pass
        return observed_gold

    async def _wallet_for_update(self, character_id: UUID) -> CharacterWallet:
        query = select(CharacterWallet).where(
            CharacterWallet.character_id == character_id, CharacterWallet.currency == self.CURRENCY
        ).with_for_update()
        wallet = await self._db.scalar(query)
        if wallet:
            return wallet
        wallet = CharacterWallet(id=new_uuid7(), character_id=character_id, currency=self.CURRENCY, balance=0, revision=0)
        self._db.add(wallet)
        try:
            await self._db.flush()
            return wallet
        except IntegrityError:
            await self._db.rollback()
            wallet = await self._db.scalar(query)
            if wallet is None:
                raise
            return wallet

    async def mutate(self, request: InternalAdminEconomyActionRequest) -> InternalAdminEconomyActionResponse:
        auth = await self._authorization.authorize(request)
        tx_type = EconomyTransactionType.CREDIT if request.action == AdminActionCode.ECONOMY_CREDIT else EconomyTransactionType.DEBIT
        permission = PermissionCodes.ECONOMY_CREDIT if tx_type == EconomyTransactionType.CREDIT else PermissionCodes.ECONOMY_DEBIT
        if request.targetCharacterId is None:
            raise AppError("TARGET_NOT_FOUND", "Personagem alvo não informado.", 404)
        if not request.idempotencyKey:
            raise AppError("IDEMPOTENCY_KEY_REQUIRED", "Chave de idempotência obrigatória.", 422)

        existing = await self._db.scalar(select(EconomyTransaction).where(
            EconomyTransaction.idempotency_key == request.idempotencyKey))
        if existing:
            return self._response(request, existing, True, None)

        if request.amount >= self._settings.economy_admin_elevation_threshold:
            if not request.elevationPassword:
                await self._audit.log(actor_account_id=auth.actorAccountId, actor_character_id=auth.actorCharacterId,
                    actor_role_snapshot={"roles": auth.roles, "priority": auth.priority}, action_type=f"ECONOMY_{tx_type.value}",
                    result="denied", target_character_id=request.targetCharacterId, required_permission=permission,
                    reason=request.reason, request_id=request.requestId, idempotency_key=request.idempotencyKey,
                    server_id=request.serverId, game_session_id=request.gameSessionId, success=False,
                    error_code=ADMIN_ELEVATION_REQUIRED, metadata={"amount": request.amount, "currency": self.CURRENCY})
                await self._db.commit()
                raise AppError(ADMIN_ELEVATION_REQUIRED, "Reautenticação administrativa necessária.", 403)
            actor = await self._db.get(Account, auth.actorAccountId)
            if actor is None:
                raise AppError("INVALID_ADMIN_SESSION", "Sessão administrativa inválida.", 401)
            elevated = await self._elevation.create(actor, request.elevationPassword, scopes=[permission])
            await self._elevation.require(auth.actorAccountId, elevated["elevationToken"], scope=permission, consume=True)

        wallet = await self._wallet_for_update(request.targetCharacterId)
        # A segunda leitura ocorre após o lock da carteira: duas solicitações
        # simultâneas com a mesma chave nunca aplicam o saldo duas vezes.
        existing = await self._db.scalar(select(EconomyTransaction).where(
            EconomyTransaction.idempotency_key == request.idempotencyKey))
        if existing:
            return self._response(request, existing, True, None)
        before = int(wallet.balance)
        after = before + request.amount if tx_type == EconomyTransactionType.CREDIT else before - request.amount
        if after < 0:
            await self._db.rollback()
            await self._audit.log(actor_account_id=auth.actorAccountId, actor_character_id=auth.actorCharacterId,
                actor_role_snapshot={"roles": auth.roles, "priority": auth.priority}, action_type="ECONOMY_DEBIT",
                result="denied", target_character_id=request.targetCharacterId, required_permission=permission,
                reason=request.reason, request_id=request.requestId, idempotency_key=request.idempotencyKey,
                server_id=request.serverId, game_session_id=request.gameSessionId, success=False,
                error_code=INSUFFICIENT_FUNDS, metadata={"amount": request.amount, "available": before, "currency": self.CURRENCY})
            await self._db.commit()
            raise AppError(INSUFFICIENT_FUNDS, "Saldo insuficiente.", 409, {"available": before})
        wallet.balance = after
        wallet.revision += 1
        tx = EconomyTransaction(
            id=new_uuid7(), character_id=request.targetCharacterId, currency=self.CURRENCY,
            transaction_type=tx_type, amount=request.amount, balance_before=before, balance_after=after,
            source_type=f"ADMIN_{tx_type.value}", actor_account_id=auth.actorAccountId,
            actor_character_id=auth.actorCharacterId, reason=request.reason,
            idempotency_key=request.idempotencyKey,
            metadata_json={"requestId": request.requestId, "serverId": request.serverId},
        )
        self._db.add(tx)
        await self._audit.log(
            actor_account_id=auth.actorAccountId, actor_character_id=auth.actorCharacterId,
            actor_role_snapshot={"roles": auth.roles, "priority": auth.priority},
            action_type=f"ECONOMY_{tx_type.value}", result="success", target_character_id=request.targetCharacterId,
            required_permission=permission, reason=request.reason, request_id=request.requestId,
            idempotency_key=request.idempotencyKey, server_id=request.serverId, game_session_id=request.gameSessionId,
            metadata={"transactionId": str(tx.id), "amount": request.amount, "currency": self.CURRENCY,
                      "balanceBefore": before, "balanceAfter": after},
        )
        await self._db.commit()
        sequence = None
        try:
            event = await self._realtime.publish(server_id=request.serverId, event_type="economy:transaction:created",
                payload={"transactionId": str(tx.id), "characterId": str(tx.character_id), "type": tx_type.value,
                         "amount": tx.amount, "balanceAfter": after, "currency": self.CURRENCY})
            sequence = event.sequence
            await self._realtime.publish(server_id=request.serverId, event_type="economy:balance:updated",
                payload={"characterId": str(tx.character_id), "balance": after, "currency": self.CURRENCY,
                         "revision": wallet.revision})
            await self._realtime.publish(server_id=request.serverId, event_type="admin:economy:indicator:updated",
                payload={"reason": "transaction_created"})
        except Exception:
            pass
        return self._response(request, tx, False, sequence)

    @staticmethod
    def _response(request, tx, replay, sequence):
        return InternalAdminEconomyActionResponse(
            requestId=request.requestId, success=True, idempotentReplay=replay, transactionId=tx.id,
            targetCharacterId=tx.character_id, transactionType=tx.transaction_type.value,
            amount=tx.amount, balanceBefore=tx.balance_before, balanceAfter=tx.balance_after,
            eventSequence=sequence)

    async def snapshot(self, request: InternalAdminEconomyReadRequest) -> InternalAdminEconomySnapshotResponse:
        await self._authorization.authorize(request)
        since = utcnow() - timedelta(days=request.periodDays)
        today = utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
        circulation = int(await self._db.scalar(select(func.coalesce(func.sum(CharacterWallet.balance), 0))) or 0)
        agg = (await self._db.execute(select(
            func.coalesce(func.sum(EconomyTransaction.amount), 0),
            func.coalesce(func.sum(case((EconomyTransaction.transaction_type == EconomyTransactionType.CREDIT, EconomyTransaction.amount), else_=0)), 0),
            func.coalesce(func.sum(case((EconomyTransaction.transaction_type == EconomyTransactionType.DEBIT, EconomyTransaction.amount), else_=0)), 0),
            func.count(EconomyTransaction.id),
        ).where(EconomyTransaction.created_at >= since))).one()
        today_count = int(await self._db.scalar(select(func.count(EconomyTransaction.id)).where(EconomyTransaction.created_at >= today)) or 0)
        online_ids = set(request.onlineCharacterIds)
        character_filter = []
        if request.query:
            term = f"%{request.query.strip()}%"
            character_filter.append((Character.name.ilike(term)) | (cast(EngineProfile.profile_id, String).ilike(term)))
        if request.status == "ONLINE":
            character_filter.append(Character.id.in_(online_ids) if online_ids else Character.id.is_(None))
        elif request.status == "OFFLINE" and online_ids:
            character_filter.append(~Character.id.in_(online_ids))
        base_characters = (select(Character.id, Character.name, Character.last_played_at,
            func.coalesce(CharacterWallet.balance, 0).label("balance"),
            func.coalesce(CharacterWallet.revision, 0).label("revision"), EngineProfile.profile_id)
            .outerjoin(CharacterWallet, (CharacterWallet.character_id == Character.id) & (CharacterWallet.currency == self.CURRENCY))
            .outerjoin(EngineProfile, EngineProfile.character_id == Character.id)
            .where(*character_filter))
        total = int(await self._db.scalar(select(func.count()).select_from(base_characters.subquery())) or 0)
        character_rows = (await self._db.execute(base_characters.order_by(
            func.coalesce(CharacterWallet.balance, 0).desc(), Character.name, Character.id)
            .offset((request.page - 1) * request.pageSize).limit(request.pageSize))).all()
        rank_rows = (await self._db.execute(select(CharacterWallet, Character.name).join(Character, Character.id == CharacterWallet.character_id)
            .order_by(CharacterWallet.balance.desc(), CharacterWallet.character_id)
            .limit(5))).all()
        source_rows = (await self._db.execute(select(EconomyTransaction.source_type, func.count(), func.sum(EconomyTransaction.amount))
            .where(EconomyTransaction.created_at >= since).group_by(EconomyTransaction.source_type)
            .order_by(func.sum(EconomyTransaction.amount).desc()))).all()
        recent = (await self._db.execute(select(EconomyTransaction, Character.name).join(Character, Character.id == EconomyTransaction.character_id)
            .order_by(EconomyTransaction.created_at.desc()).limit(30))).all()
        return InternalAdminEconomySnapshotResponse(
            requestId=request.requestId, periodDays=request.periodDays,
            indicators={"circulation": circulation, "moved": int(agg[0]), "created": int(agg[1]),
                        "removed": int(agg[2]), "transactions": int(agg[3]), "transactionsToday": today_count},
            ranking=[{"characterId": str(w.character_id), "displayName": name, "balance": int(w.balance), "revision": w.revision} for w, name in rank_rows],
            characters=[{"characterId": str(row.id), "displayName": row.name,
                         "publicId": str(row.profile_id) if row.profile_id is not None else None,
                         "balance": int(row.balance), "revision": int(row.revision),
                         "online": row.id in online_ids,
                         "lastActivityAt": row.last_played_at.isoformat() if row.last_played_at else None}
                        for row in character_rows],
            charactersTotal=total, rankingTotal=total, page=request.page, pageSize=request.pageSize,
            sources=[{"sourceType": row[0], "transactions": int(row[1]), "volume": int(row[2] or 0)} for row in source_rows],
            recentActivity=[{"transactionId": str(tx.id), "characterId": str(tx.character_id), "displayName": name,
                             "type": tx.transaction_type.value, "amount": int(tx.amount), "balanceAfter": int(tx.balance_after),
                             "sourceType": tx.source_type, "createdAt": tx.created_at.isoformat(),
                             "suspicious": tx.amount >= self._settings.economy_suspicious_transaction_threshold}
                            for tx, name in recent])
