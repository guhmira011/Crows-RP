# Papyrus: scripts ausentes (`critterSpawn*`, etc.)

## Sintoma

No momento de `Creating character` / ativação de células no servidor:

```text
Script 'critterSpawn01' not found in the script storage
Script 'critterspawn' not found in the script storage
Script 'MineOreScript' not found ...
Script 'FXCameraAttachScript' not found ...
...
Skipping non-Sweet scripts for exterior form 3c
```

Origem do warn: `MpObjectReference.cpp` (script storage do servidor).

## Origem dos nomes

São scripts **vanilla / DLC** (fauna, mineração, FX, triggers) referenciados por forms do `Skyrim.esm` (célula exterior `0x3c` = Tamriel, spawn default).

Não vêm do staging do cliente SkyMP; o servidor espera `.pex` (ou subset “Sweet”) no storage Papyrus do **lado servidor**.

## Relação com PLAYER_JOINED

**Não bloqueiam** createActor / setUserActor / `logged as`. Na Etapa 4, character `ff000000` foi criado **no mesmo milissegundo** em que os warns de `critterSpawn*` começaram.

São warnings de ambiente offline / data incompleta do servidor, não falha de protocolo de join.

## Staging omitiu?

O staging do cliente não inclui o corpus Papyrus do servidor. Scripts Sweet/filtrados são política do servidor (`Skipping non-Sweet scripts for exterior form`).

## Ação

Não copiar scripts proprietários Bethesda sem necessidade comprovada. Para join offline, **ignorar como causa raiz**; só revisitar se houver crash Papyrus ligado a um script obrigatório do jogador.
