import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ReviveManager } from "../src/ReviveManager";
import type { PapyrusArg, PapyrusFormArg, ReviveNotification, SkyMpPercentages, SkyMpReviveApi } from "../src/types";

interface PapyrusCall {
  callType: "method" | "global";
  className: string;
  functionName: string;
  self: PapyrusFormArg | null;
  args: PapyrusArg[];
}

const PLAYER_A = 0xff000001;
const PLAYER_B = 0xff000002;
const PLAYER_C = 0xff000003;
const MOB_DYNAMIC = 0xff000024; // nunca aparece em onlinePlayers — não é da nossa conta

function makeMp(opts?: {
  online?: number[];
  percentages?: Record<number, SkyMpPercentages>;
  downedDamageAccum?: Record<number, number>;
  isDead?: Record<number, boolean>;
}) {
  const papyrusCalls: PapyrusCall[] = [];
  const propWrites: Array<{ id: number; prop: string; value: unknown }> = [];
  const online = opts?.online ?? [PLAYER_A];
  const percentages: Record<number, SkyMpPercentages> = opts?.percentages ?? {
    [PLAYER_A]: { health: 1, magicka: 1, stamina: 1 },
  };
  const minClamp: Record<number, number> = {};
  const isDead: Record<number, boolean> = { ...(opts?.isDead ?? {}) };
  // Espelha o comportamento real do C++: Get CONSOME (zera) o acumulado.
  const downedDamageAccum: Record<number, number> = { ...(opts?.downedDamageAccum ?? {}) };
  const mp: SkyMpReviveApi = {
    get: (id, prop) => {
      if (id === 0 && prop === "onlinePlayers") return online;
      if (prop === "percentages") return percentages[id];
      if (prop === "isDead") return isDead[id] ?? false;
      if (prop === "downedDamageAccum") {
        const v = downedDamageAccum[id] ?? 0;
        downedDamageAccum[id] = 0;
        return v;
      }
      return undefined;
    },
    set: (id, prop, v) => {
      propWrites.push({ id, prop, value: v });
      if (prop === "percentages") percentages[id] = v as SkyMpPercentages;
      if (prop === "minHealthPercentage") minClamp[id] = v as number;
    },
    getDescFromId: (id) => `${id.toString(16)}:crowsrp-dynamic`,
    callPapyrusFunction: (callType, className, functionName, self, args) => {
      papyrusCalls.push({ callType, className, functionName, self, args });
      return undefined;
    },
  };
  return { mp, papyrusCalls, propWrites, percentages, minClamp, downedDamageAccum, isDead };
}

describe("ReviveManager", () => {
  it("REGRESSÃO: não reentra em downed enquanto o ator ainda está isDead=true (respawn nativo em andamento)", () => {
    // Bug real de produção: após finalizeDeath (Kill() real), o motor fica
    // isDead/isRespawning por um instante antes de resetar o HP. Se
    // continuássemos olhando o health nesse meio-tempo, ele ainda aparece no
    // piso do clamp (write nosso é ignorado pelo motor nesse estado), e
    // entrávamos num loop de downed->morte várias vezes por segundo.
    const { mp, percentages, isDead } = makeMp({
      online: [PLAYER_A],
      percentages: { [PLAYER_A]: { health: 0.005, magicka: 1, stamina: 1 } }, // "preso" no piso, ainda não resetado
      isDead: { [PLAYER_A]: true }, // respawn nativo em andamento
    });
    const notifications: ReviveNotification[] = [];
    const mgr = new ReviveManager({
      mp,
      now: () => 0,
      notify: (n) => notifications.push(n),
      config: { downedHealthFraction: 0.01 },
    });

    mgr.tick();

    assert.equal(mgr.getState(PLAYER_A), "CONSCIOUS", "não deve reentrar em downed enquanto isDead=true");
    assert.equal(notifications.some((n) => n.event === "revive_downed"), false);

    // Motor termina o respawn: isDead volta a false, HP reseta pra 100%.
    isDead[PLAYER_A] = false;
    percentages[PLAYER_A].health = 1.0;
    mgr.tick();

    assert.equal(mgr.getState(PLAYER_A), "CONSCIOUS", "segue consciente, sem entrar em downed à toa");
  });

  it("tick() aplica o clamp de HP (1%) em todo online player (idempotente)", () => {
    const { mp, minClamp, propWrites } = makeMp({ online: [PLAYER_A, PLAYER_B] });
    const mgr = new ReviveManager({ mp, now: () => 0, config: { downedHealthFraction: 0.01 } });

    mgr.tick();
    mgr.tick();

    assert.equal(minClamp[PLAYER_A], 0.01);
    assert.equal(minClamp[PLAYER_B], 0.01);
    assert.equal(
      propWrites.filter((w) => w.prop === "minHealthPercentage").length,
      2,
      "só seta uma vez por ator, mesmo com múltiplos ticks",
    );
  });

  it("tick() detecta HP no clamp e entra em DOWNED com 60% de vida, tocando BleedoutStart", () => {
    const { mp, papyrusCalls, percentages } = makeMp({
      online: [PLAYER_A],
      percentages: { [PLAYER_A]: { health: 0.01, magicka: 1, stamina: 1 } },
    });
    const notifications: ReviveNotification[] = [];
    const mgr = new ReviveManager({
      mp,
      now: () => 0,
      notify: (n) => notifications.push(n),
      config: { downedHealthFraction: 0.01, downedStartFraction: 0.6 },
    });

    mgr.tick();

    assert.equal(mgr.getState(PLAYER_A), "DOWNED");
    assert.equal(percentages[PLAYER_A].health, 0.6, "vida sobe pra 60% ao entrar em downed");
    const animCall = papyrusCalls.find((c) => c.functionName === "SendAnimationEvent");
    assert.ok(animCall);
    assert.equal(animCall?.args[1], "BleedoutStart");
    assert.equal(notifications[0]?.event, "revive_downed");
  });

  it("HP acima do clamp não entra em downed", () => {
    const { mp } = makeMp({
      online: [PLAYER_A],
      percentages: { [PLAYER_A]: { health: 0.5, magicka: 1, stamina: 1 } },
    });
    const mgr = new ReviveManager({ mp, now: () => 0, config: { downedHealthFraction: 0.01 } });

    mgr.tick();

    assert.equal(mgr.getState(PLAYER_A), "CONSCIOUS");
  });

  it("mob dinâmico (formId de player) nunca é considerado — não aparece em onlinePlayers", () => {
    const { mp } = makeMp({
      online: [PLAYER_A],
      percentages: {
        [PLAYER_A]: { health: 1, magicka: 1, stamina: 1 },
        [MOB_DYNAMIC]: { health: 0.01, magicka: 1, stamina: 1 },
      },
    });
    const mgr = new ReviveManager({ mp, now: () => 0, config: { downedHealthFraction: 0.01 } });

    mgr.tick();

    assert.equal(mgr.getState(MOB_DYNAMIC), "CONSCIOUS");
  });

  it("vida do downed desce 1%/seg (o exemplo do pedido: 60% -> ~45% após 15s)", () => {
    const { mp, percentages } = makeMp({
      online: [PLAYER_A],
      percentages: { [PLAYER_A]: { health: 0.01, magicka: 1, stamina: 1 } },
    });
    let clock = 0;
    const notifications: ReviveNotification[] = [];
    const mgr = new ReviveManager({
      mp,
      now: () => clock,
      notify: (n) => notifications.push(n),
      config: { downedHealthFraction: 0.01, downedStartFraction: 0.6, downedDecayPerSecond: 0.01 },
    });

    mgr.tick(); // downed, vida=60%
    clock = 15_000;
    mgr.tick();

    assert.ok(Math.abs(percentages[PLAYER_A].health - 0.45) < 1e-6, `esperava 0.45, veio ${percentages[PLAYER_A].health}`);
    const update = notifications.filter((n) => n.event === "revive_life_update").at(-1);
    assert.ok(update && Math.abs((update.lifeRemaining ?? 0) - 0.45) < 1e-6);
  });

  it("como no pedido: 60% de vida, apanha uma espada que 'tira 10%', fica com 50%", () => {
    const { mp, percentages, downedDamageAccum } = makeMp({
      online: [PLAYER_A],
      percentages: { [PLAYER_A]: { health: 0.01, magicka: 1, stamina: 1 } },
    });
    let clock = 0;
    const mgr = new ReviveManager({
      mp,
      now: () => clock,
      config: { downedHealthFraction: 0.01, downedStartFraction: 0.6, downedDecayPerSecond: 0.01 },
    });

    mgr.tick(); // downed, vida=60%, t=0

    downedDamageAccum[PLAYER_A] = 0.10; // "espada que tira 10%"
    clock = 100; // praticamente instantâneo (poll de 300ms), decaimento natural desprezível
    mgr.tick();

    assert.ok(
      percentages[PLAYER_A].health > 0.49 && percentages[PLAYER_A].health < 0.5,
      `esperava ~0.50, veio ${percentages[PLAYER_A].health}`,
    );
  });

  it("vida volta a bater no clamp: desliga o clamp e mata de verdade (health=0), sem auto-respawn de HP cheio", () => {
    const { mp, percentages, minClamp, propWrites } = makeMp({
      online: [PLAYER_A],
      percentages: { [PLAYER_A]: { health: 0.01, magicka: 1, stamina: 1 } },
    });
    let clock = 0;
    const notifications: ReviveNotification[] = [];
    const mgr = new ReviveManager({
      mp,
      now: () => clock,
      notify: (n) => notifications.push(n),
      config: { downedHealthFraction: 0.01, downedStartFraction: 0.6, downedDecayPerSecond: 0.01 },
    });

    mgr.tick(); // downed, vida=60% (=0.60), t=0
    // decai 1%/seg -> bate no clamp (0.01) quando 0.60 - t*0.01 <= 0.01, ou seja t>=59s
    clock = 58_000; // 0.60 - 0.58 = 0.02, ainda acima do clamp
    mgr.tick();
    assert.equal(mgr.getState(PLAYER_A), "DOWNED", "ainda não bateu no clamp de novo");
    clock = 60_000; // 0.60 - 0.60 = 0.00 <= clamp -> esgotou
    mgr.tick();

    assert.equal(mgr.getState(PLAYER_A), "CONSCIOUS", "saiu do map — morte real processada");
    assert.equal(minClamp[PLAYER_A], 0, "clamp desligado antes de matar de verdade");
    assert.equal(percentages[PLAYER_A].health, 0, "health=0 de propósito -> Kill() real do motor");
    assert.ok(notifications.some((n) => n.event === "revive_bleedout_death"));

    // clamp deve ter sido religado na vida seguinte (próximo tick, mesmo ator ainda online)
    clock = 61_300;
    mgr.tick();
    const clampWrites = propWrites.filter((w) => w.id === PLAYER_A && w.prop === "minHealthPercentage");
    assert.ok(clampWrites.length >= 2, "clamp reaplicado pra próxima vida");
    assert.equal(clampWrites.at(-1)?.value, 0.01);
  });

  it("dano extra brutal enquanto downed pode matar de verdade antes do tempo natural", () => {
    const { mp, percentages, downedDamageAccum } = makeMp({
      online: [PLAYER_A],
      percentages: { [PLAYER_A]: { health: 0.01, magicka: 1, stamina: 1 } },
    });
    let clock = 0;
    const notifications: ReviveNotification[] = [];
    const mgr = new ReviveManager({
      mp,
      now: () => clock,
      notify: (n) => notifications.push(n),
      config: { downedHealthFraction: 0.01, downedStartFraction: 0.6, downedDecayPerSecond: 0.01 },
    });

    mgr.tick(); // downed, vida=60%

    downedDamageAccum[PLAYER_A] = 0.9; // golpe brutal — muito mais que os 60% restantes
    clock = 100;
    mgr.tick();

    assert.equal(mgr.getState(PLAYER_A), "CONSCIOUS");
    assert.equal(percentages[PLAYER_A].health, 0);
    assert.ok(notifications.some((n) => n.event === "revive_bleedout_death"));
  });

  it("reanimação: toca anim event do reanimador ao iniciar o hold; ao completar seta health parcial (25%)", () => {
    const { mp, papyrusCalls, percentages } = makeMp({
      online: [PLAYER_A],
      percentages: { [PLAYER_A]: { health: 0.01, magicka: 0.7, stamina: 0.5 } },
    });
    let clock = 0;
    const notifications: ReviveNotification[] = [];
    const mgr = new ReviveManager({
      mp,
      now: () => clock,
      notify: (n) => notifications.push(n),
      config: { reviveHoldSeconds: 3, reviveHealthFraction: 0.25, downedHealthFraction: 0.01 },
    });

    mgr.tick(); // downed

    const first = mgr.handleActivate(PLAYER_A, PLAYER_B);
    assert.equal(first, false);
    assert.equal(mgr.getState(PLAYER_A), "DOWNED");

    const startAnimCall = papyrusCalls.find(
      (c) => c.functionName === "SendAnimationEvent" && c.args[1] === "IdleWarmHandsCrouched",
    );
    assert.ok(startAnimCall);

    clock = 1500;
    mgr.handleActivate(PLAYER_A, PLAYER_B);
    assert.equal(mgr.getState(PLAYER_A), "DOWNED");

    clock = 3200;
    const done = mgr.handleActivate(PLAYER_A, PLAYER_B);
    assert.equal(done, false);
    assert.equal(mgr.getState(PLAYER_A), "CONSCIOUS");

    assert.equal(percentages[PLAYER_A].health, 0.25);
    assert.equal(percentages[PLAYER_A].magicka, 0.7, "magicka/stamina preservados");
    assert.equal(percentages[PLAYER_A].stamina, 0.5);

    const stopAnimCall = papyrusCalls.find(
      (c) =>
        c.functionName === "SendAnimationEvent" &&
        c.args[1] === "IdleStop_Loose" &&
        (c.args[0] as PapyrusFormArg)?.desc === `${PLAYER_B.toString(16)}:crowsrp-dynamic`,
    );
    assert.ok(stopAnimCall);

    const bleedoutStopCall = papyrusCalls.find(
      (c) => c.functionName === "SendAnimationEvent" && c.args[1] === "BleedoutStop",
    );
    assert.ok(bleedoutStopCall);
    assert.ok(notifications.some((n) => n.event === "revive_completed"));
  });

  it("jogador não pode reanimar a si mesmo", () => {
    const { mp } = makeMp({
      online: [PLAYER_A],
      percentages: { [PLAYER_A]: { health: 0.01, magicka: 1, stamina: 1 } },
    });
    const mgr = new ReviveManager({ mp, now: () => 0, config: { downedHealthFraction: 0.01 } });
    mgr.tick();

    const result = mgr.handleActivate(PLAYER_A, PLAYER_A);

    assert.equal(result, false);
    assert.equal(mgr.getState(PLAYER_A), "DOWNED");
  });

  it("segundo jogador não pode roubar uma reanimação já em progresso", () => {
    const { mp } = makeMp({
      online: [PLAYER_A],
      percentages: { [PLAYER_A]: { health: 0.01, magicka: 1, stamina: 1 } },
    });
    const mgr = new ReviveManager({
      mp,
      now: () => 0,
      config: { reviveHoldSeconds: 3, downedHealthFraction: 0.01 },
    });
    mgr.tick();
    mgr.handleActivate(PLAYER_A, PLAYER_B);

    const result = mgr.handleActivate(PLAYER_A, PLAYER_C);

    assert.equal(result, false);
    assert.equal(mgr.getState(PLAYER_A), "DOWNED");
  });

  it("cancelReviveAttempt: tira o reanimador da pose de hold sem afetar o decaimento da vida", () => {
    const { mp, papyrusCalls } = makeMp({
      online: [PLAYER_A],
      percentages: { [PLAYER_A]: { health: 0.01, magicka: 1, stamina: 1 } },
    });
    const mgr = new ReviveManager({ mp, now: () => 0, config: { downedHealthFraction: 0.01 } });
    mgr.tick();
    mgr.handleActivate(PLAYER_A, PLAYER_B);

    mgr.cancelReviveAttempt(PLAYER_A, PLAYER_B);

    assert.equal(mgr.getState(PLAYER_A), "DOWNED");
    const stopAnimCall = papyrusCalls.find(
      (c) =>
        c.functionName === "SendAnimationEvent" &&
        c.args[1] === "IdleStop_Loose" &&
        (c.args[0] as PapyrusFormArg)?.desc === `${PLAYER_B.toString(16)}:crowsrp-dynamic`,
    );
    assert.ok(stopAnimCall);

    const restart = mgr.handleActivate(PLAYER_A, PLAYER_B);
    assert.equal(restart, false);
    assert.equal(mgr.getState(PLAYER_A), "DOWNED");
  });
});
