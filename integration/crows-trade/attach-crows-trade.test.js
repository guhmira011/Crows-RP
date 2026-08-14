"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const attachCrowsTrade = require("./attach-crows-trade.js");

const ACTOR_A = 0xff000001;
const ACTOR_B = 0xff000002;
const LOCAL_ID_B = 0xff000099;

function snapshotFor(characterId, otherId, state = "PENDING") {
  return {
    sessionId: "sess-1",
    state,
    revision: 1,
    characterAId: "char-a",
    characterBId: "char-b",
    me: { characterId, name: characterId === "char-a" ? "A" : "B" },
    otherPlayer: { characterId: otherId, name: otherId === "char-a" ? "A" : "B" },
    myOffer: [],
    theirOffer: [],
    myConfirmed: false,
    theirConfirmed: false,
    myInventory: [],
  };
}

function jsonOk(data) {
  return { ok: true, status: 200, json: async () => data };
}

function makeFetch() {
  return async (url, opts) => {
    const body = opts.body ? JSON.parse(opts.body) : {};
    if (opts.method === "POST" && String(url).endsWith("/internal/v1/game/trades")) {
      return jsonOk(snapshotFor(body.characterId, body.targetCharacterId));
    }
    if (opts.method === "GET" && String(url).includes("/internal/v1/game/trades/")) {
      const query = String(url).split("characterId=")[1] || "";
      const cid = decodeURIComponent(query);
      const other = cid === "char-a" ? "char-b" : "char-a";
      return jsonOk(snapshotFor(cid, other));
    }
    return jsonOk({});
  };
}

function makeMp() {
  const packets = [];
  const actors = new Map([
    [ACTOR_A, 1],
    [ACTOR_B, 2],
  ]);
  const handlers = {};
  let onActivate = null;
  return {
    packets,
    handlers,
    getUserByActor(id) {
      const formId = Number(id) >>> 0;
      if (!actors.has(formId)) return -1;
      return actors.get(formId);
    },
    getUserActor(uid) {
      for (const [actorId, userId] of actors) {
        if (userId === uid) return actorId;
      }
      return 0;
    },
    get(formId, prop) {
      if (prop === "onlinePlayers") return [ACTOR_A, ACTOR_B];
      return null;
    },
    sendCustomPacket(uid, json) {
      packets.push({ uid, ...JSON.parse(json) });
    },
    on(ev, fn) {
      handlers[ev] = fn;
    },
    get onActivate() {
      return onActivate;
    },
    set onActivate(fn) {
      onActivate = fn;
    },
  };
}

async function flush(times = 8) {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function withAuth(fn) {
  return async () => {
    const prev = global.__crowsAuth;
    global.__crowsAuth = {
      registry: {
        get(userId) {
          if (userId === 1) return { characterId: "char-a", characterName: "A" };
          if (userId === 2) return { characterId: "char-b", characterName: "B" };
          return undefined;
        },
        findUserIdByCharacter(characterId) {
          if (characterId === "char-a") return 1;
          if (characterId === "char-b") return 2;
          return undefined;
        },
      },
    };
    try {
      await fn();
    } finally {
      global.__crowsAuth = prev;
    }
  };
}

test(
  "activate abre interact e trade:request com actor local errado ainda convite o outro jogador",
  withAuth(async () => {
    const mp = makeMp();
    attachCrowsTrade(mp, {
      apiBase: "http://127.0.0.1:8080",
      serviceKey: "test-key",
      fetchImpl: makeFetch(),
      log: () => undefined,
    });

    assert.equal(typeof mp.onActivate, "function");
    const blocked = mp.onActivate(ACTOR_B, ACTOR_A);
    assert.equal(blocked, false);

    const interact = mp.packets.find((p) => p.customPacketType === "player:interact" && p.uid === 1);
    assert.ok(interact);
    assert.equal(interact.targetActorId, ACTOR_B);
    assert.equal(interact.targetCharacterId, "char-b");

    await mp.handlers.customPacket(
      1,
      JSON.stringify({ customPacketType: "trade:request", targetActorId: LOCAL_ID_B }),
    );
    await flush();

    const types = mp.packets.filter((p) => p.customPacketType === "trade:invite" || p.customPacketType === "trade:update");
    assert.ok(
      types.some((p) => p.uid === 1 && p.customPacketType === "trade:update"),
      "solicitante recebe trade:update",
    );
    assert.ok(
      types.some((p) => p.uid === 2 && p.customPacketType === "trade:invite"),
      "alvo recebe trade:invite",
    );
    assert.equal(
      mp.packets.some((p) => p.customPacketType === "trade:error"),
      false,
    );
  }),
);

test(
  "trade:request sem interact e actor desconhecido pede E, nao T",
  withAuth(async () => {
    const mp = makeMp();
    attachCrowsTrade(mp, {
      apiBase: "http://127.0.0.1:8080",
      serviceKey: "test-key",
      fetchImpl: makeFetch(),
      log: () => undefined,
    });

    await mp.handlers.customPacket(
      1,
      JSON.stringify({ customPacketType: "trade:request", targetActorId: LOCAL_ID_B }),
    );
    await flush();

    const error = mp.packets.find((p) => p.customPacketType === "trade:error");
    assert.ok(error);
    assert.equal(error.code, "TRADE_TARGET_NOT_PLAYER");
    const notice = mp.packets.find((p) => p.customPacketType === "notification:show");
    assert.ok(notice);
    assert.match(String(notice.message), /pressione E/i);
    assert.doesNotMatch(String(notice.message), /pressione T/i);
    assert.equal(
      mp.packets.some((p) => p.customPacketType === "trade:invite" || p.customPacketType === "trade:update"),
      false,
    );
  }),
);

test(
  "resolve actor 64-bit e convite usa characterB",
  withAuth(async () => {
    const mp = makeMp();
    attachCrowsTrade(mp, {
      apiBase: "http://127.0.0.1:8080",
      serviceKey: "test-key",
      fetchImpl: makeFetch(),
      log: () => undefined,
    });

    await mp.handlers.customPacket(
      1,
      JSON.stringify({ customPacketType: "trade:request", targetActorId: ACTOR_B + 0x100000000 }),
    );
    await flush();

    assert.ok(mp.packets.some((p) => p.uid === 2 && p.customPacketType === "trade:invite"));
  }),
);

test(
  "trade:request aborta lock se invitee nao tem userId",
  withAuth(async () => {
    const mp = makeMp();
    // Registry declara miss para char-b; online fallback também sem B
    mp.get = (formId, prop) => {
      if (prop === "onlinePlayers") return [ACTOR_A];
      return null;
    };
    global.__crowsAuth.registry.findUserIdByCharacter = (characterId) => {
      if (characterId === "char-a") return 1;
      return undefined;
    };
    const calls = [];
    const fetchImpl = async (url, opts) => {
      calls.push({ url: String(url), method: opts.method, body: opts.body ? JSON.parse(opts.body) : null });
      if (opts.method === "POST" && String(url).endsWith("/internal/v1/game/trades")) {
        return jsonOk(snapshotFor("char-a", "char-b"));
      }
      if (opts.method === "GET" && String(url).includes("/internal/v1/game/trades/")) {
        const query = String(url).split("characterId=")[1] || "";
        const cid = decodeURIComponent(query);
        const other = cid === "char-a" ? "char-b" : "char-a";
        return jsonOk(snapshotFor(cid, other));
      }
      if (String(url).includes("/abort-invite")) {
        const snap = snapshotFor("char-a", "char-b", "CANCELLED");
        snap.cancelReason = "INVITE_UNDELIVERED";
        return jsonOk(snap);
      }
      return jsonOk({});
    };
    attachCrowsTrade(mp, {
      apiBase: "http://127.0.0.1:8080",
      serviceKey: "test-key",
      fetchImpl,
      log: () => undefined,
    });

    // Resolve target via actor→user→character (registry.get ainda mapeia user 2),
    // mas findUserId(char-b) falha → aborta o lock.
    await mp.handlers.customPacket(
      1,
      JSON.stringify({ customPacketType: "trade:request", targetActorId: ACTOR_B }),
    );
    await flush(12);

    assert.ok(
      calls.some((c) => c.url.includes("/abort-invite")),
      "deve abortar invite não entregue",
    );
    assert.ok(
      mp.packets.some((p) => p.customPacketType === "trade:error" && p.code === "TRADE_INVITE_UNDELIVERED"),
    );
  }),
);
