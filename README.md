# UntilDone

Goal-locked focus blocker verified by an end-of-session LLM audit — plus an optional LaTeX-capable New Tab Quiz mode. Works on **Chrome / Chromium browsers** and **Firefox (140+)** (Manifest V3).

---

## Features

### 1. Focus Lock (AI-Verified)
- **Blocklist & Allowlist modes:** Block distracting sites (default blocklist includes YouTube, Reddit, X/Twitter, Instagram, TikTok) or restrict the entire web to only your allowed domains while keeping your AI verifiers accessible.
- **Goal + Checklist contract:** Define what you are finishing and add completion criteria before locking.
- **Automatic AI verification:** Supported verifiers (**Gemini**, **Claude**, and **ChatGPT**) are monitored automatically. Click a verifier button from the popup or blocked page to open/focus your chat and auto-paste the audit prompt so you can attach work or context before pressing Enter (an optional **Auto-send audit prompt** toggle in Preferences is off by default). UntilDone parses the AI's structured response and unlocks automatically when your goal is verified—or shows remaining items if your work isn't done yet.
- **Quickstart guide:** Opens automatically on first install (and anytime via `?` in the popup header), with a 1-click **Grant site access** setup card for Firefox.
- **Earned Breaks:** Toggle **Earn break** (`T`) during a locked session to ask the AI for a timed break proportional to your verified progress (up to your configured max break length). Sites automatically re-lock when the break timer ends.
- **Safeguards & Friction:**
  - **Extensions page guard:** Optionally blocks `chrome://extensions` (`about:addons` on Firefox, plus Edge/Brave/Vivaldi/Opera equivalents) while locked and during breaks.
  - **Allowlist edit delay & quick SSO access:** Adding a new site to an active allowlist requires a configurable cooldown (default 3 min), plus a 2-minute temporary allow option for login/SSO redirects.
  - **Emergency Unlock:** A deliberate escape hatch (5-second hold + typing an accountability phrase + configurable cooldown, default 10 min) so you can never lock yourself out permanently.
- **Quick Block & History:** Right-click any page (`Block this site in UntilDone`), press `Alt+Shift+B`, or press `B` in the popup to block the current domain. Track completed sessions and weekly deep work time in History (`H`).

### 2. New Tab Quiz
- **Gate new tabs:** Optionally require solving `N` questions before a new tab opens (or set a grace period in minutes).
- **Three question types:** **Flashcards**, **Exact answer**, and **Multiple choice**, all supporting Markdown and offline **KaTeX (`$...$` / `$$...$$`)** math rendering.
- **Spaced selection & filtering:** Prioritizes due/unseen questions, supports topic tag filters, includes 3 starter LaTeX examples, a built-in **Generate with AI** prompt builder (1-click paste into Gemini, Claude, or ChatGPT), and **Bulk add / JSON** import & export.

---

## How to Use It

### Focus Lock Workflow
1. Click the **UntilDone** toolbar icon (or press `Cmd+Shift+U` on macOS / `Alt+U` on Windows & Linux).
2. Enter **What are you finishing?** and optionally add checklist criteria.
3. Choose **Blocklist** or **Allowlist** and add domains.
4. Click **Lock Browser** (`Cmd/Ctrl+Enter`).
5. **When you're ready to unlock (or take a break):**
   - Open the popup (or any blocked tab) and choose **Finish goal** or **Earn break** (`T`).
   - Click **Gemini**, **Claude**, or **ChatGPT** (`1` / `2` / `3`) to open the verifier tab—UntilDone copies the audit prompt to your clipboard and pastes it into the chat box so you can attach proof before pressing Enter (enable **Auto-send audit prompt** in Preferences if you want it sent automatically).
   - Share your work/evidence with the AI in that conversation. Once the AI confirms completion, UntilDone unlocks automatically (or you can copy its `GOAL_DONE:…` / `BREAK_GRANTED:…` receipt into the manual input bar).
   - Need out urgently? Open **Rules & overrides** (`R`) → **Emergency unlock** (hold 5s, type the phrase, wait out the cooldown).

> **Tip for Firefox users:** Firefox does not auto-grant `<all_urls>` host permissions on install for Manifest V3 extensions. If you see an amber **"Site access needed"** banner at the top of the popup, click **Grant access** so UntilDone can block websites and verify AI chats.

### New Tab Quiz Workflow
1. Switch to **New Tab Quiz** (`Q`) in the popup.
2. Click **Manage Questions & LaTeX** to open the Question Bank, load the starter LaTeX examples, click **Generate with AI** (`G`) to build a prompt for Gemini/Claude/ChatGPT from your notes, create your own cards, or bulk-import JSON/text.
3. Toggle **New Tab Quiz** on and configure questions per tab and grace period.

---

## Installation

### Chrome, Brave, Edge, Arc, Opera, Vivaldi
1. Download `untildone-chrome-v0.1.0.zip` from the [Releases](../../releases) page (or clone this repo).
2. Unzip the archive (or use the cloned repository folder directly).
3. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
4. Enable **Developer mode** (top right).
5. Click **Load unpacked** and select the unzipped folder.

### Firefox (Desktop 140+)

#### Quick try (Temporary Add-on)
1. Download `untildone-firefox-v0.1.0.xpi` from the [Releases](../../releases) page (or build locally with `npm run build:firefox`).
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click **Load Temporary Add-on…** and select `untildone-firefox-v0.1.0.xpi` (or `dist/firefox/manifest.json`).
4. Open the UntilDone popup and click **Grant access** when prompted so site blocking and AI chat verification work.

> **Note:** Firefox removes temporary add-ons whenever you restart the browser.

#### Permanent installation (Self-distributed signed `.xpi`)
Standard Firefox requires add-ons to be signed by Mozilla to persist across restarts:
1. Build `dist/untildone-firefox-v0.1.0.xpi` with `npm run pack` (or download it from Releases).
2. Submit it for free on [addons.mozilla.org (AMO)](https://addons.mozilla.org/developers/) choosing **"On your own"** (unlisted self-distribution).
3. Once signed (typically automated within minutes), download the signed `.xpi` from AMO and drag it into Firefox—or share that signed `.xpi` directly with friends.

---

## Keyboard Shortcuts

### Global Shortcuts
| Shortcut (macOS) | Shortcut (Windows / Linux) | Action |
|---|---|---|
| `Cmd+Shift+U` | `Alt+U` | Open UntilDone popup |
| `Alt+Shift+B` | `Alt+Shift+B` | Block current website |

### Inside the Popup
| Key | Context | Action |
|---|---|---|
| `Cmd/Ctrl+Enter` | Setup / Locked / On break / Receipt input | Lock browser / Copy verification prompt / Resume early / Submit receipt |
| `Q` | Popup | Switch between Focus Lock and New Tab Quiz |
| `H` | Unlocked | Open Session History |
| `?` | Unlocked | Open Quickstart guide |
| `Cmd/Ctrl+,` | Unlocked | Open Preferences |
| `B` | Setup / Locked / Rules | Quick-block (or un-allow) current site |
| `1` – `9` | Locked | Open corresponding AI verifier (Gemini / Claude / ChatGPT) |
| `T` | Locked | Toggle Finish goal / Earn break |
| `V` | Locked | Focus manual receipt input |
| `R` | Locked / On break | Open Rules & overrides |
| `E` | Rules & overrides | Revise sealed goal |
| `Esc` / `[` / `Backspace` | Subviews | Go back |

---

## Privacy

- **100% local:** All goals, rules, history, and quiz decks live locally in `chrome.storage.local` / `localStorage`.
- **Zero telemetry:** No analytics, tracking, or backend servers.
- **Minimal chat access:** Content scripts only run on `gemini.google.com`, `claude.ai`, `chatgpt.com`, and `chat.openai.com` to paste audit prompts and read verification receipts during an active lock.

---

## Development & Building

Requires **Node.js** (18+) and `zip` (for packaging). There are no runtime npm dependencies.

```bash
# Run unit tests
npm test

# Build unpacked Chrome & Firefox extensions into dist/chrome/ and dist/firefox/
npm run build

# Build a single target
npm run build:chrome
npm run build:firefox

# Build and package dist/untildone-chrome-v<version>.zip & dist/untildone-firefox-v<version>.xpi
npm run pack
```

### Automated Releases (GitHub Actions)
Pushing any `v*` tag triggers [`.github/workflows/release.yml`](.github/workflows/release.yml), which runs `npm test`, packs both `untildone-chrome-v<version>.zip` and `untildone-firefox-v<version>.xpi`, and publishes a single GitHub Release with both downloads attached:

```bash
git tag v0.2.0
git push origin v0.2.0
```
