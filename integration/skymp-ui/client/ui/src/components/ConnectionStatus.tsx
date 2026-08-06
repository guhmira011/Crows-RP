import type { ConnectionStatus } from "../types";

const LABELS: Record<ConnectionStatus, string> = {
  connecting: "CONECTANDO",
  online: "ONLINE",
  degraded: "CONEXÃO INSTÁVEL",
  offline: "OFFLINE",
};

export function ConnectionStatus({ status }: { status: ConnectionStatus }) {
  return (
    <div className={`crows-connection crows-connection--${status}`} data-testid="connection-status">
      {LABELS[status]}
    </div>
  );
}
