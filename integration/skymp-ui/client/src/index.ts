import { isRemotePlayerFormId, toUnsignedFormId } from "../../shared/formIds";
import { UiEventNames, DEFAULT_UI_FEATURES, CROWS_UI_BRIDGE_CHANNEL, type UiFeatureFlags } from "../../shared/UiEventNames";
import { LOG_PREFIX } from "./constants";
import { HudController } from "./HudController";
import { NetworkUiBridge } from "./NetworkUiBridge";
import { NotificationController } from "./NotificationController";
import { ProgressionApplicator } from "./ProgressionApplicator";
import { PingService } from "./PingService";
import { DamageFloaters } from "./DamageFloaters";
import { TradeGiveIdle } from "./TradeGiveIdle";
import type { SkyrimPlatformApi } from "./types";
import { DX_SCAN_CODE_ESCAPE, DX_SCAN_CODE_L, DX_SCAN_CODE_P } from "./types";
import { UiEventBus } from "./UiEventBus";

export { UiEventBus } from "./UiEventBus";
export { NetworkUiBridge } from "./NetworkUiBridge";
export { PingService } from "./PingService";
export { HudController } from "./HudController";
export { NotificationController } from "./NotificationController";
export { ProgressionApplicator } from "./ProgressionApplicator";
export { DamageFloaters } from "./DamageFloaters";
export { TradeGiveIdle } from "./TradeGiveIdle";

const INJECT_UI_JS = `
(function(){
  try {
    if (!document.getElementById('crows-rp-root')) {
      var root = document.createElement('div');
      root.id = 'crows-rp-root';
      root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9999;';
      document.body.appendChild(root);
    }
    var rootEl = document.getElementById('crows-rp-root');
    var reactLive = Boolean(window.__crowsUi || (rootEl && rootEl.getAttribute('data-crows-react')));
    if (rootEl && !reactLive && !rootEl.getAttribute('data-crows-fallback')) {
      rootEl.setAttribute('data-crows-fallback','1');
      rootEl.innerHTML = ''
        + '<div id="crows-fallback-hud" style="position:fixed;inset:0;pointer-events:none;font-family:Segoe UI,serif;color:#e8eaed;z-index:9999;">'
        + '<div style="position:absolute;top:24px;left:24px;padding:10px 14px;background:rgba(8,8,10,.55);border:1px solid rgba(200,205,211,.28);">'
        + '<div style="letter-spacing:.18em;font-size:15px;">CROWS <span style="color:#b8974a;">RP</span></div>'
        + '<div id="crows-fb-status" style="margin-top:4px;font-size:11px;letter-spacing:.12em;color:#c8cdd3;">CONECTANDO</div>'
        + '</div>'
        + '<div style="position:absolute;top:24px;right:24px;padding:10px 14px;background:rgba(8,8,10,.55);border:1px solid rgba(200,205,211,.28);text-align:right;">'
        + '<div style="font-size:16px;" id="crows-fb-name">Carregando...</div>'
        + '<div style="font-size:12px;color:#9aa0a6;margin-top:2px;">Nivel 1</div>'
        + '</div>'
        + '<div style="position:absolute;bottom:24px;left:24px;padding:10px 14px;background:rgba(8,8,10,.55);border:1px solid rgba(200,205,211,.28);min-width:180px;">'
        + '<div style="font-size:11px;color:#9aa0a6;letter-spacing:.06em;">VIDA</div>'
        + '<div style="height:6px;background:rgba(255,255,255,.08);border:1px solid rgba(200,205,211,.28);margin-top:4px;"><div style="height:100%;width:100%;background:#a84848;"></div></div>'
        + '</div>'
        + '<div style="position:absolute;bottom:24px;right:24px;padding:10px 14px;background:rgba(8,8,10,.55);border:1px solid rgba(200,205,211,.28);text-align:right;">'
        + '<div style="color:#b8974a;font-size:14px;">0 ouro</div>'
        + '<div style="font-size:12px;color:#9aa0a6;margin-top:2px;" id="crows-fb-ping">-- ms</div>'
        + '</div></div>';
    }
    var staleInteract=document.getElementById('crows-interact-fallback');
    if (staleInteract) staleInteract.remove();
    if (!document.querySelector('link[data-crows-hud]')) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'file:///Data/Platform/UI/crows/crows-hud.css';
      link.setAttribute('data-crows-hud','1');
      document.head.appendChild(link);
    }
    if (!document.querySelector('script[data-crows-hud]')) {
      var s = document.createElement('script');
      s.src = 'file:///Data/Platform/UI/crows/crows-hud.js';
      s.setAttribute('data-crows-hud','1');
      document.body.appendChild(s);
    }
  } catch (err) {
    try { console.error('[CROWS_UI] inject error', err); } catch(e){}
  }
})();
`;

function sendCustomPacket(
  sp: SkyrimPlatformApi,
  customPacketType: string,
  body: Record<string, unknown>,
): boolean {
  try {
    if (!sp.mpClientPlugin?.isConnected?.()) return false;
    const contentJsonDump = JSON.stringify({ customPacketType, ...body });
    const message = JSON.stringify({ t: 1, contentJsonDump });
    sp.mpClientPlugin.send(message, true);
    return true;
  } catch {
    return false;
  }
}

export type CrowsUiClientOptions = {
  features?: Partial<UiFeatureFlags>;
  /** default true — requer HudService no gamemode */
  enableNetworkPackets?: boolean;
  log?: (msg: string) => void;
};

/**
 * Bootstrap do plugin cliente Crows UI.
 * Ping RTT via HudService (hud:ping / hud:pong).
 */
export function startCrowsUiClient(sp: SkyrimPlatformApi, options?: CrowsUiClientOptions) {
  const features: UiFeatureFlags = {
    ...DEFAULT_UI_FEATURES,
    latency: true,
    ...options?.features,
  };
  const networkPacketsEnabled = options?.enableNetworkPackets !== false;
  const log = options?.log ?? ((m) => {
    const line = `${LOG_PREFIX.UI} ${m}`;
    try {
      if (typeof sp.writeLogs === "function") sp.writeLogs("crows-ui", line);
    } catch {
      /* ignore */
    }
    try {
      if (sp.printConsole) sp.printConsole(line);
      else console.log(line);
    } catch {
      /* ignore */
    }
  });

  if (!features.hud) {
    log("feature hud=false — plugin idle");
    return { stop: () => undefined };
  }

  const boot = globalThis as unknown as { __crowsUiClientRuntime?: { stop: () => void } };
  if (boot.__crowsUiClientRuntime) {
    log("crows-ui already started — ignoring duplicate plugin load");
    return boot.__crowsUiClientRuntime;
  }

  log(`start networkPackets=${networkPacketsEnabled} latency=${features.latency}`);
  // Pacote de clientes: somente Data/Platform/Plugins (nunca PluginsDev).
  try {
    const fromPlugins =
      typeof sp.getPluginSourceCode === "function"
        ? String(sp.getPluginSourceCode("crows-ui-client") ?? "")
        : "";
    log(`plugin source Plugins=${fromPlugins.length}`);
  } catch (err) {
    log(`plugin source Plugins read skipped: ${err instanceof Error ? err.message : String(err)}`);
  }

  const bus = new UiEventBus({
    log: (e) => log(`${e.message}${e.event ? ` event=${e.event}` : ""}${e.error ? ` err=${e.error}` : ""}`),
  });
  const bridge = new NetworkUiBridge(sp.browser, bus, log);

  let lastTradeRequestAt = 0;
  let lastPartyRequestAt = 0;
  const maybeSend = (type: string, body: Record<string, unknown>): boolean => {
    if (!networkPacketsEnabled) return false;
    if (type === UiEventNames.TradeRequest) {
      const now = Date.now();
      if (now - lastTradeRequestAt < 800) return false;
      lastTradeRequestAt = now;
      const actorId = toUnsignedFormId(body.targetActorId);
      if (actorId > 0) body = { ...body, targetActorId: actorId };
    }
    if (type === UiEventNames.PartyRequest) {
      const now = Date.now();
      if (now - lastPartyRequestAt < 800) return false;
      lastPartyRequestAt = now;
      const actorId = toUnsignedFormId(body.targetActorId);
      if (actorId > 0) body = { ...body, targetActorId: actorId };
    }
    return sendCustomPacket(sp, type, body);
  };

  const hud = new HudController(sp, bridge, maybeSend, log);
  hud.setFeatures({ hud: features.hud, hunger: features.hunger });

  const notifications = new NotificationController(bridge, log);
  const progression = new ProgressionApplicator(sp, (m) => log(`[PROG] ${m}`));
  const tradeGiveIdle = new TradeGiveIdle(sp, (m) => log(`[TRADE_IDLE] ${m}`));
  const damageFloaters = new DamageFloaters(sp, (m) => log(`[DMG] ${m}`));
  try {
    damageFloaters.start();
  } catch (err) {
    log(`DamageFloaters start falhou: ${err instanceof Error ? err.message : String(err)}`);
  }

  // UI → servidor: alocação
  bridge.onUiEvent(UiEventNames.ProgressionAllocateSkills, (payload) => {
    maybeSend(UiEventNames.ProgressionAllocateSkills, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.ProgressionAllocateVital, (payload) => {
    maybeSend(UiEventNames.ProgressionAllocateVital, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.ProgressionRequest, () => {
    maybeSend(UiEventNames.ProgressionRequest, {});
  });
  bridge.onUiEvent(UiEventNames.TradeRequest, (payload) => {
    maybeSend(UiEventNames.TradeRequest, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.TradeAccept, (payload) => {
    maybeSend(UiEventNames.TradeAccept, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.TradeDecline, (payload) => {
    maybeSend(UiEventNames.TradeDecline, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.TradeAdd, (payload) => {
    maybeSend(UiEventNames.TradeAdd, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.TradeRemove, (payload) => {
    maybeSend(UiEventNames.TradeRemove, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.TradeConfirm, (payload) => {
    maybeSend(UiEventNames.TradeConfirm, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.TradeCancel, (payload) => {
    maybeSend(UiEventNames.TradeCancel, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.TradeGet, (payload) => {
    maybeSend(UiEventNames.TradeGet, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.PartyRequest, (payload) => {
    maybeSend(UiEventNames.PartyRequest, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.PartyAccept, (payload) => {
    maybeSend(UiEventNames.PartyAccept, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.PartyDecline, (payload) => {
    maybeSend(UiEventNames.PartyDecline, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.PartyLeave, () => {
    maybeSend(UiEventNames.PartyLeave, {});
  });
  bridge.onUiEvent(UiEventNames.PartyKick, (payload) => {
    maybeSend(UiEventNames.PartyKick, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.PartyPromote, (payload) => {
    maybeSend(UiEventNames.PartyPromote, (payload as Record<string, unknown>) || {});
  });
  bridge.onUiEvent(UiEventNames.PartyDisband, () => {
    maybeSend(UiEventNames.PartyDisband, {});
  });
  bridge.onUiEvent(UiEventNames.PartyGet, () => {
    maybeSend(UiEventNames.PartyGet, {});
  });

  // Overlays: NÃO focar o CEF no E de ativar (isso faz L/ping/online piscarem e fecha o menu).
  // Teclas do menu são lidas no plugin (Input), não no browser.
  let panelOpen = false;
  let tradeUiOpen = false;
  let interactUiOpen = false;
  let partyUiOpen = false;
  let lWasDown = false;
  let pWasDown = false;
  let escWasDown = false;
  let lMustRelease = false;
  let lFocusApplied = false;
  let lastInteract: { targetActorId: number; targetCharacterId: string; name: string } | null = null;
  let interactFromServer = false;
  let lastTradeEvent: string | null = null;
  let lastTradePayload: unknown = null;
  let ignoreActivateUntil = 0;
  let inputLogged = false;
  const keyL = Number(sp.DxScanCode?.L ?? DX_SCAN_CODE_L);
  const keyP = Number((sp.DxScanCode as { P?: number } | undefined)?.P ?? DX_SCAN_CODE_P);
  const keyEsc = DX_SCAN_CODE_ESCAPE;

  const resolveInput = () => {
    const root = sp as SkyrimPlatformApi & { Input?: { isKeyPressed: (k: number) => boolean } };
    return root.Input ?? (globalThis as { Input?: { isKeyPressed: (k: number) => boolean } }).Input ?? null;
  };

  let lastFocusLogged: boolean | null = null;
  let browserFocused = false;
  let browserShown = false;
  const setBrowserFocus = (focused: boolean) => {
    try {
      if (lastFocusLogged !== focused) {
        lastFocusLogged = focused;
        log(`browser focus=${focused} panel=${panelOpen} trade=${tradeUiOpen} interact=${interactUiOpen} party=${partyUiOpen}`);
      }
      if (!browserShown && typeof sp.browser.setVisible === "function") {
        sp.browser.setVisible(true);
        browserShown = true;
      }
      if (browserFocused === focused) return;
      browserFocused = focused;
      if (typeof sp.browser.setFocused === "function") sp.browser.setFocused(focused);
    } catch {
      /* ignore */
    }
  };

  const releaseBrowserIfIdle = () => {
    if (!panelOpen && !tradeUiOpen && !interactUiOpen && !partyUiOpen) setBrowserFocus(false);
  };

  const toServerActorId = (localId: number): number => {
    const id = toUnsignedFormId(localId);
    const storage = sp.storage as Record<string, unknown> | undefined;
    const view = storage?.["view"] as
      | {
          getRemoteRefrId?: (id: number) => number;
          getFormViews?: () => {
            getFormViewsArrayLength?: () => number;
            getNthFormView?: (i: number) => {
              getLocalRefrId?: () => number;
              getRemoteRefrId?: () => number;
            } | null;
          };
        }
      | undefined;
    if (id === 0x14) return 0;
    if (id >= 0xff000000 && typeof view?.getRemoteRefrId === "function") {
      try {
        const rid = toUnsignedFormId(view.getRemoteRefrId(id));
        if (rid > 0 && rid !== 0x14) return rid;
      } catch {
        /* ignore */
      }
    }
    try {
      const forms = view?.getFormViews?.();
      const n = Number(forms?.getFormViewsArrayLength?.() || 0);
      for (let i = 0; i < n; i += 1) {
        const fv = forms?.getNthFormView?.(i);
        if (toUnsignedFormId(fv?.getLocalRefrId?.()) !== id) continue;
        const rid = toUnsignedFormId(fv?.getRemoteRefrId?.());
        if (rid > 0 && rid !== 0x14) return rid;
      }
    } catch {
      /* ignore */
    }
    return isRemotePlayerFormId(id) ? id : 0;
  };

  const removeInteractFallback = () => {
    try {
      sp.browser.executeJavaScript(
        `(function(){var el=document.getElementById('crows-interact-fallback');if(el)el.remove();})();`,
      );
    } catch {
      /* ignore */
    }
  };

  const reopenTradeUi = (reason: string) => {
    if (!lastTradePayload || !lastTradeEvent) return false;
    log(`trade ui reopen reason=${reason}`);
    setBrowserFocus(true);
    bridge.emitToUi(lastTradeEvent, lastTradePayload);
    return true;
  };

  const cancelActiveTrade = (reason: string) => {
    const sessionId =
      lastTradePayload && typeof lastTradePayload === "object"
        ? String((lastTradePayload as { sessionId?: string }).sessionId || "")
        : "";
    if (sessionId) {
      maybeSend(UiEventNames.TradeCancel, { sessionId });
      log(`trade cancel reason=${reason} session=${sessionId}`);
    } else {
      log(`trade cancel reason=${reason} (sem session — só limpa UI)`);
    }
    tradeUiOpen = false;
    lastTradeEvent = null;
    lastTradePayload = null;
    bridge.emitToUi(UiEventNames.TradeUpdate, {
      sessionId: sessionId || "local-clear",
      state: "CANCELLED",
      revision: 1,
      cancelReason: "CANCELLED_BY_PARTICIPANT",
      characterAId: "",
      characterBId: "",
      me: { characterId: "", name: "" },
      otherPlayer: { characterId: "", name: "" },
      myOffer: [],
      theirOffer: [],
      myConfirmed: false,
      theirConfirmed: false,
    });
    releaseBrowserIfIdle();
  };

  const openPlayerInteractUi = (
    payload: { targetActorId: number; targetCharacterId: string; name: string },
    source: "server" | "local",
  ) => {
    if (tradeUiOpen) {
      reopenTradeUi("interact-while-trade");
      return;
    }
    if (interactUiOpen && interactFromServer && source === "local") return;
    const actorId = toUnsignedFormId(payload.targetActorId);
    if (actorId <= 0) return;
    lastInteract = {
      targetActorId: actorId,
      targetCharacterId: payload.targetCharacterId,
      name: payload.name,
    };
    interactFromServer = source === "server";
    interactUiOpen = true;
    removeInteractFallback();
    setBrowserFocus(true);
    bridge.emitToUi(UiEventNames.PlayerInteractOpen, lastInteract);
    log(`player:interact ui actor=${actorId} name=${payload.name} source=${source}`);
  };

  const closePlayerInteractUi = (reason: string) => {
    interactUiOpen = false;
    interactFromServer = false;
    lastInteract = null;
    ignoreActivateUntil = Date.now() + 1100;
    removeInteractFallback();
    bridge.emitToUi(UiEventNames.PlayerInteractClose, { reason });
    releaseBrowserIfIdle();
    log(`player:interact close reason=${reason}`);
  };

  const togglePanel = (source: string) => {
    if (tradeUiOpen || interactUiOpen || partyUiOpen) return;
    panelOpen = !panelOpen;
    lMustRelease = true;
    if (panelOpen) {
      bridge.emitToUi(UiEventNames.ProgressionAllocationOpen, { source });
      maybeSend(UiEventNames.ProgressionRequest, {});
      log(`hotkey open panel source=${source}`);
    } else {
      bridge.emitToUi(UiEventNames.ProgressionAllocationClose, { source });
      releaseBrowserIfIdle();
      log(`hotkey close panel source=${source}`);
    }
  };

  const closePartyUi = (reason: string) => {
    partyUiOpen = false;
    bridge.emitToUi(UiEventNames.PartyClose, { reason });
    releaseBrowserIfIdle();
    log(`party close reason=${reason}`);
  };

  const toggleParty = (source: string) => {
    if (tradeUiOpen || interactUiOpen || panelOpen) return;
    if (partyUiOpen) {
      closePartyUi(source);
      return;
    }
    partyUiOpen = true;
    setBrowserFocus(true);
    bridge.emitToUi(UiEventNames.PartyToggle, { source });
    maybeSend(UiEventNames.PartyGet, {});
    log(`hotkey open party source=${source}`);
  };

  const onUpdateHotkey = () => {
    try {
      const tickResult = progression.tick();
      tradeGiveIdle.tick({ uiBlocking: tradeUiOpen || interactUiOpen || panelOpen || partyUiOpen });
      if (tickResult && tickResult.perkPointsAdded > 0) {
        maybeSend("progression:perk:ack", { amount: tickResult.perkPointsAdded });
      }
      const input = resolveInput();
      if (!inputLogged) {
        inputLogged = true;
        log(`Input API ${input ? "ok" : "AUSENTE"} keyL=${keyL}`);
      }
      const pressedL = Boolean(input && typeof input.isKeyPressed === "function" && input.isKeyPressed(keyL));
      const pressedP = Boolean(input && typeof input.isKeyPressed === "function" && input.isKeyPressed(keyP));
      const pressedEsc = Boolean(input && typeof input.isKeyPressed === "function" && input.isKeyPressed(keyEsc));

      if (interactUiOpen) {
        if (pressedEsc && !escWasDown) closePlayerInteractUi("escape");
      } else if (tradeUiOpen) {
        if (pressedEsc && !escWasDown) cancelActiveTrade("escape");
      } else if (partyUiOpen) {
        if (pressedEsc && !escWasDown) closePartyUi("esc");
        else if (pressedP && !pWasDown) closePartyUi("hotkey-P");
      } else if (panelOpen) {
        if (lMustRelease && !pressedL) lMustRelease = false;
        if (!lMustRelease && !lFocusApplied) {
          lFocusApplied = true;
          setBrowserFocus(true);
        }
        if (pressedEsc && !escWasDown) togglePanel("esc");
      } else {
        lFocusApplied = false;
        if (lMustRelease) {
          if (!pressedL) lMustRelease = false;
        } else if (pressedL && !lWasDown) {
          togglePanel("update-L");
        } else if (pressedP && !pWasDown) {
          toggleParty("update-P");
        }
      }

      lWasDown = pressedL;
      pWasDown = pressedP;
      escWasDown = pressedEsc;
    } catch (err) {
      if (!inputLogged) {
        inputLogged = true;
        log(`hotkey erro: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  };
  try {
    sp.on("update", onUpdateHotkey);
  } catch (err) {
    log(`update hotkey indisponível: ${err instanceof Error ? err.message : String(err)}`);
  }

  let lastLocalInteractAt = 0;
  try {
    sp.on("activate", (e: unknown) => {
      if (tradeUiOpen || interactUiOpen || partyUiOpen) return;
      const now = Date.now();
      if (now < ignoreActivateUntil) return;
      if (now - lastLocalInteractAt < 700) return;
      const ev = e as { target?: unknown };
      let localId = 0;
      let name = "Jogador";
      try {
        const actor = sp.Actor?.from?.(ev.target ?? null);
        localId = toUnsignedFormId(actor?.getFormID?.());
        const label = actor?.getDisplayName?.();
        if (label) name = label;
      } catch {
        /* ignore */
      }
      if (!localId) {
        try {
          const refr = sp.ObjectReference?.from?.(ev.target ?? null);
          localId = toUnsignedFormId(refr?.getFormID?.());
          const label = refr?.getDisplayName?.();
          if (label) name = label;
        } catch {
          /* ignore */
        }
      }
      const playerId = toUnsignedFormId(sp.Game?.getPlayer()?.getFormID?.()) || 0x14;
      if (!localId || localId === playerId || localId === 0x14 || !isRemotePlayerFormId(localId)) return;
      const remote = toServerActorId(localId);
      if (!isRemotePlayerFormId(remote)) return;
      lastLocalInteractAt = now;
      openPlayerInteractUi({
        targetActorId: remote,
        targetCharacterId: `actor:${remote}`,
        name,
      }, "local");
    });
  } catch {
    log("activate event indisponível");
  }

  bridge.onUiEvent(UiEventNames.TradeUiClosed, () => {
    tradeUiOpen = false;
    lastTradeEvent = null;
    lastTradePayload = null;
    releaseBrowserIfIdle();
  });
  bridge.onUiEvent(UiEventNames.PlayerInteractClose, () => {
    if (!interactUiOpen) return;
    interactUiOpen = false;
    interactFromServer = false;
    lastInteract = null;
    ignoreActivateUntil = Date.now() + 1100;
    removeInteractFallback();
    releaseBrowserIfIdle();
  });
  bridge.onUiEvent(UiEventNames.PartyClose, () => {
    partyUiOpen = false;
    releaseBrowserIfIdle();
  });
  bridge.onUiEvent(UiEventNames.UiReady, () => {
    if (lastInteract && interactUiOpen) {
      bridge.emitToUi(UiEventNames.PlayerInteractOpen, lastInteract);
    }
    if (lastTradePayload && lastTradeEvent && tradeUiOpen) {
      bridge.emitToUi(lastTradeEvent, lastTradePayload);
    }
  });
  bridge.onUiEvent(UiEventNames.ProgressionAllocationClose, () => {
    panelOpen = false;
    releaseBrowserIfIdle();
  });

  const ping = new PingService(
    (payload) => maybeSend(UiEventNames.HudPing, payload),
    (update) => {
      hud.applyConnection(update);
      // Atualiza fallback DOM
      try {
        const ms = update.latencyMs === null ? "--" : String(update.latencyMs);
        const statusLabel =
          update.connectionStatus === "online"
            ? "ONLINE"
            : update.connectionStatus === "degraded"
              ? "INSTAVEL"
              : update.connectionStatus === "offline"
                ? "OFFLINE"
                : "CONECTANDO";
        const color =
          update.connectionStatus === "online"
            ? "#5a8f6a"
            : update.connectionStatus === "degraded"
              ? "#a87c3a"
              : update.connectionStatus === "offline"
                ? "#a84848"
                : "#c8cdd3";
        sp.browser.executeJavaScript(
          `(function(){var p=document.getElementById('crows-fb-ping');if(p)p.textContent=${JSON.stringify(ms + " ms")};var s=document.getElementById('crows-fb-status');if(s){s.textContent=${JSON.stringify(statusLabel)};s.style.color=${JSON.stringify(color)};}})();`,
        );
      } catch {
        /* ignore */
      }
    },
    log,
  );

  const injectUi = () => {
    try {
      sp.browser.executeJavaScript(INJECT_UI_JS);
      log("browser inject scheduled");
    } catch (err) {
      log(`browser inject error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  injectUi();
  try {
    sp.once("update", () => {
      injectUi();
      pushLocalHud(bridge, sp);
    });
  } catch {
    /* ignore */
  }

  sp.on("browserMessage", (event: unknown) => {
    try {
      const args =
        (event as { arguments?: unknown[] })?.arguments ??
        (Array.isArray(event) ? event : []);
      const list = Array.isArray(args) ? args : [];
      if (list[0] === "front-loaded") {
        bridge.prepareForReload();
        injectUi();
        try {
          sp.browser.executeJavaScript(
            `(function(){if(window.__crowsUi&&window.skyrimPlatform){window.skyrimPlatform.sendMessage("crows-ui","ui:ready",{at:Date.now(),resume:1});}})();`,
          );
        } catch {
          /* ignore */
        }
      }
      if (list[0] === CROWS_UI_BRIDGE_CHANNEL) {
        bridge.handleBrowserMessage(list);
      }
    } catch (err) {
      log(`browserMessage handler error: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  const onCustomFromServer = (raw: string) => {
    try {
      const content = JSON.parse(raw) as Record<string, unknown>;
      const type = String(content.customPacketType ?? "");
      const { customPacketType: _t, ...rest } = content;
      switch (type) {
        case UiEventNames.HudInit:
          hud.applyInit(rest as never);
          break;
        case UiEventNames.HudIdentityUpdate:
          hud.applyIdentity(rest);
          break;
        case UiEventNames.HudVitalsUpdate:
          hud.applyVitals(rest);
          break;
        case UiEventNames.HudEconomyUpdate:
          hud.applyEconomy(rest);
          break;
        case UiEventNames.HudConnectionUpdate:
          hud.applyConnection(rest);
          break;
        case UiEventNames.HudPong:
          ping.handlePong(String((rest as { nonce?: string }).nonce ?? ""));
          break;
        case UiEventNames.NotificationShow:
          notifications.show(rest as never);
          break;
        case UiEventNames.NotificationClear:
          notifications.clear(
            typeof (rest as { id?: string }).id === "string"
              ? (rest as { id: string }).id
              : undefined,
          );
          break;
        case UiEventNames.ProgressionApply: {
          // Papyrus só no tick(`update`); aqui só enfileira snapshot autoritativo
          progression.apply(rest as never);
          bridge.emitToUi(UiEventNames.ProgressionUpdate, rest);
          break;
        }
        case UiEventNames.ProgressionUpdate: {
          // HUD/UI only — NÃO aplicar ActorValues (payload parcial do HudService zerava H/M/S)
          bridge.emitToUi(UiEventNames.ProgressionUpdate, rest);
          break;
        }
        case UiEventNames.ProgressionAllocationOpen:
          bridge.emitToUi(UiEventNames.ProgressionAllocationOpen, rest);
          break;
        case UiEventNames.ProgressionAllocationClose:
          bridge.emitToUi(UiEventNames.ProgressionAllocationClose, rest);
          break;
        case UiEventNames.ProgressionAllocationToggle:
          bridge.emitToUi(UiEventNames.ProgressionAllocationToggle, rest);
          break;
        case UiEventNames.TradeUpdate:
        case UiEventNames.TradeInvite: {
          const state = String((rest as { state?: string }).state || "");
          const terminal =
            state === "COMPLETED" || state === "CANCELLED" || state === "EXPIRED" || state === "FAILED";
          tradeUiOpen = !terminal;
          lastTradeEvent = type;
          lastTradePayload = rest;
          if (tradeUiOpen) {
            interactUiOpen = false;
            interactFromServer = false;
            lastInteract = null;
            ignoreActivateUntil = Date.now() + 1100;
            removeInteractFallback();
            setBrowserFocus(true);
            bridge.emitToUi(type, rest);
          } else {
            // Mostra "Troca concluída" uma vez e só então libera o browser.
            lastTradeEvent = null;
            lastTradePayload = null;
            bridge.emitToUi(type, rest);
            if (state === "COMPLETED") {
              // Animação IdleGive é disparada no SERVER via SpSnippet (Actor.PlayIdle).
            }
            setBrowserFocus(true);
            setTimeout(() => {
              releaseBrowserIfIdle();
            }, state === "COMPLETED" ? 1200 : 400);
          }
          break;
        }
        case UiEventNames.TradePlayIdle: {
          // Legado: animação agora é server-side. Ignora packet antigo.
          break;
        }
        case UiEventNames.PlayerInteractOpen: {
          const actorId = toUnsignedFormId((rest as { targetActorId?: number }).targetActorId);
          const characterId = String((rest as { targetCharacterId?: string }).targetCharacterId || "") || `actor:${actorId}`;
          const name = String((rest as { name?: string }).name || "Jogador");
          log(`player:interact packet actor=${actorId || "none"} name=${name} char=${characterId || "none"}`);
          if (actorId <= 0) break;
          openPlayerInteractUi({ targetActorId: actorId, targetCharacterId: characterId, name }, "server");
          break;
        }
        case UiEventNames.TradeError: {
          bridge.emitToUi(UiEventNames.TradeError, rest);
          const code = String((rest as { code?: string }).code || "");
          if (code === "TRADE_ALREADY_ACTIVE" && lastTradePayload) {
            reopenTradeUi("already-active-error");
          } else if (!tradeUiOpen) {
            releaseBrowserIfIdle();
          }
          break;
        }
        case UiEventNames.PartyInvite: {
          partyUiOpen = true;
          interactUiOpen = false;
          lastInteract = null;
          setBrowserFocus(true);
          bridge.emitToUi(UiEventNames.PartyInvite, rest);
          break;
        }
        case UiEventNames.PartyUpdate: {
          const members = Array.isArray((rest as { members?: unknown }).members)
            ? ((rest as { members: unknown[] }).members)
            : [];
          const pending = (rest as { pendingInvite?: unknown }).pendingInvite;
          if (pending || members.length > 0) {
            partyUiOpen = true;
            setBrowserFocus(true);
          } else {
            partyUiOpen = false;
          }
          bridge.emitToUi(UiEventNames.PartyUpdate, rest);
          if (!partyUiOpen) releaseBrowserIfIdle();
          break;
        }
        case UiEventNames.PartyError: {
          bridge.emitToUi(UiEventNames.PartyError, rest);
          break;
        }
        case "PartyUpdate": {
          const members = Array.isArray((rest as { members?: { actorId?: number }[] }).members)
            ? ((rest as { members: { actorId?: number }[] }).members)
            : [];
          try {
            const ids = members.map((m) => Number(m.actorId)).filter((id) => Number.isFinite(id) && id > 0);
            (sp as { storage?: Record<string, unknown> }).storage = (sp as { storage?: Record<string, unknown> }).storage || {};
            (sp as { storage: Record<string, unknown> }).storage.crowsPartyActorIds = ids;
          } catch {
            /* ignore */
          }
          break;
        }
        default:
          break;
      }
    } catch (err) {
      log(`customPacket parse error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  pushLocalHud(bridge, sp);

  if (networkPacketsEnabled) {
    hud.start();
  } else {
    bridge.onUiEvent(UiEventNames.UiReady, () => {
      log("ui:ready (network off)");
      pushLocalHud(bridge, sp);
    });
  }

  // Ping: so comeca quando conectado; para se desconectar
  let pingStarted = false;
  let disconnectHits = 0;
  let connTimer: ReturnType<typeof setInterval> | null = null;
  const syncConnectionAndPing = () => {
    let connected = false;
    try {
      connected = Boolean(sp.mpClientPlugin?.isConnected?.());
    } catch {
      connected = false;
    }
    if (!connected) {
      disconnectHits += 1;
      if (disconnectHits < 3) return;
    } else {
      disconnectHits = 0;
    }
    ping.setSkympConnected(connected);
    if (features.latency && networkPacketsEnabled) {
      if (connected && !pingStarted) {
        try {
          ping.start();
          pingStarted = true;
          log("ping started (connected)");
        } catch (err) {
          log(`ping start failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      } else if (!connected && pingStarted) {
        ping.stop();
        pingStarted = false;
        log("ping stopped (disconnected)");
      }
    }
    if (!features.latency || !networkPacketsEnabled) {
      hud.applyConnection({
        connectionStatus: connected ? "online" : "offline",
        latencyMs: null,
      });
    }
  };

  try {
    // Atraso inicial: evita ping durante handshake/login
    setTimeout(() => syncConnectionAndPing(), 3000);
    connTimer = setInterval(syncConnectionAndPing, 2000);
  } catch {
    /* ignore */
  }

  const runtime = {
    bus,
    bridge,
    hud,
    ping,
    notifications,
    onCustomFromServer,
    stop: () => {
      ping.stop();
      hud.stop();
      bridge.reset();
      if (connTimer) clearInterval(connTimer);
      delete boot.__crowsUiClientRuntime;
    },
  };

  // Encadeia o relay (TimeService/outros plugins também usam __crowsOnCustomPacket).
  // Rebind periódico evita perder o handler se outro plugin sobrescrever sem encadear.
  const bindCustomPacketRelay = () => {
    try {
      const g = globalThis as unknown as {
        __crowsOnCustomPacket?: (raw: string) => void;
        __crowsUiCustomPacketBound?: (raw: string) => void;
      };
      if (g.__crowsUiCustomPacketBound === onCustomFromServer) return;
      const prev = g.__crowsOnCustomPacket;
      const chained = (raw: string) => {
        try {
          onCustomFromServer(raw);
        } catch {
          /* ignore */
        }
        if (typeof prev === "function" && prev !== chained && prev !== onCustomFromServer) {
          try {
            prev(raw);
          } catch {
            /* ignore */
          }
        }
      };
      g.__crowsOnCustomPacket = chained;
      g.__crowsUiCustomPacketBound = onCustomFromServer;
    } catch {
      /* ignore */
    }
  };
  bindCustomPacketRelay();
  try {
    if (typeof sp.on === "function") {
      sp.on("update", () => {
        // barato: só rebind se alguém removeu nosso marker
        try {
          const g = globalThis as unknown as { __crowsUiCustomPacketBound?: unknown };
          if (g.__crowsUiCustomPacketBound !== onCustomFromServer) bindCustomPacketRelay();
        } catch {
          /* ignore */
        }
      });
    }
  } catch {
    /* ignore */
  }

  boot.__crowsUiClientRuntime = runtime;
  return runtime;
}

function pushLocalHud(bridge: NetworkUiBridge, sp: SkyrimPlatformApi): void {
  let connected = false;
  try {
    connected = Boolean(sp.mpClientPlugin?.isConnected?.());
  } catch {
    connected = false;
  }
  bridge.emitToUi(UiEventNames.HudInit, {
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
    connectionStatus: connected ? "online" : "connecting",
    xp: 0,
    xpIntoLevel: 0,
    xpRequiredForNext: null,
  });
  bridge.emitToUi(UiEventNames.UiShow, null);
}

export function attachToSkyrimPlatform(sp: SkyrimPlatformApi): ReturnType<typeof startCrowsUiClient> {
  return startCrowsUiClient(sp);
}
