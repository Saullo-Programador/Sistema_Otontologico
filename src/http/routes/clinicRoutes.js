import { requireSession } from '../middleware/session.js';
import { BUSY_STATUS, parseDateTime } from '../../services/scheduling.js';
import { localDateKey } from '../../store.js';
import { TOOTH_NUMBERS } from '../../schema.js';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_ONLY_BR = /^\d{1,2}\/\d{1,2}\/\d{4}$/;
const APPOINTMENT_FIELDS = ['dentist', 'room', 'notes'];

export const TOOTH_CONDITIONS = [
  'saudavel',
  'carie',
  'restaurado',
  'coroa',
  'implante',
  'canal',
  'selante',
  'fratura',
  'ausente',
  'extraido',
];

const TOOTH_SURFACES = ['oclusal', 'mesial', 'distal', 'vestibular', 'lingual'];

function httpError(message, status = 422) {
  return Object.assign(new Error(message), { status });
}

function sanitizeText(value, max = 500) {
  return String(value ?? '').trim().slice(0, max);
}

function cleanToothState(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw httpError('Estado do dente invalido.');
  }
  const state = {};

  if ('condition' in input) {
    const condition = String(input.condition || '').trim();
    if (condition && !TOOTH_CONDITIONS.includes(condition)) {
      throw httpError('Condicao do dente invalida.');
    }
    state.condition = condition || 'saudavel';
  }

  if ('surfaces' in input) {
    const list = Array.isArray(input.surfaces) ? input.surfaces.map(String) : [];
    const invalid = list.find((surface) => !TOOTH_SURFACES.includes(surface));
    if (invalid) throw httpError('Face do dente invalida.');
    state.surfaces = [...new Set(list)];
  }

  if ('notes' in input) state.notes = sanitizeText(input.notes, 500);

  return state;
}

function decorateRecord(store, record) {
  if (!record) return null;
  const patient = store.getById('patients', record.patientId);
  const procedures = (record.procedureIds || [])
    .map((id) => store.getById('procedures', id))
    .filter(Boolean);
  const appointment = record.appointmentId
    ? store.getById('appointments', record.appointmentId)
    : null;
  return {
    ...record,
    patientName: patient?.name || 'Paciente removido',
    procedureNames: procedures.map((procedure) => procedure.name),
    appointmentStart: appointment?.start || '',
  };
}

function listRecords(store, query = {}) {
  let items = store.list('records');
  if (query.patientId) items = items.filter((item) => item.patientId === query.patientId);
  if (query.appointmentId) {
    items = items.filter((item) => item.appointmentId === query.appointmentId);
  }
  const needle = String(query.q || '').trim().toLowerCase();
  if (needle) {
    items = items.filter((item) =>
      [item.text, item.dentist, ...(item.teeth || [])].join(' ').toLowerCase().includes(needle),
    );
  }
  const limit = Math.min(Math.max(Number(query.limit) || 200, 1), 1000);
  return items
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, limit)
    .map((item) => decorateRecord(store, item));
}

function assertTooth(tooth) {
  if (!TOOTH_NUMBERS.includes(String(tooth))) {
    throw httpError('Numero de dente invalido.');
  }
  return String(tooth);
}

function decorateAppointment(store, appointment) {
  if (!appointment) return null;
  const patient = store.getById('patients', appointment.patientId);
  const procedure = appointment.procedureId ? store.getById('procedures', appointment.procedureId) : null;
  return {
    ...appointment,
    patientName: patient?.name || 'Paciente removido',
    patientPhone: patient?.phone || '',
    procedureName: procedure?.name || '',
    procedureDurationMin: procedure?.durationMin || null,
  };
}

function listPatients(store, { q = '', status = 'all', limit = 500 } = {}) {
  const needle = String(q || '').trim().toLowerCase();
  const digits = needle.replace(/\D/g, '');
  const now = Date.now();
  const appointments = store.list('appointments');

  return store
    .list('patients')
    .filter((patient) => {
      if (status === 'active' && patient.active === false) return false;
      if (status === 'inactive' && patient.active !== false) return false;
      if (!needle) return true;
      const haystack = [patient.name, patient.phone, patient.cpf, patient.insurance, ...(patient.tags || [])]
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle) || (digits && patient.phone.includes(digits));
    })
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'pt-BR'))
    .slice(0, Math.min(Math.max(Number(limit) || 500, 1), 2000))
    .map((patient) => {
      const mine = appointments.filter((item) => item.patientId === patient.id);
      const upcoming = mine
        .filter((item) => BUSY_STATUS.includes(item.status) && Date.parse(item.start) >= now)
        .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
      const last = mine
        .filter((item) => Date.parse(item.start) < now && item.status !== 'cancelado')
        .sort((a, b) => Date.parse(b.start) - Date.parse(a.start))[0];
      return {
        ...patient,
        nextAppointment: upcoming ? decorateAppointment(store, upcoming) : null,
        lastAppointment: last ? decorateAppointment(store, last) : null,
      };
    });
}

function listAppointments(store, query = {}) {
  let items = store.list('appointments');

  if (query.patientId) items = items.filter((item) => item.patientId === query.patientId);

  if (query.date) {
    const date = parseDateTime(query.date);
    if (!date) throw Object.assign(new Error('Data invalida.'), { status: 422 });
    const key = localDateKey(date);
    items = items.filter((item) => localDateKey(item.start) === key);
  }

  if (query.from) {
    const from = parseDateTime(query.from);
    if (!from) throw Object.assign(new Error('Data inicial invalida.'), { status: 422 });
    items = items.filter((item) => Date.parse(item.start) >= from.getTime());
  }

  if (query.to) {
    const to = parseDateTime(query.to);
    if (!to) throw Object.assign(new Error('Data final invalida.'), { status: 422 });
    if (DATE_ONLY.test(String(query.to)) || DATE_ONLY_BR.test(String(query.to))) {
      to.setHours(23, 59, 59, 999);
    }
    items = items.filter((item) => Date.parse(item.start) <= to.getTime());
  }

  if (query.status) {
    const statuses = String(query.status)
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (statuses.length) items = items.filter((item) => statuses.includes(item.status));
  }

  const limit = Math.min(Math.max(Number(query.limit) || 500, 1), 2000);
  return items
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .slice(0, limit)
    .map((item) => decorateAppointment(store, item));
}

function listProcedures(store, { q = '', includeInactive = false } = {}) {
  const needle = String(q || '').trim().toLowerCase();
  return store
    .list('procedures')
    .filter((procedure) => (includeInactive || procedure.active !== false))
    .filter((procedure) => !needle || procedure.name.toLowerCase().includes(needle))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'pt-BR'));
}

export function registerClinicRoutes(app, { store, scheduling, auth, followUp, reports }) {
  const guard = requireSession(auth);

  /* ------------------------------ Pacientes ---------------------------- */

  app.get('/api/patients', guard, (req, res, next) => {
    try {
      res.json({
        patients: listPatients(store, {
          q: req.query.q || '',
          status: req.query.status || 'all',
          limit: req.query.limit,
        }),
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/patients/:id', guard, (req, res) => {
    const patient = store.getById('patients', req.params.id);
    if (!patient) return res.status(404).json({ error: 'Paciente nao encontrado.' });
    const appointments = listAppointments(store, { patientId: patient.id, limit: 200 });
    res.json({
      patient,
      appointments,
      recordsCount: store.list('records').filter((item) => item.patientId === patient.id).length,
      odontogram: store.getOdontogram(patient.id),
    });
  });

  app.post('/api/patients', guard, (req, res, next) => {
    try {
      const patient = store.create('patients', req.body);
      res.status(201).json({ ok: true, patient });
    } catch (error) {
      next(error);
    }
  });

  app.put('/api/patients/:id', guard, (req, res, next) => {
    try {
      const patient = store.update('patients', req.params.id, req.body);
      if (!patient) return res.status(404).json({ error: 'Paciente nao encontrado.' });
      res.json({ ok: true, patient });
    } catch (error) {
      next(error);
    }
  });

  // Nao apagamos a ficha: desativar preserva historico, consultas e prontuario.
  app.delete('/api/patients/:id', guard, (req, res, next) => {
    try {
      const patient = store.update('patients', req.params.id, { active: false });
      if (!patient) return res.status(404).json({ error: 'Paciente nao encontrado.' });
      res.json({ ok: true, patient });
    } catch (error) {
      next(error);
    }
  });

  /* ------------------------------ Anamnese ----------------------------- */

  app.get('/api/patients/:id/anamnesis', guard, (req, res) => {
    const patient = store.getById('patients', req.params.id);
    if (!patient) return res.status(404).json({ error: 'Paciente nao encontrado.' });
    const anamnesis = store.findOne('anamneses', (item) => item.patientId === patient.id);
    res.json({ anamnesis });
  });

  app.put('/api/patients/:id/anamnesis', guard, (req, res, next) => {
    try {
      const patient = store.getById('patients', req.params.id);
      if (!patient) return res.status(404).json({ error: 'Paciente nao encontrado.' });
      const existing = store.findOne('anamneses', (item) => item.patientId === patient.id);
      const body = { ...(req.body || {}), patientId: patient.id };
      const anamnesis = existing
        ? store.update('anamneses', existing.id, body)
        : store.create('anamneses', body);
      res.json({ ok: true, anamnesis });
    } catch (error) {
      next(error);
    }
  });

  /* ---------------------------- Procedimentos -------------------------- */

  app.get('/api/procedures', guard, (req, res, next) => {
    try {
      res.json({
        procedures: listProcedures(store, {
          q: req.query.q || '',
          includeInactive: req.query.includeInactive === 'true',
        }),
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/procedures', guard, (req, res, next) => {
    try {
      const procedure = store.create('procedures', req.body);
      res.status(201).json({ ok: true, procedure });
    } catch (error) {
      next(error);
    }
  });

  app.put('/api/procedures/:id', guard, (req, res, next) => {
    try {
      const procedure = store.update('procedures', req.params.id, req.body);
      if (!procedure) return res.status(404).json({ error: 'Procedimento nao encontrado.' });
      res.json({ ok: true, procedure });
    } catch (error) {
      next(error);
    }
  });

  app.delete('/api/procedures/:id', guard, (req, res, next) => {
    try {
      const procedure = store.update('procedures', req.params.id, { active: false });
      if (!procedure) return res.status(404).json({ error: 'Procedimento nao encontrado.' });
      res.json({ ok: true, procedure });
    } catch (error) {
      next(error);
    }
  });

  /* ------------------------------ Consultas ---------------------------- */

  app.get('/api/appointments', guard, (req, res, next) => {
    try {
      res.json({ appointments: listAppointments(store, req.query) });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/appointments/:id', guard, (req, res) => {
    const appointment = decorateAppointment(store, store.getById('appointments', req.params.id));
    if (!appointment) return res.status(404).json({ error: 'Consulta nao encontrada.' });
    res.json({ appointment });
  });

  app.post('/api/appointments', guard, (req, res, next) => {
    try {
      const appointment = scheduling.book({
        patientId: req.body?.patientId,
        procedureId: req.body?.procedureId,
        start: req.body?.start,
        durationMin: req.body?.durationMin,
        dentist: req.body?.dentist,
        room: req.body?.room,
        notes: req.body?.notes,
        source: 'painel',
      });
      res.status(201).json({ ok: true, appointment: decorateAppointment(store, appointment) });
    } catch (error) {
      next(error);
    }
  });

  app.put('/api/appointments/:id', guard, (req, res, next) => {
    try {
      const existing = store.getById('appointments', req.params.id);
      if (!existing) return res.status(404).json({ error: 'Consulta nao encontrada.' });
      const body = req.body || {};
      let updated = existing;

      if (body.start && Date.parse(body.start) !== Date.parse(existing.start)) {
        updated = scheduling.reschedule(existing.id, body.start, { source: 'painel' });
      }

      const patch = {};
      for (const key of APPOINTMENT_FIELDS) {
        if (key in body) patch[key] = body[key];
      }
      if ('status' in body) {
        if (!body.status) return res.status(422).json({ error: 'Informe o novo status da consulta.' });
        patch.status = body.status;
      }
      if (Object.keys(patch).length) {
        updated = store.update('appointments', existing.id, patch) || updated;
      }

      res.json({ ok: true, appointment: decorateAppointment(store, updated) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/appointments/:id/status', guard, (req, res, next) => {
    try {
      if (!req.body?.status) return res.status(422).json({ error: 'Informe o novo status da consulta.' });
      const appointment = store.update('appointments', req.params.id, { status: req.body.status });
      if (!appointment) return res.status(404).json({ error: 'Consulta nao encontrada.' });
      res.json({ ok: true, appointment: decorateAppointment(store, appointment) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/appointments/:id/reschedule', guard, (req, res, next) => {
    try {
      const appointment = scheduling.reschedule(req.params.id, req.body?.start, { source: 'painel' });
      res.json({ ok: true, appointment: decorateAppointment(store, appointment) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/appointments/:id/cancel', guard, (req, res, next) => {
    try {
      const appointment = scheduling.cancel(req.params.id, req.body?.reason || '', { source: 'painel' });
      res.json({ ok: true, appointment: decorateAppointment(store, appointment) });
    } catch (error) {
      next(error);
    }
  });

  /* ----------------------------- Disponibilidade ----------------------- */

  app.get('/api/availability', guard, (req, res, next) => {
    try {
      if (!req.query.date) return res.status(422).json({ error: 'Informe a data para consultar a agenda.' });
      const slots = scheduling.availability({
        date: req.query.date,
        durationMin: req.query.durationMin,
        excludeId: req.query.excludeId || null,
      });
      res.json({ slots });
    } catch (error) {
      next(error);
    }
  });

  /* ------------------------------ Prontuario --------------------------- */

  app.get('/api/records', guard, (req, res, next) => {
    try {
      res.json({ records: listRecords(store, req.query) });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/records/:id', guard, (req, res) => {
    const record = decorateRecord(store, store.getById('records', req.params.id));
    if (!record) return res.status(404).json({ error: 'Evolucao nao encontrada.' });
    res.json({ record });
  });

  // Prontuario e append-only: cada evolucao vira um novo registro auditavel.
  app.post('/api/records', guard, (req, res, next) => {
    try {
      const body = req.body || {};
      const patient = store.getById('patients', body.patientId);
      if (!patient) return res.status(404).json({ error: 'Paciente nao encontrado.' });
      const record = store.create('records', body);
      res.status(201).json({ ok: true, record: decorateRecord(store, record) });
    } catch (error) {
      next(error);
    }
  });

  /* ----------------------------- Odontograma --------------------------- */

  app.get('/api/patients/:id/odontogram', guard, (req, res) => {
    const patient = store.getById('patients', req.params.id);
    if (!patient) return res.status(404).json({ error: 'Paciente nao encontrado.' });
    res.json({ odontogram: store.getOdontogram(patient.id) });
  });

  app.put('/api/patients/:id/odontogram/:tooth', guard, (req, res, next) => {
    try {
      const patient = store.getById('patients', req.params.id);
      if (!patient) return res.status(404).json({ error: 'Paciente nao encontrado.' });
      const tooth = assertTooth(req.params.tooth);
      const state = cleanToothState(req.body);
      const updated = store.setToothState(patient.id, tooth, state);
      res.json({ ok: true, tooth, state: updated });
    } catch (error) {
      next(error);
    }
  });

  app.delete('/api/patients/:id/odontogram/:tooth', guard, (req, res, next) => {
    try {
      const patient = store.getById('patients', req.params.id);
      if (!patient) return res.status(404).json({ error: 'Paciente nao encontrado.' });
      const tooth = assertTooth(req.params.tooth);
      const state = store.setToothState(patient.id, tooth, {
        condition: 'saudavel',
        surfaces: [],
        notes: '',
      });
      res.json({ ok: true, tooth, state });
    } catch (error) {
      next(error);
    }
  });

  /* ------------------------------- Lembretes ---------------------------- */

  app.get('/api/reminders', guard, (req, res, next) => {
    try {
      res.json({
        reminders: followUp.listReminders({
          withinHours: req.query.withinHours,
          onlyDue: req.query.all !== 'true',
        }),
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/reminders/due', guard, (req, res, next) => {
    try {
      res.json({
        reminders: followUp.listReminders({
          withinHours: req.query.withinHours,
          onlyDue: true,
        }),
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/appointments/:id/remind', guard, async (req, res, next) => {
    try {
      const result = await followUp.sendReminder(req.params.id, { hours: req.body?.hours });
      res.json({ ok: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  /* ---------------------------- Lista de espera -------------------------- */

  app.get('/api/waitlist', guard, (req, res, next) => {
    try {
      res.json({
        waitlist: followUp.listWaitlist({
          status: req.query.status || 'all',
          q: req.query.q || '',
        }),
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/waitlist', guard, (req, res, next) => {
    try {
      const body = req.body || {};
      const patient = store.getById('patients', body.patientId);
      if (!patient) return res.status(404).json({ error: 'Paciente nao encontrado.' });
      const entry = store.create('waitlist', body);
      res.status(201).json({ ok: true, entry: followUp.listWaitlist().find((item) => item.id === entry.id) || entry });
    } catch (error) {
      next(error);
    }
  });

  app.put('/api/waitlist/:id', guard, (req, res, next) => {
    try {
      const entry = store.update('waitlist', req.params.id, req.body || {});
      if (!entry) return res.status(404).json({ error: 'Entrada da lista de espera nao encontrada.' });
      res.json({ ok: true, entry: followUp.listWaitlist().find((item) => item.id === entry.id) || entry });
    } catch (error) {
      next(error);
    }
  });

  app.delete('/api/waitlist/:id', guard, (req, res) => {
    const removed = store.remove('waitlist', req.params.id);
    if (!removed) return res.status(404).json({ error: 'Entrada da lista de espera nao encontrada.' });
    res.json({ ok: true });
  });

  app.post('/api/waitlist/:id/offer', guard, async (req, res, next) => {
    try {
      const result = await followUp.offerWaitlist(req.params.id, {
        slot: req.body?.slot || '',
        notify: Boolean(req.body?.notify),
      });
      res.json({ ok: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  /* --------------------------------- Recall ----------------------------- */

  app.get('/api/recalls', guard, (req, res, next) => {
    try {
      res.json({
        recalls: followUp.listRecalls({
          status: req.query.status || 'all',
          q: req.query.q || '',
        }),
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/recalls/generate', guard, (req, res, next) => {
    try {
      const result = followUp.generateRecalls({ days: req.body?.days });
      res.status(201).json({ ok: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/recalls', guard, (req, res, next) => {
    try {
      const body = req.body || {};
      const patient = store.getById('patients', body.patientId);
      if (!patient) return res.status(404).json({ error: 'Paciente nao encontrado.' });
      const recall = store.create('recalls', body);
      res.status(201).json({ ok: true, recall: followUp.listRecalls().find((item) => item.id === recall.id) || recall });
    } catch (error) {
      next(error);
    }
  });

  app.put('/api/recalls/:id', guard, (req, res, next) => {
    try {
      const recall = store.update('recalls', req.params.id, req.body || {});
      if (!recall) return res.status(404).json({ error: 'Recall nao encontrado.' });
      res.json({ ok: true, recall: followUp.listRecalls().find((item) => item.id === recall.id) || recall });
    } catch (error) {
      next(error);
    }
  });

  app.delete('/api/recalls/:id', guard, (req, res) => {
    const removed = store.remove('recalls', req.params.id);
    if (!removed) return res.status(404).json({ error: 'Recall nao encontrado.' });
    res.json({ ok: true });
  });

  /* ------------------------------ Relatorios ---------------------------- */

  app.get('/api/reports/summary', guard, (req, res, next) => {
    try {
      res.json(reports.summary({ from: req.query.from, to: req.query.to }));
    } catch (error) {
      next(error);
    }
  });
}
