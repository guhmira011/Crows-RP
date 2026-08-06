import type {
  ConnectionStatus,
  HudConnectionChanged,
  HudEconomyChanged,
  HudIdentityChanged,
  HudUiState,
  HudVitalsChanged,
  PlayerHudState,
  UiNotification,
} from "../../shared/HudPayloads";
import type { UiFeatureFlags } from "../../shared/UiEventNames";

export type {
  ConnectionStatus,
  HudConnectionChanged,
  HudEconomyChanged,
  HudIdentityChanged,
  HudUiState,
  HudVitalsChanged,
  PlayerHudState,
  UiFeatureFlags,
  UiNotification,
};

/** Superfície mínima do Skyrim Platform usada pelo plugin (APIs reais). */
export type SkyrimPlatformBrowser = {
  executeJavaScript(src: string): void;
  setVisible(visible: boolean): void;
  isVisible(): boolean;
};

export type SkyrimPlatformMpClient = {
  send(jsonContent: string, reliable: boolean): void;
  isConnected(): boolean;
};

export type SkyrimPlatformActor = {
  getActorValue(name: string): number;
  getActorValueMax(name: string): number;
};

export type SkyrimPlatformApi = {
  browser: SkyrimPlatformBrowser;
  mpClientPlugin: SkyrimPlatformMpClient;
  on: (event: string, callback: (...args: unknown[]) => void) => void;
  once: (event: string, callback: (...args: unknown[]) => void) => void;
  printConsole?: (...args: unknown[]) => void;
  Game?: {
    getPlayer(): SkyrimPlatformActor | null;
  };
};

export type QueuedUiEvent = {
  eventName: string;
  payload: unknown;
  enqueuedAt: number;
};
