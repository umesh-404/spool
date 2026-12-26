import { build as bundle } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { build as vite } from 'vite';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
await mkdir(dist, { recursive: true });
const shared = { bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], logLevel: 'warning' };
await Promise.all([
  vite({ configFile: path.join(root, 'vite.config.ts'), logLevel: 'warn' }),
  bundle({ ...shared, entryPoints: [path.join(root, 'src/main/main.ts')], outfile: path.join(dist, 'main.cjs') }),
  bundle({ ...shared, entryPoints: [path.join(root, 'src/main/preload.ts')], outfile: path.join(dist, 'preload.cjs') }),
  copyFile(path.join(root, 'scripts/tools.lock.json'), path.join(dist, 'tools.lock.json')),
]);
