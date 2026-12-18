import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, 'public');
const distDir = path.join(__dirname, 'dist');
const sharedEntry = path.resolve(__dirname, '../shared/src/index.ts');
const isWatch = process.argv.includes('--watch');

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

const buildOptions = {
  entryPoints: {
    background: path.join(__dirname, 'src/background.ts'),
    offscreen: path.join(__dirname, 'src/offscreen.ts'),
    content: path.join(__dirname, 'src/content.ts'),
    popup: path.join(__dirname, 'src/popup.ts'),
    whiteboard: path.join(__dirname, 'src/whiteboard.ts'),
    mirror: path.join(__dirname, 'src/mirror.ts'),
    copilot: path.join(__dirname, 'src/copilot.ts'),
  },
  bundle: true,
  outdir: distDir,
  format: 'esm',
  platform: 'browser',
  target: ['chrome116'],
  sourcemap: true,
  alias: {
    '@inkbridge/shared': sharedEntry,
  },
  logLevel: 'info',
};

fs.mkdirSync(distDir, { recursive: true });
copyDir(publicDir, distDir);

if (isWatch) {
  const ctx = await esbuild.context(buildOptions);
  await ctx.watch();
  console.log('[InkBridge Extension] Watching for changes...');
} else {
  await esbuild.build(buildOptions);
  console.log('[InkBridge Extension] Build complete -> extension/dist');
}
