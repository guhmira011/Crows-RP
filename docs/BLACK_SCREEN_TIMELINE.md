# Black Screen Timeline (public)

Sanitized. Detail: `runtime/reports/BLACK_SCREEN_TIMELINE.md`.

## 2026-08-05

1. **~01:15** — SKSE start → server `Loading character ff000000` → user reports full black screen (~3.5 min) → disconnect. No RaceMenu completion evidence.
2. **~01:21** — Platform 2.9 + CEF React UI → connect/`Loading character` → **crash 01:21:56** ACCESS_VIOLATION in terrain path; stack includes **SkyrimSoulsRE** `BGSTerrainManager_Update_Hook`; worldspace Tamriel `0x3C` / **JK's Skyrim**.
3. PluginsDev error **absent** in this session (folder present).
4. `isRaceMenuOpen=true` on server does **not** prove Scaleform RaceMenu rendered.

Classification: see `docs/BLACK_SCREEN_DIAGNOSTIC.md`.
