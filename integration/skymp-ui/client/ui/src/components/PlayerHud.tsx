import { useHudStore } from "../store/hudStore";
import { ConnectionStatus } from "./ConnectionStatus";
import { CurrencyDisplay } from "./CurrencyDisplay";
import { LatencyIndicator } from "./LatencyIndicator";
import { LevelUpPanel } from "./LevelUpPanel";
import { PlayerIdentity } from "./PlayerIdentity";
import { StatusBars } from "./StatusBars";

export function PlayerHud() {
  const state = useHudStore();
  if (!state.isVisible || !state.features.hud) return null;

  return (
    <>
      <div className="crows-hud" data-testid="player-hud">
        <div className="crows-hud__corner crows-hud__corner--tl">
          <div className="crows-brand">
            CROWS <span>RP</span>
          </div>
          <ConnectionStatus status={state.connectionStatus} />
        </div>

        <div className="crows-hud__corner crows-hud__corner--tr">
          <PlayerIdentity
            characterName={state.characterName}
            level={state.level}
            profession={state.profession}
            faction={state.faction}
            showProfession={state.features.profession}
            showFaction={state.features.faction}
            xpIntoLevel={state.xpIntoLevel}
            xpRequiredForNext={state.xpRequiredForNext}
          />
        </div>

        <div className="crows-hud__corner crows-hud__corner--bl">
          <StatusBars
            health={state.health}
            maxHealth={state.maxHealth}
            hunger={state.hunger}
            showHunger={state.features.hunger}
          />
        </div>

        <div className="crows-hud__corner crows-hud__corner--br">
          {state.features.currency ? <CurrencyDisplay gold={state.gold} /> : null}
          {state.features.latency ? <LatencyIndicator latencyMs={state.latencyMs} /> : null}
        </div>

        {import.meta.env.DEV ? (
          <div className="crows-dev-stats">
            events={state.eventsReceived} gold={state.gold} ping={state.latencyMs ?? "-"} xp=
            {state.xp}
          </div>
        ) : null}
      </div>
      <LevelUpPanel />
    </>
  );
}
