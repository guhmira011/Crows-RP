# Fluxo do Game Ticket — Especificação v2

> Documento canônico (não existia versão v1 em arquivo). Alinhado a
> [AUTH_ARCHITECTURE_V2.md](AUTH_ARCHITECTURE_V2.md).

## O que é

Credencial de **conexão ao servidor de jogo**: uso único, TTL curto, vinculada a
`accountId` + `characterId` + `serverId`. Não substitui o access token e nunca é usada
contra a API pública.

## Formato (mudança em relação ao plano v1)

- **Não usar UUID** como valor do ticket.
- Gerar **32 bytes** de um CSPRNG → codificar em **Base64URL** (sem padding).
- Persistir **somente** `SHA-256(ticket)`; o valor puro nunca é armazenado — existe
  apenas em memória do backend na resposta e em memória do launcher/cliente.
- UUID (v7) permanece apenas como `id` da linha de registro/auditoria.

Justificativa: 256 bits de entropia real e formato opaco; UUIDs têm layout previsível
e (v7) embutem timestamp — inadequados como segredo.

## Propriedades

| Propriedade | Valor |
|-------------|-------|
| Uso | Único (one-shot) |
| TTL | 30–60 s (configurável `GAME_TICKET_TTL_SECONDS`) |
| Consumo | Atômico (apenas um consumidor vence) |
| Vínculo | accountId + characterId + serverId |
| Reuso | Sempre falha (`TICKET_ALREADY_USED`) |
| Expirado | Sempre falha (`TICKET_EXPIRED`) |
| Outro servidor | Sempre falha (`SERVER_NOT_AUTHORIZED`) |

## Fluxo completo

```mermaid
sequenceDiagram
  participant L as Launcher
  participant G as GameAPI
  participant R as Redis
  participant PG as PostgreSQL
  participant C as ClienteSkyMP
  participant S as ServidorSkyMP
  participant Ad as SkyMPAdapter

  L->>G: POST /api/v1/game/tickets (personagem selecionado)
  G->>PG: valida posse do personagem
  G->>G: 32 bytes CSPRNG → Base64URL
  G->>R: SET ticket:{sha256} {account, character, server} EX 60 NX
  G->>PG: registro permanente (hash, status=pending)
  G-->>L: { ticket, expiresAt, server }

  L->>C: entrega provisória (ver canal abaixo)
  C->>S: loginWithSkympIo { gameData.session = ticket }
  S->>Ad: GET /api/servers/{serverId}/sessions/{ticket}
  Ad->>R: GETDEL ticket:{sha256}
  alt encontrado
    Ad->>PG: marca consumed_at (registro permanente)
    Ad->>Ad: allocate/resolve profileId do characterId
    Ad-->>S: { user: { id: profileId } }
    S->>S: spawnAllowed
  else ausente (expirado, consumido ou inexistente)
    Ad->>PG: auditoria ticket_invalid
    Ad-->>S: 404
    S->>C: loginFailedSessionNotFound
  end
```

## Atomicidade do consumo

- Fonte de verdade do ticket **ativo**: Redis (`GETDEL` — comando único, apenas uma
  requisição obtém o valor).
- Registro **permanente** (emissão/consumo/expiração): PostgreSQL, para auditoria.
- Nunca `SELECT` seguido de `UPDATE` sem transação; se a implementação optar por
  consumo direto no PostgreSQL (sem Redis), usar
  `UPDATE ... WHERE status='pending' AND expires_at > now() RETURNING ...`.
- Concorrência é caso de teste obrigatório ([LOCAL_AUTH_TEST.md](LOCAL_AUTH_TEST.md)).

## Canal de entrega launcher → cliente (provisório)

Confirmado na Fase A: o cliente SkyMP envia `gameData.session` ao servidor; o canal com
menor exposição disponível hoje sem fork é arquivo local one-shot:

```text
%LocalAppData%\SkyrimRP\Session\game-ticket.json      (controle do launcher)
<Skyrim>\Data\Platform\PluginsNoLoad\auth-data-no-load.js  (lido pelo cliente stock)
```

Regras do canal provisório:

- Permissões restritas ao usuário.
- Conteúdo removido após leitura/uso; validade curta cobre a janela de exposição.
- Launcher cria; cliente lê uma vez; nunca commitado; nunca logado integralmente.
- **Nunca** colocar o ticket em: argumentos de processo, `skymp5-client-settings.txt`
  (o cliente despeja settings no console), logs, `config.json`, URLs/query strings.

Esta é explicitamente uma **solução provisória** até existir passagem em memória
(Fase 3+ do [ROADMAP.md](ROADMAP.md)).

## Ameaças cobertas

Ver [AUTH_THREAT_MODEL.md](AUTH_THREAT_MODEL.md): replay (one-shot), roubo (TTL curto +
vínculo a servidor), força bruta (256 bits + rate limit na emissão), vazamento de
banco (apenas hash armazenado).
