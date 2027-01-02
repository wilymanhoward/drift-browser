import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { homedir } from 'node:os';
import { deepStrictEqual } from 'node:assert';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { FiltersEngine } from '@ghostery/adblocker';

// Cached filters still need the release's trusted scriptlets and redirects.
// Package them separately so startup only has to load one full ruleset.
async function bundleFilterResources() {
  const bundled = FiltersEngine.deserialize(
    await readFile('assets/filters/full-engine.bin'),
  );
  const resourcesOnly = FiltersEngine.parse('', { enableCompression: true });
  resourcesOnly.resources = bundled.resources;
  const bytes = resourcesOnly.serialize();
  deepStrictEqual(
    FiltersEngine.deserialize(bytes).resources,
    bundled.resources,
  );
  await writeFile('dist/main/filter-resources.bin', bytes);
}

export async function buildElectron() {
  const shared = {
    outdir: 'dist',
    outExtension: { '.js': '.cjs' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    sourcemap: true,
  };
  await build({
    ...shared,
    entryPoints: {
      'main/index': 'src/main/index.ts',
      'main/pilot': 'src/main/pilot.ts',
    },
    minify: true,
    external: [
      'electron',
      'electron-updater',
      'tldts',
      // Both locate their page preloads inside node_modules at runtime.
      'electron-chrome-extensions',
      'electron-chrome-web-store',
    ],
  });
  await bundleFilterResources();
  // The filter worker runs on its own, so it bundles the filter parser.
  await build({
    ...shared,
    entryPoints: { 'main/filter-worker': 'src/main/filter-worker.ts' },
    external: ['electron'],
  });
  // Sandboxed preloads can only require electron, so they bundle the rest.
  await build({
    ...shared,
    // Chromium loads these scripts in each frame. Keep their source small
    // without minifying properties used across the isolated-world bridge.
    minify: true,
    entryPoints: {
      'preload/index': 'src/preload/index.ts',
      'preload/shields': 'src/preload/shields.ts',
      'preload/preview': 'src/preload/preview.ts',
      'preload/gestures': 'src/preload/gestures.ts',
      'preload/passwords': 'src/preload/passwords.ts',
      'preload/cookies': 'src/preload/cookies.ts',
    },
    external: ['electron'],
  });
  await build({
    entryPoints: ['src/internal/newtab.ts', 'src/internal/welcome.ts'],
    outdir: 'dist/internal',
    bundle: true,
    platform: 'browser',
    format: 'iife',
    minify: true,
    external: ['/display.woff2'],
  });
  await mkdir('dist/internal', { recursive: true });
  await copyFile('src/internal/welcome.css', 'dist/internal/welcome.css');
  await copyFile(
    'src/renderer/fonts/newsreader-latin-wght-normal.woff2',
    'dist/internal/display.woff2',
  );
}

await buildElectron();
if (process.platform === 'win32') {
  const target = path.resolve('native/target');
  // Rust panic locations can include absolute Cargo and checkout paths even
  // in stripped release binaries. Encode arguments so spaces survive.
  const flags =
    process.env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') ??
    process.env.RUSTFLAGS?.split(/\s+/).filter(Boolean) ??
    [];
  for (const [root, alias] of [
    [homedir(), 'home'],
    [process.env.CARGO_HOME ?? path.join(homedir(), '.cargo'), 'cargo'],
    [process.cwd(), 'drift'],
  ]) {
    flags.push(`--remap-path-prefix=${root}=${alias}`);
  }
  execFileSync(
    'cargo',
    [
      'build',
      '--locked',
      '--release',
      '--manifest-path',
      'native/Cargo.toml',
      '--target-dir',
      target,
    ],
    {
      stdio: 'inherit',
      windowsHide: true,
      env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') },
    },
  );
  await copyFile(
    path.join(target, 'release', 'drift_move.dll'),
    path.join('dist/main', 'drift-move.node'),
  );
  for (const helper of [
    'drift-bookmarks.exe',
    'drift-hello.exe',
    'drift-power.exe',
  ])
    await copyFile(
      path.join(target, 'release', helper),
      path.join('dist/main', helper),
    );
}
