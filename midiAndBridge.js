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

const DEFAULT_MIDI_SETTINGS = {
  mode: 'auto',             // 'auto' | 'absolute' | 'relative'
  relativeFormat: 'auto',   // 'auto' | 'offset_binary' | 'twos_comp' | 'sign_bit'
  sensitivity: 1.0,         // 0.4 .. 3.0
  acceleration: true        // progressive speed curve for infinite encoders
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

    this.midiAccess = null;
    this.connectedDevices = [];
    this.isMidiConnected = false;
    this.scanPollTimer = null;
    this.midiSupported = typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';

    // Legacy compatibility flags (WebSockets disabled)
    this.isWsConnected = false;
    this.isTdDirectConnected = false;

    this.cb = {
      activity: options.onMidiActivity || (() => {}),
      midiStatus: options.onMidiStatusChange || (() => {}),
      wsStatus: options.onWsStatusChange || (() => {}),
      learned: options.onLearnAssigned || options.onMidiLearned || (() => {}),
      noteOn: options.onMidiNote || (() => {}),
      tdTx: options.onTdTx || (() => {}),
      tdFrame: options.onTdFrame || (() => {}),
      settingsChange: options.onMidiSettingsChange || (() => {})
    };

    this.loadStoredMappings();
    this.initWebMidi();
    this.startAutoScanLoop();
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

  // ------------------------------------------------------------ Auto-Conexión Web MIDI API
  async initWebMidi() {
    if (!this.midiSupported) {
      this.isMidiConnected = false;
      this.connectedDevices = [];
      this.cb.midiStatus({
        connected: false,
        supported: false,
        devices: [],
        message: 'MIDI: No soportado'
      });
      return false;
    }

    try {
      this.midiAccess = await navigator.requestMIDIAccess({ sysex: false });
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
      console.warn('[Web MIDI] Error o permiso pendiente inicializando Web MIDI:', err);
      this.isMidiConnected = false;
      this.connectedDevices = [];
      this.cb.midiStatus({
        connected: false,
        supported: true,
        devices: [],
        message: 'MIDI: Sin permiso'
      });
      return false;
    }
  }

  startAutoScanLoop() {
    if (this.scanPollTimer) clearInterval(this.scanPollTimer);
    this.scanPollTimer = setInterval(() => {
      if (!this.midiAccess && this.midiSupported) {
        this.initWebMidi();
      } else if (this.midiAccess) {
        this.bindMidiInputs();
      }
    }, 2500);
  }

  bindMidiInputs() {
    if (!this.midiAccess) return;
    const deviceNames = [];

    for (const input of this.midiAccess.inputs.values()) {
      if (input.state !== 'disconnected') {
        const rawName = (input.name || input.manufacturer || 'Controlador MIDI').replace(/\s+/g, ' ').trim();
        const parts = rawName.split(' ');
        const cleanName = (parts.length === 2 && parts[0].toLowerCase() === parts[1].toLowerCase())
          ? parts[0]
          : rawName;

        deviceNames.push(cleanName);

        if (typeof input.open === 'function' && input.connection !== 'open') {
          try { input.open().catch(() => {}); } catch (_) {}
        }

        input.onmidimessage = (event) => this.handleRawMidiMessage(event, cleanName);
      } else {
        input.onmidimessage = null;
      }
    }

    this.connectedDevices = deviceNames;
    this.isMidiConnected = deviceNames.length > 0;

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

  // ------------------------------------------------------------ Procesamiento de Mensajes MIDI
  handleRawMidiMessage(event, deviceName = 'MIDI USB') {
    const data = event && event.data;
    if (!data || data.length < 2) return;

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
    // Ignorar mensajes de reloj/sistema en tiempo real (0xF8..0xFF)
    if (status >= 0xf8) return;

    const command = status & 0xf0;
    const ccOrNote = data[1];
    const rawValue = data.length > 2 ? data[2] : 0;

    // 1. Control Change (0xB0 / 176..191 en cualquier canal MIDI 1..16)
    if (command === 0xb0) {
      const normalizedAbs = Math.max(0.0, Math.min(1.0, rawValue / 127.0));
      this.handleMidiCC(ccOrNote, normalizedAbs, deviceName, rawValue);
      return;
    }

    // 2. Note On (0x90) con velocidad > 0 para pads/botones
    if (command === 0x90 && rawValue > 0) {
      this.cb.noteOn(ccOrNote, rawValue, deviceName);
    }
  }

  // Helper de prueba rápida desde consola (simula un mensaje MIDI CC crudo de 7 bits 0..127)
  simulateCC(ccNumber, raw7Bit, deviceName = 'Simulador MIDI') {
    const cc = Math.max(0, Math.min(127, Math.round(Number(ccNumber))));
    const raw = Math.max(0, Math.min(127, Math.round(Number(raw7Bit))));
    this.handleRawMidiMessage({ data: new Uint8Array([0xb0, cc, raw]) }, deviceName);
  }

  // ------------------------------------------------------------ Registro de Perillas y Sliders (Parámetros)
  registerKnob(knob) {
    this.knobs.set(knob.id, knob);
    if (this.storedByTarget.has(knob.id)) {
      const cc = Number(this.storedByTarget.get(knob.id));
      knob.setMidiCC(cc);
      this.ccMap.set(cc, knob.id);
    } else if (knob.cc !== null && knob.cc !== undefined) {
      const cc = Number(knob.cc);
      if (!this.ccMap.has(cc)) {
        this.ccMap.set(cc, knob.id);
        knob.setMidiCC(cc);
      }
    }

    knob.onContextMenu = (instance) => {
      this.clearMapping(instance.id);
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
        this.clearMapping(param.id);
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
      const raw = localStorage.getItem(MIDI_MAPPINGS_KEY) || localStorage.getItem('vortex_udp_midi_mappings') || '[]';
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
      const arr = [];
      this.ccMap.forEach((targetId, cc) => arr.push({ targetId, knobId: targetId, cc: Number(cc) }));
      localStorage.setItem(MIDI_MAPPINGS_KEY, JSON.stringify(arr));
    } catch (e) {}
  }

  assignCC(targetOrId, ccNumber) {
    const cc = Number(ccNumber);
    const targetId = typeof targetOrId === 'string' ? targetOrId : (targetOrId && targetOrId.id);
    if (!targetId || Number.isNaN(cc)) return;

    const previousOwnerId = this.ccMap.get(cc);
    if (previousOwnerId && previousOwnerId !== targetId) {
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
      this.cb.learned({ id: knob.id, label: knob.label, channelName: knob.channelName, type: 'knob' }, cc);
    } else if (this.params.has(targetId)) {
      const param = this.params.get(targetId);
      param.cc = cc;
      param.isArmed = false;
      this.updateParamLearnButtonUI(param);
      this.saveMappings();
      this.cb.learned({ id: param.id, label: param.label, channelName: param.label, type: 'param' }, cc);
    }
  }

  clearMapping(targetOrId) {
    const targetId = typeof targetOrId === 'string' ? targetOrId : (targetOrId && targetOrId.id);
    if (!targetId) return;

    this.ccMap.forEach((existingId, cc) => {
      if (existingId === targetId) this.ccMap.delete(cc);
    });
    this.storedByTarget.delete(targetId);

    if (this.knobs.has(targetId)) {
      this.knobs.get(targetId).setMidiCC(null);
    }
    if (this.params.has(targetId)) {
      const param = this.params.get(targetId);
      param.cc = null;
      param.isArmed = false;
      this.updateParamLearnButtonUI(param);
    }
    this.saveMappings();
  }

  resetDefaultMappings() {
    try {
      localStorage.removeItem(MIDI_MAPPINGS_KEY);
      localStorage.removeItem('vortex_udp_midi_mappings');
    } catch (e) {}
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
  handleMidiCC(ccRaw, valueRaw, source = 'Web MIDI', raw7Bit = null) {
    const cc = Number(ccRaw);
    const fallbackNorm = Math.max(0.0, Math.min(1.0, Number(valueRaw)));
    if (Number.isNaN(cc) || Number.isNaN(fallbackNorm)) return;

    const raw7 = (raw7Bit !== null && raw7Bit !== undefined)
      ? Math.max(0, Math.min(127, Math.round(Number(raw7Bit))))
      : Math.round(fallbackNorm * 127);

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

    this.cb.activity({
      source,
      cc,
      value: finalNorm,
      raw: raw7,
      isRelative: decoded.isRelative,
      format: decoded.format,
      formatLabel: decoded.formatLabel,
      delta: decoded.delta,
      targetId: activeTargetId,
      targetLabel
    });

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

window.MidiAndBridgeController = MidiAndBridgeController;
