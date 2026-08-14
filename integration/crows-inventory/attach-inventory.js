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
  const pollMs = typeof options.pollMs === "number" ? options.pollMs : 250;
  const readyDelayMs = typeof options.readyDelayMs === "number" ? options.readyDelayMs : 4500;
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
  /** Evita pushes atrasados de um REPLACE antigo sobrescreverem o inventário novo. */
  const pendingClientPushes = new Map(); // profileId -> timeout[]
  const applySeqByProfile = new Map(); // profileId -> monotonic seq

  function resolveActor(profileId) {
    // Prefer onlinePlayers: getActorsByProfileId pode devolver actor morto/fantasma.
    const matches = [];
    try {
      const online = mp.get(0, "onlinePlayers") || [];
      for (const actorId of online) {
        const pid = mp.get(actorId, "profileId");
        if (Number(pid) === Number(profileId)) matches.push(Number(actorId));
      }
    } catch (_) {}
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      log(
        `resolveActor AMBIGUOUS profileId=${profileId} actors=${matches
          .map((a) => "0x" + Number(a).toString(16))
          .join(",")}`
      );
      // Usa o último (geralmente o spawn mais recente após relog).
      return matches[matches.length - 1];
    }
    if (typeof mp.getActorsByProfileId === "function") {
      const actors = mp.getActorsByProfileId(Number(profileId)) || [];
      if (actors.length > 0) return Number(actors[0]);
    }
    return null;
  }

  function resolveAllActors(profileId) {
    const out = [];
    const seen = new Set();
    const push = (id) => {
      const n = Number(id);
      if (!n || seen.has(n)) return;
      seen.add(n);
      out.push(n);
    };
    try {
      const online = mp.get(0, "onlinePlayers") || [];
      for (const actorId of online) {
        const pid = mp.get(actorId, "profileId");
        if (Number(pid) === Number(profileId)) push(actorId);
      }
    } catch (_) {}
    if (typeof mp.getActorsByProfileId === "function") {
      const actors = mp.getActorsByProfileId(Number(profileId)) || [];
      for (const a of actors) push(a);
    }
    return out;
  }

  function resolveUserIdByProfile(profileId) {
    const pid = Number(profileId);
    try {
      const auth = global.__crowsAuth;
      const reg = auth && auth.registry;
      if (reg && typeof reg.getByProfileId === "function" && typeof reg.findUserIdByCharacter === "function") {
        const binding = reg.getByProfileId(pid);
        if (binding && binding.characterId) {
          const uid = reg.findUserIdByCharacter(String(binding.characterId));
          if (uid != null) return Number(uid);
        }
      }
    } catch (_) {}
    // Fallback: varre userActors
    if (typeof mp.getUserActor === "function") {
      for (let uid = 0; uid < 256; uid++) {
        try {
          const actor = mp.getUserActor(uid);
          if (!actor) continue;
          const p = mp.get(actor, "profileId");
          if (Number(p) === pid) return uid;
        } catch (_) {}
      }
    }
    return null;
  }

  function sanitizeEntries(entries) {
    const out = [];
    for (const e of entries || []) {
      const baseId = Number(e.baseId);
      const count = Number(e.count);
      if (!(baseId > 0) || !(count > 0)) continue;
      const row = { baseId, count };
      if (e.worn) row.worn = true;
      if (e.wornLeft) row.wornLeft = true;
      if (typeof e.health === "number" && e.health > 0 && e.health !== 1) row.health = e.health;
      if (typeof e.enchantmentId === "number" && e.enchantmentId > 0) row.enchantmentId = e.enchantmentId;
      if (typeof e.name === "string" && e.name) row.name = e.name;
      out.push(row);
    }
    // Colapsa stacks idênticos (evita UI mostrar 4x o mesmo item).
    const merged = new Map();
    for (const row of out) {
      const key = [
        row.baseId,
        row.worn ? 1 : 0,
        row.wornLeft ? 1 : 0,
        row.health || 0,
        row.enchantmentId || 0,
        row.name || "",
      ].join("|");
      const prev = merged.get(key);
      if (prev) prev.count += Number(row.count);
      else merged.set(key, Object.assign({}, row));
    }
    return Array.from(merged.values());
  }

  function nextApplySeq(profileId) {
    const pid = Number(profileId);
    const n = (applySeqByProfile.get(pid) || 0) + 1;
    applySeqByProfile.set(pid, n);
    return n;
  }

  function cancelPendingClientPushes(profileId) {
    const pid = Number(profileId);
    const timers = pendingClientPushes.get(pid) || [];
    for (const t of timers) {
      try {
        clearTimeout(t);
      } catch (_) {}
    }
    pendingClientPushes.set(pid, []);
  }

  /** Ponte client: customPacket → plugin usa skyrimPlatform.setInventory + storage.pcInv. */
  function pushInventoryToClient(profileId, entries, opts) {
    const userId = resolveUserIdByProfile(profileId);
    if (userId == null || typeof mp.sendCustomPacket !== "function") {
      log(`pushInventoryToClient skip profileId=${profileId} userId=${userId}`);
      return;
    }
    const clean = sanitizeEntries(entries);
    const applySeq =
      opts && opts.applySeq != null ? Number(opts.applySeq) : nextApplySeq(profileId);
    try {
      mp.sendCustomPacket(
        Number(userId),
        JSON.stringify({
          customPacketType: "inventory:apply",
          inventory: { entries: clean },
          profileId: Number(profileId),
          applySeq,
          at: Date.now(),
        })
      );
      log(
        `pushInventoryToClient userId=${userId} profileId=${profileId} seq=${applySeq} stacks=${clean.length}`
      );
    } catch (e) {
      log(`pushInventoryToClient erro: ${e && e.message ? e.message : e}`);
    }
  }

  /**
   * Um snapshot autoritativo + seq único. Cancela re-pushes atrasados de REPLACE anteriores
   * (causa clássica de flicker: 4 espadas → 1).
   */
  function scheduleClientInventoryPushes(profileId, entries, delays) {
    cancelPendingClientPushes(profileId);
    const seq = nextApplySeq(profileId);
    const clean = sanitizeEntries(entries);
    const timers = [];
    const run = () => pushInventoryToClient(profileId, clean, { applySeq: seq });
    for (const delay of delays || [0]) {
      if (delay === 0) run();
      else timers.push(setTimeout(run, delay));
    }
    pendingClientPushes.set(Number(profileId), timers);
    return seq;
  }

  /** SkyMP server: mp.set(inventory) já dispara SetInventory nativo; reforçamos no client. */
  function projectInventoryToActors(actorIds, entries) {
    const clean = sanitizeEntries(entries);
    const payload = { entries: clean };
    for (const aid of actorIds) {
      try {
        mp.set(aid, "inventory", payload);
      } catch (_) {}
    }
    return clean;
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
    const actors = resolveAllActors(profileId);
    const actorId = actors[0] || resolveActor(profileId);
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
    if (actors.length > 1) {
      log(
        `mutate multi-actor profileId=${profileId} actors=${actors
          .map((a) => "0x" + Number(a).toString(16))
          .join(",")}`
      );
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
    } else if (cmd.operation === "REPLACE_INVENTORY") {
      const entries = Array.isArray(cmd.entries) ? cmd.entries.map((e) => Object.assign({}, e)) : [];
      mut = {
        entries,
        before: beforeEntries.length,
        after: entries.length,
        ok: true,
        isReplace: true,
      };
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
      // Ponte SkyMP: mp.set(inventory) no actor + inventory:apply no client (setInventory).
      const targets = actors.length ? actors : [actorId];
      const projected = projectInventoryToActors(targets, mut.entries);
      mut.entries = projected;
      const isTradeSettlement =
        cmd.source === "trade-settlement" ||
        (cmd.metadata && cmd.metadata.source === "trade-settlement");
      // Snapshot autoritativo imediato + 1 reforço curto. Nunca reenviar afterEntries stale.
      const pushDelays = isTradeSettlement ? [0, 200] : [0];
      scheduleClientInventoryPushes(profileId, projected, pushDelays);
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

    // Pequena espera: mp.get após mp.set às vezes devolve snapshot stale.
    await new Promise((r) => setTimeout(r, 40));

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

    // REPLACE: confirma pelo inventário completo (não por totalQty de um item vazio).
    if (mut.isReplace) {
      const expectedByBase = new Map();
      for (const e of mut.entries) {
        const baseId = Number(e.baseId);
        const count = Number(e.count || 0);
        if (baseId <= 0 || count <= 0) continue;
        expectedByBase.set(baseId, (expectedByBase.get(baseId) || 0) + count);
      }
      const actualByBase = new Map();
      for (const e of afterEntries) {
        const baseId = Number(e.baseId);
        const count = Number(e.count || 0);
        if (baseId <= 0 || count <= 0) continue;
        actualByBase.set(baseId, (actualByBase.get(baseId) || 0) + count);
      }
      let replaceOk = expectedByBase.size === actualByBase.size;
      if (replaceOk) {
        for (const [baseId, qty] of expectedByBase.entries()) {
          if (actualByBase.get(baseId) !== qty) {
            replaceOk = false;
            break;
          }
        }
      }
      if (!replaceOk) {
        // Já aplicamos mp.set + inventory:apply. Get stale não deve falhar o settlement.
        log(
          `REPLACE soft-ok profileId=${profileId} esperadoBases=${expectedByBase.size} observadoBases=${actualByBase.size}`
        );
        await postJson("/internal/v1/game/admin/inventory-mutate-result", {
          commandId: cmd.commandId,
          transactionId: cmd.transactionId,
          status: "APPLIED",
          characterOnline: true,
          actorId,
          beforeQuantity: mut.before,
          afterQuantity: afterEntries.length,
          inventory: { entries: mut.entries },
          softConfirm: true,
          correlationId: cmd.correlationId,
        });
        // Já agendamos o snapshot autoritativo (mut.entries). Não reenviar afterEntries.
        return;
      }
      await postJson("/internal/v1/game/admin/inventory-mutate-result", {
        commandId: cmd.commandId,
        transactionId: cmd.transactionId,
        status: "APPLIED",
        characterOnline: true,
        actorId,
        beforeQuantity: mut.before,
        afterQuantity: afterEntries.length,
        inventory: { entries: mut.entries },
        correlationId: cmd.correlationId,
      });
      // Confirm usa mut.entries (autoritativo). afterEntries do mp.get pode estar duplicado/stale.
      log(
        `mutate ok profileId=${profileId} actor=0x${Number(actorId).toString(16)} op=REPLACE_INVENTORY entries=${mut.entries.length}`
      );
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
      inventory: { entries: mut.entries },
      correlationId: cmd.correlationId,
    });
    // Client já recebeu mut.entries no schedule inicial — não reenviar afterEntries.
    log(
      `mutate ok profileId=${profileId} actor=0x${Number(actorId).toString(16)} op=${cmd.operation} baseId=${item.baseId} ${mut.before}->${confirmed}`
    );
  }

  async function notifyCharacterReady(profileId, actorId) {
    const key = `p:${profileId}`;
    if (processingLocal.has(key)) return;
    processingLocal.add(key);
    try {
      const ready = await postJson("/internal/v1/game/inventory/character-ready", {
        profileId: Number(profileId),
        actorId: actorId != null ? Number(actorId) : null,
      });
      log(`character-ready profileId=${profileId}`);
      try {
        const trade = global.__crowsTrade;
        if (trade && ready && ready.activeTradeSessionId && typeof trade.republishActive === "function") {
          const cid = ready.characterId;
          if (cid) await trade.republishActive(cid);
        }
      } catch (e) {
        log(`trade republish on ready falhou: ${e && e.message ? e.message : e}`);
      }
      try {
        const party = global.__crowsParty;
        if (party && ready && ready.characterId && typeof party.republishActive === "function") {
          await party.republishActive(ready.characterId);
        }
      } catch (e) {
        log(`party republish on ready falhou: ${e && e.message ? e.message : e}`);
      }
      // Um re-apply atrasado (evento de login): cobre race do ChangeForm load.
      const pid = Number(profileId);
      const aid = actorId;
      setTimeout(() => {
        if (stopped) return;
        postJson("/internal/v1/game/inventory/ensure-projection", {
          profileId: pid,
          actorId: aid != null ? Number(aid) : null,
          source: "character-ready-delayed",
          forceDirty: false,
        }).catch(() => {});
      }, 4000);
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
  log(`polling ${apiBase} a cada ${pollMs}ms (query+mutate; projeção só sob evento)`);

  return {
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      for (const t of readyTimers.values()) clearTimeout(t);
      readyTimers.clear();
      for (const pid of pendingClientPushes.keys()) cancelPendingClientPushes(pid);
      pendingClientPushes.clear();
    },
  };
}

module.exports = attachInventory;
