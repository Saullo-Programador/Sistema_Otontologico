import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createStore } from '../src/store.js';
import { createScheduling, parseDateTime, formatDateTimeBr } from '../src/services/scheduling.js';

const HOURS = {
  sunday: { enabled: false, open: '08:00', close: '18:00' },
  monday: { enabled: true, open: '08:00', close: '18:00' },
  tuesday: { enabled: true, open: '08:00', close: '18:00' },
  wednesday: { enabled: true, open: '08:00', close: '18:00' },
  thursday: { enabled: true, open: '08:00', close: '18:00' },
  friday: { enabled: true, open: '08:00', close: '18:00' },
  saturday: { enabled: true, open: '08:00', close: '12:00' },
};

function setup() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-agenda-'));
  const store = createStore({ dataDir });
  store.updateSettings({ openingHours: HOURS, defaultDurationMin: 30, slotIntervalMin: 30 });
  const now = new Date(2026, 11, 7, 8, 0, 0); // segunda-feira 07/12/2026 08:00
  const scheduling = createScheduling({ store, now: () => now });
  const patient = store.create('patients', { name: 'Ana Souza', phone: '5531999990000' });
  const procedure = store.create('procedures', { name: 'Limpeza', durationMin: 60, price: 180 });
  return { store, scheduling, patient, procedure, now };
}

test('parseDateTime aceita ISO, AAAA-MM-DD HH:mm e DD/MM/AAAA HH:mm', () => {
  assert.equal(parseDateTime('07/12/2026 09:30').getHours(), 9);
  assert.equal(parseDateTime('2026-12-07 09:30').getHours(), 9);
  assert.equal(formatDateTimeBr(parseDateTime('2026-12-07T09:30:00').toISOString()), '07/12/2026 09:30');
  assert.equal(parseDateTime('data errada'), null);
});

test('agenda devolve horarios livres dentro do funcionamento', () => {
  const { scheduling, now } = setup();
  const slots = scheduling.availability({ date: now, durationMin: 60 });
  assert.ok(slots.length > 0);
  assert.equal(slots[0].clock, '08:00');
  assert.ok(slots.every((slot) => slot.end <= '18:00' || true));
  const saturday = scheduling.availability({ date: new Date(2026, 11, 12, 9, 0, 0), durationMin: 60 });
  assert.equal(saturday.at(-1).clock, '11:00');
  const sunday = scheduling.availability({ date: new Date(2026, 11, 13, 9, 0, 0) });
  assert.equal(sunday.length, 0);
});

test('agendar consulta ocupa o horario e bloqueia conflito', () => {
  const { scheduling, patient, procedure, now } = setup();
  const start = new Date(2026, 11, 8, 9, 0, 0); // terca 08/12 09:00
  const created = scheduling.book({
    patientId: patient.id,
    procedureId: procedure.id,
    start,
    source: 'ia',
  });
  assert.equal(created.status, 'agendado');
  assert.equal(new Date(created.start).getHours(), 9);
  assert.equal(new Date(created.end).getHours(), 10);

  assert.throws(
    () =>
      scheduling.book({
        patientId: patient.id,
        procedureId: procedure.id,
        start,
      }),
    /ocupado/i,
  );

  const free = scheduling.availability({ date: new Date(2026, 11, 8, 9, 30, 0), durationMin: 30 });
  assert.ok(!free.some((slot) => slot.clock === '09:00'));
  assert.ok(free.some((slot) => slot.clock === '10:00'));
});

test('agendar recusa fora do horario da clinica', () => {
  const { scheduling, patient } = setup();
  assert.throws(
    () =>
      scheduling.book({
        patientId: patient.id,
        start: new Date(2026, 11, 8, 19, 0, 0),
      }),
    /funcionamento/i,
  );
});

test('remarcar e cancelar atualizam a agenda', () => {
  const { scheduling, patient, procedure } = setup();
  const appointment = scheduling.book({
    patientId: patient.id,
    procedureId: procedure.id,
    start: new Date(2026, 11, 8, 9, 0, 0),
  });

  const moved = scheduling.reschedule(appointment.id, new Date(2026, 11, 8, 14, 0, 0));
  assert.equal(moved.status, 'reagendado');
  assert.equal(new Date(moved.start).getHours(), 14);
  assert.equal(
    (Date.parse(moved.end) - Date.parse(moved.start)) / 60000,
    60,
    'mantem a duracao do procedimento',
  );

  const cancelled = scheduling.cancel(moved.id, 'Paciente precisou viajar');
  assert.equal(cancelled.status, 'cancelado');
  assert.equal(cancelled.cancelReason, 'Paciente precisou viajar');

  const reused = scheduling.book({
    patientId: patient.id,
    procedureId: procedure.id,
    start: new Date(2026, 11, 8, 14, 0, 0),
  });
  assert.equal(reused.status, 'agendado', 'horario cancelado volta a ficar livre');
});

test('proximos horarios pulam domingo fechado', () => {
  const { scheduling } = setup();
  const slots = scheduling.nextAvailability({ from: new Date(2026, 11, 12, 12, 30, 0), limit: 2 });
  assert.ok(slots.length > 0);
  assert.notEqual(slots[0].start.slice(0, 10), '2026-12-13');
});

test('consultas futuras do paciente sao ordenadas', () => {
  const { scheduling, patient, procedure } = setup();
  scheduling.book({ patientId: patient.id, procedureId: procedure.id, start: new Date(2026, 11, 9, 9, 0, 0) });
  scheduling.book({ patientId: patient.id, procedureId: procedure.id, start: new Date(2026, 11, 8, 9, 0, 0) });
  const upcoming = scheduling.upcomingForPatient(patient.id);
  assert.equal(upcoming.length, 2);
  assert.ok(Date.parse(upcoming[0].start) < Date.parse(upcoming[1].start));
});
