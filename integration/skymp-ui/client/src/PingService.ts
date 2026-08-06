import {
  PING_INTERVAL_MS,
  PING_MAX_PENDING,
  PING_MOVING_AVERAGE_SIZE,
  PING_TIMEOUT_MS,
  classifyLatency,
  LOG_PREFIX,
} from "./constants";
import type { ConnectionStatus } from "./types";

type PendingPing = {
  nonce: string;
  sentAt: number;
};

export type PingSendFn = (payload: { nonce: string; clientSentAt: number }) => void;

export type PingStatusListener = (update: {
  latencyMs: number | null;
  connectionStatus: ConnectionStatus;
}) => void;

/**
 * Mede RTT real cliente ↔ servidor.
 * Não confia em timestamp do servidor — só no nonce + tempo local.
 */
export class PingService {
  private pending = new Map<string, PendingPing>();
  private samples: number[] = [];
  private consecutiveTimeouts = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private skympConnected = true;
  private nowFn: () => number;

  constructor(
    private readonly sendPing: PingSendFn,
    private readonly onStatus: PingStatusListener,
    private readonly log: (msg: string) => void = (m) => console.log(`${LOG_PREFIX.PING} ${m}`),
    nowFn?: () => number,
  ) {
    this.nowFn = nowFn ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), PING_INTERVAL_MS);
    this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.pending.clear();
  }

  setSkympConnected(connected: boolean): void {
    if (this.skympConnected === connected) return;
    this.skympConnected = connected;
    if (!connected) {
      this.pending.clear();
      this.consecutiveTimeouts = 3;
      this.onStatus({ latencyMs: null, connectionStatus: "offline" });
    } else {
      this.consecutiveTimeouts = 0;
      this.onStatus({ latencyMs: this.average(), connectionStatus: "connecting" });
    }
  }

  handlePong(nonce: string): void {
    const pending = this.pending.get(nonce);
    if (!pending) {
      this.log(`discard unknown pong nonce=${nonce}`);
      return;
    }
    this.pending.delete(nonce);
    const rtt = Math.round(this.nowFn() - pending.sentAt);
    if (rtt < 0 || rtt > 60_000) {
      this.log(`discard absurd rtt=${rtt}`);
      return;
    }
    this.consecutiveTimeouts = 0;
    this.samples.push(rtt);
    if (this.samples.length > PING_MOVING_AVERAGE_SIZE) this.samples.shift();
    const avg = this.average();
    const status = this.resolveStatus(avg);
    this.onStatus({ latencyMs: avg, connectionStatus: status });
  }

  /** Exposto para testes. */
  average(): number | null {
    if (this.samples.length === 0) return null;
    const sum = this.samples.reduce((a, b) => a + b, 0);
    return Math.round(sum / this.samples.length);
  }

  getPendingCount(): number {
    return this.pending.size;
  }

  /** Força verificação de timeouts (testes / tick). */
  tick(): void {
    const now = this.nowFn();
    for (const [nonce, p] of [...this.pending]) {
      if (now - p.sentAt > PING_TIMEOUT_MS) {
        this.pending.delete(nonce);
        this.consecutiveTimeouts += 1;
        this.log(`ping timeout nonce=${nonce} consecutive=${this.consecutiveTimeouts}`);
        if (this.consecutiveTimeouts >= 3) {
          this.onStatus({ latencyMs: null, connectionStatus: "offline" });
        } else {
          this.onStatus({
            latencyMs: this.average(),
            connectionStatus: this.resolveStatus(this.average()),
          });
        }
      }
    }

    if (!this.skympConnected) return;
    if (this.pending.size >= PING_MAX_PENDING) return;

    const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const clientSentAt = this.nowFn();
    this.pending.set(nonce, { nonce, sentAt: clientSentAt });
    this.sendPing({ nonce, clientSentAt });
  }

  private resolveStatus(avg: number | null): ConnectionStatus {
    if (!this.skympConnected || this.consecutiveTimeouts >= 3) return "offline";
    if (avg === null) return "connecting";
    return classifyLatency(avg);
  }
}
