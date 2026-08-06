# Formato do manifesto de mods

## modlist.json (`schemaVersion: 1`)

Campos principais:

- `modlistVersion`, `channel`, `serverId`, `publishedAt`
- `minimumLauncherVersion`
- `pluginsTxtOrder` — ordem exata para `plugins.txt`
- `mods[]` — definições
- `forbiddenFiles` / `forbiddenPlugins`
- `supportedSkyrimVersions` / `supportedSkseVersions` / `supportedSkyMpCommit`

### ModDefinition

- `id`, `name`, `version`, `required`
- `distribution.type` = `crows-cdn`, `packageUrl`
- `package.size`, `package.sha256`
- `manifestUrl`
- `license.type`, `license.redistributionAllowed`, `license.source`, `license.proofReference`
- `dependencies[]` (`modId`, `versionRange`)
- `conflicts[]`, `overrides[]`, `loadOrder`

## Manifesto por mod

```json
{
  "schemaVersion": 1,
  "modId": "crows-framework",
  "version": "0.1.0",
  "files": [
    {
      "relativePath": "Data/CrowsFramework.esm",
      "size": 12345,
      "sha256": "...",
      "required": true,
      "mutable": false
    }
  ]
}
```

Paths relativos à raiz do Skyrim. `mutable: true` só para configs gerados pelo launcher.

### DLLs SKSE

Para `Data/SKSE/Plugins/*.dll`: exigir `architecture: x64` e `publisher` autorizado.
