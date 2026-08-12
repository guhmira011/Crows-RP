/**
 * Modo de detecção de morte dos mobs Crows dinâmicos (mp.place).
 *
 * native — somente mp.onDeath (default)
 * dual   — onDeath + poll diagnóstico (sem XP duplicado)
 * poll   — fallback legado (só poll)
 */
export type CrowsDeathMode = "native" | "dual" | "poll";

export function resolveCrowsDeathMode(
  env: NodeJS.ProcessEnv = process.env,
  override?: CrowsDeathMode | string | null,
): CrowsDeathMode {
  const raw = String(override ?? env.CROWS_DEATH_MODE ?? "native")
    .trim()
    .toLowerCase();
  if (raw === "poll" || raw === "legacy") return "poll";
  if (raw === "dual" || raw === "both") return "dual";
  return "native";
}

export function deathModeUsesPoll(mode: CrowsDeathMode): boolean {
  return mode === "dual" || mode === "poll";
}

export function deathModeUsesNative(mode: CrowsDeathMode): boolean {
  return mode === "native" || mode === "dual";
}
