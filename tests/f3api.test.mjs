import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

import { createBootstrap } from '../src/bootstrap.js';

function pad(value) {
  return String(value).padStart(2, '0');
}

function dateTime(date, hour, minute = 0) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(hour)}:${pad(minute)}`;
}

function dayOnly(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

test('API F3: pacientes, procedimentos, agenda e disponibilidade', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-f3-api-'));
  const boot = createBootstrap({ dataDir, port: 0, whatsapp: false, autoBackup: false });
  const originalLog = console.log;
  console.log = () => {};
  boot.start();
  await once(boot.server, 'listening');
  const base = `http://127.0.0.1:${boot.server.address().port}`;
  let cookie = '';

  t.after(async () => {
    console.log = originalLog;
    await boot.store.flush().catch(() => {});
    boot.aiRecovery.stop();
    boot.server.closeAllConnections?.();
    await new Promise((resolve) => boot.server.close(resolve));
  });

  const request = async (method, route, body) => {
    const options = { method, headers: {} };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    if (cookie) options.headers.Cookie = cookie;
    const response = await fetch(base + route, options);
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const data = await response.json().catch(() => ({}));
    return { status: response.status, data };
  };

  const blocked = await request('GET', '/api/patients');
  assert.equal(blocked.status, 401);

  await request('POST', '/api/session/setup', { pin: '1234' });

  const allDays = {};
  for (const day of ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']) {
    allDays[day] = { enabled: true, open: '00:00', close: '23:59' };
  }
  const settings = await request('PUT', '/api/settings', {
    openingHours: allDays,
    defaultDurationMin: 30,
    slotIntervalMin: 30,
  });
  assert.equal(settings.status, 200);

  const procedure = await request('POST', '/api/procedures', {
    name: 'Limpeza',
    durationMin: 30,
    price: 150,
    category: 'Prevencao',
  });
  assert.equal(procedure.status, 201);
  const procedureId = procedure.data.procedure.id;

  const patient = await request('POST', '/api/patients', {
    name: 'Ana Souza',
    phone: '(31) 99999-0000',
    birthDate: '1990-05-10',
    insurance: 'Odonto Prev',
  });
  assert.equal(patient.status, 201);
  const patientId = patient.data.patient.id;
  assert.equal(patient.data.patient.phone, '31999990000');

  const duplicate = await request('POST', '/api/patients', {
    name: 'Outra Ana',
    phone: '31999990000',
  });
  assert.equal(duplicate.status, 422);

  const search = await request('GET', '/api/patients?q=ana');
  assert.equal(search.status, 200);
  assert.equal(search.data.patients.length, 1);
  assert.equal(search.data.patients[0].name, 'Ana Souza');

  const updated = await request('PUT', `/api/patients/${patientId}`, {
    name: 'Ana Souza Lima',
    phone: '31999990000',
    insurance: 'Particular',
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.patient.name, 'Ana Souza Lima');

  const detail = await request('GET', `/api/patients/${patientId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.recordsCount, 0);
  assert.deepEqual(detail.data.odontogram, {});

  const emptyAnamnesis = await request('GET', `/api/patients/${patientId}/anamnesis`);
  assert.equal(emptyAnamnesis.status, 200);
  assert.equal(emptyAnamnesis.data.anamnesis, null);

  const savedAnamnesis = await request('PUT', `/api/patients/${patientId}/anamnesis`, {
    allergies: 'Penicilina',
    medications: 'Losartana',
    conditions: { hipertensao: true, diabetes: false },
    surgeries: 'Apendicectomia',
    familyHistory: 'Cardiopatia',
    observations: 'Usa protese parcial.',
  });
  assert.equal(savedAnamnesis.status, 200);
  assert.equal(savedAnamnesis.data.anamnesis.allergies, 'Penicilina');
  assert.equal(savedAnamnesis.data.anamnesis.conditions.hipertensao, true);
  assert.equal(savedAnamnesis.data.anamnesis.conditions.diabetes, false);

  const updatedAnamnesis = await request('PUT', `/api/patients/${patientId}/anamnesis`, {
    allergies: 'Penicilina e latex',
    conditions: { hipertensao: true, anticoagulante: true },
  });
  assert.equal(updatedAnamnesis.status, 200);
  assert.equal(updatedAnamnesis.data.anamnesis.allergies, 'Penicilina e latex');
  assert.equal(updatedAnamnesis.data.anamnesis.conditions.anticoagulante, true);
  assert.equal(boot.store.list('anamneses').length, 1, 'anamnese e unica por paciente');

  const missingAnamnesis = await request('GET', '/api/patients/nao-existe/anamnesis');
  assert.equal(missingAnamnesis.status, 404);

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const nextDay = new Date(tomorrow);
  nextDay.setDate(nextDay.getDate() + 1);

  const availability = await request(
    'GET',
    `/api/availability?date=${dayOnly(tomorrow)}&procedureId=${procedureId}`,
  );
  assert.equal(availability.status, 200);
  assert.ok(availability.data.slots.length > 0);

  const created = await request('POST', '/api/appointments', {
    patientId,
    procedureId,
    start: dateTime(tomorrow, 10),
    dentist: 'Dra. Paula',
    room: 'Cadeira 1',
    notes: 'Primeira avaliacao',
  });
  assert.equal(created.status, 201);
  const appointmentId = created.data.appointment.id;
  assert.equal(created.data.appointment.patientName, 'Ana Souza Lima');
  assert.equal(created.data.appointment.procedureName, 'Limpeza');
  assert.equal(created.data.appointment.status, 'agendado');
  assert.equal(created.data.appointment.source, 'painel');

  const conflict = await request('POST', '/api/appointments', {
    patientId,
    procedureId,
    start: dateTime(tomorrow, 10),
  });
  assert.equal(conflict.status, 409);

  const byDate = await request('GET', `/api/appointments?date=${dayOnly(tomorrow)}`);
  assert.equal(byDate.status, 200);
  assert.equal(byDate.data.appointments.length, 1);

  const byPatient = await request('GET', `/api/appointments?patientId=${patientId}`);
  assert.equal(byPatient.data.appointments.length, 1);
  assert.ok(byPatient.data.appointments[0].patientName);

  const confirmed = await request('POST', `/api/appointments/${appointmentId}/status`, {
    status: 'confirmado',
  });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.appointment.status, 'confirmado');

  const rescheduled = await request('POST', `/api/appointments/${appointmentId}/reschedule`, {
    start: dateTime(nextDay, 11),
  });
  assert.equal(rescheduled.status, 200);
  assert.equal(rescheduled.data.appointment.status, 'reagendado');
  assert.equal(new Date(rescheduled.data.appointment.start).getHours(), 11);

  const canceled = await request('POST', `/api/appointments/${appointmentId}/cancel`, {
    reason: 'Paciente viajou',
  });
  assert.equal(canceled.status, 200);
  assert.equal(canceled.data.appointment.status, 'cancelado');
  assert.equal(canceled.data.appointment.cancelReason, 'Paciente viajou');

  const deactivated = await request('DELETE', `/api/patients/${patientId}`);
  assert.equal(deactivated.status, 200);
  assert.equal(deactivated.data.patient.active, false);

  const activeList = await request('GET', '/api/patients?status=active');
  assert.equal(activeList.data.patients.length, 0);
  const inactiveList = await request('GET', '/api/patients?status=inactive');
  assert.equal(inactiveList.data.patients.length, 1);

  const procedureOff = await request('DELETE', `/api/procedures/${procedureId}`);
  assert.equal(procedureOff.status, 200);
  assert.equal(procedureOff.data.procedure.active, false);
  const procedures = await request('GET', '/api/procedures');
  assert.equal(procedures.data.procedures.length, 0);

  const missing = await request('GET', '/api/patients/nao-existe');
  assert.equal(missing.status, 404);
});
