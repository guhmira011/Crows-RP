# Player Join Diagnostic (Etapa 5)

Data: 2026-08-05  
SkyMP: `2d1ead30`  
Nível inicial (Etapa 4): `CONNECTED` (subnotificado)

## Conclusão

### Cenário A — PLAYER_JOINED confirmado (servidor)

Evidência objetiva no stdout do servidor, no mesmo instante do connect:

```text
Creating character ff000000
1 logged as 1
```

Isso corresponde a `spawn.ts`: `createActor` + `setUserActor` + `setRaceMenuOpen(true)` para personagem novo, após `spawnAllowed` do Login offline (`profileId: 1`).

Critério atendido: *“servidor registra criação/associação do actor do jogador”*.

**Não** há evidência clara de race menu concluído no cliente nem de segundo jogador / sync visual. Classificação fina:

| Nível | Status |
|-------|--------|
| CLIENT_STARTED | sim |
| CONNECTION_ATTEMPTED | sim |
| CONNECTED | sim |
| JOIN_FLOW_STARTED | sim |
| PLAYER_JOINED | **sim (servidor)** |
| Mundo jogável pós-race-menu | **não confirmado** |

## Fluxo esperado vs observado

| Esperado | Observado |
|----------|-----------|
| Connect | sim |
| loginWithSkympIo + profileId | sim (`logged as 1`) |
| Creating/Loading character | **Creating ff000000** |
| CreateActor / race menu no cliente | não logado de forma explícita |
| Permanência / spawn jogável | disconnect ~2 min depois |

Último evento confirmado: `1 logged as 1` (+ character create).  
Primeiro “buraco” de UX: confirmação cliente de race menu / post-appearance.

## Causa do falso “só CONNECTED” na Etapa 4

Os logs de character/login existiam mas não foram usados no relatório. Não era ausência de join no servidor.

Nota: o classificador antigo de `Test-LocalSkyMpClient.ps1` podia marcar `PLAYER_JOINED` só com `userId=` (falso positivo no Connect). Foi corrigido para exigir `Creating/Loading character` + `logged as`.

## Warnings relevantes

| Warning | Impacto no join |
|---------|-----------------|
| MpClientPlugin handle 0 | Esperado (não é plugin SKSE); rede OK |
| PluginsDev DirectoryMonitor code 2 | Erro JS real; pasta criada depois; retest recomendado |
| critterSpawn* / Papyrus | Não impediu createActor |
| USSEP filename em `once('update')` | Possível atrito de mods; não ligado ao packet de join |
| Gamemode placeholder | OK para join offline |

## HTTP 3000

Servidor de `data/` + RPC/metrics. Não participa do auth offline.

## Gamemode

Placeholder; Spawn/Login nativos fazem o join.

## Saves / personagem limpo

SkyMP cria personagem **no servidor** (`ff000000`), não a partir de um save Bethesda. Procedimento seguro se for retestar UX:

1. Não apagar saves existentes.
2. Backup opcional da pasta de saves do utilizador.
3. Carregar qualquer save estável **ou** novo jogo até o mundo carregar (precisa de loop `update`).
4. Esperar race menu SkyMP (não confundir com criação vanilla).
5. Não é obrigatório alternate start para o packet de join; ajuda a evitar intro vanilla longa.

Perfil isolado (opcional): cópia da pasta `Saves` sob `runtime/backups/saves/<ts>/` antes de testes destrutivos — **não executado** nesta etapa.

## Testes / mudanças nesta etapa

- Análise de código + releitura completa dos logs Etapa 4.
- Docs: JOIN_FLOW, DEFAULT_GAMEMODE, HTTP_UI, MPCLIENTPLUGIN, PAPYRUS, SERVER_RUNTIME_CONFIG, PLAYER_JOIN_DIAGNOSTIC.
- Timeline: `runtime/reports/CONNECTED_TO_JOIN_TIMELINE.md`.
- Script: `scripts/Test-SkyMpPlayerJoin.ps1`.
- Upstream: **sem alterações**.
- Launcher: **sem alterações**.
- Sem patches C++; sem recompile do MpClientPlugin.

## Próximo menor passo

1. Garantir `Data/Platform/PluginsDev` (já criado).
2. Correr `Test-SkyMpPlayerJoin.ps1` e, no jogo, completar o **race menu** do SkyMP.
3. Procurar no delta do servidor ausência de disconnect imediato e, no cliente, sinais de sync pós-menu.
4. Só então planejar teste com dois clientes.
