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
  setFocused?(focused: boolean): void;
  isFocused?(): boolean;
};

export type SkyrimPlatformMpClient = {
  send(jsonContent: string, reliable: boolean): void;
  isConnected(): boolean;
};

export type SkyrimPlatformPerk = {
  getFormID?(): number;
};

export type SkyrimPlatformIdle = {
  getFormID?(): number;
};

export type SkyrimPlatformActor = {
  getFormID?(): number;
  getDisplayName?(): string;
  getActorValue(name: string): number;
  getActorValueMax(name: string): number;
  getActorValuePercentage?(name: string): number;
  getBaseActorValue?(name: string): number;
  getCombatTarget?(): unknown;
  setActorValue?(name: string, value: number): void;
  modActorValue?(name: string, value: number): void;
  addPerk?(perk: SkyrimPlatformPerk): void;
  hasPerk?(perk: SkyrimPlatformPerk): boolean;
  /** Equivalente Papyrus Actor.PlayIdle(Idle). */
  playIdle?(idle: SkyrimPlatformIdle | unknown): boolean;
};

export type SkyrimPlatformApi = {
  browser: SkyrimPlatformBrowser;
  mpClientPlugin: SkyrimPlatformMpClient;
  on: (event: string, callback: (...args: unknown[]) => void) => void;
  once: (event: string, callback: (...args: unknown[]) => void) => void;
  printConsole?: (...args: unknown[]) => void;
  /** Grava em Documents/.../SKSE/<pluginName>.log (printConsole NÃO vai ao skyrim-platform.log). */
  writeLogs?: (pluginName: string, ...args: unknown[]) => void;
  /**
   * Lê o fonte de um plugin.
   * PRODUÇÃO (pacote de clientes): usar SÓ o default = Data/Platform/Plugins.
   * Nunca passar "PluginsDev" no cliente distribuído — a API lança se o arquivo não existe
   * e PluginsDev é só para hot-reload local de desenvolvimento.
   */
  getPluginSourceCode?: (pluginName: string, overrideFolder?: string) => string;
  addPerkPoints?: (count: number) => void;
  callNative?: (className: string, functionName: string, self: unknown, ...args: unknown[]) => unknown;
  storage?: Record<string, unknown>;
  Debug?: {
    sendAnimationEvent?(actor: unknown, eventName: string): void;
  };
  createText?: (xPos: number, yPos: number, text: string, color: number[], name?: string) => number;
  destroyText?: (textId: number) => void;
  setTextPos?: (textId: number, xPos: number, yPos: number) => void;
  setTextString?: (textId: number, text: string) => void;
  setTextColor?: (textId: number, color: number[]) => void;
  setTextSize?: (textId: number, size: number) => void;
  setTextOrigin?: (textId: number, origin: number[]) => void;
  setTextDepth?: (textId: number, depth: number) => void;
  setTextRefr?: (textId: number, refrFormId: number) => void;
  setTextRefrNode?: (textId: number, nodeName: string) => void;
  setTextRefrOffset?: (textId: number, offset: number[]) => void;
  setTextRefrScreenOffset?: (textId: number, offset: number[]) => void;
  getTextColor?: (textId: number) => number[];
  setTextsVisibility?: (visibility: "inheritBrowser" | "off" | "on") => void;
  Input?: {
    isKeyPressed(keyCode: number): boolean;
    getNumKeysPressed?(): number;
  };
  DxScanCode?: { L?: number; T?: number };
  Game?: {
    getPlayer(): SkyrimPlatformActor | null;
    getFormEx?(formId: number): unknown;
    getCurrentCrosshairRef?(): unknown;
    addPerkPoints?(count: number): void;
  };
  Ui?: {
    isMenuOpen?(menuName: string): boolean;
    closeMenu?(menuName: string): void;
  };
  Actor?: {
    from(form: unknown): SkyrimPlatformActor | null;
  };
  Idle?: {
    from(form: unknown): SkyrimPlatformIdle | null;
  };
  ObjectReference?: {
    from(form: unknown): {
      getFormID?(): number;
      getDisplayName?(): string;
      activate?(akActivator: unknown, abDefaultProcessingOnly?: boolean): boolean;
    } | null;
  };
  Perk?: {
    from(form: unknown): SkyrimPlatformPerk | null;
  };
};

/** DirectInput scan code — tecla L (DxScanCode.L). */
export const DX_SCAN_CODE_L = 38;
/** DirectInput scan code — tecla T (DxScanCode.T). */
export const DX_SCAN_CODE_T = 20;
/** DirectInput scan code — tecla E (DxScanCode.E). */
export const DX_SCAN_CODE_E = 18;
/** DirectInput scan code — tecla P (DxScanCode.P). */
export const DX_SCAN_CODE_P = 25;
/** DirectInput scan code — Enter / Return. */
export const DX_SCAN_CODE_RETURN = 28;
/** DirectInput scan code — Escape. */
export const DX_SCAN_CODE_ESCAPE = 1;

export type QueuedUiEvent = {
  eventName: string;
  payload: unknown;
  enqueuedAt: number;
};
