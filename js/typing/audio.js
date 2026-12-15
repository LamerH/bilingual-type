/**
 * Zero-dependency Web Audio API Procedural Typing Sound Synthesizer.
 * Generates tactile mechanical switches, classic typewriter clacks + carriage return bell,
 * soft membrane clicks, gentle error thuds, and completion chimes with <2ms latency.
 */

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.noiseBuf = null;
  }

  _ensureCtx() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      // Pre-generate 80ms white noise buffer for tactile switch clicks
      const len = Math.floor(this.ctx.sampleRate * 0.08);
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.22));
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playKey({ profile = 'mechanical', volume = 0.5, isSpace = false, isEnter = false } = {}) {
    const ctx = this._ensureCtx();
    if (!ctx || volume <= 0) return;
    const now = ctx.currentTime;
    const v = Math.min(1, Math.max(0.05, volume));
    const jitter = 0.94 + Math.random() * 0.12; // subtle organic pitch variation

    if (profile === 'typewriter') {
      // Crisp metallic strike + optional carriage return ding on Enter
      this._burstNoise(ctx, now, 3400 * jitter, 2.2, 0.032, 0.24 * v);
      this._tone(ctx, now, 'triangle', (isSpace ? 150 : 230) * jitter, 75, 0.045, 0.16 * v);
      if (isEnter) {
        this._tone(ctx, now + 0.02, 'sine', 2093, 2080, 0.36, 0.15 * v);
        this._tone(ctx, now + 0.02, 'sine', 4186, 4170, 0.22, 0.06 * v);
      }
      return;
    }

    if (profile === 'soft') {
      // Gentle muted tactile tap
      this._tone(ctx, now, 'sine', (isSpace ? 190 : 320) * jitter, 110, 0.035, 0.14 * v);
      this._burstNoise(ctx, now, 1200 * jitter, 1.0, 0.018, 0.06 * v);
      return;
    }

    // Default: 'mechanical' (Tactile Brown/Blue switch blend)
    this._burstNoise(ctx, now, (isSpace ? 1900 : 2800) * jitter, 1.8, 0.024, 0.19 * v);
    this._tone(ctx, now, 'triangle', (isSpace ? 135 : 195) * jitter, 68, 0.038, 0.15 * v);
    if (isEnter) {
      this._tone(ctx, now + 0.01, 'sine', 520, 310, 0.055, 0.12 * v);
    }
  }

  playError(volume = 0.5) {
    const ctx = this._ensureCtx();
    if (!ctx || volume <= 0) return;
    const now = ctx.currentTime;
    const v = Math.min(1, Math.max(0.05, volume));
    this._tone(ctx, now, 'sawtooth', 165, 115, 0.09, 0.1 * v);
  }

  playSuccess(volume = 0.5) {
    const ctx = this._ensureCtx();
    if (!ctx || volume <= 0) return;
    const now = ctx.currentTime;
    const v = Math.min(1, Math.max(0.05, volume));
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      this._tone(ctx, now + idx * 0.07, 'sine', freq, freq, 0.24, 0.11 * v);
    });
  }

  _tone(ctx, startTime, type, freqStart, freqEnd, duration, peakGain) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, startTime);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + duration);
    }
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.01);
  }

  _burstNoise(ctx, startTime, filterFreq, q, duration, peakGain) {
    if (!this.noiseBuf) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, startTime);
    filter.Q.setValueAtTime(q, startTime);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(peakGain, startTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(startTime);
    src.stop(startTime + duration + 0.01);
  }
}

export const soundEngine = new SoundEngine();
