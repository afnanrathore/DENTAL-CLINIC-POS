import dotenv from 'dotenv';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { ensureDailyBackup } from './backup.js';
import { closePool, migrate, waitForDb } from './db.js';
import { installRoot, isPackaged } from './paths.js';
import { seed } from './seed.js';

dotenv.config({ path: path.join(installRoot(), '.env') });
if (!isPackaged()) dotenv.config({ path: path.join(installRoot(), 'backend', '.env') });

const port = Number(process.env.PORT || 5000);
const host = process.env.HOST || '0.0.0.0';

function lanAddresses() {
  const addresses = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) addresses.push(entry.address);
    }
  }
  return addresses;
}

export async function prepareDatabase() {
  await migrate();
  await waitForDb();
  return seed({ sample: 'blank' });
}

async function shutdown() {
  await closePool();
}

const isMain = isPackaged() || (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url));

if (isMain) {
  prepareDatabase()
    .then((seeded) => {
      if (process.env.AUTO_BACKUP !== 'false') {
        ensureDailyBackup().catch((error) => console.error('Daily backup failed', error));
        const timer = setInterval(() => {
          ensureDailyBackup().catch((error) => console.error('Daily backup failed', error));
        }, 60 * 60 * 1000);
        timer.unref?.();
      }
      const server = createApp().listen(port, host, () => {
        console.log(`Dental Clinic POS server is running on this computer at http://127.0.0.1:${port}`);
        for (const address of lanAddresses()) {
          console.log(`Other computers should use http://${address}:${port}`);
        }
        console.log('SQLite database is stored on this computer only. Keep this window open.');
        if (seeded.createdUsers && seeded.blank) {
          console.log('The clinic database is empty. Sign in as admin / Admin@12345 and change that password.');
        } else if (seeded.createdUsers) {
          console.log('Demo logins created: admin / Admin@12345, a.khan / Dentist@12345, reception / Reception@12345');
        }
      });
      server.on('error', (error) => {
        console.error(error);
        process.exit(1);
      });
      const stop = () => {
        server.close(async () => {
          await shutdown();
          process.exit(0);
        });
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}
