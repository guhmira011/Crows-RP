# Deploy da UI Crows RP

## Pipeline

```text
Build-SkyMpUi.ps1
  → integration/skymp-ui/dist/
  → Deploy-SkyMpUi.ps1 (staging)   [opcional]
  → Publish-ClientOfficialPackage.ps1
  → artifacts/client-package + update-feed
  → launcher → official/current
```

## Regras

- Build **não** copia para a instalação do Skyrim por padrão
- Manifesto oficial é gerado **do disco final** do pacote (hashes do conteúdo publicado)
- Não hashear pasta intermediária diferente do pacote
- Não incluir `node_modules` nem secrets

## Destinos permitidos (Deploy-SkyMpUi)

- `runtime/client-staging`
- `artifacts/...`
- `%LocalAppData%\CrowsRP\ClientProfile\official\current`

## Artefatos no pacote

| Relativo | Origem |
|----------|--------|
| `Data/Platform/Plugins/crows-ui-client.js` | `dist/client/` |
| `Data/Platform/UI/crows/crows-hud.js` | `dist/ui/` |
| `Data/Platform/UI/crows/crows-hud.css` | `dist/ui/` |
| `Data/Platform/Plugins/crows-ui-features.json` | `client/features.json` |
