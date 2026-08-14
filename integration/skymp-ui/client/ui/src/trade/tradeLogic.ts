import { GOLD_ITEM_ID, type TradeInventoryItem, type TradeSnapshot } from "../../../../shared/HudPayloads";

export { GOLD_ITEM_ID };

export const TRADE_ERROR_MESSAGES: Record<string, string> = {
  ITEM_NOT_TRADEABLE: "Este item não pode ser negociado.",
  INSUFFICIENT_AVAILABLE_QUANTITY: "Você não possui essa quantidade disponível.",
  STALE_TRADE_REVISION: "A oferta mudou. Revise novamente.",
  TRADE_EXPIRED: "Esta troca expirou.",
  TRADE_ALREADY_ACTIVE: "Você já está em uma troca.",
  TRADE_INVITE_UNDELIVERED: "Não foi possível convidar o jogador. Tente novamente.",
  ITEM_NOT_REGISTERED: "Este item não pode ser negociado (catálogo).",
  ITEM_DISABLED: "Este item está desabilitado para troca.",
  TRADE_NOT_PARTICIPANT: "Esta troca não pertence a você.",
  TRADE_NOT_FOUND: "Troca não encontrada.",
  TRADE_SELF_DENIED: "Você não pode negociar consigo mesmo.",
  TRADE_INVALID_STATE: "Esta troca não aceita essa ação agora.",
  TRADE_ALREADY_COMPLETED: "A troca já foi concluída.",
  TRADE_CANNOT_CANCEL_SETTLING: "A troca está sendo finalizada.",
  TRADE_TARGET_NOT_PLAYER: "Olhe para um jogador e pressione E para negociar.",
  INVALID_QUANTITY: "Quantidade inválida.",
  QUANTITY_LIMIT: "Quantidade excede o limite.",
};

export type TradeView =
  | "closed"
  | "invite"
  | "waiting"
  | "negotiating"
  | "settling"
  | "completed"
  | "cancelled"
  | "expired"
  | "failed";

export function mapTradeError(code: string | null | undefined): string {
  if (!code) return "Não foi possível concluir a troca.";
  return TRADE_ERROR_MESSAGES[code] || "Não foi possível concluir a troca.";
}

export function availableQuantity(item: Pick<TradeInventoryItem, "quantity" | "reservedQuantity" | "availableQuantity">): number {
  if (typeof item.availableQuantity === "number") return Math.max(0, item.availableQuantity);
  return Math.max(0, Number(item.quantity || 0) - Number(item.reservedQuantity || 0));
}

export function canAddItem(item: TradeInventoryItem, quantity = 1): boolean {
  if (!item.tradable) return false;
  return availableQuantity(item) >= quantity && quantity >= 1;
}

export function clampQuantity(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  const n = Math.floor(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

export function isEditingLocked(state: string | null | undefined): boolean {
  return state === "SETTLING" || state === "COMPLETED" || state === "CANCELLED" || state === "EXPIRED" || state === "FAILED";
}

export function viewFromSnapshot(snap: TradeSnapshot | null): TradeView {
  if (!snap) return "closed";
  if (snap.state === "PENDING") {
    return snap.me && snap.characterBId && snap.me.characterId === snap.characterBId ? "invite" : "waiting";
  }
  if (snap.state === "NEGOTIATING") return "negotiating";
  if (snap.state === "SETTLING") return "settling";
  if (snap.state === "COMPLETED") return "completed";
  if (snap.state === "CANCELLED") return "cancelled";
  if (snap.state === "EXPIRED") return "expired";
  if (snap.state === "FAILED") return "failed";
  return "closed";
}

export function shouldInvalidateConfirm(prev: TradeSnapshot | null, next: TradeSnapshot): boolean {
  if (!prev) return false;
  return prev.revision < next.revision && prev.myConfirmed === true && next.myConfirmed === false;
}

export function goldFromInventory(items: TradeInventoryItem[] | null | undefined, goldItemId = GOLD_ITEM_ID): TradeInventoryItem | null {
  if (!items) return null;
  return items.find((i) => i.itemId === goldItemId || i.isGold) || null;
}

export function inventoryForTradeGrid(items: TradeInventoryItem[] | null | undefined, goldItemId = GOLD_ITEM_ID): TradeInventoryItem[] {
  if (!items) return [];
  return items.filter((i) => i.itemId !== goldItemId && !i.isGold);
}

export type InventoryTab = "all" | "weapons" | "armor" | "potions" | "other";

const WEAPON_RE = /sword|blade|bow|axe|dagger|mace|warhammer|staff|arrow|greatsword|crossbow|espada|arco|machado|adaga|maça|maca|cajado|flecha/i;
const ARMOR_RE = /armor|helmet|boots|gauntlet|shield|cuirass|greaves|hood|robe|circlet|armadura|elmo|botas|escudo|capacete|luva/i;
const POTION_RE = /potion|poison|elixir|poção|pocao|veneno/i;

export function itemCategory(item: { displayName?: string | null; itemId: string; isGold?: boolean | null }): InventoryTab {
  if (item.isGold) return "other";
  const label = `${item.displayName || ""} ${item.itemId}`;
  if (WEAPON_RE.test(label)) return "weapons";
  if (ARMOR_RE.test(label)) return "armor";
  if (POTION_RE.test(label)) return "potions";
  return "other";
}

export function filterInventoryByTab(
  items: TradeInventoryItem[] | null | undefined,
  tab: InventoryTab,
): TradeInventoryItem[] {
  const list = inventoryForTradeGrid(items);
  if (tab === "all") return list;
  return list.filter((i) => itemCategory(i) === tab);
}

export function formatStat(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
}

export function inventoryWeight(items: TradeInventoryItem[] | null | undefined): number {
  if (!items) return 0;
  return items.reduce((sum, item) => {
    const w = typeof item.weight === "number" ? item.weight : 0;
    return sum + w * Math.max(0, Number(item.quantity || 0));
  }, 0);
}

export function offerGoldQuantity(offer: { itemId: string; quantity: number; isGold?: boolean | null }[], goldItemId = GOLD_ITEM_ID): number {
  return offer
    .filter((i) => i.itemId === goldItemId || i.isGold)
    .reduce((sum, i) => sum + Number(i.quantity || 0), 0);
}

export function offerItemsWithoutGold<T extends { itemId: string; isGold?: boolean | null }>(
  offer: T[],
  goldItemId = GOLD_ITEM_ID,
): T[] {
  return offer.filter((i) => i.itemId !== goldItemId && !i.isGold);
}

export function itemLabel(item: { displayName?: string | null; itemId: string }): string {
  return (item.displayName && item.displayName.trim()) || item.itemId;
}

export function cancelReasonMessage(reason: string | null | undefined): string {
  switch (reason) {
    case "DECLINED":
      return "Trade recusado.";
    case "DISCONNECT":
      return "O outro jogador desconectou.";
    case "EXPIRED":
      return "A troca expirou.";
    case "SETTLEMENT_FAILED":
      return "Não foi possível concluir a troca.";
    case "CANCELLED_BY_PARTICIPANT":
      return "Trade cancelado.";
    default:
      return "Trade cancelado.";
  }
}

export function terminalMessage(snap: TradeSnapshot): string {
  if (snap.state === "COMPLETED") return "Troca concluída.";
  if (snap.state === "EXPIRED") return "A troca expirou.";
  if (snap.state === "FAILED") return "Não foi possível concluir a troca.";
  return cancelReasonMessage(snap.cancelReason);
}

export function confirmPayload(revision: number): { revision: number } {
  return { revision };
}
