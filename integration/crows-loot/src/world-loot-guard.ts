import {
  CrowsMonsterRegistry,
  type CrowsMobMeta,
} from "./crows-monster-registry";
import { CorpseLootOpener } from "./corpse-loot-opener";
import {
  classifyInteraction,
  isDynamicFormId,
} from "./interaction-classifier";
import { InteractionType, ReferenceOrigin } from "./interaction-types";
import {
  LootAuthorizationService,
  type AuthorizationDecision,
} from "./loot-authorization.service";
import type { LootPolicy } from "./loot-policy";
import { LootAuditLogger } from "./logging";
import { ReferenceOriginRegistry } from "./reference-origin-registry";

export interface SkyMpLootApi {
  get?: (formId: number, propertyName: string) => unknown;
  set?: (formId: number, propertyName: string, value: unknown) => void;
  place?: (baseFormId: number) => number;
  sendCustomPacket?: (userId: number, jsonContent: string) => void;
  lookupEspmRecordById?: (globalRecordId: number) => {
    record?: { id?: number; editorId?: string; type?: string };
  };
  getIdFromDesc?: (desc: string) => number;
  getDescFromId?: (formId: number) => string;
  getUserByActor?: (actorFormId: number) => number;
  onActivate?: ((target: number, caster: number) => boolean | void) | null;
  onDeath?: ((actorId: number, killerId: number) => void) | null;
  onTakeItem?:
    | ((
        source: number,
        actor: number,
        baseId: number,
        count: number,
      ) => boolean | void)
    | null;
  onPutItem?:
    | ((
        target: number,
        actor: number,
        baseId: number,
        count: number,
      ) => boolean | void)
    | null;
  onDropItem?:
    | ((actor: number, baseId: number, count: number) => boolean | void)
    | null;
}

export interface InventoryBackendClient {
  takeContainer(payload: {
    characterId?: string;
    profileId?: number;
    containerId: string | number;
    dungeonId: string;
    generation: number;
    dungeonState?: string;
    baseId: number;
    count: number;
    idempotencyKey: string;
  }): Promise<{
    ok: boolean;
    status?: string;
    errorCode?: string | null;
    playerInventory?: Array<{ baseId: number; count: number }>;
    containerInventory?: Array<{ baseId: number; count: number }>;
  } | null>;
}

export interface HudLike {
  showNotification?: (
    userId: number,
    notification: {
      id?: string;
      type?: string;
      message: string;
      durationMs?: number;
      createdAt?: number;
      title?: string;
    },
  ) => void;
}

/** Minimal API from crows-dungeons — injected to avoid circular imports. */
export interface DungeonLootAccessApi {
  isDungeonContainer?(
    referenceId: number,
    worldOrCellDesc?: string | null,
  ): boolean;
  isDungeonStash(referenceId: number): boolean;
  canActivateStash(referenceId: number, playerId: number): boolean;
  canTakeFromStash(referenceId: number, playerId: number): boolean;
  canPutInStash?(referenceId: number, playerId: number): boolean;
  canActivateContainer?(
    referenceId: number,
    playerId: number,
    worldOrCellDesc?: string | null,
  ): boolean;
  canTakeFromContainer?(
    referenceId: number,
    playerId: number,
    worldOrCellDesc?: string | null,
  ): boolean;
  canPutInContainer?(
    referenceId: number,
    playerId: number,
    worldOrCellDesc?: string | null,
  ): boolean;
  getBlockedMessage?(
    referenceId: number,
    worldOrCellDesc?: string | null,
  ): string | undefined;
  observeContainer?(
    referenceId: number,
    worldOrCellDesc?: string | null,
    baseRecordType?: string | null,
  ): boolean;
  getContainerContext?(
    referenceId: number,
    worldOrCellDesc?: string | null,
  ): {
    dungeonId: string;
    generation: number;
    state: string;
  } | null;
}

export interface WorldLootGuardOptions {
  mp: SkyMpLootApi;
  auth: LootAuthorizationService;
  policy: LootPolicy;
  registry?: ReferenceOriginRegistry;
  crowsMonsters?: CrowsMonsterRegistry;
  getHud?: () => HudLike | null | undefined;
  /** Lazy getter so dungeons can attach after loot. */
  getDungeonLootAccess?: () => DungeonLootAccessApi | null | undefined;
  inventoryBackend?: InventoryBackendClient | null;
  resolveCharacterId?: (actorId: number) => string | undefined;
  log?: (message: string) => void;
}

interface EspmInfo {
  baseId: number | null;
  recordType: string | null;
  editorId: string | null;
}

/**
 * Instala hooks SkyMP e aplica a policy antes de qualquer mutação de inventário.
 */
export class WorldLootGuard {
  private readonly mp: SkyMpLootApi;
  private readonly auth: LootAuthorizationService;
  private readonly policy: LootPolicy;
  private readonly registry: ReferenceOriginRegistry;
  private readonly crowsMonsters: CrowsMonsterRegistry;
  private readonly corpseOpener: CorpseLootOpener;
  private readonly getHud: () => HudLike | null | undefined;
  private readonly getDungeonLootAccess: () =>
    | DungeonLootAccessApi
    | null
    | undefined;
  private readonly inventoryBackend: InventoryBackendClient | null;
  private readonly resolveCharacterId: (actorId: number) => string | undefined;
  private readonly audit: LootAuditLogger;
  private readonly log: (message: string) => void;
  private readonly notifyCooldown = new Map<string, number>();
  /** formIds que passaram por onDeath (fallback se isDead atrasar no get). */
  private readonly deadActors = new Set<number>();
  private stopped = false;

  private prevActivate: SkyMpLootApi["onActivate"];
  private prevTake: SkyMpLootApi["onTakeItem"];
  private prevDrop: SkyMpLootApi["onDropItem"];
  private prevPut: SkyMpLootApi["onPutItem"];
  private prevDeath: SkyMpLootApi["onDeath"];

  constructor(options: WorldLootGuardOptions) {
    this.mp = options.mp;
    this.auth = options.auth;
    this.policy = options.policy;
    this.registry =
      options.registry || new ReferenceOriginRegistry(options.mp);
    this.crowsMonsters =
      options.crowsMonsters || new CrowsMonsterRegistry(options.mp);
    this.getHud = options.getHud || (() => null);
    this.getDungeonLootAccess = options.getDungeonLootAccess || (() => null);
    this.inventoryBackend = options.inventoryBackend || null;
    this.resolveCharacterId = options.resolveCharacterId || (() => undefined);
    this.log = options.log || ((m) => console.log(`[CROWS_LOOT] ${m}`));
    this.audit = new LootAuditLogger(
      this.log,
      options.policy.repeatLogCooldownMs,
    );
    this.corpseOpener = new CorpseLootOpener({
      mp: options.mp,
      log: this.log,
    });
  }

  start(): void {
    this.prevActivate = this.mp.onActivate;
    this.prevTake = this.mp.onTakeItem;
    this.prevDrop = this.mp.onDropItem;
    this.prevPut = this.mp.onPutItem;
    this.prevDeath = this.mp.onDeath;

    this.mp.onActivate = (target, caster) => this.handleActivate(target, caster);
    this.mp.onTakeItem = (source, actor, baseId, count) =>
      this.handleTakeItem(source, actor, baseId, count);
    this.mp.onDropItem = (actor, baseId, count) =>
      this.handleDropItem(actor, baseId, count);
    this.mp.onPutItem = (target, actor, baseId, count) =>
      this.handlePutItem(target, actor, baseId, count);
    this.mp.onDeath = (actorId, killerId) => {
      try {
        this.deadActors.add(Number(actorId));
      } catch {
        // ignore
      }
      return this.chain(this.prevDeath, actorId, killerId);
    };

    this.audit.emit(
      {
        event: "loot_guard_started",
        allowWorldPickup: this.policy.allowWorldPickup,
        allowContainerLoot: this.policy.allowContainerLoot,
        allowCorpseLoot: this.policy.allowCorpseLoot,
        allowCrowsMonsterLoot: this.policy.allowCrowsMonsterLoot,
        allowVanillaCorpseLoot: this.policy.allowVanillaCorpseLoot,
        allowHarvest: this.policy.allowHarvest,
        allowMining: this.policy.allowMining,
        allowPlayerDrops: this.policy.allowPlayerDrops,
        allowServerSpawned: this.policy.allowServerSpawned,
      },
      true,
    );
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.mp.onActivate = this.prevActivate ?? undefined;
    this.mp.onTakeItem = this.prevTake ?? undefined;
    this.mp.onDropItem = this.prevDrop ?? undefined;
    this.mp.onPutItem = this.prevPut ?? undefined;
    this.mp.onDeath = this.prevDeath ?? undefined;
  }

  getRegistry(): ReferenceOriginRegistry {
    return this.registry;
  }

  getCrowsMonsters(): CrowsMonsterRegistry {
    return this.crowsMonsters;
  }

  /** API para outros módulos marcarem loot spawnado pelo servidor. */
  registerServerSpawned(
    formId: number,
    meta?: { baseId?: number; note?: string },
  ): void {
    this.registry.markServerSpawned(formId, meta);
  }

  /** Marca actor spawnado pelo Crows-monsters (corpse loot seletivo). */
  registerCrowsMonster(formId: number, meta: CrowsMobMeta): void {
    this.crowsMonsters.register(formId, meta);
  }

  private handleActivate(target: number, caster: number): boolean {
    if (this.stopped) return true;

    // Log incondicional em debug — prova que onActivate do guard está vivo.
    if (this.isLootDebugEnabled()) {
      this.audit.emit(
        {
          event: "activate_received",
          level: "DEBUG",
          referenceId: `0x${Number(target).toString(16)}`,
          playerId: caster,
        },
        true,
      );
    }

    // Classify first so dungeon lock only applies to CONT (not DOOR exits).
    const classified = this.classifyRef(target);
    const dungeonDecision = this.evaluateDungeonContainer(
      target,
      caster,
      "activate",
      classified.baseRecordType,
    );
    if (dungeonDecision === false) return false;
    if (dungeonDecision === true) {
      return this.chain(this.prevActivate, target, caster);
    }

    const decision = this.auth.canInteract({
      interactionType: classified.interactionType,
      isCrowsMonster: classified.isCrowsMonster,
    });

    if (this.isLootDebugEnabled()) {
      const isActorLike =
        classified.interactionType === InteractionType.Corpse ||
        classified.interactionType === InteractionType.Actor ||
        classified.baseRecordType === "NPC_" ||
        classified.baseRecordType === "ACHR";
      if (isActorLike) {
        this.audit.emit(
          {
            event: "actor_activate_decision",
            level: "DEBUG",
            referenceId: `0x${Number(target).toString(16)}`,
            playerId: caster,
            interactionType: classified.interactionType,
            isCrowsMonster: classified.isCrowsMonster,
            allowed: decision.allowed,
            reason: decision.reason,
            isDead: classified.isDead,
            baseRecordType: classified.baseRecordType,
            inDeadSet: this.deadActors.has(Number(target)),
          },
          true,
        );
      }
    }

    if (!decision.allowed) {
      this.onDenied({
        decision,
        playerActorId: caster,
        referenceId: target,
        baseId: classified.baseId,
        count: 1,
        event:
          classified.interactionType === InteractionType.Corpse
            ? "corpse_loot_blocked"
            : "world_pickup_blocked",
      });
      return false;
    }

    // SkyMP não abre NPC_ morto nem seta occupant — proxy CONT + pacote ao cliente.
    if (classified.interactionType === InteractionType.Corpse) {
      this.deadActors.add(Number(target));
      const opened = this.corpseOpener.openFromCorpse(caster, target);
      if (!opened) {
        this.audit.emit(
          {
            event: "corpse_open_failed",
            referenceId: `0x${Number(target).toString(16)}`,
            playerId: caster,
            reason: "proxy_or_packet_failed",
          },
          true,
        );
      }
      // Bloqueia default Processing do NPC_ (no-op) — abertura vem do proxy CONT.
      return false;
    }

    // Proxy CONT de cadáver: reparar inventário após EnsureBaseContainerAdded do baú.
    if (this.corpseOpener.isProxy(target)) {
      this.corpseOpener.scheduleInventoryRepair(target);
    }

    return this.chain(this.prevActivate, target, caster);
  }

  private handleTakeItem(
    source: number,
    actor: number,
    baseId: number,
    count: number,
  ): boolean {
    if (this.stopped) return true;

    const classified = this.classifyRef(source);
    const dungeonDecision = this.evaluateDungeonContainer(
      source,
      actor,
      "take",
      classified.baseRecordType,
    );
    if (dungeonDecision === false) {
      this.resyncInventory(actor);
      return false;
    }
    if (dungeonDecision === true) {
      this.takeDungeonContainerAuthoritative(source, actor, baseId, count);
      return false;
    }

    let type = classified.interactionType;

    // Transferência sempre valida a origem (container/cadáver), não o item.
    if (type === InteractionType.Other || type === InteractionType.Furniture) {
      // fallback: se origem tem inventário e não é actor vivo, tratar como container
      if (classified.baseRecordType === "CONT") {
        type = InteractionType.Container;
      }
    }

    const decision = this.auth.canInteract({
      interactionType: type,
      isContainerTransfer: true,
      isCrowsMonster: classified.isCrowsMonster,
    });

    if (!decision.allowed) {
      this.onDenied({
        decision,
        playerActorId: actor,
        referenceId: source,
        baseId,
        itemId: baseId,
        count,
        event:
          type === InteractionType.Corpse
            ? "corpse_loot_blocked"
            : "container_take_blocked",
      });
      this.resyncInventory(actor);
      return false;
    }

    return this.chain(this.prevTake, source, actor, baseId, count);
  }

  private handleDropItem(actor: number, baseId: number, count: number): boolean {
    if (this.stopped) return true;

    const decision = this.auth.canInteract({
      interactionType: InteractionType.PlayerDrop,
      isPlayerDropAction: true,
    });

    if (!decision.allowed) {
      this.onDenied({
        decision,
        playerActorId: actor,
        referenceId: actor,
        baseId,
        itemId: baseId,
        count,
        event: "player_drop_blocked",
      });
      return false;
    }

    // Drop permitido: não temos formId da ref criada aqui (PlaceAtMe ocorre depois).
    // Classificador trata dinâmicos sem metadata como PlayerDroppedItem.
    return this.chain(this.prevDrop, actor, baseId, count);
  }

  private handlePutItem(
    target: number,
    actor: number,
    baseId: number,
    count: number,
  ): boolean {
    if (this.stopped) return true;

    const classified = this.classifyRef(target);
    const dungeonDecision = this.evaluateDungeonContainer(
      target,
      actor,
      "put",
      classified.baseRecordType,
    );
    if (dungeonDecision === false) {
      this.resyncInventory(actor);
      return false;
    }
    return this.chain(this.prevPut, target, actor, baseId, count);
  }

  private takeDungeonContainerAuthoritative(
    source: number,
    actor: number,
    baseId: number,
    count: number,
  ): void {
    const access = this.getDungeonLootAccess?.();
    const cell = this.safeGetString(Number(source), "worldOrCellDesc");
    const ctx = access?.getContainerContext?.(Number(source), cell);
    if (!ctx) {
      this.audit.emit({
        event: "container_take_denied",
        playerId: actor,
        referenceId: `0x${Number(source).toString(16)}`,
        reason: "missing_dungeon_context",
      });
      this.resyncInventory(actor);
      return;
    }
    if (!this.inventoryBackend) {
      this.audit.emit({
        event: "container_take_denied",
        playerId: actor,
        referenceId: `0x${Number(source).toString(16)}`,
        reason: "backend_unavailable",
      });
      this.resyncInventory(actor);
      return;
    }

    const characterId = this.resolveCharacterId(actor);
    let profileId: number | undefined;
    try {
      const raw = this.mp.get?.(actor, "profileId");
      if (raw != null) profileId = Number(raw);
    } catch {
      profileId = undefined;
    }
    const idempotencyKey = [
      "container-take",
      ctx.dungeonId,
      String(ctx.generation),
      String(source),
      String(characterId || profileId || actor),
      `0x${Number(baseId).toString(16)}`,
      String(count),
    ].join(":");

    void this.inventoryBackend
      .takeContainer({
        characterId,
        profileId,
        containerId: source,
        dungeonId: ctx.dungeonId,
        generation: ctx.generation,
        dungeonState: ctx.state,
        baseId,
        count,
        idempotencyKey,
      })
      .then((result) => {
        if (!result || !result.ok) {
          this.audit.emit({
            event: "container_take_denied",
            playerId: actor,
            referenceId: `0x${Number(source).toString(16)}`,
            reason: result?.errorCode || "backend_denied",
          });
          this.resyncInventory(actor);
          return;
        }
        if (Array.isArray(result.playerInventory) && this.mp.set) {
          this.mp.set(actor, "inventory", {
            entries: result.playerInventory.map((e) => ({
              baseId: e.baseId,
              count: e.count,
            })),
          });
        }
        if (Array.isArray(result.containerInventory) && this.mp.set) {
          this.mp.set(source, "inventory", {
            entries: result.containerInventory.map((e) => ({
              baseId: e.baseId,
              count: e.count,
            })),
          });
        }
        this.audit.emit({
          event: "container_take_success",
          playerId: actor,
          referenceId: `0x${Number(source).toString(16)}`,
          itemId: `0x${Number(baseId).toString(16)}`,
          count,
        });
      })
      .catch(() => {
        this.resyncInventory(actor);
      });
  }

  private classifyRef(formId: number): {
    interactionType: InteractionType;
    origin: ReferenceOrigin;
    baseRecordType: string | null;
    baseId: number | null;
    editorId: string | null;
    isCrowsMonster: boolean;
    isDead: boolean | null;
  } {
    const refrType = this.safeGetString(formId, "type");
    const espm = this.resolveEspm(formId);
    let isDead: boolean | null = null;
    if (refrType === "MpActor" || this.deadActors.has(Number(formId))) {
      isDead = this.readIsDead(formId);
      if (this.deadActors.has(Number(formId))) {
        isDead = true;
      }
      // Fallback: alguns builds expõem morte via healthPercentage antes de isDead.
      if (isDead !== true) {
        try {
          const hp = this.mp.get?.(formId, "healthPercentage");
          if (typeof hp === "number" && hp <= 0) isDead = true;
        } catch {
          // ignore
        }
      }
    }

    const meta = this.registry.get(formId);
    const originFromMeta = meta?.origin ?? null;
    const isCrowsMonster = this.resolveIsCrowsMonster(formId);

    const result = classifyInteraction({
      referenceId: formId,
      refrType,
      baseRecordType: espm.recordType,
      editorId: espm.editorId,
      isDead,
      origin: originFromMeta,
      isDynamicRef: isDynamicFormId(formId),
      miningEditorIdPatterns: this.policy.miningEditorIdPatterns,
    });

    return {
      ...result,
      baseId: espm.baseId,
      editorId: espm.editorId,
      isCrowsMonster,
      isDead,
    };
  }

  /** true/false estrito; null se propriedade ausente/ilegível. */
  private readIsDead(formId: number): boolean | null {
    try {
      const raw = this.mp.get?.(formId, "isDead");
      if (raw === true || raw === 1 || raw === "true") return true;
      if (raw === false || raw === 0 || raw === "false") return false;
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Crows monster se:
   * 1) registry / private.crowsMob, ou
   * 2) fallback fase 1: MpActor dinâmico (mp.place) que NÃO é player.
   */
  private resolveIsCrowsMonster(formId: number): boolean {
    if (this.crowsMonsters.isCrowsMonster(formId)) return true;

    if (!isDynamicFormId(formId)) return false;
    try {
      const userId = this.mp.getUserByActor?.(formId);
      if (typeof userId === "number" && userId >= 0) {
        // Actor controlado por jogador — nunca tratar como mob Crows.
        return false;
      }
    } catch {
      // ignore
    }

    // Dinâmico sem userId: típico de mp.place (encontros Crows).
    try {
      const type = this.mp.get?.(formId, "type");
      if (type === "MpActor") return true;
    } catch {
      // ignore
    }
    return false;
  }

  private isLootDebugEnabled(): boolean {
    const v = String(process.env.CROWS_LOOT_DEBUG || "")
      .trim()
      .toLowerCase();
    return v === "1" || v === "true" || v === "yes" || v === "on";
  }

  private resolveEspm(formId: number): EspmInfo {
    let baseId: number | null = null;
    try {
      const baseDesc = this.mp.get?.(formId, "baseDesc");
      if (typeof baseDesc === "string" && baseDesc && this.mp.getIdFromDesc) {
        baseId = Number(this.mp.getIdFromDesc(baseDesc));
      }
    } catch {
      baseId = null;
    }

    // Fallback: lookup pela própria ref (útil se baseDesc falhar)
    const lookupId = baseId && baseId > 0 ? baseId : formId;
    let recordType: string | null = null;
    let editorId: string | null = null;
    try {
      const res = this.mp.lookupEspmRecordById?.(lookupId);
      if (res?.record) {
        recordType = res.record.type ? String(res.record.type) : null;
        editorId = res.record.editorId ? String(res.record.editorId) : null;
        if (!baseId && typeof res.record.id === "number") {
          baseId = Number(res.record.id);
        }
      }
    } catch {
      // ignore
    }

    // Se lookup pela ref retornou REFR, tentar base de novo
    if (recordType === "REFR" && baseId && baseId !== lookupId) {
      try {
        const res = this.mp.lookupEspmRecordById?.(baseId);
        if (res?.record?.type) {
          recordType = String(res.record.type);
          editorId = res.record.editorId
            ? String(res.record.editorId)
            : editorId;
        }
      } catch {
        // ignore
      }
    }

    return { baseId, recordType, editorId };
  }

  private onDenied(args: {
    decision: AuthorizationDecision;
    playerActorId: number;
    referenceId: number;
    baseId?: number | null;
    itemId?: number | null;
    count?: number;
    event: string;
  }): void {
    const hex = (n: number | null | undefined) =>
      n == null || Number.isNaN(Number(n))
        ? undefined
        : `0x${Number(n).toString(16)}`;

    this.audit.emit({
      event: args.event,
      playerId: args.playerActorId,
      referenceId: hex(args.referenceId),
      baseId: hex(args.baseId),
      itemId: hex(args.itemId ?? args.baseId),
      count: args.count ?? 1,
      interactionType: args.decision.interactionType,
      reason: args.decision.reason,
    });

    if (args.decision.notifyPlayer) {
      this.notifyBlocked(args.playerActorId, args.referenceId);
    }
  }

  /**
   * @returns true = dungeon container allowed; false = denied; null = not protected
   */
  private evaluateDungeonContainer(
    referenceId: number,
    playerActorId: number,
    mode: "activate" | "take" | "put",
    baseRecordType?: string | null,
  ): boolean | null {
    let access: DungeonLootAccessApi | null | undefined;
    try {
      access = this.getDungeonLootAccess();
    } catch {
      access = null;
    }
    if (!access) return null;

    const type = String(baseRecordType || "").trim().toUpperCase();
    // Only explicit CONT — never treat DOOR/ACTI/FURN/unknown as dungeon stashes.
    if (type !== "CONT") return null;

    const cell = this.safeGetString(Number(referenceId), "worldOrCellDesc");

    let protectedCont =
      (typeof access.isDungeonContainer === "function" &&
        access.isDungeonContainer(Number(referenceId), cell)) ||
      access.isDungeonStash(Number(referenceId));

    if (!protectedCont && cell) {
      if (typeof access.observeContainer === "function") {
        protectedCont = access.observeContainer(
          Number(referenceId),
          cell,
          "CONT",
        );
      }
    } else if (protectedCont && typeof access.observeContainer === "function") {
      access.observeContainer(Number(referenceId), cell, "CONT");
    }

    if (!protectedCont) return null;

    let allowed = false;
    if (mode === "activate") {
      allowed =
        typeof access.canActivateContainer === "function"
          ? access.canActivateContainer(
              Number(referenceId),
              playerActorId,
              cell,
            )
          : access.canActivateStash(Number(referenceId), playerActorId);
    } else if (mode === "take") {
      allowed =
        typeof access.canTakeFromContainer === "function"
          ? access.canTakeFromContainer(
              Number(referenceId),
              playerActorId,
              cell,
            )
          : access.canTakeFromStash(Number(referenceId), playerActorId);
    } else {
      allowed =
        typeof access.canPutInContainer === "function"
          ? access.canPutInContainer(Number(referenceId), playerActorId, cell)
          : typeof access.canPutInStash === "function"
            ? access.canPutInStash(Number(referenceId), playerActorId)
            : access.canTakeFromStash(Number(referenceId), playerActorId);
    }

    if (allowed) return true;

    this.audit.emit({
      event: "global_dungeon_stash_blocked",
      playerId: playerActorId,
      referenceId: `0x${Number(referenceId).toString(16)}`,
      mode,
      cell: cell || undefined,
      baseRecordType: type || undefined,
    });

    const msg =
      access.getBlockedMessage?.(Number(referenceId), cell) ||
      this.policy.blockedMessage;
    this.notifyBlocked(playerActorId, referenceId, msg);
    return false;
  }

  private notifyBlocked(
    playerActorId: number,
    referenceId: number,
    message?: string,
  ): void {
    const key = `${playerActorId}:${referenceId}`;
    const now = Date.now();
    const prev = this.notifyCooldown.get(key) || 0;
    if (now - prev < this.policy.notificationCooldownMs) return;
    this.notifyCooldown.set(key, now);

    let userId: number | undefined;
    try {
      userId = this.mp.getUserByActor?.(playerActorId);
    } catch {
      userId = undefined;
    }
    if (userId == null) return;

    const hud = this.getHud();
    if (!hud?.showNotification) return;
    try {
      hud.showNotification(Number(userId), {
        id: `loot-blocked-${referenceId}`,
        type: "warning",
        message: message || this.policy.blockedMessage,
        durationMs: 2500,
        createdAt: Date.now(),
      });
    } catch {
      // ignore UI errors
    }
  }

  private resyncInventory(actorId: number): void {
    try {
      if (!this.mp.get || !this.mp.set) return;
      const inv = this.mp.get(actorId, "inventory");
      if (inv) this.mp.set(actorId, "inventory", inv);
    } catch {
      // ignore
    }
  }

  private safeGetString(formId: number, prop: string): string | null {
    try {
      const v = this.mp.get?.(formId, prop);
      return typeof v === "string" ? v : null;
    } catch {
      return null;
    }
  }

  private chain(
    prev: ((...args: never[]) => boolean | void) | null | undefined,
    ...args: unknown[]
  ): boolean {
    if (typeof prev !== "function") return true;
    try {
      const result = (prev as (...a: unknown[]) => boolean | void)(...args);
      if (result === false) return false;
      return true;
    } catch {
      return true;
    }
  }
}
