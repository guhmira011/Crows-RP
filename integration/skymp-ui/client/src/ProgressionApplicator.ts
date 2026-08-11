/**
 * Aplica skills / vitais / perk points no ator local (Skyrim Platform).
 * Fonte de verdade permanece no backend — aqui só replica deltas.
 *
 * Papyrus (ModActorValue / AddPerkPoints) SÓ pode rodar dentro de `update`.
 * Pacotes de rede apenas enfileiram; o flush acontece no tick.
 */
import type { SkyrimPlatformApi, SkyrimPlatformActor, SkyrimPlatformPerk } from "./types";
import {
  FULL_TREE_SKILL_BONUS,
  ONE_HANDED_PERK_IDS,
  SNEAK_PERK_IDS,
} from "./perkTrees";

export type AppliedProgressionSnapshot = {
  skills: Record<string, number>;
  healthBonus: number;
  magickaBonus: number;
  staminaBonus: number;
  perkPointsApplied: number;
};

export type ProgressionApplyPayload = {
  skills?: Record<string, number>;
  skillBonuses?: Record<string, number>;
  healthBonus?: number;
  health_bonus?: number;
  magickaBonus?: number;
  magicka_bonus?: number;
  staminaBonus?: number;
  stamina_bonus?: number;
  unspentPerkPoints?: number;
  unspent_perk_points?: number;
  perkPointsApplied?: number;
  perk_points_applied?: number;
  allocation?: {
    skills?: Record<string, number>;
    healthBonus?: number;
    health_bonus?: number;
    magickaBonus?: number;
    magicka_bonus?: number;
    staminaBonus?: number;
    stamina_bonus?: number;
    unspentPerkPoints?: number;
    unspent_perk_points?: number;
    perkPointsApplied?: number;
    perk_points_applied?: number;
  };
};

const EMPTY: AppliedProgressionSnapshot = {
  skills: {},
  healthBonus: 0,
  magickaBonus: 0,
  staminaBonus: 0,
  perkPointsApplied: 0,
};

function num(...vals: unknown[]): number {
  for (const v of vals) {
    if (v === undefined || v === null || v === "") continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function asSkillMap(v: unknown): Record<string, number> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    const n = Number(raw);
    if (Number.isFinite(n) && n !== 0) out[k] = n;
  }
  return out;
}

function normalizePayload(payload: ProgressionApplyPayload): ProgressionApplyPayload {
  const a = payload.allocation;
  return {
    skills: asSkillMap(payload.skills ?? payload.skillBonuses ?? a?.skills),
    healthBonus: num(payload.healthBonus, payload.health_bonus, a?.healthBonus, a?.health_bonus),
    magickaBonus: num(payload.magickaBonus, payload.magicka_bonus, a?.magickaBonus, a?.magicka_bonus),
    staminaBonus: num(payload.staminaBonus, payload.stamina_bonus, a?.staminaBonus, a?.stamina_bonus),
    unspentPerkPoints: num(
      payload.unspentPerkPoints,
      payload.unspent_perk_points,
      a?.unspentPerkPoints,
      a?.unspent_perk_points,
    ),
    perkPointsApplied: num(
      payload.perkPointsApplied,
      payload.perk_points_applied,
      a?.perkPointsApplied,
      a?.perk_points_applied,
    ),
  };
}

function getPlayer(sp: SkyrimPlatformApi): SkyrimPlatformActor | null {
  try {
    const p = sp.Game?.getPlayer?.();
    return p ?? null;
  } catch {
    return null;
  }
}

const BASE_SKILL = 15;

function modAv(sp: SkyrimPlatformApi, actor: SkyrimPlatformActor, name: string, delta: number): boolean {
  if (!delta) return true;
  const anyActor = actor as SkyrimPlatformActor & {
    modActorValue?: (n: string, v: number) => void;
    setActorValue?: (n: string, v: number) => void;
    getActorValue?: (n: string) => number;
  };
  try {
    if (typeof anyActor.modActorValue === "function") {
      anyActor.modActorValue(name, delta);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    if (typeof anyActor.setActorValue === "function" && typeof anyActor.getActorValue === "function") {
      anyActor.setActorValue(name, anyActor.getActorValue(name) + delta);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    if (typeof sp.callNative === "function") {
      sp.callNative("Actor", "ModActorValue", actor, name, delta);
      return true;
    }
  } catch {
    /* fall through */
  }
  return false;
}

/** Skills: define valor absoluto (base 15 + bônus), mais estável que só ModAV. */
function setSkillAbsolute(
  sp: SkyrimPlatformApi,
  actor: SkyrimPlatformActor,
  name: string,
  bonusPoints: number,
): boolean {
  const target = BASE_SKILL + Math.max(0, Number(bonusPoints) || 0);
  const anyActor = actor as SkyrimPlatformActor & {
    setActorValue?: (n: string, v: number) => void;
    forceActorValue?: (n: string, v: number) => void;
    getActorValue?: (n: string) => number;
    modActorValue?: (n: string, v: number) => void;
  };
  try {
    if (typeof anyActor.setActorValue === "function") {
      anyActor.setActorValue(name, target);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    if (typeof anyActor.forceActorValue === "function") {
      anyActor.forceActorValue(name, target);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    if (typeof sp.callNative === "function") {
      sp.callNative("Actor", "SetActorValue", actor, name, target);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const cur = typeof anyActor.getActorValue === "function" ? anyActor.getActorValue(name) : BASE_SKILL;
    return modAv(sp, actor, name, target - cur);
  } catch {
    return false;
  }
}

function grantPerkIds(
  sp: SkyrimPlatformApi,
  actor: SkyrimPlatformActor,
  ids: readonly number[],
): { added: number; skipped: number; missing: number } {
  let added = 0;
  let skipped = 0;
  let missing = 0;
  const getFormEx = sp.Game?.getFormEx;
  const perkFrom = sp.Perk?.from;
  for (const id of ids) {
    let perk: SkyrimPlatformPerk | null = null;
    try {
      if (typeof getFormEx === "function" && typeof perkFrom === "function") {
        const form = getFormEx(id);
        perk = form ? perkFrom(form) : null;
      }
    } catch {
      perk = null;
    }
    if (!perk) {
      missing += 1;
      continue;
    }
    try {
      if (typeof actor.hasPerk === "function" && actor.hasPerk(perk)) {
        skipped += 1;
        continue;
      }
      if (typeof actor.addPerk === "function") {
        actor.addPerk(perk);
        added += 1;
        continue;
      }
      if (typeof sp.callNative === "function") {
        sp.callNative("Actor", "AddPerk", actor, perk);
        added += 1;
        continue;
      }
      missing += 1;
    } catch {
      skipped += 1;
    }
  }
  return { added, skipped, missing };
}

function syncPerkRanksToServer(sp: SkyrimPlatformApi, ranks: Record<string, number>): void {
  try {
    const send = sp.mpClientPlugin?.send;
    if (typeof send !== "function") return;
    send(
      JSON.stringify({
        customPacketType: "progression:perks:sync",
        perkRanks: ranks,
      }),
      true,
    );
  } catch {
    /* ignore */
  }
}

function addPerkPoints(sp: SkyrimPlatformApi, amount: number): { ok: boolean; detail: string } {
  if (amount <= 0) return { ok: false, detail: "amount<=0" };
  const attempts: string[] = [];

  try {
    const game = sp.Game as { addPerkPoints?: (n: number) => void } | undefined;
    if (typeof game?.addPerkPoints === "function") {
      game.addPerkPoints(amount);
      return { ok: true, detail: "Game.addPerkPoints" };
    }
    attempts.push("Game.addPerkPoints=missing");
  } catch (err) {
    attempts.push(`Game.addPerkPoints:${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    if (typeof sp.addPerkPoints === "function") {
      sp.addPerkPoints(amount);
      return { ok: true, detail: "sp.addPerkPoints" };
    }
    attempts.push("sp.addPerkPoints=missing");
  } catch (err) {
    attempts.push(`sp.addPerkPoints:${err instanceof Error ? err.message : String(err)}`);
  }

  if (typeof sp.callNative === "function") {
    for (const self of [undefined, null] as const) {
      for (const name of ["addPerkPoints", "AddPerkPoints"] as const) {
        try {
          sp.callNative("Game", name, self as never, amount);
          return { ok: true, detail: `callNative(${name},${self === null ? "null" : "undef"})` };
        } catch (err) {
          attempts.push(
            `callNative(${name}):${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }
  } else {
    attempts.push("callNative=missing");
  }

  return { ok: false, detail: attempts.join(" | ") };
}

export class ProgressionApplicator {
  private applied: AppliedProgressionSnapshot = { ...EMPTY, skills: {} };
  private pending: ProgressionApplyPayload | null = null;
  private perkGrantPending = 0;
  private localPerkGranted = 0;
  private lastPerkError = "";
  private lastApplySig = "";
  private skillRefreshCounter = 0;
  private grantedTrees = new Set<string>();
  private treeRetryAt = 0;

  constructor(
    private readonly sp: SkyrimPlatformApi,
    private readonly log: (msg: string) => void = () => undefined,
  ) {}

  /**
   * Enfileira snapshot do servidor. NÃO chama Papyrus aqui (pode estar fora de `update`).
   */
  apply(payload: ProgressionApplyPayload): { perkPointsAdded: number; appliedOk: boolean } {
    const normalized = normalizePayload(payload);
    this.pending = normalized;
    const serverApplied = Number(normalized.perkPointsApplied || 0);
    const unspent = Number(normalized.unspentPerkPoints || 0);
    // Concede apenas o que o servidor ainda marca como unspent e ainda não injetamos localmente
    this.perkGrantPending = Math.max(0, unspent - Math.max(0, this.localPerkGranted - serverApplied));
    return { perkPointsAdded: 0, appliedOk: false };
  }

  /** Chamado exclusivamente no loop `update`. */
  tick(): { perkPointsAdded: number; appliedOk: boolean } | null {
    const hasSkills = Object.keys(this.applied.skills).length > 0;
    this.skillRefreshCounter += 1;
    const refreshDue = hasSkills && this.skillRefreshCounter % 30 === 0;
    if (!this.pending && this.perkGrantPending <= 0 && !refreshDue) return null;
    return this.flush({ refreshSkillsOnly: !this.pending && this.perkGrantPending <= 0 && refreshDue });
  }

  private flush(opts?: { refreshSkillsOnly?: boolean }): { perkPointsAdded: number; appliedOk: boolean } {
    const refreshSkillsOnly = Boolean(opts?.refreshSkillsOnly);
    const payload = this.pending ?? {
      skills: this.applied.skills,
      healthBonus: this.applied.healthBonus,
      magickaBonus: this.applied.magickaBonus,
      staminaBonus: this.applied.staminaBonus,
      perkPointsApplied: this.applied.perkPointsApplied,
    };
    const actor = getPlayer(this.sp);
    if (!actor) return { perkPointsAdded: 0, appliedOk: false };

    const nextSkills = { ...(payload.skills || {}) };
    const nextHealth = Number(payload.healthBonus || 0);
    const nextMagicka = Number(payload.magickaBonus || 0);
    const nextStamina = Number(payload.staminaBonus || 0);
    const serverApplied = Number(payload.perkPointsApplied || 0);

    let appliedOk = true;
    if (refreshSkillsOnly) {
      for (const [skill, bonus] of Object.entries(this.applied.skills)) {
        setSkillAbsolute(this.sp, actor, skill, Number(bonus) || 0);
      }
      this.maybeGrantSkillTrees(actor, this.applied.skills);
      return { perkPointsAdded: 0, appliedOk: true };
    }

    if (this.pending) {
      const skillNames = new Set([...Object.keys(this.applied.skills), ...Object.keys(nextSkills)]);
      for (const skill of skillNames) {
        const after = Number(nextSkills[skill] || 0);
        if (!setSkillAbsolute(this.sp, actor, skill, after)) appliedOk = false;
      }
      if (!modAv(this.sp, actor, "Health", nextHealth - this.applied.healthBonus)) appliedOk = false;
      if (!modAv(this.sp, actor, "Magicka", nextMagicka - this.applied.magickaBonus)) appliedOk = false;
      if (!modAv(this.sp, actor, "Stamina", nextStamina - this.applied.staminaBonus)) appliedOk = false;

      const sig = `${JSON.stringify(nextSkills)}|${nextHealth}|${nextMagicka}|${nextStamina}`;
      if (sig !== this.lastApplySig) {
        this.lastApplySig = sig;
        this.log(
          `apply actor ok=${appliedOk} skills=${JSON.stringify(nextSkills)} H/M/S=${nextHealth}/${nextMagicka}/${nextStamina}`,
        );
      }

      this.applied = {
        skills: nextSkills,
        healthBonus: nextHealth,
        magickaBonus: nextMagicka,
        staminaBonus: nextStamina,
        perkPointsApplied: serverApplied + this.localPerkGranted,
      };
      this.pending = null;
      this.maybeGrantSkillTrees(actor, nextSkills);
    }

    let perkPointsAdded = 0;
    if (this.perkGrantPending > 0) {
      const amount = this.perkGrantPending;
      const result = addPerkPoints(this.sp, amount);
      if (result.ok) {
        perkPointsAdded = amount;
        this.localPerkGranted += amount;
        this.perkGrantPending = 0;
        this.lastPerkError = "";
        this.applied.perkPointsApplied = serverApplied + this.localPerkGranted;
        this.log(`addPerkPoints(+${amount}) via ${result.detail}`);
      } else if (result.detail !== this.lastPerkError) {
        this.lastPerkError = result.detail;
        this.log(`addPerkPoints falhou: ${result.detail}`);
      }
    }

    return { perkPointsAdded, appliedOk };
  }

  private maybeGrantSkillTrees(actor: SkyrimPlatformActor, skills: Record<string, number>): void {
    const now = this.skillRefreshCounter;
    if (now < this.treeRetryAt) return;

    const ranks: Record<string, number> = {};
    let anyNew = false;

    const tryTree = (key: string, skillName: string, ids: readonly number[], rankPatch: Record<string, number>) => {
      if (this.grantedTrees.has(key)) return;
      if (Number(skills[skillName] || 0) < FULL_TREE_SKILL_BONUS) return;
      const result = grantPerkIds(this.sp, actor, ids);
      if (result.added > 0 || result.skipped === ids.length) {
        this.grantedTrees.add(key);
        Object.assign(ranks, rankPatch);
        anyNew = true;
        this.log(
          `perk tree ${key}: added=${result.added} skipped=${result.skipped} missing=${result.missing}`,
        );
      } else if (result.missing > 0) {
        // Forms ainda não carregaram — tenta de novo em ~2s
        this.treeRetryAt = now + 60;
        this.log(`perk tree ${key}: forms missing=${result.missing}, retry`);
      }
    };

    tryTree("OneHanded", "OneHanded", ONE_HANDED_PERK_IDS, { Armsman: 5 });
    tryTree("Sneak", "Sneak", SNEAK_PERK_IDS, { Stealth: 5, Backstab: 1, AssassinsBlade: 1 });

    if (anyNew) syncPerkRanksToServer(this.sp, ranks);
  }

  reset(): void {
    this.applied = { ...EMPTY, skills: {} };
    this.pending = null;
    this.perkGrantPending = 0;
    this.localPerkGranted = 0;
    this.lastPerkError = "";
    this.lastApplySig = "";
    this.skillRefreshCounter = 0;
    this.grantedTrees.clear();
    this.treeRetryAt = 0;
  }
}
