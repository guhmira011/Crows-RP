import { useEffect, useMemo, useState } from "react";
import { UiEventNames } from "../../../../shared/UiEventNames";
import {
  CrowsButton,
  CrowsDivider,
  CrowsHeader,
  CrowsScreen,
  CrowsTitle,
  CrowsWindow,
} from "../design-system/components";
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
    let armed = false;
    const arm = window.setTimeout(() => {
      armed = true;
    }, 450);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "l" || ev.key === "L" || ev.key === "Enter") {
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
      if (!armed) return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        closeAllocation();
        sendToClient(UiEventNames.ProgressionAllocationClose, { source: "escape" });
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(arm);
      window.removeEventListener("keydown", onKey, true);
    };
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
    <CrowsScreen testId="level-up-panel" label="Alocação de nível">
      <CrowsWindow variant="compact">
        <CrowsHeader>
          <p className="crows-eyebrow">Nível</p>
          <CrowsTitle size="lg">Nível {level}</CrowsTitle>
          <CrowsDivider />
          <p className="crows-muted">
            Perk points: <strong>{unspentPerks}</strong> (menu de perks do jogo)
          </p>
        </CrowsHeader>

        {!hasSpendable ? (
          <section>
            <p className="crows-muted">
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
            {allocation?.healthBonus || allocation?.magickaBonus || allocation?.staminaBonus ? (
              <p className="crows-muted">
                Bônus: Vida +{allocation?.healthBonus || 0} · Magicka +{allocation?.magickaBonus || 0} · Stamina +
                {allocation?.staminaBonus || 0}
              </p>
            ) : null}
          </section>
        ) : null}

        {unspentVitals > 0 ? (
          <section>
            <h3 className="crows-title crows-title--md">Escolha um atributo (+10)</h3>
            <div className="crows-levelup__vitals">
              <CrowsButton disabled={busy} onClick={() => pickVital("Health")}>
                Vida
              </CrowsButton>
              <CrowsButton disabled={busy} onClick={() => pickVital("Magicka")}>
                Magicka
              </CrowsButton>
              <CrowsButton disabled={busy} onClick={() => pickVital("Stamina")}>
                Stamina
              </CrowsButton>
            </div>
            <p className="crows-muted">Pendentes: {unspentVitals}</p>
          </section>
        ) : null}

        {unspentSkills > 0 ? (
          <section className="crows-cluster" style={{ flex: 1, minHeight: 0 }}>
            <h3 className="crows-title crows-title--md">
              Skills — restantes {remaining} / {unspentSkills}
            </h3>
            <ul className="crows-levelup__skills crows-scroll">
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
                      <CrowsButton disabled={busy || pending <= 0} onClick={() => bump(skill, -1)}>
                        −
                      </CrowsButton>
                      <CrowsButton disabled={busy || remaining <= 0} onClick={() => bump(skill, 1)}>
                        +
                      </CrowsButton>
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className="crows-footer">
              <CrowsButton variant="primary" disabled={busy || spentPending <= 0} onClick={confirmSkills}>
                Confirmar skills
              </CrowsButton>
            </div>
          </section>
        ) : null}

        <CrowsButton
          onClick={() => {
            closeAllocation();
            sendToClient(UiEventNames.ProgressionAllocationClose, { source: "button" });
          }}
        >
          Fechar
        </CrowsButton>
      </CrowsWindow>
    </CrowsScreen>
  );
}
