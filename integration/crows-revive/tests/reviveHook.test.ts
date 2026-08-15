import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ReviveHook } from "../src/ReviveHook";
import { ReviveManager } from "../src/ReviveManager";
import type { SkyMpPercentages, SkyMpReviveApi } from "../src/types";

const PLAYER_A = 0xff000001;
const PLAYER_B = 0xff000002;

function makeMp(percentages: Record<number, SkyMpPercentages>, online: number[] = [PLAYER_A]) {
  const mp: SkyMpReviveApi = {
    get: (id, prop) => {
      if (id === 0 && prop === "onlinePlayers") return online;
      if (prop === "percentages") return percentages[id];
      return undefined;
    },
    set: (id, prop, v) => {
      if (prop === "percentages") percentages[id] = v as SkyMpPercentages;
    },
  };
  return mp;
}

describe("ReviveHook", () => {
  it("onActivate: downed consome a interação e não deixa handler anterior (loot etc.) rodar", () => {
    let prevActivateCalled = false;
    const mp = makeMp({ [PLAYER_A]: { health: 0.01, magicka: 1, stamina: 1 } });
    mp.onActivate = () => {
      prevActivateCalled = true;
      return undefined;
    };
    const manager = new ReviveManager({ mp, now: () => 0, config: { reviveHoldSeconds: 3, downedHealthFraction: 0.01 } });
    const hook = new ReviveHook({ mp, manager, setIntervalFn: () => 0, clearIntervalFn: () => {} });
    hook.start();
    manager.tick(); // downed via poll

    const result = mp.onActivate!(PLAYER_A, PLAYER_B);

    assert.equal(result, false);
    assert.equal(prevActivateCalled, false, "revive tem prioridade sobre loot/activate normal");
  });

  it("onActivate em alvo consciente segue fluxo normal (handler anterior chamado)", () => {
    let prevActivateCalled = false;
    const mp = makeMp({ [PLAYER_A]: { health: 1, magicka: 1, stamina: 1 } });
    mp.onActivate = () => {
      prevActivateCalled = true;
      return undefined;
    };
    const manager = new ReviveManager({ mp, now: () => 0 });
    const hook = new ReviveHook({ mp, manager, setIntervalFn: () => 0, clearIntervalFn: () => {} });
    hook.start();

    mp.onActivate!(PLAYER_A, PLAYER_B);

    assert.equal(prevActivateCalled, true);
  });

  it("stop() restaura o handler anterior", () => {
    const originalActivate = () => undefined;
    const mp = makeMp({});
    mp.onActivate = originalActivate;
    const manager = new ReviveManager({ mp, now: () => 0 });
    const hook = new ReviveHook({ mp, manager, setIntervalFn: () => 0, clearIntervalFn: () => {} });

    hook.start();
    assert.notEqual(mp.onActivate, originalActivate);
    hook.stop();
    assert.equal(mp.onActivate, originalActivate);
  });

  it("tick agendado periodicamente via setIntervalFn injetado", () => {
    const mp = makeMp({ [PLAYER_A]: { health: 0.01, magicka: 1, stamina: 1 } });
    const manager = new ReviveManager({ mp, now: () => 0, config: { downedHealthFraction: 0.01 } });
    let capturedHandler: (() => void) | null = null;
    let capturedMs = 0;
    const hook = new ReviveHook({
      mp,
      manager,
      pollIntervalMs: 250,
      setIntervalFn: (h, ms) => {
        capturedHandler = h;
        capturedMs = ms;
        return 1;
      },
      clearIntervalFn: () => {},
    });

    hook.start();

    assert.equal(capturedMs, 250);
    assert.equal(manager.getState(PLAYER_A), "CONSCIOUS", "ainda não rodou o tick");
    capturedHandler!();
    assert.equal(manager.getState(PLAYER_A), "DOWNED", "tick manual disparou a detecção");
  });
});
