import { useEffect, useRef } from "react";
import { UiEventNames } from "../../../shared/UiEventNames";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LevelUpPanel } from "./components/LevelUpPanel";
import { NotificationStack } from "./components/NotificationStack";
import { PlayerHud } from "./components/PlayerHud";
import { PlayerInteractPanel } from "./components/PlayerInteractPanel";
import { PartyPanel } from "./components/PartyPanel";
import { TradePanel } from "./components/TradePanel";
import { useHudStore } from "./store/hudStore";
import { useInteractStore } from "./trade/interactStore";
import { usePartyStore } from "./party/partyStore";
import { useTradeStore } from "./trade/tradeStore";

function sendToClient(eventName: string, payload?: unknown): void {
  try {
    window.skyrimPlatform?.sendMessage("crows-ui", eventName, payload ?? null);
  } catch (err) {
    console.warn("[CROWS_UI] sendMessage failed", err);
  }
}

type UiHandlers = {
  applyInit: (payload: unknown) => unknown;
  applyIdentity: (payload: unknown) => unknown;
  applyVitals: (payload: unknown) => unknown;
  applyEconomy: (payload: unknown) => unknown;
  applyConnection: (payload: unknown) => unknown;
  applyProgression: (payload: unknown) => unknown;
  openAllocation: (payload: unknown) => unknown;
  closeAllocation: () => void;
  toggleAllocation: () => void;
  showNotification: (payload: unknown) => unknown;
  clearNotification: (id?: string | null) => void;
  setVisible: (visible: boolean) => void;
  applyTradeSnapshot: (payload: unknown) => unknown;
  applyTradeError: (payload: unknown) => unknown;
  openInteract: (payload: unknown) => boolean;
  closeInteract: () => void;
  applyPartySnapshot: (payload: unknown) => unknown;
  applyPartyError: (payload: unknown) => unknown;
};

function emitToStores(h: UiHandlers, eventName: string, payload?: unknown): void {
  switch (eventName) {
    case UiEventNames.HudInit:
      h.applyInit(payload);
      break;
    case UiEventNames.HudIdentityUpdate:
      h.applyIdentity(payload);
      break;
    case UiEventNames.HudVitalsUpdate:
      h.applyVitals(payload);
      break;
    case UiEventNames.HudEconomyUpdate:
      h.applyEconomy(payload);
      break;
    case UiEventNames.HudConnectionUpdate:
      h.applyConnection(payload);
      break;
    case UiEventNames.ProgressionUpdate:
      h.applyProgression(payload);
      break;
    case UiEventNames.ProgressionAllocationOpen:
      h.openAllocation(payload);
      sendToClient(UiEventNames.ProgressionRequest, { at: Date.now() });
      break;
    case UiEventNames.ProgressionAllocationClose:
      h.closeAllocation();
      break;
    case UiEventNames.ProgressionAllocationToggle:
      h.toggleAllocation();
      if (useHudStore.getState().allocationOpen) {
        sendToClient(UiEventNames.ProgressionRequest, { at: Date.now() });
      }
      break;
    case UiEventNames.NotificationShow:
      h.showNotification(payload);
      break;
    case UiEventNames.NotificationClear:
      h.clearNotification(
        typeof payload === "string"
          ? payload
          : payload && typeof payload === "object" && "id" in payload
            ? String((payload as { id: unknown }).id)
            : undefined,
      );
      break;
    case UiEventNames.TradeUpdate:
    case UiEventNames.TradeInvite:
      h.closeInteract();
      h.applyTradeSnapshot(payload);
      break;
    case UiEventNames.TradeError:
      h.applyTradeError(payload);
      break;
    case UiEventNames.PlayerInteractOpen:
      if (!h.openInteract(payload)) {
        console.warn("[CROWS_UI] interact payload rejected", payload);
      }
      break;
    case UiEventNames.PlayerInteractClose:
      h.closeInteract();
      break;
    case UiEventNames.PartyUpdate:
    case UiEventNames.PartyInvite:
      h.closeInteract();
      h.applyPartySnapshot(payload);
      break;
    case UiEventNames.PartyError:
      h.applyPartyError(payload);
      break;
    case UiEventNames.PartyToggle:
      usePartyStore.getState().toggleOpen();
      break;
    case UiEventNames.PartyClose:
      usePartyStore.getState().dismiss();
      break;
    case UiEventNames.UiShow:
      h.setVisible(true);
      console.log("[CROWS_UI] UI shown");
      break;
    case UiEventNames.UiHide:
      h.setVisible(false);
      console.log("[CROWS_UI] UI hidden");
      break;
    default:
      console.warn("[CROWS_UI] unknown inbound event", eventName);
  }
}

export function App() {
  const applyInit = useHudStore((s) => s.applyInit);
  const applyIdentity = useHudStore((s) => s.applyIdentity);
  const applyVitals = useHudStore((s) => s.applyVitals);
  const applyEconomy = useHudStore((s) => s.applyEconomy);
  const applyConnection = useHudStore((s) => s.applyConnection);
  const applyProgression = useHudStore((s) => s.applyProgression);
  const openAllocation = useHudStore((s) => s.openAllocation);
  const closeAllocation = useHudStore((s) => s.closeAllocation);
  const toggleAllocation = useHudStore((s) => s.toggleAllocation);
  const showNotification = useHudStore((s) => s.showNotification);
  const clearNotification = useHudStore((s) => s.clearNotification);
  const setVisible = useHudStore((s) => s.setVisible);
  const setFeatures = useHudStore((s) => s.setFeatures);
  const uiScale = useHudStore((s) => s.uiScale);
  const applyTradeSnapshot = useTradeStore((s) => s.applySnapshot);
  const applyTradeError = useTradeStore((s) => s.applyError);
  const openInteract = useInteractStore((s) => s.open);
  const closeInteract = useInteractStore((s) => s.close);
  const applyPartySnapshot = usePartyStore((s) => s.applySnapshot);
  const applyPartyError = usePartyStore((s) => s.applyError);

  const handlersRef = useRef<UiHandlers>({
    applyInit,
    applyIdentity,
    applyVitals,
    applyEconomy,
    applyConnection,
    applyProgression,
    openAllocation,
    closeAllocation,
    toggleAllocation,
    showNotification,
    clearNotification,
    setVisible,
    applyTradeSnapshot,
    applyTradeError,
    openInteract,
    closeInteract,
    applyPartySnapshot,
    applyPartyError,
  });
  handlersRef.current = {
    applyInit,
    applyIdentity,
    applyVitals,
    applyEconomy,
    applyConnection,
    applyProgression,
    openAllocation,
    closeAllocation,
    toggleAllocation,
    showNotification,
    clearNotification,
    setVisible,
    applyTradeSnapshot,
    applyTradeError,
    openInteract,
    closeInteract,
    applyPartySnapshot,
    applyPartyError,
  };

  useEffect(() => {
    if (window.__CROWS_UI_FEATURES__) {
      setFeatures(window.__CROWS_UI_FEATURES__);
    }
    const scale = window.__CROWS_UI_SCALE__;
    if (typeof scale === "number" && scale >= 0.75 && scale <= 1.5) {
      document.documentElement.style.setProperty("--ui-scale", String(scale));
    } else {
      document.documentElement.style.setProperty("--ui-scale", String(uiScale));
    }

    window.__crowsUi = {
      emit: (eventName: string, payload?: unknown) => {
        emitToStores(handlersRef.current, eventName, payload);
      },
      getState: () => useHudStore.getState(),
    };
    document.getElementById("crows-rp-root")?.setAttribute("data-crows-react", "1");

    console.log("[CROWS_UI] UI initialized");
    sendToClient(UiEventNames.UiReady, { at: Date.now() });
  }, [setFeatures, uiScale]);

  return (
    <>
      <PlayerHud />
      <NotificationStack />
      <ErrorBoundary>
        <LevelUpPanel />
      </ErrorBoundary>
      <ErrorBoundary>
        <PlayerInteractPanel />
      </ErrorBoundary>
      <ErrorBoundary>
        <TradePanel />
      </ErrorBoundary>
      <ErrorBoundary>
        <PartyPanel />
      </ErrorBoundary>
    </>
  );
}
