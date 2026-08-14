"""dungeon combat XP — seed Crows templates, ignore open-world values in app

Revision ID: 0016_dungeon_combat_xp
Revises: 0015_party_system
Create Date: 2026-08-13

Upsert dos templates de dungeon a partir de
integration/crows-monsters/config/monsters/templates.json.
Não altera base_form_desc (unique com seeds vanilla 0010/0011).
Também corrige spider 500 → 45 (valor de teste).
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

from app.models.combat import DUNGEON_COMBAT_XP_REWARDS

revision = "0016_dungeon_combat_xp"
down_revision = "0015_party_system"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    for template_id, display_name, base_xp, xp_per_level in DUNGEON_COMBAT_XP_REWARDS:
        conn.execute(
            sa.text(
                """
                INSERT INTO combat_xp_rewards
                    (template_id, display_name, base_xp, xp_per_level, enabled, created_at, updated_at)
                VALUES
                    (:tid, :name, :xp, :per, true, now(), now())
                ON CONFLICT (template_id) DO UPDATE SET
                    display_name = EXCLUDED.display_name,
                    base_xp = EXCLUDED.base_xp,
                    xp_per_level = EXCLUDED.xp_per_level,
                    enabled = true,
                    updated_at = now()
                """
            ),
            {"tid": template_id, "name": display_name, "xp": base_xp, "per": xp_per_level},
        )


def downgrade() -> None:
    conn = op.get_bind()
    conn.execute(
        sa.text(
            """
            UPDATE combat_xp_rewards
            SET base_xp = 500, xp_per_level = 0, updated_at = now()
            WHERE template_id = 'spider'
            """
        )
    )
    dungeon_only = (
        "atronach_flame",
        "atronach_frost",
        "atronach_storm",
        "bear",
        "cave_bear",
        "chaurus",
        "chaurus_reaper",
        "dwarven_centurion",
        "dwarven_sphere",
        "dwarven_sphere_guardian",
        "dwarven_spider",
        "dwarven_spider_guardian",
        "dwarven_spider_worker",
        "falmer",
        "falmer_gloom",
        "falmer_night",
        "falmer_shadow",
        "falmer_skulker",
        "forsworn",
        "frost_troll",
        "giant_spider",
        "ice_wolf",
        "sabre_cat",
        "snow_bear",
        "snow_sabre_cat",
        "spriggan",
        "troll",
    )
    conn.execute(
        sa.text("DELETE FROM combat_xp_rewards WHERE template_id = ANY(:ids)"),
        {"ids": list(dungeon_only)},
    )
