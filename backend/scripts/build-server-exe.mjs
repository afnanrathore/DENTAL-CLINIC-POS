import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(backendRoot, '..');
const dist = path.join(backendRoot, 'dist');
const exePath = path.join(dist, 'Dental-Clinic-POS-Server.exe');

function inlinePdfkitAssets(code, file) {
  const dataDir = path.join(path.dirname(file), 'data');
  return code.replace(/fs\.readFileSync\((?:__dirname \+ '(\/data\/[^']+)'|`\$\{__dirname\}(\/data\/[^']+)`), 'utf8'\)/g, (_match, relA, relB) => {
    const rel = relA || relB;
    return JSON.stringify(fs.readFileSync(path.join(dataDir, rel.replace(/^\/data\//, '')), 'utf8'));
  }).replace(/fs\.readFileSync\(`\$\{__dirname\}(\/data\/[^`]+\.icc)`\)/g, (_match, rel) => {
    const bytes = fs.readFileSync(path.join(dataDir, rel.replace(/^\/data\//, '')));
    return `Buffer.from(${JSON.stringify(bytes.toString('base64'))}, 'base64')`;
  });
}

await fs.promises.mkdir(dist, { recursive: true });

await build({
  entryPoints: [path.join(backendRoot, 'src', 'server.js')],
  outfile: path.join(dist, 'server.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  legalComments: 'none',
  plugins: [{
    name: 'pdfkit-assets',
    setup(build) {
      build.onLoad({ filter: /pdfkit[\\/]js[\\/]pdfkit\.js$/ }, async (args) => {
        const source = await fs.promises.readFile(args.path, 'utf8');
        return { contents: inlinePdfkitAssets(source, args.path), loader: 'js' };
      });
    },
  }],
});

const configPath = path.join(dist, 'sea-config.json');
const blobPath = path.join(dist, 'sea-prep.blob');
await fs.promises.writeFile(configPath, JSON.stringify({
  main: path.join(dist, 'server.cjs'),
  output: blobPath,
  disableExperimentalSEAWarning: true,
  assets: {
    'schema.sql': path.join(repoRoot, 'database', 'schema.sql'),
  },
}, null, 2));

const sea = spawnSync(process.execPath, ['--experimental-sea-config', configPath], { stdio: 'inherit' });
if (sea.status !== 0) process.exit(sea.status ?? 1);

fs.copyFileSync(process.execPath, exePath);
const postject = path.join(backendRoot, 'node_modules', 'postject', 'dist', 'cli.js');
const injected = spawnSync(process.execPath, [
  postject,
  exePath,
  'NODE_SEA_BLOB',
  blobPath,
  '--sentinel-fuse',
  'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
], { stdio: 'inherit' });
if (injected.status !== 0) process.exit(injected.status ?? 1);
console.log(`Server program: ${exePath}`);
