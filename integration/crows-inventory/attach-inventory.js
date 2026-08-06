/**
 * Inventory bridge Crows RP — leitura + mutação (get → mutate entries → set → confirm).
 *
 * APIs SkyMP reais:
 *   mp.getActorsByProfileId(profileId)
 *   mp.get(actorId, "inventory") → { entries: [...] }
 *   mp.set(actorId, "inventory", { entries })
 *   mp.get(0, "onlinePlayers") + mp.get(actorId, "profileId") (fallback)
 *   mp.on("connect"/"disconnect") — sinalização; processamento após actor pronto
 *
 * Formato real de entry observado:
 *   { baseId: number, count: number, worn?, wornLeft?, health?, enchantmentId?, name?, ... }
 * Campos desconhecidos são preservados nas mutações.
 */
"use strict";

function attachInventory(mp, opts) {
  const options = opts || {};
  const log = options.log || ((m) => console.log(`[CROWS_INV] ${m}`));
  const apiBase = String(options.apiBase || process.env.SKYRPR_API_BASE || "http://127.0.0.1:8080").replace(/\/$/, "");
  const serviceKey = String(options.serviceKey || process.env.SKYRPR_SERVICE_KEY || "");
  const pollMs = typeof options.pollMs === "number" ? options.pollMs : 1500;
  const readyDelayMs = typeof options.readyDelayMs === "number" ? options.readyDelayMs : 2500;
  const fetchImpl = options.fetchImpl || globalThis.fetch;

  if (!serviceKey) {
    log("service key ausente — inventory bridge desativado");
    return { stop() {} };
  }
  if (typeof fetchImpl !== "function") {
    log("fetch indisponível — inventory bridge desativado");
    return { stop() {} };
  }

  let stopped = false;
  let timer = null;
  let busy = false;
  const processingLocal = new Set(); // inventory:processing local por characterId/profileId
  const readyTimers = new Map();

  function resolveActor(profileId) {
    if (typeof mp.getActorsByProfileId === "function") {
      const actors = mp.getActorsByProfileId(Number(profileId)) || [];
      if (actors.length > 0) return Number(actors[0]);
    }
    try {
      const online = mp.get(0, "onlinePlayers") || [];
      for (const actorId of online) {
        const pid = mp.get(actorId, "profileId");
        if (Number(pid) === Number(profileId)) return Number(actorId);
      }
    } catch (_) {}
    return null;
  }

  /** Cópia rasa preservando campos desconhecidos — NÃO reduzir schema. */
  function readInventoryRaw(actorId) {
    const inv = mp.get(actorId, "inventory") || { entries: [] };
    const entries = Array.isArray(inv.entries) ? inv.entries : [];
    return entries.map((e) => Object.assign({}, e));
  }

  function entryBaseId(e) {
    return Number(e.baseId);
  }

  function isEquipped(e) {
    return Boolean(e.worn || e.wornLeft);
  }

  function matches(e, item) {
    if (entryBaseId(e) !== Number(item.baseId)) return false;
    if (item.pluginName && e.pluginName && String(e.pluginName) !== String(item.pluginName)) return false;
    if (item.editorId && e.editorId && String(e.editorId) !== String(item.editorId)) return false;
    return true;
  }

  function totalQty(entries, item) {
    let t = 0;
    for (const e of entries) {
      if (matches(e, item)) t += Number(e.count || 0);
    }
    return t;
  }

  function addItem(entries, item, quantity) {
    const working = entries.map((e) => Object.assign({}, e));
    const before = totalQty(working, item);
    let merged = false;
    for (const e of working) {
      if (matches(e, item) && !isEquipped(e)) {
        e.count = Number(e.count || 0) + Number(quantity);
        e.baseId = Number(item.baseId);
        merged = true;
        break;
      }
    }
    if (!merged) {
      const neu = { baseId: Number(item.baseId), count: Number(quantity) };
      if (item.pluginName) neu.pluginName = item.pluginName;
      if (item.editorId) neu.editorId = item.editorId;
      working.push(neu);
    }
    const after = totalQty(working, item);
    return { entries: working, before, after, ok: after === before + Number(quantity) };
  }

  function removeItem(entries, item, quantity, allowEquipped) {
    const working = entries.map((e) => Object.assign({}, e));
    const before = totalQty(working, item);
    if (before < Number(quantity)) {
      return { entries: working, before, after: before, ok: false, error: "INSUFFICIENT_QUANTITY" };
    }
    let removable = 0;
    for (const e of working) {
      if (!matches(e, item)) continue;
      if (isEquipped(e) && !allowEquipped) continue;
      removable += Number(e.count || 0);
    }
    if (removable < Number(quantity)) {
      return { entries: working, before, after: before, ok: false, error: "INSUFFICIENT_QUANTITY" };
    }
    let remaining = Number(quantity);
    const order = working
      .map((e, i) => ({ e, i }))
      .sort((a, b) => (isEquipped(a.e) ? 1 : 0) - (isEquipped(b.e) ? 1 : 0) || a.i - b.i);
    const drop = new Set();
    for (const { e, i } of order) {
      if (remaining <= 0) break;
      if (!matches(e, item)) continue;
      if (isEquipped(e) && !allowEquipped) continue;
      const count = Number(e.count || 0);
      const take = Math.min(count, remaining);
      remaining -= take;
      const left = count - take;
      if (left > 0) e.count = left;
      else drop.add(i);
    }
    if (remaining > 0) {
      return { entries: working, before, after: before, ok: false, error: "INSUFFICIENT_QUANTITY" };
    }
    const result = working.filter((_, i) => !drop.has(i));
    const after = totalQty(result, item);
    return { entries: result, before, after, ok: after === before - Number(quantity) };
  }

  async function postJson(path, body) {
    const res = await fetchImpl(`${apiBase}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Service-Key": serviceKey,
      },
      body: JSON.stringify(body),
    });
    return res;
  }

  async function applyMutation(cmd) {
    const profileId = Number(cmd.profileId);
    const actorId = resolveActor(profileId);
    if (!actorId) {
      await postJson("/internal/v1/game/admin/inventory-mutate-result", {
        commandId: cmd.commandId,
        transactionId: cmd.transactionId,
        status: "PLAYER_OFFLINE",
        characterOnline: false,
        errorCode: "PLAYER_OFFLINE",
        errorMessage: "Actor não encontrado para profileId",
        correlationId: cmd.correlationId,
      });
      return;
    }

    let beforeEntries;
    try {
      beforeEntries = readInventoryRaw(actorId);
    } catch (e) {
      await postJson("/internal/v1/game/admin/inventory-mutate-result", {
        commandId: cmd.commandId,
        transactionId: cmd.transactionId,
        status: "ENGINE_WRITE_FAILED",
        characterOnline: true,
        actorId,
        errorCode: "ENGINE_WRITE_FAILED",
        errorMessage: e && e.message ? e.message : String(e),
        correlationId: cmd.correlationId,
      });
      return;
    }

    const item = cmd.item || {};
    const qty = Number(cmd.quantity);
    let mut;
    if (cmd.operation === "ADD_ITEM" || cmd.operation === "ADD") {
      mut = addItem(beforeEntries, item, qty);
    } else if (cmd.operation === "REMOVE_ITEM" || cmd.operation === "REMOVE") {
      mut = removeItem(beforeEntries, item, qty, Boolean(cmd.allowRemoveEquipped));
    } else {
      await postJson("/internal/v1/game/admin/inventory-mutate-result", {
        commandId: cmd.commandId,
        status: "VALIDATION_FAILED",
        characterOnline: true,
        actorId,
        errorCode: "VALIDATION_FAILED",
        errorMessage: `Operação desconhecida: ${cmd.operation}`,
        correlationId: cmd.correlationId,
      });
      return;
    }

    if (!mut.ok) {
      await postJson("/internal/v1/game/admin/inventory-mutate-result", {
        commandId: cmd.commandId,
        transactionId: cmd.transactionId,
        status: mut.error || "VALIDATION_FAILED",
        characterOnline: true,
        actorId,
        beforeQuantity: mut.before,
        afterQuantity: mut.after,
        inventory: { entries: beforeEntries },
        errorCode: mut.error || "VALIDATION_FAILED",
        errorMessage: mut.error || "Validação falhou",
        correlationId: cmd.correlationId,
      });
      return;
    }

    try {
      mp.set(actorId, "inventory", { entries: mut.entries });
    } catch (e) {
      await postJson("/internal/v1/game/admin/inventory-mutate-result", {
        commandId: cmd.commandId,
        transactionId: cmd.transactionId,
        status: "ENGINE_WRITE_FAILED",
        characterOnline: true,
        actorId,
        beforeQuantity: mut.before,
        errorCode: "ENGINE_WRITE_FAILED",
        errorMessage: e && e.message ? e.message : String(e),
        correlationId: cmd.correlationId,
      });
      return;
    }

    let afterEntries;
    try {
      afterEntries = readInventoryRaw(actorId);
    } catch (e) {
      await postJson("/internal/v1/game/admin/inventory-mutate-result", {
        commandId: cmd.commandId,
        transactionId: cmd.transactionId,
        status: "CONFIRMATION_FAILED",
        characterOnline: true,
        actorId,
        beforeQuantity: mut.before,
        errorCode: "CONFIRMATION_FAILED",
        errorMessage: e && e.message ? e.message : String(e),
        correlationId: cmd.correlationId,
      });
      return;
    }

    const confirmed = totalQty(afterEntries, item);
    if (confirmed !== mut.after) {
      await postJson("/internal/v1/game/admin/inventory-mutate-result", {
        commandId: cmd.commandId,
        transactionId: cmd.transactionId,
        status: "CONFIRMATION_FAILED",
        characterOnline: true,
        actorId,
        beforeQuantity: mut.before,
        afterQuantity: confirmed,
        inventory: { entries: afterEntries },
        errorCode: "CONFIRMATION_FAILED",
        errorMessage: `Esperado ${mut.after}, observado ${confirmed}`,
        correlationId: cmd.correlationId,
      });
      return;
    }

    await postJson("/internal/v1/game/admin/inventory-mutate-result", {
      commandId: cmd.commandId,
      transactionId: cmd.transactionId,
      status: "APPLIED",
      characterOnline: true,
      actorId,
      beforeQuantity: mut.before,
      afterQuantity: confirmed,
      inventory: { entries: afterEntries },
      correlationId: cmd.correlationId,
    });
    log(`mutate ok profileId=${profileId} op=${cmd.operation} baseId=${item.baseId} ${mut.before}->${confirmed}`);
  }

  async function notifyCharacterReady(profileId, actorId) {
    const key = `p:${profileId}`;
    if (processingLocal.has(key)) return;
    processingLocal.add(key);
    try {
      await postJson("/internal/v1/game/inventory/character-ready", {
        profileId: Number(profileId),
        actorId: actorId != null ? Number(actorId) : null,
      });
      log(`character-ready profileId=${profileId}`);
    } catch (e) {
      log(`character-ready erro: ${e && e.message ? e.message : e}`);
    } finally {
      processingLocal.delete(key);
    }
  }

  function scheduleReady(userId) {
    if (readyTimers.has(userId)) {
      clearTimeout(readyTimers.get(userId));
    }
    const t = setTimeout(() => {
      readyTimers.delete(userId);
      try {
        if (typeof mp.getUserActor !== "function") return;
        const actorId = mp.getUserActor(userId);
        if (!actorId) return;
        const profileId = mp.get(actorId, "profileId");
        if (profileId == null) return;
        // Inventário deve estar carregado pelo engine neste ponto
        notifyCharacterReady(profileId, actorId).catch(() => {});
      } catch (e) {
        log(`scheduleReady: ${e && e.message ? e.message : e}`);
      }
    }, readyDelayMs);
    readyTimers.set(userId, t);
  }

  if (typeof mp.on === "function") {
    mp.on("connect", (userId) => {
      scheduleReady(userId);
    });
    mp.on("disconnect", (userId) => {
      if (readyTimers.has(userId)) {
        clearTimeout(readyTimers.get(userId));
        readyTimers.delete(userId);
      }
    });
  }

  async function pollOnce() {
    if (busy || stopped) return;
    busy = true;
    try {
      // Queries
      const qRes = await fetchImpl(`${apiBase}/internal/v1/game/admin/pending-inventory-queries?limit=40`, {
        headers: { "X-Service-Key": serviceKey },
      });
      if (qRes.ok) {
        const body = await qRes.json();
        for (const req of (body && body.requests) || []) {
          const profileId = Number(req.profileId);
          const requestId = String(req.requestId);
          const actorId = resolveActor(profileId);
          if (!actorId) {
            await postJson("/internal/v1/game/admin/inventory-query-result", {
              requestId,
              profileId,
              online: false,
              entries: [],
              error: "ACTOR_OFFLINE",
              errorMessage: "Actor offline",
            });
            continue;
          }
          try {
            const entries = readInventoryRaw(actorId);
            await postJson("/internal/v1/game/admin/inventory-query-result", {
              requestId,
              profileId,
              actorId,
              online: true,
              entries,
            });
          } catch (e) {
            await postJson("/internal/v1/game/admin/inventory-query-result", {
              requestId,
              profileId,
              actorId,
              online: true,
              entries: [],
              error: "READ_FAILED",
              errorMessage: e && e.message ? e.message : String(e),
            });
          }
        }
      }

      // Mutations
      const mRes = await fetchImpl(`${apiBase}/internal/v1/game/admin/pending-inventory-mutations?limit=20`, {
        headers: { "X-Service-Key": serviceKey },
      });
      if (mRes.ok) {
        const body = await mRes.json();
        for (const cmd of (body && body.commands) || []) {
          await applyMutation(cmd);
        }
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
  log(`polling ${apiBase} a cada ${pollMs}ms (query+mutate)`);

  return {
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      for (const t of readyTimers.values()) clearTimeout(t);
      readyTimers.clear();
    },
  };
}

module.exports = attachInventory;
