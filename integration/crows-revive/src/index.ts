import { ReviveHook } from "./ReviveHook";
import { ReviveManager } from "./ReviveManager";
import type { ReviveConfig, ReviveNotification, SkyMpReviveApi } from "./types";

export { ReviveManager } from "./ReviveManager";
export { ReviveHook } from "./ReviveHook";
export * from "./types";

export interface AttachCrowsReviveOptions {
  mp: SkyMpReviveApi;
  config?: Partial<ReviveConfig>;
  log?: (message: string) => void;
  notify?: (notification: ReviveNotification) => void;
  resolveCharacterId?: (actorId: number) => string | undefined;
}

export interface CrowsReviveService {
  manager: ReviveManager;
  hook: ReviveHook;
  stop: () => void;
}

/**
 * Ponto de entrada único do Revive System — chamado a partir do gamemode.
 *
 *   const revive = attachCrowsRevive({ mp, log: (m) => console.log(m) });
 *   // ... server rodando ...
 *   revive.stop(); // em shutdown/reload, se necessário
 */
export function attachCrowsRevive(options: AttachCrowsReviveOptions): CrowsReviveService {
  const log = options.log || ((m: string) => console.log(`[CROWS_REVIVE] ${m}`));

  const manager = new ReviveManager({
    mp: options.mp,
    config: options.config,
    log,
    notify: options.notify,
    resolveCharacterId: options.resolveCharacterId,
  });

  const hook = new ReviveHook({
    mp: options.mp,
    manager,
    log,
    pollIntervalMs: options.config?.pollIntervalMs,
  });

  hook.start();

  return {
    manager,
    hook,
    stop: () => hook.stop(),
  };
}
