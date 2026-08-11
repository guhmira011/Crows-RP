import { ReferenceOrigin } from "./interaction-types";

export interface OriginMeta {
  origin: ReferenceOrigin;
  ownerActorId?: number;
  baseId?: number;
  createdAt: number;
  note?: string;
}

const PROP = "private.crowsLootOrigin";

/**
 * Registry in-memory + propriedade privada no form (quando mp.set disponível).
 * Sobrevive a restart apenas se o changeform persistir a propriedade privada
 * (SkyMP save); o mapa em memória cobre a sessão corrente.
 */
export class ReferenceOriginRegistry {
  private readonly map = new Map<number, OriginMeta>();

  constructor(
    private readonly mp?: {
      get?: (formId: number, prop: string) => unknown;
      set?: (formId: number, prop: string, value: unknown) => void;
    },
  ) {}

  mark(
    formId: number,
    origin: ReferenceOrigin,
    extra?: Omit<Partial<OriginMeta>, "origin" | "createdAt">,
  ): void {
    const meta: OriginMeta = {
      origin,
      createdAt: Date.now(),
      ...extra,
    };
    this.map.set(Number(formId), meta);
    try {
      this.mp?.set?.(Number(formId), PROP, meta);
    } catch {
      // propriedade pode falhar se form inválido
    }
  }

  markServerSpawned(
    formId: number,
    extra?: Omit<Partial<OriginMeta>, "origin" | "createdAt">,
  ): void {
    this.mark(formId, ReferenceOrigin.ServerSpawnedItem, extra);
  }

  markPlayerDropped(
    formId: number,
    extra?: Omit<Partial<OriginMeta>, "origin" | "createdAt">,
  ): void {
    this.mark(formId, ReferenceOrigin.PlayerDroppedItem, extra);
  }

  get(formId: number): OriginMeta | undefined {
    const id = Number(formId);
    const cached = this.map.get(id);
    if (cached) return cached;
    try {
      const raw = this.mp?.get?.(id, PROP) as OriginMeta | null | undefined;
      if (raw && raw.origin) {
        this.map.set(id, raw);
        return raw;
      }
    } catch {
      // ignore
    }
    return undefined;
  }

  resolveOrigin(formId: number): ReferenceOrigin | null {
    return this.get(formId)?.origin ?? null;
  }

  forget(formId: number): void {
    this.map.delete(Number(formId));
  }
}
