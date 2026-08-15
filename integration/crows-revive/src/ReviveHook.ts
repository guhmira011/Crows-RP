import { ReviveManager } from "./ReviveManager";
import type { SkyMpReviveApi } from "./types";

export interface ReviveHookOptions {
  mp: SkyMpReviveApi;
  manager: ReviveManager;
  log?: (message: string) => void;
  /** ms entre chamadas a manager.tick(). Default 300 (poll de HP + bleedout). */
  pollIntervalMs?: number;
  /** Injeta o próprio agendador (testável). Default setInterval/clearInterval globais. */
  setIntervalFn?: (handler: () => void, ms: number) => unknown;
  clearIntervalFn?: (handle: unknown) => void;
}

/**
 * Wrapper mais externo de onActivate. Sempre encadeia handler anterior (mesma
 * convenção do DungeonDeathHook). Não mexe em onDeath/onRespawn — não são mais
 * necessários: com o clamp de HP nativo, a morte nunca acontece de verdade.
 */
export class ReviveHook {
  private readonly mp: SkyMpReviveApi;
  private readonly manager: ReviveManager;
  private readonly log: (message: string) => void;
  private readonly pollIntervalMs: number;
  private readonly setIntervalFn: (handler: () => void, ms: number) => unknown;
  private readonly clearIntervalFn: (handle: unknown) => void;

  private prevActivate: SkyMpReviveApi["onActivate"] = null;
  private installed = false;
  private tickHandle: unknown = null;

  constructor(options: ReviveHookOptions) {
    this.mp = options.mp;
    this.manager = options.manager;
    this.log = options.log || ((m) => console.log(`[CROWS_REVIVE] ${m}`));
    this.pollIntervalMs = options.pollIntervalMs ?? 300;
    this.setIntervalFn = options.setIntervalFn || ((h, ms) => setInterval(h, ms));
    this.clearIntervalFn = options.clearIntervalFn || ((h) => clearInterval(h as never));
  }

  start(): void {
    if (this.installed) return;
    this.installed = true;

    this.prevActivate = this.mp.onActivate ?? null;

    this.mp.onActivate = (target, caster) => {
      const result = this.manager.handleActivate(Number(target), Number(caster));
      if (result === false) return false; // consumido pelo revive, não deixa o activate normal (loot etc.) rolar
      return this.callPrevActivate(target, caster);
    };

    this.tickHandle = this.setIntervalFn(() => {
      try {
        this.manager.tick();
      } catch (e) {
        this.log(`erro no tick: ${e instanceof Error ? e.message : String(e)}`);
      }
    }, this.pollIntervalMs);

    this.log("hook instalado");
  }

  stop(): void {
    if (!this.installed) return;
    this.installed = false;

    this.mp.onActivate = this.prevActivate ?? undefined;

    if (this.tickHandle !== null) {
      this.clearIntervalFn(this.tickHandle);
      this.tickHandle = null;
    }
    this.log("hook removido");
  }

  private callPrevActivate(target: number, caster: number): boolean | void {
    if (!this.prevActivate) return undefined;
    try {
      return this.prevActivate(target, caster);
    } catch {
      return undefined;
    }
  }
}
