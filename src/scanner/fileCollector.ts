import * as fs from 'fs/promises';
import * as path from 'path';
import { defaultLanguageRegistry } from './languages/adapterRegistry';

export const MAX_FILES = 5000;
export const MAX_FILE_SIZE_BYTES = 512 * 1024;
export const SCAN_CONCURRENCY = 24;

export const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  'target',
  '.gradle',
  '.mvn',
  '.dart_tool',
  '.pub-cache',
  '.fvm',
  'Pods',
  'DerivedData',
  'CMakeFiles',
  'ephemeral',
  '.next',
  'out',
  'coverage',
  '.turbo',
  '.idea',
  '.vscode',
  'vendor',
  'bin',
  'obj',
  'migrations',
]);

export const CORE_EXTENSIONS = [
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.dart',
  '.py',
  '.java',
  '.prisma',
  '.sql',
];

export const SUPPORTED_EXTENSIONS = new Set([
  ...CORE_EXTENSIONS,
  ...defaultLanguageRegistry.getSupportedExtensions(),
]);

export const IGNORED_FILE_SUFFIXES = [
  '.d.ts',
  '.min.js',
  '.bundle.js',
  '.spec.ts',
  '.test.ts',
  '.spec.tsx',
  '.test.tsx',
  '.g.dart',
  '.freezed.dart',
  '.gr.dart',
  '.mocks.dart',
  '_test.dart',
  'generated_plugin_registrant.dart',
  'firebase_options.dart',
  'mainactivity.java',
  'generatedpluginregistrant.java',
  'test.java',
  'tests.java',
  '_test.go',
  'test.cs',
  'tests.cs',
  'test.php',
  'test.kt',
  'tests.kt',
];

export function isIgnoredPath(filePath: string): boolean {
  const parts = filePath.split(/[\\/]/);
  if (parts.some((segment) => IGNORED_DIRS.has(segment))) {
    return true;
  }
  const lower = filePath.toLowerCase();
  if (IGNORED_FILE_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
    return true;
  }
  const ext = path.extname(lower);
  return ext !== '' && !SUPPORTED_EXTENSIONS.has(ext);
}

export async function collectWorkspaceFiles(
  dirPath: string,
  results: string[],
  maxFiles: number
): Promise<void> {
  if (results.length >= maxFiles) {
    return;
  }

  let entries;
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (results.length >= maxFiles) {
      break;
    }
    if (entry.name.startsWith('.') && entry.name !== '.env') {
      if (IGNORED_DIRS.has(entry.name) || entry.isDirectory()) {
        continue;
      }
    }
    if (IGNORED_DIRS.has(entry.name)) {
      continue;
    }

    const fullPath = path.join(dirPath, entry.name);

    if (entry.isDirectory()) {
      await collectWorkspaceFiles(fullPath, results, maxFiles);
    } else if (entry.isFile()) {
      const lowerName = entry.name.toLowerCase();
      if (IGNORED_FILE_SUFFIXES.some((s) => lowerName.endsWith(s))) {
        continue;
      }
      const ext = path.extname(lowerName);
      if (SUPPORTED_EXTENSIONS.has(ext)) {
        results.push(fullPath);
      }
    }
  }
}

export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let index = 0;
  const workerCount = Math.min(limit, items.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}
