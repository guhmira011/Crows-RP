import { useEffect, useState } from "react";
import { HUD_LIMITS, type UiNotification } from "../../../../shared/HudPayloads";
import { useHudStore } from "../store/hudStore";

function Toast({
  item,
  onDone,
}: {
  item: UiNotification;
  onDone: (id: string) => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const duration =
    item.sticky && item.type === "error"
      ? null
      : item.durationMs ?? HUD_LIMITS.notificationDefaultDurationMs;

  useEffect(() => {
    if (duration === null) return;
    const t1 = window.setTimeout(() => setLeaving(true), duration);
    const t2 = window.setTimeout(() => onDone(item.id), duration + 150);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [duration, item.id, onDone]);

  return (
    <div
      className={`crows-toast crows-toast--${item.type}${leaving ? " crows-toast--out" : ""}`}
      data-testid={`toast-${item.id}`}
    >
      {item.title ? <div className="crows-toast__title">{item.title}</div> : null}
      <div className="crows-toast__message">{item.message}</div>
    </div>
  );
}

export function NotificationStack() {
  const notifications = useHudStore((s) => s.notifications);
  const clearNotification = useHudStore((s) => s.clearNotification);
  const enabled = useHudStore((s) => s.features.notifications);

  if (!enabled) return null;

  return (
    <div className="crows-notifications" data-testid="notification-stack">
      {notifications.map((n) => (
        <Toast key={n.id} item={n} onDone={clearNotification} />
      ))}
    </div>
  );
}
