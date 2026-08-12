import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isWildernessDungeonCell } from "../src/dungeonCellFilter";

describe("isWildernessDungeonCell", () => {
  it("keeps classic dungeons", () => {
    for (const id of [
      "SwindlersDen01",
      "HaltedStreamCamp01",
      "EmbershardMine01",
      "BleakFallsBarrow01",
      "ShorsStoneRedbellyMine",
      "WolfskullCave01",
    ]) {
      assert.equal(isWildernessDungeonCell(id), true, id);
    }
  });

  it("skips city / settlement interiors", () => {
    for (const id of [
      "WhiterunWarmaidens",
      "WhiterunBanneredMare",
      "WhiterunBelethorsGeneralGoods",
      "WhiterunDragonsreach",
      "WhiterunDrunkenHuntsman",
      "WhiterunHallOfTheDead",
      "WhiterunGuardHouse",
      "RiverwoodSleepingGiantInn",
      "RiverwoodAlvorsHouse",
      "SolitudeBluePalace",
      "FalkreathDengeirsHall",
      "KarthwastenMinersBarracks",
      "MarkarthUnderStoneKeep",
    ]) {
      assert.equal(isWildernessDungeonCell(id), false, id);
    }
  });
});
