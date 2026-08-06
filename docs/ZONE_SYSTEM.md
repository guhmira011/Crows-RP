# Zone System (PoC)

## Conceitos

| Termo | Significado |
|-------|-------------|
| Região | Área narrativa (ex.: Whiterun Plains) |
| Zona | Volume jogável com regras de encontro (`zoneId`) |
| `activationRadius` | Distância do `center` para **entrar** na zona |
| `retentionRadius` | Distância do `center` para **permanecer** (histerese) |
| `groupingDistance` | Jogadores próximos compartilham o mesmo encontro |

`retentionRadius` ≥ `activationRadius` evita flicker de enter/leave na borda.

## Zona PoC

Arquivo: `integration/crows-monsters/config/encounters/whiterun_plains.json`

- `zoneId`: `whiterun_plains_01`
- `worldSpace`: `3c:Skyrim.esm` (Tamriel)
- Centro e raios em unidades do Skyrim
- 8 spawn points fixos (não procedurais)

## PlayerZoneTracker

- Intervalo configurável (`trackerIntervalMs`, padrão **500 ms** ≈ 2 Hz)
- **Não** roda por frame
- Eventos:
  - `PlayerEnteredZone`
  - `PlayerLeftZone`
  - `PlayerMovedInsideZone`
- Saída também em disconnect

## Fluxo de presença

```text
jogador online
    ↓ (tick)
posição + worldSpace
    ↓
fora de zona? → findZoneAt(activationRadius) → Entered
dentro?       → ainda em retentionRadius?
                 sim → MovedInside
                 não → Left
```

## Logs

Prefixo `[CROWS_ZONE]` — apenas enter/leave/start do tracker (nunca por frame).
