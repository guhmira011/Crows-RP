/**
 * Após trade COMPLETED: toca IdleGive no PC local.
 * Preferência: Debug.SendAnimationEvent (mais confiável que PlayIdle no player).
 * Papyrus só roda dentro de `update`.
 */
import type { SkyrimPlatformApi, SkyrimPlatformActor } from "./types";

/** Skyrim.esm IdleGive */
export const IDLE_GIVE_FORM_ID = 0x000b5e20;
export const IDLE_GIVE_EVENT = "IdleGive";

export class TradeGiveIdle {
  private pendingSessionId: string | null = null;
  private lastPlayedSessionId: string | null = null;
  private attempts = 0;
  private delayFrames = 0;
  private readonly maxAttempts = 180; // ~3s @ 60fps após o delay
  private readonly initialDelayFrames = 45; // ~0.75s para CEF/menu soltar

  constructor(
    private readonly sp: SkyrimPlatformApi,
    private readonly log: (m: string) => void = () => {},
  ) {}

  /** Enfileira IdleGive uma vez por sessionId. */
  queue(sessionId: string | null | undefined, opts?: { delayFrames?: number }): void {
    const sid = String(sessionId || "").trim() || `anon:${Date.now()}`;
    if (sid === this.lastPlayedSessionId) return;
    if (this.pendingSessionId === sid) return;
    this.pendingSessionId = sid;
    this.attempts = 0;
    this.delayFrames = Math.max(0, opts?.delayFrames ?? this.initialDelayFrames);
    this.log(`IdleGive enfileirado session=${sid} delayFrames=${this.delayFrames}`);
  }

  /** Chamar em todo `update`. */
  tick(opts?: { uiBlocking?: boolean }): boolean {
    if (!this.pendingSessionId) return false;

    if (this.delayFrames > 0) {
      this.delayFrames -= 1;
      return false;
    }

    // UI aberta: espera um pouco, não desiste.
    if (opts?.uiBlocking) {
      this.attempts += 1;
      if (this.attempts >= this.maxAttempts) {
        this.log(`IdleGive abort — UI ainda aberta session=${this.pendingSessionId}`);
        this.pendingSessionId = null;
      }
      return false;
    }

    const sessionId = this.pendingSessionId;
    this.attempts += 1;

    try {
      this.prepareActor();
      const actor = this.getPlayerActor();
      if (!actor) {
        if (this.attempts >= this.maxAttempts) {
          this.log(`IdleGive abort — player ausente session=${sessionId}`);
          this.pendingSessionId = null;
        }
        return false;
      }

      const methods: string[] = [];
      let fired = false;

      // 1) SendAnimationEvent — o mais próximo do console playidle / graph force
      if (this.sendAnimationEvent(actor, IDLE_GIVE_EVENT)) {
        methods.push("SendAnimationEvent");
        fired = true;
      }

      // 2) PlayIdle(IdleGive form) via callNative / método
      if (this.playIdleForm(actor, IDLE_GIVE_FORM_ID)) {
        methods.push("PlayIdle");
        fired = true;
      }

      if (fired) {
        this.lastPlayedSessionId = sessionId;
        this.pendingSessionId = null;
        this.log(`IdleGive disparado session=${sessionId} via=${methods.join("+")}`);
        return true;
      }

      if (this.attempts === 1 || this.attempts % 30 === 0) {
        this.log(`IdleGive ainda falhando attempt=${this.attempts} session=${sessionId}`);
      }

      if (this.attempts >= this.maxAttempts) {
        this.log(`IdleGive falhou após retries session=${sessionId}`);
        this.pendingSessionId = null;
      }
      return false;
    } catch (err) {
      this.log(`IdleGive erro: ${err instanceof Error ? err.message : String(err)}`);
      if (this.attempts >= this.maxAttempts) this.pendingSessionId = null;
      return false;
    }
  }

  private getPlayerActor(): SkyrimPlatformActor | null {
    const playerRaw = this.sp.Game?.getPlayer?.() ?? null;
    if (!playerRaw) return null;
    return this.sp.Actor?.from?.(playerRaw) ?? playerRaw;
  }

  private prepareActor(): void {
    try {
      // Libera foco do browser se ainda estiver preso.
      if (this.sp.browser && typeof this.sp.browser.setFocused === "function") {
        this.sp.browser.setFocused(false);
      }
    } catch {
      /* ignore */
    }
    try {
      if (this.sp.Ui?.closeMenu) {
        this.sp.Ui.closeMenu("Journal Menu");
        this.sp.Ui.closeMenu("TweenMenu");
      }
    } catch {
      /* ignore */
    }
    try {
      const actor = this.getPlayerActor();
      if (!actor) return;
      // Guarda arma — IdleGive falha com frequência se weapon drawn.
      if (typeof this.sp.callNative === "function") {
        this.sp.callNative("Actor", "SheatheWeapon", actor);
      }
    } catch {
      /* ignore */
    }
  }

  private sendAnimationEvent(actor: SkyrimPlatformActor, eventName: string): boolean {
    try {
      const dbg = (this.sp as SkyrimPlatformApi & { Debug?: { sendAnimationEvent?: (a: unknown, e: string) => void } })
        .Debug;
      if (dbg && typeof dbg.sendAnimationEvent === "function") {
        dbg.sendAnimationEvent(actor, eventName);
        return true;
      }
    } catch {
      /* fall through */
    }
    try {
      if (typeof this.sp.callNative === "function") {
        // Debug.SendAnimationEvent(Actor akRef, string asEventName) — global
        this.sp.callNative("Debug", "SendAnimationEvent", null, actor, eventName);
        return true;
      }
    } catch (err) {
      this.log(
        `SendAnimationEvent falhou: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return false;
  }

  private playIdleForm(actor: SkyrimPlatformActor, formId: number): boolean {
    try {
      const idleRaw = this.sp.Game?.getFormEx?.(formId) ?? null;
      if (!idleRaw) return false;
      const idle = this.sp.Idle?.from?.(idleRaw) ?? idleRaw;

      if (typeof actor.playIdle === "function") {
        const ok = Boolean(actor.playIdle(idle));
        if (ok) return true;
      }
      if (typeof this.sp.callNative === "function") {
        const result = this.sp.callNative("Actor", "PlayIdle", actor, idle);
        // PlayIdle pode devolver false mesmo quando o graph aceita o evento;
        // se SendAnimationEvent já rodou, isso é reforço.
        return result !== false && result !== null && result !== undefined
          ? Boolean(result)
          : false;
      }
    } catch (err) {
      this.log(`PlayIdle falhou: ${err instanceof Error ? err.message : String(err)}`);
    }
    return false;
  }

  reset(): void {
    this.pendingSessionId = null;
    this.attempts = 0;
    this.delayFrames = 0;
  }
}
