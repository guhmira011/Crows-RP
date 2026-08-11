export { AuthService } from "./AuthService";
export type { AuthServiceOptions, SkyMpApi } from "./AuthService";
export { GameTicketClient } from "./GameTicketClient";
export { PlayerSessionRegistry } from "./PlayerSessionRegistry";

import { AuthService } from "./AuthService";

/**
 * Bootstrap for gamemode.js:
 *   const { attachSkyrimRpAuth } = require('./skymp-auth');
 *   attachSkyrimRpAuth(mp);
 */
export function attachSkyrimRpAuth(mp: import("./AuthService").SkyMpApi): AuthService {
  const apiBase = process.env.SKYRPR_API_BASE || "http://127.0.0.1:8080";
  const serviceKey = process.env.SKYRPR_SERVICE_KEY || "";
  const serverId = process.env.SKYRPR_SERVER_ID || "skyrp-local-1";
  const service = new AuthService({ apiBase, serviceKey, serverId });
  service.attach(mp);
  // Exposto para crows-monsters resolver userId → characterId (combat XP).
  (globalThis as { __crowsAuth?: AuthService }).__crowsAuth = service;
  return service;
}
