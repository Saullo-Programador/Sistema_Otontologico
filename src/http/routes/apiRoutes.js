import { requireSession } from '../middleware/session.js';
import { MASKED_SECRET } from '../../store.js';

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
  'aiEnabled',
  'aiProvider',
  'groqApiKey',
  'groqModel',
  'geminiApiKey',
  'geminiModel',
  'clinicInfo',
  'transferMessage',
  'replyGroups',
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
  if ('aiProvider' in patch && !['groq', 'gemini'].includes(patch.aiProvider)) patch.aiProvider = 'groq';
  if ('aiEnabled' in patch) patch.aiEnabled = Boolean(patch.aiEnabled);
  if ('replyGroups' in patch) patch.replyGroups = Boolean(patch.replyGroups);
  for (const key of ['groqApiKey', 'geminiApiKey']) {
    if (!(key in patch)) continue;
    const value = String(patch[key] || '').trim();
    // A mascara devolvida pelo GET nao pode sobrescrever a chave salva.
    if (!value || value === MASKED_SECRET) delete patch[key];
    else if (value === '__clear__') patch[key] = '';
    else patch[key] = value.slice(0, 200);
  }
  if ('groqModel' in patch) patch.groqModel = String(patch.groqModel || '').trim().slice(0, 80) || 'openai/gpt-oss-120b';
  if ('geminiModel' in patch) patch.geminiModel = String(patch.geminiModel || '').trim().slice(0, 80) || 'gemini-flash-lite-latest';
  if ('clinicInfo' in patch) patch.clinicInfo = String(patch.clinicInfo || '').slice(0, 4000);
  if ('transferMessage' in patch) patch.transferMessage = String(patch.transferMessage || '').slice(0, 1000);
  if ('aiPersona' in patch) patch.aiPersona = String(patch.aiPersona || '').slice(0, 4000);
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

export function registerApiRoutes(app, deps) {
  const { store, auth, backups, conversations, attendance, aiRecovery, whatsapp } = deps;
  const guard = requireSession(auth);

  const requireF2 = (res) => {
    if (!conversations || !attendance) {
      res.status(503).json({ error: 'Atendimento por WhatsApp indisponivel neste servidor.' });
      return false;
    }
    return true;
  };

  app.get('/api/state', guard, (req, res) => {
    const settings = store.publicSettings();
    res.json({
      settings,
      stats: store.stats(),
      conversations: conversations ? conversations.stats() : null,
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

  app.post('/api/backup/restore', guard, async (req, res, next) => {
    try {
      const restored = await backups.restore(req.body?.file);
      res.json({ ok: true, restored, stats: store.stats() });
    } catch (error) {
      next(error);
    }
  });

  /* ----------------------------- WhatsApp ----------------------------- */

  app.get('/api/whatsapp/status', guard, (req, res) => {
    res.json({
      ok: true,
      whatsapp: whatsapp ? whatsapp.getStatus() : { status: 'disabled', qr: null, me: null, error: null },
    });
  });

  app.post('/api/whatsapp/connect', guard, async (req, res, next) => {
    try {
      if (!whatsapp) return res.status(503).json({ error: 'WhatsApp desativado neste servidor.' });
      await whatsapp.connect();
      res.json({ ok: true, whatsapp: whatsapp.getStatus() });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/whatsapp/logout', guard, async (req, res, next) => {
    try {
      if (!whatsapp) return res.status(503).json({ error: 'WhatsApp desativado neste servidor.' });
      await whatsapp.logout();
      res.json({ ok: true, whatsapp: whatsapp.getStatus() });
    } catch (error) {
      next(error);
    }
  });

  /* ---------------------------- Atendimento --------------------------- */

  app.get('/api/attendance/status', guard, (req, res) => {
    res.json(attendance ? attendance.status() : {
      whatsapp: { status: 'disabled', qr: null, me: null, error: null },
      conversations: { conversations: 0, unread: 0, waitingHuman: 0 },
      recovery: 0,
      ai: { configured: false, providers: [], enabled: false },
    });
  });

  app.get('/api/conversations', guard, (req, res) => {
    if (!requireF2(res)) return;
    res.json({ conversations: conversations.list({ q: req.query.q || '', limit: req.query.limit }) });
  });

  app.get('/api/conversations/:id', guard, (req, res) => {
    if (!requireF2(res)) return;
    const conversation = conversations.getById(req.params.id);
    if (!conversation) return res.status(404).json({ error: 'Conversa nao encontrada.' });
    res.json({ conversation });
  });

  app.get('/api/conversations/:id/messages', guard, (req, res) => {
    if (!requireF2(res)) return;
    const conversation = conversations.getById(req.params.id);
    if (!conversation) return res.status(404).json({ error: 'Conversa nao encontrada.' });
    conversations.markRead(conversation.id);
    res.json({
      conversation: conversations.getById(conversation.id),
      messages: conversations.messages(conversation.id, { limit: req.query.limit }),
    });
  });

  app.post('/api/conversations/:id/messages', guard, async (req, res, next) => {
    if (!requireF2(res)) return;
    try {
      const sent = await attendance.sendFromPanel(req.params.id, req.body?.text);
      res.status(201).json({ ok: true, message: sent?.message, conversation: sent?.conversation });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/conversations/:id/pause', guard, (req, res) => {
    if (!requireF2(res)) return;
    const updated = conversations.pause(req.params.id, req.body?.reason || 'Pausada pelo painel');
    if (!updated) return res.status(404).json({ error: 'Conversa nao encontrada.' });
    res.json({ ok: true, conversation: updated });
  });

  app.post('/api/conversations/:id/resume', guard, (req, res) => {
    if (!requireF2(res)) return;
    const updated = conversations.resume(req.params.id);
    if (!updated) return res.status(404).json({ error: 'Conversa nao encontrada.' });
    res.json({ ok: true, conversation: updated });
  });

  app.post('/api/conversations/:id/transfer', guard, async (req, res, next) => {
    if (!requireF2(res)) return;
    try {
      const conversation = await attendance.transfer(
        req.params.id,
        req.body?.reason || 'Transferida pelo painel',
      );
      res.json({ ok: true, conversation });
    } catch (error) {
      if (error?.status === 422 || error?.message === 'Conversa nao encontrada.') {
        return res.status(404).json({ error: 'Conversa nao encontrada.' });
      }
      next(error);
    }
  });

  app.post('/api/conversations/:id/patient', guard, (req, res) => {
    if (!requireF2(res)) return;
    const patientId = String(req.body?.patientId || '').trim();
    if (!patientId || !store.getById('patients', patientId)) {
      return res.status(422).json({ error: 'Paciente nao encontrado.' });
    }
    const updated = conversations.linkPatient(req.params.id, patientId);
    if (!updated) return res.status(404).json({ error: 'Conversa nao encontrada.' });
    res.json({ ok: true, conversation: updated });
  });

  /* ------------------------- Fila de recuperacao ---------------------- */

  app.get('/api/ai/status', guard, (req, res) => {
    res.json({ ok: true, ...(attendance ? attendance.status() : {}) });
  });

  app.get('/api/ai/recovery', guard, (req, res) => {
    res.json({ pending: aiRecovery ? aiRecovery.pending() : [] });
  });

  app.post('/api/ai/recovery/process', guard, async (req, res, next) => {
    try {
      if (!aiRecovery) return res.status(503).json({ error: 'Fila de IA indisponivel.' });
      const result = await aiRecovery.processOnce();
      res.json({ ok: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Rota nao encontrada.' });
  });
}
