# Segurança do Mod Sync

## Transporte

- HTTPS preferível; produção atual usa HTTP no host fixo `:8090`
- Allowlist de host = host de `ProductionEndpoints.ModlistFeed`
- Redirects para hosts não autorizados são rejeitados

## Integridade

- SHA-256 obrigatório do ZIP e de cada arquivo imutável
- Interface Ed25519 preparada (`IModManifestSignatureService`); chave privada nunca no launcher
- v1: schema + licença + hashes de pacote

## Extração

Bloqueio de: `..`, paths absolutos, symlinks/junctions, nomes reservados, zip bombs, tamanho acima do limite.

## Instalação

- Staging em LocalAppData; nunca download direto em `Skyrim\Data`
- Transação com rollback; JOGAR bloqueado se transação incompleta
- Quarentena (nunca delete permanente automático) para conflitos/forbidden

## DLLs

`Data/SKSE/Plugins/*.dll` exige `architecture: x64` + publisher allowlisted; validação PE x64 sem executar a DLL.

## Logs

Não registrar URLs assinadas com token nem API keys.

## Incompatibilidade MO2/Vortex

O launcher escreve `plugins.txt` / `loadorder.txt` reais do SE. Perfis virtuais MO2/Vortex não são suportados nesta etapa.
