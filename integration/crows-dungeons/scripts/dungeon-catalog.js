#!/usr/bin/env node
/**
 * Cross-platform wrapper for dungeon:catalog
 */
"use strict";

const { spawnSync } = require("child_process");
const path = require("path");
const fs = require("fs");

const root = path.join(__dirname, "..");
const repoRoot = path.join(root, "..", "..");
const project = path.join(
  repoRoot,
  "tools",
  "dungeon-catalog",
  "DungeonCatalog",
  "DungeonCatalog.csproj",
);
const output = path.join(root, "generated", "dungeon-catalog.json");
const summary = path.join(root, "generated", "dungeon-catalog-summary.json");

const dataPath =
  process.env.SKYRIM_DATA_PATH ||
  "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Skyrim Special Edition\\Data";

if (!fs.existsSync(dataPath)) {
  console.error(`[dungeon:catalog] Data path not found: ${dataPath}`);
  console.error("Set SKYRIM_DATA_PATH to your Skyrim Special Edition\\Data folder.");
  process.exit(1);
}

fs.mkdirSync(path.dirname(output), { recursive: true });

const args = [
  "run",
  "--project",
  project,
  "--",
  "--data-path",
  dataPath,
  "--output",
  output,
  "--summary-output",
  summary,
  "--load-order",
  "Skyrim.esm,Update.esm,Dawnguard.esm,HearthFires.esm,Dragonborn.esm",
  ...process.argv.slice(2),
];

const r = spawnSync("dotnet", args, { stdio: "inherit", shell: false });
process.exit(r.status == null ? 1 : r.status);
