import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createStore } from '../src/store.js';
import { ValidationError } from '../src/schema.js';

function tempStore() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-store-'));
  return { store: createStore({ dataDir }), dataDir };
}

test('cria db.json com o schema completo', async () => {
  const { store, dataDir } = tempStore();
  const db = JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
  assert.equal(db.version, 1);
  for (const key of ['settings', 'patients', 'appointments', 'procedures', 'conversations', 'messages', 'records', 'waitlist', 'recalls', 'auditLog', 'backups']) {
    assert.ok(key in db, `chave ${key} ausente`);
  }
  assert.equal(db.settings.pin, null);
  await store.flush();
});

test('grava de forma atomica e nao deixa arquivo temporario', async () => {
  const { store, dataDir } = tempStore();
  store.create('patients', { name: 'Ana Souza', phone: '(11) 98888-7777' });
  await store.flush();
  const files = fs.readdirSync(dataDir);
  assert.ok(files.includes('db.json'));
  assert.ok(!files.includes('db.json.tmp'));
  const db = JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
  assert.equal(db.patients.length, 1);
  assert.equal(db.patients[0].phone, '11988887777');
});

test('fila serializa varias gravacoes concorrentes sem perder dados', async () => {
  const { store, dataDir } = tempStore();
  for (let i = 0; i < 25; i++) {
    store.create('procedures', { name: `Procedimento ${i}`, durationMin: 30, price: 100 });
  }
  await Promise.all([store.flush(), store.flush(), store.flush()]);
  const db = JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
  assert.equal(db.procedures.length, 25);
});

test('valida paciente: nome obrigatorio e telefone unico', async () => {
  const { store } = tempStore();
  assert.throws(() => store.create('patients', { name: '', phone: '11999998888' }), ValidationError);
  assert.throws(() => store.create('patients', { name: 'A', phone: '123' }), ValidationError);
  store.create('patients', { name: 'A', phone: '11999998888' });
  assert.throws(() => store.create('patients', { name: 'B', phone: '11999998888' }), /telefone/i);
});

test('prontuario e auditoria sao append-only', async () => {
  const { store } = tempStore();
  const patient = store.create('patients', { name: 'Carlos', phone: '11977776666' });
  const record = store.create('records', { patientId: patient.id, text: 'Avaliacao inicial' });
  assert.throws(() => store.update('records', record.id, { text: 'alterado' }), /append-only/);
  assert.throws(() => store.remove('records', record.id), /append-only/);
  const audit = store.list('auditLog');
  assert.ok(audit.length > 0);
  assert.throws(() => store.remove('auditLog', audit[0].id), /append-only/);
});

test('agendamento rejeita fim antes do inicio', async () => {
  const { store } = tempStore();
  assert.throws(
    () =>
      store.create('appointments', {
        patientId: 'x',
        start: '2026-01-10T10:00:00.000Z',
        end: '2026-01-10T09:00:00.000Z',
      }),
    /depois do inicio/,
  );
});

test('odontograma guarda estado por dente FDI', async () => {
  const { store } = tempStore();
  const patient = store.create('patients', { name: 'Marina', phone: '11966665555' });
  store.setToothState(patient.id, '11', { condition: 'carie', face: 'oclusal' });
  const map = store.getOdontogram(patient.id);
  assert.equal(map['11'].condition, 'carie');
  assert.equal(map['11'].face, 'oclusal');
});

test('configuracoes publicas nunca expoem o PIN', () => {
  const { store } = tempStore();
  store.setPin({ salt: 'x', hash: 'y' });
  const settings = store.publicSettings();
  assert.equal(settings.pin, undefined);
  assert.equal(settings.pinSet, true);
});

test('stats conta consultas pela data LOCAL, nao por UTC', () => {
  const { store } = tempStore();
  const patient = store.create('patients', { name: 'Ana', phone: '11912345678' });
  const today = new Date();
  const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
  const at = (base, hour, minute) => new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute, 0, 0).toISOString();

  store.create('appointments', { patientId: patient.id, start: at(today, 23, 0), end: at(today, 23, 30) });
  assert.equal(store.stats().appointmentsToday, 1);

  store.create('appointments', { patientId: patient.id, start: at(yesterday, 23, 0), end: at(yesterday, 23, 30) });
  assert.equal(store.stats().appointmentsToday, 1, 'consulta de ontem 23:30 nao pode contar como hoje');
});
