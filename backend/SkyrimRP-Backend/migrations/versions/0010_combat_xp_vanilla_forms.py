"""combat xp — base_form_desc + reference overrides for vanilla NPCs

Revision ID: 0010_combat_xp_vanilla_forms
Revises: 0009_progression_allocation
Create Date: 2026-08-11
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0010_combat_xp_vanilla_forms"
down_revision = "0009_progression_allocation"
branch_labels = None
depends_on = None

# Seeds: base FormDesc (lowercase hex:plugin) → XP. Sem regra = 0 XP.
_BASE_FORM_SEEDS = (
    # Draugr family (Enc*)
    ("draugr", "Draugr", "387c8:skyrim.esm", 20, 0),
    ("draugr_female", "Draugr", "387c9:skyrim.esm", 20, 0),
    ("draugr_restless", "Draugr Restless", "3b54b:skyrim.esm", 35, 0),
    ("draugr_wight", "Draugr Wight", "3b54c:skyrim.esm", 60, 0),
    ("draugr_scourge", "Draugr Scourge", "3b54e:skyrim.esm", 90, 0),
    ("draugr_deathlord", "Draugr Deathlord", "3b54d:skyrim.esm", 150, 0),
    ("frostbite_spider_base", "Frostbite Spider", "23aaa:skyrim.esm", 30, 0),
    ("frostbite_spider_giant", "Giant Frostbite Spider", "23aab:skyrim.esm", 100, 0),
)

# Reference overrides (Bleak Falls boss example — FormID may need in-game verification)
_REF_OVERRIDE_SEEDS = (
    # placeholder editor-style key; replace with real ACHR FormDesc when verified
    # ("xxxxxx:skyrim.esm", "Bleak Falls Draugr Overlord", 500, 0),
)


def upgrade() -> None:
    op.add_column(
        "combat_xp_rewards",
        sa.Column("base_form_desc", sa.String(length=128), nullable=True),
    )
    op.add_column(
        "combat_xp_rewards",
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )
    op.create_index(
        "ix_combat_xp_rewards_base_form_desc",
        "combat_xp_rewards",
        ["base_form_desc"],
        unique=True,
    )

    op.create_table(
        "combat_xp_reference_overrides",
        sa.Column("reference_form_desc", sa.String(length=128), primary_key=True),
        sa.Column("display_name", sa.String(length=128), nullable=True),
        sa.Column("base_xp", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("xp_per_level", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()")),
    )

    rewards = sa.table(
        "combat_xp_rewards",
        sa.column("template_id", sa.String),
        sa.column("display_name", sa.String),
        sa.column("base_form_desc", sa.String),
        sa.column("base_xp", sa.Integer),
        sa.column("xp_per_level", sa.Integer),
        sa.column("enabled", sa.Boolean),
    )
    op.bulk_insert(
        rewards,
        [
            {
                "template_id": tid,
                "display_name": name,
                "base_form_desc": form,
                "base_xp": xp,
                "xp_per_level": per,
                "enabled": True,
            }
            for tid, name, form, xp, per in _BASE_FORM_SEEDS
        ],
    )

    if _REF_OVERRIDE_SEEDS:
        overrides = sa.table(
            "combat_xp_reference_overrides",
            sa.column("reference_form_desc", sa.String),
            sa.column("display_name", sa.String),
            sa.column("base_xp", sa.Integer),
            sa.column("xp_per_level", sa.Integer),
            sa.column("enabled", sa.Boolean),
        )
        op.bulk_insert(
            overrides,
            [
                {
                    "reference_form_desc": ref,
                    "display_name": name,
                    "base_xp": xp,
                    "xp_per_level": per,
                    "enabled": True,
                }
                for ref, name, xp, per in _REF_OVERRIDE_SEEDS
            ],
        )


def downgrade() -> None:
    op.drop_table("combat_xp_reference_overrides")
    op.drop_index("ix_combat_xp_rewards_base_form_desc", table_name="combat_xp_rewards")
    op.drop_column("combat_xp_rewards", "enabled")
    op.drop_column("combat_xp_rewards", "base_form_desc")
