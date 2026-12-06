import { EMERGENCY_HOLD_MS, STATUS } from "./constants.js";
import { getActiveWorkMs, getWorkSinceLastBreakMs, isOnBreak } from "./state.js";
import {
  copyTextToClipboard,
  formatCompactDuration,
  formatDuration,
  sendAction,
} from "./ui-helpers.js";

const RING_CIRCUMFERENCE = 2 * Math.PI * 10; // r = 10 in 24x24 SVG

/**
 * Update active focus timer, break countdown/context, allowlist cooldowns,
 * temp SSO timer, and emergency unlock stages.
 */
export function updateLockedCountdowns(state, els, { onBreakExpired } = {}) {
  if (!state || state.status !== STATUS.LOCKED) return;
  const now = Date.now();
  if (els.elapsedTimer) {
    els.elapsedTimer.textContent = formatDuration(getActiveWorkMs(state, now));
  }

  // Active break countdown or pre-break session work context
  const activeBreak = state.breaks?.activeBreak;
  if (activeBreak && typeof activeBreak.endsAt === "number") {
    const remaining = activeBreak.endsAt - now;
    if (remaining <= 0) {
      onBreakExpired?.(activeBreak);
    } else {
      const formatted = formatDuration(remaining);
      if (els.breakRemainingTimer) {
        els.breakRemainingTimer.textContent = formatted;
      }
      if (els.breakHeaderTimer) {
        els.breakHeaderTimer.textContent = `BREAK · ${formatted}`;
      }
      if (els.breakProgressFill && activeBreak.durationSec > 0) {
        const pct = Math.max(
          0,
          Math.min(100, (remaining / (activeBreak.durationSec * 1000)) * 100)
        );
        els.breakProgressFill.style.width = `${pct}%`;
      }
    }
  } else if (els.breakContextText) {
    const sinceMs = getWorkSinceLastBreakMs(state, now);
    const breaksTaken = state.breaks?.history?.length || 0;
    const maxMin = state.settings?.maxBreakMin || 20;
    els.breakContextText.textContent =
      breaksTaken > 0
        ? `Worked ${formatCompactDuration(sinceMs)} since break · ${breaksTaken} taken · max ${maxMin}m`
        : `Worked ${formatCompactDuration(sinceMs)} · up to ${maxMin}m break`;
  }

  // Delayed permanent allowlist addition
  const allowDomain = state.recovery?.pendingAllowDomain;
  const allowReadyAt = state.recovery?.pendingAllowReadyAt;
  if (allowDomain && allowReadyAt) {
    els.allowDomainIdle.classList.add("hidden");
    els.allowDomainPending.classList.remove("hidden");
    const remaining = allowReadyAt - now;
    if (remaining > 0) {
      els.allowDomainStatusText.textContent = `Allowing ${allowDomain} in ${formatDuration(remaining)}`;
      els.completeAllowBtn.classList.add("hidden");
    } else {
      els.allowDomainStatusText.textContent = `${allowDomain} is ready to allow`;
      els.completeAllowBtn.classList.remove("hidden");
    }
  } else {
    els.allowDomainIdle.classList.remove("hidden");
    els.allowDomainPending.classList.add("hidden");
  }

  // Temporary 2-minute SSO allow status (if UI elements present)
  if (els.tempAllowStatus) {
    const temp = state.recovery?.tempAllow;
    if (temp?.domain && temp?.expiresAt && temp.expiresAt > now) {
      els.tempAllowStatus.textContent = `${temp.domain} open for ${formatDuration(temp.expiresAt - now)}`;
      els.tempAllowStatus.classList.remove("hidden");
    } else {
      els.tempAllowStatus.classList.add("hidden");
    }
  }

  // Emergency Unlock 4-stage state
  const emergencyReadyAt = state.recovery?.emergencyUnlockReadyAt;
  const emergencyPhrase = state.recovery?.emergencyPhrase;

  if (emergencyReadyAt) {
    setEmergencyStage(els, "pending");
    const remaining = emergencyReadyAt - now;
    if (remaining > 0) {
      els.emergencyStatusText.textContent = `Ready in ${formatDuration(remaining)}`;
      els.completeEmergencyBtn.classList.add("hidden");
    } else {
      els.emergencyStatusText.textContent = "Cooldown finished";
      els.completeEmergencyBtn.classList.remove("hidden");
    }
  } else if (emergencyPhrase) {
    setEmergencyStage(els, "phrase");
    if (els.emergencyPhraseText.textContent !== emergencyPhrase) {
      els.emergencyPhraseText.textContent = emergencyPhrase;
      els.emergencyPhraseInput.value = "";
    }
    const matches = els.emergencyPhraseInput.value.trim() === emergencyPhrase;
    els.submitEmergencyPhraseBtn.disabled = !matches;
  } else if (!els.emergencyHoldStage.classList.contains("hidden")) {
    setEmergencyStage(els, "hold");
  } else {
    setEmergencyStage(els, "idle");
  }
}

function setEmergencyStage(els, stage) {
  els.emergencyIdle.classList.toggle("hidden", stage !== "idle");
  els.emergencyHoldStage.classList.toggle("hidden", stage !== "hold");
  els.emergencyPhraseStage.classList.toggle("hidden", stage !== "phrase");
  els.emergencyPending.classList.toggle("hidden", stage !== "pending");
}

/**
 * Bind verification and recovery action buttons shared across popup and blocked views.
 */
export function bindLockedActions(
  els,
  { render, showInfo, showError, clearBanners, getDockMode = () => "goal" }
) {
  async function run(fn) {
    clearBanners();
    try {
      await fn();
    } catch (err) {
      showError(err.message);
    }
  }

  let copyResetTimer = null;

  els.copyPromptBtn.addEventListener("click", () =>
    run(async () => {
      const isBreak = getDockMode() === "break";
      const nextState = await sendAction(
        isBreak ? "ISSUE_BREAK_CHALLENGE" : "ISSUE_CHALLENGE"
      );
      await copyTextToClipboard(nextState.activeChallenge.expectedPrompt);
      render(nextState);

      if (copyResetTimer) clearTimeout(copyResetTimer);
      const originalKeycap =
        els.verifyKeycap?.dataset.defaultKeycap ||
        els.verifyKeycap?.textContent ||
        "";
      if (els.copyPromptLabel) {
        els.copyPromptLabel.textContent = "Copied to clipboard";
      } else {
        els.copyPromptBtn.textContent = "Copied to clipboard";
      }
      if (els.verifyKeycap) {
        els.verifyKeycap.dataset.defaultKeycap = originalKeycap;
        els.verifyKeycap.textContent = "COPIED";
      }
      els.copyPromptBtn.classList.add("is-copied");

      copyResetTimer = setTimeout(() => {
        els.copyPromptBtn.classList.remove("is-copied");
        const restoreLabel =
          getDockMode() === "break" ? "Copy Break Prompt" : "Copy Verification Prompt";
        if (els.copyPromptLabel) {
          els.copyPromptLabel.textContent = restoreLabel;
        } else {
          els.copyPromptBtn.textContent = restoreLabel;
        }
        if (els.verifyKeycap) {
          els.verifyKeycap.textContent = originalKeycap;
        }
        copyResetTimer = null;
      }, 2000);
    })
  );

  const submitManualVerify = () =>
    run(async () => {
      const nextState = await sendAction("MANUAL_UNLOCK", {
        receipt: els.manualReceiptInput.value,
      });
      els.manualReceiptInput.value = "";
      render(nextState);
      if (isOnBreak(nextState)) {
        const mins = Math.max(
          1,
          Math.round((nextState.breaks?.activeBreak?.durationSec || 0) / 60)
        );
        showInfo(`Break started (${mins}m).`);
      } else {
        showInfo("Goal verified — browser unlocked.");
      }
    });

  els.endBreakEarlyBtn?.addEventListener("click", () =>
    run(async () => {
      const nextState = await sendAction("END_BREAK_EARLY");
      render(nextState);
      showInfo("Focus lock resumed.");
    })
  );

  els.manualVerifyBtn.addEventListener("click", submitManualVerify);
  els.manualReceiptInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submitManualVerify();
    }
  });

  if (els.addBlockDomainBtn && els.blockDomainInput) {
    const submitBlockDomain = () =>
      run(async () => {
        const nextState = await sendAction("ADD_BLOCKED_DOMAIN", {
          domain: els.blockDomainInput.value,
        });
        els.blockDomainInput.value = "";
        render(nextState);
        showInfo("Site blocked immediately.");
      });

    els.addBlockDomainBtn.addEventListener("click", submitBlockDomain);
    els.blockDomainInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        submitBlockDomain();
      }
    });
  }

  const submitAllowDomain = () =>
    run(async () => {
      const nextState = await sendAction("REQUEST_ALLOW_DOMAIN", {
        domain: els.allowDomainInput.value,
      });
      els.allowDomainInput.value = "";
      render(nextState);
    });

  els.requestAllowBtn.addEventListener("click", submitAllowDomain);
  els.allowDomainInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submitAllowDomain();
    }
  });

  els.completeAllowBtn.addEventListener("click", () =>
    run(async () => {
      const nextState = await sendAction("COMPLETE_ALLOW_DOMAIN");
      render(nextState);
      showInfo("Domain added to allowlist.");
    })
  );

  els.cancelAllowBtn.addEventListener("click", () =>
    run(async () => render(await sendAction("CANCEL_ALLOW_DOMAIN")))
  );

  if (els.grantTempAllowBtn && els.tempAllowInput) {
    const submitTempAllow = () =>
      run(async () => {
        const nextState = await sendAction("GRANT_TEMP_ALLOW", {
          domain: els.tempAllowInput.value,
        });
        els.tempAllowInput.value = "";
        render(nextState);
        showInfo("Allowed for 2 minutes.");
      });

    els.grantTempAllowBtn.addEventListener("click", submitTempAllow);
    els.tempAllowInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        submitTempAllow();
      }
    });
  }

  // Stage 0 -> Stage 1 (Hold 5s)
  els.requestEmergencyBtn.addEventListener("click", () => {
    clearBanners();
    resetHoldRing();
    setEmergencyStage(els, "hold");
  });

  // Hold-to-confirm 5s circular progress logic
  let holdRaf = null;
  let holdStart = 0;

  function resetHoldRing() {
    if (holdRaf) cancelAnimationFrame(holdRaf);
    holdRaf = null;
    holdStart = 0;
    if (els.holdRingCircle) {
      els.holdRingCircle.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
      els.holdRingCircle.style.strokeDashoffset = `${RING_CIRCUMFERENCE}`;
    }
    if (els.holdEmergencyLabel) {
      els.holdEmergencyLabel.textContent = "Hold 5s to continue";
    }
  }

  function stepHold(ts) {
    if (!holdStart) return;
    const elapsed = ts - holdStart;
    const progress = Math.min(1, elapsed / EMERGENCY_HOLD_MS);
    if (els.holdRingCircle) {
      els.holdRingCircle.style.strokeDashoffset = `${RING_CIRCUMFERENCE * (1 - progress)}`;
    }
    if (els.holdEmergencyLabel) {
      const secsLeft = Math.max(1, Math.ceil((EMERGENCY_HOLD_MS - elapsed) / 1000));
      els.holdEmergencyLabel.textContent =
        progress >= 1 ? "Verified hold…" : `Keep holding (${secsLeft}s)…`;
    }

    if (progress >= 1) {
      holdRaf = null;
      holdStart = 0;
      run(async () => {
        const nextState = await sendAction("PREPARE_EMERGENCY_UNLOCK");
        render(nextState);
      });
      return;
    }

    holdRaf = requestAnimationFrame(stepHold);
  }

  els.holdEmergencyBtn.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    clearBanners();
    holdStart = performance.now();
    holdRaf = requestAnimationFrame(stepHold);
  });

  for (const evt of ["pointerup", "pointerleave", "pointercancel"]) {
    els.holdEmergencyBtn.addEventListener(evt, () => {
      if (holdStart) resetHoldRing();
    });
  }

  // Stage 2: No-paste confirmation phrase
  for (const blockedEvt of ["paste", "drop"]) {
    els.emergencyPhraseInput.addEventListener(blockedEvt, (e) => {
      e.preventDefault();
      showError("Pasting is disabled. Type the phrase manually.");
    });
  }

  els.emergencyPhraseInput.addEventListener("input", () => {
    const expected = els.emergencyPhraseText.textContent || "";
    els.submitEmergencyPhraseBtn.disabled =
      els.emergencyPhraseInput.value.trim() !== expected;
  });

  els.submitEmergencyPhraseBtn.addEventListener("click", () =>
    run(async () => {
      const nextState = await sendAction("REQUEST_EMERGENCY_UNLOCK", {
        phrase: els.emergencyPhraseInput.value,
      });
      els.emergencyPhraseInput.value = "";
      render(nextState);
    })
  );

  els.completeEmergencyBtn.addEventListener("click", () =>
    run(async () => {
      const nextState = await sendAction("COMPLETE_EMERGENCY_UNLOCK");
      render(nextState);
      showInfo("Emergency unlock completed.");
    })
  );

  for (const cancelBtn of [
    els.cancelEmergencyHoldBtn,
    els.cancelEmergencyPhraseBtn,
    els.cancelEmergencyBtn,
  ]) {
    cancelBtn?.addEventListener("click", () => {
      resetHoldRing();
      setEmergencyStage(els, "idle");
      if (els.emergencyPhraseInput) {
        els.emergencyPhraseInput.value = "";
      }
      if (els.submitEmergencyPhraseBtn) {
        els.submitEmergencyPhraseBtn.disabled = true;
      }
      run(async () => render(await sendAction("CANCEL_EMERGENCY_UNLOCK")));
    });
  }
}
