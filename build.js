const esbuild = require('esbuild');
const path = require('path');

/** @type {esbuild.BuildOptions} */
const extensionConfig = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'out/extension.js',
  external: ['vscode'],
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  minify: false,
};

/** @type {esbuild.BuildOptions} */
const webviewConfig = {
  entryPoints: ['src/webview/app.ts'],
  bundle: true,
  outfile: 'out/webview.js',
  format: 'iife',
  platform: 'browser',
  target: ['chrome110', 'safari15'],
  sourcemap: true,
  minify: false,
  loader: {
    '.ts': 'ts',
  },
};

async function main() {
  const args = process.argv.slice(2);
  const isWatch = args.includes('--watch');

  const configs = [extensionConfig, webviewConfig];
  const builds = configs.map((cfg) => {
    if (isWatch) {
      return esbuild.context(cfg).then((ctx) => {
        console.log(`[watch] Watching ${cfg.entryPoints[0]}...`);
        return ctx.watch();
      });
    }
    return esbuild.build(cfg).then(() => {
      console.log(`[build] ${cfg.entryPoints[0]} → ${cfg.outfile}`);
    });
  });

  try {
    await Promise.all(builds);
    if (!isWatch) console.log('[build] Done.');
  } catch (err) {
    console.error('[build] Failed:', err);
    process.exit(1);
  }
}

main();
