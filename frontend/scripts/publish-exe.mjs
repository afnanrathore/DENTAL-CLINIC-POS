import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(frontendRoot, 'release', 'Dental-Clinic-POS-Client.exe');
const release = path.resolve(frontendRoot, '..', 'release');
fs.mkdirSync(release, { recursive: true });
fs.copyFileSync(source, path.join(release, 'Dental-Clinic-POS-Client.exe'));
console.log(`Client program: ${path.join(release, 'Dental-Clinic-POS-Client.exe')}`);
