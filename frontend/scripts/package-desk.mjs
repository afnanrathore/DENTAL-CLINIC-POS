import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function findRcedit() {
  const root = path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign');
  if (!fs.existsSync(root)) return null;
  const matches = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(root, entry.name, 'rcedit-x64.exe');
    if (fs.existsSync(candidate)) matches.push(candidate);
  }
  return matches.sort().at(-1) || null;
}

const desk = process.argv[2] === 'admin' ? 'admin' : 'clinic';
const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(frontendRoot, '..');
const serverExe = path.join(repoRoot, 'backend', 'dist', 'Dental-Clinic-POS-Server.exe');
const outputDir = desk === 'admin' ? 'release-admin-build' : 'release-client-build';
const artifact = desk === 'admin' ? 'Dental-Clinic-POS-Admin-Setup.exe' : 'Dental-Clinic-POS-Client-Setup.exe';
const winTarget = 'nsis';
const publishDir = path.join(repoRoot, 'release', desk === 'admin' ? 'server' : 'client');

if (desk === 'admin' && !fs.existsSync(serverExe)) {
  console.error('Build the server program first: npm run package:win --prefix backend');
  process.exit(1);
}

fs.writeFileSync(path.join(frontendRoot, 'electron', 'desk.json'), JSON.stringify({ desk }, null, 2));

const vite = spawnSync('npx', ['cross-env', `VITE_DESK=${desk}`, 'vite', 'build'], {
  cwd: frontendRoot,
  stdio: 'inherit',
  shell: true,
});
if (vite.status !== 0) process.exit(vite.status ?? 1);

const config = {
  appId: desk === 'admin' ? 'local.noordental.clinic-pos.admin' : 'local.noordental.clinic-pos.client',
  productName: desk === 'admin' ? 'Dental Clinic POS Admin' : 'Dental Clinic POS',
  directories: { output: outputDir },
  files: ['dist/**/*', 'electron/**/*', 'package.json'],
  asar: true,
  extraResources: desk === 'admin'
    ? [{ from: serverExe, to: 'server/Dental-Clinic-POS-Server.exe' }]
    : [],
  extraMetadata: {
    name: desk === 'admin' ? 'dental-clinic-pos-admin' : 'dental-clinic-pos-client',
  },
  win: { target: ['nsis'], icon: path.join(frontendRoot, 'build', 'icon.ico'), signAndEditExecutable: false },
  nsis: {
    installerIcon: path.join(frontendRoot, 'build', 'icon.ico'),
    uninstallerIcon: path.join(frontendRoot, 'build', 'icon.ico'),
    installerHeader: path.join(frontendRoot, 'build', 'installerHeader.bmp'),
    installerSidebar: path.join(frontendRoot, 'build', 'installerSidebar.bmp'),
    uninstallerSidebar: path.join(frontendRoot, 'build', 'installerSidebar.bmp'),
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    allowElevation: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: desk === 'admin' ? 'Dental Clinic POS Admin' : 'Dental Clinic POS',
    artifactName: artifact,
    deleteAppDataOnUninstall: desk !== 'admin',
    runAfterFinish: false,
  },
};
const configPath = path.join(frontendRoot, `electron-builder.${desk}.json`);
fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

const packed = spawnSync('npx', ['electron-builder', '--win', winTarget, '--config', configPath], {
  cwd: frontendRoot,
  stdio: 'inherit',
  shell: true,
});
if (packed.status !== 0) process.exit(packed.status ?? 1);

const unpackedDir = path.join(frontendRoot, outputDir, 'win-unpacked');
const appExe = path.join(unpackedDir, `${config.productName}.exe`);
const rcedit = findRcedit();
if (!rcedit) {
  console.error('Windows icon tool was not found, so the taskbar logo could not be applied.');
  process.exit(1);
}
const edited = spawnSync(rcedit, [appExe, '--set-icon', path.join(frontendRoot, 'build', 'icon.ico')], {
  stdio: 'inherit',
});
if (edited.status !== 0) process.exit(edited.status ?? 1);
const installer = spawnSync('npx', ['electron-builder', '--win', winTarget, '--prepackaged', unpackedDir, '--config', configPath], {
  cwd: frontendRoot,
  stdio: 'inherit',
  shell: true,
});
if (installer.status !== 0) process.exit(installer.status ?? 1);

fs.mkdirSync(publishDir, { recursive: true });
const built = path.join(frontendRoot, outputDir, artifact);
const destination = path.join(publishDir, artifact);
try {
  fs.copyFileSync(built, destination);
} catch (error) {
  const fallback = destination.replace(/\.exe$/i, '-new.exe');
  fs.copyFileSync(built, fallback);
  console.warn(`Could not replace ${artifact} because it is open. The new installer is ${path.basename(fallback)}.`);
}
const replaced = desk === 'clinic' ? 'Dental-Clinic-POS-Client.exe' : 'Dental-Clinic-POS-Admin.exe';
try {
  fs.rmSync(path.join(publishDir, replaced), { force: true });
} catch {
  console.warn(`Left the older ${replaced} in place because it is open.`);
}
for (const stale of ['Dental-Clinic-POS-Server.exe', 'Dental-Clinic-POS-Client.exe', 'Dental-Clinic-POS-Admin.exe']) {
  try {
    fs.rmSync(path.join(repoRoot, 'release', stale), { force: true });
  } catch {
    console.warn(`Left the older ${stale} in place because it is open.`);
  }
}
fs.writeFileSync(path.join(frontendRoot, 'electron', 'desk.json'), JSON.stringify({ desk: 'all' }, null, 2));
console.log(`Published ${path.join(publishDir, artifact)}`);
