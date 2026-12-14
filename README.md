# Live Arch Lens

Visualizador interactivo de arquitectura y flujo de datos en tiempo real para **VS Code** y **Open VSX (Antigravity)**.

Diseñado para observar cómo evoluciona un proyecto por capas arquitectónicas (`FRONTEND` → `ENDPOINT` → `SERVICE` → `MODEL`) mientras un desarrollador o un agente de IA crea y modifica código.

## Características del MVP

- **Escáner Semántico Políglota sin dependencias pesadas:** Clasifica módulos **Flutter/Dart** (`Widgets/Screens`, `Bloc/Provider/GetX/Services`, `Dio`/`http`, modelos `fromJson`/`freezed`), **Java** (Spring Boot, JAX-RS, `JpaRepository`, interfaces `*Service` → `*ServiceImpl`, entidades JPA), **Python** (FastAPI, Flask, Django/DRF, Pydantic, SQLAlchemy, `requests`/`httpx`), **TypeScript/React**, **Prisma** y **SQL** en 4 capas arquitectónicas.
- **Agent Activity Pulse (30s):** Detecta creaciones y modificaciones en tiempo real mediante `FileSystemWatcher` (con *debounce* de 400ms) e ilumina los nodos recién intervenidos con indicadores `Nuevo` o `Editado`.
- **Navegación Bidireccional al Código:** Haz clic sobre cualquier nodo del grafo `@xyflow/react` para abrir el archivo exacto y posicionar el cursor en la línea declarada (`lineNumber`).
- **Auto-Layout Jerárquico (`LR`):** Impulsado por `@dagrejs/dagre`, con filtros rápidos (`Ver todo`, `Frontend → API`, `Solo Backend`), filtros por capa individual y buscador instantáneo.

## Comandos

- `Live Arch Lens: Open Architecture Map (Editor Tab)` (`liveArchLens.open`)
- `Live Arch Lens: Rescan Workspace Architecture` (`liveArchLens.rescan`)

## Desarrollo y Empaquetado

```bash
npm install
npm run compile
npm run package
```
