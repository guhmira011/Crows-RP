import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyInteraction,
  isDynamicFormId,
} from "../src/interaction-classifier";
import {
  InteractionType,
  ReferenceOrigin,
} from "../src/interaction-types";

test("isDynamicFormId: 0xff* é dinâmico", () => {
  assert.equal(isDynamicFormId(0xfeffffff), false);
  assert.equal(isDynamicFormId(0xff000000), true);
  assert.equal(isDynamicFormId(0xff000123), true);
});

test("classify: arma vanilla no mundo → WorldPickup", () => {
  const r = classifyInteraction({
    referenceId: 0x0001a2b3,
    refrType: "MpObjectReference",
    baseRecordType: "WEAP",
  });
  assert.equal(r.interactionType, InteractionType.WorldPickup);
  assert.equal(r.origin, ReferenceOrigin.VanillaWorldItem);
});

test("classify: poção / livro / misc → WorldPickup", () => {
  for (const t of ["ALCH", "BOOK", "MISC", "INGR", "ARMO"]) {
    const r = classifyInteraction({
      referenceId: 0x12345,
      baseRecordType: t,
    });
    assert.equal(r.interactionType, InteractionType.WorldPickup, t);
  }
});

test("classify: baú → Container", () => {
  const r = classifyInteraction({
    referenceId: 0xabc,
    baseRecordType: "CONT",
  });
  assert.equal(r.interactionType, InteractionType.Container);
});

test("classify: porta → Door", () => {
  const r = classifyInteraction({
    referenceId: 0xabc,
    baseRecordType: "DOOR",
  });
  assert.equal(r.interactionType, InteractionType.Door);
});

test("classify: furniture → Furniture", () => {
  const r = classifyInteraction({
    referenceId: 0xabc,
    baseRecordType: "FURN",
  });
  assert.equal(r.interactionType, InteractionType.Furniture);
});

test("classify: NPC vivo → Actor", () => {
  const r = classifyInteraction({
    referenceId: 0xff000010,
    refrType: "MpActor",
    baseRecordType: "NPC_",
    isDead: false,
  });
  assert.equal(r.interactionType, InteractionType.Actor);
});

test("classify: cadáver → Corpse", () => {
  const r = classifyInteraction({
    referenceId: 0xff000011,
    refrType: "MpActor",
    baseRecordType: "NPC_",
    isDead: true,
  });
  assert.equal(r.interactionType, InteractionType.Corpse);
});

test("classify: flora/árvore → Harvest", () => {
  assert.equal(
    classifyInteraction({ referenceId: 1, baseRecordType: "FLOR" })
      .interactionType,
    InteractionType.Harvest,
  );
  assert.equal(
    classifyInteraction({ referenceId: 2, baseRecordType: "TREE" })
      .interactionType,
    InteractionType.Harvest,
  );
});

test("classify: ACTI MineOre → Mining", () => {
  const r = classifyInteraction({
    referenceId: 3,
    baseRecordType: "ACTI",
    editorId: "MineOreIronVein01",
    miningEditorIdPatterns: ["mineore", "orevein"],
  });
  assert.equal(r.interactionType, InteractionType.Mining);
});

test("classify: ACTI genérico → Other", () => {
  const r = classifyInteraction({
    referenceId: 4,
    baseRecordType: "ACTI",
    editorId: "SomeLever01",
    miningEditorIdPatterns: ["mineore"],
  });
  assert.equal(r.interactionType, InteractionType.Other);
});

test("classify: drop dinâmico sem metadata → PlayerDrop", () => {
  const r = classifyInteraction({
    referenceId: 0xff000050,
    baseRecordType: "WEAP",
  });
  assert.equal(r.interactionType, InteractionType.PlayerDrop);
  assert.equal(r.origin, ReferenceOrigin.PlayerDroppedItem);
});

test("classify: ServerSpawned metadata → ServerSpawned", () => {
  const r = classifyInteraction({
    referenceId: 0xff000060,
    baseRecordType: "WEAP",
    origin: ReferenceOrigin.ServerSpawnedItem,
  });
  assert.equal(r.interactionType, InteractionType.ServerSpawned);
  assert.equal(r.origin, ReferenceOrigin.ServerSpawnedItem);
});
