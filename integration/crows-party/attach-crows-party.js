/**
 * Crows Party — bridge gamemode → backend autoritativo → UI.
 * O cliente não decide membership, líder, XP nem friendly fire.
 */
"use strict";

function attachCrowsParty(mp, opts) {
  const options = opts || {};
  const log = options.log || ((m) => console.log(`[CROWS_PARTY] ${m}`));
  const apiBase = String(options.apiBase || process.env.SKYRPR_API_BASE || "http://127.0.0.1:8080").replace(/\/$/, "");
  const serviceKey = String(options.serviceKey || process.env.SKYRPR_SERVICE_KEY || "");
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const snapshots = new Map();
  const lastInteractAt = new Map();
  const characterActors = new Map();
  const lastFfByParty = new Map();
  let stopped = false;
  let presenceTimer = null;

  if (!serviceKey) {
    log("service key ausente — party desativado");
    return { stop() {} };
  }
  if (typeof fetchImpl !== "function") {
    log("fetch indisponível — party desativado");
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
    } catch (_) {}
    return undefined;
  }

  function sameCharacterId(a, b) {
    return String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
  }

  function findUserId(characterId) {
    const want = String(characterId || "").trim();
    if (!want) return undefined;
    try {
      const auth = global.__crowsAuth;
      if (auth && auth.registry && typeof auth.registry.findUserIdByCharacter === "function") {
        const uid =
          auth.registry.findUserIdByCharacter(want) ??
          auth.registry.findUserIdByCharacter(want.toLowerCase());
        if (uid != null && Number(uid) >= 0) return Number(uid);
      }
      if (auth && auth.registry && typeof auth.registry.get === "function") {
        for (let uid = 0; uid < 256; uid++) {
          const binding = auth.registry.get(uid);
          if (binding && sameCharacterId(binding.characterId, want)) return uid;
        }
      }
    } catch (_) {}
    try {
      const online = typeof mp.get === "function" ? mp.get(0, "onlinePlayers") || [] : [];
      for (const raw of online) {
        const userId = resolveUserIdFromActor(raw);
        if (userId == null) continue;
        const cid = resolveCharacterId(userId);
        if (cid && sameCharacterId(cid, want)) return userId;
      }
    } catch (_) {}
    return undefined;
  }

  function toFormId(id) {
    const n = Number(id);
    if (!Number.isFinite(n) || n === 0) return 0;
    const u = n < 0 ? n >>> 0 : n;
    const form = u >= 0x100000000 ? u - 0x100000000 : u;
    return form >>> 0;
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
      if (userId != null) return userId;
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

  function resolveCharacterIdFromActor(actorId) {
    const userId = resolveUserIdFromActor(actorId);
    if (userId == null) return undefined;
    return resolveCharacterId(userId);
  }

  function peekTradeInteract(userId) {
    try {
      const trade = global.__crowsTrade;
      if (trade && typeof trade.peekLastInteract === "function") {
        return trade.peekLastInteract(Number(userId));
      }
    } catch (_) {}
    return null;
  }

  function resolvePartyTarget(userId, parsed) {
    const fromActor = resolveCharacterIdFromActor(parsed && parsed.targetActorId);
    if (fromActor) {
      log(`party:request alvo via actor=${parsed && parsed.targetActorId} char=${fromActor}`);
      return fromActor;
    }
    const now = Date.now();
    const pending = lastInteractAt.get(Number(userId)) || peekTradeInteract(userId);
    if (pending && isRealCharacterId(pending.targetCharacterId) && now - pending.at < 45000) {
      log(
        `party:request alvo via lastInteract actor=${pending.target} char=${pending.targetCharacterId} ` +
          `sentActor=${parsed && parsed.targetActorId != null ? parsed.targetActorId : "none"}`,
      );
      return pending.targetCharacterId;
    }
    const hint = parsed && parsed.targetCharacterId;
    if (isRealCharacterId(hint)) {
      log(`party:request alvo via hint char=${hint}`);
      return String(hint).trim();
    }
    log(
      `party:request sem alvo sentActor=${parsed && parsed.targetActorId != null ? parsed.targetActorId : "none"} ` +
        `hint=${hint || "none"} lastInteract=${pending && pending.targetCharacterId ? pending.targetCharacterId : "none"}`,
    );
    return undefined;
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

  function notify(userId, type, message, title) {
    const hud = global.__crowsHud;
    if (hud && typeof hud.showNotification === "function") {
      try {
        hud.showNotification(userId, {
          id: `party-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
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
      id: `party-${Date.now()}`,
      type: type || "info",
      title: title || undefined,
      message,
      createdAt: Date.now(),
      durationMs: 4200,
    });
  }

  function eventFor(snapshot, characterId) {
    const pending = snapshot && snapshot.pendingInvite;
    const viewer = String((snapshot && snapshot.viewerCharacterId) || characterId || "");
    if (pending && sameCharacterId(viewer, pending.invitedCharacterId)) {
      return "party:invite";
    }
    return "party:update";
  }

  function rawActorForUser(uid) {
    if (uid == null) return 0;
    if (typeof mp.getUserActor === "function") {
      try {
        const actor = mp.getUserActor(Number(uid));
        const form = toFormId(actor);
        if (form) return form;
      } catch (_) {}
    }
    try {
      const online = typeof mp.get === "function" ? mp.get(0, "onlinePlayers") || [] : [];
      for (const raw of online) {
        const userId = resolveUserIdFromActor(raw);
        if (userId === Number(uid)) return toFormId(raw);
      }
    } catch (_) {}
    return 0;
  }

  function rememberActor(characterId, actorId) {
    const cid = String(characterId || "").trim().toLowerCase();
    const form = toFormId(actorId);
    if (!cid || !form) return form;
    const prev = characterActors.get(cid);
    if (prev !== form) {
      log(`actor cache ${cid.slice(0, 8)}… 0x${form.toString(16)}`);
      characterActors.set(cid, form);
    }
    return form;
  }

  function refreshActorCache() {
    for (let uid = 0; uid < 64; uid++) {
      try {
        const cid = resolveCharacterId(uid);
        const actor = rawActorForUser(uid);
        if (cid && actor) rememberActor(cid, actor);
      } catch (_) {}
    }
    try {
      const online = typeof mp.get === "function" ? mp.get(0, "onlinePlayers") || [] : [];
      for (const raw of online) {
        const uid = resolveUserIdFromActor(raw);
        if (uid == null) continue;
        const cid = resolveCharacterId(uid);
        if (cid) rememberActor(cid, rawActorForUser(uid) || raw);
      }
    } catch (_) {}
  }

  function actorIdForCharacter(characterId) {
    const live = rawActorForUser(findUserId(characterId));
    if (live) return rememberActor(characterId, live);
    const cached = characterActors.get(String(characterId || "").trim().toLowerCase());
    return cached || 0;
  }

  function uniqueActorForms(ids) {
    const forms = new Set();
    for (const id of ids || []) {
      const form = toFormId(id);
      if (form) forms.add(form);
    }
    return forms;
  }

  function ffActorIdsFor(characterId) {
    const form = actorIdForCharacter(characterId);
    if (!form) return [];
    const ids = [];
    const add = (x) => {
      const n = Number(x);
      if (!Number.isFinite(n) || n === 0 || ids.includes(n)) return;
      ids.push(n);
    };
    add(form);
    add(form + 0x100000000);
    add(form | 0);
    return ids;
  }

  function memberCharacterIds(snapshot) {
    const ids = [];
    const seen = new Set();
    const add = (cid) => {
      const id = String(cid || "").trim();
      if (!id || seen.has(id.toLowerCase())) return;
      seen.add(id.toLowerCase());
      ids.push(id);
    };
    for (const m of (snapshot && snapshot.members) || []) {
      if (m && m.characterId) add(m.characterId);
    }
    const partyId = snapshot && snapshot.partyId;
    if (partyId) {
      for (const other of snapshots.values()) {
        if (!other || String(other.partyId) !== String(partyId)) continue;
        for (const m of other.members || []) {
          if (m && m.characterId) add(m.characterId);
        }
      }
    }
    return ids;
  }

  function ffActorIdsForParty(snapshot) {
    refreshActorCache();
    const chars = memberCharacterIds(snapshot);
    const ids = [];
    const seen = new Set();
    const addActor = (actorId) => {
      for (const n of [actorId, toFormId(actorId), actorId | 0, toFormId(actorId) + 0x100000000]) {
        const v = Number(n);
        if (!Number.isFinite(v) || v === 0 || seen.has(v)) continue;
        seen.add(v);
        ids.push(v);
      }
    };
    for (const cid of chars) {
      for (const actorId of ffActorIdsFor(cid)) addActor(actorId);
    }
    try {
      const want = new Set(chars.map((c) => String(c).toLowerCase()));
      const online = typeof mp.get === "function" ? mp.get(0, "onlinePlayers") || [] : [];
      const onlineForms = [];
      for (const raw of online) {
        const form = toFormId(raw);
        if (form) onlineForms.push(form);
        const uid = resolveUserIdFromActor(raw);
        if (uid == null) continue;
        const cid = resolveCharacterId(uid);
        if (cid && want.has(String(cid).toLowerCase())) {
          addActor(raw);
          addActor(rawActorForUser(uid));
        }
      }
      const forms = uniqueActorForms(ids);
      if (chars.length >= 2 && forms.size < chars.length && onlineForms.length === chars.length) {
        for (const form of onlineForms) addActor(form);
      }
    } catch (_) {}
    const partyId = snapshot && snapshot.partyId ? String(snapshot.partyId) : "";
    if (partyId && uniqueActorForms(ids).size >= 2) {
      lastFfByParty.set(partyId, ids.slice());
    } else if (partyId && uniqueActorForms(ids).size < 2) {
      const prev = lastFfByParty.get(partyId);
      if (prev && prev.length) {
        for (const actorId of prev) addActor(actorId);
      }
    }
    return { chars, ids };
  }

  function sendLegacyPartyUpdate(userId, snapshot, opts) {
    const roster = memberCharacterIds(snapshot);
    const { ids } = ffActorIdsForParty(snapshot);
    const forms = uniqueActorForms(ids);
    const members = ids.map((actorId) => ({ actorId }));
    if (members.length === 0) {
      if (!opts || !opts.clear) {
        log(`PartyUpdate skip user=${userId} — sem actorIds (membros=${roster.join(",") || "none"})`);
        return false;
      }
    } else if ((!opts || !opts.clear) && roster.length >= 2 && forms.size < 2) {
      log(
        `PartyUpdate hold user=${userId} — roster incompleto chars=${roster.join(",")} forms=${forms.size} actors=${ids.join(",") || "none"}`,
      );
      return false;
    }
    const payload = {
      members,
      leaderId: snapshot && snapshot.leaderCharacterId ? actorIdForCharacter(snapshot.leaderCharacterId) : 0,
      meId: snapshot && snapshot.viewerCharacterId ? actorIdForCharacter(snapshot.viewerCharacterId) : 0,
    };
    sendPacket(userId, "PartyUpdate", payload);
    log(
      `PartyUpdate user=${userId} chars=${roster.join(",") || "none"} forms=${[...forms].map((f) => "0x" + f.toString(16)).join(",")} actors=${ids.join(",") || "none"}`,
    );
    return true;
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
    const key = String(characterId || (snapshot && snapshot.viewerCharacterId) || "");
    if (!key) return snapshot;
    snapshots.set(key, snapshot);
    if (snapshot && snapshot.partyId && Array.isArray(snapshot.members)) {
      for (const m of snapshot.members) {
        if (!m || !m.characterId) continue;
        const mk = String(m.characterId);
        if (!snapshots.has(mk)) snapshots.set(mk, snapshot);
      }
    }
    return snapshot;
  }

  function richestPartySnap(partyId) {
    if (!partyId) return null;
    let richest = null;
    for (const other of snapshots.values()) {
      if (!other || String(other.partyId) !== String(partyId)) continue;
      if (!richest || (other.members || []).length > (richest.members || []).length) richest = other;
    }
    return richest;
  }

  function broadcastLegacyFf(snapshot) {
    if (!snapshot || !snapshot.partyId) return;
    const view = richestPartySnap(snapshot.partyId) || snapshot;
    const sent = new Set();
    for (const cid of memberCharacterIds(view)) {
      const uid = findUserId(cid);
      if (uid == null || sent.has(uid)) continue;
      sent.add(uid);
      sendLegacyPartyUpdate(uid, view);
    }
  }

  function idsFrom(snapshot) {
    const ids = [];
    if (!snapshot) return ids;
    if (snapshot.viewerCharacterId) ids.push(String(snapshot.viewerCharacterId));
    for (const m of snapshot.members || []) {
      if (m && m.characterId) ids.push(String(m.characterId));
    }
    const pending = snapshot.pendingInvite;
    if (pending) {
      if (pending.inviterCharacterId) ids.push(String(pending.inviterCharacterId));
      if (pending.invitedCharacterId) ids.push(String(pending.invitedCharacterId));
    }
    return [...new Set(ids)];
  }

  async function getActive(characterId) {
    const snap = await requestJson(
      "GET",
      `/internal/v1/game/party/active?characterId=${encodeURIComponent(characterId)}`,
    );
    return remember(characterId, snap);
  }

  async function pushToCharacter(characterId, snapshot) {
    const uid = findUserId(characterId);
    if (uid == null) {
      log(`push skipped: sem userId para character=${characterId}`);
      return false;
    }
    rememberActor(characterId, rawActorForUser(uid));
    const prev = snapshots.get(String(characterId));
    const view =
      snapshot && sameCharacterId(snapshot.viewerCharacterId, characterId)
        ? snapshot
        : await getActive(characterId);
    const leaving = Boolean(
      prev && prev.partyId && (!view.partyId || !((view.members || []).length)),
    );
    const event = eventFor(view, characterId);
    sendPacket(uid, event, view);
    remember(characterId, view);
    if (leaving) {
      if (prev && prev.partyId) lastFfByParty.delete(String(prev.partyId));
      sendLegacyPartyUpdate(uid, view, { clear: true });
    } else {
      broadcastLegacyFf(view);
    }
    log(`push ${event} user=${uid} character=${characterId}`);
    return true;
  }

  async function pushIds(characterIds) {
    const unique = [...new Set((characterIds || []).map((x) => String(x)).filter(Boolean))];
    for (const cid of unique) {
      try {
        const snap = await getActive(cid);
        await pushToCharacter(cid, snap);
      } catch (e) {
        log(`push ${cid} falhou: ${e && e.message ? e.message : e}`);
      }
    }
  }

  async function reportPresence(characterId) {
    const uid = findUserId(characterId);
    if (uid == null) return;
    let cellDesc = null;
    try {
      const actor = rawActorForUser(uid);
      const candidates = [];
      if (actor) {
        candidates.push(actor, actor + 0x100000000, actor | 0);
      }
      if (typeof mp.getUserActor === "function") {
        try {
          const raw = Number(mp.getUserActor(Number(uid)) || 0);
          if (raw) candidates.push(raw, toFormId(raw), raw + 0x100000000);
        } catch (_) {}
      }
      if (typeof mp.get === "function") {
        for (const id of candidates) {
          try {
            const cell = mp.get(id, "worldOrCellDesc");
            if (cell) {
              cellDesc = cell;
              break;
            }
          } catch (_) {}
        }
      }
    } catch (_) {}
    try {
      await requestJson("POST", "/internal/v1/game/party/presence", { characterId, cellDesc });
    } catch (e) {
      log(`presence falhou: ${e && e.message ? e.message : e}`);
    }
  }

  function startPresenceLoop() {
    if (presenceTimer) return;
    presenceTimer = setInterval(() => {
      if (stopped) return;
      const ids = new Set();
      for (const snap of snapshots.values()) {
        if (!snap || !snap.partyId) continue;
        for (const id of idsFrom(snap)) ids.add(id);
      }
      const partyIds = new Set();
      for (const cid of ids) {
        void reportPresence(cid);
        const snap = snapshots.get(String(cid));
        if (snap && snap.partyId) partyIds.add(String(snap.partyId));
      }
      refreshActorCache();
      for (const partyId of partyIds) {
        const richest = richestPartySnap(partyId);
        if (richest) broadcastLegacyFf(richest);
      }
    }, 4000);
  }

  async function handlePacket(userId, parsed) {
    const type = String(parsed.customPacketType || "");
    const characterId = resolveCharacterId(userId);
    if (!characterId) {
      notify(userId, "warning", "Personagem ainda não está pronto.");
      return;
    }
    try {
      let snap = null;
      const before = snapshots.get(String(characterId));
      if (type === "party:request") {
        const targetCharacterId = resolvePartyTarget(userId, parsed);
        if (!targetCharacterId) {
          notify(userId, "warning", "Olhe para um jogador e pressione E.");
          sendPacket(userId, "party:error", { code: "PARTY_TARGET_NOT_PLAYER" });
          return;
        }
        if (targetCharacterId === characterId) {
          notify(userId, "warning", "Não é possível convidar a si mesmo.");
          sendPacket(userId, "party:error", { code: "PARTY_SELF_DENIED" });
          return;
        }
        snap = await requestJson("POST", "/internal/v1/game/party/invite", {
          characterId,
          targetCharacterId,
          idempotencyKey: parsed.idempotencyKey || undefined,
        });
        remember(targetCharacterId, snap);
        const delivered = await pushToCharacter(targetCharacterId, snap);
        try {
          const inviterSnap = await getActive(characterId);
          await pushToCharacter(characterId, inviterSnap);
        } catch (e) {
          log(`push inviter falhou: ${e && e.message ? e.message : e}`);
        }
        notify(userId, "info", "Convite de grupo enviado.");
        if (delivered) {
          const inviteeUid = findUserId(targetCharacterId);
          const inviterName =
            snap && snap.pendingInvite && snap.pendingInvite.inviterName
              ? String(snap.pendingInvite.inviterName)
              : "Um jogador";
          notify(inviteeUid, "info", `${inviterName} convidou você para o grupo.`, "Grupo");
        } else {
          log(`invite criado mas push ao convidado falhou character=${targetCharacterId}`);
          notify(
            userId,
            "warning",
            "O convite foi criado, mas o outro jogador pode não ter recebido o aviso. Peça para ele abrir o painel do grupo (P).",
          );
        }
        return;
      }
      if (type === "party:accept") {
        snap = await requestJson("POST", `/internal/v1/game/party/invites/${parsed.inviteId}/accept`, {
          characterId,
        });
        await pushIds([...idsFrom(before), ...idsFrom(snap)]);
        return;
      }
      if (type === "party:decline") {
        snap = await requestJson("POST", `/internal/v1/game/party/invites/${parsed.inviteId}/decline`, {
          characterId,
        });
        await pushIds([...idsFrom(before), ...idsFrom(snap), before && before.pendingInvite && before.pendingInvite.inviterCharacterId]);
        return;
      }
      if (type === "party:leave") {
        snap = await requestJson("POST", "/internal/v1/game/party/leave", { characterId });
        await pushIds([...idsFrom(before), ...idsFrom(snap), characterId]);
        return;
      }
      if (type === "party:kick") {
        snap = await requestJson("POST", "/internal/v1/game/party/kick", {
          characterId,
          targetCharacterId: parsed.targetCharacterId,
        });
        await pushIds([...idsFrom(before), ...idsFrom(snap), parsed.targetCharacterId]);
        return;
      }
      if (type === "party:promote") {
        snap = await requestJson("POST", "/internal/v1/game/party/promote", {
          characterId,
          targetCharacterId: parsed.targetCharacterId,
        });
        await pushIds([...idsFrom(before), ...idsFrom(snap)]);
        return;
      }
      if (type === "party:disband") {
        snap = await requestJson("POST", "/internal/v1/game/party/disband", { characterId });
        await pushIds([...idsFrom(before), ...idsFrom(snap), characterId]);
        return;
      }
      if (type === "party:get" || type === "party:toggle") {
        snap = await getActive(characterId);
        await pushToCharacter(characterId, snap);
        void reportPresence(characterId);
        return;
      }
    } catch (e) {
      const code = e && e.code ? e.code : "PARTY_ERROR";
      log(`handler ${type} falhou: ${e && e.message ? e.message : e}`);
      sendPacket(userId, "party:error", { code });
      const messages = {
        PARTY_TARGET_OFFLINE: "O jogador precisa estar online.",
        PARTY_TARGET_IN_OTHER: "O jogador já está em um grupo.",
        PARTY_ALREADY_MEMBER: "Você já está em um grupo.",
        PARTY_FULL: "O grupo está cheio.",
        PARTY_NOT_LEADER: "Apenas o líder pode fazer isso.",
        PARTY_INVITE_PENDING: "Já existe um convite pendente.",
        PARTY_INVITE_EXPIRED: "O convite expirou.",
        PARTY_SELF_DENIED: "Não é possível convidar a si mesmo.",
      };
      notify(userId, "warning", messages[code] || "Não foi possível completar a ação do grupo.");
    }
  }

  function rememberInteract(casterUser, targetActorId, targetCharacterId, name) {
    lastInteractAt.set(Number(casterUser), {
      at: Date.now(),
      target: toFormId(targetActorId),
      targetCharacterId,
      name,
    });
  }

  if (typeof mp.on === "function") {
    mp.on("customPacket", (userId, rawContent) => {
      return (async () => {
        let parsed;
        try {
          parsed = JSON.parse(String(rawContent || ""));
        } catch (_) {
          return;
        }
        const type = String(parsed.customPacketType || "");
        if (!type.startsWith("party:")) return;
        try {
          await handlePacket(userId, parsed);
        } catch (e) {
          log(`handler ${type} falhou: ${e && e.message ? e.message : e}`);
        }
      })();
    });
  }

  const prevActivate = typeof mp.onActivate === "function" ? mp.onActivate.bind(mp) : null;
  mp.onActivate = (target, caster) => {
    try {
      const casterUser = resolveUserIdFromActor(caster);
      const targetUser = resolveUserIdFromActor(target);
      if (casterUser != null && targetUser != null && casterUser !== targetUser) {
        const targetCharacterId = resolveCharacterId(targetUser);
        if (targetCharacterId) {
          rememberInteract(casterUser, target, targetCharacterId, playerDisplayName(targetUser, target));
        }
      }
    } catch (e) {
      log(`onActivate party falhou: ${e && e.message ? e.message : e}`);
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

  startPresenceLoop();

  const api = {
    getActive,
    async republishActive(characterId) {
      if (!characterId) return null;
      const snap = await getActive(characterId);
      await pushToCharacter(characterId, snap);
      void reportPresence(characterId);
      for (const ms of [1500, 5000, 10000]) {
        setTimeout(() => {
          if (stopped) return;
          refreshActorCache();
          const latest = snapshots.get(String(characterId));
          if (latest && latest.partyId) broadcastLegacyFf(latest);
        }, ms);
      }
      return snap;
    },
    rememberInteract,
    stop() {
      stopped = true;
      if (presenceTimer) {
        clearInterval(presenceTimer);
        presenceTimer = null;
      }
    },
  };
  global.__crowsParty = api;
  log("party bridge anexado (autoridade = backend)");
  return api;
}

module.exports = attachCrowsParty;
module.exports.attachCrowsParty = attachCrowsParty;
