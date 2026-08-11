import {
  HUD_LIMITS,
  type ConnectionStatus,
  type HudConnectionChanged,
  type HudEconomyChanged,
  type HudIdentityChanged,
  type HudPingPayload,
  type HudPongPayload,
  type HudProgressionChanged,
  type HudVitalsChanged,
  type PlayerHudState,
  type ProgressionAllocationState,
  type UiNotification,
} from "./HudPayloads";
import { isUiEventName, type UiEventName } from "./UiEventNames";

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

const CONNECTION_STATUSES: readonly ConnectionStatus[] = [
  "connecting",
  "online",
  "degraded",
  "offline",
];

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function isInt(v: unknown): v is number {
  return isFiniteNumber(v) && Number.isInteger(v);
}

function optionalString(
  v: unknown,
  max: number,
  field: string,
): ValidationResult<string | null | undefined> {
  if (v === undefined) return { ok: true, value: undefined };
  if (v === null) return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false, error: `${field}_not_string` };
  if (v.length > max) return { ok: false, error: `${field}_too_long` };
  return { ok: true, value: v };
}

export function validateEventName(name: unknown): ValidationResult<UiEventName> {
  if (!isUiEventName(name)) return { ok: false, error: "unknown_event" };
  return { ok: true, value: name };
}

export function validatePlayerHudState(raw: unknown): ValidationResult<PlayerHudState> {
  if (!raw || typeof raw !== "object") return { ok: false, error: "hud_not_object" };
  const o = raw as Record<string, unknown>;

  if (typeof o.characterId !== "string") return { ok: false, error: "characterId_invalid" };

  if (typeof o.characterName !== "string") return { ok: false, error: "characterName_invalid" };
  if (
    o.characterName.length < HUD_LIMITS.characterNameMin ||
    o.characterName.length > HUD_LIMITS.characterNameMax
  ) {
    return { ok: false, error: "characterName_length" };
  }

  if (!isInt(o.level) || o.level < HUD_LIMITS.levelMin || o.level > HUD_LIMITS.levelMax) {
    return { ok: false, error: "level_invalid" };
  }

  const profession = optionalString(o.profession, HUD_LIMITS.professionMax, "profession");
  if (!profession.ok) return profession;
  const faction = optionalString(o.faction, HUD_LIMITS.factionMax, "faction");
  if (!faction.ok) return faction;

  if (!isInt(o.gold) || o.gold < HUD_LIMITS.goldMin || o.gold > HUD_LIMITS.goldMax) {
    return { ok: false, error: "gold_invalid" };
  }

  if (!isFiniteNumber(o.health) || o.health < 0) return { ok: false, error: "health_invalid" };
  if (!isFiniteNumber(o.maxHealth) || o.maxHealth <= 0) {
    return { ok: false, error: "maxHealth_invalid" };
  }

  if (
    !isFiniteNumber(o.hunger) ||
    o.hunger < HUD_LIMITS.hungerMin ||
    o.hunger > HUD_LIMITS.hungerMax
  ) {
    return { ok: false, error: "hunger_invalid" };
  }

  if (o.latencyMs !== null && o.latencyMs !== undefined) {
    if (
      !isInt(o.latencyMs) ||
      o.latencyMs < HUD_LIMITS.latencyMin ||
      o.latencyMs > HUD_LIMITS.latencyMax
    ) {
      return { ok: false, error: "latencyMs_invalid" };
    }
  }

  if (typeof o.connectionStatus !== "string" || !CONNECTION_STATUSES.includes(o.connectionStatus as ConnectionStatus)) {
    return { ok: false, error: "connectionStatus_invalid" };
  }

  let xp = 0;
  if (o.xp !== undefined) {
    if (!isInt(o.xp) || o.xp < 0) return { ok: false, error: "xp_invalid" };
    xp = o.xp;
  }
  let xpIntoLevel = 0;
  if (o.xpIntoLevel !== undefined) {
    if (!isInt(o.xpIntoLevel) || o.xpIntoLevel < 0) return { ok: false, error: "xpIntoLevel_invalid" };
    xpIntoLevel = o.xpIntoLevel;
  }
  let xpRequiredForNext: number | null = null;
  if (o.xpRequiredForNext !== undefined && o.xpRequiredForNext !== null) {
    if (!isInt(o.xpRequiredForNext) || o.xpRequiredForNext < 0) {
      return { ok: false, error: "xpRequiredForNext_invalid" };
    }
    xpRequiredForNext = o.xpRequiredForNext;
  }

  return {
    ok: true,
    value: {
      characterId: o.characterId,
      characterName: o.characterName,
      level: o.level,
      profession: (profession.value ?? null) as string | null,
      faction: (faction.value ?? null) as string | null,
      gold: o.gold,
      health: o.health,
      maxHealth: o.maxHealth,
      hunger: o.hunger,
      latencyMs: (o.latencyMs ?? null) as number | null,
      connectionStatus: o.connectionStatus as ConnectionStatus,
      xp,
      xpIntoLevel,
      xpRequiredForNext,
    },
  };
}

export function validateHudIdentity(raw: unknown): ValidationResult<HudIdentityChanged> {
  if (!raw || typeof raw !== "object") return { ok: false, error: "identity_not_object" };
  const o = raw as Record<string, unknown>;
  const out: HudIdentityChanged = {};

  if (o.characterName !== undefined) {
    if (typeof o.characterName !== "string") return { ok: false, error: "characterName_invalid" };
    if (
      o.characterName.length < HUD_LIMITS.characterNameMin ||
      o.characterName.length > HUD_LIMITS.characterNameMax
    ) {
      return { ok: false, error: "characterName_length" };
    }
    out.characterName = o.characterName;
  }
  if (o.level !== undefined) {
    if (!isInt(o.level) || o.level < HUD_LIMITS.levelMin || o.level > HUD_LIMITS.levelMax) {
      return { ok: false, error: "level_invalid" };
    }
    out.level = o.level;
  }
  if (o.profession !== undefined) {
    const p = optionalString(o.profession, HUD_LIMITS.professionMax, "profession");
    if (!p.ok) return p;
    out.profession = p.value as string | null;
  }
  if (o.faction !== undefined) {
    const f = optionalString(o.faction, HUD_LIMITS.factionMax, "faction");
    if (!f.ok) return f;
    out.faction = f.value as string | null;
  }
  return { ok: true, value: out };
}

export function validateHudVitals(raw: unknown): ValidationResult<HudVitalsChanged> {
  if (!raw || typeof raw !== "object") return { ok: false, error: "vitals_not_object" };
  const o = raw as Record<string, unknown>;
  const out: HudVitalsChanged = {};
  if (o.health !== undefined) {
    if (!isFiniteNumber(o.health) || o.health < 0) return { ok: false, error: "health_invalid" };
    out.health = o.health;
  }
  if (o.maxHealth !== undefined) {
    if (!isFiniteNumber(o.maxHealth) || o.maxHealth <= 0) {
      return { ok: false, error: "maxHealth_invalid" };
    }
    out.maxHealth = o.maxHealth;
  }
  if (o.hunger !== undefined) {
    if (
      !isFiniteNumber(o.hunger) ||
      o.hunger < HUD_LIMITS.hungerMin ||
      o.hunger > HUD_LIMITS.hungerMax
    ) {
      return { ok: false, error: "hunger_invalid" };
    }
    out.hunger = o.hunger;
  }
  return { ok: true, value: out };
}

export function validateHudEconomy(raw: unknown): ValidationResult<HudEconomyChanged> {
  if (!raw || typeof raw !== "object") return { ok: false, error: "economy_not_object" };
  const o = raw as Record<string, unknown>;
  if (o.gold === undefined) return { ok: true, value: {} };
  if (!isInt(o.gold) || o.gold < HUD_LIMITS.goldMin || o.gold > HUD_LIMITS.goldMax) {
    return { ok: false, error: "gold_invalid" };
  }
  return { ok: true, value: { gold: o.gold } };
}

export function validateHudConnection(raw: unknown): ValidationResult<HudConnectionChanged> {
  if (!raw || typeof raw !== "object") return { ok: false, error: "connection_not_object" };
  const o = raw as Record<string, unknown>;
  const out: HudConnectionChanged = {};
  if (o.latencyMs !== undefined) {
    if (o.latencyMs === null) {
      out.latencyMs = null;
    } else if (
      !isInt(o.latencyMs) ||
      o.latencyMs < HUD_LIMITS.latencyMin ||
      o.latencyMs > HUD_LIMITS.latencyMax
    ) {
      return { ok: false, error: "latencyMs_invalid" };
    } else {
      out.latencyMs = o.latencyMs;
    }
  }
  if (o.connectionStatus !== undefined) {
    if (
      typeof o.connectionStatus !== "string" ||
      !CONNECTION_STATUSES.includes(o.connectionStatus as ConnectionStatus)
    ) {
      return { ok: false, error: "connectionStatus_invalid" };
    }
    out.connectionStatus = o.connectionStatus as ConnectionStatus;
  }
  return { ok: true, value: out };
}

export function validateHudProgression(raw: unknown): ValidationResult<HudProgressionChanged> {
  if (!raw || typeof raw !== "object") return { ok: false, error: "progression_not_object" };
  const o = raw as Record<string, unknown>;
  const out: HudProgressionChanged = {};
  if (o.xp !== undefined) {
    if (!isInt(o.xp) || o.xp < 0) return { ok: false, error: "xp_invalid" };
    out.xp = o.xp;
  }
  if (o.xpIntoLevel !== undefined) {
    if (!isInt(o.xpIntoLevel) || o.xpIntoLevel < 0) return { ok: false, error: "xpIntoLevel_invalid" };
    out.xpIntoLevel = o.xpIntoLevel;
  }
  if (o.xpRequiredForNext !== undefined) {
    if (o.xpRequiredForNext === null) {
      out.xpRequiredForNext = null;
    } else if (!isInt(o.xpRequiredForNext) || o.xpRequiredForNext < 0) {
      return { ok: false, error: "xpRequiredForNext_invalid" };
    } else {
      out.xpRequiredForNext = o.xpRequiredForNext;
    }
  }
  if (o.allocation !== undefined) {
    if (!o.allocation || typeof o.allocation !== "object") {
      return { ok: false, error: "allocation_invalid" };
    }
    const a = o.allocation as Record<string, unknown>;
    const skills =
      a.skills && typeof a.skills === "object" ? (a.skills as Record<string, number>) : {};
    const n = (...vals: unknown[]) => {
      for (const v of vals) {
        if (v === undefined || v === null || v === "") continue;
        const x = Number(v);
        if (Number.isFinite(x)) return x;
      }
      return 0;
    };
    const allocation: ProgressionAllocationState = {
      unspentSkillPoints: n(a.unspentSkillPoints, a.unspent_skill_points),
      unspentPerkPoints: n(a.unspentPerkPoints, a.unspent_perk_points),
      unspentVitalChoices: n(a.unspentVitalChoices, a.unspent_vital_choices),
      healthBonus: n(a.healthBonus, a.health_bonus),
      magickaBonus: n(a.magickaBonus, a.magicka_bonus),
      staminaBonus: n(a.staminaBonus, a.stamina_bonus),
      skills,
      perkPointsApplied: n(a.perkPointsApplied, a.perk_points_applied),
    };
    out.allocation = allocation;
  }
  return { ok: true, value: out };
}

export function validateNotification(raw: unknown): ValidationResult<UiNotification> {
  if (!raw || typeof raw !== "object") return { ok: false, error: "notification_not_object" };
  const o = raw as Record<string, unknown>;
  const types = ["info", "success", "warning", "error", "system"];
  if (typeof o.id !== "string" || !o.id) return { ok: false, error: "id_invalid" };
  if (typeof o.type !== "string" || !types.includes(o.type)) {
    return { ok: false, error: "type_invalid" };
  }
  if (typeof o.message !== "string" || !o.message || o.message.length > HUD_LIMITS.notificationMessageMax) {
    return { ok: false, error: "message_invalid" };
  }
  if (o.title !== undefined) {
    if (typeof o.title !== "string" || o.title.length > HUD_LIMITS.notificationTitleMax) {
      return { ok: false, error: "title_invalid" };
    }
  }
  if (o.durationMs !== undefined) {
    if (
      !isInt(o.durationMs) ||
      o.durationMs < HUD_LIMITS.notificationDurationMin ||
      o.durationMs > HUD_LIMITS.notificationDurationMax
    ) {
      return { ok: false, error: "duration_invalid" };
    }
  }
  if (!isFiniteNumber(o.createdAt)) return { ok: false, error: "createdAt_invalid" };

  return {
    ok: true,
    value: {
      id: o.id,
      type: o.type as UiNotification["type"],
      title: o.title as string | undefined,
      message: o.message,
      durationMs: o.durationMs as number | undefined,
      createdAt: o.createdAt as number,
      sticky: Boolean(o.sticky),
    },
  };
}

export function validatePing(raw: unknown): ValidationResult<HudPingPayload> {
  if (!raw || typeof raw !== "object") return { ok: false, error: "ping_not_object" };
  const o = raw as Record<string, unknown>;
  if (typeof o.nonce !== "string" || !o.nonce || o.nonce.length > 64) {
    return { ok: false, error: "nonce_invalid" };
  }
  if (!isFiniteNumber(o.clientSentAt)) return { ok: false, error: "clientSentAt_invalid" };
  return { ok: true, value: { nonce: o.nonce, clientSentAt: o.clientSentAt } };
}

export function validatePong(raw: unknown): ValidationResult<HudPongPayload> {
  if (!raw || typeof raw !== "object") return { ok: false, error: "pong_not_object" };
  const o = raw as Record<string, unknown>;
  if (typeof o.nonce !== "string" || !o.nonce || o.nonce.length > 64) {
    return { ok: false, error: "nonce_invalid" };
  }
  return { ok: true, value: { nonce: o.nonce } };
}

export function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

export function healthPercent(health: number, maxHealth: number): number {
  if (!Number.isFinite(health) || !Number.isFinite(maxHealth) || maxHealth <= 0) return 0;
  return clamp((health / maxHealth) * 100, 0, 100);
}

export function stripHtml(text: string): string {
  return text.replace(/[<>&"'`]/g, (ch) => {
    switch (ch) {
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case "&":
        return "&amp;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return "&#96;";
    }
  });
}
