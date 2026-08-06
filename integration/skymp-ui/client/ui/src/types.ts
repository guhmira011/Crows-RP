import type {
  ConnectionStatus,
  HudUiState,
  PlayerHudState,
  UiNotification,
} from "../../../shared/HudPayloads";
import type { UiFeatureFlags } from "../../../shared/UiEventNames";

export type {
  ConnectionStatus,
  HudUiState,
  PlayerHudState,
  UiFeatureFlags,
  UiNotification,
};

declare global {
  interface Window {
    __crowsUi?: {
      emit: (eventName: string, payload?: unknown) => void;
      getState?: () => unknown;
    };
    skyrimPlatform?: {
      sendMessage: (...args: unknown[]) => void;
    };
    __CROWS_UI_FEATURES__?: Partial<UiFeatureFlags>;
    __CROWS_UI_SCALE__?: number;
  }
}

export {};
