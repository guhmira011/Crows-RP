export interface LootPolicy {
  allowWorldPickup: boolean;
  allowContainerLoot: boolean;
  /**
   * @deprecated Preferir allowCrowsMonsterLoot / allowVanillaCorpseLoot.
   * Se true, permite qualquer cadáver (fallback global).
   */
  allowCorpseLoot: boolean;
  /** Cadáveres de mobs spawnados pelo Crows-monsters (`private.crowsMob`). */
  allowCrowsMonsterLoot: boolean;
  /** Cadáveres vanilla / não-Crows. */
  allowVanillaCorpseLoot: boolean;
  allowHarvest: boolean;
  allowMining: boolean;
  allowPlayerDrops: boolean;
  /** Itens dinâmicos marcados como ServerSpawned pelo servidor. */
  allowServerSpawned: boolean;
  blockedMessage: string;
  miningEditorIdPatterns: string[];
  notificationCooldownMs: number;
  repeatLogCooldownMs: number;
}

export const DEFAULT_LOOT_POLICY: LootPolicy = {
  allowWorldPickup: false,
  allowContainerLoot: true,
  allowCorpseLoot: false,
  allowCrowsMonsterLoot: true,
  allowVanillaCorpseLoot: false,
  allowHarvest: false,
  allowMining: false,
  allowPlayerDrops: true,
  allowServerSpawned: true,
  blockedMessage: "Este item não pode ser coletado.",
  miningEditorIdPatterns: ["mineore", "orevein", "mining"],
  notificationCooldownMs: 2500,
  repeatLogCooldownMs: 10000,
};

function envBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const v = String(raw).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(v)) return true;
  if (["0", "false", "no", "off"].includes(v)) return false;
  return fallback;
}

export function resolveLootPolicy(
  overrides?: Partial<LootPolicy> | null,
): LootPolicy {
  const base: LootPolicy = {
    ...DEFAULT_LOOT_POLICY,
    ...(overrides || {}),
    miningEditorIdPatterns: [
      ...(overrides?.miningEditorIdPatterns ??
        DEFAULT_LOOT_POLICY.miningEditorIdPatterns),
    ],
  };

  return {
    allowWorldPickup: envBool("ALLOW_WORLD_PICKUP", base.allowWorldPickup),
    allowContainerLoot: envBool("ALLOW_CONTAINER_LOOT", base.allowContainerLoot),
    allowCorpseLoot: envBool("ALLOW_CORPSE_LOOT", base.allowCorpseLoot),
    allowCrowsMonsterLoot: envBool(
      "ALLOW_CROWS_MONSTER_LOOT",
      base.allowCrowsMonsterLoot,
    ),
    allowVanillaCorpseLoot: envBool(
      "ALLOW_VANILLA_CORPSE_LOOT",
      base.allowVanillaCorpseLoot,
    ),
    allowHarvest: envBool("ALLOW_HARVEST", base.allowHarvest),
    allowMining: envBool("ALLOW_MINING", base.allowMining),
    allowPlayerDrops: envBool("ALLOW_PLAYER_DROPS", base.allowPlayerDrops),
    allowServerSpawned: envBool("ALLOW_SERVER_SPAWNED", base.allowServerSpawned),
    blockedMessage: process.env.LOOT_BLOCKED_MESSAGE || base.blockedMessage,
    miningEditorIdPatterns: base.miningEditorIdPatterns,
    notificationCooldownMs: Number(
      process.env.LOOT_NOTIFICATION_COOLDOWN_MS || base.notificationCooldownMs,
    ),
    repeatLogCooldownMs: Number(
      process.env.LOOT_REPEAT_LOG_COOLDOWN_MS || base.repeatLogCooldownMs,
    ),
  };
}
