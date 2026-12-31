# Live Arch Lens — Design System

Sistema visual para herramientas de arquitectura en tiempo real (**Operate mode**): alta densidad de información, contraste nítido en modo oscuro y cero ruido decorativo.

## 1. Superficies y Elevación (Blueprint Jewel-Tone)

| Token | Valor | Uso |
| :--- | :--- | :--- |
| `--bg-canvas` | `#020617` | Lienzo principal (`slate-950`) con cuadrícula arquitectónica de `40px` |
| `--bg-elevated` | `#0B1120` | Barra de herramientas, controles, minimapa y paneles flotantes |
| `--bg-card` | `#0F172A` | Máscara opaca base bajo rellenos translúcidos Jewel-Tone |
| `--bg-card-hover` | `#17233A` | Estado hover o foco activo |
| `--bg-input` | `#070D19` | Campos de búsqueda, chips contenedores y resúmenes |
| `--border-subtle` | `#1E293B` | Grilla técnica y separadores internos |
| `--border-strong` | `#334155` | Contorno de tarjetas, contenedores punteados y controles |

## 2. Paleta Semántica por Capa, Rol y Flujo

- **`FRONTEND` / `HTTP`:** `#22D3EE` (relleno tarjeta `rgba(8, 51, 68, 0.48)` sobre `#0F172A`)
- **`ENDPOINT`:** `#FBBF24` (relleno tarjeta `rgba(120, 53, 15, 0.40)` sobre `#0F172A`)
- **`SERVICE` / `INJECTION`:** `#A78BFA` (relleno tarjeta `rgba(76, 29, 149, 0.42)` sobre `#0F172A`)
- **`MODEL` / `REFERENCE`:** `#34D399` (relleno tarjeta `rgba(6, 78, 59, 0.46)` sobre `#0F172A`)
- **Roles Especiales:**
  - `AUTH` (Seguridad / JWT / Guards): `#FB7185` (relleno `rgba(136, 19, 55, 0.46)` y flujos punteados rosas)
  - `EVENT_BUS` (Colas / Kafka / RabbitMQ / Eventos): `#FB923C` (relleno `rgba(154, 52, 18, 0.42)`)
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
