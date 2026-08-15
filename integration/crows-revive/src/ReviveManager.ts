import {
  DEFAULT_REVIVE_CONFIG,
  type ReviveActorState,
  type ReviveConfig,
  type ReviveNotification,
  type SkyMpPercentages,
  type SkyMpReviveApi,
} from "./types";

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

interface DownedRecord {
  actorId: number;
  characterId?: string;
  downedAt: number;
  lastTickAt: number;
  reviverActorId?: number;
  reviveHoldStartedAt?: number;
}

export interface ReviveManagerOptions {
  mp: SkyMpReviveApi;
  config?: Partial<ReviveConfig>;
  log?: (message: string) => void;
  /** Clock injetável — testes usam tempo fake. Default Date.now. */
  now?: () => number;
  notify?: (notification: ReviveNotification) => void;
  resolveCharacterId?: (actorId: number) => string | undefined;
}

/**
 * Máquina de estados autoritativa do Revive System.
 *
 * IMPORTANTE — histórico das correções que levaram a este design:
 *
 * 1. `onPlayerChangeValue` (hook "antes do dano") NÃO existe no SkyMP.
 * 2. `onDeath` só dispara DEPOIS da morte nativa já ter acontecido, e o
 *    critério "formId >= 0xff000000 = jogador" também captura mobs
 *    dinâmicos (mp.place) — bug real que derrubou o servidor em produção.
 * 3. Auto-respawn com HP cheio ao expirar o downed não é morte de verdade —
 *    o pedido original sempre foi: vida real (%) drenando, e ao voltar pro
 *    piso do clamp, morte de verdade acontece.
 *
 * Design definitivo: patch no C++ do SkyMP (`MpActor::SetPercentage`)
 * adiciona `minHealthPercentage` — quando setado por ator, o motor NUNCA
 * chama Kill() por aquele ator, só trava o HP nesse valor (default 1%,
 * `downedHealthFraction`). HP nunca cai abaixo disso via combate normal.
 *
 * CONSCIOUS -> DOWNED: poll detecta health <= downedHealthFraction (o
 *   clamp segurou um golpe fatal). Setamos percentages.health de volta pra
 *   `downedStartFraction` (default 60%) — essa é a "vida do downed" que o
 *   jogador vê na própria barra de HP normal.
 * DOWNED (tick): desconta `downedDecayPerSecond` (default 1%/seg) + o dano
 *   extra que o ator tentou levar enquanto caído (`downedDamageAccum`,
 *   exposto pelo patch, em fração 0-1 — mesma unidade de percentages.health).
 * DOWNED -> CONSCIOUS: outro jogador segura a interação (revive parcial).
 * DOWNED -> morte de verdade: quando a vida volta a bater no clamp,
 *   desligamos o clamp (`minHealthPercentage = 0`) e setamos health = 0 —
 *   SÓ AÍ o motor mata o ator de verdade (`Kill()`), que aciona o respawn
 *   nativo do jogo (já usa o spawnPoint configurado pelo crows-spawn).
 */
export class ReviveManager {
  private readonly mp: SkyMpReviveApi;
  private readonly config: ReviveConfig;
  private readonly log: (message: string) => void;
  private readonly now: () => number;
  private readonly notify: (notification: ReviveNotification) => void;
  private readonly resolveCharacterId?: (actorId: number) => string | undefined;

  private readonly states = new Map<number, DownedRecord>();
  /** Atores em quem já garantimos o clamp de HP (evita mp.set repetido). Removido na morte real, pra reaplicar na próxima vida. */
  private readonly clampedActors = new Set<number>();

  constructor(options: ReviveManagerOptions) {
    this.mp = options.mp;
    this.config = { ...DEFAULT_REVIVE_CONFIG, ...options.config };
    this.log = options.log || ((m) => console.log(`[CROWS_REVIVE] ${m}`));
    this.now = options.now || (() => Date.now());
    this.notify = options.notify || (() => {});
    this.resolveCharacterId = options.resolveCharacterId;
  }

  getState(actorId: number): ReviveActorState {
    return this.states.has(actorId) ? "DOWNED" : "CONSCIOUS";
  }

  isDowned(actorId: number): boolean {
    return this.states.has(actorId);
  }

  private getOnlinePlayers(): number[] {
    if (!this.mp.get) return [];
    try {
      const raw = this.mp.get(0, "onlinePlayers");
      return Array.isArray(raw) ? (raw as number[]) : [];
    } catch (e) {
      this.log(`falha ao ler onlinePlayers: ${errMsg(e)}`);
      return [];
    }
  }

  private getPercentages(actorId: number): SkyMpPercentages | undefined {
    if (!this.mp.get) return undefined;
    try {
      const raw = this.mp.get(actorId, "percentages") as SkyMpPercentages | undefined;
      if (!raw || typeof raw.health !== "number") return undefined;
      return raw;
    } catch (e) {
      this.log(`falha ao ler percentages do ator ${actorId}: ${errMsg(e)}`);
      return undefined;
    }
  }

  /** "percentages" exige os 3 campos juntos — lê o atual e sobrescreve só o que for passado. */
  private setPercentages(actorId: number, patch: Partial<SkyMpPercentages>): void {
    if (!this.mp.set) return;
    const current = this.getPercentages(actorId) ?? { health: 1, magicka: 1, stamina: 1 };
    const next: SkyMpPercentages = { ...current, ...patch };
    try {
      this.mp.set(actorId, "percentages", next);
    } catch (e) {
      this.log(`falha ao setar percentages do ator ${actorId}: ${errMsg(e)}`);
    }
  }

  private setMinHealthClamp(actorId: number, value: number): void {
    try {
      this.mp.set?.(actorId, "minHealthPercentage", value);
    } catch (e) {
      this.log(`falha ao ajustar clamp de HP no ator ${actorId}: ${errMsg(e)}`);
    }
  }

  private ensureClamp(actorId: number): void {
    if (this.clampedActors.has(actorId)) return;
    this.setMinHealthClamp(actorId, this.config.downedHealthFraction);
    this.clampedActors.add(actorId);
  }

  private enterDowned(actorId: number): void {
    const characterId = this.resolveCharacterId?.(actorId);
    const nowMs = this.now();
    this.consumeDownedDamageAccum(actorId); // zera qualquer resto do próprio golpe fatal
    this.states.set(actorId, {
      actorId,
      characterId,
      downedAt: nowMs,
      lastTickAt: nowMs,
    });
    // Sobe de volta pro início da "vida de downed" — é essa % que dá pra ver
    // na barra de HP normal, descendo com o tempo/dano até bater no clamp de novo.
    this.setPercentages(actorId, { health: this.config.downedStartFraction });
    this.sendAnimEvent(actorId, this.config.downedAnimEvent);
    this.log(`ator ${actorId.toString(16)} caiu inconsciente (downed)`);
    this.notify({
      event: "revive_downed",
      actorId,
      characterId,
      lifeRemaining: this.config.downedStartFraction,
      lifeMax: this.config.downedStartFraction,
    });
  }

  /**
   * Lê e ZERA (consume) a fração de dano (0-1, mesma unidade de
   * percentages.health) tentada além do clamp desde a última leitura —
   * exposta pelo patch nativo `downedDamageAccum`.
   */
  private consumeDownedDamageAccum(actorId: number): number {
    if (!this.mp.get) return 0;
    try {
      const raw = this.mp.get(actorId, "downedDamageAccum");
      return typeof raw === "number" && raw > 0 ? raw : 0;
    } catch (e) {
      this.log(`falha ao ler downedDamageAccum do ator ${actorId}: ${errMsg(e)}`);
      return 0;
    }
  }

  /**
   * Debug.SendAnimationEvent(akActor, sEventName) via callPapyrusFunction —
   * confirmado como o equivalente correto de `player.sae`.
   */
  private sendAnimEvent(actorId: number, eventName: string): void {
    if (!this.mp.callPapyrusFunction || !this.mp.getDescFromId) return;
    try {
      const desc = this.mp.getDescFromId(actorId);
      this.mp.callPapyrusFunction("global", "Debug", "SendAnimationEvent", null, [
        { desc, type: "form" },
        eventName,
      ]);
    } catch (e) {
      this.log(`falha ao enviar anim event "${eventName}" no ator ${actorId}: ${errMsg(e)}`);
    }
  }

  /**
   * Chamado pelo hook onActivate. `caster` tenta reanimar `target`.
   * Exige segurar a interação (ativações repetidas) por reviveHoldSeconds.
   */
  handleActivate(target: number, caster: number): boolean | void {
    const rec = this.states.get(target);
    if (!rec) return undefined; // não está downed, fluxo normal do jogo

    if (caster === target) return false; // não reanima a si próprio
    if (rec.reviverActorId && rec.reviverActorId !== caster) {
      return false; // já tem alguém reanimando
    }

    const nowMs = this.now();

    if (!rec.reviverActorId) {
      rec.reviverActorId = caster;
      rec.reviveHoldStartedAt = nowMs;
      this.sendAnimEvent(caster, this.config.reviverStartAnimEvent);
      this.notify({
        event: "revive_progress",
        actorId: target,
        reviverActorId: caster,
        secondsRemaining: this.config.reviveHoldSeconds,
      });
      return false;
    }

    const elapsedSeconds = (nowMs - (rec.reviveHoldStartedAt ?? nowMs)) / 1000;
    if (elapsedSeconds < this.config.reviveHoldSeconds) {
      this.notify({
        event: "revive_progress",
        actorId: target,
        reviverActorId: caster,
        secondsRemaining: Math.max(0, this.config.reviveHoldSeconds - elapsedSeconds),
      });
      return false;
    }

    this.completeRevive(target, caster);
    return false;
  }

  private completeRevive(actorId: number, reviverActorId: number): void {
    const rec = this.states.get(actorId);
    this.states.delete(actorId);

    this.setPercentages(actorId, { health: this.config.reviveHealthFraction });
    this.sendAnimEvent(actorId, this.config.reviveAnimEvent);
    this.sendAnimEvent(reviverActorId, this.config.reviverStopAnimEvent);
    this.log(`ator ${actorId.toString(16)} reanimado por ${reviverActorId.toString(16)}`);
    this.notify({
      event: "revive_completed",
      actorId,
      reviverActorId,
      characterId: rec?.characterId,
    });
  }

  /**
   * Cancela uma tentativa de reanimação em progresso (ex.: reanimador se afastou,
   * soltou o botão de ação, ou também caiu). Não afeta o decaimento da vida.
   */
  cancelReviveAttempt(target: number, reviverActorId?: number): void {
    const rec = this.states.get(target);
    if (!rec || !rec.reviverActorId) return;
    if (reviverActorId !== undefined && rec.reviverActorId !== reviverActorId) return;
    const caster = rec.reviverActorId;
    rec.reviverActorId = undefined;
    rec.reviveHoldStartedAt = undefined;
    this.sendAnimEvent(caster, this.config.reviverStopAnimEvent);
  }

  /**
   * Poll periódico (chamar a cada config.pollIntervalMs). Faz três coisas:
   * 1. Varre onlinePlayers pra detectar quem bateu no clamp de HP (novo downed).
   * 2. Pra quem já está downed: desconta a vida (%/seg + dano extra levado
   *    enquanto caído) e notifica o HUD.
   * 3. Quem voltar a bater no clamp: morte de verdade.
   */
  tick(): void {
    const nowMs = this.now();

    for (const actorId of this.getOnlinePlayers()) {
      this.ensureClamp(actorId);
      if (this.states.has(actorId)) continue;
      // Ainda em respawn nativo (pós morte real) — o motor ignora nossos
      // writes de percentages nesse meio-tempo (MpActor::SetPercentage(s) tem
      // guard `if (IsDead() || isRespawning) return;`). Se agirmos aqui, o
      // health lido continua "preso" no valor da morte (0), e reentrávamos em
      // downed / matávamos de novo em loop, várias vezes por segundo. Espera
      // o respawn nativo terminar (isDead volta a false) antes de olhar de novo.
      if (this.mp.get?.(actorId, "isDead")) continue;
      const pct = this.getPercentages(actorId);
      if (pct && pct.health <= this.config.downedHealthFraction + 1e-4) {
        this.enterDowned(actorId);
      }
    }

    for (const [actorId, rec] of this.states) {
      const elapsedSeconds = (nowMs - rec.lastTickAt) / 1000;
      rec.lastTickAt = nowMs;

      const decay = elapsedSeconds * this.config.downedDecayPerSecond;
      const extraDamage = this.consumeDownedDamageAccum(actorId);
      const current = this.getPercentages(actorId)?.health ?? this.config.downedHealthFraction;
      const nextHealth = current - decay - extraDamage;

      if (nextHealth <= this.config.downedHealthFraction + 1e-4) {
        this.finalizeDeath(actorId, rec);
        continue;
      }

      this.setPercentages(actorId, { health: nextHealth });
      this.notify({
        event: "revive_life_update",
        actorId,
        characterId: rec.characterId,
        lifeRemaining: nextHealth,
        lifeMax: this.config.downedStartFraction,
      });
    }
  }

  /**
   * Vida bateu de volta no clamp — ninguém reanimou a tempo (ou o dano foi
   * demais). Desliga o clamp e força health=0: só agora o motor mata o ator
   * de verdade, disparando o respawn nativo do jogo.
   */
  private finalizeDeath(actorId: number, rec: DownedRecord): void {
    this.states.delete(actorId);
    this.setMinHealthClamp(actorId, 0);
    this.clampedActors.delete(actorId); // reaplica o clamp na próxima vida (próximo tick já vê o ator online de novo)
    this.setPercentages(actorId, { health: 0 }); // clamp já desligado -> Kill() real
    this.log(`ator ${actorId.toString(16)} morreu de verdade (vida de downed esgotada)`);
    this.notify({ event: "revive_bleedout_death", actorId, characterId: rec.characterId });
  }

  /** Limpa estado sem side-effects (desconexão, cleanup de servidor, etc.). */
  forceClear(actorId: number): void {
    this.states.delete(actorId);
    this.clampedActors.delete(actorId);
  }
}
