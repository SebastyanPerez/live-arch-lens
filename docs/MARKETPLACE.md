# Live Arch Lens

**Visualiza en tiempo real la arquitectura y flujo de datos de tu proyecto mientras tú o un agente de IA escriben código.**

---

## Características principales

- **Agent Activity Pulse (30s):** Cada archivo creado o editado brilla automáticamente en el diagrama con un badge `Nuevo` o `Editado` durante 30 segundos.
- **Navegación Bidireccional al Código:** Haz clic en cualquier nodo del diagrama para abrir el archivo exacto y posicionar el cursor en la línea declarada.
- **Vista por Módulos + Drill-down:** En proyectos grandes (+25 archivos), agrupa automáticamente por dominio de negocio (`payments`, `auth`, `analytics`, etc.) y permite entrar con 1 clic a explorar las capas internas.
- **Sub-grilla Multi-Columna por Capa:** En grafos grandes evita torres verticales largas organizando cada capa en sub-columnas compactas.
- **Modo Focus / Spotlight y Control de Hubs:** Pasa el cursor o haz clic sobre un nodo para iluminar únicamente su cadena conectada (`Frontend → Endpoint → Service → Model`), y oculta cables repetitivos hacia modelos compartidos (`Hubs`) hasta que los enfoques.
- **Zoom Semántico (LOD):** Al alejar el zoom, las tarjetas pasan automáticamente a formato compacto para mantener la legibilidad.

---

## Lenguajes y Frameworks Soportados

- **Frontend:** React / Next.js (`.tsx`, `.jsx`, hooks), Flutter / Dart (`Widgets`, `Screens`), clientes HTTP (`fetch`, `axios`, `http`, `Dio`).
- **Endpoints:** Java Spring Boot / JAX-RS, Python (FastAPI, Flask, Django / DRF), Node.js / TypeScript (Express, NestJS, Next.js App Router).
- **Servicios:** Java (`@Service`, `@Repository`, `JpaRepository`, `*ServiceImpl`), Flutter (`Bloc`, `Cubit`, `ChangeNotifier`, `StateNotifier`, `GetxController`, `*_service.dart`), Python / TS (`*Service`, `*_service.py`, `usecases`).
- **Modelos / BD:** Java JPA (`@Entity`, `@Table`), Python (Pydantic, SQLAlchemy, SQLModel, Django ORM), Flutter (`fromJson`/`toJson`, `@freezed`, `@JsonSerializable`), Prisma (`.prisma`), TypeORM, Mongoose y SQL (`.sql`).

---

## Comandos

- `Live Arch Lens: Open Architecture Map (Editor Tab)` (`liveArchLens.open`)
- `Live Arch Lens: Rescan Workspace Architecture` (`liveArchLens.rescan`)
