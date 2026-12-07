/**
 * VORTEX THREE.JS ENGINE — 4 GPU-First + Art-Directed 3D Worlds + Live 3D Kinetic Typography
 *
 *   0 ('aquarium')  : Ocean Diver 3D (Visor de Buzo HUD + God Rays + Caustic Seabed + 4 Whales + 12 Sharks + 14 Mantas + 360 Fish + GPU Medusas)
 *   1 ('cyber')     : Endless Drive 3D (1st-Person HD Cabin w/ FFT Radio & Pendulum Amulet + Open Panorama Valley + 4 Full Biomes + 95m Walking Titan)
 *   2 ('mycelium')  : Bio-Terra 3D (15 Sculpted Floating Islands + Bioluminescent Veins + Crystal Roots + Fractal Lotus + Luminous Waterfalls & Pollinators)
 *   3 ('cathedral') : Odisea Espacial (Cosmos) (Astronaut Helmet HUD + Curved Nebula/Aurora Voyages + 4 Cosmic Sectors + UFOs & Alternating Mothership/Leviathan)
 *
 * Performance & WebGL Protections:
 * - Fixed 960x540 internal canvas uploaded as a WebGL texture into VisualEngine.
 * - Two-pass HUD rendering (hudScene + hudCamera + clearDepth) -> zero fog attenuation, zero near clipping, zero world penetration.
 * - frustumCulled = false on all GPU-displaced meshes/instances/points; camera.far = 1200.
 * - Roadway separated from carved valley (y = -0.35 terrain vs y = 0.0 road + polygonOffset) -> zero Z-fighting.
 * - Clamped gl_PointSize on all point clouds + WebGL1/WebGL2 safe derivatives.
 */

const VORTEX_3D_PALETTES = [
  // 0: Original (Abyssal Blue -> Cyan -> Emerald -> Glacial Mist)
  { bg: 0x030a17, primary: 0x06b6d4, secondary: 0x10b981, accent: 0xc8f6ff },
  // 1: Cyberpunk (Obsidian -> Electric Pink -> Ultraviolet -> Neon Cyan)
  { bg: 0x070314, primary: 0xec4899, secondary: 0x8b5cf6, accent: 0x00f5ff },
  // 2: Infrared (Thermal Void -> Crimson -> Incandescent Orange -> Warm Gold)
  { bg: 0x0a0308, primary: 0xe11d48, secondary: 0xf97316, accent: 0xfde047 },
  // 3: Monochrome (Ink Black -> Slate -> Silver -> Platinum White)
  { bg: 0x050608, primary: 0x64748b, secondary: 0xcbd5e1, accent: 0xf8fafc }
];

const VORTEX_3D_BIOMES = [
  ['Fosa Abisal', 'Arrecife Bioluminiscente', 'Corriente Pelágica'],
  ['Costa Tropical', 'Valle Volcánico', 'Metrópolis Cyber', 'Desierto Rojo'],
  ['Archipiélago Esmeralda', 'Santuario Cristalino', 'Islas Bioluminiscentes'],
  ['Nebulosa Aurora', 'Cinturón Asteroides', 'Horizonte de Eventos', 'Sistema Binario']
];

const VORTEX_GLSL_COMMON = `
  float vHash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vNoise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = vHash21(i);
    float b = vHash21(i + vec2(1.0, 0.0));
    float c = vHash21(i + vec2(0.0, 1.0));
    float d = vHash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }
  float vFbm4(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += a * vNoise2D(p);
      p = rot * p * 2.04 + vec2(17.1, 31.7);
      a *= 0.5;
    }
    return v;
  }
  vec3 vFogBlend(vec3 col, vec3 fogCol, float dist, float density) {
    float d = max(0.0, dist * density);
    float f = 1.0 - exp(-d * d);
    return mix(col, fogCol, clamp(f, 0.0, 1.0));
  }
  vec2 vDriveBend(float worldZ, float camZ, float c1, float c2, float s1, float s2) {
    float dz = max(0.0, camZ - worldZ);
    float d = dz / 220.0;
    float bx = c1 * d * d * 58.0 + sin(min(1.5, d) * 3.14159) * c2 * 14.0;
    float by = s1 * d * d * 22.0 + sin(min(1.5, d) * 3.14159) * s2 * 6.5;
    return vec2(bx, by);
  }
`;

class ThreeVisualEngine {
  constructor(options = {}) {
    this.width = options.width || 960;
    this.height = options.height || 540;
    this.onCameraReset = options.onCameraReset || null;

    this.canvas = document.createElement('canvas');
    this.canvas.width = this.width;
    this.canvas.height = this.height;

    this.ok = false;
    this.active = false;
    this.autoFlight = true;
    this.worldIndex = 0;
    this.worldKeys = ['aquarium', 'cyber', 'mycelium', 'cathedral'];
    this.worldNames = [
      'Aquarium 3D',
      'Endless Drive 3D',
      'Bio-Terra 3D',
      'Odisea Espacial (Cosmos)'
    ];
    this.worldBiomes = [0, 0, 0, 0];
    this.worldBiomeSmooth = [0, 0, 0, 0];
    this.biomeCatalog = VORTEX_3D_BIOMES;
    this.steerInput = 0;
    this.lastRoadSpawnTime = -10;

    this.time = 0;
    this.flightPhase = 0;
    this.smoothEnergy = 0;
    this.prevBass = 0;
    this.bioValue = 0;
    this.bioDelta = 0;
    this.bioPulse = 0;
    this._smoothAudio = { bass: 0, mid: 0, treble: 0, beat: 0 };
    this._fallbackSpec16 = new Array(16).fill(0);
    this._smoothRoll = 0;
    this._lastFov = 60;
    this._lastHudFov = 60;
    this._driveHeadYaw = 0;
    this._driveHeadPitch = 0;
    this._driveChassisRoll = 0;
    this._cosmosHeadYaw = 0;
    this._cosmosHeadPitch = 0;
    this._cosmosRoll = 0;
    this.lastShockTime = -10;
    this.lastOrbSpawnTime = -10;
    this.lastImpulseSpawnTime = -10;
    this.shockwaveProgress = 1.0;
    this.shockIntensity = 0.0;

    // Weather API modulation state
    this.weatherMod = {
      active: false,
      temp: 22,
      wind: 10,
      fogMultiplier: 1.0,
      warmth: 0.5
    };

    // Camera user offsets (combined with Auto-Viaje 3D)
    this.userCamTarget = { orbitX: 0, y: 0, zOffset: 0 };
    this.userCamCurrent = { orbitX: 0, y: 0, zOffset: 0 };

    // Mouse / Pointer interaction
    this.pointer = { x: 0, y: 0, dragging: false, lastX: 0, lastY: 0 };
    this.keys = Object.create(null);

    // 3D Kinetic Text state
    this.kineticText = '';
    this.kineticTextMode = 'extrude';
    this.text3DFont = 'Impact';
    this.text3DSize = 60;
    this.text3DColor = '#ff0055';
    this.text3DBorderStyle = 'neon';
    this.externalAudio = null;

    // CC 11 ANGLE / Morphing parameter
    this.morphAngle = 0;

    // Day/Night cycle state
    const initialHour = new Date().getHours();
    this.isDay = initialHour >= 6 && initialHour < 19;

    // Shared GPU shader uniforms updated once per frame (zero GC)
    this.sharedUniforms = {
      uTime: { value: 0 },
      uScrollZ: { value: 0 },
      uBass: { value: 0 },
      uMid: { value: 0 },
      uTreble: { value: 0 },
      uBeat: { value: 0 },
      uBio: { value: 0 },
      uFreq: { value: 0.35 },
      uDetail: { value: 0.5 },
      uSpeed: { value: 0.4 },
      uChroma: { value: 0.2 },
      uHue: { value: 0 },
      uMono: { value: 0 },
      uBiome: { value: 0 },
      uPaletteIdx: { value: 0 },
      uWarmth: { value: 0.5 },
      uScanZ: { value: 0 },
      uSurge: { value: 0 },
      uRoadCurveX: { value: 0 },
      uRoadCurveX2: { value: 0 },
      uRoadSlopeY: { value: 0 },
      uRoadSlopeY2: { value: 0 },
      uDriveCamZ: { value: 16.0 },
      uBridgeZ: { value: -999.0 },
      uBridgeHalfLen: { value: 68.0 },
      uDaylight: { value: 0.85 },
      uSunset: { value: 0.15 },
      uNight: { value: 0.0 },
      uPalBg: { value: new THREE.Color(VORTEX_3D_PALETTES[0].bg) },
      uFogColor: { value: new THREE.Color(VORTEX_3D_PALETTES[0].bg) },
      uPalPrimary: { value: new THREE.Color(VORTEX_3D_PALETTES[0].primary) },
      uPalSecondary: { value: new THREE.Color(VORTEX_3D_PALETTES[0].secondary) },
      uPalAccent: { value: new THREE.Color(VORTEX_3D_PALETTES[0].accent) }
    };

    if (typeof THREE === 'undefined') {
      console.warn('[ThreeVisualEngine] THREE no está cargado.');
      return;
    }

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false
      });
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(this.width, this.height, false);
      this.renderer.outputEncoding = THREE.sRGBEncoding;
      if (typeof THREE.ACESFilmicToneMapping !== 'undefined') {
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.22;
      }

      this.camera = new THREE.PerspectiveCamera(60, this.width / Math.max(1, this.height), 0.1, 1600);
      this.hudCamera = new THREE.PerspectiveCamera(60, this.width / Math.max(1, this.height), 0.05, 25);
      this._smoothLook = new THREE.Vector3(0, 1, -12);

      // Pre-allocated scratch math objects (zero GC inside renderFrame)
      this._dummy = new THREE.Object3D();
      this._vecA = new THREE.Vector3();
      this._vecB = new THREE.Vector3();
      this._vecC = new THREE.Vector3();
      this._vecD = new THREE.Vector3();
      this._autoPos = new THREE.Vector3();
      this._autoLook = new THREE.Vector3();
      this._finalLook = new THREE.Vector3();
      this._colorA = new THREE.Color();
      this._colorB = new THREE.Color();
      this._colorC = new THREE.Color();
      this._hsl = { h: 0, s: 0, l: 0 };

      this.glowTexture = this._createGlowSpriteTexture();
      this._initKineticText3DSystem();
      this._initWeatherSystem();

      this.worlds = [
        this._buildAquariumWorld(),
        this._buildCyberWorld(),
        this._buildMyceliumWorld(),
        this._buildCathedralWorld()
      ];

      // Attach 3D text rig, weather particle rig & volumetric clouds to initial world
      if (this.worlds[0]) {
        if (this.text3DGroup) this.worlds[0].scene.add(this.text3DGroup);
        if (this.weatherGroup) this.worlds[0].scene.add(this.weatherGroup);
        if (this.cloudsGroup) this.worlds[0].scene.add(this.cloudsGroup);
      }

      this._bindControls();
      this.resetCamera(false);
      this.ok = true;
    } catch (err) {
      console.error('[ThreeVisualEngine] Error inicializando WebGLRenderer:', err);
      this.ok = false;
    }
  }

  // ============================================================================
  // SHARED TEXTURES, SKYDOME & KINETIC 3D TEXT SYSTEM
  // ============================================================================
  _roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  _createGlowSpriteTexture() {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.28, 'rgba(160, 245, 255, 0.85)');
    grad.addColorStop(0.65, 'rgba(0, 190, 255, 0.25)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  _createSkyDome(worldType = 0) {
    const geo = new THREE.SphereGeometry(480, 32, 20);
    const u = this.sharedUniforms;
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTime: u.uTime,
        uBass: u.uBass,
        uMid: u.uMid,
        uTreble: u.uTreble,
        uBeat: u.uBeat,
        uChroma: u.uChroma,
        uBiome: u.uBiome,
        uPaletteIdx: u.uPaletteIdx,
        uWarmth: u.uWarmth,
        uDaylight: u.uDaylight,
        uSunset: u.uSunset,
        uNight: u.uNight,
        uPalBg: u.uPalBg,
        uFogColor: u.uFogColor,
        uPalPrimary: u.uPalPrimary,
        uPalSecondary: u.uPalSecondary,
        uPalAccent: u.uPalAccent,
        uWorldType: { value: worldType }
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBass;
        uniform float uMid;
        uniform float uTreble;
        uniform float uBeat;
        uniform float uChroma;
        uniform float uBiome;
        uniform float uPaletteIdx;
        uniform float uWarmth;
        uniform float uDaylight;
        uniform float uSunset;
        uniform float uNight;
        uniform float uWorldType;
        uniform vec3 uPalBg;
        uniform vec3 uFogColor;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec3 vDir;
        ${VORTEX_GLSL_COMMON}

        void main() {
          vec3 dir = normalize(vDir);
          float y = dir.y;
          vec3 deepBg = mix(uPalBg, uFogColor, 0.45) * 0.52;
          vec3 horizon = mix(uFogColor * 1.35, mix(uPalPrimary, uPalSecondary, 0.45), 0.28 + uChroma * 0.18);
          vec3 zenith = mix(deepBg, uPalSecondary * 0.35, 0.25);

          // In Endless Drive Original palette, blend Biome sky with Day -> Golden Sunset -> Night -> Dawn
          if (uWorldType > 0.5 && uWorldType < 1.5 && uPaletteIdx < 0.5) {
            float b = clamp(uBiome, 0.0, 3.0);
            vec3 cTop0 = vec3(0.05, 0.28, 0.62);
            vec3 cHor0 = vec3(0.24, 0.68, 0.92);
            vec3 cTop1 = vec3(0.22, 0.05, 0.05);
            vec3 cHor1 = vec3(0.76, 0.18, 0.14);
            vec3 cTop2 = vec3(0.08, 0.04, 0.22);
            vec3 cHor2 = vec3(0.56, 0.22, 0.72);
            vec3 cTop3 = vec3(0.16, 0.34, 0.64);
            vec3 cHor3 = vec3(0.92, 0.52, 0.22);

            float t01 = clamp(b, 0.0, 1.0);
            float t12 = clamp(b - 1.0, 0.0, 1.0);
            float t23 = clamp(b - 2.0, 0.0, 1.0);
            vec3 dayTop = mix(mix(mix(cTop0, cTop1, t01), cTop2, t12), cTop3, t23);
            vec3 dayHor = mix(mix(mix(cHor0, cHor1, t01), cHor2, t12), cHor3, t23);

            vec3 sunsetTop = vec3(0.20, 0.11, 0.34);
            vec3 sunsetHor = vec3(0.98, 0.45, 0.16);
            vec3 nightTop = vec3(0.012, 0.022, 0.068);
            vec3 nightHor = mix(vec3(0.05, 0.10, 0.24), dayHor * 0.24, 0.45);

            vec3 bTop = mix(nightTop, dayTop, uDaylight);
            vec3 bHor = mix(nightHor, dayHor, uDaylight);
            bTop = mix(bTop, sunsetTop, uSunset * 0.85);
            bHor = mix(bHor, sunsetHor, uSunset * 0.90);

            // Sunset warm directional glow toward the forward horizon (-Z)
            float sunDirGlow = pow(max(0.0, dot(normalize(vec3(dir.x, 0.0, dir.z)), vec3(0.0, 0.0, -1.0))), 3.0);
            bHor += vec3(0.95, 0.46, 0.12) * sunDirGlow * uSunset * 0.42;

            zenith = mix(zenith, bTop, 0.92);
            horizon = mix(horizon, bHor, 0.88);
            deepBg = mix(deepBg, bTop * 0.55, 0.90);
          }

          float upT = pow(max(0.0001, abs(y)), y >= 0.0 ? 0.58 : 0.72);
          vec3 col = y >= 0.0 ? mix(horizon, zenith, upT) : mix(horizon, deepBg * 0.7, upT);

          // Horizon atmospheric glow band
          float hBand = exp(-abs(y) * (uWorldType > 2.5 ? 6.5 : 4.2));
          col += mix(uPalPrimary, uPalAccent, 0.35) * hBand * (0.20 + uBass * 0.24 + uBeat * 0.20);

          // Aurora / caustic / zenith veil reactive to mid & biome
          if (uWorldType < 0.5) {
            // Ocean Diver: bright Snell window overhead
            float snell = smoothstep(0.18, 0.92, y);
            float ripple = vNoise2D(dir.xz * 7.0 + vec2(uTime * 0.28, -uTime * 0.22));
            col += mix(uPalPrimary, uPalAccent, 0.65) * snell * (0.24 + ripple * 0.22 + uMid * 0.18);
          } else if (uWorldType < 2.5) {
            // Drive & Terra: flowing aurora ribbons
            float n = vFbm4(vec2(dir.x * 3.5 + uTime * 0.06, dir.z * 3.5 - uTime * 0.04 + uBiome * 2.1));
            float ribbon = smoothstep(0.45, 0.85, n) * smoothstep(0.02, 0.45, y) * (1.0 - smoothstep(0.55, 0.95, y));
            col += mix(uPalSecondary, uPalAccent, 0.5) * ribbon * (0.18 + uMid * 0.28 + uTreble * 0.16);
          } else {
            // Cathedral LiDAR: ultra-dark obsidian void with subtle crisp architectural horizon
            col *= 0.58;
            col += uPalPrimary * hBand * (0.12 + uBeat * 0.18);
          }

          vec3 warmShift = vec3(0.12, 0.03, -0.06) * (uWarmth - 0.5);
          gl_FragColor = vec4(clamp(col + warmShift, 0.0, 1.0), 1.0);
        }
      `
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return mesh;
  }

  _initKineticText3DSystem() {
    this.textCanvas = document.createElement('canvas');
    this.textCanvas.width = 1536;
    this.textCanvas.height = 384;
    this.textCtx = this.textCanvas.getContext('2d');

    this.textTexture = new THREE.CanvasTexture(this.textCanvas);
    this.textTexture.minFilter = THREE.LinearFilter;
    this.textTexture.magFilter = THREE.LinearFilter;

    this.text3DGroup = new THREE.Group();
    this.text3DGroup.visible = false;
    this.text3DGroup.renderOrder = 999;
    this.textLayers = [];
    this.textWidthMultiplier = 1.0;

    const layerCount = 8;
    const planeGeo = new THREE.PlaneGeometry(32, 8.0, 16, 4);

    for (let i = 0; i < layerCount; i++) {
      const isFront = i === layerCount - 1;
      const isBack = i === 0;
      const t = i / (layerCount - 1);
      const layerColor = isFront
        ? new THREE.Color(0xffffff)
        : new THREE.Color(this.text3DColor || '#ff0055').multiplyScalar(0.18 + t * 0.35);

      const mat = new THREE.MeshBasicMaterial({
        map: this.textTexture,
        color: layerColor,
        transparent: true,
        opacity: isFront ? 1.0 : (isBack ? 0.55 : 0.35 + t * 0.45),
        depthTest: false,
        depthWrite: false,
        blending: THREE.NormalBlending,
        side: THREE.DoubleSide
      });

      const layerMesh = new THREE.Mesh(planeGeo, mat);
      layerMesh.renderOrder = 999;
      layerMesh.frustumCulled = false;
      layerMesh.position.z = (i - (layerCount - 1) * 0.5) * 0.35;
      this.text3DGroup.add(layerMesh);
      this.textLayers.push(layerMesh);
    }
  }

  updateTextCanvas(text = '', mode = 'extrude') {
    const clean = String(text || '').slice(0, 72);
    this.kineticText = clean;
    this.kineticTextMode = mode || 'extrude';

    if (!this.text3DGroup || !this.textCtx) return;

    if (!clean.trim()) {
      this.text3DGroup.visible = false;
      return;
    }

    this.text3DGroup.visible = true;
    const ctx = this.textCtx;
    const w = this.textCanvas.width;
    const h = this.textCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const upper = clean.trim().toUpperCase();
    let lines = [upper];
    const fontFam = this.text3DFont || 'Impact';
    const userSize = Number(this.text3DSize) || 60;
    const sizeScale = userSize / 60.0;
    let fontSize = Math.round(152 * sizeScale);
    this.textWidthMultiplier = 1.0;

    if (upper.length > 12) {
      // Split long phrases into 2 centered lines at nearest space to midpoint when available
      const mid = Math.floor(upper.length / 2);
      let splitIdx = -1;
      let bestDist = 999;
      for (let i = 0; i < upper.length; i++) {
        if (upper[i] === ' ') {
          const d = Math.abs(i - mid);
          if (d < bestDist) {
            bestDist = d;
            splitIdx = i;
          }
        }
      }
      if (splitIdx > 2 && splitIdx < upper.length - 2) {
        lines = [upper.slice(0, splitIdx).trim(), upper.slice(splitIdx + 1).trim()];
        const longest = Math.max(lines[0].length, lines[1].length);
        fontSize = Math.round((longest > 20 ? 74 : (longest > 14 ? 94 : 112)) * sizeScale);
        this.textWidthMultiplier = longest > 18 ? 1.32 : 1.18;
      } else {
        fontSize = Math.round((upper.length > 26 ? 68 : (upper.length > 18 ? 88 : 112)) * sizeScale);
        this.textWidthMultiplier = upper.length > 18 ? 1.35 : 1.18;
      }
    }

    ctx.font = `900 ${fontSize}px "${fontFam}", "JetBrains Mono", sans-serif`;
    // Auto-fit horizontal width inside canvas with safe margin so nothing clips
    const maxAllowedW = w * 0.92;
    let measuredMax = 0;
    for (let i = 0; i < lines.length; i++) {
      measuredMax = Math.max(measuredMax, ctx.measureText(lines[i]).width);
    }
    if (measuredMax > maxAllowedW && measuredMax > 0) {
      fontSize = Math.max(16, Math.floor(fontSize * (maxAllowedW / measuredMax)));
      ctx.font = `900 ${fontSize}px "${fontFam}", "JetBrains Mono", sans-serif`;
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const lineGap = fontSize * 1.14;
    const startY = lines.length === 2 ? h * 0.5 - lineGap * 0.5 : h * 0.5;

    const style = this.text3DBorderStyle || 'neon';
    const chosenColor = this.text3DColor || '#ff0055';
    let fillStyle = chosenColor;
    if (style === 'gold') {
      const goldGrad = ctx.createLinearGradient(0, h * 0.18, 0, h * 0.82);
      goldGrad.addColorStop(0, '#fef08a');
      goldGrad.addColorStop(0.5, '#f59e0b');
      goldGrad.addColorStop(1, '#b45309');
      fillStyle = goldGrad;
    } else if (style === 'cyan') {
      const cyanGrad = ctx.createLinearGradient(0, h * 0.18, 0, h * 0.82);
      cyanGrad.addColorStop(0, '#67e8f9');
      cyanGrad.addColorStop(0.5, '#00f0ff');
      cyanGrad.addColorStop(1, '#0284c7');
      fillStyle = cyanGrad;
    }

    for (let li = 0; li < lines.length; li++) {
      const ly = startY + li * lineGap;
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.shadowBlur = 0;
      ctx.lineWidth = style === 'solid'
        ? Math.max(8, Math.round(fontSize * 0.11))
        : Math.max(6, Math.round(fontSize * 0.08));
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
      ctx.strokeText(lines[li], w * 0.5, ly);
      ctx.restore();

      ctx.save();
      if (style === 'neon') {
        ctx.shadowColor = chosenColor;
        ctx.shadowBlur = Math.min(10, Math.max(4, Math.round(fontSize * 0.07)));
      } else if (style === 'gold') {
        ctx.shadowColor = 'rgba(245, 158, 11, 0.45)';
        ctx.shadowBlur = 6;
      } else if (style === 'cyan') {
        ctx.shadowColor = 'rgba(0, 240, 255, 0.45)';
        ctx.shadowBlur = 6;
      } else {
        ctx.shadowBlur = 0;
      }
      ctx.fillStyle = fillStyle;
      ctx.fillText(lines[li], w * 0.5, ly);
      ctx.restore();
    }

    this.textTexture.needsUpdate = true;
  }

  setTextStyle(fontFamily, fontSize, color, borderStyle) {
    if (fontFamily) this.text3DFont = String(fontFamily);
    if (fontSize !== undefined && fontSize !== null) this.text3DSize = Number(fontSize) || 60;
    if (color) this.text3DColor = String(color);
    if (borderStyle) this.text3DBorderStyle = String(borderStyle);
    this.updateTextCanvas(this.kineticText, this.kineticTextMode);
  }

  setMorphAngle(val) {
    this.morphAngle = Number(val) || 0;
  }

  setText3D(text = '', mode = 'extrude') {
    this.updateTextCanvas(text, mode);
  }

  _updateKineticText3D(audio, bpmPhase) {
    if (!this.text3DGroup || !this.text3DGroup.visible || !this.kineticText.trim()) return;

    // Keep text squarely in foreground ahead of camera (never occluded due to depthTest:false + renderOrder:999)
    this.camera.getWorldDirection(this._vecA);
    this.text3DGroup.position.copy(this.camera.position).addScaledVector(this._vecA, 32);
    this.text3DGroup.position.y += Math.sin(this.time * 2.1) * 0.65;
    this.text3DGroup.quaternion.copy(this.camera.quaternion);

    // Mid tilts & waves the 3D text block
    const tiltX = Math.sin(this.time * 3.0 + bpmPhase * Math.PI * 2) * (0.06 + audio.mid * 0.24);
    const tiltY = Math.cos(this.time * 2.2) * (0.10 + audio.mid * 0.28);
    this.text3DGroup.rotateX(tiltX);
    this.text3DGroup.rotateY(tiltY);

    // Bass pushes and extrudes the 8 depth planes toward the camera
    const zSpacing = 0.26 + audio.bass * 1.45;
    const baseScale = 1.0 + audio.bass * 0.25;
    const widthMul = this.textWidthMultiplier || 1.0;
    const layerCount = this.textLayers.length;

    for (let i = 0; i < layerCount; i++) {
      const layer = this.textLayers[i];
      const centered = i - (layerCount - 1) * 0.5;
      layer.position.z = centered * zSpacing;

      // Treble splits the edges with neon/glitch offset, Mid adds wave undulation
      const glitchSplit = audio.treble > 0.18
        ? Math.sin(this.time * 28.0 + i * 2.1) * audio.treble * 1.35 * (1.0 - i / layerCount)
        : 0;
      layer.position.x = glitchSplit + Math.sin(this.time * 4.2 + i * 0.55) * audio.mid * 0.55;
      layer.position.y = Math.cos(this.time * 3.6 + i * 0.45) * audio.mid * 0.4;
      layer.rotation.z = Math.sin(this.time * 2.8 + i * 0.35) * audio.mid * 0.06;

      const s = baseScale * (0.92 + (i / layerCount) * 0.12);
      layer.scale.set(s * widthMul, s, 1);

      if (i === layerCount - 1) {
        layer.material.color.setHex(0xffffff);
      } else {
        const baseTint = this.text3DBorderStyle === 'gold'
          ? '#f59e0b'
          : (this.text3DBorderStyle === 'cyan' ? '#00f0ff' : (this.text3DColor || '#ff0055'));
        layer.material.color.set(baseTint).multiplyScalar(0.16 + (i / layerCount) * 0.34);
      }
    }
  }

  // ============================================================================
  // 3D WEATHER PARTICLE SYSTEM & LIGHTNING STORM (Tormenta, Calor Solar, Nieve)
  // ============================================================================
  _initWeatherSystem() {
    this.weatherGroup = new THREE.Group();
    this.weatherGroup.visible = false;
    this.weatherRainGroup = this.weatherGroup;
    this.weatherParticleCount = 1100;
    this.weatherMode = 'none'; // 'none' | 'storm' | 'heat' | 'snow'
    this.weatherLightning = 0;
    this.lastLightningTime = -10;

    const positions = new Float32Array(this.weatherParticleCount * 3);
    const velocities = new Float32Array(this.weatherParticleCount * 3);
    for (let i = 0; i < this.weatherParticleCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 140;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 90;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 140;
      velocities[i * 3] = (Math.random() - 0.5) * 2.0;
      velocities[i * 3 + 1] = -(15 + Math.random() * 25);
      velocities[i * 3 + 2] = (Math.random() - 0.5) * 2.0;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      size: 1.5,
      map: this.glowTexture,
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.weatherPoints = new THREE.Points(geo, mat);
    this.weatherPoints.frustumCulled = false;
    this.weatherVelocities = velocities;
    this.weatherGroup.add(this.weatherPoints);

    // Lightning directional flash light
    this.weatherFlashLight = new THREE.PointLight(0x7dd3fc, 0, 260);
    this.weatherFlashLight.position.set(0, 48, -20);
    this.weatherGroup.add(this.weatherFlashLight);

    // 3D Volumetric Clouds Rig (Layer of high puffy clouds drifting with wind)
    this.cloudsGroup = new THREE.Group();
    this.cloudsGroup.visible = false;
    this.cloudMeshes = [];
    this.cloudMat = new THREE.MeshLambertMaterial({
      color: 0xe2e8f0,
      transparent: true,
      opacity: 0.45,
      depthWrite: false
    });

    for (let c = 0; c < 16; c++) {
      const cloud = new THREE.Group();
      const puffCount = 5;
      for (let p = 0; p < puffCount; p++) {
        const r = 5.5 + Math.random() * 4.0;
        const puffGeo = new THREE.SphereGeometry(r, 7, 6);
        puffGeo.scale(1.8, 0.65, 1.2);
        const puff = new THREE.Mesh(puffGeo, this.cloudMat);
        puff.position.set((p - 2) * 5.2, (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 3.6);
        cloud.add(puff);
      }
      cloud.position.set(
        (Math.random() - 0.5) * 260,
        38 + Math.random() * 22,
        (Math.random() - 0.5) * 260
      );
      this.cloudsGroup.add(cloud);
      this.cloudMeshes.push(cloud);
    }
  }

  applyWeather(weatherData) {
    if (!weatherData) {
      this.weatherMod.active = false;
      this.weatherMode = 'none';
      if (this.weatherGroup) this.weatherGroup.visible = false;
      if (this.weatherRainGroup) this.weatherRainGroup.visible = false;
      if (this.weatherPoints) {
        this.weatherPoints.visible = false;
        if (this.weatherPoints.material) this.weatherPoints.material.opacity = 0.0;
      }
      if (this.cloudsGroup) this.cloudsGroup.visible = false;
      return;
    }

    const temp = Number(weatherData.temp);
    const wind = Number(weatherData.wind) || 12;
    const cond = String(weatherData.condition || '').toLowerCase();
    const weatherMain = String(weatherData.weatherMain || (weatherData.weather && weatherData.weather[0] && weatherData.weather[0].main) || '').toLowerCase();
    const explicitMode = String(weatherData.mode || '').toLowerCase();
    const rawCond = `${cond} ${weatherMain} ${explicitMode}`.toLowerCase();
    const hasDryOrCloudyKeyword = /(clear|cloud|overcast|mist|fog|despej|nub|niebl|bruma|cubierto)/i.test(rawCond);
    const hasRainOrThunderKeyword = /(rain|drizzle|thunder|torment|lluv|chubasc|aguacer)/i.test(rawCond);
    const forceNoRain = hasDryOrCloudyKeyword && !hasRainOrThunderKeyword;

    let mode = 'clear';
    if (explicitMode && ['thunderstorm', 'rain', 'clouds', 'fog', 'clear', 'storm', 'heat', 'snow'].includes(explicitMode)) {
      if (explicitMode === 'storm') mode = 'thunderstorm';
      else if (explicitMode === 'heat') mode = 'clear';
      else mode = explicitMode;
    } else if (weatherMain === 'thunderstorm' || /torment|thunder|tempestad|rayo/i.test(cond)) {
      mode = 'thunderstorm';
    } else if (['rain', 'drizzle'].includes(weatherMain) || /lluv|rain|drizzle|chubasc|aguacer/i.test(cond)) {
      mode = 'rain';
    } else if (['mist', 'fog', 'haze', 'smoke', 'dust', 'sand', 'ash'].includes(weatherMain) || /niebl|fog|mist|bruma|haze/i.test(cond)) {
      mode = 'fog';
    } else if (weatherMain === 'clouds' || /nub|cloud|overcast|cubierto/i.test(cond)) {
      mode = 'clouds';
    } else if (weatherMain === 'clear' || /despej|clear|solead|sun|seren/i.test(cond)) {
      mode = 'clear';
    } else if (!forceNoRain && (weatherMain === 'snow' || /niev|snow|hielo/i.test(cond) || (Number.isFinite(temp) && temp <= 2))) {
      mode = 'snow';
    } else {
      mode = (Number.isFinite(temp) && temp >= 24) ? 'clear' : 'clouds';
    }

    if (forceNoRain && mode === 'snow' && !/(snow|niev|hielo)/i.test(rawCond)) {
      mode = /fog|mist|niebl|bruma/i.test(rawCond) ? 'fog' : (/cloud|overcast|nub|cubierto/i.test(rawCond) ? 'clouds' : 'clear');
    }

    this.weatherMode = mode;
    this.weatherMod.active = true;
    this.weatherMod.temp = Number.isFinite(temp) ? temp : 22;
    this.weatherMod.wind = wind;

    let isDay;
    if (typeof weatherData.isDay === 'boolean') {
      isDay = weatherData.isDay;
    } else if (weatherData.is_day !== undefined) {
      isDay = Boolean(Number(weatherData.is_day));
    } else if (/noche|night|oscur/i.test(cond)) {
      isDay = false;
    } else if (/sol|day|dia|clear|despej/i.test(cond)) {
      isDay = true;
    } else {
      const hr = new Date().getHours();
      isDay = (hr >= 6 && hr < 19);
    }
    this.isDay = isDay;

    if (mode === 'thunderstorm') {
      this.weatherMod.warmth = 0.05;
      this.weatherMod.fogMultiplier = 1.75;
      if (this.weatherGroup) this.weatherGroup.visible = true;
      if (this.weatherPoints) {
        this.weatherPoints.visible = true;
        this.weatherPoints.material.color.setHex(0x38bdf8);
        this.weatherPoints.material.size = 1.6;
        this.weatherPoints.material.opacity = 0.95;
      }
      if (this.cloudsGroup) {
        this.cloudsGroup.visible = true;
        if (this.cloudMat) {
          this.cloudMat.color.setHex(0x334155);
          this.cloudMat.opacity = 0.75;
        }
      }
    } else if (mode === 'rain') {
      this.weatherMod.warmth = 0.12;
      this.weatherMod.fogMultiplier = 1.35;
      if (this.weatherGroup) this.weatherGroup.visible = true;
      if (this.weatherPoints) {
        this.weatherPoints.visible = true;
        this.weatherPoints.material.color.setHex(0x7dd3fc);
        this.weatherPoints.material.size = 1.4;
        this.weatherPoints.material.opacity = 0.88;
      }
      if (this.weatherFlashLight) this.weatherFlashLight.intensity = 0;
      if (this.cloudsGroup) {
        this.cloudsGroup.visible = true;
        if (this.cloudMat) {
          this.cloudMat.color.setHex(0x64748b);
          this.cloudMat.opacity = 0.58;
        }
      }
    } else if (mode === 'clouds') {
      this.weatherMod.warmth = 0.45;
      this.weatherMod.fogMultiplier = 1.05;
      if (this.weatherGroup) this.weatherGroup.visible = false;
      if (this.weatherRainGroup) this.weatherRainGroup.visible = false;
      if (this.weatherPoints) {
        this.weatherPoints.visible = false;
        if (this.weatherPoints.material) this.weatherPoints.material.opacity = 0.0;
      }
      if (this.weatherFlashLight) this.weatherFlashLight.intensity = 0;
      if (this.cloudsGroup) {
        this.cloudsGroup.visible = true;
        if (this.cloudMat) {
          this.cloudMat.color.setHex(0xe2e8f0);
          this.cloudMat.opacity = 0.45;
        }
      }
    } else if (mode === 'fog') {
      this.weatherMod.warmth = 0.25;
      this.weatherMod.fogMultiplier = 2.65;
      if (this.weatherGroup) this.weatherGroup.visible = false;
      if (this.weatherRainGroup) this.weatherRainGroup.visible = false;
      if (this.weatherPoints) {
        this.weatherPoints.visible = false;
        if (this.weatherPoints.material) this.weatherPoints.material.opacity = 0.0;
      }
      if (this.weatherFlashLight) this.weatherFlashLight.intensity = 0;
      if (this.cloudsGroup) this.cloudsGroup.visible = false;
    } else if (mode === 'snow') {
      this.weatherMod.warmth = 0.02;
      this.weatherMod.fogMultiplier = 2.05;
      if (this.weatherGroup) this.weatherGroup.visible = true;
      if (this.weatherPoints) {
        this.weatherPoints.visible = true;
        this.weatherPoints.material.color.setHex(0xe0f2fe);
        this.weatherPoints.material.size = 2.2;
        this.weatherPoints.material.opacity = 0.9;
      }
      if (this.weatherFlashLight) this.weatherFlashLight.intensity = 0;
      if (this.cloudsGroup) this.cloudsGroup.visible = false;
    } else {
      this.weatherMod.warmth = 0.95;
      this.weatherMod.fogMultiplier = 0.55;
      if (this.weatherGroup) this.weatherGroup.visible = false;
      if (this.weatherRainGroup) this.weatherRainGroup.visible = false;
      if (this.weatherPoints) {
        this.weatherPoints.visible = false;
        if (this.weatherPoints.material) this.weatherPoints.material.opacity = 0.0;
      }
      if (this.weatherFlashLight) this.weatherFlashLight.intensity = 0;
      if (this.cloudsGroup) this.cloudsGroup.visible = false;
    }

    if (forceNoRain) {
      if (this.weatherGroup) this.weatherGroup.visible = false;
      if (this.weatherRainGroup) this.weatherRainGroup.visible = false;
      if (this.weatherPoints) {
        this.weatherPoints.visible = false;
        if (this.weatherPoints.material) this.weatherPoints.material.opacity = 0.0;
      }
    }
  }

  setWeatherModulation(weatherData) {
    this.applyWeather(weatherData);
  }

  _updateWeatherSystem(w, dt, audio) {
    if (this.cloudsGroup && this.cloudsGroup.visible && this.cloudMeshes) {
      this.cloudsGroup.position.x = this.camera.position.x;
      this.cloudsGroup.position.z = this.camera.position.z;
      const windFactor = 0.5 + (this.weatherMod.wind || 12) * 0.06;
      const driftSpeed = (6.0 + windFactor * 5.0) * dt;
      for (let i = 0; i < this.cloudMeshes.length; i++) {
        const cl = this.cloudMeshes[i];
        cl.position.x += driftSpeed;
        if (cl.position.x > 140) cl.position.x -= 280;
      }
    }

    if (!this.weatherGroup || !this.weatherGroup.visible || !this.weatherPoints || !this.weatherPoints.visible) return;

    this.weatherGroup.position.copy(this.camera.position);

    const posAttr = this.weatherPoints.geometry.attributes.position;
    const arr = posAttr.array;
    const windFactor = 0.5 + (this.weatherMod.wind || 12) * 0.06;

    if (this.weatherMode === 'thunderstorm' || this.weatherMode === 'rain') {
      if (this.weatherMode === 'thunderstorm') {
        if (audio.rawBass > 0.42 && (this.time - this.lastLightningTime) > 0.45) {
          this.lastLightningTime = this.time;
          this.weatherLightning = 1.0;
        } else {
          this.weatherLightning = Math.max(0, this.weatherLightning - dt * 4.2);
        }

        if (this.weatherFlashLight) {
          this.weatherFlashLight.intensity = this.weatherLightning * 7.5;
          this.weatherFlashLight.color.setHex(this.weatherLightning > 0.5 ? 0xe0f2fe : 0x38bdf8);
        }
        if (w.scene && w.scene.fog) {
          this._colorA.setHex(0x04182e).lerp(this._colorB.setHex(0x7dd3fc), this.weatherLightning * 0.55);
          w.scene.fog.color.copy(this._colorA);
        }
      } else {
        this.weatherLightning = 0;
        if (this.weatherFlashLight) this.weatherFlashLight.intensity = 0;
      }

      const rainSpeedY = -(52 + windFactor * 16 + audio.bass * 28);
      const rainDriftX = -(16 + windFactor * 14);
      for (let i = 0; i < this.weatherParticleCount; i++) {
        const idx = i * 3;
        arr[idx] += rainDriftX * dt;
        arr[idx + 1] += rainSpeedY * dt;
        if (arr[idx + 1] < -45) arr[idx + 1] += 90;
        if (arr[idx] < -70) arr[idx] += 140;
      }
    } else if (this.weatherMode === 'snow') {
      this.weatherLightning = 0;
      if (this.weatherFlashLight) this.weatherFlashLight.intensity = 0;
      if (w.scene && w.scene.fog) {
        w.scene.fog.color.setHex(0x0f2740);
      }

      const fallY = -(9 + windFactor * 2.5);
      for (let i = 0; i < this.weatherParticleCount; i++) {
        const idx = i * 3;
        arr[idx] += (Math.sin(this.time * 1.4 + i) * 4.5 + windFactor * 3.0) * dt;
        arr[idx + 1] += fallY * dt;
        arr[idx + 2] += Math.cos(this.time * 1.1 + i * 0.5) * 3.5 * dt;
        if (arr[idx + 1] < -45) arr[idx + 1] += 90;
        if (arr[idx] > 70) arr[idx] -= 140;
      }
    }

    posAttr.needsUpdate = true;
  }

  // ============================================================================
  // CONTROLS & CAMERA SYSTEM
  // ============================================================================
  _isTypingTarget(target) {
    if (!target || !target.tagName) return false;
    const tag = target.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
  }

  _isHudElement(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return Boolean(
      target.closest(
        '.workstation-panel, .rack-module, .hud-header, .hud-pointer, .td-inspector-bar, .td-modal-backdrop, button, input, select, details'
      )
    );
  }

  _bindControls() {
    window.addEventListener('keydown', (e) => {
      if (!this.active || this._isTypingTarget(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === 'r') {
        this.resetCamera(true);
        return;
      }
      if (k === ' ' || e.code === 'Space') {
        if (this.worldIndex === 1) {
          this.cycleBiome(true);
          if (typeof this.spawnRoadObject === 'function') this.spawnRoadObject(true);
        } else if (this.worldIndex === 0) {
          this.triggerBioPulse(1.0);
        }
        return;
      }
      if (['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
        this.keys[k] = true;
      }
    });

    window.addEventListener('keyup', (e) => {
      const k = e.key.toLowerCase();
      this.keys[k] = false;
    });

    window.addEventListener('pointerdown', (e) => {
      if (!this.active || this._isHudElement(e.target)) return;
      this.pointer.dragging = true;
      this.pointer.lastX = e.clientX;
      this.pointer.lastY = e.clientY;
      this.pointer.x = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      this.pointer.y = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;

      if (this.worldIndex === 0 && this.worlds[0]) {
        this._spawnAquariumOrb(this.worlds[0], true);
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      this.pointer.x = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      this.pointer.y = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;

      if (this.pointer.dragging) {
        const dx = e.clientX - this.pointer.lastX;
        const dy = e.clientY - this.pointer.lastY;
        this.pointer.lastX = e.clientX;
        this.pointer.lastY = e.clientY;
        this.userCamTarget.orbitX -= dx * 0.0055;
        this.userCamTarget.y = Math.max(-35, Math.min(40, this.userCamTarget.y + dy * 0.14));
      }
    });

    window.addEventListener('pointerup', () => {
      this.pointer.dragging = false;
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (!this.active || this._isHudElement(e.target)) return;
        this.userCamTarget.zOffset = Math.max(-65, Math.min(75, this.userCamTarget.zOffset + e.deltaY * 0.04));
      },
      { passive: true }
    );
  }

  setActive(active) {
    this.active = Boolean(active);
    if (!this.active) {
      this.keys = Object.create(null);
      this.pointer.dragging = false;
    }
  }

  pause() {
    this.setActive(false);
  }

  setAutoFlight(enabled) {
    this.autoFlight = Boolean(enabled);
  }

  setWorld(indexOrKey) {
    let idx = 0;
    if (typeof indexOrKey === 'string') {
      const found = this.worldKeys.indexOf(indexOrKey.toLowerCase());
      idx = found >= 0 ? found : (parseInt(indexOrKey, 10) || 0);
    } else {
      idx = parseInt(indexOrKey, 10) || 0;
    }
    const next = Math.max(0, Math.min(3, idx));
    if (next !== this.worldIndex) {
      this.worldIndex = next;
      const targetWorld = this.worlds[this.worldIndex];
      if (targetWorld) {
        if (this.text3DGroup) targetWorld.scene.add(this.text3DGroup);
        if (this.weatherGroup) targetWorld.scene.add(this.weatherGroup);
        if (this.cloudsGroup) targetWorld.scene.add(this.cloudsGroup);
      }
      this.resetCamera(false);
    }
  }

  _getWorldDefaultLook(idx, outVec) {
    const target = outVec || this._vecA;
    if (idx === 1) return target.set(0, 3.0, -110);
    if (idx === 2) return target.set(0, 2.0, 0);
    if (idx === 3) return target.set(0, 12.0, -45);
    return target.set(0, 3.0, -18);
  }

  resetCamera(notify = true) {
    this.userCamTarget.orbitX = 0;
    this.userCamTarget.y = 0;
    this.userCamTarget.zOffset = 0;
    this.userCamCurrent.orbitX = 0;
    this.userCamCurrent.y = 0;
    this.userCamCurrent.zOffset = 0;
    this.flightPhase = 0;
    this._smoothRoll = 0;
    this._driveHeadYaw = 0;
    this._driveHeadPitch = 0;
    this._driveChassisRoll = 0;
    this._cosmosHeadYaw = 0;
    this._cosmosHeadPitch = 0;
    this._cosmosRoll = 0;
    if (this._smoothLook) {
      this._getWorldDefaultLook(this.worldIndex, this._smoothLook);
    }
    if (this.camera) {
      this.camera.rotation.order = this.worldIndex === 1 ? 'YXZ' : 'XYZ';
      this.camera.fov = 60;
      this._lastFov = 60;
      this.camera.aspect = this.width / Math.max(1, this.height);
      this.camera.near = 0.1;
      this.camera.far = 1200;
      this.camera.updateProjectionMatrix();
    }
    if (this.hudCamera) {
      this.hudCamera.rotation.order = this.worldIndex === 1 ? 'YXZ' : 'XYZ';
      this.hudCamera.rotation.set(0, 0, 0);
      this.hudCamera.fov = 60;
      this._lastHudFov = 60;
      this.hudCamera.updateProjectionMatrix();
    }
    if (notify && typeof this.onCameraReset === 'function') {
      this.onCameraReset();
    }
  }

  setCameraOrbitNormalized(norm01) {
    const v = Math.max(0, Math.min(1, Number(norm01) || 0));
    this.userCamTarget.orbitX = (v - 0.5) * Math.PI * 2;
  }

  setCameraZoomNormalized(norm01) {
    const v = Math.max(0, Math.min(1, Number(norm01) || 0));
    this.userCamTarget.zOffset = (0.5 - v) * 90;
  }

  setBioInput(val, delta) {
    this.bioValue = Math.max(0.0, Math.min(1.0, Number(val) || 0));
    this.bioPulse = this.bioValue;
    this.bioDelta = Number(delta) || 0;
  }

  triggerBioPulse(bioPulse = 1.0) {
    const pulseVal = Math.max(0.0, Math.min(1.0, Number(bioPulse) || 1.0));
    this.bioValue = pulseVal;
    this.bioPulse = pulseVal;
    const w = this.worlds && this.worlds[this.worldIndex];
    if (!w) return;

    if (this.worldIndex === 0) {
      this._spawnAquariumOrb(w, false);
    } else if (this.worldIndex === 1) {
      w.surgeBoost = 1.0;
    } else if (this.worldIndex === 2) {
      w.bioWave = 1.0;
    } else if (this.worldIndex === 3) {
      w.scanBurst = 1.0;
    }
  }

  cycleBiome(manual = false) {
    const wi = Math.max(0, Math.min(3, this.worldIndex | 0));
    const list = this.biomeCatalog[wi] || this.biomeCatalog[1];
    const next = ((this.worldBiomes[wi] || 0) + 1) % list.length;
    this.worldBiomes[wi] = next;
    const w = this.worlds && this.worlds[wi];
    if (w && typeof w.onBiomeChange === 'function') {
      w.onBiomeChange(next, manual);
    }
    if (wi === 1 && w) {
      w.surgeBoost = 1.0;
    }
    return list[next];
  }

  spawnRoadObject(force = false) {
    const w = this.worlds && this.worlds[1];
    if (!w) return false;
    if (!force && (this.time - this.lastRoadSpawnTime) < 0.32) return false;
    this.lastRoadSpawnTime = this.time;
    w.surgeBoost = 1.0;
    if (typeof this._activateRoadSlot === 'function' && w.roadObjects) {
      this._activateRoadSlot(w, -165);
    }
    if (force && w.titanGroup && !w.titanActive && (w.titanCooldown || 0) > 6.0) {
      w.titanCooldown = 999.0;
    }
    return true;
  }

  _syncSharedPalette(params, dt) {
    const P = params || {};
    const idxA = Math.max(0, Math.min(3, parseInt(P.prevPaletteIndex, 10) || 0));
    const idxB = Math.max(0, Math.min(3, parseInt(P.paletteIndex, 10) || 0));
    const mixRaw = P.paletteMix !== undefined ? Number(P.paletteMix) : 1.0;
    const mixT = Math.max(0.0, Math.min(1.0, Number.isFinite(mixRaw) ? mixRaw : 1.0));

    const pA = VORTEX_3D_PALETTES[idxA];
    const pB = VORTEX_3D_PALETTES[idxB];
    const hue = Number.isFinite(Number(P.hue)) ? Number(P.hue) : 0.0;
    const chroma = Number.isFinite(Number(P.chroma)) ? Math.max(0, Math.min(1.5, Number(P.chroma))) : 0.2;
    const mono = Boolean(P.monochrome) || idxB === 3;

    const u = this.sharedUniforms;
    const lerpPalColor = (outCol, hexA, hexB, isAccentOrPrim) => {
      this._colorA.setHex(hexA);
      this._colorB.setHex(hexB);
      outCol.copy(this._colorA).lerp(this._colorB, mixT);
      if (hue > 0.001 && !mono) {
        outCol.getHSL(this._hsl);
        this._hsl.h = (this._hsl.h + hue) % 1.0;
        if (isAccentOrPrim) {
          this._hsl.s = Math.min(1.0, this._hsl.s * (0.85 + chroma * 0.45));
        }
        outCol.setHSL(this._hsl.h, this._hsl.s, this._hsl.l);
      } else if (isAccentOrPrim && !mono && chroma > 0.25) {
        outCol.getHSL(this._hsl);
        this._hsl.s = Math.min(1.0, this._hsl.s * (0.88 + chroma * 0.35));
        outCol.setHSL(this._hsl.h, this._hsl.s, this._hsl.l);
      }
      if (mono) {
        const luma = outCol.r * 0.299 + outCol.g * 0.587 + outCol.b * 0.114;
        outCol.setRGB(luma * 0.96, luma * 0.99, Math.min(1.0, luma * 1.04));
      }
    };

    lerpPalColor(u.uPalBg.value, pA.bg, pB.bg, false);
    lerpPalColor(u.uPalPrimary.value, pA.primary, pB.primary, true);
    lerpPalColor(u.uPalSecondary.value, pA.secondary, pB.secondary, true);
    lerpPalColor(u.uPalAccent.value, pA.accent, pB.accent, true);

    const palZeroWeight = (idxA === 0 ? (1.0 - mixT) : 0.0) + (idxB === 0 ? mixT : 0.0);
    u.uPaletteIdx.value = mono ? 1.0 : Math.max(0.0, Math.min(1.0, 1.0 - palZeroWeight));
    u.uHue.value = hue;
    u.uChroma.value = chroma;
    u.uMono.value = mono ? 1.0 : 0.0;

    // Smoothly interpolate active biome value (handles wrap cleanly for 3- or 4-biome worlds)
    const wi = Math.max(0, Math.min(3, this.worldIndex | 0));
    const targetBiome = this.worldBiomes[wi] || 0;
    const damp = 1.0 - Math.exp(-7.0 * dt);
    if (Math.abs(targetBiome - this.worldBiomeSmooth[wi]) > 1.5) {
      this.worldBiomeSmooth[wi] = targetBiome;
    } else {
      this.worldBiomeSmooth[wi] += (targetBiome - this.worldBiomeSmooth[wi]) * damp;
    }
    u.uBiome.value = this.worldBiomeSmooth[wi];

    const w = this.worlds && this.worlds[wi];
    if ((wi === 1 || wi === 3) && w && w.biomeFogColor) {
      u.uFogColor.value.copy(w.biomeFogColor).lerp(u.uPalBg.value, u.uPaletteIdx.value);
    } else {
      u.uFogColor.value.copy(u.uPalBg.value);
    }
  }

  _updateCamera(dt, speedParam, audioEnergy, beatPulse = 0) {
    const safeDt = Number.isFinite(dt) ? Math.max(0.001, Math.min(0.1, dt)) : 0.016;
    const safeSpeed = Number.isFinite(speedParam) ? Math.max(0, Math.min(2, speedParam)) : 0.35;
    const safeEnergy = Number.isFinite(audioEnergy) ? Math.max(0, Math.min(1.5, audioEnergy)) : 0;
    const safeBeat = Number.isFinite(beatPulse) ? Math.max(0, Math.min(1.5, beatPulse)) : 0;

    const moveSpeed = 28 * safeDt;
    if (this.keys['a'] || this.keys['arrowleft']) this.userCamTarget.orbitX -= 1.35 * safeDt;
    if (this.keys['d'] || this.keys['arrowright']) this.userCamTarget.orbitX += 1.35 * safeDt;
    if (this.keys['w'] || this.keys['arrowup']) {
      this.userCamTarget.zOffset = Math.max(-65, this.userCamTarget.zOffset - moveSpeed);
    }
    if (this.keys['s'] || this.keys['arrowdown']) {
      this.userCamTarget.zOffset = Math.min(75, this.userCamTarget.zOffset + moveSpeed);
    }
    if (this.keys['q']) this.userCamTarget.y = Math.max(-35, this.userCamTarget.y - moveSpeed * 0.7);
    if (this.keys['e']) this.userCamTarget.y = Math.min(40, this.userCamTarget.y + moveSpeed * 0.7);

    const damp = 1.0 - Math.exp(-7.5 * safeDt);
    const lookDamp = 1.0 - Math.exp(-5.5 * safeDt);
    this.userCamCurrent.orbitX += (this.userCamTarget.orbitX - this.userCamCurrent.orbitX) * damp;
    this.userCamCurrent.y += (this.userCamTarget.y - this.userCamCurrent.y) * damp;
    this.userCamCurrent.zOffset += (this.userCamTarget.zOffset - this.userCamCurrent.zOffset) * damp;

    const uOrb = Number.isFinite(this.userCamCurrent.orbitX) ? this.userCamCurrent.orbitX : 0;
    const uY = Number.isFinite(this.userCamCurrent.y) ? this.userCamCurrent.y : 0;
    const uZ = Number.isFinite(this.userCamCurrent.zOffset) ? this.userCamCurrent.zOffset : 0;

    if (this.worldIndex === 1 || this.worldIndex === 3) {
      const zoomNorm = Math.max(-1, Math.min(1, uZ / 45.0));
      const targetZoomFov = Math.max(45.0, Math.min(75.0, 60.0 + zoomNorm * 15.0 + safeEnergy * 1.8 + safeBeat * 1.2));
      const fovAlpha = 1.0 - Math.exp(-6.0 * safeDt);
      const curFov = Number.isFinite(this.camera.fov) ? this.camera.fov : 60.0;
      this.camera.fov = Math.max(45.0, Math.min(75.0, curFov + (targetZoomFov - curFov) * fovAlpha));
      if (Math.abs(this.camera.fov - this._lastFov) > 0.02) {
        this.camera.updateProjectionMatrix();
        this._lastFov = this.camera.fov;
      }
      if (this.hudCamera) {
        const hudSpan = this.worldIndex === 3 ? 5.5 : 7.5;
        const targetHudFov = Math.max(52.0, Math.min(68.0, 60.0 + zoomNorm * hudSpan));
        const curHudFov = Number.isFinite(this.hudCamera.fov) ? this.hudCamera.fov : 60.0;
        this.hudCamera.fov = curHudFov + (targetHudFov - curHudFov) * fovAlpha;
        if (Math.abs(this.hudCamera.fov - (this._lastHudFov || 60)) > 0.02) {
          this.hudCamera.updateProjectionMatrix();
          this._lastHudFov = this.hudCamera.fov;
        }
      }
    } else {
      const targetFov = Math.max(54.0, Math.min(67.0, 59.0 + safeEnergy * 2.4 + safeBeat * 1.6));
      const fovAlpha = 1.0 - Math.exp(-4.5 * safeDt);
      const curFov = Number.isFinite(this.camera.fov) ? this.camera.fov : 60.0;
      this.camera.fov = Math.max(54.0, Math.min(67.0, curFov + (targetFov - curFov) * fovAlpha));
      if (Math.abs(this.camera.fov - this._lastFov) > 0.02) {
        this.camera.updateProjectionMatrix();
        this._lastFov = this.camera.fov;
      }
      if (this.hudCamera) {
        this.hudCamera.rotation.order = 'XYZ';
        this.hudCamera.rotation.set(0, 0, 0);
        if (Math.abs(this.hudCamera.fov - 60) > 0.02) {
          this.hudCamera.fov = 60;
          this._lastHudFov = 60;
          this.hudCamera.updateProjectionMatrix();
        }
      }
      this.camera.rotation.order = 'XYZ';
    }

    if (this.autoFlight) {
      this.flightPhase += safeDt * (0.20 + safeSpeed * 0.42 + safeEnergy * 0.18 + safeBeat * 0.06);
    }
    if (!Number.isFinite(this.flightPhase)) this.flightPhase = 0;

    const p = this.flightPhase;
    const px = Number.isFinite(this.pointer.x) ? this.pointer.x : 0;
    const py = Number.isFinite(this.pointer.y) ? this.pointer.y : 0;

    if (this.worldIndex === 0) {
      // 0: Ocean Diver — cinematic underwater dive glide
      const r = Math.max(22, 48 + uZ * 0.50 + (this.autoFlight ? Math.sin(p * 0.28) * 5.0 : 0));
      const ang = (this.autoFlight ? Math.sin(p * 0.40) * 0.62 + Math.sin(p * 0.18) * 0.22 : 0) + uOrb;
      this.camera.position.set(
        Math.sin(ang) * r,
        6.0 + (this.autoFlight ? Math.sin(p * 0.55) * 5.5 : 0) + uY * 0.55,
        Math.cos(ang) * r
      );
      this._finalLook.set(Math.sin(p * 0.35) * 9 + px * 11, 2.5 + py * 6.5, -18);
      this._smoothLook.lerp(this._finalLook, lookDamp);
      this.camera.lookAt(this._smoothLook);
      const targetRoll = (this.autoFlight ? Math.cos(p * 0.40) * 0.024 : 0) - (uOrb * 0.008);
      this._smoothRoll += (targetRoll - this._smoothRoll) * lookDamp;
      this.camera.rotation.z += this._smoothRoll;
    } else if (this.worldIndex === 1) {
      // 1: Endless Drive — driver seated firmly in cabin; Orbit turns driver's head (±32°), Zoom adjusts FOV (45°-75°)
      const keySteer = (this.keys['a'] || this.keys['arrowleft'] ? -1 : 0) +
        (this.keys['d'] || this.keys['arrowright'] ? 1 : 0);
      const curveHint = (this.sharedUniforms.uRoadCurveX ? this.sharedUniforms.uRoadCurveX.value : 0) * 0.55;
      const targetSteer = Math.max(-1, Math.min(1, keySteer * 0.85 + px * 0.45 + curveHint));
      this.steerInput += (targetSteer - this.steerInput) * (1.0 - Math.exp(-7.5 * safeDt));

      const laneSway = 2.1 + (this.autoFlight ? Math.sin(p * 0.36) * 0.28 : 0) + Math.max(-0.55, Math.min(0.55, keySteer * 0.52 + px * 0.28));
      const camY = 2.95 + (this.autoFlight ? Math.sin(p * 0.38) * 0.10 : 0) + safeEnergy * 0.08;
      const camZ = 16.0;
      this.sharedUniforms.uDriveCamZ.value = camZ;

      const maxHeadYaw = 32.0 * (Math.PI / 180.0);
      const targetHeadYaw = Math.tanh(uOrb * 0.58) * maxHeadYaw - px * 0.09 + curveHint * 0.10;
      const targetHeadPitch = Math.max(-0.18, Math.min(0.18, -uY * 0.008 + py * 0.08));
      const targetRoll = -this.steerInput * 0.022 - (this.autoFlight ? Math.cos(p * 0.42) * 0.008 : 0);

      this._driveHeadYaw += (targetHeadYaw - this._driveHeadYaw) * lookDamp;
      this._driveHeadPitch += (targetHeadPitch - this._driveHeadPitch) * lookDamp;
      this._driveChassisRoll += (targetRoll - this._driveChassisRoll) * lookDamp;

      this.camera.position.set(laneSway, camY, camZ);
      this.camera.rotation.order = 'YXZ';
      this.camera.rotation.set(this._driveHeadPitch, this._driveHeadYaw, this._driveChassisRoll);

      if (this.hudCamera) {
        this.hudCamera.position.set(0, 0, 0);
        this.hudCamera.rotation.order = 'YXZ';
        this.hudCamera.rotation.set(this._driveHeadPitch, this._driveHeadYaw, this._driveChassisRoll * 0.42);
      }
    } else if (this.worldIndex === 2) {
      // 2: Bio-Terra — orbital planetary glide seamlessly combined with Orbit & Zoom
      const r = Math.max(22, 46 + uZ * 0.45 + (this.autoFlight ? Math.sin(p * 0.34) * 4.0 : 0));
      const ang = (this.autoFlight ? p * 0.46 : 0) + uOrb;
      this.camera.position.set(
        Math.cos(ang) * r,
        7.5 + (this.autoFlight ? Math.sin(p * 0.68) * 6.5 : 0) + uY * 0.45,
        Math.sin(ang) * r
      );
      this._finalLook.set(px * 5.0, 2.2 + py * 4.0, 0);
      this._smoothLook.lerp(this._finalLook, lookDamp);
      this.camera.lookAt(this._smoothLook);
      const targetRoll = this.autoFlight ? Math.sin(p * 0.45) * 0.022 : 0;
      this._smoothRoll += (targetRoll - this._smoothRoll) * lookDamp;
      this.camera.rotation.z += this._smoothRoll;
    } else {
      // 3: Cosmos (Odisea Espacial) — 1st-person astronaut helmet; Orbit = ±35° head turn, Zoom = FOV, Auto-Cám = zero-G drift
      const w3 = this.worlds && this.worlds[3];
      const curveBank = (w3 && Number.isFinite(w3.curveX1)) ? w3.curveX1 * 0.045 : 0;
      const floatX = this.autoFlight ? Math.sin(p * 0.34) * 1.8 + Math.cos(p * 0.19) * 0.8 : 0;
      const floatY = this.autoFlight ? Math.sin(p * 0.27 + 1.1) * 1.1 : 0;
      const driftX = floatX + px * 1.25;
      const driftY = floatY + py * 0.85;

      const maxHeadYaw = 35.0 * (Math.PI / 180.0);
      const targetHeadYaw = Math.tanh(uOrb * 0.62) * maxHeadYaw - px * 0.10;
      const targetHeadPitch = Math.max(-0.22, Math.min(0.22, -uY * 0.008 + py * 0.09));
      const targetRoll = curveBank + (this.autoFlight ? Math.sin(p * 0.24) * 0.025 : 0);

      this._cosmosHeadYaw += (targetHeadYaw - this._cosmosHeadYaw) * lookDamp;
      this._cosmosHeadPitch += (targetHeadPitch - this._cosmosHeadPitch) * lookDamp;
      this._cosmosRoll += (targetRoll - this._cosmosRoll) * lookDamp;

      this.camera.position.set(driftX, driftY, 20.0);
      this.camera.rotation.order = 'YXZ';
      this.camera.rotation.set(this._cosmosHeadPitch, this._cosmosHeadYaw, this._cosmosRoll);

      if (this.hudCamera) {
        this.hudCamera.position.set(0, 0, 0);
        this.hudCamera.rotation.order = 'XYZ';
        this.hudCamera.rotation.set(0, 0, 0);
      }
    }

    if (
      !Number.isFinite(this.camera.position.x) ||
      !Number.isFinite(this.camera.position.y) ||
      !Number.isFinite(this.camera.position.z) ||
      !Number.isFinite(this._smoothLook.x) ||
      !Number.isFinite(this._smoothLook.y) ||
      !Number.isFinite(this._smoothLook.z)
    ) {
      this.camera.position.set(0, 8, 45);
      this.resetCamera(false);
      this.camera.lookAt(this._smoothLook);
    }
  }

  _updateWorldAtmosphere(w, audio, dt) {
    const safeDt = Number.isFinite(dt) ? Math.max(0.001, Math.min(0.1, dt)) : 0.016;
    if (w.skyDome) {
      w.skyDome.position.copy(this.camera.position);
    }
    if (w.scene && w.scene.fog && w.baseFogDensity) {
      const weatherMul = this.weatherMod.active ? this.weatherMod.fogMultiplier : 1.0;
      const beatLift = (audio.beatPulse || 0) * 0.08;
      const targetDensity = w.baseFogDensity * weatherMul * Math.max(0.65, 1.0 - audio.bass * 0.14 - beatLift);
      if (Number.isFinite(targetDensity)) {
        const fogDamp = 1.0 - Math.exp(-8.0 * safeDt);
        w.scene.fog.density += (targetDensity - w.scene.fog.density) * fogDamp;
      }
      if (!this.weatherMod.active || (this.weatherMode !== 'thunderstorm' && this.weatherMode !== 'snow')) {
        w.scene.fog.color.copy(this.sharedUniforms.uFogColor.value);
      }
    }
  }

  // ============================================================================
  // WORLD 0: OCEAN DIVER 3D (Visor HUD + Whales + Sharks + Mantas + Caustic Seabed)
  // ============================================================================
  _createSharkGroup() {
    const g = new THREE.Group();
    const sharkMat = new THREE.MeshStandardMaterial({
      color: 0x3b4d63,
      roughness: 0.34,
      metalness: 0.45
    });
    const bellyMat = new THREE.MeshStandardMaterial({
      color: 0xdbeafe,
      roughness: 0.42,
      metalness: 0.22
    });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });

    // Sleek tapered fusiform body (forward = -Z)
    const bodyGeo = new THREE.CylinderGeometry(0.45, 0.92, 4.4, 12);
    bodyGeo.rotateX(Math.PI / 2);
    const body = new THREE.Mesh(bodyGeo, sharkMat);
    body.scale.set(0.88, 0.95, 1.0);

    const snoutGeo = new THREE.ConeGeometry(0.92, 2.2, 12);
    snoutGeo.rotateX(-Math.PI / 2);
    const snout = new THREE.Mesh(snoutGeo, sharkMat);
    snout.position.z = -3.3;
    snout.scale.set(0.88, 0.72, 1.0);

    const bellyGeo = new THREE.CylinderGeometry(0.38, 0.80, 4.2, 10, 1, false, Math.PI * 0.5, Math.PI);
    bellyGeo.rotateX(Math.PI / 2);
    bellyGeo.rotateZ(Math.PI);
    const belly = new THREE.Mesh(bellyGeo, bellyMat);
    belly.position.set(0, -0.14, -0.2);

    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), eyeMat);
    eyeL.position.set(-0.54, 0.14, -2.55);
    const eyeR = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), eyeMat);
    eyeR.position.set(0.54, 0.14, -2.55);

    // Prominent triangular dorsal fin
    const dorsalShape = new THREE.Shape();
    dorsalShape.moveTo(0, 0);
    dorsalShape.lineTo(1.25, 0);
    dorsalShape.lineTo(0.35, 1.65);
    dorsalShape.closePath();
    const dorsalGeo = new THREE.ExtrudeGeometry(dorsalShape, { depth: 0.14, bevelEnabled: false });
    dorsalGeo.rotateY(Math.PI / 2);
    const dorsal = new THREE.Mesh(dorsalGeo, sharkMat);
    dorsal.position.set(-0.07, 0.65, -0.5);

    // Lateral pectoral fins
    const pecShape = new THREE.Shape();
    pecShape.moveTo(0, 0);
    pecShape.lineTo(1.6, -0.65);
    pecShape.lineTo(0.65, -1.1);
    pecShape.closePath();
    const pecGeo = new THREE.ExtrudeGeometry(pecShape, { depth: 0.09, bevelEnabled: false });
    pecGeo.rotateX(Math.PI / 2);

    const finL = new THREE.Mesh(pecGeo, sharkMat);
    finL.position.set(-0.55, -0.25, -1.2);
    finL.scale.set(-1, 1, 1);
    const finR = new THREE.Mesh(pecGeo, sharkMat);
    finR.position.set(0.55, -0.25, -1.2);
    g.add(finL, finR);

    // Articulated tail peduncle + vertical crescent caudal fin
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0, 2.1);
    const tailPeduncle = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.18, 2.2, 8), sharkMat);
    tailPeduncle.rotation.x = Math.PI / 2;
    tailPeduncle.position.z = 1.1;

    const crescentShape = new THREE.Shape();
    crescentShape.moveTo(0, 0.25);
    crescentShape.lineTo(1.15, 1.75);
    crescentShape.lineTo(0.45, 0.15);
    crescentShape.lineTo(0.45, -0.15);
    crescentShape.lineTo(0.95, -1.35);
    crescentShape.lineTo(0, -0.25);
    crescentShape.closePath();
    const caudalGeo = new THREE.ExtrudeGeometry(crescentShape, { depth: 0.10, bevelEnabled: false });
    caudalGeo.rotateY(-Math.PI / 2);
    const caudalFin = new THREE.Mesh(caudalGeo, sharkMat);
    caudalFin.position.set(0.05, 0, 2.15);

    tailPivot.add(tailPeduncle, caudalFin);
    g.add(body, snout, belly, eyeL, eyeR, dorsal, tailPivot);
    g.scale.setScalar(1.15);
    return { group: g, tailPivot, finL, finR };
  }

  _createWhaleGroup() {
    const g = new THREE.Group();
    const whaleMat = new THREE.MeshStandardMaterial({
      color: 0x163254,
      roughness: 0.42,
      metalness: 0.35
    });
    const bellyMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.55,
      metalness: 0.15
    });
    const grooveMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.65
    });

    const torsoGeo = new THREE.CylinderGeometry(2.0, 3.0, 12.5, 14);
    torsoGeo.rotateX(Math.PI / 2);
    const torso = new THREE.Mesh(torsoGeo, whaleMat);
    torso.scale.set(1.12, 0.92, 1.0);

    const headGeo = new THREE.SphereGeometry(3.0, 14, 12);
    headGeo.scale(1.02, 0.84, 1.75);
    const head = new THREE.Mesh(headGeo, whaleMat);
    head.position.set(0, 0.1, -7.8);

    const jawGeo = new THREE.SphereGeometry(2.6, 12, 10);
    jawGeo.scale(0.96, 0.48, 1.65);
    const jaw = new THREE.Mesh(jawGeo, bellyMat);
    jaw.position.set(0, -1.1, -7.6);

    for (let gr = -4; gr <= 4; gr++) {
      const groove = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.07, 11.0), grooveMat);
      groove.position.set(gr * 0.48, -2.25 + Math.abs(gr) * 0.16, -4.2);
      g.add(groove);
    }

    const wingGeo = new THREE.BoxGeometry(8.5, 0.28, 2.2);
    wingGeo.translate(-4.25, 0, 0.4);
    const flipperLPivot = new THREE.Group();
    flipperLPivot.position.set(-2.6, -0.7, -3.5);
    const flipperL = new THREE.Mesh(wingGeo, whaleMat);
    flipperL.rotation.y = -0.35;
    flipperLPivot.add(flipperL);

    const wingGeoR = new THREE.BoxGeometry(8.5, 0.28, 2.2);
    wingGeoR.translate(4.25, 0, 0.4);
    const flipperRPivot = new THREE.Group();
    flipperRPivot.position.set(2.6, -0.7, -3.5);
    const flipperR = new THREE.Mesh(wingGeoR, whaleMat);
    flipperR.rotation.y = 0.35;
    flipperRPivot.add(flipperR);

    const dorsal = new THREE.Mesh(new THREE.ConeGeometry(0.75, 1.5, 6), whaleMat);
    dorsal.position.set(0, 2.4, 2.6);
    dorsal.rotation.x = -0.45;

    const flukePivot = new THREE.Group();
    flukePivot.position.set(0, 0, 5.8);
    const peduncle = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 0.78, 7.6, 10), whaleMat);
    peduncle.rotation.x = Math.PI / 2;
    peduncle.position.z = 3.6;

    const flukeShape = new THREE.Shape();
    flukeShape.moveTo(0, 0);
    flukeShape.lineTo(-5.2, 2.4);
    flukeShape.lineTo(-4.4, 0.5);
    flukeShape.lineTo(0, 1.15);
    flukeShape.lineTo(4.4, 0.5);
    flukeShape.lineTo(5.2, 2.4);
    flukeShape.closePath();
    const flukeGeo = new THREE.ExtrudeGeometry(flukeShape, { depth: 0.24, bevelEnabled: false });
    flukeGeo.rotateX(Math.PI / 2);
    const flukeMesh = new THREE.Mesh(flukeGeo, whaleMat);
    flukeMesh.position.set(0, 0.12, 7.1);

    flukePivot.add(peduncle, flukeMesh);
    g.add(torso, head, jaw, flipperLPivot, flipperRPivot, dorsal, flukePivot);

    const sonarRingGeo = new THREE.RingGeometry(2.5, 3.2, 32);
    const sonarRingMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const sonarRing = new THREE.Mesh(sonarRingGeo, sonarRingMat);
    sonarRing.position.set(0, 0, -11);
    sonarRing.visible = false;
    g.add(sonarRing);

    g.scale.setScalar(1.05);
    return { group: g, flukePivot, flipperLPivot, flipperRPivot, sonarRing, sonarRingMat };
  }

  _createMantaGeometry() {
    // Organic swept manta ray mesh (body + flexible wings deformed in GPU shader)
    const positions = [];
    const normals = [];
    const indices = [];
    const nx = 14;
    const nz = 8;
    const halfSpan = 3.8;
    for (let ix = 0; ix <= nx; ix++) {
      const u = (ix / nx) * 2 - 1; // -1..1 across wingspan
      const x = u * halfSpan;
      const absU = Math.abs(u);
      const chord = Math.max(0.28, (1.0 - absU * 0.86) * 2.8);
      const sweepZ = absU * 1.15;
      for (let iz = 0; iz <= nz; iz++) {
        const v = (iz / nz) * 2 - 1; // -1 (front) .. +1 (back)
        const z = v * chord * 0.5 + sweepZ;
        const thickness = (1.0 - absU * 0.9) * (1.0 - v * v) * 0.24;
        const y = thickness * 0.5;
        positions.push(x, y, z);
        normals.push(u * 0.18, 1.0, v * 0.18);
      }
    }
    for (let ix = 0; ix < nx; ix++) {
      for (let iz = 0; iz < nz; iz++) {
        const a = ix * (nz + 1) + iz;
        const b = (ix + 1) * (nz + 1) + iz;
        indices.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
    // Tail whip
    const tailBase = positions.length / 3;
    positions.push(-0.08, 0.0, 1.35, 0.08, 0.0, 1.35, 0.0, 0.02, 4.4);
    normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    indices.push(tailBase, tailBase + 2, tailBase + 1);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  _buildAquariumWorld() {
    const scene = new THREE.Scene();
    const baseFogDensity = 0.0056;
    scene.fog = new THREE.FogExp2(VORTEX_3D_PALETTES[0].bg, baseFogDensity);
    const u = this.sharedUniforms;

    const skyDome = this._createSkyDome(0.0);
    scene.add(skyDome);

    // Underwater lighting for articulated PBR megafauna (whales & sharks)
    const hemi = new THREE.HemisphereLight(0x67e8f9, 0x011224, 1.35);
    scene.add(hemi);
    const sunLight = new THREE.DirectionalLight(0xbae6fd, 1.25);
    sunLight.position.set(25, 95, 18);
    scene.add(sunLight);
    const abyssRim = new THREE.DirectionalLight(0x22d3ee, 0.55);
    abyssRim.position.set(-30, -35, -40);
    scene.add(abyssRim);

    // 1. Ocean Surface Plane at y = +46 (Additive Snell waves)
    const surfaceGeo = new THREE.PlaneGeometry(340, 340, 48, 48);
    surfaceGeo.rotateX(Math.PI / 2);
    const surfaceMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: u.uTime, uMid: u.uMid, uBeat: u.uBeat,
        uPalPrimary: u.uPalPrimary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        uniform float uTime;
        uniform float uMid;
        varying vec2 vUvPos;
        varying float vCrest;
        void main() {
          vec3 p = position;
          float w1 = sin(p.x * 0.055 + uTime * 1.4) * cos(p.z * 0.048 - uTime * 1.1);
          float w2 = sin((p.x + p.z) * 0.09 - uTime * 2.1) * 0.5;
          p.y += (w1 + w2) * (1.6 + uMid * 1.4);
          vUvPos = p.xz;
          vCrest = clamp((w1 + w2) * 0.5 + 0.5, 0.0, 1.0);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uBeat;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalAccent;
        varying vec2 vUvPos;
        varying float vCrest;
        void main() {
          float distFade = exp(-dot(vUvPos, vUvPos) * 0.00009);
          vec3 col = mix(uPalPrimary, uPalAccent, pow(max(0.0001, vCrest), 1.6));
          float alpha = (0.14 + vCrest * 0.24 + uBeat * 0.12) * distFade;
          gl_FragColor = vec4(col * alpha, alpha);
        }
      `
    });
    const waterSurface = new THREE.Mesh(surfaceGeo, surfaceMat);
    waterSurface.position.y = 46;
    waterSurface.frustumCulled = false;
    scene.add(waterSurface);

    // 2. Volumetric God Rays (InstancedMesh, 16 additive cones descending from surface)
    const rayCount = 16;
    const rayGeo = new THREE.CylinderGeometry(2.6, 16.5, 96, 16, 1, true);
    const rayPhases = new Float32Array(rayCount);
    for (let i = 0; i < rayCount; i++) rayPhases[i] = (i / rayCount) * Math.PI * 2;
    rayGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(rayPhases, 1));
    const rayMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: u.uTime, uMid: u.uMid, uBeat: u.uBeat, uChroma: u.uChroma,
        uPalPrimary: u.uPalPrimary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        attribute float aPhase;
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        varying float vPhase;
        void main() {
          vUv = uv;
          vPhase = aPhase;
          vec3 p = position;
          p.x += sin(uTime * 0.45 + aPhase) * (1.0 - uv.y) * 4.5;
          vec4 localPos = vec4(p, 1.0);
          vec3 nrm = normal;
          #ifdef USE_INSTANCING
            localPos = instanceMatrix * localPos;
            nrm = mat3(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz) * nrm;
          #endif
          vec4 wp = modelMatrix * localPos;
          vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * nrm);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uMid;
        uniform float uBeat;
        uniform float uChroma;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalAccent;
        varying vec2 vUv;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        varying float vPhase;
        void main() {
          float edgeSoft = pow(max(0.0001, abs(dot(normalize(vWorldNormal), normalize(vViewDir)))), 2.1);
          float vertFade = smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.78, 1.0, vUv.y));
          float shimmer = 0.65 + 0.35 * sin(vUv.x * 18.8495 + uTime * 0.9 + vPhase);
          float intensity = edgeSoft * vertFade * shimmer * (0.09 + uMid * 0.08 + uBeat * 0.06);
          vec3 col = mix(uPalPrimary, uPalAccent, 0.45 + uChroma * 0.35);
          gl_FragColor = vec4(col * intensity, intensity);
        }
      `
    });
    const godRays = new THREE.InstancedMesh(rayGeo, rayMat, rayCount);
    godRays.frustumCulled = false;
    for (let i = 0; i < rayCount; i++) {
      const ang = (i / rayCount) * Math.PI * 2;
      const rad = 24 + (i % 4) * 24;
      this._dummy.position.set(Math.cos(ang) * rad, 5, Math.sin(ang) * rad - 22);
      this._dummy.rotation.set(0.06 * Math.sin(i), 0, -0.14 + (i % 2) * 0.08);
      this._dummy.scale.set(0.85 + (i % 3) * 0.25, 1, 0.85 + (i % 3) * 0.25);
      this._dummy.updateMatrix();
      godRays.setMatrixAt(i, this._dummy.matrix);
    }
    godRays.instanceMatrix.needsUpdate = true;
    scene.add(godRays);

    // 3. Continuous Seabed with GPU Dual-Layer Caustics (y = -28)
    const seabedGeo = new THREE.PlaneGeometry(360, 360, 110, 110);
    seabedGeo.rotateX(-Math.PI / 2);
    const seabedMat = new THREE.ShaderMaterial({
      extensions: { derivatives: true },
      uniforms: {
        uTime: u.uTime, uScrollZ: u.uScrollZ,
        uMid: u.uMid, uBass: u.uBass, uBeat: u.uBeat,
        uFreq: u.uFreq, uDetail: u.uDetail, uChroma: u.uChroma, uBiome: u.uBiome,
        uFogColor: u.uFogColor, uPalPrimary: u.uPalPrimary, uPalSecondary: u.uPalSecondary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        uniform float uTime;
        uniform float uScrollZ;
        uniform float uFreq;
        uniform float uDetail;
        uniform float uBiome;
        varying vec3 vWorldPos;
        varying vec2 vCausticUv;
        varying float vHeight;
        ${VORTEX_GLSL_COMMON}
        void main() {
          vec3 p = position;
          float wz = p.z - uScrollZ * 0.35;
          float f = 0.024 + uFreq * 0.042;
          float dunes = vFbm4(vec2(p.x * f, wz * f));
          float trench = 1.0 - smoothstep(10.0, 60.0, abs(p.x)) * 0.65;
          float b0 = dunes * (7.5 + uDetail * 5.0) - trench * 4.0;
          float b1 = pow(max(0.0001, dunes), 1.6) * (12.0 + uDetail * 7.0);
          float b2 = sin(p.x * f * 2.2 + wz * f * 1.4) * 3.5 + dunes * 4.5;
          float h = mix(b0, b1, clamp(uBiome, 0.0, 1.0));
          h = mix(h, b2, clamp(uBiome - 1.0, 0.0, 1.0));
          p.y += h;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorldPos = wp.xyz;
          vCausticUv = vec2(p.x, wz) * (0.065 + uDetail * 0.045);
          vHeight = clamp((h + 4.0) / 14.0, 0.0, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uMid;
        uniform float uBeat;
        uniform float uDetail;
        uniform float uChroma;
        uniform vec3 uFogColor;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec3 vWorldPos;
        varying vec2 vCausticUv;
        varying float vHeight;
        ${VORTEX_GLSL_COMMON}
        void main() {
          #if defined(GL_OES_standard_derivatives) || __VERSION__ >= 300
            vec3 nrm = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
          #else
            vec3 nrm = vec3(0.0, 1.0, 0.0);
          #endif
          float diff = clamp(dot(nrm, normalize(vec3(0.3, 0.9, 0.25))), 0.0, 1.0);

          vec2 uv1 = vCausticUv + vec2(uTime * 0.14, -uTime * 0.11);
          vec2 uv2 = vCausticUv * 1.35 + vec2(-uTime * 0.12, uTime * 0.16);
          float c1 = abs(sin(uv1.x * 4.5 + sin(uv1.y * 4.2 + uTime * 0.9)));
          float c2 = abs(cos(uv2.y * 4.8 + cos(uv2.x * 4.1 - uTime * 0.8)));
          float caustic = pow(max(0.0001, 1.0 - min(c1, c2)), 3.2 + uDetail * 2.4);

          vec3 sandCol = mix(uFogColor * 1.25, uPalSecondary * 0.35, 0.32 + vHeight * 0.45) * (0.35 + diff * 0.65);
          vec3 causticCol = mix(uPalPrimary, uPalAccent, 0.55 + uChroma * 0.25);
          vec3 col = sandCol + causticCol * caustic * (0.48 + uMid * 0.75 + uBeat * 0.35);

          float dist = length(cameraPosition - vWorldPos);
          col = vFogBlend(col, uFogColor, dist, 0.0062);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const seabed = new THREE.Mesh(seabedGeo, seabedMat);
    seabed.position.y = -28;
    seabed.frustumCulled = false;
    scene.add(seabed);

    // 3b. Instanced Seafloor Kelp & Bioluminescent Coral Spires (84 instances with GPU current sway)
    const kelpCount = 84;
    const kelpGeo = new THREE.CylinderGeometry(0.14, 0.58, 1.0, 6, 4);
    kelpGeo.translate(0, 0.5, 0);
    const kelpPhases = new Float32Array(kelpCount);
    for (let i = 0; i < kelpCount; i++) kelpPhases[i] = i * 0.73;
    kelpGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(kelpPhases, 1));
    const kelpMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: u.uTime, uBeat: u.uBeat, uBio: u.uBio,
        uFogColor: u.uFogColor, uPalPrimary: u.uPalPrimary, uPalSecondary: u.uPalSecondary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        attribute float aPhase;
        uniform float uTime;
        varying float vH;
        varying float vPhase;
        varying vec3 vWorldPos;
        void main() {
          vH = position.y;
          vPhase = aPhase;
          vec3 p = position;
          p.x += sin(uTime * 1.1 + aPhase + p.y * 2.5) * p.y * 0.32;
          p.z += cos(uTime * 0.9 + aPhase + p.y * 2.1) * p.y * 0.26;
          vec4 localPos = vec4(p, 1.0);
          #ifdef USE_INSTANCING
            localPos = instanceMatrix * localPos;
          #endif
          vec4 wp = modelMatrix * localPos;
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uBeat;
        uniform float uBio;
        uniform vec3 uFogColor;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying float vH;
        varying float vPhase;
        varying vec3 vWorldPos;
        ${VORTEX_GLSL_COMMON}
        void main() {
          vec3 base = mix(uPalSecondary * 0.45, uPalPrimary, fract(vPhase * 0.37));
          vec3 tipGlow = uPalAccent * smoothstep(0.55, 1.0, vH) * (0.45 + uBeat * 0.45 + uBio * 0.5);
          vec3 col = base * (0.4 + vH * 0.65) + tipGlow;
          float dist = length(cameraPosition - vWorldPos);
          col = vFogBlend(col, uFogColor, dist, 0.0062);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const kelpMesh = new THREE.InstancedMesh(kelpGeo, kelpMat, kelpCount);
    kelpMesh.frustumCulled = false;
    for (let i = 0; i < kelpCount; i++) {
      const ang = i * 2.39996;
      const rad = 18 + Math.sqrt(i / kelpCount) * 115;
      const kx = Math.cos(ang) * rad;
      const kz = Math.sin(ang) * rad - 18;
      const isCoral = (i % 3) === 0;
      this._dummy.position.set(kx, -27.2, kz);
      this._dummy.rotation.set((i % 5 - 2) * 0.06, i * 0.8, (i % 4 - 1.5) * 0.06);
      this._dummy.scale.set(isCoral ? 2.1 : 1.0, isCoral ? (3.5 + (i % 4) * 1.1) : (8.5 + (i % 6) * 2.8), isCoral ? 2.1 : 1.0);
      this._dummy.updateMatrix();
      kelpMesh.setMatrixAt(i, this._dummy.matrix);
    }
    kelpMesh.instanceMatrix.needsUpdate = true;
    scene.add(kelpMesh);

    // 4. MEGAFAUNA MARINA RECONOCIBLE
    // 4a. 4 Ballenas Jorobadas Majestuosas (siluetas lejanas emergiendo de la niebla abisal)
    const whales = [];
    const whaleConfigs = [
      { radius: 74, y: 12, speed: 0.095, phase: 0.0, scale: 1.15 },
      { radius: 92, y: -4, speed: 0.075, phase: 1.85, scale: 1.32 },
      { radius: 68, y: 20, speed: 0.11, phase: 3.45, scale: 1.0 },
      { radius: 105, y: 4, speed: 0.065, phase: 5.05, scale: 1.4 }
    ];
    whaleConfigs.forEach((cfg, idx) => {
      const wh = this._createWhaleGroup();
      wh.idx = idx;
      wh.swimRadius = cfg.radius;
      wh.baseY = cfg.y;
      wh.speed = cfg.speed;
      wh.swimPhase = cfg.phase;
      wh.sonarLife = 0;
      wh.sonarScale = 0.5;
      wh.group.scale.setScalar(cfg.scale);
      scene.add(wh.group);
      whales.push(wh);
    });

    // 4b. 12 Tiburones Patrullando a Distintas Profundidades
    const sharks = [];
    for (let s = 0; s < 12; s++) {
      const sh = this._createSharkGroup();
      const ang = (s / 12) * Math.PI * 2;
      const radius = 26 + (s % 4) * 12.5;
      const baseY = -16 + (s % 5) * 7.5;
      sh.patrolAngle = ang;
      sh.patrolRadius = radius;
      sh.baseY = baseY;
      sh.speed = 0.22 + (s % 3) * 0.07;
      sh.phase = s * 1.15;
      sh.group.scale.setScalar(0.95 + (s % 3) * 0.22);
      scene.add(sh.group);
      sharks.push(sh);
    }

    // 4c. 14 Mantarrayas con Aleteo Orgánico en GPU (InstancedMesh)
    const mantaCount = 14;
    const mantaGeo = this._createMantaGeometry();
    const mantaPhases = new Float32Array(mantaCount);
    for (let i = 0; i < mantaCount; i++) mantaPhases[i] = i * 1.27;
    mantaGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(mantaPhases, 1));
    const mantaMat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uTime: u.uTime, uMid: u.uMid, uBeat: u.uBeat,
        uFogColor: u.uFogColor, uPalPrimary: u.uPalPrimary, uPalSecondary: u.uPalSecondary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        attribute float aPhase;
        uniform float uTime;
        uniform float uMid;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        varying float vWing;
        void main() {
          vec3 p = position;
          float span = abs(p.x);
          float wingFactor = smoothstep(0.35, 3.6, span);
          vWing = wingFactor;
          float flap = sin(uTime * (2.6 + uMid * 2.4) + aPhase - span * 0.42);
          p.y += flap * wingFactor * (0.95 + uMid * 0.55);
          vec4 localPos = vec4(p, 1.0);
          vec3 nrm = normal;
          #ifdef USE_INSTANCING
            localPos = instanceMatrix * localPos;
            nrm = mat3(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz) * nrm;
          #endif
          vec4 wp = modelMatrix * localPos;
          vWorldPos = wp.xyz;
          vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * nrm);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uBeat;
        uniform vec3 uFogColor;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        varying float vWing;
        ${VORTEX_GLSL_COMMON}
        void main() {
          float fres = pow(max(0.0001, 1.0 - abs(dot(normalize(vWorldNormal), normalize(vViewDir)))), 1.8);
          vec3 bodyCol = mix(uFogColor * 1.4, uPalSecondary * 0.65, 0.55);
          vec3 col = bodyCol + mix(uPalPrimary, uPalAccent, vWing) * (fres * 0.85 + vWing * 0.35 + uBeat * 0.25);
          float dist = length(cameraPosition - vWorldPos);
          col = vFogBlend(col, uFogColor, dist, 0.0056);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const mantaMesh = new THREE.InstancedMesh(mantaGeo, mantaMat, mantaCount);
    mantaMesh.frustumCulled = false;
    const mantas = [];
    for (let i = 0; i < mantaCount; i++) {
      const ang = (i / mantaCount) * Math.PI * 2;
      const rad = 32 + (i % 4) * 14;
      mantas.push({
        angle: ang,
        radius: rad,
        baseY: -6 + (i % 5) * 5.2,
        speed: 0.16 + (i % 3) * 0.05,
        phase: i * 1.4,
        scale: 0.82 + (i % 3) * 0.22
      });
    }
    scene.add(mantaMesh);

    // 5. Bioluminescent GPU Jellyfish (InstancedMesh, 32 merged bell+tentacle instances)
    const jellyGeo = this._createJellyfishCombinedGeometry();
    const jellyCount = 32;
    const jellyPhases = new Float32Array(jellyCount);
    for (let i = 0; i < jellyCount; i++) jellyPhases[i] = i * 1.37;
    jellyGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(jellyPhases, 1));
    const jellyMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: u.uTime, uBeat: u.uBeat, uBio: u.uBio, uMid: u.uMid,
        uPalPrimary: u.uPalPrimary, uPalSecondary: u.uPalSecondary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        attribute float aPhase;
        attribute float aPart;
        uniform float uTime;
        uniform float uBeat;
        uniform float uBio;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        varying float vPart;
        varying float vPhase;
        void main() {
          vPart = aPart;
          vPhase = aPhase;
          vec3 p = position;
          float swimT = uTime * (1.9 + uBeat * 0.6 + uBio * 0.8) + aPhase;
          float pulse = sin(swimT);
          if (aPart < 0.5) {
            float flare = 1.0 + pulse * (0.16 + uBio * 0.14);
            p.xz *= flare;
            p.y -= pulse * 0.22;
          } else {
            float depth = clamp(-p.y / 3.8, 0.0, 1.0);
            p.x += sin(swimT * 1.3 + depth * 4.5) * depth * (0.65 + uBio * 0.45);
            p.z += cos(swimT * 1.1 + depth * 4.0) * depth * (0.65 + uBio * 0.45);
          }
          vec4 localPos = vec4(p, 1.0);
          vec3 nrm = normal;
          #ifdef USE_INSTANCING
            localPos = instanceMatrix * localPos;
            nrm = mat3(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz) * nrm;
          #endif
          vec4 wp = modelMatrix * localPos;
          vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * nrm);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBeat;
        uniform float uBio;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        varying float vPart;
        varying float vPhase;
        void main() {
          float ndv = abs(dot(normalize(vWorldNormal), normalize(vViewDir)));
          float fres = pow(max(0.0001, 1.0 - ndv), 1.85);
          float pulse = 0.65 + 0.35 * sin(uTime * 2.4 + vPhase);
          vec3 baseCol = mix(uPalSecondary, uPalPrimary, fract(vPhase * 0.31));
          vec3 col = mix(baseCol, uPalAccent, fres * 0.78 + uBeat * 0.25);
          float alpha = (vPart < 0.5 ? (0.34 + fres * 0.58) : (0.28 + fres * 0.42)) * (0.75 + pulse * 0.25 + uBio * 0.35);
          gl_FragColor = vec4(col * alpha, alpha);
        }
      `
    });
    const jellyMesh = new THREE.InstancedMesh(jellyGeo, jellyMat, jellyCount);
    jellyMesh.frustumCulled = false;
    const jellies = [];
    for (let i = 0; i < jellyCount; i++) {
      const ang = (i / jellyCount) * Math.PI * 2;
      const rad = 18 + (i % 5) * 14;
      jellies.push({
        x: Math.cos(ang) * rad,
        y: -10 + (i % 7) * 5.2,
        z: Math.sin(ang) * rad - 16,
        phase: i * 1.1,
        scale: 0.72 + (i % 4) * 0.26,
        speed: 0.35 + (i % 3) * 0.14
      });
    }
    scene.add(jellyMesh);

    // 6. Varied Schooling Fish (240 Reef Fish + 120 Deep Pelagic Fish with GPU tail swim)
    const createFishSchoolMesh = (count, isDeep) => {
      const fishGeo = new THREE.ConeGeometry(isDeep ? 0.32 : 0.38, isDeep ? 1.85 : 2.1, 5);
      fishGeo.rotateX(Math.PI / 2);
      fishGeo.scale(0.55, 1.0, 1.0);
      const fishPhases = new Float32Array(count);
      for (let i = 0; i < count; i++) fishPhases[i] = i * (isDeep ? 0.61 : 0.43);
      fishGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(fishPhases, 1));
      const fishMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: u.uTime, uSpeed: u.uSpeed, uBass: u.uBass, uBeat: u.uBeat,
          uFogColor: u.uFogColor,
          uPalPrimary: isDeep ? u.uPalSecondary : u.uPalPrimary,
          uPalAccent: u.uPalAccent
        },
        vertexShader: `
          attribute float aPhase;
          uniform float uTime;
          uniform float uSpeed;
          uniform float uBass;
          varying vec3 vWorldPos;
          varying vec3 vWorldNormal;
          varying vec3 vViewDir;
          varying float vPhase;
          void main() {
            vPhase = aPhase;
            vec3 p = position;
            float tailFactor = clamp(-p.z * 0.5 + 0.5, 0.0, 1.0);
            p.x += sin(uTime * (8.5 + uSpeed * 8.0 + uBass * 5.0) + aPhase + p.z * 2.2) * tailFactor * 0.26;
            vec4 localPos = vec4(p, 1.0);
            vec3 nrm = normal;
            #ifdef USE_INSTANCING
              localPos = instanceMatrix * localPos;
              nrm = mat3(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz) * nrm;
            #endif
            vec4 wp = modelMatrix * localPos;
            vWorldPos = wp.xyz;
            vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * nrm);
            vViewDir = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform float uBeat;
          uniform vec3 uFogColor;
          uniform vec3 uPalPrimary;
          uniform vec3 uPalAccent;
          varying vec3 vWorldPos;
          varying vec3 vWorldNormal;
          varying vec3 vViewDir;
          varying float vPhase;
          ${VORTEX_GLSL_COMMON}
          void main() {
            float fres = pow(max(0.0001, 1.0 - abs(dot(normalize(vWorldNormal), normalize(vViewDir)))), 1.6);
            vec3 col = mix(uPalPrimary * 0.55, uPalAccent, fres * 0.85 + uBeat * 0.25);
            col *= (0.72 + fres * 0.78);
            float dist = length(cameraPosition - vWorldPos);
            col = vFogBlend(col, uFogColor, dist, 0.0054);
            gl_FragColor = vec4(col, 1.0);
          }
        `
      });
      const mesh = new THREE.InstancedMesh(fishGeo, fishMat, count);
      mesh.frustumCulled = false;
      return mesh;
    };

    const fishCount = 240;
    const fishMesh = createFishSchoolMesh(fishCount, false);
    const fishData = [];
    for (let i = 0; i < fishCount; i++) {
      const streamIdx = i % 4;
      const angle = (i / fishCount) * Math.PI * 4 + streamIdx * 1.57;
      const rad = 18 + (i % 12) * 3.8;
      const pos = new THREE.Vector3(
        Math.cos(angle) * rad,
        -12 + streamIdx * 7.2 + Math.sin(i * 0.5) * 3.0,
        Math.sin(angle) * rad - 16.0
      );
      const vel = new THREE.Vector3(-Math.sin(angle) * 8.0, 0, Math.cos(angle) * 8.0);
      fishData.push({
        pos, vel, streamIdx,
        angle, radius: rad,
        y: pos.y,
        speed: 0.45 + (i % 5) * 0.09,
        bobPhase: i * 0.37,
        scale: 0.68 + (i % 4) * 0.16
      });
    }
    scene.add(fishMesh);

    const deepFishCount = 120;
    const deepFishMesh = createFishSchoolMesh(deepFishCount, true);
    const deepFishData = [];
    for (let i = 0; i < deepFishCount; i++) {
      const a = (i / deepFishCount) * Math.PI * 2;
      const rad = 36 + (i % 8) * 6.5;
      deepFishData.push({
        angle: a,
        radius: rad,
        y: -21 + (i % 7) * 4.2,
        speed: -(0.28 + (i % 4) * 0.07),
        bobPhase: i * 0.51,
        scale: 0.72 + (i % 3) * 0.22
      });
    }
    scene.add(deepFishMesh);

    // 7. Bioluminescent Attractor Orbs (triggered by Bass / Bio-Input / Pointer)
    const attractorOrbs = [];
    const orbGeo = new THREE.SphereGeometry(1.05, 14, 14);
    const ringGeo = new THREE.RingGeometry(0.8, 1.35, 28);
    for (let o = 0; o < 5; o++) {
      const orbMat = new THREE.MeshBasicMaterial({
        color: o % 2 === 0 ? 0x00ffcc : 0x38bdf8,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const orbMesh = new THREE.Mesh(orbGeo, orbMat);
      orbMesh.visible = false;
      const haloSprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.glowTexture,
          color: o % 2 === 0 ? 0x00ffcc : 0x38bdf8,
          transparent: true,
          opacity: 0.8,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      haloSprite.scale.set(7.0, 7.0, 1);
      orbMesh.add(haloSprite);
      scene.add(orbMesh);

      const waveMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const waveMesh = new THREE.Mesh(ringGeo, waveMat);
      waveMesh.visible = false;
      scene.add(waveMesh);

      attractorOrbs.push({
        active: false,
        energy: 0,
        pos: new THREE.Vector3(),
        mesh: orbMesh,
        halo: haloSprite,
        waveMesh,
        waveMat,
        waveProgress: 1.0
      });
    }

    // 8. Bioluminescent Plankton + Foreground Micro-Particles (1400 GPU particles)
    const planktonCount = 1400;
    const pPos = new Float32Array(planktonCount * 3);
    const pSeed = new Float32Array(planktonCount);
    for (let i = 0; i < planktonCount; i++) {
      const isForeground = i < 260;
      const spread = isForeground ? 78 : 190;
      pPos[i * 3] = (Math.random() - 0.5) * spread;
      pPos[i * 3 + 1] = -25 + Math.random() * 68;
      pPos[i * 3 + 2] = (Math.random() - 0.5) * spread;
      pSeed[i] = Math.random() * 100.0;
    }
    const planktonGeo = new THREE.BufferGeometry();
    planktonGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
    planktonGeo.setAttribute('aSeed', new THREE.BufferAttribute(pSeed, 1));
    const planktonMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: u.uTime, uTreble: u.uTreble, uBeat: u.uBeat, uBio: u.uBio,
        uPalPrimary: u.uPalPrimary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        attribute float aSeed;
        uniform float uTime;
        uniform float uTreble;
        uniform float uBeat;
        uniform float uBio;
        varying float vTwinkle;
        void main() {
          vec3 p = position;
          p.x += sin(uTime * 0.65 + aSeed) * 3.2;
          p.y += cos(uTime * 0.50 + aSeed * 1.3) * 2.4 + uBio * 2.0;
          p.z += sin(uTime * 0.55 + aSeed * 0.7) * 3.2;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vTwinkle = 0.5 + 0.5 * sin(uTime * (2.5 + uTreble * 5.0) + aSeed * 3.1);
          float sz = (2.2 + vTwinkle * 2.6 + uBeat * 2.0 + uTreble * 2.2) * (85.0 / max(10.0, -mv.z));
          gl_PointSize = clamp(sz, 1.4, 9.5);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uPalPrimary;
        uniform vec3 uPalAccent;
        varying float vTwinkle;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r2 = dot(c, c);
          if (r2 > 0.25) discard;
          float glow = exp(-r2 * 14.0);
          vec3 col = mix(uPalPrimary, uPalAccent, vTwinkle);
          gl_FragColor = vec4(col * glow * (0.65 + vTwinkle * 0.5), glow);
        }
      `
    });
    const planktonPoints = new THREE.Points(planktonGeo, planktonMat);
    planktonPoints.frustumCulled = false;
    scene.add(planktonPoints);

    // 9. Rising Bubble Streams (450 GPU-looped additive rings)
    const bubbleCount = 450;
    const bPos = new Float32Array(bubbleCount * 3);
    const bSeed = new Float32Array(bubbleCount);
    for (let i = 0; i < bubbleCount; i++) {
      bPos[i * 3] = (Math.random() - 0.5) * 140;
      bPos[i * 3 + 1] = -26 + Math.random() * 70;
      bPos[i * 3 + 2] = (Math.random() - 0.5) * 140;
      bSeed[i] = Math.random() * 50.0;
    }
    const bubbleGeo = new THREE.BufferGeometry();
    bubbleGeo.setAttribute('position', new THREE.BufferAttribute(bPos, 3));
    bubbleGeo.setAttribute('aSeed', new THREE.BufferAttribute(bSeed, 1));
    const bubbleMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: u.uTime, uSpeed: u.uSpeed, uTreble: u.uTreble, uBeat: u.uBeat,
        uPalAccent: u.uPalAccent
      },
      vertexShader: `
        attribute float aSeed;
        uniform float uTime;
        uniform float uSpeed;
        uniform float uTreble;
        uniform float uBeat;
        varying float vAlpha;
        void main() {
          vec3 p = position;
          float rise = uTime * (4.5 + uSpeed * 8.0 + uTreble * 5.0) + aSeed * 1.9;
          p.y = -26.0 + mod(p.y + 26.0 + rise, 70.0);
          p.x += sin(uTime * 1.8 + aSeed) * 1.4;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vAlpha = smoothstep(-26.0, -16.0, p.y) * (1.0 - smoothstep(34.0, 44.0, p.y));
          float sz = (2.8 + uBeat * 2.2) * (95.0 / max(12.0, -mv.z));
          gl_PointSize = clamp(sz, 1.8, 11.5);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uPalAccent;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r = length(c);
          if (r > 0.5) discard;
          float rim = smoothstep(0.22, 0.44, r) * (1.0 - smoothstep(0.44, 0.5, r));
          float core = exp(-r * r * 18.0) * 0.25;
          float a = (rim * 0.9 + core) * vAlpha;
          gl_FragColor = vec4(uPalAccent * a, a);
        }
      `
    });
    const bubblePoints = new THREE.Points(bubbleGeo, bubbleMat);
    bubblePoints.frustumCulled = false;
    scene.add(bubblePoints);

    // 10. VISOR DE BUZO HUD (Isolated hudScene + fog:false + VORTEX safe-area layout)
    const hudScene = new THREE.Scene();
    hudScene.fog = null;
    const diverHudGroup = new THREE.Group();
    hudScene.add(diverHudGroup);

    const cornerCanvas = document.createElement('canvas');
    cornerCanvas.width = 512;
    cornerCanvas.height = 512;
    const cCtx = cornerCanvas.getContext('2d');
    const visorGrad = cCtx.createRadialGradient(256, 256, 185, 256, 256, 335);
    visorGrad.addColorStop(0, 'rgba(1, 14, 28, 0)');
    visorGrad.addColorStop(0.78, 'rgba(1, 18, 36, 0.14)');
    visorGrad.addColorStop(0.92, 'rgba(1, 12, 24, 0.56)');
    visorGrad.addColorStop(1.0, 'rgba(0, 6, 14, 0.85)');
    cCtx.fillStyle = visorGrad;
    cCtx.fillRect(0, 0, 512, 512);
    cCtx.strokeStyle = 'rgba(0, 240, 255, 0.42)';
    cCtx.lineWidth = 3.5;
    this._roundRectPath(cCtx, 14, 14, 484, 484, 72);
    cCtx.stroke();

    const visorOverlayTex = new THREE.CanvasTexture(cornerCanvas);
    const visorOverlayMat = new THREE.MeshBasicMaterial({
      map: visorOverlayTex,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
      depthWrite: false,
      fog: false
    });
    const visorOverlayPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.65, 1.52), visorOverlayMat);
    visorOverlayPlane.position.set(0, 0, -1.16);
    visorOverlayPlane.renderOrder = 10;
    diverHudGroup.add(visorOverlayPlane);

    // Top Degree Compass (below VORTEX topbar, shifts slightly right so left dock never clips)
    const compassCanvas = document.createElement('canvas');
    compassCanvas.width = 512;
    compassCanvas.height = 72;
    const compassCtx = compassCanvas.getContext('2d');
    const compassTexture = new THREE.CanvasTexture(compassCanvas);
    const compassMat = new THREE.MeshBasicMaterial({
      map: compassTexture,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
      depthWrite: false,
      fog: false
    });
    const compassPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.105), compassMat);
    compassPlane.position.set(0.08, 0.50, -1.12);
    compassPlane.renderOrder = 11;
    diverHudGroup.add(compassPlane);

    // Circular Mini-Sonar (Safe area: clears 336px left dock & bottom controls, tracks 4 whales + 12 sharks)
    const sonarGroup = new THREE.Group();
    sonarGroup.position.set(-0.34, -0.43, -1.12);
    const sonarFaceMat = new THREE.MeshBasicMaterial({
      color: 0x021b2d, transparent: true, opacity: 0.82, depthTest: false, depthWrite: false, fog: false
    });
    const sonarFace = new THREE.Mesh(new THREE.CircleGeometry(0.102, 32), sonarFaceMat);
    const sonarBezelMat = new THREE.MeshBasicMaterial({
      color: 0x10b981, transparent: true, opacity: 0.92, depthTest: false, depthWrite: false, fog: false
    });
    const sonarBezel = new THREE.Mesh(new THREE.RingGeometry(0.099, 0.108, 32), sonarBezelMat);
    const sonarRingMidMat = new THREE.MeshBasicMaterial({
      color: 0x047857, transparent: true, opacity: 0.65, depthTest: false, depthWrite: false, fog: false
    });
    const sonarRingMid = new THREE.Mesh(new THREE.RingGeometry(0.052, 0.055, 28), sonarRingMidMat);
    const sonarHandPivot = new THREE.Group();
    const sonarHandMat = new THREE.MeshBasicMaterial({
      color: 0x34d399, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false, fog: false
    });
    const sonarHand = new THREE.Mesh(new THREE.PlaneGeometry(0.0038, 0.098), sonarHandMat);
    sonarHand.position.y = 0.049;
    sonarHandPivot.add(sonarHand);
    sonarGroup.add(sonarFace, sonarBezel, sonarRingMid, sonarHandPivot);

    const sonarBlips = [];
    for (let bl = 0; bl < 16; bl++) {
      const isWhale = bl < 4;
      const blip = new THREE.Mesh(
        new THREE.CircleGeometry(isWhale ? 0.0082 : 0.0054, 10),
        new THREE.MeshBasicMaterial({
          color: isWhale ? 0x67e8f9 : 0x22c55e,
          transparent: true,
          opacity: 0.95,
          depthTest: false,
          depthWrite: false,
          fog: false
        })
      );
      blip.position.set(0, 0, 0.003);
      sonarGroup.add(blip);
      sonarBlips.push(blip);
    }
    diverHudGroup.add(sonarGroup);

    // Telemetry Readout (Lower Right safe area: DEPTH, TEMP, O2, ZONE)
    const depthCanvas = document.createElement('canvas');
    depthCanvas.width = 320;
    depthCanvas.height = 148;
    const depthCtx = depthCanvas.getContext('2d');
    const depthTexture = new THREE.CanvasTexture(depthCanvas);
    const depthMat = new THREE.MeshBasicMaterial({
      map: depthTexture,
      transparent: true,
      opacity: 0.94,
      depthTest: false,
      depthWrite: false,
      fog: false
    });
    const depthPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.39, 0.18), depthMat);
    depthPlane.position.set(0.80, -0.43, -1.12);
    depthPlane.renderOrder = 11;
    diverHudGroup.add(depthPlane);

    const w = {
      scene,
      hudScene,
      hudVisible: true,
      skyDome,
      baseFogDensity,
      waterSurface,
      godRays,
      seabed,
      kelpMesh,
      whales,
      sharks,
      mantaMesh,
      mantas,
      jellyMesh,
      jellies,
      fishMesh,
      fishCount,
      fishData,
      deepFishMesh,
      deepFishData,
      attractorOrbs,
      planktonPoints,
      bubblePoints,
      diverHudGroup,
      visorOverlayMat,
      compassCanvas,
      compassCtx,
      compassTexture,
      compassMat,
      sonarBezelMat,
      sonarHandPivot,
      sonarBlips,
      depthCanvas,
      depthCtx,
      depthTexture,
      depthMat,
      currentDepth: 148.4,
      lastTelemetryTime: -10,
      bioRipple: 0
    };

    this._spawnAquariumOrb(w, false);
    this._spawnAquariumOrb(w, false);
    return w;
  }

  _createJellyfishCombinedGeometry() {
    const positions = [];
    const normals = [];
    const parts = [];
    const indices = [];

    const segs = 16;
    const rings = 7;
    for (let r = 0; r <= rings; r++) {
      const v = r / rings;
      const phi = v * Math.PI * 0.55;
      const rad = Math.sin(phi) * 1.65;
      const y = Math.cos(phi) * 1.35;
      for (let s = 0; s <= segs; s++) {
        const theta = (s / segs) * Math.PI * 2;
        const x = Math.cos(theta) * rad;
        const z = Math.sin(theta) * rad;
        positions.push(x, y, z);
        const len = Math.hypot(x, y, z) || 1;
        normals.push(x / len, y / len, z / len);
        parts.push(0.0);
      }
    }
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const a = r * (segs + 1) + s;
        const b = a + segs + 1;
        indices.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }

    const tentCount = 8;
    const tentSegs = 6;
    for (let t = 0; t < tentCount; t++) {
      const ang = (t / tentCount) * Math.PI * 2;
      const bx = Math.cos(ang) * 0.95;
      const bz = Math.sin(ang) * 0.95;
      const tx = -Math.sin(ang) * 0.14;
      const tz = Math.cos(ang) * 0.14;
      const baseIdx = positions.length / 3;
      for (let k = 0; k <= tentSegs; k++) {
        const ty = 0.1 - (k / tentSegs) * 3.8;
        const taper = 1.0 - (k / tentSegs) * 0.7;
        positions.push(bx - tx * taper, ty, bz - tz * taper);
        normals.push(Math.cos(ang), 0, Math.sin(ang));
        parts.push(1.0);
        positions.push(bx + tx * taper, ty, bz + tz * taper);
        normals.push(Math.cos(ang), 0, Math.sin(ang));
        parts.push(1.0);
      }
      for (let k = 0; k < tentSegs; k++) {
        const i0 = baseIdx + k * 2;
        indices.push(i0, i0 + 2, i0 + 1, i0 + 2, i0 + 3, i0 + 1);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('aPart', new THREE.Float32BufferAttribute(parts, 1));
    geo.setIndex(indices);
    return geo;
  }

  _spawnAquariumOrb(w, atPointer = false) {
    if (!w) return;
    w.bioRipple = 1.0;
    if (!w.attractorOrbs || !w.attractorOrbs.length) return;
    let slot = w.attractorOrbs.find(o => !o.active);
    if (!slot) slot = w.attractorOrbs[0];
    slot.active = true;
    slot.energy = 1.0;
    if (atPointer) {
      slot.pos.set(this.pointer.x * 26, 2 + this.pointer.y * 14, -18);
    } else {
      const ang = this.time * 1.7 + Math.random() * Math.PI * 2;
      const r = 18 + Math.random() * 24;
      slot.pos.set(Math.cos(ang) * r, -6 + Math.random() * 18, Math.sin(ang) * r - 16);
    }
    slot.mesh.position.copy(slot.pos);
    slot.mesh.visible = true;
  }

  _updateAquariumWorld(w, dt, audio, P) {
    this._updateWorldAtmosphere(w, audio, dt);
    if (w.bioRipple > 0.001) {
      w.bioRipple = Math.max(0, w.bioRipple - dt * 0.9);
    }
    const ripple = w.bioRipple || 0;
    const bio = (this.bioValue || 0) + ripple * 0.7;

    // Gentle seabed drift
    const diveSpeed = 4.0 + P.speed * 10.0 + audio.bass * 6.0;
    w.scrollZ = (w.scrollZ || 0) + diveSpeed * dt;
    this.sharedUniforms.uScrollZ.value = w.scrollZ;

    // Spawn Bioluminescent Attractor Orbs on Bass hit or Bio-Pulse
    if ((audio.rawBass > 0.48 || (this.bioPulse || 0) > 0.65) && (this.time - this.lastOrbSpawnTime) > 0.9) {
      this.lastOrbSpawnTime = this.time;
      this._spawnAquariumOrb(w, false);
    }
    const hasActiveOrb = w.attractorOrbs && w.attractorOrbs.some(o => o.active);
    if (!hasActiveOrb && (this.time - this.lastOrbSpawnTime) > 3.5) {
      this.lastOrbSpawnTime = this.time;
      this._spawnAquariumOrb(w, false);
    }

    // 1. Update 4 Humpback Whales (emerging from abyssal fog at varied depths)
    if (w.whales) {
      for (let i = 0; i < w.whales.length; i++) {
        const wh = w.whales[i];
        wh.swimPhase += dt * (wh.speed + audio.bass * 0.06 + (this.bioPulse || 0) * 0.10);
        const px = Math.sin(wh.swimPhase) * wh.swimRadius;
        const pz = Math.cos(wh.swimPhase) * (wh.swimRadius * 1.08) - 18;
        const py = wh.baseY + Math.sin(wh.swimPhase * 1.4) * 5.0;
        wh.group.position.set(px, py, pz);
        wh.group.rotation.y = wh.swimPhase + Math.PI / 2;
        wh.group.rotation.z = Math.sin(wh.swimPhase * 1.7) * 0.06;

        const flukeWave = Math.sin(this.time * 2.1 + wh.swimPhase) * (0.30 + audio.bass * 0.38);
        if (wh.flukePivot) wh.flukePivot.rotation.x = flukeWave;
        const flipWave = Math.sin(this.time * 1.35 + wh.idx) * (0.20 + audio.mid * 0.16);
        if (wh.flipperLPivot) wh.flipperLPivot.rotation.z = 0.18 + flipWave;
        if (wh.flipperRPivot) wh.flipperRPivot.rotation.z = -0.18 - flipWave;

        if ((audio.rawBass > 0.50 || (this.bioPulse || 0) > 0.45) && wh.sonarLife <= 0.1) {
          wh.sonarLife = 1.0;
          wh.sonarScale = 0.5;
          if (wh.sonarRing) wh.sonarRing.visible = true;
        }
        if (wh.sonarLife > 0) {
          wh.sonarScale += dt * 24.0;
          wh.sonarLife -= dt * 1.3;
          if (wh.sonarRing) {
            wh.sonarRing.scale.set(wh.sonarScale, wh.sonarScale, 1);
            wh.sonarRing.material.opacity = Math.max(0, wh.sonarLife * 0.6);
            if (wh.sonarLife <= 0) wh.sonarRing.visible = false;
          }
        }
      }
    }

    // 2. Update 12 Articulated Sharks patrolling at varied depths
    if (w.sharks) {
      for (let i = 0; i < w.sharks.length; i++) {
        const sh = w.sharks[i];
        const boost = 1.0 + audio.mid * 1.35 + (this.bioPulse || 0) * 1.45;
        sh.patrolAngle += dt * sh.speed * boost;
        const sx = Math.cos(sh.patrolAngle) * sh.patrolRadius;
        const sz = Math.sin(sh.patrolAngle) * sh.patrolRadius - 12;
        const sy = sh.baseY + Math.sin(this.time * 1.6 + sh.phase) * 2.8;
        sh.group.position.set(sx, sy, sz);
        sh.group.rotation.y = -sh.patrolAngle;

        const tailWag = Math.sin(this.time * (4.4 + audio.mid * 4.8 + (this.bioPulse || 0) * 4.0) + sh.phase) * (0.40 + audio.mid * 0.22);
        if (sh.tailPivot) sh.tailPivot.rotation.y = tailWag;
        if (sh.finL) sh.finL.rotation.z = 0.14 + Math.sin(this.time * 2.0 + sh.phase) * 0.07;
        if (sh.finR) sh.finR.rotation.z = -0.14 - Math.sin(this.time * 2.0 + sh.phase) * 0.07;
      }
    }

    // 3. Update 14 Manta Rays (wings flap smoothly in GPU shader)
    if (w.mantas && w.mantaMesh) {
      for (let i = 0; i < w.mantas.length; i++) {
        const m = w.mantas[i];
        m.angle += dt * m.speed * (0.8 + P.speed * 0.8 + audio.mid * 0.55);
        const mx = Math.cos(m.angle) * m.radius;
        const mz = Math.sin(m.angle) * m.radius - 14;
        const my = m.baseY + Math.sin(this.time * 1.0 + m.phase) * 3.0;
        this._vecA.set(-Math.sin(m.angle), Math.cos(this.time * 1.0 + m.phase) * 0.08, Math.cos(m.angle)).normalize();
        this._vecB.set(mx, my, mz).add(this._vecA);
        this._dummy.position.set(mx, my, mz);
        this._dummy.lookAt(this._vecB);
        this._dummy.scale.setScalar(m.scale);
        this._dummy.updateMatrix();
        w.mantaMesh.setMatrixAt(i, this._dummy.matrix);
      }
      w.mantaMesh.instanceMatrix.needsUpdate = true;
    }

    // 4. Update 32 GPU Medusas
    for (let i = 0; i < w.jellies.length; i++) {
      const j = w.jellies[i];
      const bob = Math.sin(this.time * (0.9 + audio.mid * 0.6) + j.phase) * 2.8;
      this._dummy.position.set(
        j.x + Math.sin(this.time * 0.35 + j.phase) * 3.2,
        j.y + bob + bio * 2.2,
        j.z + Math.cos(this.time * 0.3 + j.phase) * 3.2
      );
      this._dummy.rotation.set(
        Math.sin(this.time * 0.5 + j.phase) * 0.14,
        j.phase + this.time * 0.15,
        Math.cos(this.time * 0.4 + j.phase) * 0.14
      );
      this._dummy.scale.setScalar(j.scale * (1.0 + audio.beatPulse * 0.12));
      this._dummy.updateMatrix();
      w.jellyMesh.setMatrixAt(i, this._dummy.matrix);
    }
    w.jellyMesh.instanceMatrix.needsUpdate = true;

    // 5. Update Attractor Orbs & Shockwave Rings
    if (w.attractorOrbs) {
      for (let i = 0; i < w.attractorOrbs.length; i++) {
        const orb = w.attractorOrbs[i];
        if (orb.active) {
          orb.pos.y += Math.sin(this.time * 2.4 + i) * 0.025;
          orb.energy = Math.max(0, orb.energy - dt * 0.07);
          orb.mesh.position.copy(orb.pos);
          const s = (0.6 + orb.energy * 0.7) * (1.0 + audio.bass * 0.3);
          orb.mesh.scale.setScalar(s);
          orb.halo.scale.set(s * 7.0, s * 7.0, 1);
          if (orb.energy <= 0.05) {
            orb.active = false;
            orb.mesh.visible = false;
            orb.waveProgress = 0.0;
            orb.waveMesh.position.copy(orb.pos);
            orb.waveMesh.visible = true;
          }
        }
        if (orb.waveProgress < 1.0) {
          orb.waveProgress = Math.min(1.0, orb.waveProgress + dt * 1.45);
          orb.waveMesh.scale.setScalar(1.0 + orb.waveProgress * 20.0);
          orb.waveMesh.lookAt(this.camera.position);
          orb.waveMat.opacity = (1.0 - orb.waveProgress) * 0.8;
          if (orb.waveProgress >= 1.0) orb.waveMesh.visible = false;
        }
      }
    }

    // 6. Update 240 Reef Schooling Fish (guided toward orbs or multi-depth currents) + 120 Deep Fish
    const swimSpeed = 9.0 + P.speed * 10.0 + audio.bass * 9.0 + bio * 6.0;
    for (let i = 0; i < w.fishData.length; i++) {
      const f = w.fishData[i];
      let nearestOrb = null;
      let nearestDistSq = 999999;
      if (w.attractorOrbs) {
        for (let o = 0; o < w.attractorOrbs.length; o++) {
          const orb = w.attractorOrbs[o];
          if (!orb.active) continue;
          const dSq = f.pos.distanceToSquared(orb.pos);
          if (dSq < nearestDistSq) {
            nearestDistSq = dSq;
            nearestOrb = orb;
          }
        }
      }
      if (nearestOrb) {
        this._vecA.subVectors(nearestOrb.pos, f.pos);
        const dist = Math.max(0.1, this._vecA.length());
        this._vecA.divideScalar(dist);
        this._vecB.set(-this._vecA.z, Math.sin(this.time * 2.0 + f.bobPhase) * 0.22, this._vecA.x).normalize();
        const appW = dist > 5.0 ? 1.25 : 0.25;
        const swW = dist < 10.0 ? 1.25 : 0.45;
        f.vel.x += (this._vecA.x * appW + this._vecB.x * swW) * 18.0 * dt;
        f.vel.y += (this._vecA.y * appW + this._vecB.y * swW) * 14.0 * dt;
        f.vel.z += (this._vecA.z * appW + this._vecB.z * swW) * 18.0 * dt;
        if (dist < 5.0) nearestOrb.energy = Math.max(0, nearestOrb.energy - dt * 0.01);
      } else {
        const targetAngle = this.time * 0.36 + f.streamIdx * 1.57 + (i / w.fishCount) * Math.PI * 4;
        const targetR = 22 + f.streamIdx * 5.5 + Math.sin(this.time * 0.5 + f.streamIdx) * 6;
        this._vecA.set(
          Math.cos(targetAngle) * targetR - f.pos.x,
          (f.streamIdx - 1.5) * 6.5 + Math.sin(targetAngle * 2) * 2.8 - f.pos.y,
          Math.sin(targetAngle) * targetR - 14 - f.pos.z
        ).normalize();
        f.vel.addScaledVector(this._vecA, 13.0 * dt);
      }
      const vLen = Math.max(0.001, f.vel.length());
      f.vel.multiplyScalar(swimSpeed / vLen);
      f.pos.addScaledVector(f.vel, dt);
      this._vecC.copy(f.pos).add(f.vel);
      this._dummy.position.copy(f.pos);
      this._dummy.lookAt(this._vecC);
      this._dummy.scale.setScalar(f.scale * (1.0 + audio.bass * 0.18));
      this._dummy.updateMatrix();
      w.fishMesh.setMatrixAt(i, this._dummy.matrix);
    }
    w.fishMesh.instanceMatrix.needsUpdate = true;

    if (w.deepFishData && w.deepFishMesh) {
      const deepRate = 0.7 + P.speed * 1.2 + audio.bass * 0.6;
      for (let i = 0; i < w.deepFishData.length; i++) {
        const f = w.deepFishData[i];
        f.angle += dt * f.speed * deepRate;
        const r = f.radius + Math.sin(this.time * 0.45 + f.bobPhase) * 4.0;
        const fx = Math.cos(f.angle) * r;
        const fz = Math.sin(f.angle) * r - 18.0;
        const fy = f.y + Math.sin(this.time * 1.1 + f.bobPhase) * 2.2;
        this._dummy.position.set(fx, fy, fz);
        this._dummy.rotation.set(0, -f.angle + Math.PI, Math.sin(this.time * 1.8 + f.bobPhase) * 0.1);
        this._dummy.scale.setScalar(f.scale);
        this._dummy.updateMatrix();
        w.deepFishMesh.setMatrixAt(i, this._dummy.matrix);
      }
      w.deepFishMesh.instanceMatrix.needsUpdate = true;
    }

    // 7. Update Visor de Buzo HUD (Compass + 16 Sonar Blips + Depth/O2 Telemetry)
    if (w.diverHudGroup) {
      const uZ = Number.isFinite(this.userCamCurrent.zOffset) ? this.userCamCurrent.zOffset : 0;
      const hudAlpha = Math.max(0.18, Math.min(1.0, 1.0 - Math.max(0, uZ - 26) / 30.0));
      w.hudVisible = hudAlpha > 0.05;
      if (w.visorOverlayMat) w.visorOverlayMat.opacity = 0.92 * hudAlpha;
      if (w.compassMat) w.compassMat.opacity = 0.92 * hudAlpha;
      if (w.depthMat) w.depthMat.opacity = 0.94 * hudAlpha;
      if (w.sonarBezelMat) {
        w.sonarBezelMat.color.copy(this.sharedUniforms.uPalAccent.value);
        w.sonarBezelMat.opacity = 0.92 * hudAlpha;
      }

      if (w.sonarHandPivot) {
        w.sonarHandPivot.rotation.z = -this.time * 2.6;
      }

      // Live Sonar Blips (4 whales + 12 sharks relative to camera heading)
      if (this.camera && w.sonarBlips) {
        this._vecA.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
        this._vecB.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
        let bIdx = 0;
        const pushBlip = (pos) => {
          if (bIdx >= w.sonarBlips.length) return;
          const blip = w.sonarBlips[bIdx++];
          blip.visible = true;
          this._vecC.subVectors(pos, this.camera.position);
          const rx = this._vecC.dot(this._vecB);
          const rz = this._vecC.dot(this._vecA);
          const maxRange = 110.0;
          const nx = Math.max(-1, Math.min(1, rx / maxRange));
          const ny = Math.max(-1, Math.min(1, rz / maxRange));
          const len = Math.hypot(nx, ny);
          const clampScale = len > 0.90 ? 0.90 / len : 1.0;
          blip.position.set(nx * clampScale * 0.095, ny * clampScale * 0.095, 0.003);
        };
        if (w.whales) for (let i = 0; i < w.whales.length; i++) pushBlip(w.whales[i].group.position);
        if (w.sharks) for (let i = 0; i < w.sharks.length; i++) pushBlip(w.sharks[i].group.position);
        while (bIdx < w.sonarBlips.length) {
          w.sonarBlips[bIdx++].visible = false;
        }
      }

      // Top Compass rotating live with camera heading
      if (this.camera && w.compassCtx && w.compassTexture) {
        this.camera.getWorldDirection(this._vecA);
        const headingDeg = Math.round(((Math.atan2(this._vecA.x, -this._vecA.z) * 180 / Math.PI) + 360) % 360);
        if (w.lastHeadingDeg !== headingDeg) {
          w.lastHeadingDeg = headingDeg;
          const cCtx = w.compassCtx;
          cCtx.clearRect(0, 0, 512, 72);
          cCtx.fillStyle = 'rgba(2, 20, 36, 0.72)';
          this._roundRectPath(cCtx, 2, 6, 508, 60, 10);
          cCtx.fill();
          cCtx.strokeStyle = 'rgba(0, 240, 255, 0.55)';
          cCtx.lineWidth = 2;
          cCtx.stroke();

          const cardinals = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
          cCtx.font = 'bold 14px monospace';
          cCtx.textAlign = 'center';
          for (let deg = 0; deg < 360; deg += 15) {
            let diff = deg - headingDeg;
            while (diff > 180) diff -= 360;
            while (diff < -180) diff += 360;
            if (Math.abs(diff) <= 65) {
              const x = 256 + diff * 3.6;
              const isCard = cardinals[deg] !== undefined;
              cCtx.strokeStyle = isCard ? '#00ffcc' : 'rgba(148, 163, 184, 0.65)';
              cCtx.beginPath();
              cCtx.moveTo(x, 12);
              cCtx.lineTo(x, isCard ? 28 : 22);
              cCtx.stroke();
              if (isCard || deg % 45 === 0) {
                cCtx.fillStyle = isCard ? '#00ffcc' : '#cbd5e1';
                cCtx.fillText(cardinals[deg] || `${deg}°`, x, 44);
              }
            }
          }
          cCtx.fillStyle = '#38bdf8';
          cCtx.beginPath();
          cCtx.moveTo(256, 6);
          cCtx.lineTo(250, 15);
          cCtx.lineTo(262, 15);
          cCtx.closePath();
          cCtx.fill();
          cCtx.fillStyle = '#ffffff';
          cCtx.font = 'bold 15px monospace';
          cCtx.fillText(`${String(headingDeg).padStart(3, '0')}°`, 256, 61);
          w.compassTexture.needsUpdate = true;
        }
      }

      // Telemetry Readout (throttled every ~0.25s)
      if (w.depthCtx && w.depthTexture && (this.time - w.lastTelemetryTime) > 0.25) {
        w.lastTelemetryTime = this.time;
        const camAlt = this.camera ? (6 - this.camera.position.y) * 1.4 : 0;
        w.currentDepth = Math.max(12, 148.4 + camAlt + Math.sin(this.time * 0.25) * 3.6 + audio.bass * 2.5);
        const depthStr = w.currentDepth.toFixed(1);
        const o2Pct = Math.round(94 - Math.abs(Math.sin(this.time * 0.08)) * 3);
        const biomeIdx = this.worldBiomes[0] || 0;
        const zoneName = (this.biomeCatalog[0][biomeIdx] || 'FOSA ABISAL').toUpperCase().slice(0, 16);
        const ctx = w.depthCtx;
        ctx.clearRect(0, 0, 320, 148);
        ctx.fillStyle = 'rgba(2, 22, 38, 0.78)';
        this._roundRectPath(ctx, 2, 2, 316, 144, 12);
        ctx.fill();
        ctx.strokeStyle = '#00ffcc';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        ctx.fillStyle = '#00ffcc';
        ctx.font = 'bold 22px monospace';
        ctx.fillText(`DEPTH: -${depthStr}m`, 16, 36);
        ctx.fillStyle = '#38bdf8';
        ctx.font = 'bold 17px monospace';
        ctx.fillText(`TEMP: 14°C  O2: ${o2Pct}%`, 16, 68);
        ctx.fillStyle = o2Pct > 90 ? '#4ade80' : '#fbbf24';
        ctx.font = 'bold 14px monospace';
        ctx.fillText(`ZONE: ${zoneName}`, 16, 100);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '13px monospace';
        ctx.fillText(`BIO-PULSE: ${(this.bioValue || 0).toFixed(2)}`, 16, 128);
        w.depthTexture.needsUpdate = true;
      }
    }
  }

  // ============================================================================
  // WORLD 1: ENDLESS DRIVE 3D (Fixed Cabin Orbit/Zoom + Curves/Hills/Bridges + Day/Night + Titan)
  // ============================================================================
  _buildCyberWorld() {
    const scene = new THREE.Scene();
    const baseFogDensity = 0.0039;
    const initialBiomeFog = new THREE.Color(0x1f6fa8);
    scene.fog = new THREE.FogExp2(initialBiomeFog.getHex(), baseFogDensity);
    const u = this.sharedUniforms;

    const skyDome = this._createSkyDome(1.0);
    scene.add(skyDome);

    // Dynamic Day / Sunset / Night world lighting
    const worldHemi = new THREE.HemisphereLight(0xbae6fd, 0x0f172a, 1.25);
    scene.add(worldHemi);
    const worldSun = new THREE.DirectionalLight(0xfffbeb, 1.35);
    worldSun.position.set(35, 90, -180);
    scene.add(worldSun);

    // 1. Crisp Night Starfield (1400 additive circular stars modulated by uNight/uSunset)
    const starCount = 1400;
    const starPos = new Float32Array(starCount * 3);
    const starSeed = new Float32Array(starCount);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.44;
      const rad = 345 + Math.random() * 110;
      starPos[i * 3] = Math.cos(theta) * Math.sin(phi) * rad;
      starPos[i * 3 + 1] = Math.cos(phi) * rad + 22;
      starPos[i * 3 + 2] = Math.sin(theta) * Math.sin(phi) * rad - 40;
      starSeed[i] = Math.random() * 60.0;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('aSeed', new THREE.BufferAttribute(starSeed, 1));
    const starMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      uniforms: {
        uTime: u.uTime, uTreble: u.uTreble, uNight: u.uNight, uSunset: u.uSunset, uPaletteIdx: u.uPaletteIdx,
        uPalAccent: u.uPalAccent, uPalPrimary: u.uPalPrimary
      },
      vertexShader: `
        attribute float aSeed;
        uniform float uTime;
        uniform float uTreble;
        varying float vTwinkle;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vTwinkle = 0.45 + 0.55 * sin(uTime * (1.8 + uTreble * 3.5) + aSeed);
          gl_PointSize = clamp((1.8 + vTwinkle * 1.9 + uTreble * 1.2) * (360.0 / max(80.0, -mv.z)), 1.2, 5.2);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uNight;
        uniform float uSunset;
        uniform float uPaletteIdx;
        uniform vec3 uPalAccent;
        uniform vec3 uPalPrimary;
        varying float vTwinkle;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r2 = dot(c, c);
          if (r2 > 0.25) discard;
          float vis = mix(clamp(0.04 + uNight * 0.96 + uSunset * 0.28, 0.0, 1.0), 0.92, uPaletteIdx);
          float g = exp(-r2 * 16.0) * vTwinkle * vis;
          vec3 col = mix(uPalPrimary, uPalAccent, 0.72);
          gl_FragColor = vec4(col * g, g);
        }
      `
    });
    const starPoints = new THREE.Points(starGeo, starMat);
    starPoints.frustumCulled = false;
    scene.add(starPoints);

    // 2. Horizon Sun (Day/Sunset arc) & Luminous Moon (Night arc)
    const sunGeo = new THREE.PlaneGeometry(220, 220, 1, 1);
    const sunMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      uniforms: {
        uTime: u.uTime, uBass: u.uBass, uBeat: u.uBeat,
        uChroma: u.uChroma, uBiome: u.uBiome, uPaletteIdx: u.uPaletteIdx,
        uDaylight: u.uDaylight, uSunset: u.uSunset, uNight: u.uNight,
        uPalPrimary: u.uPalPrimary, uPalSecondary: u.uPalSecondary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBass;
        uniform float uBeat;
        uniform float uChroma;
        uniform float uBiome;
        uniform float uPaletteIdx;
        uniform float uDaylight;
        uniform float uSunset;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float discRadius = 0.36 + uBass * 0.022 + uBeat * 0.014;
          float disc = 1.0 - smoothstep(discRadius - 0.012, discRadius + 0.012, r);

          float sliceFreq = mix(18.0, 24.0, clamp(uBiome / 3.0, 0.0, 1.0));
          float sliceBand = sin((p.y + 0.08) * sliceFreq * 3.14159 - uTime * 0.35);
          float sliceThreshold = mix(-0.95, 0.34, smoothstep(0.06, -0.42, p.y));
          float isCity = clamp(1.0 - abs(uBiome - 2.0), 0.0, 1.0);
          float isVolc = clamp(1.0 - abs(uBiome - 1.0), 0.0, 1.0);
          float scanMask = mix(1.0, (p.y < 0.04 ? smoothstep(sliceThreshold - 0.14, sliceThreshold + 0.14, sliceBand) : 1.0), isCity * 0.85);
          float eclipseCut = (1.0 - smoothstep(0.22, 0.28, r)) * isVolc * 0.75;

          float gradY = clamp((p.y + discRadius) / (discRadius * 2.0), 0.0, 1.0);
          vec3 daySun = mix(vec3(1.0, 0.72, 0.24), vec3(1.0, 0.98, 0.85), gradY);
          vec3 sunsetSun = mix(vec3(0.98, 0.24, 0.12), vec3(1.0, 0.68, 0.18), gradY);
          vec3 bioSun = mix(daySun, sunsetSun, clamp(uSunset * 1.15, 0.0, 1.0));
          if (isCity > 0.5) bioSun = mix(bioSun, mix(vec3(0.96, 0.22, 0.65), vec3(0.22, 0.92, 1.0), gradY), 0.65);

          vec3 palSun = mix(uPalPrimary, uPalAccent, pow(max(0.0001, gradY), 0.85));
          vec3 sunCol = mix(bioSun, palSun, uPaletteIdx);

          float halo = exp(-r * (2.7 - uBass * 0.35 - uSunset * 0.55)) * (0.42 + uBeat * 0.22 + uSunset * 0.35);
          float vis = mix(clamp(uDaylight + uSunset * 1.15, 0.0, 1.0), 1.0, uPaletteIdx);
          float coreAlpha = disc * scanMask * (1.0 - eclipseCut);
          vec3 col = sunCol * (coreAlpha * 1.2 + halo) * vis;
          float alpha = clamp(coreAlpha + halo, 0.0, 1.0) * smoothstep(1.0, 0.72, r) * vis;
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
    const sunMesh = new THREE.Mesh(sunGeo, sunMat);
    sunMesh.position.set(0, 56, -360);
    sunMesh.frustumCulled = false;
    scene.add(sunMesh);

    const moonGeo = new THREE.PlaneGeometry(130, 130, 1, 1);
    const moonMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      uniforms: { uNight: u.uNight, uBeat: u.uBeat, uPalAccent: u.uPalAccent },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uNight;
        uniform float uBeat;
        uniform vec3 uPalAccent;
        varying vec2 vUv;
        ${VORTEX_GLSL_COMMON}
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float disc = 1.0 - smoothstep(0.32, 0.345, r);
          float crater = vNoise2D(p * 6.5) * 0.18;
          float halo = exp(-r * 3.4) * (0.35 + uBeat * 0.18);
          vec3 col = mix(vec3(0.78, 0.88, 1.0), uPalAccent, 0.25) * (disc * (0.95 - crater) + halo) * uNight;
          float a = clamp(disc + halo, 0.0, 1.0) * smoothstep(1.0, 0.72, r) * uNight;
          gl_FragColor = vec4(col, a);
        }
      `
    });
    const moonMesh = new THREE.Mesh(moonGeo, moonMat);
    moonMesh.position.set(45, 70, -355);
    moonMesh.frustumCulled = false;
    scene.add(moonMesh);

    // 3. Continuous Solid Panoramic Valley Terrain (curved & sloped in sync with road, canyon dip under bridges)
    const terrainGeo = new THREE.PlaneGeometry(480, 420, 128, 128);
    terrainGeo.rotateX(-Math.PI / 2);
    const terrainMat = new THREE.ShaderMaterial({
      extensions: { derivatives: true },
      uniforms: {
        uTime: u.uTime, uScrollZ: u.uScrollZ,
        uBass: u.uBass, uMid: u.uMid, uBeat: u.uBeat,
        uFreq: u.uFreq, uDetail: u.uDetail, uChroma: u.uChroma,
        uBiome: u.uBiome, uPaletteIdx: u.uPaletteIdx,
        uRoadCurveX: u.uRoadCurveX, uRoadCurveX2: u.uRoadCurveX2,
        uRoadSlopeY: u.uRoadSlopeY, uRoadSlopeY2: u.uRoadSlopeY2,
        uDriveCamZ: u.uDriveCamZ,
        uBridgeZ: u.uBridgeZ, uBridgeHalfLen: u.uBridgeHalfLen,
        uDaylight: u.uDaylight, uSunset: u.uSunset, uNight: u.uNight,
        uPalBg: u.uPalBg, uFogColor: u.uFogColor,
        uPalPrimary: u.uPalPrimary, uPalSecondary: u.uPalSecondary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        uniform float uTime;
        uniform float uScrollZ;
        uniform float uBass;
        uniform float uFreq;
        uniform float uDetail;
        uniform float uBiome;
        uniform float uRoadCurveX;
        uniform float uRoadCurveX2;
        uniform float uRoadSlopeY;
        uniform float uRoadSlopeY2;
        uniform float uDriveCamZ;
        uniform float uBridgeZ;
        uniform float uBridgeHalfLen;
        varying vec3 vWorldPos;
        varying vec2 vTerrainUv;
        varying float vElevation;
        varying float vValley;
        varying float vSideX;
        varying float vBridgeDip;
        ${VORTEX_GLSL_COMMON}
        void main() {
          vec3 p = position;
          vec4 baseWp = modelMatrix * vec4(p, 1.0);
          float worldZ = baseWp.z;
          float wz = p.z - uScrollZ;
          float f = 0.015 + uFreq * 0.024;
          float n = vFbm4(vec2(p.x * f, wz * f));
          float ridge = 1.0 - abs(n * 2.0 - 1.0);

          // Wide panoramic valley: mountains rise gently far out on flanks
          float valley = smoothstep(48.0, 155.0, abs(p.x));
          float volcValley = smoothstep(76.0, 168.0, abs(p.x));
          float desertValley = smoothstep(96.0, 182.0, abs(p.x));
          float shoulder = smoothstep(11.0, 32.0, abs(p.x));

          // 0 Costa Tropical: golden beach left + coastal peaks, wide sandy shore (x = 9..24), ocean submerge (x > 24)
          float coastLeft = smoothstep(-10.0, -78.0, p.x);
          float beachSlopeRight = smoothstep(10.0, 24.0, p.x) * -0.45;
          float h0 = pow(max(0.0001, ridge), 1.35) * (24.0 + uDetail * 12.0) * smoothstep(-74.0, -165.0, p.x) + coastLeft * n * 2.2 + beachSlopeRight;
          float rightSubmerge = smoothstep(24.0, 36.0, p.x);
          h0 = mix(h0, -3.2, rightSubmerge);

          // 1 Valle Volcánico: open flat piedmont corridor (|x| = 50..76) before jagged basalt peaks + lava channel at |x| ~ 40
          float lcDist = (abs(p.x) - 40.0) / 7.0;
          float lavaChannel = exp(-(lcDist * lcDist));
          float h1 = (pow(max(0.0001, ridge), 2.15) * (36.0 + uDetail * 16.0) + n * 8.0) * volcValley - lavaChannel * 1.4;
          // 2 Metrópolis Cyber: clean flat urban floor so mountains never cut through skyscrapers
          float h2 = 0.0;
          // 3 Desierto Rojo: flat sandy plain (|x| = 14..96) for pyramids & Titan; mesas rise strictly behind |x| > 96
          float h3 = (floor(n * 5.0) / 5.0 * 32.0 + ridge * 7.5) * desertValley;

          float b = clamp(uBiome, 0.0, 3.0);
          float isCityV = clamp(1.0 - abs(b - 2.0), 0.0, 1.0);
          float mountainH = mix(h0, h1, clamp(b, 0.0, 1.0));
          mountainH = mix(mountainH, h2, clamp(b - 1.0, 0.0, 1.0));
          mountainH = mix(mountainH, h3, clamp(b - 2.0, 0.0, 1.0));
          float bassScale = mix(valley, desertValley, clamp(b - 2.0, 0.0, 1.0));
          mountainH *= (1.0 + uBass * 0.12 * bassScale * (1.0 - isCityV));

          float roadCorridor = mix(-0.35, mountainH, shoulder);
          float oceanSubmerge = smoothstep(24.0, 34.0, p.x) * (1.0 - clamp(b, 0.0, 1.0));
          float finalY = mix(roadCorridor, min(-2.8, roadCorridor), oceanSubmerge);

          // Canyon/bay depression beneath periodic bridges so water/gorge passes cleanly underneath
          float bDist = abs(worldZ - uBridgeZ);
          float bridgeDip = 1.0 - smoothstep(uBridgeHalfLen * 0.68, uBridgeHalfLen + 32.0, bDist);
          finalY -= bridgeDip * 20.0;

          vec2 bend = vDriveBend(worldZ, uDriveCamZ, uRoadCurveX, uRoadCurveX2, uRoadSlopeY, uRoadSlopeY2);
          vec4 wp = vec4(baseWp.x + bend.x, finalY + bend.y, worldZ, 1.0);

          vWorldPos = wp.xyz;
          vTerrainUv = vec2(p.x * 0.18, wz * 0.18);
          vElevation = clamp(max(0.0, finalY) / 34.0, 0.0, 1.0);
          vValley = valley;
          vSideX = p.x;
          vBridgeDip = bridgeDip;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uMid;
        uniform float uBeat;
        uniform float uDetail;
        uniform float uChroma;
        uniform float uBiome;
        uniform float uPaletteIdx;
        uniform float uDaylight;
        uniform float uSunset;
        uniform float uNight;
        uniform vec3 uPalBg;
        uniform vec3 uFogColor;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec3 vWorldPos;
        varying vec2 vTerrainUv;
        varying float vElevation;
        varying float vValley;
        varying float vSideX;
        varying float vBridgeDip;
        ${VORTEX_GLSL_COMMON}
        void main() {
          #if defined(GL_OES_standard_derivatives) || __VERSION__ >= 300
            vec3 nrm = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
            vec2 g = abs(fract(vTerrainUv - 0.5) - 0.5) / max(fwidth(vTerrainUv), vec2(0.001));
            float gridLine = 1.0 - min(min(g.x, g.y), 1.0);
            float contourVal = vElevation * (12.0 + uDetail * 10.0);
            float cDist = abs(fract(contourVal - 0.5) - 0.5) / max(fwidth(contourVal), 0.001);
            float topoLine = 1.0 - min(cDist, 1.0);
          #else
            vec3 nrm = vec3(0.0, 1.0, 0.0);
            vec2 gf = abs(fract(vTerrainUv - 0.5) - 0.5);
            float gridLine = 1.0 - smoothstep(0.0, 0.06, min(gf.x, gf.y));
            float topoLine = 1.0 - smoothstep(0.0, 0.08, abs(fract(vElevation * 14.0 - 0.5) - 0.5));
          #endif

          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float fresnel = pow(max(0.0001, 1.0 - abs(dot(nrm, viewDir))), 2.5);
          float sunRim = clamp(dot(nrm, normalize(vec3(0.15, 0.48, -0.86))), 0.0, 1.0);

          float b = clamp(uBiome, 0.0, 3.0);
          vec3 col0 = mix(vec3(0.78, 0.64, 0.36), vec3(0.07, 0.38, 0.24), smoothstep(-60.0, -110.0, vSideX) + vElevation * 0.7);
          vec3 col1 = mix(vec3(0.032, 0.026, 0.030), vec3(0.14, 0.055, 0.038), sunRim * 0.65 + vElevation * 0.45);
          vec3 col2 = mix(vec3(0.03, 0.02, 0.09), vec3(0.14, 0.06, 0.28), vElevation * 0.7);
          vec3 col3 = mix(vec3(0.62, 0.24, 0.09), vec3(0.86, 0.46, 0.16), sunRim * 0.6 + vElevation * 0.6);

          vec3 bioBase = mix(col0, col1, clamp(b, 0.0, 1.0));
          bioBase = mix(bioBase, col2, clamp(b - 1.0, 0.0, 1.0));
          bioBase = mix(bioBase, col3, clamp(b - 2.0, 0.0, 1.0));

          float lightScale = 0.26 + uDaylight * 0.68 + uSunset * 0.45 + sunRim * (0.28 + uDaylight * 0.45);
          vec3 warmTint = mix(vec3(1.0), vec3(1.22, 0.78, 0.52), uSunset * 0.75);
          bioBase *= lightScale * warmTint;

          vec3 palBase = mix(uPalBg * 0.9, uPalSecondary * 0.26, sunRim * 0.7 + vElevation * 0.45);
          vec3 rockBase = mix(bioBase, palBase, uPaletteIdx);

          float isVolc = clamp(1.0 - abs(b - 1.0), 0.0, 1.0);
          float isCity = clamp(1.0 - abs(b - 2.0), 0.0, 1.0);
          float riverCurve = sin(vWorldPos.z * 0.026) * 4.5;
          float lrDist = (abs(vSideX) - (40.0 + riverCurve)) / 3.6;
          float lavaRiver = isVolc * exp(-(lrDist * lrDist)) * (1.0 - vBridgeDip * 0.75);
          float crackFbm = vFbm4(vec2(vSideX * 0.085, vTerrainUv.y * 0.48));
          float fissureMask = smoothstep(0.56, 0.68, crackFbm) * smoothstep(26.0, 72.0, abs(vSideX));
          float magmaCore = clamp(lavaRiver + isVolc * max(fissureMask * 0.75, smoothstep(0.76, 0.96, topoLine) * 0.45), 0.0, 1.0);
          float lavaPulse = 0.78 + uBeat * 0.55 + sin(vWorldPos.z * 0.08) * 0.12;
          vec3 lavaHue = mix(vec3(1.0, 0.26, 0.02), vec3(1.0, 0.88, 0.30), pow(max(0.0001, magmaCore), 1.6));

          vec3 lineCol = mix(uPalPrimary, uPalAccent, vElevation * 0.65 + uChroma * 0.25);
          float gridWeight = mix(0.10 + uNight * 0.14, 0.85, max(isCity, uPaletteIdx));
          float lineMask = clamp(max(gridLine * gridWeight, topoLine * (0.18 + uPaletteIdx * 0.55)) * (0.25 + vValley * 0.75) * (1.0 - isVolc * 0.72), 0.0, 1.0);

          float dist = length(cameraPosition - vWorldPos);
          vec3 col = rockBase
            + lineCol * lineMask * (0.45 + uMid * 0.4 + uBeat * 0.25)
            + lavaHue * magmaCore * lavaPulse * 1.35
            + vec3(0.95, 0.22, 0.04) * isVolc * exp(-dist * 0.006) * 0.10
            + mix(uPalAccent, vec3(1.0, 0.55, 0.2), uSunset) * fresnel * (0.14 + uBeat * 0.14);

          col = vFogBlend(col, uFogColor, dist, 0.0039);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.position.set(0, 0, -165);
    terrainMesh.frustumCulled = false;
    scene.add(terrainMesh);

    // 4. Curved & Sloped Specular Highway (subdivided 120 segs in Z for smooth curves/hills)
    const roadGeo = new THREE.PlaneGeometry(18.0, 380, 16, 120);
    roadGeo.rotateX(-Math.PI / 2);
    const roadMat = new THREE.ShaderMaterial({
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      uniforms: {
        uTime: u.uTime, uScrollZ: u.uScrollZ,
        uBass: u.uBass, uBeat: u.uBeat, uChroma: u.uChroma,
        uRoadCurveX: u.uRoadCurveX, uRoadCurveX2: u.uRoadCurveX2,
        uRoadSlopeY: u.uRoadSlopeY, uRoadSlopeY2: u.uRoadSlopeY2,
        uDriveCamZ: u.uDriveCamZ,
        uDaylight: u.uDaylight, uSunset: u.uSunset, uNight: u.uNight,
        uPalBg: u.uPalBg, uFogColor: u.uFogColor,
        uPalPrimary: u.uPalPrimary, uPalSecondary: u.uPalSecondary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        uniform float uRoadCurveX;
        uniform float uRoadCurveX2;
        uniform float uRoadSlopeY;
        uniform float uRoadSlopeY2;
        uniform float uDriveCamZ;
        varying vec2 vRoadUv;
        varying vec3 vWorldPos;
        varying float vDistCam;
        ${VORTEX_GLSL_COMMON}
        void main() {
          vRoadUv = uv;
          vec4 baseWp = modelMatrix * vec4(position, 1.0);
          vec2 bend = vDriveBend(baseWp.z, uDriveCamZ, uRoadCurveX, uRoadCurveX2, uRoadSlopeY, uRoadSlopeY2);
          vec4 wp = vec4(baseWp.x + bend.x, baseWp.y + bend.y, baseWp.z, 1.0);
          vWorldPos = wp.xyz;
          vDistCam = max(0.0, uDriveCamZ - baseWp.z);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uScrollZ;
        uniform float uBass;
        uniform float uBeat;
        uniform float uChroma;
        uniform float uDaylight;
        uniform float uSunset;
        uniform float uNight;
        uniform vec3 uPalBg;
        uniform vec3 uFogColor;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec2 vRoadUv;
        varying vec3 vWorldPos;
        varying float vDistCam;
        ${VORTEX_GLSL_COMMON}
        void main() {
          float xNorm = (vRoadUv.x - 0.5) * 2.0;
          float wz = vWorldPos.z - uScrollZ;

          float specMask = exp(-xNorm * xNorm * 6.5) * (0.25 + uBass * 0.24 + uBeat * 0.18 + uSunset * 0.25);
          float asphaltNoise = vNoise2D(vec2(xNorm * 14.0, wz * 0.55));
          vec3 col = mix(vec3(0.07, 0.08, 0.10), vec3(0.025, 0.03, 0.05), uNight) + asphaltNoise * 0.04;
          col += mix(uPalPrimary, mix(uPalAccent, vec3(1.0, 0.6, 0.2), uSunset), 0.5) * specMask * (0.55 + uChroma * 0.35);

          // Headlight cone aligned with player's right-inner lane (xNorm ~ +0.23 => x = +2.1)
          float headPower = 0.08 + uSunset * 0.45 + uNight * 0.95;
          float beamSpread = smoothstep(55.0, 4.0, vDistCam) * exp(-pow(max(0.0, abs(xNorm - 0.23) - 0.08), 2.0) * 5.2);
          col += vec3(0.88, 0.95, 1.0) * beamSpread * headPower * 0.34;

          float dash = smoothstep(0.30, 0.55, sin(wz * 0.36));
          float centerDouble = max(
            1.0 - smoothstep(0.008, 0.020, abs(xNorm + 0.064)),
            1.0 - smoothstep(0.008, 0.020, abs(xNorm + 0.026))
          );
          float rightDash = (1.0 - smoothstep(0.008, 0.022, abs(xNorm - 0.49))) * dash;
          float leftDash = (1.0 - smoothstep(0.008, 0.022, abs(xNorm + 0.52))) * dash;
          float edgeRail = 1.0 - smoothstep(0.02, 0.065, abs(abs(xNorm) - 0.93));

          col += vec3(0.98, 0.85, 0.25) * centerDouble * (0.82 + uBeat * 0.25);
          col += uPalAccent * rightDash * (0.48 + uBeat * 0.25);
          col += mix(uPalPrimary, uPalAccent, 0.5) * leftDash * (0.28 + uBeat * 0.18);
          col += mix(uPalPrimary, uPalSecondary, 0.35) * edgeRail * (0.85 + uNight * 0.35 + uBeat * 0.5 + uChroma * 0.25);

          float dist = length(cameraPosition - vWorldPos);
          col = vFogBlend(col, uFogColor, dist, 0.0039);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.position.set(0, 0.0, -165);
    roadMesh.frustumCulled = false;
    scene.add(roadMesh);

    // Headlight Illumination Cones (brighten strongly at Sunset & Night)
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.04,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const beamGeo = new THREE.PlaneGeometry(4.8, 42);
    beamGeo.rotateX(-Math.PI / 2);
    const headBeamL = new THREE.Mesh(beamGeo, beamMat);
    const headBeamR = new THREE.Mesh(beamGeo, beamMat);
    scene.add(headBeamL, headBeamR);

    // 5. Speed Streaks (320 additive GPU particles bent smoothly along road curve)
    const streakCount = 320;
    const stPos = new Float32Array(streakCount * 3);
    const stSeed = new Float32Array(streakCount);
    for (let i = 0; i < streakCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      stPos[i * 3] = side * (11.5 + Math.random() * 24.0);
      stPos[i * 3 + 1] = 0.7 + Math.random() * 14.0;
      stPos[i * 3 + 2] = -280 + Math.random() * 320;
      stSeed[i] = Math.random() * 30.0;
    }
    const streakGeo = new THREE.BufferGeometry();
    streakGeo.setAttribute('position', new THREE.BufferAttribute(stPos, 3));
    streakGeo.setAttribute('aSeed', new THREE.BufferAttribute(stSeed, 1));
    const streakMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uScrollZ: u.uScrollZ, uBeat: u.uBeat, uPalAccent: u.uPalAccent,
        uRoadCurveX: u.uRoadCurveX, uRoadCurveX2: u.uRoadCurveX2,
        uRoadSlopeY: u.uRoadSlopeY, uRoadSlopeY2: u.uRoadSlopeY2,
        uDriveCamZ: u.uDriveCamZ
      },
      vertexShader: `
        attribute float aSeed;
        uniform float uScrollZ;
        uniform float uBeat;
        uniform float uRoadCurveX;
        uniform float uRoadCurveX2;
        uniform float uRoadSlopeY;
        uniform float uRoadSlopeY2;
        uniform float uDriveCamZ;
        varying float vFade;
        ${VORTEX_GLSL_COMMON}
        void main() {
          vec3 p = position;
          float z = mod(p.z + uScrollZ * 1.65 + aSeed * 11.0, 320.0) - 280.0;
          vec2 bend = vDriveBend(z, uDriveCamZ, uRoadCurveX, uRoadCurveX2, uRoadSlopeY, uRoadSlopeY2);
          p.x += bend.x;
          p.y += bend.y;
          p.z = z;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vFade = smoothstep(-280.0, -210.0, z) * (1.0 - smoothstep(22.0, 40.0, z));
          gl_PointSize = clamp((2.4 + uBeat * 1.8) * (95.0 / max(10.0, -mv.z)), 1.4, 7.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uPalAccent;
        varying float vFade;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r2 = dot(c, c);
          if (r2 > 0.25) discard;
          float g = exp(-r2 * 12.0) * vFade;
          gl_FragColor = vec4(uPalAccent * g, g);
        }
      `
    });
    const streakPoints = new THREE.Points(streakGeo, streakMat);
    streakPoints.frustumCulled = false;
    scene.add(streakPoints);

    // 6. PERIODIC CABLE-STAYED VIADUCT / BRIDGE (follows curve & slope, lowers terrain underneath)
    const bridgeGroup = new THREE.Group();
    const bridgeSegCount = 16;
    const bridgeSegLen = 8.6;
    const bridgeHalfLen = (bridgeSegCount * bridgeSegLen) * 0.5; // ~68.8m
    u.uBridgeHalfLen.value = bridgeHalfLen;

    const bridgeSteelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.72 });
    const bridgeRailMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const bridgeCableMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.72 });
    const bridgeDeckMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.65, metalness: 0.45 });

    const bridgeSegments = [];
    const sideCurbGeo = new THREE.BoxGeometry(0.95, 1.15, bridgeSegLen + 0.15);
    const railBarGeo = new THREE.BoxGeometry(0.24, 0.24, bridgeSegLen + 0.15);
    const underDeckGeo = new THREE.BoxGeometry(19.6, 1.1, bridgeSegLen + 0.15);
    const pierGeo = new THREE.BoxGeometry(2.1, 24.0, 2.2);
    const towerGeo = new THREE.BoxGeometry(1.5, 24.0, 1.8);
    const cableGeo = new THREE.CylinderGeometry(0.08, 0.08, 22.5, 4);

    for (let i = 0; i < bridgeSegCount; i++) {
      const seg = new THREE.Group();
      const under = new THREE.Mesh(underDeckGeo, bridgeDeckMat);
      under.position.y = -0.62;
      const curbL = new THREE.Mesh(sideCurbGeo, bridgeSteelMat);
      curbL.position.set(-9.4, 0.55, 0);
      const curbR = new THREE.Mesh(sideCurbGeo, bridgeSteelMat);
      curbR.position.set(9.4, 0.55, 0);
      const railL = new THREE.Mesh(railBarGeo, bridgeRailMat);
      railL.position.set(-9.4, 1.38, 0);
      const railR = new THREE.Mesh(railBarGeo, bridgeRailMat);
      railR.position.set(9.4, 1.38, 0);
      seg.add(under, curbL, curbR, railL, railR);

      if (i % 2 === 1) {
        const pierL = new THREE.Mesh(pierGeo, bridgeSteelMat);
        pierL.position.set(-8.2, -12.5, 0);
        const pierR = new THREE.Mesh(pierGeo, bridgeSteelMat);
        pierR.position.set(8.2, -12.5, 0);
        seg.add(pierL, pierR);
      }

      if (i === 4 || i === 11) {
        const towerL = new THREE.Mesh(towerGeo, bridgeSteelMat);
        towerL.position.set(-9.8, 11.5, 0);
        const towerR = new THREE.Mesh(towerGeo, bridgeSteelMat);
        towerR.position.set(9.8, 11.5, 0);
        const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(21.2, 1.3, 1.6), bridgeSteelMat);
        crossBeam.position.set(0, 21.5, 0);
        const beaconL = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 8), bridgeRailMat);
        beaconL.position.set(-9.8, 24.0, 0);
        const beaconR = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 8), bridgeRailMat);
        beaconR.position.set(9.8, 24.0, 0);

        for (let c = -1; c <= 1; c += 2) {
          for (let side = -1; side <= 1; side += 2) {
            const cable = new THREE.Mesh(cableGeo, bridgeCableMat);
            cable.position.set(side * 9.5, 11.5, c * 9.5);
            cable.rotation.x = c * 0.58;
            seg.add(cable);
          }
        }
        seg.add(towerL, towerR, crossBeam, beaconL, beaconR);
      }

      bridgeGroup.add(seg);
      bridgeSegments.push({ mesh: seg, localZ: (i - (bridgeSegCount - 1) * 0.5) * bridgeSegLen });
    }

    // Canyon water / gorge river beneath the bridge
    const canyonRiverMat = new THREE.MeshBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.78
    });
    const canyonRiver = new THREE.Mesh(new THREE.PlaneGeometry(420, bridgeHalfLen * 2.3), canyonRiverMat);
    canyonRiver.rotation.x = -Math.PI / 2;
    canyonRiver.position.y = -15.0;
    bridgeGroup.add(canyonRiver);

    bridgeGroup.visible = false;
    scene.add(bridgeGroup);

    // 7. ATMOSPHERIC SKY LIFE (GPU Flapping Bird Flocks in Day/Sunset + Night Airliner w/ Contrail + Shooting Stars)
    // 7a. 18 Birds in 2 V-Formations with GPU wing flapping
    const birdCount = 18;
    const birdPositions = new Float32Array([
      0, 0, -0.75,   -1.8, 0.18, 0.25,   -0.4, 0, 0.45,
      0, 0, -0.75,    0.4, 0, 0.45,       1.8, 0.18, 0.25
    ]);
    const birdGeo = new THREE.BufferGeometry();
    birdGeo.setAttribute('position', new THREE.BufferAttribute(birdPositions, 3));
    const birdPhases = new Float32Array(birdCount);
    for (let i = 0; i < birdCount; i++) birdPhases[i] = i * 0.85;
    birdGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(birdPhases, 1));
    const birdMat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      fog: false,
      uniforms: { uTime: u.uTime, uSunset: u.uSunset },
      vertexShader: `
        attribute float aPhase;
        uniform float uTime;
        varying float vWing;
        void main() {
          vec3 p = position;
          float span = abs(p.x);
          vWing = span;
          p.y += sin(uTime * 11.5 + aPhase) * span * 0.72;
          vec4 localPos = vec4(p, 1.0);
          #ifdef USE_INSTANCING
            localPos = instanceMatrix * localPos;
          #endif
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * localPos;
        }
      `,
      fragmentShader: `
        uniform float uSunset;
        varying float vWing;
        void main() {
          vec3 dayCol = vec3(0.06, 0.08, 0.14);
          vec3 sunsetCol = vec3(0.28, 0.10, 0.06) + vec3(0.35, 0.14, 0.04) * vWing * 0.4;
          gl_FragColor = vec4(mix(dayCol, sunsetCol, uSunset), 1.0);
        }
      `
    });
    const birdsMesh = new THREE.InstancedMesh(birdGeo, birdMat, birdCount);
    birdsMesh.frustumCulled = false;
    scene.add(birdsMesh);
    const flocks = [
      { x: -135, y: 74, z: -230, speedX: 17, speedZ: 5.5 },
      { x: 140, y: 88, z: -270, speedX: -14, speedZ: 4.0 }
    ];

    // 7b. Distant Night Airliner with blinking strobe + contrail
    const planeGroup = new THREE.Group();
    const planeFuselage = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.35, 8.2, 6),
      new THREE.MeshBasicMaterial({ color: 0xcbd5e1, fog: false })
    );
    planeFuselage.rotation.z = Math.PI / 2;
    const planeWings = new THREE.Mesh(
      new THREE.BoxGeometry(1.7, 0.14, 8.6),
      new THREE.MeshBasicMaterial({ color: 0x94a3b8, fog: false })
    );
    const navRed = new THREE.Mesh(new THREE.SphereGeometry(0.42, 6, 6), new THREE.MeshBasicMaterial({ color: 0xef4444, fog: false }));
    navRed.position.set(0, 0, -4.2);
    const navGreen = new THREE.Mesh(new THREE.SphereGeometry(0.42, 6, 6), new THREE.MeshBasicMaterial({ color: 0x22c55e, fog: false }));
    navGreen.position.set(0, 0, 4.2);
    const strobeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
    const navStrobe = new THREE.Mesh(new THREE.SphereGeometry(0.55, 6, 6), strobeMat);
    navStrobe.position.set(-1.5, 0.55, 0);
    const contrailMat = new THREE.MeshBasicMaterial({
      color: 0xe2e8f0, transparent: true, opacity: 0.22, depthWrite: false, fog: false
    });
    const contrailMesh = new THREE.Mesh(new THREE.PlaneGeometry(58, 0.65), contrailMat);
    contrailMesh.position.set(-33, 0, 0);
    planeGroup.add(planeFuselage, planeWings, navRed, navGreen, navStrobe, contrailMesh);
    planeGroup.position.set(-165, 112, -285);
    scene.add(planeGroup);
    const planeState = { x: -165, y: 112, z: -285, speedX: 21 };

    // 7c. Sporadic Shooting Star
    const meteorMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false
    });
    const meteorMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.02, 26, 6), meteorMat);
    meteorMesh.rotation.z = 1.15;
    meteorMesh.visible = false;
    scene.add(meteorMesh);
    const meteorState = { active: false, progress: 0, cooldown: 8.0, startX: 80, startY: 135, startZ: -310 };

    // 8. IMPOSING ARTICULATED WALKING TITAN (~88m Colossal Silhouette w/ Atmospheric Rim Light)
    const titanGroup = new THREE.Group();
    const uTitanFade = { value: 0.0 };
    const titanArmorMat = new THREE.ShaderMaterial({
      uniforms: {
        uBass: u.uBass, uBeat: u.uBeat, uSunset: u.uSunset, uDaylight: u.uDaylight,
        uTitanFade,
        uFogColor: u.uFogColor, uPalPrimary: u.uPalPrimary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uBass;
        uniform float uBeat;
        uniform float uSunset;
        uniform float uDaylight;
        uniform float uTitanFade;
        uniform vec3 uFogColor;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalAccent;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        ${VORTEX_GLSL_COMMON}
        void main() {
          vec3 nrm = normalize(vWorldNormal);
          vec3 vdir = normalize(cameraPosition - vWorldPos);
          float fres = pow(max(0.0001, 1.0 - abs(dot(nrm, vdir))), 1.9);
          float skyDiff = clamp(dot(nrm, normalize(vec3(0.2, 0.75, -0.55))), 0.0, 1.0);

          vec3 obsidian = vec3(0.045, 0.058, 0.095) * (0.72 + uDaylight * 0.55) + vec3(0.06, 0.08, 0.12) * skyDiff;
          vec3 rimHue = mix(mix(uPalPrimary, uPalAccent, 0.48), vec3(1.0, 0.52, 0.18), uSunset * 0.65);
          vec3 col = obsidian + rimHue * fres * (1.18 + uBass * 0.62 + uBeat * 0.52);

          float dist = length(cameraPosition - vWorldPos);
          col = vFogBlend(col, uFogColor, dist, 0.00165);
          col = mix(uFogColor, col, clamp(uTitanFade, 0.0, 1.0));
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const titanGlowMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff, fog: false, transparent: true, opacity: 0.0 });

    const titanHip = new THREE.Group();
    titanHip.position.y = 42;
    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(20, 9, 13), titanArmorMat);
    titanHip.add(pelvis);

    const titanTorso = new THREE.Group();
    titanTorso.position.y = 4.5;
    const lowerTorso = new THREE.Mesh(new THREE.CylinderGeometry(11, 9, 14, 8), titanArmorMat);
    lowerTorso.position.y = 7;
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(16.5, 11.5, 22, 8), titanArmorMat);
    chest.scale.set(1.12, 1.0, 0.72);
    chest.position.y = 24;
    const backRidge = new THREE.Mesh(new THREE.BoxGeometry(10, 26, 7), titanArmorMat);
    backRidge.position.set(0, 22, -6.5);
    const titanCore = new THREE.Mesh(new THREE.OctahedronGeometry(4.8, 1), titanGlowMat);
    titanCore.position.set(0, 24, 9.2);
    const ribL = new THREE.Mesh(new THREE.BoxGeometry(6.5, 1.4, 2.2), titanGlowMat);
    ribL.position.set(-7.2, 22, 8.2);
    ribL.rotation.z = 0.25;
    const ribR = new THREE.Mesh(new THREE.BoxGeometry(6.5, 1.4, 2.2), titanGlowMat);
    ribR.position.set(7.2, 22, 8.2);
    ribR.rotation.z = -0.25;

    const shoulderL = new THREE.Mesh(new THREE.DodecahedronGeometry(8.5, 0), titanArmorMat);
    shoulderL.scale.set(1.25, 0.85, 1.05);
    shoulderL.position.set(-19.5, 32, 0);
    const shoulderR = new THREE.Mesh(new THREE.DodecahedronGeometry(8.5, 0), titanArmorMat);
    shoulderR.scale.set(1.25, 0.85, 1.05);
    shoulderR.position.set(19.5, 32, 0);

    const titanHead = new THREE.Group();
    titanHead.position.set(0, 39, 1.5);
    const helm = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 5.8, 12.5, 6), titanArmorMat);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.6, 2.5), titanGlowMat);
    visor.position.set(0, 1.2, 4.6);
    const crest = new THREE.Mesh(new THREE.ConeGeometry(2.6, 7.5, 4), titanArmorMat);
    crest.position.set(0, 8.5, -0.5);
    titanHead.add(helm, visor, crest);

    // Articulated Arms (Shoulder + Elbow)
    const armLPivot = new THREE.Group();
    armLPivot.position.set(-20.5, 29, 0);
    const upperArmL = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 3.5, 19, 7), titanArmorMat);
    upperArmL.position.y = -9.5;
    const elbowLPivot = new THREE.Group();
    elbowLPivot.position.y = -19;
    const forearmL = new THREE.Mesh(new THREE.CylinderGeometry(4.0, 2.9, 21, 7), titanArmorMat);
    forearmL.position.y = -10.5;
    elbowLPivot.add(forearmL);
    armLPivot.add(upperArmL, elbowLPivot);

    const armRPivot = new THREE.Group();
    armRPivot.position.set(20.5, 29, 0);
    const upperArmR = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 3.5, 19, 7), titanArmorMat);
    upperArmR.position.y = -9.5;
    const elbowRPivot = new THREE.Group();
    elbowRPivot.position.y = -19;
    const forearmR = new THREE.Mesh(new THREE.CylinderGeometry(4.0, 2.9, 21, 7), titanArmorMat);
    forearmR.position.y = -10.5;
    elbowRPivot.add(forearmR);
    armRPivot.add(upperArmR, elbowRPivot);

    titanTorso.add(lowerTorso, chest, backRidge, titanCore, ribL, ribR, shoulderL, shoulderR, titanHead, armLPivot, armRPivot);
    titanHip.add(titanTorso);

    // Articulated Legs (Thigh + Knee + Ankle/Foot)
    const makeTitanLeg = (lx) => {
      const thighPivot = new THREE.Group();
      thighPivot.position.set(lx, 0, 0);
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 4.3, 21, 7), titanArmorMat);
      thigh.position.y = -10.5;
      const kneePivot = new THREE.Group();
      kneePivot.position.y = -21;
      const kneeCap = new THREE.Mesh(new THREE.BoxGeometry(5.8, 4.2, 6.2), titanArmorMat);
      const shin = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 3.6, 20.5, 7), titanArmorMat);
      shin.position.y = -10.25;
      const footPivot = new THREE.Group();
      footPivot.position.y = -20.2;
      const foot = new THREE.Mesh(new THREE.BoxGeometry(7.4, 3.2, 13.8), titanArmorMat);
      foot.position.set(0, -0.6, 2.4);
      footPivot.add(foot);
      kneePivot.add(kneeCap, shin, footPivot);
      thighPivot.add(thigh, kneePivot);
      return { thighPivot, kneePivot, footPivot };
    };
    const legL = makeTitanLeg(-7.2);
    const legR = makeTitanLeg(7.2);
    titanHip.add(legL.thighPivot, legR.thighPivot);

    titanGroup.add(titanHip);
    titanGroup.position.set(86, -2.45, -355);
    titanGroup.visible = false;
    scene.add(titanGroup);

    // Pre-built expanding seafoam rings for Titan ankle-deep steps in Costa Tropical
    const splashGeo = new THREE.RingGeometry(4.8, 10.6, 24);
    splashGeo.rotateX(-Math.PI / 2);
    const titanSplashMatL = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.0, depthWrite: false, side: THREE.DoubleSide });
    const titanSplashMatR = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.0, depthWrite: false, side: THREE.DoubleSide });
    const titanSplashL = new THREE.Mesh(splashGeo, titanSplashMatL);
    const titanSplashR = new THREE.Mesh(splashGeo, titanSplashMatR);
    titanSplashL.visible = false;
    titanSplashR.visible = false;
    scene.add(titanSplashL, titanSplashR);

    // 9. 4 CLEAN BIOME SCENERY RIGS (NO overlapping old cones/mesas)
    // Biome 0: COSTA TROPICAL (HD Ocean curved in Vertex Shader + Sailboats + Distant Ship + Lighthouse)
    const oceanGroup = new THREE.Group();
    const oceanGeo = new THREE.PlaneGeometry(320, 480, 48, 84);
    oceanGeo.rotateX(-Math.PI / 2);
    const oceanMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: u.uTime, uScrollZ: u.uScrollZ, uBass: u.uBass, uBeat: u.uBeat,
        uPaletteIdx: u.uPaletteIdx, uFogColor: u.uFogColor,
        uRoadCurveX: u.uRoadCurveX, uRoadCurveX2: u.uRoadCurveX2,
        uRoadSlopeY: u.uRoadSlopeY, uRoadSlopeY2: u.uRoadSlopeY2,
        uDriveCamZ: u.uDriveCamZ,
        uDaylight: u.uDaylight, uSunset: u.uSunset, uNight: u.uNight,
        uPalPrimary: u.uPalPrimary, uPalSecondary: u.uPalSecondary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        uniform float uTime;
        uniform float uScrollZ;
        uniform float uBass;
        uniform float uRoadCurveX;
        uniform float uRoadCurveX2;
        uniform float uRoadSlopeY;
        uniform float uRoadSlopeY2;
        uniform float uDriveCamZ;
        varying vec3 vWorldPos;
        varying float vWave;
        varying float vShore;
        ${VORTEX_GLSL_COMMON}
        void main() {
          vec3 p = position;
          vec4 baseWp = modelMatrix * vec4(p, 1.0);
          float wz = p.z - uScrollZ;
          float shoreWaveMask = smoothstep(26.0, 46.0, baseWp.x);
          float w = sin(p.x * 0.08 + uTime * 2.1) * cos(wz * 0.06 + uTime * 1.4) * (1.05 + uBass * 0.65) * shoreWaveMask;
          baseWp.y += w;
          vWave = w;
          vec2 bend = vDriveBend(baseWp.z, uDriveCamZ, uRoadCurveX, uRoadCurveX2, uRoadSlopeY, uRoadSlopeY2);
          vec4 wp = vec4(baseWp.x + bend.x, baseWp.y + bend.y, baseWp.z, 1.0);
          vWorldPos = wp.xyz;
          vShore = 1.0 - smoothstep(26.0, 38.0, baseWp.x);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uScrollZ;
        uniform float uBeat;
        uniform float uPaletteIdx;
        uniform float uDaylight;
        uniform float uSunset;
        uniform vec3 uFogColor;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec3 vWorldPos;
        varying float vWave;
        varying float vShore;
        ${VORTEX_GLSL_COMMON}
        void main() {
          float wz = vWorldPos.z - uScrollZ;
          float caustic = vNoise2D(vec2(vWorldPos.x * 0.14 + uTime * 0.3, wz * 0.14 - uTime * 0.25));
          vec3 dayWater = mix(vec3(0.02, 0.36, 0.56), vec3(0.05, 0.76, 0.88), clamp(vWave * 0.35 + 0.5, 0.0, 1.0));
          vec3 nightWater = mix(vec3(0.01, 0.06, 0.16), vec3(0.03, 0.22, 0.38), clamp(vWave * 0.35 + 0.5, 0.0, 1.0));
          vec3 bioWater = mix(nightWater, dayWater, clamp(uDaylight + uSunset * 0.45, 0.0, 1.0));
          bioWater = mix(bioWater, vec3(0.75, 0.32, 0.28), uSunset * 0.38);

          vec3 palWater = mix(uPalSecondary * 0.45, uPalPrimary, clamp(vWave * 0.35 + 0.5, 0.0, 1.0));
          vec3 waterCol = mix(bioWater, palWater, uPaletteIdx);

          float foamLine = vShore * smoothstep(0.35, 0.72, sin(vWorldPos.x * 0.55 - uTime * 2.8 + caustic * 3.0) * 0.5 + 0.5);
          waterCol += vec3(0.95, 0.98, 1.0) * foamLine * 0.75;
          waterCol += mix(uPalAccent, vec3(1.0, 0.76, 0.45), uSunset) * pow(max(0.0001, caustic), 2.5) * (0.28 + uBeat * 0.25);

          float dist = length(cameraPosition - vWorldPos);
          waterCol = vFogBlend(waterCol, uFogColor, dist, 0.0039);
          gl_FragColor = vec4(waterCol, 1.0);
        }
      `
    });
    const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
    oceanMesh.position.set(186, -1.45, -165);
    oceanMesh.frustumCulled = false;
    oceanGroup.add(oceanMesh);

    const sailboats = [];
    for (let sb = 0; sb < 5; sb++) {
      const boat = new THREE.Group();
      const hull = new THREE.Mesh(new THREE.BoxGeometry(4.5, 1.3, 8.8), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }));
      hull.position.y = 0.5;
      const sail = new THREE.Mesh(new THREE.ConeGeometry(3.4, 8.2, 3), new THREE.MeshBasicMaterial({ color: sb % 2 === 0 ? 0xfbbf24 : 0xf43f5e }));
      sail.rotation.y = Math.PI * 0.25;
      sail.position.set(0, 4.9, 0);
      boat.add(hull, sail);
      const bx = 122 + sb * 20;
      const bz = -55 - sb * 52;
      boat.position.set(bx, -1.25, bz);
      oceanGroup.add(boat);
      sailboats.push({ mesh: boat, baseX: bx, baseZ: bz });
    }
    const horizonShip = new THREE.Group();
    const shipHull = new THREE.Mesh(new THREE.BoxGeometry(10, 3.2, 34), new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 }));
    shipHull.position.y = 1.4;
    const shipDeck = new THREE.Mesh(new THREE.BoxGeometry(7.2, 4.2, 12), new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.4 }));
    shipDeck.position.set(0, 5.0, -3);
    const shipBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.7, 6, 6), new THREE.MeshBasicMaterial({ color: 0xfef08a }));
    shipBeacon.position.set(0, 8.0, -3);
    horizonShip.add(shipHull, shipDeck, shipBeacon);
    horizonShip.position.set(195, -1.30, -245);
    oceanGroup.add(horizonShip);

    // Coastal Lighthouse with striped red/white tower, glowing lantern halo, and outward-opening volumetric beam
    const lighthouse = new THREE.Group();
    const lhCanvas = document.createElement('canvas');
    lhCanvas.width = 32;
    lhCanvas.height = 128;
    const lhCtx = lhCanvas.getContext('2d');
    for (let st = 0; st < 6; st++) {
      lhCtx.fillStyle = st % 2 === 0 ? '#dc2626' : '#f8fafc';
      lhCtx.fillRect(0, (st * 128) / 6, 32, 128 / 6 + 1);
    }
    const lhStripeTex = new THREE.CanvasTexture(lhCanvas);
    const lhTower = new THREE.Mesh(
      new THREE.CylinderGeometry(2.3, 3.7, 22, 14),
      new THREE.MeshStandardMaterial({ map: lhStripeTex, roughness: 0.45, metalness: 0.1 })
    );
    lhTower.position.y = 11;
    const lhGallery = new THREE.Mesh(
      new THREE.CylinderGeometry(3.1, 2.7, 1.2, 14),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5, metalness: 0.6 })
    );
    lhGallery.position.y = 22.1;
    const lhLantern = new THREE.Mesh(
      new THREE.CylinderGeometry(2.0, 2.0, 3.0, 14),
      new THREE.MeshBasicMaterial({ color: 0xfef9c3 })
    );
    lhLantern.position.y = 23.8;
    const lhRoof = new THREE.Mesh(
      new THREE.ConeGeometry(2.6, 2.4, 14),
      new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.4 })
    );
    lhRoof.position.y = 26.3;

    const lhHaloCanvas = document.createElement('canvas');
    lhHaloCanvas.width = 64;
    lhHaloCanvas.height = 64;
    const lhHaloCtx = lhHaloCanvas.getContext('2d');
    const lhGrad = lhHaloCtx.createRadialGradient(32, 32, 2, 32, 32, 32);
    lhGrad.addColorStop(0, 'rgba(254, 249, 195, 0.95)');
    lhGrad.addColorStop(0.35, 'rgba(254, 240, 138, 0.45)');
    lhGrad.addColorStop(1, 'rgba(254, 240, 138, 0.0)');
    lhHaloCtx.fillStyle = lhGrad;
    lhHaloCtx.fillRect(0, 0, 64, 64);
    const lhHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: new THREE.CanvasTexture(lhHaloCanvas),
        color: 0xfef08a,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    lhHalo.position.set(0, 23.8, 0);
    lhHalo.scale.set(16, 16, 1);

    const lhBeamPivot = new THREE.Group();
    lhBeamPivot.position.set(0, 23.8, 0);
    const lhBeamGeo = new THREE.ConeGeometry(13.5, 90, 20, 1, true);
    lhBeamGeo.translate(0, -45, 0);
    lhBeamGeo.rotateX(-Math.PI / 2);
    const lhBeamMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uSunset: u.uSunset,
        uNight: u.uNight,
        uBeat: u.uBeat
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vViewNormal;
        void main() {
          vUv = uv;
          vViewNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uSunset;
        uniform float uNight;
        uniform float uBeat;
        varying vec2 vUv;
        varying vec3 vViewNormal;
        void main() {
          float distFade = pow(max(0.0001, vUv.y), 1.45);
          float edgeSoft = pow(max(0.0001, abs(vViewNormal.z)), 0.75);
          float vis = 0.24 + uSunset * 0.34 + uNight * 0.56 + uBeat * 0.14;
          float alpha = clamp(distFade * edgeSoft * vis, 0.0, 0.85);
          vec3 col = mix(vec3(1.0, 0.96, 0.76), vec3(1.0, 0.82, 0.42), 1.0 - vUv.y);
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
    const lhBeam = new THREE.Mesh(lhBeamGeo, lhBeamMat);
    lhBeamPivot.add(lhBeam);

    lighthouse.add(lhTower, lhGallery, lhLantern, lhRoof, lhHalo, lhBeamPivot);
    lighthouse.position.set(33, -0.35, -185);
    oceanGroup.add(lighthouse);
    scene.add(oceanGroup);

    // Biome 1: VALLE VOLCÁNICO (Monumental Distant Volcanoes w/ glowing craters & plumes + Floating Embers)
    const volcanoGroup = new THREE.Group();
    const lavaSources = [
      { x: -115, y: 28, z: -140 },
      { x: 122, y: 32, z: -185 },
      { x: -128, y: 34, z: -245 },
      { x: 118, y: 29, z: -275 }
    ];
    const lavaCount = 220;
    const lavaGeo = new THREE.BufferGeometry();
    const lavaPos = new Float32Array(lavaCount * 3);
    const lavaVels = [];
    for (let lp = 0; lp < lavaCount; lp++) {
      const src = lavaSources[lp % lavaSources.length];
      lavaPos[lp * 3] = src.x + (Math.random() - 0.5) * 14;
      lavaPos[lp * 3 + 1] = src.y + Math.random() * 38;
      lavaPos[lp * 3 + 2] = src.z + (Math.random() - 0.5) * 14;
      lavaVels.push({
        vx: (Math.random() - 0.5) * 9,
        vy: 16 + Math.random() * 24,
        vz: (Math.random() - 0.5) * 9,
        localX: lavaPos[lp * 3],
        localY: lavaPos[lp * 3 + 1],
        localZ: lavaPos[lp * 3 + 2],
        source: src
      });
    }
    lavaGeo.setAttribute('position', new THREE.BufferAttribute(lavaPos, 3));
    const lavaMat = new THREE.PointsMaterial({
      size: 3.4,
      map: this.glowTexture,
      color: 0xff6b00,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const lavaParticles = new THREE.Points(lavaGeo, lavaMat);
    lavaParticles.frustumCulled = false;
    volcanoGroup.add(lavaParticles);

    // 3 Monumental Horizon Volcanoes at |x| > 110 (cleanly behind Titan x=62, w/ glowing calderas & steam plumes)
    const volcConeGeo = new THREE.CylinderGeometry(11.5, 54.0, 68.0, 22, 5, true);
    const vcPos = volcConeGeo.attributes.position;
    for (let v = 0; v < vcPos.count; v++) {
      const vx = vcPos.getX(v);
      const vy = vcPos.getY(v);
      const vz = vcPos.getZ(v);
      const hNorm = (vy + 34.0) / 68.0;
      const ridgeMul = 1.0 + (1.0 - hNorm * 0.72) * (0.14 * Math.sin(vx * 0.14 + vz * 0.11) + 0.09 * Math.cos(vy * 0.22 - vx * 0.09));
      vcPos.setXYZ(v, vx * ridgeMul, vy, vz * ridgeMul);
    }
    volcConeGeo.computeVertexNormals();
    const volcConeMat = new THREE.ShaderMaterial({
      uniforms: { uBass: u.uBass, uBeat: u.uBeat, uFogColor: u.uFogColor },
      vertexShader: `
        varying vec3 vLPos;
        varying vec3 vWPos;
        varying vec3 vWNrm;
        void main() {
          vLPos = position;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWPos = wp.xyz;
          vWNrm = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uBass;
        uniform float uBeat;
        uniform vec3 uFogColor;
        varying vec3 vLPos;
        varying vec3 vWPos;
        varying vec3 vWNrm;
        ${VORTEX_GLSL_COMMON}
        void main() {
          float hT = clamp((vLPos.y + 34.0) / 68.0, 0.0, 1.0);
          float vein = smoothstep(0.62, 0.88, sin(atan(vLPos.z, vLPos.x) * 7.0 + hT * 5.0) * 0.5 + 0.5);
          float glowRim = pow(max(0.0001, hT), 3.0);
          vec3 rock = mix(vec3(0.035, 0.028, 0.032), vec3(0.14, 0.055, 0.04), hT * 0.7);
          vec3 magma = vec3(1.0, 0.34, 0.03) * (glowRim * 0.85 + vein * hT * 0.65) * (0.85 + uBass * 0.65 + uBeat * 0.45);
          vec3 col = rock + magma;
          float dist = length(cameraPosition - vWPos);
          col = vFogBlend(col, uFogColor, dist, 0.0030);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const volcPlumeGeo = new THREE.PlaneGeometry(38, 68, 8, 12);
    const volcPlumeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { uTime: u.uTime, uBass: u.uBass, uBeat: u.uBeat },
      vertexShader: `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 p = position;
          p.x += sin(uv.y * 4.5 - uTime * 1.1) * uv.y * 9.5;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBass;
        uniform float uBeat;
        varying vec2 vUv;
        ${VORTEX_GLSL_COMMON}
        void main() {
          float edgeX = smoothstep(0.0, 0.35, vUv.x) * (1.0 - smoothstep(0.65, 1.0, vUv.x));
          float edgeY = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
          float n = vFbm4(vec2(vUv.x * 3.5, vUv.y * 4.5 - uTime * 0.32));
          float smoke = smoothstep(0.28, 0.82, n) * edgeX * edgeY;
          float underGlow = pow(max(0.0001, 1.0 - vUv.y), 2.2) * (0.75 + uBass * 0.55 + uBeat * 0.45);
          vec3 col = mix(vec3(0.20, 0.14, 0.16), vec3(1.0, 0.38, 0.06), clamp(underGlow, 0.0, 1.0));
          gl_FragColor = vec4(col, clamp(smoke * 0.58, 0.0, 0.65));
        }
      `
    });
    const volcanoPeaks = [];
    const peakDefs = [
      { baseX: -124, baseZ: -175, scale: 1.05 },
      { baseX: 132, baseZ: -240, scale: 1.18 },
      { baseX: -136, baseZ: -308, scale: 0.96 }
    ];
    for (let vp = 0; vp < peakDefs.length; vp++) {
      const vg = new THREE.Group();
      const cone = new THREE.Mesh(volcConeGeo, volcConeMat);
      cone.position.y = 33.5;
      const crater = new THREE.Mesh(new THREE.CircleGeometry(10.8, 16), new THREE.MeshBasicMaterial({ color: 0xff5500 }));
      crater.rotation.x = -Math.PI / 2;
      crater.position.y = 66.8;
      const plume = new THREE.Mesh(volcPlumeGeo, volcPlumeMat);
      plume.position.set(0, 96, 0);
      plume.frustumCulled = false;
      vg.add(cone, crater, plume);
      vg.scale.setScalar(peakDefs[vp].scale);
      vg.position.set(peakDefs[vp].baseX, -1.5, peakDefs[vp].baseZ);
      volcanoGroup.add(vg);
      volcanoPeaks.push({ mesh: vg, baseX: peakDefs[vp].baseX, baseZ: peakDefs[vp].baseZ });
    }

    // Floating incandescent volcanic embers & ash (GPU Points)
    const emberCount = 380;
    const emberGeo = new THREE.BufferGeometry();
    const emberPos = new Float32Array(emberCount * 3);
    const emberSeed = new Float32Array(emberCount);
    for (let em = 0; em < emberCount; em++) {
      emberPos[em * 3] = (Math.random() - 0.5) * 180;
      emberPos[em * 3 + 1] = 1.0 + Math.random() * 44.0;
      emberPos[em * 3 + 2] = -265 + Math.random() * 290;
      emberSeed[em] = Math.random() * 6.283;
    }
    emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPos, 3));
    emberGeo.setAttribute('aSeed', new THREE.BufferAttribute(emberSeed, 1));
    const emberMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: u.uTime, uScrollZ: u.uScrollZ, uBass: u.uBass, uBeat: u.uBeat,
        uRoadCurveX: u.uRoadCurveX, uRoadCurveX2: u.uRoadCurveX2,
        uRoadSlopeY: u.uRoadSlopeY, uRoadSlopeY2: u.uRoadSlopeY2,
        uDriveCamZ: u.uDriveCamZ
      },
      vertexShader: `
        attribute float aSeed;
        uniform float uTime;
        uniform float uScrollZ;
        uniform float uBass;
        uniform float uRoadCurveX;
        uniform float uRoadCurveX2;
        uniform float uRoadSlopeY;
        uniform float uRoadSlopeY2;
        uniform float uDriveCamZ;
        varying float vAlpha;
        ${VORTEX_GLSL_COMMON}
        void main() {
          float z = mod(position.z + uScrollZ * 0.72 + 265.0, 290.0) - 265.0;
          float y = mod(position.y + uTime * (3.2 + uBass * 2.2) + aSeed * 5.0, 44.0);
          float x = position.x + sin(uTime * 1.4 + aSeed * 3.0) * 4.5;
          vec2 bend = vDriveBend(z, uDriveCamZ, uRoadCurveX, uRoadCurveX2, uRoadSlopeY, uRoadSlopeY2);
          vec4 mv = modelViewMatrix * vec4(x + bend.x, y + bend.y, z, 1.0);
          vAlpha = smoothstep(-265.0, -210.0, z) * (1.0 - smoothstep(10.0, 25.0, z)) * (0.55 + 0.45 * sin(uTime * 5.0 + aSeed * 7.0));
          gl_PointSize = clamp((2.6 + uBass * 2.4) * (95.0 / max(12.0, -mv.z)), 1.8, 7.8);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uBeat;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r2 = dot(c, c);
          if (r2 > 0.25) discard;
          float s = smoothstep(0.25, 0.02, r2);
          vec3 col = mix(vec3(1.0, 0.34, 0.04), vec3(1.0, 0.86, 0.32), clamp(0.4 + uBeat * 0.6, 0.0, 1.0));
          gl_FragColor = vec4(col * s * vAlpha, s * vAlpha);
        }
      `
    });
    const volcEmbers = new THREE.Points(emberGeo, emberMat);
    volcEmbers.frustumCulled = false;
    volcanoGroup.add(volcEmbers);
    scene.add(volcanoGroup);

    // Biome 2: METRÓPOLIS CYBER (Diverse Multi-Style Skyline + Street-Level Urban Blocks & Neon Shops)
    const cityGroup = new THREE.Group();
    const makeWindowTex = (palArr, bgCol, rows, cols) => {
      const cv = document.createElement('canvas');
      cv.width = 64;
      cv.height = 128;
      const cx = cv.getContext('2d');
      cx.fillStyle = bgCol;
      cx.fillRect(0, 0, 64, 128);
      for (let wy = 4; wy < 124; wy += rows) {
        for (let wx = 4; wx < 60; wx += cols) {
          if (((wx * 7 + wy * 13) % 5) !== 0) {
            cx.fillStyle = palArr[(wx + wy) % palArr.length];
            cx.fillRect(wx, wy, cols - 4, rows - 4);
          }
        }
      }
      const tex = new THREE.CanvasTexture(cv);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(2, 4);
      return tex;
    };
    const cityWinMats = [
      new THREE.MeshStandardMaterial({ color: 0x0f172a, map: makeWindowTex(['#38bdf8', '#e0f2fe', '#0ea5e9'], '#070b18', 8, 10), emissive: 0x1e293b, emissiveMap: makeWindowTex(['#38bdf8', '#e0f2fe', '#0ea5e9'], '#070b18', 8, 10), emissiveIntensity: 0.95, roughness: 0.28, metalness: 0.72 }),
      new THREE.MeshStandardMaterial({ color: 0x13111c, map: makeWindowTex(['#f59e0b', '#fef08a', '#fb923c'], '#0c0914', 9, 12), emissive: 0x1e1b2e, emissiveMap: makeWindowTex(['#f59e0b', '#fef08a', '#fb923c'], '#0c0914', 9, 12), emissiveIntensity: 0.92, roughness: 0.34, metalness: 0.65 }),
      new THREE.MeshStandardMaterial({ color: 0x140d24, map: makeWindowTex(['#f43f5e', '#a855f7', '#00f0ff'], '#080514', 7, 9), emissive: 0x241038, emissiveMap: makeWindowTex(['#f43f5e', '#a855f7', '#00f0ff'], '#080514', 7, 9), emissiveIntensity: 1.0, roughness: 0.26, metalness: 0.78 })
    ];
    const cityCrownHex = [0x00f0ff, 0xf43f5e, 0xf59e0b, 0xa855f7, 0xe0f2fe];
    const cityCrownMats = cityCrownHex.map(hex => new THREE.MeshBasicMaterial({ color: hex }));
    const cityTowers = [];
    for (let tw = 0; tw < 28; tw++) {
      const side = tw % 2 === 0 ? -1 : 1;
      const variant = tw % 3; // 0 = classic box, 1 = wide commercial slab, 2 = stepped tower + spire
      const th = variant === 1 ? (36 + (tw * 13) % 34) : (variant === 2 ? (66 + (tw * 19) % 52) : (48 + (tw * 17) % 58));
      const bw = variant === 1 ? 20 : (variant === 2 ? 15 : 13);
      const bd = variant === 1 ? 14 : (variant === 2 ? 15 : 13);
      const twr = new THREE.Group();
      const mat = cityWinMats[tw % 3];
      const crownMat = cityCrownMats[tw % cityCrownMats.length];

      const bld = new THREE.Mesh(new THREE.BoxGeometry(bw, th, bd), mat);
      bld.position.y = th * 0.5;
      const crown = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.6, 1.3, bd + 0.6), crownMat);
      crown.position.y = th;
      twr.add(bld, crown);

      if (variant === 2) {
        const upperH = 18 + (tw % 3) * 8;
        const upper = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.65, upperH, bd * 0.65), mat);
        upper.position.y = th + upperH * 0.5;
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.35, 14, 6), new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8 }));
        mast.position.y = th + upperH + 7;
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.55, 6, 6), new THREE.MeshBasicMaterial({ color: 0xff1e42 }));
        beacon.position.y = th + upperH + 14;
        twr.add(upper, mast, beacon);
      }
      const tx = side * (56 + (tw % 4) * 16);
      const tz = -42 - Math.floor(tw / 2) * 23;
      twr.position.set(tx, -0.5, tz);
      cityGroup.add(twr);
      cityTowers.push({ mesh: twr, baseX: tx, baseZ: tz });
    }

    // Street-level / Midground Urban Blocks (fills |x| = 26..44 between road and skyline, hidden on bridges/stops)
    const cityForeground = [];
    for (let fg = 0; fg < 18; fg++) {
      const side = fg % 2 === 0 ? -1 : 1;
      const fgGroup = new THREE.Group();
      const bh = 7.5 + (fg * 5) % 13;
      const bw = 9.0 + (fg % 3) * 2.5;
      const bd = 12.0 + (fg % 4) * 3.0;
      const mat = cityWinMats[(fg + 1) % 3];
      const neonMat = cityCrownMats[(fg * 2) % cityCrownMats.length];

      const block = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), mat);
      block.position.y = bh * 0.5;
      const shopStrip = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.6, bd * 0.85), neonMat);
      shopStrip.position.set(-side * (bw * 0.5 + 0.12), 2.8, 0);
      const sidewalk = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.25, bd + 4.0), new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 }));
      sidewalk.position.set(-side * (bw * 0.5 + 1.2), 0.12, 0);
      const curbNeon = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, bd + 4.0), neonMat);
      curbNeon.position.set(-side * (bw * 0.5 + 2.35), 0.28, 0);
      const roofSign = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.2, 6.2), neonMat);
      roofSign.position.set(-side * (bw * 0.35), bh + 1.2, 0);

      fgGroup.add(block, shopStrip, sidewalk, curbNeon, roofSign);
      const fx = 28.0 + (fg % 3) * 5.2;
      const fz = -30 - Math.floor(fg / 2) * 34;
      fgGroup.position.set(side * fx, -0.35, fz);
      cityGroup.add(fgGroup);
      cityForeground.push({ mesh: fgGroup, side, offsetX: fx, z: fz });
    }
    scene.add(cityGroup);

    // Biome 3: DESIERTO ROJO (2 distant stepped pyramids cleanly in flat plain |x| = 34..66; Titan at 82; mesas > 96)
    const desertGroup = new THREE.Group();
    const stepMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.85, flatShading: true });
    const desertPyramids = [];
    [-50, 50].forEach((px, pIdx) => {
      const stepPyr = new THREE.Group();
      for (let st = 0; st < 5; st++) {
        const wStep = 32 - st * 6;
        const block = new THREE.Mesh(new THREE.BoxGeometry(wStep, 6.2, wStep), stepMat);
        block.position.y = 3.1 + st * 6.2;
        stepPyr.add(block);
      }
      const pz = -175 - pIdx * 60;
      stepPyr.position.set(px, -0.35, pz);
      desertGroup.add(stepPyr);
      desertPyramids.push({ mesh: stepPyr, baseX: px, baseZ: pz });
    });
    scene.add(desertGroup);

    // 10. STRICT BIOME-ONLY POOL OF 60 COHERENT ROADSIDE OBJECTS (3 distinct props × 15 slots per biome, zero black sticks)
    const roadObjects = [];
    const buildRoadObjectMesh = (kindIdx) => {
      const g = new THREE.Group();
      if (kindIdx === 0) {
        // Biome 0 (Costa Tropical): Curved multi-segment Palm Tree with coconuts & arched fronds
        const trunkMat = new THREE.MeshStandardMaterial({ color: 0x7c4a2d, roughness: 0.88 });
        const leafMat = new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.6, side: THREE.DoubleSide });
        for (let seg = 0; seg < 5; seg++) {
          const segMesh = new THREE.Mesh(
            new THREE.CylinderGeometry(0.42 - seg * 0.05, 0.54 - seg * 0.05, 2.5, 8),
            trunkMat
          );
          segMesh.position.set(seg * 0.34, 1.2 + seg * 2.25, 0);
          segMesh.rotation.z = -0.09 * seg;
          g.add(segMesh);
        }
        const coconutMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.7 });
        for (let c = 0; c < 3; c++) {
          const ca = (c / 3) * Math.PI * 2;
          const nut = new THREE.Mesh(new THREE.SphereGeometry(0.28, 7, 7), coconutMat);
          nut.position.set(1.36 + Math.cos(ca) * 0.35, 11.1, Math.sin(ca) * 0.35);
          g.add(nut);
        }
        for (let lf = 0; lf < 8; lf++) {
          const ang = (lf / 8) * Math.PI * 2;
          const frondPivot = new THREE.Group();
          frondPivot.position.set(1.36, 11.5, 0);
          frondPivot.rotation.y = ang;
          const leafA = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 0.78), leafMat);
          leafA.position.set(1.3, 0.35, 0);
          leafA.rotation.z = 0.22;
          const leafB = new THREE.Mesh(new THREE.ConeGeometry(0.45, 2.5, 4), leafMat);
          leafB.position.set(3.2, -0.45, 0);
          leafB.rotation.z = -Math.PI * 0.68;
          frondPivot.add(leafA, leafB);
          g.add(frondPivot);
        }
      } else if (kindIdx === 1) {
        // Biome 0 (Costa Tropical): Striped Beach Umbrella + Wooden Sun Lounger
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.11, 3.8, 8), new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.4 }));
        pole.position.y = 1.9;
        const canopy = new THREE.Mesh(new THREE.ConeGeometry(2.7, 1.15, 10), new THREE.MeshStandardMaterial({ color: 0xf43f5e, roughness: 0.55 }));
        canopy.position.y = 3.85;
        const trimRing = new THREE.Mesh(new THREE.CylinderGeometry(2.72, 2.75, 0.22, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0xfef08a, side: THREE.DoubleSide }));
        trimRing.position.y = 3.25;
        const loungerBase = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.32, 3.2), new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.8 }));
        loungerBase.position.set(1.75, 0.35, 0.2);
        const loungerBack = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.24, 1.3), new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.65 }));
        loungerBack.position.set(1.75, 0.78, -1.05);
        loungerBack.rotation.x = 0.48;
        g.add(pole, canopy, trimRing, loungerBase, loungerBack);
      } else if (kindIdx === 2) {
        // Biome 0 (Costa Tropical): Boardwalk Coastal Lantern Post
        const postMat = new THREE.MeshStandardMaterial({ color: 0x9a6b3f, roughness: 0.82 });
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 4.6, 8), postMat);
        post.position.y = 2.3;
        const capRing = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.32, 0.28, 8), new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.7 }));
        capRing.position.y = 4.65;
        const globe = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 10), new THREE.MeshBasicMaterial({ color: 0xfef08a }));
        globe.position.y = 5.05;
        const topHat = new THREE.Mesh(new THREE.ConeGeometry(0.55, 0.45, 8), new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.7 }));
        topHat.position.y = 5.52;
        g.add(post, capRing, globe, topHat);
      } else if (kindIdx === 3) {
        // Biome 1 (Valle Volcánico): Low & Wide Jagged Basalt Rock Cluster with glowing magma fissures (NO thin black sticks)
        const rockMat = new THREE.MeshStandardMaterial({ color: 0x292524, roughness: 0.92, flatShading: true });
        const b1 = new THREE.Mesh(new THREE.DodecahedronGeometry(3.2, 0), rockMat);
        b1.scale.set(1.55, 0.78, 1.25);
        b1.position.set(0, 1.35, 0);
        const b2 = new THREE.Mesh(new THREE.DodecahedronGeometry(2.1, 0), rockMat);
        b2.scale.set(1.3, 0.9, 1.1);
        b2.position.set(-2.3, 1.15, 0.9);
        const b3 = new THREE.Mesh(new THREE.DodecahedronGeometry(1.8, 0), rockMat);
        b3.scale.set(1.2, 0.8, 1.3);
        b3.position.set(2.2, 0.95, -0.8);
        const lavaSeam = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 3.6, 0.35, 7), new THREE.MeshBasicMaterial({ color: 0xff5500 }));
        lavaSeam.position.y = 0.22;
        g.add(b1, b2, b3, lavaSeam);
      } else if (kindIdx === 4) {
        // Biome 1 (Valle Volcánico): Volcanic Fumarole Crater Mound with glowing magma core
        const crustMat = new THREE.MeshStandardMaterial({ color: 0x1c1917, roughness: 0.9, flatShading: true });
        const mound = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 4.6, 2.6, 8), crustMat);
        mound.position.y = 1.3;
        const rim = new THREE.Mesh(new THREE.TorusGeometry(2.05, 0.42, 6, 8), crustMat);
        rim.rotation.x = Math.PI / 2;
        rim.position.y = 2.55;
        const pool = new THREE.Mesh(new THREE.CircleGeometry(1.85, 8), new THREE.MeshBasicMaterial({ color: 0xf97316 }));
        pool.rotation.x = -Math.PI / 2;
        pool.position.y = 2.48;
        g.add(mound, rim, pool);
      } else if (kindIdx === 5) {
        // Biome 1 (Valle Volcánico): Stepped Lava Shelf / Glowing Magma Outcrop
        const shelfMat = new THREE.MeshStandardMaterial({ color: 0x262120, roughness: 0.9, flatShading: true });
        const slabLow = new THREE.Mesh(new THREE.BoxGeometry(6.8, 1.5, 4.8), shelfMat);
        slabLow.position.y = 0.75;
        slabLow.rotation.y = 0.2;
        const magmaGlow = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.45, 4.0), new THREE.MeshBasicMaterial({ color: 0xff4500 }));
        magmaGlow.position.set(0.2, 1.55, 0);
        const slabTop = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.4, 3.2), shelfMat);
        slabTop.position.set(-0.4, 2.35, 0.2);
        slabTop.rotation.y = -0.15;
        g.add(slabLow, magmaGlow, slabTop);
      } else if (kindIdx === 6) {
        // Biome 2 (Metrópolis Cyber): Cantilevered Futuristic Highway Streetlight (overhang faces -X toward road when side=+1)
        const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.3, metalness: 0.85 });
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.7, 1.1), poleMat);
        plinth.position.y = 0.35;
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.26, 12.2, 8), poleMat);
        mast.position.y = 6.1;
        const arm = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.24, 0.28), poleMat);
        arm.position.set(-2.2, 12.25, 0);
        arm.rotation.z = -0.10;
        const head = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.26, 0.72), poleMat);
        head.position.set(-4.35, 11.95, 0);
        const lampGlow = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.12, 0.54), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
        lampGlow.position.set(-4.35, 11.78, 0);
        g.add(plinth, mast, arm, head, lampGlow);
      } else if (kindIdx === 7) {
        // Biome 2 (Metrópolis Cyber): Illuminated Cyber Highway Sign Totem / Digital Gantry
        const frameMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.82 });
        const legL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 7.6, 0.55), frameMat);
        legL.position.set(-2.3, 3.8, 0);
        const legR = new THREE.Mesh(new THREE.BoxGeometry(0.45, 7.6, 0.55), frameMat);
        legR.position.set(2.3, 3.8, 0);
        const signBody = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.4, 0.45), frameMat);
        signBody.position.set(0, 6.2, 0);
        const borderCyan = new THREE.Mesh(new THREE.BoxGeometry(5.85, 2.62, 0.22), new THREE.MeshBasicMaterial({ color: 0x00f0ff }));
        borderCyan.position.set(0, 6.2, -0.05);
        const barTop = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.28, 0.52), new THREE.MeshBasicMaterial({ color: 0xf43f5e }));
        barTop.position.set(0, 6.65, 0.04);
        const barBot = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.24, 0.52), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
        barBot.position.set(0, 5.75, 0.04);
        g.add(legL, legR, borderCyan, signBody, barTop, barBot);
      } else if (kindIdx === 8) {
        // Biome 2 (Metrópolis Cyber): Beveled Urban Roadside Barrier with LED Guide Strips
        const concreteMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65, metalness: 0.3 });
        const baseWall = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.9, 6.4), concreteMat);
        baseWall.position.y = 0.45;
        const upperWall = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.85, 6.3), concreteMat);
        upperWall.position.y = 1.25;
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 5.8), new THREE.MeshBasicMaterial({ color: 0x00f0ff }));
        strip.position.set(-0.36, 1.38, 0);
        const amberTip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.45), new THREE.MeshBasicMaterial({ color: 0xf59e0b }));
        amberTip.position.set(-0.36, 1.38, 2.9);
        g.add(baseWall, upperWall, strip, amberTip);
      } else if (kindIdx === 9) {
        // Biome 3 (Desierto Rojo): Iconic Saguaro Cactus with vertical arms
        const cacMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.78 });
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.60, 0.76, 8.8, 9), cacMat);
        trunk.position.y = 4.4;
        const topDome = new THREE.Mesh(new THREE.SphereGeometry(0.60, 8, 8), cacMat);
        topDome.position.y = 8.8;
        const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.45, 3.2, 8), cacMat);
        armL.position.set(-1.35, 5.3, 0);
        const armLConn = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.76, 0.76), cacMat);
        armLConn.position.set(-0.72, 3.9, 0);
        const armR = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.45, 2.7, 8), cacMat);
        armR.position.set(1.35, 6.1, 0);
        const armRConn = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.76, 0.76), cacMat);
        armRConn.position.set(0.72, 4.9, 0);
        g.add(trunk, topDome, armL, armLConn, armR, armRConn);
      } else if (kindIdx === 10) {
        // Biome 3 (Desierto Rojo): Stratified Red Sandstone Boulder / Mini Mesa
        const rockMatA = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.9, flatShading: true });
        const rockMatB = new THREE.MeshStandardMaterial({ color: 0x9a3412, roughness: 0.92, flatShading: true });
        const lowTier = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.3, 2.2, 7), rockMatB);
        lowTier.position.y = 1.1;
        const midTier = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.0, 2.1, 7), rockMatA);
        midTier.position.set(0.3, 3.1, -0.2);
        const capRock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.9, 0), rockMatA);
        capRock.scale.set(1.2, 0.75, 1.0);
        capRock.position.set(0.1, 4.5, 0);
        g.add(lowTier, midTier, capRock);
      } else {
        // Biome 3 (Desierto Rojo): Weathered Desert Highway Route / Milepost Sign
        const woodMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 });
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, 5.2, 0.24), woodMat);
        post.position.y = 2.6;
        const diamond = new THREE.Mesh(new THREE.BoxGeometry(1.85, 1.85, 0.14), new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.55 }));
        diamond.position.set(0, 4.3, 0.14);
        diamond.rotation.z = Math.PI / 4;
        const arrow = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.22, 0.18), new THREE.MeshBasicMaterial({ color: 0x111827 }));
        arrow.position.set(0, 4.3, 0.18);
        g.add(post, diamond, arrow);
      }
      g.visible = false;
      return g;
    };

    for (let b = 0; b < 4; b++) {
      for (let k = 0; k < 15; k++) {
        const kindIdx = b * 3 + (k % 3);
        const mesh = buildRoadObjectMesh(kindIdx);
        scene.add(mesh);
        roadObjects.push({
          active: false,
          kindIdx,
          biomeMatch: b,
          mesh,
          side: k % 2 === 0 ? -1 : 1,
          offsetDist: 17.5 + (k % 4) * 4.2,
          z: -240
        });
      }
    }

    // 10B. REALISTIC HIGHWAY TRAFFIC, SPORADIC ROADSIDE STOPS, BALLOONS, TURBINES & ISOLATED ROUTE SIGN
    const makeStylizedCar = (bodyHex, isOncoming, isParked = false) => {
      const car = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({ color: bodyHex, roughness: 0.28, metalness: 0.72 });
      const cabinMat = new THREE.MeshStandardMaterial({ color: 0x090f1d, roughness: 0.18, metalness: 0.85 });
      const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });

      const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.54, 4.35), bodyMat);
      chassis.position.y = 0.46;
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.46, 2.15), cabinMat);
      cabin.position.set(0, 0.92, 0.15);
      car.add(chassis, cabin);

      const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.22, 10);
      wheelGeo.rotateZ(Math.PI / 2);
      [[-0.96, -1.35], [0.96, -1.35], [-0.96, 1.35], [0.96, 1.35]].forEach(([wx, wz]) => {
        const wh = new THREE.Mesh(wheelGeo, wheelMat);
        wh.position.set(wx, 0.34, wz);
        car.add(wh);
      });

      const hlMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });
      const tlMat = new THREE.MeshBasicMaterial({ color: 0xff1e42 });
      [-0.68, 0.68].forEach((lx) => {
        const hl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.10), hlMat);
        hl.position.set(lx, 0.50, -2.18);
        const tl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.10), tlMat);
        tl.position.set(lx, 0.52, 2.18);
        car.add(hl, tl);
      });

      let beamMat = null;
      if (!isParked) {
        if (isOncoming) {
          const bGeo = new THREE.ConeGeometry(2.2, 14.0, 10, 1, true);
          bGeo.translate(0, -7.0, 0);
          bGeo.rotateX(Math.PI / 2);
          beamMat = new THREE.MeshBasicMaterial({
            color: 0xfef9c3, transparent: true, opacity: 0.18,
            blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
          });
          const hlBeam = new THREE.Mesh(bGeo, beamMat);
          hlBeam.position.set(0, 0.45, -2.2);
          car.add(hlBeam);
        } else {
          const bGeo = new THREE.ConeGeometry(1.4, 7.5, 8, 1, true);
          bGeo.translate(0, -3.75, 0);
          bGeo.rotateX(-Math.PI / 2);
          beamMat = new THREE.MeshBasicMaterial({
            color: 0xff1e42, transparent: true, opacity: 0.16,
            blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
          });
          const tlGlow = new THREE.Mesh(bGeo, beamMat);
          tlGlow.position.set(0, 0.48, 2.2);
          car.add(tlGlow);
        }
      }
      return { group: car, beamMat };
    };

    const trafficCars = [];
    const carColors = [0x94a3b8, 0x334155, 0xe2e8f0, 0xef4444, 0x38bdf8];
    for (let c = 0; c < 5; c++) {
      const isOncoming = c < 3;
      const built = makeStylizedCar(carColors[c], isOncoming, false);
      built.group.visible = false;
      scene.add(built.group);
      trafficCars.push({
        group: built.group,
        beamMat: built.beamMat,
        isOncoming,
        laneX: isOncoming ? -4.8 : 6.5,
        z: isOncoming ? (-105 - c * 100) : (-75 - (c - 3) * 135),
        relSpeed: isOncoming ? 26.0 : -11.5,
        active: true
      });
    }

    const makePersonSilhouette = (coatHex, hScale = 1.0) => {
      const p = new THREE.Group();
      const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.85 });
      const coatMat = new THREE.MeshStandardMaterial({ color: coatHex, roughness: 0.72 });
      const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.82, 6), darkMat);
      legL.position.set(-0.10, 0.41, 0);
      const legR = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.82, 6), darkMat);
      legR.position.set(0.10, 0.41, 0);
      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.68, 8), coatMat);
      torso.position.y = 1.14;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), coatMat);
      head.position.y = 1.62;
      p.add(legL, legR, torso, head);
      p.scale.setScalar(hScale);
      return p;
    };

    const roadStops = [];
    // Vignette 0: Scenic Overlook Pullout w/ warm lamp + parked coupe + 2 people gazing at horizon
    {
      const g0 = new THREE.Group();
      const pad = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.18, 16.0), new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.92 }));
      pad.position.y = 0.09;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 6.8, 8), new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.7 }));
      pole.position.set(1.8, 3.4, -4.0);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 10), new THREE.MeshBasicMaterial({ color: 0xfef08a, fog: false }));
      lamp.position.set(1.8, 6.9, -4.0);
      const glowPool = new THREE.Mesh(
        new THREE.CircleGeometry(5.6, 16),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      glowPool.rotation.x = -Math.PI / 2;
      glowPool.position.set(0.4, 0.19, -1.6);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.0, 12.5), new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.6 }));
      rail.position.set(3.8, 0.58, 0);
      const parked = makeStylizedCar(0x38bdf8, false, true).group;
      parked.position.set(-0.6, 0.18, 2.2);
      parked.rotation.y = -0.24;
      const personA = makePersonSilhouette(0xf472b6, 1.12);
      personA.position.set(2.4, 0.18, -0.8);
      const personB = makePersonSilhouette(0xe2e8f0, 1.02);
      personB.position.set(2.2, 0.18, -1.8);
      g0.add(pad, pole, lamp, glowPool, rail, parked, personA, personB);
      g0.visible = false;
      scene.add(g0);
      roadStops.push({ group: g0, kind: 0 });
    }
    // Vignette 1: Prominent Retro Neon MOTEL w/ glowing rooms, cyan marquee & tall pink/cyan MOTEL sign tower
    {
      const g1 = new THREE.Group();
      const pad = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.20, 22.0), new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.9 }));
      pad.position.y = 0.10;
      const building = new THREE.Mesh(new THREE.BoxGeometry(6.0, 4.6, 17.5), new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.65 }));
      building.position.set(1.6, 2.4, 0.5);
      // 5 warm lit motel room windows & doors along the road-facing facade
      const warmWinMat = new THREE.MeshBasicMaterial({ color: 0xfde68a, fog: false });
      for (let rw = 0; rw < 5; rw++) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.65, 2.1), warmWinMat);
        win.position.set(-1.42, 2.5, -5.8 + rw * 3.1);
        g1.add(win);
      }
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.40, 18.2), new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.6 }));
      canopy.position.set(-1.8, 4.45, 0.5);
      const canopyNeon = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 18.3), new THREE.MeshBasicMaterial({ color: 0x00f0ff, fog: false }));
      canopyNeon.position.set(-3.85, 4.45, 0.5);

      // Tall vertical MOTEL neon pylon tower facing oncoming driver (+Z)
      const signCanvas = document.createElement('canvas');
      signCanvas.width = 128;
      signCanvas.height = 256;
      const sCtx = signCanvas.getContext('2d');
      sCtx.fillStyle = '#180624';
      sCtx.fillRect(0, 0, 128, 256);
      sCtx.strokeStyle = '#00f0ff';
      sCtx.lineWidth = 8;
      sCtx.strokeRect(8, 8, 112, 240);
      sCtx.fillStyle = '#ff2a85';
      sCtx.font = 'bold 34px "JetBrains Mono", monospace';
      sCtx.textAlign = 'center';
      ['M', 'O', 'T', 'E', 'L'].forEach((ch, idx) => {
        sCtx.fillText(ch, 64, 52 + idx * 38);
      });
      sCtx.fillStyle = '#fde047';
      sCtx.font = 'bold 16px "JetBrains Mono", monospace';
      sCtx.fillText('VACANCY', 64, 232);
      const signTex = new THREE.CanvasTexture(signCanvas);

      const pylonPole = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.30, 11.8, 8), new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.8 }));
      pylonPole.position.set(-3.4, 5.9, -7.2);
      const signBox = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, 5.4, 0.55),
        new THREE.MeshBasicMaterial({ map: signTex, fog: false })
      );
      signBox.position.set(-3.4, 9.2, -7.2);
      const signGlow = new THREE.Mesh(
        new THREE.CircleGeometry(7.2, 16),
        new THREE.MeshBasicMaterial({ color: 0xff2a85, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      signGlow.rotation.x = -Math.PI / 2;
      signGlow.position.set(-2.2, 0.22, -3.5);

      const parked = makeStylizedCar(0xf59e0b, false, true).group;
      parked.position.set(-2.2, 0.20, 2.8);
      const patron = makePersonSilhouette(0x38bdf8, 1.08);
      patron.position.set(-2.5, 0.20, -1.8);
      g1.add(pad, building, canopy, canopyNeon, pylonPole, signBox, signGlow, parked, patron);
      g1.visible = false;
      scene.add(g1);
      roadStops.push({ group: g1, kind: 1 });
    }

    // 3 Distant Hot Air Balloons (Day & Sunset in Costa & Desierto)
    const balloons = [];
    const balloonColors = [0xf43f5e, 0x38bdf8, 0xfbbf24];
    for (let bl = 0; bl < 3; bl++) {
      const bg = new THREE.Group();
      const env = new THREE.Mesh(
        new THREE.SphereGeometry(4.8, 14, 12),
        new THREE.MeshStandardMaterial({ color: balloonColors[bl], roughness: 0.55 })
      );
      env.scale.set(1.0, 1.28, 1.0);
      env.position.y = 7.2;
      const stripe = new THREE.Mesh(
        new THREE.CylinderGeometry(4.88, 4.88, 1.7, 14, 1, true),
        new THREE.MeshBasicMaterial({ color: 0xfef08a, side: THREE.DoubleSide })
      );
      stripe.position.y = 7.2;
      const burner = new THREE.Mesh(new THREE.SphereGeometry(0.75, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffedd5 }));
      burner.position.y = 1.6;
      const basket = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, 1.8), new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 }));
      bg.add(env, stripe, burner, basket);
      bg.visible = false;
      scene.add(bg);
      balloons.push({
        group: bg,
        burner,
        side: bl === 1 ? 1 : -1,
        baseX: (bl === 1 ? 1 : -1) * (66 + bl * 18),
        baseY: 46 + bl * 11,
        baseZ: -175 - bl * 58,
        phase: bl * 2.1
      });
    }

    // 4 Giant Wind Turbines (anchored deep in terrain so zero floating; Costa left & Desert foothills)
    const windTurbines = [];
    const turbMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.25 });
    const turbBaseMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.85 });
    const turbBeaconMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const turbineLayouts = [
      { z: -98, sideCosta: -54, sideDesert: -95 },
      { z: -168, sideCosta: -58, sideDesert: 95 },
      { z: -242, sideCosta: -52, sideDesert: -96 },
      { z: -312, sideCosta: -60, sideDesert: 96 }
    ];
    for (let wt = 0; wt < 4; wt++) {
      const tg = new THREE.Group();
      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 2.0, 4.6, 8), turbBaseMat);
      plinth.position.y = -0.4; // extends down to -2.7 so never floats over beach swells
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 1.15, 28.0, 10), turbMat);
      mast.position.y = 14.0;
      const nacelle = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 3.6), turbMat);
      nacelle.position.set(0, 28.2, 0.3);
      const rotorPivot = new THREE.Group();
      rotorPivot.position.set(0, 28.2, 2.2);
      const hub = new THREE.Mesh(new THREE.ConeGeometry(0.75, 1.6, 8), turbMat);
      hub.rotation.x = Math.PI / 2;
      rotorPivot.add(hub);
      for (let bd = 0; bd < 3; bd++) {
        const bladeHolder = new THREE.Group();
        bladeHolder.rotation.z = (bd / 3) * Math.PI * 2;
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.78, 11.8, 0.22), turbMat);
        blade.position.y = 5.9;
        bladeHolder.add(blade);
        rotorPivot.add(bladeHolder);
      }
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.38, 6, 6), turbBeaconMat);
      beacon.position.set(0, 29.3, 0);
      tg.add(plinth, mast, nacelle, rotorPivot, beacon);
      tg.visible = false;
      scene.add(tg);
      windTurbines.push({ group: tg, rotorPivot, layout: turbineLayouts[wt], spinOffset: wt * 1.4 });
    }

    // 1 Isolated Cantilever Side Route Sign (very sparse, NEVER tunnel arches)
    const routeSignGroup = new THREE.Group();
    const rsPole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 8.2, 8), new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.7, roughness: 0.4 }));
    rsPole.position.y = 4.1;
    const rsArm = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.22, 0.22), new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.7 }));
    rsArm.position.set(-2.2, 7.9, 0);
    const rsBoard = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.0, 0.20), new THREE.MeshStandardMaterial({ color: 0x065f46, roughness: 0.45 }));
    rsBoard.position.set(-2.8, 6.85, 0);
    const rsTrim = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.24, 0.24), new THREE.MeshBasicMaterial({ color: 0xa7f3d0 }));
    rsTrim.position.set(-2.8, 7.25, 0.02);
    const rsArrow = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.20, 0.24), new THREE.MeshBasicMaterial({ color: 0xfef08a }));
    rsArrow.position.set(-2.8, 6.35, 0.02);
    routeSignGroup.add(rsPole, rsArm, rsBoard, rsTrim, rsArrow);
    routeSignGroup.visible = false;
    scene.add(routeSignGroup);

    // 11. FIRST-PERSON HD CABIN RIG (anchored in hudScene, fog:false, Orbit = head turn, Zoom = FOV)
    const hudScene = new THREE.Scene();
    hudScene.fog = null;
    const hudHemi = new THREE.HemisphereLight(0x94a3b8, 0x090d16, 1.35);
    hudScene.add(hudHemi);
    const hudDir = new THREE.DirectionalLight(0xe2e8f0, 1.05);
    hudDir.position.set(2, 4, 3);
    hudScene.add(hudDir);
    const dashGlowLight = new THREE.PointLight(0x00f0ff, 0.9, 4.5);
    dashGlowLight.position.set(0.1, -0.22, -0.85);
    hudScene.add(dashGlowLight);

    const cabinGroup = new THREE.Group();
    hudScene.add(cabinGroup);

    const dashMat = new THREE.MeshStandardMaterial({ color: 0x0b101b, roughness: 0.58, metalness: 0.42, fog: false });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x1a2436, roughness: 0.34, metalness: 0.68, fog: false });
    const basicMat = (hex, extra = {}) => new THREE.MeshBasicMaterial(Object.assign({ color: hex, fog: false }, extra));

    const pillarGeo = new THREE.BoxGeometry(0.11, 1.68, 0.14);
    const leftPillar = new THREE.Mesh(pillarGeo, dashMat);
    leftPillar.position.set(-1.18, 0.05, -1.25);
    leftPillar.rotation.set(0.24, 0, -0.20);
    const rightPillar = new THREE.Mesh(pillarGeo, dashMat);
    rightPillar.position.set(1.18, 0.05, -1.25);
    rightPillar.rotation.set(0.24, 0, 0.20);

    const roofBar = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.11, 0.18), dashMat);
    roofBar.position.set(0, 0.69, -1.16);
    const dashBody = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.40, 0.62), dashMat);
    dashBody.position.set(0, -0.58, -1.32);
    const hoodMesh = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.06, 1.25), trimMat);
    hoodMesh.position.set(0, -0.54, -1.85);
    hoodMesh.rotation.x = 0.07;

    const wingMirrorHousing = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.12, 0.10), trimMat);
    wingMirrorHousing.position.set(-1.26, -0.05, -1.18);
    wingMirrorHousing.rotation.set(0.1, 0.35, -0.15);
    const wingMirrorGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.095), basicMat(0x08101e));
    wingMirrorGlass.position.set(-1.24, -0.05, -1.13);
    wingMirrorGlass.rotation.set(0.1, 0.35, -0.15);
    const wingMirrorLight = new THREE.Mesh(new THREE.CircleGeometry(0.011, 8), basicMat(0xff1144));
    wingMirrorLight.position.set(-1.23, -0.05, -1.12);
    wingMirrorLight.rotation.set(0.1, 0.35, -0.15);
    cabinGroup.add(leftPillar, rightPillar, roofBar, dashBody, hoodMesh, wingMirrorHousing, wingMirrorGlass, wingMirrorLight);

    const makeDetailedGauge = (gx, ringColor, needleColor) => {
      const g = new THREE.Group();
      g.position.set(gx, -0.34, -1.04);
      g.rotation.x = -0.22;
      const face = new THREE.Mesh(new THREE.CircleGeometry(0.112, 24), basicMat(0x030712));
      const rimMat = basicMat(ringColor);
      const rim = new THREE.Mesh(new THREE.RingGeometry(0.104, 0.120, 28), rimMat);
      rim.position.z = 0.002;
      const tickGeo = new THREE.BoxGeometry(0.005, 0.018, 0.002);
      const tickMat = basicMat(0x94a3b8);
      for (let t = 0; t < 9; t++) {
        const ang = -Math.PI * 0.75 + (t / 8) * Math.PI * 1.5;
        const tick = new THREE.Mesh(tickGeo, tickMat);
        tick.position.set(Math.cos(ang) * 0.09, Math.sin(ang) * 0.09, 0.003);
        tick.rotation.z = ang - Math.PI / 2;
        g.add(tick);
      }
      const needlePivot = new THREE.Group();
      needlePivot.position.z = 0.006;
      const needleBar = new THREE.Mesh(new THREE.BoxGeometry(0.010, 0.088, 0.004), basicMat(needleColor));
      needleBar.position.y = 0.038;
      const cap = new THREE.Mesh(new THREE.CircleGeometry(0.018, 12), basicMat(0x1e293b));
      cap.position.z = 0.003;
      needlePivot.add(needleBar, cap);
      g.add(face, rim, needlePivot);
      cabinGroup.add(g);
      return { needlePivot, rimMat };
    };
    const tachGauge = makeDetailedGauge(-0.34, 0x00f0ff, 0x10b981);
    const speedGauge = makeDetailedGauge(-0.08, 0xf472b6, 0xef4444);

    const radioBezel = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.22, 0.025), trimMat);
    radioBezel.position.set(0.26, -0.35, -1.055);
    radioBezel.rotation.x = -0.22;
    cabinGroup.add(radioBezel);

    const radioScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.19), basicMat(0x040814));
    radioScreen.position.set(0.26, -0.35, -1.04);
    radioScreen.rotation.x = -0.22;
    cabinGroup.add(radioScreen);

    const fftBars = [];
    const fftCaps = [];
    const fftValues = new Float32Array(16);
    const barGeo = new THREE.BoxGeometry(0.015, 0.125, 0.005);
    barGeo.translate(0, 0.0625, 0);
    const capGeo = new THREE.BoxGeometry(0.016, 0.008, 0.006);
    for (let b = 0; b < 16; b++) {
      let barHue;
      if (b < 5) barHue = 0.52 - (b / 5) * 0.06;
      else if (b < 11) barHue = 0.36 - ((b - 5) / 6) * 0.22;
      else barHue = 0.92 - ((b - 11) / 5) * 0.08;
      const barCol = new THREE.Color().setHSL(barHue, 1.0, 0.56);
      const barMesh = new THREE.Mesh(barGeo, basicMat(barCol.getHex()));
      barMesh.position.set(-0.15 + b * 0.020, -0.072, 0.004);
      barMesh.scale.y = 0.14;
      radioScreen.add(barMesh);
      fftBars.push(barMesh);

      const capMesh = new THREE.Mesh(capGeo, basicMat(0xffffff));
      capMesh.position.set(-0.15 + b * 0.020, -0.05, 0.005);
      radioScreen.add(capMesh);
      fftCaps.push(capMesh);
    }

    const ledCanvas = document.createElement('canvas');
    ledCanvas.width = 256;
    ledCanvas.height = 88;
    const ledCtx = ledCanvas.getContext('2d');
    const ledTexture = new THREE.CanvasTexture(ledCanvas);
    const ledMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.32, 0.115),
      new THREE.MeshBasicMaterial({ map: ledTexture, transparent: true, fog: false })
    );
    ledMesh.position.set(0.64, -0.35, -1.04);
    ledMesh.rotation.x = -0.22;
    cabinGroup.add(ledMesh);

    const steeringColGeo = new THREE.CylinderGeometry(0.030, 0.042, 0.38, 12);
    steeringColGeo.rotateX(Math.PI / 2);
    const steeringColumn = new THREE.Mesh(steeringColGeo, trimMat);
    steeringColumn.position.set(-0.24, -0.49, -0.89);
    steeringColumn.rotation.x = -0.18;
    const steeringShroud = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.065, 0.07, 14), dashMat);
    steeringShroud.rotation.x = Math.PI / 2 - 0.18;
    steeringShroud.position.set(-0.24, -0.51, -1.00);
    cabinGroup.add(steeringColumn, steeringShroud);

    const wheelGroup = new THREE.Group();
    wheelGroup.position.set(-0.24, -0.46, -0.72);
    wheelGroup.rotation.x = -0.22;
    const wheelRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.155, 0.017, 10, 28),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.32, metalness: 0.72, fog: false })
    );
    const wheelHub = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.028, 16), trimMat);
    wheelHub.rotation.x = Math.PI / 2;
    const spokeH = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.022, 0.016), trimMat);
    const spokeV = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.152, 0.016), trimMat);
    spokeV.position.y = -0.075;
    const topMarkerMat = basicMat(0x00f0ff);
    const topMarker = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.036, 0.024), topMarkerMat);
    topMarker.position.y = 0.155;
    wheelGroup.add(wheelRim, wheelHub, spokeH, spokeV, topMarker);
    cabinGroup.add(wheelGroup);

    const mirrorGroup = new THREE.Group();
    mirrorGroup.position.set(0.06, 0.51, -1.08);
    const mirrorHousing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.105, 0.036), trimMat);
    const mirrorGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.084), basicMat(0x08101e));
    mirrorGlass.position.z = 0.020;
    const mirrorLightL = new THREE.Mesh(new THREE.CircleGeometry(0.010, 8), basicMat(0xff1144));
    mirrorLightL.position.set(-0.055, 0, 0.022);
    const mirrorLightR = new THREE.Mesh(new THREE.CircleGeometry(0.010, 8), basicMat(0xff1144));
    mirrorLightR.position.set(0.055, 0, 0.022);
    mirrorGroup.add(mirrorHousing, mirrorGlass, mirrorLightL, mirrorLightR);

    const amuletPivot = new THREE.Group();
    amuletPivot.position.set(0, -0.052, 0.01);
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, 0.14, 4), basicMat(0x94a3b8));
    cord.position.y = -0.07;
    const crystalAmuletMat = basicMat(0x00f0ff);
    const crystalAmulet = new THREE.Mesh(new THREE.OctahedronGeometry(0.046, 0), crystalAmuletMat);
    crystalAmulet.position.y = -0.165;
    const crystalWireMat = basicMat(0xf472b6, { wireframe: true });
    const crystalWire = new THREE.Mesh(new THREE.IcosahedronGeometry(0.058, 0), crystalWireMat);
    crystalWire.position.y = -0.165;
    amuletPivot.add(cord, crystalAmulet, crystalWire);
    mirrorGroup.add(amuletPivot);
    cabinGroup.add(mirrorGroup);

    const biomes = ['COSTA TROPICAL', 'VALLE VOLCÁNICO', 'METRÓPOLIS CYBER', 'DESIERTO ROJO'];
    const biomeDayFogHex = [0x2a88c4, 0x6b2016, 0x35145a, 0xc25d27];
    const biomeNightFogHex = [0x061629, 0x240705, 0x0e041a, 0x1a0b04];
    const biomeSunsetFogHex = [0xb4532a, 0x9a2812, 0x581c5c, 0xc2410c];
    const biomeGroups = [oceanGroup, volcanoGroup, cityGroup, desertGroup];

    const sampleWorldOffset = (worldZ, out) => {
      const target = out || w._bendScratch;
      const dz = Math.max(0, u.uDriveCamZ.value - worldZ);
      const d = dz / 220.0;
      const dAngle = Math.min(1.5, d) * Math.PI;
      target.x = u.uRoadCurveX.value * d * d * 58.0 + Math.sin(dAngle) * u.uRoadCurveX2.value * 14.0;
      target.y = u.uRoadSlopeY.value * d * d * 22.0 + Math.sin(dAngle) * u.uRoadSlopeY2.value * 6.5;
      return target;
    };

    const applyDriveBiome = (bIdx) => {
      const idx = Math.max(0, Math.min(3, bIdx | 0));
      for (let i = 0; i < biomeGroups.length; i++) {
        biomeGroups[i].visible = (i === idx);
      }
      w.currentBiomeIndex = idx;
      w.biomeTimer = 0;
      if ((idx === 2 || idx === 3) && !w.hasShownFirstStop && !w.stopActive) {
        w.stopCooldown = Math.min(w.stopCooldown || 26.0, 26.0);
      }
      if (w.roadObjects) {
        for (let i = 0; i < w.roadObjects.length; i++) {
          w.roadObjects[i].active = false;
          w.roadObjects[i].mesh.visible = false;
        }
        for (let s = 0; s < 6; s++) {
          this._activateRoadSlot(w, -42 - s * 38);
        }
      }
    };

    const w = {
      scene,
      hudScene,
      hudVisible: true,
      skyDome,
      baseFogDensity,
      biomeFogColor: initialBiomeFog.clone(),
      biomeDayFogHex,
      biomeNightFogHex,
      biomeSunsetFogHex,
      worldHemi,
      worldSun,
      starPoints,
      sunMesh,
      moonMesh,
      terrainMesh,
      roadMesh,
      headBeamL,
      headBeamR,
      streakPoints,
      bridgeGroup,
      bridgeSegments,
      bridgeHalfLen,
      bridgeRailMat,
      canyonRiver,
      canyonRiverMat,
      bridgeActive: false,
      bridgeZ: -999,
      bridgeCooldown: 7.5,
      birdsMesh,
      flocks,
      planeGroup,
      planeState,
      strobeMat,
      contrailMat,
      meteorMesh,
      meteorMat,
      meteorState,
      titanGroup,
      titanHip,
      titanTorso,
      titanHead,
      titanCore,
      titanGlowMat,
      uTitanFade,
      armLPivot,
      elbowLPivot,
      armRPivot,
      elbowRPivot,
      legL,
      legR,
      titanActive: false,
      titanWalkPhase: 0,
      titanCooldown: 16.0,
      titanZ: -310,
      titanSide: 1,
      titanLockedBiome: 0,
      titanCurrentX: 86,
      titanCurrentScale: 1.08,
      titanCurrentGroundY: -2.45,
      titanSplashL,
      titanSplashR,
      titanSplashProgressL: 1.0,
      titanSplashProgressR: 1.0,
      lastWalkStepL: 0,
      lastWalkStepR: 0,
      trafficCars,
      roadStops,
      stopActive: false,
      stopIndex: 0,
      stopSide: -1,
      stopZ: -260,
      stopCooldown: 25.0,
      hasShownFirstStop: false,
      balloons,
      windTurbines,
      turbBeaconMat,
      routeSignGroup,
      routeSignActive: false,
      routeSignSide: 1,
      routeSignZ: -250,
      routeSignCooldown: 18.0,
      nextRoadSpawnDist: 36.0,
      oceanGroup,
      oceanMesh,
      sailboats,
      horizonShip,
      lighthouse,
      lhBeamPivot,
      lhBeam,
      volcanoGroup,
      volcanoPeaks,
      volcEmbers,
      lavaParticles,
      lavaVels,
      cityGroup,
      cityTowers,
      cityForeground,
      desertGroup,
      desertPyramids,
      roadObjects,
      cabinGroup,
      dashGlowLight,
      wheelGroup,
      topMarkerMat,
      tachGauge,
      speedGauge,
      fftBars,
      fftCaps,
      fftValues,
      ledCanvas,
      ledCtx,
      ledTexture,
      mirrorLightL,
      mirrorLightR,
      amuletPivot,
      crystalAmulet,
      crystalAmuletMat,
      crystalWire,
      crystalWireMat,
      amuletAngle: 0,
      amuletVel: 0,
      amuletZAngle: 0,
      amuletZVel: 0,
      biomes,
      currentBiomeIndex: 0,
      biomeTimer: 0,
      dayPhase: 0.10,
      scrollZ: 0,
      roadSpawnDist: 0,
      surgeBoost: 0,
      lastLedKey: '',
      _bendScratch: { x: 0, y: 0 },
      sampleWorldOffset,
      onBiomeChange: (nextIdx) => applyDriveBiome(nextIdx)
    };

    applyDriveBiome(0);
    return w;
  }

  _activateRoadSlot(w, initialZ = -215) {
    if (!w || !w.roadObjects) return;
    const bridgeMargin = (w.bridgeHalfLen || 68.8) + 48.0;
    if (w.bridgeActive && Math.abs(initialZ - w.bridgeZ) < bridgeMargin) return;

    const bIdx = w.currentBiomeIndex || 0;
    const candidates = w.roadObjects.filter(o => !o.active && o.biomeMatch === bIdx);
    if (!candidates.length) return;
    const slot = candidates[Math.floor(Math.random() * candidates.length)];

    let side = Math.random() < 0.5 ? -1 : 1;
    let offsetDist = 17.2 + Math.random() * 14.5;
    if (bIdx === 0) {
      if (slot.kindIdx === 2) {
        side = Math.random() < 0.5 ? -1 : 1;
        offsetDist = 13.8 + Math.random() * 2.6;
      } else {
        side = -1;
        offsetDist = 16.5 + Math.random() * 14.5;
      }
    } else if (bIdx === 2) {
      if (slot.kindIdx === 6 || slot.kindIdx === 8) {
        offsetDist = 13.2 + Math.random() * 2.0;
      } else {
        offsetDist = 17.5 + Math.random() * 6.5;
      }
    } else if (bIdx === 3) {
      offsetDist = 15.8 + Math.random() * 13.5;
    }

    // Strict anti-collision against active roadside stop/motel
    if (w.stopActive && Math.abs(initialZ - w.stopZ) < 44.0) {
      if (bIdx === 0 && w.stopSide === -1 && slot.kindIdx !== 2) return;
      if (side === w.stopSide) side = -w.stopSide;
    }

    const spawnedZ = initialZ + (Math.random() - 0.5) * 6.0;
    if (w.bridgeActive && Math.abs(spawnedZ - w.bridgeZ) < bridgeMargin) return;

    slot.active = true;
    slot.z = spawnedZ;
    slot.side = side;
    slot.offsetDist = offsetDist;

    const bend = w.sampleWorldOffset(slot.z, w._bendScratch);
    slot.mesh.position.set(bend.x + slot.side * slot.offsetDist, bend.y - 0.30, slot.z);

    if (slot.kindIdx === 6 || slot.kindIdx === 8) {
      slot.mesh.rotation.y = slot.side > 0 ? 0 : Math.PI;
      slot.mesh.scale.setScalar(0.95 + Math.random() * 0.10);
    } else if (slot.kindIdx === 7 || slot.kindIdx === 11) {
      slot.mesh.rotation.y = (Math.random() - 0.5) * 0.16;
      slot.mesh.scale.setScalar(0.92 + Math.random() * 0.18);
    } else {
      slot.mesh.rotation.y = Math.random() * Math.PI * 2;
      slot.mesh.scale.setScalar(0.80 + Math.random() * 0.42);
    }
    slot.mesh.visible = true;
  }

  _updateCyberWorld(w, dt, audio, P) {
    const u = this.sharedUniforms;
    const driveSpeed = 34.0 + P.speed * 66.0 + audio.bass * 24.0 + (this.bioValue || 0) * 18.0;
    w.scrollZ += driveSpeed * dt;
    u.uScrollZ.value = w.scrollZ;

    if (w.surgeBoost > 0.001) {
      w.surgeBoost = Math.max(0, w.surgeBoost - dt * 1.6);
    }
    u.uSurge.value = w.surgeBoost || 0;

    // 1. Continuous Curve & Rolling Hills driven smoothly by traveled distance (scrollZ)
    const dCurve = w.scrollZ * 0.0021;
    u.uRoadCurveX.value = Math.sin(dCurve * 0.55) * 0.58 + Math.sin(dCurve * 0.23 + 1.1) * 0.34;
    u.uRoadCurveX2.value = Math.cos(dCurve * 0.85 + 0.5) * 0.52;
    u.uRoadSlopeY.value = Math.sin(dCurve * 0.42 + 0.8) * 0.46 + Math.cos(dCurve * 0.19) * 0.24;
    u.uRoadSlopeY2.value = Math.sin(dCurve * 0.72 + 2.1) * 0.48;

    // 2. Continuous Day -> Golden Sunset -> Night -> Dawn Cycle (~96s full cycle)
    w.dayPhase = (w.dayPhase + dt / 96.0) % 1.0;
    const sunElev = Math.sin(w.dayPhase * Math.PI * 2.0 + 0.35);
    const smoothstep = (e0, e1, x) => {
      const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
      return t * t * (3 - 2 * t);
    };
    const daylight = smoothstep(-0.18, 0.42, sunElev);
    const night = smoothstep(0.15, -0.38, sunElev);
    const sunset = Math.max(0, 1.0 - Math.abs(sunElev) * 2.8);
    u.uDaylight.value = daylight;
    u.uSunset.value = sunset;
    u.uNight.value = night;

    // Automatic Biome Progression every 48 seconds (Costa -> Volcán -> Metrópolis -> Desierto)
    w.biomeTimer = (w.biomeTimer || 0) + dt;
    if (w.biomeTimer >= 48.0) {
      this.cycleBiome(false);
    }
    const bIdx = w.currentBiomeIndex || 0;

    // Smooth biome + Day/Sunset/Night fog color & lighting
    this._colorA.setHex(w.biomeNightFogHex[bIdx]);
    this._colorB.setHex(w.biomeDayFogHex[bIdx]);
    this._colorC.setHex(w.biomeSunsetFogHex[bIdx]);
    this._colorA.lerp(this._colorB, daylight).lerp(this._colorC, sunset * 0.85);
    w.biomeFogColor.lerp(this._colorA, 1.0 - Math.exp(-3.5 * dt));

    if (w.worldHemi) {
      this._colorA.setHex(0x1e293b).lerp(this._colorB.setHex(0xbae6fd), daylight);
      this._colorA.lerp(this._colorC.setHex(0xfb923c), sunset * 0.65);
      w.worldHemi.color.copy(this._colorA);
      w.worldHemi.intensity = 0.55 + daylight * 0.85 + sunset * 0.35;
    }
    if (w.worldSun) {
      this._colorA.setHex(0x60a5fa).lerp(this._colorB.setHex(0xfffbeb), daylight);
      this._colorA.lerp(this._colorC.setHex(0xf97316), sunset * 0.8);
      w.worldSun.color.copy(this._colorA);
      w.worldSun.intensity = 0.35 + daylight * 1.15 + sunset * 0.6;
      w.worldSun.position.set(35 + u.uRoadCurveX.value * 40, Math.max(12, 20 + sunElev * 90), -180);
    }

    this._updateWorldAtmosphere(w, audio, dt);

    if (w.sunMesh) {
      w.sunMesh.position.set(u.uRoadCurveX.value * 65, 10 + Math.max(-0.25, sunElev) * 125, -360);
      w.sunMesh.lookAt(this.camera.position);
    }
    if (w.moonMesh) {
      w.moonMesh.position.set(-u.uRoadCurveX.value * 48 + 42, 16 + Math.max(-0.2, -sunElev) * 110, -355);
      w.moonMesh.lookAt(this.camera.position);
    }
    if (w.starPoints) {
      w.starPoints.position.set(this.camera.position.x, 0, this.camera.position.z);
    }

    // 3. First-Person Cabin Always Anchored Cleanly (Orbit = Head Turn, Zoom = FOV)
    w.hudVisible = true;
    if (w.cabinGroup) {
      const roadRumble = Math.sin(this.time * 24.0) * (0.0014 + audio.bass * 0.0028);
      w.cabinGroup.position.set(0, roadRumble, 0);
      w.cabinGroup.rotation.z = -this.steerInput * 0.015;

      const accentCol = u.uPalAccent.value;
      const primCol = u.uPalPrimary.value;
      if (w.dashGlowLight) w.dashGlowLight.color.copy(accentCol);
      if (w.topMarkerMat) w.topMarkerMat.color.copy(accentCol);
      if (w.tachGauge) w.tachGauge.rimMat.color.copy(accentCol);
      if (w.speedGauge) w.speedGauge.rimMat.color.copy(primCol);
      if (w.crystalAmuletMat) w.crystalAmuletMat.color.copy(accentCol);
      if (w.crystalWireMat) w.crystalWireMat.color.copy(primCol);

      // Steering wheel follows road curves + user steering smoothly
      if (w.wheelGroup) {
        w.wheelGroup.rotation.z = -this.steerInput * 0.95 - u.uRoadCurveX.value * 0.55;
      }

      if (w.tachGauge) {
        const tachTarget = 2.05 - Math.min(1.0, audio.bass * 0.9 + (this.bioValue || 0) * 0.6 + 0.15) * 3.8;
        w.tachGauge.needlePivot.rotation.z += (tachTarget - w.tachGauge.needlePivot.rotation.z) * (1.0 - Math.exp(-12 * dt));
      }
      if (w.speedGauge) {
        const speedTarget = 2.05 - Math.min(1.0, P.speed * 0.8 + audio.mid * 0.3 + 0.25) * 3.8;
        w.speedGauge.needlePivot.rotation.z += (speedTarget - w.speedGauge.needlePivot.rotation.z) * (1.0 - Math.exp(-10 * dt));
      }

      if (w.fftBars) {
        const spec = audio.spectrum16;
        const barColor = this._colorA;
        for (let b = 0; b < 16; b++) {
          const rawVal = (spec && spec.length > b) ? (Number(spec[b]) || 0) : 0;
          const targetH = Math.min(1.0, Math.max(0.08, rawVal * 1.15 + audio.beatPulse * 0.12));
          w.fftValues[b] = targetH > w.fftValues[b]
            ? targetH
            : Math.max(0.08, w.fftValues[b] - dt * 2.4);
          const val = w.fftValues[b];
          const bar = w.fftBars[b];
          bar.scale.y = val;
          if (w.fftCaps && w.fftCaps[b]) {
            w.fftCaps[b].position.y = -0.072 + val * 0.125 + 0.006;
          }
          if (u.uPaletteIdx.value > 0.35) {
            barColor.copy(primCol).lerp(accentCol, b / 15.0);
            bar.material.color.copy(barColor);
          } else {
            const hue = b < 5 ? (0.52 - (b / 5) * 0.06) : (b < 11 ? (0.36 - ((b - 5) / 6) * 0.22) : (0.92 - ((b - 11) / 5) * 0.08));
            bar.material.color.setHSL(hue, 1.0, 0.56);
          }
        }
      }

      if (w.ledCtx && w.ledTexture) {
        const kmh = Math.round(92 + P.speed * 135 + audio.bass * 24);
        const bpm = Math.round(P.bpm || 120);
        const biomeLabel = w.biomes[bIdx] || 'COSTA TROPICAL';
        const key = `${kmh}_${bpm}_${bIdx}`;
        if (w.lastLedKey !== key) {
          w.lastLedKey = key;
          const ctx = w.ledCtx;
          ctx.clearRect(0, 0, 256, 88);
          ctx.fillStyle = 'rgba(4, 10, 22, 0.92)';
          this._roundRectPath(ctx, 2, 2, 252, 84, 10);
          ctx.fill();
          ctx.strokeStyle = '#00f0ff';
          ctx.lineWidth = 2.5;
          ctx.stroke();

          ctx.fillStyle = '#00f0ff';
          ctx.font = 'bold 26px monospace';
          ctx.fillText(`${kmh} KM/H`, 14, 34);
          ctx.fillStyle = '#f472b6';
          ctx.font = 'bold 17px monospace';
          ctx.fillText(`${bpm} BPM`, 164, 34);
          ctx.fillStyle = '#fef08a';
          ctx.font = 'bold 16px monospace';
          ctx.fillText(biomeLabel, 14, 68);
          w.ledTexture.needsUpdate = true;
        }
      }

      const mirrorAlpha = 0.45 + 0.55 * Math.sin(this.time * 4.2);
      if (w.mirrorLightL) w.mirrorLightL.scale.setScalar(0.8 + mirrorAlpha * 0.4);
      if (w.mirrorLightR) w.mirrorLightR.scale.setScalar(0.8 + mirrorAlpha * 0.4);

      // Rearview amulet pendulum driven by uRoadCurveX + steerInput + slope + beatPulse
      if (w.amuletPivot) {
        const lateralForce = -this.steerInput * 14.0 - u.uRoadCurveX.value * 13.5 + (Math.sin(this.time * 7.5) * audio.beatPulse * 8.5);
        const accelZ = -w.amuletAngle * 34.0 - w.amuletVel * 3.6 + lateralForce;
        w.amuletVel += accelZ * dt;
        w.amuletAngle = Math.max(-0.55, Math.min(0.55, w.amuletAngle + w.amuletVel * dt));

        const forwardKick = audio.beatPulse * 8.5 + audio.bass * 4.5 - u.uRoadSlopeY.value * 5.0;
        const accelX = -w.amuletZAngle * 30.0 - w.amuletZVel * 3.8 + forwardKick;
        w.amuletZVel += accelX * dt;
        w.amuletZAngle = Math.max(-0.35, Math.min(0.35, w.amuletZAngle + w.amuletZVel * dt));

        w.amuletPivot.rotation.z = w.amuletAngle;
        w.amuletPivot.rotation.x = w.amuletZAngle;
        if (w.crystalAmulet) w.crystalAmulet.rotation.y += dt * (1.2 + audio.treble * 2.5);
        if (w.crystalWire) w.crystalWire.rotation.y -= dt * (0.9 + audio.mid * 2.0);
      }
    }

    // Headlight beams follow road curve & brighten strongly at Sunset and Night
    if (w.headBeamL && w.headBeamR) {
      const beamStrength = 0.02 + sunset * 0.11 + night * 0.24;
      w.headBeamL.material.opacity = beamStrength;
      w.headBeamR.material.opacity = beamStrength;
      const bHead = w.sampleWorldOffset(-10, w._bendScratch);
      w.headBeamL.position.set(this.camera.position.x + bHead.x * 0.3 - 1.05, bHead.y + 0.08, -10);
      w.headBeamR.position.set(this.camera.position.x + bHead.x * 0.3 + 1.05, bHead.y + 0.08, -10);
      w.headBeamL.rotation.y = -u.uRoadCurveX.value * 0.08;
      w.headBeamR.rotation.y = -u.uRoadCurveX.value * 0.08;
    }

    // 4. Periodic Cable-Stayed Bridges / Viaducts (curving & sloping identically to road)
    if (w.bridgeGroup) {
      if (!w.bridgeActive) {
        w.bridgeCooldown -= dt;
        if (w.bridgeCooldown <= 0) {
          w.bridgeActive = true;
          w.bridgeZ = -375;
          w.bridgeGroup.visible = true;
          w.bridgeCooldown = 22.0 + Math.random() * 10.0;
        }
      }
      if (w.bridgeActive) {
        w.bridgeZ += driveSpeed * dt;
        u.uBridgeZ.value = w.bridgeZ;
        if (w.bridgeRailMat) {
          w.bridgeRailMat.color.copy(u.uPalAccent.value);
        }
        if (w.canyonRiverMat) {
          w.canyonRiverMat.color.setHex(bIdx === 1 ? 0xff4d00 : (bIdx === 2 ? 0x06b6d4 : 0x0284c7));
        }
        for (let i = 0; i < w.bridgeSegments.length; i++) {
          const seg = w.bridgeSegments[i];
          const sz = w.bridgeZ + seg.localZ;
          const b0 = w.sampleWorldOffset(sz, w._bendScratch);
          const bx0 = b0.x;
          const by0 = b0.y;
          const b1 = w.sampleWorldOffset(sz - 4.0, w._bendScratch);
          const yaw = Math.atan2(bx0 - b1.x, 4.0);
          const pitch = Math.atan2(b1.y - by0, 4.0);
          seg.mesh.position.set(bx0, by0, sz);
          seg.mesh.rotation.set(pitch, yaw, 0);
        }
        const bRiv = w.sampleWorldOffset(w.bridgeZ, w._bendScratch);
        if (w.canyonRiver) {
          w.canyonRiver.position.set(bRiv.x, bRiv.y - 15.0, w.bridgeZ);
        }
        if (w.bridgeZ > 155) {
          w.bridgeActive = false;
          w.bridgeGroup.visible = false;
          u.uBridgeZ.value = -999.0;
        }
      } else {
        u.uBridgeZ.value = -999.0;
      }
    }

    // 5. Sky Life: GPU Flapping Bird Flocks (Day & Sunset) + Night Airliner + Shooting Stars
    if (w.birdsMesh) {
      const showBirds = (daylight + sunset) > 0.22;
      w.birdsMesh.visible = showBirds;
      if (showBirds) {
        for (let fIdx = 0; fIdx < 2; fIdx++) {
          const fl = w.flocks[fIdx];
          fl.x += fl.speedX * dt;
          fl.z += fl.speedZ * dt;
          if (fl.x > 180 || fl.x < -180) {
            fl.x = fl.speedX > 0 ? -180 : 180;
            fl.z = -180 - Math.random() * 120;
            fl.y = 64 + Math.random() * 28;
          }
          const dirYaw = fl.speedX > 0 ? Math.PI * 0.45 : -Math.PI * 0.45;
          for (let b = 0; b < 9; b++) {
            const inst = fIdx * 9 + b;
            const row = Math.ceil(b / 2);
            const side = b % 2 === 0 ? 1 : -1;
            const signX = fl.speedX > 0 ? -1 : 1;
            this._dummy.position.set(
              fl.x + signX * row * 3.8,
              fl.y + Math.sin(this.time * 4.5 + b) * 0.4,
              fl.z + side * row * 2.9
            );
            this._dummy.rotation.set(0, dirYaw, 0);
            this._dummy.scale.setScalar(1.0);
            this._dummy.updateMatrix();
            w.birdsMesh.setMatrixAt(inst, this._dummy.matrix);
          }
        }
        w.birdsMesh.instanceMatrix.needsUpdate = true;
      }
    }

    if (w.planeGroup) {
      const showPlane = (night + sunset * 0.5) > 0.20;
      w.planeGroup.visible = showPlane;
      if (showPlane) {
        w.planeState.x += w.planeState.speedX * dt;
        if (w.planeState.x > 220) {
          w.planeState.x = -220;
          w.planeState.z = -240 - Math.random() * 90;
        }
        w.planeGroup.position.set(w.planeState.x, w.planeState.y, w.planeState.z);
        if (w.strobeMat) {
          const flash = Math.sin(this.time * 7.5) > 0.78 ? 1 : 0;
          w.strobeMat.color.setHex(flash ? 0xffffff : 0x334155);
        }
        if (w.contrailMat) {
          w.contrailMat.opacity = 0.14 + night * 0.12 + sunset * 0.10;
        }
      }
    }

    if (w.meteorMesh && w.meteorState) {
      const ms = w.meteorState;
      if (night > 0.25) {
        if (!ms.active) {
          ms.cooldown -= dt;
          if (ms.cooldown <= 0) {
            ms.active = true;
            ms.progress = 0;
            ms.cooldown = 12.0 + Math.random() * 14.0;
            ms.startX = (Math.random() - 0.5) * 190;
            ms.startY = 120 + Math.random() * 35;
            ms.startZ = -290 - Math.random() * 60;
            w.meteorMesh.visible = true;
          }
        } else {
          ms.progress += dt * 0.90;
          w.meteorMesh.position.set(ms.startX - ms.progress * 115, ms.startY - ms.progress * 55, ms.startZ);
          w.meteorMat.opacity = Math.sin(Math.min(1, ms.progress) * Math.PI) * 0.95;
          if (ms.progress >= 1.0) {
            ms.active = false;
            w.meteorMesh.visible = false;
          }
        }
      } else if (ms.active) {
        ms.active = false;
        w.meteorMesh.visible = false;
      }
    }

    // 6. Imposing Articulated Titan Walking Parallel on the Side (gradual fog entry, locked biome per walk, zero pops)
    if (w.titanGroup) {
      if (!w.titanActive) {
        w.titanCooldown -= dt;
        if (w.titanSplashL) w.titanSplashL.visible = false;
        if (w.titanSplashR) w.titanSplashR.visible = false;
        if (w.uTitanFade) w.uTitanFade.value = 0.0;
        if (w.titanGlowMat) w.titanGlowMat.opacity = 0.0;
        if (w.titanCooldown <= 0 || (audio.rawBass > 0.92 && w.titanCooldown < 12.0)) {
          w.titanActive = true;
          w.titanCooldown = 50.0 + Math.random() * 30.0;
          w.titanLockedBiome = bIdx;
          w.titanSide = (bIdx === 0) ? 1 : (Math.random() < 0.5 ? -1 : 1);
          if (bIdx === 0) {
            w.titanCurrentX = 86;
            w.titanCurrentScale = 1.08;
            w.titanCurrentGroundY = -2.45;
          } else if (bIdx === 1) {
            w.titanCurrentX = 62;
            w.titanCurrentScale = 0.96;
            w.titanCurrentGroundY = -0.35;
          } else if (bIdx === 2) {
            w.titanCurrentX = 146;
            w.titanCurrentScale = 1.48;
            w.titanCurrentGroundY = -0.50;
          } else {
            w.titanCurrentX = 82;
            w.titanCurrentScale = 0.98;
            w.titanCurrentGroundY = -0.35;
          }
          w.titanZ = -310;
          w.titanWalkPhase = 0;
          w.lastWalkStepL = 0;
          w.lastWalkStepR = 0;
          w.titanGroup.visible = true;
        }
      } else {
        w.titanWalkPhase += dt * (1.22 + audio.bass * 0.20);
        w.titanZ += dt * (15.0 + P.speed * 6.0);

        const bend = w.sampleWorldOffset(w.titanZ, w._bendScratch);
        const phaseL = w.titanWalkPhase;
        const phaseR = w.titanWalkPhase + Math.PI;
        const lockIdx = w.titanLockedBiome;

        const fadeIn = smoothstep(-310.0, -250.0, w.titanZ);
        const fadeOut = 1.0 - smoothstep(14.0, 36.0, w.titanZ);
        const titanAlpha = Math.max(0.0, Math.min(1.0, fadeIn * fadeOut));
        if (w.uTitanFade) w.uTitanFade.value = titanAlpha;

        // Biomechanical heavy hip motion: lifts smoothly at mid-stance (2x freq), shifts weight toward planted leg
        const hipBounce = -Math.cos(w.titanWalkPhase * 2.0) * 1.15;
        const weightShiftX = Math.sin(w.titanWalkPhase) * 1.35;
        w.titanHip.position.y = 42.4 + hipBounce;
        w.titanHip.position.x = weightShiftX;
        w.titanHip.rotation.z = -Math.sin(w.titanWalkPhase) * 0.042;

        const worldTitanX = bend.x + w.titanSide * w.titanCurrentX;
        w.titanGroup.scale.setScalar(w.titanCurrentScale);
        w.titanGroup.position.set(worldTitanX, bend.y + w.titanCurrentGroundY, w.titanZ);
        w.titanGroup.rotation.y = w.titanSide > 0 ? -0.14 : 0.14;

        // Articulated thigh + delayed knee + ankle roll compensation
        const swingL = Math.sin(phaseL);
        const swingR = Math.sin(phaseR);
        const thighL = swingL * 0.40;
        const thighR = swingR * 0.40;
        const kneeL = -Math.max(0.06, Math.sin(phaseL - 0.35) * 0.58 + 0.12);
        const kneeR = -Math.max(0.06, Math.sin(phaseR - 0.35) * 0.58 + 0.12);

        w.legL.thighPivot.rotation.x = thighL;
        w.legL.kneePivot.rotation.x = kneeL;
        w.legL.footPivot.rotation.x = -(thighL + kneeL) * 0.72 + Math.max(0, -Math.cos(phaseL)) * 0.18;

        w.legR.thighPivot.rotation.x = thighR;
        w.legR.kneePivot.rotation.x = kneeR;
        w.legR.footPivot.rotation.x = -(thighR + kneeR) * 0.72 + Math.max(0, -Math.cos(phaseR)) * 0.18;

        w.armLPivot.rotation.x = swingR * 0.34;
        w.elbowLPivot.rotation.x = 0.28 + Math.max(0, Math.sin(phaseR - 0.3)) * 0.28;
        w.armRPivot.rotation.x = swingL * 0.34;
        w.elbowRPivot.rotation.x = 0.28 + Math.max(0, Math.sin(phaseL - 0.3)) * 0.28;

        w.titanTorso.rotation.x = 0.08 + Math.cos(w.titanWalkPhase * 2.0) * 0.032;
        w.titanTorso.rotation.y = -Math.sin(w.titanWalkPhase) * 0.12;
        w.titanTorso.rotation.z = Math.sin(w.titanWalkPhase) * 0.036;
        w.titanHead.rotation.y = Math.sin(this.time * 0.5) * 0.14 - (w.titanSide * 0.18) + Math.sin(w.titanWalkPhase) * 0.06;

        // Ocean footstep foam rings in Costa Tropical
        if (lockIdx === 0 && w.titanSplashL && w.titanSplashR) {
          const stepTrigL = Math.cos(phaseL);
          const stepTrigR = Math.cos(phaseR);
          if (w.lastWalkStepL <= 0 && stepTrigL > 0) {
            w.titanSplashProgressL = 0;
            w.titanSplashL.position.set(worldTitanX - 7.5 * w.titanCurrentScale, bend.y - 1.36, w.titanZ + 6.0);
          }
          if (w.lastWalkStepR <= 0 && stepTrigR > 0) {
            w.titanSplashProgressR = 0;
            w.titanSplashR.position.set(worldTitanX + 7.5 * w.titanCurrentScale, bend.y - 1.36, w.titanZ + 6.0);
          }
          w.lastWalkStepL = stepTrigL;
          w.lastWalkStepR = stepTrigR;

          if (w.titanSplashProgressL < 1.0) {
            w.titanSplashProgressL = Math.min(1.0, w.titanSplashProgressL + dt * 0.85);
            w.titanSplashL.visible = true;
            w.titanSplashL.scale.setScalar(0.95 + w.titanSplashProgressL * 2.1);
            w.titanSplashL.material.opacity = (1.0 - w.titanSplashProgressL) * 0.56 * titanAlpha;
          } else {
            w.titanSplashL.visible = false;
          }
          if (w.titanSplashProgressR < 1.0) {
            w.titanSplashProgressR = Math.min(1.0, w.titanSplashProgressR + dt * 0.85);
            w.titanSplashR.visible = true;
            w.titanSplashR.scale.setScalar(0.95 + w.titanSplashProgressR * 2.1);
            w.titanSplashR.material.opacity = (1.0 - w.titanSplashProgressR) * 0.56 * titanAlpha;
          } else {
            w.titanSplashR.visible = false;
          }
        } else {
          if (w.titanSplashL) w.titanSplashL.visible = false;
          if (w.titanSplashR) w.titanSplashR.visible = false;
        }

        const bassPulse = 1.0 + audio.bass * 0.52 + audio.beatPulse * 0.30;
        if (w.titanCore) w.titanCore.scale.setScalar(bassPulse);
        if (w.titanGlowMat) {
          this._colorA.copy(u.uPalAccent.value);
          if (u.uPaletteIdx.value < 0.35) {
            this._colorA.setHex(lockIdx === 1 ? 0xff4500 : (lockIdx === 2 ? 0xf43f5e : 0x00f0ff));
          }
          w.titanGlowMat.color.copy(this._colorA);
          w.titanGlowMat.opacity = titanAlpha;
        }

        if (w.titanZ > 38) {
          w.titanActive = false;
          w.titanGroup.visible = false;
          if (w.titanSplashL) w.titanSplashL.visible = false;
          if (w.titanSplashR) w.titanSplashR.visible = false;
        }
      }
    }

    const bridgeMargin = (w.bridgeHalfLen || 68.8) + 48.0;

    // 7. Biome Scenery Animations Synced to Road Curve & Slope
    if (bIdx === 0) {
      if (w.sailboats) {
        for (let sb = 0; sb < w.sailboats.length; sb++) {
          const boat = w.sailboats[sb];
          const bOff = w.sampleWorldOffset(boat.baseZ, w._bendScratch);
          boat.mesh.position.set(
            bOff.x + boat.baseX,
            bOff.y - 1.25 + Math.sin(this.time * 2.1 + sb * 1.3) * 0.25,
            boat.baseZ
          );
          boat.mesh.rotation.z = Math.sin(this.time * 1.8 + sb) * 0.08;
        }
      }
      if (w.horizonShip) {
        w.horizonShip.position.z += dt * 3.8;
        if (w.horizonShip.position.z > -40) w.horizonShip.position.z = -300;
        const bShip = w.sampleWorldOffset(w.horizonShip.position.z, w._bendScratch);
        w.horizonShip.position.x = bShip.x + 195;
        w.horizonShip.position.y = bShip.y - 1.30;
      }
      if (w.lighthouse) {
        const bLh = w.sampleWorldOffset(-185, w._bendScratch);
        w.lighthouse.position.set(bLh.x + 33, bLh.y - 0.35, -185);
      }
      if (w.lhBeamPivot) {
        w.lhBeamPivot.rotation.y = this.time * 0.9;
      }
    } else if (bIdx === 1) {
      if (w.volcanoPeaks) {
        for (let vp = 0; vp < w.volcanoPeaks.length; vp++) {
          const pk = w.volcanoPeaks[vp];
          const bPk = w.sampleWorldOffset(pk.baseZ, w._bendScratch);
          pk.mesh.position.set(bPk.x + pk.baseX, bPk.y - 1.5, pk.baseZ);
        }
      }
      if (w.lavaParticles) {
        const pos = w.lavaParticles.geometry.attributes.position.array;
        const vels = w.lavaVels;
        for (let lp = 0; lp < vels.length; lp++) {
          const i3 = lp * 3;
          const v = vels[lp];
          v.localX += v.vx * dt;
          v.localY += v.vy * dt * (0.85 + audio.bass * 0.6);
          v.localZ += v.vz * dt;
          v.vy -= 18.0 * dt;
          if (v.localY < 8.0) {
            v.localX = v.source.x + (Math.random() - 0.5) * 12.0;
            v.localY = v.source.y;
            v.localZ = v.source.z + (Math.random() - 0.5) * 12.0;
            v.vy = 16 + Math.random() * 24;
          }
          const bLava = w.sampleWorldOffset(v.localZ, w._bendScratch);
          pos[i3] = bLava.x + v.localX;
          pos[i3 + 1] = bLava.y + v.localY;
          pos[i3 + 2] = v.localZ;
        }
        w.lavaParticles.geometry.attributes.position.needsUpdate = true;
      }
    } else if (bIdx === 2) {
      if (w.cityTowers) {
        for (let tw = 0; tw < w.cityTowers.length; tw++) {
          const t = w.cityTowers[tw];
          const bTwr = w.sampleWorldOffset(t.baseZ, w._bendScratch);
          t.mesh.position.set(bTwr.x + t.baseX, bTwr.y - 0.5, t.baseZ);
          t.mesh.visible = !(w.bridgeActive && Math.abs(t.baseZ - w.bridgeZ) < (bridgeMargin - 4.0));
        }
      }
      if (w.cityForeground) {
        for (let fg = 0; fg < w.cityForeground.length; fg++) {
          const blk = w.cityForeground[fg];
          blk.z += driveSpeed * dt;
          if (blk.z > 28.0) blk.z -= 306.0;
          const onBridge = w.bridgeActive && Math.abs(blk.z - w.bridgeZ) < bridgeMargin;
          const nearStop = w.stopActive && blk.side === w.stopSide && Math.abs(blk.z - w.stopZ) < 42.0;
          blk.mesh.visible = !onBridge && !nearStop;
          if (blk.mesh.visible) {
            const bFg = w.sampleWorldOffset(blk.z, w._bendScratch);
            blk.mesh.position.set(bFg.x + blk.side * blk.offsetX, bFg.y - 0.35, blk.z);
          }
        }
      }
    } else if (bIdx === 3 && w.desertPyramids) {
      for (let p = 0; p < w.desertPyramids.length; p++) {
        const pyr = w.desertPyramids[p];
        const bPyr = w.sampleWorldOffset(pyr.baseZ, w._bendScratch);
        pyr.mesh.position.set(bPyr.x + pyr.baseX, bPyr.y - 0.35, pyr.baseZ);
      }
    }

    // 8. Spaced Biome-Matched Roadside Objects Stream (~1.9x spacing + strict bridgeMargin & stop exclusion)
    w.roadSpawnDist = (w.roadSpawnDist || 0) + driveSpeed * dt;
    if (w.roadSpawnDist >= (w.nextRoadSpawnDist || 36.0)) {
      w.roadSpawnDist = 0;
      w.nextRoadSpawnDist = 34.0 + Math.random() * 10.0;
      this._activateRoadSlot(w, -238);
    }
    if (w.roadObjects) {
      for (let i = 0; i < w.roadObjects.length; i++) {
        const obj = w.roadObjects[i];
        if (!obj.active) continue;
        obj.z += driveSpeed * dt;
        if (obj.biomeMatch !== bIdx || obj.z > 28) {
          obj.active = false;
          obj.mesh.visible = false;
          continue;
        }
        const onBridge = w.bridgeActive && Math.abs(obj.z - w.bridgeZ) < bridgeMargin;
        const nearStop = w.stopActive && obj.side === w.stopSide && Math.abs(obj.z - w.stopZ) < 42.0;
        obj.mesh.visible = !onBridge && !nearStop;
        if (obj.mesh.visible) {
          const bObj = w.sampleWorldOffset(obj.z, w._bendScratch);
          obj.mesh.position.set(bObj.x + obj.side * obj.offsetDist, bObj.y - 0.30, obj.z);
        }
      }
    }

    // 9. Zero-Overlap Highway Traffic (left oncoming -4.8, right passing +6.5, strict minGapZ >= 45m), Stops, Balloons, Turbines, Route Sign
    const beamNightFactor = 0.08 + night * 0.24 + sunset * 0.14;
    if (w.trafficCars) {
      // Advance oncoming lane (-4.8, indices 0..2) with minGapZ >= 48m enforcement
      for (let c = 0; c < w.trafficCars.length; c++) {
        const car = w.trafficCars[c];
        if (car.isOncoming) {
          const dz = (driveSpeed * 1.42 + car.relSpeed) * dt;
          let nextZ = car.z + dz;
          for (let k = 0; k < w.trafficCars.length; k++) {
            if (k === c || !w.trafficCars[k].isOncoming) continue;
            const other = w.trafficCars[k];
            if (other.z > nextZ && (other.z - nextZ) < 48.0) {
              nextZ = Math.min(nextZ, other.z - 48.0);
            }
          }
          car.z = nextZ;
          if (car.z > 26.0) {
            let minZ = -265.0;
            for (let k = 0; k < w.trafficCars.length; k++) {
              if (k !== c && w.trafficCars[k].isOncoming) minZ = Math.min(minZ, w.trafficCars[k].z);
            }
            car.z = Math.min(-280.0, minZ - 75.0 - Math.random() * 25.0);
          }
        } else {
          // Outer-right same-direction lane (+6.5, indices 3..4) with hard minGapZ >= 45m (no passing-through)
          let nextZ = car.z + car.relSpeed * dt;
          for (let k = 0; k < w.trafficCars.length; k++) {
            if (k === c || w.trafficCars[k].isOncoming) continue;
            const other = w.trafficCars[k];
            if (car.relSpeed > 0 && other.z > nextZ && (other.z - nextZ) < 45.0) {
              nextZ = Math.min(nextZ, other.z - 45.0);
            } else if (car.relSpeed < 0 && other.z < nextZ && (nextZ - other.z) < 45.0) {
              nextZ = Math.max(nextZ, other.z + 45.0);
            }
          }
          car.z = nextZ;
          if (car.z > 24.0) {
            let minZ = -260.0;
            for (let k = 0; k < w.trafficCars.length; k++) {
              if (k !== c && !w.trafficCars[k].isOncoming) minZ = Math.min(minZ, w.trafficCars[k].z);
            }
            car.z = Math.min(-275.0, minZ - 90.0);
          } else if (car.z < -315.0) {
            let maxZ = -40.0;
            for (let k = 0; k < w.trafficCars.length; k++) {
              if (k !== c && !w.trafficCars[k].isOncoming) maxZ = Math.max(maxZ, w.trafficCars[k].z);
            }
            car.z = Math.max(18.0, maxZ + 95.0);
          }
        }

        const b0 = w.sampleWorldOffset(car.z, w._bendScratch);
        const bx0 = b0.x;
        const by0 = b0.y;
        const b1 = w.sampleWorldOffset(car.z - 6.0, w._bendScratch);
        const yaw = Math.atan2(bx0 - b1.x, 6.0);
        const pitch = Math.atan2(b1.y - by0, 6.0);
        car.group.visible = (car.z > -300 && car.z < 24);
        car.group.position.set(bx0 + car.laneX, by0 + 0.02, car.z);
        car.group.rotation.set(car.isOncoming ? -pitch : pitch, car.isOncoming ? yaw + Math.PI : yaw, 0);
        if (car.beamMat) car.beamMat.opacity = beamNightFactor;
      }
    }

    // Sporadic Roadside Stops (Scenic Overlook / Prominent Retro Neon MOTEL)
    if (w.roadStops && w.roadStops.length) {
      if (!w.stopActive) {
        w.stopCooldown -= dt;
        if (w.stopCooldown <= 0) {
          w.stopActive = true;
          w.hasShownFirstStop = true;
          w.stopZ = -255.0;
          w.stopCooldown = 65.0 + Math.random() * 30.0;
          w.stopIndex = (bIdx === 2 || bIdx === 3) ? 1 : (bIdx === 1 ? (Math.random() < 0.5 ? 1 : 0) : 0);
          w.stopSide = (bIdx === 0) ? -1 : (Math.random() < 0.5 ? -1 : 1);
          w.roadStops.forEach((st, idx) => { st.group.visible = (idx === w.stopIndex); });
        }
      } else {
        w.stopZ += driveSpeed * dt;
        const stopObj = w.roadStops[w.stopIndex];
        const onBridge = w.bridgeActive && Math.abs(w.stopZ - w.bridgeZ) < bridgeMargin;
        stopObj.group.visible = !onBridge;
        if (!onBridge) {
          const b0 = w.sampleWorldOffset(w.stopZ, w._bendScratch);
          const bx0 = b0.x;
          const by0 = b0.y;
          const b1 = w.sampleWorldOffset(w.stopZ - 8.0, w._bendScratch);
          const yaw = Math.atan2(bx0 - b1.x, 8.0);
          stopObj.group.position.set(bx0 + w.stopSide * 20.5, by0 - 0.32, w.stopZ);
          stopObj.group.rotation.set(0, yaw + (w.stopSide > 0 ? 0 : Math.PI), 0);
        }
        if (w.stopZ > 32.0) {
          w.stopActive = false;
          stopObj.group.visible = false;
        }
      }
    }

    // Hot Air Balloons (Day & Sunset in Costa Tropical & Desierto Rojo)
    if (w.balloons) {
      const showBalloons = (bIdx === 0 || bIdx === 3) && (daylight + sunset * 0.85) > 0.25;
      for (let bl = 0; bl < w.balloons.length; bl++) {
        const bObj = w.balloons[bl];
        bObj.group.visible = showBalloons;
        if (showBalloons) {
          const zDrift = ((bObj.baseZ + w.scrollZ * 0.08 + 310) % 240) - 310;
          const bendB = w.sampleWorldOffset(zDrift, w._bendScratch);
          const bob = Math.sin(this.time * 0.65 + bObj.phase) * 3.8;
          bObj.group.position.set(
            bendB.x + bObj.baseX + Math.sin(this.time * 0.28 + bObj.phase) * 8.0,
            bendB.y + bObj.baseY + bob,
            zDrift
          );
          const burnerFlicker = 0.75 + 0.45 * Math.sin(this.time * 6.5 + bObj.phase);
          bObj.burner.scale.setScalar(burnerFlicker);
        }
      }
    }

    // 4 Giant Wind Turbines (anchored solidly on Costa left & Desierto foothills)
    if (w.windTurbines) {
      const showTurbines = (bIdx === 0 || bIdx === 3);
      if (w.turbBeaconMat) {
        const redBlink = (night > 0.22 || sunset > 0.3) && (Math.sin(this.time * 3.2) > 0.45);
        w.turbBeaconMat.color.setHex(redBlink ? 0xff1e42 : 0x450a0a);
      }
      for (let wt = 0; wt < w.windTurbines.length; wt++) {
        const turb = w.windTurbines[wt];
        turb.group.visible = showTurbines;
        if (showTurbines) {
          const lay = turb.layout;
          const xPos = bIdx === 0 ? lay.sideCosta : lay.sideDesert;
          const bOff = w.sampleWorldOffset(lay.z, w._bendScratch);
          turb.group.position.set(bOff.x + xPos, bOff.y - 0.15, lay.z);
          turb.rotorPivot.rotation.z += dt * (0.88 + audio.mid * 0.25);
        }
      }
    }

    // 1 Isolated Cantilever Side Highway Route Sign (very sparse, never tunnel arches, respects bridgeMargin)
    if (w.routeSignGroup) {
      if (!w.routeSignActive) {
        w.routeSignCooldown -= dt;
        if (w.routeSignCooldown <= 0) {
          w.routeSignActive = true;
          w.routeSignZ = -245.0;
          w.routeSignSide = (bIdx === 0) ? -1 : (Math.random() < 0.5 ? 1 : -1);
          w.routeSignCooldown = 14.0 + Math.random() * 8.0;
          w.routeSignGroup.visible = true;
        }
      } else {
        w.routeSignZ += driveSpeed * dt;
        const onBridge = w.bridgeActive && Math.abs(w.routeSignZ - w.bridgeZ) < bridgeMargin;
        const nearStop = w.stopActive && w.routeSignSide === w.stopSide && Math.abs(w.routeSignZ - w.stopZ) < 36.0;
        w.routeSignGroup.visible = !onBridge && !nearStop;
        if (w.routeSignGroup.visible) {
          const b0 = w.sampleWorldOffset(w.routeSignZ, w._bendScratch);
          const bx0 = b0.x;
          const by0 = b0.y;
          const b1 = w.sampleWorldOffset(w.routeSignZ - 6.0, w._bendScratch);
          const yaw = Math.atan2(bx0 - b1.x, 6.0);
          w.routeSignGroup.position.set(bx0 + w.routeSignSide * 11.4, by0 - 0.15, w.routeSignZ);
          w.routeSignGroup.rotation.set(0, yaw + (w.routeSignSide > 0 ? 0 : Math.PI), 0);
        }
        if (w.routeSignZ > 24.0) {
          w.routeSignActive = false;
          w.routeSignGroup.visible = false;
        }
      }
    }
  }

  // ============================================================================
  // WORLD 2: BIO-TERRA 3D (15 Sculpted Floating Islands + Crystal Roots + Fractal Lotus)
  // ============================================================================
  _createSculptedIslandVariant(seed) {
    // Organic tapered rock underside (non-uniformly sculpted with deterministic multi-frequency ridges)
    const rockGeo = new THREE.ConeGeometry(8.8, 12.5, 16, 5, false);
    rockGeo.rotateX(Math.PI);
    const rPos = rockGeo.attributes.position;
    for (let i = 0; i < rPos.count; i++) {
      let x = rPos.getX(i);
      let y = rPos.getY(i);
      let z = rPos.getZ(i);
      const ang = Math.atan2(z, x);
      const rad = Math.hypot(x, z);
      const hFrac = Math.max(0, Math.min(1, (y + 6.25) / 12.5));
      const warp = 1.0 +
        0.22 * Math.sin(ang * 3.0 + seed * 1.7 + hFrac * 2.5) +
        0.14 * Math.cos(ang * 5.0 - seed * 2.3 + y * 0.45);
      x *= warp;
      z *= warp;
      if (rad > 0.2) {
        y += Math.sin(ang * 4.0 + seed) * 0.65 * (1.0 - hFrac);
      }
      rPos.setXYZ(i, x, y - 6.1, z);
    }
    rockGeo.computeVertexNormals();

    // Irregular undulating mossy turf cap matching the sculpted rim
    const turfGeo = new THREE.CylinderGeometry(9.1, 8.6, 1.5, 16, 2);
    const tPos = turfGeo.attributes.position;
    for (let i = 0; i < tPos.count; i++) {
      let x = tPos.getX(i);
      let y = tPos.getY(i);
      let z = tPos.getZ(i);
      const ang = Math.atan2(z, x);
      const rad = Math.hypot(x, z);
      const warp = 1.0 +
        0.21 * Math.sin(ang * 3.0 + seed * 1.7 + 2.5) +
        0.13 * Math.cos(ang * 5.0 - seed * 2.3);
      x *= warp;
      z *= warp;
      if (y > 0.1) {
        y += (1.0 - Math.min(1.0, rad / 9.2)) * 1.15 + Math.sin(x * 0.45 + seed) * Math.cos(z * 0.45 - seed) * 0.35;
      }
      tPos.setXYZ(i, x, y + 0.65, z);
    }
    turfGeo.computeVertexNormals();
    return { rockGeo, turfGeo };
  }

  _buildMyceliumWorld() {
    const scene = new THREE.Scene();
    const baseFogDensity = 0.0036;
    scene.fog = new THREE.FogExp2(VORTEX_3D_PALETTES[0].bg, baseFogDensity);
    const u = this.sharedUniforms;

    const skyDome = this._createSkyDome(2.0);
    scene.add(skyDome);

    // Atmospheric planetary lighting
    const hemi = new THREE.HemisphereLight(0xa7f3d0, 0x052e24, 1.3);
    scene.add(hemi);
    const sunLight = new THREE.DirectionalLight(0x6ee7b7, 1.25);
    sunLight.position.set(38, 65, 42);
    scene.add(sunLight);
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.72);
    rimLight.position.set(-42, -18, -32);
    scene.add(rimLight);

    // Custom HD Shaders for Floating Island Rock & Bioluminescent Turf
    const rockMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: u.uTime, uBeat: u.uBeat, uBio: u.uBio, uBiome: u.uBiome, uPaletteIdx: u.uPaletteIdx,
        uFogColor: u.uFogColor, uPalPrimary: u.uPalPrimary, uPalSecondary: u.uPalSecondary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying float vLocalY;
        void main() {
          vLocalY = position.y;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uBeat;
        uniform float uBio;
        uniform float uPaletteIdx;
        uniform vec3 uFogColor;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying float vLocalY;
        ${VORTEX_GLSL_COMMON}
        void main() {
          vec3 nrm = normalize(vWorldNormal);
          vec3 vdir = normalize(cameraPosition - vWorldPos);
          float fres = pow(max(0.0001, 1.0 - abs(dot(nrm, vdir))), 2.2);
          float diff = clamp(dot(nrm, normalize(vec3(0.45, 0.7, 0.45))), 0.0, 1.0);
          float strata = 0.5 + 0.5 * sin(vLocalY * 2.1);

          vec3 bioRock = mix(vec3(0.06, 0.11, 0.12), vec3(0.14, 0.24, 0.22), strata * 0.5 + diff * 0.5);
          vec3 palRock = mix(uFogColor * 1.15, uPalSecondary * 0.35, diff * 0.65 + strata * 0.25);
          vec3 col = mix(bioRock, palRock, uPaletteIdx);
          col += mix(uPalPrimary, uPalAccent, 0.45) * fres * (0.35 + uBeat * 0.35 + uBio * 0.55);

          float dist = length(cameraPosition - vWorldPos);
          col = vFogBlend(col, uFogColor, dist, 0.0038);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });

    const turfMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: u.uTime, uBeat: u.uBeat, uBio: u.uBio, uBiome: u.uBiome, uPaletteIdx: u.uPaletteIdx,
        uFogColor: u.uFogColor, uPalPrimary: u.uPalPrimary, uPalSecondary: u.uPalSecondary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying vec2 vLocalXZ;
        void main() {
          vLocalXZ = position.xz;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBeat;
        uniform float uBio;
        uniform float uBiome;
        uniform float uPaletteIdx;
        uniform vec3 uFogColor;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying vec2 vLocalXZ;
        ${VORTEX_GLSL_COMMON}
        void main() {
          vec3 nrm = normalize(vWorldNormal);
          vec3 vdir = normalize(cameraPosition - vWorldPos);
          float fres = pow(max(0.0001, 1.0 - abs(dot(nrm, vdir))), 2.0);
          float diff = clamp(dot(nrm, normalize(vec3(0.4, 0.9, 0.3))), 0.0, 1.0);

          float veinNoise = abs(vNoise2D(vLocalXZ * 0.32) * 2.0 - 1.0);
          float veins = 1.0 - smoothstep(0.0, 0.14, veinNoise);
          float pulseWave = 0.5 + 0.5 * sin(length(vLocalXZ) * 0.7 - uTime * 3.2);

          vec3 b0 = vec3(0.04, 0.52, 0.36);
          vec3 b1 = vec3(0.08, 0.45, 0.58);
          vec3 b2 = vec3(0.16, 0.58, 0.48);
          vec3 bioTurf = mix(mix(b0, b1, clamp(uBiome, 0.0, 1.0)), b2, clamp(uBiome - 1.0, 0.0, 1.0));
          vec3 palTurf = mix(uPalSecondary * 0.55, uPalPrimary * 0.75, diff);
          vec3 base = mix(bioTurf, palTurf, uPaletteIdx) * (0.45 + diff * 0.55);

          vec3 veinGlow = mix(uPalPrimary, uPalAccent, pulseWave) * veins * (0.45 + uBeat * 0.75 + uBio * 1.15);
          vec3 col = base + veinGlow + uPalAccent * fres * (0.28 + uBeat * 0.28);

          float dist = length(cameraPosition - vWorldPos);
          col = vFogBlend(col, uFogColor, dist, 0.0038);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });

    const crystalMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: u.uTime, uBeat: u.uBeat, uBio: u.uBio,
        uPalPrimary: u.uPalPrimary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBeat;
        uniform float uBio;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalAccent;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          float fres = pow(max(0.0001, 1.0 - abs(dot(normalize(vWorldNormal), normalize(vViewDir)))), 1.6);
          float pulse = 0.6 + 0.4 * sin(uTime * 2.5);
          vec3 col = mix(uPalPrimary, uPalAccent, fres) * (0.65 + uBeat * 0.65 + uBio * 0.85) * pulse;
          float a = clamp(0.35 + fres * 0.65, 0.0, 1.0);
          gl_FragColor = vec4(col * a, a);
        }
      `
    });

    const flowerPetalMat = new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 0.65,
      roughness: 0.32,
      metalness: 0.25
    });
    const flowerCoreMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });

    const islandVariants = [
      this._createSculptedIslandVariant(1.1),
      this._createSculptedIslandVariant(3.7),
      this._createSculptedIslandVariant(6.4)
    ];

    // 1. 15 Floating Islands arranged in multi-layered 3D archipelago (central sanctuary + 2 altitude rings)
    const islandGroup = new THREE.Group();
    const islands = [];
    const petals = [];
    const waterfallEmitters = [];

    const islandSpecs = [
      // Central Sanctuary Island
      { x: 0, y: -2, z: 0, scale: 1.55, hasFlower: true, hasWaterfall: true },
      // Inner Ring (7 islands)
      ...Array.from({ length: 7 }, (_, k) => {
        const ang = (k / 7) * Math.PI * 2;
        const rad = 28 + (k % 2) * 11;
        return {
          x: Math.cos(ang) * rad,
          y: -9 + (k % 4) * 6.5 + Math.sin(k * 1.4) * 3.0,
          z: Math.sin(ang) * rad,
          scale: 0.85 + (k % 3) * 0.26,
          hasFlower: true,
          hasWaterfall: true
        };
      }),
      // Outer Panoramic Ring (7 distant high/low islands for depth)
      ...Array.from({ length: 7 }, (_, k) => {
        const ang = (k / 7) * Math.PI * 2 + 0.45;
        const rad = 58 + (k % 3) * 14;
        return {
          x: Math.cos(ang) * rad,
          y: -14 + ((k + 2) % 5) * 8.5,
          z: Math.sin(ang) * rad,
          scale: 0.7 + (k % 4) * 0.35,
          hasFlower: k % 2 === 0,
          hasWaterfall: k < 2
        };
      })
    ];

    const petalGeo = new THREE.OctahedronGeometry(1.35, 0);
    petalGeo.scale(0.48, 1.75, 0.24);
    petalGeo.translate(0, 1.2, 0);

    for (let i = 0; i < islandSpecs.length; i++) {
      const spec = islandSpecs[i];
      const g = new THREE.Group();
      const variant = islandVariants[i % islandVariants.length];
      const scale = spec.scale;

      const rockMesh = new THREE.Mesh(variant.rockGeo, rockMat);
      rockMesh.scale.setScalar(scale);
      g.add(rockMesh);

      const turfMesh = new THREE.Mesh(variant.turfGeo, turfMat);
      turfMesh.scale.setScalar(scale);
      g.add(turfMesh);

      // Hanging crystal roots beneath each island
      for (let cr = 0; cr < 3; cr++) {
        const root = new THREE.Mesh(
          new THREE.ConeGeometry(0.62 * scale, (4.8 + cr * 1.4) * scale, 5),
          crystalMat
        );
        root.rotateX(Math.PI);
        root.position.set((cr - 1) * 2.3 * scale, (-9.2 - cr * 1.1) * scale, (cr % 2 ? 1.6 : -1.4) * scale);
        g.add(root);
      }

      // Fractal Lotus Flora on island surface
      if (spec.hasFlower) {
        const stalk = new THREE.Mesh(
          new THREE.CylinderGeometry(0.32 * scale, 0.52 * scale, 3.2 * scale, 6),
          turfMat
        );
        stalk.position.y = 2.0 * scale;
        g.add(stalk);

        const flowerCore = new THREE.Mesh(new THREE.DodecahedronGeometry(1.1 * scale, 0), flowerCoreMat);
        flowerCore.position.y = 4.0 * scale;
        g.add(flowerCore);

        for (let p = 0; p < 8; p++) {
          const pMesh = new THREE.Mesh(petalGeo, flowerPetalMat);
          pMesh.scale.setScalar(scale);
          const pPivot = new THREE.Group();
          pPivot.position.y = 4.0 * scale;
          pPivot.rotation.y = (p / 8) * Math.PI * 2;
          pPivot.add(pMesh);
          g.add(pPivot);
          petals.push({ pivot: pPivot, mesh: pMesh, baseScale: scale, baseAngle: 0.34 + (i % 3) * 0.08 });
        }
      }

      // Side luminous waterfall emitter point
      if (spec.hasWaterfall) {
        const wfAng = i * 1.25;
        waterfallEmitters.push({
          islandIdx: i,
          localX: Math.cos(wfAng) * 7.8 * scale,
          localY: 0.2 * scale,
          localZ: Math.sin(wfAng) * 7.8 * scale
        });
      }

      g.position.set(spec.x, spec.y, spec.z);
      islandGroup.add(g);
      islands.push({
        group: g,
        baseY: spec.y,
        phase: i * 1.08,
        scale
      });
    }
    scene.add(islandGroup);

    // 2. Cascading Luminous Waterfalls falling from island rims (900 particles)
    const wfCount = 900;
    const wfPos = new Float32Array(wfCount * 3);
    const wfVels = [];
    for (let i = 0; i < wfCount; i++) {
      const em = waterfallEmitters[i % waterfallEmitters.length];
      const isl = islands[em.islandIdx].group;
      const sx = isl.position.x + em.localX + (Math.random() - 0.5) * 2.8;
      const sy = isl.position.y + em.localY - Math.random() * 34;
      const sz = isl.position.z + em.localZ + (Math.random() - 0.5) * 2.8;
      wfPos[i * 3] = sx;
      wfPos[i * 3 + 1] = sy;
      wfPos[i * 3 + 2] = sz;
      wfVels.push({
        vx: (Math.random() - 0.5) * 1.4,
        vy: -(8.5 + Math.random() * 6.5),
        vz: (Math.random() - 0.5) * 1.4,
        em
      });
    }
    const wfGeo = new THREE.BufferGeometry();
    wfGeo.setAttribute('position', new THREE.BufferAttribute(wfPos, 3));
    const wfMat = new THREE.PointsMaterial({
      size: 1.55,
      map: this.glowTexture,
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.76,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const waterfallParticles = new THREE.Points(wfGeo, wfMat);
    waterfallParticles.frustumCulled = false;
    scene.add(waterfallParticles);

    // 3. Gentle Inter-Island Spores (850 GPU particles connecting space without clutter)
    const sporeCount = 850;
    const spPos = new Float32Array(sporeCount * 3);
    const spSeed = new Float32Array(sporeCount);
    for (let i = 0; i < sporeCount; i++) {
      spPos[i * 3] = (Math.random() - 0.5) * 165;
      spPos[i * 3 + 1] = -20 + Math.random() * 52;
      spPos[i * 3 + 2] = (Math.random() - 0.5) * 165;
      spSeed[i] = Math.random() * 80.0;
    }
    const sporeGeo = new THREE.BufferGeometry();
    sporeGeo.setAttribute('position', new THREE.BufferAttribute(spPos, 3));
    sporeGeo.setAttribute('aSeed', new THREE.BufferAttribute(spSeed, 1));
    const sporeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: u.uTime, uSpeed: u.uSpeed, uBeat: u.uBeat, uBio: u.uBio, uTreble: u.uTreble,
        uPalPrimary: u.uPalPrimary, uPalSecondary: u.uPalSecondary, uPalAccent: u.uPalAccent
      },
      vertexShader: `
        attribute float aSeed;
        uniform float uTime;
        uniform float uSpeed;
        uniform float uBeat;
        uniform float uBio;
        uniform float uTreble;
        varying float vGlow;
        void main() {
          vec3 p = position;
          float t = uTime * (0.45 + uSpeed * 0.7) + aSeed;
          p.x += sin(t * 0.7 + p.y * 0.1) * 3.5;
          p.y = -20.0 + mod(p.y + 20.0 + uTime * (0.9 + uBio * 2.8), 52.0);
          p.z += cos(t * 0.6 + p.x * 0.1) * 3.5;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vGlow = 0.5 + 0.5 * sin(t * 2.2);
          float sz = (2.1 + vGlow * 1.9 + uBeat * 1.8 + uBio * 2.2 + uTreble * 1.2) * (88.0 / max(12.0, -mv.z));
          gl_PointSize = clamp(sz, 1.4, 8.5);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying float vGlow;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r2 = dot(c, c);
          if (r2 > 0.25) discard;
          float g = exp(-r2 * 14.0) * (0.5 + vGlow * 0.48);
          vec3 col = mix(uPalSecondary, uPalAccent, vGlow);
          gl_FragColor = vec4(col * g, g);
        }
      `
    });
    const sporePoints = new THREE.Points(sporeGeo, sporeMat);
    sporePoints.frustumCulled = false;
    scene.add(sporePoints);

    // 4. 42 Bioluminescent Light Pollinators orbiting the islands (InstancedMesh)
    const creatureCount = 42;
    const creatureGeo = new THREE.SphereGeometry(0.42, 8, 8);
    const creatureMat = new THREE.MeshBasicMaterial({ color: 0xa7f3d0 });
    const creatureMesh = new THREE.InstancedMesh(creatureGeo, creatureMat, creatureCount);
    creatureMesh.frustumCulled = false;
    scene.add(creatureMesh);
    const creatures = [];
    for (let c = 0; c < creatureCount; c++) {
      creatures.push({
        islandIdx: c % Math.min(8, islands.length),
        orbitRadius: 7.5 + (c % 4) * 3.6,
        speed: 0.9 + Math.random() * 1.1,
        phase: c * 0.72,
        bobPhase: Math.random() * Math.PI * 2
      });
    }

    // 5. Stochastic Ethereal Light-Moths gliding between distant islands
    const wispCount = 8;
    const wispGeo = new THREE.OctahedronGeometry(1.1, 0);
    wispGeo.scale(1.8, 0.35, 0.85);
    const wispMat = new THREE.MeshBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const wispMesh = new THREE.InstancedMesh(wispGeo, wispMat, wispCount);
    wispMesh.frustumCulled = false;
    scene.add(wispMesh);

    return {
      scene,
      skyDome,
      baseFogDensity,
      islandGroup,
      islands,
      petals,
      flowerPetalMat,
      flowerCoreMat,
      waterfallParticles,
      wfPositions: wfPos,
      wfVels,
      wfMat,
      sporePoints,
      creatureMesh,
      creatureMat,
      creatures,
      wispMesh,
      wispMat,
      wispCount,
      bioWave: 0
    };
  }

  _updateMyceliumWorld(w, dt, audio, P) {
    this._updateWorldAtmosphere(w, audio, dt);
    if (w.bioWave > 0.001) {
      w.bioWave = Math.max(0, w.bioWave - dt * 0.85);
      this.sharedUniforms.uBio.value = Math.min(1.5, (this.bioValue || 0) + w.bioWave * 0.7);
    }

    const bioSignal = (this.bioValue || 0) + (w.bioWave || 0) * 0.7;
    const bloomScale = 1.0 + audio.bass * 0.72 + audio.beatPulse * 0.35 + bioSignal * 1.35;

    // Sync flora & particle accents with active palette
    if (w.flowerPetalMat) {
      w.flowerPetalMat.color.copy(this.sharedUniforms.uPalSecondary.value);
      w.flowerPetalMat.emissive.copy(this.sharedUniforms.uPalPrimary.value);
      w.flowerPetalMat.emissiveIntensity = 0.55 + audio.beatPulse * 0.55 + bioSignal * 0.85;
    }
    if (w.flowerCoreMat) w.flowerCoreMat.color.copy(this.sharedUniforms.uPalAccent.value);
    if (w.wfMat) w.wfMat.color.copy(this.sharedUniforms.uPalAccent.value);
    if (w.creatureMat) w.creatureMat.color.copy(this.sharedUniforms.uPalAccent.value);
    if (w.wispMat) w.wispMat.color.copy(this.sharedUniforms.uPalPrimary.value);

    // 1. Gently float all 15 Sculpted Islands
    for (let i = 0; i < w.islands.length; i++) {
      const isl = w.islands[i];
      isl.group.position.y = isl.baseY + Math.sin(this.time * 1.15 + isl.phase) * 1.75;
      isl.group.rotation.y = Math.sin(this.time * 0.25 + isl.phase) * 0.08;
    }

    // 2. Bloom Fractal Lotus Petals with Beat & Bio-Input
    const morphAng = (P.mirrorAngle || 0) * 0.45;
    for (let p = 0; p < w.petals.length; p++) {
      const pt = w.petals[p];
      pt.pivot.rotation.x = pt.baseAngle + bloomScale * 0.42 + morphAng;
      const sx = pt.baseScale * (1.0 + audio.treble * 0.35);
      const sy = pt.baseScale * bloomScale;
      const sz = pt.baseScale * (1.0 + audio.mid * 0.25);
      pt.mesh.scale.set(sx, sy, sz);
    }

    // 3. Cascading Luminous Waterfalls
    const pos = w.wfPositions;
    const vels = w.wfVels;
    for (let i = 0; i < vels.length; i++) {
      const i3 = i * 3;
      const v = vels[i];
      const isl = w.islands[v.em.islandIdx].group;
      const emY = isl.position.y + v.em.localY;
      pos[i3] += v.vx * dt;
      pos[i3 + 1] += v.vy * dt * (1.0 + audio.bass * 0.35);
      pos[i3 + 2] += v.vz * dt;
      if (pos[i3 + 1] < emY - 36) {
        pos[i3] = isl.position.x + v.em.localX + (Math.random() - 0.5) * 2.6;
        pos[i3 + 1] = emY;
        pos[i3 + 2] = isl.position.z + v.em.localZ + (Math.random() - 0.5) * 2.6;
      }
    }
    w.waterfallParticles.geometry.attributes.position.needsUpdate = true;

    // 4. Orbiting Pollinators
    const creatureSpeedMod = 1.0 + audio.treble * 0.75 + bioSignal * 0.85;
    for (let c = 0; c < w.creatures.length; c++) {
      const cr = w.creatures[c];
      const isl = w.islands[cr.islandIdx];
      const ang = this.time * cr.speed * creatureSpeedMod + cr.phase;
      const cx = isl.group.position.x + Math.cos(ang) * cr.orbitRadius;
      const cy = isl.group.position.y + 4.8 + Math.sin(this.time * 2.9 + cr.bobPhase) * 2.2;
      const cz = isl.group.position.z + Math.sin(ang) * cr.orbitRadius;
      this._dummy.position.set(cx, cy, cz);
      this._dummy.rotation.set(0, -ang, 0);
      this._dummy.scale.setScalar(1.0 + Math.sin(this.time * 7.5 + cr.phase) * 0.32 + bioSignal * 0.45);
      this._dummy.updateMatrix();
      w.creatureMesh.setMatrixAt(c, this._dummy.matrix);
    }
    w.creatureMesh.instanceMatrix.needsUpdate = true;

    // 5. Distant Ethereal Light-Moths gliding calmly across archipelago
    if (w.wispMesh) {
      for (let m = 0; m < w.wispCount; m++) {
        const ang = this.time * 0.18 + m * 0.38;
        const rad = 42 + Math.sin(this.time * 0.3 + m) * 16;
        const wx = Math.cos(ang) * rad;
        const wy = 8 + Math.sin(this.time * 0.8 + m * 1.4) * 10;
        const wz = Math.sin(ang) * rad;
        this._dummy.position.set(wx, wy, wz);
        this._dummy.rotation.set(Math.sin(this.time * 4.0 + m) * 0.25, -ang, 0);
        this._dummy.scale.setScalar(0.9 + audio.mid * 0.4);
        this._dummy.updateMatrix();
        w.wispMesh.setMatrixAt(m, this._dummy.matrix);
      }
      w.wispMesh.instanceMatrix.needsUpdate = true;
    }
  }

  // ============================================================================
  // WORLD 3: ODISEA ESPACIAL — COSMOS (Astronaut Helmet HUD + Curved Nebula Voyage + 4 Sectors + UFOs & Monumental Entities)
  // Internal key 'cathedral' & worldIndex 3 preserved 100% for CUE / MIDI / TouchDesigner compatibility.
  // ============================================================================
  _buildCathedralWorld() {
    const scene = new THREE.Scene();
    const baseFogDensity = 0.00052;
    scene.fog = new THREE.FogExp2(VORTEX_3D_PALETTES[0].bg, baseFogDensity);
    const u = this.sharedUniforms;

    const uSpaceTravelZ = { value: 0.0 };
    const uCurveX1 = { value: 0.0 };
    const uCurveX2 = { value: 0.0 };
    const uCurveY1 = { value: 0.0 };
    const uCurveY2 = { value: 0.0 };

    // Helper: smooth curved cosmic corridor centerline relative to Z (camera sits at Z = 20)
    const sampleSpaceCurve = (z, out) => {
      const dz = Math.max(0.0, 20.0 - z);
      const d = dz / 260.0;
      const dClamped = Math.min(1.5, d);
      const wave = Math.sin(dClamped * Math.PI);
      out.x = uCurveX1.value * d * d * 44.0 + wave * uCurveX2.value * 14.0;
      out.y = uCurveY1.value * d * d * 22.0 + wave * uCurveY2.value * 8.0;
      return out;
    };

    const biomeFogColors = [
      0x04091b, // 0: Nebulosa Aurora
      0x0d0812, // 1: Cinturón Asteroides
      0x05020d, // 2: Horizonte de Eventos
      0x040b18  // 3: Sistema Binario
    ];
    const biomeFogColor = new THREE.Color(biomeFogColors[0]);

    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x090d1f, 0.92);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.35);
    keyLight.position.set(120, 90, 60);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.72);
    rimLight.position.set(-110, -40, -90);
    scene.add(rimLight);

    // ------------------------------------------------------------------------
    // 0. DEEP SPACE STARDOME (radius = 1100, crisp multi-layer starfield + galactic nebula)
    // ------------------------------------------------------------------------
    const skyGeo = new THREE.SphereGeometry(1100, 40, 26);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTime: u.uTime,
        uBass: u.uBass,
        uMid: u.uMid,
        uTreble: u.uTreble,
        uBeat: u.uBeat,
        uBio: u.uBio,
        uFreq: u.uFreq,
        uDetail: u.uDetail,
        uChroma: u.uChroma,
        uHue: u.uHue,
        uMono: u.uMono,
        uBiome: u.uBiome,
        uPaletteIdx: u.uPaletteIdx,
        uPalBg: u.uPalBg,
        uPalPrimary: u.uPalPrimary,
        uPalSecondary: u.uPalSecondary,
        uPalAccent: u.uPalAccent
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBass;
        uniform float uMid;
        uniform float uTreble;
        uniform float uBeat;
        uniform float uBio;
        uniform float uFreq;
        uniform float uDetail;
        uniform float uChroma;
        uniform float uMono;
        uniform float uBiome;
        uniform float uPaletteIdx;
        uniform vec3 uPalBg;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec3 vDir;
        ${VORTEX_GLSL_COMMON}

        float starLayer(vec2 uv, float scale, float density, float tSpeed) {
          vec2 gv = fract(uv * scale) - 0.5;
          vec2 id = floor(uv * scale);
          float h = vHash21(id);
          if (h < density) return 0.0;
          vec2 offset = vec2(vHash21(id + 13.7) - 0.5, vHash21(id + 41.3) - 0.5) * 0.58;
          float d = length(gv - offset);
          float core = smoothstep(0.14, 0.015, d);
          float twinkle = 0.62 + 0.38 * sin(uTime * tSpeed + h * 62.8318);
          return core * twinkle * ((h - density) / max(0.001, 1.0 - density));
        }

        void main() {
          vec3 dir = normalize(vDir);
          float lon = atan(dir.z, dir.x) / 6.2831853 + 0.5;
          float lat = asin(clamp(dir.y, -1.0, 1.0)) / 3.14159265 + 0.5;
          vec2 sphereUv = vec2(lon * 2.0, lat);

          float b = clamp(uBiome, 0.0, 3.0);
          vec3 neb0A = vec3(0.03, 0.16, 0.34);
          vec3 neb0B = vec3(0.05, 0.42, 0.48);
          vec3 neb1A = vec3(0.16, 0.04, 0.12);
          vec3 neb1B = vec3(0.44, 0.12, 0.08);
          vec3 neb2A = vec3(0.08, 0.02, 0.22);
          vec3 neb2B = vec3(0.28, 0.06, 0.46);
          vec3 neb3A = vec3(0.04, 0.14, 0.32);
          vec3 neb3B = vec3(0.36, 0.20, 0.48);

          vec3 nebA = mix(neb0A, neb1A, clamp(b, 0.0, 1.0));
          nebA = mix(nebA, neb2A, clamp(b - 1.0, 0.0, 1.0));
          nebA = mix(nebA, neb3A, clamp(b - 2.0, 0.0, 1.0));
          vec3 nebB = mix(neb0B, neb1B, clamp(b, 0.0, 1.0));
          nebB = mix(nebB, neb2B, clamp(b - 1.0, 0.0, 1.0));
          nebB = mix(nebB, neb3B, clamp(b - 2.0, 0.0, 1.0));

          nebA = mix(nebA, uPalBg * 1.35 + uPalPrimary * 0.16, uPaletteIdx * 0.85);
          nebB = mix(nebB, mix(uPalPrimary, uPalSecondary, 0.5), uPaletteIdx * 0.85);

          float galPlane = abs(dir.y * 0.78 + dir.x * 0.42 - 0.08);
          float bandMask = exp(-galPlane * 4.2);
          float turb = 1.6 + uFreq * 2.2;
          float n1 = vFbm4(sphereUv * turb + vec2(uTime * 0.012, -uTime * 0.009));
          float n2 = vFbm4(sphereUv * (turb * 1.9) - vec2(uTime * 0.018, uTime * 0.014));

          vec3 spaceBg = mix(uPalBg * 0.65, nebA, 0.48 + bandMask * 0.35);
          float nebCloud = smoothstep(0.34, 0.82, n1 * 0.65 + n2 * 0.35) * (0.28 + bandMask * 0.72);
          vec3 col = spaceBg + nebB * nebCloud * (0.55 + uMid * 0.38 + uBio * 0.42 + uChroma * 0.25);

          vec3 bioAccent = mix(uPalAccent, uPalSecondary, 0.45);
          col += bioAccent * pow(max(0.0001, n2 * bandMask), 2.2) * (0.22 + uBio * 0.55 + uBeat * 0.22);

          float s1 = starLayer(sphereUv, 42.0, 0.90, 2.2);
          float s2 = starLayer(sphereUv + 0.17, 96.0, 0.935, 3.4);
          float s3 = starLayer(sphereUv + 0.43, 175.0, 0.96, 4.6);
          float starGain = (0.72 + uDetail * 0.65 + uTreble * 0.35);
          vec3 starCol = mix(vec3(0.88, 0.94, 1.0), uPalAccent, 0.35 * uPaletteIdx);
          col += starCol * (s1 * 1.1 + s2 * 0.75 + s3 * 0.52) * starGain;

          if (uMono > 0.5) {
            float l = dot(col, vec3(0.299, 0.587, 0.114));
            col = vec3(l * 0.96, l * 0.99, l * 1.04);
          }
          gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        }
      `
    });
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    skyDome.frustumCulled = false;
    scene.add(skyDome);

    // ------------------------------------------------------------------------
    // 1. 3D NEBULA CLOUDS & COSMIC AURORA CURTAINS (6 curved ribbons flanking r = 82..145, clean 4-edge fade)
    // ------------------------------------------------------------------------
    const auroraGroup = new THREE.Group();
    const auroraGeo = new THREE.PlaneGeometry(340, 115, 32, 10);
    const auroraMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: u.uTime,
        uBass: u.uBass,
        uMid: u.uMid,
        uTreble: u.uTreble,
        uBeat: u.uBeat,
        uBio: u.uBio,
        uFreq: u.uFreq,
        uDetail: u.uDetail,
        uChroma: u.uChroma,
        uBiome: u.uBiome,
        uPaletteIdx: u.uPaletteIdx,
        uPalPrimary: u.uPalPrimary,
        uPalSecondary: u.uPalSecondary,
        uPalAccent: u.uPalAccent
      },
      vertexShader: `
        uniform float uTime;
        uniform float uMid;
        uniform float uFreq;
        uniform float uBio;
        varying vec2 vUv;
        varying float vArch;
        void main() {
          vUv = uv;
          vec3 p = position;
          float arch = (uv.x - 0.5) * 2.0;
          p.z += -arch * arch * 54.0;
          float wave = sin(uv.x * (5.5 + uFreq * 5.0) + uTime * 0.72) * cos(uv.y * 4.0 - uTime * 0.45);
          p.y += wave * (8.5 + uMid * 10.0 + uBio * 9.0);
          p.z += sin(uv.y * 6.0 + uTime * 0.85) * 6.5;
          vArch = 1.0 - abs(arch);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uMid;
        uniform float uTreble;
        uniform float uBeat;
        uniform float uBio;
        uniform float uFreq;
        uniform float uDetail;
        uniform float uChroma;
        uniform float uBiome;
        uniform float uPaletteIdx;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec2 vUv;
        varying float vArch;
        ${VORTEX_GLSL_COMMON}
        void main() {
          // Strict 4-edge smooth fade to prevent visible rectangular edges
          float edgeX = smoothstep(0.0, 0.25, vUv.x) * (1.0 - smoothstep(0.75, 1.0, vUv.x));
          float edgeY = smoothstep(0.0, 0.28, vUv.y) * (1.0 - smoothstep(0.72, 1.0, vUv.y));
          float softMask = edgeX * edgeY;
          if (softMask < 0.002) discard;

          float freqScale = 2.6 + uFreq * 3.8;
          float flow = vFbm4(vec2(vUv.x * freqScale + uTime * 0.08, vUv.y * 1.8 - uTime * 0.05));
          float veil = sin(vUv.x * 16.0 + flow * 5.5 + uTime * 0.65) * 0.5 + 0.5;
          float curtain = smoothstep(0.22, 0.85, flow * 0.68 + veil * 0.32);

          float b = clamp(uBiome, 0.0, 3.0);
          vec3 col0 = mix(vec3(0.05, 0.82, 0.68), vec3(0.45, 0.38, 0.98), vUv.y);
          vec3 col1 = mix(vec3(0.88, 0.26, 0.14), vec3(0.55, 0.18, 0.78), vUv.y);
          vec3 col2 = mix(vec3(0.48, 0.14, 0.96), vec3(0.06, 0.88, 0.96), vUv.y);
          vec3 col3 = mix(vec3(0.12, 0.72, 0.98), vec3(0.96, 0.42, 0.72), vUv.y);
          vec3 sectorCol = mix(col0, col1, clamp(b, 0.0, 1.0));
          sectorCol = mix(sectorCol, col2, clamp(b - 1.0, 0.0, 1.0));
          sectorCol = mix(sectorCol, col3, clamp(b - 2.0, 0.0, 1.0));

          vec3 palCol = mix(uPalPrimary, uPalSecondary, clamp(vUv.y + uChroma * 0.25, 0.0, 1.0));
          vec3 auroraCol = mix(sectorCol, palCol, uPaletteIdx * 0.85);
          auroraCol = mix(auroraCol, uPalAccent, clamp(uBio * 0.45 + uTreble * 0.25, 0.0, 0.65));

          float sectorGain = mix(1.0, 0.58, clamp(b, 0.0, 1.0));
          sectorGain = mix(sectorGain, 0.82, clamp(b - 1.0, 0.0, 1.0));
          sectorGain = mix(sectorGain, 0.95, clamp(b - 2.0, 0.0, 1.0));

          float alpha = clamp(curtain * softMask * sectorGain * (0.20 + uMid * 0.14 + uBio * 0.18 + uBeat * 0.08 + uDetail * 0.06), 0.0, 0.42);
          gl_FragColor = vec4(auroraCol * alpha, alpha);
        }
      `
    });
    const auroraSlots = [];
    const auroraPresets = [
      { relX: -95, relY: 68, z: -210, rotY: 0.34, rotZ: -0.18, scale: 1.05 },
      { relX: 98, relY: 64, z: -230, rotY: -0.34, rotZ: 0.18, scale: 1.05 },
      { relX: -115, relY: -58, z: -260, rotY: 0.26, rotZ: 0.14, scale: 1.15 },
      { relX: 112, relY: -56, z: -275, rotY: -0.26, rotZ: -0.14, scale: 1.15 },
      { relX: 0, relY: 94, z: -315, rotY: 0.0, rotZ: 0.05, scale: 1.28 },
      { relX: 0, relY: -86, z: -330, rotY: 0.0, rotZ: -0.05, scale: 1.24 }
    ];
    for (let i = 0; i < auroraPresets.length; i++) {
      const m = new THREE.Mesh(auroraGeo, auroraMat);
      m.frustumCulled = false;
      m.rotation.order = 'YXZ';
      m.rotation.y = auroraPresets[i].rotY;
      m.rotation.z = auroraPresets[i].rotZ;
      m.scale.setScalar(auroraPresets[i].scale);
      auroraGroup.add(m);
      auroraSlots.push({ mesh: m, preset: auroraPresets[i] });
    }
    scene.add(auroraGroup);

    // ------------------------------------------------------------------------
    // 2. NEAR SPACE STARDUST & MICRO-CRYSTALS (1,800 GPU points wrapped along curve, safe inner radius)
    // ------------------------------------------------------------------------
    const dustCount = 1800;
    const dustPos = new Float32Array(dustCount * 3);
    const dustMeta = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      const i3 = i * 3;
      const ang = Math.random() * Math.PI * 2;
      const rad = 11.0 + Math.random() * 54.0;
      dustPos[i3] = Math.cos(ang) * rad;
      dustPos[i3 + 1] = Math.sin(ang) * rad * 0.78;
      dustPos[i3 + 2] = -340.0 + Math.random() * 365.0;
      dustMeta[i3] = 0.55 + Math.random() * 0.95; // size seed
      dustMeta[i3 + 1] = Math.random();            // color mix
      dustMeta[i3 + 2] = Math.random() * 6.2831;   // twinkle phase
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    dustGeo.setAttribute('aMeta', new THREE.BufferAttribute(dustMeta, 3));
    const dustMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: u.uTime,
        uSpaceTravelZ,
        uCurveX1,
        uCurveX2,
        uCurveY1,
        uCurveY2,
        uDetail: u.uDetail,
        uBeat: u.uBeat,
        uBio: u.uBio,
        uChroma: u.uChroma,
        uPalPrimary: u.uPalPrimary,
        uPalSecondary: u.uPalSecondary,
        uPalAccent: u.uPalAccent
      },
      vertexShader: `
        attribute vec3 aMeta;
        uniform float uTime;
        uniform float uSpaceTravelZ;
        uniform float uCurveX1;
        uniform float uCurveX2;
        uniform float uCurveY1;
        uniform float uCurveY2;
        uniform float uDetail;
        uniform float uBeat;
        varying float vMix;
        varying float vAlpha;
        void main() {
          vMix = aMeta.y;
          float wz = mod(position.z + uSpaceTravelZ + 340.0, 365.0) - 340.0;
          float dz = max(0.0, 20.0 - wz);
          float d = dz / 260.0;
          float wave = sin(min(1.5, d) * 3.14159265);
          vec3 p = vec3(
            position.x + uCurveX1 * d * d * 44.0 + wave * uCurveX2 * 14.0,
            position.y + uCurveY1 * d * d * 22.0 + wave * uCurveY2 * 8.0,
            wz
          );
          vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
          float distFade = smoothstep(-340.0, -240.0, wz) * (1.0 - smoothstep(10.0, 25.0, wz));
          float twinkle = 0.65 + 0.35 * sin(uTime * 3.2 + aMeta.z);
          vAlpha = distFade * twinkle;
          float ptSize = aMeta.x * (1.8 + uDetail * 1.5 + uBeat * 0.8) * (75.0 / max(12.0, -mvPos.z));
          gl_PointSize = clamp(ptSize, 1.5, 9.5);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uBio;
        uniform float uChroma;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying float vMix;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r2 = dot(c, c);
          if (r2 > 0.25) discard;
          float sprite = smoothstep(0.25, 0.02, r2);
          vec3 col = mix(uPalPrimary, uPalSecondary, vMix);
          col = mix(col, uPalAccent, clamp(0.32 + uBio * 0.45 + uChroma * 0.2, 0.0, 1.0));
          float a = sprite * vAlpha * 0.78;
          gl_FragColor = vec4(col * a, a);
        }
      `
    });
    const starDust = new THREE.Points(dustGeo, dustMat);
    starDust.frustumCulled = false;
    scene.add(starDust);

    // ------------------------------------------------------------------------
    // 3. SCULPTED ASTEROID BELT (InstancedMesh, 140 faceted rocks strictly at r = 23..52 from curve)
    // ------------------------------------------------------------------------
    const astCount = 140;
    const baseRockGeo = new THREE.IcosahedronGeometry(1.0, 1);
    const posAttr = baseRockGeo.attributes.position;
    for (let v = 0; v < posAttr.count; v++) {
      const vx = posAttr.getX(v);
      const vy = posAttr.getY(v);
      const vz = posAttr.getZ(v);
      const crag = 0.76
        + 0.20 * Math.sin(vx * 3.9 + vy * 2.7)
        + 0.14 * Math.cos(vz * 4.3 - vx * 2.1)
        + 0.10 * Math.sin((vx + vy + vz) * 5.2);
      posAttr.setXYZ(v, vx * crag * 1.12, vy * crag * 0.86, vz * crag);
    }
    baseRockGeo.computeVertexNormals();

    const astMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: u.uTime,
        uBass: u.uBass,
        uBeat: u.uBeat,
        uBiome: u.uBiome,
        uFogColor: u.uFogColor,
        uPalPrimary: u.uPalPrimary,
        uPalSecondary: u.uPalSecondary,
        uPalAccent: u.uPalAccent
      },
      vertexShader: `
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying vec3 vLocalPos;
        void main() {
          vec4 localPos = vec4(position, 1.0);
          vec3 nrm = normal;
          #ifdef USE_INSTANCING
            localPos = instanceMatrix * localPos;
            nrm = mat3(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz) * nrm;
          #endif
          vLocalPos = position;
          vec4 wp = modelMatrix * localPos;
          vWorldPos = wp.xyz;
          vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * nrm);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uBass;
        uniform float uBeat;
        uniform float uBiome;
        uniform vec3 uFogColor;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying vec3 vLocalPos;
        ${VORTEX_GLSL_COMMON}
        void main() {
          vec3 nrm = normalize(vWorldNormal);
          vec3 vdir = normalize(cameraPosition - vWorldPos);
          vec3 ldir = normalize(vec3(0.58, 0.62, 0.45));
          float diff = clamp(dot(nrm, ldir), 0.0, 1.0);
          float rim = pow(max(0.0001, 1.0 - abs(dot(nrm, vdir))), 2.2);

          vec3 darkRock = vec3(0.08, 0.09, 0.12);
          vec3 litRock = mix(vec3(0.28, 0.30, 0.36), uPalSecondary * 0.45, 0.35);
          vec3 col = mix(darkRock, litRock, diff * 0.85 + 0.15);

          float sector1 = clamp(1.0 - abs(uBiome - 1.0), 0.0, 1.0);
          float fissure = smoothstep(0.68, 0.92, abs(sin(vLocalPos.x * 5.2 + vLocalPos.y * 4.7) * cos(vLocalPos.z * 5.8)));
          vec3 magmaCol = mix(vec3(1.0, 0.36, 0.08), uPalAccent, 0.35);
          col += magmaCol * fissure * (0.18 + sector1 * 0.72 + uBass * 0.85 + uBeat * 0.45);
          col += mix(uPalPrimary, uPalAccent, 0.5) * rim * (0.42 + uBeat * 0.35);

          float dist = length(cameraPosition - vWorldPos);
          col = vFogBlend(col, uFogColor, dist, 0.00095);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const asteroidBelt = new THREE.InstancedMesh(baseRockGeo, astMat, astCount);
    asteroidBelt.frustumCulled = false;
    const asteroidData = [];
    for (let i = 0; i < astCount; i++) {
      asteroidData.push({
        z: -320 + (i / astCount) * 345,
        relAngle: Math.random() * Math.PI * 2,
        relRadius: 23.0 + Math.random() * 29.0,
        baseScale: 1.05 + Math.random() * 2.95,
        rotX: Math.random() * Math.PI * 2,
        rotY: Math.random() * Math.PI * 2,
        rotZ: Math.random() * Math.PI * 2,
        spinX: (Math.random() - 0.5) * 0.9,
        spinY: (Math.random() - 0.5) * 0.9,
        spinZ: (Math.random() - 0.5) * 0.6
      });
    }
    scene.add(asteroidBelt);

    // ------------------------------------------------------------------------
    // 4. DRIFTING ANCIENT SATELLITES (4 recognizable wrecks at r = 30..48 from curve)
    // ------------------------------------------------------------------------
    const satellites = [];
    const satAlloyMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.35, metalness: 0.78 });
    const satGoldMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.32, metalness: 0.88 });
    const satPanelMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: 0x0284c7, emissiveIntensity: 0.38, roughness: 0.25, metalness: 0.7 });
    const satBeaconMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });
    for (let i = 0; i < 4; i++) {
      const sat = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 3.2, 8), satGoldMat);
      body.rotation.z = Math.PI / 2;
      const dish = new THREE.Mesh(new THREE.ConeGeometry(1.15, 0.75, 10), satAlloyMat);
      dish.position.set(2.0, 0, 0);
      dish.rotation.z = Math.PI / 2;
      const wingL = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.10, 4.4), satPanelMat);
      wingL.position.set(0, 0, -3.2);
      const wingR = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.10, 4.4), satPanelMat);
      wingR.position.set(0, 0, 3.2);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.24, 6, 6), satBeaconMat);
      beacon.position.set(-1.7, 0.65, 0);
      sat.add(body, dish, wingL, wingR, beacon);
      scene.add(sat);
      satellites.push({
        mesh: sat,
        z: -290 + i * 78,
        relAngle: 0.65 + i * 1.55,
        relRadius: 31.0 + (i % 2) * 11.0,
        spinSpeed: (i % 2 === 0 ? 1 : -1) * (0.28 + i * 0.05)
      });
    }

    // ------------------------------------------------------------------------
    // 5. MID SPACE STOCHASTIC EVENTS (3 UFOs w/ downward beam & warp + Drone + 2 Comets, r = 56..94)
    // ------------------------------------------------------------------------
    const uTimeOffsetAttr = { value: 0 };
    const ufoHullMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.24, metalness: 0.88 });
    const ufoRimDarkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.8 });
    const ufoDomeMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.82 });

    const ufoLedMat = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: {
        uTime: u.uTime,
        uBeat: u.uBeat,
        uPalPrimary: u.uPalPrimary,
        uPalAccent: u.uPalAccent
      },
      vertexShader: `
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBeat;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalAccent;
        varying vec3 vLocalPos;
        void main() {
          float ang = atan(vLocalPos.z, vLocalPos.x);
          float seg = fract(ang / 6.2831853 * 8.0);
          float bulb = smoothstep(0.32, 0.14, abs(seg - 0.5));
          float chase = 0.5 + 0.5 * sin(ang * 1.0 - uTime * 7.5);
          vec3 col = mix(uPalPrimary, uPalAccent, chase);
          float lit = 0.35 + bulb * (0.65 + chase * 0.65 + uBeat * 0.55);
          gl_FragColor = vec4(col * lit, 1.0);
        }
      `
    });

    // Clean downward-opening scan beam cone: tip at (0,0,0) under saucer belly, wide mouth at y = -30
    const ufoBeamGeo = new THREE.ConeGeometry(7.2, 30, 18, 1, true);
    ufoBeamGeo.translate(0, -15, 0);
    const ufoWarpGeo = new THREE.CylinderGeometry(0.18, 1.45, 28, 10, 1, true);
    ufoWarpGeo.rotateX(Math.PI / 2);

    const ufoSquad = [];
    for (let i = 0; i < 3; i++) {
      const ufoGroup = new THREE.Group();
      const upperHull = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 5.2, 0.85, 22), ufoHullMat);
      upperHull.position.y = 0.42;
      const lowerHull = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 1.85, 0.72, 22), ufoRimDarkMat);
      lowerHull.position.y = -0.36;
      const dome = new THREE.Mesh(new THREE.SphereGeometry(2.05, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.54), ufoDomeMat);
      dome.position.y = 0.65;
      const ledRing = new THREE.Mesh(new THREE.TorusGeometry(4.95, 0.22, 8, 32), ufoLedMat);
      ledRing.rotation.x = Math.PI / 2;

      const beamMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: u.uTime,
          uBeat: u.uBeat,
          uPalAccent: u.uPalAccent,
          uBeamAlpha: { value: 0.0 }
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vViewNrm;
          void main() {
            vUv = uv;
            vViewNrm = normalize(normalMatrix * normal);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uBeat;
          uniform vec3 uPalAccent;
          uniform float uBeamAlpha;
          varying vec2 vUv;
          varying vec3 vViewNrm;
          void main() {
            float distFade = pow(max(0.0001, vUv.y), 1.35);
            float edgeSoft = pow(max(0.0001, abs(vViewNrm.z)), 0.75);
            float pulse = 0.78 + 0.22 * sin(vUv.y * 22.0 + uTime * 9.0);
            float a = clamp(distFade * edgeSoft * pulse * uBeamAlpha * (0.42 + uBeat * 0.22), 0.0, 0.55);
            gl_FragColor = vec4(uPalAccent * a, a);
          }
        `
      });
      const scanBeam = new THREE.Mesh(ufoBeamGeo, beamMat);
      scanBeam.position.y = -0.6;
      scanBeam.frustumCulled = false;

      const warpMat = new THREE.MeshBasicMaterial({
        color: 0xc8f6ff,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const warpStreak = new THREE.Mesh(ufoWarpGeo, warpMat);
      warpStreak.position.z = 14;
      warpStreak.visible = false;

      ufoGroup.add(upperHull, lowerHull, dome, ledRing, scanBeam, warpStreak);
      ufoGroup.visible = false;
      scene.add(ufoGroup);

      ufoSquad.push({
        group: ufoGroup,
        scanBeam,
        beamMat,
        warpStreak,
        warpMat,
        active: false,
        state: 'idle',
        z: -240,
        relAngle: i * 1.1,
        relRadius: 68,
        speedMul: 1.0,
        warpTimer: 0,
        beamTimer: 0,
        hoverPhase: i * 2.1
      });
    }

    // Alien Probe Drone (mid space visitor)
    const droneGroup = new THREE.Group();
    const droneCore = new THREE.Mesh(new THREE.OctahedronGeometry(1.75, 0), new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: 0x06b6d4, emissiveIntensity: 0.75, metalness: 0.8, roughness: 0.25 }));
    const droneRingA = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.12, 8, 28), ufoLedMat);
    const droneRingB = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.10, 8, 28), ufoLedMat);
    droneRingB.rotation.x = Math.PI / 2;
    const droneEye = new THREE.Mesh(new THREE.SphereGeometry(0.58, 10, 10), new THREE.MeshBasicMaterial({ color: 0x00f5ff }));
    droneEye.position.z = 1.4;
    droneGroup.add(droneCore, droneRingA, droneRingB, droneEye);
    droneGroup.visible = false;
    scene.add(droneGroup);

    // 2 Comets with glowing icy head + ionic tail cone (tip at head (0,0,0), flaring gently behind)
    const comets = [];
    const cometTailGeo = new THREE.ConeGeometry(3.8, 44, 14, 1, true);
    cometTailGeo.translate(0, -22, 0);
    cometTailGeo.rotateX(Math.PI / 2);
    const cometTailMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uTime: u.uTime, uPalAccent: u.uPalAccent, uPalPrimary: u.uPalPrimary },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uPalAccent;
        uniform vec3 uPalPrimary;
        varying vec2 vUv;
        void main() {
          float fade = pow(max(0.0001, vUv.y), 1.55);
          float streak = 0.75 + 0.25 * sin(vUv.y * 26.0 - uTime * 11.0);
          vec3 col = mix(uPalPrimary, uPalAccent, fade);
          float a = clamp(fade * streak * 0.58, 0.0, 0.72);
          gl_FragColor = vec4(col * a, a);
        }
      `
    });
    for (let c = 0; c < 2; c++) {
      const cg = new THREE.Group();
      const head = new THREE.Mesh(new THREE.IcosahedronGeometry(1.35, 1), new THREE.MeshBasicMaterial({ color: 0xe0f2fe }));
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTexture, color: 0x67e8f9, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      halo.scale.set(11, 11, 1);
      const tail = new THREE.Mesh(cometTailGeo, cometTailMat);
      tail.frustumCulled = false;
      cg.add(head, halo, tail);
      cg.visible = false;
      scene.add(cg);
      comets.push({ group: cg, active: false, z: -260, startX: 0, startY: 0, vx: 0, vy: 0, vz: 0 });
    }

    // ------------------------------------------------------------------------
    // 5B. CLOSE-ENCOUNTER FRIENDLY UFO & WAVING GREEN ALIEN (pre-built, 0 GC)
    // ------------------------------------------------------------------------
    const friendlyUfoGroup = new THREE.Group();
    friendlyUfoGroup.scale.setScalar(0.72);
    const fUpperHull = new THREE.Mesh(
      new THREE.CylinderGeometry(1.52, 3.65, 0.56, 28),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.22, metalness: 0.90 })
    );
    fUpperHull.position.y = 0.28;
    const fLowerHull = new THREE.Mesh(
      new THREE.CylinderGeometry(3.65, 1.38, 0.52, 28),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.34, metalness: 0.85 })
    );
    fLowerHull.position.y = -0.26;
    const fVentralCore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.85, 0.45, 0.25, 18),
      new THREE.MeshBasicMaterial({ color: 0x4ade80 })
    );
    fVentralCore.position.y = -0.58;

    const uFriendlyFlash = { value: 0.0 };
    const friendlyLedMat = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: {
        uTime: u.uTime,
        uBeat: u.uBeat,
        uFriendlyFlash,
        uPalPrimary: u.uPalPrimary,
        uPalAccent: u.uPalAccent
      },
      vertexShader: `
        varying vec3 vLPos;
        void main() {
          vLPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBeat;
        uniform float uFriendlyFlash;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalAccent;
        varying vec3 vLPos;
        void main() {
          float ang = atan(vLPos.y, vLPos.x);
          float seg = fract(ang / 6.2831853 * 12.0);
          float bulb = smoothstep(0.34, 0.14, abs(seg - 0.5));
          float chase = 0.5 + 0.5 * sin(ang * 2.0 - uTime * 9.0);
          float friendPulse = 0.5 + 0.5 * sin(uTime * 14.0);
          vec3 friendCol = mix(vec3(0.29, 0.92, 0.50), vec3(0.99, 0.94, 0.54), friendPulse);
          vec3 col = mix(mix(uPalPrimary, uPalAccent, chase), friendCol, uFriendlyFlash);
          float lit = 0.42 + bulb * (0.65 + chase * 0.65 + uBeat * 0.55 + uFriendlyFlash * 0.95);
          gl_FragColor = vec4(col * lit, 1.0);
        }
      `
    });
    const friendlyLedRing = new THREE.Mesh(new THREE.TorusGeometry(3.48, 0.16, 10, 36), friendlyLedMat);
    friendlyLedRing.rotation.x = Math.PI / 2;

    // Warm emerald-lit cockpit console + interior PointLight so alien stays crisp even in Black Hole sector
    const fConsoleRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.08, 0.12, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0x34d399 })
    );
    fConsoleRing.rotation.x = Math.PI / 2;
    fConsoleRing.position.set(0, 0.62, 0);
    const fCabinLight = new THREE.PointLight(0x86efac, 2.8, 12);
    fCabinLight.position.set(0, 1.38, 0.55);

    const fDome = new THREE.Mesh(
      new THREE.SphereGeometry(1.62, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.56),
      new THREE.MeshBasicMaterial({
        color: 0xa7f3d0,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    fDome.position.y = 0.54;
    fDome.renderOrder = 4;

    // Stylized Classic Friendly Green Alien inside the lit dome
    const alienRig = new THREE.Group();
    alienRig.position.set(0, 0.54, 0.10);
    const alienSkinMat = new THREE.MeshStandardMaterial({
      color: 0x4ade80,
      emissive: 0x166534,
      emissiveIntensity: 0.52,
      roughness: 0.34,
      metalness: 0.08
    });
    const alienSuitMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0x0f766e,
      emissiveIntensity: 0.22,
      roughness: 0.40,
      metalness: 0.35
    });
    const alienEyeMat = new THREE.MeshStandardMaterial({ color: 0x030712, roughness: 0.08, metalness: 0.3 });
    const alienCatchMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

    const alienTorso = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.28, 0.48, 12), alienSuitMat);
    alienTorso.position.y = 0.24;
    const alienCollar = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.036, 8, 18), new THREE.MeshBasicMaterial({ color: 0x00f5ff }));
    alienCollar.rotation.x = Math.PI / 2;
    alienCollar.position.y = 0.47;
    const alienNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.10, 0.18, 10), alienSkinMat);
    alienNeck.position.y = 0.55;

    const alienHeadPivot = new THREE.Group();
    alienHeadPivot.position.set(0, 0.84, 0.02);
    const alienCranium = new THREE.Mesh(new THREE.SphereGeometry(0.34, 18, 14), alienSkinMat);
    alienCranium.scale.set(0.92, 1.15, 0.88);
    const alienChin = new THREE.Mesh(new THREE.SphereGeometry(0.20, 12, 10), alienSkinMat);
    alienChin.position.set(0, -0.18, 0.06);
    alienChin.scale.set(0.84, 0.95, 0.85);

    const makeAlienEye = (sideSign) => {
      const eyeGroup = new THREE.Group();
      eyeGroup.position.set(sideSign * 0.14, 0.02, 0.24);
      eyeGroup.rotation.set(-0.08, sideSign * 0.28, sideSign * -0.32);
      const almond = new THREE.Mesh(new THREE.SphereGeometry(0.115, 12, 10), alienEyeMat);
      almond.scale.set(0.76, 1.24, 0.58);
      const catchLight = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 8), alienCatchMat);
      catchLight.position.set(-sideSign * 0.024, 0.046, 0.056);
      eyeGroup.add(almond, catchLight);
      return eyeGroup;
    };
    const alienEyeL = makeAlienEye(-1);
    const alienEyeR = makeAlienEye(1);
    const alienSmile = new THREE.Mesh(
      new THREE.TorusGeometry(0.075, 0.015, 6, 12, Math.PI * 0.72),
      alienEyeMat
    );
    alienSmile.position.set(0, -0.16, 0.25);
    alienSmile.rotation.z = Math.PI * 1.14;
    alienHeadPivot.add(alienCranium, alienChin, alienEyeL, alienEyeR, alienSmile);

    // Left resting arm
    const alienLeftArm = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.038, 0.34, 8), alienSkinMat);
    alienLeftArm.position.set(-0.26, 0.24, 0.12);
    alienLeftArm.rotation.set(-0.45, 0, 0.42);

    // Right Articulated Waving Arm (shoulder -> upper arm -> elbow -> forearm -> palm + 3 fingers)
    const alienShoulderPivot = new THREE.Group();
    alienShoulderPivot.position.set(0.24, 0.44, 0.05);
    const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.040, 0.28, 8), alienSkinMat);
    upperArm.position.set(0.10, 0.08, 0);
    upperArm.rotation.z = -Math.PI * 0.36;

    const alienElbowPivot = new THREE.Group();
    alienElbowPivot.position.set(0.22, 0.14, 0.02);
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.040, 0.034, 0.26, 8), alienSkinMat);
    forearm.position.y = 0.13;

    const alienHand = new THREE.Group();
    alienHand.position.y = 0.27;
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), alienSkinMat);
    palm.scale.set(1.05, 1.15, 0.60);
    alienHand.add(palm);
    for (let fg = -1; fg <= 1; fg++) {
      const finger = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.095, 6), alienSkinMat);
      finger.position.set(fg * 0.032, 0.082, 0);
      finger.rotation.z = -fg * 0.22;
      alienHand.add(finger);
    }
    alienElbowPivot.add(forearm, alienHand);
    alienShoulderPivot.add(upperArm, alienElbowPivot);

    alienRig.add(alienTorso, alienCollar, alienNeck, alienHeadPivot, alienLeftArm, alienShoulderPivot);

    const fWarpStreak = new THREE.Mesh(
      ufoWarpGeo,
      new THREE.MeshBasicMaterial({
        color: 0x86efac,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    fWarpStreak.position.z = 14;
    fWarpStreak.visible = false;

    friendlyUfoGroup.add(fUpperHull, fLowerHull, fVentralCore, friendlyLedRing, fConsoleRing, fCabinLight, alienRig, fDome, fWarpStreak);
    friendlyUfoGroup.visible = false;
    scene.add(friendlyUfoGroup);

    // ------------------------------------------------------------------------
    // 6. OUTER MONUMENTAL LANE (r = 128..158): Alternating Alien Mothership & Bioluminescent Cosmic Leviathan
    // ------------------------------------------------------------------------
    const mothershipGroup = new THREE.Group();
    const motherHullMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.34, metalness: 0.85 });
    const motherBody = new THREE.Mesh(new THREE.CylinderGeometry(8, 22, 11, 10), motherHullMat);
    const motherDeck = new THREE.Mesh(new THREE.BoxGeometry(56, 4.5, 22), motherHullMat);
    motherDeck.position.y = -1.5;
    const motherSpire = new THREE.Mesh(new THREE.ConeGeometry(7.5, 24, 8), motherHullMat);
    motherSpire.position.y = 14.5;
    const motherRingMat = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: { uTime: u.uTime, uBass: u.uBass, uBeat: u.uBeat, uPalPrimary: u.uPalPrimary, uPalAccent: u.uPalAccent },
      vertexShader: `
        varying vec3 vLPos;
        void main() {
          vLPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBass;
        uniform float uBeat;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalAccent;
        varying vec3 vLPos;
        void main() {
          float ang = atan(vLPos.y, vLPos.x);
          float pulse = step(0.32, fract(ang / 6.2831853 * 12.0 + uTime * 0.4));
          vec3 col = mix(uPalPrimary, uPalAccent, pulse) * (0.65 + uBass * 0.7 + uBeat * 0.55);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const motherRingOuter = new THREE.Mesh(new THREE.TorusGeometry(30, 1.15, 8, 40), motherRingMat);
    motherRingOuter.rotation.x = Math.PI / 2 - 0.16;
    const motherRingInner = new THREE.Mesh(new THREE.TorusGeometry(23, 0.9, 8, 36), motherRingMat);
    motherRingInner.rotation.x = Math.PI / 2 + 0.18;
    const motherCoreMat = new THREE.MeshBasicMaterial({ color: 0x00f5ff });
    const motherCore = new THREE.Mesh(new THREE.OctahedronGeometry(6.8, 1), motherCoreMat);
    motherCore.position.y = -4.2;
    mothershipGroup.add(motherBody, motherDeck, motherSpire, motherRingOuter, motherRingInner, motherCore);
    mothershipGroup.visible = false;
    scene.add(mothershipGroup);

    // Cosmic Bioluminescent Leviathan (winged celestial serpent with GPU undulating fins & tail)
    const leviathanGroup = new THREE.Group();
    const levShaderMat = new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: u.uTime,
        uMid: u.uMid,
        uBeat: u.uBeat,
        uBio: u.uBio,
        uPalPrimary: u.uPalPrimary,
        uPalSecondary: u.uPalSecondary,
        uPalAccent: u.uPalAccent
      },
      vertexShader: `
        uniform float uTime;
        uniform float uMid;
        uniform float uBio;
        varying vec3 vLPos;
        varying float vWing;
        void main() {
          vec3 p = position;
          float spanX = abs(p.x) / 36.0;
          float swim = sin(p.z * 0.11 - uTime * 2.2) * (1.5 + spanX * 4.2) * (1.0 + uBio * 0.65 + uMid * 0.35);
          p.y += swim;
          vLPos = p;
          vWing = spanX;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBeat;
        uniform float uBio;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec3 vLPos;
        varying float vWing;
        void main() {
          float wave = 0.5 + 0.5 * sin(vLPos.z * 0.28 - uTime * 3.5);
          vec3 bodyCol = mix(uPalSecondary * 0.55, uPalPrimary, wave);
          vec3 edgeCol = mix(uPalAccent, vec3(1.0), 0.25);
          vec3 col = mix(bodyCol, edgeCol, pow(max(0.0001, vWing), 1.4)) * (0.75 + uBeat * 0.45 + uBio * 0.75);
          float alpha = clamp(0.62 + vWing * 0.35 + uBio * 0.25, 0.0, 0.96);
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
    const levBodyGeo = new THREE.ConeGeometry(5.5, 42, 10);
    levBodyGeo.rotateX(Math.PI / 2);
    const levBody = new THREE.Mesh(levBodyGeo, levShaderMat);
    levBody.frustumCulled = false;
    const levWingGeo = new THREE.PlaneGeometry(68, 22, 18, 6);
    levWingGeo.rotateX(-Math.PI / 2);
    const levWing = new THREE.Mesh(levWingGeo, levShaderMat);
    levWing.position.z = -3;
    levWing.frustumCulled = false;
    const levTailGeo = new THREE.PlaneGeometry(10, 38, 6, 14);
    levTailGeo.rotateX(-Math.PI / 2);
    const levTail = new THREE.Mesh(levTailGeo, levShaderMat);
    levTail.position.z = 24;
    levTail.frustumCulled = false;
    const levEyeMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    const levEyeL = new THREE.Mesh(new THREE.SphereGeometry(0.95, 8, 8), levEyeMat);
    levEyeL.position.set(-2.6, 1.4, -14);
    const levEyeR = new THREE.Mesh(new THREE.SphereGeometry(0.95, 8, 8), levEyeMat);
    levEyeR.position.set(2.6, 1.4, -14);
    leviathanGroup.add(levBody, levWing, levTail, levEyeL, levEyeR);
    leviathanGroup.visible = false;
    scene.add(leviathanGroup);

    // ------------------------------------------------------------------------
    // 7. DEEP HORIZON SECTOR LANDMARKS (r = 195..370 relative to curve, 4 sectors)
    // ------------------------------------------------------------------------
    // Sector 0: Nebulosa Aurora — Giant Gas Planet w/ multi-band rings + 2 icy moons
    const sector0Group = new THREE.Group();
    const gasPlanetMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: u.uTime,
        uBass: u.uBass,
        uBeat: u.uBeat,
        uChroma: u.uChroma,
        uPalPrimary: u.uPalPrimary,
        uPalSecondary: u.uPalSecondary,
        uPalAccent: u.uPalAccent
      },
      vertexShader: `
        varying vec3 vLPos;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        void main() {
          vLPos = normalize(position);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBass;
        uniform float uBeat;
        uniform float uChroma;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec3 vLPos;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        ${VORTEX_GLSL_COMMON}
        void main() {
          vec3 nrm = normalize(vWorldNormal);
          vec3 vdir = normalize(cameraPosition - vWorldPos);
          vec3 ldir = normalize(vec3(0.68, 0.52, 0.48));
          float diff = clamp(dot(nrm, ldir), 0.05, 1.0);
          float fres = pow(max(0.0001, 1.0 - abs(dot(nrm, vdir))), 2.6);

          float swirl = vNoise2D(vec2(vLPos.x * 4.5 + uTime * 0.08, vLPos.y * 8.0));
          float bands = 0.5 + 0.5 * sin(vLPos.y * 22.0 + swirl * 3.5);
          vec3 bandCol = mix(uPalPrimary * 0.72, mix(uPalSecondary, uPalAccent, 0.45), bands);
          vec3 col = bandCol * (0.28 + diff * 0.85) + uPalAccent * fres * (0.55 + uBass * 0.35 + uBeat * 0.35 + uChroma * 0.25);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const gasPlanet = new THREE.Mesh(new THREE.SphereGeometry(56, 36, 28), gasPlanetMat);
    const gasRingPivot = new THREE.Group();
    const gasRingMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { uTime: u.uTime, uBeat: u.uBeat, uPalPrimary: u.uPalPrimary, uPalAccent: u.uPalAccent },
      vertexShader: `
        varying vec3 vPos;
        void main() {
          vPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uBeat;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalAccent;
        varying vec3 vPos;
        void main() {
          float r = clamp((length(vPos.xy) - 68.0) / 50.0, 0.0, 1.0);
          float edge = smoothstep(0.0, 0.12, r) * (1.0 - smoothstep(0.84, 1.0, r));
          float gap = smoothstep(0.04, 0.10, abs(r - 0.58));
          float fine = 0.55 + 0.45 * sin(r * 62.0);
          vec3 col = mix(uPalPrimary, uPalAccent, r) * (0.78 + uBeat * 0.35);
          float a = clamp(edge * gap * fine * 0.76, 0.0, 0.85);
          gl_FragColor = vec4(col, a);
        }
      `
    });
    const gasRingMesh = new THREE.Mesh(new THREE.RingGeometry(68, 118, 72), gasRingMat);
    gasRingMesh.rotation.x = Math.PI / 2 - 0.26;
    gasRingPivot.add(gasRingMesh);
    const moonMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.78, flatShading: true });
    const moonA = new THREE.Mesh(new THREE.IcosahedronGeometry(11, 2), moonMat);
    moonA.position.set(132, 34, -18);
    const moonB = new THREE.Mesh(new THREE.IcosahedronGeometry(7.5, 1), moonMat);
    moonB.position.set(-118, -38, 22);
    sector0Group.add(gasPlanet, gasRingPivot, moonA, moonB);
    scene.add(sector0Group);

    // Sector 1: Cinturón Asteroides — 2 Huge Fractured Planetoids w/ bass-reactive glowing magma cracks
    const sector1Group = new THREE.Group();
    const planetoidGeo = new THREE.IcosahedronGeometry(36, 2);
    const pAttr1 = planetoidGeo.attributes.position;
    for (let v = 0; v < pAttr1.count; v++) {
      const vx = pAttr1.getX(v);
      const vy = pAttr1.getY(v);
      const vz = pAttr1.getZ(v);
      const dMul = 0.82 + 0.18 * Math.sin(vx * 0.18 + vy * 0.21) * Math.cos(vz * 0.19);
      pAttr1.setXYZ(v, vx * dMul, vy * dMul, vz * dMul);
    }
    planetoidGeo.computeVertexNormals();
    const planetoidMat = new THREE.ShaderMaterial({
      uniforms: { uBass: u.uBass, uBeat: u.uBeat, uPalPrimary: u.uPalPrimary, uPalAccent: u.uPalAccent },
      vertexShader: `
        varying vec3 vLPos;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        void main() {
          vLPos = position;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uBass;
        uniform float uBeat;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalAccent;
        varying vec3 vLPos;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        void main() {
          vec3 nrm = normalize(vWorldNormal);
          vec3 vdir = normalize(cameraPosition - vWorldPos);
          float diff = clamp(dot(nrm, normalize(vec3(0.55, 0.72, 0.4))), 0.08, 1.0);
          float rim = pow(max(0.0001, 1.0 - abs(dot(nrm, vdir))), 2.2);
          float crack = smoothstep(0.70, 0.94, abs(sin(vLPos.x * 0.16 + vLPos.y * 0.14) * cos(vLPos.z * 0.18)));
          vec3 base = vec3(0.11, 0.10, 0.14) * diff;
          vec3 lava = mix(vec3(1.0, 0.34, 0.06), uPalAccent, 0.35) * crack * (0.75 + uBass * 1.15 + uBeat * 0.65);
          vec3 col = base + lava + uPalPrimary * rim * 0.45;
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const planetoidA = new THREE.Mesh(planetoidGeo, planetoidMat);
    planetoidA.position.set(-145, 24, -40);
    const planetoidB = new THREE.Mesh(planetoidGeo, planetoidMat);
    planetoidB.scale.setScalar(0.74);
    planetoidB.position.set(148, -28, -95);
    sector1Group.add(planetoidA, planetoidB);
    sector1Group.visible = false;
    scene.add(sector1Group);

    // Sector 2: Horizonte de Eventos — Monumental Black Hole + Accretion Disk + 3 Alien Megastructure Rings
    const sector2Group = new THREE.Group();
    const bhCore = new THREE.Mesh(new THREE.SphereGeometry(34, 32, 24), new THREE.MeshBasicMaterial({ color: 0x000000 }));
    const bhPhotonMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uBeat: u.uBeat, uPalAccent: u.uPalAccent, uPalPrimary: u.uPalPrimary },
      vertexShader: `
        varying vec3 vWPos;
        varying vec3 vWNrm;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWPos = wp.xyz;
          vWNrm = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uBeat;
        uniform vec3 uPalAccent;
        uniform vec3 uPalPrimary;
        varying vec3 vWPos;
        varying vec3 vWNrm;
        void main() {
          vec3 vdir = normalize(cameraPosition - vWPos);
          float rim = pow(max(0.0001, 1.0 - abs(dot(normalize(vWNrm), vdir))), 3.4);
          vec3 col = mix(uPalPrimary, uPalAccent, rim) * rim * (1.25 + uBeat * 0.85);
          gl_FragColor = vec4(col, clamp(rim, 0.0, 0.92));
        }
      `
    });
    const bhPhotonShell = new THREE.Mesh(new THREE.SphereGeometry(36.8, 32, 24), bhPhotonMat);
    const accretionMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: u.uTime,
        uBass: u.uBass,
        uBeat: u.uBeat,
        uPalPrimary: u.uPalPrimary,
        uPalSecondary: u.uPalSecondary,
        uPalAccent: u.uPalAccent
      },
      vertexShader: `
        varying vec3 vPos;
        void main() {
          vPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBass;
        uniform float uBeat;
        uniform vec3 uPalPrimary;
        uniform vec3 uPalSecondary;
        uniform vec3 uPalAccent;
        varying vec3 vPos;
        ${VORTEX_GLSL_COMMON}
        void main() {
          float rad = length(vPos.xy);
          float rNorm = clamp((rad - 36.0) / 86.0, 0.0, 1.0);
          float edge = smoothstep(0.0, 0.14, rNorm) * (1.0 - smoothstep(0.75, 1.0, rNorm));
          float ang = atan(vPos.y, vPos.x);
          float swirl = vNoise2D(vec2(rad * 0.18, ang * 2.5 - uTime * (2.6 - rNorm * 1.4)));
          float plasma = smoothstep(0.22, 0.88, swirl + (1.0 - rNorm) * 0.45);
          float doppler = 0.72 + 0.38 * cos(ang + 0.8);
          vec3 col = mix(uPalAccent, mix(uPalPrimary, uPalSecondary, rNorm), rNorm);
          float a = clamp(edge * plasma * doppler * (0.68 + uBass * 0.42 + uBeat * 0.38), 0.0, 0.92);
          gl_FragColor = vec4(col * a * 1.25, a);
        }
      `
    });
    const accretionDisk = new THREE.Mesh(new THREE.RingGeometry(36, 122, 80), accretionMat);
    accretionDisk.rotation.x = Math.PI / 2 - 0.24;
    const bhWarpArc = new THREE.Mesh(new THREE.RingGeometry(36, 56, 64), accretionMat);
    bhWarpArc.rotation.y = 0.18;

    const megaRingsPivot = new THREE.Group();
    const megaBodyMat = new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.35, metalness: 0.88 });
    const megaRings = [];
    for (let mr = 0; mr < 3; mr++) {
      const rg = new THREE.Group();
      const baseRing = new THREE.Mesh(new THREE.TorusGeometry(62 + mr * 18, 1.35, 8, 48), megaBodyMat);
      const glyphRing = new THREE.Mesh(new THREE.TorusGeometry(62 + mr * 18, 1.48, 8, 48), motherRingMat);
      rg.add(baseRing, glyphRing);
      rg.rotation.set(0.38 + mr * 0.45, mr * 0.6, 0.22 * mr);
      megaRingsPivot.add(rg);
      megaRings.push(rg);
    }
    sector2Group.add(bhCore, bhPhotonShell, accretionDisk, bhWarpArc, megaRingsPivot);
    sector2Group.visible = false;
    scene.add(sector2Group);

    // Sector 3: Sistema Binario & Jardín Estelar — Twin Binary Suns + Crystalline Planet + Constellations + Spores
    const sector3Group = new THREE.Group();
    const sunShaderMatA = new THREE.ShaderMaterial({
      uniforms: { uTime: u.uTime, uBass: u.uBass, uBeat: u.uBeat, uColA: { value: new THREE.Color(0xfef08a) }, uColB: { value: new THREE.Color(0xf97316) }, uPalAccent: u.uPalAccent },
      vertexShader: `
        varying vec3 vLPos;
        varying vec3 vWPos;
        varying vec3 vWNrm;
        void main() {
          vLPos = normalize(position);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWPos = wp.xyz;
          vWNrm = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uBass;
        uniform float uBeat;
        uniform vec3 uColA;
        uniform vec3 uColB;
        uniform vec3 uPalAccent;
        varying vec3 vLPos;
        varying vec3 vWPos;
        varying vec3 vWNrm;
        ${VORTEX_GLSL_COMMON}
        void main() {
          float n = vFbm4(vLPos.xy * 4.5 + vec2(uTime * 0.25, -uTime * 0.2));
          float fres = pow(max(0.0001, 1.0 - abs(dot(normalize(vWNrm), normalize(cameraPosition - vWPos)))), 2.0);
          vec3 col = mix(uColB, uColA, n) * (1.1 + uBass * 0.45 + uBeat * 0.35) + uPalAccent * fres * 0.55;
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const sunShaderMatB = sunShaderMatA.clone();
    sunShaderMatB.uniforms = {
      uTime: u.uTime, uBass: u.uBass, uBeat: u.uBeat,
      uColA: { value: new THREE.Color(0xf472b6) }, uColB: { value: new THREE.Color(0x06b6d4) },
      uPalAccent: u.uPalAccent
    };
    const binaryOrbitPivot = new THREE.Group();
    const sunPrimary = new THREE.Mesh(new THREE.SphereGeometry(28, 28, 20), sunShaderMatA);
    sunPrimary.position.set(-48, 12, 0);
    const sunPrimaryHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTexture, color: 0xfde047, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    sunPrimaryHalo.scale.set(130, 130, 1);
    sunPrimary.add(sunPrimaryHalo);

    const sunCompanion = new THREE.Mesh(new THREE.SphereGeometry(19, 24, 18), sunShaderMatB);
    sunCompanion.position.set(52, -10, 18);
    const sunCompHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTexture, color: 0xf472b6, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    sunCompHalo.scale.set(95, 95, 1);
    sunCompanion.add(sunCompHalo);
    binaryOrbitPivot.add(sunPrimary, sunCompanion);

    const crystalPlanet = new THREE.Mesh(new THREE.SphereGeometry(40, 32, 24), gasPlanetMat);
    crystalPlanet.position.set(-135, -34, 48);
    const crystalRing = new THREE.Mesh(new THREE.RingGeometry(50, 74, 56), gasRingMat);
    crystalRing.rotation.x = Math.PI / 2 - 0.3;
    crystalPlanet.add(crystalRing);

    // Constellations wireframe
    const constPts = [];
    for (let cs = 0; cs < 14; cs++) {
      const ax = (Math.random() - 0.5) * 320;
      const ay = (Math.random() - 0.5) * 180;
      const az = (Math.random() - 0.5) * 120;
      constPts.push(ax, ay, az, ax + (Math.random() - 0.5) * 75, ay + (Math.random() - 0.5) * 65, az + (Math.random() - 0.5) * 35);
    }
    const constGeo = new THREE.BufferGeometry();
    constGeo.setAttribute('position', new THREE.Float32BufferAttribute(constPts, 3));
    const constMat = new THREE.LineBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending });
    const constellations = new THREE.LineSegments(constGeo, constMat);

    // Bioluminescent spore stream linked to Bio-Input & Chroma
    const sporeCount = 420;
    const sporePos = new Float32Array(sporeCount * 3);
    const sporeSeed = new Float32Array(sporeCount);
    for (let sp = 0; sp < sporeCount; sp++) {
      sporePos[sp * 3] = (Math.random() - 0.5) * 240;
      sporePos[sp * 3 + 1] = (Math.random() - 0.5) * 140;
      sporePos[sp * 3 + 2] = (Math.random() - 0.5) * 160;
      sporeSeed[sp] = Math.random();
    }
    const sporeGeo = new THREE.BufferGeometry();
    sporeGeo.setAttribute('position', new THREE.BufferAttribute(sporePos, 3));
    sporeGeo.setAttribute('aSeed', new THREE.BufferAttribute(sporeSeed, 1));
    const sporeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: u.uTime, uBio: u.uBio, uChroma: u.uChroma, uPalAccent: u.uPalAccent, uPalSecondary: u.uPalSecondary },
      vertexShader: `
        attribute float aSeed;
        uniform float uTime;
        uniform float uBio;
        varying float vSeed;
        void main() {
          vSeed = aSeed;
          vec3 p = position;
          p.y += sin(uTime * 1.4 + aSeed * 18.0) * (6.0 + uBio * 10.0);
          vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp((3.2 + uBio * 4.5) * (120.0 / max(20.0, -mvPos.z)), 2.0, 12.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uBio;
        uniform float uChroma;
        uniform vec3 uPalAccent;
        uniform vec3 uPalSecondary;
        varying float vSeed;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r2 = dot(c, c);
          if (r2 > 0.25) discard;
          float s = smoothstep(0.25, 0.02, r2);
          vec3 col = mix(uPalSecondary, uPalAccent, clamp(vSeed + uChroma * 0.3, 0.0, 1.0));
          float a = s * (0.48 + uBio * 0.52);
          gl_FragColor = vec4(col * a, a);
        }
      `
    });
    const bioSpores = new THREE.Points(sporeGeo, sporeMat);
    bioSpores.frustumCulled = false;

    sector3Group.add(binaryOrbitPivot, crystalPlanet, constellations, bioSpores);
    sector3Group.visible = false;
    scene.add(sector3Group);

    // ------------------------------------------------------------------------
    // 8. FIRST-PERSON AEROSPACE EVA HELMET HUD (Isolated hudScene, fog:false, >90% clear center, VORTEX safe area)
    // ------------------------------------------------------------------------
    const hudScene = new THREE.Scene();
    hudScene.fog = null;
    const astronautHudGroup = new THREE.Group();
    hudScene.add(astronautHudGroup);

    // Octagonal Faceted EVA Helmet Visor Perimeter (>90% center totally clear, distinct from Ocean diver oval)
    const helmetCanvas = document.createElement('canvas');
    helmetCanvas.width = 512;
    helmetCanvas.height = 512;
    const hCtx = helmetCanvas.getContext('2d');
    hCtx.clearRect(0, 0, 512, 512);
    const drawOctagon = (ctx, m, ch) => {
      ctx.beginPath();
      ctx.moveTo(m + ch, m);
      ctx.lineTo(512 - m - ch, m);
      ctx.lineTo(512 - m, m + ch);
      ctx.lineTo(512 - m, 512 - m - ch);
      ctx.lineTo(512 - m - ch, 512 - m);
      ctx.lineTo(m + ch, 512 - m);
      ctx.lineTo(m, 512 - m - ch);
      ctx.lineTo(m, m + ch);
      ctx.closePath();
    };
    hCtx.save();
    hCtx.beginPath();
    hCtx.rect(0, 0, 512, 512);
    hCtx.moveTo(14 + 86, 14);
    hCtx.lineTo(14, 14 + 86);
    hCtx.lineTo(14, 512 - 14 - 86);
    hCtx.lineTo(14 + 86, 512 - 14);
    hCtx.lineTo(512 - 14 - 86, 512 - 14);
    hCtx.lineTo(512 - 14, 512 - 14 - 86);
    hCtx.lineTo(512 - 14, 14 + 86);
    hCtx.lineTo(512 - 14 - 86, 14);
    hCtx.closePath();
    hCtx.fillStyle = 'rgba(4, 8, 16, 0.94)';
    hCtx.fill('evenodd');
    hCtx.restore();

    // Inner chamfered titanium visor gasket & solar-gold + cyan aerospace bevel lines
    drawOctagon(hCtx, 14, 86);
    hCtx.strokeStyle = 'rgba(251, 191, 36, 0.36)';
    hCtx.lineWidth = 4.0;
    hCtx.stroke();
    drawOctagon(hCtx, 22, 82);
    hCtx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
    hCtx.lineWidth = 1.6;
    hCtx.stroke();

    // Subtle EVA corner registration brackets (strictly on outer rim)
    hCtx.strokeStyle = 'rgba(226, 232, 240, 0.32)';
    hCtx.lineWidth = 2;
    [[54, 54], [458, 54], [54, 458], [458, 458]].forEach(([rx, ry]) => {
      hCtx.beginPath();
      hCtx.arc(rx, ry, 5, 0, Math.PI * 2);
      hCtx.stroke();
    });

    const visorTex = new THREE.CanvasTexture(helmetCanvas);
    const visorMat = new THREE.MeshBasicMaterial({
      map: visorTex,
      transparent: true,
      opacity: 0.94,
      depthTest: false,
      depthWrite: false,
      fog: false
    });
    const visorPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.68, 1.54), visorMat);
    visorPlane.position.set(0, 0, -1.16);
    visorPlane.renderOrder = 10;
    astronautHudGroup.add(visorPlane);

    // Subtle holographic solar/cyan visor chamfer edge glints (top-left & top-right octagonal bevels)
    const evaGlintMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      fog: false
    });
    const evaGlintL = new THREE.Mesh(new THREE.PlaneGeometry(0.012, 0.44), evaGlintMat);
    evaGlintL.position.set(-1.02, 0.50, -1.14);
    evaGlintL.rotation.z = -0.88;
    evaGlintL.renderOrder = 10;
    const evaGlintR = new THREE.Mesh(new THREE.PlaneGeometry(0.012, 0.44), evaGlintMat);
    evaGlintR.position.set(1.02, 0.50, -1.14);
    evaGlintR.rotation.z = 0.88;
    evaGlintR.renderOrder = 10;
    astronautHudGroup.add(evaGlintL, evaGlintR);

    // Holographic Artificial Horizon / Pitch Ladder (peripheral scales, zero central blockage)
    const pitchVerts = [];
    for (let r = -2; r <= 2; r++) {
      const py = r * 0.09;
      const tickW = r === 0 ? 0.085 : 0.048;
      pitchVerts.push(-0.56, py, 0, -0.56 + tickW, py, 0);
      pitchVerts.push(0.56, py, 0, 0.56 - tickW, py, 0);
      if (r !== 0) {
        pitchVerts.push(-0.56, py, 0, -0.56, py - Math.sign(r) * 0.018, 0);
        pitchVerts.push(0.56, py, 0, 0.56, py - Math.sign(r) * 0.018, 0);
      }
    }
    pitchVerts.push(-0.58, -0.20, 0, -0.58, 0.20, 0, 0.58, -0.20, 0, 0.58, 0.20, 0);
    const pitchGeo = new THREE.BufferGeometry();
    pitchGeo.setAttribute('position', new THREE.Float32BufferAttribute(pitchVerts, 3));
    const pitchMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.52,
      depthTest: false,
      depthWrite: false,
      fog: false
    });
    const pitchLadderGroup = new THREE.Group();
    pitchLadderGroup.position.set(0, 0, -1.12);
    const pitchLines = new THREE.LineSegments(pitchGeo, pitchMat);
    pitchLines.renderOrder = 11;
    pitchLadderGroup.add(pitchLines);
    astronautHudGroup.add(pitchLadderGroup);

    // 3D Orbital Wireframe Globe Indicator (Upper-Right safe area — replaces Ocean's 2D circular sonar)
    const orbitalGlobeGroup = new THREE.Group();
    orbitalGlobeGroup.position.set(0.80, 0.32, -1.12);
    const globeWireMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.40,
      depthTest: false,
      depthWrite: false,
      fog: false
    });
    const globeWire = new THREE.LineSegments(
      new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(0.074, 1)),
      globeWireMat
    );
    globeWire.renderOrder = 11;
    const globeOrbitMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.78,
      depthTest: false,
      depthWrite: false,
      fog: false
    });
    const globeOrbitRing = new THREE.Mesh(new THREE.TorusGeometry(0.098, 0.0022, 6, 36), globeOrbitMat);
    globeOrbitRing.rotation.set(1.15, 0.35, 0);
    globeOrbitRing.renderOrder = 11;
    const globeVecArrow = new THREE.Mesh(
      new THREE.ConeGeometry(0.0085, 0.024, 6),
      new THREE.MeshBasicMaterial({ color: 0xc8f6ff, transparent: true, opacity: 0.92, depthTest: false, depthWrite: false, fog: false })
    );
    globeVecArrow.position.set(0, 0.098, 0);
    globeVecArrow.rotation.x = -Math.PI / 2;
    globeVecArrow.renderOrder = 11;
    globeOrbitRing.add(globeVecArrow);

    const orbDotMatL = new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, fog: false });
    const orbDotLandmark = new THREE.Mesh(new THREE.SphereGeometry(0.0075, 8, 8), orbDotMatL);
    orbDotLandmark.renderOrder = 12;
    const orbDotMatU = new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, fog: false });
    const orbDotUfo = new THREE.Mesh(new THREE.SphereGeometry(0.0068, 8, 8), orbDotMatU);
    orbDotUfo.visible = false;
    orbDotUfo.renderOrder = 12;
    const orbDotMatE = new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, fog: false });
    const orbDotEntity = new THREE.Mesh(new THREE.SphereGeometry(0.0072, 8, 8), orbDotMatE);
    orbDotEntity.visible = false;
    orbDotEntity.renderOrder = 12;
    orbitalGlobeGroup.add(globeWire, globeOrbitRing, orbDotLandmark, orbDotUfo, orbDotEntity);
    astronautHudGroup.add(orbitalGlobeGroup);

    // Minimalist Top EVA Mission Header (EVA-01 // SECTOR // VEL // BPM, clears left dock & top bar)
    const evaHeaderCanvas = document.createElement('canvas');
    evaHeaderCanvas.width = 600;
    evaHeaderCanvas.height = 54;
    const evaHeaderCtx = evaHeaderCanvas.getContext('2d');
    const evaHeaderTex = new THREE.CanvasTexture(evaHeaderCanvas);
    const evaHeaderMat = new THREE.MeshBasicMaterial({
      map: evaHeaderTex,
      transparent: true,
      opacity: 0.94,
      depthTest: false,
      depthWrite: false,
      fog: false
    });
    const evaHeaderPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.076), evaHeaderMat);
    evaHeaderPlane.position.set(0.06, 0.522, -1.12);
    evaHeaderPlane.renderOrder = 11;
    astronautHudGroup.add(evaHeaderPlane);

    // Angled Holographic Spectral Monitor (diagonal FFT spectrum16 + BIO-SYNC readout in lower-right safe area)
    const fftGroup = new THREE.Group();
    fftGroup.position.set(0.44, -0.435, -1.12);
    fftGroup.rotation.z = -0.14;
    const fftBgMat = new THREE.MeshBasicMaterial({ color: 0x040b18, transparent: true, opacity: 0.62, depthTest: false, depthWrite: false, fog: false });
    const fftBg = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.076), fftBgMat);
    const fftFrameMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72, depthTest: false, depthWrite: false, fog: false });
    const fftFrame = new THREE.Mesh(new THREE.PlaneGeometry(0.284, 0.003), fftFrameMat);
    fftFrame.position.y = -0.039;
    fftGroup.add(fftBg, fftFrame);
    const fftBars = [];
    const fftBarGeo = new THREE.PlaneGeometry(0.0095, 0.058);
    fftBarGeo.translate(0, 0.029, 0);
    for (let fb = 0; fb < 16; fb++) {
      const bar = new THREE.Mesh(
        fftBarGeo,
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.90, depthTest: false, depthWrite: false, fog: false })
      );
      bar.position.set(-0.118 + fb * 0.0158, -0.033, 0.002);
      bar.scale.y = 0.16;
      fftGroup.add(bar);
      fftBars.push(bar);
    }
    astronautHudGroup.add(fftGroup);

    const bioCanvas = document.createElement('canvas');
    bioCanvas.width = 320;
    bioCanvas.height = 128;
    const bioCtx = bioCanvas.getContext('2d');
    const bioTex = new THREE.CanvasTexture(bioCanvas);
    const bioMat = new THREE.MeshBasicMaterial({
      map: bioTex,
      transparent: true,
      opacity: 0.94,
      depthTest: false,
      depthWrite: false,
      fog: false
    });
    const bioPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 0.14), bioMat);
    bioPlane.position.set(0.80, -0.425, -1.12);
    bioPlane.renderOrder = 11;
    astronautHudGroup.add(bioPlane);

    const sectorGroups = [sector0Group, sector1Group, sector2Group, sector3Group];
    const applyCosmosSector = (nextIdx) => {
      const idx = Math.max(0, Math.min(3, nextIdx | 0));
      for (let i = 0; i < sectorGroups.length; i++) {
        sectorGroups[i].visible = (i === idx);
      }
      w.currentSectorIndex = idx;
      w.sectorTimer = 0;
    };

    const w = {
      scene,
      hudScene,
      hudVisible: true,
      skyDome,
      baseFogDensity,
      biomeFogColor,
      biomeFogColors,
      hemi,
      keyLight,
      rimLight,
      sampleSpaceCurve,
      uSpaceTravelZ,
      uCurveX1,
      uCurveX2,
      uCurveY1,
      uCurveY2,
      travelZ: 0,
      curveX1: 0,
      curveX2: 0,
      curveY1: 0,
      curveY2: 0,
      _curveScratch: { x: 0, y: 0 },
      _landmarkPos0: { x: 0, z: -260 },
      _landmarkPos1: { x: 0, z: -300 },
      auroraSlots,
      starDust,
      asteroidBelt,
      asteroidData,
      satellites,
      ufoSquad,
      ufoTimer: 4.5,
      droneGroup,
      droneActive: false,
      droneTimer: 11.0,
      droneZ: -250,
      droneAngle: 0.5,
      droneRadius: 56,
      comets,
      cometTimer: 8.5,
      friendlyUfoGroup,
      friendlyLedMat,
      uFriendlyFlash,
      alienHeadPivot,
      alienEyeL,
      alienEyeR,
      alienShoulderPivot,
      alienElbowPivot,
      fWarpStreak,
      friendlyUfoState: 'idle',
      friendlyUfoPhase: 0,
      friendlyUfoSide: 1,
      friendlyUfoTimer: 20.0,
      mothershipGroup,
      motherRingOuter,
      motherRingInner,
      motherCore,
      leviathanGroup,
      entityActive: false,
      entityType: 0, // 0 = Mothership, 1 = Leviathan
      entityTimer: 9.0,
      entityZ: -340,
      entitySide: -1,
      entityRadius: 142,
      entityY: 18,
      sectorGroups,
      sector0Group,
      gasPlanet,
      gasRingPivot,
      sector1Group,
      planetoidA,
      planetoidB,
      sector2Group,
      accretionDisk,
      megaRingsPivot,
      megaRings,
      sector3Group,
      binaryOrbitPivot,
      sunPrimary,
      sunCompanion,
      crystalPlanet,
      constellations,
      astronautHudGroup,
      visorMat,
      evaGlintMat,
      pitchLadderGroup,
      pitchMat,
      orbitalGlobeGroup,
      globeWire,
      globeWireMat,
      globeOrbitRing,
      globeOrbitMat,
      orbDotLandmark,
      orbDotUfo,
      orbDotEntity,
      evaHeaderCanvas,
      evaHeaderCtx,
      evaHeaderTex,
      fftBars,
      fftFrameMat,
      bioCanvas,
      bioCtx,
      bioTex,
      hudRedrawAccum: 1.0,
      currentSectorIndex: 0,
      sectorTimer: 0,
      scanBurst: 0,
      onBiomeChange: (nextIdx) => applyCosmosSector(nextIdx)
    };
    applyCosmosSector(0);
    return w;
  }

  _updateCathedralWorld(w, dt, audio, P, audioEnergy, bpmPhase) {
    const u = this.sharedUniforms;
    if (w.scanBurst > 0.001) {
      w.scanBurst = Math.max(0, w.scanBurst - dt * 1.4);
    }

    // Automatic progression across the 4 Cosmic Sectors (~55s) + Bio-fog smooth blend
    w.sectorTimer = (w.sectorTimer || 0) + dt;
    if (w.sectorTimer >= 55.0) {
      this.cycleBiome(false);
    }
    const sIdx = w.currentSectorIndex || 0;
    if (w.biomeFogColor && w.biomeFogColors) {
      this._colorA.setHex(w.biomeFogColors[sIdx]);
      w.biomeFogColor.lerp(this._colorA, 1.0 - Math.exp(-3.2 * dt));
    }
    this._updateWorldAtmosphere(w, audio, dt);

    // 1. Curved space voyage trajectory + particle travel wrap (speed controlled by Speed + Bass)
    const spaceSpeed = 24.0 + P.speed * 58.0 + audio.bass * 18.0 + (w.scanBurst || 0) * 14.0;
    w.travelZ += spaceSpeed * dt;
    w.uSpaceTravelZ.value = w.travelZ;

    const pPhase = w.travelZ * 0.0017;
    w.curveX1 = Math.sin(pPhase * 0.58) * 0.62 + Math.sin(pPhase * 0.23 + 0.9) * 0.34;
    w.curveX2 = Math.cos(pPhase * 0.88 + 0.4) * 0.52;
    w.curveY1 = Math.sin(pPhase * 0.44 + 1.2) * 0.50 + Math.cos(pPhase * 0.21) * 0.24;
    w.curveY2 = Math.sin(pPhase * 0.74 + 2.0) * 0.42;

    w.uCurveX1.value = w.curveX1;
    w.uCurveX2.value = w.curveX2;
    w.uCurveY1.value = w.curveY1;
    w.uCurveY2.value = w.curveY2;

    // 2. Flanking 3D Aurora & Nebula Curtains anchored smoothly to curved corridor
    for (let i = 0; i < w.auroraSlots.length; i++) {
      const slot = w.auroraSlots[i];
      const pr = slot.preset;
      const b = w.sampleSpaceCurve(pr.z, w._curveScratch);
      slot.mesh.position.set(b.x + pr.relX, b.y + pr.relY, pr.z);
    }

    // 3. Near Space: 140 Instanced Asteroids strictly at r >= 23 around sampleSpaceCurve(z)
    const dummy = this._dummy;
    const astData = w.asteroidData;
    const astBelt = w.asteroidBelt;
    const beltBoost = sIdx === 1 ? 1.26 : 0.86;
    for (let i = 0; i < astData.length; i++) {
      const a = astData[i];
      a.z += spaceSpeed * 0.95 * dt;
      if (a.z > 28.0) {
        a.z -= 348.0;
        a.relAngle = Math.random() * Math.PI * 2;
        a.relRadius = 23.0 + Math.random() * 29.0;
      }
      a.rotX += a.spinX * dt;
      a.rotY += a.spinY * dt;
      a.rotZ += a.spinZ * dt;

      const cPos = w.sampleSpaceCurve(a.z, w._curveScratch);
      dummy.position.set(
        cPos.x + Math.cos(a.relAngle) * a.relRadius,
        cPos.y + Math.sin(a.relAngle) * a.relRadius * 0.72,
        a.z
      );
      dummy.rotation.set(a.rotX, a.rotY, a.rotZ);
      dummy.scale.setScalar(a.baseScale * beltBoost);
      dummy.updateMatrix();
      astBelt.setMatrixAt(i, dummy.matrix);
    }
    astBelt.instanceMatrix.needsUpdate = true;

    // 4. Drifting Ancient Satellites (r = 31..42 from curve)
    for (let i = 0; i < w.satellites.length; i++) {
      const s = w.satellites[i];
      s.z += spaceSpeed * 0.72 * dt;
      if (s.z > 26.0) s.z -= 320.0;
      const cPos = w.sampleSpaceCurve(s.z, w._curveScratch);
      s.mesh.position.set(
        cPos.x + Math.cos(s.relAngle) * s.relRadius,
        cPos.y + Math.sin(s.relAngle) * s.relRadius * 0.7,
        s.z
      );
      s.mesh.rotation.x += s.spinSpeed * dt;
      s.mesh.rotation.y += s.spinSpeed * 1.4 * dt;
      s.mesh.visible = (sIdx === 1 || (i % 2 === 0));
    }

    // 5. Stochastic Mid-Space Events: UFO Squadron (cruise -> scan beam -> warp jump) + Drone + Comets
    w.ufoTimer -= dt;
    if (w.ufoTimer <= 0) {
      let anyFree = false;
      for (let i = 0; i < w.ufoSquad.length; i++) {
        if (!w.ufoSquad[i].active) anyFree = true;
      }
      if (anyFree) {
        const formationCount = (Math.random() < 0.55) ? 3 : 1;
        const baseSideAngle = (Math.random() < 0.5 ? 0.25 : Math.PI - 0.25) + (Math.random() - 0.5) * 0.75;
        let spawned = 0;
        for (let i = 0; i < w.ufoSquad.length && spawned < formationCount; i++) {
          const ufo = w.ufoSquad[i];
          if (ufo.active) continue;
          ufo.active = true;
          ufo.state = 'cruise';
          ufo.z = -245 - spawned * 18;
          ufo.relAngle = baseSideAngle + (spawned - 1) * 0.16;
          ufo.relRadius = 60 + spawned * 11;
          ufo.speedMul = 0.65 + Math.random() * 0.25;
          ufo.beamTimer = 2.0 + Math.random() * 3.0;
          ufo.warpTimer = 6.5 + Math.random() * 4.5;
          ufo.warpStreak.visible = false;
          ufo.warpMat.opacity = 0.0;
          ufo.beamMat.uniforms.uBeamAlpha.value = 0.0;
          ufo.group.visible = true;
          spawned++;
        }
        w.ufoTimer = 14.0 + Math.random() * 11.0;
      } else {
        w.ufoTimer = 5.0;
      }
    }

    for (let i = 0; i < w.ufoSquad.length; i++) {
      const ufo = w.ufoSquad[i];
      if (!ufo.active) continue;
      ufo.hoverPhase += dt * 2.1;

      if (ufo.state === 'cruise') {
        ufo.z += spaceSpeed * ufo.speedMul * dt;
        ufo.relAngle += Math.sin(ufo.hoverPhase * 0.4) * 0.12 * dt;
        ufo.beamTimer -= dt;
        if (ufo.beamTimer <= 0 && ufo.z > -185 && ufo.z < -25) {
          ufo.beamMat.uniforms.uBeamAlpha.value = Math.min(1.0, ufo.beamMat.uniforms.uBeamAlpha.value + dt * 2.6);
        } else {
          ufo.beamMat.uniforms.uBeamAlpha.value = Math.max(0.0, ufo.beamMat.uniforms.uBeamAlpha.value - dt * 2.2);
        }
        ufo.warpTimer -= dt;
        if (ufo.warpTimer <= 0 || ufo.z > -18) {
          ufo.state = 'warping';
          ufo.warpStreak.visible = true;
        }
      } else {
        ufo.z -= (190.0 + P.speed * 140.0) * dt;
        ufo.warpMat.opacity = Math.min(0.9, ufo.warpMat.opacity + dt * 5.0);
        ufo.beamMat.uniforms.uBeamAlpha.value = 0.0;
        if (ufo.z < -360) {
          ufo.active = false;
          ufo.group.visible = false;
          ufo.warpStreak.visible = false;
        }
      }

      const cPos = w.sampleSpaceCurve(ufo.z, w._curveScratch);
      ufo.group.position.set(
        cPos.x + Math.cos(ufo.relAngle) * ufo.relRadius + Math.sin(ufo.hoverPhase) * 3.5,
        cPos.y + Math.sin(ufo.relAngle) * ufo.relRadius * 0.55 + Math.cos(ufo.hoverPhase * 1.3) * 2.4,
        ufo.z
      );
      ufo.group.rotation.z = Math.sin(ufo.hoverPhase * 0.6) * 0.16;
      ufo.group.rotation.x = ufo.state === 'warping' ? -0.24 : 0.08;
    }

    // Alien Drone visitor
    if (!w.droneActive) {
      w.droneTimer -= dt;
      if (w.droneTimer <= 0) {
        w.droneActive = true;
        w.droneZ = -240;
        w.droneAngle = Math.random() * Math.PI * 2;
        w.droneRadius = 48 + Math.random() * 18;
        w.droneGroup.visible = true;
        w.droneTimer = 16.0 + Math.random() * 12.0;
      }
    } else {
      w.droneZ += spaceSpeed * 0.85 * dt;
      w.droneAngle += dt * 0.55;
      const cPos = w.sampleSpaceCurve(w.droneZ, w._curveScratch);
      w.droneGroup.position.set(
        cPos.x + Math.cos(w.droneAngle) * w.droneRadius,
        cPos.y + Math.sin(w.droneAngle) * w.droneRadius * 0.62,
        w.droneZ
      );
      w.droneGroup.rotation.y += dt * 1.6;
      w.droneGroup.rotation.x = Math.sin(this.time * 2.4) * 0.25;
      if (w.droneZ > 18) {
        w.droneActive = false;
        w.droneGroup.visible = false;
      }
    }

    // Ionic Comets
    w.cometTimer -= dt;
    if (w.cometTimer <= 0) {
      const slot = w.comets.find(c => !c.active);
      if (slot) {
        slot.active = true;
        slot.z = -290;
        const side = Math.random() < 0.5 ? -1 : 1;
        slot.startX = side * (68 + Math.random() * 28);
        slot.startY = 24 + Math.random() * 34;
        slot.vx = -side * (16 + Math.random() * 12);
        slot.vy = -(8 + Math.random() * 7);
        slot.vz = 58 + Math.random() * 28;
        slot.group.visible = true;
      }
      w.cometTimer = 7.5 + Math.random() * 7.5;
    }
    for (let i = 0; i < w.comets.length; i++) {
      const cm = w.comets[i];
      if (!cm.active) continue;
      cm.startX += cm.vx * dt;
      cm.startY += cm.vy * dt;
      cm.z += cm.vz * dt;
      const cPos = w.sampleSpaceCurve(cm.z, w._curveScratch);
      cm.group.position.set(cPos.x + cm.startX, cPos.y + cm.startY, cm.z);
      cm.group.lookAt(cm.group.position.x + cm.vx, cm.group.position.y + cm.vy, cm.group.position.z + cm.vz);
      if (cm.z > 24) {
        cm.active = false;
        cm.group.visible = false;
      }
    }

    // 5B. Close-Encounter Friendly UFO & Waving Green Alien (Approach 2.5s -> Wave 5.5s -> Warp 1.5s)
    if (w.friendlyUfoState === 'idle') {
      if (!w.entityActive) {
        w.friendlyUfoTimer -= dt;
        if (w.friendlyUfoTimer <= 0) {
          w.friendlyUfoState = 'approach';
          w.friendlyUfoPhase = 0;
          w.friendlyUfoSide = Math.random() < 0.5 ? -1 : 1;
          w.friendlyUfoGroup.visible = true;
          w.fWarpStreak.visible = false;
          w.fWarpStreak.material.opacity = 0;
          w.uFriendlyFlash.value = 0.25;
        }
      }
    } else {
      w.friendlyUfoPhase += dt;
      const side = w.friendlyUfoSide;
      const camX = this.camera.position.x;
      const camY = this.camera.position.y;
      const camZ = this.camera.position.z;
      const hoverX = camX + side * 5.6;
      const hoverY = camY - 0.35 + Math.sin(this.time * 2.1) * 0.14;
      const hoverZ = camZ - 10.6;
      const ph = w.friendlyUfoPhase;

      if (w.friendlyUfoState === 'approach') {
        const t = Math.min(1.0, ph / 2.5);
        const ease = t * t * (3.0 - 2.0 * t);
        const startX = camX + side * 16.5;
        const startY = camY + 2.8;
        const startZ = camZ + 8.0;
        w.friendlyUfoGroup.position.set(
          startX + (hoverX - startX) * ease,
          startY + (hoverY - startY) * ease,
          startZ + (hoverZ - startZ) * ease
        );
        w.friendlyUfoGroup.rotation.set(0.24 * ease, side * -0.58 * ease, side * 0.22 * (1.0 - ease));
        w.alienShoulderPivot.rotation.z = -0.65 + 0.55 * ease;
        w.alienElbowPivot.rotation.z = 0;
        w.alienHeadPivot.rotation.set(0, side * -0.35 * ease, 0);
        w.alienEyeL.scale.y = 1.0;
        w.alienEyeR.scale.y = 1.0;
        w.uFriendlyFlash.value = 0.25 + 0.35 * ease;
        if (t >= 1.0) {
          w.friendlyUfoState = 'wave';
          w.friendlyUfoPhase = 0;
        }
      } else if (w.friendlyUfoState === 'wave') {
        const t = Math.min(1.0, ph / 5.5);
        w.friendlyUfoGroup.position.set(hoverX, hoverY, hoverZ);
        w.friendlyUfoGroup.rotation.set(0.24 + Math.sin(ph * 1.4) * 0.03, side * -0.58, Math.cos(ph * 1.1) * 0.04);

        const raise = Math.min(1.0, ph / 0.45);
        w.alienShoulderPivot.rotation.z = -0.10 + raise * 0.38;
        w.alienElbowPivot.rotation.z = Math.sin(ph * 6.8) * 0.48 * raise;
        w.alienHeadPivot.rotation.set(Math.sin(ph * 2.0) * 0.06, side * -0.35 + Math.sin(ph * 1.8) * 0.08, Math.sin(ph * 2.8) * 0.09);

        const blink = (Math.abs(ph - 2.1) < 0.09 || Math.abs(ph - 4.0) < 0.09) ? 0.16 : 1.0;
        w.alienEyeL.scale.y = blink;
        w.alienEyeR.scale.y = blink;
        w.uFriendlyFlash.value = 0.65 + 0.35 * Math.sin(ph * 8.5);
        if (t >= 1.0) {
          w.friendlyUfoState = 'warp';
          w.friendlyUfoPhase = 0;
          w.fWarpStreak.visible = true;
        }
      } else {
        const t = Math.min(1.0, ph / 1.5);
        const relax = Math.max(0.0, 1.0 - ph / 0.35);
        w.alienShoulderPivot.rotation.z = -0.65 + relax * 0.93;
        w.alienElbowPivot.rotation.z *= relax;
        w.alienHeadPivot.rotation.set(0, side * -0.35 * relax, 0);
        w.alienEyeL.scale.y = 1.0;
        w.alienEyeR.scale.y = 1.0;

        const levelT = Math.min(1.0, ph / 0.35);
        w.friendlyUfoGroup.rotation.set(0.24 * (1.0 - levelT) - 0.10 * levelT, side * -0.58 * (1.0 - levelT), 0);
        const surge = Math.pow(Math.max(0.0, t), 2.3) * 340.0;
        w.friendlyUfoGroup.position.set(hoverX, hoverY, hoverZ - surge);
        w.fWarpStreak.material.opacity = Math.min(0.92, Math.sin(t * Math.PI) * 1.35);
        w.uFriendlyFlash.value = Math.min(1.0, 0.7 + t * 0.3);

        if (t >= 1.0) {
          w.friendlyUfoState = 'idle';
          w.friendlyUfoPhase = 0;
          w.friendlyUfoGroup.visible = false;
          w.fWarpStreak.visible = false;
          w.fWarpStreak.material.opacity = 0;
          w.uFriendlyFlash.value = 0;
          w.friendlyUfoTimer = 55.0 + Math.random() * 40.0;
        }
      }
    }

    // 6. Outer Monumental Lane (r = 128..158): Alternating Alien Mothership & Bioluminescent Cosmic Leviathan
    if (!w.entityActive) {
      if (w.friendlyUfoState === 'idle') {
        w.entityTimer -= dt;
        if (w.entityTimer <= 0 || (audio.rawBass > 0.90 && w.entityTimer < 8.0)) {
          w.entityActive = true;
          w.entityType = (w.entityType + 1) % 2;
          w.entityZ = -355;
          w.entitySide = Math.random() < 0.5 ? -1 : 1;
          w.entityRadius = 132 + Math.random() * 24;
          w.entityY = (Math.random() - 0.35) * 38;
          w.entityTimer = 26.0 + Math.random() * 14.0;
          w.mothershipGroup.visible = (w.entityType === 0);
          w.leviathanGroup.visible = (w.entityType === 1);
        }
      }
    } else {
      w.entityZ += (13.0 + P.speed * 14.0) * dt;
      const cPos = w.sampleSpaceCurve(w.entityZ, w._curveScratch);
      const ex = cPos.x + w.entitySide * w.entityRadius;
      const ey = cPos.y + w.entityY + Math.sin(this.time * 0.7) * 5.0;
      if (w.entityType === 0) {
        w.mothershipGroup.position.set(ex, ey, w.entityZ);
        w.motherRingOuter.rotation.z += dt * 0.48;
        w.motherRingInner.rotation.z -= dt * 0.72;
        w.motherCore.scale.setScalar(1.0 + audio.bass * 0.45 + audio.beatPulse * 0.25);
        w.mothershipGroup.rotation.y = w.entitySide * 0.22;
      } else {
        w.leviathanGroup.position.set(ex, ey, w.entityZ);
        w.leviathanGroup.rotation.y = w.entitySide * -0.18;
        w.leviathanGroup.rotation.z = Math.sin(this.time * 1.1) * 0.10;
      }
      if (w.entityZ > 45) {
        w.entityActive = false;
        w.mothershipGroup.visible = false;
        w.leviathanGroup.visible = false;
      }
    }

    // 7. Deep Horizon Sector Landmarks (r = 195..365 relative to curve + ANGLE/CC11 tilt)
    const rawAngle = (P && P.mirrorAngle !== undefined) ? Number(P.mirrorAngle) : this.morphAngle;
    const angleRad = rawAngle > 1.0 ? (rawAngle * Math.PI / 180.0) : rawAngle * Math.PI * 2.0;

    if (sIdx === 0) {
      const cPos = w.sampleSpaceCurve(-295, w._curveScratch);
      w.sector0Group.position.set(cPos.x + 115, cPos.y + 24, -295);
      w.gasPlanet.rotation.y += dt * 0.06;
      w.gasRingPivot.rotation.set(0.18 * Math.sin(angleRad), angleRad * 0.35, 0.25 * Math.cos(angleRad));
      w._landmarkPos0.x = w.sector0Group.position.x;
      w._landmarkPos0.z = w.sector0Group.position.z;
    } else if (sIdx === 1) {
      const cPos = w.sampleSpaceCurve(-255, w._curveScratch);
      w.sector1Group.position.set(cPos.x, cPos.y, -255);
      w.planetoidA.rotation.y += dt * 0.14;
      w.planetoidB.rotation.y -= dt * 0.18;
      w._landmarkPos0.x = cPos.x - 145;
      w._landmarkPos0.z = -295;
      w._landmarkPos1.x = cPos.x + 148;
      w._landmarkPos1.z = -350;
    } else if (sIdx === 2) {
      const cPos = w.sampleSpaceCurve(-315, w._curveScratch);
      w.sector2Group.position.set(cPos.x - 18, cPos.y + 14, -315);
      w.accretionDisk.rotation.z += dt * (0.28 + audio.bass * 0.35);
      w.megaRingsPivot.rotation.z = angleRad * 0.5;
      for (let mr = 0; mr < w.megaRings.length; mr++) {
        w.megaRings[mr].rotation.y += dt * (mr % 2 === 0 ? 0.18 : -0.22);
      }
      w._landmarkPos0.x = w.sector2Group.position.x;
      w._landmarkPos0.z = w.sector2Group.position.z;
    } else {
      const cPos = w.sampleSpaceCurve(-305, w._curveScratch);
      w.sector3Group.position.set(cPos.x + 28, cPos.y + 18, -305);
      w.binaryOrbitPivot.rotation.z += dt * 0.14;
      w.crystalPlanet.rotation.y += dt * 0.12;
      w.crystalPlanet.children[0].rotation.z = angleRad;
      w._landmarkPos0.x = cPos.x + 28;
      w._landmarkPos0.z = -305;
    }

    // 8. Aerospace EVA Helmet HUD update (fog:false, pitch ladder, 3D orbital globe, EVA header, FFT & BIO-SYNC)
    if (w.astronautHudGroup) {
      w.astronautHudGroup.rotation.z = -this._cosmosRoll * 0.42;
      w.astronautHudGroup.position.x = -this._cosmosHeadYaw * 0.032;
      w.astronautHudGroup.position.y = this._cosmosHeadPitch * 0.032;
    }
    if (w.evaGlintMat) {
      if (u.uPaletteIdx.value < 0.25) {
        w.evaGlintMat.color.setHex(0xfbbf24).lerp(u.uPalAccent.value, 0.32);
      } else {
        w.evaGlintMat.color.copy(u.uPalPrimary.value).lerp(u.uPalAccent.value, 0.45);
      }
      w.evaGlintMat.opacity = 0.16 + audio.mid * 0.12 + this.bioValue * 0.10;
    }
    if (w.pitchLadderGroup) {
      w.pitchLadderGroup.rotation.z = -this._cosmosRoll * 1.75;
      w.pitchLadderGroup.position.y = this._cosmosHeadPitch * 0.25;
      w.pitchLadderGroup.position.x = -this._cosmosHeadYaw * 0.14;
      w.pitchMat.color.copy(u.uPalPrimary.value).lerp(u.uPalAccent.value, 0.30);
      w.pitchMat.opacity = 0.42 + audio.beatPulse * 0.22;
    }

    // Discrete 16-band diagonal spectral monitor
    const spec = audio.spectrum16 || this._fallbackSpec16;
    for (let fb = 0; fb < w.fftBars.length; fb++) {
      const val = Math.max(0.08, Math.min(1.0, (spec[fb] || 0) * (0.65 + audioEnergy * 0.6)));
      const bar = w.fftBars[fb];
      bar.scale.y += (val - bar.scale.y) * (1.0 - Math.exp(-20.0 * dt));
      if (fb < 5) bar.material.color.copy(u.uPalPrimary.value);
      else if (fb < 11) bar.material.color.copy(u.uPalSecondary.value);
      else bar.material.color.copy(u.uPalAccent.value);
    }
    w.fftFrameMat.color.copy(u.uPalPrimary.value);

    // 3D Orbital Wireframe Globe tracking heading & 3D directional contacts
    w.globeWire.rotation.y += dt * 0.45;
    w.globeWire.rotation.x = this._cosmosHeadPitch * 0.65;
    w.globeOrbitRing.rotation.z += dt * 0.85;
    w.globeWireMat.color.copy(u.uPalPrimary.value);
    w.globeOrbitMat.color.copy(u.uPaletteIdx.value < 0.25 ? this._colorA.setHex(0xfbbf24) : u.uPalAccent.value);

    const setGlobeDot = (dot, wx, wy, wz) => {
      const dx = wx - this.camera.position.x;
      const dy = wy - this.camera.position.y;
      const dz = wz - this.camera.position.z;
      const len = Math.max(1.0, Math.sqrt(dx * dx + dy * dy + dz * dz));
      const cosH = Math.cos(this._cosmosHeadYaw);
      const sinH = Math.sin(this._cosmosHeadYaw);
      const rx = (dx * cosH - dz * sinH) / len;
      const ry = dy / len;
      const rz = (dx * sinH + dz * cosH) / len;
      dot.position.set(rx * 0.088, ry * 0.088, rz * 0.088);
    };
    setGlobeDot(w.orbDotLandmark, w._landmarkPos0.x, 12, w._landmarkPos0.z);
    if (w.friendlyUfoState !== 'idle') {
      w.orbDotUfo.visible = true;
      setGlobeDot(w.orbDotUfo, w.friendlyUfoGroup.position.x, w.friendlyUfoGroup.position.y, w.friendlyUfoGroup.position.z);
    } else {
      let activeUfo = null;
      for (let i = 0; i < w.ufoSquad.length; i++) {
        if (w.ufoSquad[i].active) { activeUfo = w.ufoSquad[i]; break; }
      }
      w.orbDotUfo.visible = !!activeUfo;
      if (activeUfo) setGlobeDot(w.orbDotUfo, activeUfo.group.position.x, activeUfo.group.position.y, activeUfo.group.position.z);
    }
    w.orbDotEntity.visible = w.entityActive;
    if (w.entityActive) {
      const eObj = w.entityType === 0 ? w.mothershipGroup : w.leviathanGroup;
      setGlobeDot(w.orbDotEntity, eObj.position.x, eObj.position.y, eObj.position.z);
    }

    // Throttled Canvas updates (~12 Hz) calibrated dynamically to VORTEX's 4 palettes
    w.hudRedrawAccum = (w.hudRedrawAccum || 0) + dt;
    if (w.hudRedrawAccum >= 0.08) {
      w.hudRedrawAccum = 0;
      const sectorLabels = ['NEBULOSA AURORA', 'CINTURON ASTEROIDES', 'HORIZONTE EVENTOS', 'SISTEMA BINARIO'];
      const palPriHex = '#' + u.uPalPrimary.value.getHexString();
      const palSecHex = '#' + u.uPalSecondary.value.getHexString();
      const palAccHex = '#' + u.uPalAccent.value.getHexString();

      // 1) Minimalist EVA Mission Header
      const eCtx = w.evaHeaderCtx;
      const eW = w.evaHeaderCanvas.width;
      const eH = w.evaHeaderCanvas.height;
      eCtx.clearRect(0, 0, eW, eH);
      eCtx.beginPath();
      eCtx.moveTo(14, 4);
      eCtx.lineTo(eW - 14, 4);
      eCtx.lineTo(eW - 4, 14);
      eCtx.lineTo(eW - 4, eH - 14);
      eCtx.lineTo(eW - 14, eH - 4);
      eCtx.lineTo(14, eH - 4);
      eCtx.lineTo(4, eH - 14);
      eCtx.lineTo(4, 14);
      eCtx.closePath();
      eCtx.fillStyle = 'rgba(4, 10, 22, 0.78)';
      eCtx.fill();
      eCtx.strokeStyle = palPriHex;
      eCtx.lineWidth = 2;
      eCtx.stroke();

      eCtx.font = '700 15px "JetBrains Mono", monospace';
      eCtx.textAlign = 'left';
      eCtx.fillStyle = palAccHex;
      eCtx.fillText(`EVA-01 // ${sectorLabels[sIdx]}`, 20, 32);

      eCtx.textAlign = 'right';
      eCtx.fillStyle = '#e2e8f0';
      const velKm = (spaceSpeed * 0.42).toFixed(1);
      eCtx.fillText(`VEL ${velKm} KM/S // ${Math.round(P.bpm || 120)} BPM`, eW - 72, 32);

      // 3 Micro-Status LEDs (NAV, BIO, PROX)
      const proxOn = (w.friendlyUfoState !== 'idle' || w.entityActive);
      [palPriHex, this.bioValue > 0.25 ? palSecHex : '#475569', proxOn ? '#4ade80' : '#475569'].forEach((cHex, lIdx) => {
        eCtx.fillStyle = cHex;
        eCtx.fillRect(eW - 58 + lIdx * 14, 21, 9, 12);
      });
      w.evaHeaderTex.needsUpdate = true;

      // 2) Chamfered BIO-SYNC / O2 Telemetry Chip
      const bCtx = w.bioCtx;
      const bW = w.bioCanvas.width;
      const bH = w.bioCanvas.height;
      bCtx.clearRect(0, 0, bW, bH);
      bCtx.beginPath();
      bCtx.moveTo(14, 4);
      bCtx.lineTo(bW - 14, 4);
      bCtx.lineTo(bW - 4, 14);
      bCtx.lineTo(bW - 4, bH - 14);
      bCtx.lineTo(bW - 14, bH - 4);
      bCtx.lineTo(14, bH - 4);
      bCtx.lineTo(4, bH - 14);
      bCtx.lineTo(4, 14);
      bCtx.closePath();
      bCtx.fillStyle = 'rgba(4, 10, 22, 0.80)';
      bCtx.fill();
      bCtx.strokeStyle = palPriHex;
      bCtx.lineWidth = 2;
      bCtx.stroke();

      const o2Pct = (97 + Math.round(this.bioValue * 3)).toString().padStart(2, '0');
      bCtx.font = '700 17px "JetBrains Mono", monospace';
      bCtx.textAlign = 'left';
      bCtx.fillStyle = palAccHex;
      bCtx.fillText(`BIO-SYNC ${Math.round(this.bioValue * 100)}%`, 16, 32);
      bCtx.textAlign = 'right';
      bCtx.fillStyle = palSecHex;
      bCtx.fillText(`O2 ${o2Pct}%`, bW - 16, 32);

      bCtx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      bCtx.fillRect(16, 46, bW - 32, 14);
      const bioFill = Math.max(0.08, Math.min(1.0, 0.16 + this.bioValue * 0.84 + audio.beatPulse * 0.16));
      bCtx.fillStyle = this.bioValue > 0.45 ? palSecHex : palPriHex;
      bCtx.fillRect(16, 46, (bW - 32) * bioFill, 14);

      bCtx.font = '600 13px "JetBrains Mono", monospace';
      bCtx.textAlign = 'left';
      bCtx.fillStyle = w.friendlyUfoState === 'wave' ? '#4ade80' : '#cbd5e1';
      let statusTag = 'PROX: ESCANEO PROFUNDO';
      if (w.friendlyUfoState !== 'idle') {
        statusTag = w.friendlyUfoState === 'wave' ? 'PROX: CONTACTO ALIEN (SALUDO)' : 'PROX: NAVE CERCANA';
      } else if (w.entityActive) {
        statusTag = w.entityType === 0 ? 'PROX: NODRIZA DETECTADA' : 'PROX: LEVIATAN COSMICO';
      }
      bCtx.fillText(statusTag, 16, 86);
      bCtx.fillStyle = palAccHex;
      bCtx.fillText(`SECTOR +${Math.max(0, Math.ceil(55 - (w.sectorTimer || 0)))}s`, 16, 110);
      w.bioTex.needsUpdate = true;
    }
  }

  // ============================================================================
  // MASTER FRAME RENDERER
  // ============================================================================
  updateAudio(audioPayload) {
    if (!audioPayload) return;
    this.externalAudio = {
      bass: Number(audioPayload.bass) || 0,
      mid: Number(audioPayload.mid) || 0,
      treble: Number(audioPayload.treble) || 0,
      beatPulse: Number(audioPayload.beatPulse) || 0,
      spectrum16: Array.isArray(audioPayload.spectrum16) ? audioPayload.spectrum16.slice(0, 16) : null
    };
  }

  renderFrame(dt, audioState, params, bpmPhase = 0) {
    if (!this.ok || !this.active || !this.renderer) return false;

    if (this.canvas.width < 2 || this.canvas.height < 2) {
      this.renderer.setSize(this.width, this.height, false);
    }
    const expectedAspect = this.width / Math.max(1, this.height);
    if (Math.abs(this.camera.aspect - expectedAspect) > 0.001 || this.camera.near > 1.0 || this.camera.far < 1000) {
      this.camera.aspect = expectedAspect;
      this.camera.near = 0.1;
      this.camera.far = 1200;
      this.camera.updateProjectionMatrix();
    }
    if (this.hudCamera && Math.abs(this.hudCamera.aspect - expectedAspect) > 0.001) {
      this.hudCamera.aspect = expectedAspect;
      this.hudCamera.updateProjectionMatrix();
    }

    const safeDt = Math.min(0.08, Math.max(0.001, Number(dt) || 0.016));
    const speed = params ? Number(params.speed) || 0.35 : 0.35;
    this.time += safeDt * (0.45 + speed * 1.35);

    const audioSens = params ? Number(params.audioDepth) || 0.5 : 0.5;
    const rawBass = audioState ? Number(audioState.bass) || 0 : (this.externalAudio ? this.externalAudio.bass : 0);
    const rawMid = audioState ? Number(audioState.mid) || 0 : (this.externalAudio ? this.externalAudio.mid : 0);
    const rawTreble = audioState ? Number(audioState.treble) || 0 : (this.externalAudio ? this.externalAudio.treble : 0);
    const rawBeat = audioState && audioState.beatPulse !== undefined
      ? Number(audioState.beatPulse) || 0
      : (this.externalAudio ? Number(this.externalAudio.beatPulse) || 0 : 0);
    const rawSpec16 = (this.externalAudio && Array.isArray(this.externalAudio.spectrum16))
      ? this.externalAudio.spectrum16
      : (audioState && Array.isArray(audioState.spectrum16) ? audioState.spectrum16 : null);

    const audioDamp = 1.0 - Math.exp(-18.0 * safeDt);
    this._smoothAudio.bass += (rawBass - this._smoothAudio.bass) * audioDamp;
    this._smoothAudio.mid += (rawMid - this._smoothAudio.mid) * audioDamp;
    this._smoothAudio.treble += (rawTreble - this._smoothAudio.treble) * audioDamp;
    this._smoothAudio.beat += (rawBeat - this._smoothAudio.beat) * audioDamp;

    const sBass = this._smoothAudio.bass;
    const sMid = this._smoothAudio.mid;
    const sTreble = this._smoothAudio.treble;
    const sBeat = this._smoothAudio.beat;

    // Safe fallback for spectrum16 when silent or missing
    let spec16 = rawSpec16;
    if (!spec16 || spec16.length < 16) {
      for (let i = 0; i < 16; i++) {
        const bandW = i < 5 ? sBass : (i < 11 ? sMid : sTreble);
        const ripple = 0.06 + 0.05 * Math.sin(this.time * 4.5 + i * 0.7);
        this._fallbackSpec16[i] = Math.min(1.0, bandW * (0.75 + 0.25 * Math.sin(i * 0.9)) + ripple);
      }
      spec16 = this._fallbackSpec16;
    }

    const instantEnergy = Math.min(1.0, (sBass * 0.5 + sMid * 0.35 + sTreble * 0.25) * (0.4 + audioSens * 1.25));
    this.smoothEnergy += (instantEnergy - this.smoothEnergy) * (1.0 - Math.exp(-8.0 * safeDt));
    const audioEnergy = Math.max(this.smoothEnergy, instantEnergy * 0.85);

    const audio = {
      rawBass: sBass,
      rawMid: sMid,
      rawTreble: sTreble,
      beatPulse: sBeat * (0.4 + audioSens * 0.75),
      bass: sBass * (0.45 + audioSens * 0.85),
      mid: sMid * (0.45 + audioSens * 0.85),
      treble: sTreble * (0.45 + audioSens * 0.85),
      spectrum16: spec16,
      bins: audioState && audioState.data ? audioState.data : null
    };

    const rawBpm = params && Number.isFinite(Number(params.bpm)) && Number(params.bpm) > 0 ? Number(params.bpm) : 120;
    const P = {
      frequency: params ? Number(params.frequency) || 0.35 : 0.35,
      detail: params ? Number(params.detail) || 0.5 : 0.5,
      speed,
      bpm: rawBpm,
      mirrorAngle: params && params.mirrorAngle !== undefined ? Number(params.mirrorAngle) : this.morphAngle
    };

    // Bio-pulse soft decay
    if (this.bioValue > 0.001) {
      this.bioValue = Math.max(0.0, this.bioValue - safeDt * 0.85);
    }
    this.bioPulse = this.bioValue;

    // Update shared GPU uniforms & palettes once per frame (zero GC)
    const u = this.sharedUniforms;
    u.uTime.value = this.time;
    u.uBass.value = audio.bass;
    u.uMid.value = audio.mid;
    u.uTreble.value = audio.treble;
    u.uBeat.value = audio.beatPulse;
    u.uBio.value = this.bioValue;
    u.uFreq.value = P.frequency;
    u.uDetail.value = P.detail;
    u.uSpeed.value = P.speed;
    u.uWarmth.value = this.weatherMod.active ? this.weatherMod.warmth : 0.5;
    this._syncSharedPalette(params, safeDt);

    this._updateCamera(safeDt, speed, audioEnergy, audio.beatPulse);

    const w = this.worlds[this.worldIndex];
    if (!w) return false;

    if (this.worldIndex === 0) {
      this._updateAquariumWorld(w, safeDt, audio, P);
    } else if (this.worldIndex === 1) {
      this._updateCyberWorld(w, safeDt, audio, P);
    } else if (this.worldIndex === 2) {
      this._updateMyceliumWorld(w, safeDt, audio, P);
    } else {
      this._updateCathedralWorld(w, safeDt, audio, P, audioEnergy, bpmPhase);
    }

    this._updateWeatherSystem(w, safeDt, audio);
    this._updateKineticText3D(audio, bpmPhase);

    this.renderer.autoClear = false;
    this.renderer.clear(true, true, true);
    this.renderer.render(w.scene, this.camera);
    if (w.hudScene && this.hudCamera && w.hudVisible !== false) {
      this.renderer.clearDepth();
      this.renderer.render(w.hudScene, this.hudCamera);
    }
    return true;
  }
}

window.ThreeVisualEngine = ThreeVisualEngine;
