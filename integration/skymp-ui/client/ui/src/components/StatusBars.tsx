import { healthPercent } from "../../../../shared/schemas";

export function StatusBars({
  health,
  maxHealth,
  hunger,
  showHunger,
}: {
  health: number;
  maxHealth: number;
  hunger: number;
  showHunger: boolean;
}) {
  const hp = healthPercent(health, maxHealth);
  const hungerPct = Math.max(0, Math.min(100, hunger));

  return (
    <div className="crows-bars" data-testid="status-bars">
      <div className="crows-bar">
        <div className="crows-bar__label">
          <span>Vida</span>
          <span>{Math.round(hp)}%</span>
        </div>
        <div className="crows-bar__track">
          <div className="crows-bar__fill" style={{ width: `${hp}%` }} />
        </div>
      </div>
      {showHunger ? (
        <div className="crows-bar">
          <div className="crows-bar__label">
            <span>Fome</span>
            <span>{Math.round(hungerPct)}%</span>
          </div>
          <div className="crows-bar__track">
            <div
              className="crows-bar__fill crows-bar__fill--hunger"
              style={{ width: `${hungerPct}%` }}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
