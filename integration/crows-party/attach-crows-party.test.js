"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const attachCrowsParty = require("./attach-crows-party.js");

const ACTOR_A = 0xff000001;
const ACTOR_B = 0xff000002;

function jsonOk(data) {
  return { ok: true, status: 200, json: async () => data };
}

function makeFetch(store) {
  store.pendingByInvited = store.pendingByInvited || {};
  return async (url, opts) => {
    const body = opts.body ? JSON.parse(opts.body) : {};
    store.calls.push({ method: opts.method, url: String(url), body });
    if (String(url).includes("/party/invite") && opts.method === "POST") {
      const pending = {
        inviteId: "inv-1",
        inviterCharacterId: body.characterId,
        inviterName: "Lucas",
        invitedCharacterId: body.targetCharacterId,
        expiresAt: new Date().toISOString(),
        status: "PENDING",
      };
      store.pendingByInvited[String(body.targetCharacterId)] = pending;
      return jsonOk({
        viewerCharacterId: body.targetCharacterId,
        pendingInvite: pending,
        members: [],
      });
    }
    if (String(url).includes("/accept")) {
      delete store.pendingByInvited[String(body.characterId)];
      return jsonOk({
        partyId: "p-1",
        leaderCharacterId: "char-a",
        viewerCharacterId: body.characterId,
        members: [
          { characterId: "char-a", displayName: "Lucas", role: "LEADER", online: true },
          { characterId: "char-b", displayName: "Bjorn", role: "MEMBER", online: true },
        ],
      });
    }
    if (String(url).includes("/party/active")) {
      const cid = decodeURIComponent(String(url).split("characterId=")[1] || "char-a");
      const pending = store.pendingByInvited[cid];
      if (pending) {
        return jsonOk({
          viewerCharacterId: cid,
          pendingInvite: pending,
          members: [],
        });
      }
      return jsonOk({
        partyId: "p-1",
        leaderCharacterId: "char-a",
        viewerCharacterId: cid,
        members: [
          { characterId: "char-a", displayName: "Lucas", role: "LEADER", online: true },
          { characterId: "char-b", displayName: "Bjorn", role: "MEMBER", online: true },
        ],
      });
    }
    if (String(url).includes("/party/presence")) {
      return jsonOk({ ok: true });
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
      if (prop === "worldOrCellDesc") return "3bcad:skyrim.esm";
      return null;
    },
    sendCustomPacket(uid, json) {
      packets.push({ uid, ...JSON.parse(json) });
    },
    on(ev, fn) {
      handlers[ev] = fn;
    },
  };
}

function attach(mp, fetchImpl) {
  return attachCrowsParty(mp, {
    apiBase: "http://backend",
    serviceKey: "k",
    fetchImpl,
    log: () => {},
    resolveCharacterId: (uid) => (uid === 1 ? "char-a" : uid === 2 ? "char-b" : undefined),
  });
}

test("party invite pushes modal to invitee and PartyUpdate for FF", async () => {
  const store = { calls: [] };
  const mp = makeMp();
  const api = attach(mp, makeFetch(store));
  try {
    await mp.handlers.customPacket(1, JSON.stringify({
      customPacketType: "party:request",
      targetActorId: ACTOR_B,
    }));
    const invite = mp.packets.filter((p) => p.customPacketType === "party:invite");
    assert.equal(invite.length, 1, JSON.stringify(mp.packets.map((p) => `${p.uid}:${p.customPacketType}`)));
    assert.equal(invite[0].uid, 2);
    assert.equal(invite[0].pendingInvite.invitedCharacterId, "char-b");
    assert.ok(mp.packets.some((p) => p.customPacketType === "PartyUpdate"));
  } finally {
    api.stop();
  }
});

test("party invite resolves 64-bit actor ids the same way trade does", async () => {
  const store = { calls: [] };
  const mp = makeMp();
  const api = attach(mp, makeFetch(store));
  try {
    await mp.handlers.customPacket(1, JSON.stringify({
      customPacketType: "party:request",
      targetActorId: ACTOR_B + 0x100000000,
    }));
    const invite = mp.packets.filter((p) => p.customPacketType === "party:invite");
    assert.equal(invite.length, 1, JSON.stringify(mp.packets.map((p) => `${p.uid}:${p.customPacketType}`)));
    assert.equal(invite[0].uid, 2);
  } finally {
    api.stop();
  }
});

test("party invite accepts targetCharacterId when actor lookup fails", async () => {
  const store = { calls: [] };
  const mp = makeMp();
  const api = attach(mp, makeFetch(store));
  try {
    await mp.handlers.customPacket(1, JSON.stringify({
      customPacketType: "party:request",
      targetActorId: 0x00c0ffee,
      targetCharacterId: "char-b",
    }));
    const invite = mp.packets.filter((p) => p.customPacketType === "party:invite");
    assert.equal(invite.length, 1, JSON.stringify(mp.packets.map((p) => `${p.uid}:${p.customPacketType}`)));
    assert.equal(invite[0].uid, 2);
    const posted = store.calls.find((c) => String(c.url).includes("/party/invite"));
    assert.equal(posted.body.targetCharacterId, "char-b");
  } finally {
    api.stop();
  }
});

test("accept invite publishes PartyUpdate with both actor ids", async () => {
  const store = { calls: [] };
  const mp = makeMp();
  const api = attach(mp, makeFetch(store));
  try {
    await mp.handlers.customPacket(2, JSON.stringify({
      customPacketType: "party:accept",
      inviteId: "inv-1",
    }));
    const ff = mp.packets.filter((p) => p.customPacketType === "PartyUpdate");
    assert.ok(ff.length >= 1, JSON.stringify(mp.packets.map((p) => p.customPacketType)));
    assert.ok(ff.some((p) => Array.isArray(p.members) && p.members.some((m) => m.actorId === ACTOR_A)));
    assert.ok(ff.some((p) => Array.isArray(p.members) && p.members.some((m) => m.actorId === ACTOR_B)));
    assert.ok(ff.some((p) => Array.isArray(p.members) && p.members.some((m) => m.actorId === (ACTOR_A | 0))));
    assert.ok(ff.some((p) => Array.isArray(p.members) && p.members.some((m) => m.actorId === (ACTOR_B | 0))));
    const forms = new Set(
      ff.flatMap((p) => (p.members || []).map((m) => Number(m.actorId) >>> 0)).filter((id) => id >= 0xff000000 && id < 0x100000000),
    );
    assert.ok(forms.has(ACTOR_A >>> 0), "FF roster includes actor A");
    assert.ok(forms.has(ACTOR_B >>> 0), "FF roster includes actor B");
  } finally {
    api.stop();
  }
});

test("PartyUpdate keeps both actors if one lookup later fails", async () => {
  const store = { calls: [] };
  const mp = makeMp();
  const api = attach(mp, makeFetch(store));
  try {
    await mp.handlers.customPacket(2, JSON.stringify({
      customPacketType: "party:accept",
      inviteId: "inv-1",
    }));
    const origGetUserActor = mp.getUserActor.bind(mp);
    mp.getUserActor = (uid) => (uid === 2 ? 0 : origGetUserActor(uid));
    mp.packets.length = 0;
    await mp.handlers.customPacket(1, JSON.stringify({ customPacketType: "party:get" }));
    const ff = mp.packets.filter((p) => p.customPacketType === "PartyUpdate");
    assert.ok(ff.length >= 1, "ainda publica PartyUpdate");
    const forms = new Set(
      ff.flatMap((p) => (p.members || []).map((m) => Number(m.actorId) >>> 0)).filter((id) => id >= 0xff000000 && id < 0x100000000),
    );
    assert.ok(forms.has(ACTOR_A >>> 0));
    assert.ok(forms.has(ACTOR_B >>> 0), "nao regride para um unico actor");
  } finally {
    api.stop();
  }
});
