from __future__ import annotations

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import CHARACTER_LIMIT_REACHED, CHARACTER_NOT_FOUND, CONFLICT, VALIDATION_ERROR, AppError
from app.core.ids import new_uuid7
from app.core.security_utils import utcnow
from app.models import Character, CharacterStatus, RefreshSession
from app.services.audit import AuditService


class CharacterService:
    def __init__(self, db: AsyncSession, settings: Settings, audit: AuditService) -> None:
        self._db = db
        self._settings = settings
        self._audit = audit

    async def list_for_account(self, account_id: UUID) -> list[Character]:
        result = await self._db.scalars(
            select(Character)
            .where(
                Character.account_id == account_id,
                Character.status != CharacterStatus.archived,
            )
            .order_by(Character.slot_number)
        )
        return list(result)

    async def get_owned(self, account_id: UUID, character_id: UUID) -> Character:
        character = await self._db.get(Character, character_id)
        if character is None or character.account_id != account_id or character.status == CharacterStatus.archived:
            raise AppError(CHARACTER_NOT_FOUND, "Personagem não encontrado.", status_code=404)
        return character

    async def create(self, account_id: UUID, name: str, slot_number: int, ip_hash: str | None) -> Character:
        name_n = name.strip()
        if len(name_n) < 2 or len(name_n) > 32:
            raise AppError(VALIDATION_ERROR, "Nome inválido.", status_code=422)
        if slot_number < 1 or slot_number > self._settings.max_characters_per_account:
            raise AppError(VALIDATION_ERROR, "Slot inválido.", status_code=422)

        # lock da conta via SELECT FOR UPDATE (não usar FOR UPDATE em aggregate)
        from app.models import Account

        account = await self._db.scalar(select(Account).where(Account.id == account_id).with_for_update())
        if account is None:
            raise AppError(CHARACTER_NOT_FOUND, "Conta não encontrada.", status_code=404)

        count = await self._db.scalar(
            select(func.count())
            .select_from(Character)
            .where(
                Character.account_id == account_id,
                Character.status != CharacterStatus.archived,
            )
        )
        if (count or 0) >= self._settings.max_characters_per_account:
            raise AppError(CHARACTER_LIMIT_REACHED, "Limite de personagens atingido.", status_code=409)

        slot_taken = await self._db.scalar(
            select(Character).where(
                Character.account_id == account_id,
                Character.slot_number == slot_number,
                Character.status != CharacterStatus.archived,
            )
        )
        if slot_taken:
            raise AppError(CONFLICT, "Slot já ocupado.", status_code=409)

        name_taken = await self._db.scalar(select(Character).where(func.lower(Character.name) == name_n.lower()))
        if name_taken:
            raise AppError(CONFLICT, "Nome de personagem já em uso.", status_code=409)

        character = Character(
            id=new_uuid7(),
            account_id=account_id,
            slot_number=slot_number,
            name=name_n,
            status=CharacterStatus.active,
            race="Nord",
            sex=0,
            appearance_data={},
            last_world_or_cell=0x3C,  # Tamriel — captura ao vivo spawn
            last_position_x=15232.0,
            last_position_y=-8337.0,
            last_position_z=-4128.0,
            last_angle_x=0.0,
            last_angle_y=0.0,
            last_angle_z=178.0,
            created_at=utcnow(),
            updated_at=utcnow(),
        )
        self._db.add(character)
        await self._audit.log(
            event_type="character_created",
            result="success",
            account_id=account_id,
            character_id=character.id,
            ip_hash=ip_hash,
            metadata={"slot": slot_number, "name": name_n},
        )
        # Progressão autoritativa: level 1 / 0 XP (lazy ensure também cobre personagens legados)
        from app.services.progression.experience_service import ExperienceService

        await ExperienceService(self._db).ensure_progression(character.id)
        await self._db.commit()
        await self._db.refresh(character)
        return character

    async def select(self, account_id: UUID, character_id: UUID, session: RefreshSession, ip_hash: str | None) -> Character:
        character = await self.get_owned(account_id, character_id)
        session.selected_character_id = character.id
        session.last_seen_at = utcnow()
        await self._audit.log(
            event_type="character_selected",
            result="success",
            account_id=account_id,
            character_id=character.id,
            session_id=session.id,
            ip_hash=ip_hash,
        )
        await self._db.commit()
        await self._db.refresh(character)
        return character

    async def archive(self, account_id: UUID, character_id: UUID, ip_hash: str | None) -> None:
        character = await self.get_owned(account_id, character_id)
        character.status = CharacterStatus.archived
        character.updated_at = utcnow()
        await self._audit.log(
            event_type="character_archived",
            result="success",
            account_id=account_id,
            character_id=character.id,
            ip_hash=ip_hash,
        )
        await self._db.commit()
