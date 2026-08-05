/**
 * Legacy helper — the real AUTHORIZATION bypass lives in the staging patch of
 * skymp5-client.js (SKYRP-BYPASS markers). Kept as a no-op plugin so older
 * installs that still load this file do not fight the CEF UI (flicker).
 *
 * Deploy via launcher/staging — do not patch upstream sources.
 */
/* eslint-disable */
// @ts-nocheck
(function skyrpAuthBootstrap() {
  // Intentionally empty: silent auth is handled inside patched AuthService.onAuthNeeded.
})();
