export const DEFAULT_FIREFOX_GECKO_ID = "untildone@untildone.ext";

const EXTENSIONS_SETTINGS_PREFIXES = [
  "chrome://extensions",
  "edge://extensions",
  "brave://extensions",
  "vivaldi://extensions",
  "opera://extensions",
  "about:addons",
];

export function isFirefoxRuntime(runtime = typeof chrome !== "undefined" ? chrome.runtime : null) {
  if (typeof runtime?.getURL !== "function") return false;
  return String(runtime.getURL("")).startsWith("moz-extension://");
}

export function hasChromeFaviconApi(
  runtime = typeof chrome !== "undefined" ? chrome.runtime : null
) {
  return Boolean(typeof runtime?.getURL === "function" && !isFirefoxRuntime(runtime));
}

export function getExtensionsSettingsLabel(isFirefox = isFirefoxRuntime()) {
  return isFirefox ? "about:addons" : "chrome://extensions";
}

export function isExtensionsSettingsUrl(url) {
  if (typeof url !== "string") return false;
  const lower = url.trim().toLowerCase();
  return EXTENSIONS_SETTINGS_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

export function buildFirefoxManifest(chromeManifest, { geckoId = DEFAULT_FIREFOX_GECKO_ID } = {}) {
  const manifest =
    typeof structuredClone === "function"
      ? structuredClone(chromeManifest)
      : JSON.parse(JSON.stringify(chromeManifest));

  if (Array.isArray(manifest.permissions)) {
    manifest.permissions = manifest.permissions.filter((perm) => perm !== "favicon");
  }

  if (manifest.background && typeof manifest.background === "object") {
    const { service_worker: serviceWorker, type, scripts, ...rest } = manifest.background;
    const nextScripts = Array.isArray(scripts)
      ? [...scripts]
      : serviceWorker
        ? [serviceWorker]
        : [];
    manifest.background = {
      ...rest,
      scripts: nextScripts,
      ...(type ? { type } : {}),
    };
  }

  manifest.browser_specific_settings = {
    ...(manifest.browser_specific_settings || {}),
    gecko: {
      ...(manifest.browser_specific_settings?.gecko || {}),
      id: geckoId,
      strict_min_version: "140.0",
      data_collection_permissions: {
        required: ["none"],
      },
    },
  };

  return manifest;
}
