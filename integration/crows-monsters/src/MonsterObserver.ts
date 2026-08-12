/**
 * Observa mp.onDeath / mp.onRespawn.
 *
 * - Crows dynamic (registry): processa morte + return false (bloqueia RespawnWithDelay)
 * - Demais actors: preserva retorno do handler anterior (vanilla/player intactos)
 */
import type { CrowsDeathMode } from "./deathMode";
import { deathModeUsesNative } from "./deathMode";
import type {
  CrowsMonsterRegistry,
  EncounterDeathObserver,
  SpawnedMonsterContext,
} from "./crowsMonsterRegistry";

export type MonsterObserverLog = (message: string) => void;

export interface MonsterObserverMp {
  get?(formId: number, propertyName: string): unknown;
  getUserByActor?(actorFormId: number): number;
  onDeath?: ((actorId: number, killerId: number) => boolean | void) | null;
  onRespawn?: ((actorId: number) => boolean | void) | null;
}

export type ActorKind = "PLAYER" | "CROWS_DYNAMIC_MONSTER" | "VANILLA_NPC" | "OTHER";

export interface MonsterObserverOptions {
  mp: MonsterObserverMp;
  registry: CrowsMonsterRegistry;
  deathMode: CrowsDeathMode;
  /** Progresso encounter + XP (Crows dynamic). */
  encounterDeath?: EncounterDeathObserver;
  /**
   * true se formId é actor de jogador conectado (getUserByActor >= 0).
   * Opcional — se omitido, usa mp.getUserByActor.
   */
  isPlayerActor?: (formId: number) => boolean;
  log?: MonsterObserverLog;
  now?: () => number;
}

export class MonsterObserver {
  private readonly log: MonsterObserverLog;
  private readonly now: () => number;
  private started = false;
  private prevOnDeath: MonsterObserverMp["onDeath"] = null;
  private prevOnRespawn: MonsterObserverMp["onRespawn"] = null;

  constructor(private readonly options: MonsterObserverOptions) {
    this.log = options.log ?? ((m) => console.log(m));
    this.now = options.now ?? (() => Date.now());
  }

  start(): void {
    if (this.started) return;
    if (!deathModeUsesNative(this.options.deathMode)) {
      this.log(
        JSON.stringify({
          event: "crows_monster_observer_skipped",
          reason: "deathMode_poll",
          deathMode: this.options.deathMode,
          ts: this.now(),
        }),
      );
      return;
    }
    this.started = true;
    this.attachDeath();
    this.attachRespawn();
    this.emit({
      event: "crows_monster_observer_started",
      deathMode: this.options.deathMode,
      ts: this.now(),
    });
  }

  stop(): void {
    if (!this.started) return;
    const mp = this.options.mp;
    mp.onDeath = this.prevOnDeath ?? undefined;
    mp.onRespawn = this.prevOnRespawn ?? undefined;
    this.prevOnDeath = null;
    this.prevOnRespawn = null;
    this.started = false;
  }

  isStarted(): boolean {
    return this.started;
  }

  classify(formId: number): ActorKind {
    const id = Number(formId);
    if (!id) return "OTHER";
    if (this.options.registry.has(id)) return "CROWS_DYNAMIC_MONSTER";
    if (this.isPlayerActor(id)) return "PLAYER";
    // Refs vanilla tipicamente < 0xff000000; dinâmicos sem registry = OTHER
    if (id < 0xff000000) return "VANILLA_NPC";
    return "OTHER";
  }

  /** Test helper */
  handleDeathForTest(actorId: number, killerId: number): boolean | void {
    return this.onDeathWrapped(Number(actorId), Number(killerId));
  }

  handleRespawnForTest(actorId: number): boolean | void {
    return this.onRespawnWrapped(Number(actorId));
  }

  private isPlayerActor(formId: number): boolean {
    if (this.options.isPlayerActor) return this.options.isPlayerActor(formId);
    const mp = this.options.mp;
    if (!mp.getUserByActor) return false;
    try {
      const userId = mp.getUserByActor(formId);
      return typeof userId === "number" && userId >= 0;
    } catch {
      return false;
    }
  }

  private attachDeath(): void {
    const mp = this.options.mp;
    this.prevOnDeath = mp.onDeath ?? null;
    mp.onDeath = (actorId, killerId) =>
      this.onDeathWrapped(Number(actorId), Number(killerId));
  }

  private attachRespawn(): void {
    const mp = this.options.mp;
    this.prevOnRespawn = mp.onRespawn ?? null;
    mp.onRespawn = (actorId) => this.onRespawnWrapped(Number(actorId));
  }

  private onDeathWrapped(actorId: number, killerId: number): boolean | void {
    const kind = this.classify(actorId);

    // Side-effects do chain anterior (loot/vanilla) sempre executam primeiro.
    const previousResult = this.callPreviousDeath(actorId, killerId);

    if (kind === "CROWS_DYNAMIC_MONSTER") {
      this.processCrowsDeath(actorId, killerId);
      // Bloqueia RespawnWithDelay nativo (~25s) só para dinâmicos Crows.
      return false;
    }

    return previousResult;
  }

  private onRespawnWrapped(actorId: number): boolean | void {
    const previousResult = this.callPreviousRespawn(actorId);
    const ctx = this.options.registry.get(actorId);
    if (ctx) {
      this.emit({
        event: "crows_unexpected_dynamic_respawn",
        formId: actorId,
        monsterId: ctx.monsterId,
        templateId: ctx.templateId,
        encounterId: ctx.encounterId,
        zoneId: ctx.zoneId,
        deathReported: ctx.monster.deathReported === true,
        level: "WARNING",
        ts: this.now(),
      });
    }
    return previousResult;
  }

  private processCrowsDeath(actorId: number, killerId: number): void {
    const ctx = this.options.registry.get(actorId);
    if (!ctx) return;

    // Mesmo se já reportado: onDeath ainda retorna false (caller).
    if (ctx.monster.deathReported === true) {
      this.emit({
        event: "crows_duplicate_death_observed",
        source: "onDeath",
        formId: actorId,
        monsterId: ctx.monsterId,
        templateId: ctx.templateId,
        ts: this.now(),
      });
      return;
    }

    this.emit({
      event: "crows_monster_death",
      formId: actorId,
      monsterId: ctx.monsterId,
      templateId: ctx.templateId,
      zoneId: ctx.zoneId,
      encounterId: ctx.encounterId,
      killerId,
      deathMode: this.options.deathMode,
      ts: this.now(),
    });

    this.options.encounterDeath?.onMonsterDeath({
      formId: actorId,
      killerActorId: killerId,
      monsterId: ctx.monsterId,
      templateId: ctx.templateId,
      encounterId: ctx.encounterId,
      zoneId: ctx.zoneId,
    });
  }

  private callPreviousDeath(
    actorId: number,
    killerId: number,
  ): boolean | void {
    const prev = this.prevOnDeath;
    if (typeof prev !== "function") return undefined;
    try {
      return prev(actorId, killerId);
    } catch (e) {
      this.emit({
        event: "crows_monster_observer_prev_death_error",
        formId: actorId,
        error: e instanceof Error ? e.message : String(e),
        ts: this.now(),
      });
      return undefined;
    }
  }

  private callPreviousRespawn(actorId: number): boolean | void {
    const prev = this.prevOnRespawn;
    if (typeof prev !== "function") return undefined;
    try {
      return prev(actorId);
    } catch (e) {
      this.emit({
        event: "crows_monster_observer_prev_respawn_error",
        formId: actorId,
        error: e instanceof Error ? e.message : String(e),
        ts: this.now(),
      });
      return undefined;
    }
  }

  private emit(payload: Record<string, unknown>): void {
    this.log(JSON.stringify(payload));
  }
}

export type { SpawnedMonsterContext };
