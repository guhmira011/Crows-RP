export function PlayerIdentity({
  characterName,
  level,
  profession,
  faction,
  showProfession,
  showFaction,
  xpIntoLevel,
  xpRequiredForNext,
}: {
  characterName: string;
  level: number;
  profession: string | null;
  faction: string | null;
  showProfession: boolean;
  showFaction: boolean;
  xpIntoLevel?: number;
  xpRequiredForNext?: number | null;
}) {
  const showXp = typeof xpIntoLevel === "number" && xpRequiredForNext != null && xpRequiredForNext > 0;
  const pct = showXp ? Math.min(100, Math.max(0, (xpIntoLevel / xpRequiredForNext!) * 100)) : 0;

  return (
    <div className="crows-identity" data-testid="player-identity">
      <div className="crows-identity__name">{characterName}</div>
      <div className="crows-identity__meta">
        Nível <strong>{level}</strong>
      </div>
      {showXp ? (
        <div className="crows-identity__xp" title={`${xpIntoLevel} / ${xpRequiredForNext} XP`}>
          <div className="crows-identity__xp-track">
            <div className="crows-identity__xp-fill" style={{ width: `${pct}%` }} />
          </div>
          <div className="crows-identity__xp-label">
            {xpIntoLevel} / {xpRequiredForNext} XP
          </div>
        </div>
      ) : null}
      {showProfession && profession ? (
        <div className="crows-identity__meta">{profession}</div>
      ) : null}
      {showFaction && faction ? (
        <div className="crows-identity__meta">{faction}</div>
      ) : null}
    </div>
  );
}
