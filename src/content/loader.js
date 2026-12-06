(async () => {
  try {
    const mod = await import(chrome.runtime.getURL("src/content/verifier.js"));
    if (typeof mod.initVerifier === "function") {
      mod.initVerifier();
    }
  } catch (err) {
    console.warn("[UntilDone] Failed to initialize verifier:", err);
    chrome.storage?.local
      ?.set({
        untilDoneVerifierDebug: {
          adapterId: window.location?.hostname || "verifier",
          reason: "init_failed",
          error: err?.message || String(err),
          updatedAt: Date.now(),
        },
      })
      .catch(() => {});
  }
})();
