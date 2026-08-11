import { useEffect, useMemo, useState } from "react";
import { UiEventNames } from "../../../../shared/UiEventNames";
import { useHudStore } from "../store/hudStore";

const SKILL_LABELS: Record<string, string> = {
  OneHanded: "Uma mão",
  TwoHanded: "Duas mãos",
  Marksman: "Arquearia",
  Block: "Bloqueio",
  HeavyArmor: "Armadura pesada",
  LightArmor: "Armadura leve",
  Smithing: "Ferraria",
  Alteration: "Alteração",
  Conjuration: "Conjuração",
  Destruction: "Destruição",
  Illusion: "Ilusão",
  Restoration: "Restauração",
  Enchanting: "Encantamento",
  Alchemy: "Alquimia",
  Sneak: "Furtividade",
  Lockpicking: "Arrombar",
  Pickpocket: "Bater carteira",
  Speechcraft: "Oratória",
};

const COMBAT_SKILLS = [
  "OneHanded",
  "TwoHanded",
  "Marksman",
  "Block",
  "HeavyArmor",
  "LightArmor",
  "Smithing",
  "Destruction",
  "Restoration",
  "Sneak",
];

function sendToClient(eventName: string, payload?: unknown): void {
  try {
    window.skyrimPlatform?.sendMessage("crows-ui", eventName, payload ?? null);
  } catch (err) {
    console.warn("[CROWS_UI] sendMessage failed", err);
  }
}

export function LevelUpPanel() {
  const features = useHudStore((s) => s.features);
  const open = useHudStore((s) => s.allocationOpen);
  const allocation = useHudStore((s) => s.allocation);
  const level = useHudStore((s) => s.level);
  const closeAllocation = useHudStore((s) => s.closeAllocation);

  const [pendingSkills, setPendingSkills] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);

  const unspentSkills = allocation?.unspentSkillPoints ?? 0;
  const unspentVitals = allocation?.unspentVitalChoices ?? 0;
  const unspentPerks = allocation?.unspentPerkPoints ?? 0;
  const spentPending = useMemo(
    () => Object.values(pendingSkills).reduce((a, b) => a + b, 0),
    [pendingSkills],
  );
  const remaining = Math.max(0, unspentSkills - spentPending);
  const hasSpendable = unspentSkills > 0 || unspentVitals > 0;

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        closeAllocation();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, closeAllocation]);

  if (!features.progression || !open) return null;

  const bump = (skill: string, delta: number) => {
    setPendingSkills((prev) => {
      const spent = Object.values(prev).reduce((a, b) => a + b, 0);
      const cur = prev[skill] || 0;
      if (delta > 0 && spent >= unspentSkills) return prev;
      const next = Math.max(0, cur + delta);
      if (next === 0) {
        const copy = { ...prev };
        delete copy[skill];
        return copy;
      }
      return { ...prev, [skill]: next };
    });
  };

  const confirmSkills = () => {
    if (spentPending <= 0 || busy) return;
    setBusy(true);
    sendToClient(UiEventNames.ProgressionAllocateSkills, { allocations: pendingSkills });
    setPendingSkills({});
    setTimeout(() => setBusy(false), 800);
  };

  const pickVital = (vital: "Health" | "Magicka" | "Stamina") => {
    if (unspentVitals <= 0 || busy) return;
    setBusy(true);
    sendToClient(UiEventNames.ProgressionAllocateVital, { vital });
    setTimeout(() => setBusy(false), 800);
  };

  return (
    <div className="crows-levelup" data-testid="level-up-panel" role="dialog" aria-label="Alocação de nível">
      <div className="crows-levelup__panel">
        <header className="crows-levelup__header">
          <div className="crows-levelup__eyebrow">Crows Level</div>
          <h2 className="crows-levelup__title">Nível {level}</h2>
          <p className="crows-levelup__sub">
            Perk points: <strong>{unspentPerks}</strong> (menu de perks do jogo) · tecla <strong>L</strong> fecha
          </p>
        </header>

        {!hasSpendable ? (
          <section className="crows-levelup__section">
            <p className="crows-levelup__hint">
              Sem pontos de skill ou vital pendentes. Suba de nível para ganhar novos pontos.
            </p>
            {allocation && Object.keys(allocation.skills || {}).length > 0 ? (
              <ul className="crows-levelup__skills">
                {Object.entries(allocation.skills).map(([skill, pts]) => (
                  <li key={skill}>
                    <span className="crows-levelup__skill-name">
                      {SKILL_LABELS[skill] || skill}
                      <small>+{pts}</small>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {(allocation?.healthBonus || allocation?.magickaBonus || allocation?.staminaBonus) ? (
              <p className="crows-levelup__hint">
                Bônus: Vida +{allocation?.healthBonus || 0} · Magicka +{allocation?.magickaBonus || 0} · Stamina +
                {allocation?.staminaBonus || 0}
              </p>
            ) : null}
          </section>
        ) : null}

        {unspentVitals > 0 ? (
          <section className="crows-levelup__section">
            <h3>Escolha um atributo (+10)</h3>
            <div className="crows-levelup__vitals">
              <button type="button" disabled={busy} onClick={() => pickVital("Health")}>
                Vida
              </button>
              <button type="button" disabled={busy} onClick={() => pickVital("Magicka")}>
                Magicka
              </button>
              <button type="button" disabled={busy} onClick={() => pickVital("Stamina")}>
                Stamina
              </button>
            </div>
            <p className="crows-levelup__hint">Pendentes: {unspentVitals}</p>
          </section>
        ) : null}

        {unspentSkills > 0 ? (
          <section className="crows-levelup__section">
            <h3>
              Skills — restantes <strong>{remaining}</strong> / {unspentSkills}
            </h3>
            <ul className="crows-levelup__skills">
              {COMBAT_SKILLS.map((skill) => {
                const invested = allocation?.skills?.[skill] || 0;
                const pending = pendingSkills[skill] || 0;
                return (
                  <li key={skill}>
                    <span className="crows-levelup__skill-name">
                      {SKILL_LABELS[skill] || skill}
                      <small>
                        +{invested}
                        {pending ? ` (+${pending})` : ""}
                      </small>
                    </span>
                    <span className="crows-levelup__skill-actions">
                      <button
                        type="button"
                        disabled={busy || pending <= 0}
                        onClick={() => bump(skill, -1)}
                      >
                        −
                      </button>
                      <button
                        type="button"
                        disabled={busy || remaining <= 0}
                        onClick={() => bump(skill, 1)}
                      >
                        +
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className="crows-levelup__footer">
              <button
                type="button"
                className="crows-levelup__confirm"
                disabled={busy || spentPending <= 0}
                onClick={confirmSkills}
              >
                Confirmar skills
              </button>
            </div>
          </section>
        ) : null}

        <button type="button" className="crows-levelup__dismiss" onClick={() => closeAllocation()}>
          Fechar (L)
        </button>
      </div>
    </div>
  );
}
