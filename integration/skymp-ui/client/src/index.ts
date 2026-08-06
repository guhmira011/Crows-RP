import { UiEventNames, DEFAULT_UI_FEATURES, CROWS_UI_BRIDGE_CHANNEL, type UiFeatureFlags } from "../../shared/UiEventNames";
import { LOG_PREFIX } from "./constants";
import { HudController } from "./HudController";
import { NetworkUiBridge } from "./NetworkUiBridge";
import { NotificationController } from "./NotificationController";
import { PingService } from "./PingService";
import type { SkyrimPlatformApi } from "./types";
import { UiEventBus } from "./UiEventBus";

export { UiEventBus } from "./UiEventBus";
export { NetworkUiBridge } from "./NetworkUiBridge";
export { PingService } from "./PingService";
export { HudController } from "./HudController";
export { NotificationController } from "./NotificationController";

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
    if (rootEl && !rootEl.getAttribute('data-crows-fallback')) {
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
    if (window.skyrimPlatform && window.skyrimPlatform.sendMessage) {
      window.skyrimPlatform.sendMessage('crows-ui', 'ui:ready', { at: Date.now() });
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
): void {
  try {
    if (!sp.mpClientPlugin?.isConnected?.()) return;
    const contentJsonDump = JSON.stringify({ customPacketType, ...body });
    const message = JSON.stringify({ t: 1, contentJsonDump });
    sp.mpClientPlugin.send(message, true);
  } catch {
    /* nunca derrubar o cliente */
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
    try {
      if (sp.printConsole) sp.printConsole(`${LOG_PREFIX.UI} ${m}`);
      else console.log(`${LOG_PREFIX.UI} ${m}`);
    } catch {
      /* ignore */
    }
  });

  if (!features.hud) {
    log("feature hud=false — plugin idle");
    return { stop: () => undefined };
  }

  log(`start networkPackets=${networkPacketsEnabled} latency=${features.latency}`);

  const bus = new UiEventBus({
    log: (e) => log(`${e.message}${e.event ? ` event=${e.event}` : ""}${e.error ? ` err=${e.error}` : ""}`),
  });
  const bridge = new NetworkUiBridge(sp.browser, bus, log);

  const maybeSend = (type: string, body: Record<string, unknown>) => {
    if (!networkPacketsEnabled) return;
    sendCustomPacket(sp, type, body);
  };

  const hud = new HudController(sp, bridge, maybeSend, log);
  hud.setFeatures({ hud: features.hud, hunger: features.hunger });

  const notifications = new NotificationController(bridge, log);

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
        injectUi();
        pushLocalHud(bridge, sp);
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
  let connTimer: ReturnType<typeof setInterval> | null = null;
  const syncConnectionAndPing = () => {
    let connected = false;
    try {
      connected = Boolean(sp.mpClientPlugin?.isConnected?.());
    } catch {
      connected = false;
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
    },
  };

  try {
    (globalThis as unknown as { __crowsOnCustomPacket?: (raw: string) => void }).__crowsOnCustomPacket =
      onCustomFromServer;
  } catch {
    /* ignore */
  }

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
  });
  bridge.emitToUi(UiEventNames.UiShow, null);
}

export function attachToSkyrimPlatform(sp: SkyrimPlatformApi): ReturnType<typeof startCrowsUiClient> {
  return startCrowsUiClient(sp);
}
