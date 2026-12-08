import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

import { createBootstrap } from '../src/bootstrap.js';

function at(year, month, day, hour) {
  const start = new Date(year, month - 1, day, hour, 0, 0, 0);
  return { start: start.toISOString(), end: new Date(start.getTime() + 30 * 60_000).toISOString() };
}

test('API F6: relatorios e indicadores', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-f6-api-'));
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
    boot.followUp.stop();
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

  assert.equal((await request('GET', '/api/reports/summary')).status, 401);
  await request('POST', '/api/session/setup', { pin: '1234' });

  const p1 = await request('POST', '/api/procedures', { name: 'Limpeza', durationMin: 30, price: 100 });
  const p2 = await request('POST', '/api/procedures', { name: 'Canal', durationMin: 60, price: 200 });
  const proc1 = p1.data.procedure.id;
  const proc2 = p2.data.procedure.id;

  const patient1 = await request('POST', '/api/patients', {
    name: 'Paciente Um',
    phone: '(11) 91111-1111',
  });
  const patient2 = await request('POST', '/api/patients', {
    name: 'Paciente Dois',
    phone: '(11) 92222-2222',
  });
  const id1 = patient1.data.patient.id;
  const id2 = patient2.data.patient.id;

  const make = (patientId, procedureId, when, status, dentist, source = 'painel') => {
    const times = at(2026, 1, when, 10);
    return boot.store.create('appointments', {
      patientId,
      procedureId,
      start: times.start,
      end: times.end,
      status,
      dentist,
      source,
    });
  };

  make(id1, proc1, 2, 'atendido', 'Dra. A');
  make(id1, proc2, 3, 'atendido', 'Dra. B');
  make(id2, proc1, 4, 'faltou', 'Dra. A');
  make(id2, proc1, 5, 'cancelado', 'Dra. A', 'ia');
  make(id2, proc1, 6, 'agendado', 'Dra. A'); // fora do periodo

  const summary = await request('GET', '/api/reports/summary?from=2026-01-01&to=2026-01-05');
  assert.equal(summary.status, 200);
  const data = summary.data;

  assert.equal(data.period.days, 5);
  assert.equal(data.appointments.total, 4);
  assert.equal(data.appointments.attended, 2);
  assert.equal(data.appointments.noShow, 1);
  assert.equal(data.appointments.canceled, 1);
  assert.equal(data.appointments.attendanceRate, 66.7);
  assert.equal(data.appointments.noShowRate, 33.3);
  assert.equal(data.appointments.cancelRate, 25);

  assert.equal(data.production.revenue, 300);
  assert.equal(data.production.averageTicket, 150);
  assert.equal(data.production.byProcedure[0].name, 'Canal');
  assert.equal(data.production.byProcedure[0].total, 200);
  const byDentist = Object.fromEntries(data.production.byDentist.map((item) => [item.name, item.total]));
  assert.equal(byDentist['Dra. B'], 200);
  assert.equal(byDentist['Dra. A'], 100);

  assert.equal(data.sources.ia, 1);
  assert.equal(data.sources.painel, 3);

  assert.equal(data.series.length, 5);
  const day2 = data.series.find((item) => item.date === '2026-01-02');
  assert.equal(day2.attended, 1);
  assert.equal(day2.total, 1);
  const day4 = data.series.find((item) => item.date === '2026-01-04');
  assert.equal(day4.noShow, 1);

  assert.equal(data.patients.total, 2);
  assert.equal(data.patients.active, 2);
  assert.equal(typeof data.patients.newInPeriod, 'number');

  const defaults = await request('GET', '/api/reports/summary');
  assert.equal(defaults.status, 200);
  assert.ok(defaults.data.period.days >= 1 && defaults.data.period.days <= 31);

  assert.equal((await request('GET', '/api/reports/summary?from=xx')).status, 422);
  assert.equal((await request('GET', '/api/reports/summary?from=2026-02-01&to=2026-01-01')).status, 422);
  assert.equal(
    (await request('GET', '/api/reports/summary?from=2025-01-01&to=2026-12-31')).status,
    422,
  );
});
