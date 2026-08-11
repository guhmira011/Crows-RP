/** Tipos de interação classificados pelo World Loot Guard. */
export enum InteractionType {
  Container = "Container",
  Corpse = "Corpse",
  WorldPickup = "WorldPickup",
  Harvest = "Harvest",
  Mining = "Mining",
  PlayerDrop = "PlayerDrop",
  ServerSpawned = "ServerSpawned",
  Door = "Door",
  Actor = "Actor",
  Furniture = "Furniture",
  Other = "Other",
}

/** Origem de uma referência dinâmica (metadata server-side). */
export enum ReferenceOrigin {
  VanillaWorldItem = "VanillaWorldItem",
  PlayerDroppedItem = "PlayerDroppedItem",
  ServerSpawnedItem = "ServerSpawnedItem",
  Unknown = "Unknown",
}

/** Record types ESPM considerados itens pegáveis no SkyMP (libespm IsItem). */
export const ITEM_RECORD_TYPES = new Set([
  "AMMO",
  "ARMO",
  "BOOK",
  "INGR",
  "ALCH",
  "SCRL",
  "SLGM",
  "WEAP",
  "MISC",
  "LIGH",
]);

export function isItemRecordType(type: string | null | undefined): boolean {
  if (!type) return false;
  return ITEM_RECORD_TYPES.has(String(type).toUpperCase());
}
