export type ConsumeResult = {
  valid: boolean;
  accountId: string;
  characterId: string;
  username: string;
};

export type ProfileLookup = {
  accountId: string;
  characterId: string;
  characterName: string;
  status: string;
};

export class GameTicketClient {
  constructor(
    private readonly apiBase: string,
    private readonly serviceKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async consume(ticket: string, serverId: string): Promise<ConsumeResult> {
    const res = await this.fetchImpl(`${this.apiBase}/internal/v1/game/tickets/consume`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Service-Key": this.serviceKey,
      },
      body: JSON.stringify({ ticket, serverId }),
    });
    if (!res.ok) {
      throw new Error(`consume_failed_${res.status}`);
    }
    return (await res.json()) as ConsumeResult;
  }

  async lookupProfile(profileId: number): Promise<ProfileLookup> {
    const res = await this.fetchImpl(`${this.apiBase}/internal/v1/profiles/${profileId}`, {
      headers: { "X-Service-Key": this.serviceKey },
    });
    if (!res.ok) {
      throw new Error(`lookup_failed_${res.status}`);
    }
    return (await res.json()) as ProfileLookup;
  }

  async pendingKicks(): Promise<{ characterIds: string[]; accountIds: string[] }> {
    const res = await this.fetchImpl(`${this.apiBase}/internal/v1/game/admin/pending-kicks`, {
      headers: { "X-Service-Key": this.serviceKey },
    });
    if (!res.ok) {
      throw new Error(`pending_kicks_failed_${res.status}`);
    }
    return (await res.json()) as { characterIds: string[]; accountIds: string[] };
  }
}
