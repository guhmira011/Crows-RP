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
  get: ((formId: number, prop: string) => unknown) | undefined,
  formId: number,
): InventorySnapshot {
  try {
    const raw = get?.(formId, "inventory");
    return cloneInventory(raw ?? { entries: [] });
  } catch {
    return { entries: [] };
  }
}

export function writeInventory(
  set: ((formId: number, prop: string, value: unknown) => void) | undefined,
  formId: number,
  snapshot: InventorySnapshot,
): void {
  if (!set) throw new Error("mp.set unavailable");
  set(formId, "inventory", cloneInventory(snapshot));
}
