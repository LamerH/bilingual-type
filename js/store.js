/**
 * Reactive Settings & App State Store (persisted to localStorage).
 * API keys & GitHub Gist tokens are kept strictly in local browser storage and NEVER bundled in source code.
 */

const SETTINGS_KEY = 'bilingualtype_settings_v1';

export const APP_VERSION = '1.1.0';

export const THEMES = [
  { id: 'midnight', name: 'Midnight Slate', desc: '深邃夜读 · 默认', bg: '#12151e', surface: '#202536', accent: '#2dd4bf', text: '#c8d3ea' },
  { id: 'sepia', name: 'Warm Sepia', desc: '羊皮纸护眼日间', bg: '#f6f0e4', surface: '#eee5d3', accent: '#0f766e', text: '#3a3026' },
  { id: 'evergreen', name: 'Evergreen Dark', desc: '墨绿护眼暗色', bg: '#101916', surface: '#1d2d27', accent: '#34d399', text: '#cee0d7' },
  { id: 'light', name: 'Pure Light', desc: '极简清爽白昼', bg: '#f8fafc', surface: '#eef2f7', accent: '#0d9488', text: '#1e293b' },
];

export const AI_PRESETS = {
  gemini: {
    id: 'gemini',
    name: 'Gemini (OpenAI 兼容端点)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    model: 'gemini-2.5-flash',
    hint: '使用 Google AI Studio API Key（推荐模型：gemini-2.5-flash / gemini-2.0-flash）',
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-chat',
    hint: '使用 DeepSeek 开放平台 API Key（推荐模型：deepseek-chat）',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
    hint: '使用 OpenAI API Key（推荐模型：gpt-4o-mini / gpt-4.1-mini）',
  },
  ollama: {
    id: 'ollama',
    name: '本地 Ollama',
    baseUrl: 'http://localhost:11434/v1/chat/completions',
    model: 'qwen2.5:7b',
    hint: '本地运行需开启 OLLAMA_ORIGINS="*" 允许浏览器跨域，API Key 可留空或填 ollama',
  },
  custom: {
    id: 'custom',
    name: '自定义 OpenAI 兼容接口',
    baseUrl: '',
    model: '',
    hint: '支持任意兼容 /v1/chat/completions 协议的网关（如 OpenRouter、硅基流动等）',
  },
};

export const DEFAULT_SETTINGS = {
  // Theme
  theme: 'midnight',

  // Typing Mode
  typingFont: 'mono',
  typingSize: 24,
  typingLine: 1.78,
  typingWidth: 760,
  caretStyle: 'bar',
  typedStyle: 'dim',
  stopOnError: false,
  smartPunctuation: true,
  forgiveAccents: true,
  requireEnterForNewline: true,
  subtitleMode: 'current',
  wordsPerPage: 280,
  blurOnUnfocus: true,
  highlightVocabInText: true,

  // Reading Mode
  readingFont: 'serif',
  readingSize: 19,
  readingLine: 1.88,
  readingWidth: 720,
  readingShowTrans: true,
  readingShowImages: true,

  // Screen Keyboard
  showKeyboard: true,
  keyboardFingerHints: true,

  // Sounds & TTS
  soundEnabled: true,
  soundProfile: 'mechanical',
  soundVolume: 0.5,
  ttsRate: 1.0,
  ttsVoiceEn: '',
  ttsVoiceJa: '',
  ttsAutoSpeakSentence: false,

  // Dictionary & AI (BYOK - strictly local)
  enableOnlineDict: true,
  aiPreset: 'gemini',
  aiBaseUrl: AI_PRESETS.gemini.baseUrl,
  aiModel: AI_PRESETS.gemini.model,
  aiApiKey: '',
  aiPrompt:
    '你是专业的外语与轻小说阅读导师。请结合所给原文句子（及参考译文，如有），简洁精准地解析选中的词或短语：\n1. 当前语境下的最贴切中文释义与词性\n2. 常见搭配或细微语气/轻小说表达 nuances\n3. 若选中为短语或整句，简析核心语法结构\n请控制在 180 字以内，排版清晰。',

  // v1.1 Cloud Sync & Backup (secrets stay strictly in localStorage)
  gistToken: '',
  gistId: '',
  gistAutoSync: true,
  lastGistSyncAt: 0,
  lastBackupAt: 0,
  folderAutoMirror: true,
};

// Keys stripped from cloud sync & exported settings so secrets never leave the browser
export const SECRET_SETTING_KEYS = ['aiApiKey', 'gistToken', 'gistId', 'lastGistSyncAt', 'lastBackupAt'];

export function stripSecretSettings(settings) {
  const clean = { ...settings };
  for (const k of SECRET_SETTING_KEYS) delete clean[k];
  return clean;
}

class Store extends EventTarget {
  constructor() {
    super();
    this.settings = this._loadSettings();
    this.runtime = {
      vocabCount: 0,
      vocabSet: new Set(),
      persisted: null,            // true | false | null
      syncStatus: 'idle',         // 'idle' | 'syncing' | 'synced' | 'error'
      syncMessage: '',
      folderStatus: 'unlinked',   // 'unsupported' | 'unlinked' | 'needs-auth' | 'granted'
      folderName: '',
      needsBackupReminder: false,
    };
  }

  _loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_SETTINGS, ...parsed };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  saveSettings(patch, { silentSync = false } = {}) {
    this.settings = { ...this.settings, ...patch };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch (e) {
      console.warn('Failed to persist settings:', e);
    }
    this.applyAppearance();
    this.dispatchEvent(new CustomEvent('settings', { detail: { settings: this.settings, silentSync } }));
  }

  resetSettings() {
    const keepSecrets = {
      aiApiKey: this.settings.aiApiKey,
      gistToken: this.settings.gistToken,
      gistId: this.settings.gistId,
    };
    this.settings = { ...DEFAULT_SETTINGS, ...keepSecrets };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    this.applyAppearance();
    this.dispatchEvent(new CustomEvent('settings', { detail: { settings: this.settings, silentSync: true } }));
  }

  setRuntime(patch) {
    this.runtime = { ...this.runtime, ...patch };
    this.dispatchEvent(new CustomEvent('runtime', { detail: this.runtime }));
  }

  cycleTheme() {
    const idx = THEMES.findIndex((t) => t.id === this.settings.theme);
    const next = THEMES[(idx + 1) % THEMES.length];
    this.saveSettings({ theme: next.id });
    return next;
  }

  applyAppearance() {
    const s = this.settings;
    const root = document.documentElement;
    root.setAttribute('data-theme', s.theme || 'midnight');

    const fontMap = {
      mono: 'var(--font-mono)',
      serif: 'var(--font-serif)',
      sans: 'var(--font-sans)',
    };
    root.style.setProperty('--typing-font', fontMap[s.typingFont] || 'var(--font-mono)');
    root.style.setProperty('--typing-size', `${s.typingSize}px`);
    root.style.setProperty('--typing-line', String(s.typingLine));
    root.style.setProperty('--typing-width', `${s.typingWidth}px`);

    root.style.setProperty('--reading-font', fontMap[s.readingFont] || 'var(--font-serif)');
    root.style.setProperty('--reading-size', `${s.readingSize}px`);
    root.style.setProperty('--reading-line', String(s.readingLine));
    root.style.setProperty('--reading-width', `${s.readingWidth}px`);
  }

  setVocabCache(items) {
    this.runtime.vocabCount = items.length;
    this.runtime.vocabSet = new Set(items.map((v) => (v.normalized || v.term || '').toLowerCase()));
    const badge = document.getElementById('nav-vocab-count');
    if (badge) {
      badge.textContent = String(items.length);
      badge.classList.toggle('hidden', items.length === 0);
    }
    this.dispatchEvent(new CustomEvent('vocab', { detail: items }));
  }
}

export const store = new Store();
