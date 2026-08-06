"""Legacy placeholder — character_inventory (já aplicada no banco local).

Revision ID: 0003_character_inventory
Revises: 0002_rbac_admin
Create Date: 2026-08-06

Mantida para compatibilidade com databases que já têm alembic_version =
0003_character_inventory (tabela legado character_inventory).
"""

from __future__ import annotations

revision = "0003_character_inventory"
down_revision = "0002_rbac_admin"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Já aplicada em ambientes existentes; no-op para novas instalações que
    # passarem por stamp/chain. A tabela legado character_inventory não é
    # usada pelo Inventory Service (Fases 1–3).
    pass


def downgrade() -> None:
    pass
