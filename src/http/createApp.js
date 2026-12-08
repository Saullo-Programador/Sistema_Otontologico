import path from 'node:path';
import express from 'express';

import { createErrorHandler } from './middleware/errorHandler.js';
import { registerSessionRoutes } from './routes/sessionRoutes.js';
import { registerClinicRoutes } from './routes/clinicRoutes.js';
import { registerApiRoutes } from './routes/apiRoutes.js';

export function createApp({ publicDir, deps }) {
  const app = express();
  app.disable('x-powered-by');

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, app: 'sistema-odontologico', uptime: Math.round(process.uptime()) });
  });

  registerSessionRoutes(app, deps);
  registerClinicRoutes(app, deps);
  registerApiRoutes(app, deps);

  app.use(express.static(publicDir, { extensions: ['html'], maxAge: '1h', etag: true }));

  // Fallback do painel (SPA sem roteador de servidor).
  app.get(/.*/, (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  app.use(createErrorHandler());
  return app;
}
