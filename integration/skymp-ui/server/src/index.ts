import { OfflineSessionRegistry } from "./OfflineSessionRegistry";
import { HudService } from "./HudService";
import type { HudServiceOptions, SkyMpServerApi } from "./HudService";

export { HudService } from "./HudService";
export type { HudServiceOptions, SessionBinding, SessionLookup, SkyMpServerApi } from "./HudService";
export { PlayerHudRepository } from "./PlayerHudRepository";
export { HudPacketValidator } from "./HudPacketValidator";
export { OfflineSessionRegistry } from "./OfflineSessionRegistry";
export * from "./providers";

/**
 * Bootstrap gamemode:
 *   const { attachCrowsHud } = require('.../skymp-ui/server/dist/...');
 *   attachCrowsHud({ svr: mp, sessions: auth.registry });
 */
export function attachCrowsHud(options: HudServiceOptions): HudService {
  const service = new HudService(options);
  service.attach();
  try {
    (globalThis as { __crowsHud?: HudService }).__crowsHud = service;
  } catch {
    /* ignore */
  }
  return service;
}

/**
 * Modo offline/local: registry automatico por userId + HudService.
 * Uso no gamemode.js:
 *   attachCrowsHudOffline(mp);
 */
export function attachCrowsHudOffline(mp: SkyMpServerApi): HudService {
  const sessions = new OfflineSessionRegistry();
  return attachCrowsHud({
    svr: mp,
    sessions,
    log: (m) => console.log(`[CROWS_HUD] ${m}`),
  });
}
