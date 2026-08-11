export interface StructuredLootLog {
  event: string;
  playerId?: number;
  referenceId?: string;
  baseId?: string;
  itemId?: string;
  count?: number;
  interactionType?: string;
  reason?: string;
  [key: string]: unknown;
}

export type LogFn = (message: string) => void;

export class LootAuditLogger {
  private readonly last = new Map<string, number>();

  constructor(
    private readonly log: LogFn,
    private readonly repeatCooldownMs: number,
  ) {}

  emit(payload: StructuredLootLog, force = false): void {
    const key = [
      payload.event,
      payload.playerId ?? "",
      payload.referenceId ?? "",
      payload.itemId ?? "",
      payload.reason ?? "",
    ].join("|");
    const now = Date.now();
    const prev = this.last.get(key) || 0;
    if (!force && now - prev < this.repeatCooldownMs) {
      return;
    }
    this.last.set(key, now);
    this.log(JSON.stringify(payload));
  }
}
