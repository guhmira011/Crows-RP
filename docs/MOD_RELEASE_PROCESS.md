# Processo de release de mods

## Scripts

```
scripts/mods/Build-ModPackage.ps1
scripts/mods/Generate-ModManifest.ps1
scripts/mods/Validate-ModRelease.ps1
scripts/mods/Publish-ModPackage.ps1
scripts/mods/Generate-Modlist.ps1
```

## Fluxo

1. Preparar source dir (paths relativos ao Skyrim).
2. `Generate-ModManifest.ps1` → `manifest.json`
3. `Build-ModPackage.ps1 -RedistributionAllowed` → `package.zip` + `package-meta.json`
4. `Validate-ModRelease.ps1` (bloqueia licença, Bethesda, paths, hashes)
5. `Publish-ModPackage.ps1` → `runtime/update-feed/mods/`
6. `Generate-Modlist.ps1 -Channel beta` → `channels/<channel>/modlist.json`
7. Servir `runtime/update-feed/mods` em `:8090/mods/` (Nginx/R2/S3)

## Exemplo

```powershell
$src = ".\mods-src\crows-framework"
.\scripts\mods\Generate-ModManifest.ps1 -SourceDir $src -ModId crows-framework -Version 0.1.0 -OutFile .\out\manifest.json
.\scripts\mods\Build-ModPackage.ps1 -SourceDir $src -ModId crows-framework -Version 0.1.0 -OutDir .\out -RedistributionAllowed
.\scripts\mods\Publish-ModPackage.ps1 -ModId crows-framework -Version 0.1.0 `
  -PackageZip .\out\package.zip -ManifestJson .\out\manifest.json -PackageMetaJson .\out\package-meta.json
.\scripts\mods\Generate-Modlist.ps1 -Channel beta -ModlistVersion 0.1.0
```

## Gate de licença

Qualquer pacote com `redistributionAllowed != true` é rejeitado em `Validate-ModRelease` e em `Generate-Modlist`.
