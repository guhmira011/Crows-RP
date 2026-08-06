export type LogFn = (message: string) => void;

export interface EncounterLogger {
  zone(message: string): void;
  encounter(message: string): void;
  spawn(message: string): void;
  despawn(message: string): void;
  debug(message: string): void;
}

export function createEncounterLogger(log: LogFn = console.log): EncounterLogger {
  return {
    zone: (m) => log(`[CROWS_ZONE] ${m}`),
    encounter: (m) => log(`[CROWS_ENCOUNTER] ${m}`),
    spawn: (m) => log(`[CROWS_SPAWN] ${m}`),
    despawn: (m) => log(`[CROWS_DESPAWN] ${m}`),
    debug: (m) => log(`[CROWS_ENCOUNTER_DEBUG] ${m}`),
  };
}
