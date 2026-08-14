import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

describe("crows design system isolation", () => {
  it("does not import launcher code", () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const main = readFileSync(resolve(dir, "../main.tsx"), "utf8");
    expect(main).toMatch(/design-system\/index\.css/);
    expect(main).not.toMatch(/SkyrimRPLauncher/);
    expect(main).not.toMatch(/launcher/i);
  });
});
