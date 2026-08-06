# Admin Elevation

## Fluxo

1. Admin autenticado chama `POST /api/v1/admin/elevation` com senha.
2. API valida senha e grava token no Redis (`admin_elevation:{token}`, TTL 300s).
3. Ações críticas enviam `X-Admin-Elevation`.
4. Token não substitui access token; não é persistido em PG.

## Ações que exigem elevation

- Ban permanente
- Assign SUPERADMIN / gerenciar roles críticas
- Economy/inventory adjust (quando disponível)
- Manutenção / política launcher / revoke-all global

MFA: estrutura reservada no payload; não obrigatória nesta versão.
