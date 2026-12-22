(() => {
  "use strict";

  // =========================================================================
  // 1. GAME CONFIGURATION & CONSTANTS
  // =========================================================================
  const VIRTUAL_W = 1280;
  const VIRTUAL_H = 720;
  const STORAGE_KEY = "ringside_game_v1";

  const DIFFICULTIES = {
    rookie: {
      label: "Rookie",
      enemyName: "BRUISER BEN",
      rounds: 3,
      roundSeconds: 60,
      restSeconds: 10,
      enemyHp: 180,
      cueDurationMin: 1.05,
      cueDurationMax: 1.25,
      cueGapMin: 0.75,
      cueGapMax: 1.15,
      perfectWindow: 0.14,
      goodWindow: 0.28,
      enemyAttackChance: 0.36,
      enemyDamage: 12,
    },
    contender: {
      label: "Contender",
      enemyName: "IRON JAW",
      rounds: 3,
      roundSeconds: 90,
      restSeconds: 10,
      enemyHp: 240,
      cueDurationMin: 0.85,
      cueDurationMax: 1.05,
      cueGapMin: 0.58,
      cueGapMax: 0.92,
      perfectWindow: 0.11,
      goodWindow: 0.23,
      enemyAttackChance: 0.44,
      enemyDamage: 16,
    },
    champion: {
      label: "Champion",
      enemyName: "KING VIPER",
      rounds: 5,
      roundSeconds: 90,
      restSeconds: 10,
      enemyHp: 320,
      cueDurationMin: 0.7,
      cueDurationMax: 0.9,
      cueGapMin: 0.45,
      cueGapMax: 0.74,
      perfectWindow: 0.09,
      goodWindow: 0.19,
      enemyAttackChance: 0.5,
      enemyDamage: 20,
    },
  };

  const ACTION_META = {
    jab: { label: "JAB", color: "#38bdf8", keyHint: "A/J", x: 750, y: 315 },
    heavy: { label: "HEAVY", color: "#facc15", keyHint: "D/K", x: 760, y: 350 },
    counter: { label: "UPPERCUT!", color: "#fde047", keyHint: "D/K", x: 745, y: 310 },
    block: { label: "BLOCK", color: "#f43f5e", keyHint: "S/L", x: 525, y: 325 },
    slip: { label: "SLIP", color: "#a78bfa", keyHint: "W/I", x: 515, y: 290 },
  };

  // =========================================================================
  // 2. SOUND ENGINE (Web Audio API — zero external assets)
  // =========================================================================
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.noiseBuffer = null;
      this.muted = false;
    }

    ensure() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      if (!this.ctx) {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.8;
        this.master.connect(this.ctx.destination);
        const len = Math.floor(this.ctx.sampleRate * 0.6);
        this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = this.noiseBuffer.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      return true;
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
      this.baseX = options.x;
      this.baseY = options.y;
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
      this.bobPhase = Math.random() * Math.PI * 2;
      this.koProgress = 0;
    }

    reset(maxHp = this.maxHp) {
      this.maxHp = maxHp;
      this.hp = maxHp;
      this.stamina = 100;
      this.stagger = 0;
      this.pose = "idle";
      this.poseTimer = 0;
      this.hitFlash = 0;
      this.koProgress = 0;
    }

    setPose(pose, duration = 0.28) {
      this.pose = pose;
      this.poseTimer = duration;
      this.poseDuration = Math.max(0.05, duration);
    }

    takeDamage(amount) {
      this.hp = Math.max(0, this.hp - amount);
      this.hitFlash = 0.16;
      if (this.hp <= 0) {
        this.setPose("ko", 99);
      } else {
        this.setPose("hurt", 0.26);
      }
    }

    update(dt, isActive = true) {
      const speed = this.pose === "stagger" ? 5.2 : isActive ? 4.4 : 2.8;
      this.bobPhase += dt * speed;
      if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt);

      if (this.pose === "ko") {
        this.koProgress = Math.min(1, this.koProgress + dt * 2.1);
        return;
      }

      if (this.pose !== "idle" && this.pose !== "victory" && this.pose !== "stagger") {
        this.poseTimer -= dt;
        if (this.poseTimer <= 0) {
          this.pose = "idle";
          this.poseTimer = 0;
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

    draw(ctx) {
      const dir = this.side;
      const t = this.poseDuration > 0 ? 1 - clamp(this.poseTimer / this.poseDuration, 0, 1) : 1;
      const punchCurve = Math.sin(t * Math.PI); // 0 -> 1 -> 0

      // Base breathing / footwork bounce
      let bobY = Math.sin(this.bobPhase * 2) * 5;
      let swayX = Math.sin(this.bobPhase) * 9;
      let lean = Math.sin(this.bobPhase) * 0.04;
      let offsetY = 0;

      // Default glove offsets (relative to shoulder area in local space where +x is forward)
      let leadGlove = { x: 76, y: -154, r: 28, smear: 0 };
      let rearGlove = { x: 34, y: -138, r: 27, smear: 0 };
      let expression = "focus"; // focus | grit | hurt | dizzy | happy | ko

      if (this.pose === "jab") {
        swayX += punchCurve * 34;
        lean = 0.12 * punchCurve;
        leadGlove = {
          x: 76 + punchCurve * 170,
          y: -168 - punchCurve * 8,
          r: 30 + punchCurve * 5,
          smear: punchCurve,
        };
        rearGlove = { x: 18, y: -146, r: 26, smear: 0 };
        expression = "grit";
      } else if (this.pose === "heavy") {
        swayX += punchCurve * 54;
        lean = 0.22 * punchCurve;
        leadGlove = { x: 26, y: -132, r: 25, smear: 0 };
        rearGlove = {
          x: 34 + punchCurve * 218,
          y: -156 - punchCurve * 6,
          r: 34 + punchCurve * 9,
          smear: punchCurve,
        };
        expression = "grit";
      } else if (this.pose === "uppercut") {
        swayX += punchCurve * 58;
        offsetY -= punchCurve * 26;
        lean = 0.1 * punchCurve;
        leadGlove = { x: 20, y: -120, r: 24, smear: 0 };
        rearGlove = {
          x: 68 + punchCurve * 145,
          y: -90 - punchCurve * 145,
          r: 36 + punchCurve * 10,
          smear: punchCurve,
        };
        expression = "grit";
      } else if (this.pose === "block") {
        swayX -= 16 * punchCurve;
        lean = -0.1 * punchCurve;
        leadGlove = { x: 58, y: -182, r: 30, smear: 0 };
        rearGlove = { x: 46, y: -172, r: 30, smear: 0 };
      } else if (this.pose === "slip") {
        swayX -= 78 * punchCurve;
        offsetY += 36 * punchCurve;
        lean = -0.34 * punchCurve;
        leadGlove = { x: 52, y: -144, r: 27, smear: 0 };
        rearGlove = { x: 18, y: -132, r: 26, smear: 0 };
      } else if (this.pose === "windup") {
        swayX -= 32;
        lean = -0.22;
        rearGlove = { x: -34, y: -168, r: 32, smear: 0 };
        leadGlove = { x: 78, y: -178, r: 26, smear: 0 };
        expression = "grit";
      } else if (this.pose === "hurt") {
        swayX -= 46 * punchCurve;
        lean = -0.3 * punchCurve;
        leadGlove = { x: 30, y: -115, r: 26, smear: 0 };
        rearGlove = { x: -12, y: -125, r: 26, smear: 0 };
        expression = "hurt";
      } else if (this.pose === "stagger") {
        const wob = Math.sin(this.bobPhase * 2.4);
        swayX = wob * 18;
        lean = wob * 0.16;
        leadGlove = { x: 48, y: -102, r: 26, smear: 0 };
        rearGlove = { x: -4, y: -108, r: 26, smear: 0 };
        expression = "dizzy";
      } else if (this.pose === "victory") {
        bobY = Math.abs(Math.sin(this.bobPhase * 1.8)) * -18;
        leadGlove = { x: 58, y: -268 + Math.sin(this.bobPhase * 3) * 8, r: 29, smear: 0 };
        rearGlove = { x: -42, y: -264 - Math.sin(this.bobPhase * 3) * 8, r: 29, smear: 0 };
        expression = "happy";
      } else if (this.pose === "ko") {
        const k = this.koProgress;
        const ease = 1 - Math.pow(1 - k, 3);
        swayX = -110 * ease;
        offsetY = 36 * ease;
        lean = -1.48 * ease;
        bobY = 0;
        leadGlove = { x: 45, y: -120, r: 26, smear: 0 };
        rearGlove = { x: -24, y: -135, r: 26, smear: 0 };
        expression = "ko";
      }

      const x = this.baseX + swayX * dir;
      const y = this.baseY + bobY + offsetY;

      // Ground contact shadow
      ctx.save();
      const shadowScale = this.pose === "ko" ? 1.55 : 1;
      ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
      ctx.beginPath();
      ctx.ellipse(x + (this.pose === "ko" ? -dir * 45 : 0), this.baseY + 8, 92 * shadowScale, 20, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.translate(x, y);
      ctx.scale(dir, 1);

      // Legs / Boots (planted lower body)
      if (this.pose !== "ko") {
        this.drawLegs(ctx, bobY);
      }

      // Upper body pivots around waist
      ctx.translate(0, -108);
      ctx.rotate(lean);
      ctx.translate(0, 108);

      if (this.pose === "ko") {
        this.drawLegs(ctx, 0);
      }

      // Rear arm (behind torso)
      this.drawArm(ctx, -18, -172, rearGlove.x, rearGlove.y, true);

      // Shorts & waist belt
      this.drawShorts(ctx);

      // Muscular torso
      this.drawTorso(ctx);

      // Head & face
      this.drawHead(ctx, expression);

      // Rear glove (drawn before torso when cocked back, otherwise forward)
      if (this.pose === "heavy" || this.pose === "uppercut" || this.pose === "victory") {
        this.drawGlove(ctx, rearGlove.x, rearGlove.y, rearGlove.r, rearGlove.smear);
      } else {
        this.drawGlove(ctx, rearGlove.x, rearGlove.y, rearGlove.r, 0, true);
      }

      // Lead arm & glove (foreground)
      this.drawArm(ctx, 18, -170, leadGlove.x, leadGlove.y, false);
      this.drawGlove(ctx, leadGlove.x, leadGlove.y, leadGlove.r, leadGlove.smear);

      // Block shield shimmer
      if (this.pose === "block") {
        ctx.save();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(64, -174, 48, -Math.PI * 0.42, Math.PI * 0.42);
        ctx.stroke();
        ctx.restore();
      }

      // Dizzy stars when staggered
      if (this.pose === "stagger") {
        for (let i = 0; i < 3; i++) {
          const ang = this.bobPhase * 1.6 + (i * Math.PI * 2) / 3;
          const sx = 8 + Math.cos(ang) * 44;
          const sy = -270 + Math.sin(ang) * 11;
          drawStar(ctx, sx, sy, 5, 11, 5, "#fde047");
        }
      }

      // Hit white flash silhouette overlay
      if (this.hitFlash > 0) {
        ctx.save();
        ctx.globalAlpha = clamp(this.hitFlash / 0.16, 0, 1) * 0.52;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.ellipse(2, -168, 56, 72, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();
    }

    drawLegs(ctx, bobY) {
      const { skin, skinDark, shorts, boot, accent } = this.colors;
      const crouch = clamp(-bobY * 0.35, -4, 4);

      // Back leg
      ctx.fillStyle = skinDark;
      ctx.beginPath();
      ctx.roundRect(-48, -94, 28, 72 + crouch, 12);
      ctx.fill();
      // Back boot
      ctx.fillStyle = boot;
      ctx.beginPath();
      ctx.roundRect(-62, -28 + crouch, 52, 28, [10, 14, 6, 6]);
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.fillRect(-54, -22 + crouch, 38, 5);

      // Front leg
      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.roundRect(14, -92, 30, 70 + crouch, 12);
      ctx.fill();
      // Front boot
      ctx.fillStyle = boot;
      ctx.beginPath();
      ctx.roundRect(8, -28 + crouch, 58, 28, [10, 16, 6, 6]);
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.fillRect(14, -22 + crouch, 46, 5);

      // Shorts legs
      ctx.fillStyle = shorts;
      ctx.beginPath();
      ctx.roundRect(-50, -126, 42, 54, 10);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(4, -126, 44, 54, 10);
      ctx.fill();
    }

    drawShorts(ctx) {
      const { shorts, shortsTrim, accent } = this.colors;
      ctx.fillStyle = shorts;
      ctx.beginPath();
      ctx.roundRect(-44, -134, 88, 46, 12);
      ctx.fill();

      // Side stripe
      ctx.fillStyle = accent;
      ctx.fillRect(30, -128, 10, 38);

      // Waistband belt
      ctx.fillStyle = shortsTrim;
      ctx.beginPath();
      ctx.roundRect(-45, -138, 90, 16, 6);
      ctx.fill();

      ctx.strokeStyle = "rgba(0,0,0,0.3)";
      ctx.lineWidth = 2;
      ctx.strokeRect(-44, -137, 88, 14);
    }

    drawTorso(ctx) {
      const { skin, skinDark } = this.colors;
      const grad = ctx.createLinearGradient(-44, -210, 48, -135);
      grad.addColorStop(0, skinDark);
      grad.addColorStop(0.55, skin);
      grad.addColorStop(1, skinDark);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-40, -134);
      ctx.quadraticCurveTo(-52, -172, -38, -206);
      ctx.quadraticCurveTo(0, -218, 38, -204);
      ctx.quadraticCurveTo(50, -168, 38, -134);
      ctx.closePath();
      ctx.fill();

      // Stylized chest / abs line
      ctx.strokeStyle = "rgba(0,0,0,0.18)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-18, -176);
      ctx.quadraticCurveTo(10, -166, 30, -176);
      ctx.stroke();
    }

    drawHead(ctx, expression) {
      const { skin, hair, headband, accent } = this.colors;

      // Neck
      ctx.fillStyle = skin;
      ctx.fillRect(-10, -220, 26, 22);

      // Headbase
      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.ellipse(8, -234, 30, 32, 0.05, 0, Math.PI * 2);
      ctx.fill();

      // Ear
      ctx.beginPath();
      ctx.arc(-18, -232, 8, 0, Math.PI * 2);
      ctx.fill();

      // Hair / Top cap
      ctx.fillStyle = hair;
      ctx.beginPath();
      ctx.arc(6, -242, 29, Math.PI * 0.95, Math.PI * 2.02);
      ctx.quadraticCurveTo(22, -252, -20, -246);
      ctx.closePath();
      ctx.fill();

      // Headband with flowing tail (player gets iconic headband!)
      if (headband) {
        ctx.fillStyle = headband;
        ctx.beginPath();
        ctx.roundRect(-22, -252, 60, 10, 4);
        ctx.fill();
        // Flowing ribbon tails
        const wave = Math.sin(this.bobPhase * 2.8) * 7;
        ctx.beginPath();
        ctx.moveTo(-22, -248);
        ctx.quadraticCurveTo(-42, -250 + wave, -56, -236 + wave);
        ctx.lineTo(-50, -228 + wave);
        ctx.quadraticCurveTo(-36, -240 + wave, -20, -242);
        ctx.closePath();
        ctx.fill();
      } else {
        // Rival brow band stripe
        ctx.fillStyle = accent;
        ctx.fillRect(-14, -252, 46, 5);
      }

      // Eyes & expression
      ctx.strokeStyle = "#111827";
      ctx.fillStyle = "#111827";
      ctx.lineWidth = 3.2;
      ctx.lineCap = "round";

      if (expression === "ko" || expression === "dizzy") {
        // X / swirl eyes
        ctx.beginPath();
        ctx.moveTo(14, -238);
        ctx.lineTo(24, -228);
        ctx.moveTo(24, -238);
        ctx.lineTo(14, -228);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.ellipse(20, -233, 4.2, expression === "hurt" ? 2.5 : 5, 0, 0, Math.PI * 2);
        ctx.fill();

        // Fierce eyebrow
        ctx.beginPath();
        if (expression === "happy") {
          ctx.moveTo(12, -244);
          ctx.quadraticCurveTo(20, -249, 29, -243);
        } else if (expression === "hurt") {
          ctx.moveTo(12, -240);
          ctx.lineTo(29, -245);
        } else {
          ctx.moveTo(10, -242);
          ctx.lineTo(30, -237);
        }
        ctx.stroke();
      }

      // Mouth / mouthguard
      ctx.beginPath();
      if (expression === "grit") {
        ctx.fillStyle = "#ffffff";
        ctx.roundRect(14, -220, 18, 7, 3);
        ctx.fill();
        ctx.strokeStyle = "#111827";
        ctx.lineWidth = 2;
        ctx.strokeRect(14, -220, 18, 7);
      } else if (expression === "hurt" || expression === "ko") {
        ctx.fillStyle = "#1f2937";
        ctx.ellipse(21, -218, 7, 8, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (expression === "happy") {
        ctx.strokeStyle = "#111827";
        ctx.arc(19, -222, 8, 0.1, Math.PI * 0.85);
        ctx.stroke();
      } else {
        ctx.moveTo(14, -218);
        ctx.lineTo(29, -219);
        ctx.stroke();
      }
    }

    drawArm(ctx, sx, sy, gx, gy, isRear) {
      const midX = (sx + gx) * 0.5 - (gx - sx < 50 ? 18 : 6);
      const midY = (sy + gy) * 0.5 + 22;

      ctx.save();
      // Dark outer outline first, then skin fill inside so there's no center line
      ctx.strokeStyle = "rgba(0,0,0,0.34)";
      ctx.lineWidth = 28;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(midX, midY, gx, gy);
      ctx.stroke();

      ctx.strokeStyle = isRear ? this.colors.skinDark : this.colors.skin;
      ctx.lineWidth = 24;
      ctx.stroke();
      ctx.restore();
    }

    drawGlove(ctx, x, y, r, smear = 0, isRear = false) {
      const { glove, gloveDark, accent } = this.colors;

      // Motion smear arc for fast punches
      if (smear > 0.18) {
        ctx.save();
        const grad = ctx.createLinearGradient(x - 135 * smear, y, x, y);
        grad.addColorStop(0, "rgba(255,255,255,0)");
        grad.addColorStop(1, this.id === "player" ? "rgba(125,211,252,0.55)" : "rgba(251,113,133,0.55)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(x - 56 * smear, y, 70 * smear, r * 0.72, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      ctx.translate(x, y);

      // Cuff
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.roundRect(-r * 0.95, -r * 0.42, r * 0.65, r * 0.84, 6);
      ctx.fill();

      // Main glove body
      const g = ctx.createRadialGradient(-r * 0.25, -r * 0.35, 3, 0, 0, r * 1.1);
      g.addColorStop(0, isRear ? glove : "#ffffff");
      g.addColorStop(0.24, glove);
      g.addColorStop(1, gloveDark);

      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(4, 0, r * 1.04, r * 0.9, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "rgba(0,0,0,0.38)";
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Gloss highlight
      ctx.fillStyle = "rgba(255,255,255,0.42)";
      ctx.beginPath();
      ctx.ellipse(-2, -r * 0.34, r * 0.45, r * 0.2, -0.25, 0, Math.PI * 2);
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
      this.popups = [];
      this.shakeMag = 0;
      this.flashAlpha = 0;
      this.flashColor = "#ffffff";
      this.zoom = 1;
      this.ropeBounce = 0;
    }

    reset() {
      this.particles = [];
      this.rings = [];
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

    spawnBurst(x, y, color, count = 16, speedMin = 140, speedMax = 480) {
      for (let i = 0; i < count; i++) {
        const ang = rand(0, Math.PI * 2);
        const spd = rand(speedMin, speedMax);
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 60,
          life: rand(0.28, 0.58),
          maxLife: 0.58,
          size: rand(3.5, 8.5),
          color,
          gravity: 580,
        });
      }
    }

    spawnConfetti(count = 70) {
      const palette = ["#facc15", "#38bdf8", "#f43f5e", "#4ade80", "#ffffff"];
      for (let i = 0; i < count; i++) {
        this.particles.push({
          x: rand(220, VIRTUAL_W - 220),
          y: rand(-40, 180),
          vx: rand(-180, 180),
          vy: rand(-120, 160),
          life: rand(1.6, 3.0),
          maxLife: 3.0,
          size: rand(6, 12),
          color: palette[i % palette.length],
          gravity: 190,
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
      this.flashAlpha = Math.max(0, this.flashAlpha - dt * 2.2);
      this.zoom = lerp(this.zoom, 1, clamp(dt * 9, 0, 1));
      this.ropeBounce *= Math.pow(0.08, dt);

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        p.vy += p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }

      for (let i = this.rings.length - 1; i >= 0; i--) {
        const r = this.rings[i];
        r.age += dt;
        if (r.age >= r.duration) this.rings.splice(i, 1);
      }

      for (let i = this.popups.length - 1; i >= 0; i--) {
        const pop = this.popups[i];
        pop.age += dt;
        pop.y += pop.vy * dt;
        pop.vy *= Math.pow(0.25, dt);
        if (pop.age >= pop.duration) this.popups.splice(i, 1);
      }
    }

    drawWorld(ctx) {
      // Shockwave rings
      this.rings.forEach((r) => {
        const p = r.age / r.duration;
        ctx.save();
        ctx.strokeStyle = r.color;
        ctx.globalAlpha = (1 - p) * 0.9;
        ctx.lineWidth = 10 * (1 - p) + 2;
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.maxRadius * (0.18 + p * 0.82), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      });

      // Sparks / confetti
      this.particles.forEach((p) => {
        const alpha = clamp(p.life / p.maxLife, 0, 1);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * alpha), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });

      // Comic floating text popups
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

    drawScreenFlash(ctx) {
      if (this.flashAlpha <= 0.01) return;
      ctx.save();
      ctx.globalAlpha = this.flashAlpha;
      ctx.fillStyle = this.flashColor;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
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
  // 6. ARENA & TIMING CUE RENDERER
  // =========================================================================
  class RingRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.time = 0;
      this.crowdExcitement = 0;
      this.crowdSeeds = Array.from({ length: 44 }, (_, i) => ({
        x: (i / 43) * VIRTUAL_W + rand(-14, 14),
        row: i % 3,
        scale: rand(0.84, 1.15),
        phase: rand(0, Math.PI * 2),
        hue: i % 2 === 0 ? "#182133" : "#111827",
      }));
      this.flashBulbs = [];
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
    }

    exciteCrowd(amount = 1) {
      this.crowdExcitement = Math.min(1.5, this.crowdExcitement + amount);
      for (let i = 0; i < 4; i++) {
        this.flashBulbs.push({
          x: rand(60, VIRTUAL_W - 60),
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

      const ctx = this.ctx;
      const cw = this.canvas.width;
      const ch = this.canvas.height;
      ctx.save();

      // Solid arena edge-to-edge backdrop
      ctx.fillStyle = "#06080f";
      ctx.fillRect(0, 0, cw, ch);

      // Fit 1280x720 virtual coordinate system cleanly centered
      const scale = Math.min(cw / VIRTUAL_W, ch / VIRTUAL_H);
      const ox = (cw - VIRTUAL_W * scale) * 0.5;
      const oy = (ch - VIRTUAL_H * scale) * 0.5;

      ctx.translate(ox, oy);
      ctx.scale(scale, scale);

      // Camera shake & subtle zoom punch
      const shakeX = rand(-1, 1) * game.vfx.shakeMag;
      const shakeY = rand(-1, 1) * game.vfx.shakeMag;
      ctx.translate(VIRTUAL_W * 0.5 + shakeX, VIRTUAL_H * 0.5 + shakeY);
      ctx.scale(game.vfx.zoom, game.vfx.zoom);
      ctx.translate(-VIRTUAL_W * 0.5, -VIRTUAL_H * 0.5);

      this.drawArenaBackdrop(ctx);
      this.drawCrowd(ctx);
      this.drawSpotlights(ctx);
      this.drawRing(ctx, game.vfx.ropeBounce);

      // Fighters
      game.enemy.draw(ctx);
      game.player.draw(ctx);

      // Active timing ring cue (drawn crisp above fighters!)
      if (game.activeCue && game.mode === "fight") {
        this.drawTimingCue(ctx, game.activeCue, game.diff);
      }

      // World VFX
      game.vfx.drawWorld(ctx);
      game.vfx.drawScreenFlash(ctx);

      ctx.restore();
    }

    drawArenaBackdrop(ctx) {
      const grad = ctx.createLinearGradient(0, 0, 0, 500);
      grad.addColorStop(0, "#05070e");
      grad.addColorStop(0.55, "#0d1324");
      grad.addColorStop(1, "#182238");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);

      // Subtle arena truss line at top
      ctx.fillStyle = "#111827";
      ctx.fillRect(140, 26, VIRTUAL_W - 280, 14);
      [250, 480, 800, 1030].forEach((lx) => {
        ctx.fillStyle = "#1f2937";
        ctx.fillRect(lx - 22, 34, 44, 18);
        ctx.fillStyle = "rgba(255, 248, 214, 0.92)";
        ctx.beginPath();
        ctx.ellipse(lx, 52, 16, 5, 0, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    drawCrowd(ctx) {
      this.crowdSeeds.forEach((person) => {
        const bounceAmp = 2.5 + this.crowdExcitement * 10;
        const bounce = Math.abs(Math.sin(this.time * (2.6 + this.crowdExcitement * 4) + person.phase)) * bounceAmp;
        const yBase = 248 + person.row * 44 - bounce;
        ctx.fillStyle = person.row === 2 ? "#0d1322" : person.hue;

        // Shoulders
        ctx.beginPath();
        ctx.ellipse(person.x, yBase + 46, 30 * person.scale, 38 * person.scale, 0, 0, Math.PI * 2);
        ctx.fill();

        // Head
        ctx.beginPath();
        ctx.arc(person.x, yBase, 14 * person.scale, 0, Math.PI * 2);
        ctx.fill();
      });

      // Camera flash bulbs
      this.flashBulbs.forEach((fb) => {
        const a = fb.life / fb.maxLife;
        const g = ctx.createRadialGradient(fb.x, fb.y, 1, fb.x, fb.y, 34);
        g.addColorStop(0, `rgba(255,255,255,${a})`);
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(fb.x, fb.y, 34, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    drawSpotlights(ctx) {
      const sway = Math.sin(this.time * 0.55) * 34;
      const beams = [
        { x: 250, tx: 460 + sway, color: "rgba(56, 189, 248, 0.14)" },
        { x: 640, tx: 640 - sway * 0.5, color: "rgba(255, 246, 200, 0.11)" },
        { x: 1030, tx: 820 - sway, color: "rgba(244, 63, 94, 0.13)" },
      ];
      beams.forEach((b) => {
        const g = ctx.createLinearGradient(b.x, 48, b.tx, 580);
        g.addColorStop(0, b.color);
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(b.x - 18, 52);
        ctx.lineTo(b.x + 18, 52);
        ctx.lineTo(b.tx + 210, 610);
        ctx.lineTo(b.tx - 210, 610);
        ctx.closePath();
        ctx.fill();
      });
    }

    drawRing(ctx, ropeBounce) {
      const backY = 392;
      const frontY = 638;
      const backLeft = 175;
      const backRight = 1105;
      const frontLeft = 20;
      const frontRight = 1260;

      // Back ropes
      const ropeYs = [292, 344, 396];
      const ropeColors = ["#ef4444", "#f8fafc", "#3b82f6"];
      ropeYs.forEach((ry, i) => {
        const sag = Math.sin(this.time * 24) * ropeBounce * (i === 1 ? 0.8 : 1);
        ctx.strokeStyle = ropeColors[i];
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(backLeft, ry);
        ctx.quadraticCurveTo(VIRTUAL_W * 0.5, ry + 10 + sag, backRight, ry);
        ctx.stroke();

        // Rope highlight
        ctx.strokeStyle = "rgba(255,255,255,0.28)";
        ctx.lineWidth = 2;
        ctx.stroke();
      });

      // Corner posts (Blue left, Red right)
      this.drawCornerPost(ctx, backLeft, 240, 170, "#0284c7", "#38bdf8");
      this.drawCornerPost(ctx, backRight, 240, 170, "#be123c", "#f43f5e");

      // Ring canvas mat (perspective trapezoid)
      const matGrad = ctx.createLinearGradient(0, backY, 0, frontY);
      matGrad.addColorStop(0, "#1e293b");
      matGrad.addColorStop(0.45, "#2b3b54");
      matGrad.addColorStop(1, "#172133");

      ctx.fillStyle = matGrad;
      ctx.beginPath();
      ctx.moveTo(backLeft, backY);
      ctx.lineTo(backRight, backY);
      ctx.lineTo(frontRight, frontY);
      ctx.lineTo(frontLeft, frontY);
      ctx.closePath();
      ctx.fill();

      // Subtle glossy center spotlight glow on canvas
      const spot = ctx.createRadialGradient(640, 495, 20, 640, 495, 420);
      spot.addColorStop(0, "rgba(255, 255, 255, 0.14)");
      spot.addColorStop(0.6, "rgba(56, 189, 248, 0.05)");
      spot.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = spot;
      ctx.fill();

      // Ring center emblem
      ctx.save();
      ctx.strokeStyle = "rgba(250, 204, 21, 0.22)";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.ellipse(640, 520, 155, 44, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Mat border trim
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 3;
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ctx.moveTo(backLeft + 14, backY + 8);
      ctx.lineTo(backRight - 14, backY + 8);
      ctx.lineTo(frontRight - 30, frontY - 8);
      ctx.lineTo(frontLeft + 30, frontY - 8);
      ctx.closePath();
      ctx.stroke();
      ctx.globalAlpha = 1;

      // Front ring apron skirt
      const apronGrad = ctx.createLinearGradient(0, frontY, 0, VIRTUAL_H);
      apronGrad.addColorStop(0, "#0f172a");
      apronGrad.addColorStop(1, "#070a12");
      ctx.fillStyle = apronGrad;
      ctx.fillRect(0, frontY, VIRTUAL_W, VIRTUAL_H - frontY);

      ctx.fillStyle = "#facc15";
      ctx.fillRect(0, frontY, VIRTUAL_W, 5);
    }

    drawCornerPost(ctx, x, topY, height, darkColor, brightColor) {
      // Metal pole
      ctx.fillStyle = "#64748b";
      ctx.fillRect(x - 10, topY, 20, height);
      // Corner pad cushion
      const grad = ctx.createLinearGradient(x - 18, topY, x + 18, topY);
      grad.addColorStop(0, darkColor);
      grad.addColorStop(0.5, brightColor);
      grad.addColorStop(1, darkColor);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(x - 18, topY + 30, 36, height - 38, 10);
      ctx.fill();
    }

    drawTimingCue(ctx, cue, diff) {
      const meta = ACTION_META[cue.type];
      const x = meta.x;
      const y = meta.y;
      const targetR = 46;
      const outerR = targetR + clamp(1 - cue.progress, -0.35, 1) * 108;

      const delta = Math.abs(cue.elapsed - cue.duration);
      const inPerfect = delta <= diff.perfectWindow;
      const inGood = delta <= diff.goodWindow;

      ctx.save();

      // Subtle dark backing disc
      ctx.fillStyle = "rgba(6, 9, 18, 0.56)";
      ctx.beginPath();
      ctx.arc(x, y, targetR, 0, Math.PI * 2);
      ctx.fill();

      // Target sweet-spot ring
      ctx.strokeStyle = inPerfect ? "#fde047" : inGood ? "#4ade80" : meta.color;
      ctx.lineWidth = inPerfect ? 8 : 5;
      ctx.shadowColor = inPerfect ? "#fde047" : meta.color;
      ctx.shadowBlur = inPerfect ? 26 : 12;
      ctx.beginPath();
      ctx.arc(x, y, targetR, 0, Math.PI * 2);
      ctx.stroke();

      // Shrinking approach ring
      if (outerR > 12) {
        ctx.shadowBlur = 0;
        ctx.strokeStyle = inPerfect ? "#ffffff" : meta.color;
        ctx.globalAlpha = clamp(0.35 + cue.progress * 0.65, 0.35, 1);
        ctx.lineWidth = inPerfect ? 7 : 5;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(8, outerR), 0, Math.PI * 2);
        ctx.stroke();
      }

      // Label inside ring
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      ctx.fillStyle = "#ffffff";
      ctx.font = "900 18px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(meta.label, x, y - 6);

      ctx.fillStyle = meta.color;
      ctx.font = "800 14px ui-monospace, Menlo, monospace";
      ctx.fillText(meta.keyHint, x, y + 16);

      ctx.restore();
    }
  }

  // =========================================================================
  // 7. MAIN GAME CONTROLLER
  // =========================================================================
  class BoxingGame {
    constructor() {
      this.canvas = document.getElementById("game-canvas");
      this.renderer = new RingRenderer(this.canvas);
      this.audio = new SoundEngine();
      this.vfx = new VFXManager();

      this.player = new Fighter({
        id: "player",
        side: 1,
        x: 470,
        y: 590,
        maxHp: 100,
        colors: {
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
        x: 810,
        y: 590,
        maxHp: 240,
        colors: {
          skin: "#c68b63",
          skinDark: "#9b6441",
          hair: "#111827",
          headband: null,
          shorts: "#9f1239",
          shortsTrim: "#f43f5e",
          boot: "#111827",
          glove: "#f43f5e",
          gloveDark: "#9f1239",
          accent: "#fde047",
        },
      });

      this.diffKey = "contender";
      this.diff = DIFFICULTIES[this.diffKey];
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
      this.forceCounterNext = false;
      this.hitstopTimer = 0;
      this.gameoverTimeout = null;
      this.lastFrameTime = performance.now();

      this.dom = this.cacheDom();
      this.bindEvents();
      this.renderer.resize();
      this.updateBestScoreUI();
      this.updateHUD();
      this.showOverlay("title");

      requestAnimationFrame((now) => this.loop(now));
    }

    cacheDom() {
      return {
        body: document.body,
        playerScore: document.getElementById("player-score"),
        playerHpFill: document.getElementById("player-hp-fill"),
        playerHpTrail: document.getElementById("player-hp-trail"),
        playerStaminaFill: document.getElementById("player-stamina-fill"),
        comboBadge: document.getElementById("combo-badge"),
        enemyName: document.getElementById("enemy-name"),
        enemyHpFill: document.getElementById("enemy-hp-fill"),
        enemyHpTrail: document.getElementById("enemy-hp-trail"),
        enemyStaggerFill: document.getElementById("enemy-stagger-fill"),
        enemyStatus: document.getElementById("enemy-status"),
        hudPhase: document.getElementById("hud-phase"),
        hudTimer: document.getElementById("hud-timer"),
        hudRound: document.getElementById("hud-round"),
        btnPause: document.getElementById("btn-pause"),
        btnMute: document.getElementById("btn-mute"),
        btnFullscreen: document.getElementById("btn-fullscreen"),
        overlayTitle: document.getElementById("overlay-title"),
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
        resultBadge: document.getElementById("result-badge"),
        resultHeading: document.getElementById("result-heading"),
        resultSubtitle: document.getElementById("result-subtitle"),
        endScore: document.getElementById("end-score"),
        endAccuracy: document.getElementById("end-accuracy"),
        endPerfects: document.getElementById("end-perfects"),
        endCombo: document.getElementById("end-combo"),
        newBestBanner: document.getElementById("new-best-banner"),
        btnRematch: document.getElementById("btn-rematch"),
        btnEndTitle: document.getElementById("btn-end-title"),
        actionBtns: {
          jab: document.getElementById("act-jab"),
          heavy: document.getElementById("act-heavy"),
          block: document.getElementById("act-block"),
          slip: document.getElementById("act-slip"),
        },
      };
    }

    bindEvents() {
      window.addEventListener("resize", () => this.renderer.resize());
      if ("ResizeObserver" in window) {
        new ResizeObserver(() => this.renderer.resize()).observe(this.canvas.parentElement);
      }

      this.dom.diffBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          this.diffKey = btn.dataset.diff;
          this.diff = DIFFICULTIES[this.diffKey];
          this.dom.diffBtns.forEach((b) => b.classList.toggle("active", b === btn));
          this.dom.enemyName.textContent = this.diff.enemyName;
          this.dom.hudTimer.textContent = formatMMSS(this.diff.roundSeconds);
          this.dom.hudRound.textContent = `R1 / ${this.diff.rounds}`;
        });
      });

      this.dom.btnPlay.addEventListener("click", () => this.startMatch());
      this.dom.btnRematch.addEventListener("click", () => this.startMatch());
      this.dom.btnRestartPause.addEventListener("click", () => this.startMatch());
      this.dom.btnNextRound.addEventListener("click", () => this.beginRound(this.round + 1));
      this.dom.btnResume.addEventListener("click", () => this.togglePause());
      this.dom.btnPause.addEventListener("click", () => this.togglePause());
      this.dom.btnQuitTitle.addEventListener("click", () => this.returnToTitle());
      this.dom.btnEndTitle.addEventListener("click", () => this.returnToTitle());

      this.dom.btnMute.addEventListener("click", () => {
        this.audio.muted = !this.audio.muted;
        this.dom.btnMute.classList.toggle("is-muted", this.audio.muted);
        this.dom.btnMute.setAttribute("aria-pressed", String(this.audio.muted));
      });

      this.dom.btnFullscreen.addEventListener("click", () => this.toggleFullscreen());
      document.addEventListener("fullscreenchange", () => {
        this.dom.body.classList.toggle("is-fullscreen", Boolean(document.fullscreenElement));
      });

      // On-screen action buttons (pointerdown feels instantaneous!)
      Object.entries(this.dom.actionBtns).forEach(([action, btn]) => {
        btn.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          this.pulseButton(btn);
          this.handleAction(action);
        });
      });

      // Keyboard controls
      document.addEventListener("keydown", (e) => {
        if (e.repeat) return;
        const k = e.key.toLowerCase();

        if (k === "m") {
          this.dom.btnMute.click();
          return;
        }
        if (k === "f") {
          this.toggleFullscreen();
          return;
        }
        if (k === "p" || k === "escape") {
          if (this.mode === "fight" || this.mode === "pause") {
            e.preventDefault();
            this.togglePause();
          }
          return;
        }
        if (k === "enter" || e.code === "Space") {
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
        }

        const keyMap = {
          a: "jab",
          j: "jab",
          arrowleft: "jab",
          d: "heavy",
          k: "heavy",
          arrowright: "heavy",
          s: "block",
          l: "block",
          arrowdown: "block",
          w: "slip",
          i: "slip",
          arrowup: "slip",
        };
        if (keyMap[k]) {
          e.preventDefault();
          const action = keyMap[k];
          this.pulseButton(this.dom.actionBtns[action]);
          this.handleAction(action);
        }
      });
    }

    pulseButton(btn) {
      btn.classList.add("pressed");
      setTimeout(() => btn.classList.remove("pressed"), 110);
    }

    toggleFullscreen() {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    }

    showOverlay(name) {
      this.dom.overlayTitle.classList.toggle("overlay-visible", name === "title");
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
      this.forceCounterNext = false;
      this.introTimer = 1.15;
      this.mode = "intro";

      // Small corner recovery between rounds
      if (roundNum > 1) {
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + 16);
        this.player.stamina = 100;
        this.enemy.pose = "idle";
        this.player.pose = "idle";
      }

      this.showOverlay("none");
      this.vfx.spawnPopup(VIRTUAL_W * 0.5, 230, `ROUND ${roundNum}`, "#fde047", 1.35);
      this.audio.playBell(1);
      this.updateHUD();
    }

    togglePause() {
      if (this.mode === "fight") {
        this.mode = "pause";
        this.showOverlay("pause");
      } else if (this.mode === "pause") {
        this.mode = "fight";
        this.showOverlay("none");
        this.lastFrameTime = performance.now();
      }
    }

    returnToTitle() {
      this.clearGameoverTimeout();
      this.mode = "title";
      this.activeCue = null;
      this.vfx.reset();
      this.player.reset(100);
      this.enemy.reset(this.diff.enemyHp);
      this.updateCueHighlights();
      this.updateHUD();
      this.showOverlay("title");
    }

    spawnCue() {
      let type;
      if (this.forceCounterNext) {
        type = "counter";
        this.forceCounterNext = false;
      } else if (Math.random() < this.diff.enemyAttackChance) {
        type = Math.random() < 0.56 ? "block" : "slip";
      } else {
        type = Math.random() < 0.58 ? "jab" : "heavy";
      }

      const dur = type === "counter"
        ? Math.max(0.75, this.diff.cueDurationMin)
        : rand(this.diff.cueDurationMin, this.diff.cueDurationMax);

      this.activeCue = {
        type,
        elapsed: 0,
        duration: dur,
        progress: 0,
        resolved: false,
      };
      this.totalCues += 1;

      if (type === "block" || type === "slip") {
        this.enemy.setPose("windup", dur + 0.12);
        this.audio.playWhoosh(0.85);
      } else {
        this.audio.playWhoosh(1.25);
      }
      this.updateCueHighlights();
    }

    updateCueHighlights() {
      const cueType = this.activeCue ? this.activeCue.type : null;
      const mapped = cueType === "counter" ? "heavy" : cueType;
      Object.entries(this.dom.actionBtns).forEach(([act, btn]) => {
        btn.classList.toggle("cue-active", this.mode === "fight" && act === mapped);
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
          this.player.setPose(action, 0.22);
          this.audio.playWhoosh(action === "heavy" ? 0.85 : 1.15);
        }
        return;
      }

      const expectedBtn = cue.type === "counter" ? "heavy" : cue.type;
      const delta = Math.abs(cue.elapsed - cue.duration);

      if (action !== expectedBtn) {
        this.player.setPose(action, 0.22);
        this.resolveMiss(cue, "WRONG!");
        return;
      }

      if (delta <= this.diff.perfectWindow) {
        this.resolveHit(cue, "perfect");
      } else if (delta <= this.diff.goodWindow) {
        this.resolveHit(cue, "good");
      } else {
        this.player.setPose(action, 0.22);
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

      if (isDefense) {
        this.player.setPose(cue.type, 0.3);
        this.enemy.setPose(Math.random() < 0.5 ? "jab" : "heavy", 0.28);

        if (isPerfect) {
          this.audio.playParry();
          this.player.stamina = Math.min(100, this.player.stamina + 18);
          this.enemy.stagger = Math.min(100, this.enemy.stagger + 55);
          this.enemy.setPose("stagger", 1.45);
          this.forceCounterNext = true; // Guarantee golden counter uppercut!
          this.score += Math.round(180 * mult);
          this.vfx.spawnBurst(560, 320, "#fde047", 22);
          this.vfx.spawnRing(560, 320, "#fde047", 130);
          this.vfx.addFlash("#fde047", 0.18);
          this.vfx.addShake(11);
          this.hitstopTimer = 0.05;
          this.vfx.spawnPopup(560, 260, cue.type === "slip" ? "PERFECT SLIP!" : "PARRY!", "#fde047", 1.15);
          this.renderer.exciteCrowd(0.75);
        } else {
          this.audio.playBlockThud();
          this.enemy.stagger = Math.min(100, this.enemy.stagger + 22);
          this.score += Math.round(90 * mult);
          this.vfx.spawnBurst(545, 325, "#38bdf8", 10, 80, 240);
          this.vfx.spawnPopup(545, 270, cue.type === "slip" ? "SLIP!" : "BLOCKED", "#38bdf8", 0.92);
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

        const impactX = 760;
        const impactY = isCounter ? 300 : 325;
        this.audio.playPunch(isCounter || (isPerfect && cue.type === "heavy") ? "crit" : cue.type === "heavy" ? "heavy" : "light");
        this.vfx.spawnBurst(impactX, impactY, isPerfect ? "#fde047" : "#38bdf8", isCounter ? 30 : isPerfect ? 22 : 12);
        this.vfx.spawnRing(impactX, impactY, isPerfect ? "#fde047" : "#7dd3fc", isCounter ? 165 : 110);
        this.vfx.addShake(isCounter ? 20 : isPerfect ? 14 : 7);
        this.vfx.addZoom(isCounter ? 0.055 : isPerfect ? 0.03 : 0.012);
        this.vfx.addRopeBounce(isCounter ? 14 : 7);
        this.vfx.addFlash(isPerfect ? "#fde047" : "#ffffff", isCounter ? 0.32 : isPerfect ? 0.16 : 0.08);
        this.hitstopTimer = isCounter ? 0.075 : isPerfect ? 0.045 : 0.02;
        this.renderer.exciteCrowd(isCounter ? 1.0 : isPerfect ? 0.55 : 0.25);

        const word = isCounter ? "BOOM!" : isPerfect ? "PERFECT!" : "GOOD!";
        this.vfx.spawnPopup(impactX - 10, impactY - 68, word, isPerfect || isCounter ? "#fde047" : "#4ade80", isCounter ? 1.32 : isPerfect ? 1.12 : 0.94);
        this.vfx.spawnPopup(impactX + 55, impactY - 10, `-${damage}`, "#ffffff", 0.72);
      }

      this.activeCue = null;
      this.nextCueTimer = this.forceCounterNext ? 0.25 : rand(this.diff.cueGapMin, this.diff.cueGapMax);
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
        // Enemy lands the shot!
        this.enemy.setPose("heavy", 0.3);
        this.player.takeDamage(this.diff.enemyDamage);
        this.audio.playPunch("heavy");
        this.vfx.spawnBurst(515, 325, "#f43f5e", 18);
        this.vfx.addFlash("#f43f5e", 0.26);
        this.vfx.addShake(15);
        this.vfx.addRopeBounce(9);
        this.vfx.spawnPopup(515, 255, `-${this.diff.enemyDamage}`, "#fb7185", 1.1);
        this.renderer.exciteCrowd(0.4);
      } else {
        this.audio.playBlockThud();
        this.player.stamina = Math.max(0, this.player.stamina - 8);
        this.vfx.spawnPopup(730, 260, label, "#fb7185", 0.9);
      }

      this.activeCue = null;
      this.nextCueTimer = rand(this.diff.cueGapMin, this.diff.cueGapMax);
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
      this.dom.playerHpFill.parentElement.setAttribute("aria-valuenow", String(Math.round(pPct)));
      this.dom.playerHpFill.classList.toggle("hp-low", pPct > 0 && pPct <= 25);

      this.dom.enemyHpFill.style.width = `${ePct}%`;
      this.dom.enemyHpTrail.style.width = `${ePct}%`;
      this.dom.enemyHpFill.parentElement.setAttribute("aria-valuenow", String(Math.round(ePct)));
      this.dom.enemyHpFill.classList.toggle("hp-low", ePct > 0 && ePct <= 25);

      this.dom.playerStaminaFill.style.width = `${clamp(this.player.stamina, 0, 100)}%`;
      this.dom.enemyStaggerFill.style.width = `${clamp(this.enemy.stagger, 0, 100)}%`;
      this.dom.enemyStatus.textContent = this.enemy.pose === "stagger" ? "STAGGERED!" : this.enemy.pose === "ko" ? "DOWN!" : "GUARD UP";
      this.dom.enemyStatus.classList.toggle("staggered", this.enemy.pose === "stagger");

      this.dom.playerScore.textContent = String(this.score);
      this.dom.comboBadge.textContent = `${this.combo} HIT`;
      this.dom.comboBadge.classList.toggle("hot", this.combo >= 3);

      this.dom.hudRound.textContent = `R${this.round} / ${this.diff.rounds}`;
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
      requestAnimationFrame((n) => this.loop(n));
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

      // Active timing cue progression
      if (this.activeCue) {
        this.activeCue.elapsed += dt;
        this.activeCue.progress = this.activeCue.elapsed / this.activeCue.duration;
        if (this.activeCue.elapsed > this.activeCue.duration + this.diff.goodWindow) {
          this.resolveMiss(this.activeCue, "TOO SLOW!");
        }
      } else {
        this.nextCueTimer -= dt;
        if (this.nextCueTimer <= 0) {
          this.spawnCue();
        }
      }

      this.updateHUD();
    }
  }

  // Boot game immediately
  new BoxingGame();
})();
