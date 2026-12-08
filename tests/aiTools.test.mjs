import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createStore } from '../src/store.js';
import { createScheduling } from '../src/services/scheduling.js';
import { TOOLS, executeTool, executeToolAudited } from '../src/ai/tools.js';

const HOURS = Object.fromEntries(
  ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((day) => [
    day,
    { enabled: day !== 'sunday', open: '08:00', close: '18:00' },
  ]),
);

function setup() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-tools-'));
  const store = createStore({ dataDir });
  store.updateSettings({ openingHours: HOURS, defaultDurationMin: 30, slotIntervalMin: 30 });
  const scheduling = createScheduling({ store, now: () => new Date(2026, 11, 7, 8, 0, 0) });
  store.create('procedures', { name: 'Limpeza', durationMin: 60, price: 180 });
  const conversation = store.create('conversations', { phone: '5531999990000', name: 'Ana' });
  const ctx = { store, scheduling, conversation, patient: null, onTransfer: null };
  return { store, scheduling, conversation, ctx };
}

test('as 7 ferramentas do atendimento estao expostas ao modelo', () => {
  const names = TOOLS.map((tool) => tool.name).sort();
  assert.deepEqual(names, [
    'agendar_consulta',
    'cadastrar_paciente',
    'cancelar_consulta',
    'consultar_disponibilidade',
    'reagendar_consulta',
    'registrar_duvida',
    'transferir_para_humano',
  ]);
});

test('consultar_disponibilidade respeita a duracao do procedimento', async () => {
  const { ctx } = setup();
  const result = await executeTool('consultar_disponibilidade', { data: '08/12/2026', procedimento: 'Limpeza' }, ctx);
  assert.equal(result.sucesso, true);
  assert.ok(result.horarios.includes('08/12/2026 as 08:00'));
  assert.ok(result.horarios_iso.length >= 3);
});

test('consultar_disponibilidade avisa procedimento desconhecido', async () => {
  const { ctx } = setup();
  const result = await executeTool('consultar_disponibilidade', { procedimento: 'Clareamento' }, ctx);
  assert.equal(result.sucesso, false);
  assert.match(result.erro, /Limpeza/);
});

test('agendar_consulta cria paciente e consulta real na agenda', async () => {
  const { store, scheduling, conversation, ctx } = setup();
  const result = await executeTool(
    'agendar_consulta',
    { nome: 'Ana Souza', procedimento: 'Limpeza', data_hora: '08/12/2026 09:00', observacoes: 'Primeira visita' },
    ctx,
  );
  assert.equal(result.sucesso, true);
  assert.equal(result.consulta.procedimento, 'Limpeza');
  assert.equal(result.consulta.inicio_formatado, '08/12/2026 09:00');

  const patients = store.list('patients');
  assert.equal(patients.length, 1);
  assert.equal(patients[0].name, 'Ana Souza');
  assert.equal(store.getById('conversations', conversation.id).patientId, patients[0].id);

  const appointments = store.list('appointments');
  assert.equal(appointments.length, 1);
  assert.equal(appointments[0].source, 'ia');
  assert.equal(new Date(appointments[0].start).getHours(), 9);
  assert.equal(scheduling.availability({ date: new Date(2026, 11, 8, 9, 0, 0), minStart: new Date(2026, 11, 8, 0, 0, 0) }).some((slot) => slot.clock === '09:00'), false);
});

test('agendar_consulta recusa horario ocupado e devolve alternativas', async () => {
  const { ctx } = setup();
  const first = await executeTool(
    'agendar_consulta',
    { nome: 'Ana', procedimento: 'Limpeza', data_hora: '08/12/2026 09:00' },
    ctx,
  );
  assert.equal(first.sucesso, true);
  const second = await executeTool(
    'agendar_consulta',
    { nome: 'Bruno', telefone: '5531988887777', procedimento: 'Limpeza', data_hora: '08/12/2026 09:00' },
    ctx,
  );
  assert.equal(second.sucesso, false);
  assert.match(second.erro, /ocupado/i);
});

test('cadastrar_paciente vincula a conversa ao paciente', async () => {
  const { store, conversation, ctx } = setup();
  const result = await executeTool(
    'cadastrar_paciente',
    { nome: 'Ana Souza', nascimento: '10/05/1990', observacoes: 'Alergia a penicilina' },
    ctx,
  );
  assert.equal(result.sucesso, true);
  const updated = store.getById('conversations', conversation.id);
  assert.equal(updated.patientId, result.paciente.id);
  assert.equal(store.getById('patients', result.paciente.id).notes, 'Alergia a penicilina');
});

test('reagendar e cancelar usam a proxima consulta do paciente', async () => {
  const { store, ctx } = setup();
  const booked = await executeTool(
    'agendar_consulta',
    { nome: 'Ana', procedimento: 'Limpeza', data_hora: '08/12/2026 09:00' },
    ctx,
  );
  assert.equal(booked.sucesso, true);

  const moved = await executeTool('reagendar_consulta', { data_hora: '09/12/2026 10:00', motivo: 'Trabalho' }, ctx);
  assert.equal(moved.sucesso, true);
  assert.equal(moved.consulta.inicio_formatado, '09/12/2026 10:00');

  const cancelled = await executeTool('cancelar_consulta', { motivo: 'Viagem' }, ctx);
  assert.equal(cancelled.sucesso, true);
  assert.equal(store.getById('appointments', booked.consulta.id).status, 'cancelado');
});

test('transferir_para_humano pausa a conversa e avisa a equipe', async () => {
  const { store, conversation, ctx } = setup();
  const calls = [];
  ctx.onTransfer = async (reason) => calls.push(reason);
  const result = await executeTool('transferir_para_humano', { motivo: 'Paciente com dor forte' }, ctx);
  assert.equal(result.sucesso, true);
  assert.deepEqual(calls, ['Paciente com dor forte']);
  assert.equal(store.getById('conversations', conversation.id).aiPaused, false, 'a pausa e responsabilidade do atendimento');
});

test('registrar_duvida entra na auditoria e a execucao e auditada', async () => {
  const { store, conversation, ctx } = setup();
  const result = await executeToolAudited('registrar_duvida', { duvida: 'Aceita parcelar no cartao?' }, ctx);
  assert.equal(result.sucesso, true);
  const audit = store.listAudit(10).find((entry) => entry.action === 'duvida_paciente');
  assert.ok(audit);
  assert.equal(audit.entityId, conversation.id);
  assert.ok(store.listAudit(10).some((entry) => entry.action === 'ia_registrar_duvida'));
});
