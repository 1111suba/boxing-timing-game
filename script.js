(() => {
  "use strict";

  // =========================================================================
  // 1. GAME CONFIGURATION & RING GEOMETRY CONSTANTS
  // =========================================================================
  const VIRTUAL_W = 1280;
  const VIRTUAL_H = 720;
  const STORAGE_KEY = "ringside_game_v1";
  const MUTE_STORAGE_KEY = "ringside_muted_v1";
  const SETTINGS_STORAGE_KEY = "ringside_settings_v1";

  const CONTROL_SCHEMES = {
    classic: { jab: "a", heavy: "d", block: "s", slip: "w", counter: " " },
    arrows: { jab: "arrowleft", heavy: "arrowright", block: "arrowdown", slip: "arrowup", counter: "shift" },
  };

  const DEFAULT_SETTINGS = {
    sfxVolume: 80,
    musicEnabled: true,
    musicVolume: 45,
    muted: false,
    controlScheme: "classic",
    customKeys: { ...CONTROL_SCHEMES.classic },
    showTouchDock: true,
  };

  function formatKeyLabel(key) {
    if (!key) return "—";
    if (key === " ") return "SPACE";
    if (key === "arrowleft") return "←";
    if (key === "arrowright") return "→";
    if (key === "arrowup") return "↑";
    if (key === "arrowdown") return "↓";
    if (key === "shift") return "SHIFT";
    return key.toUpperCase();
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) {
        const legacyMuted = localStorage.getItem(MUTE_STORAGE_KEY) === "1";
        return { ...DEFAULT_SETTINGS, muted: legacyMuted, customKeys: { ...CONTROL_SCHEMES.classic } };
      }
      const p = JSON.parse(raw);
      return {
        sfxVolume: clamp(Number.isFinite(p.sfxVolume) ? p.sfxVolume : 80, 0, 100),
        musicEnabled: p.musicEnabled !== undefined ? Boolean(p.musicEnabled) : true,
        musicVolume: clamp(Number.isFinite(p.musicVolume) ? p.musicVolume : 45, 0, 100),
        muted: Boolean(p.muted),
        controlScheme: ["classic", "arrows", "custom"].includes(p.controlScheme) ? p.controlScheme : "classic",
        customKeys: {
          ...CONTROL_SCHEMES.classic,
          ...(p.customKeys && typeof p.customKeys === "object" ? p.customKeys : {}),
        },
        showTouchDock: p.showTouchDock !== undefined ? Boolean(p.showTouchDock) : true,
      };
    } catch {
      return { ...DEFAULT_SETTINGS, customKeys: { ...CONTROL_SCHEMES.classic } };
    }
  }

  function saveSettings(settings) {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
      localStorage.setItem(MUTE_STORAGE_KEY, settings.muted ? "1" : "0");
    } catch {
      // Ignore storage errors
    }
  }

  // Single source of truth for ring geometry & dynamic fighter movement bounds
  const RING_BOUNDS = {
    backLeft: 205,
    backRight: 1075,
    frontLeft: 28,
    frontRight: 1252,
    backY: 392,
    frontY: 632,
    floorY: 590,
    minFighterY: 472,
    maxFighterY: 604,
    sidePadding: 118,
    minFighterGap: 250,
    maxFighterGap: 680,
    playerStartX: 470,
    enemyStartX: 810,
    minFighterX: 177,
    maxFighterX: 1103,
    centerX: VIRTUAL_W * 0.5,
    ropeYs: [286, 336, 386],
    ropeColors: ["#ef4444", "#f8fafc", "#3b82f6"],
    frontRopeYs: [342, 422, 502],
  };

  /**
   * Compute exact perspective mat left/right edges and safe fighter X bounds at depth y.
   */
  function getRingEdgesAtY(y = RING_BOUNDS.floorY, padding = RING_BOUNDS.sidePadding) {
    const safeY = clamp(y, RING_BOUNDS.minFighterY, RING_BOUNDS.maxFighterY);
    const t = (safeY - RING_BOUNDS.backY) / (RING_BOUNDS.frontY - RING_BOUNDS.backY);
    const left = lerp(RING_BOUNDS.backLeft, RING_BOUNDS.frontLeft, t);
    const right = lerp(RING_BOUNDS.backRight, RING_BOUNDS.frontRight, t);
    return {
      left,
      right,
      minX: left + padding,
      maxX: right - padding,
    };
  }

  /**
   * Compute the dynamic action-cue / impact world coordinate anchored to the active boxer.
   */
  function getCueAnchor(type, player, enemy) {
    if (type === "jab") return { x: enemy.baseX - 60, y: enemy.baseY - 275 };
    if (type === "heavy") return { x: enemy.baseX - 50, y: enemy.baseY - 240 };
    if (type === "counter") return { x: enemy.baseX - 65, y: enemy.baseY - 280 };
    if (type === "block") return { x: player.baseX + 55, y: player.baseY - 265 };
    return { x: player.baseX + 45, y: player.baseY - 300 }; // slip
  }

  // Safe rounded-rectangle helper for browsers without CanvasRenderingContext2D.roundRect
  function roundRectPath(ctx, x, y, w, h, r) {
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(x, y, w, h, r);
      return;
    }
    const radius = Array.isArray(r) ? r[0] : r;
    const clamped = Math.min(radius, w * 0.5, h * 0.5);
    ctx.moveTo(x + clamped, y);
    ctx.arcTo(x + w, y, x + w, y + h, clamped);
    ctx.arcTo(x + w, y + h, x, y + h, clamped);
    ctx.arcTo(x, y + h, x, y, clamped);
    ctx.arcTo(x, y, x + w, y, clamped);
    ctx.closePath();
  }

  const DIFFICULTIES = {
    beginner: {
      label: "Beginner",
      enemyName: "BRUISER BEN",
      rounds: 3,
      roundSeconds: 60,
      restSeconds: 10,
      enemyHp: 160,
      // Very slow, welcoming start with forgiving timing windows (ramps up gently across rounds)
      enemyAnimSpeed: 0.68,
      cueDurationMin: 1.55,
      cueDurationMax: 1.9,
      cueGapMin: 0.85,
      cueGapMax: 1.25,
      perfectWindow: 0.22,
      goodWindow: 0.42,
      enemyDamage: 7,
      attackIntervalMin: 4.4,
      attackIntervalMax: 5.8,
      maxConsecutiveAttacks: 1,
      comboChainDelay: null,
      enemyScaleX: 1.09,
      enemyScaleY: 1.05,
      enemyColors: {
        style: "bruiser",
        skin: "#c98b63",
        skinDark: "#965e3b",
        hair: "#2b211a",
        headband: null,
        shorts: "#7f1d1d",
        shortsTrim: "#f59e0b",
        boot: "#18181b",
        glove: "#ef4444",
        gloveDark: "#991b1b",
        accent: "#fbbf24",
      },
    },
    medium: {
      label: "Medium",
      enemyName: "IRON JAW",
      rounds: 3,
      roundSeconds: 90,
      restSeconds: 10,
      enemyHp: 240,
      // Balanced classic speed & attack timing
      enemyAnimSpeed: 1.0,
      cueDurationMin: 0.85,
      cueDurationMax: 1.05,
      cueGapMin: 0.56,
      cueGapMax: 0.88,
      perfectWindow: 0.11,
      goodWindow: 0.23,
      enemyDamage: 16,
      attackIntervalMin: 2.4,
      attackIntervalMax: 3.4,
      maxConsecutiveAttacks: 1,
      comboChainDelay: null,
      enemyScaleX: 1.13,
      enemyScaleY: 1.08,
      enemyColors: {
        style: "iron",
        skin: "#b87c56",
        skinDark: "#855233",
        hair: "#111827",
        headband: null,
        shorts: "#881337",
        shortsTrim: "#f43f5e",
        boot: "#090d16",
        glove: "#f43f5e",
        gloveDark: "#9f1239",
        accent: "#fde047",
      },
    },
    advanced: {
      label: "Advanced",
      enemyName: "KING VIPER",
      rounds: 5,
      roundSeconds: 90,
      restSeconds: 10,
      enemyHp: 320,
      // Fast aggressive opponent speed, tight timing & chained 2-hit combos
      enemyAnimSpeed: 1.28,
      cueDurationMin: 0.64,
      cueDurationMax: 0.82,
      cueGapMin: 0.38,
      cueGapMax: 0.62,
      perfectWindow: 0.085,
      goodWindow: 0.175,
      enemyDamage: 20,
      attackIntervalMin: 1.55,
      attackIntervalMax: 2.3,
      maxConsecutiveAttacks: 2,
      comboChainDelay: 0.32,
      enemyScaleX: 1.1,
      enemyScaleY: 1.1,
      enemyColors: {
        style: "viper",
        skin: "#a56d49",
        skinDark: "#70452b",
        hair: "#dc2626",
        headband: null,
        shorts: "#1e1b4b",
        shortsTrim: "#facc15",
        boot: "#0f0a1f",
        glove: "#dc2626",
        gloveDark: "#7f1d1d",
        accent: "#facc15",
      },
    },
  };

  // Distinct opponent attack patterns with unique windup, strike animation, defense, and timing
  const ENEMY_ATTACKS = {
    straight_jab: {
      key: "straight_jab",
      label: "JAB!",
      defense: "block",
      windupPose: "windup_jab",
      strikePose: "jab",
      durationScale: 0.9,
      damageScale: 0.8,
      color: "#f43f5e",
      whooshPitch: 1.16,
    },
    power_hook: {
      key: "power_hook",
      label: "HOOK!",
      defense: "slip",
      windupPose: "windup_hook",
      strikePose: "hook",
      durationScale: 1.12,
      damageScale: 1.2,
      color: "#f59e0b",
      whooshPitch: 0.78,
    },
    sky_uppercut: {
      key: "sky_uppercut",
      label: "UPPERCUT!",
      defense: "slip",
      windupPose: "windup_uppercut",
      strikePose: "uppercut",
      durationScale: 1.22,
      damageScale: 1.35,
      color: "#fb7185",
      whooshPitch: 0.62,
    },
  };
  const ENEMY_ATTACK_KEYS = Object.keys(ENEMY_ATTACKS);

  const ACTION_META = {
    jab: { label: "JAB", color: "#38bdf8", keyHint: "A/J", x: 750, y: 315 },
    heavy: { label: "HEAVY", color: "#facc15", keyHint: "D/K", x: 760, y: 350 },
    counter: { label: "UPPERCUT!", color: "#fde047", keyHint: "SPACE/E", x: 745, y: 310 },
    block: { label: "BLOCK", color: "#f43f5e", keyHint: "S/L", x: 525, y: 325 },
    slip: { label: "SLIP", color: "#a78bfa", keyHint: "W/I", x: 515, y: 290 },
  };

  // =========================================================================
  // 2. SOUND ENGINE (Web Audio API — zero external assets)
  // =========================================================================
  class SoundEngine {
    constructor(settings = DEFAULT_SETTINGS) {
      this.ctx = null;
      this.master = null;
      this.musicGain = null;
      this.noiseBuffer = null;
      this.muted = Boolean(settings.muted);
      this.sfxVolume = clamp((settings.sfxVolume ?? 80) / 100, 0, 1);
      this.musicEnabled = Boolean(settings.musicEnabled ?? true);
      this.musicVolume = clamp((settings.musicVolume ?? 45) / 100, 0, 1);
      this.musicTimer = null;
      this.musicStep = 0;
    }

    applySettings(settings) {
      this.muted = Boolean(settings.muted);
      this.sfxVolume = clamp(settings.sfxVolume / 100, 0, 1);
      this.musicEnabled = Boolean(settings.musicEnabled);
      this.musicVolume = clamp(settings.musicVolume / 100, 0, 1);
      if (this.ctx) {
        if (this.master) {
          this.master.gain.setTargetAtTime(this.muted ? 0 : this.sfxVolume, this.ctx.currentTime, 0.015);
        }
        if (this.musicGain) {
          const mg = this.muted || !this.musicEnabled ? 0 : this.musicVolume * 0.28;
          this.musicGain.gain.setTargetAtTime(mg, this.ctx.currentTime, 0.025);
        }
      }
      if (this.musicEnabled && !this.muted) {
        this.startMusic();
      } else {
        this.stopMusic();
      }
    }

    setMuted(flag) {
      this.muted = Boolean(flag);
      try {
        localStorage.setItem(MUTE_STORAGE_KEY, this.muted ? "1" : "0");
      } catch {
        // Ignore storage errors
      }
      if (this.ctx) {
        if (this.master) {
          this.master.gain.setTargetAtTime(this.muted ? 0 : this.sfxVolume, this.ctx.currentTime, 0.015);
        }
        if (this.musicGain) {
          const mg = this.muted || !this.musicEnabled ? 0 : this.musicVolume * 0.28;
          this.musicGain.gain.setTargetAtTime(mg, this.ctx.currentTime, 0.02);
        }
      }
      if (this.muted) {
        this.stopMusic();
      } else if (this.musicEnabled) {
        this.startMusic();
      }
    }

    ensure() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      if (!this.ctx) {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : this.sfxVolume;
        this.master.connect(this.ctx.destination);
        this.musicGain = this.ctx.createGain();
        this.musicGain.gain.value = this.muted || !this.musicEnabled ? 0 : this.musicVolume * 0.28;
        this.musicGain.connect(this.ctx.destination);
        const len = Math.floor(this.ctx.sampleRate * 0.6);
        this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = this.noiseBuffer.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      if (this.musicEnabled && !this.muted && !this.musicTimer) {
        this.startMusic();
      }
      return true;
    }

    /** Energetic 128 BPM zero-asset Web Audio arcade boxing beat loop. */
    startMusic() {
      if (this.musicTimer || !this.ctx || !this.musicGain || this.muted || !this.musicEnabled) return;
      const bassNotes = [73.42, 73.42, 87.31, 73.42, 98.0, 73.42, 110.0, 87.31]; // D minor riff
      const stepMs = 234; // ~128 BPM eighth notes
      this.musicTimer = setInterval(() => {
        if (!this.ctx || this.ctx.state !== "running" || this.muted || !this.musicEnabled) return;
        const t = this.ctx.currentTime;
        const step = this.musicStep % 8;
        this.musicStep += 1;

        // Punchy kick on 0, 2, 4, 6
        if (step % 2 === 0) {
          const k = this.ctx.createOscillator();
          const kg = this.ctx.createGain();
          k.type = "sine";
          k.frequency.setValueAtTime(145, t);
          k.frequency.exponentialRampToValueAtTime(42, t + 0.11);
          kg.gain.setValueAtTime(0.65, t);
          kg.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
          k.connect(kg);
          kg.connect(this.musicGain);
          k.start(t);
          k.stop(t + 0.14);
        }

        // Crisp snare on 2, 6
        if (step === 2 || step === 6) {
          const s = this.ctx.createBufferSource();
          s.buffer = this.noiseBuffer;
          const f = this.ctx.createBiquadFilter();
          f.type = "highpass";
          f.frequency.setValueAtTime(1200, t);
          const sg = this.ctx.createGain();
          sg.gain.setValueAtTime(0.28, t);
          sg.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
          s.connect(f);
          f.connect(sg);
          sg.connect(this.musicGain);
          s.start(t);
          s.stop(t + 0.09);
        }

        // Off-beat hi-hat on odd steps
        if (step % 2 === 1) {
          const h = this.ctx.createBufferSource();
          h.buffer = this.noiseBuffer;
          const hf = this.ctx.createBiquadFilter();
          hf.type = "highpass";
          hf.frequency.setValueAtTime(5200, t);
          const hg = this.ctx.createGain();
          hg.gain.setValueAtTime(0.11, t);
          hg.gain.exponentialRampToValueAtTime(0.001, t + 0.038);
          h.connect(hf);
          hf.connect(hg);
          hg.connect(this.musicGain);
          h.start(t);
          h.stop(t + 0.045);
        }

        // Driving arcade synth bass pulse
        const b = this.ctx.createOscillator();
        const bf = this.ctx.createBiquadFilter();
        const bg = this.ctx.createGain();
        b.type = "sawtooth";
        b.frequency.setValueAtTime(bassNotes[step], t);
        bf.type = "lowpass";
        bf.frequency.setValueAtTime(420, t);
        bg.gain.setValueAtTime(0.22, t);
        bg.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
        b.connect(bf);
        bf.connect(bg);
        bg.connect(this.musicGain);
        b.start(t);
        b.stop(t + 0.2);
      }, stepMs);
    }

    stopMusic() {
      if (this.musicTimer) {
        clearInterval(this.musicTimer);
        this.musicTimer = null;
      }
    }

    canPlay() {
      return !this.muted && this.ensure();
    }

    playBell(strikes = 1) {
      if (!this.canPlay()) return;
      for (let s = 0; s < strikes; s++) {
        const start = this.ctx.currentTime + s * 0.24;
        const partials = [
          { f: 688, a: 0.38, d: 2.1 },
          { f: 1378, a: 0.24, d: 1.7 },
          { f: 1842, a: 0.18, d: 1.4 },
          { f: 2496, a: 0.13, d: 1.1 },
          { f: 3180, a: 0.08, d: 0.85 },
        ];
        partials.forEach(({ f, a, d }) => {
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = "sine";
          osc.frequency.setValueAtTime(f, start);
          osc.frequency.exponentialRampToValueAtTime(f * 0.996, start + d);
          g.gain.setValueAtTime(0.0001, start);
          g.gain.linearRampToValueAtTime(a, start + 0.003);
          g.gain.exponentialRampToValueAtTime(0.0001, start + d);
          osc.connect(g);
          g.connect(this.master);
          osc.start(start);
          osc.stop(start + d + 0.05);
        });
      }
    }

    playClapper() {
      if (!this.canPlay()) return;
      [0, 0.13, 0.26].forEach((offset) => {
        const t = this.ctx.currentTime + offset;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.setValueAtTime(1650, t);
        filter.Q.setValueAtTime(2.8, t);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.6, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
        src.connect(filter);
        filter.connect(g);
        g.connect(this.master);
        src.start(t);
        src.stop(t + 0.08);
      });
    }

    playBeep(high = false) {
      if (!this.canPlay()) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(high ? 1046 : 740, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (high ? 0.22 : 0.12));
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.24);
    }

    playWhoosh(pitch = 1) {
      if (!this.canPlay()) return;
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(900 * pitch, t);
      filter.frequency.exponentialRampToValueAtTime(260 * pitch, t + 0.14);
      filter.Q.setValueAtTime(1.5, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.26, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      src.connect(filter);
      filter.connect(g);
      g.connect(this.master);
      src.start(t);
      src.stop(t + 0.17);
    }

    playPunch(power = "light") {
      if (!this.canPlay()) return;
      const t = this.ctx.currentTime;
      const isCrit = power === "crit";
      const isHeavy = power === "heavy" || isCrit;

      // Sub thump body
      const osc = this.ctx.createOscillator();
      const og = this.ctx.createGain();
      osc.type = isHeavy ? "triangle" : "sine";
      osc.frequency.setValueAtTime(isCrit ? 190 : isHeavy ? 155 : 185, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + (isHeavy ? 0.22 : 0.13));
      og.gain.setValueAtTime(isCrit ? 0.85 : isHeavy ? 0.65 : 0.45, t);
      og.gain.exponentialRampToValueAtTime(0.0001, t + (isHeavy ? 0.24 : 0.15));
      osc.connect(og);
      og.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.25);

      // Leather slap transient
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(isCrit ? 1400 : 950, t);
      filter.Q.setValueAtTime(1.1, t);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(isCrit ? 0.72 : isHeavy ? 0.55 : 0.35, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + (isHeavy ? 0.11 : 0.07));
      src.connect(filter);
      filter.connect(ng);
      ng.connect(this.master);
      src.start(t);
      src.stop(t + 0.12);

      // Metallic ping highlight on perfect crit
      if (isCrit) {
        const ping = this.ctx.createOscillator();
        const pg = this.ctx.createGain();
        ping.type = "sine";
        ping.frequency.setValueAtTime(1180, t);
        ping.frequency.exponentialRampToValueAtTime(1560, t + 0.12);
        pg.gain.setValueAtTime(0.18, t);
        pg.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        ping.connect(pg);
        pg.connect(this.master);
        ping.start(t);
        ping.stop(t + 0.2);
      }
    }

    playParry() {
      if (!this.canPlay()) return;
      const t = this.ctx.currentTime;
      [880, 1320].forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, t + idx * 0.03);
        g.gain.setValueAtTime(0.28, t + idx * 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, t + idx * 0.03 + 0.24);
        osc.connect(g);
        g.connect(this.master);
        osc.start(t + idx * 0.03);
        osc.stop(t + idx * 0.03 + 0.25);
      });
    }

    playBlockThud() {
      if (!this.canPlay()) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(115, t);
      osc.frequency.exponentialRampToValueAtTime(52, t + 0.1);
      g.gain.setValueAtTime(0.35, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.14);
    }

    playCrowdCheer() {
      if (!this.canPlay()) return;
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(620, t);
      filter.frequency.linearRampToValueAtTime(980, t + 0.18);
      filter.frequency.linearRampToValueAtTime(480, t + 0.55);
      filter.Q.setValueAtTime(0.85, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.12);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.58);
      src.connect(filter);
      filter.connect(g);
      g.connect(this.master);
      src.start(t);
      src.stop(t + 0.6);
    }

    /** Crisp airy swoosh for successful Slip dodges. */
    playSlip() {
      if (!this.canPlay()) return;
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(1600, t);
      filter.frequency.exponentialRampToValueAtTime(420, t + 0.16);
      filter.Q.setValueAtTime(2.2, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.32, t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      src.connect(filter);
      filter.connect(g);
      g.connect(this.master);
      src.start(t);
      src.stop(t + 0.19);
    }

    /** Short dull buzzer thud for EARLY, LATE, WRONG, or missed timing cues. */
    playMiss() {
      if (!this.canPlay()) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(175, t);
      osc.frequency.exponentialRampToValueAtTime(92, t + 0.14);
      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(480, t);
      g.gain.setValueAtTime(0.24, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.18);
    }

    /** Explosive golden uppercut impact + rising brass triad chime for Counter Attacks. */
    playCounter() {
      if (!this.canPlay()) return;
      this.playPunch("crit");
      const t = this.ctx.currentTime;
      [523.25, 659.25, 1046.5].forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, t + i * 0.035);
        g.gain.setValueAtTime(0.0001, t + i * 0.035);
        g.gain.linearRampToValueAtTime(0.24, t + i * 0.035 + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.035 + 0.28);
        osc.connect(g);
        g.connect(this.master);
        osc.start(t + i * 0.035);
        osc.stop(t + i * 0.035 + 0.3);
      });
    }

    /** Woozy wobble sweep when an opponent is stunned / staggered. */
    playStagger() {
      if (!this.canPlay()) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(520, t);
      osc.frequency.exponentialRampToValueAtTime(340, t + 0.38);
      lfo.frequency.setValueAtTime(14, t);
      lfoGain.gain.setValueAtTime(48, t);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      lfo.start(t);
      osc.stop(t + 0.42);
      lfo.stop(t + 0.42);
    }

    /** Crisp two-tone danger alert ping before incoming enemy attacks. */
    playWarning(pitch = 1) {
      if (!this.canPlay()) return;
      const t = this.ctx.currentTime;
      [660, 880].forEach((base, idx) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = "square";
        osc.frequency.setValueAtTime(base * pitch, t + idx * 0.055);
        const lp = this.ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.setValueAtTime(1900, t + idx * 0.055);
        g.gain.setValueAtTime(0.0001, t + idx * 0.055);
        g.gain.linearRampToValueAtTime(0.12, t + idx * 0.055 + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, t + idx * 0.055 + 0.075);
        osc.connect(lp);
        lp.connect(g);
        g.connect(this.master);
        osc.start(t + idx * 0.055);
        osc.stop(t + idx * 0.055 + 0.09);
      });
    }

    /** Quick subtle leather snap when raising a held guard. */
    playGuardUp() {
      if (!this.canPlay()) return;
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(720, t);
      filter.Q.setValueAtTime(2.0, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.2, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      src.connect(filter);
      filter.connect(g);
      g.connect(this.master);
      src.start(t);
      src.stop(t + 0.07);
    }

    /** Sparkling rising chime on combo milestones (3, 5, 8, ...). */
    playComboMilestone() {
      if (!this.canPlay()) return;
      const t = this.ctx.currentTime;
      [659.25, 880, 1174.66].forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, t + i * 0.045);
        g.gain.setValueAtTime(0.14, t + i * 0.045);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.045 + 0.18);
        osc.connect(g);
        g.connect(this.master);
        osc.start(t + i * 0.045);
        osc.stop(t + i * 0.045 + 0.2);
      });
    }

    /** Clean arcade blip for UI button clicks, pause, and unmute confirmation. */
    playClick(freq = 640) {
      if (!this.canPlay()) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.18, t + 0.045);
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.08);
    }

    /** Ascending/descending arcade pause tone. */
    playPause(isPaused = true) {
      if (!this.canPlay()) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(isPaused ? 520 : 380, t);
      osc.frequency.exponentialRampToValueAtTime(isPaused ? 310 : 620, t + 0.1);
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.14);
    }

    playKO() {
      if (!this.canPlay()) return;
      this.playPunch("crit");
      this.playCrowdCheer();
      const t = this.ctx.currentTime;
      const sub = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      sub.type = "sine";
      sub.frequency.setValueAtTime(110, t);
      sub.frequency.exponentialRampToValueAtTime(28, t + 0.65);
      g.gain.setValueAtTime(0.65, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      sub.connect(g);
      g.connect(this.master);
      sub.start(t);
      sub.stop(t + 0.72);
    }
  }

  // =========================================================================
  // 3. HELPERS
  // =========================================================================
  const clamp = (v, min, max) => Math.min(Math.max(v, min), max);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (min, max) => min + Math.random() * (max - min);

  function formatMMSS(sec) {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }

  function loadBestScore() {
    try {
      return parseInt(localStorage.getItem(STORAGE_KEY) || "0", 10) || 0;
    } catch {
      return 0;
    }
  }

  function saveBestScore(val) {
    try {
      localStorage.setItem(STORAGE_KEY, String(val));
    } catch {
      // Ignore storage errors
    }
  }

  // =========================================================================
  // 4. FIGHTER ENTITY (Reusable 2D articulated boxer)
  // =========================================================================
  class Fighter {
    constructor(options) {
      this.id = options.id;
      this.side = options.side; // 1 = faces right (player), -1 = faces left (enemy)
      this.homeX = options.x;
      this.homeY = options.y;
      this.baseX = options.x;
      this.baseY = options.y;
      // Extension hooks for movement, blocking, and counterattacks
      this.vx = 0;
      this.vy = 0;
      this.moveSpeed = options.moveSpeed || 280;
      const startEdges = getRingEdgesAtY(this.baseY);
      this.minX = options.minX ?? startEdges.minX;
      this.maxX = options.maxX ?? startEdges.maxX;
      this.hitRopes = false;
      this.guardActive = false;
      this.counterReady = false;
      this.scaleX = options.scaleX ?? 1;
      this.scaleY = options.scaleY ?? 1;
      this.animSpeed = options.animSpeed ?? 1;
      this.colors = options.colors;
      this.maxHp = options.maxHp || 100;
      this.hp = this.maxHp;
      this.stamina = 100;
      this.stagger = 0;

      // Animation state
      this.pose = "idle"; // idle|jab|heavy|uppercut|block|slip|windup|hurt|stagger|ko|victory
      this.poseTimer = 0;
      this.poseDuration = 0.25;
      this.hitFlash = 0;
      this.blockImpact = 0;
      this.sweatDrops = [];
      this.bobPhase = options.id === "player" ? 0 : Math.PI * 0.72;
      this.koProgress = 0;
      this.anim = {
        bobY: 0,
        swayX: 0,
        offsetY: 0,
        lean: 0,
        crouch: 0,
        headDuck: 0,
        headTilt: 0,
        leadShoulder: 0,
        rearShoulder: 0,
        leadX: 80,
        leadY: -158,
        leadR: 29,
        leadAngle: 0,
        rearX: 40,
        rearY: -146,
        rearR: 28,
        rearAngle: 0,
        tailWhip: 0,
        torsoScaleX: 1,
        torsoScaleY: 1,
      };
    }

    /** Swap visual rival styling, build & movement speed (when selecting difficulty). */
    applyAppearance(colors, scaleX = 1, scaleY = 1, animSpeed = 1) {
      this.colors = colors;
      this.scaleX = scaleX;
      this.scaleY = scaleY;
      this.animSpeed = animSpeed;
    }

    reset(maxHp = this.maxHp) {
      this.maxHp = maxHp;
      this.hp = maxHp;
      this.stamina = 100;
      this.stagger = 0;
      this.baseX = this.homeX;
      this.baseY = this.homeY;
      this.vx = 0;
      this.vy = 0;
      this.hitRopes = false;
      this.guardActive = false;
      this.counterReady = false;
      this.pose = "idle";
      this.poseTimer = 0;
      this.hitFlash = 0;
      this.blockImpact = 0;
      this.sweatDrops = [];
      this.koProgress = 0;
      this.anim = {
        bobY: 0,
        swayX: 0,
        offsetY: 0,
        lean: 0,
        crouch: 0,
        headDuck: 0,
        headTilt: 0,
        leadShoulder: 0,
        rearShoulder: 0,
        leadX: 80,
        leadY: -158,
        leadR: 29,
        leadAngle: 0,
        rearX: 40,
        rearY: -146,
        rearR: 28,
        rearAngle: 0,
        tailWhip: 0,
        torsoScaleX: 1,
        torsoScaleY: 1,
      };
    }

    /**
     * Horizontal footwork movement clamped inside the perspective ring boundaries
     * (and optionally prevented from overlapping an opponent).
     * @param {number} direction - -1 (left), 0 (idle), or +1 (right)
     * @param {number} dt - delta time in seconds
     * @param {Fighter|null} opponent - optional opposing fighter for collision separation
     */
    move(direction, dt, opponent = null) {
      const edges = getRingEdgesAtY(this.baseY);
      let minX = Math.max(edges.minX, this.minX);
      let maxX = Math.min(edges.maxX, this.maxX);

      if (opponent) {
        if (this.side >= 0) {
          maxX = Math.min(maxX, opponent.baseX - RING_BOUNDS.minFighterGap);
        } else {
          minX = Math.max(minX, opponent.baseX + RING_BOUNDS.minFighterGap);
        }
      }

      const rawX = this.baseX + direction * this.moveSpeed * dt;
      const clampedX = clamp(rawX, minX, maxX);
      this.hitRopes = clampedX <= edges.minX + 0.5 || clampedX >= edges.maxX - 0.5;
      this.vx = dt > 0 ? (clampedX - this.baseX) / dt : 0;
      this.baseX = clampedX;
    }

    /** Clamp fighter feet inside the valid perspective ring area (safe against any offset). */
    clampInsideRing() {
      this.baseY = clamp(this.baseY, RING_BOUNDS.minFighterY, RING_BOUNDS.maxFighterY);
      const edges = getRingEdgesAtY(this.baseY);
      this.minX = edges.minX;
      this.maxX = edges.maxX;
      const prevX = this.baseX;
      this.baseX = clamp(this.baseX, edges.minX, edges.maxX);
      this.hitRopes = this.baseX !== prevX || this.baseX <= edges.minX + 0.5 || this.baseX >= edges.maxX - 0.5;
    }

    /** Future-phase hook: query whether fighter is currently in a defensive block. */
    isBlocking() {
      return this.guardActive || this.pose === "block";
    }

    /** Future-phase hook: query whether fighter can launch a counterattack. */
    canCounter() {
      return this.counterReady || this.pose === "stagger";
    }

    setPose(pose, duration = 0.28) {
      this.pose = pose;
      this.poseTimer = duration;
      this.poseDuration = Math.max(0.05, duration);
    }

    /** Trigger crisp shield ripple & pushback jolt when blocking a punch. */
    triggerBlockImpact(strength = 1) {
      this.blockImpact = Math.max(this.blockImpact, clamp(strength, 0.4, 1.3));
      this.anim.swayX -= 16 * strength;
      this.anim.torsoScaleX = 0.94;
      this.anim.torsoScaleY = 1.05;
    }

    /** Spawn sweat droplets flying off the temple on impact hits. */
    spawnSweat(count = 6) {
      for (let i = 0; i < count; i++) {
        this.sweatDrops.push({
          x: rand(-6, 18),
          y: rand(-248, -222),
          vx: rand(-190, -55),
          vy: rand(-210, -70),
          life: rand(0.28, 0.52),
          maxLife: 0.52,
          r: rand(2.2, 4.4),
        });
      }
    }

    takeDamage(amount) {
      this.hp = Math.max(0, this.hp - amount);
      this.hitFlash = 0.18;
      this.spawnSweat(this.hp <= 0 ? 12 : 7);
      // Instant snappy squash-and-recoil hit kick before smooth recovery
      this.anim.torsoScaleX = 1.09;
      this.anim.torsoScaleY = 0.91;
      if (this.hp <= 0) {
        this.setPose("ko", 99);
      } else {
        this.setPose("hurt", 0.3);
      }
    }

    /** Compute target rig values for the current pose (interpolated smoothly in update). */
    computePoseTargets() {
      const isPlayer = this.id === "player";
      const t = this.poseDuration > 0 ? 1 - clamp(this.poseTimer / this.poseDuration, 0, 1) : 1;
      // Snappy ease-out strike curve with crisp follow-through and recoil
      const punchCurve =
        t < 0.32 ? Math.sin((t / 0.32) * (Math.PI * 0.5)) : Math.cos(((t - 0.32) / 0.68) * (Math.PI * 0.5));
      const smoothCurve = Math.sin(t * Math.PI);

      // Lively asymmetric idle boxing stance (distinct footwork + breathing)
      const bounceWave = Math.sin(this.bobPhase * 2);
      const swayWave = Math.sin(this.bobPhase);
      const breatheWave = Math.sin(this.bobPhase * 1.4);
      const guardPumpL = Math.sin(this.bobPhase * 2 + 0.45) * 7;
      const guardPumpR = Math.sin(this.bobPhase * 2 - 0.85) * 5.5;

      const target = {
        bobY: Math.abs(bounceWave) * (isPlayer ? -8.5 : -6.5),
        swayX: swayWave * (isPlayer ? 11 : 8),
        offsetY: 0,
        lean: swayWave * 0.048,
        crouch: Math.max(0, bounceWave) * 3,
        headDuck: 0,
        headTilt: swayWave * 0.03,
        leadShoulder: Math.sin(this.bobPhase * 2) * 3,
        rearShoulder: -Math.sin(this.bobPhase * 2) * 2.5,
        leadX: 82 + Math.sin(this.bobPhase * 2 + 0.2) * 4,
        leadY: -160 + guardPumpL,
        leadR: 29,
        leadAngle: 0,
        leadSmear: 0,
        leadColor: isPlayer ? "#7dd3fc" : "#fda4af",
        rearX: 40 + Math.cos(this.bobPhase * 2) * 3,
        rearY: -146 + guardPumpR,
        rearR: 28,
        rearAngle: 0,
        rearSmear: 0,
        rearColor: isPlayer ? "#38bdf8" : "#f43f5e",
        tailWhip: swayWave * 5,
        torsoScaleX: 1 + breatheWave * 0.025,
        torsoScaleY: 1 - breatheWave * 0.018,
        expression: "focus",
        punchCurve,
        smoothCurve,
        blendSpeed: 15,
      };

      if (this.pose === "jab") {
        target.swayX = 12 + punchCurve * 46;
        target.lean = 0.17 * punchCurve;
        target.crouch = 5 * punchCurve;
        target.leadShoulder = 22 * punchCurve;
        target.headTilt = 0.08 * punchCurve;
        target.tailWhip = punchCurve * 20;
        target.leadX = 82 + punchCurve * 194;
        target.leadY = -172 - punchCurve * 6;
        target.leadR = 31 + punchCurve * 6;
        target.leadAngle = -0.05;
        target.leadSmear = punchCurve;
        target.rearX = 24;
        target.rearY = -156;
        target.rearR = 27;
        target.expression = "grit";
        target.blendSpeed = 34;
      } else if (this.pose === "heavy") {
        target.swayX = 14 + punchCurve * 66;
        target.lean = 0.28 * punchCurve;
        target.crouch = 12 * punchCurve;
        target.rearShoulder = 30 * punchCurve;
        target.leadShoulder = -18 * punchCurve;
        target.headTilt = 0.12 * punchCurve;
        target.tailWhip = punchCurve * 28;
        target.leadX = 16;
        target.leadY = -140;
        target.leadR = 26;
        target.rearX = 44 + punchCurve * 230;
        target.rearY = -160 - punchCurve * 10;
        target.rearR = 35 + punchCurve * 11;
        target.rearAngle = -0.06;
        target.rearSmear = punchCurve;
        target.rearColor = isPlayer ? "#fde047" : "#fb7185";
        target.torsoScaleX = 1.05;
        target.torsoScaleY = 0.96;
        target.expression = "grit";
        target.blendSpeed = 32;
      } else if (this.pose === "hook") {
        target.swayX = 10 + punchCurve * 70;
        target.offsetY = -punchCurve * 8;
        target.lean = 0.25 * punchCurve;
        target.crouch = 9 * punchCurve;
        target.rearShoulder = 32 * punchCurve;
        target.leadShoulder = -16 * punchCurve;
        target.headTilt = 0.14 * punchCurve;
        target.leadX = 20;
        target.leadY = -136;
        target.leadR = 26;
        target.rearX = 56 + punchCurve * 218;
        target.rearY = -188 + Math.sin(t * Math.PI) * 32;
        target.rearR = 36 + punchCurve * 11;
        target.rearAngle = 0.28 * punchCurve;
        target.rearSmear = punchCurve;
        target.rearColor = isPlayer ? "#fde047" : "#f59e0b";
        target.expression = "grit";
        target.blendSpeed = 30;
      } else if (this.pose === "uppercut") {
        const dip = t < 0.24 ? Math.sin((t / 0.24) * Math.PI) : 0;
        target.swayX = 12 + smoothCurve * 68;
        target.offsetY = dip * 24 - punchCurve * 36;
        target.crouch = dip * 20;
        target.lean = 0.14 * punchCurve - 0.16 * dip;
        target.rearShoulder = 22 * punchCurve;
        target.headTilt = -0.1 * punchCurve;
        target.tailWhip = punchCurve * 30;
        target.leadX = 16;
        target.leadY = -124;
        target.leadR = 25;
        target.rearX = 72 + punchCurve * 154;
        target.rearY = -78 - punchCurve * 172;
        target.rearR = 37 + punchCurve * 11;
        target.rearAngle = -0.85;
        target.rearSmear = punchCurve;
        target.rearColor = "#fde047";
        target.torsoScaleX = 0.95 + punchCurve * 0.06;
        target.torsoScaleY = 1.07 - dip * 0.12;
        target.expression = "grit";
        target.blendSpeed = 32;
      } else if (this.pose === "block") {
        const hold = this.guardActive ? 1 : clamp(Math.sin(t * Math.PI) * 1.4, 0, 1);
        const recoil = this.blockImpact * 10;
        target.bobY = -3 * Math.sin(this.bobPhase * 2);
        target.swayX = -20 * hold - recoil;
        target.offsetY = 12 * hold;
        target.crouch = 18 * hold;
        target.lean = -0.14 * hold - this.blockImpact * 0.08;
        target.headDuck = 14 * hold;
        target.headTilt = -0.06 * hold;
        target.leadShoulder = 12 * hold;
        target.rearShoulder = 10 * hold;
        target.leadX = 62 - recoil * 0.4;
        target.leadY = -194 + target.headDuck * 0.35;
        target.leadR = 33;
        target.leadAngle = -0.38;
        target.rearX = 48 - recoil * 0.4;
        target.rearY = -180 + target.headDuck * 0.35;
        target.rearR = 32;
        target.rearAngle = -0.24;
        target.expression = "focus";
        target.blendSpeed = 26;
      } else if (this.pose === "slip") {
        target.swayX = -92 * smoothCurve;
        target.offsetY = 42 * smoothCurve;
        target.crouch = 22 * smoothCurve;
        target.lean = -0.4 * smoothCurve;
        target.headDuck = 12 * smoothCurve;
        target.tailWhip = -smoothCurve * 24;
        target.leadX = 56;
        target.leadY = -148;
        target.leadR = 28;
        target.rearX = 18;
        target.rearY = -136;
        target.rearR = 27;
        target.expression = "focus";
        target.blendSpeed = 28;
      } else if (this.pose === "windup_jab") {
        const pulse = 0.5 + 0.5 * Math.sin(this.bobPhase * 6.5);
        target.swayX = -24;
        target.lean = -0.14;
        target.crouch = 6;
        target.leadShoulder = -20;
        target.leadX = 28;
        target.leadY = -178 - pulse * 5;
        target.leadR = 30 + pulse * 3;
        target.leadAngle = -0.1;
        target.rearX = 18;
        target.rearY = -156;
        target.rearR = 28;
        target.expression = "grit";
        target.blendSpeed = 20;
      } else if (this.pose === "windup_hook" || this.pose === "windup") {
        const pulse = 0.5 + 0.5 * Math.sin(this.bobPhase * 6.5);
        target.swayX = -46;
        target.lean = -0.3;
        target.crouch = 11;
        target.rearShoulder = -28;
        target.rearX = -56 - pulse * 10;
        target.rearY = -178 - pulse * 8;
        target.rearR = 36 + pulse * 4;
        target.rearAngle = 0.35;
        target.leadX = 84;
        target.leadY = -184;
        target.leadR = 27;
        target.expression = "grit";
        target.blendSpeed = 18;
      } else if (this.pose === "windup_uppercut") {
        const pulse = 0.5 + 0.5 * Math.sin(this.bobPhase * 6.5);
        target.swayX = -26;
        target.offsetY = 30 + pulse * 4;
        target.crouch = 26;
        target.lean = 0.14;
        target.headDuck = 12;
        target.rearShoulder = -16;
        target.rearX = 16;
        target.rearY = -74 + pulse * 6;
        target.rearR = 36 + pulse * 4;
        target.rearAngle = -0.75;
        target.leadX = 52;
        target.leadY = -162;
        target.leadR = 27;
        target.expression = "grit";
        target.blendSpeed = 18;
      } else if (this.pose === "hurt") {
        const whip = Math.sin(t * Math.PI);
        target.swayX = -56 * whip;
        target.lean = -0.36 * whip;
        target.headTilt = -0.3 * whip;
        target.headDuck = -6 * whip;
        target.tailWhip = -24 * whip;
        target.leadX = 28;
        target.leadY = -114;
        target.leadR = 26;
        target.rearX = -14;
        target.rearY = -124;
        target.rearR = 26;
        target.torsoScaleX = 1.08;
        target.torsoScaleY = 0.92;
        target.expression = "hurt";
        target.blendSpeed = 30;
      } else if (this.pose === "stagger") {
        const wob = Math.sin(this.bobPhase * 2.5);
        target.swayX = wob * 20;
        target.lean = wob * 0.19;
        target.headTilt = wob * 0.22;
        target.leadX = 48;
        target.leadY = -102 + Math.abs(wob) * 10;
        target.leadR = 27;
        target.leadAngle = 0.2;
        target.rearX = -4;
        target.rearY = -108 + Math.abs(wob) * 8;
        target.rearR = 26;
        target.rearAngle = -0.1;
        target.expression = "dizzy";
        target.blendSpeed = 14;
      } else if (this.pose === "victory") {
        target.bobY = Math.abs(Math.sin(this.bobPhase * 1.9)) * -20;
        target.swayX = 0;
        target.lean = 0;
        target.leadX = 64;
        target.leadY = -278 + Math.sin(this.bobPhase * 3.4) * 9;
        target.leadR = 30;
        target.leadAngle = -1.1;
        target.rearX = -44;
        target.rearY = -274 - Math.sin(this.bobPhase * 3.4) * 9;
        target.rearR = 30;
        target.rearAngle = -1.8;
        target.expression = "happy";
        target.blendSpeed = 14;
      } else if (this.pose === "ko") {
        const k = this.koProgress;
        const ease = 1 - Math.pow(1 - k, 3);
        target.swayX = -114 * ease;
        target.offsetY = 38 * ease;
        target.lean = -1.48 * ease;
        target.bobY = 0;
        target.leadX = 44;
        target.leadY = -120;
        target.leadR = 27;
        target.rearX = -24;
        target.rearY = -135;
        target.rearR = 27;
        target.expression = "ko";
        target.blendSpeed = 24;
      }

      return target;
    }

    update(dt, isActive = true) {
      const baseSpeed = this.pose === "stagger" ? 5.2 : isActive ? 4.4 : 2.8;
      this.bobPhase += dt * baseSpeed * this.animSpeed;
      if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt);
      if (this.blockImpact > 0) this.blockImpact = Math.max(0, this.blockImpact - dt * 5.2);

      // Update local impact sweat droplets
      for (let i = this.sweatDrops.length - 1; i >= 0; i--) {
        const d = this.sweatDrops[i];
        d.life -= dt;
        if (d.life <= 0) {
          this.sweatDrops.splice(i, 1);
          continue;
        }
        d.vy += 680 * dt;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
      }

      if (this.pose === "ko") {
        this.koProgress = Math.min(1, this.koProgress + dt * 2.1);
      } else {
        // Hold-to-block keeps high guard raised steadily while idle
        if (this.guardActive && this.pose === "idle") {
          this.pose = "block";
          this.poseDuration = 0.28;
          this.poseTimer = 0.14;
        }

        if (this.pose !== "idle" && this.pose !== "victory" && this.pose !== "stagger") {
          if (this.guardActive && this.pose === "block") {
            this.poseDuration = 0.28;
            this.poseTimer = 0.14;
          } else {
            this.poseTimer -= dt;
            if (this.poseTimer <= 0) {
              this.pose = "idle";
              this.poseTimer = 0;
            }
          }
        } else if (this.pose === "stagger") {
          this.poseTimer -= dt;
          if (this.poseTimer <= 0) {
            this.pose = "idle";
            this.stagger = 0;
          }
        }

        // Regenerate stamina slowly when idle
        if (this.id === "player" && this.pose === "idle") {
          this.stamina = Math.min(100, this.stamina + dt * 16);
        }
      }

      // Exponential frame-rate-independent interpolation for buttery 60fps transitions
      const target = this.computePoseTargets();
      const k = 1 - Math.exp(-target.blendSpeed * dt);
      const a = this.anim;
      a.bobY = lerp(a.bobY, target.bobY, k);
      a.swayX = lerp(a.swayX, target.swayX, k);
      a.offsetY = lerp(a.offsetY, target.offsetY, k);
      a.lean = lerp(a.lean, target.lean, k);
      a.crouch = lerp(a.crouch, target.crouch, k);
      a.headDuck = lerp(a.headDuck, target.headDuck, k);
      a.headTilt = lerp(a.headTilt, target.headTilt, k);
      a.leadShoulder = lerp(a.leadShoulder, target.leadShoulder, k);
      a.rearShoulder = lerp(a.rearShoulder, target.rearShoulder, k);
      a.leadX = lerp(a.leadX, target.leadX, k);
      a.leadY = lerp(a.leadY, target.leadY, k);
      a.leadR = lerp(a.leadR, target.leadR, k);
      a.leadAngle = lerp(a.leadAngle, target.leadAngle, k);
      a.rearX = lerp(a.rearX, target.rearX, k);
      a.rearY = lerp(a.rearY, target.rearY, k);
      a.rearR = lerp(a.rearR, target.rearR, k);
      a.rearAngle = lerp(a.rearAngle, target.rearAngle, k);
      a.tailWhip = lerp(a.tailWhip, target.tailWhip, k);
      a.torsoScaleX = lerp(a.torsoScaleX, target.torsoScaleX, 1 - Math.exp(-18 * dt));
      a.torsoScaleY = lerp(a.torsoScaleY, target.torsoScaleY, 1 - Math.exp(-18 * dt));
      this._renderMeta = target;
    }

    draw(ctx) {
      const dir = this.side;
      const isPlayer = this.id === "player";
      const meta = this._renderMeta || this.computePoseTargets();
      const a = this.anim;

      const bobY = a.bobY;
      const swayX = a.swayX;
      const offsetY = a.offsetY;
      const lean = a.lean;
      const crouch = a.crouch;
      const headDuck = a.headDuck;
      const headTilt = a.headTilt;
      const rearShoulderOffset = a.rearShoulder;
      const leadShoulderOffset = a.leadShoulder;
      const headTailWhip = a.tailWhip;
      const expression = meta.expression;
      const punchCurve = meta.punchCurve;
      const smoothCurve = meta.smoothCurve;

      const leadGlove = {
        x: a.leadX,
        y: a.leadY,
        r: a.leadR,
        smear: meta.leadSmear,
        angle: a.leadAngle,
        powerColor: meta.leadColor,
      };
      const rearGlove = {
        x: a.rearX,
        y: a.rearY,
        r: a.rearR,
        smear: meta.rearSmear,
        angle: a.rearAngle,
        powerColor: meta.rearColor,
      };

      const rearInFront =
        this.pose === "heavy" ||
        this.pose === "hook" ||
        this.pose === "uppercut" ||
        this.pose === "victory" ||
        this.pose === "windup_hook" ||
        this.pose === "windup_uppercut";

      // Keep visual anchor strictly inside perspective ring ropes even during slip/hurt/KO
      const visualEdges = getRingEdgesAtY(this.baseY, 68);
      const x = clamp(this.baseX + swayX * dir, visualEdges.minX, visualEdges.maxX);
      const y = this.baseY + bobY + offsetY;

      // Distinct ground ring marker under both fighters (blue hero vs crimson rival!)
      if (this.pose !== "ko") {
        const isWindup = this.pose.startsWith("windup");
        let ringColor = isPlayer ? "#38bdf8" : "#f43f5e";
        if (this.pose === "block") ringColor = isPlayer ? "#38bdf8" : "#fb7185";
        else if (this.pose === "uppercut" || this.pose === "heavy" || this.pose === "stagger") ringColor = "#fde047";
        else if (this.pose === "hook" || this.pose === "windup_hook") ringColor = "#f59e0b";
        else if (this.pose === "slip") ringColor = "#a78bfa";
        else if (isWindup) ringColor = "#fb7185";

        ctx.save();
        ctx.strokeStyle = ringColor;
        ctx.globalAlpha = this.pose === "idle" ? 0.34 + 0.14 * Math.sin(this.bobPhase * 2) : isWindup ? 0.85 : 0.72;
        ctx.lineWidth = this.pose === "idle" ? 3 : isWindup ? 5.5 : 4.5;
        ctx.shadowColor = ringColor;
        ctx.shadowBlur = this.pose === "idle" ? 10 : isWindup ? 26 : 20;
        ctx.beginPath();
        ctx.ellipse(x, this.baseY + 8, 92 * this.scaleX, 22, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Ground contact shadow
      ctx.save();
      const shadowScale = this.pose === "ko" ? 1.55 : 1 + crouch * 0.008;
      ctx.fillStyle = "rgba(0, 0, 0, 0.46)";
      ctx.beginPath();
      ctx.ellipse(x + (this.pose === "ko" ? -dir * 45 : 0), this.baseY + 8, 94 * shadowScale, 20, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Slip motion ghost afterimage trail for crisp dodge feedback
      if (this.pose === "slip") {
        ctx.save();
        ctx.globalAlpha = 0.24 * smoothCurve;
        ctx.translate(x + dir * 48 * smoothCurve, y - 14 * smoothCurve);
        ctx.scale(dir, 1);
        ctx.fillStyle = isPlayer ? "#7dd3fc" : "#fda4af";
        ctx.beginPath();
        ctx.ellipse(0, -168, 52, 92, -0.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      ctx.translate(x, y);
      ctx.scale(dir * this.scaleX, this.scaleY);

      // Legs / Boots (planted lower body, slight knee flex on crouch/block)
      if (this.pose !== "ko") {
        this.drawLegs(ctx, bobY, crouch);
      }

      // Upper body pivots smoothly around hips
      ctx.translate(0, -110);
      ctx.rotate(lean);
      ctx.translate(0, 110);

      if (this.pose === "ko") {
        this.drawLegs(ctx, 0, 0);
      }

      // Rear arm drawn behind torso when tucked/idle so foreground chest overlaps naturally
      if (!rearInFront) {
        this.drawArm(ctx, -18 + rearShoulderOffset * 0.6, -176, rearGlove.x, rearGlove.y, true);
      }

      // Shorts & waist belt
      this.drawShorts(ctx);

      // Muscular torso with breathing / hit squash-and-stretch
      ctx.save();
      ctx.translate(0, -142);
      ctx.scale(a.torsoScaleX, a.torsoScaleY);
      ctx.translate(0, 142);
      this.drawTorso(ctx);
      ctx.restore();

      // Expressive head & dynamic headband
      ctx.save();
      ctx.translate(4, -220 + headDuck);
      ctx.rotate(headTilt);
      ctx.translate(-4, 220);
      this.drawHead(ctx, expression, headTailWhip);
      ctx.restore();

      // Rear glove layer — fully connected shoulder + arm + glove in front on power swings!
      if (rearInFront) {
        this.drawShoulder(ctx, -16 + rearShoulderOffset * 0.55, -182);
        this.drawArm(ctx, -16 + rearShoulderOffset * 0.55, -176, rearGlove.x, rearGlove.y, false);
        this.drawGlove(ctx, rearGlove.x, rearGlove.y, rearGlove.r, rearGlove.smear, false, rearGlove.angle, rearGlove.powerColor);
      } else {
        this.drawGlove(ctx, rearGlove.x, rearGlove.y, rearGlove.r, 0, true, rearGlove.angle, rearGlove.powerColor);
      }

      // Lead shoulder cap + arm + glove (foreground)
      this.drawShoulder(ctx, 18 + leadShoulderOffset * 0.55, -182);
      this.drawArm(ctx, 18 + leadShoulderOffset * 0.55, -176, leadGlove.x, leadGlove.y, false);
      this.drawGlove(ctx, leadGlove.x, leadGlove.y, leadGlove.r, leadGlove.smear, false, leadGlove.angle, leadGlove.powerColor);

      // Pose-specific visual accents (crisp attack streaks, blocking shield, sweat!)
      this.drawPoseAccents(ctx, punchCurve, isPlayer);

      // Local hit sweat droplets flying from the temple/jaw
      if (this.sweatDrops.length > 0) {
        ctx.save();
        this.sweatDrops.forEach((d) => {
          ctx.globalAlpha = clamp(d.life / d.maxLife, 0, 1);
          ctx.fillStyle = "#e0f2fe";
          ctx.beginPath();
          ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.restore();
      }

      // Dizzy stars when staggered
      if (this.pose === "stagger") {
        for (let i = 0; i < 3; i++) {
          const ang = this.bobPhase * 1.8 + (i * Math.PI * 2) / 3;
          const sx = 8 + Math.cos(ang) * 46;
          const sy = -274 + Math.sin(ang) * 11;
          drawStar(ctx, sx, sy, 5, 11.5, 5, "#fde047");
        }
      }

      // Hit white flash silhouette overlay
      if (this.hitFlash > 0) {
        ctx.save();
        ctx.globalAlpha = clamp(this.hitFlash / 0.16, 0, 1) * 0.56;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.ellipse(4, -174, 58, 76, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();
    }

    drawPoseAccents(ctx, punchCurve, isPlayer) {
      // High-visibility kinetic guard shield arc while blocking (+ impact ripple on blocked punch!)
      if (this.pose === "block") {
        ctx.save();
        const impact = this.blockImpact;
        const shieldColor = impact > 0.2 ? "#ffffff" : isPlayer ? "#38bdf8" : "#fb7185";
        const pulse = 0.5 + 0.5 * Math.sin(this.bobPhase * 6);
        const rOuter = 54 + impact * 12 + pulse * 2;
        ctx.strokeStyle = shieldColor;
        ctx.lineWidth = 8 + impact * 6;
        ctx.shadowColor = isPlayer ? "#38bdf8" : "#fb7185";
        ctx.shadowBlur = 18 + impact * 20;
        ctx.globalAlpha = 0.85 + impact * 0.15;
        ctx.beginPath();
        ctx.arc(64, -176, rOuter, -Math.PI * 0.44, Math.PI * 0.44);
        ctx.stroke();

        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(68, -176, rOuter - 7, -Math.PI * 0.38, Math.PI * 0.38);
        ctx.stroke();
        ctx.restore();
        return;
      }

      // Crisp hit-impact recoil arcs when hurt
      if (this.pose === "hurt") {
        ctx.save();
        ctx.strokeStyle = "#fde047";
        ctx.lineWidth = 3.5;
        ctx.globalAlpha = clamp(this.hitFlash / 0.18, 0.25, 0.9);
        [
          [32, -250, 56, -264],
          [38, -230, 66, -232],
          [32, -210, 54, -198],
        ].forEach(([x1, y1, x2, y2]) => {
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        });
        ctx.restore();
        return;
      }

      // High-visibility danger telegraph accents during opponent attack windups
      if (this.pose.startsWith("windup")) {
        const pulse = 0.55 + 0.45 * Math.sin(this.bobPhase * 9);
        ctx.save();
        if (this.pose === "windup_jab") {
          drawStar(ctx, 26, -184, 4, 15 + pulse * 6, 5, "#fb7185");
          ctx.strokeStyle = "#f43f5e";
          ctx.lineWidth = 4;
          ctx.globalAlpha = 0.8 * pulse;
          ctx.beginPath();
          ctx.moveTo(46, -180);
          ctx.lineTo(132, -180);
          ctx.stroke();
        } else if (this.pose === "windup_hook" || this.pose === "windup") {
          ctx.strokeStyle = "#f59e0b";
          ctx.shadowColor = "#f59e0b";
          ctx.shadowBlur = 18;
          ctx.lineWidth = 6;
          ctx.globalAlpha = 0.88 * pulse;
          ctx.beginPath();
          ctx.arc(-18, -172, 68, Math.PI * 0.55, Math.PI * 1.48);
          ctx.stroke();
          drawStar(ctx, -60, -182, 4, 18 + pulse * 7, 6, "#fde047");
        } else if (this.pose === "windup_uppercut") {
          ctx.strokeStyle = "#fb7185";
          ctx.shadowColor = "#f43f5e";
          ctx.shadowBlur = 18;
          ctx.lineWidth = 6;
          ctx.globalAlpha = 0.9 * pulse;
          ctx.beginPath();
          ctx.moveTo(26, -98);
          ctx.lineTo(44, -182);
          ctx.moveTo(26, -158);
          ctx.lineTo(44, -182);
          ctx.lineTo(60, -154);
          ctx.stroke();
          drawStar(ctx, 18, -74, 4, 18 + pulse * 7, 6, "#fde047");
        }
        ctx.restore();
        return;
      }

      // Crisp anime/arcade speed streaks on active attacks
      if (
        punchCurve > 0.25 &&
        (this.pose === "jab" || this.pose === "heavy" || this.pose === "hook" || this.pose === "uppercut")
      ) {
        ctx.save();
        ctx.globalAlpha = punchCurve * 0.82;
        ctx.lineCap = "round";

        if (this.pose === "jab") {
          ctx.strokeStyle = isPlayer ? "#bae6fd" : "#fecdd3";
          ctx.lineWidth = 3.5;
          [
            [92, -196, 178, -196],
            [74, -148, 165, -148],
          ].forEach(([x1, y1, x2, y2]) => {
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
          });
        } else if (this.pose === "hook") {
          ctx.strokeStyle = isPlayer ? "#fde047" : "#f59e0b";
          ctx.lineWidth = 8;
          ctx.shadowColor = "#f59e0b";
          ctx.shadowBlur = 14;
          ctx.beginPath();
          ctx.arc(88, -160, 128, -Math.PI * 0.82, -Math.PI * 0.08);
          ctx.stroke();
        } else if (this.pose === "heavy") {
          ctx.strokeStyle = isPlayer ? "#fde047" : "#fb7185";
          ctx.lineWidth = 5;
          [
            [52, -196, 188, -184],
            [40, -162, 198, -164],
            [52, -126, 176, -138],
          ].forEach(([x1, y1, x2, y2]) => {
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
          });
        } else if (this.pose === "uppercut") {
          ctx.strokeStyle = "#fde047";
          ctx.lineWidth = 8;
          ctx.shadowColor = "#facc15";
          ctx.shadowBlur = 14;
          ctx.beginPath();
          ctx.arc(98, -148, 132, Math.PI * 0.38, -Math.PI * 0.36, true);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    drawShoulder(ctx, x, y) {
      const { skin, skinDark } = this.colors;
      const g = ctx.createRadialGradient(x - 4, y - 6, 3, x, y, 24);
      g.addColorStop(0, skin);
      g.addColorStop(1, skinDark);
      ctx.save();
      ctx.fillStyle = g;
      ctx.strokeStyle = "rgba(8, 12, 20, 0.72)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, 21, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Subtle spotlight top highlight
      ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(x, y, 18, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      ctx.restore();
    }

    drawLegs(ctx, bobY, crouch = 0) {
      const { skin, skinDark, shorts, boot, accent } = this.colors;
      const flex = clamp(-bobY * 0.3 + crouch * 0.5, -4, 14);
      const outline = "rgba(8, 12, 20, 0.78)";

      // Back leg
      ctx.fillStyle = skinDark;
      ctx.strokeStyle = outline;
      ctx.lineWidth = 3;
      ctx.beginPath();
      roundRectPath(ctx, -50, -96 + flex * 0.3, 30, 74, 12);
      ctx.fill();
      ctx.stroke();

      // Back high-top boxing boot
      ctx.fillStyle = boot;
      ctx.beginPath();
      roundRectPath(ctx, -64, -30, 56, 30, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.fillRect(-56, -23, 40, 5);
      ctx.fillStyle = "rgba(255,255,255,0.65)";
      ctx.fillRect(-26, -29, 3, 14);

      // Front leg
      ctx.fillStyle = skin;
      ctx.beginPath();
      roundRectPath(ctx, 14, -94 + flex * 0.3, 32, 72, 12);
      ctx.fill();
      ctx.stroke();

      // Front high-top boxing boot
      ctx.fillStyle = boot;
      ctx.beginPath();
      roundRectPath(ctx, 6, -30, 62, 30, 11);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.fillRect(14, -23, 48, 5);
      // Boot laces highlight
      ctx.fillStyle = "rgba(255,255,255,0.75)";
      ctx.fillRect(28, -28, 12, 2.5);
      ctx.fillRect(30, -24, 12, 2.5);

      // Shorts legs
      ctx.fillStyle = shorts;
      ctx.beginPath();
      roundRectPath(ctx, -52, -128 + flex * 0.2, 44, 56, 10);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      roundRectPath(ctx, 2, -128 + flex * 0.2, 48, 56, 10);
      ctx.fill();
      ctx.stroke();
    }

    drawShorts(ctx) {
      const { shorts, shortsTrim, accent } = this.colors;
      const outline = "rgba(8, 12, 20, 0.8)";

      ctx.fillStyle = shorts;
      ctx.strokeStyle = outline;
      ctx.lineWidth = 3;
      ctx.beginPath();
      roundRectPath(ctx, -46, -136, 92, 48, 12);
      ctx.fill();
      ctx.stroke();

      // Pleat shading
      ctx.fillStyle = "rgba(0, 0, 0, 0.16)";
      ctx.fillRect(-16, -122, 6, 32);
      ctx.fillRect(12, -122, 6, 32);

      // Championship trunks emblem / chevron for unmistakable rival styling
      ctx.fillStyle = this.colors.accent;
      if (this.id === "player") {
        ctx.fillRect(30, -130, 11, 40);
      } else {
        ctx.beginPath();
        ctx.moveTo(14, -130);
        ctx.lineTo(42, -130);
        ctx.lineTo(42, -98);
        ctx.lineTo(28, -112);
        ctx.lineTo(14, -98);
        ctx.closePath();
        ctx.fill();
      }

      // Championship waistband belt
      ctx.fillStyle = shortsTrim;
      ctx.beginPath();
      roundRectPath(ctx, -47, -140, 94, 17, 6);
      ctx.fill();
      ctx.stroke();

      // Waistband badge plate
      ctx.fillStyle = this.id === "player" ? "#facc15" : "#fef08a";
      ctx.beginPath();
      roundRectPath(ctx, -8, -137, 26, 11, 3);
      ctx.fill();
      if (this.id === "enemy") {
        drawStar(ctx, 5, -131.5, 4, 4.5, 2, "#9f1239");
      }
    }

    drawTorso(ctx) {
      const { skin, skinDark } = this.colors;
      const grad = ctx.createLinearGradient(-46, -214, 50, -135);
      grad.addColorStop(0, skinDark);
      grad.addColorStop(0.52, skin);
      grad.addColorStop(1, skinDark);

      ctx.fillStyle = grad;
      ctx.strokeStyle = "rgba(8, 12, 20, 0.8)";
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(-42, -136);
      ctx.quadraticCurveTo(-56, -174, -40, -210);
      ctx.quadraticCurveTo(2, -222, 42, -208);
      ctx.quadraticCurveTo(54, -170, 40, -136);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Specular shoulder/chest rim light from overhead spotlights
      ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-34, -206);
      ctx.quadraticCurveTo(4, -218, 38, -204);
      ctx.stroke();

      // Sculpted pecs & ab line
      ctx.strokeStyle = "rgba(0, 0, 0, 0.24)";
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(-18, -178);
      ctx.quadraticCurveTo(10, -166, 34, -178);
      ctx.moveTo(8, -172);
      ctx.lineTo(6, -142);
      ctx.moveTo(-6, -156);
      ctx.lineTo(18, -156);
      ctx.stroke();
    }

    drawHead(ctx, expression, tailWhip = 0) {
      const { skin, skinDark, hair, headband, accent } = this.colors;
      const outline = "rgba(8, 12, 20, 0.82)";

      // Neck
      ctx.fillStyle = skinDark;
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      roundRectPath(ctx, -10, -224, 28, 24, 6);
      ctx.fill();
      ctx.stroke();

      // Head base with athletic jawline
      const headGrad = ctx.createRadialGradient(14, -242, 6, 6, -234, 34);
      headGrad.addColorStop(0, skin);
      headGrad.addColorStop(1, skinDark);
      ctx.fillStyle = headGrad;
      ctx.beginPath();
      ctx.ellipse(8, -236, 31, 33, 0.06, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Subtle nose bridge bump
      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.arc(37, -232, 5.2, -Math.PI * 0.5, Math.PI * 0.5);
      ctx.fill();

      // Ear
      ctx.fillStyle = skinDark;
      ctx.beginPath();
      ctx.arc(-18, -234, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Hair silhouette (distinct per fighter style!)
      const style = this.colors.style || (this.id === "player" ? "hero" : "iron");
      ctx.fillStyle = hair;
      ctx.beginPath();
      if (style === "hero") {
        ctx.moveTo(-24, -246);
        ctx.lineTo(-28, -262);
        ctx.lineTo(-10, -258);
        ctx.lineTo(-4, -276);
        ctx.lineTo(12, -264);
        ctx.lineTo(26, -274);
        ctx.lineTo(28, -258);
        ctx.lineTo(38, -252);
        ctx.quadraticCurveTo(10, -256, -24, -246);
      } else if (style === "viper") {
        ctx.moveTo(-18, -252);
        ctx.lineTo(-8, -280);
        ctx.lineTo(8, -268);
        ctx.lineTo(20, -284);
        ctx.lineTo(34, -258);
        ctx.lineTo(22, -248);
        ctx.closePath();
      } else if (style === "bruiser") {
        ctx.arc(6, -245, 29, Math.PI * 1.0, Math.PI * 1.98);
        ctx.quadraticCurveTo(18, -254, -20, -248);
      } else {
        ctx.moveTo(-22, -248);
        ctx.lineTo(-20, -272);
        ctx.lineTo(30, -272);
        ctx.lineTo(34, -250);
        ctx.quadraticCurveTo(8, -254, -22, -248);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Headband with dramatic double ribbon tails (player icon!)
      if (headband) {
        ctx.fillStyle = headband;
        ctx.beginPath();
        roundRectPath(ctx, -23, -254, 62, 11, 4);
        ctx.fill();
        ctx.stroke();

        // Top gloss on headband
        ctx.fillStyle = "rgba(255,255,255,0.4)";
        ctx.fillRect(-18, -252, 52, 2.5);

        // Two flowing ribbon tails whipping with punches & movement
        const wave = Math.sin(this.bobPhase * 3.1) * 7 + tailWhip;
        ctx.fillStyle = headband;
        ctx.beginPath();
        ctx.moveTo(-23, -249);
        ctx.quadraticCurveTo(-48, -254 + wave * 0.6, -68, -236 + wave);
        ctx.lineTo(-60, -227 + wave);
        ctx.quadraticCurveTo(-40, -243 + wave * 0.5, -21, -243);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(-22, -245);
        ctx.quadraticCurveTo(-44, -236 + wave * 0.8, -56, -218 + wave * 1.15);
        ctx.lineTo(-49, -212 + wave * 1.15);
        ctx.quadraticCurveTo(-36, -228 + wave * 0.6, -20, -240);
        ctx.closePath();
        ctx.fill();
      } else {
        // Rival brow band stripe + distinctive tough-guy jaw / beard / scar details
        ctx.fillStyle = accent;
        ctx.fillRect(-16, -254, 50, 6);

        if (style === "iron") {
          ctx.fillStyle = "#1f2937";
          ctx.beginPath();
          ctx.moveTo(4, -224);
          ctx.quadraticCurveTo(22, -198, 38, -216);
          ctx.lineTo(36, -226);
          ctx.quadraticCurveTo(20, -214, 4, -224);
          ctx.fill();
          ctx.strokeStyle = "rgba(255, 220, 200, 0.55)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(14, -244);
          ctx.lineTo(24, -226);
          ctx.stroke();
        } else if (style === "bruiser") {
          ctx.fillStyle = "rgba(30, 22, 18, 0.45)";
          ctx.beginPath();
          ctx.arc(20, -217, 15, 0.1, Math.PI * 0.92);
          ctx.fill();
        } else if (style === "viper") {
          ctx.fillStyle = "#18181b";
          ctx.beginPath();
          ctx.moveTo(-4, -228);
          ctx.quadraticCurveTo(22, -202, 37, -219);
          ctx.lineTo(33, -224);
          ctx.quadraticCurveTo(18, -212, -4, -228);
          ctx.fill();
        }
      }

      // Eyes & expression (glows fiery amber/red during opponent attack windup!)
      const isWindupEyes = this.pose.startsWith("windup");
      ctx.strokeStyle = "#111827";
      ctx.fillStyle = "#111827";
      ctx.lineWidth = 3.2;
      ctx.lineCap = "round";

      if (expression === "ko" || expression === "dizzy") {
        ctx.beginPath();
        ctx.moveTo(14, -240);
        ctx.lineTo(24, -230);
        ctx.moveTo(24, -240);
        ctx.lineTo(14, -230);
        ctx.stroke();
      } else {
        ctx.fillStyle = isWindupEyes ? "#fef08a" : "#f8fafc";
        ctx.beginPath();
        ctx.ellipse(20, -235, 6.2, expression === "hurt" ? 3 : 6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = isWindupEyes ? "#dc2626" : "#0f172a";
        ctx.beginPath();
        ctx.ellipse(22, -235, 3.2, expression === "hurt" ? 2 : 4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(23.5, -236.5, 1.4, 0, Math.PI * 2);
        ctx.fill();

        // Fierce eyebrow
        ctx.beginPath();
        if (expression === "happy") {
          ctx.moveTo(11, -246);
          ctx.quadraticCurveTo(20, -252, 30, -245);
        } else if (expression === "hurt") {
          ctx.moveTo(11, -242);
          ctx.lineTo(30, -247);
        } else {
          ctx.moveTo(10, -244);
          ctx.lineTo(31, -239);
        }
        ctx.stroke();
      }

      // Mouth / glowing white mouthguard
      ctx.beginPath();
      if (expression === "grit") {
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        roundRectPath(ctx, 13, -222, 19, 8, 3);
        ctx.fill();
        ctx.strokeStyle = "#111827";
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (expression === "hurt" || expression === "ko") {
        ctx.fillStyle = "#1f2937";
        ctx.ellipse(21, -219, 7, 8, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (expression === "happy") {
        ctx.strokeStyle = "#111827";
        ctx.arc(19, -224, 8.5, 0.12, Math.PI * 0.85);
        ctx.stroke();
      } else {
        ctx.moveTo(14, -219);
        ctx.lineTo(30, -220);
        ctx.stroke();
      }
    }

    drawArm(ctx, sx, sy, gx, gy, isRear) {
      const midX = (sx + gx) * 0.5 - (gx - sx < 50 ? 20 : 6);
      const midY = (sy + gy) * 0.5 + 24;

      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      // Crisp dark outer outline
      ctx.strokeStyle = "rgba(8, 12, 20, 0.82)";
      ctx.lineWidth = 30;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(midX, midY, gx, gy);
      ctx.stroke();

      // Inner arm fill
      ctx.strokeStyle = isRear ? this.colors.skinDark : this.colors.skin;
      ctx.lineWidth = 24;
      ctx.stroke();

      // Subtle upper highlight on lead arm
      if (!isRear) {
        ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(sx, sy - 6);
        ctx.quadraticCurveTo(midX, midY - 6, gx, gy - 6);
        ctx.stroke();
      }
      ctx.restore();
    }

    drawGlove(ctx, x, y, r, smear = 0, isRear = false, angle = 0, powerColor = "#7dd3fc") {
      const { glove, gloveDark, accent } = this.colors;

      // Dynamic punch smear trail behind glove
      if (smear > 0.16) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        const grad = ctx.createLinearGradient(-155 * smear, 0, 0, 0);
        grad.addColorStop(0, "rgba(255,255,255,0)");
        grad.addColorStop(1, powerColor);
        ctx.globalAlpha = 0.62 * smear;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(-62 * smear, 0, 78 * smear, r * 0.78, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);

      // Wrist cuff & tape strap
      ctx.fillStyle = accent;
      ctx.strokeStyle = "rgba(8, 12, 20, 0.85)";
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      roundRectPath(ctx, -r * 1.0, -r * 0.46, r * 0.7, r * 0.92, 6);
      ctx.fill();
      ctx.stroke();

      // Main 3D padded leather glove body
      const g = ctx.createRadialGradient(-r * 0.2, -r * 0.36, 3, 0, 0, r * 1.15);
      g.addColorStop(0, isRear ? glove : "#ffffff");
      g.addColorStop(0.26, glove);
      g.addColorStop(1, gloveDark);

      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(5, 0, r * 1.06, r * 0.92, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Padded thumb curve
      ctx.fillStyle = glove;
      ctx.beginPath();
      ctx.ellipse(0, r * 0.56, r * 0.48, r * 0.32, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Glossy top leather highlight
      ctx.fillStyle = "rgba(255,255,255,0.48)";
      ctx.beginPath();
      ctx.ellipse(-1, -r * 0.36, r * 0.46, r * 0.2, -0.22, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }

  // =========================================================================
  // 5. VISUAL EFFECTS MANAGER (Particles, Popups, Shockwaves, Shake)
  // =========================================================================
  class VFXManager {
    constructor() {
      this.particles = [];
      this.rings = [];
      this.starbursts = [];
      this.shieldArcs = [];
      this.counterBeams = [];
      this.popups = [];
      this.shakeMag = 0;
      this.flashAlpha = 0;
      this.flashColor = "#ffffff";
      this.zoom = 1;
      this.ropeBounce = 0;
      this.maxParticles = 150;
    }

    reset() {
      this.particles = [];
      this.rings = [];
      this.starbursts = [];
      this.shieldArcs = [];
      this.counterBeams = [];
      this.popups = [];
      this.shakeMag = 0;
      this.flashAlpha = 0;
      this.zoom = 1;
      this.ropeBounce = 0;
    }

    addShake(amount) {
      this.shakeMag = Math.max(this.shakeMag, amount);
    }

    addFlash(color = "#ffffff", alpha = 0.35) {
      this.flashColor = color;
      this.flashAlpha = Math.max(this.flashAlpha, alpha);
    }

    addZoom(boost = 0.03) {
      this.zoom = Math.max(this.zoom, 1 + boost);
    }

    addRopeBounce(amount = 10) {
      this.ropeBounce = Math.max(this.ropeBounce, amount);
    }

    /** Push particle safely while capping total count for locked 60fps performance. */
    pushParticle(p) {
      if (this.particles.length >= this.maxParticles) {
        this.particles.shift();
      }
      this.particles.push(p);
    }

    spawnBurst(x, y, color, count = 16, speedMin = 140, speedMax = 480) {
      for (let i = 0; i < count; i++) {
        const ang = rand(0, Math.PI * 2);
        const spd = rand(speedMin, speedMax);
        const life = rand(0.28, 0.56);
        this.pushParticle({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 60,
          life,
          maxLife: life,
          size: rand(3.5, 8.2),
          color,
          gravity: 580,
          kind: "spark",
        });
      }
    }

    /** Tapered velocity-aligned spark streaks for razor-sharp impact reads. */
    spawnStreaks(x, y, color, count = 10, angleCenter = 0, spread = Math.PI * 2, speedMin = 240, speedMax = 620) {
      for (let i = 0; i < count; i++) {
        const ang = angleCenter + rand(-spread * 0.5, spread * 0.5);
        const spd = rand(speedMin, speedMax);
        const life = rand(0.18, 0.34);
        this.pushParticle({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          life,
          maxLife: life,
          size: rand(2.5, 4.8),
          length: rand(14, 34),
          color,
          gravity: 220,
          kind: "streak",
        });
      }
    }

    spawnStarburst(x, y, color, innerColor = "#ffffff", maxRadius = 64, spikes = 8, duration = 0.22) {
      this.starbursts.push({ x, y, color, innerColor, maxRadius, spikes, age: 0, duration, rot: rand(0, Math.PI) });
    }

    /** Smooth punch impact effect scaled by power tier: "light" | "heavy" | "crit". */
    spawnPunchFX(x, y, tier = "light", dir = 1) {
      const isCrit = tier === "crit";
      const isHeavy = tier === "heavy" || isCrit;
      const primary = isCrit ? "#fde047" : isHeavy ? "#fbbf24" : "#38bdf8";
      const streakDir = dir >= 0 ? 0 : Math.PI;

      this.spawnStarburst(x, y, primary, "#ffffff", isCrit ? 92 : isHeavy ? 68 : 48, isCrit ? 10 : 8, isCrit ? 0.26 : 0.19);
      this.spawnRing(x, y, primary, isCrit ? 150 : isHeavy ? 115 : 85, isCrit ? 0.34 : 0.26);
      this.spawnStreaks(x, y, isCrit ? "#fef08a" : "#ffffff", isCrit ? 14 : isHeavy ? 10 : 7, streakDir, Math.PI * 1.15, isHeavy ? 280 : 190, isCrit ? 700 : 520);
      this.spawnBurst(x, y, primary, isCrit ? 22 : isHeavy ? 14 : 9, 120, isCrit ? 520 : 380);
    }

    /** Smooth kinetic guard ripple for blocks and golden double-ripple for perfect parries. */
    spawnBlockFX(x, y, isPerfect = false) {
      const mainColor = isPerfect ? "#fde047" : "#38bdf8";
      this.shieldArcs.push({
        x,
        y,
        color: mainColor,
        maxRadius: isPerfect ? 128 : 92,
        age: 0,
        duration: isPerfect ? 0.36 : 0.26,
        double: isPerfect,
      });
      this.spawnStreaks(x + 12, y, mainColor, isPerfect ? 12 : 7, Math.PI, Math.PI * 1.05, 170, isPerfect ? 520 : 360);
      if (isPerfect) {
        this.spawnStarburst(x + 12, y, "#fde047", "#ffffff", 74, 8, 0.24);
        this.spawnRing(x + 12, y, "#fef08a", 142, 0.36);
        this.spawnBurst(x + 12, y, "#fde047", 18, 150, 460);
      } else {
        this.spawnBurst(x + 10, y, "#7dd3fc", 9, 90, 260);
      }
    }

    /** Dramatic golden counter-uppercut effect (rising light pillar + double shockwave + starburst). */
    spawnCounterFX(x, y) {
      this.counterBeams.push({
        x,
        y,
        width: 118,
        age: 0,
        duration: 0.42,
      });
      this.spawnStarburst(x, y, "#f59e0b", "#fef9c3", 122, 12, 0.3);
      this.spawnRing(x, y, "#fde047", 182, 0.4);
      this.spawnRing(x, y, "#ffffff", 136, 0.28);
      this.spawnStreaks(x, y, "#fef08a", 18, -Math.PI * 0.5, Math.PI * 1.35, 300, 760);
      this.spawnBurst(x, y, "#facc15", 26, 160, 560);
    }

    spawnConfetti(count = 70) {
      const palette = ["#facc15", "#38bdf8", "#f43f5e", "#4ade80", "#ffffff"];
      for (let i = 0; i < count; i++) {
        this.pushParticle({
          x: rand(220, VIRTUAL_W - 220),
          y: rand(-40, 180),
          vx: rand(-180, 180),
          vy: rand(-120, 160),
          life: rand(1.6, 3.0),
          maxLife: 3.0,
          size: rand(6, 12),
          color: palette[i % palette.length],
          gravity: 190,
          kind: "spark",
        });
      }
    }

    spawnRing(x, y, color, maxRadius = 115, duration = 0.32) {
      this.rings.push({ x, y, color, maxRadius, age: 0, duration });
    }

    spawnPopup(x, y, text, color = "#fde047", scale = 1) {
      this.popups.push({
        x,
        y,
        vy: -78,
        text,
        color,
        scale,
        age: 0,
        duration: 0.78,
      });
    }

    update(dt) {
      this.shakeMag = Math.max(0, this.shakeMag - dt * 54);
      this.flashAlpha = Math.max(0, this.flashAlpha - dt * 2.3);
      this.zoom = lerp(this.zoom, 1, 1 - Math.exp(-9 * dt));
      this.ropeBounce *= Math.pow(0.08, dt);

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        p.vx *= Math.pow(p.kind === "streak" ? 0.14 : 0.45, dt);
        p.vy += p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }

      for (let i = this.rings.length - 1; i >= 0; i--) {
        const r = this.rings[i];
        r.age += dt;
        if (r.age >= r.duration) this.rings.splice(i, 1);
      }

      for (let i = this.starbursts.length - 1; i >= 0; i--) {
        const s = this.starbursts[i];
        s.age += dt;
        if (s.age >= s.duration) this.starbursts.splice(i, 1);
      }

      for (let i = this.shieldArcs.length - 1; i >= 0; i--) {
        const a = this.shieldArcs[i];
        a.age += dt;
        if (a.age >= a.duration) this.shieldArcs.splice(i, 1);
      }

      for (let i = this.counterBeams.length - 1; i >= 0; i--) {
        const b = this.counterBeams[i];
        b.age += dt;
        if (b.age >= b.duration) this.counterBeams.splice(i, 1);
      }

      for (let i = this.popups.length - 1; i >= 0; i--) {
        const pop = this.popups[i];
        pop.age += dt;
        pop.y += pop.vy * dt;
        pop.vy *= Math.pow(0.25, dt);
        if (pop.age >= pop.duration) this.popups.splice(i, 1);
      }
    }

    /** Draw world impact effects cleanly over boxers but UNDER timing indicators. */
    drawEffects(ctx) {
      // Rising golden counter-attack aura pillars
      this.counterBeams.forEach((b) => {
        const p = b.age / b.duration;
        const alpha = (1 - p) * 0.48;
        const w = b.width * (0.45 + p * 0.9);
        ctx.save();
        ctx.globalCompositeOperation = "screen";
        const g = ctx.createLinearGradient(b.x, b.y + 180, b.x, b.y - 340);
        g.addColorStop(0, "rgba(250, 204, 21, 0)");
        g.addColorStop(0.45, `rgba(253, 224, 71, ${alpha})`);
        g.addColorStop(0.8, `rgba(255, 255, 255, ${alpha * 0.7})`);
        g.addColorStop(1, "rgba(250, 204, 21, 0)");
        ctx.fillStyle = g;
        ctx.fillRect(b.x - w * 0.5, b.y - 340, w, 520);
        ctx.restore();
      });

      // Shockwave rings (smooth ease-out expansion)
      this.rings.forEach((r) => {
        const p = r.age / r.duration;
        const ease = 1 - Math.pow(1 - p, 3);
        ctx.save();
        ctx.strokeStyle = r.color;
        ctx.globalAlpha = (1 - p) * 0.9;
        ctx.lineWidth = 10 * (1 - p) + 1.8;
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.maxRadius * (0.14 + ease * 0.86), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      });

      // Curved kinetic block / parry deflection shield ripples
      this.shieldArcs.forEach((a) => {
        const p = a.age / a.duration;
        const ease = 1 - Math.pow(1 - p, 3);
        const radius = 38 + ease * (a.maxRadius - 38);
        ctx.save();
        ctx.globalAlpha = (1 - p) * 0.92;
        ctx.strokeStyle = a.color;
        ctx.shadowColor = a.color;
        ctx.shadowBlur = 18 * (1 - p);
        ctx.lineWidth = 10 * (1 - p) + 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(a.x, a.y, radius, -Math.PI * 0.45, Math.PI * 0.45);
        ctx.stroke();
        if (a.double) {
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 4 * (1 - p) + 1;
          ctx.beginPath();
          ctx.arc(a.x, a.y, Math.max(12, radius - 14), -Math.PI * 0.36, Math.PI * 0.36);
          ctx.stroke();
        }
        ctx.restore();
      });

      // Comic impact starburst flashes
      this.starbursts.forEach((s) => {
        const p = s.age / s.duration;
        const ease = 1 - Math.pow(1 - p, 2);
        const outerR = s.maxRadius * (0.28 + ease * 0.72);
        const innerR = outerR * 0.36;
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(s.rot + p * 0.35);
        ctx.globalAlpha = (1 - p) * 0.92;
        drawStar(ctx, 0, 0, s.spikes, outerR, innerR, s.color);
        drawStar(ctx, 0, 0, s.spikes, outerR * 0.56, innerR * 0.56, s.innerColor);
        ctx.restore();
      });

      // Sparks, confetti & velocity-aligned impact streaks
      this.particles.forEach((p) => {
        const alpha = clamp(p.life / p.maxLife, 0, 1);
        ctx.save();
        ctx.globalAlpha = alpha;
        if (p.kind === "streak") {
          const ang = Math.atan2(p.vy, p.vx);
          const len = p.length * (0.35 + 0.65 * alpha);
          ctx.strokeStyle = p.color;
          ctx.lineWidth = p.size * alpha + 0.8;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - Math.cos(ang) * len, p.y - Math.sin(ang) * len);
          ctx.stroke();
        } else {
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * alpha), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      });
    }

    /** Draw crisp floating feedback popups on top of the scene. */
    drawPopups(ctx) {
      this.popups.forEach((pop) => {
        const t = pop.age / pop.duration;
        const alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
        const bounce = t < 0.14 ? 0.6 + (t / 0.14) * 0.62 : lerp(1.22, 1, clamp((t - 0.14) / 0.2, 0, 1));
        ctx.save();
        ctx.translate(pop.x, pop.y);
        ctx.scale(pop.scale * bounce, pop.scale * bounce);
        ctx.globalAlpha = alpha;
        ctx.font = "900 42px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineWidth = 8;
        ctx.strokeStyle = "rgba(8, 10, 18, 0.92)";
        ctx.strokeText(pop.text, 0, 0);
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, 0, 0);
        ctx.restore();
      });
    }

    /** Backwards-compatible helper drawing both effects and popups. */
    drawWorld(ctx) {
      this.drawEffects(ctx);
      this.drawPopups(ctx);
    }

    drawScreenFlash(ctx, bleedX = 0, bleedY = 0) {
      if (this.flashAlpha <= 0.01) return;
      ctx.save();
      ctx.globalAlpha = this.flashAlpha;
      ctx.fillStyle = this.flashColor;
      ctx.fillRect(-bleedX, -bleedY, VIRTUAL_W + bleedX * 2, VIRTUAL_H + bleedY * 2);
      ctx.restore();
    }
  }

  function drawStar(ctx, cx, cy, spikes, outerR, innerR, color) {
    let rot = (Math.PI / 2) * 3;
    const step = Math.PI / spikes;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy - outerR);
    for (let i = 0; i < spikes; i++) {
      ctx.lineTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
      rot += step;
      ctx.lineTo(cx + Math.cos(rot) * innerR, cy + Math.sin(rot) * innerR);
      rot += step;
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  // =========================================================================
  // 6. CANVAS VIEWPORT & 2D BOXING RING RENDERER
  // =========================================================================
  class RingRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      // Set up the 2D drawing context cleanly (opaque backing store for performance)
      this.ctx = canvas.getContext("2d", { alpha: false }) || canvas.getContext("2d");
      this.dpr = 1;
      this.viewport = { width: VIRTUAL_W, height: VIRTUAL_H, scale: 1, offsetX: 0, offsetY: 0 };
      this.time = 0;
      this.crowdExcitement = 0;
      this.crowdSeeds = Array.from({ length: 78 }, (_, i) => ({
        x: -180 + (i / 77) * (VIRTUAL_W + 360) + rand(-10, 10),
        row: i % 3,
        scale: rand(0.8, 1.18),
        phase: rand(0, Math.PI * 2),
        cheerStyle: i % 4, // 0 = steady cheer, 1 = wave arms, 2 = phone light, 3 = bounce
        hue: i % 3 === 0 ? "#1b2842" : i % 3 === 1 ? "#141f35" : "#0e1729",
        rimColor:
          i % 5 === 0
            ? "rgba(56, 189, 248, 0.28)"
            : i % 5 === 2
              ? "rgba(244, 63, 94, 0.26)"
              : "rgba(255, 246, 210, 0.16)",
        hasPhone: i % 9 === 0,
      }));
      this.fanSigns = [
        { x: 140, y: 232, text: "GO!", bg: "#0284c7", tilt: -0.09, phase: 0.4 },
        { x: 350, y: 212, text: "KO!", bg: "#facc15", tilt: 0.08, phase: 1.9, ink: "#111827" },
        { x: 940, y: 214, text: "WIN!", bg: "#f43f5e", tilt: -0.06, phase: 3.1 },
        { x: 1145, y: 236, text: "JAB!", bg: "#38bdf8", tilt: 0.07, phase: 4.5, ink: "#08121f" },
      ];
      this.dustMotes = Array.from({ length: 38 }, () => ({
        x: rand(100, VIRTUAL_W - 100),
        y: rand(60, 580),
        r: rand(1.1, 2.9),
        vy: rand(-16, -4),
        drift: rand(0.4, 1.5),
        phase: rand(0, Math.PI * 2),
        alpha: rand(0.14, 0.44),
      }));
      this.bokehLights = Array.from({ length: 22 }, (_, i) => ({
        x: -120 + (i / 21) * (VIRTUAL_W + 240) + rand(-18, 18),
        y: rand(86, 198),
        r: rand(3, 6.5),
        phase: rand(0, Math.PI * 2),
        color: i % 3 === 0 ? "#fde047" : i % 3 === 1 ? "#38bdf8" : "#fb7185",
      }));
      this.flashBulbs = [];
      this.matPattern = this.createMatPattern();
    }

    /** Generate a subtle woven canvas texture once offscreen for crisp mat depth. */
    createMatPattern() {
      const tile = document.createElement("canvas");
      tile.width = 48;
      tile.height = 48;
      const tctx = tile.getContext("2d");
      if (!tctx) return null;

      tctx.fillStyle = "rgba(255,255,255,0.018)";
      for (let i = 0; i < 48; i += 6) {
        tctx.fillRect(0, i, 48, 1);
        tctx.fillRect(i, 0, 1, 48);
      }
      tctx.strokeStyle = "rgba(0,0,0,0.045)";
      tctx.lineWidth = 1;
      tctx.beginPath();
      tctx.moveTo(0, 48);
      tctx.lineTo(48, 0);
      tctx.moveTo(-24, 24);
      tctx.lineTo(24, -24);
      tctx.moveTo(24, 72);
      tctx.lineTo(72, 24);
      tctx.stroke();

      return this.ctx.createPattern(tile, "repeat");
    }

    /** Fit the canvas backing buffer precisely to its container & device pixel ratio. */
    resize() {
      const parent = this.canvas.parentElement;
      const rect = parent ? parent.getBoundingClientRect() : this.canvas.getBoundingClientRect();
      const cssW = Math.max(1, Math.floor(rect.width));
      const cssH = Math.max(1, Math.floor(rect.height));
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      const backingW = Math.max(1, Math.round(cssW * this.dpr));
      const backingH = Math.max(1, Math.round(cssH * this.dpr));
      if (this.canvas.width !== backingW || this.canvas.height !== backingH) {
        this.canvas.width = backingW;
        this.canvas.height = backingH;
      }

      const scale = Math.min(backingW / VIRTUAL_W, backingH / VIRTUAL_H);
      this.viewport = {
        width: backingW,
        height: backingH,
        cssW,
        cssH,
        scale,
        offsetX: (backingW - VIRTUAL_W * scale) * 0.5,
        offsetY: (backingH - VIRTUAL_H * scale) * 0.5,
      };
    }

    /** Convert a pointer coordinate inside the canvas element into virtual 1280x720 coordinates. */
    screenToWorld(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const px = (clientX - rect.left) * this.dpr;
      const py = (clientY - rect.top) * this.dpr;
      return {
        x: (px - this.viewport.offsetX) / this.viewport.scale,
        y: (py - this.viewport.offsetY) / this.viewport.scale,
      };
    }

    exciteCrowd(amount = 1) {
      this.crowdExcitement = Math.min(1.5, this.crowdExcitement + amount);
      for (let i = 0; i < 4; i++) {
        this.flashBulbs.push({
          x: rand(20, VIRTUAL_W - 20),
          y: rand(120, 320),
          life: rand(0.08, 0.16),
          maxLife: 0.16,
        });
      }
    }

    render(dt, game) {
      this.time += dt;
      this.crowdExcitement = Math.max(0, this.crowdExcitement - dt * 1.1);

      for (let i = this.flashBulbs.length - 1; i >= 0; i--) {
        this.flashBulbs[i].life -= dt;
        if (this.flashBulbs[i].life <= 0) this.flashBulbs.splice(i, 1);
      }
      for (let i = 0; i < this.dustMotes.length; i++) {
        const m = this.dustMotes[i];
        m.y += m.vy * dt;
        m.x += Math.sin(this.time * m.drift + m.phase) * 8 * dt;
        if (m.y < 55) {
          m.y = 560;
          m.x = rand(120, VIRTUAL_W - 120);
        }
      }

      const ctx = this.ctx;
      const { width: cw, height: ch, scale, offsetX, offsetY } = this.viewport;

      ctx.save();

      // 1) Full-bleed arena background (zero awkward black letterbox bars on ultrawide/mobile!)
      const fullBg = ctx.createLinearGradient(0, 0, 0, ch);
      fullBg.addColorStop(0, "#05070e");
      fullBg.addColorStop(0.55, "#0d1324");
      fullBg.addColorStop(0.84, "#0f172a");
      fullBg.addColorStop(1, "#070a12");
      ctx.fillStyle = fullBg;
      ctx.fillRect(0, 0, cw, ch);

      // 2) Enter virtual 1280x720 coordinate space, centered inside the game area
      ctx.translate(offsetX, offsetY);
      ctx.scale(scale, scale);

      // Camera shake & subtle zoom punch
      const shakeX = rand(-1, 1) * game.vfx.shakeMag;
      const shakeY = rand(-1, 1) * game.vfx.shakeMag;
      ctx.translate(VIRTUAL_W * 0.5 + shakeX, VIRTUAL_H * 0.5 + shakeY);
      ctx.scale(game.vfx.zoom, game.vfx.zoom);
      ctx.translate(-VIRTUAL_W * 0.5, -VIRTUAL_H * 0.5);

      // 3) Layered 2D Boxing Scene (Back → Mid → Foreground)
      this.drawArenaBackdrop(ctx);

      if (game.diffKey === "beginner") {
        // ---- BEGINNER: TRAINING GYM (warm walls, hanging lamps, calm atmosphere) ----
        ctx.save();
        const gymWall = ctx.createLinearGradient(0, 0, 0, 420);
        gymWall.addColorStop(0, "rgba(42, 24, 14, 0.72)");
        gymWall.addColorStop(0.65, "rgba(78, 44, 22, 0.42)");
        gymWall.addColorStop(1, "rgba(28, 18, 12, 0.5)");
        ctx.fillStyle = gymWall;
        ctx.fillRect(0, 0, VIRTUAL_W, 420);

        // Subtle vertical gym wall panels / brick ribs
        ctx.strokeStyle = "rgba(255, 200, 130, 0.06)";
        ctx.lineWidth = 2;
        for (let x = 80; x < VIRTUAL_W; x += 120) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, 380);
          ctx.stroke();
        }

        // Warm hanging gym lamps
        [290, 640, 990].forEach((lx) => {
          ctx.strokeStyle = "#1c1917";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(lx, 0);
          ctx.lineTo(lx, 62);
          ctx.stroke();

          ctx.fillStyle = "#44403c";
          ctx.beginPath();
          ctx.moveTo(lx - 28, 80);
          ctx.lineTo(lx + 28, 80);
          ctx.lineTo(lx + 16, 62);
          ctx.lineTo(lx - 16, 62);
          ctx.closePath();
          ctx.fill();

          const lampGlow = ctx.createRadialGradient(lx, 84, 4, lx, 150, 210);
          lampGlow.addColorStop(0, "rgba(253, 224, 71, 0.34)");
          lampGlow.addColorStop(0.5, "rgba(245, 158, 11, 0.14)");
          lampGlow.addColorStop(1, "rgba(245, 158, 11, 0)");
          ctx.fillStyle = lampGlow;
          ctx.beginPath();
          ctx.arc(lx, 150, 210, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.restore();

        // Calm intimate crowd silhouette
        ctx.save();
        ctx.globalAlpha = 0.55;
        this.drawCrowd(ctx);
        ctx.restore();
      } else if (game.diffKey === "advanced") {
        // ---- ADVANCED: FINAL BOSS ARENA (dramatic crimson/indigo beams & heat haze) ----
        ctx.save();
        const bossBg = ctx.createLinearGradient(0, 0, 0, VIRTUAL_H);
        bossBg.addColorStop(0, "rgba(45, 6, 22, 0.78)");
        bossBg.addColorStop(0.55, "rgba(30, 12, 54, 0.45)");
        bossBg.addColorStop(1, "rgba(88, 12, 28, 0.48)");
        ctx.fillStyle = bossBg;
        ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
        ctx.restore();

        this.drawCrowd(ctx);
        this.drawSpotlights(ctx);

        // Sweeping crimson & gold boss laser beams
        ctx.save();
        const sweep = Math.sin(this.time * 1.1) * 140;
        const beams = [
          { x: 180, tx: 520 + sweep, c: "rgba(244, 63, 94, 0.18)" },
          { x: 1100, tx: 760 - sweep, c: "rgba(244, 63, 94, 0.18)" },
          { x: 640, tx: 640 + sweep * 0.6, c: "rgba(250, 204, 21, 0.16)" },
        ];
        beams.forEach((b) => {
          const g = ctx.createLinearGradient(b.x, 0, b.tx, 520);
          g.addColorStop(0, b.c);
          g.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(b.x - 18, 0);
          ctx.lineTo(b.x + 18, 0);
          ctx.lineTo(b.tx + 120, 520);
          ctx.lineTo(b.tx - 120, 520);
          ctx.closePath();
          ctx.fill();
        });

        // Subtle crimson floor energy haze
        const haze = ctx.createLinearGradient(0, 440, 0, VIRTUAL_H);
        haze.addColorStop(0, "rgba(225, 29, 72, 0)");
        haze.addColorStop(1, "rgba(225, 29, 72, 0.24)");
        ctx.fillStyle = haze;
        ctx.fillRect(0, 440, VIRTUAL_W, VIRTUAL_H - 440);
        ctx.restore();
      } else {
        // ---- MEDIUM: CHAMPIONSHIP STADIUM (full crowd + bright spotlights) ----
        this.drawCrowd(ctx);
        this.drawSpotlights(ctx);

        ctx.save();
        const stadiumGlow = ctx.createRadialGradient(VIRTUAL_W * 0.5, 160, 40, VIRTUAL_W * 0.5, 220, 620);
        stadiumGlow.addColorStop(0, "rgba(56, 189, 248, 0.14)");
        stadiumGlow.addColorStop(1, "rgba(15, 23, 42, 0)");
        ctx.fillStyle = stadiumGlow;
        ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
        ctx.restore();
      }

      this.drawRing(ctx, game.vfx.ropeBounce);

      // Fighters (draw opponent first so player's foreground punches pop)
      game.enemy.draw(ctx);
      game.player.draw(ctx);

      // Impact FX drawn crisp over boxers but safely UNDER timing cues & gauges
      game.vfx.drawEffects(ctx);

      // Foreground frame turnbuckle silhouettes for 3D depth
      this.drawForegroundPosts(ctx);

      // Subtle floating dust motes catching the ring lights
      this.drawDustMotes(ctx);

      // Subtle warm atmospheric arena vignette
      this.drawVignette(ctx);

      // Pre-attack danger edge pulse & incoming attack vector warning
      if (game.mode === "fight") {
        if (game.activeCue && game.activeCue.enemyAttack) {
          this.drawAttackWarning(ctx, game.activeCue, game.diff, game.player, game.enemy);
        } else if (
          !game.activeCue &&
          !game.forceCounterNext &&
          game.enemy.pose !== "stagger" &&
          game.enemyAttackTimer <= 0.45 &&
          game.nextCueTimer <= 0.45 &&
          game.enemyAttacksInRow < game.diff.maxConsecutiveAttacks
        ) {
          this.drawPreAttackGlint(ctx, game.enemy);
        }
      }

      // Active timing ring cue + precision horizontal timing bar (always unobstructed)
      if (game.activeCue && game.mode === "fight") {
        this.drawTimingCue(ctx, game.activeCue, game.diff, game.player, game.enemy);
        this.drawTimingBar(ctx, game.activeCue, game.diff);
      }

      // Floating feedback popups & full-bleed impact screen flash
      const flashBleedX = Math.max(400, this.viewport.offsetX / this.viewport.scale + 80);
      const flashBleedY = Math.max(180, this.viewport.offsetY / this.viewport.scale + 80);
      game.vfx.drawPopups(ctx);
      game.vfx.drawScreenFlash(ctx, flashBleedX, flashBleedY);

      ctx.restore();
    }

    drawArenaBackdrop(ctx) {
      // Extend dynamically beyond 0..VIRTUAL_W / 0..VIRTUAL_H for seamless fit on any aspect ratio
      const bleedX = Math.max(400, this.viewport.offsetX / this.viewport.scale + 80);
      const bleedY = Math.max(120, this.viewport.offsetY / this.viewport.scale + 80);

      // Deep championship stadium sky / roof gradient
      const grad = ctx.createLinearGradient(0, -bleedY, 0, 500);
      grad.addColorStop(0, "#03050a");
      grad.addColorStop(0.32, "#090f20");
      grad.addColorStop(0.68, "#121d36");
      grad.addColorStop(1, "#192847");
      ctx.fillStyle = grad;
      ctx.fillRect(-bleedX, -bleedY, VIRTUAL_W + bleedX * 2, VIRTUAL_H + bleedY * 2);

      // Warm central arena mist / haze glow behind the ring
      const haze = ctx.createRadialGradient(640, 260, 40, 640, 280, 680);
      haze.addColorStop(0, "rgba(255, 244, 214, 0.12)");
      haze.addColorStop(0.45, "rgba(56, 189, 248, 0.08)");
      haze.addColorStop(0.75, "rgba(244, 63, 94, 0.05)");
      haze.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = haze;
      ctx.fillRect(-bleedX, -bleedY, VIRTUAL_W + bleedX * 2, VIRTUAL_H + bleedY * 2);

      // Subtle architectural arena columns in the far upper bowl
      ctx.fillStyle = "rgba(8, 13, 25, 0.55)";
      [-140, 80, 300, 520, 760, 980, 1200, 1420].forEach((px) => {
        ctx.fillRect(px - 18, -bleedY, 36, 260 + bleedY);
      });

      // Distant hanging championship banners in the rafters
      const bannerData = [
        { x: 165, top: "#0284c7", bot: "#0369a1" },
        { x: 385, top: "#1e293b", bot: "#0f172a" },
        { x: 895, top: "#1e293b", bot: "#0f172a" },
        { x: 1115, top: "#be123c", bot: "#9f1239" },
      ];
      bannerData.forEach((b) => {
        ctx.save();
        const bg = ctx.createLinearGradient(b.x, 0, b.x, 148);
        bg.addColorStop(0, b.top);
        bg.addColorStop(1, b.bot);
        ctx.globalAlpha = 0.28;
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.moveTo(b.x - 28, 0);
        ctx.lineTo(b.x + 28, 0);
        ctx.lineTo(b.x + 28, 132);
        ctx.lineTo(b.x, 150);
        ctx.lineTo(b.x - 28, 132);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "rgba(250, 204, 21, 0.5)";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      });

      // Soft sweeping upper stadium accent beams (royal blue & crimson)
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      const sweep = Math.sin(this.time * 0.42) * 140;
      const rearBeams = [
        { x: 90, tx: 340 + sweep, c: "rgba(56, 189, 248, 0.085)" },
        { x: 1190, tx: 940 - sweep, c: "rgba(244, 63, 94, 0.085)" },
      ];
      rearBeams.forEach((rb) => {
        const bg = ctx.createLinearGradient(rb.x, 240, rb.tx, -40);
        bg.addColorStop(0, rb.c);
        bg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.moveTo(rb.x - 24, 230);
        ctx.lineTo(rb.x + 24, 230);
        ctx.lineTo(rb.tx + 120, -60);
        ctx.lineTo(rb.tx - 120, -60);
        ctx.closePath();
        ctx.fill();
      });
      ctx.restore();

      // Distant stadium bokeh lights along upper balcony
      ctx.save();
      this.bokehLights.forEach((bk) => {
        const twinkle = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(this.time * 2.2 + bk.phase));
        ctx.globalAlpha = twinkle;
        ctx.fillStyle = bk.color;
        ctx.beginPath();
        ctx.arc(bk.x, bk.y, bk.r, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();

      // Curved illuminated LED stadium fascia ribbon board
      const ribbonY = 196;
      ctx.fillStyle = "#080d1a";
      ctx.fillRect(-bleedX, ribbonY, VIRTUAL_W + bleedX * 2, 24);

      // Pulsing championship LED segments across the fascia
      const segW = 72;
      const scroll = (this.time * 38) % segW;
      ctx.save();
      for (let x = -bleedX - segW; x < VIRTUAL_W + bleedX + segW; x += segW) {
        const idx = Math.floor((x + bleedX) / segW);
        const pulse = 0.45 + 0.35 * Math.sin(this.time * 2.8 + idx * 0.7);
        ctx.globalAlpha = pulse * (0.55 + this.crowdExcitement * 0.35);
        ctx.fillStyle = idx % 3 === 0 ? "#38bdf8" : idx % 3 === 1 ? "#facc15" : "#f43f5e";
        ctx.fillRect(x + scroll, ribbonY + 7, segW - 22, 8);
      }
      ctx.restore();

      // Crisp upper & lower LED trim lines
      ctx.fillStyle = "rgba(56, 189, 248, 0.35)";
      ctx.fillRect(-bleedX, ribbonY, VIRTUAL_W + bleedX * 2, 2);
      ctx.fillStyle = "rgba(250, 204, 21, 0.28)";
      ctx.fillRect(-bleedX, ribbonY + 22, VIRTUAL_W + bleedX * 2, 2);

      // Overhead steel box-truss lighting chandelier above the ring
      ctx.strokeStyle = "rgba(148, 163, 184, 0.26)";
      ctx.lineWidth = 2.5;
      [200, 440, 840, 1080].forEach((cx) => {
        ctx.beginPath();
        ctx.moveTo(cx, -bleedY);
        ctx.lineTo(cx, 24);
        ctx.stroke();
      });

      // Chandelier metallic box frame
      const rigGrad = ctx.createLinearGradient(0, 18, 0, 42);
      rigGrad.addColorStop(0, "#1e293b");
      rigGrad.addColorStop(1, "#0b1120");
      ctx.fillStyle = rigGrad;
      ctx.fillRect(145, 20, VIRTUAL_W - 290, 20);
      ctx.strokeStyle = "rgba(226, 232, 240, 0.24)";
      ctx.lineWidth = 2;
      ctx.strokeRect(145, 20, VIRTUAL_W - 290, 20);

      // Cross diagonal truss bracing
      ctx.strokeStyle = "rgba(148, 163, 184, 0.18)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let x = 160; x < VIRTUAL_W - 180; x += 36) {
        ctx.moveTo(x, 22);
        ctx.lineTo(x + 18, 38);
        ctx.lineTo(x + 36, 22);
      }
      ctx.stroke();

      // Overhead glowing LED spot cans
      const cans = [
        { x: 240, c: "#7dd3fc" },
        { x: 380, c: "#fef9c3" },
        { x: 515, c: "#ffffff" },
        { x: 640, c: "#fef08a" },
        { x: 765, c: "#ffffff" },
        { x: 900, c: "#fef9c3" },
        { x: 1040, c: "#fda4af" },
      ];
      cans.forEach((can) => {
        ctx.fillStyle = "#1e293b";
        ctx.fillRect(can.x - 20, 36, 40, 16);
        ctx.save();
        ctx.shadowColor = can.c;
        ctx.shadowBlur = 18;
        ctx.fillStyle = can.c;
        ctx.beginPath();
        ctx.ellipse(can.x, 53, 16, 5.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
    }

    drawCrowd(ctx) {
      const bleedX = Math.max(400, this.viewport.offsetX / this.viewport.scale + 80);

      // Back seating tier shadow backdrop
      ctx.fillStyle = "rgba(6, 10, 20, 0.72)";
      ctx.fillRect(-bleedX, 220, VIRTUAL_W + bleedX * 2, 185);

      // Cheer wave energy (always gently alive, surges big on hits/combos!)
      const cheerLevel = 0.22 + this.crowdExcitement;

      this.crowdSeeds.forEach((person) => {
        const speed = 2.6 + this.crowdExcitement * 4.5;
        const wave = Math.sin(this.time * speed + person.phase);
        const bounce = Math.abs(wave) * (2.5 + cheerLevel * 10);
        const yBase = 240 + person.row * 44 - bounce;

        // Back shoulders
        ctx.fillStyle = person.hue;
        ctx.beginPath();
        ctx.ellipse(person.x, yBase + 46, 30 * person.scale, 38 * person.scale, 0, 0, Math.PI * 2);
        ctx.fill();

        // Subtle rim-light arc along shoulders from ring lights
        ctx.strokeStyle = person.rimColor;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(person.x, yBase + 44, 29 * person.scale, 34 * person.scale, 0, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();

        // Cheering raised arms (lively clusters even at rest, full stadium eruption on big hits)
        const raiseArms =
          (person.cheerStyle === 1 && wave > 0.25) ||
          (this.crowdExcitement > 0.25 && wave > 0.1) ||
          this.crowdExcitement > 0.85;
        if (raiseArms) {
          const armSwing = Math.sin(this.time * 7 + person.phase) * 7;
          ctx.strokeStyle = person.hue;
          ctx.lineWidth = 7.5 * person.scale;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(person.x - 16 * person.scale, yBase + 22);
          ctx.lineTo(person.x - 24 * person.scale + armSwing * 0.4, yBase - 14 - bounce * 0.4);
          ctx.moveTo(person.x + 16 * person.scale, yBase + 22);
          ctx.lineTo(person.x + 24 * person.scale - armSwing * 0.4, yBase - 14 - bounce * 0.4);
          ctx.stroke();
        }

        // Head
        ctx.fillStyle = person.hue;
        ctx.beginPath();
        ctx.arc(person.x, yBase, 14 * person.scale, 0, Math.PI * 2);
        ctx.fill();

        // Subtle spotlight rim glint on head crown
        ctx.strokeStyle = person.rimColor;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(person.x, yBase, 13.5 * person.scale, Math.PI * 1.12, Math.PI * 1.88);
        ctx.stroke();

        // Occasional glowing phone light in the crowd
        if (person.hasPhone && Math.sin(this.time * 3 + person.phase) > -0.1) {
          ctx.save();
          ctx.fillStyle = "rgba(224, 242, 254, 0.85)";
          ctx.shadowColor = "#7dd3fc";
          ctx.shadowBlur = 10;
          ctx.fillRect(person.x + 18 * person.scale, yBase - 6, 4.5, 6.5);
          ctx.restore();
        }
      });

      // Cheering fan signs popping up when excitement rises
      const signAlpha = clamp(0.18 + this.crowdExcitement * 0.72, 0.18, 0.96);
      this.fanSigns.forEach((sign) => {
        const bob = Math.sin(this.time * (4.4 + this.crowdExcitement * 4) + sign.phase) * (5 + this.crowdExcitement * 8);
        ctx.save();
        ctx.translate(sign.x, sign.y - Math.abs(bob) - this.crowdExcitement * 16);
        ctx.rotate(sign.tilt + Math.sin(this.time * 3.2 + sign.phase) * 0.05);
        ctx.globalAlpha = signAlpha;

        ctx.fillStyle = sign.bg;
        ctx.strokeStyle = "rgba(255,255,255,0.85)";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        roundRectPath(ctx, -30, -16, 60, 32, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = sign.ink || "#ffffff";
        ctx.font = "900 16px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(sign.text, 0, 1);
        ctx.restore();
      });

      // Camera flash bulbs erupting around the bowl
      this.flashBulbs.forEach((fb) => {
        const a = fb.life / fb.maxLife;
        ctx.save();
        const g = ctx.createRadialGradient(fb.x, fb.y, 1, fb.x, fb.y, 44);
        g.addColorStop(0, `rgba(255,255,255,${a})`);
        g.addColorStop(0.35, `rgba(224,242,254,${a * 0.5})`);
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(fb.x, fb.y, 44, 0, Math.PI * 2);
        ctx.fill();
        // Crisp star glint cross
        ctx.strokeStyle = `rgba(255,255,255,${a * 0.9})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(fb.x - 16 * a, fb.y);
        ctx.lineTo(fb.x + 16 * a, fb.y);
        ctx.moveTo(fb.x, fb.y - 16 * a);
        ctx.lineTo(fb.x, fb.y + 16 * a);
        ctx.stroke();
        ctx.restore();
      });
    }

    drawSpotlights(ctx) {
      const sway = Math.sin(this.time * 0.52) * 34;
      const beams = [
        { x: 240, tx: 455 + sway, wTop: 18, wBot: 225, color: "rgba(56, 189, 248, 0.16)" },
        { x: 515, tx: 575 - sway * 0.3, wTop: 16, wBot: 195, color: "rgba(255, 250, 224, 0.13)" },
        { x: 640, tx: 640 - sway * 0.45, wTop: 22, wBot: 260, color: "rgba(255, 246, 200, 0.14)" },
        { x: 765, tx: 705 + sway * 0.3, wTop: 16, wBot: 195, color: "rgba(255, 250, 224, 0.12)" },
        { x: 1040, tx: 825 - sway, wTop: 18, wBot: 225, color: "rgba(244, 63, 94, 0.16)" },
      ];
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      beams.forEach((b) => {
        const g = ctx.createLinearGradient(b.x, 48, b.tx, 600);
        g.addColorStop(0, b.color);
        g.addColorStop(0.6, b.color.replace(/[\d.]+\)$/, "0.05)"));
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(b.x - b.wTop, 52);
        ctx.lineTo(b.x + b.wTop, 52);
        ctx.lineTo(b.tx + b.wBot, 615);
        ctx.lineTo(b.tx - b.wBot, 615);
        ctx.closePath();
        ctx.fill();
      });
      ctx.restore();
    }

    drawDustMotes(ctx) {
      ctx.save();
      this.dustMotes.forEach((m) => {
        const twinkle = 0.55 + 0.45 * Math.sin(this.time * 2.4 + m.phase);
        ctx.globalAlpha = m.alpha * twinkle;
        ctx.fillStyle = "#fef9c3";
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    }

    drawVignette(ctx) {
      const bleedX = Math.max(400, this.viewport.offsetX / this.viewport.scale + 80);
      const bleedY = Math.max(180, this.viewport.offsetY / this.viewport.scale + 80);
      const vg = ctx.createRadialGradient(640, 380, 320, 640, 380, 920);
      vg.addColorStop(0, "rgba(0,0,0,0)");
      vg.addColorStop(1, "rgba(3, 5, 12, 0.56)");
      ctx.fillStyle = vg;
      ctx.fillRect(-bleedX, -bleedY, VIRTUAL_W + bleedX * 2, VIRTUAL_H + bleedY * 2);
    }

    drawRing(ctx, ropeBounce) {
      const { backLeft, backRight, frontLeft, frontRight, backY, frontY, ropeYs, ropeColors, frontRopeYs } =
        RING_BOUNDS;
      const bleedX = Math.max(400, this.viewport.offsetX / this.viewport.scale + 80);
      const bleedY = Math.max(180, this.viewport.offsetY / this.viewport.scale + 80);

      // 1) Ring canvas mat (perspective trapezoid)
      const matGrad = ctx.createLinearGradient(0, backY, 0, frontY);
      matGrad.addColorStop(0, "#1c2a42");
      matGrad.addColorStop(0.42, "#2f4363");
      matGrad.addColorStop(0.82, "#1f2e47");
      matGrad.addColorStop(1, "#141f31");

      ctx.fillStyle = matGrad;
      ctx.beginPath();
      ctx.moveTo(backLeft, backY);
      ctx.lineTo(backRight, backY);
      ctx.lineTo(frontRight, frontY);
      ctx.lineTo(frontLeft, frontY);
      ctx.closePath();
      ctx.fill();

      // Clip to mat for woven texture, corner wedges, center emblem, and specular pool
      ctx.save();
      ctx.clip();

      if (this.matPattern) {
        ctx.fillStyle = this.matPattern;
        ctx.fillRect(0, backY, VIRTUAL_W, frontY - backY);
      }

      // Blue & Red corner canvas floor wedges
      ctx.fillStyle = "rgba(2, 132, 199, 0.34)";
      ctx.beginPath();
      ctx.moveTo(backLeft, backY);
      ctx.lineTo(backLeft + 165, backY);
      ctx.lineTo(frontLeft + 92, frontY);
      ctx.lineTo(frontLeft, frontY);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "rgba(190, 18, 60, 0.34)";
      ctx.beginPath();
      ctx.moveTo(backRight, backY);
      ctx.lineTo(backRight - 165, backY);
      ctx.lineTo(frontRight - 92, frontY);
      ctx.lineTo(frontRight, frontY);
      ctx.closePath();
      ctx.fill();

      // Subtle glossy overhead spotlight pool on canvas
      const spot = ctx.createRadialGradient(640, 495, 24, 640, 495, 445);
      spot.addColorStop(0, "rgba(255, 252, 235, 0.2)");
      spot.addColorStop(0.55, "rgba(56, 189, 248, 0.08)");
      spot.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = spot;
      ctx.fillRect(0, backY, VIRTUAL_W, frontY - backY);

      // Subtle fight canvas scuff arcs near center
      ctx.strokeStyle = "rgba(255, 255, 255, 0.045)";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.ellipse(540, 565, 58, 12, -0.1, 0, Math.PI * 1.4);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(735, 558, 62, 13, 0.12, 0.4, Math.PI * 1.8);
      ctx.stroke();

      // Center championship emblem medallion
      ctx.strokeStyle = "rgba(250, 204, 21, 0.34)";
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.ellipse(640, 518, 178, 48, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(640, 518, 142, 36, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Emblem star accents flanking RINGSIDE
      drawStar(ctx, 516, 518, 5, 11, 5, "rgba(250, 204, 21, 0.28)");
      drawStar(ctx, 764, 518, 5, 11, 5, "rgba(250, 204, 21, 0.28)");

      ctx.fillStyle = "rgba(250, 204, 21, 0.22)";
      ctx.font = "900 30px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("RINGSIDE", 640, 520);

      // Inner mat trim border line
      ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(backLeft + 24, backY + 12);
      ctx.lineTo(backRight - 24, backY + 12);
      ctx.lineTo(frontRight - 58, frontY - 12);
      ctx.lineTo(frontLeft + 58, frontY - 12);
      ctx.closePath();
      ctx.stroke();

      ctx.restore();

      // 2) Subtle cast shadow along back edge of mat beneath ropes
      ctx.strokeStyle = "rgba(0, 0, 0, 0.42)";
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(backLeft, backY + 4);
      ctx.lineTo(backRight, backY + 4);
      ctx.stroke();

      // 3) Back ropes + braided highlights + turnbuckles + vertical spacer straps
      const ropeSpacerXs = [415, 640, 865];
      ropeYs.forEach((ry, i) => {
        const sag = Math.sin(this.time * 24) * ropeBounce * (i === 1 ? 0.85 : 1);
        const startX = backLeft + 12;
        const endX = backRight - 12;

        // Soft drop shadow behind rope
        ctx.strokeStyle = "rgba(0, 0, 0, 0.42)";
        ctx.lineWidth = 11.5;
        ctx.beginPath();
        ctx.moveTo(startX, ry + 4);
        ctx.quadraticCurveTo(VIRTUAL_W * 0.5, ry + 14 + sag, endX, ry + 4);
        ctx.stroke();

        // Dark outer rope border for crisp cylindrical look
        ctx.strokeStyle = "rgba(0, 0, 0, 0.36)";
        ctx.lineWidth = 9.5;
        ctx.beginPath();
        ctx.moveTo(startX, ry);
        ctx.quadraticCurveTo(VIRTUAL_W * 0.5, ry + 10 + sag, endX, ry);
        ctx.stroke();

        // Main colored rope
        ctx.strokeStyle = ropeColors[i];
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(startX, ry);
        ctx.quadraticCurveTo(VIRTUAL_W * 0.5, ry + 10 + sag, endX, ry);
        ctx.stroke();

        // Top specular highlight
        ctx.strokeStyle = "rgba(255,255,255,0.42)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(startX, ry - 2);
        ctx.quadraticCurveTo(VIRTUAL_W * 0.5, ry + 8 + sag, endX, ry - 2);
        ctx.stroke();

        // Turnbuckle hardware (steel tension screw + vinyl sleeve boot)
        ctx.fillStyle = "#94a3b8";
        ctx.fillRect(backLeft - 4, ry - 4, 24, 8);
        ctx.fillRect(backRight - 20, ry - 4, 24, 8);
        ctx.fillStyle = "#e2e8f0";
        ctx.fillRect(backLeft + 14, ry - 5, 14, 10);
        ctx.fillRect(backRight - 28, ry - 5, 14, 10);
      });

      // Vertical stitched canvas spacer straps connecting the 3 back ropes
      ropeSpacerXs.forEach((sx) => {
        const sag = Math.sin(this.time * 24) * ropeBounce * 0.65;
        ctx.fillStyle = "#f1f5f9";
        ctx.fillRect(sx - 4, ropeYs[0] + 6 + sag * 0.5, 8, ropeYs[2] - ropeYs[0] + 2);
        ctx.strokeStyle = "rgba(15, 23, 42, 0.35)";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(sx - 4, ropeYs[0] + 6 + sag * 0.5, 8, ropeYs[2] - ropeYs[0] + 2);
      });

      // 4) Side perspective ropes (receding toward viewer on left & right)
      ropeYs.forEach((ry, i) => {
        const fy = frontRopeYs[i];
        const sag = Math.sin(this.time * 20 + i) * ropeBounce * 0.45;
        ctx.lineCap = "round";

        // Shadow under side rope
        ctx.strokeStyle = "rgba(0, 0, 0, 0.32)";
        ctx.lineWidth = 13;
        ctx.beginPath();
        ctx.moveTo(backLeft, ry + 4);
        ctx.quadraticCurveTo(100, (ry + fy) * 0.5 + 4 + sag, -14, fy + 4);
        ctx.moveTo(backRight, ry + 4);
        ctx.quadraticCurveTo(1180, (ry + fy) * 0.5 + 4 + sag, VIRTUAL_W + 14, fy + 4);
        ctx.stroke();

        // Main colored side rope
        ctx.strokeStyle = ropeColors[i];
        ctx.lineWidth = 9.5;
        ctx.beginPath();
        ctx.moveTo(backLeft, ry);
        ctx.quadraticCurveTo(100, (ry + fy) * 0.5 + sag, -14, fy);
        ctx.moveTo(backRight, ry);
        ctx.quadraticCurveTo(1180, (ry + fy) * 0.5 + sag, VIRTUAL_W + 14, fy);
        ctx.stroke();

        // Glossy sheen highlight
        ctx.strokeStyle = "rgba(255,255,255,0.34)";
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(backLeft, ry - 2);
        ctx.quadraticCurveTo(100, (ry + fy) * 0.5 - 2 + sag, -14, fy - 2);
        ctx.moveTo(backRight, ry - 2);
        ctx.quadraticCurveTo(1180, (ry + fy) * 0.5 - 2 + sag, VIRTUAL_W + 14, fy - 2);
        ctx.stroke();
      });

      // Side perspective rope spacer straps (1 per side)
      const drawSideSpacer = (t) => {
        const lx = lerp(backLeft, -14, t);
        const rx = lerp(backRight, VIRTUAL_W + 14, t);
        const topY = lerp(ropeYs[0], frontRopeYs[0], t);
        const botY = lerp(ropeYs[2], frontRopeYs[2], t);
        ctx.fillStyle = "rgba(241, 245, 249, 0.85)";
        ctx.fillRect(lx - 4, topY, 8, botY - topY);
        ctx.fillRect(rx - 4, topY, 8, botY - topY);
      };
      drawSideSpacer(0.42);

      // 5) Corner stools tucked neatly beside the back corner posts (authentic ringside detail!)
      this.drawCornerStool(ctx, backLeft + 52, backY + 2, "#0284c7");
      this.drawCornerStool(ctx, backRight - 52, backY + 2, "#be123c");

      // 6) Back Corner Posts (Blue left corner, Red right corner)
      this.drawCornerPost(ctx, backLeft, 224, 184, "#0284c7", "#38bdf8");
      this.drawCornerPost(ctx, backRight, 224, 184, "#be123c", "#f43f5e");

      // 7) Front Ring Apron Skirt (full-bleed edge-to-edge)
      const apronGrad = ctx.createLinearGradient(0, frontY, 0, VIRTUAL_H);
      apronGrad.addColorStop(0, "#121c30");
      apronGrad.addColorStop(0.6, "#090f1d");
      apronGrad.addColorStop(1, "#04070e");
      ctx.fillStyle = apronGrad;
      ctx.fillRect(-bleedX, frontY, VIRTUAL_W + bleedX * 2, VIRTUAL_H - frontY + bleedY);

      // Subtle vertical vinyl skirt fold highlights
      ctx.fillStyle = "rgba(255, 255, 255, 0.025)";
      for (let x = -bleedX; x < VIRTUAL_W + bleedX; x += 64) {
        ctx.fillRect(x, frontY + 8, 12, VIRTUAL_H - frontY + bleedY);
      }

      // Blue/Gold/Red championship top apron trim bar
      const trimGrad = ctx.createLinearGradient(0, frontY, VIRTUAL_W, frontY);
      trimGrad.addColorStop(0, "#0284c7");
      trimGrad.addColorStop(0.18, "#38bdf8");
      trimGrad.addColorStop(0.24, "#facc15");
      trimGrad.addColorStop(0.76, "#facc15");
      trimGrad.addColorStop(0.82, "#f43f5e");
      trimGrad.addColorStop(1, "#be123c");
      ctx.fillStyle = trimGrad;
      ctx.fillRect(-bleedX, frontY, VIRTUAL_W + bleedX * 2, 7);

      // Diagonal corner racing stripes on apron for bold arcade flair
      ctx.save();
      ctx.fillStyle = "rgba(56, 189, 248, 0.16)";
      ctx.beginPath();
      ctx.moveTo(0, frontY + 7);
      ctx.lineTo(130, frontY + 7);
      ctx.lineTo(80, frontY + 76);
      ctx.lineTo(-40, frontY + 76);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "rgba(244, 63, 94, 0.16)";
      ctx.beginPath();
      ctx.moveTo(VIRTUAL_W, frontY + 7);
      ctx.lineTo(VIRTUAL_W - 130, frontY + 7);
      ctx.lineTo(VIRTUAL_W - 80, frontY + 76);
      ctx.lineTo(VIRTUAL_W + 40, frontY + 76);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Thin secondary gold stripe near bottom of apron
      ctx.fillStyle = "rgba(250, 204, 21, 0.28)";
      ctx.fillRect(-bleedX, frontY + 74, VIRTUAL_W + bleedX * 2, 2.5);

      // Repeating apron branding typography with subtle dividers
      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
      ctx.font = "900 32px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      [210, 640, 1070].forEach((tx) => {
        ctx.fillText("RINGSIDE", tx, frontY + 42);
      });
      ctx.fillStyle = "rgba(250, 204, 21, 0.26)";
      [425, 855].forEach((dx) => {
        drawStar(ctx, dx, frontY + 42, 4, 8, 3.5, "rgba(250, 204, 21, 0.28)");
      });
      ctx.restore();
    }

    drawForegroundPosts(ctx) {
      // Subtle foreground corner post edges framing the ring cleanly without obstructing fighters
      const posts = [
        { x: 0, dark: "#0c4a6e", bright: "#0284c7" },
        { x: VIRTUAL_W, dark: "#881337", bright: "#be123c" },
      ];
      posts.forEach((p) => {
        ctx.save();
        const grad = ctx.createLinearGradient(p.x - 16, 0, p.x + 16, 0);
        grad.addColorStop(0, p.dark);
        grad.addColorStop(0.5, p.bright);
        grad.addColorStop(1, p.dark);
        ctx.fillStyle = grad;
        ctx.globalAlpha = 0.85;
        ctx.fillRect(p.x - 18, 290, 36, 360);
        ctx.restore();
      });
    }

    drawCornerStool(ctx, x, y, color) {
      ctx.save();
      ctx.globalAlpha = 0.72;
      // Legs
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x - 14, y - 2);
      ctx.lineTo(x - 10, y - 28);
      ctx.moveTo(x + 14, y - 2);
      ctx.lineTo(x + 10, y - 28);
      ctx.stroke();
      // Padded round seat
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(x, y - 29, 17, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    drawCornerPost(ctx, x, topY, height, darkColor, brightColor) {
      // Steel post column with specular shine
      const poleGrad = ctx.createLinearGradient(x - 11, 0, x + 11, 0);
      poleGrad.addColorStop(0, "#334155");
      poleGrad.addColorStop(0.42, "#cbd5e1");
      poleGrad.addColorStop(1, "#1e293b");
      ctx.fillStyle = poleGrad;
      ctx.fillRect(x - 11, topY, 22, height);

      // Rounded brass/chrome post finial cap
      ctx.fillStyle = "#e2e8f0";
      ctx.beginPath();
      ctx.ellipse(x, topY, 14, 5.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      ctx.arc(x, topY - 4, 5, 0, Math.PI * 2);
      ctx.fill();

      // Heavy quilted padded corner cushion
      const grad = ctx.createLinearGradient(x - 21, topY, x + 21, topY);
      grad.addColorStop(0, darkColor);
      grad.addColorStop(0.45, brightColor);
      grad.addColorStop(1, darkColor);
      ctx.fillStyle = grad;
      ctx.beginPath();
      roundRectPath(ctx, x - 21, topY + 28, 42, height - 36, 11);
      ctx.fill();

      ctx.strokeStyle = "rgba(0,0,0,0.4)";
      ctx.lineWidth = 2;
      ctx.stroke();

      // White horizontal stitched strap bands across the corner pad
      ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
      [58, 108, 152].forEach((offset) => {
        ctx.fillRect(x - 20, topY + offset, 40, 4);
      });

      // Vertical glossy crease highlight
      ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
      ctx.fillRect(x - 5, topY + 34, 6, height - 48);

      // Base ring skirt collar with glowing corner LED accent strip
      ctx.fillStyle = "#0b1120";
      ctx.fillRect(x - 25, topY + height - 10, 50, 13);
      ctx.save();
      ctx.fillStyle = brightColor;
      ctx.shadowColor = brightColor;
      ctx.shadowBlur = 12;
      ctx.fillRect(x - 24, topY + height - 10, 48, 3);
      ctx.restore();
    }

    /** Subtle pre-attack glint right before the opponent launches a scheduled strike. */
    drawPreAttackGlint(ctx, enemy) {
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 28);
      const gx = enemy.baseX;
      const gy = enemy.baseY - 332;
      ctx.save();
      ctx.globalAlpha = 0.55 + pulse * 0.4;
      drawStar(ctx, gx, gy, 4, 15 + pulse * 5, 5, "#fde047");
      ctx.fillStyle = "#f43f5e";
      ctx.font = "900 18px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("!", gx, gy + 1);
      ctx.restore();
    }

    /**
     * Clear visual warning before opponent attacks:
     * 1) Pulsing danger edge vignette
     * 2) Animated incoming trajectory arc with marching chevrons
     * 3) High-contrast pulsing warning triangle badge above the rival
     */
    drawAttackWarning(ctx, cue, diff, player, enemy) {
      const atk = cue.enemyAttack;
      const progress = clamp(cue.progress, 0, 1.25);
      const delta = Math.abs(cue.elapsed - cue.duration);
      const inPerfect = delta <= diff.perfectWindow;
      const inGood = delta <= diff.goodWindow;
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 22);
      const bleedX = Math.max(400, this.viewport.offsetX / this.viewport.scale + 80);
      const bleedY = Math.max(180, this.viewport.offsetY / this.viewport.scale + 80);

      // 1) Peripheral danger vignette intensifying right before impact
      const edgeIntensity = clamp(0.14 + progress * 0.24 + (inPerfect ? 0.16 : 0), 0.12, 0.46);
      ctx.save();
      const edgeGrad = ctx.createRadialGradient(640, 360, 290, 640, 360, 820);
      edgeGrad.addColorStop(0, "rgba(0,0,0,0)");
      edgeGrad.addColorStop(
        1,
        inPerfect
          ? `rgba(250, 204, 21, ${edgeIntensity})`
          : `rgba(244, 63, 94, ${edgeIntensity})`
      );
      ctx.fillStyle = edgeGrad;
      ctx.fillRect(-bleedX, -bleedY, VIRTUAL_W + bleedX * 2, VIRTUAL_H + bleedY * 2);
      ctx.restore();

      // 2) Animated incoming attack trajectory path (opponent -> player)
      const startX = enemy.baseX - 42;
      const endX = player.baseX + 58;
      let startY = enemy.baseY - 220;
      let ctrlX = (startX + endX) * 0.5;
      let ctrlY = startY - 12;
      let endY = player.baseY - 240;

      if (atk.key === "power_hook") {
        startY = enemy.baseY - 235;
        ctrlY = enemy.baseY - 335; // High sweeping haymaker arc
        endY = player.baseY - 255;
      } else if (atk.key === "sky_uppercut") {
        startY = enemy.baseY - 135;
        ctrlY = enemy.baseY - 120; // Low rising uppercut scoop
        endY = player.baseY - 270;
      }

      const pathColor = inPerfect ? "#fde047" : inGood ? "#4ade80" : atk.color;
      ctx.save();
      ctx.strokeStyle = pathColor;
      ctx.lineWidth = inPerfect ? 6 : 4;
      ctx.globalAlpha = 0.4 + progress * 0.45;
      ctx.setLineDash([12, 10]);
      ctx.lineDashOffset = this.time * 95; // Flows right toward the player
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo(ctrlX, ctrlY, endX, endY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Moving danger orb traveling along the path as progress goes 0 -> 1
      const t = clamp(progress, 0, 1);
      const inv = 1 - t;
      const orbX = inv * inv * startX + 2 * inv * t * ctrlX + t * t * endX;
      const orbY = inv * inv * startY + 2 * inv * t * ctrlY + t * t * endY;
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = inPerfect ? "#ffffff" : pathColor;
      ctx.shadowColor = pathColor;
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.arc(orbX, orbY, inPerfect ? 12 : 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 3) Pulsing exclamation warning badge above the rival's head
      const bx = enemy.baseX;
      const by = enemy.baseY - 356 - pulse * 5;
      ctx.save();
      ctx.translate(bx, by);
      const s = inPerfect ? 1.18 : 1 + pulse * 0.08;
      ctx.scale(s, s);

      // Triangle danger sign
      ctx.fillStyle = inPerfect ? "#fde047" : atk.color;
      ctx.strokeStyle = "rgba(8, 12, 22, 0.92)";
      ctx.lineWidth = 4;
      ctx.shadowColor = inPerfect ? "#fde047" : atk.color;
      ctx.shadowBlur = 20;
      ctx.beginPath();
      ctx.moveTo(0, -24);
      ctx.lineTo(24, 16);
      ctx.lineTo(-24, 16);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.fillStyle = "#0b0f19";
      ctx.font = "900 22px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("!", 0, 2);

      // Compact incoming attack pill label below triangle
      const pillText = `${atk.label}  ${ACTION_META[cue.type].label}`;
      ctx.font = "800 12px ui-monospace, Menlo, monospace";
      const pillW = Math.max(106, ctx.measureText(pillText).width + 18);
      ctx.fillStyle = "rgba(8, 12, 24, 0.88)";
      ctx.strokeStyle = inPerfect ? "#fde047" : atk.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      roundRectPath(ctx, -pillW * 0.5, 22, pillW, 20, 999);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = inPerfect ? "#fde047" : "#f8fafc";
      ctx.fillText(pillText, 0, 32.5);
      ctx.restore();
    }

    drawTimingCue(ctx, cue, diff, player, enemy) {
      const meta = ACTION_META[cue.type];
      const anchor = getCueAnchor(cue.type, player, enemy);
      const x = clamp(anchor.x, 120, VIRTUAL_W - 120);
      const y = clamp(anchor.y, 130, 520);
      const targetR = 46;
      const outerR = targetR + clamp(1 - cue.progress, -0.35, 1) * 108;

      const delta = Math.abs(cue.elapsed - cue.duration);
      const inPerfect = delta <= diff.perfectWindow;
      const inGood = delta <= diff.goodWindow;
      const sweetColor = inPerfect ? "#fde047" : inGood ? "#4ade80" : meta.color;

      ctx.save();

      // 4 snappy arcade lock-on corner brackets converging onto the target circle
      const brkDist = targetR + 10 + clamp(1 - cue.progress, 0, 1) * 44;
      const brkLen = 13;
      ctx.strokeStyle = inPerfect ? "#fde047" : sweetColor;
      ctx.lineWidth = inPerfect ? 4.5 : 3;
      ctx.globalAlpha = clamp(0.45 + cue.progress * 0.55, 0.45, 1);
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].forEach(([sx, sy]) => {
        const bx = x + sx * brkDist;
        const by = y + sy * brkDist;
        ctx.beginPath();
        ctx.moveTo(bx - sx * brkLen, by);
        ctx.lineTo(bx, by);
        ctx.lineTo(bx, by - sy * brkLen);
        ctx.stroke();
      });
      ctx.globalAlpha = 1;

      // Dashed GOOD window outer guide ring
      ctx.strokeStyle = "rgba(74, 222, 128, 0.4)";
      ctx.lineWidth = 3;
      ctx.setLineDash([7, 6]);
      ctx.beginPath();
      ctx.arc(x, y, targetR + 20, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Rich radial dark backing disc
      const discGrad = ctx.createRadialGradient(x, y - 10, 6, x, y, targetR);
      discGrad.addColorStop(0, inPerfect ? "rgba(66, 46, 4, 0.86)" : "rgba(15, 23, 42, 0.82)");
      discGrad.addColorStop(1, "rgba(4, 7, 15, 0.88)");
      ctx.fillStyle = discGrad;
      ctx.beginPath();
      ctx.arc(x, y, targetR, 0, Math.PI * 2);
      ctx.fill();

      // Radial fill countdown arc hugging inside edge
      const fillProg = clamp(cue.progress, 0, 1);
      ctx.strokeStyle = sweetColor;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.arc(x, y, targetR - 5, -Math.PI * 0.5, -Math.PI * 0.5 + fillProg * Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;

      // Target sweet-spot ring
      ctx.strokeStyle = sweetColor;
      ctx.lineWidth = inPerfect ? 8.5 : 5.5;
      ctx.shadowColor = sweetColor;
      ctx.shadowBlur = inPerfect ? 30 : 14;
      ctx.beginPath();
      ctx.arc(x, y, targetR, 0, Math.PI * 2);
      ctx.stroke();

      // Shrinking approach ring
      if (outerR > 12) {
        ctx.shadowBlur = 0;
        ctx.strokeStyle = inPerfect ? "#ffffff" : meta.color;
        ctx.globalAlpha = clamp(0.42 + cue.progress * 0.58, 0.42, 1);
        ctx.lineWidth = inPerfect ? 7 : 5;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(8, outerR), 0, Math.PI * 2);
        ctx.stroke();
      }

      // Guidance scaled by difficulty:
      // - Beginner: full pulsing outer warning halo + clear label
      // - Medium: crisp ring + clean action label
      // - Advanced: minimal warning halo (read opponent windup closely)
      if (cue.enemyAttack && diff.label === "Beginner") {
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 12);
        ctx.strokeStyle = cue.enemyAttack.color;
        ctx.globalAlpha = 0.36 + pulse * 0.5;
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.arc(x, y, targetR + 28 + pulse * 10, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Clean, symbol-free action / NOW! label centered inside the target disc
      const cueLabel = inPerfect
        ? "NOW!"
        : diff.label === "Advanced" && cue.enemyAttack
          ? "!"
          : meta.label;
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      ctx.fillStyle = inPerfect ? "#fde047" : "#ffffff";
      ctx.font = inPerfect
        ? "900 22px Impact, 'Arial Black', system-ui, sans-serif"
        : diff.label === "Advanced" && cue.enemyAttack
          ? "900 28px Impact, 'Arial Black', system-ui, sans-serif"
          : "900 18px Impact, 'Arial Black', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(cueLabel, x, y + 1);

      ctx.restore();
    }

    /**
     * Broadcast-grade horizontal timing gauge on the front apron showing exact GOOD / PERFECT
     * hit windows synchronized to the real input-grading thresholds.
     */
    drawTimingBar(ctx, cue, diff) {
      const meta = ACTION_META[cue.type];
      const barW = 500;
      const barH = 20;
      const barX = (VIRTUAL_W - barW) * 0.5;
      const barY = 668;
      const totalSpan = cue.duration + diff.goodWindow;
      const sweetRatio = cue.duration / totalSpan;
      const goodHalfW = (diff.goodWindow / totalSpan) * barW;
      const perfHalfW = (diff.perfectWindow / totalSpan) * barW;
      const sweetX = barX + sweetRatio * barW;

      const delta = Math.abs(cue.elapsed - cue.duration);
      const inPerfect = delta <= diff.perfectWindow;
      const inGood = delta <= diff.goodWindow;
      const markerRatio = clamp(cue.elapsed / totalSpan, 0, 1);
      const markerX = barX + markerRatio * barW;

      ctx.save();

      // Metallic angled frame backing
      ctx.fillStyle = "rgba(5, 8, 18, 0.92)";
      ctx.strokeStyle = inPerfect ? "#fde047" : cue.enemyAttack ? cue.enemyAttack.color : "rgba(250, 204, 21, 0.42)";
      ctx.lineWidth = 2.8;
      ctx.shadowColor = inPerfect ? "rgba(250, 204, 21, 0.55)" : "rgba(0,0,0,0.6)";
      ctx.shadowBlur = inPerfect ? 18 : 10;
      ctx.beginPath();
      roundRectPath(ctx, barX - 8, barY - 6, barW + 16, barH + 12, 12);
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Clip interior bar zones cleanly
      ctx.save();
      ctx.beginPath();
      roundRectPath(ctx, barX, barY, barW, barH, 8);
      ctx.clip();

      // Dark base track + subtle rhythm tick marks
      ctx.fillStyle = "rgba(255, 255, 255, 0.07)";
      ctx.fillRect(barX, barY, barW, barH);
      ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
      for (let i = 1; i < 10; i++) {
        ctx.fillRect(barX + (barW * i) / 10, barY, 1.5, barH);
      }

      // GOOD window (emerald gradient)
      const goodGrad = ctx.createLinearGradient(sweetX - goodHalfW, 0, sweetX + goodHalfW, 0);
      goodGrad.addColorStop(0, "rgba(34, 197, 94, 0.35)");
      goodGrad.addColorStop(0.5, "rgba(74, 222, 128, 0.72)");
      goodGrad.addColorStop(1, "rgba(34, 197, 94, 0.35)");
      ctx.fillStyle = goodGrad;
      ctx.fillRect(sweetX - goodHalfW, barY, goodHalfW * 2, barH);

      // PERFECT core (radiant gold)
      const perfGrad = ctx.createLinearGradient(sweetX - perfHalfW, 0, sweetX + perfHalfW, 0);
      perfGrad.addColorStop(0, "#f59e0b");
      perfGrad.addColorStop(0.5, "#fef08a");
      perfGrad.addColorStop(1, "#f59e0b");
      ctx.fillStyle = perfGrad;
      ctx.fillRect(sweetX - perfHalfW, barY, perfHalfW * 2, barH);

      // Elapsed beam trail behind laser needle
      const trailGrad = ctx.createLinearGradient(barX, 0, markerX, 0);
      trailGrad.addColorStop(0, "rgba(255,255,255,0)");
      trailGrad.addColorStop(
        1,
        inPerfect ? "rgba(254, 240, 138, 0.65)" : cue.enemyAttack ? "rgba(244, 63, 94, 0.52)" : "rgba(56, 189, 248, 0.5)"
      );
      ctx.fillStyle = trailGrad;
      ctx.fillRect(barX, barY, markerX - barX, barH);

      // Top glossy bar sheen
      ctx.fillStyle = "rgba(255, 255, 255, 0.25)";
      ctx.fillRect(barX, barY, barW, barH * 0.42);
      ctx.restore();

      // Exact center strike diamond + line
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.moveTo(sweetX, barY - 9);
      ctx.lineTo(sweetX + 6, barY - 3);
      ctx.lineTo(sweetX, barY + 3);
      ctx.lineTo(sweetX - 6, barY - 3);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(sweetX, barY + 2);
      ctx.lineTo(sweetX, barY + barH + 5);
      ctx.stroke();

      // Glowing racing laser needle
      ctx.fillStyle = inPerfect ? "#fde047" : inGood ? "#4ade80" : "#ffffff";
      ctx.shadowColor = inPerfect ? "#fde047" : inGood ? "#4ade80" : "#ffffff";
      ctx.shadowBlur = inPerfect ? 20 : 10;
      ctx.beginPath();
      roundRectPath(ctx, markerX - 5, barY - 7, 10, barH + 14, 5);
      ctx.fill();
      ctx.shadowBlur = 0;

      // Difficulty-scaled prompt pill tag above bar (no extra key-symbol clutter)
      const tagText =
        diff.label === "Beginner"
          ? inPerfect
            ? `★ NOW!  TAP ${meta.label} ★`
            : cue.enemyAttack
              ? `WATCH OUT: ${cue.enemyAttack.label}  →  ${meta.label}`
              : `GET READY: ${meta.label}`
          : diff.label === "Advanced"
            ? inPerfect
              ? "★ NOW! ★"
              : cue.enemyAttack
                ? "REACT!"
                : meta.label
            : inPerfect
              ? `★ NOW!  ${meta.label} ★`
              : cue.enemyAttack
                ? `${cue.enemyAttack.label}  →  ${meta.label}`
                : meta.label;
      ctx.font = "900 12px ui-monospace, Menlo, monospace";
      const tagW = Math.max(180, ctx.measureText(tagText).width + 24);
      ctx.fillStyle = "rgba(5, 8, 18, 0.9)";
      ctx.strokeStyle = inPerfect ? "#fde047" : cue.enemyAttack ? "#f43f5e" : meta.color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      roundRectPath(ctx, VIRTUAL_W * 0.5 - tagW * 0.5, barY - 30, tagW, 19, 999);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = inPerfect ? "#fde047" : cue.enemyAttack ? "#fda4af" : "#f8fafc";
      ctx.fillText(tagText, VIRTUAL_W * 0.5, barY - 20);

      ctx.restore();
    }
  }

  // =========================================================================
  // 7. MAIN GAME CONTROLLER
  // =========================================================================
  class BoxingGame {
    constructor() {
      this.settings = loadSettings();
      this.canvas = document.getElementById("game-canvas");
      this.renderer = new RingRenderer(this.canvas);
      this.audio = new SoundEngine(this.settings);
      this.vfx = new VFXManager();

      this.diffKey = "medium";
      this.diff = DIFFICULTIES[this.diffKey];

      this.player = new Fighter({
        id: "player",
        side: 1,
        x: RING_BOUNDS.playerStartX,
        y: RING_BOUNDS.floorY,
        maxHp: 100,
        scaleX: 1,
        scaleY: 1,
        colors: {
          style: "hero",
          skin: "#e8b48a",
          skinDark: "#c98f63",
          hair: "#1f2937",
          headband: "#38bdf8",
          shorts: "#0369a1",
          shortsTrim: "#38bdf8",
          boot: "#0f172a",
          glove: "#38bdf8",
          gloveDark: "#0369a1",
          accent: "#e0f2fe",
        },
      });

      this.enemy = new Fighter({
        id: "enemy",
        side: -1,
        x: RING_BOUNDS.enemyStartX,
        y: RING_BOUNDS.floorY,
        maxHp: this.diff.enemyHp,
        scaleX: this.diff.enemyScaleX,
        scaleY: this.diff.enemyScaleY,
        animSpeed: this.diff.enemyAnimSpeed,
        colors: { ...this.diff.enemyColors },
      });

      this.mode = "title"; // title | intro | fight | rest | pause | gameover
      this.round = 1;
      this.roundTimeLeft = this.diff.roundSeconds;
      this.restTimeLeft = this.diff.restSeconds;
      this.introTimer = 0;
      this.warningPlayed = false;
      this.lastBeepSec = null;

      this.score = 0;
      this.bestScore = loadBestScore();
      this.combo = 0;
      this.maxCombo = 0;
      this.hitsLanded = 0;
      this.perfects = 0;
      this.totalCues = 0;

      this.activeCue = null;
      this.nextCueTimer = 0.85;
      // Controlled opponent attack interval state
      this.enemyAttackTimer = rand(this.diff.attackIntervalMin, this.diff.attackIntervalMax);
      this.lastEnemyAttackKey = null;
      this.enemyAttacksInRow = 0;
      this.forceCounterNext = false;
      this.hitstopTimer = 0;
      this.gameoverTimeout = null;
      this.instructionsOpen = false;
      this.instructionsReturnMode = "title";
      this.settingsOpen = false;
      this.settingsReturnMode = "title";
      this.rebindingAction = null;
      this.pauseReturnMode = "fight";
      this.lastFrameTime = performance.now();

      this.dom = this.cacheDom();
      this.applyControlScheme();
      this.syncSettingsUI();
      this.bindEvents();
      this.renderer.resize();
      this.updateBestScoreUI();
      this.updateHUD();
      this.showOverlay("title");

      this.rafId = requestAnimationFrame((now) => this.loop(now));
    }

    cacheDom() {
      return {
        body: document.body,
        playerScore: document.getElementById("player-score"),
        playerHpFill: document.getElementById("player-hp-fill"),
        playerHpTrail: document.getElementById("player-hp-trail"),
        playerHpText: document.getElementById("player-hp-text"),
        playerStaminaFill: document.getElementById("player-stamina-fill"),
        comboBadge: document.getElementById("combo-badge"),
        enemyName: document.getElementById("enemy-name"),
        enemyHpFill: document.getElementById("enemy-hp-fill"),
        enemyHpTrail: document.getElementById("enemy-hp-trail"),
        enemyHpText: document.getElementById("enemy-hp-text"),
        enemyStaggerFill: document.getElementById("enemy-stagger-fill"),
        enemyStatus: document.getElementById("enemy-status"),
        hudPhase: document.getElementById("hud-phase"),
        hudTimer: document.getElementById("hud-timer"),
        hudRound: document.getElementById("hud-round"),
        hudRoundDots: document.getElementById("hud-round-dots"),
        btnSettings: document.getElementById("btn-settings"),
        btnMenuSettings: document.getElementById("btn-menu-settings"),
        btnPauseSettings: document.getElementById("btn-pause-settings"),
        btnCloseSettings: document.getElementById("btn-close-settings"),
        btnResetSettings: document.getElementById("btn-reset-settings"),
        btnTestSfx: document.getElementById("btn-test-sfx"),
        overlaySettings: document.getElementById("overlay-settings"),
        setSfxVol: document.getElementById("set-sfx-vol"),
        setSfxVal: document.getElementById("set-sfx-val"),
        setMusicOn: document.getElementById("set-music-on"),
        setMusicVol: document.getElementById("set-music-vol"),
        setMusicVal: document.getElementById("set-music-val"),
        setTouchDock: document.getElementById("set-touch-dock"),
        settingsSavedNote: document.getElementById("settings-saved-note"),
        schemeBtns: Array.from(document.querySelectorAll(".scheme-btn")),
        rebindBtns: Array.from(document.querySelectorAll(".rebind-btn")),
        btnHelp: document.getElementById("btn-help"),
        btnHowToPlay: document.getElementById("btn-how-to-play"),
        btnCloseInstructions: document.getElementById("btn-close-instructions"),
        btnPause: document.getElementById("btn-pause"),
        btnMute: document.getElementById("btn-mute"),
        btnFullscreen: document.getElementById("btn-fullscreen"),
        overlayTitle: document.getElementById("overlay-title"),
        overlayInstructions: document.getElementById("overlay-instructions"),
        overlayRest: document.getElementById("overlay-rest"),
        overlayPause: document.getElementById("overlay-pause"),
        overlayGameover: document.getElementById("overlay-gameover"),
        diffBtns: Array.from(document.querySelectorAll(".diff-btn")),
        btnPlay: document.getElementById("btn-play"),
        bestScoreValue: document.getElementById("best-score-value"),
        restHeading: document.getElementById("rest-heading"),
        restTimer: document.getElementById("rest-timer"),
        restAccuracy: document.getElementById("rest-accuracy"),
        restPerfects: document.getElementById("rest-perfects"),
        restMaxCombo: document.getElementById("rest-max-combo"),
        btnNextRound: document.getElementById("btn-next-round"),
        btnResume: document.getElementById("btn-resume"),
        btnRestartPause: document.getElementById("btn-restart-pause"),
        btnQuitTitle: document.getElementById("btn-quit-title"),
        pauseSnapshot: document.getElementById("pause-snapshot"),
        resultBadge: document.getElementById("result-badge"),
        resultHeading: document.getElementById("result-heading"),
        resultSubtitle: document.getElementById("result-subtitle"),
        endScore: document.getElementById("end-score"),
        endAccuracy: document.getElementById("end-accuracy"),
        endPerfects: document.getElementById("end-perfects"),
        endCombo: document.getElementById("end-combo"),
        newBestBanner: document.getElementById("new-best-banner"),
        btnNextLevel: document.getElementById("btn-next-level"),
        btnRematch: document.getElementById("btn-rematch"),
        btnEndTitle: document.getElementById("btn-end-title"),
        actionBtns: {
          jab: document.getElementById("act-jab"),
          heavy: document.getElementById("act-heavy"),
          block: document.getElementById("act-block"),
          counter: document.getElementById("act-counter"),
          slip: document.getElementById("act-slip"),
        },
      };
    }

    bindEvents() {
      const handleResize = () => this.renderer.resize();
      window.addEventListener("resize", handleResize);
      window.addEventListener("orientationchange", handleResize);
      if ("ResizeObserver" in window && this.canvas.parentElement) {
        this.resizeObserver = new ResizeObserver(handleResize);
        this.resizeObserver.observe(this.canvas.parentElement);
      }

      this.dom.diffBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          this.audio.playClick(580);
          this.diffKey = btn.dataset.diff;
          this.diff = DIFFICULTIES[this.diffKey];
          this.dom.diffBtns.forEach((b) => b.classList.toggle("active", b === btn));
          this.dom.enemyName.textContent = this.diff.enemyName;
          this.dom.hudTimer.textContent = formatMMSS(this.diff.roundSeconds);
          this.dom.hudRound.textContent = `R1 / ${this.diff.rounds}`;
          // Update the live rival boxer & scoreboard HUD immediately on the title ring!
          this.roundTimeLeft = this.diff.roundSeconds;
          this.restTimeLeft = this.diff.restSeconds;
          this.enemy.applyAppearance({ ...this.diff.enemyColors }, this.diff.enemyScaleX, this.diff.enemyScaleY, this.diff.enemyAnimSpeed);
          this.enemy.reset(this.diff.enemyHp);
          this.updateHUD();
        });
      });

      this.dom.btnPlay.addEventListener("click", () => this.startMatch());
      this.dom.btnSettings.addEventListener("click", () => { this.audio.playClick(680); this.toggleSettings(); });
      this.dom.btnMenuSettings.addEventListener("click", () => { this.audio.playClick(680); this.openSettings(); });
      this.dom.btnPauseSettings.addEventListener("click", () => { this.audio.playClick(680); this.openSettings(); });
      this.dom.btnCloseSettings.addEventListener("click", () => { this.audio.playClick(540); this.closeSettings(); });
      this.dom.btnResetSettings.addEventListener("click", () => this.resetSettings());
      this.dom.btnTestSfx.addEventListener("click", () => {
        this.audio.ensure();
        this.audio.playPunch("heavy");
      });

      this.dom.setSfxVol.addEventListener("input", () => {
        this.settings.sfxVolume = clamp(parseInt(this.dom.setSfxVol.value, 10) || 0, 0, 100);
        this.dom.setSfxVal.textContent = `${this.settings.sfxVolume}%`;
        this.audio.applySettings(this.settings);
        this.persistSettings("Sound volume saved");
      });

      this.dom.setMusicOn.addEventListener("change", () => {
        this.settings.musicEnabled = this.dom.setMusicOn.checked;
        this.audio.ensure();
        this.audio.applySettings(this.settings);
        this.persistSettings(this.settings.musicEnabled ? "Music enabled" : "Music disabled");
      });

      this.dom.setMusicVol.addEventListener("input", () => {
        this.settings.musicVolume = clamp(parseInt(this.dom.setMusicVol.value, 10) || 0, 0, 100);
        this.dom.setMusicVal.textContent = `${this.settings.musicVolume}%`;
        this.audio.applySettings(this.settings);
        this.persistSettings("Music volume saved");
      });

      this.dom.setTouchDock.addEventListener("change", () => {
        this.settings.showTouchDock = this.dom.setTouchDock.checked;
        this.dom.body.classList.toggle("hide-touch-dock", !this.settings.showTouchDock);
        this.persistSettings("Control layout saved");
      });

      this.dom.schemeBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          this.audio.playClick(620);
          this.settings.controlScheme = btn.dataset.scheme;
          if (CONTROL_SCHEMES[this.settings.controlScheme]) {
            this.settings.customKeys = { ...CONTROL_SCHEMES[this.settings.controlScheme] };
          }
          this.cancelRebind();
          this.applyControlScheme();
          this.syncSettingsUI();
          this.persistSettings("Control scheme saved");
        });
      });

      this.dom.rebindBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          const action = btn.dataset.rebind;
          if (this.rebindingAction === action) {
            this.cancelRebind();
            return;
          }
          this.cancelRebind();
          this.rebindingAction = action;
          btn.classList.add("listening");
          btn.textContent = "PRESS KEY...";
        });
      });

      this.dom.btnHelp.addEventListener("click", () => { this.audio.playClick(680); this.toggleInstructions(); });
      this.dom.btnHowToPlay.addEventListener("click", () => { this.audio.playClick(680); this.openInstructions(); });
      this.dom.btnCloseInstructions.addEventListener("click", () => { this.audio.playClick(540); this.closeInstructions(); });
      this.dom.btnNextLevel.addEventListener("click", () => {
        const order = ["beginner", "medium", "advanced"];
        const idx = order.indexOf(this.diffKey);
        if (idx >= 0 && idx < order.length - 1) {
          this.diffKey = order[idx + 1];
          this.diff = DIFFICULTIES[this.diffKey];
          this.dom.diffBtns.forEach((b) => b.classList.toggle("active", b.dataset.diff === this.diffKey));
          this.dom.enemyName.textContent = this.diff.enemyName;
          this.startMatch();
        }
      });
      this.dom.btnRematch.addEventListener("click", () => this.startMatch());
      this.dom.btnRestartPause.addEventListener("click", () => this.startMatch());
      this.dom.btnNextRound.addEventListener("click", () => this.beginRound(this.round + 1));
      this.dom.btnResume.addEventListener("click", () => this.togglePause());
      this.dom.btnPause.addEventListener("click", () => this.togglePause());
      this.dom.btnQuitTitle.addEventListener("click", () => { this.audio.playClick(460); this.returnToTitle(); });
      this.dom.btnEndTitle.addEventListener("click", () => { this.audio.playClick(460); this.returnToTitle(); });

      // Sync initial persisted mute button UI immediately
      this.syncMuteUI();

      this.dom.btnMute.addEventListener("click", () => {
        this.settings.muted = !this.audio.muted;
        this.audio.setMuted(this.settings.muted);
        saveSettings(this.settings);
        this.syncMuteUI();
        if (!this.audio.muted) {
          this.audio.playClick(760);
        }
      });

      this.dom.btnFullscreen.addEventListener("click", () => this.toggleFullscreen());
      document.addEventListener("fullscreenchange", () => {
        this.dom.body.classList.toggle("is-fullscreen", Boolean(document.fullscreenElement));
      });

      // Track held block inputs (keyboard + on-screen Block button) so holding raises a live guard
      this.heldBlockKeys = new Set();
      this.pointerBlockActive = false;

      // On-screen action buttons (pointerdown feels instantaneous; Block supports tap-to-parry & hold-to-guard)
      Object.entries(this.dom.actionBtns).forEach(([action, btn]) => {
        btn.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          if (action === "block" && this.mode === "fight") {
            this.pointerBlockActive = true;
            this.syncGuardState();
          }
          this.pulseButton(btn);
          this.handleAction(action);
        });
        if (action === "block") {
          const releaseBlock = () => {
            if (!this.pointerBlockActive) return;
            this.pointerBlockActive = false;
            this.syncGuardState();
          };
          btn.addEventListener("pointerup", releaseBlock);
          btn.addEventListener("pointercancel", releaseBlock);
          btn.addEventListener("pointerleave", releaseBlock);
        }
      });

      // Keyboard controls
      document.addEventListener("keydown", (e) => {
        if (e.repeat) return;
        const k = e.key.toLowerCase();

        // Capture new custom keybinding when rebinding inside Settings menu
        if (this.settingsOpen && this.rebindingAction) {
          e.preventDefault();
          if (k === "escape") {
            this.cancelRebind();
            return;
          }
          this.settings.customKeys[this.rebindingAction] = e.code === "Space" ? " " : k;
          this.settings.controlScheme = "custom";
          this.cancelRebind();
          this.applyControlScheme();
          this.syncSettingsUI();
          this.persistSettings("Custom key saved");
          this.audio.playClick(700);
          return;
        }

        if (k === "m") {
          this.dom.btnMute.click();
          return;
        }
        if (k === "o") {
          e.preventDefault();
          this.toggleSettings();
          return;
        }
        if (k === "f") {
          this.toggleFullscreen();
          return;
        }
        if (k === "h") {
          e.preventDefault();
          this.toggleInstructions();
          return;
        }
        if (k === "p" || k === "escape") {
          if (this.settingsOpen) {
            e.preventDefault();
            this.closeSettings();
            return;
          }
          if (this.instructionsOpen) {
            e.preventDefault();
            this.closeInstructions();
            return;
          }
          if (this.mode === "fight" || this.mode === "intro" || this.mode === "rest" || this.mode === "pause") {
            e.preventDefault();
            this.togglePause();
          }
          return;
        }
        if (k === "enter" || e.code === "Space") {
          if (this.settingsOpen) return;
          if (this.instructionsOpen) {
            e.preventDefault();
            this.closeInstructions();
            return;
          }
          if (this.mode === "pause") {
            e.preventDefault();
            this.resumeGame();
            return;
          }
          if (this.mode === "title" || this.mode === "gameover") {
            e.preventDefault();
            this.startMatch();
            return;
          }
          if (this.mode === "rest") {
            e.preventDefault();
            this.beginRound(this.round + 1);
            return;
          }
          // During active fight, Space launches Counter Uppercut (if bound to Space)
          if (e.code === "Space" && this.mode === "fight" && (this.activeKeyMap?.[" "] === "counter" || this.settings.controlScheme === "classic")) {
            e.preventDefault();
            this.pulseButton(this.dom.actionBtns.counter);
            this.handleAction("counter");
            return;
          }
        }

        const keyMap = this.activeKeyMap || {
          a: "jab",
          j: "jab",
          arrowleft: "jab",
          d: "heavy",
          k: "heavy",
          arrowright: "heavy",
          s: "block",
          l: "block",
          arrowdown: "block",
          shift: "block",
          w: "slip",
          i: "slip",
          arrowup: "slip",
          e: "counter",
          u: "counter",
        };
        const lookupKey = e.code === "Space" ? " " : k;
        if (keyMap[lookupKey] && this.mode === "fight" && !this.settingsOpen && !this.instructionsOpen) {
          e.preventDefault();
          const action = keyMap[lookupKey];
          if (action === "block") {
            this.heldBlockKeys.add(lookupKey);
            this.syncGuardState();
          }
          this.pulseButton(this.dom.actionBtns[action]);
          this.handleAction(action);
        }
      });

      document.addEventListener("keyup", (e) => {
        const lookupKey = e.code === "Space" ? " " : e.key.toLowerCase();
        if (this.heldBlockKeys.has(lookupKey)) {
          this.heldBlockKeys.delete(lookupKey);
          this.syncGuardState();
        }
      });

      window.addEventListener("blur", () => {
        this.heldBlockKeys.clear();
        this.pointerBlockActive = false;
        this.syncGuardState();
      });

      // Auto-pause active fight when switching browser tabs so player never loses unfairly
      document.addEventListener("visibilitychange", () => {
        if (document.hidden && !this.instructionsOpen && (this.mode === "fight" || this.mode === "intro")) {
          this.pauseGame();
        }
      });
    }

    syncGuardState() {
      const active = this.mode === "fight" && (this.pointerBlockActive || this.heldBlockKeys.size > 0);
      this.player.guardActive = active;
      const blockBtn = this.dom.actionBtns.block;
      if (blockBtn) {
        blockBtn.classList.toggle("is-holding", active);
        const sub = blockBtn.querySelector(".act-sub");
        if (sub) sub.textContent = active ? "GUARDING!" : "Tap / Hold";
      }
    }

    pulseButton(btn) {
      if (!btn) return;
      btn.classList.add("pressed");
      setTimeout(() => btn.classList.remove("pressed"), 110);
    }

    syncMuteUI() {
      const m = this.audio.muted;
      this.dom.btnMute.classList.toggle("is-muted", m);
      this.dom.btnMute.setAttribute("aria-pressed", String(m));
      this.dom.btnMute.setAttribute("aria-label", m ? "Unmute sound" : "Mute sound");
      this.dom.btnMute.title = m ? "Unmute sound (M)" : "Mute sound (M)";
    }

    toggleFullscreen() {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    }

    persistSettings(message = "Settings saved") {
      saveSettings(this.settings);
      if (this.dom.settingsSavedNote) {
        this.dom.settingsSavedNote.textContent = `✓ ${message}`;
      }
    }

    cancelRebind() {
      this.rebindingAction = null;
      this.dom.rebindBtns.forEach((btn) => {
        btn.classList.remove("listening");
        const act = btn.dataset.rebind;
        btn.textContent = formatKeyLabel(this.settings.customKeys[act]);
      });
    }

    applyControlScheme() {
      const s = this.settings;
      if (s.controlScheme === "arrows") {
        this.activeKeyMap = {
          arrowleft: "jab",
          arrowright: "heavy",
          arrowdown: "block",
          arrowup: "slip",
          shift: "counter",
          " ": "counter",
        };
        ACTION_META.jab.keyHint = "←";
        ACTION_META.heavy.keyHint = "→";
        ACTION_META.block.keyHint = "↓";
        ACTION_META.slip.keyHint = "↑";
        ACTION_META.counter.keyHint = "SHIFT/SPACE";
      } else if (s.controlScheme === "custom") {
        const ck = s.customKeys;
        this.activeKeyMap = {};
        Object.entries(ck).forEach(([act, key]) => {
          if (key) this.activeKeyMap[key.toLowerCase()] = act;
        });
        ACTION_META.jab.keyHint = formatKeyLabel(ck.jab);
        ACTION_META.heavy.keyHint = formatKeyLabel(ck.heavy);
        ACTION_META.block.keyHint = formatKeyLabel(ck.block);
        ACTION_META.slip.keyHint = formatKeyLabel(ck.slip);
        ACTION_META.counter.keyHint = formatKeyLabel(ck.counter);
      } else {
        this.activeKeyMap = {
          a: "jab",
          j: "jab",
          arrowleft: "jab",
          d: "heavy",
          k: "heavy",
          arrowright: "heavy",
          s: "block",
          l: "block",
          arrowdown: "block",
          shift: "block",
          w: "slip",
          i: "slip",
          arrowup: "slip",
          e: "counter",
          u: "counter",
          " ": "counter",
        };
        ACTION_META.jab.keyHint = "A/J";
        ACTION_META.heavy.keyHint = "D/K";
        ACTION_META.block.keyHint = "S/L";
        ACTION_META.slip.keyHint = "W/I";
        ACTION_META.counter.keyHint = "SPACE/E";
      }

      // Sync concise single-key badges on the bottom action dock
      const dockKey = (id, text) => {
        const el = document.querySelector(`#${id} .act-key`);
        if (el) el.textContent = text;
      };
      const primaryKey = (hint) => (hint || "").split("/")[0];
      dockKey("act-jab", primaryKey(ACTION_META.jab.keyHint));
      dockKey("act-heavy", primaryKey(ACTION_META.heavy.keyHint));
      dockKey("act-block", primaryKey(ACTION_META.block.keyHint));
      dockKey("act-counter", primaryKey(ACTION_META.counter.keyHint));
      dockKey("act-slip", primaryKey(ACTION_META.slip.keyHint));
    }

    syncSettingsUI() {
      const s = this.settings;
      this.dom.setSfxVol.value = String(s.sfxVolume);
      this.dom.setSfxVal.textContent = `${s.sfxVolume}%`;
      this.dom.setMusicOn.checked = Boolean(s.musicEnabled);
      this.dom.setMusicVol.value = String(s.musicVolume);
      this.dom.setMusicVal.textContent = `${s.musicVolume}%`;
      this.dom.setTouchDock.checked = Boolean(s.showTouchDock);
      this.dom.body.classList.toggle("hide-touch-dock", !s.showTouchDock);

      this.dom.schemeBtns.forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.scheme === s.controlScheme);
      });
      this.dom.rebindBtns.forEach((btn) => {
        if (!btn.classList.contains("listening")) {
          btn.textContent = formatKeyLabel(s.customKeys[btn.dataset.rebind]);
        }
      });
      this.syncMuteUI();
    }

    resetSettings() {
      this.settings = { ...DEFAULT_SETTINGS, customKeys: { ...CONTROL_SCHEMES.classic } };
      this.cancelRebind();
      this.audio.applySettings(this.settings);
      this.applyControlScheme();
      this.syncSettingsUI();
      this.persistSettings("Defaults restored");
      this.audio.playClick(640);
    }

    openSettings() {
      if (this.settingsOpen) return;
      if (this.instructionsOpen) this.instructionsOpen = false;
      this.settingsOpen = true;
      this.settingsReturnMode = this.mode;
      if (this.mode === "fight" || this.mode === "intro") {
        this.heldBlockKeys?.clear();
        this.pointerBlockActive = false;
        this.syncGuardState();
        this.pauseReturnMode = this.mode;
        this.mode = "pause";
        this.updateHUD();
      }
      this.syncSettingsUI();
      this.showOverlay("settings");
    }

    closeSettings() {
      if (!this.settingsOpen) return;
      this.cancelRebind();
      this.settingsOpen = false;
      const prev = this.settingsReturnMode;
      if (prev === "fight" || prev === "intro") {
        this.mode = prev;
        this.lastFrameTime = performance.now();
        this.showOverlay("none");
        this.updateHUD();
      } else if (prev === "title" || prev === "rest" || prev === "pause" || prev === "gameover") {
        this.showOverlay(prev);
        this.updateHUD();
      } else {
        this.showOverlay("none");
      }
    }

    toggleSettings() {
      if (this.settingsOpen) {
        this.closeSettings();
      } else {
        this.openSettings();
      }
    }

    openInstructions() {
      if (this.instructionsOpen) return;
      if (this.settingsOpen) this.closeSettings();
      this.instructionsOpen = true;
      this.instructionsReturnMode = this.mode;
      if (this.mode === "fight" || this.mode === "intro") {
        this.heldBlockKeys?.clear();
        this.pointerBlockActive = false;
        this.syncGuardState();
        this.pauseReturnMode = this.mode;
        this.mode = "pause";
        this.updateHUD();
      }
      this.showOverlay("instructions");
    }

    closeInstructions() {
      if (!this.instructionsOpen) return;
      this.instructionsOpen = false;
      const prev = this.instructionsReturnMode;
      if (prev === "fight" || prev === "intro") {
        this.mode = prev;
        this.lastFrameTime = performance.now();
        this.showOverlay("none");
        this.updateHUD();
      } else if (prev === "title" || prev === "rest" || prev === "pause" || prev === "gameover") {
        this.showOverlay(prev);
        this.updateHUD();
      } else {
        this.showOverlay("none");
      }
    }

    toggleInstructions() {
      if (this.instructionsOpen) {
        this.closeInstructions();
      } else {
        this.openInstructions();
      }
    }

    showOverlay(name) {
      this.dom.overlayTitle.classList.toggle("overlay-visible", name === "title");
      this.dom.overlaySettings.classList.toggle("overlay-visible", name === "settings");
      this.dom.overlayInstructions.classList.toggle("overlay-visible", name === "instructions");
      this.dom.overlayRest.classList.toggle("overlay-visible", name === "rest");
      this.dom.overlayPause.classList.toggle("overlay-visible", name === "pause");
      this.dom.overlayGameover.classList.toggle("overlay-visible", name === "gameover");
      this.dom.body.dataset.state = name;
    }

    clearGameoverTimeout() {
      if (this.gameoverTimeout !== null) {
        clearTimeout(this.gameoverTimeout);
        this.gameoverTimeout = null;
      }
    }

    startMatch() {
      this.clearGameoverTimeout();
      this.audio.ensure();
      this.diff = DIFFICULTIES[this.diffKey];
      this.vfx.reset();
      this.player.reset(100);
      this.enemy.applyAppearance({ ...this.diff.enemyColors }, this.diff.enemyScaleX, this.diff.enemyScaleY, this.diff.enemyAnimSpeed);
      this.enemy.reset(this.diff.enemyHp);

      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.hitsLanded = 0;
      this.perfects = 0;
      this.totalCues = 0;
      this.forceCounterNext = false;
      this.hitstopTimer = 0;

      this.dom.enemyName.textContent = this.diff.enemyName;
      this.beginRound(1);
    }

    beginRound(roundNum) {
      this.round = roundNum;
      this.roundTimeLeft = this.diff.roundSeconds;
      this.warningPlayed = false;
      this.lastBeepSec = null;
      this.activeCue = null;
      this.nextCueTimer = 0.72;
      this.enemyAttackTimer = rand(this.diff.attackIntervalMin * 0.75, this.diff.attackIntervalMax * 0.9);
      this.lastEnemyAttackKey = null;
      this.enemyAttacksInRow = 0;
      this.forceCounterNext = false;
      this.introTimer = 1.15;
      this.mode = "intro";

      // Reset fighters to their corner starting spots each round
      this.player.baseX = RING_BOUNDS.playerStartX;
      this.player.baseY = RING_BOUNDS.floorY;
      this.enemy.baseX = RING_BOUNDS.enemyStartX;
      this.enemy.baseY = RING_BOUNDS.floorY;
      this.enforceRingBounds();

      // Small corner recovery between rounds
      if (roundNum > 1) {
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + 16);
        this.player.stamina = 100;
        this.enemy.stagger = 0;
        this.enemy.pose = "idle";
        this.enemy.poseTimer = 0;
        this.player.pose = "idle";
        this.player.poseTimer = 0;
      }

      this.showOverlay("none");
      this.vfx.spawnPopup(VIRTUAL_W * 0.5, 230, `ROUND ${roundNum}`, "#fde047", 1.35);
      this.audio.playBell(1);
      this.updateHUD();
    }

    pauseGame() {
      if (this.mode !== "fight" && this.mode !== "intro" && this.mode !== "rest") return;
      this.pauseReturnMode = this.mode;
      this.mode = "pause";
      this.heldBlockKeys?.clear();
      this.pointerBlockActive = false;
      this.syncGuardState();
      if (this.dom.pauseSnapshot) {
        const timerStr = formatMMSS(this.pauseReturnMode === "rest" ? this.restTimeLeft : this.roundTimeLeft);
        this.dom.pauseSnapshot.textContent = `${this.diff.label.toUpperCase()}  ·  Round ${this.round} / ${this.diff.rounds}  ·  ${timerStr}  ·  Score ${this.score}`;
      }
      this.audio.playPause(true);
      this.showOverlay("pause");
      this.updateHUD();
    }

    resumeGame() {
      if (this.mode !== "pause") return;
      const target = this.pauseReturnMode || "fight";
      this.mode = target;
      this.lastFrameTime = performance.now();
      this.audio.playPause(false);
      this.showOverlay(target === "rest" ? "rest" : "none");
      this.updateHUD();
    }

    togglePause() {
      if (this.instructionsOpen) {
        this.closeInstructions();
        return;
      }
      if (this.mode === "pause") {
        this.resumeGame();
      } else if (this.mode === "fight" || this.mode === "intro" || this.mode === "rest") {
        this.pauseGame();
      }
    }

    returnToTitle() {
      this.clearGameoverTimeout();
      this.mode = "title";
      this.round = 1;
      this.roundTimeLeft = this.diff.roundSeconds;
      this.restTimeLeft = this.diff.restSeconds;
      this.warningPlayed = false;
      this.lastBeepSec = null;
      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.hitsLanded = 0;
      this.perfects = 0;
      this.totalCues = 0;
      this.forceCounterNext = false;
      this.hitstopTimer = 0;
      this.activeCue = null;
      this.pauseReturnMode = "fight";
      this.heldBlockKeys?.clear();
      this.pointerBlockActive = false;
      this.syncGuardState();
      this.vfx.reset();
      this.player.reset(100);
      this.enemy.applyAppearance({ ...this.diff.enemyColors }, this.diff.enemyScaleX, this.diff.enemyScaleY, this.diff.enemyAnimSpeed);
      this.enemy.reset(this.diff.enemyHp);
      this.updateCueHighlights();
      this.updateHUD();
      this.showOverlay("title");
    }

    /**
     * Select an opponent attack tailored to each difficulty:
     * - Beginner: favors readable straight jabs with occasional hooks
     * - Medium: balanced, varied rotation of all 3 attacks (no back-to-back repeats)
     * - Advanced: unpredictable mix including aggressive hooks & uppercuts
     */
    pickEnemyAttack() {
      let chosenKey;
      if (this.diffKey === "beginner") {
        const r = Math.random();
        chosenKey = r < 0.65 ? "straight_jab" : r < 0.9 ? "power_hook" : "sky_uppercut";
      } else if (this.diffKey === "advanced") {
        // Fully unpredictable: can even repeat or chain high-threat attacks
        const r = Math.random();
        chosenKey = r < 0.34 ? "straight_jab" : r < 0.67 ? "power_hook" : "sky_uppercut";
      } else {
        // Medium: varied attacks without repeating the same move consecutively
        const candidates = ENEMY_ATTACK_KEYS.filter((k) => k !== this.lastEnemyAttackKey);
        chosenKey = candidates[Math.floor(Math.random() * candidates.length)];
      }
      this.lastEnemyAttackKey = chosenKey;
      return ENEMY_ATTACKS[chosenKey];
    }

    /**
     * Returns 0.0 -> 1.0 progressive pacing factor across a Beginner match so
     * Round 1 starts slow & welcoming, then gently ramps up to keep fights exciting.
     */
    getBeginnerPaceFactor() {
      if (this.diffKey !== "beginner") return 0;
      const totalRounds = Math.max(1, this.diff.rounds);
      const roundProg = clamp(1 - this.roundTimeLeft / Math.max(1, this.diff.roundSeconds), 0, 1);
      return clamp((this.round - 1 + roundProg) / totalRounds, 0, 1);
    }

    /** Spawn either a player offense opening, a counter uppercut, or a telegraphed rival attack. */
    spawnCue(forceEnemyAttack = false) {
      let type;
      let enemyAttack = null;
      const pace = this.getBeginnerPaceFactor();
      const durScale = this.diffKey === "beginner" ? 1 - pace * 0.22 : 1;
      const intervalScale = this.diffKey === "beginner" ? 1 - pace * 0.2 : 1;

      if (this.forceCounterNext) {
        type = "counter";
        this.forceCounterNext = false;
        this.enemyAttacksInRow = 0;
      } else if (forceEnemyAttack && this.enemy.pose !== "stagger") {
        enemyAttack = this.pickEnemyAttack();
        type = enemyAttack.defense;
        this.enemyAttacksInRow += 1;
        // On Advanced (comboChainDelay set), schedule a rapid chained follow-up attack!
        if (this.enemyAttacksInRow < this.diff.maxConsecutiveAttacks && this.diff.comboChainDelay !== null) {
          this.enemyAttackTimer = this.diff.comboChainDelay;
          this.vfx.spawnPopup(this.enemy.baseX - 20, this.enemy.baseY - 340, "COMBO!", "#fb7185", 1.05);
        } else {
          this.enemyAttackTimer = rand(this.diff.attackIntervalMin, this.diff.attackIntervalMax) * intervalScale;
        }
      } else {
        type = Math.random() < 0.58 ? "jab" : "heavy";
        this.enemyAttacksInRow = 0;
      }

      const baseDur = rand(this.diff.cueDurationMin, this.diff.cueDurationMax) * durScale;
      const dur = enemyAttack
        ? baseDur * enemyAttack.durationScale
        : type === "counter"
          ? Math.max(0.75, this.diff.cueDurationMin * durScale)
          : baseDur;

      this.activeCue = {
        type,
        enemyAttack,
        elapsed: 0,
        duration: dur,
        progress: 0,
        resolved: false,
      };
      this.totalCues += 1;

      if (enemyAttack) {
        this.enemy.setPose(enemyAttack.windupPose, dur + 0.14);
        this.audio.playWhoosh(enemyAttack.whooshPitch);
        this.audio.playWarning(enemyAttack.key === "straight_jab" ? 1.15 : enemyAttack.key === "power_hook" ? 0.95 : 0.8);
      } else {
        this.audio.playWhoosh(1.25);
      }
      this.updateCueHighlights();
    }

    updateCueHighlights() {
      const cueType = this.activeCue ? this.activeCue.type : null;
      Object.entries(this.dom.actionBtns).forEach(([act, btn]) => {
        btn.classList.toggle("cue-active", this.mode === "fight" && act === cueType);
      });
    }

    handleAction(action) {
      this.audio.ensure();
      if (this.mode !== "fight") return;

      // Always play responsive fighter pose even if mistimed
      const cue = this.activeCue;
      if (!cue) {
        if (this.player.stamina >= 8) {
          this.player.stamina = Math.max(0, this.player.stamina - 6);
          const pose = action === "counter" ? "uppercut" : action;
          this.player.setPose(pose, pose === "uppercut" ? 0.34 : 0.22);
          if (action === "block") {
            this.audio.playGuardUp();
          } else if (action === "slip") {
            this.audio.playSlip();
          } else {
            this.audio.playWhoosh(action === "heavy" || action === "counter" ? 0.82 : 1.18);
          }
        }
        return;
      }

      const expectedBtn = cue.type === "counter" ? "heavy" : cue.type;
      const isCounterInput = cue.type === "counter" && (action === "counter" || action === "heavy");
      const delta = Math.abs(cue.elapsed - cue.duration);

      if (!isCounterInput && action !== expectedBtn) {
        this.player.setPose(action === "counter" ? "uppercut" : action, 0.22);
        this.resolveMiss(cue, "WRONG!");
        return;
      }

      if (delta <= this.diff.perfectWindow) {
        this.resolveHit(cue, "perfect");
      } else if (delta <= this.diff.goodWindow) {
        this.resolveHit(cue, "good");
      } else {
        this.player.setPose(action === "counter" ? "uppercut" : action, 0.22);
        this.resolveMiss(cue, cue.elapsed < cue.duration ? "EARLY!" : "LATE!");
      }
    }

    resolveHit(cue, grade) {
      const isPerfect = grade === "perfect";
      const isDefense = cue.type === "block" || cue.type === "slip";

      this.combo += 1;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      this.hitsLanded += 1;
      if (isPerfect) this.perfects += 1;

      const mult = 1 + Math.min(this.combo, 12) * 0.1;

      const defensePos = getCueAnchor(cue.type, this.player, this.enemy);
      if (isDefense) {
        const strikePose = cue.enemyAttack ? cue.enemyAttack.strikePose : "jab";
        this.player.setPose(cue.type, 0.32);
        if (cue.type === "block") this.player.triggerBlockImpact(isPerfect ? 1.2 : 0.8);
        this.enemy.setPose(strikePose, strikePose === "uppercut" ? 0.38 : 0.3);

        if (isPerfect) {
          this.audio.playParry();
          this.audio.playStagger();
          this.player.stamina = Math.min(100, this.player.stamina + 18);
          this.enemy.stagger = Math.min(100, this.enemy.stagger + 55);
          this.enemy.setPose("stagger", 1.45);
          this.forceCounterNext = true; // Guarantee golden counter uppercut!
          this.score += Math.round(180 * mult);
          this.vfx.spawnBlockFX(defensePos.x + 16, defensePos.y, true);
          this.vfx.addFlash("#fde047", 0.16);
          this.vfx.addShake(11);
          this.hitstopTimer = 0.05;
          this.vfx.spawnPopup(defensePos.x + 25, defensePos.y - 60, cue.type === "slip" ? "PERFECT SLIP!" : "PARRY!", "#fde047", 1.15);
          this.renderer.exciteCrowd(0.75);
        } else {
          if (cue.type === "slip") {
            this.audio.playSlip();
          } else {
            this.audio.playBlockThud();
          }
          this.enemy.stagger = Math.min(100, this.enemy.stagger + 22);
          this.score += Math.round(90 * mult);
          this.vfx.spawnBlockFX(defensePos.x + 12, defensePos.y, false);
          this.vfx.spawnPopup(defensePos.x + 20, defensePos.y - 55, cue.type === "slip" ? "SLIP!" : "BLOCKED", "#38bdf8", 0.92);
        }
      } else {
        // Offensive strike: jab / heavy / counter uppercut
        const isCounter = cue.type === "counter";
        const baseDmg = isCounter ? 36 : cue.type === "heavy" ? 24 : 15;
        const damage = Math.round(baseDmg * (isPerfect ? 1.38 : 1.0));
        const pose = isCounter ? "uppercut" : cue.type;

        this.player.setPose(pose, isCounter ? 0.38 : 0.28);
        this.player.stamina = Math.min(100, this.player.stamina + (isPerfect ? 10 : 4));
        this.enemy.takeDamage(damage);
        this.enemy.stagger = isCounter ? 0 : Math.min(100, this.enemy.stagger + (cue.type === "heavy" ? 24 : 14));

        this.score += Math.round((isCounter ? 280 : cue.type === "heavy" ? 160 : 110) * (isPerfect ? 1.45 : 1) * mult);

        const impactAnchor = getCueAnchor(cue.type, this.player, this.enemy);
        const impactX = impactAnchor.x + 10;
        const impactY = isCounter ? this.enemy.baseY - 290 : this.enemy.baseY - 265;
        const punchTier = isCounter || (isPerfect && cue.type === "heavy") ? "crit" : cue.type === "heavy" ? "heavy" : "light";
        if (isCounter) {
          this.audio.playCounter();
          this.vfx.spawnCounterFX(impactX, impactY);
        } else {
          this.audio.playPunch(punchTier);
          this.vfx.spawnPunchFX(impactX, impactY, punchTier, 1);
        }
        if (this.combo === 3 || this.combo === 5 || this.combo === 8 || this.combo === 12) {
          this.audio.playComboMilestone();
        }
        this.vfx.addShake(isCounter ? 20 : isPerfect ? 14 : 7);
        this.vfx.addZoom(isCounter ? 0.055 : isPerfect ? 0.03 : 0.012);
        this.vfx.addRopeBounce(isCounter ? 14 : 7);
        this.vfx.addFlash(isPerfect ? "#fde047" : "#ffffff", isCounter ? 0.28 : isPerfect ? 0.14 : 0.07);
        this.hitstopTimer = isCounter ? 0.075 : isPerfect ? 0.045 : 0.02;
        this.renderer.exciteCrowd(isCounter ? 1.0 : isPerfect ? 0.55 : 0.25);

        const word = isCounter ? "BOOM!" : isPerfect ? "PERFECT!" : "GOOD!";
        this.vfx.spawnPopup(impactX - 10, impactY - 68, word, isPerfect || isCounter ? "#fde047" : "#4ade80", isCounter ? 1.32 : isPerfect ? 1.12 : 0.94);
        this.vfx.spawnPopup(impactX + 55, impactY - 10, `-${damage}`, "#ffffff", 0.72);
      }

      this.activeCue = null;
      const chainFollowUp =
        !this.forceCounterNext &&
        this.enemy.pose !== "stagger" &&
        this.enemyAttacksInRow > 0 &&
        this.enemyAttacksInRow < this.diff.maxConsecutiveAttacks &&
        this.diff.comboChainDelay !== null;
      this.nextCueTimer = this.forceCounterNext
        ? 0.25
        : chainFollowUp
          ? this.diff.comboChainDelay
          : rand(this.diff.cueGapMin, this.diff.cueGapMax);
      this.updateCueHighlights();
      this.updateHUD();

      if (this.enemy.hp <= 0) {
        this.endMatch(true, "ko");
      }
    }

    resolveMiss(cue, label = "MISS!") {
      const isDefense = cue.type === "block" || cue.type === "slip";
      this.combo = 0;

      if (isDefense) {
        // Enemy lands their specific attack (holding block mitigates 50% damage on blockable jabs!)
        const hitX = this.player.baseX + 45;
        const hitY = this.player.baseY - 265;
        const strikePose = cue.enemyAttack ? cue.enemyAttack.strikePose : "heavy";
        const baseDmg = Math.round(this.diff.enemyDamage * (cue.enemyAttack ? cue.enemyAttack.damageScale : 1));
        const guardedHit = cue.type === "block" && this.player.isBlocking();
        const incomingDmg = guardedHit ? Math.max(1, Math.round(baseDmg * 0.5)) : baseDmg;
        this.enemy.setPose(strikePose, strikePose === "uppercut" ? 0.38 : 0.3);
        if (guardedHit) {
          this.player.hp = Math.max(0, this.player.hp - incomingDmg);
          this.player.hitFlash = 0.08;
          this.player.triggerBlockImpact(1.0);
          this.audio.playBlockThud();
          this.vfx.spawnBlockFX(hitX - 4, hitY, false);
          this.vfx.addShake(7);
          this.vfx.spawnPopup(hitX, hitY - 70, `GUARDED -${incomingDmg}`, "#7dd3fc", 0.96);
          if (this.player.hp <= 0) this.player.setPose("ko", 99);
        } else {
          this.player.takeDamage(incomingDmg);
          this.audio.playPunch(strikePose === "uppercut" || strikePose === "hook" ? "crit" : "heavy");
          this.vfx.spawnPunchFX(hitX, hitY, strikePose === "uppercut" || strikePose === "hook" ? "crit" : "heavy", -1);
          this.vfx.addFlash("#f43f5e", 0.26);
          this.vfx.addShake(strikePose === "uppercut" ? 19 : 15);
          this.vfx.addRopeBounce(strikePose === "uppercut" ? 12 : 9);
          this.vfx.spawnPopup(hitX, hitY - 70, `-${incomingDmg}`, "#fb7185", 1.12);
        }
        this.renderer.exciteCrowd(0.45);
      } else {
        this.audio.playMiss();
        this.player.stamina = Math.max(0, this.player.stamina - 8);
        this.vfx.spawnPopup(this.enemy.baseX - 80, this.enemy.baseY - 330, label, "#fb7185", 0.9);
      }

      this.activeCue = null;
      const chainMissFollowUp =
        this.enemy.pose !== "stagger" &&
        this.enemyAttacksInRow > 0 &&
        this.enemyAttacksInRow < this.diff.maxConsecutiveAttacks &&
        this.diff.comboChainDelay !== null;
      this.nextCueTimer = chainMissFollowUp
        ? this.diff.comboChainDelay
        : rand(this.diff.cueGapMin, this.diff.cueGapMax);
      this.updateCueHighlights();
      this.updateHUD();

      if (this.player.hp <= 0) {
        this.endMatch(false, "ko");
      }
    }

    endRound() {
      this.activeCue = null;
      this.updateCueHighlights();
      this.audio.playBell(3);

      if (this.round >= this.diff.rounds) {
        const playerPct = this.player.hp / this.player.maxHp;
        const enemyPct = this.enemy.hp / this.enemy.maxHp;
        this.endMatch(playerPct >= enemyPct, "decision");
        return;
      }

      this.mode = "rest";
      this.restTimeLeft = this.diff.restSeconds;
      this.dom.restHeading.textContent = `ROUND ${this.round} COMPLETE`;
      this.dom.restAccuracy.textContent = `${this.getAccuracy()}%`;
      this.dom.restPerfects.textContent = String(this.perfects);
      this.dom.restMaxCombo.textContent = String(this.maxCombo);
      this.showOverlay("rest");
      this.updateHUD();
    }

    endMatch(playerWon, reason) {
      this.mode = "gameover";
      this.activeCue = null;
      this.updateCueHighlights();

      if (playerWon) {
        this.player.setPose("victory", 99);
        if (reason === "ko") {
          this.enemy.setPose("ko", 99);
          this.audio.playKO();
          this.vfx.spawnConfetti(90);
        } else {
          this.audio.playBell(3);
          this.audio.playCrowdCheer();
          this.vfx.spawnConfetti(60);
        }
        this.score += 500 + Math.round(this.player.hp * 6);
        this.renderer.exciteCrowd(1.5);
      } else {
        this.enemy.setPose("victory", 99);
        if (reason === "ko") {
          this.player.setPose("ko", 99);
          this.audio.playKO();
        } else {
          this.audio.playBell(3);
        }
      }

      const isNewBest = this.score > this.bestScore;
      if (isNewBest) {
        this.bestScore = this.score;
        saveBestScore(this.bestScore);
        this.updateBestScoreUI();
      }

      this.dom.resultBadge.textContent = reason === "ko" ? (playerWon ? "KNOCKOUT!" : "K.O.") : "DECISION";
      this.dom.resultBadge.className = `modal-badge ${playerWon ? "badge-win" : "badge-loss"}`;
      this.dom.resultHeading.textContent = playerWon ? "VICTORY!" : "DEFEATED";
      this.dom.resultSubtitle.textContent = playerWon
        ? reason === "ko"
          ? `You dropped ${this.diff.enemyName} in Round ${this.round}!`
          : `Judges scored the bout in your favor!`
        : reason === "ko"
          ? `${this.diff.enemyName} caught you in Round ${this.round}.`
          : `${this.diff.enemyName} edged out the judges' cards.`;

      this.dom.endScore.textContent = String(this.score);
      this.dom.endAccuracy.textContent = `${this.getAccuracy()}%`;
      this.dom.endPerfects.textContent = String(this.perfects);
      this.dom.endCombo.textContent = String(this.maxCombo);
      this.dom.newBestBanner.hidden = !isNewBest;

      // Show Next Level ONLY after winning (and when a higher level exists)
      const hasNextLevel = this.diffKey !== "advanced";
      this.dom.btnNextLevel.hidden = !(playerWon && hasNextLevel);
      const resultCard = this.dom.overlayGameover.querySelector(".result-card");
      if (resultCard) {
        resultCard.classList.toggle("is-win", playerWon);
        resultCard.classList.toggle("is-loss", !playerWon);
      }

      this.clearGameoverTimeout();
      this.gameoverTimeout = setTimeout(() => {
        this.gameoverTimeout = null;
        if (this.mode === "gameover") {
          this.showOverlay("gameover");
        }
      }, reason === "ko" ? 1150 : 500);

      this.updateHUD();
    }

    getAccuracy() {
      if (this.totalCues === 0) return 0;
      return Math.round((this.hitsLanded / this.totalCues) * 100);
    }

    updateBestScoreUI() {
      this.dom.bestScoreValue.textContent = String(this.bestScore);
    }

    updateHUD() {
      const pPct = clamp((this.player.hp / this.player.maxHp) * 100, 0, 100);
      const ePct = clamp((this.enemy.hp / this.enemy.maxHp) * 100, 0, 100);

      this.dom.playerHpFill.style.width = `${pPct}%`;
      this.dom.playerHpTrail.style.width = `${pPct}%`;
      this.dom.playerHpText.textContent = String(Math.ceil(this.player.hp));
      this.dom.playerHpFill.parentElement.setAttribute("aria-valuenow", String(Math.round(pPct)));
      this.dom.playerHpFill.classList.toggle("hp-low", pPct > 0 && pPct <= 25);

      this.dom.enemyHpFill.style.width = `${ePct}%`;
      this.dom.enemyHpTrail.style.width = `${ePct}%`;
      this.dom.enemyHpText.textContent = String(Math.ceil(this.enemy.hp));
      this.dom.enemyHpFill.parentElement.setAttribute("aria-valuenow", String(Math.round(ePct)));
      this.dom.enemyHpFill.classList.toggle("hp-low", ePct > 0 && ePct <= 25);

      this.dom.playerStaminaFill.style.width = `${clamp(this.player.stamina, 0, 100)}%`;
      this.dom.enemyStaggerFill.style.width = `${clamp(this.enemy.stagger, 0, 100)}%`;
      this.dom.enemyStatus.textContent = this.enemy.pose === "stagger" ? "STAGGERED!" : this.enemy.pose === "ko" ? "DOWN!" : "GUARD UP";
      this.dom.enemyStatus.classList.toggle("staggered", this.enemy.pose === "stagger");

      this.dom.playerScore.textContent = String(this.score);
      const comboMult = (1 + Math.min(this.combo, 12) * 0.1).toFixed(1);
      this.dom.comboBadge.textContent = this.combo >= 3 ? `${this.combo} HIT  ×${comboMult}` : `${this.combo} HIT`;
      this.dom.comboBadge.classList.toggle("hot", this.combo >= 3);

      this.dom.hudRound.textContent = `R${this.round} / ${this.diff.rounds}`;
      if (this.dom.btnPause) {
        const canPause = this.mode === "fight" || this.mode === "intro" || this.mode === "rest" || this.mode === "pause";
        const isPaused = this.mode === "pause";
        this.dom.btnPause.disabled = !canPause;
        this.dom.btnPause.classList.toggle("is-paused", isPaused);
        this.dom.btnPause.setAttribute("aria-pressed", String(isPaused));
        this.dom.btnPause.setAttribute("aria-label", isPaused ? "Resume game" : "Pause game");
        this.dom.btnPause.title = isPaused ? "Resume (P / Esc / Space)" : "Pause (P / Esc)";
      }
      if (this.dom.hudRoundDots) {
        let dotsHtml = "";
        for (let i = 1; i <= this.diff.rounds; i++) {
          const cls = i < this.round || (this.mode === "gameover" && this.player.hp > 0)
            ? "r-dot done"
            : i === this.round
              ? "r-dot now"
              : "r-dot";
          dotsHtml += `<span class="${cls}"></span>`;
        }
        if (this.dom.hudRoundDots.dataset.sig !== `${this.round}-${this.diff.rounds}-${this.mode}`) {
          this.dom.hudRoundDots.dataset.sig = `${this.round}-${this.diff.rounds}-${this.mode}`;
          this.dom.hudRoundDots.innerHTML = dotsHtml;
        }
      }
      this.dom.hudTimer.textContent = formatMMSS(this.mode === "rest" ? this.restTimeLeft : this.roundTimeLeft);

      if (this.mode === "rest") {
        this.dom.body.dataset.phase = "rest";
        this.dom.hudPhase.textContent = "REST";
        this.dom.restTimer.textContent = formatMMSS(this.restTimeLeft).replace(/^0/, "");
      } else if (this.mode === "intro") {
        this.dom.body.dataset.phase = "prep";
        this.dom.hudPhase.textContent = "BOX!";
      } else if (this.mode === "fight") {
        if (this.roundTimeLeft <= 10) {
          this.dom.body.dataset.phase = "warning";
          this.dom.hudPhase.textContent = "FINAL 10S";
        } else {
          this.dom.body.dataset.phase = "work";
          this.dom.hudPhase.textContent = "FIGHT";
        }
      } else if (this.mode === "pause") {
        this.dom.body.dataset.phase = "idle";
        this.dom.hudPhase.textContent = "PAUSED";
      } else if (this.mode === "gameover") {
        this.dom.body.dataset.phase = "idle";
        this.dom.hudPhase.textContent = "FINISH";
      } else {
        this.dom.body.dataset.phase = "idle";
        this.dom.hudPhase.textContent = "READY";
      }
    }

    loop(now) {
      const rawDt = (now - this.lastFrameTime) / 1000;
      this.lastFrameTime = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

      if (this.mode !== "pause") {
        if (this.hitstopTimer > 0) {
          this.hitstopTimer -= dt;
        } else {
          this.step(dt);
        }
      }

      this.renderer.render(this.mode === "pause" ? 0 : dt, this);
      this.rafId = requestAnimationFrame((n) => this.loop(n));
    }

    /**
     * Enforce perspective ring boundaries, minimum boxer separation, and facing direction.
     */
    enforceRingBounds() {
      this.player.clampInsideRing();
      this.enemy.clampInsideRing();

      // Prevent boxers from overlapping or passing through each other
      const gap = this.enemy.baseX - this.player.baseX;
      if (gap < RING_BOUNDS.minFighterGap) {
        const push = (RING_BOUNDS.minFighterGap - gap) * 0.5;
        this.player.baseX -= push;
        this.enemy.baseX += push;
        this.player.clampInsideRing();
        this.enemy.clampInsideRing();

        // If one boxer is pinned against the ropes, push the other out to preserve gap
        const finalGap = this.enemy.baseX - this.player.baseX;
        if (finalGap < RING_BOUNDS.minFighterGap) {
          const deficit = RING_BOUNDS.minFighterGap - finalGap;
          if (this.player.hitRopes && !this.enemy.hitRopes) {
            this.enemy.baseX += deficit;
            this.enemy.clampInsideRing();
          } else if (this.enemy.hitRopes && !this.player.hitRopes) {
            this.player.baseX -= deficit;
            this.player.clampInsideRing();
          }
        }
      }

      // Gentle rope rebound feel if pushed hard against the corner ropes
      if (this.player.hitRopes || this.enemy.hitRopes) {
        this.vfx.addRopeBounce(3.5);
      }

      // Keep both boxers facing each other cleanly
      this.player.side = this.player.baseX <= this.enemy.baseX ? 1 : -1;
      this.enemy.side = -this.player.side;
    }

    /**
     * Future-phase hook: continuous player footwork / positioning inside RING_BOUNDS.
     * Example: this.player.move(inputDir, dt, this.enemy);
     */
    updatePlayerMovement(_dt) {
      // Ready for Phase 2 footwork while boundaries stay enforced every frame
    }

    /**
     * Opponent AI state machine with controlled attack intervals & varied attack patterns.
     */
    updateOpponentAI(dt) {
      // Controlled interval countdown pauses while staggered so counters always feel fair
      if (this.enemy.pose !== "stagger") {
        this.enemyAttackTimer = Math.max(0, this.enemyAttackTimer - dt);
      }

      if (this.activeCue) {
        this.activeCue.elapsed += dt;
        this.activeCue.progress = this.activeCue.elapsed / this.activeCue.duration;
        if (this.activeCue.elapsed > this.activeCue.duration + this.diff.goodWindow) {
          this.resolveMiss(this.activeCue, "TOO SLOW!");
        }
      } else {
        this.nextCueTimer -= dt;
        if (this.nextCueTimer <= 0) {
          const canEnemyAttack =
            !this.forceCounterNext &&
            this.enemy.pose !== "stagger" &&
            this.enemyAttackTimer <= 0 &&
            this.enemyAttacksInRow < this.diff.maxConsecutiveAttacks;
          this.spawnCue(canEnemyAttack);
        }
      }
    }

    step(dt) {
      this.player.update(dt, this.mode === "fight");
      this.enemy.update(dt, this.mode === "fight");
      this.vfx.update(dt);

      if (this.mode === "intro") {
        this.introTimer -= dt;
        if (this.introTimer <= 0) {
          this.mode = "fight";
          this.vfx.spawnPopup(VIRTUAL_W * 0.5, 230, "FIGHT!", "#4ade80", 1.45);
          this.updateHUD();
        }
        return;
      }

      if (this.mode === "rest") {
        this.restTimeLeft -= dt;
        const sec = Math.ceil(this.restTimeLeft);
        if (sec <= 3 && sec >= 1 && this.lastBeepSec !== sec) {
          this.lastBeepSec = sec;
          this.audio.playBeep(false);
        }
        if (this.restTimeLeft <= 0) {
          this.beginRound(this.round + 1);
          return;
        }
        this.updateHUD();
        return;
      }

      if (this.mode !== "fight") return;

      // Round clock
      this.roundTimeLeft = Math.max(0, this.roundTimeLeft - dt);
      if (this.roundTimeLeft <= 10 && !this.warningPlayed && this.diff.roundSeconds > 12) {
        this.warningPlayed = true;
        this.audio.playClapper();
        this.vfx.spawnPopup(VIRTUAL_W * 0.5, 195, "10 SECONDS!", "#f59e0b", 1.15);
      }

      if (this.roundTimeLeft <= 0) {
        this.endRound();
        return;
      }

      // Modular phase hooks for movement, ring boundaries, and opponent AI
      this.updatePlayerMovement(dt);
      this.enforceRingBounds();
      this.updateOpponentAI(dt);

      this.updateHUD();
    }
  }

  // Boot game immediately
  new BoxingGame();
})();
