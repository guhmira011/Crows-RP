# Primeiro SUPERADMIN

Não há senha hardcoded no seed.

```bash
cd backend/SkyrimRP-Backend
python -m app.cli seed-rbac
python -m app.cli promote-superadmin --username <seu_user>
# ou: --email / --account-id
```

O comando:

- exige ambiente do servidor (acesso a DB);
- atribui role SUPERADMIN;
- registra `admin_actions`;
- não cria conta;
- não imprime secrets.

Listar roles: `python -m app.cli list-account-roles --username <user>`
