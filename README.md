<div align="center">

![Live Arch Lens Hero](media/readme-hero.svg)

[![Version](https://img.shields.io/badge/version-0.3.0-38BDF8?style=flat-square&logo=visualstudiocode&logoColor=white)](package.json)
[![VS Code](https://img.shields.io/badge/VS%20Code-%5E1.85.0-007ACC?style=flat-square&logo=visualstudiocode&logoColor=white)](package.json)
[![Open VSX](https://img.shields.io/badge/Open%20VSX-Antigravity%20Ready-A78BFA?style=flat-square)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](tsconfig.json)
[![React Flow](https://img.shields.io/badge/React%20Flow-12-FF0072?style=flat-square&logo=react&logoColor=white)](webview-ui/package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-34D399?style=flat-square)](LICENSE)

**Observa en tiempo real cómo evoluciona la arquitectura y el flujo de datos de tu proyecto mientras tú o un agente de IA escriben código.**

[¿Para qué sirve?](#-para-qué-sirve) · [Cómo funciona](#-flujo-en-tiempo-real) · [Lenguajes soportados](#-lenguajes-y-frameworks-soportados) · [Tutorial de uso](#-tutorial-rápido-de-uso) · [Desarrollo y Debug](#-desarrollo-y-empaquetado)

</div>

---

## 🎯 ¿Para qué sirve?

Cuando trabajas en proyectos medianos o grandes (o cuando un agente de IA genera múltiples archivos a la vez), es fácil perder el mapa mental de **qué pantalla llama a qué endpoint, qué servicio procesa la lógica y qué modelo toca la base de datos**.

**Live Arch Lens** escanea tu workspace en milisegundos —sin Java, Graphviz ni servidores externos— y dibuja un grafo interactivo por capas conectado directamente a tu código:

- **⚡ Agent Activity Pulse (30s):** Cada archivo creado o editado brilla automáticamente en el diagrama con un badge **`Nuevo`** o **`Editado`** durante 30 segundos.
- **🧭 Navegación Bidireccional:** Haz clic en cualquier nodo del diagrama para abrir el archivo exacto y posicionar el cursor en la línea declarada (`L15`, `L42`, etc.).
- **🧩 Vista por Módulos + Drill-down:** En proyectos grandes (+25 archivos), agrupa automáticamente por dominio de negocio (`payments`, `auth`, `citas`, `analytics`, etc.) y te permite entrar con 1 clic a explorar las capas internas de cada módulo.
- **🔦 Modo Focus / Spotlight:** Pasa el cursor o haz clic sobre un nodo para atenuar el resto del grafo y resaltar únicamente su cadena conectada (`Frontend → Endpoint → Service → Model`).

---

## ✨ Flujo en Tiempo Real

<div align="center">

![Live Arch Lens Flow](media/readme-flow.svg)

</div>

> 💡 **Espacio reservado para capturas reales:**  
> Cuando subas tus capturas o GIFs al repositorio (por ejemplo en `docs/images/`), puedes reemplazar este bloque:
>
> ```markdown
> ![Vista de Módulos](docs/images/modules-view.png)
> ![Modo Focus en acción](docs/images/focus-demo.gif)
> ```

---

## 🧱 Lenguajes y Frameworks Soportados

El escáner (`src/scanner/projectScanner.ts`) clasifica automáticamente cada archivo en **4 capas arquitectónicas** y resuelve llamadas HTTP, `imports`, inyecciones de constructor e implementaciones (`Interface → Impl`):

| Capa | Color | Qué detecta |
| :--- | :---: | :--- |
| **`FRONTEND`** | 🔵 Azul | **React / Next.js** (`.tsx`, `.jsx`, hooks), **Flutter / Dart** (`StatelessWidget`, `StatefulWidget`, `ConsumerWidget`, `GetView`), clientes HTTP (`fetch`, `axios`, `http`, `Dio`). |
| **`ENDPOINT`** | 🟠 Ámbar | **Java** (Spring Boot `@RestController`, `@GetMapping`, `@PostMapping`, Jakarta JAX-RS), **Python** (FastAPI, Flask, Django `urls.py` / DRF), **Node/TS** (Express, NestJS, Next.js `route.ts`). |
| **`SERVICE`** | 🟣 Violeta | **Java** (`@Service`, `@Repository`, `JpaRepository`, `*ServiceImpl`), **Flutter** (`Bloc`, `Cubit`, `ChangeNotifier`, `StateNotifier`, `GetxController`, `*_service.dart`), **Python/TS** (`*Service`, `*_service.py`, `usecases`, `requests`/`httpx`). |
| **`MODEL`** | 🟢 Verde | **Java** (`@Entity`, `@Table`, `@Id`), **Python** (Pydantic `BaseModel`, SQLAlchemy, SQLModel, Django ORM), **Flutter** (`fromJson`/`toJson`, `@freezed`, `@JsonSerializable`), **Prisma** (`.prisma`), **TypeORM / Mongoose / SQL** (`.sql`). |

---

## 🚀 Tutorial Rápido de Uso

### Paso 1: Instalar la extensión (`.vsix`)
1. Descarga o compila el archivo `live-arch-lens-0.3.0.vsix`.
2. En **VS Code** o **Antigravity**, abre el panel de **Extensiones** (`Ctrl + Shift + X`).
3. Haz clic en el menú **`...`** (arriba a la derecha del panel) → **`Install from VSIX...`** y selecciona el archivo `.vsix`.

<!-- TODO: Agregar captura de instalación VSIX aquí -->

### Paso 2: Abrir el Mapa de Arquitectura
Tienes dos formas de abrirlo:
- Haz clic en el icono de **Live Arch Lens** en la **Activity Bar** (barra lateral izquierda).
- O presiona `Ctrl + Shift + P` y ejecuta:
  ```text
  Live Arch Lens: Open Architecture Map (Editor Tab)
  ```

### Paso 3: Explorar proyectos grandes sin aglomeración
1. **Vista Macro (`Módulos`):** Si tu proyecto tiene 25 o más nodos, se abrirá agrupado por módulos de negocio. Pasa el mouse por encima para ver qué módulos se comunican entre sí.
2. **Drill-down:** Haz clic en cualquier tarjeta de **Módulo** para entrar y ver sus 4 capas internas (`Frontend → Endpoint → Service → Model`). Usa **`← Volver a módulos`** o la tecla **`Esc`** para regresar.
3. **Modo Focus + Salto al Código:** Dentro de la vista de archivos, haz clic en cualquier nodo para iluminar su cadena exacta de dependencias y abrir el código al lado en la línea precisa.
4. **Filtros rápidos:** Usa **`Ver todo`**, **`Frontend → API`**, **`Solo Backend`**, el buscador por ruta/clase o los chips de cada capa.

<!-- TODO: Agregar captura del Drill-down y Modo Focus aquí -->

---

## 🛠️ Desarrollo y Empaquetado

Si quieres clonar el repositorio, modificar el escáner o compilar tu propio `.vsix`:

### 1. Instalar dependencias y compilar
```bash
npm install
npm run typecheck
npm run compile
```

### 2. Probar en modo Debug (`F5`)
El repositorio ya incluye `.vscode/launch.json` y una carpeta políglota de ejemplo (`demo-workspace/`) con **Flutter + Java Spring Boot + Python FastAPI + React/TS**:
1. Abre esta carpeta en VS Code / Antigravity.
2. Presiona **`F5`** (configuración *"Run Live Arch Lens (Demo Workspace)"*).
3. En la nueva ventana que se abre, ejecuta `Live Arch Lens: Open Architecture Map (Editor Tab)`.
4. Edita y guarda cualquier archivo de `demo-workspace/` (`Ctrl + S`) para ver el **Agent Activity Pulse** en vivo.

### 3. Watch en vivo y empaquetado `.vsix`
```bash
# Compilación continua mientras desarrollas
npm run watch

# Generar instalable .vsix limpio (~144 KB)
npm run package
```

---

## 📄 Licencia

Distribuido bajo licencia [MIT](LICENSE).
