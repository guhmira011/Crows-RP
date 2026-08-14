/**
 * Admin give-item: poll backend Redis queue e entrega via inventory do actor.
 *
 * LEGADO INSEGURO: muta o inventário SkyMP diretamente, sem InventoryTransaction.
 * NÃO usar no Trade System nem em qualquer mutação autoritativa.
 * Grants oficiais devem passar por InventoryTransactionService (ADMIN_GRANT).
 *
 * Uso no gamemode:
 *   require("/work/crows-give-item/attach-give-item.js")(mp, { apiBase, serviceKey });
 */
"use strict";

/**
 * @param {object} mp SkyMP mp / ScampServer
 * @param {object} [opts]
 */
function attachGiveItem(mp, opts) {
  const options = opts || {};
  const log = options.log || ((m) => console.log(`[CROWS_GIVE] ${m}`));
  const apiBase = String(options.apiBase || process.env.SKYRPR_API_BASE || "http://127.0.0.1:8080").replace(/\/$/, "");
  const serviceKey = String(options.serviceKey || process.env.SKYRPR_SERVICE_KEY || "");
  const pollMs = typeof options.pollMs === "number" ? options.pollMs : 2000;
  const fetchImpl = options.fetchImpl || globalThis.fetch;

  if (!serviceKey) {
    log("service key ausente — give-item desativado");
    return { stop() {} };
  }
  if (typeof fetchImpl !== "function") {
    log("fetch indisponível — give-item desativado");
    return { stop() {} };
  }

  let stopped = false;
  let timer = null;
  let busy = false;

  function giveToActor(actorId, baseId, count) {
    const inv = mp.get(actorId, "inventory") || { entries: [] };
    const entries = Array.isArray(inv.entries) ? inv.entries.slice() : [];
    let found = false;
    for (const entry of entries) {
      if (Number(entry.baseId) === Number(baseId) && !entry.worn && !entry.wornLeft) {
        entry.count = Number(entry.count || 0) + Number(count);
        found = true;
        break;
      }
    }
    if (!found) {
      entries.push({ baseId: Number(baseId), count: Number(count) });
    }
    mp.set(actorId, "inventory", { entries });
  }

  function resolveActor(profileId) {
    if (typeof mp.getActorsByProfileId === "function") {
      const actors = mp.getActorsByProfileId(Number(profileId)) || [];
      if (actors.length > 0) return Number(actors[0]);
    }
    // fallback: varrer onlinePlayers e comparar profileId
    try {
      const online = mp.get(0, "onlinePlayers") || [];
      for (const actorId of online) {
        const pid = mp.get(actorId, "profileId");
        if (Number(pid) === Number(profileId)) return Number(actorId);
      }
    } catch (_) {}
    return null;
  }

  async function pollOnce() {
    if (busy || stopped) return;
    busy = true;
    try {
      const res = await fetchImpl(`${apiBase}/internal/v1/game/admin/pending-give-items?limit=40`, {
        headers: { "X-Service-Key": serviceKey },
      });
      if (!res.ok) {
        log(`pending-give-items HTTP ${res.status}`);
        return;
      }
      const body = await res.json();
      const commands = (body && body.commands) || [];
      if (!commands.length) return;

      const requeue = [];
      for (const cmd of commands) {
        const profileId = Number(cmd.profileId);
        const baseId = Number(cmd.baseId);
        const count = Number(cmd.count);
        const actorId = resolveActor(profileId);
        if (!actorId) {
          requeue.push({
            id: cmd.id,
            characterId: cmd.characterId,
            accountId: cmd.accountId,
            profileId,
            baseId,
            count,
            attempts: 0,
          });
          continue;
        }
        try {
          giveToActor(actorId, baseId, count);
          log(`ok profileId=${profileId} actor=0x${actorId.toString(16)} baseId=0x${baseId.toString(16)} x${count}`);
        } catch (e) {
          log(`falha apply: ${e && e.message ? e.message : e}`);
          requeue.push({
            id: cmd.id,
            characterId: cmd.characterId,
            accountId: cmd.accountId,
            profileId,
            baseId,
            count,
            attempts: 0,
          });
        }
      }

      if (requeue.length) {
        await fetchImpl(`${apiBase}/internal/v1/game/admin/requeue-give-items`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Service-Key": serviceKey,
          },
          body: JSON.stringify({ commands: requeue }),
        });
      }
    } catch (e) {
      log(`poll erro: ${e && e.message ? e.message : e}`);
    } finally {
      busy = false;
    }
  }

  timer = setInterval(() => {
    pollOnce().catch(() => {});
  }, pollMs);
  pollOnce().catch(() => {});
  log(`polling ${apiBase} a cada ${pollMs}ms`);

  return {
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

module.exports = attachGiveItem;
