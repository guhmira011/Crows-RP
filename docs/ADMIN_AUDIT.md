# Auditoria administrativa

Tabela `admin_actions`:

- `actor_account_id`, `target_account_id`, `target_character_id`
- `action_type`, `required_permission`, `reason`, `result`
- `correlation_id`, `metadata_json`, `created_at`

Não registrar: senhas, tokens, GameTicket, service keys.  
Painel comum não altera/exclui auditoria.  
`GET /api/v1/admin/audit` exige `audit.read` (sensível: `audit.read_sensitive`).
