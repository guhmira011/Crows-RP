# Formato de `skymp5-client-settings.txt`

Documento canônico do Crows RP. Baseado no parser do cliente SkyMP
(`upstream/skymp/skymp5-client/src/services/services/settingsService.ts` e
`authService.ts`) e no arquivo gerado pelo launcher.

## Natureza do arquivo

| Aspecto | Valor |
|--------|--------|
| Caminho | `Data/Platform/Plugins/skymp5-client-settings.txt` |
| Tipo no manifesto | `dynamic` (não estático) |
| Owner | `CrowsRP` |
| Validação | Estrutural / conteúdo esperado — **nunca** SHA-256 ou tamanho fixos |
| Escrita | Sempre regenerado pelo launcher no JOGAR |

O arquivo **não** faz parte do pacote oficial imutável. Um cliente de outro RP
pode ter 180 bytes (ou qualquer outro tamanho); isso não é inconsistência de
pacote.

## Encoding e sintaxe

- Conteúdo: **JSON** (objeto na raiz)
- Encoding: **UTF-8 sem BOM**
- Indentação: pretty-print (espaços), como o stock SkyMP
- Terminador de linha: o `Utf8JsonWriter` do .NET (LF nos valores gerados)
- Não é INI / key=value

## Exemplo gerado pelo Crows RP

```json
{
  "gameData": {},
  "master": "http://152.243.189.244:8080",
  "server-ip": "152.243.189.244",
  "server-master-key": "skyrp-local-1",
  "server-info-ignore": true,
  "server-port": 4000
}
```

O tamanho varia com o comprimento de `server-ip` / `master`. Não há tamanho
canônico (ex.: 156 bytes).

## Campos

| Chave | Obrigatório | Tipo | Origem no Crows RP | Notas |
|-------|-------------|------|--------------------|--------|
| `gameData` | sim | objeto | Launcher: sempre `{}` | Sem `profileId`, sem `session` |
| `master` | sim | string URL | `ProductionEndpoints.ApiBaseUrl` | Base da master API |
| `server-ip` | sim | string | `GameConnectionTicket.ServerAddress` | Host/IP do jogo |
| `server-port` | sim | number | `GameConnectionTicket.ServerPort` | 1–65535 |
| `server-master-key` | sim | string | `ProductionEndpoints.GameServerId` | Id do servidor na master |
| `server-info-ignore` | sim | boolean | Launcher: sempre `true` | Usa peer local sem `/serverinfo` |
| `master-key` | não | string | — | Alias legado; se presente, deve coincidir com `server-master-key` |

### Campos que o launcher controla

Todos os campos da tabela acima na geração. O launcher **não** mescla com o
arquivo antigo.

### Campos que nunca devem vir do arquivo antigo

- `server-ip`, `server-port`
- `master`, `server-master-key` / `master-key`
- `gameData.profileId`, `gameData.session`
- qualquer `session`, `profileId`, `endpoint` na raiz
- chaves fora da allowlist do serviço dinâmico

## `profileId` e `session`

No fluxo Crows RP (GameTicket + master-compatible):

- **Não** escrever `profileId` (nem `profileId = 1`).
- **Não** escrever `session` em `skymp5-client-settings.txt`.
- A sessão/ticket vai em
  `Data/Platform/PluginsNoLoad/auth-data-no-load.js` (ver [GAME_TICKET_FLOW.md](GAME_TICKET_FLOW.md)).
- O servidor determina o `profileId` autorizado ao consumir o ticket.

O stock offline às vezes traz `gameData.profileId: 1`; isso é para modo offline
e **não** se aplica ao Crows RP.

## Como o SkyMP lê

- `SettingsService.getTargetPeer`: usa `server-ip` / `server-port` (e opcionalmente
  master `/serverinfo` se `server-info-ignore` for falso).
- `getServerMasterKey`: `server-master-key` → `master-key` → fallback `ip:port`.
- `getMasterUrl`: campo `master`.
- Auth: lê sessão do disco (`auth-data-no-load.js`), não deste arquivo.

## Quarentena

Antes de sobrescrever, o launcher move o arquivo existente para:

`%LocalAppData%\CrowsRP\ClientProfile\quarantine\<timestamp>\Data\Platform\Plugins\skymp5-client-settings.txt`

com `quarantine-manifest.json` e motivo `DYNAMIC_CONFIG_REPLACED`.

## Escrita atômica

1. `skymp5-client-settings.txt.tmp`
2. write + flush
3. validar temporário
4. `File.Replace` / `Move` para o nome final
5. remover `.tmp`

## Serviço

`IDynamicClientConfigurationService`:

- `WriteSkyMpClientSettingsAsync`
- `ValidateSkyMpClientSettingsAsync`

A validação compara conteúdo esperado (endpoint do ticket + endpoints oficiais),
não tamanho fixo.
