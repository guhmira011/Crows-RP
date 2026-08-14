import { useEffect, useRef } from "react";
import { UiEventNames } from "../../../../shared/UiEventNames";
import {
  CrowsButton,
  CrowsDivider,
  CrowsHeader,
  CrowsScreen,
  CrowsTitle,
  CrowsWindow,
} from "../design-system/components";
import { useInteractStore } from "../trade/interactStore";

function sendToClient(eventName: string, payload?: unknown): void {
  try {
    window.skyrimPlatform?.sendMessage("crows-ui", eventName, payload ?? null);
  } catch (err) {
    console.warn("[CROWS_UI] interact sendMessage failed", err);
  }
}

export function PlayerInteractPanel() {
  const target = useInteractStore((s) => s.target);
  const close = useInteractStore((s) => s.close);
  const startTrade = useInteractStore((s) => s.startTrade);
  const startParty = useInteractStore((s) => s.startParty);
  const armed = useRef(false);

  useEffect(() => {
    if (!target) return;
    armed.current = false;
    const arm = window.setTimeout(() => {
      armed.current = true;
    }, 450);
    return () => window.clearTimeout(arm);
  }, [target]);

  if (!target) return null;

  const onClose = () => {
    if (!armed.current) return;
    close();
    sendToClient(UiEventNames.PlayerInteractClose, { at: Date.now() });
  };

  const onTrade = () => {
    if (!armed.current) return;
    startTrade();
    sendToClient(UiEventNames.PlayerInteractClose, { at: Date.now() });
  };

  const onParty = () => {
    if (!armed.current) return;
    startParty();
    sendToClient(UiEventNames.PlayerInteractClose, { at: Date.now() });
  };

  return (
    <CrowsScreen testId="player-interact" label="Interagir" zIndex={140}>
      <CrowsWindow variant="compact">
        <div data-crows-interact="react">
          <CrowsHeader>
            <p className="crows-eyebrow">Interagir</p>
            <CrowsTitle size="lg">{target.name}</CrowsTitle>
            <CrowsDivider />
          </CrowsHeader>
          <p className="crows-interact__hint">Clique na ação · Esc para fechar</p>
          <div className="crows-interact__actions">
            <CrowsButton variant="primary" onClick={onTrade}>
              Trocar
            </CrowsButton>
            <CrowsButton onClick={onParty}>Convidar para grupo</CrowsButton>
            <CrowsButton onClick={onClose}>Fechar</CrowsButton>
          </div>
        </div>
      </CrowsWindow>
    </CrowsScreen>
  );
}
