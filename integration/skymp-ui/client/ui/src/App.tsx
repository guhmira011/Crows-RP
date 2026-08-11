import { useEffect } from "react";
import { UiEventNames } from "../../../shared/UiEventNames";
import { PlayerHud } from "./components/PlayerHud";
import { NotificationStack } from "./components/NotificationStack";
import { useHudStore } from "./store/hudStore";

function sendToClient(eventName: string, payload?: unknown): void {
  try {
    window.skyrimPlatform?.sendMessage("crows-ui", eventName, payload ?? null);
  } catch (err) {
    console.warn("[CROWS_UI] sendMessage failed", err);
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
  const resetOnDisconnect = useHudStore((s) => s.resetOnDisconnect);
  const setFeatures = useHudStore((s) => s.setFeatures);
  const uiScale = useHudStore((s) => s.uiScale);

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
        switch (eventName) {
          case UiEventNames.HudInit:
            applyInit(payload);
            break;
          case UiEventNames.HudIdentityUpdate:
            applyIdentity(payload);
            break;
          case UiEventNames.HudVitalsUpdate:
            applyVitals(payload);
            break;
          case UiEventNames.HudEconomyUpdate:
            applyEconomy(payload);
            break;
          case UiEventNames.HudConnectionUpdate:
            applyConnection(payload);
            if (
              payload &&
              typeof payload === "object" &&
              (payload as { connectionStatus?: string }).connectionStatus === "offline"
            ) {
              /* status offline — HUD pode permanecer visível mostrando OFFLINE */
            }
            break;
          case UiEventNames.ProgressionUpdate:
            applyProgression(payload);
            break;
          case UiEventNames.ProgressionAllocationOpen:
            openAllocation(payload);
            sendToClient(UiEventNames.ProgressionRequest, { at: Date.now() });
            break;
          case UiEventNames.ProgressionAllocationClose:
            closeAllocation();
            break;
          case UiEventNames.ProgressionAllocationToggle:
            toggleAllocation();
            if (useHudStore.getState().allocationOpen) {
              sendToClient(UiEventNames.ProgressionRequest, { at: Date.now() });
            }
            break;
          case UiEventNames.NotificationShow:
            showNotification(payload);
            break;
          case UiEventNames.NotificationClear:
            clearNotification(
              typeof payload === "string"
                ? payload
                : payload && typeof payload === "object" && "id" in payload
                  ? String((payload as { id: unknown }).id)
                  : undefined,
            );
            break;
          case UiEventNames.UiShow:
            setVisible(true);
            console.log("[CROWS_UI] UI shown");
            break;
          case UiEventNames.UiHide:
            setVisible(false);
            console.log("[CROWS_UI] UI hidden");
            break;
          default:
            console.warn("[CROWS_UI] unknown inbound event", eventName);
        }
      },
      getState: () => useHudStore.getState(),
    };

    console.log("[CROWS_UI] UI initialized");
    sendToClient(UiEventNames.UiReady, { at: Date.now() });

    return () => {
      delete window.__crowsUi;
    };
  }, [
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
    resetOnDisconnect,
    setFeatures,
    uiScale,
  ]);

  return (
    <>
      <PlayerHud />
      <NotificationStack />
    </>
  );
}
