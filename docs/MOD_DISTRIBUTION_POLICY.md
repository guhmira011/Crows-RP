# Política de distribuição de mods — Crows RP

## Escopo

Mods distribuídos pelo launcher Crows RP devem ser:

1. Criados pela equipe Crows RP; ou
2. Open source com licença que permita redistribuição; ou
3. Acompanhados de autorização/licença explícita para redistribuição.

## Obrigatório no manifesto

- `license.type`
- `license.redistributionAllowed` = `true`
- `license.source`
- `license.proofReference` (identificador interno; **não** incluir documentos privados no pacote público)

## Proibido

- Arquivos da Bethesda (ESMs vanilla/DLC, executáveis)
- Mods Nexus sem autorização de redistribuição
- Publicar chave privada ou documentos de autorização sensíveis no CDN

## Pipeline

`Validate-ModRelease.ps1` e o feed service do launcher rejeitam mods sem `redistributionAllowed`.

## Nexus

Nesta etapa o Nexus **não** é fonte. Downloads vêm apenas do CDN Crows (`crows-cdn`).
