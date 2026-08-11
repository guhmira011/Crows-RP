import { InteractionType } from "./interaction-types";
import type { LootPolicy } from "./loot-policy";

export interface AuthorizationContext {
  interactionType: InteractionType;
  /** true quando a ação é transfer de container (onTakeItem). */
  isContainerTransfer?: boolean;
  /** true quando a ação é drop do inventário do jogador. */
  isPlayerDropAction?: boolean;
  /**
   * Cadáver de mob Crows (`private.crowsMob` / registry).
   * Só relevante para InteractionType.Corpse.
   */
  isCrowsMonster?: boolean;
}

export interface AuthorizationDecision {
  allowed: boolean;
  reason: string;
  notifyPlayer: boolean;
  interactionType: InteractionType;
}

/**
 * Política centralizada — sem ifs espalhados pelos hooks.
 */
export class LootAuthorizationService {
  constructor(private policy: LootPolicy) {}

  getPolicy(): LootPolicy {
    return this.policy;
  }

  updatePolicy(policy: LootPolicy): void {
    this.policy = policy;
  }

  canInteract(ctx: AuthorizationContext): AuthorizationDecision {
    const type = ctx.interactionType;

    if (ctx.isPlayerDropAction) {
      if (this.policy.allowPlayerDrops) {
        return allow(type, "player_drop_allowed");
      }
      return deny(type, "PLAYER_DROP_BLOCKED", true);
    }

    switch (type) {
      case InteractionType.Door:
      case InteractionType.Actor:
      case InteractionType.Furniture:
      case InteractionType.Other:
        return allow(type, "non_loot_interaction");

      case InteractionType.Container:
        if (this.policy.allowContainerLoot) {
          return allow(type, "container_loot_allowed");
        }
        return deny(type, "CONTAINER_LOOT_BLOCKED", true);

      case InteractionType.Corpse:
        return this.authorizeCorpse(ctx.isCrowsMonster === true);

      case InteractionType.Harvest:
        if (this.policy.allowHarvest) {
          return allow(type, "harvest_allowed");
        }
        return deny(type, "HARVEST_BLOCKED", true);

      case InteractionType.Mining:
        if (this.policy.allowMining) {
          return allow(type, "mining_allowed");
        }
        return deny(type, "MINING_BLOCKED", true);

      case InteractionType.PlayerDrop:
        if (this.policy.allowPlayerDrops) {
          return allow(type, "player_drop_pickup_allowed");
        }
        return deny(type, "PLAYER_DROP_PICKUP_BLOCKED", true);

      case InteractionType.ServerSpawned:
        if (this.policy.allowServerSpawned) {
          return allow(type, "server_spawned_allowed");
        }
        return deny(type, "SERVER_SPAWNED_BLOCKED", true);

      case InteractionType.WorldPickup:
        if (this.policy.allowWorldPickup) {
          return allow(type, "world_pickup_allowed");
        }
        return deny(type, "WORLD_PICKUP_BLOCKED", true);

      default:
        return allow(type, "fallback_allow");
    }
  }

  private authorizeCorpse(isCrowsMonster: boolean): AuthorizationDecision {
    const type = InteractionType.Corpse;

    // Deprecated global override (qualquer cadáver).
    if (this.policy.allowCorpseLoot) {
      return allow(type, "corpse_loot_allowed_deprecated_global");
    }

    if (isCrowsMonster) {
      if (this.policy.allowCrowsMonsterLoot) {
        return allow(type, "crows_monster_corpse_allowed");
      }
      return deny(type, "CROWS_MONSTER_LOOT_BLOCKED", true);
    }

    if (this.policy.allowVanillaCorpseLoot) {
      return allow(type, "vanilla_corpse_loot_allowed");
    }
    return deny(type, "VANILLA_CORPSE_LOOT_BLOCKED", true);
  }
}

function allow(type: InteractionType, reason: string): AuthorizationDecision {
  return {
    allowed: true,
    reason,
    notifyPlayer: false,
    interactionType: type,
  };
}

function deny(
  type: InteractionType,
  reason: string,
  notifyPlayer: boolean,
): AuthorizationDecision {
  return {
    allowed: false,
    reason,
    notifyPlayer,
    interactionType: type,
  };
}
