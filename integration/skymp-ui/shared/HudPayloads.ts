export type ConnectionStatus = "connecting" | "online" | "degraded" | "offline";

export interface PlayerHudState {
  characterId: string;
  characterName: string;
  level: number;
  profession: string | null;
  faction: string | null;
  gold: number;
  health: number;
  maxHealth: number;
  hunger: number;
  latencyMs: number | null;
  connectionStatus: ConnectionStatus;
  /** Crows XP (autoritativo). */
  xp: number;
  xpIntoLevel: number;
  xpRequiredForNext: number | null;
}

export interface HudIdentityChanged {
  characterName?: string;
  level?: number;
  profession?: string | null;
  faction?: string | null;
}

export interface HudProgressionChanged {
  xp?: number;
  xpIntoLevel?: number;
  xpRequiredForNext?: number | null;
  allocation?: ProgressionAllocationState;
}

export interface ProgressionAllocationState {
  unspentSkillPoints: number;
  unspentPerkPoints: number;
  unspentVitalChoices: number;
  healthBonus: number;
  magickaBonus: number;
  staminaBonus: number;
  skills: Record<string, number>;
  perkPointsApplied: number;
}

export interface HudVitalsChanged {
  health?: number;
  maxHealth?: number;
  hunger?: number;
}

export interface HudEconomyChanged {
  gold?: number;
}

export interface HudConnectionChanged {
  latencyMs?: number | null;
  connectionStatus?: ConnectionStatus;
}

export type NotificationType = "info" | "success" | "warning" | "error" | "system";

export interface UiNotification {
  id: string;
  type: NotificationType;
  title?: string;
  message: string;
  durationMs?: number;
  createdAt: number;
  /** Se true, permanece até clear explícito */
  sticky?: boolean;
}

export interface HudPingPayload {
  nonce: string;
  clientSentAt: number;
}

export interface HudPongPayload {
  nonce: string;
}

/** Estado estendido só na UI (não vem do servidor). */
export interface HudUiState extends PlayerHudState {
  isVisible: boolean;
}

export const DEFAULT_HUD_UI_STATE: HudUiState = {
  characterId: "",
  characterName: "Carregando...",
  level: 1,
  profession: null,
  faction: null,
  gold: 0,
  health: 100,
  maxHealth: 100,
  hunger: 100,
  latencyMs: null,
  connectionStatus: "connecting",
  xp: 0,
  xpIntoLevel: 0,
  xpRequiredForNext: null,
  isVisible: true,
};

/** Limites de validação */
export const HUD_LIMITS = {
  characterNameMin: 1,
  characterNameMax: 64,
  levelMin: 1,
  levelMax: 999,
  goldMin: 0,
  goldMax: 2_000_000_000,
  hungerMin: 0,
  hungerMax: 100,
  latencyMin: 0,
  latencyMax: 60_000,
  professionMax: 64,
  factionMax: 64,
  notificationTitleMax: 80,
  notificationMessageMax: 300,
  notificationDurationMin: 1_000,
  notificationDurationMax: 30_000,
  notificationDefaultDurationMs: 5_000,
  notificationMaxVisible: 5,
} as const;
