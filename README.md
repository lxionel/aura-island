# Aura Island

Isla dinámica **multiplataforma (Linux y Windows)** de código abierto (licencia MIT), con estética minimalista en negro puro, animaciones elásticas fluidas y consumo mínimo en reposo (`~1%` CPU).

## Funciones principales

- **Música y letras sincronizadas:**
  - Control multimedia nativo en **Linux** (MPRIS2: Spotify, VLC, navegadores, etc.) y **Windows 10/11** (WinRT SMTC).
  - Vista expandida con letras sincronizadas tipo karaoke desde **LRCLIB**, brillo ambiental del color de la portada y barra de letra en vivo al cerrar la isla.
- **Pomodoro:**
  - Rondas configurables de Enfoque, Descanso corto y Descanso largo con aviso sonoro y cuenta regresiva en vivo visible en la isla cerrada.
- **Notificaciones en tiempo real:**
  - Historial en diseño monocromo Apple, sonido de **campanita cristalina**, aviso animado en la isla cerrada y botón para silenciar o limpiar.
- **Calendario:**
  - Mini calendario mensual interactivo (L–D) con recordatorios guardados por día y cambio automático al pasar de medianoche.
- **Monitor y Controles del Sistema:**
  - Anillos radiales SVG en vivo para **CPU, RAM y Batería**, deslizadores precisos de **Volumen y Brillo**, y controles rápidos de **Micrófono** y **Silencio (No molestar)**.
- **Centro de Control:**
  - Controles reales de **Wi-Fi** (con nombre de red), **Bluetooth**, **Perfil de energía** (Ahorro / Equilibrado / Rendimiento), **Pantalla activa (Café)**, **No molestar**, **Captura de pantalla** y **Bloqueo de sesión**.
- **Archivos (Shelf) y Tareas:**
  - Zona de arrastrar y soltar archivos temporales y lista de tareas diarias con barra de progreso.
- **Avisos de batería en tiempo real:**
  - Detección instantánea al conectar/desconectar el cargador y alertas al bajar de 20% y 10%, con sonidos diferenciados para cada evento.
- **Navegación y personalización:**
  - Gesto horizontal con **2 dedos en el touchpad** para cambiar de pestaña.
  - Dock de puntos inferiores que se transforma en barra de iconos al pasar el cursor.
  - Ventana de **Configuración** independiente con sección **Pestañas** para activar, ocultar y reordenar cualquier módulo.
  - Atajo global **`Ctrl + Alt + Espacio`** y menú en la bandeja del sistema.

## Descarga directa (Windows y Linux)

Descarga el instalador listo para tu sistema desde la página de **[Releases](https://github.com/lxionel/aura-island/releases)**:

- **Windows 10/11:** `Aura Island Setup *.exe` (instalador) o `Aura Island *.exe` (portable, sin instalar).
- **Linux universal:** `Aura Island-*.AppImage`.
- **Ubuntu / Debian / Mint:** `aura-island_*_amd64.deb`.
- **Fedora / openSUSE / RHEL:** `aura-island-*.x86_64.rpm`.

Al abrir la app instalada por primera vez, se activa automáticamente el inicio con el sistema (puedes apagarlo en cualquier momento desde *Configuración*) y en **KDE Plasma (Wayland/X11)** se configura automáticamente la regla de ventana siempre encima.

## Compatibilidad

| Plataforma | Soporte | Notas |
| --- | --- | --- |
| **Linux (KDE Plasma 6 / GNOME / X11 / Wayland)** | Completo | Requiere Python 3 + `dbus` (preinstalado en la mayoría de distros), PipeWire/PulseAudio (`wpctl`/`pactl`), `nmcli` (Wi-Fi) y `bluetoothctl` (Bluetooth). En KDE Plasma Wayland la regla de ventana "Mantener encima" para `Aura Island` se aplica automáticamente en el primer arranque. |
| **Windows 10 / 11** | Completo (sin notificaciones del sistema) | Música (SMTC), volumen, brillo, batería, micrófono, Wi-Fi, Bluetooth, pantalla activa, captura y bloqueo funcionan de forma nativa vía PowerShell/WinRT. *Nota:* La lectura de notificaciones externas de otras apps de Windows requiere un paquete firmado MSIX, por lo que en Windows las notificaciones externas del Centro de Actividades no se interceptan automáticamente. |

## Ejecutar desde el código fuente

Requiere **Node.js 20+**:

```bash
npm install
npm start
```

Modo desarrollo con recarga en caliente:

```bash
npm run dev
```

## Generar instaladores

### Linux (`.AppImage`, `.deb` y `.rpm`)
```bash
npm run dist:linux
```

### Windows 10/11 (Instalador `.exe` y versión portable)
Ejecutar en Windows (o automáticamente en **GitHub Actions** creando un tag `v2.0.0`):

```bash
npm install
npm run dist:win
```

Los ejecutables se generan en la carpeta `release/`.

## Licencia

MIT — libre para usar, modificar y compartir.
