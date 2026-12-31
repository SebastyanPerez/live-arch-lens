<div align="center">

![Live Arch Lens Hero](media/readme-hero.svg)

[![Version](https://img.shields.io/badge/version-0.8.0-22D3EE?style=flat-square&logo=visualstudiocode&logoColor=white)](package.json)
[![VS Code](https://img.shields.io/badge/VS%20Code-%5E1.85.0-007ACC?style=flat-square&logo=visualstudiocode&logoColor=white)](package.json)
[![Open VSX](https://img.shields.io/badge/Open%20VSX-Antigravity%20Ready-A78BFA?style=flat-square)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](tsconfig.json)
[![Tests](https://img.shields.io/badge/tests-node%20--test%20passing-22C55E?style=flat-square)](test/scanner.test.ts)
[![License: MIT](https://img.shields.io/badge/License-MIT-34D399?style=flat-square)](LICENSE)

**Observa en tiempo real cómo evoluciona la arquitectura y el flujo de datos de tu proyecto mientras tú o un agente de IA escriben código.**

[¿Para qué sirve?](#-para-qué-sirve) · [Flujo en tiempo real](#-flujo-en-tiempo-real) · [Lenguajes soportados](#-lenguajes-y-frameworks-soportados) · [Controles y atajos](#-controles-y-atajos) · [Seguridad y rendimiento](#-seguridad-y-rendimiento) · [Instalación y desarrollo](#-instalación-local-vsix-y-desarrollo)

</div>

---

## 🎯 ¿Para qué sirve?

Cuando trabajas en proyectos medianos o grandes (o cuando un agente de IA genera múltiples archivos en ráfaga), es fácil perder el mapa mental de **qué pantalla llama a qué endpoint, qué servicio procesa la lógica y qué modelo toca la base de datos**.

**Live Arch Lens** escanea tu workspace en milisegundos —sin Java, Graphviz, servidores externos ni API keys— y dibuja un grafo interactivo por capas conectado directamente a tu código:

- **⚡ Agent Activity Pulse (30s):** Cada archivo creado o editado brilla automáticamente en el diagrama con un badge **`Nuevo`** o **`Editado`** durante 30 segundos y se apaga solo al expirar la ventana.
- **🧭 Navegación Bidireccional y Reportes Ejecutivos:** Haz clic en un nodo para abrir el código en la línea exacta, o activa **`Seguir`** para que el grafo enfoque automáticamente el archivo abierto en el editor. Conserva tu zoom/posiciones entre guardados y exporta en 1 clic a **Mermaid (`.mmd`)**, **SVG (`.svg`)** o **Reporte Ejecutivo HTML autónomo (`.html`)** con tarjetas de resumen.
- **📐 Diseño Blueprint Jewel-Tone:** Lienzo técnico `#020617` con cuadrícula de `40px`, contenedores punteados por capa (*Bounded Contexts*), flechas direccionales, etiquetas automáticas de stack (`Spring Boot`, `FastAPI`, `Flutter`, `React`, `JPA`) y detección visual de nodos **`AUTH`** (seguridad/JWT en rosa) y **`BUS`** (colas/eventos en naranja).
- **🧩 Navegación para Proyectos Grandes (200+ archivos):**
  - **Vista `Módulos` + Drill-down:** En proyectos con 25 o más nodos agrupa automáticamente por dominio (`payments`, `analytics`, `citas`, etc.) y permite entrar con 1 clic a sus capas internas.
  - **`Ocultar Hubs` y `Solo conectados`:** Oculta en reposo los cables repetitivos hacia modelos/servicios muy compartidos (`8+` referencias) y los archivos aislados sin conexiones.
  - **Sub-grilla multi-columna y Zoom Semántico (LOD):** Evita torres verticales largas y simplifica las tarjetas al alejar el zoom (`< 0.52`).
  - **Barra adaptable (`@container`):** Se compacta automáticamente en la barra lateral estrecha (Activity Bar) y despliega todos los controles en pestaña amplia del editor.
- **🗂️ Soporte Multi-Root y Empty State:** Escanea múltiples carpetas raíz simultáneamente (ej. `frontend` y `backend` en un mismo workspace) prefijando los IDs para evitar colisiones, y muestra una guía clara cuando no hay carpeta abierta.

---

## ✨ Flujo en Tiempo Real

<div align="center">

![Live Arch Lens Flow](media/readme-flow.svg)

</div>

---

## 🧱 Lenguajes y Frameworks Soportados

Actualmente el escáner (`src/scanner/projectScanner.ts`) está adaptado para estos lenguajes y extensiones:

- ![TypeScript](https://img.shields.io/badge/TypeScript%20%2F%20JS-3178C6?style=flat-square&logo=typescript&logoColor=white) ![React](https://img.shields.io/badge/React%20%2F%20Next.js-20232A?style=flat-square&logo=react&logoColor=61DAFB) — `.ts`, `.tsx`, `.js`, `.jsx` (React, Next.js App Router, Express, NestJS, TypeORM, Drizzle, Mongoose, `fetch`, `axios`).
- ![Java](https://img.shields.io/badge/Java-ED8B00?style=flat-square&logo=openjdk&logoColor=white) ![Spring Boot](https://img.shields.io/badge/Spring%20Boot-6DB33F?style=flat-square&logo=springboot&logoColor=white) — `.java` (`@RestController`, `@Service`, `@Repository`, `JpaRepository`, `@Entity`, Jakarta JAX-RS).
- ![Python](https://img.shields.io/badge/Python-3776AB?style=flat-square&logo=python&logoColor=white) ![FastAPI](https://img.shields.io/badge/FastAPI%20%2F%20Django-009688?style=flat-square&logo=fastapi&logoColor=white) — `.py` (FastAPI, Flask, Django / DRF, Pydantic, SQLAlchemy, SQLModel, `requests`, `httpx`).
- ![Flutter](https://img.shields.io/badge/Flutter-02569B?style=flat-square&logo=flutter&logoColor=white) ![Dart](https://img.shields.io/badge/Dart-0175C2?style=flat-square&logo=dart&logoColor=white) — `.dart` (Widgets, `Bloc`, `Cubit`, `Provider`, `GetX`, modelos `fromJson`/`freezed`/`JsonSerializable`, `http`, `Dio`).
- ![Prisma](https://img.shields.io/badge/Prisma-2D3748?style=flat-square&logo=prisma&logoColor=white) ![SQL](https://img.shields.io/badge/SQL-336791?style=flat-square&logo=postgresql&logoColor=white) — `.prisma`, `.sql` (modelos Prisma y tablas `CREATE TABLE`).

> *Nota: otros lenguajes como C#, Go, PHP o Ruby aún no cuentan con parser dedicado en esta versión.*

Clasificación automática en **4 capas arquitectónicas**:

| Capa | Color | Qué detecta |
| :--- | :---: | :--- |
| **`FRONTEND`** | 🔵 Azul | **React / Next.js** (`.tsx`, `.jsx`, hooks), **Flutter / Dart** (`StatelessWidget`, `StatefulWidget`, `ConsumerWidget`, `GetView`), clientes HTTP (`fetch`, `axios`, `http`, `Dio`). |
| **`ENDPOINT`** | 🟠 Ámbar | **Java** (Spring Boot `@RestController`, `@GetMapping`, `@PostMapping`, Jakarta JAX-RS), **Python** (FastAPI, Flask, Django `urls.py` / DRF), **Node/TS** (Express, NestJS, Next.js `route.ts`). |
| **`SERVICE`** | 🟣 Violeta | **Java** (`@Service`, `@Repository`, `JpaRepository`, `*ServiceImpl`), **Flutter** (`Bloc`, `Cubit`, `ChangeNotifier`, `StateNotifier`, `GetxController`, `*_service.dart`), **Python/TS** (`*Service`, `*_service.py`, `usecases`, `requests`/`httpx`). |
| **`MODEL`** | 🟢 Verde | **Java** (`@Entity`, `@Table`, `@Id`), **Python** (Pydantic `BaseModel`, SQLAlchemy, SQLModel, Django ORM), **Flutter** (`fromJson`/`toJson`, `@freezed`, `@JsonSerializable`), **Prisma** (`.prisma`), **TypeORM / Mongoose / SQL** (`.sql`). |

---

## 🎮 Controles y Atajos

| Acción | Resultado |
| :--- | :--- |
| **Pasar el cursor (`Hover`)** | Tras `180ms`, abre el tooltip flotante con resumen estático, métodos o campos `PK`/`FK`. En grafos `<= 80` nodos también resalta la cadena conectada; en grafos densos (`> 80`) evita recálculos para mantener fluidez. |
| **Clic en un nodo** | Fija el **Modo Focus** (ilumina toda su cadena `Frontend → Endpoint → Service → Model`), abre el **Mini-Inspector** y salta al archivo en la línea exacta. |
| **Arrastrar un nodo** | Permite reacomodar tarjetas libremente en el lienzo (`grab`/`grabbing`) sin disparar apertura accidental de archivos ni parpadeo de tooltips. |
| **Clic en lienzo vacío o `Esc`** | Limpia el **Modo Focus** y cierra el Mini-Inspector (o regresa a la vista de módulos si estás dentro de un Drill-down). |
| **Botones de barra superior** | Alternar **`Módulos` \| `Archivos`**, presets **`Ver todo` \| `Frontend → API` \| `Solo Backend`**, **`Solo conectados`**, **`Ocultar Hubs`**, buscador por ruta/clase, **`Centrar`** y **`Re-escanear`**. |

---

## 🔒 Seguridad y Rendimiento

- **100% Local y Offline:** Todo el análisis ocurre dentro del Extension Host; ningún archivo ni fragmento de código sale de tu máquina.
- **Hardening del Webview y Extension Host:** Política CSP estricta con `nonce` criptográfico, `localResourceRoots` acotado a `dist/webview/`, validación en runtime de mensajes Webview y verificación anti-*Path Traversal* (`isPathInsideRoots`) antes de abrir cualquier documento.
- **Protección Anti-ReDoS:** Expresiones regulares con cuantificadores acotados y corte temprano en líneas extensas (`> 300` caracteres) para evitar bloqueos con archivos minificados.
- **Escaneo Eficiente:** Comprobación de `fs.stat` previa a `fs.readFile` (descarta archivos `> 512 KB` antes de cargarlos en RAM), pool de concurrencia acotado (`24` archivos simultáneos, tope de `5000` archivos) y cola `rescanQueued` para ráfagas de edición de agentes de IA.

---

## 🚀 Instalación Local (`.vsix`) y Desarrollo

### Paso 1: Instalar `live-arch-lens-0.8.0.vsix` (~162 KB)
1. Descarga o compila el archivo `live-arch-lens-0.8.0.vsix`.
2. En **VS Code** o **Antigravity**, abre **Extensiones** (`Ctrl + Shift + X`).
3. Haz clic en **`...`** (arriba a la derecha del panel) → **`Install from VSIX...`** y selecciona `live-arch-lens-0.8.0.vsix`.
4. Abre el icono de **Live Arch Lens** en la Activity Bar o ejecuta con `Ctrl + Shift + P`:
   ```text
   Live Arch Lens: Open Architecture Map (Editor Tab)
   ```

### Paso 2: Desarrollo, Tests y Empaquetado
```bash
# Instalar dependencias
npm install

# Ejecutar suite de pruebas unitarias (node --test)
npm test

# Verificación estricta de TypeScript (Extension Host + Webview)
npm run typecheck

# Compilación en vivo mientras desarrollas
npm run watch

# Generar paquete .vsix limpio (~156 KB)
npm run package
```

Para probar en modo Debug (**`F5`**), abre la carpeta del proyecto en VS Code / Antigravity y selecciona la configuración **"Run Live Arch Lens (Demo Workspace)"** incluida en `.vscode/launch.json`, que abre `demo-workspace/` con ejemplos reales de **Flutter + Java Spring Boot + Python FastAPI + React/TS**.

---

## 📄 Licencia

Distribuido bajo licencia [MIT](LICENSE).
