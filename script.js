(() => {
  "use strict";

  const STORAGE_KEY = "ringside_boxing_timer_v1";
  const RING_RADIUS = 158;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

  const PRESETS = {
    pro: {
      rounds: 12,
      roundSeconds: 180,
      restSeconds: 60,
      prepSeconds: 5,
      warningSeconds: 10,
    },
    amateur: {
      rounds: 3,
      roundSeconds: 180,
      restSeconds: 60,
      prepSeconds: 5,
      warningSeconds: 10,
    },
    fitness: {
      rounds: 5,
      roundSeconds: 120,
      restSeconds: 45,
      prepSeconds: 5,
      warningSeconds: 10,
    },
    tabata: {
      rounds: 8,
      roundSeconds: 20,
      restSeconds: 10,
      prepSeconds: 5,
      warningSeconds: 5,
    },
  };

  const DEFAULT_SETTINGS = {
    ...PRESETS.pro,
    bellEnabled: true,
    clapperEnabled: true,
    countdownEnabled: true,
    muted: false,
    volume: 85,
    activePreset: "pro",
  };

  // --- Audio Engine (Web Audio API, zero external assets) ---
  class BoxingAudio {
    constructor() {
      this.ctx = null;
      this.masterGain = null;
      this.noiseBuffer = null;
    }

    ensureContext() {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.connect(this.ctx.destination);
        this.noiseBuffer = this.createNoiseBuffer();
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return true;
    }

    createNoiseBuffer() {
      const length = Math.floor(this.ctx.sampleRate * 0.2);
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      return buffer;
    }

    getGain() {
      if (state.settings.muted) return 0;
      return clamp(state.settings.volume / 100, 0, 1);
    }

    ringStrike(timeOffset = 0, gainScale = 1) {
      if (!this.ensureContext()) return;
      const volume = this.getGain() * gainScale;
      if (volume <= 0) return;

      const start = this.ctx.currentTime + timeOffset;
      const bellGain = this.ctx.createGain();
      bellGain.gain.setValueAtTime(volume * 0.8, start);
      bellGain.connect(this.masterGain);

      // Inharmonic metallic partials for an authentic brass boxing bell
      const partials = [
        { freq: 688, amp: 0.45, decay: 2.3 },
        { freq: 1378, amp: 0.28, decay: 1.9 },
        { freq: 1842, amp: 0.22, decay: 1.55 },
        { freq: 2496, amp: 0.16, decay: 1.2 },
        { freq: 3180, amp: 0.11, decay: 0.9 },
        { freq: 4120, amp: 0.06, decay: 0.65 },
      ];

      partials.forEach(({ freq, amp, decay }) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, start);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.996, start + decay);

        g.gain.setValueAtTime(0.0001, start);
        g.gain.linearRampToValueAtTime(amp, start + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, start + decay);

        osc.connect(g);
        g.connect(bellGain);
        osc.start(start);
        osc.stop(start + decay + 0.05);
      });

      // Short metallic hammer transient
      const hammer = this.ctx.createBufferSource();
      hammer.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(3400, start);
      filter.Q.setValueAtTime(3.2, start);
      const hg = this.ctx.createGain();
      hg.gain.setValueAtTime(volume * 0.35, start);
      hg.gain.exponentialRampToValueAtTime(0.0001, start + 0.045);

      hammer.connect(filter);
      filter.connect(hg);
      hg.connect(this.masterGain);
      hammer.start(start);
      hammer.stop(start + 0.06);
    }

    playBell(strikes = 1) {
      if (!state.settings.bellEnabled) return;
      for (let i = 0; i < strikes; i++) {
        this.ringStrike(i * 0.24, i === strikes - 1 ? 1.05 : 0.92);
      }
      flashBell();
    }

    playClapper() {
      if (!state.settings.clapperEnabled) return;
      this.clapperBurst();
    }

    clapperBurst() {
      if (!this.ensureContext()) return;
      const volume = this.getGain();
      if (volume <= 0) return;

      // Three crisp wooden clapper strikes
      [0, 0.14, 0.28].forEach((offset) => {
        const start = this.ctx.currentTime + offset;

        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;

        const filter = this.ctx.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.setValueAtTime(1650, start);
        filter.Q.setValueAtTime(2.8, start);

        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, start);
        g.gain.linearRampToValueAtTime(volume * 0.95, start + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, start + 0.07);

        src.connect(filter);
        filter.connect(g);
        g.connect(this.masterGain);
        src.start(start);
        src.stop(start + 0.09);

        // Resonant wood body knock
        const knock = this.ctx.createOscillator();
        const kg = this.ctx.createGain();
        knock.type = "triangle";
        knock.frequency.setValueAtTime(420, start);
        knock.frequency.exponentialRampToValueAtTime(190, start + 0.055);
        kg.gain.setValueAtTime(volume * 0.55, start);
        kg.gain.exponentialRampToValueAtTime(0.0001, start + 0.06);

        knock.connect(kg);
        kg.connect(this.masterGain);
        knock.start(start);
        knock.stop(start + 0.07);
      });
    }

    playBeep(high = false) {
      if (!state.settings.countdownEnabled) return;
      if (!this.ensureContext()) return;
      const volume = this.getGain();
      if (volume <= 0) return;

      const start = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(high ? 1046 : 784, start);

      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(volume * 0.35, start + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, start + (high ? 0.22 : 0.12));

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.25);
    }
  }

  // --- DOM Cache ---
  const dom = {
    body: document.body,
    dialProgress: document.getElementById("dial-progress"),
    phaseBadge: document.getElementById("phase-badge"),
    timeDisplay: document.getElementById("time-display"),
    roundDisplay: document.getElementById("round-display"),
    subDisplay: document.getElementById("sub-display"),
    roundDots: document.getElementById("round-dots"),
    btnToggle: document.getElementById("btn-toggle"),
    btnToggleLabel: document.getElementById("btn-toggle-label"),
    btnReset: document.getElementById("btn-reset"),
    btnSkip: document.getElementById("btn-skip"),
    btnMute: document.getElementById("btn-mute"),
    btnFullscreen: document.getElementById("btn-fullscreen"),
    btnSettingsToggle: document.getElementById("btn-settings-toggle"),
    btnSettingsClose: document.getElementById("btn-settings-close"),
    settingsPanel: document.getElementById("settings-panel"),
    settingsSummary: document.getElementById("settings-summary"),
    presetBtns: Array.from(document.querySelectorAll(".preset-btn")),
    stepBtns: Array.from(document.querySelectorAll(".step-btn")),
    inputRounds: document.getElementById("input-rounds"),
    inputRoundMin: document.getElementById("input-round-min"),
    inputRoundSec: document.getElementById("input-round-sec"),
    inputRestMin: document.getElementById("input-rest-min"),
    inputRestSec: document.getElementById("input-rest-sec"),
    inputPrep: document.getElementById("input-prep"),
    inputWarning: document.getElementById("input-warning"),
    toggleBell: document.getElementById("toggle-bell"),
    toggleClapper: document.getElementById("toggle-clapper"),
    toggleCountdown: document.getElementById("toggle-countdown"),
    inputVolume: document.getElementById("input-volume"),
    volumeValue: document.getElementById("volume-value"),
    btnTestBell: document.getElementById("btn-test-bell"),
    btnTestClapper: document.getElementById("btn-test-clapper"),
  };

  // --- App State ---
  const state = {
    settings: loadSettings(),
    phase: "idle", // idle | prep | work | rest | finished
    round: 1,
    running: false,
    phaseDurationMs: 0,
    remainingMs: 0,
    phaseEndTime: 0,
    warningPlayed: false,
    lastCountdownSec: null,
    rafId: null,
    intervalId: null,
    wakeLock: null,
  };

  const audio = new BoxingAudio();

  // --- Helpers ---
  function clamp(val, min, max) {
    return Math.min(Math.max(val, min), max);
  }

  function formatMMSS(totalSeconds) {
    const safe = Math.max(0, Math.ceil(totalSeconds));
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function formatCompact(totalSeconds) {
    const safe = Math.max(0, Math.round(totalSeconds));
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${mins}:${String(secs).padStart(2, "0")}`;
  }

  function getTotalWorkoutSeconds(settings = state.settings) {
    const work = settings.rounds * settings.roundSeconds;
    const rest = Math.max(0, settings.rounds - 1) * settings.restSeconds;
    return work + rest;
  }

  function getRemainingWorkoutSeconds() {
    if (state.phase === "finished") return 0;
    if (state.phase === "idle") return getTotalWorkoutSeconds();

    const currentSec = state.remainingMs / 1000;
    const roundsLeftAfterCurrent = Math.max(0, state.settings.rounds - state.round);

    if (state.phase === "prep") {
      return currentSec + getTotalWorkoutSeconds();
    }
    if (state.phase === "work") {
      return (
        currentSec +
        roundsLeftAfterCurrent * state.settings.roundSeconds +
        roundsLeftAfterCurrent * state.settings.restSeconds
      );
    }
    if (state.phase === "rest") {
      return (
        currentSec +
        roundsLeftAfterCurrent * state.settings.roundSeconds +
        Math.max(0, roundsLeftAfterCurrent - 1) * state.settings.restSeconds
      );
    }
    return 0;
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_SETTINGS,
        rounds: clamp(parseInt(parsed.rounds, 10) || DEFAULT_SETTINGS.rounds, 1, 99),
        roundSeconds: clamp(parseInt(parsed.roundSeconds, 10) || DEFAULT_SETTINGS.roundSeconds, 5, 3599),
        restSeconds: clamp(
          Number.isFinite(parseInt(parsed.restSeconds, 10)) ? parseInt(parsed.restSeconds, 10) : DEFAULT_SETTINGS.restSeconds,
          0,
          3599
        ),
        prepSeconds: clamp(
          Number.isFinite(parseInt(parsed.prepSeconds, 10)) ? parseInt(parsed.prepSeconds, 10) : DEFAULT_SETTINGS.prepSeconds,
          0,
          60
        ),
        warningSeconds: clamp(
          Number.isFinite(parseInt(parsed.warningSeconds, 10))
            ? parseInt(parsed.warningSeconds, 10)
            : DEFAULT_SETTINGS.warningSeconds,
          0,
          60
        ),
        bellEnabled: Boolean(parsed.bellEnabled ?? DEFAULT_SETTINGS.bellEnabled),
        clapperEnabled: Boolean(parsed.clapperEnabled ?? DEFAULT_SETTINGS.clapperEnabled),
        countdownEnabled: Boolean(parsed.countdownEnabled ?? DEFAULT_SETTINGS.countdownEnabled),
        muted: Boolean(parsed.muted ?? DEFAULT_SETTINGS.muted),
        volume: clamp(
          Number.isFinite(parseInt(parsed.volume, 10)) ? parseInt(parsed.volume, 10) : DEFAULT_SETTINGS.volume,
          0,
          100
        ),
        activePreset: typeof parsed.activePreset === "string" ? parsed.activePreset : "custom",
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
    } catch {
      // Ignore storage errors (private browsing / restricted file:// context)
    }
  }

  function flashBell() {
    dom.body.classList.remove("bell-flash");
    // Trigger reflow to restart animation cleanly
    void dom.body.offsetWidth;
    dom.body.classList.add("bell-flash");
  }

  // --- Wake Lock ---
  async function requestWakeLock() {
    if (!("wakeLock" in navigator) || state.wakeLock) return;
    try {
      state.wakeLock = await navigator.wakeLock.request("screen");
      state.wakeLock.addEventListener("release", () => {
        state.wakeLock = null;
      });
    } catch {
      // Wake lock denied or unsupported
    }
  }

  function releaseWakeLock() {
    if (state.wakeLock) {
      state.wakeLock.release().catch(() => {});
      state.wakeLock = null;
    }
  }

  // --- Timer Engine ---
  function startPhase(phase, round, durationSec, playCue = true) {
    state.phase = phase;
    state.round = round;
    state.phaseDurationMs = Math.max(0, durationSec * 1000);
    state.remainingMs = state.phaseDurationMs;
    state.phaseEndTime = Date.now() + state.phaseDurationMs;
    state.warningPlayed = false;
    state.lastCountdownSec = null;

    if (playCue) {
      if (phase === "work") {
        audio.playBell(1);
      } else if (phase === "rest") {
        audio.playBell(3);
      } else if (phase === "finished") {
        audio.playBell(3);
      } else if (phase === "prep") {
        audio.playBeep(false);
      }
    }

    renderRoundDots();
    render();
  }

  function advancePhase(playCue = true) {
    if (state.phase === "idle") {
      if (state.settings.prepSeconds > 0) {
        startPhase("prep", 1, state.settings.prepSeconds, playCue);
      } else {
        startPhase("work", 1, state.settings.roundSeconds, playCue);
      }
      return;
    }

    if (state.phase === "prep") {
      startPhase("work", state.round, state.settings.roundSeconds, playCue);
      return;
    }

    if (state.phase === "work") {
      if (state.round >= state.settings.rounds) {
        finishWorkout(playCue);
        return;
      }
      if (state.settings.restSeconds > 0) {
        startPhase("rest", state.round, state.settings.restSeconds, playCue);
      } else {
        startPhase("work", state.round + 1, state.settings.roundSeconds, playCue);
      }
      return;
    }

    if (state.phase === "rest") {
      startPhase("work", state.round + 1, state.settings.roundSeconds, playCue);
      return;
    }

    if (state.phase === "finished") {
      resetTimer();
    }
  }

  function finishWorkout(playCue = true) {
    state.running = false;
    stopLoops();
    releaseWakeLock();
    state.phase = "finished";
    state.phaseDurationMs = 1;
    state.remainingMs = 0;
    if (playCue) {
      audio.playBell(3);
    }
    renderRoundDots();
    render();
  }

  function tick() {
    if (!state.running) return;

    const now = Date.now();
    state.remainingMs = Math.max(0, state.phaseEndTime - now);
    const remainingSec = Math.ceil(state.remainingMs / 1000);

    // 10s (or configured) warning clapper during fight phase
    if (
      state.phase === "work" &&
      state.settings.warningSeconds > 0 &&
      state.settings.roundSeconds > state.settings.warningSeconds &&
      !state.warningPlayed &&
      state.remainingMs <= state.settings.warningSeconds * 1000 &&
      state.remainingMs > 0
    ) {
      state.warningPlayed = true;
      audio.playClapper();
    }

    // 3-2-1 countdown beeps during prep & rest
    if (
      (state.phase === "prep" || state.phase === "rest") &&
      remainingSec <= 3 &&
      remainingSec >= 1 &&
      state.lastCountdownSec !== remainingSec
    ) {
      state.lastCountdownSec = remainingSec;
      audio.playBeep(false);
    }

    if (state.remainingMs <= 0) {
      advancePhase(true);
      return;
    }

    render();
  }

  function startLoops() {
    stopLoops();
    const rafLoop = () => {
      if (!state.running) return;
      tick();
      state.rafId = requestAnimationFrame(rafLoop);
    };
    state.rafId = requestAnimationFrame(rafLoop);
    // Heartbeat fallback so audio cues fire reliably when tab is backgrounded
    state.intervalId = setInterval(tick, 120);
  }

  function stopLoops() {
    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    if (state.intervalId !== null) {
      clearInterval(state.intervalId);
      state.intervalId = null;
    }
  }

  function toggleStartPause() {
    audio.ensureContext();

    if (state.phase === "finished") {
      resetTimer();
    }

    if (state.running) {
      state.running = false;
      state.remainingMs = Math.max(0, state.phaseEndTime - Date.now());
      stopLoops();
      releaseWakeLock();
      render();
      return;
    }

    state.running = true;
    requestWakeLock();

    if (state.phase === "idle") {
      advancePhase(true);
    } else {
      state.phaseEndTime = Date.now() + state.remainingMs;
      render();
    }
    startLoops();
  }

  function resetTimer() {
    state.running = false;
    stopLoops();
    releaseWakeLock();
    state.phase = "idle";
    state.round = 1;
    state.phaseDurationMs = state.settings.roundSeconds * 1000;
    state.remainingMs = state.phaseDurationMs;
    state.warningPlayed = false;
    state.lastCountdownSec = null;
    renderRoundDots();
    render();
  }

  function skipPhase() {
    audio.ensureContext();
    if (state.phase === "idle") {
      startPhase("work", 1, state.settings.roundSeconds, state.running);
      if (state.running) state.phaseEndTime = Date.now() + state.remainingMs;
      return;
    }
    advancePhase(state.running);
  }

  // --- Rendering ---
  function getVisualPhase() {
    if (
      state.phase === "work" &&
      state.settings.warningSeconds > 0 &&
      state.settings.roundSeconds > state.settings.warningSeconds &&
      state.remainingMs <= state.settings.warningSeconds * 1000 &&
      state.remainingMs > 0
    ) {
      return "warning";
    }
    return state.phase;
  }

  function getPhaseLabel(visualPhase) {
    if (!state.running && state.phase !== "idle" && state.phase !== "finished") {
      return "PAUSED";
    }
    switch (visualPhase) {
      case "prep":
        return "GET READY";
      case "work":
        return "FIGHT";
      case "warning":
        return "LAST " + Math.ceil(state.remainingMs / 1000) + "S";
      case "rest":
        return "REST";
      case "finished":
        return "COMPLETE";
      default:
        return "READY";
    }
  }

  function renderRoundDots() {
    const total = state.settings.rounds;
    const container = dom.roundDots;
    container.innerHTML = "";
    container.classList.toggle("compact", total > 14);

    if (total > 36) {
      return;
    }

    const frag = document.createDocumentFragment();
    for (let i = 1; i <= total; i++) {
      const dot = document.createElement("span");
      dot.className = "round-dot";
      if (state.phase === "finished" || i < state.round) {
        dot.classList.add("completed");
      } else if (i === state.round && (state.phase === "work" || state.phase === "rest" || state.phase === "prep")) {
        dot.classList.add("active");
      }
      frag.appendChild(dot);
    }
    container.appendChild(frag);
  }

  function render() {
    const visualPhase = getVisualPhase();
    dom.body.dataset.phase = visualPhase;

    const displayedSeconds = state.phase === "finished" ? 0 : Math.ceil(state.remainingMs / 1000);
    const timeStr = formatMMSS(displayedSeconds);
    const badgeLabel = getPhaseLabel(visualPhase);

    dom.phaseBadge.textContent = badgeLabel;
    dom.timeDisplay.textContent = timeStr;
    dom.roundDisplay.textContent =
      state.phase === "finished"
        ? `${state.settings.rounds} / ${state.settings.rounds} ROUNDS DONE`
        : `ROUND ${state.round} / ${state.settings.rounds}`;

    const totalRemaining = getRemainingWorkoutSeconds();
    dom.subDisplay.textContent =
      state.phase === "idle"
        ? `Total: ${formatCompact(getTotalWorkoutSeconds())}`
        : state.phase === "finished"
          ? "Great work!"
          : `Remaining: ${formatCompact(totalRemaining)}`;

    // Progress ring
    let progress = 1;
    if (state.phase === "finished") {
      progress = 0;
    } else if (state.phase !== "idle" && state.phaseDurationMs > 0) {
      progress = clamp(state.remainingMs / state.phaseDurationMs, 0, 1);
    }
    dom.dialProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - progress));

    // Toggle button state
    dom.btnToggle.classList.toggle("is-running", state.running);
    if (state.running) {
      dom.btnToggleLabel.textContent = "Pause";
    } else if (state.phase === "finished") {
      dom.btnToggleLabel.textContent = "Restart";
    } else if (state.phase === "idle") {
      dom.btnToggleLabel.textContent = "Start";
    } else {
      dom.btnToggleLabel.textContent = "Resume";
    }

    // Mute button
    dom.btnMute.classList.toggle("is-muted", state.settings.muted);
    dom.btnMute.setAttribute("aria-pressed", String(state.settings.muted));

    // Browser tab title
    if (state.phase === "idle") {
      document.title = "Boxing Round Timer";
    } else if (state.phase === "finished") {
      document.title = "COMPLETE | Boxing Timer";
    } else {
      document.title = `${timeStr} • R${state.round} ${badgeLabel} | Boxing Timer`;
    }
  }

  function syncSettingsUI() {
    const s = state.settings;
    dom.inputRounds.value = s.rounds;
    dom.inputRoundMin.value = Math.floor(s.roundSeconds / 60);
    dom.inputRoundSec.value = s.roundSeconds % 60;
    dom.inputRestMin.value = Math.floor(s.restSeconds / 60);
    dom.inputRestSec.value = s.restSeconds % 60;
    dom.inputPrep.value = s.prepSeconds;
    dom.inputWarning.value = s.warningSeconds;

    dom.toggleBell.checked = s.bellEnabled;
    dom.toggleClapper.checked = s.clapperEnabled;
    dom.toggleCountdown.checked = s.countdownEnabled;
    dom.inputVolume.value = s.volume;
    dom.volumeValue.textContent = `${s.volume}%`;

    dom.presetBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.preset === s.activePreset);
    });

    dom.settingsSummary.textContent = `${s.rounds} ${s.rounds === 1 ? "round" : "rounds"} · ${formatCompact(
      s.roundSeconds
    )} fight · ${formatCompact(s.restSeconds)} rest · Total ${formatCompact(getTotalWorkoutSeconds(s))}`;
  }

  function applySettingsFromInputs(markCustom = true) {
    const rounds = clamp(parseInt(dom.inputRounds.value, 10) || 1, 1, 99);
    const rMin = clamp(parseInt(dom.inputRoundMin.value, 10) || 0, 0, 59);
    const rSec = clamp(parseInt(dom.inputRoundSec.value, 10) || 0, 0, 59);
    const roundSeconds = clamp(rMin * 60 + rSec, 5, 3599);

    const restMin = clamp(parseInt(dom.inputRestMin.value, 10) || 0, 0, 59);
    const restSec = clamp(parseInt(dom.inputRestSec.value, 10) || 0, 0, 59);
    const restSeconds = clamp(restMin * 60 + restSec, 0, 3599);

    const prepSeconds = clamp(parseInt(dom.inputPrep.value, 10) || 0, 0, 60);
    const warningSeconds = clamp(parseInt(dom.inputWarning.value, 10) || 0, 0, 60);

    state.settings.rounds = rounds;
    state.settings.roundSeconds = roundSeconds;
    state.settings.restSeconds = restSeconds;
    state.settings.prepSeconds = prepSeconds;
    state.settings.warningSeconds = warningSeconds;
    if (markCustom) {
      state.settings.activePreset = "custom";
    }

    saveSettings();
    syncSettingsUI();

    if (state.phase === "idle" || state.phase === "finished") {
      resetTimer();
    } else {
      renderRoundDots();
      render();
    }
  }

  function applyPreset(name) {
    const preset = PRESETS[name];
    if (!preset) return;
    Object.assign(state.settings, preset, { activePreset: name });
    saveSettings();
    syncSettingsUI();
    resetTimer();
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  function toggleSettingsPanel() {
    const collapsed = dom.body.classList.toggle("settings-collapsed");
    dom.btnSettingsToggle.setAttribute("aria-expanded", String(!collapsed));
  }

  // --- Event Listeners ---
  dom.btnToggle.addEventListener("click", toggleStartPause);
  dom.btnReset.addEventListener("click", resetTimer);
  dom.btnSkip.addEventListener("click", skipPhase);

  dom.btnMute.addEventListener("click", () => {
    state.settings.muted = !state.settings.muted;
    saveSettings();
    render();
  });

  dom.btnFullscreen.addEventListener("click", toggleFullscreen);
  document.addEventListener("fullscreenchange", () => {
    dom.body.classList.toggle("is-fullscreen", Boolean(document.fullscreenElement));
  });

  dom.btnSettingsToggle.addEventListener("click", toggleSettingsPanel);
  dom.btnSettingsClose.addEventListener("click", toggleSettingsPanel);

  dom.presetBtns.forEach((btn) => {
    btn.addEventListener("click", () => applyPreset(btn.dataset.preset));
  });

  dom.stepBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.step;
      const delta = parseInt(btn.dataset.delta, 10);
      if (target === "rounds") {
        dom.inputRounds.value = clamp((parseInt(dom.inputRounds.value, 10) || 1) + delta, 1, 99);
      } else if (target === "prep") {
        dom.inputPrep.value = clamp((parseInt(dom.inputPrep.value, 10) || 0) + delta, 0, 60);
      } else if (target === "warning") {
        dom.inputWarning.value = clamp((parseInt(dom.inputWarning.value, 10) || 0) + delta, 0, 60);
      }
      applySettingsFromInputs(true);
    });
  });

  [
    dom.inputRounds,
    dom.inputRoundMin,
    dom.inputRoundSec,
    dom.inputRestMin,
    dom.inputRestSec,
    dom.inputPrep,
    dom.inputWarning,
  ].forEach((input) => {
    input.addEventListener("change", () => applySettingsFromInputs(true));
  });

  dom.toggleBell.addEventListener("change", () => {
    state.settings.bellEnabled = dom.toggleBell.checked;
    saveSettings();
  });

  dom.toggleClapper.addEventListener("change", () => {
    state.settings.clapperEnabled = dom.toggleClapper.checked;
    saveSettings();
  });

  dom.toggleCountdown.addEventListener("change", () => {
    state.settings.countdownEnabled = dom.toggleCountdown.checked;
    saveSettings();
  });

  dom.inputVolume.addEventListener("input", () => {
    state.settings.volume = clamp(parseInt(dom.inputVolume.value, 10) || 0, 0, 100);
    dom.volumeValue.textContent = `${state.settings.volume}%`;
    if (state.settings.muted && state.settings.volume > 0) {
      state.settings.muted = false;
      render();
    }
    saveSettings();
  });

  dom.btnTestBell.addEventListener("click", () => {
    audio.ensureContext();
    audio.ringStrike(0, 1);
    flashBell();
  });

  dom.btnTestClapper.addEventListener("click", () => {
    audio.ensureContext();
    audio.clapperBurst();
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    const tag = e.target?.tagName?.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.code === "Space") {
      e.preventDefault();
      toggleStartPause();
    } else if (e.key === "r" || e.key === "R") {
      e.preventDefault();
      resetTimer();
    } else if (e.key === "n" || e.key === "N" || e.key === "ArrowRight") {
      e.preventDefault();
      skipPhase();
    } else if (e.key === "m" || e.key === "M") {
      e.preventDefault();
      state.settings.muted = !state.settings.muted;
      saveSettings();
      render();
    } else if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      toggleFullscreen();
    }
  });

  // Re-acquire wake lock when returning to tab while running
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.running) {
      requestWakeLock();
      tick();
    }
  });

  // --- Initialization ---
  dom.dialProgress.style.strokeDasharray = String(RING_CIRCUMFERENCE);
  dom.btnSettingsToggle.setAttribute("aria-expanded", "true");
  syncSettingsUI();
  resetTimer();
})();
