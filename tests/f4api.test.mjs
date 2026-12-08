import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

import { createBootstrap } from '../src/bootstrap.js';

test('API F4: prontuario append-only e odontograma', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-f4-api-'));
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

  assert.equal((await request('GET', '/api/records')).status, 401);
  await request('POST', '/api/session/setup', { pin: '1234' });

  const procedure = await request('POST', '/api/procedures', {
    name: 'Restauracao',
    durationMin: 40,
    price: 220,
  });
  const procedureId = procedure.data.procedure.id;

  const patient = await request('POST', '/api/patients', {
    name: 'Carlos Pereira',
    phone: '(11) 98888-7777',
  });
  const patientId = patient.data.patient.id;

  const emptyOdontogram = await request('GET', `/api/patients/${patientId}/odontogram`);
  assert.equal(emptyOdontogram.status, 200);
  assert.deepEqual(emptyOdontogram.data.odontogram, {});

  const created = await request('POST', '/api/records', {
    patientId,
    dentist: 'Dr. Marcos',
    text: 'Paciente relata sensibilidade no dente 26. Feita restauracao em resina.',
    procedureIds: [procedureId],
    teeth: ['26'],
  });
  assert.equal(created.status, 201);
  const recordId = created.data.record.id;
  assert.equal(created.data.record.patientName, 'Carlos Pereira');
  assert.deepEqual(created.data.record.procedureNames, ['Restauracao']);
  assert.deepEqual(created.data.record.teeth, ['26']);

  const invalid = await request('POST', '/api/records', {
    patientId,
    text: '',
  });
  assert.equal(invalid.status, 422);

  const missingPatient = await request('POST', '/api/records', {
    patientId: 'nao-existe',
    text: 'Evolucao sem paciente.',
  });
  assert.equal(missingPatient.status, 404);

  const second = await request('POST', '/api/records', {
    patientId,
    text: 'Retorno para avaliacao. Sem queixas.',
    teeth: ['26', '27', '99'],
  });
  assert.equal(second.status, 201);
  // Dentes invalidos sao descartados na validacao.
  assert.deepEqual(second.data.record.teeth, ['26', '27']);

  const list = await request('GET', `/api/records?patientId=${patientId}`);
  assert.equal(list.status, 200);
  assert.equal(list.data.records.length, 2);
  // Mais recente primeiro.
  assert.equal(list.data.records[0].id, second.data.record.id);

  const detail = await request('GET', `/api/records/${recordId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.record.id, recordId);

  const search = await request('GET', '/api/records?q=sensibilidade');
  assert.equal(search.data.records.length, 1);

  // Prontuario e append-only: nao existe rota de edicao/exclusao.
  assert.equal((await request('PUT', `/api/records/${recordId}`, { text: 'editado' })).status, 404);
  assert.equal((await request('DELETE', `/api/records/${recordId}`)).status, 404);

  const tooth = await request('PUT', `/api/patients/${patientId}/odontogram/26`, {
    condition: 'restaurado',
    surfaces: ['oclusal', 'mesial'],
    notes: 'Resina',
  });
  assert.equal(tooth.status, 200);
  assert.equal(tooth.data.state.condition, 'restaurado');
  assert.deepEqual(tooth.data.state.surfaces, ['oclusal', 'mesial']);

  const invalidTooth = await request('PUT', `/api/patients/${patientId}/odontogram/99`, {
    condition: 'carie',
  });
  assert.equal(invalidTooth.status, 422);

  const invalidCondition = await request('PUT', `/api/patients/${patientId}/odontogram/27`, {
    condition: 'explodido',
  });
  assert.equal(invalidCondition.status, 422);

  const invalidSurface = await request('PUT', `/api/patients/${patientId}/odontogram/27`, {
    condition: 'carie',
    surfaces: ['topo'],
  });
  assert.equal(invalidSurface.status, 422);

  const odontogram = await request('GET', `/api/patients/${patientId}/odontogram`);
  assert.equal(odontogram.status, 200);
  assert.equal(odontogram.data.odontogram['26'].condition, 'restaurado');

  const cleared = await request('DELETE', `/api/patients/${patientId}/odontogram/26`);
  assert.equal(cleared.status, 200);
  assert.equal(cleared.data.state.condition, 'saudavel');
  assert.deepEqual(cleared.data.state.surfaces, []);

  const patientDetail = await request('GET', `/api/patients/${patientId}`);
  assert.equal(patientDetail.data.recordsCount, 2);

  const missingOdontogram = await request('GET', '/api/patients/nao-existe/odontogram');
  assert.equal(missingOdontogram.status, 404);
});
