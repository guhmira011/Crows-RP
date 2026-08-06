export function PlayerIdentity({
  characterName,
  level,
  profession,
  faction,
  showProfession,
  showFaction,
}: {
  characterName: string;
  level: number;
  profession: string | null;
  faction: string | null;
  showProfession: boolean;
  showFaction: boolean;
}) {
  return (
    <div className="crows-identity" data-testid="player-identity">
      <div className="crows-identity__name">{characterName}</div>
      <div className="crows-identity__meta">
        Nível <strong>{level}</strong>
      </div>
      {showProfession && profession ? (
        <div className="crows-identity__meta">{profession}</div>
      ) : null}
      {showFaction && faction ? (
        <div className="crows-identity__meta">{faction}</div>
      ) : null}
    </div>
  );
}
