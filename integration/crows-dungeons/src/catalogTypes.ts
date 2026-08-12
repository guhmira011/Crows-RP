export interface CatalogVec3 {
  x: number;
  y: number;
  z: number;
}

export interface CatalogAnchor {
  referenceFormDesc: string;
  baseFormDesc: string;
  position: CatalogVec3;
  rotation: CatalogVec3;
  initiallyDisabled?: boolean;
  startsDead?: boolean;
  persistent?: boolean;
  npcEditorId?: string;
  npcName?: string;
  raceFormDesc?: string;
}

export interface CatalogCell {
  cellFormDesc: string;
  editorId?: string;
  name?: string;
  interior: boolean;
  anchors: CatalogAnchor[];
}

export interface CatalogPluginMeta {
  name: string;
  size: number;
  lastWriteTimeUtc: string;
}

export interface DungeonCatalogRoot {
  version: number;
  generatedAt: string;
  loadOrder: string[];
  plugins: CatalogPluginMeta[];
  cells: CatalogCell[];
}

export interface DungeonPresetGroup {
  templateId: string;
  count: number;
  tier?: "NORMAL" | "ELITE" | "BOSS";
}

export interface DungeonPreset {
  id: string;
  groups: DungeonPresetGroup[];
  /** Present on random-pool presets. */
  theme?: string;
  difficulty?: 1 | 2 | 3 | 4 | 5;
  weight?: number;
  requiredAnchors?: number;
  enabled?: boolean;
}

export interface AnchorSelectionConfig {
  /** V1: take first N anchors in catalog FormDesc order for N preset mobs. */
  mode: "catalog-order";
}

export type DungeonMode = "legacy" | "preset";

export interface MonsterTemplateRef {
  templateId: string;
  baseFormId?: string | number;
  baseFormDesc?: string;
  displayName?: string;
  baseXp?: number;
  xpPerLevel?: number;
}

export interface DungeonCombatApi {
  reportKill(payload: {
    spawnId: string;
    killerCharacterId: string;
    templateId?: string;
    monsterLevel?: number;
    encounterId?: string;
    baseFormDesc?: string;
    referenceFormDesc?: string;
    cellDesc?: string;
    killerActorFormId?: number;
  }): Promise<unknown>;
}

export interface DungeonRunMob {
  formId: number;
  templateId: string;
  anchorReference: string;
  generation: number;
  dead: boolean;
  baseFormDesc?: string;
}

export interface DungeonMobContext {
  dungeonId: string;
  generation: number;
  templateId: string;
}

export interface PendingVanillaSuppression {
  dungeonId: string;
  referenceFormDesc: string;
}
