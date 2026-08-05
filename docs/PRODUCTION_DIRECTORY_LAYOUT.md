# Layout no servidor dedicado

```text
/opt/crows-rp/
├── repository/          # clone Git Crows-RP (fetch)
├── current -> releases/…  # symlink da release ativa
├── external/
│   └── skymp/           # clone upstream oficial (fora do Git Crows-RP)
├── artifacts/
│   └── skymp/<commit>/  # scam_native.node + dist_back + manifest.json
├── proprietary/
│   └── skyrim-data/     # Data/ESMs (manual, nunca no Git)
├── secrets/             # 0700; arquivos 0600
├── releases/<id>/       # snapshots de código/config por deploy
├── persistent/
│   ├── postgres/
│   ├── redis/
│   ├── skymp-work/      # runtime montado em /work (sem ESMs)
│   ├── logs/
│   └── backups/
├── update-feed/         # Velopack opcional
└── runner/              # GitHub Actions runner (não-root)
```

Regras:

- Proprietário **nunca** entra no checkout Git.
- SkyMP **nunca** é submodule do Crows-RP.
- Compose monta `SKYRIM_DATA_PATH` → `/srv/skyrim/Data:ro`.
