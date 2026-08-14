import { describe, expect, it, vi } from "vitest";
import { useInteractStore } from "./interactStore";

vi.mock("./tradeApi", () => ({
  TradeApiClient: {
    request: vi.fn(),
  },
}));

vi.mock("../party/partyApi", () => ({
  PartyApiClient: {
    request: vi.fn(),
  },
}));

import { TradeApiClient } from "./tradeApi";
import { PartyApiClient } from "../party/partyApi";

describe("interactStore", () => {
  it("opens from activate payload and starts trade with server actor id", () => {
    useInteractStore.setState({ target: null });
    expect(
      useInteractStore.getState().open({
        targetActorId: 4278190081,
        targetCharacterId: "char-b",
        name: "Ra Khir",
      }),
    ).toBe(true);
    expect(useInteractStore.getState().target?.name).toBe("Ra Khir");
    expect(useInteractStore.getState().startTrade()).toBe(true);
    expect(TradeApiClient.request).toHaveBeenCalledWith(4278190081, undefined, "char-b");
    expect(useInteractStore.getState().target).toBeNull();
  });

  it("rejects payload without actor", () => {
    useInteractStore.setState({ target: null });
    expect(useInteractStore.getState().open({ name: "X" })).toBe(false);
    expect(useInteractStore.getState().target).toBeNull();
  });

  it("opens without character id using actor fallback", () => {
    useInteractStore.setState({ target: null });
    expect(
      useInteractStore.getState().open({
        targetActorId: 4278190080,
        name: "Lucas",
      }),
    ).toBe(true);
    expect(useInteractStore.getState().target?.targetCharacterId).toBe("actor:4278190080");
  });

  it("accepts signed Skyrim form ids from other clients", () => {
    useInteractStore.setState({ target: null });
    expect(
      useInteractStore.getState().open({
        targetActorId: -16777211,
        targetCharacterId: "char-b",
        name: "Ra Khir",
      }),
    ).toBe(true);
    expect(useInteractStore.getState().target?.targetActorId).toBe(4278190085);
  });

  it("accepts any positive actor id (not only 0xff range)", () => {
    useInteractStore.setState({ target: null });
    expect(
      useInteractStore.getState().open({
        targetActorId: 42,
        targetCharacterId: "char-x",
        name: "NPC-like",
      }),
    ).toBe(true);
    expect(useInteractStore.getState().target?.targetActorId).toBe(42);
  });

  it("starts trade with character hint from server interact", () => {
    vi.mocked(TradeApiClient.request).mockClear();
    useInteractStore.setState({ target: null });
    useInteractStore.getState().open({
      targetActorId: 4278190081,
      targetCharacterId: "char-b",
      name: "Ra Khir",
    });
    useInteractStore.getState().startTrade();
    expect(TradeApiClient.request).toHaveBeenCalledWith(4278190081, undefined, "char-b");
  });

  it("starts party invite with the same interact target", () => {
    vi.mocked(PartyApiClient.request).mockClear();
    useInteractStore.setState({ target: null });
    useInteractStore.getState().open({
      targetActorId: 4278190081,
      targetCharacterId: "char-b",
      name: "Ra Khir",
    });
    expect(useInteractStore.getState().startParty()).toBe(true);
    expect(PartyApiClient.request).toHaveBeenCalledWith(4278190081, "char-b");
    expect(useInteractStore.getState().target).toBeNull();
  });
});
