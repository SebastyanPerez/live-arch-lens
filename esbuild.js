const esbuild = require('esbuild');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/**
 * Problem matcher plugin compatible with VS Code tasks ($esbuild-watch)
 */
const esbuildProblemMatcherPlugin = (label) => ({
  name: `esbuild-problem-matcher-${label}`,
  setup(build) {
    build.onStart(() => {
      console.log(`[watch] build started (${label})`);
    });
    build.onEnd((result) => {
      result.errors.forEach(({ text, location }) => {
        console.error(`✘ [ERROR] ${text}`);
        if (location) {
          console.error(`    ${location.file}:${location.line}:${location.column}:`);
        }
      });
      console.log(`[watch] build finished (${label})`);
    });
  },
});

async function main() {
  const extensionCtx = await esbuild.context({
    entryPoints: ['src/extension.ts'],
    bundle: true,
    format: 'cjs',
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: 'node',
    target: 'node18',
    outfile: 'dist/extension.js',
    external: ['vscode'],
    logLevel: 'silent',
    plugins: [esbuildProblemMatcherPlugin('extension-host')],
  });

  const webviewCtx = await esbuild.context({
    entryPoints: ['webview-ui/src/index.tsx'],
    bundle: true,
    format: 'iife',
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: 'browser',
    target: ['es2022'],
    outfile: 'dist/webview/webview.js',
    define: {
      'process.env.NODE_ENV': production ? '"production"' : '"development"',
    },
    loader: {
      '.css': 'css',
      '.svg': 'dataurl',
    },
    logLevel: 'silent',
    plugins: [esbuildProblemMatcherPlugin('webview-ui')],
  });

  if (watch) {
    await Promise.all([extensionCtx.watch(), webviewCtx.watch()]);
    console.log('[Live Arch Lens] Watching Extension Host and Webview UI for changes...');
  } else {
    await Promise.all([extensionCtx.rebuild(), webviewCtx.rebuild()]);
    await Promise.all([extensionCtx.dispose(), webviewCtx.dispose()]);
    console.log(`[Live Arch Lens] Build complete (${production ? 'production' : 'development'}).`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
