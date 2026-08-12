import type { InventorySnapshot } from "./types";

/** Deep-enough clone of SkyMP inventory — preserves all entry fields. */
export function cloneInventory(raw: unknown): InventorySnapshot {
  if (typeof structuredClone === "function") {
    try {
      const cloned = structuredClone(raw) as { entries?: unknown[] } | null;
      if (cloned && Array.isArray(cloned.entries)) {
        return {
          entries: cloned.entries.map((e) =>
            e && typeof e === "object"
              ? ({ ...(e as Record<string, unknown>) } as Record<string, unknown>)
              : ({} as Record<string, unknown>),
          ),
        };
      }
    } catch {
      // fall through
    }
  }

  const inv = raw as { entries?: unknown[] } | null | undefined;
  const entries = Array.isArray(inv?.entries) ? inv!.entries! : [];
  return {
    entries: entries.map((e) => {
      if (!e || typeof e !== "object") return {} as Record<string, unknown>;
      return { ...(e as Record<string, unknown>) };
    }),
  };
}

export function readInventory(
  mpOrGet:
    | { get?: (formId: number, propertyName: string) => unknown }
    | ((formId: number, prop: string) => unknown)
    | undefined,
  formId: number,
): InventorySnapshot {
  try {
    const raw =
      typeof mpOrGet === "function"
        ? mpOrGet(formId, "inventory")
        : mpOrGet?.get?.(formId, "inventory");
    return cloneInventory(raw ?? { entries: [] });
  } catch {
    return { entries: [] };
  }
}

/**
 * Write inventory via mp.set. Prefer passing the mp object (not mp.set)
 * so native SkyMP bindings keep their receiver — unbound mp.set throws
 * TypeError: Illegal invocation.
 */
export function writeInventory(
  mpOrSet:
    | { set?: (formId: number, propertyName: string, value: unknown) => void }
    | ((formId: number, prop: string, value: unknown) => void)
    | undefined,
  formId: number,
  snapshot: InventorySnapshot,
): void {
  const payload = cloneInventory(snapshot);
  if (!mpOrSet) throw new Error("mp.set unavailable");
  if (typeof mpOrSet === "function") {
    mpOrSet(formId, "inventory", payload);
    return;
  }
  if (!mpOrSet.set) throw new Error("mp.set unavailable");
  mpOrSet.set(formId, "inventory", payload);
}
