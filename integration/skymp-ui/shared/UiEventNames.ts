/** Nomes canônicos do event bus / customPacket Crows UI. */
export const UiEventNames = {
  UiReady: "ui:ready",
  HudInit: "hud:init",
  HudIdentityUpdate: "hud:identity:update",
  HudVitalsUpdate: "hud:vitals:update",
  HudEconomyUpdate: "hud:economy:update",
  HudConnectionUpdate: "hud:connection:update",
  HudRequestState: "hud:requestState",
  HudPing: "hud:ping",
  HudPong: "hud:pong",
  NotificationShow: "notification:show",
  NotificationClear: "notification:clear",
  UiShow: "ui:show",
  UiHide: "ui:hide",
  ProgressionUpdate: "progression:update",
  ProgressionAllocationOpen: "progression:allocation:open",
  ProgressionAllocationClose: "progression:allocation:close",
  ProgressionAllocationToggle: "progression:allocation:toggle",
  ProgressionAllocateSkills: "progression:allocate:skills",
  ProgressionAllocateVital: "progression:allocate:vital",
  ProgressionApply: "progression:apply",
  ProgressionRequest: "progression:request",
  TradeUpdate: "trade:update",
  TradeInvite: "trade:invite",
  TradeError: "trade:error",
  TradeRequest: "trade:request",
  TradeAccept: "trade:accept",
  TradeDecline: "trade:decline",
  TradeAdd: "trade:add",
  TradeRemove: "trade:remove",
  TradeConfirm: "trade:confirm",
  TradeCancel: "trade:cancel",
  TradeGet: "trade:get",
  TradeUiClosed: "trade:ui:closed",
  TradeHotkey: "trade:hotkey",
  /** Server → client: tocar IdleGive após settlement. */
  TradePlayIdle: "trade:play-idle",
  PlayerInteractOpen: "player:interact",
  PlayerInteractClose: "player:interact:close",
  PartyUpdate: "party:update",
  PartyInvite: "party:invite",
  PartyError: "party:error",
  PartyRequest: "party:request",
  PartyAccept: "party:accept",
  PartyDecline: "party:decline",
  PartyLeave: "party:leave",
  PartyKick: "party:kick",
  PartyPromote: "party:promote",
  PartyDisband: "party:disband",
  PartyGet: "party:get",
  PartyToggle: "party:toggle",
  PartyClose: "party:close",
} as const;

export type UiEventName = (typeof UiEventNames)[keyof typeof UiEventNames];

export const ALL_UI_EVENT_NAMES: readonly UiEventName[] = Object.values(UiEventNames);

export function isUiEventName(value: unknown): value is UiEventName {
  return typeof value === "string" && (ALL_UI_EVENT_NAMES as readonly string[]).includes(value);
}

/** Prefixo browserMessage: [ "crows-ui", eventName, payload ] */
export const CROWS_UI_BRIDGE_CHANNEL = "crows-ui";

/** Feature flags padrão */
export const DEFAULT_UI_FEATURES = {
  hud: true,
  notifications: true,
  hunger: false,
  profession: true,
  faction: true,
  currency: true,
  /** Ping RTT via HudService (hud:ping/hud:pong). */
  latency: true,
  /** Painel de alocação pós-level-up. */
  progression: true,
  /** Janela de troca entre jogadores. */
  trade: true,
  /** Painel social de grupo. */
  party: true,
} as const;

export type UiFeatureFlags = {
  [K in keyof typeof DEFAULT_UI_FEATURES]: boolean;
};
