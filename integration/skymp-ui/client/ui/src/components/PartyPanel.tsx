import { useEffect, useRef } from "react";
import {
  CrowsButton,
  CrowsDivider,
  CrowsEmptyState,
  CrowsHeader,
  CrowsNotice,
  CrowsScreen,
  CrowsTitle,
  CrowsWindow,
} from "../design-system/components";
import { usePartyStore } from "../party/partyStore";

export function PartyPanel() {
  const snapshot = usePartyStore((s) => s.snapshot);
  const view = usePartyStore((s) => s.view);
  const open = usePartyStore((s) => s.open);
  const error = usePartyStore((s) => s.error);
  const selectedCharacterId = usePartyStore((s) => s.selectedCharacterId);
  const selectMember = usePartyStore((s) => s.selectMember);
  const accept = usePartyStore((s) => s.accept);
  const decline = usePartyStore((s) => s.decline);
  const leave = usePartyStore((s) => s.leave);
  const kick = usePartyStore((s) => s.kick);
  const promote = usePartyStore((s) => s.promote);
  const disband = usePartyStore((s) => s.disband);
  const close = usePartyStore((s) => s.close);
  const armed = useRef(false);

  useEffect(() => {
    if (!open && view !== "invite") return;
    armed.current = false;
    const t = window.setTimeout(() => {
      armed.current = true;
    }, 250);
    return () => window.clearTimeout(t);
  }, [open, view]);

  if (view === "invite" && snapshot?.pendingInvite) {
    const name = snapshot.pendingInvite.inviterName;
    return (
      <CrowsScreen testId="party-invite" label="Convite para grupo">
        <CrowsWindow variant="compact">
          <CrowsHeader>
            <p className="crows-eyebrow">Grupo</p>
            <CrowsTitle size="lg">Convite para grupo</CrowsTitle>
            <CrowsDivider />
          </CrowsHeader>
          <p className="crows-party__invite-copy">
            {name} convidou você para participar do grupo
          </p>
          {error ? <CrowsNotice tone="error">{error}</CrowsNotice> : null}
          <div className="crows-footer">
            <CrowsButton onClick={() => decline()}>Recusar</CrowsButton>
            <CrowsButton variant="primary" onClick={() => accept()}>
              Aceitar
            </CrowsButton>
          </div>
        </CrowsWindow>
      </CrowsScreen>
    );
  }

  if (!open || view === "closed") return null;

  const members = snapshot?.members ?? [];
  const me = snapshot?.viewerCharacterId;
  const isLeader = members.some((m) => m.characterId === me && m.role === "LEADER");
  const selected = members.find((m) => m.characterId === selectedCharacterId);

  return (
    <CrowsScreen testId="party-panel" label="Grupo">
      <CrowsWindow variant="compact">
        <CrowsHeader>
          <p className="crows-eyebrow">Companheiros</p>
          <CrowsTitle>Grupo</CrowsTitle>
          <CrowsDivider />
        </CrowsHeader>
        {error ? <CrowsNotice tone="error">{error}</CrowsNotice> : null}
        {members.length === 0 ? (
          <CrowsEmptyState>
            Você não está em um grupo.
            <br />
            Convide outro jogador para formar um grupo.
          </CrowsEmptyState>
        ) : (
          <ul className="crows-party__list">
            {members.map((m) => {
              const leader = m.role === "LEADER";
              const selectedRow = selectedCharacterId === m.characterId;
              return (
                <li key={m.characterId}>
                  <button
                    type="button"
                    className={`crows-party__member${selectedRow ? " is-selected" : ""}`}
                    onClick={() => selectMember(m.characterId === selectedCharacterId ? null : m.characterId)}
                  >
                    <span className="crows-party__name">
                      {leader ? <span className="crows-party__mark" aria-hidden>✦</span> : null}
                      {m.displayName}
                    </span>
                    <span className="crows-party__meta">
                      {leader ? "Líder" : "Membro"}
                      <span className={`crows-party__dot${m.online ? " is-online" : ""}`} />
                      {m.online ? "Online" : "Offline"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {isLeader && selected && selected.characterId !== me ? (
          <div className="crows-party__leader-actions">
            <CrowsButton onClick={() => promote()}>Tornar líder</CrowsButton>
            <CrowsButton onClick={() => kick()}>Expulsar do grupo</CrowsButton>
          </div>
        ) : null}
        <p className="crows-party__hint">
          {isLeader
            ? "Olhe para um jogador e use Interagir para convidar."
            : "Apenas o líder pode convidar."}
        </p>
        <div className="crows-footer">
          {members.length > 0 ? (
            <>
              {isLeader ? (
                <CrowsButton onClick={() => disband()}>Dissolver</CrowsButton>
              ) : null}
              <CrowsButton onClick={() => leave()}>Sair</CrowsButton>
            </>
          ) : null}
          <CrowsButton
            variant="primary"
            onClick={() => {
              if (!armed.current) return;
              close();
            }}
          >
            Fechar
          </CrowsButton>
        </div>
      </CrowsWindow>
    </CrowsScreen>
  );
}
