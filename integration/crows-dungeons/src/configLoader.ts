import * as fs from "node:fs";
import * as path from "node:path";
import type {
  AutoPresetConfig,
  DungeonConfig,
  DungeonsFileConfig,
  DungeonMode,
} from "./types";

export function defaultDungeonConfigPath(configRoot?: string): string {
  const root = configRoot || path.join(__dirname, "..", "..");
  return path.join(root, "config", "dungeons", "all_catalog_generic_skeever.json");
}

export function loadDungeonsFile(filePath: string): DungeonsFileConfig {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (!raw || typeof raw !== "object") {
    throw new Error(`invalid dungeons config: ${filePath}`);
  }
  const obj = raw as DungeonsFileConfig & DungeonConfig;
  const dungeons = Array.isArray(obj.dungeons)
    ? obj.dungeons
    : Array.isArray(raw)
      ? (raw as DungeonConfig[])
      : null;

  let list: DungeonConfig[] = [];
  if (dungeons) {
    list = dungeons.map(normalizeDungeon);
  } else if (obj.dungeonId) {
    list = [normalizeDungeon(obj as DungeonConfig)];
  } else if (!obj.autoPreset?.enabled) {
    throw new Error(`dungeons array missing: ${filePath}`);
  }

  return {
    dungeons: list,
    autoPreset: normalizeAutoPreset(obj.autoPreset),
  };
}

function normalizeAutoPreset(
  ap: AutoPresetConfig | undefined,
): AutoPresetConfig | undefined {
  if (!ap || ap.enabled !== true) return undefined;
  const selectionMode =
    ap.presetSelection?.mode === "random"
      ? "random"
      : "fixed";
  if (selectionMode === "fixed" && (!ap.preset || typeof ap.preset !== "string")) {
    throw new Error("autoPreset.preset required when enabled with fixed selection");
  }
  const fillAllAnchors =
    selectionMode === "random"
      ? ap.fillAllAnchors === true
      : ap.fillAllAnchors !== false;
  const minDefault = selectionMode === "random" ? 2 : fillAllAnchors ? 1 : 6;
  const minAnchors = Number(ap.minAnchors ?? minDefault);
  return {
    enabled: true,
    preset: ap.preset,
    presetSelection: { mode: selectionMode },
    fillAllAnchors,
    minAnchors: minAnchors > 0 ? minAnchors : minDefault,
    blockAllContainersInCell: ap.blockAllContainersInCell !== false,
    holdNativeRespawn: ap.holdNativeRespawn !== false,
    lazySpawn: ap.lazySpawn !== false,
    reset: {
      delaySeconds: ap.reset?.delaySeconds ?? 120,
      requireEmptyCell: ap.reset?.requireEmptyCell !== false,
    },
  };
}

function resolveMode(d: DungeonConfig): DungeonMode {
  if (d.mode === "preset" || d.mode === "legacy") return d.mode;
  if (Array.isArray(d.actors) && d.actors.length > 0) return "legacy";
  if (d.preset || d.presetSelection?.mode === "random") return "preset";
  return "legacy";
}

export function normalizeDungeon(d: DungeonConfig): DungeonConfig {
  if (!d.dungeonId || typeof d.dungeonId !== "string") {
    throw new Error("dungeonId required");
  }
  const delay =
    d.reset?.delaySeconds ??
    d.resetSeconds ??
    120;
  const mode = resolveMode(d);
  const selectionMode =
    d.presetSelection?.mode === "random"
      ? "random"
      : d.presetSelection?.mode === "fixed"
        ? "fixed"
        : d.preset
          ? "fixed"
          : mode === "preset"
            ? "fixed"
            : undefined;
  if (mode === "preset" && selectionMode === "fixed" && !d.preset) {
    throw new Error(`dungeon ${d.dungeonId}: preset required for fixed selection`);
  }
  return {
    dungeonId: d.dungeonId,
    enabled: d.enabled !== false,
    mode,
    objective: { type: "CLEAR_ALL" },
    resetSeconds: delay,
    reset: {
      delaySeconds: delay > 0 ? delay : 120,
      requireEmptyCell: d.reset?.requireEmptyCell !== false,
    },
    cell: d.cell,
    preset: d.preset,
    presetSelection: selectionMode ? { mode: selectionMode } : undefined,
    anchorSelection:
      mode === "preset"
        ? { mode: "catalog-order" }
        : d.anchorSelection,
    blockAllContainersInCell: d.blockAllContainersInCell === true,
    holdNativeRespawn: d.holdNativeRespawn !== false,
    actors: Array.isArray(d.actors) ? d.actors : [],
    stashes: Array.isArray(d.stashes) ? d.stashes : [],
    requiredEncounters: Array.isArray(d.requiredEncounters)
      ? d.requiredEncounters
      : undefined,
    lazySpawn: d.lazySpawn === true,
    fillAllAnchors: d.fillAllAnchors === true,
  };
}

export function dungeonIdFromCell(editorId: string | undefined, cellFormDesc: string): string {
  const raw = (editorId && editorId.trim()) || cellFormDesc.split(":")[0] || "cell";
  const id = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `auto_${id || "cell"}`;
}

export function resolveConfigPath(
  configPath?: string,
  configRoot?: string,
): string | null {
  const candidates = [
    configPath,
    configRoot
      ? path.join(configRoot, "config", "dungeons", "all_catalog_generic_skeever.json")
      : undefined,
    path.join(
      __dirname,
      "..",
      "..",
      "config",
      "dungeons",
      "all_catalog_generic_skeever.json",
    ),
    path.join(
      process.cwd(),
      "crows-dungeons",
      "config",
      "dungeons",
      "all_catalog_generic_skeever.json",
    ),
    "/work/crows-dungeons/config/dungeons/all_catalog_generic_skeever.json",
  ].filter(Boolean) as string[];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}
