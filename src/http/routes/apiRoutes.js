import { requireSession } from '../middleware/session.js';

const SETTINGS_KEYS = [
  'clinicName',
  'clinicPhone',
  'clinicAddress',
  'clinicDocument',
  'notifyPhone',
  'openingHours',
  'defaultDurationMin',
  'slotIntervalMin',
  'aiPersona',
  'reminderHours',
  'recallDays',
  'sessionIdleMinutes',
  'theme',
  'backupHour',
  'backupKeepDays',
];

function numericRange(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.round(number), min), max);
}

function cleanSettings(input = {}) {
  const patch = {};
  for (const key of SETTINGS_KEYS) {
    if (!(key in input)) continue;
    patch[key] = input[key];
  }
  if ('defaultDurationMin' in patch) patch.defaultDurationMin = numericRange(patch.defaultDurationMin, 5, 480, 30);
  if ('slotIntervalMin' in patch) patch.slotIntervalMin = numericRange(patch.slotIntervalMin, 5, 240, 30);
  if ('sessionIdleMinutes' in patch) patch.sessionIdleMinutes = numericRange(patch.sessionIdleMinutes, 1, 720, 30);
  if ('backupHour' in patch) patch.backupHour = numericRange(patch.backupHour, 0, 23, 3);
  if ('backupKeepDays' in patch) patch.backupKeepDays = numericRange(patch.backupKeepDays, 1, 90, 7);
  if ('recallDays' in patch) patch.recallDays = numericRange(patch.recallDays, 7, 3650, 180);
  if ('reminderHours' in patch) {
    const list = Array.isArray(patch.reminderHours) ? patch.reminderHours : [];
    patch.reminderHours = [...new Set(list.map(Number).filter((n) => Number.isFinite(n) && n > 0 && n <= 720))].sort((a, b) => b - a);
    if (!patch.reminderHours.length) patch.reminderHours = [24, 2];
  }
  if ('theme' in patch && !['dark', 'light'].includes(patch.theme)) patch.theme = 'dark';
  if ('openingHours' in patch) {
    const hours = patch.openingHours && typeof patch.openingHours === 'object' ? patch.openingHours : {};
    const clean = {};
    for (const [day, value] of Object.entries(hours)) {
      if (!value || typeof value !== 'object') continue;
      clean[day] = {
        enabled: Boolean(value.enabled),
        open: /^\d{2}:\d{2}$/.test(value.open) ? value.open : '08:00',
        close: /^\d{2}:\d{2}$/.test(value.close) ? value.close : '18:00',
      };
    }
    patch.openingHours = clean;
  }
  return patch;
}

export function registerApiRoutes(app, { store, auth, backups }) {
  const guard = requireSession(auth);

  app.get('/api/state', guard, (req, res) => {
    const settings = store.publicSettings();
    res.json({
      settings,
      stats: store.stats(),
      backups: store.list('backups').slice(-10).reverse(),
      lastBackupAt: settings.lastBackupAt,
      version: store.snapshot().version,
    });
  });

  app.put('/api/settings', guard, (req, res) => {
    const patch = cleanSettings(req.body);
    res.json({ ok: true, settings: store.updateSettings(patch) });
  });

  app.get('/api/audit', guard, (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    res.json({ entries: store.listAudit(limit) });
  });

  app.get('/api/backups', guard, (req, res) => {
    res.json({ backups: store.list('backups').slice(-30).reverse() });
  });

  app.post('/api/backup', guard, async (req, res, next) => {
    try {
      const created = await backups.run('manual');
      store.audit('backup_manual', { entity: 'backups', actor: 'painel', details: created?.file || '' });
      res.status(201).json({ ok: true, backup: created });
    } catch (error) {
      next(error);
    }
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Rota nao encontrada.' });
  });
}
