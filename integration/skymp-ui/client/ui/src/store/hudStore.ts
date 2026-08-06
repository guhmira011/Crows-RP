import { create } from "zustand";
import {
  DEFAULT_HUD_UI_STATE,
  type HudConnectionChanged,
  type HudEconomyChanged,
  type HudIdentityChanged,
  type HudUiState,
  type HudVitalsChanged,
  type PlayerHudState,
  type UiNotification,
} from "../../../../shared/HudPayloads";
import {
  clamp,
  validateHudConnection,
  validateHudEconomy,
  validateHudIdentity,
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
  applyInit: (state: unknown) => boolean;
  applyIdentity: (payload: unknown) => boolean;
  applyVitals: (payload: unknown) => boolean;
  applyEconomy: (payload: unknown) => boolean;
  applyConnection: (payload: unknown) => boolean;
  showNotification: (payload: unknown) => boolean;
  clearNotification: (id?: string | null) => void;
  setVisible: (visible: boolean) => void;
  resetOnDisconnect: () => void;
  setFeatures: (features: Partial<UiFeatureFlags>) => void;
};

function normalizeState(s: PlayerHudState): PlayerHudState {
  return {
    ...s,
    health: clamp(s.health, 0, s.maxHealth > 0 ? s.maxHealth : s.health),
    hunger: clamp(s.hunger, HUD_LIMITS.hungerMin, HUD_LIMITS.hungerMax),
    gold: clamp(s.gold, HUD_LIMITS.goldMin, HUD_LIMITS.goldMax),
    level: clamp(s.level, HUD_LIMITS.levelMin, HUD_LIMITS.levelMax),
  };
}

export const useHudStore = create<HudStore>((set, get) => ({
  ...DEFAULT_HUD_UI_STATE,
  features: { ...DEFAULT_UI_FEATURES },
  uiScale: 1,
  notifications: [],
  renderCount: 0,
  eventsReceived: 0,

  applyInit: (raw) => {
    const v = validatePlayerHudState(raw);
    if (!v.ok) {
      console.warn("[CROWS_HUD] hud:init rejected", v.error);
      return false;
    }
    const normalized = normalizeState(v.value);
    set((s) => ({
      ...normalized,
      isVisible: s.isVisible,
      features: s.features,
      uiScale: s.uiScale,
      notifications: s.notifications,
      eventsReceived: s.eventsReceived + 1,
    }));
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
    });
  },

  setFeatures: (features) =>
    set((s) => ({ features: { ...s.features, ...features } })),
}));
