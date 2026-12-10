/**
 * VORTEX UNIVERSAL WEB MIDI ENGINE (navigator.requestMIDIAccess)
 *
 * - Compatible con GitHub Pages (HTTPS) y localhost, sin dependencias externas.
 * - Soporta potenciómetros absolutos (0..127) y los 3 formatos estándar de encoders
 *   infinitos / relativos:
 *     1. Offset Binary (centrado en 64): 65..127 (+), 63..0 (-)
 *     2. Complemento a 2 (centrado en 0/127): 1..63 (+), 127..65 (-)
 *     3. Sign-Bit: 1..63 (+), 65..127 (-val + 64)
 * - Auto-detección por CC anti-saltos + selector manual (Auto / Absoluto / Relativo + sub-formato).
 * - Curva de aceleración progresiva y sensibilidad configurable para encoders infinitos.
 * - Persistencia en localStorage de mapeos CC y preferencias MIDI.
 */

const MIDI_MAPPINGS_KEY = 'vortex_webmidi_cc_mappings_v1';
const MIDI_SETTINGS_KEY = 'vortex_webmidi_settings_v1';

const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function midiNoteToName(note) {
  const n = Math.max(0, Math.min(127, Math.round(Number(note) || 0)));
  const name = NOTE_NAMES_SHARP[n % 12];
  const octave = Math.floor(n / 12) - 2; // Ableton convention: C3 = 60, C1 = 36, C2 = 48
  return `${name}${octave}`;
}

const VALID_PITCH_TARGETS = ['off', 'hue', 'frequency', 'detail', 'displace', 'warpScale', 'chroma'];

const DEFAULT_MIDI_SETTINGS = {
  mode: 'auto',             // 'auto' | 'absolute' | 'relative'
  relativeFormat: 'auto',   // 'auto' | 'offset_binary' | 'twos_comp' | 'sign_bit'
  sensitivity: 1.0,         // 0.4 .. 3.0
  acceleration: true,       // progressive speed curve for infinite encoders
  // DAW / Ableton vs. Bio-Input routing isolation
  dawPort: 'all',           // 'all' or device cleanName
  dawChannel: 0,            // 0 = Omni, 1..16
  bioPort: 'all',           // 'all' or device cleanName
  bioChannel: 0,            // 0 = Omni, 1..16
  // Note FX, Melodic Modulation & MIDI Clock
  noteLearnMode: 'auto',    // 'auto' | 'gate' | 'trigger'
  pitchTarget: 'off',       // 'off' | 'hue' | 'frequency' | 'detail' | 'displace' | 'warpScale' | 'chroma'
  velImpactEnabled: false,  // Velocity -> impact envelope
  clockSyncEnabled: false   // 24 PPQN MIDI Clock Sync (0xF8 / 0xFA / 0xFB / 0xFC)
};

const FORMAT_LABELS = {
  absolute: 'ABS',
  offset_binary: 'REL · Offset 64',
  twos_comp: 'REL · Comp 2',
  sign_bit: 'REL · Sign-Bit'
};

class MidiAndBridgeController {
  constructor(options = {}) {
    this.knobs = new Map();            // knobId -> RotaryKnob
    this.params = new Map();           // paramId -> { id, label, element, learnBtn, min, max, step, onChange, cc }
    this.ccMap = new Map();            // cc (Number) -> targetId (knobId or paramId)
    this.storedByTarget = new Map();   // targetId -> cc (Number)
    this.ccStates = new Map();         // cc (Number) -> detector & timing state
    this.targetNormCache = new Map();  // targetId -> high-precision normalized [0..1]

    this.settings = { ...DEFAULT_MIDI_SETTINGS };
    this.loadSettings();

    this.isMidiLearnActive = false;
    this.armedKnob = null;
    this.armedParam = null;
    this.hasSavedCcSnapshot = false;

    this.midiAccess = null;
    this.connectedDevices = [];
    this.isMidiConnected = false;
    this.midiPermissionDenied = false;
    this.scanPollTimer = null;
    this.midiSupported = typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
    this.noteToName = midiNoteToName;

    // MIDI Clock (24 PPQN) state
    this.clockTimestamps = [];
    this.clockSmoothedBpm = null;
    this.clockTickCount = 0;
    this.clockActive = false;
    this.clockRunning = false;
    this.lastClockRealMs = 0;

    // Legacy compatibility flags (WebSockets disabled)
    this.isWsConnected = false;
    this.isTdDirectConnected = false;

    this.cb = {
      activity: options.onMidiActivity || (() => {}),
      midiStatus: options.onMidiStatusChange || (() => {}),
      wsStatus: options.onWsStatusChange || (() => {}),
      learned: options.onLearnAssigned || options.onMidiLearned || (() => {}),
      noteOn: options.onMidiNote || (() => {}),
      noteOff: options.onMidiNoteOff || (() => {}),
      noteEvent: options.onMidiNoteEvent || (() => {}),
      clockTick: options.onMidiClock || (() => {}),
      clockTransport: options.onMidiTransport || (() => {}),
      clockStatus: options.onMidiClockStatus || (() => {}),
      allNotesOff: options.onMidiAllNotesOff || (() => {}),
      rawMonitor: options.onMidiMonitor || (() => {}),
      mappingsChange: options.onMidiMappingsChange || (() => {}),
      tdTx: options.onTdTx || (() => {}),
      tdFrame: options.onTdFrame || (() => {}),
      settingsChange: options.onMidiSettingsChange || (() => {})
    };

    this.loadStoredMappings();
    this.initWebMidi();
    if (this.midiSupported) {
      this.startAutoScanLoop();
    }
  }

  // ------------------------------------------------------------ Settings & Persistence
  loadSettings() {
    try {
      const raw = localStorage.getItem(MIDI_SETTINGS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;

      if (['auto', 'absolute', 'relative'].includes(parsed.mode)) {
        this.settings.mode = parsed.mode;
      }
      if (['auto', 'offset_binary', 'twos_comp', 'sign_bit'].includes(parsed.relativeFormat)) {
        this.settings.relativeFormat = parsed.relativeFormat;
      }
      const sens = Number(parsed.sensitivity);
      if (Number.isFinite(sens)) {
        this.settings.sensitivity = Math.max(0.4, Math.min(3.0, sens));
      }
      if (typeof parsed.acceleration === 'boolean') {
        this.settings.acceleration = parsed.acceleration;
      }
      if (typeof parsed.dawPort === 'string' && parsed.dawPort.trim()) {
        this.settings.dawPort = parsed.dawPort.trim();
      }
      const dawCh = parseInt(parsed.dawChannel, 10);
      if (!Number.isNaN(dawCh) && dawCh >= 0 && dawCh <= 16) {
        this.settings.dawChannel = dawCh;
      }
      if (typeof parsed.bioPort === 'string' && parsed.bioPort.trim()) {
        this.settings.bioPort = parsed.bioPort.trim();
      }
      const bioCh = parseInt(parsed.bioChannel, 10);
      if (!Number.isNaN(bioCh) && bioCh >= 0 && bioCh <= 16) {
        this.settings.bioChannel = bioCh;
      }
      if (['auto', 'gate', 'trigger'].includes(parsed.noteLearnMode)) {
        this.settings.noteLearnMode = parsed.noteLearnMode;
      }
      if (VALID_PITCH_TARGETS.includes(parsed.pitchTarget)) {
        this.settings.pitchTarget = parsed.pitchTarget;
      }
      if (typeof parsed.velImpactEnabled === 'boolean') {
        this.settings.velImpactEnabled = parsed.velImpactEnabled;
      }
      if (typeof parsed.clockSyncEnabled === 'boolean') {
        this.settings.clockSyncEnabled = parsed.clockSyncEnabled;
      }
    } catch (e) {}
  }

  saveSettings() {
    try {
      localStorage.setItem(MIDI_SETTINGS_KEY, JSON.stringify(this.settings));
    } catch (e) {}
  }

  getSettings() {
    return { ...this.settings };
  }

  updateSettings(partial = {}) {
    let changed = false;
    if (partial.mode && ['auto', 'absolute', 'relative'].includes(partial.mode)) {
      if (this.settings.mode !== partial.mode) {
        this.settings.mode = partial.mode;
        changed = true;
      }
    }
    if (partial.relativeFormat && ['auto', 'offset_binary', 'twos_comp', 'sign_bit'].includes(partial.relativeFormat)) {
      if (this.settings.relativeFormat !== partial.relativeFormat) {
        this.settings.relativeFormat = partial.relativeFormat;
        changed = true;
      }
    }
    if (partial.sensitivity !== undefined) {
      const clamped = Math.max(0.4, Math.min(3.0, Number(partial.sensitivity) || 1.0));
      if (this.settings.sensitivity !== clamped) {
        this.settings.sensitivity = Number(clamped.toFixed(2));
        changed = true;
      }
    }
    if (partial.acceleration !== undefined) {
      const nextAccel = Boolean(partial.acceleration);
      if (this.settings.acceleration !== nextAccel) {
        this.settings.acceleration = nextAccel;
        changed = true;
      }
    }

    let dawFilterChanged = false;
    if (partial.dawPort !== undefined) {
      const nextDawPort = (typeof partial.dawPort === 'string' && partial.dawPort.trim()) ? partial.dawPort.trim() : 'all';
      if (this.settings.dawPort !== nextDawPort) {
        this.settings.dawPort = nextDawPort;
        changed = true;
        dawFilterChanged = true;
      }
    }
    if (partial.dawChannel !== undefined) {
      const nextDawCh = Math.max(0, Math.min(16, parseInt(partial.dawChannel, 10) || 0));
      if (this.settings.dawChannel !== nextDawCh) {
        this.settings.dawChannel = nextDawCh;
        changed = true;
        dawFilterChanged = true;
      }
    }
    if (partial.bioPort !== undefined) {
      const nextBioPort = (typeof partial.bioPort === 'string' && partial.bioPort.trim()) ? partial.bioPort.trim() : 'all';
      if (this.settings.bioPort !== nextBioPort) {
        this.settings.bioPort = nextBioPort;
        changed = true;
      }
    }
    if (partial.bioChannel !== undefined) {
      const nextBioCh = Math.max(0, Math.min(16, parseInt(partial.bioChannel, 10) || 0));
      if (this.settings.bioChannel !== nextBioCh) {
        this.settings.bioChannel = nextBioCh;
        changed = true;
      }
    }
    if (partial.noteLearnMode && ['auto', 'gate', 'trigger'].includes(partial.noteLearnMode)) {
      if (this.settings.noteLearnMode !== partial.noteLearnMode) {
        this.settings.noteLearnMode = partial.noteLearnMode;
        changed = true;
      }
    }
    if (partial.pitchTarget && VALID_PITCH_TARGETS.includes(partial.pitchTarget)) {
      if (this.settings.pitchTarget !== partial.pitchTarget) {
        this.settings.pitchTarget = partial.pitchTarget;
        changed = true;
      }
    }
    if (partial.velImpactEnabled !== undefined) {
      const nextVel = Boolean(partial.velImpactEnabled);
      if (this.settings.velImpactEnabled !== nextVel) {
        this.settings.velImpactEnabled = nextVel;
        changed = true;
      }
    }
    if (partial.clockSyncEnabled !== undefined) {
      const nextClk = Boolean(partial.clockSyncEnabled);
      if (this.settings.clockSyncEnabled !== nextClk) {
        this.settings.clockSyncEnabled = nextClk;
        changed = true;
        if (!nextClk) {
          this.resetClockState();
          this.cb.clockStatus({ active: false, bpm: null, running: false });
        }
      }
    }

    if (dawFilterChanged) {
      // Safe Gate FX release & clock window reset when switching DAW port/channel
      this.cb.allNotesOff({ reason: 'filter_change' });
      this.resetClockState();
    }

    if (changed) {
      this.saveSettings();
      // Reset auto-detection states when switching global mode/format so hardware is cleanly re-evaluated
      if (partial.mode || partial.relativeFormat) {
        this.ccStates.clear();
      }
      this.cb.settingsChange(this.getSettings());
    }
    return this.getSettings();
  }

  // ------------------------------------------------------------ Filtros de Puerto / Canal y MIDI Clock
  matchesDawPort(deviceName) {
    return !this.settings.dawPort || this.settings.dawPort === 'all' || this.settings.dawPort === deviceName;
  }

  matchesDawFilter(deviceName, channel) {
    return this.matchesDawPort(deviceName) && (!this.settings.dawChannel || this.settings.dawChannel === channel);
  }

  matchesBioFilter(deviceName, channel) {
    const portOk = !this.settings.bioPort || this.settings.bioPort === 'all' || this.settings.bioPort === deviceName;
    const chOk = !this.settings.bioChannel || this.settings.bioChannel === channel;
    return portOk && chOk;
  }

  isBioIsolated() {
    return (this.settings.bioPort && this.settings.bioPort !== 'all') || Boolean(this.settings.bioChannel);
  }

  resetClockState() {
    this.clockTimestamps = [];
    this.clockSmoothedBpm = null;
    this.clockTickCount = 0;
    this.clockActive = false;
    this.clockRunning = false;
    this.lastClockRealMs = 0;
  }

  // ------------------------------------------------------------ Auto-Conexión Web MIDI API
  async initWebMidi(isManualRescan = false) {
    if (!this.midiSupported) {
      this.isMidiConnected = false;
      this.connectedDevices = [];
      this.cb.midiStatus({
        connected: false,
        supported: false,
        devices: [],
        message: 'MIDI no disponible en este navegador — usa Chrome/Edge'
      });
      return false;
    }

    if (isManualRescan) {
      this.midiPermissionDenied = false;
    }

    try {
      this.midiAccess = await navigator.requestMIDIAccess({ sysex: false });
      this.midiPermissionDenied = false;
      this.midiAccess.onstatechange = () => {
        this.bindMidiInputs();
      };
      this.bindMidiInputs();

      // CoreMIDI en macOS puede terminar de poblar inputs unos ms después
      setTimeout(() => this.bindMidiInputs(), 150);
      setTimeout(() => this.bindMidiInputs(), 500);
      setTimeout(() => this.bindMidiInputs(), 1200);
      return true;
    } catch (err) {
      this.midiPermissionDenied = true;
      this.isMidiConnected = false;
      this.connectedDevices = [];
      this.cb.midiStatus({
        connected: false,
        supported: true,
        permissionDenied: true,
        devices: [],
        message: 'MIDI: Permiso pendiente'
      });
      return false;
    }
  }

  startAutoScanLoop() {
    if (!this.midiSupported) return;
    if (this.scanPollTimer) clearInterval(this.scanPollTimer);
    this.scanPollTimer = setInterval(() => {
      if (!this.midiAccess && this.midiSupported && !this.midiPermissionDenied) {
        this.initWebMidi();
      } else if (this.midiAccess) {
        this.bindMidiInputs();
      }
    }, 2500);
  }

  bindMidiInputs() {
    if (!this.midiAccess) return;
    const prevDevices = new Set(this.connectedDevices);
    const seen = new Set();
    const deviceNames = [];

    for (const input of this.midiAccess.inputs.values()) {
      if (input.state !== 'disconnected') {
        const rawName = (input.name || input.manufacturer || 'Controlador MIDI').replace(/\s+/g, ' ').trim();
        const parts = rawName.split(' ');
        const cleanName = (parts.length === 2 && parts[0].toLowerCase() === parts[1].toLowerCase())
          ? parts[0]
          : rawName;

        if (!seen.has(cleanName)) {
          seen.add(cleanName);
          deviceNames.push(cleanName);
        }

        if (typeof input.open === 'function' && input.connection !== 'open') {
          try { input.open().catch(() => {}); } catch (_) {}
        }

        input.onmidimessage = (event) => this.handleRawMidiMessage(event, cleanName);
      } else {
        input.onmidimessage = null;
      }
    }

    const disconnectedAny = [...prevDevices].some((name) => !seen.has(name));
    this.connectedDevices = deviceNames;
    this.isMidiConnected = deviceNames.length > 0;

    if (disconnectedAny) {
      // Safe release of held Gate FX if controller/virtual bus disconnects
      this.cb.allNotesOff({ reason: 'device_disconnect' });
      if (!this.isMidiConnected || (this.settings.dawPort !== 'all' && !seen.has(this.settings.dawPort))) {
        this.resetClockState();
        this.cb.clockStatus({ active: false, bpm: null, running: false });
      }
    }

    const shortDevice = deviceNames.length === 1
      ? deviceNames[0]
      : (deviceNames.length > 1 ? `${deviceNames[0]} +${deviceNames.length - 1}` : '');

    const statusSummary = this.isMidiConnected
      ? `MIDI: ${shortDevice}`
      : 'MIDI: Desconectado';

    this.cb.midiStatus({
      connected: this.isMidiConnected,
      supported: true,
      devices: deviceNames,
      message: statusSummary
    });
  }

  // ------------------------------------------------------------ Universal Relative / Absolute Decoder
  getOrCreateCcState(cc) {
    let st = this.ccStates.get(cc);
    if (!st) {
      st = {
        detectedFormat: null, // null | 'absolute' | 'offset_binary' | 'twos_comp' | 'sign_bit'
        history: [],
        lastTs: 0,
        lastRaw: null,
        seenLowTick: false,   // 1..15 (CW in 2C & Sign-Bit)
        seenHighTick: false,  // 113..127 (CCW in 2C)
        seenMidPlus: false,   // 65..79 (CW in Offset Binary or CCW in Sign-Bit)
        seenMidMinus: false,  // 49..63 (CCW in Offset Binary)
        absSweepScore: 0
      };
      this.ccStates.set(cc, st);
    }
    return st;
  }

  decodeRelativeDelta(raw, format) {
    if (format === 'offset_binary') {
      if (raw === 64) return 0;
      return raw - 64; // 65..127 -> +1..+63, 63..0 -> -1..-64
    }
    if (format === 'twos_comp') {
      if (raw === 0 || raw === 64) return 0;
      if (raw >= 1 && raw <= 63) return raw;       // +1..+63
      if (raw >= 65 && raw <= 127) return raw - 128; // -63..-1 (127 -> -1)
      return 0;
    }
    if (format === 'sign_bit') {
      if (raw === 0 || raw === 64) return 0;
      if (raw >= 1 && raw <= 63) return raw;         // +1..+63
      if (raw >= 65 && raw <= 127) return -(raw - 64); // -1..-63 (65 -> -1)
      return 0;
    }
    return 0;
  }

  computeRelativeNormDelta(rawDelta, dtMs) {
    const absDelta = Math.abs(rawDelta);
    if (absDelta === 0) return 0;

    const sens = this.settings.sensitivity || 1.0;
    // Fine slow step: ~0.75% per detent at sensitivity 1.0
    const baseStep = 0.0075 * sens;

    if (!this.settings.acceleration) {
      return Math.sign(rawDelta) * Math.min(0.18, baseStep * absDelta);
    }

    // Smooth progressive acceleration curve based on both encoder burst magnitude & turn speed
    let rateMult = 1.0;
    if (dtMs > 0 && dtMs < 14) rateMult = 3.5;
    else if (dtMs < 28) rateMult = 2.55;
    else if (dtMs < 52) rateMult = 1.75;
    else if (dtMs < 90) rateMult = 1.25;

    const magFactor = Math.pow(absDelta, 1.32);
    const step = Math.min(0.18, baseStep * magFactor * rateMult);
    return Math.sign(rawDelta) * step;
  }

  inferRelativeFormatFromState(st, raw) {
    if (st.seenHighTick) return 'twos_comp';
    if (st.seenLowTick && st.seenMidPlus && !st.seenMidMinus) return 'sign_bit';
    if (st.seenMidMinus) return 'offset_binary';
    if (raw >= 65 && raw <= 79) {
      return st.seenLowTick ? 'sign_bit' : 'offset_binary';
    }
    if (raw >= 1 && raw <= 15) return 'twos_comp';
    if (raw >= 49 && raw <= 63) return 'offset_binary';
    if (raw >= 113 && raw <= 127) return 'twos_comp';
    return 'twos_comp';
  }

  updateCcDetectionState(st, raw, now) {
    const prevRaw = st.lastRaw;

    if (raw >= 1 && raw <= 15) st.seenLowTick = true;
    else if (raw >= 113 && raw <= 127) st.seenHighTick = true;
    else if (raw >= 65 && raw <= 79) st.seenMidPlus = true;
    else if (raw >= 49 && raw <= 63) st.seenMidMinus = true;

    st.history.push({ raw, ts: now });
    if (st.history.length > 10) st.history.shift();

    // Check if value falls clearly in mid-bands that standard relative encoders never emit
    const inAbsoluteMidBand = (raw >= 18 && raw <= 46) || (raw >= 82 && raw <= 110);

    // Check smooth continuous sweep across recent history (hallmark of absolute potentiometers)
    let isSmoothSweep = false;
    if (st.history.length >= 4) {
      const recent = st.history.slice(-5);
      let monotonicDir = 0;
      let validMonotonic = true;
      let span = Math.abs(recent[recent.length - 1].raw - recent[0].raw);
      for (let i = 1; i < recent.length; i++) {
        const d = recent[i].raw - recent[i - 1].raw;
        if (d === 0 || Math.abs(d) > 10) {
          validMonotonic = false;
          break;
        }
        const dir = Math.sign(d);
        if (monotonicDir === 0) monotonicDir = dir;
        else if (dir !== monotonicDir) {
          validMonotonic = false;
          break;
        }
      }
      if (validMonotonic && span >= 8) {
        isSmoothSweep = true;
      }
    }

    if (inAbsoluteMidBand || isSmoothSweep) {
      st.absSweepScore = Math.min(10, st.absSweepScore + 2);
      st.detectedFormat = 'absolute';
      return;
    }

    if (prevRaw !== null) {
      const sameTick = (raw === prevRaw);

      // Two's complement signature: repeated 1..8 or 120..127, or wraparound jump 1 <-> 127
      if ((sameTick && (raw <= 8 || raw >= 120)) ||
          (prevRaw <= 10 && raw >= 118) ||
          (prevRaw >= 118 && raw <= 10)) {
        st.detectedFormat = (st.seenLowTick && st.seenMidPlus && !st.seenHighTick) ? 'sign_bit' : 'twos_comp';
        st.absSweepScore = 0;
        return;
      }

      // Sign-Bit signature: jumping between low positive ticks (1..15) and sign-bit negative ticks (65..79)
      if (st.seenLowTick && st.seenMidPlus && !st.seenHighTick && !st.seenMidMinus) {
        const jumpDiff = Math.abs(raw - prevRaw);
        if (jumpDiff >= 50 && jumpDiff <= 78) {
          st.detectedFormat = 'sign_bit';
          st.absSweepScore = 0;
          return;
        }
      }

      // Offset Binary signature: repeated 65..74 or 54..63, or oscillating across 64 (63 <-> 65)
      const isOffsetPair =
        (sameTick && ((raw >= 65 && raw <= 74) || (raw >= 54 && raw <= 63))) ||
        (prevRaw >= 65 && prevRaw <= 70 && raw >= 58 && raw <= 63) ||
        (prevRaw >= 58 && prevRaw <= 63 && raw >= 65 && raw <= 70);

      if (isOffsetPair) {
        if (st.seenLowTick && !st.seenMidMinus && raw >= 65) {
          st.detectedFormat = 'sign_bit';
        } else {
          st.detectedFormat = 'offset_binary';
        }
        st.absSweepScore = 0;
        return;
      }
    }
  }

  resolveTargetCurrentNorm(targetId) {
    let liveNorm = 0.5;
    let stepThreshold = 0.025;

    if (this.knobs.has(targetId)) {
      const knob = this.knobs.get(targetId);
      liveNorm = knob.getNormalized();
      const range = Math.max(0.0001, knob.max - knob.min);
      stepThreshold = Math.max(0.025, (knob.step / range) * 2.2);
    } else if (this.params.has(targetId)) {
      const param = this.params.get(targetId);
      const rawVal = param.element ? Number(param.element.value) : param.min;
      const range = Math.max(0.0001, param.max - param.min);
      liveNorm = Math.max(0, Math.min(1, (rawVal - param.min) / range));
      stepThreshold = Math.max(0.025, (param.step / range) * 2.2);
    }

    if (this.targetNormCache.has(targetId)) {
      const cached = this.targetNormCache.get(targetId);
      // If user moved knob with mouse / scene change / reset, resync cache smoothly
      if (Math.abs(cached - liveNorm) <= stepThreshold) {
        return cached;
      }
    }
    this.targetNormCache.set(targetId, liveNorm);
    return liveNorm;
  }

  decodeIncomingCC(cc, raw7Bit, currentNorm = 0.5) {
    const now = performance.now();
    const st = this.getOrCreateCcState(cc);
    const dtMs = st.lastTs > 0 ? (now - st.lastTs) : 999;

    const clampedRaw = Math.max(0, Math.min(127, Math.round(Number(raw7Bit))));
    const mode = this.settings.mode;
    const manualRelFmt = this.settings.relativeFormat;

    this.updateCcDetectionState(st, clampedRaw, now);
    st.lastTs = now;
    st.lastRaw = clampedRaw;

    // 1. Forced Absolute mode
    if (mode === 'absolute') {
      const norm = clampedRaw / 127.0;
      return {
        isRelative: false,
        format: 'absolute',
        formatLabel: FORMAT_LABELS.absolute,
        norm,
        delta: 0
      };
    }

    // 2. Forced Relative mode
    if (mode === 'relative') {
      const fmt = manualRelFmt !== 'auto'
        ? manualRelFmt
        : this.inferRelativeFormatFromState(st, clampedRaw);
      const rawDelta = this.decodeRelativeDelta(clampedRaw, fmt);
      const deltaNorm = this.computeRelativeNormDelta(rawDelta, dtMs);
      const norm = Math.max(0.0, Math.min(1.0, currentNorm + deltaNorm));
      return {
        isRelative: true,
        format: fmt,
        formatLabel: FORMAT_LABELS[fmt] || 'REL',
        norm,
        delta: rawDelta
      };
    }

    // 3. Auto mode (smart per-CC detection + anti-jump first tick protection)
    let effectiveFormat = st.detectedFormat;

    if (!effectiveFormat) {
      // First tick heuristic: avoid snapping a knob to 0% / 50% / 100% if an infinite encoder sends its first tick
      const absCandidate = clampedRaw / 127.0;
      const farFromCurrent = Math.abs(absCandidate - currentNorm) > 0.14;

      if (farFromCurrent && (clampedRaw === 1 || clampedRaw === 2 || clampedRaw === 126 || clampedRaw === 127)) {
        effectiveFormat = manualRelFmt !== 'auto' ? manualRelFmt : 'twos_comp';
      } else if (farFromCurrent && (clampedRaw === 63 || clampedRaw === 65)) {
        effectiveFormat = manualRelFmt !== 'auto' ? manualRelFmt : 'offset_binary';
      } else {
        effectiveFormat = 'absolute';
      }
    }

    if (effectiveFormat === 'absolute') {
      return {
        isRelative: false,
        format: 'absolute',
        formatLabel: FORMAT_LABELS.absolute,
        norm: clampedRaw / 127.0,
        delta: 0
      };
    }

    // If user specified a preferred relative sub-format while in Auto mode, honor it once relative is detected
    const resolvedRelFmt = (manualRelFmt !== 'auto') ? manualRelFmt : effectiveFormat;
    const rawDelta = this.decodeRelativeDelta(clampedRaw, resolvedRelFmt);
    const deltaNorm = this.computeRelativeNormDelta(rawDelta, dtMs);
    const norm = Math.max(0.0, Math.min(1.0, currentNorm + deltaNorm));

    return {
      isRelative: true,
      format: resolvedRelFmt,
      formatLabel: FORMAT_LABELS[resolvedRelFmt] || 'REL',
      norm,
      delta: rawDelta
    };
  }

  // ------------------------------------------------------------ Receptor de MIDI Clock (24 PPQN)
  handleMidiClockTick(event, deviceName = 'MIDI USB') {
    const rawTs = (event && typeof event.timeStamp === 'number' && event.timeStamp > 0)
      ? event.timeStamp
      : performance.now();

    this.lastClockRealMs = performance.now();

    if (this.clockTimestamps.length > 0) {
      const prevTs = this.clockTimestamps[this.clockTimestamps.length - 1];
      if (rawTs <= prevTs || (rawTs - prevTs) > 250) {
        this.clockTimestamps = [];
      }
    }

    this.clockTimestamps.push(rawTs);
    if (this.clockTimestamps.length > 49) {
      this.clockTimestamps.shift(); // Window up to 48 intervals (2 beats at 24 PPQN)
    }

    let rawBpm = null;
    const len = this.clockTimestamps.length;
    if (len >= 13) {
      const avgIntervalMs = (this.clockTimestamps[len - 1] - this.clockTimestamps[0]) / (len - 1);
      if (avgIntervalMs > 5 && avgIntervalMs < 200) {
        const instantBpm = Math.max(40, Math.min(240, 60000 / (avgIntervalMs * 24)));
        rawBpm = instantBpm;
        this.clockSmoothedBpm = this.clockSmoothedBpm === null
          ? instantBpm
          : (this.clockSmoothedBpm * 0.86 + instantBpm * 0.14);
        this.clockActive = true;
      }
    }

    const quarterPulse = (this.clockTickCount === 0);
    const tickInBeat = this.clockTickCount;
    this.clockTickCount = (this.clockTickCount + 1) % 24;

    if (this.clockActive && (quarterPulse || tickInBeat % 6 === 0)) {
      this.cb.clockTick({
        bpm: this.clockSmoothedBpm,
        rawBpm,
        quarterPulse,
        tickInBeat,
        deviceName,
        active: true
      });
    }
  }

  // ------------------------------------------------------------ Procesamiento de Mensajes MIDI
  handleRawMidiMessage(event, deviceName = 'MIDI USB') {
    const data = event && event.data;
    if (!data || data.length < 1) return;

    if (!this.isMidiConnected) {
      this.isMidiConnected = true;
      if (!this.connectedDevices.includes(deviceName)) {
        this.connectedDevices.push(deviceName);
      }
      this.cb.midiStatus({
        connected: true,
        supported: true,
        devices: this.connectedDevices,
        message: `MIDI: ${this.connectedDevices[0]}`
      });
    }

    const status = data[0];

    // System Real-Time (0xF8..0xFF): 1-byte messages, never logged to mini-monitor
    if (status >= 0xf8) {
      if (!this.matchesDawPort(deviceName)) return;

      if (status === 0xf8) {
        this.handleMidiClockTick(event, deviceName);
      } else if (status === 0xfa) {
        this.clockTickCount = 0;
        this.clockTimestamps = [];
        this.clockRunning = true;
        this.lastClockRealMs = performance.now();
        this.cb.clockTransport({ type: 'start', deviceName });
      } else if (status === 0xfb) {
        this.clockRunning = true;
        this.lastClockRealMs = performance.now();
        this.cb.clockTransport({ type: 'continue', deviceName });
      } else if (status === 0xfc) {
        this.clockRunning = false;
        this.cb.allNotesOff({ reason: 'midi_stop', deviceName });
        this.cb.clockTransport({ type: 'stop', deviceName });
      }
      return;
    }

    if (data.length < 2) return;

    const command = status & 0xf0;
    const channel = (status & 0x0f) + 1;
    const data1 = data[1];
    const data2 = data.length > 2 ? data[2] : 0;

    const matchesDaw = this.matchesDawFilter(deviceName, channel);
    const matchesBio = this.matchesBioFilter(deviceName, channel);

    // 1. Control Change (0xB0 / 176..191 en canales MIDI 1..16)
    if (command === 0xb0) {
      if ((data1 === 123 || data1 === 120) && matchesDaw) {
        this.cb.allNotesOff({ reason: `cc${data1}`, channel, deviceName });
        this.cb.rawMonitor({
          type: 'cc',
          cc: data1,
          raw: data2,
          channel,
          deviceName,
          label: 'All Notes Off'
        });
        return;
      }
      const normalizedAbs = Math.max(0.0, Math.min(1.0, data2 / 127.0));
      this.handleMidiCC(data1, normalizedAbs, deviceName, data2, { channel, matchesDaw, matchesBio });
      return;
    }

    // 2. Note On (0x90, vel > 0)
    if (command === 0x90 && data2 > 0) {
      const payload = {
        isNoteOn: true,
        note: data1,
        noteName: midiNoteToName(data1),
        velocity: data2,
        channel,
        deviceName,
        matchesDaw,
        matchesBio
      };
      this.cb.rawMonitor({ type: 'note_on', ...payload });
      this.cb.noteEvent(payload);
      this.cb.noteOn(data1, data2, deviceName, payload);
      return;
    }

    // 3. Note Off (0x80 o 0x90 con vel = 0)
    if (command === 0x80 || (command === 0x90 && data2 === 0)) {
      const payload = {
        isNoteOn: false,
        note: data1,
        noteName: midiNoteToName(data1),
        velocity: 0,
        channel,
        deviceName,
        matchesDaw,
        matchesBio
      };
      this.cb.rawMonitor({ type: 'note_off', ...payload });
      this.cb.noteEvent(payload);
      this.cb.noteOff(data1, 0, deviceName, payload);
    }
  }

  // Helpers de prueba rápida desde consola
  simulateCC(ccNumber, raw7Bit, deviceName = 'Simulador MIDI', channel = 1) {
    const cc = Math.max(0, Math.min(127, Math.round(Number(ccNumber))));
    const raw = Math.max(0, Math.min(127, Math.round(Number(raw7Bit))));
    const ch = Math.max(1, Math.min(16, parseInt(channel, 10) || 1)) - 1;
    this.handleRawMidiMessage({ data: new Uint8Array([0xb0 | ch, cc, raw]) }, deviceName);
  }

  simulateNote(noteNumber, velocity = 110, channel = 1, deviceName = 'Simulador MIDI') {
    const note = Math.max(0, Math.min(127, Math.round(Number(noteNumber))));
    const vel = Math.max(0, Math.min(127, Math.round(Number(velocity))));
    const ch = Math.max(1, Math.min(16, parseInt(channel, 10) || 1)) - 1;
    const status = vel > 0 ? (0x90 | ch) : (0x80 | ch);
    this.handleRawMidiMessage({ data: new Uint8Array([status, note, vel]) }, deviceName);
  }

  simulateClockByte(byteVal, deviceName = 'Simulador MIDI', timeStamp = performance.now()) {
    const b = Number(byteVal) & 0xff;
    this.handleRawMidiMessage({ data: new Uint8Array([b]), timeStamp }, deviceName);
  }

  // ------------------------------------------------------------ Registro de Perillas y Sliders (Parámetros)
  registerKnob(knob) {
    this.knobs.set(knob.id, knob);
    if (this.storedByTarget.has(knob.id)) {
      const cc = Number(this.storedByTarget.get(knob.id));
      knob.setMidiCC(cc);
      this.ccMap.set(cc, knob.id);
    } else if (this.hasSavedCcSnapshot) {
      knob.setMidiCC(null);
    } else if (knob.cc !== null && knob.cc !== undefined) {
      const cc = Number(knob.cc);
      if (!this.ccMap.has(cc)) {
        this.ccMap.set(cc, knob.id);
        knob.setMidiCC(cc);
      }
    }

    knob.onContextMenu = (instance) => {
      const removed = this.clearMapping(instance.id);
      if (removed) {
        this.cb.mappingsChange({ action: 'unbind_context', targetId: instance.id, label: instance.label });
      }
    };
  }

  registerParameter(config) {
    if (!config || !config.id) return null;
    const param = {
      id: config.id,
      label: config.label || config.id,
      element: config.element || null,
      learnBtn: config.learnBtn || null,
      min: config.min !== undefined ? Number(config.min) : 0.0,
      max: config.max !== undefined ? Number(config.max) : 1.0,
      step: config.step !== undefined ? Number(config.step) : 0.01,
      cc: config.cc !== undefined && config.cc !== null ? Number(config.cc) : null,
      isArmed: false,
      onChange: config.onChange || (() => {})
    };

    if (this.storedByTarget.has(param.id)) {
      const storedCc = Number(this.storedByTarget.get(param.id));
      param.cc = storedCc;
      this.ccMap.set(storedCc, param.id);
    } else if (param.cc !== null && !this.ccMap.has(param.cc)) {
      this.ccMap.set(param.cc, param.id);
    }

    this.params.set(param.id, param);
    this.updateParamLearnButtonUI(param);

    if (param.learnBtn) {
      param.learnBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.armParameterForMidi(param.id);
      });
      param.learnBtn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const removed = this.clearMapping(param.id);
        if (removed) {
          this.cb.mappingsChange({ action: 'unbind_context', targetId: param.id, label: param.label });
        }
      });
    }

    return param;
  }

  updateParamLearnButtonUI(param) {
    if (!param || !param.learnBtn) return;
    const btn = param.learnBtn;
    if (param.isArmed) {
      btn.classList.add('armed');
      btn.classList.remove('mapped');
      btn.textContent = 'CC...';
    } else if (param.cc !== null && param.cc !== undefined) {
      btn.classList.remove('armed');
      btn.classList.add('mapped');
      btn.textContent = `CC ${param.cc}`;
    } else {
      btn.classList.remove('armed', 'mapped');
      btn.textContent = 'Learn';
    }
  }

  // ------------------------------------------------------------ Persistencia de Mapeos MIDI CC
  loadStoredMappings() {
    try {
      const rawNew = localStorage.getItem(MIDI_MAPPINGS_KEY);
      const rawLegacy = localStorage.getItem('vortex_udp_midi_mappings');
      if (rawNew !== null) {
        this.hasSavedCcSnapshot = true;
      }
      const raw = rawNew !== null ? rawNew : (rawLegacy || '[]');
      const stored = JSON.parse(raw);
      if (Array.isArray(stored)) {
        stored.forEach(({ targetId, knobId, cc }) => {
          const id = targetId || knobId;
          if (id && cc !== null && cc !== undefined) {
            this.storedByTarget.set(id, Number(cc));
            this.ccMap.set(Number(cc), id);
          }
        });
      }
    } catch (e) {}
  }

  saveMappings() {
    try {
      this.hasSavedCcSnapshot = true;
      const arr = [];
      this.ccMap.forEach((targetId, cc) => arr.push({ targetId, knobId: targetId, cc: Number(cc) }));
      localStorage.setItem(MIDI_MAPPINGS_KEY, JSON.stringify(arr));
      localStorage.removeItem('vortex_udp_midi_mappings');
    } catch (e) {}
  }

  getActiveCcMappings() {
    const list = [];
    this.ccMap.forEach((targetId, cc) => {
      if (this.knobs.has(targetId)) {
        list.push({ targetId, label: this.knobs.get(targetId).label || targetId, cc: Number(cc), type: 'knob' });
      } else if (this.params.has(targetId)) {
        list.push({ targetId, label: this.params.get(targetId).label || targetId, cc: Number(cc), type: 'param' });
      }
    });
    list.sort((a, b) => a.cc - b.cc);
    return list;
  }

  assignCC(targetOrId, ccNumber) {
    const cc = Number(ccNumber);
    const targetId = typeof targetOrId === 'string' ? targetOrId : (targetOrId && targetOrId.id);
    if (!targetId || Number.isNaN(cc)) return;

    const previousOwnerId = this.ccMap.get(cc);
    if (previousOwnerId && previousOwnerId !== targetId) {
      this.storedByTarget.delete(previousOwnerId);
      if (this.knobs.has(previousOwnerId)) {
        this.knobs.get(previousOwnerId).setMidiCC(null);
      }
      if (this.params.has(previousOwnerId)) {
        const prevParam = this.params.get(previousOwnerId);
        prevParam.cc = null;
        this.updateParamLearnButtonUI(prevParam);
      }
    }

    this.ccMap.forEach((existingTargetId, existingCc) => {
      if (existingTargetId === targetId) this.ccMap.delete(existingCc);
    });

    this.ccMap.set(cc, targetId);
    this.storedByTarget.set(targetId, cc);

    if (this.knobs.has(targetId)) {
      const knob = this.knobs.get(targetId);
      knob.setMidiCC(cc);
      this.saveMappings();
      this.cb.mappingsChange({ action: 'assign', targetId: knob.id, cc });
      this.cb.learned({ id: knob.id, label: knob.label, channelName: knob.channelName, type: 'knob' }, cc);
    } else if (this.params.has(targetId)) {
      const param = this.params.get(targetId);
      param.cc = cc;
      param.isArmed = false;
      this.updateParamLearnButtonUI(param);
      this.saveMappings();
      this.cb.mappingsChange({ action: 'assign', targetId: param.id, cc });
      this.cb.learned({ id: param.id, label: param.label, channelName: param.label, type: 'param' }, cc);
    }
  }

  clearMapping(targetOrId) {
    const targetId = typeof targetOrId === 'string' ? targetOrId : (targetOrId && targetOrId.id);
    if (!targetId) return false;

    let hadMapping = this.storedByTarget.has(targetId);
    this.ccMap.forEach((existingId, cc) => {
      if (existingId === targetId) {
        this.ccMap.delete(cc);
        hadMapping = true;
      }
    });
    this.storedByTarget.delete(targetId);

    if (this.armedKnob && this.armedKnob.id === targetId) {
      this.armedKnob.setArmed(false);
      this.armedKnob = null;
    }
    if (this.armedParam && this.armedParam.id === targetId) {
      this.armedParam.isArmed = false;
      this.armedParam = null;
    }

    if (this.knobs.has(targetId)) {
      const knob = this.knobs.get(targetId);
      if (knob.cc !== null && knob.cc !== undefined) hadMapping = true;
      knob.setMidiCC(null);
    }
    if (this.params.has(targetId)) {
      const param = this.params.get(targetId);
      if (param.cc !== null && param.cc !== undefined) hadMapping = true;
      param.cc = null;
      param.isArmed = false;
      this.updateParamLearnButtonUI(param);
    }
    this.saveMappings();
    this.cb.mappingsChange({ action: 'clear', targetId });
    return hadMapping;
  }

  clearAllMappings() {
    this.ccMap.clear();
    this.storedByTarget.clear();
    this.ccStates.clear();
    this.targetNormCache.clear();
    this.hasSavedCcSnapshot = true;
    this.disarmAllTargets();

    this.knobs.forEach((knob) => {
      knob.setMidiCC(null);
    });
    this.params.forEach((param) => {
      param.cc = null;
      param.isArmed = false;
      this.updateParamLearnButtonUI(param);
    });
    this.saveMappings();
    this.cb.allNotesOff({ reason: 'clear_all_mappings' });
    this.cb.mappingsChange({ action: 'clear_all' });
  }

  resetDefaultMappings() {
    try {
      localStorage.removeItem(MIDI_MAPPINGS_KEY);
      localStorage.removeItem('vortex_udp_midi_mappings');
    } catch (e) {}
    this.hasSavedCcSnapshot = false;
    this.ccMap.clear();
    this.storedByTarget.clear();
    this.ccStates.clear();
    this.targetNormCache.clear();

    const defaultMap = {
      frequency: 1,
      detail: 2,
      speed: 3,
      displace: 4,
      warpScale: 5,
      audioDepth: 6,
      feedback: 7,
      chroma: 8,
      hue: 9,
      kaleido: 10,
      mirrorAngle: 11,
      bpm: 12,
      camOrbit: 13,
      camZoom: 14
    };

    let fallbackIdx = 15;
    this.knobs.forEach((knob) => {
      const cc = defaultMap[knob.id] !== undefined ? defaultMap[knob.id] : fallbackIdx++;
      this.ccMap.set(cc, knob.id);
      knob.setMidiCC(cc);
    });
    this.params.forEach((param) => {
      param.cc = null;
      param.isArmed = false;
      this.updateParamLearnButtonUI(param);
    });
    this.cb.mappingsChange({ action: 'reset_defaults' });
  }

  // ------------------------------------------------------------ Sistema MIDI Learn (Perillas + Sliders)
  disarmAllTargets() {
    if (this.armedKnob) {
      this.armedKnob.setArmed(false);
      this.armedKnob = null;
    }
    if (this.armedParam) {
      this.armedParam.isArmed = false;
      this.updateParamLearnButtonUI(this.armedParam);
      this.armedParam = null;
    }
  }

  toggleMidiLearn(force = null) {
    this.isMidiLearnActive = force !== null ? force : !this.isMidiLearnActive;
    if (!this.isMidiLearnActive) {
      this.disarmAllTargets();
    }
    document.body.classList.toggle('midi-learn-active', this.isMidiLearnActive);
    return this.isMidiLearnActive;
  }

  armKnobForMidi(knob, forceDirectLearn = false) {
    if (!this.isMidiLearnActive && !forceDirectLearn) return;
    if (forceDirectLearn) {
      this.isMidiLearnActive = true;
      document.body.classList.add('midi-learn-active');
    }

    const wasSameKnob = this.armedKnob === knob;
    this.disarmAllTargets();

    if (!wasSameKnob && knob) {
      this.armedKnob = knob;
      knob.setArmed(true);
    } else if (wasSameKnob && forceDirectLearn) {
      this.isMidiLearnActive = false;
      document.body.classList.remove('midi-learn-active');
    }
  }

  armParameterForMidi(paramId) {
    const param = this.params.get(paramId);
    if (!param) return false;

    const wasArmed = param.isArmed && this.armedParam === param;
    this.disarmAllTargets();

    if (wasArmed) {
      this.isMidiLearnActive = false;
      document.body.classList.remove('midi-learn-active');
      return false;
    }

    this.isMidiLearnActive = true;
    document.body.classList.add('midi-learn-active');
    param.isArmed = true;
    this.armedParam = param;
    this.updateParamLearnButtonUI(param);
    return true;
  }

  applyNormalizedToParam(param, normValue, source = 'midi') {
    if (!param) return;
    const clampedNorm = Math.max(0.0, Math.min(1.0, Number(normValue)));
    const rawScaled = param.min + clampedNorm * (param.max - param.min);
    const stepped = param.step ? Math.round(rawScaled / param.step) * param.step : rawScaled;
    const finalVal = Number(stepped.toFixed(4));

    if (param.element) {
      param.element.value = String(finalVal);
      param.element.dispatchEvent(new Event('input', { bubbles: true }));
    }
    param.onChange(finalVal, clampedNorm, param, source);
  }

  // ------------------------------------------------------------ Ruteo de CC Entrante (Universal)
  handleMidiCC(ccRaw, valueRaw, source = 'Web MIDI', raw7Bit = null, meta = {}) {
    const cc = Number(ccRaw);
    const fallbackNorm = Math.max(0.0, Math.min(1.0, Number(valueRaw)));
    if (Number.isNaN(cc) || Number.isNaN(fallbackNorm)) return;

    const channel = meta.channel || 1;
    const matchesDaw = meta.matchesDaw !== undefined ? Boolean(meta.matchesDaw) : true;
    const matchesBio = meta.matchesBio !== undefined ? Boolean(meta.matchesBio) : true;

    const raw7 = (raw7Bit !== null && raw7Bit !== undefined)
      ? Math.max(0, Math.min(127, Math.round(Number(raw7Bit))))
      : Math.round(fallbackNorm * 127);

    // If CC does not match DAW filter, forward strictly to Bio-Input / monitor without touching knobs or MIDI Learn
    if (!matchesDaw) {
      const bioPayload = {
        source,
        deviceName: source,
        channel,
        matchesDaw: false,
        matchesBio,
        cc,
        value: fallbackNorm,
        raw: raw7,
        isRelative: false,
        format: 'absolute',
        formatLabel: FORMAT_LABELS.absolute,
        delta: 0,
        targetId: null,
        targetLabel: matchesBio ? 'Bio-Input' : null
      };
      this.cb.rawMonitor({ type: 'cc', ...bioPayload });
      this.cb.activity(bioPayload);
      return;
    }

    // Determinar el target actual (si estamos en Learn o mapeo normal)
    let activeTargetId = null;
    if (this.armedParam) activeTargetId = this.armedParam.id;
    else if (this.armedKnob) activeTargetId = this.armedKnob.id;
    else activeTargetId = this.ccMap.get(cc) || null;

    const currentNorm = activeTargetId ? this.resolveTargetCurrentNorm(activeTargetId) : fallbackNorm;
    const decoded = this.decodeIncomingCC(cc, raw7, currentNorm);
    const finalNorm = decoded.norm;

    if (activeTargetId) {
      this.targetNormCache.set(activeTargetId, finalNorm);
    }

    let targetLabel = null;
    if (activeTargetId) {
      if (this.knobs.has(activeTargetId)) targetLabel = this.knobs.get(activeTargetId).label;
      else if (this.params.has(activeTargetId)) targetLabel = this.params.get(activeTargetId).label;
    }

    const activityPayload = {
      source,
      deviceName: source,
      channel,
      matchesDaw: true,
      matchesBio,
      cc,
      value: finalNorm,
      raw: raw7,
      isRelative: decoded.isRelative,
      format: decoded.format,
      formatLabel: decoded.formatLabel,
      delta: decoded.delta,
      targetId: activeTargetId,
      targetLabel
    };

    this.cb.rawMonitor({ type: 'cc', ...activityPayload });
    this.cb.activity(activityPayload);

    // a) Si hay un Slider/Parámetro esperando MIDI Learn
    if (this.armedParam) {
      const targetParam = this.armedParam;
      this.armedParam = null;
      targetParam.isArmed = false;
      this.isMidiLearnActive = false;
      document.body.classList.remove('midi-learn-active');
      this.assignCC(targetParam.id, cc);
      this.applyNormalizedToParam(targetParam, finalNorm, source);
      return;
    }

    // b) Si hay una Perilla (Knob) esperando MIDI Learn
    if (this.armedKnob) {
      const targetKnob = this.armedKnob;
      this.armedKnob = null;
      targetKnob.setArmed(false);
      this.isMidiLearnActive = false;
      document.body.classList.remove('midi-learn-active');
      this.assignCC(targetKnob.id, cc);
      targetKnob.setNormalized(finalNorm, true, source);
      return;
    }

    // c) Modo normal: aplicar al control mapeado
    if (!activeTargetId) return;

    if (this.knobs.has(activeTargetId)) {
      this.knobs.get(activeTargetId).setNormalized(finalNorm, true, source);
    } else if (this.params.has(activeTargetId)) {
      this.applyNormalizedToParam(this.params.get(activeTargetId), finalNorm, source);
    }
  }

  // Métodos de compatibilidad sin operación de red (WebSockets eliminados)
  connectWebSocket() {}
  send() {}
  sendTdControl(payload) { this.cb.tdTx({ type: 'td_control', ...payload }); }
  sendTdTrigger(payload) { this.cb.tdTx({ type: 'td_trigger', ...payload }); }
  sendTdMedia(payload) { this.cb.tdTx({ type: 'td_media', ...payload }); }
  sendTdAudio() {}
}

MidiAndBridgeController.noteToName = midiNoteToName;
if (typeof window !== 'undefined') {
  window.MidiAndBridgeController = MidiAndBridgeController;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidiAndBridgeController;
}
