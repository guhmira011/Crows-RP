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
} as const;

export type UiFeatureFlags = {
  [K in keyof typeof DEFAULT_UI_FEATURES]: boolean;
};
