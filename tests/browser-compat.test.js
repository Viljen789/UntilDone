import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildFirefoxManifest,
  DEFAULT_FIREFOX_GECKO_ID,
  getExtensionsSettingsLabel,
  hasChromeFaviconApi,
  isExtensionsSettingsUrl,
  isFirefoxRuntime,
} from "../src/shared/browser-compat.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootManifest = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "..", "manifest.json"), "utf8")
);

test("buildFirefoxManifest transforms Chrome manifest without mutating input", () => {
  const snapshot = JSON.stringify(rootManifest);
  const ff = buildFirefoxManifest(rootManifest);

  assert.equal(JSON.stringify(rootManifest), snapshot);
  assert.equal(ff.manifest_version, 3);
  assert.ok(!ff.permissions.includes("favicon"));
  assert.ok(ff.permissions.includes("declarativeNetRequest"));
  assert.deepEqual(ff.background, {
    scripts: [rootManifest.background.service_worker],
    type: rootManifest.background.type,
  });
  assert.equal(ff.background.service_worker, undefined);
  assert.deepEqual(ff.browser_specific_settings, {
    gecko: {
      id: DEFAULT_FIREFOX_GECKO_ID,
      strict_min_version: "140.0",
      data_collection_permissions: {
        required: ["none"],
      },
    },
  });
  assert.deepEqual(ff.content_scripts, rootManifest.content_scripts);
  assert.deepEqual(ff.commands, rootManifest.commands);
  assert.deepEqual(ff.web_accessible_resources, rootManifest.web_accessible_resources);
  assert.deepEqual(ff.host_permissions, rootManifest.host_permissions);
});

test("buildFirefoxManifest supports custom geckoId", () => {
  const ff = buildFirefoxManifest(rootManifest, { geckoId: "custom@example.org" });
  assert.equal(ff.browser_specific_settings.gecko.id, "custom@example.org");
});

test("isExtensionsSettingsUrl matches Chromium extensions and Firefox about:addons", () => {
  assert.equal(isExtensionsSettingsUrl("chrome://extensions"), true);
  assert.equal(isExtensionsSettingsUrl("chrome://extensions/?id=xyz"), true);
  assert.equal(isExtensionsSettingsUrl("edge://extensions"), true);
  assert.equal(isExtensionsSettingsUrl("brave://extensions"), true);
  assert.equal(isExtensionsSettingsUrl("vivaldi://extensions"), true);
  assert.equal(isExtensionsSettingsUrl("opera://extensions"), true);
  assert.equal(isExtensionsSettingsUrl("about:addons"), true);
  assert.equal(isExtensionsSettingsUrl("ABOUT:ADDONS"), true);

  assert.equal(isExtensionsSettingsUrl("https://addons.mozilla.org"), false);
  assert.equal(isExtensionsSettingsUrl("about:newtab"), false);
  assert.equal(isExtensionsSettingsUrl("chrome://newtab"), false);
  assert.equal(isExtensionsSettingsUrl(""), false);
  assert.equal(isExtensionsSettingsUrl(null), false);
});

test("getExtensionsSettingsLabel returns browser-appropriate label", () => {
  assert.equal(getExtensionsSettingsLabel(true), "about:addons");
  assert.equal(getExtensionsSettingsLabel(false), "chrome://extensions");
});

test("isFirefoxRuntime and hasChromeFaviconApi detect runtime URL scheme", () => {
  const ffRuntime = { getURL: (p) => `moz-extension://abc-123/${p}` };
  const chromeRuntime = { getURL: (p) => `chrome-extension://xyz-789/${p}` };

  assert.equal(isFirefoxRuntime(ffRuntime), true);
  assert.equal(hasChromeFaviconApi(ffRuntime), false);

  assert.equal(isFirefoxRuntime(chromeRuntime), false);
  assert.equal(hasChromeFaviconApi(chromeRuntime), true);

  assert.equal(isFirefoxRuntime(null), false);
  assert.equal(hasChromeFaviconApi(null), false);
});
