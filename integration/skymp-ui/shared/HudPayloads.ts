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

export const GOLD_ITEM_ID = "Skyrim.esm:0000000F";

export type TradeSessionState =
  | "PENDING"
  | "NEGOTIATING"
  | "SETTLING"
  | "COMPLETED"
  | "CANCELLED"
  | "EXPIRED"
  | "FAILED";

export interface TradeParty {
  characterId: string;
  name: string;
}

export interface TradeOfferItem {
  itemId: string;
  quantity: number;
  baseId?: number | null;
  displayName?: string | null;
  stackable?: boolean | null;
  isGold?: boolean | null;
  weight?: number | null;
  baseValue?: number | null;
}

export interface TradeInventoryItem {
  itemId: string;
  baseId: number;
  displayName: string;
  quantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  tradable: boolean;
  stackable: boolean;
  isGold?: boolean;
  weight?: number | null;
  baseValue?: number | null;
}

export interface TradeSnapshot {
  sessionId: string;
  state: TradeSessionState;
  revision: number;
  characterAId: string;
  characterBId: string;
  expiresAt?: string | null;
  settlementId?: string | null;
  inventoryTransactionId?: string | null;
  cancelReason?: string | null;
  me?: TradeParty | null;
  otherPlayer?: TradeParty | null;
  myOffer: TradeOfferItem[];
  theirOffer: TradeOfferItem[];
  myConfirmed: boolean;
  theirConfirmed: boolean;
  myConfirmedRevision?: number | null;
  theirConfirmedRevision?: number | null;
  myInventory?: TradeInventoryItem[] | null;
  goldItemId?: string | null;
  staleRevision?: boolean | null;
}

export interface TradeErrorPayload {
  code: string;
  sessionId?: string | null;
}

export interface PlayerInteractPayload {
  targetActorId: number;
  targetCharacterId: string;
  name: string;
}

export interface PartyInviteView {
  inviteId: string;
  inviterCharacterId: string;
  inviterName: string;
  invitedCharacterId: string;
  expiresAt: string;
  status: string;
}

export interface PartyMemberView {
  characterId: string;
  displayName: string;
  role: string;
  online: boolean;
  joinedAt?: string;
}

export interface PartySnapshot {
  partyId?: string | null;
  leaderCharacterId?: string | null;
  status?: string | null;
  members: PartyMemberView[];
  pendingInvite?: PartyInviteView | null;
  viewerCharacterId: string;
}
