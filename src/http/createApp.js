import path from 'node:path';
import express from 'express';

import { createErrorHandler } from './middleware/errorHandler.js';
import { registerSessionRoutes } from './routes/sessionRoutes.js';
import { registerClinicRoutes } from './routes/clinicRoutes.js';
import { registerApiRoutes } from './routes/apiRoutes.js';

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self' ws: wss:",
].join('; ');

/** Cabecalhos de seguranca para o painel local (sem acesso pela rede). */
function securityHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  next();
}

export function createApp({ publicDir, deps }) {
  const app = express();
  app.disable('x-powered-by');

  app.use(securityHeaders);
  app.use(express.json({ limit: '1mb' }));

  // Respostas da API contem dados de pacientes e nunca devem ficar em cache.
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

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
