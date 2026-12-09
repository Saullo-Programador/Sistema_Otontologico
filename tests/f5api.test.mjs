import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

import { createBootstrap } from '../src/bootstrap.js';

function hoursFromNow(hours) {
  return new Date(Date.now() + hours * 3_600_000).toISOString();
}

test('API F5: lembretes, lista de espera e recall', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-f5-api-'));
  const boot = createBootstrap({
    dataDir,
    port: 0,
    whatsapp: true,
    autoConnect: false,
    autoBackup: false,
  });
  const originalLog = console.log;
  console.log = () => {};

  // WhatsApp simulado como conectado para exercitar o envio real das rotas.
  boot.whatsapp.getStatus = () => ({ status: 'connected', qr: null, me: null, error: null });
  boot.whatsapp.sendText = async () => ({ key: { id: 'fake' } });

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

  assert.equal((await request('GET', '/api/waitlist')).status, 401);
  await request('POST', '/api/session/setup', { pin: '1234' });

  const procedure = await request('POST', '/api/procedures', {
    name: 'Avaliacao',
    durationMin: 30,
    price: 100,
  });
  const procedureId = procedure.data.procedure.id;

  const patient = await request('POST', '/api/patients', {
    name: 'Marina Alves',
    phone: '(21) 97777-6666',
  });
  const patientId = patient.data.patient.id;

  /* --------------------------- Lista de espera -------------------------- */

  const created = await request('POST', '/api/waitlist', {
    patientId,
    procedureId,
    priority: 2,
    availability: 'Manha',
    notes: 'Prefere sexta',
  });
  assert.equal(created.status, 201);
  const waitlistId = created.data.entry.id;
  assert.equal(created.data.entry.patientName, 'Marina Alves');
  assert.equal(created.data.entry.procedureName, 'Avaliacao');
  assert.equal(created.data.entry.status, 'aguardando');

  const offered = await request('POST', `/api/waitlist/${waitlistId}/offer`, {
    slot: 'Sexta 10:00',
    notify: true,
  });
  assert.equal(offered.status, 200);
  assert.equal(offered.data.entry.status, 'ofertado');
  assert.equal(offered.data.notified, true);
  assert.ok(offered.data.text.includes('Sexta 10:00'));

  const conversations = await request('GET', '/api/conversations');
  const conversation = conversations.data.conversations.find((item) => item.phone === patient.data.patient.phone);
  assert.ok(conversation, 'mensagem da oferta deve entrar na conversa do paciente');
  const messages = await request('GET', `/api/conversations/${conversation.id}/messages`);
  assert.ok(messages.data.messages.some((item) => item.direction === 'out' && item.text.includes('Sexta 10:00')));

  const updatedWaitlist = await request('PUT', `/api/waitlist/${waitlistId}`, { status: 'aceito' });
  assert.equal(updatedWaitlist.status, 200);
  assert.equal(updatedWaitlist.data.entry.status, 'aceito');

  const byStatus = await request('GET', '/api/waitlist?status=aceito');
  assert.equal(byStatus.data.waitlist.length, 1);

  /* ------------------------------- Lembretes ---------------------------- */

  const reminderAppointment = boot.store.create('appointments', {
    patientId,
    procedureId,
    start: hoursFromNow(1),
    end: hoursFromNow(2),
    status: 'confirmado',
    source: 'painel',
    dentist: 'Dra. Helena',
  });

  const due = await request('GET', '/api/reminders/due');
  assert.equal(due.status, 200);
  const dueItem = due.data.reminders.find((item) => item.id === reminderAppointment.id);
  assert.ok(dueItem, 'consulta proxima deve aparecer nos lembretes devidos');
  assert.equal(dueItem.nextHours, 2);
  assert.equal(dueItem.due, true);
  assert.equal(dueItem.patientName, 'Marina Alves');

  const sent = await request('POST', `/api/appointments/${reminderAppointment.id}/remind`, {});
  assert.equal(sent.status, 200);
  assert.equal(sent.data.hours, 2);
  assert.ok(sent.data.text.includes('Marina'));

  const afterSend = boot.store.getById('appointments', reminderAppointment.id);
  assert.deepEqual(afterSend.remindersSent, [2]);

  const dueAfter = await request('GET', '/api/reminders/due');
  assert.equal(dueAfter.data.reminders.some((item) => item.id === reminderAppointment.id), false);

  const allWindow = await request('GET', '/api/reminders?all=true');
  assert.equal(allWindow.data.reminders.some((item) => item.id === reminderAppointment.id), true);

  /* -------------------------------- Recall ------------------------------ */

  const oldPatient = await request('POST', '/api/patients', {
    name: 'Jorge Ramos',
    phone: '(31) 96666-5555',
  });
  const oldPatientId = oldPatient.data.patient.id;
  const longAgo = new Date(Date.now() - 200 * 86_400_000).toISOString();
  boot.store.create('appointments', {
    patientId: oldPatientId,
    start: longAgo,
    end: new Date(Date.parse(longAgo) + 30 * 60_000).toISOString(),
    status: 'atendido',
    source: 'painel',
  });

  const generated = await request('POST', '/api/recalls/generate', { days: 180 });
  assert.equal(generated.status, 201);
  assert.equal(generated.data.days, 180);
  assert.ok(generated.data.created.some((item) => item.patientId === oldPatientId));
  assert.equal(generated.data.created.some((item) => item.patientId === patientId), false);

  const again = await request('POST', '/api/recalls/generate', { days: 180 });
  assert.equal(again.data.created.length, 0);
  assert.ok(again.data.skipped.some((item) => item.patientId === oldPatientId && item.reason === 'ja_existe'));

  const recalls = await request('GET', '/api/recalls?status=pendente');
  const recall = recalls.data.recalls.find((item) => item.patientId === oldPatientId);
  assert.ok(recall);
  assert.equal(recall.patientName, 'Jorge Ramos');

  const manual = await request('POST', '/api/recalls', {
    patientId,
    status: 'pendente',
    notes: 'Retorno manual',
  });
  assert.equal(manual.status, 201);

  const contacted = await request('PUT', `/api/recalls/${recall.id}`, { status: 'contatado' });
  assert.equal(contacted.status, 200);
  assert.equal(contacted.data.recall.status, 'contatado');

  assert.equal((await request('DELETE', `/api/recalls/${recall.id}`)).status, 200);
  assert.equal((await request('DELETE', `/api/waitlist/${waitlistId}`)).status, 200);

  const missing = await request('POST', '/api/recalls/generate', { days: 'x' });
  assert.equal(missing.status, 201);
});
