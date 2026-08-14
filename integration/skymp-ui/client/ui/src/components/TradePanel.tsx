import { useEffect, useMemo, useState } from "react";
import type { TradeInventoryItem, TradeOfferItem } from "../../../../shared/HudPayloads";
import { GOLD_ITEM_ID } from "../../../../shared/HudPayloads";
import {
  CrowsButton,
  CrowsConfirmDialog,
  CrowsDivider,
  CrowsEmptyState,
  CrowsHeader,
  CrowsModal,
  CrowsNotice,
  CrowsScreen,
  CrowsTabs,
  CrowsTitle,
  CrowsWindow,
} from "../design-system/components";
import {
  availableQuantity,
  canAddItem,
  cancelReasonMessage,
  filterInventoryByTab,
  formatStat,
  goldFromInventory,
  inventoryWeight,
  isEditingLocked,
  itemLabel,
  offerGoldQuantity,
  offerItemsWithoutGold,
  terminalMessage,
  type InventoryTab,
} from "../trade/tradeLogic";
import { useTradeStore } from "../trade/tradeStore";

function formatQty(n: number): string {
  return n.toLocaleString("pt-BR");
}

const TABS: { id: InventoryTab; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "weapons", label: "Armas" },
  { id: "armor", label: "Armaduras" },
  { id: "potions", label: "Poções" },
  { id: "other", label: "Outros" },
];

function OfferList({
  items,
  gold,
  mine,
  locked,
  selectedId,
  onSelect,
  onRemove,
}: {
  items: TradeOfferItem[];
  gold: number;
  mine: boolean;
  locked: boolean;
  selectedId?: string | null;
  onSelect?: (itemId: string) => void;
  onRemove: (itemId: string) => void;
}) {
  const rows = offerItemsWithoutGold(items);
  const empty = gold <= 0 && rows.length === 0;
  return (
    <div className="crows-list crows-list--offer crows-trade__offer">
      <div className="crows-list__head">
        <span>Nome</span>
        <span className="crows-list__num">Qtd</span>
        <span />
      </div>
      <div className="crows-list__body">
        {gold > 0 ? (
          <div
            className={`crows-list__row${selectedId === GOLD_ITEM_ID ? " is-selected" : ""}`}
            onClick={() => onSelect?.(GOLD_ITEM_ID)}
          >
            <span className="crows-list__name">Ouro</span>
            <span className="crows-list__num">{formatQty(gold)}</span>
            {mine && !locked ? (
              <button type="button" aria-label="Remover ouro" onClick={() => onRemove(GOLD_ITEM_ID)}>
                ×
              </button>
            ) : (
              <span />
            )}
          </div>
        ) : null}
        {rows.map((item) => (
          <div
            key={item.itemId}
            className={`crows-list__row${selectedId === item.itemId ? " is-selected" : ""}`}
            onClick={() => onSelect?.(item.itemId)}
          >
            <span className="crows-list__name">{itemLabel(item)}</span>
            <span className="crows-list__num">×{formatQty(item.quantity)}</span>
            {mine && !locked ? (
              <button type="button" aria-label={`Remover ${itemLabel(item)}`} onClick={() => onRemove(item.itemId)}>
                ×
              </button>
            ) : (
              <span />
            )}
          </div>
        ))}
        {empty ? <CrowsEmptyState>Nenhum item na oferta</CrowsEmptyState> : null}
      </div>
    </div>
  );
}

export function TradePanel() {
  const session = useTradeStore((s) => s.session);
  const view = useTradeStore((s) => s.view);
  const pendingAction = useTradeStore((s) => s.pendingAction);
  const error = useTradeStore((s) => s.error);
  const banner = useTradeStore((s) => s.banner);
  const modal = useTradeStore((s) => s.modal);
  const selectedItem = useTradeStore((s) => s.selectedItem);
  const selectedQuantity = useTradeStore((s) => s.selectedQuantity);
  const setQuantity = useTradeStore((s) => s.setQuantity);
  const openQuantity = useTradeStore((s) => s.openQuantity);
  const openConfirmReview = useTradeStore((s) => s.openConfirmReview);
  const openCancelConfirm = useTradeStore((s) => s.openCancelConfirm);
  const closeModal = useTradeStore((s) => s.closeModal);
  const accept = useTradeStore((s) => s.accept);
  const decline = useTradeStore((s) => s.decline);
  const addSelected = useTradeStore((s) => s.addSelected);
  const removeFromOffer = useTradeStore((s) => s.removeFromOffer);
  const confirmVisible = useTradeStore((s) => s.confirmVisible);
  const cancelSession = useTradeStore((s) => s.cancelSession);
  const close = useTradeStore((s) => s.close);
  const refresh = useTradeStore((s) => s.refresh);

  const [tab, setTab] = useState<InventoryTab>("all");
  const [selectedInvId, setSelectedInvId] = useState<string | null>(null);
  const [selectedOfferId, setSelectedOfferId] = useState<string | null>(null);

  const open = view !== "closed" && session != null;
  const locked = isEditingLocked(session?.state) || Boolean(pendingAction) || view === "settling";

  const inventoryRows = useMemo(
    () => filterInventoryByTab(session?.myInventory, tab),
    [session?.myInventory, tab],
  );

  useEffect(() => {
    if (!open || !session) return;
    if (session.state !== "PENDING" && session.state !== "NEGOTIATING") return;
    const t = window.setInterval(() => refresh(), 1500);
    return () => window.clearInterval(t);
  }, [open, session?.sessionId, session?.state, refresh]);

  useEffect(() => {
    if (view !== "completed" && view !== "cancelled" && view !== "expired" && view !== "failed") return;
    const t = window.setTimeout(() => close(), 2200);
    return () => window.clearTimeout(t);
  }, [view, close]);

  useEffect(() => {
    if (!open || !session) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        if (modal !== "none") {
          closeModal();
          return;
        }
        if (view === "negotiating" || view === "waiting") {
          openCancelConfirm();
          return;
        }
        if (view === "invite") {
          decline();
          return;
        }
        if (view === "settling") return;
        close();
        return;
      }
      if (view !== "negotiating" || modal !== "none") return;
      if (ev.key === "Tab") {
        ev.preventDefault();
        openCancelConfirm();
        return;
      }
      if (ev.key === "f" || ev.key === "F") {
        ev.preventDefault();
        openConfirmReview();
        return;
      }
      if (ev.key === "e" || ev.key === "E") {
        ev.preventDefault();
        const item = inventoryRows.find((i) => i.itemId === selectedInvId);
        if (item) openQuantity(item);
        return;
      }
      if (ev.key === "r" || ev.key === "R") {
        ev.preventDefault();
        const offerId =
          selectedOfferId ||
          (offerGoldQuantity(session.myOffer) > 0 ? GOLD_ITEM_ID : session.myOffer[0]?.itemId);
        if (offerId) removeFromOffer(offerId);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    open,
    session,
    modal,
    view,
    closeModal,
    openCancelConfirm,
    decline,
    close,
    openConfirmReview,
    inventoryRows,
    selectedInvId,
    selectedOfferId,
    openQuantity,
    removeFromOffer,
  ]);

  if (!open || !session) return null;

  const otherName = session.otherPlayer?.name || "Jogador";
  const myName = session.me?.name || "Você";
  const goldItem = goldFromInventory(session.myInventory);
  const goldAvailable = goldItem ? availableQuantity(goldItem) : 0;
  const myGoldOffer = offerGoldQuantity(session.myOffer);
  const theirGoldOffer = offerGoldQuantity(session.theirOffer);
  const busy = Boolean(pendingAction);
  const settling = session.state === "SETTLING";
  const weight = inventoryWeight(session.myInventory);

  if (view === "invite") {
    return (
      <CrowsScreen testId="trade-invite" label="Convite de troca">
        <CrowsWindow variant="compact">
          <CrowsHeader>
            <p className="crows-eyebrow">Troca</p>
            <CrowsTitle size="lg">{otherName} quer negociar</CrowsTitle>
            <CrowsDivider />
          </CrowsHeader>
          {error ? <CrowsNotice tone="error">{error}</CrowsNotice> : null}
          <div className="crows-footer">
            <CrowsButton disabled={busy} onClick={() => decline()}>
              Recusar
            </CrowsButton>
            <CrowsButton variant="primary" disabled={busy} onClick={() => accept()}>
              Aceitar
            </CrowsButton>
          </div>
        </CrowsWindow>
      </CrowsScreen>
    );
  }

  if (view === "waiting") {
    return (
      <CrowsScreen testId="trade-waiting" label="Aguardando troca">
        <CrowsWindow variant="compact">
          <CrowsHeader>
            <p className="crows-eyebrow">Troca</p>
            <CrowsTitle size="lg">Aguardando {otherName}</CrowsTitle>
            <CrowsDivider />
          </CrowsHeader>
          {error ? <CrowsNotice tone="error">{error}</CrowsNotice> : null}
          <div className="crows-footer">
            <CrowsButton disabled={busy} onClick={() => openCancelConfirm()}>
              Cancelar
            </CrowsButton>
          </div>
          {modal === "cancelConfirm" ? (
            <CrowsConfirmDialog
              testId="trade-cancel-confirm"
              title="Cancelar esta troca?"
              busy={busy}
              onBack={closeModal}
              onConfirm={() => cancelSession()}
              confirmLabel="Cancelar troca"
            >
              <p className="crows-muted">As reservas serão liberadas.</p>
            </CrowsConfirmDialog>
          ) : null}
        </CrowsWindow>
      </CrowsScreen>
    );
  }

  if (view === "completed" || view === "cancelled" || view === "expired" || view === "failed") {
    return (
      <CrowsScreen testId="trade-terminal" label="Resultado da troca">
        <CrowsWindow variant="compact">
          <CrowsHeader>
            <p className="crows-eyebrow">Troca</p>
            <CrowsTitle size="lg">
              {view === "cancelled" ? cancelReasonMessage(session.cancelReason) : terminalMessage(session)}
            </CrowsTitle>
            <CrowsDivider />
          </CrowsHeader>
        </CrowsWindow>
      </CrowsScreen>
    );
  }

  const pickInventory = (item: TradeInventoryItem) => {
    setSelectedInvId(item.itemId);
    setSelectedOfferId(null);
  };

  return (
    <CrowsScreen testId="trade-panel" label="Troca">
      <CrowsWindow variant="screen">
        <CrowsHeader>
          <CrowsTitle>Troca</CrowsTitle>
          <CrowsDivider />
          <div className="crows-trade__status-row">
            <span className={`crows-status${session.myConfirmed ? " is-on" : ""}`}>
              {myName}: {session.myConfirmed ? "Confirmado" : "Não confirmado"}
            </span>
            <span className={`crows-status${session.theirConfirmed ? " is-on" : ""}`}>
              {otherName}: {session.theirConfirmed ? "Confirmado" : "Aguardando"}
            </span>
          </div>
        </CrowsHeader>

        <div className="crows-window__body crows-trade">
          {banner ? <CrowsNotice>{banner}</CrowsNotice> : null}
          {error ? <CrowsNotice tone="error">{error}</CrowsNotice> : null}
          {settling ? <CrowsNotice>Finalizando troca...</CrowsNotice> : null}

          <div className="crows-trade__parties">
            <section className="crows-trade__party">
              <h3 className="crows-trade__party-name">{myName}</h3>
              <CrowsDivider />
              <p className="crows-trade__col-label">Sua oferta</p>
              <OfferList
                items={session.myOffer}
                gold={myGoldOffer}
                mine
                locked={locked}
                selectedId={selectedOfferId}
                onSelect={setSelectedOfferId}
                onRemove={(id) => removeFromOffer(id)}
              />
            </section>
            <section className="crows-trade__party">
              <h3 className="crows-trade__party-name">{otherName}</h3>
              <CrowsDivider />
              <p className="crows-trade__col-label">Oferta de {otherName}</p>
              <OfferList
                items={session.theirOffer}
                gold={theirGoldOffer}
                mine={false}
                locked
                onRemove={() => undefined}
              />
            </section>
          </div>

          <CrowsDivider />

          <section className="crows-trade__inv">
            <CrowsTitle size="md" as="h3">
              Inventário
            </CrowsTitle>
            <CrowsTabs tabs={TABS} value={tab} onChange={(id) => setTab(id as InventoryTab)} />
            <div className="crows-list">
              <div className="crows-list__head">
                <span>Nome</span>
                <span className="crows-list__num">Qtd</span>
                <span className="crows-list__num">Peso</span>
                <span className="crows-list__num">Valor</span>
              </div>
              <div className="crows-list__body">
                {goldItem ? (
                  <button
                    type="button"
                    className={`crows-list__row${selectedInvId === GOLD_ITEM_ID ? " is-selected" : ""}`}
                    disabled={locked || !canAddItem(goldItem, 1)}
                    onClick={() => pickInventory(goldItem)}
                    onDoubleClick={() => openQuantity(goldItem)}
                  >
                    <span className="crows-list__name">Ouro</span>
                    <span className="crows-list__num">{formatQty(goldAvailable)}</span>
                    <span className="crows-list__num">—</span>
                    <span className="crows-list__num">1</span>
                  </button>
                ) : null}
                {inventoryRows.map((item) => {
                  const blocked = locked || !canAddItem(item, 1);
                  return (
                    <button
                      key={item.itemId}
                      type="button"
                      className={`crows-list__row${blocked ? " is-disabled" : ""}${
                        selectedInvId === item.itemId ? " is-selected" : ""
                      }`}
                      disabled={blocked}
                      onClick={() => pickInventory(item)}
                      onDoubleClick={() => openQuantity(item)}
                    >
                      <span className="crows-list__name">
                        {itemLabel(item)}
                        {item.reservedQuantity > 0 ? `  · reservado ×${formatQty(item.reservedQuantity)}` : ""}
                        {!item.tradable ? "  · bloqueado" : ""}
                      </span>
                      <span className="crows-list__num">{formatQty(item.quantity)}</span>
                      <span className="crows-list__num">{formatStat(item.weight)}</span>
                      <span className="crows-list__num">{formatStat(item.baseValue)}</span>
                    </button>
                  );
                })}
                {!goldItem && inventoryRows.length === 0 ? (
                  <CrowsEmptyState>Nenhum item nesta categoria</CrowsEmptyState>
                ) : null}
              </div>
            </div>
            <div className="crows-trade__meta">
              <span>Peso {formatStat(weight)}</span>
              <span>Ouro {formatQty(goldAvailable)}</span>
            </div>
          </section>

          <div className="crows-footer">
            <div className="crows-footer__group">
              <CrowsButton
                kbd="E"
                disabled={locked || !selectedInvId}
                onClick={() => {
                  const item =
                    selectedInvId === GOLD_ITEM_ID
                      ? goldItem
                      : inventoryRows.find((i) => i.itemId === selectedInvId);
                  if (item) openQuantity(item);
                }}
              >
                Adicionar
              </CrowsButton>
              <CrowsButton
                kbd="R"
                disabled={locked || session.myOffer.length + (myGoldOffer > 0 ? 1 : 0) <= 0}
                onClick={() => {
                  const offerId =
                    selectedOfferId ||
                    (myGoldOffer > 0 ? GOLD_ITEM_ID : session.myOffer[0]?.itemId);
                  if (offerId) removeFromOffer(offerId);
                }}
              >
                Remover
              </CrowsButton>
            </div>
            <div className="crows-footer__group">
              <CrowsButton kbd="TAB" disabled={busy || settling} onClick={() => openCancelConfirm()}>
                Cancelar
              </CrowsButton>
              <CrowsButton
                kbd="F"
                variant="primary"
                disabled={locked || session.myConfirmed || settling}
                onClick={() => openConfirmReview()}
              >
                {session.myConfirmed ? "Confirmado" : "Confirmar"}
              </CrowsButton>
            </div>
          </div>
        </div>

        {busy ? <div className="crows-loading">Carregando...</div> : null}

        {modal === "quantity" && selectedItem ? (
          <CrowsModal testId="trade-qty" title="Adicionar quantidade">
            <p className="crows-trade__col-label">{itemLabel(selectedItem)}</p>
            <p className="crows-muted">Disponível: {formatQty(availableQuantity(selectedItem))}</p>
            <div className="crows-qty">
              <CrowsButton onClick={() => setQuantity(selectedQuantity - 1)}>−</CrowsButton>
              <input
                className="crows-input"
                type="number"
                min={1}
                max={availableQuantity(selectedItem)}
                value={selectedQuantity}
                onChange={(e) => setQuantity(Number(e.target.value))}
              />
              <CrowsButton onClick={() => setQuantity(selectedQuantity + 1)}>+</CrowsButton>
              <CrowsButton onClick={() => setQuantity(availableQuantity(selectedItem))}>Max</CrowsButton>
            </div>
            <div className="crows-modal__actions">
              <CrowsButton onClick={closeModal}>Voltar</CrowsButton>
              <CrowsButton variant="primary" disabled={busy} onClick={() => addSelected()}>
                Adicionar
              </CrowsButton>
            </div>
          </CrowsModal>
        ) : null}

        {modal === "confirmReview" ? (
          <CrowsConfirmDialog
            testId="trade-confirm-review"
            title="Confirmar troca?"
            busy={busy}
            onBack={closeModal}
            onConfirm={() => confirmVisible()}
          >
            <p className="crows-trade__col-label">Você entrega</p>
            <OfferList items={session.myOffer} gold={myGoldOffer} mine={false} locked onRemove={() => undefined} />
            <p className="crows-trade__col-label">Você recebe</p>
            <OfferList items={session.theirOffer} gold={theirGoldOffer} mine={false} locked onRemove={() => undefined} />
          </CrowsConfirmDialog>
        ) : null}

        {modal === "cancelConfirm" ? (
          <CrowsConfirmDialog
            testId="trade-cancel-confirm"
            title="Cancelar esta troca?"
            busy={busy}
            confirmLabel="Cancelar troca"
            onBack={closeModal}
            onConfirm={() => cancelSession()}
          >
            <p className="crows-muted">As reservas serão liberadas. A troca continua ativa até o servidor confirmar.</p>
          </CrowsConfirmDialog>
        ) : null}
      </CrowsWindow>
    </CrowsScreen>
  );
}
