import { HUD_LIMITS, type UiNotification } from "../../shared/HudPayloads";
import { UiEventNames } from "../../shared/UiEventNames";
import { validateNotification } from "../../shared/schemas";
import { LOG_PREFIX } from "./constants";
import type { NetworkUiBridge } from "./NetworkUiBridge";

/**
 * Fila de notificações no cliente (encaminha para UI).
 */
export class NotificationController {
  private visible: UiNotification[] = [];
  private pending: UiNotification[] = [];
  private recentKeys = new Map<string, number>();

  constructor(
    private readonly bridge: NetworkUiBridge,
    private readonly log: (msg: string) => void = (m) =>
      console.log(`${LOG_PREFIX.NOTIFICATION} ${m}`),
  ) {}

  show(notification: UiNotification): void {
    const check = validateNotification(notification);
    if (!check.ok) {
      this.log(`rejected error=${check.error}`);
      return;
    }
    const n = check.value;
    const key = `${n.type}|${n.title ?? ""}|${n.message}`;
    const last = this.recentKeys.get(key);
    const now = Date.now();
    if (last && now - last < 2_000) {
      this.log(`duplicate suppressed id=${n.id}`);
      return;
    }
    this.recentKeys.set(key, now);

    if (this.visible.length >= HUD_LIMITS.notificationMaxVisible) {
      this.pending.push(n);
      return;
    }
    this.pushVisible(n);
  }

  clear(id?: string): void {
    if (!id) {
      this.visible = [];
      this.pending = [];
      this.bridge.emitToUi(UiEventNames.NotificationClear, null);
      return;
    }
    this.visible = this.visible.filter((n) => n.id !== id);
    this.pending = this.pending.filter((n) => n.id !== id);
    this.bridge.emitToUi(UiEventNames.NotificationClear, id);
    this.drain();
  }

  onDismissed(id: string): void {
    this.visible = this.visible.filter((n) => n.id !== id);
    this.drain();
  }

  getVisible(): readonly UiNotification[] {
    return this.visible;
  }

  getPendingCount(): number {
    return this.pending.length;
  }

  private pushVisible(n: UiNotification): void {
    this.visible.push(n);
    this.bridge.emitToUi(UiEventNames.NotificationShow, n);
  }

  private drain(): void {
    while (
      this.visible.length < HUD_LIMITS.notificationMaxVisible &&
      this.pending.length > 0
    ) {
      const next = this.pending.shift();
      if (next) this.pushVisible(next);
    }
  }
}
