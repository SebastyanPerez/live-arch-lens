import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { FileAnalyzer } from '../src/scanner/fileAnalyzer';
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

test('LanguageAdapterRegistry analiza Go, C#, PHP, Kotlin, Vue y fallback Rust', () => {
  const analyzer = new FileAnalyzer(new ActivityTracker());
  const root = path.resolve('/tmp/polyglot-demo');
  const now = Date.now();

  // Go (Gin)
  const goHandler = analyzer.analyzeFile(
    root,
    path.join(root, 'handlers', 'order_handler.go'),
    `package handlers\nimport "github.com/gin-gonic/gin"\nfunc Register(r *gin.Engine) {\n  r.GET("/api/orders/:id", GetOrder)\n}\nfunc GetOrder(c *gin.Context) {}`,
    now,
    now
  );
  assert.equal(goHandler?.node.layer, 'ENDPOINT');
  assert.equal(goHandler?.node.techStack, 'Go · Gin');
  assert.equal(goHandler?.node.routes?.[0]?.normalizedPath, '/api/orders/:param');

  // C# (ASP.NET Core)
  const csController = analyzer.analyzeFile(
    root,
    path.join(root, 'Controllers', 'OrdersController.cs'),
    `using Microsoft.AspNetCore.Mvc;\n[ApiController]\n[Route("api/[controller]")]\npublic class OrdersController : ControllerBase {\n  [HttpPost("checkout")]\n  public IActionResult Checkout() => Ok();\n}`,
    now,
    now
  );
  assert.equal(csController?.node.layer, 'ENDPOINT');
  assert.equal(csController?.node.techStack, 'C# · ASP.NET Core');
  assert.equal(csController?.node.routes?.[0]?.normalizedPath, '/api/orders/checkout');

  // PHP (Laravel Model)
  const phpModel = analyzer.analyzeFile(
    root,
    path.join(root, 'app', 'Models', 'Invoice.php'),
    `<?php\nnamespace App\\Models;\nuse Illuminate\\Database\\Eloquent\\Model;\nclass Invoice extends Model {\n  protected $fillable = ['total', 'patient_id'];\n}`,
    now,
    now
  );
  assert.equal(phpModel?.node.layer, 'MODEL');
  assert.equal(phpModel?.node.techStack, 'PHP · Laravel');
  assert.equal(phpModel?.node.fields?.some((f) => f.name === 'patient_id' && f.relation === 'FK'), true);

  // Kotlin (Spring Boot)
  const ktService = analyzer.analyzeFile(
    root,
    path.join(root, 'src', 'main', 'kotlin', 'billing', 'BillingService.kt'),
    `package billing\nimport org.springframework.stereotype.Service\n@Service\nclass BillingService {\n  fun chargeInvoice(id: Long): Boolean = true\n}`,
    now,
    now
  );
  assert.equal(ktService?.node.layer, 'SERVICE');
  assert.equal(ktService?.node.techStack, 'Kotlin · Spring Boot');
  assert.deepEqual(ktService?.node.methods, ['chargeInvoice']);

  // Vue SFC
  const vuePage = analyzer.analyzeFile(
    root,
    path.join(root, 'web', 'OrdersView.vue'),
    `<script setup>\nasync function loadOrders() { await fetch('/api/orders/42'); }\n</script>\n<template><div /></template>`,
    now,
    now
  );
  assert.equal(vuePage?.node.layer, 'FRONTEND');
  assert.equal(vuePage?.node.techStack, 'Vue');
  assert.equal(vuePage?.node.httpCalls?.[0]?.normalizedPath, '/api/orders/:param');

  // Rust (GenericFallbackAdapter)
  const rustRoute = analyzer.analyzeFile(
    root,
    path.join(root, 'src', 'handlers', 'health.rs'),
    `use actix_web::get;\n#[get("/health")]\npub async fn health_check() -> &'static str { "ok" }`,
    now,
    now
  );
  assert.equal(rustRoute?.node.layer, 'ENDPOINT');
  assert.equal(rustRoute?.node.techStack, 'Rust · Actix');
  assert.equal(rustRoute?.node.routes?.[0]?.normalizedPath, '/health');
});

test('ProjectScanner conecta flujo completo Vue -> Go Handler -> Go Service -> Go Model', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'live-arch-polyglot-'));
  try {
    await fs.mkdir(path.join(tmpDir, 'web'), { recursive: true });
    await fs.mkdir(path.join(tmpDir, 'handlers'), { recursive: true });
    await fs.mkdir(path.join(tmpDir, 'services'), { recursive: true });
    await fs.mkdir(path.join(tmpDir, 'models'), { recursive: true });

    await fs.writeFile(
      path.join(tmpDir, 'web', 'CatalogView.vue'),
      `<script setup>\nfetch('/api/products');\n</script>`
    );
    await fs.writeFile(
      path.join(tmpDir, 'handlers', 'product_handler.go'),
      `package handlers\nfunc Register(r *gin.Engine) { r.GET("/api/products", func() { ProductService.List() }) }`
    );
    await fs.writeFile(
      path.join(tmpDir, 'services', 'product_service.go'),
      `package services\ntype ProductService struct{}\nfunc (s *ProductService) List() Product { return Product{} }`
    );
    await fs.writeFile(
      path.join(tmpDir, 'models', 'product.go'),
      `package models\ntype Product struct {\n  ID uint \`gorm:"primaryKey"\`\n  Name string \`gorm:"size:120"\`\n}`
    );

    const scanner = new ProjectScanner(new ActivityTracker());
    const graph = await scanner.scanWorkspace(tmpDir);

    assert.equal(graph.nodes.length, 4);
    assert.ok(graph.edges.some((e) => e.kind === 'HTTP' && e.label === 'GET /api/products'));
    assert.ok(
      graph.edges.some(
        (e) => e.source.includes('product_handler.go') && e.target.includes('product_service.go')
      )
    );
    assert.ok(
      graph.edges.some(
        (e) => e.source.includes('product_service.go') && e.target.includes('product.go')
      )
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
