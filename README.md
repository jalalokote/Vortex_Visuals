# ⚡ VORTEX — Sintetizador Audiovisual Modular en Tiempo Real

**VORTEX** es una estación de trabajo audiovisual interactiva que corre **100 % en el navegador**, diseñada para visuales generativos en vivo, VJing, proyección escénica y performance musical. Combina un motor **WebGL 2D (GLSL)**, **4 mundos 3D interactivos (Three.js)**, análisis de audio **FFT en tiempo real**, procesamiento de imágenes/videos/cámara web, **texto 3D cinético**, **modulación climática abierta (Open-Meteo)**, control **Web MIDI nativo** y un **secuenciador de shows de 8 CUEs**.

Funciona de manera totalmente estática en **GitHub Pages** (`HTTPS`), sin terminal, sin servidor obligatorio y **sin llaves ni credenciales privadas**.

---

## 🚀 1. Inicio Rápido y Publicación en GitHub Pages

### Cómo usar la página
1. Abre **VORTEX** en un navegador moderno (recomendado **Google Chrome** o **Microsoft Edge** para soporte completo de **Web MIDI**).
2. Lee la **Advertencia de Fotosensibilidad / Epilepsia** y haz clic en **`⚡ Entendido, entrar a VORTEX`** (esto también desbloquea de forma segura el motor de audio del navegador).
3. Elige un **Shader 2D** (`Fluid`, `Vortex`, `Rings`, `Geo`) o un **Mundo 3D** (`🦈 Ocean`, `🚗 Drive`, `🌿 Terra`, `👩‍🚀 Cosmos`) en el módulo **`01 · Generador`**.
4. Carga una pista local (`MP3`, `WAV`, `FLAC`) o activa **`🎙️ Live`** en la pestaña **`Audio`** para que los visuales reaccionen al espectro musical en vivo.
5. Ajusta perillas rotativas, pads de deformación/color, texto en vivo o programa tus **8 CUEs** en el **`04 · Secuenciador`**.

### Cómo subir `LISTO_PARA_GITHUB/` a GitHub Pages
1. Crea un repositorio nuevo en GitHub (público o privado).
2. Sube el contenido completo de la carpeta `LISTO_PARA_GITHUB/` a la raíz de tu rama `main` (`index.html`, `style.css`, los archivos `.js`, `media/` y este `README.md`).
3. En tu repositorio ve a **Settings → Pages**.
4. En **Build and deployment → Source**, elige **Deploy from a branch**, selecciona la rama **`main`** y la carpeta **`/ (root)`**, y guarda.
5. En unos segundos tu sitio quedará publicado en `https://<tu-usuario>.github.io/<tu-repositorio>/` con soporte completo para `Audio`, `Cámara` y `Web MIDI` sobre `HTTPS`.

### Vista previa local opcional
Si deseas probarlo localmente sin abrir ningún backend:
```bash
npx serve .
# o con Python:
python3 -m http.server 8000
```
Luego abre `http://localhost:8000` en tu navegador.

---

## 🖥️ 2. ¿Qué hace cada sección de la interfaz?

La interfaz está organizada como un **HUD modular no superpuesto** sobre el lienzo visual a pantalla completa:

### 🔹 Barra Superior (Header HUD)
- **Motor Visual (`⚡ WebGL` / `🎥 TD`) y Monitor de FPS:** Muestra el estado del motor WebGL autónomo y los cuadros por segundo. *(El modo `🎥 TD` es una consola opcional únicamente para entorno local con TouchDesigner; en GitHub Pages WebGL opera de forma autónoma al 100 %).*
- **Indicador `MIDI` + `🎹 MIDI Learn`:** Muestra controladores USB/virtuales detectados, abre el panel de configuración MIDI y activa el aprendizaje por clic para mapear perillas y botones.
- **Utilidades del HUD:** Botón **`?`** (activa/desactiva tooltips explicativos), selector de **3 temas** (`🌙 Oscuro`, `⚡ Cyber`, `☀️ Claro`), **`↺ Reset`** (reinicia parámetros visuales y quita `Freeze` sin cortar la música), **Pantalla Completa (`⛶`)** y **Ocultar HUD (`👁️`)**.

### 🔹 Panel Lateral Izquierdo (Pestañas exclusivas)

#### 1. Pestaña `Audio`
- **🎵 Pista Local:** Carga archivos de audio (`MP3`, `WAV`, `FLAC`, `OGG`) con reproductor integrado (`▶/⏸` y `🔁 Loop`) y estado visual de decodificación.
- **🎙️ Entrada en Vivo:** Captura micrófono, interfaz USB o bus virtual (como *BlackHole* o *Loopback*) con botón **`🔊 Thru`** para monitorear por bocinas y selector desplegable de dispositivo.
- **📊 Niveles FFT & Ruteo:** Medidores en tiempo real para **`BASS`**, **`MID`** y **`HIGH`** con matriz de ruteo independiente (`Bajos → Deformar`, `Medios → Color`, `Agudos → Caleido`) y perilla de sensibilidad **`AUDIO SENS`**.
- **🌱 Bio-Input:** Entrada dedicada (`CC 80` y notas MIDI orgánicas) con interruptor **`🌱 Bio → 3D: ON/OFF`** para modular vida y pulsos en los mundos 3D.

#### 2. Pestaña `Medios & Escena`
- **🖼️ Fuente Activa & Transporte:** Subida de archivos locales (`JPG`, `PNG`, `GIF`, `MP4`, `WEBM`, `MOV`), zona **Drag & Drop**, **`📷 Cam`** (cámara web en vivo como textura reactiva), **`⏸ Pausa`** y **`⟲ Loop`**.
- **Galería y Muestras:** Miniaturas integradas listas para usar (`Ciudad Cyber`, `Danza Neon`, `Océano`, `Flores`, `Concierto`) más tus archivos cargados.
- **🔤 Texto 3D en Vivo:** Escribe títulos que se renderizan en tiempo real dentro de los mundos 3D o como tipografía cinética 2D, con selector de tipografía, estilo (`Neón`, `Sólido`, `Oro`, `Cian`), color y tamaño (mapeable a MIDI).
- **📐 Encuadre & Mix:** Controles de **`Pos X`**, **`Pos Y`**, **`Zoom`**, **`Opacidad`** (todos compatibles con `MIDI Learn`) y botón de restablecimiento.
- **🌦️ Clima & Clips Cloud (Acceso Libre, sin credenciales):**
  - **🌤️ Clima → Atmósfera:** Consulta el clima real de cualquier ciudad mediante **Open-Meteo** (pública y sin clave) para transformar la atmósfera 3D (cielo despejado, nubes volumétricas, niebla `FogExp2`, lluvia 3D y tormenta eléctrica reactiva al bajo), además de 3 presets locales instantáneos (**Tormenta**, **Solar**, **Niebla**).
  - **🎬 Loops Demo & Clips Públicos:** Incluye 4 loops procedurales locales de 1 clic (`⚡ Neon Pulse`, `🌊 Cyber Ocean`, `🌌 Nebula Drift`, `🔺 Grid Horizon`) que funcionan incluso sin internet, soporte para pegar cualquier URL directa `.mp4/.gif` y buscador público sin clave en **Wikimedia Commons**.

### 🔹 Rack Inferior de Performance (4 Módulos colapsables)
1. **`01 · Generador`:**
   - **4 Shaders 2D GLSL:** `Fluid`, `Vortex`, `Rings`, `Geo` (con interruptor `⚡ ON/OFF`).
   - **4 Mundos 3D Three.js:** `🦈 Ocean` (océano abisal con ballenas, tiburones, mantarrayas, medusas y cardúmenes), `🚗 Drive` (carretera infinita en primera persona con cabina reactiva, biomas y Titán), `🌿 Terra` (islas flotantes bioluminiscentes y loto fractal) y `👩‍🚀 Cosmos` (odisea espacial con casco HUD, nebulosas y naves).
   - Incluye **`🎲 Bioma`** (cambia de bioma/evento) y **`🚀 Auto-Cám`** (vuelo automático de cámara).
2. **`02 · Deformación`:** Pads **`⚡ Glitch`**, **`❄️ Freeze`**, **`🌀 CRT`**, **`✨ Clean`** y perillas de distorsión líquida, escala y caleidoscopio.
3. **`03 · Color & Feedback`:** Paletas instantáneas (**Original**, **Cyber**, **Infra**, **Mono**), pads **`💥 Flash`** y **`🌗 Invert`**, más perillas de estelas de feedback, aberración cromática y rotación de tono (`Hue`).
4. **`04 · Secuenciador`:**
   - Reloj maestro **`BPM`** con candado (`🔒`), **`🥁 TAP`** y **`⚡ Pulso`** LFO configurable por división (`1/4` a `x4`), forma de onda (`Sine`, `Saw`, `Square`, `Tri`) y destino.
   - **`🚀 Auto-Show`**, **`▶ Seq`** y banco de **8 CUEs** disparables en vivo, con editor (**`✏️ Editar`**) para asignar fuente, duración en beats/segundos y exportar/importar shows completos en formato **`.vortex.json`**.

---

## 🎹 3. Control MIDI USB / DAW (Web MIDI Nativo)

VORTEX detecta automáticamente controladores MIDI USB y buses virtuales (como *IAC Driver* o *loopMIDI*) usando `navigator.requestMIDIAccess`:
- **Modo de perillas (`Auto` / `Absoluto` / `Relativo`):** Detecta por cada CC si el hardware envía valores absolutos (`0–127`) o pulsos infinitos (*Offset Binary*, *Complemento a 2*, *Sign-Bit*) con aceleración progresiva ajustable.
- **Aislamiento `DAW` vs `BIO`:** Permite separar puerto y canal MIDI entre tu DAW (Ableton Live, Logic Pro, etc.) y sensores orgánicos (`Bio-Input`).
- **Notas FX y `🎛️ Mapa Ableton` (`C3 = 60`):** Carga en 1 clic el mapa estándar (`C1–G1` → CUE 1–8; `C2–G2` → Flash, Glitch Gate, Invert Gate, Freeze Gate, CRT Gate, Pulso, Bioma y Auto-Cám).
- **Modulación Melódica y Reloj:** Envía el *Pitch* (`C1–C5`) a cualquier parámetro visual, usa *Velocity* como pulso de impacto y sincroniza el BPM/transporte mediante **MIDI Clock (`0xF8` / `Start` / `Stop`)**.
- **Compatibilidad:** Disponible de forma nativa en **Chrome** y **Edge** (sobre `HTTPS` o `localhost`). En **Safari** o **Firefox**, la app muestra un aviso limpio en el indicador MIDI sin bloquear el resto del sistema.

---

## ⌨️ 4. Atajos de Teclado

| Tecla | Qué hace exactamente |
| --- | --- |
| `1` – `8` | Dispara el **CUE 1 al CUE 8** del Secuenciador de Show (en modo WebGL). |
| `Espacio` | Dispara **Flash**; en 3D **Drive** además cambia de bioma/evento de carretera y en 3D **Ocean** lanza un pulso bioluminiscente. |
| `H` | Oculta o muestra el **HUD** (modo lienzo limpio para proyección). |
| `F` | Activa o sale de **Pantalla Completa**. |
| `Shift` + `R` | **Reset Visual**: restablece los parámetros visuales y descongela (`Freeze OFF`) sin detener el audio. |
| `R` | *(Mundos 3D)* Restablece la **posición y órbita de la cámara 3D**. |
| `W` / `↑` | *(Mundos 3D)* Acerca / avanza la cámara 3D. |
| `S` / `↓` | *(Mundos 3D)* Aleja / retrocede la cámara 3D. |
| `A` / `←` | *(Mundos 3D)* Orbita la cámara hacia la **izquierda** (en **Drive**, gira la dirección a la izquierda). |
| `D` / `→` | *(Mundos 3D)* Orbita la cámara hacia la **derecha** (en **Drive**, gira la dirección a la derecha). |
| `Q` / `E` | *(Mundos 3D)* **Baja** (`Q`) o **sube** (`E`) la altura vertical de la cámara 3D. |
| `Esc` | Cierra modales o popovers (MIDI / Editor de CUE), oculta tooltips, sale de **MIDI Learn** o quita el foco en campos de texto. |
| `Supr` / `Retroceso` | *(Con MIDI Learn activo)* Desvincula el mapeo MIDI (Nota o CC) del control armado actualmente. |
| `↑` / `→` y `↓` / `←` *(en una perilla enfocada)* | Aumenta o disminuye el valor de la perilla rotativa (con `Shift` avanza 5× más rápido). |
| `Inicio` (`Home`) / `Fin` (`End`) *(en una perilla enfocada)* | Lleva la perilla enfocada directamente a su valor **mínimo** o **máximo**. |
| `Enter` | Acepta la advertencia inicial; en campos de Clima o Clips ejecuta la búsqueda/sincronización; en Nombre de CUE confirma el nombre. |

---

## 🛠️ 5. Ficha Técnica (Tecnologías y APIs)

- **Motor 3D:** Three.js `r128` (`0.128.0`, incluido localmente en `three.min.js`), `WebGLRenderer`, `ACESFilmicToneMapping`, `sRGBEncoding`, **44** `THREE.ShaderMaterial` personalizados y **9** `THREE.InstancedMesh`.
- **Motor 2D y Post-procesamiento:** WebGL 1.0 nativo (`webgl` / `experimental-webgl`) con cadena ping-pong FBO y Tone Mapping ACES Filmic.
- **Formato de Shaders:** GLSL ES 1.00 (`precision highp/mediump float`).
- **APIs Web nativas:** Web Audio API (`AudioContext`, `AnalyserNode` FFT 1024, `MediaElementAudioSourceNode`, `MediaStreamAudioSourceNode`, `GainNode`), MediaDevices API (`getUserMedia`, `enumerateDevices`), Web MIDI API (`navigator.requestMIDIAccess`), Canvas 2D API (`captureStream`, tipografía cinética), FileReader / ObjectURL, Drag & Drop API, Fullscreen API, `fetch` + `AbortController` y `localStorage`.
- **Servicios públicos abiertos (sin credenciales):** Open-Meteo (Geocoding + Forecast WMO) y Wikimedia Commons API (`origin=*`).
- **Frontend:** HTML5, CSS3 y JavaScript ES6+ Vanilla (100 % estático, cero bundlers o dependencias externas en ejecución).

### Permisos del navegador y seguridad
- El micrófono/interfaz de audio, la cámara web y el acceso Web MIDI requieren permiso explícito del usuario y contexto seguro (`HTTPS` en GitHub Pages o `localhost`). Si un permiso es denegado o no hay hardware conectado, VORTEX muestra una guía clara en pantalla y continúa operando con audio local y generadores visuales.
- **Aviso de fotosensibilidad:** VORTEX genera destellos estroboscópicos y patrones de alto contraste en tiempo real; usa el botón `✨ Clean` o `↺ Reset` en cualquier momento para suavizar la escena.

---

## 📂 6. Estructura del Paquete para GitHub (`LISTO_PARA_GITHUB/`)

```text
LISTO_PARA_GITHUB/
├── index.html          # Estructura del HUD, modales, overlay de carga y enlaces
├── style.css           # Sistema visual modular (temas Oscuro, Cyber y Claro)
├── app.js              # Orquestador principal, secuenciador, audio, medios y APIs abiertas
├── visualEngine.js     # Motor WebGL 1.0 (shaders GLSL 2D, cadena TOP y FBO ping-pong)
├── threeEngine.js      # 4 mundos 3D en Three.js + texto 3D cinético + clima 3D
├── three.min.js        # Bundle local de Three.js r128 (0.128.0)
├── midiAndBridge.js    # Motor Web MIDI universal (CC abs/rel, notas Gate/Trigger, Clock)
├── knobComponent.js    # Componente de perillas rotativas accesibles con MIDI Learn
├── tooltipManager.js   # Sistema de ayuda contextual (?)
├── media/              # Imágenes y miniaturas de muestra incluidas
│   └── thumbs/
└── README.md           # Documentación del proyecto
```
