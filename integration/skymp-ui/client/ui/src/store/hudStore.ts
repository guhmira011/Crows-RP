import { create } from "zustand";
import {
  DEFAULT_HUD_UI_STATE,
  type HudConnectionChanged,
  type HudEconomyChanged,
  type HudIdentityChanged,
  type HudUiState,
  type HudVitalsChanged,
  type PlayerHudState,
  type ProgressionAllocationState,
  type UiNotification,
} from "../../../../shared/HudPayloads";
import {
  clamp,
  validateHudConnection,
  validateHudEconomy,
  validateHudIdentity,
  validateHudProgression,
  validateHudVitals,
  validateNotification,
  validatePlayerHudState,
} from "../../../../shared/schemas";
import { DEFAULT_UI_FEATURES, type UiFeatureFlags } from "../../../../shared/UiEventNames";
import { HUD_LIMITS } from "../../../../shared/HudPayloads";

type HudStore = HudUiState & {
  features: UiFeatureFlags;
  uiScale: number;
  notifications: UiNotification[];
  renderCount: number;
  eventsReceived: number;
  allocationOpen: boolean;
  allocation: ProgressionAllocationState | null;
  applyInit: (state: unknown) => boolean;
  applyIdentity: (payload: unknown) => boolean;
  applyVitals: (payload: unknown) => boolean;
  applyEconomy: (payload: unknown) => boolean;
  applyConnection: (payload: unknown) => boolean;
  applyProgression: (payload: unknown) => boolean;
  openAllocation: (payload: unknown) => boolean;
  closeAllocation: () => void;
  toggleAllocation: () => void;
  showNotification: (payload: unknown) => boolean;
  clearNotification: (id?: string | null) => void;
  setVisible: (visible: boolean) => void;
  resetOnDisconnect: () => void;
  setFeatures: (features: Partial<UiFeatureFlags>) => void;
};

const EMPTY_ALLOC: ProgressionAllocationState = {
  unspentSkillPoints: 0,
  unspentPerkPoints: 0,
  unspentVitalChoices: 0,
  healthBonus: 0,
  magickaBonus: 0,
  staminaBonus: 0,
  skills: {},
  perkPointsApplied: 0,
};

function normalizeState(s: PlayerHudState): PlayerHudState {
  return {
    ...s,
    health: clamp(s.health, 0, s.maxHealth > 0 ? s.maxHealth : s.health),
    hunger: clamp(s.hunger, HUD_LIMITS.hungerMin, HUD_LIMITS.hungerMax),
    gold: clamp(s.gold, HUD_LIMITS.goldMin, HUD_LIMITS.goldMax),
    level: clamp(s.level, HUD_LIMITS.levelMin, HUD_LIMITS.levelMax),
    xp: s.xp ?? 0,
    xpIntoLevel: s.xpIntoLevel ?? 0,
    xpRequiredForNext: s.xpRequiredForNext ?? null,
  };
}

export const useHudStore = create<HudStore>((set, get) => ({
  ...DEFAULT_HUD_UI_STATE,
  features: { ...DEFAULT_UI_FEATURES },
  uiScale: 1,
  notifications: [],
  renderCount: 0,
  eventsReceived: 0,
  allocationOpen: false,
  allocation: null,

  applyInit: (raw) => {
    const v = validatePlayerHudState(raw);
    if (!v.ok) {
      console.warn("[CROWS_HUD] hud:init rejected", v.error);
      return false;
    }
    const normalized = normalizeState(v.value);
    set((s) => {
      const placeholder = !normalized.characterId;
      if (placeholder && s.characterName && s.characterName !== "Carregando...") {
        return { ...s, eventsReceived: s.eventsReceived + 1 };
      }
      return {
        ...normalized,
        isVisible: s.isVisible,
        features: s.features,
        uiScale: s.uiScale,
        notifications: s.notifications,
        allocationOpen: s.allocationOpen,
        allocation: s.allocation,
        latencyMs: normalized.latencyMs ?? s.latencyMs,
        connectionStatus: placeholder ? s.connectionStatus : normalized.connectionStatus,
        eventsReceived: s.eventsReceived + 1,
      };
    });
    return true;
  },

  applyIdentity: (raw) => {
    const v = validateHudIdentity(raw);
    if (!v.ok) {
      console.warn("[CROWS_HUD] identity rejected", v.error);
      return false;
    }
    const p = v.value as HudIdentityChanged;
    set((s) => ({
      characterName: p.characterName ?? s.characterName,
      level: p.level ?? s.level,
      profession: p.profession !== undefined ? p.profession : s.profession,
      faction: p.faction !== undefined ? p.faction : s.faction,
      eventsReceived: s.eventsReceived + 1,
    }));
    return true;
  },

  applyVitals: (raw) => {
    const v = validateHudVitals(raw);
    if (!v.ok) {
      console.warn("[CROWS_HUD] vitals rejected", v.error);
      return false;
    }
    const p = v.value as HudVitalsChanged;
    set((s) => {
      const maxHealth = p.maxHealth ?? s.maxHealth;
      const health = p.health !== undefined ? clamp(p.health, 0, maxHealth) : s.health;
      return {
        health,
        maxHealth,
        hunger: p.hunger !== undefined ? clamp(p.hunger, 0, 100) : s.hunger,
        eventsReceived: s.eventsReceived + 1,
      };
    });
    return true;
  },

  applyEconomy: (raw) => {
    const v = validateHudEconomy(raw);
    if (!v.ok) {
      console.warn("[CROWS_HUD] economy rejected", v.error);
      return false;
    }
    const p = v.value as HudEconomyChanged;
    if (p.gold === undefined) return true;
    set((s) => ({ gold: p.gold!, eventsReceived: s.eventsReceived + 1 }));
    return true;
  },

  applyConnection: (raw) => {
    const v = validateHudConnection(raw);
    if (!v.ok) {
      console.warn("[CROWS_HUD] connection rejected", v.error);
      return false;
    }
    const p = v.value as HudConnectionChanged;
    set((s) => ({
      latencyMs: p.latencyMs !== undefined ? p.latencyMs : s.latencyMs,
      connectionStatus: p.connectionStatus ?? s.connectionStatus,
      eventsReceived: s.eventsReceived + 1,
    }));
    return true;
  },

  applyProgression: (raw) => {
    const v = validateHudProgression(raw);
    if (!v.ok) {
      // Aceita payload flat do attach-progression (level/xp/allocation)
      if (!raw || typeof raw !== "object") {
        console.warn("[CROWS_HUD] progression rejected", v.error);
        return false;
      }
      const o = raw as Record<string, unknown>;
      const alloc = (o.allocation as ProgressionAllocationState) || null;
      set((s) => ({
        level: typeof o.level === "number" ? o.level : s.level,
        xp: typeof o.xp === "number" ? o.xp : s.xp,
        xpIntoLevel: typeof o.xpIntoLevel === "number" ? o.xpIntoLevel : s.xpIntoLevel,
        xpRequiredForNext:
          o.xpRequiredForNext === null
            ? null
            : typeof o.xpRequiredForNext === "number"
              ? o.xpRequiredForNext
              : s.xpRequiredForNext,
        allocation: alloc || s.allocation,
        allocationOpen:
          alloc && (alloc.unspentSkillPoints > 0 || alloc.unspentVitalChoices > 0)
            ? true
            : alloc && alloc.unspentSkillPoints === 0 && alloc.unspentVitalChoices === 0
              ? false
              : s.allocationOpen,
        eventsReceived: s.eventsReceived + 1,
      }));
      return true;
    }
    const p = v.value;
    set((s) => {
      const alloc = p.allocation ?? s.allocation;
      const needs =
        alloc != null && (alloc.unspentSkillPoints > 0 || alloc.unspentVitalChoices > 0);
      return {
        xp: p.xp ?? s.xp,
        xpIntoLevel: p.xpIntoLevel ?? s.xpIntoLevel,
        xpRequiredForNext:
          p.xpRequiredForNext !== undefined ? p.xpRequiredForNext : s.xpRequiredForNext,
        allocation: alloc,
        allocationOpen: needs ? true : alloc && !needs ? false : s.allocationOpen,
        eventsReceived: s.eventsReceived + 1,
      };
    });
    return true;
  },

  openAllocation: (raw) => {
    if (raw != null) get().applyProgression(raw);
    set((s) => ({
      allocationOpen: true,
      allocation: s.allocation ?? EMPTY_ALLOC,
    }));
    return true;
  },

  closeAllocation: () => set({ allocationOpen: false }),

  toggleAllocation: () => {
    const s = get();
    if (s.allocationOpen) {
      set({ allocationOpen: false });
      return;
    }
    set({
      allocationOpen: true,
      allocation: s.allocation ?? EMPTY_ALLOC,
    });
  },

  showNotification: (raw) => {
    const v = validateNotification(raw);
    if (!v.ok) {
      console.warn("[CROWS_NOTIFICATION] rejected", v.error);
      return false;
    }
    const n = v.value;
    set((s) => {
      const withoutDup = s.notifications.filter(
        (x) => !(x.type === n.type && x.message === n.message && n.createdAt - x.createdAt < 2000),
      );
      const next = [...withoutDup, n];
      return {
        notifications: next.slice(-HUD_LIMITS.notificationMaxVisible),
        eventsReceived: s.eventsReceived + 1,
      };
    });
    return true;
  },

  clearNotification: (id) => {
    set((s) => ({
      notifications: id ? s.notifications.filter((n) => n.id !== id) : [],
    }));
  },

  setVisible: (visible) => set({ isVisible: visible }),

  resetOnDisconnect: () => {
    set({
      ...DEFAULT_HUD_UI_STATE,
      connectionStatus: "offline",
      isVisible: false,
      features: get().features,
      uiScale: get().uiScale,
      notifications: [],
      allocationOpen: false,
      allocation: null,
    });
  },

  setFeatures: (features) =>
    set((s) => ({ features: { ...s.features, ...features } })),
}));

export { EMPTY_ALLOC };
