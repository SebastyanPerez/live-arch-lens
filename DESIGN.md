# Live Arch Lens — Design System

Sistema visual para herramientas de arquitectura en tiempo real (**Operate mode**): alta densidad de información, contraste nítido en modo oscuro y cero ruido decorativo.

## 1. Superficies y Elevación

| Token | Valor | Uso |
| :--- | :--- | :--- |
| `--bg-canvas` | `#0B0E14` | Lienzo principal del grafo y scrollbars |
| `--bg-elevated` | `#111620` | Barra de herramientas, controles, minimapa y paneles flotantes |
| `--bg-card` | `#141A26` | Tarjetas de nodos (`ArchNode` / `ModuleNode`) y botones |
| `--bg-card-hover` | `#192131` | Estado hover o foco activo |
| `--bg-input` | `#0D121A` | Campos de búsqueda, chips contenedores y resúmenes |
| `--border-subtle` | `#202938` | Separadores internos y bordes en reposo |
| `--border-strong` | `#2F3D54` | Contorno de tarjetas y controles interactivos |

## 2. Paleta Semántica por Capa y Flujo

- **`FRONTEND` / `HTTP`:** `#38BDF8` (tint `rgba(56, 189, 248, 0.11)`)
- **`ENDPOINT`:** `#F59E0B` (tint `rgba(245, 158, 11, 0.11)`)
- **`SERVICE` / `INJECTION`:** `#A78BFA` (tint `rgba(167, 139, 250, 0.11)`)
- **`MODEL` / `REFERENCE`:** `#34D399` (tint `rgba(52, 211, 153, 0.11)`)
- **Pulso de Actividad IA (`30s`):**
  - `Nuevo`: `#22C55E`
  - `Editado`: `#FBBF24`

## 3. Tipografía y Geometría

- **Sans (`--font-sans`):** Títulos de tarjetas (`13px` / `650`), controles (`11.5px`), encabezados.
- **Mono (`--font-mono`):** Rutas relativas, verbos HTTP, contadores (`tabular-nums`), líneas (`L15`).
- **Radios:** `12px–13px` en tarjetas de nodo, `7px` en botones/inputs, `999px` en badges y pills.

## 4. Movimiento y Accesibilidad

- **Curva estándar:** `cubic-bezier(0.22, 1, 0.36, 1)` (`150ms–200ms`) para hover, entradas de paneles flotantes y atenuación de Focus Mode.
- **Adaptabilidad (`@container`):** La barra superior se compacta automáticamente cuando el Webview vive en la barra lateral estrecha (`<= 440px`) y se expande en pestaña del editor.
- **Reduced Motion:** `@media (prefers-reduced-motion: reduce)` desactiva animaciones de pulso y transiciones.
