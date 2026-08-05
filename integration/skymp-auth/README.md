# SkyMP Auth Adapter (integration/skymp-auth)

Módulo externo de autenticação para o servidor SkyMP. **Não modifica** `upstream/skymp`.

## Responsabilidades

- Consumir Game Ticket via Internal API / confiar no master-compat GET sessions
- Manter `PlayerSessionRegistry` (userId → accountId/characterId/profileId)
- `mp.onLoginAttempt` — rejeitar profiles sem mapeamento
- Limpar registry no disconnect
- Kick sob política single-session

## Build

```bash
cd integration/skymp-auth
npm install
npm run build
```

## Deploy (runtime, sem tocar upstream sources)

1. Backend em `http://127.0.0.1:8080` com `offlineMode: false` no server-settings.
2. Apontar `master` para o backend e `masterKey` = `GAME_SERVER_ID`.
3. Carregar o gamemode compilado via `gamemodePath` ou `require` a partir do gamemode existente.

Variáveis de ambiente no processo do servidor:

```text
SKYRPR_API_BASE=http://127.0.0.1:8080
SKYRPR_SERVICE_KEY=<GAME_SERVER_SERVICE_KEY>
SKYRPR_SERVER_ID=skyrp-local-1
```

Ver `docs/SKYMP_ADAPTER.md` e `docs/SKYMP_EXTERNAL_AUTH_INTEGRATION.md`.
