/**
 * Browser-native Web Speech API TTS Engine.
 * Automatically picks high-quality natural system voices (e.g. Microsoft Natural / Google / Samantha)
 * and supports word playback, paragraph playback, and optional auto-speak on paragraph completion.
 */

import { store } from '../store.js';

class TtsEngine {
  constructor() {
    this.voices = [];
    this.supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
    if (this.supported) {
      this._loadVoices();
      window.speechSynthesis.onvoiceschanged = () => this._loadVoices();
    }
  }

  _loadVoices() {
    try {
      this.voices = window.speechSynthesis.getVoices() || [];
    } catch {
      this.voices = [];
    }
  }

  getVoicesForLang(langPrefix = 'en') {
    if (!this.voices.length) this._loadVoices();
    const p = (langPrefix || 'en').toLowerCase().slice(0, 2);
    return this.voices.filter((v) => (v.lang || '').toLowerCase().startsWith(p));
  }

  pickVoice(lang = 'en') {
    const p = (lang || 'en').toLowerCase().slice(0, 2);
    const prefName = p === 'ja' ? store.settings.ttsVoiceJa : store.settings.ttsVoiceEn;
    const pool = this.getVoicesForLang(p);
    if (!pool.length) return null;

    if (prefName) {
      const exact = pool.find((v) => v.name === prefName);
      if (exact) return exact;
    }

    // Prefer high-quality neural / natural voices
    const preferredPatterns = [
      /Natural/i,
      /Aria|Jenny|Guy|Nanami|Keita/i,
      /Google US English|Google UK English|Google 日本語/i,
      /Samantha|Daniel|Kyoko/i,
    ];
    for (const re of preferredPatterns) {
      const found = pool.find((v) => re.test(v.name));
      if (found) return found;
    }
    return pool.find((v) => v.default) || pool[0];
  }

  stop() {
    if (this.supported) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
  }

  speak(text, lang = 'en') {
    const clean = String(text || '').trim();
    if (!clean || !this.supported) return false;
    this.stop();

    const utt = new SpeechSynthesisUtterance(clean);
    const langTagMap = { en: 'en-US', ja: 'ja-JP', fr: 'fr-FR', de: 'de-DE', es: 'es-ES', zh: 'zh-CN' };
    utt.lang = langTagMap[(lang || 'en').slice(0, 2)] || 'en-US';
    const voice = this.pickVoice(lang);
    if (voice) utt.voice = voice;
    utt.rate = Math.max(0.6, Math.min(1.8, Number(store.settings.ttsRate) || 1.0));
    window.speechSynthesis.speak(utt);
    return true;
  }

  /**
   * Play audio URL (e.g. from Free Dictionary API) with automatic fallback to Web Speech TTS.
   */
  playAudioOrSpeak(audioUrl, word, lang = 'en') {
    if (audioUrl) {
      try {
        const audio = new Audio(audioUrl);
        audio.play().catch(() => this.speak(word, lang));
        return;
      } catch {}
    }
    this.speak(word, lang);
  }
}

export const tts = new TtsEngine();
