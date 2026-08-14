/**
 * Crows Trade — bridge gamemode → backend autoritativo → UI (customPacket).
 *
 * O gamemode NÃO possui state machine. Cache de snapshot é descartável.
 * O client NÃO escolhe character_id: o target é resolvido de targetActorId.
 */
"use strict";

function attachCrowsTrade(mp, opts) {
  const options = opts || {};
  const log = options.log || ((m) => console.log(`[CROWS_TRADE] ${m}`));
  const apiBase = String(options.apiBase || process.env.SKYRPR_API_BASE || "http://127.0.0.1:8080").replace(/\/$/, "");
  const serviceKey = String(options.serviceKey || process.env.SKYRPR_SERVICE_KEY || "");
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const snapshots = new Map();
  const lastInteractAt = new Map();
  const lastTerminalPushAt = new Map(); // sessionId:state -> ts (anti-dupla COMPLETED)
  const IDLE_GIVE_FORM_ID = 0x000b5e20;
  const lastTradeIdleAt = new Map(); // sessionId -> ts

  if (!serviceKey) {
    log("service key ausente — trade desativado");
    return { stop() {} };
  }
  if (typeof fetchImpl !== "function") {
    log("fetch indisponível — trade desativado");
    return { stop() {} };
  }

  function resolveCharacterId(userId) {
    if (typeof options.resolveCharacterId === "function") {
      return options.resolveCharacterId(userId);
    }
    try {
      const auth = global.__crowsAuth;
      if (auth && auth.registry && typeof auth.registry.get === "function") {
        const binding = auth.registry.get(userId);
        if (binding && binding.characterId) return String(binding.characterId);
      }
      if (auth && typeof auth.getCharacterId === "function") {
        return auth.getCharacterId(userId);
      }
    } catch (_) {}
    return undefined;
  }

  function findUserId(characterId) {
    const want = String(characterId || "");
    if (!want) return undefined;
    let registryMiss = false;
    try {
      const auth = global.__crowsAuth;
      if (auth && auth.registry && typeof auth.registry.findUserIdByCharacter === "function") {
        const uid = auth.registry.findUserIdByCharacter(want);
        if (uid != null && Number(uid) >= 0) return Number(uid);
        registryMiss = true;
      } else if (auth && auth.registry && typeof auth.registry.get === "function") {
        for (let uid = 0; uid < 256; uid++) {
          const binding = auth.registry.get(uid);
          if (binding && String(binding.characterId) === want) return uid;
        }
      }
    } catch (_) {}
    // Fallback por actors online (só se o registry não declarou miss explícito, ou como recovery de presence).
    try {
      const online = typeof mp.get === "function" ? mp.get(0, "onlinePlayers") || [] : [];
      for (const raw of online) {
        const userId = resolveUserIdFromActor(raw);
        if (userId == null) continue;
        const cid = resolveCharacterId(userId);
        if (cid && String(cid) === want) return userId;
      }
    } catch (_) {}
    if (registryMiss) return undefined;
    return undefined;
  }

  function toFormId(id) {
    let n = Number(id);
    if (!Number.isFinite(n) || n <= 0) return 0;
    if (n >= 0x100000000) n -= 0x100000000;
    return n >>> 0;
  }

  function actorIdCandidates(actorId) {
    const n = Number(actorId);
    const out = [];
    const add = (x) => {
      const formId = toFormId(x);
      if (!formId) return;
      if (!out.includes(formId)) out.push(formId);
    };
    add(n);
    add(n >= 0x100000000 ? n - 0x100000000 : n);
    if (Number.isFinite(n) && n < 0x100000000) add(n + 0x100000000);
    const form = toFormId(n);
    if (form >= 0xff000000) add(form - 0xff000000);
    else if (form) add(form + 0xff000000);
    return out;
  }

  function lookupUserByActor(actorId) {
    if (typeof mp.getUserByActor !== "function") return undefined;
    const id = toFormId(actorId);
    if (!id) return undefined;
    try {
      const userId = mp.getUserByActor(id);
      if (userId == null || userId < 0) return undefined;
      return Number(userId);
    } catch (_) {
      return undefined;
    }
  }

  function resolveUserIdFromActor(actorId) {
    const id = Number(actorId);
    if (!Number.isFinite(id) || id <= 0) return undefined;
    const candidates = actorIdCandidates(id);
    for (const candidate of candidates) {
      const userId = lookupUserByActor(candidate);
      if (userId == null) continue;
      return userId;
    }
    const online = typeof mp.get === "function" ? mp.get(0, "onlinePlayers") || [] : [];
    for (const raw of online) {
      const oa = Number(raw);
      const onlineNorm = toFormId(oa);
      if (!candidates.some((c) => c === oa || toFormId(c) === onlineNorm || toFormId(c) === toFormId(oa))) {
        continue;
      }
      const userId = lookupUserByActor(oa);
      if (userId == null) continue;
      return userId;
    }
    if (typeof mp.getUserActor === "function") {
      for (const raw of online) {
        const oa = Number(raw);
        if (!oa) continue;
        if (!candidates.some((c) => toFormId(c) === toFormId(oa))) continue;
        for (let uid = 0; uid < 256; uid++) {
          try {
            const ua = Number(mp.getUserActor(uid) || 0);
            if (!ua) continue;
            if (toFormId(ua) !== toFormId(oa)) continue;
            return uid;
          } catch (_) {}
        }
      }
    }
    return undefined;
  }

  function isRealCharacterId(value) {
    const id = String(value || "").trim();
    return id.length > 0 && !id.startsWith("actor:");
  }

  function resolveTradeTarget(userId, parsed) {
    const fromActor = resolveCharacterIdFromActor(parsed && parsed.targetActorId);
    if (fromActor) return fromActor;
    const pending = lastInteractAt.get(Number(userId));
    const now = Date.now();
    if (pending && isRealCharacterId(pending.targetCharacterId) && now - pending.at < 45000) {
      log(
        `trade:request fallback lastInteract actor=${pending.target} char=${pending.targetCharacterId} ` +
          `sentActor=${parsed && parsed.targetActorId != null ? parsed.targetActorId : "none"}`,
      );
      return pending.targetCharacterId;
    }
    const hint = parsed && parsed.targetCharacterId;
    if (isRealCharacterId(hint) && pending && String(pending.targetCharacterId) === String(hint) && now - pending.at < 45000) {
      return String(hint);
    }
    return undefined;
  }

  function resolveCharacterIdFromActor(actorId) {
    const userId = resolveUserIdFromActor(actorId);
    if (userId == null) return undefined;
    return resolveCharacterId(userId);
  }

  function playerDisplayName(userId, actorId) {
    try {
      const auth = global.__crowsAuth;
      const binding = auth && auth.registry && typeof auth.registry.get === "function" ? auth.registry.get(userId) : null;
      if (binding && binding.characterName) return String(binding.characterName);
    } catch (_) {}
    try {
      const appearance = typeof mp.get === "function" ? mp.get(actorId, "appearance") : null;
      if (appearance && appearance.name) return String(appearance.name);
    } catch (_) {}
    return "Jogador";
  }

  function sendPacket(userId, customPacketType, body) {
    if (typeof mp.sendCustomPacket !== "function" || userId == null) return;
    try {
      mp.sendCustomPacket(Number(userId), JSON.stringify({ customPacketType, ...(body || {}) }));
    } catch (e) {
      log(`sendCustomPacket falhou: ${e && e.message ? e.message : e}`);
    }
  }

  function papyrusForm(formId, type) {
    if (typeof mp.getDescFromId !== "function") return null;
    try {
      const desc = mp.getDescFromId(Number(formId) >>> 0);
      if (!desc) return null;
      return { type: type || "form", desc: String(desc) };
    } catch (_) {
      return null;
    }
  }

  function resolveActorIdForCharacter(characterId) {
    const uid = findUserId(characterId);
    if (uid == null || typeof mp.getUserActor !== "function") return null;
    try {
      const actor = Number(mp.getUserActor(Number(uid)) || 0);
      return actor > 0 ? toFormId(actor) : null;
    } catch (_) {
      return null;
    }
  }

  /**
   * Server → SpSnippet: Actor.PlayIdle(IdleGive) no actor do jogador.
   * O client dono executa a idle; é o caminho autoritativo do SkyMP.
   */
  function playIdleGiveOnActor(actorId, reason) {
    if (typeof mp.callPapyrusFunction !== "function") {
      log(`PlayIdle skip — callPapyrusFunction ausente (${reason})`);
      return false;
    }
    const self = papyrusForm(actorId, "form");
    const idle = papyrusForm(IDLE_GIVE_FORM_ID, "espm");
    if (!self || !idle) {
      log(
        `PlayIdle skip — desc ausente actor=0x${(Number(actorId) >>> 0).toString(16)} ` +
          `self=${!!self} idle=${!!idle} (${reason})`,
      );
      return false;
    }
    try {
      // Reforço opcional (pode não existir no VM do server).
      try {
        mp.callPapyrusFunction("global", "Debug", "SendAnimationEvent", null, [self, "IdleGive"]);
      } catch (_) {}
      const result = mp.callPapyrusFunction("method", "Actor", "PlayIdle", self, [idle]);
      log(
        `PlayIdle ok actor=0x${(Number(actorId) >>> 0).toString(16)} reason=${reason} ` +
          `result=${result && typeof result.then === "function" ? "promise" : JSON.stringify(result)}`,
      );
      return true;
    } catch (e) {
      log(
        `PlayIdle erro actor=0x${(Number(actorId) >>> 0).toString(16)} reason=${reason}: ` +
          `${e && e.message ? e.message : e}`,
      );
      return false;
    }
  }

  function scheduleTradeGiveIdle(characterIds, sessionId) {
    const sid = String(sessionId || "");
    if (!sid) return;
    const prev = lastTradeIdleAt.get(sid) || 0;
    if (Date.now() - prev < 8000) {
      log(`skip duplicate trade idle session=${sid}`);
      return;
    }
    lastTradeIdleAt.set(sid, Date.now());

    const actors = [];
    const seen = new Set();
    for (const cid of characterIds || []) {
      if (!cid || seen.has(String(cid))) continue;
      seen.add(String(cid));
      const actorId = resolveActorIdForCharacter(cid);
      if (!actorId) {
        log(`trade idle skip — sem actor character=${cid}`);
        continue;
      }
      actors.push({ characterId: String(cid), actorId });
    }
    if (!actors.length) {
      log(`trade idle abort — nenhum actor online session=${sid}`);
      return;
    }

    const fire = (tag) => {
      for (const a of actors) {
        playIdleGiveOnActor(a.actorId, `${tag}:${sid}:${a.characterId}`);
      }
    };
    // Pequeno atraso: CEF/trade UI acaba de fechar.
    setTimeout(() => fire("t0"), 500);
    setTimeout(() => fire("t1"), 1400);
    log(`trade idle agendado session=${sid} actors=${actors.map((a) => "0x" + a.actorId.toString(16)).join(",")}`);
  }

  function notify(userId, type, message, title) {
    const hud = global.__crowsHud;
    if (hud && typeof hud.showNotification === "function") {
      try {
        hud.showNotification(userId, {
          id: `trade-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
          type: type || "info",
          title: title || undefined,
          message,
          createdAt: Date.now(),
          durationMs: 4200,
        });
        return;
      } catch (_) {}
    }
    sendPacket(userId, "notification:show", {
      id: `trade-${Date.now()}`,
      type: type || "info",
      title: title || undefined,
      message,
      createdAt: Date.now(),
      durationMs: 4200,
    });
  }

  function eventFor(snapshot) {
    if (
      snapshot &&
      snapshot.state === "PENDING" &&
      snapshot.me &&
      snapshot.characterBId &&
      String(snapshot.me.characterId) === String(snapshot.characterBId)
    ) {
      return "trade:invite";
    }
    return "trade:update";
  }

  async function requestJson(method, path, body) {
    const res = await fetchImpl(`${apiBase}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Service-Key": serviceKey,
      },
      body: body == null ? undefined : JSON.stringify(body),
    });
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }
    if (!res.ok) {
      const code = data && data.error && data.error.code ? data.error.code : `HTTP_${res.status}`;
      const err = new Error(code);
      err.code = code;
      err.status = res.status;
      err.body = data;
      throw err;
    }
    return data;
  }

  function remember(characterId, snapshot) {
    if (snapshot && snapshot.sessionId) {
      snapshots.set(String(characterId), snapshot);
    }
    return snapshot;
  }

  async function requestTrade(characterId, targetCharacterId, idempotencyKey) {
    const snap = await requestJson("POST", "/internal/v1/game/trades", {
      characterId,
      targetCharacterId,
      idempotencyKey: idempotencyKey || undefined,
    });
    return remember(characterId, snap);
  }

  async function getTrade(characterId, sessionId) {
    const snap = await requestJson(
      "GET",
      `/internal/v1/game/trades/${sessionId}?characterId=${encodeURIComponent(characterId)}`,
    );
    return remember(characterId, snap);
  }

  async function getActiveTrade(characterId) {
    const snap = await requestJson(
      "GET",
      `/internal/v1/game/trades/active?characterId=${encodeURIComponent(characterId)}`,
    );
    if (!snap || !snap.sessionId) {
      snapshots.delete(String(characterId));
      return null;
    }
    return remember(characterId, snap);
  }

  async function accept(characterId, sessionId) {
    return remember(characterId, await requestJson("POST", `/internal/v1/game/trades/${sessionId}/accept`, { characterId }));
  }

  async function decline(characterId, sessionId) {
    return remember(characterId, await requestJson("POST", `/internal/v1/game/trades/${sessionId}/decline`, { characterId }));
  }

  async function addItem(characterId, sessionId, itemId, quantity, revision) {
    return remember(
      characterId,
      await requestJson("POST", `/internal/v1/game/trades/${sessionId}/items`, {
        characterId,
        itemId,
        quantity,
        revision,
      }),
    );
  }

  async function removeItem(characterId, sessionId, itemId, quantity, revision) {
    return remember(
      characterId,
      await requestJson("POST", `/internal/v1/game/trades/${sessionId}/items/remove`, {
        characterId,
        itemId,
        quantity,
        revision,
      }),
    );
  }

  async function confirm(characterId, sessionId, revision) {
    return remember(
      characterId,
      await requestJson("POST", `/internal/v1/game/trades/${sessionId}/confirm`, { characterId, revision }),
    );
  }

  async function cancel(characterId, sessionId) {
    return remember(characterId, await requestJson("POST", `/internal/v1/game/trades/${sessionId}/cancel`, { characterId }));
  }

  async function abortUndeliveredInvite(characterId, sessionId) {
    return remember(
      characterId,
      await requestJson("POST", `/internal/v1/game/trades/${sessionId}/abort-invite`, { characterId }),
    );
  }

  async function pushToCharacter(characterId, snapshot) {
    const uid = findUserId(characterId);
    if (uid == null) {
      log(`push skipped: sem userId para character=${characterId}`);
      return false;
    }
    sendPacket(uid, eventFor(snapshot), snapshot);
    return true;
  }

  async function pushBoth(actorCharacterId, snapshot) {
    if (!snapshot || !snapshot.sessionId) {
      return { actorOk: false, otherOk: false, otherId: null };
    }
    const terminal = ["COMPLETED", "CANCELLED", "EXPIRED", "FAILED"].includes(String(snapshot.state || ""));
    if (terminal) {
      const key = `${snapshot.sessionId}:${snapshot.state}`;
      const prev = lastTerminalPushAt.get(key) || 0;
      if (Date.now() - prev < 8000) {
        log(`skip duplicate terminal push ${key}`);
        return { actorOk: true, otherOk: true, otherId: null, deduped: true };
      }
      lastTerminalPushAt.set(key, Date.now());
    }
    const actorOk = await pushToCharacter(actorCharacterId, snapshot);
    let otherId = snapshot.otherPlayer && snapshot.otherPlayer.characterId
      ? String(snapshot.otherPlayer.characterId)
      : null;
    let otherOk = true;
    if (otherId && otherId !== String(actorCharacterId)) {
      try {
        const otherSnap = await getTrade(otherId, snapshot.sessionId);
        otherOk = await pushToCharacter(otherId, otherSnap);
      } catch (e) {
        log(`push other falhou: ${e && e.message ? e.message : e}`);
        otherOk = false;
      }
    } else {
      otherId = null;
    }

    if (String(snapshot.state || "") === "COMPLETED") {
      scheduleTradeGiveIdle(
        [actorCharacterId, otherId].filter(Boolean),
        snapshot.sessionId,
      );
    }

    return { actorOk, otherOk, otherId };
  }

  async function ensureInviteDelivered(characterId, snap, pushResult) {
    if (!snap || snap.state !== "PENDING" || !snap.sessionId) {
      return { snap, aborted: false };
    }
    const inviteeId = snap.characterBId ? String(snap.characterBId) : null;
    if (!inviteeId) {
      return { snap, aborted: false };
    }

    let inviteeOk = false;
    if (String(characterId) === inviteeId) {
      inviteeOk = !!(pushResult && pushResult.actorOk);
    } else if (pushResult && pushResult.otherId && String(pushResult.otherId) === inviteeId) {
      inviteeOk = !!pushResult.otherOk;
    } else {
      try {
        const otherSnap = await getTrade(inviteeId, snap.sessionId);
        inviteeOk = await pushToCharacter(inviteeId, otherSnap);
      } catch (_) {
        inviteeOk = false;
      }
    }

    if (inviteeOk) {
      return { snap, aborted: false };
    }

    log(`invite undelivered session=${snap.sessionId} invitee=${inviteeId} — aborting lock`);
    try {
      const abortedSnap = await abortUndeliveredInvite(characterId, snap.sessionId);
      snapshots.delete(String(characterId));
      snapshots.delete(inviteeId);
      return { snap: abortedSnap, aborted: true };
    } catch (e) {
      log(`abort-invite falhou: ${e && e.message ? e.message : e}`);
      return { snap, aborted: false };
    }
  }

  async function onDisconnect(userId) {
    const characterId = resolveCharacterId(userId);
    if (!characterId) return null;
    try {
      const result = await requestJson("POST", "/internal/v1/game/trades/character-disconnect", { characterId });
      snapshots.delete(String(characterId));
      return result;
    } catch (e) {
      log(`disconnect trade falhou: ${e && e.message ? e.message : e}`);
      return null;
    }
  }

  async function handlePacket(userId, parsed) {
    const type = String(parsed.customPacketType || "");
    const characterId = resolveCharacterId(userId);
    if (!characterId) {
      notify(userId, "warning", "Personagem ainda não está pronto para negociar.");
      return;
    }
    try {
      let snap = null;
      if (type === "trade:request") {
        const targetCharacterId = resolveTradeTarget(userId, parsed);
        log(
          `trade:request user=${userId} actor=${parsed.targetActorId || "none"} ` +
            `hint=${parsed.targetCharacterId || "none"} target=${targetCharacterId || "none"}`,
        );
        if (!targetCharacterId) {
          notify(userId, "warning", "Olhe para um jogador e pressione E.");
          sendPacket(userId, "trade:error", { code: "TRADE_TARGET_NOT_PLAYER" });
          return;
        }
        if (targetCharacterId === characterId) {
          notify(userId, "warning", "Olhe para outro jogador para negociar.");
          sendPacket(userId, "trade:error", { code: "TRADE_SELF_DENIED" });
          return;
        }
        snap = await requestTrade(characterId, targetCharacterId, parsed.idempotencyKey);
        const push = await pushBoth(characterId, snap);
        const ensured = await ensureInviteDelivered(characterId, snap, push);
        if (ensured.aborted) {
          notify(userId, "warning", "Não foi possível convidar o jogador. Tente novamente.");
          sendPacket(userId, "trade:error", { code: "TRADE_INVITE_UNDELIVERED", sessionId: snap.sessionId });
          if (ensured.snap) {
            sendPacket(userId, "trade:update", ensured.snap);
          }
          return;
        }
        const otherName = (snap.otherPlayer && snap.otherPlayer.name) || "o outro jogador";
        notify(userId, "info", `Solicitação de troca enviada para ${otherName}.`);
        return;
      } else if (type === "trade:accept") {
        snap = await accept(characterId, parsed.sessionId);
      } else if (type === "trade:decline") {
        snap = await decline(characterId, parsed.sessionId);
      } else if (type === "trade:add") {
        snap = await addItem(characterId, parsed.sessionId, parsed.itemId, parsed.quantity, parsed.revision);
      } else if (type === "trade:remove") {
        snap = await removeItem(characterId, parsed.sessionId, parsed.itemId, parsed.quantity, parsed.revision);
      } else if (type === "trade:confirm") {
        snap = await confirm(characterId, parsed.sessionId, parsed.revision);
      } else if (type === "trade:cancel") {
        snap = await cancel(characterId, parsed.sessionId);
      } else if (type === "trade:get") {
        snap = await getTrade(characterId, parsed.sessionId);
        await pushToCharacter(characterId, snap);
        return;
      } else {
        return;
      }
      await pushBoth(characterId, snap);
    } catch (e) {
      const code = e && e.code ? String(e.code) : "TRADE_FAILED";
      log(`packet ${type} falhou: ${code}`);
      if (code === "STALE_TRADE_REVISION" && parsed.sessionId) {
        try {
          const snap = await getTrade(characterId, parsed.sessionId);
          snap.staleRevision = true;
          await pushBoth(characterId, snap);
          return;
        } catch (_) {}
      }
      if (code === "TRADE_ALREADY_ACTIVE") {
        try {
          const active = (await getActiveTrade(characterId)) || snapshots.get(String(characterId));
          if (active && active.sessionId) {
            notify(userId, "info", "Você já está em uma troca — reabrindo a janela.");
            const push = await pushBoth(characterId, active);
            const ensured = await ensureInviteDelivered(characterId, active, push);
            if (ensured.aborted) {
              notify(userId, "warning", "Convite anterior não entregue — lock liberado. Tente de novo.");
              sendPacket(userId, "trade:error", { code: "TRADE_INVITE_UNDELIVERED", sessionId: active.sessionId });
              if (ensured.snap) sendPacket(userId, "trade:update", ensured.snap);
            }
            return;
          }
        } catch (err) {
          log(`getActiveTrade falhou: ${err && err.message ? err.message : err}`);
        }
        notify(userId, "warning", "Você já está em uma troca. Aceite, recuse ou cancele.");
      }
      sendPacket(userId, "trade:error", { code, sessionId: parsed.sessionId || null });
    }
  }

  if (typeof mp.on === "function") {
    mp.on("disconnect", (userId) => {
      void onDisconnect(userId);
    });
    mp.on("customPacket", (userId, rawContent) => {
      void (async () => {
        let parsed;
        try {
          parsed = JSON.parse(String(rawContent || ""));
        } catch (_) {
          return;
        }
        const type = String(parsed.customPacketType || "");
        if (!type.startsWith("trade:")) return;
        try {
          await handlePacket(userId, parsed);
        } catch (e) {
          log(`handler ${type} falhou: ${e && e.message ? e.message : e}`);
        }
      })();
    });
  }

  function tryOpenPlayerInteract(target, caster) {
    const casterUser = resolveUserIdFromActor(caster);
    const targetUser = resolveUserIdFromActor(target);
    if (casterUser == null || targetUser == null || casterUser === targetUser) return false;
    const targetCharacterId = resolveCharacterId(targetUser);
    if (!targetCharacterId) return false;
    const name = playerDisplayName(targetUser, target);
    const now = Date.now();
    const targetActorId = toFormId(target);
    const prev = lastInteractAt.get(casterUser);
    if (prev && toFormId(prev.target) === targetActorId && now - prev.at < 900) return true;
    lastInteractAt.set(casterUser, {
      at: now,
      target: targetActorId,
      targetCharacterId,
      name,
    });
    sendPacket(casterUser, "player:interact", {
      targetActorId,
      targetCharacterId,
      name,
    });
    notify(casterUser, "info", `Interagir com ${name}.`, "Interagir");
    log(`player:interact caster=${casterUser} targetActor=${targetActorId} char=${targetCharacterId}`);
    return true;
  }

  const prevActivate = typeof mp.onActivate === "function" ? mp.onActivate.bind(mp) : null;
  mp.onActivate = (target, caster) => {
    try {
      if (tryOpenPlayerInteract(target, caster)) return false;
    } catch (e) {
      log(`onActivate interact falhou: ${e && e.message ? e.message : e}`);
    }
    if (typeof prevActivate === "function") {
      try {
        const result = prevActivate(target, caster);
        return result === false ? false : true;
      } catch (e) {
        log(`onActivate prev falhou: ${e && e.message ? e.message : e}`);
      }
    }
    return true;
  };

  const api = {
    requestTrade,
    getTrade,
    getActiveTrade,
    accept,
    decline,
    addItem,
    removeItem,
    confirm,
    cancel,
    abortUndeliveredInvite,
    onDisconnect,
    pushBoth,
    ensureInviteDelivered,
    async republishActive(characterId) {
      const active = await getActiveTrade(characterId);
      if (!active || !active.sessionId) return null;
      const push = await pushBoth(characterId, active);
      if (active.state === "PENDING") {
        return ensureInviteDelivered(characterId, active, push);
      }
      return { snap: active, aborted: false };
    },
    getCachedSnapshot(characterId) {
      return snapshots.get(String(characterId)) || null;
    },
    peekLastInteract(userId) {
      return lastInteractAt.get(Number(userId)) || null;
    },
    stop() {},
  };
  global.__crowsTrade = api;
  log(
    `trade bridge anexado (autoridade = backend; PlayIdle server=${typeof mp.callPapyrusFunction === "function" ? "yes" : "no"}; getDescFromId=${typeof mp.getDescFromId === "function" ? "yes" : "no"})`,
  );
  return api;
}

module.exports = attachCrowsTrade;
module.exports.attachCrowsTrade = attachCrowsTrade;
