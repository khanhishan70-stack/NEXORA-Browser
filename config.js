/* ============================================================
 * NEXORA Website configuration — EDIT THESE WHEN GOING PUBLIC
 * ------------------------------------------------------------
 * Until the real URLs below are filled in, download buttons stay
 * disabled ("Coming Soon") and GitHub buttons show a notice instead
 * of linking anywhere. Never invent or hard-code release URLs.
 * ============================================================ */
window.NEXORA_SITE = {
  githubRepoUrl: "https://github.com/khanhishan70-stack/NEXORA-Browser",

  releasesUrl: "https://github.com/khanhishan70-stack/NEXORA-Browser/releases/tag/v1.2.4",

  // NOTE: the site shows v1.2.5 as current, but the v1.2.5 ZIP is not uploaded
  // to GitHub releases yet, so this button intentionally keeps serving the last
  // published build (v1.2.4). Point it at the v1.2.5 asset only after uploading.
  // Portable ZIP for the published v1.2.4 build (bundled backend, no Python needed):
  // extract, open "NEXORA Browser", run launch.bat (or NEXORA.exe).
  windowsInstallerUrl: "https://github.com/khanhishan70-stack/NEXORA-Browser/releases/download/v1.2.4/NEXORA_Browser_20261130_1831.zip",

  releaseInfo: { version: "1.2.5", date: "2026-12-09", size: "327 MB", arch: "Windows x64" },

  // Contact for security reports, when available.
  securityContact: "",

  // Google Analytics 4 (website stats ONLY: visitor countries + Download
  // button clicks). The BROWSER itself tracks nobody.
  // Leave "" = zero tracking. To activate: create a free GA4 property at
  // https://analytics.google.com, then paste its Measurement ID here.
  // Example: "G-ABC123XYZ9"
  gaMeasurementId: ""
};
