# Formato do pacote de mod

## Conteúdo

ZIP com árvore relativa à raiz do Skyrim, por exemplo:

```
Data/CrowsFramework.esm
Data/Scripts/CrowsFramework.pex
Data/SKSE/Plugins/CrowsFramework.dll
```

Opcionalmente incluir `manifest.json` na raiz do ZIP (o launcher também baixa via `manifestUrl`).

## Metadados de publicação

`package-meta.json` gerado por `Build-ModPackage.ps1`:

- `modId`, `version`
- `package.fileName`, `package.sha256`, `package.size`
- `license.*` com `redistributionAllowed: true`

## Regras

- Sem arquivos Bethesda (`Skyrim.esm`, DLCs, `SkyrimSE.exe`)
- Sem paths `..`, absolutos ou nomes reservados
- SHA-256 obrigatório do ZIP e de cada arquivo imutável
- Tamanho máximo por pacote: 2 GiB (launcher)

## Futuro

`mods/files/<sha256>` — downloads por arquivo/chunk sem mudar o schema principal do modlist.
