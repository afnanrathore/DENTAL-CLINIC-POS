import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import os from 'node:os';
import { adminRouter } from './admin.js';
import { authRouter } from './auth.js';
import { backupRouter } from './backup.js';
import { billingRouter } from './billing.js';
import { clinicalRouter } from './clinical.js';
import { dashboardRouter } from './dashboard.js';
import { getPool } from './db.js';
import { HttpError, APP_VERSION, MIN_CLIENT_VERSION, route } from './lib.js';
import { inventoryRouter } from './inventory.js';
import { reportsRouter } from './reports.js';

function lanUrls() {
  const port = Number(process.env.PORT || 5000);
  const urls = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) urls.push(`http://${entry.address}:${port}`);
    }
  }
  return urls;
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
  }));
  app.use(cors({ origin: (_origin, callback) => callback(null, true) }));
  app.use(express.json({ limit: '30mb' }));
  app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      if (req.path === '/api/health') return;
      console.log(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - started}ms`);
    });
    next();
  });

  app.get('/api/health', route(async (_req, res) => {
    try {
      await getPool().query('SELECT 1');
      res.json({
        ok: true,
        version: APP_VERSION,
        minClientVersion: MIN_CLIENT_VERSION,
        database: 'sqlite',
        time: new Date().toISOString(),
        addresses: lanUrls(),
      });
    } catch {
      res.status(503).json({
        ok: false,
        version: APP_VERSION,
        minClientVersion: MIN_CLIENT_VERSION,
        database: 'unavailable',
        time: new Date().toISOString(),
      });
    }
  }));

  app.use('/api/auth', authRouter);
  app.use('/api', dashboardRouter);
  app.use('/api', clinicalRouter);
  app.use('/api', billingRouter);
  app.use('/api', inventoryRouter);
  app.use('/api', reportsRouter);
  app.use('/api', adminRouter);
  app.use('/api', backupRouter);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((error, _req, res, _next) => {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message, code: error.code });
    }
    if (error instanceof SyntaxError && error.status === 400) {
      return res.status(400).json({ error: 'The request body is not valid JSON' });
    }
    if (error?.code === '23505') return res.status(409).json({ error: 'That record already exists' });
    if (error?.code === '23503') return res.status(409).json({ error: 'That record is still linked to other clinic data' });
    if (error?.code === '23514') return res.status(400).json({ error: 'A value is outside the allowed range' });
    console.error(error);
    const message = process.env.NODE_ENV === 'production' ? 'The server could not complete that action.' : error.message;
    return res.status(500).json({ error: message });
  });
  return app;
}
