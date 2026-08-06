export function LatencyIndicator({ latencyMs }: { latencyMs: number | null }) {
  let cls = "crows-latency";
  let text = "-- ms";
  if (latencyMs !== null) {
    text = `${latencyMs} ms`;
    if (latencyMs <= 80) cls += " crows-latency--good";
    else if (latencyMs <= 180) cls += " crows-latency--mid";
    else cls += " crows-latency--bad";
  }

  return (
    <div className={cls} data-testid="latency">
      {text}
    </div>
  );
}
