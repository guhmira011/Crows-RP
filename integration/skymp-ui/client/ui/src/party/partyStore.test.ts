import { describe, expect, it, vi } from "vitest";
import { usePartyStore } from "./partyStore";

vi.mock("./partyApi", () => ({
  PartyApiClient: {
    accept: vi.fn(),
    decline: vi.fn(),
    get: vi.fn(),
    close: vi.fn(),
    leave: vi.fn(),
    kick: vi.fn(),
    promote: vi.fn(),
    disband: vi.fn(),
  },
}));

import { PartyApiClient } from "./partyApi";

const inviteSnap = {
  viewerCharacterId: "char-b",
  pendingInvite: {
    inviteId: "inv-1",
    inviterCharacterId: "char-a",
    inviterName: "Lucas",
    invitedCharacterId: "char-b",
    expiresAt: "2099-01-01T00:00:00Z",
    status: "PENDING",
  },
  members: [],
};

const partySnap = {
  partyId: "p-1",
  leaderCharacterId: "char-a",
  viewerCharacterId: "char-b",
  members: [
    { characterId: "char-a", displayName: "Lucas", role: "LEADER", online: true, joinedAt: "t" },
    { characterId: "char-b", displayName: "Bjorn", role: "MEMBER", online: true, joinedAt: "t" },
  ],
};

describe("partyStore", () => {
  it("opens invite modal from snapshot", () => {
    usePartyStore.setState({ snapshot: null, view: "closed", open: false, error: null, selectedCharacterId: null });
    expect(usePartyStore.getState().applySnapshot(inviteSnap)).toBe(true);
    expect(usePartyStore.getState().view).toBe("invite");
    expect(usePartyStore.getState().open).toBe(true);
    expect(usePartyStore.getState().snapshot?.pendingInvite?.inviterName).toBe("Lucas");
    expect(JSON.stringify(usePartyStore.getState().snapshot)).not.toMatch(/hp|health|magicka|stamina/i);
  });

  it("still opens invite when ids arrive as non-strings", () => {
    usePartyStore.setState({ snapshot: null, view: "closed", open: false, error: null, selectedCharacterId: null });
    expect(
      usePartyStore.getState().applySnapshot({
        viewerCharacterId: { toString: () => "char-b" },
        pendingInvite: {
          inviteId: { toString: () => "inv-1" },
          inviterCharacterId: "char-a",
          invitedCharacterId: "char-b",
          status: "PENDING",
        },
        members: [],
      }),
    ).toBe(true);
    expect(usePartyStore.getState().view).toBe("invite");
    expect(usePartyStore.getState().snapshot?.pendingInvite?.inviteId).toBe("inv-1");
  });

  it("accepts via api and then shows panel", () => {
    usePartyStore.setState({ snapshot: null, view: "closed", open: false, error: null, selectedCharacterId: null });
    usePartyStore.getState().applySnapshot(inviteSnap);
    expect(usePartyStore.getState().accept()).toBe(true);
    expect(PartyApiClient.accept).toHaveBeenCalledWith("inv-1");
    usePartyStore.getState().applySnapshot(partySnap);
    expect(usePartyStore.getState().view).toBe("panel");
    expect(usePartyStore.getState().snapshot?.members).toHaveLength(2);
  });
});
