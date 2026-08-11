/**
 * Progression bridge Crows RP — sync XP/level/allocation + apply no cliente.
 *
 * - Poll GET /internal/v1/game/admin/pending-progression-syncs
 * - Fetch GET /internal/v1/game/characters/{id}/progression no ready
 * - Envia customPacket progression:apply / progression:update ao cliente
 * - Proxy allocate skills/vital (CEF → gamemode → backend service key)
 */
"use strict";

function attachProgression(mp, opts) {
  const options = opts || {};
  const log = options.log || ((m) => console.log(`[CROWS_PROG] ${m}`));
  const apiBase = String(options.apiBase || process.env.SKYRPR_API_BASE || "http://127.0.0.1:8080").replace(
    /\/$/,
    "",
  );
  const serviceKey = String(options.serviceKey || process.env.SKYRPR_SERVICE_KEY || "");
  const pollMs = typeof options.pollMs === "number" ? options.pollMs : 1500;
  const readyDelayMs = typeof options.readyDelayMs === "number" ? options.readyDelayMs : 3000;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const getHud = options.getHud || (() => global.__crowsHud || null);
  const resolveCharacterId =
    options.resolveCharacterId ||
    ((userId) => {
      try {
        const auth = global.__crowsAuth;
        const binding = auth && auth.registry && auth.registry.get ? auth.registry.get(userId) : null;
        return binding && binding.characterId ? String(binding.characterId) : undefined;
      } catch (_) {
        return undefined;
      }
    });
  const findUserIdByCharacter =
    options.findUserIdByCharacter ||
    ((characterId) => {
      try {
        const auth = global.__crowsAuth;
        if (auth && auth.registry && auth.registry.findUserIdByCharacter) {
          return auth.registry.findUserIdByCharacter(String(characterId));
        }
      } catch (_) {}
      return undefined;
    });

  if (!serviceKey) {
    log("service key ausente — progression bridge desativado");
    return { stop() {} };
  }
  if (typeof fetchImpl !== "function") {
    log("fetch indisponível — progression bridge desativado");
    return { stop() {} };
  }

  let stopped = false;
  let timer = null;
  let busy = false;
  const readyTimers = new Map();
  /** last applied snapshot hash per character to avoid spam */
  const lastHash = new Map();
  /** perk ranks por userId (ex.: { Armsman: 5 }) — sync via customPacket ou heurística */
  const perkRanksByUser = new Map();

  const BASE_SKILL = 15;

  function headers() {
    return {
      "Content-Type": "application/json",
      "X-Service-Key": serviceKey,
    };
  }

  /** last combat profile JSON per userId — evita mp.set spam (race com hit nativo) */
  const lastCombatProfile = new Map();

  function applyCombatProfile(userId, packet) {
    try {
      if (typeof mp.getUserActor !== "function" || typeof mp.set !== "function") return;
      const actorId = mp.getUserActor(Number(userId));
      if (!actorId) return;

      const bonus = (packet && packet.skills) || {};
      const skills = {
        OneHanded: BASE_SKILL + Number(bonus.OneHanded || 0),
        TwoHanded: BASE_SKILL + Number(bonus.TwoHanded || 0),
        Marksman: BASE_SKILL + Number(bonus.Marksman || 0),
      };
      for (const k of Object.keys(bonus)) {
        if (skills[k] == null) skills[k] = BASE_SKILL + Number(bonus[k] || 0);
      }

      const perkRanks = Object.assign({}, perkRanksByUser.get(Number(userId)) || {});
      if (Number(bonus.OneHanded || 0) >= 80) {
        if (perkRanks.Armsman == null) perkRanks.Armsman = 5;
      }
      if (Number(bonus.Sneak || 0) >= 80) {
        if (perkRanks.Backstab == null) perkRanks.Backstab = 1;
        if (perkRanks.AssassinsBlade == null) perkRanks.AssassinsBlade = 1;
        if (perkRanks.DeadlyAim == null) perkRanks.DeadlyAim = 1;
        if (perkRanks.Stealth == null) perkRanks.Stealth = 5;
      }

      const profile = { skills, perkRanks };
      const sig = JSON.stringify(profile);
      if (lastCombatProfile.get(Number(userId)) === sig) return;
      lastCombatProfile.set(Number(userId), sig);

      mp.set(Number(actorId), "private.crowsCombat", profile);
      log(
        `combat profile userId=${userId} actor=${Number(actorId).toString(16)} OneHanded=${skills.OneHanded} Sneak=${skills.Sneak || 15} Armsman=${perkRanks.Armsman || 0} Backstab=${perkRanks.Backstab || 0} AssassinsBlade=${perkRanks.AssassinsBlade || 0}`,
      );
    } catch (e) {
      log(`combat profile falhou userId=${userId}: ${e && e.message ? e.message : e}`);
    }
  }

  async function getJson(path) {
    const res = await fetchImpl(`${apiBase}${path}`, { method: "GET", headers: headers() });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`GET ${path} → ${res.status} ${text}`);
    }
    return res.json();
  }

  async function postJson(path, body) {
    const res = await fetchImpl(`${apiBase}${path}`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body || {}),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`POST ${path} → ${res.status} ${text}`);
    }
    return res.json();
  }

  function sendToUser(userId, customPacketType, payload) {
    if (typeof mp.sendCustomPacket !== "function") return;
    try {
      mp.sendCustomPacket(Number(userId), JSON.stringify({ customPacketType, ...(payload || {}) }));
    } catch (e) {
      log(`sendCustomPacket falhou userId=${userId}: ${e && e.message ? e.message : e}`);
    }
  }

  function allocationView(payload) {
    const a = payload.allocation || {};
    const n = (...vals) => {
      for (let i = 0; i < vals.length; i++) {
        const v = vals[i];
        if (v === undefined || v === null || v === "") continue;
        const x = Number(v);
        if (Number.isFinite(x)) return x;
      }
      return 0;
    };
    const skillsRaw = payload.skills || payload.skillBonuses || a.skills || {};
    const skills = {};
    if (skillsRaw && typeof skillsRaw === "object") {
      for (const k of Object.keys(skillsRaw)) {
        const v = Number(skillsRaw[k]);
        if (Number.isFinite(v) && v !== 0) skills[k] = v;
      }
    }
    return {
      unspentSkillPoints: n(
        payload.unspent_skill_points,
        payload.unspentSkillPoints,
        a.unspent_skill_points,
        a.unspentSkillPoints,
      ),
      unspentPerkPoints: n(
        payload.unspent_perk_points,
        payload.unspentPerkPoints,
        a.unspent_perk_points,
        a.unspentPerkPoints,
      ),
      unspentVitalChoices: n(
        payload.unspent_vital_choices,
        payload.unspentVitalChoices,
        a.unspent_vital_choices,
        a.unspentVitalChoices,
      ),
      healthBonus: n(payload.health_bonus, payload.healthBonus, a.health_bonus, a.healthBonus),
      magickaBonus: n(payload.magicka_bonus, payload.magickaBonus, a.magicka_bonus, a.magickaBonus),
      staminaBonus: n(payload.stamina_bonus, payload.staminaBonus, a.stamina_bonus, a.staminaBonus),
      skills,
      perkPointsApplied: n(
        payload.perk_points_applied,
        payload.perkPointsApplied,
        a.perk_points_applied,
        a.perkPointsApplied,
      ),
    };
  }

  function progressionPacket(payload) {
    const alloc = allocationView(payload);
    return {
      characterId: String(payload.character_id || ""),
      level: Number(payload.level || 1),
      xp: Number(payload.xp || 0),
      xpIntoLevel: Number(payload.xp_into_level || 0),
      xpRequiredForNext:
        payload.xp_required_for_next == null ? null : Number(payload.xp_required_for_next),
      nextLevelXp: payload.next_level_xp == null ? null : Number(payload.next_level_xp),
      allocation: alloc,
      // Campos flat para o applicator do cliente
      skills: alloc.skills,
      healthBonus: alloc.healthBonus,
      magickaBonus: alloc.magickaBonus,
      staminaBonus: alloc.staminaBonus,
      unspentPerkPoints: alloc.unspentPerkPoints,
      perkPointsApplied: alloc.perkPointsApplied,
    };
  }

  function hashPayload(packet) {
    return JSON.stringify({
      level: packet.level,
      xp: packet.xp,
      skills: packet.skills,
      healthBonus: packet.healthBonus,
      magickaBonus: packet.magickaBonus,
      staminaBonus: packet.staminaBonus,
      unspentSkillPoints: packet.allocation.unspentSkillPoints,
      unspentPerkPoints: packet.allocation.unspentPerkPoints,
      unspentVitalChoices: packet.allocation.unspentVitalChoices,
      perkPointsApplied: packet.perkPointsApplied,
    });
  }

  function pushHud(userId, packet) {
    const hud = getHud();
    if (!hud) return;
    try {
      if (typeof hud.updateIdentity === "function") {
        hud.updateIdentity(userId, { level: packet.level });
      }
      if (typeof hud.updateProgression === "function") {
        hud.updateProgression(userId, {
          xp: packet.xp,
          xpIntoLevel: packet.xpIntoLevel,
          xpRequiredForNext: packet.xpRequiredForNext,
          allocation: packet.allocation,
        });
      }
    } catch (e) {
      log(`hud update falhou: ${e && e.message ? e.message : e}`);
    }
  }

  function deliver(characterId, payload, force) {
    const userId = findUserIdByCharacter(characterId);
    if (userId == null) {
      log(`sem userId para characterId=${characterId}`);
      return;
    }
    const packet = progressionPacket(payload);
    const h = hashPayload(packet);
    if (!force && lastHash.get(String(characterId)) === h) return;
    lastHash.set(String(characterId), h);

    sendToUser(userId, "progression:apply", packet);
    sendToUser(userId, "progression:update", packet);
    pushHud(userId, packet);
    applyCombatProfile(userId, packet);

    const needsAlloc =
      packet.allocation.unspentSkillPoints > 0 || packet.allocation.unspentVitalChoices > 0;
    if (needsAlloc) {
      sendToUser(userId, "progression:allocation:open", packet);
    }
    log(
      `sync characterId=${characterId} userId=${userId} level=${packet.level} xp=${packet.xp} skillsPts=${packet.allocation.unspentSkillPoints} H/M/S=${packet.healthBonus}/${packet.magickaBonus}/${packet.staminaBonus} skills=${JSON.stringify(packet.skills)} perks=${packet.unspentPerkPoints}`,
    );
  }

  async function syncCharacter(characterId, force) {
    const payload = await getJson(`/internal/v1/game/characters/${characterId}/progression`);
    deliver(characterId, payload, force);
  }

  function scheduleReady(userId) {
    if (readyTimers.has(userId)) clearTimeout(readyTimers.get(userId));
    const t = setTimeout(() => {
      readyTimers.delete(userId);
      void (async () => {
        const characterId = resolveCharacterId(userId);
        if (!characterId) {
          log(`ready sem characterId userId=${userId}`);
          return;
        }
        try {
          await syncCharacter(characterId, true);
        } catch (e) {
          log(`ready sync erro: ${e && e.message ? e.message : e}`);
        }
      })();
    }, readyDelayMs);
    readyTimers.set(userId, t);
  }

  async function pollOnce() {
    if (busy || stopped) return;
    busy = true;
    try {
      const res = await getJson(`/internal/v1/game/admin/pending-progression-syncs?limit=50`);
      const updates = (res && res.updates) || [];
      for (const u of updates) {
        try {
          const cid = String(u.character_id || "");
          if (!cid) continue;
          deliver(cid, u, true);
        } catch (e) {
          log(`apply update erro: ${e && e.message ? e.message : e}`);
        }
      }
    } catch (e) {
      log(`poll erro: ${e && e.message ? e.message : e}`);
    } finally {
      busy = false;
    }
  }

  async function onAllocateSkills(userId, body) {
    const characterId = resolveCharacterId(userId);
    if (!characterId) throw new Error("sem characterId");
    const result = await postJson(
      `/internal/v1/game/characters/${characterId}/progression/allocate/skills`,
      { allocations: body.allocations || {} },
    );
    // Sync imediato (além da fila)
    try {
      await syncCharacter(characterId, true);
    } catch (_) {}
    return result;
  }

  async function onAllocateVital(userId, body) {
    const characterId = resolveCharacterId(userId);
    if (!characterId) throw new Error("sem characterId");
    const result = await postJson(
      `/internal/v1/game/characters/${characterId}/progression/allocate/vital`,
      { vital: body.vital },
    );
    try {
      await syncCharacter(characterId, true);
    } catch (_) {}
    return result;
  }

  async function onPerkAck(userId, body) {
    const characterId = resolveCharacterId(userId);
    if (!characterId) throw new Error("sem characterId");
    const amount = Number(body.amount || 0);
    if (amount <= 0) return;
    await postJson(`/internal/v1/game/characters/${characterId}/progression/perk-points/ack`, {
      amount,
    });
  }

  const requestCooldown = new Map();

  if (typeof mp.on === "function") {
    mp.on("connect", (userId) => {
      scheduleReady(Number(userId));
    });
    mp.on("disconnect", (userId) => {
      const id = Number(userId);
      if (readyTimers.has(id)) {
        clearTimeout(readyTimers.get(id));
        readyTimers.delete(id);
      }
      requestCooldown.delete(id);
      perkRanksByUser.delete(id);
      lastCombatProfile.delete(id);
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
        const uid = Number(userId);
        try {
          if (type === "progression:allocate:skills") {
            await onAllocateSkills(uid, parsed);
          } else if (type === "progression:allocate:vital") {
            await onAllocateVital(uid, parsed);
          } else if (type === "progression:perk:ack") {
            await onPerkAck(uid, parsed);
          } else if (type === "progression:perks:sync") {
            const ranks = parsed.perkRanks && typeof parsed.perkRanks === "object" ? parsed.perkRanks : {};
            perkRanksByUser.set(uid, ranks);
            const characterId = resolveCharacterId(uid);
            if (characterId) await syncCharacter(characterId, true);
            else applyCombatProfile(uid, { skills: {} });
          } else if (type === "progression:request") {
            const now = Date.now();
            const last = requestCooldown.get(uid) || 0;
            if (now - last < 750) return;
            requestCooldown.set(uid, now);
            const characterId = resolveCharacterId(uid);
            if (characterId) await syncCharacter(characterId, true);
          }
        } catch (e) {
          log(`customPacket ${type} erro userId=${uid}: ${e && e.message ? e.message : e}`);
          sendToUser(uid, "notification:show", {
            id: `prog-err-${Date.now()}`,
            type: "error",
            message: "Falha ao alocar pontos. Tente novamente.",
            createdAt: Date.now(),
            durationMs: 4000,
          });
        }
      })();
    });
  }

  timer = setInterval(() => {
    void pollOnce();
  }, pollMs);
  void pollOnce();
  log(`progression bridge ativo pollMs=${pollMs}`);

  return {
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      for (const t of readyTimers.values()) clearTimeout(t);
      readyTimers.clear();
    },
    syncCharacter,
    deliver,
  };
}

module.exports = attachProgression;
module.exports.attachProgression = attachProgression;
