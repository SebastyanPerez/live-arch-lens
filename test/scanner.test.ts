import assert from 'node:assert/strict';
import * as path from 'node:path';
import test from 'node:test';
import {
  ActivityTracker,
  inferModuleName,
  normalizeHttpRoute,
  ProjectScanner,
} from '../src/scanner/projectScanner';
import { isPathInsideRoots } from '../src/shared/pathSecurity';

const DEMO_WORKSPACE = path.resolve(__dirname, '..', 'demo-workspace');

test('ProjectScanner detecta las 4 capas y relaciones en demo-workspace', async () => {
  const scanner = new ProjectScanner(new ActivityTracker());
  const graph = await scanner.scanWorkspace(DEMO_WORKSPACE);

  assert.equal(graph.hasWorkspace, true);
  assert.ok(graph.nodes.length >= 10, `Se esperaban >= 10 nodos, se encontraron ${graph.nodes.length}`);

  const layers = new Set(graph.nodes.map((n) => n.layer));
  assert.equal(layers.has('FRONTEND'), true);
  assert.equal(layers.has('ENDPOINT'), true);
  assert.equal(layers.has('SERVICE'), true);
  assert.equal(layers.has('MODEL'), true);

  // Verificar aristas HTTP Frontend -> Endpoint
  const httpEdges = graph.edges.filter((e) => e.kind === 'HTTP');
  assert.ok(
    httpEdges.some(
      (e) =>
        e.source.endsWith('OrdersDashboard.tsx') && e.target.endsWith('ordersRouter.ts')
    ),
    'Debe conectar OrdersDashboard.tsx -> ordersRouter.ts vía HTTP'
  );
  assert.ok(
    httpEdges.some(
      (e) =>
        e.source.endsWith('payment_api_service.dart') &&
        e.target.endsWith('PaymentController.java')
    ),
    'Debe conectar payment_api_service.dart -> PaymentController.java vía HTTP'
  );

  // Verificar extracción de campos PK en OrderEntity y métodos en PaymentServiceImpl
  const orderEntity = graph.nodes.find((n) => n.id.endsWith('OrderEntity.ts'));
  assert.ok(orderEntity?.fields?.some((f) => f.name === 'id' && f.relation === 'PK'));

  const paymentServiceImpl = graph.nodes.find((n) => n.id.endsWith('PaymentServiceImpl.java'));
  assert.ok(paymentServiceImpl?.methods?.includes('processOrderPayment'));
  assert.equal(paymentServiceImpl?.techStack, 'Spring Boot');

  const checkoutScreen = graph.nodes.find((n) => n.id.endsWith('checkout_screen.dart'));
  assert.equal(checkoutScreen?.techStack, 'Flutter UI');
});

test('ProjectScanner soporta múltiples carpetas raíz sin colisiones de ID', async () => {
  const scanner = new ProjectScanner(new ActivityTracker());
  const graph = await scanner.scanWorkspaces([
    path.join(DEMO_WORKSPACE, 'mobile'),
    path.join(DEMO_WORKSPACE, 'backend-java'),
  ]);

  assert.equal(graph.hasWorkspace, true);
  assert.ok(graph.nodes.some((n) => n.id.startsWith('mobile/')));
  assert.ok(graph.nodes.some((n) => n.id.startsWith('backend-java/')));
  assert.ok(
    graph.edges.some(
      (e) => e.kind === 'HTTP' && e.source.startsWith('mobile/') && e.target.startsWith('backend-java/')
    )
  );
});

test('normalizeHttpRoute normaliza parámetros dinámicos, hosts y query strings', () => {
  assert.equal(
    normalizeHttpRoute('https://api.acme.com/api/orders/${orderId}?full=true'),
    '/api/orders/:param'
  );
  assert.equal(normalizeHttpRoute('/api/payments/{id}'), '/api/payments/:param');
  assert.equal(normalizeHttpRoute('/orders/<int:id>/'), '/orders/:param');
  assert.equal(normalizeHttpRoute('$baseUrl/api/payments/$orderId'), '/api/payments/:param');
});

test('inferModuleName extrae dominios de Java, Flutter, Python y fallback core', () => {
  assert.equal(
    inferModuleName('backend-java/src/main/java/com/acme/payments/controller/PaymentController.java'),
    'payments'
  );
  assert.equal(inferModuleName('mobile/lib/features/checkout/screens/checkout_screen.dart'), 'checkout');
  assert.equal(inferModuleName('analytics/routes/metrics_api.py'), 'analytics');
  assert.equal(inferModuleName('src/api/ordersRouter.ts'), 'core');
});

test('isPathInsideRoots bloquea Path Traversal, rutas del sistema y carpetas hermanas', () => {
  const root = path.resolve('/tmp/mi-proyecto');
  const insideFile = path.join(root, 'src', 'index.ts');
  const traversal = path.join(root, '..', '..', 'etc', 'passwd');
  const siblingPrefix = path.resolve('/tmp/mi-proyecto-privado/secrets.ts');

  assert.equal(isPathInsideRoots(root, [root]), true);
  assert.equal(isPathInsideRoots(insideFile, [root]), true);
  assert.equal(isPathInsideRoots(traversal, [root]), false);
  assert.equal(isPathInsideRoots(siblingPrefix, [root]), false);
  assert.equal(isPathInsideRoots('C:\\Windows\\System32\\drivers\\etc\\hosts', [root]), false);
  assert.equal(isPathInsideRoots(insideFile, []), false);
});

test('ProjectScanner reutiliza caché incremental por mtimeMs en escaneos consecutivos', async () => {
  const scanner = new ProjectScanner(new ActivityTracker());

  const first = await scanner.scanWorkspace(DEMO_WORKSPACE);
  const firstStats = scanner.getLastCacheStats();
  assert.equal(firstStats.hits, 0);
  assert.ok(firstStats.misses >= first.nodes.length);

  const second = await scanner.scanWorkspace(DEMO_WORKSPACE);
  const secondStats = scanner.getLastCacheStats();
  assert.equal(secondStats.misses, 0);
  assert.equal(secondStats.hits, firstStats.misses);
  assert.equal(second.nodes.length, first.nodes.length);
  assert.equal(second.edges.length, first.edges.length);
});
