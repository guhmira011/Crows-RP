"""authoritative character wallets and immutable economy ledger

Revision ID: 0007_economy_ledger
Revises: 0006_admin_foundation
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0018_economy_ledger"
down_revision = "0017_admin_foundation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    tx_type = postgresql.ENUM("CREDIT", "DEBIT", name="economy_transaction_type", create_type=False)
    tx_type.create(op.get_bind(), checkfirst=True)
    op.create_table(
        "character_wallets",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("character_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("currency", sa.String(32), nullable=False),
        sa.Column("balance", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("balance >= 0", name="ck_character_wallet_balance_nonnegative"),
        sa.UniqueConstraint("character_id", "currency", name="uq_character_wallet_currency"),
    )
    op.create_table(
        "economy_transactions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("character_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("currency", sa.String(32), nullable=False),
        sa.Column("transaction_type", tx_type, nullable=False),
        sa.Column("amount", sa.BigInteger(), nullable=False),
        sa.Column("balance_before", sa.BigInteger(), nullable=False),
        sa.Column("balance_after", sa.BigInteger(), nullable=False),
        sa.Column("source_type", sa.String(64), nullable=False),
        sa.Column("source_id", sa.String(128)),
        sa.Column("actor_account_id", sa.Uuid(), sa.ForeignKey("accounts.id", ondelete="SET NULL")),
        sa.Column("actor_character_id", sa.Uuid(), sa.ForeignKey("characters.id", ondelete="SET NULL")),
        sa.Column("reason", sa.String(500), nullable=False),
        sa.Column("idempotency_key", sa.String(128), nullable=False),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text())),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("amount > 0", name="ck_economy_transaction_amount_positive"),
        sa.UniqueConstraint("idempotency_key", name="uq_economy_transaction_idempotency"),
    )
    op.create_index("ix_economy_tx_character_created", "economy_transactions", ["character_id", "created_at"])
    op.create_index("ix_economy_tx_type_created", "economy_transactions", ["transaction_type", "created_at"])
    op.create_index("ix_economy_tx_source_created", "economy_transactions", ["source_type", "created_at"])
    op.create_index("ix_economy_tx_actor_created", "economy_transactions", ["actor_account_id", "created_at"])
    op.execute("""
      CREATE FUNCTION prevent_economy_ledger_mutation() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'economy_transactions is immutable'; END; $$ LANGUAGE plpgsql;
    """)
    op.execute("""
      CREATE TRIGGER trg_economy_ledger_immutable BEFORE UPDATE OR DELETE ON economy_transactions
      FOR EACH ROW EXECUTE FUNCTION prevent_economy_ledger_mutation();
    """)


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_economy_ledger_immutable ON economy_transactions")
    op.execute("DROP FUNCTION IF EXISTS prevent_economy_ledger_mutation")
    op.drop_table("economy_transactions")
    op.drop_table("character_wallets")
    postgresql.ENUM(name="economy_transaction_type").drop(op.get_bind(), checkfirst=True)
