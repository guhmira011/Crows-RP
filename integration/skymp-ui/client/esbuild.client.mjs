import * as esbuild from "esbuild";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const outFile = join(root, "dist", "client", "crows-ui-client.js");
const testsOut = join(root, "dist", "client-tests");

mkdirSync(dirname(outFile), { recursive: true });
mkdirSync(testsOut, { recursive: true });

await esbuild.build({
  entryPoints: [join(__dirname, "src", "index.ts")],
  bundle: true,
  platform: "neutral",
  format: "iife",
  globalName: "CrowsUiClient",
  outfile: outFile,
  target: ["es2020"],
  sourcemap: true,
  external: ["skyrimPlatform"],
  banner: {
    js: "/* Crows RP UI client plugin — do not edit upstream */",
  },
  footer: {
    // Skyrim Platform expoe skyrimPlatform como GLOBAL (require global foi removido no SP).
    // Ver SkyrimPlatform.cpp: skyrimPlatform = addNativeExports('skyrimPlatform', {})
    js: `
(function crowsUiBootstrap() {
  function say(msg) {
    try {
      if (typeof skyrimPlatform !== "undefined" && skyrimPlatform) {
        if (typeof skyrimPlatform.writeLogs === "function") skyrimPlatform.writeLogs("crows-ui", msg);
        if (typeof skyrimPlatform.printConsole === "function") skyrimPlatform.printConsole(msg);
      }
    } catch (_) {}
    try { if (typeof printConsole === "function") printConsole(msg); } catch (_) {}
    try { if (typeof log === "function") log(msg); } catch (_) {}
  }
  try {
    var sp = (typeof skyrimPlatform !== "undefined") ? skyrimPlatform : null;
    if (!sp) {
      say("[CROWS_UI] bootstrap: skyrimPlatform global ausente");
      return;
    }
    if (!CrowsUiClient || !CrowsUiClient.attachToSkyrimPlatform) {
      say("[CROWS_UI] bootstrap: CrowsUiClient.attach ausente");
      return;
    }
    CrowsUiClient.attachToSkyrimPlatform(sp);
    say("[CROWS_UI] bootstrap OK — tecla L abre alocacao");
  } catch (e) {
    say("[CROWS_UI] bootstrap FAIL: " + (e && e.message ? e.message : String(e)));
  }
})();
`,
  },
});

await esbuild.build({
  entryPoints: [join(__dirname, "tests", "uiEventBus.test.ts"), join(__dirname, "tests", "pingService.test.ts"), join(__dirname, "tests", "bridgeQueue.test.ts"), join(__dirname, "tests", "notification.test.ts"), join(__dirname, "tests", "integration.test.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  outdir: testsOut,
  target: ["node18"],
  sourcemap: false,
});

console.log("client build ok →", outFile);
