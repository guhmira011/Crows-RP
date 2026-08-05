# Build Linux do SkyMP (no dedicado)

## Princípios

- Clone somente em `/opt/crows-rp/external/skymp`.
- Commit fixado em `deploy/versions.env` (nunca `main` HEAD automático).
- Artefato só em `/opt/crows-rp/artifacts/skymp/<commit>/`.
- Fora do Git Crows-RP; sem publish externo.
- Skyrim Data **não** entra no contexto de build.

## Comando

```bash
./scripts/build-skymp-linux.sh
./scripts/build-skymp-linux.sh --force   # ignora cache válido
```

Imagem: `skymp/skymp-vcpkg-deps:733f2d5` (ver `versions.env`).

## Cache

Chave: `SKYMP_COMMIT + SKYMP_BUILD_VERSION + arch`

Validação: `manifest.json` + SHA-256 + magic ELF de `scam_native.node`.

## Runtime

```bash
./scripts/prepare-skymp-runtime.sh /opt/crows-rp/current
```

Copia artefato + templates (`run.sh`, `server-settings.production.json`, gamemode/skymp-auth) para `persistent/skymp-work`.
