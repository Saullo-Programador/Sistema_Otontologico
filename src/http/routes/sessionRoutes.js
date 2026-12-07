import { clearSessionCookie, readCookie, requireSession, setSessionCookie } from '../middleware/session.js';

export function registerSessionRoutes(app, { auth }) {
  app.get('/api/session', (req, res) => {
    const configured = auth.isConfigured();
    const authenticated = configured && auth.check(readCookie(req));
    res.json({ configured, authenticated, idleMinutes: auth.idleMs() / 60000 });
  });

  app.post('/api/session/setup', (req, res, next) => {
    try {
      const { token, idleMinutes } = auth.setup(req.body?.pin);
      setSessionCookie(res, token);
      res.status(201).json({ ok: true, idleMinutes });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/session/login', (req, res, next) => {
    try {
      const { token, idleMinutes } = auth.login(req.body?.pin);
      setSessionCookie(res, token);
      res.json({ ok: true, idleMinutes });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/session/logout', (req, res) => {
    auth.logout(readCookie(req));
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.post('/api/session/pin', requireSession(auth), (req, res, next) => {
    try {
      const { token, idleMinutes } = auth.changePin(req.body?.currentPin, req.body?.newPin);
      setSessionCookie(res, token);
      res.json({ ok: true, idleMinutes });
    } catch (error) {
      next(error);
    }
  });
}
