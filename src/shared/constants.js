export const STORAGE_KEY = "untilDoneState";
export const HISTORY_STORAGE_KEY = "untilDoneHistory";
export const PREFILL_STORAGE_KEY = "untilDonePendingPrefill";
export const VERIFIER_DEBUG_KEY = "untilDoneVerifierDebug";
export const DRAFT_BLOCKLIST_STORAGE_KEY = "untilDoneDraftBlocklist";
export const PENDING_QUICK_BLOCKS_KEY = "untilDonePendingQuickBlocks";
// Per-browser preference: press "send" after the audit prompt is pasted into the chat.
export const AUTO_SEND_STORAGE_KEY = "untilDoneAutoSendPrompt";
export const MAX_HISTORY_ENTRIES = 200;

export const STATUS = {
  UNLOCKED: "UNLOCKED",
  LOCKED: "LOCKED",
};

export const POLICY_MODES = {
  BLOCKLIST: "blocklist",
  ALLOWLIST: "allowlist",
};

export const DEFAULT_BLOCKLIST_DOMAINS = [
  "youtube.com",
  "reddit.com",
  "x.com",
  "twitter.com",
  "instagram.com",
  "tiktok.com",
];

export const DEFAULT_ALLOWLIST_DOMAINS = [];

export const CHATBOT_PROVIDERS = [
  {
    id: "gemini",
    name: "Gemini",
    domain: "gemini.google.com",
    extraDomains: [],
    url: "https://gemini.google.com/",
  },
  {
    id: "claude",
    name: "Claude",
    domain: "claude.ai",
    extraDomains: [],
    url: "https://claude.ai/",
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    domain: "chatgpt.com",
    extraDomains: ["chat.openai.com"],
    url: "https://chatgpt.com/",
  },
];

export const DEFAULT_ENABLED_CHATBOTS = ["gemini", "claude", "chatgpt"];

export const DEFAULT_SETTINGS = {
  allowAddCooldownSec: 180,
  emergencyUnlockCooldownSec: 600,
  challengeTtlSec: 1800,
  guardExtensionsPage: true,
  breaksEnabled: true,
  maxBreakMin: 20,
};

export const CHALLENGE_KINDS = {
  GOAL: "goal",
  BREAK: "break",
};

export const MIN_BREAK_MINUTES = 1;
export const MAX_BREAK_MIN_LIMIT = { MIN: 5, MAX: 60 };

export const ALARMS = {
  ALLOW_DOMAIN: "untildone_allow_domain",
  EMERGENCY_UNLOCK: "untildone_emergency_unlock",
  TEMP_ALLOW_EXPIRE: "untildone_temp_allow_expire",
  BREAK_END: "untildone_break_end",
  BREAK_TICK: "untildone_break_tick",
};

export const TEMP_ALLOW_DURATION_SEC = 120;
export const EMERGENCY_HOLD_MS = 5000;

export const EMERGENCY_FRICTION_PHRASES = [
  "I am ending my focus session early without completing the commitment I set for myself.",
  "I accept that quitting now interrupts my deep work momentum and breaks my focus agreement.",
  "I am choosing short-term convenience over finishing the goal I committed to complete today.",
  "I acknowledge that I am bypassing my accountability lock before my work has been verified.",
];

export const RULE_IDS = {
  ALLOWLIST_CATCH_ALL_HTTP: 1,
  ALLOWLIST_CATCH_ALL_HTTPS: 2,
  DOMAIN_RULE_OFFSET: 100,
};

export const BLOCKED_PAGE_PATH = "/src/blocked/blocked.html";

export const QUIZ_STORAGE_KEY = "untilDoneQuizState";
export const GATED_TABS_SESSION_KEY = "untilDoneGatedTabs";
export const QUIZ_PAGE_PATH = "/src/quiz/quiz.html";
export const QUESTIONS_PAGE_PATH = "/src/questions/questions.html";
export const WELCOME_PAGE_PATH = "/src/welcome/welcome.html";

export const QUESTION_TYPES = {
  FLASHCARD: "flashcard",
  EXACT: "exact",
  MCQ: "mcq",
};

export const DEFAULT_QUIZ_SETTINGS = {
  enabled: false,
  questionsPerTab: 2,
  gracePeriodMin: 0,
};

export const QUIZ_LIMITS = {
  MIN_QUESTIONS_PER_TAB: 1,
  MAX_QUESTIONS_PER_TAB: 10,
  MIN_GRACE_MIN: 0,
  MAX_GRACE_MIN: 60,
  MAX_QUESTIONS: 2000,
  MIN_MCQ_CHOICES: 2,
  MAX_MCQ_CHOICES: 6,
};
