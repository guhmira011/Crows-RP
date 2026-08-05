# Secrets de produção

## Localização

```text
/opt/crows-rp/secrets/
  jwt_secret
  postgres_password
  game_server_service_key
  refresh_token_secret
  env.production
```

Permissões: diretório `0700`, arquivos `0600`.

Gerados pelo bootstrap (`openssl rand -hex 48`). **Não** sobrescreve existentes.

## Compose

Secrets Docker montados em `/run/secrets/*`.

Backend (produção):

| Arquivo | Variável |
|---------|----------|
| `jwt_secret` | `JWT_SECRET_FILE` |
| `refresh_token_secret` | `REFRESH_TOKEN_SECRET_FILE` |
| `game_server_service_key` | `GAME_SERVER_SERVICE_KEY_FILE` |
| `postgres_password` | `POSTGRES_PASSWORD_FILE` |

Fallback por variável de ambiente (`JWT_SECRET`, etc.) **apenas** para desenvolvimento local.

## Regras

- Nunca commitar secrets.
- Nunca passar valores secretos em argv do Actions.
- Nunca imprimir secrets em logs/relatórios.
- Rotação: substitua o arquivo e faça deploy (reinício do serviço).
