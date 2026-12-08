/* ==========================================================
   CHAOS CHICKEN – sound.js
   Alle Sounds werden live per Web Audio API erzeugt.
   Keine externen Audio-Dateien nötig.

   Nutzung (global):
     Sound.play('jump')       // oder direkt: Sound.jump()
     Sound.toggleMute()
     Sound.setMuted(true)

   Verfügbare Sounds:
     jump, wallJump, place, explosion, hit, goal, roundWin
     + Extras: click, select, pick, tick, countdown, go, point, deny
   ========================================================== */
'use strict';

class SoundManager {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.compressor = null;
    this.noiseBuffer = null;

    this.volume = 0.6;
    this.muted = this._loadMuted();
    this._unlocked = false;
    this._lastPlayed = Object.create(null);

    this.button = null;

    // iOS/iPadOS: Audio darf erst nach einer Nutzer-Geste starten
    this._unlockHandler = this._unlock.bind(this);
    ['pointerdown', 'touchstart', 'touchend', 'mousedown', 'keydown'].forEach((ev) => {
      window.addEventListener(ev, this._unlockHandler, { passive: true, capture: true });
    });

    // Im Hintergrund pausieren, beim Zurückkehren fortsetzen
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) {
        this.ctx.suspend().catch(() => {});
      } else if (!this.muted) {
        this.ctx.resume().catch(() => {});
      }
    });

    // Taste M = Ton an/aus
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      this.toggleMute();
    });

    // Mute-Button verbinden
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => this._bindButton());
    } else {
      this._bindButton();
    }
  }

  /* ───────────── Setup ───────────── */

  _init() {
    if (this.ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;

    try {
      this.ctx = new AC();
    } catch (err) {
      console.warn('[Sound] AudioContext konnte nicht erstellt werden:', err);
      return false;
    }

    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -14;
    this.compressor.knee.value = 10;
    this.compressor.ratio.value = 4;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.2;

    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;

    this.master.connect(this.compressor);
    this.compressor.connect(this.ctx.destination);

    // 2 Sekunden weißes Rauschen als wiederverwendbarer Puffer
    const len = Math.floor(this.ctx.sampleRate * 2);
    this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    return true;
  }

  _unlock() {
    if (!this._init()) return;

    if (this.ctx.state === 'suspended' && !this.muted) {
      this.ctx.resume().catch(() => {});
    }

    if (!this._unlocked) {
      // Stiller Mini-Puffer schaltet Audio auf iOS frei
      try {
        const buf = this.ctx.createBuffer(1, 1, 22050);
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.connect(this.ctx.destination);
        src.start(0);
        this._unlocked = true;
      } catch (e) { /* ignorieren */ }
    }

    if (this._unlocked && this.ctx.state === 'running') {
      ['pointerdown', 'touchstart', 'touchend', 'mousedown', 'keydown'].forEach((ev) => {
        window.removeEventListener(ev, this._unlockHandler, { capture: true });
      });
    }
  }

  /** Liefert den AudioContext, wenn Ton abgespielt werden darf – sonst null. */
  _ready() {
    if (this.muted) return null;
    if (!this._init()) return null;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  /** Verhindert, dass derselbe Sound im selben Moment 10× übereinander liegt. */
  _throttle(name, ms = 35) {
    const now = performance.now();
    const last = this._lastPlayed[name] || 0;
    if (now - last < ms) return false;
    this._lastPlayed[name] = now;
    return true;
  }

  /* ───────────── Bausteine ───────────── */

  /**
   * Einzelner Oszillator-Ton mit Hüllkurve und optionalem Pitch-Sweep.
   */
  _tone({
    type = 'square',
    f0 = 440,
    f1 = null,
    dur = 0.15,
    vol = 0.2,
    delay = 0,
    attack = 0.005,
    curve = 'exp',
    detune = 0,
  } = {}) {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.detune.value = detune;
    osc.frequency.setValueAtTime(Math.max(1, f0), t);
    if (f1 !== null && f1 !== f0) {
      if (curve === 'exp') {
        osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
      } else {
        osc.frequency.linearRampToValueAtTime(Math.max(1, f1), t + dur);
      }
    }

    const peak = Math.max(0.0002, vol);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + Math.max(0.001, attack));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  /**
   * Gefiltertes Rauschen (für Knall, Kratzen, Klacken, Explosion).
   */
  _noise({
    dur = 0.2,
    vol = 0.3,
    delay = 0,
    filter = 'lowpass',
    f0 = 2000,
    f1 = null,
    q = 1,
    attack = 0.003,
  } = {}) {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    const flt = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    src.buffer = this.noiseBuffer;

    flt.type = filter;
    flt.Q.value = q;
    flt.frequency.setValueAtTime(Math.max(20, f0), t);
    if (f1 !== null && f1 !== f0) {
      flt.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    }

    const peak = Math.max(0.0002, vol);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + Math.max(0.001, attack));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    src.connect(flt);
    flt.connect(gain);
    gain.connect(this.master);

    const maxOffset = Math.max(0, this.noiseBuffer.duration - dur - 0.1);
    src.start(t, Math.random() * maxOffset);
    src.stop(t + dur + 0.05);
  }

  /** Kleine Hilfe: Notenfolge abspielen. notes = [[freq, start, dauer], ...] */
  _seq(notes, { type = 'square', vol = 0.15, octaveLayer = false } = {}) {
    for (const [f, start, dur] of notes) {
      this._tone({ type, f0: f, dur, vol, delay: start, attack: 0.008 });
      if (octaveLayer) {
        this._tone({ type: 'triangle', f0: f / 2, dur, vol: vol * 0.8, delay: start, attack: 0.008 });
      }
    }
  }

  /* ───────────── Spiel-Sounds ───────────── */

  /** Normaler Sprung: fröhliches "Bwoip". */
  jump() {
    if (!this._ready() || !this._throttle('jump', 60)) return;
    this._tone({ type: 'square', f0: 260, f1: 640, dur: 0.14, vol: 0.16 });
    this._tone({ type: 'triangle', f0: 520, f1: 1280, dur: 0.1, vol: 0.08 });
  }

  /** Wandsprung: Kratzer an der Wand + doppeltes "Boing". */
  wallJump() {
    if (!this._ready() || !this._throttle('wallJump', 60)) return;
    this._noise({ dur: 0.06, vol: 0.28, filter: 'highpass', f0: 2200, q: 0.8 });
    this._tone({ type: 'square', f0: 420, f1: 880, dur: 0.09, vol: 0.15 });
    this._tone({ type: 'square', f0: 620, f1: 1300, dur: 0.1, vol: 0.12, delay: 0.07 });
  }

  /** Bauteil platzieren: dumpfes "Klonk" mit Klick. */
  place() {
    if (!this._ready() || !this._throttle('place', 50)) return;
    this._tone({ type: 'sine', f0: 230, f1: 70, dur: 0.2, vol: 0.55 });
    this._noise({ dur: 0.07, vol: 0.35, filter: 'bandpass', f0: 900, q: 2.5 });
    this._tone({ type: 'square', f0: 1400, dur: 0.03, vol: 0.06 });
    this._tone({ type: 'triangle', f0: 660, f1: 990, dur: 0.08, vol: 0.07, delay: 0.06 });
  }

  /** Explosion / Bombe: tiefer Boom mit Rauschen und Knistern. */
  explosion() {
    if (!this._ready() || !this._throttle('explosion', 80)) return;
    this._noise({ dur: 0.95, vol: 0.9, filter: 'lowpass', f0: 3200, f1: 110, q: 0.7, attack: 0.002 });
    this._tone({ type: 'sine', f0: 150, f1: 32, dur: 0.75, vol: 0.85 });
    this._tone({ type: 'sawtooth', f0: 95, f1: 30, dur: 0.4, vol: 0.22 });
    for (let i = 0; i < 5; i++) {
      this._noise({
        dur: 0.05,
        vol: 0.18,
        filter: 'highpass',
        f0: 2500 + Math.random() * 2500,
        delay: 0.12 + Math.random() * 0.45,
      });
    }
  }

  /** Treffer / Crash: Figur stirbt oder wird getroffen. */
  hit() {
    if (!this._ready() || !this._throttle('hit', 70)) return;
    this._tone({ type: 'sawtooth', f0: 540, f1: 65, dur: 0.32, vol: 0.24 });
    this._noise({ dur: 0.2, vol: 0.5, filter: 'lowpass', f0: 1900, f1: 280, q: 1 });
    this._tone({ type: 'square', f0: 170, f1: 55, dur: 0.2, vol: 0.18, delay: 0.03 });
  }

  /** Ziel erreicht: aufsteigendes Arpeggio mit Glitzer. */
  goal() {
    if (!this._ready() || !this._throttle('goal', 120)) return;
    const C5 = 523.25, E5 = 659.25, G5 = 783.99, C6 = 1046.5;
    this._seq([[C5, 0, 0.12], [E5, 0.08, 0.12], [G5, 0.16, 0.12], [C6, 0.24, 0.28]],
      { type: 'square', vol: 0.14, octaveLayer: true });
    this._tone({ type: 'sine', f0: 2093, dur: 0.35, vol: 0.07, delay: 0.34 });
    this._tone({ type: 'sine', f0: 2637, dur: 0.3, vol: 0.05, delay: 0.42 });
  }

  /** Runden-Sieg: kleine Fanfare. */
  roundWin() {
    if (!this._ready() || !this._throttle('roundWin', 400)) return;
    const G4 = 392.0, C5 = 523.25, E5 = 659.25, G5 = 783.99, A5 = 880.0, C6 = 1046.5;

    // Melodie
    this._seq([
      [G4, 0.00, 0.11],
      [G4, 0.13, 0.11],
      [G4, 0.26, 0.11],
      [C5, 0.40, 0.38],
      [E5, 0.80, 0.14],
      [G5, 0.96, 0.14],
      [A5, 1.12, 0.12],
      [C6, 1.26, 0.6],
    ], { type: 'square', vol: 0.13 });

    // Harmonie
    this._seq([
      [E5 / 2, 0.40, 0.38],
      [C5, 1.26, 0.6],
      [E5, 1.26, 0.6],
    ], { type: 'triangle', vol: 0.12 });

    // Bass
    this._seq([
      [C5 / 4, 0.40, 0.38],
      [G4 / 4, 0.80, 0.3],
      [C5 / 4, 1.26, 0.6],
    ], { type: 'triangle', vol: 0.22 });

    // Becken am Schluss
    this._noise({ dur: 0.8, vol: 0.22, filter: 'highpass', f0: 5000, delay: 1.26, q: 0.5 });
  }

  /* ───────────── UI-/Extra-Sounds ───────────── */

  /** Menü-Klick. */
  click() {
    if (!this._ready() || !this._throttle('click', 30)) return;
    this._tone({ type: 'square', f0: 880, f1: 660, dur: 0.05, vol: 0.09 });
  }

  /** Auswahl wechseln (Charakter / Party-Box Cursor). */
  select() {
    if (!this._ready() || !this._throttle('select', 30)) return;
    this._tone({ type: 'triangle', f0: 600, f1: 760, dur: 0.06, vol: 0.12 });
  }

  /** Bauteil aus der Party-Box geschnappt. */
  pick() {
    if (!this._ready() || !this._throttle('pick', 50)) return;
    this._tone({ type: 'square', f0: 500, f1: 1000, dur: 0.08, vol: 0.12 });
    this._tone({ type: 'square', f0: 750, f1: 1500, dur: 0.1, vol: 0.1, delay: 0.06 });
  }

  /** Timer-Ticken in den letzten Sekunden. */
  tick() {
    if (!this._ready() || !this._throttle('tick', 150)) return;
    this._tone({ type: 'square', f0: 1200, dur: 0.04, vol: 0.08 });
    this._noise({ dur: 0.03, vol: 0.08, filter: 'highpass', f0: 4000 });
  }

  /** Countdown-Piep (3, 2, 1). */
  countdown() {
    if (!this._ready() || !this._throttle('countdown', 150)) return;
    this._tone({ type: 'square', f0: 660, dur: 0.14, vol: 0.14 });
  }

  /** Startschuss "LOS!". */
  go() {
    if (!this._ready() || !this._throttle('go', 150)) return;
    this._tone({ type: 'square', f0: 990, dur: 0.32, vol: 0.15 });
    this._tone({ type: 'square', f0: 1320, dur: 0.32, vol: 0.09, detune: 6 });
  }

  /** Punkte-Balken wächst. */
  point() {
    if (!this._ready() || !this._throttle('point', 45)) return;
    const f = 700 + Math.random() * 300;
    this._tone({ type: 'triangle', f0: f, f1: f * 1.5, dur: 0.09, vol: 0.12 });
  }

  /** Nicht erlaubt (z. B. Bauteil kann dort nicht hin). */
  deny() {
    if (!this._ready() || !this._throttle('deny', 120)) return;
    this._tone({ type: 'square', f0: 180, dur: 0.09, vol: 0.12 });
    this._tone({ type: 'square', f0: 140, dur: 0.12, vol: 0.12, delay: 0.1 });
  }

  /* ───────────── Öffentliche API ───────────── */

  /** Sound per Name abspielen, z. B. Sound.play('explosion'). */
  play(name) {
    if (typeof name !== 'string' || name.startsWith('_')) return;
    const fn = this[name];
    if (typeof fn !== 'function' || SoundManager.RESERVED.has(name)) return;
    try {
      fn.call(this);
    } catch (err) {
      console.warn(`[Sound] Fehler bei "${name}":`, err);
    }
  }

  setVolume(v) {
    this.volume = Math.min(1, Math.max(0, Number(v) || 0));
    if (this.master && !this.muted) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  setMuted(muted) {
    this.muted = !!muted;
    this._saveMuted();

    if (this.ctx && this.master) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, now, 0.02);
      if (!this.muted && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    }

    this._updateButton();
    if (!this.muted) this.click();
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  isMuted() {
    return this.muted;
  }

  /* ───────────── Mute-Button ───────────── */

  _bindButton() {
    this.button = document.getElementById('muteBtn');
    if (!this.button) return;
    this.button.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.toggleMute();
      this.button.blur();
    });
    this._updateButton();
  }

  _updateButton() {
    const btn = this.button;
    if (!btn) return;
    const icon = btn.querySelector('.mute-icon') || btn;
    icon.textContent = this.muted ? '🔇' : '🔊';
    btn.classList.toggle('muted', this.muted);
    btn.setAttribute('aria-pressed', String(this.muted));
    btn.setAttribute('aria-label', this.muted ? 'Ton an' : 'Ton aus');
    btn.title = this.muted ? 'Ton an (M)' : 'Ton aus (M)';

    btn.classList.remove('bump');
    void btn.offsetWidth; // Animation neu starten
    btn.classList.add('bump');
  }

  /* ───────────── Speicher ───────────── */

  _loadMuted() {
    try {
      return localStorage.getItem('chaoschicken.muted') === '1';
    } catch (e) {
      return false;
    }
  }

  _saveMuted() {
    try {
      localStorage.setItem('chaoschicken.muted', this.muted ? '1' : '0');
    } catch (e) { /* privater Modus o. ä. – egal */ }
  }
}

// Methoden, die nicht über play() aufgerufen werden dürfen
SoundManager.RESERVED = new Set([
  'constructor', 'play', 'setVolume', 'setMuted', 'toggleMute', 'isMuted',
]);

// Globale Instanz für alle anderen Skripte
window.SoundManager = SoundManager;
window.Sound = new SoundManager();
