"""combat xp — bandits/vampires/fauna seeds + animal base_form_desc

Revision ID: 0011_combat_xp_bandits_vampires
Revises: 0010_combat_xp_vanilla_forms
Create Date: 2026-08-11

Nota: NPCs vanilla sem regra específica já recebem VANILLA_DEFAULT (25 XP)
via CombatService. Esta migration só tipifica forms já observados / animais Crows.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0011_combat_xp_bandits_vampires"
down_revision = "0010_combat_xp_vanilla_forms"
branch_labels = None
depends_on = None

# Forms observados em dungeon/interior nos logs locais (hostile Enc*).
# Ajuste fino depois com EditorID real; default 25 cobre o resto.
_HOSTILE_SEEDS = (
    # Bleak Falls / bandit-ish (cell 43fab)
    ("bandit_43fab_1b0ef", "Bandit", "1b0ef:skyrim.esm", 40, 0),
    ("bandit_43fab_d2968", "Bandit", "d2968:skyrim.esm", 40, 0),
    ("bandit_43fab_1b0eb", "Bandit", "1b0eb:skyrim.esm", 45, 0),
    ("bandit_43fab_15be5", "Bandit Archer", "15be5:skyrim.esm", 40, 0),
    # Interior 1528c (hostiles observados)
    ("bandit_1528c_4a04e", "Bandit", "4a04e:skyrim.esm", 40, 0),
    ("bandit_1528c_2ab87", "Bandit", "2ab87:skyrim.esm", 40, 0),
    ("bandit_1528c_2ab89", "Bandit", "2ab89:skyrim.esm", 40, 0),
    ("bandit_1528c_c7410", "Bandit", "c7410:skyrim.esm", 40, 0),
    ("bandit_1528c_4a59a", "Bandit", "4a59a:skyrim.esm", 45, 0),
    ("bandit_1528c_567c8", "Bandit", "567c8:skyrim.esm", 40, 0),
    ("bandit_1528c_6f83a", "Bandit", "6f83a:skyrim.esm", 40, 0),
    ("bandit_1528c_6f83e", "Bandit", "6f83e:skyrim.esm", 40, 0),
    ("bandit_1528c_bf7b3", "Bandit", "bf7b3:skyrim.esm", 40, 0),
    ("bandit_1528c_bf7b6", "Bandit", "bf7b6:skyrim.esm", 45, 0),
)

# Anexar base_form_desc aos templates Crows de fauna (exterior).
# spider (23aaa) já existe como frostbite_spider_base na 0010 — unique.
_ANIMAL_BASE_FORMS = (
    ("wolf", "23abe:skyrim.esm"),
    ("skeever", "23ab7:skyrim.esm"),
    ("mudcrab", "e4010:skyrim.esm"),
)


def upgrade() -> None:
    rewards = sa.table(
        "combat_xp_rewards",
        sa.column("template_id", sa.String),
        sa.column("display_name", sa.String),
        sa.column("base_form_desc", sa.String),
        sa.column("base_xp", sa.Integer),
        sa.column("xp_per_level", sa.Integer),
        sa.column("enabled", sa.Boolean),
    )

    conn = op.get_bind()
    existing = {
        row[0]
        for row in conn.execute(sa.text("SELECT template_id FROM combat_xp_rewards")).fetchall()
    }
    existing_forms = {
        row[0]
        for row in conn.execute(
            sa.text(
                "SELECT base_form_desc FROM combat_xp_rewards WHERE base_form_desc IS NOT NULL"
            )
        ).fetchall()
    }

    to_insert = []
    for tid, name, form, xp, per in _HOSTILE_SEEDS:
        if tid in existing or form in existing_forms:
            continue
        to_insert.append(
            {
                "template_id": tid,
                "display_name": name,
                "base_form_desc": form,
                "base_xp": xp,
                "xp_per_level": per,
                "enabled": True,
            }
        )
        existing.add(tid)
        existing_forms.add(form)

    if to_insert:
        op.bulk_insert(rewards, to_insert)

    for tid, form in _ANIMAL_BASE_FORMS:
        if form in existing_forms:
            continue
        conn.execute(
            sa.text(
                """
                UPDATE combat_xp_rewards
                SET base_form_desc = :form
                WHERE template_id = :tid
                  AND (base_form_desc IS NULL OR base_form_desc = '')
                """
            ),
            {"form": form, "tid": tid},
        )
        existing_forms.add(form)


def downgrade() -> None:
    conn = op.get_bind()
    for tid, *_ in _HOSTILE_SEEDS:
        conn.execute(
            sa.text("DELETE FROM combat_xp_rewards WHERE template_id = :tid"),
            {"tid": tid},
        )
    for tid, _form in _ANIMAL_BASE_FORMS:
        conn.execute(
            sa.text(
                "UPDATE combat_xp_rewards SET base_form_desc = NULL WHERE template_id = :tid"
            ),
            {"tid": tid},
        )
