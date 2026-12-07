/**
 * VORTEX — Global Smart Tooltip Manager (UX Design)
 * - Ligero, no intrusivo (~250ms de retardo), posicionamiento inteligente dentro del viewport.
 * - Soporta atributos `data-tip-title` / `data-tip`, además de diccionario automático
 *   para controles generados dinámicamente (knobs, CUEs, miniaturas, ruteos FFT y encabezados).
 * - Se activa/desactiva en vivo desde el botón `?` en la barra superior (persistido en localStorage).
 */

(function () {
  'use strict';

  const STORAGE_KEY = 'vortex_tooltips_enabled_v1';
  const SHOW_DELAY_MS = 250;
  const VIEWPORT_MARGIN = 10;
  const OFFSET_PX = 10;

  // Diccionario de ayuda en español sencillo para IDs y controles dinámicos
  const TIP_DICTIONARY = {
    // --- Header ---
    engineStatus: {
      title: 'Motor Visual y FPS',
      desc: 'Muestra el motor activo (WebGL local o TouchDesigner) y los cuadros por segundo en tiempo real.'
    },
    btnEngineWebGL: {
      title: 'Motor WebGL Local',
      desc: 'Ejecuta shaders 2D y mundos 3D Three.js directo en el navegador sin software externo.'
    },
    btnEngineTD: {
      title: 'Modo TouchDesigner',
      desc: 'Convierte la interfaz en una consola en vivo para enviar parámetros, triggers y medios a TouchDesigner.'
    },
    midiStatusGroup: {
      title: 'Configuración MIDI USB',
      desc: 'Muestra el estado de tu controlador MIDI. Haz clic para elegir modo Absoluto/Relativo, sensibilidad o re-escanear.'
    },
    btnMidiLearn: {
      title: 'MIDI Learn Global',
      desc: 'Actívalo, haz clic en cualquier knob, slider o botón y mueve tu controlador MIDI para asignarlo. Clic derecho borra.'
    },
    btnToggleTooltips: {
      title: 'Ayuda y Tooltips (?)',
      desc: 'Activa o desactiva las descripciones emergentes al pasar el cursor sobre módulos y controles.'
    },
    btnResetVisuals: {
      title: 'Reset de Emergencia (Shift+R)',
      desc: 'Descongela el motor y restaura efectos y perillas a valores seguros sin detener tu música.'
    },
    btnFullscreen: {
      title: 'Pantalla Completa (F)',
      desc: 'Expande VORTEX a pantalla completa para proyecciones o shows en vivo.'
    },
    btnToggleHUD: {
      title: 'Modo Presentación (H)',
      desc: 'Oculta toda la interfaz para dejar únicamente el lienzo visual limpio. Pulsa H o el botón flotante para volver.'
    },
    btnFloatingShowHUD: {
      title: 'Mostrar Controles (H)',
      desc: 'Restaura los paneles de control de VORTEX sobre el lienzo.'
    },
    weatherMiniBadge: {
      title: 'Clima Sincronizado',
      desc: 'Telemetría meteorológica activa modulando la atmósfera 3D, iluminación y velocidad.'
    },

    // --- Left Dock Tabs & Controls ---
    dockTabAudio: {
      title: 'Audio & Reactividad',
      desc: 'Carga pistas locales, captura audio en vivo, visualiza niveles FFT, enruta frecuencias a FX y controla Bio-Input.'
    },
    dockTabMedia: {
      title: 'Medios & Escena',
      desc: 'Sube imágenes/videos, activa la cámara, escribe Texto 3D en vivo, ajusta el encuadre y sincroniza clima o clips.'
    },
    btnToggleLeftDock: {
      title: 'Plegar / Expandir Panel Lateral',
      desc: 'Oculta el panel izquierdo para liberar todo el lienzo visual; haz clic en cualquier pestaña para reabrirlo.'
    },

    // --- Audio Tab ---
    btnLoadAudio: {
      title: 'Cargar Pista Local',
      desc: 'Abre un archivo MP3, WAV, FLAC o AAC para reproducirlo y analizar sus frecuencias en tiempo real.'
    },
    btnAudioPlayPause: {
      title: 'Reproducir / Pausar Pista',
      desc: 'Inicia o detiene la reproducción de la pista local cargada.'
    },
    btnAudioLoop: {
      title: 'Bucle de Pista',
      desc: 'Repite automáticamente la pista de audio local al terminar.'
    },
    btnAudioMic: {
      title: 'Entrada de Audio Live',
      desc: 'Activa la captura en vivo desde tu micrófono, interfaz de audio o bus virtual (BlackHole / Pro Tools).'
    },
    btnAudioThru: {
      title: 'Monitoreo Thru',
      desc: 'Envía la entrada de audio en vivo hacia tus bocinas o audífonos mientras se analiza el espectro FFT.'
    },
    audioDeviceSelect: {
      title: 'Dispositivo de Entrada',
      desc: 'Elige la fuente de captura Live (micrófono, interfaz USB, BlackHole o puente DAW).'
    },
    btnMatrixBass: {
      title: 'Ruteo: Bajos → Deformar',
      desc: 'Hace que los golpes graves (kick/sub) empujen el desplazamiento y el zoom reactivo.'
    },
    btnMatrixMid: {
      title: 'Ruteo: Medios → Color',
      desc: 'Modula la aberración cromática, rotación de tono y estela de feedback con voces y sintetizadores.'
    },
    btnMatrixTreble: {
      title: 'Ruteo: Agudos → Caleido',
      desc: 'Dispara destellos, glitch y simetría caleidoscópica con hi-hats y frecuencias brillantes.'
    },
    btnBioTo3D: {
      title: 'Bio-Input → Mundo 3D',
      desc: 'Inyecta señales orgánicas MIDI (CC 80 o notas) para pulsar la geometría, luz y energía del entorno 3D.'
    },

    // --- Media & Scene Tab ---
    btnUpload: {
      title: 'Subir Imagen o Video',
      desc: 'Carga archivos JPG, PNG, GIF, MP4, WEBM o MOV desde tu equipo para mezclarlos y deformarlos en vivo.'
    },
    btnCamera: {
      title: 'Cámara Web en Vivo',
      desc: 'Usa tu webcam como textura reactiva procesada por todos los efectos de VORTEX.'
    },
    btnPlayPause: {
      title: 'Pausar / Reanudar Video',
      desc: 'Congela o continúa la reproducción del clip de video activo.'
    },
    btnLoop: {
      title: 'Loop de Video',
      desc: 'Reproduce el video activo en bucle continuo sin cortes.'
    },
    dropZone: {
      title: 'Zona de Arrastre',
      desc: 'Arrastra y suelta aquí (o sobre cualquier parte del lienzo) una imagen, GIF o video.'
    },
    mediaOffsetX: {
      title: 'Posición Horizontal (X)',
      desc: 'Desplaza la imagen o video cargado hacia izquierda o derecha sobre el lienzo.'
    },
    mediaOffsetY: {
      title: 'Posición Vertical (Y)',
      desc: 'Desplaza la imagen o video cargado hacia arriba o abajo sobre el lienzo.'
    },
    mediaZoom: {
      title: 'Zoom de Media',
      desc: 'Acerca o aleja el encuadre de la imagen, cámara o video actual.'
    },
    mediaOpacity: {
      title: 'Opacidad / Mezcla',
      desc: 'Controla la visibilidad del medio cargado sobre el fondo visual.'
    },
    btnResetMediaFraming: {
      title: 'Restablecer Encuadre',
      desc: 'Devuelve posición X/Y a 0, zoom a 1x y opacidad al 100%.'
    },
    kineticTextInput: {
      title: 'Texto 3D / Cinético en Vivo',
      desc: 'Escribe una palabra o frase para proyectarla en 3D o tipografía reactiva al ritmo del audio.'
    },
    text3DFont: {
      title: 'Tipografía del Texto',
      desc: 'Cambia la fuente utilizada por el texto en pantalla.'
    },
    text3DSize: {
      title: 'Tamaño del Texto',
      desc: 'Ajusta la escala del texto reactivo (compatible con MIDI Learn).'
    },
    text3DColor: {
      title: 'Color del Texto',
      desc: 'Selecciona el tono principal del texto proyectado.'
    },
    text3DBorderStyle: {
      title: 'Acabado y Borde',
      desc: 'Elige entre brillo Neón, Contorno Sólido, Oro metálico o Cian luminoso.'
    },
    btnClearKineticText: {
      title: 'Limpiar Texto',
      desc: 'Borra y oculta inmediatamente el texto en pantalla.'
    },
    btnSyncWeather: {
      title: 'Sincronizar Clima Real',
      desc: 'Consulta el clima de la ciudad y adapta lluvia, niebla, paleta y velocidad en los visuales.'
    },
    btnSearchApiVideos: {
      title: 'Buscar Clips o Cargar URL',
      desc: 'Busca loops MP4 en la nube o pega una URL directa .mp4/.gif para proyectarla al instante.'
    },

    // --- Module 01: Generador ---
    btnGenerativeMode: {
      title: 'Activar Generador',
      desc: 'Vuelve al motor generativo procedural 2D/3D cuando hay una imagen o video ocupando el lienzo.'
    },
    btnSpawnRoadObj: {
      title: 'Cambiar Bioma / Objeto 3D',
      desc: 'Genera un objeto sorpresa o alterna el bioma en Endless Drive (Costa, Volcán, Desierto, Bosque).'
    },
    btnAutoFlight3d: {
      title: 'Auto-Cámara 3D',
      desc: 'Activa o pausa el recorrido cinematográfico automático; sigue respondiendo a WASD, mouse y MIDI.'
    },

    // --- Module 02: Deformación ---
    btnGlitchBurst: {
      title: 'Glitch Instantáneo',
      desc: 'Dispara un pico breve de distorsión espacial y aberración cromática ideal para drops.'
    },
    btnFreeze: {
      title: 'Congelar Cuadro (Freeze)',
      desc: 'Detiene la actualización del lienzo manteniendo fija la imagen actual hasta volver a pulsar.'
    },
    btnPixelCrt: {
      title: 'Mosaico Pixel / CRT',
      desc: 'Activa efecto continuo de pixelado reactivo al bajo, líneas de escaneo CRT y onda RGB.'
    },
    btnClean: {
      title: 'Limpiar FX (Clean)',
      desc: 'Reduce distorsiones, kaleido y aberración a valores limpios para mostrar la imagen nítida.'
    },

    // --- Module 03: Color & Feedback ---
    btnBurstFlash: {
      title: 'Flash Estroboscópico (Espacio)',
      desc: 'Lanza un destello luminoso instantáneo sincronizable con golpes o acentos musicales.'
    },
    btnInvert: {
      title: 'Invertir Colores',
      desc: 'Invierte la luminancia y paleta de toda la escena creando un efecto negativo de alto impacto.'
    },

    // --- Module 04: Secuenciador ---
    btnLockBpm: {
      title: 'Candado de BPM Maestro',
      desc: 'Bloqueado: mantiene tu tempo fijo al cambiar de CUE. Desbloqueado: cada CUE puede aplicar su propio BPM.'
    },
    btnTapBPM: {
      title: 'Tap Tempo',
      desc: 'Haz clic rítmicamente 3 o 4 veces al pulso de la música para calcular el BPM automáticamente.'
    },
    btnPulseToggle: {
      title: 'Pulso Rítmico (LFO)',
      desc: 'Modula los efectos en sincronía exacta con el reloj BPM sin parpadeos bruscos de brillo.'
    },
    btnLfoTarget: {
      title: 'Destino del Pulso',
      desc: 'Cambia qué parámetro se mueve al ritmo del reloj: Deformar, Caleido o Color.'
    },
    selectBeatDivision: {
      title: 'División Rítmica',
      desc: 'Multiplica o divide la velocidad del pulso respecto al BPM (1/4, 1/2, 1/1, x2, x4).'
    },
    selectWaveShape: {
      title: 'Forma de Onda del Pulso',
      desc: 'Define el carácter del movimiento: suave (Sine), rampas (Saw), golpe seco (Square) o lineal (Triangle).'
    },
    btnAutoShow: {
      title: 'Auto-Show Inteligente',
      desc: 'Analiza la energía del audio en tiempo real y adapta escenas y efectos automáticamente.'
    },
    btnSeqPlay: {
      title: 'Reproducir Secuenciador',
      desc: 'Avanza automáticamente entre los 8 CUEs respetando la duración en beats o segundos de cada uno.'
    },
    btnToggleCueEditor: {
      title: 'Editar CUE y Guardar/Cargar Show',
      desc: 'Abre el panel para renombrar el CUE activo, cambiar su fuente/duración o exportar/importar tu Show.'
    },
    btnSeqSave: {
      title: 'Guardar en CUE Activo',
      desc: 'Almacena fuente visual, perillas, efectos, texto 3D, nombre y duración en el pad seleccionado.'
    },
    btnExportShow: {
      title: 'Exportar Show (.vortex.json)',
      desc: 'Descarga todos tus CUEs, tempo y configuración en un archivo reutilizable por canción.'
    },
    btnImportShow: {
      title: 'Importar Show (.vortex.json)',
      desc: 'Carga un show previamente guardado y restaura sus 8 CUEs y reloj.'
    },
    btnCueAssignMedia: {
      title: 'Subir Media al CUE',
      desc: 'Asigna directamente una imagen o video local al CUE seleccionado.'
    },

    // --- Knobs (matched via knob-wrapper-<id>) ---
    'knob-wrapper-frequency': {
      title: 'Frecuencia (FREQ)',
      desc: 'Ajusta la densidad y escala de los patrones generativos 2D o la estructura del mundo 3D.'
    },
    'knob-wrapper-detail': {
      title: 'Detalle (DETAIL)',
      desc: 'Controla la complejidad geométrica, octavas de ruido y riqueza de textura del generador.'
    },
    'knob-wrapper-speed': {
      title: 'Velocidad (SPEED)',
      desc: 'Acelera o ralentiza la evolución temporal de shaders 2D y el desplazamiento en mundos 3D.'
    },
    'knob-wrapper-camOrbit': {
      title: 'Órbita de Cámara (ORBIT)',
      desc: 'Rota la cámara alrededor de la escena 3D (0° a 360°).'
    },
    'knob-wrapper-camZoom': {
      title: 'Zoom de Cámara (ZOOM)',
      desc: 'Acerca o aleja el punto de vista en los mundos 3D Three.js.'
    },
    'knob-wrapper-audioDepth': {
      title: 'Sensibilidad Audio',
      desc: 'Controla cuánta fuerza tiene la música (FFT) para mover y transformar los visuales.'
    },
    'knob-wrapper-displace': {
      title: 'Desplazamiento (DISPLACE)',
      desc: 'Empuja y ondula los píxeles generando distorsión líquida y warping geométrico.'
    },
    'knob-wrapper-warpScale': {
      title: 'Frecuencia de Warp (WARP)',
      desc: 'Define el tamaño de las ondas de deformación: valores bajos crean curvas amplias; altos, texturas finas.'
    },
    'knob-wrapper-kaleido': {
      title: 'Caleidoscopio (KALEIDO)',
      desc: 'Divide y espeja el lienzo en múltiples segmentos simétricos radiales.'
    },
    'knob-wrapper-mirrorAngle': {
      title: 'Ángulo / Rotación (ANGLE)',
      desc: 'Gira el plano visual, el eje del caleidoscopio o la inclinación de geometría 3D.'
    },
    'knob-wrapper-feedback': {
      title: 'Feedback (Estela)',
      desc: 'Retiene los cuadros anteriores para generar estelas luminosas, ecos visuales y trazos hipnóticos.'
    },
    'knob-wrapper-chroma': {
      title: 'Aberración Cromática (CHROMA)',
      desc: 'Separa los canales RGB en los bordes creando un efecto óptico psicodélico y vibrante.'
    },
    'knob-wrapper-hue': {
      title: 'Rotación de Tono (HUE)',
      desc: 'Desplaza toda la rueda de color de la escena a lo largo de 360°.'
    },
    'knob-wrapper-bpm': {
      title: 'Tempo Maestro (BPM)',
      desc: 'Controla la velocidad global del reloj rítmico, el pulso LFO y el secuenciador (40 a 200 BPM).'
    }
  };

  // Fallback por atributos de datos (shaders 2D, mundos 3D, colores, clima, temas, CUEs)
  function resolveDynamicTooltip(el) {
    if (!el || el.nodeType !== 1) return null;

    // 1. Atributos explícitos data-tip / data-tip-title
    const explicitDesc = el.getAttribute('data-tip');
    const explicitTitle = el.getAttribute('data-tip-title');
    if (explicitDesc || explicitTitle) {
      return { title: explicitTitle || '', desc: explicitDesc || '' };
    }

    // 2. Diccionario por ID exacto
    if (el.id && TIP_DICTIONARY[el.id]) {
      return TIP_DICTIONARY[el.id];
    }

    // 3. Modos 2D Generador
    if (el.hasAttribute('data-gen')) {
      const modes = {
        '0': { title: 'Shader 2D · Fluid', desc: 'Simulación orgánica fluida con ondas suaves y turbulencia líquida.' },
        '1': { title: 'Shader 2D · Vortex', desc: 'Espiral hipnótica centrífuga que reacciona al ritmo y al feedback.' },
        '2': { title: 'Shader 2D · Rings', desc: 'Anillos concéntricos pulsantes ideales para visuales geométricos al beat.' },
        '3': { title: 'Shader 2D · Geo', desc: 'Retícula y patrones fractales de alto contraste con geometría limpia.' }
      };
      return modes[el.getAttribute('data-gen')] || null;
    }

    // 4. Mundos 3D Three.js
    if (el.hasAttribute('data-three-world')) {
      const worlds = {
        '0': { title: 'Mundo 3D · Ocean Diver', desc: 'Exploración submarina abisal con ballenas, tiburones y ruinas. Navega con WASD y mouse.' },
        '1': { title: 'Mundo 3D · Endless Drive', desc: 'Conducción nocturna en 1ª persona con carretera curva, Titán en el horizonte y 4 biomas.' },
        '2': { title: 'Mundo 3D · Bio-Terra', desc: 'Ecosistema orgánico flotante con flora fractal reactiva al audio y al Bio-Input.' },
        '3': { title: 'Mundo 3D · Cosmos (Odisea Espacial)', desc: 'Viaje en 1ª persona con casco de astronauta entre auroras, asteroides, OVNIs, agujero negro y nave nodriza.' }
      };
      return worlds[el.getAttribute('data-three-world')] || null;
    }

    // 5. Paletas de Color
    if (el.hasAttribute('data-col')) {
      const palettes = {
        original: { title: 'Color · Original', desc: 'Restaura los colores naturales sin desplazamiento de tono ni aberración.' },
        cyberpunk: { title: 'Color · Cyberpunk', desc: 'Paleta neón violeta/cian con estela de feedback y brillo electrónico.' },
        infrared: { title: 'Color · Infrarrojo', desc: 'Tonos térmicos cálidos de alto impacto con aberración intensa.' },
        mono: { title: 'Color · Monocromo', desc: 'Convierte la escena a blanco y negro cinematográfico de alto contraste.' }
      };
      return palettes[el.getAttribute('data-col')] || null;
    }

    // 6. Presets de Clima
    if (el.hasAttribute('data-weather-preset')) {
      const presets = {
        storm: { title: 'Clima · Tormenta', desc: 'Activa lluvia 3D diagonal y destellos de relámpago sincronizados al bajo.' },
        heat: { title: 'Clima · Calor Solar', desc: 'Cielo despejado brillante con paleta cálida y atmósfera luminosa.' },
        snow: { title: 'Clima · Niebla / Frío', desc: 'Envuelve la escena 3D en niebla atmosférica densa y tono polar.' }
      };
      return presets[el.getAttribute('data-weather-preset')] || null;
    }

    // 7. Botones de Tema
    if (el.hasAttribute('data-theme-btn')) {
      const themes = {
        dark: { title: 'Tema Oscuro', desc: 'Interfaz industrial oscura de alto contraste ideal para cabinas y escenarios.' },
        cyber: { title: 'Tema Cyber', desc: 'Acentos neón magenta y cian sobre cristal oscuro.' },
        light: { title: 'Tema Día / Claro', desc: 'Superficie clara de alta legibilidad para ensayos con luz ambiental.' }
      };
      return themes[el.getAttribute('data-theme-btn')] || null;
    }

    // 8. Pads de CUE del Secuenciador
    if (el.classList.contains('seq-scene-pad')) {
      const idx = parseInt(el.getAttribute('data-scene-index'), 10);
      const num = Number.isNaN(idx) ? '' : idx + 1;
      const titleText = el.querySelector('.seq-scene-title')?.textContent?.trim() || `CUE ${num}`;
      const subText = el.querySelector('.seq-scene-sub')?.textContent?.trim() || '';
      const durText = el.querySelector('.seq-scene-dur')?.textContent?.trim() || '';
      return {
        title: `CUE ${num} · ${titleText}`,
        desc: `Fuente: ${subText || 'Escena'} (${durText || '16B'}). Clic o tecla ${num} para disparar; arrastra una imagen o video aquí para asignarlo.`
      };
    }

    // 9. Botones de colapsar panel
    if (el.classList.contains('panel-collapse-btn')) {
      const expanded = el.getAttribute('aria-expanded') !== 'false';
      return {
        title: expanded ? 'Minimizar Módulo' : 'Expandir Módulo',
        desc: expanded
          ? 'Pliega este módulo a su barra de título para liberar más lienzo visual.'
          : 'Despliega nuevamente todos los controles de este módulo.'
      };
    }

    // 10. Badges MIDI CC / Learn
    if (el.classList.contains('knob-cc-badge') || el.classList.contains('param-learn-btn')) {
      const text = (el.textContent || '').trim();
      if (/^CC\s+\d+/i.test(text)) {
        return {
          title: `Mapeo MIDI (${text})`,
          desc: 'Controlado por hardware MIDI. Haz clic para reasignar otro CC o clic derecho para desvincular.'
        };
      }
      return {
        title: 'Asignar MIDI Learn',
        desc: 'Haz clic y mueve un knob o fader de tu controlador MIDI para vincular este parámetro.'
      };
    }

    // 11. Miniaturas de muestras
    if (el.classList.contains('sample-thumb-btn')) {
      const name = el.querySelector('.thumb-label')?.textContent?.trim() || 'Muestra';
      return {
        title: `Media · ${name}`,
        desc: 'Haz clic para cargar este recurso en el lienzo y procesarlo en tiempo real.'
      };
    }

    // 12. Cards de videos API
    if (el.classList.contains('api-video-card')) {
      const name = el.querySelector('.api-video-card-title')?.textContent?.trim() || 'Clip Cloud';
      return {
        title: `Clip · ${name}`,
        desc: 'Carga este loop en el lienzo WebGL (puedes guardarlo luego en cualquier CUE).'
      };
    }

    return null;
  }

  class VortexTooltipManager {
    constructor() {
      this.enabled = this.loadEnabledState();
      this.el = null;
      this.titleEl = null;
      this.descEl = null;
      this.activeTarget = null;
      this.showTimer = null;
      this.isVisible = false;

      this.initDOM();
      this.bindEvents();
      this.syncToggleButton();
    }

    loadEnabledState() {
      try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored === 'false') return false;
      } catch (e) {}
      return true;
    }

    saveEnabledState() {
      try {
        localStorage.setItem(STORAGE_KEY, String(this.enabled));
      } catch (e) {}
    }

    initDOM() {
      const tip = document.createElement('div');
      tip.id = 'vortexTooltip';
      tip.className = 'vortex-tooltip';
      tip.setAttribute('role', 'tooltip');
      tip.setAttribute('aria-hidden', 'true');

      const title = document.createElement('div');
      title.className = 'vortex-tooltip-title';
      const desc = document.createElement('div');
      desc.className = 'vortex-tooltip-desc';

      tip.appendChild(title);
      tip.appendChild(desc);
      document.body.appendChild(tip);

      this.el = tip;
      this.titleEl = title;
      this.descEl = desc;
    }

    findTooltipTarget(startNode) {
      let node = startNode;
      while (node && node !== document.body && node !== document.documentElement) {
        if (node.nodeType === 1) {
          const resolved = resolveDynamicTooltip(node);
          if (resolved && (resolved.title || resolved.desc)) {
            return { element: node, data: resolved };
          }
        }
        node = node.parentElement;
      }
      return null;
    }

    suppressNativeTitle(el) {
      if (!el || !el.hasAttribute('title')) return;
      const val = el.getAttribute('title');
      if (val) {
        el.setAttribute('data-native-title-suppressed', val);
        el.removeAttribute('title');
      }
    }

    scheduleShow(targetEl, data) {
      this.clearTimer();
      this.activeTarget = targetEl;
      this.suppressNativeTitle(targetEl);

      this.showTimer = setTimeout(() => {
        if (!this.enabled || this.activeTarget !== targetEl || !document.body.contains(targetEl)) {
          return;
        }
        if (document.body.classList.contains('knob-dragging-active')) {
          return;
        }
        this.show(targetEl, data);
      }, SHOW_DELAY_MS);
    }

    clearTimer() {
      if (this.showTimer) {
        clearTimeout(this.showTimer);
        this.showTimer = null;
      }
    }

    show(targetEl, data) {
      if (!this.el || !targetEl) return;

      this.titleEl.textContent = data.title || '';
      this.titleEl.style.display = data.title ? '' : 'none';
      this.descEl.textContent = data.desc || '';
      this.descEl.style.display = data.desc ? '' : 'none';

      // Measure cleanly off-flow
      this.el.style.left = '-9999px';
      this.el.style.top = '-9999px';
      this.el.classList.add('is-measuring');
      this.el.setAttribute('aria-hidden', 'false');

      const tipRect = this.el.getBoundingClientRect();
      const targetRect = targetEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      let placement = 'top';
      // Prefer placing right for left-dock items, bottom for top header items, top for bottom dock
      if (targetEl.closest('.hud-header, .midi-popover')) {
        placement = 'bottom';
      } else if (targetEl.closest('.hud-left-dock') && targetRect.right + OFFSET_PX + tipRect.width + VIEWPORT_MARGIN <= vw) {
        placement = 'right';
      } else if (targetRect.top - OFFSET_PX - tipRect.height >= VIEWPORT_MARGIN) {
        placement = 'top';
      } else {
        placement = 'bottom';
      }

      let left = 0;
      let top = 0;

      if (placement === 'right') {
        left = targetRect.right + OFFSET_PX;
        top = targetRect.top + (targetRect.height - tipRect.height) * 0.5;
      } else if (placement === 'bottom') {
        left = targetRect.left + (targetRect.width - tipRect.width) * 0.5;
        top = targetRect.bottom + OFFSET_PX;
        if (top + tipRect.height > vh - VIEWPORT_MARGIN) {
          top = targetRect.top - tipRect.height - OFFSET_PX;
        }
      } else {
        left = targetRect.left + (targetRect.width - tipRect.width) * 0.5;
        top = targetRect.top - tipRect.height - OFFSET_PX;
        if (top < VIEWPORT_MARGIN) {
          top = targetRect.bottom + OFFSET_PX;
        }
      }

      // Hard clamp to viewport bounds so tooltip NEVER exits screen
      left = Math.max(VIEWPORT_MARGIN, Math.min(vw - tipRect.width - VIEWPORT_MARGIN, left));
      top = Math.max(VIEWPORT_MARGIN, Math.min(vh - tipRect.height - VIEWPORT_MARGIN, top));

      this.el.style.left = `${Math.round(left)}px`;
      this.el.style.top = `${Math.round(top)}px`;
      this.el.classList.remove('is-measuring');
      this.el.classList.add('is-visible');
      this.isVisible = true;
    }

    hide() {
      this.clearTimer();
      this.activeTarget = null;
      if (this.el) {
        this.el.classList.remove('is-visible', 'is-measuring');
        this.el.setAttribute('aria-hidden', 'true');
      }
      this.isVisible = false;
    }

    toggle(force = null) {
      this.enabled = force !== null ? Boolean(force) : !this.enabled;
      this.saveEnabledState();
      if (!this.enabled) {
        this.hide();
      }
      this.syncToggleButton();
      return this.enabled;
    }

    syncToggleButton() {
      const btn = document.getElementById('btnToggleTooltips');
      if (!btn) return;
      btn.classList.toggle('active', this.enabled);
      btn.setAttribute('aria-pressed', String(this.enabled));
    }

    bindEvents() {
      document.addEventListener('pointerover', (e) => {
        if (!this.enabled) return;
        if (e.pointerType === 'touch') return;
        if (document.body.classList.contains('knob-dragging-active')) return;

        const match = this.findTooltipTarget(e.target);
        if (!match) {
          if (this.activeTarget) this.hide();
          return;
        }
        if (match.element === this.activeTarget && this.isVisible) {
          return;
        }
        this.hide();
        this.scheduleShow(match.element, match.data);
      }, { passive: true });

      document.addEventListener('pointerout', (e) => {
        if (!this.activeTarget) return;
        const related = e.relatedTarget;
        if (related && this.activeTarget.contains(related)) return;
        this.hide();
      }, { passive: true });

      // Keyboard focus support for accessibility
      document.addEventListener('focusin', (e) => {
        if (!this.enabled) return;
        if (!e.target || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
        const match = this.findTooltipTarget(e.target);
        if (match) {
          this.scheduleShow(match.element, match.data);
        }
      });

      document.addEventListener('focusout', () => this.hide());
      document.addEventListener('pointerdown', () => this.hide(), { passive: true });
      window.addEventListener('scroll', () => this.hide(), true);
      window.addEventListener('resize', () => this.hide(), { passive: true });
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') this.hide();
      });

      // Suppress redundant native titles on hover when custom tooltip exists
      document.addEventListener('mouseover', (e) => {
        if (!this.enabled) return;
        const match = this.findTooltipTarget(e.target);
        if (match) this.suppressNativeTitle(match.element);
      }, { passive: true });
    }
  }

  window.VortexTooltipManager = VortexTooltipManager;
})();
